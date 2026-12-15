// ATASOFT 9.1.1 clean gold radar chart check.
//
// Verifies the clean derivatives, the untouched originals, the placement and
// world matrices, the always-visible radar chart, the ground-view base/LAYOUT
// split and the Windows drawing/ground-view bridge.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));
const manifest = JSON.parse(read('public/assets/maps/ptfs-charts-manifest.json'));
const layout = JSON.parse(read('public/assets/maps/airport-layouts.json'));
const placementsSource = read('src/data/RadarChartPlacements.js');
const main = read('src/main.js');
const ground = read('src/groundView.js');
const html = read('public/ground-view.html');
const css = read('public/style.css');
const radar = read('desktop/src/radar.cpp');
const appH = read('desktop/src/app.h');
const pages = read('desktop/src/pages.cpp');
const browser = read('desktop/src/browser.cpp');
const browserH = read('desktop/src/browser.h');
const app = read('desktop/src/app.cpp');
const labels = read('desktop/src/ground_chart_labels.h');
const common = read('desktop/src/common.h');
const rc = read('desktop/src/app.rc');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// 1. Release version and explicit layout file allowance.
ok(read('inc/version.php').includes("'9.1.1'"), 'inc/version.php is not 9.1.1');
ok(JSON.parse(read('package.json')).version === '9.1.1', 'package.json is not 9.1.1');
ok(common.includes('APP_VERSION = L"9.1.1"') && common.includes('APP_VERSION_A = "9.1.1"') &&
    common.includes('SUGGESTED_AUTO_VERSION = L"9.1.1"'), 'desktop common.h versions are not 9.1.1');
ok(rc.includes('"FileVersion", "9.1.1"') && rc.includes('"ProductVersion", "9.1.1"'),
    'desktop app.rc versions are not 9.1.1');
ok(manifest.version === '9.1.1' && layout.version === '9.1.1', 'manifest/layout version is not 9.1.1');
ok(read('inc/updates.php').includes("'version' => '9.1.1'"), 'release notes lack a 9.1.1 entry');
ok(read('src/suggestedSettings.js').includes("SUGGESTED_AUTO_VERSION = '9.1.1'") &&
    common.includes('SUGGESTED_AUTO_VERSION = L"9.1.1"'), 'Suggested migration version differs between web and Windows');
ok(!/9\.1\.0/.test(read('404.html')), '404.html still has a 9.1.0 cache-buster');
const htaccess = read('.htaccess');
ok(/airport-layouts\.json/.test(htaccess) && /Allow from all|Require all granted/.test(htaccess),
    '.htaccess does not explicitly allow airport-layouts.json');

// 2. The 63 originals are unchanged and the 31 clean charts are derived.
const maps = path.join(root, 'public', 'assets', 'maps');
let originalFailures = [];
for (const entry of manifest.files) {
    const full = path.join(maps, entry.icao, entry.file);
    if (!fs.existsSync(full)) { originalFailures.push(`${entry.icao}/${entry.file}`); continue; }
    const data = fs.readFileSync(full);
    const sha = crypto.createHash('sha256').update(data).digest('hex');
    if (sha !== entry.sha256 || data.length !== entry.bytes) originalFailures.push(`${entry.icao}/${entry.file}`);
}
ok(originalFailures.length === 0, 'original ptfs-charts files changed: ' + originalFailures.slice(0, 3).join(', '));

const radarDir = path.join(root, 'public', 'assets', 'radar-charts');
const cleanFiles = fs.existsSync(radarDir) ? fs.readdirSync(radarDir).filter((f) => f.endsWith('.svg')) : [];
ok(manifest.airports === 31 && cleanFiles.length === 31, `expected 31 clean charts, got ${cleanFiles.length}`);
const taxiwayStrokeFiles = cleanFiles.filter((f) => /stroke-width:\s*0\.38/.test(fs.readFileSync(path.join(radarDir, f), 'utf8')));
ok(taxiwayStrokeFiles.length >= 15, `taxiway 0.38 gold strokes missing (${taxiwayStrokeFiles.length} files)`);

let cleanFailures = [];
let radarBad = [];
for (const icao of Object.keys(layout.airports)) {
    const airport = layout.airports[icao];
    const radarInfo = airport.chart && airport.chart.radar;
    const file = path.join(radarDir, icao + '.svg');
    if (!radarInfo || radarInfo.file !== '../radar-charts/' + icao + '.svg' || !fs.existsSync(file)) {
        radarBad.push(icao);
        continue;
    }
    const svg = fs.readFileSync(file, 'utf8');
    const vb = /viewBox="([^"]+)"/.exec(svg);
    const vbNums = vb ? vb[1].trim().split(/\s+/).map(Number) : [];
    const radarVb = radarInfo.viewBox;
    if (!vb || vbNums.length !== 4 ||
        Math.abs(vbNums[0] - radarVb.x) > 0.011 || Math.abs(vbNums[1] - radarVb.y) > 0.011 ||
        Math.abs(vbNums[2] - radarVb.width) > 0.011 || Math.abs(vbNums[3] - radarVb.height) > 0.011) {
        cleanFailures.push(icao + ':viewBox');
    }
    if (!/<svg[^>]*\swidth="[\d.]+"[^>]*\sheight="[\d.]+"/.test(svg) &&
        !/<svg[^>]*\sheight="[\d.]+"[^>]*\swidth="[\d.]+"/.test(svg)) cleanFailures.push(icao + ':size');
    if (/#d0d0ff|#ad005b|#ecd2a5/i.test(svg)) cleanFailures.push(icao + ':old-color');
    if (/<image\b|<use\b|href=|xlink:/i.test(svg)) cleanFailures.push(icao + ':external');
    if (/background\s*:\s*#fff|fill="#fff(fff)?"|<rect[^>]*fill="#fff/i.test(svg)) cleanFailures.push(icao + ':background');
    if (!/#FFD400/i.test(svg)) cleanFailures.push(icao + ':gold');
    if (!/fill:\s*rgba\(159,\s*179,\s*204|rgba\(159,\s*179,\s*204/.test(svg)) cleanFailures.push(icao + ':steel');
    if (/inkscape:label=|<!--\s*(Layout|Water|Screenshot|Guides)/i.test(svg)) cleanFailures.push(icao + ':page-layer');
    const cleanGround = airport.chart && airport.chart.file;
    const originalGround = manifest.files.find((entry) => entry.icao === icao &&
        / (?:Ground|Heliport) Chart\.svg$/i.test(entry.file));
    if (!originalGround || cleanGround !== originalGround.file) radarBad.push(icao + ':source');
}
ok(radarBad.length === 0, 'layout chart.radar missing/wrong source: ' + radarBad.slice(0, 5).join(', '));
ok(cleanFailures.length === 0, 'clean chart content failed: ' + cleanFailures.slice(0, 5).join(', '));

// 3. World placements: 20 scope fields with a shared matrix.
const worldEntries = Object.entries(layout.airports).filter(([, a]) => a.chart && a.chart.world);
ok(worldEntries.length === 20, `expected 20 world placements, got ${worldEntries.length}`);
const placementMatch = /export const RadarChartPlacements\s*=\s*(\{[\s\S]*\n\});/.exec(placementsSource);
ok(!!placementMatch && !/export default/.test(placementsSource),
    'RadarChartPlacements must be a named export');
let placements = null;
try {
    const dataUrl = 'data:text/javascript;base64,' + Buffer.from(placementsSource).toString('base64');
    placements = (await import(dataUrl)).RadarChartPlacements;
} catch (e) {
    failures.push('RadarChartPlacements import failed: ' + e.message);
}
if (placements) {
    ok(Object.keys(placements).length === 20, 'RadarChartPlacements does not have 20 entries');
    let mismatch = [];
    for (const [icao, airport] of worldEntries) {
        const p = placements[icao];
        const w = airport.chart.world;
        const expectedFile = 'public/assets/' + airport.chart.radar.file.replace(/^\.\.\//, '');
        const rv = airport.chart.radar.viewBox;
        if (!p || p.file !== expectedFile ||
            ['x', 'y', 'width', 'height'].some((k) => Math.abs(p.viewBox[k] - rv[k]) > 1e-6) ||
            ['a', 'b', 'c', 'd', 'e', 'f'].some((k) => Math.abs(p.world[k] - w[k]) > 1e-6)) mismatch.push(icao);
    }
    ok(mismatch.length === 0, 'placement/layout matrix mismatch: ' + mismatch.slice(0, 5).join(', '));
    const chartOnly = Object.keys(layout.airports).filter((icao) => !placements[icao]);
    ok(chartOnly.length === 11, `expected 11 chart-only fields, got ${chartOnly.length}`);
}

// 4. Web radar always shows the clean chart.
ok(/let groundViewVisible = true;/.test(main), 'web radar chart is not always visible');
ok(!/mountGroundChart|maps\/\$\{icao\}\/GROUND\.svg/.test(main), 'web radar still has a legacy GROUND.svg fallback');
ok(/import \{ RadarChartPlacements \}/.test(main) && /function mountRadarChart\(/.test(main) &&
    /radar-charts\/\$\{/.test(main) && /class', 'chart-offset radar-chart'/.test(main) &&
    /dataset\.groundChart/.test(main), 'web radar clean chart mount is incomplete');
ok(/ensureGroundChart\(folder\);\s*mountAllGroundCharts\(folder\);/.test(main),
    'loadAirportData does not ensure/mount the radar chart');
ok(/\.chart-offset\s+\.radar-chart-image|\.radar-chart-image/.test(css),
    'radar chart image style missing');
ok(/openGroundView\(airportSelector\.value\)/.test(main),
    'GROUND button no longer opens the ground view');

// 5. Web ground view: clean base, layout overlay only, isolated input.
ok(ground.includes('ground-chart-base') && ground.includes('public/assets/radar-charts/') &&
    /radar\.viewBox|chart\.radar/.test(ground) && /preserveAspectRatio: 'none'/.test(ground),
    'web ground view does not use the clean radar chart base');
ok(/content\.appendChild\(base\)[\s\S]{0,500}content\.appendChild\(layoutLayer\)/.test(ground),
    'layout layer is not a sibling over the clean base');
ok(/state\.layoutLayer\.style\.display = state\.layoutVisible \? '' : 'none'/.test(ground) &&
    !/base\.style\.display|groundChartImage\.style\.display/.test(ground),
    'LAYOUT toggle must hide only the layout layer');
ok(/const isolatedEvents = \[/.test(ground) && /overlay\.addEventListener\(type, event => event\.stopPropagation\(\)/.test(ground) &&
    /event\.key === 'Escape'/.test(ground) && /event\.key === 'Tab'/.test(ground) &&
    /previousFocus/.test(ground), 'ground view input/Escape/Tab/focus isolation incomplete');

// 6. Standalone / desktop ground view.
ok(html.includes('ground-chart-base') && html.includes('assets/radar-charts/') &&
    /chart\.radar/.test(html) && html.includes("preserveAspectRatio: 'none'"),
    'standalone ground view does not use the clean radar chart base');
ok(html.includes("id: 'ground-layout-layer'") && /layoutLayer\.style\.display = layoutVisible \? '' : 'none'/.test(html) &&
    !/base\.style\.display/.test(html) && html.includes('LAYOUT: ON'),
    'standalone LAYOUT toggle is not overlay-only');
ok(html.includes("postMessage('ground:close')") && /event\.key !== 'Escape'/.test(html),
    'standalone ground view lacks Esc/CLOSE');

// 7. Desktop radar clean chart.
ok(radar.includes('#include "ground_chart_data.h"') && radar.includes('#include "ground_chart_labels.h"') &&
    radar.includes('void drawGroundCharts(') && radar.includes('drawGroundCharts(app, ui, p);'),
    'desktop radar does not call drawGroundCharts');
ok(/#FFD400|Color gold\(1\.0f, 0\.831f, 0\.0f/.test(radar) && radar.includes('labelGold') &&
    radar.includes('groundlabels::findLabelChart'), 'desktop radar gold chart/labels missing');
ok(appH.includes('bool showGroundChart = true;'), 'desktop showGroundChart is not true');
ok(!/(?<![\d.])0f\b/.test(labels) && /0\.0f/.test(labels) && labels.includes('GroundLabelChart'),
    'ground_chart_labels.h has an invalid C++ float literal');

// 8. Desktop ground view bridge and no double drawing.
ok(/if \(!browser\.ready\(\)\)/.test(pages) && pages.includes('ground-view.html?icao=') &&
    pages.includes('browserViewRect = canvas.inset'),
    'desktop ground page does not prefer WebView2 with a D2D fallback');
ok(browserH.includes('WM_APP_BROWSER_CLOSE') && browser.includes('WebMessageReceivedHandler') &&
    browser.includes('AcceleratorKeyPressedHandler') && browser.includes('ground:close') &&
    browser.includes('MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)') &&
    app.includes('case WM_APP_BROWSER_CLOSE:'), 'desktop WebView2 close/focus bridge incomplete');
ok(/page == 22[\s\S]{0,160}nav:radar/.test(app), 'desktop Esc fallback for ground page missing');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} clean radar chart checks)`);
