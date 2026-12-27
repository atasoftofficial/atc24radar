import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    whatIfVector,
    declutterState,
    declutterTagLines,
    buildFlightStrips,
    moveStrip,
    serializeStrips,
    parseStrips,
    controllerProfileSlot,
    saveControllerProfile,
    loadControllerProfile,
    replayTimelineEvents,
    replayEventPercent,
    createTaxiRoute,
    addTaxiPoint,
    undoTaxiPoint,
    taxiRouteLengthNm,
    encodeTaxiRoute,
    decodeTaxiRoute,
    taxiShareUrl,
    taxiPadFromLayout,
    taxiPadPoint,
    taxiRouteViewPoints,
    atisDiff,
    emptyPersonalStats,
    recordPersonalStat,
    personalStatsSummary,
    trainingFromReplay,
    trainingScore,
    answerTraining,
} from '../src/v101Tools.js';
import { stripBoard } from '../src/v101/panel/strips.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
function ok(cond, label) {
    checks += 1;
    if (!cond) {
        console.error(`FAIL: ${label}`);
        process.exit(1);
    }
}
function eq(a, b, label) {
    ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
}
const close = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const NM = 33.0714286;

const target = { id: 'AAL1', callsign: 'AAL1', x: 0, y: 0, altitude: 10000, speed: 180, heading: 0 };
const cross = { id: 'DAL2', callsign: 'DAL2', x: 4 * NM, y: 2 * NM, altitude: 10000, speed: 180, heading: 270 };
const result = whatIfVector(target, [target, cross], 90);
ok(result.conflicts.some((item) => item.callsign === 'DAL2'), 'what-if finds a conflict on the proposed heading');
ok(result.created.length === 1 && result.created[0].callsign === 'DAL2', 'what-if marks the new conflict');
eq(result.path.length, 2, 'what-if returns the vector end points');
const cleared = whatIfVector({ ...target, heading: 90 }, [target, cross], 270);
ok(!cleared.conflicts.some((item) => item.callsign === 'DAL2'), 'what-if clears the conflict on the opposite heading');
ok(cleared.resolved.includes('DAL2'), 'what-if reports the resolved conflict');
const high = { ...cross, altitude: 11000 };
ok(!whatIfVector(target, [target, high], 90).conflicts.length, '1000 ft vertical separation clears the conflict');
const sameSpeed = { id: 'PAR', callsign: 'PAR', x: 2 * NM, y: 0, altitude: 10000, speed: 180, heading: 0 };
ok(whatIfVector(target, [target, sameSpeed], 0).conflicts.length === 1, 'parallel same-speed traffic at 2 NM conflicts');

eq(declutterState({ rangeNm: 20, trafficCount: 8 }).level, 'full', 'low density keeps full tags');
eq(declutterState({ rangeNm: 140, trafficCount: 8 }).level, 'compact', 'wide range compacts tags');
eq(declutterState({ rangeNm: 240, trafficCount: 8 }).level, 'minimal', 'very wide range hides tags');
eq(declutterState({ rangeNm: 20, trafficCount: 60 }).level, 'minimal', 'dense traffic hides tags');
const compact = declutterState({ rangeNm: 140, trafficCount: 10 });
const row = { callsign: 'AAL1', altitude: 10000, speed: 180, type: 'A320' };
eq(declutterTagLines(row, false, compact).join('|'), 'AAL1|10000', 'compact tags keep callsign and altitude');
eq(declutterTagLines(row, true, compact).join('|'), 'AAL1|10000|180|A320', 'selected tags stay complete');

const feed = [
    { id: 'A1', callsign: 'A1', ground: true, altitude: 0, dep: 'LTFM', arr: 'LTBA' },
    { id: 'B1', callsign: 'B1', ground: false, altitude: 4000, dep: 'LTFM', arr: 'LTBA' },
    { id: 'C1', callsign: 'C1', ground: false, altitude: 30000, dep: 'LTBA', arr: 'LTFM' },
];
let board = buildFlightStrips(feed, 'LTBA');
eq(board.TAXI.length, 1, 'ground traffic lands in TAXI');
eq(board.ARR[0].callsign, 'B1', 'arriving aircraft lands in ARR');
eq(board.DEP[0].callsign, 'C1', 'other traffic lands in DEP');
board = moveStrip(board, 'A1', 'DEP');
eq(board.DEP[0].callsign, 'A1', 'dragged strip moves to the target bay');
ok(parseStrips(serializeStrips(board), feed, 'LTBA').DEP.some((s) => s.callsign === 'A1'), 'strip board survives save and reload');
const withNew = parseStrips(serializeStrips(board), [...feed, { id: 'D1', callsign: 'D1', ground: false, altitude: 9000, arr: 'LTBA' }], 'LTBA');
ok(withNew.ARR.some((s) => s.callsign === 'D1'), 'new live traffic still lands on a saved strip board');
const stripStore = { text: '' };
globalThis.window = { localStorage: { getItem: (key) => (key === 'atasoft_v101_strips' ? stripStore.text : null) } };
const stripApi = (rows) => ({ rows: () => rows, station: () => 'LTBA' });
ok(stripBoard(stripApi(feed)).DEP.some((s) => s.callsign === 'C1'), 'strip board renders live traffic when nothing is saved');
ok(stripBoard(stripApi([...feed, { id: 'D1', callsign: 'D1', ground: false, altitude: 9000, arr: 'LTBA' }])).ARR.some((s) => s.callsign === 'D1'), 'strip board shows a new arrival on the next render without a stored order');
stripStore.text = serializeStrips(board);
ok(stripBoard(stripApi(feed)).DEP[0].callsign === 'A1', 'saved strip order is applied on render');
const savedNewBoard = stripBoard(stripApi([...feed, { id: 'D1', callsign: 'D1', ground: false, altitude: 9000, arr: 'LTBA' }]));
ok(savedNewBoard.DEP[0].callsign === 'A1' && savedNewBoard.ARR.some((s) => s.callsign === 'D1'), 'saved strip order keeps new live traffic visible without a drag');
delete globalThis.window;

eq(controllerProfileSlot('Istanbul Ground'), 'GND', 'ground position maps to GND');
eq(controllerProfileSlot('LTFM_TWR'), 'TWR', 'tower position maps to TWR');
eq(controllerProfileSlot('APP'), 'CTR', 'approach position maps to CTR');
let store = {};
store = saveControllerProfile(store, 'GND', { range: 12.5 }, 100);
eq(loadControllerProfile(store, 'GND').range, 12.5, 'profile saves the range');
ok(loadControllerProfile(store, 'TWR') === null, 'empty slot returns null');
store = saveControllerProfile(store, 'GND', { range: 9999 }, 200);
eq(loadControllerProfile(store, 'GND').range, 400, 'profile range is clamped');

const points = [
    { ts: 100, x: 0, y: 0, alt: 0, gs: 0, hdg: 0, ground: 1, emergency: 1 },
    { ts: 110, x: 1, y: 0, alt: 0, gs: 0, hdg: 0, ground: 1 },
    { ts: 120, x: 2, y: 0, alt: 100, gs: 80, hdg: 0, ground: 0 },
    { ts: 160, x: 5, y: 0, alt: 800, gs: 90, hdg: 0, ground: 0 },
    { ts: 220, x: 9, y: 0, alt: 500, gs: 80, hdg: 0, ground: 0 },
    { ts: 250, x: 11, y: 0, alt: 0, gs: 20, hdg: 0, ground: 1 },
    { ts: 280, x: 12, y: 0, alt: 300, gs: 80, hdg: 0, ground: 0 },
    { ts: 320, x: 16, y: 0, alt: 900, gs: 90, hdg: 0, ground: 0 },
];
const events = replayTimelineEvents(points);
eq(events.map((e) => e.type).join(','), 'emergency,landing,go-around', 'replay events detect emergency, landing and go-around');
eq(replayEventPercent({ ts: 220 }, 120, 320), 50, 'event maps to timeline percent');
const provided = replayTimelineEvents(points, [{ ts: 5, type: 'conflict', label: 'CONFLICT DAL2' }]);
eq(provided[0].label, 'CONFLICT DAL2', 'server events are preferred when present');

let route = createTaxiRoute('AAL1', 'LTFM');
route = addTaxiPoint(route, 10, 20);
route = addTaxiPoint(route, 30, 40);
route = addTaxiPoint(route, 30, 40);
eq(route.points.length, 2, 'duplicate taxi points are ignored');
eq(taxiRouteLengthNm(route), 1.41, 'taxi route length is computed in NM');
const encoded = encodeTaxiRoute(route);
const decoded = decodeTaxiRoute(encoded);
eq(decoded.callsign, 'AAL1', 'taxi link keeps the callsign');
eq(decoded.points.length, 2, 'taxi link keeps the points');
eq(decodeTaxiRoute('bad'), null, 'bad taxi link is rejected');
ok(taxiShareUrl('https://atc24radar.atasoft.xyz/', route).includes('?taxi='), 'share link includes the taxi parameter');
eq(undoTaxiPoint(route).points.length, 1, 'undo removes the last taxi point');
eq(decodeTaxiRoute(encodeURIComponent(encoded)).points.length, route.points.length, 'percent-encoded share payload decodes');

const layouts = JSON.parse(read('public/assets/maps/airport-layouts.json'));
const irfd = taxiPadFromLayout(layouts.airports.IRFD, 'IRFD');
ok(irfd && irfd.hasGeometry && irfd.taxiways.length === layouts.airports.IRFD.elements.taxiwayLines.length, 'taxi pad carries the real IRFD chart taxiways');
eq(irfd.aprons.length, layouts.airports.IRFD.elements.aprons.length, 'taxi pad carries the published aprons');
eq(irfd.pavements.length, layouts.airports.IRFD.elements.pavements.length, 'taxi pad carries the published pavements');
eq(irfd.labels.length, layouts.airports.IRFD.elements.labels.length, 'taxi pad carries the published chart labels');
const mid = taxiPadPoint({ x: 50, y: 50 }, irfd.view);
ok(close(mid.x, 105) && close(mid.y, 148.5), 'taxi route percent maps onto the chart base view');
eq(taxiRouteViewPoints(route, irfd.view).length, 2, 'route view points are computed for every route point');
const igcg = taxiPadFromLayout(layouts.airports.IGCG, 'IGCG');
ok(igcg && igcg.hasGeometry === false && igcg.labels.length > 0, 'fields without taxiway geometry are flagged instead of drawing an invented grid');
let padded = 0;
let bare = 0;
for (const [code, airport] of Object.entries(layouts.airports)) {
    const pad = taxiPadFromLayout(airport, code);
    ok(Boolean(pad), `taxi pad maps airport ${code}`);
    if (pad.hasGeometry) padded += 1; else bare += 1;
}
eq(padded + bare, 31, 'all 31 airports are covered by the taxi pad');

const diff = atisDiff('WIND 180/5\nQNH 1013\nRWY 18', 'WIND 200/10\nQNH 1013\nRWY 36');
ok(diff.changed && diff.added === 2 && diff.removed === 2, 'ATIS diff reports added and removed lines');
eq(diff.lines.filter((l) => l.kind === 'same').length, 1, 'ATIS diff keeps unchanged lines');
ok(!atisDiff('', 'QNH 1013').changed, 'first ATIS report has no change highlight');

let stats = emptyPersonalStats();
stats = recordPersonalStat(stats, { type: 'track', callsign: 'AAL1', ts: 1 });
stats = recordPersonalStat(stats, { type: 'track', callsign: 'AAL1', ts: 2 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'LTFM', ts: 3 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'ltba', ts: 4 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'LTBA', ts: 5 });
stats = recordPersonalStat(stats, { type: 'minute', minutes: 3, ts: 6 });
const summary = personalStatsSummary(stats);
eq(summary.controlled, 2, 'personal stats count controlled aircraft');
eq(summary.minutes, 3, 'personal stats count work minutes');
eq(summary.topAirports[0].code, 'LTBA', 'top airport is sorted by use');

const scenario = trainingFromReplay({ callsign: 'AAL1', events }, points);
ok(scenario && scenario.callsign === 'AAL1', 'training scenario is built from a replay');
ok(scenario.focus === 'Emergency priority handling', 'emergency replay picks the emergency lesson');
ok(scenario.traffic.length >= 2 && scenario.steps.length === 4, 'training scenario carries traffic samples and steps');
eq(trainingFromReplay({}, [{ ts: 1 }]), null, 'too short replay makes no scenario');
eq(scenario.questions.length, 4, 'training scenario carries four scored questions');
ok(scenario.questions.every((q) => q.options.length >= 2 && q.options.length <= 4 && q.correct >= 0 && q.correct < q.options.length), 'every training question has 2 to 4 options and a valid answer key');
eq(scenario.questions[0].options[scenario.questions[0].correct], 'AAL1', 'callsign question answers with the training callsign');
ok(scenario.questions.every((q) => new Set(q.options).size === q.options.length), 'training question options are unique');
eq(scenario.questions[3].options[scenario.questions[3].correct], 'Emergency priority handling', 'focus question answers with the scenario focus');
const flatPoints = [
    { ts: 0, x: 0, y: 0, alt: 1000, gs: 90, hdg: 0, ground: 0 },
    { ts: 100, x: 1, y: 0, alt: 1100, gs: 90, hdg: 0, ground: 0 },
    { ts: 200, x: 2, y: 0, alt: 1300, gs: 90, hdg: 0, ground: 0 },
];
const flatScenario = trainingFromReplay({ callsign: 'AAL1', events: [] }, flatPoints);
ok(flatScenario.questions.length === 4 && flatScenario.questions[1].prompt.includes('traffic samples'), 'no-event scenario asks the sample count');
eq(flatScenario.questions[1].options[flatScenario.questions[1].correct], '3', 'sample count question answers with the traffic sample count');
ok(flatScenario.questions[2].prompt.includes('last recorded altitude'), 'no-event scenario asks the last altitude');
eq(flatScenario.questions[2].options[flatScenario.questions[2].correct], '1300 FT', 'last altitude question answers with the last replay altitude');
let run = { step: 0, answers: [] };
run = answerTraining(run, scenario, scenario.questions[0].correct);
run = answerTraining(run, scenario, (scenario.questions[0].correct + 1) % scenario.questions[0].options.length);
eq(run.answers[0], scenario.questions[0].correct, 'a chosen training answer locks and cannot be replaced');
const partial = trainingScore(scenario, run.answers);
ok(partial.correct === 1 && partial.total === 4 && partial.percent === 25, 'training score counts correct answers and percent');
const allRight = trainingScore(scenario, scenario.questions.map((q) => q.correct));
ok(allRight.correct === 4 && allRight.percent === 100, 'four correct answers score 100 percent');
const allWrong = trainingScore(scenario, scenario.questions.map((q) => (q.correct + 1) % q.options.length));
ok(allWrong.correct === 0 && allWrong.percent === 0, 'wrong answers score 0 percent');
ok(scenario.steps.every((step, i) => close(Number(step.at), [0, 0.35, 0.7, 1][i], 1e-9)), 'training steps carry the 0 / 0.35 / 0.7 / 1 seek fractions');
ok(scenario.steps.some((step) => step.instruction.includes(events[0].label)), 'training steps come from the recording events');

for (const name of ['shared', 'whatIf', 'declutter', 'strips', 'profiles', 'events', 'taxi', 'atis', 'stats', 'training']) {
    ok(fs.existsSync(path.join(root, 'src', 'v101', `${name}.js`)), `web feature module src/v101/${name}.js exists`);
}
ok(fs.existsSync(path.join(root, 'src', 'v101', 'panel', 'uiShared.js')), 'web panel module src/v101/panel/uiShared.js exists');
for (const name of ['whatIf', 'declutter', 'strips', 'profiles', 'events', 'taxi', 'atis', 'stats', 'training']) {
    ok(fs.existsSync(path.join(root, 'src', 'v101', 'panel', `${name}.js`)), `web panel module src/v101/panel/${name}.js exists`);
}
const panelShell = read('src/v101Panel.js');
ok(panelShell.includes("from './v101/panel/whatIf.js") && panelShell.includes("from './v101/panel/training.js"), 'web panel shell composes the nine tab modules');
ok(!panelShell.includes("createElement('style')") && !panelShell.includes('style.textContent'), 'web panel styles live in the static stylesheet');
ok(read('public/style-v101.css').includes('#v101-overlay .v101-quiz') && !read('public/style-v101.css').includes('background-image'), 'v101 stylesheet is static and has no invented taxi grid');
ok(read('index.php').includes('public/style-v101.css'), 'index.php links the static v101 stylesheet');
ok(read('src/groundView.js').includes("type: 'taxi'") && !read('src/groundView.js').includes('renderTaxiOverlay'), 'web ground split posts the taxi route into the shared page');
const groundPage = read('public/assets/ground-view-page.js');
ok(groundPage.includes('ground-taxi-layer') && groundPage.includes("payload.type === 'taxi'"), 'shared ground page draws the taxi route layer');
const groundHtml = read('public/ground-view.html');
const expectedSri = 'sha256-' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'public/assets/ground-view-page.js'))).digest('base64');
ok(groundHtml.includes(`integrity="${expectedSri}"`), 'ground-view.html carries the current ground page integrity hash');
ok(read('src/v101/panel/taxi.js').includes('taxiPadForLayouts') && !read('src/v101/panel/taxi.js').includes('v101-pad" data-v101-pad><svg viewBox="0 0 100 100"'), 'web taxi pad draws the chart layout, not a percentage grid');

const logicFiles = ['v101_features', 'v101_whatif', 'v101_declutter', 'v101_strips', 'v101_profiles', 'v101_events', 'v101_taxi', 'v101_atis', 'v101_stats', 'v101_training'];
const pageFiles = ['pages_v101', 'v101_pages_whatif', 'v101_pages_declutter', 'v101_pages_strips', 'v101_pages_profiles', 'v101_pages_events', 'v101_pages_taxi', 'v101_pages_atis', 'v101_pages_stats', 'v101_pages_training'];
let cppLogic = '';
for (const name of logicFiles) {
    ok(fs.existsSync(path.join(root, 'desktop', 'src', `${name}.cpp`)), `C++ feature module desktop/src/${name}.cpp exists`);
    cppLogic += read(`desktop/src/${name}.cpp`) + '\n';
}
let cppPages = '';
for (const name of pageFiles) {
    ok(fs.existsSync(path.join(root, 'desktop', 'src', `${name}.cpp`)), `C++ page module desktop/src/${name}.cpp exists`);
    cppPages += read(`desktop/src/${name}.cpp`) + '\n';
}
const cpp = cppLogic + cppPages;
const page = cppPages;
for (const name of ['whatIfVector', 'declutterState', 'buildFlightStrips', 'moveStrip', 'saveControllerProfile',
    'loadControllerProfile', 'replayTimelineEvents', 'addTaxiPoint', 'encodeTaxiRoute', 'decodeTaxiRoute',
    'atisDiff', 'recordPersonalStat', 'trainingFromReplay', 'trainingScore', 'answerTraining', 'taxiShareUrl', 'replayEventPercent']) {
    ok(cpp.includes(name), `C++ port defines ${name}`);
}
for (const marker of ['v101:tab:', 'v101:whatif:', 'v101:declutter:toggle', 'v101:strip:', 'v101:profile:save',
    'v101:taxi:pad', 'v101:training:build', 'v101:training:answer:', 'v101:training:next']) {
    ok(page.includes(marker), `desktop page handles ${marker}`);
}
ok(!cpp.includes('v101:taxi:cell:') && !read('desktop/src/v101_pages_taxi.cpp').includes('gridRows'), 'C++ taxi pad uses chart geometry instead of a clickable grid');
ok(read('desktop/src/v101_pages_taxi.cpp').includes('findAirportLayout') && read('desktop/src/v101_pages_taxi.cpp').includes('taxiwayLines')
    && read('desktop/src/v101_pages_taxi.cpp').includes('aprons') && read('desktop/src/v101_pages_taxi.cpp').includes('pavements')
    && read('desktop/src/v101_pages_taxi.cpp').includes('layout->labels'), 'C++ taxi pad draws the real chart layout elements');
ok(read('desktop/src/v101_pages_taxi.cpp').includes('NO TAXIWAY GEOMETRY IN THE CHART DATA'), 'C++ taxi pad states when the chart has no taxiway geometry');
const header = read('desktop/src/v101_features.h');
ok(header.includes('struct WhatIfState') && header.includes('struct StripsState') && header.includes('struct ProfilesState')
    && header.includes('struct EventsState') && header.includes('struct TaxiState') && header.includes('struct AtisState')
    && header.includes('struct StatsState') && header.includes('struct TrainingRunState') && header.includes('struct DeclutterPrefs'),
    'C++ V101State is composed of per-feature sub-structs');
ok(header.includes('std::vector<double> stepAt;') && header.includes('std::vector<TrainingQuestion> questions;'), 'C++ training scenario carries step fractions and questions');
ok(!header.includes('bool declutterEnabled') && !header.includes('bool trainingReady'), 'C++ V101State no longer holds a flat feature grab bag');
const trainingCpp = read('desktop/src/v101_training.cpp');
for (const prompt of ['Which callsign is the training flight?', 'Which event is first in the recording?', 'How many traffic samples does the scenario carry?',
    'Which event is last in the recording?', 'What is the last recorded altitude?', 'What is the training focus?']) {
    ok(trainingCpp.includes(prompt), `C++ training asks "${prompt}"`);
}
for (const focusText of ['Emergency priority handling', 'Go-around and re-sequencing', 'Approach to landing sequence', 'Vector and sequencing', 'Ground movement and taxi']) {
    ok(trainingCpp.includes(focusText), `C++ training carries focus option "${focusText}"`);
}
ok(trainingCpp.includes('scenario.stepAt = {0.0, 0.35, 0.7, 1.0};'), 'C++ training scenario uses the same step fractions as web');
ok(read('desktop/src/v101_pages_training.cpp').includes('scenario.stepAt') && read('desktop/src/v101_pages_training.cpp').includes('replayProgress = (float)seek'), 'C++ training seeks the replay cursor from the scenario steps');
ok(read('desktop/src/v101_pages_training.cpp').includes('std::floor(at * (double)scenario.traffic.size())') && !read('desktop/src/v101_pages_training.cpp').includes('fractions['), 'C++ training step traffic uses the same seek fraction as web');
ok(read('desktop/src/v101_features.h').includes('bool locked = false;') && read('desktop/src/v101_pages_taxi.cpp').includes('!v101.taxi.locked &&') && read('desktop/src/v101_pages_taxi.cpp').includes('v101.taxi.locked = true;'), 'C++ taxi route locks on the first point and survives selection changes like web');
ok(read('desktop/src/v101_pages_taxi.cpp').includes('if (label.centered) tx -= ui.textWidth(wide, size, false, true) * 0.5f;') && !read('desktop/src/v101_pages_taxi.cpp').includes('label.centered || label.kind != "stand"'), 'C++ taxi pad label anchoring matches the web anchor rule');
ok(!read('src/v101/panel/strips.js').includes('cachedBoard') && read('src/v101/panel/strips.js').includes('return saved ? parseStrips(saved, rows, api.station()) : buildFlightStrips(rows, api.station());'), 'web strips panel recomputes the board from current live rows on every render');
ok(!read('src/v101/taxi.js').includes('taxiRouteSvgPoints') && !read('src/v101Tools.js').includes('taxiRouteSvgPoints') && !read('src/v101/panel/strips.js').includes('parseStripOrder') && !read('src/v101/panel/profiles.js').includes('export { writeStore }'), 'dead v10.1 re-exports are removed');
ok(read('desktop/src/v101_pages_training.cpp').includes('trainingScore') && read('desktop/src/v101_pages_training.cpp').includes('QUIZ SCORE'), 'C++ training page shows the scored result');
ok(read('desktop/src/v101_pages_training.cpp').includes('!answered'), 'C++ training next step is disabled until the question is answered');
const build = read('desktop/build.ps1');
for (const name of [...logicFiles, ...pageFiles]) ok(build.includes(name === 'pages_v101' ? "'pages_v101.cpp'" : `'${name}'`), `desktop/build.ps1 compiles ${name}`);
const api = read('api-replay.php');
const replayExtras = read('inc/replay-extras.php');
ok(replayExtras.includes('function atasoft_replay_events') && api.includes("$meta['events'] ="), 'replay API returns timeline events');
ok(page.includes('regSetString(HKEY_CURRENT_USER, PREFS_KEY'), 'C++ prefs save through the shared registry helper');
ok(page.includes('v101::decodeTaxiRoute'), 'C++ taxi share import decodes the link');
ok(read('desktop/src/radar_traffic.cpp').includes('v101::declutterState') && read('desktop/src/radar_traffic.cpp').includes('v101.declutter.enabled'), 'C++ scope data blocks apply smart declutter');
ok(cppLogic.includes("if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');"), 'C++ filterChars uppercases input before filtering');
ok(cppLogic.includes('percentDecode') && cppLogic.includes('percentEncode'), 'C++ taxi share payload is percent encoded and decoded');
const hover = read('src/hover.js');
ok(hover.includes('declutterState') && hover.includes('currentDeclutter') && hover.includes('DECLUTTER_KEY'), 'web scope tags apply smart declutter through the declutter module');
ok(read('src/radarCore.js').includes('export function setScopeZoom'), 'radar core exposes a scope zoom setter');
ok(read('src/replayScope.js').includes('paintReplayEvents'), 'replay bar draws timeline event markers');
ok(read('src/v101/panel/whatIf.js').includes('atasoft:v101-hdg'), 'web what-if apply arms the HDG tool');
eq(declutterState({ rangeNm: 20, trafficCount: 14 }).level, 'compact', 'ordinary busy scope declutters detail');

const groundInput = read('desktop/src/app_input.cpp');
ok(groundInput.includes('groundZoomAt(delta > 0.0f ? 0.9f : 1.1f, x, y)'), 'C++ ground wheel zoom matches the web wheel sign and step');
ok(groundInput.includes('layoutViewH = layoutViewH * factor;'), 'C++ ground wheel zoom keeps the base view aspect ratio');
ok(groundInput.includes('layout->hasRadarView ? layout->radarW : layout->viewW'), 'C++ ground zoom bounds use the published radar view');
const actions = read('desktop/src/app_actions.cpp');
ok(actions.includes('groundZoomBy(id == "ground:zoom:in" ? 0.82f : 1.22f)'), 'C++ ground zoom buttons use the web 0.82 / 1.22 factors');
ok(groundPage.includes("zoomBy(0.82)") && groundPage.includes('zoomBy(1.22)') && groundPage.includes('event.deltaY < 0 ? 0.9 : 1.1'), 'web ground wheel and buttons keep the same zoom contract');
ok(read('desktop/src/app_selftest.cpp').includes('add("groundwheel", {}, 240.0f)'), 'hidden selftest wheel step zooms in with the web sign');
const layoutData = read('desktop/src/layout_data.cpp');
ok(layoutData.includes('radarView') && read('desktop/src/pages_ground.cpp').includes('layout->hasRadarView ? layout->radarX : layout->viewX'), 'C++ native ground view starts on the same radar viewBox as the web page');
ok(read('desktop/src/pages_ground.cpp').includes('qaGroundLabels') && read('desktop/src/pages_ground.cpp').includes('qaGroundZoom'), 'C++ hidden QA exports drawn ground labels and zoom');
ok(read('desktop/src/app_frame.cpp').includes('"{\\"type\\":\\"taxi\\",\\"route\\":null}"') || read('desktop/src/app_frame.cpp').includes('type\\":\\"taxi'), 'C++ host pushes the taxi route into the shared ground page');
ok(read('desktop/src/pages.cpp').includes('drawGroundTaxiOverlay(gbody)') && !read('desktop/src/pages.cpp').includes('const float margin = std::min(gbody.w, gbody.h)'), 'C++ ground taxi overlay uses the chart camera through its module');
ok(read('desktop/src/app.h').includes('void drawGroundTaxiOverlay(Rect body);') && read('desktop/src/app.h').includes('bool handleV101WhatIf(const std::string& id);'), 'C++ per-feature page methods are declared on App');

console.log(`${checks} checks, 0 failed`);
console.log('RESULT: PASS');
