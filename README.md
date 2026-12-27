# ATC24 Radar — ATASOFT™

A free, non-commercial radar client for **Roblox Pilot Training Flight Simulator (PTFS) / ATC24**, built by **ATASOFT™**. It puts live traffic, ATC positions, ATIS, flight plans and the controller boards in one browser scope. The native Windows client uses the same account and the same data.

- Live site: <https://atc24radar.atasoft.xyz>
- Source: <https://github.com/atasoftofficial/atc24radar>
- Not affiliated with Roblox, PTFS/ATC24, AWDEV or any airline.

## What it does

The radar reads the public ATC24 feed and shows the traffic on a chart. Controllers can claim a position, work the departures and arrivals boards, plan a flight, read every published ATIS and follow a flight. A Discord account with a Bloxlink-verified Roblox name is required in production.

## Features

### Radar and traffic

- Live aircraft positions from ATC24's main `24data` feed, polled every 3 seconds.
- Real top-view drawings for each aircraft type, with heading rotation and full-flight trails.
- Labels with automatic deconfliction, drag, pin, selected-aircraft ring and a click-through aircraft panel.
- Aircraft panel: altitude, speeds, heading, wind, route, filed level, altitude sparkline and a reference photo.
- Reference photo from the type's Wikipedia article when one is available.
- Ground view, airport charts, approach cones, centrelines, range rings and a measuring/vectoring tool.
- Traffic alerts with audio, browser toasts and Windows notifications.
- Replay: load a recording and read the traffic again.

### ATC operations

- ATC position roster and claims, with sector boundaries and a live queue.
- Queue notifications when a position opens, plus ATCO name and position sync.
- Departures and arrivals boards, including filed flights before they are airborne.
- Shared controller state for callsign, FL, SQK, runway, SID, stand, remark and cleared tick.
- Automatic level check against the live altitude (green within ±200 ft).
- Centre mode with generated routes, arrival briefing and go-around acknowledgement.

### Flight planning (FPL)

- Flight planner: aircraft, origin, destination, route, waypoints, level and speed.
- Real fixes, airways and airports only. The planner never invents a waypoint or a plan.
- Filed-flight lists fill the departure and arrival boards. If the feed is down, the UI says so and leaves the field empty.

### Sky Art

- Sky Art Maker draws a temporary route in the sky from click-placed points and guides one aircraft direct, point to point.
- Live position, distance, ETA and turn guidance update between reports.
- Shareable drawing link and PNG export; no server-side drawing record is stored.

### ATIS

- Every published ATIS in one board, with the full report and the publishing controller.
- ATIS generator with airport, information letter, runways, wind and QNH.
- Follow ATIS keeps the runway and ILS cones in sync with each new report.
- Runway and approach selection stays separate from the manual APP SEL ticks.

### Account and community

- Discord sign-in, Bloxlink Roblox matching and email verification.
- 15-day server session; no password is stored.
- Chat, queue alerts and operator annotations.
- Terms of Service and Privacy Policy in the app and on the site.
- Turkish and English notice about Roblox OAuth, Discord and the Türkiye block.

### Windows app

- Native C++20 Direct2D client for Windows 10/11 x64.
- Same account, same PHP endpoints and the same radar data as the browser.
- Signed installer, background updater and per-user settings.
- Signed installer and background updater, with the same account and data as the web scope.

### Admin and data

- Admin panel for accounts, access and sessions.
- WAF rules, rate limits and a security log.
- No third-party PHP runtime. The browser uses plain ES modules and SVG.
- Desktop update manifests are signed with Ed25519 and verified before a file is read.

## Version

The version is defined in [`inc/version.php`](./inc/version.php); release notes are in [`inc/updates.php`](./inc/updates.php). Use the version in the tree you deploy.

### 10.1.1 - 2026-12-27

- v10.1.0 follow-up: the nine tools are split into per-feature modules on web and Windows; the taxi pad draws the real chart taxiway geometry instead of a grid; training mode scores four locked-answer questions; ground zoom matches between web and Windows.
- Hidden QA selftest covers the V10.1 page and the ground camera (100 checks).

### 10.1.0 - 2026-12-27

- 14 web + Windows consistency fixes: replay session range and card binding, global replay time zone, emergency priority, one shared conflict rule, earliest conflict pair, CPA wording, reference-field OVER filter, UTC ETA with full time text, time-based replay sampling, narrow panel wrapping, OPS -> Traffic scrolling, shortest-angle replay heading and tooltip width.
- 9 new tools on both clients (V10.1 page in Windows, V10.1 button on the web): What-If Vector, Smart Declutter, Electronic Flight Strips, Controller Profiles, Replay Events, Taxi Route Drawing, ATIS Differences, Personal Statistics and Training From Replay.
- Security scans repeated before release; no secret or key file is part of the source tree. Full notes are in [`CHANGELOG.md`](./CHANGELOG.md).

## Stack

- PHP 8.2+, SQLite, `.htaccess` on shared hosting.
- Browser: plain ES modules, SVG and CSS; no page build step.
- Windows: C++20, Win32, Direct2D, w64devkit.
- Data: ATC24 `24data` endpoints and AWDEV's public ATIS/filed-flight endpoints.

## Run locally

```bash
git clone https://github.com/atasoftofficial/atc24radar.git
cd atc24radar
cp inc/secrets/credentials.example.php inc/secrets/credentials.php
cp inc/admin-credentials.example.php inc/admin-credentials.php
php -S 127.0.0.1:8000 tools/dev-router.php
```

Open `http://127.0.0.1:8000/`. The router applies the clean URLs and directory denials that `.htaccess` applies in production. The radar needs a Discord session; for layout work use the local OAuth app and the normal login flow.

Desktop build:

```powershell
cd desktop
$env:W64DEVKIT = 'C:\tools-temp\w64devkit'
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 -Target all
```

## Secrets

Never commit these:

- `inc/admin-credentials.php` — admin password hash.
- `inc/secrets/credentials.php` — Discord and Bloxlink secrets.
- `inc/secrets/mail.php` — SMTP credentials.
- `.keys/` — desktop release signing key.
- `storage/desktop/` and `desktop/build/` — release binaries and manifests.

They are covered by `.gitignore`. The committed `.example.php` files show the shape only. Deployment steps are in [`DEPLOYMENT.md`](./DEPLOYMENT.md); build and release steps are in [`DEVELOPMENT.md`](./DEVELOPMENT.md).

## Credits

- **ATASOFT™** — code, radar, planner, boards, native Windows client, updater, installer and visual design.
- **t-arpin / atc24radar** — the upstream functional base (GPL-3.0), also credited to **Tristan3D3**.
- **AWDEV** — public ATIS and filed-flight endpoints. No AWDEV code is included.
- **RexKramer1 / AircraftShapesSVG** — aircraft drawings (GPL-3.0).
- **Treelon / ptfs-charts** — IPPH chart artwork (CC BY-SA 4.0), modified for this project.
- **IBM Plex** — fonts (SIL OFL 1.1), loaded from Google Fonts.
- **HotDog640 / 24RC (Autumnhd)** — reviewed during research; no code is included.

The full credit list and the CC BY-SA notice are in [`ATTRIBUTION.md`](./ATTRIBUTION.md). The compact feature/source table is in [`FEATURE_MATRIX.md`](./FEATURE_MATRIX.md).

## License

Code: **GNU GPL-3.0**, see [`LICENSE`](./LICENSE). The rebuilt IPPH charts stay **CC BY-SA 4.0**. No ATASOFT-proprietary module is withheld from this repository.
