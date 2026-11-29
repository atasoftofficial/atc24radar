// ATASOFT diagnostic: does the chart's DRAWN pavement land on the runways the
// app (and the aircraft) actually use?
//
// WHY: the charts and the world map share one page (963.54999 x 920.03003 -
// see centre.js MAP_BOUNDS), and #map-svg re-centres that page on the origin,
// so  world = page - (481.774995, 460.015015)  for every airport, with no
// scale change and no rotation. That means the ONLY things that can put a
// chart in the wrong place are the drawing itself and whatever chart
// correction we apply on top of it - and it means distances measured on the
// chart are distances in the world, so the guide's ratio R = d_chart/d_game
// comes out as exactly 1 for a chart that is drawn to scale.
//
// WHAT IT DOES (the guide's method, automated):
//   1. reads the airport's runway lines from src/data/RunwayThresholds.js
//      (threshold + inbound course, in world units, position.x/100 units)
//   2. reads the chart's "Runways / Buildings" layer and fits a centreline to
//      every long thin shape in it (a runway pavement)
//   3. pairs each drawn pavement with the runway of the same axis and prints
//      the reference-point comparison: axis error, perpendicular gap at both
//      ends, and the length ratio R = chart length / app runway length
//   4. prints the single rigid fit (scale + rotation + translation, i.e. the
//      Zedruc guide's R and offset) that best lands ALL of them, with the
//      leftover error in feet
//
// Run from the project root:
//   node tools/measure-chart-runways.mjs --icao ITKO
//   node tools/measure-chart-runways.mjs --icao IPPH --file _chart_backups/IPPH_GROUND_original.svg

import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', 'IPPH') || '').toUpperCase();
const FILE = argOf('--file', `public/assets/maps/${ICAO}/GROUND.svg`);
const FT_PER_UNIT = 183.7;

// Chart content -> world: IDENTITY.
//
// Measured, not assumed: the charts in public/assets/maps/<ICAO>/ are drawn
// straight in the map's own word coordinates (aircraft position.x / 100 -
// negative x and y included), which is exactly why main.js can inline them
// into #map-svg and why the ground panel can set its viewBox to an airport's
// GroundOffsets point. The 963.54999 x 920.03003 page is only the SVG's
// declared viewBox; the drawing itself sits at the world's coordinates on it.
//
// A chart whose artwork was re-exported in its own document space carries a
// root transform to bring it into those coordinates - that transform is
// PLACEMENT data (see src/data/ChartPlacement.js), and this tool folds it in
// so the readings below are always in world units.
const toWorld = (x, y) => ({ x, y });

// --- the app's own runway lines --------------------------------------------
const thresholds = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] !== ICAO) continue;
    thresholds[m[2]] = { rwy: m[2], x: +m[3], y: +m[4], hdg: ((+m[5] % 360) + 360) % 360 };
}
const rwyKeys = Object.keys(thresholds);
if (!rwyKeys.length) { console.error(`no runways for ${ICAO} in RunwayThresholds.js`); process.exit(2); }

// A runway's full line: its own threshold + the reciprocal runway's threshold
// (the two ends of the same pavement). Runways are named by their inbound
// course, so the opposite number is the other end.
const opposite = (n) => {
    const m = /^(\d{1,2})([LCR]?)$/.exec(n);
    if (!m) return null;
    const num = (parseInt(m[1], 10) + 18 - 1) % 36 + 1;
    const side = { L: 'R', R: 'L', C: 'C' }[m[2]] || '';
    const cands = [`${String(num).padStart(2, '0')}${side}`, String(num), `${num}${side}`];
    return cands.find(c => thresholds[c]) || null;
};

// --- chart geometry ---------------------------------------------------------
const text = fs.readFileSync(FILE, 'utf8');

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

// total least squares fit - the axis of a point cloud
function tls(P) {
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
}

// chart page -> world for a point
const bearing = (dx, dy) => ((Math.atan2(dx, -dy) * 180 / Math.PI) + 360) % 360;
const axisDiff = (a, b) => { const d = ((a - b) % 180 + 180) % 180; return d > 90 ? 180 - d : d; };

// every long thin shape inside the runway layer, as a world-space centreline
const marks = [...text.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ name: m[1], at: m.index }));
const rwyLayer = marks.find(m => /runways|buildings/i.test(m.name));
if (!rwyLayer) { console.error('no "Runways / Buildings" layer in ' + FILE); process.exit(2); }
const spanEnd = marks.filter(m => m.at > rwyLayer.at).reduce((a, m) => Math.min(a, m.at), text.length);
const span = text.slice(rwyLayer.at, spanEnd);

// the shared page has no root transform in a chart that is drawn on the page;
// if a chart carries one (a re-export), fold it in instead of ignoring it - a
// transform that is invisible to this tool would make every reading wrong.
const rootT = (() => {
    const rm = /id="[^"]*chart[^"]*"[^>]*transform="([^"]*)"/.exec(text)
        || /transform="([^"]*)"[^>]*id="[^"]*chart[^"]*"/.exec(text);
    if (!rm) return null;
    const v = rm[1];
    const tr = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(v);
    const sc = /scale\(\s*(-?[\d.]+)/.exec(v);
    const ro = /rotate\(\s*(-?[\d.]+)/.exec(v);
    if (!tr) return null;
    return { tx: +tr[1], ty: +tr[2], s: sc ? +sc[1] : 1, rot: ro ? +ro[1] : 0 };
})();
const localToWorld = (x, y) => {
    if (!rootT) return toWorld(x, y);
    const R = rootT.rot * Math.PI / 180, c = Math.cos(R), s = Math.sin(R);
    const px = rootT.tx + rootT.s * (x * c - y * s);
    const py = rootT.ty + rootT.s * (x * s + y * c);
    return toWorld(px, py);
};

const pavements = [];
for (const d of span.matchAll(/\bd="([^"]+)"/g)) {
    const local = pointsFromD(d[1]);
    if (local.length < 4) continue;
    const f = tls(local);
    if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;
    const e1 = localToWorld(f.cx - f.ux * f.len / 2, f.cy - f.uy * f.len / 2);
    const e2 = localToWorld(f.cx + f.ux * f.len / 2, f.cy + f.uy * f.len / 2);
    const len = Math.hypot(e2.x - e1.x, e2.y - e1.y);
    pavements.push({
        e1, e2, len,
        c: { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 },
        axis: bearing((e2.x - e1.x) / len, (e2.y - e1.y) / len)
    });
}

console.log(`${ICAO}  ${FILE}`);
console.log('  chart content -> world: identity (charts are drawn in world coordinates)');
console.log(rootT
    ? `  chart root transform translate(${rootT.tx},${rootT.ty}) scale(${rootT.s}) rotate(${rootT.rot})  <- folded into the readings below`
    : '  chart has no root transform (drawn straight on the shared page)');
console.log(`  long thin shapes in the runway layer: ${pavements.length}`);
console.log('');

// --- pair each app runway with the pavement of the same axis ----------------
// Pairing has to be 1:1 - airports with parallel runways (IRFD's 25L/C/R sit
// a couple of units apart) would otherwise all grab the same drawn pavement and
// the fit would chase a runway that does not exist. Candidate pairs are ranked
// by how far the pavement actually sits from that runway, then assigned greedily.
const candidates = [];
for (const key of rwyKeys) {
    const rwy = thresholds[key];
    const opp = opposite(key);
    if (!opp) continue;
    const other = thresholds[opp];
    const appLen = Math.hypot(other.x - rwy.x, other.y - rwy.y);
    const appAxis = bearing((other.x - rwy.x) / (appLen || 1), (other.y - rwy.y) / (appLen || 1));
    const mid = { x: (rwy.x + other.x) / 2, y: (rwy.y + other.y) / 2 };
    const u = { x: (other.x - rwy.x) / (appLen || 1), y: (other.y - rwy.y) / (appLen || 1) };
    const n = { x: u.y, y: -u.x };
    for (const p of pavements) {
        const axisErr = axisDiff(p.axis, appAxis);
        if (axisErr > 8) continue;
        const dist = Math.abs((p.c.x - mid.x) * n.x + (p.c.y - mid.y) * n.y);
        candidates.push({ key, rwy, other, appLen, appAxis, mid, u, n, p, axisErr, dist });
    }
}
candidates.sort((a, b) => a.dist - b.dist);
const usedRwy = new Set(), usedPav = new Set(), matched = [];
for (const c of candidates) {
    const rk = [c.rwy.rwy, c.other.rwy].sort().join('/');
    if (usedRwy.has(rk) || usedPav.has(c.p)) continue;
    usedRwy.add(rk); usedPav.add(c.p);
    matched.push(c);
    const perp = (q) => (q.x - c.mid.x) * c.n.x + (q.y - c.mid.y) * c.n.y;
    const along = (q) => (q.x - c.mid.x) * c.u.x + (q.y - c.mid.y) * c.u.y;
    console.log(`  ${ICAO}-${c.key} / ${c.other.rwy}`);
    console.log(`      app line      mid (${c.mid.x.toFixed(3)}, ${c.mid.y.toFixed(3)})  axis ${c.appAxis.toFixed(2)}  len ${c.appLen.toFixed(3)} u (${(c.appLen * FT_PER_UNIT).toFixed(0)} ft)`);
    console.log(`      drawn         mid (${c.p.c.x.toFixed(3)}, ${c.p.c.y.toFixed(3)})  axis ${c.p.axis.toFixed(2)}  len ${c.p.len.toFixed(3)} u (${(c.p.len * FT_PER_UNIT).toFixed(0)} ft)`);
    console.log(`      delta         perp ${perp(c.p.c).toFixed(3)} u (${(perp(c.p.c) * FT_PER_UNIT).toFixed(0)} ft)  end1 ${perp(c.p.e1).toFixed(3)}  end2 ${perp(c.p.e2).toFixed(3)}  along ${along(c.p.c).toFixed(3)}  axis err ${(c.p.axis - c.appAxis).toFixed(2)} deg  R ${(c.p.len / (c.appLen || 1)).toFixed(4)}`);
}
for (const key of rwyKeys) {
    const opp = opposite(key);
    if (!opp) { console.log(`  ${ICAO}-${key.padEnd(4)} no reciprocal runway in the file - cannot form a reference pair, skipped`); continue; }
    if (!usedRwy.has([key, opp].sort().join('/'))) console.log(`  ${ICAO}-${key.padEnd(4)} no drawn pavement left on this axis`);
}

// Both directions of the same pavement are one runway, not two: a fit that
// counted 11 and 29 separately would cancel its own rotation out (they are the
// same line) and report a meaningless 90 degrees.
const unique = [];
const seen = new Set();
for (const m of matched) {
    const key = [m.rwy.rwy, m.other.rwy].sort().join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(m);
}
if (!unique.length) { console.log('\n  no runway could be paired with a drawn pavement'); process.exit(0); }

// --- the guide's fit: R (scale), rotation, offset --------------------------
//   world = S * Rot(theta) * (chartPoint) + T      with S = 1 / R
// R comes straight from the reference pair's distance ratio, theta from the
// direction difference, and T from the reference point - least squares over
// every matched runway, which is the same arithmetic the guide does by hand
// on one runway.
const R = unique.reduce((s, m) => s + m.p.len / m.appLen, 0) / unique.length;
const S = 1 / R;
const theta = (unique.reduce((s, m) => s + (m.appAxis - m.p.axis), 0) / unique.length) * Math.PI / 180;

// T: every drawn midpoint must land on its own app line -> n . (S Rot c + T) = n . mid
const rotP = (q) => ({ x: S * (q.x * Math.cos(theta) - q.y * Math.sin(theta)), y: S * (q.x * Math.sin(theta) + q.y * Math.cos(theta)) });
const eqs = unique.map(m => ({ nx: m.n.x, ny: m.n.y, rhs: m.n.x * m.mid.x + m.n.y * m.mid.y }));
let tx = 0, ty = 0;
if (eqs.length === 1) {
    // one runway is not enough to fix both components: keep the offset along
    // the runway's own normal (that is the only direction the line can see).
    const e = eqs[0], q = rotP(unique[0].p.c);
    const need = e.rhs - (e.nx * q.x + e.ny * q.y);
    tx = need * e.nx; ty = need * e.ny;
} else {
    // least squares for the two components: |n . T - rhs| minimised
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const e of eqs) {
        const q = rotP(unique[eqs.indexOf(e)].p.c);
        const need = e.rhs - (e.nx * q.x + e.ny * q.y);
        a11 += e.nx * e.nx; a12 += e.nx * e.ny; a22 += e.ny * e.ny;
        b1 += e.nx * need; b2 += e.ny * need;
    }
    const det = a11 * a22 - a12 * a12;
    if (Math.abs(det) > 1e-9) {
        tx = (b1 * a22 - b2 * a12) / det;
        ty = (a11 * b2 - a12 * b1) / det;
    }
}
const T = { x: tx, y: ty };
const apply = (q) => { const r = rotP(q); return { x: r.x + T.x, y: r.y + T.y }; };

// translation-only fit (what ChartOffsets.js can already express), for comparison
let t1x = 0, t1y = 0;
{
    let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
    for (const m of unique) {
        const need = m.n.x * (m.mid.x - m.p.c.x) + m.n.y * (m.mid.y - m.p.c.y);
        a11 += m.n.x * m.n.x; a12 += m.n.x * m.n.y; a22 += m.n.y * m.n.y;
        b1 += m.n.x * need; b2 += m.n.y * need;
    }
    const det = a11 * a22 - a12 * a12;
    if (Math.abs(det) > 1e-9) { t1x = (b1 * a22 - b2 * a12) / det; t1y = (a11 * b2 - a12 * b1) / det; }
}

const residualOf = (fn) => {
    let worst = 0;
    const lines = [];
    for (const m of unique) {
        const q1 = fn(m.p.e1), q2 = fn(m.p.e2);
        const o1 = (q1.x - m.mid.x) * m.n.x + (q1.y - m.mid.y) * m.n.y;
        const o2 = (q2.x - m.mid.x) * m.n.x + (q2.y - m.mid.y) * m.n.y;
        const ax = bearing(q2.x - q1.x, q2.y - q1.y);
        worst = Math.max(worst, Math.abs(o1), Math.abs(o2));
        lines.push(`        ${ICAO}-${m.rwy.rwy.padEnd(4)} ends ${(o1 * FT_PER_UNIT).toFixed(0)} / ${(o2 * FT_PER_UNIT).toFixed(0)} ft off, axis ${(ax - m.appAxis).toFixed(2)} deg`);
    }
    return { worst, lines };
};

console.log('\n  translation-only fit (what ChartOffsets.js can express today)');
console.log(`      offset ${t1x.toFixed(4)}, ${t1y.toFixed(4)} world units (${(t1x * FT_PER_UNIT).toFixed(0)}, ${(t1y * FT_PER_UNIT).toFixed(0)} ft)`);
const resT = residualOf(q => ({ x: q.x + t1x, y: q.y + t1y }));
console.log(resT.lines.join('\n'));
console.log(`      worst: ${(resT.worst * FT_PER_UNIT).toFixed(0)} ft`);

console.log('\n  full fit (guide: R = d_chart / d_game, then rotate and offset)');
console.log(`      R (chart length / real length) ${R.toFixed(4)}  =>  scale s = 1/R = ${S.toFixed(4)}`);
console.log(`      rotation ${(theta * 180 / Math.PI).toFixed(3)} deg`);
console.log(`      offset x ${T.x.toFixed(4)}, y ${T.y.toFixed(4)} world units (${(T.x * FT_PER_UNIT).toFixed(0)}, ${(T.y * FT_PER_UNIT).toFixed(0)} ft)`);
const resF = residualOf(apply);
console.log(resF.lines.join('\n'));
console.log(`      worst: ${(resF.worst * FT_PER_UNIT).toFixed(0)} ft`);

const pr = (v) => Math.round(v * 10000) / 10000;
const best = resF.worst <= resT.worst ? { s: S, rot: theta * 180 / Math.PI, x: T.x, y: T.y, worst: resF.worst } : { s: 1, rot: 0, x: t1x, y: t1y, worst: resT.worst };
console.log('\n  ready to paste (src/data/ChartPlacement.js):');
console.log(`      "${ICAO}": { s: ${pr(best.s)}, rot: ${pr(best.rot)}, x: ${pr(best.x)}, y: ${pr(best.y)} },   // worst end ${(best.worst * FT_PER_UNIT).toFixed(0)} ft`);
