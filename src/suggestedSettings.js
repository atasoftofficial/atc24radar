// =====================================================================
// ATASOFT ATC24 Radar - one-time Suggested migration
// ---------------------------------------------------------------------
// The Suggested preset is applied once after 8.7.3.1. The versioned key makes
// that a migration, not a reset on every load: after the first pass, manual
// settings stay in control. This module is pure storage logic and is covered
// by tools/verify-suggested-auto.mjs.
// =====================================================================
// 9.1.0: the automatic preset now also turns Traffic Advisory on and sets
// every notification volume to 20%, so the marker has to move with it.
export const SUGGESTED_AUTO_VERSION = '9.1.2.1';
export const SUGGESTED_AUTO_KEY = 'atasoft_suggested_auto_version';

export function needsSuggestedAuto(storage) {
    if (!storage) return true;
    try {
        return storage.getItem(SUGGESTED_AUTO_KEY) !== SUGGESTED_AUTO_VERSION;
    } catch (_) {
        return true;
    }
}

export function markSuggestedAuto(storage) {
    if (!storage) return false;
    try {
        storage.setItem(SUGGESTED_AUTO_KEY, SUGGESTED_AUTO_VERSION);
        return true;
    } catch (_) {
        return false;
    }
}
