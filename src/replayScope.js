/**
 * ATASOFT ATC24 Radar - replay on the live scope (v7.0.4).
 *
 * v6.1.8 replay drew a small standalone track inside its own dialog. This
 * module plays the recorded flight on the REAL radar map instead: the same
 * map, the same aircraft symbol language, a moving marker, a flown track and
 * an information panel built from the SAME cards the live index.php aircraft
 * panel uses (callsign header, type badge, photo, route, straight-line
 * progress, filed plan, instrument grid, altitude history).
 *
 * v7.0.4 adds the rest of the picture: every other aircraft recorded in the
 * same second is drawn around the replay aircraft, and the panel lists the
 * nearest ones with distance and bearing. That is what makes a replay useful
 * as evidence - not just where one aircraft was, but what the whole scope
 * looked like at that moment.
 *
 * The recorded x/y values are the scope's own position units (position.x,
 * position.y). The live map divides them by 100, so does this module.
 */

import { sampleAtTime, formatReplayClock, formatReplayStamp } from './replay.js?v=444292522';
import { resolvePlacements } from './labelDeconflict.js?v=444292522';
import { replayTimelineEvents, replayEventPercent } from './v101/events.js?v=444292522';
import { trailColorForAltitude, trailHistorySampleCount } from './radarCore.js?v=444292522';
import AircraftWikiMap from './data/AircraftWikiMap.js?v=444292522';
import AcftTypeMap from './data/AcftTypeMap.js?v=444292522';
import AircraftIconMap from './data/AircraftIconMap.js?v=444292522';
import { shapeForModel } from './data/AircraftShapes.js?v=444292522';
import AirportInfo from './data/AirportInfo.js?v=444292522';
import GroundOffsets from './data/GroundOffsets.js?v=444292522';
import AirlineMap from './data/AirlineMap.js?v=444292522';

const MAP_SCALE = 100;
const NM_TO_UNITS = 3307.14286 / 100;
const FOLLOW_RANGE_NM = 20;
// At the airport the runways and taxiways only read when the camera is close.
// Replay keeps the index scope's exact map layers, but tightens the follow
// range on the ground and on approach/final, when the pavement matters.
const GROUND_RANGE_NM = 3;
const APPROACH_RANGE_NM = 5;
const TYPE_CODES = new Map(Object.entries(AcftTypeMap));
const TYPE_MODEL_BY_CODE = new Map(Object.entries(AcftTypeMap)
    .map(([model, code]) => [String(code).toUpperCase(), model]));
const ICON_MAP = new Map(Object.entries(AircraftIconMap));
// The live scope draws every aircraft with this same glyph pipeline. Keep the
// symbol on screen at the same pixel size as the live scope at the same zoom.
const RADAR_GLYPH_SCALE = 0.85;
// Data blocks are a fixed number of screen pixels on the live scope
// (src/main.js: labelFontSize, LABEL_OFFSET_PX, LABEL_CLEARANCE_PX,
// LABEL_DROP_PX). Replay uses the same numbers, so a tag is the same size and
// sits the same distance from its symbol at every zoom level.
const LABEL_PX_FALLBACK = 12;
const LABEL_OFFSET_PX = 10;
const LABEL_CLEARANCE_PX = 6;
const LABEL_DROP_PX = 4;
// The live data block mounts a 26x17 px airline badge above its callsign
// (src/main.js: LABEL_BADGE_W_PX / LABEL_BADGE_H_PX / LABEL_BADGE_GAP_PX).
const LABEL_BADGE_W_PX = 26;
const LABEL_BADGE_H_PX = 17;
const LABEL_BADGE_GAP_PX = 2;
const LABEL_CALLSIGN_ASCENT_EM = 0.78;
const BADGE_RETRY_MS = 60000;
const badgeFailures = new Map();
// A busy second can contain the whole network. Only the aircraft in (or just
// outside) the current viewport are built; the panel still lists the nearest.
const TRAFFIC_MAX_ON_MAP = 160;
const GLYPH_STROKE_PX = 0.7;
const GLYPH_STROKE_COLOR = '#9a7412';
// ATASOFT v7.0.8: other traffic is no longer fetched as a per-second bracket
// (the answer arrived too late at 32x and the layer froze, then snapped). One
// request now brings every aircraft's own samples for a long window around the
// replay clock, and the player interpolates that absolute timeline on every
// frame. A late answer is still valid, a 10-second archive glides across its
// gaps, and the price is one request every few minutes of recording.
const TRAFFIC_WINDOW_SECONDS = 360;
const TRAFFIC_WINDOW_BUCKET = 180;
const TRAFFIC_WINDOW_BACK = 60;
// Ask for the next window while the current one still has this much replay
// time left, so a seek or a 120x run never catches the layer without data.
const TRAFFIC_WINDOW_PREFETCH = 120;
const TRAFFIC_REQUEST_MIN_MS = 120;
const TRAFFIC_CACHE_LIMIT = 4;
// Between two recordings an aircraft keeps its last course for a short while
// instead of freezing; after that it holds still until the archive says more.
const TRAFFIC_EXTRAPOLATE_SECONDS = 45;
const TRAFFIC_LIST_LIMIT = 10;
const EMPTY_FPL_VALUES = new Set(['', 'n/a', 'n.a.', 'na', 'none', 'nil', 'null', 'undefined', '-', '--', '---']);
const WIKI_TYPE_ALIASES = {
    A380: 'A388', A350: 'A359', A340: 'A343', A330: 'A333',
    A321: 'A320', A319: 'A320', A20N: 'A320', A21N: 'A320',
    B737: 'B738', B38M: 'B738', B39M: 'B738',
    B747: 'B744', B757: 'B752', B767: 'B763',
    B777: 'B77W', B787: 'B789',
};

// The archive stores the feed's model name when the flight has no FPL
// ("Boeing 737"), and the ICAO code when it has one ("B738"). Resolve both to
// the code the aircraft panel and the Wikipedia type map use.
function aircraftCode(flight) {
    const values = [flight && flight.aircraft, flight && flight.type];
    for (const value of values) {
        const raw = text(value).trim();
        if (TYPE_CODES.has(raw)) return TYPE_CODES.get(raw);
        if (/^[A-Z0-9]{2,5}$/.test(raw.toUpperCase())) return raw.toUpperCase();
    }
    return '';
}

function el(tag, className, html) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html !== undefined) node.innerHTML = html;
    return node;
}

function text(value) {
    return String(value === null || value === undefined ? '' : value);
}

function svgEl(tag, className) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (className) node.setAttribute('class', className);
    return node;
}

// The live scope owns the callsign/colour/logo rules; this asks it for the
// exact block values instead of re-deriving a second, drifting copy here. The
// bridge is optional so /replay still renders if main.js is not on the page.
function replayLabelMeta(id, info) {
    try {
        const bridge = window.ATC24RadarBridge;
        if (bridge && typeof bridge.getReplayLabel === 'function') {
            const meta = bridge.getReplayLabel(id, info);
            if (meta && typeof meta === 'object') return meta;
        }
    } catch (_) { /* the plain replay block is still readable */ }
    return null;
}

// Mounts/positions an airline logo on the inboard corner of a data block,
// using the same fixed screen size, cap-height clearance and side switching as
// src/main.js. A failed URL is held back for a minute instead of hammering the
// host on every zoom step.
function placeLabelBadge(badge, side, labelX, labelY, fontWorld, pxPerUnit, url) {
    if (!badge) return;
    const failedAt = url ? badgeFailures.get(url) : 0;
    if (!url || (failedAt && Date.now() - failedAt < BADGE_RETRY_MS)) {
        badge.setAttribute('display', 'none');
        return;
    }
    const width = LABEL_BADGE_W_PX / pxPerUnit;
    const height = LABEL_BADGE_H_PX / pxPerUnit;
    const x = side === 'end' ? labelX - width : labelX;
    const y = labelY - (LABEL_CALLSIGN_ASCENT_EM * fontWorld)
        - (LABEL_BADGE_GAP_PX / pxPerUnit) - height;
    badge.setAttribute('x', x.toFixed(3));
    badge.setAttribute('y', y.toFixed(3));
    badge.setAttribute('width', width.toFixed(3));
    badge.setAttribute('height', height.toFixed(3));
    badge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    if (badge.getAttribute('href') !== url) {
        badge.setAttribute('href', url);
        badge.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', url);
    }
    badge.setAttribute('display', 'block');
    badge.onerror = () => {
        badgeFailures.set(url, Date.now());
        badge.setAttribute('display', 'none');
    };
}

function escapeHtml(value) {
    return text(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fpField(value) {
    const raw = text(value).trim();
    return EMPTY_FPL_VALUES.has(raw.toLowerCase()) ? 'NONE' : raw;
}

function airportName(code) {
    const key = text(code).trim().toUpperCase();
    const entry = key ? AirportInfo[key] : null;
    return entry && entry.name ? entry.name : '';
}

function airportPoint(code) {
    const key = text(code).trim().toUpperCase();
    const entry = key ? GroundOffsets[key] : null;
    return entry && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.y))
        ? { x: Number(entry.x), y: Number(entry.y) }
        : null;
}

function airlineNameFor(liveCallsign) {
    const carrier = text(liveCallsign).split('-')[0].trim();
    return AirlineMap[carrier] || carrier || '';
}

function apiBase() {
    return String(window.ATASOFT_API_BASE || '');
}

/**
 * The live scope's aircraft drawing, not a replay-only marker: the same
 * AircraftShapes.js planform, normalisation transform, fill and hairline rim
 * main.js uses in getPlaneIcon(). This is deliberately a copy of that pipeline
 * rather than a clone of a live node: the live aircraft groups are hidden while
 * a replay is open, and a replay of a type that is not on the live scope still
 * has to draw its real planform.
 *
 * Returns the counter-scale group (class rs-symbol-scale, NOT the live
 * aircraft-symbol-scale the live wheel handler rescales) and the drawing's
 * half wingspan in map units at scale 1.
 */
function buildAircraftGlyph(typeValue, selected) {
    const rawModel = text(typeValue).trim();
    const code = aircraftCode({ aircraft: rawModel });
    const canonical = WIKI_TYPE_ALIASES[code] || code;
    const model = TYPE_MODEL_BY_CODE.get(canonical) || rawModel;
    const category = ICON_MAP.get(model) || ICON_MAP.get(rawModel) || canonical;
    const shape = shapeForModel(model, category);
    const symbol = svgEl('g', selected ? 'aircraft-symbol selected-aircraft' : 'aircraft-symbol');
    symbol.dataset.shape = shape && shape.code ? shape.code : 'REPLAY';
    if (shape && shape.transform) symbol.setAttribute('transform', shape.transform);
    const paths = shape && Array.isArray(shape.paths) ? shape.paths : [];
    const shapeClass = selected ? 'aircraft-plane-shape selected-aircraft' : 'aircraft-plane-shape';
    if (!paths.length) {
        const fallback = svgEl('path', shapeClass);
        fallback.setAttribute('d', 'M0 -15 L9 11 L0 5 L-9 11 Z');
        fallback.setAttribute('fill', (shape && shape.fill) || '#ffcc33');
        fallback.setAttribute('stroke', selected ? '#59e6ff' : GLYPH_STROKE_COLOR);
        fallback.setAttribute('stroke-width', selected ? '1.6px' : `${GLYPH_STROKE_PX}px`);
        fallback.setAttribute('vector-effect', 'non-scaling-stroke');
        symbol.appendChild(fallback);
    } else {
        for (const d of paths) {
            const path = svgEl('path', shapeClass);
            path.setAttribute('d', d);
            path.setAttribute('fill', shape.fill || '#ffcc33');
            path.setAttribute('fill-rule', 'nonzero');
            // Same two states the live scope draws: a normal target keeps the
            // thin dark rim, the selected/replayed aircraft the cyan one.
            path.setAttribute('stroke', selected ? '#59e6ff' : GLYPH_STROKE_COLOR);
            path.setAttribute('stroke-width', selected ? '1.6px' : `${GLYPH_STROKE_PX}px`);
            path.setAttribute('vector-effect', 'non-scaling-stroke');
            path.setAttribute('stroke-linejoin', 'round');
            symbol.appendChild(path);
        }
    }
    const scale = svgEl('g', 'rs-symbol-scale');
    scale.appendChild(symbol);
    return { scale, symbol, span: Number(shape && shape.span) || 8 };
}

/**
 * The scope's CURRENT pixels per map unit and the live label size. main.js
 * exposes these through the bridge; the width/viewBox ratio is the fallback
 * used by the scope itself (see mapPixelsPerUnit), so this works even when the
 * bridge is unavailable or the map has not been laid out yet.
 */
function scopeMetrics(mapSvg) {
    const box = mapSvg && mapSvg.viewBox ? mapSvg.viewBox.baseVal : null;
    const rect = mapSvg && typeof mapSvg.getBoundingClientRect === 'function'
        ? mapSvg.getBoundingClientRect()
        : null;
    const pxPerUnit = box && box.width > 0 && rect && rect.width > 0 ? rect.width / box.width : 0;
    let zoom = 1;
    let labelPx = LABEL_PX_FALLBACK;
    let fitWidth = 0;
    try {
        const bridge = window.ATC24RadarBridge;
        const metrics = bridge && typeof bridge.getScopeMetrics === 'function'
            ? bridge.getScopeMetrics()
            : null;
        if (metrics && Number(metrics.zoom) > 0) zoom = Number(metrics.zoom);
        if (metrics && Number(metrics.labelPx) > 0) labelPx = Number(metrics.labelPx);
        if (metrics && Number(metrics.fitWidth) > 0) fitWidth = Number(metrics.fitWidth);
    } catch (_) { /* the defaults above match the scope's own defaults */ }
    return { pxPerUnit, zoom, labelPx, fitWidth };
}

function normalizedPoints(points) {
    return (Array.isArray(points) ? points : [])
        .filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)) && Number.isFinite(Number(point.ts)))
        .map((point) => Object.assign({}, point, {
            x: Number(point.x) / MAP_SCALE,
            y: Number(point.y) / MAP_SCALE,
            alt: Number(point.alt || 0),
            gs: Number(point.gs || 0),
            hdg: Number(point.hdg || 0),
            spd: Number(point.spd || 0),
            fpm: Number(point.fpm || 0),
            ground: Boolean(Number(point.ground)),
            ts: Number(point.ts),
        }))
        .sort((a, b) => a.ts - b.ts);
}

/**
 * ATASOFT v7.0.5: the filed-plan state at one recorded second.
 *
 * The archive used to hand the player one plan for the whole recording
 * ("MAX(fpl)" across every row), so a flight that was NO FPL for its first
 * twenty minutes showed the plan it filed later over those earlier minutes.
 * Each point now carries its own fpl flag and callsign; this returns only what
 * was true at `index`. Route/rules/level are stored as 60-second checkpoints,
 * so the nearest earlier checkpoint of the same FPL period is used.
 *
 * Older recordings have no per-point flag. They fall back to the session
 * summary exactly as before, because their per-second state was never stored.
 */
function planStateAt(points, index, fallback, perPoint) {
    if (!perPoint) {
        const hasFpl = Boolean(Number(fallback && fallback.fpl))
            || Boolean(text(fallback && fallback.dep).trim()
                || text(fallback && fallback.arr).trim()
                || text(fallback && fallback.route).trim());
        return {
            hasFpl,
            callsign: hasFpl ? text(fallback && (fallback.fpl_callsign || fallback.displayCallsign || fallback.callsign)).trim() : '',
            dep: hasFpl ? text(fallback && fallback.dep).trim().toUpperCase() : '',
            arr: hasFpl ? text(fallback && fallback.arr).trim().toUpperCase() : '',
            route: hasFpl ? text(fallback && fallback.route).trim() : '',
            rules: hasFpl ? text(fallback && fallback.rules).trim() : '',
            level: hasFpl ? text(fallback && fallback.level).trim() : '',
        };
    }
    const at = Math.max(0, Math.min(points.length - 1, index));
    const point = points[at] || {};
    if (Number(point.fpl) !== 1) {
        return { hasFpl: false, callsign: '', dep: '', arr: '', route: '', rules: '', level: '' };
    }
    const state = {
        hasFpl: true,
        callsign: text(point.fpl_callsign).trim(),
        dep: text(point.dep).trim().toUpperCase(),
        arr: text(point.arr).trim().toUpperCase(),
        route: '',
        rules: '',
        level: '',
    };
    // Walk backwards only while the aircraft still had a filed plan. Crossing
    // a NO-FPL sample stops the search, so the next flight's later plan can
    // never be read back into an earlier second.
    for (const field of ['callsign', 'dep', 'arr', 'route', 'rules', 'level']) {
        if (state[field]) continue;
        for (let i = at; i >= 0; i -= 1) {
            if (Number(points[i].fpl) !== 1) break;
            const value = text(points[i][field]).trim();
            if (value) {
                state[field] = field === 'dep' || field === 'arr' ? value.toUpperCase() : value;
                break;
            }
        }
    }
    return state;
}

function pathFor(points) {
    return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ');
}

function boundsOf(points) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
        if (point.x < minX) minX = point.x;
        if (point.x > maxX) maxX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.y > maxY) maxY = point.y;
    }
    if (!Number.isFinite(minX)) {
        return { minX: -20, maxX: 20, minY: -20, maxY: 20, width: 40, height: 40 };
    }
    const padX = Math.max(2, (maxX - minX) * 0.12);
    const padY = Math.max(2, (maxY - minY) * 0.12);
    return {
        minX: minX - padX,
        maxX: maxX + padX,
        minY: minY - padY,
        maxY: maxY + padY,
        width: Math.max(8, maxX - minX + padX * 2),
        height: Math.max(8, maxY - minY + padY * 2),
    };
}

function waitForMap() {
    return new Promise((resolve) => {
        const found = document.getElementById('map-svg');
        if (found) {
            resolve(found);
            return;
        }
        let tries = 0;
        const timer = window.setInterval(() => {
            const svg = document.getElementById('map-svg');
            tries += 1;
            if (svg || tries > 80) {
                window.clearInterval(timer);
                resolve(svg || null);
            }
        }, 100);
    });
}

async function loadAircraftImage(flight) {
    const code = aircraftCode(flight);
    // The admin image library is read through a signed-in endpoint. A shared
    // replay is a guest page, so it goes straight to the public type photo
    // instead of collecting a 401 here.
    const guest = typeof window !== 'undefined' && window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest;
    if (!guest) {
        try {
            const response = await fetch('/aircraft-images.php', { credentials: 'same-origin', cache: 'no-store' });
            if (response.ok) {
                const data = await response.json();
                const entries = Array.isArray(data && data.entries) ? data.entries : [];
                const models = [code, WIKI_TYPE_ALIASES[code], text(flight.aircraft), text(flight.type)]
                    .map((value) => value.toUpperCase())
                    .filter(Boolean);
                const photoCallsign = text(flight.displayCallsign || flight.callsign).toUpperCase();
                const prefix = photoCallsign.replace(/[^A-Z0-9]/g, '').slice(0, 3);
                const byModel = entries.find((entry) => models.includes(text(entry.model).toUpperCase()));
                if (byModel) return byModel;
                const byAirline = entries.find((entry) => {
                    const airline = text(entry.airline).toUpperCase();
                    return !text(entry.model) && (airline === prefix || (airline.length > 2 && photoCallsign.startsWith(airline)));
                });
                if (byAirline) return byAirline;
            }
        } catch (_) { /* fall through to the type photo */ }
    }

    // The admin library is intentionally small. If it has no image, use the
    // same Wikipedia type photo the live aircraft panel uses, so a replay still
    // shows the aircraft rather than an empty box.
    const wikiTitle = AircraftWikiMap[code] || AircraftWikiMap[WIKI_TYPE_ALIASES[code] || ''];
    if (!wikiTitle) return null;
    try {
        const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
        if (!response.ok) return null;
        const data = await response.json();
        const url = (data.thumbnail && data.thumbnail.source) || (data.originalimage && data.originalimage.source) || '';
        if (!url) return null;
        return { url, credit: text(data.title || wikiTitle).replace(/_/g, ' ') };
    } catch (_) {
        return null;
    }
}

function buildFplCard(flight, player) {
    const hasFpl = Boolean(Number(flight.fpl))
        || Boolean(text(flight.dep).trim() || text(flight.arr).trim() || text(flight.route).trim());
    if (!hasFpl) {
        return `
            <div class="fp-no-plan">
                <span class="fp-no-plan-title">NO FILED FLIGHT PLAN</span>
                <span>This recording has no filed route. Position, heading and both speeds are still recorded every second.</span>
            </div>`;
    }
    const status = text(flight.status).trim();
    return `
        <div class="fp-summary">
            <div class="fp-summary-head">
                <span class="fp-summary-title">FILED FLIGHT PLAN</span>
                <span class="fp-badge-row">
                    <span class="fp-badge">${escapeHtml(fpField(flight.rules))}</span>
                    <span class="fp-badge fp-badge-fl">${escapeHtml(fpField(flight.level))}</span>
                </span>
            </div>
            <div class="fp-route-row">
                <span class="fp-route-label">ROUTE</span>
                <span class="fp-route-val">${escapeHtml(fpField(flight.route))}</span>
            </div>
            <div class="fp-meta-row">
                ${status ? `<span>Status <b>${escapeHtml(status)}</b></span>` : ''}
                <span>ETA <b data-rs-eta>&mdash;</b></span>
                ${player ? `<span>Pilot <b>${escapeHtml(player)}</b></span>` : ''}
            </div>
        </div>`;
}

/**
 * Start playing a recorded flight on #map-svg.
 *
 * @param {{callsign:string, displayCallsign?:string, points:Array<object>, aircraft?:string, player?:string, dep?:string, arr?:string, fpl?:number, status?:string, wind?:string, emergency?:number, route?:string, rules?:string, level?:string}} flight
 * @returns {Promise<object|null>} controller with destroy(), or null when the map is missing
 */
export async function startReplayScope(flight) {
    if (!flight || !Array.isArray(flight.points)) return null;
    const points = normalizedPoints(flight.points);
    if (points.length < 2) return null;

    stopReplayScope();
    const mapSvg = await waitForMap();
    if (!mapSvg) return null;

    // `callsign` is the archive key (the game's name); `displayCallsign` is the
    // callsign ATC filed and is what the panel, map label and share link use.
    const liveCallsign = text(flight.callsign || 'REPLAY').toUpperCase();
    // New recordings carry the FPL flag on every second. Old ones do not, and
    // keep the session-level summary they were recorded with.
    const pointsCarryFpl = points.some((point) => Object.prototype.hasOwnProperty.call(point, 'fpl'));
    const initialPlan = planStateAt(points, 0, flight, pointsCarryFpl);
    // At the first recorded second a NO-FPL aircraft is labelled by its game
    // callsign, not by a plan it filed later.
    const callsign = initialPlan.hasFpl
        ? text(initialPlan.callsign || flight.displayCallsign || liveCallsign)
        : liveCallsign;
    const playerName = text(flight.player || '').trim();
    const duration = Math.max(1, points[points.length - 1].ts - points[0].ts);
    const startTs = points[0].ts;
    const bounds = boundsOf(points);
    const viewBox = mapSvg.viewBox.baseVal;
    const originalViewBox = { x: viewBox.x, y: viewBox.y, width: viewBox.width, height: viewBox.height };
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    layer.setAttribute('id', 'replay-scope-layer');
    layer.innerHTML = `
        <path class="rs-track" fill="none"></path>
        <path class="rs-track-done" fill="none"></path>
        <path class="rs-track-done-tail" fill="none"></path>
    `;
    // Other aircraft at the same recorded second sit above the track and below
    // the replay aircraft, exactly like live traffic under a selected symbol.
    const trafficLayer = svgEl('g', 'rs-traffic-layer');
    layer.appendChild(trafficLayer);
    const plane = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    plane.setAttribute('class', 'rs-plane');
    const planeSymbol = buildAircraftGlyph(flight.aircraft || flight.type || '', true);
    // A soft ring behind the selected glyph is the one replay-only mark: without
    // it a yellow planform among yellow traffic is hard to pick out even with
    // the same cyan selection rim the live scope gives a chosen aircraft.
    const planeGlow = svgEl('circle', 'rs-plane-glow');
    planeGlow.setAttribute('r', '0');
    plane.appendChild(planeGlow);
    plane.appendChild(planeSymbol.scale);
    layer.appendChild(plane);
    const connector = svgEl('line', 'rs-label-connector');
    layer.appendChild(connector);
    // The airline badge is part of the block, exactly like the live tag: it
    // sits above the callsign on the corner nearest the aircraft. It is a
    // sibling image, not part of the text, so the halo and the line layout do
    // not change when it appears.
    const labelBadge = svgEl('image', 'rs-label-badge');
    labelBadge.setAttribute('display', 'none');
    labelBadge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    labelBadge.setAttribute('referrerpolicy', 'no-referrer');
    layer.appendChild(labelBadge);
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('class', 'rs-label');
    label.setAttribute('text-anchor', 'start');
    const labelLines = [0, 1, 2].map(() => {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        label.appendChild(line);
        return line;
    });
    layer.appendChild(label);
    mapSvg.appendChild(layer);

    // GROUND.svg charts are mounted asynchronously and live aircraft groups are
    // appended by the feed. Both can land on top of the replay layer after the
    // last frame (especially while paused), which is what hid the aircraft
    // symbol. Keep the layer last whenever the map's children change.
    const layerObserver = new MutationObserver(() => {
        if (layer.nextSibling) mapSvg.appendChild(layer);
    });
    layerObserver.observe(mapSvg, { childList: true });
    document.body.classList.add('replay-scope-mode');
    try {
        if (window.ATC24RadarBridge && typeof window.ATC24RadarBridge.setReplayMode === 'function') {
            window.ATC24RadarBridge.setReplayMode(true);
        }
    } catch (_) { /* the map still works without the bridge */ }

    const track = layer.querySelector('.rs-track');
    const done = layer.querySelector('.rs-track-done');
    const doneTail = layer.querySelector('.rs-track-done-tail');
    const symbolScaleEl = planeSymbol.scale;
    // The width the scope shows at zoom 1. Live glyph scale is
    // RADAR_GLYPH_SCALE * (viewBox.width / fittedWidth); knowing the fitted
    // width is what lets a replay symbol be exactly the same number of screen
    // pixels as a live one at every zoom, including after the live wheel has
    // changed the viewBox. currentZoom is the exact factor (see main.js); the
    // live glyph scale is the fallback when the bridge is unavailable.
    const startMetrics = scopeMetrics(mapSvg);
    const fittedWidth = (() => {
        const width = mapSvg.viewBox.baseVal.width;
        if (startMetrics.fitWidth > 0) return startMetrics.fitWidth;
        if (startMetrics.zoom > 0) return width / startMetrics.zoom;
        const liveScale = Number(document.querySelector('#map-svg .aircraft-symbol-scale')?.dataset.scale);
        if (liveScale > 0) return width * (RADAR_GLYPH_SCALE / liveScale);
        return width;
    })();
    const labelPx = startMetrics.labelPx || LABEL_PX_FALLBACK;
    track.setAttribute('d', pathFor(points));

    const typeLabel = text(aircraftCode(flight) || flight.aircraft || '—');
    let depCode = initialPlan.dep;
    let arrCode = initialPlan.arr;
    let depName = airportName(depCode);
    let arrName = airportName(arrCode);
    const airline = airlineNameFor(liveCallsign);
    // One shape for the live-label bridge: the map block, the panel logo and
    // the callsign colour all read from this, so they can never disagree. It is
    // rebuilt from the plan state on screen, never from the end of the flight.
    function replayInfoFor(plan) {
        return {
            aircraftType: text(flight.aircraft || flight.type || ''),
            flightPlan: plan.hasFpl ? {
                callsign: plan.callsign || callsign,
                departing: plan.dep,
                arriving: plan.arr,
                flightrules: plan.rules,
            } : null,
        };
    }
    const initialInGame = initialPlan.hasFpl
        && liveCallsign.toUpperCase() !== text(initialPlan.callsign || callsign).toUpperCase();
    const inGameNote = initialInGame ? `IN-GAME ${liveCallsign}` : '';

    const ui = el('div', 'replay-scope-ui');
    ui.innerHTML = `
        <section class="rs-panel" aria-label="Replay aircraft">
            <header class="rs-panel-head">
                <span class="rs-kicker">REPLAY &middot; <span data-rs-mode>AIRBORNE</span></span>
                <span class="rs-clock" data-rs-clock>--:--:--Z</span>
            </header>
            <div class="rs-photo" data-rs-photo>
                <div class="rs-photo-empty"><span>${escapeHtml(typeLabel)}</span></div>
            </div>
            <div class="rs-identity">
                <div class="rs-identity-head">
                    <span class="rs-airline-logo" data-rs-logo hidden><img data-rs-logo-img alt="" referrerpolicy="no-referrer"></span>
                    <div class="rs-identity-main">
                        <strong class="rs-callsign" data-rs-callsign>${escapeHtml(callsign)}</strong>
                        <div class="rs-identity-sub">
                            <span class="rs-type-badge" data-rs-type>${escapeHtml(typeLabel)}</span>
                            <span class="rs-airline" data-rs-airline>${escapeHtml(airline)}</span>
                        </div>
                    </div>
                </div>
                <div class="rs-player" data-rs-player>${playerName ? 'PILOT &middot; ' + escapeHtml(playerName) : ''}</div>
                <div class="rs-ingame" data-rs-ingame${inGameNote ? '' : ' hidden'}>${escapeHtml(inGameNote)}</div>
            </div>
            <div class="rs-route">
                <div>
                    <span>FROM</span>
                    <b data-rs-dep>${escapeHtml(depCode || '----')}</b>
                    <small data-rs-dep-name>${escapeHtml(depName || 'No filed departure')}</small>
                </div>
                <div>
                    <span>TO</span>
                    <b data-rs-arr>${escapeHtml(arrCode || '----')}</b>
                    <small data-rs-arr-name>${escapeHtml(arrName || 'No filed arrival')}</small>
                </div>
            </div>
            <div class="rs-route-progress" data-rs-progress hidden>
                <div class="route-progress-head" data-rs-progress-head></div>
                <div class="route-progress-track">
                    <div class="route-progress-fill" data-rs-progress-fill></div>
                    <div class="route-progress-plane" data-rs-progress-plane>
                        <span class="route-progress-plane-glyph" role="img" aria-label="aircraft position on the route">✈︎</span>
                    </div>
                </div>
                <div class="route-progress-meta">
                    <span class="route-progress-eta" data-rs-progress-eta></span>
                    <span class="route-progress-flown" data-rs-progress-flown></span>
                    <span class="route-progress-remain" data-rs-progress-remain></span>
                </div>
            </div>
            <div data-rs-fpl-card></div>
            <div class="ac-data-grid rs-data-grid">
                <div class="ac-data-cell">
                    <span class="ac-data-label">ALT</span>
                    <span class="ac-data-value"><span data-rs-alt>0</span><small>ft</small></span>
                </div>
                <div class="ac-data-cell">
                    <span class="ac-data-label">HDG</span>
                    <span class="ac-data-value"><span data-rs-hdg>000</span><small>°</small></span>
                </div>
                <div class="ac-data-cell">
                    <span class="ac-data-label">SPD</span>
                    <span class="ac-data-value"><span data-rs-spd>0</span><small>kt</small></span>
                </div>
                <div class="ac-data-cell">
                    <span class="ac-data-label">GS</span>
                    <span class="ac-data-value"><span data-rs-gs>0</span><small>kt</small></span>
                </div>
                <div class="ac-data-cell">
                    <span class="ac-data-label">V/S</span>
                    <span class="ac-data-value" data-rs-fpm-wrap><span data-rs-fpm>0</span><small>fpm</small></span>
                </div>
                <div class="ac-data-cell ac-data-cell-wide">
                    <span class="ac-data-label">WIND &middot; ACFT</span>
                    <span class="ac-data-value" data-rs-wind>&mdash;</span>
                </div>
            </div>
            <div class="rs-alt-history" data-rs-alt-history></div>
            <div class="rs-state-row">
                <span class="rs-state" data-rs-state>AIRBORNE</span>
                <span class="rs-emergency" data-rs-emergency hidden>EMERGENCY</span>
            </div>
            <div class="rs-traffic">
                <div class="rs-traffic-head">
                    <span>OTHER TRAFFIC &middot; AT THIS SECOND</span>
                    <small data-rs-traffic-stamp>&mdash;</small>
                </div>
                <ul class="rs-traffic-list" data-rs-traffic-list>
                    <li class="rs-traffic-empty">Loading the recorded snapshot&hellip;</li>
                </ul>
            </div>
            <footer class="rs-panel-foot">
                <span data-rs-stamp>&mdash;</span>
                <span>/ ${formatReplayClock(duration)}</span>
            </footer>
        </section>
        <div class="rs-bar" role="group" aria-label="Replay controls">
            <button type="button" class="rs-play" aria-label="Play or pause replay">❚❚</button>
            <input class="rs-scrub" type="range" min="0" max="1000" value="0" step="1" aria-label="Replay timeline">
            <span class="rs-elapsed">0:00</span>
            <div class="rs-speeds">
                <button type="button" data-speed="1">1×</button>
                <button type="button" data-speed="8">8×</button>
                <button type="button" data-speed="32" class="is-on">32×</button>
                <button type="button" data-speed="120">120×</button>
            </div>
            <button type="button" class="rs-fit" aria-pressed="false">Fit route</button>
            <button type="button" class="rs-share" title="Copy a link to this flight using its filed callsign">Share</button>
            <button type="button" class="rs-close" aria-label="Close replay">✕</button>
        </div>
    `;
    document.body.appendChild(ui);

    const panel = ui.querySelector('.rs-panel');
    const panelLogoBox = ui.querySelector('[data-rs-logo]');
    const panelLogoImg = ui.querySelector('[data-rs-logo-img]');
    let panelLogoUrl = '';
    const photoBox = ui.querySelector('[data-rs-photo]');
    const playerEl = ui.querySelector('[data-rs-player]');
    const callsignEl = ui.querySelector('[data-rs-callsign]');
    const depEl = ui.querySelector('[data-rs-dep]');
    const arrEl = ui.querySelector('[data-rs-arr]');
    const depNameEl = ui.querySelector('[data-rs-dep-name]');
    const arrNameEl = ui.querySelector('[data-rs-arr-name]');
    const inGameEl = ui.querySelector('[data-rs-ingame]');
    const altEl = ui.querySelector('[data-rs-alt]');
    const gsEl = ui.querySelector('[data-rs-gs]');
    const spdEl = ui.querySelector('[data-rs-spd]');
    const hdgEl = ui.querySelector('[data-rs-hdg]');
    const fpmEl = ui.querySelector('[data-rs-fpm]');
    const fpmWrap = ui.querySelector('[data-rs-fpm-wrap]');
    const windEl = ui.querySelector('[data-rs-wind]');
    const stateEl = ui.querySelector('[data-rs-state]');
    const modeEl = ui.querySelector('[data-rs-mode]');
    const emergencyEl = ui.querySelector('[data-rs-emergency]');
    const clockEl = ui.querySelector('[data-rs-clock]');
    const stampEl = ui.querySelector('[data-rs-stamp]');
    const progressEl = ui.querySelector('[data-rs-progress]');
    const progressHead = ui.querySelector('[data-rs-progress-head]');
    const progressFill = ui.querySelector('[data-rs-progress-fill]');
    const progressPlane = ui.querySelector('[data-rs-progress-plane]');
    const progressEta = ui.querySelector('[data-rs-progress-eta]');
    const progressFlown = ui.querySelector('[data-rs-progress-flown]');
    const progressRemain = ui.querySelector('[data-rs-progress-remain]');
    const altHistoryEl = ui.querySelector('[data-rs-alt-history]');
    const trafficStampEl = ui.querySelector('[data-rs-traffic-stamp]');
    const trafficListEl = ui.querySelector('[data-rs-traffic-list]');
    const playBtn = ui.querySelector('.rs-play');
    const scrub = ui.querySelector('.rs-scrub');
    const barEl = ui.querySelector('.rs-bar');
    if (barEl) barEl.style.position = 'relative';
    const eventStrip = document.createElement('div');
    eventStrip.className = 'rs-v101-events';
    eventStrip.style.cssText = 'position:absolute;height:8px;pointer-events:none;display:none;z-index:6;';
    (barEl || ui).appendChild(eventStrip);
    let timelineEventKey = '';
    const elapsedEl = ui.querySelector('.rs-elapsed');
    const fitBtn = ui.querySelector('.rs-fit');
    const shareBtn = ui.querySelector('.rs-share');

    // The same cards the live panel uses: filed plan, then instrument grid.
    const fplCard = ui.querySelector('[data-rs-fpl-card]');
    const planCardView = (plan) => ({
        fpl: plan.hasFpl ? 1 : 0,
        dep: plan.dep,
        arr: plan.arr,
        route: plan.route,
        rules: plan.rules,
        level: plan.level,
        status: text(flight.status),
    });
    fplCard.innerHTML = buildFplCard(planCardView(initialPlan), playerName);
    let etaEl = fplCard.querySelector('[data-rs-eta]');

    // Wind comes from the recorded sample; it is labelled ACFT because a field
    // reading at the airport of the moment is not stored with the flight.
    const windText = text(flight.wind).trim();
    windEl.textContent = windText || '—';
    if (Number(flight.emergency)) emergencyEl.hidden = false;

    // The toolbar wraps to two rows on narrow screens; keep the panel under its
    // real bottom edge instead of a guessed offset that covers the buttons.
    function placePanel() {
        const bar = document.getElementById('top-bar');
        if (!bar || window.innerWidth <= 900) {
            panel.style.removeProperty('top');
            return;
        }
        panel.style.top = `${Math.round(bar.getBoundingClientRect().bottom + 12)}px`;
    }
    placePanel();
    window.addEventListener('resize', placePanel);

    loadAircraftImage(flight).then((entry) => {
        if (!entry || !entry.url) return;
        const img = new Image();
        img.alt = text(aircraftCode(flight) || flight.aircraft || callsign);
        img.referrerPolicy = 'no-referrer';
        img.onload = () => {
            photoBox.innerHTML = '';
            photoBox.appendChild(img);
            if (entry.credit) {
                const credit = el('span', 'rs-photo-credit', escapeHtml(entry.credit));
                photoBox.appendChild(credit);
            }
        };
        img.src = entry.url;
    });

    /* ---------------------------------------------------------------------
     * Traffic at the recorded second
     * ------------------------------------------------------------------ */

    const trafficNodes = new Map();
    const trafficWindows = new Map();
    let trafficSeries = new Map();
    let trafficWindowFrom = 0;
    let trafficWindowTo = 0;
    let trafficStampTs = 0;
    let focusedTraffic = '';
    let trafficListKey = '';
    let trafficLabelKey = '';
    let trafficRequest = null;
    let trafficRequestedAt = 0;
    let trafficRepaint = 0;

    /**
     * ATASOFT v7.0.8: the window every replay second belongs to. Buckets on a
     * fixed grid so the next window overlaps the current one instead of leaving
     * a seam: a 120x replay crosses the edge in under two seconds and must find
     * the next samples already loaded.
     */
    function trafficWindowFor(ts) {
        const base = Math.floor(ts / TRAFFIC_WINDOW_BUCKET) * TRAFFIC_WINDOW_BUCKET;
        const from = base - TRAFFIC_WINDOW_BACK;
        return {
            key: `${from}-${from + TRAFFIC_WINDOW_SECONDS}`,
            from,
            to: from + TRAFFIC_WINDOW_SECONDS,
        };
    }

    /**
     * Installs one window of absolute samples. The samples keep real timestamps,
     * so an answer that arrives late is still the right picture for the second it
     * describes - unlike the old bracket, which was thrown away once the replay
     * had moved more than a few seconds past it (the freeze-then-snap the ghost
     * layer showed at 32x).
     */
    function applyTrafficWindow(payload) {
        const series = new Map();
        for (const entry of (payload.series || [])) {
            if (!entry || !entry.callsign || !Array.isArray(entry.samples)) continue;
            const samples = entry.samples
                .filter((sample) => Array.isArray(sample) && sample.length >= 6 && Number.isFinite(Number(sample[0])))
                .map((sample) => ({
                    ts: Number(sample[0]),
                    x: Number(sample[1]) || 0,
                    y: Number(sample[2]) || 0,
                    alt: Number(sample[3]) || 0,
                    gs: Number(sample[4]) || 0,
                    hdg: Number(sample[5]) || 0,
                    ground: Boolean(Number(sample[6])),
                }))
                .sort((a, b) => a.ts - b.ts);
            if (!samples.length) continue;
            series.set(String(entry.callsign).toUpperCase(), {
                callsign: String(entry.callsign),
                aircraft: text(entry.aircraft),
                player: text(entry.player),
                dep: text(entry.dep),
                arr: text(entry.arr),
                fpl: Number(entry.fpl) || 0,
                fpl_callsign: text(entry.fpl_callsign),
                status: text(entry.status),
                emergency: Number(entry.emergency) || 0,
                samples,
            });
        }
        // Merge, never replace. A window that begins after a hole in the
        // archive (the recorder was closed, or an old build wrote 10s points)
        // would otherwise leave every ghost with no sample at the replay clock,
        // so the whole layer vanished until the clock reached the next one.
        // Keeping the previous window's tail lets sampleSeriesAt glide across
        // that hole continuously.
        const merged = new Map(trafficSeries);
        for (const [key, entry] of series) {
            const previous = merged.get(key);
            if (!previous) {
                merged.set(key, entry);
                continue;
            }
            const byTs = new Map();
            for (const sample of previous.samples) byTs.set(sample.ts, sample);
            for (const sample of entry.samples) byTs.set(sample.ts, sample);
            merged.set(key, Object.assign({}, previous, entry, {
                samples: [...byTs.values()].sort((a, b) => a.ts - b.ts),
            }));
        }
        // Bound what is kept to the part of the timeline this replay can still
        // use, so a long flight or a seek cannot grow the map without limit.
        const at = startTs + cursor;
        const keepFrom = at - TRAFFIC_WINDOW_SECONDS;
        const keepTo = at + TRAFFIC_WINDOW_SECONDS;
        for (const [key, entry] of merged) {
            const kept = entry.samples.filter((sample) => sample.ts >= keepFrom && sample.ts <= keepTo);
            if (kept.length) entry.samples = kept;
            else merged.delete(key);
        }
        trafficSeries = merged;
        trafficWindowFrom = Number(payload.from) || 0;
        trafficWindowTo = Number(payload.to) || 0;
        trafficListKey = '';
        trafficLabelKey = '';
        // A paused replay can have no next frame to pick the answer up; repaint
        // once when it lands so the layer is never left on the old window.
        if (!playing && !trafficRepaint) {
            trafficRepaint = window.requestAnimationFrame(() => {
                trafficRepaint = 0;
                if (!playing) paint();
            });
        }
    }

    function ensureTraffic(ts) {
        const second = Math.floor(Number(ts) || 0);
        if (!(second > 0)) return;
        // The loaded window still covers the clock with replay time to spare:
        // no request, and no waiting on the network either.
        if (trafficWindowFrom > 0
            && second >= trafficWindowFrom
            && second <= trafficWindowTo - TRAFFIC_WINDOW_PREFETCH) {
            return;
        }
        const windowInfo = trafficWindowFor(second);
        const cached = trafficWindows.get(windowInfo.key);
        if (cached) {
            if (second >= cached.from && second <= cached.to) {
                applyTrafficWindow(cached);
            } else {
                // A seek landed outside a stashed answer; ask for the window
                // that really contains this second instead of reusing it.
                trafficWindows.delete(windowInfo.key);
            }
            return;
        }
        const now = Date.now();
        if (trafficRequest || now - trafficRequestedAt < TRAFFIC_REQUEST_MIN_MS) return;
        trafficRequestedAt = now;
        const controller = new AbortController();
        trafficRequest = controller;
        // The callsign is the public share this replay is playing; the server
        // uses it to allow a guest's surrounding-traffic read only for that
        // shared flight, instead of any second in the archive.
        fetch(`${apiBase()}/api-replay?traffic=${windowInfo.from}&to=${windowInfo.to}&call=${encodeURIComponent(liveCallsign)}&exclude=${encodeURIComponent(liveCallsign)}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
        })
            .then((response) => (response.ok ? response.json() : null))
            .then((data) => {
                if (!data || !data.ok || !Array.isArray(data.series)) return;
                const payload = {
                    from: Number(data.from) || windowInfo.from,
                    to: Number(data.to) || windowInfo.to,
                    series: data.series,
                };
                trafficWindows.set(windowInfo.key, payload);
                if (trafficWindows.size > TRAFFIC_CACHE_LIMIT) {
                    trafficWindows.delete(trafficWindows.keys().next().value);
                }
                // Absolute timestamps make a late answer safe; only avoid
                // blanking the layer when the replay has already left it.
                const at = Math.floor(startTs + cursor);
                if (at >= payload.from && at <= payload.to) applyTrafficWindow(payload);
            })
            .catch(() => { /* the next paint retries */ })
            .finally(() => {
                if (trafficRequest === controller) trafficRequest = null;
            });
    }

    function lerpHeading(from, to, t) {
        const diff = ((to - from + 540) % 360) - 180;
        return (from + diff * t + 360) % 360;
    }

    /**
     * One aircraft at an exact replay time from its own recorded samples. This
     * is the same linear read the selected flight uses, so the ghost layer is
     * smooth to the frame at 1x, 8x, 32x and 120x, and a gap in the archive is
     * crossed continuously instead of by a jump.
     */
    function sampleSeriesAt(samples, atTs) {
        const count = samples.length;
        if (!count) return null;
        const first = samples[0];
        const last = samples[count - 1];
        if (atTs < first.ts) return null;
        if (atTs >= last.ts) {
            const after = atTs - last.ts;
            if (after > TRAFFIC_EXTRAPOLATE_SECONDS || count < 2) return last;
            const previous = samples[count - 2];
            const span = last.ts - previous.ts;
            if (!(span > 0)) return last;
            const duration = Math.min(after, TRAFFIC_EXTRAPOLATE_SECONDS);
            const mix = (from, to) => from + ((to - from) / span) * duration;
            return {
                x: mix(previous.x, last.x),
                y: mix(previous.y, last.y),
                alt: mix(previous.alt, last.alt),
                gs: mix(previous.gs, last.gs),
                hdg: lerpHeading(previous.hdg, last.hdg, duration / span),
                ground: last.ground,
            };
        }
        let low = 0;
        let high = count - 1;
        while (low + 1 < high) {
            const mid = (low + high) >> 1;
            if (samples[mid].ts <= atTs) low = mid;
            else high = mid;
        }
        const a = samples[low];
        const b = samples[high];
        const span = b.ts - a.ts;
        const t = span > 0 ? Math.max(0, Math.min(1, (atTs - a.ts) / span)) : 0;
        const mix = (from, to) => from + (to - from) * t;
        return {
            x: mix(a.x, b.x),
            y: mix(a.y, b.y),
            alt: mix(a.alt, b.alt),
            gs: mix(a.gs, b.gs),
            hdg: lerpHeading(a.hdg, b.hdg, t),
            ground: a.ground,
        };
    }

    /**
     * Every other aircraft at the replay clock, from the absolute window. No
     * request timing is involved in where an aircraft is drawn.
     */
    function interpolatedTraffic(atTs) {
        const out = new Map();
        for (const [key, entry] of trafficSeries) {
            const sample = sampleSeriesAt(entry.samples, atTs);
            if (!sample) continue;
            out.set(key, {
                callsign: entry.callsign,
                aircraft: entry.aircraft,
                player: entry.player,
                dep: entry.dep,
                arr: entry.arr,
                fpl: entry.fpl,
                fpl_callsign: entry.fpl_callsign,
                status: entry.status,
                emergency: entry.emergency,
                ground: sample.ground ? 1 : 0,
                x: sample.x,
                y: sample.y,
                alt: Math.round(sample.alt),
                gs: Math.round(sample.gs),
                hdg: ((Math.round(sample.hdg) % 360) + 360) % 360,
            });
        }
        return out;
    }

    function trafficDistance(row, at) {
        const x = Number(row.x) / MAP_SCALE;
        const y = Number(row.y) / MAP_SCALE;
        const dx = x - at.x;
        const dy = y - at.y;
        const nm = Math.hypot(dx, dy) / NM_TO_UNITS;
        const bearing = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
        return { nm, bearing };
    }

    function updateTrafficList(ghosts, at) {
        // Four rebuilds a second are plenty for distances that a controller
        // reads; the list is not an instrument, and rebuilding it per frame
        // stole the animation budget from the map (worse at 32x, where the
        // replay clock moves two seconds of flight between two frames).
        const key = `${Math.floor(at.ts)}|${Math.floor(Date.now() / 250)}|${focusedTraffic}|${ghosts.size}`;
        if (key === trafficListKey) return;
        trafficListKey = key;
        if (!ghosts.size) {
            trafficStampEl.textContent = trafficStampTs ? formatReplayStamp(trafficStampTs) : '—';
            trafficListEl.innerHTML = `<li class="rs-traffic-empty">${trafficStampTs ? 'No other aircraft were recorded around this second.' : 'No recorded traffic around this second.'}</li>`;
            return;
        }
        trafficStampEl.textContent = formatReplayStamp(trafficStampTs || Math.round(at.ts));
        const rows = [...ghosts.values()]
            .map((row) => Object.assign({}, row, trafficDistance(row, at)))
            .sort((a, b) => a.nm - b.nm)
            .slice(0, TRAFFIC_LIST_LIMIT);
        if (!rows.length) {
            trafficListEl.innerHTML = '<li class="rs-traffic-empty">No other aircraft were recorded at this second.</li>';
            return;
        }
        trafficListEl.innerHTML = rows.map((row) => {
            const opsKey = String(row.callsign).toUpperCase();
            const label = text(row.fpl_callsign || row.callsign).trim() || row.callsign;
            const alt = Number(row.alt) || 0;
            const bearing = String(Math.round(row.bearing) || 0).padStart(3, '0');
            const ground = Number(row.ground) || alt <= 0;
            return `
                <li>
                    <button type="button" class="rs-traffic-row${opsKey === focusedTraffic ? ' is-focused' : ''}" data-traffic-key="${escapeHtml(opsKey)}">
                        <span class="rs-traffic-cs">${escapeHtml(label)}</span>
                        <span class="rs-traffic-nav">${escapeHtml(''.concat(String(Math.round(row.nm)), ' NM · ', bearing, '°'))}</span>
                        <span class="rs-traffic-alt">${ground ? 'GND' : `${alt} ft`}</span>
                    </button>
                </li>`;
        }).join('');
    }

    function refreshTrafficFocus() {
        trafficListEl.querySelectorAll('[data-traffic-key]').forEach((node) => {
            node.classList.toggle('is-focused', node.dataset.trafficKey === focusedTraffic);
        });
        trafficNodes.forEach((node, key) => {
            node.g.classList.toggle('is-focused', key === focusedTraffic);
        });
    }

    trafficListEl.addEventListener('click', (event) => {
        const button = event.target.closest('[data-traffic-key]');
        if (!button) return;
        const key = String(button.dataset.trafficKey || '');
        focusedTraffic = focusedTraffic === key ? '' : key;
        trafficListKey = '';
        refreshTrafficFocus();
    });

    /* ---------------------------------------------------------------------
     * Map traffic layer
     * ------------------------------------------------------------------ */

    function makeTrafficNode(row) {
        const g = svgEl('g', 'rs-traffic');
        const rot = svgEl('g', 'rs-traffic-rot');
        // The same real planform drawing the live scope uses for this type, not
        // a generic triangle. It is counter-scaled on every paint exactly like
        // a live traffic symbol, so it stays the same screen size while zooming.
        const glyph = buildAircraftGlyph(row.aircraft || row.type || '', false);
        rot.appendChild(glyph.scale);
        const connector = svgEl('line', 'rs-traffic-connector');
        const badge = svgEl('image', 'rs-traffic-badge');
        badge.setAttribute('display', 'none');
        badge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        badge.setAttribute('referrerpolicy', 'no-referrer');
        const trailLabel = svgEl('text', 'rs-traffic-label');
        trailLabel.setAttribute('text-anchor', 'start');
        const lines = [0, 1, 2].map(() => {
            const line = svgEl('tspan');
            trailLabel.appendChild(line);
            return line;
        });
        g.appendChild(rot);
        g.appendChild(connector);
        g.appendChild(badge);
        g.appendChild(trailLabel);
        return { g, rot, scale: glyph.scale, glyph, label: trailLabel, connector, lines, badge, badgeUrl: '', side: '', yPush: 0, offsetPx: LABEL_OFFSET_PX };
    }

    // Writes a ghost's block at the side/vertical offset chosen for it. The
    // connector follows, exactly like a live block that had to step aside.
    function placeTrafficLabel(node, side, pushYPx, pxPerUnit, labelWorld) {
        const labelX = (side === 'end' ? -node.offsetPx : node.offsetPx) / pxPerUnit;
        const labelY = (LABEL_DROP_PX + pushYPx) / pxPerUnit;
        node.label.setAttribute('text-anchor', side);
        node.label.setAttribute('x', labelX.toFixed(3));
        node.label.setAttribute('y', labelY.toFixed(3));
        node.label.setAttribute('font-size', labelWorld.toFixed(3));
        node.lines.forEach((line, index) => {
            line.setAttribute('x', labelX.toFixed(3));
            line.setAttribute('dy', index === 0 ? '0' : '1.2em');
        });
        node.connector.setAttribute('x1', '0');
        node.connector.setAttribute('y1', '0');
        node.connector.setAttribute('x2', labelX.toFixed(3));
        node.connector.setAttribute('y2', (labelY - labelWorld * 0.35).toFixed(3));
        placeLabelBadge(node.badge, side, labelX, labelY, labelWorld, pxPerUnit, node.badgeUrl);
    }

    function trafficLabelSide(x) {
        const rect = mapSvg.getBoundingClientRect();
        if (!(rect.width > 0) || !(viewBox.width > 0)) return 'start';
        const screenX = ((x - viewBox.x) / viewBox.width) * rect.width;
        return screenX > rect.width * 0.68 ? 'end' : 'start';
    }

    function renderTraffic(ghosts, pxPerUnit, glyphScale, scopeLabelPx) {
        // ATASOFT v7.0.7: the layer follows the replay clock. Every aircraft
        // sits at its interpolated position, so nothing jumps or blinks between
        // two recorded seconds - including a ten-second archive.
        trafficLayer.style.display = ghosts.size ? '' : 'none';
        if (!ghosts.size) {
            for (const [key, node] of trafficNodes) {
                node.g.remove();
                trafficNodes.delete(key);
            }
            trafficLabelKey = '';
            return;
        }
        const seen = new Set();
        // Only the part of the world the controller can actually see is drawn.
        // A snapshot of the whole network can hold hundreds of aircraft; the
        // data block list below the panel still carries the nearest ten.
        const marginX = viewBox.width * 0.15;
        const marginY = viewBox.height * 0.15;
        const minX = viewBox.x - marginX;
        const maxX = viewBox.x + viewBox.width + marginX;
        const minY = viewBox.y - marginY;
        const maxY = viewBox.y + viewBox.height + marginY;
        for (const row of ghosts.values()) {
            const key = String(row.callsign || '').toUpperCase();
            if (!key) continue;
            const x = Number(row.x) / MAP_SCALE;
            const y = Number(row.y) / MAP_SCALE;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            if (x < minX || x > maxX || y < minY || y > maxY) continue;
            if (seen.size >= TRAFFIC_MAX_ON_MAP) break;
            seen.add(key);
            const typeKey = text(row.aircraft || row.type || '').toUpperCase();
            let node = trafficNodes.get(key);
            if (node && node.typeKey !== typeKey) {
                node.g.remove();
                trafficNodes.delete(key);
                node = null;
            }
            if (!node) {
                node = makeTrafficNode(row);
                node.typeKey = typeKey;
                node.g.dataset.trafficKey = key;
                node.g.classList.toggle('is-focused', key === focusedTraffic);
                trafficLayer.appendChild(node.g);
                trafficNodes.set(key, node);
                trafficLabelKey = '';
            }
            node.g.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
            node.rot.setAttribute('transform', `rotate(${Number(row.hdg) || 0})`);
            node.scale.setAttribute('transform', `scale(${glyphScale.toFixed(6)})`);
        }
        for (const [key, node] of trafficNodes) {
            if (!seen.has(key)) {
                node.g.remove();
                trafficNodes.delete(key);
                trafficLabelKey = '';
            }
        }

        // Blocks and their deconfliction are rebuilt a few times a second
        // instead of on every frame: the numbers move slowly, the symbols must
        // not. This is the same trade the live scope makes.
        const labelKey = `${trafficWindowFrom}|${Math.floor(Date.now() / 250)}|${pxPerUnit.toFixed(3)}|${scopeLabelPx}|${focusedTraffic}|${trafficNodes.size}`;
        if (labelKey === trafficLabelKey) return;
        trafficLabelKey = labelKey;
        const labelWorld = scopeLabelPx / pxPerUnit;
        for (const row of ghosts.values()) {
            const node = trafficNodes.get(String(row.callsign || '').toUpperCase());
            if (!node) continue;
            const x = Number(row.x) / MAP_SCALE;
            node.offsetPx = Math.max(
                LABEL_OFFSET_PX,
                node.glyph.span * glyphScale * pxPerUnit + LABEL_CLEARANCE_PX
            );
            node.side = node.side || trafficLabelSide(x);
            node.symbolScreenX = node.rot.getScreenCTM ? node.rot.getScreenCTM().e : null;
            const alt = Number(row.alt) || 0;
            const gs = Math.round(Number(row.gs) || 0);
            const hdg = String(Math.round(Number(row.hdg) || 0)).padStart(3, '0');
            const type = text(TYPE_CODES.get(text(row.aircraft || row.type || '').trim()) || row.aircraft || row.type || '').slice(0, 14);
            // The same callsign, FPL colour and airline badge the live scope
            // would draw for this aircraft. The archive stores the game key
            // ("SPEEDBIRD-6348"); live has always printed the ICAO style
            // ("BAW6348") unless the filed-callsign setting is on.
            const meta = replayLabelMeta(String(row.callsign || ''), {
                aircraftType: text(row.aircraft || row.type || ''),
                flightPlan: Number(row.fpl) > 0 ? {
                    callsign: text(row.fpl_callsign || row.callsign),
                    departing: text(row.dep || '').trim().toUpperCase(),
                    arriving: text(row.arr || '').trim().toUpperCase(),
                } : null,
            });
            node.badgeUrl = meta && meta.logoUrl ? meta.logoUrl : '';
            // The recorded callsign only: the filed flight-plan callsign when
            // the archive has one, otherwise the in-game key. Replay must not
            // borrow the live traffic's ICAO label (or a current plan) for a
            // recorded second.
            node.lines[0].textContent = text(row.fpl_callsign || row.callsign).trim();
            node.lines[1].textContent = `${alt}ft  ${gs}kt`;
            node.lines[2].textContent = `${hdg}°  ${type}`;
            // Inline fill beats the module's pale default, exactly as the live
            // fill attribute beats its CSS (main.js deliberately leaves the
            // live label fill out of the stylesheet for this reason).
            node.label.style.fill = meta && meta.color ? meta.color : '';
            placeTrafficLabel(node, node.side, node.yPush || 0, pxPerUnit, labelWorld);
        }

        // The live scope deconflicts its data blocks (src/labelDeconflict.js);
        // without the same pass a busy second printed every callsign on top of
        // its neighbour. The selected replay aircraft keeps priority 0, so the
        // ghost blocks move around it, never the other way round.
        const scopeRect = mapSvg.getBoundingClientRect();
        if (scopeRect.width > 0 && scopeRect.height > 0 && trafficNodes.size) {
            const items = [];
            const planeRect = label.getBoundingClientRect();
            if (planeRect.width || planeRect.height) {
                items.push({
                    id: '__plane',
                    rect: planeRect,
                    offset: 0,
                    side: label.getAttribute('text-anchor') === 'end' ? 'end' : 'start',
                    symbolX: plane.getScreenCTM ? plane.getScreenCTM().e : undefined,
                    priority: 0,
                });
            }
            for (const [key, node] of trafficNodes) {
                if (!seen.has(key) || !node.g.isConnected) continue;
                const rect = node.label.getBoundingClientRect();
                if (!rect.width && !rect.height) continue;
                items.push({
                    id: key,
                    rect,
                    offset: node.yPush || 0,
                    side: node.side || 'start',
                    symbolX: Number.isFinite(node.symbolScreenX) ? node.symbolScreenX : undefined,
                    priority: 2,
                });
            }
            const placements = resolvePlacements(items, { bounds: scopeRect });
            for (const [key, node] of trafficNodes) {
                if (!seen.has(key)) continue;
                const placement = placements.get(key);
                if (!placement) continue;
                if (placement.side === node.side && placement.offset === (node.yPush || 0)) continue;
                node.side = placement.side === 'end' ? 'end' : 'start';
                node.yPush = placement.offset;
                placeTrafficLabel(node, node.side, node.yPush, pxPerUnit, labelWorld);
            }
        }
    }

    /* ---------------------------------------------------------------------
     * Panel: route progress and altitude history
     * ------------------------------------------------------------------ */

    let depPoint = airportPoint(depCode);
    let arrPoint = airportPoint(arrCode);
    let progressHeadKey = '';
    let progressEventKey = '';
    let activePlanKey = '';
    let activePlan = initialPlan;

    // The panel is part of the recording too: at a NO-FPL second it shows the
    // game callsign and the NO FILED FLIGHT PLAN card, not the plan the pilot
    // filed later. The map block, logo and colour use the same `plan` object.
    function applyPlanState(plan) {
        const key = [
            plan.hasFpl ? 1 : 0,
            plan.callsign,
            plan.dep,
            plan.arr,
            plan.route,
            plan.rules,
            plan.level,
        ].join('\u0000');
        if (key === activePlanKey) return;
        activePlanKey = key;
        activePlan = plan;
        depCode = plan.dep;
        arrCode = plan.arr;
        depName = airportName(depCode);
        arrName = airportName(arrCode);
        depPoint = airportPoint(depCode);
        arrPoint = airportPoint(arrCode);
        callsignEl.textContent = plan.hasFpl ? (plan.callsign || callsign) : liveCallsign;
        depEl.textContent = depCode || '----';
        arrEl.textContent = arrCode || '----';
        depNameEl.textContent = depName || 'No filed departure';
        arrNameEl.textContent = arrName || 'No filed arrival';
        const note = plan.hasFpl
            && liveCallsign.toUpperCase() !== text(plan.callsign || callsign).toUpperCase()
            ? `IN-GAME ${liveCallsign}`
            : '';
        inGameEl.textContent = note;
        inGameEl.hidden = !note;
        fplCard.innerHTML = buildFplCard(planCardView(plan), playerName);
        etaEl = fplCard.querySelector('[data-rs-eta]');
        progressHeadKey = '';
    }

    function paintReplayEvents() {
        const firstTs = Number(points[0] && points[0].ts) || 0;
        const lastTs = Number(points[points.length - 1] && points[points.length - 1].ts) || 0;
        const rect = scrub.getBoundingClientRect();
        const host = eventStrip.parentElement;
        if (!(lastTs > firstTs) || !host || !(rect.width > 0)) {
            eventStrip.style.display = 'none';
            return;
        }
        const hostRect = host.getBoundingClientRect();
        eventStrip.style.display = 'block';
        eventStrip.style.left = `${Math.round(rect.left - hostRect.left)}px`;
        eventStrip.style.top = `${Math.round(rect.top - hostRect.top - 5)}px`;
        eventStrip.style.width = `${Math.round(rect.width)}px`;
        const key = `${flight.callsign || ''}|${firstTs}|${lastTs}|${(flight.events || []).length}`;
        if (key === timelineEventKey) return;
        timelineEventKey = key;
        eventStrip.textContent = '';
        const colors = { emergency: '#ff6b6b', conflict: '#f5a623', landing: '#64d38a', 'go-around': '#6fd6e8' };
        for (const event of replayTimelineEvents(points, flight.events || [])) {
            const dot = document.createElement('span');
            dot.className = 'rs-v101-event';
            dot.style.cssText = `position:absolute;top:2px;left:${replayEventPercent(event, firstTs, lastTs)}%;width:7px;height:7px;margin-left:-3.5px;border-radius:50%;background:${colors[event.type] || '#f7d36a'};`;
            dot.title = event.label;
            eventStrip.appendChild(dot);
        }
    }

    function updateProgress(at) {
        paintReplayEvents();
        if (!activePlan.hasFpl || !depPoint || !arrPoint) {
            progressEl.hidden = true;
            return;
        }
        const totalNm = Math.hypot(arrPoint.x - depPoint.x, arrPoint.y - depPoint.y) / NM_TO_UNITS;
        if (!(totalNm >= 1)) {
            progressEl.hidden = true;
            return;
        }
        progressEl.hidden = false;
        const flownNm = Math.hypot(at.x - depPoint.x, at.y - depPoint.y) / NM_TO_UNITS;
        const remainNm = Math.hypot(arrPoint.x - at.x, arrPoint.y - at.y) / NM_TO_UNITS;
        const pct = Math.max(0, Math.min(100, (flownNm / totalNm) * 100));
        const markerPct = Math.max(2, Math.min(98, pct));
        progressFill.style.width = `${pct.toFixed(1)}%`;
        progressPlane.style.left = `${markerPct.toFixed(1)}%`;
        const headKey = `${depCode}|${arrCode}`;
        if (headKey !== progressHeadKey) {
            progressHeadKey = headKey;
            progressHead.innerHTML = `
                <span class="route-progress-airport">${escapeHtml(depCode)}<b>${escapeHtml(depName || '')}</b></span>
                <span class="route-progress-head-arrow" aria-hidden="true">✈</span>
                <span class="route-progress-airport is-arrival">${escapeHtml(arrCode)}<b>${escapeHtml(arrName || '')}</b></span>`;
        }
        const speed = Number(at.gs) || 0;
        let minutesOut = null;
        let etaText = '—';
        if (speed >= 20 && remainNm >= 1) {
            minutesOut = Math.round((remainNm / speed) * 60);
            if (minutesOut <= 480) {
                const eta = new Date((at.ts + minutesOut * 60) * 1000);
                etaText = `${eta.toISOString().slice(11, 16)}Z · ${minutesOut} min`;
            }
        }
        progressEta.innerHTML = etaText === '—' ? 'ETA —' : `ETA <b>${escapeHtml(etaText)}</b>`;
        progressFlown.textContent = `${flownNm < 1 ? '<1' : Math.round(flownNm)} nm flown`;
        progressRemain.textContent = remainNm < 1
            ? '<1 nm · landing'
            : `${Math.round(remainNm)} nm remaining`;
        if (etaEl) etaEl.textContent = etaText;
    }

    let historyKey = '';

    function updateAltitudeHistory(at) {
        const key = `${Math.floor((at.ts - startTs) / 5)}`;
        if (key === historyKey) return;
        historyKey = key;
        const index = points.findIndex((point) => point.ts >= at.ts);
        const slice = index < 0 ? points.slice() : points.slice(0, index + 1);
        if (slice.length < 2) {
            altHistoryEl.innerHTML = '<span class="rs-alt-history-empty">Altitude history starts with the next sample.</span>';
            return;
        }
        let min = Infinity;
        let max = -Infinity;
        for (const point of slice) {
            if (point.alt < min) min = point.alt;
            if (point.alt > max) max = point.alt;
        }
        if (!Number.isFinite(min)) min = 0;
        if (!Number.isFinite(max)) max = 0;
        const span = Math.max(100, max - min);
        const width = 100;
        const height = 26;
        const step = slice.length > 1 ? width / (slice.length - 1) : width;
        const lines = [];
        for (let i = 1; i < slice.length; i += 1) {
            const ax = (i - 1) * step;
            const ay = height - ((slice[i - 1].alt - min) / span) * (height - 4) - 2;
            const bx = i * step;
            const by = height - ((slice[i].alt - min) / span) * (height - 4) - 2;
            const parts = trailHistorySampleCount(slice[i - 1].alt, slice[i].alt);
            for (let k = 0; k < parts; k += 1) {
                const t0 = k / parts;
                const t1 = (k + 1) / parts;
                const sampleAlt = slice[i - 1].alt + (slice[i].alt - slice[i - 1].alt) * ((k + 0.5) / parts);
                const tone = parts === 1 ? trailColorForAltitude((slice[i - 1].alt + slice[i].alt) / 2) : trailColorForAltitude(sampleAlt);
                lines.push(`<line x1="${(ax + (bx - ax) * t0).toFixed(2)}" y1="${(ay + (by - ay) * t0).toFixed(2)}" x2="${(ax + (bx - ax) * t1).toFixed(2)}" y2="${(ay + (by - ay) * t1).toFixed(2)}" stroke="${tone}" vector-effect="non-scaling-stroke" />`);
            }
        }
        altHistoryEl.innerHTML = `
            <div class="rs-alt-history-head">
                <span>ALTITUDE HISTORY</span>
                <small>${Math.round(min).toLocaleString()}–${Math.round(max).toLocaleString()} ft</small>
            </div>
            <svg class="rs-alt-spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Altitude history">
                ${lines.join('')}
            </svg>`;
    }

    /* ---------------------------------------------------------------------
     * Camera and frame
     * ------------------------------------------------------------------ */

    let cursor = 0;
    let speed = 32;
    let playing = true;
    let follow = true;
    let raf = 0;
    let lastFrame = 0;
    let lastPxPerUnit = startMetrics.pxPerUnit || 0;
    let lastViewKey = '';
    let viewWatch = 0;
    let alive = true;
    let doneIndex = -1;
    let donePrefixD = '';

    function setViewBox(minX, minY, width, height) {
        viewBox.x = minX;
        viewBox.y = minY;
        viewBox.width = width;
        viewBox.height = height;
    }

    // Index of the last sample at or before ts. Binary search: a long flight
    // holds thousands of samples and this runs on every animation frame.
    function indexAtOrBefore(ts) {
        let low = 0;
        let high = points.length - 1;
        if (ts <= Number(points[0].ts)) return 0;
        if (ts >= Number(points[high].ts)) return high;
        while (low + 1 < high) {
            const mid = (low + high) >> 1;
            if (Number(points[mid].ts) <= ts) low = mid;
            else high = mid;
        }
        return low;
    }

    // The flown track is built incrementally: the long prefix is rewritten only
    // when the aircraft passes a new recorded sample, and the short tail (last
    // sample -> interpolated position) is the only path that changes per frame.
    // Rebuilding a multi-thousand-point `d` string at 60 fps was the reason a
    // long replay stuttered.
    function updateDonePath(at) {
        const index = indexAtOrBefore(at.ts);
        let prefixChanged = false;
        if (index < doneIndex) {
            doneIndex = -1;
            donePrefixD = '';
            prefixChanged = true;
        }
        if (index > doneIndex) {
            let d = donePrefixD;
            // A seek can start the prefix anywhere; SVG paths must begin with
            // a moveto, not the lineto of the first point after the seek.
            if (!d) d = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
            for (let i = Math.max(1, doneIndex + 1); i <= index; i += 1) {
                d += `L${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`;
            }
            donePrefixD = d;
            doneIndex = index;
            prefixChanged = true;
        }
        // The long prefix only changes when a sample is passed; setting the
        // same multi-thousand-point string on every frame made the browser
        // re-parse it 60 times a second.
        if (prefixChanged) done.setAttribute('d', donePrefixD);
        const base = points[Math.max(0, index)];
        doneTail.setAttribute('d', `M${base.x.toFixed(2)} ${base.y.toFixed(2)} L${at.x.toFixed(2)} ${at.y.toFixed(2)}`);
    }

    function stopFollowing() {
        follow = false;
        fitBtn.setAttribute('aria-pressed', 'true');
        fitBtn.textContent = 'Follow';
    }

    function fitRoute() {
        stopFollowing();
        const rect = mapSvg.getBoundingClientRect();
        const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 1;
        let width = Math.max(bounds.width, 8);
        let height = Math.max(bounds.height, 8);
        // Fit the whole route into the real viewport shape instead of forcing a
        // square: on a wide screen a square view clipped nothing but left the
        // route small and floating in empty space.
        if (width / height > aspect) height = width / aspect;
        else width = height * aspect;
        const centerX = (bounds.minX + bounds.maxX) / 2;
        const centerY = (bounds.minY + bounds.maxY) / 2;
        setViewBox(centerX - width / 2, centerY - height / 2, width, height);
    }

    function followRangeNm(point) {
        const altitude = Number(point && point.alt) || 0;
        if (point && point.ground) return GROUND_RANGE_NM;
        if (altitude <= 3000) return APPROACH_RANGE_NM;
        return FOLLOW_RANGE_NM;
    }

    function followPlane(point) {
        follow = true;
        fitBtn.setAttribute('aria-pressed', 'false');
        fitBtn.textContent = 'Fit route';
        const range = followRangeNm(point) * NM_TO_UNITS;
        // The information panel is docked over the right of the scope. Keeping
        // the aircraft dead centre puts the runway and taxiways underneath it
        // on approach; nudge the view so the aircraft sits left of the panel.
        const mapWidth = mapSvg.getBoundingClientRect().width || 1;
        const panelWidth = panel.getBoundingClientRect().width || 0;
        const shift = range * Math.min(0.22, (panelWidth / mapWidth) * 0.55);
        setViewBox(point.x - range / 2 + shift, point.y - range / 2, range, range);
    }

    function viewKey() {
        const box = mapSvg.viewBox.baseVal;
        const rect = mapSvg.getBoundingClientRect();
        return `${box.x.toFixed(3)}|${box.y.toFixed(3)}|${box.width.toFixed(3)}|${box.height.toFixed(3)}|${Math.round(rect.width)}x${Math.round(rect.height)}`;
    }

    function noteView() {
        lastViewKey = viewKey();
    }

    function paint() {
        const at = sampleAtTime(points, startTs + cursor) || points[0];
        const plan = planStateAt(points, indexAtOrBefore(at.ts), flight, pointsCarryFpl);
        applyPlanState(plan);
        updateDonePath(at);

        // Airport charts are mounted asynchronously straight onto #map-svg, so a
        // chart that finishes after the replay started can land on top of the
        // aircraft. Keep the replay layer last; this is also what keeps the
        // symbol visible over every pavement layer.
        if (layer.nextSibling) mapSvg.appendChild(layer);
        // Set the camera first: pixels-per-unit and the counter-scale must be
        // derived from the viewBox this frame will actually use.
        if (follow) followPlane(at);

        const metrics = scopeMetrics(mapSvg);
        const pxPerUnit = metrics.pxPerUnit > 0 ? metrics.pxPerUnit : lastPxPerUnit;
        if (!(pxPerUnit > 0)) return;
        lastPxPerUnit = pxPerUnit;
        noteView();
        // Exactly the live scope's formula: scale = 0.85 * (visible width /
        // fitted width). It shrinks as the view zooms in, which keeps the
        // planform at a constant number of screen pixels. No lower clamp: a
        // floor in this scale becomes a map-sized symbol at deep zoom (the old
        // 0.02 was 8x too large at the web 0.1-NM zoom limit).
        const glyphScale = Math.min(20, RADAR_GLYPH_SCALE * (viewBox.width / fittedWidth));
        // Re-read the live label size: a Settings change while a replay is open
        // must resize the replay tags exactly as it resizes the live ones.
        const blockPx = metrics.labelPx || labelPx;
        const fontWorld = blockPx / pxPerUnit;

        plane.setAttribute('transform', `translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) rotate(${Number(at.hdg) || 0})`);
        symbolScaleEl.setAttribute('transform', `scale(${glyphScale.toFixed(6)})`);
        symbolScaleEl.dataset.scale = String(glyphScale);
        planeGlow.setAttribute('r', (18 / pxPerUnit).toFixed(3));

        const halfSpanPx = planeSymbol.span * glyphScale * pxPerUnit;
        const offsetPx = Math.max(LABEL_OFFSET_PX, halfSpanPx + LABEL_CLEARANCE_PX);
        const side = trafficLabelSide(at.x);
        const labelX = at.x + (side === 'end' ? -offsetPx : offsetPx) / pxPerUnit;
        const labelY = at.y + LABEL_DROP_PX / pxPerUnit;
        label.setAttribute('text-anchor', side);
        label.setAttribute('x', labelX.toFixed(3));
        label.setAttribute('y', labelY.toFixed(3));
        label.setAttribute('font-size', fontWorld.toFixed(3));
        labelLines.forEach((line, index) => {
            line.setAttribute('x', labelX.toFixed(3));
            line.setAttribute('dy', index === 0 ? '0' : '1.2em');
        });
        const spd = Number(at.spd) > 0 ? Number(at.spd) : Number(at.gs) || 0;
        const hdg = String(Math.round(Number(at.hdg) || 0)).padStart(3, '0');
        const typeText = text(typeLabel === '—' ? '' : typeLabel);
        // The selected block follows the live rule too: ICAO callsign unless
        // the filed callsign is switched on, the station colour, and the
        // airline logo on its inboard corner.
        const labelMeta = replayLabelMeta(liveCallsign, replayInfoFor(plan));
        // Same rule as the ghost blocks: the callsign the recording carries.
        // A filed plan wins; with no plan the in-game key is the honest name.
        labelLines[0].textContent = text(plan.hasFpl ? (plan.callsign || callsign) : liveCallsign).trim();
        labelLines[1].textContent = `${Math.round(Number(at.alt) || 0)}ft  ${Math.round(spd)}kt`;
        labelLines[2].textContent = `${hdg}°  ${typeText}`;
        label.style.fill = labelMeta && labelMeta.color ? labelMeta.color : '';
        connector.setAttribute('x1', at.x.toFixed(2));
        connector.setAttribute('y1', at.y.toFixed(2));
        connector.setAttribute('x2', labelX.toFixed(3));
        connector.setAttribute('y2', (labelY - fontWorld * 0.35).toFixed(3));
        placeLabelBadge(labelBadge, side, labelX, labelY, fontWorld, pxPerUnit, labelMeta && labelMeta.logoUrl);
        // The panel's 30x30 airline card follows the same lookup as the map
        // tag, and appears as soon as the logo map has the airline.
        const panelLogo = labelMeta && labelMeta.logoUrl ? labelMeta.logoUrl : '';
        if (panelLogo !== panelLogoUrl) {
            panelLogoUrl = panelLogo;
            if (panelLogo) {
                panelLogoImg.src = panelLogo;
                panelLogoImg.alt = airline;
                panelLogoImg.onerror = () => { panelLogoBox.hidden = true; };
                panelLogoBox.hidden = false;
            } else {
                panelLogoBox.hidden = true;
            }
        }

        altEl.textContent = Math.round(Number(at.alt) || 0).toLocaleString();
        gsEl.textContent = String(Math.round(Number(at.gs) || 0));
        // A pre-v7.0.4 record has no airspeed column: showing 0 kt in flight
        // would be a false reading, so it stays blank instead.
        spdEl.textContent = (Number(at.spd) > 0 || at.ground)
            ? String(Math.round(Number(at.spd) || 0))
            : '—';
        hdgEl.textContent = String(Math.round(Number(at.hdg) || 0)).padStart(3, '0');
        const fpm = Math.round(Number(at.fpm) || 0);
        fpmEl.textContent = `${fpm > 0 ? '+' : ''}${fpm}`;
        fpmWrap.classList.toggle('is-up', fpm > 0);
        fpmWrap.classList.toggle('is-down', fpm < 0);
        const onGround = Boolean(at.ground) || Number(at.alt) <= 0;
        stateEl.textContent = onGround ? 'ON GROUND' : 'AIRBORNE';
        stateEl.classList.toggle('is-ground', onGround);
        modeEl.textContent = onGround ? 'ON GROUND' : 'AIRBORNE';
        clockEl.textContent = formatReplayStamp(at.ts);
        stampEl.textContent = formatReplayStamp(at.ts);
        elapsedEl.textContent = formatReplayClock(cursor);
        if (document.activeElement !== scrub) scrub.value = String(Math.round((cursor / duration) * 1000));

        updateProgress(at);
        updateAltitudeHistory(at);
        trafficStampTs = at.ts;
        ensureTraffic(at.ts);
        // One interpolation pass feeds both the map and the nearest-ten list,
        // so the two can never show different positions for the same aircraft.
        const ghosts = interpolatedTraffic(at.ts);
        renderTraffic(ghosts, pxPerUnit, glyphScale, blockPx);
        updateTrafficList(ghosts, at);
    }

    // The live scope can change the viewBox without a wheel the replay sees:
    // its own "Fit", an airport/station switch, or a panel resize. Watching the
    // viewBox is the one hook that covers all of them and keeps every fixed-pixel
    // tag and symbol at the size the live scope would draw it.
    function watchView() {
        if (!alive) return;
        if (viewKey() !== lastViewKey) paint();
        viewWatch = window.requestAnimationFrame(watchView);
    }

    function frame(now) {
        if (!playing) return;
        if (!lastFrame) lastFrame = now;
        const delta = Math.min(0.25, (now - lastFrame) / 1000);
        lastFrame = now;
        cursor = Math.min(duration, cursor + delta * speed);
        paint();
        if (cursor >= duration) {
            playing = false;
            playBtn.textContent = '↺';
            playBtn.setAttribute('aria-label', 'Replay again');
            return;
        }
        raf = window.requestAnimationFrame(frame);
    }

    function toggle() {
        if (cursor >= duration) cursor = 0;
        playing = !playing;
        lastFrame = 0;
        playBtn.textContent = playing ? '❚❚' : '▶';
        playBtn.setAttribute('aria-label', playing ? 'Pause replay' : 'Play replay');
        if (playing) raf = window.requestAnimationFrame(frame);
        else window.cancelAnimationFrame(raf);
    }

    playBtn.addEventListener('click', toggle);
    scrub.addEventListener('input', () => {
        cursor = (Number(scrub.value) / 1000) * duration;
        playing = false;
        playBtn.textContent = '▶';
        window.cancelAnimationFrame(raf);
        paint();
    });
    ui.querySelectorAll('[data-speed]').forEach((button) => {
        button.addEventListener('click', () => {
            speed = Number(button.dataset.speed) || 32;
            ui.querySelectorAll('[data-speed]').forEach((other) => other.classList.toggle('is-on', other === button));
        });
    });
    fitBtn.addEventListener('click', () => {
        if (follow) fitRoute();
        else {
            const at = sampleAtTime(points, startTs + cursor) || points[0];
            followPlane(at);
        }
    });
    ui.querySelector('.rs-close').addEventListener('click', () => destroy());

    // Zoom and pan belong to the controller while a replay is open. Until now a
    // wheel step was overwritten by the follow camera on the next animation
    // frame, so the map snapped back and the replay labels kept the font size of
    // the old view. Taking over cancels follow and repaints on the same event;
    // the live wheel handler runs first, so the viewBox is already the new one.
    const onScopeWheel = () => {
        stopFollowing();
        paint();
    };
    const onScopePanDown = (event) => {
        if (event.button === 2) stopFollowing();
    };
    const onScopePanMove = (event) => {
        if ((event.buttons & 2) === 2) paint();
    };
    mapSvg.addEventListener('wheel', onScopeWheel, { passive: true });
    mapSvg.addEventListener('mousedown', onScopePanDown);
    mapSvg.addEventListener('mousemove', onScopePanMove);

    // ATASOFT: a link that reopens this exact flight at the second on screen.
    // v7.0.4 shares the callsign ATC filed; the archive resolves it back to the
    // in-game recording key, so an old in-game link still opens too.
    async function shareCurrentPosition() {
        const params = new URLSearchParams();
        params.set('call', callsign);
        params.set('from', String(points[0].ts));
        params.set('to', String(points[points.length - 1].ts));
        if (cursor > 0) params.set('t', String(Math.round(cursor)));
        const link = `${window.location.origin}/replay.php?${params.toString()}`;
        let copied = false;
        try {
            await navigator.clipboard.writeText(link);
            copied = true;
        } catch (_) { /* fall back to a prompt below */ }
        if (!copied) {
            try {
                const area = document.createElement('textarea');
                area.value = link;
                area.setAttribute('readonly', '');
                area.style.position = 'fixed';
                area.style.opacity = '0';
                document.body.appendChild(area);
                area.select();
                copied = document.execCommand('copy');
                area.remove();
            } catch (_) { /* shown in the button title */ }
        }
        shareBtn.textContent = copied ? 'Copied' : 'Copy link';
        shareBtn.title = link;
        window.setTimeout(() => { shareBtn.textContent = 'Share'; }, 2200);
    }
    shareBtn.addEventListener('click', shareCurrentPosition);

    const onKey = (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            destroy();
            return;
        }
        if (event.key === ' ' && event.target === document.body) {
            event.preventDefault();
            toggle();
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            cursor = Math.max(0, Math.min(duration, cursor + (event.key === 'ArrowRight' ? 10 : -10)));
            playing = false;
            playBtn.textContent = '▶';
            window.cancelAnimationFrame(raf);
            paint();
            event.preventDefault();
        }
    };
    document.addEventListener('keydown', onKey);

    const controller = {
        destroy,
        fit: fitRoute,
        follow: () => followPlane(sampleAtTime(points, startTs + cursor) || points[0]),
        // ATASOFT: used by a shared replay link (?t=seconds into the flight).
        seek(seconds) {
            const value = Number(seconds);
            if (!Number.isFinite(value)) return;
            cursor = Math.max(0, Math.min(duration, value));
            lastFrame = 0;
            paint();
        },
        get playing() { return playing; },
    };

    function destroy() {
        playing = false;
        window.cancelAnimationFrame(raf);
        window.cancelAnimationFrame(trafficRepaint);
        if (trafficRequest) trafficRequest.abort();
        alive = false;
        window.cancelAnimationFrame(viewWatch);
        mapSvg.removeEventListener('wheel', onScopeWheel);
        mapSvg.removeEventListener('mousedown', onScopePanDown);
        mapSvg.removeEventListener('mousemove', onScopePanMove);
        layerObserver.disconnect();
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('resize', placePanel);
        layer.remove();
        ui.remove();
        document.body.classList.remove('replay-scope-mode');
        setViewBox(originalViewBox.x, originalViewBox.y, originalViewBox.width, originalViewBox.height);
        try {
            if (window.ATC24RadarBridge && typeof window.ATC24RadarBridge.setReplayMode === 'function') {
                window.ATC24RadarBridge.setReplayMode(false);
            }
        } catch (_) { /* nothing to restore */ }
        if (activeController === controller) activeController = null;
    }

    activeController = controller;
    noteView();
    paint();
    viewWatch = window.requestAnimationFrame(watchView);
    raf = window.requestAnimationFrame(frame);
    return controller;
}

let activeController = null;

export function stopReplayScope() {
    if (activeController) {
        activeController.destroy();
        activeController = null;
    }
}

export function replayScopeActive() {
    return Boolean(activeController);
}
