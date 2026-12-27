export const NM_UNITS = 33.0714286;

export function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
}

export function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

export function normHeading(value) {
    return ((Math.round(Number(value) || 0) % 360) + 360) % 360;
}

export function rowOf(raw, fallbackId) {
    if (!raw || typeof raw !== 'object') return null;
    const pos = raw.position && typeof raw.position === 'object' ? raw.position : raw;
    const hasPosition = Boolean(raw.position && typeof raw.position === 'object');
    const rawX = Number(pos.x);
    const rawY = Number(pos.y);
    const x = Number.isFinite(rawX) ? rawX : 0;
    const y = Number.isFinite(rawY) ? rawY : 0;
    const scale = hasPosition || Math.abs(x) > 2000 || Math.abs(y) > 2000 ? 100 : 1;
    return {
        id: String(raw.id || raw.callsign || fallbackId || ''),
        callsign: String(raw.callsign || raw.id || fallbackId || '').toUpperCase(),
        type: String(raw.type || raw.aircraft || '').toUpperCase(),
        x: x / scale,
        y: y / scale,
        altitude: Math.round(Number(raw.altitude) || 0),
        speed: Math.max(0, Math.round(Number(raw.speed !== undefined ? raw.speed : raw.groundSpeed) || 0)),
        heading: normHeading(raw.heading !== undefined ? raw.heading : raw.hdg),
        ground: Boolean(raw.ground || raw.onGround || raw.isOnGround || raw.isTaxiing),
        emergency: Boolean(raw.emergency || raw.isEmergency || raw.emergencyFeed),
        dep: String(raw.dep || (raw.flightPlan && raw.flightPlan.dep) || '').toUpperCase(),
        arr: String(raw.arr || (raw.flightPlan && raw.flightPlan.arr) || '').toUpperCase(),
    };
}

export function normalizeTraffic(input) {
    const rows = [];
    if (Array.isArray(input)) {
        input.forEach((raw, index) => {
            const row = rowOf(raw, index);
            if (row) rows.push(row);
        });
    } else if (input && typeof input === 'object') {
        for (const [id, raw] of Object.entries(input)) {
            const row = rowOf(raw, id);
            if (row) rows.push(row);
        }
    }
    return rows;
}
