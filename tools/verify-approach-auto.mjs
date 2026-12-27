import { radarSourceText } from './radarSource.mjs';
// =============================================================================
// ATASOFT ATC24 Radar - v6.1.7 ATIS auto approach selector checks.
//
// WHY: "Follow ATIS" looked dead because v6.1.6 only searched the report for
// the words ILS or VISUAL. Real published reports usually say just
// "DEP RWY 8 ARR RWY 8", so nothing was ever selected from the report.
//
// This checks the pure parser against reports in that real shape, then checks
// that main.js/index.php actually wire the selection to the Approach Selector
// (auto ticks, manual override, status line, its own ATIS poll).
//
// Run from the project root:
//   node tools/verify-approach-auto.mjs
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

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
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- the parser, loaded from the very file the browser imports --------------
const parserSource = read('src/approachAtis.js').replace(/^export /gm, '');
const { parseAtisRunways, atisApproachCue } = new Function(
    `${parserSource}\nreturn { parseAtisRunways, atisApproachCue };`,
)();

// 1. The real cached report that exposed the bug: runways only, no ILS and no
//    VISUAL word anywhere.
const isau = [
    'ISAU ATIS INFO Y TIME 1941Z',
    'DEP RWY 8 ARR RWY 8',
    '139/03 9999 BKN039 01/01 Q1010',
    'TRANSITION LEVEL 030',
    'ACKNOWLEDGE RECEIPT OF INFORMATION Y',
    'END OF INFORMATION Y',
].join('\n');
const isauRunways = parseAtisRunways(isau);
check('a plain DEP/ARR report selects the arrival runway', eq(isauRunways.arrival, ['8']), JSON.stringify(isauRunways));
check('the same report keeps its departure runway separate', eq(isauRunways.departure, ['8']), JSON.stringify(isauRunways));
check('the runway report carries no approach cue', atisApproachCue(isau) === null, String(atisApproachCue(isau)));

// 2. Parallel runways and a leading zero.
const parallel = parseAtisRunways('XXXX ATIS INFO A\nDEP RWY 25L/25R ARR RWY 07L');
check('parallel departure runways are both read', eq(parallel.departure, ['25L', '25R']), JSON.stringify(parallel));
check('a leading zero is normalised', eq(parallel.arrival, ['7L']), JSON.stringify(parallel));

// 3. One-line report: the METAR behind the runways must not become a runway.
const oneLine = parseAtisRunways('EGLL ATIS INFO A DEP RWY 27R ARR RWY 27L 250/12KT 9999 Q1013');
check('a one-line report stops at the runway list', eq(oneLine.arrival, ['27L']), JSON.stringify(oneLine));
check('the departure side of a one-line report is not the arrival runway',
    eq(oneLine.departure, ['27R']), JSON.stringify(oneLine));

// 4. Runways joined by a word.
check('runways joined by AND are both read',
    eq(parseAtisRunways('ARR RWY 36 AND 18').arrival, ['36', '18']),
    JSON.stringify(parseAtisRunways('ARR RWY 36 AND 18')));

// 5. Approach cues.
check('ILS is an instrument cue', atisApproachCue('ILS RWY 25L') === 'instrument');
check('RNAV is an instrument cue', atisApproachCue('RNAV APPROACH IN USE') === 'instrument');
check('VISUAL is a visual cue', atisApproachCue('VISUAL APPROACHES IN USE') === 'visual');
check('VFR is a visual cue', atisApproachCue('VFR CIRCUIT') === 'visual');
check('an instrument cue wins over a stray visual word',
    atisApproachCue('ILS RWY 25L, VISUAL REPORTED') === 'instrument');

// --- wiring in the app ------------------------------------------------------
const main = radarSourceText();
const index = read('index.php');
const css = read('public/style.css');

check('main.js imports the ATIS parser', /from '\.\/approachAtis\.js\?v=[0-9]+'/.test(main));
check('the ATIS report selects the arrival runway',
    main.includes('applyAtisRunwaySelection(field, arrival.length ? arrival : departure)'));
check('auto-selected runways are tracked apart from manual ticks',
    main.includes('const runwayAidsAuto = new Set();') && main.includes('const runwayAidsManual = new Set();'));
check('a manual tick outranks a visual report', main.includes('if (runwayAidsManual.size) next = true;'));
check('a manual tick always redraws the aid', main.includes('atisApproachAllowed = true;\n                runwayAidsEnabled.add(key);'));
check('auto-selected runways are marked in the selector', main.includes("' · ATIS'"));
check('the auto selector has its own ATIS poll', main.includes('const APPROACH_ATIS_POLL_MS = 10000;'));
check('the overlay shows what the report selected', index.includes('id="atis-approach-status"'));
check('the status line has styling', css.includes('.atis-approach-status'));
check('the settings note explains the automatic selection',
    index.includes('"Follow ATIS" also picks the arrival') && index.includes('a manual tick always wins'));
// ATASOFT: the ATIS-selected runway must draw its ILS cone with no click. The
// report can arrive before the map SVG is built, and the boundary artwork used
// to re-parse the whole SVG (wiping the aid layer); both paths now redraw it.
check('the stored ATIS report is re-applied once the map/selector exists',
    main.includes('reapplyAtisApproachSelection(airportSelector.value)'));
check('the runway-aid layer is redrawn after the map artwork loads',
    main.includes('if (runwayAidsEnabled.size) redrawAllRunwayAids();'));
check('the boundary SVG is appended as a node instead of re-parsing innerHTML',
    main.includes('svg.appendChild(boundaries)') && main.includes('document.importNode(parsed.documentElement, true)')
    && !main.includes("const svg = document.getElementById('map-svg')\n                    svg.innerHTML += boundariesText"));
check('a stored report survives the selector reset for its own field',
    main.includes('if (!lastAtisApproach || lastAtisApproach.field !== icao)'));
check('an empty aid layer is rebuilt on the next ATIS pass',
    main.includes('if ((vis.lines || vis.cones) && runwayAidsEnabled.size && (!layer || !layer.children.length))'));

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
