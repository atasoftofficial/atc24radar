import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const layout = JSON.parse(read('public/assets/maps/airport-layouts.json'));

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const CURVE_TOLERANCE = 0.06;
const ARC_TOLERANCE = 0.04;
const STYLE_CONCRETE = 0;
const STYLE_ASPHALT = 1;
const STYLE_GOLD = 2;
const STYLE_LIGHT = 3;
const STYLE_BRIGHT = 4;
const STYLE_PALE = 5;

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
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

function numberList(value) {
    return (String(value || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [])
        .map(Number).filter(Number.isFinite);
}

function parseTransform(value) {
    let m = IDENTITY;
    for (const match of String(value || '').matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
        const name = match[1].toLowerCase();
        const v = numberList(match[2]);
        let t = IDENTITY;
        if (name === 'matrix' && v.length >= 6) t = { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] };
        else if (name === 'translate') t = { ...IDENTITY, e: v[0] || 0, f: v[1] || 0 };
        else if (name === 'scale') t = { ...IDENTITY, a: v[0] ?? 1, d: v[1] ?? v[0] ?? 1 };
        else if (name === 'rotate' && v.length) {
            const rad = (v[0] * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            t = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
            if (v.length >= 3) t = multiply(multiply({ ...IDENTITY, e: v[1], f: v[2] }, t), { ...IDENTITY, e: -v[1], f: -v[2] });
        }
        m = multiply(m, t);
    }
    return m;
}

function attributes(text) {
    const result = {};
    for (const match of String(text || '').matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*"([^"]*)"/g)) result[match[1]] = match[2];
    return result;
}

function styleValue(style, property) {
    const match = String(style || '').match(new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*([^;]+)', 'i'));
    return match ? match[1].trim() : '';
}

function flattenCubic(out, p0, p1, p2, p3, depth) {
    const dx = p3[0] - p0[0];
    const dy = p3[1] - p0[1];
    const len = Math.hypot(dx, dy);
    const distance = (p) => len > 1e-9
        ? Math.abs(dx * (p[1] - p0[1]) - dy * (p[0] - p0[0])) / len
        : Math.hypot(p[0] - p0[0], p[1] - p0[1]);
    if (depth >= 12 || Math.max(distance(p1), distance(p2)) <= CURVE_TOLERANCE) {
        out.push(p3);
        return;
    }
    const mid = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    const p01 = mid(p0, p1), p12 = mid(p1, p2), p23 = mid(p2, p3);
    const p012 = mid(p01, p12), p123 = mid(p12, p23);
    const p0123 = mid(p012, p123);
    flattenCubic(out, p0, p01, p012, p0123, depth + 1);
    flattenCubic(out, p0123, p123, p23, p3, depth + 1);
}

function flattenQuadratic(out, p0, p1, p2, depth) {
    const dx = p2[0] - p0[0];
    const dy = p2[1] - p0[1];
    const len = Math.hypot(dx, dy);
    const d = len > 1e-9 ? Math.abs(dx * (p1[1] - p0[1]) - dy * (p1[0] - p0[0])) / len : Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (depth >= 12 || d <= CURVE_TOLERANCE * 2) { out.push(p2); return; }
    const mid = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    const p01 = mid(p0, p1), p12 = mid(p1, p2), p012 = mid(p01, p12);
    flattenQuadratic(out, p0, p01, p012, depth + 1);
    flattenQuadratic(out, p012, p12, p2, depth + 1);
}

function flattenArc(out, p0, rx, ry, rotation, largeArc, sweep, p1) {
    let x1 = p0[0], y1 = p0[1], x2 = p1[0], y2 = p1[1];
    if (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9) return;
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (rx < 1e-9 || ry < 1e-9) { out.push(p1); return; }
    const phi = (rotation * Math.PI) / 180;
    const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
    const dx = (x1 - x2) * 0.5, dy = (y1 - y2) * 0.5;
    const xp = cosPhi * dx + sinPhi * dy;
    const yp = -sinPhi * dx + cosPhi * dy;
    const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
    if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
    const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
    const den = rx * rx * yp * yp + ry * ry * xp * xp;
    const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, den > 0 ? num / den : 0));
    const cxp = coef * (rx * yp) / ry;
    const cyp = coef * (-ry * xp) / rx;
    const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
    const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;
    const ux = (xp - cxp) / rx, uy = (yp - cyp) / ry;
    const vx = (-xp - cxp) / rx, vy = (-yp - cyp) / ry;
    const vecAngle = (ax, ay, bx, by) => {
        const dot = ax * bx + ay * by;
        const mag = Math.hypot(ax, ay) * Math.hypot(bx, by);
        const value = Math.acos(Math.max(-1, Math.min(1, mag > 0 ? dot / mag : 1)));
        return ax * by - ay * bx < 0 ? -value : value;
    };
    const theta = vecAngle(1, 0, ux, uy);
    let delta = vecAngle(ux, uy, vx, vy);
    if (!sweep && delta > 0) delta -= 2 * Math.PI;
    else if (sweep && delta < 0) delta += 2 * Math.PI;
    const radius = Math.max(rx, ry);
    const stepAngle = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - ARC_TOLERANCE / Math.max(radius, 1e-6))));
    const steps = Math.max(1, Math.min(180, Math.ceil(Math.abs(delta) / Math.max(stepAngle, 1e-4))));
    for (let k = 1; k <= steps; k++) {
        const t = theta + (delta * k) / steps;
        const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
        out.push([cx + cosPhi * ex - sinPhi * ey, cy + sinPhi * ex + cosPhi * ey]);
    }
}

function flattenCircle(cx, cy, r) {
    const out = [];
    const rr = Math.abs(r);
    if (rr < 1e-9) return out;
    const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - ARC_TOLERANCE / Math.max(rr, 1e-6))));
    const steps = Math.max(10, Math.min(180, Math.ceil((2 * Math.PI) / Math.max(step, 1e-4))));
    for (let k = 0; k < steps; k++) {
        const t = (2 * Math.PI * k) / steps;
        out.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]);
    }
    return out;
}

function flattenPath(d) {
    const tokens = String(d || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[a-zA-Z]/g) || [];
    const subpaths = [];
    let current = null;
    let cmd = '';
    let index = 0;
    let x = 0, y = 0, startX = 0, startY = 0;
    let lastCubic = null;
    let lastQuad = null;
    const isCommand = (token) => /^[a-zA-Z]$/.test(token);
    const hasArgs = (count) => {
        if (index + count > tokens.length) return false;
        for (let k = 0; k < count; k++) if (isCommand(tokens[index + k])) return false;
        return true;
    };
    const take = () => Number.parseFloat(tokens[index++]);
    const point = (px, py) => [px, py];
    const begin = (px, py) => {
        if (current && current.length > 1) subpaths.push({ points: current, closed: false });
        current = [point(px, py)];
    };
    const ensure = () => { if (!current) current = [point(x, y)]; };
    while (index < tokens.length) {
        if (isCommand(tokens[index])) cmd = tokens[index++];
        if (!cmd) { index++; continue; }
        const relative = cmd === cmd.toLowerCase();
        const upper = cmd.toUpperCase();
        if (upper === 'Z') {
            if (current && current.length > 1) subpaths.push({ points: current, closed: true });
            current = null;
            x = startX; y = startY;
            lastCubic = null; lastQuad = null;
            cmd = '';
            continue;
        }
        const arity = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[upper] || 0;
        if (!arity || !hasArgs(arity)) { if (!arity) index++; continue; }
        if (upper === 'M') {
            const nx = take(), ny = take();
            x = relative ? x + nx : nx;
            y = relative ? y + ny : ny;
            startX = x; startY = y;
            begin(x, y);
            cmd = relative ? 'l' : 'L';
            lastCubic = null; lastQuad = null;
            continue;
        }
        if (upper === 'L') {
            const nx = take(), ny = take();
            x = relative ? x + nx : nx;
            y = relative ? y + ny : ny;
            ensure(); current.push(point(x, y));
            lastCubic = null; lastQuad = null;
            continue;
        }
        if (upper === 'H') {
            const nx = take();
            x = relative ? x + nx : nx;
            ensure(); current.push(point(x, y));
            lastCubic = null; lastQuad = null;
            continue;
        }
        if (upper === 'V') {
            const ny = take();
            y = relative ? y + ny : ny;
            ensure(); current.push(point(x, y));
            lastCubic = null; lastQuad = null;
            continue;
        }
        if (upper === 'C') {
            const c1x = take(), c1y = take(), c2x = take(), c2y = take(), nx = take(), ny = take();
            const p0 = [x, y];
            const p1 = relative ? [x + c1x, y + c1y] : [c1x, c1y];
            const p2 = relative ? [x + c2x, y + c2y] : [c2x, c2y];
            const p3 = relative ? [x + nx, y + ny] : [nx, ny];
            ensure(); flattenCubic(current, p0, p1, p2, p3, 0);
            lastCubic = p2; lastQuad = null;
            x = p3[0]; y = p3[1];
            continue;
        }
        if (upper === 'S') {
            const c2x = take(), c2y = take(), nx = take(), ny = take();
            const p0 = [x, y];
            const p1 = lastCubic ? [2 * x - lastCubic[0], 2 * y - lastCubic[1]] : [x, y];
            const p2 = relative ? [x + c2x, y + c2y] : [c2x, c2y];
            const p3 = relative ? [x + nx, y + ny] : [nx, ny];
            ensure(); flattenCubic(current, p0, p1, p2, p3, 0);
            lastCubic = p2; lastQuad = null;
            x = p3[0]; y = p3[1];
            continue;
        }
        if (upper === 'Q') {
            const cx = take(), cy = take(), nx = take(), ny = take();
            const p0 = [x, y];
            const p1 = relative ? [x + cx, y + cy] : [cx, cy];
            const p2 = relative ? [x + nx, y + ny] : [nx, ny];
            ensure(); flattenQuadratic(current, p0, p1, p2, 0);
            lastQuad = p1; lastCubic = null;
            x = p2[0]; y = p2[1];
            continue;
        }
        if (upper === 'T') {
            const nx = take(), ny = take();
            const p0 = [x, y];
            const p1 = lastQuad ? [2 * x - lastQuad[0], 2 * y - lastQuad[1]] : [x, y];
            const p2 = relative ? [x + nx, y + ny] : [nx, ny];
            ensure(); flattenQuadratic(current, p0, p1, p2, 0);
            lastQuad = p1; lastCubic = null;
            x = p2[0]; y = p2[1];
            continue;
        }
        if (upper === 'A') {
            const rx = take(), ry = take(), rotation = take(), largeArc = take(), sweep = take(), nx = take(), ny = take();
            const p1 = relative ? [x + nx, y + ny] : [nx, ny];
            ensure(); flattenArc(current, [x, y], rx, ry, rotation, largeArc !== 0, sweep !== 0, p1);
            x = p1[0]; y = p1[1];
            lastCubic = null; lastQuad = null;
            continue;
        }
        index++;
    }
    if (current && current.length > 1) subpaths.push({ points: current, closed: false });
    return subpaths;
}

function classify(style) {
    const fill = styleValue(style, 'fill').toLowerCase();
    const stroke = styleValue(style, 'stroke').toLowerCase();
    if (fill === '#b3b3b3') return { id: STYLE_CONCRETE, filled: true };
    if (fill === '#242b35') return { id: STYLE_ASPHALT, filled: true };
    if (fill === '#f3f6fb') return { id: STYLE_PALE, filled: true };
    if (stroke === '#ffd400') return { id: STYLE_GOLD, filled: false };
    if (stroke === '#c9d8ee') return { id: STYLE_LIGHT, filled: false };
    if (stroke === '#eef4ff') return { id: STYLE_BRIGHT, filled: false };
    if (fill && fill !== 'none') return { id: STYLE_ASPHALT, filled: true };
    return { id: STYLE_LIGHT, filled: false };
}

function cleanPoints(points, closed) {
    const out = [];
    for (const p of points) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
        const last = out[out.length - 1];
        if (last && Math.abs(last[0] - p[0]) < 1e-4 && Math.abs(last[1] - p[1]) < 1e-4) continue;
        out.push([Number(p[0].toFixed(3)), Number(p[1].toFixed(3))]);
    }
    if (closed && out.length > 1) {
        const first = out[0], last = out[out.length - 1];
        if (first[0] === last[0] && first[1] === last[1]) out.pop();
    }
    return out;
}

const codes = Object.keys(layout.airports)
    .filter((icao) => layout.airports[icao]?.chart?.world && layout.airports[icao]?.chart?.radar)
    .sort();
const charts = [];
let pathTotal = 0;
let pointTotal = 0;
for (const icao of codes) {
    const airport = layout.airports[icao];
    const world = airport.chart.world;
    const W = { a: world.a, b: world.b, c: world.c, d: world.d, e: world.e, f: world.f };
    const unit = Math.hypot(W.a, W.b);
    const svg = read(`public/assets/radar-charts/${icao}.svg`);
    const points = [];
    const paths = [];
    const drawable = (svg.match(/<(?:path|rect|circle|ellipse|line|polyline|polygon)\b/g) || []).length;
    let handled = 0;
    for (const match of svg.matchAll(/<(path|rect|circle)\b([^>]*?)\/>/g)) {
        const tag = match[1];
        const attrs = attributes(match[2]);
        const matrix = multiply(W, parseTransform(attrs.transform));
        const cls = classify(attrs.style);
        let subs = [];
        if (tag === 'path') {
            subs = attrs.d ? flattenPath(attrs.d) : [];
        } else if (tag === 'rect') {
            const bx = Number(attrs.x) || 0, by = Number(attrs.y) || 0;
            const bw = Number(attrs.width) || 0, bh = Number(attrs.height) || 0;
            if (bw > 0 && bh > 0) subs = [{ points: [[bx, by], [bx + bw, by], [bx + bw, by + bh], [bx, by + bh]], closed: true }];
        } else {
            const cx = Number(attrs.cx) || 0, cy = Number(attrs.cy) || 0, r = Number(attrs.r) || 0;
            if (r > 0) subs = [{ points: flattenCircle(cx, cy, r), closed: true }];
        }
        handled++;
        for (const sub of subs) {
            const worldPoints = sub.points.map(([px, py]) => apply(matrix, px, py));
            const wantClosed = sub.closed || cls.filled;
            const cleaned = cleanPoints(worldPoints, wantClosed);
            if (cleaned.length < 2) continue;
            const closed = wantClosed && cleaned.length >= 3;
            paths.push({ first: points.length, count: cleaned.length, flags: (closed ? 1 : 0) | (cls.id << 1) });
            for (const p of cleaned) points.push(p);
        }
    }
    if (handled !== drawable) throw new Error(`${icao}: handled ${handled} of ${drawable} drawable SVG shapes`);
    const vb = airport.chart.radar.viewBox;
    const corners = [[vb.x, vb.y], [vb.x + vb.width, vb.y], [vb.x, vb.y + vb.height], [vb.x + vb.width, vb.y + vb.height]]
        .map(([px, py]) => apply(W, px, py));
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    let styleMask = 0;
    for (const p of paths) styleMask |= 1 << ((p.flags >> 1) & 7);
    charts.push({
        icao, unit, points, paths, styleMask,
        minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys),
    });
    pathTotal += paths.length;
    pointTotal += points.length;
}

const f = (value, digits) => {
    const n = Number(value) || 0;
    const text = n.toFixed(digits);
    return (text.includes('.') ? text : text + '.0') + 'f';
};
const lines = [];
lines.push('#pragma once');
lines.push('');
lines.push('#include <cstdint>');
lines.push('');
lines.push('namespace atc {');
lines.push('namespace grounddata {');
lines.push('');
lines.push('struct GroundPoint { float x; float y; };');
lines.push('struct GroundPath { int first; int count; std::uint8_t flags; };');
lines.push('struct GroundChart {');
lines.push('    const char* icao;');
lines.push('    const GroundPoint* points;');
lines.push('    const GroundPath* paths;');
lines.push('    int pathCount;');
lines.push('    unsigned int styleMask;');
lines.push('    float unit;');
lines.push('    float minX, minY, maxX, maxY;');
lines.push('};');
lines.push('');
charts.forEach((chart, chartIndex) => {
    lines.push(`static const GroundPoint CHART_${chartIndex}_POINTS[] = {`);
    for (let i = 0; i < chart.points.length; i += 8) {
        const chunk = chart.points.slice(i, i + 8).map((p) => `{${f(p[0], 3)},${f(p[1], 3)}}`);
        lines.push('    ' + chunk.join(', ') + ',');
    }
    lines.push('};');
    lines.push(`static const GroundPath CHART_${chartIndex}_PATHS[] = {`);
    for (let i = 0; i < chart.paths.length; i += 6) {
        const chunk = chart.paths.slice(i, i + 6).map((p) => `{${p.first}, ${p.count}, ${p.flags}}`);
        lines.push('    ' + chunk.join(', ') + ',');
    }
    lines.push('};');
});
lines.push('');
lines.push('static const GroundChart CHARTS[] = {');
charts.forEach((chart, chartIndex) => {
    lines.push(`    {"${chart.icao}", CHART_${chartIndex}_POINTS, CHART_${chartIndex}_PATHS, ${chart.paths.length}, ${chart.styleMask}u, ${f(chart.unit, 6)}, ${f(chart.minX, 2)}, ${f(chart.minY, 2)}, ${f(chart.maxX, 2)}, ${f(chart.maxY, 2)}},`);
});
lines.push('};');
lines.push('constexpr int CHART_COUNT = (int)(sizeof(CHARTS) / sizeof(CHARTS[0]));');
lines.push('');
lines.push('} // namespace grounddata');
lines.push('} // namespace atc');
lines.push('');
fs.writeFileSync(path.join(root, 'desktop', 'src', 'ground_chart_data.h'), lines.join('\n'));
console.log(`${charts.length} charts, ${pathTotal} paths, ${pointTotal} points -> desktop/src/ground_chart_data.h`);
for (const chart of charts) {
    const styles = [0, 0, 0, 0, 0, 0];
    for (const p of chart.paths) styles[(p.flags >> 1) & 7]++;
    console.log(`${chart.icao}: paths ${chart.paths.length} points ${chart.points.length} styles ${styles.join('/')} unit ${chart.unit.toFixed(5)}`);
}
