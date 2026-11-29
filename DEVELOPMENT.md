# Developing ATC24 Radar

This document covers the day-to-day setup for the web app and the native
Windows client in this repository. It is not a deployment runbook: production
hosting, file permissions and the update upload are documented in
[`DEPLOYMENT.md`](./DEPLOYMENT.md).

Current application version: **8.2.0** (`inc/version.php`). The native version
strings live in `desktop/src/common.h` and `desktop/src/common.cpp`; keep all
three in sync before packaging a release.

## 1. What runs where

| Layer | Technology | Entry point |
|---|---|---|
| Public website / radar | PHP 8.2+, HTML, CSS, browser ES modules | `index.php`, `*.php` |
| Live JSON / auth endpoints | PHP, SQLite, cURL / streams | `data.php`, `atis*.php`, `api/`, `api/v24/` |
| Desktop client | C++20, Direct2D, WinHTTP, SQLite-free local state | `desktop/src/main.cpp` |
| Installer | C++20, WinHTTP, shell integration | `desktop/src/installer.cpp` |
| Background updater | C++20, WinHTTP, delta file replacement | `desktop/src/updater.cpp` |
| Verification tools | Node 20+ / PHP CLI | `tools/` |

There is no bundler, framework or JavaScript build step. `index.php` includes
the browser modules directly and uses `filemtime()` cache-busting tokens, so an
edit is visible on the next request. Do not replace those tokens with a fixed
version unless you also change the cache headers.

## 2. Requirements

### Web

- PHP **8.2 or newer** with `pdo_sqlite`, `curl`, `openssl`, `mbstring` and
  `json` (the same extensions the production host uses).
- Write access for the PHP user to `cache/`, `storage/` and `api/cache/`.
- No Composer install is required; the project uses small local helpers.
- Node **20+** only for `tools/*.mjs` verification. It is not a runtime
  dependency of the website.

### Windows desktop

- Windows 10 1809+ or Windows 11, x64.
- PowerShell 5.1+.
- MinGW-w64 g++ with C++20 and `windres`. The tested kit is
  [w64devkit](https://github.com/skeeto/w64devkit); set `W64DEVKIT` if it is
  not at `C:\tools-temp\w64devkit`.
- The vendored `desktop/vendor/discord-rpc-3.4.0/` and
  `desktop/vendor/rapidjson-1.1.0/` trees (MIT), already in this repository.
  The `.zip` copies are not needed by the build and are not committed.
- No Visual Studio, CMake, WebView2 or Node runtime is needed.

## 3. First local run (web)

```bash
git clone https://github.com/atasoftofficial/atc24radar.git
cd atc24radar

cp inc/secrets/credentials.example.php inc/secrets/credentials.php
cp inc/admin-credentials.example.php inc/admin-credentials.php

php -S 127.0.0.1:8000 tools/dev-router.php
```

Open <http://127.0.0.1:8000/>. The router is only a development helper: it
maps the clean URLs from `.htaccess` (`/login`, `/verify`, `/desktop-auth`,
`/flight-planner`, `/status`, ...) and denies `inc/`, `storage/`, `tools/` and
the private API directories exactly as the production host does. The PHP
built-in server does not read `.htaccess`, so always use this router when
checking a route rather than opening `index.php` directly.

The radar is behind the normal Discord session. Public pages render signed
out; `/` redirects to `/login`. A fresh checkout has no Discord credentials,
so sign-in cannot complete until you fill `inc/secrets/credentials.php` with
your own OAuth app. Never disable `inc/auth/page-guard.php` to preview the
radar; use the real OAuth flow with a local callback URL.

The admin panel is locked on purpose until `inc/admin-credentials.php`
contains a SHA-256 digest:

```bash
php -r "echo hash('sha256', 'local-password'), PHP_EOL;"
```

Paste the 64-character digest into `password_hash`. The admin panel accepts
neither an empty file nor a default password.

### Runtime data

`storage/` contains the SQLite database and sessions; `cache/` contains
upstream snapshots and board state. Both are ignored by Git and may be deleted
when the app is stopped. A release upload must never include either directory's
contents, but must keep the directory, its `.htaccess` and its `index.php`
denial stub.

The SQLite store must be writable by the PHP user. On hosts where the WAL
shared-memory file cannot be created, 8.1 falls back to the rollback journal;
if the store is still read-only, `/api/v24/auth.php` answers JSON
`storage_unavailable` (HTTP 503) instead of the host's HTML 503 page. Check the
cPanel error log and the ownership/permissions of `storage/atc24radar.sqlite`
and its directory before treating that as an application bug.

## 4. Build the Windows client

```powershell
cd desktop
$env:W64DEVKIT = 'C:\tools-temp\w64devkit'
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 -Target all
```

Targets:

| Target | Output |
|---|---|
| `app` | `desktop/build/ATC24Radar.exe` |
| `installer` | `desktop/build/ATC24RadarInstaller.exe` |
| `updater` | `desktop/build/ATC24RadarUpdater.exe` |
| `all` | all three (default) |

`build.ps1` compiles the shared `common.cpp` / `ui.cpp` objects, then the
Discord RPC translation units, then links with Direct2D, DirectWrite, WIC,
WinHTTP, bcrypt and the shell libraries. It uses static libgcc/libstdc++ so the
EXE does not need a MinGW runtime DLL next to it.

`app.ico` and `desktop/assets/logo-mark.png` are cut from the original
transparent radar logo. `build.ps1` embeds the full `logo.png` as RCDATA in
every desktop executable, so the app, installer and updater show the exact
brand mark even when no file is installed next to them.

### Visual/theme model

The native palette is runtime state, not a compile-time constant:

- `palette::Theme` in `desktop/src/ui.h`:
  `FullDark`, `Transparent`, `CyanBlack`, `Gold`, `GoldTransparent`.
- `palette::apply(theme)` updates every `palette::*` colour and the default UI
  font. Gold modes use Georgia for UI copy and Segoe Print for the brand.
- `App::setTheme()` clamps the persisted registry value to `0..4`, applies it,
  writes `HKCU\Software\ATASOFT\ATC24Radar\Theme`, and redraws.
- The split state (`Split`) and ratio (`SplitRatio`) are written at the same
  time. `App::saveUiPrefs()` is the only writer; call it after a change, not on
  every mouse-move. A drag saves when the mouse button is released.
- Gold transparent is the default when no value exists. An existing saved
  value is never overwritten on startup.

The website uses the same five modes through `src/radarTheme.js`:

- `DEFAULT_RADAR_MODE = 'gold-transparent'`.
- `RADAR_MODES = ['gold-transparent', 'gold', 'full', 'transparent', 'cyan']`.
- The selected mode is written to `body[data-radar-mode]`; per-surface choices
  are written to `data-surface-map`, `-panel`, `-chat`, `-boards` and
  `-toasts`. `public/style-gold.css` only targets the gold values, so the other
  modes keep the original palette.
- Settings → Suggested calls `applySuggestedSettings()` and applies Gold
  transparent to all five surfaces. Selecting a specific Advanced value keeps
  that value until the user presses Suggested again or changes it. The choice
  is stored under the existing local-storage key; no server profile is
  involved.

When adding a new surface, add it to both the mode list and the surface list in
`radarTheme.js`, then add its gold selector to `style-gold.css`. Do not style
gold surfaces by changing the base `:root` values: that would alter Full dark
and Transparent too.

### Data parity rules

The native client must not invent values the web does not have:

- `Aircraft` carries `altitude`, `airspeed` (`speed`), `groundSpeed` (`gs`),
  `heading`, `wind`, `status`, `filedLevel`, `origin`, `destination`, `route`,
  `isOnGround`, `isTaxiing` and `isEmergencyOccuring`.
- `groundSpeed` is read from the feed's own `gs`; it must not fall back to
  airspeed when the feed reports `0`.
- ATIS reports are sorted case-insensitively by airport, with an entry that has
  no airport last, matching `src/atisBoard.js`.
- The same `data.php`, `atis-list.php`, `controllers.php`, `flightboard.php`
  and replay endpoints are used by both clients. Do not add a desktop-only
  upstream or a second polling interval without updating the shared cache
  contract and `DEVELOPMENT` documentation.
- A field added to the web aircraft panel should be added to the native
  `Aircraft` struct, JSON parser and radar panel in the same change, or
  explicitly documented as web-only.

## 5. Verification

Run the smallest check that covers your change:

```bash
# PHP syntax for every touched file
php -l index.php
php -l src-file.php

# Theme module behaviour (gold modes, defaults, surface persistence)
node tools/verify-radar-theme.mjs

# Route smoke test + release payload
php -S 127.0.0.1:8765 tools/dev-router.php
curl -i http://127.0.0.1:8765/desktop-auth?state=invalid
curl -s 'http://127.0.0.1:8765/api/v24/update.php?version=8.0.1&platform=windows&arch=x64'
```

`tools/verify-radar-theme.mjs` imports `src/radarTheme.js` directly and
asserts the default, the five mode names, all five surface attributes, the
Suggested reset and the storage round trip. It has no browser dependency.

The repository also has feature-specific verifiers (`verify-auth.mjs`,
`verify-centre-joins.mjs`, `verify-traffic-plan.mjs`, `verify-label-geometry.mjs`,
`verify-waf.php`, ...); `verify-auth.mjs` starts its own PHP server and fixture
credentials, so it must run from the repository root and removes its scratch
directory on success;
they are listed in the README. Run only those relevant to the files you
changed, plus the build/type checks for the desktop code.

For the desktop build, a successful link is the compile check. A native UI
change additionally needs a manual launch on Windows before release: the build
does not prove that Direct2D text fits, that the gold palette is legible, or
that the split divider behaves at every window size. Record what you actually
looked at; do not claim a visual check you did not perform.

## 6. Desktop authentication and updates

### Browser hand-off

1. `App::signIn()` asks `client.beginLogin()` for a state, a PKCE verifier and
   an `auth_url`.
2. `openUrl()` in `common.cpp` calls `ShellExecuteEx` on the URL, then tries
   installed Chrome and Edge, then the `rundll32 url.dll,FileProtocolHandler`
   fallback. If every route fails, the one-time URL is copied to the clipboard
   and the waiting screen shows `COPY LINK`.
3. The browser opens `/desktop-auth?state=...`. The page requires the normal
   Discord session, shows the device and asks for explicit approval. It uses
   the same `/verify` gate as the website; no password is sent to the app.
4. The page issues a single-use code and deep-links `atc24radar://auth?...`;
   the app also polls, so a browser that refuses custom protocols still
   completes the sign-in.
5. `api/v24/auth.php` exchanges the code and PKCE verifier for a revocable
   30-day device session. The app never stores a Discord password.

### Update feed

`tools/build-desktop-release.php <version>` writes:

```
storage/desktop/<version>/manifest.json
storage/desktop/<version>/ATC24Radar.exe
storage/desktop/<version>/ATC24RadarUpdater.exe
storage/desktop/<version>/ATC24RadarInstaller.exe
```

The updater reads `/api/v24/update.php`, compares the running version and
downloads only files whose SHA-256 differs. The installer reads
`/api/v24/installer.php?action=bootstrap` for its version, text, palette and
file list. A new release must keep the previous version's directory so a
client that is several versions behind can still complete an update. The
8.0.1 archive is retained for exactly this reason.

Before publishing an update:

1. Confirm `inc/version.php`, `desktop/src/common.h`, `desktop/src/common.cpp`,
   `desktop/src/app.rc` and the manifests all read the same version.
2. Build `all` and package the release.
3. Check `manifest.json` has valid `size` and `sha256` for every file.
4. Check `api/v24/update.php` returns the new version for both `8.0.0` and
   `8.0.1`, and that `/api/v24/installer.php` returns version 8.1.0.
5. Upload the new `storage/desktop/<version>/` directory and the changed web
   files. Never upload `storage/*.sqlite`, logs, `inc/secrets/`, or the local
   build directory.

The binaries are not Authenticode-signed in this repository. A public release
may show a SmartScreen warning until the publisher signs the EXEs with its own
certificate. Do not claim a signed build unless that step was actually done.

## 7. Security rules

- Never commit `inc/secrets/credentials.php`, `inc/secrets/mail.php`,
  `inc/admin-credentials.php`, `storage/*.sqlite`, `api/storage/*`,
  `api/logs/*`, `cache/*.json`, `.env*`, ZIP/EXE artefacts or local build
  directories.
- Credentials belong in the server-only files or environment variables. They
  must not be baked into `main.js`, `index.php`, the desktop executable or a
  release manifest.
- The desktop client stores its session token with Windows DPAPI; it must
  never log the token, the PKCE verifier or a full `auth_url`.
- `api/v24/auth.php` must keep PKCE verification, single-use codes, expiry and
  account scoping. Do not weaken a check to make a local browser test pass.
- `.htaccess` denies dot-directories, logs, archives and private directories.
  Keep the development router's deny list in sync when adding a private path.
- The website's `ATASOFT_VERSION` and the desktop's version are display and
  update signals, not authorization. Authorization always comes from the
  session and the server-side checks.

## 8. Repository hygiene / GitHub copy

The public copy must be source, not a running deployment. Before publishing:

```bash
# From a clean source tree
git status --ignored --short
git check-ignore -v error.log inc/secrets/credentials.php storage/*.sqlite
```

The checked-in `.gitignore` excludes secrets, state, logs, `.pkg-*`, archives,
`desktop/build/` and local screenshots. The vendored desktop libraries are
deliberately un-ignored because `build.ps1` needs them; their MIT license files
are kept beside them. The root `logo.png` is the original transparent brand
asset used by the web pages, email and the desktop resource. `logo.png.png` is
the untouched source copy.

If you add a private file, add it to `.gitignore` in the same commit and verify
with `git check-ignore -v <path>` before pushing. If you add a public template,
make sure its values are placeholders, never real credentials.

## 9. Troubleshooting

| Symptom | Check |
|---|---|
| `build.ps1` says g++ not found | Set `W64DEVKIT` to the folder containing `bin\g++.exe`. |
| Linker cannot find `discord_rpc` sources | `desktop/vendor/discord-rpc-3.4.0/` is missing or was not copied; restore the vendored tree, not only the `.zip`. |
| App opens but refresh/theme does nothing | The app needs the site origin and a valid device session; check the updater/log window and `/api/v24/status.php`. |
| Browser does not open on sign-in | The app tries ShellExecuteEx, Chrome, Edge and the URL protocol; if all fail it copies the link. Paste it into any browser and approve there. |
| Verification link says expired | The device state is single-use and expires after ten minutes (code after three). Start sign-in again from the app; do not reuse an old URL. |
| Gold theme missing on the radar | Confirm `public/style-gold.css` is linked after `public/style.css`, and that `body[data-radar-mode]` is set by `src/radarTheme.js`. A stale browser cache should refresh through the `filemtime` query. |
| PHP endpoints return 500 after a fresh clone | Make `cache/`, `storage/` and `api/cache/` writable; copy the credential templates; check `error.log`. |

## 10. License and credits

The project is GPL-3.0; the IPPH charts are CC BY-SA 4.0. See
[`LICENSE`](./LICENSE) and [`ATTRIBUTION.md`](./ATTRIBUTION.md). The desktop
vendored libraries keep their own MIT license files under
`desktop/vendor/*/LICENSE*`. If you redistribute a build, keep the license,
attribution and the upstream notices with it.
