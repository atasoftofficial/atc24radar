// ATASOFT 9.1.0 - density-aware voice speed.
//
// A busy centre does not read at the same pace as a quiet one. At 10 or more
// active aircraft every robotic sentence is 1.5x faster and a traffic alert is
// 1.7x faster. The threshold and both factors are settings, not constants.
//
// Pure module: tools/verify-voice-density.mjs checks the threshold and the
// multiplier. desktop/src/app.cpp reads the same defaults.

export const VOICE_DENSITY_DEFAULTS = Object.freeze({
    threshold: 10,
    voiceMultiplier: 1.5,
    trafficMultiplier: 1.7,
});

const STORAGE_KEY = 'atasoft_voice_density';

function clamp(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

let settings = { ...VOICE_DENSITY_DEFAULTS };
let activeAircraft = 0;

try {
    const saved = typeof localStorage !== 'undefined'
        ? JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
        : null;
    if (saved && typeof saved === 'object') {
        settings = {
            threshold: Math.round(clamp(saved.threshold, 1, 200, settings.threshold)),
            voiceMultiplier: clamp(saved.voiceMultiplier, 1, 3, settings.voiceMultiplier),
            trafficMultiplier: clamp(saved.trafficMultiplier, 1, 3, settings.trafficMultiplier),
        };
    }
} catch (_) { /* private mode: defaults apply */ }

export function setVoiceDensityCount(count) {
    const n = Number(count);
    activeAircraft = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    return activeAircraft;
}

export function getVoiceDensityCount() {
    return activeAircraft;
}

export function setVoiceDensitySettings(patch = {}, storage) {
    settings = {
        threshold: Math.round(clamp(patch.threshold, 1, 200, settings.threshold)),
        voiceMultiplier: clamp(patch.voiceMultiplier, 1, 3, settings.voiceMultiplier),
        trafficMultiplier: clamp(patch.trafficMultiplier, 1, 3, settings.trafficMultiplier),
    };
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    try { if (store) store.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (_) { /* session only */ }
    return { ...settings };
}

export function getVoiceDensitySettings() {
    return { ...settings };
}

/** 1 when the airspace is quiet, the configured factor when it is busy. */
export function voiceRateMultiplier(trafficAlert = false) {
    if (activeAircraft < settings.threshold) return 1;
    return trafficAlert ? settings.trafficMultiplier : settings.voiceMultiplier;
}
