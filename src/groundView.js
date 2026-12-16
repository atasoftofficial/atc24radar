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
import { assetUrl } from './assetUrl.js';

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
    window.addEventListener('message', onMessage);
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

function postTraffic() {
    if (!open || !frame || !frame.contentWindow) return;
    try {
        frame.contentWindow.postMessage({ type: 'traffic', aircraft: latestTraffic }, window.location.origin);
    } catch (_) {
        // The frame may be navigating; the next data cycle posts again.
    }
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
        if (!frame.getAttribute('src') || frame.src === 'about:blank') {
            frame.src = pageUrl(code);
        }
        return;
    }
    closeSideDisplay();
    const radar = document.getElementById(RADAR_ID);
    if (radar) radar.style.width = '50vw';
    document.body.classList.add('ground-split-open');
    pane.hidden = false;
    open = true;
    currentIcao = code;
    installPaneBounds();
    installTabClose();
    syncPaneBounds();
    frame.src = pageUrl(code);
    setButtonState();
    installCloseKey();
    postTraffic();
}

export function closeGroundView() {
    if (!pane) return;
    const wasOpen = open;
    open = false;
    pane.hidden = true;
    try { frame.src = 'about:blank'; } catch (_) {}
    const radar = document.getElementById(RADAR_ID);
    if (radar) radar.style.width = '100vw';
    document.body.classList.remove('ground-split-open');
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

// The live feed is already in the page. Send the same compact shape the
// Windows app posts through WebView2, so the shared ground page has one
// traffic contract on both platforms.
export function updateGroundViewTraffic(data) {
    latestTraffic = [];
    for (const [id, info] of Object.entries(data || {})) {
        const position = info && info.position;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
        latestTraffic.push({
            callsign: String(id || info.callsign || ''),
            x: position.x / 100,
            y: position.y / 100,
            heading: Number(info.heading) || 0,
            altitude: Number(info.altitude) || 0,
            speed: Number(info.groundSpeed ?? info.speed) || 0,
            ground: info.isOnGround === true || info.isTaxiing === true,
            emergency: info.isEmergencyOccuring === true,
        });
    }
    if (open) postTraffic();
}
