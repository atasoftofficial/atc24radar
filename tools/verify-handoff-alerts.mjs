#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-handoff-alerts.mjs - the surface handoff contract.
 *
 * A ground or tower controller now gets three advisories derived from how the
 * aircraft moves: "stopped at the holding point - contact Tower", "vacated the
 * runway - contact Ground", "airborne through 1500 ft - contact Centre". None of
 * them can be heard in CI, and each goes wrong in a way that is only obvious
 * with live traffic:
 *
 *   - every parked aircraft at the apron announced as "ready for departure"
 *     (it is stopped, but it never rolled);
 *   - a rollout that never turns off still reported as vacating;
 *   - an ARRIVAL that was seen on the ground earlier announced as a departure;
 *   - the same stop / vacating / level repeating on every poll;
 *   - arming the alerts announcing everything already stopped on the field.
 *
 * This file drives src/handoffAlerts.js in Node and checks that main.js is wired
 * to it.
 *
 *   node tools/verify-handoff-alerts.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');
const source = read('src/handoffAlerts.js');
const {
    STOPPED_GS_KT,
    TAXI_GS_KT,
    HOLD_SHORT_NM,
    RUNWAY_PERP_NM,
    DEPARTURE_HANDOFF_FT,
    speedOf,
    thresholdDistanceNM,
    runwayOffsets,
    isOnRunway,
    createHandoffWatcher,
} = await import('data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64'));

const scopeSource = read('src/scopeAlerts.js');
const { dutyPositionsFor, staffedPositionsAt } = await import(
    'data:text/javascript;base64,' + Buffer.from(scopeSource, 'utf8').toString('base64')
);

const mainSrc = radarSourceText();
const cssSrc = read('public/style.css');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// The runway: threshold at the origin, approach side to the NORTH (dirY = -1),
// so the runway itself runs SOUTH of the threshold (negative along-track).
const UNITS = 3307.14286 / 100;       // world units per NM
const FEED = 3307.14286;              // feed units per NM
const line = { tx: 0, ty: 0, dirX: 0, dirY: -1 };
const runway = { key: 'IRFD-25L', icao: 'IRFD', rwy: '25L', line };
const geo = (along, perp = 0) => [perp * UNITS, -along * UNITS];
const feed = (along, perp, extra) => ({ position: { x: perp * FEED, y: -along * FEED }, ...extra });

// ---------------------------------------------------------------------------
// 1. Geometry
// ---------------------------------------------------------------------------
{
    ok(Math.abs(thresholdDistanceNM(line, ...geo(0.5, 0)) - 0.5) < 0.01, 'a point 0.5 NM out is not 0.5 NM from the threshold');

    const offsets = runwayOffsets(line, ...geo(-0.5, 0.02));
    ok(Math.abs(offsets.alongNM + 0.5) < 0.001, 'the along-track distance behind the threshold has the wrong sign');
    ok(Math.abs(offsets.perpNM - 0.02) < 0.001, 'the lateral offset is wrong');

    ok(isOnRunway(line, ...geo(-0.55, 0.02)), 'an aircraft rolling out on the runway is not on it');
    ok(!isOnRunway(line, ...geo(0.4, 0.02)), 'an aircraft still on final is reported on the runway');
    ok(!isOnRunway(line, ...geo(-0.55, 0.2)), 'an aircraft 0.2 NM beside the runway is on it');
    ok(!isOnRunway(line, ...geo(-4, 0.02)), 'an aircraft 4 NM behind the threshold is on the runway');

    ok(speedOf({ groundSpeed: 12 }) === 12, 'groundSpeed is not used');
    ok(speedOf({ speed: 9 }) === 9, 'speed is not the fallback');
    ok(Number.isNaN(speedOf({})), 'a missing speed became a number');
    ok(STOPPED_GS_KT < TAXI_GS_KT, 'the stopped/taxi thresholds overlap');
}

// ---------------------------------------------------------------------------
// 2. Ground: stopped at the holding point
// ---------------------------------------------------------------------------
{
    const watcher = createHandoffWatcher();
    watcher.setActive(true);
    watcher.update({}, [runway]); // seed

    const rolling = watcher.update({ A: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 14 }) }, [runway]);
    ok(rolling.tower.length === 0, 'a taxiing aircraft already asked for Tower');

    const stopped = watcher.update({ A: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 1 }) }, [runway]);
    ok(stopped.tower.length === 1 && stopped.tower[0].id === 'A', 'a stop at the holding point was not reported');
    ok(Math.abs(stopped.tower[0].distanceNM - 0.5) < 0.01, 'the holding-point card lost its distance');
    ok(stopped.tower[0].rwy === '25L', 'the holding-point card lost its runway');

    const still = watcher.update({ A: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(still.tower.length === 0, 'the same stop repeated on the next poll');

    // Rolling again and stopping again is a NEW stop.
    watcher.update({ A: feed(0.5, 0.3, { isOnGround: true, groundSpeed: 16 }) }, [runway]);
    const again = watcher.update({ A: feed(0.5, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(again.tower.length === 1, 'a second stop at the holding point was swallowed');
}

// ---------------------------------------------------------------------------
// 3. Ground: a parked aircraft somewhere else is not a handoff
// ---------------------------------------------------------------------------
{
    const watcher = createHandoffWatcher();
    watcher.setActive(true);
    watcher.update({}, [runway]);
    watcher.update({ B: feed(-8, 3, { isOnGround: true, groundSpeed: 12 }) }, [runway]);
    const parked = watcher.update({ B: feed(-8, 3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(parked.tower.length === 0, 'an aircraft stopping on the apron was sent to Tower');

    // ...and one that never moved in the first place.
    const watcher2 = createHandoffWatcher();
    watcher2.setActive(true);
    watcher2.update({}, [runway]);
    const never = watcher2.update({ C: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(never.tower.length === 0, 'an aircraft that was already parked asked for Tower');
}

// ---------------------------------------------------------------------------
// 4. Tower: vacating the runway after landing
// ---------------------------------------------------------------------------
{
    const watcher = createHandoffWatcher();
    watcher.setActive(true);
    watcher.update({}, [runway]);

    const rollout = watcher.update({ D: feed(-0.6, 0.02, { isOnGround: true, groundSpeed: 110, altitude: 0 }) }, [runway]);
    ok(rollout.ground.length === 0, 'an aircraft still rolling on the runway was told to contact Ground');

    const vacated = watcher.update({ D: feed(-0.5, 0.3, { isOnGround: true, groundSpeed: 25, altitude: 0 }) }, [runway]);
    ok(vacated.ground.length === 1 && vacated.ground[0].id === 'D', 'vacating the runway was not reported');

    const repeat = watcher.update({ D: feed(-0.4, 0.5, { isOnGround: true, groundSpeed: 20, altitude: 0 }) }, [runway]);
    ok(repeat.ground.length === 0, 'vacating the runway repeated on the next poll');

    // A rollout that runs straight to the far end has not vacated anything.
    const watcher2 = createHandoffWatcher();
    watcher2.setActive(true);
    watcher2.update({}, [runway]);
    watcher2.update({ E: feed(-0.5, 0.02, { isOnGround: true, groundSpeed: 120 }) }, [runway]);
    const straight = watcher2.update({ E: feed(-1.6, 0.02, { isOnGround: true, groundSpeed: 10 }) }, [runway]);
    ok(straight.ground.length === 0, 'a rollout that stayed on the centreline reported as vacating');
}

// ---------------------------------------------------------------------------
// 5. Tower: departure through 1500 ft (and an arrival is not a departure)
// ---------------------------------------------------------------------------
{
    const watcher = createHandoffWatcher();
    watcher.setActive(true);
    watcher.update({}, [runway]);

    watcher.update({ F: feed(-0.6, 0.02, { isOnGround: true, groundSpeed: 0, altitude: 0 }) }, [runway]);
    const low = watcher.update({ F: feed(0.8, 0.02, { isOnGround: false, altitude: 800, fpm: 1800 }) }, [runway]);
    ok(low.centre.length === 0, 'a departure below 1500 ft was handed to Centre');

    const climbed = watcher.update({ F: feed(2, 0.05, { isOnGround: false, altitude: DEPARTURE_HANDOFF_FT + 100, fpm: 1800 }) }, [runway]);
    ok(climbed.centre.length === 1, 'a departure through 1500 ft was not reported');
    ok(climbed.centre[0].altitude >= DEPARTURE_HANDOFF_FT, 'the departure card lost the level');

    const later = watcher.update({ F: feed(4, 0.05, { isOnGround: false, altitude: 4000, fpm: 1800 }) }, [runway]);
    ok(later.centre.length === 0, 'the departure level repeated on the next poll');

    // An ARRIVAL that was seen on the ground on an earlier flight must not be
    // treated as a fresh departure every time it is in the air.
    const arrival = watcher.update({ G: feed(6, 0.05, { isOnGround: false, altitude: 2200, fpm: -700 }) }, [runway]);
    ok(arrival.centre.length === 0, 'an arrival that never departed was handed to Centre');
}

// ---------------------------------------------------------------------------
// 6. Arming is quiet, leaving the feed forgets the aircraft
// ---------------------------------------------------------------------------
{
    const watcher = createHandoffWatcher();
    watcher.setActive(true);
    // The aircraft is already stopped at the hold when the alerts are switched on.
    watcher.update({ H: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    const after = watcher.update({ H: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(after.tower.length === 0, 'switching the alerts on announced an aircraft already stopped at the hold');

    const watcher2 = createHandoffWatcher();
    watcher2.setActive(true);
    watcher2.update({}, [runway]);
    watcher2.update({ I: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 14 }) }, [runway]);
    watcher2.update({}, [runway]); // logged off
    const back = watcher2.update({ I: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 0 }) }, [runway]);
    ok(back.tower.length === 0, 'an aircraft that left the feed kept its "was rolling" state');

    watcher2.setActive(false);
    const off = watcher2.update({ J: feed(0.4, 0.3, { isOnGround: true, groundSpeed: 12 }) }, [runway]);
    ok(off.tower.length === 0 && off.ground.length === 0 && off.centre.length === 0,
        'a disabled watcher still reported handoffs');
}

// ---------------------------------------------------------------------------
// 7. Wiring
// ---------------------------------------------------------------------------
{
    ok(/import \{ createHandoffWatcher \} from '\.\/handoffAlerts\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import the handoff watcher');
    ok(/updateHandoffAlerts\(enrichedAircraftMap\)/.test(mainSrc),
        'the handoff alerts are never updated from the data loop');
    ok(/const isGround = positions\.includes\('GND'\)/.test(mainSrc)
        && /const isTower = positions\.includes\('TWR'\)/.test(mainSrc),
        'the surface handoffs are not gated on a GND/TWR position');
    ok(/if \(\(isGround \|\| actsTower\) && events\.tower\.length\)/.test(mainSrc),
        'a covered Tower is not sent the holding-point advisory');
    ok(/if \(\(isTower \|\| actsGround\) && events\.ground\.length\)/.test(mainSrc),
        'a covered Ground is not sent the vacating advisory');
    ok(/if \(isTower && !ownsCentre && events\.centre\.length\)/.test(mainSrc),
        'a CTR covering Tower is handed a departure to himself (or a real TWR loses the Centre handoff)');
    ok(/frequencyFor\(station, 'GND'\)|frequencyFor\(station, target\)/.test(mainSrc),
        'the handoff card does not read the field frequencies');
    ok(/advise contact Tower/.test(mainSrc) && /advise contact Ground/.test(mainSrc) && /advise contact Centre/.test(mainSrc),
        'the handoff cards do not name the frequency to contact');
    ok(/handoffWatcher\.reset\(\)/.test(mainSrc) && /handoffStation/.test(mainSrc),
        'changing the field does not re-arm the handoff alerts quietly');
    // Card + tone as one event (announceEvent): the card kind is still 'handoff'.
    ok(/announceEvent\('handoff',/.test(mainSrc), 'the surface handoffs do not use the handoff card');
    ok(cssSrc.includes('.scope-toast--handoff'), 'style.css has no handoff card');
}

// ---------------------------------------------------------------------------
// A CTR covering an unstaffed Tower (and Ground)
//
// The reported case: "if Tower is not online at ITKO and I am IOCC, I want both
// the TWR and the CTR notifications - and if Ground is offline too, all of
// them". Getting this wrong is silent: the aircraft waits at the hold and nobody
// is told, or a centre controller is told to hand a departure to himself.
// ---------------------------------------------------------------------------
{
    // A roster as controllers.php publishes it: a claimable slot has holder null.
    const roster = [
        { airport: 'IOCC', position: 'CTR', holder: 'Atasoft' },
        { airport: 'ITKO', position: 'TWR', holder: null },
        { airport: 'ITKO', position: 'GND', holder: null },
        { airport: 'IRFD', position: 'TWR', holder: 'NuggetGTS_ATC24' },
    ];

    ok(staffedPositionsAt(roster, 'ITKO').length === 0, 'an empty Tower/Ground slot is reported as staffed');
    ok(staffedPositionsAt(roster, 'IRFD').includes('TWR'), 'a staffed Tower is not reported as staffed');
    ok(staffedPositionsAt(roster, 'IOCC').includes('CTR'), 'a staffed Centre is not reported as staffed');
    ok(staffedPositionsAt(roster, 'IMLR').length === 0, 'one field was given another field\'s positions');
    ok(staffedPositionsAt(roster, 'IRFD').includes('TWR') && !staffedPositionsAt(roster, 'IRFD').includes('CTR'),
        'a field\'s staffed set mixes up centre and tower rows');
    ok(staffedPositionsAt(null, 'ITKO').length === 0, 'an empty roster invented a staffed position');

    const covering = dutyPositionsFor(['CTR'], staffedPositionsAt(roster, 'ITKO'));
    ok(covering.positions.includes('CTR') && covering.positions.includes('APP')
        && covering.positions.includes('TWR') && covering.positions.includes('GND'),
        `a CTR with the lower positions offline is not on duty for them (${covering.positions.join(', ')})`);
    ok(covering.acting.includes('APP') && covering.acting.includes('TWR') && covering.acting.includes('GND'),
        'the cards cannot tell that approach, Tower and Ground are being covered');
    ok(covering.positions.length === 4 && covering.acting.length === 3, 'the covered set has duplicates');

    // Tower staffed, Ground empty: the staffed Tower owns Ground, so the CTR
    // covers only Approach and must not duplicate the Tower job.
    const towerOnline = [{ airport: 'ITKO', position: 'TWR', holder: 'x' }];
    const half = dutyPositionsFor(['CTR'], staffedPositionsAt(towerOnline, 'ITKO'));
    ok(half.positions.includes('APP') && !half.positions.includes('TWR') && !half.positions.includes('GND'),
        'a staffed Tower was taken over anyway');
    ok(half.acting.length === 1 && half.acting[0] === 'APP',
        `the covered set is wrong when only Approach is empty (${half.acting.join(', ')})`);

    // Everything staffed: a CTR keeps his own job and nothing else.
    const full = dutyPositionsFor(['CTR'], ['CTR', 'APP', 'TWR', 'GND']);
    ok(full.positions.length === 1 && full.positions[0] === 'CTR' && full.acting.length === 0,
        'a fully staffed field gave the centre controller somebody else\'s job');

    // A tower controller owns an offline Ground; that is the warning the TWR
    // needs before a landing vacates onto a frequency nobody is working.
    const twr = dutyPositionsFor(['TWR'], []);
    ok(twr.positions.includes('TWR') && twr.positions.includes('GND') && twr.acting.includes('GND'),
        'a TWR controller was not given an offline Ground job');

    // An UNREAD roster is not evidence: absorbing then would cover a Tower that
    // is actually online for the few seconds before controllers.php answers.
    const unknown = dutyPositionsFor(['CTR'], null);
    ok(unknown.positions.length === 1 && unknown.positions[0] === 'CTR' && unknown.acting.length === 0,
        'an unread roster was read as "Tower is offline"');

    // Idempotent: the next poll passes the already-widened set through again.
    const again = dutyPositionsFor(covering.positions, ['CTR', 'TWR', 'GND']);
    ok(again.positions.length === 4 && again.acting.length === 0,
        'a controller already on duty for Approach/Tower/Ground was given them a second time');

    // Wiring: the duty set is what the cards are built from.
    ok(/function scopeDutyAt\(/.test(mainSrc), 'main.js has no duty lookup for the open field');
    ok(/dutyPositionsFor\(/.test(mainSrc) && /staffedPositionsAt\(/.test(mainSrc),
        'main.js does not derive the duty positions from the roster');
    ok(/import \{[^}]*staffedPositionsAt[^}]*\} from '\.\/scopeAlerts\.js/.test(mainSrc),
        'main.js does not import the roster helpers');
    ok(mainSrc.includes('scopeRosterKnown() ? staffedPositionsAt'),
        'main.js does not gate staffed positions on a fresh roster poll');
    ok(/const ownsCentre = positions\.includes\('CTR'\) \|\| positions\.includes\('APP'\)/.test(mainSrc),
        'main.js does not check that the controller IS the centre before "contact Centre"');
    ok(/Tower is offline, the departure is yours/.test(mainSrc),
        'the covered-Tower card still tells the controller to call Tower');
    ok(/Ground is offline, the taxi is yours/.test(mainSrc),
        'the covered-Ground card still tells the controller to call Ground');
    ok(/Tower offline - departure/.test(mainSrc) && /Ground offline - taxi/.test(mainSrc),
        'the covered cards still carry a "Handoff to ..." title');
    ok(/Tower offline - landing is yours/.test(mainSrc)
        && /Approach is staffed/.test(mainSrc),
        'the CTR covering Tower with Approach staffed has no accurate coverage warning');
    ok(/Tower and Approach offline - finals and landing are yours/.test(mainSrc),
        'the CTR covering Tower and Approach has no coverage warning');
    ok(/Ground offline - taxi is yours/.test(mainSrc),
        'the TWR covering Ground has no coverage warning');
    ok(/Tower offline - landing/.test(mainSrc),
        'the approach handoff still sends a covered arrival to a closed Tower');
    // A roster that has not arrived (or has gone stale) must not produce a
    // handoff card that names a frequency the radar cannot confirm is open.
    ok(mainSrc.includes('ATC_ROSTER_STALE_MS') && mainSrc.includes('function scopeRosterKnown('),
        'main.js has no fresh-roster guard for handoff cards');
    ok(mainSrc.includes("kind === 'handoff' && !scopeRosterKnown()"),
        'an unread roster can still produce an approach handoff card');
    ok(mainSrc.includes('if (!scopeRosterKnown()) return;'),
        'an unread roster can still produce a surface handoff card');
    ok(mainSrc.includes('atcRosterLoadedAt = Date.now()'),
        'a successful controller poll does not refresh the roster timestamp');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
