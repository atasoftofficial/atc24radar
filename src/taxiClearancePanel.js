// ATASOFT 9.1.0 - C13 taxi clearance panel in the selected-aircraft panel.
//
// Uses the same C13 builder as the tests (src/taxiClearance.js) and the one
// ground-chart file (public/assets/maps/airport-layouts.json). Shows
// "CALLSIGN, taxi to runway XX via A, B." with a COPY button. The phrase is
// read-only and nothing is transmitted anywhere.

import { assetUrl } from './assetUrl.js?v=804894396';
import thresholds from './data/RunwayThresholds.js?v=804894396';
import { buildTaxiClearance } from './taxiClearance.js?v=804894396';

const PANEL_ID = 'taxi-clearance-panel';
let layoutsPromise = null;
const selectedRunways = new Map();

function loadLayouts() {
    if (layoutsPromise) return layoutsPromise;
    layoutsPromise = fetch(assetUrl('public/assets/maps/airport-layouts.json'), { cache: 'force-cache' })
        .then((response) => {
            if (!response.ok) throw new Error('layout data: HTTP ' + response.status);
            return response.json();
        })
        .catch((error) => {
            layoutsPromise = null;
            throw error;
        });
    return layoutsPromise;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

function ensurePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.className = 'taxi-clearance-panel';
    panel.innerHTML = `
        <div class="taxi-clearance-head">
            <span class="taxi-clearance-title">TAXI CLEARANCE</span>
            <span class="taxi-clearance-source">ground chart</span>
        </div>
        <div class="taxi-clearance-row">
            <label for="taxi-clearance-runway">Runway</label>
            <select id="taxi-clearance-runway" class="taxi-clearance-select"></select>
        </div>
        <textarea id="taxi-clearance-text" class="taxi-clearance-text" rows="2" readonly spellcheck="false" aria-label="Taxi clearance phrase"></textarea>
        <div class="taxi-clearance-actions">
            <button type="button" id="taxi-clearance-copy" class="taxi-clearance-copy">COPY</button>
            <span id="taxi-clearance-note" class="taxi-clearance-note"></span>
        </div>`;
    const scratch = document.getElementById('scratchpad-container');
    const helper = document.getElementById('sentence-helper-container');
    if (helper && helper.parentNode) helper.parentNode.insertBefore(panel, helper);
    else if (scratch && scratch.parentNode) scratch.parentNode.insertBefore(panel, scratch);
    else {
        const info = document.getElementById('info-overlay');
        (info || document.body).appendChild(panel);
    }
    return panel;
}

function setRunwayOptions(panel, runways, airport) {
    const select = panel.querySelector('#taxi-clearance-runway');
    if (!select) return;
    const signature = `${airport}|${runways.join(',')}`;
    if (select.dataset.signature === signature) return;
    select.dataset.signature = signature;
    select.innerHTML = runways.map((rwy) => `<option value="${escapeHtml(rwy)}">${escapeHtml(rwy)}</option>`).join('');
    const saved = selectedRunways.get(airport);
    if (saved && runways.includes(saved)) select.value = saved;
    else if (runways.length) select.value = runways[0];
}

/**
 * Render (or update) the taxi clearance block for the selected aircraft.
 * Main calls this once per data refresh, right next to the arrival briefing.
 */
export function renderTaxiClearancePanel(id, info, options = {}) {
    if (typeof document === 'undefined' || !document.body) return;
    const existing = document.getElementById(PANEL_ID);
    const airport = String(options.airport || '').toUpperCase();
    const runways = Array.isArray(options.runways) ? options.runways : [];
    const onGround = !!(info && (info.isOnGround === true || info.isTaxiing === true));
    if (!id || !info || !airport || !runways.length || !onGround) {
        if (existing) existing.style.display = 'none';
        return;
    }
    const panel = ensurePanel();
    panel.style.display = 'block';
    setRunwayOptions(panel, runways, airport);
    const select = panel.querySelector('#taxi-clearance-runway');
    const textBox = panel.querySelector('#taxi-clearance-text');
    const note = panel.querySelector('#taxi-clearance-note');
    const copy = panel.querySelector('#taxi-clearance-copy');
    if (!select || !textBox || !copy) return;

    if (!panel.dataset.taxiBound) {
        panel.dataset.taxiBound = '1';
        select.addEventListener('change', () => {
            selectedRunways.set(panel.dataset.airport || '', select.value);
            if (typeof panel.__taxiRefresh === 'function') panel.__taxiRefresh();
        });
        copy.addEventListener('click', () => {
            const value = textBox.value || '';
            if (!value) return;
            const done = (ok) => {
                copy.textContent = ok ? 'COPIED' : 'COPY FAILED';
                copy.classList.toggle('is-copied', ok);
                setTimeout(() => { copy.textContent = 'COPY'; copy.classList.remove('is-copied'); }, 1600);
            };
            if (typeof options.copyText === 'function') {
                Promise.resolve(options.copyText(value)).then(() => done(true)).catch(() => done(false));
            } else if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(value).then(() => done(true)).catch(() => done(false));
            } else done(false);
        });
    }
    panel.dataset.airport = airport;

    const refresh = async () => {
        const runway = select.value || runways[0];
        textBox.value = `${options.callsign || id}, taxi to runway ${runway}...`;
        if (note) note.textContent = 'loading ground chart...';
        try {
            const layouts = await loadLayouts();
            if (select.value !== runway) return;
            const result = buildTaxiClearance({
                callsign: options.callsign || id,
                position: { position: info.position || null, x: info.x, y: info.y },
                runway,
                airport,
                layouts,
                thresholds,
            });
            textBox.value = result.text;
            if (note) note.textContent = result.route.length
                ? `chart route: ${result.route.join(' → ')}`
                : 'no chart route found - no route invented';
            panel.dataset.taxiRoute = result.route.join(',');
        } catch (_) {
            if (note) note.textContent = 'ground chart unavailable';
        }
    };
    panel.__taxiRefresh = refresh;
    refresh();
}

export function hideTaxiClearancePanel() {
    if (typeof document === 'undefined') return;
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.style.display = 'none';
}
