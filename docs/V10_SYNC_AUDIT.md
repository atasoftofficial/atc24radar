# Web <-> C++ sync audit (24 Dec 2026)

Symmetric verification of the web client (JS/PHP) and the Windows client (C++) against the
same data and rules. New gate: `tools/verify-web-cpp-sync.mjs` (40 checks) with the helper
`desktop/tests/fp_rules_cli.cpp` (the C++ header rules compiled and run on the same fixtures
as the JS module). Log: `docs/v10-shots/web-cpp-sync.log`.

## Result: web and C++ are in sync after two small C++ fixes

| Area | What was compared | Result |
|---|---|---|
| FPL record fields | `FLIGHT_BOARD_FIELDS` (web) == `BOARD_FIELDS` (flightboard.php) == C++ `FlightOpsRecord` == C++ GET parser == C++ POST payload (13 fields) | identical |
| FPL limits | `FIELD_LIMITS` web == server; C++ typing caps and board-merge caps 16/64/8/4/4/6/4 | identical |
| FPL sanitiser / typing | all 95 printable ASCII chars x 7 fields: web `sanitizeFpField` vs C++ `atc::fpwin::allowsChar` (compiled CLI) | identical after fix 1. C++ input path: `App::handleChar` in `desktop/src/app_input.cpp` sends every FPL field (`isFpFocus`) through `allowsChar` only; the old per-field squawk/dep/arr checks are removed, behaviour unchanged. A Turn 32 QA typing probe sends `A7B7` to squawk, `I12P3` to DEP and `9IR4FD5` to ARR through `handleChar`; the draft holds `77` / `IP` / `IRFD` (state `64a-fp-typing-probe`) |
| Squawk rules | 144 `editSquawk` fixtures (empty, valid, in use -> auto, invalid, 7700 typed as manual) and 17 seed/generator cases, JS vs compiled C++ | identical |
| PUBLISHED / tombstone | top-level `publish` flag both clients, server stamp `published/publishedBy/publishedAt/fplRev`, both clients read the four fields | identical |
| Landing cleanup | `inc/fpl-sync.php` tombstone + `atasoft_flightboard_prune` (data.php); both windows clear to `FPL CLEARED` when the record disappears | identical |
| Window geometry / position | 330x262, margin 8, insets 54/36, clamp fixtures equal; first open at `panel.x - 330 - 12`, y 132 on both sides | identical |
| Right panel DEP/ARR | web CSS grid `1fr / 28px / 1fr`, gap 8, padding 10, `width:100%` centred, 18 px / 8.5 px; C++ 139 px columns at routeBox.x+11 / +194, 28x28 badge, 18.4 px / 8.6 px | identical |
| Trail colour stops | 9 stops (FL 0,10,20,50,100,160,230,300,500) identical; 0.1 FL quantisation both sides; the real web `trailColorForAltitude` (imported from src/radarCore.js) and the compiled C++ `atc::radar_detail::altitudeTrailColor` (text taken from radar_geo.cpp, built with g++ and run) give the same hex at 15 altitudes FL000..FL600, for NaN (grey `#8a93b8`), at -500 ft and at the 5000/9000 midpoint; segment = midpoint of both altitudes | identical |
| Altitude history | per-segment `trailSegmentColor` (web) / `altitudeTrailColor(mid)` (C++), 1.6 px line, 2.4 px end dot in the last altitude colour, 42 px chart, same empty text. Exercised live in the C++ hidden selftest: PGS12 from the QA feed carries a 13-point trail (300..50000 ft); the panel is scrolled to the chart and the screenshot pixels match 11 of 12 `trailColorForAltitude(mid)` colours in ascending order (x left to right, y climbing, band 25.2 px, span 277 px); the 12th (`#050815`) blends into the panel background (`docs/v10-shots/turn32-altitude-history-pgs12-panel.png`) | identical |
| Airports / scope set | C++ `AIRPORTS` == web `GroundOffsets` (20 codes incl. ITRC, no IBAR) | identical |
| Frequencies | 19 charted AirportInfo airports x CTR/TWR/GND + names, web `AirportInfo.js` vs C++ `AIRPORTS`; full station table `FREQUENCIES_*` for all 20 AirportInfo airports (own TWR, GND, CTR; no DEL/APP); three-role strip order and via-TWR / via-CTR fallback | identical after fix 2 |
| ATIS | same published source (`atis-list.php` -> `cache/atis-list.json`, `/api/atis` reads the same file); card fields in the same order (`verify-atis-parity.mjs` PASS) | identical |

## Mismatches found and fixed

1. **C++ FPL window typing filter differed from the web sanitiser.** `desktop/src/app_input.cpp`
   used the generic text filter for the seven FPL fields, so C++ accepted `/` and `.` in CALLSIGN,
   `/` and `.` in CLIMB/LEVEL, `_` in no field, and `.`/`/` in ROUTE while the web `sanitizeFpField`
   strips them (`callsign [A-Z0-9 _-]`, `route [A-Z0-9 ./_-]`, `climb/level [A-Z0-9]`, `dep/arr [A-Z]`,
   `squawk [0-9]`). The server would strip the extra characters on save, so the value changed under
   the controller. Fix: `atc::fpwin::allowsChar()` in `desktop/src/flightplan_window.h` (one rule per
   field, same sets as the web) and `app_input.cpp` calls it for FPL fields. Proved by the compiled
   CLI on every printable char x 7 fields and the two long fixtures.
2. **IBTH name accent.** C++ `AIRPORTS` showed `Saint Barthelemy`, web shows `Saint Barthélemy`
   (the route sub-label uses this name). Fix: `desktop/src/radar_data.cpp` row updated to the UTF-8
   name; `utf8ToWide()` draws it.

## Notes (not mismatches)

- `IBAR` has frequencies/name in AirportInfo but no chart or scope position on the web; `ITRC`
  (Training Centre) has a chart/position but no AirportInfo record. Both sides match that split.
- The C++ station table `FREQUENCIES_*` also lists neighbouring TWR positions (code != airport);
  the three-role strip and the panel pick the own station, the web has no counterpart for those rows.
- The C++ altitude-history chart uses the same colour function (executed by the sync gate); since
  Turn 32 the on-screen C++ chart is also exercised with the live PGS12 13-point trail in the hidden
  QA selftest (`tools/verify-headless-selftest.mjs`, pixel check against `trailColorForAltitude`).
- QA build window class: `ATC24RadarQaWindow` under `ATC24_QA_BUILD` (`desktop/src/app_internal.h`),
  so the installed app's background updater (which closes `ATC24RadarMainWindow` windows) does not
  interrupt hidden QA runs; release builds keep `ATC24RadarMainWindow`.

## Gates run (all PASS)

- `tools/verify-web-cpp-sync.mjs` 40/40 (new)
- `verify-web-fpl-sync.mjs` (real page + real flightboard.php: FPL edit/PUBLISHED, ARR/DEP table, landing cleanup), `verify-fpl-sync.php`
- `verify-board-columns.mjs`, `verify-flight-plan.mjs`, `verify-fpl-matching.php`, `verify-fpl-refile.php`
- `verify-atis-parity.mjs`, `verify-frequency-panel.mjs`, `verify-desktop-parity.mjs`, `verify-port-parity.mjs`, `verify-radar-theme.mjs`, `verify-aircraft-panel.mjs`
- `run-all-verify.sh`: PASS=134 FAIL=0; hidden selftest separately with the new QA exe: PASS (100),
  `docs/v10-shots/turn32-cpp-selftest.log` (evidence copies: `turn32-browser-log-lines.txt`,
  `turn32-tokenwipe.json`, `turn32-fp-typing-probe.json`, `turn32-altitude-history-pgs12.png`, `turn32-altitude-history-pgs12-panel.png`)
