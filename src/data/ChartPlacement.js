// ATASOFT: where each chart is placed on the shared world map.
//
// WHY THIS FILE EXISTS: the charts in public/assets/maps/<ICAO>/ are drawings
// of a real airport, and a drawing can sit a little off the pavement the
// aircraft in the live feed actually use. The rule this project follows is
// that the ARTWORK IS NEVER EDITED to fix that - the correction lives here, as
// data, and is applied by whoever places the chart. Two things read it:
//   - src/main.js, when it puts a chart on the map or in the ground panel
//   - tools/build-runway-thresholds.mjs, which derives the app's own runway
//     lines from those same charts, so the lines and the picture cannot drift
//     apart (both add exactly the same numbers).
//
// HOW A PLACEMENT IS MEASURED: the guide's method (Zedruc, "How To Align
// Airport Layouts") - pick two reference points far apart (opposite runway
// thresholds work best), measure them on the chart and in the world, and take
//   R = d_chart / d_game        (how much bigger the chart is than the world)
//   rotation = the angle between the two reference vectors
//   offset   = what lands one reference point exactly on its world position
// Tools for this live in tools/: measure-chart-runways.mjs compares a chart's
// drawn runways with the app's own runway lines, and
// build-chart-from-published.mjs rebuilds a chart from the published artwork
// with its placement baked in (that chart is self-contained and needs no entry
// here - see its own header comment).
//
// Shape: "ICAO": { ground: {...}, approach: {...} }, each entry
//   { x, y }                          - a plain translation, or
//   { x, y, s, rot }                  - translate + scale + rotate (degrees)
// applied in that order: translate(x,y) scale(s) rotate(rot).
// A missing entry means "use the chart exactly as drawn".
export default {
    // Nothing yet, and that is deliberate: IPPH's ground chart carries its
    // measured placement in its own artwork (build-chart-from-published.mjs
    // bakes it into <g id="ipph-ground-chart">), and the approach charts carry
    // a per-RUNWAY shift on one centreline group each - which is not something
    // this file can express, because an entry here moves the whole chart.
    //
    // Measured placement, for reference (tools/measure-chart-runways.mjs):
    //   IPPH ground chart, if it were placed from data instead of baked in:
    //     { s: 0.155941, rot: 89.8896, x: 204.1226, y: -221.4576 }
    //   ITKO / IRFD ground charts need nothing at all - they are already on
    //   their runways to within 2-6 ft (see the tool's output for the field).
};

// ATASOFT: where the RUNWAY itself has to move inside a chart, that belongs to
// the artwork, not here: tools/apply-runway-offsets.mjs puts a
// data-rwy-offset + translate on just that runway's centreline group, and both
// the app and tools/build-runway-thresholds.mjs read that transform, so the
// picture and the app's own runway line move together. Moving it out of the
// drawing would have to be per-runway data (an entry here is per chart), and
// getting that wrong silently shifts every other runway on the field.
