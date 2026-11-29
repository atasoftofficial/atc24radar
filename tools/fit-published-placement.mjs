// ATASOFT: fit the published IPPH ground chart to the world using the guide's
// method (Zedruc, "How To Align Airport Layouts"), but with the reference
// points measured AUTOMATICALLY from the drawing's own runway pavements
// (PCA on the "Runways / Buildings" shapes) instead of by hand.
//
// It reports the similarity transform (scale, rotation, translation) that best
// lands the two drawn runways on the app's own runway lines (RunwayThresholds,
// themselves confirmed by live rollouts), plus the leftover error so the
// chart's own internal inconsistency is visible rather than hidden.
//
//   node tools/fit-published-placement.mjs --icao IPPH --src <published.svg>
import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', 'IPPH')).toUpperCase();
const SRC = argOf('--src', `.chart-src/${ICAO}_GROUND_pinned.svg`);

const src = fs.readFileSync(SRC, 'utf8');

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
    let a = 0, b = 0, d = 0;
    for (const p of P) { const dx = p[0] - cx, dy = p[1] - cy; a += dx * dx; b += dy * dy; d += dx * dy; }
    const th = 0.5 * Math.atan2(2 * d, a - b), ux = Math.cos(th), uy = Math.sin(th);
    let tmin = 1e9, tmax = -1e9, wmax = 0;
    for (const p of P) { const t = (p[0] - cx) * ux + (p[1] - cy) * uy, w = Math.abs(-(p[0] - cx) * uy + (p[1] - cy) * ux); tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); wmax = Math.max(wmax, w); }
    return { cx, cy, ux, uy, len: tmax - tmin, wid: 2 * wmax };
};

// --- shapes from the published drawing (in the drawing's OWN units) ---------
const marks = [...src.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ n: m[1], at: m.index }));
const rw = marks.find(m => /runways/i.test(m.n));
if (!rw) { console.error('no Runways / Buildings layer'); process.exit(2); }
const end = marks.filter(m => m.at > rw.at).reduce((a, m) => Math.min(a, m.at), src.length);
const span = src.slice(rw.at, end);
const shapes = [];
for (const d of span.matchAll(/\bd="([^"]+)"/g)) {
    const L = pointsFromD(d[1]);
    if (L.length < 4) continue;
    const f = tls(L);
    if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;
    shapes.push({ ...f, ends: [[f.cx - f.ux * f.len / 2, f.cy - f.uy * f.len / 2], [f.cx + f.ux * f.len / 2, f.cy + f.uy * f.len / 2]] });
}
shapes.sort((a, b) => b.len - a.len);
if (shapes.length < 2) { console.error('fewer than two runway pavements found'); process.exit(2); }
const chartDir = a => Math.atan2(a.uy, a.ux) * 180 / Math.PI;

// --- the app's runway lines (world) ----------------------------------------
const thresholds = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] !== ICAO) continue;
    thresholds[m[2]] = { rwy: m[2], x: +m[3], y: +m[4] };
}
// The published page is quarter-turned against the world, so a drawn pavement
// reads at (world runway axis) in the drawing's own units as measured here:
//   11/29 -> ~111 deg,  15/33 -> ~151 deg  (the same axes the app uses).
const near = (s, want) => { const d = ((chartDir(s) % 180) + 180) % 180; return Math.min(Math.abs(d - want), 180 - Math.abs(d - want)) < 8; };
const RUNWAYS = [
    { name: '11/29', ends: ['11', '29'], shape: shapes.find(s => near(s, 111)) },
    { name: '15/33', ends: ['15', '33'], shape: shapes.find(s => near(s, 151)) },
];
for (const r of RUNWAYS) if (!r.shape) { console.error(`no drawn pavement for ${r.name}`); process.exit(2); }

// --- least-squares similarity: world = s*Rot(theta)*chart + t ---------------
// chart points = every pavement end (2 per runway), matched to the app's two
// thresholds of the SAME runway - the guide's "opposite runway thresholds".
// Pairing a drawing end to a world end is only meaningful once the two spaces
// are roughly aligned, so an initial guess (the placement already on the chart)
// is used purely to pick the assignment; the fit then replaces that guess.
const INIT = { s: 0.155941, theta: 89.8896, tx: 204.1226, ty: -221.4576 };
function initMap(p) {
    const r = INIT.theta * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
    return { x: INIT.tx + INIT.s * (p[0] * c - p[1] * sn), y: INIT.ty + INIT.s * (p[0] * sn + p[1] * c) };
}
function fit() {
    const P = [], W = [];
    for (const r of RUNWAYS) {
        const t = r.ends.map(e => thresholds[e]);
        const s = r.shape.ends;
        const pairsA = [[s[0], t[0]], [s[1], t[1]]];
        const pairsB = [[s[0], t[1]], [s[1], t[0]]];
        const costOf = ps => ps.reduce((a, [p, w]) => { const q = initMap(p); return a + (q.x - w.x) ** 2 + (q.y - w.y) ** 2; }, 0);
        const ps = costOf(pairsA) <= costOf(pairsB) ? pairsA : pairsB;
        for (const [p, w] of ps) { P.push(p); W.push(w); }
    }
    // closed-form similarity (Umeyama, 2D, no reflection)
    const n = P.length;
    const pc = [P.reduce((a, p) => a + p[0], 0) / n, P.reduce((a, p) => a + p[1], 0) / n];
    const wc = [W.reduce((a, p) => a + p.x, 0) / n, W.reduce((a, p) => a + p.y, 0) / n];
    let den = 0, cos = 0, sin = 0;
    for (let i = 0; i < n; i++) {
        const px = P[i][0] - pc[0], py = P[i][1] - pc[1];
        const wx = W[i].x - wc[0], wy = W[i].y - wc[1];
        den += px * px + py * py;
        cos += px * wx + py * wy;   // sum p . w
        sin += px * wy - py * wx;   // sum p x w
    }
    const s = Math.hypot(cos, sin) / den;
    const theta = Math.atan2(sin, cos);
    const cs = Math.cos(theta), sn = Math.sin(theta);
    const tx = wc[0] - s * (cs * pc[0] - sn * pc[1]);
    const ty = wc[1] - s * (cs * pc[1] + sn * pc[0]);
    let err = 0, worst = 0;
    const per = [];
    for (let i = 0; i < n; i++) {
        const qx = tx + s * (cs * P[i][0] - sn * P[i][1]);
        const qy = ty + s * (cs * P[i][1] + sn * P[i][0]);
        const d = Math.hypot(qx - W[i].x, qy - W[i].y);
        err += d * d; worst = Math.max(worst, d); per.push(d);
    }
    return { s, theta, tx, ty, rms: Math.sqrt(err / n), worst, per };
}
const best = fit();
const R = 1 / best.s;
console.log(`${ICAO}: published chart -> world (guide's method, reference = drawn runway pavements)`);
for (const r of RUNWAYS) {
    console.log(`  ${r.name}: drawn pavement axis ${chartDir(r.shape).toFixed(2)}\\u00b0 (chart), length ${r.shape.len.toFixed(2)} chart units, width ${r.shape.wid.toFixed(2)}`);
}
console.log(`  R = ${R.toFixed(5)}   scale = ${best.s.toFixed(6)} world units per chart unit`);
console.log(`  rotation = ${(best.theta * 180 / Math.PI).toFixed(4)} deg`);
console.log(`  translate = (${best.tx.toFixed(4)}, ${best.ty.toFixed(4)}) world units`);
console.log(`  residual rms ${best.rms.toFixed(4)} u (${(best.rms * 183.7).toFixed(0)} ft), worst ${(best.worst * 183.7).toFixed(0)} ft`);
console.log(`  points: ${best.per.map(d => (d * 183.7).toFixed(0) + 'ft').join(', ')}`);
console.log(`\n  <g id="${ICAO.toLowerCase()}-ground-chart" transform="translate(${best.tx.toFixed(4)},${best.ty.toFixed(4)}) scale(${best.s.toFixed(6)}) rotate(${(best.theta * 180 / Math.PI).toFixed(4)})">`);
