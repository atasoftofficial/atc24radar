# ATASOFT v10.0.0 — turn 8 evidence

Date: 2026-12-21. The Windows session is locked; all native images below are
offscreen captures of the real `draw()` path (the accepted workaround).

## 1. Native offscreen PNGs (`docs/v10-shots/`)

| File | What it shows | How it was produced |
|------|---------------|---------------------|
| `turn8-shell-radar.png` | Live radar workspace: top bar, nav, scope with traffic, seasonal card | `ATC24Radar.exe` + `ATC24_CAPTURE_DIR` + `capture.view=radar` (re-captured after the `snapshotQa` cache-key fix; first frame is now clean, 321 KB) |
| `turn8-shell-chat.png` | Community radio drawer open over the live radar | same hook, `capture.view=chat` |
| `turn8-shell-webview2.png` | RADAR↔SPLIT layout with ATC24BROWSER pane and `127.0.0.1:8126/guide.php` in the address bar | same hook, `capture.view=browser` |
| `turn8-webview2-content.png` | Actual WebView2 document pixels (guide page) | `ICoreWebView2::CapturePreview` PNG, saved as `webview-03.png` |
| `turn8-seasonal-card.png` | Christmas/Winter card ("WINTER", tree art) bottom-left of the live scope | `capture.view=radar` (card drawn by `drawSeasonalCard`) |
| `turn8-updater-idle.png` | Updater IDLE: steps 1-3, version chips, CHECK NOW / OPEN | `ATC24_CAPTURE_DIR`+`ATC24_CAPTURE_VIEW=idle` on `ATC24RadarUpdater.exe` |
| `turn8-updater-available.png` | Updater AVAILABLE: v10.0.1, 3 files, notes, UPDATE NOW | same hook, view `available` |
| `turn8-updater-downloading.png` | Updater DOWNLOADING: progress bar + file detail | same hook, view `downloading` |
| `turn8-installer-welcome.png` | Installer WELCOME: brand, features, consent, install path | same hook on an as-invoker QA build (manifest requires admin otherwise) |
| `turn8-installer-progress.png` | Installer INSTALLING: progress + file copy detail | same hook, view `progress` |
| `turn8-installer-shortcut.png` | Installer SHORTCUT question after install | same hook, view `shortcut` |
| `turn8-account.png` | `/account` after typography fix: Segoe UI 800 heading, blue span, uniform body | preview screenshot |

The installer QA binary was built into `C:/tools-temp/atc24-installer-preview`
with a temporary as-invoker manifest; `desktop/src/installer.manifest` was
restored to `requireAdministrator` immediately (verified). The production
build in `C:/tools-temp/atc24-build-t7` keeps the admin manifest.

## 2. C++ replay runtime test (real HTTP API)

`powershell -File desktop/tests/run-replay-runtime.ps1` starts from
`tools/seed-replay-runtime.php` (verified QA user + session + QAR101 flight +
automatic runway record in a local DB), then runs `desktop/tests/replay_runtime_cli.cpp`
through the production `Client` code against `http://127.0.0.1:8126`:

Result: **16/16 PASS** — global selector (date/hour/minute/24 h window, label),
window clamp, track fetch, ground flag, DEP 7L/ARR 25R tags, SAVE (CSRF+Origin),
edit visible on track and in global report, CLEAR, and HTTP 422 for an invalid
edited callsign (`<script>`).

`run-replay-runtime.ps1` now starts its own PHP server on 127.0.0.1:8126 when none answers and stops it after the run; the seed reads the live consent revision from `inc/version.php` and hashes the token through `atasoft_crypto_hash_hex()`. The QA overrides are `ATC24_QA_ORIGIN` and `ATC24_QA_TOKEN` in `client.cpp`;
nothing is written to the user's `session.bin`.

## 3. Account typography

`public/style-v10-pages.css` now forces one family (Segoe UI) on every element
inside `body[data-radar-mode="gold-transparent"].auth-body`, removes italic and
the Cormorant/IBM Plex Mono mix, and gives h1/h2 a white/blue weight scale.
Computed style probe: body/h1/h2/row/link all report
`"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`,
h1 weight 800, h2 weight 700. After image: `turn8-account.png`.

## 4. Item 3 fixes (repro → fix → proof)

| Issue | Repro step (before) | Fix | Proof (after) |
|-------|---------------------|-----|---------------|
| Session swap / logout freeze | Sign out or swap account while an SSE stream is silent: `stopLiveFeed()` joined a thread blocked in `SseStream::read()` up to the 60 s receive timeout | `App::liveWaitFor()` condition_variable wakes feed sleeps; `SseStream::cancel()` aborts the blocking WinHTTP read; receive timeout floor lowered to 5 s | `verify-cpp-connectivity.mjs` runs a compiled probe against a silent SSE server: probe: `cancel_result=-1 read_ms=258 cancel_ms=0 open_ms=15`; normal event: `event_result=1 open_ms=13 name=aircraft data={"ok":true}` |
| `/status` stale live numbers | Open `/status` after the cache is older than 300 s: live aircraft/controller counts went null | `inc/status.php` refreshes through `atasoft_get_cached_curl(..., 'https://24data.ptfs.app/acft-data')` and accepts cache age < 3600 s | `GET /api-status.php` → `ok=true`, `live={"aircraft":40,"airborne":16,"controllers":16,"updated_at":...}` |
| Browser (WebView2) crash | Kill the WebView2 renderer: no `ProcessFailed` handler existed, the pane stayed blank | `ProcessFailedHandler` + `onProcessFailed()` log to `browser.log` and post `WM_APP_BROWSER_RESTART` (environment rebuild + same URL, max 3/min, removed on shutdown) | Static/handler gate in `verify-cpp-connectivity.mjs` PASS; **a real renderer kill was not exercised in the GUI** |
| STM / ATC seat changes | Switch ATC seat: all network calls (`client.fetch*`/`send*`) run in the worker command queue; no UI-thread network call found | No additional UI blocker found; live feed is separate (`liveFeed`) and cancellable | Source gate + `verify-desktop-livefeed.mjs` PASS; **no separate real GUI seat-switch timing run** |

### App-side performance (measured, 1440×900 live state, ~35 aircraft)

Offscreen `App::draw()` benchmark added to the capture hook
(`ATC24_BENCH_FRAMES=12`, one warm-up draw, 12 timed frames, 3 views per run,
software D2D renderer):

| Path | Before (snapshot cache disabled via `ATC24_QA_NO_SNAPSHOT_CACHE=1`) | After (cache on) | Gain |
|------|----------------------------------------------------------------------|------------------|------|
| Radar frame | 70.21 / 70.75 ms | 62.23 / 62.14 ms | −8.3 ms (~11.7 %) |
| Chat drawer frame | 70.22 ms | 62.01 ms | −8.2 ms (~11.7 %) |

The cache reuses one evaluated `Snapshot` per tick/raw pointer; the "before"
run disables only that early return, so the measured difference is the cost of
rebuilding the snapshot on every `snapshot()` call inside a paint. A separate
first-run software frame (cold DirectWrite layout cache) is ~72 ms; warm frames
are ~62 ms under the software renderer. SSE cancel probe numbers are in the
test output. UI-thread tick time itself was not profiled separately.

## 5. Item 6 (Barthelemy airspace, 31 charts, seasonal art)

- `verify-airspace.mjs`: **PASS (86 checks)** (Barthelemy sector geometry included).
- `verify-boundaries.mjs`: **PASS (19 checks, 0 failed)** (every boundary coordinate matches within 0.001 map units).
- `verify-airspace-seasonal.mjs`: **PASS (38 checks)**.
- `verify-charts.php`: **PASS (19 checks)**; `github-approach-charts-manifest.json` lists **31 files** (12 airports) with SHA-256 and `ptfstools/24charts` commit attribution; `verify-security-v10.mjs` verifies no active content/remote refs in the 31 SVGs.
- Seasonal art ships in **web** (`public/assets/seasonal/*.webp|gif`) and **C++**
  (`desktop/assets/seasonal/*`, copied to `assets/seasonal` beside the EXE);
  web proof `turn7-index-christmas.png` (CHRISTMAS pill + art), native proof
  `turn8-seasonal-card.png`, seasonal script/asset checks in
  `verify-airspace-seasonal.mjs` and `verify-security-v10.mjs`.

## 6. Item 7 (tunnel E2E + C++ chat)

`node tools/tunnel-e2e.mjs` → **19 checks, 0 failed; web_receive_errors=0;
PASS (two real clients over the chat tunnel)**. Two real sessions/ATC seats
(WebCtl + DesktopCtl), real PHP dev-router server, the native side through the
compiled `client.cpp` `sendChat()/fetchChat()` WinHTTP path (`chat_tunnel_cli`).
Covers C++→web and web→C++ in global and local channels, second send, and
401/403/400 negatives. No GUI chat panel automation.

## 7. Item 8 (CSS simplification, modules, interaction tests)

- `public/style-v10-redesign.css`: **235 lines, 10 `!important`** (down from
  1007 lines / 201 `!important` in the earlier audit snapshot).
- `src/` now has **87 ES modules** imported by `main.js` (notepad, replay,
  radarExtras, toastPlacement, panelDock, chat, groundView, ...); `src/main.js`
  itself is still 12,762 lines — **no further extraction was made this turn**.
- Interaction tests: `verify-v10-behavior.mjs` **PASS (59 checks)** covers toast
  placement fallback, TOOLS drawer open/close/height, aircraft panel drag/clamp/
  persist; `verify-notepad-v10.mjs` **PASS (29 checks)** covers the notepad drawer,
  autosave, restore, copy, download, clear, Tab indent; `verify-desktop-split-performance.mjs`
  **PASS (25/25)**.

## 8. Item 9 (security scan)

`tools/verify-security-v10-http.mjs` (now also invoked by
`tools/verify-security-v10.mjs`): **PASS (44 live HTTP checks)** against an
isolated DB copy + real PHP router:

- Auth: no-cookie calls to `/api-session.php`, replay global, replay edit and
  chat poll → 401; tampered token → 401; session endpoint never echoes the token.
- CSRF/Origin: replay edit without CSRF → 403 `csrf_failed`; wrong CSRF → 403;
  foreign `Origin` → 403 `forbidden_origin`; valid CSRF+Origin → 200.
- SQL injection: `?call=' OR 1=1 --` returns no archive rows; edit callsign
  `' OR '1'='1` rejected (404/422); 300-char callsign no 500; admin login
  `' OR 1=1 --` does not reach the admin controls.
- Replay edit validation: `<img onerror>` callsign → 422; >24 h range → 410/422;
  altitude offset clamps to 50000; 80-char callsign → 422.
- Traversal/private paths: `/storage/atc24radar.sqlite`, `/inc/*`, `/api/config/*`,
  `/tools/*` and encoded traversal variants denied/not served.
- Upload surface: multipart upload to `/api-replay.php` rejected; no
  `move_uploaded_file` handler exists in PHP code.
- Notepad inputs: no `innerHTML`, no `eval`, no network send, drafts rendered
  via `input.value`/`textContent`, per-station namespaced storage key.
