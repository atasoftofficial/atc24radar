#!/usr/bin/env node
/*
 * verify-scope-alerts.mjs - the airspace entry/exit contract.
 *
 * Settings -> Alerts & Audio adds three signals: an ATIS change chime, and an
 * airspace enter/exit chime + mark for a CENTRE controller. The audio itself is
 * two oscillators and cannot be heard in CI, but the decisions around it can be
 * wrong in ways nobody notices until a controller is on a busy sector:
 *
 *   - a chime for an aircraft that merely left the FEED (landed, logged off),
 *     which is not an airspace exit at all;
 *   - a burst of "enter" marks for everything already inside the moment the
 *     position or the radius is switched on;
 *   - an exit for an aircraft that was never inside (the circle is not a box -
 *     the check has to be radial);
 *   - chimes firing when the ATC name holds no position at this airport;
 *   - a radius setting that silently becomes NaN or 0 and matches nothing.
 *
 * This file tests src/scopeAlerts.js in Node and checks that src/main.js is
 * wired to it.
 *
 *   node tools/verify-scope-alerts.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const source = readFileSync(join(root, 'src', 'scopeAlerts.js'), 'utf8');
const toastSource = readFileSync(join(root, 'src', 'scopeToasts.js'), 'utf8');
const { createScopeToasts, summariseCallsigns } = await import('data:text/javascript;base64,' + Buffer.from(toastSource, 'utf8').toString('base64'));
const {
    SCOPE_ALERT_DEFAULT_RADIUS_NM,
    defaultScopeAlertSettings,
    loadScopeAlertSettings,
    saveScopeAlertSettings,
    positionsHeldBy,
    positionsHeldForField,
    centreCodeForField,
    resolveScopePositions,
    splitEmergencyEntries,
    pickOutboundField,
    SCOPE_ASSUMED_POSITION,
    createAirspaceWatcher,
    clockPosition,
    playScopeChime,
    unlockScopeAudio,
} = await import('data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64'));

const mainSrc = readFileSync(join(root, 'src', 'main.js'), 'utf8').replace(/\r/g, '');
const cssSrc = readFileSync(join(root, 'public', 'style.css'), 'utf8').replace(/\r/g, '');
const indexSrc = readFileSync(join(root, 'index.php'), 'utf8').replace(/\r/g, '');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// The circle helper: world map units per nautical mile, as main.js/centre.js
// define it (3307.14286 studs per NM, positions in the feed are studs * 100).
const NM_TO_UNITS = 3307.14286 / 100;
// at(x, y) takes NAUTICAL MILES from the airspace centre and builds a feed
// record (the feed reports world map units * 100).
const at = (x, y) => ({ position: { x: x * NM_TO_UNITS * 100, y: y * NM_TO_UNITS * 100 } });
const geometry = (radiusNM) => ({ cx: 0, cy: 0, radiusUnits: radiusNM * NM_TO_UNITS });

// ---------------------------------------------------------------------------
// 1. Nothing is reported while the watcher is off
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    const result = watcher.update({ 'AAL1': at(1, 1) }, geometry(40));
    ok(result.entered.length === 0 && result.exited.length === 0,
        'an inactive watcher reported a transition (it would chime with no CENTRE position)');
    ok(playScopeChime('enter') === false, 'playScopeChime returned true with no Web Audio (Node)');
    unlockScopeAudio(); // must be a no-op here, not a throw
}

// ---------------------------------------------------------------------------
// 2. Arming is silent; only later crossings are reported
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    const first = watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2) }, geometry(40));
    ok(first.entered.length === 0, 'arming the watcher sounded for everything already inside');

    const second = watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2), 'BAW9': at(3, 0) }, geometry(40));
    ok(second.entered.length === 1 && second.entered[0] === 'BAW9',
        'a new aircraft inside the airspace was not reported once');
    ok(second.exited.length === 0, 'a new aircraft inside was also reported as exiting');

    const third = watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2), 'BAW9': at(3, 0) }, geometry(40));
    ok(third.entered.length === 0 && third.exited.length === 0,
        'the same aircraft was reported again on the next poll');

    // Still inside, one mile short of the boundary: no exit.
    const edgeIn = watcher.update({ 'AAL1': at(39.9, 0), 'AAL2': at(2, 2), 'BAW9': at(3, 0) }, geometry(40));
    ok(edgeIn.exited.length === 0, 'an aircraft inside the radius was reported as leaving');
    // One mile past it: exit, once.
    const edgeOut = watcher.update({ 'AAL1': at(40.1, 0), 'AAL2': at(2, 2), 'BAW9': at(3, 0) }, geometry(40));
    ok(edgeOut.exited.length === 1 && edgeOut.exited[0] === 'AAL1',
        'an aircraft past the radius was not reported as leaving');
    const again = watcher.update({ 'AAL1': at(41, 0), 'AAL2': at(2, 2), 'BAW9': at(3, 0) }, geometry(40));
    ok(again.exited.length === 0, 'the same exit was reported twice');
}

// ---------------------------------------------------------------------------
// 3. A radial boundary, not a square one
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    watcher.update({}, geometry(40));
    // 30 NM out on both axes is 42.4 NM away: outside a 40 NM circle, inside a
    // 40 NM square.
    const corner = watcher.update({ 'X': at(30, 30) }, geometry(40));
    ok(corner.entered.length === 0, 'the airspace was treated as a square (a diagonal corner counted as inside)');
    // 28 NM out on both axes is 39.6 NM: inside.
    const radial = watcher.update({ 'X': at(30, 30), 'Y': at(28, 28) }, geometry(40));
    ok(radial.entered.length === 1 && radial.entered[0] === 'Y',
        'a diagonal position inside the circle was not reported');
    // Z appears on the other diagonal; X drops out of the feed in the same poll
    // (which must not sound an exit).
    const next = watcher.update({ 'Y': at(28, 28), 'Z': at(-28, -28) }, geometry(40));
    ok(next.entered.length === 1 && next.entered[0] === 'Z', 'a target inside the radius was not reported');
    ok(next.exited.length === 0, 'the aircraft that left the feed was reported as an airspace exit');
}

// ---------------------------------------------------------------------------
// 4. Leaving the feed is not an airspace exit
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2) }, geometry(40));
    // AAL2 disappears from the feed entirely (landed / disconnected).
    const afterDrop = watcher.update({ 'AAL1': at(1, 1) }, geometry(40));
    ok(afterDrop.exited.length === 0,
        'an aircraft that left the feed was reported as leaving the airspace');
    ok(watcher.snapshot().has('AAL1'), 'the remaining aircraft was dropped from the tracked set');
}

// ---------------------------------------------------------------------------
// 5. Switching off forgets the scope; switching on again stays quiet
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    watcher.update({ 'AAL1': at(1, 1) }, geometry(40));
    watcher.setActive(false);
    ok(watcher.snapshot().size === 0, 'switching the watcher off kept the old scope');
    watcher.setActive(true);
    const rearm = watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2) }, geometry(40));
    ok(rearm.entered.length === 0, 're-arming sounded for traffic that was already there');
}

// ---------------------------------------------------------------------------
// 6. Bad geometry never turns into a burst of exits
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    watcher.update({ 'AAL1': at(1, 1) }, geometry(40));
    const broken = watcher.update({ 'AAL1': at(1, 1) }, { cx: NaN, cy: 0, radiusUnits: 100 });
    ok(broken.exited.length === 0, 'an unknown airspace centre was reported as everyone leaving');
    const zero = watcher.update({ 'AAL1': at(1, 1) }, { cx: 0, cy: 0, radiusUnits: 0 });
    ok(zero.exited.length === 0, 'a zero radius was reported as everyone leaving');
}

// ---------------------------------------------------------------------------
// 7. Position lookup: the ATC list is the only authority
// ---------------------------------------------------------------------------
{
    const atc = [
        { airport: 'IRFD', position: 'CTR', holder: 'SaabirAlam' },
        { airport: 'IRFD', position: 'GND', holder: 'someone_else' },
        { airport: 'IMLR', position: 'TWR', holder: 'SaabirAlam' },
    ];
    ok(JSON.stringify(positionsHeldBy(atc, 'SaabirAlam', 'IRFD')) === '["CTR"]',
        'the CENTRE position of a name was not found (case/airport matching)');
    ok(JSON.stringify(positionsHeldBy(atc, ' saabiralam ', 'irfd')) === '["CTR"]',
        'the position lookup is case- or whitespace-sensitive');
    ok(positionsHeldBy(atc, 'SaabirAlam', 'IMLR').join() === 'TWR',
        'a position at another airport was not found');
    ok(positionsHeldBy(atc, '', 'IRFD').length === 0, 'an empty ATC name matched a position');
    ok(positionsHeldBy(atc, 'SaabirAlam', 'IGAR').length === 0, 'a position at an unstaffed airport matched');
    ok(positionsHeldBy(null, 'SaabirAlam', 'IRFD').length === 0, 'a missing ATC list matched a position');
}

// ---------------------------------------------------------------------------
// 7b. Centre codes: the airspace over a field is published under "XXCC"
//
// The online list publishes a big airspace as its own station (IRCC over IRFD,
// IZCC over IZOL, IPCC over IPPH ...), never under the field's code. A lookup
// that only asked for the field code therefore found nothing, which is exactly
// why a real centre controller heard no entry/exit chime and saw no marks - the
// reported "an aircraft left ITKO and nothing happened".
// ---------------------------------------------------------------------------
{
    ok(centreCodeForField('IRFD') === 'IRCC', 'IRFD does not map to IRCC');
    ok(centreCodeForField('izol') === 'IZCC', 'the field -> centre mapping is case-sensitive');
    ok(centreCodeForField('ITKO') === 'ITCC', 'ITKO does not map to ITCC');
    ok(centreCodeForField('IPPH') === 'IPCC', 'IPPH does not map to IPCC');
    ok(centreCodeForField('IPAP') === null, 'IPAP still invents IPCC instead of leaving it to IPPH');
    ok(centreCodeForField('IGAR') === 'IRCC', 'IGAR does not fall under Rockford centre IRCC');
    ok(centreCodeForField('IGRV') === 'IGCC', 'IGRV does not map to IGCC');
    ok(centreCodeForField('') === null && centreCodeForField(null) === null,
        'an empty airport code produced a centre code');
    ok(centreCodeForField('ISS') === null && centreCodeForField('TOKYO') === null,
        'a non-field code produced a centre code');

    const atc = [
        { airport: 'IZCC', position: 'CTR', holder: 'Centre_Guy' },
        { airport: 'IRCC', position: 'CTR', holder: 'Other_Guy' },
        { airport: 'ITKO', position: 'TWR', holder: 'Tower_Guy' },
        { airport: 'ITKO', position: 'GND', holder: 'Ground_Guy' },
        { airport: 'IBCC', position: 'CTR', holder: 'Bart_Guy' },
        { airport: 'IPCC', position: 'CTR', holder: 'Perth_Guy' },
        { airport: 'IGCC', position: 'CTR', holder: 'Kef_Guy' },
    ];
    ok(positionsHeldForField(atc, 'Centre_Guy', 'IZOL').join() === 'CTR',
        'a CTR held under a centre code is not credited to the field under it');
    ok(positionsHeldForField(atc, 'Other_Guy', 'IZOL').length === 0,
        'a centre position over a DIFFERENT field was credited to this one');
    ok(positionsHeldForField(atc, 'Perth_Guy', 'IPPH').join() === 'CTR',
        'IPCC CTR was not credited to its real field IPPH');
    ok(positionsHeldForField(atc, 'Perth_Guy', 'IPAP').length === 0,
        'IPCC CTR was credited to IPAP as well');
    ok(positionsHeldForField(atc, 'Kef_Guy', 'IGRV').join() === 'CTR',
        'IGCC CTR was not credited to its real field IGRV');
    ok(positionsHeldForField(atc, 'Other_Guy', 'IGAR').join() === 'CTR',
        'IRCC CTR was not credited to IGAR');
    ok(positionsHeldForField(atc, 'Kef_Guy', 'IGAR').length === 0,
        'IGCC CTR was credited to IGAR');
    ok(positionsHeldForField(atc, 'Tower_Guy', 'ITKO').join() === 'TWR',
        'a TWR position at the field itself was lost');
    ok(positionsHeldForField(atc, 'Centre_Guy', 'ITKO').length === 0,
        'a centre with no relation to the field was credited to it');
    ok(positionsHeldForField(atc, '', 'IZOL').length === 0, 'an empty name matched through a centre code');

    // main.js must use the centre-aware lookup, and arm the alerts for the
    // positions that actually own airspace (not CTR only).
    ok(mainSrc.includes('positionsHeldForField'), 'main.js still looks up positions by field code only');
    ok(!mainSrc.includes('positionsHeldBy'), 'main.js still calls the field-only lookup');
    ok(/const AIRSPACE_POSITIONS = new Set\(\['TWR', 'APP', 'CTR'\]\)/.test(mainSrc),
        'the airspace alerts are not armed for TWR/APP/CTR positions');
    ok(mainSrc.includes('scopeHoldsAirspace') && /const watchAirspace = holdsAirspace/.test(mainSrc),
        'the watcher is not gated on holding an airspace position');
    ok(/Airspace alerts are off for/.test(mainSrc),
        'main.js never explains why the scope is silent (no position for the field)');
}

// ---------------------------------------------------------------------------
// 6b. Replacing the shape is not a mass crossing
//
// On a fresh load the first poll can still be the 40 NM circle (the chart has
// not been injected yet) and the next the drawn sector, which is smaller. The
// watcher reported that switch as ~15 "exits" at once for traffic that had not
// moved, until the shape identity became part of its state.
// ---------------------------------------------------------------------------
{
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    watcher.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2) }, { ...geometry(40), key: 'IRFD|circle|40' });
    // Same shape, one aircraft crosses out for real: reported.
    const realExit = watcher.update({ 'AAL1': at(60, 0), 'AAL2': at(2, 2) }, { ...geometry(40), key: 'IRFD|circle|40' });
    ok(realExit.exited.join() === 'AAL1', 'a real exit stopped being reported');

    const watcher2 = createAirspaceWatcher();
    watcher2.setActive(true);
    watcher2.update({ 'AAL1': at(1, 1), 'AAL2': at(2, 2), 'AAL3': at(3, 3) }, { ...geometry(40), key: 'IRFD|circle|40' });
    // The circle is replaced by a much smaller sector: everything that used to
    // be inside is now outside, but nothing moved. This must be silent.
    const switched = watcher2.update(
        { 'AAL1': at(60, 0), 'AAL2': at(60, 1), 'AAL3': at(60, 2) },
        { ...geometry(40), key: 'IRFD|chart|3' },
    );
    ok(switched.exited.length === 0 && switched.entered.length === 0,
        'swapping the drawn sector for the circle fallback reported a mass crossing');
    // ...and after the swap the watcher tracks the new shape normally.
    const afterSwap = watcher2.update({ 'AAL1': at(1, 1), 'AAL2': at(60, 1), 'AAL3': at(60, 2) }, { ...geometry(40), key: 'IRFD|chart|3' });
    ok(afterSwap.entered.join() === 'AAL1', 'a crossing after the shape changed was not reported');
    ok(mainSrc.includes('key: `${station}|'), 'main.js does not label the airspace shape it is watching');
}

// ---------------------------------------------------------------------------
// 7c. Whose airspace is it: roster, then Settings -> My Position, then CTR
//
// The reported failure was a name the online list did not carry at the field
// (a fresh claim, a list outage, a test name): every lookup returned [], the
// scope armed nothing, and an aircraft could cross the drawn boundary with no
// card, no ring and no chime. The roster still wins whenever it knows the name,
// so a listed controller is never scoped by a stale setting.
// ---------------------------------------------------------------------------
{
    ok(resolveScopePositions(['TWR'], 'CTR', 'Somebody').join() === 'TWR',
        'a Settings position overrode the online ATC list');
    ok(resolveScopePositions(['GND', 'TWR'], '', 'Somebody').join() === 'GND,TWR',
        'a listed name lost its positions when My Position was Auto');
    ok(resolveScopePositions([], 'APP', 'Somebody').join() === 'APP',
        'the Settings position was ignored for a name the list does not carry');
    ok(resolveScopePositions(null, 'ctr', 'Somebody').join() === 'CTR',
        'a lowercase Settings position was not accepted');
    ok(resolveScopePositions([], 'XYZ', 'Somebody').join() === SCOPE_ASSUMED_POSITION,
        'an unknown Settings position was accepted instead of falling back to CTR');
    ok(resolveScopePositions([], '', 'TESTCTR').join() === SCOPE_ASSUMED_POSITION,
        'a name the ATC list does not carry is left with no alerts at all (the reported bug)');
    ok(resolveScopePositions([], '', '   ').length === 0,
        'an empty name was given a position (a visitor would hear the scope chime)');
    ok(resolveScopePositions([], 'TWR', '').length === 0,
        'a Settings position was used with no ATC name at all');

    // main.js must resolve through that helper, and explain the fallback once.
    ok(mainSrc.includes('resolveScopePositions'), 'main.js does not use the roster -> Settings -> CTR resolution');
    ok(/Alerts on for \$\{station\} as/.test(mainSrc),
        'main.js never says which position the alerts are running as');
    ok(indexSrc.includes('id="scope-position"') && indexSrc.includes('Auto (online ATC list)'),
        'Settings has no My Position control');
    ok(mainSrc.includes("'scope-position'"), 'main.js does not read the My Position control');
}

// ---------------------------------------------------------------------------
// 7d. Clock position: "2 o'clock, 1.2 NM" must mean what a controller reads
//
// The traffic alert now says WHERE the conflicting aircraft is as well as how
// far. A wrong sector sends the controller's eyes to the wrong side of the
// scope, which is worse than no hint at all.
// ---------------------------------------------------------------------------
{
    // posX/posY are the radar's SVG units: +x east, +y SOUTH.
    const north = { posX: 0, posY: -10, hdg: 0 };
    const east = { posX: 10, posY: 0, hdg: 0 };
    const south = { posX: 0, posY: 10, hdg: 0 };
    const west = { posX: -10, posY: 0, hdg: 0 };
    const own = { posX: 0, posY: 0, hdg: 0 };
    ok(clockPosition(own, north) === 12, `straight ahead is not 12 o'clock (got ${clockPosition(own, north)})`);
    ok(clockPosition(own, east) === 3, `due east is not 3 o'clock (got ${clockPosition(own, east)})`);
    ok(clockPosition(own, south) === 6, `behind is not 6 o'clock (got ${clockPosition(own, south)})`);
    ok(clockPosition(own, west) === 9, `due west is not 9 o'clock (got ${clockPosition(own, west)})`);
    ok(clockPosition(own, { posX: 5, posY: -8.66, hdg: 0 }) === 1, 'a target 30 deg right of the nose is not 1 o\'clock');
    ok(clockPosition(own, { posX: -5, posY: -8.66, hdg: 0 }) === 11, 'a target 30 deg left of the nose is not 11 o\'clock');
    // Heading east: the same target is now straight ahead.
    ok(clockPosition({ posX: 0, posY: 0, hdg: 90 }, east) === 12, 'the clock is not relative to the aircraft\'s heading');
    ok(clockPosition({ posX: 0, posY: 0, hdg: 270 }, east) === 6, 'a target behind the nose is not 6 o\'clock when heading west');
    // Wrapping: heading 350 and a target bearing 010 is one sector right, not 11 left.
    ok(clockPosition({ posX: 0, posY: 0, hdg: 350 }, { posX: 1.7, posY: -9.8 }) === 1,
        'a target just right of a 350 heading wraps to the wrong side');
    ok(clockPosition(own, { posX: 0, posY: 0 }) === 12, 'a target in the same spot is not 12 o\'clock');
    ok(clockPosition(null, east) === null && clockPosition(own, { posX: NaN, posY: 0 }) === null,
        'missing coordinates produced a clock position instead of null');

    // ...and the traffic engine actually says it, in words, with the distance.
    const emergencySrc = readFileSync(join(root, 'src', 'emergency.js'), 'utf8').replace(/\r/g, '');
    ok(/import \{ playScopeChime \}/.test(emergencySrc) && /conflict\.clockA/.test(emergencySrc),
        'emergency.js does not use the clock position / nudge tone');
    ok(/\$\{name2\} \$\{conflict\.clockA\} o'clock/.test(emergencySrc),
        'the traffic alert description does not say where the conflict is');
    // Ten seconds, asked for explicitly: long enough not to nag, short enough
    // that a conflict lasting a minute is re-announced while it lasts.
    ok(/const TRAFFIC_NUDGE_REPEAT_MS = 10000;/.test(emergencySrc) && /nudgeTraffic\(key,/.test(emergencySrc),
        'no throttled nudge is played for a confirmed traffic conflict');
    ok(/function nudgeTraffic\(key, detail, repeatMs = TRAFFIC_NUDGE_REPEAT_MS, gapMs = TRAFFIC_NUDGE_MIN_GAP_MS\)[\s\S]{0,1600}?playScopeChime\('traffic',/.test(emergencySrc),
        'the traffic nudge is not the synthesized scope tone');
    // A very close pair must be reminded faster, and both cards must say what
    // to do: a turn while there is room, a climb/descend split inside 1 NM.
    const engineSrc = readFileSync(join(root, 'src', 'trafficEngine.js'), 'utf8').replace(/\r/g, '');
    ok(/TRAFFIC_NUDGE_URGENT_REPEAT_MS = 5000;/.test(engineSrc)
        && /TRAFFIC_NUDGE_URGENT_GAP_MS = 3000;/.test(engineSrc),
        'a very close traffic pair has no faster reminder');
    ok(/'Resolve: '/.test(emergencySrc) && /'Suggest: '/.test(emergencySrc)
        && /\$\{lead\}\$\{conflict\.advice\}/.test(emergencySrc),
        'the traffic cards do not give a resolution');
    const adviceSrc = readFileSync(join(root, 'src', 'trafficAdvice.js'), 'utf8').replace(/\r/g, '');
    ok(/export function turnNeedNM/.test(adviceSrc)
        && /HDG \$\{padHeading/.test(adviceSrc),
        'the traffic advice has no turn-time rule or no turn-away wording');
    ok(/vertical: tier === 'RA'/.test(engineSrc),
        'a confirmed Traffic Alert does not force the vertical advice');
    // Throttled PER PAIR, with a floor across pairs: remembering only the last
    // key let two alternating conflicts bypass the ten-second test entirely and
    // the scope beeped on nearly every poll ("it goes dit dit over and over").
    ok(/const trafficNudgeAt = new Map\(\)/.test(emergencySrc) && /trafficNudgeAt\.get\(key\)/.test(emergencySrc),
        'the traffic nudge throttle is not keyed by the pair (alternating pairs beep every poll)');
    ok(/TRAFFIC_NUDGE_MIN_GAP_MS/.test(emergencySrc) && /now - lastTrafficNudgeAt < gapMs/.test(emergencySrc),
        'two different pairs can beep back to back with no gap across pairs');
    ok(/export function setTrafficNudgeGate/.test(emergencySrc),
        'a closed traffic card cannot silence its own nudge');
    ok(!/nudgeTraffic[\s\S]{0,200}?voiceAlertsEnabled/.test(emergencySrc),
        'the traffic nudge is gated on the voice-alert setting (it must play when they are off)');
    ok(/clockText/.test(emergencySrc), 'the TRAFFIC! banner never shows the clock position');
}

// ---------------------------------------------------------------------------
// 7e. An emergency aircraft entering the airspace is NOT a routine entry
// ---------------------------------------------------------------------------
{
    ok(/emergency: \{[\s\S]{0,200}?tones: \[1046\.5/.test(source),
        'scopeAlerts.js has no urgent emergency tone');
    ok(/splitEmergencyEntries\(transitions\.entered, isAircraftInEmergency\)/.test(mainSrc),
        'main.js does not split emergency entries from routine ones');
    const split = splitEmergencyEntries(['AAL1', 'EMG2', 'BAW3', 'EMG4'], (id) => id.startsWith('EMG'));
    ok(split.emergencies.join() === 'EMG2,EMG4', `emergency entries are not separated (got ${split.emergencies.join() || 'none'})`);
    ok(split.routine.join() === 'AAL1,BAW3', 'routine entries are not kept apart from emergencies');
    ok(splitEmergencyEntries([], () => true).emergencies.length === 0, 'an empty batch produced an emergency');
    ok(splitEmergencyEntries(null, () => true).routine.length === 0, 'a missing batch produced entries');
    ok(splitEmergencyEntries(['X'], null).routine.join() === 'X', 'a missing predicate dropped an entry');
    // Card and tone as one event (announceEvent): the emergency entry must still
    // raise an 'emergency' card AND the urgent klaxon, unconditionally.
    ok(/announceEvent\(\s*'emergency',/.test(mainSrc), 'an emergency entry gets no emergency card');
    ok(/function announceEvent\([\s\S]{0,1200}?playScopeChime\(tone,/.test(mainSrc),
        'an emergency entry plays no urgent tone');
    ok(/announceEvent\(\s*'emergency',[\s\S]{0,400}?\btrue,/.test(mainSrc),
        'the emergency entry card/tone falls back on a setting instead of always happening');
    ok(/EMERGENCY entry - \$\{station\}/.test(mainSrc), 'the emergency card has no title');
    ok(/mark\.kind === 'emergency' \? 'EM'/.test(mainSrc), 'the emergency ring is not labelled EM');
    ok(cssSrc.includes('.scope-toast--emergency'), 'style.css has no red emergency card style');
    ok(cssSrc.includes('.scope-mark--emergency'), 'style.css has no red emergency ring style');
    ok(/@keyframes scope-toast-emergency/.test(cssSrc), 'the emergency card does not flash');
    // It must not sit behind the two alert switches: an emergency is not a
    // preference, so the card and tone are outside those `if` guards.
    const emergencyBlock = mainSrc.slice(mainSrc.indexOf('if (emergencyEntries.length)'), mainSrc.indexOf('if (transitions.exited.length)'));
    ok(emergencyBlock.length > 0 && !/scopeAlertSettings\.(toasts|airspaceChime)/.test(emergencyBlock),
        'the emergency entry card/tone is gated on the notification settings');
}

// ---------------------------------------------------------------------------
// 8. Settings: defaults, round-trip, and clamped radius
// ---------------------------------------------------------------------------
{
    const memory = new Map();
    const fakeStore = {
        getItem: (k) => (memory.has(k) ? memory.get(k) : null),
        setItem: (k, v) => memory.set(k, String(v)),
    };
    const defaults = loadScopeAlertSettings(fakeStore);
    ok(defaults.atisChime === true && defaults.airspaceChime === true,
        'both chimes are not on by default');
    ok(defaults.toasts === true, 'pop-up notifications are not on by default');
    ok(defaults.radiusNM === SCOPE_ALERT_DEFAULT_RADIUS_NM, 'the default radius is not the module constant');

    saveScopeAlertSettings({ toasts: false, atisChime: false, airspaceChime: false, radiusNM: 65 }, fakeStore);
    const loaded = loadScopeAlertSettings(fakeStore);
    ok(loaded.atisChime === false && loaded.airspaceChime === false && loaded.radiusNM === 65,
        'saved scope-alert settings did not survive a reload');
    ok(loaded.toasts === false, 'the pop-up notification setting did not survive a reload');

    memory.set('atasoft_scope_airspace_radius_nm', '5000');
    ok(loadScopeAlertSettings(fakeStore).radiusNM === SCOPE_ALERT_DEFAULT_RADIUS_NM,
        'an out-of-range radius was accepted (it would match nothing or everything)');
    memory.set('atasoft_scope_airspace_radius_nm', 'abc');
    ok(loadScopeAlertSettings(fakeStore).radiusNM === SCOPE_ALERT_DEFAULT_RADIUS_NM,
        'an unparseable radius was accepted');

    ok(defaultScopeAlertSettings().radiusNM === SCOPE_ALERT_DEFAULT_RADIUS_NM, 'defaults() disagrees with the constant');

    // My Position: Auto by default, and only a known position is ever stored.
    ok(defaultScopeAlertSettings().atcPosition === '', 'My Position does not default to Auto');
    saveScopeAlertSettings({ toasts: true, atisChime: true, airspaceChime: true, radiusNM: 40, atcPosition: 'app' }, fakeStore);
    ok(loadScopeAlertSettings(fakeStore).atcPosition === 'APP', 'the saved My Position did not survive a reload');
    saveScopeAlertSettings({ toasts: true, atisChime: true, airspaceChime: true, radiusNM: 40, atcPosition: 'WAT' }, fakeStore);
    ok(loadScopeAlertSettings(fakeStore).atcPosition === '', 'an unknown My Position was saved');

    // A broken storage must not throw.
    const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    loadScopeAlertSettings(throwing);
    saveScopeAlertSettings(defaultScopeAlertSettings(), throwing);
}

// ---------------------------------------------------------------------------
// 9. Pop-up cards: 5 s, dismissible, bounded, text only
// ---------------------------------------------------------------------------
{
    // A ~40-line DOM stub: enough for the module's contract (createElement,
    // classList, appendChild/removeChild, addEventListener, textContent).
    const makeStub = () => {
        const doc = {
            createElement(tag) {
                const el = {
                    tagName: tag, className: '', textContent: '', children: [], parentNode: null,
                    attributes: {}, listeners: {},
                    classList: { add(c) { el.className = `${el.className} ${c}`.trim(); } },
                    setAttribute(k, v) { el.attributes[k] = v; },
                    appendChild(child) { child.parentNode = el; el.children.push(child); return child; },
                    removeChild(child) {
                        const at = el.children.indexOf(child);
                        if (at >= 0) el.children.splice(at, 1);
                        child.parentNode = null;
                        return child;
                    },
                    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
                    click() { for (const fn of el.listeners.click || []) fn(); },
                };
                return el;
            },
        };
        const container = doc.createElement('div');
        container.ownerDocument = doc;
        return { doc, container };
    };

    const { container } = makeStub();
    // Long TTL here on purpose: these checks are about content, the X and the
    // stack - the short-lived instance below is the one that tests expiry.
    const toasts = createScopeToasts(container, { ttlMs: 60000, max: 2 });
    const first = toasts.show({ kind: 'in', title: 'Airspace entry - IRFD', detail: 'AAL1, BAW2' });
    ok(container.children.length === 1, 'a shown card was not added to the container');
    const card = container.children[0];
    ok(String(card.className).includes('scope-toast--in'), 'the card does not carry its kind (entry/exit/ATIS colour)');
    const titleNode = card.children[0].children[0];
    const detailNode = card.children[0].children[1];
    ok(titleNode.textContent === 'Airspace entry - IRFD', 'the card title is not the event text');
    ok(detailNode.textContent === 'AAL1, BAW2', 'the card detail is not the callsign list');
    const closeButton = card.children[1];
    ok(closeButton.tagName === 'button' && closeButton.textContent === '\u00d7',
        'the card has no X button');
    ok(closeButton.attributes['aria-label'], 'the X button has no accessible name');

    // X closes it now, timer and all. The node itself is taken out of the DOM a
    // moment later (a hidden tab runs no animation frames - see the module), so
    // this checks the card's state first and the DOM after that grace period.
    closeButton.click();
    ok(toasts.count() === 0, 'the X button did not dismiss the card');
    closeButton.click(); // idempotent
    ok(toasts.count() === 0, 'dismissing the same card twice threw or double-counted');
    await new Promise((resolve) => setTimeout(resolve, 300));
    ok(container.children.length === 0, 'a dismissed card stayed in the DOM');

    // The stack is bounded: a third card pushes the oldest out.
    toasts.show({ kind: 'in', title: 'one' });
    toasts.show({ kind: 'out', title: 'two' });
    toasts.show({ kind: 'atis', title: 'three' });
    ok(toasts.count() === 2, 'the card stack is not bounded');
    await new Promise((resolve) => setTimeout(resolve, 300));
    ok(container.children.length === 2, 'the card stack left extra cards in the DOM');
    ok(container.children[0].children[0].children[0].textContent === 'two',
        'the bounded stack dropped the wrong card (should be the oldest)');
    toasts.clear();
    await new Promise((resolve) => setTimeout(resolve, 300));
    ok(container.children.length === 0 && toasts.count() === 0, 'clear() left cards behind');

    // The five-second lifetime (the default) is what the UI promises.
    const { container: timed } = makeStub();
    const auto = createScopeToasts(timed, { ttlMs: 30 });
    auto.show({ kind: 'info', title: 'temporary' });
    ok(auto.count() === 1, 'the card was not shown');
    await new Promise((resolve) => setTimeout(resolve, 350));
    ok(auto.count() === 0 && timed.children.length === 0, 'the card did not disappear on its own');

    // Hovering PAUSES the countdown. A controller reading a card (or reaching
    // for its X) must not have it disappear under the cursor; when the pointer
    // leaves, the card gets the full lifetime again.
    const { container: hovered } = makeStub();
    const hoverToasts = createScopeToasts(hovered, { ttlMs: 40 });
    hoverToasts.show({ kind: 'in', title: 'hover me' });
    const hoverCard = hovered.children[0];
    const fire = (el, type) => (el.listeners[type] || []).forEach((fn) => fn());
    fire(hoverCard, 'mouseenter');
    await new Promise((resolve) => setTimeout(resolve, 200));
    ok(hoverToasts.count() === 1, 'a card dismissed itself while the pointer was over it');
    ok(hovered.children.length === 1, 'a hovered card was taken out of the DOM');
    fire(hoverCard, 'mouseleave');
    await new Promise((resolve) => setTimeout(resolve, 15));
    ok(hoverToasts.count() === 1, 'the card vanished the moment the pointer left (no fresh countdown)');
    await new Promise((resolve) => setTimeout(resolve, 200));
    ok(hoverToasts.count() === 0, 'a card did not count down again after the pointer left');

    // A sticky card is a CONDITION, not an event (a traffic conflict): no
    // lifetime, rewritten in place, still tellable apart from a notice, and its X
    // reported to the owner so that one conflict can be left closed.
    const { container: stickyBox } = makeStub();
    const stickyToasts = createScopeToasts(stickyBox, { ttlMs: 30, max: 2 });
    let closedByUser = 0;
    const stickyId = stickyToasts.show({
        kind: 'traffic',
        title: 'Traffic alert - converging',
        detail: '1.2 NM',
        sticky: true,
        onDismiss: () => { closedByUser += 1; },
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    ok(stickyToasts.count() === 1 && stickyBox.children.length === 1,
        'a sticky card expired on its own');
    ok(String(stickyBox.children[0].className).includes('scope-toast--sticky'),
        'a sticky card cannot be told apart from a passing notice');
    ok(stickyToasts.update(stickyId, { detail: '0.4 NM' }) === true,
        'update() refused a card that is on screen');
    const stickyCard = stickyBox.children[0];
    ok(stickyCard.children[0].children[1].textContent === '0.4 NM',
        'update() did not rewrite the detail of a live card');
    ok(stickyToasts.update(9999, { detail: 'x' }) === false,
        'update() claimed to change a card that is gone');

    // The stack is still bounded, but the bound takes the newest ordinary card,
    // never the active conflict.
    stickyToasts.show({ kind: 'in', title: 'a' });
    stickyToasts.show({ kind: 'out', title: 'b' });
    stickyToasts.show({ kind: 'atis', title: 'c' });
    ok(stickyToasts.count() === 2, 'the card stack is not bounded with a sticky card in it');
    ok(stickyBox.children.some((el) => String(el.className).includes('scope-toast--traffic')),
        'a sticky traffic card was pushed out of the stack by ordinary cards');

    stickyCard.children[1].click();
    ok(closedByUser === 1, 'closing a sticky card was not reported to its owner');
    ok(stickyToasts.count() === 1, 'the X did not dismiss the sticky card');
    stickyToasts.clear();

    // No container (a stripped page) must be a silent no-op, not a crash.
    const nothing = createScopeToasts(null);
    nothing.show({ kind: 'in', title: 'x' });
    nothing.clear();
    ok(nothing.count() === 0, 'a missing container still counted cards');

    // Text only: a callsign is never markup, and the module never touches innerHTML.
    ok(!/\.innerHTML\s*=/.test(toastSource), 'scopeToasts.js assigns innerHTML (a callsign could become markup)');
    const longTitle = '<img src=x onerror=alert(1)>';
    const { container: safe } = makeStub();
    const safeToasts = createScopeToasts(safe, { ttlMs: 30 });
    safeToasts.show({ kind: 'in', title: longTitle });
    ok(safe.children[0].children[0].children[0].textContent === longTitle,
        'the card did not keep the title as plain text');
    safeToasts.clear();

    // Callsign summary: four names, then +N more.
    ok(summariseCallsigns(['A', 'B', 'C', 'D', 'E', 'F']) === 'A, B, C, D +2 more',
        'a long callsign list is not summarised');
    ok(summariseCallsigns([]) === '' && summariseCallsigns(null) === '', 'an empty callsign list is not empty text');
    ok(summariseCallsigns(['A']) === 'A', 'a single callsign is not printed as is');
}

// ---------------------------------------------------------------------------
// 10. Wiring: settings exist, main.js uses the modules, the mark and card are
//     styled, and the ATIS check is about the airport the ATIS belongs to
// ---------------------------------------------------------------------------
{
    for (const id of ['scope-toasts-toggle', 'scope-atis-chime', 'scope-airspace-chime', 'scope-airspace-radius']) {
        ok(indexSrc.includes(`id="${id}"`), `Settings is missing #${id}`);
    }
    ok(indexSrc.includes('id="scope-toasts"'), 'index.php has no card container');
    ok(mainSrc.includes('createAirspaceWatcher'), 'main.js does not create the airspace watcher');
    ok(mainSrc.includes('playScopeChime'), 'main.js never plays a chime');
    ok(mainSrc.includes('positionsHeldForField'), 'main.js does not check the ATC list for the position');
    ok(mainSrc.includes('scope-alerts-layer'), 'main.js does not draw a marks layer');
    ok(mainSrc.includes('createScopeToasts'), 'main.js never shows a card');
    ok(cssSrc.includes('.scope-mark'), 'style.css has no .scope-mark rule');
    // The entry/exit ring lives exactly as long as the card that explains it.
    ok(/const SCOPE_MARK_MS = 5000;/.test(mainSrc),
        'the entry/exit ring is not the five seconds it was asked to be');
    // The cards themselves get ten seconds (asked for: a card with callsigns and
    // a distance needs longer than five), while the ring stays at five.
    ok(/const SCOPE_TOAST_MS = 10000;/.test(mainSrc),
        'the notifications do not stay for ten seconds');
    ok(/createScopeToasts\(document\.getElementById\('scope-toasts'\), \{ ttlMs: SCOPE_TOAST_MS \}\)/.test(mainSrc),
        'the scope creates the card stack without the ten-second lifetime');
    ok(/scope-toasts[\s\S]{0,40}mouseenter|mouseenter/.test(toastSource),
        'scopeToasts.js never listens for the pointer (a hovered card would still expire)');
    ok(cssSrc.includes('.scope-toast'), 'style.css has no .scope-toast rule');
    // The chime must be about the airport the ATIS belongs to, not the station
    // that happened to be requested - otherwise it could sound for a field the
    // controller is not working.
    ok(/positionsHeldBy\(|scopePositionsAt\(/.test(mainSrc), 'main.js never checks the position for an airport');
    ok(/const atisField = String\(\(entry && entry\.airport\) \|\| requestedIcao/.test(mainSrc),
        'the ATIS notification is not tied to the airport the ATIS belongs to');
    ok(/scopePositionsAt\(atisField\)/.test(mainSrc),
        'the ATIS notification is not gated on holding a position at that airport');
    ok(/scopeAlertSettings\.toasts/.test(mainSrc), 'main.js ignores the pop-up notification setting');

    // The change check is the same one-second full-list poll as the /atis page.
    // It must read the entry from that response, not the panel's 15-second cache,
    // or the card announces the new letter while the voice reads the old report.
    ok(/SCOPE_ATIS_POLL_MS = 5000/.test(mainSrc), 'the radar does not check ATIS every five seconds');
    ok(/atis-list\.php\?max_age=5/.test(mainSrc), 'the radar is not using the published ATIS list');
    ok(/announceAtisChange\(entry\)/.test(mainSrc),
        'the ATIS voice is not handed the fresh list entry');
    ok(!/getPublishedAtisFor\(atisField\)/.test(mainSrc),
        'the ATIS voice still reads the stale panel cache after a change');
    ok(/requestSeq !== atisRequestSeq/.test(mainSrc),
        'an old ATIS response can overwrite the field that is now open');

    // The cards must name the FILED callsign (flightPlan.callsign), not the feed
    // key - the key is the in-game handle ("Oantas-8946") and a controller
    // matches the alert against the flight on his strip ("QFA-2376").
    ok(/function scopeCallsignsFor[\s\S]{0,800}?plan\.callsign/.test(mainSrc),
        'the airspace cards do not read the filed callsign from the flight plan');
    ok((mainSrc.match(/summariseCallsigns\(scopeCallsignsFor\(/g) || []).length >= 2,
        'an airspace entry/exit card still lists the in-game name instead of the FPL callsign');
    ok(!/summariseCallsigns\(transitions\.(entered|exited)\)/.test(mainSrc),
        'a card is still built straight from the feed keys');
    ok(!/setInterval\([^)]*atisLetter/s.test(mainSrc) || mainSrc.includes('scopeAlertSettings.atisChime'),
        'ATIS is polled without the chime setting being checked');
}

// ---------------------------------------------------------------------------
// 11. Placement: a card must never sit under a panel that covers it
//     The aircraft panel is anchored bottom-right and can be nearly a full
//     screen tall, so it used to cover the whole card stack. The stack now checks the
//     corners and moves to a free one while it is covered.
// ---------------------------------------------------------------------------
{
    const placementSource = readFileSync(join(root, 'src', 'toastPlacement.js'), 'utf8');
    const { rectsIntersect, pickPlacement, resolvePlacement, TOAST_PLACEMENTS, TOAST_BLOCKER_SELECTORS } = await import(
        'data:text/javascript;base64,' + Buffer.from(placementSource, 'utf8').toString('base64')
    );

    const card = { left: 100, right: 400, top: 100, bottom: 300 };
    ok(rectsIntersect(card, { left: 390, right: 700, top: 290, bottom: 500 }), 'two overlapping boxes are reported apart');
    ok(!rectsIntersect(card, { left: 401, right: 700, top: 301, bottom: 500 }), 'two separate boxes are reported overlapping');
    ok(!rectsIntersect(card, { left: 405, right: 700, top: 100, bottom: 300 }, 4), 'the margin did not count as a near hit');
    ok(rectsIntersect(card, { left: 405, right: 700, top: 100, bottom: 300 }, 8), 'a card flush against a panel is not treated as covered');
    ok(!rectsIntersect(card, null) && !rectsIntersect(null, card), 'a missing box reports an overlap');

    // The three corners as attachToastPlacement lays them out in a 1400x900
    // window (320px wide stack, 200px tall, 16px gap, top-left under a bar that
    // ends at 92px, bottom-left lifted above the side-panel toggle).
    const corners = () => [
        { name: 'top-right', left: 1064, right: 1384, top: 67, bottom: 267 },
        { name: 'top-left', left: 16, right: 336, top: 104, bottom: 304 },
        { name: 'bottom-left', left: 16, right: 336, top: 652, bottom: 852 },
    ];
    const aircraftPanel = { left: 1100, top: 80, right: 1380, bottom: 880 };
    const leftColumnTop = { left: 0, top: 0, right: 360, bottom: 400 };

    ok(TOAST_PLACEMENTS[0] === 'top-right', 'the normal corner is no longer the first choice');
    ok(pickPlacement(corners(), []) === 'top-right', 'an empty scope does not use the usual corner');
    ok(pickPlacement(corners(), [aircraftPanel]) === 'top-left',
        'the card stack stays in a corner the open aircraft panel covers');
    ok(pickPlacement(corners(), [aircraftPanel, leftColumnTop]) === 'bottom-left',
        'the stack does not fall back to the last free corner');
    ok(pickPlacement(corners(), corners()) === 'top-right', 'a fully covered screen does not fall back to the usual corner');
    ok(pickPlacement([], [aircraftPanel]) === null, 'no candidates did not return null');

    // When nothing is free the caller has to know it, so the card can be raised
    // over the panel instead of staying hidden behind it.
    ok(resolvePlacement(corners(), [aircraftPanel, leftColumnTop]).blocked === false,
        'a free corner was reported as fully covered');
    ok(resolvePlacement(corners(), corners()).blocked === true,
        'a fully covered screen is not reported as covered');

    // The two panels that actually caused this are on the blocking list.
    ok(TOAST_BLOCKER_SELECTORS.includes('#info-overlay'), 'the aircraft panel is not a blocker');
    ok(TOAST_BLOCKER_SELECTORS.includes('#settings-overlay'), 'Settings is not a blocker');

    // Wiring: main.js attaches it to the real stack, and both anchors are styled.
    ok(/import \{ attachToastPlacement \} from '\.\/toastPlacement\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import the placement helper');
    ok(/attachToastPlacement\(document\.getElementById\('scope-toasts'\)\)/.test(mainSrc),
        'main.js never places the card stack (a panel would cover it again)');
    ok(cssSrc.includes('.scope-toasts--top-left'), 'style.css has no top-left anchor for the stack');
    ok(cssSrc.includes('.scope-toasts--bottom-left'), 'style.css has no bottom-left anchor for the stack');
    ok(cssSrc.includes('var(--scope-toasts-safe-top'), 'the top-left anchor does not clear the top bar');
    ok(cssSrc.includes('.scope-toasts--raised'), 'style.css cannot lift the cards above a panel');
    ok(/container\.classList\.toggle\('scope-toasts--raised', blocked\)/.test(placementSource),
        'a fully covered screen leaves the cards behind the panel');
    ok(/sideRect\.right \+ gap/.test(placementSource),
        'the left anchor is laid over the slide-out panel instead of beside it');
    // The blocker is judged by its RENDERED box: a closed .overlay still has a
    // box (visibility: hidden), and counting it would move the stack for no
    // reason.
    ok(/style\.visibility === 'hidden'/.test(placementSource),
        'a hidden panel still counts as covering the stack');
    ok(/attributeFilter: \['class', 'style'\]/.test(placementSource),
        'opening a panel does not trigger a re-check');
}

// ---------------------------------------------------------------------------
// 12. The IN/OUT label is SCREEN sized, not map sized
//     A font-size in the stylesheet is a size in MAP units, so it multiplied by
//     the zoom until one "IN" covered the scope (the reported giant label).
// ---------------------------------------------------------------------------
{
    ok(/label\.style\.fontSize = /.test(mainSrc),
        'the IN/OUT label has no per-frame screen size (it will grow with the zoom)');
    ok(/const labelPx = mark\.kind === 'emergency' \? 10 : 9;/.test(mainSrc),
        'the IN/OUT label lost its 9 px / 10 px legibility size');
    ok(/label\.style\.strokeWidth = /.test(mainSrc),
        'the label halo is still in map units, so it swallows the text when zoomed in');
    ok(/labelPx \/ pxPerUnitNow/.test(mainSrc),
        'the label size is not converted from screen pixels to map units');
    const markLabelRule = cssSrc.match(/\.scope-mark-label \{([\s\S]*?)\}/);
    ok(!!markLabelRule, 'style.css has no .scope-mark-label rule');
    ok(markLabelRule && !/font-size\s*:/.test(markLabelRule[1]),
        'the .scope-mark-label rule sizes the text in map units again');
    ok(markLabelRule && !/stroke-width\s*:/.test(markLabelRule[1]),
        'the .scope-mark-label rule sets a map-unit halo width again');
}

// ---------------------------------------------------------------------------
// 13. An exit card names the airspace and the frequency to hand off to
//     "left ITKO airspace" is only half a handoff: the controller also needs to
//     know who is next. The card must name the field the aircraft has flown
//     into, the frequency of that field's airspace, and never a frequency the
//     controller would be handing to himself (two fields of one CTR).
// ---------------------------------------------------------------------------
{
    const fields = [
        { code: 'ITKO', x: 0, y: 0, contains: () => true },
        { code: 'IBTH', x: 40, y: 0, contains: () => false },
        // Inside IPPH's sector AND the nearest field of all - the one it is in.
        { code: 'IPPH', x: 80, y: 0, contains: () => true },
        { code: 'IXAA', x: 90, y: 0, contains: () => false },
        { code: 'IZOL', x: 0, y: -60, contains: () => false },
        { code: 'IPAP', x: 84, y: 4, contains: () => true },
    ];

    const own = pickOutboundField({ x: 0, y: 0, ownField: 'ITKO', fields });
    ok(own && own.code !== 'ITKO', 'the field the aircraft just left can be named as the handoff');
    ok(own && own.inside === true, 'a field whose sector contains the aircraft is not used');
    ok(own && own.code === 'IPPH',
        'the nearest field the aircraft is INSIDE is not the one named (the overlapping sectors are ambiguous)');

    // The sectors overlap, so "inside" alone is not enough: the sector whose
    // boundary the aircraft has just crossed is the one it entered, even when
    // another containing sector has an airport closer to it.
    const edgePick = pickOutboundField({
        x: 0, y: 0, ownField: 'ITKO',
        fields: [
            { code: 'IBTH', x: 10, y: 0, contains: () => true, edgeDistance: () => 40 },
            { code: 'IPPH', x: 60, y: 0, contains: () => true, edgeDistance: () => 2 },
        ],
    });
    ok(edgePick && edgePick.code === 'IPPH',
        'the sector boundary the aircraft just crossed is not the one named');

    // Same centre = one controller = not a handoff. ISAU and ISKP are both
    // published by ISCC, so leaving ISAU for ISKP must not suggest a frequency.
    const sibling = pickOutboundField({
        x: 84, y: 4, ownField: 'ISAU',
        fields: [{ code: 'ISKP', x: 84, y: 4, contains: () => true }, { code: 'IZOL', x: 500, y: 500, contains: () => false }],
        limitUnits: 100,
    });
    ok(sibling === null, 'a field published by the SAME centre is offered as a handoff (handing to himself)');

    // IGAR is covered by Rockford's IRCC, so leaving it for IRFD is still the
    // same controller's airspace and must not name a frequency.
    const rockfordSibling = pickOutboundField({
        x: 0, y: 0, ownField: 'IGAR',
        fields: [{ code: 'IRFD', x: 0, y: 0, contains: () => true }],
        limitUnits: 100,
    });
    ok(rockfordSibling === null, 'IGAR and IRFD were treated as different centres');

    // ...and the same rule has to work with the caller's own grouping: main.js
    // passes the chart's field -> station table (ILKL is worked by IPPH).
    const stations = { IPPH: 'IPPH', ILKL: 'IPPH', IBTH: 'IBTH' };
    const groupOf = (code) => stations[code] || code;
    ok(pickOutboundField({
        x: 0, y: 0, ownField: 'ILKL', groupOf,
        fields: [{ code: 'IPPH', x: 0, y: 0, contains: () => true }],
    }) === null, 'a field the OWN station works is offered as a handoff (handing to himself)');
    ok(pickOutboundField({
        x: 0, y: 0, ownField: 'ILKL', groupOf,
        fields: [{ code: 'IBTH', x: 0, y: 0, contains: () => true }],
    })?.code === 'IBTH', 'a field another station works is not offered as a handoff');

    // No containment (the gap between two ray-cast polygons): the nearest field
    // AHEAD is used, and one the aircraft is flying away from is not.
    const behind = pickOutboundField({
        x: 0, y: 0, ownField: 'ITKO', heading: 0,
        fields: [{ code: 'IBTH', x: 0, y: 300, contains: () => false }], // due south of a northbound aircraft
        limitUnits: 400,
    });
    ok(behind === null, 'a field BEHIND the aircraft is named as the handoff');
    const ahead = pickOutboundField({
        x: 0, y: 0, ownField: 'ITKO', heading: 0,
        fields: [{ code: 'IBTH', x: 0, y: -300, contains: () => false }],
        limitUnits: 400,
    });
    ok(ahead && ahead.code === 'IBTH' && ahead.inside === false,
        'the nearest field ahead is not used when the polygons leave a gap');

    // Out of range, and nothing nameable at all.
    ok(pickOutboundField({
        x: 0, y: 0, ownField: 'ITKO',
        fields: [{ code: 'IBTH', x: 0, y: -900, contains: () => false }],
        limitUnits: 100,
    }) === null, 'a field far outside the watched range is named');
    ok(pickOutboundField({ x: NaN, y: 0, ownField: 'ITKO', fields }) === null,
        'an aircraft with no position got a handoff contact');
    ok(pickOutboundField({ x: 0, y: 0, ownField: 'ITKO', fields: [] }) === null,
        'a scope with no zones produced a handoff contact');

    // Wiring: the exit card uses it, and names a CONTROL frequency first.
    ok(/import \{[^}]*pickOutboundField[^}]*\} from '\.\/scopeAlerts\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import pickOutboundField');
    ok(/const contacts = outboundContactsFor\(data, transitions\.exited, station\);/.test(mainSrc),
        'the exit card does not look up where the aircraft went');
    ok(/contact \$\{group\.contact\}/.test(mainSrc),
        'the exit card never prints the frequency to hand off to');
    ok(/const control = frequencyFor\(station, 'CTR'\);[\s\S]{0,160}const tower = frequencyFor\(code, 'TWR'\)/.test(mainSrc)
        && !/\['APP', 'Approach'\]/.test(mainSrc),
        'the handoff contact does not prefer the centre (CTR) frequency and has no APP branch');
    ok(/groupOf: stationGroupFor/.test(mainSrc),
        'the handoff picker is not told which fields share one station');
    ok(/frequencyFor\(station, position\)/.test(mainSrc),
        'the handoff frequency is read from the field instead of the station that works it');
    ok(/edgeDistance: zone \?/.test(mainSrc),
        'the handoff picker is not given the sector edges (overlapping sectors become a guess)');
    ok(/\.filter\(code => airportInfo\[stationGroupFor\(code\)\]\)/.test(mainSrc),
        'an airspace nobody publishes a position for is offered as a handoff');
    const detailRule = cssSrc.match(/\.scope-toast__detail \{([\s\S]*?)\}/);
    ok(detailRule && /white-space:\s*pre-line/.test(detailRule[1]),
        'style.css collapses the newline between two handoff contacts');
}

// ---------------------------------------------------------------------------
// 11. The traffic card: it lasts as long as the traffic does
// ---------------------------------------------------------------------------
{
    const emergencySrc = readFileSync(join(root, 'src', 'emergency.js'), 'utf8').replace(/\r/g, '');

    // The engine publishes the conflicts that are active right now...
    ok(/export function getActiveTrafficConflicts\(\)/.test(emergencySrc),
        'emergency.js does not expose the active traffic conflicts');
    // BOTH tiers now own a card: the confirmed conflict and the advisory. The
    // advisory used to be visual-only in the drawer, so close traffic produced a
    // beep with nothing to read (and, before the escalation fix below, not even
    // that).
    ok(/TRAFFIC_CARD_TITLES = \{[\s\S]{0,300}ATASOFT_TRAFFIC_CONFLICT:[\s\S]{0,200}ATASOFT_TRAFFIC_ADVISORY:/.test(emergencySrc),
        'the sticky traffic card does not cover both the conflict and the advisory tier');
    ok(/const title = TRAFFIC_CARD_TITLES\[inc\.type\];/.test(emergencySrc),
        'getActiveTrafficConflicts does not read the per-tier card title');

    // Escalation: the advisory key is reused by the confirmed conflict, so the
    // record must be able to GROW into the stronger tier - otherwise the card
    // (which reads the CONFLICT type) never appears for any pair, while the
    // nudge keeps beeping. That was the reported "traffic notification does not
    // work".
    ok(/if \(data\.type && data\.type !== inc\.type && nowRank > wasRank\)[\s\S]{0,400}?inc\.type = data\.type;/.test(emergencySrc),
        'an advisory that becomes a confirmed conflict can never change its type (the card never appears)');
    ok(/playAudioAlertSequence\(data\.soundSeq, `\$\{data\.key\}-escalated`/.test(emergencySrc),
        'the escalated tier never plays its own voice clips');

    // The advisory is heard too, not only drawn: the engine raises the nudge
    // for every tier but the passing one, and the card layer plays it.
    const trafficEngineSrc = readFileSync(join(root, 'src', 'trafficEngine.js'), 'utf8').replace(/\r/g, '');
    ok(/nudge = true;/.test(trafficEngineSrc)
        && /if \(tier !== 'PROXIMITY' && conflict\.nudge\)/.test(emergencySrc)
        && /nudgeTraffic\(key,/.test(emergencySrc),
        'the traffic advisory plays no nudge (close traffic stays silent)');
    // ...and the card follows the live distance, not the first second of it.
    ok(/if \(data\.description\) inc\.description = data\.description;/.test(emergencySrc),
        'a lasting traffic card keeps the distance it had at detection');


    // main.js reconciles one sticky card per conflict, after the engine ran.
    ok(/import \{[^}]*getActiveTrafficConflicts[^}]*\} from '\.\/emergency\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import the active traffic conflicts');
    ok(/evaluateEmergenciesAndTraffic\([\s\S]{0,400}reconcileTrafficCards\(\);/.test(mainSrc),
        'the traffic cards are not reconciled after the alert engine ran');
    ok(/sticky: true/.test(mainSrc) && /onDismiss: \(\) => trafficCardsClosed\.add\(conflict\.key\)/.test(mainSrc),
        'the traffic card is not sticky, or a closed one re-appears');
    ok(/scopeToasts\.dismiss\(trafficCards\.get\(key\)\)/.test(mainSrc),
        'a traffic card is never removed when its conflict ends');
    // The repeat tone must not stack a second card for the same conflict.
    ok(/SOUND_KINDS_WITH_OWN_CARD = new Set\(\[[\s\S]{0,1200}'traffic',/.test(mainSrc),
        'every repeat of the traffic tone would stack another card');
}

// ---------------------------------------------------------------------------
// 12. Traffic alerts belong to MY airspace
//
// The reported case: converging pairs two sectors away were carded and beeped
// here - "what am I supposed to do with traffic outside my airspace?". The
// engine now raises a pair only when its midpoint is in the sector this
// controller works (the zone main.js hands over with setTrafficArea), falling
// back to the station radius for a field with no drawn boundary.
// ---------------------------------------------------------------------------
{
    const emergencySrc = readFileSync(join(root, 'src', 'emergency.js'), 'utf8').replace(/\r/g, '');
    const mainSrc = readFileSync(join(root, 'src', 'main.js'), 'utf8').replace(/\r/g, '');

    function loadDataModule(path) {
        const src = readFileSync(join(root, path), 'utf8')
            .replace(/^export default\s*/m, 'const __def = ')
            .replace(/^export /gm, '');
        return new Function(`${src}\nreturn __def;`)();
    }
    // The advice rule and the traffic engine are pure modules; the stripped
    // emergency.js needs their exports injected like the data modules above.
    function loadAdviceModule() {
        const src = readFileSync(join(root, 'src', 'trafficAdvice.js'), 'utf8')
            .replace(/^export /gm, '');
        return new Function(`${src}\nreturn { pairAdvice, pairPlan, pairMeasure, turnNeedNM };`)();
    }
    function loadEngineModule(adviceModule) {
        const src = readFileSync(join(root, 'src', 'trafficEngine.js'), 'utf8')
            .replace(/^import .*$/gm, '')
            .replace(/^export /gm, '');
        return new Function('pairPlan', 'pairMeasure',
            `${src}\nreturn { createTrafficEngine, bearingTo, NM_TO_WORLD };`)(
            adviceModule.pairPlan, adviceModule.pairMeasure);
    }
    // emergency.js imports the app's data modules, so it is loaded the way the
    // other tools load src/ files: imports stripped, the real data modules
    // injected, and only the exports this check needs handed back.
    const nudges = []; // every tone the engine tried to play
    const spoken = []; // every urgent instruction the engine asked to hear
    const traffic = (function loadEmergencyModule() {
        const goAroundRuleSrc = readFileSync(join(root, 'src', 'goAroundRule.js'), 'utf8')
            .replace(/^export /gm, '');
        const body = goAroundRuleSrc + '\n' + emergencySrc
            .replace(/^import .*$/gm, '')
            .replace(/^export /gm, '');
        // The module paints its own alert list from setAlertScope, so it needs a
        // page. A stub one is enough: every element it asks for is either an
        // empty shell (writes go nowhere) or null, which the module already
        // treats as "no UI on this page".
        const stubEl = () => ({
            style: {}, innerHTML: '', textContent: '',
            classList: { add() {}, remove() {}, toggle() {} },
            querySelectorAll: () => [], querySelector: () => null,
            appendChild() {}, setAttribute() {}, addEventListener() {},
        });
        const documentStub = {
            getElementById: (id) => (id === 'map-svg' ? null : stubEl()),
            querySelector: () => stubEl(),
            querySelectorAll: () => [],
            createElementNS: () => stubEl(),
            addEventListener() {},
        };
        const factory = new Function('GroundOffsets', 'RunwayThresholds', 'airportInfoData', 'createApproachLines', 'assetUrl', 'document', 'clockPosition', 'playScopeChime', 'pairAdvice', 'createTrafficEngine', 'announceTraffic', `
            ${body}
            return {
                setAlertScope, setActiveStation, setTrafficArea, isTrafficPointInMyArea,
                setVoiceAlerts, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getActiveIncidents,
            };
        `);
        return factory(
            loadDataModule('src/data/GroundOffsets.js'),
            loadDataModule('src/data/RunwayThresholds.js'),
            loadDataModule('src/data/AirportInfo.js'),
            () => ({ getApproachLine: () => null }),
            (file) => String(file),
            documentStub,
            () => 12,
            (kind) => { nudges.push(kind); },
            loadAdviceModule().pairAdvice,
            loadEngineModule(loadAdviceModule()).createTrafficEngine,
            (text) => { spoken.push(String(text)); return true; },
        );
    })();
    const offsets = loadDataModule('src/data/GroundOffsets.js');
    const NM = 33.0714286;
    const ibth = offsets.IBTH;
    const ipph = offsets.IPPH;
    const irfd = offsets.IRFD;

    ok(typeof traffic.isTrafficPointInMyArea === 'function',
        'the traffic engine cannot be asked whether a point is in my area');

    // A pair inside the drawn sector is mine...
    traffic.setAlertScope('station');
    traffic.setActiveStation('IBTH');
    traffic.setTrafficArea({ station: 'IBTH', contains: (x, y) => Math.hypot(x - ibth.x, y - ibth.y) < 40 });
    ok(traffic.isTrafficPointInMyArea(ibth.x + 10, ibth.y + 10) === true,
        'a conflict inside my sector is not treated as mine');
    // ...one at another field, outside it, is not - even though the engine knows
    // the field's name (this is the reported noise).
    ok(traffic.isTrafficPointInMyArea(ipph.x, ipph.y) === false,
        'a conflict at another field still reaches this controller');

    // The reported IBTH/IBCC vs IRFD leak: the fields are only ~7.8 NM apart, so
    // a 40 NM fallback circle or an overbroad sector around IBTH also contains
    // IRFD. IRFD traffic still belongs to IRFD and must never become an IBTH
    // alert. The nearest field wins before the sector test.
    traffic.setTrafficArea({ station: 'IBTH', contains: (x, y) => Math.hypot(x - ibth.x, y - ibth.y) < 40 * NM });
    ok(traffic.isTrafficPointInMyArea(ibth.x, ibth.y) === true,
        'IBTH traffic inside the 40 NM IBTH circle is not treated as mine');
    ok(traffic.isTrafficPointInMyArea(irfd.x, irfd.y) === false,
        'IRFD traffic inside the 40 NM IBTH circle reaches IBTH');
    ok(traffic.isTrafficPointInMyArea(irfd.x + 2 * NM, irfd.y) === false,
        'IRFD traffic near IRFD inside the IBTH circle reaches IBTH');
    traffic.setTrafficArea({ station: 'IBTH', contains: () => true });
    ok(traffic.isTrafficPointInMyArea(irfd.x, irfd.y) === false,
        'an overbroad IBTH sector lets IRFD traffic through');
    traffic.setActiveStation('IBCC');
    ok(traffic.isTrafficPointInMyArea(ibth.x, ibth.y) === true,
        'IBTH traffic is dropped when the controller holds the IBCC centre seat');
    ok(traffic.isTrafficPointInMyArea(irfd.x, irfd.y) === false,
        'IRFD traffic reaches the IBCC centre controller');
    traffic.setActiveStation('IBTH');

    // The sector wins over "nearest airport": an en-route conflict over my
    // sector, far from any field, is mine.
    traffic.setTrafficArea({ station: 'IBTH', contains: (x, y) => x === 9999 && y === 9999 });
    ok(traffic.isTrafficPointInMyArea(9999, 9999) === true,
        'a conflict inside the drawn sector is dropped because no airport is near it');

    // No zone (a field with no drawn boundary): the station radius applies.
    traffic.setTrafficArea(null);
    ok(traffic.isTrafficPointInMyArea(ibth.x + 5, ibth.y + 5) === true,
        'without a drawn sector, a conflict over my own field is dropped');
    ok(traffic.isTrafficPointInMyArea(ipph.x, ipph.y) === false,
        'without a drawn sector, another field\'s traffic is not filtered out');
    ok(traffic.isTrafficPointInMyArea(NaN, NaN) === false,
        'a pair with no position is treated as being in my area');

    // Alert Scope still wins: Off silences traffic, All watches everything.
    traffic.setTrafficArea({ station: 'IBTH', contains: () => false });
    traffic.setAlertScope('off');
    ok(traffic.isTrafficPointInMyArea(ibth.x, ibth.y) === false,
        'Alert Scope = Off still lets a traffic alert through');
    traffic.setAlertScope('all');
    ok(traffic.isTrafficPointInMyArea(ipph.x, ipph.y) === true,
        'Alert Scope = All does not widen traffic alerts to every station');
    traffic.setAlertScope('station');

    // The gate runs before any state is touched, so a filtered pair leaves no
    // pending confirmation behind (that state is what escalates a later frame).
    const engineSrc = readFileSync(join(root, 'src', 'trafficEngine.js'), 'utf8').replace(/\r/g, '');
    ok(/if \(!inArea\(midX, midY\)\) continue;/.test(engineSrc),
        'the traffic pairs are not gated by the controller\'s area');
    ok(engineSrc.indexOf('if (!inArea(midX, midY)) continue;')
        < engineSrc.indexOf('const pairKey = keyA < keyB'),
        'the area gate runs after the pair already started recording state');
    ok(/station: activeStationIcao,/.test(emergencySrc),
        'a traffic card keeps guessing its station instead of the one that owns the sector');

    // main.js hands over the SAME sector the airspace in/out alerts use.
    ok(/setTrafficArea\([\s\S]{0,240}?zoneContains\(zone, x, y\)/.test(mainSrc),
        'main.js does not scope traffic alerts to the drawn sector');
    ok(/setTrafficArea\(point && holdsAirspace && zone/.test(mainSrc),
        'main.js scopes traffic to a sector the controller does not hold');
    ok(/import \{[^}]*setTrafficArea[^}]*\} from '\.\/emergency\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import setTrafficArea');

    // --- End to end: the pairs a scope actually sees -------------------------
    // Two aircraft closing head-on, 0.8 NM apart on the same level. The card AND
    // the tone have to appear for a pair over MY field...
    const ac = (x, y, hdg) => ({
        position: { x: x * 100, y: y * 100 },
        altitude: 3000, speed: 250, heading: hdg,
        isOnGround: false, isTaxiing: false,
    });
    const pairAt = (cx, cy, idA = 'TEST-A', idB = 'TEST-B') => ({
        [idA]: ac(cx - 0.4 * NM, cy, 90),
        [idB]: ac(cx + 0.4 * NM, cy, 270),
    });
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    // Voice recordings off: the nudge is deliberately independent of them.
    traffic.setVoiceAlerts(false);
    traffic.setAlertScope('station');
    traffic.setActiveStation('IBTH');
    // The real settings default is 40 NM: this circle covers IRFD too, which is
    // exactly the reported leak if the nearest-field ownership is not checked.
    traffic.setTrafficArea({ station: 'IBTH', contains: (x, y) => Math.hypot(x - ibth.x, y - ibth.y) < 40 * NM });

    // Two cycles of confirmation plus the 1.2 s hold on a conflict, as the
    // engine's own guards require.
    for (let i = 0; i < 3; i++) {
        traffic.evaluateEmergenciesAndTraffic(pairAt(ibth.x, ibth.y), null, null, 1);
        if (i < 2) await sleep(1300);
    }
    ok(traffic.getActiveTrafficConflicts().length > 0,
        'a converging pair over my own field raises no traffic card');
    ok(nudges.includes('traffic'),
        'a converging pair over my own field makes no sound');

    // ...and nothing at all for the same pair working another field's traffic.
    const nudgesBefore = nudges.length;
    traffic.evaluateEmergenciesAndTraffic(pairAt(ipph.x, ipph.y, 'IPPH-A', 'IPPH-B'), null, null, 1);
    ok(traffic.getActiveTrafficConflicts().length === 0,
        'a pair outside my sector keeps its traffic card');
    ok(traffic.getActiveIncidents().filter(inc => /TRAFFIC/.test(inc.type)).length === 0,
        'a pair outside my sector is still tracked as an incident');
    ok(nudges.length === nudgesBefore,
        'a pair outside my sector still taps the nudge tone');

    // The reported IBTH/IBCC vs IRFD case, end to end: IRFD is 7.8 NM from
    // IBTH, inside the default 40 NM IBTH fallback circle. Its traffic must
    // produce no card, no incident and no nudge at IBTH or on the IBCC seat.
    const nudgesBeforeIrfd = nudges.length;
    traffic.evaluateEmergenciesAndTraffic(pairAt(irfd.x, irfd.y, 'IRFD-A', 'IRFD-B'), null, null, 1);
    ok(traffic.getActiveTrafficConflicts().length === 0,
        'an IRFD pair inside the IBTH 40 NM circle raises a traffic card at IBTH');
    ok(traffic.getActiveIncidents().filter(inc => /TRAFFIC/.test(inc.type)).length === 0,
        'an IRFD pair inside the IBTH 40 NM circle is tracked as an incident at IBTH');
    ok(nudges.length === nudgesBeforeIrfd,
        'an IRFD pair inside the IBTH 40 NM circle taps the nudge at IBTH');
    traffic.setActiveStation('IBCC');
    traffic.evaluateEmergenciesAndTraffic(pairAt(irfd.x, irfd.y, 'IRFD-A', 'IRFD-B'), null, null, 1);
    ok(traffic.getActiveTrafficConflicts().length === 0,
        'an IRFD pair raises a traffic card for the IBCC centre controller');
    ok(nudges.length === nudgesBeforeIrfd,
        'an IRFD pair taps the nudge for the IBCC centre controller');
    traffic.setActiveStation('IBTH');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
