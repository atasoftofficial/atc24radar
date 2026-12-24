// ATASOFT v10.0.0 - behavior test for the ground-view camera layer.
//
// Unlike the source-string checks in verify-ground-split.mjs, this test runs
// public/assets/ground-view-camera.js in a Node vm with a small fake DOM and
// drives the real click/input handlers. It verifies the camera state machine,
// JSON persistence, reload restore, fit math, stage offset below a wrapped
// toolbar, and pointer remapping under flip/rotation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'public/assets/ground-view-camera.js'), 'utf8');
const mathSource = fs.readFileSync(path.join(root, 'public/assets/ground-camera-math.js'), 'utf8');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function near(actual, expected, eps = 0.002) {
    return Math.abs(Number(actual) - Number(expected)) <= eps;
}

function makeElement(id, options = {}) {
    const listeners = {};
    const classes = new Set();
    const attrs = {};
    const style = {};
    const el = {
        id,
        value: options.value ?? '',
        textContent: '',
        listeners,
        attrs,
        style,
        classList: {
            toggle(name, on) {
                if (on === undefined) classes.has(name) ? classes.delete(name) : classes.add(name);
                else if (on) classes.add(name);
                else classes.delete(name);
            },
            contains(name) { return classes.has(name); },
        },
        setAttribute(name, value) { attrs[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
        addEventListener(type, fn, capture) {
            (listeners[type] = listeners[type] || []).push({ fn, capture: !!capture });
        },
        click() {
            for (const { fn } of listeners.click || []) fn({ type: 'click', target: el });
        },
        focus() {},
        getBoundingClientRect() {
            return options.rect ? options.rect() : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        },
        get clientWidth() { return options.width ? options.width() : 0; },
        get clientHeight() { return options.height ? options.height() : 0; },
    };
    Object.assign(style, {
        setProperty(key, value) { style['--' + key.replace(/^--/, '')] = String(value); },
        getPropertyValue(key) { return style['--' + key.replace(/^--/, '')] || ''; },
    });
    return el;
}

function createHarness(savedRaw = null, geometry = {}) {
    const geo = { stageW: 744, stageH: 690, stageTop: 101, barBottom: 88, ...geometry };
    const storage = new Map();
    if (savedRaw !== null) storage.set('atasoft_ground_camera_v1', savedRaw);
    const elements = {
        stage: makeElement('stage', {
            width: () => geo.stageW,
            height: () => geo.stageH,
            rect: () => ({ left: 0, top: geo.stageTop, right: geo.stageW, bottom: geo.stageTop + geo.stageH, width: geo.stageW, height: geo.stageH }),
        }),
        chart: makeElement('chart'),
        bar: makeElement('bar', {
            rect: () => ({ left: 0, top: 10, right: geo.stageW, bottom: geo.barBottom, width: geo.stageW, height: geo.barBottom - 10 }),
        }),
        'cam-flip': makeElement('cam-flip'),
        'cam-rot-ccw': makeElement('cam-rot-ccw'),
        'cam-rot-cw': makeElement('cam-rot-cw'),
        'cam-tilt': makeElement('cam-tilt', { value: '0' }),
        'cam-tilt-out': makeElement('cam-tilt-out'),
        'cam-reset': makeElement('cam-reset'),
        'cam-info': makeElement('cam-info'),
    };
    const documentElement = makeElement('html');
    const document = {
        getElementById: (id) => elements[id] || null,
        documentElement,
    };
    const localStorage = {
        getItem: (key) => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => { storage.set(key, String(value)); },
        removeItem: (key) => { storage.delete(key); },
    };
    const window = { addEventListener() {} };
    const sandbox = { document, window, localStorage, console, Math, JSON, Number, Object, isFinite };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(mathSource, sandbox, { filename: 'ground-camera-math.js' });
    vm.runInNewContext(source, sandbox, { filename: 'ground-view-camera.js' });
    return { el: elements, storage, geo, html: documentElement, setTilt(value) {
        elements['cam-tilt'].value = String(value);
        for (const { fn } of elements['cam-tilt'].listeners.input || []) fn({ type: 'input', target: elements['cam-tilt'] });
    } };
}

// 1. Fresh camera: flat, nothing active.
{
    const h = createHarness();
    ok(h.el.stage.classList.contains('gv-camera-active') === false, 'fresh camera should not mark the stage active');
    ok(h.el.chart.style.getPropertyValue('--gv-flip') === '1', 'fresh camera flip should default to 1');
    ok(h.el.chart.style.getPropertyValue('--gv-rot') === '0deg', 'fresh camera rotation should default to 0deg');
    ok(h.el.chart.style.getPropertyValue('--gv-tilt') === '0deg', 'fresh camera tilt should default to 0deg');
    ok(h.el['cam-info'].textContent === 'ROT 0° · TILT 0°', 'fresh camera readout is wrong: ' + h.el['cam-info'].textContent);
}

// 2. FLIP toggles (opposite look) and writes localStorage.
{
    const h = createHarness();
    h.el['cam-flip'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-flip') === '-1', 'FLIP should mirror the chart (--gv-flip=-1)');
    ok(h.el['cam-flip'].getAttribute('aria-pressed') === 'true', 'FLIP should set aria-pressed=true');
    ok(h.el['cam-flip'].classList.contains('is-on'), 'FLIP should show the active button state');
    ok(JSON.parse(h.storage.get('atasoft_ground_camera_v1')).flip === true, 'FLIP should persist flip:true');
    ok(h.el.stage.classList.contains('gv-camera-active'), 'FLIP should activate the camera stage');
    h.el['cam-flip'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-flip') === '1', 'second FLIP should restore --gv-flip=1');
    ok(h.el['cam-flip'].getAttribute('aria-pressed') === 'false', 'second FLIP should set aria-pressed=false');
}

// 3. Rotation is a four-stop cycle in 90 degree steps.
{
    const h = createHarness();
    h.el['cam-rot-cw'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-rot') === '90deg', 'rotate right should produce 90deg');
    h.el['cam-rot-cw'].click();
    h.el['cam-rot-cw'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-rot') === '270deg', 'three right rotations should produce 270deg');
    h.el['cam-rot-cw'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-rot') === '0deg', 'four right rotations should wrap to 0deg');
    h.el['cam-rot-ccw'].click();
    ok(h.el.chart.style.getPropertyValue('--gv-rot') === '270deg', 'rotate left from 0 should produce 270deg');
    ok(JSON.parse(h.storage.get('atasoft_ground_camera_v1')).rot === 270, 'rotation should persist as a number');
}

// 4. Tilt input clamps to 0..60 and snaps to the 5 degree step.
{
    const h = createHarness();
    h.setTilt(999);
    ok(h.el.chart.style.getPropertyValue('--gv-tilt') === '60deg', 'tilt must clamp at 60deg');
    ok(h.el['cam-tilt'].value === '60', 'tilt control should reflect the clamped 60');
    h.setTilt(33);
    ok(h.el.chart.style.getPropertyValue('--gv-tilt') === '35deg', 'tilt should snap 33 to 35deg');
    ok(h.el['cam-tilt-out'].textContent === '35°', 'tilt output should read 35°');
    h.setTilt(-20);
    ok(h.el.chart.style.getPropertyValue('--gv-tilt') === '0deg', 'tilt must clamp at 0deg');
    h.setTilt('not-a-number');
    ok(h.el.chart.style.getPropertyValue('--gv-tilt') === '0deg', 'bad tilt input should fall back to 0deg');
}

// 5. Fit math: rotated 90 + tilt 30 on 744x690 stage.
{
    const h = createHarness();
    h.el['cam-rot-cw'].click();
    h.setTilt(30);
    const expected = Math.min(744 / 690, 690 / 744) * 0.96 * (1 - 30 / 180);
    ok(near(h.el.chart.style.getPropertyValue('--gv-fit'), expected.toFixed(4)), 'fit for rot90+tilt30 is wrong: ' + h.el.chart.style.getPropertyValue('--gv-fit'));
    ok(h.el['cam-info'].textContent === 'ROT 90° · TILT 30°', 'camera readout should show ROT 90° · TILT 30°');
    h.el['cam-reset'].click();
    ok(near(h.el.chart.style.getPropertyValue('--gv-fit'), 1), 'reset should restore fit 1');
    ok(h.el.stage.classList.contains('gv-camera-active') === false, 'reset should clear the active stage');
    ok(JSON.parse(h.storage.get('atasoft_ground_camera_v1')).rot === 0, 'reset should persist a flat camera');
}

// 6. Toolbar wrap: stage top follows the measured toolbar bottom.
{
    const h = createHarness();
    ok(h.html.style.getPropertyValue('--gv-stage-top') === '98px', 'stage top should sit 10px below an 88px toolbar: ' + h.html.style.getPropertyValue('--gv-stage-top'));
    h.geo.barBottom = 134;
    h.el['cam-flip'].click();
    ok(h.html.style.getPropertyValue('--gv-stage-top') === '144px', 'wrapped toolbar should push the stage to 144px: ' + h.html.style.getPropertyValue('--gv-stage-top'));
}

// 7. Persistence across a reload (same localStorage, new page instance).
{
    const first = createHarness();
    first.el['cam-flip'].click();
    first.el['cam-rot-cw'].click();
    first.setTilt(45);
    const saved = first.storage.get('atasoft_ground_camera_v1');
    const second = createHarness(saved);
    ok(second.el.chart.style.getPropertyValue('--gv-flip') === '-1', 'reload should restore flip');
    ok(second.el.chart.style.getPropertyValue('--gv-rot') === '90deg', 'reload should restore rotation');
    ok(second.el.chart.style.getPropertyValue('--gv-tilt') === '45deg', 'reload should restore tilt');
    ok(second.el['cam-flip'].getAttribute('aria-pressed') === 'true', 'reload should restore the FLIP button state');
    ok(second.el.stage.classList.contains('gv-camera-active'), 'reload should restore the active stage');
}

// 8. Bad saved JSON or out-of-range values never break the page.
{
    const h = createHarness('{bad json');
    ok(h.el.chart.style.getPropertyValue('--gv-flip') === '1' && h.el.chart.style.getPropertyValue('--gv-tilt') === '0deg', 'bad saved JSON should fall back to a flat camera');
    const h2 = createHarness(JSON.stringify({ flip: 'yes', tilt: 999, rot: 12345 }));
    ok(h2.el.chart.style.getPropertyValue('--gv-flip') === '1', 'non-boolean saved flip should be ignored');
    ok(h2.el.chart.style.getPropertyValue('--gv-tilt') === '60deg', 'saved tilt should clamp to 60deg');
    ok(h2.el.chart.style.getPropertyValue('--gv-rot') === '0deg' || /^\d+deg$/.test(h2.el.chart.style.getPropertyValue('--gv-rot')), 'saved rotation should normalize to a 90 degree stop');
    const rot = parseInt(h2.el.chart.style.getPropertyValue('--gv-rot'), 10);
    ok(rot % 90 === 0 && rot >= 0 && rot < 360, 'saved rotation should be a normalized 0..270 stop: ' + rot);
}

// 9. Pointer remap under flip + rotation (pan stays in the chart's own axes).
{
    const h = createHarness();
    h.el['cam-flip'].click();
    h.el['cam-rot-cw'].click();
    const capture = h.el.chart.listeners.pointermove || [];
    const remap = capture.find((entry) => entry.capture);
    ok(!!remap, 'camera should register a capture-phase pointermove remap listener');
    ok(!(h.el.chart.listeners.dblclick || []).length, 'chart double-click should not add an unrequested reset gesture');
    if (remap) {
        const ev = { clientX: 372 + 100, clientY: 446, type: 'pointermove' };
        remap.fn(ev);
        const fit = Number(h.el.chart.style.getPropertyValue('--gv-fit')) || 1;
        // dx=100, dy=0; inverse rotate -90 -> rx=0, ry=-100; flip leaves rx=0.
        ok(near(ev.clientX, 372, 0.01), 'remapped clientX should be the stage centre x: ' + ev.clientX);
        ok(near(ev.clientY, 446 - 100 / fit, 0.05), 'remapped clientY should follow the inverse rotation: ' + ev.clientY);
    }
    // Flat camera: listener returns without touching the event.
    const flat = createHarness();
    const flatRemap = (flat.el.chart.listeners.pointermove || []).find((entry) => entry.capture);
    if (flatRemap) {
        const ev = { clientX: 999, clientY: 555 };
        flatRemap.fn(ev);
        ok(ev.clientX === 999 && ev.clientY === 555, 'flat camera must not rewrite pointer coordinates');
    }
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} ground-camera behavior checks)`);
