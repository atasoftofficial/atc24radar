// =====================================================================
// ATASOFT ATC24 Radar - traffic advisor / route planner
// ---------------------------------------------------------------------
// Pure geometry and decision rules for the Centre's traffic separation:
//
//   * conflictBetween()  - closest point of approach of two aircraft from
//                          their CURRENT positions, headings, speeds and
//                          altitudes (no stored route, no history);
//   * findNearestConflict() - the most urgent conflict for one aircraft in
//                          the airspace, using live data only;
//   * planAvoidance()    - which instruction to give, and to whom. It first
//                          tries a heading change pair (the requested default
//                          when there is time), then an altitude change pair
//                          when a turn has no room or would create another
//                          conflict. If nothing is clean it says IMMEDIATE and
//                          picks the least-bad option - never silent;
//   * planPath()         - the shortest path from where the aircraft is NOW to
//                          its approach join that does not fly through the
//                          traffic. Candidates are direct and a small set of
//                          one/two-bend doglegs, scored by length plus a large
//                          penalty for each predicted loss of separation.
//
// Coordinates: aircraft.position.x/y are the feed's world units * 100; every
// function here converts to NM once. 1 NM = 33.0714286 world units, the same
// scale main.js / emergency.js / centre.js already use.
//
// No DOM, no globals, no timers: tools/verify-traffic-ai.mjs drives every rule
// in Node.
// =====================================================================

export const NM_TO_UNITS = 33.0714286;
export const MIN_SEP_NM = 3.0;
export const MIN_SEP_FT = 1000;
export const DEFAULT_HORIZON_SEC = 120;
const PATH_SAMPLE_NM = 2;
const PATH_CONFLICT_PENALTY = 60;

function number(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function positionOf(ac) {
    const p = ac && ac.position;
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) return null;
    return { x: Number(p.x) / 100, y: Number(p.y) / 100 };
}

// Ground/taxi traffic cannot conflict with an airborne Centre route. Runway
// occupancy is handled separately, from emergency.js's corridor report.
function isGround(ac) {
    return !!(ac && (ac.isOnGround === true || ac.isTaxiing === true));
}

/** Heading (deg, 0 = north, clockwise) as a velocity in knots (NM/hour). */
export function velocityOf(ac) {
    const heading = number(ac && ac.heading, 0) * Math.PI / 180;
    const speed = Math.max(0, number(ac && (ac.groundSpeed != null ? ac.groundSpeed : ac.speed), 0));
    return {
        vx: Math.sin(heading) * speed,
        vy: -Math.cos(heading) * speed,
        speed,
        heading: number(ac && ac.heading, 0),
    };
}

export function headingTo(from, to) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    let bearing = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (bearing < 0) bearing += 360;
    return bearing;
}

/** 12 o'clock = straight ahead, 3 = right, 9 = left. */
export function clockPosition(own, other) {
    const a = positionOf(own);
    const b = positionOf(other);
    if (!a || !b) return null;
    const bearing = headingTo(a, b);
    const heading = number(own && own.heading, 0);
    const relative = (((bearing - heading) % 360) + 360) % 360;
    const sector = Math.round(relative / 30) % 12;
    return sector === 0 ? 12 : sector;
}

function predictedPosition(ac, seconds) {
    const pos = positionOf(ac);
    if (!pos) return null;
    const vel = velocityOf(ac);
    return {
        x: pos.x + vel.vx * (seconds / 3600) * NM_TO_UNITS,
        y: pos.y + vel.vy * (seconds / 3600) * NM_TO_UNITS,
    };
}

/**
 * Closest point of approach between two aircraft, from live vectors only.
 * `timeSec` is clamped to [0, horizonSec]; `distanceNM` is the separation at
 * that moment. A conflict is a predicted horizontal separation below 3 NM
 * while the altitude difference is below 1000 ft.
 */
export function conflictBetween(a, b, horizonSec = DEFAULT_HORIZON_SEC, options = {}) {
    const pa = positionOf(a);
    const pb = positionOf(b);
    if (!pa || !pb) return null;

    const va = velocityOf(a);
    const vb = velocityOf(b);
    const dx = (pb.x - pa.x) / NM_TO_UNITS;
    const dy = (pb.y - pa.y) / NM_TO_UNITS;
    const dvx = vb.vx - va.vx;
    const dvy = vb.vy - va.vy;
    const horizon = Math.max(0, number(horizonSec, DEFAULT_HORIZON_SEC));

    const relSpeedSq = dvx * dvx + dvy * dvy;
    let tSec = relSpeedSq > 1e-9 ? (-(dx * dvx + dy * dvy) / relSpeedSq) * 3600 : 0;
    tSec = Math.min(Math.max(0, tSec), horizon);

    const cx = dx + dvx * (tSec / 3600);
    const cy = dy + dvy * (tSec / 3600);
    const distanceNM = Math.hypot(cx, cy);
    const altA = number(a && a.altitude, 0);
    const altB = number(b && b.altitude, 0);
    const altDiffFt = Math.abs(altA - altB);
    const minNm = Number.isFinite(options.minSepNM) ? options.minSepNM : MIN_SEP_NM;
    const minFt = Number.isFinite(options.minSepFt) ? options.minSepFt : MIN_SEP_FT;

    return {
        distanceNM,
        timeSec: Math.round(tSec),
        altDiffFt,
        conflict: distanceNM < minNm && altDiffFt < minFt,
        currentDistanceNM: Math.hypot(dx, dy),
        clock: clockPosition(a, b),
    };
}

/** The most urgent conflict for one aircraft (earliest CPA, then closest). */
export function findNearestConflict(ownId, aircraftData, options = {}) {
    const data = aircraftData && typeof aircraftData === 'object' ? aircraftData : {};
    const own = data[ownId];
    if (!own || !positionOf(own)) return null;
    const horizonSec = Number.isFinite(options.horizonSec) ? options.horizonSec : DEFAULT_HORIZON_SEC;
    const maxNM = Number.isFinite(options.maxNM) ? options.maxNM : 30;
    const inArea = typeof options.inArea === 'function' ? options.inArea : () => true;
    const ownPos = positionOf(own);
    if (!ownPos || !inArea(ownPos.x, ownPos.y)) return null;

    const conflicts = [];
    for (const [otherId, other] of Object.entries(data)) {
        if (!otherId || otherId === ownId || !other || isGround(other) || !positionOf(other)) continue;
        const otherPos = positionOf(other);
        // A conflict instruction is only valid when BOTH aircraft are inside
        // the controller's selected airspace. One aircraft outside cannot
        // borrow the other's airspace to raise an alert.
        if (!inArea(otherPos.x, otherPos.y)) continue;
        const currentDistanceNM = Math.hypot(otherPos.x - ownPos.x, otherPos.y - ownPos.y) / NM_TO_UNITS;
        if (currentDistanceNM > maxNM) continue;
        const cpa = conflictBetween(own, other, horizonSec, options);
        if (!cpa || !cpa.conflict) continue;
        conflicts.push({ ownId, otherId, own, other, ...cpa, currentDistanceNM });
    }
    conflicts.sort((a, b) => (a.timeSec - b.timeSec) || (a.distanceNM - b.distanceNM));
    return conflicts[0] || null;
}

function withAltitude(ac, alt) {
    return { ...ac, altitude: alt };
}

function withHeading(ac, heading) {
    return { ...ac, heading };
}

function clampHeading(value) {
    return ((Math.round(value) % 360) + 360) % 360;
}

function formatHeading(value) {
    return String(clampHeading(value)).padStart(3, '0');
}

function altitudeBand(alt) {
    return Math.min(45000, Math.max(1000, Math.round(Math.abs(alt) / 100) * 100));
}

/**
 * Is a level clear for this aircraft? The climb/descent is sampled too, so a
 * level that is free at the top but passes through another aircraft on the way
 * there is rejected.
 */
function levelTransitionClear(own, targetAlt, aircraftData, horizonSec, ownId) {
    const data = aircraftData && typeof aircraftData === 'object' ? aircraftData : {};
    const startAlt = number(own.altitude, 0);
    const delta = targetAlt - startAlt;
    // A transport-category 1,800 ft/min is used only to work out WHEN each
    // intermediate level is reached; the level itself is the real constraint.
    const transitionSec = Math.max(15, (Math.abs(delta) / 1800) * 60);
    // Sample the transition finely (2 s) rather than at eight points: a level
    // change can be clear at the top yet pass within 1,000 ft of traffic in the
    // middle of the climb, which is exactly the case ATC needs warned about.
    const step = 2;
    const probes = [];
    for (let t = 0; t < transitionSec; t += step) {
        probes.push({ t, alt: startAlt + delta * (t / transitionSec) });
    }
    probes.push({ t: transitionSec, alt: targetAlt });
    // ...and hold the target level for a further minute, so a level that is
    // free during the climb but not once established is rejected.
    for (let t = transitionSec; t <= transitionSec + 60; t += step) {
        probes.push({ t, alt: targetAlt });
    }

    for (const probe of probes) {
        if (probe.t > Math.max(horizonSec, transitionSec + 60)) break;
        // At t = 0 the pair is already inside the conflict by definition - that
        // is why this instruction exists. Judge the level from the first step
        // after the climb/descent starts, otherwise a nearby pair can never be
        // given a vertical split (it fell through to IMMEDIATE instead).
        if (probe.t === 0) continue;
        const ownPos = predictedPosition(own, probe.t);
        if (!ownPos) continue;
        for (const [id, other] of Object.entries(data)) {
            if (!id || id === ownId || !other || isGround(other) || !positionOf(other)) continue;
            const otherPos = predictedPosition(other, probe.t);
            if (!otherPos) continue;
            const sepNM = Math.hypot(otherPos.x - ownPos.x, otherPos.y - ownPos.y) / NM_TO_UNITS;
            const altDiff = Math.abs(number(other.altitude, 0) - probe.alt);
            if (sepNM < MIN_SEP_NM && altDiff < MIN_SEP_FT) return false;
        }
    }
    return true;
}

function pairClear(ownNew, otherNew, aircraftData, horizonSec, ownId, otherId) {
    const data = aircraftData && typeof aircraftData === 'object' ? aircraftData : {};
    for (const [id, third] of Object.entries(data)) {
        if (!third || isGround(third) || !positionOf(third)) continue;
        if (id === ownId || id === otherId) continue;
        if (conflictBetween(ownNew, third, horizonSec).conflict) return false;
        if (otherNew && conflictBetween(otherNew, third, horizonSec).conflict) return false;
    }
    return true;
}

function tryHeadingPair(own, other, aircraftData, horizonSec, ownId, otherId) {
    const angles = [20, -20, 30, -30, 45, -45, 60, -60];
    const ownBase = number(own.heading, 0);
    const otherBase = number(other.heading, 0);
    let best = null;

    for (const ownAngle of angles) {
        for (const otherAngle of angles) {
            // Opposite turns open the gap faster and are what a controller
            // would coordinate; same-direction turns are allowed as a fallback.
            const ownNew = withHeading(own, clampHeading(ownBase + ownAngle));
            const otherNew = withHeading(other, clampHeading(otherBase + otherAngle));
            if (conflictBetween(ownNew, otherNew, horizonSec).conflict) continue;
            if (!pairClear(ownNew, otherNew, aircraftData, horizonSec, ownId, otherId)) continue;
            const cost = Math.abs(ownAngle) + Math.abs(otherAngle) * 0.8;
            if (!best || cost < best.cost) {
                best = { cost, ownNew, otherNew, ownAngle, otherAngle };
            }
        }
        // A single turn by the selected aircraft is enough when it is clear;
        // it is cheaper than coordinating two headings.
        const ownOnly = withHeading(own, clampHeading(ownBase + ownAngle));
        if (pairClear(ownOnly, null, aircraftData, horizonSec, ownId, null)
            && !conflictBetween(ownOnly, other, horizonSec).conflict) {
            const cost = Math.abs(ownAngle) - 1;
            if (!best || cost < best.cost) {
                best = { cost, ownNew: ownOnly, otherNew: null, ownAngle, otherAngle: 0 };
            }
        }
    }
    return best;
}

function tryVerticalPair(own, other, aircraftData, horizonSec, ownId, otherId) {
    const ownAlt = number(own.altitude, 0);
    const otherAlt = number(other.altitude, 0);
    const ownCandidates = [];
    for (let delta = 1000; delta <= 4000; delta += 1000) {
        ownCandidates.push(delta, -delta);
    }
    ownCandidates.sort((a, b) => Math.abs(a) - Math.abs(b));

    for (const ownDelta of ownCandidates) {
        const target = altitudeBand(ownAlt + ownDelta);
        if (target === altitudeBand(ownAlt)) continue;
        if (!levelTransitionClear(own, target, aircraftData, horizonSec, ownId)) continue;
        // The other aircraft keeps its level when that is already clear.
        if (!conflictBetween(withAltitude(own, target), other, horizonSec).conflict) {
            return {
                ownTarget: target,
                otherTarget: null,
                ownDelta,
                otherDelta: 0,
                kind: target > ownAlt ? 'CLIMB' : 'DESCEND',
            };
        }
    }

    // No single-level fix: try an opposite vertical pair (the requested
    // "xxx climb 5000 ft / yyy descend 3000 ft" case).
    for (const ownDelta of ownCandidates) {
        const ownTarget = altitudeBand(ownAlt + ownDelta);
        if (ownTarget === altitudeBand(ownAlt)) continue;
        if (!levelTransitionClear(own, ownTarget, aircraftData, horizonSec, ownId)) continue;
        for (const otherDelta of ownCandidates) {
            if (Math.sign(otherDelta) === Math.sign(ownDelta)) continue;
            const otherTarget = altitudeBand(otherAlt + otherDelta);
            if (otherTarget === altitudeBand(otherAlt)) continue;
            if (!levelTransitionClear(other, otherTarget, aircraftData, horizonSec, otherId)) continue;
            const ownNew = withAltitude(own, ownTarget);
            const otherNew = withAltitude(other, otherTarget);
            if (!pairClear(ownNew, otherNew, aircraftData, horizonSec, ownId, otherId)) continue;
            if (conflictBetween(ownNew, otherNew, horizonSec).conflict) continue;
            return {
                ownTarget,
                otherTarget,
                ownDelta,
                otherDelta,
                kind: ownTarget > ownAlt ? 'CLIMB' : 'DESCEND',
                otherKind: otherTarget > otherAlt ? 'CLIMB' : 'DESCEND',
            };
        }
    }
    return null;
}

// The feed key is the in-game handle ("Oantas-7860"); the strip and the
// controller's flight plan use the FILED callsign ("QFA7860"). The advisor's
// geometry still keys everything by the feed id - only what is read out is
// translated, so commands can still be applied to the right aircraft.
function filedCallsign(ac, fallback) {
    const plan = ac && ac.flightPlan;
    const filed = plan && typeof plan.callsign === 'string' ? plan.callsign.trim() : '';
    return filed || String(fallback || '');
}

function trafficLabel(conflict, ownName, otherName) {
    const distance = Number.isFinite(conflict.currentDistanceNM) ? conflict.currentDistanceNM : conflict.distanceNM;
    return `${ownName} traffic ${conflict.clock || 12} o'clock ${otherName}, ${distance.toFixed(1)} NM`;
}

/**
 * Decides what to tell whom. Returns null when there is no conflict, otherwise:
 *   { kind: 'HDG'|'ALT'|'IMMEDIATE', commands, text, conflict, reason }
 * commands are { id, label, kind, value } and are safe to put in a strip; `id`
 * stays the feed key for the command, while `label` is the filed callsign.
 */
export function planAvoidance(ownId, aircraftData, options = {}) {
    const conflict = findNearestConflict(ownId, aircraftData, options);
    if (!conflict) return null;

    const horizonSec = Number.isFinite(options.horizonSec) ? options.horizonSec : DEFAULT_HORIZON_SEC;
    const own = conflict.own;
    const other = conflict.other;
    const urgent = conflict.timeSec < 45;
    const ownName = filedCallsign(own, conflict.ownId);
    const otherName = filedCallsign(other, conflict.otherId);

    const heading = tryHeadingPair(own, other, aircraftData, horizonSec, ownId, conflict.otherId);
    const vertical = tryVerticalPair(own, other, aircraftData, horizonSec, ownId, conflict.otherId);
    const chosen = urgent ? (vertical || heading) : (heading || vertical);
    const label = trafficLabel(conflict, ownName, otherName);

    if (chosen && chosen.ownTarget != null) {
        const commands = [{ id: conflict.ownId, label: ownName, kind: chosen.kind, value: chosen.ownTarget }];
        let text = `${label} - ${ownName} ${chosen.kind.toLowerCase()} ${chosen.ownTarget}ft`;
        if (chosen.otherTarget != null) {
            commands.push({ id: conflict.otherId, label: otherName, kind: chosen.otherKind, value: chosen.otherTarget });
            text += `, ${otherName} ${chosen.otherKind.toLowerCase()} ${chosen.otherTarget}ft`;
        } else {
            text += `, ${otherName} maintain ${Math.round(number(other.altitude, 0))}ft`;
        }
        return {
            kind: 'ALT',
            commands,
            text: `${text}.`,
            conflict,
            ownCallsign: ownName,
            otherCallsign: otherName,
            reason: 'altitude change clears the conflict without a turn',
        };
    }

    if (chosen && chosen.ownNew) {
        const ownHeading = clampHeading(chosen.ownNew.heading);
        const commands = [{ id: conflict.ownId, label: ownName, kind: 'HDG', value: ownHeading }];
        let text = `${label} - give HDG ${formatHeading(ownHeading)} to ${ownName}`;
        if (chosen.otherNew) {
            const otherHeading = clampHeading(chosen.otherNew.heading);
            commands.push({ id: conflict.otherId, label: otherName, kind: 'HDG', value: otherHeading });
            text += ` and give HDG ${formatHeading(otherHeading)} to ${otherName}`;
        } else {
            text += `, ${otherName} maintain ${formatHeading(other.heading)}`;
        }
        return {
            kind: 'HDG',
            commands,
            text: `${text}.`,
            conflict,
            ownCallsign: ownName,
            otherCallsign: otherName,
            reason: 'heading change keeps both aircraft clear',
        };
    }

    // Nothing is clean. Say so and give the least-bad turn so the controller
    // still has an instruction rather than a warning with no action.
    const ownBase = number(own.heading, 0);
    let best = null;
    for (const angle of [20, -20, 30, -30, 45, -45, 60, -60, 90, -90]) {
        const probe = withHeading(own, clampHeading(ownBase + angle));
        let minSep = Infinity;
        for (const [id, third] of Object.entries(aircraftData || {})) {
            if (!third || isGround(third) || !positionOf(third) || (own.id && id === own.id)) continue;
            const cpa = conflictBetween(probe, third, horizonSec);
            if (cpa) minSep = Math.min(minSep, cpa.distanceNM);
        }
        if (!best || minSep > best.minSep) best = { angle, minSep };
    }
    const angle = best ? best.angle : 30;
    const ownHeading = clampHeading(ownBase + angle);
    return {
        kind: 'IMMEDIATE',
        commands: [{ id: conflict.ownId, label: ownName, kind: 'HDG', value: ownHeading }],
        text: `${label} - IMMEDIATE, give HDG ${formatHeading(ownHeading)} to ${ownName}. No conflict-free option; monitor ${otherName}.`,
        conflict,
        ownCallsign: ownName,
        otherCallsign: otherName,
        reason: 'no conflict-free heading or level was found',
    };
}

function distWorld(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}

function pathCandidates(start, end, offsetsNM) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const list = [{ points: [], offsetNM: 0, label: 'direct' }];
    if (!(length > 0)) return list;

    const fractions = [0.5, 1 / 3, 2 / 3, 0.25, 0.75];
    for (const offset of offsetsNM) {
        const offsetUnits = number(offset) * NM_TO_UNITS;
        if (!offsetUnits) continue;
        for (const fraction of fractions) {
            const single = [{
                x: start.x + dx * fraction + nx * offsetUnits,
                y: start.y + dy * fraction + ny * offsetUnits,
            }];
            list.push({ points: single, offsetNM: offset, label: `bend ${offset}NM` });
        }
        // A two-bend parallel offset keeps the aircraft clear for a longer
        // stretch than a single midpoint dogleg.
        const two = [1 / 3, 2 / 3].map(fraction => ({
            x: start.x + dx * fraction + nx * offsetUnits,
            y: start.y + dy * fraction + ny * offsetUnits,
        }));
        list.push({ points: two, offsetNM: offset, label: `parallel ${offset}NM` });
    }
    return list;
}

function evaluatePath(candidate, start, end, aircraftData, ownId, speedKt, horizonSec) {
    const data = aircraftData && typeof aircraftData === 'object' ? aircraftData : {};
    const own = data[ownId];
    const ownAlt = number(own && own.altitude, 0);
    const speed = Math.max(80, number(speedKt, 250));
    const legs = [...candidate.points, end];
    let prev = start;
    let totalNM = 0;
    let conflictSamples = 0;
    let minSepNM = Infinity;
    let firstConflictSec = null;

    for (const next of legs) {
        const legNM = distWorld(prev, next) / NM_TO_UNITS;
        if (legNM <= 0) { prev = next; continue; }
        const samples = Math.max(1, Math.ceil(legNM / PATH_SAMPLE_NM));
        for (let i = 1; i <= samples; i++) {
            const along = totalNM + legNM * (i / samples);
            const timeSec = (along / speed) * 3600;
            if (timeSec > horizonSec) break;
            const px = prev.x + (next.x - prev.x) * (i / samples);
            const py = prev.y + (next.y - prev.y) * (i / samples);
            const probe = { position: { x: px * 100, y: py * 100 }, altitude: ownAlt, heading: 0, speed: 0 };
            for (const [id, other] of Object.entries(data)) {
                if (!id || (ownId && id === ownId) || !other || isGround(other) || !positionOf(other)) continue;
                const predicted = predictedPosition(other, timeSec);
                if (!predicted) continue;
                const sepNM = Math.hypot(predicted.x - px, predicted.y - py) / NM_TO_UNITS;
                const altDiff = Math.abs(number(other.altitude, 0) - ownAlt);
                // The horizontal distance at this instant is what matters; the
                // probe's zero speed makes conflictBetween unsuitable here.
                if (sepNM < MIN_SEP_NM && altDiff < MIN_SEP_FT) {
                    conflictSamples++;
                    if (firstConflictSec == null) firstConflictSec = Math.round(timeSec);
                }
                minSepNM = Math.min(minSepNM, sepNM);
            }
        }
        totalNM += legNM;
        prev = next;
        if (timeSecExceeds(totalNM, speed, horizonSec)) break;
    }

    const cost = totalNM + conflictSamples * PATH_CONFLICT_PENALTY + candidate.points.length * 0.25;
    return {
        ...candidate,
        lengthNM: totalNM,
        conflictSamples,
        minSepNM: Number.isFinite(minSepNM) ? minSepNM : null,
        firstConflictSec,
        cost,
    };
}

function timeSecExceeds(lengthNM, speedKt, horizonSec) {
    return (lengthNM / Math.max(1, speedKt)) * 3600 > horizonSec;
}

/**
 * Shortest path from start to end that keeps the aircraft clear of the live
 * traffic. Returns interior points only (start/end excluded), plus the score.
 *
 * This is intentionally a small, deterministic candidate search, not a global
 * grid: a handful of doglegs covers the "do not fly through that pair" case,
 * costs microseconds, and can never wander far from the direct track.
 */
export function planPath({ start, end, aircraftData, ownId, speedKt, horizonSec = 600, offsetsNM = [3, 6, 9, 12] } = {}) {
    if (!start || !end || !Number.isFinite(Number(start.x)) || !Number.isFinite(Number(start.y))
        || !Number.isFinite(Number(end.x)) || !Number.isFinite(Number(end.y))) {
        return { points: [], lengthNM: 0, conflictSamples: 0, offsetNM: 0, candidates: [] };
    }
    const candidates = pathCandidates(start, end, offsetsNM)
        .map(candidate => evaluatePath(candidate, start, end, aircraftData, ownId, speedKt, horizonSec));

    const clean = candidates.filter(candidate => candidate.conflictSamples === 0)
        .sort((a, b) => a.lengthNM - b.lengthNM);
    const best = clean[0] || candidates.slice().sort((a, b) =>
        (a.conflictSamples - b.conflictSamples) || (a.lengthNM - b.lengthNM))[0];

    return {
        points: best ? best.points : [],
        lengthNM: best ? best.lengthNM : 0,
        conflictSamples: best ? best.conflictSamples : 0,
        minSepNM: best ? best.minSepNM : null,
        firstConflictSec: best ? best.firstConflictSec : null,
        offsetNM: best ? best.offsetNM : 0,
        candidates: candidates.map(candidate => ({
            label: candidate.label,
            offsetNM: candidate.offsetNM,
            lengthNM: Number(candidate.lengthNM.toFixed(2)),
            conflictSamples: candidate.conflictSamples,
            minSepNM: candidate.minSepNM == null ? null : Number(candidate.minSepNM.toFixed(2)),
        })),
    };
}

/**
 * The full instruction list for a conflict as short lines, for the panel and
 * the notification card: ["HDG 030 to AAL123", "HDG 210 to DAL456"].
 */
export function commandLines(advice) {
    if (!advice || !Array.isArray(advice.commands)) return [];
    return advice.commands.map(command => {
        const name = command.label || command.id;
        if (command.kind === 'HDG') return `HDG ${formatHeading(command.value)} to ${name}`;
        return `${command.kind} ${command.value}ft to ${name}`;
    });
}
