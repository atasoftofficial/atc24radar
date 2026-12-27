// =====================================================================
// ATASOFT v10.0.0 - airport overview panel
// ---------------------------------------------------------------------
// Typing an airport code or name (e.g. "ITKO", "Tokyo", "RJTT") into the
// search box opens the same kind of clean panel an aircraft gives:
//   * ICAO code and full name;
//   * every runway with its threshold headings;
//   * the airspace the field belongs to;
//   * the published ATIS (letter + verbatim report);
//   * the active departure and arrival runways from that ATIS;
//   * every published frequency;
//   * who is online on the field or its centre.
//
// Data comes only from the shipped tables and the live ATIS / controller
// lists; nothing is invented. The model builder is pure so
// tools/verify-v10.mjs can test it in Node.
// =====================================================================

import airportInfo from './data/AirportInfo.js?v=444292522';
import RunwayThresholds from './data/RunwayThresholds.js?v=444292522';
import { parsePublishedAtis } from './atisPanel.js?v=444292522';
import { centreCodeForField } from './scopeAlerts.js?v=444292522';

// Common names pilots use that differ from the shipped short label.
const AIRPORT_ALIASES = {
    RJTT: 'ITKO', // Tokyo Haneda is published as ITKO in this network
    HANEDA: 'ITKO',
    TOKYO: 'ITKO',
};

// v10.0.0: only the three ATC position codes are shown. The old code sheet
// printed "Delivery", "Ground", "Tower", "Center" (and ATIS/Approach); the
// frequency table now says CTR, TWR and GND, and nothing else.
const FREQ_LABELS = {
    CTR: 'CTR',
    TWR: 'TWR',
    GND: 'GND',
};

const FREQ_ORDER = ['CTR', 'TWR', 'GND'];

function fold(value) {
    return String(value == null ? '' : value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '');
}

/** Every airport code whose ICAO, name or alias contains the query. */
export function findAirportMatches(query, limit = 5) {
    const raw = String(query == null ? '' : query).trim();
    const folded = fold(raw);
    if (!raw) return [];
    const aliasTarget = AIRPORT_ALIASES[folded] || '';
    const scored = [];
    for (const [icao, info] of Object.entries(airportInfo || {})) {
        const code = String(icao).toUpperCase();
        const name = fold(info && info.name);
        const full = fold(info && info.fullName);
        let score = 0;
        if (code === folded || (aliasTarget && code === aliasTarget)) score = 100;
        else if (raw.length <= 4 && (!aliasTarget || code === aliasTarget) && code.startsWith(folded) && folded.length >= 2) score = 70;
        else if (full && full === folded) score = 80;
        else if (name && name === folded) score = 75;
        else if (full && full.includes(folded) && folded.length >= 3) score = 55;
        else if (name && name.includes(folded) && folded.length >= 3) score = 50;
        if (score > 0) scored.push({ icao: code, score });
    }
    scored.sort((a, b) => b.score - a.score || a.icao.localeCompare(b.icao));
    return scored.slice(0, Math.max(1, limit)).map((item) => item.icao);
}

/** The single best airport match for a search query, or ''. */
export function findAirportMatch(query) {
    const matches = findAirportMatches(query, 1);
    return matches[0] || '';
}

function runwayList(icao, info) {
    const list = Array.isArray(info && info.runways) ? info.runways : [];
    return list.map((rwy) => {
        const threshold = RunwayThresholds[`${icao}-${rwy}`];
        const hdg = threshold && Number.isFinite(Number(threshold.hdg))
            ? Math.round(Number(threshold.hdg))
            : null;
        return { name: String(rwy), heading: hdg };
    });
}

function validMhz(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number.toFixed(3) : '';
}

// Published region of a field (src/data/AirportInfo.js ChartsLinkPath:
// "Rockford/Greater%20Rockford" -> Rockford). Fields in one region share their
// local Tower service, so the overview lists their TWR frequencies too.
export function airportRegion(icao) {
    const info = airportInfo[String(icao || '').toUpperCase()];
    const path = info && typeof info.ChartsLinkPath === 'string' ? info.ChartsLinkPath : '';
    const region = decodeURIComponent(path.split('/')[0] || '').trim();
    return region || String(icao || '').toUpperCase();
}

/** Every field in this field's published region that has a TWR frequency.
 *  The selected field comes first, the sibling fields follow alphabetically.
 *  No field from another region is ever included.
 */
export function towerFieldsFor(icao) {
    const code = String(icao || '').toUpperCase();
    const own = airportInfo[code];
    if (!own) return [];
    const region = airportRegion(code);
    const fields = [];
    for (const [fieldCode, info] of Object.entries(airportInfo || {})) {
        const upper = String(fieldCode || '').toUpperCase();
        if (upper !== code && airportRegion(upper) !== region) continue;
        const twr = validMhz(info && info.frequency ? info.frequency.TWR : null);
        if (!twr) continue;
        fields.push({ code: upper, mhz: twr });
    }
    fields.sort((a, b) => (a.code === code ? -1 : b.code === code ? 1 : a.code.localeCompare(b.code)));
    return fields;
}

function frequencyList(icao, info) {
    const freq = (info && info.frequency) || {};
    const out = [];
    const code = String(icao || '').toUpperCase();
    const centre = centreCodeForField(code) || code;
    const ctr = validMhz(freq.CTR);
    if (ctr) out.push({ key: 'CTR', label: FREQ_LABELS.CTR, code: centre, mhz: ctr });
    for (const field of towerFieldsFor(code)) {
        out.push({ key: 'TWR', label: FREQ_LABELS.TWR, code: field.code, mhz: field.mhz });
    }
    const gnd = validMhz(freq.GND);
    if (gnd) out.push({ key: 'GND', label: FREQ_LABELS.GND, code, mhz: gnd });
    // A frequency outside the three role codes (DEL, ATIS, APP, legacy keys)
    // is deliberately not shown: the role codes are the contract. The rows
    // are emitted in CTR, TWR, GND order (regional towers grouped under TWR).
    return FREQ_ORDER.flatMap((role) => out.filter((row) => row.key === role));
}

function onlineAt(controllers, icao, centre) {
    const codes = new Set([icao, centre].filter(Boolean));
    const list = [];
    for (const c of Array.isArray(controllers) ? controllers : []) {
        if (!c || !c.holder) continue;
        if (!codes.has(String(c.airport || '').toUpperCase())) continue;
        list.push({ position: String(c.position || '').toUpperCase(), holder: String(c.holder), airport: String(c.airport || '').toUpperCase() });
    }
    return list;
}

/**
 * Builds the complete overview model for one airport.
 * opts: { atis: raw published ATIS entry, controllers: array }
 */
export function airportOverview(icao, opts = {}) {
    const code = String(icao || '').toUpperCase();
    const info = airportInfo[code];
    if (!info) return null;
    const centre = centreCodeForField(code) || '';
    const entry = opts.atis && typeof opts.atis === 'object' ? opts.atis : null;
    const parsedAtis = entry ? parsePublishedAtis(entry) : null;
    const atisText = entry
        ? String(entry.content || (Array.isArray(entry.lines) ? entry.lines.join('\n') : '') || '')
        : '';
    const dep = parsedAtis && Array.isArray(parsedAtis.dep) ? parsedAtis.dep : [];
    const arr = parsedAtis && Array.isArray(parsedAtis.arr) ? parsedAtis.arr : [];
    const online = onlineAt(opts.controllers, code, centre);
    return {
        icao: code,
        name: String(info.name || code),
        fullName: String(info.fullName || info.name || code),
        centre,
        runways: runwayList(code, info),
        frequencies: frequencyList(code, info),
        airspace: [
            { key: 'CTR', label: 'Center', code: centre || '—' },
            { key: 'TWR', label: 'Tower', code },
            { key: 'GND', label: 'Ground', code },
        ],
        atis: {
            letter: entry ? String(entry.letter || '').trim().toUpperCase().slice(0, 1) : '',
            editor: entry ? String(entry.editor || '') : '',
            text: atisText,
        },
        activeRunways: { departure: dep, arrival: arr },
        online,
    };
}

// ---------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------
let panelEl = null;
let currentIcao = '';
let currentOpts = {};

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
}

function section(title, children) {
    const sec = el('section', 'apt-sec');
    const head = el('h3', 'apt-sec-title', title);
    sec.appendChild(head);
    for (const child of children) if (child) sec.appendChild(child);
    return sec;
}

function chipRow(items, className = 'apt-chip') {
    const row = el('div', 'apt-chips');
    if (!items.length) {
        row.appendChild(el('span', 'apt-empty', 'None published'));
        return row;
    }
    for (const item of items) row.appendChild(el('span', className, item));
    return row;
}

function renderPanel(model, opts) {
    if (!panelEl) return;
    const body = panelEl.querySelector('.apt-body');
    const title = panelEl.querySelector('.apt-title');
    const sub = panelEl.querySelector('.apt-sub');
    body.textContent = '';
    if (!model) {
        title.textContent = `${currentIcao || 'Airport'} — not in the network`;
        sub.textContent = 'This code is not one of the 20 published stations.';
        const foot = panelEl.querySelector('.apt-foot');
        if (foot) foot.textContent = '';
        return;
    }
    title.textContent = `${model.icao} · ${model.fullName}`;
    sub.textContent = `${model.name}${model.centre ? ` · ${model.centre} airspace` : ''}`;

    // Key facts strip
    const facts = el('div', 'apt-facts');
    const fact = (label, value) => {
        const box = el('div', 'apt-fact');
        box.appendChild(el('span', 'apt-fact-label', label));
        box.appendChild(el('strong', 'apt-fact-value', value));
        facts.appendChild(box);
    };
    fact('ICAO', model.icao);
    fact('Airspace', model.centre ? `${model.centre} CTR` : '—');
    fact('Runways', String(model.runways.length));
    fact('ATIS', model.atis.letter ? `Information ${model.atis.letter}` : 'Unavailable');
    body.appendChild(facts);

    body.appendChild(section('Runways', [
        (() => {
            const wrap = el('div', 'apt-runways');
            if (!model.runways.length) {
                wrap.appendChild(el('span', 'apt-empty', 'No runways published'));
                return wrap;
            }
            for (const rwy of model.runways) {
                const card = el('div', 'apt-rwy');
                card.appendChild(el('strong', 'apt-rwy-name', rwy.name));
                card.appendChild(el('span', 'apt-rwy-hdg', rwy.heading != null ? `${String(rwy.heading).padStart(3, '0')}°` : '—'));
                wrap.appendChild(card);
            }
            return wrap;
        })(),
    ]));

    const activeBits = [];
    if (model.activeRunways.departure.length) activeBits.push(`DEP RWY ${model.activeRunways.departure.join(' ')}`);
    if (model.activeRunways.arrival.length) activeBits.push(`ARR RWY ${model.activeRunways.arrival.join(' ')}`);
    body.appendChild(section('Active runways', [
        chipRow(activeBits, 'apt-chip apt-chip-active'),
    ]));

    body.appendChild(section('Airspace', [
        chipRow(model.airspace.map((a) => `${a.label} · ${a.code}`), 'apt-chip apt-chip-air'),
        model.online.length
            ? (() => {
                const list = el('ul', 'apt-online');
                for (const c of model.online) list.appendChild(el('li', '', `${c.airport} ${c.position} — ${c.holder}`));
                return list;
            })()
            : el('span', 'apt-empty', 'No controller online at this station right now'),
    ]));

    const posRow = el('div', 'apt-posture');
    for (const pos of [{ key: 'C', role: 'CTR', label: 'CTR' }, { key: 'T', role: 'TWR', label: 'Tower' }, { key: 'G', role: 'GND', label: 'Ground' }]) {
        const holders = model.online.filter((o) => o.position === pos.role).map((o) => o.holder);
        const chip = el('span', 'apt-pos-chip' + (holders.length ? ' is-on' : ''), pos.key);
        chip.dataset.position = pos.role;
        chip.title = `${pos.label}${pos.role === 'CTR' ? ' · ' + model.icao : ''} · ${holders.length ? holders.join(', ') : 'OFFLINE'}`;
        chip.setAttribute('aria-label', chip.title);
        posRow.appendChild(chip);
    }
    const atisChip = el('span', 'apt-pos-chip apt-pos-atis' + (model.atis.letter ? ' is-on' : ''), model.atis.letter || '–');
    atisChip.dataset.position = 'ATIS';
    atisChip.title = model.atis.letter ? `ATIS information ${model.atis.letter}` : 'ATIS information unavailable';
    atisChip.setAttribute('aria-label', atisChip.title);
    posRow.appendChild(atisChip);
    const posLegend = el('span', 'apt-posture-legend', 'Hover C for CTR, T for Tower, G for Ground, ATIS for the current information code.');
    body.appendChild(section('Positions', [posRow, posLegend]));

    body.appendChild(section('Frequencies', [
        (() => {
            const list = el('div', 'apt-freqs');
            if (!model.frequencies.length) {
                list.appendChild(el('span', 'apt-empty', 'No frequencies published'));
                return list;
            }
            for (const f of model.frequencies) {
                const row = el('div', 'apt-freq');
                row.appendChild(el('span', 'apt-freq-role', f.code ? `${f.label} · ${f.code}` : f.label));
                row.appendChild(el('strong', 'apt-freq-mhz', `${f.mhz} MHz`));
                list.appendChild(row);
            }
            return list;
        })(),
    ]));

    const atisNodes = [];
    if (model.atis.letter) {
        atisNodes.push(chipRow([`ATIS INFORMATION ${model.atis.letter}`], 'apt-chip apt-chip-atis'));
        if (model.atis.editor) atisNodes.push(el('span', 'apt-atis-editor', `Published by ${model.atis.editor}`));
    }
    const readBtn = el('button', 'apt-btn apt-read-atis', 'READ ATIS');
    readBtn.type = 'button';
    readBtn.disabled = !model.atis.letter;
    readBtn.title = model.atis.letter ? `Read ATIS information ${model.atis.letter} aloud` : 'No ATIS published';
    readBtn.addEventListener('click', () => {
        if (!model.atis.letter) return;
        window.dispatchEvent(new CustomEvent('atasoft:read-atis', {
            detail: { station: model.icao, letter: model.atis.letter, text: model.atis.text, editor: model.atis.editor },
        }));
    });
    atisNodes.push(el('pre', 'apt-atis-text', model.atis.text || 'No published ATIS report for this field.'));
    atisNodes.push(readBtn);
    body.appendChild(section('Current ATIS', atisNodes));

    const foot = panelEl.querySelector('.apt-foot');
    if (foot) {
        foot.textContent = '';
        const selectBtn = el('button', 'apt-btn', `Select ${model.icao}`);
        selectBtn.type = 'button';
        selectBtn.addEventListener('click', () => {
            if (typeof opts.onSelect === 'function') opts.onSelect(model.icao);
            closeAirportPanel();
        });
        const closeBtn = el('button', 'apt-btn apt-btn-ghost', 'Close');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', closeAirportPanel);
        foot.appendChild(closeBtn);
        foot.appendChild(selectBtn);
    }
}

function ensurePanel() {
    if (panelEl) return panelEl;
    panelEl = el('div', 'apt-overlay');
    panelEl.id = 'airport-panel';
    panelEl.setAttribute('hidden', '');
    const card = el('div', 'apt-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'apt-title');

    const head = el('header', 'apt-head');
    const brand = el('div', 'apt-brand');
    const icaoBadge = el('span', 'apt-badge', 'APT');
    const titles = el('div', 'apt-titles');
    const title = el('h2', 'apt-title', 'Airport');
    title.id = 'apt-title';
    const sub = el('p', 'apt-sub', '');
    titles.appendChild(title);
    titles.appendChild(sub);
    brand.appendChild(icaoBadge);
    brand.appendChild(titles);
    const x = el('button', 'apt-close', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close airport overview');
    x.addEventListener('click', closeAirportPanel);
    head.appendChild(brand);
    head.appendChild(x);

    const body = el('div', 'apt-body');
    const foot = el('footer', 'apt-foot');
    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(foot);
    panelEl.appendChild(card);
    panelEl.addEventListener('mousedown', (event) => {
        if (event.target === panelEl) closeAirportPanel();
    });
    document.body.appendChild(panelEl);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && panelEl && !panelEl.hasAttribute('hidden')) closeAirportPanel();
    });
    return panelEl;
}

export function openAirportPanel(icao, opts = {}) {
    if (typeof document === 'undefined') return null;
    ensurePanel();
    currentIcao = String(icao || '').toUpperCase();
    currentOpts = opts || {};
    panelEl.removeAttribute('hidden');
    panelEl.classList.add('is-open');
    renderPanel(airportOverview(currentIcao, currentOpts), currentOpts);
    const close = panelEl.querySelector('.apt-close');
    if (close) close.focus({ preventScroll: true });
    return panelEl;
}

/**
 * Redraws the open panel. Pass fresh `{ atis, controllers }` so the overview
 * follows the live roster and the current ATIS letter instead of the snapshot
 * taken when the panel was opened.
 */
export function refreshAirportPanel(fresh = {}) {
    if (!panelEl || panelEl.hasAttribute('hidden')) return;
    currentOpts = Object.assign({}, currentOpts, fresh || {});
    renderPanel(airportOverview(currentIcao, currentOpts), currentOpts);
}

export function closeAirportPanel() {
    if (!panelEl) return;
    panelEl.setAttribute('hidden', '');
    panelEl.classList.remove('is-open');
}

export function isAirportPanelOpen() {
    return Boolean(panelEl && !panelEl.hasAttribute('hidden'));
}

/** ICAO of the airport the open panel is showing ('' when closed). */
export function getAirportPanelCode() {
    return isAirportPanelOpen() ? currentIcao : '';
}
