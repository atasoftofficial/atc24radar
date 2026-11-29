#!/usr/bin/env node
/**
 * ATASOFT - ports the web's real aircraft planforms to the native C++ scope.
 *
 * Source of truth is src/data/AircraftShapes.js (the same generated file the
 * browser uses). This tool flattens each SVG path, applies the web symbol's own
 * centre/scale transform, and writes desktop/src/aircraft_shapes.h as filled
 * Direct2D contours plus the model -> shape map. No hand-drawn triangles.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const modulePath = path.join(root, 'src/data/AircraftShapes.js');
const outPath = path.join(root, 'desktop/src/aircraft_shapes.h');

const shapesModule = await import(pathToFileURL(modulePath).href);
const { AIRCRAFT_SHAPES, MODEL_SHAPE, SHAPE_FILL, DEFAULT_SHAPE } = shapesModule;

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi;

/** Flatten the 'd' attributes into subpath polylines. */
function flatten(dList, steps = 9) {
    const polys = [];
    for (const d of dList) {
        const tokens = [...d.matchAll(TOKEN)].map(m => (m[1] !== undefined ? m[1] : parseFloat(m[2])));
        let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, cur = [];
        const num = () => {
            const value = tokens[i++];
            if (typeof value !== 'number') throw new Error(`path: expected number near token ${i}`);
            return value;
        };
        const push = (px, py) => cur.push([px, py]);
        const close = () => { if (cur.length >= 2) polys.push(cur); cur = []; };
        let firstPair = true;
        while (i < tokens.length) {
            const token = tokens[i];
            if (typeof token === 'string') { cmd = token; i++; firstPair = true; }
            else if (cmd === null) throw new Error('path does not start with a command');
            const rel = cmd >= 'a' && cmd <= 'z';
            switch (cmd.toUpperCase()) {
                case 'M':
                    if (firstPair) {
                        close();
                        firstPair = false;
                        x = rel ? x + num() : num();
                        y = rel ? y + num() : num();
                        sx = x; sy = y; push(x, y);
                    } else {
                        x = rel ? x + num() : num();
                        y = rel ? y + num() : num();
                        push(x, y);
                    }
                    break;
                case 'L':
                    x = rel ? x + num() : num();
                    y = rel ? y + num() : num();
                    push(x, y);
                    break;
                case 'H':
                    x = rel ? x + num() : num();
                    push(x, y);
                    break;
                case 'V':
                    y = rel ? y + num() : num();
                    push(x, y);
                    break;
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
                    x = ex; y = ey;
                    break;
                }
                case 'Q': {
                    const cx = rel ? x + num() : num(), cy = rel ? y + num() : num();
                    const ex = rel ? x + num() : num(), ey = rel ? y + num() : num();
                    const x0 = x, y0 = y;
                    for (let s = 1; s <= steps; s++) {
                        const u = s / steps, mu = 1 - u;
                        push(mu * mu * x0 + 2 * mu * u * cx + u * u * ex,
                             mu * mu * y0 + 2 * mu * u * cy + u * u * ey);
                    }
                    x = ex; y = ey;
                    break;
                }
                case 'Z':
                    close();
                    x = sx; y = sy;
                    break;
                default:
                    throw new Error(`unsupported path command "${cmd}"`);
            }
        }
        close();
    }
    return polys;
}

function rotatePoint(x, y, deg) {
    if (!deg) return [x, y];
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [x * c - y * s, x * s + y * c];
}

function parseTransform(value) {
    const translate = /translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/.exec(value);
    const scale = /scale\(\s*(-?[\d.]+)\s*\)/.exec(value);
    const rotate = /rotate\(\s*(-?[\d.]+)\s*\)/.exec(value);
    return {
        tx: translate ? parseFloat(translate[1]) : 0,
        ty: translate ? parseFloat(translate[2]) : 0,
        k: scale ? parseFloat(scale[1]) : 1,
        rot: rotate ? parseFloat(rotate[1]) : 0,
    };
}

const round = (v) => Math.round(v * 1000) / 1000;
const cppFloat = (v) => {
    const text = String(round(v));
    return text.includes('.') ? text + 'f' : text + '.0f';
};
const cppString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const codes = Object.keys(AIRCRAFT_SHAPES).sort();
const usedCodes = new Set(Object.values(MODEL_SHAPE));
const helicopterCodes = new Set(Object.keys(SHAPE_FILL || {}));
const missing = [...usedCodes].filter(code => !AIRCRAFT_SHAPES[code]);
if (missing.length) throw new Error(`model map points at missing shapes: ${missing.join(', ')}`);
if (!AIRCRAFT_SHAPES[DEFAULT_SHAPE]) throw new Error(`default shape ${DEFAULT_SHAPE} is missing`);

const lines = [];
lines.push('// ATASOFT - native aircraft planforms, generated from src/data/AircraftShapes.js.');
lines.push('// Do not edit by hand; run node tools/build-aircraft-shapes-cpp.mjs.');
lines.push('// The browser and the Windows scope therefore draw the same top-view aircraft.');
lines.push('#pragma once');
lines.push('');
lines.push('#include <string>');
lines.push('#include <unordered_map>');
lines.push('');
lines.push('namespace atc::aircraft {');
lines.push('');
lines.push('struct Point { float x; float y; };');
lines.push('struct Contour { const Point* points; int count; };');
lines.push('struct Group { const Contour* contours; int count; };');
lines.push('struct Shape { const char* code; const Group* groups; int groupCount; float span; float length; bool helicopter; };');
lines.push('');

const shapeRecords = [];
let totalPoints = 0;
for (let si = 0; si < codes.length; ++si) {
    const code = codes[si];
    const entry = AIRCRAFT_SHAPES[code];
    const transform = parseTransform(entry.transform);
    const groups = [];
    for (const d of entry.paths) {
        const contours = [];
        for (const poly of flatten([d])) {
            const points = poly.map(([px, py]) => {
                const [rx, ry] = rotatePoint(px, py, transform.rot);
                return [round(transform.tx + transform.k * rx), round(transform.ty + transform.k * ry)];
            });
            if (points.length >= 2) contours.push(points);
        }
        if (contours.length) groups.push(contours);
    }
    if (!groups.length) throw new Error(`${code}: no drawable paths`);
    shapeRecords.push({ code, entry, groups, helicopter: helicopterCodes.has(code) });

    for (let gi = 0; gi < groups.length; ++gi) {
        const contours = groups[gi];
        for (let ci = 0; ci < contours.length; ++ci) {
            const points = contours[ci];
            totalPoints += points.length;
            lines.push(`static const Point p_${si}_${gi}_${ci}[] = {`);
            let row = '';
            for (let pi = 0; pi < points.length; ++pi) {
                row += `{${cppFloat(points[pi][0])},${cppFloat(points[pi][1])}},`;
                if ((pi + 1) % 8 === 0) { lines.push('    ' + row); row = ''; }
            }
            if (row) lines.push('    ' + row);
            lines.push('};');
        }
        lines.push(`static const Contour c_${si}_${gi}[] = {`);
        for (let ci = 0; ci < contours.length; ++ci) {
            lines.push(`    {p_${si}_${gi}_${ci}, ${contours[ci].length}},`);
        }
        lines.push('};');
    }
    lines.push(`static const Group g_${si}[] = {`);
    for (let gi = 0; gi < groups.length; ++gi) {
        lines.push(`    {c_${si}_${gi}, ${groups[gi].length}},`);
    }
    lines.push('};');
    lines.push('');
}

lines.push('static const Shape kShapes[] = {');
for (let si = 0; si < shapeRecords.length; ++si) {
    const { code, entry, groups, helicopter } = shapeRecords[si];
    lines.push(`    {${cppString(code)}, g_${si}, ${groups.length}, ${cppFloat(entry.span)}, ${cppFloat(entry.length)}, ${helicopter ? 'true' : 'false'}},`);
}
lines.push('};');
lines.push('');
lines.push('inline const Shape* find(const std::string& code) {');
lines.push('    for (const Shape& shape : kShapes) if (code == shape.code) return &shape;');
lines.push('    return nullptr;');
lines.push('}');
lines.push('');
lines.push(`inline const Shape* defaultShape() {`);
lines.push(`    static const Shape* shape = find(${cppString(DEFAULT_SHAPE)});`);
lines.push('    return shape;');
lines.push('}');
lines.push('');
lines.push('inline const Shape* forType(const std::string& type) {');
lines.push('    static const std::unordered_map<std::string, const Shape*> models = {');
for (const [model, code] of Object.entries(MODEL_SHAPE)) {
    lines.push(`        {${cppString(model)}, find(${cppString(code)})},`);
}
lines.push('    };');
lines.push('    const auto model = models.find(type);');
lines.push('    if (model != models.end() && model->second) return model->second;');
lines.push('    if (const Shape* exact = find(type)) return exact;');
lines.push('    return defaultShape();');
lines.push('}');
lines.push('');
lines.push('} // namespace atc::aircraft');
lines.push('');

fs.writeFileSync(outPath, lines.join('\n'));
console.log(`wrote ${path.relative(root, outPath)}: ${codes.length} shapes, ${shapeRecords.length} models, ${totalPoints} points, ${(fs.statSync(outPath).size / 1024 / 1024).toFixed(2)} MiB`);
