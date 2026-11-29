// =====================================================================
// ATASOFT ATC24 Radar - airport flights (filed departures / arrivals)
// ---------------------------------------------------------------------
// WHY THIS FILE EXISTS: the Departures and Arrivals tables used to be built
// ONLY from aircraft that are in the live feed (data.php) *and* whose filed
// flight plan matched them. That means a strip for a real, filed flight only
// appeared once the aircraft was already airborne and being tracked - a
// departure board that is empty until everyone has left. The reference
// site's departure/arrival boards instead come from AWDEV's own per-airport
// lists:
//
//     GET https://ws.awdevsoftware.org/dep/{ICAO}    (filed departures)
//     GET https://ws.awdevsoftware.org/arr/{ICAO}    (filed arrivals)
//
// which return the filed plans for that airport whether or not the pilot is
// currently flying. This module reaches those two lists through the
// same-origin proxy airport-flights.php (the upstream sends no permissive
// CORS header, so the browser cannot call it directly) and exposes them to
// main.js, which merges them into the existing tables.
//
// HONESTY NOTES (read before changing the filters):
// - The entries are FILED plans, not telemetry. A row that comes from here
//   has no altitude, no position and no live-feed status - the only things
//   known about it are the ones upstream publishes (pilot, callsign, filed
//   callsign, aircraft, rules, dep/arr, route, filed level, filedAt). Rows
//   built from these are therefore marked in the DOM
//   (class .fpl-only-row + a title) so a controller can tell a filed strip
//   from a radar contact at a glance. Nothing here invents data.
// - They are also DEDUPED against the live feed: if an aircraft in
//   data.php matches the filed plan (by 24data callsign, by filed callsign,
//   by realcallsign, or by pilot name), the live row wins and this module
//   contributes nothing for it. The live row carries the extra fields the
//   tables edit (type/status) and the controller's own typed columns.
// - Upstream only keeps recently filed plans (measured: ages of a few
//   minutes to ~30 min), so the lists are naturally bounded; nothing here
//   has to age rows out on its own. A failed fetch keeps the previous list
//   instead of blanking the board.
// - The upstream proxy caches for 6 s (see airport-flights.php), so the
//   client asks no more often than that - REFRESH_MS is deliberately above
//   it to stay inside the same rate-limit budget as every other feed this
//   client already polls.
// =====================================================================

const FILED_URL = 'airport-flights.php';
const REFRESH_MS = 10000; // > the proxy's own 6 s cache - see header

// Same rule as main.js's apiBase, so a split frontend/backend deployment
// (window.ATASOFT_API_HOST) still points both at the same backend.
const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

// "dep:ITKO" / "arr:ITKO" -> { list: [...upstream entries...], fetchedAt }
const filedByStation = new Map();
let lastFetchAt = 0;
let fetchInFlight = false;

// ATASOFT: the same callsign normalisation data.php uses for its own
// matching (lower case, any run of space/underscore/dash becomes one dash),
// so "Qantas 3312", "Qantas_3312" and "qantas-3312" are one callsign here
// too and a filed plan cannot show up twice for the same aircraft.
function normalizeCallsign(value) {
    return String(value == null ? '' : value).trim().toLowerCase().replace(/[\s_-]+/g, '-');
}

function isIcao(value) {
    return /^[A-Z]{4}$/.test(String(value || '').toUpperCase());
}

/**
 * Refreshes the filed departure/arrival lists for the given stations.
 * Fire-and-forget: throttled, never throws, and keeps the previous list for
 * a station whose fetch failed (so a wobble upstream does not empty the
 * board). Returns a promise only so callers/tests can await it.
 *
 * Pass { force: true } to bypass the throttle - the airport selector uses
 * that, because a newly selected airport's board would otherwise stay empty
 * for up to REFRESH_MS while the normal poll cycle waits its turn.
 */
async function refreshAirportFlights(stations, options) {
    const force = !!(options && options.force);
    const icaos = [...(stations || [])]
        .map(s => String(s || '').toUpperCase())
        .filter(isIcao);
    if (!icaos.length) return;
    if (fetchInFlight || (!force && Date.now() - lastFetchAt < REFRESH_MS)) return;

    fetchInFlight = true;
    try {
        await Promise.all(icaos.flatMap(icao => ['dep', 'arr'].map(async type => {
            const key = `${type}:${icao}`;
            try {
                const res = await fetch(`${apiBase}/${FILED_URL}?airport=${icao}&type=${type}`, { cache: 'no-store' });
                if (!res.ok) return;
                const list = await res.json();
                // Only accept a well-formed list - a 502/HTML body or an
                // object-shaped error must not replace a good previous list.
                if (!Array.isArray(list)) return;
                filedByStation.set(key, { list, fetchedAt: Date.now() });
            } catch (_) {
                // Keep what we already had; the next cycle retries.
            }
        })));
        lastFetchAt = Date.now();
    } finally {
        fetchInFlight = false;
    }
}

/**
 * Filed plans for `kind` ('dep' | 'arr') into/out of the given stations,
 * minus every plan that already has a live aircraft behind it.
 *
 * Returns [{ id, plan }], where `id` is a stable synthetic row id (prefixed
 * so it can never collide with a live 24data callsign) and `plan` is the
 * upstream entry as-is.
 */
function filedPlansFor(kind, stations, liveData) {
    const type = kind === 'arr' ? 'arr' : 'dep';
    const live = liveData || {};

    // Every callsign the live feed already represents, from the 24data key
    // itself plus the three fields data.php matches a plan on.
    const liveCallsigns = new Set();
    for (const [id, info] of Object.entries(live)) {
        const fp = (info && info.flightPlan) || null;
        const candidates = [
            id,
            info && info.playerName,
            fp && fp.callsign,
            fp && fp.realcallsign
        ];
        for (const value of candidates) {
            const norm = normalizeCallsign(value);
            if (norm) liveCallsigns.add(norm);
        }
    }

    const out = [];
    const seen = new Set();
    for (const station of (stations || [])) {
        const entry = filedByStation.get(`${type}:${String(station || '').toUpperCase()}`);
        if (!entry) continue;
        for (const plan of entry.list) {
            if (!plan || typeof plan !== 'object') continue;
            const idents = [plan.callsign, plan.realcallsign, plan.robloxName]
                .map(normalizeCallsign)
                .filter(Boolean);
            if (!idents.length) continue;
            if (idents.some(ident => liveCallsigns.has(ident))) continue; // live row wins

            const id = `FPL-${type.toUpperCase()}-${idents[0].toUpperCase()}`;
            if (seen.has(id)) continue;
            seen.add(id);
            out.push({ id, plan });
        }
    }
    return out;
}

/**
 * The LAST snapshot of one station's filed list, unfiltered by the live feed.
 *
 * filedPlansFor() is for the boards: it drops a plan whose aircraft is already
 * a radar contact, because the live row wins there. The filed-arrival alert
 * (src/fplAlerts.js) needs the opposite - the plan itself is the event, whether
 * or not the pilot has taken off yet - and it needs to know whether a snapshot
 * exists at all: `null` means "not fetched yet", which must not be read as "no
 * plans were filed".
 *
 * @returns {{ list: Array, fetchedAt: number }|null}
 */
function filedListFor(kind, station) {
    const type = kind === 'arr' ? 'arr' : 'dep';
    const entry = filedByStation.get(`${type}:${String(station || '').toUpperCase()}`);
    if (!entry) return null;
    return { list: entry.list, fetchedAt: entry.fetchedAt };
}

export { refreshAirportFlights, filedPlansFor, filedListFor, normalizeCallsign };
