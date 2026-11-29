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
