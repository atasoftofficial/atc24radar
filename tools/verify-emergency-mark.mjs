#!/usr/bin/env node
/*
 * verify-emergency-mark.mjs - the red EM tag and its short siren.
 *
 * An aircraft in an emergency used to be visible only as a flashing red symbol
 * and a line in the alert list: the data block itself looked exactly like every
 * other target, so at a busy scope (and at a glance) there was nothing on the
 * tag to say "this one is in trouble". The block now carries a red EM tag in
 * front of the callsign, and entering an emergency plays one short synthesized
 * siren.
 *
 * The ways that can go wrong are quiet ones:
 *
 *   - the tag stays on screen after the emergency is over (a stale EM is worse
 *     than none - it is a false alarm that never clears);
 *   - the siren repeats on every poll while the emergency lasts, or fires for
 *     traffic conflicts and runway incursions, which are not emergencies of one
 *     aircraft;
 *   - the siren ignores the Voice Alerts switch;
 *   - the tag is built from live strings, so a callsign can inject markup.
 *
 * This file checks the module contract in Node and the wiring in main.js.
 *
 *   node tools/verify-emergency-mark.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const emergencySource = readFileSync(join(root, 'src', 'emergency.js'), 'utf8');
const goAroundRuleSource = readFileSync(join(root, 'src', 'goAroundRule.js'), 'utf8');

// emergency.js imports the app's data modules, so it cannot be loaded through a
// data: URL (a data URL has no base to resolve './data/...' against). It is
// loaded here the way the other tools load src/ modules: the import lines are
// replaced by the real data modules', and only the exports this file needs are
// returned. No maths is re-implemented.
function loadDataModule(path) {
    const src = readFileSync(join(root, path), 'utf8')
        .replace(/^export default\s*/m, 'const __def = ')
        .replace(/^export /gm, '');
    return new Function(`${src}\nreturn __def;`)();
}
const emergency = (function loadEmergencyModule() {
    const body = goAroundRuleSource.replace(/^export /gm, '') + '\n' + emergencySource
        .replace(/^import .*$/gm, '')
        .replace(/^export /gm, '');
    const factory = new Function('GroundOffsets', 'RunwayThresholds', 'airportInfoData', 'createApproachLines', 'assetUrl', 'createTrafficEngine', 'announceTraffic', `
        ${body}
        return { playEmergencySiren, setVoiceAlerts, isVoiceAlertsEnabled, isAircraftInEmergency, getActiveIncidents };
    `);
    return factory(
        loadDataModule('src/data/GroundOffsets.js'),
        loadDataModule('src/data/RunwayThresholds.js'),
        loadDataModule('src/data/AirportInfo.js'),
        () => ({ getApproachLine: () => null }),
        (file) => String(file),
        // This check never runs the pair engine; it only needs the module to
        // load, so a quiet stub is enough.
        () => ({ update: () => [], reset() {} }),
        () => false,
    );
})();
const mainSrc = readFileSync(join(root, 'src', 'main.js'), 'utf8').replace(/\r/g, '');
const cssSrc = readFileSync(join(root, 'public', 'style.css'), 'utf8').replace(/\r/g, '');

const failures = [];
const checks = [];
function check(name, condition, detail) {
    checks.push(name);
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failures.push(name + (detail ? ` (${detail})` : ''));
        console.log(`  FAIL ${name}${detail ? ` (${detail})` : ''}`);
    }
}

// ---------------------------------------------------------------------------
console.log('1) the siren');
// ---------------------------------------------------------------------------
{
    check('playEmergencySiren is exported', typeof emergency.playEmergencySiren === 'function');
    // No window (Node): it must decline, not throw - the same function runs in
    // the alert loop on every platform.
    let threw = null;
    let result = null;
    try {
        result = emergency.playEmergencySiren();
    } catch (error) {
        threw = error;
    }
    check('the siren does not throw without Web Audio', threw === null, threw && threw.message);
    check('the siren reports "not played" without Web Audio', result === false, String(result));

    // Voice Alerts off must silence it: it is the same switch as the clips.
    emergency.setVoiceAlerts(false);
    check('the siren is silent when Voice Alerts is off', emergency.playEmergencySiren() === false);
    emergency.setVoiceAlerts(true);

    // Short: four sweeps of 0.18 s. Nobody wants a ten-second alarm on a radar
    // that is already busy - and a long one would still be playing on the next
    // alert.
    const sweep = parseFloat((emergencySource.match(/const sweep = ([\d.]+)/) || [])[1]);
    check('the siren sweep is a fraction of a second', Number.isFinite(sweep) && sweep > 0 && sweep < 0.5, String(sweep));
    check('the whole siren is under 1.5 s', Number.isFinite(sweep) && sweep * 4 <= 1.5, `${(sweep * 4).toFixed(2)} s`);
    check('the siren is a sweep, not a single beep',
        (emergencySource.match(/linearRampToValueAtTime/g) || []).length >= 4);
    check('the siren is ramped in and out (no click)',
        (emergencySource.match(/exponentialRampToValueAtTime/g) || []).length >= 2);

    // The symbols that DO mean "this one aircraft is in trouble" - a traffic
    // conflict involves two aircraft and must not siren.
    check('single-aircraft emergencies are the ones marked',
        /EMERGENCY_SYMBOL_TYPES/.test(emergencySource) && /isAircraftInEmergency/.test(emergencySource));
}

// ---------------------------------------------------------------------------
console.log('\n2) the red EM tag');
// ---------------------------------------------------------------------------
{
    check('main.js imports the siren from the emergency module',
        /import \{[^}]*playEmergencySiren[^}]*\} from '\.\/emergency\.js\?v=\d+'/.test(mainSrc));
    check('the import was cache-busted', /emergency\.js\?v=(?:1[1-9]|[2-9]\d+)/.test(mainSrc));

    // The tag belongs to the FIRST line (the callsign), and only that line.
    const baseLines = mainSrc.match(/const baseLines = \[([\s\S]*?)\];/);
    check('the label still has its base lines', !!baseLines);
    check('the EM tag is built for the callsign line',
        !!baseLines && /id: 'tspan1', html: emergencyTag \+ labelCallsign/.test(baseLines[1]));
    check('the tag is red', /'<tspan fill="#ff5f6d"[^>]*>EM<\/tspan> '/.test(mainSrc));
    check('the tag is only added for an aircraft that is in an emergency',
        /const emergencyTag = isAircraftInEmergency\(id\)\s*\n?\s*\?/.test(mainSrc));
    check('the tag is a constant string (a callsign cannot inject markup)',
        !/emergencyTag = [^;]*info\./.test(mainSrc));

    // Stale tag: the label is rebuilt every cycle from isAircraftInEmergency(),
    // so the tag disappears on the first cycle after the emergency clears.
    check('the tag is re-derived on every label build (no stale EM)',
        /function updateLabel[\s\S]*?isAircraftInEmergency\(id\)[\s\S]*?text\.innerHTML/.test(mainSrc));
}

// ---------------------------------------------------------------------------
console.log('\n3) when it sounds');
// ---------------------------------------------------------------------------
{
    // Inside the same block that changes the symbol's emergency state: one
    // siren per transition, driven by the state change rather than by the poll.
    const transition = mainSrc.match(/if \(group\.dataset\.emergency !== String\(emergency\)\) \{([\s\S]*?)\n        \}/);
    check('the symbol state change block exists', !!transition);
    check('the siren is inside that state change', !!transition && /if \(emergency && playEmergencySiren\(\)\)/.test(transition[1]));
    check('the siren is NOT played unconditionally each cycle',
        !/\n\s*playEmergencySiren\(\);\s*\n/.test(mainSrc.replace(/if \(emergency && playEmergencySiren\(\)\)/, '')));
    check('only becoming an emergency sounds (not clearing it)',
        !!transition && /if \(emergency &&/.test(transition[1]) && !/else[^{]*playEmergencySiren/.test(transition[1]));
    check('the symbol still flashes for the same aircraft',
        transition ? /aircraft-emergency/.test(transition[1]) : false);
    check('the CSS rule for the flashing symbol is still there',
        /\.aircraft-plane-shape\.is-emergency/.test(cssSrc) && /@keyframes aircraft-emergency-flash/.test(cssSrc));
}

// ---------------------------------------------------------------------------
console.log('\n4) the callsign everywhere');
// ---------------------------------------------------------------------------
{
    // Airspace entry/exit already named the filed callsign. Every other alert
    // path must too: the feed key is an in-game handle and is not what the
    // controller reads on the strip or says on frequency.
    check('emergency descriptions use the filed callsign',
        !/Aircraft \$\{id\}/.test(emergencySource)
        && !/Aircraft \$\{g\.id\}/.test(emergencySource));
    check('API emergency names the filed callsign',
        /declared emergency via ATC24\/AWDEV transponder[\s\S]{0,80}callsignOf\(id, ac\)/.test(emergencySource)
        || /callsignOf\(id, ac\)[^`]*declared emergency/.test(emergencySource));
    check('runway incursion names both filed callsigns',
        /callsignOf\(g1\.id, g1\.ac\)[\s\S]{0,30}&[\s\S]{0,30}callsignOf\(g2\.id, g2\.ac\)/.test(emergencySource));
    check('the FDR snapshot carries the filed callsign',
        /callsign: callsignOf\(id, ac\)/.test(emergencySource));
    check('the snapshot modal shows the callsign',
        /ac1\.callsign \|\| ac1\.id/.test(emergencySource)
        && /ac2\.callsign \|\| ac2\.id/.test(emergencySource));
    check('main.js cache-busts the changed emergency module',
        /emergency\.js\?v=31/.test(mainSrc));
}

console.log('');
console.log(failures.length === 0 ? `PASS (${checks.length} checks)` : `FAIL (${failures.length} of ${checks.length})`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(failures.length === 0 ? 0 : 1);
