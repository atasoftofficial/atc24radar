# Security audit (24 Dec 2026)

Scope: web (PHP API, session/role checks, CSRF, SQL/XSS, file paths, .htaccess, dotfiles and keys),
C++ client (network requests, TLS, token storage, file writes) and the repository (secret leaks).
Method: two independent read-only audits (PHP/web, C++ client), a tracked-file secret scan and the
existing security test battery. Build: QA 9,621,504 B, release 9,465,856 B (22:06, exit 0).

## Findings and status

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium (hygiene, not a repo leak) | A real SMTP password sits in plain text in the git-ignored `inc/secrets/mail.php` (and three webhook URLs in `inc/secrets/maintenance.php`). Not committed, denied over HTTP, not inside any root zip. | Operator note: rotate the SMTP password if this working folder was ever copied or shared; keep `inc/secrets/` out of uploads. No code change. |
| 2 | Low | C++ `browser.log` wrote raw WebView2 addresses / notes without masking (a URL with `?token=` from a failed load would land in the log). | **Patched + runtime-proven**: `desktop/src/browser.cpp` both log paths run the text through `maskDesktopSecrets()` (now exported from `common.h`). Turn 32 QA-only `AtcBrowser::qaLogProbe()` drives the real `logNavigationFailure` (status 9042) and `logNote` with a URL/note carrying `token`, `password`, `api_key`, `access_token`, `code`, a `Bearer` value, a bare 64-hex token and the 64-hex value of `token`/`access_token`; the appended lines in the real `%LOCALAPPDATA%\ATC24 Radar\browser.log` show `[redacted]` for every value (including `Bearer [redacted]` and `bare [redacted]`) and the runner finds 0 leaked secrets. Evidence: `docs/v10-shots/turn32-browser-log-lines.txt`, `turn32-cpp-selftest.log`. |
| 3 | Low | C++ session token was cleared with `std::string::clear()`, leaving the bytes in memory. | **Patched + runtime-proven**: `wipeSecret()` (`SecureZeroMemory`) in `desktop/src/client.cpp` on logout and before a new token is stored. Turn 32 QA-only `tokenwipe` op fills `Client.token` with 64 bytes, captures the buffer pointer, calls `clearSession()` and reads the bytes back: `buffer=64 zeroed=64 lengthAfter=0 signedIn=false` (`docs/v10-shots/turn32-tokenwipe.json`; the wipe runs in `clearSession()`, which `logout()` calls). |
| 4 | Low | `update.php` marks a release note read on GET (idempotent per-account flag, DB write without CSRF). | Accepted: no security state changes; the page still carries its CSRF form. |
| 5 | Low | `fpl-feed.php` and `client-log.php` POSTs check same-origin Origin/Referer + signed-in session + POST-only WAF, but not the CSRF header. | Accepted: cookie is SameSite=Lax, WAF makes them POST-only, `fpl-feed.php` filters plans against the live snapshot and caps the body. |
| 6 | Info | WAF `post_only` list still named the removed `/api/emergency` endpoints. | **Patched**: removed from `security/waf-rules.php`; `tools/verify-waf.php` fixtures moved to the live `/api/goarounds` and `/client-log.php` (still 159 checks PASS). |
| 7 | Info | `logs/.htaccess` uses bare `Require all denied` + `Deny from all` (500 on Apache 2.4 without mod_access_compat). | Accepted: fails closed, nothing exposed. |
| 8 | Info | C++ installer manifest does not sign `installer.website`/`download_url`/`logo_url`/`discord_client_id`. | Accepted: `website` is re-validated, the URLs are unused, `discord_client_id` only toggles a label. |
| 9 | Info | C++ installer temp fallback dir `ATC24RadarSetup-<pid>` after 4 random-name failures; `%TEMP%\atc24-render.log` deterministic path (render diagnostics only). | Accepted: per-user temp; no secrets involved. |
| 10 | Info | C++ loopback origin override (`origin.txt` = http://127.0.0.1) allows plain HTTP token transport. | Accepted: local development path, needs write access to the us

## Verified clean

- **Web auth / CSRF / methods**: every JSON endpoint requires a signed-in API session through
  `inc/auth/api-guard.php` (`atasoft_auth_require_api`), or calls `atasoft_auth_require_api()` directly
  (api-session, api-state, api-tunnel, api-profile-export, api-replay; api-chat through its shared
  endpoint helper). POSTs call `atasoft_auth_require_csrf()` (Origin + hash_equals,
  logs `csrf_failed` / `forbidden_origin`) or an equivalent same-origin + `hash_equals` check
  (logout, account, desktop-auth, api/register, my-apps, playground, flightboard.php with a 60/min
  limit). Public read-only endpoints: api-status, pilot-data, download, maintenance, auth-discord
  (rate limited), api/logos.php (static logo catalogue), oauth-diagnose (HMAC-signed ref, escaped output). Admin login: 8/5 min rate limit,
  350 ms delay, `session_regenerate_id(true)`, strict mode, HttpOnly / SameSite=Lax / Secure-on-HTTPS;
  all 19 admin form actions pass a CSRF check. Tokens: 256-bit random, stored only as hash, revoked
  on logout, 8-device cap; `safe_next` blocks open redirects.
- **SQL / XSS / paths**: no request data in SQL text (PDO placeholders only; the one dynamic
  `UPDATE ... SET` uses hard-coded field literals); no `echo` of request data without escaping; no
  request-driven include/file path/unlink; fixed cache paths with `flock`.
- **.htaccess / dotfiles**: root rules deny dot paths and dotfiles, `/dev-login`, `docs/*`, `*.md`,
  `*.txt`, `*.zip`, `*.sha256`, `*.log`, `*.sqlite`, `*.json` (except the two public catalogues) and
  the private dirs (inc, storage, tools, desktop, screenshots, cache, security, logs,
  legacy-node-backend); per-dir `.htaccess` deny rules exist for inc/secrets, storage, cache,
  security, api config/storage/cache/logs/views. Root zips and `.pkg-*` are untracked and denied.
- **/dev-login**: only in `tools/dev-router.php` (PHP cli-server + `ATASOFT_DEV_LOGIN=1` +
  `REMOTE_ADDR 127.0.0.1` + Host 127.0.0.1 + `.local/dev-login.php`); `.local/dev-login.php`
  repeats the gate; root `.htaccess` refuses `/dev-login` and `.local/`. No top-level dev-login file.
- **Secrets in git**: tracked files contain only `*.example.php` placeholders, `inc/secrets/.htaccess`,
  `index.php` and the public `inc/cacert.pem`. All real credential files are ignored
  (`git check-ignore`) and untracked. `verify-security-hardening.mjs`: 727 tracked files scanned, PASS.
  No private keys / API keys / tokens in tracked files.
- **PHP TLS**: all outbound calls set peer + host verification.
- **C++ TLS / requests**: WinHTTP only, TLS 1.2 floor (1.3 when available), redirects never followed,
  HTTPS required except real loopback; no `WINHTTP_OPTION_SECURITY_FLAGS` tampering; responses capped
  (16 MB / SSE 8 MB); POST retried only when no byte left the machine.
- **C++ token storage**: DPAPI user-scoped + entropy + UI forbidden, atomic write to
  `%LOCALAPPDATA%\ATC24 Radar\session.bin`; token sent only in Cookie/Authorization headers; never in
  URLs, UI, snapshots or prefs. `securityLog`/`debugLog` mask token/password/cookie/authorization/csrf
  keys, `Bearer ...` and long hex runs.
- **C++ file writes**: media cache names pass `safeName()` under the app data dir; downloads are
  host-allowlisted and magic-byte checked; chart URL allowlist; QA capture writes are `#ifdef
  ATC24_QA_BUILD` + env gated; temp helper scripts use 128-bit random names + `CREATE_NEW`.
- **C++ updater / installer**: Ed25519 manifest signature against the pinned key, file URLs
  re-checked against the trusted origin, `safeFilename` blocks traversal, size + SHA-256 verified
  after download and before replace.
- **WebView2**: navigation filter, non-http(s) blocked, DevTools off, no host objects, page messages
  limited to three fixed tokens for the ground document.

## Tests

verify-security-turn28.mjs 58/58, verify-security-hardening.mjs 154 checks (727 tracked files scanned),
verify-security-v10.mjs 60 + live HTTP scan, verify-security-v10-http.mjs, verify-security-dev-login.mjs 21/0,
verify-security-admin-login.mjs 9/0, verify-security-csp-external.mjs 62/0, verify-auth.mjs PASS,
verify-admin-auth.mjs 12, verify-admin-sessions.mjs 15, verify-bug-hunt-1.mjs 15, verify-bug-hunt-2.mjs 65,
verify-waf.php 159/0, verify-api.php 84/0, run-all-verify.sh PASS=134 FAIL=0, hidden selftest PASS (100; Turn 32 runtime proofs in `docs/v10-shots/turn32-cpp-selftest.log`).
