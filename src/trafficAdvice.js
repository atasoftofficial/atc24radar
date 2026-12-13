// =====================================================================
// ATASOFT ATC24 Radar - pair resolution advice (v3)
// ---------------------------------------------------------------------
// The wording a traffic card gives for a pair the engine has already
// confirmed, and the geometry that decides WHICH wording. Pure: no DOM, no
// state, no timers.
//
// The rule answers the three questions the old distance-only rule could not:
//
//   1. IS THERE STILL TIME TO TURN? A 30 degree turn at standard rate needs
//      10 s, plus 6 s to see, decide and start, plus 4 s of margin. A pair
//      closing at 500 kt needs 2.8 NM for that; a pair closing at 120 kt needs
//      0.7 NM. The old rule used a flat 1 NM for every pair, so a fast pair
//      was told to turn when the turn could no longer work.
//   2. WILL THE PAIR ACTUALLY LOSE HEIGHT SEPARATION? The altitude TREND is
//      used, not just the current gap: the aircraft climbing INTO the other
//      one is told to stop the climb instead of "maintain".
//   3. WHAT IF THERE IS NO TIME AT ALL? Both fast and inside the turn time:
//      both aircraft get a vertical instruction, in capitals, and the scope
//      reads it out (see emergency.js and the Windows voice).
//
// It also knows the two geometries that are NOT a conflict at all: a pair in
// trail on the same track (sequencing, answered with speed) and a pair abeam
// on parallel tracks (parallel approaches, answered with "maintain").
//
// The Windows engine (desktop/src/traffic.cpp) carries the same rule, and
// tools/verify-traffic-advice.mjs drives every case below in Node.
// =====================================================================

export const ADVICE_TURN_DEGREES = 30;
export const ADVICE_TURN_SECONDS = 10;      // standard rate: 3 degrees a second
export const ADVICE_REACTION_SECONDS = 6;   // see it, decide, start the turn
export const ADVICE_RESERVE_SECONDS = 4;    // margin before the closest approach
export const ADVICE_CLIMB_FT = 1000;
export const ADVICE_CEILING_FT = 40000;
export const ADVICE_SAME_LEVEL_FT = 300;
export const ADVICE_STOP_CLIMB_FPM = 300;   // a climb worth stopping
export const ADVICE_URGENT_MIN_SPEED_KT = 180; // both aircraft this fast...
export const ADVICE_URGENT_CLOSURE_KT = 420;   // ...and closing this fast...
export const ADVICE_URGENT_SECONDS = 16;       // ...with no turn time left
export const ADVICE_TIGHT_CPA_NM = 0.45;       // below this a turn must prove itself

function num(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function padHeading(value) {
    return String(value).padStart(3, '0');
}

/** Clock 1..5 is on the right of the nose, so that traffic is passed to the left. */
export function turnSide(clock) {
    return Number(clock) >= 1 && Number(clock) <= 5 ? 'left' : 'right';
}

/**
 * The new heading for a 30 degree turn away from the other aircraft.
 * `side` ('left' | 'right') overrides the clock rule when the caller knows
 * better (the arbiter can hand the whole manoeuvre to one aircraft).
 */
export function turnHeading(heading, clock, side = null) {
    const base = Number.isFinite(Number(heading)) ? Math.round(Number(heading)) : 0;
    const direction = side || turnSide(clock);
    return ((base + (direction === 'left' ? -ADVICE_TURN_DEGREES : ADVICE_TURN_DEGREES)) % 360 + 360) % 360;
}

export function turnInstruction(heading, clock, side = null) {
    const direction = side || turnSide(clock);
    // Short enough to read at a glance and to hear at range: "left HDG 204"
    // says both the side and the target heading without the boilerplate
    // "turn 30 degrees to". The card keeps the number for the readback.
    return `${direction} HDG ${padHeading(turnHeading(heading, clock, direction))}`;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function velocity(heading, speedKt) {
    const rad = num(heading) * Math.PI / 180;
    return {
        x: Math.sin(rad) * num(speedKt) / 3600,
        y: -Math.cos(rad) * num(speedKt) / 3600,
    };
}

/**
 * Relative geometry of one pair, in the scope's own units.
 *
 * `bearingAB` is the TRUE bearing from A to B in degrees (0 = north), `x`/`y`
 * point east/south like the map. Returns the closing speed (kt, positive when
 * the range is shrinking), the time to the closest point of approach (s, null
 * when the pair is already opening) and that closest distance (NM).
 *
 * This is the one formula both engines use for every number on the card, so
 * the sentence and the numbers can never disagree.
 */
export function pairMeasure({ distanceNM, bearingAB, headingA, headingB, speedA, speedB }) {
    const dist = Math.max(0, num(distanceNM));
    const rad = num(bearingAB) * Math.PI / 180;
    const relX = Math.sin(rad) * dist;
    const relY = -Math.cos(rad) * dist;
    const vA = velocity(headingA, speedA);
    const vB = velocity(headingB, speedB);
    const relVx = vB.x - vA.x;
    const relVy = vB.y - vA.y;
    const dot = relX * relVx + relY * relVy;
    const relV2 = relVx * relVx + relVy * relVy;
    // d(range)/dt = (rel . relV) / |rel|; closing is its negative.
    const closingKt = dist > 1e-9 ? (-dot / dist) * 3600 : 0;
    let tcpa = null;
    let cpaNM = dist;
    if (relV2 > 1e-12) {
        const t = -dot / relV2;
        if (t > 0) {
            const cpaX = relX + relVx * t;
            const cpaY = relY + relVy * t;
            tcpa = t;
            cpaNM = Math.hypot(cpaX, cpaY);
        }
    }
    return { dist, closingKt, tcpa, cpaNM, relX, relY, relVx, relVy, relV2 };
}

/** Range a 30 degree turn needs to open the gap: closure x (10 + 6 + 4) s. */
export function turnNeedNM(closureKt) {
    const closing = Math.max(0, num(closureKt));
    return closing * (ADVICE_TURN_SECONDS + ADVICE_REACTION_SECONDS + ADVICE_RESERVE_SECONDS) / 3600;
}

/**
 * Can a turn still open the gap? Two tests, both needed:
 *   - the pair must be further apart than the distance the turn covers;
 *   - the closest approach must be far enough away in TIME for the turn.
 * Without geometry (no bearing/speeds) the old 1 NM rule is the fallback.
 */
export function turnIsPossible({ distanceNM, closureKt, tcpa = null } = {}) {
    // A missing closure is the old distance rule; a missing time is not "zero
    // seconds to the CPA" (Number(null) is 0 and would say so).
    if (closureKt === null || closureKt === undefined || !Number.isFinite(Number(closureKt))) {
        return num(distanceNM) > 1.0;
    }
    const dist = num(distanceNM);
    if (dist <= turnNeedNM(closureKt)) return false;
    const left = tcpa === null || tcpa === undefined ? NaN : Number(tcpa);
    if (Number.isFinite(left) && left <= ADVICE_TURN_SECONDS + ADVICE_REACTION_SECONDS) return false;
    return true;
}

/** How many seconds the pair has left before the closest approach. */
export function timeToCpa({ distanceNM, closureKt, tcpa = null } = {}) {
    if (Number.isFinite(Number(tcpa)) && Number(tcpa) > 0) return Number(tcpa);
    const closing = num(closureKt);
    if (closing <= 1) return Infinity;
    return (Math.max(0, num(distanceNM)) / closing) * 3600;
}

// ---------------------------------------------------------------------------
// The option search
//
// Every confirmed pair is answered by trying the real choices - hold a
// level, climb, descend, turn left, turn right, slow down, speed up - for BOTH
// aircraft, flying each combination forward 60 s and measuring the separation
// it produces. The choice considers the other aircraft in the sector (a climb
// into somebody else is not an option) and the limits of the pair (ceiling,
// floor, speed range, an aircraft already in an emergency is never told to
// manoeuvre). The best safe combination wins; a cheaper combination wins a
// tie. That is the "try every chance and give the best one" rule, and it runs
// in a few hundred microseconds for the ~49 combinations.
// -------------------------------------------------------------------------

export const ADVICE_SEARCH_SECONDS = 60;
export const ADVICE_SAFE_NM = 1.0;
export const ADVICE_SAFE_FT = 1000;
export const ADVICE_FLOOR_FT = 800;
export const ADVICE_MIN_SPEED_KT = 120;
export const ADVICE_MAX_SPEED_KT = 340;
export const ADVICE_CLEAR_BAND_FT = 500;
export const ADVICE_SPEED_STEP_KT = 20;
export const ADVICE_VERTICAL_FPS = 25;      // 1500 ft/min
export const ADVICE_SPEED_FPS = 1;          // 1 kt a second

// Speeding UP into a conflict is never the right answer, so it is not a
// candidate: a speed change only ever slows one aircraft down.
const SEARCH_ACTIONS = ['climb', 'descend', 'hold', 'left', 'right', 'slow'];
const ACTION_COST = { hold: 0, climb: 1.0, descend: 1.2, left: 2.0, right: 2.0, slow: 2.5 };

function headingIn(heading, action, seconds) {
    if (action !== 'left' && action !== 'right') return heading;
    const turned = Math.min(ADVICE_TURN_DEGREES, ADVICE_TURN_SECONDS * 3 * (seconds / ADVICE_TURN_SECONDS));
    const delta = action === 'left' ? -turned : turned;
    return ((heading + delta) % 360 + 360) % 360;
}

function actionBlocked(action, own, others) {
    if (action !== 'climb' && action !== 'descend') return false;
    const target = own.alt + (action === 'climb' ? ADVICE_CLIMB_FT : -ADVICE_CLIMB_FT);
    for (const other of others) {
        const d = Math.hypot((other.x || 0) - own.x, (other.y || 0) - own.y) / 33.0714286;
        if (d > 3) continue;
        if (Math.abs((other.alt || 0) - target) < ADVICE_CLEAR_BAND_FT) return true;
    }
    return false;
}

function actionAllowed(action, own, others, isRA, emergency) {
    if (emergency) return action === 'hold';
    if (isRA && action !== 'climb' && action !== 'descend' && action !== 'hold') return false;
    if (action === 'climb') {
        if (own.alt + ADVICE_CLIMB_FT > ADVICE_CEILING_FT) return false;
        return !actionBlocked(action, own, others);
    }
    if (action === 'descend') {
        if (own.alt - ADVICE_CLIMB_FT < ADVICE_FLOOR_FT) return false;
        return !actionBlocked(action, own, others);
    }
    if (action === 'slow') return own.spd - ADVICE_SPEED_STEP_KT >= ADVICE_MIN_SPEED_KT;
    if (action === 'fast') return own.spd + ADVICE_SPEED_STEP_KT <= ADVICE_MAX_SPEED_KT;
    return true;
}

/** How close the pair comes over the next 60 s if both fly their action. */
function simulateOption(a, b, actA, actB, bearingAB, distNM) {
    const rad = num(bearingAB) * Math.PI / 180;
    let ax = 0, ay = 0;
    let bx = Math.sin(rad) * distNM, by = -Math.cos(rad) * distNM;
    let altA = num(a.alt), altB = num(b.alt);
    const targetA = actA === 'climb' ? altA + ADVICE_CLIMB_FT : actA === 'descend' ? altA - ADVICE_CLIMB_FT : altA;
    const targetB = actB === 'climb' ? altB + ADVICE_CLIMB_FT : actB === 'descend' ? altB - ADVICE_CLIMB_FT : altB;
    let spdA = num(a.spd), spdB = num(b.spd);
    const spdTargetA = actA === 'slow' ? Math.max(ADVICE_MIN_SPEED_KT, spdA - ADVICE_SPEED_STEP_KT)
        : actA === 'fast' ? Math.min(ADVICE_MAX_SPEED_KT, spdA + ADVICE_SPEED_STEP_KT) : spdA;
    const spdTargetB = actB === 'slow' ? Math.max(ADVICE_MIN_SPEED_KT, spdB - ADVICE_SPEED_STEP_KT)
        : actB === 'fast' ? Math.min(ADVICE_MAX_SPEED_KT, spdB + ADVICE_SPEED_STEP_KT) : spdB;
    let worst = Infinity, worstH = 0, worstV = 0;
    for (let t = 1; t <= ADVICE_SEARCH_SECONDS; t++) {
        const vA = velocity(headingIn(num(a.hdg), actA, t), spdA);
        const vB = velocity(headingIn(num(b.hdg), actB, t), spdB);
        ax += vA.x; ay += vA.y; bx += vB.x; by += vB.y;
        altA += Math.max(-ADVICE_VERTICAL_FPS, Math.min(ADVICE_VERTICAL_FPS, targetA - altA));
        altB += Math.max(-ADVICE_VERTICAL_FPS, Math.min(ADVICE_VERTICAL_FPS, targetB - altB));
        spdA += Math.max(-ADVICE_SPEED_FPS, Math.min(ADVICE_SPEED_FPS, spdTargetA - spdA));
        spdB += Math.max(-ADVICE_SPEED_FPS, Math.min(ADVICE_SPEED_FPS, spdTargetB - spdB));
        if (t < 5) continue; // reaction time is not scored
        const h = Math.hypot(bx - ax, by - ay);
        const v = Math.abs(altB - altA) / ADVICE_SAFE_FT;
        // The separation the manoeuvre ACHIEVES, in either dimension: 1000 ft of
        // height is worth 1 NM of range, so a split that reaches 500 ft scores
        // 0.5 where flying on scores 0 - which is what makes the search useful
        // in the last seconds, when no turn can open the range any more.
        const miss = Math.max(h, v);
        if (miss < worst) { worst = miss; worstH = h; worstV = v * ADVICE_SAFE_FT; }
    }
    return { miss: worst, h: worstH, v: worstV };
}

function renderAction(name, action, heading, altitude) {
    if (action === 'climb') return `${name} climb ${ADVICE_CLIMB_FT} ft`;
    if (action === 'descend') return `${name} descend ${ADVICE_CLIMB_FT} ft`;
    if (action === 'left' || action === 'right') return `${name} ${turnInstruction(heading, null, action)}`;
    if (action === 'slow') return `${name} reduce ${ADVICE_SPEED_STEP_KT} kt`;
    if (action === 'fast') return `${name} increase ${ADVICE_SPEED_STEP_KT} kt`;
    return `${name} maintain ${Math.round(altitude)} ft`;
}

/** "Vertical: ..." tells the controller the answer is height, not heading. */
function verticalLabel(text, urgent) {
    return `${urgent ? 'VERTICAL' : 'Vertical'}: ${text}`;
}

/** True when at least one aircraft is told to change level. */
function hasVerticalMove(acts) {
    return acts.some(action => action === 'climb' || action === 'descend');
}

/**
 * Picks the best and safest manoeuvre for one pair.
 *
 * `others` is every other airborne aircraft: a climb or a descent that would
 * run into one of them is not offered. `emergencyA`/`emergencyB` freeze one
 * aircraft (a crew already dealing with an emergency is never given a turn).
 * Returns null when no combination beats simply flying on.
 */
export function solvePair(options = {}) {
    const {
        nameA = 'A', nameB = 'B', headingA = 0, headingB = 0,
        altitudeA = 0, altitudeB = 0, speedA = 0, speedB = 0,
        distanceNM = 0, bearingAB = null,
        vertical = false, urgent = false,
        others = [], emergencyA = false, emergencyB = false,
        xA = 0, yA = 0, xB = 0, yB = 0,
        closingKt = null, tcpa = null,
        holdA = false, holdB = false,
    } = options;
    if (!Number.isFinite(Number(bearingAB))) return null;
    // Real map positions: the third-aircraft check has to ask "is somebody
    // within 3 NM of THIS aircraft", not of the map origin.
    const a = { alt: num(altitudeA), spd: num(speedA), hdg: num(headingA), x: num(xA), y: num(yA) };
    const b = { alt: num(altitudeB), spd: num(speedB), hdg: num(headingB), x: num(xB), y: num(yB) };
    // A turn is only a candidate while the closure leaves time for it.
    const turnOk = turnIsPossible({ distanceNM, closureKt: closingKt, tcpa });
    // The callsign order fixes the tie: the same aircraft always climbs, so the
    // card does not swap its instruction between two polls.
    const orderA = nameA <= nameB ? SEARCH_ACTIONS : ['descend', 'climb', 'hold', 'left', 'right', 'slow'];
    const orderB = nameA <= nameB ? ['descend', 'climb', 'hold', 'left', 'right', 'slow'] : SEARCH_ACTIONS;

    let best = null;
    for (const actA of orderA) {
        if (holdA && actA !== 'hold') continue;
        if (!turnOk && (actA === 'left' || actA === 'right')) continue;
        if (!actionAllowed(actA, a, others, vertical, emergencyA)) continue;
        for (const actB of orderB) {
            if (actA === 'hold' && actB === 'hold') continue;
            if (holdB && actB !== 'hold') continue;
            if (!turnOk && (actB === 'left' || actB === 'right')) continue;
            if (!actionAllowed(actB, b, others, vertical, emergencyB)) continue;
            const score = simulateOption(a, b, actA, actB, bearingAB, distanceNM);
            const cost = ACTION_COST[actA] + ACTION_COST[actB];
            // Rank by separation first, then by the smaller intervention.
            if (best === null || score.miss > best.miss + 1e-9
                || (Math.abs(score.miss - best.miss) <= 1e-9 && cost < best.cost)) {
                best = { actA, actB, miss: score.miss, cost, h: score.h, v: score.v };
            }
        }
    }
    if (best === null) return null;
    const clauses = `${renderAction(nameA, best.actA, headingA, altitudeA)}, ${renderAction(nameB, best.actB, headingB, altitudeB)}`;
    // The urgent line stays short: it is read out, and "arrow 0.5 NM" is not a
    // sentence a crew should hear at that range.
    // Print the dimension that actually keeps the pair apart: a 600 ft split
    // is not "0.6 NM" and must not read as one.
    const amount = best.v > best.h * ADVICE_SAFE_FT
        ? `${Math.max(200, Math.round(best.v / 100) * 100)} ft`
        : `${Math.max(best.h, 0).toFixed(1)} NM`;
    // A search that picks a level change is a vertical answer even when the
    // card is not a confirmed Alert. Say so, so the controller knows the
    // system is no longer recommending a heading.
    const verticalAnswer = !!vertical || !!urgent || hasVerticalMove([best.actA, best.actB]);
    const body = urgent ? `${clauses}.` : `${clauses} -> ${amount}.`;
    const text = verticalAnswer ? verticalLabel(body, urgent) : body;
    return {
        kind: vertical || urgent ? 'vertical' : 'search',
        text: capitalise(text, urgent),
        moves: [
            { who: 'A', verb: best.actA },
            { who: 'B', verb: best.actB },
        ],
        miss: best.miss,
        safe: best.miss >= ADVICE_SAFE_NM,
    };
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

function sameLevelGap(gap) {
    return !(gap >= ADVICE_SAME_LEVEL_FT);
}

function capitalise(text, urgent) {
    if (!urgent) return text;
    return text
        .replace(/^Vertical:/, 'VERTICAL:')
        .replace(/\bclimb\b/g, 'CLIMB')
        .replace(/\bdescend\b/g, 'DESCEND')
        .replace(/\bmaintain\b/g, 'MAINTAIN')
        .replace(/\bstop climb\b/g, 'STOP CLIMB')
        .replace(/\bft\b/g, 'FT')
        .replace(/\bNM\b/g, 'NM');
}

/**
 * The vertical split. Shared by the confirmed Alert, the urgent case and any
 * advisory without turn time, so all three say the same thing.
 */
function verticalPlan({ nameA, nameB, altitudeA, altitudeB, gap, aIsHigh, rateLow, urgent, blockedAbove, holdA, holdB, emergencyA, emergencyB }) {
    const highName = aIsHigh ? nameA : nameB;
    const lowName = aIsHigh ? nameB : nameA;
    const highAlt = aIsHigh ? altitudeA : altitudeB;
    const lowAlt = aIsHigh ? altitudeB : altitudeA;
    const climber = nameA <= nameB ? nameA : nameB;
    const descender = nameA <= nameB ? nameB : nameA;
    const moves = [];
    let text;

    // A crew dealing with an emergency is never given a manoeuvre. The other
    // aircraft takes the whole avoidance and moves away in height, away from
    // the frozen one, so the gap opens instead of closing.
    if (emergencyA || emergencyB) {
        const frozenIsA = emergencyA;
        const moverIsA = !frozenIsA;
        const moverHolds = moverIsA ? holdA : holdB;
        const frozenName = frozenIsA ? nameA : nameB;
        const frozenAlt = frozenIsA ? altitudeA : altitudeB;
        const moverAlt = moverIsA ? altitudeA : altitudeB;
        const moverName = moverIsA ? nameA : nameB;
        // The arbiter already committed the only aircraft that could move, or
        // both crews are dealing with an emergency: nothing may move here.
        if (moverHolds || (emergencyA && emergencyB)) {
            return {
                text: capitalise(`${nameA} maintain ${altitudeA} ft, ${nameB} maintain ${altitudeB} ft.`, urgent),
                moves: [{ who: 'A', verb: 'maintain' }, { who: 'B', verb: 'maintain' }],
            };
        }
        const up = sameLevelGap(gap) || moverAlt >= frozenAlt;
        let verb;
        if (up) verb = moverAlt + ADVICE_CLIMB_FT <= ADVICE_CEILING_FT ? 'climb' : 'descend';
        else verb = moverAlt - ADVICE_CLIMB_FT >= ADVICE_FLOOR_FT ? 'descend' : 'climb';
        // No room at all: the frozen aircraft still does not move.
        if (verb === 'climb' && moverAlt + ADVICE_CLIMB_FT > ADVICE_CEILING_FT) verb = 'maintain';
        if (verb === 'descend' && moverAlt - ADVICE_CLIMB_FT < ADVICE_FLOOR_FT) verb = 'maintain';
        return {
            text: capitalise(`${moverName} ${verb} ${ADVICE_CLIMB_FT} ft, ${frozenName} maintain ${frozenAlt} ft.`, urgent),
            moves: [
                { who: moverIsA ? 'A' : 'B', verb },
                { who: frozenIsA ? 'A' : 'B', verb: 'maintain' },
            ],
        };
    }

    // The arbiter gave this aircraft a manoeuvre from a worse pair: it holds
    // its level here and the other aircraft takes the whole avoidance, moving
    // AWAY from it (a climb into a held aircraft would close the gap).
    if ((holdA || holdB) && !(holdA && holdB)) {
        const heldIsA = holdA;
        const moverIsHigh = heldIsA ? !aIsHigh : aIsHigh;
        const verb = sameLevelGap(gap)
            ? (heldIsA === (nameA <= nameB) ? 'descend' : 'climb')
            : (moverIsHigh ? 'climb' : 'descend');
        moves.push({ who: heldIsA ? 'B' : 'A', verb });
        moves.push({ who: heldIsA ? 'A' : 'B', verb: 'maintain' });
        const moverName = heldIsA ? nameB : nameA;
        const heldName = heldIsA ? nameA : nameB;
        const heldAlt = heldIsA ? altitudeA : altitudeB;
        return {
            text: capitalise(`${moverName} ${verb} ${ADVICE_CLIMB_FT} ft, ${heldName} maintain ${heldAlt} ft.`, urgent),
            moves,
        };
    }

    if (sameLevelGap(gap)) {
        // Same level: a fixed split. The callsign order keeps the same aircraft
        // climbing on every poll.
        text = `${climber} climb ${ADVICE_CLIMB_FT} ft, ${descender} descend ${ADVICE_CLIMB_FT} ft.`;
        moves.push({ who: climber === nameA ? 'A' : 'B', verb: 'climb' });
        moves.push({ who: descender === nameA ? 'A' : 'B', verb: 'descend' });
    } else if (urgent && !blockedAbove && highAlt < ADVICE_CEILING_FT) {
        // No time to turn and both fast: BOTH aircraft move, one up one down,
        // so the height gap doubles instead of staying where it is.
        text = `${highName} climb ${ADVICE_CLIMB_FT} ft, ${lowName} descend ${ADVICE_CLIMB_FT} ft.`;
        moves.push({ who: aIsHigh ? 'A' : 'B', verb: 'climb' });
        moves.push({ who: aIsHigh ? 'B' : 'A', verb: 'descend' });
    } else if (blockedAbove || highAlt >= ADVICE_CEILING_FT) {
        // No room above (another aircraft, or the ceiling): the lower one goes
        // down instead of sending the higher one up.
        text = `${lowName} descend ${ADVICE_CLIMB_FT} ft, ${highName} maintain ${highAlt} ft.`;
        moves.push({ who: aIsHigh ? 'B' : 'A', verb: 'descend' });
        moves.push({ who: aIsHigh ? 'A' : 'B', verb: 'maintain' });
    } else if (rateLow >= ADVICE_STOP_CLIMB_FPM) {
        // The lower aircraft is climbing into the higher one: telling it to
        // "maintain" would let it keep closing the gap.
        text = `${lowName} stop climb at ${lowAlt} ft, ${highName} climb ${ADVICE_CLIMB_FT} ft.`;
        moves.push({ who: aIsHigh ? 'B' : 'A', verb: 'stop-climb' });
        moves.push({ who: aIsHigh ? 'A' : 'B', verb: 'climb' });
    } else {
        text = `${highName} climb ${ADVICE_CLIMB_FT} ft, ${lowName} maintain ${lowAlt} ft.`;
        moves.push({ who: aIsHigh ? 'A' : 'B', verb: 'climb' });
        moves.push({ who: aIsHigh ? 'B' : 'A', verb: 'maintain' });
    }
    return { text: capitalise(text, urgent), moves };
}

/**
 * The full plan for one pair.
 *
 * `vertical` is true for a confirmed Traffic Alert: a turn cannot open the gap
 * in the last seconds, so the Alert always splits the pair in height.
 * `bearingAB` (true bearing A -> B) unlocks the geometry: without it the rule
 * falls back to the old distance-only behaviour, which is what the two
 * engines did before this version.
 *
 * Returns { kind, text, urgent, moves, closingKt, tcpa, cpaNM, timeLeft,
 *           turnPossible, afterNM }.
 */
export function pairPlan(options = {}) {
    const {
        nameA = 'A',
        nameB = 'B',
        headingA = 0,
        headingB = 0,
        altitudeA = 0,
        altitudeB = 0,
        clockA = null,
        clockB = null,
        distanceNM = 0,
        altDiff = null,
        speedA = 0,
        speedB = 0,
        bearingAB = null,
        closingKt: closingOverride = null,
        tcpa: tcpaOverride = null,
        rateA = 0,
        rateB = 0,
        vertical = false,
        inTrail = false,
        abeam = false,
        separating = false,
        blockedAbove = false,
        // Stability: once the engine has picked height or heading for this
        // pair, it keeps that answer while the conflict lasts (the numbers
        // still update every poll). Safety wins: an urgent pair or a turn
        // that no longer works still goes vertical.
        preferTurn = false,
        preferVertical = false,
        holdA = false,
        holdB = false,
        others = null,
        emergencyA = false,
        emergencyB = false,
        xA = 0,
        yA = 0,
        xB = 0,
        yB = 0,
    } = options;

    const dist = Math.max(0, num(distanceNM));
    const altA = Math.round(num(altitudeA));
    const altB = Math.round(num(altitudeB));
    const gap = Number.isFinite(Number(altDiff)) ? Math.abs(Number(altDiff)) : Math.abs(altA - altB);
    // A caller with no bearing (an old harness, a caller outside the engine)
    // can still hand over the closure it measured itself.
    const hasGeometry = bearingAB !== null && bearingAB !== undefined && Number.isFinite(Number(bearingAB));
    const hasClosure = closingOverride !== null && closingOverride !== undefined
        && Number.isFinite(Number(closingOverride));

    const measure = hasGeometry
        ? pairMeasure({ distanceNM: dist, bearingAB, headingA, headingB, speedA, speedB })
        : null;
    const closingKt = measure ? measure.closingKt : (hasClosure ? Number(closingOverride) : null);
    const tcpa = measure
        ? measure.tcpa
        : (Number.isFinite(Number(tcpaOverride)) && Number(tcpaOverride) > 0 ? Number(tcpaOverride) : null);
    const cpaNM = measure ? measure.cpaNM : dist;
    const timeLeft = measure ? timeToCpa({ distanceNM: dist, closureKt: closingKt, tcpa }) : Infinity;
    const turnPossible = measure
        ? turnIsPossible({ distanceNM: dist, closureKt: closingKt, tcpa })
        : (hasClosure ? turnIsPossible({ distanceNM: dist, closureKt: closingKt, tcpa }) : dist > 1.0);

    // Both aircraft fast, closing faster than a turn can solve, and inside the
    // turn time itself: the vertical split is the only instruction left, and
    // both aircraft have to move.
    const urgent = !!measure
        && Math.min(num(speedA), num(speedB)) >= ADVICE_URGENT_MIN_SPEED_KT
        && closingKt >= ADVICE_URGENT_CLOSURE_KT
        && !turnPossible
        && timeLeft <= ADVICE_URGENT_SECONDS;
    const keepTurn = !!preferTurn && !vertical && !urgent && turnPossible;

    // How much of the gap is left at the closest approach, at the current
    // vertical rates. A climb into the other aircraft flips who is "high".
    const horizon = Number.isFinite(timeLeft) ? Math.min(timeLeft, 30) : 0;
    const altAtCpaA = altA + num(rateA) * horizon / 60;
    const altAtCpaB = altB + num(rateB) * horizon / 60;
    const aIsHigh = altAtCpaA >= altAtCpaB;

    const base = { closingKt, tcpa, cpaNM, timeLeft, turnPossible, urgent, dist };

    // Parallel tracks: two aircraft side by side on the same course is a
    // parallel approach, not a conflict. Nothing to do but keep flying it.
    // (Checked before "separating": a parallel pair never closes, so the
    // passing wording would describe it as if it had just gone by.)
    if (abeam && !vertical) {
        return { ...base, kind: 'abeam', moves: [], text: `parallel traffic ${dist.toFixed(1)} NM abeam - maintain heading and level.`, afterNM: null };
    }

    // A pair that is already opening needs no manoeuvre; the ring is enough.
    if (separating && !vertical) {
        const interval = closingKt != null && Math.abs(closingKt) >= 5
            ? `, opening ${Math.abs(Math.round(closingKt))} kt`
            : '';
        return { ...base, kind: 'passing', moves: [], text: `passing ${dist.toFixed(1)} NM${interval} - no action needed.`, afterNM: null };
    }

    // One behind the other on the same track: the answer is spacing (speed),
    // not a turn - a following pair that turns together stays a following pair.
    if (inTrail && !vertical) {
        const bAhead = clockA === 12 || clockA === 11 || clockA === 1;
        const leader = bAhead ? nameB : nameA;
        const follower = bAhead ? nameA : nameB;
        const closing = closingKt != null && closingKt >= 40;
        const text = `${leader} ${dist.toFixed(1)} NM ahead - ${follower} ${closing ? 'reduce 20 kt' : 'maintain spacing'}.`;
        return { ...base, kind: 'spacing', moves: [{ who: bAhead ? 'A' : 'B', verb: closing ? 'reduce' : 'maintain' }], text, afterNM: null };
    }

    // An emergency aircraft is never manoeuvred, and no later branch may turn
    // it: the vertical split (which freezes it) is the only answer here.
    if (emergencyA || emergencyB) {
        const plan = verticalPlan({
            nameA, nameB, altitudeA: altA, altitudeB: altB, gap, aIsHigh, emergencyA, emergencyB,
            rateLow: aIsHigh ? num(rateB) : num(rateA),
            urgent, blockedAbove, holdA, holdB,
        });
        return { ...base, kind: 'vertical', moves: plan.moves, text: verticalLabel(plan.text, urgent), afterNM: null };
    }

    // Try every chance first: hold, climb, descend, turn or change speed for
    // both aircraft, scored over the next minute against the other traffic and
    // the limits of the pair. The search only replaces the plain rule when it
    // clearly does better, so the card never flips for nothing.
    if (Array.isArray(others) && !keepTurn && !preferVertical) {
        const solved = solvePair({
            nameA, nameB, headingA, headingB, altitudeA: altA, altitudeB: altB,
            speedA, speedB, distanceNM: dist, bearingAB,
            vertical, urgent, others, emergencyA, emergencyB,
            xA, yA, xB, yB, closingKt, tcpa, holdA, holdB,
        });
        if (solved && solved.miss > Math.max(cpaNM, dist * 0.15) + 0.05) {
            return {
                ...base, kind: solved.kind, moves: solved.moves,
                text: solved.text, afterNM: solved.miss,
            };
        }
    }

    if (vertical || urgent || !turnPossible || preferVertical) {
        const plan = verticalPlan({
            nameA,
            nameB,
            emergencyA,
            emergencyB,
            altitudeA: altA,
            altitudeB: altB,
            gap,
            aIsHigh,
            rateLow: aIsHigh ? num(rateB) : num(rateA),
            urgent,
            blockedAbove,
            holdA,
            holdB,
        });
        return { ...base, kind: 'vertical', moves: plan.moves, text: verticalLabel(plan.text, urgent), afterNM: null };
    }

    // A turn still works. Each aircraft turns 30 degrees away from the other,
    // and the sentence reports the closest approach those turns produce, so the
    // card says whether the advice actually solves the pair.
    const sideA = turnSide(clockA);
    const sideB = turnSide(clockB);
    const headingA2 = turnHeading(headingA, clockA, sideA);
    const headingB2 = turnHeading(headingB, clockB, sideB);
    const after = measure
        ? pairMeasure({ distanceNM: dist, bearingAB, headingA: headingA2, headingB: headingB2, speedA, speedB }).cpaNM
        : null;

    // The turn has to actually open the gap. If the closest approach is already
    // tight and the two turns do not improve it, the pair goes vertical - a card
    // must never promise a range the manoeuvre does not produce.
    if (after != null && cpaNM < ADVICE_TIGHT_CPA_NM && after <= cpaNM) {
        const plan = verticalPlan({
            nameA, nameB, altitudeA: altA, altitudeB: altB, gap, aIsHigh, emergencyA, emergencyB,
            rateLow: aIsHigh ? num(rateB) : num(rateA),
            urgent, blockedAbove, holdA, holdB,
        });
        return { ...base, kind: 'vertical', moves: plan.moves, text: verticalLabel(plan.text, urgent), afterNM: null };
    }
    const afterText = after != null ? ` -> ${after.toFixed(1)} NM` : '';

    if (holdA && !holdB) {
        return {
            ...base,
            kind: 'turn',
            moves: [{ who: 'A', verb: 'hold' }, { who: 'B', verb: 'turn' }],
            text: `${nameA} maintain heading, ${nameB} ${turnInstruction(headingB, clockB, sideB)}${afterText}.`,
            afterNM: after,
        };
    }
    if (holdB && !holdA) {
        return {
            ...base,
            kind: 'turn',
            moves: [{ who: 'A', verb: 'turn' }, { who: 'B', verb: 'hold' }],
            text: `${nameA} ${turnInstruction(headingA, clockA, sideA)}${afterText}, ${nameB} maintain heading.`,
            afterNM: after,
        };
    }

    return {
        ...base,
        kind: 'turn',
        moves: [{ who: 'A', verb: 'turn' }, { who: 'B', verb: 'turn' }],
        text: `${nameA} ${turnInstruction(headingA, clockA, sideA)}, ${nameB} ${turnInstruction(headingB, clockB, sideB)}${afterText}.`,
        afterNM: after,
    };
}

/** The sentence for one pair. Kept for the callers that only need the words. */
export function pairAdvice(options = {}) {
    return pairPlan(options).text;
}
