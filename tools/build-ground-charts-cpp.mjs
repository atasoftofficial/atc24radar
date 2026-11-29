// Generates desktop/src/ground_chart_data.h from the website's own ground
// charts (public/assets/maps/<ICAO>/GROUND.svg). The native scope draws these
// as cached Direct2D geometry in world units, so the pavement is part of the
// radar instead of a separate panel or a downloaded bitmap.
//
// The SVGs are hand-drawn in Inkscape and use only M/L/H/V/C/Z paths (plus
// circles, rectangles and text), all in the same world coordinate system as
// coast.svg. Transforms are applied here, and ChartOffsets.js is applied on
// top, exactly like chartOffsetTransform() in src/main.js.
//
// Run from the repository root:
//   node tools/build-ground-charts-cpp.mjs

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mapsDir = join(root, 'public', 'assets', 'maps');
const outFile = join(root, 'desktop', 'src', 'ground_chart_data.h');

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function multiply(m, n) {
    return {
        a: m.a * n.a + m.c * n.b,
        b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d,
        d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e,
        f: m.b * n.e + m.d * n.f + m.f,
    };
}

function apply(m, x, y) {
    return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

function numberList(value) {
    return (String(value || '').match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [])
        .map(Number)
        .filter(Number.isFinite);
}

function parseTransform(value) {
    let m = IDENTITY;
    if (!value) return m;
    for (const match of String(value).matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
        const name = match[1].toLowerCase();
        const v = numberList(match[2]);
        let t = IDENTITY;
        if (name === 'translate') {
            t = { ...IDENTITY, e: v[0] || 0, f: v.length > 1 ? v[1] : 0 };
        } else if (name === 'scale') {
            const sx = v.length ? v[0] : 1;
            const sy = v.length > 1 ? v[1] : sx;
            t = { ...IDENTITY, a: sx, d: sy };
        } else if (name === 'rotate') {
            const deg = v[0] || 0;
            const rad = (deg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            t = { ...IDENTITY, a: cos, b: sin, c: -sin, d: cos };
            if (v.length >= 3) {
                const cx = v[1];
                const cy = v[2];
                t = multiply(
                    multiply({ ...IDENTITY, e: cx, f: cy }, t),
                    { ...IDENTITY, e: -cx, f: -cy },
                );
            }
        } else if (name === 'matrix' && v.length >= 6) {
            t = { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] };
        }
        m = multiply(m, t);
    }
    return m;
}

function attributes(text) {
    const result = {};
    for (const match of String(text || '').matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*"([^"]*)"/g)) {
        result[match[1]] = match[2];
    }
    return result;
}

function styleValue(attrs, property) {
    const style = String(attrs.style || '');
    const match = style.match(new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*([^;]+)', 'i'));
    return match ? match[1].trim() : (attrs[property] || '');
}

function layerFill(label) {
    const value = String(label || '').toLowerCase();
    if (value.includes('runway') || value.includes('building')) return 2;
    if (value.includes('taxiways / ramps') || value.includes('taxiways/ramps')) return 1;
    return 0;
}

function isHidden(attrs) {
    return String(styleValue(attrs, 'display')).toLowerCase() === 'none';
}

function pushPoint(points, point) {
    const last = points[points.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.002 && Math.abs(last.y - point.y) < 0.002) return;
    points.push(point);
}

// One SVG path -> one or more subpaths. The charts use absolute/relative
// moves, lines, horizontal/vertical lines and cubic curves; anything else is
// left alone rather than inventing geometry.
function parsePath(d, matrix) {
    const tokens = String(d || '').match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const subpaths = [];
    let current = null;
    let command = '';
    let index = 0;
    let x = 0;
    let y = 0;
    let startX = 0;
    let startY = 0;
    let lastCubicX = 0;
    let lastCubicY = 0;
    let hasCubic = false;

    const begin = (px, py) => {
        if (current && current.points.length) subpaths.push(current);
        current = { points: [], closed: false };
        pushPoint(current.points, apply(matrix, px, py));
    };
    const line = (px, py) => {
        if (!current) begin(px, py);
        else pushPoint(current.points, apply(matrix, px, py));
    };
    const next = () => {
        while (index < tokens.length && /^[A-Za-z]$/.test(tokens[index])) index += 1;
        return Number(tokens[index++]);
    };
    const hasNumber = () => index < tokens.length && !/^[A-Za-z]$/.test(tokens[index]);

    while (index < tokens.length) {
        if (/^[A-Za-z]$/.test(tokens[index])) {
            command = tokens[index++];
            if (command === 'Z' || command === 'z') {
                if (current) {
                    pushPoint(current.points, apply(matrix, startX, startY));
                    current.closed = true;
                    subpaths.push(current);
                    current = null;
                }
                x = startX;
                y = startY;
                continue;
            }
            if (command === 'M' || command === 'm') {
                const relative = command === 'm';
                const px = Number(tokens[index++]);
                const py = Number(tokens[index++]);
                if (!Number.isFinite(px) || !Number.isFinite(py)) break;
                if (relative) {
                    x += px;
                    y += py;
                } else {
                    x = px;
                    y = py;
                }
                startX = x;
                startY = y;
                begin(x, y);
                command = relative ? 'l' : 'L';
                continue;
            }
            if (!hasNumber()) continue;
        } else if (!command) {
            index += 1;
            continue;
        }

        const relative = command === command.toLowerCase();
        const upper = command.toUpperCase();
        if (upper === 'L') {
            const px = next();
            const py = next();
            if (!Number.isFinite(px) || !Number.isFinite(py)) break;
            if (relative) { x += px; y += py; } else { x = px; y = py; }
            line(x, y);
        } else if (upper === 'H') {
            const px = next();
            if (!Number.isFinite(px)) break;
            if (relative) x += px; else x = px;
            line(x, y);
        } else if (upper === 'V') {
            const py = next();
            if (!Number.isFinite(py)) break;
            if (relative) y += py; else y = py;
            line(x, y);
        } else if (upper === 'C') {
            const x1 = next();
            const y1 = next();
            const x2 = next();
            const y2 = next();
            const x3 = next();
            const y3 = next();
            if (![x1, y1, x2, y2, x3, y3].every(Number.isFinite)) break;
            const ox = x;
            const oy = y;
            const c1x = relative ? ox + x1 : x1;
            const c1y = relative ? oy + y1 : y1;
            const c2x = relative ? ox + x2 : x2;
            const c2y = relative ? oy + y2 : y2;
            const ex = relative ? ox + x3 : x3;
            const ey = relative ? oy + y3 : y3;
            for (let step = 1; step <= 8; step += 1) {
                const t = step / 8;
                const u = 1 - t;
                const px = u * u * u * ox + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex;
                const py = u * u * u * oy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey;
                line(px, py);
            }
            x = ex;
            y = ey;
            lastCubicX = c2x;
            lastCubicY = c2y;
            hasCubic = true;
            command = relative ? 'c' : 'C';
        } else {
            // Unsupported command: move to the next command token.
            while (hasNumber()) index += 1;
        }
    }
    if (current && current.points.length) subpaths.push(current);
    return subpaths.filter(path => path.points.length >= 2);
}

const offsets = {};
const offsetFile = join(root, 'src', 'data', 'ChartOffsets.js');
if (existsSync(offsetFile)) {
    const text = readFileSync(offsetFile, 'utf8');
    for (const match of text.matchAll(/"([A-Z0-9]{4})"\s*:\s*\{[^}]*?x\s*:\s*(-?[\d.]+)[^}]*?y\s*:\s*(-?[\d.]+)/g)) {
        offsets[match[1]] = { x: Number(match[2]), y: Number(match[3]) };
    }
}

const charts = [];
for (const icao of readdirSync(mapsDir).sort()) {
    const file = join(mapsDir, icao, 'GROUND.svg');
    if (!existsSync(file)) continue;
    const svg = readFileSync(file, 'utf8');
    const chartOffset = offsets[icao] || { x: 0, y: 0 };
    const chartShift = { ...IDENTITY, e: chartOffset.x, f: chartOffset.y };

    const stack = [{ matrix: chartShift, label: '', hidden: false }];
    const paths = [];
    const labels = [];
    let currentText = null;
    let inDefs = false;
    let textDepth = 0;

    const tokenRe = /<\/?([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g;
    let match;
    let lastEnd = 0;
    while ((match = tokenRe.exec(svg)) !== null) {
        const gap = svg.slice(lastEnd, match.index);
        lastEnd = tokenRe.lastIndex;
        if (!inDefs && currentText) currentText.text += gap;
        const closing = match[0].startsWith('</');
        const name = match[1];
        const rawAttrs = match[2] || '';
        const selfClosing = match[3] === '/';
        if (name === 'defs' || name === 'metadata' || name === 'marker') {
            if (!closing && !selfClosing) inDefs = true;
            if (closing && name === 'defs') inDefs = false;
            continue;
        }
        if (inDefs) continue;
        if (closing) {
            if (name === 'g' || name === 'svg') {
                if (stack.length > 1) stack.pop();
            } else if (name === 'text') {
                if (currentText) {
                    const content = currentText.text.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
                    if (content) {
                        const point = apply(currentText.matrix, currentText.x, currentText.y);
                        const rotation = (Math.atan2(currentText.matrix.b, currentText.matrix.a) * 180) / Math.PI;
                        labels.push({
                            x: point.x,
                            y: point.y,
                            rotate: rotation,
                            center: currentText.center,
                            text: content,
                        });
                    }
                }
                currentText = null;
                textDepth = Math.max(0, textDepth - 1);
            }
            continue;
        }
        if (name === 'g' || name === 'svg') {
            const attrs = attributes(rawAttrs);
            const parent = stack[stack.length - 1];
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            const label = attrs['inkscape:label'] || attrs.label || parent.label || '';
            stack.push({ matrix, label, hidden: parent.hidden || isHidden(attrs) });
            continue;
        }
        const parent = stack[stack.length - 1];
        if (parent.hidden) continue;
        if (name === 'text') {
            textDepth += 1;
            const attrs = attributes(rawAttrs);
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            currentText = {
                x: Number(attrs.x || 0),
                y: Number(attrs.y || 0),
                matrix,
                center: String(styleValue(attrs, 'text-anchor')).toLowerCase() === 'middle',
                text: '',
            };
            continue;
        }
        if (name === 'tspan') {
            const attrs = attributes(rawAttrs);
            if (currentText && attrs.x !== undefined && attrs.y !== undefined) {
                currentText.x = Number(attrs.x);
                currentText.y = Number(attrs.y);
            }
            continue;
        }
        if (name === 'path') {
            const attrs = attributes(rawAttrs);
            if (isHidden(attrs)) continue;
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            const fill = layerFill(parent.label);
            for (const subpath of parsePath(attrs.d, matrix)) {
                paths.push({ points: subpath.points, closed: subpath.closed, fill });
            }
        } else if (name === 'circle') {
            const attrs = attributes(rawAttrs);
            if (isHidden(attrs)) continue;
            const cx = Number(attrs.cx || 0);
            const cy = Number(attrs.cy || 0);
            const r = Number(attrs.r || 0);
            if (!(r > 0)) continue;
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            const points = [];
            for (let i = 0; i < 24; i += 1) {
                const angle = (i / 24) * Math.PI * 2;
                points.push(apply(matrix, cx + Math.cos(angle) * r, cy + Math.sin(angle) * r));
            }
            paths.push({ points, closed: true, fill: layerFill(parent.label) });
        } else if (name === 'rect') {
            const attrs = attributes(rawAttrs);
            if (isHidden(attrs)) continue;
            const x = Number(attrs.x || 0);
            const y = Number(attrs.y || 0);
            const w = Number(attrs.width || 0);
            const h = Number(attrs.height || 0);
            if (!(w > 0 && h > 0)) continue;
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            const points = [
                apply(matrix, x, y),
                apply(matrix, x + w, y),
                apply(matrix, x + w, y + h),
                apply(matrix, x, y + h),
            ];
            paths.push({ points, closed: true, fill: layerFill(parent.label) });
        } else if (name === 'line' || name === 'polyline' || name === 'polygon') {
            const attrs = attributes(rawAttrs);
            if (isHidden(attrs)) continue;
            const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
            let points = [];
            if (name === 'line') {
                points = [
                    apply(matrix, Number(attrs.x1 || 0), Number(attrs.y1 || 0)),
                    apply(matrix, Number(attrs.x2 || 0), Number(attrs.y2 || 0)),
                ];
            } else {
                const numbers = numberList(attrs.points);
                for (let i = 0; i + 1 < numbers.length; i += 2) {
                    points.push(apply(matrix, numbers[i], numbers[i + 1]));
                }
            }
            if (points.length >= 2) paths.push({ points, closed: name === 'polygon', fill: layerFill(parent.label) });
        }
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const path of paths) {
        for (const point of path.points) {
            minX = Math.min(minX, point.x);
            minY = Math.min(minY, point.y);
            maxX = Math.max(maxX, point.x);
            maxY = Math.max(maxY, point.y);
        }
    }
    for (const label of labels) {
        minX = Math.min(minX, label.x);
        minY = Math.min(minY, label.y);
        maxX = Math.max(maxX, label.x);
        maxY = Math.max(maxY, label.y);
    }
    if (!paths.length) continue;
    charts.push({ icao, paths, labels, minX, minY, maxX, maxY });
}

function f(value) {
    return Number(value).toFixed(2).replace(/\.00$/, '.0');
}

function escape(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const lines = [];
lines.push('// Generated by tools/build-ground-charts-cpp.mjs - do not edit by hand.');
lines.push('// Source: public/assets/maps/<ICAO>/GROUND.svg + src/data/ChartOffsets.js.');
lines.push('// Coordinates are the website map\'s own world units.');
lines.push('#pragma once');
lines.push('');
lines.push('#include <cstdint>');
lines.push('#include <string>');
lines.push('');
lines.push('namespace atc {');
lines.push('namespace grounddata {');
lines.push('');
lines.push('struct GroundPoint { float x; float y; };');
lines.push('// flags: 1 = closed, 2 = pavement fill, 4 = ramp/taxiway fill.');
lines.push('struct GroundPath { const GroundPoint* points; int count; std::uint8_t flags; };');
lines.push('struct GroundLabel { float x; float y; float rotate; const char* text; bool centered; };');
lines.push('struct GroundChart {');
lines.push('    const char* icao;');
lines.push('    const GroundPath* paths;');
lines.push('    int pathCount;');
lines.push('    const GroundLabel* labels;');
lines.push('    int labelCount;');
lines.push('    float minX, minY, maxX, maxY;');
lines.push('};');
lines.push('');

charts.forEach((chart, chartIndex) => {
    chart.paths.forEach((path, pathIndex) => {
        const name = `CHART_${chartIndex}_PATH_${pathIndex}`;
        lines.push(`static const GroundPoint ${name}[] = {`);
        let row = '   ';
        for (const point of path.points) {
            row += ` {${f(point.x)}f,${f(point.y)}f},`;
            if (row.length > 160) {
                lines.push(row);
                row = '   ';
            }
        }
        if (row.trim()) lines.push(row);
        lines.push('};');
    });
    lines.push(`static const GroundPath CHART_${chartIndex}_PATHS[] = {`);
    chart.paths.forEach((path, pathIndex) => {
        const flags = (path.closed ? 1 : 0) | (path.fill === 2 ? 2 : path.fill === 1 ? 4 : 0);
        lines.push(`    {CHART_${chartIndex}_PATH_${pathIndex}, ${path.points.length}, ${flags}},`);
    });
    lines.push('};');
    if (chart.labels.length) {
        lines.push(`static const GroundLabel CHART_${chartIndex}_LABELS[] = {`);
        for (const label of chart.labels) {
            lines.push(`    {${f(label.x)}f, ${f(label.y)}f, ${f(label.rotate)}f, "${escape(label.text)}", ${label.center ? 'true' : 'false'}},`);
        }
        lines.push('};');
    }
    lines.push('');
});

lines.push('constexpr GroundChart CHARTS[] = {');
charts.forEach((chart, chartIndex) => {
    const labels = chart.labels.length ? `CHART_${chartIndex}_LABELS` : 'nullptr';
    lines.push(`    {"${chart.icao}", CHART_${chartIndex}_PATHS, ${chart.paths.length}, ${labels}, ${chart.labels.length}, ` +
        `${f(chart.minX)}f, ${f(chart.minY)}f, ${f(chart.maxX)}f, ${f(chart.maxY)}f},`);
});
lines.push('};');
lines.push('constexpr int CHART_COUNT = (int)(sizeof(CHARTS) / sizeof(CHARTS[0]));');
lines.push('');
lines.push('inline const GroundChart* findChart(const std::string& icao) {');
lines.push('    for (int i = 0; i < CHART_COUNT; ++i) {');
lines.push('        if (icao == CHARTS[i].icao) return &CHARTS[i];');
lines.push('    }');
lines.push('    return nullptr;');
lines.push('}');
lines.push('');
lines.push('} // namespace grounddata');
lines.push('} // namespace atc');
lines.push('');

writeFileSync(outFile, lines.join('\n'));

// A small visual check the generator itself can produce: one SVG per field,
// cropped to its own drawing. It is never shipped and never loaded by the app.
if (process.argv.includes('--preview')) {
    const previewDir = join(root, 'desktop', 'build');
    for (const chart of charts) {
        const pad = Math.max(2, Math.max(chart.maxX - chart.minX, chart.maxY - chart.minY) * 0.08);
        let body = '';
        for (const path of chart.paths) {
            const d = path.points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ') + (path.closed ? ' Z' : '');
            const fill = path.fill === 2 ? '#1b2330' : path.fill === 1 ? '#202b38' : 'none';
            body += `<path d="${d}" fill="${fill}" stroke="#8496ad" stroke-width="0.4"/>`;
        }
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${(chart.minX - pad).toFixed(2)} ${(chart.minY - pad).toFixed(2)} ${(chart.maxX - chart.minX + pad * 2).toFixed(2)} ${(chart.maxY - chart.minY + pad * 2).toFixed(2)}" width="900" height="900" style="background:#0b1420">${body}</svg>`;
        writeFileSync(join(previewDir, `ground-${chart.icao}.svg`), svg);
    }
}

const totalPoints = charts.reduce((sum, chart) => sum + chart.paths.reduce((n, path) => n + path.points.length, 0), 0);
const totalLabels = charts.reduce((sum, chart) => sum + chart.labels.length, 0);
console.log(`ground charts: ${charts.length}, paths: ${charts.reduce((n, c) => n + c.paths.length, 0)}, points: ${totalPoints}, labels: ${totalLabels}`);
console.log(`wrote ${outFile}`);
