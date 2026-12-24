#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-sentence-helper.mjs - the ATC Sentence Helper contract.
 *
 * Tests the SHIPPED src/atcPhrases.js (loaded here with its exports stripped,
 * no re-implementation) against real data from this project's own caches, and
 * statically checks the parts that only exist in the DOM (src/sentenceHelper.js)
 * plus the wiring in src/main.js and index.php.
 *
 * Every assertion below exists because the helper would be worse than useless
 * if it broke it:
 *   - a phrase must never invent the value it is missing,
 *   - a Center controller must never be handed a takeoff clearance,
 *   - no frequency, runway, level or squawk may appear from anywhere but the
 *     project's own records / the live feed,
 *   - nothing may be sent anywhere, ever.
 *
 * Run from the project root:
 *   node tools/verify-sentence-helper.mjs          (summary + failures)
 *   node tools/verify-sentence-helper.mjs --all    (every case listed)
 */
import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); return !!cond; };
const eq = (actual, expected, msg) => ok(actual === expected, `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);

// --- the shipped module, exports stripped --------------------------------
const src = fs.readFileSync('src/atcPhrases.js', 'utf8')
    .replace(/^export \{[\s\S]*?\};?/gm, '')
    .replace(/^export /gm, '');

const api = new Function(`${src}
return {
    PHRASE_VARIABLES, PHRASE_TEMPLATES, ROLE_LABELS, PHRASE_CATEGORY_ORDER,
    PILOT_PHRASE_TEMPLATES, PILOT_CATEGORY_ORDER,
    FEED_POSITION_ROLES, roleForFeedPosition, roleLabel, rolesFromPositions,
    placeholdersOf, templatesForRole, renderPhrase, confirmedRunway,
    firstKnownFix, flightLevelFromAltitude, buildPhraseVars, phraseContextNotice,
};`)();

const mainSrc = radarSourceText();
const helperSrc = fs.readFileSync('src/sentenceHelper.js', 'utf8');
const indexSrc = fs.readFileSync('index.php', 'utf8');
const airportInfo = new Function(`${fs.readFileSync('src/data/AirportInfo.js', 'utf8').replace(/^export default.*$/m, '').replace(/^export /gm, '')}\nreturn airports;`)();
const fixes = new Function(`${fs.readFileSync('src/data/fixes.js', 'utf8').replace(/^export default.*$/m, '').replace(/^export /gm, '')}\nreturn fixes;`)();
const fixIdentifiers = new Set(fixes.map(f => String(f.identifier).toUpperCase()));

// Real fixtures, straight from the project's own caches.
const fpls = JSON.parse(fs.readFileSync('cache/fpls.json', 'utf8'));
const acft = JSON.parse(fs.readFileSync('cache/acft-data.json', 'utf8'));
const controllers = JSON.parse(fs.readFileSync('cache/controllers.json', 'utf8'));

const log = (...args) => { if (DETAIL) console.log(...args); };

// ---------------------------------------------------------------------------
// 1. Template table integrity
// ---------------------------------------------------------------------------
const knownVars = new Set(Object.keys(api.PHRASE_VARIABLES));
const roles = new Set(Object.keys(api.ROLE_LABELS));
for (const t of api.PHRASE_TEMPLATES) {
    ok(Array.isArray(t.roles) && t.roles.length > 0, `template ${t.id} has no role`);
    for (const role of t.roles || []) ok(roles.has(role), `template ${t.id} names unknown role ${role}`);
    for (const name of api.placeholdersOf(t.template)) {
        ok(knownVars.has(name), `template ${t.id} uses {${name}}, which is not in PHRASE_VARIABLES - it could never be filled or reported`);
    }
    // One table holds both sides of the radio: a controller template's category
    // must be in the controller order, a pilot template's in the pilot order
    // (each side is sorted by its own), so a category cannot be free-floating.
    const order = (t.roles || []).includes('PILOT') ? api.PILOT_CATEGORY_ORDER : api.PHRASE_CATEGORY_ORDER;
    const orderName = order === api.PILOT_CATEGORY_ORDER ? 'PILOT_CATEGORY_ORDER' : 'PHRASE_CATEGORY_ORDER';
    ok(order.includes(t.category), `template ${t.id} has category "${t.category}" outside ${orderName}`);
    for (const name of t.editor || []) {
        ok(api.placeholdersOf(t.template).includes(name), `template ${t.id} marks ${name} as editor-only but does not use it`);
        ok(api.PHRASE_VARIABLES[name] && api.PHRASE_VARIABLES[name].editor === true,
            `template ${t.id} marks ${name} editor-only but PHRASE_VARIABLES does not`);
    }
}
ok(api.PHRASE_TEMPLATES.length >= 20, `only ${api.PHRASE_TEMPLATES.length} templates defined`);
const ids = api.PHRASE_TEMPLATES.map(t => t.id);
eq(new Set(ids).size, ids.length, 'template ids are not unique');
log(`templates: ${ids.length}, roles: ${[...roles].join(', ')}`);

// No literal frequency anywhere: every FREQ_* comes from AirportInfo.
for (const t of api.PHRASE_TEMPLATES) {
    ok(!/\b1[0-3]\d\.\d{1,3}\b/.test(t.template), `template ${t.id} hard-codes a frequency`);
}

// ---------------------------------------------------------------------------
// 2. Role filtering - the whole point of the helper
// ---------------------------------------------------------------------------
const idsFor = (role) => api.templatesForRole(role).map(t => t.id);
const center = idsFor('CENTER');
const tower = idsFor('TOWER');
const ground = idsFor('GROUND');
for (const clearance of ['twr-takeoff-clearance', 'twr-landing-clearance', 'twr-line-up-wait', 'twr-go-around']) {
    ok(!center.includes(clearance), `CENTER is offered the Tower clearance ${clearance}`);
    ok(!ground.includes(clearance), `GROUND is offered the Tower clearance ${clearance}`);
}
ok(tower.includes('twr-takeoff-clearance') && tower.includes('twr-landing-clearance'), 'TOWER lost its runway clearances');
ok(center.includes('ctr-climb-filed') && center.includes('ctr-handoff-twr-name'), 'CENTER lost its altitude/handoff phrases');
ok(ground.includes('gnd-taxi-to-runway') && ground.includes('gnd-handoff-tower'), 'GROUND lost its taxi/handoff phrases');
ok(ground.includes('gnd-ifr-clearance'), 'GROUND lost the IFR clearance');
ok(!tower.includes('gnd-taxi-to-runway'), 'TOWER is offered a taxi routing');
ok(idsFor('').length === 0, 'an unknown role still produced phrases');
ok(idsFor('NOPE').length === 0, 'an unknown role still produced phrases');
ok(idsFor('APPROACH').length === 0, 'the removed APPROACH role is still offered phrases');
log(`CENTER: ${center.length}, TOWER: ${tower.length}, GROUND: ${ground.length}, DELIVERY: ${idsFor('DELIVERY').length}`);

// ---------------------------------------------------------------------------
// 3. Rendering: a missing value is never invented
// ---------------------------------------------------------------------------
const phrase = api.PHRASE_TEMPLATES.find(t => t.id === 'ctr-climb-filed');
const full = api.renderPhrase(phrase, { CALLSIGN: 'Delta-39W', FLIGHT_LEVEL: 'FL060' });
eq(full.text, 'Delta-39W, climb and maintain FL060.', 'a fully known phrase did not render');
ok(full.ok && full.missing.length === 0, 'a fully known phrase reports missing values');

const half = api.renderPhrase(phrase, { CALLSIGN: 'Delta-39W' });
eq(half.text, 'Delta-39W, climb and maintain {FLIGHT_LEVEL}.', 'a missing value was replaced by something');
ok(!half.ok, 'a phrase with a missing real value reported ok');
eq(half.missing.join(','), 'FLIGHT_LEVEL', 'the missing value was not reported');
ok(!/\bFL0\d\d\b/.test(half.text), 'a flight level appeared out of nowhere');

// Editor-only placeholders are not blocking, and are reported separately.
const heading = api.renderPhrase(api.PHRASE_TEMPLATES.find(t => t.id === 'ctr-heading'), { CALLSIGN: 'Delta-39W' });
ok(!heading.ok === false, 'an editor-only placeholder was treated as blocking');
eq(heading.text, 'Delta-39W, fly heading {ASSIGNED_HEADING}.', 'the assigned heading was pre-filled with something');
eq(heading.editorMissing.join(','), 'ASSIGNED_HEADING', 'the editor-only placeholder was not reported');
ok(heading.ok, 'a phrase whose only gaps are the controller\'s own should be usable');

// Blank / whitespace / null all count as missing, not as an empty string.
for (const blank of ['', '   ', null, undefined]) {
    const r = api.renderPhrase(phrase, { CALLSIGN: 'Delta-39W', FLIGHT_LEVEL: blank });
    ok(!r.ok && r.missing.includes('FLIGHT_LEVEL'), `a ${JSON.stringify(blank)} value was accepted as known`);
}

// ---------------------------------------------------------------------------
// 4. Filling from the real feed + a real filed plan
// ---------------------------------------------------------------------------
const realKey = Object.keys(acft)[0];
const realInfo = Object.assign({}, acft[realKey]);
const realFp = fpls.find(fp => String(fp.realcallsign || '').toLowerCase() === realKey.toLowerCase()) || fpls[0];
realInfo.flightPlan = realFp;
const positions = api.rolesFromPositions([{ holder: 'TestController', airport: 'IRFD', position: 'TWR' }]);
eq(positions.length, 1, 'a real CTR/TWR/GND position was not classified');
eq(positions[0].role, 'TOWER', 'a TWR position was not classified as TOWER');

const vars = api.buildPhraseVars({
    id: realKey,
    info: realInfo,
    airportInfo,
    roleContext: positions[0],
    atis: { letter: 'N', dep: ['25L'], arr: ['25L'], wind: '248/03', qnhSource: 'Q998' },
    squawk: '3434',
    runway: '25L',
    runwayAirport: 'IRFD',
    fixIdentifiers,
    icaoCallsign: 'ABC1234',
    aircraftCode: 'A333',
});
eq(vars.CALLSIGN, String(realFp.callsign), 'CALLSIGN did not come from the filed plan');
eq(vars.RADAR_KEY, realKey, 'RADAR_KEY is not the live feed key');
eq(vars.DEP, String(realFp.departing).toUpperCase(), 'DEP did not come from the filed plan');
// A real filed plan can name an airport this build's records do not carry
// (cache/fpls.json holds ITRC and IKFL). The contract is the same in both
// cases: resolve through the airport records when the airport is known, and
// stay EMPTY - reported as missing, never invented - when it is not.
const arrivalRecord = airportInfo[String(realFp.arriving).toUpperCase()];
eq(vars.ARR_NAME, arrivalRecord ? arrivalRecord.fullName : '', 'ARR_NAME did not resolve through this build\'s airport records');
if (!arrivalRecord) ok(vars.ARR_NAME === '', `an unknown arrival (${realFp.arriving}) was given a name`);
eq(vars.FLIGHT_LEVEL, String(realFp.flightlevel), 'FLIGHT_LEVEL did not come from the filed plan');
eq(vars.STATION, 'IRFD', 'STATION did not come from the held position');
eq(vars.FREQ_TOWER, String(airportInfo.IRFD.frequency.TWR), 'FREQ_TOWER did not come from the airport record');
ok(!Object.prototype.hasOwnProperty.call(airportInfo.IRFD.frequency, 'APP'), 'the airport record still carries an APP frequency');
ok(!('FREQ_APP' in vars), 'buildPhraseVars still provides an approach frequency');
ok(!('FREQ_APP' in api.PHRASE_VARIABLES), 'PHRASE_VARIABLES still defines FREQ_APP');
ok(!api.PHRASE_TEMPLATES.some(t => /\{FREQ_APP\}|\bAPPROACH\b|\bctr-handoff-app\b/.test(t.template) || /\bapp-/.test(t.id) || (t.roles || []).includes('APPROACH')),
    'a phrase template still offers an approach frequency or APPROACH role');
eq(vars.RWY, '25L', 'the published runway was not used');
eq(vars.ATIS_LETTER, 'N', 'the ATIS letter was not used');
eq(vars.WIND, '248/03', 'the ATIS wind was not used');
eq(vars.SQUAWK, '3434', 'the shared squawk was not used');
ok(vars.ALTITUDE.endsWith(' ft'), `ALTITUDE is not a real altitude reading (${vars.ALTITUDE})`);
ok(vars.HEADING.endsWith(' degrees'), `HEADING is not a real heading reading (${vars.HEADING})`);
eq(vars.ASSIGNED_HEADING, '', 'a controller-only value was pre-filled');
eq(vars.ASSIGNED_LEVEL, '', 'a controller-only value was pre-filled');
eq(vars.TAXI_ROUTE, '', 'a taxi routing was pre-filled with something');
log('filled vars from real data:', {
    CALLSIGN: vars.CALLSIGN, DEP: vars.DEP, ARR: vars.ARR, FL: vars.FLIGHT_LEVEL,
    RWY: vars.RWY, ATIS: vars.ATIS_LETTER, SQK: vars.SQUAWK, ALT: vars.ALTITUDE,
    NEXT_FIX: vars.NEXT_FIX,
});

// A frequency the airport record does not have must be missing, not guessed.
// Ground is the exception: IGAR has no GND, so Ground is worked over its TWR.
const noFreq = api.buildPhraseVars({ id: 'X-1', info: {}, airportInfo, roleContext: { role: 'GROUND', airport: 'IGAR' }, fixIdentifiers });
eq(noFreq.FREQ_GROUND, '125.6 (via TWR)', 'Ground did not fall back to the published Tower frequency');
ok(!('FREQ_APP' in noFreq), 'an approach frequency placeholder was still produced');
const noTwr = api.buildPhraseVars({ id: 'X-2', info: {}, airportInfo: { IGAR: { frequency: { CTR: 124.85 } } }, roleContext: { role: 'GROUND', airport: 'IGAR' }, fixIdentifiers });
eq(noTwr.FREQ_GROUND, '124.85 (via CTR)', 'Ground did not fall back to Centre when Tower and Ground are missing');
eq(noFreq.ALTITUDE, '', 'an altitude appeared with no live data');

// ---------------------------------------------------------------------------
// 5. NEXT_FIX: only a real record in the Fixes table
// ---------------------------------------------------------------------------
// Data-driven, not hardcoded: the answer must be the FIRST token of the route
// that is really a record in the Fixes table, whatever the table says.
const routeTokens = 'KENED2 KENED RENDR KNIFE KNIFE2'.split(' ');
const expectedNext = routeTokens.find(t => fixIdentifiers.has(t)) || '';
ok(expectedNext !== '', 'the fixture route has no real fix in it - the test proves nothing');
eq(api.firstKnownFix(routeTokens.join(' '), fixIdentifiers), expectedNext,
    'the next waypoint is not the first real fix of the filed route');
ok(fixIdentifiers.has(api.firstKnownFix(routeTokens.join(' '), fixIdentifiers)), 'NEXT_FIX is not a record from the Fixes table');
eq(api.firstKnownFix('GPS DIRECT', fixIdentifiers), '', 'a non-fix route token was offered as a waypoint');
eq(api.firstKnownFix('', fixIdentifiers), '', 'an empty route produced a waypoint');
eq(api.firstKnownFix('N/A', fixIdentifiers), '', 'a sentinel route produced a waypoint');
const notAFix = 'ZZZZQ';
ok(!fixIdentifiers.has(notAFix), 'the test fix accidentally exists in the Fixes table');
eq(api.firstKnownFix(`KENED2 ${notAFix}`, fixIdentifiers), '', `a name that is not in the Fixes table was offered as a waypoint`);

// ---------------------------------------------------------------------------
// 6. Runway / level helpers
// ---------------------------------------------------------------------------
eq(api.confirmedRunway(airportInfo, 'IRFD', '25L'), '25L', 'a real runway was rejected');
eq(api.confirmedRunway(airportInfo, 'IRFD', '99'), '', 'a runway the airport does not have was accepted');
eq(api.confirmedRunway(airportInfo, 'ZZZZ', '25L'), '', 'a runway was accepted for an airport this build has no record of');
eq(api.confirmedRunway(airportInfo, 'IRFD', ''), '', 'an empty runway was accepted');
eq(api.flightLevelFromAltitude(6000), 'FL060', 'altitude -> level conversion is wrong');
eq(api.flightLevelFromAltitude(0), '', 'a zero altitude produced a level');
eq(api.flightLevelFromAltitude(null), '', 'a missing altitude produced a level');

// ---------------------------------------------------------------------------
// 7. Role context rules
// ---------------------------------------------------------------------------
const none = api.phraseContextNotice([], ['IRFD', 'ITKO']);
ok(none.locked, 'with no position the helper unlocked its phrases');
ok(/sign in with Discord/i.test(none.detail) && /Bloxlink/i.test(none.detail), 'with no position the helper does not say how to fix it');
const atField = api.phraseContextNotice(positions, ['IRFD', 'ITKO']);
ok(!atField.locked && atField.role === 'TOWER' && atField.airport === 'IRFD', 'a position at the flight\'s own airport was not recognised');
const ctrPos = api.rolesFromPositions([{ holder: 'X', airport: 'ICCC', position: 'CTR' }]);
const ctrCtx = api.phraseContextNotice(ctrPos, ['IRFD', 'ITKO']);
ok(!ctrCtx.locked && ctrCtx.role === 'CENTER', 'a CTR position did not cover the flight');
const elsewhere = api.rolesFromPositions([{ holder: 'X', airport: 'ISAU', position: 'TWR' }]);
const wrong = api.phraseContextNotice(elsewhere, ['IRFD', 'ITKO']);
ok(wrong.locked, 'a position at an unrelated field unlocked role-specific phrases');
ok(/ISAU/.test(wrong.detail), 'the wrong-position notice does not name what the feed reports');
const unmapped = api.rolesFromPositions([{ holder: 'X', airport: 'IRFD', position: 'WAT' }]);
eq(unmapped[0].role, '', 'an unmapped feed position was forced into a role');
eq(api.roleForFeedPosition('GND'), 'GROUND', 'GND is not mapped to GROUND');
eq(api.roleForFeedPosition('TWR'), 'TOWER', 'TWR is not mapped to TOWER');
eq(api.roleForFeedPosition('CTR'), 'CENTER', 'CTR is not mapped to CENTER');
ok(api.rolesFromPositions(controllers.filter(c => c.holder).slice(0, 5)).length > 0 ||
    controllers.filter(c => c.holder).length === 0, 'no real online controller could be classified');
log('real online positions classified:', controllers.filter(c => c.holder).slice(0, 4).map(c => `${c.airport} ${c.position} -> ${api.roleForFeedPosition(c.position)}`));

// ---------------------------------------------------------------------------
// 8. Nothing is ever sent anywhere
// ---------------------------------------------------------------------------
for (const pattern of [/\bfetch\s*\(/, /XMLHttpRequest/, /new WebSocket/, /navigator\.sendBeacon/, /\.submit\s*\(/]) {
    ok(!pattern.test(src), `src/atcPhrases.js reaches the network (${pattern})`);
}
ok(!/\bfetch\s*\(/.test(helperSrc), 'src/sentenceHelper.js makes its own request instead of taking the data it is given');
ok(!/XMLHttpRequest/.test(helperSrc), 'src/sentenceHelper.js makes its own request');
ok(/Nothing is sent/.test(helperSrc), 'the helper no longer tells the controller that copying sends nothing');
ok(/clipboard/.test(helperSrc), 'the helper has no clipboard path');
// The copy feedback must never read as "sent".
for (const t of api.PHRASE_TEMPLATES) {
    ok(!/\bsent\b|\btransmitted\b|\bbroadcast\b/i.test(t.template), `template ${t.id} implies the phrase is transmitted`);
}

// ---------------------------------------------------------------------------
// 9. Wiring: settings off by default, additive to the panel
// ---------------------------------------------------------------------------
ok(/id="sentence-helper-toggle"/.test(indexSrc), 'index.php has no Sentence Helper setting');
ok(!/id="sentence-helper-toggle"[^>]*checked/.test(indexSrc), 'the Sentence Helper setting ships CHECKED - it must default to off');
ok(/atasoft_sentence_helper/.test(helperSrc), 'the helper\'s preference is not persisted');
eq(new Function(`${helperSrc.replace(/^import[\s\S]*?;\s*$/gm, '').replace(/^export \{[\s\S]*?\};?/gm, '')}
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
return isSentenceHelperEnabled();`)(), false, 'the helper is enabled before any preference is stored');

ok(/initSentenceHelper/.test(mainSrc), 'main.js never creates the helper');
ok(/\(sentenceHelper \|\| initSentenceHelper\(\)\)\.render\(id, info\)/.test(mainSrc), 'updateOverlay does not render the helper');
const renderCall = mainSrc.slice(mainSrc.indexOf('(sentenceHelper || initSentenceHelper()).render(id, info)'));
ok(/catch \(err\)/.test(renderCall.slice(0, 400)), 'the helper render is not isolated from the panel render');
ok(/getAtcPositions: \(\) => myAtcPositions\(\)/.test(mainSrc), 'the helper does not take its role from the existing online-ATC-name rule');
ok(/sentenceHelperToggle\.checked = isSentenceHelperEnabled\(\)/.test(mainSrc), 'applyPersistedSettings does not restore the helper toggle');
ok(/style-planner\.css/.test(indexSrc), 'index.php does not load the helper stylesheet');

// The helper must not touch what the panel already draws.
for (const forbidden of [/querySelector\('#flight-plan'\)/, /#fp-info/, /#detailed-info/, /#callsign-bar/, /#route-container/]) {
    ok(!forbidden.test(helperSrc), `src/sentenceHelper.js reaches into the existing panel (${forbidden})`);
}
ok(/appendChild\(overlay\)|overlay\.appendChild/.test(helperSrc), 'the helper no longer appends its own container');

// ---------------------------------------------------------------------------
// 10. Real-data smoke test: every held position on the real list gets phrases
// ---------------------------------------------------------------------------
let smoke = 0;
for (const holder of [...new Set(controllers.filter(c => c.holder).map(c => c.holder))]) {
    const pos = api.rolesFromPositions(controllers.filter(c => c.holder === holder));
    const ctx = api.phraseContextNotice(pos, ['IRFD', 'ITKO']);
    if (!ctx.role) continue;
    const list = api.templatesForRole(ctx.role);
    if (!list.length) fail(`real position ${ctx.airport} ${ctx.role} produced no phrases`);
    smoke++;
}
log(`real held positions giving a phrase set: ${smoke}`);

// ---------------------------------------------------------------------------
console.log(`sentence helper: ${failures.length ? 'FAIL' : 'PASS'} - role-filtered templates, values only from real data, nothing sent`);
if (failures.length) {
    console.error(`\nFAIL (${failures.length}):`);
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log(`PASS: ${api.PHRASE_TEMPLATES.length} templates over ${roles.size} roles; missing values stay visible and are reported.`);
