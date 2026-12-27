export const STORE_KEYS = {
    profiles: 'atasoft_v101_profiles',
    strips: 'atasoft_v101_strips',
    stats: 'atasoft_v101_stats',
    replay: 'atasoft_v101_replay',
    range: 'atasoft_v101_range',
    seen: 'atasoft_v101_seen',
};

export function esc(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function fmtOffset(seconds) {
    const value = Math.max(0, Math.round(seconds));
    const m = Math.floor(value / 60);
    const s = value % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function readStore(key, fallback) {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
        return fallback;
    }
}

export function writeStore(key, value) {
    try {
        window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (_) {
        return;
    }
}

export function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
    }
}
