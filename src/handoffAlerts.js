// ATASOFT: the surface handoffs - "contact Tower", "contact Ground", "contact
// Centre" - detected from how the aircraft actually moves.
//
// WHAT IT IS
// ----------
// Three moments a controller on the ground side of the field cannot see on a
// scope full of tags, and each one is a handoff:
//
//   TOWER   an aircraft that was taxiing HAS STOPPED at the holding point right
//           next to the runway: it is ready, "advise contact Tower";
//   GROUND  an aircraft that LANDED has LEFT THE RUNWAY: "advise contact Ground";
//   CENTRE  an aircraft that DEPARTED has climbed through 1500 ft: "advise
//           contact Centre".
//
// Each one is derived from the feed only (position, altitude, ground speed,
// isOnGround) plus the drawn approach line of each runway, which already knows
// where the threshold is and which way the runway runs. No extra data source, no
// assumption about taxiways.
//
// WHY "STOPPED" NEEDS A "WAS MOVING"
// ----------------------------------
// Every parked aircraft is stopped, all day, at the apron and at the gate. The
// alert is only useful for the aircraft that was rolling and just held short, so
// the watcher requires a previous ground speed above TAXI_GS_KT and a distance
// to the threshold inside HOLD_SHORT_NM. An apron it is not.
//
// WHY "LEFT THE RUNWAY" IS A LATERAL TEST
// ---------------------------------------
// There is no runway polygon in this build, only the approach line: threshold
// plus the OUTBOUND direction, so the runway itself lies BEHIND the threshold
// (negative along-track). An aircraft inside RUNWAY_PERP_NM of that line and
// behind the threshold is on the runway; once it turns off, its lateral offset
// grows and it is "vacated". Straight-line rollouts to the far end therefore do
// not fire until the aircraft actually turns off, which is the right moment.
//
// WHAT IS PURE
// ------------
// Everything. No DOM, no audio, no clock: the watcher is driven by polling it,
// so tools/verify-handoff-alerts.mjs can replay a whole landing and departure in
// Node at whatever speed it likes.

/** Feed position units -> world map units (data.php/main.js). */
export const FEED_POSITION_DIVISOR = 100;
/** World map units per nautical mile. */
export const NM_TO_UNITS = 3307.14286 / 100;

/** Ground speed (kt) at or below which an aircraft counts as stopped. */
export const STOPPED_GS_KT = 2;
/** ...and above which it counts as taxiing, so "stopped" means something. */
export const TAXI_GS_KT = 8;
/** How close to the threshold a stopped aircraft must be to be at the hold. */
export const HOLD_SHORT_NM = 0.9;
/** Lateral tolerance for "on the runway" (0.06 NM is about 110 m either side). */
export const RUNWAY_PERP_NM = 0.06;
/** How far behind the threshold the runway can run (the longest field here). */
export const RUNWAY_LENGTH_NM = 2;
/** The departure handoff level. */
export const DEPARTURE_HANDOFF_FT = 1500;

const toNumber = (value) => {
    if (value === null || value === undefined || value === '') return NaN;
    const number = Number(value);
    return Number.isFinite(number) ? number : NaN;
};

/** Ground speed when the feed has it, otherwise the generic speed. */
export function speedOf(record) {
    const ground = toNumber(record && record.groundSpeed);
    if (Number.isFinite(ground)) return ground;
    return toNumber(record && record.speed);
}

/** Distance from a point to a runway threshold, in NM (world units in). */
export function thresholdDistanceNM(line, x, y) {
    if (!line) return Infinity;
    const dx = Number(x) - Number(line.tx);
    const dy = Number(y) - Number(line.ty);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return Infinity;
    return Math.hypot(dx, dy) / NM_TO_UNITS;
}

/** Along-track distance (NM, positive = out on final) and lateral offset. */
export function runwayOffsets(line, x, y) {
    if (!line) return null;
    const dx = Number(x) - Number(line.tx);
    const dy = Number(y) - Number(line.ty);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    return {
        alongNM: (dx * line.dirX + dy * line.dirY) / NM_TO_UNITS,
        perpNM: (dx * -line.dirY + dy * line.dirX) / NM_TO_UNITS,
    };
}

/**
 * Is this (ground) aircraft ON the runway? Behind the threshold, inside the
 * lateral tolerance, and not so far back that the line has walked off the field.
 */
export function isOnRunway(line, x, y) {
    const offsets = runwayOffsets(line, x, y);
    if (!offsets) return false;
    return Math.abs(offsets.perpNM) <= RUNWAY_PERP_NM
        && offsets.alongNM <= 0.15
        && offsets.alongNM >= -RUNWAY_LENGTH_NM;
}

/**
 * Follows every aircraft and reports the three handoffs once each.
 *
 * State per aircraft: on the runway or not, was it rolling, has this stop / this
 * vacating / this departure already been announced. Leaving the feed forgets the
 * aircraft, so a callsign reused later starts clean.
 *
 * @returns {{ setActive: Function, isActive: Function, reset: Function,
 *             update: Function, snapshot: Function }}
 */
export function createHandoffWatcher() {
    let active = false;
    let seeding = false;
    /** id -> { onRunway, wasRolling, seenOnGround, stopped, vacated, departed } */
    let state = new Map();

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
         * @param {object} feed  data.php map
         * @param {Array}  lines [{ key, icao, rwy, line }]
         * @returns {{ tower: Array, ground: Array, centre: Array }}
         *          each entry: { id, icao, rwy, gs, altitude }
         */
        update(feed, lines) {
            const events = { tower: [], ground: [], centre: [] };
            if (!active) return events;
            const list = (Array.isArray(lines) ? lines : []).filter(entry => entry && entry.line);
            const aircraft = feed && typeof feed === 'object' ? feed : {};
            const present = new Set();

            for (const id of Object.keys(aircraft)) {
                const record = aircraft[id];
                const position = record && record.position;
                if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;
                present.add(id);

                const x = position.x / FEED_POSITION_DIVISOR;
                const y = position.y / FEED_POSITION_DIVISOR;
                const gs = speedOf(record);
                const onGround = !!record.isOnGround;
                const altitude = toNumber(record.altitude);

                // The aircraft's own runway: the line it is closest to. For a
                // taxiing aircraft that is simply the nearest runway of the
                // field, which is what the "near the runway" test needs.
                let nearest = null;
                for (const entry of list) {
                    const offsets = runwayOffsets(entry.line, x, y);
                    if (!offsets) continue;
                    const distance = Math.hypot(offsets.alongNM, offsets.perpNM);
                    if (!nearest || distance < nearest.distance) {
                        nearest = { entry, offsets, distance };
                    }
                }

                const onRunway = onGround && nearest ? isOnRunway(nearest.entry.line, x, y) : false;
                const nearThreshold = nearest ? thresholdDistanceNM(nearest.entry.line, x, y) : Infinity;

                let row = state.get(id);
                if (!row) {
                    row = {
                        onRunway: false,
                        wasRolling: false,
                        seenOnGround: false,
                        stopped: false,
                        vacated: false,
                        departed: false,
                    };
                    state.set(id, row);
                }

                // --- on the runway / just landed -------------------------------
                const wasOnRunway = row.onRunway;
                row.onRunway = onRunway;
                if (onRunway) {
                    row.vacated = false;
                    row.departed = false;
                }

                // --- ground: stopped at the holding point ----------------------
                const rolling = onGround && Number.isFinite(gs) && gs > TAXI_GS_KT;
                const stoppedNow = onGround && Number.isFinite(gs) && gs <= STOPPED_GS_KT;
                if (!onGround || rolling) row.stopped = false;
                if (
                    !seeding && onGround && !onRunway && stoppedNow && row.wasRolling
                    && !row.stopped && nearThreshold <= HOLD_SHORT_NM && nearest
                ) {
                    row.stopped = true;
                    events.tower.push({
                        id,
                        icao: nearest.entry.icao,
                        rwy: nearest.entry.rwy,
                        gs,
                        distanceNM: nearThreshold,
                        altitude,
                    });
                }
                row.wasRolling = rolling;

                // --- ground: vacated the runway after landing ------------------
                if (!seeding && onGround && wasOnRunway && !onRunway && !row.vacated && nearest) {
                    row.vacated = true;
                    events.ground.push({
                        id,
                        icao: nearest.entry.icao,
                        rwy: nearest.entry.rwy,
                        gs,
                        altitude,
                    });
                }

                // --- tower: departure through 1500 ft --------------------------
                if (onGround) {
                    row.seenOnGround = true;
                    row.departed = false;
                }
                if (
                    !seeding && !onGround && row.seenOnGround && !row.departed
                    && Number.isFinite(altitude) && altitude >= DEPARTURE_HANDOFF_FT && nearest
                ) {
                    row.departed = true;
                    events.centre.push({
                        id,
                        icao: nearest.entry.icao,
                        rwy: nearest.entry.rwy,
                        gs,
                        altitude,
                    });
                }
            }

            for (const id of [...state.keys()]) {
                if (!present.has(id)) state.delete(id);
            }
            seeding = false;
            return events;
        },

        /** id -> row, diagnostics/tests only. */
        snapshot() {
            return new Map(state);
        },
    };
}
