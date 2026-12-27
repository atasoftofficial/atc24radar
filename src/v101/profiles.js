import { clamp } from './shared.js?v=444292522';

const PROFILE_SLOTS = ['GND', 'TWR', 'CTR'];

export function controllerProfileSlot(position) {
    const value = String(position || '').toUpperCase();
    if (/GND|GROUND|DELIVERY|APRON|CLEARANCE/.test(value)) return 'GND';
    if (/TWR|TOWER/.test(value)) return 'TWR';
    return 'CTR';
}

export function parseProfileStore(text) {
    try {
        const data = JSON.parse(String(text || ''));
        if (!data || typeof data !== 'object') return {};
        const store = {};
        for (const slot of PROFILE_SLOTS) {
            const entry = data[slot];
            if (!entry || typeof entry !== 'object') continue;
            const range = Number(entry.range);
            if (!Number.isFinite(range) || range <= 0) continue;
            store[slot] = { range: clamp(Math.round(range * 10) / 10, 1, 400), savedAt: Number(entry.savedAt) || 0 };
        }
        return store;
    } catch (_) {
        return {};
    }
}

export function serializeProfileStore(store) {
    const clean = {};
    for (const slot of PROFILE_SLOTS) {
        const entry = store && store[slot];
        if (!entry || !Number.isFinite(Number(entry.range))) continue;
        clean[slot] = { range: clamp(Number(entry.range), 1, 400), savedAt: Number(entry.savedAt) || 0 };
    }
    return JSON.stringify(clean);
}

export function saveControllerProfile(store, slot, layout, now = Date.now()) {
    const key = PROFILE_SLOTS.includes(slot) ? slot : 'CTR';
    const next = { ...(store && typeof store === 'object' ? store : {}) };
    const range = clamp(Number(layout && layout.range) || 20, 1, 400);
    next[key] = { range: Math.round(range * 10) / 10, savedAt: now };
    return next;
}

export function loadControllerProfile(store, slot) {
    const entry = store && store[slot];
    if (!entry || !Number.isFinite(Number(entry.range))) return null;
    return { range: clamp(Number(entry.range), 1, 400) };
}
