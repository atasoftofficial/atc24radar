#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-position-claim.mjs - the ATC claim -> radar setup contract.
 *
 * When the online ATC list shows this name claiming a new position, the radar
 * configures itself for it: the station, Centre Mode + its sector for a CTR, and
 * Settings -> My Position. The chime and the card can only be checked in a
 * browser, but the decisions around them can be wrong in ways nobody notices
 * until a controller is already working the wrong sector:
 *
 *   - a station switched on a claim that is not new (a reload, or the same claim
 *     polled again) yanking the controller back from where he navigated to;
 *   - a CTR claim leaving Centre Mode off, or a Tower claim leaving a centre's
 *     sector ring on the scope;
 *   - a centre code (IOCC, IRCC, IBCC ...) resolved to the wrong field, or to an
 *     INVENTED field when nothing matches;
 *   - a `heldSince`/queue change in the feed counting as a brand-new claim, so
 *     the chime and the card fire on every poll;
 *   - a claim for another controller's name configuring this browser.
 *
 * This file tests src/positionClaim.js in Node and checks that main.js,
 * centre.js and index.php are wired to it.
 *
 *   node tools/verify-position-claim.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const claimSrc = readFileSync(join(root, 'src', 'positionClaim.js'), 'utf8');
const mainSrc = radarSourceText().replace(/\r/g, '');
const centreSrc = readFileSync(join(root, 'src', 'centre.js'), 'utf8').replace(/\r/g, '');
const scopeSrc = readFileSync(join(root, 'src', 'scopeAlerts.js'), 'utf8').replace(/\r/g, '');
const cssSrc = readFileSync(join(root, 'public', 'style.css'), 'utf8').replace(/\r/g, '');
const indexSrc = readFileSync(join(root, 'index.php'), 'utf8').replace(/\r/g, '');

const {
    CENTRE_AIRSPACE_FIELDS,
    claimsForName,
    claimKey,
    claimKeys,
    newClaims,
    sameClaimKeys,
    airspaceFieldFor,
    claimRadarPlan,
    describeClaim,
} = await import('data:text/javascript;base64,' + Buffer.from(claimSrc, 'utf8').toString('base64'));

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// The fields this build knows (src/data/AirportInfo.js) - enough of them for the
// centre rules, including every prefix a "CC" code can resolve through.
const FIELDS = ['IBLT', 'IBTH', 'IGAR', 'IGRV', 'IPAP', 'IPPH', 'IRFD', 'ISAU', 'ISCM', 'ISKP', 'ITKO', 'IZOL'];

const entry = (holder, airport, position, heldSince = 1) => ({ holder, airport, position, heldSince, claimable: false, queue: [] });

// ---------------------------------------------------------------------------
// 1. Only THIS name's held positions are claims
// ---------------------------------------------------------------------------
{
    const roster = [
        entry('SaabirAlam', 'IOCC', 'CTR', 111),
        entry('saabiralam', 'ITKO', 'GND', 222),
        entry('someoneElse', 'IRFD', 'TWR', 333),
        entry(null, 'IRFD', 'GND', 444),          // an unclaimed, claimable slot
        { holder: 'SaabirAlam', airport: 'IZOL' }, // malformed: no position
        { holder: 'SaabirAlam', position: 'CTR' }, // malformed: no airport
    ];

    const mine = claimsForName(roster, '  SAABIRALAM ');
    ok(mine.length === 2, `claimsForName returned ${mine.length} claims for the name, expected 2`);
    ok(mine[0].airport === 'IOCC' && mine[0].position === 'CTR', 'the claim is not uppercased');
    ok(mine[0].since === 111, 'heldSince was not carried over');
    ok(claimsForName(roster, '').length === 0, 'an empty name claimed a position (a visitor would configure the radar)');
    ok(claimsForName(roster, null).length === 0, 'a null name claimed a position');
    ok(claimsForName(null, 'SaabirAlam').length === 0, 'a missing roster claimed a position');
    ok(!mine.some((c) => c.airport === 'IRFD'), 'another controller\'s position was taken as this name\'s');
}

// ---------------------------------------------------------------------------
// 2. A claim is "new" only when a position was actually gained
// ---------------------------------------------------------------------------
{
    const claim = (airport, position) => ({ holder: 'SaabirAlam', airport, position });

    ok(claimKey(claim('iocc', 'ctr')) === 'IOCC|CTR', 'claimKey is not normalised');
    ok(claimKeys([claim('IOCC', 'CTR')]).join(',') === 'IOCC|CTR', 'claimKeys did not map the keys');

    ok(newClaims([], [claim('IOCC', 'CTR')]).length === 1, 'a first claim was not reported as new');
    ok(newClaims(['IOCC|CTR'], [claim('IOCC', 'CTR')]).length === 0,
        'an unchanged claim fired again (a chime and a card on every poll)');

    const sameGap = newClaims(['IOCC|CTR'], [
        { ...claim('IOCC', 'CTR'), since: 9999, queue: ['a', 'b'] },
    ]);
    ok(sameGap.length === 0, 'a heldSince/queue change counted as a new claim');

    const second = newClaims(['IOCC|CTR'], [claim('IOCC', 'CTR'), claim('IRFD', 'TWR')]);
    ok(second.length === 1 && second[0].airport === 'IRFD', 'a second position was not reported as new');

    ok(newClaims(['IOCC|CTR'], [claim('IOCC', 'CTR'), claim('IOCC', 'CTR')]).length === 0,
        'a duplicated list entry was reported as new');

    ok(sameClaimKeys(['A|B', 'C|D'], ['C|D', 'A|B']), 'the same key set was not recognised');
    ok(!sameClaimKeys(['A|B'], ['A|B', 'C|D']), 'a larger key set was treated as the same');
    ok(sameClaimKeys([], []), 'two empty key sets were not the same');
}

// ---------------------------------------------------------------------------
// 3. Which FIELD a station code belongs to
// ---------------------------------------------------------------------------
{
    ok(CENTRE_AIRSPACE_FIELDS.IOCC === 'ITKO', 'IOCC is not mapped to ITKO (the reported "IOCC means ITKO_CTR")');
    ok(CENTRE_AIRSPACE_FIELDS.IPCC === 'IPPH', 'IPCC is not pinned to IPPH');
    ok(CENTRE_AIRSPACE_FIELDS.IGCC === 'IGRV', 'IGCC is not pinned to IGRV (IGAR is tower-only)');

    ok(airspaceFieldFor('IRFD', FIELDS) === 'IRFD', 'a field code was not its own field');
    ok(airspaceFieldFor('IRCC', FIELDS) === 'IRFD', 'IRCC did not resolve to IRFD');
    ok(airspaceFieldFor('IOCC', FIELDS) === 'ITKO', 'IOCC did not resolve to ITKO');
    ok(airspaceFieldFor('IOCC', FIELDS.filter((f) => f !== 'ITKO')) === '',
        'IOCC invented a field when ITKO is not in this build');
    ok(airspaceFieldFor('IBCC', FIELDS, 'IBTH') === 'IBTH',
        'IBCC ignored the field that is already open (IBTH)');
    ok(airspaceFieldFor('IBCC', FIELDS, 'ITKO') === 'IBTH',
        'IBCC did not resolve to IBTH (Barthelemy) regardless of the open field');
    ok(airspaceFieldFor('ISCC', FIELDS, 'ISKP') === 'ISKP', 'ISCC did not resolve to the open ISKP');
    ok(airspaceFieldFor('IPCC', FIELDS) === 'IPPH', 'IPCC defaulted to IPAP instead of IPPH');
    ok(airspaceFieldFor('IPCC', FIELDS, 'IPAP') === 'IPPH', 'IPCC followed the open IPAP instead of IPPH');
    ok(airspaceFieldFor('IGCC', FIELDS) === 'IGRV', 'IGCC defaulted to tower-only IGAR instead of IGRV');
    ok(airspaceFieldFor('IGCC', FIELDS, 'IGAR') === 'IGRV', 'IGCC followed the open IGAR instead of IGRV');
    ok(airspaceFieldFor('ICCC', FIELDS) === '', 'an unmapped centre code invented a field');
    ok(airspaceFieldFor('ZZZZ', FIELDS) === '', 'an unknown code invented a field');
    ok(airspaceFieldFor('ibcc', FIELDS, 'ibth') === 'IBTH', 'lowercase input was not handled');
    ok(airspaceFieldFor('', FIELDS) === '', 'an empty code resolved to a field');
}

// ---------------------------------------------------------------------------
// 4. What the radar should be set to
// ---------------------------------------------------------------------------
{
    const ctr = claimRadarPlan({ holder: 'SaabirAlam', airport: 'IOCC', position: 'CTR' },
        { fields: FIELDS, currentStation: 'IRFD' });
    ok(ctr.station === 'ITKO', 'a CTR claim on IOCC did not open ITKO');
    ok(ctr.centreMode === true, 'a CTR claim did not turn Centre Mode on');
    ok(ctr.airspaceIcao === 'ITKO', 'a CTR claim did not select ITKO as the Centre Mode airspace');
    ok(ctr.unresolved === false, 'a resolved centre code was reported as unresolved');

    const twr = claimRadarPlan({ holder: 'SaabirAlam', airport: 'IRFD', position: 'TWR' },
        { fields: FIELDS, currentStation: 'ITKO' });
    ok(twr.station === 'IRFD', 'a TWR claim did not open its field');
    ok(twr.centreMode === false, 'a TWR claim left Centre Mode on');
    ok(twr.airspaceIcao === '', 'a TWR claim kept a Centre Mode airspace');

    const gnd = claimRadarPlan({ holder: 'SaabirAlam', airport: 'IRFD', position: 'GND' },
        { fields: FIELDS, currentStation: 'IRFD' });
    ok(gnd.station === 'IRFD' && gnd.centreMode === false, 'a GND claim set up the wrong mode');

    const unknown = claimRadarPlan({ holder: 'SaabirAlam', airport: 'ICCC', position: 'CTR' },
        { fields: FIELDS, currentStation: 'IRFD' });
    ok(unknown.station === '', 'an unresolved claim moved the station anyway');
    ok(unknown.centreMode === true, 'an unresolved CTR claim did not turn Centre Mode on');
    ok(unknown.airspaceIcao === 'IRFD', 'an unresolved CTR claim did not keep the open sector');
    ok(unknown.unresolved === true, 'an unresolved claim was not reported as unresolved');

    const bth = claimRadarPlan({ holder: 'SaabirAlam', airport: 'IBCC', position: 'CTR' },
        { fields: FIELDS, currentStation: 'IBTH' });
    ok(bth.station === 'IBTH' && bth.airspaceIcao === 'IBTH',
        'a centre claim did not keep the field already open inside its sector');
}

// ---------------------------------------------------------------------------
// 5. The card's wording
// ---------------------------------------------------------------------------
{
    const plan = { field: 'ITKO' };
    ok(describeClaim({ airport: 'IOCC', position: 'CTR' }, plan) === 'IOCC CTR -> ITKO CTR',
        'a resolved centre claim is not described as code -> field');
    ok(describeClaim({ airport: 'IRFD', position: 'TWR' }, { field: 'IRFD' }) === 'IRFD TWR',
        'a field claim should not repeat the field');
    ok(describeClaim({ airport: 'ICCC', position: 'CTR' }, { field: '' }) === 'ICCC CTR',
        'an unresolved claim is not described by its own code');
    ok(describeClaim(null, plan) === '', 'a missing claim produced wording');
}

// ---------------------------------------------------------------------------
// 6. Wiring: the radar acts on it, once per new claim, and says so
// ---------------------------------------------------------------------------
{
    ok(/from '\.\/positionClaim\.js\?v=\d+'/.test(mainSrc), 'main.js does not import the claim module');
    ok(/async function fetchControllers[\s\S]{0,1400}?handleAtcClaims\(\)/.test(mainSrc),
        'fetchControllers never checks for a new claim (the feature would only work after a reload)');
    ok(/from '\.\/centre\.js\?v=\d+'/.test(mainSrc), 'main.js does not import the centre.js build with the claim hook');
    ok(/applyCentreConfiguration\(\{ enabled: plan\.centreMode/.test(mainSrc),
        'main.js does not pass the claimed Centre Mode to centre.js');
    ok(/from '\.\/scopeAlerts\.js\?v=[0-9]+'/.test(mainSrc), 'main.js is not on the scopeAlerts.js build with the claim chime');

    ok(/playScopeChime\('claim',/.test(mainSrc), 'no chime is played for a new claim');
    ok(/applyCentreConfiguration\(\{ enabled: plan\.centreMode, airspaceIcao: plan\.airspaceIcao \|\| undefined \}\)/.test(mainSrc),
        'main.js does not apply Centre Mode from the claim');
    ok(/scopeAlertSettings\.atcPosition = plan\.position/.test(mainSrc),
        'main.js does not set Settings -> My Position from the claim');
    ok(/ATC position detected - /.test(mainSrc), 'the claim card does not say what was detected');
    ok(/const CLAIM_APPLIED_KEY = 'atasoft_claim_applied_v1'/.test(mainSrc),
        'there is no stored answer to compare a claim against (every reload would reconfigure)');
    ok(/localStorage\.setItem\(CLAIM_APPLIED_KEY/.test(mainSrc), 'the applied claim is never stored');
    // A new name also forgets which positions the OLD name held, or the loss
    // detection would report the previous controller's position as lost.
    ok(/forgetAppliedClaims\(\);\s*\n\s*resetHeldClaims\(\);\s*\n\s*handleAtcClaims\(\);/.test(mainSrc),
        'a new ATC name does not re-run the claim check');
    ok(/updateAirportSelector\(\);/.test(mainSrc.slice(mainSrc.indexOf('function applyClaimToRadar'), mainSrc.indexOf('function handleAtcClaims'))),
        'the claimed station is not opened through the airport path (chart/boards would not follow)');

    ok(/export function applyCentreConfiguration/.test(centreSrc), 'centre.js has no way to set the mode from a claim');
    ok(centreSrc.includes("localStorage.setItem('atasoft_centre_enabled'"),
        'the claim-applied Centre Mode is not persisted');
    ok(centreSrc.includes("localStorage.setItem('atasoft_centre_airspace'"),
        'the claim-applied Centre Mode airspace is not persisted');

    ok(/claim: \{ tones: \[523\.25, 659\.25, 783\.99\]/.test(scopeSrc),
        'the claim chime is not the three-note (C-E-G) confirmation tone');
    ok(/\.scope-toast--claim\b/.test(cssSrc), 'style.css has no .scope-toast--claim rule');
    ok(/kind: 'claim'/.test(mainSrc), 'the claim card does not use its own kind');

    ok(indexSrc.includes('My ATC24 Name'), 'Settings has no ATC name field');
    ok(/claiming a NEW position/i.test(indexSrc) && indexSrc.includes('IOCC'),
        'the Settings note does not explain that a claim configures the radar');
}

// ---------------------------------------------------------------------------
// 7. A claim can only open a field this build can actually draw
//
// The live roster (controllers.php) names fields there is no chart for - IBAR,
// IBRD, IKFL, ITEY - and AirportInfo knows IBAR. A claim at IBAR used to set the
// airport selector to it, fetch maps/IBAR/GROUND.svg (404), raise a blocking
// alert() and then throw on the first render that read GroundOffsets['IBAR'],
// which is the "the site crashed while ATC position was detected" report.
// ---------------------------------------------------------------------------
{
    const offsetsSrc = readFileSync(join(root, 'src', 'data', 'GroundOffsets.js'), 'utf8');
    const infoSrc = readFileSync(join(root, 'src', 'data', 'AirportInfo.js'), 'utf8');
    const chartFields = new Set([...offsetsSrc.matchAll(/"([A-Z]{4})"\s*:/g)].map((m) => m[1]));
    const infoFields = [...infoSrc.matchAll(/^\s{4}"?([A-Z]{4})"?:/gm)].map((m) => m[1]);

    ok(chartFields.size >= 15, `GroundOffsets did not yield the chart fields (${chartFields.size})`);
    const chartless = infoFields.filter((field) => !chartFields.has(field));
    ok(chartless.includes('IBAR'), 'the chart-less field this test is about is gone - update the test');

    for (const code of ['IBAR', 'IBRD', 'IKFL', 'ITEY', 'ICCC']) {
        const plan = claimRadarPlan({ airport: code, position: 'TWR' }, {
            fields: [...chartFields],
            currentStation: 'ITKO',
        });
        ok(plan.station === '' || chartFields.has(plan.station),
            `a ${code} claim would open a field with no chart (${plan.station || 'kept'})`);
        ok(plan.unresolved, `a ${code} claim is not reported as unresolved (the card would claim it moved)`);
    }

    const fieldPlan = claimRadarPlan({ airport: 'IRFD', position: 'TWR' }, {
        fields: [...chartFields],
        currentStation: 'ITKO',
    });
    ok(fieldPlan.station === 'IRFD' && !fieldPlan.unresolved, 'a field claim no longer opens its own field');

    // ...and main.js is wired to that list, not to every code AirportInfo names.
    ok(/fields: Object\.keys\(GroundOffsets\)/.test(mainSrc),
        'the claim is planned from a field list that includes fields with no chart');
    ok(/function hasGroundChart\(folder\)/.test(mainSrc), 'main.js has no guard for a field without a chart');
    // ATASOFT: the request moved into ensureGroundChart when every field's
    // chart started being mounted at once - the guard has to be in front of the
    // FETCH wherever it lives, or IBAR is back to a 404 on every poll.
    const ensureBody = (() => {
        const at = mainSrc.indexOf('function ensureGroundChart(');
        return at < 0 ? '' : mainSrc.slice(at, at + 900);
    })();
    ok(/if \(!hasGroundChart\(icao\)\) return Promise\.resolve\(null\);/.test(ensureBody),
        'the chart is still requested for a field that has none (the 404)');
    ok(/function mountAllGroundCharts[\s\S]{0,400}?groundChartFields\(\)\.filter\(icao => !groundChartElements\.has\(icao\)\)/.test(mainSrc),
        'the all-field chart pass does not skip the fields already drawn (it would refetch the world each call)');
    // The chart loader must not raise a modal. Comments are stripped first: the
    // note that explains WHY the alert went away mentions it by name.
    const codeOnly = mainSrc.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    const loader = codeOnly.slice(codeOnly.indexOf('function loadAirportData'), codeOnly.indexOf('function loadGroundChartSVG'));
    ok(!/\balert\(/.test(loader),
        'a chart that fails to load still raises a blocking alert() over the scope');
    ok(/Array\.from\(airportSelector\.options\)\.some/.test(mainSrc),
        'the claim moves the airport selector without checking that the field can be opened');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
