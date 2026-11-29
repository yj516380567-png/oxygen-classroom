#!/usr/bin/env python3
"""
Lossless-geometry GLB texture optimizer for the 3D classroom.
Tripo3D exports 3x 4096x4096 textures per model (~4.5 GB uncompressed GPU VRAM across 18 GLBs!).
This script:
  1. Backs up untouched 4K originals to .runtime/glb_originals_4k/
  2. Downscales embedded textures cleanly (preserving 100% of mesh geometry, skins & animations):
     - Buddy baseColor: 1024x1024 JPEG q=86 (PNG if alpha)
     - Buddy normal/ORM: 512x512 lossless PNG
     - Furniture/Prop baseColor: 512x512 JPEG q=85 (PNG if alpha)
     - Furniture/Prop normal/ORM: 256x256 lossless PNG
     - Animation-only clips (*-walk.glb): 64x64 JPEG placeholders (only animation track is read!)
  3. Syncs optimized GLBs + cache-busted manifest.json to both frontend/public/models and frontend/dist/models.
"""
from __future__ import annotations

import io
import json
import shutil
import struct
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_MODELS = ROOT / "frontend" / "public" / "models"
DIST_MODELS = ROOT / "frontend" / "dist" / "models"
BACKUP_DIR = ROOT / ".runtime" / "glb_originals_4k"

GLB_MAGIC = b"glTF"
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


def has_real_alpha(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        alpha = img.convert("RGBA").getchannel("A")
        lo, _ = alpha.getextrema()
        return lo < 250
    return False


def base_color_image_indices(gltf: dict) -> set[int]:
    textures = gltf.get("textures", [])
    result: set[int] = set()
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness") or {}
        tex_info = pbr.get("baseColorTexture")
        if tex_info is not None:
            tex_idx = tex_info.get("index")
            if isinstance(tex_idx, int) and 0 <= tex_idx < len(textures):
                src = textures[tex_idx].get("source")
                if isinstance(src, int):
                    result.add(src)
    return result


def optimize_glb(src_path: Path, dst_path: Path) -> tuple[int, int]:
    raw = src_path.read_bytes()
    magic, version, _total_len = struct.unpack("<4sII", raw[:12])
    if magic != GLB_MAGIC or version != 2:
        raise ValueError(f"Not a GLB v2 file: {src_path}")

    pos = 12
    json_len, json_type = struct.unpack("<II", raw[pos : pos + 8])
    pos += 8
    assert json_type == JSON_CHUNK
    gltf = json.loads(raw[pos : pos + json_len].decode("utf-8"))
    pos += json_len

    bin_data = b""
    if pos < len(raw):
        bin_len, bin_type = struct.unpack("<II", raw[pos : pos + 8])
        pos += 8
        assert bin_type == BIN_CHUNK
        bin_data = raw[pos : pos + bin_len]

    images = gltf.get("images", [])
    buffer_views = gltf.get("bufferViews", [])
    if not images or not buffer_views:
        dst_path.write_bytes(raw)
        return len(raw), len(raw)

    name = src_path.name
    is_walk_only = name.endswith("-walk.glb")
    is_buddy = name.startswith("buddy-")
    base_color_srcs = base_color_image_indices(gltf)

    image_bv_indices = {img["bufferView"]: idx for idx, img in enumerate(images) if "bufferView" in img}

    # Build new BIN buffer preserving ALL non-image bufferViews bit-for-bit with 4-byte alignment
    out_bin = bytearray()
    new_bvs: list[dict] = []
    for bv_idx, bv in enumerate(buffer_views):
        bv_copy = dict(bv)
        if bv_idx not in image_bv_indices:
            old_off = bv.get("byteOffset", 0)
            old_len = bv["byteLength"]
            pad = (-len(out_bin)) % 4
            if pad:
                out_bin.extend(b"\x00" * pad)
            bv_copy["byteOffset"] = len(out_bin)
            out_bin.extend(bin_data[old_off : old_off + old_len])
        new_bvs.append(bv_copy)

    # Encode resized images into out_bin and update their bufferViews & mimeTypes
    for img_idx, img in enumerate(images):
        if "bufferView" not in img:
            continue
        bv_idx = img["bufferView"]
        old_bv = buffer_views[bv_idx]
        old_off = old_bv.get("byteOffset", 0)
        old_len = old_bv["byteLength"]
        img_bytes = bin_data[old_off : old_off + old_len]

        im = Image.open(io.BytesIO(img_bytes))
        is_base = img_idx in base_color_srcs

        if is_walk_only:
            target = 64
            use_jpeg = True
            quality = 75
        elif is_buddy:
            if is_base:
                target = 1024
                use_jpeg = not has_real_alpha(im)
                quality = 86
            else:
                target = 512
                use_jpeg = False
                quality = 90
        else:
            if is_base:
                target = 512
                use_jpeg = not has_real_alpha(im)
                quality = 85
            else:
                target = 256
                use_jpeg = False
                quality = 90

        if max(im.size) > target:
            im = im.resize((target, target), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        if use_jpeg:
            im.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True, progressive=False)
            img["mimeType"] = "image/jpeg"
        else:
            mode = "RGBA" if has_real_alpha(im) else "RGB"
            im.convert(mode).save(buf, format="PNG", optimize=True, compress_level=6)
            img["mimeType"] = "image/png"
        encoded = buf.getvalue()

        pad = (-len(out_bin)) % 4
        if pad:
            out_bin.extend(b"\x00" * pad)
        new_bvs[bv_idx]["byteOffset"] = len(out_bin)
        new_bvs[bv_idx]["byteLength"] = len(encoded)
        out_bin.extend(encoded)

    # Pad final BIN chunk to 4-byte boundary
    pad = (-len(out_bin)) % 4
    if pad:
        out_bin.extend(b"\x00" * pad)

    gltf["bufferViews"] = new_bvs
    gltf["buffers"][0]["byteLength"] = len(out_bin)

    json_bytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    jpad = (-len(json_bytes)) % 4
    if jpad:
        json_bytes += b" " * jpad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(out_bin)
    header = struct.pack("<4sII", GLB_MAGIC, 2, total_len)
    jhdr = struct.pack("<II", len(json_bytes), JSON_CHUNK)
    bhdr = struct.pack("<II", len(out_bin), BIN_CHUNK)

    dst_path.write_bytes(header + jhdr + json_bytes + bhdr + bytes(out_bin))
    return len(raw), total_len


def main() -> None:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    DIST_MODELS.mkdir(parents=True, exist_ok=True)
    total_before = 0
    total_after = 0
    for glb in sorted(PUBLIC_MODELS.glob("*.glb")):
        backup = BACKUP_DIR / glb.name
        if not backup.exists():
            shutil.copy2(glb, backup)
        before, after = optimize_glb(backup, glb)
        shutil.copy2(glb, DIST_MODELS / glb.name)
        total_before += before
        total_after += after
        print(f"{glb.name:30s} {before/1e6:5.2f}MB -> {after/1e6:5.2f}MB ({100*(1-after/before):4.1f}% saved)")

    # Cache-bust manifest.json so browsers immediately pull the slimmed GLBs
    stamp = int(time.time())
    manifest_path = PUBLIC_MODELS / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        for k, v in list(manifest.get("models", {}).items()):
            base = str(v).split("?")[0]
            manifest["models"][k] = f"{base}?v={stamp}"
        for slot, anims in manifest.get("animations", {}).items():
            for ak, av in list(anims.items()):
                base = str(av).split("?")[0]
                anims[ak] = f"{base}?v={stamp}"
        encoded = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
        manifest_path.write_text(encoded, encoding="utf-8")
        (DIST_MODELS / "manifest.json").write_text(encoded, encoding="utf-8")

    print(f"\nTOTAL: {total_before/1e6:.2f} MB -> {total_after/1e6:.2f} MB ({100*(1-total_after/total_before):.1f}% smaller!)")


if __name__ == "__main__":
    main()
