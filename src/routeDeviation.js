// ATASOFT 9.1.0 - B10 flight plan route deviation.
//
// routePreview.update() gives, per aircraft, its current world position plus
// the remaining filed fixes and arrival field. If the aircraft stays more than
// the threshold away from that planned polyline for the confirmation window,
// it is marked OFF ROUTE. The marker clears when it rejoins the plan.
//
// Pure data in, state out; tools/verify-route-deviation.mjs drives it.

import { NM_TO_UNITS } from './routePreview.js?v=444292522';

export const ROUTE_DEVIATION_DEFAULTS = Object.freeze({
    thresholdNm: 2,
    confirmMs: 10000,
});

function pointToSegmentNm(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    return Math.hypot(px - cx, py - cy) / NM_TO_UNITS;
}

/** Minimum distance in NM from a point to a polyline in world units. */
export function routeDistanceNm(point, routePoints) {
    if (!point || !Array.isArray(routePoints)) return Infinity;
    const pts = routePoints.filter(p => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    if (!pts.length) return Infinity;
    const px = Number(point.x);
    const py = Number(point.y);
    if (pts.length === 1) return Math.hypot(px - Number(pts[0].x), py - Number(pts[0].y)) / NM_TO_UNITS;
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
        best = Math.min(best, pointToSegmentNm(px, py, Number(pts[i].x), Number(pts[i].y), Number(pts[i + 1].x), Number(pts[i + 1].y)));
    }
    return best;
}

export function createRouteDeviationWatcher(options = {}) {
    const settings = { ...ROUTE_DEVIATION_DEFAULTS, ...options };
    const pending = new Map(); // id -> first off-route timestamp
    const deviated = new Map(); // id -> { since, distanceNm }
    const lastEvent = new Map();

    return {
        settings,
        /**
         * @param {Map} previews routePreview.update() result
         * @returns {{deviated: Map, events: Array}}
         */
        update(previews, now = Date.now()) {
            const events = [];
            const map = previews instanceof Map ? previews : new Map(Object.entries(previews || {}));
            for (const [id, item] of map) {
                const points = item && Array.isArray(item.points) ? item.points : [];
                // points[0] is the aircraft; the planned geometry starts after it.
                const planned = points.length >= 3 ? points.slice(1) : [];
                if (planned.length < 2) {
                    pending.delete(id);
                    deviated.delete(id);
                    lastEvent.delete(id);
                    continue;
                }
                const distanceNm = routeDistanceNm(points[0], planned);
                if (distanceNm > settings.thresholdNm) {
                    if (!pending.has(id)) pending.set(id, now);
                    if (now - pending.get(id) >= settings.confirmMs) {
                        if (!deviated.has(id)) {
                            deviated.set(id, { since: now, distanceNm });
                            events.push({ id, type: 'off-route', distanceNm, text: `off route by ${distanceNm.toFixed(1)} nautical miles` });
                        } else {
                            deviated.get(id).distanceNm = distanceNm;
                        }
                    }
                } else {
                    pending.delete(id);
                    deviated.delete(id);
                    lastEvent.delete(id);
                }
            }
            for (const id of [...pending.keys()]) if (!map.has(id)) { pending.delete(id); deviated.delete(id); lastEvent.delete(id); }
            return { deviated, events };
        },
        isDeviated(id) {
            return deviated.has(id);
        },
        reset() {
            pending.clear();
            deviated.clear();
            lastEvent.clear();
        },
    };
}
