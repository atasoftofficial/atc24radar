#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
// Turn 23: one ground camera transform for web and desktop.
// Checks:
//  1. public/assets/ground-camera-math.js is the single source: camera.js uses
//     groundCameraFit, ground-view.html pageToScreen uses projectPoint, and
//     neither keeps a second copy of the fit or perspective formula.
//  2. desktop/src/app.h mirrors the same fit and the same 3D perspective
//     (fit for ROT 90/270, tilt margin max(0.62, 1 - tilt/180), rotateX with
//     1300 px perspective: persp = 1300 / (1300 - y*sin(tilt)), then rotateZ).
//  3. Coordinate log: every C++ selftest probe in
//     docs/v10-shots/turn23-camera-probes.json (tilt 0/15/30, rot 0/90/270,
//     flip on/off) is recomputed with the JavaScript module and must land on
//     the same pixel (<= 0.05 px). The probe log is written by the same C++
//     function that paints the native ground chart.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let checks = 0;
const failures = [];
function ok(cond, message) {
    checks++;
    if (!cond) failures.push(message);
}

const mathSource = read('public/assets/ground-camera-math.js');
const sandbox = { Math, Number, Object, isFinite };
sandbox.globalThis = sandbox;
vm.runInNewContext(mathSource, sandbox, { filename: 'ground-camera-math.js' });
const M = sandbox.ATAGroundCameraMath;
ok(M && typeof M.groundCameraFit === 'function' && typeof M.projectPoint === 'function' && typeof M.unprojectDelta === 'function' && M.PERSPECTIVE_PX === 1300,
    'ground-camera-math.js does not export groundCameraFit / projectPoint / unprojectDelta / PERSPECTIVE_PX=1300');

// 1. Single source on the web side.
const camJs = read('public/assets/ground-view-camera.js');
const page = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js');
ok(camJs.includes('ATAGroundCameraMath.groundCameraFit(w, h, state.rot, state.tilt)') &&
    !camJs.includes('state.tilt > 0) s *= Math.max(0.62') && !camJs.includes('Math.min(w / h, h / w) * 0.96'),
    'ground-view-camera.js still keeps its own fit formula instead of the shared module');
ok(camJs.includes('ATAGroundCameraMath.normaliseRot(value)'), 'ground-view-camera.js does not use the shared rotation normaliser');
ok(camJs.includes('ATAGroundCameraMath.unprojectDelta(dx, dy, {'), 'ground-view-camera.js pan remap does not use the shared unprojectDelta');
const css = read('public/assets/ground-view-camera.css');
ok(css.includes('perspective: 1300px') &&
    /transform:\s*scale\(var\(--gv-fit, 1\)\)\s*rotateZ\(var\(--gv-rot, 0deg\)\)\s*rotateX\(var\(--gv-tilt, 0deg\)\)\s*scaleX\(var\(--gv-flip, 1\)\)/.test(css),
    'ground-view-camera.css transform order changed: the module mirrors scale(fit) rotateZ rotateX scaleX inside perspective 1300px');
ok(page.includes('ATAGroundCameraMath.projectPoint(lx, ly, w, h, cam)') &&
    !page.includes('1300 / (1300 + z1)') && !page.includes('var y1 = dy * Math.cos(tilt);'),
    'ground-view.html pageToScreen still keeps its own projection (or the old opposite-sign perspective)');
ok(page.indexOf('assets/ground-camera-math.js?v=1') > 0 &&
    page.indexOf('assets/ground-camera-math.js?v=1') < page.indexOf('assets/ground-view-camera.js?v=1'),
    'ground-view.html must load ground-camera-math.js before ground-view-camera.js');
ok(mathSource.includes('PERSPECTIVE_PX = 1300') && mathSource.includes('PERSPECTIVE_PX - z1') && mathSource.includes('Math.max(0.62, 1 - tilt / 180)'),
    'shared module lost the 1300 px perspective or the tilt margin');

// 2. Desktop mirror.
const header = read('desktop/src/app.h');
ok(header.includes('static float groundCameraFit(float stageW, float stageH, float rotDeg, int tilt,') &&
    header.includes('std::max(0.62f, 1.0f - (float)t / 180.0f)') && header.includes('* 0.96f'),
    'app.h groundCameraFit no longer mirrors the shared fit');
ok(header.includes('static void groundProjectPoint(float localX, float localY, float stageW, float stageH,') &&
    header.includes('1300.0f / (1300.0f - z1)') && header.includes('const float z1 = dy * std::sin(tiltRad);'),
    'app.h groundProjectPoint no longer mirrors the shared 3D perspective');
const pages = cppSource('pages');
ok(pages.includes('groundProjectPoint(lx, ly, canvas.w, canvas.h, camRot, camTilt, groundFlip, camFit, sx, sy);') &&
    !pages.includes('ui.worldCamera('),
    'native ground chart does not project its paths with groundProjectPoint');
const appCpp = cppSource('app');
ok(header.includes('static void groundUnprojectDelta(float stageDx, float stageDy, float rotDeg, int tilt, bool flip, float fit,') &&
    appCpp.includes('App::groundUnprojectDelta(dx, dy, camRotDeg, app->groundTilt, app->groundFlip, camFit, rx, ry);'),
    'desktop drag inverse does not use the shared unprojectDelta helper');
// Turn 24: zoom + DPI live in the shared fit/projection/unproject helpers on
// both sides (defaults 1 keep the probe log unchanged).
ok(header.includes('float zoom = 1.0f, float dpi = 1.0f') && header.includes('static float groundTotalScale(float fit, float zoom, float dpi)'),
    'app.h camera helpers lost the shared zoom/dpi parameters');
ok(mathSource.includes('function totalScale(fit, zoom, dpi)') && mathSource.includes('function groundCameraFit(stageW, stageH, rotDeg, tiltDeg, zoom, dpi)'),
    'ground-camera-math.js lost the shared zoom/dpi parameters');

// 3. Coordinate log parity (JS module vs C++ selftest probe log).
// Turn 24: the probe log is regenerated from the final hidden run and saved as
// turn24-camera-probes.json (same 7 states / 28 probes).
const probeFile = path.join(root, 'docs/v10-shots/turn24-camera-probes.json');
ok(fs.existsSync(probeFile), 'docs/v10-shots/turn24-camera-probes.json is missing');
let log = null;
if (fs.existsSync(probeFile)) {
    try { log = JSON.parse(fs.readFileSync(probeFile, 'utf8')); } catch (_) { log = null; }
}
ok(log && Array.isArray(log.states) && log.states.length >= 5, 'probe log has no states');
const states = log && Array.isArray(log.states) ? log.states : [];
let worst = 0;
let worstLabel = '';
const tiltsSeen = new Set();
const combos = new Set();
for (const st of states) {
    const w = st.w, h = st.h;
    const jsFit = M.groundCameraFit(w, h, st.rot, st.tilt);
    ok(Math.abs(jsFit - st.fit) <= 0.0002, `${st.state}: fit C++=${st.fit} JS=${jsFit.toFixed(5)}`);
    ok(Array.isArray(st.probes) && st.probes.length === 4, `${st.state}: expected 4 probes`);
    for (const p of st.probes || []) {
        const out = M.projectPoint(p[0], p[1], w, h, { rot: st.rot, tilt: st.tilt, flip: st.flip ? -1 : 1, fit: st.fit });
        const err = Math.max(Math.abs(out.x - p[2]), Math.abs(out.y - p[3]));
        if (err > worst) { worst = err; worstLabel = st.state; }
        ok(err <= 0.05, `${st.state}: probe (${p[0]},${p[1]}) C++=(${p[2]},${p[3]}) JS=(${out.x.toFixed(4)},${out.y.toFixed(4)}) err=${err.toFixed(4)} px`);
    }
    tiltsSeen.add(st.tilt);
    combos.add(`${st.rot}/${st.tilt}/${st.flip ? 1 : 0}`);
}
ok(tiltsSeen.has(0) && tiltsSeen.has(15) && tiltsSeen.has(30), `probe log must cover tilt 0/15/30, got ${[...tiltsSeen].join(',')}`);
ok(combos.has('90/0/0') && combos.has('90/15/0') && combos.has('0/30/0') && combos.has('270/30/1'),
    `probe log misses a camera combination: ${[...combos].join(' ')}`);

// Independent perspective check: at TILT 30 the bottom probes must spread
// farther from the centre than the top probes (near edge grows, far edge
// shrinks), which the old fit x cos affine approximation never did.
const t30 = states.find((s) => s.tilt === 30 && s.rot === 0 && !s.flip);
if (t30) {
    const c = { x: t30.w / 2, y: t30.h / 2 };
    const dy = (p) => Math.abs(p[3] - c.y);
    ok(dy(t30.probes[2]) > dy(t30.probes[0]) && dy(t30.probes[3]) > dy(t30.probes[1]),
        `TILT 30 must grow the near (bottom) edge and shrink the far edge: top=${dy(t30.probes[0]).toFixed(2)} bottom=${dy(t30.probes[2]).toFixed(2)}`);
    // CSS order: scaleX(flip) -> rotateX(tilt) [z = raw dy * sin] -> rotateZ ->
    // scale(fit) -> stage perspective d / (d - z) applied last.
    const dyRaw = t30.h / 4;
    const perspBottom = 1300 / (1300 - dyRaw * Math.sin(30 * Math.PI / 180));
    const perspTop = 1300 / (1300 + dyRaw * Math.sin(30 * Math.PI / 180));
    const expectedBottom = c.y + dyRaw * Math.cos(30 * Math.PI / 180) * t30.fit * perspBottom;
    const expectedTop = c.y - dyRaw * Math.cos(30 * Math.PI / 180) * t30.fit * perspTop;
    ok(Math.abs(t30.probes[2][3] - expectedBottom) < 0.05 && Math.abs(t30.probes[0][3] - expectedTop) < 0.05,
        `TILT 30 probes do not match the CSS chain (perspective last, raw dy): C++ bottom=${t30.probes[2][3]} expected=${expectedBottom.toFixed(4)} top=${t30.probes[0][3]} expected=${expectedTop.toFixed(4)}`);
} else {
    ok(false, 'no flat-rot TILT 30 state in the probe log');
}
// TILT 15 must differ from the affine approximation too.
const t15 = states.find((s) => s.tilt === 15 && s.rot === 0 && !s.flip);
if (t15) {
    const c = { x: t15.w / 2, y: t15.h / 2 };
    const affineBottom = c.y + (t15.h / 4) * t15.fit * Math.cos(15 * Math.PI / 180);
    ok(Math.abs(t15.probes[2][3] - affineBottom) > 1.0,
        `TILT 15 bottom probe still matches fit x cos (no perspective): C++=${t15.probes[2][3]} affine=${affineBottom.toFixed(3)}`);
} else {
    ok(false, 'no flat-rot TILT 15 state in the probe log');
}

// unprojectDelta is the exact inverse of the camera linear part at the stage
// centre: forward = Rz(rot) * [flip*lx, ly*cos(tilt)] * fit.
let worstDelta = 0;
for (const rot of [0, 90, 270]) {
    for (const tilt of [0, 15, 30]) {
        for (const flip of [1, -1]) {
            for (const fit of [0.74586, 1]) {
                const fx = 10, fy = 5;
                const rad = rot * Math.PI / 180;
                const ux = fx * flip, uy = fy * Math.cos(tilt * Math.PI / 180);
                const sx = (ux * Math.cos(rad) - uy * Math.sin(rad)) * fit;
                const sy = (ux * Math.sin(rad) + uy * Math.cos(rad)) * fit;
                const inv = M.unprojectDelta(sx, sy, { rot, tilt, flip, fit });
                worstDelta = Math.max(worstDelta, Math.abs(inv.x - fx), Math.abs(inv.y - fy));
            }
        }
    }
}
ok(worstDelta < 0.001, `unprojectDelta is not the inverse of the camera linear part: worst error ${worstDelta.toFixed(5)} local px`);
// Turn 24: zoom + DPI (120 DPI = 1.25, 144 DPI = 1.5). A point projected
// with zoom/dpi must equal the same projection with fit * zoom * dpi, and
// unprojectDelta must invert it; this is the same maths C++ mirrors.
let worstDpi = 0;
const dpiCases = [[1.25, 1], [1.5, 1], [1, 0.9], [1.25, 1.25], [1.5, 0.9]];
for (const [dpi, zoom] of dpiCases) {
    for (const [rot, tilt, flip] of [[0, 0, 1], [0, 15, 1], [90, 0, -1], [270, 30, 1]]) {
        const w = 665, h = 620;
        const fit = M.groundCameraFit(w, h, rot, tilt);
        const fitZ = M.groundCameraFit(w, h, rot, tilt, zoom, dpi);
        ok(Math.abs(fitZ - fit * zoom * dpi) < 1e-9, 'groundCameraFit zoom/dpi is not fit * zoom * dpi');
        const cam = { rot, tilt, flip, fit, zoom, dpi };
        const a = M.projectPoint(166.25, 155, w, h, cam);
        const b = M.projectPoint(166.25, 155, w, h, { rot, tilt, flip, fit: fitZ });
        worstDpi = Math.max(worstDpi, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        // unprojectDelta is the inverse of the linear part at the centre.
        const rad = rot * Math.PI / 180;
        const ux = 10 * flip, uy = 5 * Math.cos(tilt * Math.PI / 180);
        const total = fit * zoom * dpi;
        const sx = (ux * Math.cos(rad) - uy * Math.sin(rad)) * total;
        const sy = (ux * Math.sin(rad) + uy * Math.cos(rad)) * total;
        const inv = M.unprojectDelta(sx, sy, cam);
        worstDpi = Math.max(worstDpi, Math.abs(inv.x - 10), Math.abs(inv.y - 5));
    }
}
ok(worstDpi < 1e-6, `zoom/dpi projection or inverse mismatch: ${worstDpi}`);
console.log(`worst zoom/dpi projection + inverse error: ${worstDpi.toExponential(2)} px (dpi 1.25/1.5, zoom 0.9/1.25)`);
console.log(`worst unprojectDelta inverse error: ${worstDelta.toFixed(5)} local px`);
console.log(`worst C++ vs JS probe error: ${worst.toFixed(4)} px (${worstLabel})`);
if (failures.length === 0) {
    console.log(`PASS (${checks} camera transform parity checks)`);
    process.exit(0);
}
console.log(`FAIL (${failures.length} of ${checks})`);
for (const f of failures) console.log('  - ' + f);
process.exit(1);
