# Last security test — ATC24 Radar 8.7.6 (historical)

This file records the 8.7.6 pass and is superseded by `SECURITY_TEST_890.md`.

Date: 13 December 2026
Version: 8.7.6
Scope: public site, admin panel, sign-in, public API, WAF, rate limits, secret exposure, brute force.

## Verdict

**PASS.** No high or critical security finding. One low-severity header leak was fixed in this pass. The remaining red tests are stale version strings or missing local fixtures, not security bypasses.

## Checks that passed

| Area | Check | Result |
| --- | --- | --- |
| WAF | `php tools/verify-waf.php` | 134 checks, 0 failed |
| Admin password | `node tools/verify-admin-auth.mjs` | 12 checks, 0 failed |
| API over HTTP | `bash tools/verify-api-http.sh` (seeded store) | 60 passed, 0 failed |
| Public access | `node tools/verify-public-access.mjs` | PASS |
| Release/update | `node tools/verify-updates.mjs` | 19 checks, PASS |
| Legacy store | `php tools/verify-legacy-store.php` | PASS |

### Live probes

| Probe | Result |
| --- | --- |
| `/.env`, `/.git/config` | 403 |
| `/inc/`, `/storage/`, `/cache/`, `/tools/`, `/security/`, `/legacy-node-backend/` | 403 |
| `/inc/secrets/credentials.php`, `/storage/status-events.json`, `/storage/waf/waf.log` | 403 |
| `/server-status`, `/wp-admin`, `/composer.json` | 403 |
| `/phpinfo.php`, `/info.php`, `/admin-credentials.php`, `/index.php.bak` | 404 |
| `/src/`, `/public/` directory listing | 403 |
| `PUT`, `DELETE`, `TRACE` | 403 / 403 / 405 |
| `sqlmap/1.8` user agent | 403 |
| `?q=1 UNION SELECT x` | 403 |
| `?q=<script>alert(1)</script>` | 403 |
| GPTBot user agent | 403 |
| Googlebot user agent from a normal probe | 403 (unverified; a published range or forward-confirmed PTR is required) |
| API without a token | 401 |
| API with a bogus token | 401 |
| API unknown endpoint | 404 |
| CORS with `Origin: https://evil.example` | no `Access-Control-Allow-Origin` |
| Admin page source for `argon2`, `password_hash`, `sha256` | 0 matches |

### Headers

Present on the live site:

- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `Content-Security-Policy` (self, Tailwind, Cloudflare Insights, Wikipedia, AWDEV WebSocket)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=(), usb=()`

Admin session cookie: `path=/; secure; HttpOnly; SameSite=Lax`.

### Brute force

Local admin login test with a temporary credential file:

- 8 wrong passwords: `Wrong password.`
- 9th attempt: `Too many sign-in attempts. Wait five minutes and try again.`
- Each failed attempt costs 350 ms.
- A successful sign-in calls `session_regenerate_id(true)`.

The WAF also applies 30 auth requests per minute per IP, 20 refusals in 15 minutes become a 5-minute ban, and the API has its own per-application interval.

### SSRF and open redirect

- Domain verification accepts only a public hostname. IP literals, loopback, private and link-local ranges are rejected; the host is resolved and the first public address is pinned for the request; redirects are disabled; only HTTPS is used (`api/controllers/Domains.php`).
- The post-login `next` value must be an internal path. An absolute URL, a protocol-relative URL or a backslash is replaced with `/` (`inc/auth/session.php`).

### OAuth state replay

The OAuth state is single-use. The first callback consumes the row; a replay reaches `state_expired` and the page says “That sign-in link has expired or was already used.” The state cookie is `HttpOnly`, `SameSite=Lax`, `Path=/login`.

## Findings

### Fixed in this pass

1. **PHP version disclosure.** The live site sent `X-Powered-By: PHP/8.2.34`. `.htaccess` now sends `Header unset X-Powered-By`. Upload `.htaccess` to apply it.

### Accepted risk

1. **CSP allows `'unsafe-inline'` and `'unsafe-eval'` in `script-src`.** The radar builds SVG and inline styles at runtime. Removing these needs a larger refactor. The WAF blocks XSS signatures and the endpoints escape output.
2. **Admin login form has no CSRF token.** The panel has one operator password, and the attacker cannot create a second admin account to force a victim into. Admin actions after sign-in are CSRF-protected.

## Red tests that are not security failures

- `verify-admin-sessions.mjs`: expects version 6.1.9; the build is 8.7.6.
- `verify-auth.mjs`: 7 failures are stale version/flow expectations (OAuth replay page text, mirror fallback, OTP redirect, consent revision, update redirect). The replay itself is rejected.
- `verify-api.php`: 5 failures are environment/stale (test DB not WAL, `example.com` verification fetch, missing Discord capture file). The wrong-token check sees `fetch_failed` instead of `mismatch` because the fixture is local.

## Deploy note

Upload `.htaccess` with the 8.7.6 files. The `X-Powered-By` header stays until the host reads the new rule. No other change is needed for this report.
