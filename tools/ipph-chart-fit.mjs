// ATASOFT: measure the IPPH ground chart's drawn runways and work out the
// per-runway correction that lands each drawn pavement exactly on the app's own
// runway lines (src/data/RunwayThresholds.js).
//
//   node tools/ipph-chart-fit.mjs [--out .chart-src/ipph-fit.json]
//
// WHY per runway: the published drawing is not rigid - its two runways disagree
// with each other in length by ~10% (see the notes in NOTLAR-IPPH-CALISMA.txt),
// so ONE scale+rotation cannot put both drawn pavements on their runways. The
// guide's R = d_chart / d_game is therefore computed for each runway on its
// own, which is what Zedruc's guide asks for (measure your reference pair, one
// runway at a time).
//
// Output (JSON): the chart's placement as found in the file, the app's runway
// lines, the measured pavement ends, the current error for each end, and the
// per-runway matrix that removes it. tools/make-chart-check.mjs turns it into
// public/ipph-chart-check.html so the result can be looked at.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', 'IPPH')).toUpperCase();
const OUT = argOf('--out', '.chart-src/ipph-fit.json');
const FT = 183.7;
const CHART = path.join('public', 'assets', 'maps', ICAO, 'GROUND.svg');

const svg = fs.readFileSync(CHART, 'utf8');

// --- the chart's own placement ---------------------------------------------
const rootTag = new RegExp(`<g id="${ICAO.toLowerCase()}-ground-chart"[^>]*transform="([^"]+)"`).exec(svg)
    || /<g id="[^"]*-ground-chart"[^>]*transform="([^"]+)"/.exec(svg);
if (!rootTag) { console.error(`no placement transform in ${CHART}`); process.exit(2); }
const T = rootTag[1];
const s = +(/scale\(\s*(-?[\d.]+)\s*\)/.exec(T) || [, 1])[1];
const rotDeg = +(/rotate\(\s*(-?[\d.]+)\s*\)/.exec(T) || [, 0])[1];
const t = /translate\(\s*(-?[\d.]+)\s*[, ]\s*(-?[\d.]+)\s*\)/.exec(T) || [, 0, 0];
const tx = +t[1], ty = +t[2];
const rot = rotDeg * Math.PI / 180;
const cos = Math.cos(rot), sin = Math.sin(rot);

// the app shifts every chart of this airport by its ChartOffsets entry
// (main.js chartOffsetTransform), and build-runway-thresholds.mjs adds the same
// shift to the runway lines, so both must be included here.
const coSrc = fs.readFileSync('src/data/ChartOffsets.js', 'utf8');
const co = new RegExp(`"${ICAO}":\\s*\\{\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+)`).exec(coSrc);
const legacy = co ? { x: +co[1], y: +co[2] } : { x: 0, y: 0 };

const toWorld = (x, y) => ({
    x: legacy.x + tx + s * (x * cos - y * sin),
    y: legacy.y + ty + s * (x * sin + y * cos),
});

// --- the app's runway lines -------------------------------------------------
const TH = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] === ICAO) TH[m[2]] = { x: +m[3], y: +m[4], hdg: +m[5] };
}

// --- the drawn pavements ----------------------------------------------------
function drawPointsFromD(d) {
    const pts = [];
    const toks = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null;
    const take = () => parseFloat(toks[i++]);
    while (i < toks.length) {
        const k = toks[i];
        if (/^[A-Za-z]$/.test(k)) { cmd = k; i++; } else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
        if (!cmd) { i++; continue; }
        switch (cmd) {
            case 'M': x = take(); y = take(); sx = x; sy = y; pts.push([x, y]); break;
            case 'm': x += take(); y += take(); sx = x; sy = y; pts.push([x, y]); break;
            case 'L': x = take(); y = take(); pts.push([x, y]); break;
            case 'l': x += take(); y += take(); pts.push([x, y]); break;
            case 'H': x = take(); pts.push([x, y]); break;
            case 'h': x += take(); pts.push([x, y]); break;
            case 'V': y = take(); pts.push([x, y]); break;
            case 'v': y += take(); pts.push([x, y]); break;
            case 'Z': case 'z': x = sx; y = sy; break;
            default: i++;
        }
    }
    return pts;
}
const pca = P => {
    const N = P.length;
    const cx = P.reduce((a, p) => a + p[0], 0) / N, cy = P.reduce((a, p) => a + p[1], 0) / N;
    let a = 0, b = 0, c = 0;
    for (const p of P) { const dx = p[0] - cx, dy = p[1] - cy; a += dx * dx; b += dy * dy; c += dx * dy; }
    const th = 0.5 * Math.atan2(2 * c, a - b), ux = Math.cos(th), uy = Math.sin(th);
    let mn = 1e9, mx = -1e9, w = 0;
    for (const p of P) {
        const q = (p[0] - cx) * ux + (p[1] - cy) * uy, wv = Math.abs(-(p[0] - cx) * uy + (p[1] - cy) * ux);
        mn = Math.min(mn, q); mx = Math.max(mx, q); w = Math.max(w, wv);
    }
    return { cx, cy, ux, uy, len: mx - mn, wid: 2 * w, e1: { x: cx + ux * mn, y: cy + uy * mn }, e2: { x: cx + ux * mx, y: cy + uy * mx } };
};

const labels = [...svg.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ n: m[1], at: m.index }));
const rwyLayer = labels.find(m => /runways/i.test(m.n));
if (!rwyLayer) { console.error('no "Runways / Buildings" layer in the chart'); process.exit(2); }
const rwyEnd = labels.filter(m => m.at > rwyLayer.at).reduce((a, m) => Math.min(a, m.at), svg.length);
const span = svg.slice(rwyLayer.at, rwyEnd);

// A pavement may have been given its own correction by the builder: a
// <g transform="matrix(..)"> wrapped straight around that one path. Read those
// too, so this tool reports what the FILE actually draws, not just the rigid
// placement in the root transform.
const fixOf = d => {
    const at = span.indexOf(`d="${d}"`);
    if (at < 0) return null;
    const before = span.slice(Math.max(0, at - 400), at);
    const g = /<g[^>]*transform="matrix\(([^)]+)\)"[^>]*>\s*<path[^>]*$/.exec(before);
    if (!g) return null;
    const [a, b, c, dd, e, f] = g[1].split(',').map(Number);
    return { m: [a, b, c, dd, e, f], text: g[1] };
};

const pavements = [];
for (const d of span.matchAll(/\bd="([^"]+)"/g)) {
    const pts = drawPointsFromD(d[1]);
    if (pts.length < 4) continue;
    const f = pca(pts);
    if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;   // long and thin = a runway
    pavements.push({ ...f, d: d[1], fix: fixOf(d[1]) });
}

const mod180 = a => ((a % 180) + 180) % 180;
const PAIRS = [['11', '29'], ['15', '33']].filter(([a, b]) => TH[a] && TH[b]);

const fit = { icao: ICAO, chart: CHART, placement: { tx, ty, scale: s, rot: rotDeg }, chartOffsets: legacy, runways: [], ft: FT };
for (const [a, b] of PAIRS) {
    const A = TH[a], B = TH[b];
    const wdx = B.x - A.x, wdy = B.y - A.y, wLen = Math.hypot(wdx, wdy);
    const dx = wdx / wLen, dy = wdy / wLen, nx = dy, ny = -dx;
    const wAng = Math.atan2(wdy, wdx) * 180 / Math.PI;
    let best = null;
    for (const f of pavements) {
        const ang = Math.atan2(f.uy, f.ux) * 180 / Math.PI;
        const dd = mod180(ang - (wAng + 90));          // the page is quarter-turned
        const dv = Math.min(dd, 180 - dd);
        if (!best || dv < best.dv) best = { f, dv };
    }
    const f = best.f;
    // pair each pavement end with the threshold it is nearest to now
    const w1 = toWorld(f.e1.x, f.e1.y), w2 = toWorld(f.e2.x, f.e2.y);
    const straight = Math.hypot(w1.x - A.x, w1.y - A.y) + Math.hypot(w2.x - B.x, w2.y - B.y)
        <= Math.hypot(w1.x - B.x, w1.y - B.y) + Math.hypot(w2.x - A.x, w2.y - A.y);
    const srcA = straight ? f.e1 : f.e2, srcB = straight ? f.e2 : f.e1;
    const a2w = p => toWorld(p.x, p.y);
    const err = p => {
        const q = a2w(p);
        return { along: ((q.x - A.x) * dx + (q.y - A.y) * dy) * FT, across: ((q.x - A.x) * nx + (q.y - A.y) * ny) * FT };
    };
    // per-runway matrix in the chart's own coordinates: lands the two pavement
    // ends on the two thresholds (Zedruc's method, one runway at a time)
    const toLocal = (wx, wy) => {
        const ddx = (wx - legacy.x - tx) / s, ddy = (wy - legacy.y - ty) / s;
        return { x: ddx * cos + ddy * sin, y: -ddx * sin + ddy * cos };
    };
    const LA = toLocal(A.x, A.y), LB = toLocal(B.x, B.y);
    const vx = srcB.x - srcA.x, vy = srcB.y - srcA.y, wx2 = LB.x - LA.x, wy2 = LB.y - LA.y;
    const k = Math.hypot(wx2, wy2) / Math.hypot(vx, vy);
    const phi = Math.atan2(wy2, wx2) - Math.atan2(vy, vx);
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const ma = k * cp, mb = k * sp, mc = -k * sp, md = k * cp;
    const me = LA.x - (ma * srcA.x + mc * srcA.y), mf = LA.y - (mb * srcA.x + md * srcA.y);
    // what the file really draws at each end: the pavement through its own
    // correction (if it has one) on top of the rigid placement
    const drawn = p => {
        const q = f.fix ? {
            x: f.fix.m[0] * p.x + f.fix.m[2] * p.y + f.fix.m[4],
            y: f.fix.m[1] * p.x + f.fix.m[3] * p.y + f.fix.m[5],
        } : p;
        return toWorld(q.x, q.y);
    };
    const drawnErr = p => {
        const q = drawn(p);
        return {
            along: ((q.x - A.x) * dx + (q.y - A.y) * dy) * FT,
            across: ((q.x - A.x) * nx + (q.y - A.y) * ny) * FT,
        };
    };
    fit.runways.push({
        pair: `${a}/${b}`,
        hasPerRunwayFix: !!f.fix,
        drawnEnds: { [a]: drawnErr(srcA), [b]: drawnErr(srcB) },
        drawnLengthFt: (f.fix ? f.len * f.fix.m[0] : f.len) * s * FT,
        thresholds: { [a]: A, [b]: B },
        appLengthFt: wLen * FT,
        pavement: { len: f.len, wid: f.wid, axis: Math.atan2(f.uy, f.ux) * 180 / Math.PI, e1: f.e1, e2: f.e2, d: f.d },
        drawnLengthFt: f.len * s * FT,
        ends: { [a]: err(srcA), [b]: err(srcB) },
        fix: { matrix: [ma, mb, mc, md, me, mf], scale: k, rotateDeg: phi * 180 / Math.PI },
    });
}

console.log(`${ICAO} ground chart: placement translate(${tx}, ${ty}) scale(${s}) rotate(${rotDeg}) + ChartOffsets(${legacy.x}, ${legacy.y})`);
let worst = 0;
for (const r of fit.runways) {
    console.log(`\nRWY ${r.pair}  app line ${r.appLengthFt.toFixed(0)} ft   drawn pavement ${r.drawnLengthFt.toFixed(0)} ft (${r.pavement.len.toFixed(2)} chart units)`);
    const [a, b] = r.pair.split('/');
    for (const end of [a, b]) {
        const e = r.ends[end];
        console.log(`  pavement end at the ${end} end: along ${e.along.toFixed(0)} ft of the app line, across ${e.across.toFixed(0)} ft`);
    }
    if (r.hasPerRunwayFix) {
        console.log(`  with its own correction in the file (scale ${r.fix.scale.toFixed(5)}, rotate ${r.fix.rotateDeg.toFixed(3)} deg):`);
        for (const end of [a, b]) {
            const e = r.drawnEnds[end];
            const want = end === a ? 0 : r.appLengthFt;
            worst = Math.max(worst, Math.abs(e.along - want), Math.abs(e.across));
            console.log(`    ${end} end now sits along ${e.along.toFixed(1)} ft, across ${e.across.toFixed(1)} ft of the app line (wanted ${want.toFixed(0)})`);
        }
    } else {
        for (const end of [a, b]) {
            const e = r.ends[end];
            const want = end === a ? 0 : r.appLengthFt;
            worst = Math.max(worst, Math.abs(e.along - want), Math.abs(e.across));
        }
    }
}
console.log(`\nworst pavement-end error in ${CHART} as built: ${worst.toFixed(1)} ft`);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(fit, null, 1));
console.log(`\nwrote ${OUT}`);
