// ATASOFT 9.1.0 ground view line-weight check.
//
// The old regression: chart lines were weighted in map units, so a zoomed view
// became a magenta slab, and the chart was painted on the radar. The 9.1.0
// contract is different:
//
//   1. the radar draws no ground chart at all;
//   2. the separate ground view draws the published layout from the shared JSON;
//   3. its strokes use `non-scaling-stroke` and fixed device-pixel widths;
//   4. labels use a fixed screen size and hide when they collide;
//   5. the Windows app reads the same JSON and draws the layout on page 22.
//
// This reads the source the same way the other wiring checks do.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const ground = read('src/groundView.js');
const main = read('src/main.js');
const css = read('public/style.css');
const pages = read('desktop/src/pages.cpp');
const radar = read('desktop/src/radar.cpp');
const extras = read('desktop/src/extras.cpp');
const build = read('desktop/build.ps1');
const layoutData = read('desktop/src/layout_data.cpp');

let checks = 0;
const failures = [];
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
// 1. The ground view draws fixed, screen-space strokes
// ---------------------------------------------------------------------------
{
    ok(ground.includes("public/assets/maps/airport-layouts.json"),
        'the ground view does not fetch the shared layout JSON');
    ok(/Array\.isArray\(points\[0\]\)/.test(ground),
        'the ground view does not read the JSON [x, y] point pairs');
    ok(/item\.isArray\(\)/.test(layoutData),
        'the Windows loader does not read the JSON [x, y] point pairs');
    ok((ground.match(/'vector-effect': 'non-scaling-stroke'/g) || []).length >= 1,
        'chart paths are missing non-scaling-stroke (their weight would follow the zoom)');
    ok(/ground-label-inner/.test(ground) && /r: '2\.6'/.test(ground),
        'gate/fuel/hangar markers are not drawn at a fixed screen size');
    ok(ground.includes("'stroke-width': '0.8'") && ground.includes("'stroke-width': '1.35'"),
        'the pavement/apron/taxiway strokes are not fixed device-pixel widths');
    ok(!/getWorldUnitsPerPixel|groundCurrentZoom/.test(ground),
        'the ground view still weights a stroke from the map or panel zoom');
    ok(!/stroke-width[^\n]*(\$\{|zoom|scale)/i.test(ground),
        'a stroke width is still computed from a zoom or scale');
}

// ---------------------------------------------------------------------------
// 2. Labels are a fixed screen size and collide cleanly
// ---------------------------------------------------------------------------
{
    const labels = functionBody(ground, 'sizeLabelsAndCollide');
    ok(!!labels, 'sizeLabelsAndCollide() is gone');
    ok(/entry\.inner\.setAttribute\('transform', `scale\(\$\{\(1 \/ pxPerUnit\)\.toFixed\(5\)\}\)`\)/.test(labels),
        'labels are not inverse-scaled to a fixed screen-pixel size');
    ok(/text\.style\.fontSize = `\$\{LABEL_PX\[kind\]\}px`/.test(ground),
        'label text does not declare its pixel size at draw time');
    ok(/getBoundingClientRect/.test(labels), 'labels are not measured on screen');
    ok(/is-hidden/.test(labels), 'overlapping labels are not hidden');
    ok(/'wheel'/.test(ground) && /zoomAt/.test(ground),
        'the ground view has no wheel zoom');
    ok(/pointerdown/.test(ground) && /pointermove/.test(ground),
        'the ground view has no pointer pan');
}

// ---------------------------------------------------------------------------
// 3. The radar stays clean; GROUND is the separate overlay
// ---------------------------------------------------------------------------
{
    ok(/let groundViewVisible = false;/.test(main),
        'the radar still starts with a ground chart layer visible');
    const load = functionBody(main, 'loadAirportData');
    ok(!!load, 'loadAirportData() is gone');
    ok(/refreshGroundView\(folder\);/.test(load),
        'opening a field does not refresh the open ground view');
    ok(!/ensureGroundChart\(|mountAllGroundCharts\(/.test(load),
        'opening a field still mounts a chart on the radar');
    ok(/groundButton\.addEventListener\('click'[\s\S]{0,300}?openGroundView\(airportSelector\.value\)/.test(main),
        'the GROUND button does not open the separate view');
    ok(/id == 'groundview-button'[\s\S]{0,120}?openGroundView/.test(main),
        'the sidebar ground button does not open the separate view');
    ok(/import \{ openGroundView, refreshGroundView \}/.test(main),
        'main.js does not import the ground view');
}

// ---------------------------------------------------------------------------
// 4. The overlay has its own unobstructed stage
// ---------------------------------------------------------------------------
{
    ok(/\.ground-view-overlay\s*\{/.test(css) && /\.ground-view-stage\s*\{/.test(css) &&
        /\.ground-view-svg\s*\{/.test(css),
        'the ground view overlay has no full-screen stage style');
    ok(/#ground-view-overlay/.test(ground) || /ground-view-overlay/.test(ground),
        'the ground view does not build its own overlay');
    ok(/role.*dialog|aria-modal/.test(ground),
        'the ground view is not an accessible dialog');
    ok(/Escape/.test(ground) && /closeGroundView/.test(ground),
        'the ground view cannot be closed with Escape');
}

// ---------------------------------------------------------------------------
// 5. Windows page 22 uses the same file and the same camera
// ---------------------------------------------------------------------------
{
    ok(/App::drawGroundLayout\(Rect body\)/.test(pages),
        'the Windows ground page does not exist');
    ok(/findAirportLayout\(airport\)/.test(pages),
        'the Windows ground page does not read the shared layout');
    ok(/layoutViewX|layoutViewW/.test(pages) && /layout->viewW|layout->viewH/.test(pages),
        'the Windows ground page has no fitted camera');
    ok(!/ground_chart_data\.h|drawGroundCharts/.test(radar),
        'the radar still includes the old chart header or draws its charts');
    ok(!/ground_chart_data\.h/.test(extras),
        'the extras page still includes the old chart header');
    ok(/layout_data\.cpp/.test(build) && /build-airport-layouts\.mjs/.test(build) &&
        /airport-layouts\.json/.test(build),
        'the Windows build does not generate, compile or copy the shared layout');
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-view checks)`);
