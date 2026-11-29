#!/usr/bin/env python3
"""
Generate high-precision PBR .glb 3D assets for 见芽 OPC (One Person Class)
using the official Tripo3D v2 OpenAPI, and automatically wire them into
frontend/public/models/manifest.json (+ frontend/dist/models/ if built).

Usage:
  export TRIPO_API_KEY="tsk_..."
  python3 tools/generate_tripo_assets.py --status
  python3 tools/generate_tripo_assets.py --pilot          # 2 test assets (plant + buddy_coordinator)
  python3 tools/generate_tripo_assets.py --furniture      # 6 classroom furniture & plant models
  python3 tools/generate_tripo_assets.py --buddies        # 8 Pixar/designer-vinyl AI buddies
  python3 tools/generate_tripo_assets.py --all            # all 14 classroom assets
  python3 tools/generate_tripo_assets.py --only plant     # single slot
  python3 tools/generate_tripo_assets.py --only armchair --image path/to/ref.jpg
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import argparse
import json
import mimetypes
import os
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_MODELS_DIR = ROOT / "frontend" / "public" / "models"
DIST_MODELS_DIR = ROOT / "frontend" / "dist" / "models"
FORMAL_ENV = ROOT / ".runtime" / "formal.env"
TRIPO_BASE = "https://api.tripo3d.ai/v2/openapi"

# Cohesive Nordic Kindergarten + Designer Vinyl Figurine Art Direction
STYLE_FURNITURE = (
    "Real modern Chinese-Nordic Montessori kindergarten interior furniture, smooth beveled pale blonde birch oak wood, "
    "fresh soft mint-sage green (#99bea6) and warm cream linen fabrics, clean bright architectural visualization PBR textures, "
    "high detail, museum-grade craftsmanship, isolated single object on clean background, no floor, no text"
)

STYLE_BUDDY = (
    "Cute high-precision stylized designer vinyl figurine character (Pixar and Nintendo Animal Crossing aesthetic), "
    "full body standing upright in neutral A-pose facing forward, warm matte ceramic-vinyl skin, soft sculpted hair, "
    "cozy muted sage/cream/oatmeal teacher attire, smooth refined details, clean studio PBR textures, "
    "isolated single character, no pedestal base, no text"
)

CATALOG: dict[str, dict] = {
    "prop_ceiling_fan": {
        "group": "scene",
        "filename": "prop-ceiling-fan.glb",
        "face_limit": 18000,
        "prompt": (
            "One ceiling-mounted Nordic kindergarten fan, shown upright as it hangs, with mounting canopy at top "
            "and a small flat round ivory opal light at bottom. Exactly three slender gently curved pale oak blades "
            "in a horizontal plane, muted sage-green compact matte motor and short simple stem. Blade span 1.7m, "
            "height 0.42m, distinct high-quality PBR wood grain and smooth product finish. Isolated fan only, "
            "no ceiling, wall, platform, lettering or wires."
        ),
    },
    "prop_disc_lamp": {
        "group": "scene",
        "filename": "prop-disc-lamp.glb",
        "face_limit": 8500,
        "prompt": (
            "Single shallow ROUND Nordic ceiling light fixture, 56 cm diameter and 8 cm thick, flat on top, "
            "subtle clean matte muted sage metal rim, broad soft ivory opal disc facing downward. The diffuser does "
            "not protrude past the rim. Minimal realistic product model, isolated, no ceiling, no cord, no platform."
        ),
    },
    "prop_linear_lamp": {
        "group": "scene",
        "filename": "prop-linear-lamp.glb",
        "face_limit": 9500,
        "prompt": (
            "One minimalist Nordic linear ceiling luminaire BODY only, very slender 1.22 meter horizontal bar "
            "with rounded ends, matte warm oatmeal casing, and narrow continuous ivory opal light diffuser on "
            "its underside, precise simple product, cross section is 12 cm wide by 7 cm tall. No cables, "
            "no canopies, no ceiling, no extra fixtures, no stand. Meters-to-scale ratio is critical."
        ),
    },
    "prop_terrace_handle": {
        "group": "scene",
        "filename": "prop-terrace-handle.glb",
        "face_limit": 5200,
        "prompt": (
            "One simple vertical U-shaped exterior folding glass door pull handle, brushed champagne "
            "stainless steel with two small square mounting pads behind a straight rounded grip, 16 cm tall, "
            "grip 2 cm wide, extension 3 cm. Model the single isolated handle only, no door, scene or floor."
        ),
    },
    "prop_garden_pavilion": {
        "group": "scene",
        "filename": "prop-garden-pavilion.glb",
        "face_limit": 23000,
        "prompt": (
            "One simple Nordic natural pale oak garden pavilion for a Chinese kindergarten courtyard, rectangular "
            "footprint 4.7 m wide by 3.3 m deep and 3.2 m tall. Four slim solid pale wood posts, open on all four "
            "sides, muted taupe standing-seam low hipped roof, compact pale oak integral bench and two broad low "
            "entrance steps, warmly weathered wood with crisp joinery. Single isolated pavilion asset, no plants, "
            "pedestal, ground patch, signage, people or background landscape."
        ),
    },
    "prop_garden_tree_airier": {
        "group": "scene",
        "filename": "prop-garden-tree-airier.glb",
        "face_limit": 23000,
        "prompt": (
            "One sculptural stylized-real 3D deciduous tree for a finely modelled preschool garden. Open spreading "
            "multi-level branches, light warm cinnamon bark, fine individually modelled curved matte grey-sage green "
            "leaf clusters with airy asymmetric silhouette and spaces for sky between the branches. Match an "
            "elegant muted-sage toy-scale Nordic architectural garden, avoid flat foliage cards and spherical "
            "foam clumps. Isolated tree connected to the trunk at ground height, without soil/base, pot or text."
        ),
    },
    # ---- Furniture & Botanicals (group: furniture) ----
    "plant": {
        "group": "furniture",
        "filename": "plant-monstera.glb",
        "face_limit": 24000,
        "prompt": (
            "Lush indoor potted Monstera deliciosa plant with realistic curved split botanical leaves and slender stems "
            "in a matte warm oatmeal ceramic ribbed planter with a thin satin brass rim ring and dark soil, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "armchair": {
        "group": "furniture",
        "filename": "armchair-boucle.glb",
        "face_limit": 22000,
        "prompt": (
            "Cozy Nordic reading armchair upholstered in soft muted sage-green woven boucle fabric with plush rounded "
            "backrest cushion, gently curved armrests, and tapered pale honey-oak wooden legs, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "lounge_chair": {
        "group": "furniture",
        "filename": "lounge-chair.glb",
        "face_limit": 20000,
        "prompt": (
            "Low rounded cream-oatmeal linen nursery lounge armchair with a small sage-green accent throw pillow "
            "tucked neatly on the seat, soft fabric folds, warm minimalist Nordic design, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "table_round": {
        "group": "furniture",
        "filename": "kids-table-round.glb",
        "face_limit": 16000,
        "prompt": (
            "Low round Montessori kindergarten activity table with smooth natural pale oak wood tabletop, "
            "rounded muted sage-green safety bumper rim edge, and four sturdy tapered wooden legs, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "chair_kids": {
        "group": "furniture",
        "filename": "chair-kids.glb",
        "face_limit": 14000,
        "prompt": (
            "Adorable low Montessori kindergarten child wooden chair with curved plywood arched side legs in pale birch "
            "and softly cushioned muted sage-green seat and rounded backrest, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "chair_studio": {
        "group": "furniture",
        "filename": "chair-studio.glb",
        "face_limit": 16000,
        "prompt": (
            "Minimalist Nordic teacher studio dining chair with curved matte mint-sage green backrest and cushioned seat "
            "on slender pale blonde birch tapered legs, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "workstation_desk": {
        "group": "furniture",
        "filename": "workstation-desk.glb",
        "face_limit": 18000,
        "prompt": (
            "Compact Nordic Montessori teacher studio workstation desk with smooth rounded pale blonde birch wooden tabletop, "
            "four slender tapered blonde oak legs, low soft mint-sage wool felt organizer ledge along the back edge, "
            "a sleek open matte-cream laptop computer, a neat spiral field notebook, and a petite warm brushed-brass desk lamp on the corner, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "teepee_tent": {
        "group": "furniture",
        "filename": "teepee-tent.glb",
        "face_limit": 20000,
        "prompt": (
            "Cozy cream cotton canvas children's indoor reading teepee play tent with pale birch wooden poles, "
            "delicate pastel sage and apricot triangle fabric bunting flags around the rim, soft round cream floor cushion inside, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "piano": {
        "group": "furniture",
        "filename": "piano-upright.glb",
        "face_limit": 18000,
        "prompt": (
            "Sleek compact modern matte white upright kindergarten digital piano with black and white keys, "
            "three brass pedals, and a matching neat white wooden piano bench tucked neatly in front, "
            f"{STYLE_FURNITURE}"
        ),
    },
    # ---- Archive Gallery Boxes (Kids Keepsake Box vs. Teacher Work Dossier) ----
    "archive_box_child": {
        "group": "furniture",
        "filename": "archive-box-child.glb",
        "face_limit": 8000,
        "prompt": (
            "Adorable upright rounded-corner Nordic matte woven linen children's keepsake portfolio box in soft warm apricot-oatmeal cloth, "
            "pale birch wood round double-button toggle strap clasp on the spine, recessed ivory name-tag window, tiny debossed sprout emblem, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "archive_box_teacher_green": {
        "group": "furniture",
        "filename": "archive-box-teacher-green.glb",
        "face_limit": 8000,
        "prompt": (
            "Sleek upright architectural magazine file dossier box in deep forest pine green textured linen cloth with diagonal cutaway side "
            "holding neat cream paper folders inside, brushed champagne-brass metal spine label frame and circular brass finger-pull ring, "
            f"{STYLE_FURNITURE}"
        ),
    },
    "archive_box_teacher_walnut": {
        "group": "furniture",
        "filename": "archive-box-teacher-walnut.glb",
        "face_limit": 8000,
        "prompt": (
            "Sleek upright architectural magazine file dossier box in warm camel-walnut textured bookcloth with diagonal cutaway side "
            "holding neat cream paper folders inside, brushed champagne-brass metal spine label frame and circular brass finger-pull ring, "
            f"{STYLE_FURNITURE}"
        ),
    },
    # ---- 8 AI Classroom Buddies (group: buddies) ----
    "buddy_coordinator": {
        "group": "buddies",
        "filename": "buddy-coordinator.glb",
        "face_limit": 26000,
        "prompt": (
            "Gentle friendly kindergarten mentor character wearing round tortoiseshell glasses, warm forest-sage knit vest "
            "over cream shirt, soft oatmeal linen trousers, suede loafers, warm reassuring smile, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_media": {
        "group": "buddies",
        "filename": "buddy-media.glb",
        "face_limit": 26000,
        "prompt": (
            "Cheerful young creative photographer teacher assistant with wavy chestnut hair, dusty teal canvas jacket "
            "with a small vintage camera hanging on strap across chest, warm beige trousers, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_notice": {
        "group": "buddies",
        "filename": "buddy-notice.glb",
        "face_limit": 26000,
        "prompt": (
            "Attentive warm female early-childhood observer teacher with neat dark bob hair and tiny brass hairclip, "
            "soft terracotta-ochre cardigan over ivory blouse, holding a small field notebook neatly at side, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_recognize": {
        "group": "buddies",
        "filename": "buddy-recognize.glb",
        "face_limit": 26000,
        "prompt": (
            "Wise kind senior early-education pedagogue woman with silver-streaked soft bun hair, delicate gold glasses, "
            "warm olive-sage shawl over cream linen dress, calm encouraging smile, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_respond": {
        "group": "buddies",
        "filename": "buddy-respond.glb",
        "face_limit": 26000,
        "prompt": (
            "Warm energetic kindergarten counselor with playful curly brown ponytail, soft honey-amber knit sweater, "
            "sage apron with pocket, friendly open posture, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_assemble": {
        "group": "buddies",
        "filename": "buddy-assemble.glb",
        "face_limit": 26000,
        "prompt": (
            "Meticulous warm bookbinder archivist character with neat grey-brown parted hair, slate-blue utility shirt "
            "with rolled sleeves and warm tan canvas apron, gentle focused expression, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_daily": {
        "group": "buddies",
        "filename": "buddy-daily.glb",
        "face_limit": 26000,
        "prompt": (
            "Caring gentle preschool homeroom teacher with soft shoulder-length dark hair, dusty rose cotton pinafore "
            "over cream blouse, warm comforting smile, "
            f"{STYLE_BUDDY}"
        ),
    },
    "buddy_research": {
        "group": "buddies",
        "filename": "buddy-research.glb",
        "face_limit": 26000,
        "prompt": (
            "Thoughtful kindergarten curriculum designer with stylish wavy dark hair, light slate-mint tailored coat "
            "over cream turtleneck, calm scholarly warmth, "
            f"{STYLE_BUDDY}"
        ),
    },
}

PILOT_SLOTS = ["plant", "buddy_coordinator"]


def resolve_api_keys() -> list[str]:
    keys: list[str] = []
    for raw_list in (os.environ.get("TRIPO_API_KEYS", ""), os.environ.get("TRIPO_API_KEY", "")):
        for item in raw_list.split(","):
            k = item.strip().strip('"').strip("'")
            if k and k not in keys:
                keys.append(k)
    if FORMAL_ENV.exists():
        env_single = ""
        env_multi: list[str] = []
        for raw in FORMAL_ENV.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            val = v.strip().strip('"').strip("'")
            if k.strip() == "TRIPO_API_KEYS":
                env_multi = [x.strip() for x in val.split(",") if x.strip()]
            elif k.strip() == "TRIPO_API_KEY":
                env_single = val
        for candidate in ([env_single] if env_single else []) + env_multi:
            if candidate and candidate not in keys:
                keys.append(candidate)
    return keys


def resolve_api_key(min_balance: int = 35) -> str:
    keys = resolve_api_keys()
    if not keys:
        return ""
    for k in keys:
        try:
            bal = tripo_request(k, "GET", "/user/balance")
            if int(bal.get("balance") or 0) >= min_balance:
                return k
        except Exception:
            continue
    return keys[0]


def tripo_request(
    api_key: str,
    method: str,
    path: str,
    payload: dict | None = None,
    raw_body: bytes | None = None,
    content_type: str = "application/json",
) -> dict:
    url = f"{TRIPO_BASE}{path}"
    data = raw_body if raw_body is not None else (json.dumps(payload).encode("utf-8") if payload is not None else None)
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": "jianya-opc-tripo-client/1.0",
    }
    if data is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"Tripo API HTTP {exc.code}: {detail}") from exc
    if body.get("code", 0) != 0:
        raise RuntimeError(f"Tripo API error {body.get('code')}: {body.get('message') or body}")
    return body.get("data", {})


def upload_image(api_key: str, image_path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(image_path))
    mime = mime or "image/jpeg"
    ext = image_path.suffix.lstrip(".").lower() or "jpg"
    boundary = f"----TripoBoundary{uuid.uuid4().hex}"
    file_bytes = image_path.read_bytes()
    parts = [
        f"--{boundary}\r\n".encode(),
        f'Content-Disposition: form-data; name="file"; filename="{image_path.name}"\r\n'.encode(),
        f"Content-Type: {mime}\r\n\r\n".encode(),
        file_bytes,
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    body = b"".join(parts)
    data = tripo_request(
        api_key,
        "POST",
        "/upload",
        raw_body=body,
        content_type=f"multipart/form-data; boundary={boundary}",
    )
    token = data.get("image_token")
    if not token:
        raise RuntimeError(f"Unexpected upload response: {data}")
    return token, ext


def create_model_task(api_key: str, slot: str, image_path: Path | None = None) -> str:
    spec = CATALOG[slot]
    if image_path is not None:
        token, ext = upload_image(api_key, image_path)
        payload = {
            "type": "image_to_model",
            "model_version": "v2.5-20250123",
            "file": {"type": ext, "file_token": token},
            "texture": True,
            "pbr": True,
            "texture_quality": "detailed",
            "auto_size": True,
            "face_limit": spec["face_limit"],
        }
    else:
        payload = {
            "type": "text_to_model",
            "model_version": "v2.5-20250123",
            "prompt": spec["prompt"],
            "texture": True,
            "pbr": True,
            "texture_quality": "detailed",
            "auto_size": True,
            "face_limit": spec["face_limit"],
        }
    data = tripo_request(api_key, "POST", "/task", payload=payload)
    task_id = data.get("task_id")
    if not task_id:
        raise RuntimeError(f"No task_id returned for {slot}: {data}")
    return task_id


def wait_for_task(api_key: str, task_id: str, slot: str, poll_sec: float = 3.0, timeout_sec: float = 420.0) -> str:
    started = time.time()
    last_progress = -1
    while time.time() - started < timeout_sec:
        data = tripo_request(api_key, "GET", f"/task/{task_id}")
        status = data.get("status", "")
        progress = int(data.get("progress") or 0)
        if progress != last_progress:
            print(f"  [{slot}] status={status} progress={progress}%", flush=True)
            last_progress = progress
        if status == "success":
            out = data.get("output") or {}
            url = out.get("pbr_model") or out.get("model") or out.get("base_model")
            if not url:
                raise RuntimeError(f"Task {task_id} succeeded without model URL: {out}")
            return url
        if status in {"failed", "cancelled", "unknown"}:
            raise RuntimeError(f"Task {task_id} ended with status={status}: {data}")
        time.sleep(poll_sec)
    raise TimeoutError(f"Timed out waiting for Tripo task {task_id} ({slot})")


def download_glb(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".glb.tmp")
    req = urllib.request.Request(url, headers={"User-Agent": "jianya-opc-tripo-client/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp, tmp.open("wb") as fp:
        shutil.copyfileobj(resp, fp)
    tmp.replace(dest)


def load_manifest(path: Path) -> dict:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("models"), dict):
                return data
        except Exception:
            pass
    return {"version": 1, "models": {}}


MANIFEST_LOCK = threading.Lock()


def save_manifest(slot: str, filename: str) -> None:
    ts = int(time.time())
    rel_url = f"/models/{filename}?v={ts}"
    with MANIFEST_LOCK:
        for directory in (PUBLIC_MODELS_DIR, DIST_MODELS_DIR):
            if directory == DIST_MODELS_DIR and not (ROOT / "frontend" / "dist").exists():
                continue
            directory.mkdir(parents=True, exist_ok=True)
            manifest_path = directory / "manifest.json"
            manifest = load_manifest(manifest_path)
            manifest["models"][slot] = rel_url
            manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def generate_one(api_key: str, slot: str, image_path: Path | None = None) -> tuple[str, float]:
    spec = CATALOG[slot]
    print(f"==> [{slot}] Submitting task ({spec['filename']})...", flush=True)
    task_id = create_model_task(api_key, slot, image_path=image_path)
    print(f"  [{slot}] task_id={task_id}", flush=True)
    model_url = wait_for_task(api_key, task_id, slot)

    pub_dest = PUBLIC_MODELS_DIR / spec["filename"]
    download_glb(model_url, pub_dest)
    size_kb = pub_dest.stat().st_size / 1024
    print(f"  [{slot}] saved -> {pub_dest.name} ({size_kb:.1f} KB)", flush=True)

    if (ROOT / "frontend" / "dist").exists():
        dist_dest = DIST_MODELS_DIR / spec["filename"]
        dist_dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(pub_dest, dist_dest)
    save_manifest(slot, spec["filename"])
    return slot, size_kb


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate high-precision Tripo3D PBR .glb assets for 见芽 OPC")
    parser.add_argument("--status", action="store_true", help="Check Tripo3D account balance and exit")
    parser.add_argument("--pilot", action="store_true", help="Generate 2 pilot assets (plant + buddy_coordinator)")
    parser.add_argument("--furniture", action="store_true", help="Generate all furniture & plant assets")
    parser.add_argument("--buddies", action="store_true", help="Generate all 8 AI buddy figurine assets")
    parser.add_argument("--scene", action="store_true", help="Generate the approved classroom and courtyard components")
    parser.add_argument("--all", action="store_true", help="Generate all classroom assets")
    parser.add_argument("--missing", action="store_true", help="Generate only slots not yet present in manifest.json")
    parser.add_argument("--workers", type=int, default=4, help="Parallel Tripo tasks (default: 4)")
    parser.add_argument("--only", choices=sorted(CATALOG.keys()), help="Generate a single named asset slot")
    parser.add_argument("--image", type=Path, help="Optional reference image for image_to_model (requires --only)")
    parser.add_argument("--list", action="store_true", help="List available asset slots and exit")
    args = parser.parse_args()

    if args.list:
        for slot, spec in CATALOG.items():
            print(f"{slot:20s} [{spec['group']:9s}] -> {spec['filename']}")
        return 0

    api_key = resolve_api_key()
    if not api_key:
        print(
            "Error: TRIPO_API_KEY not found.\n"
            "Set it via environment variable (`export TRIPO_API_KEY=tsk_...`) or add `TRIPO_API_KEY=tsk_...` to .runtime/formal.env.",
            file=sys.stderr,
        )
        return 1

    if args.status:
        total = 0
        for idx, k in enumerate(resolve_api_keys(), 1):
            try:
                bal = tripo_request(k, "GET", "/user/balance")
                b = int(bal.get("balance") or 0)
                total += b
                print(f"Key #{idx} ({k[:8]}...{k[-4:]}): {json.dumps(bal, ensure_ascii=False)}")
            except Exception as exc:
                print(f"Key #{idx} ({k[:8]}...{k[-4:]}): error={exc}")
        print(f"Total available Tripo3D balance: {total}")
        return 0

    if args.image and not args.only:
        print("Error: --image requires --only <slot>.", file=sys.stderr)
        return 1

    existing = set(load_manifest(PUBLIC_MODELS_DIR / "manifest.json").get("models", {}).keys())

    if args.only:
        slots = [args.only]
    elif args.pilot:
        slots = list(PILOT_SLOTS)
    elif args.furniture:
        slots = [k for k, v in CATALOG.items() if v["group"] == "furniture"]
    elif args.buddies:
        slots = [k for k, v in CATALOG.items() if v["group"] == "buddies"]
    elif args.scene:
        slots = [k for k, v in CATALOG.items() if v["group"] == "scene"]
    elif args.all:
        slots = list(CATALOG.keys())
    elif args.missing:
        slots = [k for k in CATALOG.keys() if k not in existing]
    else:
        parser.print_help()
        return 0

    if args.missing and not args.only:
        slots = [s for s in slots if s not in existing]

    if not slots:
        print("All requested slots are already present in manifest.json!")
        return 0

    workers = max(1, min(args.workers, len(slots)))
    print(f"Generating {len(slots)} Tripo3D PBR asset(s) with {workers} parallel worker(s): {', '.join(slots)}", flush=True)
    failures: list[tuple[str, str]] = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {
            pool.submit(generate_one, api_key, slot, args.image if args.only == slot else None): slot
            for slot in slots
        }
        for fut in as_completed(future_map):
            slot = future_map[fut]
            try:
                done_slot, kb = fut.result()
                print(f"[OK] {done_slot} ready ({kb:.1f} KB)", flush=True)
            except Exception as exc:
                print(f"[ERR] {slot}: {exc}", file=sys.stderr, flush=True)
                failures.append((slot, str(exc)))

    if failures:
        print(f"\nCompleted with {len(failures)} error(s): {failures}", file=sys.stderr)
        return 1
    print("\nAll requested Tripo3D assets generated and wired cleanly!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
