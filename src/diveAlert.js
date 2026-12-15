// ATASOFT 9.1.0 - B8 steep dive warning.
//
// "Nose down too steep" is not the same as a normal descent. The feed gives
// altitude and groundspeed; when pitch is absent the dive angle comes from
// atan(vertical speed / forward speed). The same condition repeats no faster
// than every 20 s, and clears as soon as the aircraft levels off.
//
// Pure data in, events out; desktop/src/app.cpp already has the incident-side
// rapid-descent detector and uses the same wording.

export const DIVE_ALERT_DEFAULTS = Object.freeze({
    maxFpm: 3200,
    maxDiveAngleDeg: 12,
    maxPitchDownDeg: -15,
    repeatMs: 20000,
});

function finite(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

export function diveWarningText(callsign, fpm) {
    return `${callsign} nose down too steep, descending very fast, ${Math.round(Math.abs(fpm))} feet per minute`;
}

export function createDiveWatcher(options = {}) {
    const settings = { ...DIVE_ALERT_DEFAULTS, ...options };
    const previous = new Map(); // id -> { alt, ts }
    const lastSpoken = new Map();

    return {
        settings,
        update(aircraftData, now = Date.now()) {
            const events = [];
            const seen = new Set();
            for (const [id, ac] of Object.entries(aircraftData || {})) {
                if (!ac || typeof ac !== 'object') continue;
                if (ac.isOnGround === true || ac.ground === true || ac.onGround === true) {
                    previous.delete(id);
                    lastSpoken.delete(id);
                    continue;
                }
                const alt = finite(ac.altitude ?? ac.alt);
                const speed = finite(ac.speed ?? ac.groundspeed);
                const prev = previous.get(id);
                previous.set(id, { alt, ts: now });
                if (!prev || !(alt > 0) || speed < 30) {
                    lastSpoken.delete(id);
                    continue;
                }
                const dt = (now - prev.ts) / 1000;
                if (!(dt >= 0.8 && dt <= 10)) continue;
                const measuredFpm = ((prev.alt - alt) / dt) * 60;
                const reportedFpm = Number.isFinite(Number(ac.verticalSpeed)) && Number(ac.verticalSpeed) < 0
                    ? -Number(ac.verticalSpeed)
                    : measuredFpm;
                const fpm = Math.max(measuredFpm, reportedFpm);
                // atan(fpm / forward-ft-per-minute) in degrees
                const forwardFpm = Math.max(1, speed * 101.27);
                const angle = Math.atan2(Math.max(0, fpm), forwardFpm) * 180 / Math.PI;
                const pitch = finite(ac.pitch, 0);
                const steep = fpm >= settings.maxFpm || angle >= settings.maxDiveAngleDeg || pitch <= settings.maxPitchDownDeg;
                if (!steep) {
                    lastSpoken.delete(id);
                    continue;
                }
                seen.add(id);
                const hasLast = lastSpoken.has(id);
                const last = hasLast ? lastSpoken.get(id) : 0;
                if (hasLast && now - last < settings.repeatMs) continue;
                lastSpoken.set(id, now);
                const callsign = String(ac.callsign || ac.name || id);
                events.push({
                    id,
                    callsign,
                    fpm: Math.round(fpm),
                    angle: Number(angle.toFixed(1)),
                    text: diveWarningText(callsign, fpm),
                });
            }
            for (const id of [...previous.keys()]) if (!seen.has(id) && !(aircraftData && aircraftData[id])) previous.delete(id);
            for (const id of [...lastSpoken.keys()]) if (!(aircraftData && aircraftData[id])) lastSpoken.delete(id);
            return events;
        },
        reset(id) {
            if (id == null) { previous.clear(); lastSpoken.clear(); }
            else { previous.delete(id); lastSpoken.delete(id); }
        },
    };
}
