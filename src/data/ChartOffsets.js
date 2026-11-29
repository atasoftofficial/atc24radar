// ATASOFT: per-airport world-space correction for the published charts.
//
// WHY: every chart in public/assets/maps/<ICAO>/ (the ground chart and the
// approach charts) is hand-drawn, and its drawn runways end up a little off
// the pavement the aircraft in the live feed actually use. Measured against
// real take-off/landing rolls recorded in cache/trails.json, an airport with
// an entry here is drawn that many world units away from where it should be.
// 1 world unit = 183.7 ft (see NM_TO_UNITS in src/main.js), so a value of
// 0.9 is roughly 165 ft.
//
// HOW IT IS USED - one source of truth, so the chart and the app never drift
// apart again:
//   - src/main.js shifts both the ground chart and the approach charts by
//     (x, y) when it places them on the map, and
//   - tools/build-runway-thresholds.mjs adds the same (x, y) when it derives
//     the runway thresholds from those same charts, so RunwayThresholds.js
//     (the app's own "APP line") moves with them.
//
// To re-measure: fit a line through the ground-track points of aircraft that
// are rolling on the runway (cache/trails.json, on-ground flag set, fast and
// straight) and take the offset to the chart's own centreline.
//
// Airports not listed here are used exactly as drawn.
export default {
    // RWY 11/29 sits ~165 ft south-west of where the charts draw it: measured
    // from two consecutive departures that rolled along the real centreline
    // (both agreed to within 0.01 world units). 15/33 rides along with it,
    // since the whole chart is one rigid drawing.
    "IPPH": { x: -0.32, y: 0.83 }
};
