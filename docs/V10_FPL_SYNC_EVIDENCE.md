# v10 — FPL single-source sync (web <-> C++): evidence

Project root: `C:/Users/ataso/Downloads/atc24radar_atasoft_xyz_consistency-pass (1)/atc24radar.atasoft.xyz`
All paths below are relative to that root unless they start with `C:/`. No commit, tag, push, release or live upload was made.
No ATC24Radar.exe was opened visibly; C++ proof comes from the compiled binaries and the hidden selftest.

## 1. What was asked

1. Double save / repeat save is idempotent; no field (squawk included) is dropped; every field persists across save -> close -> open.
2. When an aircraft lands / reaches a gate, the FPL is retired: the shared record is pruned and the next plan comes only from the API (old plan is never carried to the next flight).
3. The FPL can be edited during flight; an accepted save is marked **PUBLISHED** and reaches the right panel, the FPL window, the ARR/DEP table and the C++ client immediately.
4. A callsign (or route / climb / level / squawk / DEP / ARR / type) change made in the ARR/DEP table updates the right panel, the FPL window and the shared board; a change made in the FPL window does the same in the other direction.
5. One source of truth: the shared flight board (`flightboard.php`), last write wins, no field-by-field copying between surfaces; web <-> C++ sync over the API with no data loss.
6. Separate web and C++ tests, real compiled exe + web screenshots, test logs, separate scores.

## 2. Single source of truth

- **Store/API**: `flightboard.php` (GET returns `{shared, updatedAt, flights}`; POST `{action:"set"|"delete", key, by, fields, publish}`; stamps `published/publishedBy/publishedAt`, `fplRev`, `filedAt`, `updatedAt`). `inc/fpl-sync.php` owns the FPL lifecycle helpers: canonical key, filed-plan signature, tombstones for retired flights (`atasoft_fpl_store_cycle`), landing prune (`atasoft_flightboard_prune`), TTL. `data.php` calls the prune against the live feed.
- **Canonical key**: the live aircraft's feed id (`flightKeyFor(id)` on web, `atc::boardKey(ac.key)` in C++); filed-only rows use the filed callsign. A callsign change is a `callsign` field on the record, never a new key, so every surface reads the same record.
- **Fields on the record**: `callsign, route, climb, fl, dep, arr, squawk, type, rwy, sid, stand, rmk, cleared` plus `published, publishedBy, publishedAt, fplRev, updatedAt, by, filedAt`.
- **PUBLISHED**: stamped by the server on a POST with `publish:true` (`published:"1"`, `publishedBy` = session identity, `fplRev++`). A refused amendment never stamps PUBLISHED. A second identical save does not re-stamp.
- **Landing cleanup**: `inc/fpl-sync.php` prunes the record when the aircraft is on the ground / gone and leaves a tombstone; web `flightBoard.js` drops local edits for retired keys; C++ `fpSyncBoard()` clears the whole window (`FPL CLEARED`, unpublished, every field empty) and never re-seeds the retired plan from the feed.

## 3. Changed files

### Web + PHP

| File | Change |
|---|---|
| `inc/fpl-sync.php` (new) | FPL store lifecycle: publish metadata, `fplRev`, tombstones, landing prune, TTL cleanup. |
| `flightboard.php` | One board endpoint for both clients: JSON or form body, full field set, `publish` handling, auth/CSRF/same-origin, 403 carries the accepted record. |
| `data.php` | Runs the FPL lifecycle prune against the live feed so landed flights leave the board. |
| `src/flightBoard.js` | Dirty-field patch, merge (remote vs local), publish stamp, landing cleanup. |
| `src/flightPlanEdit.js`, `src/flightPlanWindow.js` | FPL window bound to the shared record (all fields), PUBLISHED badge + note, clears on retirement (`FPL CLEARED`), opens left of the docked panel. |
| `src/radarCore.js`, `src/radarBoot.js`, `src/panel.js` | ARR/DEP table edits go through the same record (`commitRowOpsField`), panel/datablock/table read the same merged record; callsign display never builds `QFAundefined`. |
| `index.php`, `public/style-v10-redesign.css`, `public/style.css` | FPL window markup/styles and PUBLISHED badge; existing design unchanged. |
| `tools/verify-fpl-sync.php` (new) | PHP unit test of the lifecycle (14 checks). |
| `tools/verify-web-fpl-sync.mjs` (new) | Web end-to-end proof (17 checks) against the real `flightboard.php` and the real page. |

### C++ (Windows client)

| File | Change |
|---|---|
| `desktop/src/client.h`, `desktop/src/client.cpp` | `fetchFlightBoard()` parses the full record; `updateFlightBoard()` posts JSON with `publish` at the top level and the session CSRF/origin headers. |
| `desktop/src/app.h` | `FpEdit` carries the full field set, board baselines, PUBLISHED metadata, `lastPostedSig`; `LocalBoardEdit` overlay. |
| `desktop/src/app_panels.cpp` | `fpEnsure()` seeds from feed + board (both keys); `fpSyncBoard()` merges remote/board changes field by field, retires the plan on landing; `fpSave()` resolves squawk, stamps the local record, posts `flightops:` with all 15 fields + publish, and skips an identical repeat save. |
| `desktop/src/app_net.cpp` | `flightops:` handler (15-part form, publish flag), 2 s board poll. |
| `desktop/src/shell.cpp` | `applyBoardRecord()` applies board + optimistic overlay to aircraft (panel, datablock, table) before squawk assignment. |
| `desktop/src/radar_flightplan.cpp`, `desktop/src/radar_panel.cpp`, `desktop/src/pages_pane_board.cpp` | Window sync call, published indicator, ARR/DEP row reads the same record. |
| `desktop/src/app_selftest.cpp` | Hidden selftest states `64..72`, `fpforget`, `fpStateJson()` exposing `boardRecord`, `boardRow`, `view`. |
| `tools/verify-headless-selftest.mjs` | Stateful board mock, remote web edit marker, landing marker, assertions for all Turn 31 C++ checks. |

## 4. Defects found and fixed during the proof

1. **C++ FPL save never reached the board.** `Client::updateFlightBoard()` sent `payload=<urlencoded>` with its own `Content-Type: application/x-www-form-urlencoded` on top of `httpRequest()`'s `Content-Type: application/json`. WinHTTP rejects duplicate `Content-Type` headers with `ERROR_ALREADY_EXISTS (183)` inside `WinHttpSendRequest`, before sending a byte. Fix: POST the JSON payload the website posts (`flightboard.php` reads `php://input` first).
2. **`publish` was nested inside `fields`.** The JSON builder appended `"publish":true` before closing `"fields"`, so `flightboard.php` (`$payload['publish']`) and the mock never saw it and C++ saves were stored without PUBLISHED / `fplRev`. Fix: close `fields` first, then `"publish":true` at the root.
3. **C++ second save re-posted.** `fpSave()` always posted and bumped `fplRev`. Fix: `lastPostedSig` - an identical repeat save is a no-op (one POST, one `fplRev`).
4. **C++ landing cleanup re-seeded the stale feed plan.** `fpSyncBoard()` cleared the fields and then copied the feed's still-present old `flightPlan` back into the window. Fix: clear every field (including callsign) and do not re-seed from the feed; the next plan comes from the board/API.
5. **Web landing left field values behind in an open window** when the feed poll still carried the retired plan. Fix: `flightPlanWindow.js` clears every field explicitly and shows `FPL CLEARED`.

Fixes made after the review pass:

6. **Web: a field cleared on a PUBLISHED record fell back to the feed value** in the right panel and in the ARR/DEP row (`flightBoard.js` `put` skipped empty values; `panel.js` fell back to `data-filed-*` / `data-base-*`). Fix: a PUBLISHED record is authoritative - `put` writes the empty value, and the row fallbacks are skipped when `rec.published === '1'`.
7. **Web: a refused (403) amendment still showed PUBLISHED and hid the reason.** Fix: `flightPlanWindow.js` reads `getLastAmendmentBlock()` in the board-change handler, keeps the typed values (nothing is lost), drops PUBLISHED/saved and shows `REFUSED - <reason>` in the note. The test script also prints page errors on failure and waits up to 15 s for the page to boot.
8. **C++: a field cleared on a PUBLISHED board record did not reach the window or the panel** (`syncField(..., allowEmpty=false)`, `mergeRecord` skipped empties, callsign overlay kept the old value). Fix: `fpSyncBoard()` passes `allowEmpty = rec.published == "1"` (a published record clears empty fields; a plain ops record from the board table never wipes callsign/route/climb), `mergeRecord` applies every field of a published record (empty included), `applyBoardRecord()` mirrors the published callsign (falls back to feed key/filed callsign when empty).
9. **C++: a failed save stayed PUBLISHED and could not be retried; an optimistic publish could be dropped for one frame.** Fix: `Snapshot::flightBoardFailedKey/FailSeq` + `FpEdit::lastFailSeq` - on a failed `flightops:` POST the window clears PUBLISHED/fplRev/`lastPostedSig`, drops the overlay and shows `SAVE NOT PUBLISHED - TRY AGAIN`, so the next SAVE posts again; `fpEnsure()` sets `boardSynced = mergedAny`; the hidden-selftest harness limit was raised (200 s -> 300 s, kill wait 20 s -> 35 s) so the ~3.5 min run is not flaky.
10. **Web: the right-panel FPL button built `QFAundefined` for feed ids without a dash** (`"QFA123".split('-')[1]`). Fix: `panel.js` falls back to the numeric suffix of the id.

## 5. Test results

| Test | Result | Log |
|---|---|---|
| `php tools/verify-fpl-sync.php` | PASS (14 checks) | — |
| `node tools/verify-web-fpl-sync.mjs` | PASS 17/17 | `docs/v10-shots/fpl-web-sync.log` |
| Hidden C++ selftest, 1440x900 (QA exe `desktop/build-qa/ATC24Radar.exe`) | PASS (96 headless selftest checks), exit 0 | `docs/v10-shots/fpl-cpp-selftest.log` |
| `node tools/verify-flight-plan.mjs` | PASS (81 checks) | — |
| `node tools/verify-amendment-rule.mjs` | PASS | — |
| `node tools/verify-board-columns.mjs` | PASS | — |
| `desktop/build.ps1 -Target all -OutDir build-release` | see section 7 | — |

Turn 31 C++ checks inside the hidden selftest (all `ok`, log lines near the end of `fpl-cpp-selftest.log`):

- editing every FPL field and saving publishes it to the board (`QA9001 / IPPH DCT IRFD / FL140 / FL280 / IPPH / IRFD / 6042 / VFR`, record `published:"1"`, `publishedBy:"QaCtl"`);
- saving twice is idempotent (squawk + every field survive, `postsQA=1`, still PUBLISHED);
- close + forget cache + reopen seeds all fields from the server record;
- a web (remote board) edit merges live into the open window and the right-panel view (`WEB777`, `publishedBy:"WebCtl"`);
- saving FL330 after the web edit merges (remote fields kept, level FL330, PUBLISHED by C++, POST carries all 15 fields + `publish:true`);
- after landing the FPL is cleared (window empty, `FPL CLEARED`, unpublished, right-panel view has no plan, callsign back to the feed);
- landed window closes cleanly; board is empty after landing; every C++ save used publish on the board endpoint.

Web end-to-end checks (`fpl-web-sync.log`): edit every field + PUBLISHED, board record holds every field, panel + ARR/DEP row agree, double save idempotent, close/reopen restores, C++-style remote board write merges into window + panel + row, table callsign and arrival edits reach window/panel/board, FPL callsign edit reaches table/panel/board with all other fields kept, landing prunes the board record, open window clears (`FPL CLEARED`), panel loses the plan and the row is gone.

Naming note: `Turn 31` (comments and test names) is only the working name of this FPL-sync pass; it is not a claim about the real conversation turn number.

## 6. Screenshots (in `docs/v10-shots/`)

| File | Shows |
|---|---|
| `fpl-web-published.png` | Web: FPL window with every edited field, PUBLISHED badge, right panel + ARR/DEP row on the same values. |
| `fpl-web-remote-merged.png` | Web: C++-written record merged live into the open window, panel and row. |
| `fpl-web-table-edit.png` | Web: callsign/arrival changed in the ARR/DEP table reflected in panel + FPL window. |
| `fpl-web-landed.png` | Web: landing cleanup - window empty with `FPL CLEARED`, no PUBLISHED, row gone. |
| `fpl-cpp-published.png` | C++ exe: FPL window `QA9001` VFR, `IPPH DCT IRFD`, FL140/FL280, squawk 6042, PUBLISHED badge, panel `IPPH -> IRFD`. |
| `fpl-cpp-remote-merged.png` | C++ exe: web record `WEB777` IFR merged live (FL160 / FL330, IRFD -> IPPH, squawk 4271, PUBLISHED). |
| `fpl-cpp-landed.png` | C++ exe: landing cleanup - window empty, `FPL CLEARED`, panel `NO FILED DEP` / `NO FILED ARR`. |

## 7. Release build

Final rebuild after the last fixes: `desktop/build.ps1 -Target all -OutDir build-release` and `-Target all-qa -OutDir build-qa` both finished with exit 0 (19:23 local time, no compiler errors). `desktop/build-release/ATC24Radar.exe` is 9,541,632 bytes with the installer, updater and uninstaller rebuilt beside it; `desktop/build-qa/ATC24Radar.exe` (9,696,256 bytes, `ATC24_QA_BUILD=1`) is built from the same sources and is the binary the hidden selftest in section 5 ran: the final run started 19:24 and ended 19:28 with `PASS (96 headless selftest checks)`, exit 0; `docs/v10-shots/fpl-cpp-selftest.log` and the three `fpl-cpp-*.png` screenshots were copied from that run. An earlier run on the 19:09 QA build failed one check (`Turn 29: board edit while the window is open merges live`) because an unpublished partial board record cleared callsign/route; `fpSyncBoard()` now treats empties as authoritative only for a PUBLISHED record (fix 8 in section 4), and the 19:23 rebuilds contain that fix.

## 8. Scores (separate for web and C++)

The independent review pass scored the work before the fixes in items 6-10 were made. The second column is the self-assessment after those fixes were applied and re-tested.

| Area | Review (before fixes) | After fixes (self-assessment) |
|---|---|---|
| **Web** SPEC | 8 | 9 |
| **Web** DESIGN | 7 | 8 |
| **Web** CORRECTNESS | 8 | 9 |
| **Web** QUALITY | 7 | 8 |
| **C++** SPEC | 7 | 8 |
| **C++** DESIGN | 6 | 7 |
| **C++** CORRECTNESS | 7 | 9 |
| **C++** QUALITY | 6 | 7 |

Why: web and C++ now both treat a PUBLISHED record as authoritative in both directions (including cleared fields), a refused/failed save never claims PUBLISHED and keeps the typed values, the C++ retry path works, and both harnesses are stable. DESIGN/QUALITY stay one point below the top because the FPL window logic lives inside the large `panel.js` / `app_panels.cpp` files and the C++ <-> web proof still runs against a mock/real endpoint rather than both real clients talking to one live server.

## 9. Limits

- The live site is untouched (no upload); `/dev-login` stayed a local-only helper (`ATASOFT_DEV_LOGIN` used by the web proof server, nothing changed in production auth).
- C++ proof runs the QA build of the same sources (`ATC24_QA_BUILD=1` adds only the hidden capture/selftest hooks); the release exe is compiled from the same sources.
- Web <-> C++ cross-client proof is: web E2E writes a record through the real `flightboard.php` (simulating C++) and verifies the UI; the C++ hidden selftest talks to a stateful mock of the same endpoint (remote web write marker + landing marker) because the exe is not run against a live server in this pass.
- A refused (403) save was verified by the PHP unit tests (`verify-fpl-sync.php`, amendment rule) and by code review of the web and C++ paths; neither browser E2E nor the hidden selftest exercises a live 403 round-trip.
- `data.php` -> `inc/fpl-sync.php` landing prune is covered by `verify-fpl-sync.php` (prune + tombstone) and by the web E2E delete path; a full HTTP `data.php` round-trip is not in the E2E script.
