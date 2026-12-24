# v10 — Turn 28 evidence: two audit bugs fixed + security & patch round (web PHP/API + C++ desktop)

All hidden-run results are from the final hidden QA build (`desktop/build-qa/ATC24Radar.exe`, see §5). No ATC24Radar.exe was opened visibly; the hidden window stayed invisible/non-iconic in every state.

## 1. Bug fixes (audit report, proven)

### 1a. C++ Flight Plan window vs bottom bar hit order — FIXED
- **Where:** `desktop/src/app.cpp` `App::fpClampRect()` (was clamping to `ui.height()`), window draw/hits `desktop/src/radar.cpp` `App::drawFlightPlanWindow()`, selftest `desktop/src/app_selftest.cpp`.
- **Proof before:** old state `51-fp-drag-clamped-br`: rect `(1102,630,330,262)`; `fp:save (1290,858,70,24)`, bottom `fp:close (1366,858,56,24)`; bottom-bar hits `settings:open (1340,872,88,28)` / `notepad:toggle (276,875,64,22)` were registered after the window hits, so the lower 10 px of SAVE/CLOSE resolved to the bar hits in the reverse-order hit scan.
- **Fix:** the window now stays between the top bar (46 px) and the bottom bar (28 px) with the shared 8 px margin: `minY = 54`, `maxY = H − 36 − h` (x clamp unchanged: 8 .. W−8−w). The web clamp uses the same insets (`FP_WINDOW_INSETS = {top:54, bottom:36}` in `src/flightPlanEdit.js`).
- **New hidden checks:** `fpclickbtn` clicks the bottom-right corner (3 px in) of the actual `fp:save` / `fp:close` hit rect at both screen clamps (and repaints first with `qaPaintNow()`, because a hidden window does not receive WM_PAINT on invalidate — a stale hit list had also made `dragfp` miss the title bar at the top-left clamp and pan the scope).
- **Verified (hidden run, final build):**

| State | Window rect | Click point (lastClick) | Result |
|---|---|---|---|
| `51-fp-drag-clamped-br` | 1102,602 (right = W−8, bottom = H−36 = 864, bar top 872) | – | drag clamped above the bottom bar |
| `52-fp-drag-clamped-tl` | 8,54 | – | drag clamped below the top bar |
| `54-fp-br-save` | 1102,602 | **1357,851** = `fp:save` (1290,830,70,24) corner | `saved:true`, open, `settingsOpen:false`; button bottom 854 < 872 |
| `55-fp-br-close` | – | **1419,851** = bottom `fp:close` corner | window closed, `settingsOpen:false`, `notepadOpen:false` |
| `56-fp-tl-save` | 8,54 | **263,303** = `fp:save` corner | `saved:true`, open, `notepadOpen:false` |
| `57-fp-tl-close` | – | **325,303** = bottom `fp:close` corner | window closed, `notepadOpen:false` |

### 1b. Web own-squawk leak for spaced callsigns — FIXED
- **Where:** `src/flightPlanEdit.js` `collectOtherSquawks()`, `src/flightPlanWindow.js` `openFor()`/`activeAircraft()`/`place()`.
- **Proof before:** `openFor` keyed the plan with `flightKeyFor("QA 1") = "QA-1"` while `collectOtherSquawks` compared `fpTrimUpper("QA 1") = "QA 1"`; the own squawk `1234` entered the conflict set and saving the unchanged squawk returned `{autoAssigned:true, value:"7524"}`.
- **Fix:** one shared board key `fpBoardKey()` (trim, uppercase, runs of space/underscore/dash → one dash, same rule as `flightKeyFor`/`normalizeFlightKey` and C++ `atc::boardKey`). The window, `activeAircraft()` and the conflict set all use it; saved plans are looked up by the board key (fallback raw).
- **Verified (`tools/verify-flight-plan.mjs`, pure + C++ run):**
  - `fpBoardKey("QA 1") === "QA-1"`, `" qa_1 " → "QA-1"`, `"QA--1" → "QA-1"`.
  - For `"QA 1"` with own squawk 1234 and PGS12 4521: conflict set = `{4521}` (no 1234); unchanged `1234` → `{ok:true, autoAssigned:false, value:"1234"}`; other's `4521` → refused, `autoAssigned:true`, 4 octal digits, not in the set.

### 1c. Hardening found during the security pass — FIXED
- `normalizePlan()` only uppercased/truncated; it now runs every field through one allowlist sanitiser `sanitizeFpField(field, raw)` (callsign `[A-Z0-9 _-]` ≤16, route `[A-Z0-9 ./_-]` ≤64, climb/level `[A-Z0-9]` ≤8/6, DEP/ARR `[A-Z]` ≤4, squawk digits ≤4). The window's typing sanitiser delegates to it (removed duplicate field rules). Inputs are written to the DOM with `textContent`/`value` only (no `innerHTML` sink in `flightPlanWindow.js`/`flightPlanEdit.js`); values are read from `.value` as plain strings.
- Added a persistent regression test: **`tools/verify-security-turn28.mjs`** (58 checks: 33 static + 25 live HTTP requests) and it runs in `run-all-verify.sh`.

## 2. Security & patch round — findings, severity, patch, verification

### 2a. Real findings patched

| # | Severity | Where | Finding (evidence) | Patch | Verification |
|---|---|---|---|---|---|
| 1 | Orta | `src/flightPlanEdit.js` + `src/flightPlanWindow.js` | Own squawk treated as a live conflict for spaced callsigns (`"QA 1"` 1234 → auto 7524) | `fpBoardKey()` on both sides, plans keyed by board key | 5 new unit checks PASS |
| 2 | Orta | `desktop/src/app.cpp` `fpClampRect` | Window slid under the bottom bar; SAVE/CLOSE lower 10 px lost clicks to `settings:open` / `notepad:toggle` (bar hits later in the hit list); hidden state 51 proof | clamp `minY 54`, bottom inset 36; web `FP_WINDOW_INSETS` parity | hidden states 51/52/54–57 PASS; overlay flags stay false |
| 3 | Dusuk | `src/flightPlanEdit.js` `normalizePlan` | No charset allowlist when normalising board/seed values (typing path had one) | one `sanitizeFpField()` allowlist used everywhere | `verify-security-turn28` normalise + allowlist checks PASS |
| 4 | Dusuk (test gap) | `tools/` | New FP surface + server gates had no dedicated security regression test | `tools/verify-security-turn28.mjs` (static + live HTTP, isolated PHP dev-router on 127.0.0.1:8147) | 58/58 PASS standalone and inside suite |
| 5 | Yuksek | `src/flightPlanWindow.js`, `src/flightPlanEdit.js` | **Audit finding (gap 1):** live `data.php` feed is a map keyed by callsign, the entry has no `ac.callsign`/`ac.key`, and the filed plan is in `ac.flightPlan`. `openFor` resolved the key from `ac.callsign` only → badge click never opened the window in production; `collectOtherSquawks(Object.values(...))` skipped every entry → conflict set always empty | Added `feedAircraftKey(id, ac)`, `feedAircraftList(map)`, `seedPlanFromFeed(id, ac, record, fallback)`; `openFor` keys from the map id (`flightKeyFor(id)`), save collects from `feedAircraftList(ctx.aircraftData)`, seeds read `ac.flightPlan` (flightrules/departing/arriving/route/flightlevel/callsign) and keep the flat shape working | 7 new pure checks on a `data.php`-shaped fixture: own 1234 accepted, PGS12 4521 refused → auto, VFR/IRFD/ITKO/FL090 seed; wiring checks + `verify-security-turn28` feed-shape check PASS |
| 6 | Orta | `src/flightPlanEdit.js` `applyBoardRecordToPlan`, `pickDepArr` | **Audit finding (gap 2):** board-record and list-pick values used `fpTrimUpper().slice()` instead of the allowlist sanitiser | both now call `sanitizeFpField(field, value)` | hostile board values (`FL3<5>0`, `I<RF>D`, `it!ko`, `60<42`) → `FL350/IRFD/ITKO/6042` PASS |
| 7 | Dusuk | `tools/verify-security-turn28.mjs` | **Audit finding (gap 4):** three assertions were no-ops (a `textContent = 'FPL'` string that exists nowhere, absence of a name in `api-chat.php`) | assert real render calls (`el.key.textContent`, `el.typeIfr.setAttribute('aria-pressed'`, `fplText.textContent = 'FPL'`) and the `bootstrap.php` → `chat-endpoint.php` → `atasoft_auth_require_csrf` chain | 58/58 PASS |

### 2b. Reviewed, no change needed (with verification)

**Web (PHP/API/JS)**
- **Auth/session:** guarded endpoints (`inc/auth/api-guard.php`, `inc/auth/bootstrap.php`), session cookie HttpOnly flags and auth helpers in `inc/auth/*` (checked by the existing suite: `verify-auth.mjs`, `verify-admin-auth.mjs`, `verify-security-v10-http.mjs`); `logout.php` is POST + session CSRF (`atasoft_auth_csrf`, `hash_equals`) + `atasoft_auth_session_destroy()`.
- **Admin panel:** `admin.php` has its own password gate (`atasoft_is_logged_in()`), Argon2id/bcrypt digest file with no default password, login rate limit (`admin_login:` 8/300 s), logged-in POST actions require `hash_equals` session CSRF (`$adminCsrfOk`, plus explicit checks on `save`, `save_aircraft_images`), logout CSRF checked. Live: unauthenticated GET returns only the sign-in page (no panel forms), wrong password POST stays on sign-in.
- **CSRF/rate limits:** `flightboard.php`: session guard, 405 for non-GET/POST, session CSRF `hash_equals` (403 `csrf_failed`), 429 rate limit, field allowlist, `MAX_FIELD = 40` + `MAX_FLIGHTS = 800`, claim gate `board_claim()` against the live roster (stale cache rejected), client `"by"` never trusted. `api-chat.php` → `inc/auth/chat-endpoint.php`: CSRF + rate limit; `api-emergency.php`: CSRF + rate limit (8/60 s, 429); `api-replay.php`, `api-track.php`: guarded.
- **Access control / private files (live HTTP):** `/flightboard.php` unauth GET/POST → 401 and no board file written; forged CSRF POST → 401; PUT → 401. 403 for `/desktop/src/app.cpp`, `/desktop/build.ps1`, `/.git/config`, `/.env`, `/api/config/config.php`, `/api/config/database.php`, `/cache/`, `/tools/dev-router.php`, `/storage/atc24radar.sqlite`, `/.pkg-v14/admin.php`, `/.pkg-admin-hotfix/admin.php`, `/.htaccess` (the `.pkg-*` packaging copies are blocked by both the `.htaccess` dot rule and the dev router).
- **Headers/CSP/SRI:** `.htaccess` + `inc/waf.php` send HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, CSP (script-src self/nonce/hash, `script-src 'none'` for API JSON), strip `X-Powered-By`; live `/` 200 carries nosniff/XFO/Referrer-Policy/CSP and no X-Powered-By.
- **Error/stack leaks:** live responses to malformed input show no `Fatal error`/`Warning`/`Stack trace`/`.php:N` text.
- **CORS:** `api-state.php` with `Origin: https://evil.example` echoes no `Access-Control-Allow-Origin` (neither the evil origin nor `*`).
- **Traversal/download:** `download.php` ignores query file names; `download.php?file=../../../../Windows/win.ini` (raw and percent-encoded) and `api/v24/update.php?file=...` return the normal page without any file content.
- **XSS:** Flight Plan window writes only `textContent`/`value`, with allowlist sanitising and hard length caps (markup `maxlength` + `sanitizeFpField` + `normalizePlan`); `chat.js` renders messages via `textContent` only; `emergency.js` escapes through `escapeEmergencyHtml`; `innerHTML` uses static templates.
- **Secrets:** no tracked `.env`, private keys or real credential files (only `*.example.php` and `inc/cacert.pem`); `release_key.h` is the public release key.

**C++ desktop**
- **Update flow:** Ed25519 manifest signature verified before the feed is used (`verifyManifestSignature` in `updater.cpp`); `files[].url` is not signature-covered, so a host allowlist (`isTrustedUpdateUrl`) rejects any other host; origin from `install.json` limited to the compiled site or loopback; every file SHA-256 compared before staging; "available" requires the server version comparison AND changed hashes (no downgrade of a newer local build).
- **Transport:** WinHTTP TLS 1.2+ (TLS 1.3 when the OS supports it), redirects never (`WINHTTP_OPTION_REDIRECT_POLICY_NEVER`), no `SECURITY_FLAG_IGNORE*`, default certificate validation.
- **Token at rest:** 15-day desktop session encrypted with Windows DPAPI (`CryptProtectData` in `common.cpp`).
- **WebView2:** `AreDevToolsEnabled(FALSE)`; the web-message bridge only accepts `ground:close`, `ground:ready`, `ground:diag:*` and only while the ground page is committed/navigating (`isGroundPage() || groundNavigation`); navigation allowlist in `browser_url.cpp`.
- **Shell/paths/DLL:** no `system()`, `popen()`, `WinExec()` or `LoadLibrary()` of arbitrary paths in desktop sources (only `LoadLibraryExW` for the WebView2 loader from its installed runtime path); process launches use quoted command lines (`CreateProcessW`, `ShellExecuteExW` with fixed URLs); installer file names go through `safeFilename`.
- **Logs:** diagnostics log navigation/URLs and coarse error codes only; no session token or secret is logged (secret fields never reach `debugLog`).

### 2c. Residual risks (documented, not patched this turn)

1. **Low — updater uninstall script path:** `scheduleUninstall()` writes `%TEMP%\atc24-uninstall-<pid>.cmd` (predictable name) and runs it with `cmd.exe`. A process running as the same user could pre-create/intercept it (same-user write already implies full user access). Recommended next pass: random suffix / `GetTempFileName` and restrictive ACL.
2. **Low — install path in that script:** the install directory is embedded quoted in the `.cmd`; a custom path containing `%` would expand under `cmd.exe`.
3. **Low — client-side `force` flag:** the web window uses `setFlightField(..., {force:true})` to edit the local board without a held position; the server `flightboard.php` claim gate remains authoritative, and the flag is only used in `src/flightPlanWindow.js` (checked).
4. **Functional gap (not security):** the C++ Flight Plan overlay seeds from the board when the window opens and reflects FL/squawk on the DEP/ARR rows, but a later board edit does not live-merge into an already open C++ window (the web window does merge). The web window runtime was not exercised in a real browser this turn (pure module tests + static wiring + C++ hidden states).
5. **Low (C++ quality, audit gap 5):** `App::fpClampRect()` still calls `clampWindow(x, y, w, h, W, H + 18, 8)` and then overrides Y with the explicit `std::clamp(pos.second, 54.0f, maxY)`; behaviour is verified by states 51/52/54–57 (clamped on every draw, drag and resize), the extra `+18` argument is dead work, not a defect.
6. **Web runtime:** the Flight Plan window logic is now tested against the real `data.php` feed shape as pure module calls (feed list, conflict set, seed, save) plus static wiring checks; a real-browser DOM click-through of the window was not run this turn (no visual browser automation in the time budget).
7. **Environment:** visible release exe / installer and hardware-GPU 60 FPS were not opened/tested (hidden/offscreen only, as required).

## 3. Gates and test results

| Gate | Result |
|---|---|
| Hidden selftest, 1440×900 | **PASS (79 headless selftest checks)** — 75 from turn 27 + 4 corner-click checks (`54-fp-br-save`, `55-fp-br-close`, `56-fp-tl-save`, `57-fp-tl-close`) |
| Hidden selftest, 1360×900 | **PASS (79 headless selftest checks)** |
| `tools/verify-flight-plan.mjs --cpp-state` | **PASS (81 checks, 0 failed)** — 70 pure/parity/wiring (incl. 7 new data.php feed-shape / board-record sanitiser checks) + 11 checks on the C++ hidden run states (incl. the new clamp/corner checks); without a state dir: PASS (70 checks, 0 failed) |
| `tools/verify-security-turn28.mjs` | **PASS (58 checks, 0 failed)** — 33 static + 25 live HTTP requests |
| `run-all-verify.sh` | **PASS=128 FAIL=0** (`docs/v10-shots/turn28-verify-all.log`) |
| A-phase re-check on final binary | ATIS ink ALL_OK (max 0.8 px), full-board ink ALL_OK, board compare ALL_OK, design compare 17/17, click-controls 18/18 |
| Builds | `desktop/build.ps1 -Target all-qa` exit 0; `-Target all` exit 0 |

## 3b. Post-audit fixes (one auditor run, turn 28)

The single `freebuff-auditor` pass ran on the built tree (release/QA hashes and states verified). It confirmed bug (a) with the state data and bug (b) at logic level, and named one high-value gap: the web feed-shape mismatch (row 5 above), plus row 6, row 7 and the low C++ quality note. Rows 5–7 were patched immediately: `verify-flight-plan` went 74 → **81/81** with C++ states (70/70 without), `verify-security-turn28` stayed **58/58**, `run-all-verify.sh` stayed **PASS=128 FAIL=0**, all gates re-run green. No C++ source changed after the audit, so the hashes in §5 remain the built binaries.

## 4. Artifacts (`docs/v10-shots/`)

- `turn28-cpp-flight-plan-open.png`, `turn28-cpp-flight-plan-auto.png`, `turn28-cpp-flight-plan-dep-arr.png` (final build), `turn28-cpp-fp-states.json` (states 44–57: flightPlan, window, overlays, lastClick, fp hits).
- Logs: `turn28-selftest-1440.log`, `turn28-selftest-1360.log`, `turn28-flight-plan-verify.log`, `turn28-security.log`, `turn28-verify-all.log`, `turn28-click-controls.log`.
- A-phase artifacts unchanged in name: `turn26-*.json/png` regenerated with the final build (ink, board compare PNGs, design compare, bars scan, hits JSONs).

## 5. Final build hashes and sizes

| File | Size (B) | sha1 |
|---|---|---|
| `desktop/build/ATC24Radar.exe` | 9,005,568 | `812b1900d14120eacd91343668216adfdf7c32b2` |
| `desktop/build/ATC24RadarInstaller.exe` | 1,459,712 | `7bdbf3152f8a5eb18ca20318f22438dff100a5be` (unchanged) |
| `desktop/build/ATC24RadarUpdater.exe` | 1,464,832 | `95af15304e9230b926fbeb10091a67639931b820` (unchanged) |
| `desktop/build/ATC24Uninstaller.exe` | 1,418,240 | `29533be038ecb759713ecc78d2122368b781d65a` (unchanged) |
| `desktop/build-qa/ATC24Radar.exe` (QA) | 9,117,696 | `96da58415867f4fdbb3d71607b87fc09921b62aa` |

Previous (turn 27): release 9,005,056 B `2118b335b98abf5fc32d58505611e301c5e66b1c`; QA 9,116,672 B `4aab110e041f0c3c80d51df242d6df30cd5809b6`.

## 6. History (condensed)

- Turn 28 (this): fixed C++ Flight Plan/bottom-bar hit overlap (clamp above bottom bar + hidden corner clicks at both clamps) and the web spaced-callsign own-squawk leak; security round web (PHP/API/JS) + C++ desktop with 7 patches (incl. the audit's live-feed shape fix) + new 58-check security test; gates: 79 selftest checks ×2, 81 flight-plan checks, suite PASS=128 FAIL=0.
- Turn 27: Feature B Flight Plan window (web + C++), A1–A3 closed, suite 127/0.
- Turn 26: ATIS board cards, top bar rewrite, hidden QA env, DESIGN compare rows.
- Turn 25: one web command bar 46 px, C++ ground single full-window panel, ATIS card boxes ≤ 2 px.
