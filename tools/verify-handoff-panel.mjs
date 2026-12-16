// ATASOFT 9.1.0 - B9 handoff panel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHandoffRows } from '../src/handoffPanel.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}

const info = { frequency: { GND: 120.4, TWR: 118.1, CTR: 124.85 } };

check('holding point: GND -> TWR in the field sector with frequency', () => {
    const rows = buildHandoffRows('tower', [{ id: 'A', callsign: 'TAWJY', rwy: '27R' }], 'IRFD', { positions: ['GND'], acting: [] }, info, 5000);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sector, 'IRFD GND');
    assert.equal(rows[0].from, 'GND');
    assert.equal(rows[0].to, 'Tower 118.100');
    assert.equal(rows[0].reason, 'Holding point');
    assert.equal(rows[0].runway, '27R');
});

check('runway vacated: TWR -> GND with Ground frequency', () => {
    const rows = buildHandoffRows('ground', [{ callsign: 'N56T82', rwy: '09L' }], 'IRFD', { positions: ['TWR'], acting: [] }, info);
    assert.equal(rows[0].sector, 'IRFD TWR');
    assert.equal(rows[0].from, 'TWR');
    assert.equal(rows[0].to, 'Ground 120.400');
    assert.equal(rows[0].reason, 'Runway vacated');
});

check('runway vacated: GND falls back to TWR when the field has no Ground', () => {
    const noGnd = { frequency: { GND: null, TWR: 125.6, CTR: null } };
    const rows = buildHandoffRows('ground', [{ callsign: 'N1' }], 'IGAR', { positions: ['TWR'], acting: [] }, noGnd);
    assert.equal(rows[0].to, 'Ground 125.600 (via TWR)');
});

check('runway vacated: GND falls back to CTR when the field has neither GND nor TWR', () => {
    const noTower = { frequency: { GND: null, TWR: null, CTR: 124.85 } };
    const rows = buildHandoffRows('ground', [{ callsign: 'N2' }], 'IGAR', { positions: ['TWR'], acting: [] }, noTower);
    assert.equal(rows[0].to, 'Ground 124.850 (via CTR)');
});

check('departure: TWR -> CTR and arrival handoff: CTR -> TWR', () => {
    const centre = buildHandoffRows('centre', [{ callsign: 'DAL64' }], 'IRFD', { positions: ['TWR'], acting: [] }, info);
    assert.equal(centre[0].from, 'TWR');
    assert.equal(centre[0].to, 'Centre 124.850');
    const arrival = buildHandoffRows('approach', [{ callsign: 'AAL1' }], 'IRFD', { positions: ['CTR'], acting: [] }, info);
    assert.equal(arrival[0].sector, 'IRFD CTR');
    assert.equal(arrival[0].from, 'CTR');
    assert.equal(arrival[0].to, 'Tower 118.100');
});

check('offline target and uncovered source are labelled honestly', () => {
    const rows = buildHandoffRows('tower', [{ callsign: 'AAL1' }], 'IRFD', { positions: ['CTR'], acting: ['TWR', 'GND'] }, info);
    assert.match(rows[0].to, /Tower.*offline/);
    assert.match(rows[0].from, /GND.*not on duty/);
});

check('no handoff row carries an APP sector, source or approach frequency', () => {
    const all = [
        ...buildHandoffRows('tower', [{ callsign: 'A' }], 'IRFD', { positions: ['GND'], acting: [] }, info),
        ...buildHandoffRows('ground', [{ callsign: 'B' }], 'IRFD', { positions: ['TWR'], acting: [] }, info),
        ...buildHandoffRows('centre', [{ callsign: 'C' }], 'IRFD', { positions: ['TWR'], acting: [] }, info),
        ...buildHandoffRows('approach', [{ callsign: 'D' }], 'IRFD', { positions: ['CTR'], acting: [] }, info),
    ];
    assert.equal(JSON.stringify(all).includes('APP'), false);
    assert.equal(JSON.stringify(all).includes('Approach'), false);
});

check('main.js keeps a panel and populates it from surface and approach handoffs', () => {
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(main, /id = 'handoff-panel'/);
    assert.match(main, /buildHandoffRows\('approach'/);
    assert.match(main, /buildHandoffRows\(kind, items, station/);
    assert.match(css, /\.handoff-panel\s*\{/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
