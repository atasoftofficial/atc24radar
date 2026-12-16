// ATASOFT 9.1.3 ground split parity check.
//
// The request: the ground view is a split screen on web and Windows, both
// sides live, both with their own zoom/pan, one button to open/close it, and
// closing restores the old full-screen radar. The existing charts, layers,
// colours and airport surfaces must stay. This test reads the wiring:
//
//   1. web: #ground-split + iframe of public/ground-view.html, radar 50vw,
//      live snapshot posted into the pane, GROUND toggles, CLOSE/Esc restores;
//   2. shared page: clean chart + layout overlay + live traffic, own zoom/pan,
//      LAYOUT hides only the overlay, embed mode offsets the toolbar;
//   3. Windows: page 22 is a split toggle, WebView2 embeds the same page,
//      PostWebMessageAsJson pushes the same traffic JSON, Direct2D fallback
//      draws live traffic from chart.world;
//   4. aircraft glyphs: web 1.0/0.65 matches desktop 1.0f/0.65f, counter-scaled.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const split = read('src/groundView.js');
const main = read('src/main.js');
const css = read('public/style.css');
const page = read('public/ground-view.html');
const pages = read('desktop/src/pages.cpp');
const app = read('desktop/src/app.cpp');
const appHeader = read('desktop/src/app.h');
const shell = read('desktop/src/shell.cpp');
const browser = read('desktop/src/browser.cpp');
const browserHeader = read('desktop/src/browser.h');
const layoutHeader = read('desktop/src/layout_data.h');
const layoutSource = read('desktop/src/layout_data.cpp');
const radar = read('desktop/src/radar.cpp');
const common = read('desktop/src/common.h');
const version = read('inc/version.php');
const updates = read('inc/updates.php');
const htaccess = read('.htaccess');
const browserUrl = read('desktop/src/browser_url.cpp');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// 1. Web split.
ok(split.includes("document.createElement('iframe')") && split.includes('public/ground-view.html') &&
    split.includes('embed=1'), 'web split does not embed the shared ground page');
ok(split.includes("radar.style.width = '50vw'") && split.includes("radar.style.width = '100vw'"),
    'web split does not keep the radar at 50vw and restore 100vw');
ok(split.includes('toggleGroundView') && split.includes('closeGroundView') &&
    split.includes('isGroundViewOpen'), 'web split has no toggle/close API');
ok(split.includes('updateGroundViewTraffic') && split.includes('postMessage') &&
    split.includes('ground:ready') && split.includes('ground:close'),
    'web split does not push traffic or handle ready/close');
ok(split.includes('closeSideDisplay') && split.includes("sideDisplay.style.width = '0'"),
    'web split does not close the side display before opening');
ok(!/inert|aria-modal|role="dialog"|previousFocus|event\.key === 'Tab'/.test(split),
    'web split still behaves like a modal');
ok(/groundButton\.addEventListener\('click'[\s\S]{0,300}?toggleGroundView\(airportSelector\.value\)/.test(main),
    'GROUND button does not toggle the split');
ok(/updateGroundViewTraffic\(enrichedAircraftMap\);/.test(main),
    'the live snapshot is not sent to the split');
ok(/if \(isGroundViewOpen\(\)\) closeGroundView\(\);/.test(main),
    'opening the side display does not close the split');
ok(/#ground-split\s*\{/.test(css) && /\.ground-split-frame\s*\{/.test(css) &&
    /body\.ground-split-open #svg-container\s*\{/.test(css),
    'split pane CSS is missing');
ok(split.includes('syncPaneBounds') && split.includes('pane.style.top') &&
    split.includes("getElementById('top-bar')") && split.includes("addEventListener('resize', syncPaneBounds)"),
    'web split pane is not kept below the host top bar');
ok(/<Files "ground-view\.html">[\s\S]*?X-Frame-Options "SAMEORIGIN"/.test(htaccess) &&
    /<Files "ground-view\.html">[\s\S]*?frame-ancestors 'self'/.test(htaccess),
    'ground-view.html is still blocked from the same-origin split iframe');
ok(!/\.ground-view-overlay\s*\{/.test(css), 'dead modal CSS is still shipped');
ok(/@media \(max-width: 900px\)[\s\S]{0,200}#ground-split \{ width: 100vw; \}/.test(css),
    'split has no narrow-screen full-width fallback');

// 2. Shared ground page.
ok(page.includes('ground-chart-base') && page.includes('ground-chart-image') &&
    page.includes("id: 'ground-layout-layer'") && page.includes('LAYOUT: ON'),
    'shared page lost the clean chart or layout overlay');
ok(page.includes('taxiwayLines') && page.includes('labels'),
    'shared page lost the taxiway/label overlay');
ok(page.includes('ground-chart-base') && page.includes('ground-chart-image'),
    'shared page lost the clean concrete/asphalt chart base');
ok(JSON.parse(read('public/assets/maps/airport-layouts.json')).airports.IRFD.elements.aprons.length > 0 &&
    JSON.parse(read('public/assets/maps/airport-layouts.json')).airports.IRFD.elements.pavements.length > 0,
    'layout JSON lost apron/pavement geometry');
ok(page.includes('ground-traffic-layer') && page.includes('setTraffic') &&
    page.includes('inverseWorld') && page.includes('sizeTraffic') &&
    page.includes('collideTrafficLabels') && page.includes('LIVE'),
    'shared page has no live traffic layer');
ok(page.includes('callsign') && page.includes('altitude') && page.includes('ground') &&
    page.includes('emergency'), 'traffic payload fields are missing');
ok(page.includes('labelRight') && page.includes("'text-anchor'") && page.includes('labelDX'),
    'traffic labels are not edge-aware');
ok(page.includes('window.chrome') && page.includes("window.addEventListener('message'") &&
    page.includes('ground:ready') && page.includes('ground:close'),
    'shared page does not accept web/WebView2 messages');
ok(page.includes('body.embed #bar { top: 10px; }') &&
    page.includes('body.embed #stage { top: 62px; }'),
    'embed mode does not use the iframe-relative toolbar inset');
ok(page.includes("'wheel'") && page.includes('pointerdown') && page.includes('pointermove') &&
    page.includes('zoomBy'), 'shared page has no own zoom/pan');
ok(page.includes('0.18') && page.includes('9'), 'shared page zoom limits changed');
ok(page.includes('layoutVisible') && page.includes('layoutLayer.style.display'),
    'LAYOUT does not hide only the overlay');
ok(page.includes('chart.radar') && page.includes('assets/radar-charts/'),
    'shared page does not use the clean radar chart');

// 3. Windows split + live traffic.
ok(app.includes('if (id == "nav:page:22")') && app.includes('handleAction("nav:radar")'),
    'Windows GROUND is not a split toggle');
ok(app.includes('if (page == 22) { split = true; pageOnly = false; }') &&
    app.includes('if (page == 22 && pageOnly) { pageOnly = false; split = true; }'),
    'Windows PAGE mode can hide the airspace scope on page 22');
ok(/if \(id == "nav:page:22"\)[\s\S]{0,700}?splitRatio = 0\.5f;/.test(app) &&
    /if \(page == 22\) splitRatio = 0\.5f;/.test(app) &&
    /if \(id == "nav:mode:split"\)[\s\S]{0,140}?if \(page == 22\) splitRatio = 0\.5f;/.test(app) &&
    shell.includes('contentRect.w * splitRatio'),
    'Windows ground split does not open at the 50/50 web ratio');
ok(app.includes('void App::pushGroundTraffic(const Snapshot& snap)') &&
    appHeader.includes('void pushGroundTraffic(const Snapshot& snap);') &&
    appHeader.includes('groundTrafficPushAt') && appHeader.includes('groundTrafficDataAt'),
    'Windows has no live traffic push');
ok(app.includes('browser.postTraffic(json.str())') && app.includes('jsonEscapeText'),
    'Windows does not serialise the traffic JSON');
ok(shell.includes('if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);'),
    'Windows draw loop does not push traffic on page 22');
ok(browser.includes('PostWebMessageAsJson') && browser.includes('void AtcBrowser::Impl::postTraffic') &&
    browserHeader.includes('void postTraffic(const std::string& json);'),
    'WebView2 does not receive the traffic JSON');
ok(browser.includes('ground:ready') && browser.includes('postReady') &&
    browserHeader.includes('WM_APP_BROWSER_READY') && app.includes('case WM_APP_BROWSER_READY:'),
    'Windows ignores the ground page ready handshake');
ok(pages.includes('ground-view.html?icao=') && pages.includes('&v=') &&
    pages.includes('browserViewRect = body.inset'),
    'Windows does not embed the versioned shared ground page');
ok(pages.includes('snapshot()') && pages.includes('layout->hasWorld') &&
    pages.includes('groundShapeForType') && pages.includes('ui.glyph') &&
    pages.includes('LIVE TRAFFIC') && pages.includes('NO TRAFFIC MAP'),
    'Direct2D fallback has no live traffic or no-map state');
ok(layoutHeader.includes('hasWorld') && layoutHeader.includes('worldA') &&
    layoutSource.includes('value["chart"]["world"]'),
    'layout loader does not read chart.world');
ok(pages.includes('browser.groundPageActive() && !browserOverlayOpen()') &&
    pages.includes('browser.navigateGroundUrl(chartUrl)') &&
    !pages.includes('if (!browser.ready())'),
    'Direct2D fallback is not used when the ground page is not active');
ok(browser.includes('navigateGroundUrl') && browserHeader.includes('navigateGroundUrl') &&
    browserUrl.includes('browserGroundDocumentUrl') &&
    browserUrl.includes('isGroundDocumentPath') && browserUrl.includes('host == BLOCKED_HOST'),
    'native split cannot navigate to the shared ground document');

// 4. Glyph parity and version.
ok(main.includes('const RADAR_GLYPH_SCALE = 1.0;') && main.includes('const GROUND_GLYPH_SCALE = 0.65;'),
    'web glyph scales are not 1.0/0.65');
ok(radar.includes('const float glyphScale = 1.0f;') && radar.includes('const float groundGlyphScale = 0.65f;'),
    'desktop glyph scales are not 1.0f/0.65f');
ok(main.includes('aircraft-symbol-scale') && /baseScale \* zoom/.test(main),
    'web glyphs are not counter-scaled at close zoom');
ok(version.includes("'9.1.5'") && common.includes('APP_VERSION = L"9.1.5"') &&
    common.includes('APP_VERSION_A = "9.1.5"') && common.includes('SUGGESTED_AUTO_VERSION = L"9.1.2.1"'),
    'version is not 9.1.5 with Suggested 9.1.2.1');
ok(updates.includes("'version' => '9.1.5'") && updates.includes('SPLIT INPUT ISOLATION AND GROUND CLOSE FIXES'),
    'release notes lack the 9.1.5 split entry');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-split parity checks)`);
