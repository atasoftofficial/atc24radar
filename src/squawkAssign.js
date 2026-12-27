// =====================================================================
// ATASOFT v10.0.0 - automatic discrete squawk assignment
// ---------------------------------------------------------------------
// Every aircraft on the scope gets a squawk without waiting for a click:
//   * unique on the board at all times;
//   * never starts with 7 (so 7500/7600/7700 can only come from the feed
//     or from a controller), and never starts with 1;
//   * an existing feed or flight-board squawk is kept as it is;
//   * an automatic squawk is stable for as long as the aircraft stays in
//     the feed, and is released as soon as it leaves.
//
// Pure module (no DOM), tested by tools/verify-v10.mjs.
// =====================================================================

import { generateSquawk } from './squawk.js?v=444292522';

const EMERGENCY_CODES = new Set(['7500', '7600', '7700']);

/** Normalises a squawk to four digits, or '' when it is not a real code. */
export function normaliseSquawk(value) {
    const digits = String(value == null ? '' : value).replace(/\D/g, '');
    return digits.length === 4 ? digits : '';
}

/** A valid code for automatic assignment: four digits, first digit not 7 or 1. */
export function isAutoSquawk(value) {
    const code = normaliseSquawk(value);
    return /^[0-7]{4}$/.test(code) && !/^[17]/.test(code) && !EMERGENCY_CODES.has(code);
}

const AUTO_FIRST_DIGITS = ['0', '2', '3', '4', '5', '6'];
const AUTO_ALL_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7'];

function takenCodes(used) {
    const taken = new Set();
    if (!used) return taken;
    const add = (value) => {
        const digits = String(value == null ? '' : value).replace(/\D/g, '');
        if (digits) taken.add(digits);
    };
    if (typeof used.forEach === 'function') used.forEach(add);
    else if (typeof used[Symbol.iterator] === 'function') for (const value of used) add(value);
    return taken;
}

/**
 * Deterministic automatic squawk for an aircraft key: FNV-1a over the
 * upper-cased key seeds an LCG whose draws pick the digits. Mirrored exactly
 * in desktop/src/traffic.cpp (autoSquawkForKey / assignAutoSquawks) so the
 * website and the Windows app show the same squawk for the same aircraft.
 */
export function autoSquawkForKey(key, used) {
    const text = String(key == null ? '' : key).trim().toUpperCase();
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    const taken = takenCodes(used);
    let state = hash || 1;
    for (let attempt = 0; attempt < 128; attempt++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        let code = AUTO_FIRST_DIGITS[Math.floor(state / 0x100000000 * AUTO_FIRST_DIGITS.length)];
        for (let d = 0; d < 3; d++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            code += AUTO_ALL_DIGITS[Math.floor(state / 0x100000000 * AUTO_ALL_DIGITS.length)];
        }
        if (!taken.has(code) && isAutoSquawk(code)) return code;
    }
    for (const first of AUTO_FIRST_DIGITS) {
        for (let n = 0; n < 512; n++) {
            const code = first + n.toString(8).padStart(3, '0');
            if (!taken.has(code)) return code;
        }
    }
    return '';
}

/**
 * Creates a stateful assigner. `random` is injectable for deterministic tests.
 *
 * assign(aircraftMap) mutates each aircraft entry by adding `squawk` where it
 * is missing, and returns the Map of automatic assignments (id -> code).
 */
export function createAutoSquawkAssigner(random = Math.random) {
    const assigned = new Map(); // aircraft id -> auto code

    function assign(aircraftMap) {
        const entries = aircraftMap && typeof aircraftMap === 'object'
            ? Object.entries(aircraftMap).filter(([, ac]) => ac && typeof ac === 'object')
            : [];
        const liveIds = new Set(entries.map(([id]) => id));

        // Release codes of aircraft that have left the feed.
        for (const id of Array.from(assigned.keys())) {
            if (!liveIds.has(id)) assigned.delete(id);
        }

        // Pass 1: every squawk the feed, the board or a controller supplied,
        // for the whole snapshot first. A kept automatic code must never
        // block a code another aircraft is already bringing in this cycle.
        const used = new Set();
        const external = new Map();
        for (const [id, ac] of entries) {
            const existing = normaliseSquawk(ac.squawk);
            if (!existing) continue;
            // Our own code carried over from the previous pass is not feed data.
            if (assigned.get(id) === existing) continue;
            external.set(id, existing);
            used.add(existing);
        }
        // A controller or the feed has taken over an aircraft: it is no longer
        // an automatic assignment.
        for (const [id, code] of Array.from(assigned.entries())) {
            const now = external.get(id);
            if (now && now !== code) assigned.delete(id);
        }

        // Pass 2: keep a previous automatic code when it is still free, take
        // the external code where there is one, and queue the rest.
        const pending = [];
        for (const [id, ac] of entries) {
            if (external.has(id)) {
                ac.squawk = external.get(id);
                continue;
            }
            const previous = assigned.get(id);
            if (previous && isAutoSquawk(previous) && !used.has(previous)) {
                used.add(previous);
                ac.squawk = previous;
                continue;
            }
            if (previous) assigned.delete(id);
            pending.push(id);
        }

        // Pass 3: fresh unique codes for the rest, in a stable order. The
        // deterministic key hash keeps a code identical on web and Windows;
        // generateSquawk is only the last-resort fallback.
        pending.sort();
        for (const id of pending) {
            const fresh = autoSquawkForKey(id, used) || generateSquawk(used, random);
            if (!fresh) continue;
            used.add(fresh);
            assigned.set(id, fresh);
            const target = aircraftMap[id];
            if (target && typeof target === 'object') target.squawk = fresh;
        }
        return new Map(assigned);
    }

    return {
        assign,
        squawkFor: (id) => assigned.get(id) || '',
        has: (id) => assigned.has(id),
        clear: () => assigned.clear(),
        size: () => assigned.size,
    };
}
