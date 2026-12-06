#!/usr/bin/env python3
"""Turn one scene master into the files the site ships, inside a weight budget.

A master is a lossless render: a PNG frame folder (f0000.png ...) or a lossless/near-lossless
video (ProRes 4444, FFV1, or high-quality H.264 as a stopgap). The scene and its budgets are
declared in assets/scenes.json; this script never guesses sizes.

For each cut (phone, laptop) it writes, into site/media/<scene>/:
  <scene>-<cut>-v<N>.avif         still (the finished state), primary
  <scene>-<cut>-v<N>.webp         still, fallback
  <scene>-<cut>-v<N>.jpg          still, last fallback and share image source
  <scene>-<cut>-v<N>.av1.mp4      clip, AV1 (Chrome, Firefox, Safari on newer iPhones)
  <scene>-<cut>-v<N>.h264.mp4     clip, H.264 (every other browser)
Each file is the smallest encode that still matches the master (SSIM at or above ssimTarget in the
manifest) and fits its budget. If the target can't be met inside the budget, the best-looking file that
fits and stays above ssimFloor ships; if none does, the run fails and the clip must be shortened,
simplified or re-rendered. AV1 is dropped when it is not smaller than H.264.

Looks: each scene names a look (assets/looks/<id>.json; default in the manifest). Grade, bloom and fog
are part of the render; the look file sets the delivery side: deband before encoding and 10-bit AV1,
so dark gradients do not band. Grain stays off: it costs more bytes than anything else.

Usage:
  python3 tools/assets/encode.py <scene-id> [--masters DIR] [--only phone|laptop] [--dry-run]
Needs ffmpeg with libsvtav1, libaom-av1, libx264 and libwebp.
"""
from __future__ import annotations

import argparse
import filecmp
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "assets" / "scenes.json"
LOOKS = ROOT / "assets" / "looks"


def run(cmd: list[str]) -> str:
    """Run a command and return stderr, which is where ffmpeg reports."""
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        sys.exit(f"command failed: {' '.join(cmd)}\n{p.stderr[-2000:]}")
    return p.stderr


def master_input(master: Path, fps: int) -> list[str]:
    """ffmpeg input args for a frame folder or a video file."""
    if master.is_dir():
        return ["-framerate", str(fps), "-i", str(master / "f%04d.png")]
    return ["-i", str(master)]


def ssim(a: Path, ref_args: list[str], w: int, h: int) -> float:
    """SSIM of an encode against the master, both scaled to the cut size."""
    err = run(["ffmpeg", "-v", "info", "-i", str(a), *ref_args, "-lavfi",
               f"[0:v]scale={w}:{h}:flags=lanczos[a];[1:v]scale={w}:{h}:flags=lanczos[b];[a][b]ssim",
               "-f", "null", "-"])
    m = re.search(r"All:([0-9.]+)", err)
    return float(m.group(1)) if m else 0.0


def fit(name: str, budget_kb: int, crfs: list[int], encode, out: Path, floor: float, measure, target: float) -> dict:
    """Smallest file that still looks like the master (SSIM >= target) and fits the budget.

    CRFs run from best quality to worst. If no file reaches the target inside the budget, the best-looking
    file that fits and stays above the floor is kept; if none does, the scene fails.
    """
    tries = []
    for crf in crfs:
        encode(crf, out)
        kb, q = out.stat().st_size / 1024, measure(out)
        tries.append((crf, kb, q))
        if q < floor:
            break
    good = [t for t in tries if t[2] >= target and t[1] <= budget_kb]
    fallback = [t for t in tries if t[2] >= floor and t[1] <= budget_kb]
    pick = min(good, key=lambda t: t[1]) if good else (max(fallback, key=lambda t: t[2]) if fallback else None)
    if pick is None:
        crf, kb, q = min(tries, key=lambda t: t[1])
        print(f"  {name:<34} no encode fits {budget_kb} KB above the quality floor (smallest {kb:.0f} KB, ssim {q:.4f})")
        return {"file": out.name, "kb": round(kb), "crf": crf, "ssim": round(q, 4), "ok": False}
    crf, kb, q = pick
    if crf != tries[-1][0]:
        encode(crf, out)
    note = "ok" if good else "ok, below target"
    print(f"  {name:<34} crf {crf:<3} {kb:7.0f} KB / {budget_kb} KB  ssim {q:.4f}  {note}")
    return {"file": out.name, "kb": round(kb), "crf": crf, "ssim": round(q, 4), "ok": True}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("scene")
    ap.add_argument("--masters", default=None, help="folder holding <scene>/<cut>/ masters")
    ap.add_argument("--only", choices=["phone", "laptop"])
    ap.add_argument("--stills-only", action="store_true", help="re-encode the stills, keep the clips")
    ap.add_argument("--dry-run", action="store_true", help="encode into a temp folder, write nothing to site/")
    args = ap.parse_args()

    spec = json.loads(MANIFEST.read_text())
    defaults, scenes = spec["defaults"], {s["id"]: s for s in spec["scenes"]}
    if args.scene not in scenes:
        sys.exit(f"unknown scene {args.scene!r}; known: {', '.join(scenes)}")
    scene = scenes[args.scene]
    masters = Path(args.masters or spec["mastersDir"]).expanduser()
    publish_dir = ROOT / "site" / "media" / scene["id"]
    report_name = f"{scene['id']}-v{scene['version']}.report.json"
    report_file = publish_dir / report_name
    if not args.dry_run:
        publish_dir.parent.mkdir(parents=True, exist_ok=True)
    # Stage the entire run on the publication filesystem. A failed cut cannot overwrite shipped media.
    with tempfile.TemporaryDirectory(prefix=f".{scene['id']}-", dir=None if args.dry_run else publish_dir.parent) as stage:
        out_dir = Path(stage)
        old = json.loads(report_file.read_text()) if report_file.exists() else {}
        report = encode_scene(args, scene, defaults, masters, out_dir, old)
        bad = [f"{c}/{k}" for c, r in report["cuts"].items() for k, v in r.items() if not v.get("ok")]
        if bad:
            sys.exit(f"FAILED (over budget or below quality floor): {', '.join(bad)}")

        # Versioned media URLs are cached as immutable. Check the whole release before publishing any file.
        files = list(out_dir.iterdir())
        conflicts = [
            file.name for file in files
            if (publish_dir / file.name).exists() and not filecmp.cmp(file, publish_dir / file.name, shallow=False)
        ]
        if not args.stills_only:
            for cut, entries in report["cuts"].items():
                av1 = entries.get("av1", {})
                if (args.only is None or cut == args.only) and av1.get("dropped"):
                    if (publish_dir / av1["file"]).exists():
                        conflicts.append(av1["file"])
        if conflicts:
            sys.exit(f"Use a new scene version for changed immutable media: {', '.join(sorted(conflicts))}")
        if args.dry_run:
            print("\nDry run passed")
            return
        (out_dir / report_name).write_text(json.dumps(report, indent=2))
        publish_dir.mkdir(exist_ok=True)
        for file in files:
            dest = publish_dir / file.name
            if not dest.exists():
                file.replace(dest)
        (out_dir / report_name).replace(report_file)
    print(f"\nwrote {publish_dir}")


def encode_scene(args, scene, defaults, masters: Path, out_dir: Path, old: dict) -> dict:
    floor = defaults["ssimFloor"]
    target = {**defaults["ssimTarget"], **scene.get("ssimTarget", {})}
    st_t, clip_t = target["still"], target["clip"]
    # The look: grade and glow are in the master; its delivery side (deband, 10-bit AV1) is applied here,
    # so every scene on one look ships the same way and a look change is one re-encode, not a re-render.
    look = json.loads((LOOKS / f"{scene.get('look', defaults.get('look', 'look-v1'))}.json").read_text())
    db = look.get("deband") if scene.get("deband", True) else None  # line-art maps have no gradients to band
    deband = f",{db['filter']}=strength={db['strength']}:radius={db['radius']}" if db else ""
    av1_fmt = "yuv420p10le" if look.get("av1TenBit") else "yuv420p"
    report = {"scene": scene["id"], "version": scene["version"], "look": look["id"], "cuts": dict(old.get("cuts", {}))}

    for cut_name, cut in scene["cuts"].items():
        if args.only and cut_name != args.only:
            continue
        w, h, fps = cut["width"], cut["height"], scene.get("fps", defaults["fps"])
        src = masters / scene["id"] / cut_name
        master = src if src.is_dir() else next(iter(sorted(src.parent.glob(f"{cut_name}.*"))), None)
        if master is None or not Path(master).exists():
            sys.exit(f"no master for {scene['id']}/{cut_name} under {masters}")
        master = Path(master)
        inp = master_input(master, fps)
        stem = f"{scene['id']}-{cut_name}-v{scene['version']}"
        b = {**defaults["budgetsKB"], **scene.get("budgetsKB", {}), **cut.get("budgetsKB", {})}
        scale = f"scale={w}:{h}:flags=lanczos{deband},format=yuv420p"
        scale_av1 = f"scale={w}:{h}:flags=lanczos{deband},format={av1_fmt}"
        print(f"{stem}  ({w}x{h} @ {fps} fps, master {master})")
        res: dict = {}

        # Still: the finished state, the clip's last frame unless the manifest names one.
        still_png = out_dir / f"{stem}.still.png"
        frame = cut.get("stillAt", scene.get("stillAt", "last"))  # "last" or seconds into the clip
        if master.is_dir():
            pngs = sorted(master.glob("f*.png"))
            pick = pngs[-1] if frame == "last" else pngs[round(float(frame) * fps)]
            run(["ffmpeg", "-y", "-v", "error", "-i", str(pick), "-vf", f"scale={w}:{h}:flags=lanczos{deband}", str(still_png)])
        else:
            image_master = master.suffix.lower() in {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".exr"}
            seek = [] if image_master or frame == "last" else ["-ss", str(frame)]
            # Overwrite the staging image for each decoded frame to keep the actual final frame.
            output = ["-update", "1"] if frame == "last" and not image_master else ["-frames:v", "1"]
            run(["ffmpeg", "-y", "-v", "error", *seek, *inp, "-vf", f"scale={w}:{h}:flags=lanczos{deband}", *output, str(still_png)])
        still_ref = ["-i", str(still_png)]

        res["avif"] = fit(f"{stem}.avif", b["still"], [24, 28, 32, 36, 40, 44, 48],
                          lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-c:v", "libaom-av1",
                                            "-still-picture", "1", "-crf", str(c), "-cpu-used", "4", "-pix_fmt", "yuv420p", str(o)]),
                          out_dir / f"{stem}.avif", floor, lambda o: ssim(o, still_ref, w, h), st_t)
        res["webp"] = fit(f"{stem}.webp", round(b["still"] * 1.5), [86, 80, 74, 68, 62, 56, 50],
                          lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-c:v", "libwebp",
                                            "-quality", str(c), "-compression_level", "6", str(o)]),
                          out_dir / f"{stem}.webp", floor, lambda o: ssim(o, still_ref, w, h), st_t)
        res["jpg"] = fit(f"{stem}.jpg", round(b["still"] * 2), [3, 4, 5, 6, 8, 10, 12, 15],
                         lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-q:v", str(c), str(o)]),
                         out_dir / f"{stem}.jpg", floor, lambda o: ssim(o, still_ref, w, h), st_t)
        still_png.unlink()

        if not cut.get("stillOnly") and not args.stills_only:
            clip_budget = b["clip"]
            res["av1"] = fit(f"{stem}.av1.mp4", clip_budget, [30, 34, 38, 42, 46, 50, 54, 58],
                             lambda c, o: run(["ffmpeg", "-y", "-v", "error", *inp, "-vf", scale_av1, "-r", str(fps), "-an",
                                               "-c:v", "libsvtav1", "-preset", "5", "-crf", str(c), "-g", str(fps * 10),
                                               "-svtav1-params", "tune=0", "-movflags", "+faststart", str(o)]),
                             out_dir / f"{stem}.av1.mp4", floor, lambda o: ssim(o, inp, w, h), clip_t)
            res["h264"] = fit(f"{stem}.h264.mp4", round(clip_budget * 1.6), [22, 24, 26, 28, 30, 32, 34, 36],
                              lambda c, o: run(["ffmpeg", "-y", "-v", "error", *inp, "-vf", scale, "-r", str(fps), "-an",
                                                "-c:v", "libx264", "-preset", "veryslow", "-crf", str(c), "-tune", "animation",
                                                "-profile:v", "high", "-movflags", "+faststart", str(o)]),
                              out_dir / f"{stem}.h264.mp4", floor, lambda o: ssim(o, inp, w, h), clip_t)
            # AV1 only earns its place when it is smaller than the H.264 file at the same look.
            if res["h264"]["ok"] and (not res["av1"]["ok"] or res["av1"]["kb"] >= res["h264"]["kb"]):
                (out_dir / res["av1"]["file"]).unlink()
                print(f"  dropped {res['av1']['file']}: not smaller than H.264")
                res["av1"] = {**res["av1"], "dropped": True, "ok": True}
        report["cuts"][cut_name] = {**old.get("cuts", {}).get(cut_name, {}), **res}

    return report


if __name__ == "__main__":
    main()
