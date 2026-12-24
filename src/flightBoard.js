// =====================================================================
// ATASOFT ATC24 Radar - shared flight board (client side)
// ---------------------------------------------------------------------
// WHY THIS FILE EXISTS: the fields a controller actually types into the
// DEP/ARR boards and the aircraft panel - the level a flight is cleared at
// (FL), the discrete squawk that was issued, runway / SID / stand / remarks
// and the "cleared" tick - are operator data, not feed data. They used to
// live only in the tab that typed them, so the controller working the other
// end of the flight could not see that the level had been changed or which
// squawk was already assigned.
//
// This module keeps a per-flight record in sync with flightboard.php (same
// origin, same flat-file store the rest of this backend uses). One record
// per CALLSIGN, which is the identifier both the departure and the arrival
// board already hold for the same flight - so a level edited on the
// departure board is read straight back by the arrival controller.
//
// HONESTY / BEHAVIOUR NOTES (read before changing the merge rules):
// - Edits are optimistic: the local record updates immediately (typing never
//   waits for the network) and is pushed within PUSH_DEBOUNCE_MS. A failed
//   push is retried on the next poll cycle, never dropped, and never blanks
//   what the controller typed.
// - Merge is last-write-wins on the record's own updatedAt, which is written
//   by the SERVER on every accepted write. A pending local edit always beats
//   an older server copy, so a slow round trip cannot undo typing in progress.
// - If flightboard.php is not reachable (a static-only deployment, or a host
//   with no PHP), the module degrades to per-browser storage instead of
//   failing: the boards keep working, and isFlightBoardShared() returns
//   false so the UI can say the change is only visible locally. It never
//   pretends an edit was shared when it was not.
// - Nothing here writes to any upstream feed and nothing is invented: the
//   only values stored are the ones a controller typed.
// =====================================================================

const BOARD_URL = 'flightboard.php';
const REFRESH_MS = 1500;          // board poll, independent of the 3 s feed poll
const PUSH_DEBOUNCE_MS = 450;     // coalesce a burst of edits into one write
const FAILURES_BEFORE_LOCAL = 3;  // GET failures before declaring the board local-only
const LOCAL_KEY = 'atasoft_flightboard_local_v1';
const LOCAL_MAX_AGE_MS = 6 * 60 * 60 * 1000; // stale browser copies are not restored
const MAX_FIELD_LENGTH = 40;
const FIELD_LIMITS = { callsign: 16, route: 64, climb: 8, dep: 4, arr: 4, squawk: 4 };

// The field names flightboard.php accepts. Kept in one place so the client and
// the endpoint cannot drift apart silently. The last three are the flight
// plan's own fields, so the board record is the single stored flight plan.
const FLIGHT_BOARD_FIELDS = ['fl', 'squawk', 'rwy', 'sid', 'stand', 'rmk', 'cleared', 'dep', 'arr', 'type', 'callsign', 'route', 'climb'];
// The fields the FPL window publishes / seeds from. planToBoardFields() emits
// exactly these names (level -> fl).
const FPL_FIELDS = ['type', 'callsign', 'route', 'climb', 'fl', 'dep', 'arr', 'squawk'];
// Server-managed PUBLISHED metadata (never sent as ordinary fields).
const BOARD_META_FIELDS = ['published', 'publishedBy', 'publishedAt', 'fplRev'];

// --- who may amend a flight plan -----------------------------------------
// THE RULE (see the header note above and the README): every controller-entered
// field of a flight - the cleared level, the squawk, runway, SID, stand,
// remarks and the cleared tick - belongs to a controller who actually holds a
// position for that flight's airport. Without that position none of them may
// be written: a signed-in spectator can read the board, not change it.
//
// Who the local user is, and what they hold, is not something this module can
// guess: main.js knows the online-controller feed, so it supplies the check
// through setFlightBoardClaimProvider(). With no provider (or no identity) the
// answer is NO - the strict side of the rule.
const AMENDMENT_FIELDS = ['fl', 'squawk', 'rwy', 'sid', 'stand', 'rmk', 'cleared', 'callsign', 'route', 'climb'];
// Context the feed/flight plan supplies (departure, destination, type). These
// are not typed by anyone, so they are never gated.
const CONTEXT_FIELDS = ['dep', 'arr', 'type'];

let claimProvider = null;
let lastAmendmentBlock = null;

/**
 * main.js installs the claim check here. The function is called with the
 * flight's airports ({ dep, arr }, either may be '') and must return
 *   { held: boolean, who: string, reason: string }
 * - `reason` is shown to the controller as the explanation for a read-only
 * board, so it has to say something true about their actual position.
 */
function setFlightBoardClaimProvider(fn) {
    claimProvider = typeof fn === 'function' ? fn : null;
    notify();
}

/** Why the last amendment was refused (for the UI), or null. */
function getLastAmendmentBlock() {
    return lastAmendmentBlock;
}

function clearLastAmendmentBlock() {
    lastAmendmentBlock = null;
}

/**
 * Whether THIS user may amend a flight plan for these airports. Never throws:
 * a provider that misbehaves means "not held", never a broken board.
 */
function getFlightAmendmentPermission(airports) {
    if (!claimProvider) {
        return {
            held: false,
            who: '',
            reason: 'This radar cannot tell which controlling position you hold, so no flight-plan field can be set.',
        };
    }
    try {
        const answer = claimProvider(airports || {});
        if (answer && typeof answer === 'object') {
            return {
                held: !!answer.held,
                who: answer.who || '',
                reason: answer.reason || (answer.held ? '' : 'No controlling position for this flight.'),
            };
        }
    } catch (err) {
        console.error('Flight board claim check failed:', err);
    }
    return { held: false, who: '', reason: 'The controlling-position check failed, so no flight-plan field can be set.' };
}

function canAmendFlightPlan(airports) {
    return getFlightAmendmentPermission(airports).held;
}

/**
 * The amendment rule itself, as a pure function - the single source of truth
 * for both the UI and tools/verify-amendment-rule.mjs (flightboard.php mirrors
 * it server-side, in PHP, because a hand-made POST must be stopped there too).
 *
 * `positions` are the entries the online-controller feed reports for this user
 * ({ holder, airport, position } - holder already matched). `airports` is the
 * flight's { dep, arr }, either possibly empty.
 *
 * A position counts when it is at one of the flight's airports, or when it is
 * a CTR position (which covers the field by definition). With no airports known
 * there is nothing to match against, so any held position is all that can be
 * checked - and that is stated in the reason rather than implied.
 */
function claimFromPositions(positions, airports, name) {
    const label = String(name || '').trim() || 'this radar';
    const mine = Array.isArray(positions) ? positions.filter(p => p && p.holder) : [];
    if (!mine.length) {
        return {
            held: false, who: '',
            reason: `ATC24 does not show ${label} holding a controlling position right now`,
        };
    }
    const fields = [(airports && airports.dep), (airports && airports.arr)]
        .map(v => String(v || '').toUpperCase()).filter(Boolean);
    const describe = (p) => `${label} (${String(p.airport || '?').toUpperCase() || '?'} ${String(p.position || '?').toUpperCase()})`;
    if (!fields.length) {
        return { held: true, who: describe(mine[0]), reason: '' };
    }
    for (const p of mine) {
        const at = String(p.airport || '').toUpperCase();
        const pos = String(p.position || '').toUpperCase();
        if (at && fields.includes(at)) return { held: true, who: describe(p), reason: '' };
        if (pos === 'CTR') return { held: true, who: describe(p), reason: '' };
    }
    const held = mine.slice(0, 3)
        .map(p => `${String(p.airport || '?').toUpperCase()} ${String(p.position || '?').toUpperCase()}`)
        .join(', ');
    return {
        held: false, who: '',
        reason: `${label} holds ${held} - amendments need a position at ${fields.join('/')}`,
    };
}

// Human labels for the tooltip that says who last touched a flight.
const FIELD_LABELS = {
    fl: 'FL', squawk: 'SQK', rwy: 'RWY', sid: 'SID', stand: 'STAND',
    rmk: 'RMK', cleared: 'CLR', dep: 'DEP', arr: 'ARR', type: 'TYPE',
    callsign: 'C/S', route: 'ROUTE', climb: 'CLB',
};

// key -> record ({ fl, squawk, ..., updatedAt, by })
const flights = new Map();
// key -> record with an edit not yet accepted by the server
const pending = new Map();
// key -> Set of field names that still have an unsent local value. Only these
// fields travel in a POST, so a partial write can never blank a field it did
// not carry (the old full-record push deleted squawk on the second save).
const pendingFields = new Map();
// key -> true when the pending write should stamp PUBLISHED on the server.
const pendingPublish = new Map();
// key -> { dep, arr } context airports for the server-side amendment gate.
const pendingGate = new Map();
const listeners = new Set();

let shared = true;
let failures = 0;
let lastError = null;
let lastSyncAt = 0;
let loadInFlight = false;
let polling = false;
let pollTimer = null;
let pushTimer = null;

// ATASOFT: same callsign normalisation data.php, airportFlights.js and
// flightboard.php all use (lower case, any run of space/underscore/dash
// becomes one dash), then upper-cased for the board key. Duplicated on
// purpose rather than imported: importing airportFlights.js from a second
// module URL would give the browser a SECOND copy of that module - and with
// it a second set of filed-plan fetches.
function normalizeFlightKey(value) {
    const text = String(value == null ? '' : value).trim().toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
    return text ? text.toUpperCase() : '';
}

/** The board key for a callsign, or null when there is no usable callsign. */
function flightKeyFor(callsign) {
    const key = normalizeFlightKey(callsign);
    return /^[A-Z0-9][A-Z0-9-]{1,23}$/.test(key) ? key : null;
}

/** Mirrors flightboard.php's own sanitising, so the UI never changes a value
 *  behind the controller's back after the next refresh. */
function normalizeFieldValue(field, value) {
    if (Array.isArray(value) || (value && typeof value === 'object')) return '';
    let text = String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().replace(/\s+/g, ' ');
    if (field === 'route') text = text.toUpperCase().replace(new RegExp('[^A-Z0-9 ./_-]', 'g'), '').trim();
    else if (field === 'callsign') text = text.toUpperCase().replace(new RegExp('[^A-Z0-9 _-]', 'g'), '').trim();
    else if (field === 'climb') text = text.toUpperCase().replace(new RegExp('[^A-Z0-9]', 'g'), '');
    else if (field === 'dep' || field === 'arr') text = text.toUpperCase().replace(new RegExp('[^A-Z]', 'g'), '');
    const limit = FIELD_LIMITS[field] || MAX_FIELD_LENGTH;
    if (text.length > limit) text = text.slice(0, limit);
    if (field === 'squawk') {
        // Same rule as flightboard.php: digits only, stored exactly as typed -
        // never padded (inventing digits would fabricate a squawk) and never
        // silently dropped for a mistyped digit (that would hide the
        // controller's own input from them).
        const digits = text.replace(/\D/g, '');
        return /^\d{1,4}$/.test(digits) ? digits : '';
    }
    if (field === 'cleared') return text === '' || text === '0' || text.toLowerCase() === 'false' ? '' : '1';
    return text.toUpperCase();
}

const BOARD_TO_PLAN = [['dep', 'departing'], ['arr', 'arriving'], ['fl', 'flightlevel']];

/** Item 13: copies flight-board edits (squawk, FL, DEP, ARR) onto the live
 *  aircraft map, so the datablock, the aircraft panel and the flight-plan
 *  card show a controller's edit at once - before the next data.php poll.
 *  Records are looked up by the feed id, the callsign and the filed plan's
 *  callsigns; the first non-empty value wins. Returns the number of fields
 *  that changed. */
function applyFlightBoardToAircraft(aircraftMap) {
    if (!aircraftMap || typeof aircraftMap !== 'object') return 0;
    let changed = 0;
    for (const [id, ac] of Object.entries(aircraftMap)) {
        if (!ac || typeof ac !== 'object') continue;
        const fp = ac.flightPlan && typeof ac.flightPlan === 'object' ? ac.flightPlan : null;
        // ONE canonical record per live aircraft: the feed id (the key every
        // board write uses now). Older aliases are only a fallback for records
        // that predate the key migration.
        const candidates = [id, ac.key, ac.filedCallsign, fp && fp.callsign, fp && fp.realcallsign];
        let rec = null;
        let recKey = '';
        for (const candidate of candidates) {
            const key = flightKeyFor(candidate);
            if (!key) continue;
            const found = getFlightRecord(key);
            if (found) { rec = found; recKey = key; break; }
        }
        if (!rec) continue;
        const sq = normalizeFieldValue('squawk', rec.squawk || '');
        if (sq.length === 4 && ac.squawk !== sq) { ac.squawk = sq; changed++; }
        const planFields = ['callsign', 'route', 'climb', 'fl', 'dep', 'arr', 'type'];
        const hasPlanData = planFields.some(f => normalizeFieldValue(f, rec[f] || ''));
        if (!hasPlanData && rec.published !== '1') continue;
        let target = fp;
        if (!target) {
            if (ac.flightPlan != null) continue;
            target = {
                callsign: ac.filedCallsign || ac.callsign || ac.key || id,
                realcallsign: ac.filedCallsign || '', departing: '', arriving: '', flightlevel: '',
                flightrules: '', route: '', climb: '', aircraft: ac.type || '', robloxName: ac.playerName || '',
            };
            ac.flightPlan = target;
            target = ac.flightPlan;
            changed++;
        }
        const publishedPlan = rec.published === '1';
        const put = (planField, field) => {
            const value = normalizeFieldValue(field, rec[field] || '');
            if (!value) {
                // A PUBLISHED record is authoritative for every FPL field: a
                // value cleared on the board clears the live overlay too
                // (last write wins), instead of falling back to the feed plan.
                if (!publishedPlan || field === 'type') return;
                const old = target[planField] == null ? '' : String(target[planField]);
                if (old !== '') { target[planField] = ''; changed++; }
                return;
            }
            if (field === 'type' && !['IFR', 'VFR', 'SVFR'].includes(value)) return;
            const old = target[planField] == null ? '' : String(target[planField]);
            if (old.toUpperCase() !== value) { target[planField] = value; changed++; }
        };
        put('callsign', 'callsign');
        put('route', 'route');
        put('climb', 'climb');
        put('flightlevel', 'fl');
        put('departing', 'dep');
        put('arriving', 'arr');
        put('flightrules', 'type');
        const published = rec.published === '1';
        if (target.published !== published) { target.published = published; changed++; }
        const pubBy = rec.publishedBy || '';
        if (published && target.publishedBy !== pubBy) { target.publishedBy = pubBy; changed++; }
        const pubAt = rec.publishedAt == null ? 0 : (Number(rec.publishedAt) || 0);
        if (published && target.publishedAt !== pubAt) { target.publishedAt = pubAt; changed++; }
        const rev = rec.fplRev == null ? 0 : (Number(rec.fplRev) || 0);
        if (target.fplRev !== rev) { target.fplRev = rev; changed++; }
        if (target.fplKey !== recKey) { target.fplKey = recKey; changed++; }
    }
    return changed;
}

function notify() {
    for (const listener of [...listeners]) {
        try { listener(); } catch (err) { console.error('Flight board listener failed:', err); }
    }
}

/** Subscribe to board changes (local edit, remote edit, or a status change).
 *  Returns an unsubscribe function. */
function onFlightBoardChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getFlightRecord(key) {
    return key ? (flights.get(key) || null) : null;
}

/** A single stored field, or '' when unset. ['fl'] really is '' until someone
 *  types one - the filed plan's level is applied by the caller as a fallback. */
function getFlightField(key, field) {
    const rec = getFlightRecord(key);
    return rec && typeof rec[field] === 'string' ? rec[field] : '';
}

/** "FL340 · SQK 1421 · ISKP 12:31z" - what is known about a flight, for a
 *  tooltip. Returns '' when there is nothing to say. */
function formatFlightMeta(rec) {
    if (!rec) return '';
    const parts = [];
    for (const field of FLIGHT_BOARD_FIELDS) {
        if (field === 'cleared' || field === 'dep' || field === 'arr' || field === 'type') continue;
        if (rec[field]) parts.push(`${FIELD_LABELS[field]} ${rec[field]}`);
    }
    if (rec['cleared'] === '1') parts.push('CLEARED');
    if (rec.published === '1') parts.push('PUBLISHED');
    const when = rec.updatedAt ? new Date(Number(rec.updatedAt)).toISOString().slice(11, 16) + 'z' : '';
    const who = rec.by ? `set by ${rec.by}` : 'set by another controller';
    return parts.length ? `${parts.join(' · ')}\n${who}${when ? ` ${when}` : ''}` : '';
}

/**
 * Applies a PARTIAL patch to one flight's board record: only the fields in
 * `patch` are touched, so another field (squawk in particular) can never be
 * blanked by a save that did not mention it. Updates the local record at once
 * and pushes the changed fields to flightboard.php (debounced).
 *
 * options:
 *   force   - skip the local claim gate (the FPL window publishes its own plan)
 *   publish - stamp PUBLISHED on the server with this write
 *   by      - controller label
 *   dep/arr - context airports for the claim gate (never written as fields)
 * Returns false only when the amendment gate refuses the write.
 */
function applyFlightPatch(key, patch, options) {
    if (!key || !patch || typeof patch !== 'object') return false;
    const opts = options || {};
    const current = flights.get(key) || {};
    const clean = {};
    const changedFields = [];
    for (const field of FLIGHT_BOARD_FIELDS) {
        if (!(field in patch)) continue;
        const value = normalizeFieldValue(field, patch[field]);
        if ((current[field] || '') === value) continue;
        clean[field] = value;
        changedFields.push(field);
    }
    if (opts.dep || opts.arr) {
        pendingGate.set(key, {
            dep: normalizeFieldValue('dep', opts.dep || current.dep || ''),
            arr: normalizeFieldValue('arr', opts.arr || current.arr || ''),
        });
    }
    const wantsPublish = opts.publish === true;
    const alreadyPublished = current.published === '1';
    // Idempotent: a second SAVE with identical values writes nothing, so
    // nothing can be lost and PUBLISHED is not re-stamped needlessly.
    if (!changedFields.length && !(wantsPublish && !alreadyPublished)) {
        return true;
    }

    // AMENDMENT GATE: every flight-plan/ops field a controller edits needs a
    // held position. The plan's own context fields (dep/arr/type) are not
    // amendments. Turn 27: the Flight Plan window passes force: true.
    const gated = changedFields.filter(f => AMENDMENT_FIELDS.includes(f));
    if (gated.length && opts.force !== true) {
        const gate = pendingGate.get(key) || {};
        const permission = getFlightAmendmentPermission({
            dep: opts.dep || current.dep || gate.dep || '',
            arr: opts.arr || current.arr || gate.arr || '',
        });
        if (!permission.held) {
            lastAmendmentBlock = {
                key, field: gated[0], label: FIELD_LABELS[gated[0]] || gated[0],
                reason: permission.reason, at: Date.now(),
            };
            notify();
            return false;
        }
        lastAmendmentBlock = null;
    }

    const rec = { ...current };
    for (const field of changedFields) {
        const value = clean[field];
        if (value === '') delete rec[field];
        else rec[field] = value;
    }
    const now = Date.now();
    rec.updatedAt = now;
    const by = opts.by ? normalizeFlightKey(opts.by).slice(0, 12) : (current.by || '');
    if (by) rec.by = by;
    if (wantsPublish) {
        rec.published = '1';
        rec.publishedAt = now;
        rec.publishedBy = by || 'FPL';
        rec.fplRev = (Number(rec.fplRev) || 0) + 1;
    }
    flights.set(key, rec);
    pending.set(key, rec);
    const dirty = pendingFields.get(key) || new Set();
    for (const field of changedFields) dirty.add(field);
    if (dirty.size) pendingFields.set(key, dirty);
    if (wantsPublish) pendingPublish.set(key, true);
    persistLocal();
    schedulePush();
    notify();
    return true;
}

/** Stores one field for a flight (thin wrapper over applyFlightPatch). */
function setFlightField(key, field, value, options) {
    if (!key || !FLIGHT_BOARD_FIELDS.includes(field)) return false;
    return applyFlightPatch(key, { [field]: value }, options);
}

/** Removes a flight's whole record from the shared board. The caller supplies
 *  the controller name whose position covers the flight; the server gates the
 *  delete exactly like an amendment, so a spectator cannot erase the record. */
function clearFlightRecord(key, by) {
    if (!key) return;
    flights.delete(key);
    pending.delete(key);
    pendingFields.delete(key);
    pendingPublish.delete(key);
    pendingGate.delete(key);
    persistLocal();
    notify();
    postBoard({ action: 'delete', key, by: by || '' }).catch(() => {});
}

/** True while edits are actually being shared with other controllers. */
function isFlightBoardShared() { return shared; }

function getFlightBoardStatus() {
    return {
        shared,
        lastSyncAt,
        lastError,
        count: flights.size,
        pendingCount: pending.size,
        url: BOARD_URL,
    };
}

function schedulePush() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => { pushTimer = null; pushPending(); }, PUSH_DEBOUNCE_MS);
}

/** The POST body for one pending record. ONLY its dirty fields travel, so a
 *  partial write can never delete a field another controller set. */
function buildPushPayload(key, rec) {
    const dirty = pendingFields.get(key) || new Set();
    const publish = pendingPublish.get(key) === true;
    const fields = {};
    const list = dirty.size ? [...dirty] : (publish ? FPL_FIELDS : []);
    for (const field of list) fields[field] = rec[field] || '';
    if (!Object.keys(fields).length) return null;
    const gate = pendingGate.get(key) || {};
    return {
        action: 'set', key, fields, by: rec.by || '', publish,
        airports: { dep: rec.dep || gate.dep || '', arr: rec.arr || gate.arr || '' },
    };
}

/** Sends every locally-changed record. Fire-and-forget: a failure leaves the
 *  record in `pending`, so the next cycle tries again with what the
 *  controller has typed by then. */
function pushPending() {
    for (const [key, rec] of [...pending.entries()]) {
        const pushedAt = rec.updatedAt;
        const payload = buildPushPayload(key, rec);
        if (!payload) {
            pending.delete(key);
            pendingFields.delete(key);
            pendingPublish.delete(key);
            continue;
        }
        postBoard(payload)
            .then(data => {
                // Only clear the pending flag if nothing was typed while the
                // write was in flight - otherwise this would drop that edit.
                const now = pending.get(key);
                if (now && now.updatedAt !== pushedAt) return;
                pending.delete(key);
                pendingFields.delete(key);
                pendingPublish.delete(key);
                pendingGate.delete(key);
                if (data && data.record && typeof data.record === 'object') {
                    flights.set(key, normalizeRemoteRecord(data.record));
                    persistLocal();
                    notify();
                }
            })
            .catch(err => {
                lastError = String((err && err.message) || err);
                // The endpoint enforces the same amendment rule (see
                // flightboard.php). A 403 is a decision, not a network blip:
                // retrying it forever would only keep a write nobody is
                // allowed to make in the queue, so the pending entry is
                // dropped and the reason is kept for the UI.
                if (err && err.status === 403) {
                    const blocked = (err.blocked && err.blocked.length) ? err.blocked : AMENDMENT_FIELDS;
                    const now = pending.get(key);
                    if (now && now.updatedAt === pushedAt) {
                        pending.delete(key);
                        pendingFields.delete(key);
                        pendingPublish.delete(key);
                        pendingGate.delete(key);
                    }
                    // Roll back to the server's own copy of the record when
                    // the endpoint sent it; otherwise drop the local copy and
                    // let the next poll restore the accepted version.
                    if (err.record && typeof err.record === 'object') {
                        flights.set(key, normalizeRemoteRecord(err.record));
                        persistLocal();
                    } else if (flights.delete(key)) {
                        persistLocal();
                    }
                    const blockedField = blocked[0] || '';
                    lastAmendmentBlock = {
                        key,
                        field: blockedField,
                        label: FIELD_LABELS[blockedField] || blockedField,
                        reason: err.message,
                        at: Date.now(),
                    };
                    notify();
                }
            });
    }
}

function boardCsrf() {
    return String((window && (window.ATASOFT_CSRF || (window.ATASOFT_SESSION && window.ATASOFT_SESSION.csrf))) || '');
}

async function postBoard(payload) {
    const res = await fetch(BOARD_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': boardCsrf() },
        body: JSON.stringify(payload),
        cache: 'no-store',
    });
    if (!res.ok) {
        const err = new Error(`Board write failed (HTTP ${res.status})`);
        err.status = res.status;
        // The endpoint explains refusals (which field, and why) - keep both.
        try {
            const body = await res.json();
            if (body && typeof body === 'object') {
                if (Array.isArray(body.blocked)) err.blocked = body.blocked;
                if (typeof body.error === 'string' && body.error) err.message = body.error;
                if (body.record && typeof body.record === 'object') err.record = body.record;
            }
        } catch (_) { /* not JSON - the status alone is enough */ }
        throw err;
    }
    return res.json();
}

/** Flush now (used when the tab is being hidden/closed, where a debounce
 *  timer would never fire). Best-effort: sendBeacon survives the page. */
function flushFlightBoard() {
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
    for (const [key, rec] of pending.entries()) {
        const payload = buildPushPayload(key, rec);
        if (!payload) continue;
        const body = JSON.stringify(payload);
        try {
            if (typeof fetch === 'function') {
                fetch(BOARD_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': boardCsrf() },
                    body,
                    keepalive: true,
                    cache: 'no-store',
                }).catch(() => {});
            } else {
                pushPending();
            }
        } catch (_) { /* nothing more we can do while unloading */ }
    }
}

async function loadBoard() {
    if (loadInFlight) return;
    loadInFlight = true;
    try {
        const res = await fetch(`${BOARD_URL}?_=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || typeof data.flights !== 'object' || data.flights === null) {
            throw new Error('Unexpected board payload');
        }
        mergeRemote(data.flights);
        failures = 0;
        lastError = null;
        lastSyncAt = Date.now();
        if (!shared) { shared = true; notify(); }
        persistLocal();
    } catch (err) {
        failures++;
        lastError = String((err && err.message) || err);
        // Only after repeated failures: a single blip must not relabel every
        // edit as local-only.
        if (failures >= FAILURES_BEFORE_LOCAL && shared) { shared = false; notify(); }
    } finally {
        loadInFlight = false;
    }
}

/** Turns any server/JSON record into the in-memory shape (strings only). */
function normalizeRemoteRecord(rec) {
    const out = {};
    if (!rec || typeof rec !== 'object') return out;
    for (const field of FLIGHT_BOARD_FIELDS) {
        if (typeof rec[field] === 'string' && rec[field] !== '') out[field] = rec[field];
    }
    out.updatedAt = Number(rec.updatedAt) || 0;
    if (typeof rec.by === 'string' && rec.by) out.by = rec.by;
    if (rec.published === '1' || rec.published === 1 || rec.published === true) out.published = '1';
    if (typeof rec.publishedBy === 'string' && rec.publishedBy) out.publishedBy = rec.publishedBy;
    if (rec.publishedAt != null && rec.publishedAt !== '') out.publishedAt = Number(rec.publishedAt) || String(rec.publishedAt);
    if (rec.fplRev != null && rec.fplRev !== '') out.fplRev = Number(rec.fplRev) || 0;
    return out;
}

/**
 * Merge the server's board into memory. LAST-WRITE-WINS PER FIELD:
 * - fields we still have queued locally (pendingFields) keep our value, so a
 *   poll in the middle of a save cannot undo the controller's edit;
 * - every other field takes the server value, so a change made by another
 *   controller (web or C++) lands here without wiping our pending field.
 * A record deleted on the server (landing cleanup) is removed locally too,
 * unless we still hold an unsent edit for that key.
 */
function mergeRemote(remoteFlights) {
    let changed = false;
    for (const [key, raw] of Object.entries(remoteFlights)) {
        if (!flightKeyFor(key)) continue;
        const rec = normalizeRemoteRecord(raw);
        const local = flights.get(key);
        const dirty = pendingFields.get(key);
        if (pending.has(key) && dirty && dirty.size) {
            const merged = { ...rec };
            for (const field of dirty) {
                if (local && typeof local[field] === 'string') merged[field] = local[field];
                else delete merged[field];
            }
            if (pendingPublish.get(key) && local) {
                merged.published = '1';
                if (local.publishedAt != null) merged.publishedAt = local.publishedAt;
                merged.publishedBy = local.publishedBy || rec.publishedBy || 'FPL';
                merged.fplRev = local.fplRev != null ? local.fplRev : (rec.fplRev || 0);
            }
            merged.updatedAt = rec.updatedAt;
            if (local && recordsEqual(local, merged)) continue;
            flights.set(key, merged);
            changed = true;
            continue;
        }
        if (local && recordsEqual(local, rec)) continue;
        flights.set(key, { ...rec });
        changed = true;
    }
    // A record the server no longer has (aged out, or cleared on landing) goes
    // away here too - unless we still hold an unsent edit for it.
    for (const key of [...flights.keys()]) {
        if (!(key in remoteFlights) && !pending.has(key)) {
            flights.delete(key);
            changed = true;
        }
    }
    if (changed) notify();
}

function recordsEqual(a, b) {
    for (const field of FLIGHT_BOARD_FIELDS) {
        if (String(a[field] || '') !== String(b[field] || '')) return false;
    }
    return (Number(a.updatedAt) || 0) === (Number(b.updatedAt) || 0)
        && String(a.by || '') === String(b.by || '')
        && String(a.published || '') === String(b.published || '')
        && String(a.publishedBy || '') === String(b.publishedBy || '')
        && String(a.publishedAt == null ? '' : a.publishedAt) === String(b.publishedAt == null ? '' : b.publishedAt)
        && String(a.fplRev == null ? '' : a.fplRev) === String(b.fplRev == null ? '' : b.fplRev);
}

function persistLocal() {
    try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify({
            savedAt: Date.now(),
            flights: Object.fromEntries(flights),
        }));
    } catch (_) { /* private mode / quota - the board still works from memory */ }
}

function restoreLocal() {
    try {
        const raw = localStorage.getItem(LOCAL_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.flights !== 'object') return;
        const savedAt = Number(parsed.savedAt) || 0;
        if (Date.now() - savedAt > LOCAL_MAX_AGE_MS) return;
        for (const [key, rec] of Object.entries(parsed.flights)) {
            if (!flightKeyFor(key) || !rec || typeof rec !== 'object') continue;
            const clean = {};
            for (const field of FLIGHT_BOARD_FIELDS) {
                if (typeof rec[field] === 'string') clean[field] = rec[field];
            }
            clean.updatedAt = Number(rec.updatedAt) || savedAt;
            if (typeof rec.by === 'string') clean.by = rec.by;
            if (rec.published === '1') {
                clean.published = '1';
                if (typeof rec.publishedBy === 'string') clean.publishedBy = rec.publishedBy;
                if (rec.publishedAt != null) clean.publishedAt = rec.publishedAt;
                if (rec.fplRev != null) clean.fplRev = rec.fplRev;
            }
            flights.set(key.toUpperCase(), clean);
        }
    } catch (_) {
        try { localStorage.removeItem(LOCAL_KEY); } catch (__) {}
    }
}

/**
 * Starts the board: restores this browser's last known records so a reload
 * does not blank the FL/squawk columns, then polls the shared store. Safe to
 * call more than once.
 */
function initFlightBoard() {
    if (typeof window !== 'undefined' && window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return;
    if (polling) return;
    polling = true;
    restoreLocal();
    notify();
    loadBoard();
    pollTimer = setInterval(() => {
        if (pending.size) pushPending();
        loadBoard();
    }, REFRESH_MS);
    window.addEventListener('pagehide', flushFlightBoard);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushFlightBoard();
    });
}

export {
    initFlightBoard,
    flushFlightBoard,
    flightKeyFor,
    normalizeFlightKey,
    normalizeFieldValue,
    getFlightRecord,
    getFlightField,
    formatFlightMeta,
    setFlightField,
    applyFlightPatch,
    normalizeRemoteRecord,
    applyFlightBoardToAircraft,
    clearFlightRecord,
    onFlightBoardChange,
    isFlightBoardShared,
    getFlightBoardStatus,
    setFlightBoardClaimProvider,
    getFlightAmendmentPermission,
    canAmendFlightPlan,
    claimFromPositions,
    getLastAmendmentBlock,
    clearLastAmendmentBlock,
    FLIGHT_BOARD_FIELDS,
    AMENDMENT_FIELDS,
    CONTEXT_FIELDS,
    FIELD_LABELS,
    FPL_FIELDS,
    BOARD_META_FIELDS,
};
