#!/usr/bin/env python3
"""After encoding: point every page at the clips that exist.

encode.py drops an AV1 file when it is not smaller than the H.264 one, so a re-encode can add or remove
AV1 files. This adds data-av1 to each clip whose AV1 file exists and removes it where it does not.
Usage: python3 tools/assets/link.py
"""
import re
from pathlib import Path

SITE = Path(__file__).resolve().parents[2] / "site"


def fix(tag: str) -> str:
    h264 = re.search(r'data-src="(media/[^"]+)\.h264\.mp4"', tag)
    if not h264:
        return tag
    av1 = f"{h264.group(1)}.av1.mp4"
    tag = re.sub(r' data-av1="[^"]*"', "", tag)
    if (SITE / av1).exists():
        tag = tag.replace(h264.group(0), f'{h264.group(0)} data-av1="{av1}"')
    return tag


for page in sorted(SITE.glob("*.html")):
    s = page.read_text()
    new = re.sub(r"<video [^>]*>", lambda m: fix(m.group(0)), s)
    if new != s:
        page.write_text(new)
        print("updated", page.name)
