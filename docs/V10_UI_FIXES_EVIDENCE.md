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

## B — Trail colour transitions (done earlier in this task, verified now)

- Web `src/radarCore.js` `TRAIL_COLOR_STOPS` and C++ `desktop/src/radar_geo.cpp` `altitudeTrailColor()` use the same stops (FL0-10 red, 10-20 red→yellow, 20-50 yellow→green, 50-100 green, 100-160 purple, 230 blue, 300 navy, 500+ black) and linearly mix every 0.1 FL (10 ft) between adjacent stops, so every band boundary is a smooth gradient. Web `trailSegmentColor()` and C++ `radar_traffic.cpp` both colour each segment by the midpoint altitude of its two points.
- Evidence: `docs/v10-shots/trail-compare-web-cpp.png`, `trail-web-same-aircraft.png`, `trail-cpp-same-aircraft.png`; `node tools/verify-radar-theme.mjs` PASS.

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
- Each segment is drawn with `altitudeTrailColor((alt[i-1] + alt[i]) * 0.5)` at 1.6 px (same stops, same midpoint rule as `radar_traffic.cpp` trails) and the last point gets a 2.4 px dot in `altitudeTrailColor(last)`.
- The QA feed used by the hidden selftest has a 1-point trail (`HISTORY TRAIL 1 PT`), so the chart shows its "not airborne / no data yet" text in the selftest screenshots; the chart path is verified by build + source parity with the web function, not by a C++ screenshot.

## Known leftovers (not Emergency Mode)

- Stored replay rows keep their always-0 `emergency` column (`src/radarExtras.js`, `inc/replay-store.php`, `src/trafficList.js`) so old recordings still read back with the same schema.
- C++ runway-parity fixtures keep `FlowAircraft::emergency` / `URGENCY_EMERGENCY` (`desktop/src/parity_features.cpp`, `runway_queue.cpp`, tested by `verify-port-parity.mjs`); nothing in the live client sets it any more.
- Two suite items stay red and are outside A-D: `verify-bug-hunt-2.mjs` (401 login env) and `verify-web-fp-browser.mjs` (8 Flight-Plan browser checks from the earlier FPL-sync window work).

## Builds and tests

- QA build `desktop/build-qa/ATC24Radar.exe`: 9,620,992 bytes, 20:37:29, exit 0.
- Release build `desktop/build-release/ATC24Radar.exe`: 9,464,320 bytes, 20:37:22, exit 0.
- Hidden selftest (1440x900, `tools/verify-headless-selftest.mjs`): `PASS (96 headless selftest checks)`, exit 0, 20:38:05–20:41:53. Log: `docs/v10-shots/ui-cpp-selftest.log`.
- Full verify loop (`run-all-verify.sh`, 20:43-20:45): PASS=130 FAIL=3. `verify-headless-selftest.mjs` PASS (96), `verify-web-fpl-sync.mjs` PASS, `verify-port-parity.mjs` PASS (49 checks), `verify-amendment-rule.mjs` / `verify-board-columns.mjs` / `verify-fpl-sync.php` PASS. The 3 failures: `verify-security-turn28.mjs` had 2 assertions stale against the earlier flightboard refactor (`mb_substr($text, 0, $limit)` + per-field `FIELD_LIMITS`, and `opts.force !== true` gate) — test updated to the real code, now PASS 58/58. `verify-bug-hunt-2.mjs` fails with 401 login_required (dev-auth environment, not this change). `verify-web-fp-browser.mjs` fails 8 browser Flight-Plan checks from the earlier FPL-sync window work (notes now carry `· PUBLISHED`, board-window sync expectations); not touched by the A-D changes.
