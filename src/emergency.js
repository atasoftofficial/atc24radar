// ATASOFT ATC24 Radar - Emergency & Traffic Awareness System (TCAS / Alert Engine)
// Handles AWDEV/ATC24 API emergencies, Atasoft-detected rapid descent/dive,
// sudden violent turns, and proximate traffic conflicts (converging paths at near altitude).
// Provides audio alert queue, map markers (red hollow rings), snapshot review & FDR logs.
//
// ATASOFT: two-tier TCAS-style traffic logic (v2) -----------------------------
// The old single-tier check fired the full "TRAFFIC ALERT!" (with sound) the
// instant its geometry test was true on a single frame. That made it prone to
// false alarms from ordinary one-frame telemetry noise (a dropped packet, a
// momentary bad altitude/position sample, a ground-flag flicker right at
// rotation/touchdown) and from parked/taxiing aircraft that were briefly
// misclassified as airborne. It's replaced with:
//   1. Confirmed-airborne hysteresis - an aircraft only becomes eligible for
//      pairwise traffic checks after 2 consecutive frames report it as not
//      on the ground, so a single flickering ground flag can't suddenly pull
//      a gate-parked aircraft into the traffic pool.
//   2. A broader, quieter "Traffic Advisory" (TA) tier and a tighter
//      "Traffic Alert" (RA-like) tier - mirrors real TCAS TA-before-RA
//      behaviour and gives a more comprehensive picture instead of only
//      ever showing the most severe case.
//   3. Extra guards on the RA tier: both aircraft must show a real in-flight
//      groundspeed, and a slow/near-airport pair (rollout, pattern, apron
//      proximity) is downgraded to TA instead of firing the full alert.
//   4. Two-cycle + time-based confirmation before a pair can reach RA with
//      sound, which kills single-frame glitches (incl. position "teleports")
//      that used to read as traffic that was never really there.
import GroundOffsets from './data/GroundOffsets.js';
import RunwayThresholds from './data/RunwayThresholds.js';
import airportInfoData from './data/AirportInfo.js';
// ATASOFT: the same approach line the ILS cone and the routes use, so the
// runway corridor below is the runway the chart draws (see src/approachLine.js).
import { createApproachLines } from './approachLine.js?v=4';
// ATASOFT: alert sounds are static files too - versioned so a re-uploaded
// voice clip is not served from a long-lived browser cache.
import { assetUrl } from './assetUrl.js?v=1';
// ATASOFT: the traffic nudge tone and the clock-position geometry. Both live in
// the scope-alert module (synthesized, no audio file), and the nudge is played
// from there precisely because it must NOT be gated on the voice-alert setting:
// a controller who switched the recordings off still has to be nudged.
import { playScopeChime } from './scopeAlerts.js?v=9';
import { observeGoAround, resetGoAround } from './goAroundRule.js?v=1';
// The pairwise traffic check and its wording. Both are pure modules so Node
// can drive every case (tools/verify-traffic-advice.mjs); desktop/src/traffic.cpp
// carries the same rule for the Windows scope.
import { createTrafficEngine } from './trafficEngine.js?v=4';
// The no-time-left vertical instruction is read out loud: at that range the
// instruction only works if both crews hear it.
import { announceTraffic, setActiveAircraftCount } from './voice.js?v=16';
import { spokenCallsign, isHeavyType } from './callsignSpeech.js?v=1';
import { createSpeedLimitWatcher } from './speedLimit.js?v=1';
import { collectEmergencyMode, emergencyFrequencyList, emergencyModeKeys, pruneEmergencyModeDismissedKeys, hasNewEmergencyModeKey } from './emergencyMode.js?v=4';
import { createDiveWatcher } from './diveAlert.js?v=1';
let diveWatcher = null;
let emergencyModeSignature = '';
let emergencyModeState = null;
let emergencyModeDismissed = false;
let emergencyModeDismissedKeys = new Set();
let emergencyModeElements = null;

// 250 kt below 3000 ft is a condition: it speaks, then repeats at most every
// 20 s while it lasts. The Windows app carries the same rule in app.cpp.
// Both watchers are created lazily so source-level test loaders that strip
// imports can still load this module without the helper functions.
let speedLimitWatcher = null;

let audioQueue = [];
let isAudioPlaying = false;
let audioCooldownMap = new Map(); // key -> last alert timestamp
let voiceAlertsEnabled = true;

// Load voice alerts setting from localStorage
try {
    const saved = localStorage.getItem('atasoft_voice_alerts');
    if (saved !== null) {
        voiceAlertsEnabled = saved === 'true';
    }
} catch (_) {}

// Audio element singleton to prevent overlap
let alertAudio = null;
function getAudioElement() {
    if (!alertAudio) {
        alertAudio = new Audio();
        alertAudio.addEventListener('ended', onAudioEnded);
        alertAudio.addEventListener('error', onAudioEnded);
    }
    return alertAudio;
}

function onAudioEnded() {
    isAudioPlaying = false;
    processAudioQueue();
}

function processAudioQueue() {
    if (isAudioPlaying || audioQueue.length === 0) return;
    if (!voiceAlertsEnabled) {
        audioQueue = [];
        return;
    }

    const nextSound = audioQueue.shift();
    if (!nextSound) return;

    isAudioPlaying = true;
    const audio = getAudioElement();
    audio.src = assetUrl(nextSound);
    audio.play().catch(() => {
        // Autoplay policy or missing file - proceed cleanly
        isAudioPlaying = false;
        setTimeout(processAudioQueue, 200);
    });
}

// ---------------------------------------------------------------------------
// ATASOFT: the short siren that goes with the red EM tag on the scope.
//
// Why not an mp3: this is a two-second attention getter, not a recorded call.
// It is synthesized (two up-down sweeps on one square oscillator), so it starts
// the instant the alert appears, needs no asset to upload or cache-bust, and
// sounds the same on every device. It is deliberately SHORT and quiet next to
// the voice clips, and it respects the same "Voice Alerts" switch - muting the
// voice must mute the siren too.
// ---------------------------------------------------------------------------
let sirenContext = null;

export function playEmergencySiren() {
    if (!voiceAlertsEnabled) return false;
    if (typeof window === 'undefined') return false;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return false;
    try {
        if (!sirenContext) sirenContext = new Ctor();
        const ctx = sirenContext;
        // A page that has not been touched yet starts the context suspended;
        // resume() is harmless (and ignored) when it is already running.
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            ctx.resume().catch(() => {});
        }
        const start = ctx.currentTime + 0.02;
        const sweep = 0.18;               // 4 sweeps -> 0.72 s in total
        const oscillator = ctx.createOscillator();
        const envelope = ctx.createGain();
        oscillator.type = 'square';
        // 620 -> 980 -> 620 -> 980 -> 620: a small, unmistakable siren, not a
        // musical interval (the scope chimes are the musical ones).
        oscillator.frequency.setValueAtTime(620, start);
        oscillator.frequency.linearRampToValueAtTime(980, start + sweep);
        oscillator.frequency.linearRampToValueAtTime(620, start + sweep * 2);
        oscillator.frequency.linearRampToValueAtTime(980, start + sweep * 3);
        oscillator.frequency.linearRampToValueAtTime(620, start + sweep * 4);
        // Ramped in and out: a hard-edged square wave clicks, and a click reads
        // as a broken audio path rather than an alert.
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.exponentialRampToValueAtTime(0.055, start + 0.03);
        envelope.gain.setValueAtTime(0.055, start + sweep * 4 - 0.05);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + sweep * 4);
        oscillator.connect(envelope);
        envelope.connect(ctx.destination);
        oscillator.start(start);
        oscillator.stop(start + sweep * 4 + 0.02);
        return true;
    } catch (_) {
        return false;
    }
}

export function playAudioAlertSequence(files, cooldownKey = null, cooldownMs = 30000) {
    if (!voiceAlertsEnabled) return;
    const now = Date.now();
    if (cooldownKey) {
        const last = audioCooldownMap.get(cooldownKey) || 0;
        if (now - last < cooldownMs) return;
        audioCooldownMap.set(cooldownKey, now);
    }

    files.forEach(f => {
        if (!audioQueue.includes(f)) {
            audioQueue.push(f);
        }
    });
    processAudioQueue();
}

// History buffers for detecting rapid dive & sudden violent turns
const aircraftHistory = new Map(); // id -> Array<{ alt, heading, speed, x, y, ts }>
const activeIncidents = new Map(); // incidentKey -> incident object
const incidentHistory = []; // session-long list of incidents for "Review History"
let selectedTrafficConflict = null;

// The traffic engine keeps its own state (airborne hysteresis, altitude and
// heading trends, latched advice, minimum separation), so this module only has
// to turn its conflicts into cards, tones and voice.
const trafficEngine = createTrafficEngine();
// A pair that has already been spoken once keeps a 15 s gap, so a long urgent
// conflict does not repeat the whole instruction on every poll.
const urgentAdviceAt = new Map();
const NM_TO_UNITS = 3307.14286 / 100; // world SVG units per nautical mile (matches main.js's scale)

// ATASOFT: alert scope. Runway alerts from every airport in the feed used to
// arrive at whichever station was open - the reported "10 alerts at IRFD from
// irrelevant airports". The engine now keeps alerts for the selected station
// only by default, with an explicit All stations / Off choice in Settings.
const ALERT_STATION_RADIUS_NM = 25;
let alertScope = 'station'; // 'station' | 'all' | 'off'
let activeStationIcao = null;
try {
    const savedScope = localStorage.getItem('atasoft_alert_scope');
    if (savedScope === 'station' || savedScope === 'all' || savedScope === 'off') alertScope = savedScope;
} catch (_) {}

const CENTRE_STATION_ALIASES = {
    IOCC: 'ITKO',
    IBCC: 'IBTH',
    IPCC: 'IPPH',
    IGCC: 'IGRV',
};

// Centre codes (IBCC = IBTH, IRCC = IRFD ...) select the same field station.
// Keep this in step with src/positionClaim.js and desktop/src/app.cpp.
function normaliseStationCode(code) {
    const raw = String(code == null ? '' : code).trim().toUpperCase();
    if (!raw) return null;
    if (CENTRE_STATION_ALIASES[raw]) return CENTRE_STATION_ALIASES[raw];
    if (raw.length === 4 && raw.slice(2) === 'CC') {
        const prefix = raw.slice(0, 2);
        const match = airportCenters
            .map(a => a.code)
            .filter(c => c.slice(0, 2) === prefix)
            .sort()[0];
        if (match) return match;
    }
    return raw;
}

export function setActiveStation(icao) {
    activeStationIcao = normaliseStationCode(icao);
}

export function setAlertScope(scope) {
    alertScope = (scope === 'all' || scope === 'off') ? scope : 'station';
    try { localStorage.setItem('atasoft_alert_scope', alertScope); } catch (_) {}
    if (alertScope === 'off') {
        audioQueue = [];
        // Switched off means off: the engine forgets its pairs, so turning the
        // alerts back on does not resurrect a stale card and a latched advice.
        trafficEngine.reset();
    }
    updateEmergencyUI();
    updateIncidentMarkers();
}

export function getAlertScope() {
    return alertScope;
}

// ---------------------------------------------------------------------------
// ATASOFT: WHICH TRAFFIC IS MINE.
//
// The TCAS-style checks run over EVERY pair in the feed, so traffic alerts
// have to be filtered to the station this controller is working. Open fields
// are close together (IBTH/IBCC and IRFD are only about 7.8 NM apart), and the
// selected field's drawn sector can be a 40 NM fallback circle that covers a
// neighbouring field. The nearest-field ownership test therefore runs FIRST:
//
//   1. A point within ALERT_STATION_RADIUS_NM of any field belongs to the
//      NEAREST field. If that is not the selected station, the pair is not
//      ours - even when the selected sector polygon/circle contains it.
//   2. A point farther than the station radius from every field belongs to
//      the selected station only when it is inside the drawn sector handed
//      over by main.js (setTrafficArea).
//
// The alert SCOPE still wins: 'off' silences traffic entirely, and 'all' means
// every station in the feed (Settings -> Alert Scope).
// ---------------------------------------------------------------------------
let trafficArea = null; // { station, contains(x, y) } | null - see setTrafficArea

/**
 * main.js hook: the area a traffic alert belongs to.
 * @param {{station?: string, contains?: (x: number, y: number) => boolean}|null} area
 */
export function setTrafficArea(area) {
    if (!area || typeof area.contains !== 'function') {
        trafficArea = null;
        return;
    }
    trafficArea = {
        ...area,
        station: area.station ? normaliseStationCode(area.station) : null,
    };
}

/**
 * Is a conflict at this map point one this controller has to act on?
 * Pure decision over the state above; tested by tools/verify-scope-alerts.mjs.
 */
function trafficPointInArea(x, y) {
    if (alertScope === 'off') return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (alertScope === 'all') return true;
    if (!activeStationIcao) return false;
    const near = stationForPoint(x, y);
    // A pair near another field belongs to that field's station, never to the
    // selected one - even if the selected field's sector circle/reach covers
    // it (IBTH/IBCC and IRFD are close neighbours).
    if (near) return near === activeStationIcao;
    // En-route, far from every field: only the selected field's drawn sector
    // may claim it.
    if (!trafficArea) return false;
    if (trafficArea.station && trafficArea.station !== activeStationIcao) return false;
    try {
        return trafficArea.contains(x, y) === true;
    } catch (_) {
        return false;
    }
}

/** Exposed for the tools: "would a conflict at this point be mine?". */
export function isTrafficPointInMyArea(x, y) {
    return trafficPointInArea(x, y);
}

// Approximate airport centers/radii, reused from GroundOffsets so this module
// doesn't need to import from main.js (would risk a circular ES module
// dependency, since main.js already imports from this file). Same formula
// main.js itself uses for its own coarse "is this point over an airport" test.
const airportCenters = Object.entries(GroundOffsets).map(([code, d]) => ({
    code,
    cx: d.x,
    cy: d.y,
    radiusUnits: Math.max(22, Math.min(45, 1 / (d.zoom * 2)))
}));

function isNearAnyAirport(x, y, paddingNM = 0.5) {
    const padUnits = paddingNM * NM_TO_UNITS;
    for (const a of airportCenters) {
        const dx = x - a.cx, dy = y - a.cy;
        const r = a.radiusUnits + padUnits;
        if (dx * dx + dy * dy <= r * r) return true;
    }
    return false;
}

// ATASOFT: which airport an alert belongs to. Runway alerts name it directly;
// every other alert takes the nearest airport to its map location, provided
// that airport is within the station radius. An en-route conflict with no
// field nearby therefore has no station and is not shown while the scope is
// set to "Selected station only".
function nearestAirportForPoint(x, y) {
    let best = null, bestD = Infinity;
    for (const a of airportCenters) {
        const d = Math.hypot(x - a.cx, y - a.cy) / NM_TO_UNITS;
        if (d < bestD - 1e-9
            || (Math.abs(d - bestD) <= 1e-9 && (!best || a.code < best.code))) {
            bestD = d;
            best = a;
        }
    }
    return best ? { code: best.code, distanceNm: bestD } : null;
}

function stationForPoint(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const near = nearestAirportForPoint(x, y);
    return near && near.distanceNm <= ALERT_STATION_RADIUS_NM ? near.code : null;
}

function incidentInScope(inc) {
    if (!inc) return false;
    if (alertScope === 'off') return false;
    if (alertScope === 'all') return true;
    return !!inc.station && !!activeStationIcao && inc.station === activeStationIcao;
}

function visibleActiveIncidents() {
    return Array.from(activeIncidents.values()).filter(incidentInScope);
}

// --- Low altitude ("MSAW-style") + go-around detection state ---
const pendingLowAltitude = new Map(); // id -> ms timestamp first seen low+away-from-airport
const LOWALT_CONFIRM_MS = 2000;
const goAroundState = new Map(); // id -> { steepDescent, minAltitude }, shared go-around rule
const GOAROUND_TTL_MS = 15000; // how long a go-around marker stays visible

// --- Runway safety (incursion / stopped-on-runway) state + geometry -----
// Same approximation the extended-centerline tool in main.js uses: a runway's
// heading comes from its name (25L -> 250 deg), and its threshold is either a
// calibrated RunwayThresholds.js entry or an estimate from the airport
// center. There's no real runway-length/width data, so a generous fixed
// corridor stands in for the actual pavement - good enough to catch "two
// aircraft on the same runway" or "something stopped on the runway", not
// precise enough to trust down to the meter.
const RUNWAY_LENGTH_GUESS_NM = 1.8;
// 0.035 NM is ~65 m to each side, i.e. a 130 m corridor: wider than any real
// runway, but narrow enough that the apron/gate row beside it cannot fall
// inside. (0.06 NM - 111 m each side - still caught parked aircraft at IRFD.)
const RUNWAY_CORRIDOR_HALF_WIDTH_NM = 0.035;
const pendingIncursions = new Map(); // "icao-rwy" -> ms timestamp first seen with 2+ aircraft
let previousCycleIncursionKeys = new Set();
const INCURSION_CONFIRM_MS = 1200;
const runwayStationarySince = new Map(); // "id|icao-rwy" -> ms timestamp first seen stopped there
// ATASOFT: an aircraft is only a candidate for "stopped on the runway" after
// it has actually rolled on that runway. Without this, a parked gate aircraft
// whose coordinates happened to fall inside the approximate corridor sat
// there for 75 s and raised a runway obstruction alarm - the reported IRFD
// false positive. A landing/departing aircraft has real roll speed first, so
// the genuine case still fires.
const runwayMotionSeen = new Map(); // "id|icao-rwy" -> ms timestamp of last roll
const RUNWAY_ROLL_SPEED_KT = 8;
// ATASOFT: how long after its last roll an aircraft still counts as "on" the
// runway. Ten minutes was far too long: an aircraft that landed, taxied to a
// gate whose coordinates happen to fall inside the (approximate) runway
// corridor stayed "occupying" that runway for the rest of the watch, and after
// 75 s of sitting still raised a false obstruction alarm - the reported IRFD
// gate false positive. 90 s is long enough for a rollout to finish, and short
// enough that a parked aircraft ages out of the check.
const RUNWAY_MOTION_MEMORY_MS = 90 * 1000;
// ...which is why the stop confirmation has to fit inside that window: 45 s
// stopped after a real roll is a blocked runway, and it is reached before the
// motion memory expires (at 75 s the aircraft would already have aged out).
const STUCK_CONFIRM_MS = 45000;
// ATASOFT: last cycle's answer to "who is physically ON which runway" - the
// same corridor/projection the incursion check above uses. Centre Mode reads
// this to decide whether an arrival on final can actually land (see
// src/centre.js's GO AROUND), which is why it is published as a snapshot of
// ids rather than kept private here.
let runwayOccupancy = []; // [{ icao, rwy, ids: [...], maxSpeedKt }]

const approachLines = createApproachLines({
    thresholds: RunwayThresholds,
    airports: airportCenters,
    live: () => (typeof window !== 'undefined' && window.__atasoftRunwayThresholds)
        ? window.__atasoftRunwayThresholds()
        : null,
});

function getRunwayCorridor(icao, rwy) {
    // ATASOFT: the corridor is the runway's own approach line (the chart's
    // course, not the name's multiple of ten) - the same line the ILS cone
    // and the routes use.
    const line = approachLines.getApproachLine(icao, rwy);
    if (!line) return null;
    // Real pavement length when the other end is known too, otherwise the
    // deliberately generous guess (there is no runway-length data here).
    const other = approachLines.getApproachLine(icao, reciprocalRunwayName(line.rwy));
    let lengthNM = RUNWAY_LENGTH_GUESS_NM;
    if (other) {
        const real = Math.hypot(other.tx - line.tx, other.ty - line.ty) / NM_TO_UNITS;
        if (real > 0.4) lengthNM = Math.min(RUNWAY_LENGTH_GUESS_NM, real);
    }
    return { key: line.key, tx: line.tx, ty: line.ty, dirX: line.dirX, dirY: line.dirY, lengthNM };
}

// The runway at the far end of the same pavement: numeric reciprocal with the
// suffix mirrored (25L and 7R are one strip, 25R and 7L are).
function reciprocalRunwayName(name) {
    const s = String(name || '').toUpperCase();
    const num = parseInt(s, 10);
    if (!Number.isFinite(num)) return s;
    const suffix = { L: 'R', R: 'L', C: 'C' }[(/([LCR])$/.exec(s) || [])[1]] ?? '';
    let r = (num + 18) % 36;
    if (r === 0) r = 36;
    return String(r).padStart(/^0\d/.test(s) ? 2 : 1, '0') + suffix;
}

// Along-track / perpendicular distance (both in NM) of (x,y) from a runway
// corridor's threshold. Returns null when the point isn't within the
// (approximate) runway length at all - i.e. clearly a different part of the
// airport, not this runway.
// ATASOFT: the threshold's own approach line points AWAY from the runway
// (that is where arrivals come from), so the PAVEMENT lies on the negative
// side of it. Measuring north of the threshold put the whole corridor beside
// the field - on the approach path instead of the runway - where nothing on
// the runway could ever be detected in it.
function projectOntoRunway(corridor, x, y) {
    const dx = x - corridor.tx, dy = y - corridor.ty;
    const along = (dx * corridor.dirX + dy * corridor.dirY) / NM_TO_UNITS;
    const perp = Math.abs(dx * -corridor.dirY + dy * corridor.dirX) / NM_TO_UNITS;
    const length = corridor.lengthNM || RUNWAY_LENGTH_GUESS_NM;
    if (along < -length || along > 0.15) return null;
    return { along, perp };
}

export function setVoiceAlerts(enabled) {
    voiceAlertsEnabled = !!enabled;
    try {
        localStorage.setItem('atasoft_voice_alerts', voiceAlertsEnabled ? 'true' : 'false');
    } catch (_) {}
}

export function isVoiceAlertsEnabled() {
    return voiceAlertsEnabled;
}

export function getActiveIncidents() {
    return Array.from(activeIncidents.values());
}

// Which aircraft are physically on a runway right now (ground aircraft whose
// position projects onto the runway's own corridor). Empty when nothing is on
// a runway - so a caller can tell "the runway is clear" apart from "no data".
export function getRunwayOccupancy() {
    return runwayOccupancy.map(o => ({ icao: o.icao, rwy: o.rwy, ids: o.ids.slice(), maxSpeedKt: o.maxSpeedKt }));
}

export function getIncidentHistory() {
    return incidentHistory;
}

// ATASOFT: which individual aircraft is IN an emergency right now, for the map
// symbol's own flashing state (main.js getPlaneIcon/updateAircraftLayer). The
// incident list already drives the top-bar badge and the drawer; without this
// the aircraft at the centre of the alert looked exactly like every other
// target on the scope. Only single-aircraft emergency types count - a traffic
// conflict or a runway incursion involves two aircraft and is not, by itself,
// either one of them declaring an emergency, and flashing both symbols red
// would make the scope unreadable exactly when the controller needs it most.
const EMERGENCY_SYMBOL_TYPES = new Set([
    'API_EMERGENCY',
    'ATASOFT_RAPID_DESCENT',
    'ATASOFT_SUDDEN_TURN',
    'ATASOFT_LOW_ALTITUDE',
]);

export function isAircraftInEmergency(id) {
    if (!id) return false;
    // ATASOFT: a 7700 published by a controller through the signed-in radar is a
    // server-wide mark, not a local incident. chat.js maintains this map from
    // /api-state.php; consulting it here makes the red EM tag, the scope split
    // and the existing siren all follow the published mark without a second
    // rendering path.
    if (typeof window !== 'undefined' && window.__atasoftServerEmergencies) {
        const marks = window.__atasoftServerEmergencies;
        if (marks[String(id)] || marks[String(id).toUpperCase()]) return true;
    }
    for (const inc of activeIncidents.values()) {
        if (!EMERGENCY_SYMBOL_TYPES.has(inc.type)) continue;
        if (inc.aircraft1 && inc.aircraft1.id === id) return true;
        if (inc.aircraft2 && inc.aircraft2.id === id) return true;
    }
    return false;
}

export function dismissIncident(incidentId) {
    activeIncidents.delete(incidentId);
    updateIncidentMarkers();
    updateEmergencyUI();
}

/**
 * Main evaluation loop called on every radar update cycle
 */
export function evaluateEmergenciesAndTraffic(aircraftData, currentSelectedId, mapSvg, currentZoom = 1) {
    const now = Date.now();
    // Density is measured on airborne targets: a busy apron does not make a
    // quiet centre read like a machine gun.
    if (typeof setActiveAircraftCount === 'function') {
        setActiveAircraftCount(Object.values(aircraftData || {}).filter(ac =>
            ac && ac.position && ac.isOnGround !== true && ac.isTaxiing !== true).length);
    }
    if (!speedLimitWatcher && typeof createSpeedLimitWatcher === 'function') speedLimitWatcher = createSpeedLimitWatcher();
    if (speedLimitWatcher) for (const event of speedLimitWatcher.update(aircraftData, now)) {
        const text = event.text.replace(event.callsign, spokenCallsign(event.callsign));
        announceTraffic(text, `speed:${event.id}:${Math.floor(now / 20000)}`);
    }
    if (!diveWatcher && typeof createDiveWatcher === 'function') diveWatcher = createDiveWatcher();
    if (diveWatcher) for (const event of diveWatcher.update(aircraftData, now)) {
        const text = event.text.replace(event.callsign, spokenCallsign(event.callsign));
        announceTraffic(text, `dive:${event.id}:${Math.floor(now / 20000)}`);
    }
    updateEmergencyMode(aircraftData);
    const currentActiveKeys = new Set();
    const groundList = []; // on-ground aircraft, for runway-safety checks (section 3)

    // 1. Maintain history and check single-aircraft anomalies (Dive, Spin, API Emergency)
    for (const [id, ac] of Object.entries(aircraftData)) {
        if (!ac || !ac.position) continue;
        const isOnGround = ac.isOnGround === true || ac.isTaxiing === true;
        const alt = ac.altitude ?? 0;
        const spd = ac.speed ?? 0;
        const hdg = ac.heading ?? 0;
        const posX = ac.position.x / 100;
        const posY = ac.position.y / 100;

        // Record history
        if (!aircraftHistory.has(id)) {
            aircraftHistory.set(id, []);
        }
        const hist = aircraftHistory.get(id);
        hist.push({ alt, heading: hdg, speed: spd, x: posX, y: posY, ts: now });
        if (hist.length > 20) hist.shift();

        if (isOnGround) {
            // A landed aircraft starts a fresh approach/rule state if it flies
            // again; the steep-descent state must not survive the landing.
            goAroundState.delete(id);
            groundList.push({ id, ac, alt, spd, hdg, posX, posY });
        }

        // Single aircraft checks only if airborne
        if (!isOnGround) {
            // A) AWDEV / ATC24 API Emergency flag
            if (ac.isEmergencyOccuring || ac.emergency) {
                const key = `api-${id}`;
                currentActiveKeys.add(key);
                registerIncident({
                    key,
                    type: 'API_EMERGENCY',
                    severity: 'CRITICAL',
                    title: 'DECLARED EMERGENCY (API / AWDEV)',
                    description: `Aircraft ${callsignOf(id, ac)} declared emergency via ATC24/AWDEV transponder.`,
                    aircraft1: formatAcSnapshot(id, ac, posX, posY),
                    location: { x: posX, y: posY },
                    soundSeq: ['emergency.mp3']
                });
            }

            // B) Atasoft-Detected Rapid Altitude Loss / Dive (>1000ft drop in <8s or >3200ft/min dive)
            if (hist.length >= 2) {
                const oldest = hist[0];
                const dt = (now - oldest.ts) / 1000;
                if (dt >= 1.2 && dt <= 10) {
                    const altDrop = oldest.alt - alt;
                    const fpm = (altDrop / dt) * 60;
                    if (altDrop >= 1000 || fpm >= 3200) {
                        const key = `dive-${id}`;
                        currentActiveKeys.add(key);
                        registerIncident({
                            key,
                            type: 'ATASOFT_RAPID_DESCENT',
                            severity: 'CRITICAL',
                            title: 'RAPID DESCENT / DIVE DETECTED',
                            description: `Aircraft ${callsignOf(id, ac)} losing altitude at extreme rate (-${Math.round(fpm)} ft/min).`,
                            aircraft1: formatAcSnapshot(id, ac, posX, posY),
                            location: { x: posX, y: posY },
                            soundSeq: ['emergency.mp3']
                        });
                    }
                }
            }

            // C) Atasoft-Detected Sudden Violent Heading Change / Extreme Bank (>75° in <3s at high speed)
            if (spd > 100 && hist.length >= 2) {
                const oldest = hist[0];
                const dt = (now - oldest.ts) / 1000;
                if (dt >= 1.2 && dt <= 6) {
                    let diffHdg = Math.abs(hdg - oldest.heading);
                    if (diffHdg > 180) diffHdg = 360 - diffHdg;
                    if (diffHdg >= 70) {
                        const key = `turn-${id}`;
                        currentActiveKeys.add(key);
                        registerIncident({
                            key,
                            type: 'ATASOFT_SUDDEN_TURN',
                            severity: 'WARNING',
                            title: 'SUDDEN UNCONTROLLED TURN / BANK',
                            description: `Aircraft ${callsignOf(id, ac)} turned ${Math.round(diffHdg)}° in ${dt.toFixed(1)}s at ${spd}kt.`,
                            aircraft1: formatAcSnapshot(id, ac, posX, posY),
                            location: { x: posX, y: posY },
                            soundSeq: ['emergency.mp3']
                        });
                    }
                }
            }

            // D) Atasoft-Detected Low Altitude, away from any airport
            // ("MSAW"-style proxy). No real terrain data exists, so this
            // stays deliberately conservative: clearly below a safe pattern
            // altitude, well clear of any airport's approach/pattern area,
            // and moving with real airspeed (rules out a stale/glitched
            // reading that slipped past the ground flag). Held for
            // LOWALT_CONFIRM_MS before it actually alerts.
            if (alt > 0 && alt < 700 && spd >= 40 && !isNearAnyAirport(posX, posY, 2.5)) {
                if (!pendingLowAltitude.has(id)) pendingLowAltitude.set(id, now);
                if (now - pendingLowAltitude.get(id) >= LOWALT_CONFIRM_MS) {
                    const key = `lowalt-${id}`;
                    currentActiveKeys.add(key);
                    registerIncident({
                        key,
                        type: 'ATASOFT_LOW_ALTITUDE',
                        severity: 'WARNING',
                        title: 'LOW ALTITUDE - CHECK AIRCRAFT',
                        description: `Aircraft ${callsignOf(id, ac)} at only ${Math.round(alt)}ft, well clear of any airport.`,
                        aircraft1: formatAcSnapshot(id, ac, posX, posY),
                        location: { x: posX, y: posY },
                        soundSeq: ['emergency.mp3']
                    });
                }
            } else {
                pendingLowAltitude.delete(id);
            }

            // E) Atasoft-Detected Go-Around / Missed Approach - informational,
            // not an alarm (no sound): the shared rule needs a steep descent
            // (VS <= -1200 ft/min) FIRST, then a climb of at least +500 ft
            // above the lowest altitude after it, while still low and near an
            // airport. Measure VS over the closest sample at least 0.4 s old
            // (not a 5-sample average, which hides a short steep descent).
            if (hist.length >= 2 && alt < 3000 && isNearAnyAirport(posX, posY, 3)) {
                let older = null;
                for (let i = hist.length - 2; i >= 0 && i >= hist.length - 6; i--) {
                    const dt = (now - hist[i].ts) / 1000;
                    if (dt >= 0.4 && dt <= 10) {
                        older = hist[i];
                        break;
                    }
                }
                if (older) {
                    const dt = (now - older.ts) / 1000;
                    const fpm = ((alt - older.alt) / dt) * 60;
                    let state = goAroundState.get(id);
                    if (!state) {
                        state = { steepDescent: false, minAltitude: 0, hasMinAltitude: false };
                        goAroundState.set(id, state);
                    }
                    if (observeGoAround(state, alt, fpm)) {
                        const key = `goaround-${id}-${now}`;
                        registerIncident({
                            key,
                            type: 'ATASOFT_GO_AROUND',
                            severity: 'WARNING',
                            title: 'GO-AROUND / MISSED APPROACH',
                            description: `Aircraft ${callsignOf(id, ac)} climbing ${Math.round(alt - state.minAltitude)} ft after a steep descent near an airport.`,
                            aircraft1: formatAcSnapshot(id, ac, posX, posY),
                            location: { x: posX, y: posY },
                            soundSeq: []
                        });
                        resetGoAround(state);
                    }
                }
            } else {
                goAroundState.delete(id);
            }
        }
    }

    // 2. TRAFFIC CONFLICT - the shared engine (src/trafficEngine.js).
    //
    // The pairwise maths, the tier hysteresis, the latched advice, the
    // arbiter and the wording moved into two pure modules so that every case
    // can be driven with plain data in Node (tools/verify-traffic-advice.mjs)
    // and the Windows scope has ONE file to mirror. This section only turns
    // the engine's conflicts into incidents, cards, tones and voice.
    let activeTrafficForSelected = null;

    const trafficConflicts = trafficEngine.update(
        Object.entries(aircraftData).filter(([, ac]) => ac && ac.position).map(([id, ac]) => ({
            id,
            name: callsignOf(id, ac),
            x: ((ac.position && ac.position.x) || 0) / 100,
            y: ((ac.position && ac.position.y) || 0) / 100,
            alt: ac.altitude ?? 0,
            spd: ac.speed ?? 0,
            hdg: ac.heading ?? 0,
            ground: ac.isOnGround === true || ac.isTaxiing === true,
            // A crew already dealing with an emergency is never told to turn.
            emergency: ac.isEmergencyOccuring === true || ac.emergency === true
                || isAircraftInEmergency(id),
        })),
        { now, inArea: trafficPointInArea, nearAirport: isNearAnyAirport },
    );

    for (const conflict of trafficConflicts) {
        const { key, tier } = conflict;
        const a1 = aircraftData[conflict.idA];
        const a2 = aircraftData[conflict.idB];
        if (!a1 || !a2) continue;
        const name1 = conflict.nameA;
        const name2 = conflict.nameB;
        // Source-level test loaders strip imports; without the helper the raw
        // callsign is still correct for the UI, only the spoken copy changes.
        const spokenName1 = typeof spokenCallsign === 'function'
            ? spokenCallsign(name1, { heavy: typeof isHeavyType === 'function' && isHeavyType(a1.type) })
            : name1;
        const spokenName2 = typeof spokenCallsign === 'function'
            ? spokenCallsign(name2, { heavy: typeof isHeavyType === 'function' && isHeavyType(a2.type) })
            : name2;
        const distNM = conflict.distanceNm;
        const altDiff = conflict.altDiffFt;
        const pos1 = { x: ((a1.position && a1.position.x) || 0) / 100, y: ((a1.position && a1.position.y) || 0) / 100 };
        const pos2 = { x: ((a2.position && a2.position.x) || 0) / 100, y: ((a2.position && a2.position.y) || 0) / 100 };
        const existed = activeIncidents.has(key);
        currentActiveKeys.add(key);

        // The trend is what a controller acts on. "1.2 NM" alone says nothing
        // about whether the pair is getting worse, and the closest approach is
        // the number that decides how much time is left.
        // "opening" is only the truth when the range really grows: a 3 kt
        // closure used to be printed as "opening".
        const trend = (conflict.closingKt > 0.5
            ? `closing ${Math.max(1, Math.round(conflict.closingKt))} kt`
            : 'opening')
            + `, CPA ${conflict.cpaNm.toFixed(1)} NM`
            + (conflict.tcpa !== null ? ` in ${Math.round(conflict.tcpa)} s` : '');
        // Short card: the other aircraft's clock and range, the trend, then the
        // instruction. The reverse clock position and the historical minimum
        // separation were dropped: both made the card longer without changing
        // what the controller does next.
        // The reference aircraft stays on the card: "1 o'clock" alone does not
        // say whose clock. "of <own callsign>" is the shortest way to say it.
        const contact = `${name2} ${conflict.clockA} o'clock of ${name1}`;
        const verticalAdvice = /^VERTICAL:/i.test(conflict.advice);
        const lead = tier === 'RA'
            ? (conflict.urgent ? 'No turn time. ' : (verticalAdvice ? '' : 'Resolve: '))
            : tier === 'PROXIMITY' ? '' : (verticalAdvice ? '' : 'Suggest: ');
        const description = tier === 'PROXIMITY'
            ? `${contact}. ${conflict.advice}`
            : `${contact}, ${distNM.toFixed(1)} NM, ${altDiff} ft. ${trend}. ${lead}${conflict.advice}`;

        registerIncident({
            key,
            type: tier === 'RA' ? 'ATASOFT_TRAFFIC_CONFLICT'
                : tier === 'PROXIMITY' ? 'ATASOFT_TRAFFIC_PROXIMITY' : 'ATASOFT_TRAFFIC_ADVISORY',
            severity: tier === 'RA' ? 'CRITICAL' : 'ADVISORY',
            title: tier === 'RA' ? 'TRAFFIC ALERT - CONVERGING'
                : tier === 'PROXIMITY' ? 'TRAFFIC - PASSING' : 'TRAFFIC - CLOSE',
            description,
            aircraft1: formatAcSnapshot(conflict.idA, a1, pos1.x, pos1.y),
            aircraft2: formatAcSnapshot(conflict.idB, a2, pos2.x, pos2.y),
            separationNM: distNM.toFixed(1),
            separationAlt: altDiff,
            minSepNm: Number(Math.min(conflict.minSepNm, distNM).toFixed(2)),
            urgent: conflict.urgent,
            acute: conflict.acute === true,
            location: { x: conflict.midX, y: conflict.midY },
            // Already confirmed by the traffic filter to be this controller's
            // own station (nearest field, or the drawn sector far from every
            // field), so the ring and alert row belong to this station.
            station: activeStationIcao,
            soundSeq: tier === 'RA' ? ['emergency.mp3', 'traffic-emergency.mp3'] : []
        });

        // The nudge is NOT part of the voice queue: it plays even with the
        // voice clips switched off (see nudgeTraffic). The engine already
        // throttled it per pair and across pairs, so an acute pair taps sooner
        // but two reminders never land on top of each other.
        if (tier !== 'PROXIMITY' && conflict.nudge) {
            // The engine owns the throttle (per pair and across pairs), so the
            // second gate here must not eat a reminder it already authorised.
            nudgeTraffic(key, `${name2} at ${conflict.clockA} o'clock of ${name1} - ${distNM.toFixed(1)} NM, ${altDiff} ft apart`, 0, 0);
        }

        // "AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT" is spoken as well as
        // written: it is the one instruction that only works when BOTH crews
        // act on it, and at this range the controller is not reading the card.
        // A new card is already read out with its detail (main.js's
        // reconcileTrafficCards), so only the escalation speaks here.
        if (conflict.urgent && existed) {
            const lastSpoken = urgentAdviceAt.get(key) || 0;
            if (now - lastSpoken >= 15000) {
                urgentAdviceAt.set(key, now);
                // Its own voice key: the card announcement already owns the
                // pair key, and sharing it would let a 20 s cooldown swallow
                // the one line that has to be heard.
                const spokenAdvice = String(conflict.advice || '')
                    .split(name1).join(spokenName1)
                    .split(name2).join(spokenName2);
                announceTraffic(spokenAdvice, `${key}-urgent`);
            }
        }

        if (tier === 'RA' && (currentSelectedId === conflict.idA || currentSelectedId === conflict.idB)) {
            const selectedIsA = currentSelectedId === conflict.idA;
            activeTrafficForSelected = {
                targetId: selectedIsA ? conflict.idB : conflict.idA,
                targetCallsign: selectedIsA ? name2 : name1,
                ownCallsign: selectedIsA ? name1 : name2,
                clock: selectedIsA ? conflict.clockA : conflict.clockB,
                separationNM: distNM.toFixed(1),
                separationAlt: altDiff
            };
        }
    }
    for (const spokenKey of [...urgentAdviceAt.keys()]) {
        if (!trafficConflicts.some(c => c.key === spokenKey)) urgentAdviceAt.delete(spokenKey);
    }

    // 3. Runway safety: incursion (2+ aircraft on the same runway at once,
    // at least one with real roll speed) and stopped/obstructing aircraft
    // (stationary on a runway too long). See getRunwayCorridor() for the
    // geometry this leans on and its accuracy caveat.
    const groundByAirport = new Map(); // icao -> ground aircraft near it
    for (const g of groundList) {
        let nearest = null, nearestDist = Infinity;
        for (const a of airportCenters) {
            const d = Math.hypot(g.posX - a.cx, g.posY - a.cy);
            if (d < nearestDist) { nearestDist = d; nearest = a; }
        }
        if (nearest && nearestDist <= nearest.radiusUnits + 2 * NM_TO_UNITS) {
            if (!groundByAirport.has(nearest.code)) groundByAirport.set(nearest.code, []);
            groundByAirport.get(nearest.code).push(g);
        }
    }

    const currentCycleIncursionKeys = new Set();
    runwayOccupancy = [];
    for (const [icao, aircraftHere] of groundByAirport.entries()) {
        const runways = (airportInfoData[icao] && airportInfoData[icao].runways) || [];
        for (const rwy of runways) {
            const corridor = getRunwayCorridor(icao, rwy);
            if (!corridor) continue;

            const onThisRunway = [];
            for (const g of aircraftHere) {
                const proj = projectOntoRunway(corridor, g.posX, g.posY);
                if (proj && proj.perp <= RUNWAY_CORRIDOR_HALF_WIDTH_NM) onThisRunway.push(g);
            }

            // Only aircraft that have actually rolled on this runway can be
            // "on" it for occupancy/stuck purposes. A parked gate aircraft
            // that happens to project into the approximate corridor has never
            // moved there and is not obstructing a runway.
            const motionKeys = new Map();
            for (const g of onThisRunway) {
                const mk = `${g.id}|${icao}-${rwy}`;
                motionKeys.set(g.id, mk);
                if ((g.spd || 0) >= RUNWAY_ROLL_SPEED_KT) runwayMotionSeen.set(mk, now);
            }
            const occupied = onThisRunway.filter(g => {
                const mk = motionKeys.get(g.id);
                return (g.spd || 0) >= RUNWAY_ROLL_SPEED_KT || runwayMotionSeen.has(mk);
            });

            if (occupied.length) {
                runwayOccupancy.push({
                    icao, rwy,
                    ids: occupied.map(g => g.id),
                    maxSpeedKt: occupied.reduce((m, g) => Math.max(m, g.spd || 0), 0),
                });
            }

            // --- Incursion ---
            // Only aircraft that have actually rolled here count (the same
            // `occupied` list the obstruction check uses). Counting the raw
            // corridor projection let a parked gate aircraft form one half of
            // an "incursion" with a landing aircraft that happened to pass it.
            const pairKey = `incursion-${icao}-${rwy}`;
            if (occupied.length >= 2 && occupied.some(g => g.spd >= 35)) {
                currentActiveKeys.add(pairKey);
                currentCycleIncursionKeys.add(pairKey);
                if (!pendingIncursions.has(pairKey)) pendingIncursions.set(pairKey, now);
                if (previousCycleIncursionKeys.has(pairKey) && now - pendingIncursions.get(pairKey) >= INCURSION_CONFIRM_MS) {
                    const [g1, g2] = occupied;
                    registerIncident({
                        key: pairKey,
                        type: 'ATASOFT_RUNWAY_INCURSION',
                        severity: 'CRITICAL',
                        title: `RUNWAY INCURSION - RWY ${rwy} (${icao})`,
                        description: `${occupied.length} aircraft on RWY ${rwy} at ${icao} at the same time (${callsignOf(g1.id, g1.ac)} & ${callsignOf(g2.id, g2.ac)}).`,
                        aircraft1: formatAcSnapshot(g1.id, g1.ac, g1.posX, g1.posY),
                        aircraft2: formatAcSnapshot(g2.id, g2.ac, g2.posX, g2.posY),
                        station: icao,
                        location: { x: (g1.posX + g2.posX) / 2, y: (g1.posY + g2.posY) / 2 },
                        soundSeq: ['emergency.mp3']
                    });
                }
            } else {
                pendingIncursions.delete(pairKey);
            }

            // --- Stopped / obstructing aircraft ---
            for (const g of occupied) {
                const stuckKey = `${g.id}|${icao}-${rwy}`;
                if ((g.spd || 0) < 5) {
                    if (!runwayStationarySince.has(stuckKey)) runwayStationarySince.set(stuckKey, now);
                    const heldMs = now - runwayStationarySince.get(stuckKey);
                    if (heldMs >= STUCK_CONFIRM_MS) {
                        const key = `stuck-${stuckKey}`;
                        currentActiveKeys.add(key);
                        registerIncident({
                            key,
                            type: 'ATASOFT_RUNWAY_OBSTRUCTION',
                            severity: 'CRITICAL',
                            title: `AIRCRAFT STOPPED ON RUNWAY - ${rwy} (${icao})`,
                            description: `Aircraft ${callsignOf(g.id, g.ac)} hasn't moved on RWY ${rwy} at ${icao} for over ${Math.round(heldMs / 1000)}s.`,
                            aircraft1: formatAcSnapshot(g.id, g.ac, g.posX, g.posY),
                            station: icao,
                            location: { x: g.posX, y: g.posY },
                            soundSeq: ['emergency.mp3']
                        });
                    }
                } else {
                    runwayStationarySince.delete(stuckKey);
                }
            }
        }
    }
    previousCycleIncursionKeys = currentCycleIncursionKeys;
    for (const k of Array.from(pendingIncursions.keys())) {
        if (!currentCycleIncursionKeys.has(k)) pendingIncursions.delete(k);
    }
    // Forget old motion memory; a flight that left the feed must not leave a
    // permanent "this aircraft has rolled here" flag behind.
    for (const [k, seenAt] of runwayMotionSeen) {
        if (now - seenAt > RUNWAY_MOTION_MEMORY_MS) runwayMotionSeen.delete(k);
    }
    for (const [k, since] of runwayStationarySince) {
        if (now - since > RUNWAY_MOTION_MEMORY_MS) runwayStationarySince.delete(k);
    }

    // Go-around markers are one-shot events, not a condition that stays
    // true - keep each one alive (exempt from the normal currentActiveKeys
    // expiry below) until it's had its GOAROUND_TTL_MS on screen.
    for (const [key, inc] of activeIncidents.entries()) {
        if (inc.type === 'ATASOFT_GO_AROUND' && now - inc.detectedAt < GOAROUND_TTL_MS) {
            currentActiveKeys.add(key);
        }
    }

    // Clean up expired incidents from active list (if conflict resolved or flight ended)
    for (const [key, inc] of activeIncidents.entries()) {
        if (!currentActiveKeys.has(key)) {
            inc.resolvedAt = now;
            activeIncidents.delete(key);
        }
    }

    // Check if user selected aircraft has an active traffic alert
    selectedTrafficConflict = activeTrafficForSelected;
    if (selectedTrafficConflict) {
        playAudioAlertSequence(['traffic-pilots.mp3'], `sel-traffic-${selectedTrafficConflict.targetId}`, 30000);
    }

    updateIncidentMarkers(mapSvg, currentZoom);
    updateEmergencyUI();
    renderSelectedTrafficBanner();
}

/** The callsign a controller reads: the FILED one from the plan when there is
 *  one, the feed's in-game name only as a fallback. */
function callsignOf(id, ac) {
    const fp = ac && ac.flightPlan;
    const filed = fp && typeof fp.callsign === 'string' ? fp.callsign.trim() : '';
    return filed || String(id);
}

// The resolution rule itself lives in src/trafficAdvice.js (pure, tested) and
// is applied by src/trafficEngine.js, so the browser and the Windows scope can
// give the same instruction for the same geometry.

// ATASOFT: the traffic nudge. Two short beeps, throttled per conflicting pair so
// a conflict that lasts a minute taps the controller every few seconds instead
// of turning into a siren - and it is independent of the voice clips. Ten
// seconds by default (five when the pair is acute, see isAcute): the pair keeps
// converging for as long as the conflict lasts, and the card that names it
// stays on screen for that whole time (see getActiveTrafficConflicts), so the
// tone is a reminder to look at a card that is already there - not the only
// trace of it.
const TRAFFIC_NUDGE_REPEAT_MS = 10000;
// A very close pair (see isAcute) is reminded twice as often: at 0.2 NM the
// situation can change inside the normal ten-second reminder gap.
const TRAFFIC_NUDGE_URGENT_REPEAT_MS = 5000;
const TRAFFIC_NUDGE_URGENT_GAP_MS = 3000;
// ATASOFT: the throttle has to be per PAIR, and there is a floor across pairs
// too. It used to remember only the LAST key, so with two close pairs
// alternating (A, B, A, B ...) the "same key within ten seconds" test never
// matched twice in a row: the scope beeped on almost every poll - the reported
// "it goes dit dit over and over, back to back, and nothing on screen says what
// it is". A conflict is also detected fresh each poll for as long as it lasts,
// so there is no shortage of calls to throttle.
//
// Each pair still reminds every ten seconds (five when it is acute), and two
// reminders never land closer than a few seconds apart: a busy scope taps
// instead of rattling.
const TRAFFIC_NUDGE_MIN_GAP_MS = 6000;
const trafficNudgeAt = new Map(); // pair key -> last nudge (epoch ms)
let lastTrafficNudgeAt = 0;
// A pair whose card the controller closed by hand must go quiet as well: the
// tone exists to point at that card. main.js sets this gate (setTrafficNudgeGate).
let trafficNudgeGate = null;

/**
 * main.js hook: "this pair has been dismissed, do not nudge it again".
 * @param {(key: string) => boolean} gate
 */
export function setTrafficNudgeGate(gate) {
    trafficNudgeGate = typeof gate === 'function' ? gate : null;
}

function nudgeTraffic(key, detail, repeatMs = TRAFFIC_NUDGE_REPEAT_MS, gapMs = TRAFFIC_NUDGE_MIN_GAP_MS) {
    const now = Date.now();
    if (trafficNudgeGate) {
        try {
            if (trafficNudgeGate(key)) return;
        } catch (_) {
            // A broken gate must not cost the nudge its normal behaviour.
        }
    }
    const lastForPair = trafficNudgeAt.get(key) || 0;
    if (now - lastForPair < repeatMs) return;
    if (now - lastTrafficNudgeAt < gapMs) return;
    trafficNudgeAt.set(key, now);
    lastTrafficNudgeAt = now;
    // Forget pairs the feed has not shown for a while, so the map cannot grow
    // with every conflict of a long session.
    if (trafficNudgeAt.size > 64) {
        for (const [pairKey, at] of trafficNudgeAt) {
            if (now - at > 300000) trafficNudgeAt.delete(pairKey);
        }
    }
    playScopeChime('traffic', detail || '');
}

function formatAcSnapshot(id, ac, posX, posY) {
    return {
        id,
        callsign: callsignOf(id, ac),
        altitude: ac.altitude,
        speed: ac.speed,
        heading: ac.heading,
        x: posX,
        y: posY,
        playerName: ac.playerName || '',
        aircraftType: ac.aircraftType || '',
        fpl: ac.flightPlan || null
    };
}

// Traffic conflict rings match the native scope's traffic markers
// (desktop/src/radar.cpp 9.1.4): one hollow ring at the pair's midpoint, amber
// for a Traffic Advisory (TA) and red for a confirmed Traffic Alert (RA), with
// a heavier ring and a second outer ring when the pair is acute. All sizes are
// screen pixels converted with the live units-per-pixel.
const TRAFFIC_RING_RADIUS_PX = 18;
const TRAFFIC_RING_ACUTE_RADIUS_PX = 24;
const TRAFFIC_RING_STROKE_TA_PX = 1.3;
const TRAFFIC_RING_STROKE_RA_PX = 2.0;
const TRAFFIC_RING_STROKE_ACUTE_PX = 2.6;
const TRAFFIC_RING_OUTER_STROKE_PX = 1.2;
const TRAFFIC_RING_BADGE_FONT_PX = 8.4;
const TRAFFIC_RING_TA_COLOR = '#ffb454';
const TRAFFIC_RING_RA_COLOR = '#ff3b30';

function trafficAlertTier(inc) {
    if (!inc) return '';
    if (inc.type === 'ATASOFT_TRAFFIC_CONFLICT') return 'RA';
    if (inc.type === 'ATASOFT_TRAFFIC_ADVISORY' || inc.type === 'ATASOFT_TRAFFIC_PROXIMITY') return 'TA';
    if (String(inc.type || '').includes('TRAFFIC')) return inc.severity === 'CRITICAL' ? 'RA' : 'TA';
    return '';
}

// Short badge text drawn next to each incident's map marker.
function getIncidentBadgeLabel(inc) {
    const trafficTier = trafficAlertTier(inc);
    if (trafficTier) return trafficTier;
    if (inc.severity === 'ADVISORY') return 'TA';
    if (inc.type.includes('TRAFFIC')) return '⚠️ TRAFFIC';
    if (inc.type === 'ATASOFT_RUNWAY_INCURSION' || inc.type === 'ATASOFT_RUNWAY_OBSTRUCTION') return '🚧 RWY';
    if (inc.type === 'ATASOFT_LOW_ALTITUDE') return '⚠️ LOW ALT';
    if (inc.type === 'ATASOFT_GO_AROUND') return '↗ G/A';
    return '🚨 EMERGENCY';
}

function registerIncident(data) {
    let inc = activeIncidents.get(data.key);
    const now = Date.now();
    if (!inc) {
        inc = {
            id: data.key,
            ...data,
            detectedAt: now,
            detectedTimeStr: new Date(now).toLocaleTimeString(),
            snapshot: {
                timestamp: now,
                aircraft1: { ...data.aircraft1 },
                aircraft2: data.aircraft2 ? { ...data.aircraft2 } : null,
                separationNM: data.separationNM || null,
                separationAlt: data.separationAlt || null
            }
        };
        // ATASOFT: attach the alert to a station once, at creation, so the
        // alert list and map markers can be scoped without re-deriving it.
        inc.station = data.station || stationForPoint(data.location && data.location.x, data.location && data.location.y);
        inc.lastSeenAt = now;
        activeIncidents.set(data.key, inc);
        incidentHistory.unshift(inc);
        if (incidentHistory.length > 50) incidentHistory.pop();

        // Trigger Audio Sequence for this alert - only when the alert is in
        // the controller's selected scope. A runway alert at another airport
        // must not play a sound in this controller's headset.
        if (data.soundSeq && data.soundSeq.length > 0 && incidentInScope(inc)) {
            playAudioAlertSequence(data.soundSeq, data.key, 40000);
        }
    } else {
        // Update live stats
        inc.lastSeenAt = now;
        inc.aircraft1 = data.aircraft1;
        if (data.aircraft2) inc.aircraft2 = data.aircraft2;
        if (data.location) inc.location = data.location;
        if (data.station) inc.station = data.station;
        if (data.separationNM) inc.separationNM = data.separationNM;
        if (data.separationAlt !== undefined) inc.separationAlt = data.separationAlt;
        if (data.acute !== undefined) inc.acute = data.acute === true;
        // The wording follows the pair: the distance and the clock position in
        // the card are the CURRENT ones, not the ones at first detection. The
        // card itself is sticky (see getActiveTrafficConflicts), so without this
        // it would sit there describing a 1.2 NM conflict that is now 0.3 NM.
        if (data.description) inc.description = data.description;

        // ATASOFT: a pair can be registered at a HIGHER tier later - the
        // advisory that becomes a confirmed conflict keeps its key, and the
        // type/severity used to be fixed at creation. So the record stayed an
        // ADVISORY for the whole conflict: the sticky card (which reads the
        // CONFLICT type) never appeared, and the conflict's own voice clips
        // never played either - both only happen on creation. That is exactly
        // the reported "traffic notification does not work". Adopt the stronger
        // record, and play what the new tier would have played on creation.
        const severityRank = { ADVISORY: 1, WARNING: 2, CRITICAL: 3 };
        const wasRank = severityRank[inc.severity] || 0;
        const nowRank = severityRank[data.severity] || 0;
        if (data.type && data.type !== inc.type && nowRank > wasRank) {
            inc.type = data.type;
            inc.severity = data.severity;
            if (data.title) inc.title = data.title;
            inc.escalatedAt = now;
            if (Array.isArray(data.soundSeq) && data.soundSeq.length > 0 && incidentInScope(inc)) {
                playAudioAlertSequence(data.soundSeq, `${data.key}-escalated`, 40000);
            }
        } else if (data.type && data.type !== inc.type
            && String(inc.type || '').includes('TRAFFIC')
            && String(data.type || '').includes('TRAFFIC')) {
            // 9.1.4: the pair is still active but the engine's current tier
            // dropped (RA -> TA, or TA -> passing). Follow the current tier
            // like the native marker's critical flag, without replaying the
            // escalation voice clips.
            inc.type = data.type;
            if (data.severity) inc.severity = data.severity;
            if (data.title) inc.title = data.title;
        }
    }
    return inc;
}

/**
 * The traffic conflicts that are active RIGHT NOW, as cards for the scope's
 * notification stack: { key, title, detail }.
 *
 * A conflict is a condition, not an event - the pair stays in conflict until it
 * separates - so the card is reconciled from this list on every poll instead of
 * being fired once with a lifetime. main.js keeps one sticky card per key, so a
 * conflict that lasts two minutes keeps one card for two minutes, and the card
 * disappears on the poll where the pair is no longer converging.
 *
 * BOTH tiers are included: the confirmed conflict (the critical proximity /
 * collision-course one, which also plays the voice) and the advisory (close
 * traffic still converging). The advisory used to be visual-only, and the
 * reported complaint was that the scope said nothing at all while two aircraft
 * passed within a mile - so both now own a sticky card. The title says which
 * tier it is; the advisory is the quieter wording, not a second alarm.
 *
 * The engine already raises only pairs that pass the station filter (see
 * trafficPointInArea), and the list is re-checked with incidentInScope() too,
 * so an old record surviving a station change cannot show another station's
 * traffic card.
 */
const TRAFFIC_CARD_TITLES = {
    ATASOFT_TRAFFIC_CONFLICT: 'TRAFFIC ALERT - CONVERGING',
    ATASOFT_TRAFFIC_ADVISORY: 'TRAFFIC - CLOSE',
    // A passing or parallel pair is deliberately NOT here: nothing is wrong,
    // so it gets the ring and a row in the alert list, and no card, no tone
    // and no voice. A sticky "no action needed" card was pure noise.
};

// ATASOFT: a conflict is only a conflict while it is still being DETECTED. A
// pair that was just checked in is refreshed on every cycle; one that has not
// been seen for a few cycles is over, whatever a stuck record says - and a card
// describing traffic that is no longer there is worse than no card, because the
// controller keeps looking for it. (Two missed polls of headroom, so a slow
// poll or a tab that was hidden for a moment does not blink the card away.)
const TRAFFIC_CARD_STALE_MS = 3000;

export function getActiveTrafficConflicts() {
    const out = [];
    const now = Date.now();
    for (const [key, inc] of activeIncidents) {
        if (!inc) continue;
        const title = TRAFFIC_CARD_TITLES[inc.type];
        if (!title) continue;
        if (!incidentInScope(inc)) continue;
        if (!inc.lastSeenAt || now - inc.lastSeenAt > TRAFFIC_CARD_STALE_MS) continue;
        out.push({
            key,
            title,
            detail: inc.description || '',
            names: [inc.aircraft1 && inc.aircraft1.callsign, inc.aircraft2 && inc.aircraft2.callsign].filter(Boolean),
        });
    }
    return out;
}

/**
 * Render hollow rings on the radar map for active incidents, scaled to screen
 * pixels. Traffic conflicts use the TA (amber) / RA (red) circles from the
 * native scope; other incidents keep the original dashed ring and badge.
 */
export function updateIncidentMarkers(mapSvg, zoom = 1) {
    try { window.updateIncidentMarkers = updateIncidentMarkers; } catch (_) {}
    const svg = mapSvg || document.getElementById('map-svg');
    if (!svg) return;

    const z = Math.max(0.0001, zoom);
    // ATASOFT: marker geometry is in map units, so it has to be converted with
    // the scope's live world-units-per-pixel - not multiplied by the zoom
    // FACTOR. `zoom` doubles per step while the viewBox halves, which made a
    // ring grow with the square of the zoom (the reported oversized alert
    // rings). Fall back to the old factor only if no viewBox is measurable.
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const unitsPerPx = (vb && vb.width > 0 && svg.clientWidth > 0)
        ? vb.width / svg.clientWidth
        : (1 / z);

    let layer = document.getElementById('emergency-incident-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'emergency-incident-layer');
        svg.appendChild(layer);
    }

    const visible = visibleActiveIncidents();
    const currentIncidentIds = new Set(visible.map(inc => inc.id));
    layer.querySelectorAll('.incident-group').forEach(el => {
        const key = el.getAttribute('data-incident-key');
        if (!currentIncidentIds.has(key)) {
            el.remove();
        }
    });

    for (const inc of visible) {
        const key = inc.id;
        let grp = layer.querySelector(`[data-incident-key="${key}"]`);
        if (!grp) {
            grp = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            grp.setAttribute('class', 'incident-group');
            grp.setAttribute('data-incident-key', key);
            grp.style.cursor = 'pointer';

            // Hollow ring (color/size set below, per tier/severity)
            const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            circle.setAttribute('class', 'incident-red-ring');
            circle.setAttribute('fill', 'none');
            grp.appendChild(circle);

            // Second outer ring for an acute traffic pair (hidden until acute)
            const outer = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            outer.setAttribute('class', 'incident-traffic-ring-outer incident-red-ring incident-traffic-ring');
            outer.setAttribute('fill', 'none');
            outer.setAttribute('display', 'none');
            grp.appendChild(outer);

            // Inner danger dot (traffic rings keep only the hollow circle)
            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('class', 'incident-red-dot');
            grp.appendChild(dot);

            // Small badge text
            const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.setAttribute('class', 'incident-badge-text');
            text.setAttribute('text-anchor', 'middle');
            text.setAttribute('font-weight', 'bold');
            grp.appendChild(text);

            // Click to inspect snapshot
            grp.addEventListener('click', (e) => {
                e.stopPropagation();
                openIncidentSnapshotModal(inc);
            });

            layer.appendChild(grp);
        }

        // Traffic conflicts use the native scope's TA/RA rings; every other
        // incident keeps the original dashed ring and badge.
        const trafficTier = trafficAlertTier(inc);
        const isTraffic = trafficTier !== '';
        const severityColor = inc.severity === 'CRITICAL' ? '#ff3b30' : '#ffb454';
        const ringTone = isTraffic
            ? (trafficTier === 'RA' ? TRAFFIC_RING_RA_COLOR : TRAFFIC_RING_TA_COLOR)
            : severityColor;
        const badgeLabel = isTraffic ? trafficTier : getIncidentBadgeLabel(inc);
        const acute = inc.acute === true;

        // Dynamically scale with zoom
        const circle = grp.querySelector('.incident-red-ring');
        if (circle) {
            circle.setAttribute('class', isTraffic
                ? 'incident-red-ring incident-traffic-ring'
                : 'incident-red-ring');
            circle.setAttribute('stroke', ringTone);
            circle.setAttribute('r', (isTraffic ? TRAFFIC_RING_RADIUS_PX : 11) * unitsPerPx);
            if (isTraffic) {
                const strokePx = acute ? TRAFFIC_RING_STROKE_ACUTE_PX
                    : (trafficTier === 'RA' ? TRAFFIC_RING_STROKE_RA_PX : TRAFFIC_RING_STROKE_TA_PX);
                circle.setAttribute('stroke-width', strokePx * unitsPerPx);
                circle.removeAttribute('stroke-dasharray');
            } else {
                circle.setAttribute('stroke-width', 1.4 * unitsPerPx);
                circle.setAttribute('stroke-dasharray', `${3 * unitsPerPx},${2 * unitsPerPx}`);
            }
        }

        const outer = grp.querySelector('.incident-traffic-ring-outer');
        if (outer) {
            if (isTraffic && acute) {
                outer.setAttribute('display', 'inline');
                outer.setAttribute('stroke', ringTone);
                outer.setAttribute('r', TRAFFIC_RING_ACUTE_RADIUS_PX * unitsPerPx);
                outer.setAttribute('stroke-width', TRAFFIC_RING_OUTER_STROKE_PX * unitsPerPx);
            } else {
                outer.setAttribute('display', 'none');
            }
        }

        const dot = grp.querySelector('.incident-red-dot');
        if (dot) {
            dot.setAttribute('fill', ringTone);
            dot.setAttribute('r', isTraffic ? 0 : 2 * unitsPerPx);
        }

        const text = grp.querySelector('.incident-badge-text');
        if (text) {
            text.setAttribute('fill', ringTone);
            text.textContent = badgeLabel;
            if (isTraffic) {
                text.setAttribute('y', -25 * unitsPerPx);
                text.setAttribute('font-size', TRAFFIC_RING_BADGE_FONT_PX * unitsPerPx);
                text.setAttribute('dominant-baseline', 'middle');
            } else {
                text.setAttribute('y', -13 * unitsPerPx);
                text.setAttribute('font-size', 7 * unitsPerPx);
                text.removeAttribute('dominant-baseline');
            }
        }

        // Update position in real-time
        grp.setAttribute('transform', `translate(${inc.location.x}, ${inc.location.y})`);
    }
}

// ATASOFT v6.1.6: a 7700 published by ANOTHER controller now reaches this
// station's alert centre, not only the red tag and the chat toast. These cards
// are read straight from the shared state poll; they cannot be dismissed here
// because the publishing controller owns the mark.
function networkEmergencyCards() {
    if (typeof window === 'undefined') return [];
    const list = Array.isArray(window.__atasoftServerEmergencyList)
        ? window.__atasoftServerEmergencyList : [];
    return list.filter(mark => mark && mark.callsign).map(mark => ({
        id: `network-7700-${String(mark.callsign).toUpperCase()}`,
        title: 'SQUAWK 7700',
        description: `${String(mark.callsign)} declared an emergency (7700). Published by ${mark.by || 'another controller'}.`,
        detectedTimeStr: mark.created_at ? new Date(mark.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        severity: 'CRITICAL',
        network: true,
        callsign: String(mark.callsign),
        by: mark.by || 'Controller',
    }));
}

function escapeEmergencyHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

// B6: squawk 7700/7600/7500 turns the whole scope red and puts the checklist
// and the station frequencies in front of the controller. The red overlay can
// be dismissed with ESC or the CLOSE (×) button; the emergency stays visible as
// a small top banner and the radar is usable again. It clears only when the
// squawk clears. A new emergency reopens the overlay.
function emergencyModeOverlayVisible() {
    return !!(emergencyModeState && emergencyModeState.active && emergencyModeElements && !emergencyModeDismissed);
}

function applyEmergencyModeVisibility() {
    if (!emergencyModeElements) return;
    const { overlay, banner } = emergencyModeElements;
    overlay.hidden = emergencyModeDismissed;
    overlay.classList.toggle('is-dismissed', emergencyModeDismissed);
    overlay.setAttribute('aria-hidden', emergencyModeDismissed ? 'true' : 'false');
    banner.hidden = !emergencyModeDismissed;
    document.body.classList.toggle('emergency-mode-active', !emergencyModeDismissed);
}

function dismissEmergencyMode() {
    if (!emergencyModeState || !emergencyModeState.active || !emergencyModeElements) return;
    emergencyModeDismissed = true;
    emergencyModeDismissedKeys = new Set(emergencyModeKeys(emergencyModeState));
    applyEmergencyModeVisibility();
}

function showEmergencyMode() {
    if (!emergencyModeState || !emergencyModeState.active || !emergencyModeElements) return;
    emergencyModeDismissed = false;
    emergencyModeDismissedKeys.clear();
    applyEmergencyModeVisibility();
}

function handleEmergencyModeClick(event) {
    const target = event && event.target && event.target.closest
        ? event.target.closest('[data-emergency-action]') : null;
    if (!target) return;
    const action = target.getAttribute('data-emergency-action');
    if (action !== 'close' && action !== 'show') return;
    event.preventDefault();
    event.stopPropagation();
    if (action === 'close') dismissEmergencyMode();
    else showEmergencyMode();
}

function handleEmergencyModeKeydown(event) {
    if (!event || event.key !== 'Escape') return;
    if (!emergencyModeOverlayVisible()) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    dismissEmergencyMode();
}

if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', handleEmergencyModeKeydown, true);
}

export function updateEmergencyMode(aircraftData) {
    if (typeof collectEmergencyMode !== 'function' || typeof emergencyFrequencyList !== 'function') return;
    if (typeof document === 'undefined' || !document.body) return;
    const state = collectEmergencyMode(aircraftData);
    const signature = JSON.stringify(state) + '|' + String(activeStationIcao || '');
    if (signature === emergencyModeSignature) return;
    emergencyModeSignature = signature;
    emergencyModeState = state;
    const existingOverlay = document.getElementById('emergency-mode-overlay');
    const existingBanner = document.getElementById('emergency-mode-banner');
    if (!state.active) {
        if (existingOverlay) existingOverlay.remove();
        if (existingBanner) existingBanner.remove();
        document.body.classList.remove('emergency-mode-active');
        emergencyModeDismissed = false;
        emergencyModeDismissedKeys.clear();
        emergencyModeElements = null;
        return;
    }
    emergencyModeDismissedKeys = pruneEmergencyModeDismissedKeys(emergencyModeDismissedKeys, state);
    if (emergencyModeDismissed && hasNewEmergencyModeKey(state, emergencyModeDismissedKeys)) {
        emergencyModeDismissed = false;
        emergencyModeDismissedKeys.clear();
    }
    let overlay = existingOverlay;
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'emergency-mode-overlay';
        overlay.className = 'emergency-mode-overlay';
        overlay.setAttribute('role', 'alert');
        overlay.addEventListener('click', handleEmergencyModeClick);
        document.body.appendChild(overlay);
    }
    let banner = existingBanner;
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'emergency-mode-banner';
        banner.className = 'emergency-mode-banner';
        banner.setAttribute('role', 'status');
        banner.addEventListener('click', handleEmergencyModeClick);
        document.body.appendChild(banner);
    }
    emergencyModeElements = { overlay, banner };
    const stationInfo = activeStationIcao ? airportInfoData[activeStationIcao] : null;
    const frequencies = activeStationIcao ? emergencyFrequencyList(stationInfo) : [];
    const freqHtml = frequencies.length
        ? frequencies.map(row => `<span class="emergency-mode-freq"><b>${escapeEmergencyHtml(row.role)}</b> ${escapeEmergencyHtml(row.mhz)}${row.via ? ` <em>via ${escapeEmergencyHtml(row.via)}</em>` : ''}</span>`).join('')
        : '<span class="emergency-mode-freq">No station selected</span>';
    const targetHtml = state.aircraft.map(item => `
        <div class="emergency-mode-target">
            <div class="emergency-mode-target-head">
                <span class="emergency-mode-callsign">${escapeEmergencyHtml(item.callsign)}</span>
                <span class="emergency-mode-code">SQUAWK ${escapeEmergencyHtml(item.code)}</span>
                <span class="emergency-mode-label">${escapeEmergencyHtml(item.label)}</span>
            </div>
            <ol class="emergency-mode-steps">${item.steps.map(step => `<li>${escapeEmergencyHtml(step)}</li>`).join('')}</ol>
        </div>`).join('');
    overlay.innerHTML = `
        <div class="emergency-mode-panel">
            <div class="emergency-mode-head">
                <div class="emergency-mode-kicker">EMERGENCY MODE</div>
                <div class="emergency-mode-actions">
                    <button type="button" class="emergency-mode-esc" data-emergency-action="close" title="Close the red screen (Esc)">ESC</button>
                    <button type="button" class="emergency-mode-close" data-emergency-action="close" title="Close the red screen">CLOSE ×</button>
                </div>
            </div>
            <div class="emergency-mode-frequencies"><span class="emergency-mode-freq-title">${escapeEmergencyHtml(activeStationIcao || 'STATION')} FREQUENCIES</span>${freqHtml}</div>
            ${targetHtml}
            <div class="emergency-mode-hint">ESC or CLOSE (×) closes the red screen; the radar stays usable. The emergency information stays in the top banner.</div>
        </div>`;
    const bannerItems = state.aircraft.map(item => `${item.callsign} SQUAWK ${item.code}`).join(' · ');
    banner.innerHTML = `
        <span class="emergency-mode-banner-kicker">EMERGENCY MODE</span>
        <span class="emergency-mode-banner-text">${escapeEmergencyHtml(bannerItems)}</span>
        <button type="button" class="emergency-mode-reopen" data-emergency-action="show" title="Open the emergency panel">DETAILS</button>`;
    applyEmergencyModeVisibility();
}

/**
 * Top bar badge and Emergency & Traffic Center UI
 */
function updateEmergencyUI() {
    const btn = document.getElementById('emergency-button');
    const badgeText = document.getElementById('emergency-badge-text');
    if (!btn || !badgeText) return;

    // ATASOFT: the badge counts what this station can see, not every incident
    // in the network. A network 7700 is different: it is always shown, even
    // with alert scope off, because every controller has to know about it.
    const actives = visibleActiveIncidents();
    const network = networkEmergencyCards();
    const count = actives.length + network.length;
    const hasVisibleHistory = incidentHistory.some(incidentInScope);
    if (alertScope === 'off' && network.length === 0) {
        btn.style.display = 'none';
    } else if (count > 0) {
        btn.style.display = 'inline-flex';
        btn.classList.add('emergency-active-pulse');
        badgeText.textContent = `ALERTS (${count})`;
    } else {
        btn.classList.remove('emergency-active-pulse');
        badgeText.textContent = `ALERTS (0)`;
        btn.style.display = hasVisibleHistory ? 'inline-flex' : 'none';
    }

    renderEmergencyCenterList();
}

/**
 * Render list inside Emergency Center Drawer
 */
function renderEmergencyCenterList() {
    const listEl = document.getElementById('emergency-list-container');
    if (!listEl) return;

    const actives = visibleActiveIncidents();
    const network = networkEmergencyCards();
    const visibleHistory = incidentHistory.filter(incidentInScope);
    if (actives.length === 0 && network.length === 0 && visibleHistory.length === 0) {
        const scopeNote = alertScope === 'off'
            ? 'Alerts are switched off in Settings.'
            : (alertScope === 'station'
                ? 'No active alerts at the selected station. Change Alert Scope in Settings to watch all stations.'
                : 'No active emergencies or traffic conflicts detected.');
        listEl.innerHTML = `<div style="padding: 20px; text-align: center; color: var(--text-dim); font-size: 0.9em;">
            ✅ ${scopeNote}
        </div>`;
        return;
    }

    let html = '';

    if (actives.length > 0 || network.length > 0) {
        html += `<div style="font-size:0.8em; font-weight:700; color:var(--danger); margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">Active Alerts (${actives.length + network.length})</div>`;
        network.forEach(mark => {
            html += `
            <div class="incident-card active">
                <div class="incident-card-top">
                    <span class="incident-type-tag critical">NETWORK ${escapeEmergencyHtml(mark.title)}</span>
                    <span class="incident-time">${escapeEmergencyHtml(mark.detectedTimeStr)}</span>
                </div>
                <div class="incident-desc">${escapeEmergencyHtml(mark.description)}</div>
                <div class="incident-actions">
                    <span class="incident-btn" style="cursor:default;">Published by ${escapeEmergencyHtml(mark.by)}</span>
                </div>
            </div>`;
        });
        actives.forEach(inc => {
            html += `
            <div class="incident-card active">
                <div class="incident-card-top">
                    <span class="incident-type-tag ${inc.severity.toLowerCase()}">${inc.title}</span>
                    <span class="incident-time">${inc.detectedTimeStr}</span>
                </div>
                <div class="incident-desc">${inc.description}</div>
                <div class="incident-actions">
                    <button class="incident-btn view-snap" data-inc-id="${inc.id}">Review Snapshot</button>
                    <button class="incident-btn dismiss-inc" data-inc-id="${inc.id}">Dismiss</button>
                </div>
            </div>`;
        });
    }

    const past = visibleHistory.filter(i => !activeIncidents.has(i.id));
    if (past.length > 0) {
        html += `<div style="font-size:0.8em; font-weight:700; color:var(--text-dim); margin-top:14px; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">Incident Log / History (${past.length})</div>`;
        past.slice(0, 10).forEach(inc => {
            html += `
            <div class="incident-card past">
                <div class="incident-card-top">
                    <span class="incident-type-tag resolved">${inc.title} (Resolved)</span>
                    <span class="incident-time">${inc.detectedTimeStr}</span>
                </div>
                <div class="incident-desc">${inc.description}</div>
                <div class="incident-actions">
                    <button class="incident-btn view-snap" data-inc-id="${inc.id}">Review History Snapshot</button>
                </div>
            </div>`;
        });
    }

    listEl.innerHTML = html;

    // Attach button listeners
    listEl.querySelectorAll('.view-snap').forEach(btn => {
        btn.addEventListener('click', () => {
            const incId = btn.getAttribute('data-inc-id');
            const inc = activeIncidents.get(incId) || incidentHistory.find(i => i.id === incId);
            if (inc) openIncidentSnapshotModal(inc);
        });
    });

    listEl.querySelectorAll('.dismiss-inc').forEach(btn => {
        btn.addEventListener('click', () => {
            const incId = btn.getAttribute('data-inc-id');
            dismissIncident(incId);
        });
    });
}

/**
 * Dedicated Snapshot Modal: Opens full historical flight data / frozen snapshot
 */
export function openIncidentSnapshotModal(inc) {
    let modal = document.getElementById('incident-snapshot-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'incident-snapshot-modal';
        modal.className = 'overlay incident-snapshot-modal';
        document.body.appendChild(modal);
    }

    const s = inc.snapshot;
    const ac1 = s.aircraft1;
    const ac2 = s.aircraft2;

    const timeStr = new Date(s.timestamp).toLocaleTimeString();
    const dateStr = new Date(s.timestamp).toLocaleDateString();

    let acComparisonHtml = `
        <div class="snap-ac-box">
            <div class="snap-ac-title">${ac1.callsign || ac1.id}</div>
            <div class="snap-ac-pilot">Pilot: ${ac1.playerName || 'Unknown'}</div>
            <div class="snap-data-grid">
                <div>Altitude: <strong>${ac1.altitude} ft</strong></div>
                <div>Speed: <strong>${ac1.speed} kt</strong></div>
                <div>Heading: <strong>${ac1.heading}°</strong></div>
                <div>Type: <strong>${ac1.aircraftType || 'N/A'}</strong></div>
            </div>
            ${ac1.fpl ? `<div class="snap-fpl-route">Route: ${ac1.fpl.departing} → ${ac1.fpl.arriving} (${ac1.fpl.route || 'DIRECT'})</div>` : ''}
        </div>
    `;

    if (ac2) {
        acComparisonHtml += `
        <div class="snap-ac-vs">VS</div>
        <div class="snap-ac-box">
            <div class="snap-ac-title">${ac2.callsign || ac2.id}</div>
            <div class="snap-ac-pilot">Pilot: ${ac2.playerName || 'Unknown'}</div>
            <div class="snap-data-grid">
                <div>Altitude: <strong>${ac2.altitude} ft</strong></div>
                <div>Speed: <strong>${ac2.speed} kt</strong></div>
                <div>Heading: <strong>${ac2.heading}°</strong></div>
                <div>Type: <strong>${ac2.aircraftType || 'N/A'}</strong></div>
            </div>
            ${ac2.fpl ? `<div class="snap-fpl-route">Route: ${ac2.fpl.departing} → ${ac2.fpl.arriving} (${ac2.fpl.route || 'DIRECT'})</div>` : ''}
        </div>`;
    }

    modal.innerHTML = `
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="snapshot-header">
            <div class="snap-headline">📸 INCIDENT FDR SNAPSHOT</div>
            <div class="snap-sub">${inc.title} · ${dateStr} ${timeStr}</div>
        </div>
        <div class="snapshot-details-strip">
            ${s.separationNM ? `<span>Separation: <strong>${s.separationNM} NM</strong></span>` : ''}
            ${s.separationAlt !== null && s.separationAlt !== undefined ? `<span>Altitude Delta: <strong>${s.separationAlt} ft</strong></span>` : ''}
            <span>Status: <strong>${activeIncidents.has(inc.id) ? 'ACTIVE' : 'RESOLVED / PAST'}</strong></span>
        </div>
        <div class="snapshot-comparison-container">
            ${acComparisonHtml}
        </div>
        <div class="snap-notice">Snapshot captured automatically at detection time. Flight data recorder record is preserved for this session.</div>
    `;

    modal.querySelector('.close-svg').addEventListener('click', () => {
        modal.classList.remove('show');
    });

    modal.classList.add('show');
}

/**
 * Render prominent red TRAFFIC! TRAFFIC! banner in the right info panel (#info-overlay)
 */
function renderSelectedTrafficBanner() {
    const infoOverlay = document.getElementById('info-overlay');
    if (!infoOverlay) return;

    let banner = infoOverlay.querySelector('#traffic-warning-banner');
    if (selectedTrafficConflict) {
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'traffic-warning-banner';
            banner.className = 'traffic-warning-banner';
            const callsignCont = infoOverlay.querySelector('#callsign-container');
            if (callsignCont) {
                infoOverlay.insertBefore(banner, callsignCont);
            } else {
                infoOverlay.prepend(banner);
            }
        }
        const clockText = selectedTrafficConflict.clock ? `${selectedTrafficConflict.clock} o'clock · ` : '';
        banner.innerHTML = `⚠️ TRAFFIC! TRAFFIC!<br><span style="font-size:0.8em; font-weight:500;">${clockText}${selectedTrafficConflict.targetCallsign} ${selectedTrafficConflict.separationNM} NM · ${selectedTrafficConflict.separationAlt}ft</span>`;
        banner.style.display = 'block';
    } else {
        if (banner) banner.style.display = 'none';
    }
}

// ATASOFT: downloads every incident recorded this session (active +
// resolved - registerIncident logs to incidentHistory the moment each one is
// first detected) as a CSV, for a shift/session report. Client-side only, no
// server round trip, so it's instant.
function exportIncidentReport() {
    if (incidentHistory.length === 0) {
        alert('No incidents recorded yet this session.');
        return;
    }
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Time', 'Severity', 'Type', 'Title', 'Aircraft 1', 'Aircraft 2', 'Separation (NM)', 'Separation (ft)', 'Description', 'Status']];
    incidentHistory.forEach(inc => {
        rows.push([
            inc.detectedTimeStr,
            inc.severity,
            inc.type,
            inc.title,
            inc.aircraft1 ? inc.aircraft1.callsign : '',
            inc.aircraft2 ? inc.aircraft2.callsign : '',
            inc.separationNM || '',
            inc.separationAlt || '',
            inc.description,
            activeIncidents.has(inc.id) ? 'ACTIVE' : 'RESOLVED'
        ]);
    });
    const csv = rows.map(r => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `atc24radar-session-report-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Setup emergency panel overlay and UI elements
 */
export function initEmergencyModule() {
    // Add Emergency & Traffic button to top bar if not already present
    const topBar = document.getElementById('top-bar');
    if (topBar && !document.getElementById('emergency-button')) {
        const btn = document.createElement('button');
        btn.id = 'emergency-button';
        btn.className = 'menu-button emergency-top-btn';
        btn.title = 'View Emergency & Traffic Alerts';
        btn.innerHTML = `<span class="emergency-icon-pulse">🚨</span> <span id="emergency-badge-text">ALERTS (0)</span>`;
        btn.style.display = 'none';

        // Insert before callsign search box or atc button
        const searchBox = document.getElementById('callsign-search-box');
        if (searchBox) {
            topBar.insertBefore(btn, searchBox);
        } else {
            topBar.appendChild(btn);
        }

        btn.addEventListener('click', () => {
            const overlay = document.getElementById('emergency-overlay');
            if (overlay) overlay.classList.toggle('show');
        });
    }

    // Add Emergency Overlay modal if not present
    if (!document.getElementById('emergency-overlay')) {
        const overlay = document.createElement('div');
        overlay.id = 'emergency-overlay';
        overlay.className = 'overlay emergency-overlay';
        overlay.innerHTML = `
            <svg class="close-svg" viewBox="0 0 40 40">
                <circle cx="20" cy="20" r="18" fill="#fd5754" />
                <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
                <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            </svg>
            <div class="emergency-overlay-header">
                <span style="font-weight:700; font-size:1.1em; color:var(--danger);">🚨 Emergency & Traffic Monitor</span>
                <button id="export-incident-report" class="incident-btn" style="margin-left:auto;">⬇ Export Session Report</button>
            </div>
            <hr style="margin-block:8px; border:none; border-top:1px solid var(--border);" />
            <div id="emergency-list-container" class="emergency-list-container">
                <div style="padding: 16px; text-align: center; color: var(--text-dim); font-size: 0.85em;">Monitoring radar feed...</div>
            </div>
        `;
        overlay.querySelector('.close-svg').addEventListener('click', () => {
            overlay.classList.remove('show');
        });
        overlay.querySelector('#export-incident-report').addEventListener('click', exportIncidentReport);
        document.body.appendChild(overlay);
    }

    // Connect voice-alerts toggle in Settings overlay
    const voiceToggle = document.getElementById('voice-alerts-toggle');
    if (voiceToggle) {
        voiceToggle.checked = voiceAlertsEnabled;
        voiceToggle.addEventListener('change', () => {
            setVoiceAlerts(voiceToggle.checked);
        });
    }

    // ATASOFT: alert scope (selected station / all stations / off). This is the
    // switch that stops runway alerts from other airports filling the list.
    const scopeSelect = document.getElementById('alert-scope');
    if (scopeSelect) {
        scopeSelect.value = alertScope;
        scopeSelect.addEventListener('change', () => {
            setAlertScope(scopeSelect.value);
        });
    }
}
