// ATASOFT diagnostic: how far is each runway's DRAWN pavement from the app's
// own runway line (the yellow "APP line")?
//
// WHY: the app draws its runway line from src/data/RunwayThresholds.js, which
// tools/build-runway-thresholds.mjs derives from the approach charts' 4NM
// Centreline groups. The ground chart draws its own pavement. If the two are
// built from different artwork they can disagree, and then a live aircraft
// looks off the runway even though everything is "correct" on its own.
//
// WHAT IT DOES: reads the ground chart's root transform, brings its drawn
// runway centre lines into world coordinates, matches each one to the runway
// whose heading it is closest to, and reports the perpendicular offset (both
// ends), the axis error and the extra rotation a correction would need.
// It then fits the SMALLEST affine correction (shear/rotate/scale/translate of
// the whole drawing) that puts every runway of the airport exactly on its own
// line - that is the correction a chart needs when its two runways are not
// drawn consistently with each other, because no single translation can fix
// one without breaking the other.
//
// Run from the project root:
//   node tools/measure-runway-alignment.mjs --icao IPPH
//   node tools/measure-runway-alignment.mjs --icao IPPH --fit     (also print the fix)

import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', '') || '').toUpperCase();
const FIT = args.includes('--fit');
if (!ICAO) { console.error('usage: node tools/measure-runway-alignment.mjs --icao IPPH [--fit]'); process.exit(2); }

const FT_PER_UNIT = 183.7;

// --- the app's own lines (RunwayThresholds.js, ChartOffsets already inside) ---
const thresholds = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] === ICAO) thresholds[m[2]] = { rwy: m[2], x: +m[3], y: +m[4], hdg: ((+m[5] % 360) + 360) % 360 };
}

// --- chart offset (ChartOffsets.js) and the chart's baked placement ----------
const chartOffsets = {};
for (const m of fs.readFileSync('src/data/ChartOffsets.js', 'utf8')
    .matchAll(/"([A-Z]{4})":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+)/g)) chartOffsets[m[1]] = { x: +m[2], y: +m[3] };
const OFF = chartOffsets[ICAO] || { x: 0, y: 0 };

const file = `public/assets/maps/${ICAO}/GROUND.svg`;
const text = fs.readFileSync(file, 'utf8');
const rm = /id="[^"]*ground-chart[^"]*"\s*transform="translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*scale\(\s*([\d.]+)\s*\)\s*rotate\(\s*(-?[\d.]+)\s*\)/.exec(text);
if (!rm) { console.error('could not read the ground chart root transform'); process.exit(2); }
const T = { tx: +rm[1], ty: +rm[2], s: +rm[3], rot: +rm[4] };
const R = T.rot * Math.PI / 180, cosR = Math.cos(R), sinR = Math.sin(R);
// chart-local -> world, including the world shift main.js adds when it places it
const toWorld = (x, y) => ({
    x: OFF.x + T.tx + T.s * (x * cosR - y * sinR),
    y: OFF.y + T.ty + T.s * (x * sinR + y * cosR)
});

// --- path points (same tokenizer as the rest of the tools) ------------------
function pointsFromD(d) {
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
            case 'C': case 'c': { take(); take(); take(); take(); const ex = take(), ey = take(); if (cmd === 'C') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'S': case 's': case 'Q': case 'q': { take(); take(); const ex = take(), ey = take(); if (cmd === 'S' || cmd === 'Q') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'T': case 't': { const ex = take(), ey = take(); if (cmd === 'T') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'A': case 'a': { take(); take(); take(); take(); take(); const ex = take(), ey = take(); if (cmd === 'A') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            default: i++;
        }
    }
    return pts;
}
const tls = P => {
    const N = P.length;
    const cx = P.reduce((s, p) => s + p[0], 0) / N, cy = P.reduce((s, p) => s + p[1], 0) / N;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P) { const dx = p[0] - cx, dy = p[1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
    let tmin = 1e9, tmax = -1e9, wmax = 0;
    for (const p of P) {
        const t = (p[0] - cx) * ux + (p[1] - cy) * uy, w = Math.abs(-(p[0] - cx) * uy + (p[1] - cy) * ux);
        tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); wmax = Math.max(wmax, w);
    }
    return { cx, cy, ux, uy, len: tmax - tmin, wid: 2 * wmax };
};
const axisDiff = (a, b) => { let d = ((a - b) % 180 + 180) % 180; return d > 90 ? 180 - d : d; };
const bearing = (ux, uy) => (Math.atan2(ux, -uy) * 180 / Math.PI + 360) % 360;

// --- the chart's drawn runway pavements (world space) -----------------------
const marks = [...text.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ name: m[1], at: m.index }));
const rwyLayer = marks.find(m => /runways/i.test(m.name));
if (!rwyLayer) { console.error('no "Runways / Buildings" layer in the chart'); process.exit(2); }
const spanEnd = marks.filter(m => m.at > rwyLayer.at).reduce((a, m) => Math.min(a, m.at), text.length);
const span = text.slice(rwyLayer.at, spanEnd);

const pavements = [];
for (const d of span.matchAll(/\bd="([^"]+)"/g)) {
    const local = pointsFromD(d[1]);
    if (local.length < 4) continue;
    const f = tls(local);
    if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;
    const c = toWorld(f.cx, f.cy);
    // direction: take two ends of the fitted axis and map them, so the chart's
    // own rotate/scale cannot skew the axis we report
    const p1 = toWorld(f.cx - f.ux * f.len / 2, f.cy - f.uy * f.len / 2);
    const p2 = toWorld(f.cx + f.ux * f.len / 2, f.cy + f.uy * f.len / 2);
    pavements.push({
        c, p1, p2, len: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        axis: bearing((p2.x - p1.x) / (f.len || 1), (p2.y - p1.y) / (f.len || 1)),
        width: f.wid * T.s, path: d[1].slice(0, 40)
    });
}

// --- match each runway to the pavement with the closest axis ---------------
console.log(`${ICAO}  chart ${file}`);
console.log(`  root transform translate(${T.tx},${T.ty}) scale(${T.s}) rotate(${T.rot})   ChartOffsets ${OFF.x},${OFF.y}`);
console.log(`  long thin shapes in the runway layer: ${pavements.length}`);
console.log('');

const matched = [];
for (const rwy of Object.values(thresholds)) {
    let best = null;
    for (const p of pavements) {
        const d = axisDiff(p.axis, rwy.hdg);
        if (!best || d < best.d) best = { p, d };
    }
    if (!best || best.d > 8) { console.log(`  ${ICAO}-${rwy.rwy}: no pavement found on this axis (best ${best ? best.d.toFixed(2) : '-'} deg)`); continue; }
    const p = best.p;
    // the app's line: through the threshold, along its inbound course
    const u = { x: Math.sin(rwy.hdg * Math.PI / 180), y: -Math.cos(rwy.hdg * Math.PI / 180) };
    const n = { x: u.y, y: -u.x };
    const perpAt = (q) => (q.x - rwy.x) * n.x + (q.y - rwy.y) * n.y;
    const mid = { x: (p.p1.x + p.p2.x) / 2, y: (p.p1.y + p.p2.y) / 2 };
    const offMid = perpAt(mid), off1 = perpAt(p.p1), off2 = perpAt(p.p2);
    console.log(`  ${ICAO}-${rwy.rwy.padEnd(3)} app line (${rwy.x.toFixed(1)}, ${rwy.y.toFixed(1)}) hdg ${rwy.hdg}`);
    console.log(`        drawn pavement centre (${mid.x.toFixed(2)}, ${mid.y.toFixed(2)}) axis ${p.axis.toFixed(2)} length ${p.len.toFixed(2)} u (${(p.len * FT_PER_UNIT).toFixed(0)} ft)`);
    console.log(`        perpendicular offset: mid ${offMid.toFixed(3)} u (${(offMid * FT_PER_UNIT).toFixed(0)} ft)   end1 ${off1.toFixed(3)}   end2 ${off2.toFixed(3)}   axis error ${(p.axis - rwy.hdg).toFixed(2)} deg`);
    matched.push({ rwy, mid, p });
}

if (!FIT || matched.length < 2) {
    if (FIT) console.log('\n  need at least two matched runways to fit a correction');
    process.exit(0);
}

// --- smallest affine correction that lands every runway on its own line -----
// B(p) = M p + t must keep each runway's direction and put each runway's drawn
// centre ON that runway's app line: 4 linear constraints per airport, 6
// unknowns (a,b,c,d,e,f) - solved at minimum norm so the rest of the chart
// moves as little as possible.
const rows = [];   // each row: coefficients of (a,b,c,d,e,f) and the constant
for (const { rwy, mid } of matched) {
    const u = { x: Math.sin(rwy.hdg * Math.PI / 180), y: -Math.cos(rwy.hdg * Math.PI / 180) };
    const n = { x: u.y, y: -u.x };
    // 1) direction: (M u) . n = 0   ->  nx*(a*ux + c*uy) + ny*(b*ux + d*uy) = 0
    rows.push({ coef: [n.x * u.x, n.y * u.x, n.x * u.y, n.y * u.y, 0, 0], rhs: 0 });
    // 2) position: n . (M mid + t) = n . q   where q is the app line point
    rows.push({ coef: [n.x * mid.x, n.y * mid.x, n.x * mid.y, n.y * mid.y, n.x, n.y], rhs: n.x * rwy.x + n.y * rwy.y });
}
const A = rows.map(r => r.coef), b = rows.map(r => r.rhs);
// x = A^T (A A^T)^-1 b
const solve = (M, v) => {
    const n = v.length, m = M.map(r => [...r]), x = [...v];
    for (let i = 0; i < n; i++) {
        let p = i;
        for (let k = i + 1; k < n; k++) if (Math.abs(m[k][i]) > Math.abs(m[p][i])) p = k;
        [m[i], m[p]] = [m[p], m[i]]; [x[i], x[p]] = [x[p], x[i]];
        const d = m[i][i] || 1e-12;
        for (let k = i + 1; k < n; k++) {
            const f = m[k][i] / d;
            for (let j = i; j < n; j++) m[k][j] -= f * m[i][j];
            x[k] -= f * x[i];
        }
    }
    for (let i = n - 1; i >= 0; i--) {
        let s = x[i];
        for (let j = i + 1; j < n; j++) s -= m[i][j] * x[j];
        x[i] = s / (m[i][i] || 1e-12);
    }
    return x;
};
const AAT = A.map(r1 => A.map(r2 => r1.reduce((s, v, i) => s + v * r2[i], 0)));
const lam = solve(AAT, b);
const sol = A[0].map((_, j) => A.reduce((s, r, i) => s + r[j] * lam[i], 0));
const [a, bb, c, d, e, f] = sol.map(v => 1 * 0 + v);   // delta from identity below
const M = [[1 + a, c], [bb, 1 + d]], t = [e, f];

// report the effective world-space move at each runway and at the field centre
const moveAt = (p) => ({ x: M[0][0] * p.x + M[0][1] * p.y + t[0] - p.x, y: M[1][0] * p.x + M[1][1] * p.y + t[1] - p.y });
console.log('\n  SMALLEST AFFINE CORRECTION (world units)');
console.log(`     matrix a=${M[0][0].toFixed(6)} b=${M[1][0].toFixed(6)} c=${M[0][1].toFixed(6)} d=${M[1][1].toFixed(6)} e=${t[0].toFixed(4)} f=${t[1].toFixed(4)}`);
const cxAll = matched.reduce((s, m) => s + m.mid.x, 0) / matched.length, cyAll = matched.reduce((s, m) => s + m.mid.y, 0) / matched.length;
for (const { rwy } of matched) {
    const mv = moveAt({ x: rwy.x, y: rwy.y });
    console.log(`     at ${ICAO}-${rwy.rwy.padEnd(3)} threshold  move (${mv.x.toFixed(3)}, ${mv.y.toFixed(3)}) u = (${(mv.x * FT_PER_UNIT).toFixed(0)}, ${(mv.y * FT_PER_UNIT).toFixed(0)}) ft`);
}
const mv = moveAt({ x: cxAll, y: cyAll });
console.log(`     at the field centre ${mv.x.toFixed(3)},${mv.y.toFixed(3)} u   shear angle ${(Math.atan2(M[1][0], M[1][1]) * 180 / Math.PI).toFixed(3)} deg, sv ${((Math.hypot(M[1][0], M[1][1]) - 1) * 100).toFixed(2)}%`);

// residual check: apply the correction to the drawn pavements and re-measure
console.log('\n  after the correction (what the chart would read):');
for (const { rwy, p, mid } of matched) {
    const u = { x: Math.sin(rwy.hdg * Math.PI / 180), y: -Math.cos(rwy.hdg * Math.PI / 180) };
    const n = { x: u.y, y: -u.x };
    const mv2 = (q) => ({ x: M[0][0] * q.x + M[0][1] * q.y + t[0], y: M[1][0] * q.x + M[1][1] * q.y + t[1] });
    const q1 = mv2(p.p1), q2 = mv2(p.p2), qm = mv2(mid);
    const perp = (q) => (q.x - rwy.x) * n.x + (q.y - rwy.y) * n.y;
    const axis = bearing((q2.x - q1.x), (q2.y - q1.y));
    console.log(`     ${ICAO}-${rwy.rwy.padEnd(3)} offsets ${perp(q1).toFixed(3)} / ${perp(qm).toFixed(3)} / ${perp(q2).toFixed(3)} u, axis ${axis.toFixed(2)} (app ${rwy.hdg}, diff ${(axis - rwy.hdg).toFixed(2)} deg)`);
}

// --- the same correction expressed in the chart's own local space -----------
// A_local = W^-1 B W  ->  linear R^-1 M R, translation R^-1 (M T + t - T)/S
const rot = (ang) => { const c2 = Math.cos(ang), s2 = Math.sin(ang); return [[c2, -s2], [s2, c2]]; };
const mul = (X, Y) => [[X[0][0] * Y[0][0] + X[0][1] * Y[1][0], X[0][0] * Y[0][1] + X[0][1] * Y[1][1]],
                       [X[1][0] * Y[0][0] + X[1][1] * Y[1][0], X[1][0] * Y[0][1] + X[1][1] * Y[1][1]]];
const invR = rot(-R);
const L = mul(mul(invR, M), rot(R));
const MT = [M[0][0] * T.tx + M[0][1] * T.ty, M[1][0] * T.tx + M[1][1] * T.ty];
const lt0 = (MT[0] + t[0] - T.tx) / T.s, lt1 = (MT[1] + t[1] - T.ty) / T.s;
const lt = [invR[0][0] * lt0 + invR[0][1] * lt1, invR[1][0] * lt0 + invR[1][1] * lt1];
console.log('\n  same correction as an SVG matrix in the chart\'s own local space:');
console.log(`     matrix(${L[0][0].toFixed(6)},${L[1][0].toFixed(6)},${L[0][1].toFixed(6)},${L[1][1].toFixed(6)},${lt[0].toFixed(4)},${lt[1].toFixed(4)})`);
console.log(`     -> wrap the chart\'s layers in  <g id="chart-warp" transform="matrix(...)">`);
