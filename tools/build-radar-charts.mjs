// Builds the CLEAN radar chart derivative from the original ptfs-charts plate.
//
// Source of truth: public/assets/maps/<ICAO>/<ICAO> Ground Chart.svg (or
// Heliport Chart.svg), untouched. The originals stay byte-identical. This tool
// reads them and writes:
//
//   public/assets/radar-charts/<ICAO>.svg   clean, transparent, cropped chart
//   public/assets/maps/airport-layouts.json  chart.radar { file, viewBox } added
//   src/data/RadarChartPlacements.js        page -> world placement for 20 fields
//   desktop/src/ground_chart_labels.h       world-space labels for the C++ scope
//
// What is removed from the radar image:
//   - satellite/compiled screenshots, layout/water/guides layers
//   - sea/coast fills (#d0d0ff), sand (#ecd2a5), page frame, magenta hotspot
//     furniture (#ad005b), title block and off-plate legend text
// What stays:
//   - airport concrete/aprons (#b3b3b3), runway/building fills, helipad fills,
//     taxiway lines and the chart's own labels
// Styling: concrete is solid gray, runways/buildings are solid asphalt with a
// light edge, taxiway lines are gold, taxiway labels are gold + 12% larger and
// all other labels are bold black with a thin light outline. Transparent
// background, cropped viewBox.
//
// Run from the repository root:
//   node tools/build-radar-charts.mjs

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mapsDir = join(root, 'public', 'assets', 'maps');
const layoutFile = join(mapsDir, 'airport-layouts.json');
const outDir = join(root, 'public', 'assets', 'radar-charts');

const GOLD = '#FFD400';
const INK = '#05070d';
const LIGHT = '#eef4ff';
const CONCRETE = '#b3b3b3';
const ASPHALT = '#242b35';
const STEEL = '#c7d5e8';
const TAXI_LABEL_SCALE = 1.12;
const LINE_WIDTH = '0.26';
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const DROP_LAYER = /^(screenshot|base screenshot|compiled screenshots|guides?|guidelines|twy guidelines|layout|water)$/i;
const LINE_LAYER = /taxiway lines|twy paths/i;
const SURFACE_LAYER = /taxiways?\s*\/|aprons?|ramps?/i;
const RUNWAY_LAYER = /runways?\s*\/|buildings?/i;
const LABEL_LAYER = /^(labels?|lables)$/i;

const LAYOUT_TEXT_BLOCK = new RegExp(
    '^(?:Eff\\s|10-\\d|\\d{1,2}\\s+[A-Z][a-z]{2}\\s+\\d{2}|Apt Elev|N\\d|0\'$|HOT SPOT$|' +
    'Hotspot info box$|Runway heading indicator$|Runway length indicator$|For information only|' +
    'Converging taxiways|The box height|Wind sock$|Generic arrow$|Hotspot circle$|North arrow$|' +
    'SAMPLE TEXT$|Sample Text$|Zilla label$|Metro label$|Stopway|Taxiway line stroke|Water path$|' +
    'Hold short point$|Displaced Threshold$|Unpaved Runway$|unpaved runway$|"Runways|"Taxiways|' +
    'Fill and Stroke|Put in layout layer|Sand$|The feet number|Generally used|0\\.87$|' +
    '.*(?:Coast Guard Station|Airport|Seaplane Base|Seabase)$|.*,\\s.*)',
    'i',
);

const DROP_TEXT = /(HOT SPOT|For information only|not to be construed|Converging taxiways|Pilots must ensure|wingtip clearance|Taxiing distance|Taxiing east on|Simultaneous operation|Runway 2 not usable|^SAND$|\b(?:Ground|Tower|Radar|Departure|Delivery|Information)\s+\d{3}\.\d{3}\b|\bATIS\b)/i;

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
                t = multiply(multiply({ ...IDENTITY, e: v[1], f: v[2] }, t), { ...IDENTITY, e: -v[1], f: -v[2] });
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

function isHidden(attrs) {
    const display = String(styleValue(attrs, 'display')).toLowerCase();
    const visibility = String(styleValue(attrs, 'visibility')).toLowerCase();
    const opacity = String(styleValue(attrs, 'opacity')).trim();
    return display === 'none' || visibility === 'hidden' || opacity === '0';
}

function readPage(svg) {
    const head = svg.slice(0, 4000);
    const box = /viewBox="\s*(-?[\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+([\d.]+)\s*"/.exec(head);
    if (box) return { x: Number(box[1]), y: Number(box[2]), width: Number(box[3]), height: Number(box[4]) };
    return { x: 0, y: 0, width: 210, height: 297 };
}

function textContent(value) {
    return String(value || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function escapeXml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function firstPoints(d) {
    const tokens = String(d || '').match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const points = [];
    let i = 0;
    let cmd = '';
    let x = 0;
    let y = 0;
    while (i < tokens.length) {
        if (/^[A-Za-z]$/.test(tokens[i])) {
            cmd = tokens[i++];
            if (cmd === 'Z' || cmd === 'z') continue;
        }
        if (!cmd) { i++; continue; }
        const rel = cmd === cmd.toLowerCase();
        const up = cmd.toUpperCase();
        const num = () => parseFloat(tokens[i++]);
        if (up === 'M') {
            const a = num();
            const b = num();
            if (!Number.isFinite(a) || !Number.isFinite(b)) break;
            if (rel) { x += a; y += b; } else { x = a; y = b; }
            points.push({ x, y });
            cmd = rel ? 'l' : 'L';
        } else if (up === 'L') {
            const a = num(); const b = num();
            if (rel) { x += a; y += b; } else { x = a; y = b; }
        } else if (up === 'H') {
            const a = num();
            if (rel) x += a; else x = a;
        } else if (up === 'V') {
            const a = num();
            if (rel) y += a; else y = a;
        } else if (up === 'C') {
            for (let k = 0; k < 6; k++) num();
        } else {
            i++;
        }
    }
    return points;
}

function samplePathPoints(d, matrix) {
    const tokens = String(d || '').match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const points = [];
    let i = 0;
    let cmd = '';
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    const push = (px, py) => points.push(apply(matrix, px, py));
    while (i < tokens.length) {
        if (/^[A-Za-z]$/.test(tokens[i])) {
            cmd = tokens[i++];
            if (cmd === 'Z' || cmd === 'z') { x = sx; y = sy; continue; }
        }
        if (!cmd) { i++; continue; }
        const rel = cmd === cmd.toLowerCase();
        const up = cmd.toUpperCase();
        const num = () => parseFloat(tokens[i++]);
        if (up === 'M') {
            const a = num(); const b = num();
            if (!Number.isFinite(a) || !Number.isFinite(b)) break;
            if (rel) { x += a; y += b; } else { x = a; y = b; }
            sx = x; sy = y;
            push(x, y);
            cmd = rel ? 'l' : 'L';
        } else if (up === 'L') {
            const a = num(); const b = num();
            if (!Number.isFinite(a) || !Number.isFinite(b)) break;
            if (rel) { x += a; y += b; } else { x = a; y = b; }
            push(x, y);
        } else if (up === 'H') {
            const a = num();
            if (!Number.isFinite(a)) break;
            if (rel) x += a; else x = a;
            push(x, y);
        } else if (up === 'V') {
            const a = num();
            if (!Number.isFinite(a)) break;
            if (rel) y += a; else y = a;
            push(x, y);
        } else if (up === 'C') {
            const x1 = num(); const y1 = num(); const x2 = num(); const y2 = num(); const x3 = num(); const y3 = num();
            if (![x1, y1, x2, y2, x3, y3].every(Number.isFinite)) break;
            const ox = x; const oy = y;
            const c1x = rel ? ox + x1 : x1; const c1y = rel ? oy + y1 : y1;
            const c2x = rel ? ox + x2 : x2; const c2y = rel ? oy + y2 : y2;
            const ex = rel ? ox + x3 : x3; const ey = rel ? oy + y3 : y3;
            for (let step = 1; step <= 8; step++) {
                const t = step / 8; const u = 1 - t;
                push(u*u*u*ox + 3*u*u*t*c1x + 3*u*t*t*c2x + t*t*t*ex,
                     u*u*u*oy + 3*u*u*t*c1y + 3*u*t*t*c2y + t*t*t*ey);
            }
            x = ex; y = ey;
            cmd = rel ? 'c' : 'C';
        } else if (up === 'S' || up === 'Q') {
            const a = num(); const b = num(); const c = num(); const d = num();
            if (![a, b, c, d].every(Number.isFinite)) break;
            x = rel ? x + c : c; y = rel ? y + d : d;
            push(x, y);
        } else if (up === 'T') {
            const a = num(); const b = num();
            if (![a, b].every(Number.isFinite)) break;
            x = rel ? x + a : a; y = rel ? y + b : b;
            push(x, y);
        } else if (up === 'A') {
            for (let k = 0; k < 5; k++) num();
            const a = num(); const b = num();
            if (![a, b].every(Number.isFinite)) break;
            x = rel ? x + a : a; y = rel ? y + b : b;
            push(x, y);
        } else {
            i++;
        }
    }
    return points;
}

function bboxOfPoints(points) {
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of points) {
        box.minX = Math.min(box.minX, p.x);
        box.minY = Math.min(box.minY, p.y);
        box.maxX = Math.max(box.maxX, p.x);
        box.maxY = Math.max(box.maxY, p.y);
    }
    return box;
}

function shapePoints(name, attrs, matrix) {
    if (name === 'path') {
        return samplePathPoints(attrs.d, matrix);
    }
    if (name === 'rect') {
        const x = Number(attrs.x || 0);
        const y = Number(attrs.y || 0);
        const w = Number(attrs.width || 0);
        const h = Number(attrs.height || 0);
        return [
            apply(matrix, x, y), apply(matrix, x + w, y),
            apply(matrix, x + w, y + h), apply(matrix, x, y + h),
        ];
    }
    if (name === 'circle' || name === 'ellipse') {
        const cx = Number(attrs.cx || 0);
        const cy = Number(attrs.cy || 0);
        const rx = name === 'circle' ? Number(attrs.r || 0) : Number(attrs.rx || 0);
        const ry = name === 'circle' ? rx : Number(attrs.ry || 0);
        const pts = [];
        for (let i = 0; i < 24; i++) {
            const a = (i / 24) * Math.PI * 2;
            pts.push(apply(matrix, cx + Math.cos(a) * rx, cy + Math.sin(a) * ry));
        }
        return pts;
    }
    if (name === 'line') {
        return [
            apply(matrix, Number(attrs.x1 || 0), Number(attrs.y1 || 0)),
            apply(matrix, Number(attrs.x2 || 0), Number(attrs.y2 || 0)),
        ];
    }
    if (name === 'polyline' || name === 'polygon') {
        const nums = numberList(attrs.points);
        const pts = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push(apply(matrix, nums[i], nums[i + 1]));
        return pts;
    }
    return [];
}

function matrixAttr(m) {
    const near = [m.a, m.b, m.c, m.d, m.e, m.f];
    if (Math.abs(m.a - 1) < 1e-6 && Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 &&
        Math.abs(m.d - 1) < 1e-6 && Math.abs(m.e) < 1e-6 && Math.abs(m.f) < 1e-6) return '';
    return 'matrix(' + near.map(v => Number(v.toFixed(6))).join(' ') + ')';
}

function styleString(map) {
    return Object.entries(map).filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}:${v}`).join(';');
}

function parseTextElement(openAttrs, inner, parent) {
    const attrs = attributes(openAttrs);
    if (parent.drop || parent.hidden || isHidden(attrs)) return null;
    if (/#ad005b/i.test(openAttrs) || /#ad005b/i.test(inner)) return null;
    const content = textContent(inner);
    if (!content) return null;
    const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
    let x = Number(attrs.x ?? 0);
    let y = Number(attrs.y ?? 0);
    if (attrs.x === undefined || attrs.y === undefined) {
        const firstT = inner.match(/<tspan\b([^>]*)>/);
        if (firstT) {
            const ta = attributes(firstT[1]);
            if (attrs.x === undefined && ta.x !== undefined) x = Number(ta.x);
            if (attrs.y === undefined && ta.y !== undefined) y = Number(ta.y);
        }
    }
    const point = apply(matrix, x, y);
    const firstTspan = inner.match(/<tspan\b([^>]*)>/);
    const tspanAttrs = firstTspan ? attributes(firstTspan[1]) : {};
    const textAnchor = String(styleValue(attrs, 'text-anchor') || styleValue(tspanAttrs, 'text-anchor') || 'start').toLowerCase();
    const fontSize = styleValue(attrs, 'font-size') || styleValue(tspanAttrs, 'font-size') || '3px';
    const fontFamily = styleValue(attrs, 'font-family') || styleValue(tspanAttrs, 'font-family') || 'Arial, sans-serif';
    const fontStyle = styleValue(attrs, 'font-style') || styleValue(tspanAttrs, 'font-style') || '';
    const letterSpacing = styleValue(attrs, 'letter-spacing') || styleValue(tspanAttrs, 'letter-spacing') || '';
    return {
        rawAttrs: attrs,
        inner,
        content,
        matrix,
        x,
        y,
        point,
        centered: textAnchor === 'middle',
        rotate: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI,
        fontSize,
        fontFamily,
        fontStyle,
        letterSpacing,
        textAnchor,
        layer: parent.label,
    };
}

function cleanTextInner(inner) {
    // Keep only the tspan positions and the text itself. Colour, stroke, weight
    // and size come from the parent <text> so every label shares one clean style
    // and original black/magenta tspan styles cannot win.
    let out = '';
    let inTspan = false;
    const tagRe = /<[^>]+>|[^<]+/g;
    let match;
    while ((match = tagRe.exec(inner)) !== null) {
        const piece = match[0];
        if (piece.startsWith('<')) {
            const name = /^<\/?\s*([A-Za-z][\w:.-]*)/.exec(piece);
            const tag = name ? name[1].toLowerCase() : '';
            if (tag !== 'tspan') continue;
            if (piece.startsWith('</')) {
                if (inTspan) { out += '</tspan>'; inTspan = false; }
                continue;
            }
            if (inTspan) { out += '</tspan>'; inTspan = false; }
            const attrs = attributes(piece.replace(/^<[^>]*?tspan/i, ''));
            const keep = {};
            for (const key of ['x', 'y', 'dx', 'dy', 'transform', 'rotate']) {
                if (attrs[key] !== undefined) keep[key] = attrs[key];
            }
            const ta = styleValue(attrs, 'text-anchor');
            let tagOut = '<tspan';
            for (const [k, v] of Object.entries(keep)) tagOut += ` ${k}="${escapeXml(v)}"`;
            if (ta) tagOut += ` style="text-anchor:${escapeXml(ta)}"`;
            tagOut += '>';
            out += tagOut;
            inTspan = true;
        } else {
            out += escapeXml(piece.replace(/\s+/g, ' '));
        }
    }
    if (inTspan) out += '</tspan>';
    return out.trim();
}

function scaledFontSize(fontSize, scale) {
    if (!scale || Math.abs(scale - 1) < 1e-6) return fontSize;
    const m = String(fontSize || '').match(/^\s*([\d.]+)\s*([a-z%]*)\s*$/i);
    if (!m) return fontSize;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 0) return fontSize;
    const value = Math.round(n * scale * 10000) / 10000;
    return `${value}${m[2] || 'px'}`;
}

function concreteStyle() {
    return { fill: CONCRETE, stroke: LIGHT, 'stroke-width': '0.14', 'stroke-linejoin': 'round' };
}
function asphaltStyle() {
    return { fill: ASPHALT, stroke: LIGHT, 'stroke-width': '0.18', 'stroke-linejoin': 'round' };
}
function markingStyle() {
    return { fill: '#f3f6fb', stroke: ASPHALT, 'stroke-width': '0.10', 'stroke-linejoin': 'round' };
}
function taxiLineStyle(width) {
    return { fill: 'none', stroke: GOLD, 'stroke-width': width || LINE_WIDTH, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
}
function leaderStyle(filled) {
    return {
        fill: filled ? '#e8eef8' : 'none',
        stroke: '#c9d8ee',
        'stroke-width': '0.16',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
    };
}
function isDarkFill(paint) {
    return paint === '#000000' || /^#0{4}[0-9a-f]{2}$/.test(paint) || /^#0{5}[0-9a-f]$/.test(paint);
}
function classifyShape(layer, fill, stroke, box, singleLayer, originalAttrs, page) {
    const paint = String(fill || '').toLowerCase();
    const ink = String(stroke || '').toLowerCase();
    // Sea, coast and sand never belong on the clean airport chart.
    if (paint === '#d0d0ff' || ink === '#d0d0ff') return { drop: true, reason: 'sea' };
    if (paint === '#ecd2a5' || paint === '#dac8b1' || ink === '#ecd2a5') return { drop: true, reason: 'sand' };
    if (singleLayer) {
        // Single-layer plates have no semantic layer names: keep the airport
        // pavement/buildings/helipads and drop the white land mask, sea and
        // sand fills. Yellow lines stay taxiway gold; other outlines stay a
        // light steel so dashed runway boundaries are readable on the dark map.
        if (paint === '#ffffff') return { drop: true, reason: 'land' };
        if (paint === '#b3b3b3') return { drop: false, style: concreteStyle() };
        if (isDarkFill(paint)) return { drop: false, style: asphaltStyle() };
        if (paint === '#fcff01' || ink === '#fcff01') return { drop: false, style: taxiLineStyle(LINE_WIDTH) };
        if (ink === '#ffffff' && (paint === 'none' || !paint)) return { drop: false, style: { fill: 'none', stroke: LIGHT, 'stroke-width': '0.20', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } };
        if (paint && paint !== 'none') {
            // Helipad/apron-like light fills stay as concrete.
            return { drop: false, style: concreteStyle() };
        }
        if (ink && ink !== 'none') {
            return { drop: false, style: { fill: 'none', stroke: '#c9d8ee', 'stroke-width': '0.20', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } };
        }
        return { drop: true, reason: 'invisible' };
    }
    // Multi-layer charts
    if (LINE_LAYER.test(layer)) return { drop: false, style: taxiLineStyle(LINE_WIDTH) };
    if (SURFACE_LAYER.test(layer)) {
        if (paint === '#ffffff') return { drop: false, style: concreteStyle() };
        if (isDarkFill(paint)) return { drop: false, style: asphaltStyle() };
        // ALL concrete/apron/taxiway surface fills stay solid, regardless of
        // size. The old >70 unit "land" drop was what erased the airports.
        return { drop: false, style: concreteStyle() };
    }
    if (RUNWAY_LAYER.test(layer)) {
        if (paint === '#ffffff') {
            // A large white polygon is an unpaved/light runway (ISKP); keep it
            // as concrete. Small white shapes are threshold/runway markings.
            const w = box.maxX - box.minX;
            const h = box.maxY - box.minY;
            return { drop: false, style: (w > 8 || h > 8) ? concreteStyle() : markingStyle() };
        }
        if (paint === '#b3b3b3') return { drop: false, style: concreteStyle() };
        if (isDarkFill(paint) || paint === 'none' || !paint) return { drop: false, style: asphaltStyle() };
        return { drop: false, style: asphaltStyle() };
    }
    if (LABEL_LAYER.test(layer)) {
        const filled = paint && paint !== 'none' && paint !== '#ffffff';
        return { drop: false, style: leaderStyle(!!filled) };
    }
    // Unknown layers are plate furniture (coast/land/frame/legend), not airport.
    return { drop: true, reason: 'non-airport' };
}

// Estimated rendered bounds of a text anchor, including rotation, anchor and
// fontSize, so the cropped viewBox never cuts a taxiway or runway label.
function textBounds(text, sizeScale) {
    const m = text.matrix;
    const fs = (parseFloat(text.fontSize) || 3) * (sizeScale || 1);
    const scaleX = Math.hypot(m.a, m.b) || 1;
    const scaleY = Math.hypot(m.c, m.d) || 1;
    const width = Math.max(1, String(text.content || '').length) * fs * 0.68 * scaleX;
    const ascent = fs * 0.9 * scaleY;
    const descent = fs * 0.3 * scaleY;
    const ux = m.a / scaleX, uy = m.b / scaleX;
    const vx = m.c / scaleY, vy = m.d / scaleY;
    const anchor = String(text.textAnchor || 'start').toLowerCase();
    let start = 0;
    if (anchor === 'middle') start = -width / 2;
    else if (anchor === 'end') start = -width;
    const end = start + width;
    const pts = [[start, -ascent], [end, -ascent], [start, descent], [end, descent]].map(([u, v]) => ({
        x: text.point.x + ux * u + vx * v,
        y: text.point.y + uy * u + vy * v,
    }));
    return bboxOfPoints(pts);
}

function processChart(icao, airport) {
    const source = join(mapsDir, icao, airport.chart.file);
    const svg = readFileSync(source, 'utf8');
    const page = readPage(svg);
    const singleLayer = !/inkscape:label="(?:Layout|Water|Screenshot|Guides|Guidelines|Base Screenshot|Compiled Screenshots)"/i.test(svg);
    const root = { matrix: IDENTITY, label: '', drop: false, hidden: false, fill: '', stroke: '' };
    const stack = [root];
    const shapes = [];
    const texts = [];
    let skipDepth = 0;
    let skipName = '';
    let inNamed = false;

    const tokenRe = /<[^>]+>/g;
    let match;
    while ((match = tokenRe.exec(svg)) !== null) {
        const raw = match[0];
        if (raw.startsWith('<!--') || raw.startsWith('<?') || raw.startsWith('<!')) continue;
        const closing = raw.startsWith('</');
        const nameMatch = /^<\/?\s*([A-Za-z][\w:.-]*)/.exec(raw);
        if (!nameMatch) continue;
        const name = nameMatch[1];
        const lower = name.toLowerCase();
        const selfClosing = /\/\s*>$/.test(raw);
        const rawAttrs = raw.replace(/^<\/?\s*[A-Za-z][\w:.-]*/, '').replace(/\/?\s*>$/, '');

        if (lower === 'sodipodi:namedview') {
            if (!closing && !selfClosing) inNamed = true;
            if (closing) inNamed = false;
            continue;
        }
        if (inNamed) continue;
        if (['defs', 'metadata', 'marker', 'clippath', 'mask', 'pattern', 'lineargradient', 'radialgradient', 'filter', 'style', 'script'].includes(lower)) {
            if (!closing && !selfClosing) skipDepth++;
            else if (closing && skipDepth > 0) skipDepth--;
            continue;
        }
        if (skipDepth > 0) continue;

        if (lower === 'svg') {
            if (closing) { if (stack.length > 1) stack.pop(); }
            else if (!selfClosing) {
                stack.push({ ...root });
            }
            continue;
        }
        if (lower === 'g') {
            if (closing) { if (stack.length > 1) stack.pop(); continue; }
            if (selfClosing) continue;
            const attrs = attributes(rawAttrs);
            const parent = stack[stack.length - 1];
            const label = attrs['inkscape:label'] || attrs.label || parent.label || '';
            const hidden = parent.hidden || isHidden(attrs);
            const drop = parent.drop || DROP_LAYER.test(label.trim()) || hidden;
            stack.push({
                matrix: multiply(parent.matrix, parseTransform(attrs.transform)),
                label,
                drop,
                hidden,
                fill: styleValue(attrs, 'fill') || parent.fill,
                stroke: styleValue(attrs, 'stroke') || parent.stroke,
            });
            continue;
        }
        if (closing) continue;
        if (lower === 'text') {
            if (selfClosing) continue;
            const closeIdx = svg.toLowerCase().indexOf('</text>', tokenRe.lastIndex);
            if (closeIdx < 0) continue;
            const inner = svg.slice(tokenRe.lastIndex, closeIdx);
            const parsed = parseTextElement(rawAttrs, inner, stack[stack.length - 1]);
            if (parsed) texts.push(parsed);
            const next = closeIdx + '</text>'.length;
            tokenRe.lastIndex = next;
            continue;
        }
        if (!['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(lower)) continue;
        const parent = stack[stack.length - 1];
        if (parent.drop || parent.hidden) continue;
        if (LABEL_LAYER.test(String(parent.label || '').trim())) continue;
        const attrs = attributes(rawAttrs);
        if (isHidden(attrs)) continue;
        const fill = styleValue(attrs, 'fill') || parent.fill || '';
        const stroke = styleValue(attrs, 'stroke') || parent.stroke || '';
        const fLower = fill.toLowerCase();
        const sLower = stroke.toLowerCase();
        if (fLower === '#d0d0ff' || sLower === '#d0d0ff' || fLower === '#ad005b' || sLower === '#ad005b') continue;
        const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
        const pts = shapePoints(lower, attrs, matrix);
        if (pts.length < 2) continue;
        const box = bboxOfPoints(pts);
        // Page frame (single-layer charts keep a large empty page rectangle).
        if (lower === 'rect') {
            const w = Number(attrs.width || 0);
            const h = Number(attrs.height || 0);
            const paint = fLower;
            if (w > 80 && h > 80 && (paint === 'none' || paint === '')) continue;
        }
        // Off-plate legend objects on single-layer template charts.
        if (singleLayer) {
            const inside = box.maxX >= page.x - 1 && box.minX <= page.x + page.width + 1 &&
                box.maxY >= page.y - 1 && box.minY <= page.y + page.height + 1;
            if (!inside) continue;
            // Header rules and title-band decorations.
            if (box.maxY < 36) continue;
            if (box.minX > page.x + page.width - 2 || box.minY > page.y + page.height - 2) continue;
        }
        const cls = classifyShape(parent.label, fill, stroke, box, singleLayer, attrs, page);
        if (cls.drop) continue;
        const keep = {};
        if (lower === 'path') keep.d = attrs.d;
        else if (lower === 'rect') {
            for (const k of ['x', 'y', 'width', 'height', 'rx', 'ry']) if (attrs[k] !== undefined) keep[k] = attrs[k];
        } else if (lower === 'circle') {
            for (const k of ['cx', 'cy', 'r']) if (attrs[k] !== undefined) keep[k] = attrs[k];
        } else if (lower === 'ellipse') {
            for (const k of ['cx', 'cy', 'rx', 'ry']) if (attrs[k] !== undefined) keep[k] = attrs[k];
        } else if (lower === 'line') {
            for (const k of ['x1', 'y1', 'x2', 'y2']) if (attrs[k] !== undefined) keep[k] = attrs[k];
        } else if (lower === 'polyline' || lower === 'polygon') {
            keep.points = attrs.points;
        }
        shapes.push({
            tag: lower,
            attrs: keep,
            transform: matrixAttr(matrix),
            style: styleString(cls.style),
            box,
            matrix,
            layer: parent.label,
            fill: fLower,
            stroke: sLower,
        });
    }

    // Compute the airport region from the kept artwork only (never the page
    // frame, coast or title block), then keep only the labels near it.
    let shapeBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const shape of shapes) {
        shapeBox.minX = Math.min(shapeBox.minX, shape.box.minX);
        shapeBox.minY = Math.min(shapeBox.minY, shape.box.minY);
        shapeBox.maxX = Math.max(shapeBox.maxX, shape.box.maxX);
        shapeBox.maxY = Math.max(shapeBox.maxY, shape.box.maxY);
    }
    if (!Number.isFinite(shapeBox.minX)) shapeBox = { minX: 0, minY: 0, maxX: page.width, maxY: page.height };

    const expanded = { minX: shapeBox.minX - 22, minY: shapeBox.minY - 22, maxX: shapeBox.maxX + 22, maxY: shapeBox.maxY + 22 };
    const layoutLabels = Array.isArray(airport && airport.elements && airport.elements.labels)
        ? airport.elements.labels : [];
    const classifyLabelKind = (text) => {
        const content = String(text.content || '').trim();
        const upper = content.toUpperCase();
        const fontFamily = String(text.fontFamily || '');
        const fontSize = String(text.fontSize || '');
        // Compass north letters use the bold Inter/Calibri template font at
        // 3.52778px; taxiway letters use Metropolis at 3.175px (or smaller).
        const compass = /^[NSEW]$/.test(upper) && /^(?:Inter|Calibri)\b/i.test(fontFamily) &&
            /^3\.52/.test(fontSize);
        let matchKind = '';
        let bestDist = Infinity;
        for (const label of layoutLabels) {
            if (String(label.text || '').trim() !== content) continue;
            const dx = Number(label.x) - text.point.x;
            const dy = Number(label.y) - text.point.y;
            if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
            const dist = Math.hypot(dx, dy);
            if (dist < bestDist) { bestDist = dist; matchKind = String(label.kind || ''); }
        }
        const tolerance = Math.max(5, (parseFloat(text.fontSize) || 3) * 2.5);
        if (matchKind && bestDist <= tolerance) return matchKind === 'taxiway' ? 'taxiway' : 'other';
        if (compass) return 'other';
        if (/^(?:TWY|TAXIWAY)\s+[A-Z0-9]+$/.test(upper)) return 'taxiway';
        if (/^(?:HS|APRON|FUEL|HANGAR|TERMINAL|CONTROL|TOWER|STATION|SERVICE|CARGO|FIRE|BRIDGE|HELIPAD|FBO)\b/.test(upper)) return 'other';
        if (/^\d{1,2}[LCR]?$/.test(content) || /^\d{1,2}[A-Z]$/.test(content)) return 'other';
        if (/^(?:[A-Z]{1,2}|[A-Z]{1,2}[0-9]{1,2}[A-Z]?)$/.test(content)) return 'taxiway';
        return 'other';
    };
    const keptTexts = [];
    for (const text of texts) {
        if (DROP_TEXT.test(text.content)) continue;
        if (singleLayer) {
            if (text.point.y < 25) continue;
            if (text.point.x < page.x - 1 || text.point.x > page.x + page.width + 1 ||
                text.point.y < page.y - 1 || text.point.y > page.y + page.height + 1) continue;
            if (LAYOUT_TEXT_BLOCK.test(text.content)) continue;
        } else if (text.layer && LABEL_LAYER.test(text.layer.trim())) {
            // keep all real labels from the Labels layer
        }
        const p = text.point;
        if (p.x < expanded.minX || p.x > expanded.maxX || p.y < expanded.minY || p.y > expanded.maxY) continue;
        text.kind = classifyLabelKind(text);
        text.sizeScale = text.kind === 'taxiway' ? TAXI_LABEL_SCALE : 1;
        keptTexts.push(text);
    }

    let crop = { ...shapeBox };
    for (const text of keptTexts) {
        const tb = textBounds(text, text.sizeScale);
        crop.minX = Math.min(crop.minX, tb.minX);
        crop.minY = Math.min(crop.minY, tb.minY);
        crop.maxX = Math.max(crop.maxX, tb.maxX);
        crop.maxY = Math.max(crop.maxY, tb.maxY);
    }
    const PAD = 3.5;
    const renderViewBox = {
        x: Number((crop.minX - PAD).toFixed(2)),
        y: Number((crop.minY - PAD).toFixed(2)),
        width: Number((crop.maxX - crop.minX + PAD * 2).toFixed(2)),
        height: Number((crop.maxY - crop.minY + PAD * 2).toFixed(2)),
    };

    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${renderViewBox.width}" height="${renderViewBox.height}" viewBox="${renderViewBox.x} ${renderViewBox.y} ${renderViewBox.width} ${renderViewBox.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeXml(icao)} radar chart">`);
    out.push(`<title>${escapeXml(icao)} radar chart (clean derivative)</title>`);
    for (const shape of shapes) {
        let tag = `<${shape.tag}`;
        for (const [k, v] of Object.entries(shape.attrs)) tag += ` ${k}="${escapeXml(v)}"`;
        if (shape.transform) tag += ` transform="${shape.transform}"`;
        tag += ` style="${escapeXml(shape.style)}"/>`;
        out.push(tag);
    }
    for (const text of keptTexts) {
        const taxiway = text.kind === 'taxiway';
        const style = {
            fill: taxiway ? GOLD : INK,
            stroke: taxiway ? INK : LIGHT,
            'stroke-width': taxiway ? '0.26' : '0.20',
            'stroke-linejoin': 'round',
            'paint-order': 'stroke fill',
            'font-weight': '700',
            'font-family': text.fontFamily,
            'font-size': scaledFontSize(text.fontSize, text.sizeScale),
        };
        if (text.textAnchor && text.textAnchor !== 'start') style['text-anchor'] = text.textAnchor;
        if (text.fontStyle) style['font-style'] = text.fontStyle;
        if (text.letterSpacing) style['letter-spacing'] = text.letterSpacing;
        let tag = `<text x="${escapeXml(String(text.x))}" y="${escapeXml(String(text.y))}"`;
        const mt = matrixAttr(text.matrix);
        if (mt) tag += ` transform="${mt}"`;
        tag += ` style="${escapeXml(styleString(style))}">${cleanTextInner(text.inner)}</text>`;
        out.push(tag);
    }
    out.push('</svg>');
    return {
        svg: out.join('\n') + '\n',
        renderViewBox,
        shapeBox,
        shapeCount: shapes.length,
        textCount: keptTexts.length,
        taxiTextCount: keptTexts.filter(t => t.kind === 'taxiway').length,
        singleLayer,
    };
}

// ---------------------------------------------------------------------------
// Original chart page -> map world placement for the 20 fields on the scope.
// The old per-field GROUND.svg is a world-space derivative of the same plate.
// Matching its taxiway-line paths (or runway/building paths when the field has
// no taxiway-line layer) gives the similarity transform without touching or
// embedding either file.
// ---------------------------------------------------------------------------
function parseLayerShapes(svg, drops) {
    const stack = [{ matrix: IDENTITY, label: '', hidden: false, drop: false }];
    const shapes = [];
    let inDefs = 0;
    const tagRe = /<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g;
    let m;
    while ((m = tagRe.exec(svg)) !== null) {
        const closing = !!m[1];
        const name = m[2].toLowerCase();
        const rawAttrs = m[3];
        const selfClosing = m[4] === '/';
        if (['defs', 'metadata', 'marker'].includes(name)) {
            if (!closing && !selfClosing) inDefs++;
            if (closing) inDefs = Math.max(0, inDefs - 1);
            continue;
        }
        if (inDefs) continue;
        if (name === 'g' || name === 'svg') {
            if (closing) { if (stack.length > 1) stack.pop(); continue; }
            if (selfClosing) continue;
            const attrs = attributes(rawAttrs);
            const parent = stack[stack.length - 1];
            const label = attrs['inkscape:label'] || attrs.label || parent.label || '';
            const hidden = parent.hidden || isHidden(attrs);
            stack.push({
                matrix: multiply(parent.matrix, parseTransform(attrs.transform)),
                label,
                hidden,
                drop: parent.drop || DROP_LAYER.test(label.trim()) || hidden,
            });
            continue;
        }
        if (closing) continue;
        if (!['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon'].includes(name)) continue;
        const parent = stack[stack.length - 1];
        if (parent.hidden || parent.drop) continue;
        const attrs = attributes(rawAttrs);
        if (isHidden(attrs)) continue;
        if (drops) {
            const fill = styleValue(attrs, 'fill').toLowerCase();
            const stroke = styleValue(attrs, 'stroke').toLowerCase();
            if (fill === '#d0d0ff' || stroke === '#d0d0ff' || fill === '#ad005b' || stroke === '#ad005b') continue;
        }
        const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
        if (name === 'path') {
            for (const p of firstPoints(attrs.d)) shapes.push({ layer: parent.label.trim(), point: apply(matrix, p.x, p.y) });
        } else if (name === 'circle' || name === 'ellipse' || name === 'rect') {
            const pts = shapePoints(name, attrs, matrix);
            const box = bboxOfPoints(pts);
            const label = parent.label.trim();
            // One sample point per element is enough for the similarity fit.
            shapes.push({ layer: label, point: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 } });
        }
    }
    return shapes;
}

function normalizeLayer(label) {
    return String(label).toLowerCase().replace(/\s+/g, ' ').trim()
        .replace(/^lables$/, 'labels').replace(/ramps$/, 'ramp');
}

function fitSimilarity(pairs) {
    if (!pairs.length) return null;
    let px = 0; let py = 0; let qx = 0; let qy = 0;
    for (const [p, q] of pairs) { px += p.x; py += p.y; qx += q.x; qy += q.y; }
    px /= pairs.length; py /= pairs.length; qx /= pairs.length; qy /= pairs.length;
    let ar = 0; let ai = 0; let den = 0;
    for (const [p, q] of pairs) {
        const dx = p.x - px; const dy = p.y - py; const du = q.x - qx; const dv = q.y - qy;
        ar += du * dx + dv * dy;
        ai += dv * dx - du * dy;
        den += dx * dx + dy * dy;
    }
    if (!(den > 1e-9)) return null;
    ar /= den; ai /= den;
    const e = qx - (ar * px - ai * py);
    const f = qy - (ai * px + ar * py);
    let maxError = 0;
    for (const [p, q] of pairs) {
        const X = ar * p.x - ai * p.y + e;
        const Y = ai * p.x + ar * p.y + f;
        maxError = Math.max(maxError, Math.hypot(X - q.x, Y - q.y));
    }
    return { a: ar, b: ai, c: -ai, d: ar, e, f, maxError, pairs: pairs.length };
}

function computeWorldPlacement(icao, chartFile) {
    const groundFile = join(mapsDir, icao, 'GROUND.svg');
    if (!existsSync(groundFile)) return null;
    const origSvg = readFileSync(join(mapsDir, icao, chartFile), 'utf8');
    const groundSvg = readFileSync(groundFile, 'utf8');
    const orig = parseLayerShapes(origSvg, false);
    const ground = parseLayerShapes(groundSvg, false);
    if (!orig.length || !ground.length) return null;

    const origLayers = [...new Set(orig.map(s => s.layer))];
    const groundByNorm = new Map();
    for (const s of ground) {
        const key = normalizeLayer(s.layer);
        if (!groundByNorm.has(key)) groundByNorm.set(key, []);
        groundByNorm.get(key).push(s.point);
    }
    const tryLayers = (pattern) => {
        const pairs = [];
        let used = '';
        for (const layer of origLayers) {
            if (!pattern.test(layer)) continue;
            const key = normalizeLayer(layer);
            let gKey = key;
            if (!groundByNorm.has(gKey) && /taxiway lines|twy paths/i.test(layer)) {
                gKey = groundByNorm.has('taxiway lines') ? 'taxiway lines' : (groundByNorm.has('twy paths') ? 'twy paths' : '');
            }
            if (!gKey || !groundByNorm.has(gKey)) continue;
            const a = orig.filter(s => s.layer === layer).map(s => s.point);
            const b = groundByNorm.get(gKey);
            if (!a.length || a.length !== b.length) continue;
            for (let i = 0; i < a.length; i++) pairs.push([a[i], b[i]]);
            used = layer;
        }
        return pairs.length ? { pairs, used } : null;
    };
    const primary = tryLayers(/taxiway lines|twy paths/i);
    const fallback = primary || tryLayers(/runways?\s*\/|buildings?/i);
    if (!fallback) return null;
    const fit = fitSimilarity(fallback.pairs);
    if (!fit) return null;
    return {
        matrix: { a: fit.a, b: fit.b, c: fit.c, d: fit.d, e: fit.e, f: fit.f },
        sourceLayer: fallback.used,
        pairs: fit.pairs,
        maxError: Number(fit.maxError.toFixed(4)),
    };
}

function roundMatrix(m) {
    return {
        a: Number(m.a.toFixed(7)), b: Number(m.b.toFixed(7)),
        c: Number(m.c.toFixed(7)), d: Number(m.d.toFixed(7)),
        e: Number(m.e.toFixed(4)), f: Number(m.f.toFixed(4)),
    };
}

// ---------------------------------------------------------------------------

const layout = JSON.parse(readFileSync(layoutFile, 'utf8'));
mkdirSync(outDir, { recursive: true });

const report = [];
const placements = {};
const worldLabels = {};
for (const [icao, airport] of Object.entries(layout.airports)) {
    const result = processChart(icao, airport);
    writeFileSync(join(outDir, `${icao}.svg`), result.svg);
    airport.chart.radar = {
        file: `../radar-charts/${icao}.svg`,
        viewBox: result.renderViewBox,
    };
    const placement = computeWorldPlacement(icao, airport.chart.file);
    if (placement) {
        const world = roundMatrix(placement.matrix);
        airport.chart.world = world;
        placements[icao] = {
            file: `public/assets/radar-charts/${icao}.svg`,
            viewBox: result.renderViewBox,
            world,
        };
        const labels = (airport.elements.labels || []).map(label => {
            const p = apply(world, Number(label.x), Number(label.y));
            const rot = Number(label.rotate || 0) + (Math.atan2(world.b, world.a) * 180) / Math.PI;
            return {
                text: String(label.text || ''),
                x: Number(p.x.toFixed(2)),
                y: Number(p.y.toFixed(2)),
                rotate: Number(rot.toFixed(2)),
                kind: String(label.kind || 'building'),
                centered: !!label.centered,
            };
        }).filter(l => l.text);
        worldLabels[icao] = labels;
    }
    report.push(`${icao}: shapes ${result.shapeCount}, texts ${result.textCount} (taxiway gold ${result.taxiTextCount}), viewBox ${result.renderViewBox.width}x${result.renderViewBox.height}` +
        (placement ? ` | world pairs ${placement.pairs} err ${placement.maxError}` : ' | chart-only'));
}

layout.version = '9.1.2.1';
layout.generated = new Date().toISOString();
const metaLines = ['{'];
metaLines.push(`  "version": ${JSON.stringify(layout.version)},`);
metaLines.push(`  "generated": ${JSON.stringify(layout.generated)},`);
for (const key of ['source', 'license', 'attribution', 'coordinateSystem']) {
    if (layout[key] !== undefined) metaLines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(layout[key])},`);
}
metaLines.push('  "airports": {');
const codes = Object.keys(layout.airports);
codes.forEach((code, index) => {
    metaLines.push(`    ${JSON.stringify(code)}: ${JSON.stringify(layout.airports[code])}${index + 1 < codes.length ? ',' : ''}`);
});
metaLines.push('  }');
metaLines.push('}');
writeFileSync(layoutFile, metaLines.join('\n') + '\n');

// Web scope placements module (page -> world transform + clean chart viewBox)
const placementLines = [
    '// Generated by tools/build-radar-charts.mjs - do not edit by hand.',
    '// Page-to-world transforms for the clean radar chart derivative, fit against',
    '// the untouched per-field GROUND.svg world layer. Public/assets/radar-charts',
    '// holds the cropped SVG (viewBox in the original page coordinate system).',
    'export const RadarChartPlacements = {',
];
for (const [icao, p] of Object.entries(placements)) {
    const vb = p.viewBox;
    const w = p.world;
    placementLines.push(`    ${icao}: { file: ${JSON.stringify(p.file)}, viewBox: { x: ${vb.x}, y: ${vb.y}, width: ${vb.width}, height: ${vb.height} }, world: { a: ${w.a}, b: ${w.b}, c: ${w.c}, d: ${w.d}, e: ${w.e}, f: ${w.f} } },`);
}
placementLines.push('};');
writeFileSync(join(root, 'src', 'data', 'RadarChartPlacements.js'), placementLines.join('\n') + '\n');

// C++ world-space label table for the Direct2D radar scope.
const kindId = { taxiway: 0, runway: 1, fuel: 2, hangar: 3, stand: 4, apron: 5, building: 6, compass: 6 };
const labelLines = [
    '// Generated by tools/build-radar-charts.mjs - do not edit by hand.',
    '// Labels from the original chart layout transformed into map world units.',
    '#pragma once',
    '',
    'namespace atc {',
    'namespace groundlabels {',
    '',
    'struct GroundLabel {',
    '    const char* text;',
    '    float x;',
    '    float y;',
    '    float rotate;',
    '    unsigned char kind;',
    '    bool centered;',
    '};',
    '',
    'struct GroundLabelChart {',
    '    const char* icao;',
    '    const GroundLabel* labels;',
    '    int count;',
    '};',
    '',
];
let chartIndex = 0;
const chartEntries = [];
for (const [icao, labels] of Object.entries(worldLabels)) {
    labelLines.push(`static const GroundLabel LABELS_${chartIndex}[] = {`);
    for (const label of labels) {
        const safe = JSON.stringify(label.text).replace(/\\/g, '\\\\');
        const cf = (v) => { const n = Number(v) || 0; return (Number.isInteger(n) ? n.toFixed(1) : String(n)) + 'f'; };
        labelLines.push(`    {${safe}, ${cf(label.x)}, ${cf(label.y)}, ${cf(label.rotate)}, ${kindId[label.kind] ?? 6}, ${label.centered ? 'true' : 'false'}},`);
    }
    labelLines.push('};');
    labelLines.push('');
    chartEntries.push(`    {"${icao}", LABELS_${chartIndex}, ${labels.length}},`);
    chartIndex++;
}
labelLines.push('static const GroundLabelChart LABEL_CHARTS[] = {');
labelLines.push(...chartEntries);
labelLines.push('};');
labelLines.push('constexpr int LABEL_CHART_COUNT = (int)(sizeof(LABEL_CHARTS) / sizeof(LABEL_CHARTS[0]));');
labelLines.push('');
labelLines.push('inline const GroundLabelChart* findLabelChart(const char* icao) {');
labelLines.push('    for (int i = 0; i < LABEL_CHART_COUNT; ++i) {');
labelLines.push('        if (icao && LABEL_CHARTS[i].icao && std::string(LABEL_CHARTS[i].icao) == icao) return &LABEL_CHARTS[i];');
labelLines.push('    }');
labelLines.push('    return nullptr;');
labelLines.push('}');
labelLines.push('');
labelLines.push('} // namespace groundlabels');
labelLines.push('} // namespace atc');
labelLines.push('');
writeFileSync(join(root, 'desktop', 'src', 'ground_chart_labels.h'),
    '#include <string>\n\n' + labelLines.join('\n'));

console.log(report.join('\n'));
console.log(`\n${codes.length} clean radar charts -> ${outDir}`);
console.log(`${Object.keys(placements).length} world placements -> src/data/RadarChartPlacements.js`);
console.log(`${Object.keys(worldLabels).length} label sets -> desktop/src/ground_chart_labels.h`);
