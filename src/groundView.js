// ATASOFT 9.1.3 - ground view as a split pane.
//
// The ground view is not a separate page or a modal any more. It is the right
// half of a split workspace: the live airspace radar stays on the left, the
// ground radar (clean chart + layout overlay + live traffic) is on the right.
// Both sides stay interactive and keep their own zoom/pan.
//
// The right pane is the same public/ground-view.html the Windows app embeds in
// WebView2, so web and Windows show the same chart, layout, colours and
// traffic. The host page owns the live feed: this module posts the aircraft
// snapshot into the iframe; the Windows app posts the same shape through
// WebView2. The page never polls data.php itself, so the split adds no second
// feed request.
import { assetUrl } from './assetUrl.js?v=444292522';
import { TAXI_ACTIVE_EVENT, readActiveTaxi } from './v101/taxi.js?v=444292522';

const PANE_ID = 'ground-split';
const FRAME_ID = 'ground-split-frame';
const RADAR_ID = 'svg-container';
const BUTTON_ID = 'ground-button';

let pane = null;
let frame = null;
let open = false;
let currentIcao = '';
let latestTraffic = [];
let closeKeyHandler = null;
let paneBoundsInstalled = false;
let paneObserver = null;
let tabCloseInstalled = false;

// v10.0.0: persistent split. The open/closed state and the divider ratio are
// remembered so a reload or a later visit reopens the same two-pane layout.
const SPLIT_KEY = 'atasoft_ground_split_v1';
const RATIO_KEY = 'atasoft_ground_split_ratio_v1';
const DIVIDER_ID = 'ground-split-divider';
const MIN_RATIO = 0.3;
const MAX_RATIO = 0.7;
const DEFAULT_RATIO = 0.5;
let divider = null;
let splitRatio = loadSplitRatio();
let ratioDrag = null;

function clampSplitRatio(value) {
    if (value === null || value === undefined || value === '') return DEFAULT_RATIO;
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_RATIO;
    return Math.min(MAX_RATIO, Math.max(MIN_RATIO, Math.round(n * 1000) / 1000));
}

function loadSplitRatio() {
    try { return clampSplitRatio(localStorage.getItem(RATIO_KEY)); } catch (_) { return DEFAULT_RATIO; }
}

function saveSplitState(isOpen) {
    // Only the open flag is remembered. The airport always comes from the live
    // station selector, so radar and ground can never disagree after a reload.
    try { localStorage.setItem(SPLIT_KEY, JSON.stringify({ open: !!isOpen })); } catch (_) { /* private mode */ }
}

function saveSplitRatio() {
    try { localStorage.setItem(RATIO_KEY, String(splitRatio)); } catch (_) { /* private mode */ }
}

// Radar keeps the left pane; the ground iframe owns the right pane. Both stay
// open and interactive while the split is open - the radar is never hidden
// above the narrow-screen breakpoint.
function applySplitWidths() {
    const pct = Math.round(splitRatio * 1000) / 10;
    const half = splitRatio === DEFAULT_RATIO;
    const radarVw = half ? '50vw' : `${(100 - pct).toFixed(1)}vw`;
    const paneVw = half ? '50vw' : `${pct.toFixed(1)}vw`;
    const radar = document.getElementById(RADAR_ID);
    if (radar) radar.style.width = open ? radarVw : '100vw';
    if (pane) pane.style.width = paneVw;
    if (divider) divider.style.left = open ? radarVw : '100vw';
}

function installDividerDrag() {
    if (!divider || divider.dataset.ready === '1') return;
    divider.dataset.ready = '1';
    divider.addEventListener('pointerdown', (event) => {
        if (!open || event.button !== 0) return;
        ratioDrag = { pointerId: event.pointerId };
        divider.classList.add('is-dragging');
        try { divider.setPointerCapture(event.pointerId); } catch (_) { /* older engine */ }
        event.preventDefault();
    });
    divider.addEventListener('pointermove', (event) => {
        if (!ratioDrag || event.pointerId !== ratioDrag.pointerId) return;
        const vw = window.innerWidth || 1;
        splitRatio = clampSplitRatio((vw - event.clientX) / vw);
        applySplitWidths();
    });
    const end = (event) => {
        if (!ratioDrag) return;
        if (event && typeof event.pointerId === 'number' && event.pointerId !== ratioDrag.pointerId) return;
        ratioDrag = null;
        divider.classList.remove('is-dragging');
        saveSplitRatio();
    };
    divider.addEventListener('pointerup', end);
    divider.addEventListener('pointercancel', end);
    divider.addEventListener('keydown', (event) => {
        if (!open) return;
        let delta = 0;
        if (event.key === 'ArrowLeft') delta = 0.02;
        else if (event.key === 'ArrowRight') delta = -0.02;
        else if (event.key === 'Home') {
            event.preventDefault();
            splitRatio = DEFAULT_RATIO;
            applySplitWidths();
            saveSplitRatio();
            return;
        }
        if (!delta) return;
        event.preventDefault();
        splitRatio = clampSplitRatio(splitRatio + delta);
        applySplitWidths();
        saveSplitRatio();
    });
}

function ensurePane() {
    if (pane) return pane;
    pane = document.createElement('div');
    pane.id = PANE_ID;
    pane.className = 'ground-split';
    pane.hidden = true;

    frame = document.createElement('iframe');
    frame.id = FRAME_ID;
    frame.className = 'ground-split-frame';
    frame.title = 'Ground view radar';
    frame.setAttribute('loading', 'eager');
    frame.setAttribute('referrerpolicy', 'same-origin');
    frame.addEventListener('load', postTraffic);
    pane.appendChild(frame);

    document.body.appendChild(pane);

    divider = document.createElement('div');
    divider.id = DIVIDER_ID;
    divider.className = 'ground-split-divider';
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    divider.setAttribute('aria-label', 'Resize the ground split');
    divider.setAttribute('tabindex', '0');
    divider.title = 'Drag to resize the radar and ground panes. Arrow keys also resize.';
    document.body.appendChild(divider);
    installDividerDrag();

    window.addEventListener('message', onMessage);
    window.addEventListener(TAXI_ACTIVE_EVENT, postTaxi);
    return pane;
}

function pageUrl(icao) {
    const base = assetUrl('public/ground-view.html');
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}icao=${encodeURIComponent(icao)}&embed=1`;
}

function syncPaneBounds() {
    if (!pane || !open) return;
    const topBar = document.getElementById('top-bar');
    const top = topBar ? Math.max(0, Math.ceil(topBar.getBoundingClientRect().bottom)) : 0;
    pane.style.top = top + 'px';
    pane.style.height = Math.max(120, window.innerHeight - top) + 'px';
    if (divider) {
        divider.style.top = top + 'px';
        divider.style.height = Math.max(120, window.innerHeight - top) + 'px';
    }
}

function installPaneBounds() {
    if (paneBoundsInstalled) return;
    paneBoundsInstalled = true;
    window.addEventListener('resize', syncPaneBounds);
    if (typeof ResizeObserver !== 'undefined') {
        const topBar = document.getElementById('top-bar');
        if (topBar) {
            paneObserver = new ResizeObserver(syncPaneBounds);
            paneObserver.observe(topBar);
        }
    }
}

function onMessage(event) {
    if (!open || !frame || event.source !== frame.contentWindow) return;
    const sameOrigin = !event.origin || event.origin === window.location.origin ||
        (window.location.origin === 'null' && event.origin === 'null');
    if (!sameOrigin) return;
    if (event.data === 'ground:close') {
        closeGroundView();
    } else if (event.data === 'ground:ready') {
        postTraffic();
    }
}

function postTaxi() {
    if (!open || !frame || !frame.contentWindow) return;
    try {
        const route = readActiveTaxi();
        frame.contentWindow.postMessage({ type: 'taxi', route: route && route.points.length ? route : null }, window.location.origin);
    } catch (_) {
        // The frame may be navigating; the next data cycle posts again.
    }
}

function postTraffic() {
    if (!open || !frame || !frame.contentWindow) return;
    try {
        frame.contentWindow.postMessage({ type: 'traffic', aircraft: latestTraffic }, window.location.origin);
    } catch (_) {
        // The frame may be navigating; the next data cycle posts again.
    }
    postTaxi();
}

function closeSideDisplay() {
    const sideDisplay = document.getElementById('side-display');
    const sidePanelContent = document.getElementById('side-panel-content');
    const fullWideButton = document.getElementById('full-wide-button');
    const resizer = document.getElementById('resizer');
    const displayButton = document.getElementById('display-button');
    if (sideDisplay) sideDisplay.style.width = '0';
    if (sidePanelContent) sidePanelContent.style.display = 'none';
    if (fullWideButton) fullWideButton.style.display = 'none';
    if (resizer) resizer.style.width = '0';
    if (displayButton) {
        displayButton.innerText = '▶';
        displayButton.style.left = '10px';
    }
}

function setButtonState() {
    const button = document.getElementById(BUTTON_ID);
    if (!button) return;
    button.classList.toggle('is-active', open);
    button.setAttribute('aria-pressed', open ? 'true' : 'false');
}

function installCloseKey() {
    if (closeKeyHandler) return;
    closeKeyHandler = (event) => {
        if (!open || event.key !== 'Escape') return;
        // Close from the host whenever the host receives Esc. If the iframe
        // owns focus it handles Esc itself; a focus race must not leave the
        // split open.
        event.preventDefault();
        closeGroundView();
    };
    document.addEventListener('keydown', closeKeyHandler, true);
}

function installTabClose() {
    if (tabCloseInstalled) return;
    tabCloseInstalled = true;
    // Any workspace tab or page button in the host bar leaves the ground
    // split and restores the full-screen radar. Local display filters
    // (LOCAL clock, GROUND AIRCRAFT, station select) stay usable.
    document.addEventListener('click', (event) => {
        if (!open) return;
        const target = event.target && event.target.closest
            ? event.target.closest('#top-bar button, #top-bar a')
            : null;
        if (!target || target.id === BUTTON_ID) return;
        if (target.id === 'time-button' || target.id === 'ground-aircraft') return;
        if (target.closest('#airport-dropdown')) return;
        closeGroundView();
    }, true);
}

export function openGroundView(icao) {
    ensurePane();
    const code = String(icao || '').toUpperCase();
    if (!code) return;
    if (open && code === currentIcao) {
        pane.hidden = false;
        syncPaneBounds();
        applySplitWidths();
        saveSplitState(true);
        if (!frame.getAttribute('src') || frame.src === 'about:blank') {
            frame.src = pageUrl(code);
        }
        return;
    }
    closeSideDisplay();
    document.body.classList.add('ground-split-open');
    pane.hidden = false;
    open = true;
    currentIcao = code;
    installPaneBounds();
    installTabClose();
    syncPaneBounds();
    // Radar keeps the left pane, the ground view the right; both stay live.
    applySplitWidths();
    frame.src = pageUrl(code);
    setButtonState();
    installCloseKey();
    saveSplitState(true);
    postTraffic();
}

export function closeGroundView() {
    if (!pane) return;
    const wasOpen = open;
    open = false;
    pane.hidden = true;
    try { frame.src = 'about:blank'; } catch (_) {}
    document.body.classList.remove('ground-split-open');
    applySplitWidths();
    saveSplitState(false);
    setButtonState();
    if (!wasOpen) return;
    if (closeKeyHandler) {
        document.removeEventListener('keydown', closeKeyHandler, true);
        closeKeyHandler = null;
    }
    const button = document.getElementById(BUTTON_ID);
    if (button) button.focus({ preventScroll: true });
}

export function isGroundViewOpen() {
    return open;
}

export function toggleGroundView(icao) {
    if (open) closeGroundView();
    else openGroundView(icao);
}

export function refreshGroundView(icao) {
    if (!open) return;
    const code = String(icao || '').toUpperCase();
    if (!code || code === currentIcao) return;
    currentIcao = code;
    frame.src = pageUrl(code);
}

// v10.0.0: reopen the remembered split at start-up (main.js calls this once)
// with the current station selector, so radar and ground show the same field.
export function restoreGroundView(icao) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(SPLIT_KEY) || 'null'); } catch (_) { saved = null; }
    if (!saved || saved.open !== true) return false;
    const code = String(icao || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return false;
    openGroundView(code);
    return true;
}

// The live feed is already in the page. Send the same compact shape the
// Windows app posts through WebView2, so the shared ground page has one
// traffic contract on both platforms.
export function updateGroundViewTraffic(data) {
    const selector = typeof document !== 'undefined' ? document.getElementById('airport-dropdown') : null;
    const station = String(selector && selector.value || '').toUpperCase();
    latestTraffic = [];
    for (const [id, info] of Object.entries(data || {})) {
        const position = info && info.position;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
        const fp = info.flightPlan || null;
        const dep = fp && String(fp.departing || '').toUpperCase() === station;
        const arr = fp && String(fp.arriving || '').toUpperCase() === station;
        const vfr = fp && String(fp.flightrules || '').toUpperCase() === 'VFR';
        const squawk = info.squawk ? String(info.squawk) : '';
        latestTraffic.push({
            callsign: String(id || info.callsign || ''),
            x: position.x / 100,
            y: position.y / 100,
            heading: Number(info.heading) || 0,
            altitude: Number(info.altitude) || 0,
            speed: Number(info.groundSpeed ?? info.speed) || 0,
            type: String(info.aircraftType || ''),
            squawk,
            tone: vfr && (dep || arr) ? 'vfr' : arr ? 'arr' : dep ? 'dep' : 'neutral',
            ground: info.isOnGround === true || info.isTaxiing === true,
        });
    }
    if (open) postTraffic();
}
