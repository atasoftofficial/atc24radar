# v10 Turn 12 Evidence - main.js split and pilot PNG

Date: 2026-12-21

## Line counts

| File | Lines |
| --- | ---: |
| `src/main.js` (before) | 12,762 |
| `src/main.js` (after) | 12 |
| `src/radarContext.js` | 3 |
| `src/panel.js` | 2,466 |
| `src/badge.js` | 655 |
| `src/telemetry.js` | 1,169 |
| `src/hover.js` | 571 |
| `src/toast.js` | 662 |
| `src/drawer.js` | 231 |
| `src/split.js` | 1,062 |
| `src/radarCore.js` | 2,811 |
| `src/radarBoot.js` | 1,546 |

`src/main.js` is the entry point; feature modules export their own functions, shared
state lives in the module-scoped `ctx` object in `src/radarContext.js` (not on `window`).
The only `window.*` assignments are the pre-existing `window.__atasoft*`,
`window.ATC24RadarBridge`, `window.ATASOFT_*` bridges now located in `src/radarBoot.js`
and `src/toast.js`.

## Module tests added

- `tools/verify-drawer-module.mjs` - 13/13 checks (atcText, fpField, airportNameOf, atcFieldFor, getHighestZIndex, expandCollapse, toggleSettingsPanel)
- `tools/verify-toast-module.mjs` - 8/8 checks (showSoundCard, announceEvent, handoffCardTitle)
- `tools/verify-hover-module.mjs` - 11/11 checks (label clamp/sanitize, chooseLabelAnchor, fixLabelStrokeWidth)
- `tools/verify-split-module.mjs` - 9/9 checks (ground charts, offsets, groundScopeTooWide)

Existing static verify scripts read the combined radar source via `tools/radarSource.mjs`,
which normalizes the `ctx.` prefix back to the original monolithic shape.

## Pilot PNG

- `docs/v10-shots/turn12-pilot.png` - 1440x900 QA capture of the PILOT workspace (PILOT tab, PUBLIC PILOT BOARD - IRFD, DEPARTURES/ARRIVALS).
- Added `view == "pilot"` to the QA capture hook in `desktop/src/app.cpp` (page 18, split ratio 0.34).

## Control tour 2

- `verify-*.mjs`: pass=109, fail=0, timeout=0
- `verify-replay-v10.php`: PASS (replay v10 checks)
- `run-parity-tests.ps1`: 95 checks, 0 failures
- `desktop/build.ps1 -Target all`: exit 0

## Runtime smoke (signed-in local radar)

Playwright smoke against `http://127.0.0.1:8127/index.php`: topbar initialized, radar SVG
present, 16 overlays, 36 aircraft/label nodes, 0 page errors / console errors. Aircraft
hover preview and selection opened the info overlay with 0 errors.
