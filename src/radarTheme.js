// =====================================================================
// ATASOFT ATC24 Radar - radar display themes
// ---------------------------------------------------------------------
// One primary "Radar Mode" (Transparent - radar black - by default, Full
// dark, Cyan black, Gold, Gold transparent) and five independent surface overrides in
// Settings -> Graphics -> Advanced.
//
// The controller asked for the whole scope to follow one theme, but also to
// be able to mix surfaces ("right panel transparent, ARR/DEP black, map
// cyan"). Both are the same model: a surface key always has a value; choosing
// a primary mode writes that value to every surface, while Advanced changes
// one key. The values live on <body> as data attributes, so every visual
// decision is made in CSS and nothing here touches invented styles.
//
// This module is pure DOM + storage (no aircraft data), which also keeps it
// easy to test in Node with a tiny document stub.
// =====================================================================

export const DEFAULT_RADAR_MODE = 'transparent';
export const RADAR_MODES = ['gold-transparent', 'gold', 'full', 'transparent', 'cyan', 'light'];
export const RADAR_MODE_LABELS = {
    'gold-transparent': 'Gold transparent',
    gold: 'Gold',
    full: 'Full dark',
    transparent: 'Transparent - radar black (Suggested)',
    cyan: 'Cyan black',
    light: 'Light - chart',
};

// Surface key -> the body data attribute the stylesheet reads.
export const THEME_SURFACES = ['map', 'panel', 'chat', 'boards', 'toasts'];
export const SURFACE_ATTR = {
    map: 'data-surface-map',
    panel: 'data-surface-panel',
    chat: 'data-surface-chat',
    boards: 'data-surface-boards',
    toasts: 'data-surface-toasts',
};

const MODE_KEY = 'atasoft_radar_mode';
const SURFACE_KEY = (surface) => `atasoft_surface_${surface}`;

function storageOr(storage) {
    if (storage) return storage;
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (_) {
        return null;
    }
}

function normaliseMode(value) {
    return RADAR_MODES.includes(value) ? value : DEFAULT_RADAR_MODE;
}

/** Current theme model: { mode, surfaces: { map, panel, chat, boards, toasts } }. */
export function loadRadarTheme(storage) {
    const store = storageOr(storage);
    let mode = DEFAULT_RADAR_MODE;
    try {
        mode = normaliseMode(store && store.getItem(MODE_KEY));
    } catch (_) {}
    const surfaces = {};
    for (const surface of THEME_SURFACES) {
        let value = mode;
        try {
            const saved = store && store.getItem(SURFACE_KEY(surface));
            if (RADAR_MODES.includes(saved)) value = saved;
        } catch (_) {}
        surfaces[surface] = value;
    }
    return { mode, surfaces };
}

export function saveRadarTheme(theme, storage) {
    const store = storageOr(storage);
    if (!store) return;
    try {
        store.setItem(MODE_KEY, normaliseMode(theme.mode));
        for (const surface of THEME_SURFACES) {
            store.setItem(SURFACE_KEY(surface), normaliseMode(theme.surfaces[surface]));
        }
    } catch (_) { /* private mode / quota: the current page still applies */ }
}

/** Paint a theme on <body>. Safe to call before the settings panel exists. */
export function applyRadarTheme(theme, doc) {
    const documentRef = doc || (typeof document !== 'undefined' ? document : null);
    if (!documentRef || !documentRef.body) return;
    const body = documentRef.body;
    body.setAttribute('data-radar-mode', normaliseMode(theme.mode));
    for (const surface of THEME_SURFACES) {
        body.setAttribute(SURFACE_ATTR[surface], normaliseMode(theme.surfaces[surface]));
    }
}

/**
 * Wires the Settings controls. Returns the active theme so callers can reset
 * to suggested values without re-reading storage.
 */
export function initRadarTheme(options = {}) {
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    const storage = storageOr(options.storage);
    if (!doc) return loadRadarTheme(storage);

    const theme = loadRadarTheme(storage);
    applyRadarTheme(theme, doc);

    const modeSelect = doc.getElementById('radar-mode-select');
    const surfaceSelects = {};
    for (const surface of THEME_SURFACES) {
        surfaceSelects[surface] = doc.getElementById(`theme-${surface}`);
    }

    const syncControls = () => {
        if (modeSelect) modeSelect.value = theme.mode;
        for (const surface of THEME_SURFACES) {
            if (surfaceSelects[surface]) surfaceSelects[surface].value = theme.surfaces[surface];
        }
    };
    syncControls();

    const commit = (persist = true) => {
        applyRadarTheme(theme, doc);
        syncControls();
        if (persist) saveRadarTheme(theme, storage);
        try {
            doc.dispatchEvent(new CustomEvent('atasoft-theme-change', { detail: { ...theme, surfaces: { ...theme.surfaces } } }));
        } catch (_) {}
    };

    if (modeSelect) {
        modeSelect.addEventListener('change', () => {
            theme.mode = normaliseMode(modeSelect.value);
            // A primary mode is a complete look: it writes every surface. An
            // Advanced override is opt-in and survives until the next primary
            // change, exactly as the panel describes.
            for (const surface of THEME_SURFACES) theme.surfaces[surface] = theme.mode;
            commit();
        });
    }

    for (const surface of THEME_SURFACES) {
        const select = surfaceSelects[surface];
        if (!select) continue;
        select.addEventListener('change', () => {
            theme.surfaces[surface] = normaliseMode(select.value);
            commit();
        });
    }

    const advancedButton = doc.getElementById('advanced-theme-toggle');
    const advancedPanel = doc.getElementById('advanced-theme-panel');
    if (advancedButton && advancedPanel) {
        advancedButton.setAttribute('aria-expanded', String(!advancedPanel.hidden));
        advancedButton.addEventListener('click', () => {
            advancedPanel.hidden = !advancedPanel.hidden;
            advancedButton.setAttribute('aria-expanded', String(!advancedPanel.hidden));
        });
    }

    const reset = doc.getElementById('theme-reset');
    if (reset) {
        reset.addEventListener('click', () => {
            for (const surface of THEME_SURFACES) theme.surfaces[surface] = theme.mode;
            commit();
        });
    }

    return theme;
}

/** Used by Settings -> Suggested: put every surface back on one mode. */
export function setRadarMode(mode, doc) {
    const theme = { mode: normaliseMode(mode), surfaces: {} };
    for (const surface of THEME_SURFACES) theme.surfaces[surface] = theme.mode;
    applyRadarTheme(theme, doc || (typeof document !== 'undefined' ? document : null));
    saveRadarTheme(theme);
    return theme;
}
