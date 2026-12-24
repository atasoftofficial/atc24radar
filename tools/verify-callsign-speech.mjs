import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.0 - A1/A2 callsign speech regression test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    spokenCallsign, isCallsignLike, isHeavyType,
} from '../src/callsignSpeech.js';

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

check('TAWJY: five NATO letters', () => {
    assert.equal(spokenCallsign('TAWJY'), 'Tango Alfa Whiskey Juliett Yankee');
});
check('N56T82: letters and digits one by one', () => {
    assert.equal(spokenCallsign('N56T82'), 'November Five Six Tango Eight Two');
});
check('delta-64h without weight data: Hotel', () => {
    assert.equal(spokenCallsign('delta-64h'), 'Delta sixty four Hotel');
});
check('delta-64h heavy airframe: Heavy', () => {
    assert.equal(spokenCallsign('delta-64h', { heavy: true }), 'Delta sixty four Heavy');
});
check('airline callsign keeps the airline table and digit-by-digit flight number', () => {
    assert.equal(spokenCallsign('DAL1234'), 'Delta one two three four');
});
check('heavy airline callsign appends Heavy', () => {
    assert.equal(spokenCallsign('DAL1234', { heavy: true }), 'Delta one two three four Heavy');
});
check('heavy type table knows widebodies and rejects narrowbodies/unknown', () => {
    assert.equal(isHeavyType('B77W'), true);
    assert.equal(isHeavyType('A388'), true);
    assert.equal(isHeavyType('A320'), false);
    assert.equal(isHeavyType(''), false);
});
check('isCallsignLike accepts callsigns and rejects ordinary words', () => {
    assert.equal(isCallsignLike('TAWJY'), true);
    assert.equal(isCallsignLike('N56T82'), true);
    assert.equal(isCallsignLike('delta-64h'), true);
    assert.equal(isCallsignLike('TRAFFIC'), false);
    assert.equal(isCallsignLike('CONFLICT'), false);
});
check('web voice.js calls the deterministic callsign reader', () => {
    const voice = readFileSync(new URL('../src/voice.js', import.meta.url), 'utf8');
    assert.match(voice, /isCallsignLike\(raw\)\) return spokenCallsign\(raw\)/);
});
check('C++ spoken_text.h ports the same callsign rules', () => {
    const header = readFileSync(new URL('../desktop/src/spoken_text.h', import.meta.url), 'utf8');
    assert.match(header, /spokenCallsignText/);
    assert.match(header, /isCallsignLike/);
    assert.match(header, /isHeavyType/);
    assert.match(header, /"Juliett"/);
    assert.match(header, /"Whiskey"/);
});
check('C++ app uses heavy type and the 250 kt watcher', () => {
    const app = cppSource('app') + '\n' + readFileSync(new URL('../desktop/src/app_internal.h', import.meta.url), 'utf8');
    assert.match(app, /isHeavyType\(ac\.type\)/);
    assert.match(app, /passed 250 kts below 3000 ft/);
    assert.match(app, /nowTick - it->second >= 20000ULL/);
    assert.match(app, /kVoiceQueueLimit = 7/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
