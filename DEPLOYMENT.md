# Deployment guide

Target: `https://atc24radar.atasoft.xyz`

Source: <https://github.com/atasoftofficial/atc24radar> (GPL-3.0). Upload that
tree. Two server-only files are created during setup: `inc/secrets/credentials.php`
(Discord and Bloxlink, step 3) and `inc/admin-credentials.php` (the admin panel,
step 4). Both are git-ignored and blocked over HTTP.

## Architecture (current: PHP)

- **Frontend**: PHP entry pages plus static assets - `index.php`, `about.php`,
  `guide.php`, `public/`, `src/main.js`, `src/changelog.js`. No build step.
  Every page except `/login`, `/verify`, `/privacy` and `/terms` starts with
  `inc/auth/page-guard.php`, so an unsigned visitor is redirected to `/login`
  before page logic runs. `index.php` embeds the signed-in session for the
  radar; the Roblox name and position are never typed into the page.
- **Backend**: small PHP scripts at the repo root - `data.php`,
  `atis.php`, `atis-list.php`, `airport-flights.php`, `flightboard.php`,
  `approaches.php`, `controllers.php`, `logos.php`, `admin.php`, plus the auth
  and JSON endpoints below. Each one is called by the frontend with a relative
  URL. `.htaccess` maps the clean URLs (`/login`, `/guide`, `/flight-planner` ...)
  onto those files, and denies `inc/`, `storage/`, `tools/` and the private
  caches over HTTP.
  - `login.php`, `auth-discord.php`, `verify.php` and `logout.php` implement the
    Discord OAuth round trip, the Bloxlink/Roblox check and the 15-day session.
  - `api-session.php`, `api-state.php` and `api-chat.php`
    are the signed-in JSON endpoints used by chat and the queue.
  - `flightboard.php` is the one **write** endpoint: it stores the
    controller-entered ops data (cleared level, squawk, rwy/sid/stand/rmk,
    cleared tick) for the DEP/ARR boards and the aircraft panel in
    `cache/flightboard.json`, keyed by callsign, so two controllers on two
    different browsers see the same values for the same flight. It is behind the
    Discord session and re-checks that the caller holds a controlling position
    before a write; signed-out calls answer `401` JSON and unpositioned calls are
    refused. It prunes records older than 12 hours.
  - `data.php` fetches `https://24data.ptfs.app/acft-data` server-side,
    caches it in `cache/acft-data.json` for 3 seconds, and re-serves an
    enriched version.
  - `atis.php?icao=IRFD` fetches/caches `https://24data.ptfs.app/atis`
    (all airports at once, per 24data's docs) for 6 seconds and returns
    the one airport's current letter. Opened **without** parameters the
    same file is the **ATIS board page** (`src/atisBoard.js`,
    `public/style-atis.css`): every published report, searchable by
    4-letter airport code, refreshed once a second in the page. It reads
    the list through `atis-list.php`, so no second upstream or endpoint is
    added.
  - `atis-list.php` re-serves `https://ws.awdevsoftware.org/atis` (the
    list Centre Mode and the planner already use), cached for 10 seconds.
    `?max_age=N` (1-60 s) shortens that cache for a caller that wants the
    newest second - the board asks for `max_age=1` - and the cache file is
    still the rate limit for every caller at once.
  - `approaches.php?icao=IRFD` just lists `public/assets/maps/IRFD/*.svg`
    - no upstream call.

This has to go through the server (not straight from the browser) because
24data's own docs say their API doesn't send a permissive `Allow-Origin`
header, so browsers are blocked from calling `24data.ptfs.app` directly.

**Why PHP instead of the earlier Node/Express version:** the target
hosting is shared cPanel hosting. Keeping a persistent Node process (and
proxying a WebSocket `Upgrade`) alive reliably on that kind of hosting is
awkward at best; plain PHP scripts that run per-request are exactly what
shared hosting is built for. The previous Node backend is kept for
reference in `legacy-node-backend/` but is not used by this deployment.

**Trade-off:** flight-plan matching (filed route, filed cruise altitude,
and the computed climbing/cruising/descending/taxiing/landed/parked
status) originally used a long-lived connection to 24data's own WebSocket feed,
which is not realistic from per-request PHP. The browser now relays the plan
feed to `fpl-feed.php`, which caches it for the radar; an aircraft with no filed
plan still shows `No FLP`, and the planner is honest about missing fields. There
is no persistent WebSocket process on the server.

## 1. Upload

Upload the whole repository (minus `legacy-node-backend/`, which isn't
needed) to your hosting - e.g. `public_html/` directly for the domain
root, or a subdomain's document root if `atc24radar.atasoft.xyz` is its
own subdomain in cPanel. Any plain PHP hosting works; no "Setup Node.js
App" step, no npm install, no process manager.

Include `inc/cacert.pem` and `oauth-diagnose.php` in the upload. The CA bundle is
a public, current CA file used for TLS verification; `.gitignore` has an explicit
`!inc/cacert.pem` exception so a Git-based release does not drop it. The
diagnostic page must exist at the site root: a request to `/oauth-diagnose.php`
that returns 404 means it was not uploaded.

## 2. Permissions

The `cache/` folder needs to be writable by PHP (the user PHP runs as on
shared cPanel hosting is normally the same as your file owner, so the
default permissions from uploading are usually already fine - only chmod
it, e.g. `chmod 755 cache`, if `data.php`/`atis.php` start returning a 502
"Upstream unavailable" and nothing ever gets cached).

This now matters for writing as well as caching: `flightboard.php` stores the
shared FL/squawk/clearance data in `cache/flightboard.json`. If that file
cannot be created, the DEP/ARR boards still work, but the aircraft panel says
`LOCAL ONLY` instead of `SHARED` and edits stay in the browser that made them.

`cache/.htaccess` blocks direct web access to whatever gets cached there;
no extra config needed for that.

`storage/` must be writable as well: the session and user database lives in
`storage/atc24radar.sqlite` (SQLite, WAL). `storage/.htaccess` blocks it over
HTTP; never move it into `public/`. The schema is created on first use, so no
manual import is needed.

## 3. Discord sign-in and Roblox link (required)

Copy `inc/secrets/credentials.example.php` to
`inc/secrets/credentials.php` and fill in the keys it lists. The file is
git-ignored and `inc/.htaccess` denies it over HTTP; never move it into
`public/`.

| Key | What it is for |
| --- | --- |
| `discord_client_id` | the Discord application's client id |
| `discord_client_secret` | the application's client secret (server only) |
| `discord_guild_id` / `discord_invite` | the community server and its public invite |
| `bloxlink_api_key` | the Bloxlink public API key for that guild |
| `app_origin` | the exact public origin, e.g. `https://atc24radar.atasoft.xyz` |

In the Discord Developer Portal, add this exact redirect URI:

`https://atc24radar.atasoft.xyz/login`

The app requests `openid identify email` on the authorization URL. It never asks for
`guilds.join`, so the application cannot add anyone to a server.
The token exchange follows Discord's documented form exactly: `application/x-www-form-urlencoded`
with `grant_type`, `code`, `redirect_uri` and the client credentials - `scope`
is not sent to the token endpoint. The redirect URI must match character for
character (scheme, host and path); a mismatch fails before the site is reached.
Set `app_origin` to the same origin. The server builds the URI from `app_origin`
(never from the request Host) and rejects a value that is not exactly that
origin plus `/login`, so a proxy cannot turn a typo into an open redirect.
The callback also rejects a Discord `iss` value that is present but is not
`https://discord.com`, preventing an authorization-server mix-up. Provider base
URLs are restricted to `discord.com`, `api.blox.link`, `users.roblox.com`,
the read-only Roblox mirrors (`users.roproxy.com`, `users.ff-roproxy.com`,
`users.rotunnel.com`) and the last-resort AllOrigins relay
(`api.allorigins.win/raw`); the loopback test server is the only exception.

TLS verification is on. `inc/cacert.pem` is a current public CA bundle and must
be uploaded (about 200 KB). The auth client prefers the deployment's absolute
path (`/home/atasoftx/public_html/atc24radar.atasoft.xyz/inc/cacert.pem`) when it
exists, then falls back to the local bundle for tests and other hosts. Some cPanel
PHP builds leave `curl.cainfo` empty and then fail the token exchange with cURL
error 60; `.gitignore` has an explicit exception for the bundle. Set
`ATASOFT_CA_BUNDLE` to an absolute path to override it on a host that already
maintains its own bundle.

The callback is also bound to a short-lived, HttpOnly `atasoft_oauth_state`
cookie set by `/auth-discord`. A callback with a valid one-time state but
without the matching browser cookie is consumed and rejected as expired; this
closes the login-CSRF gap that a server-side state alone leaves open.

Discord and Bloxlink calls use Cloudflare DNS-over-HTTPS at
`https://1.1.1.1/dns-query` by default. For those calls, the client resolves
each A record with an IP-literal DoH query (`1.1.1.1`, with `1.0.0.1` as a
fallback) and pins the answer with cURL's `CURLOPT_RESOLVE`;
`CURLOPT_DOH_URL` remains a second path. This bypasses a broken or censored
shared-host resolver. It requires outbound HTTPS to `1.1.1.1:443`. Do not set
`ATASOFT_DOH_URL=off` on the Turkish server. Loopback test services never use
DoH. The parallel Roblox profile race uses the host resolver for its routes;
the mirrors exist so a blocked or reset direct Roblox route does not take the
whole check down. DoH fixes DNS blocking only. If the ISP also blocks the Roblox IP/SNI (the
observed `curl_errno 35` TLS reset), the profile read races four public routes
in parallel: the direct API, `users.roproxy.com`, `users.ff-roproxy.com` and
`users.rotunnel.com`. Each mirror uses its documented subdomain form plus
`/v1/users/{id}`; the mirror roots are not used because they serve HTML or 404.
The first valid JSON profile wins and the remaining requests are cancelled. If
every route fails, AllOrigins is the last resort:
`https://api.allorigins.win/raw?url=<encoded users.roblox.com URL>`. It gets two
attempts with 5 seconds between them (configurable with
`ATASOFT_ROBLOX_ALLORIGINS_RETRY_DELAY_MS`, capped at 5000). The requests contain
only the public Roblox id. Override the mirror bases with
`ATASOFT_ROBLOX_ROPROXY_BASE`, `ATASOFT_ROBLOX_FF_ROPROXY_BASE` and
`ATASOFT_ROBLOX_ROTUNNEL_BASE` (HTTPS `users.` hosts, no path or credentials),
and the last-resort base with `ATASOFT_ROBLOX_ALLORIGINS_BASE` (HTTPS, `/raw`).
AllOrigins can return `520`/`522`; that is why it is last, not the primary.

The runtime mode is **production by default**, even when `ATASOFT_ENV` is not
set. Set `ATASOFT_ENV=production` explicitly on the live server. A provider base
pointing at `localhost`, `127.0.0.1`, `::1` or `[::1]` is rejected unless the
operator deliberately sets `ATASOFT_ENV=test` for a local fake-provider run; do
not set that value on the live server. The same guard is applied at the HTTP
client boundary, so a stale environment override cannot send the real Discord
secret or Bloxlink key to a loopback mock.

If a sign-in fails, the error box shows a short reference id. The matching
secret-free diagnostic line is appended to `storage/oauth-debug.log` (denied
over HTTP); the same directory already holds the SQLite database. On the server
you can test the configuration and the token endpoint without a browser:

```bash
php tools/oauth-doctor.php
```

A healthy probe prints `400` / `invalid_grant` for its deliberately invalid
code: Discord accepted TLS and the client credentials, and only rejected the
fake code. `invalid_client` points at the secret, `redirect_uri_invalid` at
`app_origin`, and curl error `60` at the CA bundle. The doctor also prints the
DoH URL, the DNS A/AAAA records and a TCP 443 probe for each address before the
token probe. If the system resolver returns no records, it warns but still tests
the token endpoint through DoH; that distinguishes a blocked resolver from a bad
credential. Use `php tools/oauth-doctor.php --no-network` to check configuration
only.

If the browser reaches Discord but a real callback takes about 20 seconds and
still shows the generic error, first run `php tools/oauth-doctor.php` on the
server and read `ca_bundle`, `doh_url`, and the DNS/TCP lines. A missing/unreadable
`inc/cacert.pem` produces the same roughly 20-second delay; so does a resolver
that times out (`curl_errno: 28`, "Resolving timed out"). The client now routes
provider DNS through DoH, but the host must still permit outbound HTTPS to
`1.1.1.1:443`. If DoH is unreachable, ask the host to allow `1.1.1.1:443` or set
`ATASOFT_DOH_URL` to another reachable HTTPS resolver. Confirm the doctor prints
a CA path, not `MISSING`, before blaming the firewall. The signed
`oauth-diagnose.php` page reports both the CA bundle and the DoH resolver.

The token exchange runs entirely on the server, so the browser's network proves
nothing. If the CA bundle is present and `tcp_443_ipv4` / `tcp_443_ipv6` are
blocked, ask the host to allow outbound HTTPS and DNS, then test both address
families on the server with `curl -4` and `curl -6`. The auth client pins cURL to
IPv4 to avoid a dead shared-host IPv6 route and uses DoH to avoid a broken
resolver, but a firewall blocking `discord.com:443` or `1.1.1.1:443` still has to
be fixed by the host; no application change can open that outbound connection.

After the callback the server creates a 15-day session: a random token is stored
only as its SHA-256 hash in `storage/atc24radar.sqlite`, and the browser gets an
`HttpOnly`, `SameSite=Lax` cookie (`Secure` is added automatically on HTTPS).
The cookie is re-checked against the database on every request; expiry sends the
user back to `/login`. No plain session id is stored in the database, and no
server-side token is placed in the page.

The account must be in the Discord server. The server calls Bloxlink
`discord-to-roblox` with the configured key; `404` means "not in the server or
not verified yet", so the user is sent to `/verify` with the invite and
`/verify` instructions and a server-side 25-second cooldown. A successful lookup
is followed by one public Roblox profile fetch; the Roblox id, name and profile
are cached in the session and database for those 15 days. Nothing asks the user
to type a name.

### Bloxlink verification diagnostics

If the Bloxlink dashboard shows `0 / 2000 requests today`, first prove that the
server itself can reach the endpoint with the configured key:

```bash
php tools/oauth-doctor.php
```

The `bloxlink_probe_*` lines use Bloxlink's documented example Discord id by
default and never print the key. That fixture id is used only by this CLI
doctor; `login.php` and `verify.php` always pass the authenticated account's
dynamic OAuth snowflake. To probe your own account instead, run:

```bash
php tools/oauth-doctor.php --discord-id=123456789012345678
```

A healthy result is HTTP `404` with `{"error":"Unknown Member"}` for the
documentation fixture (it is absent from the guild), or HTTP `200` with a
`robloxID` for a real guild member: the endpoint, guild id and raw
`Authorization: <key>` header were accepted. A zero dashboard count with a
successful probe usually means the application is not reaching the lookup -
usually an old `inc/auth/bloxlink.php`/`verify.php` upload, stale PHP OPcache, or
a missing `bloxlink_guild_id` - not a bad API key.

| Probe result | Meaning |
| --- | --- |
| `404 Unknown Member` | endpoint, guild and key are valid; the test user is not in the guild |
| `401` / `403` | key or guild mismatch; check `bloxlink_api_key` and `bloxlink_guild_id` |
| `bloxlink_probe_curl_errno` non-zero | DoH, DNS or outbound HTTPS to `api.blox.link` is blocked |
| HTTP `200` | endpoint returned a linked user; inspect the response with the log below |

Every real lookup and its raw JSON response is written to
`storage/bloxlink-debug.log` (HTTP-denied, `0600`, key redacted). The Roblox
profile check logs one `roblox_profile_start` per route, then
`roblox_profile_response` with the provider/status, a `roblox_profile_race`
summary with the winner and elapsed milliseconds, and `roblox_profile_selected`
for the winning route. `race_cancelled` means a faster route already won; it is
not an error. If every route fails, `roblox_profile_allorigins_start` /
`roblox_profile_allorigins_response` records the two last-resort attempts and
`roblox_profile_failed` records the final status. A UI reference ending in a
`roblox_0` or `roblox_522` code means no route returned a usable profile; it does
not mean the Discord id or Bloxlink key is wrong. The log is HTTP-denied and
ignored by git.
After uploading, reset OPcache if the host provides it, then open `/verify`, press
**Check again**, and inspect that log before assuming the key is wrong. Ensure
the uploaded `inc/secrets/credentials.php` has the same `bloxlink_guild_id` as
the server shown in the Bloxlink dashboard.

`discord_bot_token` is not used. Sign-in never asks for the `guilds.join`
scope, so the OAuth application cannot add anyone to a server, and no bot token
belongs in the project. Users join the community server themselves if they want
to link Roblox; the radar itself only requires Discord sign-in.

## 4. Admin panel credentials

Every page already requires Discord. The airline-logo editor at `admin.php` adds
a second, local password. It has **no built-in password**: it reads an Argon2id
digest (bcrypt on a PHP build without Argon2) from
`inc/admin-credentials.php` and refuses every sign-in if that file is missing or
unreadable. So a fresh clone is locked, not open. A 64-hex unsalted SHA-256
digest from an older release is still accepted once; the panel then asks for the
rehash.

```bash
php tools/hash-admin-password.php --write
# reads the password from standard input and writes a 0600 credential file
```

`inc/admin-credentials.php` is in `.gitignore` and must stay out of the
repository. Losing it only locks the panel - redo the two commands above to
change the password. `inc/.htaccess` also blocks the folder over HTTP, so the
hash is not readable from the web even if the PHP handler ever fails.

The rest of the site needs no `.env`, no `ALLOWED_ORIGINS`, no reverse proxy and
no WebSocket proxying. `data.php`, `atis.php`, `approaches.php` and the other
endpoints are called with plain relative URLs from `src/main.js`, so they work
as soon as they sit on the same domain as `index.php` - which they do, since
everything is uploaded together. The session cookie is same-origin only.

Keep the frontend and the endpoints on one origin. The session cookie is
same-origin, so the supported deployment does not split them across domains.

## 5. Optional: hostname, HTTPS, cache

- `CNAME` holds the hostname this build is deployed to. Change it (or delete it)
  for your own domain. It only matters for GitHub Pages-style hosting; plain
  cPanel hosting uses the document root instead.
- HTTPS is required, not optional: the page is served next to `data.php` and the
  browser is same-origin with it, so a mixed-content setup breaks every fetch.
- `.htaccess` sets `Cache-Control: no-cache` on `.js`/`.mjs`/`.css`; asset URLs
  also carry a `?v=` version. If your host ignores `.htaccess`, hard-refresh
  after deploying.

## 6. API 7.0.1 performance and PHP-FPM sizing

The API has a bounded HTTP admission target and a separate SSE pool. When the
host exposes `PHP_LSAPI_CHILDREN` or `PHP_FCGI_CHILDREN`, the default target is
the pool minus four slots (8 minimum, 200 maximum); SSE gets at most a third of
the pool (2 minimum, 12 maximum). Without that variable the defaults are 32
HTTP, 16 queued and 12 SSE. All values live in `api/config/config.php` and can
be overridden without editing code:

```bash
ATASOFT_API_MAX_CONCURRENT=32
ATASOFT_API_MAX_QUEUE=16
ATASOFT_API_MAX_SSE=12
ATASOFT_API_USAGE_FLUSH_SECONDS=5
ATASOFT_API_APP_CACHE_SECONDS=5
```

These are safety targets, not a substitute for the PHP-FPM pool. A 32-HTTP
target needs about 36 children for headroom; at roughly 20 MB per worker that is
more than 700 MB of worker memory. Size `pm.max_children` from measured worker
RSS and available RAM, not from this number alone. SSE workers hold a child for
60 seconds at most, so keep `ATASOFT_API_MAX_SSE` below the pool size and leave
room for `/api/health` and polling. A separate FPM pool for SSE is preferable
when cPanel allows it.

The API expects APCu for the full in-memory path. When APCu is absent it falls
back to SQLite authorization/rate counters and a locked JSONL accounting queue;
that is safe but slower. The health response exposes the active backend,
worker id, memory, load/CPU sample, HTTP/SSE counts, queue, APCu hit/miss and
SQLite read/write timings under `performance`.

## 7. WAF (origin and edge)

The origin gate is already wired in: `inc/auth/bootstrap.php` and
`api/config/bootstrap.php` include `inc/waf-boot.php` before sessions, SQLite
or upstream work. Upload `inc/waf.php`, `inc/waf-boot.php`,
`security/waf-rules.php` and the touched bootstrap/status files with the rest
of the tree; `storage/` must be writable for `storage/waf/`. The rule set is
editable without touching the engine: crawler ranges, bot names, signatures,
POST-only endpoints and page budgets live in `security/waf-rules.php`. The
default is `ATASOFT_WAF_MODE=enforce`; run a day in `monitor` first if you want
to review false positives, then switch. Crawler verification uses published
ranges plus forward-confirmed reverse DNS; `ATASOFT_WAF_BOT_VERIFIED_IPS` is a
test-only override. Full variables, log commands, Cloudflare rules and rollback
are in [`security/README.md`](./security/README.md). Live Googlebot range/DNS
and LiteSpeed `.htaccess` behavior cannot be tested from this checkout; use
the offline verifier and the post-deploy curl checks there.

## Checks before and after uploading

On the server, in the site's folder, PHP can be made to parse every endpoint
without running the app:

```bash
for f in *.php inc/*.php inc/auth/*.php; do php -l "$f"; done
```

Sign in first at `/login`. When signed out, every protected **page** must
redirect there, while every JSON endpoint must answer `401`; `/privacy` and
`/terms` stay public. Those refusals are checks too. Once signed in, open these -
each should return JSON or the expected page, not a 500 or a Cloudflare-style
error page:

| URL | Expected |
|---|---|
| `/login` | the Discord sign-in page, no `.php` in the URL |
| `data.php` | `{"aircraft": [...]}` with live traffic (signed out: `401` JSON) |
| `atis.php?icao=IRFD` | `{"icao":"IRFD","letter":"..."}` |
| `atis-list.php` | every published ATIS report |
| `approaches.php?icao=IRFD` | that airport's chart list |
| `flightboard.php` | `{"...": ...}` (empty board on a fresh deploy); signed out: `401` JSON |
| `admin.php` | the local password form after Discord, no error text |
| `terms.php`, `privacy.php`, `cookie-policy.php`, `acceptable-use-policy.php`, `intellectual-property-policy.php`, `security-policy.php`, `refund-policy.php`, `reporting-policy.php` | public policy pages, readable while signed out |
| `inc/secrets/credentials.php` | HTTP 403 (never served) |
| `storage/atc24radar.sqlite` | HTTP 403 (never served) |
| `/oauth-diagnose.php` | HTTP 403 without a signed reference (not 404) |
| `inc/cacert.pem` | HTTP 403 (private directory); the file exists and is readable by PHP |

If `data.php`/`atis.php` answer 502 and `cache/` stays empty, the folder is not
writable by PHP - `chmod 755 cache` and retry. If `admin.php` refuses the
password you set, regenerate the credential file with
`php tools/hash-admin-password.php --write`; the reader accepts Argon2id,
bcrypt and the retired 64-hex SHA-256 format, but not an empty or malformed
`password_hash`.

The repository's checks run against local fake Discord/Bloxlink/Roblox services
and a temporary SQLite database; no live API or secret is used:

```bash
node tools/verify-auth.mjs
for f in tools/verify-*.mjs; do node "$f"; done
php tools/verify-fpl-matching.php
php tools/verify-fpl-refile.php
php tools/verify-waf.php
```

`verify-auth.mjs` must print `85 checks, 0 failures` and `RESULT: PASS`; every
other script must print `PASS` / `0 failed`. The real OAuth flow additionally
requires the redirect URI above to be registered in the Discord Developer
Portal and a real Bloxlink key for the guild.
