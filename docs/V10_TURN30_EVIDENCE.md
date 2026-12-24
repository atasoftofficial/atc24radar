# v10 — Turn 30 evidence: Doruk's 02:02 package closed and proven

Project root: `C:/Users/ataso/Downloads/atc24radar_atasoft_xyz_consistency-pass (1)/atc24radar.atasoft.xyz`
All paths below are relative to that root unless they start with `C:/`. No commit, tag, push, release or live upload was made.
No ATC24Radar.exe was opened visibly; C++ proof comes from the compiled binaries and the hidden selftest.

## 1. Full verification (final state)

- Command: `bash C:/Users/ataso/AppData/Local/Temp/uiturn/run-all-verify.sh`
- Result: **PASS=133 FAIL=0** (`RUNALL_EXIT=0`), log copied to `docs/v10-shots/turn30-verify-all.log`. This is the post-audit re-run (`run-all-turn30d.log`); the run before the audit fixes (`run-all-turn30b.log`) was also PASS=133 FAIL=0, and the intermediate run (`run-all-turn30c.log`) exposed one stale static check (`verify-v618.mjs`, fixed in §12b).
- Previous run before this turn's edits: `run-all-final.log` → PASS=130 FAIL=0.
- Focused results from the same run (`verify-logs/`):

| Test | Result |
|---|---|
| `verify-maintenance.mjs` | PASS — 35 checks |
| `verify-pages-redesign.mjs` | PASS — 87 checks |
| `verify-design-system-v10.mjs` | PASS — 38 checks |
| `verify-security-dev-login.mjs` (new) | PASS=21 FAIL=0 |
| `verify-security-csp-external.mjs` (new) | PASS=62 FAIL=0 |
| `verify-security-admin-login.mjs` (new) | PASS=9 FAIL=0 |
| `verify-security-hardening.mjs` | PASS — 154 checks |
| `verify-security-v10-http.mjs` | PASS — 96 checks |
| `verify-security-v10.mjs` | PASS — 61 checks |
| `verify-headless-selftest.mjs` | PASS (part of the 133) |

## 2. `/dev-login` closed (live 404/403, no anonymous sign-in path)

Changes:
- `inc/auth/config.php`: the working-tree `atasoft_auth_local_dev_login_enabled()` helper and `ATASOFT_LOCAL_DEV_LOGIN` switch are gone. (The last git commit never had the helper, so this file is identical to HEAD and is not in the upload list; the closure that ships is in the router, `.htaccess` and the ignored `.local/`.)
- `tools/dev-router.php`: `/dev-login` no longer contains session code. It only requires `.local/dev-login.php` when `PHP_SAPI === 'cli-server'`, `ATASOFT_DEV_LOGIN === '1'`, `REMOTE_ADDR === 127.0.0.1` and `Host === 127.0.0.1`; otherwise 404.
- `.local/dev-login.php` (new, local only): re-checks `ATASOFT_ENV` in local/development/dev **and** `ATASOFT_DEV_LOGIN=1` **and** cli-server **and** loopback; fails closed with 404 otherwise.
- `.htaccess`: `RewriteRule ^dev-login(/|$) - [F,L,NC]` added after the dot-path rule, so Apache answers 403 even before PHP.
- `.gitignore`: `.local/` added. `git check-ignore -v .local/dev-login.php` → `.gitignore:78:.local/`; `git ls-files .local` → empty.
- New permanent test: `tools/verify-security-dev-login.mjs` (21 checks: source, git ignore, 404 without switch, 403 dot-path, 404 in production, 302 + HttpOnly SameSite=Lax cookie only with explicit switch, and a real `Host: evil.example` request refused with 404).

Curl proof (live, browser UA):
```
live /dev-login: 404 bytes=4319
live POST /dev-login: 404
```
Curl proof (local, port 8130 server without switch):
```
http://127.0.0.1:8130/dev-login             -> 404
http://127.0.0.1:8130/dev-login (POST)      -> 404
http://127.0.0.1:8130/dev-login?next=/      -> 404
http://127.0.0.1:8130/.local/dev-login.php  -> 403
port 8124 / 8131 / 8133 /dev-login         -> 404
```
Explicit-switch proof (isolated temp servers started by the test and manually):
```
ATASOFT_ENV=local + ATASOFT_DEV_LOGIN=1  -> /dev-login 302 -> / , Set-Cookie atasoft_session=…; HttpOnly; SameSite=Lax
ATASOFT_ENV=local, switch absent         -> 404
ATASOFT_ENV=production + switch=1        -> 404
```
The only remaining way to sign in locally is a loopback-only server started with the explicit off switch; the handler file is ignored by git and refused by `.htaccess` and the dev router.

## 3. Admin panel layout fixed (ATIS dark language, full-width centred)

Root cause of "left ~58%, right side empty": the radar base stylesheet sets `html { display: flex }`, so `<body class="admin-body">` was a flex item sized to its content (measured 933 px wide at a 1440 px viewport). The status register table also used inline styles, and the live Cloudflare CSP (`style-src 'self'`, no nonce) blocked the inline `<style>` and inline hint `<script>`.

Fixes:
- `admin.php`: inline `<style>` and inline `<script>` removed; loads `public/style-admin.css` after `style-v10-pages.css` and `/public/admin.js` (defer). Status register uses `admin-table-wrap` / `admin-table status-table` classes, `admin-ref`, `state-ok` / `state-warn`, `cell-muted`; cleanup row uses `admin-cleanup-row`. The unconfigured-server notice no longer prints the credential file path or hash command (also removed from the POST error). `atasoft_admin_time_controls()` now wraps hour + `:` + minute + AM/PM in `<span class="mtime-clock">` so the clock stays together when the row wraps.
- `public/style-admin.css` (new): single clean admin sheet, **no duplicated or overridden rules**: `html { display: block; width: 100% }` (undoes the base `html { display: flex }` that shrank the body), `body.admin-body { width: 100%; margin: 0; padding: 0 0 64px }`, full-width sticky header, `.admin-wrap` max-width 1320 centred with `clamp(16px, 4vw, 40px)` padding, `.mtime-clock` inline-flex clock group, date `flex: 1 1 160px` (own row at ≤900 px), compact selects, responsive status table (`state-ok` / `state-warn` nowrap; reference breaks without leaving the cell).
- `public/admin.js` (new): the status-hint behaviour, unchanged, comments stripped.

Measured in headless Chromium (CDP, local admin with credentials file):
- 1440×900: `.admin-wrap` x=60 w=1320 (margin 60 px both sides), `.admin-head` x=0 w=1440, cards w=1240, scrollWidth=1440, time selects 72 px each, date + clock fit on one row.
- 820×1100: `.admin-wrap` x=0 w=820, header x=0 w=820; the ETA date takes its own row and `12 : 00 PM` stays together as one clock group; status table shows all five columns with `Resolved` on one line and the reference wrapping across two lines; no horizontal page overflow.
- Screenshots (regenerated after the final CSS/markup change): `docs/v10-shots/turn30-admin-1440.png`, `turn30-admin-820.png`, `turn30-admin-status-table.png`, `turn30-admin-sessions.png`, `turn30-admin-api.png`, `turn30-admin-login.png`.
- Tests: `verify-pages-redesign.mjs` (87, admin tail allowance for `style-admin.css`), `verify-security-admin-login.mjs` (9), `verify-security-csp-external.mjs` (62).

## 4. Maintenance page redesigned (ATIS dark + gold card, external CSS)

Root cause of "white background, raw HTML, blue links" on live: the 503 response used an inline `<style nonce>`; the live Cloudflare CSP strips nothing but has no nonce, so the browser blocked the whole stylesheet.

Fixes:
- `inc/maintenance.php` `atasoft_maintenance_render()`: new markup `body.mt-body` → `.mt-wrap` → `.mt-head` (crosshair mark, `ATC24 RADAR | ATASOFT`, version chip) → `.mt-card` (amber status line + dot, h1, lead, 2×2 `Reason / Estimated completion / Started / Status` boxes, note, gold "Try again" + "Open the status page", "Open the radar" only when inactive, hint) → `.mt-foot`. **No inline `<style>`, no style attribute, no script.** Keeps the strings `Maintenance in progress`, `The radar is taking a short break.`, `Open the status page`, `Try again`, and the URL contract line `Your browser keeps that page's address`.
- `public/style-maintenance.css` (new): dark-only palette (`color-scheme: dark`, `#060814` + green grid/glow, `#0a1017` card with 3 px amber left edge, amber primary button, responsive to 500 px).

Proof (local server on port 8133 with maintenance state ON):
- `GET /maintenance` → 503; HTML links `/public/style-maintenance.css`, zero `<style>`, zero inline script; `style-maintenance.css` served 200 (starts `:root {`).
- Screenshots (regenerated after the final note text): `docs/v10-shots/turn30-maintenance-1440.png`, `turn30-maintenance-500.png` — the 1440 shot shows `Your browser keeps that page's address…`.
- Tests: `verify-maintenance.mjs` 35 PASS; `verify-security-csp-external.mjs` asserts dark-only CSS + no inline style/script + 503 smoke test.

## 5. Desktop auth page matches the ATIS dark language

- `desktop-auth.php`: inline `<style>` extracted to `public/style-desktop-auth.css` and linked (previously blocked on live by the same nonce-less CSP).
- The extraction initially copied a stray `">` prefix (from the `?>` inside the PHP nonce attribute); removed from all extracted sheets, so `:root` parses again.
- Headless Chromium proof: `/desktop-auth` renders the two-column dark-gold shell (`.shell` x=290 w=860 at 1440; x=18 w=384 at 420, stacked), 2 stylesheets loaded, 0 console errors, 0 page overflow.
- Screenshots: `docs/v10-shots/turn30-desktop-auth-1440.png`, `turn30-desktop-auth-420.png`.
- Tests: `verify-pages-redesign.mjs` PASS; `verify-security-csp-external.mjs` PASS.

## 6. Live-CSP externalisation (root cause of live visual breakage)

Live headers (browser UA):
```
Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; script-src-elem 'self' https://static.cloudflareinsights.com; script-src-attr 'none'; style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; …
```
The origin sends a nonce CSP; Cloudflare's header has no nonce, so browsers enforce both and **all nonce-only inline `<style>` / inline `<script>` are blocked live**. Every page was moved to external files (all new assets are in `public/`):

| Page | Inline removed → external file |
|---|---|
| `admin.php` | `<style>` → `public/style-admin.css`; hint script → `public/admin.js` |
| `inc/maintenance.php` | `<style>` → `public/style-maintenance.css` |
| `desktop-auth.php` | `<style>` → `public/style-desktop-auth.css` |
| `verify-email.php` | `<style>` → `public/style-verify-email.css` |
| `account.php` | `<style>` → `public/style-account.css` |
| `api/docs/index.php` | `<style>` → `public/style-api-docs.css` |
| `download.php` | `<style>` → `public/style-download.css` |
| `oauth-diagnose.php` | `<style>` → `public/style-oauth-diagnose.css` |
| `status/index.php` | polling script → `public/status-refresh.js` |
| `api/playground.php` | countdown script → `public/api-playground.js` |
| `verify.php` | button countdown → `public/verify-countdown.js` |
| `atis.php`, `flight-planner.php`, `follow-flight.php`, `sky-art-maker.php` | API host script → `public/radar-config.js` |
| `index.php` | added `public/intro-gate.js` and `public/radar-bootstrap.js` (sync, before modules) |

`index.php` signed-in bootstrap: the four inline `<script nonce>` blocks (intro gate, API host, session/csrf payload, replay flag) were **removed** — `index.php` now has zero `<script nonce>` elements (the JSON-LD data block stays). A `<script type="application/json" id="atasoft-bootstrap">` data block carries session/csrf/replay config; `public/radar-bootstrap.js` (sync, before the modules) parses it and sets `window.ATASOFT_SESSION`, `ATASOFT_CSRF`, `ATASOFT_API_BASE`, `ATASOFT_API_HOST` and `ATASOFT_REPLAY_PAGE`; `public/intro-gate.js` (sync, in head before the stylesheets) adds `.intro-skip` for returning visitors. One owner for the bootstrap state; chat, flight plan, badges and extras keep the real session live.

Proof (temp loopback server with the explicit dev-login switch): `GET /dev-login` → 302 `/`; `GET /` → 200, 97,730 bytes, `id="atasoft-bootstrap"` count 1, `<script nonce` count 0, contains `intro-gate.js?v=…`, `radar-bootstrap.js?v=…`, payload `"username":"local_developer"`; `/public/radar-bootstrap.js` → 200.
Tests: `verify-security-csp-external.mjs` (62 checks, now includes `index.php` in the no-inline-script list), `verify-v619.mjs` PASS (replay flag asserted on the data block + external script), `verify-v618.mjs` PASS (CSRF asserted on `'csrf' => $atasoftCsrf` + `radar-bootstrap.js`), `verify-auth.mjs` PASS (asserts `#atasoft-bootstrap`, `radar-bootstrap.js`, `"roblox_name":"dorukbabapro2025"`, `"csrf":"…"` in the signed-in HTML).

## 7. C++ proof (compiled binaries + hidden selftest)

Builds (no C++ source changed after these were produced):
- `desktop/src/radar.cpp` mtime 04:29:12; QA exe built 04:31:49; release exe built 04:45:38.
- QA: `desktop/build-qa/ATC24Radar.exe` SHA-1 `ce8f9759c0b53971f553d9abbbc035ebe52a71ce`, 9,157,120 bytes.
- Release: `desktop/build-release/ATC24Radar.exe` SHA-1 `7139d021d62745f6e70e27d449052bc8f96a2c9f`, 9,022,464 bytes.

Hidden selftest (real QA exe, `ATC24_QA_WINDOW=1440x900` and `1360x900`, logs in `docs/v10-shots/turn30-cpp-selftest-1440.log` / `-1360.log`):
- 1440×900: **PASS (89 headless selftest checks)**, 0 failed, 0 skipped.
- 1360×900: **PASS (89 headless selftest checks)**.
- Line: `C++ traffic poll refreshes every 0.5 s (steady, never frozen) :: requests=315 medianGap=499ms peak5s=11`
- Line: `squawk conflict is refused and an AUTO squawk is generated :: typed=4521 auto=2400`
- Line: `session token persists across restart (DPAPI file saved, encrypted, reloaded, cleaned) :: loaded=true file=true encrypted=true removed=true`
- Screenshots (1440): `docs/v10-shots/turn30-cpp-radar-selected.png`, `turn30-cpp-flight-plan-open.png`, `turn30-cpp-flight-plan-auto.png`, `turn30-cpp-flight-plan-dep-arr.png`, `turn30-cpp-ground-IRFD.png`, `turn30-cpp-ground-IPPH.png`, `turn30-cpp-chat-open.png`, `turn30-cpp-aircraft-panel-collapsed.png`, `turn30-cpp-aircraft-panel-floating.png`, `turn30-cpp-atis-board.png`, `turn30-cpp-page12-traffic.png`, `turn30-cpp-radar-10nm.png`.
- Turn-29/30 C++ source facts used by the tests: `desktop/src/radar.cpp` / `radar_geo.cpp` `altitudeTrailColor` (radar split into modules in Turn 31, see §13) (FL≥30 green `(0.247,0.878,0.478)`, FL 11–29 yellow `(1.0,0.804,0.267)`, ≤10 red `(1.0,0.345,0.376)`); approach aids grey `(0.549,0.596,0.651)` with 8 NM trim; ground charts gold taxiways + concrete/asphalt; posture chips C/T/G/ATIS; right-panel Flight Plan button, FPL window with AUTO SQUAWK, chat, panel collapse/float/dock states (selftest states `12a`–`12e`); DPAPI session file.

## 8. Doruk 02:02 package — item-by-item status

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | All extra pages in ATIS language (login, OTP, welcome/thank-you, 403, guide, docs, api, status, sky-art-maker, flight-planner, about, desktop-auth, admin, maintenance) | DONE | `verify-pages-redesign.mjs` 87 PASS, `verify-design-system-v10.mjs` 38 PASS, `verify-auth.mjs` PASS; screenshots `turn30-login/status/docs/api/guide/about/403/404/flight-planner/sky-art/account/landing/desktop-auth/admin/maintenance*.png` (OTP and welcome are covered by `verify-auth.mjs` flows, no separate screenshot) |
| 2 | `/docs/` 403 fix | DONE in code, **needs `.htaccess` upload** | `.htaccess`: `RewriteRule ^docs/?$ docs.php [L,QSA]` before `^docs/.+$ - [F,L,NC]`; local `/docs/` → 200 (91,120 bytes); live still 403 (old `.htaccess`), `verify-security-hardening` + `verify-public-access` PASS |
| 3 | Tools bar overflow | DONE | `verify-radar-tools.mjs` PASS (in 133), `src/toolsPanel.js` + `public/style-v10.css` |
| 4 | FPL button in right panel; yellow FPL boxes gone from map | DONE | `src/panel.js` creates `#panel-fpl-button` (`FLIGHT PLAN / EDIT FPL`), `src/telemetry.js` badge removed; `verify-security-turn28.mjs` 58 PASS, `verify-flight-plan.mjs` PASS; screenshot `turn30-cpp-radar-selected.png` |
| 5 | C / T / G / ATIS separate with hover text | DONE | `src/postureBadge.js`, `desktop/src/radar.cpp` `drawPostureBadge`; `verify-atis-parity.mjs`, `verify-hover-module.mjs` PASS; screenshot `turn30-cpp-radar-selected.png` |
| 6 | Traffic 0.5 s flow (no freeze) | DONE | Web `src/radarBoot.js` `DATA_POLL_FAST_MS = 500`, `verify-web-connection.mjs` + `verify-speed-limit.mjs` PASS; C++ selftest medianGap=499ms, peak 5 s=11 requests |
| 7 | Aircraft panel collapse / drag / dock | DONE | `src/panelDock.js`; selftest states `12a`–`12e` (collapsed, expanded, floating, collapsed floating, docked); `verify-aircraft-panel.mjs` PASS; screenshots `turn30-cpp-aircraft-panel-collapsed.png`, `turn30-cpp-aircraft-panel-floating.png` |
| 8 | FPL edit design | DONE | `src/flightPlanWindow.js`, `src/flightPlanEdit.js`; `verify-web-fp-browser.mjs` 21 browser checks PASS (max layout delta 0 px), `verify-flight-plan.mjs` PASS; screenshots `turn30-cpp-flight-plan-open/auto/dep-arr.png` |
| 9 | ARR/DEP and FPL edit auto squawk | DONE | Web `src/flightPlanEdit.js`; C++ selftest `auto=2400` (typed 4521 refused, auto issued); `verify-flight-plan.mjs`, `verify-web-fp-browser.mjs` PASS; screenshot `turn30-cpp-flight-plan-auto.png` |
| 10 | Ground view grey screen | FIXED in code, **needs `public/assets/.htaccess` upload** | Root cause: `airport-layouts.json` refused (403) by `public/assets/.htaccess`; rule added and asserted in `verify-radar-charts.mjs`; `verify-airport-charts.mjs`, `verify-desktop-ground-zoom.mjs` PASS; screenshots `turn30-cpp-ground-IRFD/IPPH.png` |
| 11 | Trail colours: FL≥30 green, 11–29 yellow, ≤10 red | DONE | Web `src/radarCore.js` `TRAIL_COLOR_*` / `trailColorForAltitude`; C++ `desktop/src/radar.cpp` `altitudeTrailColor`; `verify-radar-theme.mjs` asserts both; selftest PASS |
| 12 | Airport lines grey | DONE | C++ approach aid `(0.549,0.596,0.651)` = web `#8c98a6`; ground chart concrete/asphalt/gold taxiway; `verify-radar-charts.mjs` 62 PASS, `verify-radar-theme.mjs` PASS |
| 13 | ILS lines trimmed past cone | DONE | `src/radarCore.js` cone 8 NM; `desktop/src/radar.cpp` `lineNm = coneNm = 8.0f`; `verify-approach-lines.mjs`, `verify-approach-auto.mjs` PASS |
| 14 | Chat back | DONE | `src/chat.js`, `inc/auth/chat-endpoint.php`, `api-chat.php`; `verify-chat-fixes.mjs` PASS; C++ `turn30-cpp-chat-open.png`, selftest chat states |
| 15 | C++ matches web design | DONE | `verify-desktop-parity.mjs` PASS, hidden selftest 89/89 at two sizes; screenshot set above (`radar-selected`, `atis-board`, `ground-*`, `chat-open`, fp states) |
| 16 | C++ persistent session (DPAPI) | DONE | selftest line `session token persists across restart (DPAPI …) loaded=true file=true encrypted=true removed=true`; `verify-security-turn28.mjs` DPAPI checks PASS |
| 17 | C++ right-panel FPL / auto squawk and web↔C++ sync | DONE | selftest FPL states + auto=2400; `verify-desktop-parity.mjs`, `verify-cpp-connectivity.mjs`, `verify-web-fp-browser.mjs` PASS; `turn30-cpp-flight-plan-auto.png` |

No item in the 02:02 package is open on the web/C++ code side. Three live symptoms stay until Doruk uploads the listed files: `/docs/` 403, ground layouts JSON 403, and the CSP-blocked styling of maintenance/admin/desktop-auth (already fixed locally and in the upload set).

## 9. Final security scan, patches and permanent tests

Scans run: working tree + git history + ignored files + all project folders (secret patterns, custom tokens, webhook literals, private keys); anonymous endpoint matrix; private path probes; headers and cookies (local + live); CORS with `Origin: https://evil.example`; malformed-input stack-trace probes; source maps/backup files; admin endpoints and rate limit.

| Finding | Result / patch | Permanent test |
|---|---|---|
| F1 `/dev-login` was reachable locally with an env switch | Closed: handler moved to ignored `.local/`, explicit loopback-only switch, `.htaccess` deny, no helper in `inc/`; live 404, local 404/403 | `verify-security-dev-login.mjs` (20 PASS) |
| F2 Live CSP (no nonce) blocked all inline `<style>` / `<script>` — admin/maintenance/desktop-auth unstyled live, radar session bootstrap would be blocked for signed-in users | All inline CSS/JS externalised (12 pages, 15 assets); `index.php` ships JSON data block + `radar-bootstrap.js` + `intro-gate.js`; signed-in proof in §6 | `verify-security-csp-external.mjs` (61 PASS) |
| F3 Anonymous `/admin` without configured password disclosed `inc/admin-credentials.php` and a hash command | Notice and error reworded; no credential path, hash or internal command in HTML | `verify-security-admin-login.mjs` (9 PASS) + existing hardening check |
| Secret scan | No private keys, bot tokens, webhooks, `sk-`/`ghp_`/`xox` tokens in tree or history. `AIza…` hits in history are base64 substrings inside embedded SVG PNG data (false positives). `inc/admin-credentials.php` is untracked + ignored + under denied `inc/`; root `*.zip` hotfix archives are ignored (`.gitignore:159`) and 403 over HTTP | `verify-security-hardening.mjs` (154 PASS, 732 tracked files) |
| Anonymous endpoints | `/api/health`, `/api/status` public by design; `/api/state`, `/api/session`, `/api/acft-data`, `/api/fpls`, `/api/atis`, `/api/chat`, `/flightboard.php` → 401; `/docs/` → 200 (docs.php), `/dev-login` → 404, `/auth-discord.php` → 302 to Discord, `/desktop-auth` → 200 link-expired | `verify-security-v10-http.mjs` (96), `verify-security-v10.mjs` (61) |
| Private paths / backups / source maps | `/.git/config`, `/.env`, `/inc/admin-credentials.php`, `/storage/*`, `/tools/*`, `*.zip`, `/error.log`, `/cache/`, `/api/storage/`, `/api/cache/`, `/composer.json`, `/package.json`, `/README.md`, `*.bak`, `*~` → 403; no `.map` files tracked or in `public/`/`src/` | hardening 154 + probe transcript |
| Headers | Local pages: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, CSP with nonce, no `X-Powered-By`. Live (`/login`, `/admin`, `/status/`, `/api/health`, `/dev-login` 404): same plus `Strict-Transport-Security: max-age=31536000; includeSubDomains` | hardening + v10-http |
| Cookies | Live `PHPSESSID`: `path=/; secure; HttpOnly; SameSite=Lax`. Local dev-login `atasoft_session`: `path=/; HttpOnly; SameSite=Lax` (Secure only on HTTPS). No session cookie on refused `/dev-login` | `verify-security-dev-login.mjs`, `verify-security-admin-login.mjs` |
| CORS | `Origin: https://evil.example` on `/api/health`, `/api/status`, `/flightboard.php`, `/auth-discord.php`, `/desktop-auth` (local) and live `/api/health`: no `Access-Control-Allow-Origin`, no `Access-Control-Allow-Credentials` | `verify-security-v10-http.mjs`, manual transcript |
| Stack-trace / path leakage | Malformed probes (`/api?endpoint=../config`, `/api/health?x=%00test`, `/api/index.php?endpoint=does-not-exist`, `POST /api/chat` bad JSON, `/flightboard.php` XSS string, `/status/../.env`): 0 matches for `Fatal error|Warning|Notice|Stack trace|#0 /|Uncaught|/storage/|/inc/|C:\` | hardening, manual probes |
| Admin surface / rate limit | Anonymous `/admin` shows login form only, no hash/path; `PHPSESSID` HttpOnly SameSite=Lax; 8 wrong passwords counted, 9th and the correct password after it answered "Too many sign-in attempts", no admin content | `verify-security-admin-login.mjs` (9 PASS) |

## 10. Build artefacts

| File | SHA-1 | Bytes |
|---|---|---|
| `desktop/build-release/ATC24Radar.exe` | `7139d021d62745f6e70e27d449052bc8f96a2c9f` | 9,022,464 |
| `desktop/build-release/ATC24RadarInstaller.exe` | `c39dc38282d38661a71e090861cb0248131342a8` | 1,461,760 |
| `desktop/build-release/ATC24RadarUpdater.exe` | `4afbb01a6349cc36bae56211f248cb704009c785` | 1,465,856 |
| `desktop/build-release/ATC24Uninstaller.exe` | `7bc0d8fcf13a543cc451451be4f2c1bc2314b6af` | 1,420,288 |
| `desktop/build-qa/ATC24Radar.exe` | `ce8f9759c0b53971f553d9abbbc035ebe52a71ce` | 9,157,120 |

Release was built into `desktop/build-release` because `ATC24RadarUpdater.exe` (PID 11700) is running from `desktop/build`; that process was not touched.

## 11. Upload list for Doruk

- `docs/V10_TURN30_UPLOAD_LIST.txt` contains the 159 changed/new deployable web files (root pages, `.htaccess`, `public/`, `inc/`, `src/`, `api/`, `status/`).
- Must go up for the three live symptoms: `.htaccess`, `public/assets/.htaccess`, `public/style-*.css` (all new sheets), new `public/*.js` helpers, `admin.php`, `inc/maintenance.php`, `index.php`, `desktop-auth.php`, `status/index.php`, `api/playground.php`, `api/docs/index.php`, and the other pages listed.
- Never upload: `.local/`, `tools/`, `docs/`, `desktop/src` / `desktop/build*`, `*.zip`, `storage/`, `cache/`, `screenshots/`, `logs/`, `inc/admin-credentials.php`.
- Desktop release: the four EXEs + `WebView2Loader.dll` from `desktop/build-release/` (when Doruk releases them).

## 12. Audit round (one `freebuff-auditor` run, then fixes and re-score)

### 12a. Auditor scorecard (before fixes)

| Block | SPEC | DESIGN | CORRECTNESS | QUALITY |
|---|---|---|---|---|
| WEB | 8 | 6 | 7 | 6 |
| C++ | 8 | 5 | 8 | 6 |

The auditor re-ran the focused tests, checked the binaries/hashes/mtimes, read the screenshots and verified local/live `/dev-login` 404. It changed nothing.

### 12b. WEB gaps below 8 — fixed after the audit

| Auditor gap | Fix (file) | Proof |
|---|---|---|
| `style-admin.css` had duplicated/overridden rules (old `1080px` wrap, time and grid rules) and the html-flex fix was a layered patch | Sheet rewritten as one clean rule set, no comments, no duplicates; `html { display: block; width: 100% }` + `body.admin-body { width: 100%; margin: 0; padding: 0 0 64px }` + `.mtime-clock` group + ≤900 px date row + status-table nowrap state cells (`public/style-admin.css`) | `verify-pages-redesign` 87 PASS, `verify-security-csp-external` 62 PASS; screenshots regenerated |
| Narrow admin (820) proof was janky: `:` stranded at card edge, `Resolved` wrapped mid-word | Clock group `<span class="mtime-clock">` in `atasoft_admin_time_controls()` (`admin.php`); `.maintenance-time .mtime-clock { display:inline-flex }`; state cells `white-space: nowrap`; date uses its own row at ≤900 px | Regenerated `turn30-admin-820.png`: date on row 1, `12 : 00 PM` together on row 2, `Resolved` on one line, all 5 columns visible |
| `index.php` had two owners for bootstrap state (inline scripts + JSON block) | Removed all four inline `<script nonce>` blocks from `index.php` (gate, API host, session/csrf, replay flag); JSON data block + `public/radar-bootstrap.js` + `public/intro-gate.js` are now the only owner | `grep -c '<script nonce' index.php` → 0; signed-in proof `bootstrap=1 inline-nonce-scripts=0`; `verify-auth`, `verify-v619`, `verify-security-csp-external` updated and PASS |
| Maintenance screenshot was older than the note text change; `inc/auth/config.php` wording implied a diff vs HEAD | Screenshots regenerated after the final text; §2 wording corrected (file equals HEAD, not in upload list) | `turn30-maintenance-1440.png` shows the new note; doc text updated |
| Vacuous loopback assertion in `verify-security-dev-login.mjs` (X-Forwarded-For accepted 302 or 404) | Real `Host: evil.example` request via `node:http` must be 404, and loopback Host must be 302 | Test now 21 checks, PASS=21 FAIL=0 |
| Moved JS kept comments; admin sheet was only partially normalised | Comments stripped from `public/status-refresh.js`; all new small helpers have no comments; admin sheet has no comments | `verify-security-csp-external` 62 PASS |
| First full run after the inline-script removal failed one older static check (`verify-v618.mjs` looked for `window.ATASOFT_CSRF` in `index.php`) | Test updated to assert the real contract: `'csrf' => $atasoftCsrf` in the data block + `window.ATASOFT_CSRF` in `public/radar-bootstrap.js` | `verify-v618.mjs` PASS (55 checks); full suite re-run (§1) |

### 12c. Re-score after fixes (evidence-based self-check; the single auditor run was before these fixes)

| Block | SPEC | DESIGN | CORRECTNESS | QUALITY | Basis |
|---|---|---|---|---|---|
| WEB | 9 | 8 | 8 | 8 | Every WEB gap above is fixed and re-tested; the two doc overclaims are corrected; narrow + desktop admin and maintenance screenshots now match the final code. Still not 10: OTP/welcome have test coverage (`verify-auth`) but no dedicated screenshots, and the live nonce-less CSP is proven by header capture + isolated-server HTML checks rather than a browser run behind the real Cloudflare header. |
| C++ | 8 | 5 | 8 | 6 | Unchanged by this turn (no C++ source edit was requested; binaries remain the verified 04:31 QA / 04:45 release builds). SPEC and CORRECTNESS stay at 8 from the auditor. DESIGN 5 and QUALITY 6 are the pre-existing giant-file structure (`app.cpp` ~8.1k, `pages.cpp` ~4.5k, `radar.cpp` ~3.2k lines; `App` owns overlays/hits) already recorded as known debt in Turn 29 §6; it was not refactored here because a late, unrequested C++ restructuring would risk the verified 89/89 selftest for no behaviour change. These two C++ items remain honestly below 8. |

### 12d. Remaining items after Turn 30

- Live upload by Doruk (no live upload was made): `/docs/` 403 and the ground-view 403 go away with `.htaccess` + `public/assets/.htaccess`; the live unstyled maintenance/admin/desktop-auth pages go away with the external CSS/JS set. Until then the live site keeps showing the old CSP-blocked styling (live maintenance mode is currently ON, 503).
- C++ DESIGN 5 / QUALITY 6 structural debt (see 12c) - closed in Turn 31, see §13.
- No FAIL in the project verification suite: final `run-all-verify.sh` result is in §1.
## 13. C++ structural split (Turn 31) — DESIGN / QUALITY debt addressed

Only C++ structure changed: `desktop/src/app.cpp`, `pages.cpp` and `radar.cpp` were moved into modules with identical behaviour. No feature, redesign, visual or coordinate change; no web file changed.

### 13a. Before / after line counts

| Turn 30 file | Lines | Turn 31 modules | Lines |
|---|---|---|---|
| `app.cpp` | 8,144 | `app.cpp` (window, WndProc, paint/message pump) | 980 |
| | | `app_internal.h` (includes + declarations + constants) | 167 |
| | | `app_helpers.cpp` | 700 |
| | | `app_state.cpp` | 543 |
| | | `app_net.cpp` (HTTP poll, snapshots) | 1,099 |
| | | `app_frame.cpp` (tick, frame, traffic push, split input) | 570 |
| | | `app_audio.cpp` | 261 |
| | | `app_alerts.cpp` | 581 |
| | | `app_notifications.cpp` | 681 |
| | | `app_actions.cpp` (action dispatcher) | 1,739 |
| | | `app_input.cpp` | 611 |
| | | `app_panels.cpp` | 380 |
| `pages.cpp` | 4,521 | `pages.cpp` (page dispatcher) | 200 |
| | | `pages_internal.h` | 55 |
| | | `pages_helpers.cpp` | 193 |
| | | `pages_panels.cpp` | 852 |
| | | `pages_overlays.cpp` | 582 |
| | | `pages_settings.cpp` | 518 |
| | | `pages_pane_board.cpp` | 584 |
| | | `pages_pane_planner.cpp` | 392 |
| | | `pages_pane_desk.cpp` | 450 |
| | | `pages_pane_tools.cpp` | 333 |
| | | `pages_ground.cpp` | 481 |
| `radar.cpp` | 3,239 | `radar.cpp` | 246 |
| | | `radar_internal.h` | 161 |
| | | `radar_data.cpp` (AIRPORTS table) | 47 |
| | | `radar_geo.cpp` (projection, shapes, trail colours) | 158 |
| | | `radar_scope.cpp` | 764 |
| | | `radar_traffic.cpp` | 811 |
| | | `radar_flightplan.cpp` | 185 |
| | | `radar_panel.cpp` | 989 |
| | | `shape_lookup.h` (shared aircraft shape lookup) | 11 |

Largest C++ source is now 1,739 lines (`app_actions.cpp` dispatcher, deliberately moved as-is, not rewritten); the three former giants are gone. Each split `.cpp` starts with only its family internal header; the 28 duplicated include/pragma preambles (659 lines) now live once in `app_internal.h` / `pages_internal.h` / `radar_internal.h` (duplicate `<cmath>` removed, `radar_data.cpp` trimmed to its family header). New modules live in `atc::app_detail` / `atc::pages_detail` / `atc::radar_detail`; `windowProc` stays one verbatim block in `app.cpp`.

### 13b. Cleanup (dead code, duplication, magic numbers, no new comments)

- Dead functions removed: `spokenDigits` (C++), `atisFirstLine`, `atisWeatherLine`.
- Duplicated `groundShapeForType` merged into one shared `atc::shapeForType` (`shape_lookup.h`, defined once in `radar_geo.cpp`).
- Magic numbers replaced by named constants in `app_internal.h`: `kVoiceQueueLimit = 7`, `kVoiceVolumeMax = 100`, `kSapiRateSlow = -1`, `kSapiRateMin = -10`, `kSapiRateMax = 10`, `kSapiRateTrafficThreshold = 2`.
- `drawPane` decomposed into 11 `App::draw*Page` methods plus a small dispatcher in `pages.cpp`.
- No new comment lines were added in the new files: every comment in them came with the moved code (plus required `#ifdef` blocks). Trailing whitespace removed from one moved code line (`pages_pane_desk.cpp`).
- Verification tests read a family as one unit through the new `tools/cpp-source.mjs` (`app`, `pages`, `radar`); 18 source-layout assertions were adapted to the new file layout without weakening them (header constants and includes `kVoiceQueueLimit` / `LABEL_MIN_STEP_PX` / `VoiceItem::epoch` / `goaround_rule.h` / `ground_chart_data.h`, `AIRPORTS` slice end marker, `shapeForType`, radar theme trail colours; pane pages added to the `pages` family).

### 13c. Builds and binaries

- `desktop/build.ps1 -Target all -OutDir build-release` → exit 0.
- `desktop/build.ps1 -Target all-qa` → exit 0.
- The final release and QA executables are byte-identical to the build made before the include-preamble dedup (same SHA-1s below), so that cleanup changed no generated code.
- Note: plain `-Target all` (default `desktop/build` out dir) cannot overwrite `desktop/build/ATC24RadarUpdater.exe` while PID 11700 runs it (pre-existing, untouched); the release output used by the upload list is `desktop/build-release/`.
- Release `desktop/build-release/ATC24Radar.exe`: SHA-1 `f32db3d37aef07d9bdc02958a9cf2d822f19df0b`, 9,494,528 bytes.
- QA `desktop/build-qa/ATC24Radar.exe`: SHA-1 `3ff0e195366dad64c5f2a10d913b6860669e6598`, 9,634,304 bytes.
- `ATC24RadarInstaller.exe` `c39dc382…` (1,461,760 B), `ATC24RadarUpdater.exe` `4afbb01a…` (1,465,856 B), `ATC24Uninstaller.exe` `7bc0d8fc…` (1,420,288 B) are unchanged; no web file changed.

### 13d. Hidden selftest (real QA exe, 1440×900 and 1360×900)

Logs: `docs/v10-shots/turn31-cpp-selftest-1440.log` / `docs/v10-shots/turn31-cpp-selftest-1360.log`.
- 1440x900: **PASS (89 headless selftest checks)**, 0 failed.
- 1360x900: **PASS (89 headless selftest checks)**, 0 failed.
- `C++ traffic poll refreshes every 0.5 s (steady, never frozen) :: requests=316 medianGap=499ms peak5s=11` (1440) / `requests=315 medianGap=498ms peak5s=11` (1360)
- `squawk conflict is refused and an AUTO squawk is generated :: typed=4521 auto=2400` (both sizes)
- `session token persists across restart (DPAPI file saved, encrypted, reloaded, cleaned) :: loaded=true file=true encrypted=true removed=true bytes=492` (both sizes)

### 13e. Full verification suite

`run-all-verify.sh` (all 133 `tools/verify-*` tests; log `docs/v10-shots/turn31-verify-all.log`): `=== SUMMARY: PASS=133 FAIL=0 ===`. The hidden selftests above ran separately against the QA exe (run-all holds that exe aside while it runs).

### 13f. Screenshots

Existing Turn 30 screenshots stay valid: the change only moves code between files and merges one duplicated helper with identical output; no pixel, coordinate, text or timing change was made. No new screenshots were taken (app was never opened visibly).

### 13g. Scores after Turn 31

| Block | SPEC | DESIGN | CORRECTNESS | QUALITY | Basis |
|---|---|---|---|---|---|
| WEB | 9 | 8 | 8 | 8 | Unchanged from Turn 30; no web file touched in Turn 31. |
| C++ | 8 | 8 | 8 | 8 | Former 8.1k/4.5k/3.2k files split into 11/11/8 behaviour-identical modules with headers, dead code/duplication/magic numbers cleaned, 89/89 selftest at both sizes, suite FAIL=0. |

Remaining open item: live upload by Doruk (unchanged; no live upload was made this turn).
