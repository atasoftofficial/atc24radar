// ATASOFT: the Centre's own temporary airways.
//
// WHAT THIS IS
// ------------
// While working a sector, a controller draws his own arrival, departure and
// overflight routes inside the airspace he controls: ARR (one per arrival
// runway if he likes), DEP (one per departure runway) and OFT - overflights
// that cross the sector toward somewhere else. Each route has its own name
// and colour, several of each kind may exist, and they live only in this
// browser (localStorage, per airspace): a personal, temporary highway for the
// duration of the control session - nothing is published anywhere.
//
// Drawing is freehand: every map click while Draw mode is on appends a point,
// so a straight line and a zigzag are the same gesture with a different
// number of clicks. Draw mode is left from the Centre overlay's top row.
//
// SUGGESTION ("which route do I put this aircraft on") is a shortcut, not an
// order: given the selected aircraft's filed plan, the kind is decided by
// which end of the flight this airspace is (arriving here -> ARR, departing
// here -> DEP, otherwise -> OFT) and the nearest route of that kind wins. The
// panel then shows that route emphasized on the scope and the live required
// heading to join it, recomputed every data cycle as the aircraft moves.
//
// WHAT IS PURE (and tested by tools/verify-centre-routes.mjs): everything in
// this file. No DOM, no localStorage access inside the geometry - the store
// is passed in, so Node can drive the whole module with a plain object.

export const ROUTE_KINDS = ['ARR', 'DEP', 'OFT'];

export const ROUTE_KIND_LABELS = {
    ARR: 'Arrival',
    DEP: 'Departure',
    OFT: 'Overflight',
};

export const ROUTE_KIND_DEFAULT_COLORS = {
    ARR: '#4fd6ff',
    DEP: '#7dff9a',
    OFT: '#ffc857',
};

const STORAGE_KEY = 'atasoft_centre_user_routes_v1';
const MAX_POINTS_PER_ROUTE = 64;
const MAX_ROUTES_PER_FIELD = 24;

function upper(value) {
    return String(value == null ? '' : value).trim().toUpperCase();
}

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/** Bearing in degrees from (x1,y1) to (x2,y2). Map y points south. */
export function bearingDeg(x1, y1, x2, y2) {
    const dx = Number(x2) - Number(x1);
    const dy = Number(y2) - Number(y1);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return null;
    return (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
}

/** Shortest signed turn from `from` to `to`, in degrees (-180..180]. */
export function signedTurnDeg(from, to) {
    if (!Number.isFinite(Number(from)) || !Number.isFinite(Number(to))) return null;
    return ((Number(to) - Number(from) + 540) % 360) - 180;
}

/** 'L' / 'R' / '' (within 4 deg there is nothing to turn). */
export function turnDirection(fromHeading, toHeading) {
    const turn = signedTurnDeg(fromHeading, toHeading);
    if (turn === null || Math.abs(turn) < 4) return '';
    return turn < 0 ? 'L' : 'R';
}

export function formatJoinHeading(heading, turn) {
    if (!Number.isFinite(Number(heading))) return '--';
    const hdg = String(Math.round(Number(heading))).padStart(3, '0');
    return turn ? `${turn} ${hdg}` : hdg;
}

function cleanPoints(points) {
    const out = [];
    for (const point of Array.isArray(points) ? points : []) {
        const x = num(point && point.x);
        const y = num(point && point.y);
        if (x === null || y === null) continue;
        const last = out[out.length - 1];
        if (last && last.x === x && last.y === y) continue;
        out.push({ x, y });
        if (out.length >= MAX_POINTS_PER_ROUTE) break;
    }
    return out;
}

function cleanColor(color, kind) {
    const text = String(color || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(text)) return text;
    if (/^#[0-9a-fA-F]{3}$/.test(text)) {
        return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
    }
    return ROUTE_KIND_DEFAULT_COLORS[kind] || '#ffffff';
}

/**
 * All user routes, as { [ICAO]: route[] }. Corrupt entries are dropped, never
 * thrown on: a bad draft must not cost the good routes.
 */
export function loadUserRoutes(store) {
    let raw = null;
    try {
        raw = store ? store.getItem(STORAGE_KEY) : null;
    } catch (_) {
        return {};
    }
    if (!raw) return {};
    let parsed = null;
    try {
        parsed = JSON.parse(raw);
    } catch (_) {
        return {};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [icao, list] of Object.entries(parsed)) {
        const code = upper(icao);
        if (!/^[A-Z]{4}$/.test(code) || !Array.isArray(list)) continue;
        const routes = [];
        for (const entry of list) {
            if (!entry || typeof entry !== 'object') continue;
            const kind = upper(entry.kind);
            const points = cleanPoints(entry.points);
            if (!ROUTE_KINDS.includes(kind) || points.length < 2) continue;
            routes.push({
                id: String(entry.id || '').trim() || `R${Date.now()}${routes.length}`,
                kind,
                name: String(entry.name || '').trim().slice(0, 40) || `${kind} ${routes.length + 1}`,
                color: cleanColor(entry.color, kind),
                points,
                visible: entry.visible !== false,
                createdAt: num(entry.createdAt) || Date.now(),
            });
            if (routes.length >= MAX_ROUTES_PER_FIELD) break;
        }
        if (routes.length) out[code] = routes;
    }
    return out;
}

export function saveUserRoutes(store, all) {
    try {
        if (store) store.setItem(STORAGE_KEY, JSON.stringify(all || {}));
    } catch (_) {
        // Storage full or blocked: the routes still work for this session.
    }
}

export function routesFor(all, icao) {
    const code = upper(icao);
    const list = all && all[code];
    return Array.isArray(list) ? list : [];
}

export function addUserRoute(all, { icao, kind, name, color, points }) {
    const code = upper(icao);
    const routeKind = upper(kind);
    if (!/^[A-Z]{4}$/.test(code) || !ROUTE_KINDS.includes(routeKind)) return { all: all || {}, route: null };
    const cleaned = cleanPoints(points);
    if (cleaned.length < 2) return { all: all || {}, route: null };
    const next = { ...(all || {}) };
    const list = routesFor(next, code).slice();
    if (list.length >= MAX_ROUTES_PER_FIELD) return { all: next, route: null };
    const route = {
        id: `R${Date.now()}${Math.floor(Math.random() * 1e6)}`,
        kind: routeKind,
        name: String(name || '').trim().slice(0, 40) || `${routeKind} ${list.length + 1}`,
        color: cleanColor(color, routeKind),
        points: cleaned,
        visible: true,
        createdAt: Date.now(),
    };
    list.push(route);
    next[code] = list;
    return { all: next, route };
}

export function deleteUserRoute(all, icao, id) {
    const code = upper(icao);
    const next = { ...(all || {}) };
    const list = routesFor(next, code).filter((route) => String(route.id) !== String(id));
    if (!list.length) delete next[code];
    else next[code] = list;
    return next;
}

export function setUserRouteVisible(all, icao, id, visible) {
    const code = upper(icao);
    const next = { ...(all || {}) };
    const list = routesFor(next, code).map((route) => (
        String(route.id) === String(id) ? { ...route, visible: visible !== false } : route
    ));
    next[code] = list;
    return next;
}

/**
 * Which kind this airspace is for one flight: the end that touches it.
 * ARR when the flight arrives here, DEP when it departs here, OFT otherwise -
 * including when the plan is missing (an unplanned transit is an overflight).
 */
export function routeKindForFlight(icao, flightPlan) {
    const code = upper(icao);
    const fp = flightPlan || {};
    const dep = upper(fp.departing);
    const arr = upper(fp.arriving);
    if (arr && arr === code) return 'ARR';
    if (dep && dep === code) return 'DEP';
    return 'OFT';
}

function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 0) t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
}

/**
 * The live join instruction for one aircraft onto one route: the nearest leg,
 * the vertex after it (the one to fly to), and the heading/turn/distance to
 * get there from where the aircraft is right now.
 */
export function joinInstruction(route, x, y, heading) {
    const points = (route && Array.isArray(route.points)) ? route.points : [];
    if (points.length < 2 || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return null;
    let best = null;
    for (let i = 0; i < points.length - 1; i++) {
        const hit = distToSegment(Number(x), Number(y), points[i].x, points[i].y, points[i + 1].x, points[i + 1].y);
        if (!best || hit.dist < best.dist) best = { ...hit, leg: i };
    }
    if (!best) return null;
    // Join ahead: the vertex at the far end of the nearest leg, unless the
    // aircraft is already past the route's end (then hold the last point).
    const target = points[Math.min(best.leg + 1, points.length - 1)];
    const hdg = bearingDeg(Number(x), Number(y), target.x, target.y);
    const turn = turnDirection(Number(heading), hdg);
    return {
        leg: best.leg,
        target,
        heading: hdg === null ? null : Math.round(hdg),
        turn,
        dist: best.dist,
    };
}

/**
 * "Which route do I put this aircraft on": the nearest route of the kind this
 * airspace is for the flight, with its live join instruction. Null when there
 * is no route of that kind, or the aircraft has no usable position.
 */
export function suggestRouteFor(all, icao, record) {
    const code = upper(icao);
    if (!code || !record) return null;
    const pos = record.position || null;
    const x = num(pos && pos.x != null ? pos.x / 100 : NaN);
    const y = num(pos && pos.y != null ? pos.y / 100 : NaN);
    if (x === null || y === null) return null;
    const kind = routeKindForFlight(code, record.flightPlan);
    const candidates = routesFor(all, code).filter((route) => route.kind === kind);
    if (!candidates.length) return null;
    let best = null;
    for (const route of candidates) {
        const join = joinInstruction(route, x, y, record.heading);
        if (!join) continue;
        if (!best || join.dist < best.join.dist) best = { route, join };
    }
    if (!best) return null;
    return { kind, ...best };
}

export { STORAGE_KEY as USER_ROUTES_STORAGE_KEY };
