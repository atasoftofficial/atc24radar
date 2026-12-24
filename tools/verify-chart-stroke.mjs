import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.3 ground split line-weight, live-traffic and input check.
//
// The old regression: chart lines were weighted in map units, so a zoomed view
// became a magenta slab, and the chart was painted on the radar. The 9.1.3
// contract is:
//
//   1. the web radar draws the clean gold radar chart (not the old magenta chart);
//   2. GROUND opens a split pane, not a modal or a separate page;
//   3. the shared ground page draws the clean chart + layout overlay + live
//      traffic, with fixed device-pixel strokes and screen-size labels;
//   4. LAYOUT hides only the overlay; both panes keep their own zoom/pan;
//   5. the Windows app embeds the same page and pushes the same traffic JSON
//      through WebView2, with a live Direct2D fallback.
//
// This reads the source the same way the other wiring checks do.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const ground = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js') + '\n' + read('public/assets/ground-view-page.css');
const split = read('src/groundView.js');
const main = radarSourceText();
const css = read('public/style.css');
const pages = cppSource('pages');
const radar = cppSource('radar');
const extras = read('desktop/src/extras.cpp');
const build = read('desktop/build.ps1');
const layoutData = read('desktop/src/layout_data.cpp');
const layoutHeader = read('desktop/src/layout_data.h');
const browser = read('desktop/src/browser.cpp');
const browserHeader = read('desktop/src/browser.h');
const app = cppSource('app');
const appHeader = read('desktop/src/app.h');
const shell = read('desktop/src/shell.cpp');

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
// 1. The shared ground page draws fixed, screen-space strokes
// ---------------------------------------------------------------------------
{
    ok(ground.includes('assets/maps/airport-layouts.json'),
        'the ground page does not fetch the shared layout JSON');
    ok(/Array\.isArray\(points\[0\]\)/.test(ground),
        'the ground page does not read the JSON [x, y] point pairs');
    ok(/item\.isArray\(\)/.test(layoutData),
        'the Windows loader does not read the JSON [x, y] point pairs');
    ok(/'vector-effect': 'non-scaling-stroke'|vector-effect: non-scaling-stroke/.test(ground),
        'chart paths are missing non-scaling-stroke (their weight would follow the zoom)');
    ok(/ground-label-inner/.test(ground) && /ground-gate-ring', r: '8\.5'/.test(ground) &&
        /ground-fuel-diamond/.test(ground) && /ground-hangar-box/.test(ground),
        'gate/fuel/hangar markers are not drawn at a fixed screen size');
    ok(ground.includes("'stroke-width': '2.3px'") && ground.includes("'stroke-width': '5px'") &&
        !ground.includes("'stroke-width': '0.8'") && /ground-taxiway/.test(ground) &&
        /'vector-effect': 'non-scaling-stroke'/.test(ground),
        'the taxiway-line stroke is not a fixed device-pixel width (or the overlay still repaints surfaces)');
    ok(!/getWorldUnitsPerPixel|groundCurrentZoom/.test(ground),
        'the ground page still weights a stroke from the map or panel zoom');
    ok(!/stroke-width[^\n]*(\$\{|zoom|scale)/i.test(ground),
        'a stroke width is still computed from a zoom or scale');
}

// ---------------------------------------------------------------------------
// 2. Labels are a fixed screen size and collide cleanly
// ---------------------------------------------------------------------------
{
    const labels = functionBody(ground, 'sizeLabels');
    ok(!!labels, 'sizeLabels() is gone');
    ok(/entry\.inner\.setAttribute\('transform', 'scale\(' \+ \(1 \/ pxPerUnit\)\.toFixed\(5\) \+ '\)'\)/.test(labels),
        'labels are not inverse-scaled to a fixed screen-pixel size');
    ok(/priorities = \{ runway: 7, taxiway: 6, apron: 5, building: 5, fuel: 4, hangar: 4, stand: 3 \}/.test(ground) &&
        /ground-label-taxiway/.test(ground) &&
        /#ground-layout-layer \.ground-label-taxiway text \{[^}]*font-weight: 500/.test(ground),
        'layout overlay does not draw the published runway/taxiway/gate labels with non-bold taxiway text');
    ok(/getBoundingClientRect/.test(labels), 'labels are not measured on screen');
    ok(/is-hidden/.test(labels), 'overlapping labels are not hidden');
    ok(/'wheel'/.test(ground) && /zoomBy|zoomAt/.test(ground),
        'the ground page has no wheel zoom');
    ok(/pointerdown/.test(ground) && /pointermove/.test(ground),
        'the ground page has no pointer pan');
}

// ---------------------------------------------------------------------------
// 3. The radar stays clean; GROUND toggles the split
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
    ok(/groundButton\.addEventListener\('click'[\s\S]{0,300}?toggleGroundView\(airportSelector\.value\)/.test(main),
        'the GROUND button does not toggle the split');
    ok(/id == 'groundview-button'[\s\S]{0,120}?openGroundView/.test(main),
        'the sidebar ground button does not open the split');
    ok(/import \{ openGroundView, refreshGroundView, toggleGroundView, updateGroundViewTraffic, closeGroundView, isGroundViewOpen, restoreGroundView \}/.test(main),
        'main.js does not import the split controller');
    ok(/updateGroundViewTraffic\(enrichedAircraftMap\);/.test(main),
        'the live snapshot is not pushed to the ground pane');
}

// ---------------------------------------------------------------------------
// 4. The split pane is not a modal; both sides stay interactive
// ---------------------------------------------------------------------------
{
    ok(/#ground-split\s*\{/.test(css) && /\.ground-split-frame\s*\{/.test(css) &&
        /body\.ground-split-open #svg-container\s*\{/.test(css),
        'the split pane has no left-radar/right-ground layout style');
    ok(split.includes("document.createElement('iframe')") && split.includes('public/ground-view.html') &&
        split.includes('embed=1') && split.includes('ground:ready') && split.includes('ground:close'),
        'the split controller does not embed the shared ground page');
    ok(split.includes('postMessage') && split.includes('updateGroundViewTraffic') &&
        split.includes('toggleGroundView') && split.includes('closeGroundView') &&
        split.includes('isGroundViewOpen'),
        'the split controller is missing the traffic/toggle/close contract');
    ok(split.includes('function applySplitWidths') && /radar\.style\.width = open \? radarVw : '100vw'/.test(split) &&
        split.includes('applySplitWidths();'),
        'closing the split does not restore the full-screen radar');
    ok(!/inert|aria-modal|role="dialog"|previousFocus|event\.key === 'Tab'/.test(split),
        'the split still locks the radar like a modal');
    ok(/Escape/.test(split) && /Escape/.test(ground),
        'the split cannot be closed with Escape');
    ok(ground.includes('ground-traffic-layer') && ground.includes('setTraffic') &&
        ground.includes('inverseWorld') && ground.includes('sizeTraffic') &&
        ground.includes('collideTrafficLabels') && ground.includes('LIVE'),
        'the ground page has no live traffic layer');
    ok(ground.includes('window.chrome') && ground.includes('window.addEventListener(\'message\'') &&
        ground.includes('ground:ready'),
        'the ground page does not accept the web/WebView2 traffic contract');
    ok(ground.includes('public/assets/radar-charts/') === false &&
        ground.includes('assets/radar-charts/') && /layoutVisible/.test(ground) &&
        /layoutLayer\.style\.display/.test(ground),
        'LAYOUT toggle or clean base layer is wrong in the shared ground page');
    ok(ground.includes('chart.radar') && ground.includes("postMessage('ground:close')") &&
        /Escape/.test(ground),
        'the shared ground page lacks the clean chart, Esc/CLOSE message or layout-only toggle');
}

// ---------------------------------------------------------------------------
// 5. Windows page 22 uses the same file, the same camera and live traffic
// ---------------------------------------------------------------------------
{
    ok(/App::drawGroundLayout\(Rect body\)/.test(pages),
        'the Windows ground page does not exist');
    ok(/findAirportLayout\(airport\)/.test(pages),
        'the Windows ground page does not read the shared layout');
    ok(/layoutViewX|layoutViewW/.test(pages) && /layout->viewW|layout->viewH/.test(pages),
        'the Windows ground page has no fitted camera');
    ok(radar.includes('ground_chart_data.h') && radar.includes('ground_chart_labels.h') &&
        radar.includes('drawGroundCharts') && /#FFD400|labelGold/.test(radar),
        'the Windows radar does not draw the clean gold chart again');
    ok(!/ground_chart_data\.h/.test(extras),
        'the extras page still includes the old chart header');
    ok(/layout_data\.cpp/.test(build) && /build-airport-layouts\.mjs/.test(build) &&
        /build-radar-charts\.mjs/.test(build) && /airport-layouts\.json/.test(build),
        'the Windows build does not generate, compile or copy the shared layout/radar charts');
    ok(pages.includes('browser.groundPageActive()') && pages.includes('browser.navigateGroundUrl(chartUrl)') &&
        pages.includes('browserViewRect = body.inset'),
        'the Direct2D fallback is not used when the ground page is not active');
    ok(pages.includes('snapshot()') && pages.includes('layout->hasWorld') &&
        pages.includes('shapeForType') && pages.includes('ui.glyph') &&
        pages.includes('LIVE TRAFFIC') && pages.includes('&v='),
        'the Windows fallback does not draw live traffic or version the page URL');
    ok(layoutHeader.includes('hasWorld') && layoutHeader.includes('worldA') &&
        layoutData.includes('value["chart"]["world"]'),
        'the Windows layout loader does not read chart.world');
    ok(browser.includes('WebMessageReceivedHandler') && browser.includes('AcceleratorKeyPressedHandler') &&
        browser.includes('WM_APP_BROWSER_CLOSE') && browser.includes('ground:close') &&
        browser.includes('PostWebMessageAsJson') && browser.includes('postTraffic') &&
        browserHeader.includes('void postTraffic(const std::string& json);'),
        'Windows ground view does not close through WebView2 Esc/CLOSE or push traffic');
    ok(app.includes('case WM_APP_BROWSER_CLOSE:') && /page == 22[\s\S]{0,120}nav:radar/.test(app) &&
        app.includes('nav:page:22') && app.includes('pushGroundTraffic') &&
        appHeader.includes('pushGroundTraffic') && appHeader.includes('groundTrafficPushAt') &&
        shell.includes('pushGroundTraffic(*snap)'),
        'Windows GROUND is not a split toggle with a live traffic push');
    ok(/MoveFocus\(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC\)/.test(browser),
        'shown WebView2 does not receive keyboard focus');
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-split checks)`);
