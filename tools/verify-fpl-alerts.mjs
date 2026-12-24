#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-fpl-alerts.mjs - the filed-arrival alert contract.
 *
 * The scope now tells a CTR/TWR/GND controller that a pilot has just FILED to his
 * airport - the one event that has no aircraft on the picture yet. Every way it
 * can go wrong is quiet, which is why it is tested here:
 *
 *   - opening an airport (or claiming a position) announces every plan already on
 *     its board as "new" - a wall of cards the moment you sit down;
 *   - the same plan announced twice because the 6-second proxy cache was re-read,
 *     or because a failed fetch emptied the list and the next one refilled it;
 *   - a genuine RE-FILE (same callsign, same route, new filedAt) swallowed, so a
 *     pilot who files again is never heard;
 *   - the first poll of a field whose list has not been fetched yet counted as
 *     "no plans were filed", which is the seeding bug one poll later;
 *   - the card or the tone shipping without its sentence in the Sounds panel.
 *
 *   node tools/verify-fpl-alerts.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');
const importSource = async (relative) => import(
    'data:text/javascript;base64,' + Buffer.from(read(relative), 'utf8').toString('base64')
);

const {
    FPL_ALERT_POSITIONS,
    fplPlanKey,
    describeFiledArrival,
    summariseFiledArrivals,
    describeFiledDeparture,
    summariseFiledDepartures,
    entryMatchesField,
    createFplWatcher,
} = await importSource('src/fplAlerts.js');

const soundLog = await importSource('src/soundLog.js');

const mainSrc = radarSourceText();
const airportFlightsSrc = read('src/airportFlights.js');
const scopeSrc = read('src/scopeAlerts.js');
const cssSrc = read('public/style.css');

const failures = [];
let checks = 0;
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

/** A filed arrival as airport-flights.php publishes it. */
function plan(overrides = {}) {
    return {
        callsign: 'United-1169',
        realcallsign: 'reunited-1169',
        aircraft: 'Boeing 787',
        departing: 'IPPH',
        arriving: 'IRFD',
        flightlevel: '040',
        filedAt: 1793070638135,
        ...overrides,
    };
}

// ---------------------------------------------------------------------------
// 1. Who is told
// ---------------------------------------------------------------------------
{
    ok(FPL_ALERT_POSITIONS.has('CTR') && FPL_ALERT_POSITIONS.has('TWR') && FPL_ALERT_POSITIONS.has('GND'),
        'the filed-arrival alert is not aimed at CTR, TWR and GND');
    ok(!FPL_ALERT_POSITIONS.has('APP'),
        'APP is in the filed-arrival set (an approach controller gets the aircraft on the final, not the filing)');
}

// ---------------------------------------------------------------------------
// 2. One line per plan, in the words a controller reads
// ---------------------------------------------------------------------------
{
    const line = describeFiledArrival(plan());
    ok(line.startsWith('United-1169'), `the line does not lead with the callsign: ${line}`);
    ok(line.includes('IPPH') && line.includes('IRFD'), `the line does not name the route: ${line}`);
    ok(line.includes('Boeing 787'), `the line does not name the aircraft: ${line}`);
    ok(line.includes('FL040'), `the line does not name the filed level: ${line}`);
    ok(/filed \d\d:\d\d/.test(line), `the line does not say when it was filed: ${line}`);

    // A plan from the older Discord form may carry no callsign but a handle, and
    // a level that is already "FL350": neither may come out as "undefined".
    const fallback = describeFiledArrival({ realcallsign: 'Gyro 4504', arriving: 'IRFD', flightlevel: 'FL350' });
    ok(fallback.startsWith('Gyro 4504'), `the game handle was not used as the callsign: ${fallback}`);
    ok(!fallback.includes('undefined') && !fallback.includes('null'), `the line leaked a missing field: ${fallback}`);
    ok(fallback.includes('FL350') && !fallback.includes('FLFL'), `an already-prefixed level was doubled: ${fallback}`);
    ok(describeFiledArrival({}) === '', 'a plan with no identity produced a line');
    ok(describeFiledArrival(null) === '', 'a null plan produced a line');

    // A batch: three lines, then a count - never a wall of text.
    const many = Array.from({ length: 5 }, (_, index) => plan({ callsign: `TEST-${index + 1}` }));
    const summary = summariseFiledArrivals(many);
    ok(summary.split('\n').length === 4, `a batch of five did not become three lines plus a count: ${summary}`);
    ok(summary.endsWith('+2 more'), `the batch lost its "+N more" tail: ${summary}`);
    ok(summariseFiledArrivals([]) === '', 'an empty batch produced detail text');
}

// ---------------------------------------------------------------------------
// 2b. Departures file too - the same strip travelling the other way
// ---------------------------------------------------------------------------
{
    const line = describeFiledDeparture(plan());
    ok(line.startsWith('United-1169'), `the departure line does not lead with the callsign: ${line}`);
    ok(line.includes('IPPH') && line.includes('IRFD'), `the departure line does not name the route: ${line}`);
    ok(line.includes('FL040'), `the departure line does not name the filed level: ${line}`);
    ok(describeFiledDeparture({}) === '', 'a departure with no identity produced a line');
    ok(describeFiledDeparture(null) === '', 'a null departure produced a line');
    const many = Array.from({ length: 5 }, (_, index) => plan({ callsign: `DEP-${index + 1}` }));
    const summary = summariseFiledDepartures(many);
    ok(summary.split('\n').length === 4 && summary.endsWith('+2 more'),
        `a batch of five departures did not become three lines plus a count: ${summary}`);
    ok(summariseFiledDepartures([]) === '', 'an empty departure batch produced detail text');
}

// ---------------------------------------------------------------------------
// 2c. entryMatchesField: somebody else's strip never sounds on my scope
// ---------------------------------------------------------------------------
{
    const resolve = (value) => String(value || '').trim().toUpperCase();
    // An IRFD arrival read from IRFD's own list belongs to IRFD.
    ok(entryMatchesField({ field: 'IRFD', plan: plan() }, 'arr', resolve),
        'an arrival at its own field was dropped');
    // The same plan read from IPPH's list is somebody else's - the reported
    // "IRFD card while IPPH is open".
    ok(!entryMatchesField({ field: 'IPPH', plan: plan() }, 'arr', resolve),
        'an IRFD arrival was kept for IPPH');
    // Mirror for departures: an IPPH departure is not an IRFD strip.
    ok(entryMatchesField({ field: 'IPPH', plan: plan() }, 'dep', resolve),
        'a departure at its own field was dropped');
    ok(!entryMatchesField({ field: 'IRFD', plan: plan({ departing: 'IPPH' }) }, 'dep', resolve),
        'an IPPH departure was kept for IRFD');
    // "No evidence" stays kept: an endpoint the build cannot resolve must not
    // silence a strip the way a wrong one must never sound it. (A resolver
    // that echoes everything back cannot test this - the real one returns ''
    // for the unknown - so the unknown-destination case uses one that does.)
    const strictResolve = (value) => {
        const code = String(value || '').trim().toUpperCase();
        return ['IRFD', 'IPPH', 'ITKO'].includes(code) ? code : '';
    };
    ok(entryMatchesField({ field: 'IRFD', plan: plan({ arriving: 'XXXX' }) }, 'arr', strictResolve),
        'an unresolvable destination silenced the strip');
    ok(!entryMatchesField({ field: 'IPPH', plan: plan() }, 'arr', strictResolve),
        'a resolvable foreign destination was kept');
    ok(!entryMatchesField({ field: '', plan: plan() }, 'arr', resolve),
        'an entry with no field was kept');
    ok(!entryMatchesField({ field: 'IRFD', plan: null }, 'arr', resolve),
        'an entry with no plan was kept');
}

// ---------------------------------------------------------------------------
// 3. Identity: the cache, a failure, and a re-file
// ---------------------------------------------------------------------------
{
    ok(fplPlanKey(plan(), 'IRFD') === fplPlanKey(plan(), 'irfd'),
        'the same plan read twice (field case aside) has two identities');
    ok(fplPlanKey(plan(), 'IRFD') !== fplPlanKey(plan({ filedAt: 1793070999999 }), 'IRFD'),
        'a re-file with a new filedAt has the same identity - it would never be announced');
    ok(fplPlanKey(plan(), 'IRFD') !== fplPlanKey(plan(), 'ITKO'),
        'the same plan at two fields shares one identity');
    ok(fplPlanKey(plan({ callsign: ' united-1169 ' }), 'IRFD') === fplPlanKey(plan(), 'IRFD'),
        'the identity is case/whitespace sensitive, so the same strip would alert twice');
    ok(fplPlanKey({}, 'IRFD') === '', 'a plan with no callsign got an identity');
    ok(fplPlanKey(plan(), 'IRFD').includes('IRFD'), 'the identity does not name the field');
}

// ---------------------------------------------------------------------------
// 4. Seeding, then one alert per plan - and never a repeat
// ---------------------------------------------------------------------------
{
    const watcher = createFplWatcher();
    const board = [
        { field: 'IRFD', plan: plan({ callsign: 'AAL-1', filedAt: 1000 }) },
        { field: 'IRFD', plan: plan({ callsign: 'BAW-2', filedAt: 2000 }) },
    ];

    ok(watcher.isSeeding(), 'a new watcher is not in its seeding state');
    ok(watcher.update(board, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 0,
        'the first snapshot of a field fired cards for the plans already on its board');
    ok(watcher.isSeeding() === false, 'the watcher is still seeding after a complete snapshot');

    // The same list re-read from the cache: nothing new.
    ok(watcher.update(board, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 0,
        'the same board was announced twice');

    // A plan that lands between polls is announced exactly once.
    const third = plan({ callsign: 'QFA-3', filedAt: 3000 });
    const withThird = [...board, { field: 'IRFD', plan: third }];
    const fresh = watcher.update(withThird, { signature: 'IRFD|IRFD:TWR', complete: true });
    ok(fresh.length === 1, `a newly filed plan produced ${fresh.length} alerts instead of one`);
    ok(fresh[0].plan.callsign === 'QFA-3' && fresh[0].field === 'IRFD',
        'the alert does not carry the plan and the field');
    ok(watcher.update(withThird, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 0,
        'the newly filed plan was announced again on the next poll');

    // A failed fetch empties the list, then it refills: no second round of cards.
    watcher.update([], { signature: 'IRFD|IRFD:TWR', complete: true });
    ok(watcher.update(withThird, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 0,
        'a list that emptied and refilled re-announced its plans');

    // A genuine re-file - same strip, new filedAt - IS a new event.
    const refiled = [...withThird, { field: 'IRFD', plan: plan({ callsign: 'QFA-3', filedAt: 9999 }) }];
    ok(watcher.update(refiled, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 1,
        'a re-filed plan (new filedAt) was swallowed');
}

// ---------------------------------------------------------------------------
// 5. A field whose list has not been fetched yet must not end the seeding
// ---------------------------------------------------------------------------
{
    const watcher = createFplWatcher();
    const board = [{ field: 'IRFD', plan: plan({ callsign: 'AAL-1' }) }];

    // The airport was just opened: nothing has been fetched, so the poll arrives
    // with no entries at all and complete=false. If that ended seeding, the next
    // poll - a full board - would be announced as brand new.
    ok(watcher.update([], { signature: 'IRFD|IRFD:TWR', complete: false }).length === 0,
        'an unfetched board produced alerts');
    ok(watcher.isSeeding(), 'an unfetched board ended the seeding state (the whole board would alert next poll)');
    ok(watcher.update(board, { signature: 'IRFD|IRFD:TWR', complete: true }).length === 0,
        'the first fetched board was announced as new plans');
    ok(watcher.isSeeding() === false, 'the first fetched board did not end seeding');
}

// ---------------------------------------------------------------------------
// 6. Switching the watched fields, and reset()
// ---------------------------------------------------------------------------
{
    const watcher = createFplWatcher();
    const board = [{ field: 'IRFD', plan: plan({ callsign: 'AAL-1' }) }];
    watcher.update(board, { signature: 'IRFD|IRFD:TWR', complete: true });

    // A position claim adds ITKO to the watch set: that field's own board is
    // absorbed quietly, but a plan filed after the switch still alerts.
    const both = [
        { field: 'IRFD', plan: plan({ callsign: 'AAL-1' }) },
        { field: 'ITKO', plan: plan({ callsign: 'BAW-2', arriving: 'ITKO' }) },
    ];
    ok(watcher.update(both, { signature: 'IRFD,ITKO|...', complete: true }).length === 0,
        'claiming a position announced the new field\'s whole board');
    ok(watcher.update([...both, { field: 'ITKO', plan: plan({ callsign: 'QFA-3', arriving: 'ITKO' }) }],
        { signature: 'IRFD,ITKO|...', complete: true }).length === 1,
        'a plan filed after the position change was not announced');

    watcher.reset();
    ok(watcher.isSeeding(), 'reset() did not return the watcher to seeding');
    ok(watcher.update(both, { signature: 'IRFD,ITKO|...', complete: true }).length === 0,
        'the board was announced again after reset()');
}

// ---------------------------------------------------------------------------
// 7. Bounded: a long session cannot grow the seen set without limit
// ---------------------------------------------------------------------------
{
    const watcher = createFplWatcher({ maxSeen: 5 });
    const board = Array.from({ length: 20 }, (_, index) => ({
        field: 'IRFD',
        plan: plan({ callsign: `TST-${index}`, filedAt: 1000 + index }),
    }));
    watcher.update(board, { signature: 'IRFD|IRFD:TWR', complete: true });
    ok(watcher.snapshot().size <= 5, `the seen set is not bounded (${watcher.snapshot().size} entries)`);
}

// ---------------------------------------------------------------------------
// 8. Wiring: main.js shows the card, plays the tone, and the panel explains it
// ---------------------------------------------------------------------------
{
    ok(/import \{[^}]*createFplWatcher[^}]*\} from '\.\/fplAlerts\.js/.test(mainSrc),
        'main.js does not import the filed-arrival watcher');
    ok(/import \{[^}]*filedListFor[^}]*\} from '\.\/airportFlights\.js/.test(mainSrc),
        'main.js does not read the raw filed-arrival list');
    ok(/updateFplAlerts\(\);/.test(mainSrc), 'main.js never runs the filed-arrival alerts');
    // Departures are polled too, through their own watcher so a circuit flight
    // (out of and into the same field) is one strip per direction.
    ok(/filedListFor\('dep', field\)/.test(mainSrc), 'main.js never polls the filed-departure list');
    ok(/fplDepWatcher/.test(mainSrc), 'main.js has no departure watcher (a circuit flight would share one identity)');
    ok(/New departure filed/.test(mainSrc), 'there is no departure-filed card');
    ok(/summariseFiledDepartures/.test(mainSrc), 'the departure card has no detail lines');
    // And every entry - arrival or departure - passes the wrong-airport guard.
    ok(/entryMatchesField\(entry, '(arr|dep)', filedAirportCode\)/.test(mainSrc),
        'filed entries are not guarded against the wrong airport');
    // The filed-airport lookup forgives spacing/punctuation, so a destination
    // the strict table missed no longer alerts at every open airport.
    ok(/stripAirportLabel/.test(mainSrc), 'filedAirportCode has no punctuation-insensitive fallback');
    // Card and tone go together (announceEvent), still with the 'fpl' kind -
    // arrivals and departures share one announcer, so the kind travels in a
    // variable instead of a literal.
    ok(/announceEvent\((kind|'fpl'),/.test(mainSrc), 'the filed-arrival card is not shown with its own kind');
    ok(/announce\(freshArr, 'fpl'/.test(mainSrc) && /announce\(freshDep, 'fpl'/.test(mainSrc),
        'arrivals and departures are not both announced with the fpl kind');
    ok(/announceEvent\((kind|'fpl'),[\s\S]{0,200}?scopeAlertSettings\.airspaceChime\)/.test(mainSrc),
        'the filed-arrival tone is never played');
    ok(/scopeAlertSettings\.toasts/.test(mainSrc.slice(mainSrc.indexOf('function updateFplAlerts'))),
        'the filed-arrival card ignores the notification switch');
    ok(/FPL_ALERT_POSITIONS/.test(mainSrc), 'main.js does not use the position set the alert is aimed at');
    ok(/updateFplAlerts\(\);\s*\n\s*preserveFocusWhileUpdating/.test(mainSrc),
        'updateFplAlerts() is not called from the data poll');

    ok(/export function filedListFor|filedListFor,/.test(airportFlightsSrc) && /function filedListFor/.test(airportFlightsSrc),
        'airportFlights.js does not expose the raw filed-arrival snapshot');
    ok(/return null;/.test(airportFlightsSrc.slice(airportFlightsSrc.indexOf('function filedListFor'))),
        'filedListFor() cannot report "not fetched yet" (it must return null, not an empty list)');

    ok(/fpl: \{ tones:/.test(scopeSrc), 'scopeAlerts.js has no tone for a filed arrival');
    ok(soundLog.legendFor('fpl') !== null, 'the Sounds panel does not explain the filed-arrival tone');
    ok(soundLog.describeSound('fpl').length > 20 && !/from the scope/.test(soundLog.describeSound('fpl')),
        'the filed-arrival tone has no sentence of its own in the sound log');
    ok(/\.scope-toast--fpl\b/.test(cssSrc), 'the filed-arrival card has no styling');
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (failures.length) {
    console.error(`FAIL - ${failures.length} of ${checks} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS - ${checks} checks.`);
