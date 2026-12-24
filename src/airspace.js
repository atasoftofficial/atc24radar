// ATASOFT: the airspace a controller is actually working - the DRAWN one.
//
// WHY THIS EXISTS
// ---------------
// Centre Mode and the CTR airspace alerts used to treat the airspace as a
// circle of X NM around the airport (see the old note in scopeAlerts.js: "this
// project has no sector polygon data"). On a busy scope that circle was simply
// wrong: it covered the sea, other fields' sectors and the whole chart, so
// "aircraft entered the airspace" fired for traffic nowhere near the sector the
// chart draws - and the ring drawn on the map claimed a boundary that is not on
// the chart at all.
//
// The chart DOES draw the boundaries: public/assets/boundaries.svg, the blue
// lines every controller already reads as the sector edges. This module turns
// those lines into a real, bounded airspace polygon:
//
//   1. every drawn boundary line becomes a segment in MAP units;
//   2. from the airport's own map point, a fan of rays is cast (3 degrees
//      apart) and each ray stops where it first meets a drawn line;
//   3. bearings whose ray found no line (the boundary leaves the sheet, or
//      there is a gap in the drawing) are closed by interpolating between the
//      two neighbouring bearings that did find one - a chart boundary that runs
//      off the edge of the sheet is still a boundary, it is not "no airspace";
//   4. the result is a closed polygon. Aircraft are inside when they are inside
//      that polygon, and the scope draws the polygon itself.
//
// The Settings radius is a CAP, not the shape: it stops a ray that runs off the
// chart from counting the whole map as airspace.
//
// If an airport has no drawn boundary at all around it (too few rays found a
// line) the caller falls back to the old circle, so the feature never silently
// disables itself.
//
// WHAT IS PURE
// ------------
// Everything except chartSegmentsFromMap()/getAirspaceZone() is plain geometry
// with no DOM, so tools/verify-airspace.mjs can test the maths in Node.

/** Ray spacing, in degrees. 3 deg is 120 rays - smooth at any scope zoom. */
export const AIRSPACE_STEP_DEG = 3;

/** Below this share of rays finding a line, the chart gives us no boundary. */
const MIN_BOUNDED_RATIO = 0.25;

/** Map-unit tolerance for a point sitting on a polygon edge or vertex. */
const POLYGON_EDGE_EPSILON = 1e-6;

/**
 * How much further than the Settings radius a ray may look for the drawn
 * boundary. The setting bounds the search (it is not the shape - see the module
 * header), and a sector drawn 12 NM wide must not be cut down to a 5 NM
 * setting: that turned most of the outline into cap points that sat on no line
 * at all. 4x is enough for every field on this chart and still keeps a runaway
 * ray inside the world map.
 */
export const SEARCH_LIMIT_TIMES = 4;

/**
 * Parses an SVG path `d` made of straight segments (M/L/H/V/Z, absolute or
 * relative) into a list of points. Curves are not used by the boundaries layer
 * today; if one appears its control points are not invented - the parser stops,
 * which fails the min-bounded check rather than drawing a wrong airspace.
 */
export function parseChartPolyline(d) {
    const text = String(d || '');
    const tokens = text.match(/[a-zA-Z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) || [];
    const points = [];
    let i = 0;
    let command = null;
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    const num = () => parseFloat(tokens[i++]);

    while (i < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
        if (!command) break;
        const upper = command.toUpperCase();
        const relative = command !== upper;
        if (upper === 'M' || upper === 'L') {
            // An M may be followed by extra coordinate pairs, which are implicit
            // L commands - that is how most exported polylines are written.
            const first = upper === 'M';
            let guard = 0;
            while (i < tokens.length && !/[a-zA-Z]/.test(tokens[i]) && guard++ < 100000) {
                const a = num();
                const b = num();
                if (!Number.isFinite(a) || !Number.isFinite(b)) break;
                x = relative ? x + a : a;
                y = relative ? y + b : b;
                points.push([x, y]);
                if (first) {
                    startX = x;
                    startY = y;
                    command = relative ? 'l' : 'L';
                    break;
                }
            }
        } else if (upper === 'H') {
            const a = num();
            x = relative ? x + a : a;
            points.push([x, y]);
        } else if (upper === 'V') {
            const b = num();
            y = relative ? y + b : b;
            points.push([x, y]);
        } else if (upper === 'Z') {
            if (points.length) points.push([startX, startY]);
        } else {
            break; // a curve: not a boundary we can follow
        }
    }
    return points;
}

/** Turns a list of polylines into a flat list of [[x1,y1],[x2,y2]] segments. */
export function polylineSegments(polylines) {
    const segments = [];
    for (const points of polylines || []) {
        if (!Array.isArray(points)) continue;
        for (let i = 0; i + 1 < points.length; i++) {
            const a = points[i];
            const b = points[i + 1];
            if (!Array.isArray(a) || !Array.isArray(b)) continue;
            if (!Number.isFinite(a[0]) || !Number.isFinite(a[1])) continue;
            if (!Number.isFinite(b[0]) || !Number.isFinite(b[1])) continue;
            if (a[0] === b[0] && a[1] === b[1]) continue;
            segments.push([a, b]);
        }
    }
    return segments;
}

/**
 * Distance from (cx, cy) along the unit direction (dirX, dirY) to the first
 * drawn boundary line, never further than `capUnits`. The cap is returned when
 * nothing is in the way.
 */
export function castRay(segments, cx, cy, dirX, dirY, capUnits) {
    return castRayHit(segments, cx, cy, dirX, dirY, capUnits).reach;
}

/**
 * castRay, but it also says WHICH drawn line was hit (-1 = nothing, the cap).
 *
 * The index is what lets the polygon turn at the drawing's own corners: two
 * neighbouring bearings that stopped on different segments of one polyline meet
 * at that polyline's vertex, not on the straight chord between the two hit
 * points (see buildAirspaceZone).
 */
export function castRayHit(segments, cx, cy, dirX, dirY, capUnits) {
    let best = capUnits;
    let index = -1;
    for (let i = 0; i < segments.length; i++) {
        const [a, b] = segments[i];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const den = dirX * ey - dirY * ex;
        if (Math.abs(den) < 1e-9) continue; // parallel
        const alongRay = ((a[0] - cx) * ey - (a[1] - cy) * ex) / den;
        const alongSegment = ((a[0] - cx) * dirY - (a[1] - cy) * dirX) / den;
        if (alongRay <= 0.5 || alongSegment < 0 || alongSegment > 1) continue;
        if (alongRay < best) { best = alongRay; index = i; }
    }
    return { reach: best, index };
}

/** The exact point two drawn lines share, or where they cross - null if none. */
const CORNER_SNAP_UNITS = 1.0; // ~1.5 NM; hand-drawn polylines share their vertices to well within this

export function cornerBetween(segA, segB, snapUnits = CORNER_SNAP_UNITS) {
    if (!segA || !segB) return null;
    for (const pa of segA) {
        for (const pb of segB) {
            if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= snapUnits) return [pa[0], pa[1]];
        }
    }
    const [p, p2] = segA;
    const [q, q2] = segB;
    const rx = p2[0] - p[0], ry = p2[1] - p[1];
    const sx = q2[0] - q[0], sy = q2[1] - q[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return null; // parallel, and no shared vertex
    const t = ((q[0] - p[0]) * sy - (q[1] - p[1]) * sx) / den;
    const u = ((q[0] - p[0]) * ry - (q[1] - p[1]) * rx) / den;
    const tolT = 0.02, tolU = 0.02;
    if (t < -tolT || t > 1 + tolT || u < -tolU || u > 1 + tolU) return null;
    const tc = Math.max(0, Math.min(1, t));
    return [p[0] + tc * rx, p[1] + tc * ry];
}

/**
 * Builds the airspace polygon for one airport.
 *
 * segments  drawn boundary lines, in map units
 * cx, cy    the airport's map point (map units)
 * capUnits  the Settings radius, in map units - the furthest any ray may run
 *
 * Returns null when the chart draws no usable boundary around this point (so
 * the caller keeps the old circle); otherwise a zone object:
 *   { chartDerived: true, cx, cy, points: [[x, y], ...], boundedRatio }
 */
export function buildAirspaceZone({ segments, cx, cy, capUnits, stepDeg = AIRSPACE_STEP_DEG, minBoundedRatio = MIN_BOUNDED_RATIO }) {
    if (!Array.isArray(segments) || segments.length === 0) return null;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(capUnits > 0)) return null;

    const step = stepDeg > 0 ? stepDeg : AIRSPACE_STEP_DEG;
    const count = Math.max(8, Math.round(360 / step));
    const actualStep = 360 / count;
    const radius = new Array(count).fill(null);

    // The Settings radius is where the search STARTS, not where the sector ends.
    // A field whose drawn sector is 12 NM wide used to be cut down to the
    // setting (5 NM), so most of the outline was a circle of cap points and not
    // one of them sat on a drawn line - the polygon only LOOKED like it followed
    // the chart. Each bearing now searches out to SEARCH_LIMIT_TIMES the cap for
    // a drawn line, and only a bearing that finds none falls back to the cap.
    const searchUnits = capUnits * SEARCH_LIMIT_TIMES;
    let bounded = 0;
    const hits = new Array(count).fill(-1); // which drawn line each bearing stopped on
    for (let i = 0; i < count; i++) {
        const angle = (i * actualStep) * Math.PI / 180;
        // Chart convention: 0 deg is up (north), clockwise.
        const hit = castRayHit(segments, cx, cy, Math.sin(angle), -Math.cos(angle), searchUnits);
        if (hit.reach < searchUnits - 1e-6) {
            radius[i] = hit.reach;
            hits[i] = hit.index;
            bounded++;
        }
    }

    if (bounded === 0 || bounded < Math.max(3, Math.ceil(count * minBoundedRatio))) return null;

    // Close the gaps: a ray that found nothing takes the value interpolated
    // between the nearest rays on either side that did find a line.
    if (bounded < count) {
        for (let i = 0; i < count; i++) {
            if (radius[i] !== null) continue;
            let back = 0;
            while (radius[(i - back + count) % count] === null && back < count) back++;
            let ahead = 0;
            while (radius[(i + ahead) % count] === null && ahead < count) ahead++;
            const prev = radius[(i - back + count) % count];
            const next = radius[(i + ahead) % count];
            if (prev === null || next === null) continue;
            radius[i] = prev + (next - prev) * (back / (back + ahead));
        }
    }

    // Each bearing's first meeting with the drawing, in order. `hit` remembers
    // which line it was on, so the next step can turn the corner exactly where
    // the drawing turns instead of cutting across it.
    const vertices = [];
    for (let i = 0; i < count; i++) {
        const reach = radius[i];
        if (reach === null || !(reach > 0)) continue;
        const angle = (i * actualStep) * Math.PI / 180;
        vertices.push({ x: cx + Math.sin(angle) * reach, y: cy - Math.cos(angle) * reach, reach, seg: hits[i] });
    }
    if (vertices.length < 3) return null;

    // ATASOFT: SNAP THE POLYGON ONTO THE DRAWN LINES.
    //
    // Two bearings that stopped on the same straight line already give an edge
    // that lies ON that line. Two bearings that stopped on DIFFERENT segments
    // of one polyline used to be joined by a chord - the polygon visibly cut the
    // corner the chart draws (the reported "snap it onto the lines"). Where those
    // two lines share a vertex, or cross, that point is the drawing's own corner:
    // put it in between, and the polygon turns exactly where the chart turns.
    const points = [];
    let onLine = 0;
    for (let i = 0; i < vertices.length; i++) {
        const a = vertices[i];
        const b = vertices[(i + 1) % vertices.length];
        points.push([a.x, a.y]);
        if (a.seg >= 0) onLine++;
        if (a.seg < 0 || b.seg < 0 || a.seg === b.seg) continue;
        const corner = cornerBetween(segments[a.seg], segments[b.seg]);
        if (!corner) continue;
        // Only a corner that sits between the two hit points is a bend of THIS
        // boundary; one far away belongs to some other part of the drawing and
        // would fold the polygon.
        const da = Math.hypot(corner[0] - a.x, corner[1] - a.y);
        const db = Math.hypot(corner[0] - b.x, corner[1] - b.y);
        const scale = (a.reach + b.reach) / 2;
        if (da > scale * 0.35 || db > scale * 0.35) continue;
        points.push(corner);
        onLine++;
    }
    if (points.length < 3) return null;

    return {
        chartDerived: true,
        cx,
        cy,
        capUnits,
        points,
        boundedRatio: bounded / count,
        // How much of the outline is a drawn line (the rest is the cap where the
        // chart draws nothing). Diagnostics, and what tools/verify-airspace.mjs
        // holds the snapping to.
        onLineRatio: onLine / points.length,
    };
}

/** The old behaviour, kept as the documented fallback: a circle. */
export function circleZone(cx, cy, radiusUnits) {
    return { chartDerived: false, cx, cy, radius: radiusUnits, points: null };
}

/** True when (x, y) lies on a polygon edge or vertex, within map-unit tolerance. */
function pointOnPolygonBoundary(points, x, y) {
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [x1, y1] = points[j];
        const [x2, y2] = points[i];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const length2 = dx * dx + dy * dy;
        const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length2)) : 0;
        if (Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) <= POLYGON_EDGE_EPSILON) return true;
    }
    return false;
}

/** Boundary-inclusive even-odd point-in-polygon, the standard crossing test. */
function pointInPolygon(points, x, y) {
    if (pointOnPolygonBoundary(points, x, y)) return true;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/** True when (x, y) is inside the zone (polygon or circle), boundary included. */
export function zoneContains(zone, x, y) {
    if (!zone || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (zone.chartDerived && Array.isArray(zone.points) && zone.points.length >= 3) {
        return pointInPolygon(zone.points, x, y);
    }
    const radius = Number(zone.radius);
    if (!(radius > 0)) return false;
    return Math.hypot(x - zone.cx, y - zone.cy) <= radius;
}

/**
 * The airspace membership test for the selected station.
 *
 * A chart-derived polygon is the authoritative boundary: every point inside
 * the DRAWN sector belongs to that sector, even when a close neighbour's map
 * point is nearer (Tokyo/ITKO and Saba/IDCS are only 3.5 NM apart and their
 * published polygons overlap). The wide circle fallback still needs the
 * nearest-field ownership test so it cannot claim a neighbour's traffic.
 */
export function zoneContainsForStation(zone, x, y, fallbackOwnership = null) {
    if (!zoneContains(zone, x, y)) return false;
    if (!zone || zone.chartDerived) return true;
    if (typeof fallbackOwnership !== 'function') return true;
    try {
        return fallbackOwnership(x, y) === true;
    } catch (_) {
        return false;
    }
}

/**
 * Stable identity for one zone shape. The airspace watcher re-seeds silently
 * when this changes, even if the new polygon happens to have the same number
 * of vertices as the old one (for example after a radius cap or chart edit).
 */
export function zoneFingerprint(zone) {
    if (!zone) return 'none';
    if (!zone.chartDerived || !Array.isArray(zone.points) || zone.points.length < 3) {
        const radius = Number(zone.radius);
        return Number.isFinite(radius)
            ? `circle:${Math.round(Number(zone.cx) * 1000)}:${Math.round(Number(zone.cy) * 1000)}:${Math.round(radius * 1000)}`
            : 'none';
    }
    let hash = 2166136261;
    for (const point of zone.points) {
        const x = Math.round(Number(point && point[0]) * 1000) | 0;
        const y = Math.round(Number(point && point[1]) * 1000) | 0;
        hash = Math.imul(hash ^ x, 16777619);
        hash = Math.imul(hash ^ y, 16777619);
    }
    return `chart:${zone.points.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * Distance from (x, y) to the zone's edge, unsigned. Centre Mode adds its
 * buffer to this to decide what counts as "nearby".
 */
export function zoneEdgeDistance(zone, x, y) {
    if (!zone) return Infinity;
    if (!zone.chartDerived || !Array.isArray(zone.points) || zone.points.length < 3) {
        const radius = Number(zone.radius);
        if (!(radius > 0)) return Infinity;
        return Math.abs(Math.hypot(x - zone.cx, y - zone.cy) - radius);
    }
    const points = zone.points;
    let best = Infinity;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [x1, y1] = points[j];
        const [x2, y2] = points[i];
        const vx = x2 - x1;
        const vy = y2 - y1;
        const len2 = vx * vx + vy * vy;
        let t = len2 > 0 ? ((x - x1) * vx + (y - y1) * vy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(x - (x1 + t * vx), y - (y1 + t * vy));
        if (d < best) best = d;
    }
    return best;
}

/** SVG path data for the zone outline, or '' for a circle (drawn as <circle>). */
export function zonePathData(zone) {
    if (!zone || !zone.chartDerived || !Array.isArray(zone.points) || zone.points.length < 3) return '';
    return zone.points
        .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
        .join(' ') + ' Z';
}

/** min/mean/max reach in map units - for the label and for diagnostics. */
export function zoneRadiusStats(zone) {
    if (!zone) return null;
    if (!zone.chartDerived || !Array.isArray(zone.points) || zone.points.length < 3) {
        const r = Number(zone.radius);
        return Number.isFinite(r) ? { min: r, mean: r, max: r } : null;
    }
    let min = Infinity;
    let max = 0;
    let total = 0;
    for (const [x, y] of zone.points) {
        const d = Math.hypot(x - zone.cx, y - zone.cy);
        if (d < min) min = d;
        if (d > max) max = d;
        total += d;
    }
    return { min, mean: total / zone.points.length, max };
}

// ---------------------------------------------------------------------------
// Reading the chart
// ---------------------------------------------------------------------------

function invertedScreenMatrix(element) {
    if (!element || typeof element.getScreenCTM !== 'function') return null;
    let m = null;
    try {
        m = element.getScreenCTM();
    } catch (_) {
        return null;
    }
    if (!m) return null;
    const determinant = m.a * m.d - m.b * m.c;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
    return {
        a: m.d / determinant,
        b: -m.b / determinant,
        c: -m.c / determinant,
        d: m.a / determinant,
        e: (m.c * m.f - m.d * m.e) / determinant,
        f: (m.b * m.e - m.a * m.f) / determinant,
    };
}

function applyMatrix(m, x, y) {
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

function multiply(m, n) {
    return {
        a: m.a * n.a + m.c * n.b,
        b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d,
        d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e,
        f: m.b * n.e + m.d * n.f + m.f,
    };
}

let cachedSegments = null;

/**
 * Where the GROUND CHARTS live, as a selector.
 *
 * This is the whole reason the airspace polygon needs it: the charts are mounted
 * into the same SVG as the drawn sector boundaries (see mountGroundChart in
 * main.js), and every chart is a few hundred paths of runway/taxiway/apron
 * outlines. A ray cast from the airport stops at the FIRST line it meets, so a
 * taxiway a hundred metres away looked exactly like the edge of the sector - and
 * the zone collapsed onto the field (the reported "IRFD airspace is drawn
 * wrong", "every airport is like this", which started when every field's chart
 * was mounted at once). Only the drawing's own boundary layer may cast a
 * shadow here.
 *
 * Both the current id scheme (groundview-svg-ICAO) and the single-chart one it
 * replaced (groundview-svg) are listed: an older chart mounted by a stale page,
 * and the data-ground-chart marker the current mount sets, are the same thing to
 * this module.
 */
const GROUND_CHART_SELECTOR = '[data-ground-chart], #groundview-svg, [id^="groundview-svg-"]';

/** True when this node is part of an airport ground chart rather than the sector drawing. */
export function insideGroundChart(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return !!el.closest(GROUND_CHART_SELECTOR);
}

/**
 * Every boundary line the chart has drawn, in map units.
 *
 * The boundaries SVG is injected into #map-svg and each path's own screen
 * matrix is composed with the map's inverse, so this works whatever viewBox or
 * nesting the layer ends up with.
 *
 * ONLY the drawing's own boundary layer counts: the `boundaries` layer of
 * boundaries.svg (see GROUND_CHART_SELECTOR for the charts that must not). When
 * that layer is missing the search falls back to the whole sheet minus the
 * charts and the <defs>, which is how this used to work - a chart with a
 * differently-labelled layer still gets a sector instead of silently falling
 * back to the old circle.
 */
export function chartSegmentsFromMap(mapSvg) {
    if (cachedSegments) return cachedSegments;
    if (!mapSvg) return [];
    const boundaries = mapSvg.querySelector('#boundaries-svg') || mapSvg.querySelector('svg#svg859');
    if (!boundaries) return [];

    const inverseMap = invertedScreenMatrix(mapSvg);
    const drawnLayer = boundaries.querySelector('g[inkscape\\:label="boundaries"], g[inkscape\\:label="Boundaries"], g[data-boundary-layer]');
    const paths = (drawnLayer || boundaries).querySelectorAll('path');
    const polylines = [];
    for (const path of paths) {
        // The charts are mounted INSIDE the same svg element, so without this
        // every runway and taxiway of every field was a sector edge.
        if (insideGroundChart(path)) continue;
        if (path.closest && path.closest('defs')) continue;
        const points = parseChartPolyline(path.getAttribute('d'));
        if (points.length < 2) continue;
        let matrix = null;
        if (inverseMap && typeof path.getScreenCTM === 'function') {
            try {
                const own = path.getScreenCTM();
                if (own) matrix = multiply(inverseMap, own);
            } catch (_) {
                matrix = null;
            }
        }
        polylines.push(matrix ? points.map(([x, y]) => applyMatrix(matrix, x, y)) : points);
    }

    const segments = polylineSegments(polylines);
    if (segments.length) cachedSegments = segments; // only cache a real read
    return segments;
}

const zoneCache = new Map();

/**
 * The airspace for one airport, cached per (icao, cap). Returns null when the
 * chart draws nothing usable - callers then use circleZone().
 */
export function getAirspaceZone(mapSvg, icao, capUnits) {
    const code = String(icao || '').toUpperCase();
    if (!code || !(capUnits > 0)) return null;
    const key = `${code}|${Math.round(capUnits)}`;
    if (zoneCache.has(key)) return zoneCache.get(key);

    const segments = chartSegmentsFromMap(mapSvg);
    if (!segments.length) return null; // not loaded yet: do not cache a miss

    const point = mapPointFor(code);
    if (!point) return null;
    const zone = buildAirspaceZone({ segments, cx: point.x, cy: point.y, capUnits });
    zoneCache.set(key, zone);
    return zone;
}

// main.js owns GroundOffsets, and importing it here would make a second copy of
// that table; main.js publishes the lookup instead (see the call to
// setAirspaceMapPointResolver). The fallback keeps the module usable in tests.
let mapPointResolver = null;

/** main.js: give this module the airport -> map point lookup. */
export function setAirspaceMapPointResolver(resolver) {
    mapPointResolver = typeof resolver === 'function' ? resolver : null;
    zoneCache.clear();
}

function mapPointFor(icao) {
    if (!mapPointResolver) return null;
    const point = mapPointResolver(icao);
    if (!point) return null;
    const x = Number(point.x);
    const y = Number(point.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** Drops every cached polygon - used when the boundaries layer is replaced. */
export function clearAirspaceCache() {
    cachedSegments = null;
    zoneCache.clear();
}
