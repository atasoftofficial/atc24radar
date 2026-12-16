<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - release notes and the one-time /update gate.
 *
 * The current release is keyed by ATASOFT_VERSION (inc/version.php). A signed-in
 * account sees /update until it opens that page; opening the page writes the
 * read receipt, so the "I've read this" button is a convenience, not the thing
 * that unlocks the radar. Publishing a new version changes the key and the
 * redirect starts again for everyone.
 */

require_once __DIR__ . '/version.php';

/**
 * Newest release first. Every string is plain text: update.php escapes it at
 * render time. Keep the notes in English - the page is the public-facing
 * release record, even though the rest of the operator conversation is Turkish.
 *
 * @return array<int, array<string, mixed>>
 */
function atasoft_update_releases(): array
{
    return [
        [
            'version' => '9.1.5',
            'date' => '16 December 2026',
            'title' => 'SPLIT INPUT ISOLATION AND GROUND CLOSE FIXES',
            'summary' => 'v9.1.5 fixes the split ground view input: pan, drag and wheel in one pane no longer freeze live traffic or animation in either pane, both panes keep independent input, and the ground view can always be closed with CLOSE, Esc, GROUND or a tab change on web and Windows.',
            'sections' => [
                ['heading' => 'Split input and live flow', 'items' => [
                    'Web: the ground page applies every traffic snapshot immediately instead of waiting for requestAnimationFrame; drag and wheel update only the interacted pane, and a watchdog flushes pending label layout if animation frames are throttled.',
                    'Windows: the ground traffic push now runs from the timer as well as the paint path, so WebView2 keeps receiving live snapshots while the user clicks, drags or wheels. Scope drags force an immediate paint, preventing the pane being dragged from freezing.',
                    'No pointer capture or split input path stops the other pane; both radars keep live traffic and independent pan/zoom.',
                ]],
                ['heading' => 'Closing the ground view', 'items' => [
                    'Web: CLOSE, Esc, the GROUND button, the side display and any workspace tab close the split, restore the full-screen radar and remove the ground class.',
                    'Windows: CLOSE and Esc reset the one-message latch on every close, so closing works again after reopening. Escape is handled in the message loop even while WebView2 owns focus, and RADAR or a tab change clears page 22 state.',
                    'The native RADAR mode no longer leaves the ground page as the active pane page; reopening SPLIT returns to the normal split workspace.',
                ]],
                ['heading' => 'Release', 'items' => [
                    'Version 9.1.5: inc/version.php, package.json, Windows resources, update notes, CHANGELOG and release notes; airport-layouts.json and ptfs-charts-manifest.json are version 9.1.5.',
                ]],
            ],
        ],
        [
            'version' => '9.1.4',
            'date' => '16 December 2026',
            'title' => 'GROUND SPLIT AND EMERGENCY LATCH FIXES',
            'summary' => 'v9.1.4 fixes the ground split on web and Windows: the right pane now loads the shared ground page instead of staying black, both radars show live traffic and keep their own pan/zoom, and the native app falls back to its Direct2D chart if WebView2 cannot show the page. Emergency mode now stays dismissed after one Esc until a new emergency target appears, and every screen string is English.',
            'sections' => [
                ['heading' => 'Ground split', 'items' => [
                    'Web: the ground page is allowed to load in the same-origin split iframe (X-Frame-Options SAMEORIGIN and frame-ancestors self only for public/ground-view.html); the pane starts below the host top bar, so the ground toolbar is no longer hidden under it.',
                    'Windows: the native split may load only the shared ground-view.html document from the radar origin. ATC24Browser still blocks the radar host, and the ground page is no longer cancelled by the address filter.',
                    'If WebView2 is unavailable, still loading, or the ground page fails, the Windows pane draws the Direct2D chart and live traffic instead of an empty dark surface. The WebView2 child is hidden until the page commits.',
                    'Both panes keep live traffic and independent pan/zoom; the previous split performance throttles and cached text layouts are unchanged.',
                ]],
                ['heading' => 'Emergency mode', 'items' => [
                    'After ESC or CLOSE, the red emergency overlay stays dismissed while the same emergency targets remain. A target that clears is forgotten; only a new callsign/squawk target reopens the overlay.',
                    'Web and Windows use the same dismissed-target rule. DETAILS still reopens the panel manually.',
                    'All emergency mode text is English only; the remaining Turkish pan/zoom hint on the Windows ground fallback is now English.',
                ]],
                ['heading' => 'Release', 'items' => [
                    'Version 9.1.4: inc/version.php, package.json, configuration manifest, Windows app/installer/updater/uninstaller resources, update notes and release notes.',
                    'airport-layouts.json and ptfs-charts-manifest.json are version 9.1.4.',
                ]],
            ],
        ],
        [
            'version' => '9.1.3',
            'date' => '15 December 2026',
            'title' => 'SPLIT GROUND RADAR WITH LIVE TRAFFIC',
            'summary' => 'v9.1.3 opens the ground view as a split screen on web and Windows: the live airspace radar stays on the left, the ground radar opens on the right with the same clean chart, layout overlay and live traffic. Both sides keep their own zoom and pan, the GROUND button toggles the split, and closing it restores the full-screen radar. Aircraft symbols are one size step larger on the web scope, matching the Windows glyph size.',
            'sections' => [
                ['heading' => 'Split ground view', 'items' => [
                    'GROUND now toggles a split workspace instead of a separate page or modal: airspace radar on the left, ground radar on the right. Both panes are live and keep independent zoom/pan.',
                    'The right pane is the shared public/ground-view.html page on web and Windows, so the clean chart, concrete/apron/taxiway/runway/helipad layers, colours and LAYOUT ON/OFF behave the same on both platforms.',
                    'The web host posts the live aircraft snapshot into the pane; the Windows app posts the same JSON through WebView2. The ground page never polls data.php a second time.',
                    'Closing the split (CLOSE, Esc or the GROUND button) restores the previous full-screen radar layout. On narrow screens the ground pane takes the full width.',
                ]],
                ['heading' => 'Live ground traffic', 'items' => [
                    'The ground radar draws live aircraft with fixed screen-size symbols and callsign/altitude labels: airborne targets in gold, ground targets in grey, emergencies in red.',
                    'Labels deconflict on screen and stay readable at every zoom; the symbols counter-scale so a close zoom does not grow them into the map.',
                    'The Windows Direct2D fallback draws the same live traffic when WebView2 is unavailable, using chart.world to map world positions onto the published chart.',
                ]],
                ['heading' => 'Aircraft symbols', 'items' => [
                    'Web radar aircraft symbols are slightly larger (RADAR_GLYPH_SCALE 1.0, ground 0.65), matching the Windows scope size. The existing counter-scale keeps them proportional at close zoom.',
                ]],
                ['heading' => 'Airport frequencies', 'items' => [
                    'Every airport now shows CTR, TWR and GND together in the ground view bar and the emergency strip on web and Windows. A position the field does not publish is an em dash, never a guessed frequency.',
                    'When a field has no GND, the GND row shows the Tower frequency and marks it (via TWR); when Tower is missing too, it shows the Centre frequency and marks it (via CTR). Handoff cards, phrase templates and the Windows surface handoff use the same fallback.',
                ]],
                ['heading' => 'Release', 'items' => [
                    'Version 9.1.3: inc/version.php, package.json, configuration manifest, Windows app/installer/updater/uninstaller resources, update notes and release notes.',
                    'airport-layouts.json and ptfs-charts-manifest.json are version 9.1.3; the layout file keeps chart.world for the live ground traffic mapping.',
                ]],
            ],
        ],
        [
            'version' => '9.1.2.1',
            'date' => '15 December 2026',
            'title' => 'EMERGENCY MODE OVERLAY CAN BE CLOSED',
            'summary' => 'v9.1.2.1 lets the controller close the red emergency mode overlay with the ESC key or the CLOSE (×) button on web and Windows. The radar stays usable, the emergency callsign and squawk stay visible in a small top warning banner with DETAILS, and a new emergency reopens the overlay.',
            'sections' => [
                ['heading' => 'Emergency mode', 'items' => [
                    'The red full-screen overlay now shows a visible ESC key and a prominent KAPAT (×) button. Esc or either button closes the overlay and removes the red wash; the scope is usable immediately.',
                    'A small top warning banner keeps the emergency callsign, squawk code and DETAILS button visible while the emergency lasts. DETAILS reopens the checklist and station frequencies.',
                    'The overlay resets when the emergency clears, and a new emergency callsign or squawk reopens it automatically. Web and Windows use the same behaviour.',
                ]],
                ['heading' => 'Web and Windows', 'items' => [
                    'Web and Windows use the same close, ESC and banner behaviour. The overlay clears when the emergency clears and reopens for a new callsign or squawk.',
                    'DETAY on the top banner reopens the checklist and station frequencies; the scope stays usable while the banner is shown.',
                ]],
                ['heading' => 'Release', 'items' => [
                    'Version 9.1.2.1: inc/version.php, package.json, configuration manifest, Windows app/installer/updater/uninstaller resources, update notes and release notes.',
                ]],
            ],
        ],
        [
            'version' => '9.1.2',
            'date' => '15 December 2026',
            'title' => 'SOLID AIRPORT CHARTS, READABLE LABELS AND GROUND VIEW FIXES',
            'summary' => 'v9.1.2 keeps airport concrete, aprons, taxiway surfaces, runways, helipads and buildings visible on all 31 clean radar charts. Concrete is solid gray, runways and buildings are solid asphalt with a light edge, taxiway lines stay gold, taxiway labels are gold and 12% larger, and runway numbers and all other labels are bold black with a thin light outline. Ground view input lock, single-window layout, Esc and CLOSE work on web and Windows.',
            'sections' => [
                ['heading' => 'Clean chart surfaces', 'items' => [
                    'The delete rule removes only map-external items: sea/coast (#d0d0ff), sand (#ecd2a5/#dac8b1), outer page frame, legend, Layout/Water/Screenshot/Guides layers and magenta hotspot furniture (#ad005b). Airport concrete/aprons/taxiway surfaces (#b3b3b3), runways/buildings, helipad fills and all buildings are never deleted.',
                    'Concrete/aprons/taxiway surfaces are solid gray (#b3b3b3); runways and buildings are solid asphalt (#242b35) with a light outline; runway markings stay light; taxiway lines are gold (#FFD400) at a finer 0.26 stroke.',
                    'Taxiway letters are gold with a dark halo and 12% larger type that stays inside each cropped viewBox. Runway numbers and every other label are bold black (#05070d) with a thin light outline (#eef4ff), readable on concrete and on the dark scope.',
                    'All 31 airports use the same rules, including the six single-layer heliport/ground plates; the 20 scope fields keep their page-to-world placements and labels.',
                ]],
                ['heading' => 'Ground view', 'items' => [
                    'The web ground view is one modal: focus moves to CLOSE before data loads, the page behind is inert, document-level key/pointer capture keeps shortcuts inside the dialog, Tab is trapped, and Esc or CLOSE closes it and restores focus.',
                    'The clean chart already carries every chart label, so the layout overlay adds only taxiway lines and fixed-size gate/fuel/hangar markers; labels are never duplicated or shifted over each other.',
                    'The Windows WebView2 ground page covers the whole pane (one window, one toolbar), matches the new chart label colors, handles Esc and CLOSE through a deduplicated WebView2 bridge, and resets its close state so reopening the same airport works.',
                    'A standalone ground view CLOSE returns to the previous page or the app instead of doing nothing.',
                ]],
                ['heading' => 'Release', 'items' => [
                    'Version 9.1.2: inc/version.php, package.json, configuration manifest, Windows app/installer/updater/uninstaller resources, update notes and release notes.',
                    'airport-layouts.json is version 9.1.2 and keeps chart.radar { file, viewBox } for all 31 airports plus world placements and labels for the 20 scope fields.',
                ]],
            ],
        ],
        [
            'version' => '9.1.1',
            'date' => '15 December 2026',
            'title' => 'CLEAN GOLD RADAR CHARTS AND GROUND VIEW FIXES',
            'summary' => 'v9.1.1 derives clean, transparent, gold radar charts for all 31 airports from the untouched ptfs-charts originals. The web and Windows scopes draw the clean chart again, the ground view uses it as the bottom layer, and LAYOUT ON/OFF hides only the layout overlay so the chart always stays visible. Ground view input, LAYOUT, Esc/CLOSE and focus are fixed on web and Windows, and the Windows WebView2 chart no longer stacks over a Direct2D copy.',
            'sections' => [
                ['heading' => 'Clean gold radar charts', 'items' => [
                    'All 63 original ptfs-charts SVG plates stay byte-identical. Clean derivatives are written to public/assets/radar-charts/<ICAO>.svg for all 31 airports.',
                    'Coastline fills (#d0d0ff), page frames, Layout/Water/Screenshot/Guides layers, magenta #ad005b hotspot furniture, title block and legend text are removed. The background is transparent.',
                    'Taxiway lines and taxiway letters/labels are bright gold (#FFD400); runways, aprons and buildings stay as subtle steel/gold surfaces. Each chart is cropped to the airport only.',
                    'The web radar and the Windows scope draw the clean chart again. The chart library and All Airports overview show the clean charts; approach plates stay the untouched originals.',
                ]],
                ['heading' => 'Ground view and LAYOUT', 'items' => [
                    'The web ground view and the embedded Windows ground view use the clean radar chart as the bottom layer, mapped one-to-one in the chart page coordinates.',
                    'LAYOUT ON/OFF now hides only the airport-layouts.json data overlay; the clean chart always remains visible.',
                    'Wheel, pointer, keyboard shortcuts and Tab stay inside the ground view modal; Esc and CLOSE close it and restore focus to the scope.',
                    'The Windows ground page handles Esc and CLOSE through the WebView2 message/accelerator bridge, and the Direct2D fallback is skipped while WebView2 is active so the two chart layers never stack.',
                ]],
                ['heading' => 'Shared data', 'items' => [
                    'airport-layouts.json is version 9.1.1 and carries chart.radar { file, viewBox } for all 31 airports plus page-to-world placements for the 20 scope fields.',
                    '.htaccess explicitly allows airport-layouts.json for the web radar, ground view and Windows app.',
                ]],
            ],
        ],
        [
            'version' => '9.1.0',
            'date' => '15 December 2026',
            'title' => 'SECTOR DESK, CHART LIBRARY, GROUND VIEW AND CONTROLLER TOOLS',
            'summary' => 'v9.1.0 restores the unchanged original ptfs-charts plates (63 charts for 31 airports) and puts the layout overlay (taxiway lines, runway numbers, gates, fuel, hangars, aprons) on top as a separate layer that can be switched off while the original chart stays visible. It also brings one ATC Desk, the chart library, callsign speech, emergency and conflict alerts, runway flow, replay, ATIS, shift reports, ratings, team mode and training on web and Windows.',
            'sections' => [
                ['heading' => 'ATC Desk', 'items' => [
                    'One panel now holds the whole picture: every arrival and departure with its runway queue, status and ETA, the aircraft inside the sector, and the traffic expected to enter or leave it.',
                    'Counters name the sector flow: IN FIELD, EXPECTED IN, EXPECTED OUT, ARRIVALS, DEPARTURES and CONFLICTS. Each counter is a live number, not a one-time calculation.',
                    'Select any row to read the flight: callsign, type, route, altitude, speed, heading, destination and time to the field.',
                    'Alerts put predicted loss of separation, runway spacing warnings and emergencies above the lists. A quiet sector says so.',
                    'COPY BRIEF writes the whole desk to the clipboard as plain text, so a handover no longer needs a second screen.',
                ]],
                ['heading' => 'Original charts restored', 'items' => [
                    'Every original ptfs-charts plate is back, unchanged: 63 SVG plates for 31 airports, including IRFD, IPPH, ITKO, ISAU, IGRV and the heliports. The archived IGRV plates come from the upstream history before they were deleted.',
                    'No original chart file was edited, renamed or deleted. The old derived files (GROUND.svg, TAXIWAYS.svg, RWY_*.svg) stay on disk untouched for compatibility.',
                    'The chart view is the original chart as the bottom layer plus the airport-layouts.json overlay on top, in the chart page coordinates. The LAYOUT toggle hides only the overlay; the original chart stays visible.',
                    'The web chart library, the Approach Selector, the Windows chart page, approaches.php and /api/charts all return the original files.',
                    'The chart catalogue is cached for 15 minutes and the Windows chart page searches the same original plate list.',
                ]],
                ['heading' => 'Ground view and layout overlay', 'items' => [
                    'airport-layouts.json is built from the original ground/heliport chart layers: taxiway lines, runway numbers, gates/stands, fuel, hangars, aprons, pavements and labels, in the original chart page viewBox.',
                    'The dedicated ground view and the Windows GROUND page show the original chart underneath and the layout overlay above it; the same JSON feeds both applications.',
                    'When a ground aircraft is selected, the ATC Desk names the nearest taxiway by its chart label, so a controller can say "hold short of B" without hunting for the letter.',
                    'Taxi clearance lists chart taxiway labels on the way to the runway threshold. If the chart has no usable label, it says "taxi to runway X" and invents nothing.',
                ]],
                ['heading' => 'Voice and callsigns', 'items' => [
                    'Callsign speech is deterministic: TAWJY is Tango Alfa Whiskey Juliett Yankee, N56T82 is November Five Six Tango Eight Two, and airline callsigns keep their known airline reading.',
                    'The speech queue holds at most 7 items and drops the oldest lowest-priority item: emergency 3, traffic 2, ordinary 1.',
                    'With 10 or more active aircraft, ordinary speech runs at 1.5x and traffic alerts at 1.7x. Both values are settings.',
                    'The Windows voice uses the same callsign and queue rules.',
                ]],
                ['heading' => 'Emergencies and alerts', 'items' => [
                    'Squawk 7700, 7600 and 7500 turn the scope red and show a controller checklist and station frequencies.',
                    'A steep dive warning fires above 3200 ft/min or a dive angle over 12 degrees, repeated no faster than every 20 seconds.',
                    'The 250 kt below 3000 ft monitor repeats every 20 seconds while the violation lasts and clears on climb, slowdown or landing.',
                    'The 30-second conflict horizon gives climb/descend advice at 1000 ft separation; pairs outside 30 seconds stay advisory.',
                ]],
                ['heading' => 'Conflict, flow and runway', 'items' => [
                    'Handoff cards name the sector, sending position, receiving position, frequency and reason.',
                    'Route deviation marks OFF ROUTE after 2 NM from the filed route for 10 seconds and clears when the aircraft rejoins it.',
                    'Wind or runway change selects only published runways, prefers the ATIS active runway within a small headwind margin, sends one message and reorders the queue.',
                    'Density flow holds traffic at 4 pending arrivals or departures and sequences arrivals, then departures, then others. Two runways spread the load, and no runway receives a landing and takeoff in the same stage plan.',
                ]],
                ['heading' => 'Replay and ATIS', 'items' => [
                    'Replay opens on the last 2 minutes of the recording and offers 1x, 8x, 32x and 120x speeds on web and Windows.',
                    'The published ATIS panel shows airport, information letter, DEP RWY, ARR RWY, WIND, QNH, TRANS LEVEL, editor and verbatim report in the same order on web and Windows.',
                    'USE loads the published departure/arrival runways and QNH into the ATIS generator.',
                    'The Windows HTTP client retries reads directly, retries a POST only when no bytes were sent, and falls back to a direct SSE connection once.',
                ]],
                ['heading' => 'Shift, rating and traffic load', 'items' => [
                    'SHIFT REPORT downloads a PNG or PDF with unique traffic, landings, departures, events and duration.',
                    'END SESSION saves the session in local position history with a 0-100 rating and a grade.',
                    'The traffic load heat map groups samples by UTC hour and shows average, peak, busiest and calmest hour.',
                ]],
                ['heading' => 'Team and training', 'items' => [
                    'Team mode splits TOWER airborne and GROUND surface work, shares the room across tabs or windows, and hands tasks between roles.',
                    'Training mode has three scenarios (conflict, sequence, emergency) with TRN101/TRN201/TRN301 traffic: +10 for a correct action, -5 for a mistake, with reasons and a final score.',
                    'The Windows app mirrors shift report, rating, load, team and training on the same rules.',
                ]],
                ['heading' => 'Suggested settings apply themselves', 'items' => [
                    'The complete Suggested preset is applied on first load. Traffic Advisory is on and every notification channel starts at 20%.',
                    'A versioned marker makes this a one-time migration. A controller\'s later changes are never overwritten.',
                    'The Windows app applies the same preset once, and its old theme prompt no longer asks a second time.',
                ]],
                ['heading' => 'Transparent glass console', 'items' => [
                    'Transparent stays the default theme. Panels now use a translucent plate with a soft blur and a fine edge, so maps, charts and traffic stay visible behind the chrome.',
                    'A bright chart under a panel keeps its contrast: the plate darkens over light artwork instead of washing out.',
                    'Gold, Full dark, Cyan and Light keep their own surfaces. Advanced per-surface overrides still win.',
                ]],
                ['heading' => 'Charts, licence and credit', 'items' => [
                    'The chart artwork comes from the Treelon/ptfs-charts project and stays under CC BY-SA 4.0. The project is GPL-3.0, and CC BY-SA 4.0 is one-way compatible with GPL-3.0.',
                    'The attribution now appears in the chart catalogue and in CHART-LICENSE.md: "The PTFS Charts are available at https://github.com/Treelon/ptfs-charts , and are licensed under the CC BY SA 4.0".',
                    'Published chart files are copied unchanged. Alignment corrections live in data, never in the artwork, so the licence notice in each SVG stays intact.',
                ]],
                ['heading' => 'Performance', 'items' => [
                    'The chart catalogue is one cached JSON response instead of a folder scan per panel open.',
                    'The layout overlay is one shared JSON file; the Windows GROUND page reuses the embedded viewer and renders the original chart and overlay together without re-parsing the plate in Direct2D.',
                    'The ATC Desk reads the frame the scope already has; it makes no extra network call.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '9.1.0 is a full package: app, updater, installer and uninstaller are rebuilt together.',
                    'Version 9.1.0.',
                ]],
            ],
        ],
        [
            'version' => '8.9.0',
            'date' => '13 December 2026',
            'title' => 'SECURITY, OVERLOAD CONTROL AND WEB-TO-DESKTOP PARITY',
            'summary' => 'v8.9.0 hardens the shared tools, adds overload protection and brings the web and Windows scopes back into step.',
            'sections' => [
                ['heading' => 'Security', 'items' => [
                    'Flight-board writes now use the signed-in controller, so a body name cannot borrow another controller seat.',
                    'Go-arounds require a fresh controller position at the airport or at its covering centre.',
                    'Centre Mode traffic and route text is escaped before it reaches the page.',
                    'Guest replay traffic stays inside the shared recording.',
                    'Desktop stream frames are capped at 8 MB.',
                ]],
                ['heading' => 'Performance and overload', 'items' => [
                    'Trail data is kept when the store is busy instead of returning an empty set.',
                    'The API detects overload, opens one status incident and announces recovery.',
                    'Replay records have retention, thinning and per-account rate limits.',
                ]],
                ['heading' => 'Web and Windows parity', 'items' => [
                    'The Windows client carries the same traffic list, runway queue and runway data as the web scope.',
                    'One generated traffic rule source keeps both scopes aligned.',
                ]],
                ['heading' => 'SEO', 'items' => [
                    'Canonical URLs, a generated sitemap, a public 404 page and structured data are in place.',
                    'Public page titles, descriptions and robots rules follow one origin.',
                ]],
                ['heading' => 'WAF', 'items' => [
                    'WAF rules live in one editable file.',
                    'Go-around writes are POST-only and crawler checks use published ranges.',
                ]],
                ['heading' => 'UI and traffic', 'items' => [
                    'Traffic cards, the Centre airspace list, replay controls and queue feedback are refreshed.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.9.0 is a full package: app, updater, installer and uninstaller are rebuilt together.',
                    'Version 8.9.0.',
                ]],
            ],
        ],
        [
            'version' => '8.8.0',
            'date' => '13 December 2026',
            'title' => 'RADAR TOOLS: SEQUENCE, WATCHLIST, WEATHER, REPLAY AND GO-AROUNDS',
            'summary' => 'v8.8.0 adds eight Radar Tools to the web scope, the Windows app and the PHP API. The landing sequence names the next five aircraft by ETA, unplanned traffic is separated, a ghost track shows the last 30 seconds, a watchlist gives a panel row and a spoken call, METAR/TAF and the ATIS wind recommend the into-wind runway, a runway change is announced on the panel and by voice, the last two hours replay on a time bar, and go-arounds are counted by runway, type and callsign. The traffic cards are also shorter, callsigns are read correctly, and flight plans match the website. The older 8.8.0 voice, go-around and plan fixes remain in this build.',
            'sections' => [
                ['heading' => 'Eight Radar Tools', 'items' => [
                    'LANDING shows the next five aircraft, who lands first, the runway, distance and ETA. The API owns the ETA order, so the web and Windows cannot disagree.',
                    'UNPLANNED lists every aircraft inside 60 NM with no matching flight plan.',
                    'GHOST 30 S draws a faint last-30-second track for every target, independent of the normal trail setting.',
                    'WATCH takes a callsign or registration (a trailing * matches a prefix). A new match gives a panel row, a toast and a robot-voice WATCHLIST call.',
                    'WEATHER reads METAR and TAF from aviationweather.gov. A fictional field with no station falls back to its published ATIS wind; with neither source the layer stays silent instead of guessing.',
                    'RWY ADVISORY names the into-wind runway from the wind and the runway designator. A change gives a RUNWAY CHANGE banner and voice call.',
                    'REPLAY fetches the last two hours of targets from the flight-track archive and plays them on a time bar.',
                    'GO-AROUNDS counts today by runway, by aircraft type and the top five aircraft. The web and Windows post each detected go-around once.',
                ]],
                ['heading' => 'One API, two scopes', 'items' => [
                    'GET /api/radar-tools returns the same sequence, unplanned list, weather, statistics and replay window to the web panel and the Windows RADAR TOOLS page.',
                    'GET /api/radar-replay returns sampled archive frames for the two-hour time bar. POST /api/goarounds records one validated event; both clients use it.',
                    'METAR needs no API key. No key, password or token is stored in the repository.',
                    'The approach and go-around stage machine is unchanged. The statistics POST is fire-and-forget and cannot block an alert.',
                ]],
                ['heading' => 'Shorter traffic cards', 'items' => [
                    'The card is now: Uplift-4418 1 o\'clock of Lufthansa 414, 2.4 NM, 86 ft. Closing 274 kt, CPA 0.2 NM in 32 s. Suggest: left HDG 204.',
                    'The reverse clock position and the historical minimum separation are gone. They made the card longer without changing the next action.',
                    'The title names the situation: TRAFFIC ALERT - CONVERGING, TRAFFIC - CLOSE or TRAFFIC - PASSING. The no-time-left case starts with No turn time.',
                    'A height answer starts with Vertical, so the controller can see that the system no longer recommends a heading. The same word is spoken.',
                ]],
                ['heading' => 'Go-around on a 300 ft climb', 'items' => [
                    'A go-around now fires when an aircraft on approach, or after touchdown, climbs 300 ft above its lowest altitude. The old rule needed a climb rate above 400 ft/min, so a short climb could be missed. The new rule is a height test, not a rate test.',
                    'After the go-around call, the arrival stages stay quiet while the aircraft remains in the approach corridor. A corrected go-around cannot announce established again and again. Leaving the corridor arms a new approach.',
                ]],
                ['heading' => 'A stable decision, live numbers', 'items' => [
                    'The engine recalculates every poll, but the answer type stays the same while the conflict lasts: height stays height, heading stays heading. Only an urgent pair or an emergency changes it.',
                    'The headings, altitudes and closest-approach numbers in the sentence are recomputed on every poll, so the card follows the pair instead of freezing at the first second.',
                ]],
                ['heading' => 'Callsigns on the radio', 'items' => [
                    'SB-78 is read as Sierra Bravo seven eight, not S B dash seventy-eight.',
                    'N642AT is read as November six four two Alpha Tango, not N six hundred forty-two A T. The web voice and the Windows voice use the same rule.',
                ]],
                ['heading' => 'Flight plans that match', 'items' => [
                    'The public API now matches a plan by callsign, normalized callsign, Roblox player identity, callsign core and flight number - the same matcher the website uses. The old API matched only by exact player name, so a plan shown on the web could be missing in the Windows app.',
                    'When the host receives an empty plan list, the API falls back to the plan list a visitor\'s browser fetched. It also reuses the saved plan store, prefers a newer saved plan, and includes both files in the ETag, so a plan that drops out of the live feed mid-flight stays on the strip.',
                ]],
                ['heading' => 'Voice', 'items' => [
                    'Traffic announcements are read 0.5x faster than the other robot-voice events. ATIS, queue and online cards keep the slower voice.',
                    'Traffic units are spoken as words: HDG 204 is heading two zero four, 1.3 NM is 1.3 nautical miles, 86 ft is 86 feet, 274 kt is 274 knots, and CPA is closest approach.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.8.0 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Version 8.8.0.',
                ]],
            ],
        ],
        [
            'version' => '8.7.8',
            'date' => '13 December 2026',
            'title' => 'A SMARTER TRAFFIC ENGINE: TURN TIME, TRENDS AND THE NO-TIME-LEFT CALL',
            'summary' => 'v8.7.8 rebuilds the traffic engine around the three questions a controller actually asks: is there still time to turn, is the pair really losing height separation, and what do I do when there is no time left at all. The engine now reads the closing speed and the altitude trend, answers a pair in trail with speed, and gives both aircraft one vertical instruction when a turn can no longer work - spoken on the web and on the Windows scope.',
            'sections' => [
                ['heading' => 'Time, not just distance', 'items' => [
                    'A 30 degree turn needs 10 s at standard rate, 6 s to see and start it, and 4 s of margin. The engine measures the closure and gives a turn only while that turn can still open the gap: a 500 kt head-on pair needs 2.8 NM, a 120 kt pair needs 0.7 NM. The flat 1 NM rule is gone.',
                    'The turn sentence reports the closest approach those two turns produce, so the card says whether the advice solves the pair: turn left 30 to HDG 240 -> 1.9 NM.',
                    'On the scope every aircraft symbol is a click target even when a search dims its tag, so the aircraft panel opens with one click. A dimmed tag stays visible, faint, instead of disappearing.',
                    'Every confirmed pair now goes through an option search: hold, climb, descend, turn left, turn right or slow down for both aircraft. Each combination is flown forward a minute and the best and safest one is kept, with the separation it produces on the card - in feet when the height split is what saves the pair, in NM when it is range. A climb into other traffic is never offered, a turn is only offered while there is time to fly it, and an aircraft already in an emergency is never told to manoeuvre.',
                ]],
                ['heading' => 'No time left: both aircraft, out loud', 'items' => [
                    'When both aircraft are fast (180 kt or more), closing at 420 kt or more, and 16 s or less remain, the engine stops offering a turn. Both aircraft get a vertical instruction in capitals - AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT - and the scope reads it out, on the website and in the Windows app.',
                    'The vertical split reads the altitude trend: an aircraft climbing into the other one is told to stop the climb instead of to maintain.',
                    'A climb that would run into third traffic within 3 NM and 1500 ft is reversed, so the advice never puts one pair into another.',
                ]],
                ['heading' => 'Quieter where nothing is wrong', 'items' => [
                    'A pair in trail on the same track is answered with spacing and speed, not a turn: DAL2 2.1 NM ahead - AAL1 reduce 20 kt.',
                    'A pair abeam on parallel tracks is parallel traffic - maintain heading and level. A pair that is already opening inside 0.35 NM is a passing card with no manoeuvre and no tone.',
                    'The Alert tier has a release window (450 ft, 0.5 NM, CPA 0.6 NM), so baro jitter cannot blink it. The advice is recomputed on every poll: the instruction stays the same while the plan does, and the numbers in the sentence (closing speed, closest approach, separation) follow the geometry.',
                ]],
                ['heading' => 'On the card', 'items' => [
                    'Every card carries the trend now: closing speed, closest approach and the time to it. The minimum separation reached during the conflict is recorded with the incident.',
                    'One manoeuvre per aircraft: if a worse pair already told an aircraft to climb, a quieter pair cannot tell it to descend.',
                    'The rule lives in src/trafficAdvice.js and src/trafficEngine.js; the Windows scope mirrors both files.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.8 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Version 8.7.8.',
                ]],
            ],
        ],
        [
            'version' => '8.7.7',
            'date' => '13 December 2026',
            'title' => 'TRAFFIC ADVICE ON THE WEB AND THE WINDOWS SCOPE',
            'summary' => 'v8.7.7 teaches the traffic engine to say what to do about a conflict, not only where it is. Every Traffic Advisory and Traffic Alert now ends with a resolution: a turn for traffic with room, a climb/descend split inside 1 NM. Very close pairs are marked acute and remind faster. The website and the Windows app use the same rule.',
            'sections' => [
                ['heading' => 'Resolution advice', 'items' => [
                    'Outside 1 NM the advice is a turn. Each aircraft turns 30 degrees away from the other, so the two headings open the gap instead of crossing.',
                    'Inside 1 NM a turn cannot open the gap in time, so the pair is split vertically. The higher aircraft climbs 1000 ft and the lower keeps its level; at the same level the first callsign climbs and the other descends 1000 ft.',
                    'The card and the voice readback carry the same advice on both scopes. The wording comes from one rule in src/emergency.js and desktop/src/traffic.cpp.',
                ]],
                ['heading' => 'Very close traffic', 'items' => [
                    'A pair inside 0.2 NM, or a closest approach inside 0.3 NM within 15 s, is marked acute. Its nudge repeats every 5 s instead of 10 s, with a 3 s floor across pairs.',
                    'The two-cycle, 1.2 s confirmation and airborne guards are unchanged. Advice never replaces confirmation.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.7 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Version 8.7.7.',
                ]],
            ],
        ],
        [
            'version' => '8.7.6.1',
            'date' => '13 December 2026',
            'title' => 'TRAFFIC ADVISORIES AND ALERTS ARRIVE ON THE WINDOWS SCOPE',
            'summary' => 'v8.7.6.1 ports the website\'s traffic detection engine to the Windows app. A quiet Traffic Advisory and a confirmed Traffic Alert now appear as sticky cards, with the clock position, distance and altitude difference of the other aircraft, a ring at the pair and the same station/all/off scope as the browser.',
            'sections' => [
                ['heading' => 'Traffic detection', 'items' => [
                    'The engine uses the website\'s two-tier logic: a Traffic Advisory inside 1 NM or a 45 s closest approach below 1 NM, and a Traffic Alert inside 0.35 NM or a 30 s closest approach below 0.45 NM.',
                    'A pair must appear on two polls and an Alert must hold for 1.2 s before it sounds. Ground aircraft need two consecutive airborne frames, so a parked target cannot become a conflict.',
                    'Both aircraft need a real in-flight groundspeed for an Alert; a slow pair near an airport stays an Advisory.',
                ]],
                ['heading' => 'On the scope', 'items' => [
                    'One sticky card per pair, updated live with both callsigns, the clock position from each aircraft and the current distance and altitude difference.',
                    'An amber ring marks an Advisory and a red ring marks an Alert. The X closes the card and silences that pair until it separates.',
                    'Alert Scope follows the existing This station / All stations / Off setting. This station uses the nearest field within 25 NM.',
                ]],
                ['heading' => 'Sound', 'items' => [
                    'The traffic nudge is two short beeps per pair, at most every 10 s and at least 6 s apart. The Traffic advisory row controls the spoken readback.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.6.1 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Version 8.7.6.1.',
                ]],
            ],
        ],
        [
            'version' => '8.7.6',
            'date' => '13 December 2026',
            'title' => 'CLEARER AIRCRAFT, A CLOSER GROUND VIEW AND A LIGHT CHART',
            'summary' => 'v8.7.6 makes the Windows scope easier to read and to click: larger planforms with no see-through holes, upright airline badges, a 30 px click target and a 0.5 NM close view for ground work. Every ILS cone now carries its runway designator, the web radar gains a Light - chart mode, and the API answers with ETag/304 so a one-second poll costs less.',
            'sections' => [
                ['heading' => 'Aircraft on the Windows scope', 'items' => [
                    'The planform is larger and filled with the same nonzero rule as the website, so a self-intersecting outline no longer shows transparent holes.',
                    'The whole symbol is a 30 px click target, not a 14 px dot. Clicking the aircraft or its data block opens the left panel.',
                    'Airline badges respect the JPEG EXIF orientation, so a logo stored sideways is drawn upright.',
                    'Ground targets no longer appear as unlabeled "ghost" planforms at a wide range: the whole target is hidden until the range is close enough for its data block.',
                ]],
                ['heading' => 'Closer ground view', 'items' => [
                    'The scope can zoom to 0.5 NM instead of 1 NM, so a ground controller can fill the screen with the apron and the taxiways.',
                ]],
                ['heading' => 'Approach cones', 'items' => [
                    'Every ILS cone shows its runway designator on the cone itself, and the outer label stays when the centreline is hidden.',
                ]],
                ['heading' => 'Light chart', 'items' => [
                    'Settings -> Radar Mode adds Light - chart: blue water, green land, dark labels and light panels. It is not the default; Transparent - radar black stays the default.',
                ]],
                ['heading' => 'The API', 'items' => [
                    'JSON endpoints send a strong ETag and Last-Modified and answer 304 when nothing changed. The client still polls once per second, but an unchanged poll costs no payload.',
                    'The cache token is built from the source bytes, not the file time, so a rewritten identical cache does not force a new download.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.6 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Existing settings, sign-in, account data and saved preferences stay in place after the update.',
                    'Version 8.7.6.',
                ]],
            ],
        ],
        [
            'version' => '8.7.5.2',
            'date' => '12 December 2026',
            'title' => 'SIGN-IN WORKS ON OLDER ACCOUNT STORES',
            'summary' => 'v8.7.5.2 fixes the Discord callback on installations whose account database was created before v8.4.3. The store now gains every column the login path writes, so "The account could not be saved." no longer stops a sign-in. The OAuth diagnostic also shows every stored step and proves the store accepts a write.',
            'sections' => [
                ['heading' => 'Sign-in on an older store', 'items' => [
                    'The account table, the session table and the OAuth state table are upgraded in place before the first query. Columns added by later releases, such as the avatar decoration, the Discord account date and the verification state, are added when they are missing.',
                    'A store without a unique Discord key gets one. Existing accounts, sessions and read receipts are kept; the upgrade deletes no row.',
                    'The 15-day cleanup also binds its cutoff as an integer. PDO sends every bound value as text, and an expression has no column affinity, so the old query compared an integer with text and treated every account as expired.',
                    'The sign-in path now records which step failed (account save, Roblox check or session create) and the database message on the signed diagnostic page, so a future failure names its cause instead of only "The account could not be saved."',
                ]],
                ['heading' => 'The diagnostic tells the whole story', 'items' => [
                    'The stored trace lists every step for the reference, oldest first. The last step is where the callback stopped.',
                    'The page also shows the account columns and runs a rolled-back write lock, so a read-only store or a missing column is visible at a glance.',
                ]],
                ['heading' => 'The API footer fits a phone', 'items' => [
                    'The /api footer keeps four columns on a desktop, wraps to two below 780 px and to one below 520 px. The version and stamp column no longer pushes the page sideways.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.5.2 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Existing settings, sign-in, account data and saved preferences stay in place after the update.',
                    'Version 8.7.5.2.',
                ]],
            ],
        ],
        [
            'version' => '8.7.5.1',
            'date' => '12 December 2026',
            'title' => 'A SEARCH-READY FRONT PAGE, RADAR-MATCHED API AND A DIRECT ATIS BOARD',
            'summary' => 'v8.7.5.1 is a hotfix. The root address now serves a public front page instead of a redirect to the sign-in form, every public page carries a canonical address, robots rules and structured data, and the sitemap lists all of them. The sign-in page stays indexable and the signed-in radar stays out of the index. The hotfix also carries the radar-matched /api portal, the direct /atis.php board and the Windows live feed work.',
            'sections' => [
                ['heading' => 'The entry pages use the radar skin', 'items' => [
                    'The front page and the sign-in page now use the radar\'s own dark palette: the #060814 sea, the violet and cyan accents, IBM Plex Sans and Mono, and a fixed scope grid with range rings.',
                    'One shared console header carries the radar logo, the LIVE lamp and the public navigation. The light paper sheet stays on the document pages.',
                ]],
                ['heading' => 'Search engines can index the front page', 'items' => [
                    'The root address answered 302 to /login for a visitor without a session, so no search engine ever saw a front page. It now answers 200 with the public landing page: one H1, the live network description, every public link and structured data.',
                    'The signed-in radar keeps its noindex rule and its own canonical address. The radar page and its account data stay out of search results.',
                    'Every public page (front page, sign-in, ATIS, pilot board, guide, docs, API portal, about, download and status) now prints one canonical address, one robots rule, Open Graph and Twitter tags, and a WebPage record.',
                    'robots.txt allows the front page, the ATIS board, the pilot board, the guide, the docs and the API portal. It blocks only the account pages, the JSON endpoints and the private directories.',
                    'sitemap.xml now lists every public page, including the front page, the API documentation and each airport pilot board.',
                    'The sign-in page names ATC24 Radar in its title and its H1, so the brand and the action are in the same result.',
                ]],
                ['heading' => 'The API looks like the radar', 'items' => [
                    'The /api landing page, documentation, registration, application dashboard and playground use the radar palette: the deep #060814 background, glass panels, IBM Plex Sans and Mono, the radar logo and a live state lamp.',
                    'The light public paper stylesheet no longer overrides the API colours. Every API page loads one shared dark skin after the public shell, so the whole portal has one design.',
                    'The landing page opens with a live console readout of aircraft, controllers, ATIS and flight plans, followed by one line per endpoint.',
                    'The documentation now lists the aircraft trail field and the Windows app stream limit.',
                ]],
                ['heading' => 'The ATIS board opens directly', 'items' => [
                    'The ATIS board is public and /atis.php is now served as its real file. It is exempt from the generic .php to clean-URL redirect that could land on the radar.',
                    '/atis maps directly to atis.php in the same request, with no second redirect.',
                    'The generator endpoint atis.php?icao=IRFD keeps its authenticated JSON behaviour. Only the browser page is public.',
                ]],
                ['heading' => 'The Windows live feed', 'items' => [
                    'The app reads the public API first and polls aircraft once per second on its own worker, so a slow board, status or chat call can no longer hold the scope still.',
                    'The Windows app signs API requests with the revocable 15-day session token it already holds. No static key is stored in the executable.',
                    'One SSE stream carries aircraft, controllers, ATIS and flight plans. A dropped stream backs off and reconnects; the one-second poll carries the scope while it is down.',
                    'If the API path is not deployed yet, the app falls back to data.php, controllers.php and atis-list.php. The old site keeps working during an upload.',
                    'The API aircraft payload carries the same server trail the website draws, so a track appears with the first frame.',
                ]],
                ['heading' => 'Replay', 'items' => [
                    'The replay page retries a failed archive read, shows the real error and draws a track preview.',
                    'A loaded recording opens on the radar, plays for the recording duration and offers the web player as a fallback.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.5.1 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Existing settings, sign-in, account data and saved preferences stay in place after the update.',
                    'Version 8.7.5.1.',
                ]],
            ],
        ],
        [
            'version' => '8.7.5',
            'date' => '12 December 2026',
            'title' => 'STABLE DATA BLOCKS, DRAGGABLE TAGS AND EVERY NOTIFICATION READ',
            'summary' => 'v8.7.5 fixes radar data blocks that moved on their own on some aircraft: a tag with an airline logo was re-placed every frame and crept upward until it snapped back. The block now keeps a clear place, moves only when another tag actually covers it, and holds a change for 0.8 seconds. Every tag can be dragged with the mouse and stays where you put it; Settings -> Sizes adds Auto Label Layout and Reset Positions. With the Robotic Voice master on, a scope notification card is now read while its Notifications row is on: surface and approach calls follow their own Notifications row instead of the Voice Alerts switch.',
            'sections' => [
                ['heading' => 'Readable data blocks', 'items' => [
                    'The native placement pass now stores the vertical step and the side of the symbol it gave each tag, not a screen box. That was the cause of the creep: a tag with an airline badge was saved 19 pixels too high and moved again on the next frame.',
                    'A tag that already has a clear place is left there. A new slot is chosen only when another tag covers it, and a tag that changed cannot change again for 800 ms. A tight pair no longer flickers between left, right, up and down.',
                    'Returning a tag to its own line needs 6 pixels of clear air, so a drifting neighbour at a boundary cannot send it home and back every frame.',
                ]],
                ['heading' => 'Move a tag yourself', 'items' => [
                    'Press and drag any data block on the radar. It follows the pointer, stays inside the scope, and keeps its place relative to its own aircraft after release.',
                    'A tag you moved is locked: the automatic layout never moves it, and the other tags are placed around it, exactly like the website\'s userOffset rule.',
                    'Settings -> Sizes adds Auto Label Layout (on by default) and Reset Positions. Turning automatic layout off stops the automatic placement and a hand-placed tag keeps its offset; Reset clears every hand-placed offset.',
                ]],
                ['heading' => 'Every notification is read', 'items' => [
                    'Surface and approach calls (ILS cone, established, last-approach handoff, landed, and the ground, runway and departure handoffs) now use the Runway / surface / handoff row. They no longer depend on Voice Alerts (Emergency & Traffic), which Suggested leaves off.',
                    'Traffic advisories use the Traffic advisory row; a go-around is read when either Traffic advisory or Runway / surface / handoff is on. Emergency, and the new emergency-ended sentence, use the Emergency row. Voice Alerts now enables the emergency and traffic tones; the traffic nudge also follows the Airspace chime.',
                    'The position-released card speaks too, using the Position claim row. With the Robotic Voice master on, a scope notification card is not silent while its Notifications row is on.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.5 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Existing settings, sign-in, account data and saved preferences stay in place after the update.',
                    'Version 8.7.5.',
                ]],
            ],
        ],
        [
            'version' => '8.7.4',
            'date' => '12 December 2026',
            'title' => 'LIVE VALUES FIRST, WEB-MATCHED ALERTS AND WEB CHIMES',
            'summary' => 'v8.7.4 moves the aircraft panel\'s ALT / HDG / SPD / GS / V/S / WIND block directly under the callsign and player header, so it is visible the moment the panel opens. Aircraft tags now carry the website\'s airline logo above the callsign. Airspace exits name the field and published contact frequency, surface and approach handoffs name Tower, Ground or Centre with its frequency, and the Windows app uses the website\'s own chime tones and one locked FAA-style robotic voice.',
            'sections' => [
                ['heading' => 'Aircraft panel and tags', 'items' => [
                    'The live ALT, HDG, SPD, GS, V/S and WIND grid sits immediately below the callsign, airline and player line, before the photo and flight-plan cards. No scrolling is needed to see the values after a click.',
                    'The radar data block reserves 26 x 17 pixels above the callsign for the airline logo, at the same fixed screen size and 2 px gap as the website, and takes part in label deconfliction so it cannot overlap another block.',
                    'Airport names and published VHF frequencies are the same table the website uses, so a frequency printed by the app is the one the chart publishes.',
                ]],
                ['heading' => 'Notifications match the website', 'items' => [
                    'An airspace exit now groups the callsigns by the contact they are leaving for and prints it, for example "contact Perth Control 135.250". The field just left and fields of the same station group are never named as a handoff.',
                    'The holding-point, vacated-runway and departure handoffs name Tower, Ground or Centre with its published frequency, and the approach cards use the website\'s ILS cone, established, last-approach and touchdown wording.',
                    'Entering, exiting and emergency aircraft are still grouped into one card and one readback per polling cycle, so a wave of arrivals does not stack duplicate cards.',
                ]],
                ['heading' => 'Sound', 'items' => [
                    'The PC speaker Beep calls are replaced by the website\'s CHIME_SPECS: the same two- or three-note sequences, frequencies, note lengths, gaps, sine / triangle / square waveforms and envelopes, rendered as 44.1 kHz audio.',
                    'One desktop SAPI voice is selected once and kept for the life of the process. Cloud, Online, Natural and Neural voices and known female voices are excluded, so every announcement keeps the flat FAA-style male delivery.',
                    'The website voice picker now excludes Natural, Online, Neural and Google voices as well, so a notification cannot switch from David to an AI voice between sentences.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.4 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'Existing settings, sign-in and account data stay in place after the update.',
                    'Version 8.7.4.',
                ]],
            ],
        ],
        [
            'version' => '8.7.3.3',
            'date' => '12 December 2026',
            'title' => 'WINDOWS UPDATE CHECK RECOVERY',
            'summary' => 'v8.7.3.3 fixes the Windows update check that could say the update service was unreachable while the website and the app could still see a new version. The updater now retries a failed proxy path over a direct TLS 1.2 connection, retries a transient feed error once and reports the real transport error in desktop.log.',
            'sections' => [
                ['heading' => 'Windows updater', 'items' => [
                    'The check first uses the Windows proxy configuration, then retries the same HTTPS request without a proxy. A broken WPAD or proxy setting no longer stops a valid update check.',
                    'WinHTTP now requests TLS 1.2 or newer. TLS 1.3 is used when the SDK and the Windows build support it.',
                    'A 429 or 5xx response from the update feed gets one short retry. A DNS, socket or proxy error now names the failed WinHTTP stage in desktop.log instead of only showing a generic message.',
                    'File downloads use the same direct fallback on their second attempt. The three-attempt limit and the signed-manifest plus SHA-256 checks are unchanged.',
                ]],
                ['heading' => 'Release', 'items' => [
                    '8.7.3.3 is a full package: the app, updater, installer and uninstaller are rebuilt together.',
                    'The Windows zip can install from its own signed manifest and files. This is the recovery path when the old updater cannot reach the live feed.',
                    'The web version, the desktop package and these notes now use the same 8.7.3.3 number.',
                    'Version 8.7.3.3.',
                ]],
            ],
        ],
        [
            'version' => '8.7.3.2',
            'date' => '12 December 2026',
            'title' => 'PUBLIC PAGES, SIMPLER SIGN-IN AND A RELIABLE WINDOWS UPDATE',
            'summary' => 'v8.7.3.2 makes the public pages public again, replaces the public design with a light editorial layout, simplifies sign-in to one card and moves the API portal onto the same design. The Windows updater now retries an interrupted download three times, and the release rebuilds all four desktop executables under one version.',
            'sections' => [
                ['heading' => 'Windows updates', 'items' => [
                    'The shared download helper now makes three attempts before it reports a transfer failure, with a short pause between attempts. A single dropped connection no longer fails the whole update.',
                    'Every downloaded file is still verified against the signed manifest and its SHA-256 before the updater replaces a single installed file.',
                    '8.7.3.2 is a full package: the app, updater, installer and uninstaller are built together, so a client cannot keep an older updater beside a newer app.',
                    'A completed update rewrites install.json with the new version. Existing settings, sign-in and account data stay in place.',
                ]],
                ['heading' => 'Public pages open directly', 'items' => [
                    '/guide, /docs, /about and the ATIS board no longer redirect a signed-out visitor to /login. The page guard was the cause of the bounce back to the dashboard.',
                    'The radar, account pages and the ATIS ?icao= generator endpoint still require a verified session. Only the readable reference pages are public.',
                    'Every public page has one shared header and footer, so the same links work from any page.',
                ]],
                ['heading' => 'A new public design', 'items' => [
                    'The public site now uses a warm-paper, ink and signal-orange editorial layout instead of the dark radar theme. The docs, guide, ATIS board, sign-in and API portals share it.',
                    'The ATIS board keeps its one-second refresh and verbatim report text; only the surface changed.',
                    '/about credits AWDEV for the published ATIS feed at ws.awdevsoftware.org, alongside the existing ATIS data path and source credits.',
                ]],
                ['heading' => 'Simpler sign-in and API portal', 'items' => [
                    'Sign-in is now one card: one Discord button, three short steps and one collapsible note about the Roblox link. The diagnostic reference and every existing error message are still available.',
                    'The API landing and /api/docs use the public shell and the new palette. Endpoint behaviour, registration and rate limits are unchanged.',
                    'Version 8.7.3.2.',
                ]],
            ],
        ],
        [
            'version' => '8.7.3.1',
            'date' => '10 December 2026',
            'title' => 'DESKTOP TUTORIALS AND FASTER UX',
            'summary' => 'v8.7.3.1 turns the desktop guide into six step-by-step tutorials and makes the Windows client easier to start and use: a first-run card, Ctrl+K search, a keyboard card, last-page restore, colour-safe traffic symbols, compact tables and a quick mute. The Windows client now offers the Suggested theme instead of replacing settings silently. The local airline-logo library is visible in the Windows aircraft panel.',
            'sections' => [
                ['heading' => 'Suggested without a click', 'items' => [
                    'On the website, the reference setup still applies once as Settings -> SUGGESTED: radar aids, sizes, Centre Mode, alerts, notification volumes, position, and the Transparent radar mode.',
                    'The Windows client no longer replaces settings silently. It offers the Transparent theme once and keeps every current value until the controller chooses. The desktop SUGGESTED button remains for a manual reapply.',
                    'On the website, this is a one-time migration: custom values are replaced once. Change any setting afterwards and it is saved normally; the next launch will not overwrite it.',
                    'The website records the automatic pass per version; a fresh install and an existing install both receive it once.',
                ]],
                ['heading' => 'Desktop experience', 'items' => [
                    'A first-run card points a new controller to the first three steps. TUTORIALS shows a completion count in the navigation.',
                    'Ctrl+K opens a command search for pages, airports and actions; ? opens a keyboard card. The last page and scroll position return on the next launch.',
                    'Traffic tags can add a shape for departure, arrival, VFR and emergency. Compact tables fit more rows, and a top-bar mute turns voice alerts off.',
                    'An update no longer changes the theme. It offers the Transparent theme once; Keep leaves every current value in place.',
                ]],
                ['heading' => 'Desktop tutorials', 'items' => [
                    'The Windows GUIDE tab is now TUTORIALS: six lessons - sign in, the scope, traffic tags, the split workspace, ATIS and boards, and updates - with three steps each.',
                    'Each step has a short explanation and a tip. PREV, NEXT, FINISH and DONE move through a lesson; a finished lesson gets a check mark and the six-bit progress mask is saved for that Windows account. RESET clears it.',
                    'The first lesson explains the browser sign-in and the one-time code, so a new controller can start without leaving the app. FULL WEB GUIDE still opens the long reference manual.',
                ]],
                ['heading' => 'Airline logos', 'items' => [
                    'All 47 website airline logos are stored as local PNG files under public/assets/airline-logos. tools/sync-airline-logos.php downloads any missing file from its original Imgur source and rewrites the JSON map to the local URL.',
                    'The Windows aircraft panel now converts the feed carrier name (AirFrans, Speedbird, Turkey) to its ICAO code (AFR, BAW, THY) before looking up the embedded logo. The 47 logos ship inside the executable; the site copy is still checked in the background for an updated image.',
                    'tools/verify-airline-logos.mjs checks the PNG files, JSON map, the 47 C++ URL entries, and decodes all 47 embedded blobs to compare them byte-for-byte with the local PNGs.',
                ]],
                ['heading' => 'Theme and wording', 'items' => [
                    'The suggested theme is Transparent on both surfaces. The old Gold transparent wording in the desktop appearance panel is corrected.',
                    'Version 8.7.3.1.',
                ]],
            ],
        ],
        [
            'version' => '8.7.3',
            'date' => '10 December 2026',
            'title' => 'OPS DESK, PILOT BOARD AND PREDICTED TRACKS',
            'summary' => 'v8.7.3 adds a working OPS desk for conflicts, arrival sequence, shift handover and training, a public pilot board that needs no sign-in, and 1-5 minute predicted tracks on the scope. The pure operations logic is shared by the web panel, the verification tools and the Windows client predicted-track overlay.',
            'sections' => [
                ['heading' => 'OPS desk', 'items' => [
                    'CONFLICTS checks every pair of aircraft for a predicted loss of separation: 3 NM and 1000 ft inside a two-minute horizon, with current distance, closest approach and time to the event.',
                    'SEQUENCE lists arrivals and departures for the selected airport by direct ETA, then distance, altitude and phase, so the order to build is visible without reading every label.',
                    'HANDOVER builds a one-click shift brief from the live traffic, queue, ATIS, alerts and cleared levels. COPY BRIEF puts the same text on the clipboard for the next controller.',
                    'TRAINING runs three synthetic scenarios - converging conflict, arrival sequence and mixed handover - through the same code without changing the live scope.',
                ]],
                ['heading' => 'Public pilot board', 'items' => [
                    'The new /pilot page is read-only and needs no sign-in. It shows departures, arrivals, ATIS and airport status from the same public feeds the radar already uses.',
                    'A QR code and a copy-link button share the current airport board. The page exposes no account data and cannot send a command back into the radar.',
                    'PILOT in the top menu opens the board; the page renders on phones as well as on the scope.',
                ]],
                ['heading' => 'Predicted tracks', 'items' => [
                    'The scope can draw a dashed 1, 2, 3 or 5 minute projection from each airborne aircraft current heading and ground speed. The layer follows pan and zoom and is off until it is enabled in OPS.',
                    'The projection is an estimate, not a route: it does not know about turns, restrictions or weather, and it is labelled as a projected track.',
                    'The Windows client gains the same toggle and Ctrl+P shortcut, saved with the existing per-user settings.',
                ]],
                ['heading' => 'Platform and configuration', 'items' => [
                    'The OPS arithmetic lives in a pure src/opsCore.js module with its own 58-check verifier, so the panel, tools and native client can share the same rules.',
                    'Discord maintenance and update webhooks now come from a gitignored server file or environment variables; no webhook URL ships in the tracked source. Rotate any URL that was ever committed.',
                    'The public pilot feed strips account identifiers before rendering and rejects malformed airport codes at the endpoint.',
                ]],
            ],
        ],
        [
            'version' => '8.7.2',
            'date' => '10 December 2026',
            'title' => 'RADAR BLACK AND CLEARER UPDATES',
            'summary' => 'v8.7.2 makes Transparent the default and rebuilds it as a full-black phosphor radar on the website and in the Windows app. The aircraft panel now falls back to the aircraft family when the exact type has no reference photo, the planner chooses the aircraft from the known ICAO list, and the Windows installer and updater show the Terms/Privacy gate and real download progress. It also fixes the redirect that sent clean page URLs back to the dashboard after sign-in, verification or the release-notes gate.',
            'sections' => [
                ['heading' => 'Transparent is the radar-black default', 'items' => [
                    'A fresh browser and a fresh Windows install now start in Transparent: a true black sea, a dark green landmass, a lit coastline and phosphor range rings. The panels stay glass, so the scope remains visible behind them.',
                    'The website keeps the centre reticle and the ring texture in CSS only; the chart itself stays static, with no animated sweep.',
                    'An existing saved theme is never overwritten. Settings -> Suggested still applies one mode to all five surfaces, and that mode is now Transparent.',
                ]],
                ['heading' => 'Aircraft panel and planner', 'items' => [
                    'A type with no exact Wikipedia article now uses its own family: A329 resolves through the A32x family, B738 through B73x, B789 through B78x. A family never crosses into another type, so A32x can never show an A350.',
                    'When no exact or family photo exists, the panel draws a local top-view silhouette with the type code instead of leaving the block empty. An admin airline image and a manual override still win.',
                    'The planner aircraft field is a select built from the project AcftTypeMap. A saved plan value that is not in the list keeps its own option, so no existing plan is rewritten or lost.',
                ]],
                ['heading' => 'Windows app and updates', 'items' => [
                    'Zoom easing is faster (0.32 instead of 0.22 per frame), so a wheel step lands in about half the time while the chart still stays under the pointer.',
                    'When the app opens the updater to install a downloaded build, the updater window is visible and shows the same percent bar and stage text as the installer. A background check stays quiet.',
                    'The installer now shows a Terms of Service and Privacy Policy acceptance box with direct links. INSTALL is refused until the box is ticked.',
                ]],
                ['heading' => 'Access, redirects and the Roblox notice', 'items' => [
                    'A page URL that still ends in .php is redirected once to its clean URL, so /atis.php opens /atis instead of passing through a stale link.',
                    'The requested destination now survives sign-in, Bloxlink verification, email verification, the consent gate and the release-notes page. A controller who asked for /atis lands on /atis, not on the dashboard.',
                    'The Terms of Service and Privacy Policy now carry the Turkish and English notice: Roblox OAuth is temporarily replaced by Discord linking because Roblox is blocked nationwide in Türkiye while the servers can reach Discord. Roblox OAuth returns when the block is lifted.',
                    'The consent revision is 2026-12-10, so every account confirms the updated documents once. The version is 8.7.2.',
                ]],
            ],
        ],
        [
            'version' => '8.7.1',
            'date' => '6 December 2026',
            'title' => 'BROWSER NETWORK RECOVERY',
            'summary' => 'v8.7.1 hardens ATC24Browser: a refused connection now rebuilds the embedded WebView2 environment and retries the address, so a stale proxy or DNS answer no longer leaves YouTube on ERR_CONNECTION_REFUSED.',
            'sections' => [
                ['heading' => 'ATC24Browser recovery', 'items' => [
                    'A page that fails with a connection error is retried once after the Chromium environment is rebuilt; the radar, settings and sign-in are untouched.',
                    'The toolbar R button runs the same full reset after a failed load instead of reloading the broken network state.',
                    'Navigation failures are recorded in the local browser.log for diagnosis, and YouTube opens without a Google account as before.',
                ]],
                ['heading' => 'Queue and ATC alerts', 'items' => [
                    'Queue moves and ATC claims keep raising Windows notifications while ATC24 is in the background or minimised.',
                ]],
            ],
        ],
        [
            'version' => '8.7.0',
            'date' => '6 December 2026',
            'title' => 'ATC24BROWSER AND QUEUE ALERTS',
            'summary' => 'v8.7.0 adds ATC24Browser, a Chromium pane in the split workspace for YouTube and the open web with the radar origin blocked, and raises queue moves and ATC position claims as Windows tray notifications and taskbar flashes as well as the existing toast and voice.',
            'sections' => [
                ['heading' => 'ATC24Browser', 'items' => [
                    'Open BROWSER in the split workspace to watch YouTube, YouTube Music or the open web without linking a Google account.',
                    'atc24radar.atasoft.xyz and every subdomain are blocked in the address bar, redirects, popups and the embedded navigation event, so the radar cannot be opened in the browser pane.',
                    'The start page carries YouTube search and quick links; the address bar accepts a URL, a bare domain or a search phrase.',
                    'The Microsoft Edge WebView2 Runtime is optional: if it is missing, the BROWSER page explains how to install it and the radar keeps working.',
                ]],
                ['heading' => 'Queue and ATC alerts', 'items' => [
                    'A queue rank that moves up, including 5th to 4th or 4th to 3rd, raises a QUEUE MOVED UP toast, a tray balloon and a taskbar flash.',
                    'Claiming an ATC position raises the same desktop notification alongside the existing voice and in-app alert.',
                    'The tray balloon remains visible while the split pane is showing YouTube, where a Direct2D card would sit under the Chromium child window.',
                ]],
            ],
        ],
        [
            'version' => '8.4.3',
            'date' => '29 November 2026',
            'title' => 'WEB PARITY: ILS, SHAPES, VOICE, CHAT',
            'summary' => 'v8.4.3 brings the desktop scope closer to the website: every arrival runway from ATIS gets its ILS cone, every aircraft model resolves to its own shape, entry/exit rings appear on the scope, the Windows readback is the same David voice for every sentence, chat accepts the desktop token, and the ATC list uses the website field cards with queue information.',
            'sections' => [
                ['heading' => 'Approach and scope', 'items' => [
                    'Follow ATIS now applies every runway in the ARR section, not only the first one; a manual Approach Selector tick still wins.',
                    'The model-to-shape lookup compares case-insensitively, so Boeing, Airbus, Embraer, helicopter and GA types no longer collapse onto the 737 symbol.',
                    'Aircraft positions glide over 900 ms while the nose eases through the turn; the data block and panel keep printing the instantaneous feed heading.',
                    'IN, OUT and EM rings stay for five seconds around the aircraft that crossed the selected airspace, matching the website marks and colours.',
                    'A single empty scope click no longer closes the aircraft panel; two clicks close it (with no panel open the old double-click zoom reset remains).',
                ]],
                ['heading' => 'Voice and connectivity', 'items' => [
                    'One persistent SAPI voice queue replaces the per-sentence PowerShell process: Microsoft David, rate -1, sequential sentences and per-event volume.',
                    'Chat GET and POST send the paired desktop session as a Bearer token as well as the cookie; an expired cookie no longer produces a permanent 401, and the drawer shows the real HTTP/session state.',
                    'Discord RPC shutdown clears its global connection before destroying it, so Reconnect and the 15 s retry work after Discord restarts or another RPC app was open first.',
                    'Aircraft polling stays on a one-second cadence with a short request timeout, so a stalled feed cannot freeze positions for twelve seconds.',
                ]],
                ['heading' => 'Website and logos', 'items' => [
                    'Online ATCs is grouped by field and drawn as the website card grid: airport code, position pill, holder, waiting count and next handle.',
                    'Notification cards sit top-right under the command strip and move to the free corner while the aircraft, settings or chat panel covers that space.',
                    'The logo store downloads any missing Imgur logo to public/assets/airline-logos/<ICAO>.png, validates the PNG, and rewrites airline-logos.json to the local URL on first web request.',
                ]],
            ],
        ],

        [
            'version' => '8.4.2',
            'date' => '29 November 2026',
            'title' => 'AIRSPACE ALIGNED, VOICE RESTORED',
            'summary' => 'v8.4.2 keeps the selected airspace on the field after rotated chart labels, turns an entry or exit wave into one website-style card, and restores the robotic readback for airspace, claim, queue, online and ATIS events.',
            'sections' => [
                ['heading' => 'Airspace', 'items' => [
                    'The selected sector no longer jumps to raw chart coordinates after a rotated label: every world layer keeps the map transform.',
                    'Entry and exit alerts are batched once per poll, with the website title/detail wording and the 4-callsign +N more summary.',
                    'The sector is still rebuilt when the field or Airspace Range Cap changes, without rebuilding the same geometry every tick.',
                ]],
                ['heading' => 'Voice and notifications', 'items' => [
                    'Airspace, claim, queue and online calls no longer depend on Voice Alerts; that switch now only mutes emergency and traffic speech.',
                    'The Windows voice selects Microsoft David Desktop, slows to the website readback rate, and gives every utterance its own text file so two alerts cannot overwrite each other.',
                    'ATC ONLINE cards and speech use the website label and detail, and stay scoped to the field open on the scope.',
                    'ATIS cards use the website information-letter wording and name the previous letter.',
                ]],
            ],
        ],

        [
            'version' => '8.4.1',
            'date' => '29 November 2026',
            'title' => 'AIRSPACE RESTORED, LOGOS EMBEDDED',
            'summary' => 'v8.4.1 restores the selected sector fill and the airspace entry/exit alerts, which were never reaching the live notification pass, and embeds all 47 airline logos so the aircraft box never waits for the website upload or Imgur.',
            'sections' => [
                ['heading' => 'Airspace', 'items' => [
                    'Selecting a field draws and shades its published sector immediately, even with no aircraft on the feed.',
                    'The sector is rebuilt when the field or Airspace Range Cap changes, and reseeded so switching stations cannot fire a burst of false entry/exit cards.',
                    'Airspace entry and exit now run once per successful aircraft snapshot: toast card, entry/exit chime and the optional voice readback all fire.',
                    'The same pass now also delivers the other live cards (ATIS, traffic, online ATC, queue and emergencies) that depended on it.',
                ]],
                ['heading' => 'Logos', 'items' => [
                    'All 47 published PNGs are embedded in the executable and extracted to the local media cache on first use.',
                    'The website copy is still preferred when it is available; the embedded copy is the offline and pre-upload fallback, so Imgur 403 responses and a missing server upload no longer leave the aircraft box blank.',
                ]],
            ],
        ],

        [
            'version' => '8.4.0',
            'date' => '29 November 2026',
            'title' => 'GROUND CHARTS, CLEANER ROUTES, SERVER LOGOS',
            'summary' => 'v8.4.0 puts every field\'s ground chart on the scope, limits route previews to the selected aircraft, makes heading instantaneous and serves airline logos from the site instead of Imgur.',
            'sections' => [
                ['heading' => 'Ground charts', 'items' => [
                    'All 20 published GROUND.svg charts are baked into the native scope as world-space geometry: runways, taxiways, ramps, aprons and buildings.',
                    'Charts are cached as Direct2D paths, so panning and zooming do not reparse or rasterise artwork.',
                    'The chart sits under airspace, fixes and traffic, and follows the published ChartOffsets correction.',
                    'Settings -> Graphics -> Ground Charts turns the layer off without touching the rest of the map.',
                ]],
                ['heading' => 'Routes and waypoints', 'items' => [
                    'Settings -> Alerts & Audio -> Only Selected Aircraft Route limits filed-route previews to the tagged aircraft; turn it off to see every route.',
                    'Suggested waypoint symbols and labels are smaller (72% symbols, 96 label size), so a filed route no longer covers the scope.',
                ]],
                ['heading' => 'Instant heading', 'items' => [
                    'Aircraft heading now snaps to the feed value; only the position keeps the 900 ms glide, so the nose and speed vector never lag the tag.',
                ]],
                ['heading' => 'Server logos', 'items' => [
                    'All 47 airline logos are hosted under public/assets/airline-logos/ and served by /api/logos.php and airline-logos.json.',
                    'The native panel reads the server copy, so Imgur 403 responses no longer leave the aircraft box without a logo.',
                ]],
            ],
        ],

        [
            'version' => '8.3.0',
            'date' => '29 November 2026',
            'title' => 'SCOPE FEEL AND WEB PARITY',
            'summary' => 'v8.3.0 makes the scope feel alive: eased pointer-anchored zoom, drag inertia, hover feedback, a selected-aircraft pulse, animated panels, smooth wheel scrolling, keyboard navigation and altitude-coloured trails.',
            'sections' => [
                ['heading' => 'Feel', 'items' => [
                    'Wheel zoom eases to its target and keeps the world point under the pointer pinned.',
                    'High-resolution trackpad deltas accumulate instead of being rounded away.',
                    'Pan drags coast briefly with decaying inertia; a click never flings the chart.',
                    'Hovering an aircraft draws a cyan ring and lifts its label and leader line.',
                    'Hover is limited to the scope, so the panel and chat do not leave a stuck highlight.',
                    'The selected aircraft keeps a restrained pulse while its panel is open.',
                    'The aircraft panel slides in and scrolls with easing; Settings does the same.',
                    'Buttons show a pressed state, not just a hover colour.',
                    'Plus/minus, arrow keys, Home and double-click give keyboard and mouse view control.',
                    'Ended trails fade for one minute instead of disappearing between polls.',
                ]],
                ['heading' => 'Web parity', 'items' => [
                    'Trail segments use the website altitudeToColor amber-cyan-purple ramp.',
                    'Ground trail segments are the grey 3/2.5 px dash from main.js.',
                    'Trails are one screen pixel wide; the selected trail is 1.6 px.',
                    'Every data-block line uses the CSS 600 weight, not only the callsign.',
                    'Leader lines use the CSS 0.6 stroke opacity, lifted on hover.',
                ]],
            ],
        ],

        [
            'version' => '8.2.0.9',
            'date' => '29 November 2026',
            'title' => 'TITLE-BAR GEAR OPENS APP SETTINGS',
            'summary' => 'v8.2.0.9 routes the top-right gear to the docked app settings instead of the legacy APP SETTINGS page, and stops the title-bar drag region from swallowing the click.',
            'sections' => [['heading' => 'Fix', 'items' => ['The title-bar gear and the bottom-right SETTINGS pill both toggle the docked settings overlay.', 'F9 remains a keyboard shortcut.']]],
        ],

        [
            'version' => '8.2.0.8',
            'date' => '29 November 2026',
            'title' => 'SETTINGS DOUBLE-TOGGLE AND PANEL CSS',
            'summary' => 'v8.2.0.8 stops the settings gear from opening and immediately closing, adds F9, and matches the website info overlay: 280 px, 5 px padding, 5 px radius.',
            'sections' => [['heading' => 'Fixes', 'items' => ['The gear opens on mouse-down and its mouse-up action is suppressed, so settings stay open.', 'F9 toggles settings.', 'Info panel padding and radius follow public/style.css (.overlay: 5 px).']]],
        ],

        [
            'version' => '8.2.0.7',
            'date' => '29 November 2026',
            'title' => 'PHOTO LEAK FIXED IN INFO PANEL',
            'summary' => 'v8.2.0.7 clips the reference photo to its box and repaints the panel body below it, so the cover bitmap can no longer tint the whole information card blue. Small placeholder images are skipped.',
            'sections' => [['heading' => 'Fix', 'items' => ['The aircraft panel body stays dark on every theme; only the photo box may contain an image.']]],
        ],

        [
            'version' => '8.2.0.6',
            'date' => '29 November 2026',
            'title' => 'DARK INFO PANEL AND WORKING SETTINGS GEAR',
            'summary' => 'v8.2.0.6 pins the aircraft info overlay to its dark glass plate, forces readable panel text, dims the reference photo, and routes the bottom-right SETTINGS gear directly so the settings panel opens on the first click.',
            'sections' => [['heading' => 'Fixes', 'items' => ['The aircraft panel no longer inherits a light-blue surface; its plate and cells are explicit dark values on every theme.', 'Panel text and photo are readable over the dark plate.', 'The SETTINGS gear is handled on mouse-down and is excluded from the resize border.']]],
        ],

        [
            'version' => '8.2.0.5',
            'date' => '29 November 2026',
            'title' => 'SETTINGS AUDIT: EVERY CONTROL BOUND',
            'summary' => 'v8.2.0.5 is a settings pass: every checkbox, +/- stepper and dropdown in the docked Radar Settings panel is bound to the field the scope reads, so size, fixes, vectors, trails, approach aids, audio and notification changes apply on the next frame.',
            'sections' => [
                [
                    'heading' => 'Radar settings',
                    'items' => [
                        'Label and ground label size, ground label range, fix font and fix symbol size now change the live scope immediately.',
                        'Draw Fixes, Fix Names, Fix Type Tags, Airspace Bounds, Speed Vector, Wind Arrow, Selected Trail, Approach Centerlines and ILS Cones are wired to the renderer.',
                        'Themes, notification switches and per-event volumes keep their values in the registry across restarts.',
                    ],
                ],
                [
                    'heading' => 'Build',
                    'items' => ['Version 8.2.0.5 is a new release, so an installed 8.2.0.4 updates through the normal updater instead of being treated as current.'],
                ],
            ],
        ],

        [
            'version' => '8.2.0.4',
            'date' => '29 November 2026',
            'title' => 'WEBSITE PARITY: PANELS, TOOLTIPS AND LIVE CONTROLS',
            'summary' => 'v8.2.0.4 closes the step-five parity pass against the published website source: the aircraft panel uses the site 12 px radius token, the scope bar stays readable down to 1100 px, tooltips and toast stacking follow the CSS, and controls that were previously decorative now perform real actions.',
            'sections' => [
                [
                    'heading' => 'Aircraft panel and surfaces',
                    'items' => [
                        'The aircraft information panel now uses the website --radius-md value of 12 px, with the same 14 px padding, 2 px top accent, cell separators and callsign colours.',
                        'Panel plates follow the website surfaces: transparent, gold-transparent, cyan and gold, while headings and data stay on the global theme instead of switching with the panel.',
                        'Scope text keeps its outline on transparent plates, so callsigns, altitudes and types stay legible over coastlines and range rings.',
                    ],
                ],
                [
                    'heading' => 'Chrome and responsive layout',
                    'items' => [
                        'The top bar and scope bar are themed through the same palette as every other page, with clickable A, C, ATC and ISS readouts and a tooltip for each control.',
                        'The scope bar switches to its compact layout at 1520 px instead of 1440 px, so labels and readouts no longer collide between 1100 and 1519 px.',
                        'Right-side readouts follow the window width, the account card stays usable in a narrow window, and toasts cap at 320 px with an 8 px radius and a 4 px left accent.',
                    ],
                ],
                [
                    'heading' => 'Controls that now work',
                    'items' => [
                        'The notepad is real and persistent: it is stored in the registry with the rest of the preferences instead of disappearing with the session.',
                        'Centre mode can divert or regenerate traffic, stats rows open their pages, board rows select the flight and each toast can be closed by its own index.',
                        'Keyboard parity with the site: Ctrl+F search, Ctrl+N notepad, Ctrl+G guide, Ctrl+L account, Ctrl+M mute, Enter to run a search, and Esc with the same priority order.',
                    ],
                ],
                [
                    'heading' => 'Stability and parity limits',
                    'items' => [
                        'Direct2D device loss releases the render target together with its brushes, bitmaps and logo cache, and null bitmaps or logos are guarded before every draw.',
                        'The desktop source contains no TODO, FIXME, placeholder or stub. The only compiler warnings left come from vendored Windows and rapidjson headers.',
                        'Known limits carried openly: the SVG chart gallery, the full vector drawing tool, flight-strip drag reordering and CSS backdrop blur are not reproduced in Direct2D.',
                        'The version is 8.2.0.4. Existing installations update through the normal delta updater and keep settings, sign-in and account data.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.2.0.3',
            'date' => '28 November 2026',
            'title' => 'FULL NATIVE PORT + READABLE SCOPE',
            'summary' => 'v8.2.0.3 ships the complete native port: the vector chart, fixes, airspace sectors, approach aids, route previews, wind, three-line data blocks and the full settings surface, not the reduced scope from the earlier build. It also makes every radar label use the clean instrument face instead of the gold display serif, and brings the website vector-to-point HDG tool to the Windows app.',
            'sections' => [
                [
                    'heading' => 'The complete scope is back',
                    'items' => [
                        'The Windows app now carries the full port that was built against this exact website source: coast, boundaries, boundary labels and minimum-altitude sectors from the published SVGs, all 143 fixes, airport and runway geometry, approach centrelines and ILS cones.',
                        'Aircraft are drawn with the website planforms and the same trail, speed-vector, wind-arrow, route-preview and three-line data-block rules. Callsign colour, filed callsign preference, label sizes and every Radar Aids setting come from the same values as the browser.',
                        'The installer now ships ATC24Uninstaller.exe and registers it with Apps & features; the earlier package did not contain the full native app.',
                    ],
                ],
                [
                    'heading' => 'Scope typography',
                    'items' => [
                        'Aircraft data blocks, fixes, airport and range labels, chart lettering, route previews and the replay readout now use the same IBM Plex Mono / Consolas instrument face on the website and in the desktop app.',
                        'The gold theme still uses Cormorant for panels, headings and prose, but no longer for anything drawn on the scope. Data blocks keep their halo and gain a heavier weight; the wind-arrow caption is mono as well.',
                    ],
                ],
                [
                    'heading' => 'HDG vector-to-point',
                    'items' => [
                        'The website HDG button now has a native equivalent: select an aircraft, arm HDG under the search box, then click the scope. The dashed line, aim dot and HDG LEFT/RIGHT 000 degrees 0.0 NM readout follow the live aircraft position.',
                        'The readout uses the clean mono face with a halo and flips to the other side of the aim point near the right edge instead of running off the scope. Web and desktop apply the same shortest-turn rule: within 4 degrees no LEFT/RIGHT is printed.',
                        'The version is 8.2.0.3. Existing installations update through the normal delta updater.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.2.0.2',
            'date' => '28 November 2026',
            'title' => 'WINDOWS UNINSTALLER',
            'summary' => 'v8.2.0.2 adds ATC24Uninstaller.exe. Windows Apps & features now opens a native uninstaller that closes the app and its background updater, removes the shortcuts, the atc24radar:// protocol, the startup entry, the Add/Remove Programs registration and the program folder, while keeping your settings and saved sign-in for a later reinstall. It ships in the install folder and arrives through the normal delta updater.',
            'sections' => [
                [
                    'heading' => 'One uninstaller, no leftover registration',
                    'items' => [
                        'ATC24Uninstaller.exe is installed beside ATC24Radar.exe and is registered as the app\'s uninstall command in Settings > Apps and in Programs and Features.',
                        'It shows the exact install location first and asks for confirmation. On approval it closes ATC24 Radar and ATC24RadarUpdater.exe before touching a file.',
                        'The atc24radar:// protocol, the ATC24RadarUpdater startup entry, the Add/Remove Programs key and the desktop, Start Menu and public desktop shortcuts are removed. The program folder is deleted after the uninstaller exits, so its own image cannot block removal.',
                    ],
                ],
                [
                    'heading' => 'What stays',
                    'items' => [
                        'Settings, the saved session and local data in %LOCALAPPDATA%\\ATC24 Radar stay in place, so a later install keeps your sign-in and preferences.',
                        'ATC24Uninstaller.exe also accepts --quiet for managed removal. The installer and updater register it automatically, and existing 8.2.0.1 installations receive it through the normal delta update.',
                        'The version is 8.2.0.2.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.2.0.1',
            'date' => '28 November 2026',
            'title' => 'FULL NATIVE PORT + 30 SECOND UPDATES',
            'summary' => 'v8.2.0.1 closes the gap between the browser radar and the Windows app. The scope is drawn entirely from the website vector data, data blocks use the web layout and colours, and queue, ATC claims, ATIS letters and airspace entry/exit now raise toasts, chimes, speech and Discord Rich Presence. Settings gains every website section. The updater checks every 30 seconds, and the installer asks before reinstalling over an existing copy while keeping its settings and sign-in.',
            'sections' => [
                [
                    'heading' => 'A vector radar, not a picture of one',
                    'items' => [
                        'Coastline, sector boundaries, boundary labels, minimum-altitude sectors and all 143 fixes are generated from the same SVG and JavaScript sources the website serves, then drawn as vectors. The old raster world map is gone.',
                        'Aircraft are drawn with the real planforms from the web shape library: 63 shapes, 758 polygons and 9,215 points, mapped through the same 102 model rules.',
                        'Range rings, trail colours, speed vectors, wind arrows, approach centrelines and selected-aircraft highlighting use the website palette, including the gold theme.',
                    ],
                ],
                [
                    'heading' => 'Data blocks and callsigns match the web',
                    'items' => [
                        'Each tag is the same three-line block the browser draws: callsign, then altitude with climb/descent arrows and ground speed, then heading and aircraft type. Font sizes, offsets, halo, connector and the left flip near the right edge are ported.',
                        'Callsign colour follows the flight rules: white by default, blue for departures, yellow for arrivals and green for VFR. Emergency aircraft flash red and white and show EM.',
                        'Settings can show the filed callsign or the raw feed key, matching the website preference.',
                    ],
                ],
                [
                    'heading' => 'Queue, RPC and live notifications',
                    'items' => [
                        'Position is refreshed every five seconds, so joining a queue or claiming an ATC station appears in the app and on the Discord profile within seconds instead of half a minute.',
                        'Rich Presence now has a public fallback application id, so installs whose install.json predates the field, and portable builds, still publish Controlling, Queued and scope states.',
                        'Queue changes, ATC claim/release, ATIS letter changes and airspace entry/exit raise the same in-app toast, chime and Windows speech alert. The ATIS letter is read aloud with its text.',
                        'Airspace entry and exit use a polygon cast from the published boundary lines around the open field, matching the website approach, with a configurable range cap.',
                    ],
                ],
                [
                    'heading' => 'Settings parity and release plumbing',
                    'items' => [
                        'Settings now has Operations, Sizes, Waypoints / Fixes, Graphics, Radar Aids, Alerts & Audio, Updates and Web & Account sections, with the same toggles and steppers and persistence per Windows account.',
                        'The updater polls every 30 seconds and still never installs without a click. The installer detects an existing ATC24 Radar installation and asks for confirmation before reinstalling; settings, sign-in and data are preserved.',
                        'The coast, boundary, ring and favicon SVGs are installed beside the executable in Program Files (x86), so the open-source cartography is present on the user computer as well as in the repository.',
                        'The version is 8.2.0.1. Existing 8.2.0 and 8.1.0 installations update through the normal delta updater.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.2.0',
            'date' => '28 November 2026',
            'title' => 'SIGN-IN CLARITY + UPDATE CONTROL',
            'summary' => 'v8.2.0 rebuilds the Windows sign-in card so the brand, headline and help text no longer overlap, and gives the desktop app a Settings tab with explicit update control. The background updater checks once a minute, downloads only when the controller allows it, and never installs without a click. Gold transparent stays the Suggested theme; the other theme choices are unchanged.',
            'sections' => [
                [
                    'heading' => 'A sign-in card that reads cleanly',
                    'items' => [
                        'The Segoe Print headline that printed over its own subtitle is gone. One Georgia display line, a measured gap and a quiet body line now give the logo, heading and help text their own bands at every supported window size, from 1100 x 700 up.',
                        'The waiting state has a progress ring and a two-line browser instruction, so OPEN AGAIN, COPY LINK and CANCEL sit below it instead of colliding with the copy.',
                        'The legal note and the web-radar link sit under a hairline rule with real bottom padding. The faint scope rings behind the card gained a cardinal crosshair, and the card itself got a softer edge and a wider shadow.',
                    ],
                ],
                [
                    'heading' => 'Settings owns the update controls',
                    'items' => [
                        'A tenth tab, SETTINGS, keeps the desktop-only choices in English: installed version, current update state, CHECK NOW, DOWNLOAD NOW, INSTALL UPDATE and the background-download switch.',
                        'Download updates in the background is off by default. When it is on, a new build downloads silently into the per-user staging folder; installing still needs INSTALL UPDATE and, on a Program Files install, the normal Windows administrator prompt.',
                        'The updater checks once a minute and never opens a window for an automatic check. A downloaded build produces no banner or top-bar badge; it waits until the controller opens Settings. The installer re-hashes every staged file before replacing anything, and a same-version rebuild is never offered as an update.',
                    ],
                ],
                [
                    'heading' => 'Kept from 8.1.0',
                    'items' => [
                        'Gold transparent remains the Suggested theme, with Gold, Full dark, Transparent and Cyan black still selectable. Split view, its divider and the selected theme are still remembered per Windows account.',
                        'Browser verification still falls back through Chrome and Edge before COPY LINK is offered. The native aircraft card still reads airspeed, wind and the filed level from the same feed as the web radar.',
                    ],
                ],
                [
                    'heading' => 'Release path',
                    'items' => [
                        'The website, desktop binaries and manifests read v8.2.0. Existing 8.1.0 installs update through the normal delta updater and keep their settings, signed-in session and account data.',
                        'The 8.1.0 payload remains in the release archive so a delayed install can still complete. No web endpoint, response shape, account gate or security check was removed.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.1.0',
            'date' => '28 November 2026',
            'title' => 'GOLD CONSOLE UPDATE',
            'summary' => 'v8.1.0 gives ATC24 Radar its gold identity. Gold transparent is now the Suggested look: a warm gold accent, clear panels over the live scope and the same Cormorant / Caveat type on the website and in the Windows app. Gold, Full dark, Transparent and Cyan black remain available per surface. Split view is persisted across launches, the native aircraft card carries the same live fields as the web panel, and browser sign-in now copies the link before launch and falls back through ShellExecute, Chrome, Edge, the URL handler and cmd start, so the verification page always opens or is one paste away.',
            'sections' => [
                [
                    'heading' => 'Gold is the new Suggested look',
                    'items' => [
                        'Settings -> Suggested now applies Gold transparent to all five surfaces: map, aircraft panel, chat, ARR/DEP boards and notifications. It is the suggested default for a browser with no saved radar theme, and an existing saved choice is never overwritten until the controller presses SUGGESTED.',
                        'Two new Radar Modes are available: Gold (the solid warm console) and Gold transparent (the gold accent over clear glass panels). Full dark, Transparent and Cyan black are unchanged, and every mode can still be mixed per surface in Advanced.',
                        'The gold palette is built from old gold #d4af37, pale gold #f0d78c and warm ink surfaces. Borders, focus rings, active tabs, rings, boards and chat are all part of the same family rather than a tinted copy of the violet theme.',
                        'Selected airspace boundaries in the live scope and Centre Mode now use the active accent, so Gold and Gold transparent paint the sector gold instead of leaving the old violet behind.',
                    ],
                ],
                [
                    'heading' => 'Gold type and the original logo',
                    'items' => [
                        'Gold surfaces use Cormorant Garamond for headings, labels, buttons and prose, with Caveat reserved for the brand and the largest display lines. The old IBM Plex faces remain on Full dark, Transparent and Cyan black.',
                        'The original transparent ATC24 Radar logo - the radar badge plus the ATC24 | Radar wordmark - is restored on the radar, sign-in, verification, account, status, legal, download and desktop approval pages. The old four-point star / emoji is gone; no page loads it as a text glyph.',
                        'The Windows client embeds the same transparent logo as an executable resource, so the app, installer and updater show the real mark without an adjacent file. Gold surfaces keep Georgia for UI copy and Segoe Print only for the brand-adjacent display text.',
                    ],
                ],
                [
                    'heading' => 'Split view that remembers',
                    'items' => [
                        'The split-view divider ratio, the open/closed split state and the selected theme are written to the current Windows account on every change and restored on the next launch.',
                        'The split toggle now says FULL RADAR while a pane is open and SPLIT VIEW while the radar is full-width. The signed-out hint no longer overlaps the ACCOUNT tab at the minimum window size.',
                        'Settings -> Account now includes an Appearance section with all five radar themes, the Suggested note and the current selection. No registry value, saved session or account data is reset by the update.',
                    ],
                ],
                [
                    'heading' => 'Same live fields as the web radar',
                    'items' => [
                        'The native aircraft card now shows altitude, airspeed, ground speed, heading, wind, flight status, filed level, departure/arrival and the full filed route from the same data.php snapshot the browser reads.',
                        'Ground state uses the same isOnGround/isTaxiing pair, emergency state uses the same isEmergencyOccuring marker, and the trail uses the server’s full-flight trail store. The client no longer invents a ground speed from airspeed when the feed reports zero.',
                        'ATIS, controller positions, board, replay, status, flight planner records and Discord presence still read the existing web endpoints with the existing account gates.',
                    ],
                ],
                [
                    'heading' => 'Browser verification is harder to miss',
                    'items' => [
                        'Sign-in copies the one-time URL before launch, opens the device approval page with ShellExecuteEx, then tries ShellExecute and the installed Chrome and Edge executables, then the Windows URL protocol handler and finally cmd start. This is the same /desktop-auth flow, not a second login.',
                        'A failed /api/v24/auth.php start now releases the waiting card and shows the actual server error. Before 8.1 a failed start left the card stuck on "Waiting for your browser" even though no browser request had been made; that state bug is fixed.',
                        'Sign-in storage now falls back to a rollback journal when a shared host cannot create SQLite WAL files, upgrades an older desktop_auth table column by column, and returns JSON storage_unavailable instead of a host-branded HTML 503. That keeps the app able to show the real problem while the operator fixes the database permissions.',
                        'If every browser launch fails, the sign-in URL is already on the clipboard and the app says so. The waiting screen also has a COPY LINK button, so verification can be completed by pasting the link into any browser.',
                        'The approval page keeps the normal /verify and /verify-email gates. A device cannot approve an account the website would not let into the radar, and no password is ever sent to the app.',
                    ],
                ],
                [
                    'heading' => 'Release and upgrade path',
                    'items' => [
                        'The website, desktop binaries and manifests read v8.1.0. Existing 8.0.0 and 8.0.1 installs update through the normal delta updater and keep their settings, sessions and account data.',
                        'The v8.0.1 payload stays in the release archive so a delayed install can still complete; the live update feed points at v8.1.0. No web endpoint, response shape or security gate was removed.',
                        'The GitHub source copy uses the same build, with secrets, databases, logs, cache, local binaries and archives excluded. README.md and DEVELOPMENT.md describe the public setup instead.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.0.1',
            'date' => '28 November 2026',
            'title' => 'ACCOUNT + QUEUE UPDATE',
            'summary' => 'v8.0.1 makes the desktop hand-off and the account lifecycle clearer. The Windows app now opens the browser verification page through Chrome, Edge or the default browser with a real fallback, the native flight planner builds and validates the same ATC24 command as the website, Discord Rich Presence shows Queued in IBCC at ATC24 while waiting for a seat, transactional email has a sharper account-first design, and /account gives every signed-in controller a place to manage email preferences and browser sessions.',
            'sections' => [
                [
                    'heading' => 'Sign in where you already are',
                    'items' => [
                        'Sign in opens /desktop-auth in the default browser; if that association fails, the app tries Chrome and Edge directly before showing an actionable error. The approval page still uses the normal Discord session and the same revocable 30-day device handoff.',
                        'If the account is not verified yet, the browser continues to the normal /verify and /verify-email gates before returning to device approval. No verification step is skipped and no password is sent to the app.',
                    ],
                ],
                [
                    'heading' => 'A native flight planner that files the same command',
                    'items' => [
                        'The PLANNER pane now carries in-game callsign, flight-plan callsign, Roblox name, aircraft, IFR/VFR, flight level, departure and arrival airports, runways and the real Fixes table. Route waypoints are searched from the project records; nothing is invented.',
                        'Validation uses the same required fields and real airport/runway/fix records as the web planner. COPY FLIGHT PLAN produces the exact /createflightplan command with the documented field order and route tokens.',
                        'The website planner remains the full map and live navigation workspace; the native pane now does the filing work instead of calling itself a scratchpad.',
                    ],
                ],
                [
                    'heading' => 'Queue-aware Discord presence',
                    'items' => [
                        'When the signed-in account is waiting in an ATC24 queue and does not hold a seat, Rich Presence reads Queued in IBCC at ATC24 (or the actual airport code) instead of a generic desktop message.',
                        'Holding a seat still shows Controlling <position> at ATC24. The DOWNLOAD ATC24 APP button and the application icon remain unchanged.',
                    ],
                ],
                [
                    'heading' => 'Account and email',
                    'items' => [
                        'New signed-in /account page: identity and linked Roblox name, email verification state, notification preference, member dates, and every active browser session. You can sign out other browsers or sign out everywhere with a CSRF-protected action.',
                        'The account page is linked from the radar settings and from transactional mail. Signing out browsers does not close the Windows app\'s separate device session.',
                        'Verification, queue, ATC-active and ATC-lost emails now share a clearer account-first layout with a numbered next-step block, a direct Manage account link and a real plain-text alternative. Queue subjects include the place in line.',
                    ],
                ],
                [
                    'heading' => 'Release notes',
                    'items' => [
                        'The build badge, desktop binaries, manifests and web version read v8.0.1. Existing 8.0.0 installs update through the normal delta updater; no settings or account data are reset.',
                        'The desktop endpoints remain additive. No existing web endpoint, response shape or security gate was removed.',
                    ],
                ],
            ],
        ],
        [
            'version' => '8.0.0',
            'date' => '28 November 2026',
            'title' => 'HUGE UPDATE',
            'summary' => 'ATC24 Radar is now a real Windows application as well as a website. The new native scope renders with Direct2D instead of a browser engine, opens RADAR and ATIS as two resizable panes, signs in through the website with a one-time PKCE handoff, mirrors the public status feed, and updates itself by downloading only the files that changed. A single ATC24RadarInstaller.exe fetches its own design and the latest payload from the site, installs to Program Files (x86), offers a desktop shortcut, and leaves ATC24RadarUpdater running in the background.',
            'sections' => [
                [
                    'heading' => 'A native Windows scope',
                    'items' => [
                        'ATC24Radar.exe is a Direct2D/DirectWrite application for Windows 10 and 11 x64. It does not embed WebView2, Chromium or any browser control: the scope, panels, lists and dialogs are drawn natively, and the web page source is never shipped inside the EXE.',
                        'The workspace keeps the live radar on the left and a second pane on the right. The divider can be dragged, so a controller can widen the scope and shrink ATIS, or give the board, approaches, replay, status, guide or account page the larger half.',
                        'Radar traffic, trails, altitude colouring, airport selection, range rings, search, selecting an aircraft and the emergency state all come from the same data.php feed the browser uses. ATIS reads atis-list.php, the board reads airport-flights.php, replay reads api-replay.php and status reads the public status feed.',
                        'The top bar carries the connection state, UTC clock, signed-in controller and an update badge. The bottom strip shows aircraft and controller counts, the active Discord presence and the client version.',
                    ],
                ],
                [
                    'heading' => 'Sign-in that never touches your password',
                    'items' => [
                        'The app creates a 32-byte verifier and sends only its SHA-256 challenge to /api/v24/auth.php. Your default browser opens /desktop-auth, the normal Discord session is checked, and the device is approved explicitly.',
                        'The browser returns to atc24radar:// with a single-use code. The app exchanges that code plus the verifier for its own revocable 30-day session; the verifier never leaves the PC. If the custom protocol is blocked, the app polls the same authorization instead.',
                        'The session token is encrypted with Windows DPAPI, never written to logs, never placed in a URL and can be revoked from the app. A 401 from any endpoint returns the app to the sign-in screen instead of showing stale traffic.',
                        'Verification, email confirmation and the current Terms revision are still enforced server-side. A device cannot skip a gate the website requires.',
                    ],
                ],
                [
                    'heading' => 'Installer, updater and shortcuts',
                    'items' => [
                        'ATC24RadarInstaller.exe is one file. It calls /api/v24/installer.php for its own colours and English copy, the logo, the release manifest and the application files, so there is no skin folder beside it and no design asset to lose.',
                        'Every downloaded file is checked against the SHA-256 in the manifest before it is moved into place. The installer registers the atc24radar:// protocol, writes an uninstall entry, creates Start menu shortcuts and asks at the end whether to create a Desktop shortcut.',
                        'ATC24RadarUpdater.exe starts with the app, checks /api/v24/update.php once a minute and hashes the installed files locally. Only differing files are downloaded. The user can update now, postpone, or close the app and update.',
                        'The installer and updater refuse paths outside the chosen application directory and never execute a file they have not verified.',
                    ],
                ],
                [
                    'heading' => 'Discord Rich Presence and status parity',
                    'items' => [
                        'The app uses the latest official discord-rpc C++ library over Discord IPC. Its presence reads ATC24 Radar, shows the controller position (for example Controlling IBCC at ATC24), carries the ATC24 Radar logo asset and offers the DOWNLOAD ATC24 APP button linking to /download/latest-version.',
                        'The public status summary is the same feed the website renders. Maintenance, an open incident or the API overloaded message appears in the app with the same wording and tone as the status page, and clears when the server recovers.',
                        'The web download page lists the current build and the full release archive, with the installer, requirements and the direct latest-version link.',
                    ],
                ],
                [
                    'heading' => 'Release and compatibility',
                    'items' => [
                        'The build badge reads v8.0.0. The web radar, planner, ATIS board, replay, status site and admin panel keep their existing endpoints, signatures, rate limits and data shapes.',
                        'The desktop endpoints are additive: /api/v24/installer.php, /api/v24/update.php, /api/v24/auth.php and /api/v24/status.php. None of them changes an existing response.',
                        'The installer is distributed without an Authenticode certificate, so Windows SmartScreen may ask for confirmation on first run. A code-signing certificate can be attached to the same build without changing the payload format.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.4',
            'date' => '24 November 2026',
            'title' => 'Replay becomes a permanent, full-scope record',
            'summary' => 'The replay panel now builds the same aircraft card as the live radar - callsign, type, photo, route, flight-plan summary, instrument grid and altitude history - and the map draws every other aircraft recorded in the same second. Share links use the callsign ATC filed, and recordings are no longer deleted: a flight stays in the archive after landing.',
            'sections' => [
                [
                    'heading' => 'A panel that matches the live radar',
                    'items' => [
                        'The card is built from the same blocks as the index.php aircraft panel: the cyan callsign header with the type badge and airline, the pilot line, the departure/arrival boxes with airport names, and the reference photo of the type.',
                        'FILED FLIGHT PLAN now shows the filed route, rules, cruise level, status, ETA and pilot. A flight with no plan says so once instead of leaving the block blank.',
                        'The instrument grid carries altitude, heading, airspeed, groundspeed, vertical speed and the aircraft-reported wind. A compact altitude-history sparkline covers the part of the flight already played.',
                        'The straight-line DEP to ARR progress bar uses the same airport positions as the live panel, and its ETA is computed from the recorded second, not from today.',
                    ],
                ],
                [
                    'heading' => 'The whole scope at that second',
                    'items' => [
                        'Every other aircraft recorded at the same second is drawn around the replay aircraft in a cooler symbol, with its filed callsign and altitude. This is the context a troll report or an odd flight needs.',
                        'The panel lists the nearest ten aircraft with distance and bearing from the replay aircraft. Click a row to highlight that aircraft on the map; click again to clear it.',
                        'The snapshot ages honestly: when it is more than twenty recorded seconds from the replay clock the ghosts are hidden rather than drawn where those aircraft no longer were. Pause or slow the replay to inspect a second closely.',
                    ],
                ],
                [
                    'heading' => 'Permanent archive and filed-callsign shares',
                    'items' => [
                        'The seven-day window and the one-in-ten thinning are gone. No sample is deleted when a flight ends; the archive keeps every recorded second permanently.',
                        'Share buttons in the archive list and in the replay bar copy a link with the callsign ATC filed. The archive resolves that callsign back to the in-game recording key, so old in-game links keep opening the same flight.',
                        'Archive search and Recent now cover the whole archive instead of the last week.',
                    ],
                ],
                [
                    'heading' => 'Privacy, storage and compatibility',
                    'items' => [
                        'The Privacy Policy now states that replay samples form a permanent archive. The consent revision is 2026-11-24, so every account confirms the updated policy once.',
                        'The archive grows by one row per aircraft per recorded second. flight_tracks gains route, rules, level, speed and fpm; the existing migration adds them automatically without rewriting a row.',
                        'No endpoint, response field or security rule was removed. Old recordings without the new columns show a dash for airspeed and vertical speed rather than a false zero. The build badge reads v7.0.4.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.3',
            'date' => '22 November 2026',
            'title' => 'Replay labels the flight with the callsign ATC filed',
            'summary' => 'When an aircraft has a filed flight plan, replay now shows the plan\u2019s own callsign instead of the game\u2019s display name - in the archive list, on the map label and in the aircraft panel. Each recorded second carries the filed callsign, so a plan written after the flight was already being recorded appears on the whole track as soon as the next sample lands. Search also matches the filed callsign. Archive keys, share links and Locate live still use the in-game callsign, so nothing that already worked breaks.',
            'sections' => [
                [
                    'heading' => 'What replay shows now',
                    'items' => [
                        'A flight with a plan is listed as its plan callsign, for example DLH-6700, with the in-game name (Lifthansa-6715) kept as a small note so a controller can still recognise the aircraft. A flight without a plan keeps its in-game callsign exactly as before.',
                        'The replay panel title and the label beside the aircraft use the filed callsign too. The aircraft photo lookup also prefers that callsign\u2019s airline prefix.',
                        'Searching the archive by plan callsign finds the recording: DLH-6700 and DLH both reach a flight whose live key is Lifthansa-6715.',
                    ],
                ],
                [
                    'heading' => 'When the plan is written',
                    'items' => [
                        'The recorder sends the filed callsign with every one-second sample. If a pilot files or re-files a plan while the flight is already being recorded, the newest non-empty callsign becomes the label for that recorded flight - there is no need to restart the replay or re-record the flight.',
                        'Older rows written before this release have no stored plan callsign; they fall back to the in-game name. No existing recording is deleted or rewritten.',
                    ],
                ],
                [
                    'heading' => 'What did not change',
                    'items' => [
                        'The archive still keys every sample, session and share link by the in-game callsign. Two flights that filed the same plan callsign stay separate recordings.',
                        'No endpoint, response field or retention rule was removed. The database gains one nullable-in-practice column, fpl_callsign, added automatically on the next request.',
                        'The build badge reads v7.0.3; the version still comes from inc/version.php.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.2.2',
            'date' => '22 November 2026',
            'title' => 'International access audit: IPv6 /64 budgets and verified edge ranges',
            'summary' => 'Requests from other countries were audited end to end: the real client address behind Cloudflare, IPv6, time zones, latency, VPN/CGNAT sharing and session binding. The trusted Cloudflare list matches the official 22 ranges exactly, IPv6 is now budgeted and banned per /64 instead of per rotating address, and live replay samples carry the server\u2019s own time so a wrong device clock cannot split a track. No country is blocked and no endpoint changed.',
            'sections' => [
                [
                    'heading' => 'How a request from another country is handled',
                    'items' => [
                        'Cloudflare reaches the origin from one of its 22 published ranges (15 IPv4, 7 IPv6). CF-Connecting-IP is read only when the socket peer is in that list, so a direct visitor cannot choose its own rate-limit bucket; a forwarded chain is walked from the right and private or proxy addresses are skipped.',
                        'The list was compared with Cloudflare\u2019s official list and API on 22 November 2026 and matches exactly. It is compiled in rather than fetched at request time, so DNS or the Cloudflare API being unreachable never changes who a visitor is; an operator can extend or disable it with ATASOFT_TRUST_CLOUDFLARE and ATASOFT_TRUSTED_PROXIES.',
                        'IPv6 budgets, violation counters and bans are now counted per /64. A residential or mobile ISP gives a customer a whole /64 and rotates the interface identifier, so per-address limits could be reset - and bans dodged - by changing the last 64 bits. IPv4 stays per address.',
                    ],
                ],
                [
                    'heading' => 'Time, latency and sessions',
                    'items' => [
                        'Every stored time is a server epoch and every displayed archive/status time is UTC with a Z suffix, so a visitor in any time zone reads the same instant. Live replay samples are now stamped by the server: a device clock minutes off can no longer store a second shifted copy of the same flight.',
                        'A session is not tied to an IP address or user agent, so travelling, changing network or using a VPN does not sign a controller out; the address is stored only as a pseudonym for diagnostics.',
                        'One radar tab sends about 5.3 requests a second. Even at a 600 ms round trip (roughly the far side of the world) that is about 3.2 requests in flight, inside the browser\u2019s six-connection limit per host; the origin firewall adds about 0.52 ms per request, independent of distance.',
                        'No country is blocked: the gate has no geo rule and does not read CF-IPCountry. Households, offices, mobile CGNAT and VPN exits are budgeted per signed-in session, with a 7,200 requests/minute per-IP ceiling as the flood backstop.',
                    ],
                ],
                [
                    'heading' => 'Release and the rest of the radar',
                    'items' => [
                        'The build badge reads v7.0.2.2; the version still comes from inc/version.php.',
                        'No endpoint, response shape, signature rule, size gate or auth rule changed. Live traffic, replay playback, charts, alerts, ATIS, emergency handling, maintenance mode, the status site and the admin panel are otherwise untouched.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.2.1',
            'date' => '22 November 2026',
            'title' => 'WAF audit: budgets measured from the radar’s real traffic',
            'summary' => 'Every request the radar makes was inventoried and timed: one open scope is about 318 requests a minute, and the follow-flight and sky-art pages were polling the one-second feed four times a second. The origin firewall is now sized from those measurements with headroom for eight tabs, and the two auxiliary pages poll at the feed’s own one-second resolution. No visible behaviour or security rule changed.',
            'sections' => [
                [
                    'heading' => 'What the audit measured',
                    'items' => [
                        'One radar tab: data.php and the ATIS letter once a second, the replay recorder once a second, chat twice every two seconds, player state every three seconds, the flight board every four, tracking every six, controllers every eight, filed departures/arrivals every ten, status every twenty, logos and aircraft images once a minute. Total: about 318 requests a minute.',
                        'Only one tab per browser records, so N tabs cost N × 318 − (N − 1) × 60: two tabs 576, four 1,092, eight 2,124 requests a minute.',
                        'The follow-flight and sky-art pages polled data.php at 250 ms = 240 requests a minute each, while data.php answers from a one-second cache. Three quarters of those requests could never return a newer sample.',
                        'The origin gate costs about 0.52 ms per request on the test host, almost all of it the two counter files; one radar tab therefore adds roughly 165 ms of firewall work a minute.',
                    ],
                ],
                [
                    'heading' => 'What changed',
                    'items' => [
                        'The per-session radar budget is now 3,600 requests a minute (was 1,800), enough for eight tabs plus a follow page and a sky-art page (about 2,244) with room to spare.',
                        'The per-IP flood ceiling is now 7,200 requests a minute (was 3,600), so several controllers behind one household, office or CGNAT are not merged into one budget.',
                        'The form-write budget is now 1,200 requests a minute (was 600). JSON API posts are still charged once, to the radar budget only.',
                        'Follow-flight and sky-art now poll the feed once a second, matching the feed cache. The aircraft and guidance still update every 100 ms between samples, so nothing on screen becomes choppy.',
                        'The ban rules are unchanged from 7.0.2: twenty refusals in 15 minutes, and a radar/polling refusal is never counted as abuse.',
                    ],
                ],
                [
                    'heading' => 'Release and the rest of the radar',
                    'items' => [
                        'The build badge reads v7.0.2.1; the version still comes from inc/version.php.',
                        'No endpoint, response shape, signature rule, size gate or auth rule changed. Live traffic, replay recordings, charts, alerts, ATIS, emergency handling, maintenance mode, the status site and the admin panel are otherwise untouched.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.2',
            'date' => '22 November 2026',
            'title' => 'WAF hotfix: the radar can no longer rate-limit itself',
            'summary' => 'The origin firewall now budgets the radar as the 1 Hz client it is. A single open scope polls aircraft data once a second and the replay recorder posts once a second; the previous per-IP budgets counted that normal traffic as an attack and turned five refusals into a five-minute ban, which is what left the scope on STALE / RECONNECTING. Limits are now per signed-in session for the app endpoints, a polling budget notice can never ban a controller, and ban state from the old engine cannot survive the update.',
            'sections' => [
                [
                    'heading' => 'What was wrong',
                    'items' => [
                        'The origin gate allowed 240 API requests a minute per IP and 40 writes a minute per IP. One radar tab sends about 60 data.php polls and 60 replay-recorder posts a minute, so the app tripped its own firewall within a minute.',
                        'Every refusal raised a violation counter, and five in 15 minutes became a five-minute ban for the whole address. That is why the radar kept switching between STALE and RECONNECTING and showed the WAF “Request blocked” page instead of aircraft.',
                        'The write budget was charged again on the same JSON POST, so the recorder alone could exhaust it even with a generous API budget.',
                    ],
                ],
                [
                    'heading' => 'The fixed engine',
                    'items' => [
                        'Radar endpoints are budgeted per signed-in session (a keyed hash of the session cookie), not per public address, so several controllers behind one household, office or CGNAT are no longer merged into one budget. Signed-out requests fall back to the address budget.',
                        'Defaults are 1,800 requests a minute per session on the app’s JSON endpoints, 600 form writes a minute per session, 30 login/consent/admin requests a minute per IP, and a 3,600 requests a minute per-IP flood ceiling. JSON POSTs are charged once, not to both budgets.',
                        'Twenty refusals in 15 minutes are needed for a ban, and only auth, write or global refusals count. A radar/polling budget notice is never treated as abuse.',
                        'Ban files and violation counters are keyed by the WAF engine version, so a corrected deploy starts clean and does not inherit a ban written by the old limits.',
                        'The Cloudflare rate-limit template is raised to match: 1,800/min API, 600/min writes and 3,600/min dynamic requests per IP.',
                    ],
                ],
                [
                    'heading' => 'Release and the rest of the radar',
                    'items' => [
                        'The build badge reads v7.0.2; the version still comes from inc/version.php.',
                        'No endpoint, response shape or security check changed. The signature rules, size gates, auth budgets and allowlist behaviour are the same; live traffic, replay recordings, charts, alerts, ATIS, emergency handling, maintenance mode, the status site and the admin panel are otherwise untouched.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.1',
            'date' => '22 November 2026',
            'title' => 'Performance optimization and higher concurrency',
            'summary' => 'ATASOFT ATC24Radar API 7.0.1 reduces the work done by every request: application authorization and rate limits use a shared in-memory cache where APCu is available, SQLite accounting is batched, and SSE clients share one prepared snapshot and encoded frame instead of rebuilding them per connection. Existing endpoints, response shapes, security checks and rate rules are unchanged.',
            'sections' => [
                [
                    'heading' => 'Performance update',
                    'items' => [
                        'Improved in-memory caching.',
                        'Optimized SQLite database operations.',
                        'Reduced unnecessary database queries.',
                        'Improved SSE resource management.',
                        'RAM-based shared snapshots.',
                        'Batched request statistics.',
                        'Improved concurrent request handling.',
                        'Reduced CPU and memory overhead.',
                        'Improved server stability.',
                    ],
                ],
                [
                    'heading' => 'What happens under the hood',
                    'items' => [
                        'APCu is the primary shared cache. When APCu is unavailable the API falls back to the existing SQLite authorization and rate-limit path; a cache outage never bypasses domain approval, bans, revocation, CORS or admin authorization.',
                        'Admin approve, revoke, ban, unban and interval changes invalidate the cached application immediately. Open SSE streams re-check authorization every five seconds, and temporary access expiry is checked against the stored expiry time.',
                        'SQLite now uses WAL mode with synchronous=NORMAL, a five-second busy timeout, new query indexes and a larger page cache. Request totals are aggregated in memory and flushed every five seconds or at the record threshold in one transaction.',
                        'Aircraft, controllers, ATIS and flight plans share the existing cache files, prepared aircraft payload and snapshot JSON. Connected SSE clients receive the same encoded event bytes instead of serialising the same dataset once per client.',
                        'The HTTP admission target is 60 concurrent requests with a bounded queue of 24. This is a configuration target, not a promise about an undersized PHP-FPM pool; staging load results are reported separately.',
                    ],
                ],
            ],
        ],
        [
            'version' => '7.0.0',
            'date' => '22 November 2026',
            'title' => 'Public API, developer portal and overload protection',
            'summary' => 'ATASOFT now runs a public read-only API for approved external tools: live aircraft, controllers, ATIS, flight plans, departures and arrivals over JSON, plus a live SSE stream. Developers register a domain, prove ownership, and manage their applications and usage in /api/my-apps; operators approve, rate-limit and ban from the existing admin panel. Overload is handled with a bounded queue and a public incident on the status site.',
            'sections' => [
                [
                    'heading' => 'A public, domain-gated API',
                    'items' => [
                        '/api/acft-data, /api/controllers, /api/atis, /api/fpls, /api/dep/{ICAO}, /api/arr/{ICAO} and /api/health answer JSON; /api/sse/acft-data carries aircraft, controllers, ATIS and flight plans on one stream.',
                        'Access is granted per registered domain after ownership is proven with a file at /.well-known/atc24radar-verify.txt. Origin and Referer headers are attribution, not proof, and every approved application is checked on every request.',
                        'Aircraft and flight plans are paired only when acft-data.playerName equals fpls.robloxName. Nothing is invented for an aircraft without a filed plan, and its flightPlan is null.',
                        'One shared snapshot serves every client, normal endpoints are limited to one request per second per endpoint, and the stream is capped for five minutes with a heartbeat.',
                    ],
                ],
                [
                    'heading' => 'The developer portal',
                    'items' => [
                        '/api/register creates an application for the signed-in account: name, domain and intended use. /api/my-apps lists every application with its state, rate limit, ban, last request and totals.',
                        'Each application shows daily, monthly and all-time requests, successful, failed and rate-limited counts, average requests per minute, an hourly chart, per-endpoint usage with SSE separate, the latest requests with pagination, and read-only moderation notes.',
                        'Verification, rejection, revocation and bans are visible in the portal. The portal is read-only for moderation, cannot open another account’s application, and every action is CSRF-protected.',
                    ],
                ],
                [
                    'heading' => 'Operations: rate limits, overload and incidents',
                    'items' => [
                        'Approved applications start at one request every second per endpoint. An operator can set a custom interval, extend it, or return it to the default; a temporary ban blocks all API traffic until it is lifted.',
                        'Requests pass a bounded admission queue (24 active, 16 waiting, about 800 ms). When the server cannot keep up, the API answers 429 SERVER_OVERLOADED with Retry-After instead of growing an unbounded queue.',
                        'An overload opens one incident on the existing status site, shown as a red NOW with the public message “Our Servers Are overloaded”. Recovery resolves it automatically. Customer domains, identities, counts and exact times are never published.',
                        'The existing operator Discord webhook receives the emergency and recovery notices. Webhook URLs and credentials are never written to the API log.',
                    ],
                ],
                [
                    'heading' => 'Security and the rest of the radar',
                    'items' => [
                        'Every query is a prepared statement; responses are JSON with a consistent error object, no stack traces and no-store caching. Private directories are refused by the web server and .php never appears in a public URL.',
                        'The API has its own tables in the existing SQLite database, migrated in place without touching live traffic, accounts, replay, status or admin data.',
                        'Admin gains a Public API access card with approvals, rejections, revocations, bans, rate limits, request totals and the latest operator actions.',
                        'The build badge reads v7.0.0; the version still comes from inc/version.php. Live traffic, charts, alerts, ATIS, emergency handling, maintenance mode, replay, Most Tracked, the status site and the admin panel are otherwise unchanged.',
                    ],
                ],
            ],
        ],        [
            'version' => '6.1.9',
            'date' => '21 November 2026',
            'title' => 'Replay on the live map, whole-flight recordings and a smarter search',
            'summary' => 'Replay now plays a recorded flight on the real radar map with a live-style aircraft panel, photo, altitude, speed and heading from takeoff to landing, at /replay and /replay.php. The scope search now also finds aircraft by type, airport and pilot name, including aircraft with no filed flight plan.',
            'sections' => [
                [
                    'heading' => 'Replay on the real scope',
                    'items' => [
                        'Choosing a recorded flight closes the archive dialog and plays the flight on the actual radar map: the recorded track, the live scope’s own aircraft glyph and data block, and the same map and airport pavement the controller already knows.',
                        'A live-style panel on the right shows the aircraft photo from the admin image library, callsign, type, pilot, departure and arrival airports, altitude, groundspeed, heading and ON GROUND / AIRBORNE state.',
                        'The camera starts at the scope’s usual 20 NM range in the cruise; on the ground it closes to 3 NM and below 3,000 ft to 5 NM, keeping the airport diagram, runways and taxiways readable. Fit route shows the whole recorded track and Follow returns to the aircraft.',
                        'Playback can be paused, scrubbed, and run at 1x, 8x, 32x or 120x. The flown part of the track is drawn brighter than the part still ahead.',
                        '/replay and /replay.php open the archive directly on the same signed-in radar page, so there is no second map or separate login.',
                    ],
                ],
                [
                    'heading' => 'Takeoff to landing',
                    'items' => [
                        'Radar clients now record ground samples as well as airborne ones, so a future replay starts on the takeoff roll and ends on the landing roll.',
                        'Each sample also stores the pilot name, the filed departure and arrival airports and the aircraft type; older recordings keep working with empty route fields.',
                        'Recordings remain limited to seven days and roughly one sample per aircraft per ten seconds, so the archive stays compact.',
                    ],
                ],
                [
                    'heading' => 'Search the scope without a callsign',
                    'items' => [
                        'The radar search box now accepts an aircraft type, a departure or arrival airport (ICAO or published name) or a pilot name, in addition to callsigns and flight numbers.',
                        'Aircraft with no flight plan are included, because the search reads the live feed row rather than only the filed plan.',
                        'The archive search at /replay accepts the same fields, so a flight can be found by pilot, airport or aircraft as well as callsign.',
                    ],
                ],
                [
                    'heading' => 'Release and the rest of the radar',
                    'items' => [
                        'The build badge reads v6.1.9; the version still comes from inc/version.php.',
                        'This release leaves live traffic, charts, alerts, ATIS, emergency handling, maintenance mode, Most Tracked, the status site and the admin panel unchanged.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.8',
            'date' => '21 November 2026',
            'title' => 'Terms gate, Most Tracked, flight replay and a public status site',
            'summary' => 'Verified accounts now accept the Terms of Service and Privacy Policy before the radar opens, the scope gains Most Tracked Aircraft with live viewer counts and a scrubbable replay of recorded flights, and /status publishes every maintenance window and incident under a permanent reference.',
            'sections' => [
                [
                    'heading' => 'Terms and Privacy acceptance gate',
                    'items' => [
                        'Discord sign-in and the Bloxlink/Roblox check now lead to a consent page: the radar does not open until the Terms of Service, the Privacy Policy and the age/eligibility confirmation are all accepted.',
                        'The accepted revision is stored on the account with the time it was accepted. Changing the revision in inc/version.php asks every account once more on its next visit, and the API answers consent_required until then.',
                        'Both documents were rewritten for the features this build adds: replay recordings, live viewer counts, the public status register, moderation, data retention and account removal.',
                    ],
                ],
                [
                    'heading' => 'Most Tracked Aircraft and live viewer counts',
                    'items' => [
                        'A new TRACKED panel lists the callsigns controllers are watching right now, with the number of distinct signed-in controllers watching each one in the last 90 seconds.',
                        'Clicking a callsign selects that aircraft on the map and opens its panel. The panel closes with its X, and the choice is remembered in this browser; the TRACKED button brings it back.',
                        'Watching is a heartbeat, not a history: one row per account and callsign, refreshed while the tab is open, and ignored as soon as the tab stops posting.',
                    ],
                ],
                [
                    'heading' => 'Flight replay',
                    'items' => [
                        'REPLAY opens a search over the last seven days of recorded flights. Searching a callsign lists every recorded flight for it with its start, end, duration and sample count.',
                        'Choosing a flight draws its track on a dedicated replay scope with a moving aircraft marker, altitude, groundspeed and heading readouts at the scrub position.',
                        'The timeline can be scrubbed backwards and forwards, and playback runs at 1x, 8x, 32x or 120x. Locate live selects the same callsign on the live map when it is still flying.',
                        'Recordings are written by radar clients while they are open, at roughly one sample per aircraft per ten seconds, and are kept for seven days.',
                    ],
                ],
                [
                    'heading' => 'Live figures and the public status site',
                    'items' => [
                        'Small tiles on the scope show how many aircraft are flying, how many ATC positions are online and how many status records are open. Each tile opens a compact table, and the whole strip can be collapsed and reopened.',
                        '/status is a public status page: the radar state at the top, every open maintenance window, incident and degraded period below it, and the full resolved history.',
                        'Every record has a permanent reference of the form ATC24RDR-XXXXXXXX-XXXXXXX at /status/<reference>, with start, expected end, resolution time, affected systems and a timeline of updates.',
                        'Admin can publish a record, move it to monitoring, add a public note or mark it resolved. The maintenance switch opens and closes its own maintenance record automatically.',
                        'The status site and every record stay reachable during maintenance, and the maintenance screen links to them. Every PHP page now answers at a clean URL without .php in the address bar.',
                    ],
                ],
                [
                    'heading' => 'Brand and the rest of the radar',
                    'items' => [
                        'The ATC24 Radar logo is now used across the product: above the radar top bar, on sign-in, verification, release notes, admin, consent and every status page.',
                        'Charts, traffic, alerts, the ATIS auto selector, radar aids, emergency marks and the 7700 behaviour are unchanged by this release.',
                        'The build badge reads v6.1.8; the version still comes from inc/version.php.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.7',
            'date' => '18 November 2026',
            'title' => 'The ATIS auto selector now selects the approach runway',
            'summary' => 'Follow ATIS reads the arrival runway from the published report and selects that runway in the Approach Selector on its own, with the extended centerline and ILS cone following the report even when the ATIS chime is off.',
            'sections' => [
                [
                    'heading' => 'ATIS auto selector',
                    'items' => [
                        'A published "ARR RWY 25L" now ticks RWY 25L in the Approach Selector and draws its extended centerline and ILS cone automatically. A new report moves the selection to the new runway.',
                        'The previous build only reacted to the words ILS or VISUAL inside the report. Most fields publish just the departure/arrival runways and the weather, so the auto mode never selected anything and looked broken.',
                        'A visual/VFR report still hides the aids and an instrument report shows them, but a runway the controller ticks by hand always wins and keeps the lines on the scope.',
                        'The auto selector polls the published ATIS on its own every ten seconds, so it works with the ATIS chime turned off and without a claimed ATC position. The one-second chime poll still takes over while that is active.',
                        'A status line in the Approach Selector reports what the report selected, for example "ATIS AUTO IRFD - RWY 25L selected, ILS/APP lines shown", and runways selected from the report are marked ATIS in the list.',
                    ],
                ],
                [
                    'heading' => 'Aids, charts and the rest of the scope',
                    'items' => [
                        'The approach-aid master switches keep working exactly as before: turning an aid off in Settings keeps it off, whatever the report says.',
                        'The extended centreline, its distance ticks and the shaded ILS cone are unchanged, so a selected runway still reads the same on the scope.',
                        'Runway designators, charts, traffic, alerts and the rest of the radar are untouched by this release.',
                    ],
                ],
                [
                    'heading' => 'Release notes and version',
                    'items' => [
                        'The /update page carries these English notes and records a per-account read receipt for v6.1.7.',
                        'The build badge now reads v6.1.7; the version still comes from inc/version.php.',
                        'The existing radar, chart, zoom, session, maintenance, release-announcement and 7700 publishing behaviour is preserved.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.6',
            'date' => '18 November 2026',
            'title' => 'Approach-aid controls, admin aircraft images and a clearer ETA panel',
            'summary' => 'Approach centerlines and ILS cones can be controlled separately or follow the ATIS, admins can add airline and model-specific aircraft images, airline matching covers world carriers by ICAO/IATA/callsign, and the aircraft panel gains a cleaner ETA bar.',
            'sections' => [
                [
                    'heading' => 'Approach and ILS display controls',
                    'items' => [
                        'Settings -> Radar Aids now has separate Approach Centerlines and ILS Cones switches. Both are on by default, so the existing scope picture is unchanged for controllers who do not touch them.',
                        '"Follow ATIS" is on by default. A report that publishes an ILS, localizer, RNAV, RNP or instrument approach shows both aids; a visual/VFR report hides them. A report with no clear cue leaves the current setting alone.',
                        'The two master switches remain authoritative. Turning an aid off in Settings keeps it off regardless of the ATIS, and the choice is remembered in this browser, so the active runway picture stays under the controller\'s control.',
                    ],
                ],
                [
                    'heading' => 'Admin-managed aircraft images',
                    'items' => [
                        'Admin has a new Aircraft images card. Each entry is an airline, an optional aircraft model and a public image URL, with an optional credit line.',
                        'The airline can be entered as an ICAO code (THY), an IATA code (TK), a radio callsign (TURKISH) or the airline name. A blank model is the airline-wide image; a filled model is only used when the aircraft type matches.',
                        'When an aircraft is selected, its airline and model are matched against the library. The admin image is shown first; the existing manual type override and Wikipedia type photo remain the fallback when no library image matches.',
                        'The library is read through aircraft-images.php and refreshed every minute, so an admin change appears without a redeploy or a page reload.',
                    ],
                ],
                [
                    'heading' => 'World airline identities and logos',
                    'items' => [
                        'A global airline registry covers major world carriers that may not be flying in the current game session. Each record carries ICAO, IATA, radio callsign, name and common aliases.',
                        'Callsign and logo resolution now uses that registry, so a flight plan that only carries an ICAO prefix or a callsign still resolves to the right airline and logo.',
                        'Airline logos are used in more places: the scope data block, the aircraft panel, flight strips, and both the departure and arrival boards. The callsign stays fully readable beside each badge.',
                    ],
                ],
                [
                    'heading' => 'Aircraft panel ETA bar',
                    'items' => [
                        'The route-completion block now names the departure and arrival airports above the bar, so the airport identity is readable without decoding the four-letter codes.',
                        'A dedicated ETA line shows the estimated arrival clock and minutes remaining, alongside distance flown and distance remaining.',
                        'The marker is a single-colour UTF-8 aircraft glyph (✈) instead of a multicolour emoji: simpler, cleaner and consistent with the scope palette.',
                    ],
                ],
                [
                    'heading' => '7700 across every controller',
                    'items' => [
                        'A 7700 published by any controller continues to drive the red EM tag, the siren and the chat toast on every signed-in radar.',
                        'The Emergency & Traffic Center now also lists network 7700 marks with the callsign, the declaring controller and the time. The top-bar ALERTS count includes them, even when Alert Scope is set to Off.',
                        'The publishing controller still owns the mark and can clear it; other controllers see it until it is cleared or expires after 15 minutes.',
                    ],
                ],
                [
                    'heading' => 'Release notes and version',
                    'items' => [
                        'The /update page carries these English notes and records a per-account read receipt for v6.1.6.',
                        'The build badge now reads v6.1.6; the version still comes from inc/version.php.',
                        'The existing radar, chart, zoom, session, maintenance, release-announcement and 7700 publishing behaviour is preserved.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.5',
            'date' => '14 November 2026',
            'title' => 'Runway numbers on wide views, shorter ILS cones and operator Discord announcements',
            'summary' => 'Pavement runway numbers now stay visible on the wide ground view, the shaded ILS cone is shortened to 8 NM, maintenance posts a "radar back online" notice, and operators gain free-form announcements plus automatic critical-event alerts.',
            'sections' => [
                [
                    'heading' => 'Runway numbers and approach aids',
                    'items' => [
                        'Runway designators are no longer hidden by the old 8 NM view limit. They are painted while the field\'s pavement is still at least 220 px wide on screen, which is exactly the wide view where they were missing.',
                        'The numbers are still small pavement markings, rotated to each runway course and kept at a constant screen size. They redraw when a chart finishes loading, when the GROUND layer is toggled and when the scope zooms.',
                        'The shaded ILS localizer cone is shortened from 15 NM to 8 NM, so it no longer covers most of the approach view. The extended centreline, its 1 NM ticks and its distance labels still run the full 15 NM.',
                    ],
                ],
                [
                    'heading' => 'Radar status announcements',
                    'items' => [
                        'Turning maintenance off now posts a green "ATC24 Radar — back online" embed to the maintenance Discord channel and pings the Emergency / ATC24 Down role.',
                        'The restored notice includes the reopening time, how long maintenance lasted and the running version, so the channel has a matching close to every maintenance opening.',
                        'The maintenance card shows the last restored-notice time and delivery status next to the existing maintenance-notice status.',
                    ],
                ],
                [
                    'heading' => 'Operator announcements and critical events',
                    'items' => [
                        'Admin has a free-form operator announcement card. The message is posted to the announcements Discord channel in an English embed and pings the announcement role once.',
                        'The announcement form requires a deliberate confirmation before sending, is CSRF-protected and is limited to 1500 characters.',
                        'A controller-declared 7700 emergency is posted automatically to the same channel with callsign, declaring controller, ATC position, declaration time and expiry.',
                        'Routine traffic, position updates, traffic conflicts and runway incursions are deliberately not posted. Emergency alerts use a 15-minute per-callsign cooldown so a double click cannot spam the channel.',
                    ],
                ],
                [
                    'heading' => 'Release notes and version',
                    'items' => [
                        'The /update page carries these English notes and records a per-account read receipt for v6.1.5.',
                        'The build badge now reads v6.1.5; the version still comes from inc/version.php.',
                        'The existing radar, chart, zoom, session, maintenance and release-announcement behaviour is preserved.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.4',
            'date' => '14 November 2026',
            'title' => 'Pavement runway numbers, quieter charts, maintenance mode and Discord status',
            'summary' => 'Runway designators are now small pavement markings that stay out of the way on wide views, airport charts use a calmer slate palette, and operators gain maintenance mode plus one-click Discord status announcements.',
            'sections' => [
                [
                    'heading' => 'Runway designators and airport charts',
                    'items' => [
                        'Runway numbers are painted inside the runway threshold like real pavement markings, at a small constant screen size instead of giant labels floating over the airport.',
                        'Designators disappear when the view is wider than 8 NM, so the full-map view stays clean and traffic remains the priority.',
                        'The old neon pink and purple chart accents have been replaced with a muted slate-blue palette and softer lettering, keeping charts as reference detail behind the aircraft.',
                        'Chart labels now share the map scale when a hidden layer is first measured, which stops taxiway letters and designators from exploding in size after zooming.',
                    ],
                ],
                [
                    'heading' => 'Maintenance mode',
                    'items' => [
                        'Admin can enable or disable maintenance mode, enter a reason and set an estimated completion date from /admin.php.',
                        'While maintenance is active, every public page shows the maintenance screen at the URL the visitor requested. The browser address bar does not redirect to /maintenance.',
                        'Admin remains reachable, and disabling maintenance restores the requested pages immediately.',
                        'The maintenance screen shows the reason, estimated completion, start time and a safe retry action in English.',
                    ],
                ],
                [
                    'heading' => 'Discord status and release announcements',
                    'items' => [
                        'Enabling maintenance posts a structured English Discord embed with the reason and estimated completion, and pings the Emergency / ATC24 Down role.',
                        'Admin has a separate button to send or resend the maintenance notice intentionally, without spamming it on every settings save.',
                        'The admin panel can post the current v6.1.4 patch notes to the updates channel in a medium-length English embed and ping the update role.',
                        'A repeated release send asks for confirmation, so the announcement cannot go out twice by accident.',
                    ],
                ],
                [
                    'heading' => 'Release notes and version',
                    'items' => [
                        'The /update page carries these English notes and records a per-account read receipt for v6.1.4.',
                        'The build badge now reads v6.1.4; the version still comes from inc/version.php.',
                        'The existing radar, chart, zoom, session and admin behaviour is preserved.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.3',
            'date' => '14 November 2026',
            'title' => 'Charts, automatic taxiways, zoom limits and release notes',
            'summary' => 'Airport charts are easier to read, every taxiway overlay loads by itself, runway designators are painted at every threshold, the scope has safe zoom limits, and a new release-notes page tells you what changed before you fly.',
            'sections' => [
                [
                    'heading' => 'Approach Selector and airport charts',
                    'items' => [
                        'The published TAXIWAYS.svg overlay now loads automatically for every airport that ships one. Its checkbox is checked and locked, so there is no layer to remember before taxiing.',
                        'Taxiway centre lines use a sharp, high-contrast stroke, and taxiway letters are larger, heavier and haloed so they stay readable against the apron and the runway markings.',
                        'Approach and runway charts receive the same dark-map treatment as the ground chart: one-pixel non-scaling linework, visible pavement, and a brighter green 4 NM centreline.',
                        'Switching airports clears the previous field chart cleanly; reopening the same field no longer stacks duplicate overlays.',
                    ],
                ],
                [
                    'heading' => 'Runway designators at every threshold',
                    'items' => [
                        'Every runway end at every airport now has an automatic designator painted on the pavement: 07R, 25L, 33, and so on.',
                        'The numbers follow the runway\'s own inbound course, sit just inside the threshold, and keep a constant screen size while zooming.',
                        'A dark halo and heavy weight keep the designator readable over bright charts; leading zeroes are restored for two-digit runways.',
                        'The labels are independent of the selected airport and of the Approach Selector, so the whole scope is labelled at once.',
                    ],
                ],
                [
                    'heading' => 'Scope zoom limits',
                    'items' => [
                        'Mouse-wheel zoom-out stops at the fitted, full-map view. The scope cannot drift out into empty space beyond the map.',
                        'Zoom-in stops at a one-nautical-mile window, which is close enough to work a single aircraft and its data block without losing the surrounding picture.',
                        'The limits are enforced on the actual viewBox, so aircraft symbols, labels, range rings and chart lettering stay in step even when a wheel step is clipped.',
                    ],
                ],
                [
                    'heading' => 'Release notes and read receipts',
                    'items' => [
                        'A new /update page carries the English release notes for the current build and the releases before it.',
                        'If the current release has not been opened by this account, the radar redirects to /update before loading. Opening the page is enough to record it as read.',
                        'The "I\'ve read this - take me to the radar" button returns to the scope. The page will not appear again until a newer release is published.',
                        'A read receipt is stored per account, so reading the notes on one device clears the gate for that account, not for everybody.',
                        'The build badge now reads v6.1.3; the version still comes from inc/version.php.',
                    ],
                ],
            ],
        ],
        [
            'version' => '6.1.2',
            'date' => '14 November 2026',
            'title' => 'Discord sessions in admin and the build badge',
            'summary' => 'The admin panel gained a live Discord session overview with avatars, and the source-code link gained a version badge.',
            'sections' => [
                [
                    'heading' => 'Admin - Discord sessions',
                    'items' => [
                        'Accounts, active sessions, signed-in users and live users in the last two minutes are shown as separate counts.',
                        'Each row carries the Discord avatar, display name, username, Discord ID, Roblox name, LIVE/IDLE state and the number of active devices.',
                        'Expired and revoked sessions are excluded. Tokens, CSRF values and email addresses are never selected for the view.',
                        'The table is read-only and remains behind the admin password and Discord page guard.',
                    ],
                ],
                [
                    'heading' => 'Radar and speech',
                    'items' => [
                        'The source-code link now has a v6.1.2 build badge directly above it; the version is read from inc/version.php.',
                        'EXEC1F is spoken as Echo X-ray Echo Charlie one Foxtrot; IRFD reads Greater Rockford; A-B reads Alpha Bravo.',
                        'Frequencies read digit by digit with "decimal", and ATIS/WIND remain words instead of being spelled as codes.',
                    ],
                ],
            ],
        ],
    ];
}

/**
 * The release whose key is the running build. If a deployment bumps the
 * version before its note was added, the newest available note is used rather
 * than opening a blank page.
 *
 * @return array<string, mixed>|null
 */
function atasoft_latest_update(): ?array
{
    $releases = atasoft_update_releases();
    if (!$releases) {
        return null;
    }
    $version = atasoft_version();
    foreach ($releases as $release) {
        if ((string) ($release['version'] ?? '') === $version) {
            return $release;
        }
    }
    return $releases[0];
}

function atasoft_latest_update_key(): string
{
    $latest = atasoft_latest_update();
    return $latest ? (string) ($latest['version'] ?? '') : '';
}

/**
 * The receipt table is part of the auth-store migration, but an installation
 * that upgrades only the release-notes files must still work. Creating it here
 * is idempotent and keeps the /update gate independent of which inc/auth file
 * happened to be uploaded.
 */
function atasoft_updates_ensure_table(PDO $pdo): void
{
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS update_reads (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            update_key TEXT NOT NULL,
            read_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, update_key)
        )'
    );
}

function atasoft_update_is_read(int $userId, string $key): bool
{
    if ($userId <= 0 || $key === '') {
        return false;
    }
    try {
        $pdo = atasoft_auth_db();
        atasoft_updates_ensure_table($pdo);
        $stmt = $pdo->prepare(
            'SELECT 1 FROM update_reads WHERE user_id = ? AND update_key = ? LIMIT 1'
        );
        $stmt->execute([$userId, $key]);
        return (bool) $stmt->fetchColumn();
    } catch (Throwable $e) {
        // A broken receipt table must not lock a controller out of the radar.
        return true;
    }
}

function atasoft_update_mark_read(int $userId, string $key): bool
{
    if ($userId <= 0 || $key === '') {
        return false;
    }
    try {
        $pdo = atasoft_auth_db();
        atasoft_updates_ensure_table($pdo);
        $stmt = $pdo->prepare(
            'INSERT INTO update_reads (user_id, update_key, read_at) VALUES (?, ?, ?)
             ON CONFLICT(user_id, update_key) DO UPDATE SET read_at = excluded.read_at'
        );
        $stmt->execute([$userId, $key, time()]);
        return true;
    } catch (Throwable $e) {
        return false;
    }
}

/**
 * Does this signed-in account still owe the current release a visit?
 *
 * @param array<string, mixed>|null $user
 */
function atasoft_update_needs_ack(?array $user): bool
{
    if (!$user) {
        return false;
    }
    $userId = (int) ($user['id'] ?? 0);
    $key = atasoft_latest_update_key();
    if ($userId <= 0 || $key === '') {
        return false;
    }
    return !atasoft_update_is_read($userId, $key);
}
