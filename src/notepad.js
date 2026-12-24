// ATASOFT v10.0.0 - notepad overlay module.
//
// Replaces the one click handler that only toggled a textarea. The note now
// saves on this device (per selected airport), survives a reload, and has
// COPY, DOWNLOAD .TXT and CLEAR actions plus a live character/line count.
// No network calls: a controller note never leaves the browser.
export const NOTEPAD_KEY = 'atc24.notepad.v10';

export function notepadStats(text) {
    const value = String(text ?? '');
    const lines = value === '' ? 0 : value.split(/\r\n|\r|\n/).length;
    const words = value.trim() === '' ? 0 : value.trim().split(/\s+/).length;
    return { chars: value.length, lines, words };
}

export function notepadFilename(now = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return 'atc24-notepad-' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
        '-' + pad(now.getHours()) + pad(now.getMinutes()) + '.txt';
}

function nextZIndex(doc) {
    let highest = 100;
    const nodes = doc.querySelectorAll ? doc.querySelectorAll('*') : [];
    for (const node of nodes) {
        const value = Number.parseInt(node.style?.zIndex || '0', 10);
        if (Number.isFinite(value) && value > highest) highest = value;
    }
    return highest + 1;
}

export function initNotepad(doc = globalThis.document, storage = globalThis.localStorage, env = globalThis) {
    const overlay = doc.getElementById('notepad-overlay');
    const icon = doc.getElementById('notepad-icon');
    const input = doc.getElementById('notepad-input');
    if (!overlay || !icon || !input) return null;

    const countEl = doc.getElementById('notepad-count');
    const statusEl = doc.getElementById('notepad-status');
    const stationSelect = doc.getElementById('airport-dropdown');
    const station = String(stationSelect?.value || 'GLOBAL').toUpperCase();
    const key = NOTEPAD_KEY + ':' + station;
    let saveTimer = null;

    const status = (message) => {
        if (!statusEl) return;
        statusEl.textContent = message;
    };
    const updateCount = () => {
        if (!countEl) return;
        const stats = notepadStats(input.value);
        countEl.textContent = stats.chars + ' chars · ' + stats.lines + ' lines';
    };
    const readDraft = () => {
        try { return storage.getItem(key) || ''; } catch (_) { return ''; }
    };
    const save = (message) => {
        try { storage.setItem(key, input.value); } catch (_) {
            status('Could not save draft: storage is full');
            return false;
        }
        if (message) status(message);
        return true;
    };
    const flush = () => {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        return save();
    };

    const open = (force) => {
        const show = typeof force === 'boolean' ? force : !overlay.classList.contains('show');
        overlay.classList.toggle('show', show);
        if (!show) { if (flush()) status('Saved on this device'); return; }
        overlay.style.zIndex = String(nextZIndex(doc));
        const draft = readDraft();
        if (draft && input.value !== draft) {
            input.value = draft;
            status('Draft restored');
        }
        updateCount();
        try { input.focus?.({ preventScroll: true }); input.setSelectionRange?.(input.value.length, input.value.length); } catch (_) { /* ignore */ }
    };

    icon.addEventListener('click', (event) => {
        event?.preventDefault?.();
        open();
    });

    const closeButton = overlay.querySelector('.close-svg');
    if (closeButton) {
        closeButton.addEventListener('click', () => {
            if (flush()) status('Saved on this device');
        });
    }

    input.addEventListener('input', () => {
        updateCount();
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { saveTimer = null; save('Draft saved'); }, 350);
    });

    input.addEventListener('keydown', (event) => {
        const keyName = String(event.key || '').toLowerCase();
        if ((event.ctrlKey || event.metaKey) && keyName === 's') {
            event.preventDefault?.();
            if (flush()) status('Saved on this device');
            return;
        }
        if (event.key === 'Tab') {
            event.preventDefault?.();
            const start = input.selectionStart ?? input.value.length;
            const end = input.selectionEnd ?? start;
            input.value = input.value.slice(0, start) + '  ' + input.value.slice(end);
            if (input.setSelectionRange) input.setSelectionRange(start + 2, start + 2);
            updateCount();
            save();
        }
    });

    const copyButton = doc.getElementById('notepad-copy');
    if (copyButton) {
        copyButton.addEventListener('click', () => {
            const text = input.value;
            const done = () => status(text ? 'Copied' : 'Nothing to copy');
            if (env.navigator?.clipboard?.writeText) {
                env.navigator.clipboard.writeText(text).then(done).catch(() => {
                    input.select?.();
                    try { doc.execCommand?.('copy'); } catch (_) { /* ignore */ }
                    done();
                });
            } else {
                input.select?.();
                try { doc.execCommand?.('copy'); } catch (_) { /* ignore */ }
                done();
            }
        });
    }

    const downloadButton = doc.getElementById('notepad-download');
    if (downloadButton) {
        downloadButton.addEventListener('click', () => {
            if (!input.value) { status('Nothing to download'); return; }
            try {
                const blob = new env.Blob([input.value], { type: 'text/plain;charset=utf-8' });
                const href = env.URL.createObjectURL(blob);
                const link = doc.createElement('a');
                link.href = href;
                link.download = notepadFilename(new Date());
                doc.body.appendChild(link);
                link.click();
                link.remove();
                env.URL.revokeObjectURL(href);
                status('Downloaded .txt');
            } catch (_) {
                status('Download not available');
            }
        });
    }

    const clearButton = doc.getElementById('notepad-clear');
    if (clearButton) {
        clearButton.addEventListener('click', () => {
            input.value = '';
            try { storage.removeItem(key); } catch (_) { /* ignore */ }
            updateCount();
            status('Cleared');
            input.focus?.();
        });
    }

    env.addEventListener?.('beforeunload', () => { flush(); });

    // Restore the saved note on load, without opening the overlay.
    const initial = readDraft();
    if (initial) input.value = initial;
    updateCount();

    return { key, open, save: flush, stats: () => notepadStats(input.value) };
}

if (typeof document !== 'undefined' && document.getElementById('notepad-overlay')) {
    initNotepad();
}
