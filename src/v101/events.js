import { clamp } from './shared.js?v=444292522';

export function replayTimelineEvents(points, provided) {
    const given = Array.isArray(provided) ? provided.filter((event) => event && Number.isFinite(Number(event.ts))) : [];
    if (given.length) {
        return given
            .map((event) => ({
                ts: Number(event.ts),
                type: String(event.type || 'event'),
                label: String(event.label || event.type || 'EVENT').toUpperCase(),
            }))
            .sort((a, b) => a.ts - b.ts);
    }
    const list = Array.isArray(points) ? points : [];
    const events = [];
    let seenAir = false;
    let wasGround = null;
    let emergencyMarked = false;
    for (const point of list) {
        if (!point || typeof point !== 'object') continue;
        const ground = Number(point.ground) === 1 || point.ground === true;
        const ts = Number(point.ts) || 0;
        if (!emergencyMarked && (Number(point.emergency) > 0 || point.emergency === true)) {
            events.push({ ts, type: 'emergency', label: 'EMERGENCY' });
            emergencyMarked = true;
        }
        if (wasGround === false && ground) {
            events.push({ ts, type: 'landing', label: 'LANDING' });
        } else if (wasGround === true && !ground && seenAir) {
            events.push({ ts, type: 'go-around', label: 'GO-AROUND' });
        }
        if (!ground) seenAir = true;
        wasGround = ground;
    }
    return events;
}

export function replayEventPercent(event, firstTs, lastTs) {
    const span = Number(lastTs) - Number(firstTs);
    if (!(span > 0)) return 0;
    const pct = ((Number(event && event.ts) - Number(firstTs)) / span) * 100;
    return clamp(Math.round(pct * 10) / 10, 0, 100);
}
