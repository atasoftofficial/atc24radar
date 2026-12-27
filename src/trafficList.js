// =====================================================================
// ATASOFT ATC24 Radar - the live traffic list (v1)
// ---------------------------------------------------------------------
// Pure logic behind the Aircraft panel: turn the feed into one stable row per
// aircraft, rank it by urgency, and filter it without touching the DOM.
//
// The list shares the radar's existing data poll. It never asks the server for
// anything itself, so opening or filtering it costs no extra request.
//
//   * rank: emergency, conflict, approach, descent, airborne, ground
//   * distance is the second key, so equally urgent traffic stays readable
//   * every missing field is null, never NaN / 0 / "undefined"
//
// tools/verify-traffic-list.mjs drives this file with plain data.
// =====================================================================

import { NM_TO_UNITS } from './trafficAdvisor.js?v=804894396';
import { findConflicts } from './opsCore.js?v=804894396';
import { URGENCY_RANK } from './trafficRules.js?v=804894396';

export const TRAFFIC_FILTER_KEYS = Object.freeze({
    q: 'tl_q',
    airport: 'tl_airport',
    altitude: 'tl_alt',
    kind: 'tl_kind',
});

export const ALTITUDE_BANDS = Object.freeze([
    { id: '', label: 'All levels' },
    { id: 'ground', label: 'On ground' },
    { id: 'low', label: '0–5,000 ft' },
    { id: 'mid', label: '5,000–15,000 ft' },
    { id: 'high', label: '15,000–25,000 ft' },
    { id: 'ultra', label: 'FL250+' },
    { id: 'unknown', label: 'No altitude' },
]);

export const FLIGHT_KINDS = Object.freeze([
    { id: '', label: 'All types' },
    { id: 'ARR', label: 'Arrivals' },
    { id: 'DEP', label: 'Departures' },
    { id: 'OVER', label: 'Overflights' },
]);

// data.php appends one server trail point per real upstream refresh, about
// every three seconds. The count is therefore the only age a browser can give
// for the oldest point without sending a second request or a bigger payload.
const TRAIL_SAMPLE_SECONDS = 3;
const ALTITUDE_IDS = new Set(ALTITUDE_BANDS.map((band) => band.id));
const KIND_IDS = new Set(FLIGHT_KINDS.map((kind) => kind.id));
const URGENCY = URGENCY_RANK;

const number = (value, fallback = null) => {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
};

const text = (value, fallback = '') => {
    if (value === null || value === undefined) return fallback;
    const s = String(value).trim();
    return s || fallback;
};

const upper = (value, fallback = '') => text(value, fallback).toUpperCase();

const heading = (value) => {
    const n = number(value);
    if (n === null) return null;
    return ((Math.round(n) % 360) + 360) % 360;
};

function flightType(dep, arr, station) {
    if (station) {
        if (arr === station) return 'ARR';
        if (dep === station) return 'DEP';
        // No endpoints at all is unknown, not an overflight. A filed route
        // that does not touch this station is the real OVER case.
        return dep || arr ? 'OVER' : '';
    }
    if (arr && dep) return 'OVER';
    if (arr) return 'ARR';
    if (dep) return 'DEP';
    return '';
}

export function altitudeBand(altitude, ground) {
    if (ground) return 'ground';
    if (altitude === null || altitude === undefined) return 'unknown';
    if (altitude < 5000) return 'low';
    if (altitude < 15000) return 'mid';
    if (altitude < 25000) return 'high';
    return 'ultra';
}

function stationDistance(x, y, point) {
    if (x === null || y === null || !point) return null;
    const px = number(point.x);
    const py = number(point.y);
    if (px === null || py === null) return null;
    // Feed positions are world units * 100; GroundOffsets is world units.
    return Math.hypot((x / 100) - px, (y / 100) - py) / NM_TO_UNITS;
}

function conflictMap(conflicts) {
    const byId = new Map();
    for (const item of Array.isArray(conflicts) ? conflicts : []) {
        if (!item || typeof item !== 'object') continue;
        for (const [id, callsign] of [[item.idA, item.callsignA], [item.idB, item.callsignB]]) {
            const key = text(id, text(callsign));
            if (!key) continue;
            const previous = byId.get(key);
            const time = number(item.timeToLossSec, Infinity);
            const horizontal = number(item.horizontalNm, Infinity);
            const closer = !previous || time < previous.timeToLossSec
                || (time === previous.timeToLossSec && horizontal < previous.horizontalNm);
            if (closer) {
                byId.set(key, {
                    timeToLossSec: time,
                    severity: text(item.severity, 'caution'),
                    horizontalNm: horizontal,
                    verticalFt: number(item.verticalFt),
                });
            }
        }
    }
    return byId;
}

function priorityFor(row, conflict) {
    if (row.emergency) {
        return {
            key: 'emergency', rank: URGENCY.emergency, label: 'EMERGENCY',
            tone: 'bad', icon: '!', detail: 'Squawking emergency',
        };
    }
    if (conflict) {
        const seconds = Number.isFinite(conflict.timeToLossSec)
            ? Math.max(0, Math.round(conflict.timeToLossSec)) : null;
        return {
            key: 'conflict', rank: URGENCY.conflict, label: 'CONFLICT',
            tone: 'bad', icon: '⚠',
            detail: seconds === null ? 'Predicted loss of separation' : `Closest approach in ${seconds}s`,
            seconds,
        };
    }
    if (row.approach) {
        return {
            key: 'approach', rank: URGENCY.approach, label: 'APPROACH',
            tone: 'warn', icon: '◉', detail: 'Approaching this field',
        };
    }
    if (row.descending) {
        return {
            key: 'descend', rank: URGENCY.descend, label: 'DESCENDING',
            tone: 'caution', icon: '↓', detail: 'Losing altitude',
        };
    }
    if (row.ground) {
        return {
            key: 'ground', rank: URGENCY.ground, label: 'ON GROUND',
            tone: 'muted', icon: '▣', detail: 'On the ground',
        };
    }
    return {
        key: 'normal', rank: URGENCY.normal, label: 'EN ROUTE',
        tone: 'normal', icon: '•', detail: 'Airborne',
    };
}

/**
 * One row shape for the list and tests. Invalid readings stay null so the UI
 * can print the em dash instead of a broken value.
 */
export function normalizeTrafficRow(record, id, options = {}) {
    if (!record || typeof record !== 'object') return null;
    const key = text(id, text(record.id, text(record.callsign)));
    if (!key) return null;
    const fp = record.flightPlan && typeof record.flightPlan === 'object' ? record.flightPlan : {};
    const station = upper(options.station);
    const position = record.position && typeof record.position === 'object' ? record.position : null;
    const x = position ? number(position.x) : number(record.x);
    const y = position ? number(position.y) : number(record.y);
    const altitude = number(record.altitudeFt, number(record.altitude, number(fp.altitude)));
    const rawSpeed = record.groundSpeed ?? record.speed ?? record.speedKt;
    const speed = number(rawSpeed);
    const fpm = number(record.fpm, number(record.verticalRate));
    const ground = record.isOnGround === true || record.isTaxiing === true || record.ground === true;
    const dep = upper(record.origin, upper(fp.departing, upper(fp.origin)));
    const arr = upper(record.destination, upper(fp.arriving, upper(fp.destination)));
    const type = upper(record.type, upper(record.aircraftType, upper(fp.aircraft, upper(record.model))));
    const callsign = text(record.callsign, text(fp.callsign, text(key)));
    const distanceNm = stationDistance(x, y, options.stationPoint);
    const trailPoints = Array.isArray(record.trail) ? record.trail.length : 0;
    const row = {
        id: key,
        callsign,
        fplCallsign: upper(fp.callsign),
        type,
        altitude,
        speed,
        heading: heading(record.headingDeg ?? record.heading),
        fpm,
        ground,
        emergency: record.isEmergencyOccuring === true || record.emergency === true,
        dep,
        arr,
        station,
        x,
        y,
        distanceNm,
        trailPoints,
        trailAgeSec: trailPoints > 1 ? (trailPoints - 1) * TRAIL_SAMPLE_SECONDS : null,
        altitudeBand: altitudeBand(altitude, ground),
        flightType: flightType(dep, arr, station),
        approach: false,
        descending: fpm !== null && fpm <= -300 && !ground,
    };
    row.approach = row.flightType === 'ARR'
        && !row.ground
        && row.distanceNm !== null
        && (row.distanceNm <= 20
            || (row.distanceNm <= 40 && (row.descending || (row.altitude !== null && row.altitude <= 15000))));
    row.priority = priorityFor(row, null);
    return row;
}

/**
 * Build and rank every aircraft. `options.conflicts` lets a caller pass an
 * already computed pair list (tests); otherwise the shared conflict engine is
 * asked once for this snapshot.
 */
export function buildTrafficRows(feed, options = {}) {
    if (!feed) return [];
    const entries = Array.isArray(feed)
        ? feed.map((record, index) => [record && (record.id || record.key || record.callsign), record, index])
        : Object.entries(feed);
    const rows = [];
    const seen = new Set();
    for (const [key, record, index] of entries) {
        const row = normalizeTrafficRow(record, key || record?.id || `AC${index + 1}`, options);
        if (!row || seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
    }

    let conflicts = options.conflicts;
    if (!Array.isArray(conflicts)) {
        try {
            conflicts = findConflicts(feed, {
                horizonSec: number(options.horizonSec, 90),
                maxRangeNm: number(options.maxRangeNm, 40),
            });
        } catch (_) {
            conflicts = [];
        }
    }
    const byId = conflictMap(conflicts);

    for (const row of rows) {
        const conflict = byId.get(row.id) || byId.get(row.callsign);
        row.conflict = conflict || null;
        row.priority = priorityFor(row, conflict);
        row.sortDistance = row.distanceNm === null ? Infinity : row.distanceNm;
        row.conflictTime = conflict ? conflict.timeToLossSec : Infinity;
    }

    rows.sort((a, b) => (a.priority.rank - b.priority.rank)
        || (a.conflictTime - b.conflictTime)
        || (a.sortDistance - b.sortDistance)
        || a.callsign.localeCompare(b.callsign));
    return rows;
}

function normalizedSearch(value) {
    return text(value).toUpperCase().replace(/\s+/g, ' ');
}

/**
 * Apply the four UI filters. `airport` is the reference field that decides
 * what ARR/DEP/OVER mean; it never hides traffic that does not touch it, so
 * an overflight is still listed under OVER while a field is selected.
 */
export function filterTraffic(rows, filters = {}) {
    const q = normalizedSearch(filters.q);
    const airport = upper(filters.airport);
    const altitude = text(filters.altitude).toLowerCase();
    const kind = upper(filters.kind);
    return (Array.isArray(rows) ? rows : []).filter((row) => {
        if (q) {
            const haystack = [row.callsign, row.fplCallsign, row.id, row.type, row.dep, row.arr]
                .filter(Boolean).join(' ').toUpperCase();
            if (!haystack.includes(q)) return false;
        }
        if (altitude && row.altitudeBand !== altitude) return false;
        if (kind) {
            const type = airport ? flightType(row.dep, row.arr, airport) : row.flightType;
            if (type !== kind) return false;
        }
        return true;
    });
}

/** One sentence for an empty list: names the filters and any clash between them. */
export function trafficFilterNotice(filters = {}, station = '') {
    const airport = upper(filters.airport);
    const kind = upper(filters.kind);
    const ref = airport || upper(station);
    const bits = [];
    if (airport) bits.push(`reference field ${airport}`);
    if (text(filters.q)) bits.push(`search ${text(filters.q)}`);
    if (text(filters.altitude)) {
        const band = ALTITUDE_BANDS.find((item) => item.id === text(filters.altitude).toLowerCase());
        bits.push(`level ${band ? band.label : text(filters.altitude)}`);
    }
    if (kind) bits.push(`type ${kind}`);
    if (airport && (kind === 'ARR' || kind === 'DEP')) {
        return `No ${kind} flight in the feed touches ${airport}. ${bits.join(' · ')}. Overflights that do not touch ${airport} match OVER. Clear a filter to widen the list.`;
    }
    if (bits.length >= 2) {
        return `Active filters: ${bits.join(' · ')}${ref && !airport ? ` (reference ${ref})` : ''}. Clear a filter to widen the list.`;
    }
    return '';
}

export function parseTrafficFilters(search = '') {
    let params;
    try {
        params = new URLSearchParams(String(search || ''));
    } catch (_) {
        params = new URLSearchParams();
    }
    const q = text(params.get(TRAFFIC_FILTER_KEYS.q)).slice(0, 24);
    const airport = upper(params.get(TRAFFIC_FILTER_KEYS.airport)).replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const altitude = text(params.get(TRAFFIC_FILTER_KEYS.altitude)).toLowerCase();
    const kind = upper(params.get(TRAFFIC_FILTER_KEYS.kind));
    return {
        q,
        airport,
        altitude: ALTITUDE_IDS.has(altitude) ? altitude : '',
        kind: KIND_IDS.has(kind) ? kind : '',
    };
}

export function hasTrafficFilters(search = '') {
    const filters = parseTrafficFilters(search);
    return Boolean(filters.q || filters.airport || filters.altitude || filters.kind);
}

/** Write only the four namespaced keys into an existing URLSearchParams. */
export function applyTrafficFilters(params, filters = {}) {
    for (const key of Object.values(TRAFFIC_FILTER_KEYS)) params.delete(key);
    if (text(filters.q)) params.set(TRAFFIC_FILTER_KEYS.q, text(filters.q).slice(0, 24));
    if (upper(filters.airport)) params.set(TRAFFIC_FILTER_KEYS.airport, upper(filters.airport));
    if (ALTITUDE_IDS.has(text(filters.altitude)) && filters.altitude) {
        params.set(TRAFFIC_FILTER_KEYS.altitude, filters.altitude);
    }
    if (KIND_IDS.has(upper(filters.kind)) && filters.kind) {
        params.set(TRAFFIC_FILTER_KEYS.kind, upper(filters.kind));
    }
    return params;
}

function plainNumber(value) {
    return Number(value).toLocaleString('en-US');
}

export function formatAltitude(row) {
    if (!row) return '—';
    if (row.ground) return 'GND';
    if (row.altitude === null || row.altitude === undefined) return '—';
    return `${plainNumber(Math.round(row.altitude))}'`;
}

export function formatSpeed(row) {
    if (!row || row.speed === null || row.speed === undefined) return '—';
    return `${plainNumber(Math.round(row.speed))}`;
}

export function formatHeading(row) {
    if (!row || row.heading === null || row.heading === undefined) return '—';
    return `${String(Math.round(row.heading)).padStart(3, '0')}°`;
}

export function formatDistance(row) {
    if (!row || !Number.isFinite(row.distanceNm)) return '—';
    return `${row.distanceNm.toFixed(1)} NM`;
}

export function formatTrailAge(seconds) {
    const value = number(seconds);
    if (value === null || value < 0) return '—';
    const whole = Math.floor(value);
    if (whole < 60) return `${whole}s`;
    if (whole < 3600) return `${Math.floor(whole / 60)}m`;
    return `${Math.floor(whole / 3600)}h`;
}

export function formatRoute(row) {
    if (!row) return '—';
    if (row.dep && row.arr) return `${row.dep} → ${row.arr}`;
    return row.dep || row.arr || '—';
}
