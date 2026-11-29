#!/usr/bin/env python3
"""
Crop the user-approved 14 indoor + outdoor kindergarten zone props from the
two studio product sheets and generate all 14 1:1 PBR GLB models in parallel
via Tripo3D `image_to_model`, rotating across all configured TRIPO_API_KEYS,
then run lossless texture optimization (`optimize_glb_assets.py`).
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import subprocess
import sys
import threading
import time
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import generate_tripo_assets as gta

BRAIN_DIR = Path("/Users/jianyu/.gemini/antigravity/brain/4df4e86c-cdd0-4c41-bad0-637c0941578c")
INDOOR_SHEET = BRAIN_DIR / "tripo_props_sheet_indoor_7zones_v2_1795881040075.jpg"
OUTDOOR_SHEET = BRAIN_DIR / "tripo_props_sheet_outdoor_sports_1795881039874.jpg"
CROP_DIR = ROOT / ".runtime" / "prop_crops"

# (slot, filename, face_limit, sheet, cols, rows, col_idx, row_idx)
PROP_SPECS = [
    # Indoor 4x2 sheet
    ("prop_art_easel", "prop-art-easel.glb", 16000, INDOOR_SHEET, 4, 2, 0, 0),
    ("prop_art_table", "prop-art-table.glb", 16000, INDOOR_SHEET, 4, 2, 1, 0),
    ("prop_blocks_bridge", "prop-blocks-bridge.glb", 16000, INDOOR_SHEET, 4, 2, 2, 0),
    ("prop_puzzle_scale", "prop-puzzle-scale.glb", 16000, INDOOR_SHEET, 4, 2, 3, 0),
    ("prop_play_kitchen", "prop-play-kitchen.glb", 20000, INDOOR_SHEET, 4, 2, 0, 1),
    ("prop_music_stand", "prop-music-stand.glb", 18000, INDOOR_SHEET, 4, 2, 1, 1),
    ("prop_soft_climb", "prop-soft-climb.glb", 12000, INDOOR_SHEET, 4, 2, 2, 1),
    ("prop_pikler_arch", "prop-pikler-arch.glb", 14000, INDOOR_SHEET, 4, 2, 3, 1),
    # Outdoor 3x2 sheet
    ("prop_outdoor_beam", "prop-outdoor-beam.glb", 14000, OUTDOOR_SHEET, 3, 2, 0, 0),
    ("prop_outdoor_slide", "prop-outdoor-slide.glb", 18000, OUTDOOR_SHEET, 3, 2, 1, 0),
    ("prop_stepping_stones", "prop-stepping-stones.glb", 12000, OUTDOOR_SHEET, 3, 2, 2, 0),
    ("prop_planter_box", "prop-planter-box.glb", 18000, OUTDOOR_SHEET, 3, 2, 0, 1),
    ("prop_courtyard_tree", "prop-courtyard-tree.glb", 22000, OUTDOOR_SHEET, 3, 2, 1, 1),
    ("prop_tea_table", "prop-tea-table.glb", 16000, OUTDOOR_SHEET, 3, 2, 2, 1),
]


def crop_all() -> dict[str, Path]:
    CROP_DIR.mkdir(parents=True, exist_ok=True)
    loaded: dict[Path, Image.Image] = {}
    crops: dict[str, Path] = {}
    for slot, _fname, _fl, sheet, cols, rows, ci, ri in PROP_SPECS:
        if sheet not in loaded:
            loaded[sheet] = Image.open(sheet).convert("RGB")
        im = loaded[sheet]
        w, h = im.size
        cw = w / cols
        ch = h / rows
        # Slight inward trim (2% on internal seams) prevents any neighbor bleed
        pad_x = cw * 0.015
        pad_y = ch * 0.015
        x0 = int(max(0, ci * cw + (pad_x if ci > 0 else 0)))
        y0 = int(max(0, ri * ch + (pad_y if ri > 0 else 0)))
        x1 = int(min(w, (ci + 1) * cw - (pad_x if ci < cols - 1 else 0)))
        y1 = int(min(h, (ri + 1) * ch - (pad_y if ri < rows - 1 else 0)))
        tile = im.crop((x0, y0, x1, y1))
        # Pad into a crisp 1:1 square on matching off-white #F5F4F0 so Tripo preserves exact proportions
        side = max(tile.size) + 48
        canvas = Image.new("RGB", (side, side), (245, 244, 240))
        canvas.paste(tile, ((side - tile.width) // 2, (side - tile.height) // 2))
        out_path = CROP_DIR / f"{slot}.jpg"
        canvas.save(out_path, format="JPEG", quality=94)
        crops[slot] = out_path
    return crops


def generate_prop(api_key: str, slot: str, filename: str, face_limit: int, img_path: Path) -> tuple[str, float]:
    pub_dest = gta.PUBLIC_MODELS_DIR / filename
    if pub_dest.exists() and pub_dest.stat().st_size > 20_000:
        gta.save_manifest(slot, filename)
        return slot, pub_dest.stat().st_size / 1024.0

    token, ext = gta.upload_image(api_key, img_path)
    payload = {
        "type": "image_to_model",
        "model_version": "v2.5-20250123",
        "file": {"type": ext, "file_token": token},
        "texture": True,
        "pbr": True,
        "texture_quality": "detailed",
        "auto_size": True,
        "face_limit": face_limit,
    }
    data = gta.tripo_request(api_key, "POST", "/task", payload=payload)
    task_id = data.get("task_id")
    if not task_id:
        raise RuntimeError(f"No task_id for {slot}: {data}")
    print(f"==> [{slot}] task_id={task_id} (key={api_key[:8]}...{api_key[-4:]})", flush=True)
    url = gta.wait_for_task(api_key, task_id, slot, poll_sec=3.5, timeout_sec=420.0)
    gta.download_glb(url, pub_dest)
    if (ROOT / "frontend" / "dist").exists():
        import shutil
        gta.DIST_MODELS_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(pub_dest, gta.DIST_MODELS_DIR / filename)
    gta.save_manifest(slot, filename)
    return slot, pub_dest.stat().st_size / 1024.0


def main() -> int:
    crops = crop_all()
    print(f"Cropped {len(crops)} isolated studio product tiles -> {CROP_DIR}", flush=True)

    # Pick all keys with >= 100 balance so we can fan out across multiple accounts simultaneously!
    all_keys = gta.resolve_api_keys()
    good_keys: list[str] = []
    for k in all_keys:
        try:
            bal = int((gta.tripo_request(k, "GET", "/user/balance") or {}).get("balance") or 0)
            if bal >= 120:
                good_keys.append(k)
        except Exception:
            continue
    if not good_keys:
        print("Error: No Tripo3D keys with sufficient balance!", file=sys.stderr)
        return 1
    print(f"Using {len(good_keys)} high-balance Tripo3D key(s) for parallel image_to_model batch!", flush=True)

    failures: list[tuple[str, str]] = []
    with ThreadPoolExecutor(max_workers=min(6, len(PROP_SPECS))) as pool:
        futs = {}
        for idx, (slot, fname, fl, *_rest) in enumerate(PROP_SPECS):
            key = good_keys[idx % len(good_keys)]
            futs[pool.submit(generate_prop, key, slot, fname, fl, crops[slot])] = slot
        for fut in as_completed(futs):
            slot = futs[fut]
            try:
                done, kb = fut.result()
                print(f"[OK] {done} ready ({kb:.1f} KB)", flush=True)
            except Exception as exc:
                print(f"[ERR] {slot}: {exc}", file=sys.stderr, flush=True)
                failures.append((slot, str(exc)))

    if failures:
        print(f"Finished with {len(failures)} error(s): {failures}", file=sys.stderr)
        return 1

    print("\nRunning lossless texture optimizer across all GLBs...", flush=True)
    subprocess.run([sys.executable, str(ROOT / "tools" / "optimize_glb_assets.py")], check=True)
    print("ALL 14 7-ZONE + OUTDOOR PROPS GENERATED, OPTIMIZED & WIRED!", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
