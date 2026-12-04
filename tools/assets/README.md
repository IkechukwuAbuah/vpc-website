# Scene asset pipeline

Every scene on the site is a picture first and a clip second. The still is the finished state
and is what most visitors see first; the clip plays only when it is on screen and the visitor
can afford it. No 3D engine runs on the visitor's phone.

```
brief ─▶ render (per scene, its own process) ─▶ master ─▶ encode.py ─▶ site/media ─▶ page
 K OK       Blender / other, 2x, lossless       not in git   budgets      versioned     scene.js
```

## 1. Brief (one per scene, in assets/scenes.json)
Scene id, pages it appears on, story beat, seconds, loop or not, phone and laptop crops, alt
text, and budgets. Scene rules: reach stackers, empty handlers, crawler cranes only (no gantry
cranes); focus colour on the container, cab neutral; one movement at a time; roads reach the frame edge.

## 2. Render
Each scene gets its own production process (K, 21 Nov): the concept diorama is for blocking only.
Output a master per cut:
- clip: PNG frames `f0000.png ...` at 2x the shipped size, 25 fps, or ProRes 4444 / FFV1;
- still-only: one PNG or TIFF.
The phone cut is its own camera, not a crop. The last frame is the finished state (the still);
set `stillAt` in the manifest to pick another moment.

## 3. Masters
Kept outside git: `masters/<scene>/<cut>/` locally, synced to the Design shared drive
(Website/Masters/<scene>/v<N>/). Never edit a master in place; a new render is a new version.

## 4. Encode
```
python3 tools/assets/encode.py <scene> [--dry-run] [--only phone|laptop]
```
Per cut it writes AVIF, WebP and JPG stills and AV1 + H.264 clips to `site/media/<scene>/`,
each at the best quality that fits its budget, plus a report (size, CRF, SSIM). It fails if a
file cannot fit its budget above the quality floor: then shorten, simplify or re-render the
scene, never just lower the floor. AV1 is dropped when it is not smaller than H.264.

Default budgets: still 45 KB, clip 200 KB; hero clip 300 KB phone, 500 KB laptop.

## 5. Name and version
`site/media/<scene>/<scene>-<cut>-v<N>.<ext>`, e.g. `road-phone-v2.av1.mp4`.
Bump `version` in the manifest for any new render; old files stay until no page uses them.
Versioned names let the host cache media for a year.

## 6. Wire
Pages use one `<figure class="scene">` per scene with a `<picture>` (see the header of
`site/js/scene.js`). `scene.js` adds the clip when it is near the screen, picks the phone or laptop
cut, AV1 where supported, and skips the clip for reduced motion, Save-Data and 2G.

## 7. Check
`pnpm qa` and `pnpm qa:weigh` (see qa/README.md), then K reviews the contact sheet and a real phone.
