import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - E21 team mode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    assignTeamRoles, buildTeamTasks, splitTeamWork, handoffTeamTask,
    createTeamSession, teamRoomCode,
} from '../src/teamMode.js';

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

check('two joined controllers get different roles: first TOWER, second GROUND', () => {
    const roles = assignTeamRoles([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
    assert.equal(roles[0].role, 'TOWER');
    assert.equal(roles[1].role, 'GROUND');
    const three = assignTeamRoles([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    assert.equal(three[2].role, 'OBSERVER');
    assert.equal(teamRoomCode('irfd'), 'TEAM-IRFD');
});

check('airborne traffic goes to TOWER, ground traffic goes to GROUND', () => {
    const tasks = buildTeamTasks({
        a: { callsign: 'THY1', isOnGround: false, altitude: 4000 },
        b: { callsign: 'THY2', isOnGround: false, altitude: 2000 },
        c: { callsign: 'PGS3', isOnGround: true },
    }, 'IRFD');
    assert.equal(tasks.length, 3);
    assert.equal(tasks.find(t => t.callsign === 'THY1').role, 'TOWER');
    assert.equal(tasks.find(t => t.callsign === 'THY2').action, 'clear_land');
    assert.equal(tasks.find(t => t.callsign === 'PGS3').role, 'GROUND');
    assert.match(tasks.find(t => t.callsign === 'PGS3').text, /^GND: taxi PGS3/);
});

check('splitTeamWork assigns each task to the controller working that role', () => {
    const members = [{ id: 'a', name: 'Ayse' }, { id: 'b', name: 'Bora' }];
    const tasks = buildTeamTasks({ x: { callsign: 'X1', isOnGround: true }, y: { callsign: 'Y1', isOnGround: false, altitude: 5000 } }, 'IRFD');
    const assigned = splitTeamWork(members, tasks);
    assert.equal(assigned.find(t => t.callsign === 'X1').ownerName, 'Bora');
    assert.equal(assigned.find(t => t.callsign === 'Y1').ownerName, 'Ayse');
});

check('handoff moves a task between TOWER and GROUND with a new instruction', () => {
    const tower = { id: 'TWR-Y1', callsign: 'Y1', role: 'TOWER', text: 'TWR: Y1' };
    const toGround = handoffTeamTask(tower);
    assert.equal(toGround.role, 'GROUND');
    assert.equal(toGround.handedOffFrom, 'TOWER');
    assert.match(toGround.text, /^GND: taxi Y1/);
    const back = handoffTeamTask(toGround);
    assert.equal(back.role, 'TOWER');
    assert.match(back.text, /^TWR: Y1/);
});

check('two ATC sessions share one room, roles and task split', () => {
    const store = new Map();
    const storage = {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, value),
    };
    const a = createTeamSession({ station: 'IRFD', storage });
    const b = createTeamSession({ station: 'IRFD', storage });
    const snapA0 = a.join({ id: 'a', name: 'Ayse' });
    assert.equal(snapA0.role, 'TOWER');
    const snapB = b.join({ id: 'b', name: 'Bora' });
    assert.equal(snapB.role, 'GROUND');
    const snapA = a.snapshot();
    assert.equal(snapA.members.length, 2);
    assert.deepEqual(snapA.members.map(m => m.role), ['TOWER', 'GROUND']);
    a.updateAircraft({ x: { callsign: 'X1', isOnGround: true }, y: { callsign: 'Y1', isOnGround: false, altitude: 5000 } }, 'IRFD');
    b.updateAircraft({ x: { callsign: 'X1', isOnGround: true }, y: { callsign: 'Y1', isOnGround: false, altitude: 5000 } }, 'IRFD');
    assert.deepEqual(a.snapshot().tasks.map(t => t.callsign), ['Y1']);
    assert.deepEqual(b.snapshot().tasks.map(t => t.callsign), ['X1']);
    const moved = a.handoff('TWR-Y1');
    assert.equal(moved.role, 'GROUND');
    const all = a.snapshot().allTasks;
    const y1 = all.find(t => t.callsign === 'Y1');
    assert.equal(y1.role, 'GROUND');
    assert.equal(y1.ownerName, 'Bora');
    b.leave();
    assert.equal(a.snapshot().members.length, 1);
    assert.equal(a.snapshot().role, 'TOWER');
});

check('team mode panel, role buttons and main wiring exist', () => {
    const mod = src('../src/teamMode.js');
    const main = radarSourceText();
    const css = src('../public/style.css');
    assert.match(mod, /button\.textContent = 'TEAM MODE'/);
    assert.match(mod, /TEAM MODE - TOWER \/ GROUND/);
    assert.match(mod, /data-handoff=/);
    assert.match(mod, /ROLE: \$\{role\}/);
    assert.match(main, /initTeamModeModule\(\{ getStation/);
    assert.match(main, /updateTeamTraffic\(enrichedAircraftMap/);
    assert.match(css, /\.team-mode-overlay\.show \{ display: flex; \}/);
    assert.match(css, /\.team-role-tower/);
    assert.match(css, /\.team-role-ground/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
