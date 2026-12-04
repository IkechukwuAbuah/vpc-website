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
Each file is encoded at the best quality that fits its budget: the CRF is searched from high
quality down until the file fits. The quality floor (SSIM against the master) stops the search
from shipping a file that looks broken; the run fails instead, and the clip must be shortened,
simplified or re-rendered.

Usage:
  python3 tools/assets/encode.py <scene-id> [--masters DIR] [--only phone|laptop] [--dry-run]
Needs ffmpeg with libsvtav1, libaom-av1, libx264 and libwebp.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "assets" / "scenes.json"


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


def fit(name: str, budget_kb: int, crfs: list[int], encode, out: Path, floor: float, measure) -> dict:
    """Try each CRF from best quality down; keep the first file that fits the budget."""
    for crf in crfs:
        encode(crf, out)
        kb = out.stat().st_size / 1024
        if kb <= budget_kb:
            q = measure(out)
            status = "ok" if q >= floor else "below quality floor"
            print(f"  {name:<34} crf {crf:<3} {kb:7.0f} KB / {budget_kb} KB  ssim {q:.4f}  {status}")
            return {"file": out.name, "kb": round(kb), "crf": crf, "ssim": round(q, 4), "ok": q >= floor}
    kb = out.stat().st_size / 1024
    print(f"  {name:<34} over budget at the lowest quality tried: {kb:.0f} KB / {budget_kb} KB")
    return {"file": out.name, "kb": round(kb), "crf": crfs[-1], "ssim": None, "ok": False}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("scene")
    ap.add_argument("--masters", default=None, help="folder holding <scene>/<cut>/ masters")
    ap.add_argument("--only", choices=["phone", "laptop"])
    ap.add_argument("--dry-run", action="store_true", help="encode into a temp folder, write nothing to site/")
    args = ap.parse_args()

    spec = json.loads(MANIFEST.read_text())
    defaults, scenes = spec["defaults"], {s["id"]: s for s in spec["scenes"]}
    if args.scene not in scenes:
        sys.exit(f"unknown scene {args.scene!r}; known: {', '.join(scenes)}")
    scene = scenes[args.scene]
    masters = Path(args.masters or spec["mastersDir"]).expanduser()
    out_dir = Path(tempfile.mkdtemp()) if args.dry_run else ROOT / "site" / "media" / scene["id"]
    out_dir.mkdir(parents=True, exist_ok=True)
    floor = defaults["ssimFloor"]
    report = {"scene": scene["id"], "version": scene["version"], "cuts": {}}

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
        scale = f"scale={w}:{h}:flags=lanczos,format=yuv420p"
        print(f"{stem}  ({w}x{h} @ {fps} fps, master {master})")
        res: dict = {}

        # Still: the finished state, the clip's last frame unless the manifest names one.
        still_png = out_dir / f"{stem}.still.png"
        frame = cut.get("stillAt", "last")  # "last" or seconds into the clip
        sel = ["-sseof", "-0.1"] if frame == "last" else ["-ss", str(frame)]
        if master.suffix.lower() in {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".exr"}:
            sel = []  # a still-only master is already the picture
        if master.is_dir():
            pngs = sorted(master.glob("f*.png"))
            pick = pngs[-1] if frame == "last" else pngs[round(float(frame) * fps)]
            run(["ffmpeg", "-y", "-v", "error", "-i", str(pick), "-vf", f"scale={w}:{h}:flags=lanczos", str(still_png)])
        else:
            run(["ffmpeg", "-y", "-v", "error", *sel, *inp, "-frames:v", "1", "-vf", f"scale={w}:{h}:flags=lanczos", str(still_png)])
        still_ref = ["-i", str(still_png)]

        res["avif"] = fit(f"{stem}.avif", b["still"], [24, 28, 32, 36, 40, 44, 48],
                          lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-c:v", "libaom-av1",
                                            "-still-picture", "1", "-crf", str(c), "-cpu-used", "4", "-pix_fmt", "yuv420p", str(o)]),
                          out_dir / f"{stem}.avif", floor, lambda o: ssim(o, still_ref, w, h))
        res["webp"] = fit(f"{stem}.webp", round(b["still"] * 1.5), [86, 80, 74, 68, 62, 56, 50],
                          lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-c:v", "libwebp",
                                            "-quality", str(c), "-compression_level", "6", str(o)]),
                          out_dir / f"{stem}.webp", floor, lambda o: ssim(o, still_ref, w, h))
        res["jpg"] = fit(f"{stem}.jpg", round(b["still"] * 2), [3, 4, 5, 6, 8, 10],
                         lambda c, o: run(["ffmpeg", "-y", "-v", "error", "-i", str(still_png), "-q:v", str(c), str(o)]),
                         out_dir / f"{stem}.jpg", floor, lambda o: ssim(o, still_ref, w, h))
        still_png.unlink()

        if not cut.get("stillOnly"):
            clip_budget = b["clip"]
            res["av1"] = fit(f"{stem}.av1.mp4", clip_budget, [30, 34, 38, 42, 46, 50, 54],
                             lambda c, o: run(["ffmpeg", "-y", "-v", "error", *inp, "-vf", scale, "-r", str(fps), "-an",
                                               "-c:v", "libsvtav1", "-preset", "5", "-crf", str(c), "-g", str(fps * 10),
                                               "-svtav1-params", "tune=0", "-movflags", "+faststart", str(o)]),
                             out_dir / f"{stem}.av1.mp4", floor, lambda o: ssim(o, inp, w, h))
            res["h264"] = fit(f"{stem}.h264.mp4", round(clip_budget * 1.6), [22, 24, 26, 28, 30, 32, 34],
                              lambda c, o: run(["ffmpeg", "-y", "-v", "error", *inp, "-vf", scale, "-r", str(fps), "-an",
                                                "-c:v", "libx264", "-preset", "veryslow", "-crf", str(c), "-tune", "animation",
                                                "-profile:v", "high", "-movflags", "+faststart", str(o)]),
                              out_dir / f"{stem}.h264.mp4", floor, lambda o: ssim(o, inp, w, h))
            # AV1 only earns its place when it is smaller than the H.264 file at the same look.
            if res["av1"]["kb"] >= res["h264"]["kb"]:
                (out_dir / res["av1"]["file"]).unlink()
                print(f"  dropped {res['av1']['file']}: not smaller than H.264")
                res["av1"] = {**res["av1"], "dropped": True, "ok": True}
        report["cuts"][cut_name] = res

    (out_dir / f"{scene['id']}-v{scene['version']}.report.json").write_text(json.dumps(report, indent=2))
    bad = [f"{c}/{k}" for c, r in report["cuts"].items() for k, v in r.items() if not v["ok"]]
    print(f"\nwrote {out_dir}")
    if bad:
        sys.exit(f"FAILED (over budget or below quality floor): {', '.join(bad)}")


if __name__ == "__main__":
    main()
