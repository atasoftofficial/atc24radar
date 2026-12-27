// =====================================================================
// ATASOFT ATC24 Radar - the traffic engine (v3)
// ---------------------------------------------------------------------
// The pairwise TCAS-style check, lifted out of src/emergency.js so that it can
// be driven with plain data in Node (tools/verify-traffic-advice.mjs) and so
// that desktop/src/traffic.cpp has one clear spec to mirror.
//
// WHAT IT DOES, IN ORDER
//   1. Airborne hysteresis: an aircraft needs two consecutive airborne polls.
//   2. Per-aircraft trends kept here, not in the feed: vertical rate (ft/min)
//      and turn rate (deg/s), so "climbing into the other one" can be seen.
//   3. Geometry per pair: range, bearing, closing speed, time and distance to
//      the closest point of approach (CPA).
//   4. Tier: a quiet Traffic Advisory, a confirmed Traffic Alert, or - for a
//      pair that is already opening inside 0.35 NM - a passing PROXIMITY card.
//      The Alert latches: it enters on the tight test and only releases once
//      the pair is clearly wider, so baro jitter cannot blink it.
//   5. The advice from src/trafficAdvice.js. Its TYPE (heading or height) is
//      kept while the pair lasts, so the answer does not flip between "turn
//      left" and "climb" every poll; the numbers are recomputed every poll.
//   6. One manoeuvre per aircraft (the arbiter): an aircraft committed to a
//      climb by its worst pair is not told to descend by a quieter one.
//
// The caller supplies the two area questions (in my sector? near a field?)
// because those live with the airport data, not with the geometry.
// =====================================================================

import { pairPlan, pairMeasure } from './trafficAdvice.js?v=804894396';

export const TRAFFIC_TA_ALT_FT = 1200;
export const TRAFFIC_RA_ALT_FT = 300;
export const TRAFFIC_TA_RANGE_NM = 4;
export const TRAFFIC_TA_CLOSE_NM = 1;
export const TRAFFIC_RA_CLOSE_NM = 0.35;
export const TRAFFIC_TA_CPA_NM = 1;
export const TRAFFIC_RA_CPA_NM = 0.45;
export const TRAFFIC_TA_HORIZON_S = 45;
export const TRAFFIC_RA_HORIZON_S = 30;
export const TRAFFIC_RA_CONFIRM_MS = 1200;
export const TRAFFIC_RA_KEEP_CLOSE_NM = 0.5;
export const TRAFFIC_RA_KEEP_CPA_NM = 0.6;
export const TRAFFIC_RA_KEEP_HORIZON_S = 38;
export const TRAFFIC_RA_KEEP_ALT_FT = 450;
export const TRAFFIC_VERTICAL_TAU_S = 15;
export const TRAFFIC_VERTICAL_KEEP_TAU_S = 22;
export const TRAFFIC_NUDGE_REPEAT_MS = 10000;
export const TRAFFIC_NUDGE_GAP_MS = 6000;
export const TRAFFIC_NUDGE_URGENT_REPEAT_MS = 5000;
export const TRAFFIC_NUDGE_URGENT_GAP_MS = 3000;
export const TRAFFIC_ACUTE_NM = 0.2;
export const TRAFFIC_TRAIL_DEG = 20;
export const TRAFFIC_ABEAM_MIN_DEG = 70;
export const TRAFFIC_ABEAM_MAX_DEG = 110;
export const TRAFFIC_CLEAR_ABOVE_NM = 3;
export const TRAFFIC_CLEAR_ABOVE_FT = 1500;
export const NM_TO_WORLD = 33.0714286;

function angleDiff(a, b) {
    return Math.abs((((Number(a) - Number(b)) % 360) + 540) % 360 - 180);
}

export function bearingTo(ax, ay, bx, by) {
    return ((Math.atan2(bx - ax, -(by - ay)) * 180) / Math.PI + 360) % 360;
}

function clockOf(bearing, heading) {
    const relative = (((Number(bearing) - Number(heading)) % 360) + 360) % 360;
    const sector = Math.round(relative / 30) % 12;
    return sector === 0 ? 12 : sector;
}

function num(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

/** 'climb' / 'stop-climb' are up, 'descend' is down, everything else is level. */
function moveDirection(verb) {
    if (verb === 'climb' || verb === 'stop-climb') return 'up';
    if (verb === 'descend') return 'down';
    if (verb === 'maintain' || verb === 'hold') return 'level';
    return 'other';
}

const QUIET_PLAN_KINDS = new Set(['passing', 'abeam', 'spacing']);

/** The answer TYPE: any level change is vertical, everything else is horizontal. */
function planFamily(plan) {
    if (!plan) return 'horizontal';
    if (plan.kind === 'vertical') return 'vertical';
    if (Array.isArray(plan.moves)
        && plan.moves.some(move => move.verb === 'climb' || move.verb === 'descend' || move.verb === 'stop-climb')) {
        return 'vertical';
    }
    return 'horizontal';
}

export class TrafficEngine {
    constructor() {
        this.reset();
    }

    reset() {
        this.airborneFrames = new Map();
        this.samples = new Map();      // id -> [{ at, alt, hdg }]
        this.previousActive = new Set();
        this.previousSeen = new Set();
        this.raHeld = new Set();
        this.minSep = new Map();       // key -> smallest range seen (NM)
        this.pendingRa = new Map();    // key -> first time at Alert severity
        // The answer TYPE (height or heading) is stable for as long as the
        // pair is a conflict. The numbers in the sentence still change every
        // poll; the controller does not get "turn" one second and "climb" the
        // next unless the situation becomes urgent.
        this.families = new Map();     // pair key -> 'vertical' | 'horizontal'
        this.lastNudge = new Map();
        this.lastNudgeAt = 0;
    }

    /** Vertical rate (ft/min) from the last few polls. */
    track(id, aircraft, now) {
        const list = this.samples.get(id) || [];
        list.push({ at: now, alt: num(aircraft.alt) });
        while (list.length > 8) list.shift();
        // Keep at most 12 s of history, and at least two samples for a trend.
        while (list.length > 2 && now - list[0].at > 12000) list.shift();
        this.samples.set(id, list);

        let rate = 0;
        if (list.length >= 2) {
            const first = list[0];
            const dt = (now - first.at) / 1000;
            if (dt >= 1.5) {
                rate = Math.max(-6000, Math.min(6000, (num(aircraft.alt) - first.alt) / dt * 60));
            }
        }
        return rate;
    }

    /**
     * The conflicts active right now, worst first.
     *
     * @param {Array<{id:string,name?:string,x:number,y:number,alt:number,spd:number,hdg:number,ground?:boolean}>} aircraft
     * @param {{now?:number,inArea?:(x:number,y:number)=>boolean,nearAirport?:(x:number,y:number,paddingNm?:number)=>boolean}} options
     */
    update(aircraft, options = {}) {
        const now = options.now != null ? Number(options.now) : Date.now();
        const inArea = typeof options.inArea === 'function' ? options.inArea : () => true;
        const nearAirport = typeof options.nearAirport === 'function' ? options.nearAirport : () => false;

        const pool = [];
        const seen = new Set();
        for (const item of Array.isArray(aircraft) ? aircraft : []) {
            if (!item || !Number.isFinite(Number(item.x)) || !Number.isFinite(Number(item.y))) continue;
            const id = String(item.id == null ? '' : item.id);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            if (item.ground) {
                this.airborneFrames.set(id, 0);
            } else {
                this.airborneFrames.set(id, Math.min((this.airborneFrames.get(id) || 0) + 1, 1000));
            }
            const rate = this.track(id, item, now);
            if (!item.ground && (this.airborneFrames.get(id) || 0) >= 2) {
                pool.push({
                    id,
                    name: String(item.name || id),
                    x: num(item.x),
                    y: num(item.y),
                    alt: num(item.alt),
                    spd: num(item.spd),
                    hdg: num(item.hdg),
                    emergency: !!item.emergency,
                    rate,
                });
            }
        }

        const candidates = [];
        const currentSeen = new Set();
        for (let i = 0; i < pool.length; i++) {
            for (let j = i + 1; j < pool.length; j++) {
                const a = pool[i];
                const b = pool[j];
                const altDiff = Math.abs(Math.round(a.alt) - Math.round(b.alt));
                if (altDiff > TRAFFIC_TA_ALT_FT) continue;

                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const distNM = Math.hypot(dx, dy) / NM_TO_WORLD;
                if (distNM > TRAFFIC_TA_RANGE_NM) continue;

                const midX = (a.x + b.x) / 2;
                const midY = (a.y + b.y) / 2;
                if (!inArea(midX, midY)) continue;
                // Both aircraft must belong to the selected airspace, not just
                // their midpoint: one aircraft outside cannot borrow a
                // neighbour's scope for its alert.
                if (!inArea(a.x, a.y) || !inArea(b.x, b.y)) continue;

                const bearingAB = bearingTo(a.x, a.y, b.x, b.y);
                const measure = pairMeasure({
                    distanceNM: distNM,
                    bearingAB,
                    headingA: a.hdg,
                    headingB: b.hdg,
                    speedA: a.spd,
                    speedB: b.spd,
                });

                const separating = measure.closingKt <= 0;
                // Diverging and not already on top of each other: nothing to say.
                if (separating && distNM > TRAFFIC_RA_CLOSE_NM) continue;

                const isTA = distNM <= TRAFFIC_TA_CLOSE_NM
                    || (measure.tcpa !== null && measure.tcpa <= TRAFFIC_TA_HORIZON_S && measure.cpaNM < TRAFFIC_TA_CPA_NM);
                if (!isTA) continue;

                const keyA = a.id;
                const keyB = b.id;
                const pairKey = keyA < keyB ? `${keyA}-vs-${keyB}` : `${keyB}-vs-${keyA}`;
                const key = `traffic-${pairKey}`;
                currentSeen.add(key);

                // Two-cycle confirmation: one bad frame can never card a pair.
                if (!this.previousSeen.has(key)) {
                    this.pendingRa.delete(key);
                    continue;
                }

                // Vertical trend: a pair that will run out of height separation
                // within 15 s is an Alert even while the gap still looks wide.
                const rateDiff = a.rate - b.rate;
                const verticalClosing = (a.alt >= b.alt ? -rateDiff : rateDiff) >= 300;
                const verticalTau = verticalClosing && Math.abs(rateDiff) > 0
                    ? (altDiff / Math.abs(rateDiff)) * 60
                    : Infinity;

                const bothHaveRealSpeed = a.spd >= 30 && b.spd >= 30;
                const nearAirportAtLowSpeed = (a.spd < 60 && b.spd < 60)
                    && (nearAirport( a.x, a.y, 0.5) || nearAirport(b.x, b.y, 0.5));
                const wasRa = this.raHeld.has(pairKey);

                const altCapture = altDiff <= TRAFFIC_RA_ALT_FT || verticalTau <= TRAFFIC_VERTICAL_TAU_S;
                const altKeep = altDiff <= TRAFFIC_RA_KEEP_ALT_FT || verticalTau <= TRAFFIC_VERTICAL_KEEP_TAU_S;
                const horizCapture = distNM <= TRAFFIC_RA_CLOSE_NM
                    || (measure.tcpa !== null && measure.tcpa <= TRAFFIC_RA_HORIZON_S && measure.cpaNM < TRAFFIC_RA_CPA_NM);
                const horizKeep = distNM <= TRAFFIC_RA_KEEP_CLOSE_NM
                    || (measure.tcpa !== null && measure.tcpa <= TRAFFIC_RA_KEEP_HORIZON_S && measure.cpaNM < TRAFFIC_RA_KEEP_CPA_NM);

                const eligible = bothHaveRealSpeed && !nearAirportAtLowSpeed && !(separating && distNM > TRAFFIC_ACUTE_NM);
                const isRA = eligible && ((altCapture && horizCapture) || (wasRa && altKeep && horizKeep));

                // In trail on one track, or side by side on parallel tracks:
                // neither is a conflict, and the advice says so.
                const offA = angleDiff(bearingAB, a.hdg);
                const offB = angleDiff(bearingAB + 180, b.hdg);
                const sameCourse = angleDiff(a.hdg, b.hdg) <= 25;
                // One behind the other: the leader sees the follower ASTERN
                // (about 180), the follower sees the leader dead ahead (about 0).
                const trailB = offA <= TRAFFIC_TRAIL_DEG && offB >= 180 - TRAFFIC_TRAIL_DEG;
                const trailA = offA >= 180 - TRAFFIC_TRAIL_DEG && offB <= TRAFFIC_TRAIL_DEG;
                const inTrail = sameCourse && (trailA || trailB);
                const abeam = sameCourse && offA >= TRAFFIC_ABEAM_MIN_DEG && offA <= TRAFFIC_ABEAM_MAX_DEG
                    && offB >= TRAFFIC_ABEAM_MIN_DEG && offB <= TRAFFIC_ABEAM_MAX_DEG;

                // "Clear above": is the climb the higher aircraft would make
                // blocked by somebody else? Then the split reverses.
                let blockedAbove = false;
                if (!isRA || altDiff >= TRAFFIC_RA_ALT_FT) {
                    const high = a.alt >= b.alt ? a : b;
                    for (const other of pool) {
                        if (other.id === a.id || other.id === b.id) continue;
                        const hd = Math.hypot(other.x - high.x, other.y - high.y) / NM_TO_WORLD;
                        if (hd > TRAFFIC_CLEAR_ABOVE_NM) continue;
                        if (other.alt > high.alt + 300 && other.alt <= high.alt + TRAFFIC_CLEAR_ABOVE_FT) {
                            blockedAbove = true;
                            break;
                        }
                    }
                }

                candidates.push({
                    a, b, key, pairKey,
                    altDiff, distNM, midX, midY, bearingAB,
                    measure, isRA, eligible, inTrail, abeam, blockedAbove, separating,
                });
            }
        }

        // Worst first: an Alert before an Advisory, then the closer pair. The
        // arbiter below relies on this order.
        candidates.sort((x, y) => {
            if (x.isRA !== y.isRA) return x.isRA ? -1 : 1;
            return x.distNM - y.distNM;
        });

        const conflicts = [];
        const committed = new Map(); // aircraft id -> 'up' | 'down' | 'level' | 'other'
        for (const cand of candidates) {
            const { a, b } = cand;
            const clockA = clockOf(cand.bearingAB, a.hdg);
            const clockB = clockOf(cand.bearingAB + 180, b.hdg);

            // The Alert has to hold for 1.2 s before it is called out.
            let tier = cand.isRA ? 'RA' : 'TA';
            if (cand.isRA) {
                if (!this.pendingRa.has(cand.key)) this.pendingRa.set(cand.key, now);
                if (now - this.pendingRa.get(cand.key) < TRAFFIC_RA_CONFIRM_MS) tier = 'TA';
            } else {
                this.pendingRa.delete(cand.key);
            }
            if (tier === 'RA') this.raHeld.add(cand.pairKey);
            else if (!cand.isRA) this.raHeld.delete(cand.pairKey);

            const planOptions = {
                nameA: a.name,
                nameB: b.name,
                headingA: a.hdg,
                headingB: b.hdg,
                altitudeA: a.alt,
                altitudeB: b.alt,
                clockA,
                clockB,
                distanceNM: cand.distNM,
                altDiff: cand.altDiff,
                speedA: a.spd,
                speedB: b.spd,
                bearingAB: cand.bearingAB,
                // The measured closure and time, so a turn is only offered
                // while there is still time to fly it.
                closingKt: cand.measure.closingKt,
                tcpa: cand.measure.tcpa,
                rateA: a.rate,
                rateB: b.rate,
                vertical: tier === 'RA',
                inTrail: cand.inTrail,
                abeam: cand.abeam,
                separating: tier !== 'RA' && cand.separating,
                blockedAbove: cand.blockedAbove,
                emergencyA: a.emergency,
                emergencyB: b.emergency,
                xA: a.x, yA: a.y, xB: b.x, yB: b.y,
                // The whole sector, so a climb into somebody else is never offered.
                others: pool
                    .filter(other => other.id !== a.id && other.id !== b.id)
                    .map(({ x, y, alt }) => ({ x, y, alt })),
            };

            let plan = pairPlan(planOptions);

            // 8.8.0: do not change the decision type while the situation is
            // unchanged. A pair answered in height stays in height (the
            // altitudes are recomputed), and a pair answered with headings
            // stays on headings while turning still works. An urgent pair and
            // an actual emergency always win over this stability rule.
            const latchedFamily = this.families.get(cand.pairKey);
            if (latchedFamily && !plan.urgent && !a.emergency && !b.emergency
                && !QUIET_PLAN_KINDS.has(plan.kind)) {
                const family = planFamily(plan);
                if (family !== latchedFamily) {
                    if (latchedFamily === 'horizontal' && plan.turnPossible) {
                        plan = pairPlan({ ...planOptions, preferTurn: true });
                    } else if (latchedFamily === 'vertical') {
                        plan = pairPlan({ ...planOptions, preferVertical: true });
                    }
                }
            }

            // A pair that is already opening is a "passing" card, not a
            // conflict at all: no tone, no manoeuvre, just the ring.
            if (tier === 'TA' && (plan.kind === 'passing' || plan.kind === 'abeam')) tier = 'PROXIMITY';

            // The arbiter: this aircraft already has a vertical manoeuvre from
            // a worse pair, so it holds its level here and the other aircraft
            // takes the whole avoidance.
            const holdA = committed.get(a.id) === 'up' || committed.get(a.id) === 'down'
                ? committed.get(a.id) !== moveDirection((plan.moves.find(m => m.who === 'A') || {}).verb)
                : false;
            const holdB = committed.get(b.id) === 'up' || committed.get(b.id) === 'down'
                ? committed.get(b.id) !== moveDirection((plan.moves.find(m => m.who === 'B') || {}).verb)
                : false;
            if ((plan.kind === 'vertical' || plan.kind === 'search') && (holdA || holdB)) {
                plan = pairPlan({ ...planOptions, holdA, holdB });
            }
            if (!QUIET_PLAN_KINDS.has(plan.kind)) this.families.set(cand.pairKey, planFamily(plan));

            for (const move of plan.moves) {
                const id = move.who === 'A' ? a.id : b.id;
                const direction = moveDirection(move.verb);
                if (direction === 'other') continue;
                if (!committed.has(id) || committed.get(id) === 'level') committed.set(id, direction);
            }

            // The sentence is recomputed every poll: the kind of manoeuvre is
            // stable because the geometry is, but the numbers on the card must
            // follow the pair - a latched string once froze "-> 0.9 NM" while
            // the pair closed to 0.4.
            const adviceText = plan.text;

            const previousMin = this.minSep.get(cand.key);
            const minSepNm = Math.min(previousMin === undefined ? Infinity : previousMin, cand.distNM);
            this.minSep.set(cand.key, minSepNm);
            currentSeen.add(cand.key);

            const acute = tier === 'RA' && (cand.distNM <= TRAFFIC_ACUTE_NM
                || (cand.measure.tcpa !== null && cand.measure.tcpa <= 15 && cand.measure.cpaNM < 0.3));

            // The nudge: per pair, with a floor across pairs.
            const repeatMs = plan.urgent ? TRAFFIC_NUDGE_URGENT_REPEAT_MS : TRAFFIC_NUDGE_REPEAT_MS;
            const gapMs = plan.urgent ? TRAFFIC_NUDGE_URGENT_GAP_MS : TRAFFIC_NUDGE_GAP_MS;
            let nudge = false;
            const lastForPair = this.lastNudge.get(cand.key) || 0;
            // A quiet tier must not spend the budget the real advisories share.
            if (tier !== 'PROXIMITY'
                && now - lastForPair >= repeatMs
                && (this.lastNudgeAt === 0 || now - this.lastNudgeAt >= gapMs)) {
                nudge = true;
                this.lastNudge.set(cand.key, now);
                this.lastNudgeAt = now;
            }

            conflicts.push({
                key: cand.key,
                pairKey: cand.pairKey,
                idA: a.id,
                idB: b.id,
                nameA: a.name,
                nameB: b.name,
                tier,
                critical: tier === 'RA',
                urgent: plan.urgent,
                kind: plan.kind,
                advice: adviceText,
                distanceNm: cand.distNM,
                altDiffFt: cand.altDiff,
                clockA,
                clockB,
                cpaNm: cand.measure.cpaNM,
                tcpa: cand.measure.tcpa,
                closingKt: cand.measure.closingKt,
                midX: cand.midX,
                midY: cand.midY,
                isNew: !this.previousActive.has(cand.key),
                acute,
                minSepNm,
                nudge,
                nudgeRepeatMs: repeatMs,
                nudgeGapMs: gapMs,
            });
        }

        this.previousSeen = currentSeen;
        this.previousActive = new Set(conflicts.map(c => c.key));
        for (const key of [...this.minSep.keys()]) if (!currentSeen.has(key)) this.minSep.delete(key);
        for (const key of [...this.lastNudge.keys()]) if (!currentSeen.has(key)) this.lastNudge.delete(key);
        for (const key of [...this.raHeld]) if (!currentSeen.has(`traffic-${key}`)) this.raHeld.delete(key);
        for (const key of [...this.families.keys()]) if (!currentSeen.has(`traffic-${key}`)) this.families.delete(key);
        // Tracks for aircraft that left the feed must not live forever.
        for (const id of [...this.samples.keys()]) {
            const list = this.samples.get(id) || [];
            if (!list.length || now - list[list.length - 1].at > 30000) this.samples.delete(id);
        }
        for (const id of [...this.airborneFrames.keys()]) if (!seen.has(id)) this.airborneFrames.delete(id);

        return conflicts;
    }
}

export function createTrafficEngine() {
    return new TrafficEngine();
}
