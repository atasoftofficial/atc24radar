// =====================================================================
// ATASOFT ATC24 Radar - runway traffic queue
// ---------------------------------------------------------------------
// Pure runway allocation and arrival sequencing, shared by the live traffic
// panel and by tests. No DOM, no fetch, no timers.
//
// Data comes from the project's existing runway tables:
//   * src/data/AirportInfo.js      publishes the airport's runway list
//   * src/data/RunwayThresholds.js publishes each threshold and inbound course
//   * src/data/GroundOffsets.js    gives the airport reference point
// Missing thresholds are reported, never guessed here.
//
// Rule, in priority order:
//   1. A real wind (speed >= minWindKt) gives the strongest headwind runways
//      priority. A tie inside headwindToleranceKt is settled by the band rule.
//   2. High altitude (>= highAltitudeFt) prefers the farther threshold, so the
//      aircraft has a longer final; low altitude (<= lowAltitudeFt) prefers the
//      nearest threshold. The middle band uses the nearest threshold.
//   3. Distance bands (nearBandNm/farBandNm) keep the preference stable when
//      both thresholds are close together or both are far away.
//   4. An aircraft keeps the runway it was first given. It changes only after
//      a material wind change, a runway is no longer offered, or the minimum
//      dwell time has passed. This is the hysteresis that stops the runway
//      jumping between two updates.
//
// Every threshold is in RUNWAY_QUEUE_DEFAULTS and can be replaced by the
// caller. There are no hidden runway constants in the decision code.
// =====================================================================

import { RUNWAY_RULES } from './trafficRules.js?v=444292522';

export const NM_TO_UNITS = 3307.14286 / 100;

// The browser and tools/build-traffic-rules-cpp.mjs read the same object.
// RUNWAY_QUEUE_DEFAULTS stays as the public name used by this module and its
// tests, so callers do not need to know where the numbers live.
export const RUNWAY_QUEUE_DEFAULTS = RUNWAY_RULES;

const DEFAULT_CONFIG = RUNWAY_QUEUE_DEFAULTS;

function finite(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function upper(value) {
    return String(value == null ? '' : value).trim().toUpperCase();
}

function norm360(value) {
    return ((Number(value) % 360) + 360) % 360;
}

function angleDiff(a, b) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return Math.abs(((a - b + 540) % 360) - 180);
}

function runwayName(value) {
    return upper(value).replace(/^RWY\s*/, '');
}

/** "1" and "01" name the same runway; keep the published label for display. */
function runwayAliases(value) {
    const name = runwayName(value);
    const aliases = new Set([name]);
    const match = name.match(/^(\d{1,2})([LCR])?$/);
    if (match) {
        const suffix = match[2] || '';
        aliases.add(`${match[1]}${suffix}`);
        aliases.add(`${String(Number(match[1])).padStart(2, '0')}${suffix}`);
    }
    return [...aliases];
}

function runwayHeading(value, threshold) {
    if (threshold && Number.isFinite(Number(threshold.hdg))) return norm360(Number(threshold.hdg));
    const match = runwayName(value).match(/^(\d{1,2})[LCR]?$/);
    return match ? norm360(Number(match[1]) * 10) : null;
}

function thresholdFor(icao, rwy, thresholds) {
    for (const alias of runwayAliases(rwy)) {
        const entry = thresholds && thresholds[`${icao}-${alias}`];
        if (entry && Number.isFinite(Number(entry.x)) && Number.isFinite(Number(entry.y))) {
            return {
                x: Number(entry.x),
                y: Number(entry.y),
                hdg: runwayHeading(rwy, entry),
                raw: entry,
            };
        }
    }
    return null;
}

function airportPointOf(icao, info, airports, thresholds) {
    const direct = airports && (airports[icao] || (Array.isArray(airports) ? airports.find(a => a && a.code === icao) : null));
    if (direct) {
        const x = finite(direct.x ?? direct.cx);
        const y = finite(direct.y ?? direct.cy);
        if (x !== null && y !== null) return { x, y };
    }
    // An airport without a GroundOffsets entry still gets a useful reference
    // point from its published thresholds.
    const points = [];
    for (const [key, entry] of Object.entries(thresholds || {})) {
        if (!key.startsWith(`${icao}-`)) continue;
        const x = finite(entry && entry.x);
        const y = finite(entry && entry.y);
        if (x !== null && y !== null) points.push([x, y]);
    }
    if (!points.length) return null;
    return {
        x: points.reduce((sum, p) => sum + p[0], 0) / points.length,
        y: points.reduce((sum, p) => sum + p[1], 0) / points.length,
    };
}

function declaredRunways(info, icao, thresholds) {
    const declared = Array.isArray(info && info.runways)
        ? info.runways.map(String).map(runwayName).filter(name => name && !/^N\/?A$/.test(name))
        : [];
    if (declared.length) {
        const noLanding = new Set((Array.isArray(info.noLanding) ? info.noLanding : [])
            .flatMap(name => runwayAliases(name)));
        const landing = declared.filter(name => !runwayAliases(name).some(alias => noLanding.has(alias)));
        return landing.length ? landing : declared;
    }
    // ITRC has charts/thresholds but no AirportInfo record. Its runway list
    // still comes from the same published threshold table.
    const derived = [];
    for (const key of Object.keys(thresholds || {})) {
        if (!key.startsWith(`${icao}-`)) continue;
        const name = runwayName(key.slice(icao.length + 1));
        if (name && !derived.includes(name)) derived.push(name);
    }
    return derived;
}

/**
 * Build the static airport/runway table once. Missing threshold entries stay in
 * the table so the caller can report them; they are never used for a choice.
 */
export function buildRunwayData({ airportInfo = {}, thresholds = {}, airports = {} } = {}) {
    const codes = new Set([
        ...Object.keys(airportInfo || {}),
        ...Object.keys(thresholds || {}).map(key => key.split('-')[0]),
        ...Object.keys(airports || {}),
    ]);
    const data = {};
    const issues = [];
    for (const code of [...codes].sort()) {
        const info = airportInfo && airportInfo[code] ? airportInfo[code] : null;
        const point = airportPointOf(code, info, airports, thresholds);
        const names = declaredRunways(info, code, thresholds);
        const runways = [];
        for (const name of names) {
            const threshold = thresholdFor(code, name, thresholds);
            runways.push({
                rwy: name,
                threshold,
                hdg: threshold ? threshold.hdg : runwayHeading(name, null),
                missing: !threshold,
            });
            if (!threshold) issues.push({ icao: code, runway: name, reason: 'threshold missing' });
        }
        if (!names.length) issues.push({ icao: code, runway: null, reason: 'runway list missing' });
        if (!point) issues.push({ icao: code, runway: null, reason: 'airport point missing' });
        data[code] = {
            icao: code,
            point,
            runways,
            hasInfo: !!info,
            hasAirportPoint: !!point,
        };
    }
    return { airports: data, issues };
}

export function normalizeWind(wind) {
    if (!wind || typeof wind !== 'object') return null;
    const speed = finite(wind.spd ?? wind.speed ?? wind.speedKt);
    if (speed === null || speed < 0) return null;
    const direction = finite(wind.dir ?? wind.direction);
    return {
        dir: direction === null ? null : norm360(direction),
        spd: speed,
    };
}

function altitudeBandFor(altitude, config) {
    if (altitude === null) return 'unknown';
    if (altitude >= config.highAltitudeFt) return 'high';
    if (altitude <= config.lowAltitudeFt) return 'low';
    return 'mid';
}

function distancePreference(distanceNm, band, config) {
    if (band === 'high') {
        if (distanceNm >= config.farBandNm) return 2;
        if (distanceNm >= config.nearBandNm) return 1;
        return 0;
    }
    if (distanceNm <= config.nearBandNm) return 2;
    if (distanceNm <= config.farBandNm) return 1;
    return 0;
}

function headwindKt(runway, wind, config) {
    if (!wind || wind.dir === null || wind.spd < config.minWindKt) return null;
    if (runway.hdg === null || !Number.isFinite(runway.hdg)) return null;
    return wind.spd * Math.cos((runway.hdg - wind.dir) * Math.PI / 180);
}

/**
 * Score every usable runway for one aircraft. Returned values are copied, so a
 * caller cannot mutate the cached runway table.
 */
export function scoreRunways(candidates, aircraft, wind, options = {}) {
    const config = { ...DEFAULT_CONFIG, ...(options.config || {}) };
    const x = finite(aircraft && aircraft.x);
    const y = finite(aircraft && aircraft.y);
    if (x === null || y === null) return [];
    const altitude = finite(aircraft && aircraft.altitude);
    const band = altitudeBandFor(altitude, config);
    const parsedWind = normalizeWind(wind);
    const scored = [];
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
        if (!candidate || !candidate.threshold) continue;
        const dx = x / 100 - candidate.threshold.x;
        const dy = y / 100 - candidate.threshold.y;
        const distanceNm = Math.hypot(dx, dy) / NM_TO_UNITS;
        const headwind = headwindKt(candidate, parsedWind, config);
        scored.push({
            rwy: candidate.rwy,
            hdg: candidate.hdg,
            threshold: candidate.threshold,
            distanceNm,
            headwindKt: headwind,
            altitudeBand: band,
            distancePreference: distancePreference(distanceNm, band, config),
        });
    }
    return scored;
}

/** Pick one runway from scoreRunways() using wind, then altitude and distance. */
export function pickRunway(scored, options = {}) {
    const config = { ...DEFAULT_CONFIG, ...(options.config || {}) };
    const rows = Array.isArray(scored) ? scored : [];
    if (!rows.length) return null;

    let pool = rows;
    let source = 'distance';
    const withWind = rows.filter(row => row.headwindKt !== null);
    if (withWind.length) {
        const bestHeadwind = Math.max(...withWind.map(row => row.headwindKt));
        if (bestHeadwind >= config.minWindKt) {
            const tied = rows.filter(row => row.headwindKt !== null
                && row.headwindKt >= bestHeadwind - config.headwindToleranceKt);
            if (tied.length) {
                pool = tied;
                source = 'wind';
            }
        }
    }

    const band = pool[0] ? pool[0].altitudeBand : 'unknown';
    const farFirst = band === 'high';
    pool.sort((a, b) => {
        if (b.distancePreference !== a.distancePreference) return b.distancePreference - a.distancePreference;
        if (farFirst) {
            if (b.distanceNm !== a.distanceNm) return b.distanceNm - a.distanceNm;
        } else if (a.distanceNm !== b.distanceNm) {
            return a.distanceNm - b.distanceNm;
        }
        return a.rwy.localeCompare(b.rwy);
    });
    const chosen = pool[0];
    if (source === 'wind') {
        source = 'wind';
    } else if (band === 'high') {
        source = 'high-far';
    } else if (band === 'low') {
        source = 'low-near';
    } else {
        source = 'nearest';
    }
    return { ...chosen, source };
}

function airportDistanceNm(row, point) {
    if (!point) return null;
    const x = finite(row && row.x);
    const y = finite(row && row.y);
    if (x === null || y === null) return null;
    return Math.hypot(x / 100 - point.x, y / 100 - point.y) / NM_TO_UNITS;
}

function etaSeconds(row, distanceNm, config) {
    if (!Number.isFinite(distanceNm)) return Infinity;
    const speed = finite(row && row.speed);
    if (speed === null || speed < config.minSpeedKt) return Infinity;
    return (distanceNm / speed) * 3600;
}

/**
 * Queue rank for the airport the aircraft is actually flying to. `row.priority`
 * is computed against the selected station, so using it alone would call an
 * arrival at another field "EN ROUTE". Emergency/conflict stay strongest.
 */
function queueRank(item, config) {
    const row = item.row;
    if (row.emergency || (row.priority && row.priority.key === 'emergency')) return 0;
    if (row.priority && row.priority.key === 'conflict') return 1;
    const altitude = finite(row.altitude);
    const approach = !!row.approach
        || (item.distanceNm <= config.approachDistanceNm)
        || (item.distanceNm <= config.approachWideDistanceNm
            && (row.descending || (altitude !== null && altitude <= config.approachAltitudeFt)));
    if (approach) return 2;
    if (row.descending) return 3;
    return 4;
}

function queueCompare(a, b, config) {
    const rankA = queueRank(a, config);
    const rankB = queueRank(b, config);
    if (rankA !== rankB) return rankA - rankB;
    // Conflict rows use the same time-to-loss order as the visible list.
    const conflictA = finite(a.row.conflictTime);
    const conflictB = finite(b.row.conflictTime);
    if (conflictA !== conflictB) return (conflictA ?? 99) - (conflictB ?? 99);
    // Distance to the arrival field is the visible list's second key too, so a
    // nearer aircraft cannot show below a farther one with a lower number.
    if (a.distanceNm !== b.distanceNm) return a.distanceNm - b.distanceNm;
    const etaA = etaSeconds(a.row, a.distanceNm, config);
    const etaB = etaSeconds(b.row, b.distanceNm, config);
    if (etaA !== etaB) return etaA - etaB;
    return String(a.row.callsign || a.row.id).localeCompare(String(b.row.callsign || b.row.id));
}

function windMoved(previous, wind, config) {
    if (!wind) return false;
    if (!previous) return false;
    if (previous.dir === null || previous.spd < config.minWindKt) {
        return wind.dir !== null && wind.spd >= config.minWindKt;
    }
    if (wind.dir === null) return false;
    const delta = angleDiff(previous.dir, wind.dir);
    return (delta !== null && delta >= config.switchWindDeltaDeg)
        || Math.abs(wind.spd - previous.spd) >= config.switchWindSpeedDeltaKt;
}

/**
 * Stateful queue. Call update() with the current normalized traffic rows.
 * Returns { byId, airports, issues }. byId contains the runway, sequence and
 * spacing fields the UI reads; the input rows are not modified.
 */
export function createRunwayQueue({ airportInfo = {}, thresholds = {}, airports = {}, config = {} } = {}) {
    const settings = { ...DEFAULT_CONFIG, ...config };
    let data = buildRunwayData({ airportInfo, thresholds, airports });
    const assignments = new Map();

    function chooseFor(row, wind) {
        const icao = upper(row && row.arr);
        const airport = data.airports[icao];
        if (!icao || !airport) return null;
        const scored = scoreRunways(airport.runways, row, wind, { config: settings });
        return scored.length ? { icao, scored, best: pickRunway(scored, { config: settings }) } : null;
    }

    function update(rows, context = {}) {
        const list = Array.isArray(rows) ? rows : [];
        const now = Number.isFinite(context.now) ? context.now : Date.now();
        const windFor = typeof context.windFor === 'function' ? context.windFor : () => null;
        const byId = new Map();
        const active = [];

        for (const row of list) {
            if (!row || !row.id || row.ground) continue;
            const icao = upper(row.arr);
            const airport = data.airports[icao];
            if (!icao || !airport || !airport.point) continue;
            if (!Number.isFinite(finite(row.x)) || !Number.isFinite(finite(row.y))) continue;
            const wind = normalizeWind(windFor(icao));
            const picked = chooseFor(row, wind);
            if (!picked || !picked.best) continue;

            const previous = assignments.get(row.id);
            let chosen = picked.best;
            let assignedAt = now;
            let source = chosen.source;
            let windAtAssignment = wind;

            if (previous && previous.icao === icao && previous.rwy === chosen.rwy) {
                assignedAt = previous.assignedAt;
                source = previous.source;
                windAtAssignment = previous.wind || wind;
            } else if (previous && previous.icao === icao) {
                const held = picked.scored.find(candidate => candidate.rwy === previous.rwy);
                const windChanged = windMoved(previous.wind, wind, settings);
                const gain = held && chosen.headwindKt !== null && held.headwindKt !== null
                    ? chosen.headwindKt - held.headwindKt : null;
                const dwellOk = now - (Number(previous.assignedAt) || 0) >= settings.switchMinDwellMs;
                if (held && !(windChanged && gain !== null && gain >= settings.switchHeadwindMarginKt && dwellOk)) {
                    chosen = { ...held, source: previous.source };
                    assignedAt = previous.assignedAt;
                    source = previous.source;
                    windAtAssignment = previous.wind || wind;
                }
            }

            assignments.set(row.id, {
                icao,
                rwy: chosen.rwy,
                assignedAt,
                source,
                wind: windAtAssignment,
                lastSeenAt: now,
            });
            const distanceNm = airportDistanceNm(row, airport.point);
            if (distanceNm === null) continue;
            active.push({
                row,
                icao,
                rwy: chosen.rwy,
                rwyLabel: chosen.rwy,
                runwayDistanceNm: chosen.distanceNm,
                headwindKt: chosen.headwindKt,
                source,
                distanceNm,
            });
        }

        for (const [id, entry] of assignments) {
            if (!entry || !Number.isFinite(entry.lastSeenAt)) continue;
            if (now - entry.lastSeenAt > settings.forgetAfterMs) assignments.delete(id);
        }

        const byAirport = new Map();
        for (const item of active) {
            if (!byAirport.has(item.icao)) byAirport.set(item.icao, []);
            byAirport.get(item.icao).push(item);
        }

        const airportsOut = new Map();
        for (const [icao, queue] of byAirport) {
            queue.sort((a, b) => queueCompare(a, b, settings));
            const total = queue.length;
            queue.forEach((item, index) => {
                item.seq = index + 1;
                item.total = total;
            });
            const runwayGroups = new Map();
            for (const item of queue) {
                if (!runwayGroups.has(item.rwy)) runwayGroups.set(item.rwy, []);
                runwayGroups.get(item.rwy).push(item);
            }
            for (const [rwy, group] of runwayGroups) {
                // Spacing is physical: sort the runway group by threshold
                // distance even when urgency puts a farther aircraft earlier in
                // the airport queue.
                const ordered = group.slice().sort((a, b) =>
                    (a.runwayDistanceNm - b.runwayDistanceNm)
                    || String(a.row.callsign || a.row.id).localeCompare(String(b.row.callsign || b.row.id)));
                for (let index = 1; index < ordered.length; index += 1) {
                    const ahead = ordered[index - 1];
                    const behind = ordered[index];
                    const spacingNm = Math.abs(ahead.runwayDistanceNm - behind.runwayDistanceNm);
                    const altA = finite(ahead.row.altitude);
                    const altB = finite(behind.row.altitude);
                    const spacingFt = altA !== null && altB !== null ? Math.abs(altA - altB) : null;
                    behind.aheadCallsign = ahead.row.callsign || ahead.row.id;
                    behind.spacingNm = spacingNm;
                    behind.spacingFt = spacingFt;
                    ahead.spacingToNextNm = spacingNm;
                    ahead.spacingToNextFt = spacingFt;
                    if (spacingNm < settings.separationNm && spacingFt !== null && spacingFt < settings.separationFt) {
                        const reason = `RWY ${rwy}: ${behind.aheadCallsign} ${spacingNm.toFixed(1)} NM / ${Math.round(spacingFt)} ft ahead`;
                        behind.runwayConflict = true;
                        behind.runwayConflictWith = ahead.row.callsign || ahead.row.id;
                        behind.runwayConflictReason = reason;
                        ahead.runwayConflict = true;
                        ahead.runwayConflictWith = behind.row.callsign || behind.row.id;
                        ahead.runwayConflictReason = reason;
                    }
                }
            }
            for (const item of queue) {
                byId.set(item.row.id, {
                    rwy: item.rwy,
                    runwaySeq: item.seq,
                    runwayTotal: item.total,
                    runwayAirport: icao,
                    runwayDistanceNm: item.runwayDistanceNm,
                    runwayHeadwindKt: item.headwindKt,
                    runwaySource: item.source,
                    runwayAhead: item.aheadCallsign || null,
                    runwaySpacingNm: item.spacingNm ?? null,
                    runwaySpacingFt: item.spacingFt ?? null,
                    runwayConflict: !!item.runwayConflict,
                    runwayConflictWith: item.runwayConflictWith || null,
                    runwayConflictReason: item.runwayConflictReason || null,
                });
            }
            airportsOut.set(icao, { icao, queue, total });
        }

        return { byId, airports: airportsOut, issues: data.issues };
    }

    // Calibration mode can move a threshold after the page has loaded. Rebuild
    // the static table from the merged thresholds without losing runway locks;
    // an aircraft whose runway is still published keeps it.
    function refresh(nextThresholds) {
        if (!nextThresholds || nextThresholds === thresholds) return data;
        thresholds = nextThresholds;
        data = buildRunwayData({ airportInfo, thresholds, airports });
        return data;
    }

    return {
        get data() { return data; },
        update,
        refresh,
    };
}

/** Data gaps the UI/final report can show without inventing a runway. */
export function missingRunwayData(data, icao = null) {
    const issues = (data && data.issues) || [];
    return icao ? issues.filter(issue => issue.icao === upper(icao)) : issues;
}
