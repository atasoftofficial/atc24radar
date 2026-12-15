// ATASOFT 9.1.0 - 250 kt below 3000 ft monitor.
//
// A violation is a condition, not a one-shot event. The first sample speaks,
// then the same aircraft is repeated no faster than every `repeatMs` (20 s by
// default) while it stays in violation. When it climbs, slows or lands the
// state is cleared, so a later violation speaks immediately again.
//
// Pure data in, pure events out: tools/verify-speed-limit.mjs drives it with a
// fake clock. The Windows app mirrors the same rule in app.cpp.

export const SPEED_LIMIT_DEFAULTS = Object.freeze({
    maxKts: 250,
    maxAltitudeFt: 3000,
    repeatMs: 20000,
});

function finite(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

export function speedLimitText(callsign, settings = SPEED_LIMIT_DEFAULTS) {
    return `${callsign} passed ${settings.maxKts} kts below ${settings.maxAltitudeFt} ft`;
}

export function createSpeedLimitWatcher(options = {}) {
    const settings = { ...SPEED_LIMIT_DEFAULTS, ...options };
    const lastSpoken = new Map();

    return {
        settings,
        /** Returns one event per aircraft that should speak on this update. */
        update(aircraftData, now = Date.now()) {
            const events = [];
            const seen = new Set();
            for (const [id, ac] of Object.entries(aircraftData || {})) {
                if (!ac || typeof ac !== 'object') continue;
                if (ac.isOnGround === true || ac.ground === true || ac.onGround === true) continue;
                const altitude = finite(ac.altitude ?? ac.alt ?? ac.altitudeFt);
                const speed = finite(ac.speed ?? ac.groundspeed ?? ac.gs);
                if (!(altitude > 0 && altitude < settings.maxAltitudeFt && speed > settings.maxKts)) {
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
                    altitude,
                    speed,
                    text: speedLimitText(callsign, settings),
                });
            }
            // Forget aircraft that left the feed, not just those that levelled.
            for (const id of lastSpoken.keys()) if (!seen.has(id)) lastSpoken.delete(id);
            return events;
        },
        reset(id) {
            if (id == null) lastSpoken.clear();
            else lastSpoken.delete(id);
        },
    };
}
