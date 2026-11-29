// ATASOFT: from a claimed ATC24 position to a radar that is ready for it.
//
// WHAT THIS IS
// ------------
// A controller claims a position in ATC24 ("IOCC CTR", "IRFD TWR"), then looks
// at this radar. Until now the radar knew the name - it could check amendment
// rights and scope alerts - but nothing acted on the claim itself: the open
// field, Centre Mode and Settings -> My Position all had to be picked by hand,
// and a CTR claim (the one position that needs a sector on screen) was the most
// work of all. This module turns one claim into that setup.
//
// WHY IT IS A MODULE
// ------------------
// The decisions - which claim is NEW, which FIELD a centre code covers, and what
// the radar should be set to - are pure, so tools/verify-position-claim.mjs can
// test them in Node. A station switched by a guess is exactly the kind of bug a
// controller notices only once he is already working the wrong sector.
//
// THE CENTRE CODES
// ----------------
// ATC24 publishes a big control zone under its own code, not under the field's:
// IRCC is the centre over IRFD, IZCC over IZOL, ISCC over ISAU/ISCM/ISKP, IBCC
// over IBTH (Barthelemy) ... The rule is the field's first two letters + "CC" -
// the same rule src/scopeAlerts.js uses to decide whose airspace a field is -
// but a shared prefix does not decide between two fields. IPCC is Perth's
// (IPPH), not Paphos's (IPAP); IGCC is Grindavik's (IGRV), not Garry's (IGAR,
// which belongs to Rockford's IRCC). Those two are pinned explicitly below.
//
// A code whose prefix is not a field at all has no such rule: IOCC is ITKO's
// centre (the reported "IOCC means ITKO_CTR"), IBCC is IBTH's (Barthelemy,
// not IBLT), and ICCC has no field prefix at all. Those are listed in
// CENTRE_AIRSPACE_FIELDS. Anything still unresolved
// keeps the field that is already open rather than inventing one - the card
// that announces the claim says so, so the radar never looks arbitrarily moved.
//
// WHAT IS PURE
// ------------
// Everything here: no DOM, no storage, no audio. main.js does the switching and
// plays the chime; this file only answers "what does this claim mean?".

/**
 * Centre codes whose prefix does not name a field of this build, mapped to the
 * field whose drawn airspace they work. Confirmed by the user for IOCC: the
 * centre over ITKO. Keep this list short and evidenced - an entry here moves the
 * radar to a field, which is worse to get wrong than to leave alone.
 */
export const CENTRE_AIRSPACE_FIELDS = {
    IOCC: 'ITKO',
    // IBCC is Barthelemy's centre (IBTH - "Saint Barthélemy"). The generic
    // first-two-letters rule would also match IBLT (Boltic, a Rockford-region
    // field), and the sorted-first-candidate fallback picked that - the
    // reported "detector says IBLT, the correct one is IBTH". Explicit wins.
    IBCC: 'IBTH',
    // IPCC and IGCC have the same prefix as two fields each. The open-field
    // preference therefore put IPCC under IPAP and IGCC under IGAR. They are
    // the centres over IPPH (Perth) and IGRV (Grindavik); IPAP and IGAR have
    // no published CTR (IGAR is tower-only), so neither should borrow one.
    IPCC: 'IPPH',
    IGCC: 'IGRV',
};

/** Positions ATC24 can report (same set Settings -> My Position offers). */
export const CLAIM_POSITIONS = ['DEL', 'GND', 'TWR', 'APP', 'CTR'];

/** Positions that own a piece of airspace, i.e. the ones Centre Mode is for. */
export const AIRSPACE_CLAIM_POSITIONS = ['TWR', 'APP', 'CTR'];

const upper = (value) => String(value == null ? '' : value).trim().toUpperCase();
const lower = (value) => String(value == null ? '' : value).trim().toLowerCase();

/**
 * Normalises one online-ATC-list entry into a claim, or null when the entry is
 * not a held position (the feed lists empty, claimable slots too: holder null).
 */
export function normaliseClaim(entry) {
    if (!entry || typeof entry !== 'object' || !entry.holder) return null;
    const airport = upper(entry.airport);
    const position = upper(entry.position);
    if (!airport || !position) return null;
    const since = Number(entry.heldSince);
    return {
        holder: String(entry.holder),
        airport,
        position,
        since: Number.isFinite(since) ? since : null,
    };
}

/**
 * Every position this ATC24 name holds right now, in the feed's own order.
 * An empty name holds nothing - a visitor's tab must never configure itself
 * from somebody else's claim.
 */
export function claimsForName(entries, name) {
    const wanted = lower(name);
    if (!wanted || !Array.isArray(entries)) return [];
    const claims = [];
    for (const entry of entries) {
        const claim = normaliseClaim(entry);
        if (!claim) continue;
        if (lower(claim.holder) !== wanted) continue;
        claims.push(claim);
    }
    return claims;
}

/** Stable identity of a claim: airport + position, uppercased. */
export function claimKey(claim) {
    if (!claim) return '';
    return `${upper(claim.airport)}|${upper(claim.position)}`;
}

export function claimKeys(claims) {
    return (Array.isArray(claims) ? claims : []).map(claimKey).filter(Boolean);
}

/**
 * The claims in `claims` that were not in `previousKeys` - the ones worth a
 * chime and a card. Comparing KEYS (not whole entries) means a `heldSince`
 * timestamp changing, or the queue behind the position moving, is not a new
 * claim; only a position actually gained is.
 */
export function newClaims(previousKeys, claims) {
    const previous = new Set((Array.isArray(previousKeys) ? previousKeys : []).map(String));
    const fresh = [];
    const seen = new Set();
    for (const claim of Array.isArray(claims) ? claims : []) {
        const key = claimKey(claim);
        if (!key || previous.has(key) || seen.has(key)) continue;
        seen.add(key);
        fresh.push(claim);
    }
    return fresh;
}

/** "IRFD|TWR" -> { airport: 'IRFD', position: 'TWR' }, or null when malformed. */
export function parseClaimKey(key) {
    const parts = String(key || '').split('|');
    if (parts.length !== 2) return null;
    const airport = upper(parts[0]);
    const position = upper(parts[1]);
    if (!airport || !position) return null;
    return { airport, position };
}

/**
 * The claims this name held on the previous poll and does NOT hold any more.
 *
 * This is the "you are no longer ATC" case: the online list is the authority on
 * a position, so a key disappearing from it means the position was given up,
 * released or taken. Keys (not whole entries) are compared for the same reason
 * newClaims() does: a heldSince timestamp moving is not a loss.
 *
 * The caller is expected to confirm a loss on two consecutive refreshes before
 * sounding anything - controllers.php can answer with an empty/partial list for
 * a moment, and a chime for that would be wrong every time.
 */
export function lostClaims(previousKeys, claims) {
    const current = new Set(claimKeys(claims));
    const seen = new Set();
    const lost = [];
    for (const key of Array.isArray(previousKeys) ? previousKeys : []) {
        const id = String(key || '');
        if (!id || current.has(id) || seen.has(id)) continue;
        seen.add(id);
        const parsed = parseClaimKey(id);
        if (parsed) lost.push(parsed);
    }
    return lost;
}

/** True when the two key lists describe the same set of positions. */
export function sameClaimKeys(a, b) {
    const left = new Set((Array.isArray(a) ? a : []).map(String));
    const right = new Set((Array.isArray(b) ? b : []).map(String));
    if (left.size !== right.size) return false;
    for (const key of left) if (!right.has(key)) return false;
    return true;
}

/**
 * The field whose airspace a station code belongs to.
 *
 *   1. the code is a field of this build (IRFD) - it is the field;
 *   2. the code is a listed centre (IOCC -> ITKO, IBCC -> IBTH, IPCC -> IPPH,
 *      IGCC -> IGRV);
 *   3. the code follows the "first two letters + CC" rule (IRCC -> IRFD,
 *      IBCC -> IBLT/IBTH) - the open field is preferred when it is one of the
 *      candidates, because that is the sector the controller is already looking
 *      at, and the first candidate otherwise so the answer is deterministic;
 *   4. nothing matches - '' , i.e. leave the open field alone.
 */
export function airspaceFieldFor(code, fields, currentStation = '') {
    const station = upper(code);
    if (!station) return '';
    const known = [...new Set((Array.isArray(fields) ? fields : []).map(upper).filter(Boolean))].sort();
    if (known.includes(station)) return station;

    const listed = upper(CENTRE_AIRSPACE_FIELDS[station]);
    if (listed) return known.includes(listed) ? listed : '';

    if (!/^I[A-Z]CC$/.test(station)) return '';
    const candidates = known.filter((field) => field.slice(0, 2) + 'CC' === station);
    if (!candidates.length) return '';
    const current = upper(currentStation);
    return candidates.includes(current) ? current : candidates[0];
}

/**
 * What the radar should be set to for one claim.
 *
 *   - station    the field to open ('', meaning "keep the one that is open")
 *   - centreMode CTR is the en-route position: Centre Mode on for it, off for a
 *                 field position, so a Tower claim does not leave a centre's
 *                 sector ring on the scope;
 *   - airspaceIcao the sector Centre Mode should work (CTR only).
 *
 * `position` is passed through even when this build has no special handling for
 * it, because Settings -> My Position takes it as the fallback the roster may
 * not list yet.
 */
export function claimRadarPlan(claim, options = {}) {
    const fields = Array.isArray(options.fields) ? options.fields : [];
    const currentStation = upper(options.currentStation);
    const code = upper(claim && claim.airport);
    const position = upper(claim && claim.position);
    const field = airspaceFieldFor(code, fields, currentStation);
    const centreMode = position === 'CTR';
    return {
        code,
        position,
        field,
        station: field,
        centreMode,
        airspaceIcao: centreMode ? (field || currentStation) : '',
        // The card says when the code could not be resolved, instead of the
        // radar looking arbitrarily moved (or not moved at all) with no reason.
        unresolved: !field,
    };
}

/**
 * "ITKO CTR" when the claim names the field directly, "IOCC CTR -> ITKO CTR"
 * when a centre code had to be resolved. This is the line the card's title is
 * built from, so a controller can see what the radar understood.
 */
export function describeClaim(claim, plan) {
    if (!claim) return '';
    const code = upper(claim.airport);
    const position = upper(claim.position);
    const field = upper(plan && plan.field);
    const own = `${code} ${position}`.trim();
    return field && field !== code ? `${own} -> ${field} ${position}`.trim() : own;
}
