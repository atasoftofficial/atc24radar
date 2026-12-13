# Web -> C++ Port Parity (round 2)

Date: 2026-12-13. Scope: the traffic list, the runway queue, the trail and the
airspace boundaries. The web page is not embedded in the desktop app; every
item below has a native drawing/code path.

Status words: **PORT EDİLDİ**, **GEREKSİZ**, **SONRA**.

## Differences found: 22

| # | Web feature | C++ status | Where / why |
|---|---|---|---|
| 1 | Traffic urgency order: emergency, conflict, approach, descent, normal, ground | **PORT EDİLDİ** | `src/trafficRules.js` -> generated `desktop/src/traffic_rules.h`; `trafficList.js` and `runway_queue.cpp` read the same ranks. |
| 2 | Tie-break by conflict time, distance, callsign | **PORT EDİLDİ** | Native OPS TRAFFIC rows sort by rank, CPA time, distance, callsign. |
| 3 | Flight-kind filter (ARR / DEP / OVER) | **PORT EDİLDİ** | OPS -> TRAFFIC chips; meaning follows the selected field, like `filterTraffic()`. |
| 4 | Altitude-band filter (ground / low / mid / high / ultra) | **PORT EDİLDİ** | OPS -> TRAFFIC chips. |
| 5 | Airport filter | **PORT EDİLDİ** | `buildOpsTrafficRows()` applies the same `dep === field || arr === field` predicate; another field is selected on the scope, not by a URL value. |
| 6 | Free-text search and `tl_*` URL query filters | **GEREKSİZ** | URL query editing and deep-linking are browser navigation. The native scope already has a search box; the list filters the field it is showing. |
| 7 | Card fields: callsign, type, route, altitude, GS, heading, distance, trail age, trend | **PORT EDİLDİ** | `OpsTrafficRow` and the two-line TRAFFIC card. |
| 8 | Priority / conflict badge | **PORT EDİLDİ** | Native priority label and CPA; the list uses a 90 s / 40 NM linear CPA copy of `findConflicts()`. |
| 9 | Empty state | **PORT EDİLDİ** | "NO LIVE TRAFFIC IN THE CURRENT FEED." and "NO ROWS MATCH..." cards; the filtered count (`shown == 0`) also reaches the second card. |
| 10 | Stale-feed state | **PORT EDİLDİ** | Feed age over 15 s shows `FEED STALE Ns` and keeps the last good rows. |
| 11 | Row click selects the aircraft | **PORT EDİLDİ** | `hit(card, "ac:" + key)` opens the existing native aircraft panel. |
| 12 | Soft enter/leave row transition | **GEREKSİZ** | This is a DOM/CSS transition. The native renderer redraws the list atomically from the same snapshot; an exit animation would delay a safety row. |
| 13 | Multi-runway choice, wind priority, high->far / low->near, distance bands | **PORT EDİLDİ** | `src/runwayQueue.js` and `desktop/src/runway_queue.cpp` use the same `RUNWAY_RULES`. |
| 14 | Runway hysteresis: wind change, gain, 20 s dwell | **PORT EDİLDİ** | Native `Queue` keeps the assignment map and the same switch rule. |
| 15 | `RWY xx · #n/m` sequence | **PORT EDİLDİ** | OPS SEQUENCE RWY column and TRAFFIC card. |
| 16 | 3 NM / 1,000 ft same-runway warning | **PORT EDİLDİ** | Physical threshold-distance sort, then the shared separation test; native rows turn red with the reason. |
| 17 | One source for thresholds, centres, no-landing ends | **PORT EDİLDİ** | `tools/build-runway-data-cpp.mjs` reads `AirportInfo.js`, `RunwayThresholds.js`, `GroundOffsets.js`; `tools/build-traffic-rules-cpp.mjs` reads `src/trafficRules.js`. |
| 18 | ITRC thresholds without an AirportInfo record | **PORT EDİLDİ** | The generator derives ITRC's runway list from the same threshold table (48 thresholds, 21 airports). |
| 19 | IBAR has no usable runway | **SONRA** | Web also publishes `n/a`; there is no threshold to choose. The native table keeps the airport with zero runways instead of inventing one. |
| 20 | `/api/trails` history and 60 s fade | **PORT EDİLDİ** (previous round, verified) | `radar.cpp` uses the server trail plus a 60,000 ms fade; the fade now keeps the full 3000-point trail instead of a shorter tail. |
| 21 | Eight airspace boundaries after the step-8 deletion | **PORT EDİLDİ** (verified) | `map_data.h` has `BOUNDARY_COUNT = 8`; no `path58` / `path-izol-west` remains. |
| 22 | Shareable URL / browser history for filters | **GEREKSİZ** | No browser address bar in the native OPS surface; native selection is the scope state. |

## Shared rule set

* `src/trafficRules.js` is the only hand-written home for urgency ranks and
  runway numbers (`highAltitudeFt`, `lowAltitudeFt`, bands, wind tolerances,
  switch dwell, separation, approach bands, forget time).
* `tools/build-traffic-rules-cpp.mjs` generates `desktop/src/traffic_rules.h`.
* `tools/build-runway-data-cpp.mjs` generates `desktop/src/runway_data.h`
  (airports, runways, no-landing ends, thresholds, centre points).
* The browser imports the JS directly; C++ includes the generated headers.
  There is no second hand-written table.

## Checks run

```
node tools/verify-runway-queue.mjs     -> 34 checks, 0 failed
node tools/verify-traffic-list.mjs     -> 61 checks, 0 failed
node tools/verify-port-parity.mjs      -> 49 checks, 0 failed
powershell ... desktop/build.ps1 -Target app -> exit 0
ATC24Radar.exe                          -> alive after 5 s, then stopped
```

`tools/verify-port-parity.mjs` sends the same
`tools/fixtures/runway-parity.fixture` to `src/runwayQueue.js` and to the native
`Queue` through `desktop/tests/runway_parity_cli.cpp`. It compares airport,
runway, sequence, source and conflict flag line by line, runs a second snapshot
with a 100 s wind shift (hysteresis), and checks that the generated C++ headers
still carry the JS rule numbers and data counts.

The native GUI was started but not visually reviewed in this round; the window
and process stayed alive for the smoke test. The web page was not visually
reviewed either; only its pure traffic/runway tests and imports changed.

## Remaining open items

* IBAR: no published runway threshold, so no queue row. This is a data gap in
  the shared source, not a second native table.
* The native list deliberately has no free-text search or URL deep links.
* Visual review of OPS -> TRAFFIC and OPS -> SEQUENCE on a signed-in feed is
  still recommended.
