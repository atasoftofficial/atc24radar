// =============================================================================
// ATASOFT ATC24 Radar - v6.1.3 scope zoom limits.
//
// WHAT IS CHECKED
//   * the fitted viewBox is the maximum allowed width (no zooming past the
//     whole map);
//   * the closest view is a one-NM window, enough for one aircraft and its
//     data block;
//   * the wheel handler applies the clipped delta to the viewBox, aircraft
//     symbols and currentZoom instead of continuing past the limit.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mainJs = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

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
if (start >= 0 && end > start) {
    vm.runInNewContext(mainJs.slice(start, end), context);
}

const bounds = typeof context.mapZoomWidthBounds === 'function'
    ? context.mapZoomWidthBounds(1000)
    : null;
check('zoom-out is capped at the fitted width', bounds && bounds.max === 1000);
check('zoom-in is capped at one nautical mile', bounds && Math.abs(bounds.min - 33.0714286) < 0.001);
check('a closer request is clamped to one NM',
    typeof context.clampMapViewBoxWidth === 'function' &&
    Math.abs(context.clampMapViewBoxWidth(1, 1000) - 33.0714286) < 0.001);
check('an over-wide request is clamped to the fit',
    typeof context.clampMapViewBoxWidth === 'function' &&
    context.clampMapViewBoxWidth(5000, 1000) === 1000);
check('a normal zoom step is left alone',
    typeof context.clampMapViewBoxWidth === 'function' &&
    context.clampMapViewBoxWidth(500, 1000) === 500);
check('the wheel uses the clamped width and the applied delta',
    mainJs.includes('clampMapViewBoxWidth(previousWidth * rawDelta, initalviewBoxwidth)') &&
    mainJs.includes('const appliedDelta = previousWidth > 0 ? nextWidth / previousWidth : 1'));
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

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
