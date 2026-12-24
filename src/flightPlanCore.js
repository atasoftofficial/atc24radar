// =====================================================================
// ATASOFT ATC24 Radar - flight plan model (shared by the planner page)
// ---------------------------------------------------------------------
// Everything here is a pure function over data the project already has:
//
//   * the airport records (src/data/AirportInfo.js - runways, names,
//     frequencies),
//   * the real waypoint records (src/data/fixes.js - the same table the
//     radar draws and Centre Mode routes through),
//   * the flight-plan field names the network's own filed feed uses
//     (AWDEV /fpls, re-served by data.php as info.flightPlan: robloxName,
//     callsign, realcallsign, aircraft, flightrules, departing, arriving,
//     route, flightlevel, filedAt).
//
// It holds NO airport table, NO waypoint list and NO aircraft list of its
// own, and NO DOM code - src/flightPlanner.js renders this, and
// tools/verify-flight-planner.mjs tests these functions directly.
//
// THE COMMAND: /createflightplan is the ATC24 Discord slash command a pilot
// runs to file their flight plan. Its parameter names and order are fixed by
// buildCommand() below, which emits exactly the documented order:
//
//   /createflightplan ingamecallsign:xxxx callsign:xxxx aircraft:xxxx
//     flightrules:IFR/VFR departing:<name> arriving:<name>
//     flightlevel:060 ingamename:<roblox name> route:<route>
//
// LIMITATION, stated plainly: the ATC24 wiki documents the flight-plan FORM
// (callsign, aircraft, IFR/VFR, DEP, ARR, route, flight level - three digits,
// e.g. 030) and the fact that pilots file a route as waypoints, "GPS DIRECT"
// or a SID/STAR, but it does not publish a full parser specification for this
// slash command. What IS verified here is the shape above, and that the same
// parameter names appear in the network's own filed-plan feed (departing,
// arriving, flightrules, flightlevel, route, aircraft, callsign). Two things
// a generator must not pretend to know are therefore made explicit instead:
//   1. `airportNameMode` - whether a field wants the full PTFS name
//      (default, as documented and as the example above shows) or the
//      identifier. This build's own feed stores the 4-letter identifier for
//      `departing`/`arriving`, so both are offered and the choice is the
//      pilot's, labelled with where each comes from.
//   2. Multi-word names (e.g. "Greater Rockford") are emitted UNQUOTED, as in
//      the documented example. No quoting scheme is invented for them.
// =====================================================================

// World-unit scale, identical to src/main.js (NM_TO_UNITS = 3307.14286 / 100).
const NM_TO_UNITS = 3307.14286 / 100;

// The transform src/main.js drawFixes() places a fix at, to the digit. A fix
// is NOT at (x, y): the map draws it at (x / 33.4 + 20, y / 33.4 + 12), and
// distances measured against aircraft positions are only correct if this
// matches that exactly.
const FIX_WORLD_DIVISOR = 33.4;
const FIX_WORLD_OFFSET_X = 20;
const FIX_WORLD_OFFSET_Y = 12;

// Flight levels in this network's filed plans: three digits, leading zeroes
// kept, hundreds of feet. Read from the plans themselves (cache/fpls.json):
// 015/030/040/050/060/070/FL040 ... and at least one 067, i.e. NOT always a
// multiple of five. So the OFFERED list is the everyday fives, while what is
// ACCEPTED is any three-digit level in range - refusing a level the game has
// already accepted, or rounding one up to a "nicer" number, would both be
// this build inventing a rule the network does not have.
const FLIGHT_LEVEL_MIN = 5;
const FLIGHT_LEVEL_MAX = 450;
const FLIGHT_LEVEL_STEP = 5;
// What is ACCEPTED is wider than what is OFFERED: the feed has since contained
// 004 (a VFR helicopter, filed by the network itself), and 000 is not a level.
const FLIGHT_LEVEL_ACCEPT_MIN = 1;
// Pilots also file the literal sentinel "any" (noted in the same feed for a
// local training flight). Carried through as filed rather than turned into a
// number, because "any" is not a level either.
const FLIGHT_LEVEL_ANY = 'any';

// How close counts as "at" a waypoint. One radius for the whole route: a
// single number is honest about what this build can measure, and it is small
// enough not to swallow a leg between two close fixes.
const WAYPOINT_RADIUS_NM = 3;
// How many legs one position update may move the cursor. This is a catch-up
// allowance, not a sequencing step: a cursor left behind (the follow page
// opened on a flight already in progress, a reload, a first sample that arrives
// well down the route) has to be able to land on the right leg in a second or
// two, while a single corrupt position sample still cannot walk the guidance
// down the whole route.
const MAX_CURSOR_ADVANCE_PER_CYCLE = 3;
// The widest a leg gate may ever be, whatever the aircraft is doing. The gate
// itself is DERIVED (see legGateNm): an aircraft can only be a turn's width off
// the line it is flying, so a 96 kt C172 gets about 0.6 NM and a 460 kt
// airliner about 6 NM. This constant is the ceiling on that derivation, not a
// tolerance anybody chose, and it is what an aircraft whose feed carries no
// speed falls back to.
const PASSED_LEG_GATE_NM = 20;

// ---------------------------------------------------------------------
// Turn geometry - what the aircraft can actually fly
// ---------------------------------------------------------------------
// The complaint this exists for: "a C172 cannot snap round a corner". It
// cannot - at 96 kt a 15 degree bank turn has a radius of about half a mile, so
// a clearance that only appears when the waypoint is overhead asks for a turn
// the aircraft is already too late to make. Two numbers follow from that, and
// both are measured from the aircraft's own speed rather than picked:
//   - the radius a standard-rate (3 deg/s) turn needs, or the radius at the
//     maximum bank this build will assume, whichever is wider,
//   - the distance before the waypoint at which that turn has to START, which
//     for a turn of D degrees is R * tan(D/2) - the fly-by point.
const TURN_RATE_STANDARD_DEG_PER_SEC = 3;
const TURN_BANK_MAX_DEG = 30;
const GRAVITY_MPS2 = 9.80665;
const M_PER_NM = 1852;
// How long a position gap the gate has to tolerate: the feed reports once a
// second, and one or two missed reports should not leave the cursor behind.
const LEG_GATE_GAP_S = 5;

/**
 * The turn this aircraft can fly at this speed, in the units the guidance needs:
 * radius in NM, the bank that radius needs, and the rate it turns at. Null
 * radius when the feed carries no usable speed - the caller then has nothing to
 * derive from and must not pretend otherwise.
 */
function turnGeometry(speedKt, options) {
    const opts = options || {};
    const speed = numOrNull(speedKt);
    if (speed === null || speed <= 0 || speed > 2000) return { radiusNm: null, bankDeg: null, rateDegPerSec: null, limited: false };
    const mps = (speed / 3600) * M_PER_NM;
    const wantedRate = ((Number.isFinite(opts.rateDegPerSec) ? opts.rateDegPerSec : TURN_RATE_STANDARD_DEG_PER_SEC) * Math.PI) / 180;
    const maxBank = ((Number.isFinite(opts.maxBankDeg) ? opts.maxBankDeg : TURN_BANK_MAX_DEG) * Math.PI) / 180;
    // Bank a standard-rate turn needs at this speed; if that is more bank than a
    // transport aircraft flies, the turn is bank-limited instead and its radius
    // is the one that counts.
    const bankNeeded = Math.atan((mps * wantedRate) / GRAVITY_MPS2);
    const bank = Math.min(bankNeeded, maxBank);
    const rate = Math.tan(bank) === 0 ? 0 : (GRAVITY_MPS2 * Math.tan(bank)) / mps;
    if (!(rate > 0)) return { radiusNm: null, bankDeg: null, rateDegPerSec: null, limited: bankNeeded > maxBank };
    return {
        radiusNm: mps / rate / M_PER_NM,
        bankDeg: Math.round((bank * 180) / Math.PI),
        rateDegPerSec: Number(((rate * 180) / Math.PI).toFixed(2)),
        limited: bankNeeded > maxBank,
    };
}

/**
 * How far before a waypoint the turn onto the next leg has to begin, for a turn
 * of `turnDeg` degrees: R * tan(|turn| / 2). A 90 degree turn in a 96 kt C172
 * starting half a mile out is exactly that - and a 10 degree dog-leg needs a
 * tenth of it, which is why "turn now" at the waypoint was the wrong advice for
 * both. Null when the speed is unknown.
 */
function turnLeadNm(speedKt, turnDeg, options) {
    const geom = turnGeometry(speedKt, options);
    const angle = Math.abs(numOrNull(turnDeg) === null ? 0 : turnDeg);
    if (geom.radiusNm === null) return null;
    if (angle < 1) return 0;
    // A turn of 180 degrees has no finite fly-by point (tan(90) runs away), and
    // no aircraft flies one as a fly-by anyway: it overflies the point and turns
    // back. Beyond 120 degrees the lead therefore stops growing and stays one
    // turn's worth, which is where the pilot has to begin regardless.
    const usable = Math.min(120, angle);
    return geom.radiusNm * Math.tan((usable / 2) * (Math.PI / 180));
}

/**
 * How far off the leg line the aircraft may be and still have a waypoint it is
 * past counted as flown. Derived from the aircraft, not chosen: the width of the
 * turn it can fly, plus the ground it covers during a short gap in the feed. An
 * aircraft that is further off the line than that was not flying this leg, so
 * the waypoint is not behind it - which is exactly the fault that marked a
 * 15 NM-away aircraft's points flown on a drawing a mile wide.
 */
function legGateNm(info, radiusNm) {
    const base = Number.isFinite(radiusNm) ? radiusNm : WAYPOINT_RADIUS_NM;
    const speed = numOrNull(info && info.speed);
    const geom = turnGeometry(speed);
    // No speed in the feed: there is no turn to measure, so the only width left
    // is the route's own - the radius the build already calls "at the waypoint",
    // and no more than one more of those for a corner cut just outside it.
    if (geom.radiusNm === null) return base * 2;
    const covered = (speed / 3600) * LEG_GATE_GAP_S;
    return Math.max(base, Math.min(PASSED_LEG_GATE_NM, geom.radiusNm + covered));
}

/**
 * The point `backNm` before `toWorld` along the leg from `fromWorld` - where the
 * turn onto the next leg has to start. Plain interpolation, clamped to the leg:
 * no bearing is invented for a point the leg cannot reach.
 */
function leadPointWorld(fromWorld, toWorld, backNm) {
    if (!fromWorld || !toWorld || !Number.isFinite(backNm)) return null;
    const dx = toWorld.x - fromWorld.x;
    const dy = toWorld.y - fromWorld.y;
    const lengthNm = Math.hypot(dx, dy) / NM_TO_UNITS;
    if (!(lengthNm > 0)) return null;
    const t = Math.max(0, Math.min(1, backNm / lengthNm));
    return { x: toWorld.x - dx * t, y: toWorld.y - dy * t };
}

const AIRPORT_NAME_MODES = {
    full: { key: 'full', label: 'Full PTFS name', hint: 'e.g. departing:Greater Rockford - the documented form' },
    ident: { key: 'ident', label: '4-letter identifier', hint: 'e.g. departing:IRFD - the form this network\'s own filed feed stores' },
};

/** Three-digit flight levels, leading zeroes, fives - the values this
 *  network's filed plans actually use. */
function flightLevelValues() {
    const out = [];
    for (let v = FLIGHT_LEVEL_MIN; v <= FLIGHT_LEVEL_MAX; v += FLIGHT_LEVEL_STEP) {
        out.push(String(v).padStart(3, '0'));
    }
    return out;
}

// The network's flight-level field is free text, and pilots do file a level as
// a WORDING rather than a number. The feed this build has captured carries both
// "Below 030" and, in a later capture, "at or below 020" - so the wording is
// read with its "at or" qualifier when it is there. It is carried through
// exactly as the network spells it (first word capitalised, digits padded),
// never turned into a number, because neither wording IS flight level 020.
const FLIGHT_LEVEL_WORDING = /^(?:(AT)\s+OR\s+)?(BELOW|ABOVE)\s+(\d{1,3})$/;
// A block level, "010-020" - the other wording cache/fpls.json really carries.
const FLIGHT_LEVEL_BLOCK = /^(\d{1,3})\s*-\s*(\d{1,3})$/;
// The RULES filed in the level field. This network's VFR plans really do this:
// two of the captured plans (C182 "PATTERN WORK" and DA50 "LOCAL", both out of
// IRFD) file the literal "VFR" as their flightlevel. It is not a level, so it is
// never read as one - but refusing it would refuse a plan the network itself
// accepted, so it is carried through as filed, exactly like the sentinel "any".
const FLIGHT_LEVEL_RULES = /^(VFR|IFR|SVFR)$/;

/** "060" / "FL060" / "60" -> "060"; "below 30" -> "Below 030",
 *  "10-20" -> "010-020", "VFR" -> "VFR" (all wordings this network really
 *  files); anything else - including "-", which means no level was filed - ->
 *  '' (never a guess, and never a level the plan did not state). */
function parseFlightLevel(value) {
    const raw = String(value == null ? '' : value).trim().toUpperCase().replace(/^FL/, '').trim();
    const block = raw.match(FLIGHT_LEVEL_BLOCK);
    if (block) {
        const low = parseInt(block[1], 10);
        const high = parseInt(block[2], 10);
        if (low < FLIGHT_LEVEL_MIN || high > FLIGHT_LEVEL_MAX || low >= high) return '';
        return `${String(low).padStart(3, '0')}-${String(high).padStart(3, '0')}`;
    }
    const wording = raw.match(FLIGHT_LEVEL_WORDING);
    if (wording) {
        const digits = wording[3].padStart(3, '0');
        const phrase = `${wording[1] ? 'at or ' : ''}${wording[2].toLowerCase()}`;
        return `${phrase[0].toUpperCase()}${phrase.slice(1)} ${digits}`;
    }
    if (raw === FLIGHT_LEVEL_ANY.toUpperCase()) return FLIGHT_LEVEL_ANY;
    if (FLIGHT_LEVEL_RULES.test(raw)) return raw;
    if (!/^\d{1,3}$/.test(raw)) return '';
    const digits = raw.padStart(3, '0');
    const numeric = parseInt(digits, 10);
    if (numeric < FLIGHT_LEVEL_ACCEPT_MIN || numeric > FLIGHT_LEVEL_MAX) return '';
    return digits;
}

/** Number(value) where anything absent, blank or non-numeric is null - not 0.
 *  This is the difference between "no altitude in the feed" and "an aircraft
 *  sitting at zero feet", and every reading below depends on it. */
function numOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'boolean') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/** Same normalisation data.php, airportFlights.js and flightboard.php use:
 *  lower case, any run of space/underscore/dash becomes one dash. Used to
 *  match a pilot to the live feed - exact, never approximate. */
function normalizeCallsign(value) {
    return String(value == null ? '' : value).trim().toLowerCase()
        .replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The letters and digits of a callsign, nothing else.
 *
 *  Separators are formatting, not identity: the feed itself files the same
 *  pilot as "Speedbird-9865" (its key) and "speedbird9865" (that plan's own
 *  realcallsign), and normaliseCallsign() above keeps those two apart, so a
 *  plan filed from one form could never find the aircraft carrying the other.
 *  Comparing the alphanumeric core makes "Speedbird 9865", "Speedbird-9865"
 *  and "speedbird9865" one callsign - and still tells "7459" from "7457". */
function callsignKey(value) {
    return String(value == null ? '' : value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function airportEntries(airportInfo) {
    const table = airportInfo || {};
    return Object.keys(table).sort().map(icao => {
        const entry = table[icao] || {};
        return {
            icao,
            name: entry.name || '',
            fullName: entry.fullName || entry.name || '',
            // "Greater Rockford (IRFD)" - the rule the pages display by.
            label: `${entry.fullName || entry.name || icao} (${icao})`,
            runways: Array.isArray(entry.runways) ? entry.runways.slice() : [],
            frequencies: entry.frequency || {},
        };
    });
}

/** Selectable runways for an airport, from its own record only. */
function runwayOptions(airportInfo, icao) {
    const entry = airportInfo ? airportInfo[String(icao || '').toUpperCase()] : null;
    if (!entry || !Array.isArray(entry.runways)) return [];
    return entry.runways.filter(r => /^[0-9]{1,2}[LRC]?$/i.test(String(r)));
}

/** A runway value that may be used, or '' when the airport record does not
 *  list it. Mirrors atcPhrases.js confirmedRunway(). */
function validateRunway(airportInfo, icao, runway) {
    const want = String(runway || '').toUpperCase();
    return runwayOptions(airportInfo, icao).includes(want) ? want : '';
}

/** The full/ident value for one airport, as the command's departing/arriving
 *  field. Falls back to the identifier when the record has no full name - it
 *  never invents one. */
function airportFieldValue(airportInfo, icao, mode) {
    const code = String(icao || '').toUpperCase();
    const entry = airportInfo ? airportInfo[code] : null;
    if (!entry) return '';
    if (mode === 'ident') return code;
    return entry.fullName || entry.name || code;
}

function fixToWorld(fix) {
    const x = numOrNull(fix && fix.x);
    const y = numOrNull(fix && fix.y);
    if (x === null || y === null) return null;
    return { x: x / FIX_WORLD_DIVISOR + FIX_WORLD_OFFSET_X, y: y / FIX_WORLD_DIVISOR + FIX_WORLD_OFFSET_Y };
}

/** Aircraft positions arrive as { x, y } hundredths (see data.php passthrough
 *  of 24data's position and main.js `position.x / 100`). */
function aircraftToWorld(info) {
    const pos = info && info.position;
    if (!pos) return null;
    const x = numOrNull(pos.x);
    const y = numOrNull(pos.y);
    if (x === null || y === null) return null;
    return { x: x / 100, y: y / 100 };
}

/**
 * How far a point lies from the route LEG from -> to, in NM, with the
 * projection clamped to the leg itself (so the distance to a segment ends at
 * its endpoints instead of running off to infinity the way a perpendicular
 * does). 0 means the aircraft is on that leg. Used for the departure gate and
 * the "how far off this leg is the flight at all" tests; route sequencing
 * itself is legGeometryNm/legBehind, which measure progress ALONG a leg rather
 * than distance to it (being far from a leg says nothing about whether the
 * waypoint at its end is behind the aircraft).
 */
function segmentDistanceNm(from, to, point) {
    if (!from || !to || !point) return null;
    const fx = numOrNull(from.x), fy = numOrNull(from.y);
    const tx = numOrNull(to.x), ty = numOrNull(to.y);
    const px = numOrNull(point.x), py = numOrNull(point.y);
    if (fx === null || fy === null || tx === null || ty === null || px === null || py === null) return null;
    const dx = tx - fx;
    const dy = ty - fy;
    const length2 = dx * dx + dy * dy;
    if (!(length2 > 0)) return Math.hypot(px - fx, py - fy) / NM_TO_UNITS;
    let t = ((px - fx) * dx + (py - fy) * dy) / length2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (fx + t * dx), py - (fy + t * dy)) / NM_TO_UNITS;
}

/**
 * Where a point sits relative to the route LEG from -> to, in NM: how far
 * along the leg it is (unclamped, so a point beyond the far end reads longer
 * than the leg), how far off that leg it is, and the leg's own length. This is
 * the measurement that separates "still short of the waypoint" from "already
 * past it" - the one question a guide has to answer correctly, and the one a
 * "which point is nearer" comparison or a perpendicular through the waypoint
 * gets wrong.
 */
function legGeometryNm(from, to, point) {
    if (!from || !to || !point) return null;
    const fx = numOrNull(from.x), fy = numOrNull(from.y);
    const tx = numOrNull(to.x), ty = numOrNull(to.y);
    const px = numOrNull(point.x), py = numOrNull(point.y);
    if (fx === null || fy === null || tx === null || ty === null || px === null || py === null) return null;
    const dx = tx - fx, dy = ty - fy;
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) return { alongNm: 0, crossNm: distanceNm(from, point), lengthNm: 0 };
    const ux = dx / length, uy = dy / length;
    const rx = px - fx, ry = py - fy;
    return {
        alongNm: (rx * ux + ry * uy) / NM_TO_UNITS,
        crossNm: Math.abs(rx * uy - ry * ux) / NM_TO_UNITS,
        lengthNm: length / NM_TO_UNITS,
    };
}

function distanceNm(a, b) {
    if (!a || !b) return null;
    const ax = numOrNull(a.x), ay = numOrNull(a.y), bx = numOrNull(b.x), by = numOrNull(b.y);
    if (ax === null || ay === null || bx === null || by === null) return null;
    return Math.hypot(ax - bx, ay - by) / NM_TO_UNITS;
}

/**
 * True bearing a -> b, degrees 0-360 (0 = north, clockwise), in the radar's
 * own convention.
 *
 * THE SIGN MATTERS, and it is the radar's, not a guess: a world point's y grows
 * DOWNWARD on the map (the map SVG is y-down, and a fix is drawn at
 * `fix.y / 33.4 + 12`), so north is -y and east is +x. Every other bearing in
 * this build is computed exactly this way - src/main.js drawHdgTool() and the
 * measuring line (`Math.atan2(dx, -dy)`), src/centre.js bearingDeg(). With
 * `atan2(dx, dy)` - north = +y - every heading came out mirrored about the
 * east-west axis: the bearing to a fix due north read 180, the turn was
 * instructed the wrong way, and a pilot who followed it swung away from the
 * waypoint and back, which is exactly the "it zig-zags instead of pointing at
 * the waypoint" fault this replaces.
 */
function bearingDeg(a, b) {
    if (!a || !b) return null;
    const ax = numOrNull(a.x), ay = numOrNull(a.y), bx = numOrNull(b.x), by = numOrNull(b.y);
    if (ax === null || ay === null || bx === null || by === null) return null;
    const dx = bx - ax;
    const dy = by - ay;
    if (dx === 0 && dy === 0) return null;
    const deg = Math.atan2(dx, -dy) * 180 / Math.PI;
    return (deg + 360) % 360;
}

/** Signed shortest turn from `from` to `to`: negative = left, positive = right. */
function turnDegrees(from, to) {
    const a = numOrNull(from), b = numOrNull(to);
    if (a === null || b === null) return null;
    let d = (b - a + 540) % 360 - 180;
    if (d === -180) d = 180;
    return d;
}

function turnLabel(delta) {
    if (delta === null || delta === undefined) return { text: '--', dir: '' };
    const abs = Math.abs(delta);
    if (abs < 2) return { text: 'on course', dir: '' };
    return { text: `${abs.toFixed(0)}° ${delta > 0 ? 'right' : 'left'}`, dir: delta > 0 ? 'right' : 'left' };
}

// ---------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------

/**
 * The ordered route as an array of tokens: departure runway, then the chosen
 * fixes in the exact order they were chosen, then the arrival runway.
 *
 *   ['IRFD', 'RWY25L', 'KNIFE', 'ONDER', 'ITKO', 'RWY20']
 *
 * An airport only appears when it was actually selected; a runway token only
 * when that runway is really listed for its airport. Nothing is substituted.
 */
function routeTokens(plan) {
    const p = plan || {};
    const out = [];
    if (p.depIcao) {
        out.push(String(p.depIcao).toUpperCase());
        const depRwy = validateRunway(p.airportInfo, p.depIcao, p.depRunway);
        if (depRwy) out.push(`RWY${depRwy}`);
    }
    for (const fix of (p.fixes || [])) {
        const id = String(fix || '').trim().toUpperCase();
        if (id) out.push(id);
    }
    if (p.arrIcao) {
        out.push(String(p.arrIcao).toUpperCase());
        const arrRwy = validateRunway(p.airportInfo, p.arrIcao, p.arrRunway);
        if (arrRwy) out.push(`RWY${arrRwy}`);
    }
    return out;
}

function routeString(plan) {
    return routeTokens(plan).join(' ');
}

/** Turns a route string back into tokens, so a plan restored from the browser
 *  keeps the order it was saved with.
 *
 *  Pilots file the same route a dozen ways - "RW33 POPPY3.NARXX IRFD",
 *  "IRFD 25L-MOGTA-LOGAN-KUNAV-INDEX-DINER-ALLRY-KNIFE-ITKO 31", "IPPH RWY33,
 *  COC, TINDR, DINER" - so the split is on every separator the network really
 *  produces (spaces, commas, dots, dashes, slashes, colons, brackets), not
 *  just whitespace. Splitting "POPPY3.NARXX" apart is what lets the SID fall
 *  away (not in the Fixes table) while the fix survives.
 */
function parseRouteText(text) {
    return String(text || '').toUpperCase().split(/[\s,;.\-\u2013\u2014\/:()\[\]"']+/).filter(Boolean);
}

/**
 * A token that names a runway, never a waypoint: RW33, RWY33, R33, 25L, 07C,
 * 31 ... Every identifier in the Fixes table is alphanumeric and none is
 *  runway-shaped (verified against src/data/fixes.js), so skipping these can
 *  never drop a real fix - while keeping them would hand a departure runway
 *  to the router as a waypoint to fly to.
 */
function isRunwayToken(id) {
    return /^(RW?Y?\d{1,2}[LCR]?|\d{1,2}[LCR]?)$/.test(String(id || ''));
}

// Route words that are an instruction or a plan qualifier, never a waypoint.
// This network's own filed plans really contain them ("GPS DIRECT" is named in
// this file's header), and a SID/STAR name is not a record in the Fixes table.
const ROUTE_NON_FIX_WORDS = new Set(['DIRECT', 'DCT', 'GPS', 'RNAV', 'IFR', 'VFR', 'SID', 'STAR', 'TO', 'VIA']);

/**
 * The waypoints a filed route text really names, in the order it names them.
 *
 * A pilot files "IBLT RWY1 SHELL NIKON CHILY IBLT RWY19" or "GPS DIRECT"; the
 * first form is a route this build can navigate, the second one is not a route
 * at all. Only tokens that are real records in the Fixes table survive, the
 * departure/arrival airports and runway tokens are dropped (they are the ends
 * of the route, not waypoints inside it), and duplicates are ignored. Nothing
 * is invented and nothing is reordered - an unknown token simply cannot be
 * navigated to, so it is left out rather than guessed at.
 */
function filedRouteFixes(routeText, fixIndex, depIcao, arrIcao) {
    const known = fixIndex && typeof fixIndex.has === 'function' ? fixIndex : null;
    if (!known) return [];
    const skip = new Set([String(depIcao || '').toUpperCase(), String(arrIcao || '').toUpperCase()]);
    const out = [];
    for (const token of parseRouteText(routeText)) {
        const id = String(token || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!id || ROUTE_NON_FIX_WORDS.has(id) || skip.has(id)) continue;
        if (isRunwayToken(id)) continue;
        if (!known.has(id)) continue;
        if (out.includes(id)) continue;
        out.push(id);
    }
    return out;
}

/**
 * The waypoints live guidance should fly: the plan's own selection when it has
 * one, otherwise the waypoints the aircraft actually filed (the live feed
 * carries them as flightPlan.route).
 *
 * The fallback exists because the planner can be filled straight from the live
 * feed - the USE button, or a click on an aircraft - and that fills the plan's
 * fields but not a waypoint list. A route with no waypoints collapses to the
 * two runway thresholds, so the "required heading" became a direct bearing on
 * the arrival airport while every waypoint the pilot filed was in the feed. It
 * never invents a waypoint: only identifiers present in fixIndex are returned.
 */
function routeFixesFor(plan, info, deps) {
    const p = plan || {};
    const own = (p.fixes || []).filter(Boolean);
    if (own.length) return own;
    const fp = (info && info.flightPlan) || null;
    if (!fp) return [];
    return filedRouteFixes(fp.route, deps && deps.fixIndex, p.depIcao || fp.departing, p.arrIcao || fp.arriving);
}

// ---------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------

/**
 * Checks the plan against the project's real records. Returns
 * { ok, errors, warnings, command } - `errors` block filing, `warnings` are
 * things the game/routing convention genuinely allows (a same-airport circuit
 * flight is one: the network's own filed plans contain several).
 */
function validatePlan(plan) {
    const p = plan || {};
    const errors = [];
    const warnings = [];
    const info = p.airportInfo || {};

    const ingame = String(p.ingameCallsign || '').trim();
    if (!ingame) errors.push({ field: 'ingameCallsign', message: 'In-game callsign is required (this is how the ATC24 Discord finds you).' });
    else if (ingame.length > 24) errors.push({ field: 'ingameCallsign', message: 'In-game callsign must be 24 characters or fewer.' });

    const callsign = String(p.callsign || '').trim();
    if (!callsign) errors.push({ field: 'callsign', message: 'Callsign is required (the flight-plan callsign, a separate value from the in-game one).' });
    else if (callsign.length > 24) errors.push({ field: 'callsign', message: 'Callsign must be 24 characters or fewer.' });

    const roblox = String(p.robloxName || '').trim();
    if (!roblox) errors.push({ field: 'robloxName', message: 'Roblox / in-game name is required.' });
    else if (roblox.length > 32) errors.push({ field: 'robloxName', message: 'Roblox name must be 32 characters or fewer.' });

    const aircraft = String(p.aircraft || '').trim();
    if (!aircraft) errors.push({ field: 'aircraft', message: 'Aircraft is required.' });

    const rules = String(p.flightRules || '').toUpperCase();
    if (rules !== 'IFR' && rules !== 'VFR') errors.push({ field: 'flightRules', message: 'Flight rules must be IFR or VFR.' });

    if (!p.depIcao) errors.push({ field: 'depIcao', message: 'Departure airport is required.' });
    else if (!info[p.depIcao]) errors.push({ field: 'depIcao', message: `This build has no records for departure airport ${p.depIcao}.` });

    if (!p.arrIcao) errors.push({ field: 'arrIcao', message: 'Arrival airport is required.' });
    else if (!info[p.arrIcao]) errors.push({ field: 'arrIcao', message: `This build has no records for arrival airport ${p.arrIcao}.` });

    if (p.depIcao && info[p.depIcao]) {
        if (!p.depRunway) errors.push({ field: 'depRunway', message: 'Departure runway is required - pick one of the runways listed for that airport.' });
        else if (!validateRunway(info, p.depIcao, p.depRunway)) {
            errors.push({ field: 'depRunway', message: `Runway ${p.depRunway} is not a runway of ${p.depIcao} in this build's records.` });
        }
    }
    if (p.arrIcao && info[p.arrIcao]) {
        if (!p.arrRunway) errors.push({ field: 'arrRunway', message: 'Arrival runway is required.' });
        else if (!validateRunway(info, p.arrIcao, p.arrRunway)) {
            errors.push({ field: 'arrRunway', message: `Runway ${p.arrRunway} is not a runway of ${p.arrIcao} in this build's records.` });
        }
    }

    const level = parseFlightLevel(p.flightLevel);
    if (!p.flightLevel) errors.push({ field: 'flightLevel', message: 'Flight level is required (three digits, e.g. 060).' });        else if (!level) errors.push({ field: 'flightLevel', message: `Flight level ${p.flightLevel} is not a three-digit level in the range this network files (${String(FLIGHT_LEVEL_ACCEPT_MIN).padStart(3, '0')}-${FLIGHT_LEVEL_MAX}), and it is not "any".` });

    // Waypoints: every one must be a real record in the Fixes table.
    const known = p.fixIdentifiers instanceof Set ? p.fixIdentifiers : new Set(p.fixIdentifiers || []);
    const used = new Set();
    (p.fixes || []).forEach((raw, index) => {
        const id = String(raw || '').trim().toUpperCase();
        if (!id) return;
        if (!known.has(id)) errors.push({ field: 'fixes', message: `Waypoint ${id} (position ${index + 1}) is not in the Fixes table - it will not be filed.` });
        else if (used.has(id)) warnings.push({ field: 'fixes', message: `Waypoint ${id} is used more than once.` });
        if (known.has(id)) used.add(id);
    });

    if (!(p.fixes || []).length) {
        warnings.push({ field: 'fixes', message: 'No waypoints selected - the route will be the two runways only.' });
    }

    if (p.depIcao && p.arrIcao && p.depIcao === p.arrIcao) {
        warnings.push({ field: 'arrIcao', message: `Departure and arrival are both ${p.depIcao} - a local / circuit flight. That is allowed and is filed as it stands.` });
    }

    const ok = errors.length === 0;
    return { ok, errors, warnings, command: ok ? buildCommand(p) : '' };
}

// ---------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------

/**
 * The Discord slash command, in the documented parameter order. Every value
 * comes straight from the plan - nothing is defaulted. A value that contains
 * a space is emitted as-is (unquoted), exactly as the documented example
 * ("departing:Greater Rockford") shows it.
 *
 * The route is: departure runway, the selected waypoints in order, arrival
 * runway (routeString()). Navigation instructions such as "DIRECT" are route
 * tokens a pilot may add as a fix only if it is a real Fixes-table record -
 * this build does not add any of its own.
 */
function buildCommand(plan) {
    const p = plan || {};
    const mode = p.airportNameMode === 'ident' ? 'ident' : 'full';
    const pairs = [
        ['ingamecallsign', String(p.ingameCallsign || '').trim()],
        ['callsign', String(p.callsign || '').trim()],
        ['aircraft', String(p.aircraft || '').trim()],
        ['flightrules', String(p.flightRules || '').toUpperCase()],
        ['departing', airportFieldValue(p.airportInfo, p.depIcao, mode)],
        ['arriving', airportFieldValue(p.airportInfo, p.arrIcao, mode)],
        ['flightlevel', parseFlightLevel(p.flightLevel) || String(p.flightLevel || '').trim()],
        ['ingamename', String(p.robloxName || '').trim()],
        ['route', routeString(p)],
    ];
    return '/createflightplan ' + pairs.map(([k, v]) => `${k}:${v}`).join(' ');
}

// ---------------------------------------------------------------------
// Live navigation
// ---------------------------------------------------------------------

/**
 * The route legs in order, with real coordinates and nothing else:
 * departure threshold (RunwayThresholds "ICAO-RWY"), the chosen fixes, then
 * the arrival threshold. A leg whose coordinates this build does not have is
 * returned with `world: null` - it is kept in the list (the route order is
 * the plan's) but it can never be measured against, which is what the UI
 * reports as unavailable rather than skipping it silently.
 */
function buildLegs(plan, deps) {
    const p = plan || {};
    const thresholds = (deps && deps.runwayThresholds) || {};
    const fixIndex = (deps && deps.fixIndex) || new Map();
    const legs = [];
    const pushRunway = (icao, rwy, kind) => {
        if (!icao) return;
        const code = String(icao).toUpperCase();
        const runway = validateRunway(p.airportInfo, code, rwy);
        if (!runway) {
            legs.push({ id: `${code}-?`, kind, label: `${code} (runway not chosen)`, world: null, heading: null });
            return;
        }
        const t = thresholds[`${code}-${runway}`] || null;
        legs.push({
            id: `${code}-${runway}`,
            kind,
            label: `${code} RWY ${runway}`,
            world: t ? { x: Number(t.x), y: Number(t.y) } : null,
            heading: t ? Number(t.hdg) : null,
        });
    };
    pushRunway(p.depIcao, p.depRunway, 'departure');
    for (const raw of (p.fixes || [])) {
        const id = String(raw || '').trim().toUpperCase();
        if (!id) continue;
        const fix = fixIndex.get ? fixIndex.get(id) : null;
        legs.push({
            id,
            kind: 'fix',
            label: id,
            world: fix ? fixToWorld(fix) : null,
            heading: null,
        });
    }
    pushRunway(p.arrIcao, p.arrRunway, 'arrival');
    return legs;
}

/**
 * Is the waypoint at `to` already BEHIND the aircraft, on the leg from -> to?
 *
 * The whole question of route progression, and it is answered the way a guide
 * answers it: "past" is measured along the route leg that ENDS at that waypoint
 * (legGeometryNm), never as "which of the two points is nearer", so a waypoint
 * still AHEAD of the aircraft can never satisfy it - the reported fault where
 * the page wrote off waypoints the aircraft had not reached yet.
 *
 * Two ways the waypoint is behind:
 *   - the aircraft is on the waypoint: inside WAYPOINT_RADIUS_NM of it AND past
 *     the halfway point of the leg leading to it. Both halves matter - this
 *     network's KNIFE and ONDER are 2.2 NM apart, so the plain 3 NM sphere
 *     around ONDER would call it reached the moment the aircraft cleared KNIFE,
 *     with ONDER still 2 NM ahead: the same "it wrote a waypoint I had not
 *     reached yet" fault in miniature. The halfway guard also keeps the hand-over
 *     on the leg really being flown. The departure threshold is exempt, because
 *     standing on the runway just left is not having flown the flight,
 *   - the aircraft is measurably past that waypoint along the leg and still on
 *     the route (inside the leg gate of it) - a cut corner, a waypoint flown
 *     just outside the radius, or a whole leg crossed between two feed samples.
 *     This is the half that was missing: a waypoint the aircraft is already
 *     behind used to keep the guidance pointing backwards until a later leg
 *     happened to come near.
 * The gate is a parameter, because "still on the route" is a different distance
 * on a filed route between real fixes than on a drawing whose legs are a mile
 * long: see skyArt.js, where a 20 NM allowance marked waypoints flown that the
 * aircraft was 15 NM away from.
 * A leg whose coordinates this build does not have cannot be measured and is
 * never reported as flown.
 */
function legBehind(from, to, point, radiusNm, gateNm) {
    if (!from || !to || !from.world || !to.world || !point) return false;
    const geom = legGeometryNm(from.world, to.world, point);
    if (!geom) return false;
    const radius = Number.isFinite(radiusNm) ? radiusNm : WAYPOINT_RADIUS_NM;
    const gate = Number.isFinite(gateNm) ? gateNm : legGateNm(null, radius);
    if (from.kind !== 'departure') {
        const away = distanceNm(point, to.world);
        if (away !== null && away <= radius && geom.alongNm >= geom.lengthNm / 2) return true;
    }
    // A leg with no length has no direction to be past. Without this, a drawing
    // whose START coincides with its first point (the aircraft was not in the
    // feed when the first click was made, so no origin was stored) measured
    // 0 >= 0 and handed that point over to any aircraft within the gate of it -
    // the first point read "flown" before the flight had begun. Being ON such a
    // point is still measured, above, by distance.
    return geom.lengthNm > 0 && geom.alongNm >= geom.lengthNm && geom.crossNm <= gate;
}

/**
 * Route progression: which waypoint is the one still ahead.
 *
 * The cursor IS the waypoint to fly to (legs[cursor], the waypoint the leg
 * being flown ends at), and it moves one waypoint at a time, in order, only
 * when that waypoint is really behind the aircraft - measured on the leg that
 * ends at it (legBehind).
 *
 * This replaced a search for the route segment the aircraft was closest to.
 * That search could land on a later part of the route that merely passed near
 * the aircraft - a circuit, a route that doubles back on itself, two legs
 * running side by side - and move the cursor several waypoints at once, writing
 * off waypoints the aircraft had not reached: the reported fault. Walking in
 * order cannot do that: every waypoint between the cursor and a new one has to
 * be behind the aircraft first, so a waypoint still ahead is never skipped, and
 * a waypoint already behind is handed over instead of holding the guidance
 * backwards.
 *
 * Guard rails, because this decides what every heading on the page points at:
 *   - forward only, never past the last leg, and at most
 *     MAX_CURSOR_ADVANCE_PER_CYCLE waypoints per call (a page opened mid-flight
 *     or a cursor left behind by a reload catches up over a second or two, while
 *     one corrupt position sample cannot skip the route),
 *   - a waypoint the aircraft is demonstrably not past keeps the cursor on it,
 *     so the guidance points forward until it is actually reached,
 *   - a waypoint whose incoming leg has no coordinates cannot be measured; the
 *     walk stops there rather than guessing over it,
 *   - "past it" is only believed while the aircraft is still on the route, and
 *     what counts as on the route is the caller's leg gate: PASSED_LEG_GATE_NM
 *     by default, or a shorter one where the legs are drawn by hand,
 *   - the departure threshold is a gate, not a waypoint to fly to: it stops
 *     being the next waypoint on a real airborne flag from the feed, or once the
 *     aircraft is demonstrably out along the first leg. A departure leg with no
 *     coordinates stays, because nothing about it can be measured (see the
 *     verifier).
 *   - `radiusNm` and `gateNm` are either one number for the whole route or a
 *     function of the waypoint index. A filed route uses one number - its
 *     waypoints are all real fixes the same distance apart as makes no
 *     difference - while a drawing's tolerance is its own resolution at that
 *     point, which is a different number on every leg.
 */
function advanceCursor(cursor, legs, aircraftWorld, radiusNm, info, gateNm) {
    const last = Math.max(0, legs.length - 1);
    const start = Math.max(0, Math.min(Number(cursor) || 0, last));
    if (!aircraftWorld || legs.length < 2) return start;
    // The tolerance may be one number for the whole route (a filed route's
    // waypoints are the same kind of thing all the way along) or a FUNCTION of
    // the waypoint, which is what a hand-drawn picture needs: there, "how close
    // counts as reached" is the drawing's own resolution at that point, and it
    // differs from point to point (see skyArt.js).
    const radiusAt = typeof radiusNm === 'function'
        ? radiusNm
        : () => (Number.isFinite(radiusNm) ? radiusNm : WAYPOINT_RADIUS_NM);
    const gateAt = typeof gateNm === 'function'
        ? gateNm
        : () => (Number.isFinite(gateNm) ? gateNm : legGateNm(info, radiusAt(1)));
    let index = start;

    // The departure threshold. An aircraft that is airborne has left the runway
    // it just took off from - it is not going back to it. An aircraft still on
    // the ground keeps it until it is out along the first leg (measured against
    // the first leg, so taxiing across the apron does not walk the guidance off
    // the airport).
    const dep = legs[0];
    if (index === 0 && dep && dep.kind === 'departure' && dep.world && legs.length > 1) {
        const first = legs[1];
        const outAlong = distanceNm(aircraftWorld, dep.world);
        const airborne = !!info && info.isOnGround === false;
        const outAndOnRoute = outAlong !== null && outAlong > radiusAt(1) && first && first.world
            && segmentDistanceNm(dep.world, first.world, aircraftWorld) <= PASSED_LEG_GATE_NM;
        if (airborne || outAndOnRoute) index = 1;
    }

    // One waypoint at a time, forwards, and only a waypoint the aircraft is
    // really past. The segment walked is the one ENDING at the waypoint the
    // cursor points at (legs[index]), i.e. the leg being flown to it: that is
    // the direction "past this waypoint" is measured along.
    let steps = 0;
    while (index > 0 && index < last && steps < MAX_CURSOR_ADVANCE_PER_CYCLE) {
        if (!legBehind(legs[index - 1], legs[index], aircraftWorld, radiusAt(index), gateAt(index))) break;
        index += 1;
        steps += 1;
    }

    return Math.min(index, last);
}

/**
 * Heading and level advice for the current leg, from live values only.
 * Everything returns `null` when the value it would need is missing, so the
 * UI prints "unavailable" instead of a number it made up.
 */
function navigationSnapshot(input) {
    const src = input || {};
    const pos = aircraftToWorld(src.info);
    const leg = src.leg || null;
    const legWorld = leg ? leg.world : null;
    const out = {
        position: pos,
        leg: leg ? leg.label : '',
        // What kind of leg the required heading points at: a real waypoint
        // ('fix') or one of the two runway thresholds. The UI says which, so a
        // bearing towards the arrival airport is never mistaken for guidance
        // to the next waypoint.
        legKind: leg ? leg.kind : '',
        legAvailable: !!(leg && legWorld),
        distanceNm: null,
        recommendedHeading: null,
        headingDiff: null,
        turn: { text: '--', dir: '' },
        // The turn at this waypoint, and when it has to begin (see
        // turnGeometry/turnLeadNm). Null/empty when it cannot be measured.
        turnAngleDeg: null,
        turnRadiusNm: null,
        turnBankDeg: null,
        turnLeadNm: null,
        turnInNm: null,
        turnPhase: '',
        turnAdvice: '',
        altitude: numOrNull(src.info && src.info.altitude) === null ? null : Math.round(numOrNull(src.info.altitude)),
        heading: numOrNull(src.info && src.info.heading) === null ? null : Math.round(numOrNull(src.info.heading)),
        speed: numOrNull(src.info && src.info.speed) === null ? null : Math.round(numOrNull(src.info.speed)),
        plannedLevel: '',
        levelAdvice: '',
        etaSeconds: null,
        etaClock: '',
        progress: 0,
    };
    if (pos && legWorld) {
        out.distanceNm = distanceNm(pos, legWorld);
        const brg = bearingDeg(pos, legWorld);
        out.recommendedHeading = brg === null ? null : Math.round(brg);
        if (brg !== null && out.heading !== null) {
            out.headingDiff = turnDegrees(out.heading, out.recommendedHeading);
            out.turn = turnLabel(out.headingDiff);
        }
        // ETA only when the aircraft is actually moving: a stationary or
        // hovering target would otherwise produce an ETA that only grows.
        const speed = out.speed;
        if (out.distanceNm !== null && speed !== null && speed >= 30) {
            out.etaSeconds = Math.round((out.distanceNm / speed) * 3600);
            out.etaClock = new Date(Date.now() + out.etaSeconds * 1000).toISOString().substr(11, 5);
        }
    }

    // ---- the turn at the waypoint being flown to, and when to start it ----
    // A C172 at 96 kt needs about half a mile to turn 90 degrees at 15 degrees
    // of bank, so "turn now" printed when the waypoint is overhead is already
    // too late. The angle is the difference between the course flown IN to this
    // waypoint and the course OUT along the next leg; the lead distance is the
    // fly-by point for that angle at this aircraft's speed. Both come from the
    // aircraft in the feed and the drawing's own geometry - nothing is assumed
    // about how tightly the pilot is willing to bank beyond the published rate.
    if (pos && legWorld && src.nextLeg && src.nextLeg.world) {
        const inbound = src.prevLeg && src.prevLeg.world ? bearingDeg(src.prevLeg.world, legWorld) : out.heading;
        const outbound = bearingDeg(legWorld, src.nextLeg.world);
        if (inbound !== null && outbound !== null) {
            const angle = turnDegrees(inbound, outbound);
            const geom = turnGeometry(out.speed);
            const lead = turnLeadNm(out.speed, angle);
            out.turnAngleDeg = Math.round(angle);
            out.turnRadiusNm = geom.radiusNm;
            out.turnBankDeg = geom.bankDeg;
            out.turnLeadNm = lead;
            if (lead !== null && out.distanceNm !== null) {
                out.turnInNm = out.distanceNm - lead;
                if (Math.abs(angle) < 10) {
                    // A dog-leg this shallow is flown as a straight line: there
                    // is nothing to anticipate and nothing to warn about.
                    out.turnPhase = 'straight';
                } else if (out.turnInNm <= 0.05) {
                    out.turnPhase = 'now';
                    out.turnAdvice = `TURN ${angle > 0 ? 'RIGHT' : 'LEFT'} ${Math.abs(out.turnAngleDeg)}° NOW`;
                } else {
                    out.turnPhase = 'ahead';
                    out.turnAdvice = `TURN ${angle > 0 ? 'RIGHT' : 'LEFT'} ${Math.abs(out.turnAngleDeg)}° IN ${out.turnInNm.toFixed(1)} NM`;
                }
            }
        }
    }

    const planned = parseFlightLevel(src.plannedFlightLevel) || String(src.plannedFlightLevel || '').trim();
    out.plannedLevel = planned;
    // Only a three-digit level is hundreds of feet. A filed WORDING ("Below
    // 030", "VFR", "any") carries no number to climb to, and "descend to VFR
    // (NaN ft to go)" is exactly the kind of invented clearance this page must
    // never print - the level is still shown, the advice is simply absent.
    if (/^\d{3}$/.test(planned) && out.altitude !== null) {
        const targetFt = parseInt(planned, 10) * 100;
        const diff = targetFt - out.altitude;
        if (Math.abs(diff) < 150) out.levelAdvice = `maintain ${planned}`;
        else if (diff > 0) out.levelAdvice = `climb to ${planned} (${diff} ft to go)`;
        else out.levelAdvice = `descend to ${planned} (${Math.abs(diff)} ft to go)`;
    }

    const total = Math.max(1, (src.legCount || 1) - 1);
    const done = Math.max(0, Math.min(Number(src.cursor) || 0, total));
    out.progress = Math.round((done / total) * 100);
    return out;
}

// ---------------------------------------------------------------------
// Flight session
// ---------------------------------------------------------------------

const SESSION_STATES = {
    PRE_FLIGHT: 'PRE-FLIGHT',
    WAITING: 'WAITING FOR AIRCRAFT',
    DEPARTURE: 'DEPARTURE',
    EN_ROUTE: 'EN ROUTE',
    ARRIVAL: 'ARRIVAL',
    COMPLETED: 'COMPLETED',
    PAUSED: 'PAUSED',
    INTERRUPTED: 'INTERRUPTED',
    UNKNOWN: 'STATUS UNAVAILABLE',
};

// A level change on the way in is not something a pilot does unannounced: on
// this network the clearance is requested. This is the distance from the last
// leg at which the follow view offers the request line instead of only the
// required level, so it appears while there is still time to ask.
const CLEARANCE_REQUEST_NM = 40;

/**
 * The permission line for the level the flight still has to reach: "REQ ATC
 * DESCEND 1500 FT". It exists because a required level is not a clearance -
 * the pilot asks, the controller answers. Returns null when there is nothing to
 * ask for (already at the level, no filed level, no live altitude, or still far
 * from the last leg).
 */
function clearanceRequest(input) {
    const src = input || {};
    const ins = src.instruction || {};
    const target = Number.isFinite(ins.targetFeet) ? ins.targetFeet : null;
    const current = Number.isFinite(ins.altitudeFeet) ? ins.altitudeFeet : null;
    if (target === null || current === null) return null;
    if (!src.onArrivalLeg) return null;
    const diff = target - current;
    if (Math.abs(diff) < 150) return null;
    const kind = diff > 0 ? 'CLIMB' : 'DESCEND';
    return {
        kind,
        targetFeet: target,
        feetToGo: Math.abs(Math.round(diff)),
        text: `REQ ATC ${kind} ${target} FT`,
    };
}

/** True when the flight is on (or close to) its last leg, which is where the
 *  clearance request belongs. Measured from the leg index alone, so an
 *  unmeasurable arrival leg does not silently suppress it. */
function onArrivalLeg(legIndex, legCount) {
    const count = Number(legCount) || 0;
    if (count < 1) return false;
    return (Number(legIndex) || 0) >= count - 1;
}

// How close, and how far in front, another aircraft has to be before the follow
// view calls it out. These are advisory bands over measured values, not a
// separation standard: the page reports what the feed shows and nothing more.
const TRAFFIC_ALERT_NM = 2;
const TRAFFIC_CAUTION_NM = 5;
const TRAFFIC_AHEAD_DEG = 45;

/**
 * Aircraft around this flight, from the feed's own positions only. Distance
 * and relative bearing are measured against the followed aircraft's position
 * and heading; anything with no position is left out rather than guessed at.
 * `severity` is 'alert' inside TRAFFIC_ALERT_NM and vertically close, 'caution'
 * inside TRAFFIC_CAUTION_NM in front (TRAFFIC_AHEAD_DEG either side), otherwise
 * 'info'. Vertical proximity is measured, not assumed: a jet 1500 ft below on
 * the ground is not an alert, and an aircraft whose altitude the feed does not
 * carry is treated as unknown rather than as level with this one. Sorted
 * nearest first.
 */
function trafficAdvisory(info, aircraftData, options) {
    const data = aircraftData || {};
    const opts = options || {};
    const self = info || {};
    const pos = aircraftToWorld(self);
    if (!pos) return [];
    const limit = Number.isFinite(opts.limit) ? opts.limit : 5;
    const heading = numOrNull(self.heading);
    const altitude = numOrNull(self.altitude);
    const out = [];
    for (const key of Object.keys(data)) {
        const other = data[key];
        if (!other) continue;
        const otherPos = aircraftToWorld(other);
        if (!otherPos) continue;
        const distance = distanceNm(pos, otherPos);
        if (distance === null || distance < 0.05) continue;
        const bearing = bearingDeg(pos, otherPos);
        const relativeDeg = bearing === null || heading === null ? null : turnDegrees(heading, bearing);
        const ahead = relativeDeg !== null && Math.abs(relativeDeg) <= TRAFFIC_AHEAD_DEG;
        const otherAltitude = numOrNull(other.altitude);
        const altitudeDiffFt = otherAltitude === null || altitude === null ? null : Math.round(otherAltitude - altitude);
        const verticallyClose = altitudeDiffFt === null || Math.abs(altitudeDiffFt) <= 1000;
        const verticallyRelevant = altitudeDiffFt === null || Math.abs(altitudeDiffFt) <= 2000;
        let severity = 'info';
        if (distance <= TRAFFIC_ALERT_NM && verticallyClose) severity = 'alert';
        else if (ahead && distance <= TRAFFIC_CAUTION_NM && verticallyRelevant) severity = 'caution';
        out.push({
            key,
            callsign: (other.flightPlan && other.flightPlan.callsign) || key,
            aircraftType: other.aircraftType || '',
            distanceNm: distance,
            bearingDeg: bearing,
            relativeDeg,
            ahead,
            altitude: otherAltitude,
            altitudeDiffFt,
            severity,
        });
    }
    out.sort((a, b) => a.distanceNm - b.distanceNm);
    return out.slice(0, Math.max(0, limit));
}

/**
 * Matches a plan to one live feed entry. Exact callsign equality - compared on
 * the alphanumeric core (see callsignKey) against the feed key, against the
 * aircraft's own filed `callsign` and its `realcallsign` - plus the pilot's
 * Roblox account, which the feed publishes as `playerName`. Never a
 * fuzzy/partial name match, which could track a different pilot. The account
 * match is what still finds a pilot who is flying under a changed in-game
 * callsign. Returns { key, entry, matchedOn } or null.
 */
function findAircraftForPlan(flightPlan, aircraftData) {
    const data = aircraftData || {};
    const wanted = [flightPlan && flightPlan.ingameCallsign, flightPlan && flightPlan.callsign]
        .map(callsignKey).filter(Boolean);
    const wantedPlayer = callsignKey(flightPlan && flightPlan.robloxName);
    if (!wanted.length && !wantedPlayer) return null;
    let weak = null;
    for (const key of Object.keys(data)) {
        const info = data[key];
        if (!info) continue;
        const fp = info.flightPlan || null;
        const keyCore = callsignKey(key);
        const candidates = [key];
        if (fp) {
            if (fp.callsign) candidates.push(String(fp.callsign));
            if (fp.realcallsign) candidates.push(String(fp.realcallsign));
        }
        for (const candidate of candidates) {
            const core = callsignKey(candidate);
            if (!core || !wanted.includes(core)) continue;
            // A feed key match is the radar's own identifier for that pilot -
            // the strongest evidence available. A match only on the filed plan
            // is kept as a fallback for when the key string differs.
            if (core === keyCore) return { key, entry: info, matchedOn: 'feed key' };
            if (!weak) weak = { key, entry: info, matchedOn: 'filed plan' };
        }
        if (wantedPlayer && callsignKey(info.playerName) === wantedPlayer) {
            if (!weak) weak = { key, entry: info, matchedOn: 'roblox name' };
        }
    }
    return weak;
}

/** Who the session is looking for, in the pilot's own words, and how much
 *  traffic is online - so "waiting" can say WHAT it is waiting for instead of
 *  looking like it failed to see a radar full of aircraft. */
function waitingFor(flightPlan, aircraftData) {
    const p = flightPlan || {};
    const label = String(p.ingameCallsign || p.callsign || p.robloxName || '').trim();
    const online = aircraftData ? Object.keys(aircraftData).length : 0;
    return { label, online };
}

/**
 * The instruction this flight needs right now: the heading to the next leg and
 * the level it filed, derived only from the live values in a navigationSnapshot.
 * Everything unmeasured stays empty and is named in `missing`, so the panel can
 * say which part it cannot state rather than issuing a made-up clearance.
 */
function controllerInstruction(input) {
    const src = input || {};
    const nav = src.nav || {};
    const plan = src.plan || {};
    const callsign = String(src.callsign || plan.callsign || plan.ingameCallsign || '').trim().toUpperCase();
    const out = {
        callsign,
        heading: '',
        altitude: '',
        headingValue: null,
        altitudeFeet: null,
        targetFeet: null,
        leg: nav.leg || '',
        text: '',
        missing: [],
    };

    if (Number.isFinite(nav.recommendedHeading)) {
        const value = ((Math.round(nav.recommendedHeading) % 360) + 360) % 360;
        const hdg = String(value).padStart(3, '0');
        const dir = nav.turn && nav.turn.dir;
        out.headingValue = value;
        out.heading = dir === 'right' ? `TURN RIGHT HEADING ${hdg}`
            : dir === 'left' ? `TURN LEFT HEADING ${hdg}`
                : `MAINTAIN HEADING ${hdg}`;
    } else {
        out.missing.push('heading');
    }

    // The filed level is the target; the current altitude decides whether the
    // wording is climb, descend or maintain. A three-digit level is hundreds of
    // feet ("060" -> 6000 ft) - the same reading navigationSnapshot uses.
    const planned = parseFlightLevel(nav.plannedLevel) || parseFlightLevel(plan.flightLevel);
    const target = /^\d{3}$/.test(planned) ? parseInt(planned, 10) * 100 : null;
    out.targetFeet = target;
    if (target) {
        const current = Number.isFinite(nav.altitude) ? nav.altitude : null;
        out.altitudeFeet = current;
        const diff = current === null ? null : target - current;
        if (diff === null) out.altitude = `ALTITUDE ${target} FT`;
        else if (Math.abs(diff) < 150) out.altitude = `MAINTAIN ${target} FT`;
        else if (diff > 0) out.altitude = `CLIMB AND MAINTAIN ${target} FT`;
        else out.altitude = `DESCEND AND MAINTAIN ${target} FT`;
    } else {
        out.missing.push('level');
    }

    if (!callsign) out.missing.push('callsign');
    out.text = [callsign, [out.heading, out.altitude].filter(Boolean).join(', ')].filter(Boolean).join(', ');
    return out;
}

/**
 * The session phase, derived only from data that exists. With no matched
 * aircraft the state is WAITING - never "tracking". With no usable position,
 * the state is UNKNOWN rather than a phase the coordinates cannot establish.
 */
function sessionState(input) {
    const src = input || {};
    if (src.paused) return SESSION_STATES.PAUSED;
    if (!src.matched) return SESSION_STATES.WAITING;
    if (src.stale) return SESSION_STATES.INTERRUPTED;
    const info = src.info || {};
    const legs = src.legs || [];
    const depLeg = legs.find(l => l.kind === 'departure') || null;
    const arrLeg = legs.filter(l => l.kind === 'arrival').pop() || null;
    const pos = aircraftToWorld(info);
    const cursor = Number(src.cursor) || 0;
    const lastIndex = Math.max(0, legs.length - 1);

    if (!pos) return SESSION_STATES.UNKNOWN;

    const onGround = info.isOnGround === true || info.isTaxiing === true;
    const dArr = arrLeg && arrLeg.world ? distanceNm(pos, arrLeg.world) : null;
    const dDep = depLeg && depLeg.world ? distanceNm(pos, depLeg.world) : null;

    // On the ground at the arrival field, having got there, is the one landing
    // this data can establish: the aircraft is at the end of its own plan.
    if (onGround && dArr !== null && dArr <= WAYPOINT_RADIUS_NM && cursor >= lastIndex) return SESSION_STATES.COMPLETED;
    if (onGround && dDep !== null && dDep <= WAYPOINT_RADIUS_NM) return SESSION_STATES.DEPARTURE;
    if (onGround) return SESSION_STATES.DEPARTURE;
    if (cursor >= lastIndex || (dArr !== null && dArr <= 5)) return SESSION_STATES.ARRIVAL;
    return SESSION_STATES.EN_ROUTE;
}

/** The persisted draft's shape - one place both the page and the verifier use. */
const PLAN_FIELDS = [
    'ingameCallsign', 'callsign', 'robloxName', 'aircraft', 'flightRules',
    'depIcao', 'depRunway', 'arrIcao', 'arrRunway', 'flightLevel',
    'airportNameMode', 'fixes',
];

const UNSAFE_PLAN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlanField(field) {
    return typeof field === 'string' && PLAN_FIELDS.includes(field) && !UNSAFE_PLAN_KEYS.has(field);
}

function setPlanField(plan, field, value) {
    if (!plan || typeof plan !== 'object' || !isPlanField(field)) return false;
    Object.defineProperty(plan, field, { value, writable: true, enumerable: true, configurable: true });
    return true;
}

/** A draft as a plain object, so nothing from the DOM leaks into storage and
 *  an unknown/absent field can never come back as `undefined`. */
function sanitizeDraft(raw, airportInfo) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};
    for (const field of PLAN_FIELDS) {
        if (field === 'fixes') {
            const list = Array.isArray(src.fixes) ? src.fixes : [];
            out.fixes = list.map(f => String(f || '').trim().toUpperCase()).filter(Boolean).slice(0, 200);
        } else if (field === 'airportNameMode') {
            out.airportNameMode = src.airportNameMode === 'ident' ? 'ident' : 'full';
        } else if (field === 'flightLevel') {
            out.flightLevel = parseFlightLevel(src.flightLevel) || '';
        } else {
            out[field] = String(src[field] == null ? '' : src[field]).trim();
        }
    }
    // Airports must exist in this build's records, and a runway must belong to
    // its airport - a stored draft cannot introduce either.
    if (out.depIcao && !(airportInfo && airportInfo[out.depIcao])) out.depIcao = '';
    if (out.arrIcao && !(airportInfo && airportInfo[out.arrIcao])) out.arrIcao = '';
    if (out.depIcao && !validateRunway(airportInfo, out.depIcao, out.depRunway)) out.depRunway = '';
    if (out.arrIcao && !validateRunway(airportInfo, out.arrIcao, out.arrRunway)) out.arrRunway = '';
    if (out.flightRules) out.flightRules = out.flightRules.toUpperCase() === 'VFR' ? 'VFR' : (out.flightRules.toUpperCase() === 'IFR' ? 'IFR' : '');
    return out;
}

export {
    NM_TO_UNITS,
    FIX_WORLD_DIVISOR,
    FIX_WORLD_OFFSET_X,
    FIX_WORLD_OFFSET_Y,
    FLIGHT_LEVEL_MIN,
    FLIGHT_LEVEL_MAX,
    FLIGHT_LEVEL_STEP,
    WAYPOINT_RADIUS_NM,
    MAX_CURSOR_ADVANCE_PER_CYCLE,
    PASSED_LEG_GATE_NM,
    ROUTE_NON_FIX_WORDS,
    AIRPORT_NAME_MODES,
    SESSION_STATES,
    PLAN_FIELDS,
    flightLevelValues,
    parseFlightLevel,
    numOrNull,
    normalizeCallsign,
    airportEntries,
    runwayOptions,
    validateRunway,
    airportFieldValue,
    fixToWorld,
    aircraftToWorld,
    distanceNm,
    segmentDistanceNm,
    legGeometryNm,
    legBehind,
    legGateNm,
    turnGeometry,
    turnLeadNm,
    leadPointWorld,
    TURN_RATE_STANDARD_DEG_PER_SEC,
    TURN_BANK_MAX_DEG,
    bearingDeg,
    turnDegrees,
    turnLabel,
    routeTokens,
    routeString,
    parseRouteText,
    filedRouteFixes,
    routeFixesFor,
    validatePlan,
    buildCommand,
    buildLegs,
    advanceCursor,
    navigationSnapshot,
    controllerInstruction,
    clearanceRequest,
    onArrivalLeg,
    CLEARANCE_REQUEST_NM,
    trafficAdvisory,
    TRAFFIC_ALERT_NM,
    TRAFFIC_CAUTION_NM,
    findAircraftForPlan,
    waitingFor,
    sessionState,
    sanitizeDraft,
    isPlanField,
    setPlanField,
};
