// ATASOFT ATC24 Radar - aircraft symbol motion
// ------------------------------------------------------------------------
// The feed arrives in discrete polls (every 0.5-1 s, slower while the server
// is backing off), but the scope redraws at 60 Hz. Writing each poll's
// reported x/y straight onto the aircraft group made every symbol teleport
// once per poll - a visible jump every cycle, while the map under it moved
// smoothly - and setting a new heading in one frame snapped the symbol round.
//
// These are the pure maths of the glide that replaced that: no DOM, no timers,
// no globals. main.js owns the frame loop and the SVG; this module only says
// where the symbol is at a given moment. Keeping it separate is what lets
// tools/verify-aircraft-motion.mjs exercise it in Node, where the browser's
// requestAnimationFrame is not available.
//
// A glide is LINEAR in position: an aircraft covers the distance between two
// reports at a constant speed, so an ease-in/out would make every aircraft
// visibly speed up and slow down once per poll. The heading is linear in
// angle, but always the SHORT way round (0 -> 350 is a 10 degree left turn,
// not a 350 degree right one).

export const AIRCRAFT_MOTION_MS = 900;

// A fixed-wing aircraft cannot travel opposite to its nose. A report that puts
// it BEHIND the direction it is flying is not motion, it is jitter (the feed
// rounds, the server repeats a stale frame) or a prediction that overshot - and
// gliding to it made the symbol visibly reverse for half a second, which is the
// one thing a scope must never draw.
//
// Two thresholds:
//   HOLD     up to half a mile behind the nose is jitter: the symbol waits where
//            it is for this cycle and carries on with the next report;
//   beyond   it is a real reposition (a respawn, a skipped frame several miles
//            long), so the truth is adopted at once - a snap, never a reversal.
// A permanent hold is impossible: after AIRCRAFT_BACKWARD_HOLD_MAX_POLLS in a
// row the report is adopted regardless, so a wrong/stale heading in the feed can
// never freeze an aircraft on the scope.
export const AIRCRAFT_BACKWARD_HOLD_UNITS = 0.5 * (3307.14286 / 100);
export const AIRCRAFT_BACKWARD_HOLD_MAX_POLLS = 3;

// Helicopters are the only aircraft that fly backwards, and anything on the
// ground really does move backwards (pushback, tow, taxi out of a stand), so
// both are exempt and follow their reports exactly.
const ROTARY_WING = /heli|rotor|chopper|gyro|bell\s*\d|robinson|\br\s*-?\s*2[246]\b|\br\s*-?\s*66\b|\bh\s*-?\s*1[0-9]{2}\b|\bh\s*-?\s*60\b|\bas\s*-?\s*3[356]0\b|\baw\s*-?\s*1[0-9]{2}\b|\buh\s*-?\s*\d|\bah\s*-?\s*(1|6)[0-9]\b|\bmi\s*-?\s*\d|\bka\s*-?\s*\d|\bs\s*-?\s*7[06]\b|\bec\s*-?\s*1[0-9]{2}\b|\bnh\s*-?\s*90\b|\bmd\s*-?\s*500\b/i;

/** May this aircraft (or ground vehicle) travel opposite to its nose? */
export function allowsBackwardMotion(info) {
    if (!info || typeof info !== 'object') return false;
    // A pushback is real movement: the ground view must show it, not freeze it.
    if (info.isOnGround || info.isTaxiing) return true;
    const plan = info.flightPlan && typeof info.flightPlan === 'object' ? info.flightPlan : null;
    const type = [info.aircraftType, plan && plan.aircraft].filter(Boolean).join(' ');
    return type ? ROTARY_WING.test(type) : false;
}

// 8 NM in map units (1 NM = 33.0714286 units, the same scale the radar uses).
// A report this far from the last one is not movement: it is the same aircraft
// reappearing after a reconnect, or a bad frame. Gliding across the scope for
// a second would draw a target that never flew that line, so it is snapped.
export const AIRCRAFT_TELEPORT_UNITS = 8 * (3307.14286 / 100);

/** Signed shortest angular difference from `from` to `to`, in (-180, 180]. */
export function shortestTurn(from, to) {
    return ((to - from + 540) % 360) - 180;
}

/** A glide state for an aircraft seen for the first time: it appears where it
 *  is reported, with no history to fly in from. */
export function createGlide(x, y, heading) {
    const hdg = Number.isFinite(Number(heading)) ? Number(heading) : 0;
    return {
        x, y,
        fromX: x, fromY: y, toX: x, toY: y,
        heading: hdg, fromHeading: hdg, toHeading: hdg, turn: 0,
        start: 0, duration: 0,
    };
}

/** Aim an existing glide at a newly reported position/heading, starting from
 *  wherever the symbol currently is. Returns false when the report is
 *  unusable (NaN coordinates), leaving the state untouched. */
export function retargetGlide(state, x, y, heading, now, options) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const hdg = Number.isFinite(Number(heading)) ? Number(heading) : null;
    const dx = x - state.x;
    const dy = y - state.y;
    const distance = Math.hypot(dx, dy);
    const jump = distance > AIRCRAFT_TELEPORT_UNITS;

    // Forward-only: how much of this report lies along the nose? A negative
    // value means the report is behind the aircraft (see the constants above).
    let holdStill = false;
    let adoptNow = false;
    if (!jump && !(options && options.allowBackward) && hdg !== null && distance > 0) {
        const rad = (hdg * Math.PI) / 180;
        const forward = Math.sin(rad) * dx - Math.cos(rad) * dy;
        if (forward < -1e-9) {
            state.backwardPolls = (state.backwardPolls || 0) + 1;
            if (-forward > AIRCRAFT_BACKWARD_HOLD_UNITS
                || state.backwardPolls > AIRCRAFT_BACKWARD_HOLD_MAX_POLLS) {
                // A real reposition, or a feed whose heading cannot be trusted:
                // take the truth, but as a snap - never a reverse glide.
                adoptNow = true;
                state.backwardPolls = 0;
            } else {
                // Jitter: stay exactly where the aircraft is and let the next
                // report move it forward again.
                holdStill = true;
            }
        } else {
            state.backwardPolls = 0;
        }
    } else {
        state.backwardPolls = 0;
    }

    state.fromX = state.x;
    state.fromY = state.y;
    state.toX = holdStill ? state.x : x;
    state.toY = holdStill ? state.y : y;
    state.fromHeading = state.heading;
    if (hdg !== null) {
        state.toHeading = hdg;
        state.turn = jump ? 0 : shortestTurn(state.heading, hdg);
        if (jump) state.heading = hdg;
    } else {
        state.toHeading = state.heading;
        state.turn = 0;
    }
    state.start = now;
    state.duration = jump || adoptNow || holdStill ? 0 : AIRCRAFT_MOTION_MS;
    return true;
}

/** Move the glide to where it should be at time `now`. Returns true while it
 *  is still running (i.e. the caller should request another frame). */
export function advanceGlide(state, now) {
    // Clamped at BOTH ends. A rAF timestamp is the moment the frame STARTED, and
    // it can be fractionally older than the performance.now() a report was
    // timestamped with (the report arrived in the same tick, before the frame
    // ran). Without the lower clamp that first frame divides by a negative
    // elapsed time and the symbol jumps backwards along its own track.
    const t = state.duration > 0 ? Math.max(0, Math.min(1, (now - state.start) / state.duration)) : 1;
    state.x = state.fromX + (state.toX - state.fromX) * t;
    state.y = state.fromY + (state.toY - state.fromY) * t;
    state.heading = state.fromHeading + state.turn * t;
    if (t >= 1) {
        state.x = state.toX;
        state.y = state.toY;
        state.heading = state.toHeading;
        return false;
    }
    return true;
}

/** Wrap a heading into [0, 360). */
export function normalizeHeading(deg) {
    return ((deg % 360) + 360) % 360;
}
