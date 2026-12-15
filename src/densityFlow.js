// ATASOFT 9.1.0 - C12 density flow.
//
// When a runway is busy (default: 4 pending arrival/departure aircraft), traffic
// is held instead of piling another clearance onto the runway. The stages are
// strict:
//
//   1. ARRIVALS  approach traffic gets landing clearance;
//   2. DEPARTURES (only after no pending arrival) get takeoff clearance;
//   3. OTHERS    remaining traffic is sequenced last.
//
// With two active runways the arrivals and departures are spread over them
// (least-loaded runway), and a runway never receives a landing and a takeoff in
// the same stage plan. Ground traffic gets a hold / taxi instruction so GND can
// work the queue. One runway keeps the same strict order with no crossing.
//
// Pure data in, plan out; tools/verify-density-flow.mjs drives every case.

export const DENSITY_FLOW_DEFAULTS = Object.freeze({
    busyThreshold: 4,
    stages: ['arrivals', 'departures', 'others'],
});

function finite(value, fallback = Infinity) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function normalPhase(ac) {
    const raw = String(ac && (ac.phase || ac.kind || ac.type || '')).toLowerCase();
    if (raw.includes('arr') || raw.includes('land')) return 'arrival';
    if (raw.includes('dep') || raw.includes('takeoff')) return 'departure';
    return 'other';
}

/**
 * @param {object} input
 * @param {Array} input.aircraft [{id, callsign, phase, state, runway, etaMin,
 *        ready, emergency, landed, onRunway}]
 * @param {string[]} input.runways active runways, e.g. ['27L','27R']
 * @param {number} [input.busyThreshold]
 * @param {boolean} [input.clearancePhase] when true, arrivals are treated landed
 *        so the next stage (departures) is planned.
 */
export function planDensityFlow(input = {}) {
    const settings = { ...DENSITY_FLOW_DEFAULTS, ...(input.settings || {}) };
    const threshold = Math.max(1, finite(input.busyThreshold, settings.busyThreshold));
    const runways = (Array.isArray(input.runways) ? input.runways : [])
        .map(rwy => String(rwy || '').trim().toUpperCase()).filter(Boolean);
    const activeRunways = runways.length ? [...new Set(runways)] : ['RWY'];
    const aircraft = (Array.isArray(input.aircraft) ? input.aircraft : [])
        .filter(ac => ac && (ac.id || ac.callsign));

    // A flight that has landed or is already cleared out does not count against
    // the runway anymore.
    const activeAll = aircraft.filter(ac => !ac.landed && !ac.done && !ac.cleared);
    const pending = activeAll.filter(ac => !(input.clearancePhase && normalPhase(ac) === 'arrival'));

    const load = new Map(activeRunways.map(rwy => [rwy, { arrivals: 0, departures: 0, others: 0, total: 0 }]));
    for (const ac of pending) {
        const preferred = String(ac.runway || '').trim().toUpperCase();
        const rwy = activeRunways.includes(preferred) ? preferred : null;
        if (!rwy) continue;
        const bucket = load.get(rwy);
        bucket.total++;
        const phase = normalPhase(ac);
        if (phase === 'arrival') bucket.arrivals++;
        else if (phase === 'departure') bucket.departures++;
        else bucket.others++;
    }

    const arrivals = pending.filter(ac => normalPhase(ac) === 'arrival')
        .sort((a, b) => (Number(!!b.emergency) - Number(!!a.emergency))
            || finite(a.etaMin) - finite(b.etaMin)
            || String(a.callsign || a.id).localeCompare(String(b.callsign || b.id)));
    const departures = pending.filter(ac => normalPhase(ac) === 'departure')
        .sort((a, b) => (Number(!!b.emergency) - Number(!!a.emergency))
            || finite(a.readyAt, 0) - finite(b.readyAt, 0)
            || String(a.callsign || a.id).localeCompare(String(b.callsign || b.id)));
    const others = pending.filter(ac => normalPhase(ac) === 'other')
        .sort((a, b) => finite(a.etaMin) - finite(b.etaMin)
            || String(a.callsign || a.id).localeCompare(String(b.callsign || b.id)));

    const pendingRunwayCount = activeAll.length;
    const busy = input.forceBusy === true || pendingRunwayCount >= threshold;
    const singleRunway = activeRunways.length === 1;
    const sequence = [];
    const gndHelp = [];
    const usedRunwayThisStage = new Map();
    const stageCount = new Map();

    const callSign = ac => String(ac.callsign || ac.id);
    const isGround = ac => {
        const state = String(ac.state || '').toLowerCase();
        return ac.ground === true || ac.isOnGround === true || state === 'ground';
    };
    const preferredRunway = ac => {
        const preferred = String(ac.runway || '').trim().toUpperCase();
        return activeRunways.includes(preferred) ? preferred : null;
    };
    const leastLoadedRunway = (phase) => {
        // Two runways: keep one stream per runway in this stage. If one runway
        // already took an arrival, the next arrival uses the free runway; a
        // departure goes to a runway not used by a landing in this stage.
        const sorted = [...activeRunways].sort((a, b) => {
            const la = load.get(a), lb = load.get(b);
            const primaryA = phase === 'arrival' ? la.arrivals : phase === 'departure' ? la.departures : la.others;
            const primaryB = phase === 'arrival' ? lb.arrivals : phase === 'departure' ? lb.departures : lb.others;
            if (primaryA !== primaryB) return primaryA - primaryB;
            const totalA = stageCount.get(a) || 0;
            const totalB = stageCount.get(b) || 0;
            if (totalA !== totalB) return totalA - totalB;
            return a.localeCompare(b);
        });
        // Avoid mixing a landing and a departure on one runway in one stage.
        let pick = sorted[0];
        if (!singleRunway) {
            const conflicts = (rwy) => {
                const used = usedRunwayThisStage.get(rwy) || '';
                return (phase === 'departure' && used === 'arrival') || (phase === 'arrival' && used === 'departure');
            };
            if (conflicts(pick)) {
                const other = sorted.find(rwy => rwy !== pick && !conflicts(rwy));
                if (other) pick = other;
            }
        }
        usedRunwayThisStage.set(pick, phase);
        stageCount.set(pick, (stageCount.get(pick) || 0) + 1);
        return pick;
    };

    let stage = busy ? 'arrivals' : 'normal';

    // Stage 1: arrivals always land. If there are no arrivals, go to stage 3
    // (departures) directly; "other" traffic is last.
    const place = (list, phase, action, runwayResolver) => {
        for (const ac of list) {
            const runway = runwayResolver(ac);
            const ground = isGround(ac);
            if (busy && phase === 'departure' && arrivals.length > 0 && !input.clearancePhase) {
                // Arrivals are still in the sequence: hold the departure.
                sequence.push({
                    id: ac.id, callsign: callSign(ac), phase, action: ground ? 'hold_ground' : 'hold_air',
                    runway, reason: 'arrivals in progress',
                });
                if (ground) gndHelp.push({ id: ac.id, callsign: callSign(ac), action: 'hold_position', text: `GND: hold ${callSign(ac)} at the holding point RWY ${runway}, expect departure after arrivals.` });
            } else {
                sequence.push({ id: ac.id, callsign: callSign(ac), phase, action, runway, reason: busy ? `density flow ${stage}` : 'normal flow' });
                if (ground && phase === 'departure') gndHelp.push({ id: ac.id, callsign: callSign(ac), action: 'taxi_hold', text: `GND: taxi ${callSign(ac)} to holding point RWY ${runway}, expect departure in sequence.` });
                if (ground && phase === 'arrival') gndHelp.push({ id: ac.id, callsign: callSign(ac), action: 'taxi_gate', text: `GND: ${callSign(ac)} vacated RWY ${runway}, taxi to stand.` });
            }
        }
    };

    const arrivalRunway = ac => preferredRunway(ac) || leastLoadedRunway('arrival');
    const departureRunway = ac => preferredRunway(ac) || leastLoadedRunway('departure');
    const otherRunway = ac => preferredRunway(ac) || leastLoadedRunway('other');

    if (arrivals.length) place(arrivals, 'arrival', 'land', arrivalRunway);
    if (departures.length) place(departures, 'departure', 'takeoff', departureRunway);

    // Stage 3: "other" traffic is last. While busy, it is held in the air or on
    // the ground until arrivals and departures have gone; after the clearance
    // phase it is directed to land (or taxi) on the free runway.
    if (others.length) {
        const afterClearance = arrivals.length === 0 && departures.length === 0;
        for (const ac of others) {
            const runway = otherRunway(ac);
            const ground = isGround(ac);
            if (busy && !afterClearance) {
                sequence.push({
                    id: ac.id, callsign: callSign(ac), phase: 'other', action: ground ? 'hold_ground' : 'hold_air',
                    runway, reason: 'after arrivals and departures',
                });
                if (ground) gndHelp.push({ id: ac.id, callsign: callSign(ac), action: 'hold_position', text: `GND: hold ${callSign(ac)} short of RWY ${runway}; flow is busy.` });
            } else {
                const action = ground ? 'taxi' : 'land';
                sequence.push({ id: ac.id, callsign: callSign(ac), phase: 'other', action, runway, reason: 'sequence complete' });
                if (ground) gndHelp.push({ id: ac.id, callsign: callSign(ac), action: 'taxi_hold', text: `GND: taxi ${callSign(ac)} to RWY ${runway}.` });
            }
        }
    }

    const runwayLoad = {};
    for (const [rwy, counts] of load) runwayLoad[rwy] = counts;
    let stageLabel = 'normal';
    if (busy) stageLabel = arrivals.length && !input.clearancePhase ? 'arrivals' : (departures.length ? 'departures' : 'others');

    return {
        busy,
        threshold,
        singleRunway,
        stage: stageLabel,
        activeRunways,
        runwayLoad,
        sequence,
        gndHelp,
        summary: busy
            ? `Density flow ${stageLabel}: ${arrivals.length} arrival(s), ${departures.length} departure(s), ${others.length} other(s) on ${activeRunways.join(', ')}.`
            : 'Normal flow.',
    };
}
