// Hover feature module: map hover preview, label placement and label deconfliction extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import { DECLUTTER_KEY, declutterState } from './v101/declutter.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=444292522';
import { resolvePlacements, DECONFLICT_MARGIN_PX } from './labelDeconflict.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { initTopbar, stationPosture, atisState, formatFrequency } from './topbar.js?v=444292522';
import { initAircraftHoverPreview } from './mapHover.js?v=444292522';
import { getWorldUnitsPerPixel } from './radarCore.js?v=444292522';
import { atcText } from './drawer.js?v=444292522';
import { groundScopeTooWide, updateGroundAircraftLayer, updateGroundConnector, updateGroundLabel } from './split.js?v=444292522';
import { updateConnector } from './telemetry.js?v=444292522';
import { getAirlineIcao, getAirlineLogoUrl } from './panel.js?v=444292522';

export function isPointOverAirport(x, y) {
    for (let i = 0; i < ctx.airportBounds.length; i++) {
        const b = ctx.airportBounds[i];
        if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) {
            const dx = x - b.cx;
            const dy = y - b.cy;
            if (dx * dx + dy * dy <= b.rSq) {
                return true;
            }
        }
    }
    return false;
}

export function radarPxPerUnit() {
    const svg = document.getElementById('map-svg');
    const ctm = svg && svg.getScreenCTM();
    const a = ctm && ctm.a;
    return a > 0 && Number.isFinite(a) ? a : NaN;
}

export function groundPxPerUnit() {
    const svg = document.querySelector('#ground-map-svg');
    const ctm = svg && svg.getScreenCTM();
    const a = ctm && ctm.a;
    return a > 0 && Number.isFinite(a) ? a : NaN;
}

export function clampLabelPx(px) {
    if (!Number.isFinite(px)) return ctx.LABEL_PX_DEFAULT;
    return Math.min(ctx.LABEL_PX_MAX, Math.max(ctx.LABEL_PX_MIN, px));
}

export function sanitizeStoredLabelPx(px) {
    if (!Number.isFinite(px)) return ctx.LABEL_PX_DEFAULT;
    if (px < ctx.LABEL_PX_MIN || px > ctx.LABEL_PX_MAX) return ctx.LABEL_PX_DEFAULT;
    return px;
}

export function sanitizeGroundShowNm(nm) {
    if (!Number.isFinite(nm)) return ctx.LABEL_GROUND_SHOW_NM_DEFAULT;
    if (nm < 0 || nm > ctx.LABEL_GROUND_SHOW_NM_MAX) return ctx.LABEL_GROUND_SHOW_NM_DEFAULT;
    return nm;
}

export function chooseLabelAnchor(label, screenX, blockWidthPx, offsetPx, preferred) {
    const svg = label && label.ownerSVGElement;
    const width = (svg && svg.clientWidth) || 0;
    if (!width) return preferred === 'end' ? 'end' : 'start';
    const fitsStart = screenX + offsetPx + blockWidthPx <= width - 4;
    const fitsEnd = screenX - offsetPx - blockWidthPx >= 4;
    if (preferred === 'end') return fitsEnd ? 'end' : 'start';
    if (preferred === 'start') return fitsStart ? 'start' : 'end';
    return screenX + offsetPx + blockWidthPx > width - 4 ? 'end' : 'start';
}

export function fixLabelStrokeWidth(unit = getWorldUnitsPerPixel()) {
    // ATASOFT: a halo is a screen-space width, so it is sized in pixels and
    // converted with the live units-per-pixel. The old 0.6-map-unit floor only
    // made sense at the wide fitted view; at the 0.1-NM zoom limit it became
    // ~180 px of grey around every fix name, so there is no map-unit floor.
    return (ctx.fixFontSize * unit * 0.26).toFixed(4);
}

export function initMapHoverPreview() {
    // v10.0.0: tooltip model + wiring live in src/mapHover.js.
    initAircraftHoverPreview({
        document, window,
        getSvg: () => document.getElementById('map-svg'),
        getAircraft: (id) => ctx.aircraftData[id],
        getTypeLabel: (type) => ctx.acftTypeMap.get(type) || type,
        getStation: () => String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase(),
        getFrequencies: (station) => (airportInfo[station] && airportInfo[station].frequency) || {},
        formatFrequency, escapeHtml: atcText,
    });
}

export function labelGroundMove(e, label, svg, group, start) {
    if (!ctx.isDraggingGroundLabel.bool || ctx.isDraggingGroundLabel.label != label) {
        return;
    }
    let adjustX = 1;
    let adjustY = 1;

    if (window.innerWidth < svg.getAttribute('width')) {
        adjustX = svg.getAttribute('width') / window.innerWidth;
    }

    if (window.innerHeight < svg.getAttribute('height')) {
        adjustY = svg.getAttribute('height') / window.innerHeight;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    start.x = e.clientX;
    start.y = e.clientY;

    const x = parseFloat(label.getAttribute('x')) + dx * ctx.groundCurrentZoom * adjustX;
    const y = parseFloat(label.getAttribute('y')) + dy * ctx.groundCurrentZoom * adjustY;
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    //connector
    updateGroundConnector(group);
}

export function refreshAllLabels() {
    for (const [id, group] of Object.entries(ctx.aircraftElements)) {
        const ac = ctx.aircraftData[id];
        if (ac) updateLabel(group, ac, id);
    }
    document.querySelectorAll('#ground-container').forEach(cont => {
        if (typeof ctx.aircraftData === 'object') updateGroundAircraftLayer(ctx.aircraftData, cont);
    });
}

export function labelMove(e, label, svg, group, start) {
    if (!ctx.isDraggingLabel.bool || ctx.isDraggingLabel.label != label) {
        return;
    }
    let adjustX = 1;
    let adjustY = 1;

    if (window.innerWidth < svg.getAttribute('width')) {
        adjustX = svg.getAttribute('width') / window.innerWidth;
    }

    if (window.innerHeight < svg.getAttribute('height')) {
        adjustY = svg.getAttribute('height') / window.innerHeight;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    start.x = e.clientX;
    start.y = e.clientY;    const x = parseFloat(label.getAttribute('x')) + dx * ctx.currentZoom * adjustX;
    const y = parseFloat(label.getAttribute('y')) + dy * ctx.currentZoom * adjustY;
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    // ATASOFT: the user placed this label by hand - the zoom response in
    // updateLabel must not snap it back to the aircraft.
    label.dataset.userOffset = '1';

    //connector
    updateConnector(group);
}

let v101DeclutterCache = { key: '', state: null };

function currentDeclutter() {
    let enabled = true;
    try {
        enabled = window.localStorage.getItem(DECLUTTER_KEY) !== '0';
    } catch (_) {
        enabled = true;
    }
    if (!enabled) return { level: 'full', showType: true, showSpeed: true, showAltitude: true, hideTags: false };
    const zoom = Number(ctx.currentZoom) || 1;
    const rangeNm = Math.max(1, 20 / zoom);
    const trafficCount = Object.keys(ctx.aircraftData || {}).length;
    const key = `${rangeNm.toFixed(1)}|${trafficCount}`;
    if (!v101DeclutterCache.state || v101DeclutterCache.key !== key) {
        v101DeclutterCache = { key, state: declutterState({ rangeNm, trafficCount }) };
    }
    return v101DeclutterCache.state;
}

export function updateLabel(group, info, id) {
    if (!group || !info) return;
    const text = group.querySelector("text");
    const label = group.querySelector(".aircraft-label");
    const connector = group.querySelector(".label-connector");
    if (!text || !label || !connector) return;

    // ATASOFT: the block's size and placement are derived FIRST, before the
    // decision to hide it. A hidden label kept whatever size it had when it was
    // last drawn, so an on-ground aircraft's tag came back huge and displaced as
    // soon as the scope was zoomed in far enough to reveal it - the "the tag
    // falls apart when I zoom in" report. Deriving it every time means a label
    // can never reappear wrong.
    // The size is a fixed number of screen pixels (see labelFontSize): the world
    // unit figure the SVG needs is that number divided by the current screen
    // pixels per map unit, so it is the same size on every screen and at every
    // zoom.
    // The offset has to be derived the same way, and NOT from `currentZoom`: a
    // world-unit offset is a different number of pixels at every zoom step, which
    // walked the block away from its own aircraft as the scope was zoomed in (the
    // "the tag scatters when I zoom in" report - the text stayed 12 px but the
    // gap grew until the block was nowhere near the target). Both the gap and the
    // vertical drop are now fixed screen offsets, with the custom class offset
    // kept as the floor so a wide heavy can never be given a tag that sits on its
    // wing tip.
    const pxPerUnit = radarPxPerUnit();
    // Nothing measurable to divide by (collapsed panel / scope not laid out):
    // leave the label exactly as it is rather than size it from a guess.
    if (!(pxPerUnit > 0)) return;
    const fontWorld = ctx.labelFontSize / pxPerUnit;
    label.setAttribute('font-size', fontWorld);
    label.dataset.pxPerUnit = String(pxPerUnit);
    // The gap to the symbol: the class's own half wingspan in screen pixels (the
    // dataset value is in map units at the calibrated scale, and this is that in
    // pixels) plus a fixed clearance, never less than the flat floor. So a wide
    // heavy's block clears its wing tip and a light single's does not float.
    const offsetPx = Math.max(
        ctx.LABEL_OFFSET_PX,
        (parseFloat(group.dataset.radarLabelOffset) || ctx.RADAR_LABEL_OFFSET) * ctx.currentZoom * pxPerUnit
            + ctx.LABEL_CLEARANCE_PX);
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', offsetPx / pxPerUnit);
        // ATASOFT: plus whatever step deconflictAircraftLabels() had to give
        // this block so it would not print through its neighbour of the moment.
        // Kept here, in the block's own placement, so the offset moves the
        // text, its halo, the airline badge below and the leader line as one.
        label.setAttribute('y', (ctx.LABEL_DROP_PX + labelPushYPx(label)) / pxPerUnit);
    }

    const dc = currentDeclutter();
    const selectedNow = Boolean(ctx.curentAircraftId) && id === ctx.curentAircraftId;
    const emergencyNow = Boolean(info.emergency === 1 || info.emergency === true || info.isEmergency === true);
    const dcHide = dc.hideTags && !selectedNow && !emergencyNow && label.getAttribute('pinned') == 'false';
    if ((group.getAttribute('isOnGround') == 'true' && groundScopeTooWide(pxPerUnit) && label.getAttribute('pinned') == 'false') || dcHide) {
        text.innerHTML = '';
        label.setAttribute('display', 'none');
        connector.setAttribute('display', 'none');
        // ATASOFT: the airline badge is a separate element and is NOT covered by
        // hiding the text - it used to stay on the scope on its own, a white
        // airline box floating beside an aircraft with no data block (and, since
        // it is pointer-events:none, clicking that box did nothing).
        const hiddenBadge = group.querySelector('.aircraft-logo-badge');
        if (hiddenBadge) hiddenBadge.setAttribute('display', 'none');
        return;
    } else {
        label.setAttribute('display', 'block');
        connector.setAttribute('display', 'block');
    }
    let color = '#ffffff';

    if (info.flightPlan) {
        if (ctx.currentStations.has(info.flightPlan.departing)) {
            color = '#48b8fb';
        }
        if (ctx.currentStations.has(info.flightPlan.arriving)) {
            color = '#fce241';
        }
        if (info.flightPlan.flightrules == 'VFR' && (ctx.currentStations.has(info.flightPlan.departing) || ctx.currentStations.has(info.flightPlan.arriving))) {
            color = '#48fb99';
        }
    }
    // The paint comes from --label-tone so the stylesheet can keep the line
    // weights and secondary-line opacity while the departure (blue), arrival
    // (yellow) and VFR (green) colours stay per aircraft, exactly like the
    // Windows labelTone(). The fill attribute stays as a fallback for any
    // renderer without CSS custom properties.
    text.setAttribute("fill", color);
    text.style.setProperty('--label-tone', color);

    const callsignParts = id.split("-");
    const carrier = callsignParts[0];
    const number = callsignParts[1];

    // ATASOFT: vertical movement indicator & rate — ↥ climb (green) / ↧ descent (red)
    // tracked client-side using previousAltitude Map; only shown airborne.
    const prevRaw = ctx.previousAltitude.get(id);
    const now = Date.now();
    const currAlt = info.altitude;
    const prevEntry = typeof prevRaw === 'object' && prevRaw !== null
        ? prevRaw
        : (typeof prevRaw === 'number' ? { alt: prevRaw, ts: now - 1000, fpm: 0 } : null);

    let vArrow = '';
    let vColor = '';
    let fpm = 0;

    if (!info.isOnGround && !info.isTaxiing && prevEntry && prevEntry.alt !== null && currAlt !== null) {
        const dt = (now - prevEntry.ts) / 1000;
        if (dt >= 0.4 && dt <= 10) {
            const delta = currAlt - prevEntry.alt;
            fpm = Math.round((delta / dt) * 60);
            if (fpm >= 60) {
                vArrow = ` ↥${Math.abs(fpm)}`;
                vColor = '#4fe6b3'; // green for climb
            } else if (fpm <= -60) {
                vArrow = ` ↧${Math.abs(fpm)}`;
                vColor = '#ff5f6d'; // red for descent
            }
        } else if (prevEntry.fpm) {
            fpm = prevEntry.fpm;
            if (fpm >= 60) {
                vArrow = ` ↥${Math.abs(fpm)}`;
                vColor = '#4fe6b3';
            } else if (fpm <= -60) {
                vArrow = ` ↧${Math.abs(fpm)}`;
                vColor = '#ff5f6d';
            }
        }
    }
    ctx.previousAltitude.set(id, { alt: currAlt, ts: now, fpm: fpm });
    info.fpm = fpm;

    // Build callsign display: by default the pilot's own filed (FPL)
    // callsign when there is one (e.g. "Delta-39W") - the whole point being
    // that a custom callsign is readable straight off the radar, not only
    // after clicking the aircraft. Falls back to the real ICAO code + flight
    // number (e.g. "DLH7628") whenever there's no FPL, or when the setting
    // is switched off.
    const star = label.getAttribute('pinned') == 'true' ? ' ★' : '';
    const icaoCode = getAirlineIcao(id, info) || ctx.callsignMap.get(carrier) || carrier;
    const icaoStyleCallsign = icaoCode + number;
    const fplCallsign = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    // Escaped once here (a filed callsign is pilot-supplied) so every later
    // HTML use of labelCallsign is safe.
    const labelCallsign = atcText((ctx.showFplCallsignOnRadar && fplCallsign ? fplCallsign : icaoStyleCallsign) + star);

    const vSpanHtml = vArrow ? `<tspan fill="${vColor}">${vArrow}</tspan>` : '';
    const scratchNote = ctx.scratchpadNotes.get(id);
    const centreExtra = getCentreLabelExtra(id); // { text, color } or null - Centre Mode REQ HDG line

    // ATASOFT: generic stack of "extra" label lines below the standard 3
    // (callsign / alt+speed / heading+type) - currently the scratchpad note
    // and, in Centre Mode, the required-heading line. Each is optional and
    // independently toggleable; any number can stack.
    const extraLines = [];
    if (scratchNote) extraLines.push({ text: scratchNote, color: 'var(--warning)' });
    if (centreExtra) extraLines.push(centreExtra);

    // ATASOFT v10.0.0: the discrete squawk is part of every data block.
    const squawkText = info.squawk ? String(info.squawk).replace(/\D/g, '').slice(0, 4) : '';
    const squawkTag = squawkText ? `<tspan fill="#a9b9d6" class="label-squawk"> SQ ${atcText(squawkText)}</tspan>` : '';
    const baseLines = [
        { id: 'tspan1', html: labelCallsign },
        { id: 'tspan2', html: `${atcText(info.altitude)}ft${vSpanHtml}${dc.showSpeed ? `ㅤ${atcText(info.speed)}kt` : ''}` },
        { id: 'tspan3', html: `${atcText(info.heading)}°${dc.showType ? `ㅤ${atcText(ctx.acftTypeMap.get(info.aircraftType))}` : ''}${squawkTag}` }
    ];
    extraLines.forEach((l, i) => baseLines.push({ id: `tspanExtra${i}`, html: atcText(l.text), color: l.color }));

    // Pass 1: lay every line out on ONE line (dx=0, dy=0) and measure it. Two
    // numbers matter: a line's ink width (the block is as wide as its widest
    // line) and, more importantly, where each line STARTS. The x-difference
    // between two consecutive tspans of that single-line layout is exactly the
    // pen advance the renderer will use for the first of them, which is what
    // Pass 2 needs to bring the next line back to the start of the block. A
    // line's ink width is not that advance - it is a few px wider - and using
    // the width is what left every line of every block ~9 px further left than
    // the line above it (the "the tag falls apart" look).
    text.innerHTML = baseLines.map(l => `<tspan id="pre-${l.id}" dx="0" dy="0em">${l.html}</tspan>`).join('');
    const metrics = baseLines.map(l => {
        const b = text.querySelector(`#pre-${l.id}`).getBBox();
        return { width: b.width, x: b.x };
    });
    const widths = metrics.map(m => m.width);

    // Pass 2: stack the lines. A tspan's dx is relative to where the pen already
    // is - the end of the line above - so each line needs exactly the advance of
    // the line before it, taken from the single-line layout of Pass 1. That puts
    // every line on the block's start x using the renderer's own arithmetic: no
    // unit conversion, and nothing for rounding to accumulate.
    text.innerHTML = baseLines.map((l, i) => {
        const dx = i === 0 ? 0 : -(metrics[i].x - metrics[i - 1].x);
        const dy = i === 0 ? '0em' : '1.2em';
        const fill = l.color ? ` fill="${l.color}"` : '';
        return `<tspan id="${l.id}" dx="${dx}" dy="${dy}"${fill}>${l.html}</tspan>`;
    }).join('');

    // ATASOFT: which side of the symbol this block sits on (see
    // chooseLabelAnchor). Applied by moving x to the other side: with
    // text-anchor 'end' the block then runs leftwards from that point, so the
    // 10 px gap is preserved on either side.
    const blockWidthPx = (widths.length ? Math.max(...widths) : 0) * pxPerUnit;
    const screenX = (label.getScreenCTM() || { e: 0 }).e;
    const anchor = chooseLabelAnchor(label, screenX, blockWidthPx, offsetPx, label.dataset.sideLock || '');
    text.setAttribute('text-anchor', anchor);
    label.dataset.anchor = anchor;
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', (anchor === 'end' ? -offsetPx : offsetPx) / pxPerUnit);
    }


    // ATASOFT: airline-logo badge - MOUNTED ON THE BLOCK, i.e. its bottom-left
    // corner is derived from the block's own corner (the label's x/y) and nothing
    // else. It used to be placed from the callsign tspan's measured ink box, which
    // is a second, independent measurement of the same thing: whenever it did not
    // agree with where the lines were actually drawn (a text metric read at
    // another scale, a bbox measured while the label was hidden) the badge slid
    // off the block, and at a deep zoom the badge - sized like the text in screen
    // pixels - was left hanging at the old scale. Deriving it from the same x/y the
    // lines are placed with makes that impossible: the badge moves with the block
    // on every zoom step because it IS the block's corner.
    const logoBadge = group.querySelector('.aircraft-logo-badge');
    if (logoBadge) {
        try {
            const logoUrl = getAirlineLogoUrl(id, info);
            if (logoUrl) {
                // A fixed screen size, like the text it sits above.
                const logoW = ctx.LABEL_BADGE_W_PX / pxPerUnit;
                const logoH = ctx.LABEL_BADGE_H_PX / pxPerUnit;
                const labelX = parseFloat(label.getAttribute('x'));
                const labelY = parseFloat(label.getAttribute('y'));
                const anchorX = Number.isFinite(labelX) ? labelX : offsetPx / pxPerUnit;
                const blockBaseline = Number.isFinite(labelY) ? labelY : ctx.LABEL_DROP_PX / pxPerUnit;
                // The badge is mounted on the block's own corner, the one the
                // block is anchored on - i.e. the corner nearest its aircraft.
                // That corner is the label's own x and nothing else. It used to
                // be that x shifted by the block's measured width whenever the
                // block ran to the left of the symbol, which made the badge's
                // place depend on a text measurement being exactly right at every
                // zoom - and it is not (see the note on text-rendering in
                // style.css). At depth that measurement came back many times the
                // real block width, and the badge was pushed exactly that far off
                // its own callsign: the "the logo slides off when I zoom in"
                // report. Anchored this way the badge cannot be anywhere but on
                // the block, at any zoom.
                const lx = anchor === 'end' ? anchorX - logoW : anchorX;
                // The callsign's cap height above its own baseline, so the badge
                // clears the text rather than touching it: ~0.78em for the
                // monospaced stack the blocks use, plus the halo.
                const ly = blockBaseline - (ctx.LABEL_CALLSIGN_ASCENT_EM * fontWorld)
                    - (ctx.LABEL_BADGE_GAP_PX / pxPerUnit) - logoH;

                // A logo that 403s is held back for a minute rather than
                // re-requested on every data cycle and every zoom step (see
                // failedLogoUrls); after that it is tried again, so a transient
                // failure does not cost the badge for the whole session.
                const failedAt = ctx.failedLogoUrls.get(logoUrl);
                if (failedAt && Date.now() - failedAt < ctx.LOGO_RETRY_MS) {
                    logoBadge.setAttribute('display', 'none');
                } else {
                    if (logoBadge.getAttribute('href') !== logoUrl) {
                        logoBadge.setAttribute('href', logoUrl);
                        logoBadge.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', logoUrl);
                    }
                    logoBadge.setAttribute('width', logoW);
                    logoBadge.setAttribute('height', logoH);
                    logoBadge.setAttribute('x', lx);
                    logoBadge.setAttribute('y', ly);
                    logoBadge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
                    logoBadge.setAttribute('display', 'block');
                    logoBadge.onerror = () => {
                        ctx.failedLogoUrls.set(logoUrl, Date.now());
                        logoBadge.setAttribute('display', 'none');
                    };
                }
            } else {
                logoBadge.setAttribute('display', 'none');
            }
        } catch (_) {
            logoBadge.setAttribute('display', 'none');
        }
    }

    // ATASOFT: the block may have just changed side (or size), so the leader line
    // has to follow in the same pass. Callers that pair this with
    // updateConnector() themselves simply do it twice, which is idempotent.
    updateConnector(group);
}

export function labelPushYPx(label) {
    const value = parseFloat(label && label.dataset ? label.dataset.pushY : 0);
    return Number.isFinite(value) ? value : 0;
}

export function scheduleLabelDeconflicts() {
    if (ctx.labelDeconflictPending) return;
    ctx.labelDeconflictPending = true;
    const run = () => {
        ctx.labelDeconflictPending = false;
        try {
            deconflictAircraftLabels();
        } catch (err) {
            // A block that cannot be measured (a hidden scope, a half-built
            // group) must never take the render down with it.
            console.warn('[ATASOFT] label deconfliction skipped:', err);
        }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
}

export function deconflictEntries() {
    const entries = [];
    for (const [id, group] of Object.entries(ctx.aircraftElements)) {
        const info = ctx.aircraftData[id];
        if (!group || !group.isConnected || !info) continue;
        if (group.style.display === 'none') continue;
        const label = group.querySelector('.aircraft-label');
        const text = group.querySelector('text');
        if (!label || !text) continue;
        if (label.getAttribute('display') === 'none' || !text.textContent.trim()) continue;
        entries.push({ id, group, label });
    }
    return entries;
}

export function labelDeconflictPriority(entry) {
    if (entry.id === ctx.curentAircraftId) return 0;
    return 2;
}

export function deconflictAircraftLabels() {
    // Nothing measurable (collapsed panel, scope not laid out): leave the blocks
    // exactly as they are rather than decide from a guess.
    if (!(radarPxPerUnit() > 0)) return;

    const scope = document.getElementById('map-svg');
    const bounds = scope ? scope.getBoundingClientRect() : null;

    const entries = [];
    const items = [];
    for (const entry of deconflictEntries()) {
        const rect = entry.label.getBoundingClientRect();
        if (!rect.width && !rect.height) continue; // not drawn yet: no box to place
        // The symbol's screen x, so a block can be mirrored to the other side of
        // its own aircraft instead of being walked down the scope. The group sits
        // at the aircraft's position, so its CTM's e is that x.
        const matrix = entry.group.getScreenCTM ? entry.group.getScreenCTM() : null;
        entries.push(entry);
        items.push({
            id: entry.id,
            rect,
            offset: labelPushYPx(entry.label),
            side: entry.label.dataset.anchor === 'end' ? 'end' : 'start',
            symbolX: matrix ? matrix.e : undefined,
            priority: labelDeconflictPriority(entry),
            // His own drag is an input to this pass, never an output.
            locked: entry.label.dataset.userOffset === '1',
        });
    }

    const wanted = resolvePlacements(items, { bounds, margin: DECONFLICT_MARGIN_PX });
    if (!wanted.size) return;

    const moved = [];
    for (const entry of entries) {
        const placement = wanted.get(entry.id);
        if (!placement || !Number.isFinite(placement.offset)) continue;
        const side = placement.side === 'end' ? 'end' : 'start';
        const sideChanged = side !== (entry.label.dataset.anchor === 'end' ? 'end' : 'start');
        if (!sideChanged && placement.offset === labelPushYPx(entry.label)) continue;
        entry.label.dataset.pushY = String(placement.offset);
        // The side is asked for on the label; updateLabel() honours it unless the
        // block no longer fits there (see chooseLabelAnchor).
        entry.label.dataset.sideLock = side;
        moved.push(entry);
    }

    // Only the blocks that actually changed are re-laid out (the pass runs up to
    // once a frame, and re-deriving all of them would rewrite every block on
    // every wheel notch). updateLabel() writes the new y - which moves the halo
    // and the airline badge with it - and the connector follows a stepped block.
    for (const entry of moved) {
        updateLabel(entry.group, ctx.aircraftData[entry.id], entry.id);
        updateConnector(entry.group);
    }
}

export function reflowAircraftLabels() {
    const px = radarPxPerUnit();
    if (px > 0) ctx.lastLabelScale = px;
    for (const [acId, group] of Object.entries(ctx.aircraftElements)) {
        if (group && group.parentNode && ctx.aircraftData[acId]) {
            updateLabel(group, ctx.aircraftData[acId], acId);
            updateConnector(group);
        }
    }
    for (const [acId, group] of Object.entries(ctx.groundAircraftElements)) {
        if (group && group.parentNode && ctx.aircraftData[acId]) {
            updateGroundLabel(group, ctx.aircraftData[acId], acId);
            updateGroundConnector(group);
        }
    }
    // ATASOFT: a new scale means new block sizes, so the overlaps have changed.
    scheduleLabelDeconflicts();
}

export function ensureLabelScale() {
    const px = radarPxPerUnit();
    if (!(px > 0)) return;                       // collapsed panel: nothing to derive from
    if (ctx.lastLabelScale && Math.abs(ctx.lastLabelScale - px) / px <= 0.02) return;
    reflowAircraftLabels();
}
