#!/usr/bin/env node
/*
 * verify-pilot-page.mjs - the public pilot board contract.
 *
 * Checks the pure rendering helpers and the two public files that make the
 * page safe to open without a session:
 *   - no API/page auth guard is included,
 *   - the public endpoint validates the airport code and uses the cached
 *     upstream helper,
 *   - the page links the client module and contains the share/QR controls.
 *
 * Run from the project root: node tools/verify-pilot-page.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (file) => fs.readFileSync(join(root, file), 'utf8');

const {
    normalizeLevel,
    formatLevel,
    normalizeFlight,
    sortFlights,
    parseAtisSummary,
    controllerSummary,
    airportStatus,
    buildShareUrl,
    qrImageUrl,
    formatAge,
} = await import('../src/pilotBoard.js');

// ---------------------------------------------------------------------------
// Pure data helpers
// ---------------------------------------------------------------------------
assert.equal(normalizeLevel('060'), '060');
assert.equal(normalizeLevel('60'), '060');
assert.equal(normalizeLevel('FL070'), '070');
assert.equal(normalizeLevel('-'), '');
assert.equal(normalizeLevel('below 30'), 'below 30');
assert.equal(formatLevel('060'), 'FL060');
assert.equal(formatLevel(''), '—');
assert.equal(formatLevel('below 30'), 'below 30');

const dep = normalizeFlight({
    realcallsign: 'UAE-9844',
    callsign: 'UAE-22318',
    aircraft: 'A340',
    departing: 'IRFD',
    arriving: 'ITKO',
    route: 'N/A',
    flightlevel: '050',
    filedAt: 1795843252528,
}, 'dep');
assert.equal(dep.callsign, 'UAE-9844');
assert.equal(dep.filedCallsign, 'UAE-22318');
assert.equal(dep.to, 'ITKO');
assert.equal(dep.level, '050');
assert.equal(dep.kind, 'dep');

const arr = normalizeFlight({
    callsign: 'EZY270',
    departing: 'ILAR',
    arriving: 'IRFD',
    flightlevel: '-',
}, 'arr');
assert.equal(arr.from, 'ILAR');
assert.equal(arr.level, '');
assert.equal(arr.kind, 'arr');

const sorted = sortFlights([{ callsign: 'Zulu' }, { callsign: 'alpha' }, { callsign: 'Bravo' }]);
assert.deepEqual(sorted.map(f => f.callsign), ['alpha', 'Bravo', 'Zulu']);

const atis = parseAtisSummary({
    airport: 'ISAU',
    letter: 'H',
    editor: 'Domosion',
    content: [
        'ISAU ATIS INFO H TIME 0406Z',
        'DEP RWY 8 ARR RWY 8',
        '105/18 9999 OVC032 08/06 Q1015',
        'TRANSITION LEVEL 030',
        'END OF INFORMATION H',
    ].join('\n'),
});
assert.equal(atis.letter, 'H');
assert.deepEqual(atis.dep, ['8']);
assert.deepEqual(atis.arr, ['8']);
assert.equal(atis.wind, '105/18');
assert.equal(atis.qnh, 'Q1015');
assert.equal(atis.transition, '030');
assert.match(atis.text, /END OF INFORMATION H/);

const atc = controllerSummary([
    { airport: 'IRFD', position: 'TWR', holder: 'Grey675612', queue: ['a', 'b', 'c'] },
    { airport: 'IRFD', position: 'GND', holder: 'SaabirAlam', queue: [] },
    { airport: 'ITKO', position: 'TWR', holder: 'Other', queue: ['x'] },
    { airport: 'IRFD', position: 'APP', holder: null, queue: [] },
], 'IRFD');
assert.equal(atc.online, 2);
assert.equal(atc.queue, 3);
assert.deepEqual(atc.positions.map(p => p.position), ['TWR', 'GND']);

const status = airportStatus({ airport: 'IRFD', atis: { letter: 'A' }, controllers: [] });
assert.equal(status.atis.letter, 'A');
assert.equal(status.atc.online, 0);

const share = buildShareUrl('https://atc24radar.atasoft.xyz/pilot.php', 'irfd');
assert.equal(share, 'https://atc24radar.atasoft.xyz/pilot.php?airport=IRFD');
const qr = qrImageUrl(share);
assert.match(qr, /^https:\/\/api\.qrserver\.com\/v1\/create-qr-code\/\?/);
assert.match(qr, /size=220x220/);
assert.match(qr, /IRFD/);
assert.equal(formatAge(4), 'just now');
assert.equal(formatAge(65), '1m ago');

// ---------------------------------------------------------------------------
// Public page: no auth guard, no weakened API
// ---------------------------------------------------------------------------
const page = read('pilot.php');
const data = read('pilot-data.php');
const css = read('public/style-pilot.css');

for (const [name, source] of [['pilot.php', page], ['pilot-data.php', data]]) {
    assert.ok(!/api-guard|page-guard|atasoft_auth_require|require_api|auth_require/.test(source),
        `${name} must not include a signed-in guard`);
    assert.ok(!/password|client_secret|admin-credentials|inc\/secrets/i.test(source),
        `${name} must not contain credentials`);
}
assert.ok(page.includes('inc/maintenance.php'), 'the public page keeps the maintenance guard');
assert.ok(page.includes('src/pilotBoard.js'), 'the public page loads the client module');
assert.ok(page.includes('public/style-pilot.css'), 'the public page loads its stylesheet');
assert.ok(page.includes('id="pb-qr"'), 'the public page contains the QR image');
assert.ok(page.includes('id="pb-share-url"'), 'the public page contains the share link');
assert.ok(data.includes("preg_match('/^[A-Z]{4}$/'"), 'the public endpoint validates the airport code');
assert.ok(data.includes('atasoft_get_cached_curl'), 'the public endpoint uses the cached upstream helper');
assert.ok(data.includes('atasoft_pilot_public_plans'), 'the public endpoint filters upstream plans to public fields');
assert.ok(!/echo\s+\$_(GET|POST|SERVER)/.test(data), 'the public endpoint must not echo request data directly');
assert.ok(css.includes('.pb-table'), 'the pilot stylesheet contains the table layout');
assert.ok(css.includes('.pb-qr'), 'the pilot stylesheet contains the QR frame');

console.log('verify-pilot-page: PASS');
console.log('checked: pure helpers, public endpoint validation, no auth guard, QR/share markup');
