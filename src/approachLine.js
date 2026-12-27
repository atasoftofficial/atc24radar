// ATASOFT: THE approach line of a runway - one definition, shared by every
// feature that draws or follows it.
//
// WHY THIS FILE EXISTS
// Three things on screen are supposed to be the SAME line:
//   * the ILS approach cone + 15 NM extended centreline (main.js)
//   * the route builder's final segment into the runway (centre.js)
//   * the runway corridor the safety checks use (emergency.js)
// They used to each derive the runway's position and course themselves, and
// two of them preferred the heading implied by the runway NAME (25L -> 250)
// over the course the chart draws. A published runway whose chart course is
// 4-6 degrees off its name (IMLR, IPAP, ISAU, IZOL...) therefore had a cone
// and a final that did not sit on the chart's own approach line.
//
// So the line is defined once, here:
//   threshold     = RunwayThresholds.js (a real chart-derived position) or,
//                   for an airport whose chart carries no centreline, the
//                   airport reference point + 0.6 NM along the course
//   inbound       = the course an arrival flies to land (RunwayThresholds.hdg,
//                   the chart's own course; the runway name is only a
//                   fallback, and a multiple of 10 degrees is not a course)
//   outward       = inbound + 180 - the direction every drawn line extends,
//                   because arrivals come FROM out there
// Everything else (cone triangle, ticks, waypoints) is a point ON this line.
//
// The module deliberately imports nothing: the caller passes the data in, so
// tools/verify-approach-lines.mjs can load this exact file in Node with the
// data it parsed itself and check the geometry the app really uses.
//
// Usage:
//   import { createApproachLines, APPROACH_LINE_NM } from './approachLine.js?v=444292522';
//   const lines = createApproachLines({
//       thresholds: RunwayThresholds,     // src/data/RunwayThresholds.js
//       airports:   airportBounds,        // [{ code, cx, cy }] - GroundOffsets
//       live:       () => runtimeRunwayThresholds,   // optional live calibration
//       bounds:     MAP_BOUNDS,           // optional: keeps points on the map
//   });
//   const line = lines.getApproachLine('IPPH', '33');

export const NM_TO_UNITS = 3307.14286 / 100;   // world SVG units per NM (matches main.js/centre.js/emergency.js)

// How far the app draws the approach line (cone + centreline + NM ticks).
export const APPROACH_LINE_NM = 15;
// Route building: where the final and the approach waypoint sit on the line.
export const FINAL_WAYPOINT_NM = 3;
export const APPROACH_WAYPOINT_NM = 8;
// Threshold estimate for an airport whose chart has no centreline entry.
export const FALLBACK_THRESHOLD_NM = 0.6;

export function parseRunwayHeadingDeg(rwy) {
    const m = String(rwy).trim().match(/^(\d{1,2})\s*[LCR]?$/i);
    if (!m) return null;
    return (parseInt(m[1], 10) * 10) % 360;
}

const norm360 = h => ((h % 360) + 360) % 360;

export function createApproachLines({ thresholds, airports, live = null, bounds = null } = {}) {
    const airportList = airports ? Array.from(airports) : [];

    const liveThresholds = () => {
        if (!live) return null;
        try { return typeof live === 'function' ? live() : live; } catch (_) { return null; }
    };

    // The line of one runway, or null when nothing is known about it.
    function getApproachLine(icao, rwy) {
        const code = String(icao || '').toUpperCase();
        const name = String(rwy || '').toUpperCase();
        if (!code || !name) return null;
        const key = `${code}-${name}`;
        const liveT = liveThresholds();
        const cal = (liveT && liveT[key]) || (thresholds && thresholds[key]) || null;

        // A published course always wins over the runway's name. The name is
        // only used when the chart gave us nothing at all.
        const inbound = (cal && Number.isFinite(cal.hdg)) ? norm360(cal.hdg) : parseRunwayHeadingDeg(name);
        if (inbound === null) return null;
        const outward = norm360(inbound + 180);
        const rad = outward * Math.PI / 180;
        const dirX = Math.sin(rad), dirY = -Math.cos(rad);

        let tx, ty, verified = false;
        if (cal && Number.isFinite(cal.x) && Number.isFinite(cal.y)) {
            tx = cal.x; ty = cal.y; verified = true;
        } else {
            const a = airportList.find(p => p.code === code);
            if (!a) return null;
            tx = a.cx + dirX * FALLBACK_THRESHOLD_NM * NM_TO_UNITS;
            ty = a.cy + dirY * FALLBACK_THRESHOLD_NM * NM_TO_UNITS;
        }
        return {
            key, icao: code, rwy: name,
            tx, ty, dirX, dirY,
            inbound, outward,
            verified,                       // true = real threshold from the chart
            courseFrom: (cal && Number.isFinite(cal.hdg)) ? 'chart' : 'name',
        };
    }

    // A point ON the line, nm outbound from the threshold.
    function pointAt(line, nm) {
        return { x: line.tx + line.dirX * nm * NM_TO_UNITS, y: line.ty + line.dirY * nm * NM_TO_UNITS };
    }

    // How far out along the line we may go without leaving the map. A point
    // pushed back inside the map by clamping would NOT be on the line any
    // more, which is exactly how a "final" used to end up beside the runway -
    // so the leg is shortened along the line instead of being moved sideways.
    function reachNM(line, askedNM) {
        if (!bounds) return askedNM;
        const step = 0.05;
        let ok = 0;
        for (let d = 0; d <= askedNM + 1e-9; d += step) {
            const x = line.tx + line.dirX * d * NM_TO_UNITS, y = line.ty + line.dirY * d * NM_TO_UNITS;
            if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) break;
            ok = d;
        }
        return Math.min(askedNM, ok);
    }

    // The last leg of a route, as waypoints that are ON the line by
    // construction: { APPROACH? } -> { ABEAM? } -> FINAL -> RUNWAY. Always
    // includes FINAL and RUNWAY when the runway is known, so the drawn final
    // can never be a straight line from somewhere off to the side of the
    // runway; APPROACH is the published 8 NM gate and ABEAM is the join for an
    // arrival that is already inside it (see below).
    function finalLegs(line, distanceToThresholdNM, opts = {}) {
        if (!line) return [];
        const approachWant = opts.approachNM ?? APPROACH_WAYPOINT_NM;
        const finalWant = opts.finalNM ?? FINAL_WAYPOINT_NM;
        const dist = Number.isFinite(distanceToThresholdNM) ? distanceToThresholdNM : Infinity;
        // ATASOFT: where the ARRIVAL is on this line, NM outbound from the
        // threshold (negative = it is already on the far side of the runway),
        // when the caller knows its position. See the gate rule below: the
        // approach waypoint is only a leg of its own for an aircraft that is
        // genuinely still OUTSIDE it on the approach side.
        const approachNM = Math.min(approachWant, reachNM(line, approachWant));
        const finalNM = Math.min(finalWant, reachNM(line, finalWant));
        // Where the arrival is on the line (null when the caller does not know
        // it) and whether it is genuinely outside the gate on the approach side
        // - both used below to pick the join. The "outside" test uses the
        // INTENDED gate distance (approachWant), not the map-edge-shortened
        // one: when this runway's line runs off the drawn map the gate is
        // placed closer in, and comparing against that shortened distance
        // would pull every arrival behind it onto that one point - exactly the
        // "everyone enters here" the per-flight entry points exist to avoid.
        // Everything inside its own entry keeps joining abreast of itself.
        const alongNM = Number.isFinite(opts.alongNM) ? opts.alongNM : null;
        const outsideGate = alongNM === null || alongNM >= approachWant;

        const legs = [];
        // The final waypoint is on the line and (unless the aircraft is almost
        // on top of the threshold) safely ahead of it.
        const useFinalNM = Math.max(0.4, Math.min(finalNM, dist > 0 ? dist - 0.4 : finalNM));
        // ATASOFT: an aircraft that is INSIDE the published gate (or on the far
        // side of the threshold) joins the line abreast of itself - the point
        // on the centreline level with the aircraft's own along-track position.
        // That is the leg a controller actually vectors ("turn left, intercept"),
        // a base-to-final turn, and it beats running all the way in to the 3 NM
        // final point from out on the wing, which used to end in a near-180
        // degree turn at FINAL for an arrival that was well abeam. Requires the
        // aircraft to be genuinely outside the final waypoint and on the
        // approach side (a projection made from the far side of the threshold
        // would sit behind the runway).
        if (!outsideGate && alongNM !== null && alongNM >= useFinalNM + 1) {
            const p = pointAt(line, alongNM);
            legs.push({ id: 'ABEAM', kind: 'FINAL', x: p.x, y: p.y, onApproachLine: true });
        }
        if (useFinalNM >= 0.4) {
            const p = pointAt(line, useFinalNM);
            legs.push({ id: 'FINAL', kind: 'FINAL', x: p.x, y: p.y, onApproachLine: true });
        }
        // ...and the approach waypoint only when it is genuinely the leg
        // BEFORE the final one: further out than the final waypoint, still
        // ahead of the aircraft (an aircraft already inside it would be told
        // to fly backwards to reach it) AND the aircraft is really outside it
        // on the approach side. That last test needs the aircraft's own
        // position (opts.alongNM): without it a straight-line distance to the
        // threshold passes for an aircraft arriving from the FAR side of the
        // runway too, and the route then sends it to a gate sitting behind
        // and/or sideways of it - a ~180 degree turn at the gate, often over
        // a neighbouring airport (the reported "why does it route me in via
        // that field first" zigzag). When the aircraft is inside the gate or
        // on the wrong side, the join is ABEAM/FINAL -> RUNWAY: one turn onto
        // the centreline instead of an out-and-back excursion.
        if (approachNM > useFinalNM + 1 && approachNM > 0 && dist > approachNM + 1 && outsideGate) {
            const p = pointAt(line, approachNM);
            legs.unshift({ id: 'APPROACH', kind: 'APPROACH', x: p.x, y: p.y, onApproachLine: true });
        }
        legs.push({ id: 'RUNWAY', kind: 'RUNWAY', x: line.tx, y: line.ty, runway: line.rwy, verified: line.verified, onApproachLine: true });
        return legs;
    }

    // Is this point on the line (within toleranceNM)? Used by the verifier and
    // by anything that wants to say "you are established on the approach".
    function offsetFromLine(line, x, y) {
        const dx = x - line.tx, dy = y - line.ty;
        return {
            alongNM: (dx * line.dirX + dy * line.dirY) / NM_TO_UNITS,
            perpNM: (dx * -line.dirY + dy * line.dirX) / NM_TO_UNITS,
        };
    }

    return { getApproachLine, pointAt, reachNM, finalLegs, offsetFromLine };
}
