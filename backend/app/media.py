import io
import importlib
import json
import math
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from functools import lru_cache

from PIL import Image, ImageOps

from .config import settings

Image.MAX_IMAGE_PIXELS = 24_000_000
MAX_VIDEO_FRAMES = 8
ALLOWED_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".mp4",
    ".mov",
    ".m4a",
    ".mp3",
    ".wav",
    ".webm",
    ".ogg",
}


class MediaError(ValueError):
    pass


class Storage:
    def __init__(self):
        self.config = settings()
        self.root = self.config.storage_path.resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)
        self.client = None
        if self.config.storage_backend == "s3":
            import boto3

            self.client = boto3.client(
                "s3",
                endpoint_url=self.config.s3_endpoint_url or None,
                aws_access_key_id=self.config.s3_access_key,
                aws_secret_access_key=self.config.s3_secret_key,
                region_name=self.config.s3_region,
            )

    def path(self, key):
        target = (self.root / key).resolve()
        if not target.is_relative_to(self.root):
            raise MediaError("文件路径无效")
        return target

    def put(self, key, content, mime="application/octet-stream"):
        if self.client:
            self.client.put_object(
                Bucket=self.config.s3_bucket,
                Key=key,
                Body=content,
                ContentType=mime,
                ServerSideEncryption="AES256",
            )
        else:
            target = self.path(key)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
            target.chmod(0o600)

    def put_file(self, key, path, mime):
        if self.client:
            self.client.upload_file(
                str(path),
                self.config.s3_bucket,
                key,
                ExtraArgs={"ContentType": mime, "ServerSideEncryption": "AES256"},
            )
        else:
            target = self.path(key)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
            target.chmod(0o600)

    def read(self, key):
        if self.client:
            return self.client.get_object(Bucket=self.config.s3_bucket, Key=key)[
                "Body"
            ].read()
        return self.path(key).read_bytes()

    def delete(self, key):
        if self.client:
            self.client.delete_object(Bucket=self.config.s3_bucket, Key=key)
        else:
            self.path(key).unlink(missing_ok=True)

    def exists(self, key):
        if not self.client:
            return self.path(key).is_file()
        from botocore.exceptions import ClientError

        try:
            self.client.head_object(Bucket=self.config.s3_bucket, Key=key)
            return True
        except ClientError as error:
            if error.response["Error"]["Code"] in {"404", "NoSuchKey", "NotFound"}:
                return False
            raise

    def delete_prefix(self, prefix):
        self.path(prefix)
        if not prefix.endswith("/"):
            raise MediaError("清理文件范围需要明确目录")
        if not self.client:
            shutil.rmtree(self.path(prefix), ignore_errors=True)
            return
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.config.s3_bucket, Prefix=prefix):
            for item in page.get("Contents", []):
                self.client.delete_object(Bucket=self.config.s3_bucket, Key=item["Key"])


def run_media(command, timeout=120):
    try:
        return subprocess.run(command, capture_output=True, check=True, timeout=timeout)
    except FileNotFoundError:
        raise MediaError("服务器需要安装 ffmpeg 和 ffprobe") from None
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        raise MediaError(
            "材料无法解码或处理超时，请换用常见的 MP4、JPEG 或 WAV 格式"
        ) from None


def inspect_media(path: Path):
    try:
        with Image.open(path) as image:
            image.verify()
        with Image.open(path) as image:
            if image.format not in {"JPEG", "PNG", "WEBP"}:
                raise MediaError("图片格式不支持")
            return "image", Image.MIME[image.format], 0
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise MediaError("图片尺寸过大，请压缩后上传") from None
    except MediaError:
        raise
    except (OSError, ValueError):
        pass
    result = run_media(
        [
            "ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            str(path),
        ],
        20,
    )
    data = json.loads(result.stdout)
    allowed_formats = {
        "mov",
        "mp4",
        "m4a",
        "3gp",
        "3g2",
        "mj2",
        "mp3",
        "wav",
        "matroska",
        "webm",
        "ogg",
    }
    formats = set(data.get("format", {}).get("format_name", "").split(","))
    if not formats.intersection(allowed_formats):
        raise MediaError("音视频容器格式不支持")
    try:
        duration = float(data.get("format", {}).get("duration", 0))
    except (TypeError, ValueError):
        duration = 0
    if not math.isfinite(duration) or duration <= 0:
        # Browser MediaRecorder WebM files often omit duration metadata.
        packets = run_media(
            [
                "ffprobe",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-read_intervals",
                f"%+{settings().max_media_seconds + 1}",
                "-show_entries",
                "packet=pts_time,duration_time",
                "-of",
                "json",
                str(path),
            ],
            30,
        )
        bounds = []
        for packet in json.loads(packets.stdout).get("packets", []):
            try:
                start = float(packet["pts_time"])
                length = float(packet.get("duration_time", 0))
            except (KeyError, TypeError, ValueError):
                continue
            if math.isfinite(start) and math.isfinite(length):
                bounds.append((start, start + length))
        if bounds:
            duration = max(end for _, end in bounds) - min(start for start, _ in bounds)
    if not 0 < duration <= settings().max_media_seconds:
        raise MediaError(f"音视频时长须在 {settings().max_media_seconds} 秒以内")
    streams = data.get("streams", [])
    if any(
        stream.get("codec_type") == "video"
        and not stream.get("disposition", {}).get("attached_pic")
        for stream in streams
    ):
        return "video", "video/mp4" if "mov" in formats else "video/webm", duration
    if any(stream.get("codec_type") == "audio" for stream in streams):
        mime = "audio/mpeg"
        if "wav" in formats:
            mime = "audio/wav"
        elif "mov" in formats:
            mime = "audio/mp4"
        elif "webm" in formats or "matroska" in formats:
            mime = "audio/webm"
        elif "ogg" in formats:
            mime = "audio/ogg"
        return "audio", mime, duration
    raise MediaError("文件中没有有效的音轨或视频轨")


def jpeg(image):
    output = io.BytesIO()
    image.convert("RGB").save(output, "JPEG", quality=86)
    return output.getvalue()


def masked_image(content, masks):
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(content))).convert("RGB")
    for rect in masks:
        x, y, width, height = rect["x"], rect["y"], rect["width"], rect["height"]
        box = (
            int(x * image.width),
            int(y * image.height),
            min(image.width, int((x + width) * image.width)),
            min(image.height, int((y + height) * image.height)),
        )
        if box[2] <= box[0] or box[3] <= box[1]:
            continue
        region = image.crop(box)
        # Opaque masking removes recoverable face detail and text in the selected region.
        region = Image.new("RGB", region.size, "#c3cfc6")
        image.paste(region, box)
    return jpeg(image)


@lru_cache(maxsize=1)
def asr_model():
    cache = settings().modelscope_cache.resolve()
    cache.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.environ.setdefault("MODELSCOPE_CACHE", str(cache))
    os.environ.setdefault("TORCH_HOME", str(cache / "torch"))
    # FunASR 1.2 uses distutils, which setuptools provides on Python 3.12.
    importlib.import_module("setuptools")
    from funasr import AutoModel

    return AutoModel(
        model=settings().asr_model,
        vad_model="fsmn-vad",
        punc_model="ct-punc",
        device=settings().asr_device,
        disable_update=True,
    )


def local_transcribe(path):
    if not settings().local_asr_enabled:
        return []
    try:
        model = asr_model()
        result = model.generate(
            input=str(path), sentence_timestamp=True, batch_size_s=60
        )
        segments = result[0].get("sentence_info", []) if result else []
        if segments:
            return [
                {
                    "start": entry.get("start", 0) / 1000,
                    "end": entry.get("end", 0) / 1000,
                    "text": entry.get("text", ""),
                    "speaker": "待教师确认",
                    "confirmed": False,
                }
                for entry in segments
            ]
        text = result[0].get("text", "") if result else ""
        return (
            [
                {
                    "start": 0,
                    "end": 0,
                    "text": text,
                    "speaker": "待教师确认",
                    "confirmed": False,
                }
            ]
            if text
            else []
        )
    except ImportError:
        raise MediaError(
            "本地语音模块尚未安装，请安装 requirements-asr.txt 后重试，也可人工补录原话"
        ) from None
    except Exception:
        raise MediaError("本地语音转写失败，材料已保留，可重试或人工补录") from None


def video_timestamps(source):
    timing = run_media([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-select_streams", "v:0", "-show_entries", "frame=best_effort_timestamp_time",
        "-of", "json", str(source),
    ])
    timestamps = sorted({
        float(frame["best_effort_timestamp_time"])
        for frame in json.loads(timing.stdout).get("frames", [])
        if "best_effort_timestamp_time" in frame
    })
    if not timestamps:
        raise MediaError("视频中没有可读取的画面")
    return timestamps


def read_video_frame(source, timestamp):
    result = run_media([
        "ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-ss", str(timestamp), "-i", str(source), "-frames:v", "1",
        "-vf", "scale=1280:1280:force_original_aspect_ratio=decrease",
        "-pix_fmt", "yuvj420p", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
    ])
    try:
        with Image.open(io.BytesIO(result.stdout)) as image:
            return image.convert("RGB")
    except OSError:
        raise MediaError("选定时间点的画面无法读取，素材已保留") from None


def encode_video_playback(source, output):
    run_media([
        "ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(source),
        "-map", "0:v:0", "-map", "0:a?",
        "-vf", r"scale=trunc(min(1280\,iw)/2)*2:-2",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "25", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-movflags", "+faststart", "-threads", "2", "-y", str(output),
    ])


def prepare_asset(asset, *, max_frames=MAX_VIDEO_FRAMES, interval=10, transcribe=True):
    storage = Storage()
    frames = []
    transcript = []
    with tempfile.TemporaryDirectory(prefix="compass-media-") as directory:
        source = Path(directory) / ("source" + Path(asset.filename).suffix.lower())
        source.write_bytes(storage.read(asset.key))
        if asset.kind == "image":
            image = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
            image.thumbnail((1280, 1280))
            frame_images = [(0, image)]
        elif asset.kind == "video":
            frame_images = []
            timestamps = video_timestamps(source)
            count = min(
                max_frames, len(timestamps), max(2, int(asset.duration / interval) + 1)
            )
            for index in range(count):
                target = asset.duration * (index + 0.5) / count
                timestamp = min(timestamps, key=lambda value: abs(value - target))
                frame_images.append((timestamp, read_video_frame(source, timestamp)))
        else:
            frame_images = []
        full_mask = [{"x": 0, "y": 0, "width": 1, "height": 1}]
        for index, (timestamp, image) in enumerate(frame_images):
            raw_key = f"{asset.id}/frame-{index}-raw.jpg"
            safe_key = f"{asset.id}/frame-{index}-safe.jpg"
            raw = jpeg(image)
            storage.put(raw_key, raw, "image/jpeg")
            storage.put(safe_key, masked_image(raw, full_mask), "image/jpeg")
            frames.append(
                {
                    "time": timestamp,
                    "raw_key": raw_key,
                    "safe_key": safe_key,
                    "masks": full_mask,
                }
            )
        if asset.kind in {"audio", "video"}:
            info = run_media(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-show_streams",
                    "-of",
                    "json",
                    str(source),
                ],
                20,
            )
            has_audio = any(
                stream.get("codec_type") == "audio"
                for stream in json.loads(info.stdout).get("streams", [])
            )
            if has_audio:
                audio_path = Path(directory) / "audio.wav"
                run_media(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-protocol_whitelist",
                        "file,pipe",
                        "-i",
                        str(source),
                        "-vn",
                        "-ar",
                        "16000",
                        "-ac",
                        "1",
                        "-y",
                        str(audio_path),
                    ]
                )
                transcript = local_transcribe(audio_path) if transcribe else []
                storage.put_file(f"{asset.id}/playback.wav", audio_path, "audio/wav")
            if asset.kind == "video":
                playback = Path(directory) / "playback.mp4"
                encode_video_playback(source, playback)
                storage.put_file(f"{asset.id}/playback.mp4", playback, "video/mp4")
    return frames, transcript


def delete_asset(asset):
    storage = Storage()
    delete_derivatives(asset.id, asset.frames)
    storage.delete(asset.key)


def delete_derivatives(asset_id, frames):
    storage = Storage()
    keys = {
        f"{asset_id}/frame-{index}-{variant}.jpg"
        for index in range(MAX_VIDEO_FRAMES)
        for variant in ["raw", "safe"]
    }
    for frame in frames:
        keys.update([frame["raw_key"], frame["safe_key"]])
    keys.update([f"{asset_id}/playback.wav", f"{asset_id}/playback.mp4"])
    for key in keys:
        storage.delete(key)
