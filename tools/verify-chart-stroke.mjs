// ATASOFT: regression check for the chart line weight.
//
// WHAT WENT WRONG (the "the charts turned into a magenta slab" report)
// -------------------------------------------------------------------
// The ground chart's linework was weighted in MAP UNITS - the value of
// `getWorldUnitsPerPixel()` at the moment the chart was placed - and corrected
// again from a `document` `wheel` listener. Any zoom that did not come through
// the wheel (the toolbar buttons, a keyboard or pinch zoom, a fit, a panel
// resize that re-fits the scope) therefore left the chart at the weight of the
// previous view. Zoomed in twelve times, a line meant to be one pixel was
// twenty-two: every pink accent drowned its own shape and the runway, taxiways
// and apron merged into one solid magenta mass over the airport.
//
// WHAT IS CHECKED
// ---------------
// The weight is now a property of the drawing, not a number recomputed from the
// zoom, so the failure cannot come back by someone forgetting a refresh path:
//
//   1. every chart shape is given `non-scaling-stroke` with a fixed pixel
//      weight - the SVG keeps it at one screen pixel at every zoom;
//   2. nothing styles the chart from a `wheel` listener any more (that was both
//      the stale path and a listener leak: one more `document` listener per
//      airport switch, each holding a chart that was no longer on screen);
//   3. the one remaining zoom-dependent thing - lettering, which is a map-unit
//      font size - is refreshed by a single ticker that compares the chart's
//      on-screen scale, so it also works for a chart that was hidden when it
//      was loaded (the normal map-view case) and for zooms that never fire
//      `wheel`;
//   4. the pavement/ramp fills that keep the field readable are still applied,
//      and the pink accents are still the accent colour.
//
// main.js is browser code (it touches `document` at import time), so this reads
// the source the way the other wiring checks in this folder do, and asserts on
// the exact statements that carry the behaviour.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mainSrc = readFileSync(join(here, '..', 'src', 'main.js'), 'utf8');

const failures = [];
let checks = 0;

function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

/** The body of a top-level `function name(...) { ... }`, by brace matching. */
function functionBody(source, name) {
    const start = source.indexOf(`function ${name}(`);
    if (start < 0) return '';
    const open = source.indexOf('{', start);
    if (open < 0) return '';
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}') {
            depth--;
            if (depth === 0) return source.slice(open, i + 1);
        }
    }
    return '';
}

// ---------------------------------------------------------------------------
// 1. The line weight is device pixels, declared on the shapes themselves
// ---------------------------------------------------------------------------
{
    const styleChart = functionBody(mainSrc, 'applyChartMapStyle');
    ok(!!styleChart, 'applyChartMapStyle() is gone from main.js');

    ok(/setAttribute\('vector-effect',\s*'non-scaling-stroke'\)/.test(styleChart),
        'the chart shapes are not given non-scaling-stroke (their weight would follow the zoom again)');
    ok(/setAttribute\('stroke-width',\s*CHART_STROKE_PX\)/.test(styleChart),
        'the chart stroke is not the fixed CHART_STROKE_PX weight');
    ok(/const CHART_STROKE_PX = 1;/.test(mainSrc),
        'CHART_STROKE_PX is not a single screen pixel');
    ok(!/getWorldUnitsPerPixel\(\)/.test(styleChart),
        'the chart stroke is still derived from the map scale (a stale value floods the chart)');
    // The three colours that keep a chart readable on the dark map.
    ok(/CHART_PAVEMENT_FILL/.test(styleChart) && /CHART_RAMP_FILL/.test(styleChart),
        'the pavement/ramp fills are no longer applied');
    ok(/applyPinkChartAccents\(root\)/.test(styleChart),
        'the pink chart accents are no longer applied');
}

// ---------------------------------------------------------------------------
// 2. No chart styling hangs off a wheel listener
// ---------------------------------------------------------------------------
{
    ok(!/addEventListener\('wheel',\s*\(\)\s*=>\s*applyChartMapStyle/.test(mainSrc),
        'the chart is still re-styled from a wheel listener (stale weight on every other zoom, and one listener leak per airport switch)');
    // The ground PANEL has its own wheel zoom, and its own handler re-scales its
    // own lettering on the same gesture - that one is consistent by
    // construction, so it is excluded here. The map chart has no such pairing.
    const panelBody = functionBody(mainSrc, 'loadGroundChartSVG');
    const mapChartSource = panelBody ? mainSrc.split(panelBody).join('') : mainSrc;
    ok(!/addEventListener\('wheel',\s*\(\)\s*=>\s*applyChartLabelScale/.test(mapChartSource),
        'the map chart lettering is still re-scaled from a wheel listener only');
}

// ---------------------------------------------------------------------------
// 3. Lettering follows the actual on-screen scale, whatever changed it
// ---------------------------------------------------------------------------
{
    ok(/setInterval\(\(\) => refreshChartPresentation\(\),\s*CHART_PRESENTATION_TICK_MS\)/.test(mainSrc),
        'nothing refreshes the chart lettering when the view changes without a wheel');
    const tick = functionBody(mainSrc, 'refreshChartPresentation');
    ok(!!tick, 'refreshChartPresentation() is gone');
    ok(/isConnected/.test(tick),
        'the ticker does not notice that a chart has left the DOM (it would restyle a detached chart forever)');
    ok(/getScreenCTM/.test(tick),
        'the ticker does not measure the chart on screen');
    ok(/0\.02/.test(tick),
        'the ticker has no tolerance band (it would re-run the label pass several times a second)');
    ok(/applyChartLabelScale\(chart,\s*options\)/.test(tick),
        'the ticker never applies the label scale');
    // ATASOFT: every field's chart is on the map at once, so the ticker keeps a
    // REGISTRY and measures the shared world scale once (see mountGroundChart).
    ok(/const chartScaleTargets = new Map\(\);/.test(mainSrc),
        'the ticker keeps no registry of the mounted charts');
    ok(/for \(const chart of chartScaleTargets\.keys\(\)\)/.test(tick),
        'the ticker does not walk the mounted charts (only one of them would be rescaled)');
    ok(/for \(const \[chart, options\] of chartScaleTargets\)/.test(tick),
        'the ticker drops the per-chart label band (the taxiway lettering would shrink)');
    ok(/chartScaleTargets\.delete\(chart\)/.test(tick),
        'a chart that left the DOM is never dropped from the registry (the registry grows forever)');
    ok(/chartScaleTargets\.set\(chartEl, options\)/.test(functionBody(mainSrc, 'setActiveChartSvg')),
        'a newly placed chart is not handed to the ticker');
    // Placed, styled, then registered - a chart must not be registered before
    // its lettering exists in its final form.
    const placed = mainSrc.indexOf('applyChartMapStyle(chart);');
    const registered = mainSrc.indexOf('setActiveChartSvg(chart);');
    ok(placed > 0 && registered > placed,
        'the chart is registered with the ticker before it is styled');
}

// ---------------------------------------------------------------------------
// 4. The ground panel chart is not re-weighted per wheel step either
// ---------------------------------------------------------------------------
{
    const panel = functionBody(mainSrc, 'loadGroundChartSVG');
    ok(!!panel, 'loadGroundChartSVG() is gone');
    // Its taxiway lines are weighted from the panel zoom; that zoom only ever
    // changes on the panel's own wheel handler, and the two are updated
    // together, so this one is allowed to stay - but it must not use the map's
    // scale (a different coordinate system, which is what made the panel and
    // the map disagree).
    ok(!/getWorldUnitsPerPixel\(\)/.test(panel),
        'the ground panel weights its chart with the map scale');
}

// ---------------------------------------------------------------------------
// 5. Every field's chart is on the map, not just the open one
//
// The reported "I have to select an airport to see its pavement", and with it a
// chart that was re-fetched, re-parsed and re-appended on every switch (through
// `boundaries-svg.innerHTML +=`, which re-serialises the whole world map).
// ---------------------------------------------------------------------------
{
    ok(/let groundViewVisible = true;/.test(mainSrc),
        'the ground charts do not start visible (the whole point is not having to press GROUND or pick a field)');

    const mount = functionBody(mainSrc, 'mountGroundChart');
    ok(!!mount, 'mountGroundChart() is gone');
    // One id per field, so nothing is looked up as "the last svg appended".
    ok(/chart\.setAttribute\('id', `groundview-svg-\$\{folder\}`\)/.test(mount),
        'the mounted chart has no per-field id');
    ok(/chart\.dataset\.groundChart = folder;/.test(mount),
        'the mounted chart is not marked as a ground chart');
    ok(/groundChartElements\.set\(folder, chart\)/.test(mount),
        'the mounted chart is not registered (it could never be hidden or rescaled)');
    ok(/chartOffsetTransform\(folder\)/.test(mount),
        'the chart correction of its own field is not applied (the chart would sit off the pavement)');

    // A field is mounted ONCE: a second request returns the mounted element.
    const ensure = functionBody(mainSrc, 'ensureGroundChart');
    ok(/if \(mounted\) return Promise\.resolve\(mounted\);/.test(ensure),
        'a field already on the map is fetched and parsed again on every airport switch');
    ok(/if \(groundChartPending\.has\(icao\)\) return groundChartPending\.get\(icao\);/.test(ensure),
        'two calls can parse the same chart at once');

    // The rest of the world arrives on a stagger, nearest first.
    const all = functionBody(mainSrc, 'mountAllGroundCharts');
    ok(/fields\.sort\(\(a, b\) => distance\(a\) - distance\(b\)\)/.test(all),
        'the charts arrive in an arbitrary order instead of nearest-first');
    ok(/setTimeout\(step, GROUND_CHART_STAGGER_MS\)/.test(all),
        'every chart is parsed in one frame (the scope stalls on 1.3 MB of drawing)');

    // Opening an airport mounts nothing and never rewrites the map layer.
    const load = functionBody(mainSrc, 'loadAirportData');
    ok(/ensureGroundChart\(folder\);/.test(load) && /mountAllGroundCharts\(folder\);/.test(load),
        'opening a field does not make sure its chart is on the map');
    ok(!/innerHTML \+=/.test(load),
        'opening a field still re-serialises the whole map layer to place one chart');
    ok(!/remove\(\)/.test(load),
        'opening a field removes the charts already on the map');

    // GROUND shows/hides them all together.
    const visibility = functionBody(mainSrc, 'applyGroundChartVisibility');
    ok(/for \(const chart of groundChartElements\.values\(\)\)/.test(visibility),
        'GROUND does not reach every mounted chart');
    ok(/applyGroundChartVisibility\(\);/.test(functionBody(mainSrc, 'runOnMapLoad')),
        'the charts and the GROUND button disagree at startup');
    ok(/groundViewVisible = !groundViewVisible;[\s\S]{0,400}?applyGroundChartVisibility\(\);/.test(mainSrc),
        'the GROUND button no longer toggles the whole chart layer');

    // The only per-field drawings left are the approach line and its charts.
    ok(!/loadAirportData[\s\S]{0,600}?loadApproachSVG\(/.test(mainSrc),
        'an airport switch draws its approach charts straight from the mapping path');
    ok(/function addAirportChart\(/.test(mainSrc),
        'the per-field approach chart path is gone (approach charts must still follow the selected field)');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} checks)`);
