export function emptyPersonalStats() {
    return { aircraft: {}, airports: {}, minutes: 0, updatedAt: 0 };
}

export function parsePersonalStats(text) {
    try {
        const data = JSON.parse(String(text || ''));
        if (!data || typeof data !== 'object') return emptyPersonalStats();
        const stats = emptyPersonalStats();
        if (data.aircraft && typeof data.aircraft === 'object') {
            for (const [key, value] of Object.entries(data.aircraft)) {
                const count = Math.max(0, Math.round(Number(value) || 0));
                if (key && count > 0) stats.aircraft[String(key).toUpperCase()] = count;
            }
        }
        if (data.airports && typeof data.airports === 'object') {
            for (const [key, value] of Object.entries(data.airports)) {
                const count = Math.max(0, Math.round(Number(value) || 0));
                const code = String(key).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                if (code && count > 0) stats.airports[code] = count;
            }
        }
        stats.minutes = Math.max(0, Math.round(Number(data.minutes) || 0));
        stats.updatedAt = Math.max(0, Number(data.updatedAt) || 0);
        return stats;
    } catch (_) {
        return emptyPersonalStats();
    }
}

export function serializePersonalStats(stats) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    return JSON.stringify({
        aircraft: base.aircraft || {},
        airports: base.airports || {},
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        updatedAt: Number(base.updatedAt) || 0,
    });
}

export function recordPersonalStat(stats, event) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    const next = {
        aircraft: { ...(base.aircraft || {}) },
        airports: { ...(base.airports || {}) },
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        updatedAt: Number(base.updatedAt) || 0,
    };
    if (!event || typeof event !== 'object') return next;
    const callsign = String(event.callsign || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
    if (event.type === 'track' && callsign) {
        next.aircraft[callsign] = (Number(next.aircraft[callsign]) || 0) + 1;
        next.updatedAt = Number(event.ts) || next.updatedAt;
    } else if (event.type === 'airport') {
        const code = String(event.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        if (code) {
            next.airports[code] = (Number(next.airports[code]) || 0) + 1;
            next.updatedAt = Number(event.ts) || next.updatedAt;
        }
    } else if (event.type === 'minute') {
        next.minutes += Math.max(0, Math.round(Number(event.minutes) || 1));
        next.updatedAt = Number(event.ts) || next.updatedAt;
    }
    return next;
}

export function personalStatsSummary(stats) {
    const base = stats && typeof stats === 'object' ? stats : emptyPersonalStats();
    const aircraft = Object.entries(base.aircraft || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const airports = Object.entries(base.airports || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return {
        controlled: aircraft.reduce((sum, [, count]) => sum + Number(count || 0), 0),
        uniqueAircraft: aircraft.length,
        minutes: Math.max(0, Math.round(Number(base.minutes) || 0)),
        topAirports: airports.slice(0, 5).map(([code, count]) => ({ code, count: Number(count) })),
        topAircraft: aircraft.slice(0, 5).map(([callsign, count]) => ({ callsign, count: Number(count) })),
    };
}
