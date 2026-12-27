import {
    TAXI_ACTIVE_EVENT,
    addTaxiPoint,
    createTaxiRoute,
    taxiPadForLayouts,
    taxiRouteLengthNm,
    taxiRouteViewPoints,
    taxiShareUrl,
    undoTaxiPoint,
    writeActiveTaxi,
} from '../taxi.js?v=444292522';
import { copyText, esc } from './uiShared.js?v=444292522';

function shapePath(points, closed) {
    let d = '';
    for (let i = 0; i < points.length; i += 1) {
        d += (i ? ' L ' : 'M ') + Number(points[i][0]).toFixed(2) + ' ' + Number(points[i][1]).toFixed(2);
    }
    return closed ? `${d} Z` : d;
}

function padMarkup(pad, route) {
    const shapes = [];
    for (const shape of pad.pavements) {
        shapes.push(`<path d="${shapePath(shape.points, shape.closed)}" fill="rgba(255,255,255,0.07)" stroke="rgba(255,255,255,0.2)" stroke-width="0.5" vector-effect="non-scaling-stroke"/>`);
    }
    for (const shape of pad.aprons) {
        shapes.push(`<path d="${shapePath(shape.points, shape.closed)}" fill="rgba(111,214,232,0.10)" stroke="rgba(111,214,232,0.4)" stroke-width="0.5" vector-effect="non-scaling-stroke"/>`);
    }
    for (const shape of pad.taxiways) {
        const d = shapePath(shape.points, shape.closed);
        shapes.push(`<path d="${d}" fill="none" stroke="#060b12" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
        shapes.push(`<path d="${d}" fill="none" stroke="#f7d36a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
    }
    for (const label of pad.labels) {
        const size = label.kind === 'runway' ? 3 : 2.4;
        const anchor = label.centered ? 'middle' : 'start';
        const transform = label.rotate ? ` transform="rotate(${label.rotate} ${label.x} ${label.y})"` : '';
        shapes.push(`<text x="${label.x}" y="${label.y}" font-size="${size}" text-anchor="${anchor}"${transform}>${esc(label.text)}</text>`);
    }
    const routePts = taxiRouteViewPoints(route, pad.view);
    if (routePts.length > 1) {
        const points = routePts.map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
        shapes.push(`<polyline points="${points}" fill="none" stroke="#060b12" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
        shapes.push(`<polyline points="${points}" fill="none" stroke="#6fd6e8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
    }
    routePts.forEach((point, index) => {
        shapes.push(`<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="${index === 0 ? 2.8 : 2.2}" fill="${index === 0 ? '#64d38a' : '#6fd6e8'}" stroke="#060b12" stroke-width="0.8"/>`);
    });
    return `<div class="v101-pad" data-v101-pad data-vx="${pad.view.x}" data-vy="${pad.view.y}" data-vw="${pad.view.width}" data-vh="${pad.view.height}"><svg viewBox="${pad.view.x} ${pad.view.y} ${pad.view.width} ${pad.view.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(pad.icao)} chart taxiway pad">${shapes.join('')}</svg></div>`;
}

export function renderTaxi(api) {
    const state = api.state;
    const list = api.rows();
    const target = api.selectedRow(list);
    const callsign = target ? target.callsign : (api.selectedCallsign() || 'TAXI');
    const field = api.station();
    if (!state.taxiLocked && (state.taxi.callsign !== callsign || state.taxiAirport !== field)) {
        state.taxi = createTaxiRoute(callsign, field);
        state.taxiAirport = field;
        state.shareUrl = '';
    }
    if (api.ensureLayouts) api.ensureLayouts();
    const layouts = api.layouts();
    const airportCode = state.taxi.airport || field;
    const pad = layouts && layouts.data ? taxiPadForLayouts(layouts.data, airportCode) : null;
    let padHtml;
    if (!layouts || layouts.status === 'loading') {
        padHtml = '<div class="v101-pad-empty">LOADING CHART GEOMETRY...</div>';
    } else if (layouts.status === 'error') {
        padHtml = '<div class="v101-pad-empty">CHART GEOMETRY COULD NOT BE LOADED.</div>';
    } else if (!pad) {
        padHtml = `<div class="v101-pad-empty">NO CHART LAYOUT FOR ${esc(airportCode || 'THIS FIELD')}.</div>`;
    } else if (!pad.hasGeometry) {
        padHtml = `<div class="v101-pad-empty">NO TAXIWAY GEOMETRY IN THE CHART DATA FOR ${esc(pad.icao)}. THE CHART HAS NO TAXIWAY, APRON OR PAVEMENT ELEMENTS TO DRAW.</div>`;
    } else {
        padHtml = padMarkup(pad, state.taxi);
    }
    const routeHint = pad && pad.hasGeometry
        ? 'Click the chart taxiway to add route points. The share link carries the callsign, airport and points.'
        : 'The route can only be drawn over real chart taxiway geometry.';
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>TAXI ROUTE DRAWING</b> · aircraft-specific route for ${esc(state.taxi.callsign)} at ${esc(state.taxi.airport || '----')}</div>
<div class="v101-row">POINTS <b>${state.taxi.points.length}</b> · LENGTH <b>${taxiRouteLengthNm(state.taxi).toFixed(2)} NM</b>${pad ? ` · CHART ELEMENTS <b>${pad.taxiways.length} TW / ${pad.aprons.length} AP / ${pad.pavements.length} PV / ${pad.labels.length} LB</b>` : ''}</div>
${padHtml}
<div class="v101-row"><button class="v101-btn" data-v101="taxi-undo" ${state.taxi.points.length ? '' : 'disabled'}>UNDO</button>
<button class="v101-btn" data-v101="taxi-clear" ${state.taxi.points.length ? '' : 'disabled'}>CLEAR</button>
<button class="v101-btn primary" data-v101="taxi-share" ${state.taxi.points.length ? '' : 'disabled'}>COPY SHARE LINK</button></div>
${state.shareUrl ? `<div class="v101-row v101-cyan" style="word-break:break-all">${esc(state.shareUrl)}</div>` : `<div class="v101-row v101-muted">${routeHint}</div>`}
</div>`;
}

export function padPointFromEvent(pad, event) {
    const svg = pad.querySelector('svg');
    if (!svg || typeof svg.createSVGPoint !== 'function' || typeof svg.getScreenCTM !== 'function') return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const view = {
        x: Number(pad.getAttribute('data-vx')) || 0,
        y: Number(pad.getAttribute('data-vy')) || 0,
        width: Number(pad.getAttribute('data-vw')) || 0,
        height: Number(pad.getAttribute('data-vh')) || 0,
    };
    if (!(view.width > 0) || !(view.height > 0)) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(ctm.inverse());
    const x = ((local.x - view.x) / view.width) * 100;
    const y = ((local.y - view.y) / view.height) * 100;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
}

export function padClick(api, pad, event) {
    const point = padPointFromEvent(pad, event);
    if (!point) return false;
    api.state.taxi = addTaxiPoint(api.state.taxi, point.x, point.y);
    api.state.taxiLocked = true;
    api.state.shareUrl = '';
    return true;
}

export function publishActiveTaxi(state) {
    if (state.taxi.points.length) {
        writeActiveTaxi({ callsign: state.taxi.callsign, airport: state.taxi.airport, points: state.taxi.points });
    } else {
        writeActiveTaxi(null);
    }
    window.dispatchEvent(new CustomEvent(TAXI_ACTIVE_EVENT));
}

export function handleTaxi(api, action) {
    const state = api.state;
    if (action === 'taxi-undo') {
        state.taxi = undoTaxiPoint(state.taxi);
        state.shareUrl = '';
    } else if (action === 'taxi-clear') {
        state.taxi = createTaxiRoute(state.taxi.callsign, state.taxi.airport);
        state.shareUrl = '';
    } else if (action === 'taxi-share') {
        state.shareUrl = taxiShareUrl(window.location.origin + window.location.pathname, state.taxi);
        copyText(state.shareUrl);
    } else {
        return false;
    }
    return true;
}
