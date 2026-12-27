# v10.1 visual verification: compiled EXE vs web

Generated 2026-12-27T23:13:18.656Z from hidden 1440x900 runs (no visible window was opened).

## Checks

- PASS — web ground page rendered the IRFD chart and labels (labels=67 canvas=1440x743 viewBoxW=169.69)
- PASS — EXE native ground frame rendered at the same 1440x900 window (labels=67 canvas=1412x679 viewW=169.69)
- PASS — base ground zoom matches between EXE and web (published radar viewBox) (exe=1 web=1)
- PASS — one wheel-up step zooms identically on EXE and web (0.9 per step) (exe=1.11111 web=1.11111 expected=1.11111)
- PASS — web zoom-in button uses the web 0.82 factor (webButton=1.21951 expected=1.21951)
- PASS — EXE zoomed view width is 0.9 of the published base view (baseViewW=169.690 zoomedViewW=152.721)
- PASS — EXE FIT restores the published base view (exeFit=1 webBase=1)
- PASS — base label positions match between EXE and web screenshots (matched=58/67 web=67 coverage=0.866 median dx=6.73px dy=4.98px max dx=28.85px dy=17.95px)
- PASS — zoomed label positions match between EXE and web screenshots (matched=64/70 web=71 coverage=0.914 median dx=6.73px dy=4.98px max dx=28.85px dy=17.96px)
- PASS — web taxi pad draws the real IRFD chart geometry and labels (pad=362x511 viewBox=0 0 210 297 paths=205 labels=79 routeLines=2)
- PASS — web taxi pad shows the explicit no-geometry state instead of an invented grid (NO TAXIWAY GEOMETRY IN THE CHART DATA FOR IGCG. THE CHART HAS NO TAXIWAY, APRON OR PAVEMENT ELEMENTS TO DRAW.)
- PASS — hidden EXE selftest reached the V10.1 tools page in split mode (page=25 split=true)
- PASS — hidden EXE taxi pad accepted a click on the chart pad and stored a route point (taxiPoints=1)

## Ground zoom

- Web base zoom: 1 (viewBox width 169.69)
- EXE base zoom: 1 (view width 169.69)
- Web one wheel-up step: 1.11111
- EXE one wheel-up step: 1.11111
- Web zoom-in button (0.82): 1.21951
- C++ zoom buttons use the same 0.82 / 1.22 factors (source check in verify-v101-features.mjs).

## Label positions (EXE drawn boxes vs web DOM boxes, back-projected to chart view coordinates and reported in web pixels)

- Base: matched 58 of 67 EXE labels / 67 web labels; median |dx| 6.73 px, |dy| 4.98 px
- Zoomed: matched 64 of 70 EXE labels / 71 web labels; median |dx| 6.73 px, |dy| 4.98 px

## Screenshots

- `web-ground-IRFD.png` (222546 bytes) — web headless Chrome 1440x900
- `web-ground-IRFD-zoomed.png` (250798 bytes) — web headless Chrome 1440x900, one wheel-up step
- `web-taxi-pad-IRFD.png` (76605 bytes) — web headless Chrome 1440x900, real IRFD chart layout
- `web-taxi-pad-IGCG.png` (31593 bytes) — web headless Chrome 1440x900, chart with no taxiway geometry
- `exe-ground-IRFD.png` (198622 bytes) — EXE QA build, hidden offscreen frame (no visible window)
- `exe-ground-zoomed.png` (214486 bytes) — EXE QA build, hidden offscreen frame (no visible window)
- `exe-v101-taxi.png` (358911 bytes) — EXE QA build, hidden offscreen frame (no visible window)
- `exe-v101-training.png` (300599 bytes) — EXE QA build, hidden offscreen frame (no visible window)

## What still needs Doruk

- The hidden QA run opens no window. A visible desktop look at the same pages (ground zoom buttons and the V10.1 taxi/training tabs) and an installer launch still need Doruk to run the EXE with his own eyes; the offscreen frames above cover the pixel/label/zoom comparison.
