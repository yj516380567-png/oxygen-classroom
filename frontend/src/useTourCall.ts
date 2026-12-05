import { useCallback, useEffect, useRef, useState } from "react";
import audioProcessorUrl from "./tour-audio-processor.js?url&no-inline";

type Phase = "idle" | "connecting" | "listening" | "thinking" | "speaking";
type Guide = { status: "preparing" | "speaking" | "finished"; text?: string; mode?: "ai" | "records" };
type GuideRequest = { stopId: string; turn: number };

const appleContinuityInput = /iphone|ipad|continuity|连续互通|連續互通|接续互通|接續互通|接力/i;
const builtInInput = /built[ -]?in|internal|内建|內建|内置|內置|macbook|imac/i;

function selectableInput(device: MediaDeviceInfo) {
  return device.kind === "audioinput" && Boolean(device.label.trim() && device.deviceId)
    && device.deviceId !== "default" && device.deviceId !== "communications"
    && !appleContinuityInput.test(device.label);
}

function microphoneError(issue: unknown) {
  switch ((issue as Error).name) {
    case "NotAllowedError": return "浏览器尚未允许麦克风。允许本站访问后，请重新检测。";
    case "NotFoundError":
    case "OverconstrainedError": return "所选麦克风已不可用，请重新检测后选择。";
    case "NotReadableError": return "所选麦克风无法使用，请检查设备连接或是否被其他应用占用。";
    default: return "无法打开所选麦克风，可以重新检测或改用文字。";
  }
}

type Call = {
  context: AudioContext;
  socket?: WebSocket;
  microphone?: MediaStream;
  capture?: AudioWorkletNode;
  playback: Set<AudioBufferSourceNode>;
  onPlaybackEnd?: () => void;
  nextTime: number;
  canPlay: boolean;
  muted: boolean;
  timer?: number;
  settle?: number;
  ready: boolean;
  guide?: GuideRequest;
};

function stopPlayback(call: Call) {
  for (const node of call.playback) {
    node.onended = null;
    node.stop();
  }
  call.playback.clear();
  call.onPlaybackEnd = undefined;
  call.nextTime = 0;
  clearTimeout(call.settle);
}

function dispose(call: Call) {
  clearTimeout(call.timer);
  stopPlayback(call);
  call.capture?.disconnect();
  call.microphone?.getTracks().forEach((track) => track.stop());
  if (call.socket?.readyState === WebSocket.OPEN) call.socket.send(JSON.stringify({ type: "end" }));
  if (call.socket) {
    call.socket.onmessage = null;
    call.socket.onerror = null;
    call.socket.onclose = null;
    call.socket.close();
  }
  void call.context.close().catch(() => {});
}

function play(call: Call, bytes: ArrayBuffer) {
  if (!call.canPlay || !bytes.byteLength || bytes.byteLength % 2) return;
  const length = bytes.byteLength / 2;
  const buffer = call.context.createBuffer(1, length, 24000);
  const view = new DataView(bytes);
  const samples = buffer.getChannelData(0);
  for (let index = 0; index < length; index++) samples[index] = view.getInt16(index * 2, true) / 32768;
  const node = call.context.createBufferSource();
  node.buffer = buffer;
  node.connect(call.context.destination);
  node.onended = () => {
    call.playback.delete(node);
    if (!call.playback.size) call.onPlaybackEnd?.();
  };
  const start = Math.max(call.context.currentTime + 0.035, call.nextTime);
  node.start(start);
  call.nextTime = start + buffer.duration;
  call.playback.add(node);
}

export function useTourCall(available: boolean, navigate: (direction: number) => void, advance: (stopId: string) => void) {
  const active = useRef<Call | null>(null);
  const callbacks = useRef({ navigate, advance });
  callbacks.current = { navigate, advance };
  const sequence = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [muted, setMuted] = useState(false);
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [guide, setGuide] = useState<Guide>();
  const [error, setError] = useState("");
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [chosenMicrophone, setChosenMicrophone] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  const deviceScan = useRef(0);
  const microphone = microphones.find((device) => device.deviceId === chosenMicrophone)
    ?? microphones.find((device) => builtInInput.test(device.label));
  const microphoneId = microphone?.deviceId ?? "";

  const refreshMicrophones = useCallback(async () => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) {
      setDeviceError("当前浏览器无法检测麦克风，可以改用文字提问。");
      return;
    }
    const scan = ++deviceScan.current;
    setDetecting(true);
    setDeviceError("");
    try {
      const devices = await media.enumerateDevices();
      if (deviceScan.current !== scan) return;
      const eligible = devices.filter(selectableInput);
      setMicrophones(eligible);
      if (!eligible.length) {
        setDeviceError(devices.some((device) => device.kind === "audioinput" && !device.label.trim())
          ? "浏览器还未显示麦克风名称。请在地址栏的网站权限中允许麦克风，再重新检测。"
          : "未检测到可选麦克风。请检查 Mac 内建麦克风或外接设备，再重新检测。");
      }
    } catch {
      if (deviceScan.current === scan) {
        setMicrophones([]);
        setDeviceError("无法检测麦克风，请检查本站的麦克风权限。");
      }
    } finally {
      if (deviceScan.current === scan) setDetecting(false);
    }
  }, []);

  useEffect(() => {
    if (!available) return;
    const media = navigator.mediaDevices;
    const detect = () => { void refreshMicrophones(); };
    detect();
    media?.addEventListener("devicechange", detect);
    window.addEventListener("focus", detect);
    return () => {
      deviceScan.current += 1;
      media?.removeEventListener("devicechange", detect);
      window.removeEventListener("focus", detect);
    };
  }, [available, refreshMicrophones]);

  function hangUp() {
    const call = active.current;
    active.current = null;
    if (call) dispose(call);
    setPhase("idle");
    setMuted(false);
    setGuide(undefined);
  }

  useEffect(() => () => {
    if (active.current) dispose(active.current);
    active.current = null;
  }, []);

  function failed(call: Call, message: string) {
    if (active.current !== call) return;
    hangUp();
    setError(message);
  }

  function sendGuide(call: Call) {
    if (call.ready && call.guide && call.socket?.readyState === WebSocket.OPEN) {
      call.socket.send(JSON.stringify({ type: "guide", stop_id: call.guide.stopId, turn: call.guide.turn }));
    }
  }

  function playStop(stopId: string) {
    const call = active.current;
    if (!call) return;
    call.guide = { stopId, turn: ++sequence.current };
    call.canPlay = false;
    stopPlayback(call);
    setError("");
    setHeard("");
    setReply("");
    setGuide({ status: "preparing" });
    if (call.ready) setPhase("listening");
    sendGuide(call);
  }

  async function start(path: string, stopId: string) {
    if (active.current) return;
    setError("");
    setHeard("");
    setReply("");
    if (!microphoneId) {
      setError("请先选择麦克风。");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      setError("当前浏览器无法使用麦克风，可以改用文字提问。");
      return;
    }

    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      setError("语音环境暂不可用，可以改用文字提问。");
      return;
    }
    const call: Call = { context, playback: new Set(), nextTime: 0, canPlay: false, muted: false, ready: false };
    active.current = call;
    setPhase("connecting");
    playStop(stopId);
    try {
      await context.resume();
      await context.audioWorklet.addModule(audioProcessorUrl);
    } catch {
      failed(call, "语音组件加载失败，请刷新页面后重试。");
      return;
    }
    if (active.current !== call) return;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: microphoneId },
          channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        },
      });
    } catch (issue) {
      failed(call, microphoneError(issue));
      return;
    }
    if (active.current !== call) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    call.microphone = stream;
    const track = stream.getAudioTracks()[0];
    const actualId = track?.getSettings().deviceId;
    if (!track || (actualId && actualId !== microphoneId) || appleContinuityInput.test(track.label)) {
      failed(call, "浏览器返回了另一台麦克风。请重新检测并选择麦克风。");
      return;
    }
    track.addEventListener("ended", () => {
      failed(call, "麦克风已断开，请重新选择后开始。");
    }, { once: true });

    try {
      const url = new URL(path, location.origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(url);
      call.socket = socket;
      socket.binaryType = "arraybuffer";
      call.timer = window.setTimeout(() => failed(call, "语音连接超时，可以重试或改用文字。"), 19000);
      socket.onopen = () => socket.send(JSON.stringify({ type: "start", consent: true }));
      socket.onerror = () => failed(call, "语音连接失败，可以重试或改用文字。");
      socket.onclose = () => failed(call, "语音已断开，可以重试或改用文字。");
      socket.onmessage = ({ data }) => {
        if (active.current !== call) return;
        if (data instanceof ArrayBuffer) {
          play(call, data);
          return;
        }
        const event = JSON.parse(data) as {
          type: string; delta?: string; message?: string; turn?: number;
          text?: string; mode?: Guide["mode"]; direction?: -1 | 1;
        };
        switch (event.type) {
          case "error":
            failed(call, event.message || "语音已断开，可以改用文字。");
            break;
          case "ready":
            if (call.ready) {
              if (!call.guide) setPhase("listening");
              break;
            }
            clearTimeout(call.timer);
            try {
              if (!call.capture) {
                const source = context.createMediaStreamSource(stream);
                const capture = new AudioWorkletNode(context, "tour-audio");
                const silent = context.createGain();
                silent.gain.value = 0;
                capture.connect(silent).connect(context.destination);
                call.capture = capture;
                capture.port.onmessage = (message: MessageEvent<ArrayBuffer>) => {
                  if (socket.readyState !== WebSocket.OPEN || call.muted) return;
                  if (socket.bufferedAmount > 640 * 50) {
                    failed(call, "网络较慢，通话已暂停。可以重试或改用文字。");
                  } else {
                    socket.send(message.data);
                  }
                };
                source.connect(capture);
              }
              call.ready = true;
              setPhase("listening");
              sendGuide(call);
            } catch {
              failed(call, "麦克风已打开，但录音组件未能启动。请刷新页面后重试。");
            }
            break;
          case "speech_started":
            call.guide = undefined;
            call.canPlay = false;
            stopPlayback(call);
            setGuide(undefined);
            setHeard("");
            setReply("");
            setPhase("listening");
            break;
          case "heard":
            // Seeduplex's partial recognition includes the text heard so far.
            if (event.delta) setHeard(event.delta.slice(-1600));
            break;
          case "thinking":
            if (!call.guide) setPhase("thinking");
            break;
          case "answer":
            if (!call.guide) setReply((current) => (current + (event.delta || "")).slice(-1600));
            break;
          case "speaking":
            if (call.guide) break;
            clearTimeout(call.settle);
            call.canPlay = true;
            setPhase("speaking");
            break;
          case "interrupted":
            if (call.guide) break;
            stopPlayback(call);
            setPhase("listening");
            break;
          case "settling":
            if (call.guide) break;
            clearTimeout(call.settle);
            call.settle = window.setTimeout(() => setPhase("listening"),
              Math.max(0, (call.nextTime - context.currentTime) * 1000));
            break;
          case "navigate":
            if (event.direction) callbacks.current.navigate(event.direction);
            break;
          case "guide_started":
            if (!call.guide || call.guide.turn !== event.turn) break;
            call.canPlay = true;
            setGuide({ status: "speaking", text: event.text, mode: event.mode });
            break;
          case "guide_done": {
            const finished = call.guide;
            if (!finished || finished.turn !== event.turn) break;
            call.canPlay = false;
            call.onPlaybackEnd = () => {
              call.onPlaybackEnd = undefined;
              if (call.guide !== finished) return;
              call.guide = undefined;
              setGuide((value) => value && { ...value, status: "finished" });
              callbacks.current.advance(finished.stopId);
            };
            if (!call.playback.size) call.onPlaybackEnd();
            break;
          }
          case "guide_error":
            if (!call.guide || call.guide.turn !== event.turn) break;
            call.guide = undefined;
            call.canPlay = false;
            stopPlayback(call);
            setGuide(undefined);
            setError(event.message || "本站语音暂未播出，可点击继续导览重试。");
            break;
        }
      };
    } catch {
      failed(call, "语音连接无法打开，可以重试或改用文字。");
    }
  }

  function toggleMute() {
    const call = active.current;
    if (!call || call.socket?.readyState !== WebSocket.OPEN) return;
    call.muted = !call.muted;
    call.microphone?.getAudioTracks().forEach((track) => { track.enabled = !call.muted; });
    call.socket.send(JSON.stringify({ type: call.muted ? "mute" : "unmute" }));
    setMuted(call.muted);
  }

  function interrupt() {
    const call = active.current;
    if (!call || call.socket?.readyState !== WebSocket.OPEN) return;
    call.canPlay = false;
    call.guide = undefined;
    stopPlayback(call);
    call.socket.send(JSON.stringify({ type: "interrupt" }));
    setGuide(undefined);
    setPhase("listening");
  }

  return {
    phase, muted, heard, reply, guide, error, start, hangUp, toggleMute, interrupt, playStop,
    microphones, microphoneId, setChosenMicrophone, detecting, deviceError, refreshMicrophones,
  };
}
