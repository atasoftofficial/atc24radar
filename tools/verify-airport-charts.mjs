import { radarSourceText } from './radarSource.mjs';
// =============================================================================
// ATASOFT ATC24 Radar - v6.1.3 airport chart checks.
//
// WHAT IS CHECKED
//   * every published airport/runway pair has a threshold the runway-number
//     layer can paint;
//   * every TAXIWAYS.svg shipped by the charts is discovered automatically,
//     not left behind a manual checkbox;
//   * the approach/runway charts are styled instead of appended raw;
//   * the all-fields runway designator layer exists and redraws with zoom.
//
// The test reads the same data modules the radar imports, so it fails if a new
// airport is added without thresholds or if a chart layer stops being wired in.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mainJs = radarSourceText();
const { default: airports } = await import('../src/data/AirportInfo.js');
const { default: thresholds } = await import('../src/data/RunwayThresholds.js');

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

const airportCodes = Object.keys(airports);
const runwayPairs = [];
for (const [icao, meta] of Object.entries(airports)) {
    for (const rwy of (meta.runways || [])) {
        // IBAR is a placeholder record with "n/a" runways; it has no chart and
        // no threshold, so it is not a runway-number case.
        if (!/^\d{1,2}[LCR]?$/.test(String(rwy))) continue;
        runwayPairs.push(`${icao}-${rwy}`);
    }
}
const chartedAirportCodes = [...new Set(runwayPairs.map((key) => key.split('-')[0]))];

check('all charted airports have runway records', chartedAirportCodes.length >= 19, String(chartedAirportCodes.length));
check('all charted runway ends have a threshold', runwayPairs.every((key) => thresholds[key]),
    runwayPairs.filter((key) => !thresholds[key]).join(', '));
check('runway thresholds cover every charted airport', chartedAirportCodes.every((icao) =>
    Object.keys(thresholds).some((key) => key.startsWith(`${icao}-`))));

const taxiwayFiles = airportCodes
    .map((icao) => path.join(root, 'public', 'assets', 'maps', icao, 'TAXIWAYS.svg'))
    .filter((file) => fs.existsSync(file));
check('the chart set ships at least one TAXIWAYS overlay', taxiwayFiles.length >= 1, String(taxiwayFiles.length));
check('each shipped TAXIWAYS overlay is a real SVG',
    taxiwayFiles.every((file) => fs.readFileSync(file, 'utf8').includes('<svg')));

check('the Approach Selector recognises TAXIWAYS.svg', /TAXIWAYS\\.svg/i.test(mainJs));
check('the taxiway overlay is force-loaded and its box is locked',
    /checkbox\.disabled\s*=\s*true/.test(mainJs) && /loadApproachSVG\(icao,\s*file(?:,\s*requestSeq)?\)/.test(mainJs));
check('the taxiway overlay has its own larger lettering style',
    mainJs.includes('TAXIWAY_LABEL_MAX_PX') && mainJs.includes('TAXIWAY_LABEL_COLOR') &&
    mainJs.includes('applyTaxiwayChartStyle'));
check('approach/runway charts are styled as map artwork',
    mainJs.includes('applyApproachChartStyle') && /loadApproachSVG/.test(mainJs) &&
    /applyChartMapStyle\(importedSVG\)/.test(mainJs));
check('the 4 NM centreline gets its own accent', mainJs.includes("label.includes('centerline')"));
check('runway numbers are drawn for every threshold', mainJs.includes('drawAllRunwayNumbers') &&
    mainJs.includes('Object.assign({}, RunwayThresholds, runtimeRunwayThresholds)'));
check('runway numbers are rotated to the runway course', /rotate\(\$\{labelAngle/.test(mainJs));
check('the Approach Selector has a search field', fs.readFileSync(path.join(root, 'index.php'), 'utf8').includes('id="approach-search"'));
check('the list labels each plate type', mainJs.includes('function chartKindLabel') &&
    mainJs.includes("'RUNWAY'") && mainJs.includes("'TAXIWAYS'"));
check('the selector rebuilds on a search query', mainJs.includes('renderApproachToggles') &&
    mainJs.includes("getElementById('approach-search')"));
check('runway numbers restore leading zeroes', mainJs.includes("padStart(2, '0')"));
check('runway numbers are automatic (not in the Approach Selector)',
    /watchRunwayNumberZoom\(\)/.test(mainJs) && /runOnMapLoad/.test(mainJs));
check('the runway-number layer is pointer-transparent',
    mainJs.includes("layer.setAttribute('pointer-events', 'none')") &&
    mainJs.includes('RUNWAY_NUMBER_LAYER_ID'));
check('runway numbers stay on the wide ground view',
    !mainJs.includes('RUNWAY_NUMBER_MAX_VIEW_NM') &&
    mainJs.includes('RUNWAY_NUMBER_MIN_CHART_PX') &&
    mainJs.includes('scheduleRunwayNumberRedraw'));
check('the ILS cone is shorter than the 15 NM centreline',
    /RUNWAY_AID_CONE_NM\s*=\s*8/.test(mainJs) &&
    mainJs.includes('coneUnits') && mainJs.includes('RUNWAY_AID_LENGTH_NM'));
check('a late chart response cannot paint over a newer airport',
    mainJs.includes('approachListRequestSeq') &&
    /requestSeq !== approachListRequestSeq/.test(mainJs));

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
