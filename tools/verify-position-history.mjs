import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - D17 ATC position history + rating.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    scorePositionSession, createPositionHistory, initPositionHistoryModule,
    finishPositionSession, POSITION_HISTORY_KEY,
} from '../src/positionHistory.js';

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
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const busy = {
    station: 'irfd', controller: 'Doruk', startedAt: 0, endedAt: 7200 * 1000,
    trafficCount: 30, landings: 12, departures: 14,
    events: [{ type: 'LANDING' }, { type: 'DEPARTURE' }],
};

check('rating rewards traffic, operations and duration; grade tops at A+', () => {
    const r = scorePositionSession(busy);
    assert.equal(r.score, 95);
    assert.equal(r.grade, 'A+');
    assert.equal(r.safetyEvents, 0);
    assert.match(r.summary, /^IRFD: 30 aircraft, 12 landings, 14 departures, 0 event\(s\) in 2h 00m 00s - score 95 \(A\+\)\.$/);
});

check('safety events reduce the rating and quiet empty sessions grade low', () => {
    const risky = scorePositionSession({
        ...busy,
        events: [{ type: 'EMERGENCY' }, { type: 'RUNWAY' }, { type: 'FLOW' }, { type: 'INCIDENT' }, { type: 'OTHER' }],
    });
    assert.equal(risky.safetyEvents, 5);
    assert.ok(risky.score < 100);
    assert.ok(risky.breakdown.safety === 0);
    const empty = scorePositionSession({ station: 'LTBA', startedAt: 0, endedAt: 60000, trafficCount: 0, landings: 0, departures: 0, events: [] });
    assert.ok(empty.score < 60);
    assert.equal(empty.grade, 'D');
    assert.match(empty.summary, /score 40 \(D\)/);
});

check('history records, sorts newest first and persists through storage', () => {
    const store = new Map();
    const storage = {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, value),
    };
    const history = createPositionHistory({ storage });
    const first = history.record({ ...busy, endedAt: 100000, startedAt: 1000 });
    const second = history.record({ ...busy, station: 'ltba', startedAt: 500000, endedAt: 900000 });
    assert.equal(first.id, '100000-IRFD');
    assert.equal(first.grade, 'A');
    assert.equal(second.station, 'LTBA');
    assert.equal(second.durationText, '0h 06m 40s');
    const list = history.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].station, 'LTBA');
    assert.equal(list[1].station, 'IRFD');
    assert.ok(store.get(POSITION_HISTORY_KEY).includes('LTBA'));
    // Same end time/station replaces instead of duplicating.
    history.record({ ...busy, station: 'ltba', startedAt: 500000, endedAt: 900000, trafficCount: 99 });
    assert.equal(history.list().length, 2);
    assert.equal(history.list()[0].trafficCount, 99);
    // A second adapter reading the same storage sees the saved history.
    assert.equal(createPositionHistory({ storage }).list().length, 2);
});

check('position history UI, summary and session-end hooks are wired', () => {
    const mod = src('../src/positionHistory.js');
    const main = radarSourceText();
    assert.match(mod, /button\.textContent = 'POSITION HISTORY'/);
    assert.match(mod, /END SESSION &amp; SAVE/);
    assert.match(mod, /CURRENT SESSION/);
    assert.match(mod, /window\.addEventListener\('pagehide', finish\)/);
    assert.match(mod, /window\.addEventListener\('beforeunload', finish\)/);
    assert.match(mod, /ATASOFT_POSITION|atasoft_position_history_v1/);
    assert.match(main, /initPositionHistoryModule\(/);
    assert.match(main, /getSession: \(\) => \(\{ \.\.\.shiftReportData\(\), endedAt: Date\.now\(\) \}\)/);
    assert.equal(typeof initPositionHistoryModule, 'function');
    assert.equal(typeof finishPositionSession, 'function');
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
