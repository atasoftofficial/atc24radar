# v10 — Turn 27 (final) evidence: A1–A3 closed; Feature B Flight Plan window (web + C++)

All measurements and frames below are from the FINAL hidden QA build (`desktop/build-qa/ATC24Radar.exe`, 9,116,672 B). No ATC24Radar.exe was opened visibly; the hidden window was never visible or iconic (checked in every state).

## 1. What changed in this turn

**A — leftovers closed**
- `desktop/src/pages.cpp`: ATIS mono advance is measured at runtime (`atisAdvEm = textWidth("0000000000",100,false,true)/1000`), so the ink matches the web font regardless of the mono face installed.
- `desktop/src/shell.cpp`: top-bar green unified to the web LIVE colour `#4fe6b3`; clock amber `#ffd27a`.
- `tools/turn26-*.mjs`: ATIS ink, full-board ink, board compare (3-col web / 2-col C++ + full width), design compare (17 rows incl. clock amber + LIVE), bars scan/crop, evidence compose.

**B — Flight Plan window (new, web + C++)**
- Shared rules, mirrored 1:1 (same LCG/FNV constants, same notes, same 8 px clamp):
  - Web: `src/flightPlanEdit.js` (pure) + `src/flightPlanWindow.js` (DOM window, drag, DEP/ARR lists, board sync).
  - C++: `desktop/src/flightplan_window.h` (namespace `atc::fpwin`; the existing planner header `flightplan.h` is untouched), window state/draw in `app.h`, `app.cpp`, `radar.cpp`.
- FPL button on every aircraft: web `.ac-fpl-btn` child of every aircraft SVG group (`src/telemetry.js`, 24×14 px plate at +24/−31 px, amber, label `FPL`); C++ same rect and look in `radar.cpp` (`acplan:<key>` hit).
- Window (330×262 card, same layout both sides): title bar drag handle (`fp:drag`), close (`fp:close`), TYPE IFR/VFR segmented, CALLSIGN, ROUTE, CLIMB, LEVEL, DEP + list, ARR + list, SQUAWK + `AUTO` badge, note line, SAVE (`fp:save`), CLOSE. Clamped to the viewport with an 8 px margin on every drag and on resize.
- Squawk edit: empty → accepted as cleared; not 4 octal digits → refused with hint; equals another live aircraft's squawk → refused and replaced by a deterministic auto squawk that is free of every other live squawk; the `AUTO` badge and note `SQUAWK <in> IN USE - AUTO <out>` show it.
- DEP/ARR two-way: clicking a list row writes the field and highlights it; typing in the field highlights the first matching list row (same `listSel`/`fpListSel` helper both sides). The window also writes DEP/ARR/FL/squawk to the shared flight-board record (web: `setFlightField(..., {force:true,by:'FPL'})`, board listener pushes board edits back into the open window; C++: `fpEdits` saved plan overrides FL/squawk in the DEP/ARR board rows in `pages.cpp`).

## 2. A1 — Mono letter-width parity (ATIS card ink vs web)

`docs/v10-shots/turn26-atis-ink-compare.json` — **ALL_OK** (7 ink rows + line step; max |diff| **0.8 px**, allowed ≤ 2 px):

| Ink row | web x0..x1 / y | C++ x0..x1 / y | max diff |
|---|---|---|---|
| airport code IBTH | 20..62, 17.4..28.4 | 20.2..61.2, 17..28 | 0.8 |
| editor `by theonezocker1234` | 316..429, 44.4..52.4 | 316.2..429.2, 45..53 | 0.6 |
| verbatim line 1 | 31..219, mid 84.9 | 30.2..218.2, mid 84.5 | 0.8 |
| verbatim line 2 | 30..169, mid 102.9 | 30.2..169.2, mid 102.5 | 0.4 |
| line step | 18 | 18 | 0 |

Right gap after the editor text: web 16.3 px, C++ 16.1 px. `tools/turn26-atis-ink.mjs`, log `turn27` chain (`$T/ink26.log`).

## 3. A2 — Full-width board parity (web 3-column vs C++ board)

`docs/v10-shots/turn26-board-compare.json` — **ALL_OK**, PNGs `turn26-compare-board-full.png` and `turn26-compare-board-2col.png` (viewed):

| Metric | web | C++ | diff |
|---|---|---|---|
| card width / column width (1440) | 445.3 | 445.3 | 0 |
| column gap | 12 | 12 | 0 |
| first row height | 225.8 | 225.8 | 0 |
| row step (1360) | 237.8 | 237.8 | 0 |
| card height IBTH | 207.8 | 207.8 | 0 |
| columns @1440 / @1360 | 3 / – | – / 2 | same rule |
| grid left / width @1440 | 40 | 40.1 / 1359.9 | ≤ 0.1 |

Full-width ink (`tools/turn26-fullboard-ink.mjs`): **ALL_OK**, max ≤ 1.1 px.

## 4. A3 — C++ chrome at 1200 / 1280 / 1440 / 1920 + click-controls

- Hidden window measurement: **PASS (5 checks) at each of 1440×900, 1280×800, 1200×800, 1920×1080** — bar height 46 px, no clipping, same item order (17 hit boxes; logs `docs/v10-shots/turn27-measure-<w>.log`, PNGs `turn26-cpp-bar-<w>.png` + `-crop.png`, composed `turn26-cpp-bars-all.png`).
- Bar scan JSON `turn26-cpp-bars-scan.json` — **ALL_OK**: barH=46, rules proven per width (1200 narrow, 1280 narrow+compactUser, 1440/1920 none; AIRPORT/field 70/station 74/account 40 at 1200), gaps 204 / 115.3 / 138.3 / 618.3 px, no overlap; hit boxes `window:close` right edge = window width.
- `verify-click-controls`: **18/18 PASS** incl. the two station-menu-over-ground checks (log `docs/v10-shots/turn27-click-controls.log`).

## 5. Feature B tests

| Check | Result |
|---|---|
| `tools/verify-flight-plan.mjs --cpp-state <hidden run>` | **PASS (59 checks, 0 failed)**: 52 pure-rule/parity/wiring checks (conflict→auto unique + deterministic, empty accepted, free accepted, invalid refused ×5, clamp 6 cases, DEP/ARR two-way 8, board round-trip 4, JS↔C++ constant parity 5, web wiring 8, C++ wiring 8) + 7 checks on the C++ hidden run states |
| Hidden selftest, 1440×900 | **PASS (75 headless selftest checks)** — 65 prior + 10 Flight Plan checks |
| Hidden selftest, 1360×900 | **PASS (75 headless selftest checks)** |
| Full verify suite (`run-all-verify.sh`) | **PASS=127 FAIL=0** (`docs/v10-shots/turn27-verify-all.log`) |

C++ hidden-run states (`docs/v10-shots/turn27-cpp-fp-states.json`, shots `turn27-cpp-flight-plan-open.png`, `-auto.png`, `-dep-arr.png`, viewed):

| State | What it proves |
|---|---|
| 44-fp-open | FPL button on every live aircraft (`acplan:` count = aircraft count); window open 330×262 with all controls; seeded fields |
| 45-fp-squawk-conflict | typed another live aircraft's squawk (1234) → refused, `autoSquawk:true`, squawk `3405` (4 octal, ≠ 1234), note `SQUAWK 1234 IN USE - AUTO 3405`, AUTO badge |
| 46-fp-squawk-empty | empty squawk accepted: `squawk:""`, `autoSquawk:false`, note `SQUAWK CLEARED` |
| 47-fp-dep-typed | typing `ITKO` in DEP sets `dep:ITKO` and `depListSel:ITKO` (field → list) |
| 48-fp-arr-list-open | ARR list open (`listOpen:2`) with clickable `fp:pick:arr:*` rows |
| 49-fp-arr-picked | picking ITKO sets `arr:ITKO`, `arrListSel:ITKO`, list closes (list → field) |
| 50-fp-dragged | pointer drag moved the window 790,92 → 460,206 |
| 51-fp-drag-clamped-br | dragged to 5000,5000 → clamped to (1102,630): right = clientW−8, bottom = clientH−8 |
| 52-fp-drag-clamped-tl | dragged to −5000,−5000 → clamped to (8,8) |
| 53-fp-closed | close removes the window and all `fp:*` hits (`acplan:` buttons stay) |

Web side: same rules run in `verify-flight-plan.mjs` (pure module shared by the window), and wiring is asserted for `index.php` markup, `telemetry.js` FPL badge, `flightPlanWindow.js` open/drag/clamp/save/board sync/listeners, `flightBoard.js` force flag (still claim-gated otherwise), CSS. The web window itself was not opened in a browser this turn (see honest list).

## 6. Gates, builds, hashes (final build 2026-12-23, 22:5x)

| Gate | Result |
|---|---|
| Headless selftest checks | 75 ≥ 62, 0 SKIP (both 1440×900 and 1360×900) |
| `run-all-verify.sh` | PASS=127 FAIL=0 |
| Flight-plan verifier | 59 checks, 0 failed (with C++ hidden states) |
| `desktop/build.ps1 -Target all-qa` then `-Target all` | exit 0, 0 compile errors |

| File | Size (B) | sha1 |
|---|---|---|
| `desktop/build/ATC24Radar.exe` | **9,005,056** | **`2118b335b98abf5fc32d58505611e301c5e66b1c`** |
| `desktop/build/ATC24RadarInstaller.exe` | 1,459,712 | `7bdbf3152f8a5eb18ca20318f22438dff100a5be` |
| `desktop/build/ATC24RadarUpdater.exe` | 1,464,832 | `95af15304e9230b926fbeb10091a67639931b820` |
| `desktop/build/ATC24Uninstaller.exe` | 1,418,240 | `29533be038ecb759713ecc78d2122368b781d65a` |
| `desktop/build-qa/ATC24Radar.exe` (QA) | 9,116,672 | `4aab110e041f0c3c80d51df242d6df30cd5809b6` |

Previous turn: release 8,973,824 B `272835e11114846bcc7646b2d6900d8d446a671f`; QA 9,078,784 B `8d718e6454bc4652834986e9fc39ba76a9d06ec9`.

## 7. Artifacts (`docs/v10-shots/`)

- A: `turn26-atis-ink-compare.json`, `turn26-board-compare.json`, `turn26-fullboard-ink.json`, `turn26-compare-board-full.png`, `turn26-compare-board-2col.png`, `turn26-compare-atis-card.png`, `turn26-compare-topbar.png`, `turn26-compare-ground.png`, `turn26-design-compare.json`, `turn26-cpp-bar-{1200,1280,1440,1920}.png` + `-crop.png`, `turn26-cpp-bars-all.png`, `turn26-cpp-bars-scan.json`, `turn26-cpp-atis-hits.json`, `turn26-cpp-ground-hits.json`, `turn26-cpp-atis-board-full.png`, `turn26-cpp-atis-board-full-1360.png`, `turn26-cpp-atis-board-split.png`, `turn26-cpp-ground-IRFD.png`.
- B: `turn27-cpp-flight-plan-open.png`, `turn27-cpp-flight-plan-auto.png`, `turn27-cpp-flight-plan-dep-arr.png`, `turn27-cpp-fp-states.json`.
- Logs: `turn27-selftest-1440.log`, `turn27-selftest-1360.log`, `turn27-verify-all.log`, `turn27-flight-plan-verify.log`, `turn27-click-controls.log`, `turn27-bars-scan.log`, `turn27-measure-{1200,1280,1440,1920}.log`.

## 8. Remaining differences (honest list)

1. **Web Flight Plan window not opened in a browser:** the web window's rules are unit-tested (same pure module) and its wiring is statically asserted; a real Chromium run of `index.php` + the window was not done (no authenticated site session was opened). The C++ window is proven by hidden-run states and screenshots.
2. **Web ↔ C++ live cross-client sync:** in the browser the window writes the local flight-board store (which posts to the server when present); the C++ window keeps its own per-aircraft plan overlay and reflects FL/squawk on the DEP/ARR rows. There is no live two-client round-trip test this turn.
3. **Web evidence scope (unchanged):** static Chromium harness with production markup/CSS/topbar/ATIS reference, not the live authenticated site; top-bar mock `W: No Data` vs `W: 174/12 KT`, LOG OUT vs QA Controller chip.
4. **C++ ground header content (unchanged):** no runway count line; ground button 29 px vs web 31 px; board grid x 40.1 vs web 40 (grid width equal).
5. **ATIS font (unchanged):** Cascadia Mono advance 0.5859 em vs JetBrains Mono 0.6 em — ink now within 0.8 px; glyph shapes differ slightly; Consolas fallback still fits ≤ 2 px via the runtime advance.
6. **Hidden/offscreen path:** all frames come from the hidden window's offscreen Direct2D target (software); visible-window rendering, hardware GPU 60 FPS, the release exe and the installer were not opened visibly.
7. **Selftest mock:** a second live aircraft (`PGS12`, squawk 4521) was added to the QA mock feed so the conflict check has another live squawk; the Flight Plan steps run between `10-selected` and the HDG steps.
8. **Not refactored:** the page-22 single-panel rule is still repeated in the existing branches; ATIS geometry still lives in `measureAtisCard` + the draw loop.

## 9. Audit (turn 27)

_Pending — the single post-change audit run is recorded here when it finishes._

## 10. History (condensed)

- Turn 27 (this): A1 mono ink parity (≤ 0.8 px), A2 board parity + side-by-side PNGs, A3 1200/1280/1440/1920 hidden measurements + click-controls 18/18, Feature B Flight Plan window web + C++ with hidden tests (75 selftest checks, 59 flight-plan checks), suite 127/0, release + QA rebuilt.
- Turn 26: ATIS board cards, top bar rewrite to web palette, hidden QA env (`ATC24_QA_HIDDEN`, `ATC24_QA_SHOT`, `ATC24_QA_WINDOW`), DESIGN compare rows.
- Turn 25: one web command bar 46 px (C++ 46 px), C++ ground single full-window panel, ATIS card boxes ≤ 2 px.
- **Waits for Doruk:** visible release exe / installer check and hardware-GPU 60 FPS measurement.
