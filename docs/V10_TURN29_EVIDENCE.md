# v10 — Turn 29 evidence: leftover risks closed (a–d), web + C++ quality pass, 10/10 round

All hidden-run results come from the final hidden QA build (`desktop/build-qa/ATC24Radar.exe`, §5). No ATC24Radar.exe (release, QA or helper) was opened visibly; the hidden window stayed invisible/non-iconic in every run. No commit, tag or push.

## 1. Leftover risks from the turn-28 report

### 1a. Predictable `%TEMP%\atc24-uninstall-<pid>.cmd` — FIXED
- **Where:** `desktop/src/common.h/.cpp` `writePrivateTempScript(dir, prefix, ext, content, outPath)`; used by `desktop/src/updater.cpp` (`scheduleUninstall`) and `desktop/src/uninstaller.cpp` (`scheduleCleanup`, `.ps1` + `.cmd`).
- **Fix:** name is `<prefix><32 hex>.<ext>` from `randomHex(16)` (128 bits, no pid, no time); file is created with `CreateFileW(CREATE_NEW, FILE_ATTRIBUTE_TEMPORARY, share 0, GENERIC_WRITE | DELETE)`. `CREATE_NEW` fails if the name exists, so a planted file cannot be overwritten or pre-read. Both generated scripts delete themselves at the end (`del "%~f0" -- "%f"` / `Remove-Item $MyInvocation.MyCommand.Path`).
- **Probe (hidden QA state, `scriptprobe` op, final build `docs/v10-shots/turn29-scriptprobe.json`):** `name=atc24-probe-ca5e9754e828492faf6b0b997e671266.cmd` (random per run; the earlier run produced `atc24-probe-684c96c5437a16954b66f9c8c7e6f853.cmd`), `tokenLen=32`, `created=true`, `distinct=true` (two calls → two names), `inTemp=true`, `markerRan=true`, `selfDeleted=true`, `rerunBlocked=true` (second `CreateProcess` on the same path after self-delete fails; `OPEN_EXISTING` fails). Source check: no `atc24-uninstall-%lu` remains in updater/uninstaller.

### 1b. C++ board → window live merge — FIXED
- **Where:** `desktop/src/app.cpp` `App::fpBoardRecord(snap, key, out)` + `App::fpSyncBoard(snap)`, called at the start of `App::drawFlightPlanWindow()`; `FpEdit` has the baseline (`boardSynced/boardDep/boardArr/boardSquawk/boardFl`). `fpEnsure()` seeds the baseline from the board record once; a later sync copies only the fields whose board value changed (DEP, ARR, squawk, level) and keeps window-only fields (callsign, type, route, climb). A missing board record resets the baseline to empty. The merged squawk refreshes the note (`SQUAWK SET` / `SQUAWK CLEARED`); other copied fields clear a stale note.
- **QA hook:** `#ifdef ATC24_QA_BUILD` `qaBoardEdits[fpOpen]` override + `boardedit` op in `desktop/src/app_selftest.cpp` (QA build only).
- **Window → board:** `desktop/src/pages.cpp` board row overlays a saved Flight Plan edit for DEP/ARR/FL/squawk (`shownDep/shownArr`), and `fpStateJson` reports `boardRecord` and `boardRow` with the same rules.
- **Proof (hidden states 58–63, `docs/v10-shots/turn29-cpp-fp-states.json`):**

| State | Action | Result |
|---|---|---|
| `58-fp-pre-merge` | window open on **PGS12** (VFR, `ITKO IRFD`, level `060`, dep/arr `ITKO`, squawk empty, note `SQUAWK CLEARED`, no board record) | `boardRecord: null`; `boardRow {dep:ITKO, arr:ITKO, fl:060, squawk:""}` |
| `59-fp-board-merge` | board edit `IBTH|IGAR|6042|FL250` while the window is open | window shows **dep IBTH, arr IGAR, squawk 6042, level FL250, note `SQUAWK SET`**; callsign PGS12 / type VFR / route `ITKO IRFD` unchanged = pre-merge; board record matches |
| `60-fp-window-board` | window DEP list pick `IPPH` | window dep IPPH, note `DEP SET IPPH`; `boardRow` = `{dep:IPPH, arr:IGAR, fl:FL250, squawk:6042}`; `boardRecord.dep` stays `IBTH` (window edit overlays the board row, not the board record) |
| `61-fp-closed` | window close | `open=false`, no `fp:` / `field:fp-` hits |
| `62-fp-settings-overlap` | window at bottom-right clamp `(1102,602,330×262)` + Settings panel open `(972.4,88,410×800)` (overlap 280×262 px) | window still open underneath; FP hits at indices ≤ 24, `settings:block` at 46 → every Settings overlay hit comes after every FP hit in draw order. The check derives the expected clamp from the run width (`clientW − 8 − 330`), so it passes at 1440×900 and 1360×900 |
| `63-fp-overlap-closed` | close Settings, then close window | `settingsOpen=false`, `open=false`, no FP hits, 31 hits |

### 1c. Dead `H+18` argument in `fpClampRect` — REMOVED
- **Where:** `desktop/src/flightplan_window.h` `atc::fpwin::clampWindowToBars(x, y, w, h, vw, vh)` now owns the bar insets (`kWindowW 330`, `kWindowH 262`, `kWindowMargin 8`, `kWindowInsetTop 54`, `kWindowInsetBottom 36`); `App::fpClampRect` is a one-line call, `ui.height() + 18.0f` is gone.
- **Behaviour unchanged (measured):** state `51-fp-drag-clamped-br` rect `(1102,602)` (right = W−8, bottom = H−36) and `52-fp-drag-clamped-tl` rect `(8,54)` — identical to turn 28; corner-click states 54–57 still pass.

### 1d. Web Flight Plan window in a real browser (headless Chromium, DOM clicks) — DONE
- **Tool:** `tools/verify-web-fp-browser.mjs` (persistent, part of the suite). It serves a harness page that embeds the real `index.php` Flight Plan markup with the real CSS and page modules (`radarContext.js?v=1`, `flightBoard.js?v=1`, `flightPlanWindow.js?v=1`, `flightPlanEdit.js?v=1`), drives headless Chromium over CDP with DOM pointer/keyboard input, and compares the field/button/header/label rects with the C++ geometry.
- **Result (final build):** **21/21 browser Flight Plan checks pass**, `maxLayoutDelta = 0 px` over 20 rects (head, seg, IFR/VFR cells, callsign, route, climb, level, dep/arr fields + list buttons, squawk, note, SAVE, CLOSE, close X, type/route/squawk labels); the AUTO badge rect `(112,163,44×20)` is checked separately in the auto-squawk step.
  - open: FPL badge click → window `(790,132,330×262)`, key `QA 1`, type VFR, route `IRFD DCT ITKO`, level FL090, dep IRFD, arr ITKO, squawk 1234, AUTO hidden, menus hidden, 8 DEP list items.
  - drag + clamp: drag by the header → bottom-right clamp `(1102,602)` and top-left clamp `(8,54)` (same as C++ W−8/H−36 and 8/54).
  - DEP list: click `fp-dep-list` → 8-airport menu; click `IBTH` → field + highlight `IBTH`; board record becomes `{dep:IBTH, arr:ITKO, fl:FL090, squawk:1234, by:FPL}` (window → board).
  - ARR list: open independently, click `IGAR` → field + highlight `IGAR`, menu closes, board record `arr:IGAR`.
  - board → window: board store change ARR `ISAU` → open window shows `ISAU` live; only changed fields are copied, unsaved drafts on other fields survive.
  - squawk conflict: other aircraft's `4521` → refused, note `SQUAWK 4521 IN USE - AUTO 7524`, AUTO shown, board squawk `7524`; own squawk `1234` → note `SQUAWK SET`, AUTO hidden, board squawk `1234`.
  - sanitize: `<img src=x onerror=...>` in callsign → `IMG SRCX ONERR` (no HTML injected); invalid squawk `45ab` → error state, not committed.
  - close + reopen: window closes, hits gone, reopen at the last dragged (clamped) position `(500,286)`.
- **Artefacts:** `docs/v10-shots/turn29-web-fp-open.png`, `turn29-web-fp-auto.png`, `turn29-web-fp-dom.json`, `turn29-web-fp-browser.log`.

## 2. Web DESIGN / QUALITY (single source, one sanitiser, no dead exports, C++-matching layout)

- **One source for shared fields:** the second `plans` Map in `src/flightPlanWindow.js` is gone (`state.plans` removed). The board store is read live through `boardView()` (`{get: getFlightRecord}`) for seeding, conflict checks (`collectOtherSquawks(feedAircraftList(ctx.aircraftData), state.openKey, boardView())`) and the `onFlightBoardChange` listener.
- **One sanitiser:** `sanitizeInput` wrapper removed; field input calls `sanitizeFpField(field, input.value)` directly. `normalizePlan` in `src/flightPlanEdit.js` loops `FP_FIELDS` instead of seven repeated branches. `collectOtherSquawks` accepts a Map or a `{get}` view.
- **Dead exports removed:** no `export` in `flightPlanWindow.js`; `initFlightPlanWindow`, `openFlightPlanFor`, `closeFlightPlan` and the old helper exports are gone; no `window.ATASOFT_FP` global.
- **Board listener:** keeps a `recordSnap()` baseline (`state.board`); a board event copies only the record fields that changed (`dep/arr/squawk/fl`) via `applyBoardRecordToPlan(state.plan, patch)` and refreshes the note on a squawk change. Own commits are wrapped in `state.committing` so the auto-squawk note is not overwritten. DEP/ARR typing no longer commits to the board on every keystroke (commit happens on list pick, SAVE or Enter).
- **CSS:** the turn-28 over-specific Flight Plan block (78 lines) was replaced by a compact absolute block (66 lines, file 482 → 468) that mirrors the C++ rects exactly. The block still uses `html body #fp-window …` prefixes (specificity needed to beat older generic rules) — the “~120 lines” cut was not fully reached (§6).
- **Layout vs C++ (measured, `maxLayoutDelta = 0 px` over the 20 rects below):**

| Element | C++ rect (x,y,w,h) | Web rect (x,y,w,h) |
|---|---|---|
| header / drag | 1,1,328×30 | 1,1,328×30 |
| seg / type cells | 10,47,92×20 / 11,48,45×18, 56,48,45×18 | same |
| callsign | 168,47,152×20 | 168,47,152×20 |
| route | 10,76,310×20 | 10,76,310×20 |
| climb / level | 10,105,152×20 / 168,105,152×20 | same |
| dep / arr field + button | 10,134,128×20 + 141,134,21×20 / 168,134,128×20 + 299,134,21×20 | same |
| squawk / auto | 10,163,96×20 / 112,163,44×20 | same |
| note | 10,186,310×12 | 10,186,310×12 |
| SAVE / CLOSE | 188,228,70×24 / 264,228,56×24 | same |
| close X | 303,5,22×22 | 303,5,22×22 |
| labels type / route / squawk | 10,38,–,9 / 10,67,–,9 / 10,154,–,9 | same |

- **Line counts (web, before → after):** `src/flightPlanWindow.js` 344 → 298 (−46, including the turn-29 audit fixes), `src/flightPlanEdit.js` 217 → 208 (−9), `public/style-v10-redesign.css` 482 → 468 (FP block 78 → 66, −12), `index.php` 1551 → 1537 (−14: absolute markup, no wrapper rows). Net −81 lines; window module exports 0; `plans` Maps: 1 (board store only).

## 3. C++ QUALITY / DESIGN / SPEC

- **Named focus ids:** `atc::fpwin::FieldFocus` enum (`FocusFpCallsign = 61` … `FocusFpSquawk = 67`) + `isFpFocus()`; no `focusField == 6x` magic indices remain in `app.cpp` (switch over the enum in `handleChar`, map in actions).
- **One place for strings/layout:** `flightplan_window.h` holds the geometry constants, `FieldFocus`, the airport list, and the note strings `kNoteCleared/kNoteNeedsDigits/kNoteInUsePrefix/kNoteInUseMid/kNoteSet/kNoteDepSet/kNoteArrSet`; `radar.cpp` (`sqError` check) and `app.cpp` use the constants, no repeated `"DEP SET "` / `"NEEDS 4 DIGITS"` literals. The dead `fields()` stub from the first turn-29 pass was removed (it had no callers).
- **radar.cpp split:** `drawFlightPlanWindow()` is an orchestrator (~40 lines) over `App::fpDrawHeader`, `App::fpDrawFields`, `App::fpDrawListMenu` plus `FpPalette/fpPalette()/fpLabel/fpDrawBox` (the ~200-line draw/layout lambda is gone; `radar.cpp` 3,130 lines, behaviour and selftest unchanged).
- **Hit ownership in one place:** every Flight Plan hit goes through `App::fpHit(rect, id)`, which feeds the normal `hit()` list at the window's real draw position (inside `drawRadar`). No direct `hit(...)` call remains in the Flight Plan draw code. Hits stay in true draw order: the window is drawn before the top/bottom bars, chat, Settings, Notepad, ATIS, traffic cards, handoff, emergency, Tools, Search, Shortcuts, Tooltip and Airport menu, so the reverse scan gives an overlap to the visible overlay first; the clamp keeps the window 8 px clear of both bars, so a bar hit can never overlap it. State `62-fp-settings-overlap` proves this for the Settings panel over the window at the bottom-right clamp.

## 4. Gates

| Gate | Result |
|---|---|
| `desktop/build.ps1 -Target all-qa` | **exit 0, 0 errors** |
| Hidden selftest 1440×900 (final QA build) | **PASS (85 headless selftest checks)**, 0 SKIP, 0 FAIL — `turn29-selftest-1440.log` |
| Hidden selftest 1360×900 | **PASS (85 headless selftest checks)**, 0 SKIP, 0 FAIL — `turn29-selftest-1360.log` |
| `verify-flight-plan.mjs --cpp-state` | **PASS (98 checks, 0 failed)** — `turn29-flight-plan-verify.log` |
| `verify-security-turn28.mjs` | **PASS (58 checks, 0 failed)** |
| `verify-web-fp-browser.mjs` | **PASS (21 browser checks, 0 failed)**, maxLayoutDelta 0 px over 20 rects |
| `run-all-verify.sh` | **PASS=129 FAIL=0** — `turn29-verify-all.log` |
| `verify-click-controls.mjs` | **PASS (18 click-control checks)** — `turn29-click-controls.log` |
| `desktop/build.ps1 -Target all` | Built release + installer + updater + uninstaller into `desktop/build` (exit 0) |
| Design/compare tools | `turn26-atis-ink` ALL_OK, `turn26-fullboard-ink` ALL_OK, `turn26-board-compare` ALL_OK, `turn26-design-compare` ALL_OK, `turn26-compose-evidence` OK |

Headless check count: 85 selftest checks (was 79) + 21 browser checks = 106 headless checks, ≥ 62 required, none skipped.

## 5. Hashes and sizes (final build)

| File | SHA-1 | Bytes |
|---|---|---|
| `desktop/build/ATC24Radar.exe` (release) | `7650d6e378dc6af4d5a2611ab4c9c7655bb02b0b` | 9,009,664 |
| `desktop/build/ATC24RadarInstaller.exe` | `ce13b2c232915ed8e54598e6c85a13b40f95962c` | 1,461,760 |
| `desktop/build/ATC24RadarUpdater.exe` | `db91b5d3948ee8d2b3770e7a45b11cb2e64aa8ea` | 1,465,856 |
| `desktop/build/ATC24Uninstaller.exe` | `bb3d9c1fcf8e0034ebf4515dae3f76f2e7680666` | 1,420,288 |
| `desktop/build-qa/ATC24Radar.exe` (QA) | `52a8197630da2960153754b53d6a3d99c185e0d2` | 9,137,152 |

## 6. Honestly still short of 10

- **WEB SPEC/DESIGN:** the CSS reduction is 78 → 66 lines, not ~120 lines; the block keeps `html body #fp-window` prefixes and was not rewritten to a shorter scoped form.
- **WEB SPEC:** the browser test runs on a harness page that embeds the real `index.php` Flight Plan markup, CSS and modules, not on the full PHP page with live feed data (no PHP server in the headless run).
- **WEB DESIGN:** the rest of the page keeps the existing layout; only the Flight Plan window matches C++ geometry (0 px delta). `src/flightPlanEdit.js` still documents the Map-or-view `collectOtherSquawks` contract (only the board-view form is called by the window); the browser test does not cover Enter/Esc/resize/type-toggle.
- **C++ CORRECTNESS:** board row overlay (`shownDep/shownArr` for a saved window edit) is proven in hidden state `60-fp-window-board` via `boardRow` in `fpStateJson` (which mirrors the pages.cpp rules) and by source checks, not by a pixel read of the drawn board row. Window → board is still an in-memory `fpEdits` overlay on the board row, not a board-store write.
- **C++ SPEC:** the window → board direction keeps the board record unchanged by design (the window edit overlays the board row); if "board value" is expected to change permanently from the window, that is a product decision, not implemented.
- **C++ QUALITY:** `radar.cpp` is still 3,130 lines (only the Flight Plan draw block was split); `fpDrawFields` still uses the C++ geometry literals 92/21/96/44/6/70/56 directly; field labels stay literals in `radar.cpp` and the max lengths / `fp-…`→`FocusFp*` mapping stay literals in `app.cpp` (only the note strings and geometry constants moved to `flightplan_window.h`). Two comment-only edits (`radar.cpp` hit comment, `src/flightPlanEdit.js` header) were made after the final build; the binaries are unchanged by them.
- **C++ DESIGN:** `App` still owns every overlay and hit list; the turn-29 change only centralises Flight Plan hit ownership. `clampWindow` (web mirror, generic) and `clampWindowToBars` (bar insets, C++ window) both exist.

## 7. Audit round (turn 29)

One `freebuff-auditor` run was made after the first full build and evidence; its findings and fixes are recorded in §7a.

### 7a. Audit findings fixed

| Finding | Fix | Proof |
|---|---|---|
| FP hits appended at end of draw beat Settings/Notepad/etc. over the window (DESIGN 5) | `App::fpHit` now calls `hit()` at the window's real draw position (inside `drawRadar`); `fpWindowHits`/`fpAppendHits` removed | state `62-fp-settings-overlap`: FP hits index ≤ 24, `settings:block` at 46, rect overlap 280×262 px; `63-fp-overlap-closed` clean |
| Merged board squawk left stale note `SQUAWK CLEARED` | `fpSyncBoard` refreshes note on squawk change (`kNoteSet`/`kNoteCleared`), clears it on other copies; web listener does the same | state `59-fp-board-merge` note `SQUAWK SET`; checks require it |
| Web typing committed DEP/ARR to the board on every keystroke | removed per-keystroke `commitBoard()` for DEP/ARR; commit on pick/SAVE/Enter | browser ARR/DEP pick checks; save/squawk steps green |
| Web board listener wiped unsaved drafts of other fields | `recordSnap()` baseline + changed-fields-only patch; `state.committing` guard | `verify-flight-plan` source checks; board → window step passes |
| Header `fields()` was dead scaffolding; radar had `"NEEDS 4 DIGITS"` literal | removed `fields()`; radar uses `kNoteNeedsDigits`; checks updated | `verify-flight-plan` focus/notes check |
| Browser test never picked from the ARR list | added ARR open/pick `IGAR` step + check | 20/20 browser checks |
| Evidence inaccuracies (state 58 is PGS12/`060`/`ITKO`; probe name; §7a missing; "0 px" over all rects overstated) | this document; browser `expect` extended with head, IFR/VFR cells and note (20 rects) + separate AUTO badge rect check; stale `radar.cpp` hit comment corrected; `flightPlanEdit.js` header now names `flightplan_window.h` | `maxLayoutDelta = 0` over 20 rects; AUTO rect check passes |
| Click-controls/selftest fullscreen check assumed a >1500 px monitor | compares fullscreen client with pre-fullscreen client; selftest accepts equal width | click-controls 18 PASS; selftest 85 PASS |
