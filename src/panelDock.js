export const AIRCRAFT_PANEL_POS_KEY = 'atasoft_aircraft_panel_pos_v1';
export const AIRCRAFT_PANEL_MARGIN = 8;

export function clampPanelPosition({ left, top, width, height, vw, vh, margin = 8 }) {
    const w = Number(width) > 0 ? Number(width) : 372;
    const h = Number(height) > 0 ? Number(height) : 480;
    const viewW = Math.max(0, Number(vw) || 0);
    const viewH = Math.max(0, Number(vh) || 0);
    const m = Math.max(0, Number(margin) || 0);
    const maxLeft = Math.max(m, viewW - w - m);
    const maxTop = Math.max(m, viewH - h - m);
    const targetLeft = Number.isFinite(Number(left)) ? Number(left) : m;
    const targetTop = Number.isFinite(Number(top)) ? Number(top) : m;
    return {
        left: Math.min(Math.max(m, Math.round(targetLeft)), Math.round(maxLeft)),
        top: Math.min(Math.max(m, Math.round(targetTop)), Math.round(maxTop)),
    };
}

function defaultWindow() {
    return typeof window !== 'undefined' ? window : null;
}

export function clampAircraftPanelPos(overlay, left, top, win = defaultWindow()) {
    return clampPanelPosition({
        left,
        top,
        width: overlay.offsetWidth || 372,
        height: overlay.offsetHeight || 480,
        vw: Math.max(0, (win && win.innerWidth) || 0),
        vh: Math.max(0, (win && win.innerHeight) || 0),
        margin: AIRCRAFT_PANEL_MARGIN,
    });
}

export function applyAircraftPanelPos(overlay, left, top, win = defaultWindow()) {
    overlay.classList.add('is-detached');
    const c = clampAircraftPanelPos(overlay, left, top, win);
    overlay.style.setProperty('--ap-left', `${c.left}px`);
    overlay.style.setProperty('--ap-top', `${c.top}px`);
    return c;
}

export function readAircraftPanelPos(overlay) {
    return {
        left: parseFloat(overlay.style.getPropertyValue('--ap-left')) || 0,
        top: parseFloat(overlay.style.getPropertyValue('--ap-top')) || 0,
    };
}

export function dockAircraftPanel(overlay, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    overlay.classList.remove('is-detached', 'is-dragging', 'is-minimized');
    overlay.style.removeProperty('--ap-left');
    overlay.style.removeProperty('--ap-top');
    overlay.style.removeProperty('--ap-h');
    try { if (storage) storage.removeItem(AIRCRAFT_PANEL_POS_KEY); } catch (_) { /* private mode */ }
}

export function setupAircraftPanelDock(overlay, env = {}) {
    if (!overlay || overlay.dataset.dockReady === '1') return;
    const win = env.window || defaultWindow();
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    const storage = env.localStorage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const MutationObs = env.MutationObserver || (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    const raf = env.requestAnimationFrame || (win && win.requestAnimationFrame) || ((fn) => setTimeout(fn, 0));
    if (!win || !doc) return;
    overlay.dataset.dockReady = '1';

    const grip = doc.createElement('div');
    grip.id = 'aircraft-panel-grip';
    grip.className = 'panel-grip';
    grip.title = 'Click to minimise or expand. Drag to move. Double-click to dock on the right.';
    grip.setAttribute('role', 'button');
    grip.setAttribute('tabindex', '0');
    grip.setAttribute('aria-label', 'Minimise or expand the aircraft panel');
    grip.innerHTML = '<span></span><span></span><span></span>';
    overlay.insertBefore(grip, overlay.firstChild);
    grip.addEventListener('dblclick', () => dockAircraftPanel(overlay, storage));
    grip.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            overlay.classList.toggle('is-minimized');
        }
    });

    const dockBtn = doc.createElement('button');
    dockBtn.type = 'button';
    dockBtn.id = 'aircraft-panel-dock';
    dockBtn.className = 'panel-dock-btn';
    dockBtn.textContent = 'DOCK RIGHT';
    dockBtn.title = 'Dock the panel on the right edge';
    dockBtn.setAttribute('aria-label', 'Dock the aircraft panel on the right edge');
    dockBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dockAircraftPanel(overlay, storage);
    });
    overlay.appendChild(dockBtn);

    const header = typeof overlay.querySelector === 'function' ? overlay.querySelector('#callsign-container') : null;
    if (header && typeof header.addEventListener === 'function') {
        header.addEventListener('dblclick', () => dockAircraftPanel(overlay, storage));
    }

    const save = (left, top) => {
        try {
            if (storage) storage.setItem(AIRCRAFT_PANEL_POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) }));
        } catch (_) { /* private mode */ }
    };
    const restore = () => {
        if (!overlay.classList.contains('show')) return;
        if (overlay.classList.contains('is-detached') || overlay.classList.contains('is-dragging')) return;
        try {
            const raw = storage ? storage.getItem(AIRCRAFT_PANEL_POS_KEY) : null;
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
                applyAircraftPanelPos(overlay, saved.left, saved.top, win);
            }
        } catch (_) { /* bad stored value: stay docked */ }
    };

    let drag = null;
    overlay.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, a, input, textarea, select, label, option, .close-svg')) return;
        const fromGrip = !!e.target.closest('#aircraft-panel-grip');
        const fromHeader = !!e.target.closest('#callsign-container, #player-name, #aircraft-tag');
        if (!fromGrip && !fromHeader) return;
        const rect = overlay.getBoundingClientRect();
        if (!overlay.classList.contains('is-detached')) {
            overlay.style.setProperty('--ap-h', `${Math.round(rect.height)}px`);
        }
        drag = { startX: e.clientX, startY: e.clientY, rectLeft: rect.left, rectTop: rect.top, moved: false, offsetX: 0, offsetY: 0, fromGrip };
        e.preventDefault();
    });
    win.addEventListener('mousemove', (e) => {
        if (!drag) return;
        if (!drag.moved) {
            if (Math.abs(e.clientX - drag.startX) <= 2 && Math.abs(e.clientY - drag.startY) <= 2) return;
            drag.moved = true;
            drag.offsetX = drag.startX - drag.rectLeft;
            drag.offsetY = drag.startY - drag.rectTop;
            applyAircraftPanelPos(overlay, drag.rectLeft, drag.rectTop, win);
            overlay.classList.add('is-dragging');
        }
        applyAircraftPanelPos(overlay, e.clientX - drag.offsetX, e.clientY - drag.offsetY, win);
    });
    win.addEventListener('mouseup', (e) => {
        if (!drag) return;
        const wasMoved = drag.moved;
        const fromGrip = drag.fromGrip;
        drag = null;
        if (wasMoved) {
            overlay.classList.remove('is-dragging');
            const nearRightEdge = e && typeof e.clientX === 'number' && win.innerWidth > 0 && e.clientX >= win.innerWidth - 28;
            if (nearRightEdge) {
                dockAircraftPanel(overlay, storage);
                return;
            }
            const p = readAircraftPanelPos(overlay);
            save(p.left, p.top);
            return;
        }
        if (fromGrip) {
            overlay.classList.toggle('is-minimized');
            if (!overlay.classList.contains('is-minimized') && !overlay.classList.contains('is-detached')) {
                overlay.style.removeProperty('--ap-h');
            }
        }
    });
    win.addEventListener('resize', () => {
        if (overlay.classList.contains('is-detached') && overlay.style.getPropertyValue('--ap-left') !== '') {
            const p = readAircraftPanelPos(overlay);
            const c = applyAircraftPanelPos(overlay, p.left, p.top, win);
            save(c.left, c.top);
        }
    });
    if (MutationObs) {
        new MutationObs(() => {
            if (overlay.classList.contains('show')) raf(restore);
        }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    }
    restore();
}
