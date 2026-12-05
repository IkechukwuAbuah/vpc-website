# Launch QA

Two halves: checks a machine runs on every change, and a short human pass before launch.
A line is done when its check is green or its human owner has ticked it.

```
pnpm qa            # all automated checks, phone + laptop (starts its own server)
pnpm serve         # site/ on http://localhost:5174, served like the host
pnpm qa:weigh      # page weights against qa/budgets.json (needs pnpm serve running)
pnpm test:e2e      # behaviour tests: forms, WhatsApp hand-off, track box
```

## Automated (tests/qa/qa.spec.ts, qa/weigh.mjs)

| Id | Check | How |
|----|-------|-----|
| QA-P0 | Weight: 350 KB at the load event (clips start after it); Home 1.2 MB, other pages 800 KB in total | `pnpm qa:weigh` |
| QA-P1 | Every image and clip has width/height (no layout jumps); CLS under 0.1 | spec + weigh |
| QA-P2 | Scene media follows the naming rule and assets/scenes.json | spec |
| QA-P3 | Every media, font and script file a page names exists | spec |
| QA-M1 | Reduced motion downloads no clips; still shows the finished state | spec |
| QA-A1 | No WCAG 2.1 AA violations (axe): contrast, names, focus, landmarks | spec |
| QA-A2 | Every image and clip is described or hidden from screen readers | spec |
| QA-L1 | Every internal link and anchor resolves | spec |
| QA-S1 | Title 20-65 chars, description 70-160, canonical on vpc.com.ng, one h1, lang | spec |
| QA-S2 | Open Graph title, description, image, url (share previews in WhatsApp, LinkedIn) | spec |
| QA-S3 | Sitemap lists every page and nothing else | spec |
| QA-S4 | Home carries Organization structured data (answer engines) | spec |
| QA-C1 | Copy rules: no dark/night, no "most efficient", no surveillance wording, no gantry, ports by name | spec |
| QA-C2 | No redundant label beside an icon button | spec |
| QA-F1 | Forms: required fields, WhatsApp hand-off, escaped input | tests/e2e |

## Human pass (before launch, owner in brackets)

| Id | Check |
|----|-------|
| QA-H1 | Real mid-range Android on 4G (e.g. Tecno/Infinix, Chrome): main picture in 2.5 s, scroll smooth, clips do not stutter [K] |
| QA-H2 | iPhone Safari: clips autoplay muted, no black flash before the still, safe areas [K or team] |
| QA-H3 | Design system pass, page by page, against the DS cards: type scale, spacing, buttons, one accent per screen, focus colour on the container, star holds its hover position, no eyebrow labels [Claude, then K] |
| QA-H4 | Scene review on the contact sheet: no gantry cranes, roads reach the frame edge, truck cab neutral, reach stackers read as reach stackers [K] |
| QA-H5 | Copy read-through against the brand voice guide; WatchTower first mention per page has its plain descriptor [K] |
| QA-H6 | Keyboard only: every page usable with Tab, focus always visible, menu opens and closes [Claude] |
| QA-H7 | Screen reader spot check (VoiceOver on iPhone): Home, Quote, Track [Claude] |
| QA-H8 | Outside links (WhatsApp, email, maps) open the right place; phone and email are correct [K] |
| QA-H9 | Legal: privacy and terms reviewed by counsel; no `[to confirm]` left [K] |
| QA-H10 | Search Console + Bing Webmaster: sitemap submitted after launch; share preview checked in WhatsApp and LinkedIn [Claude] |

Results land in qa/out/ (git-ignored): `weights.json`, `qa-results.json`.

## Measurement (site/js/measure.js)
Events: Track searched, Quote send tapped, Request started, WhatsApp hand-off, Contact tap (phone/email/WhatsApp),
Clip played (scene, codec), Clips off (why), Script error. Never names, numbers or message text.
Off until Vercel Web Analytics and Speed Insights are enabled and their two script paths are set at the top of
measure.js; loads only on vpc.com.ng. Until then events wait in `window.vaq` (tests read it there).
