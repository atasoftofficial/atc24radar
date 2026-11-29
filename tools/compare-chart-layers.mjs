// ATASOFT diagnostic: is one layer of a chart drawing shifted against another?
//
// WHY: the IPPH ground chart was re-drawn from the publisher's "development"
// file (its own rotated/scaled coordinate space) instead of the world-space
// export used before. If a layer was merged in from a second source, that
// layer can sit a little off the rest of the drawing - the runways look right
// while the taxiways (and their designators) do not.
//
// WHAT IT DOES: it reads the same layers out of two SVGs - the live chart and
// an earlier world-space copy of it - brings both into world coordinates
// (using the root group transform) and reports, per layer, how far the two
// point clouds are from each other (best rigid translation + leftover error).
// A layer whose offset differs from the others is the misplaced one.
//
// Run from the project root:
//   node tools/compare-chart-layers.mjs <live.svg> <reference.svg> [x,y,scale,rot]
// Example (IPPH):
//   node tools/compare-chart-layers.mjs \
//     public/assets/maps/IPPH/GROUND.svg _chart_backups/IPPH_GROUND_original.svg

import fs from 'node:fs';

const [livePath, refPath] = process.argv.slice(2);
if (!livePath || !refPath) {
    console.error('usage: node tools/compare-chart-layers.mjs <live.svg> <reference.svg>');
    process.exit(2);
}

const read = p => fs.readFileSync(p, 'utf8');

// --- path/marker point extraction (same tokenizer as build-runway-thresholds) ---
function pointsFromD(d) {
    const pts = [];
    const toks = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null;
    const take = () => parseFloat(toks[i++]);
    const push = () => pts.push([x, y]);
    while (i < toks.length) {
        const t = toks[i];
        if (/^[A-Za-z]$/.test(t)) { cmd = t; i++; }
        else if (cmd === 'M') cmd = 'L';
        else if (cmd === 'm') cmd = 'l';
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
            case 'C': case 'c': { take(); take(); take(); take(); const ex = take(), ey = take();
                if (cmd === 'C') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'S': case 's': case 'Q': case 'q': { take(); take(); const ex = take(), ey = take();
                if (cmd === 'S' || cmd === 'Q') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'T': case 't': { const ex = take(), ey = take();
                if (cmd === 'T') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            case 'A': case 'a': { take(); take(); take(); take(); take(); const ex = take(), ey = take();
                if (cmd === 'A') { x = ex; y = ey; } else { x += ex; y += ey; } push(); break; }
            default: i++;
        }
    }
    return pts;
}

// --- split an SVG into layers (by inkscape:label) and collect their points ---
function layersOf(text) {
    const marks = [...text.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ name: m[1], at: m.index }));
    const out = {};
    marks.forEach((mk, i) => {
        const span = text.slice(mk.at, i + 1 < marks.length ? marks[i + 1].at : text.length);
        const pts = [];
        for (const d of span.matchAll(/\bd="([^"]+)"/g)) pts.push(...pointsFromD(d[1]));
        for (const p of span.matchAll(/\bpoints="([^"]+)"/g)) {
            const v = p[1].match(/-?\d+\.?\d*/g) || [];
            for (let k = 0; k + 1 < v.length; k += 2) pts.push([+v[k], +v[k + 1]]);
        }
        if (pts.length) out[mk.name] = pts;
    });
    return out;
}

// --- root group transform of the live chart: translate / scale / rotate ---
function rootTransform(text) {
    const m = /transform="translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*scale\(\s*([\d.]+)\s*\)\s*rotate\(\s*(-?[\d.]+)\s*\)/.exec(text);
    if (!m) return null;
    return { tx: +m[1], ty: +m[2], s: +m[3], rot: +m[4] };
}
const applyT = (p, T) => {
    const r = T.rot * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
    return [T.tx + T.s * (p[0] * c - p[1] * sn), T.ty + T.s * (p[0] * sn + p[1] * c)];
};

// --- nearest neighbour via a uniform grid ---
function grid(points, cell = 0.5) {
    const g = new Map();
    const key = (cx, cy) => cx + ':' + cy;
    points.forEach(p => {
        const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
        const k = key(cx, cy);
        if (!g.has(k)) g.set(k, []);
        g.get(k).push(p);
    });
    return {
        nearest(p) {
            const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
            let best = Infinity;
            for (let r = 0; r <= 6; r++) {
                for (let ax = cx - r; ax <= cx + r; ax++) {
                    for (let ay = cy - r; ay <= cy + r; ay++) {
                        if (r > 0 && Math.max(Math.abs(ax - cx), Math.abs(ay - cy)) !== r) continue;
                        const arr = g.get(key(ax, ay));
                        if (!arr) continue;
                        for (const q of arr) {
                            const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
                            if (d2 < best) best = d2;
                        }
                    }
                }
                if (best < (r * cell) ** 2) break;   // cannot improve any more
            }
            return Math.sqrt(best);
        }
    };
}
const median = a => {
    const s = [...a].sort((x, y) => x - y);
    return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const sample = (pts, n) => {
    if (pts.length <= n) return pts;
    const out = [], step = pts.length / n;
    for (let i = 0; i < pts.length; i += step) out.push(pts[Math.floor(i)]);
    return out;
};

const live = read(livePath), ref = read(refPath);
const T = rootTransform(live);
const liveLayers = layersOf(live);
const refLayers = ref === live ? liveLayers : layersOf(ref);
console.log(`live : ${livePath}   (root transform: ${T ? `translate(${T.tx},${T.ty}) scale(${T.s}) rotate(${T.rot})` : 'none -> already world'})`);
console.log(`ref  : ${refPath}   (${T ? 'assumed already world' : ''})\n`);

for (const name of Object.keys(liveLayers)) {
    const A = T ? liveLayers[name].map(p => applyT(p, T)) : liveLayers[name];
    const B = refLayers[name];
    if (!B) { console.log(`${name}: not present in the reference file`); continue; }
    const idx = grid(B);
    const A2 = sample(A, 1500);
    const dx = [], dy = [], first = [];
    for (const p of A2) {
        // nearest point in B, and the vector between them
        let best = null, bd = Infinity;
        for (const q of sample(B, 4000)) {
            const d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
            if (d2 < bd) { bd = d2; best = q; }
        }
        if (best) { dx.push(best[0] - p[0]); dy.push(best[1] - p[1]); first.push(Math.sqrt(bd)); }
    }
    const ox = median(dx), oy = median(dy);
    // residual after applying that translation
    const res = median(A2.map(p => idx.nearest([p[0] + ox, p[1] + oy])));
    const scale = 183.7;
    console.log(`${name}`);
    console.log(`   points live=${A.length} ref=${B.length}   point spacing (median) live=${median(first).toFixed(3)} u`);
    console.log(`   best rigid shift to line up with the reference : dx=${ox.toFixed(3)} dy=${oy.toFixed(3)} u  (${(ox * scale).toFixed(0)}, ${(oy * scale).toFixed(0)} ft)`);
    console.log(`   leftover error after that shift                : ${res.toFixed(3)} u = ${(res * scale).toFixed(0)} ft\n`);
}
