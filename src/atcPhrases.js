// =====================================================================
// ATASOFT ATC24 Radar - ready-made ATC phrases
// ---------------------------------------------------------------------
// WHY THIS FILE EXISTS: the aircraft panel already knows the selected
// aircraft's callsign, type, live altitude, heading and speed, and (when the
// pilot filed one) its departure, destination, flight level, rules and route.
// Every controller still had to retype all of that into the radio box. This
// file turns those known values into ready-to-use phrases.
//
// WHAT THIS FILE IS NOT: a phraseology database, an operational decision
// maker, or a source of authority. Every template below is a sentence
// PATTERN; it is never presented as appropriate or safe for a situation the
// data cannot establish (see `phraseContextNotice`). Separation, runway
// occupancy, clearances and traffic are the controller's calls, not this
// module's.
//
// HOW A VALUE GETS IN: every variable is filled from exactly one real place -
// the live aircraft feed (data.php), the filed flight plan inside it (AWDEV
// /fpls), this build's own airport records (src/data/AirportInfo.js), the
// published ATIS list (atis-list.php) or the shared flight board
// (flightboard.php). Nothing is defaulted, guessed or filled from a similar
// aircraft: a variable with no value stays a visible `{PLACEHOLDER}` and is
// reported in `missing`, so the controller can see exactly what is not known
// before anything is copied.
//
// There is no sending of any kind here. A phrase is text a human copies; see
// src/sentenceHelper.js, where copying says so and says nothing else.
// =====================================================================

// The positions the online-controller feed reports (controllers.php ->
// AWDEV /controllers: { holder, airport, position }). GND/TWR/CTR are what
// this network actually publishes; the rest are mapped too so an unexpected
// value is classified honestly instead of being forced into one of the three.
const FEED_POSITION_ROLES = {
    GND: 'GROUND', SFC: 'GROUND', GROUND: 'GROUND',
    TWR: 'TOWER', TOWER: 'TOWER',
    CTR: 'CENTER', CENTER: 'CENTER', ENR: 'CENTER', ENROUTE: 'CENTER',
    APP: 'APPROACH', APPROACH: 'APPROACH',
    DEL: 'DELIVERY', CLR: 'DELIVERY', DELIVERY: 'DELIVERY',
};

const ROLE_LABELS = {
    GROUND: 'Ground',
    TOWER: 'Tower',
    CENTER: 'Center',
    APPROACH: 'Approach',
    DELIVERY: 'Delivery',
    // Not an ATC position at all: the pilot side of the radio. Used only by the
    // Flight Planner's own ready-made phrases (see PILOT_PHRASE_TEMPLATES
    // below), so the aircraft panel's helper never offers them to a controller.
    PILOT: 'Pilot',
};

// Every placeholder a template may use, with the one source it is allowed to
// come from. `editor` marks the ones only a human can supply (a heading the
// controller is about to assign, a taxi routing this build has no data for):
// they are deliberately left empty so the phrase reads as incomplete.
const PHRASE_VARIABLES = {
    CALLSIGN: { label: 'Callsign', source: 'live feed / filed plan' },
    RADAR_KEY: { label: 'Radar key', source: 'live feed' },
    ICAO_CALLSIGN: { label: 'ICAO callsign', source: 'live feed + airline map' },
    AIRCRAFT: { label: 'Aircraft type (code)', source: 'live feed' },
    AIRCRAFT_NAME: { label: 'Aircraft type', source: 'live feed' },
    DEP: { label: 'Departure identifier', source: 'filed plan' },
    ARR: { label: 'Destination identifier', source: 'filed plan' },
    DEP_NAME: { label: 'Departure name', source: 'filed plan + airport records' },
    ARR_NAME: { label: 'Destination name', source: 'filed plan + airport records' },
    FLIGHT_LEVEL: { label: 'Filed flight level', source: 'filed plan' },
    FLIGHT_RULES: { label: 'IFR / VFR', source: 'filed plan' },
    ROUTE: { label: 'Filed route', source: 'filed plan' },
    NEXT_FIX: { label: 'Next waypoint', source: 'filed plan, verified against the Fixes table' },
    ALTITUDE: { label: 'Live altitude', source: 'live feed' },
    ALTITUDE_FL: { label: 'Live level (FL)', source: 'derived from live altitude' },
    HEADING: { label: 'Live heading', source: 'live feed' },
    SPEED: { label: 'Live speed', source: 'live feed' },
    STATION: { label: 'Worked station identifier', source: 'online ATC feed' },
    STATION_LABEL: { label: 'Worked station name', source: 'online ATC feed + airport records' },
    RWY: { label: 'Runway', source: 'published ATIS or controller selection' },
    ATIS_LETTER: { label: 'ATIS information letter', source: 'published ATIS' },
    WIND: { label: 'Wind', source: 'published ATIS' },
    QNH: { label: 'QNH', source: 'published ATIS' },
    SQUAWK: { label: 'Squawk', source: 'shared flight board' },
    FREQ_GROUND: { label: 'Ground frequency', source: 'airport records' },
    FREQ_TOWER: { label: 'Tower frequency', source: 'airport records' },
    FREQ_APP: { label: 'Approach frequency', source: 'airport records' },
    FREQ_CENTER: { label: 'Center frequency', source: 'airport records' },
    FREQ_DELIVERY: { label: 'Delivery frequency', source: 'airport records' },
    // --- pilot-side phrases (the Flight Planner's own) ---
    INGAME_CALLSIGN: { label: 'In-game callsign', source: 'the plan being filed' },
    DEP_RWY: { label: 'Departure runway', source: 'the plan, or the departure ATIS' },
    ARR_RWY: { label: 'Arrival runway', source: 'the plan, or the arrival ATIS' },
    DIST_TO_NEXT: { label: 'Distance to next waypoint', source: 'live navigation' },
    REQUESTED_RWY: { label: 'Requested runway', source: 'pilot (type it)', editor: true },
    ASSIGNED_HEADING: { label: 'Assigned heading', source: 'controller (type it)', editor: true },
    ASSIGNED_LEVEL: { label: 'Assigned level', source: 'controller (type it)', editor: true },
    TAXI_ROUTE: { label: 'Taxi routing', source: 'controller (type it)', editor: true },
};

// ---------------------------------------------------------------------
// The templates. `roles` is the ATC position each one belongs to - that is
// the filter, so a Center controller is never handed a takeoff clearance.
// `editor` lists the placeholders only the controller can fill; a phrase
// whose editor values are blank is still offered (it is a real template),
// but it is shown as incomplete rather than as a finished clearance.
// ---------------------------------------------------------------------
const PHRASE_TEMPLATES = [
    // ---- CENTER / CTR ----
    {
        id: 'ctr-contact', roles: ['CENTER'], category: 'Coordination',
        template: '{CALLSIGN}, contact {STATION_LABEL} Center on {FREQ_CENTER}.',
    },
    {
        id: 'ctr-climb-filed', roles: ['CENTER'], category: 'Altitude',
        template: '{CALLSIGN}, climb and maintain {FLIGHT_LEVEL}.',
    },
    {
        id: 'ctr-descend-filed', roles: ['CENTER'], category: 'Altitude',
        template: '{CALLSIGN}, descend and maintain {FLIGHT_LEVEL}.',
    },
    {
        id: 'ctr-maintain-filed', roles: ['CENTER'], category: 'Altitude',
        template: '{CALLSIGN}, maintain {FLIGHT_LEVEL}.',
    },
    {
        id: 'ctr-climb-assigned', roles: ['CENTER'], category: 'Altitude', editor: ['ASSIGNED_LEVEL'],
        template: '{CALLSIGN}, climb and maintain {ASSIGNED_LEVEL}.',
    },
    {
        id: 'ctr-descend-assigned', roles: ['CENTER'], category: 'Altitude', editor: ['ASSIGNED_LEVEL'],
        template: '{CALLSIGN}, descend and maintain {ASSIGNED_LEVEL}.',
    },
    {
        id: 'ctr-heading', roles: ['CENTER', 'TOWER', 'APPROACH'], category: 'Heading', editor: ['ASSIGNED_HEADING'],
        template: '{CALLSIGN}, fly heading {ASSIGNED_HEADING}.',
    },
    {
        id: 'ctr-direct-next', roles: ['CENTER'], category: 'Route',
        template: '{CALLSIGN}, proceed direct {NEXT_FIX}.',
    },
    {
        id: 'ctr-resume-route', roles: ['CENTER'], category: 'Route',
        template: '{CALLSIGN}, resume own navigation, route {ROUTE}.',
    },
    {
        id: 'ctr-radar-contact', roles: ['CENTER'], category: 'Coordination',
        template: '{CALLSIGN}, radar contact, {ALTITUDE}.',
    },
    {
        id: 'ctr-handoff-twr-name', roles: ['CENTER'], category: 'Handoff',
        template: '{CALLSIGN}, contact {ARR_NAME} Tower on {FREQ_TOWER}.',
    },
    {
        id: 'ctr-handoff-app', roles: ['CENTER'], category: 'Handoff',
        template: '{CALLSIGN}, contact {ARR_NAME} Approach on {FREQ_APP}.',
    },

    // ---- TOWER / TWR ----
    {
        id: 'twr-line-up-wait', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, runway {RWY}, line up and wait.',
    },
    {
        id: 'twr-takeoff-clearance', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, runway {RWY}, wind {WIND}, cleared for takeoff.',
    },
    {
        id: 'twr-landing-clearance', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, runway {RWY}, wind {WIND}, cleared to land.',
    },
    {
        id: 'twr-continue-approach', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, continue approach runway {RWY}.',
    },
    {
        id: 'twr-go-around', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, go around, runway {RWY}.',
    },
    {
        id: 'twr-cross-runway', roles: ['TOWER'], category: 'Runway',
        template: '{CALLSIGN}, cross runway {RWY}.',
    },
    {
        id: 'twr-handoff-ground', roles: ['TOWER'], category: 'Handoff',
        template: '{CALLSIGN}, contact Ground on {FREQ_GROUND}.',
    },
    {
        id: 'twr-handoff-center', roles: ['TOWER'], category: 'Handoff',
        template: '{CALLSIGN}, contact Center on {FREQ_CENTER}.',
    },
    {
        id: 'twr-hold-short', roles: ['TOWER', 'GROUND'], category: 'Ground movement',
        template: '{CALLSIGN}, hold short of runway {RWY}.',
    },

    // ---- GROUND / GND ----
    {
        id: 'gnd-ifr-clearance', roles: ['GROUND', 'DELIVERY'], category: 'Clearance',
        template: '{CALLSIGN}, cleared to {ARR_NAME} as filed, climb {FLIGHT_LEVEL}, departure frequency {FREQ_APP}, squawk {SQUAWK}.',
    },
    {
        id: 'gnd-ifr-clearance-lite', roles: ['GROUND', 'DELIVERY'], category: 'Clearance',
        template: '{CALLSIGN}, cleared to {ARR_NAME} as filed, climb {FLIGHT_LEVEL}, squawk {SQUAWK}.',
    },
    {
        id: 'gnd-taxi-to-runway', roles: ['GROUND'], category: 'Ground movement', editor: ['TAXI_ROUTE'],
        template: '{CALLSIGN}, taxi to runway {RWY} via {TAXI_ROUTE}.',
    },
    {
        id: 'gnd-cross-runway', roles: ['GROUND'], category: 'Ground movement',
        template: '{CALLSIGN}, cross runway {RWY}.',
    },
    {
        id: 'gnd-push-start', roles: ['GROUND'], category: 'Ground movement',
        template: '{CALLSIGN}, push and start approved.',
    },
    {
        id: 'gnd-handoff-tower', roles: ['GROUND'], category: 'Handoff',
        template: '{CALLSIGN}, contact Tower on {FREQ_TOWER}.',
    },
    {
        id: 'gnd-standby', roles: ['GROUND', 'TOWER', 'DELIVERY'], category: 'Coordination',
        template: '{CALLSIGN}, standby.',
    },

    // ---- APPROACH (only when the feed reports APP) ----
    {
        id: 'app-cleared-ils', roles: ['APPROACH'], category: 'Runway',
        template: '{CALLSIGN}, cleared ILS approach runway {RWY}.',
    },
    {
        id: 'app-descend-assigned', roles: ['APPROACH'], category: 'Altitude', editor: ['ASSIGNED_LEVEL'],
        template: '{CALLSIGN}, descend and maintain {ASSIGNED_LEVEL}.',
    },
    {
        id: 'app-direct-next', roles: ['APPROACH'], category: 'Route',
        template: '{CALLSIGN}, proceed direct {NEXT_FIX}.',
    },
    {
        id: 'app-handoff-tower', roles: ['APPROACH'], category: 'Handoff',
        template: '{CALLSIGN}, contact {ARR_NAME} Tower on {FREQ_TOWER}.',
    },

    // ---- DELIVERY (only when the feed reports DEL) ----
    {
        id: 'del-clearance', roles: ['DELIVERY'], category: 'Clearance',
        template: '{CALLSIGN}, cleared to {ARR_NAME} as filed, climb {FLIGHT_LEVEL}, squawk {SQUAWK}, contact Ground on {FREQ_GROUND} when ready to taxi.',
    },

    // ---- PILOT (the Flight Planner's own side of the radio) ----
    // Every one of these is something the PILOT says, filled from the plan the
    // pilot just built and from live navigation - so filing a plan and calling
    // for clearance are the same page's job, with no retyping. They are never
    // offered to a controller (see templatesForRole: these carry roles:['PILOT']).
    {
        id: 'plt-request-ifr-clearance', roles: ['PILOT'], category: 'Clearance',
        template: '{CALLSIGN}, request IFR clearance to {ARR_NAME}, flight level {FLIGHT_LEVEL}.',
    },
    {
        id: 'plt-request-vfr-departure', roles: ['PILOT'], category: 'Clearance',
        template: '{CALLSIGN}, request VFR departure to {ARR_NAME}, requesting flight level {FLIGHT_LEVEL}.',
    },
    {
        id: 'plt-readback-clearance', roles: ['PILOT'], category: 'Readback',
        template: '{CALLSIGN}, cleared to {ARR_NAME} as filed, climb {FLIGHT_LEVEL}, squawk {SQUAWK}.',
    },
    {
        id: 'plt-request-taxi', roles: ['PILOT'], category: 'Departure',
        template: '{CALLSIGN}, request taxi to runway {DEP_RWY}.',
    },
    {
        id: 'plt-holding-short', roles: ['PILOT'], category: 'Departure',
        template: '{CALLSIGN}, holding short of runway {DEP_RWY}, ready for departure.',
    },
    {
        id: 'plt-ready-departure', roles: ['PILOT'], category: 'Departure',
        template: '{CALLSIGN}, ready for departure runway {DEP_RWY}.',
    },
    {
        id: 'plt-readback-takeoff', roles: ['PILOT'], category: 'Readback',
        template: '{CALLSIGN}, runway {DEP_RWY}, cleared for takeoff.',
    },
    {
        id: 'plt-position-report', roles: ['PILOT'], category: 'En route',
        template: '{CALLSIGN}, {ALTITUDE}, inbound {NEXT_FIX}, {DIST_TO_NEXT} to go.',
    },
    {
        id: 'plt-request-level', roles: ['PILOT'], category: 'En route', editor: ['ASSIGNED_LEVEL'],
        template: '{CALLSIGN}, request flight level {ASSIGNED_LEVEL}.',
    },
    {
        id: 'plt-request-descent', roles: ['PILOT'], category: 'En route',
        template: '{CALLSIGN}, request descent, we are {DIST_TO_NEXT} from {ARR_NAME}.',
    },
    {
        id: 'plt-request-vectors', roles: ['PILOT'], category: 'En route',
        template: '{CALLSIGN}, request radar vectors for the approach to runway {ARR_RWY}.',
    },
    {
        id: 'plt-request-approach', roles: ['PILOT'], category: 'Arrival',
        template: '{CALLSIGN}, request approach, information {ATIS_LETTER}, runway {ARR_RWY}.',
    },
    {
        id: 'plt-on-final', roles: ['PILOT'], category: 'Arrival',
        template: '{CALLSIGN}, on final runway {ARR_RWY}.',
    },
    {
        id: 'plt-readback-landing', roles: ['PILOT'], category: 'Readback',
        template: '{CALLSIGN}, runway {ARR_RWY}, cleared to land.',
    },
    {
        id: 'plt-request-runway', roles: ['PILOT'], category: 'Arrival', editor: ['REQUESTED_RWY'],
        template: '{CALLSIGN}, request runway {REQUESTED_RWY} for the approach instead of {ARR_RWY}.',
    },
    {
        id: 'plt-handoff-readback', roles: ['PILOT'], category: 'Coordination',
        template: '{CALLSIGN}, switching to {FREQ_TOWER}, good day.',
    },
];

const PILOT_CATEGORY_ORDER = [
    'Clearance', 'Departure', 'En route', 'Arrival', 'Readback', 'Coordination',
];

// The pilot-side slice of the one table above. It is a filter, not a second
// copy: a template is offered to the pilot exactly when it is tagged PILOT, so
// the two sides cannot drift apart and no controller is ever handed a pilot's
// request (and vice versa - the aircraft panel filters by its own roles).
const PILOT_PHRASE_TEMPLATES = PHRASE_TEMPLATES.filter(t => t.roles.includes('PILOT'));

const PHRASE_CATEGORY_ORDER = [
    'Clearance', 'Runway', 'Ground movement', 'Altitude', 'Heading',
    'Route', 'Handoff', 'Coordination',
];

/** The ATC role a feed position belongs to, or '' when it is not one this
 *  build can name - an unmapped value is never forced into a role. */
function roleForFeedPosition(position) {
    const key = String(position == null ? '' : position).trim().toUpperCase();
    return FEED_POSITION_ROLES[key] || '';
}

function roleLabel(role) {
    return ROLE_LABELS[role] || String(role || '');
}

/**
 * The roles this user holds right now, from the online-controller feed.
 * `positions` are entries already matched to this user ({ holder, airport,
 * position } - see main.js myAtcPositions()). Unmapped positions are kept
 * with role '' so the UI can say what the feed reports instead of dropping it.
 */
function rolesFromPositions(positions) {
    const out = [];
    const seen = new Set();
    for (const p of Array.isArray(positions) ? positions : []) {
        if (!p || !p.holder) continue;
        const role = roleForFeedPosition(p.position);
        const airport = String(p.airport || '').toUpperCase();
        const key = `${role}|${airport}|${String(p.position || '').toUpperCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ role, airport, position: String(p.position || '').toUpperCase() });
    }
    return out;
}

/** Placeholders used by a template, in the order they appear. */
function placeholdersOf(template) {
    const out = [];
    const re = /\{([A-Z0-9_]+)\}/g;
    let m;
    while ((m = re.exec(String(template || '')))) {
        if (!out.includes(m[1])) out.push(m[1]);
    }
    return out;
}

/** Templates for one role, in a stable category order. */
function templatesForRole(role) {
    const wanted = String(role || '').toUpperCase();
    return PHRASE_TEMPLATES
        .filter(t => t.roles.includes(wanted))
        .map(t => Object.assign({}, t, { placeholders: placeholdersOf(t.template) }))
        .sort((a, b) => {
            const ai = PHRASE_CATEGORY_ORDER.indexOf(a.category);
            const bi = PHRASE_CATEGORY_ORDER.indexOf(b.category);
            if (ai !== bi) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
            return a.id < b.id ? -1 : 1;
        });
}

/**
 * Fills a template from a variables object.
 *
 * A value counts only when it is a non-empty string. Anything else leaves the
 * placeholder in the text and reports it, so `text` is never a sentence that
 * quietly invented the missing half. `ok` means "every placeholder the
 * controller cannot supply is filled" - i.e. only the `editor` ones may be
 * blank and the phrase still be usable as a starting point.
 */
function renderPhrase(template, vars) {
    const t = typeof template === 'string' ? { template } : (template || {});
    const text0 = String(t.template || '');
    const values = vars && typeof vars === 'object' ? vars : {};
    const missing = [];
    const editorMissing = [];
    const editor = new Set(t.editor || []);

    const text = text0.replace(/\{([A-Z0-9_]+)\}/g, (whole, name) => {
        const raw = values[name];
        const value = (raw === null || raw === undefined) ? '' : String(raw).trim();
        if (value) return value;
        if (!missing.includes(name)) missing.push(name);
        if (editor.has(name) && !editorMissing.includes(name)) editorMissing.push(name);
        return whole;
    });

    const blocking = missing.filter(name => !editor.has(name));
    return {
        id: t.id || '',
        role: (t.roles && t.roles[0]) || '',
        roles: (t.roles || []).slice(),
        category: t.category || '',
        text,
        missing,
        editorMissing,
        ok: blocking.length === 0,
    };
}

/** The runway value that may be used for `icao`, or '' - only a runway the
 *  airport record actually lists, never a plausible-looking guess. */
function confirmedRunway(airportInfo, icao, runway) {
    const code = String(icao || '').toUpperCase();
    const entry = airportInfo ? airportInfo[code] : null;
    const want = String(runway || '').toUpperCase();
    if (!entry || !want || !Array.isArray(entry.runways)) return '';
    return entry.runways.includes(want) ? want : '';
}

/** The first token of a filed route that is a real record in the Fixes table
 *  (src/data/fixes.js), or '' - a SID/STAR name a pilot filed is not a fix
 *  this build can point an aircraft at, so it is never offered as one.
 *
 *  The split mirrors parseRouteText() in flightPlanCore.js (dots, dashes,
 *  slashes ...), so "POPPY3.NARXX" offers NARXX instead of nothing. Kept
 *  local - not imported - so this module stays free of flightPlanCore's
 *  heavier dependencies.
 */
function firstKnownFix(routeText, fixIdentifiers) {
    const known = fixIdentifiers && typeof fixIdentifiers.has === 'function' ? fixIdentifiers : new Set();
    const tokens = String(routeText || '').toUpperCase().split(/[\s,;.\-\u2013\u2014\/:()\[\]"']+/).filter(Boolean);
    for (const token of tokens) {
        const id = String(token || '').replace(/[^A-Z0-9]/g, '');
        if (id && known.has(id)) return id;
    }
    return '';
}

// Number(value) where anything absent, blank or non-numeric is null - NOT 0.
// "no altitude in the feed" and "an aircraft at zero feet" are different
// sentences on the radio, and Number(null) === 0 would silently turn the first
// into the second.
function numOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'boolean') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function flightLevelFromAltitude(altitudeFt) {
    const ft = numOrNull(altitudeFt);
    if (ft === null || ft <= 0) return '';
    const digits = String(Math.round(ft / 100)).padStart(3, '0');
    return `FL${digits}`;
}

/**
 * Turns the known inputs into the variables object the templates read.
 * `input` is:
 *   { id, info, airportInfo, roleContext, atis, squawk, runway, fixIdentifiers }
 *
 * - `id`/`info` come from the radar's own feed entry (see updateOverlay).
 * - `airportInfo` is this build's src/data/AirportInfo.js table.
 * - `roleContext` is one entry from rolesFromPositions() (the position the
 *   suggestions are being built for), or null when the user holds none.
 * - `atis` is the parsed published ATIS for the relevant airport (see
 *   atisPanel.js parsePublishedAtis), or null.
 * - `squawk` is the shared board's value for this flight, or ''.
 * - `runway` is the controller's / ATIS's runway for the relevant airport.
 */
function buildPhraseVars(input) {
    const src = input || {};
    const info = src.info || {};
    const id = src.id == null ? '' : String(src.id);
    const fp = info.flightPlan || null;
    const table = src.airportInfo || {};
    const roleCtx = src.roleContext || null;
    const atis = src.atis || null;
    const nameOf = (icao) => {
        const entry = icao ? table[String(icao).toUpperCase()] : null;
        if (!entry) return '';
        return entry.fullName || entry.name || '';
    };
    // The station the phrases are being built for: the position's own airport
    // when the feed gives one, otherwise nothing (a Center position has an
    // airport in this feed too - see controllers.json).
    const station = roleCtx && roleCtx.airport ? String(roleCtx.airport).toUpperCase() : '';
    const freq = (key) => {
        const entry = station ? table[station] : null;
        const value = entry && entry.frequency ? entry.frequency[key] : null;
        return value === null || value === undefined || value === '' ? '' : String(value);
    };

    const filedRoute = fp ? String(fp.route || '') : '';
    const atisRunway = src.runway
        ? confirmedRunway(table, src.runwayAirport || station, src.runway)
        : '';

    return {
        // The callsign a controller reads out: the pilot's filed callsign when
        // there is a plan, otherwise the key the live feed uses for them.
        CALLSIGN: (fp && fp.callsign) ? String(fp.callsign) : id,
        RADAR_KEY: id,
        ICAO_CALLSIGN: src.icaoCallsign || '',
        AIRCRAFT: src.aircraftCode || '',
        AIRCRAFT_NAME: info.aircraftType ? String(info.aircraftType) : '',
        DEP: fp && fp.departing ? String(fp.departing).toUpperCase() : '',
        ARR: fp && fp.arriving ? String(fp.arriving).toUpperCase() : '',
        DEP_NAME: fp && fp.departing ? nameOf(fp.departing) : '',
        ARR_NAME: fp && fp.arriving ? nameOf(fp.arriving) : '',
        FLIGHT_LEVEL: fp && fp.flightlevel ? String(fp.flightlevel) : '',
        FLIGHT_RULES: fp && fp.flightrules ? String(fp.flightrules).toUpperCase() : '',
        ROUTE: /^(n\/?a|none|null|-+)$/i.test(filedRoute.trim()) ? '' : filedRoute,
        NEXT_FIX: firstKnownFix(filedRoute, src.fixIdentifiers),
        ALTITUDE: numOrNull(info.altitude) === null ? '' : `${Math.round(numOrNull(info.altitude))} ft`,
        ALTITUDE_FL: flightLevelFromAltitude(info.altitude),
        HEADING: numOrNull(info.heading) === null ? '' : `${Math.round(numOrNull(info.heading))} degrees`,
        SPEED: numOrNull(info.speed) === null ? '' : `${Math.round(numOrNull(info.speed))} knots`,
        STATION: station,
        STATION_LABEL: station ? nameOf(station) : '',
        RWY: atisRunway,
        ATIS_LETTER: atis && atis.letter ? String(atis.letter).toUpperCase() : '',
        WIND: atis && atis.wind ? String(atis.wind) : '',
        QNH: atis && atis.qnhSource ? String(atis.qnhSource) : '',
        SQUAWK: src.squawk ? String(src.squawk) : '',
        FREQ_GROUND: freq('GND'),
        FREQ_TOWER: freq('TWR'),
        FREQ_APP: freq('APP'),
        FREQ_CENTER: freq('CTR'),
        FREQ_DELIVERY: freq('DEL'),
        // Controller-supplied: never pre-filled with a plausible value.
        ASSIGNED_HEADING: '',
        ASSIGNED_LEVEL: '',
        TAXI_ROUTE: '',
    };
}

/**
 * The pilot's own variables: the plan being filed, the live navigation values
 * for the flight it belongs to, and the published ATIS of the two airports.
 * Exactly the same rule as the controller side - a value that is not known
 * stays empty and is reported as missing by renderPhrase(), never guessed.
 *
 * `input`: { plan, airportInfo, depAtis, arrAtis, squawk, telemetry }
 *   plan      the flight plan model (flightPlanCore.js), whose fixes are the
 *             pilot's own ordered route
 *   telemetry the live navigation snapshot for the scoped aircraft, or null
 */
function buildPilotVars(input) {
    const src = input || {};
    const plan = src.plan || {};
    const table = src.airportInfo || {};
    const depAtis = src.depAtis || null;
    const arrAtis = src.arrAtis || null;
    const telemetry = src.telemetry || null;
    const nameOf = (icao) => {
        const entry = icao ? table[String(icao).toUpperCase()] : null;
        return entry ? (entry.fullName || entry.name || '') : '';
    };
    const depIcao = String(plan.depIcao || '').toUpperCase();
    const arrIcao = String(plan.arrIcao || '').toUpperCase();
    const pickRunway = (chosen, atis) => {
        const confirmed = confirmedRunway(table, depIcao, chosen);
        if (confirmed) return confirmed;
        const published = atis && atis.dep && atis.dep.length ? atis.dep[0] : '';
        return published ? confirmedRunway(table, depIcao, published) : '';
    };
    const depRunway = pickRunway(plan.depRunway, depAtis);
    const arrRunway = (() => {
        const confirmed = confirmedRunway(table, arrIcao, plan.arrRunway);
        if (confirmed) return confirmed;
        const published = arrAtis && arrAtis.arr && arrAtis.arr.length ? arrAtis.arr[0] : '';
        return published ? confirmedRunway(table, arrIcao, published) : '';
    })();
    const nextFix = (plan.fixes || []).length ? String(plan.fixes[0]).toUpperCase() : '';

    return {
        CALLSIGN: plan.callsign ? String(plan.callsign) : '',
        INGAME_CALLSIGN: plan.ingameCallsign ? String(plan.ingameCallsign) : '',
        RADAR_KEY: plan.ingameCallsign ? String(plan.ingameCallsign) : '',
        DEP: depIcao,
        ARR: arrIcao,
        DEP_NAME: nameOf(depIcao),
        ARR_NAME: nameOf(arrIcao),
        STATION: depIcao,
        STATION_LABEL: nameOf(depIcao) || depIcao,
        FLIGHT_LEVEL: plan.flightLevel ? String(plan.flightLevel) : '',
        FLIGHT_RULES: plan.flightRules ? String(plan.flightRules).toUpperCase() : '',
        ROUTE: (plan.fixes || []).join(' '),
        NEXT_FIX: /\(/.test(nextFix) ? '' : nextFix,
        DEP_RWY: depRunway,
        ARR_RWY: arrRunway,
        RWY: depRunway,
        ATIS_LETTER: (depAtis && depAtis.letter) ? String(depAtis.letter).toUpperCase() : '',
        WIND: (depAtis && depAtis.wind) ? String(depAtis.wind) : '',
        QNH: (depAtis && depAtis.qnhSource) ? String(depAtis.qnhSource) : '',
        SQUAWK: src.squawk ? String(src.squawk) : '',
        ALTITUDE: telemetry && telemetry.altitude !== null && telemetry.altitude !== undefined ? `${telemetry.altitude} ft` : '',
        ALTITUDE_FL: telemetry ? flightLevelFromAltitude(telemetry.altitude) : '',
        SPEED: telemetry && telemetry.speed !== null && telemetry.speed !== undefined ? `${telemetry.speed} kt` : '',
        DIST_TO_NEXT: telemetry && telemetry.distanceNm !== null && telemetry.distanceNm !== undefined
            ? `${Number(telemetry.distanceNm).toFixed(1)} NM` : '',
        FREQ_GROUND: (table[depIcao] && table[depIcao].frequency && table[depIcao].frequency.GND) ? String(table[depIcao].frequency.GND) : '',
        FREQ_TOWER: (table[depIcao] && table[depIcao].frequency && table[depIcao].frequency.TWR) ? String(table[depIcao].frequency.TWR) : '',
        FREQ_APP: (table[depIcao] && table[depIcao].frequency && table[depIcao].frequency.APP) ? String(table[depIcao].frequency.APP) : '',
        FREQ_CENTER: (table[depIcao] && table[depIcao].frequency && table[depIcao].frequency.CTR) ? String(table[depIcao].frequency.CTR) : '',
        // Pilot-supplied only - never pre-filled with a plausible value.
        ASSIGNED_LEVEL: '',
        ASSIGNED_HEADING: '',
        TAXI_ROUTE: '',
        REQUESTED_RWY: '',
    };
}

/** The pilot's ready-made phrases, in a pilot's own order, rendered against
 *  buildPilotVars(). Same renderPhrase() contract as the controller side: an
 *  unknown value stays a visible {PLACEHOLDER} and is reported. */
function pilotPhrases(input) {
    const vars = buildPilotVars(input);
    return PILOT_PHRASE_TEMPLATES
        .map(t => Object.assign({}, t, { placeholders: placeholdersOf(t.template) }))
        .map(t => renderPhrase(t, vars))
        .sort((a, b) => {
            const ai = PILOT_CATEGORY_ORDER.indexOf(a.category);
            const bi = PILOT_CATEGORY_ORDER.indexOf(b.category);
            return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
        });
}

/**
 * What the helper may honestly say about the user's position. It is the same
 * question the flight board already asks (see flightBoard.js
 * claimFromPositions): holding no position is not the same as holding one at
 * some other field, and neither is the same as holding the right one.
 *
 * `locked` false means: show the phrases as templates for reference, but do
 * not imply they are this controller's to issue.
 */
function phraseContextNotice(roles, contextAirports) {
    const list = Array.isArray(roles) ? roles.filter(r => r && r.role) : [];
    if (!list.length) {
        return {
            locked: true, role: '', airport: '',
            title: 'ATC position not known',
            detail: 'This radar cannot tell which position you are working: sign in with Discord and verify with Bloxlink so your Roblox name can be matched on the online ATC list. Until then these phrases are shown as templates only - they are not confirmed as yours to issue.',
        };
    }
    const wanted = (Array.isArray(contextAirports) ? contextAirports : [])
        .map(a => String(a || '').toUpperCase()).filter(Boolean);
    if (wanted.length) {
        const atField = list.find(r => wanted.includes(r.airport));
        if (atField) {
            return { locked: false, role: atField.role, airport: atField.airport, title: '', detail: '' };
        }
        const ctr = list.find(r => r.role === 'CENTER');
        if (ctr) {
            return { locked: false, role: ctr.role, airport: ctr.airport, title: '', detail: '' };
        }
        return {
            locked: true, role: list[0].role, airport: list[0].airport,
            title: 'Position does not cover this flight',
            detail: `The online ATC list shows you working ${list.map(r => `${r.airport || '?'} ${r.position || '?'}`).join(', ')} - not ${wanted.join('/')}. These phrases are shown as templates only.`,
        };
    }
    return { locked: false, role: list[0].role, airport: list[0].airport, title: '', detail: '' };
}

export {
    FEED_POSITION_ROLES,
    ROLE_LABELS,
    PHRASE_VARIABLES,
    PHRASE_TEMPLATES,
    PHRASE_CATEGORY_ORDER,
    PILOT_PHRASE_TEMPLATES,
    PILOT_CATEGORY_ORDER,
    roleForFeedPosition,
    roleLabel,
    rolesFromPositions,
    placeholdersOf,
    templatesForRole,
    renderPhrase,
    confirmedRunway,
    firstKnownFix,
    flightLevelFromAltitude,
    numOrNull,
    buildPhraseVars,
    buildPilotVars,
    pilotPhrases,
    phraseContextNotice,
};
