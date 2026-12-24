import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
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
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const split = read('src/groundView.js');
const main = radarSourceText();
const css = read('public/style.css');
const page = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js') + '\n' + read('public/assets/ground-view-page.css');
const pages = cppSource('pages');
// Turn 24: loadUiPrefs moved to app_prefs.cpp (module split); the PAGE-mode
// guard is asserted over both files so the check survives the split.
const app = cppSource('app') + '\n' + read('desktop/src/app_prefs.cpp');
const appHeader = read('desktop/src/app.h');
const shell = read('desktop/src/shell.cpp');
const browser = read('desktop/src/browser.cpp');
const browserHeader = read('desktop/src/browser.h');
const layoutHeader = read('desktop/src/layout_data.h');
const layoutSource = read('desktop/src/layout_data.cpp');
const radar = cppSource('radar');
const common = read('desktop/src/common.h');
const version = read('inc/version.php');
const updates = read('inc/updates.php');
const htaccess = read('.htaccess');
const browserUrl = read('desktop/src/browser_url.cpp');
const hashOf = (file) => 'sha256-' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('base64');
const camJsHash = hashOf('public/assets/ground-view-camera.js');
const camCssHash = hashOf('public/assets/ground-view-camera.css');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// 1. Web split.
ok(split.includes("document.createElement('iframe')") && split.includes('public/ground-view.html') &&
    split.includes('embed=1'), 'web split does not embed the shared ground page');
ok(split.includes("const radarVw = half ? '50vw'") && split.includes("'100vw'") &&
    split.includes('function applySplitWidths') && /radar\.style\.width = open \? radarVw : '100vw'/.test(split),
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
ok(/@media \(max-width: 640px\)[\s\S]{0,220}#ground-split \{ width: 100vw !important; \}/.test(css),
    'split has no narrow-screen full-width fallback');

// 1b. Persistent split (open state + divider ratio) and ground camera layer.
ok(split.includes("const SPLIT_KEY = 'atasoft_ground_split_v1'") &&
    split.includes("const RATIO_KEY = 'atasoft_ground_split_ratio_v1'") &&
    split.includes('function restoreGroundView') && split.includes('saveSplitState(true)') &&
    split.includes('saveSplitState(false)'), 'split state is not persisted across reloads');
ok(split.includes('MIN_RATIO = 0.3') && split.includes('MAX_RATIO = 0.7') &&
    split.includes('function clampSplitRatio') && split.includes('divider.id = DIVIDER_ID') &&
    split.includes("setAttribute('role', 'separator')") && split.includes("addEventListener('keydown'") &&
    split.includes('ArrowLeft') && split.includes('ArrowRight') && split.includes('setPointerCapture'),
    'split divider is missing drag/keyboard resize with a 30-70% clamp');
ok(/import \{[^}]*restoreGroundView[^}]*\} from '\.\/groundView\.js/.test(main) &&
    main.includes('setTimeout(() => { restoreGroundView('),
    'main.js does not restore the remembered split at start-up');
ok(/\.ground-split-divider\s*\{/.test(css) &&
    css.includes('body.ground-split-open .ground-split-divider { display: block; }') &&
    css.includes('cursor: col-resize'), 'split divider CSS is missing');
const camJs = read('public/assets/ground-view-camera.js');
const camCss = read('public/assets/ground-view-camera.css');
const mathSource = read('public/assets/ground-camera-math.js');
const mathHash = 'sha256-' + crypto.createHash('sha256').update(mathSource, 'utf8').digest('base64');
const escRe = (s) => s.replace(/[+/=]/g, (c) => '\\' + c);
const scriptPin = `script-src 'sha256-[A-Za-z0-9+/=]+' '${escRe(mathHash)}' '${escRe(camJsHash)}'`;
const scriptPinRe = new RegExp(scriptPin);
ok(page.includes('href="assets/ground-view-camera.css?v=1"') &&
    page.includes('src="assets/ground-camera-math.js?v=1" defer') &&
    page.includes('src="assets/ground-view-camera.js?v=1" defer'),
    'shared page does not load the external camera layer');
ok(page.includes(`integrity="${camCssHash}"`) && page.includes(`integrity="${camJsHash}"`) &&
    page.includes(`integrity="${mathHash}"`),
    'camera tags lack SRI integrity matching the CSP hashes');
ok(camJs.includes("KEY = 'atasoft_ground_camera_v1'") && camJs.includes("getElementById('cam-flip')") &&
    camJs.includes("getElementById('cam-rot-ccw')") && camJs.includes("getElementById('cam-rot-cw')") &&
    camJs.includes("getElementById('cam-tilt')") && camJs.includes("getElementById('cam-reset')") &&
    camJs.includes('localStorage.setItem(KEY'),
    'ground camera does not wire flip/rotate/tilt/reset with persistence');
ok(camCss.includes('rotateX(var(--gv-tilt') && camCss.includes('rotateZ(var(--gv-rot') &&
    camCss.includes('scaleX(var(--gv-flip') && camCss.includes('#stage { overflow: hidden;') &&
    camCss.includes('top: var(--gv-stage-top, 72px)'),
    'ground camera transform layer is missing');
ok(camJs.includes('function syncStageTop') && camJs.includes("setProperty('--gv-stage-top'"),
    'camera does not keep the stage below the measured toolbar');
ok(page.includes('id="cam-flip"') && page.includes('id="cam-rot-ccw"') &&
    page.includes('id="cam-rot-cw"') && page.includes('id="cam-tilt"') &&
    page.includes('min="0" max="60" step="5"') && page.includes('id="cam-reset"'),
    'ground toolbar has no camera controls');
const groundHtmlRaw = read('public/ground-view.html');
const groundCspMatch = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(groundHtmlRaw);
const groundCsp = groundCspMatch ? groundCspMatch[1] : '';
ok(groundCsp.includes("script-src 'self'") && groundCsp.includes('style-src \'self\'') && !/sha256-/.test(groundCsp) &&
    htaccess.includes(`Header set Content-Security-Policy "${groundCsp}; frame-ancestors 'self'"`) &&
    !/<style\b/i.test(groundHtmlRaw) && !/<script>/i.test(groundHtmlRaw) &&
    groundHtmlRaw.includes('assets/ground-view-page.js') && groundHtmlRaw.includes('assets/ground-view-page.css'),
    'ground-view must load its script/style as files under a self-only CSP (the proxy CSP blocks inline blocks)');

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
ok(page.includes("ground-traffic-layer") && page.includes('setTraffic') &&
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
// Turn 25: the Windows ground view is ONE full-window panel like the web
// ground view page. The old 665x620 split right pane and 50/50 ratio are gone.
ok(app.includes('if (id == "nav:page:22")') && /if \(id == "nav:page:22"\)[\s\S]{0,600}?handleAction\("nav:radar"\)/.test(app) &&
    /if \(id == "nav:page:22"\)[\s\S]{0,600}?split = false;\s*pageOnly = true;/.test(app),
    'Windows GROUND does not open the single full-window ground panel');
ok(app.includes('if (page == 22) { split = false; pageOnly = true; }') &&
    !/if \(page == 22 && pageOnly\) \{ pageOnly = false; split = true; \}/.test(app) &&
    !/if \(page == 22\) splitRatio = 0\.5f;/.test(app) &&
    shell.includes('contentRect.w * splitRatio'),
    'Windows page 22 can still fall back to the old split pane');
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
    pages.includes('shapeForType') && pages.includes('ui.glyph') &&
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
ok(version.includes("'10.0.0'") && common.includes('APP_VERSION = L"10.0.0"') &&
    common.includes('APP_VERSION_A = "10.0.0"') && common.includes('SUGGESTED_AUTO_VERSION = L"9.1.2.1"'),
    'version is not 10.0.0 with Suggested 9.1.2.1');
ok(updates.includes("'version' => '9.1.5'") && updates.includes('SPLIT INPUT ISOLATION AND GROUND CLOSE FIXES'),
    'release notes lack the 9.1.5 split entry');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-split parity checks)`);
