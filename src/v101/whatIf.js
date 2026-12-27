import { NM_UNITS, clamp, normHeading, normalizeTraffic, round2, rowOf } from './shared.js?v=444292522';

const DEFAULT_HORIZON_S = 90;
const DEFAULT_SEPARATION_NM = 3;
const DEFAULT_SEPARATION_FT = 1000;

export function whatIfVector(target, traffic, headingDeg, options = {}) {
    const horizon = Number(options.horizon) > 0 ? Number(options.horizon) : DEFAULT_HORIZON_S;
    const sepNm = Number(options.separationNm) > 0 ? Number(options.separationNm) : DEFAULT_SEPARATION_NM;
    const sepFt = Number(options.separationFt) > 0 ? Number(options.separationFt) : DEFAULT_SEPARATION_FT;
    const self = rowOf(target, 'SELF');
    if (!self) return { heading: 0, path: [], conflicts: [], created: [], resolved: [], minNm: null };
    const others = normalizeTraffic(traffic).filter((row) => row.id !== self.id && row.callsign !== self.callsign);

    const scan = (heading) => {
        const rad = (heading * Math.PI) / 180;
        const vx = Math.sin(rad) * self.speed / 3600 * NM_UNITS;
        const vy = -Math.cos(rad) * self.speed / 3600 * NM_UNITS;
        const found = [];
        for (const other of others) {
            if (Math.abs(other.altitude - self.altitude) >= sepFt) continue;
            if (Math.abs(other.x - self.x) > sepNm * NM_UNITS * 6 && Math.abs(other.y - self.y) > sepNm * NM_UNITS * 6) continue;
            const orad = (other.heading * Math.PI) / 180;
            const ovx = Math.sin(orad) * other.speed / 3600 * NM_UNITS;
            const ovy = -Math.cos(orad) * other.speed / 3600 * NM_UNITS;
            const rx = other.x - self.x;
            const ry = other.y - self.y;
            const wx = vx - ovx;
            const wy = vy - ovy;
            const ww = wx * wx + wy * wy;
            let t = ww > 1e-12 ? (rx * wx + ry * wy) / ww : 0;
            t = clamp(t, 0, horizon);
            const dx = rx - wx * t;
            const dy = ry - wy * t;
            const nm = Math.hypot(dx, dy) / NM_UNITS;
            if (nm > sepNm) continue;
            found.push({ id: other.id, callsign: other.callsign, nm: round2(nm), seconds: Math.round(t), altitude: other.altitude });
        }
        found.sort((a, b) => a.seconds - b.seconds || a.nm - b.nm || a.callsign.localeCompare(b.callsign));
        return found;
    };

    const heading = normHeading(headingDeg);
    const baseline = scan(self.heading).map((item) => item.callsign);
    const conflicts = scan(heading);
    const after = new Set(conflicts.map((item) => item.callsign));
    const created = conflicts.filter((item) => !baseline.includes(item.callsign));
    const resolved = baseline.filter((callsign) => !after.has(callsign));
    const rad = (heading * Math.PI) / 180;
    const distance = (self.speed / 3600) * horizon * NM_UNITS;
    const path = [
        { x: round2(self.x), y: round2(self.y) },
        { x: round2(self.x + Math.sin(rad) * distance), y: round2(self.y - Math.cos(rad) * distance) },
    ];
    const minNm = conflicts.length ? Math.min(...conflicts.map((item) => item.nm)) : null;
    return { heading, path, conflicts, created, resolved, minNm };
}
