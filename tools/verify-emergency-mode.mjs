// ATASOFT 9.1.0 - B6 emergency mode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    EMERGENCY_CODES, emergencyCodeFor, collectEmergencyMode, emergencyFrequencyList,
} from '../src/emergencyMode.js';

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

check('7700, 7600 and 7500 are recognised with their own label and steps', () => {
    for (const code of ['7700', '7600', '7500']) {
        assert.ok(EMERGENCY_CODES[code]);
        assert.ok(EMERGENCY_CODES[code].steps.length >= 4);
        assert.equal(emergencyCodeFor({ squawk: code }), code);
    }
    assert.equal(EMERGENCY_CODES['7700'].label, 'General Emergency');
    assert.equal(EMERGENCY_CODES['7600'].label, 'Radio Failure');
    assert.equal(EMERGENCY_CODES['7500'].label, 'Unlawful Interference');
});

check('a feed emergency flag defaults to 7700; normal squawks do nothing', () => {
    assert.equal(emergencyCodeFor({ emergency: true }), '7700');
    assert.equal(emergencyCodeFor({ isEmergencyOccuring: true }), '7700');
    assert.equal(emergencyCodeFor({ squawk: '4521' }), '');
    assert.equal(emergencyCodeFor({ squawk: '2000' }), '');
    assert.equal(emergencyCodeFor({}), '');
});

check('collectEmergencyMode lists each emergency target with steps', () => {
    const state = collectEmergencyMode({
        A: { callsign: 'TAWJY', squawk: '7700' },
        B: { callsign: 'N56T82', squawk: '7600' },
        C: { callsign: 'DAL64', squawk: '1200' },
    });
    assert.equal(state.active, true);
    assert.equal(state.aircraft.length, 2);
    assert.deepEqual(state.codes.sort(), ['7600', '7700']);
    assert.match(state.aircraft[0].steps[0], /squawk|contact|crew/i);
});

check('no emergency returns inactive state', () => {
    const state = collectEmergencyMode({ A: { callsign: 'A', squawk: '1200' } });
    assert.equal(state.active, false);
    assert.equal(state.aircraft.length, 0);
});

check('frequency list shows available station frequencies in role order', () => {
    const rows = emergencyFrequencyList({ frequency: { TWR: 118.1, GND: 120.4, APP: null, CTR: 124.85 } }, 'IRFD');
    assert.deepEqual(rows.map(row => row.role), ['GND', 'TWR', 'CTR']);
    assert.equal(rows[1].mhz, '118.100');
});

check('web emergency.js renders a full-screen overlay and removes it when clear', () => {
    const emergency = readFileSync(new URL('../src/emergency.js', import.meta.url), 'utf8');
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(emergency, /emergency-mode-overlay/);
    assert.match(emergency, /emergency-mode-active/);
    assert.match(emergency, /updateEmergencyMode\(aircraftData\)/);
    assert.match(main, /boardSquawk/);
    assert.match(css, /\.emergency-mode-overlay\s*\{/);
    assert.match(css, /position:\s*fixed/);
    assert.match(css, /emergency-mode-pulse/);
});

check('C++ desktop has the same 7700/7600/7500 mode, steps and frequencies', () => {
    const header = readFileSync(new URL('../desktop/src/emergency_mode.h', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../desktop/src/app.cpp', import.meta.url), 'utf8');
    const shell = readFileSync(new URL('../desktop/src/shell.cpp', import.meta.url), 'utf8');
    for (const code of ['7700', '7600', '7500']) assert.match(header, new RegExp(`"${code}"`));
    assert.match(header, /General Emergency/);
    assert.match(header, /Radio Failure/);
    assert.match(header, /Unlawful Interference/);
    assert.match(header, /Confirm squawk 7700 and the callsign on the scope\./);
    assert.match(header, /Do not alarm the crew; acknowledge discreetly\./);
    assert.match(app, /atc::emergencyCodeFor\(ac\.emergency, squawk\)/);
    assert.match(app, /emergencyModeItems\.push_back/);
    assert.match(shell, /void App::drawEmergencyMode\(\)/);
    assert.match(shell, /drawEmergencyMode\(\);/);
    assert.match(shell, /EMERGENCY MODE/);
    assert.match(shell, /FREQUENCIES/);
    assert.match(shell, /findAirport\(airport\)/);
    assert.match(shell, /ui\.fill\(\{0, 0, W, H\}/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
