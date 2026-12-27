// Drawer feature module: panel drawers, overlays, settings toggle and selection wiring extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import { claimsForName, claimKeys, newClaims, sameClaimKeys, lostClaims, claimRadarPlan, describeClaim, airspaceFieldFor } from './positionClaim.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { setupAircraftPanelDock } from './panelDock.js?v=444292522';
import { clearTrailsExceptSelected } from './telemetry.js?v=444292522';
import { updateOverlay } from './panel.js?v=444292522';
import { updateLabel } from './hover.js?v=444292522';

export function getHighestZIndex() {
    const overlays = document.querySelectorAll('.overlay');
    let highest = 0;
    overlays.forEach(el => {
        const z = parseInt(window.getComputedStyle(el).zIndex, 10);
        if (!isNaN(z) && z > highest) {
            highest = z;
        }
    });
    return highest;
}

export function overlaySetup(overlay) {
    let currentX;
    let currentY;
    overlay.style.zIndex = '100';

    overlay.addEventListener('mousedown', e => {
        // The aircraft panel has its own right-dock / drag / persist handler
        // (setupAircraftPanelDock), so the generic overlay drag skips it.
        if (overlay.id === 'info-overlay') return;
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
        if (e.button == 0) {
            ctx.isDraggingOverlay = true;
            ctx.target = overlay;
            ctx.start = { x: e.clientX, y: e.clientY };
            const match = overlay.style.transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
            currentX = match ? parseFloat(match[1]) : 0;
            currentY = match ? parseFloat(match[2]) : 0;
            e.preventDefault();
            overlay.style.zIndex = getHighestZIndex() + 1;
        }
    });

    let lastX;
    let lastY;
    document.addEventListener('mousemove', e => {
        if (!ctx.isDraggingOverlay || ctx.target != overlay || overlay.id == 'changes-overlay') return;

        let x;
        let y;
        const dx = e.clientX - ctx.start.x;
        const dy = e.clientY - ctx.start.y;

        x = currentX + dx + parseInt(getComputedStyle(overlay).getPropertyValue('left'), 10) < 0 || currentX + dx + parseInt(getComputedStyle(overlay).getPropertyValue('left'), 10) + overlay.offsetWidth > window.innerWidth ? lastX : currentX + dx;
        y = currentY + dy + parseInt(getComputedStyle(overlay).getPropertyValue('top'), 10) < 0 || currentY + dy + parseInt(getComputedStyle(overlay).getPropertyValue('top'), 10) + overlay.offsetHeight > window.innerHeight ? lastY : currentY + dy;

        overlay.style.transform = `translate(${x}px, ${y}px)`;
        lastX = x
        lastY = y
    });

    document.addEventListener('mouseup', () => {
        if (ctx.isDraggingOverlay) {
            const style = window.getComputedStyle(overlay).transform;
            const matrix = new DOMMatrix(style);
        }
        ctx.isDraggingOverlay = false;
    });

    const closeButton = overlay.querySelector('.close-svg');

    closeButton.addEventListener('click', () => {
        ctx.curentAircraftId = null;
        // Closing the aircraft panel must take the generated Centre route off
        // the scope in the same click, not on some later data cycle.
        hideCentreRoutePanel();
        clearTrailsExceptSelected();
        closeButton.parentElement.classList.remove('show');
    });

    if (overlay.id === 'info-overlay') setupAircraftPanelDock(overlay);
}

export function displayOverlay(id, info) {
    if (ctx.curentAircraftId == id) {
        ctx.curentAircraftId = null;
        ctx.followSelectedAircraft = false;
        hideCentreRoutePanel();
        // ATASOFT: this said `overlay`, which is not a variable in this scope -
        // it threw `ReferenceError: overlay is not defined` every time an
        // already-selected aircraft was clicked (its own label or symbol), so
        // the panel could not be closed and, worse, the selection had already
        // been cleared by the two lines above: the panel stayed on screen with
        // the PREVIOUS aircraft's data and (since the data cycle only refreshes
        // the selected aircraft) it never caught up. That is the "clicking a
        // plane does nothing / the panel shows an old aircraft" report.
        ctx.infoOverlay.classList.remove('show');
        setSelectedAircraftVisual(null);
        clearTrailsExceptSelected();
        return;
    } else {
        ctx.curentAircraftId = id;
        // v10.0.0: selecting an aircraft must not hijack the camera. The panel
        // opens on the left; the controller keeps pan and zoom at all times.
        ctx.followSelectedAircraft = false;
        // A new aircraft always starts with its route briefing collapsed, even
        // if the previous aircraft's was open.
        hideCentreRoutePanel();
        ctx.infoOverlay.classList.add('show');
        setSelectedAircraftVisual(id);
        clearTrailsExceptSelected();
    }
    try {
        updateOverlay(id, info)
    } catch (err) {
        // The panel is rendered from live third-party data field by field, so
        // one unexpected value must not take the whole selection down with it
        // (it used to leave a half-drawn panel behind, which reads as "the
        // panel is showing an old aircraft"). Loud in the console, and the
        // selection stays consistent either way.
        console.error('[ATASOFT] could not render the aircraft panel:', err);
    }
}

export function selectAircraftById(id) {
    if (!ctx.aircraftData[id]) return false;
    ctx.curentAircraftId = id;
    ctx.followSelectedAircraft = false;
    hideCentreRoutePanel();
    ctx.infoOverlay.classList.add('show');
    setSelectedAircraftVisual(id);
    clearTrailsExceptSelected();
    updateOverlay(id, ctx.aircraftData[id]);
    // ATASOFT v6.1.8: tell src/radarExtras.js which aircraft is selected, so
    // the Most Tracked panel can heartbeat it and the live-locate button in the
    // replay player can re-select it. A CustomEvent keeps the two modules
    // independent - radarExtras never imports this file.
    try {
        const selected = ctx.aircraftData[id] || {};
        window.dispatchEvent(new CustomEvent('atasoft:aircraft-selected', {
            detail: { id: String(id), callsign: String(selected.callsign || id) },
        }));
    } catch (_) { /* the selection itself already happened */ }
    return true;
}

export function setSelectedAircraftVisual(id) {
    // Remove selection from all plane shapes and remove all existing rings
    document.querySelectorAll('.aircraft-plane-shape.selected-aircraft, .ground-aircraft-plane-shape.selected-aircraft').forEach(el => {
        el.classList.remove('selected-aircraft');
    });
    document.querySelectorAll('.aircraft-selection-ring').forEach(el => el.remove());

    if (!id) return;
    const group = ctx.aircraftElements[id];
    if (!group) return;

    // Highlight the plane shape only — no crosshair/ring. A symbol is more than
    // one path (the drawing's body plus its accent), so the class goes on the
    // symbol group and the whole aircraft lights up.
    const planeShape = group.querySelector('.aircraft-plane-shape') || group.querySelector('.ground-aircraft-plane-shape');
    if (planeShape) {
        planeShape.classList.add('selected-aircraft');
        const symbol = planeShape.closest('.aircraft-symbol');
        if (symbol) symbol.classList.add('selected-aircraft');
    }
}

export function fpField(value) {
    const text = (value === null || value === undefined) ? '' : String(value).trim();
    return ctx.FP_EMPTY_VALUES.has(text.toLowerCase()) ? 'NONE' : text;
}

export function airportNameOf(icao) {
    const entry = icao ? airportInfo[icao] : null;
    return entry && entry.name ? entry.name : '';
}

export function expandCollapse() {
    if (ctx.sideDisplay.style.width == '100vw') {
        ctx.displayButton.style.left = `${(window.innerWidth / 2) + 10}px`;
        ctx.container.style.width = '50vw';
        ctx.sideDisplay.style.width = '50vw';
        ctx.resizer.style.width = '1px';
        ctx.fullWideButton.style.display = 'block';
    } else {
        ctx.displayButton.style.left = `${window.innerWidth - 40}px`;
        ctx.container.style.width = '0';
        ctx.sideDisplay.style.width = '100vw';
        ctx.resizer.style.width = '0';
        ctx.fullWideButton.style.display = 'none';
    }
}

export function toggleSettingsPanel() {
    const overlay = document.getElementById('settings-overlay');
    if (!overlay) return;
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
    const topButton = document.getElementById('settings-top-button');
    if (topButton) topButton.setAttribute('aria-expanded', String(overlay.classList.contains('show')));
}

export function atcFieldFor(code) {
    const known = [...ctx.groundOffsetsMap.keys()];
    const current = ctx.airportSelector ? String(ctx.airportSelector.value || '') : '';
    return airspaceFieldFor(code, known, current) || String(code || '').toUpperCase();
}

export function atcText(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

export function setupScratchpad() {
    const input = document.getElementById('scratchpad-input');
    if (!input) return;
    input.addEventListener('input', () => {
        const id = input.dataset.forId;
        if (!id) return;
        const value = input.value.toUpperCase();
        if (value) ctx.scratchpadNotes.set(id, value);
        else ctx.scratchpadNotes.delete(id);

        const group = ctx.aircraftElements[id];
        const ac = ctx.aircraftData[id];
        if (group && ac) updateLabel(group, ac, id);
    });
}
