// Builds ONE airport layout overlay from the ORIGINAL ptfs-charts ground chart.
//
// Source of truth: public/assets/maps/<ICAO>/<ICAO> Ground Chart.svg. The
// original chart file is never edited. This tool reads its vector layers and
// labels into a separate overlay in the chart page's own SVG coordinates, so
// the web ground view and the Windows app can draw the original chart first
// and this layout on top. Nothing is invented: every point comes from the
// published SVG path and every label is the chart's own text.
//
// Output: public/assets/maps/airport-layouts.json
// The website fetches this file; the Windows app loads the same file beside
// its executable. Both place it over the same original chart page.
//
// Run from the repository root:
//   node tools/build-airport-layouts.mjs

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import airportInfo from '../src/data/AirportInfo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mapsDir = join(root, 'public', 'assets', 'maps');
const outFile = join(mapsDir, 'airport-layouts.json');

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function readViewBox(svg) {
    const head = svg.slice(0, 4000);
    const box = /viewBox="\s*(-?[\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+([\d.]+)\s*"/.exec(head);
    if (box) {
        return { x: Number(box[1]), y: Number(box[2]), width: Number(box[3]), height: Number(box[4]) };
    }
    const width = parseFloat((/width="([\d.]+)/.exec(head) || [])[1]);
    const height = parseFloat((/height="([\d.]+)/.exec(head) || [])[1]);
    return { x: 0, y: 0, width: Number.isFinite(width) ? width : 210, height: Number.isFinite(height) ? height : 297 };
}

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

function isHidden(attrs) {
    return String(styleValue(attrs, 'display')).toLowerCase() === 'none';
}

function pushPoint(points, point) {
    const last = points[points.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.002 && Math.abs(last.y - point.y) < 0.002) return;
    points.push(point);
}

// One SVG path -> subpaths. The published charts use M/L/H/V/C/Z only, so any
// command this parser does not know is skipped instead of being approximated.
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
                if (relative) { x += px; y += py; } else { x = px; y = py; }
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
                line(
                    u * u * u * ox + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex,
                    u * u * u * oy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey,
                );
            }
            x = ex;
            y = ey;
            command = relative ? 'c' : 'C';
        } else {
            while (hasNumber()) index += 1;
        }
    }
    if (current && current.points.length) subpaths.push(current);
    return subpaths.filter(path => path.points.length >= 2);
}

function textContent(value) {
    return String(value || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function parseChart(file, baseMatrix) {
    const svg = readFileSync(file, 'utf8');
    const stack = [{ matrix: baseMatrix, label: '', hidden: false, inText: null }];
    const shapes = [];
    const labels = [];
    let inDefs = false;
    let lastEnd = 0;
    let currentText = null;

    const tokenRe = /<\/?([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g;
    let match;
    while ((match = tokenRe.exec(svg)) !== null) {
        const gap = svg.slice(lastEnd, match.index);
        lastEnd = tokenRe.lastIndex;
        if (currentText && !inDefs) currentText.text += gap;
        const closing = match[0].startsWith('</');
        const name = match[1];
        const rawAttrs = match[2] || '';
        const selfClosing = match[3] === '/';

        if (name === 'defs' || name === 'metadata' || name === 'marker') {
            if (!closing && !selfClosing) inDefs = true;
            if (closing) inDefs = false;
            continue;
        }
        if (inDefs) continue;

        if (closing) {
            if (name === 'g' || name === 'svg') {
                if (stack.length > 1) stack.pop();
            } else if (name === 'text') {
                if (currentText) {
                    const content = textContent(currentText.text);
                    if (content) {
                        const point = apply(currentText.matrix, currentText.x, currentText.y);
                        labels.push({
                            text: content,
                            x: point.x,
                            y: point.y,
                            rotate: (Math.atan2(currentText.matrix.b, currentText.matrix.a) * 180) / Math.PI,
                            centered: currentText.centered,
                            layer: currentText.layer,
                            fontFamily: currentText.fontFamily,
                            fontSize: currentText.fontSize,
                        });
                    }
                }
                currentText = null;
            }
            continue;
        }

        if (name === 'g' || name === 'svg') {
            const attrs = attributes(rawAttrs);
            const parent = stack[stack.length - 1];
            stack.push({
                matrix: multiply(parent.matrix, parseTransform(attrs.transform)),
                label: attrs['inkscape:label'] || attrs.label || parent.label || '',
                hidden: parent.hidden || isHidden(attrs),
            });
            continue;
        }

        const parent = stack[stack.length - 1];
        if (parent.hidden) continue;

        if (name === 'text') {
            const attrs = attributes(rawAttrs);
            currentText = {
                x: Number(attrs.x || 0),
                y: Number(attrs.y || 0),
                matrix: multiply(parent.matrix, parseTransform(attrs.transform)),
                centered: String(styleValue(attrs, 'text-anchor')).toLowerCase() === 'middle',
                layer: parent.label,
                text: '',
                fontFamily: String(styleValue(attrs, 'font-family') || ''),
                fontSize: String(styleValue(attrs, 'font-size') || ''),
            };
            continue;
        }
        if (name === 'tspan') {
            const attrs = attributes(rawAttrs);
            if (currentText && attrs.x !== undefined && attrs.y !== undefined) {
                currentText.x = Number(attrs.x);
                currentText.y = Number(attrs.y);
            }
            if (currentText) {
                if (!currentText.fontFamily) currentText.fontFamily = String(styleValue(attrs, 'font-family') || '');
                if (!currentText.fontSize) currentText.fontSize = String(styleValue(attrs, 'font-size') || '');
            }
            continue;
        }

        const attrs = attributes(rawAttrs);
        const matrix = multiply(parent.matrix, parseTransform(attrs.transform));
        if (name === 'path') {
            if (isHidden(attrs)) continue;
            for (const subpath of parsePath(attrs.d, matrix)) {
                shapes.push({ points: subpath.points, closed: subpath.closed, layer: parent.label });
            }
        } else if (name === 'circle' || name === 'ellipse') {
            if (isHidden(attrs)) continue;
            const cx = Number(attrs.cx || 0);
            const cy = Number(attrs.cy || 0);
            const rx = name === 'circle' ? Number(attrs.r || 0) : Number(attrs.rx || 0);
            const ry = name === 'circle' ? rx : Number(attrs.ry || 0);
            if (!(rx > 0 && ry > 0)) continue;
            const points = [];
            for (let i = 0; i < 24; i += 1) {
                const angle = (i / 24) * Math.PI * 2;
                points.push(apply(matrix, cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry));
            }
            shapes.push({ points, closed: true, layer: parent.label });
        } else if (name === 'rect') {
            if (isHidden(attrs)) continue;
            const x = Number(attrs.x || 0);
            const y = Number(attrs.y || 0);
            const w = Number(attrs.width || 0);
            const h = Number(attrs.height || 0);
            if (!(w > 0 && h > 0)) continue;
            shapes.push({
                points: [
                    apply(matrix, x, y),
                    apply(matrix, x + w, y),
                    apply(matrix, x + w, y + h),
                    apply(matrix, x, y + h),
                ],
                closed: true,
                layer: parent.label,
            });
        } else if (name === 'line' || name === 'polyline' || name === 'polygon') {
            if (isHidden(attrs)) continue;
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
            if (points.length >= 2) shapes.push({ points, closed: name === 'polygon', layer: parent.label });
        }
    }
    return { shapes, labels };
}

function readGroundOffsets() {
    const file = join(root, 'src', 'data', 'GroundOffsets.js');
    const text = readFileSync(file, 'utf8');
    const result = {};
    for (const match of text.matchAll(/"([A-Z0-9]{4})"\s*:\s*\{[^}]*?zoom\s*:\s*([\d.]+)[^}]*?x\s*:\s*(-?[\d.]+)[^}]*?y\s*:\s*(-?[\d.]+)[^}]*?r\s*:\s*(-?[\d.]+)/g)) {
        result[match[1]] = {
            zoom: Number(match[2]),
            x: Number(match[3]),
            y: Number(match[4]),
            r: Number(match[5]),
        };
    }
    return result;
}

function readChartOffsets() {
    const file = join(root, 'src', 'data', 'ChartOffsets.js');
    const result = {};
    if (!existsSync(file)) return result;
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/"([A-Z0-9]{4})"\s*:\s*\{[^}]*?x\s*:\s*(-?[\d.]+)[^}]*?y\s*:\s*(-?[\d.]+)/g)) {
        result[match[1]] = { x: Number(match[2]), y: Number(match[3]) };
    }
    return result;
}

function readChartPlacement() {
    const file = join(root, 'src', 'data', 'ChartPlacement.js');
    const result = {};
    if (!existsSync(file)) return result;
    const text = readFileSync(file, 'utf8');
    // Only literal ground entries are read. The file has no measured entries at
    // the time of writing; a future entry uses the same shape as the website.
    for (const match of text.matchAll(/"([A-Z0-9]{4})"\s*:\s*\{\s*ground\s*:\s*\{([^}]*)\}/g)) {
        const body = match[2];
        result[match[1]] = {
            x: Number((body.match(/x\s*:\s*(-?[\d.]+)/) || [])[1] || 0),
            y: Number((body.match(/y\s*:\s*(-?[\d.]+)/) || [])[1] || 0),
            s: Number((body.match(/s\s*:\s*(-?[\d.]+)/) || [])[1] || 1),
            rot: Number((body.match(/rot\s*:\s*(-?[\d.]+)/) || [])[1] || 0),
        };
    }
    return result;
}

function placementMatrix(icao, chartOffsets, placements) {
    let m = IDENTITY;
    const off = chartOffsets[icao];
    if (off) m = multiply(m, { ...IDENTITY, e: off.x || 0, f: off.y || 0 });
    const place = placements[icao];
    if (place) {
        if (place.x || place.y) m = multiply(m, { ...IDENTITY, e: place.x, f: place.y });
        if (Number.isFinite(place.s) && place.s !== 1) m = multiply(m, { ...IDENTITY, a: place.s, d: place.s });
        if (Number.isFinite(place.rot) && place.rot) {
            const rad = (place.rot * Math.PI) / 180;
            m = multiply(m, { a: Math.cos(rad), b: Math.sin(rad), c: -Math.sin(rad), d: Math.cos(rad), e: 0, f: 0 });
        }
    }
    return m;
}

function pointInPolygon(x, y, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const xi = points[i].x;
        const yi = points[i].y;
        const xj = points[j].x;
        const yj = points[j].y;
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

function classifyLabel(label, aprons) {
    const text = label.text;
    const upperText = text.toUpperCase();
    const fontFamily = String(label.fontFamily || '');
    const fontSize = String(label.fontSize || '');
    // Compass north arrows use the bold Inter/Calibri template font at
    // 3.52778px, while taxiway letters use Metropolis at 3.175px. Keep the
    // compass out of the taxiway designators so it is never gold or counted
    // as a taxiway letter.
    if (/^[NSEW]$/.test(upperText) && /^(?:Inter|Calibri)\b/i.test(fontFamily) &&
        /^3\.52/.test(fontSize)) return 'compass';
    if (/^FUEL\b/.test(upperText)) return 'fuel';
    if (/^HANGAR/.test(upperText)) return 'hangar';
    if (/APRON\b/.test(upperText)) return 'apron';
    if (/^(TERMINAL|CONTROL TOWER|CARGO|GROUND CREW|FIRE|TRAINING|CONTROL|TOWER|STATION|HELIPAD|BRIDGE|FBO)\b/.test(upperText)) return 'building';
    if (/^[0-9]{1,3}$/.test(text)) {
        for (const apron of aprons) {
            if (pointInPolygon(label.x, label.y, apron.points)) return 'stand';
        }
    }
    if (/^[0-9]{1,2}[LCR]$/.test(text) || /^[0-9]{1,2}$/.test(text)) return 'runway';
    if (/^HS[0-9]*$/.test(upperText)) return 'other';
    // Taxiway designator: one/two letters or letters with up to two digits
    // and an optional trailing letter (A, B, A1, A13, B12S). Three-letter
    // facility words such as FBO/SHV/TVO are never taxiways.
    if (/^(?:[A-Z]{1,2}|[A-Z]{1,2}[0-9]{1,2}[A-Z]?)$/.test(text)) return 'taxiway';
    return 'other';
}

const offsets = readGroundOffsets();
const chartOffsets = readChartOffsets();
const placements = readChartPlacement();
const airports = {};
const summary = [];

for (const icao of readdirSync(mapsDir).sort()) {
    if (!/^[A-Z]{3,4}$/.test(icao)) continue;
    const groundName = [`${icao} Ground Chart.svg`, `${icao} Heliport Chart.svg`]
        .find(name => existsSync(join(mapsDir, icao, name)));
    if (!groundName) continue;
    const groundFile = join(mapsDir, icao, groundName);
    const groundSvg = readFileSync(groundFile, 'utf8');
    const page = readViewBox(groundSvg);
    const ground = parseChart(groundFile, IDENTITY);

    const elements = { taxiwayLines: [], aprons: [], pavements: [], labels: [] };
    for (const shape of ground.shapes) {
        const layer = String(shape.layer || '').toLowerCase();
        const points = shape.points.map(p => [Number(p.x.toFixed(3)), Number(p.y.toFixed(3))]);
        if (layer.includes('taxiway line')) {
            elements.taxiwayLines.push({ points, closed: shape.closed });
        } else if (layer.includes('taxiway') && layer.includes('ramp')) {
            elements.aprons.push({ points, closed: shape.closed });
        } else if (layer.includes('runway') && layer.includes('building')) {
            elements.pavements.push({ points, closed: shape.closed });
        }
    }

    const apronPolygons = elements.aprons.map(item => ({ points: item.points.map(([x, y]) => ({ x, y })) }));
    const seen = new Set();
    for (const label of ground.labels) {
        // The original chart clips its page to the SVG viewBox. Labels placed
        // outside that page are not visible on the chart, so they are not part
        // of the visible overlay either.
        if (label.x < page.x || label.x > page.x + page.width ||
            label.y < page.y || label.y > page.y + page.height) continue;
        const kind = classifyLabel(label, apronPolygons);
        if (kind === 'other') continue;
        const key = `${kind}|${label.text}|${label.x.toFixed(2)}|${label.y.toFixed(2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        elements.labels.push({
            kind,
            text: label.text,
            x: Number(label.x.toFixed(3)),
            y: Number(label.y.toFixed(3)),
            rotate: Number(label.rotate.toFixed(2)),
            centered: !!label.centered,
        });
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const group of ['taxiwayLines', 'aprons', 'pavements']) {
        for (const shape of elements[group]) {
            for (const [x, y] of shape.points) {
                minX = Math.min(minX, x); minY = Math.min(minY, y);
                maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
            }
        }
    }
    for (const label of elements.labels) {
        minX = Math.min(minX, label.x); minY = Math.min(minY, label.y);
        maxX = Math.max(maxX, label.x); maxY = Math.max(maxY, label.y);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        minX = page.x; minY = page.y;
        maxX = page.x + page.width; maxY = page.y + page.height;
    }

    // The overlay and the original chart share the chart page coordinate system.
    // The camera shows the whole A4 page, so the original artwork is visible
    // edge to edge with the layout on top.
    const counts = {
        taxiwayLines: elements.taxiwayLines.length,
        taxiwayLabels: elements.labels.filter(item => item.kind === 'taxiway').length,
        gates: elements.labels.filter(item => item.kind === 'stand').length,
        fuel: elements.labels.filter(item => item.kind === 'fuel').length,
        hangars: elements.labels.filter(item => item.kind === 'hangar').length,
        runwayNumbers: elements.labels.filter(item => item.kind === 'runway').length,
        aprons: elements.aprons.length,
        pavements: elements.pavements.length,
        buildings: elements.labels.filter(item => item.kind === 'building').length,
        apronLabels: elements.labels.filter(item => item.kind === 'apron').length,
    };
    airports[icao] = {
        source: [groundName],
        // 9.1.3: the same published frequencies the radar and the Windows app
        // use (src/data/AirportInfo.js). The ground view shows CTR, TWR and GND
        // in its three-role strip; a chart-only field has no record and gets null.
        frequency: airportInfo[icao] ? airportInfo[icao].frequency : null,
        chart: {
            file: groundName,
            viewBox: {
                x: Number(page.x.toFixed(3)), y: Number(page.y.toFixed(3)),
                width: Number(page.width.toFixed(3)), height: Number(page.height.toFixed(3)),
            },
        },
        view: {
            x: Number(page.x.toFixed(3)),
            y: Number(page.y.toFixed(3)),
            width: Number(page.width.toFixed(3)),
            height: Number(page.height.toFixed(3)),
            rotation: 0,
        },
        bounds: {
            minX: Number(minX.toFixed(3)), minY: Number(minY.toFixed(3)),
            maxX: Number(maxX.toFixed(3)), maxY: Number(maxY.toFixed(3)),
        },
        counts,
        elements,
    };
    const missing = [];
    if (!counts.taxiwayLines) missing.push('taxiway lines');
    if (!counts.taxiwayLabels) missing.push('taxiway letters');
    if (!counts.gates) missing.push('gates/stands');
    if (!counts.fuel) missing.push('fuel');
    if (!counts.hangars) missing.push('hangars');
    summary.push(`${icao}: lines ${counts.taxiwayLines}, letters ${counts.taxiwayLabels}, gates ${counts.gates}, fuel ${counts.fuel}, hangars ${counts.hangars}, aprons ${counts.aprons}` +
        (missing.length ? ` | chart has no ${missing.join(', ')}` : ''));
}

const payload = {
    version: '9.1.5',
    generated: new Date().toISOString(),
    source: 'public/assets/maps/<ICAO>/<ICAO> Ground Chart.svg (Treelon/ptfs-charts original, unchanged)',
    license: 'CC BY-SA 4.0',
    attribution: 'The PTFS Charts are available at https://github.com/Treelon/ptfs-charts , and are licensed under the CC BY SA 4.0.',
    coordinateSystem: 'Original chart page SVG coordinates (viewBox). The overlay is drawn over the unchanged original chart.',
    airports,
};

const lines = [];
lines.push('{');
lines.push(`  "version": ${JSON.stringify(payload.version)},`);
lines.push(`  "generated": ${JSON.stringify(payload.generated)},`);
lines.push(`  "source": ${JSON.stringify(payload.source)},`);
lines.push(`  "license": ${JSON.stringify(payload.license)},`);
lines.push(`  "attribution": ${JSON.stringify(payload.attribution)},`);
lines.push(`  "coordinateSystem": ${JSON.stringify(payload.coordinateSystem)},`);
lines.push('  "airports": {');
const codes = Object.keys(airports);
codes.forEach((code, index) => {
    const value = JSON.stringify(airports[code]);
    lines.push(`    ${JSON.stringify(code)}: ${value}${index + 1 < codes.length ? ',' : ''}`);
});
lines.push('  }');
lines.push('}');
writeFileSync(outFile, lines.join('\n') + '\n');

console.log(summary.join('\n'));
console.log(`\n${codes.length} airports, ${(readFileSync(outFile).length / 1024).toFixed(1)} KiB -> ${outFile}`);
