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

const info = { frequency: { GND: 120.4, TWR: 118.1, CTR: 124.85, APP: 119.3 } };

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

check('departure: TWR -> CTR and approach: APP -> TWR', () => {
    const centre = buildHandoffRows('centre', [{ callsign: 'DAL64' }], 'IRFD', { positions: ['TWR'], acting: [] }, info);
    assert.equal(centre[0].from, 'TWR');
    assert.equal(centre[0].to, 'Centre 124.850');
    const approach = buildHandoffRows('approach', [{ callsign: 'AAL1' }], 'IRFD', { positions: ['APP'], acting: [] }, info);
    assert.equal(approach[0].sector, 'IRFD APP');
    assert.equal(approach[0].from, 'APP');
    assert.equal(approach[0].to, 'Tower 118.100');
});

check('offline target and uncovered source are labelled honestly', () => {
    const rows = buildHandoffRows('tower', [{ callsign: 'AAL1' }], 'IRFD', { positions: ['CTR'], acting: ['TWR', 'GND'] }, info);
    assert.match(rows[0].to, /Tower.*offline/);
    assert.match(rows[0].from, /GND.*not on duty/);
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
