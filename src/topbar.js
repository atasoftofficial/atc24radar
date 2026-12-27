// =====================================================================
// ATASOFT v10.0.0 - top command bar, operational counters and the
// Center / Tower / Ground + ATIS posture chips.
// ---------------------------------------------------------------------
// The bar can be folded away so the scope gets the whole window. The logo
// stays centred above the scope, with three quiet counters under it:
// aircraft in the feed, online controllers, open maintenance records.
// The position chips show which of C / T / G is staffed at the selected
// station, plus the current ATIS letter; hovering one opens the details.
//
// The counting and posture rules are pure and tested in Node
// (tools/verify-v10.mjs). initTopbar() is the only DOM code.
// =====================================================================

import { centreCodeForField } from './scopeAlerts.js?v=804894396';

/** Counts the live traffic snapshot. */
export function countTraffic(aircraftMap) {
    let total = 0, airborne = 0, ground = 0;
    for (const ac of Object.values(aircraftMap || {})) {
        if (!ac || typeof ac !== 'object') continue;
        total++;
        const onGround = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
        if (onGround) ground++; else airborne++;
    }
    return { total, airborne, ground };
}

/** Counts online controllers from the controllers.php list. */
export function countControllers(controllers) {
    let total = 0;
    const fields = new Map();
    for (const c of Array.isArray(controllers) ? controllers : []) {
        if (!c || !c.holder) continue;
        total++;
        const code = String(c.airport || '').toUpperCase();
        if (!code) continue;
        const list = fields.get(code) || [];
        if (!list.includes(c.holder)) list.push(c.holder);
        fields.set(code, list);
    }
    return { total, fields };
}

/** Centre code for a field, owned by src/scopeAlerts.js. */
export function centreCodeFor(icao) {
    return centreCodeForField(String(icao || '').trim().toUpperCase()) || '';
}

/**
 * Holders of ONE position. The controller feed publishes CTR on the centre
 * code (ITCC) and TWR / GND on the field code (ITKO), so a tower controller
 * must never light the centre or ground chip.
 */
function holdersAt(controllers, position, codes) {
    const wanted = new Set(codes.filter(Boolean));
    const holders = [];
    for (const c of Array.isArray(controllers) ? controllers : []) {
        if (!c || !c.holder) continue;
        if (String(c.position || '').toUpperCase() !== position) continue;
        if (!wanted.has(String(c.airport || '').toUpperCase())) continue;
        if (!holders.includes(c.holder)) holders.push(c.holder);
    }
    return holders;
}

/**
 * Which positions are staffed at a station. CTR matches on the published
 * centre code (or the field's own code), TWR and GND on the field code.
 */
export function stationPosture(icao, controllers, frequencies = {}) {
    const code = String(icao || '').toUpperCase();
    const centre = centreCodeFor(code);
    const freq = frequencies && typeof frequencies === 'object' ? frequencies : {};
    const entry = (key, label, letter, tone, codes, freqKey) => {
        const holders = holdersAt(controllers, key, codes);
        return {
            key, label, letter, tone,
            online: holders.length > 0,
            holders,
            frequency: freq[freqKey] != null ? Number(freq[freqKey]) : null,
        };
    };
    return [
        entry('CTR', 'Center', 'C', 'blue', [code, centre], 'CTR'),
        entry('TWR', 'Tower', 'T', 'red', [code], 'TWR'),
        entry('GND', 'Ground', 'G', 'green', [code], 'GND'),
    ];
}

/** Short ATIS state for the letter chip. */
export function atisState(entry) {
    if (!entry || typeof entry !== 'object') return { letter: '', editor: '', text: '' };
    const text = String(entry.content || (Array.isArray(entry.lines) ? entry.lines.join('\n') : '') || '');
    return {
        letter: String(entry.letter || '').trim().toUpperCase().slice(0, 1),
        editor: String(entry.editor || ''),
        text,
    };
}

/** Formats a frequency the way the scope does: three decimals. */
export function formatFrequency(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n.toFixed(3);
}

const MENU_KEY = 'atasoft_top_menu_open';

/**
 * Wires the bar. `hooks` supplies live data:
 *   getStation() -> ICAO, getFrequencies(icao) -> object,
 *   getAtis(icao) -> raw ATIS entry, onAirport(icao) -> open overview.
 * Aircraft, controllers and status are read from events / /api-status.
 */
export function initTopbar(hooks = {}) {
    if (typeof document === 'undefined') return null;
    const bar = document.getElementById('top-bar');
    const toggle = document.getElementById('top-menu-toggle');
    const shell = document.getElementById('top-shell');
    if (!bar || !toggle || !shell) return null;

    let controllers = [];
    let aircraft = {};
    let maintenance = 0;
    let lastAtisByAirport = {};

    function setOpen(open, persist = true) {
        shell.classList.toggle('menu-collapsed', !open);
        document.body.classList.toggle('top-menu-collapsed', !open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.setAttribute('aria-label', open ? 'Hide the command bar' : 'Show the command bar');
        toggle.textContent = open ? '▾' : '▸';
        if (persist) {
            try { localStorage.setItem(MENU_KEY, open ? '1' : '0'); } catch (_) { /* private mode */ }
        }
        syncShellHeight();
    }

    let saved = '1';
    try {
        saved = localStorage.getItem(MENU_KEY);
        if (saved === null) {
            const narrow = window.matchMedia && window.matchMedia('(max-width: 900px)').matches;
            saved = narrow ? '0' : '1';
        }
    } catch (_) { /* default open */ }
    setOpen(saved !== '0', false);

    // v10.0.0 Operations Console: one primary row stays visible; the long tail
    // of tools lives behind a single TOOLS button. `--v10-shell-h` publishes
    // the real shell height so the docked aircraft panel and the counters sit
    // directly below it, folded or not.
    function syncShellHeight() {
        const h = Math.round(shell.getBoundingClientRect().height || 0);
        if (h > 0) document.documentElement.style.setProperty('--v10-shell-h', `${h}px`);
    }
    const SECONDARY_IDS = [
        'ground-aircraft', 'approach-button', 'all-airports-button', 'atc-button',
        'strips-button', 'tracked-button', 'replay-button', 'ops-button', 'tools-button',
        'flight-planner-button', 'pilot-button', 'sky-art-button', 'centre-button',
        'hdg-button', 'emergency-button', 'tools', 'name', 'download-button', 'shift-report-button',
        'position-history-button', 'traffic-heatmap-button', 'team-mode-button',
        'training-mode-button',
    ];
    for (const id of SECONDARY_IDS) {
        const node = document.getElementById(id);
        if (node && node.parentElement === bar) node.classList.add('v10-secondary');
    }
    const moreBtn = document.createElement('button');
    moreBtn.id = 'top-more';
    moreBtn.type = 'button';
    moreBtn.className = 'menu-button';
    moreBtn.setAttribute('aria-controls', 'top-bar');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.title = 'Show or hide the full tool set';
    moreBtn.textContent = 'TOOLS ▾';
    const statusNode = document.getElementById('atasoft-status');
    if (statusNode && statusNode.parentElement === bar) bar.insertBefore(moreBtn, statusNode);
    else bar.appendChild(moreBtn);
    // Turn 25: the long tail lives in ONE dropdown panel under the single bar.
    // Every secondary node moves out of #top-bar into #top-tools-panel once,
    // so the bar itself is a fixed single row; the panel is an absolute
    // overlay and never changes the bar height.
    const toolsPanel = document.createElement('div');
    toolsPanel.id = 'top-tools-panel';
    toolsPanel.className = 'v10-tools-panel';
    toolsPanel.setAttribute('role', 'group');
    toolsPanel.setAttribute('aria-label', 'Full tool set');
    shell.appendChild(toolsPanel);
    // DOWNLOAD APP lives inside .top-auth markup; it belongs to the TOOLS panel
    // permanently so the closed bar's auth slot is only SETTINGS + LOG OUT on
    // both sides (Windows auth slot: SETTINGS + account chip).
    const downloadButton = document.getElementById('download-button');
    if (downloadButton) toolsPanel.appendChild(downloadButton);
    const secondaryIds = new Set(SECONDARY_IDS);
    for (const child of Array.from(bar.children)) {
        const isSecondary = (child.id && secondaryIds.has(child.id))
            || (child.tagName === 'DIV' && !child.id && child.textContent.trim() === '|');
        if (isSecondary) toolsPanel.appendChild(child);
    }
    const setToolsOpen = (open) => {
        shell.classList.toggle('top-tools-open', open);
        // Opening the tool set unfolds the bar so the panel has its anchor.
        if (open) setOpen(true, false);
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        moreBtn.textContent = open ? 'TOOLS ▴' : 'TOOLS ▾';
        syncShellHeight();
    };
    moreBtn.addEventListener('click', () => setToolsOpen(!shell.classList.contains('top-tools-open')));
    toggle.addEventListener('click', () => {
        if (shell.classList.contains('top-tools-open')) setToolsOpen(false);
        setOpen(shell.classList.contains('menu-collapsed'), true);
    });
    // Close paths: press outside, Escape, the fold toggle, or picking a tool.
    document.addEventListener('pointerdown', (event) => {
        if (!shell.classList.contains('top-tools-open')) return;
        const target = event.target;
        if ((toolsPanel.contains && toolsPanel.contains(target)) || moreBtn.contains(target)) return;
        setToolsOpen(false);
    }, true);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && shell.classList.contains('top-tools-open')) setToolsOpen(false);
    });
    toolsPanel.addEventListener('click', (event) => {
        const target = event.target;
        if (target && target.closest && target.closest('button, a, .menu-button')) setToolsOpen(false);
    });
    if (typeof ResizeObserver !== 'undefined') {
        try { new ResizeObserver(syncShellHeight).observe(shell); } catch (_) { /* older engine */ }
    }
    window.addEventListener('resize', syncShellHeight);
    setTimeout(syncShellHeight, 0);

    const counters = {
        aircraft: document.getElementById('counter-aircraft'),
        controllers: document.getElementById('counter-controllers'),
        maintenance: document.getElementById('counter-maintenance'),
    };
    const aircraftChip = document.getElementById('counter-aircraft-chip');
    const reset = () => {
        aircraft = {};
        controllers = [];
        maintenance = 0;
        lastAtisByAirport = {};
    };
    reset();

    function paintCounters() {
        const traffic = countTraffic(aircraft);
        const atc = countControllers(controllers);
        if (counters.aircraft) counters.aircraft.textContent = String(traffic.total);
        if (counters.controllers) counters.controllers.textContent = String(atc.total);
        if (counters.maintenance) counters.maintenance.textContent = String(maintenance);
        if (aircraftChip) {
            aircraftChip.setAttribute('data-tip', `${traffic.total} aircraft: ${traffic.airborne} airborne, ${traffic.ground} on the ground`);
        }
    }

    const stationName = document.getElementById('top-station-name');
    const postureSummary = document.getElementById('top-posture-summary');

    // v10.0.0: ONE posture surface - the C/T/G + ATIS badge over the field on
    // the map (renderMapPostureBadge in main.js). The top bar only keeps the
    // station name and an accessible live summary of the same state.
    function paintPosture() {
        const station = String((hooks.getStation && hooks.getStation()) || '').toUpperCase();
        if (stationName) stationName.textContent = station || '----';
        if (!postureSummary) return;
        const freq = (hooks.getFrequencies && hooks.getFrequencies(station)) || {};
        const posture = stationPosture(station, controllers, freq);
        // The station hook is authoritative; the cached event entry is keyed by
        // airport so switching stations never shows the previous field's ATIS.
        const hooked = hooks.getAtis ? hooks.getAtis(station) : null;
        const entry = hooked || lastAtisByAirport[station];
        const ownEntry = entry && (!entry.airport || String(entry.airport).toUpperCase() === station) ? entry : null;
        const atis = atisState(ownEntry);
        const parts = posture.map((item) => `${item.label} ${item.online ? `online, ${item.holders.join(', ')}` : 'offline'}${item.frequency ? `, ${formatFrequency(item.frequency)} MHz` : ''}`);
        postureSummary.textContent = `${station || 'No station'} positions: ${parts.join('; ')}; ATIS ${atis.letter || 'unavailable'}.`;

        const openBtn = document.getElementById('top-airport-open');
        if (openBtn) openBtn.textContent = station ? 'OVERVIEW' : 'Airport';
    }

    // atsoft:feed is dispatched on window (see fetchData in src/main.js), so
    // listen there; a document listener never sees it.
    window.addEventListener('atasoft:feed', (event) => {
        aircraft = (event && event.detail) || {};
        paintCounters();
    });
    window.addEventListener('atasoft:controllers', (event) => {
        controllers = Array.isArray(event && event.detail) ? event.detail : [];
        paintCounters();
        paintPosture();
    });
    window.addEventListener('atasoft:atis', (event) => {
        const entry = event && event.detail ? event.detail : null;
        if (!entry) return;
        const field = String(entry.airport || (hooks.getStation && hooks.getStation()) || '').toUpperCase();
        if (field) lastAtisByAirport[field] = entry;
        paintPosture();
    });
    window.addEventListener('atasoft:station', paintPosture);

    const openAirport = () => {
        const station = String((hooks.getStation && hooks.getStation()) || '').toUpperCase();
        if (station && typeof hooks.onAirport === 'function') hooks.onAirport(station);
    };
    const airportBtn = document.getElementById('top-airport-open');
    if (airportBtn) airportBtn.addEventListener('click', openAirport);
    const stationChip = document.getElementById('top-station');
    if (stationChip) stationChip.addEventListener('dblclick', openAirport);

    async function refreshStatus() {
        try {
            const res = await fetch('/api-status', { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.ok) return;
            maintenance = Number(data.open_count || 0);
            paintCounters();
        } catch (_) { /* offline: last figure stays */ }
    }
    refreshStatus();
    setInterval(refreshStatus, 60000);
    setInterval(paintPosture, 4000);
    paintCounters();
    paintPosture();

    return {
        setControllers(list) { controllers = Array.isArray(list) ? list : []; paintCounters(); paintPosture(); },
        setAircraft(map) { aircraft = map || {}; paintCounters(); },
        setMaintenance(count) { maintenance = Math.max(0, Number(count) || 0); paintCounters(); },
        refresh: () => { paintCounters(); paintPosture(); },
        setOpen,
        setToolsOpen,
        isOpen: () => !shell.classList.contains('menu-collapsed'),
    };
}

