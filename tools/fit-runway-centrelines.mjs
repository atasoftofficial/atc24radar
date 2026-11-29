// ATASOFT: measure where the runways REALLY are, from how aircraft move.
//
// WHY: a chart is one rigid drawing, so a single (x, y) correction can only
// ever fix one runway - line up 15/33 and 11/29 goes off, exactly what was
// seen at IPPH. This tool measures each runway separately from the live feed
// (aircraft rolling out, taking off or on short final), so we can see whether
// the chart is merely shifted or also ROTATED/scaled against reality. A
// rotated drawing needs a rotation, not more translation.
//
// WHAT IT DOES
//   1. reads src/data/RunwayThresholds.js (the app's own runway lines: a
//      threshold + inbound course, already carrying ChartOffsets.js)
//   2. reads one or more trail stores (cache/trails.json format:
//      { trails: { callsign: [[x, y, alt, onGround], ...] } } - the watcher's
//      own snapshot files work too)
//   3. cuts every track near the field into straight segments
//   4. matches each straight segment to the runway it is aligned with and
//      records, per runway: the measured axis, the signed perpendicular gap
//      and how much of the runway it covered
//   5. prints the per-runway result and the single rigid correction
//      (rotation about the airport reference + translation) that best fits
//      ALL of them, with its leftover error
//
//   node tools/fit-runway-centrelines.mjs --icao IPPH [--trails f1,f2] [--dry]
//
// Run from the project root. Needs traffic: a runway with no recent roll,
// take-off or final shows up as "no data".

import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const ICAO = (argOf('--icao', 'IPPH') || '').toUpperCase();
const TRAIL_FILES = (argOf('--trails', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const FT_PER_UNIT = 183.7;
const MATCH_MAX_PERP = 1.5;     // units (275 ft) - how far off a runway a track may sit
const MATCH_MAX_AXIS = 8;       // degrees
const SEG_MIN_LEN = 1.2;        // units (220 ft) per straight segment
const SEG_MAX_WID = 0.2;        // units - straightness gate
const SEG_MIN_PTS = 5;

// --- read a data file ------------------------------------------------------
const read = p => fs.readFileSync(p, 'utf8');

// --- runway lines (threshold + inbound course) ------------------------------
const thresholds = {};
for (const m of read('src/data/RunwayThresholds.js')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] !== ICAO) continue;
    thresholds[m[2]] = { rwy: m[2], x: +m[3], y: +m[4], hdg: ((+m[5] % 360) + 360) % 360 };
}
if (!Object.keys(thresholds).length) {
    console.error(`no runway thresholds found for ${ICAO} in src/data/RunwayThresholds.js`);
    process.exit(2);
}

// --- airport reference (rotation pivot) -------------------------------------
let ref = { x: 0, y: 0 };
const off = new RegExp(`"${ICAO}":\\s*\\{\\s*zoom:\\s*[\\d.]+,\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+)`).exec(read('src/data/GroundOffsets.js'));
if (off) ref = { x: +off[1], y: +off[2] };

// --- current chart correction (so the report is "how far from what we ship") -
let chart = { x: 0, y: 0 };
const co = new RegExp(`"${ICAO}":\\s*\\{\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+)`).exec(read('src/data/ChartOffsets.js'));
if (co) chart = { x: +co[1], y: +co[2] };

// --- trails -----------------------------------------------------------------
const files = TRAIL_FILES.length ? TRAIL_FILES : ['cache/trails.json'];
const tracks = {};
for (const f of files) {
    if (!fs.existsSync(f)) { console.warn(`skip (missing): ${f}`); continue; }
    let json;
    try { json = JSON.parse(read(f)); } catch (e) { console.warn(`skip (bad json): ${f}: ${e.message}`); continue; }
    const store = json.trails || json;
    for (const [k, pts] of Object.entries(store)) {
        if (!Array.isArray(pts) || pts.length < SEG_MIN_PTS) continue;
        const clean = pts.filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
            .map(p => ({ x: p[0] / 100, y: p[1] / 100, alt: p[2] ?? 0, g: p[3] ?? 0 }));
        if (clean.length < SEG_MIN_PTS) continue;
        if (!tracks[k] || clean.length > tracks[k].length) tracks[k] = clean;
    }
}

const bearing = (ax, ay, bx, by) => ((Math.atan2(bx - ax, -(by - ay)) * 180 / Math.PI) + 360) % 360;
const signedAxisDiff = (a, b) => {         // both mod 180
    let d = ((a - b) % 180 + 180) % 180;
    if (d > 90) d -= 180;
    return d;
};
const tls = P => {
    const n = P.length;
    const cx = P.reduce((s, p) => s + p.x, 0) / n, cy = P.reduce((s, p) => s + p.y, 0) / n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P) { const dx = p.x - cx, dy = p.y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
    let tmin = 1e9, tmax = -1e9, wmax = 0;
    for (const p of P) {
        const t = (p.x - cx) * ux + (p.y - cy) * uy, w = Math.abs(-(p.x - cx) * uy + (p.y - cy) * ux);
        tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); wmax = Math.max(wmax, w);
    }
    return { cx, cy, ux, uy, len: tmax - tmin, wid: 2 * wmax, axis: ((Math.atan2(ux, -uy) * 180 / Math.PI) + 360) % 180 };
};
// straight runs: simplify the drawn track to its corners (Douglas-Peucker) -
// every edge of the result is a straight run of the movement.
function simplifyIndices(pts, tol) {
    const keep = new Uint8Array(pts.length);
    keep[0] = 1; keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop();
        const ax = pts[i].x, ay = pts[i].y, bx = pts[j].x, by = pts[j].y;
        const dx = bx - ax, dy = by - ay;
        const L = Math.hypot(dx, dy) || 1;
        let maxD = -1, idx = -1;
        for (let k = i + 1; k < j; k++) {
            const d = Math.abs((pts[k].x - ax) * dy - (pts[k].y - ay) * dx) / L;
            if (d > maxD) { maxD = d; idx = k; }
        }
        if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([i, idx], [idx, j]); }
    }
    return [...keep.keys()].filter(i => keep[i]);
}

function straightSegments(track, tol = 0.05) {
    const idx = simplifyIndices(track, tol);
    const out = [];
    for (let i = 0; i + 1 < idx.length; i++) {
        const seg = track.slice(idx[i], idx[i + 1] + 1);
        if (seg.length < SEG_MIN_PTS) continue;
        const a = seg[0], b = seg[seg.length - 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) < SEG_MIN_LEN) continue;
        out.push(seg);
    }
    return out;
}

// --- collect per-runway measurements ----------------------------------------
const perRunway = {};
for (const rwy of Object.keys(thresholds)) perRunway[rwy] = [];

for (const [callsign, track] of Object.entries(tracks)) {
    // only the part of the movement that is on/near the pavement
    const near = track.filter(p => p.g === 1 || p.alt <= 1500);
    if (near.length < SEG_MIN_PTS) continue;
    for (const seg of straightSegments(near)) {
        const f = tls(seg);
        if (f.len < SEG_MIN_LEN) continue;
        let best = null;
        for (const rwy of Object.keys(thresholds)) {
            const t = thresholds[rwy];
            const u = { x: Math.sin(t.hdg * Math.PI / 180), y: -Math.cos(t.hdg * Math.PI / 180) };
            const n = { x: u.y, y: -u.x };
            const perp = (f.cx - t.x) * n.x + (f.cy - t.y) * n.y;
            const along = (f.cx - t.x) * u.x + (f.cy - t.y) * u.y;
            const dAxis = Math.abs(signedAxisDiff(f.axis, t.hdg % 180));
            if (dAxis > MATCH_MAX_AXIS || Math.abs(perp) > MATCH_MAX_PERP || along < -1.0) continue;
            if (!best || Math.abs(perp) < Math.abs(best.perp)) best = { rwy, perp, along, dAxis: signedAxisDiff(f.axis, t.hdg % 180), len: f.len, wid: f.wid, axis: f.axis, cx: f.cx, cy: f.cy };
        }
        if (best) perRunway[best.rwy].push({ callsign, ...best });
    }
}

// --- report -----------------------------------------------------------------
console.log(`\n${ICAO} - runway centrelines measured from live tracks (1 unit = ${FT_PER_UNIT} ft)`);
console.log(`chart correction in use: x=${chart.x} y=${chart.y}\n`);

const measured = [];
for (const rwy of Object.keys(thresholds).sort()) {
    const t = thresholds[rwy];
    const list = perRunway[rwy];
    if (!list.length) {
        console.log(`  RWY ${rwy.padEnd(3)}  no data (no roll / take-off / final seen yet)`);
        continue;
    }
    const wsum = list.reduce((s, m) => s + m.len, 0);
    const perp = list.reduce((s, m) => s + m.perp * m.len, 0) / wsum;
    const dAxis = list.reduce((s, m) => s + m.dAxis * m.len, 0) / wsum;
    const cover = list.reduce((s, m) => s + m.len, 0);
    console.log(`  RWY ${rwy.padEnd(3)}  app line ${t.hdg}\u00b0 at (${t.x}, ${t.y})`);
    console.log(`           measured: axis ${(t.hdg % 180 + dAxis).toFixed(2)}\u00b0 (${dAxis >= 0 ? '+' : ''}${dAxis.toFixed(2)}\u00b0 vs the app line), perpendicular gap ${perp >= 0 ? '+' : ''}${perp.toFixed(3)} u = ${(perp * FT_PER_UNIT).toFixed(0)} ft`);
    console.log(`           from ${list.length} segment(s), ${cover.toFixed(1)} u of track (${(cover * 1000 / 33.07).toFixed(0)} m)`);
    list.sort((a, b) => b.len - a.len).slice(0, 4).forEach(m =>
        console.log(`             - ${m.callsign} len ${m.len.toFixed(2)} u, perp ${(m.perp * FT_PER_UNIT).toFixed(0)} ft, axis ${m.dAxis.toFixed(2)}\u00b0`));
    measured.push({ rwy, t, perp, dAxis, w: wsum });
}

if (measured.length) {
    // least squares rigid fit: rotation delta about the airport reference, then a translation
    const dRot = measured.reduce((s, m) => s + m.dAxis * m.w, 0) / measured.reduce((s, m) => s + m.w, 0);
    const rad = dRot * Math.PI / 180;
    // moving the chart by +dRot about `ref` moves each runway line sideways by
    // dRot * perpendicular(A - ref); plus the translation we solve for.
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const m of measured) {
        const t = m.t;
        const u = { x: Math.sin(t.hdg * Math.PI / 180), y: -Math.cos(t.hdg * Math.PI / 180) };
        const n = { x: u.y, y: -u.x };
        // where the runway line sits once the drawing is rotated
        const rot = { x: -(t.y - ref.y) * rad, y: (t.x - ref.x) * rad };
        const residual = m.perp - (rot.x * n.x + rot.y * n.y);   // what the translation still has to cover
        a11 += n.x * n.x; a12 += n.x * n.y; a22 += n.y * n.y;
        b1 += n.x * residual; b2 += n.y * residual;
    }
    const det = a11 * a22 - a12 * a12;
    let dx = 0, dy = 0;
    if (Math.abs(det) > 1e-9) { dx = (b1 * a22 - b2 * a12) / det; dy = (a11 * b2 - a12 * b1) / det; }
    console.log(`\nbest rigid correction for every measured runway:`);
    console.log(`   rotate ${dRot.toFixed(3)}\u00b0 about the reference (${ref.x}, ${ref.y}) and translate x=${dx.toFixed(3)} y=${dy.toFixed(3)} u`);
    console.log(`   -> ChartOffsets.js  "${ICAO}": { x: ${dx.toFixed(2)}, y: ${dy.toFixed(2)}, rot: ${dRot.toFixed(2)} }`);
    console.log(`   (current entry has no rotation: ${JSON.stringify(chart)})`);
    for (const m of measured) {
        const t = m.t;
        const u = { x: Math.sin(t.hdg * Math.PI / 180), y: -Math.cos(t.hdg * Math.PI / 180) };
        const n = { x: u.y, y: -u.x };
        const rot = { x: -(t.y - ref.y) * rad, y: (t.x - ref.x) * rad };
        const left = m.perp - (rot.x * n.x + rot.y * n.y) - (dx * n.x + dy * n.y);
        console.log(`   RWY ${m.rwy.padEnd(3)} leftover after the fit: ${(left * FT_PER_UNIT).toFixed(0)} ft`);
    }
}
console.log('');
