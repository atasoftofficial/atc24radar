// =====================================================================
// ATASOFT ATC24 Radar - Centre Mode
// ---------------------------------------------------------------------
// En-route/Centre-oriented mode: pick an airspace (named after one of the
// fields on the chart), see which airborne aircraft are inside or transiting
// it, and generate a deterministic temporary route + required-heading guidance
// for any aircraft the Centre selects.
//
// HONESTY / DATA-SOURCE NOTES (please read before changing thresholds):
// - AIRSPACE GEOMETRY: the sector is now the one the CHART draws around the
//   field - src/airspace.js reads the boundary lines in
//   public/assets/boundaries.svg and closes them into a polygon ("chart
//   boundary" in the UI). It used to be a circle of configurable radius
//   around the airport's GroundOffsets point, which claimed the whole map as
//   airspace; that circle is kept only as the labelled fallback for a field
//   with no drawn boundary around it (labelled "no drawn boundary").
// - RUNWAY IN USE: the only *real* runway-in-use signal in this project is
//   whatever the controller has picked in the ATIS generator's dep/arr
//   runway selects (index.php #depRwy/#arrRwy) - and that only reflects the
//   airport currently loaded in the *main* airport selector, not whichever
//   destination a Centre-tracked aircraft happens to be headed to. There is
//   no upstream "runway in use" field (atis.php only returns an ATIS
//   letter). So for any destination that isn't the operator's currently
//   loaded airport, runway selection falls back to a wind-based heuristic
//   (land into the wind), and if no wind reading exists either, the runway
//   is left UNVERIFIED and no runway-specific final/approach waypoints are
//   generated - only a generic "airport vicinity" leg. Every route/label
//   using a resolved runway says which of these it came from.
// - RUNWAY POSITION: verified only when calibrated in RunwayThresholds.js
//   (same file/tool the extended-centerline feature uses); otherwise it's
//   the same airport-center + heading estimate used there, and is marked
//   "ESTIMATED".
// - REQUIRED ALTITUDE: this project has no published descent-profile or
//   field-elevation data, so there is no real crossing restriction to
//   quote. What IS shown is an explicitly-labelled ADVISORY altitude from a
//   standard 3-degree glideslope (318 ft/NM) toward the runway threshold -
//   pure geometry, marked "ADV" in the UI, never presented as filed data.
//   Required HEADING is always a real, deterministic bearing calculation
//   (never guessed).
// - CONFLICT DETECTION here is a flag only (two routes converging on the
//   same runway too close together in sequence). It does NOT auto-reroute
//   anyone - the Centre remains the authority on what instruction to give.
// =====================================================================
// The ?v= on these two is a cache-bust: they are plain data modules imported
// with no version string, so a browser (or an intermediary) holding an old
// copy would keep using e.g. an EMPTY RunwayThresholds.js and the runway
// calibration would silently not apply. Bump when either file changes.
import GroundOffsets from './data/GroundOffsets.js?v=444292522';
import RunwayThresholds from './data/RunwayThresholds.js?v=444292522';
import airportInfo from './data/AirportInfo.js?v=444292522';
// ATASOFT: the shared approach-line geometry (see src/approachLine.js) - the
// route builder's final segment and the ILS cone the controller sees are the
// same line, on every airport, instead of two independent estimates.
import { createApproachLines, APPROACH_WAYPOINT_NM } from './approachLine.js?v=444292522';
// ATASOFT: the airspace boundary is no longer invented here - it is the sector
// the chart draws around the field (see src/airspace.js). This module keeps the
// circle only as the documented fallback for a field with no drawn boundary.
import { getAirspaceZone, circleZone, zoneContains, zoneEdgeDistance, zonePathData, zoneRadiusStats } from './airspace.js?v=444292522';
// ATASOFT: the controller's own temporary airways (ARR/DEP/OFT), drawn by hand
// in the Route Workshop below and suggested per selected aircraft - pure logic
// plus browser storage, see src/centreRoutes.js.
import { ROUTE_KINDS, ROUTE_KIND_LABELS, ROUTE_KIND_DEFAULT_COLORS, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, suggestRouteFor, formatJoinHeading } from './centreRoutes.js?v=444292522';
// ATASOFT: live traffic separation and traffic-aware route planning. Pure
// geometry (no DOM), tested by tools/verify-traffic-ai.mjs.
import { planPath, planAvoidance, commandLines } from './trafficAdvisor.js?v=444292522';
import { isTrafficPointInMyArea, getAlertScope } from './emergency.js?v=444292522';
// ATASOFT: the panel's arrival briefing and the spoken-ATIS sentence share one
// formatter so the EXTIMATED runway and the readback can never disagree.
import { buildBriefing } from './arrivalBriefing.js?v=444292522';

// ATASOFT: the existing Node verifiers load this file with its import lines
// swapped out (they eval the shipped source, not a copy). Keep a local fallback
// for each imported helper so those checks still exercise the real route code
// instead of dying on a missing identifier; in the browser the imports above
// are always present and the fallbacks are never used.
const planPathSafe = typeof planPath === 'function'
    ? planPath
    : () => ({ points: [], lengthNM: 0, conflictSamples: 0, offsetNM: 0 });
const planAvoidanceSafe = typeof planAvoidance === 'function' ? planAvoidance : () => null;
const commandLinesSafe = typeof commandLines === 'function' ? commandLines : () => [];
// The standalone Centre test harnesses strip imports; when the real helper is
// present, every AUTO ALTITUDE/AUTO HEADING pair must be inside the selected
// station airspace, exactly like the emergency traffic engine.
const trafficPointInMyAreaSafe = typeof isTrafficPointInMyArea === 'function'
    ? isTrafficPointInMyArea : () => true;
const buildBriefingSafe = typeof buildBriefing === 'function' ? buildBriefing : (input = {}) => {
    const runway = input.runway ? String(input.runway) : null;
    const alternates = Array.isArray(input.alternates) ? input.alternates.filter(r => r !== runway) : [];
    const arrivals = Math.max(0, Number(input.arrivals) || 0);
    const departures = Math.max(0, Number(input.departures) || 0);
    const occupiedBy = Array.isArray(input.occupiedBy)
        ? input.occupiedBy.map(value => String(value || '').trim()).filter(Boolean)
        : [];
    return {
        icao: String(input.icao || '').toUpperCase(), runway,
        runwayText: runway ? `RWY ${runway}` : 'UNKNOWN',
        alternates, alternatesText: alternates.length ? alternates.join(' / ') : 'None',
        arrivals, departures,
        trafficText: `${arrivals} Arrivals · ${departures} Departures`,
        occupied: !!input.occupied,
        occupiedBy,
        occupiedText: input.occupied
            ? `RUNWAY OCCUPIED${occupiedBy.length ? ` - ${occupiedBy.join(', ')}` : ''}`
            : '',
        goAround: input.goAround || null,
        source: input.source || '',
        estimated: input.estimated !== false,
        sequence: input.sequence || null,
        sequenceText: '',
        traffic: Array.isArray(input.traffic) ? input.traffic : [],
        runwayChecks: Array.isArray(input.runwayChecks) ? input.runwayChecks : [],
        windText: input.windText || '',
    };
};

const NM_TO_UNITS = 3307.14286 / 100; // world SVG units per nautical mile - matches main.js/emergency.js

// Real bounds of the shared map coordinate space.
//
// IMPORTANT (bug fix): main.js loads coast.svg into #map-svg and then runs
//   viewBox.x = -bbox.width / 2; viewBox.y = -bbox.height / 2;
// i.e. it re-centres the whole world on the origin. Aircraft positions,
// GroundOffsets airport points and everything else here are expressed in
// that origin-centred space, so they range roughly -482..482 x, -460..460 y
// (most airports are even at negative coordinates - e.g. IRFD x=-40, IBTH
// y=-49). The old value used the raw file viewBox (0..963 / 0..920), which
// does not overlap that space, so EVERY route was rejected with
// "Waypoint CWPT01 outside the valid map area" - the reported Centre-mode
// failure. coast.svg's own viewBox is 963.54999 x 920.03003, so the true
// centred half-extents are half of that.
const MAP_BOUNDS = {
    minX: -481.774995, minY: -460.015015,
    maxX: 481.774995, maxY: 460.015015
};

// ATASOFT: advisory required altitude. This project has no vertical-profile
// or field-elevation data, so this is NOT telemetry - it is a standard
// 3.00 deg glideslope (6076.12 ft/NM * tan(3deg) = 318 ft/NM) advisory
// computed purely from a waypoint's along-track distance to the runway
// threshold (or the airport reference point when no runway is resolved).
// It is labelled "ADV" everywhere it is surfaced so nobody mistakes it for
// a real crossing restriction.
const ADVISORY_FT_PER_NM = 318;
const ADVISORY_MAX_FT = 45000;
function advisoryAltitudeFt(distToThresholdNM) {
    if (!Number.isFinite(distToThresholdNM) || distToThresholdNM < 0) return null;
    return Math.min(Math.round((distToThresholdNM * ADVISORY_FT_PER_NM) / 100) * 100, ADVISORY_MAX_FT);
}

const airportPoints = Object.entries(GroundOffsets).map(([code, d]) => ({ code, cx: d.x, cy: d.y }));
function getAirportPoint(icao) {
    return airportPoints.find(a => a.code === icao) || null;
}

// ATASOFT: the approach lines themselves. MAP_BOUNDS keeps every waypoint it
// hands out inside the painted map - shortened ALONG the line, never pushed
// sideways onto it (that is what used to bend the final off the runway).
const approachLines = createApproachLines({
    thresholds: RunwayThresholds,
    airports: airportPoints,
    live: () => (typeof window !== 'undefined' && window.__atasoftRunwayThresholds)
        ? window.__atasoftRunwayThresholds()
        : null,
    bounds: MAP_BOUNDS,
});

function parseRunwayHeadingDeg(rwy) {
    const m = String(rwy).trim().match(/^(\d{1,2})\s*[LCR]?$/i);
    if (!m) return null;
    return (parseInt(m[1], 10) * 10) % 360;
}

// The runway's approach line, from the shared definition (src/approachLine.js):
// the chart's own course wins over the runway's name, and a live calibration
// from main.js's Calibration mode wins over the committed file - so clicking a
// threshold in the Approach Selector moves the route's runway point with it.
function getRunwayGeometry(icao, rwy) {
    const line = approachLines.getApproachLine(icao, rwy);
    if (!line) return null;
    return {
        rwy,
        tx: line.tx, ty: line.ty,
        dirX: line.dirX, dirY: line.dirY,
        approachHdg: line.outward,
        verified: line.verified,
        line,
    };
}

function bearingDeg(fromX, fromY, toX, toY) {
    const dx = toX - fromX, dy = toY - fromY;
    let b = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (b < 0) b += 360;
    return b;
}

// ATASOFT: "REQ HDG LEFT 180" - a heading alone doesn't say which way to
// turn. The shortest turn from the current heading to the required heading
// is a real calculation (never guessed), so it is safe to state; within a
// few degrees there is nothing to turn and the direction is omitted.
const TURN_STRAIGHT_TOLERANCE_DEG = 4;
// The signed shortest turn from one heading to another, -180..180. One
// formula, used by the turn wording below and by the arrival runway scoring
// (how much of a turn a runway's course costs this aircraft).
function signedTurnDeg(fromHeading, toHeading) {
    if (!Number.isFinite(fromHeading) || !Number.isFinite(toHeading)) return null;
    return ((toHeading - fromHeading + 540) % 360) - 180;
}
// ATASOFT: exported so the HDG (vector-to-point) tool states the turn the same
// way Centre mode does - one tolerance, one wording, no second opinion about
// what counts as "straight ahead".
export function turnDirection(fromHeading, toHeading) {
    const diff = signedTurnDeg(fromHeading, toHeading);
    if (diff === null) return null;
    if (Math.abs(diff) <= TURN_STRAIGHT_TOLERANCE_DEG) return null;
    return diff > 0 ? 'RIGHT' : 'LEFT';
}

// "LEFT 180", "180" or "UNAVAILABLE" - shared by the map label, the waypoint
// box and the info panel so all three read the same.
function formatReqHeading(heading, turn) {
    if (heading == null || !Number.isFinite(heading)) return 'UNAVAILABLE';
    const num = String(Math.round(heading)).padStart(3, '0');
    return turn ? `${turn} ${num}` : num;
}

// The route panel is inserted with innerHTML by main.js. Every value that can
// originate in the live feed (callsigns, filed airports, route reasons) must be
// escaped before it is put in that markup.
function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

function distNM(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1) / NM_TO_UNITS;
}

/** The FILED callsign for an aircraft id, with the feed handle only as fallback. */
function displayCallsign(id, data) {
    const info = data && data[id];
    const plan = info && info.flightPlan;
    const filed = plan && typeof plan.callsign === 'string' ? plan.callsign.trim() : '';
    return filed || String(id);
}

/** The same translation for panel strings that do not already have the feed map. */
function currentCallsign(id) {
    const data = (typeof window !== 'undefined' && typeof window.__atasoftAircraftData === 'function')
        ? window.__atasoftAircraftData()
        : null;
    return displayCallsign(id, data);
}

function inMapBounds(x, y) {
    return x >= MAP_BOUNDS.minX && x <= MAP_BOUNDS.maxX && y >= MAP_BOUNDS.minY && y <= MAP_BOUNDS.maxY;
}

// --- wind, self-contained (mirrors main.js's getAirportWind - see that for
// why: avoiding a circular import into main.js) ---
function resolveAirportWind(icao, aircraftData) {
    const a = getAirportPoint(icao);
    let best = null, bestDist = Infinity;
    for (const ac of Object.values(aircraftData)) {
        if (!ac || !ac.wind || !ac.position) continue;
        const parts = String(ac.wind).split('/');
        if (parts.length < 2) continue;
        const dir = parseInt(parts[0], 10), spd = parseInt(parts[1], 10);
        if (!Number.isFinite(dir) || !Number.isFinite(spd)) continue;
        if (!a) return { dir, spd };
        const d = distNM(ac.position.x / 100, ac.position.y / 100, a.cx, a.cy);
        const onGround = ac.isOnGround === true || ac.isTaxiing === true;
        if (onGround && d < 2 && d < bestDist) { bestDist = d; best = { dir, spd }; }
    }
    return best;
}

// --- published ATIS arrival/departure runways (ws.awdevsoftware.org/atis) ---
// ATASOFT: a route's arrival runway must come from the *published* ATIS, not
// from a guess. That feed carries one entry per airport with a structured
// "DEP RWY .. ARR RWY .." line, which is the only authoritative runway
// source available to this client - and because it covers every airport at
// once, an approach line can be built correctly without the operator having
// that particular airport open in the ATIS panel.
//
// Reached through the same-origin atis-list.php proxy (upstream is the
// ws.awdevsoftware.org feed the rest of this client already uses - see
// data.php / controllers.php / airport-flights.php). Calling the upstream
// straight from the browser would be a cross-origin request.
const ATIS_LIST_URL = 'atis-list.php';
const ATIS_REFRESH_MS = 15000;
const atisByAirport = new Map(); // ICAO -> { arr: [], dep: [], letter, editor, fetchedAt }
let atisLastFetchAt = 0;
let atisFetchInFlight = false;

function parseRunwayTokens(text) {
    return String(text).toUpperCase().split(/[^0-9LCR]+/).filter(t => /^\d{1,2}[LCR]?$/.test(t));
}

// "DEP RWY 26 ARR RWY 26" / "DEP RWY 7 11 15 ARR RWY 7 11 15" - ATIS entries
// are pre-split into `lines`, but fall back to the raw `content` field so
// the parser still works if an entry only carries content.
function parseAtisRunways(entry) {
    const lines = (Array.isArray(entry.lines) && entry.lines.length)
        ? entry.lines
        : String(entry.content || '').split('\n');
    const out = { arr: [], dep: [] };
    for (const raw of lines) {
        const line = String(raw).trim();
        const both = /^DEP\s+RWY\s+(.+?)\s+ARR\s+RWY\s+(.+)$/i.exec(line);
        if (both) {
            out.dep = parseRunwayTokens(both[1]);
            out.arr = parseRunwayTokens(both[2]);
            break;
        }
        const arrOnly = /^ARR\s+RWY\s+(.+)$/i.exec(line);
        if (arrOnly && !out.arr.length) out.arr = parseRunwayTokens(arrOnly[1]);
        const depOnly = /^DEP\s+RWY\s+(.+)$/i.exec(line);
        if (depOnly && !out.dep.length) out.dep = parseRunwayTokens(depOnly[1]);
    }
    return out;
}

// ATASOFT: "119/01" - the ATIS wind line (dd/ss, direction the wind blows
// FROM). Published once per airport in the same feed the arrival runways come
// from, so the runway allocation below can use a real field wind for every
// airport instead of only for the one the operator has open.
function parseAtisWind(entry) {
    const lines = (Array.isArray(entry.lines) && entry.lines.length)
        ? entry.lines
        : String(entry.content || '').split('\n');
    for (const raw of lines) {
        const m = /^\s*(\d{3}|VRB)\s*\/\s*(\d{2,3})\b/i.exec(String(raw));
        if (!m) continue;
        const spd = parseInt(m[2], 10);
        if (!Number.isFinite(spd)) continue;
        return { dir: /^VRB$/i.test(m[1]) ? null : parseInt(m[1], 10), spd };
    }
    return null;
}

async function refreshAtisRunways() {
    if (atisFetchInFlight || Date.now() - atisLastFetchAt < ATIS_REFRESH_MS) return;
    atisFetchInFlight = true;
    try {
        const res = await fetch(ATIS_LIST_URL, { cache: 'no-store' });
        if (!res.ok) return;
        const list = await res.json();
        if (!Array.isArray(list)) return;
        const next = new Map();
        for (const entry of list) {
            const icao = String(entry.airport || '').toUpperCase();
            if (!/^[A-Z]{4}$/.test(icao)) continue;
            const parsed = parseAtisRunways(entry);
            next.set(icao, {
                arr: parsed.arr, dep: parsed.dep,
                wind: parseAtisWind(entry),
                letter: entry.letter || null, editor: entry.editor || null,
                fetchedAt: Date.now()
            });
        }
        // Only replace once something actually parsed - a truncated or
        // malformed response must not wipe out a good previous parse.
        if (next.size) {
            atisByAirport.clear();
            for (const [k, v] of next) atisByAirport.set(k, v);
        }
        atisLastFetchAt = Date.now();
    } catch (_) {
        // Proxy/upstream unreachable - keep the previous parse, retry next cycle.
    } finally {
        atisFetchInFlight = false;
        // Throttle failures too: the panel asks for a briefing once a second,
        // and an unreachable ATIS endpoint must not turn that into one request
        // per second per selected aircraft.
        atisLastFetchAt = Date.now();
    }
}

// --- arrival runway allocation -------------------------------------------
// ATASOFT: which published arrival runway an aircraft is actually given.
//
// This used to compare the aircraft's track-to-the-field with the heading
// implied by the runway NAME and take the nearest. That is not the decision a
// controller makes, and on a field whose published arrival runways are 20 and
// 31 it sent nearly every arrival to the same one (a track of 353 is "closer"
// to 31's 308 than to 20's 200, even when the aircraft is already positioned
// on 20's approach side and 31 means landing with a 20 kt tailwind). The cost
// below is the real decision, in order of importance:
//   1. FAR SIDE: can the aircraft join this runway's approach line directly,
//      or is it on the far side of the threshold and would have to overfly the
//      field first? A big fixed penalty - this is safety/flow, not preference.
//   2. WIND: land into wind; the crosswind component is counted too. Wind is
//      the published ATIS wind (real, for every airport) or, failing that, a
//      wind reported by an aircraft on the ground at that field.
//   3. LOAD: how many arrivals are already sequenced on that runway, so a
//      second and third arrival are not stacked onto the same runway when the
//      other published runway is just as usable (the "everyone on one runway"
//      complaint) - deliberately the weakest term, so it can never push an
//      aircraft onto a runway it would have to overfly.
// Every term is real data, and the reasons are reported in runwayInfo.reason.
const FAR_SIDE_PENALTY = 180;       // points
const LOAD_PENALTY_PER_AC = 22;     // points per arrival already sequenced there
const PERP_PENALTY_PER_NM = 1.5;    // join geometry
const MAX_PERP_PENALTY_NM = 12;
const HEADWIND_REWARD_KTS = 1.4;    // points per kt of headwind
const CROSSWIND_PENALTY_KTS = 0.9;  // points per kt of crosswind

// The wind the allocation uses: the published ATIS wind for that field when
// the feed carries one, otherwise a wind reported by an aircraft sitting on
// the ground there (the only other real wind source in this project).
function getAirportWind(icao, aircraftData) {
    const atis = atisByAirport.get(icao);
    if (atis && atis.wind && Number.isFinite(atis.wind.spd)) {
        return { dir: atis.wind.dir, spd: atis.wind.spd, source: `ATIS${atis.letter ? ' ' + atis.letter : ''} wind` };
    }
    const w = resolveAirportWind(icao, aircraftData);
    return w ? { ...w, source: 'wind reported by a ground aircraft' } : null;
}

// Arrivals already sequenced on each runway of this field (advisory load).
function arrivalLoadByRunway(icao, excludeId) {
    const load = new Map();
    for (const [id, r] of activeRoutes.entries()) {
        if (id === excludeId) continue;
        if (!r.destinationIcao || r.destinationIcao !== icao || r.emergency) continue;
        if (r.state === 'INVALID') continue;
        const rwy = (r.runwayInfo && r.runwayInfo.name) || null;
        if (rwy) load.set(rwy, (load.get(rwy) || 0) + 1);
    }
    return load;
}

function scoreArrivalRunway(icao, rwy, ac, wind, load) {
    const line = approachLines.getApproachLine(icao, rwy);
    if (!line) return null;
    const x = ac.position.x / 100, y = ac.position.y / 100;
    const off = approachLines.offsetFromLine(line, x, y);
    const track = bearingDeg(x, y, line.tx, line.ty);
    const headingChange = Math.abs(signedTurnDeg(line.inbound, track) ?? 180);
    const perpNM = Math.abs(off.perpNM);
    const farSide = off.alongNM < 0;
    const joinCost = (farSide ? FAR_SIDE_PENALTY + headingChange * 0.5 : headingChange)
        + Math.min(perpNM, MAX_PERP_PENALTY_NM) * PERP_PENALTY_PER_NM;
    let windCost = 0, headwindKt = null, crosswindKt = null;
    if (wind && Number.isFinite(wind.dir) && Number.isFinite(wind.spd)) {
        const head = wind.spd * Math.cos((line.inbound - wind.dir) * Math.PI / 180);
        headwindKt = head;
        crosswindKt = Math.sqrt(Math.max(0, wind.spd * wind.spd - head * head));
        windCost = -HEADWIND_REWARD_KTS * head + CROSSWIND_PENALTY_KTS * crosswindKt;
    }
    const loadN = load.get(rwy) || 0;
    return {
        rwy, line, off, farSide, headingChange, perpNM, headwindKt, crosswindKt, loadN,
        joinCost, windCost, loadCost: loadN * LOAD_PENALTY_PER_AC,
        total: joinCost + windCost + loadN * LOAD_PENALTY_PER_AC,
    };
}

function describeRunwayScore(s) {
    const bits = [s.farSide ? 'FAR SIDE (would overfly the field)' : 'direct join',
        `${Math.round(s.headingChange)} deg onto the course`];
    if (s.headwindKt != null) bits.push(`${Math.round(s.headwindKt)} kt headwind, ${Math.round(s.crosswindKt)} kt crosswind`);
    if (s.loadN) bits.push(`${s.loadN} already sequenced there`);
    return `RWY ${s.rwy}: ${bits.join(', ')}`;
}

// Every published candidate scored for this aircraft - the alternatives the
// Centre keeps watching in the background. Returns
//   { best, scores, alternates }
// where best is the winner (null when nothing can be scored) and alternates
// are the losers written as text, for the record ONLY (see the lock below).
function evaluateRunways(icao, candidates, ac, aircraftData) {
    if (!candidates || !candidates.length) return { best: null, scores: [], alternates: [] };
    if (!ac || !ac.position) return { best: null, scores: [], alternates: [] };
    const wind = getAirportWind(icao, aircraftData);
    const load = arrivalLoadByRunway(icao, ac.id);
    const scores = [];
    for (const rwy of candidates) {
        const s = scoreArrivalRunway(icao, rwy, ac, wind, load);
        if (s) scores.push(s);
    }
    if (!scores.length) return { best: null, scores: [], alternates: [] };
    scores.sort((a, b) => a.total - b.total);
    return {
        best: scores[0],
        wind,
        scores,
        alternates: scores.slice(1).map(s => ({ rwy: s.rwy, total: Math.round(s.total), why: describeRunwayScore(s) })),
    };
}

// Returns { name, reason, scores } - name null only when nothing is known.
// The reason describes THE RUNWAY THAT WAS CHOSEN. The alternatives that lost
// are deliberately NOT listed here (that is what the lock below is fed from):
// they stay in `alternates`, which the route keeps for the tools and for the
// Centre's own accounting, and is never put on screen.
function chooseArrivalRunway(icao, candidates, ac, aircraftData) {
    if (!candidates || !candidates.length) return { name: null, reason: null, scores: [], alternates: [] };
    const evaluation = evaluateRunways(icao, candidates, ac, aircraftData);
    if (!evaluation.best) {
        return { name: candidates[0], reason: 'first published runway (no approach line known)', scores: [], alternates: [] };
    }
    const best = evaluation.best;
    return {
        name: best.rwy,
        reason: `chosen - ${describeRunwayScore(best).slice(`RWY ${best.rwy}: `.length)}`
            + (evaluation.wind ? ` (${evaluation.wind.source})` : ' (no wind data)'),
        scores: evaluation.scores,
        alternates: evaluation.alternates,
    };
}

// =====================================================================
// RUNWAY LOCK - one flight, one runway, until something real happens
// ---------------------------------------------------------------------
// THE BUG THIS FIXES: every 3 s cycle re-scored the runways from the aircraft's
// live position, the live wind and the current queue, and a route whose runway
// name changed was rebuilt from scratch. Two of those three inputs move every
// few seconds, so a route inside a busy sequence - or one crossing a wind that
// is reported to the nearest knot - flipped between two runways and was rebuilt
// again and again: the "the route keeps changing" report.
//
// THE RULE NOW: the first runway a flight is given is LOCKED to that flight.
// Every cycle still scores every candidate (the alternatives are still being
// watched, and they live on the route as `alternates`), but the flight keeps
// the runway it has unless one of these is true:
//   * the locked runway is no longer in the candidate list at all - it stopped
//     being published, or the operator changed the ATIS panel: a real change,
//     so the lock is dropped immediately;
//   * another runway beats the locked one by more than RUNWAY_LOCK_MARGIN
//     points AND the lock has been held for at least RUNWAY_LOCK_MIN_DWELL_MS.
//     The margin is far larger than the noise between two cycles (a wind shift
//     of a few knots, one more aircraft in the queue), so only a genuine
//     change - a wind reversal, a runway change with traffic on it - moves it.
// Nothing here is invented: the same scoring that made the first choice makes
// every later one, and a switch records why it happened.
const RUNWAY_LOCK_MARGIN = 60;              // points the challenger must win by
const RUNWAY_LOCK_MIN_DWELL_MS = 20000;     // ...and the lock must be this old
const runwayLocks = new Map();              // aircraftId -> { icao, rwy, lockedAt, source, previous }

function clearRunwayLock(id) {
    runwayLocks.delete(id);
}

/** The runway one flight is on, and why - see the block comment above. */
function decideArrivalRunway(icao, candidates, ac, aircraftData, options) {
    const id = options && options.id;
    const evaluation = evaluateRunways(icao, candidates, ac, aircraftData);
    const fallback = (!candidates || !candidates.length) ? null : candidates[0];
    if (!evaluation.best) {
        return {
            name: fallback,
            reason: fallback ? 'first published runway (no approach line known)' : null,
            scores: [],
            alternates: [],
            switchedFrom: null,
        };
    }

    const lock = id ? runwayLocks.get(id) : null;
    let best = evaluation.best;
    let switchedFrom = null;
    let kept = false;

    if (lock && lock.icao === icao && lock.rwy !== best.rwy) {
        const held = evaluation.scores.find(s => s.rwy === lock.rwy);
        const stillOffered = evaluation.scores.some(s => s.rwy === lock.rwy);
        const margin = held ? (held.total - best.total) : Infinity;
        const dwellMs = Date.now() - (Number(lock.lockedAt) || 0);
        if (held && stillOffered && (margin < RUNWAY_LOCK_MARGIN || dwellMs < RUNWAY_LOCK_MIN_DWELL_MS)) {
            best = held;
            kept = true;
        } else {
            switchedFrom = lock.rwy;
        }
    }

    if (id) {
        const sameAsLock = lock && lock.icao === icao && lock.rwy === best.rwy;
        runwayLocks.set(id, {
            icao,
            rwy: best.rwy,
            // The clock starts when the runway is picked or changed, never on a
            // re-affirmation, so "how long has this flight been on it" stays
            // true across every cycle in between.
            lockedAt: (sameAsLock || kept) && Number(lock.lockedAt) ? lock.lockedAt : Date.now(),
            source: (options && options.source) || null,
            previous: switchedFrom || (lock && lock.previous) || null,
        });
    }

    const reason = kept
        ? `${describeRunwayScore(best)} - kept (this flight is locked to it)`
            + (evaluation.wind ? ` (${evaluation.wind.source})` : '')
        : `chosen - ${describeRunwayScore(best).slice(`RWY ${best.rwy}: `.length)}`
            + (evaluation.wind ? ` (${evaluation.wind.source})` : ' (no wind data)')
            + (switchedFrom ? ` (changed from RWY ${switchedFrom})` : '');

    return {
        name: best.rwy,
        reason,
        scores: evaluation.scores,
        alternates: evaluation.alternates,
        switchedFrom,
    };
}

// --- runway resolution (see header notes and the lock above) ---
function resolveDestinationRunway(icao, aircraftData, ac, options) {
    // 1) Published ATIS (ws.awdevsoftware.org/atis via atis-list.php).
    const atis = atisByAirport.get(icao);
    if (atis && atis.arr.length) {
        const letter = atis.letter ? ` ${atis.letter}` : '';
        const chosen = decideArrivalRunway(icao, atis.arr, ac, aircraftData, {
            id: options && options.id,
            source: `ATIS${letter} published, ARR RWY ${atis.arr.join('/')}`,
        });
        return {
            name: chosen.name,
            source: `ATIS${letter} published, ARR RWY ${atis.arr.join('/')}`,
            reason: chosen.reason,
            confidence: 'HIGH',
            candidates: atis.arr.slice(),
            alternates: chosen.alternates,
            switchedFrom: chosen.switchedFrom,
            scores: chosen.scores,
        };
    }

    try {
        const arrRwyEl = document.getElementById('arrRwy');
        const mainAirportValue = window.__atasoftMainAirportValue ? window.__atasoftMainAirportValue() : null;
        if (mainAirportValue === icao && arrRwyEl) {
            const picked = Array.from(arrRwyEl.selectedOptions).map(o => o.value).filter(Boolean);
            if (picked.length) {
                const chosen = decideArrivalRunway(icao, picked, ac, aircraftData, {
                    id: options && options.id,
                    source: 'operator-set ATIS panel (no published ATIS for this field)',
                });
                return {
                    name: chosen.name,
                    source: 'operator-set ATIS panel (no published ATIS for this field)',
                    reason: chosen.reason,
                    confidence: 'HIGH',
                    candidates: picked.slice(),
                    alternates: chosen.alternates,
                    switchedFrom: chosen.switchedFrom,
                    scores: chosen.scores,
                };
            }
        }
    } catch (_) {}

    const runways = (airportInfo[icao] && airportInfo[icao].runways) || [];
    const wind = getAirportWind(icao, aircraftData);
    if (wind && runways.length) {
        const chosen = decideArrivalRunway(icao, runways, ac, aircraftData, {
            id: options && options.id,
            source: `Runway estimate from ${wind.source} (landing into wind)`,
        });
        if (chosen.name) {
            return {
                name: chosen.name,
                source: `Runway estimate from ${wind.source} (landing into wind)`,
                reason: chosen.reason,
                confidence: 'MEDIUM',
                candidates: runways.slice(),
                alternates: chosen.alternates,
                switchedFrom: chosen.switchedFrom,
                scores: chosen.scores,
            };
        }
    }
    return { name: null, source: 'Unavailable - no ATIS or wind data for this airport', confidence: 'NONE', alternates: [] };
}

// =====================================================================
// TRAFFIC PLAN - every airport, every cycle
// ---------------------------------------------------------------------
// One accounting pass over the traffic the Centre is tracking, so that no
// decision below is made in isolation per aircraft:
//   * arrivals on the same runway are put IN SEQUENCE - order, gap in NM and
//     in seconds, who is immediately ahead. The sequence-conflict flag and
//     the GO AROUND call both read this single source of truth;
//   * every arrival gets its OWN entry point. The published gate is the first
//     aircraft's entry; each aircraft behind it joins a spacing step further
//     out along the same approach line (miles-in-trail), so arrivals do not
//     all funnel through one point at the same time. A flight that is already
//     inside its own entry turns in abreast of itself instead (see
//     approachLine.js);
//   * DEPARTURES are accounted for as well: an aircraft on the ground with a
//     flight plan out of this field is predicted onto the published ATIS
//     departure runway (or, with none published, the wind-favourable runway
//     of the field) and counted as traffic on that runway;
//   * an arrival that is ON FINAL and cannot land - runway occupied, or
//     landing traffic inside the spacing minima ahead - is advised
//     REQ GO AROUND instead of a heading.
// Inputs are all real: positions, ground speeds, published ATIS runways and
// wind, and the aircraft physically on a runway (emergency.js). Estimates
// (ETAs, predicted departure runway) are labelled as estimates where shown.
// =====================================================================
const ARRIVAL_SPACING_NM = 2.5;      // trail step per aircraft ahead
const MAX_ENTRY_STRETCH_NM = 7.5;    // ...capped so the entry stays usable
const SEQUENCE_CONFLICT_NM = 3.0;    // closer than this in trail = conflict
const SEQUENCE_CONFLICT_SEC = 60;
const GO_AROUND_SPACING_NM = 2.0;    // landing traffic closer than this...
const GO_AROUND_SPACING_SEC = 45;    // ...or this close in time = go around
const FINAL_ZONE_NM = 3.0;           // "on final" = inside this of the threshold
const FINAL_CORRIDOR_NM = 1.0;       // ...and this close to the centreline

let trafficPlan = new Map(); // icao -> plan (rebuilt every cycle)
// ATASOFT: one separation instruction per aircraft, recomputed every Centre
// cycle from live vectors so the distance, clock position and command never
// lag behind the aircraft. The panel and the notification cards read these,
// never a second opinion.
const trafficAdvice = new Map(); // aircraftId -> planAvoidance result
// Same close-range window as the TA engine (4 NM): a pair further apart must
// not generate an AUTO ALTITUDE/HEADING card just because a 120 s prediction
// says it could meet later.
const CENTRE_TRAFFIC_ADVICE_RANGE_NM = 4;
// If the Centre cycle stops (mode off or an exception), an old command must not
// stay on screen forever.
const TRAFFIC_ADVICE_STALE_MS = 8000;
function resetTrafficAdvice() {
    trafficAdvice.clear();
}

// Who is "ours" for a Centre card. The Centre airspace picker is the selected
// airspace in Centre Mode (even if the main airport selector points at a
// neighbouring field); fall back to the main station predicate when the
// picker has no known field. Alert Scope still wins: 'off' silences every
// traffic card and 'all' applies to the whole feed, exactly like emergency.js.
function trafficPointInCentreArea(x, y) {
    const scope = typeof getAlertScope === 'function' ? getAlertScope() : 'all';
    if (scope === 'off') return false;
    if (scope === 'all') return true;
    const icao = String(centreState.airspaceIcao || '').trim().toUpperCase();
    const center = icao ? getAirportPoint(icao) : null;
    if (!center) return trafficPointInMyAreaSafe(x, y);
    let zone = null;
    try {
        const mapSvg = (typeof document !== 'undefined' && document && typeof document.getElementById === 'function')
            ? document.getElementById('map-svg') : null;
        zone = getAirspaceZone(mapSvg, icao, centreState.radiusNM * NM_TO_UNITS);
    } catch (_) { zone = null; }
    const chartDerived = !!(zone && zone.chartDerived);
    if (!zone) zone = circleZone(center.cx, center.cy, centreState.radiusNM * NM_TO_UNITS);
    if (!zoneContains(zone, x, y)) return false;
    // The chart-drawn sector is the authoritative boundary. Only the wide
    // fallback circle needs the nearest-field ownership rule (same as the TA
    // scope) so it cannot claim a neighbouring field's traffic.
    if (chartDerived) return true;
    let nearest = null, bestD = Infinity;
    for (const a of airportPoints) {
        const d = Math.hypot(x - a.cx, y - a.cy) / NM_TO_UNITS;
        if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && (!nearest || a.code < nearest.code))) {
            bestD = d;
            nearest = a;
        }
    }
    return !nearest || bestD > 25 || nearest.code === icao;
}

// Who is physically on which runway, as reported by emergency.js.
function runwayOccupancySnapshot() {
    try {
        if (typeof window !== 'undefined' && typeof window.__atasoftRunwayOccupancy === 'function') {
            return window.__atasoftRunwayOccupancy() || [];
        }
    } catch (_) {}
    return [];
}

// The runway this field's departures will use, from the published ATIS
// departure runways and the wind (most headwind). It predicts a runway, never
// a clearance.
function predictDepartureRunway(icao, aircraftData) {
    const atis = atisByAirport.get(icao);
    const named = (airportInfo[icao] && airportInfo[icao].runways) || [];
    const published = !!(atis && atis.dep && atis.dep.length);
    const candidates = published ? atis.dep.slice() : named.slice();
    if (!candidates.length) return { name: null, source: 'no runway data for this field' };
    const wind = getAirportWind(icao, aircraftData);
    let best = candidates[0], bestHead = -Infinity;
    for (const rwy of candidates) {
        const line = approachLines.getApproachLine(icao, rwy);
        const hdg = line ? line.inbound : parseRunwayHeadingDeg(rwy);
        if (hdg === null || hdg === undefined) continue;
        // Best headwind among the published departure runways - the same
        // "land into wind" rule the arrivals use.
        const head = (wind && Number.isFinite(wind.dir)) ? wind.spd * Math.cos((hdg - wind.dir) * Math.PI / 180) : 0;
        if (head > bestHead) { bestHead = head; best = rwy; }
    }
    return {
        name: best,
        source: (published
            ? `ATIS${atis.letter ? ' ' + atis.letter : ''} published, DEP RWY ${candidates.join('/')}`
            : 'airport runway list (no published DEP runway)')
            + (wind ? `, ${wind.source}` : ', no wind data'),
    };
}

// How many arrivals this aircraft is behind on its own runway - used at route
// build time to place its entry point one spacing step further out per
// aircraft ahead. Deterministic: ties are broken by aircraft id.
function arrivalsAheadForEntry(icao, rwy, id, distToThresholdNM) {
    let ahead = 0;
    for (const [otherId, r] of activeRoutes.entries()) {
        if (otherId === id) continue;
        if (!r.destinationIcao || r.destinationIcao !== icao || r.emergency) continue;
        if (r.state === 'INVALID' || r.state === 'COMPLETED') continue;
        if (((r.runwayInfo && r.runwayInfo.name) || null) !== (rwy || null)) continue;
        const ac = (typeof window !== 'undefined' && typeof window.__atasoftAircraftData === 'function')
            ? window.__atasoftAircraftData()[otherId] : null;
        const last = r.waypoints[r.waypoints.length - 1];
        if (!ac || !ac.position || !last) continue;
        const d = distNM(ac.position.x / 100, ac.position.y / 100, last.x, last.y);
        if (d < distToThresholdNM - 1e-6 || (Math.abs(d - distToThresholdNM) <= 1e-6 && otherId < id)) ahead++;
    }
    return ahead;
}

// Can this arrival actually land? Only asked of an aircraft that IS on final.
// Returns a reason, or null when nothing is in the way.
function goAroundReason(route, ac, plan, occupancy, aircraftData) {
    const icao = route.destinationIcao;
    const rwy = (route.runwayInfo && route.runwayInfo.name) || null;
    if (!icao || !rwy) return null;
    const last = route.waypoints[route.waypoints.length - 1];
    if (!last) return null;
    const x = ac.position.x / 100, y = ac.position.y / 100;
    const distToThresholdNM = distNM(x, y, last.x, last.y);
    const line = approachLines.getApproachLine(icao, rwy);
    const onFinal = distToThresholdNM <= FINAL_ZONE_NM
        && (!line || Math.abs(approachLines.offsetFromLine(line, x, y).perpNM) <= FINAL_CORRIDOR_NM);
    if (!onFinal) return null;

    const occ = occupancy.find(o => o.icao === icao && o.rwy === rwy && o.ids.some(i => i !== route.aircraftId));
    if (occ) {
        const others = occ.ids.filter(i => i !== route.aircraftId);
        return `RWY ${rwy} occupied by ${others.map(id => displayCallsign(id, aircraftData)).join(', ')} (${Math.round(occ.maxSpeedKt || 0)} kt on the runway)`;
    }

    const ahead = (plan ? plan.arrivals : [])
        .filter(a => a.id !== route.aircraftId && a.rwy === rwy && a.distToThresholdNM != null
            && a.distToThresholdNM < distToThresholdNM)
        .sort((a, b) => b.distToThresholdNM - a.distToThresholdNM)[0];
    if (ahead) {
        const speedKt = Number(ac.groundSpeed || ac.speed || 0);
        const myEtaSec = speedKt > 30 ? (distToThresholdNM / speedKt) * 3600 : null;
        const gapNM = distToThresholdNM - ahead.distToThresholdNM;
        const gapSec = (myEtaSec != null && ahead.etaSec != null) ? myEtaSec - ahead.etaSec : null;
        if (gapNM < GO_AROUND_SPACING_NM || (gapSec != null && gapSec < GO_AROUND_SPACING_SEC)) {
            return `landing traffic ${displayCallsign(ahead.id, aircraftData)} ${gapNM.toFixed(1)} NM ahead on RWY ${rwy}`
                + (gapSec != null ? ` (~${Math.round(gapSec)} s)` : '');
        }
    }
    return null;
}

// One plan per airport: arrivals in sequence per runway, predicted departures,
// runway occupancy, and each route's GO AROUND call. Returns the plan map.
function updateTrafficPlan(aircraftData) {
    const occupancy = runwayOccupancySnapshot();
    const plan = new Map();
    const ensure = (icao) => {
        if (!plan.has(icao)) {
            plan.set(icao, { icao, arrivals: [], departures: [], occupancy: [], depRunway: null, runways: new Map() });
        }
        return plan.get(icao);
    };

    // --- arrivals the Centre is tracking ---
    for (const [id, route] of activeRoutes.entries()) {
        if (route.state === 'INVALID' || route.emergency) continue;
        const ac = aircraftData[id];
        if (!ac || !ac.position) continue;
        const icao = route.destinationIcao;
        if (!icao) continue;
        const last = route.waypoints[route.waypoints.length - 1];
        const x = ac.position.x / 100, y = ac.position.y / 100;
        const distToThresholdNM = last ? distNM(x, y, last.x, last.y) : null;
        const speedKt = Number(ac.groundSpeed || ac.speed || 0);
        ensure(icao).arrivals.push({
            id, route, rwy: (route.runwayInfo && route.runwayInfo.name) || null,
            onGround: false, distToThresholdNM, speedKt,
            etaSec: (distToThresholdNM != null && speedKt > 30) ? (distToThresholdNM / speedKt) * 3600 : null,
        });
    }

    // --- departures on the ground here + who is on a runway ---
    for (const [id, ac] of Object.entries(aircraftData)) {
        if (!ac || !ac.position || !ac.flightPlan || !ac.flightPlan.departing) continue;
        if (ac.isOnGround !== true && ac.isTaxiing !== true) continue;
        const p = ensure(ac.flightPlan.departing);
        if (!p.depRunway) p.depRunway = predictDepartureRunway(ac.flightPlan.departing, aircraftData);
        p.departures.push({
            id, rwy: p.depRunway.name, source: p.depRunway.source,
            onRunway: occupancy.some(o => o.icao === ac.flightPlan.departing && o.ids.includes(id)),
        });
    }
    for (const o of occupancy) {
        const p = ensure(o.icao);
        p.occupancy.push({ rwy: o.rwy, ids: o.ids.slice(), maxSpeedKt: o.maxSpeedKt });
    }

    // --- sequence per runway, then the GO AROUND call ---
    for (const p of plan.values()) {
        const byRunway = new Map();
        for (const a of p.arrivals) {
            if (!a.rwy || a.distToThresholdNM == null) continue;
            if (!byRunway.has(a.rwy)) byRunway.set(a.rwy, []);
            byRunway.get(a.rwy).push(a);
        }
        for (const [rwy, list] of byRunway.entries()) {
            list.sort((a, b) => (a.distToThresholdNM - b.distToThresholdNM) || (a.id < b.id ? -1 : 1));
            list.forEach((a, i) => {
                const ahead = list[i - 1] || null;
                a.seq = i + 1;
                a.total = list.length;
                a.behindId = ahead ? ahead.id : null;
                a.spacingNM = ahead ? a.distToThresholdNM - ahead.distToThresholdNM : null;
                a.spacingSec = (ahead && a.etaSec != null && ahead.etaSec != null) ? a.etaSec - ahead.etaSec : null;
                a.sequenceConflict = !!(ahead && (a.spacingNM < SEQUENCE_CONFLICT_NM
                    || (a.spacingSec != null && a.spacingSec < SEQUENCE_CONFLICT_SEC)));
                a.route.sequence = {
                    rwy, seq: a.seq, total: a.total, behindId: a.behindId,
                    spacingNM: a.spacingNM, spacingSec: a.spacingSec, conflict: a.sequenceConflict,
                };
                a.route.goAround = goAroundReason(a.route, aircraftData[a.id], p, occupancy, aircraftData);
            });
            p.runways.set(rwy, list);
        }
        p.depRunwayRow = p.depRunway ? { name: p.depRunway.name, source: p.depRunway.source } : null;
    }

    trafficPlan = plan;
    return plan;
}

// The plan an airport's traffic is currently on (for the panel).
function getTrafficPlanFor(icao) {
    return trafficPlan.get(icao) || null;
}

function refreshTrafficAdvice(aircraftData, now) {
    if (!centreState.enabled) {
        resetTrafficAdvice();
        return;
    }
    trafficAdvice.clear();
    for (const [id, route] of activeRoutes.entries()) {
        if (!route || route.state === 'INVALID' || route.emergency) continue;
        const ac = aircraftData[id];
        if (!ac || !ac.position) continue;
        const advice = planAvoidanceSafe(id, aircraftData, {
            horizonSec: 120,
            maxNM: CENTRE_TRAFFIC_ADVICE_RANGE_NM,
            inArea: trafficPointInCentreArea,
        });
        if (advice) {
            advice.scannedAt = now;
            trafficAdvice.set(id, advice);
        }
    }
}

/** Drop the cached separation instructions (station/airspace/mode changed). */
export function resetCentreTrafficAdvice() {
    resetTrafficAdvice();
}

function adviceIsLive(advice, now = Date.now()) {
    if (!advice) return false;
    if (typeof advice.scannedAt === 'number' && now - advice.scannedAt > TRAFFIC_ADVICE_STALE_MS) return false;
    return true;
}

/** The separation instruction for one aircraft, or null. */
export function getCentreTrafficAdvice(id) {
    if (!centreState.enabled) return null;
    const advice = trafficAdvice.get(id) || null;
    return adviceIsLive(advice) ? advice : null;
}

/**
 * Sticky-card payloads for every current separation instruction: the pair,
 * the exact command(s) and the reason. main.js reconciles these into one card
 * per pair, updated in place, exactly like the emergency traffic cards.
 */
export function getCentreAdviceSummaries() {
    const list = [];
    if (!centreState.enabled) return list;
    const now = Date.now();
    for (const [id, advice] of trafficAdvice.entries()) {
        if (!adviceIsLive(advice, now)) continue;
        const other = advice.conflict ? advice.conflict.otherId : '';
        // The card headline is what the controller reads: the FILED callsign
        // from each flight plan, not the feed's in-game handle. The key stays
        // on the raw ids so the same pair updates its existing sticky card.
        const ownLabel = advice.ownCallsign || id;
        const otherLabel = advice.otherCallsign || other;
        const commands = commandLinesSafe(advice).join(' · ');
        list.push({
            id,
            otherId: other,
            key: `centre-advice:${id}:${other}`,
            kind: advice.kind,
            title: `${advice.kind === 'ALT' ? 'AUTO ALTITUDE' : (advice.kind === 'IMMEDIATE' ? 'IMMEDIATE ACTION' : 'AUTO HEADING')} - ${ownLabel} / ${otherLabel}`,
            detail: `${advice.text}${commands ? ` Commands: ${commands}.` : ''}`,
            text: advice.text,
            commands: advice.commands.slice(),
        });
    }
    return list;
}

// =====================================================================
// State
// =====================================================================
const centreState = {
    enabled: false,
    airspaceIcao: null,
    radiusNM: 40,
    bufferNM: 25,
    debug: false,
    // When off, selecting an aircraft no longer auto-builds a route - the
    // controller builds/places it manually (Regenerate / Emergency buttons).
    autoRoute: true
};
try {
    const savedAuto = localStorage.getItem('atasoft_centre_auto_route');
    if (savedAuto !== null) centreState.autoRoute = savedAuto === 'true';
    const savedEnabled = localStorage.getItem('atasoft_centre_enabled');
    if (savedEnabled !== null) centreState.enabled = savedEnabled === 'true';
    const savedIcao = localStorage.getItem('atasoft_centre_airspace');
    if (savedIcao) centreState.airspaceIcao = savedIcao;
    const savedRadius = parseFloat(localStorage.getItem('atasoft_centre_radius'));
    if (Number.isFinite(savedRadius) && savedRadius > 5) centreState.radiusNM = savedRadius;
} catch (_) {}

const activeRoutes = new Map(); // aircraftId -> route object
// ATASOFT: the controller's own airways (src/centreRoutes.js) - per airspace,
// persisted in this browser, drawn only while Centre Mode works that sector.
let userRoutesAll = loadUserRoutes(typeof localStorage !== 'undefined' ? localStorage : null);
const userRouteStore = () => (typeof localStorage !== 'undefined' ? localStorage : null);
function persistUserRoutes() {
    saveUserRoutes(userRouteStore(), userRoutesAll);
}
// The route in the workshop's Draw mode: clicks append world points, Finish
// saves, Cancel or closing the overlay drops the draft.
const routeDraft = { active: false, kind: 'ARR', name: '', color: '', points: [] };
let suggestedUserRouteId = '';
let lastSuggestText = '';
// The generated route is a briefing, not permanent paint. It is collapsed in
// the aircraft panel until the controller clicks its header, and the same
// flag gates the map path below - so selecting an aircraft no longer draws a
// route nobody asked to see. Closing the aircraft panel clears it (main.js
// calls hideCentreRoutePanel).
let centreRouteOpen = false;
let lastBoundaryKey = null; // cache key so the static boundary ring isn't rebuilt every cycle
const pendingDeviation = new Map(); // aircraftId -> ms timestamp first seen deviated
const DEVIATION_NM = 3;
const DEVIATION_CONFIRM_MS = 4000;
const WAYPOINT_CAPTURE_NM = 1.2;

export function isCentreModeEnabled() {
    return centreState.enabled;
}

// The arrival-runway allocation for one aircraft, published so the panel and
// the verification tools can ask the same question the route builder asks:
// which of these published runways would this aircraft be given, and why.
// Returns { name, reason, scores } (see chooseArrivalRunway).
export function planArrivalRunway(icao, candidates, ac, aircraftData) {
    return chooseArrivalRunway(icao, candidates, ac, aircraftData || {});
}

// The traffic plan of one airport: arrivals in sequence per runway, predicted
// departures, runway occupancy. Rebuilt every data cycle by
// updateTrafficPlan (see the TRAFFIC PLAN section).
export function getAirportTrafficPlan(icao) {
    return getTrafficPlanFor(icao);
}

export function isCentreAutoRouteEnabled() {
    return centreState.autoRoute;
}

/**
 * Sets Centre Mode from outside the Settings panel - the ATC claim hand-off in
 * main.js (src/positionClaim.js) uses this when the controller claims a CTR
 * position: the mode is switched on and the claimed sector selected without the
 * controller having to find the panel first.
 *
 * It writes the SAME storage keys initCentreModule() reads and mirrors the
 * result into the existing controls, so the setting the panel shows and the
 * setting the radar runs on can never disagree. The panel's own listeners are
 * not dispatched: they would only re-run this.
 */
export function applyCentreConfiguration(next = {}) {
    const previousEnabled = centreState.enabled;
    const previousIcao = centreState.airspaceIcao;
    if (typeof next.enabled === 'boolean') centreState.enabled = next.enabled;
    const icao = String(next.airspaceIcao || '').trim().toUpperCase();
    if (icao) centreState.airspaceIcao = icao;
    if (!centreState.enabled || centreState.enabled !== previousEnabled || centreState.airspaceIcao !== previousIcao) {
        resetTrafficAdvice();
    }

    try {
        localStorage.setItem('atasoft_centre_enabled', String(centreState.enabled));
        if (centreState.airspaceIcao) {
            localStorage.setItem('atasoft_centre_airspace', centreState.airspaceIcao);
        }
    } catch (_) {}

    const toggle = document.getElementById('centre-mode-toggle');
    if (toggle) toggle.checked = centreState.enabled;

    const select = document.getElementById('centre-airspace-select');
    if (select && centreState.airspaceIcao) {
        // initCentreModule() fills the list; if this runs before it (the claim
        // poll can win the race at load) that function will set the value from
        // centreState afterwards, so an empty list here is harmless.
        if (!Array.from(select.options).some((option) => option.value === centreState.airspaceIcao)) {
            const option = document.createElement('option');
            option.value = centreState.airspaceIcao;
            option.textContent = centreState.airspaceIcao;
            select.appendChild(option);
        }
        select.value = centreState.airspaceIcao;
    }

    const button = document.getElementById('centre-button');
    if (button) button.style.display = centreState.enabled ? 'inline-flex' : 'none';
    if (!centreState.enabled) {
        const panel = document.getElementById('centre-overlay');
        if (panel) panel.classList.remove('show');
    }

    // A different sector is a different boundary and label: drop the cached key
    // so the next evaluate pass repaints instead of keeping the old ring.
    lastBoundaryKey = null;
    // ...and a different set of workshop routes.
    setRouteDraftMode(false);
    suggestedUserRouteId = '';
    lastSuggestText = '';
    renderUserRouteList();

    return { enabled: centreState.enabled, airspaceIcao: centreState.airspaceIcao };
}

// =====================================================================
// Route generation (deterministic - see header notes on what's real vs
// estimated vs unavailable)
// =====================================================================
function buildWaypointChain(originX, originY, icao, runwayInfo, ac, id, aircraftData = {}) {
    const waypoints = [];
    const destPoint = getAirportPoint(icao);
    if (!destPoint) return { waypoints, invalidReason: `No known position for ${icao}` };

    const geom = runwayInfo.name ? getRunwayGeometry(icao, runwayInfo.name) : null;
    const targetX = geom ? geom.tx : destPoint.cx;
    const targetY = geom ? geom.ty : destPoint.cy;

    const totalNM = distNM(originX, originY, targetX, targetY);

    // ATASOFT: the arrival legs are worked out FIRST, from where the aircraft
    // actually is on the runway's approach line, and the enroute chain below
    // then aims at the point the arrival JOINS that line instead of at the
    // runway itself. Building the chain toward the threshold and appending
    // the published approach gate afterwards made the route fly on past the
    // gate - out over the field, and on a destination whose gate sits beside
    // another airport, out over that airport - and only then turn back to the
    // gate: the "why is it routing me in via X before Y" zigzag.
    //
    // alongNM is how far out the aircraft already is on the line (see
    // approachLine.js): the gate is only used when it is really outside it on
    // the approach side, so an arrival from the far side - or one already
    // inside the gate - is joined with a single turn onto the centreline.
    const alongNM = geom ? approachLines.offsetFromLine(geom.line, originX, originY).alongNM : null;
    // ATASOFT: the entry point is per FLIGHT, not per airport. Each aircraft
    // already behind others in its runway's sequence joins the approach line
    // one spacing step further out (miles-in-trail), so arrivals are spaced
    // instead of all entering through the same point at the same time.
    const entryStretchNM = (geom && runwayInfo.name)
        ? Math.min(arrivalsAheadForEntry(icao, runwayInfo.name, id, totalNM) * ARRIVAL_SPACING_NM, MAX_ENTRY_STRETCH_NM)
        : 0;
    const arrivalLegs = geom
        ? approachLines.finalLegs(geom.line, totalNM, { alongNM, approachNM: APPROACH_WAYPOINT_NM + entryStretchNM })
        : [{ id: 'AIRPORT', kind: 'VICINITY', x: destPoint.cx, y: destPoint.cy }];

    // The join point: the first arrival leg, i.e. the gate when the arrival
    // uses it and FINAL when it does not.
    const join = arrivalLegs.length ? arrivalLegs[0] : { x: destPoint.cx, y: destPoint.cy };
    const joinNM = distNM(originX, originY, join.x, join.y);
    const enrouteCount = joinNM > 6 ? 2 : (joinNM > 2.5 ? 1 : 0);
    if (enrouteCount) {
        // ATASOFT: the enroute part is planned against the LIVE traffic, from
        // where the aircraft is now - never from a stored waypoint list. The
        // direct track is always a candidate; a few doglegs are scored by
        // length plus a heavy penalty for each predicted loss of separation,
        // so the result is the shortest clean path (or the least-bad one when
        // every option is blocked).
        const direct = {
            x: join.x, y: join.y,
        };
        const planned = planPathSafe({
            start: { x: originX, y: originY },
            end: direct,
            aircraftData: aircraftData || {},
            ownId: id,
            speedKt: Number(ac && (ac.groundSpeed != null ? ac.groundSpeed : ac.speed)) || 250,
            horizonSec: 900,
        });
        const interior = (planned.points || []).slice(0, 3);
        if (interior.length) {
            interior.forEach((point, index) => {
                waypoints.push({
                    id: `CWPT${String(index + 1).padStart(2, '0')}`,
                    kind: 'ENROUTE',
                    x: point.x,
                    y: point.y,
                    avoidOffsetNM: planned.offsetNM || 0,
                });
            });
        } else {
            for (let i = 1; i <= enrouteCount; i++) {
                const t = (i / (enrouteCount + 1)) * 0.85; // stop short of the join leg
                waypoints.push({
                    id: `CWPT${String(i).padStart(2, '0')}`,
                    kind: 'ENROUTE',
                    x: originX + (join.x - originX) * t,
                    y: originY + (join.y - originY) * t
                });
            }
        }
    }

    for (const wp of arrivalLegs) waypoints.push(wp);

    // Geometric sanity check (spec's water/invalid-terrain substitute - no
    // real terrain dataset exists here). A waypoint that falls outside the
    // painted map area (which happens when the aircraft itself is off-map)
    // is pulled back to the edge so the route stays drawable, instead of
    // throwing the whole route away. Only a non-finite coordinate is fatal.
    // The join's own distance to the threshold is what an enroute waypoint has
    // to stay ahead of - see the drop below.
    const joinToThresholdNM = distNM(join.x, join.y, targetX, targetY);
    let prevX = originX, prevY = originY;
    const kept = [];
    for (const wp of waypoints) {
        if (!Number.isFinite(wp.x) || !Number.isFinite(wp.y)) {
            return { waypoints: [], invalidReason: `Waypoint ${wp.id} has no valid position` };
        }
        if (!inMapBounds(wp.x, wp.y) && !wp.onApproachLine) {
            // Only the enroute chain is pulled back to the map edge. An
            // approach-line waypoint is never slid sideways: that would bend
            // the final off the runway (the classic "final kayıyor" report).
            // The legs coming from approachLine.js are already shortened
            // along the line so they stay drawable.
            wp.x = Math.min(MAP_BOUNDS.maxX, Math.max(MAP_BOUNDS.minX, wp.x));
            wp.y = Math.min(MAP_BOUNDS.maxY, Math.max(MAP_BOUNDS.minY, wp.y));
            wp.clamped = true;
        }
        if (wp.kind === 'ENROUTE') {
            // An enroute waypoint leads TO the join: it has to be closer to the
            // runway than the point before it, and still outside the join
            // itself. The map-edge clamp above can break both (the edge is not
            // necessarily between the aircraft and the gate, and an aircraft
            // that is itself off the map is clamped onto that edge), which drew
            // an out-and-back excursion out to the gate before the final.
            // Dropping such a waypoint leaves one clean leg in to the join -
            // and a waypoint that had to be pulled back to the map edge is
            // dropped outright, because a clamped point is no longer on the
            // straight line from the aircraft to the join and only puts a kink
            // in a route whose own start is off the drawn map anyway.
            if (wp.clamped) continue;
            const dHere = distNM(wp.x, wp.y, targetX, targetY);
            const dPrev = distNM(prevX, prevY, targetX, targetY);
            if (!(dHere < dPrev && dHere > joinToThresholdNM)) continue;
        }
        const legNM = distNM(prevX, prevY, wp.x, wp.y);
        if (legNM > 400) {
            return { waypoints: [], invalidReason: `Waypoint ${wp.id} implausibly far from the previous leg` };
        }
        kept.push(wp);
        prevX = wp.x; prevY = wp.y;
    }
    waypoints.length = 0;
    waypoints.push(...kept);

    // Per-waypoint guidance. Required HEADING is a real deterministic bearing
    // (never guessed). Required ALTITUDE is the clearly-labelled advisory
    // 3-degree profile - see advisoryAltitudeFt above; the final waypoint
    // (RUNWAY/AIRPORT) is the reference it descends toward.
    const ref = waypoints[waypoints.length - 1];
    let bx = originX, by = originY;
    // The first leg's turn direction is measured against where the aircraft
    // is actually pointing; later legs against the previous leg's heading.
    let prevHeading = (ac && Number.isFinite(Number(ac.heading))) ? Number(ac.heading) : null;
    for (const wp of waypoints) {
        wp.reqHeading = Math.round(bearingDeg(bx, by, wp.x, wp.y));
        wp.reqTurn = turnDirection(prevHeading, wp.reqHeading);
        wp.reqAlt = advisoryAltitudeFt(distNM(wp.x, wp.y, ref.x, ref.y));
        bx = wp.x; by = wp.y;
        prevHeading = wp.reqHeading;
    }

    return { waypoints, invalidReason: null };
}

function forcedRunwayInfo(icao, rwy) {
    const atis = atisByAirport.get(icao);
    const candidates = ((atis && atis.arr && atis.arr.length)
        ? atis.arr
        : ((airportInfo[icao] && airportInfo[icao].runways) || [])).slice();
    return {
        name: rwy,
        source: 'GO AROUND - alternate runway',
        reason: `GO AROUND acknowledged - rerouted to RWY ${rwy}`,
        confidence: 'HIGH',
        candidates,
        alternates: candidates.filter(r => r !== rwy).map(r => ({
            rwy: r, total: 0, why: 'alternate after go-around',
        })),
        switchedFrom: null,
    };
}

function generateRoute(id, ac, aircraftData, overrideIcao, emergency, forcedRunway) {
    const fp = ac.flightPlan;
    const dest = overrideIcao || (fp && fp.arriving);
    if (!dest) {
        return { aircraftId: id, state: 'INVALID', invalidReason: 'No destination on file', waypoints: [], createdAt: Date.now(), updatedAt: Date.now() };
    }
    const originX = ac.position.x / 100, originY = ac.position.y / 100;
    // The aircraft's own id goes into the runway decision, which is what makes
    // the runway (and with it the whole route) sticky for one flight: see the
    // RUNWAY LOCK block above. A forced runway is used only after an explicit
    // GO AROUND acknowledgement.
    const runwayInfo = forcedRunway
        ? forcedRunwayInfo(dest, forcedRunway)
        : resolveDestinationRunway(dest, aircraftData, ac, { id });
    const { waypoints, invalidReason } = buildWaypointChain(originX, originY, dest, runwayInfo, ac, id, aircraftData);

    return {
        aircraftId: id,
        emergency: !!emergency,
        destinationIcao: dest,
        originIcao: fp ? (fp.departing || null) : null,
        runwayInfo,
        // The other runways that were scored for this flight, refreshed every
        // cycle (see evaluateCentreMode). Kept for the tools and for whatever
        // the Centre does next - deliberately NOT rendered anywhere.
        alternates: (runwayInfo && runwayInfo.alternates) || [],
        waypoints,
        currentLegIndex: 0,
        state: invalidReason ? 'INVALID' : 'ACTIVE',
        invalidReason,
        reqHeading: null,
        reqAlt: null,
        conflictWith: null,
        genFingerprint: `${dest}|${runwayInfo.name || '-'}`,
        rebuilds: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
    };
}

/**
 * Builds (or rebuilds) one aircraft's Centre route.
 *   options.force - the operator asked for this explicitly (the panel's
 *   Regenerate button), so the flight's runway lock is released first and a
 *   fresh choice is made. A plain (re)build keeps the lock, which is what
 *   stops the per-cycle churn.
 */
export function requestCentreRoute(id, options) {
    if (!centreState.enabled) return;
    const ac = window.__atasoftAircraftData ? window.__atasoftAircraftData()[id] : null;
    if (!ac || !ac.position) return;
    if (options && options.force) clearRunwayLock(id);
    const route = generateRoute(id, ac, window.__atasoftAircraftData(), null, false);
    const previous = activeRoutes.get(id);
    if (previous && typeof previous.rebuilds === 'number') route.rebuilds = previous.rebuilds;
    activeRoutes.set(id, route);
    return route;
}

// ATASOFT: emergency divert - build a route to the nearest airport that is
// NOT the aircraft's filed destination (i.e. an alternate), clearly flagged
// so the label/panel colour it as an emergency. Driven by real positions
// only; the runway for the alternate falls back to the same honest
// wind/unavailable logic as a normal Centre route.
export function requestEmergencyDivert(id) {
    if (!centreState.enabled) return;
    const data = window.__atasoftAircraftData ? window.__atasoftAircraftData() : null;
    const ac = data ? data[id] : null;
    if (!ac || !ac.position) return;
    const ox = ac.position.x / 100, oy = ac.position.y / 100;
    const filedDest = ac.flightPlan && ac.flightPlan.arriving;
    let best = null, bestD = Infinity;
    for (const a of airportPoints) {
        if (a.code === filedDest) continue; // an alternate, not the same field
        const d = distNM(ox, oy, a.cx, a.cy);
        if (d < bestD) { bestD = d; best = a; }
    }
    if (!best) return;
    const route = generateRoute(id, ac, data, best.code, true);
    activeRoutes.set(id, route);
    pendingDeviation.delete(id);
    return route;
}

export function clearCentreRoute(id) {
    activeRoutes.delete(id);
    pendingDeviation.delete(id);
    clearRunwayLock(id);
}

export function getCentreRoute(id) {
    return activeRoutes.get(id) || null;
}

/**
 * The controller accepted the REQ GO AROUND call. If the field publishes
 * another arrival runway, the aircraft is immediately given a fresh route to
 * it - from its CURRENT position, through the same traffic-aware planner - and
 * the runway lock is moved to the new runway so the next cycle cannot drag it
 * back to the occupied one. When there is no other published runway the route
 * keeps its advisory and the panel says NO ALTERNATE; nothing is invented.
 */
export function acknowledgeGoAround(id) {
    if (!centreState.enabled) return null;
    const data = window.__atasoftAircraftData ? window.__atasoftAircraftData() : null;
    const ac = data ? data[id] : null;
    const route = activeRoutes.get(id);
    if (!ac || !ac.position || !route) return null;
    const dest = route.destinationIcao;
    if (!dest) return null;

    const atis = atisByAirport.get(dest);
    // The alternate the controller is given must be a runway the field
    // publishes for arrivals. The route's candidates can still be the old
    // all-runway list when the plan was made before the report arrived, so a
    // published ATIS always wins here: no go-around may send the flight to a
    // runway the ATIS never offered.
    const atisArrival = atis && Array.isArray(atis.arr) ? atis.arr.slice() : [];
    const candidates = atisArrival.length
        ? atisArrival
        : ((route.runwayInfo && Array.isArray(route.runwayInfo.candidates) && route.runwayInfo.candidates.length)
            ? route.runwayInfo.candidates.slice()
            : ((airportInfo[dest] && airportInfo[dest].runways) || []).slice());
    const current = (route.runwayInfo && route.runwayInfo.name) || null;
    const alternate = candidates.find(rwy => rwy !== current) || null;
    if (!alternate) {
        route.goAroundAck = 'NO ALTERNATE';
        return null;
    }

    clearRunwayLock(id);
    const rebuilt = generateRoute(id, ac, data, null, false, alternate);
    rebuilt.rebuilds = (route.rebuilds || 0) + 1;
    rebuilt.goAroundAck = alternate;
    activeRoutes.set(id, rebuilt);
    runwayLocks.set(id, {
        icao: dest,
        rwy: alternate,
        lockedAt: Date.now(),
        source: 'GO AROUND - alternate runway',
        previous: current,
    });
    return rebuilt;
}

/**
 * Everything the aircraft panel needs for its arrival briefing: the runway
 * this flight is being given (locked route runway first, otherwise a
 * wind/ATIS estimate), the other published arrival runways, how many arrivals
 * and departures are on the field, and whether the runway is physically
 * occupied. No occupancy is inferred from a single aircraft: it comes from
 * emergency.js's runway-corridor report.
 */
export function getArrivalBriefing(id) {
    const data = (typeof window !== 'undefined' && typeof window.__atasoftAircraftData === 'function')
        ? window.__atasoftAircraftData()
        : null;
    const ac = data ? data[id] : null;
    if (!ac) return null;
    const fp = ac.flightPlan || {};
    const route = activeRoutes.get(id);
    const dest = String(fp.arriving || (route && route.destinationIcao) || '').toUpperCase();
    if (!dest) return null;

    // Picks up a newly published ATIS for a field the main selector does not
    // have open; throttled inside (15 s), so opening a panel cannot storm it.
    refreshAtisRunways();

    const atis = atisByAirport.get(dest);
    const atisCandidates = atis && atis.arr.length ? atis.arr.slice() : [];
    const atisArrival = atisCandidates.map(rwy => String(rwy || '').trim()).filter(Boolean);
    const routeCandidates = route && route.runwayInfo && Array.isArray(route.runwayInfo.candidates)
        ? route.runwayInfo.candidates.slice()
        : [];
    const candidates = routeCandidates.length
        ? routeCandidates
        : (atisCandidates.length
            ? atisCandidates
            : ((airportInfo[dest] && airportInfo[dest].runways) || []).slice());

    let runway = route && route.runwayInfo && route.runwayInfo.name ? route.runwayInfo.name : null;
    let source = route && route.runwayInfo ? route.runwayInfo.source : '';
    let chosenFallback = null;
    if (!runway && candidates.length) {
        chosenFallback = chooseArrivalRunway(dest, candidates, ac, data);
        runway = chosenFallback.name || candidates[0];
        source = chosenFallback.reason || (atisCandidates.length
            ? `ATIS${atis && atis.letter ? ' ' + atis.letter : ''} published`
            : 'estimated from the airport runway list');
    }

    // ATIS is the authority for this card. A route planned before the report
    // arrived can still name a runway the field no longer publishes for
    // arrivals, and the old ALTERNATIVE row listed every other runway of the
    // field ("09 / 27") even when no ATIS existed at all. The card now names
    // only published ATIS arrival runways; with no report the row is "None",
    // never an invented alternative.
    if (atisArrival.length && (!runway || !atisArrival.includes(runway))) {
        runway = atisArrival[0];
        source = 'ATIS' + (atis && atis.letter ? ' ' + atis.letter : '') + ' published';
    }

    let alternates = atisArrival.filter(rwy => rwy !== runway);

    let arrivals = 0;
    let departures = 0;
    for (const other of Object.values(data)) {
        if (!other || !other.position || !other.flightPlan) continue;
        const ofp = other.flightPlan;
        if (String(ofp.arriving || '').toUpperCase() === dest
            && other.isOnGround !== true && other.isTaxiing !== true) arrivals++;
        if (String(ofp.departing || '').toUpperCase() === dest
            && (other.isOnGround === true || other.isTaxiing === true)) departures++;
    }

    // Occupancy is about SOMEBODY ELSE on the runway. The selected aircraft
    // itself can appear in the corridor snapshot while it is on final; counting
    // that would label its own arrival runway as blocked.
    const occupancy = runwayOccupancySnapshot()
        .filter(o => o.icao === dest && o.rwy === runway)
        .map(o => ({ ...o, ids: (o.ids || []).filter(otherId => otherId !== id) }))
        .filter(o => o.ids.length > 0);

    // --- arrival traffic on the runway ----------------------------------
    // The old briefing only printed COUNT of arrivals. A controller needs the
    // sequence: who is ahead, how many miles, and whether that gap is inside
    // the spacing minima. The same plan that drives the Centre route and its
    // GO AROUND call is reused, so the panel can never hold a second opinion.
    const plan = getTrafficPlanFor(dest);
    const traffic = [];
    let selectedSequence = null;
    if (plan && plan.runways) {
        for (const [rwy, list] of plan.runways.entries()) {
            for (const item of list) {
                const seq = item.route && item.route.sequence ? item.route.sequence : null;
                const row = {
                    id: item.id,
                    callsign: displayCallsign(item.id, data),
                    rwy,
                    seq: item.seq || (seq && seq.seq) || null,
                    total: item.total || (seq && seq.total) || null,
                    distNm: item.distToThresholdNM == null ? null : Number(item.distToThresholdNM.toFixed(1)),
                    spacingNm: item.spacingNM == null ? null : Number(item.spacingNM.toFixed(1)),
                    spacingSec: item.spacingSec == null ? null : Math.round(item.spacingSec),
                    aheadCallsign: item.behindId ? displayCallsign(item.behindId, data) : null,
                    conflict: !!item.sequenceConflict,
                    isSelected: item.id === id,
                };
                traffic.push(row);
                if (item.id === id) selectedSequence = row;
            }
        }
        traffic.sort((a, b) => ((a.rwy || '').localeCompare(b.rwy || '')) || ((a.seq || 99) - (b.seq || 99)));
    }

    // --- quick runway check ---------------------------------------------
    // Every published candidate, with the real wind component the scorer used.
    // Shown only on request in the panel (the summary stays compact).
    const wind = getAirportWind(dest, data);
    const scores = (route && route.runwayInfo && Array.isArray(route.runwayInfo.scores) && route.runwayInfo.scores.length)
        ? route.runwayInfo.scores
        : ((chosenFallback && chosenFallback.scores) || []);
    const runwayChecks = candidates.map((rwy) => {
        const score = scores.find(s => s.rwy === rwy) || null;
        return {
            rwy,
            selected: rwy === runway,
            total: score && score.total != null ? Math.round(score.total) : null,
            headwindKt: score && score.headwindKt != null ? Math.round(score.headwindKt) : null,
            crosswindKt: score && score.crosswindKt != null ? Math.round(score.crosswindKt) : null,
            farSide: !!(score && score.farSide),
            loadN: score && score.loadN ? score.loadN : 0,
            reason: score ? describeRunwayScore(score).replace(/^RWY [^:]+:\s*/, '') : 'no approach data',
        };
    });

    return buildBriefingSafe({
        icao: dest,
        runway,
        alternates,
        arrivals,
        departures,
        occupied: occupancy.length > 0,
        // The panel names aircraft by the FILED callsign, never the feed handle.
        occupiedBy: [...new Set(occupancy.flatMap(o => o.ids || []).map(otherId => displayCallsign(otherId, data)))],
        goAround: route ? route.goAround : null,
        source,
        estimated: !(route && route.runwayInfo && route.runwayInfo.confidence === 'HIGH'),
        sequence: selectedSequence,
        traffic,
        runwayChecks,
        windText: wind ? `${String(wind.dir).padStart(3, '0')}°/${String(wind.spd).padStart(2, '0')} kt · ${wind.source || 'field wind'}` : '',
    });
}

// =====================================================================
// Per-cycle update: REQ HDG, waypoint capture, deviation, conflicts,
// airspace membership list, and all the map drawing. Mirrors
// evaluateEmergenciesAndTraffic's "called once per fetch cycle" shape.
// =====================================================================
export function evaluateCentreMode(aircraftData, currentSelectedId, mapSvg, currentZoom) {
    window.__atasoftAircraftData = () => aircraftData;

    if (!centreState.enabled) {
        resetTrafficAdvice();
        clearCentreMapLayers(mapSvg);
        return;
    }

    const now = Date.now();

    // Published ATIS refresh (throttled internally). Parsed data is picked up
    // from the next cycle on, which is when the rebuild below sees it.
    refreshAtisRunways();

    // Re-check the runway every cycle - but through the LOCK, so a flight only
    // gives its runway up for a real change (the runway stopped being
    // published, or another one wins by a wide margin for long enough). The
    // alternatives are scored on every pass and kept on the route for the
    // record; only a genuine change rebuilds the route at all.
    for (const [id, route] of Array.from(activeRoutes.entries())) {
        if (!route.destinationIcao || route.state === 'INVALID' || route.emergency) continue;
        const ac = aircraftData[id];
        if (!ac || !ac.position) continue;
        const runwayNow = resolveDestinationRunway(route.destinationIcao, aircraftData, ac, { id });
        route.alternates = runwayNow.alternates || route.alternates || [];
        if ((runwayNow.name || '') === ((route.runwayInfo && route.runwayInfo.name) || '')) continue;
        const rebuilt = generateRoute(id, ac, aircraftData, null, false);
        rebuilt.rebuilds = (route.rebuilds || 0) + 1;
        activeRoutes.set(id, rebuilt);
    }

    // --- update every active route's REQ HDG / leg capture / deviation ---
    for (const [id, route] of Array.from(activeRoutes.entries())) {
        const ac = aircraftData[id];
        if (!ac || !ac.position || (ac.isOnGround === true || ac.isTaxiing === true)) {
            // Landed / taxiing / gone from the feed - this Centre route is done,
            // and so is its runway lock: the next flight by that callsign gets a
            // fresh choice instead of inheriting the old one.
            route.state = 'COMPLETED';
            activeRoutes.delete(id);
            pendingDeviation.delete(id);
            clearRunwayLock(id);
            continue;
        }
        if (route.state === 'INVALID' || route.waypoints.length === 0) continue;
        // A route under a GO AROUND advisory keeps its guidance frozen on the
        // final leg - the aircraft is going around, not following the route,
        // and the route must not auto-complete as if it had landed.
        if (route.goAround) continue;

        const x = ac.position.x / 100, y = ac.position.y / 100;

        // Advance past any waypoint we've effectively reached.
        while (route.currentLegIndex < route.waypoints.length - 1 &&
            distNM(x, y, route.waypoints[route.currentLegIndex].x, route.waypoints[route.currentLegIndex].y) < WAYPOINT_CAPTURE_NM) {
            route.currentLegIndex++;
        }
        const target = route.waypoints[route.currentLegIndex];
        route.reqHeading = Math.round(bearingDeg(x, y, target.x, target.y));
        // Which way to turn to reach that heading - measured from where the
        // aircraft is actually pointing right now.
        route.reqTurn = turnDirection(Number(ac.heading), route.reqHeading);
        // Advisory 3-degree descent altitude toward the runway/airport
        // reference (last waypoint) - see advisoryAltitudeFt. Clearly marked
        // as advisory in the UI, not a real crossing restriction.
        const refWp = route.waypoints[route.waypoints.length - 1];
        route.reqAlt = advisoryAltitudeFt(distNM(x, y, refWp.x, refWp.y));

        if (distNM(x, y, target.x, target.y) < WAYPOINT_CAPTURE_NM && route.currentLegIndex === route.waypoints.length - 1) {
            route.state = 'COMPLETED';
            activeRoutes.delete(id);
            pendingDeviation.delete(id);
            clearRunwayLock(id);
            continue;
        }

        // Perpendicular deviation from the (prev -> target) leg.
        const prev = route.currentLegIndex === 0 ? { x: ac.position.x / 100, y: ac.position.y / 100 } : route.waypoints[route.currentLegIndex - 1];
        const legDx = target.x - prev.x, legDy = target.y - prev.y;
        const legLen = Math.hypot(legDx, legDy);
        let perpNM = 0;
        if (legLen > 1) {
            const cross = Math.abs((x - prev.x) * legDy - (y - prev.y) * legDx) / legLen;
            perpNM = cross / NM_TO_UNITS;
        }
        if (perpNM > DEVIATION_NM) {
            if (!pendingDeviation.has(id)) pendingDeviation.set(id, now);
            if (now - pendingDeviation.get(id) >= DEVIATION_CONFIRM_MS) route.state = 'DEVIATED';
        } else {
            pendingDeviation.delete(id);
            if (route.state === 'DEVIATED') route.state = 'ACTIVE';
        }
        route.updatedAt = now;
    }

    // --- traffic plan: sequencing, spacing, entry points, GO AROUND ---
    // One accounting pass over every airport the Centre is tracking (see the
    // TRAFFIC PLAN section above): arrivals put in sequence per runway with
    // their gaps in NM and seconds, departures predicted onto their runway,
    // runway occupancy, and each route's GO AROUND call. The sequence-conflict
    // flag is now simply the plan's own spacing - one source of truth instead
    // of a second opinion about what "too close in trail" means.
    updateTrafficPlan(aircraftData);
    refreshTrafficAdvice(aircraftData, now);
    for (const [id, route] of activeRoutes.entries()) {
        const seq = route.sequence;
        route.conflictWith = (seq && seq.conflict) ? seq.behindId : null;
        if (route.goAround) {
            route.state = 'GO_AROUND';
        } else if (route.state === 'GO_AROUND') {
            route.state = 'ACTIVE';
        } else if (seq && seq.conflict) {
            if (route.state === 'ACTIVE' || route.state === 'DEVIATED') route.state = 'CONFLICT';
        } else if (route.state === 'CONFLICT') {
            route.state = 'ACTIVE';
        }
    }

    renderCentreAirspaceList(aircraftData, currentSelectedId);
    // The suggestion is refreshed before the layers are painted, so the
    // suggested airway is already emphasized on this same frame.
    refreshRouteSuggestion();
    renderCentreRouteLayers(mapSvg, currentZoom);
}

// =====================================================================
// Airspace membership + "AIRCRAFTS IN AIRSPACE" list
// =====================================================================
function classifyAircraft(ac, centerPoint, radiusNM, bufferNM, zone) {
    if (!ac || !ac.position) return null;
    if (ac.isOnGround === true || ac.isTaxiing === true) return null; // ground/taxi excluded (spec #7)
    const inside = zone || circleZone(centerPoint.cx, centerPoint.cy, radiusNM * NM_TO_UNITS);
    const x = ac.position.x / 100, y = ac.position.y / 100;
    // ATASOFT: membership is the drawn sector (src/airspace.js), not a radius.
    // The buffer is measured from that boundary, so "NEARBY" still means the
    // same thing it did: just outside the airspace.
    if (zoneContains(inside, x, y)) return 'INSIDE';
    if (zoneEdgeDistance(inside, x, y) <= bufferNM * NM_TO_UNITS) return 'BUFFER';
    return null;
}

function renderCentreAirspaceList(aircraftData, currentSelectedId) {
    const body = document.getElementById('centre-airspace-list');
    if (!body) return;
    const center = centreState.airspaceIcao ? getAirportPoint(centreState.airspaceIcao) : null;
    if (!center) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:12px; font-size:.8em; opacity:.7;';
        empty.textContent = 'Pick a Centre airspace above.';
        body.replaceChildren(empty);
        return;
    }

    const rows = [];
    // One zone for the whole pass, shared with the boundary drawing below.
    const listZone = getAirspaceZone(document.getElementById('map-svg'), centreState.airspaceIcao, centreState.radiusNM * NM_TO_UNITS)
        || circleZone(center.cx, center.cy, centreState.radiusNM * NM_TO_UNITS);
    for (const [id, ac] of Object.entries(aircraftData)) {
        const cls = classifyAircraft(ac, center, centreState.radiusNM, centreState.bufferNM, listZone);
        if (!cls) continue;
        const fp = ac.flightPlan;
        let status = 'STATUS UNKNOWN';
        if (fp) {
            if (fp.arriving === centreState.airspaceIcao) status = 'ARRIVAL';
            else if (fp.departing === centreState.airspaceIcao) status = 'DEPARTURE';
            else status = 'OVERFLIGHT / TRANSIT';
        }
        const route = activeRoutes.get(id);
        rows.push({ id, ac, fp, cls, status, hasRoute: !!route, routeState: route ? route.state : null,
            routeRunway: route && route.runwayInfo ? route.runwayInfo.name : null,
            goAround: route ? route.goAround : null,
            d: distNM(ac.position.x / 100, ac.position.y / 100, center.cx, center.cy) });
    }
    rows.sort((a, b) => (a.cls === b.cls ? a.d - b.d : (a.cls === 'INSIDE' ? -1 : 1)));

    if (rows.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:12px; font-size:.8em; opacity:.7;';
        empty.textContent = `No airborne traffic in or near ${centreState.airspaceIcao} right now.`;
        body.replaceChildren(empty);
        return;
    }

    // Feed callsigns, pilots' filed airports and route state are external data.
    // Build the rows as DOM nodes so none of them can become markup: the old
    // innerHTML template put every value straight into the panel's HTML.
    const fragment = document.createDocumentFragment();
    for (const r of rows) {
        const row = document.createElement('div');
        row.className = 'centre-ac-row'
            + (r.cls === 'BUFFER' ? ' centre-ac-buffer' : '')
            + (r.id === currentSelectedId ? ' centre-ac-selected' : '');
        row.dataset.id = String(r.id);

        const callsign = document.createElement('span');
        callsign.className = 'centre-ac-callsign';
        callsign.textContent = currentCallsign(r.id);

        const route = document.createElement('span');
        route.textContent = r.fp
            ? `${r.fp.departing || '----'} → ${r.fp.arriving || '----'}`
            : 'NO FPL';

        const altitude = document.createElement('span');
        altitude.textContent = `${Math.round(r.ac.altitude || 0)}ft`;

        const status = document.createElement('span');
        status.textContent = r.cls === 'BUFFER' ? 'NEARBY' : r.status;

        const routeState = document.createElement('span');
        routeState.textContent = r.hasRoute
            ? `${r.routeRunway ? 'RWY ' + r.routeRunway + ' ' : ''}${r.routeState}${r.goAround ? ' (GA)' : ''}`
            : '';

        row.append(callsign, route, altitude, status, routeState);
        fragment.appendChild(row);
    }
    body.replaceChildren(fragment);

    body.querySelectorAll('.centre-ac-row').forEach(row => {
        row.addEventListener('click', () => {
            const id = row.dataset.id;
            if (window.__atasoftSelectAircraft) window.__atasoftSelectAircraft(id);
            if (!activeRoutes.has(id)) requestCentreRoute(id);
        });
    });
}

// =====================================================================
// Map rendering: Centre boundary ring, routes, waypoints + info boxes
// =====================================================================
function getLayer(mapSvg, id, before) {
    let layer = document.getElementById(id);
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', id);
        layer.setAttribute('pointer-events', 'none');
        if (before && before.parentNode === mapSvg) mapSvg.insertBefore(layer, before);
        else mapSvg.appendChild(layer);
    }
    return layer;
}

function clearCentreMapLayers(mapSvg) {
    ['centre-boundary-layer', 'centre-routes-layer', 'centre-user-routes-layer'].forEach(id => {
        const l = document.getElementById(id);
        if (l) l.innerHTML = '';
    });
    lastSuggestText = '';
    suggestedUserRouteId = '';
}

// =====================================================================
// Route Workshop: the controller's own ARR / DEP / OFT airways
// =====================================================================
// Drawn only for the airspace Centre Mode is working, in the controller's
// own colours - never into boundaries.svg, so a hand-drawn airway can never
// become airspace geometry (see src/airspace.js for why that separation
// matters). The draft being drawn is dashed white; saved routes are solid in
// their colour; the suggested one for the selected aircraft is drawn wider
// with its name.
function renderUserRoutes(mapSvg) {
    if (!mapSvg) return;
    const layer = getLayer(mapSvg, 'centre-user-routes-layer');
    layer.innerHTML = '';
    const NS = 'http://www.w3.org/2000/svg';
    const u = worldUnitsPerPixel(mapSvg);
    const icao = centreState.airspaceIcao;
    if (!icao) return;
    const drawPath = (points, color, width, dashed, opacity) => {
        if (!points || points.length < 2) return;
        const d = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('');
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', color);
        path.setAttribute('stroke-width', width);
        path.setAttribute('stroke-opacity', opacity == null ? 0.9 : opacity);
        if (dashed) path.setAttribute('stroke-dasharray', `${6 * u},${4 * u}`);
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('vector-effect', 'non-scaling-stroke');
        path.setAttribute('pointer-events', 'none');
        layer.appendChild(path);
    };
    const drawDots = (points, color) => {
        for (const p of points) {
            const dot = document.createElementNS(NS, 'circle');
            dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
            dot.setAttribute('r', 2 * u);
            dot.setAttribute('fill', color);
            dot.setAttribute('pointer-events', 'none');
            layer.appendChild(dot);
        }
    };
    for (const route of routesFor(userRoutesAll, icao)) {
        if (route.visible === false) continue;
        const suggested = route.id === suggestedUserRouteId;
        drawPath(route.points, route.color, suggested ? 2.6 : 1.4, false, suggested ? 1 : 0.85);
        const mid = route.points[Math.floor(route.points.length / 2)];
        if (mid) {
            const label = document.createElementNS(NS, 'text');
            label.setAttribute('x', mid.x + 4 * u);
            label.setAttribute('y', mid.y - 4 * u);
            label.setAttribute('fill', route.color);
            label.setAttribute('font-size', (suggested ? 9 : 7.5) * u);
            label.setAttribute('font-weight', suggested ? '700' : '600');
            label.setAttribute('pointer-events', 'none');
            label.textContent = `${route.kind} ${route.name}`;
            layer.appendChild(label);
        }
    }
    // The route being drawn right now.
    if (routeDraft.active && routeDraft.points.length) {
        drawDots(routeDraft.points, '#ffffff');
        if (routeDraft.points.length > 1) drawPath(routeDraft.points, '#ffffff', 1.2, true, 0.9);
    }
}

/** The workshop list for one airspace, rebuilt when routes change. */
function renderUserRouteList() {
    const list = document.getElementById('centre-route-list');
    if (!list) return;
    const icao = centreState.airspaceIcao;
    const routes = icao ? routesFor(userRoutesAll, icao) : [];
    if (!routes.length) {
        list.innerHTML = '<div style="font-size:.75em; opacity:.6;">No custom routes for this airspace yet - pick a kind and press Draw.</div>';
        return;
    }
    list.innerHTML = '';
    for (const route of routes) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:6px; align-items:center; font-size:.78em; margin-bottom:3px;';
        const swatch = document.createElement('span');
        swatch.style.cssText = `display:inline-block; width:10px; height:10px; border-radius:2px; background:${route.color};`;
        const label = document.createElement('span');
        label.textContent = `${route.kind} ${route.name}`;
        label.style.opacity = route.visible === false ? '.45' : '1';
        const eye = document.createElement('button');
        eye.className = 'menu-button';
        eye.style.fontSize = '.85em';
        eye.textContent = route.visible === false ? 'Show' : 'Hide';
        eye.addEventListener('click', () => {
            userRoutesAll = setUserRouteVisible(userRoutesAll, icao, route.id, route.visible === false);
            persistUserRoutes();
            renderUserRouteList();
        });
        const del = document.createElement('button');
        del.className = 'menu-button';
        del.style.fontSize = '.85em';
        del.textContent = 'Delete';
        del.addEventListener('click', () => {
            userRoutesAll = deleteUserRoute(userRoutesAll, icao, route.id);
            persistUserRoutes();
            if (suggestedUserRouteId === route.id) suggestedUserRouteId = '';
            renderUserRouteList();
        });
        row.appendChild(swatch);
        row.appendChild(label);
        row.appendChild(eye);
        row.appendChild(del);
        list.appendChild(row);
    }
}

/**
 * "Which route do I put this aircraft on": the nearest route of the kind this
 * airspace is for the selected flight, with the live join heading - recomputed
 * every data cycle from the aircraft's current position, so it stays correct
 * as the aircraft moves. A shortcut for the controller, never an order: the
 * kind and the name are stated so the choice can be second-guessed.
 */
function refreshRouteSuggestion() {
    const out = document.getElementById('centre-route-suggest-output');
    if (!out) return;
    const selected = (typeof window !== 'undefined' && typeof window.__atasoftCurrentSelectedId === 'function')
        ? window.__atasoftCurrentSelectedId()
        : null;
    const feed = (typeof window !== 'undefined' && typeof window.__atasoftAircraftData === 'function')
        ? window.__atasoftAircraftData()
        : null;
    const icao = centreState.airspaceIcao;
    let text = '';
    let suggested = '';
    const record = selected && feed ? feed[selected] : null;
    if (icao && record) {
        const pick = suggestRouteFor(userRoutesAll, icao, record);
        if (pick) {
            suggested = pick.route.id;
            const fp = record.flightPlan || {};
            const ends = pick.kind === 'ARR' ? String(fp.arriving || '') : (pick.kind === 'DEP' ? String(fp.departing || '') : 'overflight');
            const hdg = pick.join.heading == null ? '--' : `${formatJoinHeading(pick.join.heading, pick.join.turn)}°`;
            const distUnits = pick.join.dist;
            text = `${pick.route.kind} ${pick.route.name} - join HDG ${hdg} (${(distUnits / NM_TO_UNITS).toFixed(1)} NM to route, ${ends})`;
        } else {
            const kind = routeKindForFlight(icao, record.flightPlan);
            text = `No ${kind} route for ${icao} yet - draw one above.`;
        }
    }
    suggestedUserRouteId = suggested;
    if (text !== lastSuggestText) {
        lastSuggestText = text;
        out.textContent = text;
    }
}

function setRouteDraftMode(active) {
    routeDraft.active = !!active;
    if (!routeDraft.active) routeDraft.points = [];
    const btn = document.getElementById('centre-route-draw');
    if (btn) {
        btn.textContent = routeDraft.active ? `Drawing ${routeDraft.points.length} pt - click map (Finish to save)` : 'Draw route on map';
        btn.classList.toggle('menu-button-active', routeDraft.active);
    }
}

function mapClickToWorld(svg, clientX, clientY) {
    try {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const ctm = svg.getScreenCTM();
        if (!ctm) return null;
        const p = pt.matrixTransform(ctm.inverse());
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        return { x: p.x, y: p.y };
    } catch (_) {
        return null;
    }
}

function worldUnitsPerPixel(mapSvg) {
    try {
        const ctm = mapSvg.getScreenCTM();
        if (ctm && ctm.a) return 1 / Math.abs(ctm.a);
    } catch (_) {}
    return 1;
}

function renderCentreRouteLayers(mapSvg, currentZoom) {
    if (!mapSvg) return;
    const boundaryLayer = getLayer(mapSvg, 'centre-boundary-layer');
    const routesLayer = getLayer(mapSvg, 'centre-routes-layer');
    const u = worldUnitsPerPixel(mapSvg);

    // Centre boundary ring (approximation - see header notes). Only rebuilt
    // when the airspace/radius actually changes, not on every data cycle -
    // this is a static geometry layer and rebuilding it 1-2x/second was
    // needless DOM churn (part of the reported Centre-mode lag).
    const center = centreState.airspaceIcao ? getAirportPoint(centreState.airspaceIcao) : null;
    const zone = center
        ? (getAirspaceZone(mapSvg, centreState.airspaceIcao, centreState.radiusNM * NM_TO_UNITS)
            || circleZone(center.cx, center.cy, centreState.radiusNM * NM_TO_UNITS))
        : null;
    const boundaryKey = `${centreState.airspaceIcao}|${centreState.radiusNM}|${centreState.bufferNM}|${zone && zone.chartDerived ? 'chart' : 'circle'}`;
    if (lastBoundaryKey === boundaryKey) {
        // unchanged - leave the existing outline in place
    } else if (center && zone) {
        lastBoundaryKey = boundaryKey;
        boundaryLayer.innerHTML = '';
        const NS = 'http://www.w3.org/2000/svg';
        const stats = zoneRadiusStats(zone);

        if (zone.chartDerived) {
            // The drawn sector, as a polygon on the chart's own boundary lines.
            const outline = document.createElementNS(NS, 'path');
            outline.setAttribute('d', zonePathData(zone));
            // The sector is a region: filled, and its edge sits exactly on the
            // chart's own boundary (see buildAirspaceZone), so this outline is
            // solid - a dashed copy beside the drawn line read as "off by a few
            // pixels" on the scope.
            outline.setAttribute('class', 'centre-airspace-outline');
            boundaryLayer.appendChild(outline);

            // Buffer: the same shape pushed outward by the buffer distance, so
            // "nearby" follows the sector instead of a second circle.
            const bufferUnits = centreState.bufferNM * NM_TO_UNITS;
            const expanded = zone.points.map(([x, y]) => {
                const dx = x - zone.cx;
                const dy = y - zone.cy;
                const d = Math.hypot(dx, dy) || 1;
                const k = (d + bufferUnits) / d;
                return [zone.cx + dx * k, zone.cy + dy * k];
            });
            const bufferOutline = document.createElementNS(NS, 'path');
            bufferOutline.setAttribute('d', zonePathData({ chartDerived: true, points: expanded }));
            bufferOutline.setAttribute('fill', 'none');
            bufferOutline.setAttribute('class', 'centre-airspace-buffer');
            bufferOutline.setAttribute('stroke-dasharray', `${3 * u},${6 * u}`);
            bufferOutline.setAttribute('stroke-width', 1);
            bufferOutline.setAttribute('vector-effect', 'non-scaling-stroke');
            boundaryLayer.appendChild(bufferOutline);

            const label = document.createElementNS(NS, 'text');
            label.setAttribute('x', zone.cx);
            label.setAttribute('y', zone.cy - (stats ? stats.max : 0) - 6 * u);
            label.setAttribute('text-anchor', 'middle');
            label.setAttribute('class', 'centre-airspace-label');
            label.setAttribute('font-size', 10 * u);
            label.textContent = `${centreState.airspaceIcao} CTR (chart boundary)`;
            boundaryLayer.appendChild(label);
        } else {
            const ring = document.createElementNS(NS, 'circle');
            ring.setAttribute('cx', center.cx);
            ring.setAttribute('cy', center.cy);
            ring.setAttribute('r', centreState.radiusNM * NM_TO_UNITS);
            ring.setAttribute('class', 'centre-airspace-ring');
            ring.setAttribute('stroke-dasharray', `${6 * u},${5 * u}`);
            ring.setAttribute('stroke-width', 1.2);
            ring.setAttribute('vector-effect', 'non-scaling-stroke');
            boundaryLayer.appendChild(ring);

            const bufferRing = document.createElementNS(NS, 'circle');
            bufferRing.setAttribute('cx', center.cx);
            bufferRing.setAttribute('cy', center.cy);
            bufferRing.setAttribute('r', (centreState.radiusNM + centreState.bufferNM) * NM_TO_UNITS);
            bufferRing.setAttribute('fill', 'none');
            bufferRing.setAttribute('class', 'centre-airspace-buffer');
            bufferRing.setAttribute('stroke-dasharray', `${3 * u},${6 * u}`);
            bufferRing.setAttribute('stroke-width', 1);
            bufferRing.setAttribute('vector-effect', 'non-scaling-stroke');
            boundaryLayer.appendChild(bufferRing);

            const label = document.createElementNS(NS, 'text');
            label.setAttribute('x', center.cx);
            label.setAttribute('y', center.cy - centreState.radiusNM * NM_TO_UNITS - 6 * u);
            label.setAttribute('text-anchor', 'middle');
            label.setAttribute('class', 'centre-airspace-label');
            label.setAttribute('font-size', 10 * u);
            label.textContent = `${centreState.airspaceIcao} CENTRE (~${centreState.radiusNM}NM, no drawn boundary)`;
            boundaryLayer.appendChild(label);
        }
    } else {
        lastBoundaryKey = boundaryKey;
        boundaryLayer.innerHTML = '';
    }

    // Routes + waypoints
    routesLayer.innerHTML = '';
    const NS = 'http://www.w3.org/2000/svg';
    const stateColor = { ACTIVE: '#4fd6ff', DEVIATED: '#ffb454', CONFLICT: '#ff5f6d', GO_AROUND: '#ff5f6d', INVALID: '#7a7f9a', COMPLETED: '#7a7f9a' };
    // ONLY the selected aircraft, and only while its route briefing is open.
    // This is the core declutter fix: a sector full of Centre routes used to
    // paint every active route at once whether its aircraft was selected or
    // not, which is what made the generator look like unrequested clutter.
    const selectedId = (typeof window !== 'undefined' && typeof window.__atasoftCurrentSelectedId === 'function')
        ? window.__atasoftCurrentSelectedId()
        : null;
    const routesToDraw = (centreState.enabled && centreRouteOpen && selectedId && activeRoutes.has(selectedId))
        ? [[selectedId, activeRoutes.get(selectedId)]]
        : [];
    if (!routesToDraw.length) routesLayer.innerHTML = '';
    for (const [id, route] of routesToDraw) {
        const ac = window.__atasoftAircraftData ? window.__atasoftAircraftData()[id] : null;
        if (!ac || !ac.position || route.waypoints.length === 0) continue;
        const color = route.emergency ? '#ff5f6d' : (stateColor[route.state] || '#4fd6ff');
        const ox = ac.position.x / 100, oy = ac.position.y / 100;

        let prevX = ox, prevY = oy;
        route.waypoints.forEach((wp, i) => {
            // Approach/Final legs get their own dashed style so the published
            // approach is visually separable from the enroute portion (spec:
            // "approach lines separate").
            const isApproach = wp.kind === 'APPROACH' || wp.kind === 'FINAL';
            const legColor = isApproach ? '#ffd466' : color;
            const line = document.createElementNS(NS, 'line');
            line.setAttribute('x1', prevX); line.setAttribute('y1', prevY);
            line.setAttribute('x2', wp.x); line.setAttribute('y2', wp.y);
            line.setAttribute('stroke', legColor);
            line.setAttribute('stroke-width', i === route.currentLegIndex ? 1.8 : 1);
            line.setAttribute('stroke-opacity', i < route.currentLegIndex ? 0.3 : 0.95);
            if (isApproach) line.setAttribute('stroke-dasharray', '6,4');
            line.setAttribute('vector-effect', 'non-scaling-stroke');
            routesLayer.appendChild(line);

            // Waypoint dots carry the leg's role as well as the route state:
            // enroute cyan/state, approach amber, final orange, runway green.
            const waypointColor = wp.kind === 'APPROACH' ? '#ffd466'
                : (wp.kind === 'FINAL' ? '#ff9f6b'
                    : (wp.kind === 'RUNWAY' ? '#7dffb0' : color));
            const dot = document.createElementNS(NS, 'circle');
            dot.setAttribute('cx', wp.x); dot.setAttribute('cy', wp.y);
            dot.setAttribute('r', i === route.currentLegIndex ? 2.8 * u : 2.2 * u);
            dot.setAttribute('fill', i === route.currentLegIndex ? waypointColor : 'rgba(255,255,255,0.4)');
            dot.setAttribute('stroke', waypointColor);
            dot.setAttribute('stroke-width', i === route.currentLegIndex ? 1.2 : 0.7);
            dot.setAttribute('vector-effect', 'non-scaling-stroke');
            routesLayer.appendChild(dot);

            // Compact info box near the waypoint (spec #14) - only for the
            // current/next couple of legs, to avoid cluttering the map with
            // boxes for waypoints already passed.
            if (i >= route.currentLegIndex && i <= route.currentLegIndex + 1) {
                const boxX = wp.x + 8 * u, boxY = wp.y - 8 * u;
                const g = document.createElementNS(NS, 'g');
                const rect = document.createElementNS(NS, 'rect');
                rect.setAttribute('x', boxX); rect.setAttribute('y', boxY - 22 * u);
                rect.setAttribute('width', 74 * u); rect.setAttribute('height', 30 * u);
                rect.setAttribute('rx', 3 * u);
                rect.setAttribute('fill', 'rgba(6,8,20,0.82)');
                rect.setAttribute('stroke', waypointColor);
                rect.setAttribute('stroke-width', 1);
                rect.setAttribute('vector-effect', 'non-scaling-stroke');
                g.appendChild(rect);

                const altText = wp.reqAlt == null ? 'ALT: UNAVAIL' : `ALT: ~${wp.reqAlt}FT`;
                const kindText = wp.kind && wp.kind !== wp.id ? ` · ${wp.kind}` : '';
                [
                    { t: wp.id + kindText + (wp.kind === 'RUNWAY' && wp.runway ? ` ${wp.runway}${wp.verified ? '' : '~'}` : ''), dy: 8 },
                    { t: `HDG ${formatReqHeading(wp.reqHeading, wp.reqTurn)}°`, dy: 18 },
                    { t: altText, dy: 27 }
                ].forEach(line2 => {
                    const t = document.createElementNS(NS, 'text');
                    t.setAttribute('x', boxX + 4 * u);
                    t.setAttribute('y', boxY - 22 * u + line2.dy * u);
                    t.setAttribute('fill', waypointColor);
                    t.setAttribute('font-size', 7.5 * u);
                    t.textContent = line2.t;
                    g.appendChild(t);
                });
                routesLayer.appendChild(g);
            }

            prevX = wp.x; prevY = wp.y;
        });
    }

    // The controller's own airways, same frame (never airspace geometry -
    // renderUserRoutes only paints the workshop's polylines). They are part
    // of the Centre overlay, so they are visible while that overlay (or a
    // route being drawn) is open, not as permanent paint over the scope.
    const centrePanel = document.getElementById('centre-overlay');
    if (routeDraft.active || (centrePanel && centrePanel.classList.contains('show'))) {
        renderUserRoutes(mapSvg);
    } else {
        const userLayer = document.getElementById('centre-user-routes-layer');
        if (userLayer) userLayer.innerHTML = '';
    }
}

// =====================================================================
// Label / info-panel hooks (called from main.js's updateLabel/updateOverlay)
// =====================================================================
export function getCentreLabelExtra(id) {
    if (!centreState.enabled) return null;
    const route = activeRoutes.get(id);
    if (!route) return null;
    // ATASOFT: an arrival that is ON FINAL and cannot land (runway occupied, or
    // landing traffic inside the spacing minima ahead - see the TRAFFIC PLAN
    // section) is advised to go around instead of being given a heading. This
    // is the one case where a heading is the wrong instruction.
    if (route.goAround) return { text: 'REQ GO AROUND', color: '#ff5f6d' };
    if (route.reqHeading == null) return null;
    const hdg = formatReqHeading(route.reqHeading, route.reqTurn);
    if (route.state === 'DEVIATED') return { text: `DEV REQ ${hdg}°`, color: '#ffb454' };
    if (route.state === 'CONFLICT') return { text: `CFL REQ ${hdg}°`, color: '#ff5f6d' };
    return { text: `REQ HDG ${hdg}°`, color: '#4fd6ff' };
}

// Where this route joins the approach line, and how far out, so an entry
// point that is per-flight (staggered in trail) is visible as such instead of
// looking like the one published gate everybody else uses.
function describeRouteEntry(route) {
    if (!route.runwayInfo || !route.runwayInfo.name || !route.destinationIcao) return null;
    const line = approachLines.getApproachLine(route.destinationIcao, route.runwayInfo.name);
    if (!line) return null;
    const wp = route.waypoints.find(w => w.id === 'APPROACH')
        || route.waypoints.find(w => w.id === 'ABEAM')
        || route.waypoints.find(w => w.id === 'FINAL');
    if (!wp) return null;
    return { id: wp.id, nm: approachLines.offsetFromLine(line, wp.x, wp.y).alongNM, publishedNM: APPROACH_WAYPOINT_NM };
}

export function isCentreRoutePanelOpen() {
    return centreRouteOpen;
}

export function setCentreRoutePanelOpen(open) {
    centreRouteOpen = !!open;
    return centreRouteOpen;
}

/** Close the briefing and take its path off the scope at once. */
export function hideCentreRoutePanel() {
    centreRouteOpen = false;
    const layer = document.getElementById('centre-routes-layer');
    if (layer) layer.innerHTML = '';
    const panel = document.getElementById('centre-route-container');
    if (panel) panel.innerHTML = '';
}

/** Repaint only the Centre layers after the panel's Show/Hide click. */
export function redrawCentreRouteMap() {
    const mapSvg = document.getElementById('map-svg');
    if (!mapSvg) return;
    renderCentreRouteLayers(mapSvg, 1);
}

function centreRouteShell(route, stateLabel, body) {
    const runway = route.runwayInfo && route.runwayInfo.name
        ? `RWY ${escapeHtml(route.runwayInfo.name)}`
        : 'NO RWY';
    const emergency = route.emergency ? ' is-emergency' : '';
    return `
    <div class="centre-route-shell${emergency}">
        <button type="button" class="centre-route-toggle" data-centre-action="toggle-route-panel"
            aria-expanded="${centreRouteOpen ? 'true' : 'false'}">
            <span class="centre-route-toggle-title">CENTRE ROUTE</span>
            <span class="centre-route-toggle-meta">${escapeHtml(stateLabel)} · ${runway}</span>
            <span class="centre-route-toggle-action">${centreRouteOpen ? 'HIDE' : 'SHOW'}</span>
        </button>
        <div class="centre-route-expanded"${centreRouteOpen ? '' : ' hidden'}>${body}</div>
        ${centreRouteOpen ? '' : '<div class="centre-route-hint">Route guidance hidden to keep the scope clear - click SHOW.</div>'}
    </div>`;
}

export function getCentreRoutePanelHtml(id) {
    if (!centreState.enabled) return '';
    const route = activeRoutes.get(id);
    if (!route) return '';
    const stateLabel = {
        ACTIVE: 'ACTIVE', DEVIATED: '⚠ ROUTE DEVIATION', CONFLICT: '⚠ RUNWAY SEQUENCE CONFLICT',
        GO_AROUND: '⚠ GO AROUND ADVISED',
        INVALID: 'INVALID', COMPLETED: 'COMPLETED'
    }[route.state] || route.state;

    const runwayLine = route.runwayInfo && route.runwayInfo.name
        ? `${escapeHtml(route.runwayInfo.name)} (${escapeHtml(route.runwayInfo.source)})`
        : 'UNVERIFIED (no ATIS/wind data)';
    const advice = getCentreTrafficAdvice(id);
    const adviceLine = advice
        ? `<span class="fp-highlight${advice.kind === 'IMMEDIATE' ? ' is-critical' : ''}">${advice.kind === 'ALT' ? 'AUTO ALTITUDE' : (advice.kind === 'IMMEDIATE' ? 'IMMEDIATE ACTION' : 'AUTO HEADING')} : ${escapeHtml(commandLinesSafe(advice).join(' | '))}</span>`
            + `<span style="opacity:.8;">${escapeHtml(advice.text)}</span>`
        : '';
    const currentRunway = route.runwayInfo && route.runwayInfo.name;
    const alternateRunway = ((route.runwayInfo && route.runwayInfo.candidates) || [])
        .find(rwy => rwy !== currentRunway) || null;
    const goAroundButton = route.goAround
        ? `<button type="button" class="menu-button" data-centre-action="go-around" data-id="${escapeHtml(route.aircraftId)}" style="margin-top:4px; border-color:#ff5f6d; color:#ff8f98;">REQ GO AROUND · ACK &amp; REROUTE${alternateRunway ? ' RWY ' + escapeHtml(alternateRunway) : ' (NO ALTERNATE)'}</button>`
        : '';
    const seq = route.sequence;
    const entry = describeRouteEntry(route);
    const plan = route.destinationIcao ? getTrafficPlanFor(route.destinationIcao) : null;
    const seqLine = seq
        ? `#${escapeHtml(seq.seq)} of ${escapeHtml(seq.total)} on RWY ${escapeHtml(seq.rwy)}`
            + (seq.behindId
                ? `, ${seq.spacingNM != null ? seq.spacingNM.toFixed(1) + ' NM' : '?'} / ${seq.spacingSec != null ? Math.round(seq.spacingSec) + ' s' : '?'} behind ${escapeHtml(currentCallsign(seq.behindId))}`
                : ', first in sequence')
        : null;
    const entryLine = entry
        ? `${escapeHtml(entry.id)} at ${entry.nm.toFixed(1)} NM`
            + (seq && seq.seq > 1 ? ` (own entry, ${seq.seq - 1} in trail ahead)` : '')
        : null;
    const depHere = plan ? plan.departures.length : 0;
    const depRwy = plan && plan.depRunwayRow ? plan.depRunwayRow.name : null;
    const occHere = plan ? plan.occupancy.map(o => `RWY ${escapeHtml(o.rwy)}: ${o.ids.map(id => escapeHtml(currentCallsign(id))).join(', ')}`) : [];

        if (route.state === 'INVALID') {
        return centreRouteShell(route, stateLabel, `
        <div id="centre-route-block">
            <span class="fp-highlight">CENTRE ROUTE⠀: INVALID</span>
            <span>Reason⠀⠀⠀⠀⠀⠀⠀: ${escapeHtml(route.invalidReason || 'Unknown')}</span>
        </div>`);
    }


    const destLine = route.destinationIcao
        ? `${escapeHtml(route.destinationIcao)}${route.emergency ? ' (EMERGENCY DIVERT)' : ''}`
        : '—';
    return centreRouteShell(route, route.emergency ? 'EMERGENCY' : stateLabel, `
    <div id="centre-route-block"${route.emergency ? ' style="border-left:3px solid #ff5f6d; padding-left:6px;"' : ''}>
        <span class="fp-highlight"${route.emergency ? ' style="color:#ff5f6d;"' : ''}>CENTRE ROUTE⠀: ${route.emergency ? '⚠ EMERGENCY' : escapeHtml(stateLabel)}</span>
        <span>Destination⠀⠀⠀: ${destLine}</span>
        <span>Runway⠀⠀⠀⠀⠀⠀⠀: ${runwayLine}</span>
        ${adviceLine}
        <span>Req. Heading⠀: ${escapeHtml(formatReqHeading(route.reqHeading, route.reqTurn))}${route.reqHeading != null ? '°' : ''}</span>
        <span>Req. Altitude : ${route.reqAlt != null ? '~' + escapeHtml(route.reqAlt) + 'ft' : 'UNAVAILABLE'} <span style="opacity:.6;">(3° advisory)</span></span>
        ${seqLine ? `<span>Sequence⠀⠀⠀⠀⠀: ${seqLine}${seq && seq.conflict ? ' <span style="color:var(--danger);">⚠ CLOSE IN TRAIL</span>' : ''}</span>` : ''}
        ${entryLine ? `<span>Entry⠀⠀⠀⠀⠀⠀⠀⠀: ${entryLine}</span>` : ''}
        ${depHere ? `<span>Field traffic⠀: ${plan.arrivals.length} arrival(s)${depRwy ? `, ${depHere} dep queued on RWY ${escapeHtml(depRwy)}` : ''}</span>` : ''}
        ${occHere.length ? `<span style="color:var(--danger);">Runway busy⠀⠀: ${occHere.join(' | ')}</span>` : ''}
        ${route.goAround ? `<span style="color:var(--danger);">⚠ GO AROUND⠀: ${escapeHtml(route.goAround)}</span>` : ''}
        ${route.goAround ? `<span style="color:var(--danger); opacity:.9;">Suggested call: "GO AROUND, climb runway heading, expect vectors${alternateRunway ? ' to RWY ' + escapeHtml(alternateRunway) : ''}."</span>` : ''}
        ${goAroundButton}
        ${route.runwayInfo && route.runwayInfo.reason ? `<span style="opacity:.75;">Runway choice: ${escapeHtml(route.runwayInfo.reason)}</span>` : ''}
    </div>`);
}

// =====================================================================
// Settings / panel wiring
// =====================================================================
export function initCentreModule() {
    const toggle = document.getElementById('centre-mode-toggle');
    const select = document.getElementById('centre-airspace-select');
    const radiusInput = document.getElementById('centre-radius-input');
    const debugToggle = document.getElementById('centre-debug-toggle');
    const panel = document.getElementById('centre-overlay');
    const btn = document.getElementById('centre-button');

    if (select && select.options.length === 0) {
        Object.keys(airportInfo).forEach(icao => {
            const opt = document.createElement('option');
            opt.value = icao;
            opt.textContent = icao;
            select.appendChild(opt);
        });
        if (centreState.airspaceIcao) select.value = centreState.airspaceIcao;
    }

    if (toggle) {
        toggle.checked = centreState.enabled;
        toggle.addEventListener('change', () => {
            centreState.enabled = toggle.checked;
            resetTrafficAdvice();
            try { localStorage.setItem('atasoft_centre_enabled', String(centreState.enabled)); } catch (_) {}
            if (btn) btn.style.display = centreState.enabled ? 'inline-flex' : 'none';
            if (!centreState.enabled) {
                if (panel) panel.classList.remove('show');
                // Turning Centre Mode off drops the generated path too: it is
                // not a permanent chart layer and must not outlive its mode.
                hideCentreRoutePanel();
            }
        });
        if (btn) btn.style.display = centreState.enabled ? 'inline-flex' : 'none';
    }
    if (select) {
        select.addEventListener('change', () => {
            centreState.airspaceIcao = select.value;
            resetTrafficAdvice();
            try { localStorage.setItem('atasoft_centre_airspace', centreState.airspaceIcao); } catch (_) {}
            // A different sector is a different set of workshop routes.
            setRouteDraftMode(false);
            suggestedUserRouteId = '';
            lastSuggestText = '';
            renderUserRouteList();
        });
    }
    if (radiusInput) {
        radiusInput.value = centreState.radiusNM;
        radiusInput.addEventListener('change', () => {
            const v = parseFloat(radiusInput.value);
            if (Number.isFinite(v) && v > 5) {
                centreState.radiusNM = v;
                try { localStorage.setItem('atasoft_centre_radius', String(v)); } catch (_) {}
            }
        });
    }
    if (debugToggle) {
        debugToggle.addEventListener('change', () => { centreState.debug = debugToggle.checked; });
    }
    if (btn && panel) {
        btn.addEventListener('click', () => panel.classList.toggle('show'));
        const closeBtn = panel.querySelector('.close-svg');
        if (closeBtn) closeBtn.addEventListener('click', () => panel.classList.remove('show'));
    }

    const regenBtn = document.getElementById('centre-regenerate-route');
    if (regenBtn) {
        regenBtn.addEventListener('click', () => {
            // force: an explicit Regenerate is the one action that is allowed to
            // drop the flight's runway lock and pick again.
            if (window.__atasoftCurrentSelectedId) requestCentreRoute(window.__atasoftCurrentSelectedId(), { force: true });
        });
    }

    const emergBtn = document.getElementById('centre-emergency-route');
    if (emergBtn) {
        emergBtn.addEventListener('click', () => {
            if (window.__atasoftCurrentSelectedId) requestEmergencyDivert(window.__atasoftCurrentSelectedId());
        });
    }

    const autoToggle = document.getElementById('centre-auto-route-toggle');
    if (autoToggle) {
        autoToggle.checked = centreState.autoRoute;
        autoToggle.addEventListener('change', () => {
            centreState.autoRoute = autoToggle.checked;
            try { localStorage.setItem('atasoft_centre_auto_route', String(centreState.autoRoute)); } catch (_) {}
        });
    }

    // --- Route Workshop ---------------------------------------------------
    const routeKind = document.getElementById('centre-route-kind');
    if (routeKind) {
        routeKind.innerHTML = '';
        for (const kind of ROUTE_KINDS) {
            const opt = document.createElement('option');
            opt.value = kind;
            opt.textContent = `${kind} - ${ROUTE_KIND_LABELS[kind]}`;
            routeKind.appendChild(opt);
        }
        routeKind.value = routeDraft.kind;
        routeKind.addEventListener('change', () => {
            routeDraft.kind = ROUTE_KINDS.includes(routeKind.value) ? routeKind.value : 'ARR';
            const colorInput = document.getElementById('centre-route-color');
            if (colorInput && !colorInput.dataset.touched) colorInput.value = ROUTE_KIND_DEFAULT_COLORS[routeDraft.kind];
        });
    }
    const routeColor = document.getElementById('centre-route-color');
    if (routeColor) {
        routeColor.value = ROUTE_KIND_DEFAULT_COLORS[routeDraft.kind];
        routeColor.addEventListener('change', () => { routeColor.dataset.touched = '1'; });
    }
    const routeDrawBtn = document.getElementById('centre-route-draw');
    if (routeDrawBtn) {
        routeDrawBtn.addEventListener('click', () => {
            if (!centreState.enabled || !centreState.airspaceIcao) return;
            const nameInput = document.getElementById('centre-route-name');
            const kindInput = document.getElementById('centre-route-kind');
            const colorInput = document.getElementById('centre-route-color');
            routeDraft.kind = kindInput && ROUTE_KINDS.includes(kindInput.value) ? kindInput.value : 'ARR';
            routeDraft.name = nameInput ? nameInput.value : '';
            routeDraft.color = colorInput ? colorInput.value : '';
            setRouteDraftMode(!routeDraft.active);
        });
    }
    const routeFinishBtn = document.getElementById('centre-route-finish');
    if (routeFinishBtn) {
        routeFinishBtn.addEventListener('click', () => {
            if (!routeDraft.active) return;
            const res = addUserRoute(userRoutesAll, {
                icao: centreState.airspaceIcao,
                kind: routeDraft.kind,
                name: routeDraft.name,
                color: routeDraft.color,
                points: routeDraft.points,
            });
            userRoutesAll = res.all;
            persistUserRoutes();
            setRouteDraftMode(false);
            renderUserRouteList();
        });
    }
    const routeCancelBtn = document.getElementById('centre-route-cancel');
    if (routeCancelBtn) {
        routeCancelBtn.addEventListener('click', () => setRouteDraftMode(false));
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && routeDraft.active) setRouteDraftMode(false);
    });
    // The REQ GO AROUND card is rebuilt on every data cycle, so its click is
    // handled by delegation - one listener for every future copy of the
    // button, including the one that appears while the panel is open.
    document.addEventListener('click', (event) => {
        const button = event.target && typeof event.target.closest === 'function'
            ? event.target.closest('[data-centre-action="go-around"]')
            : null;
        if (!button) return;
        const id = button.dataset.id;
        if (!id) return;
        acknowledgeGoAround(id);
        if (window.__atasoftSelectAircraft) window.__atasoftSelectAircraft(id);
    });
    // The generated route is collapsed by default. This one delegated listener
    // serves every rebuilt copy of the panel, so the once-a-second refresh can
    // never leave the button without its handler.
    document.addEventListener('click', (event) => {
        const button = event.target && typeof event.target.closest === 'function'
            ? event.target.closest('[data-centre-action="toggle-route-panel"]')
            : null;
        if (!button) return;
        event.preventDefault();
        centreRouteOpen = !centreRouteOpen;
        if (typeof window.__atasoftRefreshSelectedPanel === 'function') {
            window.__atasoftRefreshSelectedPanel();
        }
        redrawCentreRouteMap();
    });
    // Map clicks while drawing append workshop points. Aircraft symbols stop
    // their own clicks from bubbling, so a click on traffic never lands here -
    // only the empty map draws.
    document.addEventListener('click', (e) => {
        if (!routeDraft.active || !centreState.enabled) return;
        const svg = document.getElementById('map-svg');
        if (!svg || !svg.contains(e.target)) return;
        const p = mapClickToWorld(svg, e.clientX, e.clientY);
        if (!p) return;
        routeDraft.points.push(p);
        if (routeDraft.points.length > 64) routeDraft.points.shift();
        setRouteDraftMode(true); // refreshes the point count on the button
    });
    renderUserRouteList();
}

// Debug helper (console-based - see header notes on why not a full visual
// debug overlay). Call from the browser console: window.centreDebug(id)
try {
    window.centreDebug = function (id) {
        const route = activeRoutes.get(id);
        console.log('[Centre] route for', id, route);
        return route;
    };
} catch (_) {}
