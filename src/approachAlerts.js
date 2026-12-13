// ATASOFT: the approach alerts - ILS cone, established, handoff to Tower.
//
// WHAT IT IS
// ----------
// A controller working APP or CTR does not only care about the sector boundary;
// he cares about the arrivals inside it. This module follows every aircraft on
// the drawn approach lines of the open field and reports the five moments that
// change what he has to do:
//
//   1. CONE        the aircraft entered the ILS cone (the chart's own +/-5 deg
//                  localizer funnel out to 15 NM);
//   2. ESTABLISHED it settled ON the approach line - the localizer is captured,
//                  and the Tower handoff is coming;
//   3. HANDOFF     established and inside 6 NM: "advise contact Tower" time;
//   4. LANDED      inside 1.5 NM of the threshold and low: the arrival is down;
//   5. GO AROUND   a final or a landing that climbs 300 ft above its lowest
//                  altitude: the arrival is going around, and the controller
//                  needs it as an event (the reason is attached by main.js from
//                  the live runway state).
//
// WHY NOT "INSIDE THE CONE" ALONE
// -------------------------------
// On a live scope a cone entry is not always an arrival:
//   - a DEPARTURE climbs away along the same extended centreline and would fire
//     the arrival alert a minute after every takeoff, so a climbing aircraft
//     (fpm > CONE_MAX_CLIMB_FPM) is ignored;
//   - an overflight crossing the cone sideways at 12 NM clips it for a few
//     seconds, so the aircraft's track has to be within APPROACH_MAX_HEADING_OFF_DEG
//     of the inbound course.
//
// WHY EVERY STAGE ALSO NEEDS "CLOSING THE RUNWAY"
// -----------------------------------------------
// Geometry alone was still lying, because a target can sit ON the centreline
// without flying an approach. A school flight crossing the extended centreline
// at 4 NM passes within ESTABLISHED_PERP_NM of the line for a couple of seconds
// and used to be announced as "on last approach - contact Tower", and an
// aircraft that had just taken off and was climbing away from the same runway
// was announced the same way. The test that separates them is the one a
// controller uses by eye: is the range to the threshold going DOWN?
//
// So a stage is only reported for an aircraft that is CLOSING (closingRateKt,
// from the feed's own speed and track: how much of its velocity points at the
// threshold). Receding (negative) and lateral (about zero) targets are silent,
// and so is a helicopter hovering on the centreline. The same test is applied to
// the cone, the localizer capture and the Tower handoff - it is a property of
// the approach, not of one stage. Touchdown is exempt: the aircraft is down, and
// its rollout is behind the threshold where "closing" means nothing.
//
// THE FILED DESTINATION COUNTS TOO
// --------------------------------
// The scope draws traffic for the whole network, so a busy final can be crossed
// by aircraft bound somewhere else entirely. arrivalsForFields() drops the ones
// whose filed plan names another field of this build before the geometry runs:
// the alerts belong to the field the aircraft is actually arriving at.
//
// WHAT IS PURE
// ------------
// Everything: geometry, the stage machine and the thresholds. No DOM, no audio,
// no feed shape beyond `position`, `altitude`, `heading`, `fpm` and
// `isOnGround` (all read defensively, missing fields just fail the extra tests).
// main.js owns the cards, the chimes and the words; tools/verify-approach-alerts.mjs
// drives this file in Node with the same numbers the scope uses.

/** Feed position units -> world map units, as data.php/main.js use them. */
export const FEED_POSITION_DIVISOR = 100;
/** World map units per nautical mile (the whole app's conversion). */
export const NM_TO_UNITS = 3307.14286 / 100;

/** The half angle of the drawn cone (main.js: RUNWAY_AID_CONE_HALF_ANGLE_DEG). */
export const CONE_HALF_ANGLE_DEG = 5;
/** How far the approach line is drawn (main.js: APPROACH_LINE_NM). */
export const CONE_LENGTH_NM = 15;
/**
 * Lateral tolerance for "on the approach line". 0.45 NM was tight enough that a
 * target flying a real localizer in this feed - the positions are a game's, one
 * refresh behind - was only occasionally inside it, so the "expect the Tower
 * handoff" card almost never appeared. 0.7 NM still separates the aircraft on
 * the line from the one crossing it (which now fails the track test as well),
 * and it is the same order as the drawn line's own width.
 */
export const ESTABLISHED_PERP_NM = 0.7;
/**
 * The HANDOFF corridor: how wide the final still counts as "hand this one to
 * Tower", in degrees either side, capped at ESTABLISHED_MAX_PERP_NM.
 *
 * The DRAWN cone is 5 degrees, which is 0.5 NM wide at 6 NM - narrower than the
 * tolerance of a game feed whose positions are a second old, and narrower than
 * the 1 NM offset a controller would still call "on final". So the Tower handoff
 * (and only that stage) is also given for a target inside this 10 degree / 1.5 NM
 * corridor once it is inside HANDOFF_NM. The cone and "established" keep the chart's own 5 degree
 * line, so the cards still mean what they say; the track and closure tests (see
 * the header) keep a crossing target out of the wide corridor as well.
 */
export const ESTABLISHED_CORRIDOR_DEG = 10;
export const ESTABLISHED_MAX_PERP_NM = 1.5;
/** Never call an aircraft established while it is still on top of the field. */
export const ESTABLISHED_MIN_ALONG_NM = 1;
/** Inside this distance - and established - the Tower handoff is due. */
export const HANDOFF_NM = 6;
/** Touchdown window: this close to the threshold, this low. */
export const LANDING_NM = 1.5;
export const LANDING_PERP_NM = 0.8;
export const LANDING_MAX_ALT_FT = 2000;
/** A climbing aircraft is a departure, not an arrival (see the header). */
export const CONE_MAX_CLIMB_FPM = 250;
/**
 * And one whose TRACK is this far off the course is crossing, not arriving.
 * 60 degrees let a base-leg turn and a wide radar vector through as an arrival;
 * 35 is the widest intercept a localizer ever sees, so everything above it is
 * traffic crossing the final rather than flying it. Applied to every stage.
 */
export const APPROACH_MAX_HEADING_OFF_DEG = 35;
/**
 * How much closure counts as "approaching": below this the target is drifting
 * across the final (a crossing at 90 degrees closes at 0 kt) or pulling away.
 * 15 kt is well under any approach speed and well over the noise in a game
 * feed's speed, so it silences crossings without ever silencing an arrival.
 */
export const CLOSING_MIN_KT = 15;
/**
 * An aircraft on approach or landing that climbs this far above its lowest
 * altitude is a go-around. This is a HEIGHT test, not a vertical-speed test: a
 * short 300 ft bump is a go-around even when its rate is below any climb-rate
 * threshold, and a one-frame rate spike cannot fire it. The reference is the
 * lowest altitude seen since the aircraft entered the approach (cone,
 * established, handoff or landing), so a normal descent keeps moving the
 * reference down and can never trigger it.
 */
export const GO_AROUND_MIN_RISE_FT = 300;
/**
 * Inside this range the bearing to the threshold stops meaning anything (the
 * aircraft is on top of it), so closure is reported as unknown there and the
 * touchdown test takes over.
 */
export const MIN_CLOSURE_RANGE_NM = 0.2;

/** Stage numbers, in the order they happen. */
export const APPROACH_STAGES = {
    NONE: 0,
    CONE: 1,
    ESTABLISHED: 2,
    HANDOFF: 3,
    LANDED: 4,
};

const norm360 = value => ((value % 360) + 360) % 360;

/** A course or a vertical speed, with "missing" kept missing (Number(null) is 0). */
function finiteOrNaN(value) {
    if (value === null || value === undefined || value === '') return NaN;
    const number = Number(value);
    return Number.isFinite(number) ? number : NaN;
}

/** Smallest angle between two courses, 0..180. */
export function headingDifference(a, b) {
    const first = finiteOrNaN(a);
    const second = finiteOrNaN(b);
    if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
    const diff = Math.abs(norm360(first) - norm360(second));
    return diff > 180 ? 360 - diff : diff;
}

/**
 * Where a point sits relative to one approach line.
 *
 * `line` is an approach line from src/approachLine.js ({ tx, ty, dirX, dirY }),
 * already in WORLD units. Returns along-track distance in NM (positive = out on
 * final, negative = past the threshold) and the signed lateral offset.
 *
 * The cone is the same triangle main.js draws: half angle CONE_HALF_ANGLE_DEG,
 * CONE_LENGTH_NM long, opening away from the threshold. A MINIMUM half width
 * (CONE_MIN_HALF_WIDTH_NM) keeps the tip of the triangle from being a needle -
 * at 0.5 NM the chart cone is 0.04 NM wide, which nothing real fits inside.
 */
export const CONE_MIN_HALF_WIDTH_NM = 0.15;

export function approachGeometry(line, x, y) {
    if (!line) return null;
    const px = Number(x), py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    const dx = px - Number(line.tx);
    const dy = py - Number(line.ty);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    const alongNM = (dx * line.dirX + dy * line.dirY) / NM_TO_UNITS;
    const perpNM = (dx * -line.dirY + dy * line.dirX) / NM_TO_UNITS;
    const absPerpNM = Math.abs(perpNM);
    const halfWidth = Math.max(
        CONE_MIN_HALF_WIDTH_NM,
        Math.tan((CONE_HALF_ANGLE_DEG * Math.PI) / 180) * Math.max(0, alongNM),
    );
    const inside = alongNM >= 0 && alongNM <= CONE_LENGTH_NM && absPerpNM <= halfWidth;
    // The alert corridor is wider than the drawn triangle at distance (see
    // ESTABLISHED_CORRIDOR_DEG) but never wider than ESTABLISHED_MAX_PERP_NM.
    const corridor = Math.min(
        ESTABLISHED_MAX_PERP_NM,
        Math.max(ESTABLISHED_PERP_NM, Math.tan((ESTABLISHED_CORRIDOR_DEG * Math.PI) / 180) * Math.max(0, alongNM)),
    );
    return {
        alongNM,
        perpNM,
        absPerpNM,
        halfWidthNM: halfWidth,
        corridorNM: corridor,
        inCone: inside,
        inCorridor: alongNM >= 0 && alongNM <= CONE_LENGTH_NM && absPerpNM <= corridor,
        established: inside && alongNM >= ESTABLISHED_MIN_ALONG_NM && absPerpNM <= ESTABLISHED_PERP_NM,
    };
}

/**
 * The stage one aircraft has reached on one line, from its own position and
 * flight state. Exported so the wording and the tests can agree on exactly which
 * condition produced a card.
 */
export function stageFor(record, geometry) {
    if (!geometry) return APPROACH_STAGES.NONE;
    const altitude = Number(record && record.altitude);
    const onGround = !!(record && record.isOnGround);

    // LANDED is decided from the RUNWAY, not from the cone: a real aircraft is
    // rarely within the 5 degree funnel at 0.5 NM (that is 45 m either side),
    // so a landing test that needed the cone would never fire.
    if (
        geometry.absPerpNM <= LANDING_PERP_NM &&
        geometry.alongNM <= LANDING_NM &&
        geometry.alongNM >= -1 &&
        (onGround || (Number.isFinite(altitude) && altitude <= LANDING_MAX_ALT_FT))
    ) {
        return APPROACH_STAGES.LANDED;
    }
    if (!geometry.established) {
        // Inside the wider corridor and already inside the handoff distance:
        // this is an arrival being handed over, and it never flew the chart's
        // own 5 degree line (see ESTABLISHED_CORRIDOR_DEG).
        if (geometry.inCorridor && geometry.alongNM <= HANDOFF_NM) return APPROACH_STAGES.HANDOFF;
        return geometry.inCone ? APPROACH_STAGES.CONE : APPROACH_STAGES.NONE;
    }
    return geometry.alongNM <= HANDOFF_NM ? APPROACH_STAGES.HANDOFF : APPROACH_STAGES.ESTABLISHED;
}

/**
 * The arrival test: not climbing, pointed at the runway, and closing it.
 *
 * A missing heading, fpm or closure is treated as "no evidence either way" - a
 * feed without those fields still gets the alert - but each one that IS known
 * can veto the alert on its own. `closureKt` comes from closingRateKt(); the
 * third argument is optional so the wording tests can drive the direction test
 * on its own.
 */
export function looksLikeArrival(record, inboundCourse, closureKt) {
    const fpm = finiteOrNaN(record && record.fpm);
    if (Number.isFinite(fpm) && fpm > CONE_MAX_CLIMB_FPM) return false;
    const off = headingDifference(record && record.heading, inboundCourse);
    if (off !== null && off > APPROACH_MAX_HEADING_OFF_DEG) return false;
    const closing = finiteOrNaN(closureKt);
    if (Number.isFinite(closing) && closing < CLOSING_MIN_KT) return false;
    return true;
}

/** Ground speed when the feed has it, otherwise the generic speed. */
export function speedOf(record) {
    const ground = finiteOrNaN(record && record.groundSpeed);
    if (Number.isFinite(ground)) return ground;
    return finiteOrNaN(record && record.speed);
}

/**
 * How fast the range to `line`'s threshold is shrinking, in knots. Positive is
 * approaching, negative receding, about zero is crossing the final.
 *
 * This is the velocity component along the line joining the aircraft to the
 * threshold, so it needs no history and no clock: speed * cos(track - bearing).
 * Returns NaN when the feed does not say (no speed, no track, or the aircraft is
 * already on top of the threshold), which callers treat as "no evidence".
 */
export function closingRateKt(record, line, x, y) {
    if (!line) return NaN;
    const speed = speedOf(record);
    const track = finiteOrNaN(record && record.heading);
    if (!Number.isFinite(speed) || !Number.isFinite(track)) return NaN;
    const dx = Number(line.tx) - Number(x);
    // The map's y axis points south, so the north component is y - ty.
    const dy = Number(y) - Number(line.ty);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return NaN;
    if (Math.hypot(dx, dy) / NM_TO_UNITS < MIN_CLOSURE_RANGE_NM) return NaN;
    const bearing = (Math.atan2(dx, dy) * 180) / Math.PI;
    return speed * Math.cos(((bearing - track) * Math.PI) / 180);
}

/**
 * The feed, restricted to the aircraft genuinely arriving at one of `fields`.
 *
 * `lookup` maps a filed `arriving` value ("IRFD" or "Greater Rockford") to a
 * field of this build, or '' when the build has no such airport. An aircraft
 * with no plan, or with a destination `lookup` cannot resolve, is KEPT: "no
 * plan" is not evidence that it is bound elsewhere, and dropping those would
 * hide every VFR arrival. Only a plan that names a field this build knows, and
 * that is not one of ours, is dropped.
 */
export function arrivalsForFields(feed, fields, lookup) {
    const wanted = new Set((Array.isArray(fields) ? fields : [fields]).filter(Boolean).map(code => String(code).toUpperCase()));
    const out = {};
    const resolve = typeof lookup === 'function' ? lookup : () => '';
    for (const id of Object.keys(feed && typeof feed === 'object' ? feed : {})) {
        const record = feed[id];
        const plan = record && record.flightPlan;
        const filed = plan && plan.arriving ? String(resolve(plan.arriving) || '').toUpperCase() : '';
        if (filed && wanted.size && !wanted.has(filed)) continue;
        out[id] = record;
    }
    return out;
}

/**
 * Follows every aircraft across the four stages and reports each aircraft's
 * stage once.
 *
 * Rules that keep a busy scope readable:
 *   - an aircraft is only reported when its stage RISES, so a target parked on
 *     the localizer does not repeat itself every poll;
 *   - a target that leaves the feed, or leaves the cone, forgets its stage: a
 *     go-around that comes back is a new approach and gets heard again;
 *   - after a go-around the aircraft is LOCKED out of the arrival stages while
 *     it stays in the corridor, so correcting the go-around cannot announce
 *     "established" again and again; leaving the corridor releases the lock;
 *   - the first update after setActive() only SEEDS the state - switching the
 *     alerts on must not announce every aircraft already on final;
 *   - one aircraft is tracked on one runway at a time (the cone it is closest
 *     to), so parallel runways cannot double-report.
 *
 * @returns {{ setActive: Function, isActive: Function, reset: Function,
 *             update: Function, snapshot: Function }}
 */
export function createApproachWatcher() {
    let active = false;
    let seeding = false;
    /** id -> { key, stage } */
    let state = new Map();

    function eventsFor(stage) {
        switch (stage) {
            case APPROACH_STAGES.CONE: return 'cone';
            case APPROACH_STAGES.ESTABLISHED: return 'established';
            case APPROACH_STAGES.HANDOFF: return 'handoff';
            case APPROACH_STAGES.LANDED: return 'landed';
            default: return null;
        }
    }

    return {
        setActive(next) {
            const wanted = !!next;
            if (wanted === active) return;
            active = wanted;
            state = new Map();
            seeding = wanted;
        },

        isActive() {
            return active;
        },

        reset() {
            state = new Map();
            seeding = active;
        },

        /**
         * One poll.
         *
         * @param {object} feed   data.php map: id -> { position, altitude, heading, fpm, isOnGround }
         * @param {Array}  lines  [{ key, icao, rwy, inbound, line }] (src/approachLine.js lines)
         * @returns {{ cone: Array, established: Array, handoff: Array, landed: Array, goAround: Array }}
         *          each entry: { id, icao, rwy, alongNM, perpNM, stage }; a
         *          go-around also carries the height rise in riseFt
         */
        update(feed, lines) {
            const events = { cone: [], established: [], handoff: [], landed: [], goAround: [] };
            if (!active) return events;
            const list = (Array.isArray(lines) ? lines : []).filter(entry => entry && entry.line);
            const aircraft = feed && typeof feed === 'object' ? feed : {};
            const present = new Set();

            for (const id of Object.keys(aircraft)) {
                const record = aircraft[id];
                const position = record && record.position;
                if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
                present.add(id);
                const previousBefore = state.get(id);
                const altitude = finiteOrNaN(record && record.altitude);

                const x = position.x / FEED_POSITION_DIVISOR;
                const y = position.y / FEED_POSITION_DIVISOR;

                // Every line, so a landing can be recognised outside the narrow
                // tip of the cone as well; then the nearest one wins.
                let best = null;
                for (const entry of list) {
                    const geometry = approachGeometry(entry.line, x, y);
                    if (!geometry) continue;
                    const reachable = geometry.inCone
                        || geometry.inCorridor
                        || (geometry.absPerpNM <= LANDING_PERP_NM && geometry.alongNM >= -1 && geometry.alongNM <= LANDING_NM);
                    if (!reachable) continue;
                    if (!best || geometry.absPerpNM < best.geometry.absPerpNM) best = { entry, geometry };
                }

                if (!best) {
                    // A final that turns away while climbing is a go-around even
                    // though it has left the drawn corridor. Without this the
                    // controller only saw the stage quietly disappear. The test
                    // is the rise above the lowest altitude, not the climb rate:
                    // a short +300 ft correction is enough.
                    const riseFt = previousBefore && previousBefore.hasMinAltitude
                        && Number.isFinite(altitude)
                        ? altitude - previousBefore.minAltitude : NaN;
                    if (!seeding && previousBefore
                        && previousBefore.stage >= APPROACH_STAGES.CONE
                        && Number.isFinite(riseFt) && riseFt >= GO_AROUND_MIN_RISE_FT) {
                        events.goAround.push({
                            id,
                            icao: previousBefore.icao,
                            rwy: previousBefore.rwy,
                            alongNM: previousBefore.alongNM,
                            perpNM: previousBefore.perpNM,
                            riseFt,
                            stage: 'GO_AROUND',
                        });
                    }
                    state.delete(id);
                    continue;
                }

                const { entry, geometry } = best;
                // The one test geometry cannot make: is it flying an approach,
                // or just sitting on / crossing the extended centreline? See
                // the header - this is what used to hand a takeoff off to
                // Tower and to call every crossing traffic an arrival.
                const closureKt = closingRateKt(record, entry.line, x, y);
                let previous = state.get(id);
                if (!previous || previous.key !== entry.key) {
                    previous = { key: entry.key, stage: APPROACH_STAGES.NONE };
                    state.set(id, previous);
                }
                // After a go-around the aircraft stays in the corridor while the
                // crew corrects it. It must not be announced as established
                // again. The lock clears only when it leaves the corridor (the
                // state is then deleted) and comes back for a new approach.
                if (previous.goAround) continue;
                // Detect the reversal before the stage machine can call this a
                // normal NONE (a climbing aircraft no longer looks like an
                // arrival) and before it can repeat the previous handoff.
                if (previous.stage >= APPROACH_STAGES.CONE
                    && Number.isFinite(altitude)) {
                    if (!previous.hasMinAltitude || altitude < previous.minAltitude) {
                        previous.minAltitude = altitude;
                        previous.hasMinAltitude = true;
                    }
                    const riseFt = altitude - previous.minAltitude;
                    if (!seeding && riseFt >= GO_AROUND_MIN_RISE_FT) {
                        events.goAround.push({
                            id,
                            icao: entry.icao,
                            rwy: entry.rwy,
                            alongNM: geometry.alongNM,
                            perpNM: geometry.perpNM,
                            riseFt,
                            stage: 'GO_AROUND',
                        });
                        previous.stage = APPROACH_STAGES.NONE;
                        previous.goAround = true;
                        previous.hasMinAltitude = false;
                        continue;
                    }
                }

                previous.icao = entry.icao;
                previous.rwy = entry.rwy;
                previous.alongNM = geometry.alongNM;
                previous.perpNM = geometry.perpNM;
                let stage = stageFor(record, geometry);
                // Every stage except the touchdown has to look like an arrival
                // (see the header): climbing, pointing away from the runway or
                // not closing it means this is not an approach.
                if (stage !== APPROACH_STAGES.LANDED && !looksLikeArrival(record, entry.inbound, closureKt)) {
                    stage = APPROACH_STAGES.NONE;
                }
                // ...and a touchdown is only a touchdown for an aircraft that was
                // seen on the approach. Without this every aircraft taxiing
                // across the runway end at the threshold got a "landing" card.
                if (stage === APPROACH_STAGES.LANDED && previous.stage < APPROACH_STAGES.CONE) {
                    stage = APPROACH_STAGES.NONE;
                }
                // Nothing is reported from on the ground before the landing
                // window - a taxiing aircraft on the centreline is not an arrival.
                if (record && record.isOnGround && stage < APPROACH_STAGES.LANDED) {
                    stage = APPROACH_STAGES.NONE;
                }
                if (stage <= previous.stage) continue;
                previous.stage = stage;
                if (stage >= APPROACH_STAGES.CONE && !previous.hasMinAltitude
                    && Number.isFinite(altitude)) {
                    previous.minAltitude = altitude;
                    previous.hasMinAltitude = true;
                }

                const kind = eventsFor(stage);
                if (!kind || seeding) continue;
                events[kind].push({
                    id,
                    icao: entry.icao,
                    rwy: entry.rwy,
                    alongNM: geometry.alongNM,
                    perpNM: geometry.perpNM,
                    closingKt: closureKt,
                    stage,
                });
            }

            // Aircraft that left the feed forget their stage, so the same
            // callsign re-appearing later is a fresh approach.
            for (const id of [...state.keys()]) {
                if (!present.has(id)) state.delete(id);
            }
            seeding = false;
            return events;
        },

        /** id -> { key, stage }, diagnostics/tests only. */
        snapshot() {
            return new Map(state);
        },
    };
}
