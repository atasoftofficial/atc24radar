import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.2 clean radar chart check.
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
const main = radarSourceText();
const split = read('src/groundView.js');
// Turn 27: ground-view.html keeps its CSS/JS in public/assets/ (CSP-safe); the
// checks below inspect the combined page source.
const html = [read('public/ground-view.html'), read('public/assets/ground-view-page.js'), read('public/assets/ground-view-page.css')].join('\n');
const css = read('public/style.css');
const radar = cppSource('radar') + '\n' + read('desktop/src/radar_internal.h');
const appH = read('desktop/src/app.h');
const pages = cppSource('pages');
const browser = read('desktop/src/browser.cpp');
const browserH = read('desktop/src/browser.h');
const app = cppSource('app');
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
ok(read('inc/version.php').includes("'10.0.0'"), 'inc/version.php is not 10.0.0');
ok(JSON.parse(read('package.json')).version === '10.0.0', 'package.json is not 10.0.0');
ok(common.includes('APP_VERSION = L"10.0.0"') && common.includes('APP_VERSION_A = "10.0.0"') &&
    common.includes('SUGGESTED_AUTO_VERSION = L"9.1.2.1"'), 'desktop common.h versions are not 10.0.0 with Suggested 9.1.2.1');
ok(rc.includes('"FileVersion", "10.0.0"') && rc.includes('"ProductVersion", "10.0.0"'),
    'desktop app.rc versions are not 10.0.0');
ok(manifest.version === '9.1.5' && layout.version === '9.1.5', 'manifest/layout version is not 9.1.5');
ok(read('inc/updates.php').includes("'version' => '10.0.0'"), 'release notes lack the 10.0.0 entry');
ok(read('inc/updates.php').includes("'version' => '9.1.5'") && read('inc/updates.php').includes("'version' => '9.1.2.1'") &&
    read('inc/updates.php').includes("'version' => '9.1.2'") && read('inc/updates.php').includes("'version' => '9.1.1'"),
    'release notes lack a 9.1.3 entry or lost 9.1.2.1/9.1.2/9.1.1 history');
ok(read('src/suggestedSettings.js').includes("SUGGESTED_AUTO_VERSION = '9.1.2.1'") &&
    common.includes('SUGGESTED_AUTO_VERSION = L"9.1.2.1"'), 'Suggested migration version differs between web and Windows');
ok(!/9\.1\.2\.1/.test(read('404.html')) && /9\.1\.5/.test(read('404.html')), '404.html lacks the 9.1.5 cache-buster');
const htaccess = read('.htaccess');
ok(/airport-layouts\.json/.test(htaccess) && /Allow from all|Require all granted/.test(htaccess),
    '.htaccess does not explicitly allow airport-layouts.json');
const assetsHtaccess = read('public/assets/.htaccess');
ok(/<Files "airport-layouts\.json">[\s\S]*?(Require all granted|Allow from all)[\s\S]*?<\/Files>/.test(assetsHtaccess),
    'public/assets/.htaccess blocks airport-layouts.json (live ground view gets a 403)');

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
const cleanSvgs = new Map(cleanFiles.map((f) => [f, fs.readFileSync(path.join(radarDir, f), 'utf8')]));
const fineGoldLines = [...cleanSvgs].filter(([, svg]) => /fill:none;stroke:#FFD400;stroke-width:0\.26/.test(svg));
ok(fineGoldLines.length >= 20, `fine gold taxiway strokes missing (${fineGoldLines.length} files)`);
const oldGoldStroke = [...cleanSvgs].filter(([, svg]) => /stroke-width:\s*0\.38/.test(svg));
ok(oldGoldStroke.length === 0, 'old 0.38 taxiway stroke still present');
const generatorSource = read('tools/build-radar-charts.mjs');
ok(/const TAXI_LABEL_SCALE = 1\.12;/.test(generatorSource) &&
    /font-size': scaledFontSize\(text\.fontSize, text\.sizeScale\)/.test(generatorSource) &&
    /textBounds\(text, text\.sizeScale\)/.test(generatorSource),
    'taxiway labels are not scaled 12% with matching crop bounds');
ok(!/w > 70 \|\| h > 70/.test(generatorSource) &&
    !/paint === '#b3b3b3'[\s\S]{0,100}drop: true/.test(generatorSource) &&
    /function classifyShape[\s\S]{0,900}reason: 'sand'/.test(generatorSource) &&
    /if \(LINE_LAYER\.test\(layer\)\) return \{ drop: false, style: taxiLineStyle\(LINE_WIDTH\) \};/.test(generatorSource) &&
    /if \(SURFACE_LAYER\.test\(layer\)\) \{[\s\S]{0,400}return \{ drop: false, style: concreteStyle\(\) \};/.test(generatorSource),
    'chart delete rule still drops airport concrete/land or wrong layers');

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
    if (/#d0d0ff|#ad005b|#ecd2a5|#dac8b1/i.test(svg)) cleanFailures.push(icao + ':old-color');
    if (/<image\b|<use\b|href=|xlink:/i.test(svg)) cleanFailures.push(icao + ':external');
    if (/background\s*:\s*#fff|fill="#fff(fff)?"|<rect[^>]*fill="#fff/i.test(svg)) cleanFailures.push(icao + ':background');
    const taxiCount = ((airport.elements && airport.elements.taxiwayLines) || []).length;
    const taxiLabelCount = ((airport.elements && airport.elements.labels) || []).filter(l => l.kind === 'taxiway').length;
    if (taxiCount > 0 && !/#FFD400/i.test(svg)) cleanFailures.push(icao + ':gold');
    // 9.1.2: solid concrete (#b3b3b3), solid asphalt (#242b35), bold black
    // labels with a light outline; no old translucent steel/gold tints.
    if (!/fill:#b3b3b3;/.test(svg)) cleanFailures.push(icao + ':concrete');
    if (!/fill:#242b35;/.test(svg)) cleanFailures.push(icao + ':asphalt');
    if (!/fill:#05070d;stroke:#eef4ff;stroke-width:0\.20/.test(svg)) cleanFailures.push(icao + ':black-label');
    if (/rgba\(159,\s*179,\s*204|rgba\(255,\s*212,\s*0,\s*0\.(?:1|18|55)/.test(svg)) cleanFailures.push(icao + ':old-tint');
    if (/inkscape:label=|<!--\s*(Layout|Water|Screenshot|Guides)/i.test(svg)) cleanFailures.push(icao + ':page-layer');
    const cleanGround = airport.chart && airport.chart.file;
    const originalGround = manifest.files.find((entry) => entry.icao === icao &&
        / (?:Ground|Heliport) Chart\.svg$/i.test(entry.file));
    if (!originalGround || cleanGround !== originalGround.file) radarBad.push(icao + ':source');
}
ok(radarBad.length === 0, 'layout chart.radar missing/wrong source: ' + radarBad.slice(0, 5).join(', '));
ok(cleanFailures.length === 0, 'clean chart content failed: ' + cleanFailures.slice(0, 5).join(', '));
const goldLabelFiles = [...cleanSvgs].filter(([, svg]) => /fill:#FFD400;stroke:#05070d;stroke-width:0\.26/.test(svg));
ok(goldLabelFiles.length >= 18, `expected taxiway gold labels in at least 18 charts, got ${goldLabelFiles.length}`);
// 9.1.2 label ownership: layout + chart agree. Compass N (Inter/Calibri
// 3.52778px) is black, real taxiway letters (Metropolis, including E/N) are
// gold, and three-letter facility words (FBO/SHV/TVO) are never gold.
const labelAudit = [];
let taxiE = 0;
for (const [f, svg] of cleanSvgs) {
    const icao = f.replace('.svg', '');
    for (const m of svg.matchAll(/<text\b[^>]*style="([^"]*)"[^>]*>([\s\S]*?)<\/text>/g)) {
        const style = m[1];
        const text = m[2].replace(/<[^>]+>/g, '').trim();
        const fill = (style.match(/fill:(#[0-9a-fA-F]+)/) || [])[1] || '';
        const family = (style.match(/font-family:([^;]+)/) || [])[1] || '';
        const size = (style.match(/font-size:([^;]+)/) || [])[1] || '';
        if (/^(FBO|SHV|TVO)$/.test(text) && fill === '#FFD400') labelAudit.push(icao + ':word-gold:' + text);
        if (/^E$/.test(text) && family === 'Metropolis') {
            if (fill === '#FFD400') taxiE++; else labelAudit.push(icao + ':taxiway-E-black');
        }
        if (/^N$/.test(text) && /^(Inter|Calibri)/.test(family) && /^3\.52/.test(size) && fill !== '#05070d') {
            labelAudit.push(icao + ':compass-N-not-black');
        }
        if (/^N$/.test(text) && family === 'Metropolis' && fill !== '#FFD400') labelAudit.push(icao + ':taxiway-N-not-gold');
    }
}
ok(taxiE >= 18, `expected at least 18 gold taxiway E letters, got ${taxiE}`);
ok(labelAudit.length === 0, 'label color rules failed: ' + labelAudit.slice(0, 8).join(', '));
const layoutLabels = Object.values(layout.airports).flatMap(a => a.elements?.labels || []);
ok(!layoutLabels.some(l => l.kind === 'taxiway' && /^[A-Z]{3,}$/.test(l.text)),
    'three-letter facility words are still stored as taxiway labels');
const compassLabels = layoutLabels.filter(l => l.kind === 'compass');
ok(compassLabels.length >= 20 && compassLabels.every(l => /^[NSEW]$/.test(l.text)),
    `compass labels missing from layout (${compassLabels.length})`);
ok(layout.airports.IBLT?.elements?.labels?.some(l => l.text === 'FBO' && l.kind === 'building') &&
    layout.airports.IBRD?.elements?.labels?.some(l => l.text === 'FBO' && l.kind === 'building') &&
    layout.airports.ITEY?.elements?.labels?.some(l => l.text === 'FBO' && l.kind === 'building'),
    'FBO is not a black building label in IBLT/IBRD/ITEY');
for (const major of ['IRFD', 'ITKO', 'ISAU', 'IPPH', 'IKFL']) {
    const svg = cleanSvgs.get(major + '.svg') || '';
    ok(/fill:#b3b3b3;/.test(svg) && /fill:#242b35;/.test(svg) &&
       /fill:none;stroke:#FFD400;stroke-width:0\.26/.test(svg) &&
       /fill:#FFD400;stroke:#05070d;stroke-width:0\.26/.test(svg) &&
       /fill:#05070d;stroke:#eef4ff;stroke-width:0\.20/.test(svg),
       major + ' is missing solid concrete/asphalt, gold taxiway lines/labels or black labels');
}
const paleRunway = cleanSvgs.get('ISKP.svg') || '';
ok(/fill:#b3b3b3;/.test(paleRunway) && !paleRunway.includes('fill:#f3f6fb;'),
    'ISKP light runway is still a white slab instead of concrete');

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
ok(html.includes('ground-chart-base') && html.includes('assets/radar-charts/') &&
    /chart\.radar/.test(html) && /preserveAspectRatio: 'none'/.test(html),
    'shared ground page does not use the clean radar chart base');
ok(/svg\.appendChild\(base\)[\s\S]{0,500}svg\.appendChild\(layoutLayer\)/.test(html),
    'layout layer is not a sibling over the clean base');
ok(/layoutLayer\.style\.display = layoutVisible \? '' : 'none'/.test(html) &&
    !/base\.style\.display|groundChartImage\.style\.display/.test(html),
    'LAYOUT toggle must hide only the layout layer');
ok(split.includes('ground-split') && split.includes("document.createElement('iframe')") &&
    split.includes('public/ground-view.html') && split.includes('ground:close') &&
    /Escape/.test(split) && !/inert|aria-modal|role="dialog"/.test(split),
    'web ground split is not a two-pane, non-modal view');
ok(split.includes('toggleGroundView') && split.includes('closeGroundView') &&
    split.includes('updateGroundViewTraffic') && split.includes('postMessage'),
    'web ground split lacks toggle/close/live-traffic wiring');
ok(/var priorities = \{ runway: 7, taxiway: 6, apron: 5, building: 5, fuel: 4, hangar: 4, stand: 3 \}/.test(html) &&
    /var fontSizes = \{ runway: 11\.5, taxiway: 10\.5, apron: 9, building: 9, fuel: 8, hangar: 8, stand: 9 \}/.test(html) &&
    /ground-gate-ring/.test(html),
    'shared ground page overlay does not draw the layout runway/taxiway/gate labels');
ok(!/ground-pavement|ground-apron/.test(html),
    'ground view overlay still repaints pavement/apron fills over the clean chart');

// 6. Standalone / desktop ground view.
ok(html.includes('ground-chart-base') && html.includes('assets/radar-charts/') &&
    /chart\.radar/.test(html) && html.includes("preserveAspectRatio: 'none'"),
    'standalone ground view does not use the clean radar chart base');
ok(html.includes("id: 'ground-layout-layer'") && /layoutLayer\.style\.display = layoutVisible \? '' : 'none'/.test(html) &&
    !/base\.style\.display/.test(html) && html.includes('LAYOUT: ON'),
    'standalone LAYOUT toggle is not overlay-only');
ok(html.includes("postMessage('ground:close')") && /event\.key !== 'Escape'/.test(html) &&
    /var closing = false/.test(html) && /window\.opener/.test(html) &&
    /window\.location\.href = '\.\.\/index\.php'/.test(html) &&
    /closingTimer = window\.setTimeout\(clearClosing, 650\)/.test(html) &&
    /closingTimer = window\.setTimeout\(clearClosing, 650\)/.test(html), 'standalone ground view lacks complete Esc/CLOSE or close reset');
ok(/var priorities = \{ runway: 7, taxiway: 6, apron: 5, building: 5, fuel: 4, hangar: 4, stand: 3 \}/.test(html) &&
    /ground-gate-ring/.test(html) && /ground-label-taxiway/.test(html),
    'standalone ground view overlay does not draw the layout runway/taxiway/gate labels');
ok(!/ground-pavement|ground-apron/.test(html) && /fill: 'none', stroke: '#140f05'/.test(html) &&
    /fill: 'none', stroke: '#ffe066'/.test(html) && /'stroke-width': '5px'/.test(html) &&
    /'stroke-width': '2.3px'/.test(html),
    'standalone overlay must draw taxiway casing/lines and markers without repainting surfaces');

// 7. Desktop radar clean chart.
ok(radar.includes('#include "ground_chart_data.h"') && radar.includes('#include "ground_chart_labels.h"') &&
    radar.includes('void drawGroundCharts(') && radar.includes('drawGroundCharts(app, ui, p);'),
    'desktop radar does not call drawGroundCharts');
ok(/#FFD400|Color gold\(1\.0f, 0\.831f, 0\.0f/.test(radar) && radar.includes('labelGold') &&
    radar.includes('groundlabels::findLabelChart') && radar.includes('concrete') &&
    radar.includes('asphalt') && radar.includes('labelInk') && radar.includes('10.5f'),
    'desktop radar solid concrete/asphalt chart or label palette missing');
ok(appH.includes('bool showGroundChart = true;'), 'desktop showGroundChart is not true');
ok(!/(?<![\d.])0f\b/.test(labels) && /0\.0f/.test(labels) && labels.includes('GroundLabelChart'),
    'ground_chart_labels.h has an invalid C++ float literal');

// 8. Desktop ground view bridge and no double drawing.
ok(pages.includes('browser.groundPageActive()') && pages.includes('ground-view.html?icao=') &&
    pages.includes('browserViewRect = body.inset') && pages.includes('browser.showing(chartUrl)') &&
    pages.includes('browser.failedUrl() != chartUrl') && pages.includes('browser.navigateGroundUrl(chartUrl)'),
    'desktop ground page does not prefer a single full-pane WebView2 with a D2D fallback');
ok(!pages.includes('browserViewRect = canvas.inset'), 'Windows ground view still leaves the Direct2D toolbar visible beside WebView2');
ok(browserH.includes('WM_APP_BROWSER_CLOSE') && browser.includes('WebMessageReceivedHandler') &&
    browser.includes('AcceleratorKeyPressedHandler') && browser.includes('ground:close') &&
    browser.includes('MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)') &&
    browser.includes('closePosted') && browser.includes('currentAddress') &&
    browser.includes('isGroundPage') && browserH.includes('showing(') &&
    app.includes('case WM_APP_BROWSER_CLOSE:'), 'desktop WebView2 close/focus bridge incomplete');
ok(/page == 22[\s\S]{0,160}nav:radar/.test(app), 'desktop Esc fallback for ground page missing');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} clean radar chart checks)`);
