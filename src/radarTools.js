// =====================================================================
// ATASOFT ATC24 Radar - Radar Tools (v8.8.0)
// ---------------------------------------------------------------------
// Pure logic behind the TOOLS panel and the C++ Radar Tools page:
//
//   * the landing sequence (ETA first) and unplanned traffic;
//   * METAR wind parsing and an into-wind runway recommendation;
//   * the watchlist matcher (callsign, filed callsign, registration);
//   * go-around grouping for the daily statistics;
//   * replay frame bounds/projection for the compact archive player;
//   * the last-30-point ghost trail.
//
// No DOM, no timer, no network. tools/verify-radar-tools.mjs drives this
// file in Node. The API returns snake_case in a few places; each helper
// accepts both spellings so the browser can use the API unchanged.
// =====================================================================

export const WATCH_STORAGE_KEY = 'atasoft_watchlist';
export const GHOST_STORAGE_KEY = 'atasoft_ghost_track';
export const RUNWAY_STORAGE_KEY = 'atasoft_last_recommended_runway';
export const GHOST_POINTS = 30;
export const UNPLANNED_RADIUS_NM = 60;
export const NM_TO_UNITS = 3307.14286 / 100;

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

function planOf(record) {
    return record && record.flightPlan && typeof record.flightPlan === 'object'
        ? record.flightPlan
        : null;
}

/** True when a live aircraft has no usable filed plan. */
export function isUnplanned(record) {
    if (!record || typeof record !== 'object') return false;
    const plan = planOf(record);
    if (!plan) return true;
    // Some feeds send an empty object for an unfiled flight.
    return !Object.keys(plan).some((key) => {
        const value = plan[key];
        return value !== null && value !== undefined && String(value).trim() !== '';
    });
}

/** Rows the API already marked as unplanned. */
export function unplannedRows(rows, limit = 20) {
    const list = Array.isArray(rows) ? rows : [];
    const out = list
        .filter((row) => row && typeof row === 'object'
            && !row.hasPlan && !row.has_plan && !row.flightPlan && text(row.callsign))
        .map((row) => ({
            callsign: upper(row.callsign),
            type: upper(row.type || row.aircraftType),
            distanceNm: number(row.distance_nm, number(row.distanceNm)),
            altitudeFt: number(row.altitude_ft, number(row.altitudeFt, number(row.altitude))),
            speedKt: number(row.speed_kt, number(row.speedKt, number(row.speed))),
            heading: number(row.heading),
            onGround: row.on_ground === true || row.on_ground === 1
                || row.onGround === true || row.ground === true,
        }))
        .filter((row) => row.callsign)
        .sort((a, b) => {
            const da = a.distanceNm === null ? Infinity : a.distanceNm;
            const db = b.distanceNm === null ? Infinity : b.distanceNm;
            if (da !== db) return da - db;
            return a.callsign.localeCompare(b.callsign);
        });
    return out.slice(0, Math.max(0, limit));
}

/** ETAs are direct: distance in NM / speed in kt * 3600. */
export function etaSeconds(distanceNm, speedKt) {
    const distance = number(distanceNm);
    const speed = number(speedKt);
    if (distance === null || distance < 0 || speed === null || speed <= 0) return null;
    return Math.max(0, Math.round((distance / speed) * 3600));
}

/** Ordered landing rows. Null ETA rows stay last; ties break on distance. */
export function sequenceRows(rows, limit = 5) {
    const list = Array.isArray(rows) ? rows : [];
    const out = list
        .filter((row) => row && typeof row === 'object' && !row.on_ground && !row.onGround)
        .map((row) => {
            const distanceNm = number(row.distance_nm, number(row.distanceNm));
            const speedKt = number(row.speed_kt, number(row.speedKt, number(row.speed)));
            // An API row that explicitly says eta_sec:null (speed below the
            // API's 30 kt floor) must stay null. Only a row with no ETA field
            // at all gets a client-side estimate.
            const hasEta = Object.prototype.hasOwnProperty.call(row, 'eta_sec')
                || Object.prototype.hasOwnProperty.call(row, 'etaSec');
            const etaSec = hasEta
                ? number(row.eta_sec, number(row.etaSec))
                : etaSeconds(distanceNm, speedKt);
            return {
                callsign: upper(row.filed_callsign || row.filedCallsign || row.callsign || row.id),
                type: upper(row.type || row.aircraftType),
                runway: upper(row.runway || row.rwy),
                distanceNm,
                etaSec,
                altitudeFt: number(row.altitude_ft, number(row.altitudeFt, number(row.altitude))),
                speedKt,
                onGround: false,
            };
        })
        .filter((row) => row.callsign)
        .sort((a, b) => {
            const ea = a.etaSec === null ? Infinity : a.etaSec;
            const eb = b.etaSec === null ? Infinity : b.etaSec;
            if (ea !== eb) return ea - eb;
            const da = a.distanceNm === null ? Infinity : a.distanceNm;
            const db = b.distanceNm === null ? Infinity : b.distanceNm;
            if (da !== db) return da - db;
            return a.callsign.localeCompare(b.callsign);
        });
    const limited = out.slice(0, Math.max(0, limit));
    return limited.map((row, index) => ({ ...row, order: index + 1 }));
}

/** Landing rows from the API's /api/radar-tools payload. */
export function landingRows(tools, limit = 5) {
    const next = tools && tools.landing && Array.isArray(tools.landing.next)
        ? tools.landing.next
        : [];
    return sequenceRows(next, limit);
}

/** METAR wind group: 24008KT, 24008G18KT, VRB03KT. */
export function parseWindFromMetar(metar) {
    const raw = upper(metar);
    if (!raw) return null;
    const match = raw.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/);
    if (!match) return null;
    const direction = match[1] === 'VRB' ? null : Number(match[1]);
    const speedKt = Number(match[2]);
    const gustKt = match[3] === undefined ? null : Number(match[3]);
    if (!Number.isFinite(speedKt)) return null;
    return {
        direction: Number.isFinite(direction) ? direction : null,
        speedKt,
        gustKt: Number.isFinite(gustKt) ? gustKt : null,
    };
}

/** Normalise either API camelCase or the METAR parser's camelCase wind. */
export function normalizeWind(wind) {
    if (!wind || typeof wind !== 'object') return null;
    const rawDirection = wind.direction ?? wind.dir;
    const direction = rawDirection === null || rawDirection === undefined || String(rawDirection).toUpperCase() === 'VRB'
        ? null
        : number(rawDirection);
    const speedKt = number(wind.speed_kt, number(wind.speedKt, number(wind.speed)));
    const gustKt = number(wind.gust_kt, number(wind.gustKt, number(wind.gust)));
    if (speedKt === null) return null;
    // A METAR may report 360 (north); the geometry wants 0.
    const normalDirection = direction !== null && direction >= 0 && direction <= 360
        ? (Math.round(direction) % 360)
        : null;
    return {
        direction: normalDirection,
        speedKt: Math.max(0, speedKt),
        gustKt: gustKt !== null && gustKt > 0 ? gustKt : null,
    };
}

/** Runway designator -> inbound magnetic heading (25L -> 250, 36 -> 360). */
export function runwayHeading(runway) {
    const match = upper(runway).match(/^(\d{1,2})(?:[LCR])?$/);
    if (!match) return null;
    const numberPart = Number(match[1]);
    if (!Number.isInteger(numberPart) || numberPart < 1 || numberPart > 36) return null;
    return numberPart === 36 ? 360 : numberPart * 10;
}

export function angleDifference(a, b) {
    const first = number(a);
    const second = number(b);
    if (first === null || second === null) return null;
    const diff = Math.abs(((first - second) % 360 + 360) % 360);
    return diff > 180 ? 360 - diff : diff;
}

/**
 * Pick the runway with the smallest angular difference from the wind. The
 * designator itself is the heading, so this works without an airport table.
 * A calm or variable wind gives null: there is no honest recommendation.
 */
export function recommendRunway(wind, runways) {
    const normal = normalizeWind(wind);
    if (!normal || normal.speedKt <= 0 || normal.direction === null) return null;
    const names = (Array.isArray(runways) ? runways : [])
        .map((entry) => (typeof entry === 'string' ? entry : entry && entry.name))
        .map((entry) => upper(entry))
        .filter(Boolean);
    const candidates = names
        .map((name) => ({ name, heading: runwayHeading(name) }))
        .filter((entry) => entry.heading !== null)
        .map((entry) => {
            const offsetDeg = angleDifference(entry.heading, normal.direction);
            const offsetRad = (offsetDeg || 0) * Math.PI / 180;
            return {
                runway: entry.name,
                heading: entry.heading,
                offsetDeg,
                headwindKt: Math.max(0, normal.speedKt * Math.cos(offsetRad)),
                crosswindKt: Math.abs(normal.speedKt * Math.sin(offsetRad)),
            };
        })
        .sort((a, b) => {
            if (a.offsetDeg !== b.offsetDeg) return a.offsetDeg - b.offsetDeg;
            return a.runway.localeCompare(b.runway);
        });
    if (!candidates.length) return null;
    const best = candidates[0];
    const windText = `${String(Math.round(normal.direction)).padStart(3, '0')} at ${Math.round(normal.speedKt)} kt`;
    return {
        ...best,
        wind: normal,
        reason: best.offsetDeg === 0
            ? `Wind ${windText}; runway ${best.runway} is aligned with the wind.`
            : `Wind ${windText}; runway ${best.runway} is ${Math.round(best.offsetDeg)} deg off the wind.`,
    };
}

/** API weather object -> {wind, runway, reason} with a safe METAR fallback. */
export function weatherRecommendation(weather, runways) {
    if (!weather || weather.available === false) return null;
    const wind = normalizeWind(weather.wind) || parseWindFromMetar(weather.metar);
    if (!wind) return null;
    const recommendation = recommendRunway(wind, runways || [weather.runway].filter(Boolean));
    if (!recommendation && weather.runway) {
        return {
            runway: upper(weather.runway),
            wind,
            reason: text(weather.reason, `Wind ${String(wind.direction ?? 'VRB').padStart(3, '0')} at ${wind.speedKt} kt.`),
        };
    }
    return recommendation;
}

/** Compare the stored recommendation key with the new one. */
export function runwayChange(previous, next, airport = '') {
    const runway = upper(next && (next.runway || next));
    if (!runway) return null;
    const icao = upper(airport);
    const key = icao ? `${icao}:${runway}` : runway;
    if (!previous) return { changed: false, first: true, key, runway };
    const previousText = upper(previous);
    // A controller changing field must not get a runway-change call just
    // because the previous field's key was stored under the same key name.
    if (icao && previousText.includes(':')) {
        const previousAirport = previousText.split(':')[0];
        if (previousAirport && previousAirport !== icao) {
            return { changed: false, first: true, key, runway };
        }
    }
    const same = previousText === key || (!previousText.includes(':') && previousText === runway);
    return {
        changed: !same,
        first: false,
        key,
        runway,
        previous: previousText,
        reason: text(next && next.reason),
    };
}

function watchEntryPattern(entry) {
    const raw = upper(entry).replace(/\s+/g, '');
    if (!raw) return null;
    const wildcard = raw.endsWith('*');
    const base = (wildcard ? raw.slice(0, -1) : raw).replace(/[^A-Z0-9-]/g, '');
    if (!base) return null;
    return { base, wildcard };
}

export function normalizeWatchlist(entries) {
    let list = entries;
    if (typeof list === 'string') {
        const raw = list.trim();
        if (!raw) return [];
        try {
            const parsed = JSON.parse(raw);
            list = Array.isArray(parsed) ? parsed : [raw];
        } catch (_) {
            list = raw.split(/[\n,]+/);
        }
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of list) {
        const clean = text(entry).replace(/\s+/g, '').toUpperCase();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
    }
    return out;
}

function watchCandidates(record, id) {
    const plan = planOf(record) || {};
    const values = [
        id,
        record && record.callsign,
        record && record.registration,
        record && record.reg,
        record && record.tail,
        plan.callsign,
        plan.registration,
        plan.reg,
        plan.tail,
        plan.tailNumber,
    ];
    const out = [];
    for (const value of values) {
        const clean = upper(value).replace(/\s+/g, '');
        if (clean) out.push(clean);
        const alphanumeric = clean.replace(/[^A-Z0-9]/g, '');
        if (alphanumeric && alphanumeric !== clean) out.push(alphanumeric);
    }
    return [...new Set(out)];
}

function watchMatch(entry, candidates) {
    const pattern = watchEntryPattern(entry);
    if (!pattern) return false;
    const plainBase = pattern.base.replace(/[^A-Z0-9]/g, '');
    return candidates.some((candidate) => {
        const plain = candidate.replace(/[^A-Z0-9]/g, '');
        if (pattern.wildcard) return plain.startsWith(plainBase);
        return candidate === pattern.base || plain === pattern.base || plain === plainBase;
    });
}

/**
 * Match a watchlist against live aircraft. Returns one row per aircraft, with
 * every watch entry that matched it (so the alert stays once per aircraft).
 */
export function watchlistMatches(aircraft, entries) {
    const list = normalizeWatchlist(entries);
    if (!list.length) return [];
    const records = Array.isArray(aircraft)
        ? aircraft.map((record, index) => [record && (record.id || record.callsign) || `AC${index + 1}`, record])
        : Object.entries(aircraft && typeof aircraft === 'object' ? aircraft : {});
    const out = [];
    for (const [id, record] of records) {
        if (!record || typeof record !== 'object') continue;
        const candidates = watchCandidates(record, id);
        if (!candidates.length) continue;
        const matched = list.filter((entry) => watchMatch(entry, candidates));
        if (!matched.length) continue;
        const plan = planOf(record) || {};
        out.push({
            id: text(id, candidates[0]),
            callsign: upper(plan.callsign || record.callsign || id),
            registration: upper(plan.registration || plan.reg || plan.tailNumber || record.registration || record.reg || record.tail),
            type: upper(plan.aircraft || plan.type || record.aircraftType || record.type),
            altitudeFt: number(record.altitudeFt, number(record.altitude)),
            onGround: record.onGround === true || record.isOnGround === true || record.isTaxiing === true,
            entries: matched,
            entry: matched[0],
        });
    }
    return out.sort((a, b) => a.callsign.localeCompare(b.callsign));
}

/** UTC day used by the go-around statistics. */
export function utcDate(ts = Date.now()) {
    const date = new Date(Number(ts) > 100000000000 ? Number(ts) : Number(ts) * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
}

function sortCounts(map, keyName, limit = 99) {
    return [...map.entries()]
        .map(([key, count]) => ({ [keyName]: key, count }))
        .sort((a, b) => (b.count - a.count) || String(a[keyName]).localeCompare(String(b[keyName])))
        .slice(0, limit);
}

/**
 * Group raw go-around events into the daily statistic shape. Detectors only
 * post an event after the shared rule (src/goAroundRule.js) confirms a steep
 * descent (VS <= -1200 ft/min) followed by a +500 ft rise.
 */
export function groupGoAroundEvents(events, options = {}) {
    const list = Array.isArray(events) ? events : [];
    const icao = upper(options.airport);
    const date = text(options.date, utcDate());
    const filtered = list.filter((event) => {
        if (!event || typeof event !== 'object') return false;
        if (icao && upper(event.airport || event.icao) !== icao) return false;
        if (date && event.ts && utcDate(event.ts) !== date) return false;
        return true;
    });
    const byRunway = new Map();
    const byType = new Map();
    const byCallsign = new Map();
    for (const event of filtered) {
        const runway = upper(event.runway || event.rwy, 'UNKNOWN');
        const type = upper(event.type || event.aircraftType, 'UNKNOWN');
        const callsign = upper(event.callsign || event.id, 'UNKNOWN');
        byRunway.set(runway, (byRunway.get(runway) || 0) + 1);
        byType.set(type, (byType.get(type) || 0) + 1);
        byCallsign.set(callsign, (byCallsign.get(callsign) || 0) + 1);
    }
    return {
        date,
        total: filtered.length,
        by_runway: sortCounts(byRunway, 'runway'),
        by_type: sortCounts(byType, 'type'),
        top: sortCounts(byCallsign, 'callsign', 5),
    };
}

/** Safe normalisation of the API's go_arounds block. */
export function goAroundStats(stats, options = {}) {
    if (!stats || typeof stats !== 'object') {
        return { date: text(options.date, utcDate()), total: 0, by_runway: [], by_type: [], top: [] };
    }
    const byRunway = Array.isArray(stats.by_runway || stats.byRunway)
        ? (stats.by_runway || stats.byRunway)
        : [];
    const byType = Array.isArray(stats.by_type || stats.byType)
        ? (stats.by_type || stats.byType)
        : [];
    const top = Array.isArray(stats.top) ? stats.top : [];
    const clean = (rows, key) => rows
        .map((row) => ({
            [key]: upper(row && (row[key] || row.name)),
            count: number(row && row.count, 0),
        }))
        .filter((row) => row[key] && row.count > 0)
        .sort((a, b) => (b.count - a.count) || a[key].localeCompare(b[key]));
    return {
        date: text(stats.date, text(options.date, utcDate())),
        total: Math.max(0, number(stats.total, 0)),
        by_runway: clean(byRunway, 'runway'),
        by_type: clean(byType, 'type').slice(0, 20),
        top: clean(top, 'callsign').slice(0, 5),
    };
}

/** Bounds of every replay frame, in world units (raw feed x/y / 100). */
export function replayBounds(frames) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const frame of Array.isArray(frames) ? frames : []) {
        const aircraft = frame && Array.isArray(frame.aircraft) ? frame.aircraft : [];
        for (const ac of aircraft) {
            const x = number(ac && ac.x);
            const y = number(ac && ac.y);
            if (x === null || y === null) continue;
            const px = x / 100;
            const py = y / 100;
            minX = Math.min(minX, px);
            maxX = Math.max(maxX, px);
            minY = Math.min(minY, py);
            maxY = Math.max(maxY, py);
        }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    const padX = Math.max(1, (maxX - minX) * 0.06);
    const padY = Math.max(1, (maxY - minY) * 0.06);
    return {
        minX: minX - padX,
        maxX: maxX + padX,
        minY: minY - padY,
        maxY: maxY + padY,
        width: (maxX - minX) + padX * 2,
        height: (maxY - minY) + padY * 2,
    };
}

export function projectReplayAircraft(ac, bounds, width, height, padding = 8) {
    if (!ac || !bounds) return null;
    const x = number(ac.x);
    const y = number(ac.y);
    if (x === null || y === null) return null;
    const innerW = Math.max(1, width - padding * 2);
    const innerH = Math.max(1, height - padding * 2);
    return {
        x: padding + ((x / 100) - bounds.minX) / bounds.width * innerW,
        y: padding + ((y / 100) - bounds.minY) / bounds.height * innerH,
        ground: ac.ground === true || ac.ground === 1 || ac.on_ground === true,
        altitudeFt: number(ac.alt, number(ac.altitude, number(ac.altitude_ft))),
        heading: number(ac.hdg, number(ac.heading)),
    };
}

export function replayFrameRange(frames) {
    const list = Array.isArray(frames) ? frames : [];
    if (!list.length) return null;
    const times = list.map((frame) => number(frame && frame.ts)).filter((ts) => ts !== null);
    if (!times.length) return null;
    return { from: Math.min(...times), to: Math.max(...times) };
}

/** Nearest frame at or before ts (binary search), or null. */
export function frameAtTime(frames, ts) {
    const list = Array.isArray(frames) ? frames : [];
    const target = number(ts);
    if (!list.length || target === null) return null;
    let low = 0;
    let high = list.length - 1;
    let answer = null;
    while (low <= high) {
        const middle = (low + high) >> 1;
        const stamp = number(list[middle] && list[middle].ts);
        if (stamp === null) return list[middle];
        if (stamp <= target) {
            answer = list[middle];
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    return answer || list[0];
}

/**
 * The last N server trail points, normalized from raw feed units. Accepts
 * `[x, y, alt, ground]` arrays (data.php) or already-normalized `{x,y}`.
 */
export function ghostTrail(points, limit = GHOST_POINTS) {
    const size = Math.max(0, Math.floor(Number(limit) || 0));
    if (!size) return [];
    const list = Array.isArray(points) ? points.slice(-size) : [];
    const out = [];
    for (const point of list) {
        if (Array.isArray(point) && point.length >= 2) {
            const x = number(point[0]);
            const y = number(point[1]);
            if (x === null || y === null) continue;
            out.push({
                x: x / 100,
                y: y / 100,
                alt: number(point[2]),
                onGround: !!point[3],
            });
        } else if (point && typeof point === 'object') {
            const x = number(point.x);
            const y = number(point.y);
            if (x === null || y === null) continue;
            out.push({ x, y, alt: number(point.alt), onGround: point.onGround === true });
        }
    }
    return out;
}

export function formatEta(seconds) {
    const sec = number(seconds);
    if (sec === null || sec < 0) return '—';
    const total = Math.round(sec);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
    return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatDistance(nm) {
    const value = number(nm);
    return value === null ? '—' : `${value.toFixed(1)} NM`;
}

export function formatAltitude(ft) {
    const value = number(ft);
    return value === null ? '—' : `${Math.round(value).toLocaleString('en-US')} ft`;
}

export function formatSpeed(kt) {
    const value = number(kt);
    return value === null ? '—' : `${Math.round(value)} kt`;
}
