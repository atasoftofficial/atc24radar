# Feature / Source Matrix

Short version. Every row is in the shipped PHP site and/or the Windows client.

| Area | What ships | Source |
|---|---|---|
| Live traffic | Aircraft positions, heading, altitude and speed from ATC24's main `24data` feed, 3 s poll | atc24radar base; ATASOFT PHP port |
| Aircraft drawings | 63 top-view SVGs covering 101 feed types, nose-up and scaled by wingspan | RexKramer1/AircraftShapesSVG (GPL-3.0); ATASOFT build tool |
| Labels | Data blocks with automatic deconfliction, drag, pin, selected ring and leader lines | atc24radar base + ATASOFT |
| Aircraft panel | Type, route, levels, wind, photo and altitude sparkline | atc24radar base + ATASOFT |
| Trails | Full-flight, altitude-coloured trail that clears on landing | ATASOFT |
| Charts | Ground view, airport charts, approach cones, centrelines, range rings and a measuring tool | atc24radar base + ATASOFT |
| Themes | Transparent, Gold, Gold transparent, Full dark, Cyan; five independent surfaces | ATASOFT |
| Split view | Web and native split workspace with a remembered divider | atc24radar base + ATASOFT |
| ATC positions | Roster, claims, sector boundaries and queue | ATASOFT |
| DEP/ARR boards | Live and filed flights, shared FL/SQK/RWY/SID/stand/RMK, cleared tick, level check | ATASOFT |
| ATIS | All published reports, generator, Follow ATIS, runway/QNH and ILS sync | ATASOFT + AWDEV endpoint |
| Flight planning | Aircraft type, origin/destination, route, waypoints, level, speed and command output | ATASOFT |
| Filed plans | Departure/arrival lists from AWDEV's public feed; no invented plan when the feed is down | AWDEV endpoint + ATASOFT |
| Sky Art Maker | Click-placed temporary route, direct-to-point guidance, turn advice, share link and PNG export | `sky-art-maker.php`, `src/skyArt.js`, `public/style-skyart.css` |
| Centre mode | Generated routes, arrival briefing and go-around acknowledgement | ATASOFT |
| Alerts | Traffic/emergency cards, audio, browser toasts and Windows tray notifications | ATASOFT |
| Chat | Community chat, emergency messages and queue notices | ATASOFT |
| OPS desk | Conflicts and CPA, arrival/departure ETA sequence, one-click shift handover and training scenarios | ATASOFT |
| Public pilot board | Read-only DEP/ARR, ATIS and airport status with QR sharing; no sign-in | ATASOFT |
| Predicted tracks | 1-5 minute dashed projection from current heading and speed; web overlay and Windows Ctrl+P | ATASOFT |
| Replay | Load a recording and replay the traffic | ATASOFT |
| Accounts | Discord sign-in, Bloxlink matching, email verification, 15-day session | ATASOFT |
| Legal | Terms, Privacy, consent revision and Turkish/English Roblox/Discord notice | ATASOFT |
| Admin | Accounts, access and sessions | ATASOFT |
| WAF | Origin rules, rate limits, bans and a security log | ATASOFT |
| Windows | C++20 Direct2D client, signed updater/installer, per-user settings and predicted-track overlay | ATASOFT |
| Updates | Ed25519-signed manifest and SHA-256 per file | ATASOFT |
| Data | ATC24 `24data` and AWDEV public endpoints | Upstream data providers |
| Legacy Node backend | Old Express backend, kept for reference only | atc24radar base (GPL-3.0) |
| Live plan matching | 24data WebSocket matching is not used in the PHP build; the legacy backend keeps it | atc24radar base; unused here |

Files: browser code in `src/`, PHP endpoints in the root and `api/`, styles in `public/`, native client in `desktop/src/`, verification tools in `tools/`.

Licenses: GPL-3.0 for the code and aircraft drawings; CC BY-SA 4.0 for the rebuilt IPPH charts. See [`ATTRIBUTION.md`](./ATTRIBUTION.md) and [`LICENSE`](./LICENSE).
