# Legacy Node backend (not used in this deployment)

This is the original Node/Express backend (`app.js` + its `package.json`).
It's kept here for reference only - the live deployment now uses the plain
PHP endpoints at the repo root (`data.php`, `atis.php`, `approaches.php`)
instead, because the target hosting is shared cPanel hosting, where keeping
a persistent Node process (and proxying a WebSocket upgrade) alive
reliably isn't realistic.

If you ever move to hosting that CAN run a persistent Node process (a VPS,
Render, Railway, etc.) with a real reverse proxy in front of it, this is
still a working alternative - see the git history of `DEPLOYMENT.md` for
the old Node-based deployment instructions. Otherwise you can ignore/delete
this folder entirely.

## Access control

`GET /atis/:icao` requires a signed-in ATC24 session. The middleware
(`session-guard.js`) reads the website session cookie (`atasoft_session` by
default, or `Authorization: Bearer <token>`) and checks it against the
website's own session endpoint, so the Discord OAuth sign-in and its session
rules stay the single source of truth.

| Variable | Default | Purpose |
| --- | --- | --- |
| `ATASOFT_COOKIE_NAME` | `atasoft_session` | Session cookie name set by the website. |
| `ATC24_AUTH_ORIGIN` | `https://atc24radar.atasoft.xyz` | Website origin serving `/api-session.php`. |

A missing, malformed, expired or revoked session gets `401 login_required`.
When the session endpoint cannot be reached the route fails closed with
`503 auth_unavailable`. The other routes (`/data`, `/approaches/:icao`) are
unchanged.
