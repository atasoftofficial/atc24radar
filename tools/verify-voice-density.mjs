// ATASOFT 9.1.0 - A4 density voice speed.
import assert from 'node:assert/strict';
import {
    setVoiceDensityCount, voiceRateMultiplier,
    setVoiceDensitySettings, getVoiceDensitySettings, VOICE_DENSITY_DEFAULTS,
} from '../src/voiceDensity.js';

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

check('defaults are 10 aircraft, 1.5x ordinary and 1.7x traffic', () => {
    assert.deepEqual(VOICE_DENSITY_DEFAULTS, { threshold: 10, voiceMultiplier: 1.5, trafficMultiplier: 1.7 });
});

check('below threshold stays normal, at threshold speeds up', () => {
    setVoiceDensitySettings(VOICE_DENSITY_DEFAULTS);
    setVoiceDensityCount(9);
    assert.equal(voiceRateMultiplier(false), 1);
    assert.equal(voiceRateMultiplier(true), 1);
    setVoiceDensityCount(10);
    assert.equal(voiceRateMultiplier(false), 1.5);
    assert.equal(voiceRateMultiplier(true), 1.7);
});

check('threshold and multipliers are adjustable at runtime', () => {
    const saved = setVoiceDensitySettings({ threshold: 4, voiceMultiplier: 2, trafficMultiplier: 2.5 });
    assert.deepEqual(saved, { threshold: 4, voiceMultiplier: 2, trafficMultiplier: 2.5 });
    setVoiceDensityCount(3);
    assert.equal(voiceRateMultiplier(false), 1);
    setVoiceDensityCount(4);
    assert.equal(voiceRateMultiplier(false), 2);
    assert.equal(voiceRateMultiplier(true), 2.5);
    assert.deepEqual(getVoiceDensitySettings(), saved);
});

check('invalid settings are clamped, not accepted as NaN', () => {
    const saved = setVoiceDensitySettings({ threshold: 0, voiceMultiplier: 99, trafficMultiplier: 0 });
    assert.equal(saved.threshold, 1);
    assert.equal(saved.voiceMultiplier, 3);
    assert.equal(saved.trafficMultiplier, 1);
    setVoiceDensitySettings(VOICE_DENSITY_DEFAULTS);
    setVoiceDensityCount(0);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
