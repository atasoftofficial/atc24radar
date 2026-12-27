// Telemetry feature module: aircraft telemetry, vectors, trails, motion and aircraft layer rendering extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import { shapeForModel } from '../src/data/AircraftShapes.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=444292522';
import { createGlide, retargetGlide, advanceGlide, normalizeHeading, allowsBackwardMotion } from './aircraftMotion.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { initTopbar, stationPosture, atisState, formatFrequency } from './topbar.js?v=444292522';
import { renderAircraftTelemetryBox } from './aircraftTelemetry.js?v=444292522';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal } from './voice.js?v=444292522';
import { ghostTrail } from './radarTools.js?v=444292522';
import { airportNameOf, atcText, displayOverlay, selectAircraftById } from './drawer.js?v=444292522';
import { isPointOverAirport, radarPxPerUnit, scheduleLabelDeconflicts, updateLabel } from './hover.js?v=444292522';
import { aircraftPointInMyAirspace, updateOverlay } from './panel.js?v=444292522';
import { approachLinesForStation, getWorldUnitsPerPixel, ghostTracksLayer, trailColorForAltitude, trailColorSampleCount, trailHistorySampleCount, trailSegmentColor, trailSegmentPath } from './radarCore.js?v=444292522';
import { approachGeometry } from './approachAlerts.js?v=444292522';
import GroundOffsets from '../src/data/GroundOffsets.js?v=444292522';
import { getAirspaceZone, circleZone, zoneContains } from './airspace.js?v=444292522';

export function computeEtaText(posX, posY, arrivalIcao, speedKts) {
    const b = ctx.airportBounds.find(a => a.code === arrivalIcao);
    if (!b || !(speedKts >= 20)) return null;
    const distNM = Math.hypot(posX - b.cx, posY - b.cy) / ctx.NM_TO_UNITS;
    if (distNM < 1) return 'Landing';
    const minutesOut = Math.round((distNM / speedKts) * 60);
    if (minutesOut > 480) return null; // implausibly far off to bother showing
    const eta = new Date(Date.now() + minutesOut * 60000);
    const etaClock = eta.toISOString().slice(11, 16);
    return `${etaClock}Z (~${minutesOut}m)`;
}

export function buildRouteProgressHTML(posX, posY, departureIcao, arrivalIcao, speedKts) {
    const dep = ctx.airportBounds.find(a => a.code === departureIcao);
    const arr = ctx.airportBounds.find(a => a.code === arrivalIcao);
    if (!dep || !arr || posX === null || posY === null) return '';

    const totalNM = Math.hypot(arr.cx - dep.cx, arr.cy - dep.cy) / ctx.NM_TO_UNITS;
    if (totalNM < 1) return ''; // same airport, or too close to mean anything

    const flownNM = Math.hypot(posX - dep.cx, posY - dep.cy) / ctx.NM_TO_UNITS;
    const remainingNM = Math.hypot(arr.cx - posX, arr.cy - posY) / ctx.NM_TO_UNITS;
    const pct = Math.max(0, Math.min(100, (flownNM / totalNM) * 100)).toFixed(1);

    let minutesOut = null;
    let etaClock = '';
    let remainingFrag = remainingNM < 1 ? '<1 nm' : `${Math.round(remainingNM)} nm`;
    if (speedKts >= 20) {
        minutesOut = Math.round((remainingNM / speedKts) * 60);
        if (remainingNM < 1) remainingFrag += ' &middot; landing';
        else if (minutesOut <= 480) remainingFrag += ` &middot; in ${minutesOut}m`;
        if (minutesOut <= 480) {
            const eta = new Date(Date.now() + minutesOut * 60000);
            etaClock = eta.toISOString().slice(11, 16);
        }
    }
    const flownFrag = flownNM < 1 ? '<1 nm' : `${Math.round(flownNM)} nm`;

    // ATASOFT v6.1.6: the airport names sit above the bar and the ETA is the
    // first line under it. The marker is one plain UTF-8 aircraft glyph in a
    // single accent colour - no emoji styling, no second colour.
    const markerPct = Math.min(98, Math.max(2, parseFloat(pct))).toFixed(1);
    const depName = airportNameOf(departureIcao) || departureIcao;
    const arrName = airportNameOf(arrivalIcao) || arrivalIcao;
    const etaFrag = etaClock
        ? `ETA <b>${etaClock}z</b>${minutesOut !== null ? ` &middot; ${minutesOut} min` : ''}`
        : 'ETA &mdash;';

    return `
        <div class="route-progress-head" title="${departureIcao} → ${arrivalIcao}">
            <span class="route-progress-airport">${departureIcao}<b>${depName}</b></span>
            <span class="route-progress-head-arrow" aria-hidden="true">✈</span>
            <span class="route-progress-airport is-arrival">${arrivalIcao}<b>${arrName}</b></span>
        </div>
        <div class="route-progress-track" title="${departureIcao} → ${arrivalIcao} · straight-line progress, ${pct}% flown">
            <div class="route-progress-fill" style="width:${pct}%"></div>
            <div class="route-progress-plane" style="left:${markerPct}%">
                <span class="route-progress-plane-glyph" role="img" aria-label="aircraft position on the route">✈︎</span>
            </div>
        </div>
        <div class="route-progress-meta">
            <span class="route-progress-eta">${etaFrag}</span>
            <span class="route-progress-flown">${flownFrag} flown</span>
            <span class="route-progress-remain">${remainingFrag}</span>
        </div>`;
}

export function buildAltitudeHistoryHTML(id) {
    const points = ctx.aircraftTrails[id];
    if (!points || points.length < 2) {
        return `
                <hr style="width: 100%;"></hr>
                <span style="opacity:.6; font-size:.85em;">Altitude history: not airborne / no data yet</span>
        `;
    }

    const alts = points.map(p => p.alt).filter(a => a !== null && a !== undefined && !isNaN(a));
    if (alts.length < 2) {
        return `
                <hr style="width: 100%;"></hr>
                <span style="opacity:.6; font-size:.85em;">Altitude history: not airborne / no data yet</span>
        `;
    }

    const w = 220, h = 42, pad = 3;
    const min = Math.min(...alts);
    const max = Math.max(...alts);
    const span = Math.max(1, max - min);

    const step = w / (alts.length - 1);
    const segmentPaths = [];
    alts.forEach((a, i) => {
        const x = i * step;
        const y = h - pad - ((a - min) / span) * (h - pad * 2);
        if (i === 0) return;
        const px = (i - 1) * step;
        const py = h - pad - ((alts[i - 1] - min) / span) * (h - pad * 2);
        const tone = trailSegmentColor({ alt: alts[i - 1] }, { alt: a });
        const parts = trailHistorySampleCount(alts[i - 1], a);
        for (let k = 0; k < parts; k++) {
            const t0 = k / parts;
            const t1 = (k + 1) / parts;
            const x0 = px + (x - px) * t0;
            const y0 = py + (y - py) * t0;
            const x1 = px + (x - px) * t1;
            const y1 = py + (y - py) * t1;
            const subTone = parts === 1 ? tone : trailColorForAltitude(alts[i - 1] + (a - alts[i - 1]) * ((k + 0.5) / parts));
            segmentPaths.push(`<path d="M ${x0.toFixed(1)},${y0.toFixed(1)} L ${x1.toFixed(1)},${y1.toFixed(1)}" fill="none" stroke="${subTone}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />`);
        }
    });

    const last = alts[alts.length - 1];
    const lastX = (alts.length - 1) * step;
    const lastY = h - pad - ((last - min) / span) * (h - pad * 2);

    return `
                <hr style="width: 100%;"></hr>
                <span style="font-size:.85em; opacity:.85;">Altitude history (this flight) · min ${min}ft · max ${max}ft</span>
                <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block; margin-top:4px;">
                    ${segmentPaths.join('')}
                    <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2.4" fill="${trailColorForAltitude(last)}" />
                </svg>
    `;
}

// Item 3: the station's own airspace is the drawn sector the scope and the
// C++ client use (src/airspace.js zone, or the Settings-radius circle when
// the chart draws no usable boundary). Frequency is not an alert: this test
// must not depend on the Alert Scope setting or on holding an ATC seat.
export function stationAirspaceContains(stationCode, x, y) {
    const code = String(stationCode || '').trim().toUpperCase();
    if (!code || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const point = GroundOffsets[code];
    if (!point) return false;
    const radiusNm = Number(ctx.scopeAlertSettings && ctx.scopeAlertSettings.radiusNM) || 40;
    const capUnits = radiusNm * ctx.NM_TO_UNITS;
    const svg = typeof document !== 'undefined' ? document.getElementById('map-svg') : null;
    const zone = (svg && getAirspaceZone(svg, code, capUnits)) || circleZone(point.x, point.y, capUnits);
    return zoneContains(zone, x, y);
}

export function renderAircraftTelemetry(id, info) {
    // v10.0.0: model + markup live in src/aircraftTelemetry.js.
    const box = document.getElementById('aircraft-telemetry');
    if (!box) return;
    const station = String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase();
    const freqs = (airportInfo[station] && airportInfo[station].frequency) || {};
    const onGround = !!(info && (info.isOnGround === true || info.isTaxiing === true || info.onGround === true));
    let inAirspace = false;
    let inIlsCone = false;
    const pos = info && info.position;
    if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))) {
        const x = Number(pos.x) / 100;
        const y = Number(pos.y) / 100;
        try { inAirspace = stationAirspaceContains(station, x, y); } catch (_) {}
        if (!onGround) {
            try {
                for (const entry of approachLinesForStation(station)) {
                    const geo = approachGeometry(entry.line, x, y);
                    if (geo && geo.inCone) { inIlsCone = true; break; }
                }
            } catch (_) {}
        }
    }
    renderAircraftTelemetryBox(box, info, {
        station, frequencies: freqs,
        trail: Array.isArray(ctx.aircraftTrails[id]) ? ctx.aircraftTrails[id] : [],
        formatFrequency, escapeHtml: atcText,
        inAirspace, inIlsCone,
    });
}

// Item 13: an FPL edit (squawk / FL / DEP / ARR) must show at once on the
// datablock and in the selected aircraft's panel, not only after the next
// data.php poll. radarCore.js overlays the board record onto ctx.aircraftData
// and fires this event.
if (typeof window !== 'undefined' && !window.__atasoftBoardLabelSync) {
    window.__atasoftBoardLabelSync = true;
    window.addEventListener('atasoft:flightboard-changed', () => {
        const map = ctx.aircraftData || {};
        for (const [id, info] of Object.entries(map)) {
            const group = ctx.aircraftElements && ctx.aircraftElements[id];
            if (!group || typeof group.querySelector !== 'function' || !group.querySelector('.aircraft-label')) continue;
            try { updateLabel(group, info, id); } catch (_) {}
        }
        if (ctx.curentAircraftId && map[ctx.curentAircraftId]) {
            try { updateOverlay(ctx.curentAircraftId, map[ctx.curentAircraftId]); } catch (_) {}
        }
        try { scheduleLabelDeconflicts && scheduleLabelDeconflicts(); } catch (_) {}
    });
}

export function extractVectorData() {
    const svg = document.getElementById("vector-container");
    if (!svg.innerHTML) {
        alert('No vectors to export');
        return;
    }
    const vectors = svg.querySelectorAll('.vector');
    const vectorData = [];

    vectors.forEach((vector) => {
        const color = vector.getAttribute('color');
        const distanceDisplayed = vector.getAttribute('distance') === 'true';
        const dirOnly = vector.getAttribute('dirOnly') === 'true';

        const line = vector.querySelector('line');
        const factor = parseFloat(line.getAttribute('factor'));
        const x1 = parseFloat(line.getAttribute('x1'));
        const y1 = parseFloat(line.getAttribute('y1'));
        const x2 = parseFloat(line.getAttribute('x2'));
        const y2 = parseFloat(line.getAttribute('y2'));

        vectorData.push({
            color,
            distance_displayed: distanceDisplayed,
            dirOnly: dirOnly,
            factor: factor,
            coordinates: { x1, y1, x2, y2 }
        });
    });

    return vectorData;
}

export function createVectorElement(vectorData) {
    vectorData.forEach(data => {
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('class', 'vector');

        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", data.coordinates.x1);
        line.setAttribute("y1", data.coordinates.y1);
        line.setAttribute("x2", data.coordinates.x2);
        line.setAttribute("y2", data.coordinates.y2);
        line.setAttribute("stroke", data.color);
        group.setAttribute("color", data.color);
        line.setAttribute("stroke-width", 1 * ctx.currentZoom);
        line.setAttribute("id", "measuringline");
        line.setAttribute("factor", data.factor);

        const start = document.createElementNS("http://www.w3.org/2000/svg", "text");
        start.setAttribute("fill", "white");
        start.setAttribute("font-size", 12 * ctx.currentZoom);
        start.setAttribute("text-anchor", "middle");
        start.setAttribute("id", "textStart");

        const end = document.createElementNS("http://www.w3.org/2000/svg", "text");
        end.setAttribute("fill", "white");
        end.setAttribute("font-size", 12 * ctx.currentZoom);
        end.setAttribute("text-anchor", "middle");
        end.setAttribute("id", "textEnd");

        const dx = data.coordinates.x2 - data.coordinates.x1;
        const dy = data.coordinates.y2 - data.coordinates.y1;
        const heading = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
        const oppositeHeading = (heading + 180) % 360;
        let distance = null;

        distance = document.createElementNS("http://www.w3.org/2000/svg", "text");
        distance.setAttribute("fill", "white");
        distance.setAttribute("font-size", 12 * ctx.currentZoom);
        distance.setAttribute("text-anchor", "middle");

        if (!data.dirOnly) {
            start.textContent = `${Math.round(heading)}°`;
            end.textContent = `${Math.round(oppositeHeading)}°`;
            group.setAttribute('dirOnly', false);

            if (data.distance_displayed) {
                const distPx = Math.sqrt(dx * dx + dy * dy);
                const distStuds = distPx * 100; // 100 studs per px
                const distNM = distStuds / 3307.14286;
                distance.textContent = `${distNM.toFixed(2)} NM`;
                group.setAttribute("distance", "true");
            } else {
                distance = document.createElementNS("http://www.w3.org/2000/svg", "text");
                distance.setAttribute("display", "none");
                group.setAttribute("distance", "false");
            }
        } else {
            distance.textContent = `${Math.round(heading)}`;
            group.setAttribute("dirOnly", true);
        }


        distance.setAttribute("x", (data.coordinates.x1 + data.coordinates.x2) / 2);
        distance.setAttribute("y", (data.coordinates.y1 + data.coordinates.y2) / 2);
        distance.setAttribute("font-size", 12 * ctx.currentZoom);

        document.addEventListener('wheel', () => {
            group.querySelector("line").setAttribute("stroke-width", 1 * ctx.currentZoom);
            group.querySelectorAll("text").forEach(text => {
                text.setAttribute("font-size", 12 * ctx.currentZoom);
            });

            const measuringline = group.querySelector("#measuringline");
            const textStart = group.querySelector("#textStart");
            textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * data.factor) * ctx.currentZoom);
            textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * ctx.currentZoom);

            const textEnd = group.querySelector("#textEnd");
            textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * data.factor) * ctx.currentZoom);
            textEnd.setAttribute("y", parseFloat(measuringline.getAttribute("y2")) + 4 * ctx.currentZoom);
        });

        group.addEventListener('mouseover', () => {
            ctx.hoveredVector = group;
        });

        // Track mouseout to clear the current hovered element
        group.addEventListener('mouseout', () => {
            if (ctx.hoveredVector === group) {
                ctx.hoveredVector = null;
            }
        });

        group.appendChild(line);
        group.appendChild(start);
        group.appendChild(end);
        group.appendChild(distance);

        group.querySelector("line").setAttribute("stroke-width", 1 * ctx.currentZoom);
        group.querySelectorAll("text").forEach(text => {
            text.setAttribute("font-size", 12 * ctx.currentZoom);
        });

        const measuringline = group.querySelector("#measuringline");
        const textStart = group.querySelector("#textStart");
        console.log(parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(data.factor) * ctx.currentZoom));
        textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(data.factor) * ctx.currentZoom));
        textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * ctx.currentZoom);

        const textEnd = group.querySelector("#textEnd");
        textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * parseFloat(data.factor) * ctx.currentZoom));
        textEnd.setAttribute("y", parseFloat(measuringline.getAttribute("y2")) + 4 * ctx.currentZoom);

        document.getElementById('vector-container').insertAdjacentElement("afterbegin", group);
    });
}

export function drawAircraftMotion(id, state, group) {
    group.setAttribute('transform', `translate(${state.x.toFixed(3)}, ${state.y.toFixed(3)})`);
    if (state.rotater === undefined) state.rotater = group.querySelector('#rotater');
    if (state.rotater) state.rotater.setAttribute('transform', `rotate(${normalizeHeading(state.heading).toFixed(2)})`);
    // The trail's newest leg has to end where the nose is, not where the last
    // poll reported it: otherwise the symbol glides away and leaves its own
    // track pointing at empty space for the rest of the poll window.
    updateTrailHead(id, state);
    if (!ctx.replayMode && id == ctx.curentAircraftId && ctx.followSelectedAircraft) {
        const mapSvg = document.getElementById('map-svg');
        if (mapSvg) {
            const vb = mapSvg.viewBox.baseVal;
            vb.x = state.x - vb.width / 2;
            vb.y = state.y - vb.height / 2;
        }
    }
}

export function stepAircraftMotion(now) {
    ctx.aircraftMotionFrame = 0;
    ctx.aircraftMotionTick = now;
    let active = false;
    for (const [id, state] of ctx.aircraftMotion) {
        const group = ctx.aircraftElements[id];
        if (!group) { ctx.aircraftMotion.delete(id); continue; }
        if (advanceGlide(state, now)) active = true;
        drawAircraftMotion(id, state, group);
    }
    if (active) scheduleAircraftMotion();
}

export function scheduleAircraftMotion() {
    const now = performance.now();
    if (ctx.aircraftMotionFrame && now - ctx.aircraftMotionTick < ctx.AIRCRAFT_MOTION_STALE_MS) return;
    if (ctx.aircraftMotionFrame) {
        cancelAnimationFrame(ctx.aircraftMotionFrame);
        ctx.aircraftMotionFrame = 0;
    }
    ctx.aircraftMotionFrame = requestAnimationFrame(stepAircraftMotion);
}

export function moveAircraftTo(id, group, x, y, heading, info) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const state = ctx.aircraftMotion.get(id);
    if (!state) {
        const fresh = createGlide(x, y, heading);
        ctx.aircraftMotion.set(id, fresh);
        drawAircraftMotion(id, fresh, group);
        return;
    }
    // Forward-only: a fixed-wing aircraft never glides backwards, however the
    // report jitters (see aircraftMotion.js). Helicopters and ground movement
    // are exempt, and are the only things that may travel against the nose.
    const options = { allowBackward: allowsBackwardMotion(info) };
    if (retargetGlide(state, x, y, heading, performance.now(), options)) scheduleAircraftMotion();
}

export function updateAircraftLayer(data) {
    // ATASOFT v7.0.8: while a recording plays, the live scope must not create
    // or move current aircraft behind it. Replay draws only the recorded
    // second, so a late live feed can never flash today's traffic over it.
    if (ctx.replayMode) return;
    const newIds = new Set();
    const svg = document.getElementById('map-svg');

    let trailsLayer = document.getElementById('trails-layer');
    if (!trailsLayer && svg) {
        trailsLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        trailsLayer.setAttribute('id', 'trails-layer');
        svg.appendChild(trailsLayer); // ensures it's above the map and other background layers
    }
    // ATASOFT: #map-svg is injected asynchronously (the map loads after this
    // module's settings listeners run), so a persisted settings toggle that
    // fires on load used to reach here with svg === null and throw
    // "Cannot read properties of null (reading 'appendChild')". Missing the
    // trails layer for one cycle is harmless - the next data cycle adds it.
    if (!trailsLayer) return;

    let start = { x: 0, y: 0 };

    for (const [id, info] of Object.entries(data)) {
        //extract aircraft info
        const heading = info.heading;
        const player = info.playerName;
        const altitude = info.altitude;
        const type = info.aircraftType;
        const { x, y } = info.position;
        const speed = info.speed;
        const isOnGround = info.isOnGround;

        const flightPlan = info.flightPlan

        /*  const flightrules = flightPlan.flightrules;
            const departing = flightPlan.departing;
            const arriving = flightPlan.arriving;
            const route = flightPlan.route;
            const flightlevel = flightPlan.flightlevel; */

        newIds.add(id);

        let group = ctx.aircraftElements[id];

        if (!group) {
            // Create new group for aircraft + label
            console.log(`Creating new group for aircraft ${id}`);
            group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.setAttribute('id', `ac-${id}`);
            group.classList.add('aircraft-group');

            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            icon.setAttribute('r', 2);
            icon.setAttribute('r', parseFloat(icon.getAttribute('r')) * ctx.currentZoom);
            icon.setAttribute('fill', '#f2f2fb');
            icon.classList.add('aircraft-icon');
            icon.style.cursor = 'pointer';
            // ATASOFT: double-clicking the aircraft's own radar dot also
            // opens its info panel, same as double-clicking its label.
            icon.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                displayOverlay(id, ctx.aircraftData[id]);
            });

            const planeIcon = getPlaneIcon(type, group, heading);

            const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
            label.setAttribute("fill", "white");
            // Screen pixels, exactly as updateLabel derives it on every cycle.
            // radarPxPerUnit() reads the scope SVG, so it is valid even here,
            // before this label is attached to the map - and NaN when the scope
            // has no measurable scale, in which case nothing is set and
            // updateLabel() sizes it on the way out of that state.
            label.classList.add("aircraft-label");
            label.setAttribute('id', "aircraft-label");
            const firstPxPerUnit = radarPxPerUnit();
            const firstFontWorld = ctx.labelFontSize / firstPxPerUnit;
            if (firstPxPerUnit > 0) {
                label.setAttribute('font-size', firstFontWorld);
                // Screen-pixel offsets, exactly as updateLabel derives them on
                // every cycle (see LABEL_OFFSET_PX / LABEL_DROP_PX).
                const firstOffsetPx = Math.max(
                    ctx.LABEL_OFFSET_PX,
                    (parseFloat(group.dataset.radarLabelOffset) || ctx.RADAR_LABEL_OFFSET) * ctx.currentZoom * firstPxPerUnit
                        + ctx.LABEL_CLEARANCE_PX);
                label.setAttribute("x", firstOffsetPx / firstPxPerUnit);
                label.setAttribute("y", ctx.LABEL_DROP_PX / firstPxPerUnit); // offset for label
            }
            label.setAttribute('pinned', 'false');

            const connector = document.createElementNS("http://www.w3.org/2000/svg", "line")
            connector.setAttribute("stroke", "white");
            connector.setAttribute("stroke-width", 0.5);
            connector.classList.add("label-connector");

            //event listeners for moveing
            label.addEventListener('mousedown', e => {
                if (e.button == 0) {
                    // ATASOFT perf patch: carry the group + drag origin in the
                    // shared drag state so ONE global mousemove handler can
                    // drive it (see the listeners registered once below).
                    ctx.isDraggingLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
                    e.preventDefault();
                }
                if (e.button == 1) {
                    const pin = label.getAttribute('pinned') == 'false' ? 'true' : 'false';
                    label.setAttribute('pinned', pin);
                    updateLabel(group, ctx.aircraftData[id], id);
                }
            });


            label.addEventListener("dblclick", function () {
                displayOverlay(id, ctx.aircraftData[id]);
            });

            // ATASOFT: airline-logo badge rendered inside the aircraft label area.
            // We create it as a sibling to the label text so it tracks with dragging.
            // href + xlink:href for maximum browser SVG compatibility.
            const logoBadge = document.createElementNS('http://www.w3.org/2000/svg', 'image');
            logoBadge.classList.add('aircraft-logo-badge');
            logoBadge.setAttribute('display', 'none');
            logoBadge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
            // ATASOFT: no `crossorigin` here. It switched the SVG <image> to a
            // CORS request, and the hotlinked airline logos (imgur) answer
            // some of those with 403 - the badge failed while the same URL
            // loaded fine as a plain image. The panel's <img> never needed it
            // either. `referrerpolicy` keeps the request looking like a normal
            // image load, which is what these hosts expect.
            logoBadge.setAttribute('referrerpolicy', 'no-referrer');
            // ATASOFT: the badge is part of the tag, so grabbing it has to move
            // the tag and double-clicking it has to open the aircraft - it is
            // pointer-events:none only in the sense that it must not swallow
            // clicks from the text underneath, which it cannot (it sits above
            // the first line, not on it).
            logoBadge.style.cursor = 'pointer';
            logoBadge.style.imageRendering = 'auto';
            logoBadge.addEventListener('mousedown', e => {
                if (e.button === 0) {
                    ctx.isDraggingLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
                    e.preventDefault();
                }
            });
            logoBadge.addEventListener('dblclick', () => {
                displayOverlay(id, ctx.aircraftData[id]);
            });

            group.appendChild(icon);
            group.appendChild(logoBadge);
            group.appendChild(label);
            group.insertBefore(connector, group.firstChild);
            svg.appendChild(group);

            ctx.aircraftElements[id] = group;

        }

        //update position (gliding, not snapping - see moveAircraftTo). This
        // also drives the follow camera and the symbol's heading, so the tag,
        // the trail and the camera all use the same interpolated position.
        moveAircraftTo(id, group, x / 100, y / 100, heading, info);
        const motion = ctx.aircraftMotion.get(id);

        //handle trails only if aircraft is not on the ground
        // ATASOFT: the full flight trail (takeoff -> landing) is kept for as
        // long as the aircraft is airborne - see maxTrailLength above. Each
        // point also records altitude so the trail can be colored by
        // altitude history (drawTrail / altitudeToColor), and whether it was
        // recorded on the ground (drawn dashed/grey instead, see drawTrail)
        // so it doesn't visually clutter the airport diagram underneath it.
        // ATASOFT: is this aircraft allowed a track right now? Off is an
        // explicit setting, so it clears at once; with "Only Selected Trail"
        // on, every other aircraft's track is retired and fades out over a
        // minute instead of blinking away the moment another one is clicked.
        const wantTrail = ctx.trailMode !== 'off' && (!ctx.trailSelectedOnly || id === ctx.curentAircraftId);
        if (!wantTrail) {
            retireTrail(id, ctx.trailMode === 'off' || ctx.trailSelectedOnly);
        } else {
            // ATASOFT v10.0.0: a landed aircraft keeps its tail until the feed
            // removes the aircraft - a taxiing target no longer loses its
            // track the moment it touches down.
            if (!ctx.aircraftTrails[id]) {
                // ATASOFT: seed from the server-recorded trail (data.php)
                // so a tab opened mid-flight still shows the route flown
                // so far, not just points captured from now on.
                ctx.aircraftTrails[id] = Array.isArray(info.trail)
                    ? info.trail.map(p => {
                        const px = p[0] / 100, py = p[1] / 100;
                        return { x: px, y: py, alt: p[2], onGround: !!p[3], isOverAirport: isPointOverAirport(px, py) };
                    })
                    : [];
                if (ctx.trailMode === 'short' && ctx.aircraftTrails[id].length > ctx.TRAIL_SHORT_POINTS) {
                    ctx.aircraftTrails[id] = ctx.aircraftTrails[id].slice(-ctx.TRAIL_SHORT_POINTS);
                }
            }

            // ATASOFT: isOverAirport computed ONCE here at push time (not in
            // the render loop) — avoids calling isPointOverAirport() 60x/s
            // per aircraft, which would tank FPS with many planes in the air.
            // The newest trail point is the symbol's CURRENT (interpolated)
            // position, not the poll target: a target-only trail drew its tip
            // up to a second of flight ahead of the nose, so the aircraft
            // looked detached from its own track.
            const ptX = motion ? motion.x : x / 100;
            const ptY = motion ? motion.y : y / 100;
            // Do not log a point the aircraft has not moved to. A stationary
            // target (or a background tab, where the frame loop is paused and
            // the symbol does not advance between reports) would otherwise
            // stack thousands of identical points into a zero-length segment.
            const lastPoint = ctx.aircraftTrails[id][ctx.aircraftTrails[id].length - 1];
            const moved = !lastPoint || Math.abs(lastPoint.x - ptX) > 1e-4 || Math.abs(lastPoint.y - ptY) > 1e-4;
            if (moved) {
                ctx.aircraftTrails[id].push({ x: ptX, y: ptY, alt: altitude, onGround: !!isOnGround, isOverAirport: isPointOverAirport(ptX, ptY) });
            }

            // ATASOFT: a short trail keeps only the newest minute. Trimming one
            // point on every poll would change the group's first point every
            // time and force drawTrail() to rebuild the whole path set each
            // second; trim in blocks instead, so the rebuild happens about
            // every 20 s (the trail momentarily holds up to 80 s of track).
            const trailCap = ctx.trailMode === 'short' ? ctx.TRAIL_SHORT_POINTS : ctx.maxTrailLength;
            const trailTrimAt = ctx.trailMode === 'short' ? trailCap + 20 : trailCap;
            if (ctx.aircraftTrails[id].length > trailTrimAt) {
                ctx.aircraftTrails[id] = ctx.aircraftTrails[id].slice(-trailCap);
            }

            drawTrail(id, ctx.aircraftTrails[id]);
        }

        //hide/show ground aircraft
        group.style.display = ctx.groundAircraftHidden && (isOnGround || info.isTaxiing) ? 'none' : 'block';
        const isGroundOn = isOnGround || info.isTaxiing ? true : false
        group.setAttribute('isOnGround', isGroundOn);

        //label stuff
        updateLabel(group, info, id);

        // ATASOFT: the heading is eased inside moveAircraftTo() now (it has to
        // share the position's timeline so a turn and a move stay in step),
        // so nothing to rotate here. The speed vector still follows the nose.
        updateSpeedVector(group, info.speed ?? 0, isGroundOn);

        const offRoute = ctx.routeDeviatedIds.has(id);
        if (group.dataset.offRoute !== String(offRoute)) {
            group.dataset.offRoute = String(offRoute);
            group.classList.toggle('is-off-route', offRoute);
            const offShapes = group.__planeShapes ||
                (group.__planeShapes = group.querySelectorAll('.aircraft-plane-shape'));
            offShapes.forEach(shape => shape.classList.toggle('is-off-route', offRoute));
        }
        if (id == ctx.curentAircraftId) {
            // ATASOFT: the panel is filled from live third-party data, one
            // aircraft at a time. A single unexpected value in one aircraft's
            // panel must not abort the rest of this frame - it used to throw
            // out of the whole per-aircraft loop, so every other block on that
            // tick kept the previous position, size and panel content.
            try {
                updateOverlay(id, info);
            } catch (err) {
                console.error(`[ATASOFT] could not refresh the panel for ${id}:`, err);
            }
        }
    }

    // Remove aircraft no longer in the data
    for (const id in ctx.aircraftElements) {
        if (!newIds.has(id)) {
            const group = ctx.aircraftElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.aircraftElements[id];
            console.log(`Removed aircraft ${id}`);
            ctx.scratchpadNotes.delete(id); // flight's over - note no longer means anything

            // Also retire the trail. In selected-only mode the deleted/left
            // aircraft must not leave its old tail on the scope at all.
            retireTrail(id, ctx.trailSelectedOnly);
            delete ctx.manualFlightPlanOverrides[id];
            ctx.aircraftMotion.delete(id);

            // ATASOFT: the aircraft we were tracking landed / left the feed -
            // stop following and close its panel instead of chasing nothing.
            if (id == ctx.curentAircraftId) {
                ctx.curentAircraftId = null;
                ctx.followSelectedAircraft = false;
                hideCentreRoutePanel();
                ctx.infoOverlay.classList.remove('show');
            }
        }
    }

    // ATASOFT: the 30-second ghost track is its own layer and never changes
    // the normal trail mode above.
    drawGhostTracks(data);

    // ATASOFT: every block on the scope is now at this cycle's position, so
    // step apart the ones that landed on top of each other.

    scheduleLabelDeconflicts();

    //console.log(aircraftElements);
}

export function rotorBladePath(r) {
    const w = Math.max(0.16, r * 0.05);
    return `M${-w},${-r} L${w},${-r} L${w},${r} L${-w},${r} Z `
        + `M${-r},${-w} L${r},${-w} L${r},${w} L${-r},${w} Z`;
}

export function getPlaneIcon(type, group, heading) {
    const isGroundView = !group.classList.contains('aircraft-group');
    const zoom = isGroundView ? ctx.groundCurrentZoom : ctx.currentZoom;

    const outerG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    outerG.setAttribute('transform', `rotate(${heading})`);
    outerG.setAttribute('id', 'rotater');
    outerG.style.cursor = 'pointer';

    // ATASOFT: pick the aircraft. These are REAL top-view drawings of the
    // type - one single-piece SVG per aircraft, in public/assets/aircraft-shapes
    // and baked into src/data/AircraftShapes.js by tools/build-aircraft-shapes.mjs
    // - chosen by the feed's own model name and falling back to the type's icon
    // category. So a 737 is drawn as a 737 (two engines under a swept wing), a
    // Cessna as a high-wing single with a nose propeller, a Chinook with two
    // rotors in tandem; an unknown type still draws a real airliner rather than
    // nothing. The shapes are filled, not outlined: at the 13-16 px the scope
    // draws an aircraft, a wireframe outline is unreadable, while the filled
    // planform is instantly recognisable.
    const category = ctx.aircraftIconMap.get(type);
    const symbol = shapeForModel(type, category);
    const baseScale = isGroundView ? ctx.GROUND_GLYPH_SCALE : ctx.RADAR_GLYPH_SCALE;

    // The counter-scale group: the symbol's size is re-derived on every zoom
    // step (see the wheel handlers below) so it stays a constant number of
    // pixels on screen instead of growing with the map.
    const scaleG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    scaleG.setAttribute('class', 'aircraft-symbol-scale');
    scaleG.dataset.scale = baseScale * zoom;
    scaleG.setAttribute('transform', `scale(${scaleG.dataset.scale})`);

    // ...and the normalisation group: the drawing comes in its own coordinates
    // (1 unit = 1 metre, nose up). This one transform centres the aircraft on
    // its reported position, points the nose along -y and scales it so that its
    // own half wingspan is exactly `span` map units - measured off the drawing
    // by the build tool, never hand-written here.
    const shapeG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    shapeG.setAttribute('class', 'aircraft-symbol');
    shapeG.dataset.shape = symbol.code;
    shapeG.setAttribute('transform', symbol.transform);

    // One <path> per path in the drawing. They must stay separate: several of
    // the files carry a second path that starts with a RELATIVE command, and
    // concatenating them into a single `d` would place it wherever the first
    // path happened to end. Filling them separately also means an accent path
    // over the fuselage cannot punch a hole in the body.
    for (const d of symbol.paths) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        p.dataset.glyph = symbol.code;
        p.setAttribute('fill', symbol.fill);
        p.setAttribute('fill-rule', 'nonzero');
        // ATASOFT: the rim is a screen-space hairline (see GLYPH_STROKE_PX), so
        // the planform keeps a defined edge at every zoom instead of losing it
        // on a wide view and smearing into a grey band when zoomed in.
        p.setAttribute('stroke', ctx.GLYPH_STROKE_COLOR);
        p.setAttribute('stroke-width', ctx.GLYPH_STROKE_PX);
        p.setAttribute('vector-effect', 'non-scaling-stroke');
        p.setAttribute('stroke-linejoin', 'round');
        p.classList.add(isGroundView ? 'ground-aircraft-plane-shape' : 'aircraft-plane-shape');
        shapeG.appendChild(p);
    }

    // ATASOFT: where this aircraft's data block starts, in map units (before
    // the zoom factor the caller applies). A 747 is more than twice as wide as
    // a Cessna, so one fixed offset either clipped the light aircraft's label
    // across its wing or left the heavy's floating a mile away - the offset
    // follows the drawing's own half wingspan.
    if (!isGroundView) {
        group.dataset.radarLabelOffset = String(
            Math.max(ctx.RADAR_LABEL_OFFSET, symbol.span * baseScale + ctx.RADAR_LABEL_CLEARANCE)
        );
    }

    // ATASOFT: the rotor of a rotary-wing aircraft TURNS. The drawings already
    // carry the blades seen from above, static; on top of them a translucent
    // disc and a second blade pair are animated about the hub with an SVG
    // animateTransform, so the rotor reads as running rather than parked. It
    // runs from the moment the symbol exists, needs no JavaScript tick, and -
    // because the rotation is about the hub inside the already-normalised
    // symbol - stays correct at every zoom level and every flight heading. The
    // hub is the point where that drawing's blades actually cross (measured by
    // the build tool); a Chinook gets two, turning opposite ways.
    for (const hub of symbol.rotors || []) {
        const hubG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        hubG.setAttribute('class', 'rotor-hub');
        hubG.setAttribute('transform', `translate(${hub.x},${hub.y})`);
        hubG.setAttribute('pointer-events', 'none');

        const disc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        disc.setAttribute('class', 'rotor-disc');
        disc.setAttribute('r', hub.radius);
        disc.setAttribute('fill', symbol.fill);
        hubG.appendChild(disc);

        const spinner = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        spinner.setAttribute('class', 'rotor-blades');
        const anim = document.createElementNS('http://www.w3.org/2000/svg', 'animateTransform');
        anim.setAttribute('attributeName', 'transform');
        anim.setAttribute('type', 'rotate');
        anim.setAttribute('from', symbol.rotors.length > 1 && symbol.rotors.indexOf(hub) === 1 ? '360' : '0');
        anim.setAttribute('to', symbol.rotors.length > 1 && symbol.rotors.indexOf(hub) === 1 ? '0' : '360');
        anim.setAttribute('dur', `${ctx.ROTOR_DURATION}s`);
        anim.setAttribute('repeatCount', 'indefinite');
        spinner.appendChild(anim);

        const blades = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        blades.setAttribute('class', 'rotor-blade');
        blades.setAttribute('d', rotorBladePath(hub.radius));
        blades.setAttribute('fill', symbol.fill);
        spinner.appendChild(blades);
        hubG.appendChild(spinner);
        shapeG.appendChild(hubG);
    }

    scaleG.appendChild(shapeG);
    outerG.appendChild(scaleG);

    // ATASOFT: predictive speed vector - a thin line out of the aircraft's
    // nose showing where it will be in 1/2/3 minutes, with a dot at each
    // whole minute. Lives inside the rotating group, so heading is handled
    // for free (local -y = nose direction); only its length is updated, by
    // updateSpeedVector() on every data cycle. Radar view only. Length is in
    // true world units (not counter-scaled by zoom) so it represents real
    // distance; vector-effect keeps its stroke a constant on-screen width.
    if (!isGroundView) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        svg.setAttribute('class', 'speed-vector-group');
        svg.setAttribute('pointer-events', 'none');
        svg.style.display = 'none';

        const vline = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        vline.setAttribute('class', 'speed-vector-line');
        vline.setAttribute('x1', 0);
        vline.setAttribute('y1', 0);
        vline.setAttribute('x2', 0);
        vline.setAttribute('y2', 0);
        vline.setAttribute('stroke', '#33ccff');
        vline.setAttribute('stroke-width', 1);
        vline.setAttribute('stroke-opacity', 0.7);
        vline.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(vline);

        for (let m = 1; m <= 3; m++) {
            const tick = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            tick.setAttribute('class', 'speed-vector-tick');
            tick.dataset.min = m;
            tick.setAttribute('cx', 0);
            tick.setAttribute('cy', 0);
            tick.setAttribute('r', 0.6);
            tick.setAttribute('fill', '#33ccff');
            svg.appendChild(tick);
        }

        // Behind the plane glyph so the icon stays on top
        outerG.insertBefore(svg, scaleG);
    }

    // ATASOFT: clicking the aircraft symbol itself opens its info panel. One
    // click, not two: the symbol is the thing an ATC aims at, and a dblclick
    // handler is both harder to hit and - if a click handler is added beside it
    // - loses a race with it, because the browser fires click, click, then
    // dblclick. Selecting is also one-way on purpose: a reflex double-click (or
    // clicking the same aircraft again) leaves its panel open and showing that
    // aircraft, and it is closed with the panel's own X. displayOverlay's
    // toggle stays where it belongs, on the data block, where a single click is
    // already the label drag.
    const ownerId = group.id.replace(/^ac-/, '');
    outerG.addEventListener('click', (e) => {
        e.stopPropagation();
        if (ctx.aircraftData[ownerId]) selectAircraftById(ownerId);
    });

    group.insertBefore(outerG, group.firstChild);
}

export function rotatePlaneIcon(group, heading) {
    const rotater = group.querySelector('#rotater');
    if (rotater == null) return;
    rotater.setAttribute('transform', `rotate(${heading})`);
}

export function updateSpeedVector(group, speedKts, isOnGround) {
    const vg = group.querySelector('.speed-vector-group');
    if (!vg) return;
    if (!ctx.speedVectorEnabled || isOnGround || !(speedKts >= 30)) {
        vg.style.display = 'none';
        return;
    }
    vg.style.display = '';
    const unitsPerMinute = (speedKts / 60) * ctx.NM_TO_UNITS; // knots -> NM/min -> world units
    // ATASOFT: never draw beyond SPEED_VECTOR_MAX_NM. A 640 kt target's
    // "2 minute" vector used to run ~21 NM - across the whole 20 NM scope - and
    // read as a heading line instead of a range prediction. The line stops at
    // the cap; only the whole-minute ticks that still fit are shown.
    const maxMinutes = Math.min(ctx.speedVectorMinutes, ctx.SPEED_VECTOR_MAX_NM / Math.max(unitsPerMinute / ctx.NM_TO_UNITS, 1e-6));
    const line = vg.querySelector('.speed-vector-line');
    if (line) line.setAttribute('y2', -unitsPerMinute * maxMinutes);
    vg.querySelectorAll('.speed-vector-tick').forEach(tick => {
        const m = parseInt(tick.dataset.min, 10);
        if (m > maxMinutes + 1e-6) {
            tick.style.display = 'none';
        } else {
            tick.style.display = '';
            tick.setAttribute('cy', -unitsPerMinute * m);
            // ATASOFT: a tick is a screen marker, not map artwork. 0.6 world
            // units was 0.3 px on a wide view (invisible), so the minute dots
            // only appeared after zooming in; convert a fixed 2.2 px instead.
            tick.setAttribute('r', 2.2 * getWorldUnitsPerPixel());
        }
    });
}

export function refreshAllSpeedVectors() {
    document.querySelectorAll('#map-svg .aircraft-group').forEach(group => {
        const id = group.id.replace(/^ac-/, '');
        const ac = ctx.aircraftData[id];
        if (!ac) return;
        const onGround = ac.isOnGround === true || ac.isTaxiing === true;
        updateSpeedVector(group, ac.speed ?? 0, onGround);
    });
}

export function clearTrailsExceptSelected() {
    if (!ctx.trailSelectedOnly) return;
    // Fading groups no longer carry a trail-<id> id, so they cannot be matched
    // to an aircraft any more. In selected-only mode every one of them belongs
    // to a previous selection and must go now, not after the fade timer.
    for (const entry of ctx.fadingTrails.splice(0)) {
        clearTimeout(entry.timer);
        entry.el.remove();
    }
    const keepId = ctx.curentAircraftId ? `trail-${ctx.curentAircraftId}` : null;
    document.querySelectorAll('#map-svg .trail').forEach(el => {
        if (!keepId || el.id !== keepId) el.remove();
    });
    for (const id of Object.keys(ctx.aircraftTrails)) {
        if (id === ctx.curentAircraftId) continue;
        delete ctx.aircraftTrails[id];
        delete ctx.trailSegmentCounts[id];
    }
    for (const id of Object.keys(ctx.trailSegmentCounts)) {
        if (id === ctx.curentAircraftId) continue;
        delete ctx.trailSegmentCounts[id];
    }
}

export function clearAllTrails() {
    document.querySelectorAll('#map-svg .trail').forEach(el => el.remove());
    const ghostLayer = document.getElementById('ghost-tracks-layer');
    if (ghostLayer) ghostLayer.textContent = '';
    // Tracks that are mid-fade are .trail elements too, so they are already
    // gone - but their timers must not outlive them.
    for (const entry of ctx.fadingTrails.splice(0)) {
        clearTimeout(entry.timer);
        entry.el.remove();
    }
    for (const id of Object.keys(ctx.aircraftTrails)) delete ctx.aircraftTrails[id];
    for (const id of Object.keys(ctx.trailSegmentCounts)) delete ctx.trailSegmentCounts[id];
}

export function fadeTrailElement(el) {
    if (!el || el.__retired) return;
    el.__retired = true;
    el.removeAttribute('id');
    el.classList.add('trail-fading');
    void el.getBoundingClientRect(); // commit the starting opacity first
    el.style.opacity = '0';

    const entry = { el, timer: 0 };
    entry.timer = setTimeout(() => {
        el.remove();
        const i = ctx.fadingTrails.indexOf(entry);
        if (i !== -1) ctx.fadingTrails.splice(i, 1);
    }, ctx.TRAIL_FADE_MS + 500);
    ctx.fadingTrails.push(entry);

    while (ctx.fadingTrails.length > ctx.TRAIL_FADE_LIMIT) {
        const oldest = ctx.fadingTrails.shift();
        clearTimeout(oldest.timer);
        oldest.el.remove();
    }
}

export function retireTrail(id, immediate) {
    if (ctx.trailSelectedOnly) immediate = true;
    const el = document.getElementById(`trail-${id}`);
    if (el) {
        if (immediate) {
            el.remove();
        } else {
            fadeTrailElement(el);
        }
    }
    delete ctx.aircraftTrails[id];
    delete ctx.trailSegmentCounts[id];
}

export function altitudeToColor(alt) {
    if (alt === null || alt === undefined || isNaN(alt)) return '#8a93b8';
    const clamped = Math.max(0, Math.min(38000, alt));
    const t = clamped / 38000;
    const hueStart = 40;   // amber near the ground
    const hueEnd = 262;    // ATASOFT purple at cruise altitude
    const hue = hueStart + (hueEnd - hueStart) * t;
    return `hsl(${hue.toFixed(0)}, 88%, ${(62 - t * 8).toFixed(0)}%)`;
}

export function drawGhostTracks(source = ctx.aircraftData) {
    const layer = ghostTracksLayer();
    if (!layer) return;
    layer.textContent = '';
    if (!ctx.ghostTracksEnabled || ctx.replayMode) return;
    const feed = source && typeof source === 'object' ? source : {};
    for (const [id, info] of Object.entries(feed)) {
        if (!info || typeof info !== 'object') continue;
        // Server trail first (it covers every aircraft even when the normal
        // trail is Off). It is written once per ~3 s upstream refresh, so its
        // last 11 points are the requested 30 seconds. The local history is the
        // fallback and is written once per ~1 s poll (30 points).
        const serverTrail = Array.isArray(info.trail) && info.trail.length > 0;
        const rawTrail = serverTrail ? info.trail : (ctx.aircraftTrails[id] || []);
        const points = ghostTrail(rawTrail, serverTrail ? 11 : 30);
        if (points.length < 2) continue;
        const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        ghost.setAttribute('class', 'ghost-track');
        ghost.setAttribute('fill', 'none');
        ghost.setAttribute('stroke', '#9ec5ff');
        ghost.setAttribute('stroke-width', '1');
        ghost.setAttribute('stroke-opacity', '0.34');
        ghost.setAttribute('stroke-linecap', 'round');
        ghost.setAttribute('stroke-linejoin', 'round');
        ghost.setAttribute('vector-effect', 'non-scaling-stroke');
        ghost.setAttribute('d', points.map((point, index) =>
            `${index ? 'L' : 'M'}${point.x.toFixed(3)},${point.y.toFixed(3)}`).join(' '));
        layer.appendChild(ghost);
    }
}

function trailSegmentCurve(points, index) {
    const a = points[index - 1];
    const b = points[index];
    const before = points[Math.max(0, index - 2)] || a;
    const after = points[index + 1] || b;
    return {
        p0: a,
        p1: { x: a.x + (b.x - before.x) / 6, y: a.y + (b.y - before.y) / 6 },
        p2: { x: b.x - (after.x - a.x) / 6, y: b.y - (after.y - a.y) / 6 },
        p3: b,
    };
}

function splitTrailCurve(curve, t) {
    const mix = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const p01 = mix(curve.p0, curve.p1);
    const p12 = mix(curve.p1, curve.p2);
    const p23 = mix(curve.p2, curve.p3);
    const p012 = mix(p01, p12);
    const p123 = mix(p12, p23);
    const mid = mix(p012, p123);
    return [
        { p0: curve.p0, p1: p01, p2: p012, p3: mid },
        { p0: mid, p1: p123, p2: p23, p3: curve.p3 },
    ];
}

function trailCurvePath(curve) {
    return `M${curve.p0.x.toFixed(3)},${curve.p0.y.toFixed(3)} C${curve.p1.x.toFixed(3)},${curve.p1.y.toFixed(3)} ` +
        `${curve.p2.x.toFixed(3)},${curve.p2.y.toFixed(3)} ${curve.p3.x.toFixed(3)},${curve.p3.y.toFixed(3)}`;
}

function splitTrailCurvePaths(nodes, curve) {
    const parts = nodes.length;
    let piece = curve;
    for (let k = 0; k < parts; k++) {
        let left = piece;
        if (k < parts - 1) {
            const split = splitTrailCurve(piece, 1 / (parts - k));
            left = split[0];
            piece = split[1];
        }
        nodes[k].setAttribute('d', trailCurvePath(left));
    }
}

function appendSampledTrailSegment(group, curve, altA, altB, parts, width, asTail) {
    const container = asTail ? document.createElementNS('http://www.w3.org/2000/svg', 'g') : group;
    if (asTail) container.classList.add('trail-tail');
    const nodes = [];
    for (let k = 0; k < parts; k++) {
        const sub = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        sub.classList.add('trail-segment');
        sub.setAttribute('fill', 'none');
        sub.setAttribute('stroke', trailColorForAltitude(altA + (altB - altA) * ((k + 0.5) / parts)));
        sub.setAttribute('stroke-width', width);
        sub.setAttribute('stroke-linecap', 'round');
        sub.setAttribute('stroke-linejoin', 'round');
        container.appendChild(sub);
        nodes.push(sub);
    }
    splitTrailCurvePaths(nodes, curve);
    if (asTail) group.appendChild(container);
    return asTail ? container : null;
}

export function drawTrail(id, points) {
    const trailsLayer = document.getElementById('trails-layer');
    if (!trailsLayer) return;
    let group = document.getElementById(`trail-${id}`);

    if (!group) {
        group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('id', `trail-${id}`);
        group.classList.add('trail');
        trailsLayer.appendChild(group);
        ctx.trailSegmentCounts[id] = 0;
        group.dataset.firstPoint = '';
    }

    if (points.length < 2) return;

    // If the oldest points were dropped (the 20 000 point safety ceiling), every
    // stored index is off by however many were removed: clear once and rebuild.
    // This happens hours into a flight, never in normal use.
    const firstX = points[0].x.toFixed(4), firstY = points[0].y.toFixed(4);
    if (group.dataset.firstPoint !== `${firstX},${firstY}`) {
        group.dataset.firstPoint = `${firstX},${firstY}`;
        while (group.firstChild) group.removeChild(group.firstChild);
        group.__tail = null;
        ctx.trailSegmentCounts[id] = 0;
    }

    // The provisional end segment is always replaced: it was drawn without the
    // point that has just arrived.
    if (group.__tail) {
        group.__tail.remove();
        group.__tail = null;
        group.__tailEnd = null;
    }

    const appendSegment = (index, provisional) => {
        const d = trailSegmentPath(points, index, provisional);
        if (!d) return null;
        const a = points[index - 1];
        const b = points[index];
        const seg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        seg.classList.add('trail-segment');
        seg.setAttribute('d', d);
        seg.setAttribute('fill', 'none');
        // ATASOFT: a trail is a screen-width line. `currentZoom` is a zoom
        // FACTOR, not world-units-per-pixel, so using it here made a trail get
        // thicker as it got steeper zoom steps (1 px -> ~2 px -> ~4 px).
        const u = getWorldUnitsPerPixel();
        // ATASOFT: taxi/ground-roll portions of the trail (takeoff/landing
        // roll, taxiing) are drawn dashed, grey and semi-transparent instead
        // of the vivid altitude color, so they read as a quiet reference
        // line rather than clutter on top of the airport ground diagram.
        // isOverAirport is also checked (precomputed at push time, not here)
        // so airborne-but-low segments over an airport are drawn quietly too.
        // Either endpoint marks the segment so C++ (radar_traffic.cpp) and the
        // browser dash exactly the same pieces.
        const ground = a.onGround || b.onGround || a.isOverAirport || b.isOverAirport;
        if (ground) {
            seg.setAttribute('stroke', '#9aa3c9');
            seg.setAttribute('stroke-opacity', '0.45');
            seg.setAttribute('stroke-dasharray', `${3 * u},${2.5 * u}`);
            seg.dataset.ground = '1';
        } else {
            seg.setAttribute('stroke', trailSegmentColor(a, b));
        }
        // v10.0.0: one step thicker than the old 1 px trail (1.4 px in screen
        // space, the same weight radar.cpp draws), still zoom-independent.
        seg.setAttribute('stroke-width', 1.4 * u);
        seg.setAttribute('stroke-linecap', 'round');
        seg.setAttribute('stroke-linejoin', 'round');
        if (!ground) {
            const altA = Number(a.alt);
            const altB = Number(b.alt);
            const lengthPx = u > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / u : 0;
            const parts = Number.isFinite(altA) && Number.isFinite(altB)
                ? trailColorSampleCount(altA, altB, lengthPx) : 1;
            if (parts > 1) {
                return appendSampledTrailSegment(group, trailSegmentCurve(points, index), altA, altB, parts, 1.4 * u, provisional);
            }
        }
        group.appendChild(seg);
        return seg;
    };

    // Segments 1 .. n-2 are final (the one after them is known).
    const finalCount = points.length - 2;
    const drawn = ctx.trailSegmentCounts[id] || 0;
    for (let i = Math.max(1, drawn + 1); i <= finalCount; i++) appendSegment(i, false);
    if (finalCount > drawn) ctx.trailSegmentCounts[id] = finalCount;

    // ...and the newest leg, whose far end follows the symbol between polls
    // (see updateTrailHead). It starts at the second-newest point: the newest
    // one is where the symbol was when this poll arrived, which lies on the
    // curve, so one segment covers both.
    group.__tail = appendSegment(points.length - 1, true);
    group.__tailFrom = points[points.length - 2] || null;
    group.__tailPrev = points[Math.max(0, points.length - 3)] || null;
    group.__tailEnd = null;
}

export function updateTrailHead(id, state) {
    let group = state.trailEl;
    if (!group || !group.isConnected) {
        group = document.getElementById(`trail-${id}`);
        state.trailEl = group || null;
    }
    // A track that is fading is history now - never extend its tail.
    if (!group || group.__retired || !group.__tail || !group.__tailFrom) return;
    const x = state.x, y = state.y;
    const last = group.__tailEnd;
    if (last && Math.abs(last.x - x) < 1e-4 && Math.abs(last.y - y) < 1e-4) return;
    const a = group.__tailFrom;
    const before = group.__tailPrev || a;
    const curve = {
        p0: a,
        p1: { x: a.x + (x - before.x) / 6, y: a.y + (y - before.y) / 6 },
        p2: { x: x - (x - a.x) / 6, y: y - (y - a.y) / 6 },
        p3: { x, y },
    };
    if (group.__tail.children && group.__tail.children.length > 1) {
        splitTrailCurvePaths([...group.__tail.children], curve);
    } else {
        group.__tail.setAttribute('d', trailCurvePath(curve));
    }
    group.__tailEnd = { x, y };
}

export function updateConnector(group) {
    const text = group.querySelector("text");
    const bbox = text.getBBox();
    const connector = group.querySelector(".label-connector");
    const label = group.querySelector(".aircraft-label");
    if (!label || !connector) return;

    // ATASOFT: a screen-space hairline (the label connector is drawn at a fixed
    // 1 px so it stays crisp instead of scaling with the map).
    connector.setAttribute("stroke-width", 0.8);
    connector.setAttribute("vector-effect", "non-scaling-stroke");

    // The block's side belongs to the aircraft, not to the scope: it is decided
    // in updateLabel() and stored on the label. This used to be a module-level
    // `textAlign` flag that every aircraft shared, so one block flipping to the
    // left of its symbol flipped every other block with it (and left them
    // sitting on top of their own symbol).
    text.setAttribute('text-anchor', label.dataset.anchor === 'end' ? 'end' : 'start');

    // A label with no text yet has an empty box: nothing to connect to.
    if (!bbox.width && !bbox.height) {
        connector.setAttribute('display', 'none');
        return;
    }

    // Meet the block in the middle of its own text box, so the leader line reads
    // the same whether the block is on the right or the left of the aircraft.
    const fromX = bbox.x + bbox.width / 2;
    const fromY = bbox.y + bbox.height / 2;

    // Set line attributes (converted into group-relative coords)
    connector.setAttribute("x1", fromX);
    connector.setAttribute("y1", fromY);
    connector.setAttribute("x2", 0);
    connector.setAttribute("y2", 0);
}
