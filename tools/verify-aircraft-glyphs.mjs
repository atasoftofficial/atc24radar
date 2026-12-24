#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/**
 * ATASOFT - verifies the scope's aircraft symbols: the real top-view drawings
 * in public/assets/aircraft-shapes, the generated module that carries them
 * (src/data/AircraftShapes.js), and the way main.js / plannerScope.js use them.
 *
 * Why this exists: the symbols are artwork plus a generated transform, and
 * every mistake here is invisible until somebody looks at the scope -
 *
 *   1. a type that the feed can report but that resolves to no drawing, so a
 *      whole class of traffic silently falls back to the generic airliner;
 *   2. a drawing that is not nose-up, or not centred, or not scaled to the
 *      span the app places its data block by - the aircraft then points the
 *      wrong way, sits off its own position, or its callsign lands on a wing;
 *   3. a module that no longer matches the artwork it was generated from;
 *   4. the renderer losing the pieces that make the symbol legible (the
 *      counter-scale group, the separate paths, the turning rotor).
 *
 * The check is end-to-end: it re-reads the shipped SVG files, rebuilds the
 * module in check mode (tools/build-aircraft-shapes.mjs --check) to prove it is
 * current, then rasterises the module's own path data in the app's coordinates
 * and probes it (fuselage solid, wings present at the declared span, empty
 * beyond them, nose and tail where they should be).
 *
 *   node tools/verify-aircraft-glyphs.mjs            -> pass/fail
 *   node tools/verify-aircraft-glyphs.mjs --ascii    -> also print every shape
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);

const mainSrc = radarSourceText();
const plannerSrc = read('src/plannerScope.js');
const cssSrc = read('public/style.css');
const iconMapSrc = read('src/data/AircraftIconMap.js');

// ---------------------------------------------------------------------------
// 1. The module, loaded exactly the way the browser gets it
// ---------------------------------------------------------------------------
const moduleSrc = read('src/data/AircraftShapes.js');
const api = new Function(`${moduleSrc.replace(/^export default.*$/m, '').replace(/^export /gm, '')}
    return { AIRCRAFT_SHAPES, MODEL_SHAPE, CATEGORY_SHAPE, DEFAULT_SHAPE, SHAPE_FILL,
             DEFAULT_SHAPE_FILL, shapeForModel, shapeForCategory };`)();
const { AIRCRAFT_SHAPES, MODEL_SHAPE, CATEGORY_SHAPE, DEFAULT_SHAPE, shapeForModel, shapeForCategory } = api;

// ---------------------------------------------------------------------------
// 2. Path parsing + non-zero rasterisation (independent of the build tool)
// ---------------------------------------------------------------------------
const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi;

function flatten(dList, steps = 14) {
    const polys = [];
    for (const d of dList) {
        const t = [...d.matchAll(TOKEN)].map(m => (m[1] !== undefined ? m[1] : parseFloat(m[2])));
        let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, cur = [], first = true;
        const num = () => {
            const v = t[i++];
            if (typeof v !== 'number') throw new Error(`expected a number near token ${i}`);
            return v;
        };
        const push = (px, py) => cur.push([px, py]);
        const close = () => { if (cur.length >= 2) polys.push(cur); cur = []; };
        while (i < t.length) {
            const tok = t[i];
            if (typeof tok === 'string') { cmd = tok; i++; first = true; }
            else if (cmd === null) throw new Error('path does not start with a command');
            const rel = cmd >= 'a' && cmd <= 'z';
            switch (cmd.toUpperCase()) {
                case 'M':
                    if (first) {
                        close(); first = false;
                        x = rel ? x + num() : num(); y = rel ? y + num() : num();
                        sx = x; sy = y; push(x, y);
                    } else {
                        x = rel ? x + num() : num(); y = rel ? y + num() : num(); push(x, y);
                    }
                    break;
                case 'L':
                    x = rel ? x + num() : num(); y = rel ? y + num() : num(); push(x, y); break;
                case 'H': x = rel ? x + num() : num(); push(x, y); break;
                case 'V': y = rel ? y + num() : num(); push(x, y); break;
                case 'C': {
                    const c1x = rel ? x + num() : num(), c1y = rel ? y + num() : num();
                    const c2x = rel ? x + num() : num(), c2y = rel ? y + num() : num();
                    const ex = rel ? x + num() : num(), ey = rel ? y + num() : num();
                    const x0 = x, y0 = y;
                    for (let s = 1; s <= steps; s++) {
                        const u = s / steps, mu = 1 - u;
                        push(mu * mu * mu * x0 + 3 * mu * mu * u * c1x + 3 * mu * u * u * c2x + u * u * u * ex,
                             mu * mu * mu * y0 + 3 * mu * mu * u * c1y + 3 * mu * u * u * c2y + u * u * u * ey);
                    }
                    x = ex; y = ey; break;
                }
                case 'Q': {
                    const cx = rel ? x + num() : num(), cy = rel ? y + num() : num();
                    const ex = rel ? x + num() : num(), ey = rel ? y + num() : num();
                    const x0 = x, y0 = y;
                    for (let s = 1; s <= steps; s++) {
                        const u = s / steps, mu = 1 - u;
                        push(mu * mu * x0 + 2 * mu * u * cx + u * u * ex, mu * mu * y0 + 2 * mu * u * cy + u * u * ey);
                    }
                    x = ex; y = ey; break;
                }
                case 'Z': close(); x = sx; y = sy; break;
                default:
                    throw new Error(`unsupported path command "${cmd}"`);
            }
        }
        close();
    }
    return polys;
}

function windingAt(polys, px, py) {
    let w = 0;
    for (const poly of polys) {
        for (let i = 0; i < poly.length; i++) {
            const [x1, y1] = poly[i];
            const [x2, y2] = poly[(i + 1) % poly.length];
            if (y1 <= py) {
                if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) w++;
            } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
                w--;
            }
        }
    }
    return w;
}

const inside = (polys, x, y) => windingAt(polys, x, y) !== 0;

/** The module's normalisation transform, applied the way SVG applies it:
 *  `translate(tx,ty) scale(s) rotate(a)` maps p -> T + S*R*p. */
function parseTransform(str) {
    let tx = 0, ty = 0, s = 1, a = 0;
    for (const m of str.matchAll(/(translate|scale|rotate)\(([^)]*)\)/g)) {
        const nums = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
        if (m[1] === 'translate') { tx += nums[0]; ty += nums[1] ?? 0; }
        if (m[1] === 'scale') { s *= nums[0]; }
        if (m[1] === 'rotate') { a += nums[0]; }
    }
    const c = Math.cos(a * Math.PI / 180), si = Math.sin(a * Math.PI / 180);
    return (x, y) => [tx + s * (x * c - y * si), ty + s * (x * si + y * c)];
}

// ---------------------------------------------------------------------------
// 3. The module is what the artwork says it is
// ---------------------------------------------------------------------------
// Rebuild in --check mode: it re-measures every shipped SVG and compares the
// result with the module on disk, so a stale export (artwork changed, module
// not regenerated) cannot ship.
try {
    execFileSync(process.execPath, [path.join(here, 'build-aircraft-shapes.mjs'), '--check'], {
        cwd: root, stdio: 'pipe', timeout: 120000,
    });
} catch (err) {
    const out = `${err.stdout || ''}${err.stderr || ''}`.trim();
    fail(`src/data/AircraftShapes.js is stale or the artwork is missing (build --check said: ${out.split('\n').slice(-3).join(' / ')})`);
}

const shapeCodes = Object.keys(AIRCRAFT_SHAPES);
if (shapeCodes.length < 40) fail(`only ${shapeCodes.length} shapes in the module - the type coverage has collapsed`);
if (!AIRCRAFT_SHAPES[DEFAULT_SHAPE]) fail(`DEFAULT_SHAPE "${DEFAULT_SHAPE}" is not in AIRCRAFT_SHAPES`);

// Every shape the module uses must have its single-piece source SVG on disk:
// that artwork ships with the app (and is what the licence credits refer to).
const assetDir = path.join(root, 'public/assets/aircraft-shapes');
for (const code of shapeCodes) {
    const file = path.join(assetDir, `${code}.svg`);
    if (!fs.existsSync(file)) {
        fail(`public/assets/aircraft-shapes/${code}.svg is missing - the shape has no artwork in the app`);
        continue;
    }
    const src = fs.readFileSync(file, 'utf8');
    if (!/<svg/.test(src) || !/<path\b[^>]*\bd=/.test(src)) fail(`${code}.svg is not an SVG with a path`);
    if (/<script|<image|href=/.test(src)) fail(`${code}.svg carries a script, image or external reference`);
}

// ---------------------------------------------------------------------------
// 4. Every type the feed can report resolves to a drawing
// ---------------------------------------------------------------------------
const modelNames = [...new Set([...iconMapSrc.matchAll(/^\s*"([^"]+)":\s*"([^"]+)"/gm)].map(m => m[1]))];
const categories = [...new Set([...iconMapSrc.matchAll(/^\s*"([^"]+)":\s*"([^"]+)"/gm)].map(m => m[2]))];
if (modelNames.length < 50) fail(`only ${modelNames.length} aircraft types parsed from src/data/AircraftIconMap.js - parser drift?`);
if (categories.length < 10) fail(`only ${categories.length} icon categories parsed - parser drift?`);

for (const model of modelNames) {
    const cat = iconMapSrc.match(new RegExp(`"${model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*"([^"]+)"`))[1];
    const shape = shapeForModel(model, cat);
    if (!shape || !AIRCRAFT_SHAPES[shape.code]) fail(`type "${model}" resolves to no drawing`);
    if (!shape.paths || !shape.paths.length) fail(`type "${model}" resolves to a shape with no paths`);
}
for (const cat of categories) {
    const shape = shapeForCategory(cat);
    if (!AIRCRAFT_SHAPES[shape.code]) fail(`category "${cat}" resolves to no drawing`);
}
// The mapping must stay specific: these are the types whose real drawing is in
// the set, so a silent remap to "generic airliner" would be a regression.
const EXPECTED = {
    'Boeing 737': 'B738', 'Boeing 747': 'B744', 'Boeing 777': 'B77W', 'Boeing 787': 'B789',
    'Airbus A320': 'A320', 'Airbus A330': 'A333', 'Airbus A380': 'A388', 'Airbus A350': 'A359',
    'Boeing 767': 'B763', 'Boeing 757': 'B752', 'Boeing 727': 'B722', 'Airbus A220': 'BCS3',
    'Cessna 172': 'C172', 'Cessna Caravan': 'C208', 'Piper PA28181': 'P28A', 'KingAir 260': 'B350',
    'Bombardier Q400': 'DH8D', 'ATR72': 'AT75', 'Bombardier CRJ700': 'CRJ7', 'E190': 'E195',
    'C130 Hercules': 'C130', C17: 'C17', P8: 'P8', 'E-3 Sentry': 'E3CF', 'Douglas MD11': 'MD11',
    UH60: 'H60', 'UH-60': 'H60', H135: 'EC35', Chinook: 'H47', 'Sikorsky S92': 'S61',
    F16: 'F16', F15: 'F15', F22: 'F22', F35: 'F35', 'F/A-18 Super Hornet': 'F18S',
    'Hawk T1': 'HAWK', Gripen: 'SB39', 'Eurofighter Typhoon': 'EUFI',
    'Boeing 707': 'B703', 'Boeing 777 Cargo': 'B77L', DreamLifter: 'BLCF', 'Airbus Beluga': 'A3ST',
    'An 225': 'A225', 'Bombardier Learjet 45': 'LJ35', 'Cirrus Vision': 'SR22', Extra: 'E300',
};
for (const [model, code] of Object.entries(EXPECTED)) {
    if (!modelNames.includes(model)) continue;
    const got = shapeForModel(model, null).code;
    if (got !== code) fail(`type "${model}" should draw the "${code}" drawing, got "${got}"`);
}
if (shapeForModel('Some Aircraft This Build Has Never Seen', null).code !== DEFAULT_SHAPE) {
    fail('an unknown aircraft type did not fall back to the default airliner drawing');
}
if (shapeForCategory('NoSuchCategory').code !== DEFAULT_SHAPE) {
    fail('an unknown icon category did not fall back to the default airliner drawing');
}

// ---------------------------------------------------------------------------
// 5. Geometry: nose-up, centred, sized as declared, and actually drawn
// ---------------------------------------------------------------------------
const ROTARY = new Set(shapeCodes.filter(c => AIRCRAFT_SHAPES[c].rotors));
const symbol = {};   // code -> { polys (app units), bbox, bands }
for (const code of shapeCodes) {
    const s = AIRCRAFT_SHAPES[code];
    if (!Array.isArray(s.paths)) { fail(`shape "${code}" has no paths array`); continue; }
    if (!(s.span > 0) || !(s.length > 0)) fail(`shape "${code}" has no usable span/length`);
    let polys;
    try {
        polys = flatten(s.paths);
    } catch (err) {
        fail(`shape "${code}" path does not parse: ${err.message}`);
        continue;
    }
    if (!polys.length) { fail(`shape "${code}" produced no geometry`); continue; }
    const tf = parseTransform(s.transform || '');
    const mapped = polys.map(poly => poly.map(([x, y]) => tf(x, y)));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const rows = new Map();
    for (const poly of mapped) for (const [x, y] of poly) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        const key = Math.round(y * 4) / 4;
        const row = rows.get(key);
        if (!row) rows.set(key, [x, x]); else { if (x < row[0]) row[0] = x; if (x > row[1]) row[1] = x; }
    }
    const w = maxX - minX, h = maxY - minY;
    if (Math.abs(w / 2 - s.span) > 0.06) {
        fail(`shape "${code}" declares span ${s.span} but its drawing is ${(w / 2).toFixed(2)} wide - the data block would be placed wrongly`);
    }
    if (Math.abs(h - s.length) > 0.06) {
        fail(`shape "${code}" declares length ${s.length} but its drawing is ${h.toFixed(2)} long`);
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    if (Math.abs(cx) > 0.25 || Math.abs(cy) > 0.25) {
        fail(`shape "${code}" is not centred on its own position (centre ${cx.toFixed(2)}, ${cy.toFixed(2)}) - it would be drawn off the aircraft`);
    }
    if (!(s.length > s.span * 0.5)) fail(`shape "${code}" is implausibly squat (${s.length} long, ${s.span} half-span)`);

    // The drawings are outline traces, so a genuinely narrow part of an
    // aircraft (a Cessna's tail cone, a fighter's nose) is filled only within a
    // hairline of the centreline. Probing a small window instead of one exact
    // pixel keeps the check about "is the aircraft there" rather than about
    // sampling a sub-hairline sliver; the window is ~2% of the symbol's width.
    // A small grid, not four axis probes: these drawings trace the LEFT and
    // RIGHT halves of a fuselage separately, so the exact centreline is often a
    // one-hairline gap with solid aircraft on both sides of it.
    const near = (x, y, tol = 0.45) => {
        for (let i = -2; i <= 2; i++) {
            for (let j = -2; j <= 2; j++) {
                if (inside(mapped, x + (i * tol) / 2, y + (j * tol) / 2)) return true;
            }
        }
        return false;
    };

    // Fuselage: an airframe along the centreline, nose end to tail end. The
    // nose station is -38% rather than the very tip: a drawing's front is a
    // narrow cowling (or, on a fighter, a pitot boom), and the point of this
    // probe is "the aircraft has a body", not "its tip is 3 px wide".
    // A rotary drawing's "nose" is a cabin the rotor already reaches past, so it
    // gets its own stations (the cabin, the boom and the tail).
    const stations = ROTARY.has(code) ? [-0.3, -0.1, 0.1, 0.3] : [-0.38, -0.2, 0, 0.2, 0.4];
    for (const t of stations) {
        if (!near(0, t * s.length, 0.8)) fail(`shape "${code}" has no airframe at ${(t * 100).toFixed(0)}% of its length`);
    }
    // Beyond the nose and behind the tail must be empty, or the nose is a needle
    // sticking out past its own aircraft.
    if (near(0, -0.5 * s.length - 0.8, 0.3)) fail(`shape "${code}" is filled ahead of its nose`);
    if (near(0, 0.5 * s.length + 0.8, 0.3)) fail(`shape "${code}" is filled behind its tail`);

    // Wings: the declared half-span has to be real wing (or rotor), not a
    // bounding box stretched by one stray point. Count filled samples in the
    // outer 15% of each side and require some, on both sides - that tolerates a
    // raked tip or a swept edge while still failing a shape whose span is a
    // bounding-box artefact.
    let widest = { y: 0, w: 0 };
    for (const [y, [a, b]] of rows) if (b - a > widest.w) widest = { y, w: b - a };
    let leftTips = 0, rightTips = 0;
    const stepX = Math.max(0.08, s.span / 34), stepY = Math.max(0.08, s.length / 90);
    for (let y = -s.length / 2; y <= s.length / 2; y += stepY) {
        for (let x = s.span * 0.85; x <= s.span; x += stepX) {
            if (inside(mapped, x, y)) rightTips++;
            if (inside(mapped, -x, y)) leftTips++;
        }
    }
    if (rightTips < 3) fail(`shape "${code}" has no filled area near its declared half-span (right side)`);
    if (leftTips < 3) fail(`shape "${code}" has no filled area near its declared half-span (left side)`);
    // A fixed-wing planform fills its span along a row (the wings); a rotor
    // crosses its disc at 45 degrees, so no single row is that wide and the
    // rotor check below covers rotary shapes instead.
    if (!ROTARY.has(code) && !(widest.w > s.span * 1.4)) {
        fail(`shape "${code}" is never as wide as its own wingspan (widest row ${widest.w.toFixed(2)} against a ${(s.span * 2).toFixed(2)} span)`);
    }

    symbol[code] = { mapped, w, h, widest };
}

// Nose-up: the nose end is the narrow end. Checked on the fixed-wing drawings
// where that is unambiguous (a helicopter's widest rows are its rotor blades,
// which reach over the cabin; a U-2's wings are ahead of its own nose).
const NOSE_UP = ['B738', 'B752', 'B763', 'B77W', 'B744', 'B789', 'A320', 'A333', 'A343', 'A359', 'A388',
    'B722', 'B703', 'B712', 'BCS3', 'C172', 'C208', 'P28A', 'PC6T', 'ST75', 'DH8D', 'AT75', 'C130',
    'C17', 'F16', 'F15', 'F22', 'F35', 'F18S', 'MD11', 'DC10', 'LJ35', 'B350', 'DA42', 'SR22', 'E300'];
for (const code of NOSE_UP) {
    const s = AIRCRAFT_SHAPES[code];
    const g = symbol[code];
    if (!g) continue;
    const topBand = -0.5 * s.length + 0.12 * s.length;
    const noseRowWidth = (() => {
        let minX = Infinity, maxX = -Infinity;
        for (const poly of g.mapped) for (const [x, y] of poly) {
            if (y <= topBand) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
        }
        return Number.isFinite(minX) ? maxX - minX : 0;
    })();
    if (!(noseRowWidth < g.widest.w * 0.62)) {
        fail(`shape "${code}" does not look nose-up: the nose band is ${noseRowWidth.toFixed(1)} wide against a ${g.widest.w.toFixed(1)} wing span`);
    }
}

// Rotary: the turning blades need a hub that sits on the rotor and a radius
// that matches the drawn disc.
for (const code of ROTARY) {
    const s = AIRCRAFT_SHAPES[code];
    const g = symbol[code];
    if (!g) continue;
    if (!Array.isArray(s.rotors) || !s.rotors.length) { fail(`rotary shape "${code}" has no rotors`); continue; }
    for (const hub of s.rotors) {
        if (!Number.isFinite(hub.x) || !Number.isFinite(hub.y) || !(hub.radius > 0)) {
            fail(`rotary shape "${code}" has a rotor without a hub or radius`);
            continue;
        }
        if (Math.abs(hub.x) > s.span * 0.45) fail(`rotary shape "${code}" rotor hub sits ${hub.x} off the centreline`);
        if (Math.abs(hub.y) > s.length * 0.5) fail(`rotary shape "${code}" rotor hub sits outside the aircraft`);
        if (!(hub.radius > s.span * 0.35 && hub.radius < s.span * 1.35)) {
            fail(`rotary shape "${code}" rotor radius ${hub.radius} does not match its half-span ${s.span}`);
        }
    }
    if (s.rotors.length > 2) fail(`rotary shape "${code}" declares ${s.rotors.length} rotors`);
}

// Every drawing must be a different aircraft: two types sharing one path array
// means one of them silently draws the wrong aircraft.
const seen = new Map();
for (const code of shapeCodes) {
    const key = (AIRCRAFT_SHAPES[code].paths || []).join('|');
    if (seen.has(key)) warn(`"${code}" and "${seen.get(key)}" use the same drawing (a deliberate stand-in?)`);
    else seen.set(key, code);
}

// ---------------------------------------------------------------------------
// 6. Wiring: the app must actually draw them, and keep them legible
// ---------------------------------------------------------------------------
if (!/from\s+['"]\.\.\/src\/data\/AircraftShapes\.js/.test(mainSrc)) {
    fail('src/main.js does not import src/data/AircraftShapes.js');
}
if (!/shapeForModel\(/.test(mainSrc)) fail('src/main.js does not call shapeForModel()');
if (/AircraftGlyphs|glyphForModel|glyphForCategory/.test(mainSrc)) {
    fail('src/main.js still refers to the old hand-drawn glyph module');
}
if (!/symbol\.paths/.test(mainSrc)) fail('src/main.js does not draw the drawing\'s separate paths');
if (!/dataset\.shape/.test(mainSrc)) fail('src/main.js does not record which drawing a symbol uses');
if (!/aircraft-symbol-scale/.test(mainSrc)) fail('src/main.js has no counter-scale group for the symbol');
// Both wheel handlers (radar + ground) must keep the symbol at a constant
// on-screen size, on the counter-scale group.
const scaleHandlers = [...mainSrc.matchAll(/querySelectorAll\('\.aircraft-symbol-scale'\)/g)].length;
if (scaleHandlers < 2) fail(`only ${scaleHandlers} zoom handler(s) rescale the symbol - one view would grow its aircraft`);
if (!/animateTransform/.test(mainSrc)) fail('src/main.js does not animate a rotor (animateTransform missing)');
if (!/rotor-blade/.test(mainSrc) || !/rotor-disc/.test(mainSrc)) fail('src/main.js does not draw the turning rotor');
for (const cls of ['.rotor-disc', '.rotor-blade']) {
    if (!cssSrc.includes(cls)) fail(`public/style.css does not style ${cls} - the rotor would be a solid blot`);
}
if (!/\.aircraft-symbol\b/.test(cssSrc)) warn('public/style.css has no .aircraft-symbol rule');

const glyphScale = mainSrc.match(/RADAR_GLYPH_SCALE\s*=\s*([\d.]+)/);
if (!glyphScale) fail('src/main.js has no RADAR_GLYPH_SCALE');
else {
    const scale = parseFloat(glyphScale[1]);
    if (!(scale >= 0.7)) fail(`RADAR_GLYPH_SCALE is ${scale}: the symbols would be too small to identify`);
    if (scale > 1.3) fail(`RADAR_GLYPH_SCALE is ${scale}: the symbol would outgrow its own data block`);
}
const offsetMatch = mainSrc.match(/RADAR_LABEL_OFFSET\s*=\s*([\d.]+)/);
const clearanceMatch = mainSrc.match(/RADAR_LABEL_CLEARANCE\s*=\s*([\d.]+)/);
if (!offsetMatch || !clearanceMatch) fail('src/main.js is missing RADAR_LABEL_OFFSET / RADAR_LABEL_CLEARANCE');
else if (!/group\.dataset\.radarLabelOffset/.test(mainSrc)) {
    fail('src/main.js does not derive a per-drawing data-block offset');
}

if (!/shapeForModel\(/.test(plannerSrc)) fail('src/plannerScope.js does not use the same drawings');
if (/glyphForCategory|AircraftGlyphs/.test(plannerSrc)) fail('src/plannerScope.js still refers to the old glyph module');

// The `?v=` on the import is what stops a returning browser from keeping
// yesterday's drawings. Both views import the same module, so a version bumped
// in one file and not the other leaves half the app drawing stale artwork -
// and the rebuilt module ships under a version that is already cached.
const shapeVersion = (src) => {
    const m = src.match(/AircraftShapes\.js\?v=([\w.]+)/);
    return m ? m[1] : null;
};
const mainVersion = shapeVersion(mainSrc);
const plannerVersion = shapeVersion(plannerSrc);
if (mainVersion === null) fail('src/main.js imports AircraftShapes.js without a ?v= cache-bust');
if (plannerVersion === null) fail('src/plannerScope.js imports AircraftShapes.js without a ?v= cache-bust');
if (mainVersion !== null && plannerVersion !== null && mainVersion !== plannerVersion) {
    fail(`the drawings are cache-busted as ?v=${mainVersion} in main.js and ?v=${plannerVersion} in plannerScope.js`);
}
if (mainVersion !== null && !new RegExp(`AircraftShapes\\.js\\?v=${mainVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*bump`, 'i').test(mainSrc)) {
    warn('src/main.js no longer says to bump the ?v= when the drawings change');
}

// The artwork credits: GPL-3.0 requires attribution, and the project ships an
// ATTRIBUTION.md for exactly this.
let attribution = '';
try { attribution = fs.readFileSync(path.join(root, 'ATTRIBUTION.md'), 'utf8'); } catch { /* checked below */ }
if (!/AircraftShapesSVG|RexKramer/.test(attribution)) {
    fail('ATTRIBUTION.md does not credit the AircraftShapesSVG artwork (the set is GPL-3.0)');
}

// ---------------------------------------------------------------------------
// 7. Optional ASCII view
// ---------------------------------------------------------------------------
if (process.argv.includes('--ascii')) {
    for (const code of shapeCodes.sort()) {
        const g = symbol[code];
        if (!g) continue;
        const cols = 56, rows = 26;
        const px = (g.w * 1.06) / cols, py = (g.h * 1.06) / rows;
        let art = '';
        for (let r = 0; r < rows; r++) {
            let line = '';
            for (let c = 0; c < cols; c++) {
                const x = -g.w * 0.53 + (c + 0.5) * px;
                const y = -g.h * 0.53 + (r + 0.5) * py;
                line += inside(g.mapped, x, y) ? '#' : '.';
            }
            art += line + '\n';
        }
        console.log(`\n=== ${code}  ${(g.w).toFixed(1)} x ${(g.h).toFixed(1)} units ===\n${art}`);
    }
}

// ---------------------------------------------------------------------------
// 8. Report
// ---------------------------------------------------------------------------
console.log(`aircraft shapes: ${shapeCodes.length} drawings, ${modelNames.length} feed types, ${categories.length} categories`);
console.log(`  ${ROTARY.size} rotary drawings with turning rotors`);
if (warnings.length) {
    console.log(`\nnote (${warnings.length}):`);
    for (const w of warnings) console.log(`  - ${w}`);
}
if (failures.length) {
    console.error(`\nFAIL (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
}
console.log('PASS: every feed type resolves to a real, nose-up, correctly sized aircraft drawing,'
    + ' the module matches the shipped artwork, and the app draws it with a turning rotor.');
