# Scene asset pipeline

Every scene on the site is a picture first and a clip second. From version 2 the truck scenes are stills only
(`stillOnly` in the manifest). Where a scene has a clip, its still (the clip's last frame, unless `stillAt` picks another)
is what most visitors see first; the clip plays only when it is on screen and the visitor can afford it. No 3D engine runs on the visitor's phone.

```
brief ─▶ render (per scene, its own process) ─▶ master ─▶ encode.py ─▶ site/media ─▶ page
 K OK       Blender passes + look-vN, 2x       not in git   budgets      versioned     clips.js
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
plus a report (size, CRF, SSIM). It fails if a file cannot fit its budget above the quality
floor: then shorten, simplify or re-render the scene, never just lower the floor. AV1 is
dropped when it is not smaller than H.264.

Each file is the smallest encode that still matches the master (SSIM 0.99 for clips, 0.985 for
stills) inside its budget. Default budgets: still 45 KB, clip 200 KB; hero clip 300 KB phone,
350 KB laptop. Then run `python3 tools/assets/link.py` so pages point at the AV1 files that exist.

## 4b. Look (shader and post)
Grade, bloom, fog and colour mapping are one versioned look (`assets/looks/look-vN.json`, with a Blender
compositor preset of the same name). Render passes (EXR: colour, depth, object masks) once per scene;
the look composites them into the master. Each scene names its look in the manifest (default `look-v1`),
so a new look is a re-composite and re-encode of every scene, no new 3D render, and all scenes stay matched.
The encoder applies the look's delivery side: a light deband before encoding and 10-bit AV1, so dark
gradients do not band. Line-art scenes (maps) set `"deband": false`. Grain stays off: it costs the most bytes.

## 5. Name and version
`site/media/<scene>/<scene>-<cut>-v<N>.<ext>`, e.g. `road-phone-v2.av1.mp4`.
Bump `version` in the manifest for any new render; old files stay until no page uses them.
Versioned names let the host cache media for a year.

## 6. Wire
A clip is a `<video data-clip data-src=… data-av1=… data-poster=… preload="none">` with width and
height (see the header of `site/js/clips.js`). `clips.js` sets the still only for the cut the layout
shows, loads the clip when it is near the screen (AV1 where supported), pauses it off screen, and
skips clips for reduced motion, Save-Data and 2G. Pages whose clip drives the status panel (Road,
Terminal, Proof of delivery) keep their own loop and use `window.vphClips` for the same choices.
From version 2 the truck scenes are stills only, so those pages hold the first status, the one their picture shows.
Their loop script does nothing until a `<video class="mv">` is back.
Each page preloads its hero still with a media query per cut. Still-only pictures use `<picture>`
(AVIF, WebP, JPG) with width, height and `loading="lazy"` below the first screen.

## Fonts
Self-hosted in `site/fonts/` (Manrope, Fraunces, DM Mono; latin and latin-ext). Fraunces is pinned
with fonttools: opsz 144 for display, opsz 15 as "Fraunces Text" for the small italic in status
cards. To rebuild, download the Google Fonts files and run `fonttools varLib.instancer` then
`pyftsubset --flavor=woff2`.

## 7. Check
`pnpm qa` and `pnpm qa:weigh` (see qa/README.md), then K reviews the contact sheet and a real phone.
