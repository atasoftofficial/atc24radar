// ATASOFT: the filed route, drawn ahead of the aircraft that filed it.
//
// WHAT THIS IS
// ------------
// A controller looking at a callsign with a filed plan wants to see where it
// is going - not the raw route string, but the waypoints still AHEAD of the
// aircraft, drawn on the scope as a thin line from the symbol through the next
// fixes to the arrival field, with the next waypoint named. That is this
// module: one update() per data poll, returning what to draw and the next
// waypoint per aircraft.
//
// WHAT IT IS NOT
// --------------
// - Not a clearance and not guidance: it draws the pilot's own filed fixes in
//   filed order, nothing invented. The required heading still comes from the
//   planner / Centre route, never from here.
// - Not a second progression tracker: the cursor per aircraft walks forward
//   with advanceCursor() (src/flightPlanCore.js) - the same legBehind rule the
//   planner and the follow page use - so a waypoint already behind the
//   aircraft is never drawn ahead of it again (the reported "it marked a
//   waypoint flown before it was reached" fault, in reverse).
//
// CACHING: legs are rebuilt only when the aircraft's route text changes; the
// cursor otherwise just keeps walking. A feed with a hundred filed aircraft
// is a hundred small string splits per poll without this, and one Map lookup
// with it.
//
// TESTED BY: tools/verify-route-preview.mjs (pure logic, no DOM).

import {
    filedRouteFixes,
    buildLegs,
    advanceCursor,
    aircraftToWorld,
    distanceNm,
    WAYPOINT_RADIUS_NM,
} from './flightPlanCore.js?v=444292522';

const NM_TO_UNITS = 3307.14286 / 100;

function recordWorld(record) {
    return aircraftToWorld(record || null);
}

function isOnGround(record) {
    return !!record && (record.isOnGround === true || record.isTaxiing === true);
}

export function createRoutePreview(options = {}) {
    const radiusNm = Number.isFinite(options.radiusNm) ? options.radiusNm : WAYPOINT_RADIUS_NM;
    // id -> { route, legs, cursor }
    const states = new Map();

    function legsFor(record, deps) {
        const fp = (record && record.flightPlan) || null;
        if (!fp || typeof fp.route !== 'string' || !fp.route.trim()) return null;
        const fixIndex = (deps && deps.fixIndex) || null;
        const fixes = filedRouteFixes(fp.route, fixIndex, fp.departing, fp.arriving);
        if (!fixes.length) return null;
        // Runway legs are left out on purpose: without the filed runways they
        // would be coordinate-less stubs that pin the cursor at index 0, and
        // the arrival field is appended for drawing by the caller anyway.
        const legs = buildLegs(
            { fixes, airportInfo: (deps && deps.airportInfo) || {} },
            { fixIndex },
        ).filter((leg) => leg && leg.world);
        return legs.length ? legs : null;
    }

    // The fixed origin every leg is measured from. advanceCursor() walks the
    // legs in order starting at index 1, so the array must open with a
    // departure-like leg: the departure field when the plan names one this
    // build knows, otherwise the aircraft's first-seen position (a circuit or
    // a foreign departure still needs something fixed to fly away from).
    function originLegFor(record, world, deps) {
        const fp = (record && record.flightPlan) || null;
        const dep = fp && fp.departing ? String(fp.departing).toUpperCase() : '';
        const airportPoints = (deps && deps.airportPoints) || {};
        const known = (dep && airportPoints[dep]) || null;
        if (known) return { id: dep, kind: 'departure', label: dep, world: { x: known.x, y: known.y }, heading: null };
        return { id: 'POSITION', kind: 'departure', label: 'POSITION', world: { x: world.x, y: world.y }, heading: null };
    }

    function stateFor(id, record, world, deps) {
        const fp = record.flightPlan || null;
        const route = fp && typeof fp.route === 'string' ? fp.route : '';
        let state = states.get(id);
        if (!state || state.route !== route) {
            const legs = legsFor(record, deps);
            if (!legs) {
                states.delete(id);
                return null;
            }
            state = { route, legs, origin: originLegFor(record, world, deps), cursor: 0 };
            states.set(id, state);
        }
        return state;
    }

    function fullLegs(state) {
        return state.origin ? [state.origin, ...state.legs] : state.legs;
    }

    function remainingFor(state, world, record) {
        const full = fullLegs(state);
        const cursor = advanceCursor(state.cursor, full, world, radiusNm, record);
        state.cursor = cursor;
        return full.slice(cursor).filter((leg) => leg && leg.world && leg.kind !== 'departure');
    }

    function prune(present) {
        for (const id of [...states.keys()]) {
            if (!present.has(id)) states.delete(id);
        }
    }

    return {
        /**
         * One poll. Returns a Map: id -> { points, nextFix, nextNm } where
         * points[0] is the aircraft and the rest are the remaining fix worlds
         * in filed order, nextFix the first of them and nextNm its distance.
         * Aircraft on the ground, without a plan, or with no known fixes in
         * it are absent - there is nothing ahead to draw for them.
         */
        update(data, deps = {}) {
            const out = new Map();
            const feed = (data && typeof data === 'object') ? data : {};
            const present = new Set(Object.keys(feed));
            prune(present);
            const airportPoints = (deps && deps.airportPoints) || {};

            for (const id of present) {
                const record = feed[id];
                if (!record || isOnGround(record)) {
                    states.delete(id);
                    continue;
                }
                const world = recordWorld(record);
                if (!world) {
                    states.delete(id);
                    continue;
                }
                const fp = record.flightPlan || null;
                const state = stateFor(id, record, world, deps);
                if (!state) continue;
                const remaining = remainingFor(state, world, record);
                if (!remaining.length) continue;
                const points = [{ x: world.x, y: world.y }];
                for (const leg of remaining) points.push({ x: leg.world.x, y: leg.world.y });
                const arr = fp && fp.arriving ? String(fp.arriving).toUpperCase() : '';
                const dest = (arr && airportPoints[arr]) || null;
                if (dest) points.push({ x: dest.x, y: dest.y });
                const next = remaining[0];
                out.set(id, {
                    points,
                    nextFix: next.label || next.id,
                    nextNm: distanceNm(world, next.world),
                });
            }
            return out;
        },

        /** The next waypoint for one aircraft, or null (panel use). */
        nextFor(id, data, deps = {}) {
            const feed = (data && typeof data === 'object') ? data : {};
            const record = feed[id];
            if (!record || isOnGround(record)) return null;
            const world = recordWorld(record);
            if (!world) return null;
            const state = stateFor(id, record, world, deps);
            if (!state) return null;
            const remaining = remainingFor(state, world, record);
            if (!remaining.length) return null;
            const next = remaining[0];
            return { nextFix: next.label || next.id, nextNm: distanceNm(world, next.world) };
        },

        /** Forget every cursor (station change). Diagnostics/tests only. */
        reset() {
            states.clear();
        },

        /** id -> cursor index. Diagnostics/tests only. */
        snapshot() {
            const out = new Map();
            for (const [id, state] of states) out.set(id, state.cursor);
            return out;
        },
    };
}

export { NM_TO_UNITS };
