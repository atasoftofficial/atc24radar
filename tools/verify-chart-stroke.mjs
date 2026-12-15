// ATASOFT 9.1.2 ground view line-weight and input check.
//
// The old regression: chart lines were weighted in map units, so a zoomed view
// became a magenta slab, and the chart was painted on the radar. The 9.1.2
// contract is:
//
//   1. the web radar draws the clean gold radar chart (not the old magenta chart);
//   2. the separate ground view draws the clean chart + shared layout overlay;
//   3. its strokes use `non-scaling-stroke` and fixed device-pixel widths;
//   4. labels use a fixed screen size and hide when they collide;
//   5. LAYOUT hides only the overlay, input/ESC/focus stay inside the view;
//   6. the Windows app reads the same JSON, draws the clean chart on the radar
//      and uses WebView2 alone for the ground page (no double layer).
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
    ok(ground.includes("'stroke-width': '1.35'") && !ground.includes("'stroke-width': '0.8'") &&
        /ground-taxiway/.test(ground),
        'the taxiway-line stroke is not a fixed device-pixel width (or the overlay still repaints surfaces)');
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
    ok(/MARKER_PRIORITY/.test(ground) && !/text\.style\.fontSize = `\$\{LABEL_PX/.test(ground) &&
        !/text\.textContent = label\.text/.test(ground),
        'layout overlay still duplicates chart label text instead of drawing markers only');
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
    ok(/let groundViewVisible = true;/.test(main),
        'the radar does not start with its clean radar chart visible');
    const load = functionBody(main, 'loadAirportData');
    ok(!!load, 'loadAirportData() is gone');
    ok(/refreshGroundView\(folder\);/.test(load),
        'opening a field does not refresh the open ground view');
    ok(/ensureGroundChart\(folder\);/.test(load) && /mountAllGroundCharts\(folder\);/.test(load),
        'opening a field does not mount the clean radar chart on the radar');
    ok(/import \{ RadarChartPlacements \}/.test(main) && /mountRadarChart\(/.test(main) &&
        /radar-charts/.test(main) && /dataset\.groundChart/.test(main),
        'the radar chart image is not mounted from RadarChartPlacements/radar-charts');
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
    ok(/isolatedEvents/.test(ground) && /stopPropagation\(\)/.test(ground),
        'ground view input can leak to the radar underneath');
    ok(/previousFocus/.test(ground) && /event\.key === 'Tab'/.test(ground),
        'ground view does not trap or restore keyboard focus');
    ok(ground.includes('public/assets/radar-charts/') && /layoutVisible/.test(ground) &&
        /state\.layoutLayer\.style\.display/.test(ground),
        'LAYOUT toggle or clean base layer is wrong in the web ground view');
    const desktopView = read('public/ground-view.html');
    ok(desktopView.includes('assets/radar-charts/') && desktopView.includes('chart.radar') &&
        desktopView.includes("postMessage('ground:close')") && /Escape/.test(desktopView) &&
        desktopView.includes('layoutLayer.style.display'),
        'standalone ground view lacks clean chart, Esc/CLOSE message or layout-only toggle');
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
    ok(radar.includes('ground_chart_data.h') && radar.includes('ground_chart_labels.h') &&
        radar.includes('drawGroundCharts') && /#FFD400|labelGold/.test(read('desktop/src/radar.cpp')),
        'the Windows radar does not draw the clean gold chart again');
    ok(!/ground_chart_data\.h/.test(extras),
        'the extras page still includes the old chart header');
    ok(/layout_data\.cpp/.test(build) && /build-airport-layouts\.mjs/.test(build) &&
        /build-radar-charts\.mjs/.test(build) && /airport-layouts\.json/.test(build),
        'the Windows build does not generate, compile or copy the shared layout/radar charts');
    ok(/if \(!browser\.ready\(\)\)/.test(pages) && pages.includes('browserViewRect = body.inset'),
        'the Direct2D fallback is not skipped while WebView2 is active (double layer)');
    const browser = read('desktop/src/browser.cpp');
    const app = read('desktop/src/app.cpp');
    ok(browser.includes('WebMessageReceivedHandler') && browser.includes('AcceleratorKeyPressedHandler') &&
        browser.includes('WM_APP_BROWSER_CLOSE') && browser.includes('ground:close') &&
        app.includes('case WM_APP_BROWSER_CLOSE:') && /page == 22[\s\S]{0,120}nav:radar/.test(app),
        'Windows ground view does not close through WebView2 Esc/CLOSE message');
    ok(/MoveFocus\(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC\)/.test(browser),
        'shown WebView2 does not receive keyboard focus');
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-view checks)`);
