// ATASOFT 9.1.0 - D18 traffic load heat map.
//
// Samples the number of aircraft on the scope once per feed and groups the
// samples by UTC hour (00-23). Each hour shows its average and peak load, the
// heat colour, the busiest hour and the calmest observed hour.
//
// Pure tracker + aggregator; tools/verify-traffic-heatmap.mjs tests them.

export function createTrafficLoadTracker(options = {}) {
    const samples = [];
    const maxSamples = Math.max(24, Number(options.maxSamples) || 20000);
    return {
        observe(map, now = Date.now()) {
            if (!map || typeof map !== 'object') return;
            const count = Object.values(map).filter(ac => ac && typeof ac === 'object').length;
            const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
            const last = samples[samples.length - 1];
            // One sample per minute is enough for an hourly heat map; the same
            // minute keeps its peak so a short burst is not lost.
            if (last && Math.floor(last.ts / 60000) === Math.floor(ts / 60000)) {
                last.count = Math.max(last.count, count);
                last.sum += count;
                last.n += 1;
                return;
            }
            samples.push({ ts, count, sum: count, n: 1 });
            if (samples.length > maxSamples) samples.shift();
        },
        snapshot() {
            return samples.map(s => ({ ts: s.ts, count: s.n > 1 ? s.sum / s.n : s.count }));
        },
        clear() { samples.length = 0; },
    };
}

export function buildHourlyLoad(samples = []) {
    const hours = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: String(hour).padStart(2, '0'),
        samples: 0,
        sum: 0,
        average: 0,
        peak: 0,
        level: 0,
    }));
    for (const sample of (Array.isArray(samples) ? samples : [])) {
        if (!sample) continue;
        let ts = Number(sample.ts);
        if (!Number.isFinite(ts)) continue;
        if (ts < 1e11) ts *= 1000; // seconds -> milliseconds
        const count = Math.max(0, Number(sample.count) || 0);
        const hour = new Date(ts).getUTCHours();
        const bucket = hours[hour];
        bucket.samples += 1;
        bucket.sum += count;
        bucket.peak = Math.max(bucket.peak, count);
    }
    let maxAverage = 0;
    for (const bucket of hours) {
        bucket.average = bucket.samples ? Math.round((bucket.sum / bucket.samples) * 10) / 10 : 0;
        maxAverage = Math.max(maxAverage, bucket.average);
    }
    let busiestHour = null;
    let calmestHour = null;
    for (const bucket of hours) {
        if (!bucket.samples) continue;
        bucket.level = maxAverage > 0 ? Math.max(1, Math.min(5, Math.ceil((bucket.average / maxAverage) * 5))) : 1;
        if (busiestHour === null || bucket.average > busiestHour.average) busiestHour = bucket;
        if (calmestHour === null || bucket.average < calmestHour.average) calmestHour = bucket;
    }
    const observed = hours.filter(bucket => bucket.samples > 0).length;
    const summary = !observed
        ? 'No traffic samples recorded yet.'
        : `Busiest hour: ${busiestHour.label}:00 UTC (${busiestHour.average} aircraft avg) - calmest hour: ${calmestHour.label}:00 UTC (${calmestHour.average} aircraft avg).`;
    return {
        hours,
        maxAverage,
        observedHours: observed,
        busiestHour: busiestHour ? busiestHour.hour : null,
        calmestHour: calmestHour ? calmestHour.hour : null,
        busiestLabel: busiestHour ? busiestHour.label : '--',
        calmestLabel: calmestHour ? calmestHour.label : '--',
        summary,
    };
}

export function heatmapColor(level) {
    const v = Math.max(0, Math.min(5, Number(level) || 0));
    if (v <= 0) return 'rgba(148, 163, 184, 0.12)';
    if (v === 1) return 'rgba(56, 189, 248, 0.22)';
    if (v === 2) return 'rgba(56, 189, 248, 0.42)';
    if (v === 3) return 'rgba(251, 191, 36, 0.5)';
    if (v === 4) return 'rgba(251, 146, 60, 0.65)';
    return 'rgba(248, 113, 113, 0.8)';
}

let heatOptions = {};
let heatTracker = null;

function renderHeatmap(root, plan) {
    if (!root) return;
    const cells = plan.hours.map(bucket => {
        const calm = plan.calmestHour === bucket.hour && bucket.samples > 0;
        const busy = plan.busiestHour === bucket.hour && bucket.samples > 0;
        return `<div class="traffic-heat-cell${calm ? ' is-calm' : ''}${busy ? ' is-busy' : ''}" style="background:${heatmapColor(bucket.level)}" title="${bucket.label}:00 UTC - avg ${bucket.average}, peak ${bucket.peak}, ${bucket.samples} sample(s)">
            <span class="traffic-heat-hour">${bucket.label}</span>
            <span class="traffic-heat-value">${bucket.samples ? bucket.average : '-'}</span>
        </div>`;
    }).join('');
    root.innerHTML = `
        <div class="traffic-heat-summary">${plan.summary}</div>
        <div class="traffic-heat-grid">${cells}</div>
        <div class="traffic-heat-legend"><span>Lower load</span><i style="background:${heatmapColor(1)}"></i><i style="background:${heatmapColor(2)}"></i><i style="background:${heatmapColor(3)}"></i><i style="background:${heatmapColor(4)}"></i><i style="background:${heatmapColor(5)}"></i><span>Higher load</span></div>`;
}

/**
 * Adds the TRAFFIC LOAD button and its 24-hour heat map panel.
 * opts.getSamples() returns [{ts, count}] (defaults to the live tracker).
 */
export function initTrafficHeatmapModule(opts = {}) {
    heatOptions = opts || {};
    heatTracker = opts.tracker || createTrafficLoadTracker();
    if (typeof document === 'undefined') return { tracker: heatTracker };
    const topBar = document.getElementById('top-bar');
    let button = document.getElementById('traffic-heatmap-button');
    if (!button && topBar) {
        button = document.createElement('button');
        button.id = 'traffic-heatmap-button';
        button.type = 'button';
        button.className = 'traffic-heatmap-button';
        button.textContent = 'TRAFFIC LOAD';
        topBar.appendChild(button);
    }
    let overlay = document.getElementById('traffic-heatmap-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'traffic-heatmap-overlay';
        overlay.className = 'traffic-heatmap-overlay';
        overlay.innerHTML = `
            <div class="traffic-heatmap-panel" role="dialog" aria-label="Traffic load heat map">
                <div class="traffic-heatmap-head">
                    <span>TRAFFIC LOAD - HOURLY (UTC)</span>
                    <button type="button" class="traffic-heatmap-close" aria-label="Close traffic load">×</button>
                </div>
                <div class="traffic-heatmap-body"></div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => { if (event.target === overlay) overlay.classList.remove('show'); });
        overlay.querySelector('.traffic-heatmap-close').addEventListener('click', () => overlay.classList.remove('show'));
    }
    function open() {
        const samples = typeof opts.getSamples === 'function'
            ? opts.getSamples()
            : (opts.tracker || heatTracker).snapshot();
        renderHeatmap(overlay.querySelector('.traffic-heatmap-body'), buildHourlyLoad(samples || []));
        overlay.classList.add('show');
    }
    if (button) button.addEventListener('click', open);
    return { tracker: heatTracker, open, refresh: open };
}

export function observeTrafficLoad(map, now = Date.now()) {
    if (heatTracker) heatTracker.observe(map, now);
}
