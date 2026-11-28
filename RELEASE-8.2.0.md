# ATC24 Radar 8.2.0 — sign-in clarity and update control

Released 28 November 2026.

## Windows sign-in

- The Segoe Print headline that printed over its own subtitle is gone. The card now uses one Georgia display line, a measured gap and a quiet body line, so the logo, heading and help text each have their own band from 1100 x 700 up.
- The waiting state has a progress ring and its own two-line browser instruction. OPEN AGAIN, COPY LINK and CANCEL sit below it instead of colliding with the copy.
- The legal note and the web-radar link sit under a hairline rule with real bottom padding. The faint scope rings behind the card gained a cardinal crosshair, and the card got a softer edge and a wider shadow.

## Settings and updates

- A tenth tab, SETTINGS, keeps the desktop-only choices in English: installed version, current update state, CHECK NOW, DOWNLOAD NOW, INSTALL UPDATE and the background-download switch.
- Download updates in the background is off by default. When it is on, a new build downloads silently into the per-user staging folder; installing still needs INSTALL UPDATE and, on a Program Files install, the normal Windows administrator prompt.
- The updater checks once a minute and never opens a window for an automatic check. A downloaded build produces no banner or top-bar badge; it waits until the controller opens Settings.
- The installer re-hashes every staged file before replacing anything. A same-version rebuild is never offered as an update, because the server's `update_available` comparison is authoritative.

## Kept from 8.1.0

- Gold transparent remains the Suggested theme, with Gold, Full dark, Transparent and Cyan black still selectable. Split view, its divider and the selected theme are remembered per Windows account.
- Browser verification still falls back through Chrome and Edge before COPY LINK is offered. The native aircraft card still reads airspeed, wind and the filed level from the same feed as the web radar.

## Build and verification

```powershell
cd desktop
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 -Target all
```

```bash
php tools/build-desktop-release.php 8.2.0
node tools/verify-updates.mjs
```

The desktop build completed with exit code 0, `verify-updates.mjs` passed 19/19, and the installed binaries were checked against the build output by SHA-256. The live site still needs the normal upload and cache purge before clients receive this release.
