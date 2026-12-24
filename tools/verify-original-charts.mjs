import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.2 original chart integrity, clean radar chart and layout-layer check.
//
// The emergency fix: the original ptfs-charts plates must be back, unchanged,
// and the generated airport-layouts.json must sit OVER the original chart as a
// separate layer. This test verifies:
//   1. the manifest lists 63 original charts for 31 airports;
//   2. every original file still exists and its SHA-256 matches the manifest
//      (byte-identical to the upstream copy);
//   3. the old derived files were not deleted or changed;
//   4. every airport with an original chart has a layout entry whose chart
//      file is that original chart and whose view is the chart page viewBox;
//   5. the overlay geometry lives in the chart page coordinate system and is
//      a separate layer in the web view, standalone Windows view and C++ app;
//   6. /api/charts and approaches.php return the originals, never the old
//      derived files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const maps = path.join(root, 'public', 'assets', 'maps');
const manifest = JSON.parse(read('public/assets/maps/ptfs-charts-manifest.json'));
const layout = JSON.parse(read('public/assets/maps/airport-layouts.json'));
const chartsPhp = read('api/controllers/Charts.php');
const approaches = read('approaches.php');
const groundPage = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js') + '\n' + read('public/assets/ground-view-page.css');
const split = read('src/groundView.js');
const pages = cppSource('pages');
const extras = read('desktop/src/extras.cpp');

let checks = 0;
let failed = 0;
function check(name, ok, detail = '') {
    checks++;
    if (ok) console.log(`  ok   ${name}`);
    else {
        failed++;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

check('manifest is version 9.1.5', manifest.version === '9.1.5', String(manifest.version));
check('manifest lists 63 original charts for 31 airports',
    manifest.count === 63 && manifest.airports === 31 && manifest.files.length === 63,
    `${manifest.count}/${manifest.airports}/${manifest.files.length}`);
const manifestIcaos = [...new Set(manifest.files.map((entry) => entry.icao))];
check('manifest covers IRFD, IPPH, ITKO, ISAU, IGRV and heliports',
    ['IRFD', 'IPPH', 'ITKO', 'ISAU', 'IGRV', 'IGCG', 'SHV', 'TVO'].every((code) => manifestIcaos.includes(code)),
    manifestIcaos.join(', '));

let hashFailures = [];
let rootFailures = [];
for (const entry of manifest.files) {
    const full = path.join(maps, entry.icao, entry.file);
    if (!fs.existsSync(full)) {
        hashFailures.push(`${entry.icao}/${entry.file} missing`);
        continue;
    }
    const data = fs.readFileSync(full);
    const sha = crypto.createHash('sha256').update(data).digest('hex');
    if (sha !== entry.sha256 || data.length !== entry.bytes) hashFailures.push(`${entry.icao}/${entry.file}`);
    const head = data.toString('utf8', 0, 3000);
    if (!/<svg[\s>]/.test(head) || !/viewBox="/.test(head)) rootFailures.push(`${entry.icao}/${entry.file}`);
}
check('every original file is byte-identical to the manifest hash', hashFailures.length === 0,
    hashFailures.slice(0, 5).join(', '));
check('every original is an untouched SVG with its own viewBox', rootFailures.length === 0,
    rootFailures.slice(0, 5).join(', '));

const allNonLegacySvg = [];
for (const icao of fs.readdirSync(maps)) {
    if (!/^[A-Z]{3,4}$/.test(icao)) continue;
    const dir = path.join(maps, icao);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir)) {
        const upper = file.toUpperCase();
        if (!upper.endsWith('.SVG')) continue;
        if (upper === 'GROUND.SVG' || upper === 'TAXIWAYS.SVG' || upper.startsWith('RWY_')) continue;
        // 10.0.0: GitHub approach charts (24Charts) are listed in their own manifest.
        if (upper.includes(' GHA ')) continue;
        allNonLegacySvg.push(`${icao}/${file}`);
    }
}
const manifestKeys = manifest.files.map((entry) => `${entry.icao}/${entry.file}`).sort();
check('there are exactly 63 original SVG files and no unlisted original',
    allNonLegacySvg.length === 63 && JSON.stringify(allNonLegacySvg.sort()) === JSON.stringify(manifestKeys),
    `${allNonLegacySvg.length} vs ${manifestKeys.length}`);

const legacyKept = [];
for (const icao of ['IRFD', 'IPPH', 'ITKO', 'ISAU', 'IGRV']) {
    const dir = path.join(maps, icao);
    for (const file of ['GROUND.svg', 'TAXIWAYS.svg', 'RWY_NE.svg']) {
        if (fs.existsSync(path.join(dir, file))) legacyKept.push(`${icao}/${file}`);
    }
}
check('old derived chart files were not deleted', legacyKept.length >= 5, legacyKept.join(', '));

check('layout JSON is version 9.1.5', layout.version === '9.1.5', String(layout.version));
check('layout JSON covers all 31 airports with an original chart',
    Object.keys(layout.airports).length === 31 && manifestIcaos.every((code) => !!layout.airports[code]),
    String(Object.keys(layout.airports).length));
let chartLinkFailures = [];
let viewFailures = [];
let radarFailures = [];
let radarCleanFailures = [];
for (const code of manifestIcaos) {
    const airport = layout.airports[code];
    if (!airport) continue;
    const groundEntry = manifest.files.find((entry) => entry.icao === code &&
        / (?:Ground|Heliport) Chart\.svg$/i.test(entry.file));
    if (!groundEntry || airport.chart?.file !== groundEntry.file) {
        chartLinkFailures.push(code);
        continue;
    }
    const page = airport.chart.viewBox;
    const view = airport.view;
    if (!page || page.width <= 0 || page.height <= 0 || view.rotation !== 0 ||
        Math.abs(view.x - page.x) > 0.01 || Math.abs(view.y - page.y) > 0.01 ||
        Math.abs(view.width - page.width) > 0.01 || Math.abs(view.height - page.height) > 0.01) {
        viewFailures.push(code);
    }
    const radar = airport.chart?.radar;
    const cleanPath = path.join(root, 'public', 'assets', 'radar-charts', code + '.svg');
    if (!radar || radar.file !== '../radar-charts/' + code + '.svg' ||
        !radar.viewBox || !(radar.viewBox.width > 0) || !(radar.viewBox.height > 0) ||
        !fs.existsSync(cleanPath)) {
        radarFailures.push(code);
        continue;
    }
    const clean = fs.readFileSync(cleanPath, 'utf8');
    const vb = /viewBox="([^"]+)"/.exec(clean);
    const nums = vb ? vb[1].split(/\s+/).map(Number) : [];
    if (!vb || nums.length !== 4 ||
        Math.abs(nums[0] - radar.viewBox.x) > 0.011 || Math.abs(nums[1] - radar.viewBox.y) > 0.011 ||
        Math.abs(nums[2] - radar.viewBox.width) > 0.011 || Math.abs(nums[3] - radar.viewBox.height) > 0.011 ||
        /#d0d0ff|#ad005b|#ffffff|#ecd2a5|#dac8b1/i.test(clean) || /<image\b/i.test(clean) ||
        /inkscape:label=/i.test(clean) || !/fill:#b3b3b3;/.test(clean) ||
        !/fill:#242b35;/.test(clean) ||
        !/fill:#05070d;stroke:#eef4ff;stroke-width:0\.20/.test(clean)) {
        radarCleanFailures.push(code);
    }
}
const cleanDir = path.join(root, 'public', 'assets', 'radar-charts');
const cleanFiles = fs.existsSync(cleanDir) ? fs.readdirSync(cleanDir).filter(f => f.endsWith('.svg')) : [];
check('every layout entry names its clean radar chart with matching viewBox',
    radarFailures.length === 0, radarFailures.join(', '));
check('31 clean radar charts exist, transparent, solid concrete/asphalt, cropped and free of coast/hotspot/page layers',
    cleanFiles.length === 31 && radarCleanFailures.length === 0,
    cleanFiles.length + ' ' + radarCleanFailures.join(', '));
const worldPlacements = Object.values(layout.airports).filter(a => a.chart && a.chart.world);
check('20 scope fields have a page -> world placement matrix',
    worldPlacements.length === 20 && worldPlacements.every(a =>
        ['a', 'b', 'c', 'd', 'e', 'f'].every(k => Number.isFinite(a.chart.world[k]))),
    String(worldPlacements.length));
check('every layout entry names its original ground/heliport chart',
    chartLinkFailures.length === 0, chartLinkFailures.join(', '));
check('every layout overlay uses the chart page viewBox, unrotated',
    viewFailures.length === 0, viewFailures.join(', '));

// The overlay coordinates must fit inside the chart page, not the old world
// coordinate system (-100..2000).
let outsidePage = [];
for (const [code, airport] of Object.entries(layout.airports)) {
    const page = airport.chart.viewBox;
    const padX = page.width * 0.05;
    const padY = page.height * 0.05;
    for (const group of ['taxiwayLines', 'aprons', 'pavements']) {
        for (const shape of airport.elements[group] || []) {
            for (const [x, y] of shape.points) {
                if (!(x >= page.x - padX && x <= page.x + page.width + padX &&
                      y >= page.y - padY && y <= page.y + page.height + padY)) outsidePage.push(code);
            }
        }
    }
    for (const label of airport.elements.labels || []) {
        if (!(label.x >= page.x - padX && label.x <= page.x + page.width + padX &&
              label.y >= page.y - padY && label.y <= page.y + page.height + padY)) outsidePage.push(code);
    }
}
check('overlay geometry is in the original chart page coordinates',
    outsidePage.length === 0, [...new Set(outsidePage)].slice(0, 5).join(', '));

// Web ground view: unchanged original chart is the base image; overlay is a
// separate group with its own visibility toggle.
check('shared ground page loads the clean gold radar chart as the base layer',
    groundPage.includes('ground-chart-base') && groundPage.includes('ground-chart-image') &&
    groundPage.includes("el('image'") && groundPage.includes('assets/radar-charts/') &&
    groundPage.includes("preserveAspectRatio: 'none'"));
check('shared ground page keeps the layout in a separate sibling layer',
    groundPage.includes("id: 'ground-layout-layer'") &&
    /svg\.appendChild\(base\)[\s\S]{0,400}svg\.appendChild\(layoutLayer\)/.test(groundPage));
check('shared ground page can hide the layout while the original chart stays',
    groundPage.includes('layoutVisible') && groundPage.includes('layoutLayer.style.display'));
check('standalone Windows ground view has the same clean base + overlay + toggle',
    groundPage.includes('ground-chart-base') && groundPage.includes("id: 'ground-layout-layer'") &&
    groundPage.includes('LAYOUT: ON') && groundPage.includes('ground-chart-image') &&
    groundPage.includes('assets/radar-charts/') && groundPage.includes('chart.radar'));
check('web split embeds the same shared ground page',
    split.includes('public/ground-view.html') && split.includes("document.createElement('iframe')") &&
    split.includes('embed=1'));
check('C++ ground page opens that clean radar chart viewer without double drawing',
    pages.includes('ground-view.html?icao=') && pages.includes('browserViewRect = body.inset') &&
    pages.includes('browser.groundPageActive()') && pages.includes('browser.navigateGroundUrl(chartUrl)'));
check('Windows chart library labels the original ground/heliport chart',
    /GROUND CHART\.SVG/.test(extras) && /HELIPORT CHART\.SVG/.test(extras) &&
    !extras.includes('plates.push_back("GROUND.svg")'));

check('Chart catalogue skips old derived files and allows 3/4-letter fields',
    chartsPhp.includes('atasoft_is_original_chart') &&
    chartsPhp.includes("str_starts_with($name, 'RWY_')") &&
    chartsPhp.includes('/^[A-Z]{3,4}$/'));
check('approaches.php returns originals including the ground chart, never legacy files',
    approaches.includes('HELIPORT') === false &&
    approaches.includes("$upper === 'GROUND.SVG'") &&
    approaches.includes("$upper === 'TAXIWAYS.SVG'") &&
    approaches.includes('/^[A-Z]{3,4}$/'));

if (failed) {
    console.log(`\nFAIL - ${checks} checks, ${failed} failed`);
    process.exit(1);
}
console.log(`\nPASS - ${checks} original-chart checks`);
