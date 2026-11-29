// ATASOFT: "a plan was just filed to the airport you are working" - and now
// also "a plan was just filed OUT of it".
//
// WHY THIS EXISTS
// ---------------
// The scope already reports aircraft that are ON the picture: an entry, an exit,
// a cone, a handoff. A flight plan is the one event that arrives before there is
// anything to draw - a pilot files while still on the ground at the other end of
// the network, and the controller at the destination only finds out if somebody
// refreshes the Arrivals board. The reported case: "an aircraft took off and its
// destination is my airport - nothing told me". The mirror case is a departure
// filed out of the controller's own field: the Tower/Ground/Centre working it
// wants that strip too, not just the arrivals.
//
// The source is AWDEV's own per-airport filed lists (airport-flights.php
// type=arr / type=dep, cached by src/airportFlights.js), which list a plan
// whether or not the pilot is flying yet. So a plan that appears there and names
// the field this controller holds CTR, TWR or GND at is announced once, with a
// card and its own tone.
//
// RULES THAT KEEP IT QUIET (the reason this is a module, not five lines in main.js)
// --------------------------------------------------------------------------------
//   - The FIRST snapshot of a field SEEDS silently: opening an airport (or
//     claiming a position) must not fire a card for every plan already on its
//     board. That is also why an unfetched list does not end the seeding state -
//     a switch to a field whose list has not landed yet would otherwise announce
//     the whole board a second later (context.complete === false, below);
//   - a plan is identified by field + callsign + departure + arrival + filedAt,
//     so the same entry re-read from the cache (or re-listed after a failed
//     fetch) never alerts twice, while a genuine RE-FILE - same callsign, same
//     route, new filedAt - is a new event and does alert;
//   - only a plan whose arrival is a field this controller works is passed in at
//     all (main.js filters); nothing here guesses about a plan that names
//     somebody else's airport;
//   - the seen set is bounded, so a long session cannot grow it without limit;
//   - no DOM and no globals at import time, so tools/verify-fpl-alerts.mjs can
//     drive every rule in Node.

/**
 * The positions that are told about a filed arrival or departure.
 *
 * APP is deliberately absent: an approach controller gets the aircraft on the
 * final (src/approachAlerts.js), not on the filing. CTR, TWR and GND are the
 * positions whose airport this is - arrivals coming to it, departures leaving it.
 */
export const FPL_ALERT_POSITIONS = new Set(['CTR', 'TWR', 'GND']);

/** The callsign a strip shows: the filed one first, then the game handle. */
function callsignOf(plan) {
    if (!plan || typeof plan !== 'object') return '';
    for (const value of [plan.callsign, plan.realcallsign, plan.robloxName]) {
        const text = String(value == null ? '' : value).trim();
        if (text) return text;
    }
    return '';
}

/**
 * Identity of one filed plan at one field.
 *
 * Everything that makes it a different event is in here, and nothing that does
 * not: the same plan read from the 6-second cache must hash the same, which is
 * why the volatile fields (route text, aircraft type) stay out.
 */
export function fplPlanKey(plan, field) {
    const callsign = callsignOf(plan).toLowerCase();
    if (!callsign) return '';
    const filedAt = Number(plan && plan.filedAt);
    const stamp = Number.isFinite(filedAt) && filedAt > 0 ? Math.round(filedAt) : 0;
    const dep = String((plan && plan.departing) || '').trim().toUpperCase();
    const arr = String((plan && plan.arriving) || '').trim().toUpperCase();
    return `${String(field || '').trim().toUpperCase()}|${callsign}|${dep}|${arr}|${stamp}`;
}

/** `14:07` in the controller's own timezone. */
function clockText(at) {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A filed level as `FL040`; anything that is not a number is passed through. */
function levelText(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    const digits = text.replace(/^FL/i, '').trim();
    return /^\d+$/.test(digits) ? `FL${digits.padStart(3, '0')}` : text;
}

/**
 * One line for the card: "United-1169 - IPPH -> IRFD · Boeing 787 · FL040 ·
 * filed 14:23". English and short, like every other alert on the scope; the
 * callsign leads because that is what a controller matches against the board.
 */
export function describeFiledArrival(plan) {
    const callsign = callsignOf(plan);
    if (!callsign) return '';
    const dep = String((plan && plan.departing) || '').trim().toUpperCase();
    const arr = String((plan && plan.arriving) || '').trim().toUpperCase();
    const route = dep && arr ? `${dep} \u2192 ${arr}` : (arr || dep || 'route not filed');

    const bits = [route];
    const type = String((plan && plan.aircraft) || '').trim();
    if (type) bits.push(type);
    const level = levelText(plan && plan.flightlevel);
    if (level) bits.push(level);
    const filedAt = Number(plan && plan.filedAt);
    const filed = Number.isFinite(filedAt) && filedAt > 0 ? clockText(filedAt) : '';
    if (filed) bits.push(`filed ${filed}`);

    return `${callsign} - ${bits.join(' \u00b7 ')}`;
}

/**
 * The detail line(s) for a batch: one line per plan, three at most, then
 * "+N more" - a busy evening must not turn one card into a wall of text.
 */
export function summariseFiledArrivals(plans, options = {}) {
    const list = (Array.isArray(plans) ? plans : []).filter(Boolean);
    const limit = Number.isFinite(options.limit) ? Math.max(1, options.limit) : 3;
    const shown = list.slice(0, limit).map(describeFiledArrival).filter(Boolean);
    const extra = list.length - shown.length;
    const text = shown.join('\n');
    return extra > 0 ? `${text}\n+${extra} more` : text;
}

/**
 * One line for a filed DEPARTURE: "United-1169 - IRFD \u2192 ITKO ..." - the
 * same shape as an arrival, because it is the same strip travelling the other
 * way. The route leads with the controller's own field so a departure board
 * reads naturally.
 */
export function describeFiledDeparture(plan) {
    const callsign = callsignOf(plan);
    if (!callsign) return '';
    const dep = String((plan && plan.departing) || '').trim().toUpperCase();
    const arr = String((plan && plan.arriving) || '').trim().toUpperCase();
    const route = dep && arr ? `${dep} \u2192 ${arr}` : (dep || arr || 'route not filed');

    const bits = [route];
    const type = String((plan && plan.aircraft) || '').trim();
    if (type) bits.push(type);
    const level = levelText(plan && plan.flightlevel);
    if (level) bits.push(level);
    const filedAt = Number(plan && plan.filedAt);
    const filed = Number.isFinite(filedAt) && filedAt > 0 ? clockText(filedAt) : '';
    if (filed) bits.push(`filed ${filed}`);

    return `${callsign} - ${bits.join(' \u00b7 ')}`;
}

export function summariseFiledDepartures(plans, options = {}) {
    const list = (Array.isArray(plans) ? plans : []).filter(Boolean);
    const limit = Number.isFinite(options.limit) ? Math.max(1, options.limit) : 3;
    const shown = list.slice(0, limit).map(describeFiledDeparture).filter(Boolean);
    const extra = list.length - shown.length;
    const text = shown.join('\n');
    return extra > 0 ? `${text}\n+${extra} more` : text;
}

/**
 * Guards one filed-plan entry against the wrong airport's card.
 *
 * The dep/arr lists are fetched per field, so an entry SHOULD already belong
 * to its field - but the reported fault is an IRFD card while IPPH is open.
 * When the plan's own endpoint (arriving for an arrival entry, departing for
 * a departure entry) resolves, through `resolve`, to a field this build knows
 * that is NOT the entry's field, the entry is somebody else's strip and is
 * dropped. An endpoint that resolves to nothing stays "no evidence" and is
 * kept: an unresolvable destination must never silence a strip the way a
 * wrong one must never sound it.
 *
 * @param {{ field: string, plan: object }} entry
 * @param {'arr'|'dep'} kind
 * @param {(value: string) => string} resolve  filed code/name -> field or ''
 */
export function entryMatchesField(entry, kind, resolve) {
    const field = String((entry && entry.field) || '').trim().toUpperCase();
    const plan = (entry && entry.plan) || null;
    if (!field || !plan) return false;
    const endpoint = kind === 'dep' ? plan.departing : plan.arriving;
    if (typeof resolve !== 'function') return true;
    let resolved = '';
    try {
        resolved = String(resolve(endpoint) || '').trim().toUpperCase();
    } catch (_) {
        resolved = '';
    }
    if (!resolved) return true;
    return resolved === field;
}

/**
 * Tracks which filed arrivals have already been announced.
 *
 * @param {object} [options] { maxSeen }
 * @returns {{ update: Function, reset: Function, signature: Function,
 *             isSeeding: Function, snapshot: Function }}
 */
export function createFplWatcher(options = {}) {
    const maxSeen = Number.isFinite(options.maxSeen) ? Math.max(1, Math.floor(options.maxSeen)) : 500;

    let signature = '';
    let seeding = true;
    /** @type {Set<string>} */
    let seen = new Set();

    function reseed() {
        seen = new Set();
        seeding = true;
    }

    function trim() {
        if (seen.size <= maxSeen) return;
        // Sets keep insertion order, so the newest identities are the tail.
        seen = new Set([...seen].slice(-maxSeen));
    }

    return {
        /**
         * One poll.
         *
         * @param {Array<{ field: string, plan: object }>} entries  filed arrivals
         *        for the fields this controller works
         * @param {object} [context] { signature, complete }
         *        `signature` identifies the watched field set (a new one re-seeds
         *        quietly); `complete === false` means at least one watched field
         *        has no snapshot yet, so the run stays in the seeding state.
         * @returns {Array<{ field: string, plan: object, key: string }>} the plans
         *          that appeared for the first time
         */
        update(entries, context = {}) {
            const next = String(context.signature || '');
            if (next !== signature) {
                signature = next;
                reseed();
            }

            const fresh = [];
            for (const entry of Array.isArray(entries) ? entries : []) {
                const plan = entry && entry.plan;
                const key = fplPlanKey(plan, entry && entry.field);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                if (!seeding) {
                    fresh.push({ field: String(entry.field || '').toUpperCase(), plan, key });
                }
            }

            if (context.complete !== false) seeding = false;
            trim();
            return fresh;
        },

        /** Forget everything - the next update seeds silently again. */
        reset() {
            signature = '';
            reseed();
        },

        /** The field set the last update ran for (diagnostics/tests). */
        signature() {
            return signature;
        },

        /** True until the first complete snapshot has been absorbed. */
        isSeeding() {
            return seeding;
        },

        /** The identities already announced - diagnostics/tests only. */
        snapshot() {
            return new Set(seen);
        },
    };
}
