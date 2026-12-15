// ATASOFT 9.1.0 - C13 taxi clearance from the ground chart.
//
// Reads the single layout source (public/assets/maps/airport-layouts.json):
// taxiway labels kind='taxiway' and the published runway threshold. The route
// is the ordered list of chart labels close to the straight line from the
// aircraft to the threshold; if the chart gives no usable label, the sentence
// says "taxi to runway X" and invents nothing.
//
// Pure module; tools/verify-taxi-clearance.mjs drives it with a synthetic chart
// and with the real IPPH layout.

export const TAXI_CORRIDOR_DEFAULTS = Object.freeze({
    corridorNm: 0.35,
    minAlongNm: 0.02,
});

const NM_TO_UNITS = 3307.14286 / 100;

function worldPoint(record) {
    if (!record) return null;
    if (record.position && Number.isFinite(Number(record.position.x)) && Number.isFinite(Number(record.position.y))) {
        return { x: Number(record.position.x) / 100, y: Number(record.position.y) / 100 };
    }
    if (Number.isFinite(Number(record.x)) && Number.isFinite(Number(record.y))) {
        return { x: Number(record.x), y: Number(record.y) };
    }
    return null;
}

/** Published threshold for airport/runway, accepting "7" and "07" alike. */
export function thresholdFor(airport, runway, thresholds) {
    const code = String(airport || '').toUpperCase();
    const wanted = String(runway || '').toUpperCase().replace(/^RWY\s*/, '').trim();
    if (!code || !wanted || !thresholds) return null;
    const direct = thresholds[`${code}-${wanted}`];
    if (direct) return direct;
    const wantedNum = Number(wanted.replace(/[^0-9]/g, ''));
    const wantedSuffix = wanted.replace(/[0-9]/g, '');
    for (const [key, value] of Object.entries(thresholds)) {
        if (!key.startsWith(`${code}-`)) continue;
        const name = key.slice(code.length + 1);
        const num = Number(name.replace(/[^0-9]/g, ''));
        const suffix = name.replace(/[0-9]/g, '');
        if (num === wantedNum && suffix === wantedSuffix) return value;
    }
    return null;
}

/**
 * Ordered, de-duplicated taxiway labels close to the from->to segment.
 * @returns {string[]}
 */
export function taxiRouteLabels(layout, from, to, options = {}) {
    const settings = { ...TAXI_CORRIDOR_DEFAULTS, ...options };
    const labels = (layout && layout.elements && Array.isArray(layout.elements.labels))
        ? layout.elements.labels
        : [];
    const a = worldPoint(from);
    const b = worldPoint(to);
    if (!a || !b) return [];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return [];
    const picked = [];
    for (const label of labels) {
        if (!label || String(label.kind || '').toLowerCase() !== 'taxiway') continue;
        const text = String(label.text || '').trim().toUpperCase();
        if (!text) continue;
        const lx = Number(label.x);
        const ly = Number(label.y);
        if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
        const alongUnits = ((lx - a.x) * dx + (ly - a.y) * dy) / length;
        const alongNm = alongUnits / NM_TO_UNITS;
        if (alongNm < settings.minAlongNm || alongNm > length / NM_TO_UNITS) continue;
        const perpUnits = Math.abs((lx - a.x) * dy - (ly - a.y) * dx) / length;
        const perpNm = perpUnits / NM_TO_UNITS;
        if (perpNm > settings.corridorNm) continue;
        picked.push({ text, alongNm, perpNm });
    }
    // Closest to the intended centre line first; then path order. A label can
    // appear several times along one taxiway, so collapse consecutive repeats.
    picked.sort((x, y) => x.alongNm - y.alongNm || x.perpNm - y.perpNm);
    const route = [];
    for (const item of picked) {
        if (route[route.length - 1] !== item.text) route.push(item.text);
    }
    return route;
}

/**
 * @param {object} input { callsign, position, runway, airport, layouts, thresholds, options? }
 * @returns {{ callsign, runway, route, text, source }}
 */
export function buildTaxiClearance(input = {}) {
    const callsign = String(input.callsign || '').trim();
    const runway = String(input.runway || '').toUpperCase().replace(/^RWY\s*/, '').trim();
    const airport = String(input.airport || '').toUpperCase().trim();
    const layouts = input.layouts && input.layouts.airports ? input.layouts.airports : input.layouts;
    const layout = layouts ? layouts[airport] : null;
    const threshold = thresholdFor(airport, runway, input.thresholds);
    const from = worldPoint(input.position);
    const route = layout && threshold && from
        ? taxiRouteLabels(layout, from, threshold, input.options || {})
        : [];
    const via = route.length ? ` via ${route.join(', ')}` : '';
    const text = `${callsign ? `${callsign}, ` : ''}taxi to runway ${runway || '----'}${via}.`;
    return { callsign, runway, route, text, source: route.length ? 'ground-chart' : 'none' };
}

export { worldPoint as taxiWorldPoint };
