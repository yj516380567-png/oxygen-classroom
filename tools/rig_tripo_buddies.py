#!/usr/bin/env python3
"""
Auto-rig existing Tripo3D A-pose classroom buddies via Tripo v2 OpenAPI
(`animate_rig` + `animate_retarget`) to produce natural arms-down `idle`
and real leg/arm `walk` skeletal animation .glb clips!

Usage:
  python3 tools/rig_tripo_buddies.py --only buddy_coordinator
  python3 tools/rig_tripo_buddies.py --all
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import argparse
import json
import shutil
import sys
import threading
import time
from pathlib import Path

_IO_LOCK = threading.Lock()

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from generate_tripo_assets import (  # noqa: E402
    DIST_MODELS_DIR,
    PUBLIC_MODELS_DIR,
    download_glb,
    load_manifest,
    resolve_api_key,
    tripo_request,
)

# Original Tripo text_to_model task_ids from our generated 8 buddies
BUDDY_ORIGINAL_TASKS: dict[str, str] = {
    "buddy_coordinator": "ba6e0384-08ed-42fc-9c01-df461597250c",
    "buddy_media": "08661fd6-0f7c-4e31-b25f-b89486c3b643",
    "buddy_notice": "e1541ff1-2168-4711-809b-2e5b797f32c2",
    "buddy_recognize": "048adc2b-bc2d-4061-b30d-33d0cb16ff5f",
    "buddy_respond": "5ff1f97e-dc47-41a2-b493-202c65526077",
    "buddy_assemble": "7ac33846-96a6-4856-a447-c9b10c8b3408",
    "buddy_daily": "da901b3f-1be4-4544-b06d-8fd275e95d4b",
    "buddy_research": "a4b4a5dc-771c-4ed8-949d-18304e62f01e",
}

RIG_CACHE_FILE = ROOT / ".runtime" / "tripo_rig_tasks.json"


def load_rig_cache() -> dict[str, str]:
    with _IO_LOCK:
        if RIG_CACHE_FILE.exists():
            try:
                return json.loads(RIG_CACHE_FILE.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {}


def save_rig_cache(cache: dict[str, str]) -> None:
    with _IO_LOCK:
        RIG_CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        existing = {}
        if RIG_CACHE_FILE.exists():
            try:
                existing = json.loads(RIG_CACHE_FILE.read_text(encoding="utf-8"))
            except Exception:
                existing = {}
        existing.update(cache)
        RIG_CACHE_FILE.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")


def wait_task(api_key: str, task_id: str, label: str, timeout: float = 420.0) -> dict:
    started = time.time()
    last_p = -1
    while time.time() - started < timeout:
        try:
            data = tripo_request(api_key, "GET", f"/task/{task_id}")
        except Exception as exc:
            print(f"  [{label}] transient poll error ({exc}), retrying...", flush=True)
            time.sleep(3.5)
            continue
        status = data.get("status", "")
        p = int(data.get("progress") or 0)
        if p != last_p:
            print(f"  [{label}] status={status} progress={p}%", flush=True)
            last_p = p
        if status == "success":
            return data
        if status in {"failed", "cancelled", "unknown"}:
            raise RuntimeError(f"Task {task_id} ({label}) failed: {data}")
        time.sleep(3.5)
    raise TimeoutError(f"Timed out waiting for {label} ({task_id})")


def extract_model_url(data: dict) -> str:
    out = data.get("output") or {}
    url = out.get("model") or out.get("pbr_model") or out.get("model_url") or out.get("base_model")
    if not url:
        raise RuntimeError(f"No model URL in Tripo output: {out}")
    return url


def update_manifest_animated(
    slot: str,
    model_file: str,
    idle_file: str,
    walk_file: str | None,
) -> None:
    ts = int(time.time())
    with _IO_LOCK:
        for directory in (PUBLIC_MODELS_DIR, DIST_MODELS_DIR):
            if directory == DIST_MODELS_DIR and not (ROOT / "frontend" / "dist").exists():
                continue
            directory.mkdir(parents=True, exist_ok=True)
            mp = directory / "manifest.json"
            m = load_manifest(mp)
            m["models"][slot] = f"/models/{model_file}?v={ts}"
            anim_entry: dict[str, str] = {"idle": f"/models/{idle_file}?v={ts}"}
            if walk_file:
                anim_entry["walk"] = f"/models/{walk_file}?v={ts}"
            m.setdefault("animations", {})[slot] = anim_entry
            mp.write_text(json.dumps(m, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def rig_and_animate_buddy(api_key: str, slot: str, rig_only: bool = False) -> None:
    orig_id = BUDDY_ORIGINAL_TASKS[slot]
    rig_cache = load_rig_cache()
    rig_task_id = rig_cache.get(slot)
    rig_data: dict | None = None
    if not rig_task_id:
        print(f"==> [{slot}] Step 1: animate_rig (original={orig_id})...", flush=True)
        resp = tripo_request(
            api_key,
            "POST",
            "/task",
            payload={
                "type": "animate_rig",
                "original_model_task_id": orig_id,
                "out_format": "glb",
                "rig_type": "biped",
                "spec": "tripo",
            },
        )
        rig_task_id = resp["task_id"]
        print(f"  [{slot}] rig_task_id={rig_task_id}", flush=True)
        rig_data = wait_task(api_key, rig_task_id, f"{slot}:rig")
        rig_cache[slot] = rig_task_id
        save_rig_cache(rig_cache)
        print(f"  [{slot}] rig output keys: {list((rig_data.get('output') or {}).keys())}", flush=True)
    else:
        print(f"==> [{slot}] Reusing cached rig_task_id={rig_task_id}", flush=True)

    stem = slot.replace("_", "-")
    if rig_only:
        rig_name = f"{stem}-rigged.glb"
        rig_pub = PUBLIC_MODELS_DIR / rig_name
        if not rig_pub.exists() or rig_pub.stat().st_size < 1024:
            if rig_data is None:
                rig_data = tripo_request(api_key, "GET", f"/task/{rig_task_id}")
            rig_url = extract_model_url(rig_data)
            download_glb(rig_url, rig_pub)
            print(f"  [{slot}] saved {rig_name} ({rig_pub.stat().st_size / 1024:.1f} KB)", flush=True)
        else:
            print(f"==> [{slot}] Reusing existing {rig_name}", flush=True)
        if (ROOT / "frontend" / "dist").exists():
            shutil.copy2(rig_pub, DIST_MODELS_DIR / rig_name)
        update_manifest_animated(
            slot,
            model_file=rig_name,
            idle_file="buddy-coordinator-idle.glb",
            walk_file="buddy-coordinator-walk.glb",
        )
        print(f"[OK] {slot} rigged ({rig_name}) and wired to shared idle/walk clips!", flush=True)
        return

    idle_name = f"{stem}-idle.glb"
    walk_name = f"{stem}-walk.glb"

    # Step 2: Retarget natural arms-down idle animation (skip if already saved)
    idle_pub = PUBLIC_MODELS_DIR / idle_name
    if not idle_pub.exists() or idle_pub.stat().st_size < 1024:
        print(f"==> [{slot}] Step 2: animate_retarget preset:idle...", flush=True)
        idle_resp = tripo_request(
            api_key,
            "POST",
            "/task",
            payload={
                "type": "animate_retarget",
                "original_model_task_id": rig_task_id,
                "out_format": "glb",
                "animation": "preset:idle",
            },
        )
        idle_data = wait_task(api_key, idle_resp["task_id"], f"{slot}:idle")
        idle_url = extract_model_url(idle_data)
        download_glb(idle_url, idle_pub)
        print(f"  [{slot}] saved {idle_name} ({idle_pub.stat().st_size / 1024:.1f} KB)", flush=True)
    else:
        print(f"==> [{slot}] Reusing existing {idle_name}", flush=True)
    if (ROOT / "frontend" / "dist").exists():
        shutil.copy2(idle_pub, DIST_MODELS_DIR / idle_name)

    # Step 3: Retarget natural walking animation (skip if already saved)
    walk_pub = PUBLIC_MODELS_DIR / walk_name
    if not walk_pub.exists() or walk_pub.stat().st_size < 1024:
        print(f"==> [{slot}] Step 3: animate_retarget preset:walk...", flush=True)
        walk_resp = tripo_request(
            api_key,
            "POST",
            "/task",
            payload={
                "type": "animate_retarget",
                "original_model_task_id": rig_task_id,
                "out_format": "glb",
                "animation": "preset:walk",
            },
        )
        walk_data = wait_task(api_key, walk_resp["task_id"], f"{slot}:walk")
        walk_url = extract_model_url(walk_data)
        download_glb(walk_url, walk_pub)
        print(f"  [{slot}] saved {walk_name} ({walk_pub.stat().st_size / 1024:.1f} KB)", flush=True)
    else:
        print(f"==> [{slot}] Reusing existing {walk_name}", flush=True)
    if (ROOT / "frontend" / "dist").exists():
        shutil.copy2(walk_pub, DIST_MODELS_DIR / walk_name)

    update_manifest_animated(slot, idle_name, idle_name, walk_name)
    print(f"[OK] {slot} rigged + animated (idle + walk) and wired into manifest.json!", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=sorted(BUDDY_ORIGINAL_TASKS.keys()))
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--remaining", action="store_true", help="Rig all buddies except buddy_coordinator")
    parser.add_argument("--rig-only", action="store_true", help="Only run animate_rig and reuse shared idle/walk clips")
    args = parser.parse_args()

    api_key = resolve_api_key()
    if not api_key:
        print("Error: TRIPO_API_KEY missing", file=sys.stderr)
        return 1

    if args.only:
        slots = [args.only]
    elif args.remaining:
        slots = [k for k in BUDDY_ORIGINAL_TASKS.keys() if k != "buddy_coordinator"]
    elif args.all:
        slots = list(BUDDY_ORIGINAL_TASKS.keys())
    else:
        slots = ["buddy_coordinator"]
    if len(slots) > 1:
        with ThreadPoolExecutor(max_workers=min(4, len(slots))) as pool:
            futs = {pool.submit(rig_and_animate_buddy, api_key, slot, args.rig_only): slot for slot in slots}
            for fut in as_completed(futs):
                slot = futs[fut]
                fut.result()
    else:
        for slot in slots:
            rig_and_animate_buddy(api_key, slot, rig_only=args.rig_only)
    bal = tripo_request(api_key, "GET", "/user/balance")
    print("Remaining Tripo3D balance:", json.dumps(bal), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
