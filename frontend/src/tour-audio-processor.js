/* Convert the microphone's native sample rate to evenly spaced 20 ms PCM packets. */
class TourAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rateRatio = sampleRate / 16000;
    this.phase = 0;
    this.samples = 0;
    this.total = 0;
    this.packet = new ArrayBuffer(640);
    this.view = new DataView(this.packet);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.total += sample;
      this.samples += 1;
      this.phase += 1;
      if (this.phase < this.rateRatio) continue;
      const amplitude = Math.max(-1, Math.min(1, this.total / this.samples));
      this.view.setInt16(this.offset, amplitude * (amplitude < 0 ? 32768 : 32767), true);
      this.offset += 2;
      this.phase -= this.rateRatio;
      this.samples = 0;
      this.total = 0;
      if (this.offset === 640) {
        this.port.postMessage(this.packet, [this.packet]);
        this.packet = new ArrayBuffer(640);
        this.view = new DataView(this.packet);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("tour-audio", TourAudioProcessor);
