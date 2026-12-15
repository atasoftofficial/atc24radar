// ATASOFT 9.1.0 - E20 chart clarity.
//
// 1. High resolution: SVG charts stay vector; for any raster chart surface
//    chartRenderSize() asks for at least 2x device pixels (up to 4x).
// 2. Readable labels: labels keep a dark halo (paint-order) and a fixed
//    on-screen size band (main.js applyChartLabelScale).
// 3. Zoom-proof lines: every chart stroke carries vector-effect:
//    non-scaling-stroke, so its weight stays 1 screen pixel at any zoom.
// 4. Overlapping labels: declutterChartLabels() shifts a label a few pixels
//    away from a higher-priority label, and hides it if no clear spot exists.
//
// Pure geometry in declutterChartLabels; the DOM pass only reads and writes
// label transforms/visibility. tools/verify-chart-clarity.mjs drives both.

export const CHART_RENDER_MIN_SCALE = 2;
export const CHART_RENDER_MAX_SCALE = 4;
export const CHART_LABEL_GAP_PX = 3;
export const CHART_LABEL_MAX_SHIFT_PX = 28;
export const CHART_LABEL_OFFSETS = Object.freeze([
    [0, 0], [0, -18], [0, 18], [-8, 0], [8, 0], [-8, -18], [8, -18], [-8, 18], [8, 18],
    [0, -28], [0, 28], [-28, 0], [28, 0],
]);

export function chartRenderSize(baseWidth, baseHeight, devicePixelRatio = 1) {
    const w = Math.max(1, Number(baseWidth) || 1);
    const h = Math.max(1, Number(baseHeight) || 1);
    const dpr = Number(devicePixelRatio) || 1;
    const scale = Math.max(CHART_RENDER_MIN_SCALE, Math.min(CHART_RENDER_MAX_SCALE, dpr));
    return { width: Math.ceil(w * scale), height: Math.ceil(h * scale), scale };
}

/**
 * Resolve overlapping labels in screen pixels.
 * @param {Array<{id:any, x:number, y:number, width:number, height:number, priority?:number}>} labels
 *        x/y are the top-left corner of the label box. Input order is preserved
 *        in the output; higher priority labels keep their place and lower
 *        priority labels shift or hide.
 * @returns {Array<{id:any, dx:number, dy:number, visible:boolean}>}
 */
export function declutterChartLabels(labels, options = {}) {
    const gap = Number.isFinite(options.gapPx) ? options.gapPx : CHART_LABEL_GAP_PX;
    const maxShift = Number.isFinite(options.maxShiftPx) ? options.maxShiftPx : CHART_LABEL_MAX_SHIFT_PX;
    const offsets = (Array.isArray(options.offsets) ? options.offsets : CHART_LABEL_OFFSETS)
        .filter(([dx, dy]) => Math.hypot(dx, dy) <= maxShift + 0.001);
    const list = (Array.isArray(labels) ? labels : []).map((label, index) => ({ ...label, _index: index }));
    const order = list.slice().sort((a, b) =>
        (Number(b.priority) || 0) - (Number(a.priority) || 0)
        || (Number(a.y) || 0) - (Number(b.y) || 0)
        || (Number(a.x) || 0) - (Number(b.x) || 0)
        || a._index - b._index);
    const placed = [];
    const result = new Map();
    const boxAt = (label, dx, dy) => ({
        left: Number(label.x) + dx,
        right: Number(label.x) + dx + Math.max(0, Number(label.width) || 0),
        top: Number(label.y) + dy,
        bottom: Number(label.y) + dy + Math.max(0, Number(label.height) || 0),
    });
    const hits = (box) => placed.some(other =>
        box.left < other.right + gap && box.right > other.left - gap
        && box.top < other.bottom + gap && box.bottom > other.top - gap);
    for (const label of order) {
        let chosen = null;
        for (const [dx, dy] of offsets) {
            const box = boxAt(label, dx, dy);
            if (!hits(box)) { chosen = { dx, dy, box }; break; }
        }
        if (chosen) {
            placed.push(chosen.box);
            result.set(label._index, { id: label.id, dx: chosen.dx, dy: chosen.dy, visible: true });
        } else {
            result.set(label._index, { id: label.id, dx: 0, dy: 0, visible: false });
        }
    }
    return list.map((_, index) => result.get(index));
}

/** Browser pass: shift/hide <text> elements inside a chart SVG. */
export function declutterSvgLabels(root, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const texts = Array.from(root.querySelectorAll('text'));
    if (!texts.length) return [];
    const items = [];
    for (const t of texts) {
        // Restore the label's own transform before measuring, so shifts never
        // accumulate across zoom steps.
        if (t.dataset.chartBaseTransform === undefined) {
            t.dataset.chartBaseTransform = t.getAttribute('transform') || '';
        }
        t.setAttribute('transform', t.dataset.chartBaseTransform);
        t.style.visibility = '';
        t.removeAttribute('data-chart-hidden');
        const box = typeof t.getBoundingClientRect === 'function' ? t.getBoundingClientRect() : null;
        if (!box || (!box.width && !box.height)) continue;
        const fontSize = parseFloat(getComputedStyle(t).fontSize) || 10;
        items.push({
            id: t,
            el: t,
            x: box.left, y: box.top, width: box.width, height: box.height,
            priority: Math.round(fontSize * 10) + Math.min(50, String(t.textContent || '').length),
        });
    }
    // Screen pixels to chart user units for the translate() attribute.
    let k = 1;
    const anyText = items[0] && items[0].el;
    const m = anyText && typeof anyText.getScreenCTM === 'function' ? anyText.getScreenCTM() : null;
    if (m) k = Math.hypot(m.a, m.b) || 1;
    const planned = declutterChartLabels(items, options);
    planned.forEach((entry, index) => {
        const item = items[index];
        if (!item) return;
        if (!entry.visible) {
            item.el.style.visibility = 'hidden';
            item.el.setAttribute('data-chart-hidden', '1');
            return;
        }
        if (entry.dx || entry.dy) {
            const base = item.el.dataset.chartBaseTransform || '';
            const shift = `translate(${(entry.dx / k).toFixed(2)} ${(entry.dy / k).toFixed(2)})`;
            item.el.setAttribute('transform', (base ? base + ' ' : '') + shift);
        }
    });
    return planned;
}
