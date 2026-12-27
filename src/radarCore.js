// Core radar module: remaining charts, data polling, settings, runway aids and shared radar helpers extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import GroundOffsets from "../src/data/GroundOffsets.js?v=444292522";
import ChartOffsets from '../src/data/ChartOffsets.js?v=444292522';
import ChartPlacement from '../src/data/ChartPlacement.js?v=444292522';
import { openGroundView, refreshGroundView, toggleGroundView, updateGroundViewTraffic, closeGroundView, isGroundViewOpen, restoreGroundView } from './groundView.js?v=444292522';
import fixes from '../src/data/fixes.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import RunwayThresholds from '../src/data/RunwayThresholds.js?v=444292522';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=444292522';
import { SCOPE_ALERT_DEFAULT_RADIUS_NM, SCOPE_ASSUMED_POSITION, SCOPE_MANUAL_POSITIONS, createAirspaceWatcher, loadScopeAlertSettings, saveScopeAlertSettings, pickOutboundField, positionsHeldForField, staffedPositionsAt, dutyPositionsFor, resolveScopePositions, playScopeChime, unlockScopeAudio, setChimeListener, centreCodeForField } from './scopeAlerts.js?v=444292522';
import { claimsForName, claimKeys, newClaims, sameClaimKeys, lostClaims, claimRadarPlan, describeClaim, airspaceFieldFor } from './positionClaim.js?v=444292522';
import { getAirspaceZone, setAirspaceMapPointResolver, circleZone, zoneContains, zoneEdgeDistance, zonePathData, zoneContainsForStation, zoneFingerprint } from './airspace.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { generateSquawk } from './squawk.js?v=444292522';
import { vectorTo, hdgReadoutText } from './vectorTool.js?v=444292522';
import { whatIfVector } from './v101/whatIf.js?v=444292522';
import { normalizeTraffic } from './v101/shared.js?v=444292522';
import { refreshAirportFlights, filedPlansFor, filedListFor } from './airportFlights.js?v=444292522';

let v101ScopeZoomHook = null;
import { createFplWatcher, summariseFiledArrivals, summariseFiledDepartures, entryMatchesField, FPL_ALERT_POSITIONS } from './fplAlerts.js?v=444292522';
import { initFlightBoard, onFlightBoardChange, flightKeyFor, getFlightField, getFlightRecord, formatFlightMeta, setFlightField, applyFlightPatch, applyFlightBoardToAircraft, isFlightBoardShared, flushFlightBoard, setFlightBoardClaimProvider, getFlightAmendmentPermission, getLastAmendmentBlock, claimFromPositions } from './flightBoard.js?v=444292522';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=444292522';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal } from './voice.js?v=444292522';
import { createSentenceHelper, isSentenceHelperEnabled, setSentenceHelperEnabled } from './sentenceHelper.js?v=444292522';
import { assetUrl } from './assetUrl.js?v=444292522';
import { initTrafficHeatmapModule, observeTrafficLoad } from './trafficHeatmap.js?v=444292522';
import { initTeamModeModule, updateTeamTraffic } from './teamMode.js?v=444292522';
import { declutterSvgLabels } from './chartClarity.js?v=444292522';
import { clearStationAlertCards, reconcileCentreAdviceCards, reconcileTrafficCards, renderRoutePreview, setAtasoftStatus, updateApproachAlerts, updateDensityFlowAlert, updateFplAlerts, updateHandoffAlerts, updateRunwayChangeAlert } from './toast.js?v=444292522';
import { drawFixes, localAtcName, myAtcPositions, refreshFixPresentation, renderAtcMapLabels, renderAtcOverlay, renderScopeMarks, scopeCallsignsFor, scopePositionsAt, scopeRosterKnown, updateScopeAirspace } from './badge.js?v=444292522';
import { applyGroundChartVisibility, loadAirportData, updateGroundAircraftLayer } from './split.js?v=444292522';
import { overlaySetup, selectAircraftById, setupScratchpad } from './drawer.js?v=444292522';
import { applyFlightBoardToTables, applyPublishedAtisToGenerator, atisLetter, getAirlineIcao, initFlightStripsPanel, loadApproachList, loadTopDown, reapplyAtisApproachSelection, refreshAirportOverview, refreshAtisApproachStatus, renderFlightStrips, setWinds, syncFlightOpsCard, updateAirportSelector, updateArrivals, updateDepartures } from './panel.js?v=444292522';
import { altitudeToColor, clearAllTrails, refreshAllSpeedVectors, updateAircraftLayer } from './telemetry.js?v=444292522';
import { reflowAircraftLabels, refreshAllLabels } from './hover.js?v=444292522';

export function chartOffsetTransform(icao, kind = 'ground') {
    const parts = [];
    // ChartOffsets first (translation only), then the placement entry, which is
    // the measured fit and may also scale/rotate. They compose, so an airport
    // that had an offset and later got a full placement keeps both.
    const off = ChartOffsets[icao];
    if (off && (Number(off.x) || Number(off.y))) {
        parts.push(`translate(${Number(off.x) || 0},${Number(off.y) || 0})`);
    }
    const place = ChartPlacement[icao] && ChartPlacement[icao][kind];
    if (place) {
        const x = Number(place.x) || 0, y = Number(place.y) || 0;
        const s = Number(place.s), rot = Number(place.rot);
        if (x || y) parts.push(`translate(${x},${y})`);
        if (Number.isFinite(s) && s !== 1) parts.push(`scale(${s})`);
        if (Number.isFinite(rot) && rot) parts.push(`rotate(${rot})`);
    }
    return parts.length ? parts.join(' ') : null;
}

export function applyPinkChartAccents(root) {
    if (!root) return;
    const norm = s => String(s || '').trim().toLowerCase();
    // read the layer names off the attribute (not a g[inkscape\:label] selector),
    // because the same helper runs on charts parsed as HTML on the map and as
    // strict XML in the ground panel, and the escaped selector only matches the
    // HTML-parsed ones.
    for (const g of root.querySelectorAll('g')) {
        const label = norm(g.getAttribute('inkscape:label'));
        if (!label) continue;
        if (ctx.PINK_LABEL_LAYERS.includes(label)) {
            // designators: taxiway/runway letters and the apron names
            g.querySelectorAll('text, tspan').forEach(t => {
                // ATASOFT: override fill/stroke through the style object instead
                // of removing the whole style attribute - the chart sizes its
                // lettering with font-size inside that same attribute, so
                // dropping it made every pink label render at the SVG default
                // (16px) and blow up to several times its drawn size.
                t.style.setProperty('fill', ctx.CHART_PINK, 'important');
                t.style.setProperty('stroke', 'none', 'important');
                t.style.setProperty('font-weight', '600');
            });
        } else if (ctx.PINK_SHAPE_LAYERS.includes(label)) {
            // terminals, hangars and the runway outlines themselves. Only the
            // stroke is pinked here - the fill is owned by the caller's layer
            // styling (applyChartMapStyle on the map, the layer pass in the
            // ground panel), so pavement keeps whatever fill that gave it.
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                el.style.setProperty('stroke', ctx.CHART_PINK, 'important');
            });
        }
    }
}

export function applyApproachChartStyle(root) {
    if (!root) return;
    root.setAttribute('data-chart-kind', 'approach');
    root.querySelectorAll('g').forEach(g => {
        const label = String(g.getAttribute('inkscape:label') || '').trim().toLowerCase();
        if (!label.includes('centerline') && !label.includes('centreline')) return;
        g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
            el.setAttribute('stroke', '#7dffb2');
            el.setAttribute('stroke-width', '1.2');
            el.setAttribute('vector-effect', 'non-scaling-stroke');
        });
    });
}

export function applyChartLabelScale(root, options = {}) {
    if (!root) return;
    const texts = root.querySelectorAll('text');
    if (!texts.length) return;
    const minPx = Number.isFinite(options.minPx) ? options.minPx : ctx.CHART_LABEL_MIN_PX;
    const maxPx = Number.isFinite(options.maxPx) ? options.maxPx : ctx.CHART_LABEL_MAX_PX;

    // screen pixels per chart unit (uniform scale - the charts are only
    // translated/rotated, never skewed).
    //
    // ATASOFT: take the scale from the first label that is actually on screen,
    // not simply the first one in the DOM. The range-ring layer starts with its
    // 1 NM label, and on a normal wide view that ring is display:none - whose
    // getScreenCTM() is null. This used to return before scaling anything, so
    // every ring label and chart designator grew with the zoom instead of
    // keeping its screen size.
    let k = 0;
    for (const t of texts) {
        const m = t.getScreenCTM();
        if (m && (m.a || m.b)) {
            k = Math.hypot(m.a, m.b) || 0;
            break;
        }
    }
    // A hidden chart (the normal state of the map's ground layer before GROUND
    // is pressed) has no screen CTM. Falling out here left its labels at the
    // drawn size until much later, which is how designators grew into the
    // enormous overlaps on the airport. The map's own viewBox/client width is
    // always available, and it also sanity-checks a stale or fractional CTM.
    // Use the chart's OWN outer SVG, not always the main scope: the ground
    // panel is zoomed independently, so borrowing the radar's scale there
    // would produce the same giant labels this check is meant to prevent.
    const ownerSvg = root.ownerSVGElement || (root.tagName && root.tagName.toLowerCase() === 'svg' ? root : null);
    const mapK = mapPixelsPerUnit(ownerSvg);
    if (!k || !mapK || k > mapK * 8 || k < mapK / 8) k = mapK;
    if (!k) return;

    texts.forEach(t => {
        if (!t.dataset.chartFs) {
            // what this label was drawn at, in the chart's own units
            const fs = parseFloat(getComputedStyle(t).fontSize);
            if (!fs) return;
            t.dataset.chartFs = String(fs);
        }
        const naturalPx = parseFloat(t.dataset.chartFs) * k;
        const targetPx = Math.min(maxPx, Math.max(minPx, naturalPx));
        t.style.fontSize = (targetPx / k) + 'px';
    });
    // E20: after resizing, shift overlapping chart labels apart and hide the
    // ones that still cannot fit, so designators never print on each other.
    try { declutterSvgLabels(root); } catch (_) { /* a chart without layout still draws */ }
}

export function mapPixelsPerUnit(svg = null) {
    svg = svg || document.getElementById('map-svg');
    if (!svg) return 0;
    // v10.0.0 (turn 20): the scope viewBox is square while the window is not,
    // so preserveAspectRatio (xMidYMid meet) scales user units to screen by
    // min(width / viewBox.width, height / viewBox.height), not by width alone.
    // Using width alone made every `u = 1 / k` size (posture badge, fix
    // symbols, labels, flight trail) render 0.625x too small on a 1440x900
    // window: the C/T/G boxes were 15 px instead of the coded 24 px and the
    // 1.4 px flight trail drew at 0.875 px, while the Windows scope draws in
    // true screen pixels. getScreenCTM() is the live screen scale (it also
    // follows any CSS zoom), so `u` really is world units per screen pixel.
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && ctm.a > 0) return ctm.a;
    const box = svg.viewBox && svg.viewBox.baseVal;
    if (!box || !(box.width > 0)) return 0;
    const rect = typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null;
    const width = (rect && rect.width) || svg.clientWidth || 0;
    const height = (rect && rect.height) || svg.clientHeight || 0;
    if (!(width > 0)) return 0;
    const sx = width / box.width;
    const sy = box.height > 0 && height > 0 ? height / box.height : 0;
    return sy > 0 ? Math.min(sx, sy) : sx;
}

export function applyChartMapStyle(root) {
    if (!root) return;

    // ATASOFT: a chart line is a 1-screen-pixel hairline, and it is asked for as
    // such: `non-scaling-stroke` keeps the weight in device pixels whatever the
    // scope's zoom, so no zoom path (wheel or not) can leave a fat line behind.
    // See CHART_STROKE_PX for the magenta-slab this replaced.
    root.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
        // drop the chart's own black fills/strokes - invisible on the dark map
        el.removeAttribute('fill');
        el.removeAttribute('style');
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', ctx.CHART_LINE);
        el.setAttribute('stroke-width', ctx.CHART_STROKE_PX);
        el.setAttribute('vector-effect', 'non-scaling-stroke');
    });

    for (const g of root.querySelectorAll('g')) {
        const label = String(g.getAttribute('inkscape:label') || '').trim().toLowerCase();
        if (label === 'runways / buildings') {
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                if (el.getAttribute('fill') === 'none') el.setAttribute('fill', ctx.CHART_PAVEMENT_FILL);
            });
        } else if (label === 'taxiways / ramps') {
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                if (el.getAttribute('fill') === 'none') el.setAttribute('fill', ctx.CHART_RAMP_FILL);
            });
        }
    }

    applyPinkChartAccents(root);
    applyChartLabelScale(root);
}

export function setActiveChartSvg(chartEl, options) {
    options = options || {};
    if (!chartEl) return;
    ctx.chartScaleTargets.set(chartEl, options);
    ctx.activeChartScale = 0; // force one pass for the new chart
    refreshChartPresentation(true);
}

export function refreshChartPresentation(force = false) {
    let k = 0;
    for (const chart of ctx.chartScaleTargets.keys()) {
        if (!chart.isConnected) {
            ctx.chartScaleTargets.delete(chart);
            continue;
        }
        const m = chart.getScreenCTM && chart.getScreenCTM();
        if (!m) continue; // hidden, or the scope is not laid out yet
        const scale = Math.hypot(m.a, m.b);
        if (scale) { k = scale; break; }
    }
    if (!k) return;
    if (!force && ctx.activeChartScale && Math.abs(k - ctx.activeChartScale) / k < 0.02) return;
    ctx.activeChartScale = k;
    for (const [chart, options] of ctx.chartScaleTargets) {
        if (chart.isConnected) applyChartLabelScale(chart, options);
    }
}

export function approachAidsVisible() {
    return {
        lines: ctx.approachLinesEnabled && (!ctx.approachAtisAuto || ctx.atisApproachAllowed),
        cones: ctx.ilsConesEnabled && (!ctx.approachAtisAuto || ctx.atisApproachAllowed),
    };
}

export function sameOriginLogoUrl(value) {
    const raw = String(value || '').trim();
    const m = raw.match(/^https?:\/\/(?:www\.)?atc24radar\.atasoft\.xyz(\/.*)$/i);
    return m ? m[1] : raw;
}

export function mapZoomWidthBounds(initialWidth) {
    const fitted = Number(initialWidth);
    if (!Number.isFinite(fitted) || fitted <= 0) return null;
    return {
        min: Math.min(fitted, ctx.MAP_MAX_ZOOM_IN_WIDTH),
        max: fitted,
    };
}

export function clampMapViewBoxWidth(width, initialWidth) {
    const bounds = mapZoomWidthBounds(initialWidth);
    if (!bounds || !Number.isFinite(width)) return width;
    return Math.min(bounds.max, Math.max(bounds.min, width));
}

export function postGoAround(icao, runway, callsign, type) {
    try {
        const airport = String(icao || '').trim().toUpperCase();
        const rwy = String(runway || '').trim().toUpperCase();
        const call = String(callsign || '').trim().toUpperCase().slice(0, 16);
        if (!/^[A-Z]{4}$/.test(airport) || !/^[A-Z0-9]{1,4}$/.test(rwy) || !call) return;
        // A group can contain the same event only once, but this also absorbs a
        // duplicated poll without suppressing a real second go-around later.
        const bucket = Math.floor(Date.now() / 10000);
        const key = `${airport}|${rwy}|${call}|${bucket}`;
        if (ctx.postedGoArounds.has(key)) return;
        ctx.postedGoArounds.add(key);
        if (ctx.postedGoArounds.size > 160) {
            const oldest = ctx.postedGoArounds.values().next().value;
            ctx.postedGoArounds.delete(oldest);
        }
        const session = window.ATASOFT_SESSION;
        if (session && session.guest) return;
        const t = String(type || '').trim().toUpperCase().slice(0, 8);
        fetch(`${ctx.apiBase}/api/goarounds`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-ATASOFT-CSRF': window.ATASOFT_CSRF || '',
            },
            body: JSON.stringify({
                airport,
                runway: rwy,
                callsign: call,
                type: /^[A-Z0-9]{1,8}$/.test(t) ? t : '',
                ts: Math.floor(Date.now() / 1000),
            }),
        }).catch(() => { /* the statistic is best-effort */ });
    } catch (_) { /* a failed statistic must never break the alert */ }
}

export function activateStation(value) {
    const changed = setActiveStation(value);
    if (!changed) return false;
    resetCentreTrafficAdvice();
    cancelSpeech();
    clearStationAlertCards();
    ctx.scopeNoPositionNotices.clear();
    try { ctx.approachWatcher.reset(); } catch (_) {}
    try { ctx.handoffWatcher.reset(); } catch (_) {}
    return true;
}

export function approachLinesForStation(station) {
    const info = station ? airportInfo[station] : null;
    const runways = info && Array.isArray(info.runways) ? info.runways : [];
    const key = `${station}|${runways.join(',')}`;
    if (ctx.approachLineCache.key === key) return ctx.approachLineCache.lines;
    const lines = [];
    for (const rwy of runways) {
        // One source of truth: the same lookup the cone, the centreline and the
        // route builder use (main.js: getRunwayAidGeometry).
        const line = ctx.approachLines.getApproachLine(station, rwy);
        if (!line) continue;
        lines.push({ key: line.key, icao: station, rwy, inbound: line.inbound, line });
    }
    ctx.approachLineCache = { key, lines };
    return lines;
}

export function frequencyFor(station, position) {
    const info = airportInfo[station];
    const published = (role) => {
        const freq = info && info.frequency ? Number(info.frequency[role]) : NaN;
        return Number.isFinite(freq) && freq > 0 ? freq : NaN;
    };
    const direct = published(position);
    if (Number.isFinite(direct)) return direct.toFixed(3);
    if (position === 'GND') {
        const tower = published('TWR');
        if (Number.isFinite(tower)) return `${tower.toFixed(3)} (via TWR)`;
        const centre = published('CTR');
        if (Number.isFinite(centre)) return `${centre.toFixed(3)} (via CTR)`;
    }
    return '';
}

export function towerFrequencyFor(station) {
    return frequencyFor(station, 'TWR');
}

export function outboundFieldChoices(capUnits) {
    const key = String(Math.round(capUnits));
    if (ctx.outboundFieldCache.has(key)) return ctx.outboundFieldCache.get(key);
    const svg = document.getElementById('map-svg');
    const list = Object.keys(GroundOffsets)
        // Only an airspace somebody actually publishes a position for is a
        // handoff target. A UNICOM field (a station the airport records do not
        // contain at all) has no controller to hand anything to, so the card
        // names the next real sector instead of a tower nobody answers.
        .filter(code => airportInfo[stationGroupFor(code)])
        .map((code) => {
            const point = GroundOffsets[code];
            const zone = svg ? getAirspaceZone(svg, code, capUnits) : null;
            return {
                code,
                x: point.x,
                y: point.y,
                contains: zone ? (x, y) => zoneContains(zone, x, y) : null,
                edgeDistance: zone ? (x, y) => zoneEdgeDistance(zone, x, y) : null,
            };
        });
    if (list.some(field => field.contains)) ctx.outboundFieldCache.set(key, list);
    return list;
}

export function stationGroupFor(icao) {
    const code = String(icao || '').toUpperCase();
    return ctx.stationMap.get(code) || code;
}

export function fieldLabelFor(icao) {
    const code = String(icao || '').toUpperCase();
    const info = airportInfo[code];
    const name = info && typeof info.name === 'string' ? info.name.trim() : '';
    return name || code;
}

export function contactForField(icao) {
    const code = String(icao || '').toUpperCase();
    if (!code) return '';
    const station = stationGroupFor(code);
    const control = frequencyFor(station, 'CTR');
    if (control) return `${fieldLabelFor(station)} Control ${control}`;
    const tower = frequencyFor(code, 'TWR');
    if (tower) return `${fieldLabelFor(code)} Tower ${tower}`;
    return fieldLabelFor(code);
}

export function outboundContactsFor(data, ids, station) {
    const list = Array.isArray(ids) ? ids : [];
    // The range the alerts already watch, never narrower than 30 NM: a
    // neighbour named from further away than the sector itself would be a
    // guess, not a handoff.
    const limitUnits = Math.max(Number(ctx.scopeAlertSettings.radiusNM) || 0, 30) * ctx.NM_TO_UNITS;
    const fields = outboundFieldChoices(limitUnits);
    const groups = new Map();

    for (const id of list) {
        const info = data ? data[id] : null;
        const callsign = scopeCallsignsFor(data, [id])[0] || String(id);
        const position = info && info.position;
        let contact = '';
        if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
            const target = pickOutboundField({
                x: position.x / 100,
                y: position.y / 100,
                ownField: station,
                heading: info.heading === null || info.heading === undefined ? NaN : Number(info.heading),
                fields,
                limitUnits,
                // Two fields the same station works (IPPH and ILKL) are one
                // controller's airspace: crossing between them is not a handoff.
                groupOf: stationGroupFor,
            });
            if (target) contact = contactForField(target.code);
        }
        if (!groups.has(contact)) groups.set(contact, []);
        groups.get(contact).push(callsign);
    }

    return [...groups].map(([contact, callsigns]) => ({ contact, callsigns }));
}

export function approachCardTitle(group, duty) {
    const base = `${group.icao} ${group.rwy}`;
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    if (group.kind === 'cone') return `ILS cone - ${base}`;
    if (group.kind === 'approach') return `Established - ${base}`;
    if (group.kind === 'handoff') {
        return acting.includes('TWR')
            ? `Tower offline - landing - ${base}`
            : `Handoff to Tower - ${base}`;
    }
    return `Touchdown - ${base}`;
}

export function describeApproachGroup(group, duty) {
    const tower = towerFrequencyFor(group.icao);
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const towerOffline = acting.includes('TWR');
    const groundOffline = acting.includes('GND');
    const shown = group.items.slice(0, 3).map((item) => {
        const callsign = item.callsign || item.id;
        const nm = `${Math.max(0, Number(item.alongNM) || 0).toFixed(1)} NM`;
        if (group.kind === 'cone') return `${callsign} entering the ${group.rwy} localizer, ${nm} final`;
        if (group.kind === 'approach') {
            return towerOffline
                ? `${callsign} established on the ${group.rwy} approach, ${nm} - Tower is offline, expect to land`
                : `${callsign} established on the ${group.rwy} approach, ${nm} - expect Tower handoff soon`;
        }
        if (group.kind === 'handoff') {
            return towerOffline
                ? `${callsign} on last approach, ${nm} - Tower is offline, ${groundOffline ? 'landing and taxi are yours' : 'the landing is yours'}`
                : `${callsign} on last approach, ${nm} - advise contact Tower${tower ? ` ${tower}` : ''}`;
        }
        return `${callsign} landing ${group.rwy}${groundOffline ? ' - Ground is offline, the taxi is yours' : ''}`;
    });
    const extra = group.items.length - shown.length;
    return shown.join(' \u00b7 ') + (extra > 0 ? ` \u00b7 +${extra} more` : '');
}

export function routePreviewDeps() {
    return { fixIndex: ctx.routePreviewFixIndex, airportInfo, airportPoints: GroundOffsets };
}

export function fplWatchFields() {
    const fields = [];
    const held = [];
    for (const raw of ctx.currentStations) {
        const field = String(raw || '').trim().toUpperCase();
        if (!field || !airportInfo[field] || fields.includes(field)) continue;
        const mine = scopePositionsAt(field)
            .map(position => String(position || '').toUpperCase())
            .filter(position => FPL_ALERT_POSITIONS.has(position));
        if (!mine.length) continue;
        fields.push(field);
        for (const position of mine) held.push(`${field}:${position}`);
    }
    held.sort();
    return { fields, signature: `${fields.join(',')}|${held.join(',')}` };
}

export function runOnMapLoad() {
    // ATASOFT: the charts are on by default (see groundViewVisible), so the
    // GROUND button starts lit to match what is already on the scope.
    applyGroundChartVisibility();
    loadAirportData(ctx.airportSelector);
    document.querySelectorAll('.overlay').forEach(el => {
        overlaySetup(el);
    });
    loadApproachList(ctx.airportSelector.value);
    renderRunwayAidToggles(ctx.airportSelector.value);
    // ATASOFT: an ATIS report that arrived before the map (and its runway-aid
    // selector) finished loading must still put its ILS cone on the scope
    // without a click. Re-apply the stored report now that the selector exists.
    reapplyAtisApproachSelection(ctx.airportSelector.value);
    if (ctx.runwayAidsEnabled.size) redrawAllRunwayAids();
    // ATASOFT v6.1.3: runway designators do not depend on the selected field or
    // on the Approach Selector - draw every known threshold once, then let the
    // zoom watcher keep them at a readable screen size.
    watchRunwayNumberZoom();
    initSentenceHelper();
    initVoiceSettings();
    fetchData();
    loadTopDown();
}

export function initSentenceHelper() {
    if (ctx.sentenceHelper) return ctx.sentenceHelper;
    const fixIdentifiers = new Set(fixes.map(f => String(f.identifier || '').toUpperCase()));
    ctx.sentenceHelper = createSentenceHelper({
        // The same online-controller rule the flight board uses (the linked
        // Discord/Bloxlink name), so the helper and the amendment lock cannot
        // disagree about which position this user holds.
        getAtcPositions: () => myAtcPositions(),
        getPublishedAtisFor: (icao) => getPublishedAtisFor(icao),
        parsePublishedAtis: (entry) => parsePublishedAtis(entry),
        getSquawk: (key) => (key ? (getFlightField(key, 'squawk') || '') : ''),
        getAirportInfo: () => airportInfo,
        getFixIdentifiers: () => fixIdentifiers,
        getStationIcao: () => (ctx.airportSelector && ctx.airportSelector.value) || '',
        getStationLabel: (icao) => ctx.stationMap.get(icao) || icao,
        getRunways: (icao) => (airportInfo[icao] && Array.isArray(airportInfo[icao].runways) ? airportInfo[icao].runways : []),
        getIcaoCallsign: (id, info) => {
            const parts = String(id).split('-');
            return (getAirlineIcao(id, info) || ctx.callsignMap.get(parts[0]) || parts[0]) + (parts[1] || '');
        },
        getAircraftCode: (info) => (info && ctx.acftTypeMap.get(info.aircraftType)) || '',
        flightKey: (id) => flightKeyFor(id),
        reRender: (id) => selectAircraftById(id),
    });
    return ctx.sentenceHelper;
}

export function updateTime() {
    const now = new Date();
    ctx.timeDisplay.textContent = ctx.zuluTime
        ? now.toUTCString().split(' ')[4] + ' UTC'
        : now.toLocaleTimeString();
}

export async function fetchControllers() {
    if (ctx.ATASOFT_GUEST) return;
    try {
        const res = await fetch(`${ctx.apiBase}/controllers.php`);
        if (!res.ok) return;
        const data = await res.json();
        // controllers.php answers [] when its upstream is unavailable, so an
        // empty array is not evidence that nobody is online and must not clear
        // the last good roster.
        if (Array.isArray(data) && data.length) {
            ctx.atcData = data;
            ctx.atcRosterLoadedAt = Date.now();
            try { window.dispatchEvent(new CustomEvent('atasoft:controllers', { detail: ctx.atcData })); } catch (_) {}
            try { refreshAirportOverview(); } catch (_) {}
            renderAtcOverlay(ctx.atcData);
            renderAtcMapLabels(ctx.atcData);
            // The positions in this list are what decides whether flight-plan
            // amendments are allowed, so a change here re-checks every open row.
            applyAmendmentLocks();
            // AUTO SQK is stricter than a plain amendment (GND/TWR, or a CTR
            // covering both offline), so it follows the same roster update.
            refreshAutoSquawkButtons();
            // ...and it is where a newly claimed position is noticed: the radar
            // configures itself for it once (see handleAtcClaims).
            handleAtcClaims();
        }
    } catch (e) { /* silent fail — radar keeps working */ }
}

export function atcClaimFor(airports) {
    const name = localAtcName();
    if (!name) {
        return {
            held: false, who: '',
            reason: 'Set your ATC24 name in Settings so the radar can check your controlling position',
        };
    }
    // The rule itself lives in flightBoard.js (claimFromPositions) so the client
    // and the verification tool ask exactly the same question.
    return claimFromPositions(myAtcPositions(), airports, name);
}

export function setAmendmentLock(input, permission, label) {
    if (!input) return;
    if (permission.held) {
        input.readOnly = false;
        input.setAttribute('aria-readonly', 'false');
        input.classList.remove('ops-locked');
        if (input.dataset.lockTitle) {
            input.title = input.dataset.lockTitle;
            delete input.dataset.lockTitle;
        } else {
            input.removeAttribute('title');
        }
    } else {
        if (input.readOnly !== true && !input.dataset.lockTitle) input.dataset.lockTitle = input.title || '';
        input.readOnly = true;
        input.setAttribute('aria-readonly', 'true');
        input.classList.add('ops-locked');
        input.title = `${label} is read-only: ${permission.reason}. Claim a position for this field to edit it.`;
    }
}

export function applyAmendmentLocks() {
    document.querySelectorAll('#departures-table tbody tr, #arrivals-table tbody tr').forEach(row => {
        if (!row.dataset || !row.dataset.flightKey) return;
        const permission = getFlightAmendmentPermission({
            dep: row.dataset.opsDep || '', arr: row.dataset.opsArr || '',
        });
        for (const column of ctx.AMENDMENT_COLUMNS) {
            const input = row.querySelector(`input[name="${column}"]`);
            if (input) setAmendmentLock(input, permission, column.toUpperCase());
        }
        const cleared = row.querySelector('input[name="c"]');
        if (cleared) {
            cleared.disabled = !permission.held;
            cleared.classList.toggle('ops-locked', !permission.held);
            cleared.title = permission.held
                ? 'Mark this flight cleared'
                : `Cleared tick is read-only: ${permission.reason}. Claim a position for this field to edit it.`;
        }
    });

    const card = document.getElementById('flight-ops-container');
    const flInput = card && card.querySelector('#flight-ops-fl');
    if (flInput) {
        const permission = getFlightAmendmentPermission({
            dep: flInput.dataset.opsDep || '', arr: flInput.dataset.opsArr || '',
        });
        setAmendmentLock(flInput, permission, 'FL');
    }

    // The OPS card's squawk is the same controller-entered field as a board
    // row's squawk: lock it with the rest when the user holds no seat.
    const sqInput = card && card.querySelector('#flight-ops-squawk');
    if (sqInput) {
        const permission = getFlightAmendmentPermission({
            dep: flInput ? (flInput.dataset.opsDep || '') : '',
            arr: flInput ? (flInput.dataset.opsArr || '') : '',
        });
        setAmendmentLock(sqInput, permission, 'SQUAWK');
    }

    updateClaimStatus();
}

export function updateClaimStatus() {
    const el = document.getElementById('atasoft-claim-status');
    if (!el) return;
    const name = localAtcName();
    // The most recent refusal (if it is recent) is appended: it is the answer to
    // "why did that cell not take my typing?", in the panel the setting lives in.
    const blocked = getLastAmendmentBlock();
    const blockNote = blocked && (Date.now() - blocked.at) < 60000
        ? ` Last refusal: ${blocked.label || blocked.field || 'amendment'} - ${blocked.reason}.`
        : '';
    if (!name) {
        el.textContent = 'not set';
        el.className = 'atasoft-claim-status';
        el.title = 'Amendments to a flight plan, including the squawk, are read-only until a position is held.' + blockNote;
        return;
    }
    const mine = myAtcPositions();
    if (!mine.length) {
        el.textContent = 'no position';
        el.className = 'atasoft-claim-status atasoft-claim-status--no';
        el.title = `ATC24 does not show ${name} holding a controlling position right now.` + blockNote;
        return;
    }
    const held = mine.map(p => `${p.airport || '?'} ${p.position || '?'}`).join(', ');
    el.textContent = held;
    el.className = 'atasoft-claim-status atasoft-claim-status--yes';
    el.title = `${name} is shown as ${held} - flight-plan amendments at those fields are enabled.` + blockNote;
}

export function loadAppliedClaims() {
    try {
        const raw = localStorage.getItem(ctx.CLAIM_APPLIED_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return { name: '', keys: [] };
        return {
            name: String(parsed.name || ''),
            keys: Array.isArray(parsed.keys) ? parsed.keys.map(String) : [],
        };
    } catch (_) {
        return { name: '', keys: [] };
    }
}

export function saveAppliedClaims(name, keys) {
    try {
        localStorage.setItem(ctx.CLAIM_APPLIED_KEY, JSON.stringify({
            name: String(name || ''),
            keys: (Array.isArray(keys) ? keys : []).map(String),
        }));
    } catch (_) { /* private mode: the claim still applies this session */ }
}

export function forgetAppliedClaims() {
    try { localStorage.removeItem(ctx.CLAIM_APPLIED_KEY); } catch (_) {}
}

export function applyClaimToRadar(claim, plan, name) {
    // ATASOFT: only move to a field the airport menu actually offers. Setting
    // the selector to a code with no option leaves it on '' (or on a code with
    // no chart), and the next render throws on GroundOffsets[field] - a broken
    // scope for a claim, which is the one thing this feature must never do. A
    // field that cannot be opened keeps the open one; the card says so.
    const target = plan.station;
    const canOpen = !!target && !!ctx.airportSelector && Array.from(ctx.airportSelector.options).some((o) => o.value === target);
    const keptField = !!target && !canOpen;
    if (target && ctx.airportSelector && ctx.airportSelector.value !== target && canOpen) {
        ctx.airportSelector.value = target;
        const dropdown = document.getElementById('airport-dropdown-app');
        if (dropdown && Array.from(dropdown.options).some((o) => o.value === target)) dropdown.value = target;
        // The same path the airport menus use, so the chart, the DEF/ARR boards
        // and the alerts all move with it - not just the label.
        updateAirportSelector();
        // The ground chart is re-requested by updateAirportSelector; a failure
        // there must not reach the claim (loadAirportData keeps it in the log).
    }

    applyCentreConfiguration({ enabled: plan.centreMode, airspaceIcao: plan.airspaceIcao || undefined });

    if (plan.position && SCOPE_MANUAL_POSITIONS.includes(plan.position)) {
        ctx.scopeAlertSettings.atcPosition = plan.position;
        saveScopeAlertSettings(ctx.scopeAlertSettings);
        const select = document.getElementById('scope-position');
        if (select) select.value = plan.position;
    }

    // A different field is a different sector: re-arm the watcher quietly so the
    // traffic already inside the new one is not announced as thirty arrivals.
    ctx.scopeNoPositionNotices.clear();
    ctx.scopeAirspaceWatcher.setActive(false);
    renderScopeMarks(ctx.aircraftData);

    const station = (canOpen ? target : '') || (ctx.airportSelector ? ctx.airportSelector.value : '');
    const where = plan.unresolved || keptField
        ? `ATC24 does not name a field of this build for ${claim.airport}, so the open field (${station}) was kept.`
        : `Radar set to ${station}${plan.centreMode
            ? ` - Centre Mode ON, airspace ${plan.airspaceIcao || station}`
            : ' - Centre Mode OFF'}.`;

    // A pleasant chime, then the card that explains the change: the radar just
    // moved under the controller's hands, so it has to say why.
    unlockScopeAudio();
    playScopeChime('claim', `ATC24: ${name} holding ${claim.airport} ${claim.position} - ${where}`);
    ctx.scopeToasts.show({
        kind: 'claim',
        title: `ATC position detected - ${describeClaim(claim, plan)}`,
        detail: `ATC24 shows ${name} holding ${claim.airport} ${claim.position}. ${where} My Position is now ${plan.position}.`,
    });
    // "You're now IBCC" - the CTR code for a field is the same one the online
    // list publishes (IBTH CTR -> IBCC), so the voice names the station the
    // controller actually sees, not an invented callsign.
    const claimLabel = claim.position === 'CTR'
        ? (centreCodeForField(claim.airport) || `${claim.airport}_CTR`)
        : `${claim.airport}_${claim.position}`;
    announceClaim(claimLabel);
}

export function resetHeldClaims() {
    ctx.heldClaimKeys = null;
    ctx.pendingLostClaims.clear();
}

export function reportLostClaims(name, claims) {
    if (ctx.heldClaimKeys === null) {
        const applied = loadAppliedClaims();
        ctx.heldClaimKeys = new Set(
            applied.name.toLowerCase() === name.toLowerCase() ? applied.keys : [],
        );
    }
    const lost = lostClaims([...ctx.heldClaimKeys], claims);
    const lostKeys = new Set(lost.map(claim => `${claim.airport}|${claim.position}`));
    for (const key of [...ctx.pendingLostClaims]) {
        if (!lostKeys.has(key)) ctx.pendingLostClaims.delete(key);
    }

    for (const claim of lost) {
        const key = `${claim.airport}|${claim.position}`;
        if (!ctx.pendingLostClaims.has(key)) {
            ctx.pendingLostClaims.add(key);
            continue;
        }
        ctx.pendingLostClaims.delete(key);
        ctx.heldClaimKeys.delete(key);
        const where = `${claim.airport} ${claim.position}`;
        unlockScopeAudio();
        playScopeChime('lost', `${name}: ATC24 no longer shows ${where}`);
        ctx.scopeToasts.show({
            kind: 'lost',
            title: `ATC position ended - ${where}`,
            detail: `ATC24 no longer lists ${name} on ${where}. The radar keeps its last setup; claim the position again to switch the alerts back on.`,
        });
        announceNotice('claim', `ATC position ended - ${where}`, `ATC24 no longer lists ${name} on ${where}.`);
    }

    for (const key of claimKeys(claims)) ctx.heldClaimKeys.add(key);
}

export function handleAtcClaims() {
    try {
        const name = localAtcName();
        if (!name) { forgetAppliedClaims(); resetHeldClaims(); return; }
        const claims = claimsForName(ctx.atcData, name);
        const keys = claimKeys(claims);
        const applied = loadAppliedClaims();
        const sameName = applied.name.toLowerCase() === name.toLowerCase();
        const previous = sameName ? applied.keys : [];
        const fresh = newClaims(previous, claims);

        // ATASOFT: a position that WAS held and is not held any more. The other
        // half of the claim chime: a controller whose position is released,
        // taken or simply dropped by ATC24 must be told, or the scope goes quiet
        // and looks broken while he is still talking to aircraft.
        reportLostClaims(name, claims);

        if (!fresh.length) {
            // Remember the current set so giving a position up (and claiming it
            // again later) counts as a new claim, without a chime for the loss.
            if (!sameName || !sameClaimKeys(previous, keys)) saveAppliedClaims(name, keys);
            return;
        }

        // Two positions claimed in the same poll (a centre and its ground): the
        // airspace one wins, because it is the one that needs the sector on the
        // scope. The card names the claim that was applied.
        const claim = fresh.find((c) => c.position === 'CTR') || fresh[0];
        const plan = claimRadarPlan(claim, {
            // ATASOFT: only the fields this build can actually draw. A claim is
            // applied by moving the airport selector, and everything downstream
            // (map, ground view, labels, zoom) reads GroundOffsets for that
            // field - so a code in AirportInfo with no chart (IBAR) must never
            // become the plan's station: it fetched a 404 GROUND.svg and then
            // threw on the first render, which looked like the site crashing
            // the moment the position was detected.
            fields: Object.keys(GroundOffsets),
            currentStation: ctx.airportSelector ? ctx.airportSelector.value : '',
        });
        applyClaimToRadar(claim, plan, name);
        saveAppliedClaims(name, keys);
    } catch (error) {
        // A claim is a convenience: it must never take the radar's data loop
        // down with it.
        console.error('ATC claim handling failed:', error);
    }
}

export function autoSquawkPermission() {
    const field = String(ctx.airportSelector ? ctx.airportSelector.value : '').trim().toUpperCase();
    if (!field) {
        return { allowed: false, reason: 'open the airport you are working first' };
    }
    const name = localAtcName();
    if (!name) {
        return { allowed: false, reason: 'set your ATC24 name and claim a Ground or Tower seat first' };
    }
    const held = positionsHeldForField(ctx.atcData, name, field)
        .map(position => String(position || '').trim().toUpperCase())
        .filter(Boolean);
    if (held.includes('GND') || held.includes('TWR')) {
        return { allowed: true, reason: '' };
    }
    if (!held.includes('CTR')) {
        const mine = held.length ? held.join('/') : 'no position';
        return {
            allowed: false,
            reason: `needs Ground or Tower at ${field} (you hold ${mine})`,
        };
    }
    // A centre may only take the surface when nobody else is working it. An
    // unknown/stale roster is not proof that Tower is offline.
    if (!scopeRosterKnown()) {
        return {
            allowed: false,
            reason: 'the online roster is not current, so offline Ground/Tower coverage cannot be confirmed',
        };
    }
    const staffed = staffedPositionsAt(ctx.atcData, field)
        .map(position => String(position || '').trim().toUpperCase());
    if (staffed.includes('GND') || staffed.includes('TWR')) {
        const online = ['GND', 'TWR'].filter(position => staffed.includes(position)).join(' and ');
        return {
            allowed: false,
            reason: `CTR may assign squawks only while Ground and Tower are offline at ${field} (${online} online)`,
        };
    }
    return { allowed: true, reason: '' };
}

export function refreshAutoSquawkButtons() {
    const permission = autoSquawkPermission();
    document.querySelectorAll('[data-auto-squawk]').forEach(button => {
        if (!button.dataset.autoSquawkTitle) {
            button.dataset.autoSquawkTitle = button.title || 'Assign a unique four-digit squawk to every empty row.';
        }
        button.disabled = !permission.allowed;
        button.classList.toggle('is-locked', !permission.allowed);
        button.setAttribute('aria-disabled', String(!permission.allowed));
        button.title = permission.allowed
            ? button.dataset.autoSquawkTitle
            : `AUTO SQK locked - ${permission.reason}.`;
    });
}

export function assignAutoSquawks(tableSelector) {
    if (!autoSquawkPermission().allowed) return 0;
    const inputs = Array.from(document.querySelectorAll(`${tableSelector} input[name="squawk"]`));
    if (!inputs.length) return 0;
    // Both boards share the same flight board store, so uniqueness is checked
    // across every squawk cell on screen, not only this table's rows.
    const used = new Set(Array.from(document.querySelectorAll('input[name="squawk"]'))
        .map(input => String(input.value || '').replace(/\D/g, ''))
        .filter(Boolean));
    let assigned = 0;
    for (const input of inputs) {
        if (String(input.value || '').trim()) continue;
        const row = input.closest('tr');
        const key = row && row.dataset ? row.dataset.flightKey : null;
        if (!key) continue;
        const dep = row.dataset.opsDep || '';
        const arr = row.dataset.opsArr || '';
        // The same per-flight rule as typing: a row whose flight is outside the
        // controller's field cannot be written even when the button is enabled.
        if (!getFlightAmendmentPermission({ dep, arr }).held) continue;
        const code = generateSquawk(used);
        if (!code) break;
        const accepted = setFlightField(key, 'squawk', code, {
            by: currentControllerLabel(), dep, arr,
        });
        if (!accepted) continue;
        // setFlightField lasts on the shared board; this keeps the visible cell
        // in step without firing a second change event that would re-post it.
        input.value = code;
        used.add(code);
        assigned++;
        syncRowOpsTitle(row);
    }
    flushFlightBoard();
    return assigned;
}

export function initAutoSquawkButtons() {
    document.querySelectorAll('[data-auto-squawk]').forEach(button => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            if (!autoSquawkPermission().allowed) {
                refreshAutoSquawkButtons();
                return;
            }
            const table = button.dataset.autoSquawk;
            if (!table) return;
            const count = assignAutoSquawks(table);
            const previous = button.textContent;
            button.textContent = count ? `ASSIGNED ${count}` : 'NO EMPTY SQK';
            button.classList.add('is-done');
            setTimeout(() => {
                button.textContent = previous;
                button.classList.remove('is-done');
            }, 1800);
        });
    });
    refreshAutoSquawkButtons();
}

export function maybeAutoFollowOwnFlight(data) {
    if (ctx.autoFollowOwnFlightDone) return;
    if (ctx.curentAircraftId) { ctx.autoFollowOwnFlightDone = true; return; }
    const me = String((window.ATASOFT_SESSION && window.ATASOFT_SESSION.roblox_name) || '').trim().toLowerCase();
    if (!me) return;

    const matches = Object.entries(data || {}).filter(([, info]) => {
        const plan = info && info.flightPlan;
        if (!plan || typeof plan !== 'object') return false;
        return String(plan.robloxName || '').trim().toLowerCase() === me;
    });
    if (!matches.length) return;
    matches.sort((a, b) => Number((b[1]?.flightPlan?.filedAt) || 0) - Number((a[1]?.flightPlan?.filedAt) || 0));
    const [id, info] = matches[0];
    if (!selectAircraftById(id)) return;
    ctx.autoFollowOwnFlightDone = true;

    const plan = info.flightPlan || {};
    const callsign = plan.callsign || plan.realCallsign || plan.ingameCallsign || id;
    const route = [plan.departing, plan.arriving].filter(Boolean).join(' → ');
    const detail = [callsign, route, plan.aircraft].filter(Boolean).join(' · ');
    const meta = [{ label: 'CALLSIGN', value: callsign, tone: 'good' }];
    if (route) meta.push({ label: 'ROUTE', value: route });
    if (plan.aircraft) meta.push({ label: 'TYPE', value: plan.aircraft });
    try {
        window.dispatchEvent(new CustomEvent('atasoft:notify', {
            detail: {
                eyebrow: 'AUTO FOLLOW',
                icon: '✈',
                title: 'Following your flight',
                detail: detail || 'Your filed flight is now selected on the scope.',
                meta,
                kind: 'follow',
                ttlMs: 18000,
            },
        }));
    } catch (_) {
        // The aircraft is selected either way; the card is an extra.
    }
}

export async function fetchData() {
    if (ctx.isFetchingData) return null;
    // A shared replay link is a guest page: its recording and traffic come
    // from the public archive, so do not poll the signed-in live feed (or log
    // a 401 every three seconds).
    if (window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return null;
    ctx.isFetchingData = true;
    let enrichedAircraftMap;
    const abortController = new AbortController();
    const abortTimer = setTimeout(() => abortController.abort(), ctx.DATA_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(`${ctx.apiBase}/data.php`, { signal: abortController.signal });
        if (!response.ok) throw new Error(`Network response was not ok (${response.status})`);
        enrichedAircraftMap = await response.json();
    } catch (error) {
        // ATASOFT: our own timeout is not a disconnect. data.php answering
        // slower than DATA_FETCH_TIMEOUT_MS (a shared host under load) used to
        // be logged as "Error fetching data: AbortError ..." and flipped the
        // indicator to RECONNECTING on a single missed frame - the scope looked
        // like it had lost the API while the next poll was already on its way.
        // A missed frame is a warning; the 15 s staleness ticker still marks a
        // real outage STALE, and a 502/network error still says RECONNECTING.
        ctx.dataFetchFailStreak++;
        if (error && error.name === 'AbortError') {
            console.warn(`[ATASOFT] data.php did not answer within ${ctx.DATA_FETCH_TIMEOUT_MS / 1000}s - retrying`);
            // Sustained slowness is still an outage to the controller watching
            // the scope, so the second missed frame in a row does say so.
            if (ctx.dataFetchFailStreak >= ctx.DATA_FETCH_RECONNECT_AFTER) setAtasoftStatus('reconnecting');
        } else {
            console.error("Error fetching data:", error);
            setAtasoftStatus('reconnecting');
        }
        ctx.isFetchingData = false;
        return false;
    } finally {
        clearTimeout(abortTimer);
    }

    // Rendering problems must not be mistaken for a bad connection (they
    // would wrongly slow the poll rate), so they are handled separately.
    try {
        ctx.aircraftData = enrichedAircraftMap;
        // ATASOFT v10.0.0: assign a unique discrete squawk to every aircraft
        // that still has none. Feed and flight-board codes are never replaced.
        // The shared board is overlaid first so a controller's FPL edit
        // (squawk, FL, DEP, ARR) wins over the filed plan on every poll.
        try { applyFlightBoardToAircraft(enrichedAircraftMap); } catch (boardError) { console.warn('[ATASOFT] flight board overlay skipped:', boardError); }
        try {
            ctx.autoSquawkAssigner.assign(enrichedAircraftMap);
        } catch (squawkError) {
            console.warn('[ATASOFT] automatic squawk assignment skipped:', squawkError);
        }
        // ATASOFT v6.1.8: hand the fresh snapshot to src/radarExtras.js (live
        // tiles, Most Tracked rows and the replay recorder read it from here
        // instead of polling data.php a second time).
        try {
            window.dispatchEvent(new CustomEvent('atasoft:feed', { detail: enrichedAircraftMap }));
        } catch (_) { /* the scope is drawn either way */ }
        try { refreshAirportOverview(); } catch (_) { /* airport overview is optional */ }
        // Station scope must be current before any alert watcher below reads it.
        activateStation(ctx.airportSelector ? ctx.airportSelector.value : null);
        updateAircraftLayer(enrichedAircraftMap);
        updateGroundViewTraffic(enrichedAircraftMap);
        maybeAutoFollowOwnFlight(enrichedAircraftMap);
        // ATASOFT: airspace in/out chimes + marks for a CENTRE controller, on
        // the same snapshot that was just drawn (see updateScopeAirspace).
        updateScopeAirspace(enrichedAircraftMap);
        // ATASOFT: ...and the arrivals themselves - ILS cone, established,
        // handoff to Tower, touchdown (see updateApproachAlerts).
        updateApproachAlerts(enrichedAircraftMap);
        updateRunwayChangeAlert(enrichedAircraftMap);
        updateDensityFlowAlert(enrichedAircraftMap);
        try { ctx.shiftTracker.observe(enrichedAircraftMap); } catch (_) { /* reporting never blocks the feed */ }
        observeTrafficLoad(enrichedAircraftMap);
        try { updateTeamTraffic(enrichedAircraftMap, ctx.airportSelector ? ctx.airportSelector.value : undefined); } catch (_) { /* team mode is optional */ }
        // ATASOFT: ...and the surface handoffs (holding point / vacated runway /
        // departure through 1500 ft) for a GND or TWR position.
        updateHandoffAlerts(enrichedAircraftMap);
        // ATASOFT: the alert engine is scoped to the station this controller is
        // working (Settings -> Alerts & Audio -> Alert Scope). Tell it which
        // airport that is BEFORE evaluating, so no alert from another field is
        // ever raised, sounded or counted at this one.
        setActiveStation(ctx.airportSelector ? ctx.airportSelector.value : null);
        evaluateEmergenciesAndTraffic(enrichedAircraftMap, ctx.curentAircraftId, document.getElementById('map-svg'), ctx.currentZoom);
        // ATASOFT: the traffic card is a CONDITION, not an event - it stays on
        // screen while the pair is still converging (see reconcileTrafficCards).
        reconcileTrafficCards();
        evaluateCentreMode(enrichedAircraftMap, ctx.curentAircraftId, document.getElementById('map-svg'), ctx.currentZoom);
        // ATASOFT: ...and turn the Centre's separation instructions into the
        // same sticky cards the emergency traffic conflicts use.
        reconcileCentreAdviceCards();
        // ATASOFT: the filed fixes still ahead of each flight, drawn from the
        // symbol to the arrival field (Settings -> Filed Route Preview). Same
        // snapshot as everything else, so the line and the label agree.
        renderRoutePreview(enrichedAircraftMap);
        document.querySelectorAll('#ground-container').forEach(cont => {
            updateGroundAircraftLayer(enrichedAircraftMap, cont);
        });
        // ATASOFT: top up the filed DEP/ARR lists (throttled inside, keeps the
        // previous list on failure) so the boards below can show filed flights
        // that are not in the live feed yet.
        refreshAirportFlights(ctx.currentStations);
        // ATASOFT: ...and did a plan just get FILED to one of the fields this
        // controller holds CTR/TWR/GND at? That has no aircraft on the scope yet.
        updateFplAlerts();
        preserveFocusWhileUpdating(() => {
            updateDepartures(enrichedAircraftMap);
        });
        preserveFocusWhileUpdating(() => {
            updateArrivals(enrichedAircraftMap);
        });
        renderFlightStrips(enrichedAircraftMap);
        // ATASOFT: rows created above pick up any shared FL/squawk that was
        // set before this radar had the flight on a board, and every row is
        // re-checked against the live altitude (level check).
        applyFlightBoardToTables(enrichedAircraftMap);
        setWinds();
    } catch (error) {
        console.error("Error rendering data:", error);
    } finally {
        ctx.isFetchingData = false;
    }

    ctx.atasoftLastSuccess = Date.now();
    ctx.dataFetchFailStreak = 0;
    setAtasoftStatus('live');
    return true;
}

export async function dataPollLoop() {
    if (document.hidden) {
        setTimeout(dataPollLoop, ctx.DATA_POLL_HIDDEN_MS);
        return;
    }
    const ok = await fetchData();
    if (ok === true) {
        ctx.dataPollOkStreak++;
        if (ctx.dataPollIntervalMs !== ctx.DATA_POLL_FAST_MS && ctx.dataPollOkStreak >= ctx.DATA_POLL_RECOVERY_OK_COUNT) {
            ctx.dataPollIntervalMs = ctx.DATA_POLL_FAST_MS;
            ctx.dataPollOkStreak = 0;
            console.info(`[ATASOFT] polling stable - back to ${ctx.DATA_POLL_FAST_MS} ms`);
        } else if (ctx.dataPollIntervalMs > ctx.DATA_POLL_SLOW_MS) {
            ctx.dataPollIntervalMs = Math.max(ctx.DATA_POLL_SLOW_MS, Math.floor(ctx.dataPollIntervalMs / 2));
        }
    } else if (ok === false) {
        ctx.dataPollOkStreak = 0;
        if (ctx.dataPollIntervalMs === ctx.DATA_POLL_FAST_MS) {
            console.warn(`[ATASOFT] ${ctx.DATA_POLL_FAST_MS} ms polling failed - falling back to ${ctx.DATA_POLL_SLOW_MS} ms`);
            ctx.dataPollIntervalMs = ctx.DATA_POLL_SLOW_MS;
        } else if (ctx.dataPollIntervalMs < ctx.DATA_POLL_BACKOFF_MAX_MS) {
            const next = Math.min(ctx.DATA_POLL_BACKOFF_MAX_MS, ctx.dataPollIntervalMs * 2);
            if (next !== ctx.dataPollIntervalMs) {
                ctx.dataPollIntervalMs = next;
                console.warn(`[ATASOFT] polling still failing - backing off to ${next} ms`);
            }
        }
    }
    setTimeout(dataPollLoop, ctx.dataPollIntervalMs);
}

export function chartKindLabel(file) {
    const name = String(file || '').toUpperCase();
    if (name === 'GROUND.SVG' || / (?:GROUND|HELIPORT) CHART\.SVG$/.test(name)) return 'GROUND';
    if (name === 'TAXIWAYS.SVG') return 'TAXIWAYS';
    if (name.startsWith('RWY_')) return 'RUNWAY';
    return 'APPROACH';
}

export function approachSearchQuery() {
    const input = document.getElementById('approach-search');
    return input ? input.value.trim().toLowerCase() : '';
}

export function markFiledOnlyRow(row, plan) {
    row.classList.add('fpl-only-row');
    const filed = plan && plan.filedAt ? new Date(plan.filedAt).toLocaleTimeString() : null;
    row.title = 'Filed flight plan - no live aircraft in the feed yet'
        + (filed ? `\nFiled: ${filed}` : '')
        + (plan && plan.robloxName ? `\nPilot: ${plan.robloxName}` : '');
}

export function planFlightKey(fp) {
    if (!fp) return null;
    return flightKeyFor(fp.callsign || fp.realcallsign || fp.robloxName || '');
}

export function currentControllerLabel() {
    const name = localAtcName();
    if (name) return name;
    return ctx.airportSelector && ctx.airportSelector.value ? ctx.airportSelector.value : '';
}

export function commitRowOpsField(row, column, value) {
    const field = ctx.OPS_FIELD_BY_COLUMN[column];
    const key = row && row.dataset ? row.dataset.flightKey : null;
    if (!field || !key) return;
    setFlightField(key, field, value, {
        by: currentControllerLabel(),
        dep: row.dataset.opsDep || '',
        arr: row.dataset.opsArr || '',
    });
    syncRowOpsTitle(row);
}

export function syncRowOpsTitle(row) {
    if (!row || !row.dataset) return;
    const key = row.dataset.flightKey;
    if (!key) return;
    const input = row.querySelector('input[name="callsign"]');
    if (!input) return;
    const meta = formatFlightMeta(getFlightRecord(key));
    if (meta) input.title = meta;
    else input.removeAttribute('title');
}

export function parseLevelFeet(value) {
    const text = String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!text) return null;
    const level = text.startsWith('FL') ? text.slice(2) : text;
    if (!/^\d+$/.test(level)) return null;
    if (text.startsWith('FL')) return level.length <= 3 ? parseInt(level, 10) * 100 : null;
    if (level.length <= 3) return parseInt(level, 10) * 100; // "050", "340" = a level
    if (level.length <= 5) return parseInt(level, 10);       // "5000" = feet
    return null;
}

export function applyLevelMatch(row, live, rec) {
    const input = row.querySelector('input[name="climb"], input[name="fl"]');
    if (!input) return;
    const baseTitle = input.dataset.baseTitle || 'Level';

    const info = live ? live[row.id] : null;
    const altitude = info && typeof info.altitude === 'number' ? info.altitude : null;
    const levelFt = parseLevelFeet(input.value);
    const airborne = altitude !== null && !info.isOnGround;
    const onLevel = airborne && levelFt !== null && Math.abs(altitude - levelFt) <= ctx.LEVEL_MATCH_FT;
    const differs = airborne && levelFt !== null && !onLevel;

    input.classList.toggle('fl-level-match', onLevel);
    row.classList.toggle('fl-level-mismatch', differs);

    if (onLevel) {
        const source = rec && rec.fl ? 'cleared level' : 'filed level';
        input.title = `At ${altitude} ft - ON LEVEL ${input.value} (${levelFt} ft, ${source})`;
    } else if (differs) {
        const delta = altitude - levelFt;
        input.title = `At ${altitude} ft - ${Math.abs(delta)} ft ${delta > 0 ? 'above' : 'below'} ${input.value} (${levelFt} ft)`;
    } else {
        input.title = baseTitle;
    }
}

export function applyRunwaySelection(selectEl, runways) {
    if (!selectEl) return [];
    const wanted = new Set((runways || []).map(r => String(r).toUpperCase()));
    const matched = [];
    Array.from(selectEl.options).forEach(option => {
        const isWanted = wanted.has(String(option.value).toUpperCase());
        option.selected = isWanted;
        if (isWanted) matched.push(String(option.value));
    });
    if (typeof selectEl.loadOptions === 'function') selectEl.loadOptions();
    selectEl.dispatchEvent(new Event('change'));
    return matched;
}

export function preserveFocusWhileUpdating(updateFunction) { //note
    const activeEl = document.activeElement;
    if (!activeEl || !activeEl.name || activeEl.type != 'text') {
        // No focused input, just update normally
        updateFunction();
        return;
    }

    const inputName = activeEl.name;
    // ATASOFT: a row without an id used to reach querySelector('#') below and
    // throw "'#' is not a valid selector" - which aborted the whole render
    // every second while a strip input had focus. Nothing to re-focus without
    // an id, so just update.
    const rowEl = activeEl.parentElement && activeEl.parentElement.parentElement;
    const rowId = rowEl ? rowEl.id : '';
    if (!rowId) {
        updateFunction();
        return;
    }
    const selectionStart = activeEl.selectionStart;
    const selectionEnd = activeEl.selectionEnd;

    updateFunction();

    // ATASOFT: restoring focus is cosmetic - it must never be able to abort a
    // render. A row can disappear between the update and this lookup (the
    // aircraft left the feed), and a throw here used to skip the rest of
    // fetchData() - departures, arrivals, strips, boards and winds - every
    // second for as long as the input stayed focused (reported in the console
    // as "Failed to execute 'querySelector' ... '#' is not a valid selector").
    try {
        const tableBody = rowEl.parentElement;
        if (!tableBody) return;
        const row = rowId ? tableBody.querySelector(`#${CSS.escape(rowId)}`) : null;
        if (!row) return;
        const input = row.querySelector(`input[name="${CSS.escape(inputName)}"]`);
        if (input) {
            input.focus();
        }
    } catch (_) {
        // Nothing to restore - the update itself already happened.
    }
    /*
    let inputToFocus = null;
    for (const input of inputs) {
        if (input.value === inputValue) {
            inputToFocus = input;
            break;
        }
    }

    if (inputToFocus) {
        inputToFocus.focus();
        if (selectionStart !== null && selectionEnd !== null) {
            inputToFocus.setSelectionRange(selectionStart, selectionEnd);
        }
    }*/
}

export function trailSegmentPath(points, index, provisional) {
    const a = points[index - 1];
    const b = points[index];
    if (!a || !b) return null;
    // Neighbours: the point before (clamped at the start) and, for a final
    // segment, the point after. A provisional tail uses its own end point,
    // i.e. a straight-in tangent.
    const before = points[Math.max(0, index - 2)] || a;
    const after = provisional ? b : (points[index + 1] || b);
    const c1x = a.x + (b.x - before.x) / 6;
    const c1y = a.y + (b.y - before.y) / 6;
    const c2x = b.x - (after.x - a.x) / 6;
    const c2y = b.y - (after.y - a.y) / 6;
    return `M${a.x.toFixed(3)},${a.y.toFixed(3)} C${c1x.toFixed(3)},${c1y.toFixed(3)} ${c2x.toFixed(3)},${c2y.toFixed(3)} ${b.x.toFixed(3)},${b.y.toFixed(3)}`;
}

export const TRAIL_COLOR_GREEN = '#3ddc84';
export const TRAIL_COLOR_YELLOW = '#ffd24a';
export const TRAIL_COLOR_RED = '#ff5a66';
export const TRAIL_COLOR_PURPLE = '#8b5cf6';
export const TRAIL_COLOR_BLUE = '#3b82f6';
export const TRAIL_COLOR_NAVY = '#1b2a6b';
export const TRAIL_COLOR_BLACK = '#000000';
export const TRAIL_COLOR_UNKNOWN = '#8a93b8';

// ATASOFT: trail colour gradient anchors in flight level (FL) with RGB bytes.
// The old red/yellow/green bands stay as the base (red FL<=10, yellow FL11-29,
// green FL>=30) and every 0.1 FL gets a mixed colour between these stops:
// red until FL10, red->yellow over FL10-20, yellow->green over FL20-50 (the
// requested FL020-FL050 blend), green through FL100, then slowly purple-blue
// above FL100 (FL160 purple, FL230 blue), navy at FL300 and black from FL500.
// C++ desktop/src/radar_geo.cpp altitudeTrailColor() uses the same stops.
export const TRAIL_COLOR_STOPS = [
    [0, 255, 90, 102],
    [10, 255, 90, 102],
    [20, 255, 210, 74],
    [50, 61, 220, 132],
    [100, 61, 220, 132],
    [160, 139, 92, 246],
    [230, 59, 130, 246],
    [300, 27, 42, 107],
    [500, 0, 0, 0],
];

function trailByteHex(value) {
    const n = Math.max(0, Math.min(255, Math.round(value)));
    return (n < 16 ? '0' : '') + n.toString(16);
}

export function trailColorForAltitude(alt) {
    const feet = Number(alt);
    if (!Number.isFinite(feet)) return TRAIL_COLOR_UNKNOWN;
    // Every 0.1 flight level (10 ft) has its own mixed colour.
    const fl = Math.floor(Math.max(0, feet) / 10 + 0.5) / 10;
    const stops = TRAIL_COLOR_STOPS;
    if (fl <= stops[0][0]) return TRAIL_COLOR_RED;
    if (fl >= stops[stops.length - 1][0]) return TRAIL_COLOR_BLACK;
    for (let i = 1; i < stops.length; i++) {
        const hi = stops[i];
        if (fl > hi[0]) continue;
        const lo = stops[i - 1];
        const span = hi[0] - lo[0];
        const t = span > 0 ? (fl - lo[0]) / span : 1;
        const r = lo[1] + (hi[1] - lo[1]) * t;
        const g = lo[2] + (hi[2] - lo[2]) * t;
        const b = lo[3] + (hi[3] - lo[3]) * t;
        return '#' + trailByteHex(r) + trailByteHex(g) + trailByteHex(b);
    }
    return TRAIL_COLOR_BLACK;
}

export function trailSegmentColor(a, b) {
    const altA = Number(a.alt);
    const altB = Number(b.alt);
    if (Number.isFinite(altA) && Number.isFinite(altB)) return trailColorForAltitude((altA + altB) / 2);
    return trailColorForAltitude(Number.isFinite(altB) ? altB : altA);
}

export function trailColorSampleCount(altA, altB, lengthPx) {
    const a = Number(altA);
    const b = Number(altB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
    const altSteps = Math.ceil(Math.abs(b - a) / 1000);
    const pxSteps = Math.ceil(Math.max(0, Number(lengthPx) || 0) / 26);
    return Math.max(1, Math.min(48, Math.max(altSteps, pxSteps, 1)));
}

export function trailHistorySampleCount(altA, altB) {
    const a = Number(altA);
    const b = Number(altB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
    let parts = Math.max(1, Math.min(47, Math.ceil(Math.abs(b - a) / 2000)));
    if (parts > 1 && parts % 2 === 0) parts += 1;
    return parts;
}

export function ghostTracksLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById('ghost-tracks-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'ghost-tracks-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    return layer;
}

export function updateMeasuringTool(x, y) {
    if (ctx.measuringline == null) return;
    ctx.measuringline.setAttribute("x2", x);
    ctx.measuringline.setAttribute("y2", y);
    ctx.measuringline.setAttribute("stroke-width", 1 * ctx.currentZoom);

    const dx = x - ctx.measuringLineStart.x;
    const dy = y - ctx.measuringLineStart.y;
    const heading = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    const oppositeHeading = (heading + 180) % 360;

    const factor = dx > 0 ? 1 : -1;
    ctx.measuringline.setAttribute('factor', factor);

    if (!ctx.vectorDirOnly.checked) {
        ctx.textStart.textContent = `${Math.round(heading)}°`;
        ctx.textStart.setAttribute("x", ctx.measuringLineStart.x - (20 * factor) * ctx.currentZoom);
        ctx.textStart.setAttribute("y", ctx.measuringLineStart.y + 4 * ctx.currentZoom);
        ctx.textStart.setAttribute("font-size", 12 * ctx.currentZoom);

        ctx.textEnd.textContent = `${Math.round(oppositeHeading)}°`;
        ctx.textEnd.setAttribute("x", x + (20 * factor) * ctx.currentZoom);
        ctx.textEnd.setAttribute("y", y + 4 * ctx.currentZoom);
        ctx.textEnd.setAttribute("font-size", 12 * ctx.currentZoom);

        if (ctx.vectorDistance.checked) {
            // Distance in px, then convert to NM
            const distPx = Math.sqrt(dx * dx + dy * dy);
            const distStuds = distPx * 100; // 100 studs per px
            const distNM = distStuds / 3307.14286;
            ctx.textDistance.textContent = `${distNM.toFixed(2)} NM`;
        } else {
            ctx.textDistance.textContent = '';
        }
    } else {
        ctx.textDistance.textContent = `${Math.round(heading)}°`;
        ctx.textStart.textContent = '';
        ctx.textEnd.textContent = '';
    }

    ctx.textDistance.setAttribute("x", (ctx.measuringLineStart.x + x) / 2);
    ctx.textDistance.setAttribute("y", (ctx.measuringLineStart.y + y) / 2);
    ctx.textDistance.setAttribute("font-size", 12 * ctx.currentZoom);
}

export function buildRangeRings(layer) {
    const NS = 'http://www.w3.org/2000/svg';
    // ATASOFT: one group per range so a ring and its label are hidden
    // together. On a wide view the 1 NM / 2.5 NM rings are only a few pixels
    // around the centre reticle; their labels stacked up in the middle of the
    // scope and read as a stray "NM" annotation (the reported "what is that NM
    // thing in the middle"). They appear once they are big enough to read.
    for (const nm of ctx.RANGE_RING_NM) {
        const radius = nm * ctx.NM_TO_UNITS;

        const group = document.createElementNS(NS, 'g');
        group.setAttribute('class', 'range-ring-group');
        group.dataset.nm = String(nm);

        const circle = document.createElementNS(NS, 'circle');
        // The 10 NM ring is the one distances are read against, so it gets one
        // grade more contrast than the other ranges (see public/style.css).
        circle.setAttribute('class', nm === 10 ? 'range-ring range-ring-major' : 'range-ring');
        circle.setAttribute('cx', 0);
        circle.setAttribute('cy', 0);
        circle.setAttribute('r', radius);
        circle.setAttribute('vector-effect', 'non-scaling-stroke');
        group.appendChild(circle);

        // One label per ring, on the 12 o'clock spoke just inside the circle,
        // so it never sits on top of the 3 o'clock data.
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('class', 'range-ring-label');
        label.setAttribute('x', 0);
        label.setAttribute('y', radius - 5);
        label.setAttribute('text-anchor', 'middle');
        label.textContent = `${nm} NM`;
        group.appendChild(label);
        layer.appendChild(group);
    }

    // ATASOFT: a small centre reticle under the traffic. It marks where the
    // scope is centred (which is where the ranges and the published airspace
    // are measured from) and gives the empty middle of a wide view something to
    // read as "a radar" rather than as a dark rectangle. Deliberately the
    // quietest line on the map: four short arms with a gap in the middle, so a
    // target sitting on the centre is never obscured.
    const RETICLE_ARM = 9;
    const reticle = document.createElementNS(NS, 'g');
    reticle.setAttribute('class', 'scope-reticle');
    reticle.setAttribute('pointer-events', 'none');
    reticle.setAttribute('aria-hidden', 'true');
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const arm = document.createElementNS(NS, 'line');
        arm.setAttribute('x1', dx * RETICLE_ARM * 0.34);
        arm.setAttribute('y1', dy * RETICLE_ARM * 0.34);
        arm.setAttribute('x2', dx * RETICLE_ARM);
        arm.setAttribute('y2', dy * RETICLE_ARM);
        reticle.appendChild(arm);
    }
    layer.appendChild(reticle);

    // The rings are vector art in map units, so their labels would grow with
    // every zoom step. Unlike chart lettering (which keeps its own relative
    // sizes inside an 8-13 px band), a range label is a unit marker: it has to
    // stay ONE size on screen, or "10 NM" reads bigger at zoom-in than at the
    // wide view it is used to measure.
    updateRangeRingLabels(layer);
    updateRangeRingVisibility(layer);
    document.addEventListener('wheel', () => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    });
    window.addEventListener('resize', () => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    });
    // The rings are built before fetchMapLayer() sets the scope's initial
    // viewBox, so the first visibility pass sees the coast file's own viewBox -
    // which is why the 2.5 NM label used to sit in the middle of the wide view.
    setTimeout(() => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    }, 0);
}

export function refreshRangeRingScale() {
    const layer = document.querySelector('.range-rings');
    if (!layer) return;
    updateRangeRingLabels(layer);
    updateRangeRingVisibility(layer);
}

export function updateRangeRingLabels(layer) {
    if (!layer) return;
    const labels = layer.querySelectorAll('.range-ring-label');
    if (!labels.length) return;
    let k = 0;
    for (const t of labels) {
        const m = t.getScreenCTM();
        if (m && (m.a || m.b)) { k = Math.hypot(m.a, m.b); break; }
    }
    if (!k) return;
    labels.forEach(t => {
        t.style.fontSize = `${(ctx.RANGE_RING_LABEL_PX / k).toFixed(3)}px`;
        // The label sits just inside its ring; that gap has to shrink in map
        // units as the scope zooms in, or it walks into the circle's centre.
        const nm = parseFloat(t.parentElement && t.parentElement.dataset.nm);
        if (Number.isFinite(nm)) t.setAttribute('y', nm * ctx.NM_TO_UNITS - (4 / k));
    });
}

export function updateRangeRingVisibility(layer) {
    const svg = document.getElementById('map-svg');
    if (!layer || !svg) return;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const width = vb && vb.width > 0 ? vb.width : 0;
    const screenWidth = svg.clientWidth || 0;
    if (!(width > 0) || !(screenWidth > 0)) return;
    const pxPerUnit = screenWidth / width;
    layer.querySelectorAll('.range-ring-group').forEach(group => {
        const nm = parseFloat(group.dataset.nm);
        if (!Number.isFinite(nm)) return;
        group.style.display = nm * ctx.NM_TO_UNITS * pxPerUnit >= ctx.RANGE_RING_MIN_PX ? '' : 'none';
    });
}

export function fetchMapLayer(container) {
    //fetch main SVG
    fetch(assetUrl('public/assets/coast.svg'))
        .then(response => {
            if (!response.ok) {
                throw new Error('Failed to load SVG: ' + response.status);
            }
            return response.text();
        })
        .then(async svgText => {
            svgText = svgText.replace(/(fill|stroke)="[^"]*"/g, '');
            // ATASOFT: the landmass artwork is hand-coloured #333333 (one island
            // group in rgb(51,51,51)), a flat dark grey that sat too close to
            // the old background value for the coast to read as a shape. The
            // colour stays in the asset, but points at the stylesheet's own
            // variables, so the whole scope palette - land, land edge, airspace
            // bounds and the range rings - is decided in public/style.css.
            // The coast artwork is drawn with no outline at all (`stroke:none`),
            // so the land read as one unbroken block with no coastline. The
            // outline is redirected to the same edge colour here; its width
            // comes from the stylesheet, as a non-scaling hairline.
            svgText = svgText
                .replace(/#333333/gi, 'var(--map-land)')
                .replace(/rgb\(\s*51\s*,\s*51\s*,\s*51\s*\)/gi, 'var(--map-land-edge)')
                .replace(/stroke\s*:\s*none/gi, 'stroke:var(--map-land-edge)');
            container.innerHTML += svgText;

            const svg = container.querySelector('svg');
            if (!svg) throw new Error('No <svg> element found in file');

            svg.setAttribute('id', 'map-svg');

            // ATASOFT: the coast shapes are wrapped in their own group so the
            // stylesheet can colour exactly them. The airspace bounds, the
            // airport charts and the fixes are appended into this same element
            // later, so a bare `#map-svg path` rule would repaint all of them.
            const coastLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            coastLayer.setAttribute('class', 'coast-layer');
            while (svg.firstChild) coastLayer.appendChild(svg.firstChild);
            svg.appendChild(coastLayer);

            // ATASOFT: range rings around the scope centre, so the display
            // reads as a radar and a distance can be judged at a glance. The
            // rings group is inserted now, synchronously, so it always sits
            // under the boundaries and the charts whatever loads first, and
            // under every aircraft (they are appended last).
            const ringsLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            ringsLayer.setAttribute('class', 'range-rings');
            ringsLayer.setAttribute('pointer-events', 'none');
            svg.appendChild(ringsLayer);
            buildRangeRings(ringsLayer);

            //get viewBox
            const viewBox = svg.viewBox.baseVal;

            //screen center the SVG
            const bbox = svg.getBBox();
            viewBox.width = bbox.width;
            viewBox.height = bbox.height;
            viewBox.x = -viewBox.width / 2;
            viewBox.y = -viewBox.height / 2;
            const initialViewBoxX = viewBox.x;
            const initialViewBoxY = viewBox.y;
            let initalviewBoxwidth = viewBox.width;
            let initalviewBoxheight = viewBox.height;
            ctx.radarFitWidth = viewBox.width;

            /*
            window.addEventListener('resize', () => {
                //update viewBox refence size
                const bbox = svg.getBBox();
                viewBox.width = bbox.width;
                viewBox.height = bbox.height;
                viewBox.x = -viewBox.width / 2;
                viewBox.y = -viewBox.height / 2;
                initalviewBoxwidth = viewBox.width;
                initalviewBoxheight = viewBox.height;
            }); */

            let isPanning = false;
            let start = { x: 0, y: 0 };

            svg.addEventListener('mousedown', e => {
                if (e.button === 2) {
                    isPanning = true;
                    start = { x: e.clientX, y: e.clientY };
                    // ATASOFT: the user just grabbed the map themselves -
                    // stop auto-following the selected aircraft so it isn't
                    // fighting their pan every update.
                    ctx.followSelectedAircraft = false;
                    e.preventDefault();
                }
            });

            //measuring tool
            svg.addEventListener('dblclick', (e) => {
                if (['tspan1', 'tspan2', 'tspan3'].includes(e.target.getAttribute('id')) || String(e.target.getAttribute('id')).startsWith('tspanExtra')) return;
                const pt = svg.createSVGPoint();
                pt.x = e.clientX;
                pt.y = e.clientY;
                const svgP = pt.matrixTransform(svg.getScreenCTM().inverse());
                const x = svgP.x;
                const y = svgP.y;

                if (!ctx.isMeasuring) {
                    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    group.setAttribute('class', 'vector');

                    ctx.measuringLineStart = { x, y };

                    ctx.measuringline = document.createElementNS("http://www.w3.org/2000/svg", "line");
                    ctx.measuringline.setAttribute("x1", x);
                    ctx.measuringline.setAttribute("y1", y);
                    ctx.measuringline.setAttribute("x2", x);
                    ctx.measuringline.setAttribute("y2", y);
                    ctx.measuringline.setAttribute("stroke", ctx.vectorColor.value);
                    group.setAttribute("color", ctx.vectorColor.value);
                    ctx.measuringline.setAttribute("stroke-width", "1");
                    ctx.measuringline.setAttribute("id", "measuringline");

                    ctx.textStart = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    ctx.textStart.setAttribute("fill", "white");
                    ctx.textStart.setAttribute("font-size", "12px");
                    ctx.textStart.setAttribute("text-anchor", "middle");
                    ctx.textStart.setAttribute("id", "textStart");

                    ctx.textEnd = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    ctx.textEnd.setAttribute("fill", "white");
                    ctx.textEnd.setAttribute("font-size", "12px");
                    ctx.textEnd.setAttribute("text-anchor", "middle");
                    ctx.textEnd.setAttribute("id", "textEnd");

                    ctx.textDistance = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    ctx.textDistance.setAttribute("fill", "white");
                    ctx.textDistance.setAttribute("font-size", "12px");
                    ctx.textDistance.setAttribute("text-anchor", "middle");

                    const distanceOn = ctx.vectorDistance.checked ? 'true' : 'false';
                    group.setAttribute('distance', distanceOn);

                    if (ctx.vectorDirOnly.checked) {
                        group.setAttribute('distance', false);
                        group.setAttribute('dirOnly', true);
                    } else {
                        group.setAttribute('dirOnly', false);
                    }

                    document.addEventListener('wheel', () => {
                        group.querySelector("line").setAttribute("stroke-width", 1 * ctx.currentZoom);
                        group.querySelectorAll("text").forEach(text => {
                            text.setAttribute("font-size", 12 * ctx.currentZoom);
                        });

                        const measuringline = group.querySelector("#measuringline");
                        const textStart = group.querySelector("#textStart");
                        textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(measuringline.getAttribute('factor'))) * ctx.currentZoom);
                        textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * ctx.currentZoom);

                        const textEnd = group.querySelector("#textEnd");
                        textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * parseFloat(measuringline.getAttribute('factor'))) * ctx.currentZoom);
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

                    group.appendChild(ctx.measuringline);
                    group.appendChild(ctx.textStart);
                    group.appendChild(ctx.textEnd);
                    group.appendChild(ctx.textDistance);

                    document.getElementById('vector-container').insertAdjacentElement("afterbegin", group);
                    ctx.isMeasuring = true;
                } else {
                    // Clear all elements and reset state
                    if (ctx.doVectorDelete) {
                        document.getElementById('vector-container').querySelector('.vector').remove();
                    }
                    ctx.measuringline = ctx.textStart = ctx.textEnd = null;
                    ctx.measuringLineStart = null;
                    ctx.isMeasuring = false;
                }
            });

            svg.addEventListener('mousemove', e => {
                if (!isPanning) return;

                const rect = container.getBoundingClientRect();

                //calculate scale factors
                const scaleX = viewBox.width / Math.min(rect.width, initalviewBoxwidth);
                const scaleY = viewBox.height / Math.min(rect.height, initalviewBoxheight);

                const dxScreen = e.clientX - start.x;
                const dyScreen = e.clientY - start.y;
                const dx = dxScreen * scaleX;
                const dy = dyScreen * scaleY;

                //update viewBox position
                viewBox.x -= dx;
                viewBox.y -= dy;

                //update start point
                start.x = e.clientX;
                start.y = e.clientY;
            });

            svg.addEventListener('mouseup', e => {
                if (e.button === 2) {
                    isPanning = false;
                }
            });
            svg.addEventListener('mouseleave', () => {
                isPanning = false;
            });

            //prevent context menu on right click
            svg.addEventListener('contextmenu', e => {
                e.preventDefault();
            });

            svg.addEventListener('wheel', e => {
                e.preventDefault();

                const zoomIntensity = 0.1;
                const mouseX = e.offsetX;
                const mouseY = e.offsetY;

                //calculate relative position
                const rect = svg.getBoundingClientRect();
                const zoomPointX = viewBox.x + (e.clientX - rect.left) / rect.width * viewBox.width;
                const zoomPointY = viewBox.y + (e.clientY - rect.top) / rect.height * viewBox.height;

                //zoom in or out - the fit is the widest allowed view, and a
                // 0.1-NM window is the closest. `appliedDelta` is what the
                // viewBox actually changed by, so when a wheel step is clipped
                // at a limit the aircraft symbols and data blocks do not keep
                // scaling as if the full step had happened.
                const rawDelta = e.deltaY < 0 ? 1 - zoomIntensity : 1 + zoomIntensity;
                const previousWidth = viewBox.width;
                const nextWidth = clampMapViewBoxWidth(previousWidth * rawDelta, initalviewBoxwidth);
                const appliedDelta = previousWidth > 0 ? nextWidth / previousWidth : 1;
                if (!Number.isFinite(appliedDelta) || Math.abs(appliedDelta - 1) < 1e-9) {
                    // Already at the fit / closest limit - do not drift. If the
                    // fit is where we are, a further wheel-out restores the
                    // centred whole-map view after the user has panned it.
                    const bounds = mapZoomWidthBounds(initalviewBoxwidth);
                    if (bounds && Math.abs(viewBox.width - bounds.max) < 1e-9) {
                        viewBox.x = initialViewBoxX;
                        viewBox.y = initialViewBoxY;
                    }
                    return;
                }
                viewBox.width = nextWidth;
                viewBox.height *= appliedDelta;

                const zoomBounds = mapZoomWidthBounds(initalviewBoxwidth);
                const atFullMap = zoomBounds && appliedDelta > 1 && Math.abs(nextWidth - zoomBounds.max) < 1e-9;
                if (atFullMap) {
                    // When the user reaches the fitted limit, show the WHOLE map
                    // again rather than a full-width window panned off one edge.
                    viewBox.x = initialViewBoxX;
                    viewBox.y = initialViewBoxY;
                } else {
                    //adjust x/y so zoom is centered on cursor
                    viewBox.x = zoomPointX - (mouseX / svg.clientWidth) * viewBox.width;
                    viewBox.y = zoomPointY - (mouseY / svg.clientHeight) * viewBox.height;
                }

                const planeIcons = svg.querySelectorAll('.aircraft-icon');

                planeIcons.forEach(child => {
                    child.setAttribute('r', parseFloat(child.getAttribute('r')) * appliedDelta);
                });

                // ATASOFT: keep the aircraft symbol's on-screen size constant
                // across zoom, exactly like the dot above. The counter-scale
                // sits on one group per aircraft, so the shape, its accent path
                // and any turning rotors stay together at every zoom level.
                svg.querySelectorAll('.aircraft-symbol-scale').forEach(group => {
                    const newScale = parseFloat(group.dataset.scale) * appliedDelta;
                    group.dataset.scale = newScale;
                    group.setAttribute('transform', `scale(${newScale})`);
                });

                ctx.currentZoom *= appliedDelta;
                // Range labels are unit markers, not chart lettering: this pins
                // them to a constant 10 px on screen on the very wheel step
                // that changed the scale.
                refreshRangeRingScale();

                // ATASOFT: re-render every radar data block on the same wheel, so
                // the callsign/altitude/heading text keeps a constant on-screen
                // size and stays beside its aircraft while the scope is zoomed.
                // Without this the text scaled with the map until the next 3 s
                // data cycle caught up - the giant callsign reported on a zoomed
                // scope. updateLabel re-derives the font size and the offset from
                // currentZoom, updateConnector follows the text block.
                reflowAircraftLabels();
                // The whole-minute dots on the predictive vector are sized from
                // currentZoom, so they have to be re-derived on the same wheel
                // step as everything else; before this they kept the size of
                // the previous zoom until the next feed poll.
                refreshAllSpeedVectors();

                // Keep icons, both fix text lines, offsets and halo at a
                // constant screen size while the viewBox changes.
                refreshFixPresentation();
                if (typeof window.updateIncidentMarkers === 'function') {
                    window.updateIncidentMarkers(svg, ctx.currentZoom);
                }
                //console.log(currentZoom);
                //console.log('x', viewBox.x, ' y', viewBox.y);
            });

            v101ScopeZoomHook = (targetZoom) => {
                const zoom = Number(targetZoom);
                if (!(zoom > 0)) return false;
                const zoomBounds = mapZoomWidthBounds(initalviewBoxwidth);
                const nextWidth = clampMapViewBoxWidth(initalviewBoxwidth / zoom, initalviewBoxwidth);
                const previousWidth = viewBox.width;
                if (!(previousWidth > 0)) return false;
                if (Math.abs(nextWidth - previousWidth) < 1e-6) return true;
                const appliedDelta = nextWidth / previousWidth;
                const centerX = viewBox.x + viewBox.width / 2;
                const centerY = viewBox.y + viewBox.height / 2;
                viewBox.width = nextWidth;
                viewBox.height *= appliedDelta;
                if (zoomBounds && Math.abs(nextWidth - zoomBounds.max) < 1e-9) {
                    viewBox.x = initialViewBoxX;
                    viewBox.y = initialViewBoxY;
                } else {
                    viewBox.x = centerX - viewBox.width / 2;
                    viewBox.y = centerY - viewBox.height / 2;
                }
                svg.querySelectorAll('.aircraft-icon').forEach(child => {
                    child.setAttribute('r', parseFloat(child.getAttribute('r')) * appliedDelta);
                });
                svg.querySelectorAll('.aircraft-symbol-scale').forEach(group => {
                    const newScale = parseFloat(group.dataset.scale) * appliedDelta;
                    group.dataset.scale = newScale;
                    group.setAttribute('transform', `scale(${newScale})`);
                });
                ctx.currentZoom *= appliedDelta;
                refreshRangeRingScale();
                reflowAircraftLabels();
                refreshAllSpeedVectors();
                refreshFixPresentation();
                if (typeof window.updateIncidentMarkers === 'function') {
                    window.updateIncidentMarkers(svg, ctx.currentZoom);
                }
                return true;
            };

            //fetch boundaries SVG
            fetch(assetUrl('public/assets/boundaries.svg'))
                .then(response => {
                    if (!response.ok) {
                        throw new Error('Failed to load SVG: ' + response.status);
                    }
                    return response.text();
                })
                .then(async boundariesText => {
                    // ATASOFT: same treatment as the coast layer - the airspace
                    // boundaries are drawn in #333333, which on the new land
                    // colour is invisible. Only the paint colour is redirected;
                    // every other style property (display, font-size, the
                    // non-scaling-stroke hairlines) is left exactly as drawn.
                    boundariesText = boundariesText.replace(/#333333/gi, 'var(--map-boundary)');
                    const svg = document.getElementById('map-svg');
                    // ATASOFT: append the boundary SVG as a node instead of
                    // `svg.innerHTML += ...`. Re-parsing innerHTML replaced every
                    // existing layer and listener - which silently deleted the
                    // ATIS-selected runway-aid cones that were drawn before the
                    // boundary artwork finished loading.
                    let boundaries = null;
                    try {
                        const parsed = new DOMParser().parseFromString(boundariesText, 'image/svg+xml');
                        if (parsed && parsed.documentElement && parsed.documentElement.nodeName.toLowerCase() === 'svg') {
                            boundaries = document.importNode(parsed.documentElement, true);
                        }
                    } catch (_) { /* fall back to the innerHTML path below */ }
                    if (boundaries) {
                        svg.appendChild(boundaries);
                    } else {
                        svg.innerHTML += boundariesText;
                        boundaries = svg.querySelector('svg');
                    }
                    if (!boundaries) throw new Error('No <svg> element found in file');

                    boundaries.setAttribute('id', 'boundaries-svg');
                    // ATASOFT: honour the persisted Airspace Bounds setting the
                    // first time the boundaries layer actually exists.
                    boundaries.style.display = ctx.settingsAirspaceBounds ? 'block' : 'none';

                    runOnMapLoad();

                    //add vector layer
                    const vectorLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    vectorLayer.setAttribute('id', 'vector-container');
                    svg.appendChild(vectorLayer);

                    //add fix layer
                    const fixLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    fixLayer.setAttribute('id', 'fix-container');
                    svg.appendChild(fixLayer);

                    // ATASOFT: the persisted Draw Fixes toggle fires during
                    // startup, BEFORE this asynchronously-loaded layer exists.
                    // drawFixes() correctly bails out then, but nothing used
                    // to call it again here - so after a reload the checkbox
                    // stayed ticked while the scope stayed empty until the
                    // controller unticked and reticked it. Now the map finish
                    // line paints the saved state itself.
                    if (ctx.settingsDrawFixes) drawFixes();
                    // ATASOFT: the runway-aid layer is rebuilt once the map is
                    // complete, so an ATIS-selected cone is never lost while the
                    // coast/boundary artwork is still loading.
                    if (ctx.runwayAidsEnabled.size) redrawAllRunwayAids();
                })
                .catch(err => {
                    console.error(err);
                    container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
                })
        })
        .catch(err => {
            console.error(err);
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}

export function getRunwayAidGeometry(icao, rwy) {
    // One source of truth: the chart's own course and threshold (see
    // src/approachLine.js). The cone, the extended centreline, the route
    // builder's final leg and the safety corridor all read this same line, so
    // they sit on top of each other on every airport.
    const line = ctx.approachLines.getApproachLine(icao, rwy);
    if (!line) return null;
    return {
        key: line.key,
        tx: line.tx, ty: line.ty,
        dirX: line.dirX, dirY: line.dirY,
        approachHdg: line.outward,
        calibrated: line.verified,
    };
}

export function getRunwayAidsLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById('runway-aids-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'runway-aids-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        // keep aids underneath trails/aircraft
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    return layer;
}

export function getWorldUnitsPerPixel() {
    const k = mapPixelsPerUnit();
    if (k > 0) return 1 / k;
    return ctx.currentZoom || 1;
}

export function removeRunwayAid(key) {
    const layer = document.getElementById('runway-aids-layer');
    if (!layer) return;
    layer.querySelectorAll('.runway-aid').forEach(g => {
        if (g.dataset.key === key) g.remove();
    });
}

export function drawRunwayAid(icao, rwy) {
    const geo = getRunwayAidGeometry(icao, rwy);
    const layer = getRunwayAidsLayer();
    if (!geo || !layer) return;
    removeRunwayAid(geo.key);

    const NS = 'http://www.w3.org/2000/svg';
    const u = getWorldUnitsPerPixel(); // world units per screen px
    const pxPerNM = ctx.NM_TO_UNITS / u;
    const { tx, ty, dirX, dirY } = geo;
    const perpX = -dirY, perpY = dirX;
    const aidNm = Math.min(ctx.RUNWAY_AID_LENGTH_NM, ctx.RUNWAY_AID_CONE_NM);
    const lenUnits = aidNm * ctx.NM_TO_UNITS;
    const coneUnits = ctx.RUNWAY_AID_CONE_NM * ctx.NM_TO_UNITS;

    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'runway-aid');
    g.dataset.key = geo.key;

    // v6.1.6: each half of the aid has its own switch (and ATIS auto mode).
    const vis = approachAidsVisible();
    if (!vis.lines && !vis.cones) return;

    // ILS cone (funnel widening away from the threshold)
    const a = ctx.RUNWAY_AID_CONE_HALF_ANGLE_DEG * Math.PI / 180;
    const rot = (ang) => {
        const c = Math.cos(ang), s = Math.sin(ang);
        return { x: dirX * c - dirY * s, y: dirX * s + dirY * c };
    };
    const d1 = rot(a), d2 = rot(-a);
    const cone = document.createElementNS(NS, 'polygon');
    cone.setAttribute('points',
        `${tx},${ty} ${tx + d1.x * coneUnits},${ty + d1.y * coneUnits} ${tx + d2.x * coneUnits},${ty + d2.y * coneUnits}`);
    cone.setAttribute('fill', ctx.RUNWAY_AID_COLOR);
    cone.setAttribute('fill-opacity', 0.07);
    cone.setAttribute('stroke', ctx.RUNWAY_AID_COLOR);
    cone.setAttribute('stroke-opacity', 0.45);
    cone.setAttribute('stroke-width', 0.8);
    cone.setAttribute('vector-effect', 'non-scaling-stroke');
    if (vis.cones) g.appendChild(cone);

    // Extended centerline
    const cl = document.createElementNS(NS, 'line');
    cl.setAttribute('x1', tx); cl.setAttribute('y1', ty);
    cl.setAttribute('x2', tx + dirX * lenUnits); cl.setAttribute('y2', ty + dirY * lenUnits);
    cl.setAttribute('stroke', ctx.RUNWAY_AID_COLOR);
    cl.setAttribute('stroke-width', 1);
    cl.setAttribute('stroke-opacity', 0.9);
    cl.setAttribute('vector-effect', 'non-scaling-stroke');
    if (vis.lines) g.appendChild(cl);

    // NM ticks: every 1 NM (only when they'd be >= 6 px apart), longer every 5 NM
    for (let i = 1; i <= aidNm; i++) {
        if (!vis.lines) break;
        const major = i % 5 === 0;
        if (!major && pxPerNM < 6) continue;
        const px = tx + dirX * i * ctx.NM_TO_UNITS;
        const py = ty + dirY * i * ctx.NM_TO_UNITS;
        const half = (major ? 5 : 2.5) * u;
        const tick = document.createElementNS(NS, 'line');
        tick.setAttribute('x1', px - perpX * half); tick.setAttribute('y1', py - perpY * half);
        tick.setAttribute('x2', px + perpX * half); tick.setAttribute('y2', py + perpY * half);
        tick.setAttribute('stroke', ctx.RUNWAY_AID_COLOR);
        tick.setAttribute('stroke-width', 1);
        tick.setAttribute('vector-effect', 'non-scaling-stroke');
        g.appendChild(tick);

        if (major) {
            const t = document.createElementNS(NS, 'text');
            t.setAttribute('x', px + perpX * 9 * u);
            t.setAttribute('y', py + perpY * 9 * u + 3 * u);
            t.setAttribute('text-anchor', 'middle');
            t.setAttribute('fill', ctx.RUNWAY_AID_COLOR);
            t.setAttribute('font-size', 9 * u);
            t.textContent = `${i}`;
            g.appendChild(t);
        }
    }

    // Runway label at the outer end (with "~" when the threshold is only approximate)
    const lbl = document.createElementNS(NS, 'text');
    lbl.setAttribute('x', tx + dirX * lenUnits + dirX * 10 * u);
    lbl.setAttribute('y', ty + dirY * lenUnits + dirY * 10 * u);
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('fill', ctx.RUNWAY_AID_COLOR);
    lbl.setAttribute('font-size', 10 * u);
    lbl.setAttribute('font-weight', 'bold');
    lbl.textContent = `${geo.calibrated ? '' : '~'}RWY ${String(rwy).toUpperCase()}`;
    if (vis.lines || vis.cones) g.appendChild(lbl);

    // The outer label sits 15 NM from the threshold and is often outside the
    // viewport. Put the same designator on the cone itself, so a controller
    // who turns the centreline off still sees which runway the cone belongs to.
    if (vis.cones) {
        const coneLbl = document.createElementNS(NS, 'text');
        coneLbl.setAttribute('x', tx + dirX * ctx.RUNWAY_AID_CONE_NM * 0.75 * ctx.NM_TO_UNITS + perpX * 12 * u);
        coneLbl.setAttribute('y', ty + dirY * ctx.RUNWAY_AID_CONE_NM * 0.75 * ctx.NM_TO_UNITS + perpY * 12 * u);
        coneLbl.setAttribute('text-anchor', 'middle');
        coneLbl.setAttribute('fill', ctx.RUNWAY_AID_COLOR);
        coneLbl.setAttribute('font-size', 10 * u);
        coneLbl.setAttribute('font-weight', 'bold');
        coneLbl.setAttribute('paint-order', 'stroke');
        coneLbl.setAttribute('stroke', '#04120c');
        coneLbl.setAttribute('stroke-width', 3 * u);
        coneLbl.setAttribute('stroke-linejoin', 'round');
        coneLbl.textContent = `${geo.calibrated ? '' : '~'}RWY ${String(rwy).toUpperCase()}`;
        g.appendChild(coneLbl);
    }

    layer.appendChild(g);
}

export function redrawAllRunwayAids() {
    if (!ctx.runwayAidsAirport) return;
    ctx.runwayAidsEnabled.forEach(key => {
        const idx = key.indexOf('-');
        drawRunwayAid(key.slice(0, idx), key.slice(idx + 1));
    });
}

export function runwayNumberDesignator(rwy) {
    const raw = String(rwy || '').trim().toUpperCase();
    const m = raw.match(/^(\d{1,2})([LCR]?)$/);
    if (!m) return raw;
    return `${m[1].padStart(2, '0')}${m[2]}`;
}

export function getRunwayNumbersLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById(ctx.RUNWAY_NUMBER_LAYER_ID);
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', ctx.RUNWAY_NUMBER_LAYER_ID);
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        const runwayAids = document.getElementById('runway-aids-layer');
        const before = runwayAids || trails;
        if (before && before.parentNode === svg) svg.insertBefore(layer, before);
        else svg.appendChild(layer);
    }
    return layer;
}

export function scheduleRunwayNumberRedraw() {
    if (ctx.runwayNumbersRedrawQueued) return;
    ctx.runwayNumbersRedrawQueued = true;
    const run = () => {
        ctx.runwayNumbersRedrawQueued = false;
        drawAllRunwayNumbers();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else run();
}

export function drawAllRunwayNumbers() {
    const layer = getRunwayNumbersLayer();
    if (!layer) return;
    // A not-yet-laid-out scope has no honest screen scale. Drawing with the
    // currentZoom fallback here is exactly how a fresh load produced giant
    // numbers before the first resize; wait for a measurable viewBox instead.
    const svg = document.getElementById('map-svg');
    const width = svg && svg.getBoundingClientRect ? svg.getBoundingClientRect().width : 0;
    if (!(width > 0)) return;
    const u = getWorldUnitsPerPixel();
    if (!Number.isFinite(u) || u <= 0) return;
    layer.textContent = '';

    // Runtime calibration values override the generated thresholds exactly as
    // they do for the approach line / ILS cone.
    const thresholds = Object.assign({}, RunwayThresholds, ctx.runtimeRunwayThresholds);
    for (const [key, threshold] of Object.entries(thresholds)) {
        if (!threshold) continue;
        const x0 = Number(threshold.x);
        const y0 = Number(threshold.y);
        const hdg = Number(threshold.hdg);
        if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(hdg)) continue;
        const parts = key.split('-');
        const rwy = parts.length > 1 ? parts.slice(1).join('-') : key;
        // Only label pavement that is actually on screen at a readable size.
        // This keeps the numbers in the wide view from screenshot 1 without
        // turning a full-map view into a wall of labels from every field.
        const icao = String(parts[0] || '').toUpperCase();
        const chart = ctx.groundChartElements.get(icao);
        const chartWidth = chart && typeof chart.getBoundingClientRect === 'function'
            ? chart.getBoundingClientRect().width
            : 0;
        if (!(chartWidth >= ctx.RUNWAY_NUMBER_MIN_CHART_PX)) continue;

        const rad = hdg * Math.PI / 180;
        const inwardX = Math.sin(rad);
        const inwardY = -Math.cos(rad);
        const x = x0 + inwardX * ctx.RUNWAY_NUMBER_INSET_PX * u;
        const y = y0 + inwardY * ctx.RUNWAY_NUMBER_INSET_PX * u;

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'runway-number');
        text.dataset.runway = key;
        text.setAttribute('x', x.toFixed(2));
        text.setAttribute('y', y.toFixed(2));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'middle');
        // ATASOFT: keep the designator parallel to the runway but never
        // upside down. hdg - 90 is the baseline angle; the reciprocal
        // threshold lands at 160-200 degrees, which SVG would paint as an
        // inverted "25L" / "07R". Folding that angle back into [-90, 90]
        // keeps the text on the same centreline and readable from either end.
        let labelAngle = hdg - 90;
        if (labelAngle > 90) labelAngle -= 180;
        else if (labelAngle < -90) labelAngle += 180;
        text.setAttribute('transform', `rotate(${labelAngle.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})`);
        text.setAttribute('font-size', `${(ctx.RUNWAY_NUMBER_PX * u).toFixed(2)}px`);
        text.setAttribute('font-weight', '600');
        text.setAttribute('font-family', 'var(--font-data), ui-monospace, monospace');
        text.setAttribute('letter-spacing', `${(0.4 * u).toFixed(2)}px`);
        text.setAttribute('fill', '#e4ebf5');
        text.setAttribute('stroke', '#04070f');
        text.setAttribute('stroke-width', `${(ctx.RUNWAY_NUMBER_HALO_PX * u).toFixed(2)}px`);
        text.setAttribute('stroke-linejoin', 'round');
        text.setAttribute('paint-order', 'stroke fill');
        text.textContent = runwayNumberDesignator(rwy);
        layer.appendChild(text);
    }
}

export function watchRunwayNumberZoom() {
    const svg = document.getElementById('map-svg');
    if (!svg || svg.dataset.runwayNumberWatch) return;
    svg.dataset.runwayNumberWatch = '1';

    const redraw = () => {
        const next = getWorldUnitsPerPixel();
        if (!Number.isFinite(next) || next <= 0) return;
        if (ctx.runwayNumbersLastScale && Math.abs(next - ctx.runwayNumbersLastScale) / ctx.runwayNumbersLastScale < 0.02) return;
        ctx.runwayNumbersLastScale = next;
        drawAllRunwayNumbers();
    };

    let queued = false;
    new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            redraw();
        });
    }).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
    window.addEventListener('resize', redraw);
    redraw();
}

export function watchRunwayAidZoom() {
    const svg = document.getElementById('map-svg');
    if (!svg || svg.dataset.runwayAidWatch) return;
    svg.dataset.runwayAidWatch = '1';
    let queued = false;
    new MutationObserver(() => {
        if (queued || ctx.runwayAidsEnabled.size === 0) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            const scale = getWorldUnitsPerPixel();
            if (ctx.runwayAidsLastScale && Math.abs(scale - ctx.runwayAidsLastScale) / ctx.runwayAidsLastScale < 0.02) return;
            ctx.runwayAidsLastScale = scale;
            redrawAllRunwayAids();
        });
    }).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
}

export function renderRunwayAidToggles(icao) {
    const container = document.getElementById('centerline-toggles');
    if (!container) return;

    // Switching airports clears the previous airport's aids (same as approach charts)
    if (ctx.runwayAidsAirport !== icao) {
        ctx.runwayAidsEnabled.clear();
        ctx.runwayAidsAuto.clear();
        ctx.runwayAidsManual.clear();
        ctx.atisApproachDismissed.clear();
        // Keep a report that belongs to this same field: it may have arrived
        // before the selector existed, and reapplyAtisApproachSelection()
        // turns it into the automatic runway ticks right after this reset.
        if (!ctx.lastAtisApproach || ctx.lastAtisApproach.field !== icao) {
            ctx.lastAtisApproach = { field: '', arrival: [], departure: [], cue: null };
        }
        const layer = document.getElementById('runway-aids-layer');
        if (layer) layer.innerHTML = '';
        ctx.runwayAidsAirport = icao;
        refreshAtisApproachStatus();
    }

    container.innerHTML = '';
    const runways = (airportInfo[icao] && airportInfo[icao].runways) || [];
    runways.forEach(rwy => {
        const key = `${icao}-${String(rwy).toUpperCase()}`;
        const label = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = ctx.runwayAidsEnabled.has(key);
        cb.addEventListener('change', e => {
            if (e.target.checked) {
                // An explicit tick outranks the ATIS: the aids are drawn even
                // when the report carries a visual/VFR cue.
                ctx.runwayAidsManual.add(key);
                ctx.runwayAidsAuto.delete(key);
                ctx.atisApproachDismissed.delete(key);
                ctx.atisApproachAllowed = true;
                ctx.runwayAidsEnabled.add(key);
                ctx.runwayAidsLastScale = getWorldUnitsPerPixel();
                drawRunwayAid(icao, rwy);
            } else {
                ctx.runwayAidsManual.delete(key);
                ctx.runwayAidsAuto.delete(key);
                ctx.atisApproachDismissed.add(key);
                ctx.runwayAidsEnabled.delete(key);
                removeRunwayAid(key);
            }
            refreshAtisApproachStatus();
        });
        label.appendChild(cb);
        label.append(` RWY ${rwy}${ctx.runwayAidsAuto.has(key) ? ' · ATIS' : ''}`);
        container.appendChild(label);
        container.appendChild(document.createElement('br'));
    });
    watchRunwayAidZoom();
}

export function initRunwayAidCalibration() {
    const svg = document.getElementById('map-svg');
    const cb = document.getElementById('runway-aid-calibration');
    if (!svg || !cb) return;
    cb.addEventListener('change', () => { ctx.runwayAidsCalibrationMode = cb.checked; });

    let downPos = null;
    svg.addEventListener('mousedown', e => { downPos = { x: e.clientX, y: e.clientY }; });
    svg.addEventListener('click', e => {
        if (!ctx.runwayAidsCalibrationMode) return;
        // ignore the click that ends a pan/drag
        if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 4) return;

        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        const x = Math.round(p.x * 10) / 10, y = Math.round(p.y * 10) / 10;

        const firstOn = Array.from(ctx.runwayAidsEnabled)[0] || `${ctx.runwayAidsAirport || ctx.airportSelector.value}-`;
        const key = (prompt(`Threshold key for x=${x}, y=${y}  (format ICAO-RWY, e.g. IRFD-25L):`, firstOn) || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{3,5}-\d{1,2}[LCR]?$/.test(key)) return;

        ctx.runtimeRunwayThresholds[key] = { x, y };
        // The calibration changes a threshold used by the approach line AND the
        // painted runway designator; redraw the latter immediately.
        drawAllRunwayNumbers();
        const line = `"${key}": { x: ${x}, y: ${y} },`;
        console.log('[ATASOFT] RunwayThresholds.js entry:\n' + line);
        try { navigator.clipboard && navigator.clipboard.writeText(line); } catch (_) {}
        if (ctx.runwayAidsEnabled.has(key)) {
            const idx = key.indexOf('-');
            drawRunwayAid(key.slice(0, idx), key.slice(idx + 1));
        }
    });
}

export function initAtasoftRadarAids() {
    const fplLabelToggle = document.getElementById('fpl-callsign-on-radar-toggle');
    if (fplLabelToggle) {
        fplLabelToggle.checked = ctx.showFplCallsignOnRadar;
        fplLabelToggle.addEventListener('change', () => {
            ctx.showFplCallsignOnRadar = fplLabelToggle.checked;
            try { localStorage.setItem('atasoft_fpl_callsign_on_radar', String(ctx.showFplCallsignOnRadar)); } catch (_) {}
            refreshAllLabels(); // instant, no delay - don't wait for the next poll
        });
    }

    const svToggle = document.getElementById('speed-vector-toggle');
    const svMinutes = document.getElementById('speed-vector-minutes');
    if (svToggle) {
        svToggle.checked = ctx.speedVectorEnabled;
        svToggle.addEventListener('change', () => {
            ctx.speedVectorEnabled = svToggle.checked;
            try { localStorage.setItem('atasoft_speed_vector_enabled', String(ctx.speedVectorEnabled)); } catch (_) {}
            refreshAllSpeedVectors();
        });
    }
    if (svMinutes) {
        svMinutes.value = String(ctx.speedVectorMinutes);
        svMinutes.addEventListener('change', () => {
            const v = parseInt(svMinutes.value, 10);
            if (v >= 1 && v <= 3) ctx.speedVectorMinutes = v;
            try { localStorage.setItem('atasoft_speed_vector_minutes', String(ctx.speedVectorMinutes)); } catch (_) {}
            refreshAllSpeedVectors();
        });
    }

    // ATASOFT: flight trails are now an explicit aid (off / last minute / full
    // flight) instead of permanent paint. Changing the mode drops the trails
    // already drawn, so the scope shows the chosen mode at once.
    const trailSelect = document.getElementById('trail-mode');
    if (trailSelect) {
        trailSelect.value = ctx.trailMode;
        trailSelect.addEventListener('change', () => {
            const mode = trailSelect.value;
            ctx.trailMode = (mode === 'short' || mode === 'full') ? mode : 'off';
            try { localStorage.setItem('atasoft_trail_mode', ctx.trailMode); } catch (_) {}
            clearAllTrails();
            updateAircraftLayer(ctx.aircraftData);
        });
    }

    // ATASOFT: "Only Selected Trail" - keep a track only for the aircraft whose
    // panel is open, so a sector full of departures stops looking like a web.
    // v6.1.6: approach centerline / ILS cone switches. Both default on; the
    // ATIS auto switch decides whether the current report may hide or show them.
    const approachLinesToggle = document.getElementById('approach-lines-toggle');
    if (approachLinesToggle) {
        approachLinesToggle.checked = ctx.approachLinesEnabled;
        approachLinesToggle.addEventListener('change', () => {
            ctx.approachLinesEnabled = approachLinesToggle.checked;
            try { localStorage.setItem('atasoft_approach_lines_enabled', String(ctx.approachLinesEnabled)); } catch (_) {}
            redrawAllRunwayAids();
        });
    }
    const ilsConesToggle = document.getElementById('ils-cones-toggle');
    if (ilsConesToggle) {
        ilsConesToggle.checked = ctx.ilsConesEnabled;
        ilsConesToggle.addEventListener('change', () => {
            ctx.ilsConesEnabled = ilsConesToggle.checked;
            try { localStorage.setItem('atasoft_ils_cones_enabled', String(ctx.ilsConesEnabled)); } catch (_) {}
            redrawAllRunwayAids();
        });
    }
    const atisApproachToggle = document.getElementById('atis-approach-auto-toggle');
    if (atisApproachToggle) {
        atisApproachToggle.checked = ctx.approachAtisAuto;
        atisApproachToggle.addEventListener('change', () => {
            ctx.approachAtisAuto = atisApproachToggle.checked;
            try { localStorage.setItem('atasoft_approach_atis_auto', String(ctx.approachAtisAuto)); } catch (_) {}
            ctx.atisApproachAllowed = true;
            if (!ctx.approachAtisAuto) {
                // The current ticks stay on the scope; they simply stop being
                // driven by the report from now on.
                ctx.runwayAidsAuto.clear();
            } else {
                // Read the report at once instead of waiting for the next poll.
                const icao = String(ctx.airportSelector.value || '').toUpperCase();
                if (/^[A-Z]{4}$/.test(icao)) atisLetter(icao);
            }
            refreshAtisApproachStatus();
            redrawAllRunwayAids();
            renderRunwayAidToggles(ctx.airportSelector.value);
        });
    }

    const trailSelectedToggle = document.getElementById('trail-selected-only');
    if (trailSelectedToggle) {
        trailSelectedToggle.checked = ctx.trailSelectedOnly;
        trailSelectedToggle.addEventListener('change', () => {
            ctx.trailSelectedOnly = trailSelectedToggle.checked;
            try { localStorage.setItem('atasoft_trail_selected_only', String(ctx.trailSelectedOnly)); } catch (_) {}
            // Switching the aid on or off starts from a clean scope; in
            // selected-only mode the selected aircraft's track is seeded again
            // by the next data cycle.
            clearAllTrails();
            updateAircraftLayer(ctx.aircraftData);
        });
    }
    // ATASOFT: scope alerts (ATIS change chime, CTR airspace in/out chime and
    // marks). Both are only audible while the online ATC list reports a
    // position for "My ATC24 Name", so leaving them on by default is quiet for
    // anyone who is not controlling.
    const scopeToastsToggle = document.getElementById('scope-toasts-toggle');
    if (scopeToastsToggle) {
        scopeToastsToggle.checked = ctx.scopeAlertSettings.toasts;
        scopeToastsToggle.addEventListener('change', () => {
            ctx.scopeAlertSettings.toasts = scopeToastsToggle.checked;
            saveScopeAlertSettings(ctx.scopeAlertSettings);
        });
    }

    const scopeAtisToggle = document.getElementById('scope-atis-chime');
    if (scopeAtisToggle) {
        scopeAtisToggle.checked = ctx.scopeAlertSettings.atisChime;
        scopeAtisToggle.addEventListener('change', () => {
            ctx.scopeAlertSettings.atisChime = scopeAtisToggle.checked;
            saveScopeAlertSettings(ctx.scopeAlertSettings);
        });
    }

    const scopeAirspaceToggle = document.getElementById('scope-airspace-chime');
    if (scopeAirspaceToggle) {
        scopeAirspaceToggle.checked = ctx.scopeAlertSettings.airspaceChime;
        scopeAirspaceToggle.addEventListener('change', () => {
            ctx.scopeAlertSettings.airspaceChime = scopeAirspaceToggle.checked;
            saveScopeAlertSettings(ctx.scopeAlertSettings);
            // Re-arm quietly: switching the feature on must not sound for the
            // traffic that is already inside the airspace.
            ctx.scopeAirspaceWatcher.setActive(false);
            renderScopeMarks(ctx.aircraftData);
        });
    }

    // ATASOFT: Settings -> My Position. "Auto" leaves the online ATC list in
    // charge; anything else scopes the alerts to this controller for the airport
    // that is open, which is what makes a name the list does not carry yet
    // audible instead of silently dead (see resolveScopePositions).
    const scopePositionSelect = document.getElementById('scope-position');
    if (scopePositionSelect) {
        scopePositionSelect.value = ctx.scopeAlertSettings.atcPosition || '';
        scopePositionSelect.addEventListener('change', () => {
            const next = String(scopePositionSelect.value || '').toUpperCase();
            ctx.scopeAlertSettings.atcPosition = SCOPE_MANUAL_POSITIONS.includes(next) ? next : '';
            scopePositionSelect.value = ctx.scopeAlertSettings.atcPosition;
            saveScopeAlertSettings(ctx.scopeAlertSettings);
            // Re-arm quietly: changing position must not sound for the traffic
            // that is already inside the sector.
            ctx.scopeAirspaceWatcher.setActive(false);
            renderScopeMarks(ctx.aircraftData);
            // A new position deserves its explanatory card again, even for a
            // name+field that was already explained once.
            ctx.scopeNoPositionNotices.clear();
        });
    }

    const scopeRadiusInput = document.getElementById('scope-airspace-radius');
    if (scopeRadiusInput) {
        scopeRadiusInput.value = String(ctx.scopeAlertSettings.radiusNM);
        scopeRadiusInput.addEventListener('change', () => {
            const value = parseInt(scopeRadiusInput.value, 10);
            ctx.scopeAlertSettings.radiusNM = Number.isFinite(value)
                ? Math.min(200, Math.max(5, value))
                : SCOPE_ALERT_DEFAULT_RADIUS_NM;
            scopeRadiusInput.value = String(ctx.scopeAlertSettings.radiusNM);
            saveScopeAlertSettings(ctx.scopeAlertSettings);
            ctx.scopeAirspaceWatcher.setActive(false);
        });
    }

    initRunwayAidCalibration();
    renderRunwayAidToggles(ctx.airportSelector.value);

    const routePreviewToggle = document.getElementById('route-preview-toggle');
    if (routePreviewToggle) {
        routePreviewToggle.checked = ctx.routePreviewEnabled;
        routePreviewToggle.addEventListener('change', () => {
            ctx.routePreviewEnabled = routePreviewToggle.checked;
            try { localStorage.setItem('atasoft_route_preview', String(ctx.routePreviewEnabled)); } catch (_) {}
            // Off clears the layer at once instead of leaving the last lines
            // on the scope until the next poll; on re-enables on the next
            // poll like every other layer.
            if (!ctx.routePreviewEnabled) {
                const layer = document.getElementById('route-preview-layer');
                if (layer) layer.innerHTML = '';
            }
        });
    }

    const windToggle = document.getElementById('wind-arrow-toggle');
    if (windToggle) {
        windToggle.checked = ctx.windArrowEnabled;
        windToggle.addEventListener('change', () => {
            ctx.windArrowEnabled = windToggle.checked;
            try { localStorage.setItem('atasoft_wind_arrow_enabled', String(ctx.windArrowEnabled)); } catch (_) {}
            setWinds();
        });
    }

    setupScratchpad();
    initFlightStripsPanel();
    initCentreModule();
    // ATASOFT: shared flight board + published ATIS panel. The board is what
    // makes a level/squawk typed on one radar show up on another; the ATIS
    // panel is read-only upstream data (atis-list.php) with a USE button that
    // loads the published runways/QNH into the generator below.
    if (!ctx.ATASOFT_GUEST) initFlightBoard();
    onFlightBoardChange(() => {
        try { applyFlightBoardToAircraft(ctx.aircraftData); } catch (_) {}
        applyFlightBoardToTables();
        syncFlightOpsCard();
        // The right panel (callsign header, flight-plan card, PUBLISHED badge,
        // rules/route/level/climb) reads the overlay, so redraw it now.
        if (ctx.curentAircraftId && ctx.aircraftData && ctx.aircraftData[ctx.curentAircraftId]) {
            try {
                if (typeof window.__atasoftRefreshSelectedPanel === 'function') window.__atasoftRefreshSelectedPanel();
            } catch (_) {}
        }
        try { window.dispatchEvent(new CustomEvent('atasoft:flightboard-changed')); } catch (_) {}
    });
    // ATASOFT: a level/squawk only reaches the shared board on `change`, i.e.
    // when the cell is left. A controller who types a value and then switches
    // away or closes the tab would never leave the cell, so the last edited
    // cell is committed (and flushed) on the way out - still never per
    // keystroke while they are typing.
    const commitFocusedOpsInput = () => {
        const el = document.activeElement;
        if (!el || !el.name || !ctx.OPS_FIELD_BY_COLUMN[el.name] || !el.closest) return;
        const row = el.closest('tr');
        if (!row || !row.dataset || !row.dataset.flightKey) return;
        commitRowOpsField(row, el.name, el.type === 'checkbox' ? el.checked : el.value);
        flushFlightBoard();
    };
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') commitFocusedOpsInput();
    });
    window.addEventListener('pagehide', commitFocusedOpsInput);
    if (!ctx.ATASOFT_GUEST) {
        initAtisPanel({
            getStations: () => ctx.currentStations,
            onApply: applyPublishedAtisToGenerator,
        });
    }
    applyPersistedSettings();
}

export function applyPersistedSettings() {
    const setAndFire = (el, value) => {
        if (!el) return;
        el.value = String(value);
        el.dispatchEvent(new Event('change'));
    };
    setAndFire(ctx.fontSizeInput, ctx.labelFontSize * 10);
    setAndFire(ctx.fontSizeInputGround, ctx.groundLabelFontSize * 10);
    setAndFire(ctx.fixFontSizeInput, ctx.fixFontSize * 10);
    setAndFire(ctx.fixSizeInput, ctx.fixSize * 10);
    setAndFire(ctx.groundNmInput, ctx.labelGroundShowNm);
    const fixColor = document.getElementById('fix-color-mode');
    if (fixColor) {
        fixColor.value = ctx.fixColorMode;
        fixColor.dispatchEvent(new Event('change'));
    }
    const fixLabels = document.getElementById('fix-labels-toggle');
    if (fixLabels) {
        fixLabels.checked = ctx.fixShowLabels;
        fixLabels.dispatchEvent(new Event('change'));
    }
    const fixTypes = document.getElementById('fix-type-labels-toggle');
    if (fixTypes) {
        fixTypes.checked = ctx.fixShowTypes;
        fixTypes.dispatchEvent(new Event('change'));
    }

    if (ctx.airspaceBoundsCheck) {
        ctx.airspaceBoundsCheck.checked = ctx.settingsAirspaceBounds;
        ctx.airspaceBoundsCheck.dispatchEvent(new Event('change'));
    }
    const minTool = document.getElementById('min-tool');
    if (minTool) {
        minTool.checked = ctx.settingsMinToolbar;
        minTool.dispatchEvent(new Event('click'));
    }
    const fixBtn = document.getElementById('fix-button');
    if (fixBtn) {
        fixBtn.checked = ctx.settingsDrawFixes;
        fixBtn.dispatchEvent(new Event('click'));
    }
    // ATASOFT: bring the helper toggle back to the stored preference (it is a
    // no-op when the setting is off, which is the default).
    if (ctx.sentenceHelperToggle) {
        ctx.sentenceHelperToggle.checked = isSentenceHelperEnabled();
        ctx.sentenceHelperToggle.dispatchEvent(new Event('change'));
    }
}

export function removeApproachSVG(file) {
    const svgId = 'approach-' + file.replace(/[^A-Za-z0-9_-]+/g, '_');
    const elem = document.getElementById(svgId);
    if (!elem) return;
    // the chart may be wrapped in its airport's correction group - drop that too
    const wrap = elem.closest('g.chart-offset');
    (wrap || elem).remove();
}

export function getHdgLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = svg.querySelector('#hdg-tool-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'hdg-tool-layer');
        layer.setAttribute('pointer-events', 'none');
        svg.appendChild(layer);
    }
    return layer;
}

export function getHdgNodes(layer) {
    if (ctx.hdgTool.nodes && ctx.hdgTool.nodes.layer === layer) return ctx.hdgTool.nodes;
    const NS = 'http://www.w3.org/2000/svg';
    layer.textContent = '';
    const make = (tag, attrs) => {
        const node = document.createElementNS(NS, tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        layer.appendChild(node);
        return node;
    };
    const line = make('line', {
        stroke: '#ffd466', 'stroke-width': 1.4, 'stroke-dasharray': '5,3',
        'vector-effect': 'non-scaling-stroke',
    });
    const dot = make('circle', { fill: '#ffd466' });
    const ring = make('circle', {
        fill: 'none', stroke: '#ffd466', 'stroke-width': 1.2,
        'vector-effect': 'non-scaling-stroke',
    });
    const label = make('text', { fill: '#ffd466', 'font-weight': 600 });
    ctx.hdgTool.nodes = { layer, line, dot, ring, label };
    return ctx.hdgTool.nodes;
}

export function drawHdgTool() {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    const layer = getHdgLayer();
    if (!layer) return;
    const ac = ctx.hdgTool.enabled && ctx.curentAircraftId ? ctx.aircraftData[ctx.curentAircraftId] : null;
    const vector = ac ? vectorTo(ac, ctx.hdgTool.target, ctx.NM_TO_UNITS) : null;
    if (!vector) {
        layer.style.display = 'none';
        return;
    }
    layer.style.display = '';
    const nodes = getHdgNodes(layer);
    const worldPerPx = Math.max(1e-6, getWorldUnitsPerPixel());
    nodes.line.setAttribute('x1', vector.ax);
    nodes.line.setAttribute('y1', vector.ay);
    nodes.line.setAttribute('x2', vector.tx);
    nodes.line.setAttribute('y2', vector.ty);
    nodes.dot.setAttribute('cx', vector.tx);
    nodes.dot.setAttribute('cy', vector.ty);
    nodes.dot.setAttribute('r', 3.2 * worldPerPx);
    nodes.ring.setAttribute('cx', vector.ax);
    nodes.ring.setAttribute('cy', vector.ay);
    nodes.ring.setAttribute('r', 7 * worldPerPx);
    const viewBox = svg.viewBox.baseVal;
    const nearRight = viewBox && viewBox.width > 0 && (vector.tx - viewBox.x) > viewBox.width * 0.72;
    const labelSize = 17 * worldPerPx;
    let labelY = vector.ty - 8 * worldPerPx;
    if (viewBox && viewBox.height > 0 && (labelY - viewBox.y) < 15 * worldPerPx) {
        labelY = vector.ty + 18 * worldPerPx;
    }
    nodes.label.setAttribute('x', vector.tx + (nearRight ? -7 : 7) * worldPerPx);
    nodes.label.setAttribute('y', labelY);
    nodes.label.setAttribute('text-anchor', nearRight ? 'end' : 'start');
    nodes.label.setAttribute('font-size', labelSize);
    const rows = normalizeTraffic(Object.entries(ctx.aircraftData || {}).map(([id, info]) => ({ ...(info || {}), id })));
    const plan = whatIfVector({ ...ac, id: ctx.curentAircraftId }, rows, vector.bearing);
    const conflict = plan.conflicts.length > 0;
    nodes.dot.setAttribute('fill', conflict ? '#ff6b6b' : '#f7d36a');
    nodes.label.setAttribute('fill', conflict ? '#ff8f8f' : '#f7d36a');
    nodes.label.textContent = `${hdgReadoutText(vector)} · ${conflict ? `CONFLICT ${plan.conflicts[0].callsign} ${plan.conflicts[0].nm.toFixed(1)}NM` : 'CLEAR'}`;
}

export function setScopeZoom(targetZoom) {
    return typeof v101ScopeZoomHook === 'function' ? v101ScopeZoomHook(targetZoom) : false;
}

export function scheduleHdgFrame() {
    if (ctx.hdgTool.scheduled || !ctx.hdgTool.enabled) return;
    ctx.hdgTool.scheduled = true;
    requestAnimationFrame(() => {
        ctx.hdgTool.scheduled = false;
        if (ctx.hdgTool.enabled) {
            drawHdgTool();
            if (ctx.hdgTool.target) scheduleHdgFrame();
        }
    });
}

export function atasoftDrawPredictedTracks() {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('predicted-tracks-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'predicted-tracks-layer');
        layer.setAttribute('pointer-events', 'none');
        layer.setAttribute('aria-hidden', 'true');
        svg.appendChild(layer);
    }
    layer.textContent = '';
    if (!ctx.atasoftPredictedTrackVisible) return;

    const minutes = ctx.atasoftPredictedTrackMinutes;
    for (const ac of Object.values(ctx.aircraftData || {})) {
        if (!ac || ac.isOnGround || ac.onGround || ac.isTaxiing) continue;
        const p = ac.position;
        const speed = Number(ac.groundSpeed);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (!Number.isFinite(speed) || speed < 30) continue;

        const heading = Number(ac.heading) || 0;
        const radians = heading * Math.PI / 180;
        const distance = speed * (minutes / 60) * ctx.ATASOFT_PREDICTED_NM_TO_UNITS;
        const x = p.x / 100;
        const y = p.y / 100;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(x));
        line.setAttribute('y1', String(y));
        line.setAttribute('x2', String(x + Math.sin(radians) * distance));
        line.setAttribute('y2', String(y - Math.cos(radians) * distance));
        line.setAttribute('class', 'predicted-track');
        layer.appendChild(line);
    }
}

export function atasoftOpsSnapshot() {
    const levels = [];
    try {
        for (const id of Object.keys(ctx.aircraftData || {})) {
            const key = flightKeyFor(id);
            const level = getFlightField(key, 'fl');
            if (level) levels.push({ callsign: id, level });
        }
    } catch (_) {}
    const alerts = [];
    const now = Date.now();
    try {
        for (const [id, mark] of ctx.scopeMarks) {
            if (mark.until > now) alerts.push({ id, kind: mark.kind, text: mark.kind === 'in' ? 'AIRSPACE IN' : 'AIRSPACE OUT' });
        }
    } catch (_) {}
    const airport = (ctx.airportSelector && ctx.airportSelector.value) || '';
    let airportPosition = null;
    try {
        const offset = GroundOffsets[airport];
        if (offset) airportPosition = { icao: airport, x: offset.x / ctx.NM_TO_UNITS, y: offset.y / ctx.NM_TO_UNITS };
    } catch (_) {}
    let atis = null;
    try {
        atis = getPublishedAtisFor(airport) || null;
    } catch (_) {}
    return {
        aircraft: ctx.aircraftData || {},
        selectedId: ctx.curentAircraftId,
        airport,
        airportInfo,
        airportPosition,
        atis,
        queue: [],
        alerts,
        clearedLevels: levels,
        now,
    };
}

export async function atasoftOpsControllers() {
    try {
        const response = await fetch('controllers.php', {
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
        });
        if (!response.ok) return [];
        const data = await response.json();
        if (Array.isArray(data)) return data;
        if (data && Array.isArray(data.controllers)) return data.controllers;
        if (data && data.controllers && typeof data.controllers === 'object') return Object.values(data.controllers);
        if (data && Array.isArray(data.queue)) return data.queue;
        if (data && data.queue && typeof data.queue === 'object') return Object.values(data.queue);
        return [];
    } catch (_) {
        return [];
    }
}
