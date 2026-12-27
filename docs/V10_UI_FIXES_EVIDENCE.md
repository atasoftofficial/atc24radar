# V10 UI fixes (A / B / C / D) — evidence

Date: 2026-12-23 (evening, local time). Worktree: `atc24radar_atasoft_xyz_consistency-pass/atc24radar.atasoft.xyz`.
No commit, no push, no upload.

## A — Aircraft right panel: DEP/ARR alignment and Flight Plan ("command") window

Web (`src/panel.js`, `public/style-v10-redesign.css`, `public/style.css`):
- `#info-overlay #route-container` is a 3-column grid, but the legacy `.route { width: 50% }`  rule still applied inside it, so `#departure` and `#arrival` were only 69 px wide in a 139 px column and sat at the left of their columns. The v10 rule now sets `width: 100%`, so both boxes fill their column and their code + name centre under the plane badge.
- Measured (Playwright probe, 1440x900, `tools/_probe.mjs` removed afterwards): before `dep {x:26, w:69}`, `arr {x:209, w:69}`; after `dep {x:26, w:139}`, `arr {x:209, w:139}`. Evidence: `docs/v10-shots/ui-a-web-panel-route.png`.

C++ (`desktop/src/radar_panel.cpp`, `desktop/src/app_panels.cpp`):
- Route box now uses the web geometry: inner content x = panel + 25, two 139 px columns, 28 px badge in the middle (`depBox = routeBox.x + 11`, `arrBox = routeBox.x + 194`), single rounded card, amber code (18.4 px, web `--v10-amber-hi` `#ffd27a`) and 8.6 px name, both centred. Evidence: `docs/v10-shots/ui-a-cpp-panel.png` (compare with the web probe screenshot: same 139 px columns, same centres).
- The Flight Plan window (opened from the panel's FPL button) used to open at `radarScopeRect.cx() + 70` (x=790, right edge 1120) and overlapped the docked aircraft panel (starts at x=1068) by 52 px, covering the panel content. It now uses the web rule (`src/flightPlanWindow.js`): just left of the docked panel, `x = panel.x - 330 - 12`, `y = 132`. Evidence: `docs/v10-shots/ui-a-cpp-fpl-window.png` — window at x 726..1054, panel starts 1068, no overlap (same position as the web screenshot `docs/v10-shots/fpl-web-published.png`).

## B — Trail colour transitions (Turn 34: root cause + per-point sampling)

- Root cause of the "single yellow/orange trail" report on the web: every ES module import specifier was pinned to `?v=1` (147 occurrences; only the `index.php` entry scripts were versioned by mtime) and the live CDN answers `Cache-Control: max-age=14400, must-revalidate` for `/src/*.js`, overriding the `.htaccess` `no-cache` rule. Returning browsers kept old module files for up to 4 h, so the fixed colour code did not run. `tools/asset-token.mjs` hashes every `.js` module under `src/` and `public/` into one numeric token (`506920929` at hand-off); `tools/bump-web-assets.mjs` rewrites every relative `.js`/`.css` import in `src/` and `public/` and writes `inc/web-asset-token.php` (idempotent, `--check`). `inc/asset-version.php` exposes `atasoft_web_asset_version()` for that token, so `index.php` module entries and module imports share one version string; runtime asset URLs keep the mtime-based `atasoft_asset_version()` so regenerated charts/SVGs still bust.
- Second root cause (both platforms): long segments were coloured once from the midpoint of their two end points, so a sparse trail (few points, big altitude jump) or the web's provisional tail leg showed one flat colour. New shared rule `trailColorSampleCount(altA, altB, lengthPx)` (web `src/radarCore.js`, C++ `desktop/src/radar_geo.cpp`): `clamp(max(ceil(|Δalt|/1000), ceil(lengthPx/26), 1), 1, 48)`. Segments with more than one sample are split into equal sub-segments (web `src/telemetry.js`: cubic pieces via `splitTrailCurve` / `splitTrailCurvePaths`, also for the provisional tail `<g class="trail-tail">`; C++ `desktop/src/radar_traffic.cpp`: both trail loops) and each piece takes `altitudeTrailColor(altA + (altB - altA) * ((k + 0.5) / parts))`. Single-sample segments keep the original midpoint call.
- Stops unchanged: FL0-10 red, 10-20 red→yellow, 20-50 yellow→green, 50-100 green, 100-160 purple, 230 blue, 300 navy, 500+ ink, linear every 0.1 FL (10 ft), so orange (FL10-20) and yellow (FL20-50) mix smoothly with no hard cut. Ground and over-airport segments stay grey `#9aa3c9` dashed on both platforms.
- Altitude history uses the same colour stops and a shared sampled rule: `trailHistorySampleCount(altA, altB)` (web `src/radarCore.js`, C++ `desktop/src/radar_geo.cpp`, odd `clamp(ceil(|Δalt|/2000), 1, 47)` so the pair midpoint sample always stays present) in live web `buildAltitudeHistoryHTML`, replay web `src/replayScope.js` `updateAltitudeHistory` and C++ `radar_panel.cpp` ALTITUDE HISTORY. A sparse 5-point FL0→FL500 trail now draws 28 history pieces with 25 colours (web probe), not 4 flat segments.
- Web sampled trail pieces are built by one helper (`appendSampledTrailSegment`), including the provisional tail (`<g class="trail-tail">`), and `updateTrailHead` skips redraw work via `__tailEnd` when the symbol has not moved (no per-frame attribute churn on a static sparse tail). C++ both trail loops call one `drawAltitudeTrail()` helper.
- Evidence: `docs/v10-shots/trail-compare-web-cpp-turn34.png` (top row: 5-point sparse FL0→FL500 trail, web 49 pieces / 43 colours vs C++ headless selftest; bottom row: 15-point PGS12 trail, web 55 pieces vs C++), `trail-web-sparse-5pt.png`, `trail-cpp-sparse-5pt.png`, `trail-web-same-aircraft.png`, `trail-cpp-same-aircraft.png`, `turn34-trail-dom-evidence.txt`; `node tools/verify-trail-gradient.mjs` PASS, `node tools/verify-radar-theme.mjs` PASS.

## C — Emergency Mode removed (web + C++ + notes)

Web / PHP / CSS:
- Deleted `src/emergencyMode.js`, `api-emergency.php`, `tools/verify-emergency-mode.mjs`, `tools/verify-emergency-mark.mjs`.
- `src/emergency.js`: overlay/banner/dismiss, API_EMERGENCY incident block, `playEmergencySiren`, `isAircraftInEmergency`, `networkEmergencyCards`, `__atasoftServerEmergencies` removed. Traffic conflict / speed / dive / runway / go-around / alert-scope engine kept.
- `src/chat.js`: `updateEmergencies` (toast `Emergency ·`, bell, logSound) and the whole 7700 squawk guard (confirm dialog, `/api-emergency.php` publish/clear, `7700 published` toasts) removed.
- `src/topbar.js` emergency counter/tooltip, `src/telemetry.js` emergency flash/siren/announce block, `src/hover.js` EM tag, `src/badge.js` + `src/scopeAlerts.js` emergency split/chime/mark, `src/soundLog.js`, `src/shiftReport.js`, `src/toast.js`, `src/groundView.js`, `src/radarCore.js` board-squawk copy, `src/panel.js` notification value, `src/voice.js` emergency voice row removed.
- `index.php`: `notify-emergency` setting removed, "Voice Alerts (Emergency & Traffic)" → "Voice Alerts (Traffic)".
- CSS: `.emergency-mode-*`, `body.emergency-mode-active`, `.aircraft-emergency`/`.is-emergency` flash, `--siren`/`--emergency` toasts, `.scope-mark--emergency`, `.atasoft-chat-toast.is-emergency`, 7700 confirm dialog styles removed.
- Server: `api-state.php` no longer returns `emergencies`; `data.php` and `inc/upstream.php` no longer emit `isEmergencyOccuring`; `inc/maintenance.php`, `admin.php`, `tools/dev-router.php` cleaned.
- Notes: `inc/updates.php`, `CHANGELOG.md`, `updates.txt` contain 0 matches for `emergenc|7700|7600|7500|siren|api-emergency` (final grep, after the audit pass also removed the plural "emergencies" wording that the first grep missed). The same grep is 0 on the old patch notes `v614patch.txt`, `v615patch.txt`, `v616patch.txt`, `v704patch.txt` and on `robots.txt`. Product copy in `README.md`, `DEVELOPMENT.md`, `FEATURE_MATRIX.md`, `guide.php`, `docs.php`, `privacy.php`, `NOTLAR-IPPH-CALISMA.txt` was scrubbed of Emergency-Mode lines (the remaining "emergency" words are the kept Alert Center module `src/emergency.js`, the kept Centre "Emergency Divert", generic legal text in `terms.php` and the red colour note in `docs.php`). Nothing announces the removal.
- Kept on purpose (not Emergency Mode): Alert Center module name (`src/emergency.js`, `emergency-button`), Centre Mode manual "Emergency Divert" route, training scenario "THE EMERGENCY", auto-squawk refusal of 7500/7600/7700 codes.

C++ (`desktop/src`):
- Deleted `emergency_mode.h`. Removed `drawEmergencyMode()` (top red `EMERGENCY MODE` strip, overlay, chips), `emergency:close/show` actions, Esc dismiss, `EmergencyModeItem` list, `EMERGENCY` / `EMERGENCY ENDED` toasts, `EMERGENCY entry` card, siren tone, `emergency:` worker command, `setEmergency` (`/api-emergency.php` POST), `EmergencyMark`, `emergency`/`emergencyFeed` aircraft fields, `isEmergencyOccuring`/squawk-7700 flagging, `emergencies` state parsing, `applyLiveEmergencies`, `EMERGENCY` parity event, emergency rows/colours in OPS desk, traffic list, ground view, traffic engine freeze branches and emergency labels, `VolEmergency`/`NotifyEmergency` settings ("Voice Alerts (Traffic)").
- Kept on purpose: Centre `EMERGENCY DIVERT` (`centre:emergency`), training `TRN301 THE EMERGENCY`, reserved squawk codes (7500/7600/7700 never auto-assigned), runway parity fixtures, `URGENCY_EMERGENCY` rank.
- Leftover grep in `desktop/src`: only the kept items above.

## D — Altitude history chart coloured by trail stops

Web (`src/telemetry.js` `buildAltitudeHistoryHTML`):
- The single `<path stroke=altitudeToColor(...)>` is now one `<path>` per altitude step, each coloured with `trailSegmentColor({alt: prev}, {alt: next})` (same function the trail uses: `trailColorForAltitude((a+b)/2)`), and the end dot uses `trailColorForAltitude(last)`.
- Probe with a 7-point trail (1000..42000 ft): strokes `#9ed767, #3ddc84, #8567ed, #417ff6, #1d3075, #111a43, ...`, end dot `#3ddc84` — see `docs/v10-shots/ui-d-web-history-strokes.txt` and `ui-d-web-altitude-history.png`.

C++ (`desktop/src/radar_panel.cpp` ALTITUDE HISTORY):
- Each segment is drawn at 1.6 px with the shared `trailHistorySampleCount` rule: pairs with one sample keep `altitudeTrailColor((alt[i-1] + alt[i]) * 0.5)`, longer climbs are split into equal pieces coloured by `altitudeTrailColor(sampleAlt)`; the last point gets a 2.4 px dot in `altitudeTrailColor(last)`. Same stops, same sample rule as the web history.
- Hidden selftest step `73-history-pgs12` with the 15-point PGS12 trail: PASS (12 ordered midpoint colours visible, counts 5-27 px each because midpoint pieces are now shorter, threshold n >= 3); chart colours logged in `docs/v10-shots/trail-cpp-selftest-turn34.log`, screenshot `docs/v10-shots/trail-cpp-altitude-history.png`.
- Web replay scope (`src/replayScope.js` `updateAltitudeHistory`): the single blue `<polyline>` is now one `<line>` per sampled piece coloured with `trailColorForAltitude(sampleAlt)` using `trailHistorySampleCount`, styled by `.rs-alt-spark line` (`public/style-status.css`; the dead `.rs-alt-spark polyline` rule was removed).

## Known leftovers (not Emergency Mode)

- Stored replay rows keep their always-0 `emergency` column (`src/radarExtras.js`, `inc/replay-store.php`, `src/trafficList.js`) so old recordings still read back with the same schema.
- C++ runway-parity fixtures keep `FlowAircraft::emergency` / `URGENCY_EMERGENCY` (`desktop/src/parity_features.cpp`, `runway_queue.cpp`, tested by `verify-port-parity.mjs`); nothing in the live client sets it any more.
- Two suite items stay red and are outside A-D: `verify-bug-hunt-2.mjs` (401 login env) and `verify-web-fp-browser.mjs` (8 Flight-Plan browser checks from the earlier FPL-sync window work).

## Builds and tests

- Turn 34 QA build `desktop/build-qa/ATC24Radar.exe`: 9,630,208 bytes, 2026-12-24 05:00:13, sha256 starts `b40c09fdee528ba9`, exit 0 (`desktop/build.ps1 -Target all-qa`).
- Turn 34 release build `desktop/build/ATC24Radar.exe`: 9,466,880 bytes, 2026-12-24 05:08:13, sha256 starts `475b6091f0628613`, exit 0 (`desktop/build.ps1 -Target all`); packaged into `storage/desktop/10.0.0` (10 files, 13.9 MB, manifest signed with `atc24-2026-01`, "Signature verified with the pinned public key").
- Hidden selftest (1440x900, `tools/verify-headless-selftest.mjs`, QA exe, window never visible): `PASS (100 headless selftest checks)`, exit 0, including `73-history-pgs12` with the sampled history rule. Log: `docs/v10-shots/trail-cpp-selftest-turn34.log`.
- Full verify loop (`/tmp/uiturn/run-all-verify.sh`, 140 tools, local dev servers on 8124/8152): `PASS=140 FAIL=0`. The loop hides the QA exe, so `verify-headless-selftest.mjs` reports SKIP there; the real 100-check selftest run above is the separate pass.
- Trail checks: `verify-trail-gradient.mjs` PASS (web/C++ trail and history sample-count parity, both trail loops, ground dash, history colours, one content token); `verify-web-cpp-sync.mjs` PASS (40); `verify-radar-theme.mjs` PASS; `verify-aircraft-motion.mjs` PASS; `verify-v619.mjs` PASS; `node tools/bump-web-assets.mjs --check` PASS (token 506920929, still PASS after the full suite regenerated charts/layouts).
- Cache-bust token switch: the test tools that pinned old `?v=N` strings (`verify-airspace-exit`, `verify-alert-scope-web`, `verify-approach-auto`, `verify-drawer-module`, `verify-flight-planner`, `verify-go-around-rule`, `verify-hover-module`, `verify-position-claim`, `verify-security-prbl`, `verify-split-module`, `verify-toast-module`, `verify-traffic-advisor-scope`, `verify-v10`, `verify-web-fp-browser`) now accept any numeric version or import through `tools/asset-token.mjs` (`webAssetToken()`), so the content-hash token can change without breaking them.
- Earlier (pre-Turn 34) reference: QA build 9,620,992 bytes, release build 9,464,320 bytes, hidden selftest 96 checks PASS, log `docs/v10-shots/ui-cpp-selftest.log`.
