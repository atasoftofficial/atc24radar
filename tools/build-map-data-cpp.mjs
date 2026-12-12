// ATASOFT: build the native scope's map from the SAME files the website
// draws: public/assets/coast.svg, public/assets/boundaries.svg,
// src/data/minimumAltitudes.js and src/data/fixes.js.
//
// The browser renders these as SVG in map units. The C++ scope must draw the
// same geometry, or the desktop app and the site show different airspace
// lines. This tool flattens every path into plain points (curves sampled) and
// writes desktop/src/map_data.h.
//
//   node tools/build-map-data-cpp.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(file) {
    return fs.readFileSync(path.join(root, file), 'utf8');
}

function num(value) {
    return Number.parseFloat(value);
}

/**
 * Flatten one SVG path's `d` attribute. Supports the commands these two
 * drawings actually use (M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, Z/z) and
 * samples curves so a straight-line renderer still sees the same shape.
 */
function flattenPath(d, curveSteps = 10) {
    const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
    const shapes = [];
    let points = [];
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    let command = '';
    let index = 0;
    let lastCubic = null;
    let lastQuad = null;

    const push = (px, py) => {
        if (!Number.isFinite(px) || !Number.isFinite(py)) return;
        points.push([px, py]);
    };
    const finish = () => {
        if (points.length > 1) shapes.push(points);
        points = [];
    };

    while (index < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[index])) {
            command = tokens[index++];
        }
        if (!command) break;
        const relative = command === command.toLowerCase();
        const upper = command.toUpperCase();
        const take = () => num(tokens[index++]);
        const has = (count) => {
            for (let i = 0; i < count; i++) {
                if (index + i >= tokens.length || /[a-zA-Z]/.test(tokens[index + i])) return false;
            }
            return true;
        };

        if (upper === 'Z') {
            if (points.length) {
                points.push([startX, startY]);
                finish();
            }
            x = startX;
            y = startY;
            command = '';
            continue;
        }

        if (upper === 'M') {
            if (!has(2)) break;
            const nx = take();
            const ny = take();
            x = relative ? x + nx : nx;
            y = relative ? y + ny : ny;
            startX = x;
            startY = y;
            finish();
            push(x, y);
            // Following coordinate pairs are implicit lineto commands.
            command = relative ? 'l' : 'L';
            continue;
        }

        if (upper === 'L') {
            if (!has(2)) break;
            const nx = take();
            const ny = take();
            x = relative ? x + nx : nx;
            y = relative ? y + ny : ny;
            push(x, y);
            continue;
        }

        if (upper === 'H') {
            if (!has(1)) break;
            const nx = take();
            x = relative ? x + nx : nx;
            push(x, y);
            continue;
        }

        if (upper === 'V') {
            if (!has(1)) break;
            const ny = take();
            y = relative ? y + ny : ny;
            push(x, y);
            continue;
        }

        if (upper === 'C') {
            if (!has(6)) break;
            const ox = x, oy = y;
            const cx1 = relative ? x + take() : take();
            const cy1 = relative ? y + take() : take();
            const cx2 = relative ? x + take() : take();
            const cy2 = relative ? y + take() : take();
            const nx = relative ? x + take() : take();
            const ny = relative ? y + take() : take();
            for (let step = 1; step <= curveSteps; step++) {
                const t = step / curveSteps;
                const mt = 1 - t;
                push(
                    mt * mt * mt * ox + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * nx,
                    mt * mt * mt * oy + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * ny,
                );
            }
            lastCubic = [cx2, cy2];
            x = nx;
            y = ny;
            continue;
        }

        if (upper === 'S') {
            if (!has(4)) break;
            const ox = x, oy = y;
            const cx1 = lastCubic ? 2 * x - lastCubic[0] : x;
            const cy1 = lastCubic ? 2 * y - lastCubic[1] : y;
            const cx2 = relative ? x + take() : take();
            const cy2 = relative ? y + take() : take();
            const nx = relative ? x + take() : take();
            const ny = relative ? y + take() : take();
            for (let step = 1; step <= curveSteps; step++) {
                const t = step / curveSteps;
                const mt = 1 - t;
                push(
                    mt * mt * mt * ox + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * nx,
                    mt * mt * mt * oy + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * ny,
                );
            }
            lastCubic = [cx2, cy2];
            x = nx;
            y = ny;
            continue;
        }

        if (upper === 'Q') {
            if (!has(4)) break;
            const ox = x, oy = y;
            const cx = relative ? x + take() : take();
            const cy = relative ? y + take() : take();
            const nx = relative ? x + take() : take();
            const ny = relative ? y + take() : take();
            for (let step = 1; step <= curveSteps; step++) {
                const t = step / curveSteps;
                const mt = 1 - t;
                push(mt * mt * ox + 2 * mt * t * cx + t * t * nx,
                     mt * mt * oy + 2 * mt * t * cy + t * t * ny);
            }
            lastQuad = [cx, cy];
            x = nx;
            y = ny;
            continue;
        }

        if (upper === 'T') {
            if (!has(2)) break;
            const ox = x, oy = y;
            const cx = lastQuad ? 2 * x - lastQuad[0] : x;
            const cy = lastQuad ? 2 * y - lastQuad[1] : y;
            const nx = relative ? x + take() : take();
            const ny = relative ? y + take() : take();
            for (let step = 1; step <= curveSteps; step++) {
                const t = step / curveSteps;
                const mt = 1 - t;
                push(mt * mt * ox + 2 * mt * t * cx + t * t * nx,
                     mt * mt * oy + 2 * mt * t * cy + t * t * ny);
            }
            lastQuad = [cx, cy];
            x = nx;
            y = ny;
            continue;
        }

        // Unknown command (A/a included): skip one token so the parser cannot
        // loop forever on a construct the published assets do not contain.
        index++;
    }
    finish();
    return shapes;
}

function decodeText(value) {
    return value
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .trim();
}

const coastText = read('public/assets/coast.svg');
const coastShapes = [];
for (const match of coastText.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)) {
    for (const shape of flattenPath(match[1])) {
        if (shape.length >= 3) coastShapes.push(shape);
    }
}

const boundaryText = read('public/assets/boundaries.svg');
const boundaryLines = [];
for (const match of boundaryText.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)) {
    const d = match[1];
    // The file carries 87 marker definitions whose whole path is a 9-unit tick
    // at the origin; the published boundary lines are the long polylines.
    if (d.length < 24) continue;
    for (const shape of flattenPath(d)) {
        if (shape.length >= 2) boundaryLines.push(shape);
    }
}

const boundaryLabels = [];
for (const match of boundaryText.matchAll(/<text\b([\s\S]*?)<\/text>/g)) {
    const block = match[1];
    const open = match[0].slice(0, match[0].indexOf('>') + 1);
    const x = num((open.match(/\bx="([^"]+)"/) || [])[1]);
    const y = num((open.match(/\by="([^"]+)"/) || [])[1]);
    const rotate = num((open.match(/rotate\(\s*(-?[\d.]+)/) || [])[1] || 0);
    const size = num((open.match(/font-size:\s*([\d.]+)px/) || [])[1] || 4.2);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const text = decodeText((block.match(/<tspan[^>]*>([\s\S]*?)<\/tspan>/) || [])[1] || '');
    if (!text) continue;
    boundaryLabels.push({ x, y, rotate: Number.isFinite(rotate) ? rotate : 0, size: size || 4.2, text });
}

const minimumModule = await import(pathToFileURL(path.join(root, 'src/data/minimumAltitudes.js')).href);
const minimum = minimumModule.default;

const fixesModule = await import(pathToFileURL(path.join(root, 'src/data/fixes.js')).href);
const fixes = fixesModule.default.map((fix) => ({
    x: fix.x / 33.4 + 20,
    y: fix.y / 33.4 + 12,
    id: fix.identifier,
    type: fix.type,
}));

function f(value) {
    let text = Number(value).toFixed(3).replace(/\.?0+$/, '') || '0';
    // C++ has no `323f` literal: a float suffix needs a decimal point.
    if (!text.includes('.')) text += '.0';
    return text;
}

const out = [];
out.push('// Generated by tools/build-map-data-cpp.mjs - do not hand-edit.');
out.push('// Source: public/assets/coast.svg, public/assets/boundaries.svg,');
out.push('//         src/data/minimumAltitudes.js, src/data/fixes.js.');
out.push('// Coordinates are the website map\'s own world units.');
out.push('#pragma once');
out.push('');
out.push('#include <cstddef>');
out.push('');
out.push('namespace atc {');
out.push('namespace mapdata {');
out.push('');
out.push('struct MapPoint { float x; float y; };');
out.push('struct Shape { const MapPoint* points; int count; };');
out.push('struct Label { float x; float y; float rotate; float size; const char* text; };');
out.push('struct MinimumSector { const MapPoint* points; int count; float labelX; float labelY; int minimum; };');
out.push('struct Fix { float x; float y; const char* id; const char* type; };');
out.push('');

function emitPoints(name, shape) {
    out.push(`const MapPoint ${name}[] = {`);
    let line = '   ';
    for (const [px, py] of shape) {
        const item = ` {${f(px)}f,${f(py)}f},`;
        if (line.length + item.length > 170) {
            out.push(line);
            line = '   ';
        }
        line += item;
    }
    if (line.trim()) out.push(line);
    out.push('};');
}

coastShapes.forEach((shape, i) => emitPoints(`COAST_${i}`, shape));
out.push('');
out.push('const Shape COAST[] = {');
coastShapes.forEach((shape, i) => out.push(`    {COAST_${i}, ${shape.length}},`));
out.push('};');
out.push(`const int COAST_COUNT = ${coastShapes.length};`);
out.push('');

boundaryLines.forEach((shape, i) => emitPoints(`BOUNDARY_${i}`, shape));
out.push('');
out.push('const Shape BOUNDARIES[] = {');
boundaryLines.forEach((shape, i) => out.push(`    {BOUNDARY_${i}, ${shape.length}},`));
out.push('};');
out.push(`const int BOUNDARY_COUNT = ${boundaryLines.length};`);
out.push('');
out.push('const Label BOUNDARY_LABELS[] = {');
for (const label of boundaryLabels) {
    const text = label.text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    out.push(`    {${f(label.x)}f, ${f(label.y)}f, ${f(label.rotate)}f, ${f(label.size)}f, "${text}"},`);
}
out.push('};');
out.push(`const int BOUNDARY_LABEL_COUNT = ${boundaryLabels.length};`);
out.push('');

minimum.forEach((sector, i) => emitPoints(`MINIMUM_${i}`, sector.points));
out.push('');
out.push('const MinimumSector MINIMUM_SECTORS[] = {');
minimum.forEach((sector, i) => {
    out.push(`    {MINIMUM_${i}, ${sector.points.length}, ${f(sector.label.x)}f, ${f(sector.label.y)}f, ${sector.minimum}},`);
});
out.push('};');
out.push(`const int MINIMUM_COUNT = ${minimum.length};`);
out.push('');

out.push('const Fix FIXES[] = {');
for (const fix of fixes) {
    const id = String(fix.id).replace(/"/g, '\\"');
    const type = String(fix.type || 'waypoint').replace(/"/g, '\\"');
    out.push(`    {${f(fix.x)}f, ${f(fix.y)}f, "${id}", "${type}"},`);
}
out.push('};');
out.push(`const int FIX_COUNT = ${fixes.length};`);
out.push('');
out.push('} // namespace mapdata');
out.push('} // namespace atc');
out.push('');

const target = path.join(root, 'desktop/src/map_data.h');
fs.writeFileSync(target, out.join('\n'));

const bbox = coastShapes.flat().reduce((box, [x, y]) => ({
    minX: Math.min(box.minX, x), maxX: Math.max(box.maxX, x),
    minY: Math.min(box.minY, y), maxY: Math.max(box.maxY, y),
}), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });

console.log(`map_data.h: ${coastShapes.length} coast shapes, ${boundaryLines.length} boundary lines, ` +
    `${boundaryLabels.length} boundary labels, ${minimum.length} minimum-altitude sectors, ${fixes.length} fixes`);
console.log(`coast bbox: ${bbox.minX.toFixed(2)}..${bbox.maxX.toFixed(2)} x ${bbox.minY.toFixed(2)}..${bbox.maxY.toFixed(2)} ` +
    `(${fs.statSync(target).size} bytes)`);
