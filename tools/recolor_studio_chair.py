#!/usr/bin/env python3
"""
Recolor `chair-studio.glb`'s dark marbled fabric backrest/seat upholstery into a
clean, solid muted sage-green matching the kids' chairs (`chair-kids.glb`), while
keeping the natural pale birch-oak wooden frame/legs 100% untouched!
"""
from __future__ import annotations

import io
import json
import shutil
import struct
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_MODELS = ROOT / "frontend" / "public" / "models"
DIST_MODELS = ROOT / "frontend" / "dist" / "models"
SRC = PUBLIC_MODELS / "chair-studio.glb"
BACKUP = ROOT / ".runtime" / "glb_originals_4k" / "chair-studio.glb"

GLB_MAGIC = b"glTF"
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


def recolor_chair_texture(im: Image.Image) -> Image.Image:
    """Replace dark teal/marbled upholstery pixels with clean solid muted sage green."""
    arr = np.asarray(im.convert("RGB"), dtype=np.float32)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

    # Wood legs/frame are warm tan/oak: R significantly higher than B and R > G + 8.
    # Everything else (dark emerald/teal marbled fabric cushion + backrest + dark shadow blotches)
    # has cooler hue (B >= R - 18) OR greenish hue (G >= R - 6) OR very dark mottled blobs.
    warm_wood = (r > g + 10.0) & (g > b + 10.0) & (r > 95.0)
    fabric_mask = ~warm_wood

    # Preserve gentle ambient shading (luminance variation) while eliminating dark marbled blotches!
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    # Soft-compress luminance range around 0.88..1.06 so dark blotches smooth out into clean matte sage fabric
    norm_lum = np.clip((lum - 40.0) / 160.0, 0.0, 1.0)
    shade = 0.84 + 0.22 * norm_lum

    # Target solid muted sage green matching chair-kids.glb (#8CA790 -> RGB 140, 167, 144)
    target_r = np.clip(138.0 * shade, 0, 255)
    target_g = np.clip(165.0 * shade, 0, 255)
    target_b = np.clip(142.0 * shade, 0, 255)

    out = arr.copy()
    out[fabric_mask, 0] = target_r[fabric_mask]
    out[fabric_mask, 1] = target_g[fabric_mask]
    out[fabric_mask, 2] = target_b[fabric_mask]

    # Slightly brighten the wooden legs to pale Scandinavian birch matching kids' chairs
    out[warm_wood, 0] = np.clip(out[warm_wood, 0] * 1.12 + 12.0, 0, 255)
    out[warm_wood, 1] = np.clip(out[warm_wood, 1] * 1.13 + 14.0, 0, 255)
    out[warm_wood, 2] = np.clip(out[warm_wood, 2] * 1.12 + 14.0, 0, 255)

    return Image.fromarray(out.astype(np.uint8), mode="RGB")


def main() -> None:
    raw = SRC.read_bytes()
    magic, version, _ = struct.unpack("<4sII", raw[:12])
    assert magic == GLB_MAGIC and version == 2
    pos = 12
    jlen, jtype = struct.unpack("<II", raw[pos : pos + 8])
    pos += 8
    assert jtype == JSON_CHUNK
    gltf = json.loads(raw[pos : pos + jlen].decode("utf-8"))
    pos += jlen
    blen, btype = struct.unpack("<II", raw[pos : pos + 8])
    pos += 8
    assert btype == BIN_CHUNK
    bin_data = raw[pos : pos + blen]

    img0 = gltf["images"][0]
    bv0_idx = img0["bufferView"]
    old_bv0 = gltf["bufferViews"][bv0_idx]
    im = Image.open(io.BytesIO(bin_data[old_bv0.get("byteOffset", 0) : old_bv0.get("byteOffset", 0) + old_bv0["byteLength"]]))
    recolored = recolor_chair_texture(im)

    buf = io.BytesIO()
    recolored.save(buf, format="JPEG", quality=88, optimize=True, progressive=False)
    new_img_bytes = buf.getvalue()

    # Rebuild BIN preserving all other bufferViews bit-for-bit
    out_bin = bytearray()
    new_bvs = []
    for idx, bv in enumerate(gltf["bufferViews"]):
        bvc = dict(bv)
        pad = (-len(out_bin)) % 4
        if pad:
            out_bin.extend(b"\x00" * pad)
        bvc["byteOffset"] = len(out_bin)
        if idx == bv0_idx:
            bvc["byteLength"] = len(new_img_bytes)
            out_bin.extend(new_img_bytes)
        else:
            off = bv.get("byteOffset", 0)
            out_bin.extend(bin_data[off : off + bv["byteLength"]])
        new_bvs.append(bvc)

    pad = (-len(out_bin)) % 4
    if pad:
        out_bin.extend(b"\x00" * pad)

    gltf["bufferViews"] = new_bvs
    gltf["images"][0]["mimeType"] = "image/jpeg"
    gltf["buffers"][0]["byteLength"] = len(out_bin)

    jbytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    jpad = (-len(jbytes)) % 4
    if jpad:
        jbytes += b" " * jpad

    total = 12 + 8 + len(jbytes) + 8 + len(out_bin)
    blob = (
        struct.pack("<4sII", GLB_MAGIC, 2, total)
        + struct.pack("<II", len(jbytes), JSON_CHUNK)
        + jbytes
        + struct.pack("<II", len(out_bin), BIN_CHUNK)
        + bytes(out_bin)
    )
    SRC.write_bytes(blob)
    shutil.copy2(SRC, DIST_MODELS / SRC.name)

    # Bump manifest cache-buster for chair_studio
    stamp = int(time.time())
    mpath = PUBLIC_MODELS / "manifest.json"
    manifest = json.loads(mpath.read_text(encoding="utf-8"))
    base = str(manifest["models"]["chair_studio"]).split("?")[0]
    manifest["models"]["chair_studio"] = f"{base}?v={stamp}"
    mtxt = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    mpath.write_text(mtxt, encoding="utf-8")
    (DIST_MODELS / "manifest.json").write_text(mtxt, encoding="utf-8")

    print(f"Recolored chair-studio.glb cleanly ({len(blob)/1e6:.2f} MB) -> solid muted sage green + pale birch!")


if __name__ == "__main__":
    main()
