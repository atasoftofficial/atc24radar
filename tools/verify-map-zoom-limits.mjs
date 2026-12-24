import { radarSourceText } from './radarSource.mjs';
// =============================================================================
// ATASOFT ATC24 Radar - v6.1.3 scope zoom limits.
//
// WHAT IS CHECKED
//   * the fitted viewBox is the maximum allowed width (no zooming past the
//     whole map);
//   * the closest view is a 0.1-NM window (the old one-NM limit was raised
//     for a closer web radar zoom, 10x closer than before);
//   * the wheel handler applies the clipped delta to the viewBox, aircraft
//     symbols and currentZoom instead of continuing past the limit.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mainJs = radarSourceText();
const replayScope = fs.readFileSync(path.join(root, 'src', 'replayScope.js'), 'utf8');

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

const start = mainJs.indexOf('const MAP_MAX_ZOOM_IN_NM');
const end = mainJs.indexOf('let groundCurrentZoom', start);
check('the zoom limit block is present', start >= 0 && end > start);

const context = {
    NM_TO_UNITS: 3307.14286 / 100,
    Number,
    Math,
};
// The modular split stores the constants in radarBoot.js and the two pure
// zoom helpers in radarCore.js; pull each definition out of the combined
// normalized radar source and evaluate them together in the same context.
const fnSource = (name) => {
    const at = mainJs.indexOf('function ' + name + '(');
    if (at < 0) return '';
    const close = mainJs.indexOf('\n}', at);
    return close > at ? mainJs.slice(at, close + 2) : '';
};
if (start >= 0 && end > start) {
    const block = mainJs.slice(start, end) + '\n' + fnSource('mapZoomWidthBounds') + '\n' + fnSource('clampMapViewBoxWidth');
    vm.runInNewContext(block, context);
}

const bounds = typeof context.mapZoomWidthBounds === 'function'
    ? context.mapZoomWidthBounds(1000)
    : null;
const LIMIT_WIDTH = 0.1 * 3307.14286 / 100;
check('zoom-out is capped at the fitted width', bounds && bounds.max === 1000);
check('zoom-in is capped at 0.1 nautical mile', bounds && Math.abs(bounds.min - LIMIT_WIDTH) < 0.001);
check('a closer request is clamped to the 0.1-NM limit',
    typeof context.clampMapViewBoxWidth === 'function' &&
    Math.abs(context.clampMapViewBoxWidth(1, 1000) - LIMIT_WIDTH) < 0.001);
check('zoom can get closer than the old one-NM limit',
    typeof context.clampMapViewBoxWidth === 'function' &&
    Math.abs(context.clampMapViewBoxWidth(33.0714286 * 0.5, 1000) - 33.0714286 * 0.5) < 0.001);
check('zooming in reaches the 0.1-NM limit in 10% steps without overshooting',
    (() => {
        let width = 1000;
        let steps = 0;
        while (steps < 200) {
            const next = context.clampMapViewBoxWidth(width * 0.9, 1000);
            if (Math.abs(next - width) < 1e-9) break;
            if (next < LIMIT_WIDTH - 1e-9) return false;
            width = next;
            steps++;
        }
        return steps > 0 && Math.abs(width - LIMIT_WIDTH) < 1e-6 &&
            Math.abs(context.clampMapViewBoxWidth(width * 0.9, 1000) - LIMIT_WIDTH) < 1e-9;
    })());
check('a fitted view narrower than the limit clamps to itself',
    bounds && (() => {
        const tiny = context.mapZoomWidthBounds(1);
        return tiny && tiny.min === 1 && tiny.max === 1 &&
            context.clampMapViewBoxWidth(0.5, 1) === 1;
    })());
check('an over-wide request is clamped to the fit',
    typeof context.clampMapViewBoxWidth === 'function' &&
    context.clampMapViewBoxWidth(5000, 1000) === 1000);
check('a normal zoom step is left alone',
    typeof context.clampMapViewBoxWidth === 'function' &&
    context.clampMapViewBoxWidth(500, 1000) === 500);
check('the wheel uses the clamped width and the applied delta',
    mainJs.includes('clampMapViewBoxWidth(previousWidth * rawDelta, initalviewBoxwidth)') &&
    mainJs.includes('const appliedDelta = previousWidth > 0 ? nextWidth / previousWidth : 1'));
check('the web limit constant is 0.1 NM', mainJs.includes('const MAP_MAX_ZOOM_IN_NM = 0.1;'));
check('the wheel does not scale past the limit',
    mainJs.includes('Math.abs(appliedDelta - 1) < 1e-9') &&
    mainJs.includes('if (bounds && Math.abs(viewBox.width - bounds.max) < 1e-9)'));
check('aircraft icons and symbols follow the applied delta',
    mainJs.includes("getAttribute('r')) * appliedDelta") &&
    mainJs.includes('parseFloat(group.dataset.scale) * appliedDelta'));
check('currentZoom follows the applied delta', mainJs.includes('currentZoom *= appliedDelta;'));
check('the fitted view remembers its centre',
    mainJs.includes('const initialViewBoxX = viewBox.x;') &&
    mainJs.includes('const initialViewBoxY = viewBox.y;'));
check('reaching the full map recentres the view',
    mainJs.includes('const atFullMap = zoomBounds && appliedDelta > 1') &&
    mainJs.includes('viewBox.x = initialViewBoxX;') &&
    mainJs.includes('viewBox.y = initialViewBoxY;'));
check('fix icons, both text lines, offsets and halo follow the live scale',
    mainJs.includes('function refreshFixPresentation()') &&
    mainJs.includes('refreshFixPresentation();') &&
    mainJs.includes("const name = el.querySelector('.fix-name');") &&
    mainJs.includes("const type = el.querySelector('.fix-type-label');") &&
    mainJs.includes("name.setAttribute('font-size', fixFontSize * unit);") &&
    mainJs.includes("type.setAttribute('font-size', fixFontSize * 0.56 * unit);") &&
    mainJs.includes("icon.setAttribute('width', fixSize * unit);") &&
    mainJs.includes("icon.setAttribute('height', fixSize * unit);") &&
    !mainJs.includes("el.querySelector('svg').setAttribute('width', fixSize * currentZoom)"));
check('fix halo has no map-unit floor that explodes at the 0.1-NM limit',
    !/Math\.max\(0\.6,\s*fixFontSize/.test(mainJs) &&
    /function fixLabelStrokeWidth\(unit = getWorldUnitsPerPixel\(\)\)/.test(mainJs) &&
    Math.abs(10.4 * (LIMIT_WIDTH / 1000) * 0.26 * (1000 / LIMIT_WIDTH) - 2.704) < 0.01);
check('replay symbol scale has no 0.02 floor and stays live-sized at 0.1 NM',
    !/Math\.max\(0\.02/.test(replayScope) &&
    replayScope.includes('Math.min(20, RADAR_GLYPH_SCALE * (viewBox.width / fittedWidth))') &&
    replayScope.includes("scale(${glyphScale.toFixed(6)})") &&
    (() => {
        const fittedWidth = 1322;
        const panelWidth = 1000;
        const glyphScale = 0.85 * (LIMIT_WIDTH / fittedWidth);
        const halfSpanPx = 10 * glyphScale * (panelWidth / LIMIT_WIDTH);
        const oldHalfSpanPx = 10 * 0.02 * (panelWidth / LIMIT_WIDTH);
        return glyphScale > 0 && halfSpanPx < 12 && oldHalfSpanPx > 40;
    })());

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
