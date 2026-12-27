const NM_UNITS = 33.0714286;
const DEFAULT_HORIZON_S = 90;
const DEFAULT_SEPARATION_NM = 3;
const DEFAULT_SEPARATION_FT = 1000;
const STRIP_BAYS = ['DEP', 'TAXI', 'ARR'];
const PROFILE_SLOTS = ['GND', 'TWR', 'CTR'];

function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
}

function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

function normHeading(value) {
    return ((Math.round(Number(value) || 0) % 360) + 360) % 360;
}

function rowOf(raw, fallbackId) {
    if (!raw || typeof raw !== 'object') return null;
    const pos = raw.position && typeof raw.position === 'object' ? raw.position : raw;
    const hasPosition = Boolean(raw.position && typeof raw.position === 'object');
    const rawX = Number(pos.x);
    const rawY = Number(pos.y);
    const x = Number.isFinite(rawX) ? rawX : 0;
    const y = Number.isFinite(rawY) ? rawY : 0;
    const scale = hasPosition || Math.abs(x) > 2000 || Math.abs(y) > 2000 ? 100 : 1;
    return {
        id: String(raw.id || raw.callsign || fallbackId || ''),
        callsign: String(raw.callsign || raw.id || fallbackId || '').toUpperCase(),
        type: String(raw.type || raw.aircraft || '').toUpperCase(),
        x: x / scale,
        y: y / scale,
        altitude: Math.round(Number(raw.altitude) || 0),
        speed: Math.max(0, Math.round(Number(raw.speed !== undefined ? raw.speed : raw.groundSpeed) || 0)),
        heading: normHeading(raw.heading !== undefined ? raw.heading : raw.hdg),
        ground: Boolean(raw.ground || raw.onGround || raw.isOnGround || raw.isTaxiing),
        emergency: Boolean(raw.emergency || raw.isEmergency || raw.emergencyFeed),
        dep: String(raw.dep || (raw.flightPlan && raw.flightPlan.dep) || '').toUpperCase(),
        arr: String(raw.arr || (raw.flightPlan && raw.flightPlan.arr) || '').toUpperCase(),
    };
}

export function normalizeTraffic(input) {
    const rows = [];
    if (Array.isArray(input)) {
        input.forEach((raw, index) => {
            const row = rowOf(raw, index);
            if (row) rows.push(row);
        });
    } else if (input && typeof input === 'object') {
        for (const [id, raw] of Object.entries(input)) {
            const row = rowOf(raw, id);
            if (row) rows.push(row);
        }
    }
    return rows;
}

export function whatIfVector(target, traffic, headingDeg, options = {}) {
    const horizon = Number(options.horizon) > 0 ? Number(options.horizon) : DEFAULT_HORIZON_S;
    const sepNm = Number(options.separationNm) > 0 ? Number(options.separationNm) : DEFAULT_SEPARATION_NM;
    const sepFt = Number(options.separationFt) > 0 ? Number(options.separationFt) : DEFAULT_SEPARATION_FT;
    const self = rowOf(target, 'SELF');
    if (!self) return { heading: 0, path: [], conflicts: [], created: [], resolved: [], minNm: null };
    const others = normalizeTraffic(traffic).filter((row) => row.id !== self.id && row.callsign !== self.callsign);

    const scan = (heading) => {
        const rad = (heading * Math.PI) / 180;
        const vx = Math.sin(rad) * self.speed / 3600 * NM_UNITS;
        const vy = -Math.cos(rad) * self.speed / 3600 * NM_UNITS;
        const found = [];
        for (const other of others) {
            if (Math.abs(other.altitude - self.altitude) >= sepFt) continue;
            if (Math.abs(other.x - self.x) > sepNm * NM_UNITS * 6 && Math.abs(other.y - self.y) > sepNm * NM_UNITS * 6) continue;
            const orad = (other.heading * Math.PI) / 180;
            const ovx = Math.sin(orad) * other.speed / 3600 * NM_UNITS;
            const ovy = -Math.cos(orad) * other.speed / 3600 * NM_UNITS;
            const rx = other.x - self.x;
            const ry = other.y - self.y;
            const wx = vx - ovx;
            const wy = vy - ovy;
            const ww = wx * wx + wy * wy;
            let t = ww > 1e-12 ? (rx * wx + ry * wy) / ww : 0;
            t = clamp(t, 0, horizon);
            const dx = rx - wx * t;
            const dy = ry - wy * t;
            const nm = Math.hypot(dx, dy) / NM_UNITS;
            if (nm > sepNm) continue;
            found.push({ id: other.id, callsign: other.callsign, nm: round2(nm), seconds: Math.round(t), altitude: other.altitude });
        }
        found.sort((a, b) => a.seconds - b.seconds || a.nm - b.nm || a.callsign.localeCompare(b.callsign));
        return found;
    };

    const heading = normHeading(headingDeg);
    const baseline = scan(self.heading).map((item) => item.callsign);
    const conflicts = scan(heading);
    const after = new Set(conflicts.map((item) => item.callsign));
    const created = conflicts.filter((item) => !baseline.includes(item.callsign));
    const resolved = baseline.filter((callsign) => !after.has(callsign));
    const rad = (heading * Math.PI) / 180;
    const distance = (self.speed / 3600) * horizon * NM_UNITS;
    const path = [
        { x: round2(self.x), y: round2(self.y) },
        { x: round2(self.x + Math.sin(rad) * distance), y: round2(self.y - Math.cos(rad) * distance) },
    ];
    const minNm = conflicts.length ? Math.min(...conflicts.map((item) => item.nm)) : null;
    return { heading, path, conflicts, created, resolved, minNm };
}

export function declutterState({ rangeNm = 20, trafficCount = 0 } = {}) {
    const range = Math.max(1, Number(rangeNm) || 20);
    const count = Math.max(0, Number(trafficCount) || 0);
    if (count >= 55 || range >= 220) {
        return { level: 'minimal', showType: false, showSpeed: false, showAltitude: true, hideTags: true };
    }
    if (count >= 28 || range >= 120) {
        return { level: 'compact', showType: false, showSpeed: false, showAltitude: true, hideTags: false };
    }
    return { level: 'full', showType: true, showSpeed: true, showAltitude: true, hideTags: false };
}

export function declutterTagLines(row, selected, state) {
    const tags = [];
    const callsign = String((row && row.callsign) || '').toUpperCase();
    if (!callsign) return tags;
    tags.push(callsign);
    if (selected) {
        if (row.altitude !== undefined) tags.push(String(row.altitude));
        if (Number(row.speed) > 0) tags.push(String(row.speed));
        if (row.type) tags.push(String(row.type));
        return tags;
    }
    if (!state || state.level === 'full') {
        if (row.altitude !== undefined) tags.push(String(row.altitude));
        if (row.speed !== undefined && Number(row.speed) > 0) tags.push(String(row.speed));
        if (row.type) tags.push(String(row.type));
        return tags;
    }
    if (state.hideTags) return [];
    if (state.showAltitude && row.altitude !== undefined) tags.push(String(row.altitude));
    if (state.showSpeed && Number(row.speed) > 0) tags.push(String(row.speed));
    if (state.showType && row.type) tags.push(String(row.type));
    return tags;
}

function stripBay(row, station) {
    const code = String(station || '').toUpperCase();
    if (row.ground) return 'TAXI';
    if (code && row.arr === code && row.altitude < 12000) return 'ARR';
    return 'DEP';
}

export function buildFlightStrips(input, station = '') {
    const board = { DEP: [], TAXI: [], ARR: [] };
    for (const row of normalizeTraffic(input)) {
        const bay = stripBay(row, station);
        board[bay].push({
            id: row.id || row.callsign,
            callsign: row.callsign,
            type: row.type,
            bay,
            emergency: row.emergency,
            altitude: row.altitude,
            dep: row.dep,
            arr: row.arr,
        });
    }
    for (const bay of STRIP_BAYS) {
        board[bay].sort((a, b) => Number(b.emergency) - Number(a.emergency) || a.callsign.localeCompare(b.callsign));
    }
    return board;
}

export function moveStrip(board, id, bay) {
    const next = { DEP: [], TAXI: [], ARR: [] };
    if (!board || typeof board !== 'object' || !STRIP_BAYS.includes(bay)) return next;
    let moved = null;
    for (const name of STRIP_BAYS) {
        for (const strip of Array.isArray(board[name]) ? board[name] : []) {
            if (!strip || typeof strip !== 'object') continue;
            if (String(strip.id) === String(id)) {
                moved = { ...strip, bay };
            } else if (STRIP_BAYS.includes(name)) {
                next[name].push({ ...strip, bay: name });
            }
        }
    }
    if (moved) next[bay].unshift(moved);
    return next;
}

export function serializeStrips(board) {
    const clean = { DEP: [], TAXI: [], ARR: [] };
    for (const bay of STRIP_BAYS) {
        for (const strip of (board && Array.isArray(board[bay]) ? board[bay] : [])) {
            if (!strip || !strip.id) continue;
            clean[bay].push(String(strip.id));
        }
    }
    return JSON.stringify(clean);
}

export function parseStrips(text, input, station = '') {
    const board = buildFlightStrips(input, station);
    let saved = null;
    try {
        saved = JSON.parse(String(text || ''));
    } catch (_) {
        saved = null;
    }
    if (!saved || typeof saved !== 'object') return board;
    const known = new Map();
    for (const bay of STRIP_BAYS) for (const strip of board[bay]) known.set(String(strip.id), strip);
    const byId = new Map();
    for (const bay of STRIP_BAYS) {
        const list = Array.isArray(saved[bay]) ? saved[bay] : [];
        for (const id of list) {
            const strip = known.get(String(id));
            if (!strip) continue;
            byId.set(String(id), { ...strip, bay });
        }
    }
    const next = { DEP: [], TAXI: [], ARR: [] };
    for (const bay of STRIP_BAYS) {
        for (const [id, strip] of byId) {
            if (strip.bay === bay) next[bay].push(strip);
        }
    }
    return next;
}

export function controllerProfileSlot(position) {
    const value = String(position || '').toUpperCase();
    if (/GND|GROUND|DELIVERY|APRON|CLEARANCE/.test(value)) return 'GND';
    if (/TWR|TOWER/.test(value)) return 'TWR';
    return 'CTR';
}

export function parseProfileStore(text) {
    try {
        const data = JSON.parse(String(text || ''));
        if (!data || typeof data !== 'object') return {};
        const store = {};
        for (const slot of PROFILE_SLOTS) {
            const entry = data[slot];
            if (!entry || typeof entry !== 'object') continue;
            const range = Number(entry.range);
            if (!Number.isFinite(range) || range <= 0) continue;
            store[slot] = { range: clamp(Math.round(range * 10) / 10, 1, 400), savedAt: Number(entry.savedAt) || 0 };
        }
        return store;
    } catch (_) {
        return {};
    }
}

export function serializeProfileStore(store) {
    const clean = {};
    for (const slot of PROFILE_SLOTS) {
        const entry = store && store[slot];
        if (!entry || !Number.isFinite(Number(entry.range))) continue;
        clean[slot] = { range: clamp(Number(entry.range), 1, 400), savedAt: Number(entry.savedAt) || 0 };
    }
    return JSON.stringify(clean);
}

export function saveControllerProfile(store, slot, layout, now = Date.now()) {
    const key = PROFILE_SLOTS.includes(slot) ? slot : 'CTR';
    const next = { ...(store && typeof store === 'object' ? store : {}) };
    const range = clamp(Number(layout && layout.range) || 20, 1, 400);
    next[key] = { range: Math.round(range * 10) / 10, savedAt: now };
    return next;
}

export function loadControllerProfile(store, slot) {
    const entry = store && store[slot];
    if (!entry || !Number.isFinite(Number(entry.range))) return null;
    return { range: clamp(Number(entry.range), 1, 400) };
}

export function replayTimelineEvents(points, provided) {
    const given = Array.isArray(provided) ? provided.filter((event) => event && Number.isFinite(Number(event.ts))) : [];
    if (given.length) {
        return given
            .map((event) => ({
                ts: Number(event.ts),
                type: String(event.type || 'event'),
                label: String(event.label || event.type || 'EVENT').toUpperCase(),
            }))
            .sort((a, b) => a.ts - b.ts);
    }
    const list = Array.isArray(points) ? points : [];
    const events = [];
    let seenAir = false;
    let wasGround = null;
    let emergencyMarked = false;
    for (const point of list) {
        if (!point || typeof point !== 'object') continue;
        const ground = Number(point.ground) === 1 || point.ground === true;
        const ts = Number(point.ts) || 0;
        if (!emergencyMarked && (Number(point.emergency) > 0 || point.emergency === true)) {
            events.push({ ts, type: 'emergency', label: 'EMERGENCY' });
            emergencyMarked = true;
        }
        if (wasGround === false && ground) {
            events.push({ ts, type: 'landing', label: 'LANDING' });
        } else if (wasGround === true && !ground && seenAir) {
            events.push({ ts, type: 'go-around', label: 'GO-AROUND' });
        }
        if (!ground) seenAir = true;
        wasGround = ground;
    }
    return events;
}

export function replayEventPercent(event, firstTs, lastTs) {
    const span = Number(lastTs) - Number(firstTs);
    if (!(span > 0)) return 0;
    const pct = ((Number(event && event.ts) - Number(firstTs)) / span) * 100;
    return clamp(Math.round(pct * 10) / 10, 0, 100);
}

export function createTaxiRoute(callsign, airport) {
    return { callsign: String(callsign || '').toUpperCase(), airport: String(airport || '').toUpperCase(), points: [] };
}

export function addTaxiPoint(route, x, y) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const nx = clamp(Math.round(Number(x) || 0), 0, 100);
    const ny = clamp(Math.round(Number(y) || 0), 0, 100);
    const points = Array.isArray(base.points) ? base.points.slice() : [];
    const last = points[points.length - 1];
    if (!last || last.x !== nx || last.y !== ny) points.push({ x: nx, y: ny });
    return { callsign: String(base.callsign || '').toUpperCase(), airport: String(base.airport || '').toUpperCase(), points };
}

export function undoTaxiPoint(route) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const points = Array.isArray(base.points) ? base.points.slice(0, -1) : [];
    return { callsign: String(base.callsign || '').toUpperCase(), airport: String(base.airport || '').toUpperCase(), points };
}

export function taxiRouteLengthNm(route) {
    const points = route && Array.isArray(route.points) ? route.points : [];
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
        total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return Math.round(total * 0.05 * 100) / 100;
}

export function encodeTaxiRoute(route) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const callsign = String(base.callsign || '').replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 12);
    const airport = String(base.airport || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
    const points = (Array.isArray(base.points) ? base.points : [])
        .map((point) => `${clamp(Math.round(Number(point.x) || 0), 0, 100)},${clamp(Math.round(Number(point.y) || 0), 0, 100)}`)
        .join(';');
    return `${callsign}@${airport}@${points}`;
}

export function decodeTaxiRoute(text) {
    const parts = String(text || '').split('@');
    if (parts.length !== 3) return null;
    const callsign = parts[0].replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 12);
    const airport = parts[1].replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
    if (!callsign) return null;
    const points = [];
    for (const chunk of parts[2].split(';')) {
        if (!chunk) continue;
        const pair = chunk.split(',');
        if (pair.length !== 2) continue;
        const x = Number(pair[0]);
        const y = Number(pair[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push({ x: clamp(Math.round(x), 0, 100), y: clamp(Math.round(y), 0, 100) });
    }
    return { callsign, airport, points };
}

export function taxiShareUrl(baseUrl, route) {
    const base = String(baseUrl || '').split('#')[0];
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}taxi=${encodeURIComponent(encodeTaxiRoute(route))}`;
}

function splitLines(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

export function atisDiff(previous, current) {
    const before = splitLines(previous);
    const after = splitLines(current);
    if (!before.length) {
        return { changed: false, added: 0, removed: 0, lines: after.map((text) => ({ kind: 'same', text })) };
    }
    const rows = before.length;
    const cols = after.length;
    const table = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
    for (let i = rows - 1; i >= 0; i -= 1) {
        for (let j = cols - 1; j >= 0; j -= 1) {
            table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }
    const lines = [];
    let added = 0;
    let removed = 0;
    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
        if (before[i] === after[j]) {
            lines.push({ kind: 'same', text: after[j] });
            i += 1;
            j += 1;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
            lines.push({ kind: 'removed', text: before[i] });
            removed += 1;
            i += 1;
        } else {
            lines.push({ kind: 'added', text: after[j] });
            added += 1;
            j += 1;
        }
    }
    while (i < rows) {
        lines.push({ kind: 'removed', text: before[i] });
        removed += 1;
        i += 1;
    }
    while (j < cols) {
        lines.push({ kind: 'added', text: after[j] });
        added += 1;
        j += 1;
    }
    return { changed: added + removed > 0, added, removed, lines };
}

export function emptyPersonalStats() {
    return { aircraft: {}, airports: {}, minutes: 0, updatedAt: 0 };
}

export function parsePersonalStats(text) {
    try {
        const data = JSON.parse(String(text || ''));
        if (!data || typeof data !== 'object') return emptyPersonalStats();
        const stats = emptyPersonalStats();
        if (data.aircraft && typeof data.aircraft === 'object') {
            for (const [key, value] of Object.entries(data.aircraft)) {
                const count = Math.max(0, Math.round(Number(value) || 0));
                if (key && count > 0) stats.aircraft[String(key).toUpperCase()] = count;
            }
        }
        if (data.airports && typeof data.airports === 'object') {
            for (const [key, value] of Object.entries(data.airports)) {
                const count = Math.max(0, Math.round(Number(value) || 0));
                const code = String(key).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                if (code && count > 0) stats.airports[code] = count;
            }
        }
        stats.minutes = Math.max(0, Math.round(Number(data.minutes) || 0));
        stats.updatedAt = Math.max(0, Number(data.updatedAt) || 0);
        return stats;
    } catch (_) {
        return emptyPersonalStats();
    }
}

export function serializePersonalStats(stats) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    return JSON.stringify({
        aircraft: base.aircraft || {},
        airports: base.airports || {},
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        updatedAt: Number(base.updatedAt) || 0,
    });
}

export function recordPersonalStat(stats, event) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    const next = {
        aircraft: { ...(base.aircraft || {}) },
        airports: { ...(base.airports || {}) },
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        updatedAt: Number(base.updatedAt) || 0,
    };
    if (!event || typeof event !== 'object') return next;
    const callsign = String(event.callsign || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
    if (event.type === 'track' && callsign) {
        next.aircraft[callsign] = (Number(next.aircraft[callsign]) || 0) + 1;
        next.updatedAt = Number(event.ts) || next.updatedAt;
    } else if (event.type === 'airport') {
        const code = String(event.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        if (code) {
            next.airports[code] = (Number(next.airports[code]) || 0) + 1;
            next.updatedAt = Number(event.ts) || next.updatedAt;
        }
    } else if (event.type === 'minute') {
        next.minutes += Math.max(0, Math.round(Number(event.minutes) || 1));
        next.updatedAt = Number(event.ts) || next.updatedAt;
    }
    return next;
}

export function personalStatsSummary(stats) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    const aircraft = Object.entries(base.aircraft || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const airports = Object.entries(base.airports || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return {
        controlled: aircraft.reduce((sum, [, count]) => sum + Number(count || 0), 0),
        uniqueAircraft: aircraft.length,
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        topAirports: airports.slice(0, 5).map(([code, count]) => ({ code, count: Number(count) })),
        topAircraft: aircraft.slice(0, 5).map(([callsign, count]) => ({ callsign, count: Number(count) })),
    };
}

export function trainingFromReplay(flight = {}, points = []) {
    const list = (Array.isArray(points) ? points : []).filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)));
    if (list.length < 2) return null;
    const first = list[0];
    const last = list[list.length - 1];
    const callsign = String(flight.callsign || flight.displayCallsign || 'TRAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'TRAIN';
    const events = replayTimelineEvents(list, flight.events || []);
    const kinds = new Set(events.map((event) => event.type));
    let focus = 'Vector and sequencing';
    if (kinds.has('emergency')) focus = 'Emergency priority handling';
    else if (kinds.has('go-around')) focus = 'Go-around and re-sequencing';
    else if (kinds.has('landing')) focus = 'Approach to landing sequence';
    else if (Number(first.ground) === 1 || Number(last.ground) === 1 || first.ground === true || last.ground === true) focus = 'Ground movement and taxi';
    const steps = [
        { at: 0, instruction: `Identify ${callsign} and confirm position and altitude.` },
        { at: 0.35, instruction: 'Issue the next heading or altitude change the recording calls for.' },
        { at: 0.7, instruction: 'Check separation with neighbouring traffic and resolve any conflict.' },
        { at: 1, instruction: focus },
    ];
    const step = Math.max(1, Math.floor(list.length / 12));
    const traffic = [];
    for (let i = 0; i < list.length && traffic.length < 12; i += step) {
        const point = list[i];
        traffic.push({
            callsign: `${callsign}-${traffic.length + 1}`,
            x: Number(point.x) || 0,
            y: Number(point.y) || 0,
            altitude: Math.round(Number(point.alt) || 0),
            heading: normHeading(point.hdg),
            speed: Math.max(0, Math.round(Number(point.gs) || 0)),
            ground: Number(point.ground) === 1 || point.ground === true,
        });
    }
    const from = Number(first.ts) || 0;
    const to = Number(last.ts) || 0;
    return {
        callsign,
        title: `TRAINING ${callsign}: ${focus}`,
        focus,
        from,
        to,
        durationSec: Math.max(0, Math.round(to - from)),
        steps,
        events: events.map((event) => event.label),
        traffic,
    };
}
