// ATASOFT 9.1.0 - B6 emergency mode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    EMERGENCY_CODES, emergencyCodeFor, collectEmergencyMode, emergencyFrequencyList,
    emergencyModeKeys, pruneEmergencyModeDismissedKeys, hasNewEmergencyModeKey,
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

check('a dismissed emergency stays dismissed when another target clears', () => {
    const both = collectEmergencyMode({
        A: { callsign: 'TAWJY', squawk: '7700' },
        B: { callsign: 'N56T82', squawk: '7600' },
    });
    let dismissed = new Set(emergencyModeKeys(both));
    const bOnly = collectEmergencyMode({ B: { callsign: 'N56T82', squawk: '7600' } });
    dismissed = pruneEmergencyModeDismissedKeys(dismissed, bOnly);
    assert.equal(hasNewEmergencyModeKey(bOnly, dismissed), false);
    assert.equal(hasNewEmergencyModeKey(both, dismissed), true);
    const aAgain = collectEmergencyMode({ A: { callsign: 'TAWJY', squawk: '7700' } });
    assert.equal(hasNewEmergencyModeKey(aAgain, dismissed), true);
});

check('no emergency returns inactive state', () => {
    const state = collectEmergencyMode({ A: { callsign: 'A', squawk: '1200' } });
    assert.equal(state.active, false);
    assert.equal(state.aircraft.length, 0);
});

check('frequency strip lists CTR, TWR and GND with an em dash for missing data and no APP', () => {
    const rows = emergencyFrequencyList({ frequency: { TWR: 118.1, GND: 120.4, CTR: 124.85, APP: 119.3 } });
    assert.deepEqual(rows.map(row => row.role), ['CTR', 'TWR', 'GND']);
    assert.equal(rows[0].mhz, '124.850');
    assert.equal(rows[1].mhz, '118.100');
    assert.equal(rows[2].mhz, '120.400');
    assert.equal(rows.some(row => /APP/i.test(row.role)), false);
    assert.equal(JSON.stringify(rows).includes('119.300'), false);
});

check('Ground falls back to Tower, then Centre, and says so when the field has no GND', () => {
    const rows = emergencyFrequencyList({ frequency: { TWR: 118.1, GND: null, CTR: null } });
    assert.equal(rows.length, 3);
    assert.equal(rows[2].mhz, '118.100');
    assert.equal(rows[2].via, 'TWR');
    const noTower = emergencyFrequencyList({ frequency: { TWR: null, GND: null, CTR: 124.85 } });
    assert.equal(noTower[1].mhz, '—');
    assert.equal(noTower[2].mhz, '124.850');
    assert.equal(noTower[2].via, 'CTR');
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
    const shellFreqs = shell.slice(shell.indexOf('std::wstring freqs = L"FREQUENCIES"'), shell.indexOf('const Rect freqRect'));
    assert.doesNotMatch(shellFreqs, /APP|APPROACH|freqApp/);
    assert.match(shell, /ui\.fill\(\{0, 0, W, H\}/);
});

check('web overlay can be dismissed with ESC or CLOSE, keeps a top banner and resets on new emergency', () => {
    const emergency = readFileSync(new URL('../src/emergency.js', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(emergency, /export function updateEmergencyMode\(aircraftData\)/);
    assert.match(emergency, /data-emergency-action="close"/);
    assert.match(emergency, /data-emergency-action="show"/);
    assert.match(emergency, /emergency-mode-esc/);
    assert.match(emergency, /emergency-mode-close/);
    assert.match(emergency, /CLOSE ×/);
    assert.match(emergency, /title="Close the red screen \(Esc\)">ESC<\/button>/);
    assert.match(emergency, /title="Close the red screen">CLOSE ×<\/button>/);
    assert.match(emergency, /ESC or CLOSE \(×\) closes the red screen; the radar stays usable\. The emergency information stays in the top banner\./);
    assert.match(emergency, /title="Open the emergency panel">DETAILS<\/button>/);
    assert.doesNotMatch(emergency, /KAPAT|DETAY|Kırmızı ekran|kırmızı ekran|Acil durum/);
    assert.match(emergency, /emergency-mode-banner/);
    assert.match(emergency, /addEventListener\('keydown', handleEmergencyModeKeydown, true\)/);
    assert.match(emergency, /event\.key !== 'Escape'/);
    assert.match(emergency, /overlay\.hidden = emergencyModeDismissed/);
    assert.match(emergency, /banner\.hidden = !emergencyModeDismissed/);
    assert.match(emergency, /document\.body\.classList\.toggle\('emergency-mode-active', !emergencyModeDismissed\)/);
    assert.match(emergency, /emergencyModeDismissedKeys = new Set\(emergencyModeKeys\(emergencyModeState\)\)/);
    assert.match(emergency, /pruneEmergencyModeDismissedKeys\(emergencyModeDismissedKeys, state\)/);
    assert.match(emergency, /hasNewEmergencyModeKey\(state, emergencyModeDismissedKeys\)/);
    assert.doesNotMatch(emergency, /emergencyModeDismissedSignature|emergencyModeIdentity/);
    assert.match(css, /\.emergency-mode-overlay\[hidden\]/);
    assert.match(css, /\.emergency-mode-panel\s*\{[^}]*pointer-events:\s*auto/s);
    assert.match(css, /\.emergency-mode-banner\s*\{/);
    assert.match(css, /\.emergency-mode-banner\[hidden\]\s*\{\s*display:\s*none !important/);
    assert.match(css, /\.emergency-mode-esc\s*\{/);
    assert.match(css, /\.emergency-mode-close\s*\{/);
});

check('C++ desktop overlay can be dismissed with ESC or CLOSE, keeps a top banner and resets on new emergency', () => {
    const header = readFileSync(new URL('../desktop/src/app.h', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../desktop/src/app.cpp', import.meta.url), 'utf8');
    const shell = readFileSync(new URL('../desktop/src/shell.cpp', import.meta.url), 'utf8');
    assert.match(header, /bool emergencyModeDismissed = false;/);
    assert.match(header, /std::set<std::string> emergencyModeDismissedKeys;/);
    assert.match(header, /void dismissEmergencyMode\(\);/);
    assert.match(app, /id == "emergency:close"/);
    assert.match(app, /id == "emergency:show"/);
    assert.match(app, /void App::dismissEmergencyMode\(\)/);
    assert.match(app, /emergencyModeDismissedKeys\.insert/);
    assert.match(app, /emergencyModeDismissedKeys\.erase/);
    assert.match(app, /emergencyModeDismissedKeys\.count/);
    assert.match(app, /hasNewEmergency/);
    assert.match(app, /key == VK_ESCAPE && !emergencyModeItems\.empty\(\) && !emergencyModeDismissed/);
    assert.doesNotMatch(app, /emergencyModeKey/);
    assert.match(shell, /if \(emergencyModeDismissed\)/);
    assert.match(shell, /L"ESC"/);
    assert.match(shell, /L"CLOSE ×"/);
    assert.match(shell, /L"DETAILS"/);
    const drawStart = shell.indexOf('void App::drawEmergencyMode()');
    const drawEnd = shell.indexOf('\nvoid App::', drawStart + 10);
    const emergencyDraw = shell.slice(drawStart, drawEnd > drawStart ? drawEnd : undefined);
    assert.ok(emergencyDraw.includes('L"EMERGENCY MODE"'));
    assert.doesNotMatch(shell, /KAPAT|DETAY/);
    assert.doesNotMatch(emergencyDraw, /Acil|Kırmızı|kırmızı/);
    assert.match(shell, /hit\(escBtn, "emergency:close"\)/);
    assert.match(shell, /hit\(closeBtn, "emergency:close"\)/);
    assert.match(shell, /hit\(banner, "emergency:show"\)/);
    assert.match(shell, /EMERGENCY MODE  ·  /);
    assert.match(shell, /!emergencyModeItems\.empty\(\) && !emergencyModeDismissed/);
    assert.match(shell, /!atisReportAirport\.empty\(\) \|\| emergencyOverlay/);
});

check('emergency checklists never name an Approach position', () => {
    const steps = Object.values(EMERGENCY_CODES).flatMap((entry) => entry.steps).join('\n');
    assert.doesNotMatch(steps, /\bapproach\b/i);
    const header = readFileSync(new URL('../desktop/src/emergency_mode.h', import.meta.url), 'utf8');
    assert.doesNotMatch(header, /\bapproach\b/i);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
