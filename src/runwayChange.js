// ATASOFT 9.1.0 - C11 wind / runway change.
//
// When the wind shifts, the active runway is chosen only from runways that
// exist in the published airport table and (when supplied) have a published
// threshold in RunwayThresholds.js. ATIS active runways are preferred while
// they are within a small headwind margin. No runway is ever invented.
//
// The watcher reports a material wind change / runway change as one ATC
// message and returns a re-ordered queue for the new runway.
//
// Pure module; tools/verify-runway-change.mjs drives it with a fake clock.

import { normalizeWind, recommendRunway } from './radarTools.js?v=444292522';

export const RUNWAY_CHANGE_DEFAULTS = Object.freeze({
    windShiftDeg: 30,
    minWindKt: 3,
    advantageKt: 5,
    speedChangeKt: 8,
});

function norm360(v) {
    return ((Number(v) % 360) + 360) % 360;
}

function angleDiff(a, b) {
    const d = Math.abs(norm360(a) - norm360(b));
    return d > 180 ? 360 - d : d;
}

function upper(v) {
    return String(v == null ? '' : v).trim().toUpperCase().replace(/^RWY\s*/, '');
}

/** Published chart runways for one airport; unknown codes are dropped. */
export function publishedChartRunways(airportInfoEntry, thresholds, airport) {
    const list = airportInfoEntry && Array.isArray(airportInfoEntry.runways) ? airportInfoEntry.runways : [];
    const code = upper(airport);
    const out = [];
    for (const raw of list) {
        const name = upper(raw);
        if (!name || !/^\d{1,2}[LCR]?$/.test(name)) continue;
        if (thresholds && code) {
            const keys = Object.keys(thresholds).filter(key => key.startsWith(code + '-'));
            const known = keys.some(key => {
                const rwy = upper(key.slice(code.length + 1));
                return rwy === name || rwy === name.replace(/^0(?=\d)/, '') || name === rwy.replace(/^0(?=\d)/, '');
            });
            if (!known) continue;
        }
        if (!out.includes(name)) out.push(name);
    }
    return out;
}

function atisRunways(atis) {
    if (!atis) return [];
    const dep = Array.isArray(atis.dep) ? atis.dep : [];
    const arr = Array.isArray(atis.arr) ? atis.arr : [];
    return [...dep, ...arr].map(upper).filter(Boolean);
}

function runwayMetrics(name, wind) {
    const match = upper(name).match(/^(\d{1,2})[LCR]?$/);
    if (!match) return null;
    const heading = norm360(Number(match[1]) * 10);
    const diff = angleDiff(heading, wind.direction);
    const rad = diff * Math.PI / 180;
    return {
        runway: name,
        heading,
        headwindKt: wind.speedKt * Math.cos(rad),
        crosswindKt: Math.abs(wind.speedKt * Math.sin(rad)),
    };
}

/**
 * Pick the runway using wind, ATIS and published runways only.
 * @returns {{runway:string, source:string, reason:string, wind:object|null}|null}
 */
export function pickRunway({ wind, current, airportInfoEntry, thresholds, airport, atis, settings = {} } = {}) {
    const cfg = { ...RUNWAY_CHANGE_DEFAULTS, ...settings };
    const candidates = publishedChartRunways(airportInfoEntry, thresholds, airport);
    if (!candidates.length) return null;
    // Accept the app's {dir, spd} shape as well as API {direction, speedKt}.
    const windInput = wind && typeof wind === 'object'
        ? {
            direction: wind.direction ?? wind.dir,
            speedKt: wind.speedKt ?? wind.speed_kt ?? wind.spd ?? wind.speed,
            gustKt: wind.gustKt ?? wind.gust_kt ?? wind.gust,
        }
        : wind;
    const normal = normalizeWind(windInput);
    const atisList = atisRunways(atis).filter(r => candidates.includes(r));
    const atisPick = atisList[0] || '';
    const cur = upper(current);
    const currentValid = candidates.includes(cur) ? cur : '';

    if (!normal || normal.direction === null || normal.speedKt < cfg.minWindKt) {
        const runway = atisPick || currentValid || candidates[0];
        return {
            runway,
            source: atisPick ? 'atis' : (currentValid ? 'current' : 'chart'),
            reason: atisPick ? 'ATIS active runway; wind is calm or variable' : 'wind is calm or variable; keep the chart runway',
            wind: normal,
        };
    }

    const ranked = candidates
        .map(name => runwayMetrics(name, normal))
        .filter(Boolean)
        .sort((a, b) => b.headwindKt - a.headwindKt || a.crosswindKt - b.crosswindKt || a.runway.localeCompare(b.runway));
    const bestWind = ranked[0];
    const recommended = recommendRunway(normal, candidates);
    let chosen = bestWind;
    let source = 'wind';
    let reason = '';
    if (atisPick) {
        const atisMetric = ranked.find(row => row.runway === atisPick);
        // Keep the ATIS runway unless another published runway is clearly
        // better into wind (or ATIS has a tailwind).
        if (atisMetric && (atisMetric.headwindKt >= -0.5) && (bestWind.headwindKt - atisMetric.headwindKt < cfg.advantageKt)) {
            chosen = atisMetric;
            source = 'atis';
            reason = `ATIS runway ${atisPick} is within ${cfg.advantageKt} kt of the best wind runway`;
        }
    }
    if (!reason) {
        reason = recommended
            ? `wind ${String(Math.round(normal.direction)).padStart(3, '0')} at ${normal.speedKt} kt favours runway ${chosen.runway}`
            : `chart runway ${chosen.runway}`;
    }
    return {
        runway: chosen.runway,
        source,
        reason,
        wind: normal,
        headwindKt: Number(chosen.headwindKt.toFixed(1)),
        crosswindKt: Number(chosen.crosswindKt.toFixed(1)),
    };
}

/** Re-order a landing queue after a runway change (closest to the new threshold first). */
export function resequenceForRunway(items, newRunway, thresholds, airport) {
    const list = Array.isArray(items) ? items.map((item, index) => ({ ...item, _index: index })) : [];
    const code = upper(airport);
    const rwy = upper(newRunway);
    let threshold = null;
    if (thresholds && code) {
        threshold = thresholds[`${code}-${rwy}`] || thresholds[`${code}-${rwy.replace(/^0(?=\d)/, '')}`] || null;
    }
    for (const item of list) item.runway = rwy;
    if (!threshold) return list.map(({ _index, ...item }) => item);
    const distanceOf = (item) => {
        const x = Number(item.x ?? item.position?.x);
        const y = Number(item.y ?? item.position?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return Infinity;
        // Accept feed coordinates (hundredths of world unit) or world units.
        const scale = Math.max(Math.abs(x), Math.abs(y)) > 1000 ? 100 : 1;
        return Math.hypot(x / scale - Number(threshold.x), y / scale - Number(threshold.y));
    };
    list.sort((a, b) => distanceOf(a) - distanceOf(b) || a._index - b._index);
    return list.map(({ _index, ...item }) => item);
}

export function runwayChangeText(event) {
    const wind = event.wind
        ? `wind ${String(Math.round(event.wind.direction)).padStart(3, '0')} at ${Math.round(event.wind.speedKt)} kt`
        : 'wind unavailable';
    return `${event.airport} runway change: ${event.from || '----'} to ${event.runway} - ${wind}; ${event.reason}.`;
}

/**
 * Watcher. The first update seeds quietly. A later material wind shift or
 * ATIS runway change emits one event when the runway changes (or a wind-shift
 * notice when the same runway stays in use).
 */
export function createRunwayChangeWatcher(options = {}) {
    const settings = { ...RUNWAY_CHANGE_DEFAULTS, ...options };
    let seeded = false;
    let lastRunway = '';
    let lastWind = null;
    let lastAtis = '';
    let lastAirport = '';

    return {
        settings,
        update(input = {}) {
            const airport = upper(input.airport);
            if (!airport) return null;
            const pick = pickRunway({ ...input, settings });
            if (!pick) return null;
            const atisPick = atisRunways(input.atis).find(r => r === pick.runway) || atisRunways(input.atis)[0] || '';
            if (!seeded || airport !== lastAirport) {
                seeded = true;
                lastAirport = airport;
                lastRunway = pick.runway;
                lastWind = pick.wind;
                lastAtis = atisPick;
                return { changed: false, seeded: true, runway: pick.runway, ...pick };
            }
            const wind = pick.wind;
            let windShift = false;
            if (wind && lastWind) {
                const directionShift = lastWind.direction === null || wind.direction === null
                    ? false
                    : angleDiff(wind.direction, lastWind.direction) >= settings.windShiftDeg;
                const speedShift = Math.abs(wind.speedKt - lastWind.speedKt) >= settings.speedChangeKt;
                const becameUsable = (lastWind.speedKt < settings.minWindKt && wind.speedKt >= settings.minWindKt);
                windShift = directionShift || speedShift || becameUsable;
            } else if (wind && !lastWind) {
                windShift = wind.speedKt >= settings.minWindKt;
            }
            const atisChanged = atisPick && atisPick !== lastAtis;
            const changed = pick.runway !== lastRunway;
            const event = {
                airport,
                changed,
                windShift,
                atisChanged,
                from: lastRunway,
                runway: pick.runway,
                source: pick.source,
                reason: pick.reason,
                wind,
                atisRunway: atisPick,
                queue: resequenceForRunway(input.queue || [], pick.runway, input.thresholds, airport),
            };
            lastRunway = pick.runway;
            lastWind = wind;
            lastAtis = atisPick;
            if (!changed && !windShift && !atisChanged) return { ...event, changed: false, quiet: true };
            event.text = changed
                ? runwayChangeText(event)
                : `${airport} wind shifted to ${wind ? `${String(Math.round(wind.direction)).padStart(3, '0')} at ${Math.round(wind.speedKt)} kt` : 'unavailable'}; runway ${pick.runway} remains in use.`;
            return event;
        },
        state() {
            return { runway: lastRunway, wind: lastWind, atis: lastAtis, airport: lastAirport };
        },
        reset() {
            seeded = false;
            lastRunway = '';
            lastWind = null;
            lastAtis = '';
            lastAirport = '';
        },
    };
}
