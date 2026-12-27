import { clamp } from './shared.js?v=444292522';

export const TAXI_ACTIVE_KEY = 'atasoft_v101_taxi_active';
export const TAXI_ACTIVE_EVENT = 'atasoft:v101-taxi';

export function createTaxiRoute(callsign, airport) {
    return { callsign: String(callsign || '').toUpperCase(), airport: String(airport || '').toUpperCase(), points: [] };
}

export function addTaxiPoint(route, x, y) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const nx = clamp(Math.round(Number(x) || 0), 0, 100);
    const ny = clamp(Math.round(Number(y) || 0), 0, 100);
    const points = Array.isArray(base.points) ? base.points.slice() : [];
    const last = points[points.length - 1];
    if (!last || last.x !== nx || last.y !== ny) points.push({ x: nx, y: ny });
    return { callsign: String(base.callsign || '').toUpperCase(), airport: String(base.airport || '').toUpperCase(), points };
}

export function undoTaxiPoint(route) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const points = Array.isArray(base.points) ? base.points.slice(0, -1) : [];
    return { callsign: String(base.callsign || '').toUpperCase(), airport: String(base.airport || '').toUpperCase(), points };
}

export function taxiRouteLengthNm(route) {
    const points = route && Array.isArray(route.points) ? route.points : [];
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
        total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return Math.round(total * 0.05 * 100) / 100;
}

export function encodeTaxiRoute(route) {
    const base = route && typeof route === 'object' ? route : createTaxiRoute('', '');
    const callsign = String(base.callsign || '').replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 12);
    const airport = String(base.airport || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
    const points = (Array.isArray(base.points) ? base.points : [])
        .map((point) => `${clamp(Math.round(Number(point.x) || 0), 0, 100)},${clamp(Math.round(Number(point.y) || 0), 0, 100)}`)
        .join(';');
    return `${callsign}@${airport}@${points}`;
}

export function decodeTaxiRoute(text) {
    let value = String(text || '');
    if (value.includes('%')) {
        try { value = decodeURIComponent(value); } catch (_) { return null; }
    }
    const parts = value.split('@');
    if (parts.length !== 3) return null;
    const callsign = parts[0].replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 12);
    const airport = parts[1].replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6);
    if (!callsign) return null;
    const points = [];
    for (const chunk of parts[2].split(';')) {
        if (!chunk) continue;
        const pair = chunk.split(',');
        if (pair.length !== 2) continue;
        const x = Number(pair[0]);
        const y = Number(pair[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push({ x: clamp(Math.round(x), 0, 100), y: clamp(Math.round(y), 0, 100) });
    }
    return { callsign, airport, points };
}

export function taxiShareUrl(baseUrl, route) {
    const base = String(baseUrl || '').split('#')[0];
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}taxi=${encodeURIComponent(encodeTaxiRoute(route))}`;
}

function cleanRoute(route) {
    if (!route || typeof route !== 'object') return null;
    return decodeTaxiRoute(encodeTaxiRoute(route));
}

export function readActiveTaxi() {
    let raw = '';
    try {
        raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TAXI_ACTIVE_KEY) || '' : '';
    } catch (_) {
        return null;
    }
    if (!raw) return null;
    try {
        return cleanRoute(JSON.parse(raw));
    } catch (_) {
        return null;
    }
}

export function writeActiveTaxi(route) {
    try {
        if (typeof localStorage === 'undefined') return;
        const clean = cleanRoute(route);
        if (!clean || !clean.points.length) localStorage.removeItem(TAXI_ACTIVE_KEY);
        else localStorage.setItem(TAXI_ACTIVE_KEY, JSON.stringify(clean));
    } catch (_) {
        return;
    }
}

export function taxiPadPoint(point, view) {
    const vx = Number(view && view.x) || 0;
    const vy = Number(view && view.y) || 0;
    const vw = Number(view && view.width) || 0;
    const vh = Number(view && view.height) || 0;
    const px = clamp(Number(point && point.x) || 0, 0, 100);
    const py = clamp(Number(point && point.y) || 0, 0, 100);
    return { x: vx + (px / 100) * vw, y: vy + (py / 100) * vh };
}

function readShapes(list) {
    return (Array.isArray(list) ? list : [])
        .filter((shape) => shape && Array.isArray(shape.points) && shape.points.length >= 2)
        .map((shape) => ({
            closed: shape.closed === true,
            points: shape.points
                .filter((pair) => Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])))
                .map((pair) => [Number(pair[0]), Number(pair[1])]),
        }))
        .filter((shape) => shape.points.length >= 2);
}

export function taxiPadFromLayout(airport, icao = '') {
    if (!airport || typeof airport !== 'object') return null;
    const view = airport.view;
    const width = Number(view && view.width);
    const height = Number(view && view.height);
    if (!(width > 0) || !(height > 0)) return null;
    const elements = airport.elements || {};
    const labels = (Array.isArray(elements.labels) ? elements.labels : [])
        .filter((label) => label && typeof label.text === 'string' && label.text &&
            Number.isFinite(Number(label.x)) && Number.isFinite(Number(label.y)))
        .map((label) => ({
            x: Number(label.x),
            y: Number(label.y),
            rotate: Number(label.rotate) || 0,
            text: label.text,
            kind: String(label.kind || 'apron'),
            centered: label.centered !== false,
        }));
    const pad = {
        icao: String(icao || airport.icao || '').toUpperCase(),
        view: { x: Number(view.x) || 0, y: Number(view.y) || 0, width, height },
        taxiways: readShapes(elements.taxiwayLines),
        aprons: readShapes(elements.aprons),
        pavements: readShapes(elements.pavements),
        labels,
        counts: airport.counts || {},
    };
    pad.hasTaxiways = pad.taxiways.length > 0;
    pad.hasGeometry = pad.taxiways.length + pad.aprons.length + pad.pavements.length > 0;
    return pad;
}

export function taxiPadForLayouts(layouts, icao) {
    const code = String(icao || '').toUpperCase();
    const airport = layouts && layouts.airports ? layouts.airports[code] : null;
    return airport ? taxiPadFromLayout(airport, code) : null;
}

export function taxiRouteViewPoints(route, view) {
    const points = route && Array.isArray(route.points) ? route.points : [];
    return points.map((point) => taxiPadPoint(point, view));
}
