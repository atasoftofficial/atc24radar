import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - E20 chart clarity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    chartRenderSize, declutterChartLabels, CHART_RENDER_MIN_SCALE,
    CHART_RENDER_MAX_SCALE, CHART_LABEL_MAX_SHIFT_PX,
} from '../src/chartClarity.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

check('raster chart sizing asks for at least 2x and caps at 4x device pixels', () => {
    assert.equal(CHART_RENDER_MIN_SCALE, 2);
    assert.equal(CHART_RENDER_MAX_SCALE, 4);
    assert.deepEqual(chartRenderSize(800, 600, 1), { width: 1600, height: 1200, scale: 2 });
    assert.deepEqual(chartRenderSize(800, 600, 3), { width: 2400, height: 1800, scale: 3 });
    assert.deepEqual(chartRenderSize(800, 600, 8), { width: 3200, height: 2400, scale: 4 });
    assert.deepEqual(chartRenderSize(333, 111, 2), { width: 666, height: 222, scale: 2 });
});

check('non-overlapping labels stay exactly where they are', () => {
    const out = declutterChartLabels([
        { id: 'A', x: 10, y: 10, width: 40, height: 12, priority: 5 },
        { id: 'B', x: 100, y: 10, width: 40, height: 12, priority: 1 },
    ]);
    assert.deepEqual(out, [
        { id: 'A', dx: 0, dy: 0, visible: true },
        { id: 'B', dx: 0, dy: 0, visible: true },
    ]);
});

check('a lower-priority overlapping label is shifted clear, the high-priority one stays', () => {
    const labels = [
        { id: 'low', x: 102, y: 101, width: 60, height: 14, priority: 1 },
        { id: 'high', x: 100, y: 100, width: 60, height: 14, priority: 10 },
    ];
    const out = declutterChartLabels(labels);
    const low = out.find(x => x.id === 'low');
    const high = out.find(x => x.id === 'high');
    assert.equal(high.dx, 0);
    assert.equal(high.dy, 0);
    assert.equal(high.visible, true);
    assert.equal(low.visible, true);
    assert.ok(low.dx !== 0 || low.dy !== 0, 'low label did not move');
    assert.ok(Math.hypot(low.dx, low.dy) <= CHART_LABEL_MAX_SHIFT_PX, 'label moved farther than the limit');
    // Shifted box no longer overlaps the fixed box.
    const shifted = { left: 102 + low.dx, right: 102 + low.dx + 60, top: 101 + low.dy, bottom: 101 + low.dy + 14 };
    const fixed = { left: 100, right: 160, top: 100, bottom: 114 };
    const overlaps = shifted.left < fixed.right + 3 && shifted.right > fixed.left - 3
        && shifted.top < fixed.bottom + 3 && shifted.bottom > fixed.top - 3;
    assert.equal(overlaps, false);
});

check('labels that cannot fit are hidden instead of printed over each other', () => {
    const crowded = Array.from({ length: 20 }, (_, i) => ({
        id: `L${i}`, x: 50, y: 50, width: 70, height: 14, priority: 20 - i,
    }));
    const out = declutterChartLabels(crowded);
    assert.equal(out[0].visible, true);
    assert.equal(out[0].dx, 0);
    assert.ok(out.some(x => !x.visible), 'no label was hidden in a fully crowded spot');
    assert.equal(out.filter(x => x.visible).length + out.filter(x => !x.visible).length, 20);
    // At most one visible label occupies each shifted slot.
    const boxes = out.map((x, i) => x.visible ? { l: 50 + x.dx, r: 120 + x.dx, t: 50 + x.dy, b: 64 + x.dy } : null).filter(Boolean);
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], b = boxes[j];
            const hit = a.l < b.r + 3 && a.r > b.l - 3 && a.t < b.b + 3 && a.b > b.t - 3;
            assert.equal(hit, false, 'two visible labels still overlap');
        }
    }
});

check('web chart styling is high-DPI, haloed and zoom-proof; labels run through the declutter pass', () => {
    const main = radarSourceText();
    const css = src('../public/style.css');
    assert.match(main, /declutterSvgLabels\(root\)/);
    assert.match(main, /vector-effect', 'non-scaling-stroke'/);
    assert.match(main, /CHART_LABEL_MIN_PX = 9/);
    assert.match(main, /CHART_LABEL_MAX_PX = 13/);
    assert.match(main, /TAXIWAY_LABEL_MIN_PX = 11/);
    assert.match(main, /CHART_STROKE_PX = 1/);
    assert.match(main, /shape-rendering|applyChartMapStyle/);
    assert.match(css, /shape-rendering: geometricPrecision/);
    assert.match(css, /text-rendering: geometricPrecision/);
    assert.match(css, /image-rendering: high-quality/);
    assert.match(css, /paint-order: stroke fill/);
    assert.match(css, /data-chart-hidden='1'/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
