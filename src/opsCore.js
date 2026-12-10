// =====================================================================
// ATASOFT ATC24 Radar - operations core (v8.7.3.1)
// ---------------------------------------------------------------------
// Pure logic behind the OPS panel:
//
//   * normalizeAircraft / normalizeTraffic - one small ship shape with x/y
//     in nautical miles, altitude in feet, speed in knots and a heading;
//   * findConflicts - pairwise CPA, configurable horizontal/vertical minima
//     and horizon, reusing the radar's own trafficAdvisor rules;
//   * sequenceForAirport - arrivals/departures for one airport, distance and
//     direct ETA;
//   * predictedPoint / predictedTrack - where an aircraft will be in 1-5 min;
//   * handoverSummary - the one-click shift brief;
//   * TRAINING_SCENARIOS / trainingScenario - synthetic conflict, sequence and
//     handover exercises with instructor notes.
//
// No DOM, no timers, no network. tools/verify-ops-core.mjs drives this file.
// Coordinates are NM in this module. The feed stores position.x/y as world
// units * 100, and trafficAdvisor's NM_TO_UNITS converts those to NM.
// =====================================================================

import {
    DEFAULT_HORIZON_SEC,
    MIN_SEP_FT,
    MIN_SEP_NM,
    NM_TO_UNITS,
    conflictBetween,
} from './trafficAdvisor.js';

export const DEFAULT_HORIZONTAL_NM = MIN_SEP_NM;
export const DEFAULT_VERTICAL_FT = MIN_SEP_FT;
export const DEFAULT_TIME_HORIZON_SEC = DEFAULT_HORIZON_SEC;
export const DEFAULT_MAX_RANGE_NM = 40;
export const PREDICT_MINUTES = [1, 2, 3, 4, 5];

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

/** Convert a feed position (world units * 100) to NM. */
export function feedPositionToNm(position) {
    if (!position) return null;
    const x = number(position.x);
    const y = number(position.y);
    if (x === null || y === null) return null;
    return { x: x / 100 / NM_TO_UNITS, y: y / 100 / NM_TO_UNITS };
}

/**
 * One normalized aircraft. `positionUnits`:
 *   'auto' (default) - a `position` object is feed units; a plain `x`/`y` is NM.
 *   'feed'           - x/y came from the live feed and need the two divisions.
 *   'nm'             - x/y are already NM.
 * A missing/invalid position is `null`, never (0,0).
 */
export function normalizeAircraft(record, id, options = {}) {
    if (!record || typeof record !== 'object') return null;
    const units = options.positionUnits === 'feed' || options.positionUnits === 'nm'
        ? options.positionUnits
        : 'auto';
    const key = text(id || record.id || record.key || record.callsign || record.name);
    let x = null;
    let y = null;
    if (record.position && typeof record.position === 'object') {
        if (units === 'nm') {
            x = number(record.position.x);
            y = number(record.position.y);
        } else {
            const p = feedPositionToNm(record.position);
            if (p) { x = p.x; y = p.y; }
        }
    } else {
        x = number(record.x);
        y = number(record.y);
    }
    if (x === null || y === null) { x = null; y = null; }

    const plan = record.flightPlan && typeof record.flightPlan === 'object' ? record.flightPlan : {};
    const altitude = number(record.altitudeFt, number(record.altitude, number(plan.altitude)));
    const speed = number(record.speedKt, number(record.groundSpeed, number(record.groundSpeedKt, number(record.speed, 0))));
    const heading = number(record.headingDeg, number(record.heading, 0));
    const normalizedHeading = ((Math.round(heading) % 360) + 360) % 360;
    const callsign = text(record.callsign, text(record.name, key));
    const onGround = record.onGround === true || record.isOnGround === true || record.isTaxiing === true || record.ground === true;
    const origin = upper(record.origin, upper(plan.departing, upper(plan.origin)));
    const destination = upper(record.destination, upper(plan.arriving, upper(plan.destination)));
    const type = upper(record.type, upper(record.aircraftType, upper(plan.aircraft, upper(record.model))));

    return {
        id: key || callsign,
        callsign: callsign || key,
        x,
        y,
        altitudeFt: altitude,
        speedKt: speed === null ? 0 : Math.max(0, speed),
        headingDeg: normalizedHeading,
        onGround,
        origin,
        destination,
        type,
    };
}

/** Accepts the live object keyed by callsign, or a plain array. */
export function normalizeTraffic(data, options = {}) {
    if (!data) return [];
    const entries = Array.isArray(data)
        ? data.map((record, index) => [record && (record.id || record.key || record.callsign || record.name), record, index])
        : Object.entries(data).map(([key, record]) => [key, record, 0]);
    const out = [];
    const seen = new Set();
    for (const [key, record, index] of entries) {
        const ac = normalizeAircraft(record, key || `AC${index + 1}`, options);
        if (!ac || seen.has(ac.id)) continue;
        seen.add(ac.id);
        out.push(ac);
    }
    return out;
}

/** A shape trafficAdvisor already understands: feed units and feed fields. */
function toAdvisor(ac) {
    if (!ac || ac.x === null || ac.y === null) return null;
    return {
        position: { x: ac.x * NM_TO_UNITS * 100, y: ac.y * NM_TO_UNITS * 100 },
        altitude: ac.altitudeFt,
        heading: ac.headingDeg,
        groundSpeed: ac.speedKt,
        isOnGround: ac.onGround,
    };
}

export function horizontalDistanceNm(a, b) {
    if (!a || !b || a.x === null || a.y === null || b.x === null || b.y === null) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Pairwise predicted loss of separation. Vertical check needs both altitudes;
 * an aircraft without one is not turned into a false conflict.
 * Returns a sorted array, most urgent first.
 */
export function findConflicts(aircraft, options = {}) {
    const list = normalizeTraffic(aircraft);
    const horizonSec = number(options.horizonSec, DEFAULT_TIME_HORIZON_SEC);
    const minSepNM = number(options.minSepNM, DEFAULT_HORIZONTAL_NM);
    const minSepFt = number(options.minSepFt, DEFAULT_VERTICAL_FT);
    const maxRangeNm = number(options.maxRangeNm, DEFAULT_MAX_RANGE_NM);
    const includeGround = options.includeGround === true;
    const conflicts = [];

    for (let i = 0; i < list.length; i += 1) {
        const a = list[i];
        if (a.x === null || a.y === null || (!includeGround && a.onGround)) continue;
        for (let j = i + 1; j < list.length; j += 1) {
            const b = list[j];
            if (b.x === null || b.y === null || (!includeGround && b.onGround)) continue;
            if (a.altitudeFt === null || b.altitudeFt === null) continue;
            const current = horizontalDistanceNm(a, b);
            if (current === null || current > maxRangeNm) continue;
            const ca = toAdvisor(a);
            const cb = toAdvisor(b);
            if (!ca || !cb) continue;
            const cpa = conflictBetween(ca, cb, horizonSec, { minSepNM, minSepFt });
            if (!cpa || !cpa.conflict) continue;
            const timeToLossSec = Math.max(0, Math.round(cpa.timeSec));
            conflicts.push({
                idA: a.id,
                idB: b.id,
                callsignA: a.callsign,
                callsignB: b.callsign,
                horizontalNm: Math.round(cpa.distanceNM * 100) / 100,
                currentNm: Math.round(cpa.currentDistanceNM * 100) / 100,
                verticalFt: Math.round(cpa.altDiffFt),
                timeToLossSec,
                severity: timeToLossSec <= 30 ? 'critical' : (timeToLossSec <= 60 ? 'warning' : 'caution'),
                clock: cpa.clock,
            });
        }
    }

    conflicts.sort((a, b) => (a.timeToLossSec - b.timeToLossSec)
        || (a.horizontalNm - b.horizontalNm)
        || a.callsignA.localeCompare(b.callsignA)
        || a.callsignB.localeCompare(b.callsignB));
    return conflicts;
}

/** A point `minutes` ahead on the current heading/speed. */
export function predictedPoint(aircraft, minutes = 2) {
    if (!aircraft || aircraft.x === null || aircraft.x === undefined || aircraft.y === null || aircraft.y === undefined) return null;
    const mins = number(minutes, 2);
    if (mins === null || mins <= 0) return null;
    const speed = Math.max(0, number(aircraft.speedKt, 0) || 0);
    if (speed <= 0) return null;
    const rad = (number(aircraft.headingDeg, 0) || 0) * Math.PI / 180;
    const distanceNm = speed * (mins / 60);
    return {
        x: aircraft.x + Math.sin(rad) * distanceNm,
        y: aircraft.y - Math.cos(rad) * distanceNm,
        distanceNm,
        minutes: mins,
    };
}

/** 1-5 minute polyline for the scope. */
export function predictedTrack(aircraft, minutes = PREDICT_MINUTES) {
    const values = Array.isArray(minutes) ? minutes : PREDICT_MINUTES;
    const start = aircraft && aircraft.x !== null && aircraft.x !== undefined
        ? { x: aircraft.x, y: aircraft.y }
        : null;
    if (!start) return [];
    const points = values
        .map((m) => predictedPoint(aircraft, m))
        .filter(Boolean);
    if (!points.length) return [];
    return [start, ...points.map(({ x, y }) => ({ x, y }))];
}

function airportRecord(airport) {
    if (!airport) return { icao: '', x: null, y: null };
    if (typeof airport === 'string') return { icao: upper(airport), x: null, y: null };
    return {
        icao: upper(airport.icao || airport.code || airport.id),
        x: number(airport.x),
        y: number(airport.y),
    };
}

function distanceToAirport(ac, airport) {
    if (ac.x === null || ac.y === null || airport.x === null || airport.y === null) return null;
    return Math.hypot(ac.x - airport.x, ac.y - airport.y);
}

/**
 * Arrivals and departures for one airport. Destination/origin are preferred;
 * distance is the fallback when the plan is missing. ETA is direct, not a
 * runway-specific approach time, and is null for a stopped aircraft.
 */
export function sequenceForAirport(aircraft, airport, options = {}) {
    const list = normalizeTraffic(aircraft);
    const field = airportRecord(airport);
    const radiusNm = number(options.radiusNm, 60);
    const arrivals = [];
    const departures = [];

    for (const ac of list) {
        if (ac.x === null || ac.y === null) continue;
        const distanceNm = distanceToAirport(ac, field);
        if (distanceNm !== null && distanceNm > radiusNm) continue;
        const isArrival = field.icao
            ? ac.destination === field.icao || (!ac.destination && distanceNm !== null && !ac.onGround)
            : !ac.onGround;
        const isDeparture = field.icao
            ? ac.origin === field.icao || (ac.onGround && distanceNm !== null)
            : ac.onGround;
        const base = {
            id: ac.id,
            callsign: ac.callsign,
            type: ac.type,
            altitudeFt: ac.altitudeFt,
            speedKt: ac.speedKt,
            onGround: ac.onGround,
            origin: ac.origin,
            destination: ac.destination,
            distanceNm: distanceNm === null ? null : Math.round(distanceNm * 10) / 10,
            etaMin: distanceNm !== null && ac.speedKt > 0
                ? Math.round((distanceNm / ac.speedKt * 60) * 10) / 10
                : null,
        };
        if (isArrival) {
            arrivals.push({
                ...base,
                phase: distanceNm !== null && distanceNm <= 5 ? 'final'
                    : (distanceNm !== null && distanceNm <= 15 ? 'approach' : 'enroute'),
            });
        }
        if (isDeparture) {
            departures.push({
                ...base,
                phase: ac.onGround ? 'ground' : 'departure',
            });
        }
    }

    arrivals.sort((a, b) => {
        if (a.etaMin === null && b.etaMin === null) return (a.distanceNm || 0) - (b.distanceNm || 0);
        if (a.etaMin === null) return 1;
        if (b.etaMin === null) return -1;
        return a.etaMin - b.etaMin;
    });
    departures.sort((a, b) => {
        if (a.onGround !== b.onGround) return a.onGround ? -1 : 1;
        return (a.distanceNm || 0) - (b.distanceNm || 0);
    });

    return { airport: field.icao, arrivals, departures };
}

function normalizedLevels(clearedLevels) {
    if (!clearedLevels) return [];
    if (Array.isArray(clearedLevels)) {
        return clearedLevels
            .map((entry) => {
                if (!entry) return null;
                if (typeof entry === 'string') return { callsign: upper(entry), level: '' };
                return {
                    callsign: upper(entry.callsign || entry.id),
                    level: text(entry.level || entry.fl || entry.cleared),
                };
            })
            .filter((entry) => entry && entry.callsign);
    }
    if (typeof clearedLevels === 'object') {
        return Object.entries(clearedLevels)
            .map(([callsign, level]) => ({ callsign: upper(callsign), level: text(level) }))
            .filter((entry) => entry.callsign);
    }
    return [];
}

function atisRecord(atis) {
    if (!atis) return null;
    if (typeof atis === 'string') return { letter: atis, airport: '' };
    return {
        airport: upper(atis.airport || atis.icao),
        letter: text(atis.letter || atis.code || atis.information),
        text: text(atis.text || atis.content),
    };
}

/**
 * One-click handover. `snapshot` can carry live aircraft, the selected airport,
 * ATIS, queue, alerts and cleared levels from the boards. Missing sections are
 * simply omitted; nothing is invented.
 */
export function handoverSummary(snapshot = {}) {
    const aircraft = normalizeTraffic(snapshot.aircraft || snapshot.traffic || []);
    const field = airportRecord(snapshot.airport || snapshot.icao);
    const sequence = sequenceForAirport(aircraft, field, { radiusNm: number(snapshot.radiusNm, 60) });
    const conflicts = findConflicts(aircraft, {
        horizonSec: number(snapshot.horizonSec, DEFAULT_TIME_HORIZON_SEC),
        minSepNM: number(snapshot.minSepNM, DEFAULT_HORIZONTAL_NM),
        minSepFt: number(snapshot.minSepFt, DEFAULT_VERTICAL_FT),
    });
    const levels = normalizedLevels(snapshot.clearedLevels);
    const queue = Array.isArray(snapshot.queue) ? snapshot.queue : [];
    const alerts = Array.isArray(snapshot.alerts) ? snapshot.alerts : [];
    const atis = atisRecord(snapshot.atis);
    const airborne = aircraft.filter((ac) => !ac.onGround).length;
    const ground = aircraft.length - airborne;
    const stats = {
        total: aircraft.length,
        airborne,
        ground,
        arrivals: sequence.arrivals.length,
        departures: sequence.departures.length,
        conflicts: conflicts.length,
        queue: queue.length,
        alerts: alerts.length,
        cleared: levels.length,
    };
    const generatedAt = snapshot.now ? String(snapshot.now) : new Date().toISOString();
    const lines = [
        `ATC24 Radar shift handover${field.icao ? ` - ${field.icao}` : ''} - ${generatedAt}`,
        `Traffic: ${stats.total} (${airborne} airborne, ${ground} ground)`,
        `Arrivals: ${stats.arrivals} - Departures: ${stats.departures}`,
        `Conflicts: ${stats.conflicts}`,
    ];
    for (const conflict of conflicts.slice(0, 5)) {
        lines.push(`  ${conflict.callsignA} / ${conflict.callsignB}: ${conflict.horizontalNm} NM, ${conflict.verticalFt} ft, ${conflict.timeToLossSec} s`);
    }
    if (atis && (atis.letter || atis.airport)) {
        lines.push(`ATIS: ${[atis.airport, atis.letter].filter(Boolean).join(' INFO ') || 'published'}`);
    } else {
        lines.push('ATIS: none in the snapshot');
    }
    lines.push(`Queue: ${stats.queue}${queue.length ? ` (${queue.slice(0, 4).map((q) => text(q.callsign || q.name || q.position, '?')).join(', ')})` : ''}`);
    if (levels.length) {
        lines.push(`Cleared levels: ${levels.slice(0, 8).map((l) => `${l.callsign} ${l.level}`.trim()).join('; ')}`);
    }
    if (alerts.length) {
        lines.push(`Alerts: ${alerts.slice(0, 4).map((a) => text(a.text || a.message || a.kind, 'alert')).join('; ')}`);
    }
    for (const arrival of sequence.arrivals.slice(0, 5)) {
        lines.push(`ARR ${arrival.callsign}${arrival.etaMin === null ? '' : ` ETA ${arrival.etaMin} min`}${arrival.distanceNm === null ? '' : ` (${arrival.distanceNm} NM)`}`);
    }
    for (const departure of sequence.departures.slice(0, 5)) {
        lines.push(`DEP ${departure.callsign}${departure.onGround ? ' ground' : ' airborne'}`);
    }

    return {
        generatedAt,
        airport: field.icao,
        stats,
        conflicts,
        arrivals: sequence.arrivals,
        departures: sequence.departures,
        atis,
        queue,
        alerts,
        clearedLevels: levels,
        text: lines.join('\n'),
    };
}

function trainingAircraft(id, callsign, x, y, altitudeFt, speedKt, headingDeg, origin, destination, onGround = false) {
    return normalizeAircraft({
        id,
        callsign,
        x,
        y,
        altitudeFt,
        speedKt,
        headingDeg,
        origin,
        destination,
        onGround,
        type: 'A320',
    }, id, { positionUnits: 'nm' });
}

const CONFLICT_A = trainingAircraft('TRAIN-A', 'OPS101', -4, 0, 5000, 250, 90, 'IRFD', 'ITKO');
const CONFLICT_B = trainingAircraft('TRAIN-B', 'OPS202', 4, 0, 5100, 250, 270, 'ITKO', 'IRFD');
const SEQUENCE_A = trainingAircraft('TRAIN-C', 'OPS303', 10, 0, 3000, 160, 270, 'ITKO', 'IRFD');
const SEQUENCE_B = trainingAircraft('TRAIN-D', 'OPS404', 18, 2, 4500, 180, 270, 'ITKO', 'IRFD');
const SEQUENCE_C = trainingAircraft('TRAIN-E', 'OPS505', 25, -1, 6000, 140, 270, 'ITKO', 'IRFD');
const GROUND_A = trainingAircraft('TRAIN-F', 'OPS606', 0, 0, 0, 0, 90, 'IRFD', 'ITKO', true);

export const TRAINING_SCENARIOS = Object.freeze({
    conflict: {
        id: 'conflict',
        title: 'Converging conflict',
        brief: 'Two aircraft converge at the same level. Spot the loss of separation and choose a resolution.',
        notes: [
            'OPS101 and OPS202 are head-on, 8 NM apart, 100 ft apart vertically.',
            'Check the CONFLICTS tab. The CPA is under 3 NM inside two minutes.',
            'Try a heading change first; an altitude change is the fallback.',
        ],
        airport: { icao: 'IRFD', x: 0, y: 0 },
        aircraft: [CONFLICT_A, CONFLICT_B],
        atis: { airport: 'IRFD', letter: 'A' },
        queue: [],
        alerts: [],
        clearedLevels: [],
    },
    sequence: {
        id: 'sequence',
        title: 'Arrival sequence',
        brief: 'Three arrivals converge on IRFD at different speeds. Build the sequence by ETA.',
        notes: [
            'OPS303 is closest but slow; OPS404 is faster behind it.',
            'The SEQUENCE tab sorts by direct ETA, not by distance.',
            'Decide who should slow down and who can keep the speed.',
        ],
        airport: { icao: 'IRFD', x: 0, y: 0 },
        aircraft: [SEQUENCE_A, SEQUENCE_B, SEQUENCE_C],
        atis: { airport: 'IRFD', letter: 'B' },
        queue: [],
        alerts: [],
        clearedLevels: [{ callsign: 'OPS303', level: 'FL060' }],
    },
    handover: {
        id: 'handover',
        title: 'Shift handover',
        brief: 'A mixed snapshot with traffic, a queue and an ATIS. Produce a brief the next controller can use.',
        notes: [
            'One arrival, one departure and one aircraft on the ground.',
            'The HANDOVER tab counts traffic, conflicts, queue and cleared levels.',
            'Copy the brief and read it back before taking over.',
        ],
        airport: { icao: 'IRFD', x: 0, y: 0 },
        aircraft: [SEQUENCE_A, GROUND_A, CONFLICT_A],
        atis: { airport: 'IRFD', letter: 'C' },
        queue: [{ callsign: 'OPS707', position: 'TWR' }],
        alerts: [{ kind: 'traffic', text: 'OPS101 / OPS202 converging' }],
        clearedLevels: [{ callsign: 'OPS303', level: 'FL060' }, { callsign: 'OPS606', level: 'SID' }],
    },
});

/** A fresh copy so a training session cannot mutate the shipped scenario. */
export function trainingScenario(id) {
    const key = String(id || '').toLowerCase();
    const scenario = TRAINING_SCENARIOS[key];
    if (!scenario) return null;
    return JSON.parse(JSON.stringify(scenario));
}
