// Badge feature module: map posture badge, ATC overlay/labels and scope badges extracted from src/main.js.
import { ctx } from './radarContext.js?v=804894396';
import GroundOffsets from "../src/data/GroundOffsets.js?v=804894396";
import fixes from '../src/data/fixes.js?v=804894396';
import airportInfo from '../src/data/AirportInfo.js?v=804894396';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=804894396';
import { SCOPE_ALERT_DEFAULT_RADIUS_NM, SCOPE_ASSUMED_POSITION, SCOPE_MANUAL_POSITIONS, createAirspaceWatcher, loadScopeAlertSettings, saveScopeAlertSettings, pickOutboundField, positionsHeldForField, staffedPositionsAt, dutyPositionsFor, resolveScopePositions, playScopeChime, unlockScopeAudio, setChimeListener, centreCodeForField } from './scopeAlerts.js?v=804894396';
import { createScopeToasts, summariseCallsigns } from './scopeToasts.js?v=804894396';
import { getAirspaceZone, setAirspaceMapPointResolver, circleZone, zoneContains, zoneEdgeDistance, zonePathData, zoneContainsForStation, zoneFingerprint } from './airspace.js?v=804894396';
import { postureBadgeModel, renderMapPostureBadge as renderPostureBadgeOnMap } from './postureBadge.js?v=804894396';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=804894396';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal } from './voice.js?v=804894396';
import { announceAtcChanges, announceEvent } from './toast.js?v=804894396';
import { getWorldUnitsPerPixel, outboundContactsFor } from './radarCore.js?v=804894396';
import { fixLabelStrokeWidth, initMapHoverPreview, radarPxPerUnit } from './hover.js?v=804894396';
import { atcFieldFor, atcText } from './drawer.js?v=804894396';
import { drawAirportWindArrow, getAirportWind, openAirportOverview } from './panel.js?v=804894396';

export function scopeAtcName() {
    const nameEl = document.getElementById('atasoft-atc-name');
    return nameEl ? String(nameEl.value || '').trim() : '';
}

export function scopePositionsAt(airport) {
    const name = scopeAtcName();
    if (!name) return [];
    // Roster first, then Settings -> My Position, then the documented CTR
    // assumption (see resolveScopePositions). The roster wins so a listed
    // controller is never scoped by a stale setting; the fallbacks exist so a
    // name the list has not caught up with still gets its alerts instead of a
    // silent scope - the reported "left ITKO, nothing happened" case.
    return resolveScopePositions(
        positionsHeldForField(ctx.atcData, name, airport),
        ctx.scopeAlertSettings.atcPosition,
        name,
    );
}

export function scopeMyPosition() {
    const held = scopePositionsAt(ctx.airportSelector ? ctx.airportSelector.value : '');
    return held.length ? held[0] : '';
}

export function scopeRosterKnown() {
    return Array.isArray(ctx.atcData)
        && ctx.atcData.length > 0
        && ctx.atcRosterLoadedAt > 0
        && Date.now() - ctx.atcRosterLoadedAt <= ctx.ATC_ROSTER_STALE_MS;
}

export function scopeDutyAt(airport) {
    const field = String(airport || '').trim().toUpperCase();
    const held = field ? scopePositionsAt(field) : [];
    // An empty/stale roster cannot prove that Tower or Ground is offline, so
    // no job is absorbed from it. scopeRosterKnown() also gates the handoff
    // cards: "advise contact Tower" must never be said while the roster is
    // unknown, because that is exactly the case that sent a CTR to a closed
    // Tower frequency.
    const staffed = field && scopeRosterKnown() ? staffedPositionsAt(ctx.atcData, field) : null;
    return dutyPositionsFor(held, staffed);
}

export function scopeHoldsAirspace() {
    return scopePositionsAt(ctx.airportSelector ? ctx.airportSelector.value : '')
        .some(position => ctx.AIRSPACE_POSITIONS.has(position));
}

export function updateScopeAirspace(data) {
    try {
        const now = Date.now();
        for (const [id, mark] of ctx.scopeMarks) {
            if (mark.until <= now || !data || !data[id]) ctx.scopeMarks.delete(id);
        }

        const station = ctx.airportSelector ? ctx.airportSelector.value : '';
        const point = GroundOffsets[station];
        const holdsAirspace = scopeHoldsAirspace();
        // ATASOFT: the worked airspace is the sector the chart draws around this
        // field (see src/airspace.js). The Settings radius is only a cap for rays
        // that run off the sheet; an airport with no drawn boundary falls back to
        // the plain circle.
        // Drawn for the field on screen whoever is working it (it is the chart's
        // own sector, not a claim); the ALERTS below need a controlling position.
        const zone = point
            ? (getAirspaceZone(document.getElementById('map-svg'), station, ctx.scopeAlertSettings.radiusNM * ctx.NM_TO_UNITS)
                || circleZone(point.x, point.y, ctx.scopeAlertSettings.radiusNM * ctx.NM_TO_UNITS))
            : null;
        renderScopeAirspaceZone(zone, station);
        // The nearest-field ownership test runs before the sector so a wide
        // fallback circle around this field never claims a neighbouring field's
        // traffic (IBTH/IBCC and IRFD are only ~7.8 NM apart).
        // ATASOFT: that same sector is the area the traffic alerts belong to
        // (see setTrafficArea in src/emergency.js). A converging pair outside
        // the controller's airspace is somebody else's problem: it must not
        // raise a card or a tone here. The zone test is the drawn boundary, so
        // it matches the airspace the in/out alerts use; a controller holding a
        // tower/approach/centre position is the one who owns it.
        setTrafficArea(point && holdsAirspace && zone
            ? { station, contains: (x, y) => zoneContains(zone, x, y) }
            : null);
        // The watcher runs while EITHER the cards or the chime are wanted: a
        // controller who muted the sounds still wants to see who crossed, and
        // the marks are the cheapest half of this feature.
        const watchAirspace = holdsAirspace
            && (ctx.scopeAlertSettings.toasts || ctx.scopeAlertSettings.airspaceChime);
        ctx.scopeAirspaceWatcher.setActive(watchAirspace);

        // One card per name+field so the controller always knows WHICH position
        // the scope is alerting for: no name at all, or a name the online list
        // does not carry at this field (then the Settings position / the CTR
        // assumption is used - and the card says so instead of leaving the
        // scope's behaviour unexplained).
        if (ctx.scopeAlertSettings.toasts && point) {
            const name = scopeAtcName();
            const rosterHeld = name ? positionsHeldForField(ctx.atcData, name, station) : [];
            const noticeKey = `${name}|${station}`;
            if (!name) {
                if (!ctx.scopeNoPositionNotices.has(noticeKey)) {
                    ctx.scopeNoPositionNotices.add(noticeKey);
                    ctx.scopeToasts.show({
                        kind: 'info',
                        title: `Airspace alerts are off for ${station}`,
                        detail: 'Set Settings -> Operations -> "My ATC24 Name" to the name that holds the position here.',
                    });
                    announceNotice('surface', `Airspace alerts are off for ${station}`, 'Set Settings, Operations, My ATC24 Name to the name that holds the position here.');
                }
            } else if (!rosterHeld.length && !ctx.scopeNoPositionNotices.has(noticeKey)) {
                const used = String(ctx.scopeAlertSettings.atcPosition || SCOPE_ASSUMED_POSITION).toUpperCase();
                ctx.scopeNoPositionNotices.add(noticeKey);
                ctx.scopeToasts.show({
                    kind: 'info',
                    title: `Alerts on for ${station} as ${used}`,
                    detail: `"${name}" is not on the online ATC list for ${station}, so the open field is treated as yours as ${used}. Change it with Settings -> My Position.`
                        + (ctx.AIRSPACE_POSITIONS.has(used) ? '' : ' Entry/exit chimes need a TWR, APP or CTR position.'),
                });
                announceNotice('surface', `Alerts on for ${station} as ${used}`, `The open field is treated as yours as ${used}.`);
            }
        }

        if (watchAirspace && point) {
            const transitions = ctx.scopeAirspaceWatcher.update(data, {
                cx: point.x,
                cy: point.y,
                radiusUnits: ctx.scopeAlertSettings.radiusNM * ctx.NM_TO_UNITS,
                zone,
                // Identity of the shape being tested. The first poll of a page - or
                // the one before the chart has loaded - can still be the circle, and
                // the next the drawn sector; the watcher re-seeds silently when this
                // changes, so a guess being replaced by the real sector is not
                // reported as a dozen aircraft leaving at once. The fingerprint
                // also catches a shape edit that keeps the same vertex count.
                key: `${station}|${zoneFingerprint(zone)}`,
                // The chart-drawn sector is authoritative: every point inside the
                // selected polygon is inside, even when a close neighbour is nearer
                // (Tokyo/ITKO and Saba/IDCS overlap). Only the circle fallback uses
                // the nearest-field ownership guard.
                contains: zone ? (x, y) => zoneContainsForStation(zone, x, y, isPointInActiveStationArea) : undefined,
            });
            for (const id of transitions.entered) {
                ctx.scopeMarks.set(id, { kind: 'in', until: now + ctx.SCOPE_MARK_MS });
            }
            for (const id of transitions.exited) ctx.scopeMarks.set(id, { kind: 'out', until: now + ctx.SCOPE_MARK_MS });

            // One card and one chime per batch, not per aircraft: an arrival
            // wave must not turn into a wall of cards or a burst of tones.
            if (transitions.entered.length) {
                // Card + tone as one event (see announceEvent): the entry card
                // also appears when only the chime is switched on, because a
                // tone nobody can attribute is worse than no tone at all.
                const entered = summariseCallsigns(scopeCallsignsFor(data, transitions.entered));
                announceEvent(
                    'in',
                    `Airspace entry - ${station}`,
                    `${entered} entered ${station} airspace`,
                    ctx.scopeAlertSettings.airspaceChime,
                    'enter',
                    { spoken: false },
                );
                // The same call, quieter than ATIS/queue/online (see voice.js).
                announceAirspace(`${entered} entered ${station} airspace.`, `entry:${station}:${transitions.entered.join(',')}`);
            }
            if (transitions.exited.length) {
                // ATASOFT: the card also says WHERE the aircraft goes and on
                // which frequency - an exit is only half the information a
                // controller needs (see outboundContactsFor).
                const contacts = outboundContactsFor(data, transitions.exited, station);
                announceEvent(
                    'out',
                    `Airspace exit - ${station}`,
                    contacts
                        .map(group => group.contact
                            ? `${summariseCallsigns(group.callsigns)} - contact ${group.contact}`
                            : summariseCallsigns(group.callsigns))
                        .join('\n'),
                    ctx.scopeAlertSettings.airspaceChime,
                    'exit',
                    { spoken: false },
                );
                announceAirspace(`Airspace exit ${station}. ${contacts.map(group => group.contact
                    ? `${summariseCallsigns(group.callsigns)} contact ${group.contact}`
                    : summariseCallsigns(group.callsigns)).join('. ')}`, `exit:${station}:${transitions.exited.join(',')}`);
            }
        }

        renderScopeMarks(data);
    } catch (error) {
        console.error('Scope alert error:', error);
    }
}

export function scopeCallsignsFor(data, ids) {
    const list = Array.isArray(ids) ? ids : [];
    return list.map((id) => {
        const info = data ? data[id] : null;
        const plan = info && info.flightPlan;
        const filed = plan && typeof plan.callsign === 'string' ? plan.callsign.trim() : '';
        return filed || String(id);
    });
}

export function renderScopeAirspaceZone(zone, station) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('airspace-zone-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'airspace-zone-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }

    // Cheap identity for the static geometry: the airport and the cap are the
    // only things that can change it, so no per-poll string building.
    const key = zone
        ? `${station}|${zone.chartDerived ? 'chart' : 'circle'}|${Math.round(zone.cx)},${Math.round(zone.cy)},${Math.round(zone.capUnits || zone.radius || 0)}`
        : '';
    if (key === ctx.lastScopeZoneKey) return;
    ctx.lastScopeZoneKey = key;
    layer.textContent = '';
    if (!zone) return;

    const NS = 'http://www.w3.org/2000/svg';
    const shape = document.createElementNS(NS, zone.chartDerived ? 'path' : 'circle');
    if (zone.chartDerived) {
        shape.setAttribute('d', zonePathData(zone));
    } else {
        shape.setAttribute('cx', zone.cx);
        shape.setAttribute('cy', zone.cy);
        shape.setAttribute('r', zone.radius);
    }
    // ATASOFT: the sector is a REGION, so the inside is filled: the drawn
    // boundary is the outline of a shaded area on the scope, not a floating
    // loop of dashes. The fill is deliberately faint (the traffic has to stay
    // readable through it) and it sits BELOW the chart linework, so the drawing
    // still shows through - only the corner is darker.
    //
    // The stroke is solid and matches the chart's own boundary colour: the
    // polygon is snapped onto those drawn lines (see buildAirspaceZone), so a
    // dashed second line next to them only made the sector look off by a few
    // pixels. Solid, on top, it reads as the same line.
    // Theme-aware: gold modes paint the selected sector gold, the dark
    // themes keep their existing accent. Never hard-code the old violet.
    shape.setAttribute('class', 'scope-airspace-zone');
    // No text label here: SVG text cannot be kept at a constant on-screen size
    // with non-scaling-stroke, and this layer is static (it is not rebuilt on
    // zoom), so a label would grow into the scope. Centre Mode draws its own
    // label for the same sector.
    layer.appendChild(shape);
}

export function renderScopeMarks(data) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('scope-alerts-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'scope-alerts-layer');
        layer.setAttribute('pointer-events', 'none');
        svg.appendChild(layer);
    }
    layer.textContent = '';
    if (!ctx.scopeMarks.size || !data) return;

    // A ring the same size on screen at any zoom: radarPxPerUnit() is screen
    // pixels per world unit, so this is a pixel radius converted to map units.
    const pxPerUnit = radarPxPerUnit();
    const radius = pxPerUnit > 0 ? ctx.SCOPE_MARK_RADIUS_PX / pxPerUnit : ctx.SCOPE_MARK_RADIUS_PX;

    for (const [id, mark] of ctx.scopeMarks) {
        const aircraft = data[id];
        const position = aircraft && aircraft.position;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;

        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('transform', `translate(${position.x / 100}, ${position.y / 100})`);

        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ring.setAttribute('r', String(radius));
        ring.setAttribute('class', `scope-mark scope-mark--${mark.kind}`);

        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('class', `scope-mark-label scope-mark-label--${mark.kind}`);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('y', String(-radius - 4 / (pxPerUnit > 0 ? pxPerUnit : 1)));
        // ATASOFT: the IN/OUT text has to be a constant size ON SCREEN, like the
        // ring it labels. It was 9px in the stylesheet, which is 9 MAP units -
        // so it grew with every zoom step until one entry covered the scope (the
        // reported giant "IN"). The size and the halo stroke are now converted
        // from screen pixels per frame, the same way the ring radius is; the y
        // offset above is already in map units for the same reason.
        const pxPerUnitNow = pxPerUnit > 0 ? pxPerUnit : 1;
        const labelPx = 9;
        label.style.fontSize = `${labelPx / pxPerUnitNow}px`;
        label.style.strokeWidth = `${3 / pxPerUnitNow}px`;
        label.textContent = mark.kind === 'in' ? 'IN' : 'OUT';

        group.appendChild(ring);
        group.appendChild(label);
        layer.appendChild(group);
    }
}

export function drawFixes() {
    //delete existing
    document.querySelectorAll('.fix-svg').forEach(el => el.remove());

    const svg = document.getElementById('fix-container');
    // ATASOFT: applyPersistedSettings() fires the Draw Fixes toggle before the
    // map SVG exists on a cold load, and drawFixes() then read .innerHTML of
    // null. Missing the fixes layer for one cycle is harmless - the map load
    // calls drawFixes() again.
    if (!svg) return;
    svg.dataset.fixColor = ctx.fixColorMode;
    svg.dataset.fixLabels = ctx.fixShowLabels ? 'true' : 'false';
    svg.dataset.fixTypes = ctx.fixShowTypes ? 'true' : 'false';
    let svgContent = '';
    // ATASOFT: one conversion for every fix on this pass - the labels' size
    // and their gap from the symbol are screen pixels (see below).
    const fixUnit = getWorldUnitsPerPixel();
    const fixHalo = fixLabelStrokeWidth(fixUnit);

    fixes.forEach(fix => {
        // Translate coordinates
        const x = fix.x / 33.4 + 20;
        const y = fix.y / 33.4 + 12;
        const fixType = String(fix.type || 'waypoint').toLowerCase();
        const typeTag = { waypoint: 'WPT', vortac: 'VORTAC', vordme: 'VOR/DME' }[fixType] || 'FIX';

        let icon = ctx.fixSVG;
        if (fixType === 'vortac') {
            icon = ctx.vortacSVG;
        } else if (fixType === 'vordme') {
            icon = ctx.vordmeSVG;
        }
        // Your custom SVG for a fix (as a string), using a <g> with transform
        // ATASOFT: the label's size and its gap from the symbol are screen
        // pixels, converted with the live units-per-pixel (not the zoom
        // factor - see fixLabelStrokeWidth).
        const customSVG = `
            <g data-fix-x="${x}" data-fix-y="${y}" transform="translate(${x - ctx.fixSize * fixUnit}, ${y - ctx.fixSize * fixUnit})" class="fix-svg fix-type-${fixType}" data-fix-type="${fixType}" data-fix-id="${fix.identifier}">
                ${icon}
                <text class="fix-name" x="${2 * fixUnit}" y="${-2 * fixUnit}" fill="#ffffff" font-size="${ctx.fixFontSize * fixUnit}" font-weight="600" letter-spacing="0.03em" stroke="var(--label-halo)" stroke-width="${fixHalo}" paint-order="stroke">${fix.identifier}</text>
                <text class="fix-type-label" x="${2 * fixUnit}" y="${(ctx.fixFontSize * 0.72 + 2) * fixUnit}" font-size="${ctx.fixFontSize * 0.56 * fixUnit}" font-weight="500" letter-spacing="0.04em" stroke="var(--label-halo)" stroke-width="${fixHalo}" paint-order="stroke">${typeTag}</text>
            </g>
        `;

        svgContent += customSVG;
    });

    // Assign all at once
    svg.innerHTML += svgContent;

    // fixSize is the applied value (loaded from storage, or set by the input's
    // own change listener just before this call). Reading the HTML input back
    // here could overwrite a persisted size with the markup default on a cold
    // load, which is the other half of the "fixes reset after reload" bug.
    document.querySelectorAll('.fix-svg').forEach(el => {
        el.querySelector('svg').setAttribute('width', ctx.fixSize * fixUnit);
        el.querySelector('svg').setAttribute('height', ctx.fixSize * fixUnit);
    });
}

export function refreshFixPresentation() {
    const unit = getWorldUnitsPerPixel();
    if (!(unit > 0) || !Number.isFinite(unit)) return;
    const halo = fixLabelStrokeWidth(unit);
    document.querySelectorAll('.fix-svg').forEach(el => {
        const x = Number(el.dataset.fixX);
        const y = Number(el.dataset.fixY);
        if (Number.isFinite(x) && Number.isFinite(y)) {
            el.setAttribute('transform', `translate(${x - ctx.fixSize * unit}, ${y - ctx.fixSize * unit})`);
        }
        const icon = el.querySelector('svg');
        if (icon) {
            icon.setAttribute('width', ctx.fixSize * unit);
            icon.setAttribute('height', ctx.fixSize * unit);
        }
        const name = el.querySelector('.fix-name');
        if (name) {
            name.setAttribute('x', 2 * unit);
            name.setAttribute('y', -2 * unit);
            name.setAttribute('font-size', ctx.fixFontSize * unit);
            name.setAttribute('stroke-width', halo);
        }
        const type = el.querySelector('.fix-type-label');
        if (type) {
            type.setAttribute('x', 2 * unit);
            type.setAttribute('y', (ctx.fixFontSize * 0.72 + 2) * unit);
            type.setAttribute('font-size', ctx.fixFontSize * 0.56 * unit);
            type.setAttribute('stroke-width', halo);
        }
    });
}

export function renderAtcOverlay(data) {
    const container = document.getElementById('atc-list-container');
    const countEl = document.getElementById('atc-online-count');
    if (!container || !countEl) return;

    const active = data.filter(c => c && c.holder && c.airport);
    announceAtcChanges(active);
    countEl.textContent = `(${active.length} Active)`;
    const atcButton = document.getElementById('atc-button');
    if (atcButton) atcButton.textContent = active.length ? `ONLINE ATCS (${active.length})` : 'ONLINE ATCS';

    if (!active.length) {
        container.innerHTML = '<div class="atc-empty">No active controllers online.</div>';
        return;
    }

    // Group by the FIELD the position works, not by the raw code: IRCC CTR is
    // the centre over IRFD and IOCC CTR is the centre over ITKO. The old list
    // filtered on groundOffsetsMap.has(airport), so those two centres vanished
    // from the IRFD/ITKO ATCS buttons entirely.
    const groups = new Map();
    for (const c of active) {
        const field = atcFieldFor(c.airport);
        if (!groups.has(field)) groups.set(field, []);
        groups.get(field).push(c);
    }
    const current = ctx.airportSelector ? String(ctx.airportSelector.value || '').toUpperCase() : '';
    const ordered = [...groups.entries()].sort((a, b) => {
        if (a[0] === current) return -1;
        if (b[0] === current) return 1;
        return a[0].localeCompare(b[0]);
    });

    container.innerHTML = ordered.map(([field, controllers]) => {
        const cards = controllers.map(c => {
            const queue = Array.isArray(c.queue) ? c.queue.filter(Boolean).map(String) : [];
            const position = String(c.position || 'UNK').toUpperCase().replace(/[^A-Z]/g, '') || 'UNK';
            return `
                <div class="atc-card">
                    <div class="atc-card-header">
                        <span class="atc-airport-code">${atcText(c.airport || field)}</span>
                        <span class="atc-position-pill atc-pos-${position}">${atcText(position)}</span>
                    </div>
                    <div class="atc-holder"><span class="atc-holder-dot" aria-hidden="true"></span>${atcText(c.holder)}</div>
                    <div class="atc-queue-info${queue.length ? '' : ' is-empty'}">
                        <span class="atc-queue-badge">${queue.length} waiting</span>
                        <span class="atc-queue-next">${queue.length ? `next ${atcText(queue[0])}` : 'no queue'}</span>
                    </div>
                </div>`;
        }).join('');
        return `
            <section class="atc-group">
                <header class="atc-group-head">
                    <span class="atc-group-code"><span class="atc-online-dot" aria-hidden="true"></span>${atcText(field)}</span>
                    <span class="atc-group-count">${controllers.length} online</span>
                </header>
                ${cards}
            </section>`;
    }).join('');
}

export function renderMapPostureBadge(layer, NS, u) {
    const station = String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase();
    const field = station ? ctx.groundOffsetsMap.get(station) : null;
    if (!field) return;
    const freq = (airportInfo[station] && airportInfo[station].frequency) || {};
    let atisEntry = null;
    try { atisEntry = getPublishedAtisFor(station) || null; } catch (_) { atisEntry = null; }
    // One model (src/postureBadge.js), one drawing pass for the map badge.
    const model = postureBadgeModel(station, ctx.atcData, freq, atisEntry, ctx.currentAtisCode);
    renderPostureBadgeOnMap(layer, NS, u, {
        document, station, field, model, openOverview: openAirportOverview,
    });
}

export function renderAtcMapLabels(data) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    // Idempotent: makes sure the hover preview is wired even when the map SVG
    // is created after the module's first tick.
    initMapHoverPreview();
    svg.querySelectorAll('.atc-label-group').forEach(el => el.remove()); // legacy cleanup

    let layer = document.getElementById('atc-airport-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'atc-airport-layer');
        svg.appendChild(layer);
    }
    layer.innerHTML = '';

    const byField = new Map();
    data.filter(c => c.holder && c.airport).forEach(c => {
        const field = atcFieldFor(c.airport);
        if (!field || !ctx.groundOffsetsMap.has(field)) return;
        if (!byField.has(field)) byField.set(field, []);
        byField.get(field).push(c);
    });
    if (byField.size === 0) ctx.openAtcPopoverAirport = null;

    const NS = 'http://www.w3.org/2000/svg';
    const u = getWorldUnitsPerPixel();

    // Boxes already placed, in world units: { x, y, w, h } with y at the TOP.
    const placedBoxes = [];
    const overlaps = (box) => placedBoxes.some(p =>
        box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y);

    for (const [icao, controllers] of byField.entries()) {
        const field = ctx.groundOffsetsMap.get(icao);
        if (!field) continue;
        const label = `${icao} ATCS (${controllers.length})`;
        // Readable at a glance: the old 8.5 px caption was the smallest text on
        // the scope. 11.5 px matches a data block's secondary line.
        const w = (label.length * 6.6 + 12) * u, h = 19 * u;
        const anchorX = field.x + 10 * u;
        let anchorY = field.y + 26 * u; // box bottom edge = anchor, so it hangs under the field
        let box = { x: anchorX, y: anchorY - h, w, h };
        for (let guard = 0; guard < 12 && overlaps(box); guard++) {
            anchorY += h + 3 * u;
            box = { x: anchorX, y: anchorY - h, w, h };
        }
        placedBoxes.push(box);

        const btn = document.createElementNS(NS, 'g');
        btn.classList.add('atc-airport-btn');
        btn.setAttribute('transform', `translate(${anchorX}, ${anchorY})`);

        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', 0); rect.setAttribute('y', -h);
        rect.setAttribute('width', w); rect.setAttribute('height', h);
        rect.setAttribute('rx', 3 * u);
        btn.appendChild(rect);

        const text = document.createElementNS(NS, 'text');
        text.setAttribute('x', w / 2); text.setAttribute('y', -h / 2 + 4.2 * u);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', 11.5 * u);
        text.setAttribute('font-weight', '700');
        text.textContent = label;
        btn.appendChild(text);

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            ctx.openAtcPopoverAirport = ctx.openAtcPopoverAirport === icao ? null : icao;
            renderAtcMapLabels(ctx.atcData);
        });
        layer.appendChild(btn);

        if (ctx.openAtcPopoverAirport === icao) {
            const pop = document.createElementNS(NS, 'g');
            pop.classList.add('atc-airport-popover');
            pop.setAttribute('transform', `translate(${anchorX}, ${anchorY + 4 * u})`);

            const lineH = 15 * u;
            const popW = Math.max(w, 156 * u);
            const popH = lineH * controllers.length + 10 * u;
            const prect = document.createElementNS(NS, 'rect');
            prect.setAttribute('x', 0); prect.setAttribute('y', 0);
            prect.setAttribute('width', popW); prect.setAttribute('height', popH);
            prect.setAttribute('rx', 3 * u);
            pop.appendChild(prect);

            controllers.forEach((c, i) => {
                const t = document.createElementNS(NS, 'text');
                t.setAttribute('x', 7 * u);
                t.setAttribute('y', (i + 1) * lineH);
                t.setAttribute('font-size', 10.5 * u);
                t.textContent = `${c.airport || icao} ${c.position || 'UNK'} · ${c.holder}`;
                pop.appendChild(t);
            });
            layer.appendChild(pop);
        }
    }

    // v10.0.0: C / T / G + ATIS badge over the selected field. It is redrawn
    // with the layer on each zoom / roster / ATIS cycle; the hover state is
    // remembered so a redraw never closes an open popover.
    renderMapPostureBadge(layer, NS, u);
}

export function refreshMapDecorationsForZoom() {
    if (ctx.mapDecorRedrawHandle) return;
    ctx.mapDecorRedrawHandle = setTimeout(() => {
        ctx.mapDecorRedrawHandle = 0;
        if (!document.getElementById('map-svg')) return;
        if (ctx.atcData.length) renderAtcMapLabels(ctx.atcData);
        const icao = ctx.airportSelector ? ctx.airportSelector.value : null;
        if (icao) drawAirportWindArrow(icao, getAirportWind(icao));
    }, 50);
}

export function linkedAtcName() {
    const linked = (typeof window !== 'undefined' && window.ATASOFT_SESSION)
        ? window.ATASOFT_SESSION.roblox_name
        : '';
    return String(linked || '').trim().slice(0, 24);
}

export function localAtcName() {
    const linked = linkedAtcName();
    if (linked) return linked;
    try { return (localStorage.getItem(ctx.ATC_NAME_KEY) || '').trim(); } catch (_) { return ''; }
}

export function setLocalAtcName(name) {
    const linked = linkedAtcName();
    if (linked) return linked;
    const clean = String(name || '').trim().slice(0, 24);
    try {
        if (clean) localStorage.setItem(ctx.ATC_NAME_KEY, clean);
        else localStorage.removeItem(ctx.ATC_NAME_KEY);
    } catch (_) {}
    return clean;
}

export function myAtcPositions() {
    const name = localAtcName().toLowerCase();
    if (!name) return [];
    return ctx.atcData.filter(c => c && c.holder && String(c.holder).toLowerCase() === name);
}
