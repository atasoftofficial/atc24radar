// ATASOFT: build one of our map charts from the published PTFS chart artwork.
//
// WHY: the charts in public/assets/maps/<ICAO>/ have to sit exactly on the
// runways the aircraft really use. The published charts
// (github.com/Treelon/ptfs-charts, CC-BY-SA-4.0 - see ATTRIBUTION.md) are drawn
// on an A4 page in millimetres, so they need the alignment the guide describes:
// R = d_chart / d_game from two reference points, then rotate and offset.
//
// WHAT IT DOES
//   1. reads the published SVG and takes its airport layers exactly as drawn,
//      in their own order - nothing is hand-picked, re-drawn or cropped. Left
//      out are only (a) the one layer that is nothing but the 12 MB embedded
//      satellite imagery (98% of the published file) and (b) the chart's own
//      page furniture - the printed frame, crop marks, title block, north
//      arrow and Inkscape's dashed measurement guides. See DROP_RASTER and
//      FURNITURE below.
//   2. measures two reference pairs (opposite runway thresholds: the guide's
//      own recommendation) and solves scale + rotation + offset from them
//   3. writes public/assets/maps/<ICAO>/GROUND.svg with the SAME page
//      coordinate space as every other chart in the repo, and the placement
//      baked into one clearly-named root group:
//          <g id="<icao>-ground-chart" transform="translate(..) scale(..) rotate(..)">
//      so the chart needs no entry in ChartOffsets.js at all - and a chart
//      correction can never be applied twice by accident.
//
// Usage (from the project root):
//   node tools/build-chart-from-published.mjs --icao IPPH \
//        --src ".chart-src/IPPH_GROUND_pinned.svg" [--write] [--rigid-only]
//
// Without --write it only measures and prints. Unless --rigid-only is given,
// each drawn runway pavement is additionally fitted to its own runway line
// (see the "per-runway correction" section), because the published drawing's
// two runways disagree with each other by about 10% in length.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', '') || '').toUpperCase();
const SRC = argOf('--src', '');
const WRITE = args.includes('--write');
// Optional: fit each drawn runway to that runway's own line (see the
// "per-runway correction" section). OFF by default, deliberately: the drawing
// must stay ONE rigid picture - each runway's extra <g> moves that pavement
// 500-800 ft along its own runway, away from the taxiways, turning pads and
// ramp shapes drawn around it in the same artwork, and the app's own runway /
// approach lines are the ones that are measurable against the real pavement
// (aircraft roll on the pavement the drawing shows). Pass --fit-runways to get
// the per-runway version when only the drawn pavement matters.
const FIT_RUNWAYS = args.includes('--fit-runways');
if (!ICAO || !SRC) {
    console.error('usage: node tools/build-chart-from-published.mjs --icao IPPH --src <published.svg> [--write]');
    process.exit(2);
}

// EVERY top-level vector layer of the published chart is kept, in its own draw
// order - the published drawing is used as drawn, not a hand-picked subset.
// The only thing that is left out is the one layer that is nothing but
// embedded satellite imagery: it is ~12 MB of base64 (98% of the published
// file) and no other airport's chart in this repo carries raster imagery.
// A layer is treated as imagery if it contains a base64 data URI.
const DROP_EMPTY = true;   // "Screenshot" in the published file is an empty layer
const DROP_RASTER = true;  // "image1" - the 12 MB embedded satellite images
// Page furniture, not the airport drawing: "Layout" is the chart's own printed
// frame, crop marks, title block and north arrow, and "guides" is 336 dashed
// Inkscape measurement lines. Neither is part of an airport diagram and no
// other chart in this repo carries them, so keeping them draws a stray magenta
// box with corner marks around the field. Everything else is kept as published.
const FURNITURE = ['Layout', 'guides'];

// The page frame every other chart in this repo uses (see centre.js
// MAP_BOUNDS and #map-svg's viewBox). Keeping it means the app's coordinate
// space does not change: charts are drawn in world coordinates.
const PAGE = { w: 963.54999, h: 920.03003 };

// --- the guide's reference points, measured from the drawing itself ---------
// The guide (Zedruc, "How To Align Airport Layouts") says: pick reference points
// far apart - opposite runway thresholds work best - then
//   R = d_chart / d_game,  rotate, and offset the drawing onto its spot.
//
// Instead of picking pixels by hand, the two runway pavements in the published
// "Runways / Buildings" layer are found by PCA (centre, axis, length) and
// registered to the app's own runway lines (src/data/RunwayThresholds.js,
// derived from the approach charts and confirmed against live rollout tracks).
// The offset uses PERPENDICULAR registration only: a pavement may be drawn a
// little shifted ALONG its runway, and that must not drag the whole drawing.
const src = fs.readFileSync(SRC, 'utf8');

function drawPointsFromD(d) {
    const pts = [];
    const toks = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null;
    const take = () => parseFloat(toks[i++]);
    const push = () => pts.push([x, y]);
    while (i < toks.length) {
        const t = toks[i];
        if (/^[A-Za-z]$/.test(t)) { cmd = t; i++; } else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
        if (!cmd) { i++; continue; }
        switch (cmd) {
            case 'M': x = take(); y = take(); sx = x; sy = y; push(); break;
            case 'm': x += take(); y += take(); sx = x; sy = y; push(); break;
            case 'L': x = take(); y = take(); push(); break;
            case 'l': x += take(); y += take(); push(); break;
            case 'H': x = take(); push(); break;
            case 'h': x += take(); push(); break;
            case 'V': y = take(); push(); break;
            case 'v': y += take(); push(); break;
            case 'Z': case 'z': x = sx; y = sy; break;
            default: i++;
        }
    }
    return pts;
}
const pca = P => {
    const N = P.length;
    const cx = P.reduce((s, p) => s + p[0], 0) / N, cy = P.reduce((s, p) => s + p[1], 0) / N;
    let a = 0, b = 0, d = 0;
    for (const p of P) { const dx = p[0] - cx, dy = p[1] - cy; a += dx * dx; b += dy * dy; d += dx * dy; }
    const th = 0.5 * Math.atan2(2 * d, a - b), ux = Math.cos(th), uy = Math.sin(th);
    let tmin = 1e9, tmax = -1e9, wmax = 0;
    for (const p of P) { const t = (p[0] - cx) * ux + (p[1] - cy) * uy, w = Math.abs(-(p[0] - cx) * uy + (p[1] - cy) * ux); tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); wmax = Math.max(wmax, w); }
    return { cx, cy, ux, uy, len: tmax - tmin, wid: 2 * wmax };
};
const chartAxis = f => Math.atan2(f.uy, f.ux) * 180 / Math.PI;

const labelAt = [...src.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ name: m[1], at: m.index }));
const rwyLayer = labelAt.find(m => /runways/i.test(m.name));
if (!rwyLayer) { console.error('no "Runways / Buildings" layer in the published file'); process.exit(2); }
const rwyEnd = labelAt.filter(m => m.at > rwyLayer.at).reduce((a, m) => Math.min(a, m.at), src.length);
const rwySpan = src.slice(rwyLayer.at, rwyEnd);
const pavements = [];
for (const d of rwySpan.matchAll(/\bd="([^"]+)"/g)) {
    const pts = drawPointsFromD(d[1]);
    if (pts.length < 4) continue;
    const f = pca(pts);
    if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;   // long and thin = a runway
    pavements.push({ ...f, d: d[1] });
}

// the app's own runway lines (world)
const TH = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] !== ICAO) continue;
    TH[m[2]] = { x: +m[3], y: +m[4] };
}
const PAIRS = [['11', '29'], ['15', '33']].filter(([a, b]) => TH[a] && TH[b]);
if (!PAIRS.length) { console.error(`no runway lines for ${ICAO} in src/data/RunwayThresholds.js`); process.exit(2); }
const mod180 = a => ((a % 180) + 180) % 180;

const regs = [];
for (const [a, b] of PAIRS) {
    const wdx = TH[b].x - TH[a].x, wdy = TH[b].y - TH[a].y;
    const wLen = Math.hypot(wdx, wdy);
    const wAng = Math.atan2(wdy, wdx) * 180 / Math.PI;
    // the published page is quarter-turned: match (drawn axis - 90) to the world axis
    let best = null;
    for (const f of pavements) {
        const d = mod180(chartAxis(f) - 90 - wAng);
        const dd = Math.min(d, 180 - d);
        if (!best || dd < best.dd) best = { f, dd };
    }
    if (!best || best.dd > 8) { console.error(`no drawn pavement on the ${a}/${b} axis (best ${best ? best.dd.toFixed(2) : '-'} deg)`); process.exit(2); }
    // rotation this runway asks for (mod 180 - a runway is an undirected line)
    const rotI = ((wAng - chartAxis(best.f)) % 180 + 180) % 180;
    regs.push({ a, b, f: best.f, wLen, wAng, dx: wdx / wLen, dy: wdy / wLen, rotI });
}

// scale: the guide's R, but with the drawing's OWN printed runway lengths as
// the in-game distance. The chart's Labels layer carries them - "4375' 1333m"
// along 11/29 and "3660' 1116m" along 15/33 - so the scale comes from the
// drawing's own statement about itself, not from our threshold span (which can
// include the centreline tick beyond the pavement).
const FT_PER_UNIT = 183.7;
const DECLARED_FT = { '11/29': 4375, '15/33': 3660 };
const s = regs.reduce((n, r) => n + r.f.len * ((DECLARED_FT[`${r.a}/${r.b}`] || 0) / FT_PER_UNIT || r.wLen), 0)
        / regs.reduce((d, r) => d + r.f.len * r.f.len, 0);
const R = 1 / s;
const rot = (regs.reduce((a, r) => a + r.rotI, 0) / regs.length) * Math.PI / 180;
const cosR = Math.cos(rot), sinR = Math.sin(rot);

// offset: perpendicular registration - each pavement centre must land on its runway line
let tx = 0, ty = 0;
{
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const r of regs) {
        const nx = r.dy, ny = -r.dx;
        const mx = s * (r.f.cx * cosR - r.f.cy * sinR);
        const my = s * (r.f.cx * sinR + r.f.cy * cosR);
        const res = -((mx - TH[r.a].x) * nx + (my - TH[r.a].y) * ny);
        a11 += nx * nx; a12 += nx * ny; a22 += ny * ny;
        b1 += nx * res; b2 += ny * res;
    }
    const det = a11 * a22 - a12 * a12;
    if (det !== 0) { tx = (b1 * a22 - b2 * a12) / det; ty = (a11 * b2 - a12 * b1) / det; }
}

// The app also shifts every chart of this airport by its src/data/ChartOffsets.js
// entry when it places it (main.js chartOffsetTransform). That entry belongs to
// the APPROACH charts (and to the runway lines derived from them), so subtract
// it here: the baked placement plus the app's own shift must land the drawing
// exactly where it was measured, never twice.
const legacy = { x: 0, y: 0 };
try {
    const co = new RegExp(`"${ICAO}":\\s*\\{\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+)`)
        .exec(fs.readFileSync('src/data/ChartOffsets.js', 'utf8'));
    if (co) { legacy.x = +co[1]; legacy.y = +co[2]; }
} catch { /* no ChartOffsets.js - nothing to compensate */ }
tx -= legacy.x; ty -= legacy.y;

// where a chart point really ends up on the map: the baked placement PLUS the
// ChartOffsets shift the app adds back when it places the chart.
const toWorld = (p) => ({
    x: legacy.x + tx + s * (p.x * cosR - p.y * sinR),
    y: legacy.y + ty + s * (p.x * sinR + p.y * cosR)
});

console.log(`${ICAO}: fitting the published chart to the world (guide's method)`);
console.log(`  reference = the drawing's own runway pavements vs the app's runway lines`);
for (const r of regs) {
    console.log(`    RWY ${r.a}/${r.b}  drawn axis ${chartAxis(r.f).toFixed(3)} deg, length ${r.f.len.toFixed(2)} chart units`);
}
console.log(`  R = ${R.toFixed(5)}   scale = ${s.toFixed(6)} world units per chart unit`);
console.log(`  rotation            ${(rot * 180 / Math.PI).toFixed(4)} deg`);
console.log(`  offset              x ${tx.toFixed(4)}, y ${ty.toFixed(4)} world units  (ChartOffsets ${legacy.x},${legacy.y} already subtracted - the app adds it back)`);
console.log('  how each runway lands (after the transform):');
let worst = 0;
for (const r of regs) {
    const nx = r.dy, ny = -r.dx;
    const c = toWorld({ x: r.f.cx, y: r.f.cy });
    const perp = (c.x - TH[r.a].x) * nx + (c.y - TH[r.a].y) * ny;      // across-track
    const along = (c.x - TH[r.a].x) * r.dx + (c.y - TH[r.a].y) * r.dy; // along-track
    // axis the drawing reads after the transform
    const ma = { x: s * (r.f.ux * cosR - r.f.uy * sinR), y: s * (r.f.ux * sinR + r.f.uy * cosR) };
    const drawnAng = Math.atan2(ma.y, ma.x) * 180 / Math.PI;
    let dAxis = mod180(drawnAng - r.wAng); if (dAxis > 90) dAxis -= 180;
    const dLen = r.f.len * s - r.wLen;
    worst = Math.max(worst, Math.abs(perp));
    console.log(`    RWY ${r.a}/${r.b}  across ${(perp * 183.7).toFixed(0)} ft, along ${(along * 183.7).toFixed(0)} ft, axis ${dAxis.toFixed(3)} deg, length ${(dLen * 183.7).toFixed(0)} ft`);
}
console.log(`  worst across-track error: ${worst.toFixed(4)} u (${(worst * 183.7).toFixed(0)} ft)`);

// --- pull the layers we want out of the published file ----------------------

// A layer runs from its own label attribute to the next layer's label, which
// is how the whole toolchain reads these files (see measure-chart-runways.mjs).
const allLabels = [...src.matchAll(/inkscape:label="([^"]+)"/g)].map(m => m[1]);
function layerSpan(label) {
    const at = src.indexOf(`inkscape:label="${label}"`);
    if (at < 0) return null;
    // walk back to the start of the <g that carries this label
    const gStart = src.lastIndexOf('<g', at);
    if (gStart < 0) return null;
    let end = src.length;
    for (const other of allLabels) {
        if (other === label) continue;
        const i = src.indexOf(`inkscape:label="${other}"`, at + 1);
        if (i > 0) {
            const gs = src.lastIndexOf('<g', i);
            if (gs > gStart) end = Math.min(end, gs);
        }
    }
    // never run past the drawing's own closing </svg>: the LAST layer has no
    // following layer to stop it, and swallowing the root close would leave a
    // stray </svg> in the middle of the chart (which closes the app's map svg
    // early).
    const rootClose = src.lastIndexOf('</svg>');
    if (rootClose > gStart) end = Math.min(end, rootClose);
    return { text: src.slice(gStart, end), from: gStart, to: end };
}

const usable = [];
// All top-level layers, in document (draw) order - as published.
for (const label of allLabels) {
    const span = layerSpan(label);
    if (!span) continue;
    const bytes = span.text.length;
    const imgs = (span.text.match(/base64,/g) || []).length;
    if (DROP_RASTER && imgs > 0) {
        console.log(`  layer "${label}": ${bytes} bytes, ${imgs} embedded image(s) - LEFT OUT (satellite raster)`);
        continue;
    }
    if (DROP_EMPTY && bytes === 0) {
        console.log(`  layer "${label}": empty - left out`);
        continue;
    }
    if (FURNITURE.includes(label)) {
        console.log(`  layer "${label}": ${bytes} bytes - LEFT OUT (page furniture, not the airport)`);
        continue;
    }
    usable.push({ label, ...span });
    console.log(`  layer "${label}": ${bytes} bytes - kept`);
}
if (!usable.length) { console.error('nothing to write: no usable layer found'); process.exit(2); }

// --- optional per-runway correction (--fit-runways) -------------------------
// The published drawing is not perfectly rigid: its two runways disagree with
// each other by about 10% in length, so no single scale can land BOTH drawn
// pavements on their own runways - a rigid (guide-style) placement always
// leaves each pavement shifted a few hundred feet ALONG its own runway. This
// step gives each runway's own pavement path one extra transform that maps the
// pavement's two ends onto that runway's two thresholds: the guide's method
// again, computed for that single runway. Only the runway pavement moves;
// everything else stays one rigid drawing.
const runwayFixes = [];
if (FIT_RUNWAYS) {
    const Rc = Math.cos(rot), Rs = Math.sin(rot);
    const toWorldP = (x, y) => ({ x: legacy.x + tx + s * (x * Rc - y * Rs), y: legacy.y + ty + s * (x * Rs + y * Rc) });
    const toLocalP = (wx, wy) => {
        const dx = (wx - legacy.x - tx) / s, dy = (wy - legacy.y - ty) / s;
        return { x: dx * Rc + dy * Rs, y: -dx * Rs + dy * Rc };
    };
    for (const r of regs) {
        const { cx, cy, ux, uy, len } = r.f;
        const e1 = { x: cx - ux * len / 2, y: cy - uy * len / 2 };
        const e2 = { x: cx + ux * len / 2, y: cy + uy * len / 2 };
        const w1 = toWorldP(e1.x, e1.y), w2 = toWorldP(e2.x, e2.y);
        const TA = TH[r.a], TB = TH[r.b];
        const dist = (p, t) => Math.hypot(p.x - t.x, p.y - t.y);
        const straight = dist(w1, TA) + dist(w2, TB) <= dist(w1, TB) + dist(w2, TA);
        const srcA = straight ? e1 : e2, srcB = straight ? e2 : e1;
        const LA = toLocalP(TA.x, TA.y), LB = toLocalP(TB.x, TB.y);
        const vx = srcB.x - srcA.x, vy = srcB.y - srcA.y;
        const wx = LB.x - LA.x, wy = LB.y - LA.y;
        const k = Math.hypot(wx, wy) / Math.hypot(vx, vy);
        const phi = Math.atan2(wy, wx) - Math.atan2(vy, vx);
        const cp = Math.cos(phi), sp = Math.sin(phi);
        const a = k * cp, b = k * sp, c = -k * sp, d = k * cp;
        const e = LA.x - (a * srcA.x + c * srcA.y);
        const f = LA.y - (b * srcA.x + d * srcA.y);
        runwayFixes.push({
            rwy: `${r.a}/${r.b}`, d: r.f.d,
            matrix: `matrix(${a.toFixed(6)},${b.toFixed(6)},${c.toFixed(6)},${d.toFixed(6)},${e.toFixed(4)},${f.toFixed(4)})`,
        });
        console.log(`  runway fix ${r.a}/${r.b}: scale ${k.toFixed(5)}, rotate ${(phi * 180 / Math.PI).toFixed(3)} deg (its own R and offset)`);
    }
}
function applyRunwayFixes(text) {
    for (const fx of runwayFixes) {
        const at = text.indexOf(`d="${fx.d}"`);
        if (at < 0) { console.warn(`  runway fix ${fx.rwy}: path not found in the layer`); continue; }
        const start = text.lastIndexOf('<path', at);
        const close = text.indexOf('/>', at);
        if (start < 0 || close < 0) continue;
        text = text.slice(0, start) + `<g transform="${fx.matrix}">` + text.slice(start, close + 2) + '</g>' + text.slice(close + 2);
    }
    return text;
}

const body = usable.map(k => (/runways/i.test(k.label) && runwayFixes.length ? applyRunwayFixes(k.text) : k.text)).join('\n');
const total = body.length;
console.log(`  keeping ${usable.length} layer(s), ${total} bytes of artwork`);

// --- write the chart --------------------------------------------------------
const out = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- ATASOFT: built from the published PTFS chart artwork
     (github.com/Treelon/ptfs-charts, CC-BY-SA-4.0 - see ATTRIBUTION.md).
     Vector layers only; the published satellite imagery layers are not used.
     Generated by tools/build-chart-from-published.mjs - do not hand-edit.
     Registered to this airport's own runway lines (the guide's method:
     R = d_chart / d_game from the drawn runways): R = ${R.toFixed(5)},
     rotation ${(rot * 180 / Math.PI).toFixed(4)} deg, scale ${s.toFixed(6)}. -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="http://www.w3.org/2000/svg"
     width="${PAGE.w}" height="${PAGE.h}" viewBox="0 0 ${PAGE.w} ${PAGE.h}" fill="none" version="1.1" id="svg859" xml:space="preserve">
<g id="${ICAO.toLowerCase()}-ground-chart" transform="translate(${tx.toFixed(4)},${ty.toFixed(4)}) scale(${s.toFixed(6)}) rotate(${(rot * 180 / Math.PI).toFixed(4)})" data-chart-placement="R=${R.toFixed(6)} rot=${(rot * 180 / Math.PI).toFixed(4)}">
${body}
</g>
</svg>
`;

const dest = path.join('public', 'assets', 'maps', ICAO, 'GROUND.svg');
if (!WRITE) {
    console.log(`\n  would write ${dest} (${out.length} bytes) - pass --write to do it`);
    process.exit(0);
}
if (fs.existsSync(dest)) {
    const bak = dest + '.prepublished-backup';
    if (!fs.existsSync(bak)) { fs.copyFileSync(dest, bak); console.log(`  backup: ${bak}`); }
}
fs.writeFileSync(dest, out);
console.log(`\n  wrote ${dest} (${out.length} bytes)`);
