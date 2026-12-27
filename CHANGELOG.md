# Changelog

## 10.1.1 - 2026-12-27

### v10.1.0 follow-up

- Structure: the nine v10.1.0 tools are per-feature modules on web (`src/v101/*.js`, `src/v101/panel/*.js`, static `public/style-v101.css`) and on Windows (`v101_*.cpp` logic, `v101_pages_*.cpp` UI, `V101State` sub-structs); the existing dark gold design, comments and behaviour stay intact.
- Taxi route drawing uses the real chart geometry (`airport-layouts.json`: taxiway lines, aprons, pavements, labels) on both clients; fields without that geometry show an explicit no-geometry state and no invented grid.
- Training From Replay scores four questions with locked answers and shows the score at the end; the replay cursor seeks to 0 / 0.35 / 0.7 / 1 steps on web and Windows.
- Ground zoom parity: the wheel sign and 0.9 / 1.1 step, the 0.82 / 1.22 button factors, the aspect ratio and the published radar viewBox base view match between web and Windows.
- Flight strips recompute from current live rows on every render, so new traffic appears without a saved drag; the Windows taxi route locks on the first point like web; the Windows training step sample and taxi pad label anchoring match web.
- Visual verification: `tools/verify-v101-visual.mjs` compares the hidden Windows Direct2D ground frame with web headless Chrome at 1440x900 (zoom, label positions, screenshots in `docs/v101-shots/V101_VISUAL_EVIDENCE.md`).

## 10.1.0 - 2026-12-27

### Fixes 01-14 (web + Windows)

- 01 Replay time range: Windows sends the selected session's start and end to the player and API; the global report lists each recording session of a callsign as its own row and the single-flight read picks the session nearest `from` (inc/replay-extras.php, api-replay.php, desktop/src/client.cpp, desktop/src/pages_pane_planner.cpp, src/radarExtras.js).
- 02 Replay card state: SAVE and CLEAR stay disabled until the selected flight and range have loaded; the old points are cleared on a new request and a failed load shows its error on the card.
- 03 Global replay time zone: Windows sends its local UTC offset, the browser sends the IANA zone, and the API normalises empty or missing zones to UTC.
- 04 Emergency priority: C++ fills emergency from the feed, the Live Traffic screen and OPS -> Traffic rank an emergency aircraft first (rank 0, EMERGENCY) and return to normal order when the flag clears.
- 05 Conflict rule: one 90 s window, strict 1000 ft vertical filter, clamped time of closest approach and zero relative speed (parallel same speed) rule across the web advisor, web OPS and Windows OPS.
- 06 Multi-conflict card: both clients pick the earliest, then closest, conflict pair for each aircraft, independent of feed order.
- 07 Closest-approach wording: web traffic cards show the closest-approach time and conflict rows print the CPA time.
- 08 OVER filter: the airport is a reference field only, so a flight between two other fields stays listed under OVER; empty results explain the active filters.
- 09 ETA: Windows prints a real UTC clock with `%ls` (no truncated ETA 0Z/2Z); the web ETA is UTC with the Z suffix.
- 10 Replay sampling: the Windows scope and planner mini-map interpolate replay points by timestamp (`replayPointAt`), matching the web player.
- 11 Narrow desktop panes: global replay presets and LOAD move to a second row, and OPS altitude chips wrap to a new row instead of overlapping.
- 12 OPS -> Traffic scrolling: mouse wheel, clamped scroll range and a draggable scrollbar reach all rows on page 17.
- 13 Web replay north crossing: shortest-angle heading interpolation keeps 359 -> 001 at 000 on the symbol and the HDG label.
- 14 Desktop tooltip: the hover tooltip is measured at the same 11 px size it is drawn with, so it never clips at either end.

### New features (web + Windows)

- What-If Vector: preview conflicts before a heading change, with new and resolved conflicts (src/v101Tools.js, src/v101Panel.js, desktop/src/v101_features.cpp, desktop/src/pages_v101.cpp).
- Smart Declutter: tag detail follows zoom range and traffic density.
- Electronic Flight Strips: DEP / TAXI / ARR bays; drag and drop on the web, click to move in Windows.
- Controller Profiles: saved radar range layout per GND, TWR and CTR slot.
- Replay Events: emergency, conflict, landing and go-around markers on the replay timeline; the API returns session events.
- Taxi Route Drawing: per-aircraft ground route with undo, clear and a share link.
- ATIS Differences: old and new report lines are colour coded when ATIS changes.
- Personal Statistics: controlled aircraft, work time and most used airports.
- Training From Replay: a loaded recording becomes an interactive training scenario.

### Security

- Security scans repeated before release: no hidden keys or tokens in the repository, replay events and edits stay bound to the signed-in user, share links and taxi routes are character-filtered, and no secret, `inc/secrets/`, `.keys/` or `.env` file is committed.

## 10.0.0 - prepared 2026-12-21 (awaiting release approval)

### Clean radar interface

- Web: fold-out top command bar (#top-shell) with a centred logo, live counters for aircraft / online controllers / open maintenance records, and C/T/G + ATIS posture chips with hover details. New additive sheet public/style-v10.css.
- Web: airport search overview (src/airportPanel.js): ICAO and full name, runways with threshold headings, airspace, published ATIS, active departure/arrival runways, frequencies and online controllers. Opens from the search box (code, name or RJTT alias) and the station chip.
- Web: HDG vector tool (src/vectorTool.js) reuses one SVG layer, redraws per animation frame and shows turn direction and time-to-point.

### Secure web <-> Windows tunnel

- New api-tunnel.php (/api/tunnel): authenticated two-way chat channel on the Discord session. Only chat-global and chat-local are accepted (anything else is 400); writes need X-ATASOFT-CSRF and a same-origin request, and go through the same claim check, 280 character limit and rate limit as /api-chat.php.
- Windows client (desktop/src/client.cpp) reads and posts chat over the tunnel on the chat-global / chat-local channels, which map onto the shared chat store the website uses. A desktop chat message lands in the website chat and website messages arrive on the desktop without a reload.

### Operations Console redesign

- New sheet public/style-v10-redesign.css, loaded last on the radar: one slim primary command row plus a TOOLS drawer for the long tail of buttons, monochrome console keys with a single amber accent, compact counters and alert cards.
- Aircraft information panel is docked to the left edge (fixed 372 px, full height below the command bar, scrollable). It no longer drags as a floating card, and selecting an aircraft no longer locks the camera onto it.
- C / T / G + ATIS badge is drawn on the map over the selected field with a hover popover (holders, frequencies, ATIS letter and first line) and opens the airport overview on click. Chip values stay update-in-place and keyed by airport.
- Turkish taxi-clearance labels replaced with English (COPY / COPIED / COPY FAILED).

### Traffic and replay

- Web + Windows: every aircraft gets a unique automatic squawk (never starting with 7 or 1, reserved and controller codes kept) and the data block prints it (src/squawkAssign.js, desktop/src/traffic.cpp).
- Web: landed aircraft keep their trail until the feed removes the aircraft.
- Replay retention is now 24 hours in full; older rows are removed by the existing prune pass (inc/replay-store.php).
- .htaccess: .php page redirects now use the RewriteRule capture, so .php addresses no longer redirect to the home page; /status/index.php keeps /status/; /api-status has an explicit rewrite.
- Version 10.0.0: inc/version.php, package.json, desktop/src/common.h, desktop/src/app.rc, inc/updates.php, CHANGELOG.md. No commit, tag, push or release was made.

## 9.1.5 - 2026-12-16

### Ground split input isolation

- Web: public/ground-view.html now applies every traffic snapshot immediately instead of waiting only for requestAnimationFrame. Drag and wheel update only the interacted pane; chart-label work is coalesced and a watchdog flushes pending layout when animation frames are throttled.
- Windows: App::tick() pushes ground traffic to WebView2 from the timer as well as the paint path, so the right pane keeps receiving live snapshots while the user clicks, drags or wheels. Scope drags force an immediate paint so the left pane does not freeze under a stream of mouse moves.
- Both panes keep their own pan and zoom, and one pane's pointer capture cannot stop the other pane's live traffic or animation.

### Ground view can always close

- Web: CLOSE, Esc, the GROUND button, the side display and any workspace tab close the split and restore the full-screen radar. The iframe close latch resets, so CLOSE stays usable after an ignored message.
- Windows: the one-message close latch resets after every close, so CLOSE/Esc works again after reopening. Escape is handled in the message loop while WebView2 owns focus, and RADAR plus tab changes clear page 22 and the layout drag state.
- Version 9.1.5: version files, Windows resources, update notes, CHANGELOG and release notes; airport-layouts.json and ptfs-charts-manifest.json are version 9.1.5.

## 9.1.4 - 2026-12-16

### Ground split fixed on web and Windows

- Web: public/ground-view.html is now allowed in the same-origin split iframe (X-Frame-Options: SAMEORIGIN and frame-ancestors 'self' for that file only). The pane starts below the host top bar, so the ground toolbar is not hidden under it.
- Windows: the native split may load only the shared ground-view.html document from the radar origin. ATC24Browser still blocks the radar host, and the ground page is no longer cancelled by the address filter.
- If WebView2 is unavailable, still loading, or the ground page fails, the Windows pane draws the Direct2D chart and live traffic instead of an empty dark surface. The WebView2 child is hidden until the page commits.
- Both panes keep live traffic and independent pan/zoom; the 9.1.3 split performance throttles and cached text layouts are unchanged.

### Release

- Version 9.1.4: version files, Windows resources, update notes, CHANGELOG and release notes; airport-layouts.json and ptfs-charts-manifest.json are version 9.1.4.

## 9.1.3 - 2026-12-15

### Split ground radar with live traffic

- GROUND now toggles a split workspace on web and Windows: the live airspace radar stays on the left, the ground radar opens on the right. Both panes are live and keep independent zoom/pan; CLOSE, Esc or GROUND restores the previous full-screen radar.
- The right pane is the shared `public/ground-view.html` page on both platforms. The web host posts the live aircraft snapshot into the iframe; the Windows app posts the same JSON through WebView2. The page never polls `data.php` a second time.
- The ground page draws live aircraft with fixed screen-size symbols and callsign/altitude labels: airborne gold, ground grey. Labels deconflict and symbols counter-scale at every zoom.
- The Windows Direct2D fallback draws the same live traffic when WebView2 is unavailable, using `chart.world` to map world positions onto the published chart.
- Web radar aircraft symbols are one size step larger (`RADAR_GLYPH_SCALE` 1.0, ground 0.65), matching the Windows scope; the existing counter-scale keeps them proportional at close zoom.
- Version 9.1.3: version files, Windows resources, update notes, CHANGELOG and release notes; `airport-layouts.json` and `ptfs-charts-manifest.json` are version 9.1.3.

### Airport frequencies

- Every airport now shows CTR, TWR and GND together in the ground view bar and the frequency strip on web and Windows. A position the field does not publish is an em dash, never a guessed frequency.
- When a field has no GND, the GND row shows the Tower frequency and marks it `(via TWR)`. When Tower is missing too, the GND row shows the Centre frequency and marks it `(via CTR)`. The same fallback is used by handoff cards, phrase templates and the Windows surface handoff, so "contact Ground" always carries a real frequency.
- The web ground view reads the same `frequency` object from `airport-layouts.json`; the Windows app reads `AirportPoint` in `radar.cpp`. A parity test compares both stores with `AirportInfo.js` and confirms that no APP/approach frequency is present anywhere.

## 9.1.2.1 - 2026-12-15

### Web and Windows parity fixes

- Web and Windows keep the same panel and alert behaviour.
- Version 9.1.2.1: version files, Windows resources, update notes, CHANGELOG and release notes.

## 9.1.2 - 2026-12-15

### Solid airport charts and readable labels

- Fixed the delete rule in `tools/build-radar-charts.mjs`: only sea/coast (#d0d0ff), sand (#ecd2a5/#dac8b1), the outer page frame, legend, Layout/Water/Screenshot/Guides layers and magenta hotspot furniture are removed. Airport concrete/aprons/taxiway surfaces (#b3b3b3), runways/buildings, helipad fills and buildings stay on all 31 airports, including the six single-layer plates; the old >70 unit "land" drop is gone.
- Concrete/aprons/taxiway surfaces are solid gray (#b3b3b3); runways and buildings are solid asphalt (#242b35) with a light outline; runway threshold markings stay light; taxiway lines are finer gold (#FFD400, 0.26 stroke).
- Taxiway labels are gold with a dark halo and 12% larger type (crop bounds include the growth, so no label is cut). Runway numbers and all other labels are bold black (#05070d) with a thin light outline (#eef4ff). Unpaved white runways (ISKP) are drawn as concrete, not as a white slab.
- Windows scope `drawGroundCharts` uses the same concrete/asphalt/gold/black-label palette.

### Ground view fixes

- Web ground view: one modal, focus moves to CLOSE before the layout JSON loads, background children are inert, a document capture lock keeps every key/pointer event inside the dialog, Tab is trapped, Esc/CLOSE close it and restore focus, and reopening is guarded against stale async draws.
- The layout overlay no longer draws a second copy of chart labels; it adds only taxiway lines and fixed-size gate/fuel/hangar markers. Chart labels stay bold black/gold in the ground view, readable and not shifted.
- Windows: WebView2 covers the whole ground pane, so the Direct2D toolbar/chart no longer shows behind it (one window, one toolbar). Esc/CLOSE messages are deduplicated and tied to the ground-view page, reopen works after a close, and the standalone CLOSE returns to the app if no history exists.
- Version 9.1.2: `inc/version.php`, `package.json`, chart manifest, Windows resources, update notes and release notes; `tools/verify-radar-charts.mjs` checks the new chart palette, label rules and ground-view lock.

## 9.1.1 - 2026-12-15

### Clean gold radar charts

- All 63 original ptfs-charts plates stay byte-identical. New clean derivatives are written to `public/assets/radar-charts/<ICAO>.svg` for all 31 airports.
- Coastline fills (#d0d0ff), page frames, Layout/Water/Screenshot/Guides layers, magenta #ad005b hotspot furniture, title block and legend are removed; the background is transparent. Taxiway lines and taxiway letters/labels are bright gold (#FFD400); runways, aprons and buildings stay as subtle steel/gold surfaces.
- Each clean chart is cropped to its airport; `RadarChartPlacements.js` carries page-to-world matrices for the 20 scope fields and the layout JSON carries `chart.radar` for all 31 airports.
- The web radar and the Windows scope draw the clean chart again; the chart library and All Airports overview use the clean charts while approach plates stay the originals.

### Ground view and LAYOUT

- The web ground view and the embedded Windows ground view use the clean radar chart as the bottom layer in the chart page coordinates.
- LAYOUT ON/OFF hides only the airport-layouts.json overlay; the chart always stays visible.
- Ground view input, wheel, keyboard, Tab and Esc are isolated; closing restores focus. The Windows ground page closes through the WebView2 message/accelerator bridge and skips the Direct2D fallback while WebView2 is active.
- Fixed the standalone ground view stage so the fitted chart is never covered by the top bar or the bottom legend/note.

### Release

- Version 9.1.1: `inc/version.php`, `package.json`, configuration manifest, Windows app/installer/updater/uninstaller resources, update notes and release notes.
- `.htaccess` explicitly allows `airport-layouts.json` for the web radar, ground view and Windows app.
- New `tools/verify-radar-charts.mjs` checks the 31 clean charts, untouched originals, placements, LAYOUT-only toggle and Windows bridge.

## 9.1.0 - 2026-12-15

### Original chart restore

- All original ptfs-charts plates are back unchanged: 63 SVG files for 31 airports, including IRFD, IPPH, ITKO, ISAU, IGRV and the heliports. The archived IGRV plates come from the upstream history before they were deleted.
- `airport-layouts.json` is now a separate overlay built from the original ground/heliport chart and drawn in the chart page's own SVG coordinates. Nothing is copied over, renamed or edited in the original chart files.
- Chart view = original chart as the bottom layer + layout overlay (taxiway lines, runway numbers, gates, fuel, hangars, aprons) on top. The LAYOUT toggle hides only the overlay; the original chart stays visible.
- The old derived chart files (GROUND.svg, TAXIWAYS.svg, RWY_*.svg) are kept on disk untouched, but `/api/charts`, `approaches.php`, the chart library and the Windows chart page list only the original plates.
- Byte-level integrity is recorded in `public/assets/maps/ptfs-charts-manifest.json` and checked by `tools/verify-original-charts.mjs`.

### ATC Desk

- One page holds every arrival and departure, its runway queue, status and ETA.
- Sector flow counters: in field, expected in, expected out, arrivals, departures, conflicts.
- The selected flight shows route, altitude, speed, heading, distance, ETA and the nearest taxiway when on the ground.
- Alerts put predicted loss of separation and runway spacing warnings above the lists.
- COPY BRIEF writes the whole sector picture to the clipboard.

### Chart library

- `/api/charts` returns the 63 original published charts for 31 airports, cached for 15 minutes.
- The web Approach Selector, the chart library, `/api/charts` and `approaches.php` all return the original files with their published names (`<ICAO> Ground Chart.svg`, `<ICAO> 06 ILS.svg`, ...).
- The web Approach Selector has a search box; the Windows chart page has one too.
- Original ground, approach and heliport plates open in the embedded viewer exactly as published.
- Charts draw at 2x to 4x device pixels, keep fixed screen-width strokes and declutter overlapping labels.

### Ground view and taxiway layout

- The dedicated ground view shows the unchanged original chart first, then the separate layout overlay from `public/assets/maps/airport-layouts.json`; the Windows app reads the same file and shows the same page.
- The LAYOUT: ON/OFF toggle hides or shows only the overlay. With it off the original chart is still visible.
- Overlay geometry uses the original chart page's SVG viewBox, so taxiway lines, runway numbers, gates, fuel and hangars line up on top of the original artwork.
- The nearest taxiway is named for a selected ground aircraft.
- Taxi clearance uses chart taxiway labels on the way to the runway threshold, or says "taxi to runway X" when the chart has no usable label.

### Voice and callsigns

- Callsign speech is deterministic: `TAWJY` becomes Tango Alfa Whiskey Juliett Yankee, `N56T82` becomes November Five Six Tango Eight Two, and airline callsigns keep their known airline reading.
- The speech queue holds at most seven items and drops the oldest lowest-priority item.
- When ten or more aircraft are active, ordinary speech runs at 1.5x and traffic alerts at 1.7x; both values are settings.
- The Windows voice uses the same callsign and queue rules.

### Alerts

- Steep dive warning: more than 3200 ft/min or a dive angle over 12 degrees, repeated no faster than every 20 seconds.
- 250 kt below 3000 ft monitor: repeats every 20 seconds while the violation lasts and clears on climb, slowdown or landing.
- Conflict warning: a 30-second look-ahead CPA alert gives climb/descend advice at 1000 ft separation; pairs outside 30 seconds stay advisory.

### Conflict, flow and runway

- Handoff cards name the sector, sending position, receiving position, frequency and reason.
- Route deviation marks OFF ROUTE after 2 NM from the filed route for 10 seconds and clears when the aircraft rejoins it.
- Wind/runway change selects only published runways, prefers the ATIS active runway within a small headwind margin, announces one message and reorders the queue.
- Density flow holds traffic at 4 pending arrivals/departures and sequences arrivals, then departures, then others; two runways spread the load, and no runway receives a landing and takeoff in the same stage plan.

### Replay and ATIS

- Replay opens on the last 2 minutes of the recording and offers 1x, 8x, 32x and 120x speeds on web and Windows.
- The published ATIS panel shows the airport, information letter, DEP RWY, ARR RWY, WIND, QNH, TRANS LEVEL, editor and verbatim report in the same order on web and Windows.
- "USE" loads the published departure/arrival runways and QNH into the ATIS generator.
- The Windows HTTP client retries reads directly; POST retries only when no bytes were sent, and SSE falls back to a direct connection once.

### Shift, rating and traffic load

- SHIFT REPORT downloads a PNG or PDF with unique traffic, landings, departures, events and duration.
- END SESSION saves the session in local position history with a 0-100 rating and a grade.
- The traffic load heat map groups samples by UTC hour and shows average, peak, busiest and calmest hour.

### Team and training

- Team mode splits TOWER (airborne) and GROUND (surface) work, shares the room across tabs/windows, and hands tasks between roles.
- Training mode has three scenarios with TRN101/TRN201/TRN301 traffic: +10 for a correct action, -5 for a mistake, with reasons and a final score.
- The Windows app mirrors shift report, rating, load, team and training on the same rules.

### Suggested and theme

- Suggested applies itself once: Traffic Advisory on, every channel at 20%.
- The default Transparent theme now uses translucent glass panels with a soft blur.

### Licence

- The chart source, CC BY-SA 4.0 compatibility and required attribution are recorded in `CHART-LICENSE.md`.

## 8.9.0 - 2026-12-13

### Security

- Flight-board writes use the signed-in controller, not a body name.
- Go-arounds require a fresh position at the airport or its covering centre.
- Centre Mode traffic and route text is escaped before display.
- Guest replay traffic is limited to the shared recording.
- Desktop stream frames are capped at 8 MB.

### Performance and overload

- Trail data is kept when the store lock is busy.
- The API detects overload, records one incident and announces recovery.
- Replay records have retention, thinning and per-account limits.

### Web → desktop parity

- The Windows client carries the web traffic list and runway queue.
- Web and desktop traffic rules come from one generated source.

### SEO

- Public pages use canonical URLs and structured data.
- The sitemap is generated from the public page list.
- A public 404 page and one-origin robots rules are in place.

### WAF

- WAF rules live in one editable rule file.
- Go-around writes are POST-only.
- Crawler checks use published address ranges.

### UI and traffic

- Traffic cards, the Centre airspace list and replay controls are refreshed.
- Queue and watchlist feedback is consistent on both scopes.
