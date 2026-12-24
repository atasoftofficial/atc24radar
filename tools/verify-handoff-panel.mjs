import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - B9 handoff panel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHandoffRows, handoffRowKey, isHandoffRowActive } from '../src/handoffPanel.js';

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
    const main = radarSourceText();
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(main, /id = 'handoff-panel'/);
    assert.match(main, /buildHandoffRows\('approach'/);
    assert.match(main, /buildHandoffRows\(kind, items, station/);
    assert.match(css, /\.handoff-panel\s*\{/);
});

check('frequency change is reflected on the next poll without a new handoff event', () => {
    const row = buildHandoffRows('tower', [{ id: 'A', callsign: 'TAWJY' }], 'IRFD', { positions: ['GND'], acting: [] }, info)[0];
    assert.equal(row.to, 'Tower 118.100');
    const changed = { frequency: { GND: 121.9, TWR: 119.25, CTR: 124.85 } };
    const fresh = buildHandoffRows('tower', [{ id: row.aircraftId, callsign: row.callsign, rwy: row.runway }], row.station, { positions: ['GND'], acting: [] }, changed)[0];
    assert.equal(fresh.to, 'Tower 119.250');
    const gndRow = buildHandoffRows('ground', [{ callsign: 'N56T82' }], 'IRFD', { positions: ['TWR'], acting: [] }, info)[0];
    const gndFresh = buildHandoffRows('ground', [{ callsign: 'N56T82' }], 'IRFD', { positions: ['TWR'], acting: [] }, changed)[0];
    assert.equal(gndRow.to, 'Ground 120.400');
    assert.equal(gndFresh.to, 'Ground 121.900');
});

check('parked, ended or vanished aircraft leaves the handoff panel', () => {
    const row = buildHandoffRows('tower', [{ id: 'A', callsign: 'TAWJY' }], 'IRFD', { positions: ['GND'], acting: [] }, info)[0];
    assert.equal(isHandoffRowActive(row, { A: { callsign: 'TAWJY', isOnGround: true, isTaxiing: true, speed: 8, flightStatus: 'Taxiing' } }), true);
    assert.equal(isHandoffRowActive(row, { A: { callsign: 'TAWJY', isOnGround: true, isTaxiing: false, speed: 0, flightStatus: 'Parked' } }), false);
    const landed = buildHandoffRows('ground', [{ id: 'B', callsign: 'N56T82' }], 'IRFD', { positions: ['TWR'], acting: [] }, info)[0];
    assert.equal(isHandoffRowActive(landed, { B: { callsign: 'N56T82', isOnGround: true, isTaxiing: false, speed: 0, flightStatus: 'Landed' } }), false);
    assert.equal(isHandoffRowActive(row, { C: { callsign: 'OTHER', isOnGround: true, isTaxiing: true, speed: 8 } }), false);
    const approach = buildHandoffRows('approach', [{ id: 'D', callsign: 'AAL1' }], 'IRFD', { positions: ['CTR'], acting: [] }, info)[0];
    assert.equal(isHandoffRowActive(approach, { D: { callsign: 'AAL1', isOnGround: false, speed: 160, flightStatus: 'In Flight' } }), true);
    assert.equal(isHandoffRowActive(approach, { D: { callsign: 'AAL1', isOnGround: true, isTaxiing: true, speed: 6, flightStatus: 'Taxiing' } }), false);
});

check('one stable row per field, kind and aircraft across refreshes', () => {
    const a = buildHandoffRows('tower', [{ id: 'A', callsign: 'TAWJY' }], 'irfd', { positions: ['GND'], acting: [] }, info, 1000)[0];
    const b = buildHandoffRows('tower', [{ id: 'A', callsign: 'TAWJY' }], 'IRFD', { positions: ['GND'], acting: [] }, info, 9000)[0];
    assert.equal(handoffRowKey(a), handoffRowKey(b));
    const c = buildHandoffRows('ground', [{ id: 'A', callsign: 'TAWJY' }], 'IRFD', { positions: ['TWR'], acting: [] }, info, 1000)[0];
    assert.notEqual(handoffRowKey(a), handoffRowKey(c));
});

check('toast.js refreshes the panel on every poll and re-renders it after the refresh', () => {
    const toast = readFileSync(new URL('../src/toast.js', import.meta.url), 'utf8');
    assert.match(toast, /refreshHandoffPanel\(data\);\s*\n\s*const duty = station \? scopeDutyAt\(station\)/);
    assert.match(toast, /if \(!fresh \|\| \(data && !isHandoffRowActive\(fresh, data\)\)\) \{\s*\n\s*sources\.delete\(key\);/);
    assert.match(toast, /const fresh = buildHandoffRows\(source\.kind, \[source\.item\], station, duty, info, source\.at\)\[0\];/);
    assert.match(toast, /for \(const row of rows\.slice\(0, 8\)\) ctx\.handoffPanelRows\.push\(row\);\s*\n\s*renderHandoffPanel\(\);/);
    assert.match(toast, /handoffRowKey\(row\)/);
});

check('desktop C++ draws the same handoff panel and prunes parked aircraft', () => {
    const appH = readFileSync(new URL('../desktop/src/app.h', import.meta.url), 'utf8');
    const app = cppSource('app');
    const shell = readFileSync(new URL('../desktop/src/shell.cpp', import.meta.url), 'utf8');
    assert.match(appH, /struct HandoffRow \{/);
    assert.match(appH, /std::vector<HandoffRow> handoffRows;/);
    assert.match(appH, /void pushHandoffRow\(/);
    assert.match(appH, /void refreshHandoffPanel\(const Snapshot& snap\);/);
    assert.match(appH, /static std::wstring handoffTargetText\(const std::string& station, const std::string& kind\);/);
    assert.match(appH, /void drawHandoffPanel\(Rect area\);/);
    assert.match(app, /void App::pushHandoffRow\(/);
    assert.match(app, /void App::refreshHandoffPanel\(const Snapshot& snap\)/);
    assert.match(app, /checkApproachAlerts\(snap\);(?:\s*\/\/[^\n]*\n)*\s*refreshHandoffPanel\(snap\);/);
    assert.match(app, /pushHandoffRow\("approach", ac, airport, best\.runway\);/);
    assert.match(app, /pushHandoffRow\("tower", ac, airport, nearest\.threshold->runway\);/);
    assert.match(app, /pushHandoffRow\("ground", ac, airport, nearest\.threshold->runway\);/);
    assert.match(app, /pushHandoffRow\("centre", ac, airport, nearest\.threshold->runway\);/);
    assert.match(app, /if \(id == "handoff:clear"\)/);
    // Parked / ended / arrived / disconnected rows are dropped on refresh.
    assert.match(app, /status\.find\("parked"\) != std::string::npos/);
    assert.match(app, /if \(!ac\) continue;\s*\n\s*const std::string status = lower\(trim\(ac->status\)\);/);
    // The target frequency is resolved at draw time, so a change shows at once.
    assert.match(app, /return utf8ToWide\(positionContact\(station, handoffToRole\(kind\)\)\);/);
    assert.match(shell, /void App::drawHandoffPanel\(Rect area\)/);
    assert.match(shell, /const std::wstring to = handoffTargetText\(row\.station, row\.kind\);/);
    assert.match(shell, /L"HANDOFF PANEL"/);
    assert.match(shell, /hit\(clear, "handoff:clear"\);/);
    assert.match(shell, /drawHandoffPanel\(handoffArea\);/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
