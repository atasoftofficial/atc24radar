// Toast feature module: station alerts, handoff cards, announcements and sound card extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import RunwayThresholds from '../src/data/RunwayThresholds.js?v=444292522';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=444292522';
import { SCOPE_ALERT_DEFAULT_RADIUS_NM, SCOPE_ASSUMED_POSITION, SCOPE_MANUAL_POSITIONS, createAirspaceWatcher, loadScopeAlertSettings, saveScopeAlertSettings, pickOutboundField, positionsHeldForField, staffedPositionsAt, dutyPositionsFor, resolveScopePositions, playScopeChime, unlockScopeAudio, setChimeListener, centreCodeForField } from './scopeAlerts.js?v=444292522';
import { createSoundLog, renderSoundLogPanel, describeSound } from './soundLog.js?v=444292522';
import { createApproachWatcher, arrivalsForFields } from './approachAlerts.js?v=444292522';
import { buildHandoffRows, handoffRowKey, isHandoffRowActive } from './handoffPanel.js?v=444292522';
import { spokenCallsign } from './callsignSpeech.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { refreshAirportFlights, filedPlansFor, filedListFor } from './airportFlights.js?v=444292522';
import { createFplWatcher, summariseFiledArrivals, summariseFiledDepartures, entryMatchesField, FPL_ALERT_POSITIONS } from './fplAlerts.js?v=444292522';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=444292522';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal } from './voice.js?v=444292522';
import { planDensityFlow } from './densityFlow.js?v=444292522';
import { localAtcName, scopeAtcName, scopeCallsignsFor, scopeDutyAt, scopeRosterKnown } from './badge.js?v=444292522';
import { approachCardTitle, approachLinesForStation, describeApproachGroup, fplWatchFields, frequencyFor, getWorldUnitsPerPixel, postGoAround, routePreviewDeps } from './radarCore.js?v=444292522';
import { aircraftPointInMyAirspace, filedAirportCode, getAirportWind } from './panel.js?v=444292522';
import { atcFieldFor, atcText } from './drawer.js?v=444292522';

export function showSoundCard(kind, detail) {
    const title = ctx.SOUND_CARD_TITLES[kind];
    if (!title) return;
    ctx.scopeToasts.show({
        kind,
        title,
        detail: detail ? String(detail) : describeSound(kind),
    });
}

export function announceEvent(kind, title, detail, chime, tone = kind, options = {}) {
    const sound = !!chime;
    if (!ctx.scopeAlertSettings.toasts && !sound) return null;
    const id = ctx.scopeToasts.show({ kind, title, detail });
    if (sound) playScopeChime(tone, `${title}: ${detail}`);
    // Every card gets the robot voice by default. Airspace already has its
    // dedicated quieter announcement and ATIS reads the full report, so those
    // callers pass { spoken: false } and are not read twice.
    if (options.spoken !== false) announceNotice(kind, title, detail);
    return id;
}

export function reconcileTrafficCards() {
    try {
        const conflicts = getActiveTrafficConflicts();
        const active = new Set();
        for (const conflict of conflicts) {
            if (!conflict || !conflict.key) continue;
            active.add(conflict.key);
            if (ctx.trafficCardsClosed.has(conflict.key)) continue;
            const id = ctx.trafficCards.get(conflict.key);
            if (id === undefined) {
                const cardId = ctx.scopeToasts.show({
                    kind: 'traffic',
                    title: conflict.title,
                    detail: conflict.detail,
                    sticky: true,
                    onDismiss: () => ctx.trafficCardsClosed.add(conflict.key),
                });
                if (cardId !== null && cardId !== undefined) {
                    ctx.trafficCards.set(conflict.key, cardId);
                    // A conflict card is a notification too: read the pair and
                    // its distance, not just the periodic nudge tone.
                    let spokenCard = `${conflict.title}. ${conflict.detail}`;
                    for (const name of conflict.names || []) {
                        if (name) spokenCard = spokenCard.split(name).join(spokenCallsign(name));
                    }
                    announceTraffic(spokenCard, conflict.key);
                }
            } else {
                ctx.scopeToasts.update(id, { title: conflict.title, detail: conflict.detail });
            }
        }
        // The pair separated (or the alert list was reset): the card goes with it.
        for (const key of [...ctx.trafficCards.keys()]) {
            if (active.has(key)) continue;
            ctx.scopeToasts.dismiss(ctx.trafficCards.get(key));
            ctx.trafficCards.delete(key);
        }
        // ...and a closed card is forgotten once its conflict is over, so the
        // same pair conflicting again later is announced again.
        for (const key of [...ctx.trafficCardsClosed]) {
            if (!active.has(key)) ctx.trafficCardsClosed.delete(key);
        }
    } catch (error) {
        console.error('Traffic card error:', error);
    }
}

export function reconcileCentreAdviceCards() {
    try {
        if (!isCentreModeEnabled()) {
            for (const id of ctx.centreAdviceCards.values()) ctx.scopeToasts.dismiss(id);
            ctx.centreAdviceCards.clear();
            ctx.centreAdviceClosed.clear();
            return;
        }
        const adviceList = getCentreAdviceSummaries();
        const active = new Set();
        for (const advice of adviceList) {
            if (!advice || !advice.key) continue;
            active.add(advice.key);
            if (ctx.centreAdviceClosed.has(advice.key)) continue;
            const id = ctx.centreAdviceCards.get(advice.key);
            if (id === undefined) {
                const cardId = ctx.scopeToasts.show({
                    kind: 'traffic',
                    title: advice.title,
                    detail: advice.detail,
                    sticky: true,
                    onDismiss: () => ctx.centreAdviceClosed.add(advice.key),
                });
                if (cardId !== null && cardId !== undefined) {
                    ctx.centreAdviceCards.set(advice.key, cardId);
                    // Every new advice card is spoken; the Notifications ->
                    // Traffic row is the switch for the whole category.
                    announceTraffic(advice.text, advice.key);
                }
            } else {
                ctx.scopeToasts.update(id, { title: advice.title, detail: advice.detail });
            }
        }
        for (const key of [...ctx.centreAdviceCards.keys()]) {
            if (active.has(key)) continue;
            ctx.scopeToasts.dismiss(ctx.centreAdviceCards.get(key));
            ctx.centreAdviceCards.delete(key);
        }
        for (const key of [...ctx.centreAdviceClosed]) {
            if (!active.has(key)) ctx.centreAdviceClosed.delete(key);
        }
    } catch (error) {
        console.error('Centre advice card error:', error);
    }
}

export function clearStationAlertCards() {
    for (const id of ctx.trafficCards.values()) ctx.scopeToasts.dismiss(id);
    ctx.trafficCards.clear();
    ctx.trafficCardsClosed.clear();
    for (const id of ctx.centreAdviceCards.values()) ctx.scopeToasts.dismiss(id);
    ctx.centreAdviceCards.clear();
    ctx.centreAdviceClosed.clear();
    ctx.scopeToasts.clear();
    ctx.scopeMarks.clear();
}

export function announceDutyCoverage(station, duty) {
    const field = String(station || '').trim().toUpperCase();
    const acting = Array.isArray(duty && duty.acting)
        ? duty.acting.map(position => String(position || '').toUpperCase()).filter(Boolean)
        : [];
    if (!field || !acting.length) {
        ctx.lastCoverageSignature = '';
        return;
    }
    const name = scopeAtcName().toLowerCase();
    if (!name) return;
    const sorted = [...new Set(acting)].sort();
    const signature = `${name}|${field}|${sorted.join(',')}`;
    if (signature === ctx.lastCoverageSignature) return;

    const hasTower = sorted.includes('TWR');
    const hasApproach = sorted.includes('APP');
    const hasGround = sorted.includes('GND');
    let title = '';
    let detail = '';
    if (hasTower && hasApproach && hasGround) {
        title = `Tower, Approach and Ground offline - you have the field - ${field}`;
        detail = `${field}: Tower, Approach and Ground are offline. Keep the finals, clear the landing and taxi the traffic after it vacates.`;
    } else if (hasTower && hasApproach) {
        title = `Tower and Approach offline - finals and landing are yours - ${field}`;
        detail = `${field}: Tower and Approach are offline. Keep the finals and clear the landing.`;
    } else if (hasTower && hasGround) {
        title = `Tower and Ground offline - you have the field - ${field}`;
        detail = `${field}: Tower and Ground are offline. Keep the arrivals, clear the landing and taxi the traffic after it vacates.`;
    } else if (hasTower) {
        // Approach is staffed: only the landing is this controller's job. Do
        // not tell a CTR to work finals somebody else is already working.
        title = `Tower offline - landing is yours - ${field}`;
        detail = `${field}: Tower is offline. Clear the landing; Approach is staffed.`;
    } else if (hasGround) {
        title = `Ground offline - taxi is yours - ${field}`;
        detail = `${field}: Ground is offline. Taxi the landing traffic after it vacates the runway.`;
    } else if (hasApproach) {
        title = `Approach offline - finals are yours - ${field}`;
        detail = `${field}: Approach is offline. Keep the arrivals and the finals.`;
    } else {
        return;
    }
    const cardId = announceEvent('handoff', title, detail, ctx.scopeAlertSettings.airspaceChime, 'handoff');
    // If both cards and sound are off there is nothing to remember: enabling
    // them later should still produce the warning instead of being suppressed
    // by a signature from a silent poll.
    if (cardId !== null && cardId !== undefined) ctx.lastCoverageSignature = signature;
}

export function updateApproachAlerts(data) {
    try {
        const station = ctx.airportSelector ? String(ctx.airportSelector.value || '') : '';
        if (station !== ctx.approachStation) {
            // A different field is a different set of finals: re-arm quietly so
            // the traffic already on final there is not announced as a wave.
            ctx.approachStation = station;
            ctx.approachWatcher.reset();
        }
        // The handoff panel follows the feed on every poll: a station switch
        // clears it, and existing rows are rebuilt against the current duty and
        // frequency table before any new card can add to them.
        if (ctx.handoffPanelStation !== station) {
            clearHandoffPanel();
            ctx.handoffPanelStation = station;
        }
        refreshHandoffPanel(data);
        const duty = station ? scopeDutyAt(station) : { positions: [], acting: [] };
        const positions = duty.positions;
        // Explain the extra work taken on before the first arrival calls: a CTR
        // covering an offline Tower/Ground, or a TWR covering Ground.
        announceDutyCoverage(station, duty);
        const canWatch = positions.some(position => ctx.APPROACH_WATCH_POSITIONS.has(position));
        const wanted = ctx.scopeAlertSettings.toasts || ctx.scopeAlertSettings.airspaceChime;
        ctx.approachWatcher.setActive(!!station && canWatch && wanted);
        if (!station || !canWatch || !wanted || !data) return;

        const lines = approachLinesForStation(station);
        // Only the aircraft actually arriving here: a plan that names another
        // field of this build is somebody else's arrival, however close to our
        // final it happens to fly. Aircraft without a resolvable plan are kept
        // (see arrivalsForFields - "no plan" is not evidence).
        const arrivals = arrivalsForFields(data, lines.map(entry => entry.icao), filedAirportCode);
        const events = ctx.approachWatcher.update(arrivals, lines);
        const handsOff = positions.some(position => ctx.APPROACH_HANDOFF_POSITIONS.has(position));

        const groups = new Map();
        const collect = (kind, list) => {
            if (!list || !list.length) return;
            // Never name a Tower/Ground frequency from an unread or stale
            // roster. The coverage card fires once the roster is fresh again;
            // a wrong "contact Tower" is worse than a delayed handoff card.
            if (kind === 'handoff' && !scopeRosterKnown()) return;
            // A TWR position only hears the touchdown on its own runway.
            if (kind !== 'landed' && !handsOff) return;
            for (const event of list) {
                if (!aircraftPointInMyAirspace(data && data[event.id])) continue;
                const key = `${kind}|${event.icao} ${event.rwy}`;
                if (!groups.has(key)) groups.set(key, { kind, icao: event.icao, rwy: event.rwy, items: [] });
                groups.get(key).items.push(event);
            }
        };
        collect('cone', events.cone);
        collect('approach', events.established);
        collect('handoff', events.handoff);
        collect('landed', events.landed);

        for (const group of groups.values()) {
            const callsigns = scopeCallsignsFor(data, group.items.map(item => item.id));
            group.items.forEach((item, index) => { item.callsign = callsigns[index] || item.id; });
            const title = approachCardTitle(group, duty);
            const detail = describeApproachGroup(group, duty);
            announceEvent(group.kind, title, detail, ctx.scopeAlertSettings.airspaceChime);
            if (group.kind === 'handoff') {
                const info = (ctx.airportInfo && ctx.airportInfo[group.icao]) || airportInfo[group.icao];
                pushHandoffPanel(buildHandoffRows('approach', group.items, group.icao, duty, info, Date.now()), data);
            }
        }

        // A go-around is not a normal arrival stage: it must reach TWR, APP and
        // CTR even when the Centre Mode route is off (a TWR has no route). The
        // reason is attached here from the live runway occupancy, or from the
        // route advisory when one exists, so the card and the voice say WHY.
        const goArounds = (Array.isArray(events.goAround) ? events.goAround : [])
            .filter(event => aircraftPointInMyAirspace(data && data[event.id]));
        if (goArounds.length && positions.some(position => ctx.GO_AROUND_POSITIONS.has(position))) {
            const occupancy = getRunwayOccupancy();
            const grouped = new Map();
            for (const event of goArounds) {
                const key = `${event.icao}|${event.rwy}`;
                if (!grouped.has(key)) grouped.set(key, { icao: event.icao, rwy: event.rwy, items: [] });
                grouped.get(key).items.push(event);
            }
            for (const group of grouped.values()) {
                const callsigns = scopeCallsignsFor(data, group.items.map(item => item.id));
                const reasons = group.items.map((item, index) => {
                    let reason = '';
                    try {
                        const briefing = getArrivalBriefing(item.id);
                        if (briefing && briefing.goAround) reason = briefing.goAround;
                    } catch (_) { /* the occupancy fallback below is enough */ }
                    if (!reason) {
                        const occ = occupancy.find(row => row.icao === item.icao
                            && row.rwy === item.rwy
                            && (row.ids || []).some(id => id !== item.id));
                        const others = occ ? occ.ids.filter(id => id !== item.id) : [];
                        reason = others.length
                            ? `RWY ${item.rwy} occupied by ${scopeCallsignsFor(data, others).join(', ')}`
                            : `climbed away from the ${item.rwy} final`;
                    }
                    return `${callsigns[index] || item.id} going around RWY ${item.rwy} - ${reason}`;
                });
                announceEvent(
                    'goaround',
                    `GO AROUND - ${group.icao} ${group.rwy}`,
                    reasons.join(' \u00b7 '),
                    ctx.scopeAlertSettings.airspaceChime,
                    'handoff',
                );
                group.items.forEach((item, index) => {
                    const info = data && data[item.id];
                    const plan = info && info.flightPlan;
                    postGoAround(
                        group.icao,
                        group.rwy,
                        callsigns[index] || item.id,
                        (plan && (plan.aircraft || plan.type)) || (info && info.aircraftType) || '',
                    );
                });
            }
        }
    } catch (error) {
        console.error('Approach alert error:', error);
    }
}

export function renderHandoffPanel() {
    if (typeof document === 'undefined' || !document.body) return;
    let panel = document.getElementById('handoff-panel');
    if (!ctx.handoffPanelRows.length) {
        if (panel) panel.style.display = 'none';
        return;
    }
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'handoff-panel';
        panel.className = 'handoff-panel';
        document.body.appendChild(panel);
        panel.addEventListener('click', (event) => {
            if (event.target && event.target.id === 'handoff-panel-clear') {
                ctx.handoffPanelSources = new Map();
                ctx.handoffPanelRows.length = 0;
                renderHandoffPanel();
            }
        });
    }
    panel.style.display = 'block';
    panel.innerHTML = `<div class="handoff-panel-head"><span>HANDOFF PANEL</span><button id="handoff-panel-clear" type="button">Clear</button></div>
        <table class="handoff-panel-table"><thead><tr><th>Aircraft</th><th>Sector</th><th>From</th><th>To</th></tr></thead><tbody>${
        ctx.handoffPanelRows.map(row => `<tr title="${ctx.escapeHandoffText(row.reason)}${row.runway ? ` RWY ${ctx.escapeHandoffText(row.runway)}` : ''}"><td>${ctx.escapeHandoffText(row.callsign)}</td><td>${ctx.escapeHandoffText(row.sector)}</td><td>${ctx.escapeHandoffText(row.from)}</td><td>${ctx.escapeHandoffText(row.to)}</td></tr>`).join('')
    }</tbody></table>`;
}

function handoffSourceMap() {
    if (!(ctx.handoffPanelSources instanceof Map)) ctx.handoffPanelSources = new Map();
    return ctx.handoffPanelSources;
}

// Rebuild every row from its source so the target frequency, source duty and
// sector text always reflect the current roster and frequency table.
function publishHandoffSources(data) {
    const sources = handoffSourceMap();
    const rows = [];
    for (const [key, source] of [...sources.entries()]) {
        const station = source.station;
        const duty = station ? scopeDutyAt(station) : { positions: [], acting: [] };
        const info = (ctx.airportInfo && ctx.airportInfo[station]) || airportInfo[station];
        const fresh = buildHandoffRows(source.kind, [source.item], station, duty, info, source.at)[0];
        if (!fresh || (data && !isHandoffRowActive(fresh, data))) {
            sources.delete(key);
            continue;
        }
        rows.push(fresh);
    }
    rows.sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.callsign).localeCompare(String(b.callsign)));
    ctx.handoffPanelRows.length = 0;
    for (const row of rows.slice(0, 8)) ctx.handoffPanelRows.push(row);
    renderHandoffPanel();
}

/** Wipe the panel (station switch / no station). */
export function clearHandoffPanel() {
    ctx.handoffPanelSources = new Map();
    if (Array.isArray(ctx.handoffPanelRows)) ctx.handoffPanelRows.length = 0;
    renderHandoffPanel();
}

/** Per-poll refresh: drop aircraft that are gone or parked, refresh frequencies. */
export function refreshHandoffPanel(data) {
    if (!(ctx.handoffPanelSources instanceof Map)) return;
    publishHandoffSources(data);
}

export function pushHandoffPanel(rows, data) {
    if (!Array.isArray(rows) || !rows.length) return;
    const sources = handoffSourceMap();
    for (const row of rows) {
        if (!row) continue;
        const key = handoffRowKey(row);
        if (data && !isHandoffRowActive(row, data)) continue;
        const existing = sources.get(key);
        sources.set(key, {
            kind: row.kind,
            item: {
                id: row.aircraftId || row.callsign,
                callsign: row.callsign,
                rwy: row.runway || '',
            },
            station: row.station || ctx.handoffPanelStation || '',
            at: existing ? existing.at : (row.at || Date.now()),
        });
    }
    publishHandoffSources(data);
}

export function handoffCardTitle(kind, station, duty) {
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const positions = duty && Array.isArray(duty.positions) ? duty.positions : [];
    if (kind === 'tower') {
        if (acting.includes('TWR')) return `Tower offline - departure - ${station}`;
        if (positions.includes('TWR')) return `Departure ready - ${station}`;
        return `Handoff to Tower - ${station}`;
    }
    if (kind === 'ground') {
        return acting.includes('GND')
            ? `Ground offline - taxi - ${station}`
            : `Handoff to Ground - ${station}`;
    }
    return `Handoff to Centre - ${station}`;
}

export function describeHandoffGroup(kind, items, station, duty) {
    const target = kind === 'tower' ? 'TWR' : (kind === 'ground' ? 'GND' : 'CTR');
    const freq = frequencyFor(station, target);
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const shown = items.slice(0, 3).map((item) => {
        const callsign = item.callsign || item.id;
        const tower = freq ? ` ${freq}` : '';
        if (kind === 'tower') {
            const nm = Number(item.distanceNM);
            const where = Number.isFinite(nm) ? ` (${nm.toFixed(1)} NM from the threshold)` : '';
            const ownsTower = duty && Array.isArray(duty.positions) && duty.positions.includes('TWR');
            const action = acting.includes('TWR')
                ? 'Tower is offline, the departure is yours'
                : (ownsTower ? 'departure is ready for Tower' : `advise contact Tower${tower}`);
            return `${callsign} stopped at the ${item.rwy} holding point${where} - ${action}`;
        }
        if (kind === 'ground') {
            const action = acting.includes('GND')
                ? 'Ground is offline, the taxi is yours'
                : `advise contact Ground${tower}`;
            return `${callsign} vacated ${item.rwy} - ${action}`;
        }
        const altitude = Number(item.altitude);
        const level = Number.isFinite(altitude) ? ` through ${Math.round(altitude).toLocaleString('en-US')} ft` : '';
        return `${callsign} airborne${level} - advise contact Centre${tower}`;
    });
    const extra = items.length - shown.length;
    return shown.join(' \u00b7 ') + (extra > 0 ? ` \u00b7 +${extra} more` : '');
}

export function updateRunwayChangeAlert(data) {
    try {
        const station = ctx.airportSelector ? String(ctx.airportSelector.value || '').toUpperCase() : '';
        if (!station) return;
        const wind = getAirportWind(station);
        let atis = null;
        try {
            const published = getPublishedAtisFor(station);
            atis = published ? (parsePublishedAtis(published) || published) : null;
        } catch (_) { /* no ATIS is fine: the wind still decides */ }
        const queue = Object.entries(data || {})
            .filter(([, ac]) => ac && ac.position && aircraftPointInMyAirspace(ac))
            .map(([id, ac]) => ({ id, position: ac.position, alt: ac.altitude ?? 0 }));
        const event = ctx.runwayChangeWatcher.update({
            airport: station,
            wind: wind ? { dir: wind.dir, spd: wind.spd } : null,
            airportInfoEntry: airportInfo[station],
            thresholds: RunwayThresholds,
            atis,
            queue,
        });
        if (!event || !event.text) return;
        window.__atasoftRunwayChange = event;
        announceNotice('surface', 'RUNWAY CHANGE', event.text);
        ctx.shiftTracker.recordEvent({ type: 'RUNWAY', title: event.text });
    } catch (error) {
        console.error('Runway change alert error:', error);
    }
}

export function updateDensityFlowAlert(data) {
    try {
        const station = ctx.airportSelector ? String(ctx.airportSelector.value || '').toUpperCase() : '';
        if (!station) return;
        const info = airportInfo[station];
        let atis = null;
        try {
            const published = getPublishedAtisFor(station);
            atis = published ? (parsePublishedAtis(published) || published) : null;
        } catch (_) { /* ATIS is optional */ }
        const chartRunways = info && Array.isArray(info.runways) ? info.runways : [];
        const runways = atis && Array.isArray(atis.dep) && atis.dep.length
            ? atis.dep.slice(0, 2)
            : chartRunways.slice(0, 1);
        if (!runways.length) return;
        const aircraft = Object.entries(data || {})
            .filter(([, ac]) => ac && (ac.callsign || ac.position) && aircraftPointInMyAirspace(ac))
            .map(([id, ac]) => {
                const ground = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
                return {
                    id, callsign: ac.callsign || id,
                    phase: ground ? 'departure' : 'arrival',
                    state: ground ? 'ground' : 'air',
                };
            });
        const plan = planDensityFlow({ aircraft, runways });
        window.__atasoftDensityFlow = plan;
        if (plan.busy && !ctx.lastDensityFlowBusy) {
            announceNotice('surface', 'FLOW CONTROL', plan.summary);
            ctx.shiftTracker.recordEvent({ type: 'FLOW', title: plan.summary });
        }
        ctx.lastDensityFlowBusy = plan.busy;
    } catch (error) {
        console.error('Density flow error:', error);
    }
}

export function updateHandoffAlerts(data) {
    try {
        const station = ctx.airportSelector ? String(ctx.airportSelector.value || '') : '';
        if (station !== ctx.handoffStation) {
            // A different field is different runways and taxiways: re-arm quietly
            // so nothing at the new field is announced as a fresh stop/vacating.
            ctx.handoffStation = station;
            ctx.handoffWatcher.reset();
        }
        // Panel sync runs before the alert gate: a frequency or roster change
        // must reach the table even when toast cards and sound are switched off.
        if (ctx.handoffPanelStation !== station) {
            clearHandoffPanel();
            ctx.handoffPanelStation = station;
        }
        refreshHandoffPanel(data);
        // ON DUTY, not just held: a CTR covering an unstaffed Tower/Ground is
        // the controller who clears the taxi and the departure (scopeDutyAt).
        const duty = station ? scopeDutyAt(station) : { positions: [], acting: [] };
        const positions = duty.positions;
        announceDutyCoverage(station, duty);
        const isGround = positions.includes('GND');
        const isTower = positions.includes('TWR');
        const actsTower = duty.acting.includes('TWR');
        const actsGround = duty.acting.includes('GND');
        // A centre/approach controller already owns the departure - the
        // "contact Centre" card would be telling him to call himself.
        const ownsCentre = positions.includes('CTR') || positions.includes('APP');
        const holdsSurface = isGround || isTower;
        const wanted = ctx.scopeAlertSettings.toasts || ctx.scopeAlertSettings.airspaceChime;
        ctx.handoffWatcher.setActive(!!station && holdsSurface && wanted);
        if (!station || !holdsSurface || !wanted || !data) return;
        if (!scopeRosterKnown()) return;

        const events = ctx.handoffWatcher.update(data, approachLinesForStation(station));
        const inScope = (list) => (Array.isArray(list) ? list : [])
            .filter(item => aircraftPointInMyAirspace(data && data[item.id]));
        events.tower = inScope(events.tower);
        events.ground = inScope(events.ground);
        events.centre = inScope(events.centre);
        const groups = [];
        // The holding point is Ground's cue to hand off to Tower - and the cue a
        // controller covering Tower needs that a departure is waiting.
        if ((isGround || actsTower) && events.tower.length) groups.push(['tower', events.tower]);
        // The vacated runway is Tower's cue to hand off to Ground - and a
        // covered-Ground controller's cue that the taxi is his.
        if ((isTower || actsGround) && events.ground.length) groups.push(['ground', events.ground]);
        if (isTower && !ownsCentre && events.centre.length) groups.push(['centre', events.centre]);

        for (const [kind, items] of groups) {
            const callsigns = scopeCallsignsFor(data, items.map(item => item.id));
            items.forEach((item, index) => { item.callsign = callsigns[index] || item.id; });
            const title = handoffCardTitle(kind, station, duty);
            const detail = describeHandoffGroup(kind, items, station, duty);
            // The 'handoff' card kind, because that is what it is - the title
            // and the sentence name the frequency it goes to.
            announceEvent('handoff', title, detail, ctx.scopeAlertSettings.airspaceChime);
            const info = (ctx.airportInfo && ctx.airportInfo[station]) || airportInfo[station];
            pushHandoffPanel(buildHandoffRows(kind, items, station, duty, info, Date.now()), data);
        }
    } catch (error) {
        console.error('Handoff alert error:', error);
    }
}

export function renderRoutePreview(data) {
    const previews = ctx.routePreview.update(data, routePreviewDeps());
    // B10: deviation is evaluated even when the filed-route line is hidden.
    const deviation = ctx.routeDeviationWatcher.update(previews, Date.now());
    ctx.routeDeviatedIds.clear();
    for (const id of deviation.deviated.keys()) ctx.routeDeviatedIds.add(id);
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('route-preview-layer');
    if (!ctx.routePreviewEnabled) {
        if (layer) layer.innerHTML = '';
        return;
    }
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'route-preview-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    const u = getWorldUnitsPerPixel();
    if (!previews.size) {
        layer.innerHTML = '';
        return;
    }
    let html = '';
    for (const item of previews.values()) {
        const d = item.points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('');
        html += `<path d="${d}" fill="none" stroke="rgba(127,216,255,0.5)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="5 4"/>`;
        const tip = item.points[item.points.length > 1 ? 1 : 0];
        const nm = Number.isFinite(item.nextNm) ? ` ${item.nextNm.toFixed(1)}NM` : '';
        html += `<text x="${(tip.x + 4 * u).toFixed(2)}" y="${(tip.y - 4 * u).toFixed(2)}" fill="#7fd8ff" font-size="${(8 * u).toFixed(2)}" stroke-width="${(2 * u).toFixed(2)}" text-anchor="start">${atcText(item.nextFix)}${atcText(nm)}</text>`;
    }
    layer.innerHTML = html;
}

export function updateFplAlerts() {
    try {
        const watch = fplWatchFields();
        const arrEntries = [];
        const depEntries = [];
        // A field whose list has not been fetched yet says nothing about what was
        // already filed, so the run stays in the watcher's seeding state instead
        // of announcing a whole board one poll later.
        let complete = watch.fields.length > 0;
        for (const field of watch.fields) {
            const arrSnapshot = filedListFor('arr', field);
            const depSnapshot = filedListFor('dep', field);
            if (!arrSnapshot || !depSnapshot) {
                complete = false;
                continue;
            }
            for (const plan of arrSnapshot.list) {
                const entry = { field, plan };
                if (entryMatchesField(entry, 'arr', filedAirportCode)) arrEntries.push(entry);
            }
            for (const plan of depSnapshot.list) {
                const entry = { field, plan };
                if (entryMatchesField(entry, 'dep', filedAirportCode)) depEntries.push(entry);
            }
        }

        const freshArr = ctx.fplWatcher.update(arrEntries, { signature: `arr|${watch.signature}`, complete });
        const freshDep = ctx.fplDepWatcher.update(depEntries, { signature: `dep|${watch.signature}`, complete });
        if (!freshArr.length && !freshDep.length) return;
        if (!ctx.scopeAlertSettings.toasts && !ctx.scopeAlertSettings.airspaceChime) return;

        // One card per field per direction, however many plans landed in the same
        // poll: a quiet evening files one at a time, a wave should not fill the stack.
        const announce = (fresh, kind, titleFor, summarise) => {
            const byField = new Map();
            for (const item of fresh) {
                if (!byField.has(item.field)) byField.set(item.field, []);
                byField.get(item.field).push(item.plan);
            }
            for (const [field, plans] of byField) {
                announceEvent(kind, titleFor(field), summarise(plans), ctx.scopeAlertSettings.airspaceChime);
            }
        };
        announce(freshArr, 'fpl', (field) => `New arrival filed - ${field}`, summariseFiledArrivals);
        announce(freshDep, 'fpl', (field) => `New departure filed - ${field}`, summariseFiledDepartures);
    } catch (error) {
        console.error('FPL alert error:', error);
    }
}

export function announceAtcChanges(active) {
    const now = new Map();
    for (const controller of active) {
        if (!controller || !controller.holder || !controller.airport) continue;
        now.set(`${controller.airport}|${controller.position}`, controller);
    }

    if (ctx.lastStaffedOnline === null) {
        ctx.lastStaffedOnline = now;
    } else {
        const field = ctx.airportSelector ? ctx.airportSelector.value : null;
        for (const [key, controller] of now.entries()) {
            if (ctx.lastStaffedOnline.has(key)) continue;
            if (atcFieldFor(controller.airport) !== field) continue;
            const label = `${controller.airport}_${controller.position}`;
            ctx.scopeToasts.show({
                kind: 'online',
                title: `${label} is online`,
                detail: `${controller.holder} is now controlling ${label}.`,
            });
            announceOnline(label);
        }
        ctx.lastStaffedOnline = now;
    }

    const myName = localAtcName();
    if (!myName) return;
    const wanted = myName.trim().toLowerCase();
    const seen = new Set();
    for (const controller of active) {
        if (!controller || !controller.holder || !Array.isArray(controller.queue)) continue;
        const place = controller.queue.findIndex(name => String(name || '').trim().toLowerCase() === wanted);
        if (place < 0) continue;
        const key = `${controller.airport}|${controller.position}`;
        seen.add(key);
        if (ctx.lastQueuePlace.get(key) !== place) {
            ctx.lastQueuePlace.set(key, place);
            const label = `${controller.airport}_${controller.position}`;
            ctx.scopeToasts.show({
                kind: 'queue',
                title: `Queued - ${label}`,
                detail: `You are ${ordinal(place + 1)} in line for ${label}.`,
            });
            announceQueue(label, place + 1);
        }
    }
    for (const key of [...ctx.lastQueuePlace.keys()]) {
        if (!seen.has(key)) ctx.lastQueuePlace.delete(key);
    }
}

export function setAtasoftStatus(state) {
    if (!ctx.atasoftStatusDot || !ctx.atasoftStatusLabel) return;
    ctx.atasoftStatusDot.setAttribute('data-state', state);
    const labels = { connecting: 'CONNECTING', live: 'LIVE', reconnecting: 'RECONNECTING', stale: 'STALE' };
    ctx.atasoftStatusLabel.textContent = labels[state] || state.toUpperCase();
}
