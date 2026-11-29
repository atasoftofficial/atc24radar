// ATASOFT: scope alerts - short synthesized tones and airspace marking.
//
// WHAT THIS IS
// ------------
// Three things a controller wants to hear without staring at the scope:
//   - the ATIS letter of the airport he is working has changed ('atis');
//   - an aircraft has entered the airspace he is working as a CENTRE
//     controller ('enter');
//   - an aircraft has left it ('exit').
//
// WHY THE SOUND IS SYNTHESIZED
// ----------------------------
// There is no audio file to load, cache-bust or ship: the tones are built with
// the Web Audio API from two oscillators each. A chime is a UI signal, not a
// recording - it must be instant, identical on every device and audible next to
// the existing voice alerts without competing with them. Distinct shapes so the
// three events can be told apart with the screen out of sight: ATIS is two even
// notes, entry rises, exit falls.
//
// WHY THE AIRSPACE IS NOT A CIRCLE ANY MORE
// -----------------------------------------
// It used to be a radius around the selected airport's map point, because this
// project has no sector polygon data - the same approximation Centre Mode
// used. On a busy scope that fired "entered the airspace" for traffic nowhere
// near the sector the chart draws. The boundary now comes from src/airspace.js:
// the drawn chart lines around the airport, closed into a real polygon, with
// the Settings radius only capping rays that run off the sheet. This module
// stays free of that geometry - the caller passes a `contains(x, y)` test with
// the geometry - so it stays pure and testable in Node.
//
// WHAT IS PURE
// ------------
// The watcher and the position lookup are plain functions with no DOM and no
// audio, so tools/verify-scope-alerts.mjs can test the transitions in Node. Only
// playScopeChime() touches a browser API, and it returns false where there is
// none.

/** Settings -> Alerts & Audio -> Airspace Radius (NM). */
export const SCOPE_ALERT_DEFAULT_RADIUS_NM = 40;

/**
 * Settings -> Alerts & Audio -> My Position. '' means "ask the online ATC
 * list" - the default, and the only mode that was possible before.
 */
export const SCOPE_MANUAL_POSITIONS = ['TWR', 'APP', 'CTR', 'GND', 'DEL'];

/**
 * The position used when a name is set but the online ATC list does not list it
 * at this field (yet): a centre is the widest claim, and the ONE card that says
 * so is shown once per name+field, so it can never be a hidden assumption.
 * Without it a name the list has not caught up with - a freshly claimed
 * position, a list outage, a test name - left the scope completely silent,
 * which is exactly the "an aircraft left ITKO and nothing happened" report.
 */
export const SCOPE_ASSUMED_POSITION = 'CTR';

const STORAGE_KEYS = {
    toasts: 'atasoft_scope_toasts',
    atisChime: 'atasoft_scope_atis_chime',
    airspaceChime: 'atasoft_scope_airspace_chime',
    radiusNM: 'atasoft_scope_airspace_radius_nm',
    atcPosition: 'atasoft_atc_position',
};

/**
 * Sensible defaults: the pop-up cards and both chimes on, 40 NM airspace
 * (Centre Mode's radius). Every one of them is silent for a name that holds no
 * position on the online ATC list, which is what makes "on by default" safe.
 */
export function defaultScopeAlertSettings() {
    return {
        toasts: true,
        atisChime: true,
        airspaceChime: true,
        radiusNM: SCOPE_ALERT_DEFAULT_RADIUS_NM,
        atcPosition: '',
    };
}

/** A stored position is only kept when it is one this app knows. */
function normalisePosition(value) {
    const position = String(value || '').trim().toUpperCase();
    return SCOPE_MANUAL_POSITIONS.includes(position) ? position : '';
}

/**
 * Which positions the scope alerts should treat as this controller's.
 *
 * Order of authority:
 *   1. the online ATC list (the same list the flight board trusts), including
 *      the centre code that publishes a field's airspace;
 *   2. the position chosen in Settings -> My Position;
 *   3. SCOPE_ASSUMED_POSITION when a name is set but the list knows nothing
 *      about it at this field.
 * An empty name holds nothing at all - a visitor's tab stays silent.
 */
export function resolveScopePositions(rosterPositions, manualPosition, name) {
    const roster = Array.isArray(rosterPositions)
        ? rosterPositions.map(p => String(p || '').trim().toUpperCase()).filter(Boolean)
        : [];
    if (roster.length) return roster;
    if (!String(name || '').trim()) return [];
    const manual = normalisePosition(manualPosition);
    return manual ? [manual] : [SCOPE_ASSUMED_POSITION];
}

/**
 * Reads the saved settings. A missing or unreadable localStorage (private
 * mode, file://) yields the defaults rather than an exception - the radar must
 * never refuse to start over a chime preference.
 */
export function loadScopeAlertSettings(storage) {
    const settings = defaultScopeAlertSettings();
    const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return settings;
    try {
        const toasts = store.getItem(STORAGE_KEYS.toasts);
        if (toasts !== null) settings.toasts = toasts === 'true';
        const atis = store.getItem(STORAGE_KEYS.atisChime);
        if (atis !== null) settings.atisChime = atis === 'true';
        const airspace = store.getItem(STORAGE_KEYS.airspaceChime);
        if (airspace !== null) settings.airspaceChime = airspace === 'true';
        const radius = parseInt(store.getItem(STORAGE_KEYS.radiusNM), 10);
        if (Number.isFinite(radius) && radius >= 5 && radius <= 200) settings.radiusNM = radius;
        settings.atcPosition = normalisePosition(store.getItem(STORAGE_KEYS.atcPosition));
    } catch (_) {
        // Unreadable storage: keep the defaults.
    }
    return settings;
}

export function saveScopeAlertSettings(settings, storage) {
    const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    try {
        store.setItem(STORAGE_KEYS.toasts, String(!!settings.toasts));
        store.setItem(STORAGE_KEYS.atisChime, String(!!settings.atisChime));
        store.setItem(STORAGE_KEYS.airspaceChime, String(!!settings.airspaceChime));
        store.setItem(STORAGE_KEYS.radiusNM, String(parseInt(settings.radiusNM, 10) || SCOPE_ALERT_DEFAULT_RADIUS_NM));
        store.setItem(STORAGE_KEYS.atcPosition, normalisePosition(settings.atcPosition));
    } catch (_) {
        // Quota/private mode: the setting still applies for this session.
    }
}

/**
 * The CENTRE code that publishes the airspace over a field.
 *
 * The online list does not publish every CTR under the field's own code: the
 * big airspaces are separate stations whose code is the field prefix plus "CC"
 * (IRCC over IRFD, IZCC over IZOL, IPCC over IPPH, ISCC over ISAU/ISCM / ISKP,
 * IBCC over IBTH (Barthelemy - not IBLT), IGCC over IGRV (not tower-only
 * IGAR), ICCC, IOCC ...). A controller
 * working "IZCC" is working the airspace over IZOL - and before this mapping
 * existed, nothing in this app could see that, so the airspace in/out chime and
 * the CTR marks simply never fired for a real centre position.
 *
 * Field codes are four characters starting with I (ITKO, IZOL); the centre code
 * keeps the first two letters. A shared prefix is not enough when two fields
 * share it: IPCC is IPPH's centre (not IPAP's), and IGCC is IGRV's centre (not
 * IGAR's). IPAP has no local CTR, and IGAR is covered by Rockford's IRCC rather
 * than borrowing IGCC. Anything that does not look like a field code returns
 * null, so this can never invent a station.
 */
const CENTRE_CODE_OVERRIDES = {
    IPPH: 'IPCC',
    IGRV: 'IGCC',
    IPAP: null,
    IGAR: 'IRCC',
};

export function centreCodeForField(icao) {
    const code = String(icao || '').trim().toUpperCase();
    if (!/^I[A-Z][A-Z]{2}$/.test(code)) return null;
    if (Object.prototype.hasOwnProperty.call(CENTRE_CODE_OVERRIDES, code)) {
        return CENTRE_CODE_OVERRIDES[code];
    }
    const centre = code.slice(0, 2) + 'CC';
    return centre === code ? null : centre;
}

/**
 * Which positions the given ATC24 name holds at this airport, uppercased.
 *
 * The online ATC list is the only authority on this (it is the same list the
 * board uses to decide who may amend a flight plan), so nothing is guessed from
 * the name itself. Returns [] when the name is empty, not controlling here, or
 * the list has not been fetched yet - and every caller treats that as "not my
 * position", i.e. no chime.
 */
export function positionsHeldBy(atcData, name, airport) {
    const wanted = String(name || '').trim().toLowerCase();
    const icao = String(airport || '').trim().toUpperCase();
    if (!wanted || !icao || !Array.isArray(atcData)) return [];
    const held = [];
    for (const entry of atcData) {
        if (!entry || typeof entry !== 'object') continue;
        if (String(entry.airport || '').trim().toUpperCase() !== icao) continue;
        if (String(entry.holder || '').trim().toLowerCase() !== wanted) continue;
        const position = String(entry.position || '').trim().toUpperCase();
        if (position && !held.includes(position)) held.push(position);
    }
    return held;
}

/**
 * Positions this name holds over a FIELD - including the centre that publishes
 * that field's airspace (see centreCodeForField). This is the lookup the scope
 * alerts must use: a controller working IZCC controls IZOL's airspace even
 * though the online list never names IZOL for him.
 *
 * A position held under the field's own code still counts, so a field that does
 * publish its own CTR (or a TWR/APP) works exactly as before.
 */
export function positionsHeldForField(atcData, name, field) {
    const held = positionsHeldBy(atcData, name, field);
    const centre = centreCodeForField(field);
    if (centre) {
        for (const position of positionsHeldBy(atcData, name, centre)) {
            if (!held.includes(position)) held.push(position);
        }
    }
    return held;
}

/**
 * Which positions ANYBODY holds at one field, from the same online list.
 *
 * This is how the scope answers "is Tower online at ITKO?": a roster row with a
 * holder is a staffed position, a row with `holder: null` is a claimable - i.e.
 * empty - one. Only the field's own code counts: a tower at IMLR is another
 * field's tower, however close, and a CTR published under the centre code
 * (IOCC) is not a tower at all.
 *
 * Returns [] for an empty/unreadable list; callers must read that as "unknown",
 * never as "nobody is online" (see dutyPositionsFor).
 */
export function staffedPositionsAt(atcData, field) {
    const icao = String(field || '').trim().toUpperCase();
    if (!icao || !Array.isArray(atcData)) return [];
    const staffed = [];
    for (const entry of atcData) {
        if (!entry || typeof entry !== 'object') continue;
        if (String(entry.airport || '').trim().toUpperCase() !== icao) continue;
        if (!String(entry.holder || '').trim()) continue;
        const position = String(entry.position || '').trim().toUpperCase();
        if (position && !staffed.includes(position)) staffed.push(position);
    }
    return staffed;
}

/**
 * The positions a controller is effectively ON DUTY for at one field.
 *
 * A centre controller owns the field when nobody below him is online, and a
 * tower controller owns Ground when Ground is offline. That is how a real
 * roster works: with Tower, Approach and Ground unstaffed, ITKO_CTR is the one
 * who keeps the finals, clears the landing and taxis the aircraft. Before this,
 * a CTR heard his airspace and his finals but NOT the surface advisories - the
 * holding point, the vacated runway - so the aircraft waiting at the hold sat
 * there with nobody told. A TWR also heard nothing about an offline Ground, so
 * a landing could vacate onto a frequency nobody was working.
 *
 * RULES
 *   - a CTR covers an unstaffed APP, then an unstaffed TWR. When the CTR is
 *     covering Tower it also covers an unstaffed Ground; when somebody else
 *     holds Tower, that Tower covers Ground instead (no duplicate jobs);
 *   - a TWR covers an unstaffed Ground;
 *   - a position somebody ELSE holds is never absorbed;
 *   - `staffed` is the list of positions other people hold at the field. `null`
 *     / `undefined` means the roster has NOT been fetched - which is not
 *     evidence that Tower is offline, so nothing is absorbed in that case;
 *     an empty array means "the list is known and empty" and does absorb.
 *
 * @param {string[]} held      positions this controller holds at the field
 * @param {string[]|Set|null} staffed  positions anybody holds at the field
 * @returns {{ positions: string[], acting: string[] }} `acting` = the positions
 *          taken over from somebody who is offline
 */
export function dutyPositionsFor(held, staffed) {
    const positions = (Array.isArray(held) ? held : [])
        .map(position => String(position || '').trim().toUpperCase())
        .filter(Boolean);
    const acting = [];

    if (staffed === null || staffed === undefined) return { positions, acting };
    const staffedSet = new Set((staffed instanceof Set ? [...staffed] : (Array.isArray(staffed) ? staffed : []))
        .map(position => String(position || '').trim().toUpperCase())
        .filter(Boolean));
    const has = (position) => positions.includes(position) || staffedSet.has(position);
    const absorb = (position) => {
        if (has(position)) return;
        positions.push(position);
        acting.push(position);
    };

    // A centre owns the approach when nobody else is working it. Tower is the
    // next job down; if Tower is covered by somebody else, that Tower owns
    // Ground, so the centre does not duplicate it.
    if (positions.includes('CTR')) {
        absorb('APP');
        if (!has('TWR')) absorb('TWR');
    }
    // A Tower (held or covered by the centre) owns an unstaffed Ground.
    if (positions.includes('TWR')) absorb('GND');
    return { positions, acting };
}

/**
 * Which field's airspace an aircraft has just flown INTO, so the exit card can
 * name the frequency to hand it off to.
 *
 * `fields` is one entry per airport the map draws: { code, x, y, contains? }
 * (x/y = the field's map point, contains = the drawn-sector test from
 * src/airspace.js). No geometry is imported here: the caller passes the zones
 * in, which keeps this testable in Node and keeps the module free of the DOM.
 *
 * The rules, in order:
 *   1. the field the aircraft just left is never the answer;
 *   2. two fields worked by the SAME station are one controller's airspace -
 *      crossing between them is not a handoff, so those are skipped instead of
 *      naming a frequency the controller would be handing to himself. `groupOf`
 *      is how the caller states that grouping (main.js passes the chart's own
 *      field -> station table, where IMLR/GARRY/BOLTIC are all worked by IRFD);
 *      the default is the centre code from centreCodeForField();
 *   3. a field whose DRAWN sector contains the aircraft wins, the one whose
 *      boundary is CLOSEST first - an aircraft that has just crossed a line is
 *      a short way inside the sector it entered, and comparing distances to
 *      the fields themselves could name a sector on the far side of the scope
 *      (the polygons overlap);
 *   4. otherwise the nearest field AHEAD of the aircraft (within `limitUnits`)
 *      is used: the polygons are approximations, so a just-crossed boundary can
 *      leave the aircraft in the gap between two of them - and a field it is
 *      flying away from is not where it is going. Without a `heading` the
 *      direction cannot be judged and every field within range is a candidate.
 *
 * Returns { code, inside, distance } or null when nothing can be named (an
 * aircraft heading out over open water, a scope whose chart has not loaded).
 * Pure - tested by tools/verify-scope-alerts.mjs.
 */
export function pickOutboundField({ x, y, ownField, heading = NaN, fields, limitUnits = Infinity, groupOf = null } = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const own = String(ownField || '').trim().toUpperCase();
    const group = typeof groupOf === 'function' ? groupOf : centreCodeForField;
    const ownGroup = own ? group(own) : null;
    const candidates = [];

    for (const entry of Array.isArray(fields) ? fields : []) {
        if (!entry || !entry.code) continue;
        const code = String(entry.code).trim().toUpperCase();
        if (!code || code === own) continue;
        if (ownGroup && group(code) === ownGroup) continue;
        const fx = Number(entry.x);
        const fy = Number(entry.y);
        if (!Number.isFinite(fx) || !Number.isFinite(fy)) continue;
        candidates.push({
            code,
            distance: Math.hypot(x - fx, y - fy),
            inside: typeof entry.contains === 'function' ? !!entry.contains(x, y) : false,
            bearing: (Math.atan2(fx - x, y - fy) * 180) / Math.PI,
            edge: typeof entry.edgeDistance === 'function'
                ? Number(entry.edgeDistance(x, y))
                : NaN,
        });
    }
    if (!candidates.length) return null;

    // Closest to its own BOUNDARY first: the sectors overlap (each is ray-cast
    // out to the nearest drawn line), so "inside" alone can name a sector on the
    // far side of the scope. The aircraft that has just crossed a line is a few
    // hundred metres inside the sector it entered.
    const ranked = (a, b) => {
        const ea = Number.isFinite(a.edge) ? a.edge : Infinity;
        const eb = Number.isFinite(b.edge) ? b.edge : Infinity;
        return ea === eb ? a.distance - b.distance : ea - eb;
    };

    const inside = candidates.filter(c => c.inside).sort(ranked);
    if (inside.length) {
        return { code: inside[0].code, inside: true, distance: inside[0].distance };
    }

    const hdg = Number(heading);
    const near = candidates
        .filter(c => !(c.distance > limitUnits))
        .filter((c) => {
            if (!Number.isFinite(hdg)) return true;
            const off = Math.abs((((c.bearing - hdg) % 360) + 540) % 360 - 180);
            return off <= 100; // not behind the aircraft
        })
        .sort(ranked);
    return near.length ? { code: near[0].code, inside: false, distance: near[0].distance } : null;
}

/**
 * The clock position of `other` as seen from the flight deck of `own`, in the
 * radar's own convention: 12 o'clock straight ahead, 3 right, 9 left.
 *
 * Emergency/traffic wording needs this: "conflict at 2 o'clock, 1.2 NM" is what
 * a controller can act on at a glance, while "0.4 NM apart" says nothing about
 * WHERE to look. `own` needs `posX`, `posY` and `hdg` (degrees, 0 = north); the
 * map's y axis points south, which is why the bearing uses -dy.
 *
 * Returns 1..12. Pure maths, no DOM - tested by tools/verify-scope-alerts.mjs.
 */
export function clockPosition(own, other) {
    if (!own || !other) return null;
    const x1 = Number(own.posX), y1 = Number(own.posY);
    const x2 = Number(other.posX), y2 = Number(other.posY);
    const heading = Number(own.hdg);
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return null;
    // y1 - y2 (not -(y2 - y1)): the latter is -0 when the two positions are
    // identical, and atan2(0, -0) is 180 deg, which put a target on top of the
    // aircraft at 6 o'clock instead of straight ahead.
    const bearing = (Math.atan2(x2 - x1, y1 - y2) * 180) / Math.PI;
    const relative = (((bearing - (Number.isFinite(heading) ? heading : 0)) % 360) + 360) % 360;
    const sector = Math.round(relative / 30) % 12;
    return sector === 0 ? 12 : sector;
}

/**
 * Splits one batch of entering aircraft into the ones already in an emergency
 * and the routine ones, so the caller can raise a red urgent card for the first
 * group and the ordinary green one for the second. Kept pure (the predicate is
 * passed in) so "an emergency is never treated as a routine arrival" is a
 * tested rule rather than a detail of the render code.
 */
export function splitEmergencyEntries(ids, isEmergency) {
    const emergencies = [];
    const routine = [];
    for (const id of Array.isArray(ids) ? ids : []) {
        if (typeof isEmergency === 'function' && isEmergency(id)) emergencies.push(id);
        else routine.push(id);
    }
    return { emergencies, routine };
}

/**
 * Tracks which aircraft are inside the airspace circle and reports the
 * crossings, exactly once each.
 *
 * Two rules learned from a live scope:
 *   - a crossing is only reported for an aircraft that is in the feed on both
 *     sides of the transition. An aircraft that simply disappears (landed, left
 *     the server) must not sound an "exit" - it did not leave the airspace, it
 *     left the network;
 *   - switching the position or the radius on does not fire a burst for
 *     everything already inside. The first update after activation seeds the
 *     set silently, and only later crossings are reported.
 *
 * update(aircraft, { cx, cy, radiusUnits, contains }) -> { entered: [id], exited: [id] }
 * `aircraft` is the data.php map (position.x/position.y in feed units, i.e.
 * world map units * 100), `cx`/`cy` the airspace centre in world map units.
 * `contains(x, y)` is the airspace test in the same units (the chart polygon
 * from src/airspace.js); without it the old circle is used, so nothing breaks
 * if a caller has not been updated.
 */
export function createAirspaceWatcher() {
    let inside = new Set();
    let active = false;
    let seedPending = false;
    let geometryKey = null;

    return {
        /** Turns the watcher on/off. Off forgets the scope, so re-arming is quiet. */
        setActive(next) {
            const wanted = !!next;
            if (wanted === active) return;
            active = wanted;
            inside = new Set();
            seedPending = wanted;
        },

        isActive() {
            return active;
        },

        update(aircraft, geometry) {
            const entered = [];
            const exited = [];
            if (!active) {
                return { entered, exited };
            }

            // A DIFFERENT airspace is a different question: the first poll of a
            // page (or the one before the chart has finished loading) can be the
            // 40 NM circle, and the next the drawn sector, which is smaller -
            // that switch used to report a dozen "exits" in one cycle for
            // traffic that never moved. Any change of shape, centre or field
            // re-seeds silently; only real crossings after that are reported.
            const nextKey = geometry && geometry.key != null ? String(geometry.key) : '';
            if (nextKey !== geometryKey) {
                geometryKey = nextKey;
                inside = new Set();
                seedPending = active;
            }

            const cx = geometry && Number(geometry.cx);
            const cy = geometry && Number(geometry.cy);
            const radius = geometry && Number(geometry.radiusUnits);
            if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(radius > 0)) {
                // No usable geometry this cycle: keep tracking nothing rather
                // than reporting every aircraft as having left.
                inside = new Set();
                seedPending = active;
                return { entered, exited };
            }

            const feed = aircraft && typeof aircraft === 'object' ? aircraft : {};
            const insideTest = geometry && typeof geometry.contains === 'function'
                ? geometry.contains
                : (x, y) => Math.hypot(x - cx, y - cy) <= radius;
            const present = new Set();
            const nowInside = new Set();

            for (const id of Object.keys(feed)) {
                const record = feed[id];
                const position = record && record.position;
                if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
                    continue;
                }
                present.add(id);
                if (!insideTest(position.x / 100, position.y / 100)) continue;
                nowInside.add(id);
                if (!seedPending && !inside.has(id)) entered.push(id);
            }

            if (!seedPending) {
                for (const id of inside) {
                    if (present.has(id) && !nowInside.has(id)) exited.push(id);
                }
            }

            inside = nowInside;
            seedPending = false;
            return { entered, exited };
        },

        /** Callsigns currently inside - diagnostics/tests only. */
        snapshot() {
            return new Set(inside);
        },
    };
}

// ---------------------------------------------------------------------------
// Chimes
// ---------------------------------------------------------------------------

// Two tones each. ATIS is even (information updates), entry rises (new
// contact), exit falls (contact gone). Traffic is its own thing: two short,
// identical, hard-edged beeps - the "look up now" tap a TCAS makes, deliberately
// unlike the status chimes so it cannot be mistaken for one. 'claim' is the
// only pleasant one: a rising major arpeggio for "the radar is set up for the
// position you just claimed".
const CHIME_SPECS = {
    atis: { tones: [880.0, 1174.7], noteSeconds: 0.17, gain: 0.14, type: 'sine' },
    enter: { tones: [587.3, 880.0], noteSeconds: 0.13, gain: 0.17, type: 'triangle' },
    exit: { tones: [880.0, 587.3], noteSeconds: 0.13, gain: 0.17, type: 'triangle' },
    traffic: { tones: [680.0, 680.0], noteSeconds: 0.075, gapSeconds: 0.075, gain: 0.11, type: 'square' },
    // The radar has just been configured for a position you claimed on ATC24.
    // The one PLEASANT tone of the set - a rising major arpeggio (C-E-G) on a
    // soft sine - because it reports good news ("you are on, the scope is
    // ready"), not something to look up and fix.
    claim: { tones: [523.25, 659.25, 783.99], noteSeconds: 0.14, gapSeconds: 0.01, gain: 0.12, type: 'sine' },
    // An aircraft already in an emergency entering the sector. Not a musical
    // interval and not a status chime: a fast high/low klaxon that is meant to
    // be uncomfortable to ignore, and that cannot be confused with 'enter'.
    emergency: {
        tones: [1046.5, 784.0, 1046.5, 784.0, 1046.5, 784.0],
        noteSeconds: 0.075,
        gapSeconds: 0,
        gain: 0.13,
        type: 'square',
    },
    // An aircraft entered the ILS cone (src/approachAlerts.js). A short low pair
    // that OPENS upward: the arrival is on the localizer, look at the final.
    cone: { tones: [523.25, 698.46], noteSeconds: 0.1, gapSeconds: 0.02, gain: 0.13, type: 'triangle' },
    // The localizer is captured - established on the approach line. Two equal
    // mid notes, a confirmation rather than a call to action.
    approach: { tones: [880.0, 880.0], noteSeconds: 0.09, gapSeconds: 0.1, gain: 0.12, type: 'sine' },
    // "Advise contact Tower": two long notes with the second falling away, the
    // shape a handoff has on a real position.
    handoff: { tones: [1046.5, 880.0], noteSeconds: 0.19, gapSeconds: 0.02, gain: 0.14, type: 'sine' },
    // Down and rolling out. Low and soft - it reports a finished job, not work.
    landed: { tones: [440.0, 392.0], noteSeconds: 0.16, gapSeconds: 0.02, gain: 0.11, type: 'sine' },
    // The position this controller was working is gone from the ATC24 list. The
    // only descending pair in the set that ends LOW, so "you are off" cannot be
    // mistaken for the exit chime (which is the same shape but higher).
    lost: { tones: [659.25, 349.23], noteSeconds: 0.2, gapSeconds: 0.02, gain: 0.15, type: 'sine' },
    // A plan was just FILED to this field (src/fplAlerts.js). Two equal quick
    // taps then a step up - deliberate, unmistakably a paper event rather than
    // an aircraft one: nothing is moving yet, somebody has just sent a strip.
    fpl: { tones: [659.25, 659.25, 880.0], noteSeconds: 0.07, gapSeconds: 0.07, gain: 0.12, type: 'triangle' },
};

let audioContext = null;

function audioEngine() {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioContext) {
        try {
            audioContext = new Ctor();
        } catch (_) {
            return null;
        }
    }
    return audioContext;
}

/**
 * Browsers start an AudioContext suspended until the page has been interacted
 * with, so the first chime of a session would otherwise be silent. main.js
 * calls this from a one-shot pointerdown/keydown listener.
 */
// ATASOFT: one observer for "a chime sounded", so the scope can write down what
// each noise meant (src/soundLog.js) without every caller having to remember to
// log it. It fires only when the sound really started - a muted or silent
// session leaves the log empty instead of full of tones nobody heard.
let chimeListener = null;

/** @param {(kind: string, detail: string) => void | null} listener */
export function setChimeListener(listener) {
    chimeListener = typeof listener === 'function' ? listener : null;
}

export function unlockScopeAudio() {
    const ctx = audioEngine();
    if (!ctx) return;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
    }
}

/**
 * Plays one chime. Returns false when there is no Web Audio (Node, very old
 * browser) or the sound could not be started - callers ignore the result and
 * carry on, because a missing chime must never cost the scope a render.
 */
export function playScopeChime(kind, detail) {
    const spec = CHIME_SPECS[kind];
    if (!spec) return false;
    const ctx = audioEngine();
    if (!ctx) return false;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
    }

    try {
        let at = ctx.currentTime + 0.02;
        for (const frequency of spec.tones) {
            const oscillator = ctx.createOscillator();
            const envelope = ctx.createGain();
            oscillator.type = spec.type;
            oscillator.frequency.setValueAtTime(frequency, at);
            // Ramped, never a step: a square-edged start clicks on small
            // speakers and sounds like a fault rather than a signal.
            envelope.gain.setValueAtTime(0.0001, at);
            envelope.gain.exponentialRampToValueAtTime(spec.gain, at + 0.02);
            envelope.gain.exponentialRampToValueAtTime(0.0001, at + spec.noteSeconds);
            oscillator.connect(envelope);
            envelope.connect(ctx.destination);
            oscillator.start(at);
            oscillator.stop(at + spec.noteSeconds + 0.02);
            at += spec.noteSeconds + (Number(spec.gapSeconds) || 0);
        }
        // The tone is on its way out of the speakers: this is the moment the
        // scope's own log records it (`detail` is what it meant for this
        // event, e.g. the callsigns that crossed).
        if (chimeListener) {
            try {
                chimeListener(kind, detail === undefined || detail === null ? '' : String(detail));
            } catch (_) {}
        }
        return true;
    } catch (_) {
        return false;
    }
}
