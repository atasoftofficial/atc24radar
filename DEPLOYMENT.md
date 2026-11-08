# Deployment guide

Target: `https://atc24radar.atasoft.xyz`

Source: <https://github.com/atasoftofficial/atc24radar> (GPL-3.0). Upload that
tree as-is; the only file you create on the server is `inc/admin-credentials.php`
(step 3).

## Architecture (current: PHP)

- **Frontend**: static files - `index.php`, `about.html`, `about.css`,
  `public/`, `src/main.js`, `src/changelog.js`. No build step; served as-is.
  (`index.php` has no server-side logic in it - it's plain HTML, just given
  a `.php` extension.)
- **Backend**: small PHP scripts at the repo root - `data.php`,
  `atis.php`, `atis-list.php`, `airport-flights.php`, `flightboard.php`,
  `approaches.php`, `controllers.php`, `logos.php`, `admin.php`. Each one is
  called directly by the frontend (`fetch('data.php')`, etc.) - there's no
  routing/rewrite setup needed.
  - `flightboard.php` is the one **write** endpoint: it stores the
    controller-entered ops data (cleared level, squawk, rwy/sid/stand/rmk,
    cleared tick) for the DEP/ARR boards and the aircraft panel in
    `cache/flightboard.json`, keyed by callsign, so two controllers on two
    different browsers see the same values for the same flight. It is not
    authenticated (see README) and it prunes records older than 12 hours.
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
status) needed a long-lived connection to 24data's own WebSocket feed,
which isn't realistic from per-request PHP. It's not carried over - every
aircraft's flight plan is now `null` and its status shows `No FLP`, which
is exactly what the frontend already displayed for any aircraft with no
filed plan, so nothing crashes or looks broken, it's just less complete
than the Node build was.

## 1. Upload

Upload the whole repository (minus `legacy-node-backend/`, which isn't
needed) to your hosting - e.g. `public_html/` directly for the domain
root, or a subdomain's document root if `atc24radar.atasoft.xyz` is its
own subdomain in cPanel. Any plain PHP hosting works; no "Setup Node.js
App" step, no npm install, no process manager.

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

## 3. Admin panel credentials (the one thing you must configure)

The airline-logo editor at `admin.php` is the only authenticated page. It has
**no built-in password**: it reads a SHA-256 digest from
`inc/admin-credentials.php` and refuses every sign-in if that file is missing or
unreadable. So a fresh clone is locked, not open.

```bash
cp inc/admin-credentials.example.php inc/admin-credentials.php
php -r "echo hash('sha256', 'THE-PASSWORD-YOU-WANT'), PHP_EOL;"
# paste the 64 hex characters into 'password_hash' in inc/admin-credentials.php
```

`inc/admin-credentials.php` is in `.gitignore` and must stay out of the
repository. Losing it only locks the panel - redo the two commands above to
change the password. `inc/.htaccess` also blocks the folder over HTTP, so the
hash is not readable from the web even if the PHP handler ever fails.

The rest of the site needs no configuration: no `.env`, no `ALLOWED_ORIGINS`,
no reverse proxy, no WebSocket proxying. `data.php`, `atis.php`,
`approaches.php` and the other endpoints are called with plain relative URLs
from `src/main.js`, so they work as soon as they sit on the same domain as
`index.php` - which they do, since everything is uploaded together.

If you ever split the frontend and backend across two different domains, set
`window.ATASOFT_API_HOST` in `index.php` to the backend's host - see the
comment right above it.

## 4. Optional: hostname, HTTPS, cache

- `CNAME` holds the hostname this build is deployed to. Change it (or delete it)
  for your own domain. It only matters for GitHub Pages-style hosting; plain
  cPanel hosting uses the document root instead.
- HTTPS is required, not optional: the page is served next to `data.php` and the
  browser is same-origin with it, so a mixed-content setup breaks every fetch.
- `.htaccess` sets `Cache-Control: no-cache` on `.js`/`.mjs`/`.css` so an upload
  is visible immediately (the app's ES-module imports carry no version query).
  If your host ignores `.htaccess`, hard-refresh after deploying.

## Checks before and after uploading

On the server, in the site's folder, PHP can be made to parse every endpoint
without running the app:

```bash
for f in *.php inc/*.php; do php -l "$f"; done
```

Open these directly in a browser once uploaded - each should return JSON, not a
500 or a Cloudflare-style error page:

| URL | Expected |
|---|---|
| `data.php` | `{"aircraft": [...]}` with live traffic (empty outside an active session) |
| `atis.php?icao=IRFD` | `{"icao":"IRFD","letter":"..."}` |
| `atis-list.php` | every published ATIS report |
| `approaches.php?icao=IRFD` | that airport's chart list |
| `flightboard.php` | `{"...": ...}` (empty board on a fresh deploy) |
| `admin.php` | a sign-in form, no error text |

If `data.php`/`atis.php` answer 502 and `cache/` stays empty, the folder is not
writable by PHP - `chmod 755 cache` and retry. If `admin.php` refuses the
password you set, the digest in `inc/admin-credentials.php` is not 64 lowercase
hex characters (check `php -r "echo hash('sha256','x'), PHP_EOL;"` output
again).
