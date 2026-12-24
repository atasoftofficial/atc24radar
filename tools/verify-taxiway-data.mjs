import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.2 ground layout overlay check.
//
// ONE file feeds the overlay in the website and the Windows app:
//   public/assets/maps/airport-layouts.json
// It is generated from the ORIGINAL ptfs-charts <ICAO> Ground Chart.svg /
// Heliport Chart.svg by tools/build-airport-layouts.mjs. This test reads the
// shipped file, not a second generated copy, so the two applications can never
// disagree.
//
// It checks:
//   1. all 31 fields with an original chart have a layout entry;
//   2. every entry names the unchanged original chart and uses its page viewBox;
//   3. every point and label sits inside that field's chart bounds/page;
//   4. the counts match the arrays (no invented gate, fuel point or hangar);
//   5. the known totals and the four reference fields IRFD/IPPH/ITKO/ISAU;
//   6. both clients draw the original chart as the base layer and this JSON as
//      a separate overlay layer with its own toggle.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const json = JSON.parse(read('public/assets/maps/airport-layouts.json'));
const airports = json.airports || {};
const manifest = JSON.parse(read('public/assets/maps/ptfs-charts-manifest.json'));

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
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const inside = (x, y, b, pad = 0.02) =>
    finite(x) && finite(y) &&
    x >= b.minX - pad && x <= b.maxX + pad &&
    y >= b.minY - pad && y <= b.maxY + pad;

const expected = [
    'IBAR', 'IBLT', 'IBRD', 'IBTH', 'IDCS', 'IGAR', 'IGCG', 'IGRV', 'IHEN', 'IIAB',
    'IJAF', 'IKFL', 'ILAR', 'ILKL', 'IMLR', 'IOCG', 'IPAP', 'IPCG', 'IPPH', 'IRFD',
    'ISAU', 'ISCM', 'ISKP', 'ITEY', 'ITKO', 'ITRC', 'IUFO', 'IZCG', 'IZOL', 'SHV', 'TVO',
];

check('the layout file is version 9.1.5', json.version === '9.1.5', String(json.version));
check('the layout file names its original chart source',
    /(?:Ground|Heliport) Chart\.svg/.test(json.source || '') && !/\bGROUND\.svg\b/.test(json.source || ''));
check('the layout file keeps the CC BY-SA 4.0 attribution',
    json.license === 'CC BY-SA 4.0' && /ptfs-charts/.test(json.attribution || ''));
check('all 31 original-chart fields have a layout',
    Object.keys(airports).length === 31 && expected.every((icao) => airports[icao]),
    Object.keys(airports).join(', '));

const totals = {
    taxiwayLines: 0, taxiwayLabels: 0, gates: 0, fuel: 0, hangars: 0,
    runwayNumbers: 0, aprons: 0, pavements: 0, buildings: 0, apronLabels: 0,
};
const kinds = ['taxiway', 'stand', 'fuel', 'hangar', 'apron', 'building', 'runway', 'compass'];

const manifestIcaos = [...new Set(manifest.files.map((entry) => entry.icao))];
for (const icao of manifestIcaos) {
    const airport = airports[icao];
    check(`${icao} has chart, source, view and bounds`, !!airport &&
        Array.isArray(airport.source) && airport.source.length > 0 &&
        typeof airport.chart?.file === 'string' && airport.chart.file.length > 0 &&
        finite(airport.chart?.viewBox?.width) && finite(airport.chart?.viewBox?.height) &&
        finite(airport.view?.x) && finite(airport.view?.y) &&
        finite(airport.view?.width) && finite(airport.view?.height) &&
        finite(airport.view?.rotation) &&
        finite(airport.bounds?.minX) && finite(airport.bounds?.minY) &&
        finite(airport.bounds?.maxX) && finite(airport.bounds?.maxY));
    if (!airport) continue;

    const view = airport.view;
    const bounds = airport.bounds;
    check(`${icao} view is positive and contains the chart bounds`,
        view.width > 0 && view.height > 0 && bounds.minX <= bounds.maxX && bounds.minY <= bounds.maxY &&
        view.x <= bounds.minX + 0.01 && view.y <= bounds.minY + 0.01 &&
        view.x + view.width >= bounds.maxX - 0.01 && view.y + view.height >= bounds.maxY - 0.01);
    check(`${icao} view is the original chart page, unrotated`,
        view.rotation === 0 &&
        Math.abs(view.width - airport.chart.viewBox.width) < 0.01 &&
        Math.abs(view.height - airport.chart.viewBox.height) < 0.01);

    check(`${icao} source plate is the original chart on disk`,
        airport.source[0] === airport.chart.file &&
        fs.existsSync(path.join(root, 'public/assets/maps', icao, airport.source[0])),
        airport.source.join(','));

    const elements = airport.elements || {};
    const labelCounts = Object.fromEntries(kinds.map((kind) => [kind, 0]));
    for (const label of elements.labels || []) {
        if (labelCounts[label.kind] !== undefined) labelCounts[label.kind]++;
    }

    for (const [key, totalKey] of [
        ['taxiwayLines', 'taxiwayLines'], ['aprons', 'aprons'], ['pavements', 'pavements'],
    ]) {
        check(`${icao} ${key} count matches the array`,
            Array.isArray(elements[key]) && elements[key].length === airport.counts[totalKey],
            `${elements[key]?.length} != ${airport.counts[totalKey]}`);
        totals[totalKey] += airport.counts[totalKey] || 0;
    }
    for (const [kind, totalKey] of [
        ['taxiway', 'taxiwayLabels'], ['stand', 'gates'], ['fuel', 'fuel'],
        ['hangar', 'hangars'], ['runway', 'runwayNumbers'],
        ['apron', 'apronLabels'], ['building', 'buildings'],
    ]) {
        check(`${icao} ${kind} count matches the labels`,
            labelCounts[kind] === airport.counts[totalKey],
            `${labelCounts[kind]} != ${airport.counts[totalKey]}`);
        totals[totalKey] += airport.counts[totalKey] || 0;
    }

    let pointsInside = true;
    for (const key of ['taxiwayLines', 'aprons', 'pavements']) {
        for (const shape of elements[key] || []) {
            const points = shape.points || [];
            if (points.length < 2) pointsInside = false;
            if (Array.isArray(points[0])) {
                // The shared JSON stores [x, y] pairs.
                for (const pair of points) {
                    if (!Array.isArray(pair) || pair.length < 2 ||
                        !inside(pair[0], pair[1], bounds)) pointsInside = false;
                }
            } else {
                if (points.length < 4 || points.length % 2 !== 0) pointsInside = false;
                for (let i = 0; i + 1 < points.length; i += 2) {
                    if (!inside(points[i], points[i + 1], bounds)) pointsInside = false;
                }
            }
        }
    }
    check(`${icao} every drawn point is inside its chart bounds`, pointsInside);

    const labelsInside = (elements.labels || []).every((label) =>
        inside(label.x, label.y, bounds, 0.5) && typeof label.text === 'string' &&
        label.text.length > 0 && kinds.includes(label.kind));
    check(`${icao} every label is inside its chart bounds and has a real kind`, labelsInside);

    check(`${icao} no label is invented when the chart has none`,
        (airport.counts.taxiwayLabels > 0) === labelCounts.taxiway > 0 &&
        (airport.counts.gates > 0) === labelCounts.stand > 0 &&
        (airport.counts.fuel > 0) === labelCounts.fuel > 0 &&
        (airport.counts.hangars > 0) === labelCounts.hangar > 0);
}

check('the published totals are 635 taxiway lines', totals.taxiwayLines === 635, String(totals.taxiwayLines));
check('the published totals are 317 taxiway letters', totals.taxiwayLabels === 317, String(totals.taxiwayLabels));
check('the published totals are 112 gates/stands', totals.gates === 112, String(totals.gates));
check('the published totals are 27 fuel points', totals.fuel === 27, String(totals.fuel));
check('the published totals are 35 hangar labels', totals.hangars === 35, String(totals.hangars));
check('the published totals are 78 runway numbers', totals.runwayNumbers === 78, String(totals.runwayNumbers));
check('the published totals are 164 apron shapes', totals.aprons === 164, String(totals.aprons));
check('the published totals are 307 pavement shapes', totals.pavements === 307, String(totals.pavements));

check('IPPH keeps its full layout', airports.IPPH?.counts.taxiwayLines === 106 &&
    airports.IPPH?.counts.taxiwayLabels === 34 && airports.IPPH?.counts.gates === 35 &&
    airports.IPPH?.counts.fuel === 2 && airports.IPPH?.counts.hangars === 2);
check('IRFD keeps its taxiways lettering and gates', airports.IRFD?.counts.taxiwayLines === 67 &&
    airports.IRFD?.counts.taxiwayLabels === 46 && airports.IRFD?.counts.gates === 20 &&
    airports.IRFD?.counts.fuel === 1);
check('ITKO keeps its taxiways lettering and gates', airports.ITKO?.counts.taxiwayLines === 132 &&
    airports.ITKO?.counts.taxiwayLabels === 59 && airports.ITKO?.counts.gates === 22 &&
    airports.ITKO?.counts.fuel === 1);
check('ISAU keeps its original chart overlay',
    airports.ISAU?.counts.taxiwayLines === 16 && airports.ISAU?.counts.taxiwayLabels === 5 &&
    airports.ISAU?.counts.gates === 4 && airports.ISAU?.counts.fuel === 1 &&
    airports.ISAU?.chart?.file === 'ISAU Ground Chart.svg');
check('IGRV archived original chart has a layout',
    airports.IGRV?.chart?.file === 'IGRV Ground Chart.svg' &&
    airports.IGRV?.counts.taxiwayLines === 23 && airports.IGRV?.counts.aprons === 1);
check('heliport originals are included',
    airports.IGCG?.chart?.file === 'IGCG Heliport Chart.svg' &&
    airports.IOCG?.chart?.file === 'IOCG Heliport Chart.svg');

const groundView = read('src/groundView.js');
const desktopView = [read('public/ground-view.html'), read('public/assets/ground-view-page.js'), read('public/assets/ground-view-page.css')].join('\n');
const app = cppSource('app');
const layoutData = read('desktop/src/layout_data.cpp');
const build = read('desktop/build.ps1');
const radar = cppSource('radar');
const extras = read('desktop/src/extras.cpp');
const pages = cppSource('pages');
check('the website reads the shared JSON', desktopView.includes('assets/maps/airport-layouts.json') && groundView.includes('public/ground-view.html'));
check('the Windows app reads the shared JSON', app.includes('loadAirportLayouts') &&
    app.includes('airport-layouts.json') && layoutData.includes('findAirportLayout'));
check('the build copies the JSON beside the exe', build.includes('airport-layouts.json') &&
    build.includes('layout_data.cpp'));
check('the radar draws the clean gold chart and not the old ground page only', radar.includes('ground_chart_data.h') &&
    radar.includes('ground_chart_labels.h') && radar.includes('drawGroundCharts') &&
    !extras.includes('ground_chart_data.h'));
check('web ground view shows the clean radar chart then the layout layer',
    desktopView.includes('ground-chart-base') && desktopView.includes('assets/radar-charts/') &&
    desktopView.includes("id: 'ground-layout-layer'") && desktopView.includes('LAYOUT: ON'));
check('standalone Windows ground view shows the clean radar chart then the layout layer',
    desktopView.includes('ground-chart-base') && desktopView.includes('assets/radar-charts/') &&
    desktopView.includes("id: 'ground-layout-layer'") && desktopView.includes('LAYOUT: ON'));
check('C++ ground page embeds the clean-chart viewer',
    pages.includes('ground-view.html?icao=') && pages.includes('browserViewRect = body.inset') &&
    pages.includes('browser.groundPageActive()') && pages.includes('browser.navigateGroundUrl(chartUrl)'));

if (failed) {
    console.error(`\nFAILED ${failed} of ${checks} checks`);
    process.exit(1);
}
console.log(`\nPASS - ${checks} layout checks`);
