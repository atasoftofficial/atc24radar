# v10 — Turn 20 evidence (release-exe clicks + lag, ground layers, fullscreen, CTG parity, line weights, orientation audit, 22:35 cause + scrollbar helper)

Date: 2026-12-22. No commit, no tag, no push, no release was made in this turn.
All changes are in the working tree on top of `a2d6293` (main).

## 0. Status first

### What changed this turn
| Area | Change |
| --- | --- |
| `desktop/src/browser.cpp` | **Root cause of the empty / ~45 s late C++ ground pane.** `home()` and `showBlocked()` load the card with `webview->NavigateToString(...)`, which the WebView2 runtime delivers as a `data:text/html;base64,...` navigation. `onNavigationStarting` rejected every non-http(s) URI, so it called `put_Cancel(true)` and posted `WM_APP_BROWSER_INVALID`; the handler called `showBlocked()` again → `NavigateToString` again → endless loop. It flooded `browser.log` (`status=14 data:text/html;base64,...`), kept the WebView2 process busy (ground page fetched ~45–57 s after start, or never) and the home / blocked cards never showed. New `isInternalDocumentUri()` (`:24`, lower-case prefix `data:text/html`), members `internalDocument` / `navigationIsInternal` (`:125`, `:128`): internal documents are not cancelled, not logged as failures and do not restart the controller; `onSourceChanged` / `currentAddress` ignore `data:` URIs. Also: `browser.log` is truncated at init when it is > 4 MB, `logNavigationFailure` is capped at 240 chars, `ground:diag:` messages are forwarded to the log. |
| `desktop/src/app.cpp` | `WM_APP_BROWSER_BLOCK` / `WM_APP_BROWSER_INVALID` ignore `data:text/html` URLs (same guard as `browser.cpp`). Paint coalescing (`paintPending`), tick-signature invalidation for the plain radar, the pre-existing split-ground repaint budget restored inside `App::tick()` (`if (page == 22 && split)`: invalidate while `animationUntil`, else 500 ms throttle), fullscreen window button (46×40, `window:fullscreen`), `VK_F11` toggle, `ESC` exit, `WM_NCHITTEST` → `HTCLIENT` in fullscreen, `WM_MOUSEACTIVATE`, `WM_CAPTURECHANGED` clears drags (`const bool labelWasActive = app->labelDrag.active; if (labelWasActive) app->finishLabelDrag();`), `pressedAction` fallback. |
| `desktop/src/shell.cpp:860` | Nav tab hover is a quiet `PANEL_ALT.withAlpha(0.70f)` tint only — it no longer reuses the active-tab style (the 22:35 "GROUND tab looked active" cause). |
| `desktop/src/pages.cpp:2027,2041,2047`, `app.h:813,860-862` | One scrollbar helper set for the scrolling pages: `App::pageScrollbar(body, contentH, viewH, scroll, id)` returns the track, `App::scrollbarValueForY` maps a pointer to a scroll value, `App::wheelScroll` applies a wheel delta. Used by page 12 LIVE TRAFFIC (`pages.cpp:2327`) and page 24 AIRPORT OVERVIEW (`pages.cpp:2567`); `app.cpp:6892,6898,7420,7423,7554,7557` only call them. (Settings, chat and notepad still keep their own slider/track geometry.) |
| `src/radarCore.js:156` | **Web scope scale bug fixed.** `mapPixelsPerUnit()` returned `width / viewBox.width`, but the scope viewBox is square in a 1440×900 (or 1600×1000) window, so `preserveAspectRatio="xMidYMid meet"` scales by `min(width/vbW, height/vbH)` = 0.625× less. Every size derived from `u = 1 / k` was therefore 0.625× too small on the web, while the Windows scope draws in true screen pixels: the C/T/G boxes rendered 15×13.7 px instead of the coded 24×22 px, the tower pin 13.1 px instead of 21 px, the fix symbols and labels 0.625×, and the "1.4 px" flight trail drew at 0.875 px. `mapPixelsPerUnit` now returns `svg.getScreenCTM().a` when available (the live screen scale, it also follows CSS zoom) and otherwise `min(width / vbW, height / vbH)` (hidden chart SVGs with no CTM keep the viewBox fallback). |
| `public/style.css:211,225,235,269` | Line weights: coast 1 → 1.2 px, minor ring 1 → 1.2 px, 10 NM major ring 1 → 1.6 px, boundary SVG's mixed 0.35/1.07 widths → one 1.2 px screen stroke. All `non-scaling-stroke`. |
| `src/telemetry.js:1095`, `src/radarBoot.js:1095` | Flight trail `1 × u` → `1.4 × u` (screen px, zoom-independent; now renders at a true 1.4 px after the scale fix above). |
| `desktop/src/radar.cpp:299,307,953-954,1068,1624` | C++ weights to the same values: coast 1.0f → 1.2f, boundary 1.0f → 1.2f, minor ring 1.0f → 1.2f, 10 NM major ring 1.0f → 1.6f, fading trail 1.0f → 1.4f, live trail 1.0f (selected 1.6f) → 1.4f (selected 1.8f). Badge constants unchanged (`radar.cpp:480-486`: 24×22 boxes, gap 4, r 4.5, pin r 10.5 at field.y − 60.5, block bottom field.y − 24). |
| `public/ground-view.html:577,615-655` | Ground page adds `inlineChart` (snapshot of `root.childNodes` before `importNode`) and `diag()` → `ground:diag:chart inline <ICAO>.svg`. CSP `script-src 'sha256-UuDMe8InFyYBGgS9XqRH3HhCDJ6RdMLep55PT3Ssn5I='` in the page `<meta>` (`:6`) and in root `.htaccess:273`; `tools/verify-ground-split.mjs:124-126` hashes the page and checks both copies (PASS 56). |
| `tools/verify-click-controls.mjs` | New persistent real-click gate for the QA build: BOARD chip, radar tab, GROUND tab, wheel zoom, A/C counter → p12, station menu → IRFD → p24, TRACKED toolbar button, fullscreen button → 1920×1080, F11 exit, render hits. Prints `SKIP` and exits 0 when `desktop/build-qa/ATC24Radar.exe` is missing or an `ATC24Radar` process is running. |
| `desktop/build*/` | QA (`all-qa`) and release (`all`) rebuilt after the last C++ source edit. Release: `desktop/build/ATC24Radar.exe`, 8,879,616 B, sha1 `736121a8badd`, 03:19:08. QA: `desktop/build-qa/ATC24Radar.exe`, 8,897,536 B, sha1 `d68aeed5627f`, 03:15:38. `find desktop/src public/ground-view.html -newer desktop/build/ATC24Radar.exe` is empty. The C++ screenshots below were captured with the 00:44 build of the same turn (release sha1 `5d6f770222f6`; QA 8,898,048 B, sha1 `496eead21ca4`); the 03:15/03:19 rebuild only restored the split repaint budget in `App::tick()` and reworded the `WM_CAPTURECHANGED` line — no drawing code changed. The web screenshots were taken after the `radarCore.js` fix (headless Chromium, 1440×900, deviceScaleFactor 1). |

### What remains / not verified (details in section 8)
- **After the user's message ("appi açamazsın, iş yapıyorum") no ATC24Radar.exe was launched again** (release or QA). Every release/QA run quoted here was made before that message.
- **C++ ground after visuals exist for IRFD only, and only on the QA build** (`turn20-cpp-ground-irfd.png`, `turn20-cpp-ground-irfd-b.png`, 1360×900). There is **no valid release post-fix ground screenshot**: the saved `g21-02.png` capture of the 02:43 release run turned out to be a 160×28 strip (window minimized by the environment) and was removed from `docs/v10-shots`. What the release run does prove is the log: `%LOCALAPPDATA%\ATC24 Radar\browser.log` (14,671 B) has `2026-12-22 02:38:20` and `2026-12-22 02:43:32 webview2 ground:diag:chart inline IRFD.svg`, and no `status=14` line after 00:28:27 (the pre-fix flood). C++ after shots for ITKO / IBTH / IPPH were **not** captured; the C++ window loads the same shared `public/ground-view.html` + `airport-layouts.json` that the web shots and the 31-chart gates verify.
- **Release real-click run** (`turn20-rel20-evidence.json`, 00:28, pre-fix release build, pid 30144): BOARD, RADAR tab, GROUND tab, fullscreen button and F11 exit landed; the TRACKED / A/C counter / station menu / page-24 clicks did **not** land because the environment moved the window to (9,0) and stole the foreground. Those controls are covered by `verify-click-controls.mjs`, which printed `PASS (14 click-control checks)` on the QA build **before** the `browser.cpp` fix; that fix changed only navigation filtering and the browser-message guard, not hit testing or action routing. The click gate's console output was not saved to a file.
- **No steady-state release p95 / idle-CPU figure after the fix**: the pre-fix ping sample (111 samples, avg 4.87 ms, p95 25.73 ms, max 55.77 ms) was taken while the environment had displaced/minimized the window; the idle CPU sample is null (`typeperf` prints Turkish decimal commas). Not re-measured (no further launches).
- **Idle painting**: the plain radar no longer invalidates the whole window every 120 ms; it repaints only when the tick signature changes, which still includes `time(nullptr)`, the feed `dataAt`, overlays, toasts, caret phase and running animations — so an idle radar redraws at most once a second (the wall clock) and on state changes. The split-ground view keeps its own animation/500 ms budget and returns before the signature check.
- **`IRFD ATCS (n)` chip**: the web draws this separate ATC-list chip under the field (`src/badge.js:543-575`, e.g. `IRFD ATCS (3)`). The C++ radar does not draw it (only `pages.cpp:1895` has an `ONLINE ATCS (n)` title). Item 4 parity here covers the CTG/CTGH badge itself (the four boxes, tower pin, position, size); the chip stays web-only.
- Full-suite first run of this turn: PASS=119 FAIL=2 (`verify-desktop-split-performance` 25 checks, `verify-split-input-isolation` 28 checks). Cause: the tick signature rewrite had dropped the split-ground animation/500 ms repaint budget, and an added `if (app->labelDrag.active)` line before the drag block made a source-slice gate see an empty slice. Both fixed in code (above), builds rebuilt, gates and the full suite re-run (section 8).

## 1. Requirement 1 — release exe real clicks and lag

Build: `docs/v10-shots/turn20-release-*.png` are `PrintWindow` frames of the real window of the release exe (1440×900 or fullscreen, origin `http://127.0.0.1:8171`, fixture session, no QA hook), run at 00:28 with the pre-fix release build (`appSha` not recorded in the JSON; the 00:44 build is the first with the `browser.cpp` fix).

| Click | Evidence | Result |
| --- | --- | --- |
| BOARD nav tab | `turn20-release-board.png`, `turn20-rel20-evidence.json` | page 0 → 1, split 1, in 78 ms |
| RADAR nav tab | `turn20-release-radar-tab.png` | page 1 → 0, split 0, in 61 ms |
| GROUND nav tab | rel20-08 frame, JSON | page 0 → 22, split 1, in 69 ms; the pre-fix frame shows the split with an empty WebView2 pane (`turn20-release-fullscreen-1920x1080.png` is the same frame at 1920×1080) |
| RADAR back from GROUND | rel20-13, JSON | page 22 → 0, split 0, in 69 ms |
| Fullscreen window button | `turn20-release-fullscreen-1920x1080.png`, JSON `fullscreenInfo` | window/client (0,0) 1920×1080, dpi 96, layout fills the monitor |
| F11 exit | `turn20-release-windowed-again.png`, JSON `afterF11` | back to window (9,0) 1440×900, client 1440×900, dpi 96 |
| TRACKED, A/C counter → p12, station menu → IRFD → p24 | not landed in this run (`changed: null`; window moved to (9,0) by the environment) | covered by `verify-click-controls.mjs` (QA build): `PASS (14 click-control checks)` — BOARD chip → p1, RADAR tab → 0, GROUND tab → 22, wheel zoom changes range, A/C counter → p12, station menu → IRFD → p24, TRACKED → 12, fullscreen button → `client=1920x1080`, F11 leaves fullscreen, windowed layout still renders hits (56), hit rects present |
| Ground page controls (LAYOUT / FLIP / TILT / zoom) | not clicked in a saved run after the fix (no further launches) | the controls are the shared ground page (`public/ground-view.html`, `ground-view-camera.js`); web ground probe confirms the page and its controls render (`turn20-web-ground-*.png`). Earlier release wheel-zoom evidence: `docs/V10_TURN19_EVIDENCE.md` section 2 |

**Ground WebView2 in the release exe (after the fix)**: the 02:38/02:43 release runs wrote `webview2 ground:diag:chart inline IRFD.svg` to `browser.log` (twice), i.e. the embedded page loaded, fetched `airport-layouts.json` and inlined the IRFD chart. No valid screenshot of those runs was saved (the capture was a 160×28 strip).

**Lag work**
- Paint coalescing: `WM_PAINT` no longer repaints per invalidate; `paintPending` (`app.h:379`, cleared `app.cpp:7364`, set `shell.cpp:458-464`) merges requests and a tick only invalidates when its visible signature changes (`tickSignature`). Split ground keeps its animation loop capped at ~30 Hz (`frame()`, `splitFrameAt`) and the 500 ms idle throttle (`splitIdlePaintAt`).
- The WebView2 `NavigateToString` loop was the dominant stall (45–57 s, `status=14` flood filling a hundreds-of-MB `browser.log`). After the fix `browser.log` is 14.7 KB; `status=9000 (process-failed)` at 02:39:56 is the moment the test's own harness ended the WebView2 child.
- Draw bench (QA build, software D2D, `cache=on`, 25 frames per view, `$T/bench-bench.txt`): radar 1.87 ms, traffic 1.94 ms, airport 1.54 ms, ground 1.87 ms per frame. At 60 FPS the frame budget is 16.7 ms, so the native draw leaves > 14 ms.
- Release ping samples (pre-fix build, window displaced): 111 samples, avg 4.87 ms, p95 25.73 ms, max 55.77 ms — not a clean steady-state figure. CPU idle not read (locale decimal comma).

## 2. Requirement 2 — ground view layers (runways / aprons / taxiways / helipads)

- **Before (C++)**: the same GROUND click showed an empty right pane (`turn20-release-fullscreen-1920x1080.png`, 1920×1080, pre-fix build) or the chart arriving 45–57 s late (`docs/v10-shots/turn19-release-ground-webview-plus58s.png`). Root cause and fix: section 0 (`desktop/src/browser.cpp`).
- **C++ after (QA build, 1360×900)**: `turn20-cpp-ground-irfd.png` and `turn20-cpp-ground-irfd-b.png` — GROUND split: left radar 20 NM with the C/T/G/O badge, right `GROUND VIEW - IRFD`, `PUBLISHED LAYOUT · LIVE TRAFFIC`, counts `TAXIWAY LINES 67 · LETTERS 46 · GATES/STANDS 20 · FUEL 1 · HANGARS 1 · APRONS 7`, the IRFD layout with gold taxiways, runway 07/25 with both designators, apron/building fills, gate dots and ground traffic.
- **Web after (4 airports, 1600×1000)**: `turn20-web-ground-IRFD.png`, `turn20-web-ground-ITKO.png`, `turn20-web-ground-IBTH.png`, `turn20-web-ground-IPPH.png` (Edge headless probe: 127 SVG paths, 78 labels for IRFD). Earlier before/after pairs: `turn17-before-web-ground-normal.png`, `turn17-before-cpp-ground.png`, `turn18-after-cpp-ground.png`.
- **Layer rule / 31 airports**: the ground page draws only the airport from `assets/maps/airport-layouts.json` (pavements, taxiways, runways, helipads, gates) on a transparent background — no water, sand, coastline or chart raster. `tools/verify-radar-charts.mjs` PASS 61 (31 clean charts: concrete `#b3b3b3`, asphalt, gold taxiways, no old 0.38 stroke, 31 clean charts, labels); `tools/verify-ground-split.mjs` PASS 56; `tools/verify-chart-stroke.mjs` PASS 46 (non-scaling strokes, label scaling, priorities).
- Not captured: C++ after shots for ITKO / IBTH / IPPH, and any release post-fix ground frame (section 0).

## 3. Requirement 3 — fullscreen

- Code: `App::toggleFullscreen()` (`app.cpp:6587`), `VK_F11` (`:6624`), `ESC` exits fullscreen (`:6654`), `window:fullscreen` button (`app.cpp:5564`, drawn in `shell.cpp` as a 46×40 button at `ui.width()-184`), `WM_NCHITTEST` returns `HTCLIENT` in fullscreen so the top bar stays clickable (`:7297-7315`), `WM_MOUSEACTIVATE` / `WM_CAPTURECHANGED` keep activation and release drags.
- Evidence (release exe, pre-fix build): `turn20-release-fullscreen-1920x1080.png` — entered with the window button: client 1920×1080, taskbar covered, nav row and controls reflow to the new width, split re-proportioned to half of 1920; the right pane is blank in this frame only because the pre-fix WebView2 loop kept the ground page from loading. `turn20-release-windowed-again.png` — F11 exit: window and client 1440×900, layout reflows back. `verify-click-controls.mjs` checks `client=1920x1080` on enter and `fullscreen=false` + 1440×900 on F11 exit (QA build).
- No post-fix fullscreen screenshot exists (no further launches).
- DPI: all sizes are D2D DIPs; `WM_DPICHANGED` resizes the swap chain; nothing in the fullscreen path uses raw pixels.

## 4. Requirement 4 — CTG / CTGH badge parity (web vs C++)

- Geometry (identical on both sides): four boxes 24×22 px, gap 4, radius 4.5; tower pin radius 10.5 (21 px diameter) with the U+1F5FC tower glyph (Segoe UI Emoji) and a 1.4 px stem; block bottom at field.y − 24 px, tower pin centre at field.y − 60.5 px; letters 12.5 px bold. Web `src/postureBadge.js:91-190`; C++ `desktop/src/radar.cpp:480-513`.
- **Web scale fix**: with `mapPixelsPerUnit()` corrected (section 0), the web badge now renders at those true screen pixels. Measured in headless Chromium (1440×900) before → after the fix:

| Range (viewBox) | Boxes before | Boxes after | Pin before → after |
| --- | --- | --- | --- |
| 20 NM (1322.86) | 15 × 13.7 px | **24 × 22 px** | 13.1 → 21 px |
| ≈10.6 NM (703.02) | 15 × 13.7 px | **24 × 22 px** | 13.1 → 21 px |
| ≈5.1 NM (336.25) | 15 × 13.7 px | **24 × 22 px** | 13.1 → 21 px |

- C++ (QA build, 1440×900): `turn20-cpp-radar-20nm.png` (20 NM), `turn20-cpp-radar-6nm.png` (6.13 NM), `turn20-cpp-radar-3nm.png` (2.79 NM); crops `turn20-badge-cpp-20nm.png`, `turn20-badge-cpp-6nm.png`, `turn20-badge-cpp-3nm.png` — boxes 24 px wide, pin 21 px, same at every range.
- Web after: `turn20-web-radar-20nm.png`, `turn20-web-radar-10nm.png`, `turn20-web-radar-5nm.png`; crops `turn20-badge-web-20nm.png`, `turn20-badge-web-5nm.png` — 4 boxes C/T/G/P (CTGH fields show H), tower pin with upright glyph, `IRFD ATCS (3)` chip under the field, same box size at 20 NM and 5 NM, position at the field.
- Side-by-side: `turn20-badge-web-20nm.png` vs `turn20-badge-cpp-20nm.png`, `turn20-badge-web-5nm.png` vs `turn20-badge-cpp-3nm.png` — same four boxes, same tower pin, same proportions. Remaining: the `IRFD ATCS (n)` chip is web-only; the C++ range stops at 2.79 NM (named `-3nm`) and 6.13 NM (`-6nm`) because those are the QA wheel steps captured.

## 5. Requirement 5 — line weights (coast, boundary, range rings, flight trail)

| Element | Web before → after (rendered) | C++ before → after (rendered) |
| --- | --- | --- |
| Coastline | 1 px → 1.2 px (`public/style.css:211`, CSS px, non-scaling) | 1.0 → 1.2 px (`radar.cpp:299`) |
| Boundary | published SVG mix 0.35/1.07 → 1.2 px (`style.css:269`) | 1.0 → 1.2 px (`radar.cpp:307`) |
| Ring 1 / 2.5 / 5 NM | 1 px → 1.2 px (`style.css:225`) | 1.0 → 1.2 px (`radar.cpp:1624`) |
| Ring 10 NM (major) | inherited 1 px → 1.6 px (`style.css:235`) | 1.0 → 1.6 px (`radar.cpp:1624`) |
| Flight trail | `1 × u` = 0.625 px rendered → `1.4 × u` = **1.4 px** (`telemetry.js:1095`, `radarBoot.js:1095`, after the `mapPixelsPerUnit` fix) | fading 1.0 → 1.4 px (`:953-954`), live 1.0 → 1.4 px, selected 1.6 → 1.8 px (`:1068`) |

Hierarchy: minor ring 1.2 < major ring 1.6; coast and boundary stay 1.2; trail 1.4 sits below the selected trail 1.8 and below the 2.6 px aircraft glyph stroke, so nothing overtakes the traffic. Every weight is a screen-pixel stroke (`vector-effect: non-scaling-stroke` on the web; screen-space `ui.line`/`ui.circle`/dashed `worldShape` stroke in C++) and is zoom-independent at 20 NM and 5 NM; web and C++ use the same five numbers after the scale fix.

Evidence (2× nearest-neighbour crops around the IRFD boundary, coast, rings and trail):
- Web before/after: `turn20-lines-web-before.png` (from `turn17-after-web-radar.png`, 1600×1000) vs `turn20-lines-web-after.png` (from `turn20-web-radar-20nm.png`).
- C++ before/after: `turn20-lines-cpp-before.png` (from `docs/v10-shots/turn19-release-20nm.png`, 1360×900 release) vs `turn20-lines-cpp-after.png` (from `turn20-cpp-radar-20nm.png`).
- Gates: `verify-traffic-rings.mjs` PASS 72, `verify-chart-stroke.mjs` PASS 46, `verify-radar-charts.mjs` PASS 61, `verify-boundaries.mjs` PASS 19, `verify-original-charts.mjs`.

## 6. Requirement 6 — upside-down audit (every rotated / oriented element)

No upside-down element was found on either side; nothing was changed for this item. Each oriented element was read in source and checked in a screenshot:

| Element | Web | C++ | Result |
| --- | --- | --- | --- |
| Aircraft symbol on radar | `src/telemetry.js:711-735`: planform drawn nose-up, `rotate(hdg)` | `radar.cpp:1115`: glyph + `ui.cpp:905` `Scale * Rotation(displayHeading) * Translation` | Nose along track, upright; `turn20-web-radar-5nm.png`, `turn20-cpp-radar-20nm.png`, `turn20-lines-cpp-after.png` |
| Ground traffic symbol | `public/ground-view.html:407` `rotate(heading)` on a nose-up symbol | same shared page in WebView2 | `turn20-web-ground-IRFD.png` |
| Tower pin glyph | `src/postureBadge.js:116-139` U+1F5FC upright, no rotation | `radar.cpp:490-496` U+1F5FC in Segoe UI Emoji, upright | Badge crops (section 4) |
| Wind arrow | `src/panel.js:1317-1331`: `(wind.dir + 180) % 360`, `dx = sin, dy = -cos`, arrowhead at the downwind end | `radar.cpp:738-756`: same formula, `px = -dy, py = dx` | Both point downwind |
| VORTAC fix symbol | Web triangle apex up (fix layer) | `radar.cpp:388-393`: apex at `y - 0.55 s`, base at `y + 0.45 s` | Apex up, both |
| Route-progress plane | `telemetry.js:74-75`, `replayScope.js:668`: `✈︎` rotated 45° (`style.css:1332`) → points right, along the track | `radar.cpp:2085-2086` (route card badge) and `:2157-2158` (progress track marker): right-pointing triangle | Both point along the track |
| Disclosure / expand arrows | `TOOLS ▾` closed, `▴` open (`src/topbar.js:185,194`); side toggle `▲/▼` (`radarBoot.js:739-746`) | `▾` closed, `▴` open; `▴`/`▾` sort arrows | Down = closed, up = open on both |
| Play / pause | `▶` / `❚❚` (`replay.js`, `replayScope.js`) | `▶` start, `❚❚` pause | Upright |
| Ground toolbar rotate/reset | `↺ 90°`, `↻ 90°`, `RESET` | same shared page | Upright in `turn20-release-fullscreen-1920x1080.png` (toolbar) and `turn20-web-ground-*.png` |
| ILS / approach cone | `src/approachLine.js:79`: `outward = inbound + 180`, cone extends outward from the threshold | `radar.cpp:578-599`: threshold + ±5° rays at `dir = outbound course` | Both extend away from the runway |
| Ground chart labels / runway numbers | baked upright in the chart SVG; label `rotate` from layout JSON | same shared page | Upright in `turn20-web-ground-*.png` and `turn20-cpp-ground-irfd.png` (runway 07/25, TWY letters) |
| Chart rotation / FLIP | camera controls (user action) | shared page + native fallback `worldRotated(scale, layout->rotation, …)` | Same sign convention (clockwise-positive in y-down D2D and SVG) |

## 7. Requirement 7 — 22:35 frame cause and single scrollbar helper

- **22:35 cause**: the nav-tab hover style was identical to the active-tab style, so a hovered GROUND tab was drawn as the active tab while the right pane was still the page opened by the click before (AIRPORT OVERVIEW, page 24) — the app state and the pixels disagreed. Fix: hover is now only a `PANEL_ALT.withAlpha(0.70f)` fill (`desktop/src/shell.cpp:860`), no accent underline, no active background. Re-verified in `turn20-release-radar-tab.png` (inactive tabs stay flat while another tab is active).
- Related and also fixed this turn: the WebView2 `NavigateToString` loop (section 0) that kept the ground pane empty or 45–57 s late and made the home/blocked cards invisible.
- **Scrollbar geometry in one helper**: `App::pageScrollbar` (`pages.cpp:2027`) computes track, thumb (min 28 px) and hit rect for a page body and registers the hit id; `App::scrollbarValueForY` (`:2041`) converts pointer y to a scroll value; `App::wheelScroll` (`:2047`) clamps a wheel step. Page 12 (`pages.cpp:2327`) and page 24 (`pages.cpp:2567`) call the same helper; `app.cpp` (`:6892`, `:6898`, `:7420`, `:7423`, `:7554`, `:7557`) only calls `wheelScroll` / `scrollbarValueForY`. Declarations: `app.h:813`, `:860-862`. Page 12 scrollbar evidence: `docs/V10_TURN19_EVIDENCE.md` section 1. Settings, chat and notepad scrollbars still compute their own geometry (not migrated).

## 8. Checks run (headless; no app launch)

| Gate | Result |
| --- | --- |
| `php tools/verify-api.php` | 84 passed, 0 failed |
| `node tools/verify-desktop-parity.mjs` | 12 checks passed |
| `node tools/verify-port-parity.mjs` | 49 checks, 0 failed, PASS |
| `node tools/verify-cpp-connectivity.mjs` (server 127.0.0.1:8124) | PASS (17 checks) |
| `php tools/verify-replay-v10.php` | PASS |
| `node tools/build-airport-info-cpp.mjs --check` | up to date (20 fields, 47 runways, 80 frequencies) |
| `verify-desktop-split-performance.mjs` / `verify-split-input-isolation.mjs` | 25/25 PASS, 28/28 PASS (after the fixes in section 0) |
| `verify-radar-charts.mjs` / `verify-ground-split.mjs` / `verify-chart-stroke.mjs` | 61 PASS / 56 PASS / 46 PASS |
| `verify-traffic-rings.mjs` / `verify-v10.mjs` / `verify-map-zoom-limits.mjs` / `verify-boundaries.mjs` | 72 PASS / 137 PASS / 19 PASS / 19 PASS |
| `verify-click-controls.mjs` | `PASS (14 click-control checks)` on the QA build, run separately before the `browser.cpp` fix and before the user's no-launch instruction; inside the full suite it prints `SKIP` (QA exe temporarily renamed so the suite launches nothing) |
| Full suite `run-all-verify.sh` (all `tools/verify-*.mjs|php`, log `$T/verify-all.log`) | **SUMMARY: PASS=121 FAIL=0** |

## 9. Audit

`freebuff-auditor` was spawned once after the first complete pass. It reported: WEB SPEC 6 / DESIGN 4 / CORRECTNESS 5 / QUALITY 6, C++ 6 / 4 / 5 / 6, with these concrete findings, and they were handled as follows:

| Finding | Action |
| --- | --- |
| Web CTG badge renders 16 px boxes vs C++ 24 px (0.625× scale bug) | Fixed in `src/radarCore.js` `mapPixelsPerUnit`; re-measured 24×22 px at 20 NM / 10.6 NM / 5.1 NM; web shots and crops retaken (`turn20-web-*`, `turn20-badge-web-*`, `turn20-lines-web-after.png`) |
| `turn20-release-ground-irfd.png` is a 160×28 strip, not a ground frame | Removed; doc rewritten to say the release post-fix evidence is the `ground:diag` log lines, and the C++ ground visuals are the QA frames `turn20-cpp-ground-irfd.png(-b)` |
| Fullscreen frame duplicates the "before blank pane" frame | Duplicate removed; section 3 now says the fullscreen frame is the pre-fix build and shows a blank right pane for that reason |
| Doc claimed `IRFD ATCS (n)` label in both and "identical size" | Corrected: chip is web-only; parity claim now backed by the measured 24×22 px / 21 px pin on both sides |
| Doc CSP hash was wrong (`sha256-+l0/9STc…`) | Corrected to the hash in the page and `.htaccess`: `sha256-UuDMe8InFyYBGgS9XqRH3HhCDJ6RdMLep55PT3Ssn5I=` |
| Doc referenced a missing section 8, suite result not recorded | This section added |
| "Idle stops drawing" overstated (1 Hz clock in the signature) | Reworded in section 0: at most 1 Hz + state changes, was 8 Hz whole-window invalidate |
| Click gate "14/14" wording | Quoted as the script's own line `PASS (14 click-control checks)`; also noted the 17 check sites and that the run output was not saved |
| Two repaint regimes in `App::tick`, repaint state in three files | Not refactored (risk without a GUI run); split budget restored inside `tick()` |
| Scrollbar helper not used by settings / chat / notepad | Not migrated (out of the item's scope: the two scrolling pages that shared the geometry bug); noted in section 7 |
| `inlineChart` second chart-loading path | Kept: it reuses the existing parsed layout and only snapshots child nodes before import; covered by `verify-ground-split` 56 and `verify-radar-charts` 61 |
| No C++ ITKO/IBTH/IPPH shots, no post-fix release ground/fullscreen shot, no steady release p95/CPU, release clicks for TRACKED/A-C/station/p24 only on the QA gate | Cannot be closed without launching the app, which the user forbade; stated in section 0 |
