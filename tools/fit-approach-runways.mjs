// ATASOFT: put an airport's drawn runway centrelines where the pavement really
// is, using the published ground chart as the measurement.
//
//   node tools/ipph-chart-fit.mjs                    # measures the ground chart
//   node tools/fit-approach-runways.mjs --icao IPPH [--write]
//
// WHY: the app's runway lines - and everything derived from them (the 4 NM
// lead-in, the Centre route's final leg, the runway-occupancy corridor, the
// touchdown advisory) - come from the runway the APPROACH charts draw: every
// "4NM Centerline" group carries one thick stroke (the runway, threshold to
// threshold) plus the dashed 4 NM lead-in. On IPPH those drawn runways sit
// 500-800 ft ALONG their own runways from the pavement the published ground
// chart draws, and that chart states its own lengths (4375' and 3660', which
// the PTFS wiki agrees with for 11/29 - see NOTLAR-IPPH-CALISMA.txt). Aircraft
// roll on the pavement, so the pavement is the reference and the drawn runway
// line is what has to move.
//
// WHAT IT DOES, per approach chart:
//   - finds every "4NM Centerline" group: its runway stroke and its lead-in
//     dashes
//   - works out which runway end the lead-in starts from (the threshold) and
//     maps the runway stroke's two ends onto the published ground chart's two
//     pavement ends for that runway - one similarity per runway, so both the
//     position AND the length come from the pavement
//   - moves the lead-in dashes with the threshold (rotate about it + translate,
//     no scaling, so the published 4 NM line stays 4 NM)
// The ground chart itself is never touched: it stays exactly as published.
//
// Afterwards regenerate the app's threshold data and check it:
//   node tools/build-runway-thresholds.mjs
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', 'IPPH')).toUpperCase();
const WRITE = args.includes('--write');
const FT = 183.7;
const FIT_FILE = argOf('--fit', '.chart-src/ipph-fit.json');

// --- the pavement, from the measured published ground chart -----------------
const fit = JSON.parse(fs.readFileSync(FIT_FILE, 'utf8'));
if (fit.icao !== ICAO) { console.error(`${FIT_FILE} is for ${fit.icao}; run tools/ipph-chart-fit.mjs --icao ${ICAO}`); process.exit(2); }
// where each pavement end really lands on the map: the placement the chart
// carries in its own artwork, plus the ChartOffsets shift the app adds.
const rot = fit.placement.rot * Math.PI / 180;
const cosR = Math.cos(rot), sinR = Math.sin(rot);
const toWorld = (x, y) => ({
    x: fit.chartOffsets.x + fit.placement.tx + fit.placement.scale * (x * cosR - y * sinR),
    y: fit.chartOffsets.y + fit.placement.ty + fit.placement.scale * (x * sinR + y * cosR),
});
const target = {};      // runway end -> world position of the pavement end
for (const r of fit.runways) {
    const [a, b] = r.pair.split('/');
    const w1 = toWorld(r.pavement.e1.x, r.pavement.e1.y);
    const w2 = toWorld(r.pavement.e2.x, r.pavement.e2.y);
    const straight = Math.hypot(w1.x - r.thresholds[a].x, w1.y - r.thresholds[a].y)
        + Math.hypot(w2.x - r.thresholds[b].x, w2.y - r.thresholds[b].y)
        <= Math.hypot(w1.x - r.thresholds[b].x, w1.y - r.thresholds[b].y)
        + Math.hypot(w2.x - r.thresholds[a].x, w2.y - r.thresholds[a].y);
    target[a] = straight ? w1 : w2;
    target[b] = straight ? w2 : w1;
}
const partner = {};
for (const r of fit.runways) {
    const [a, b] = r.pair.split('/');
    partner[a] = b; partner[b] = a;
}

// --- helpers ---------------------------------------------------------------
const numRe = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const ptsOf = d => {
    const n = (d.match(numRe) || []).map(Number);
    const out = [];
    for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i], y: n[i + 1] });
    return out;
};

const MAPS = path.join('public', 'assets', 'maps', ICAO);
const FILES = fs.readdirSync(MAPS).filter(f => /\.svg$/i.test(f) && !/GROUND|TAXIWAYS/i.test(f)).sort();
if (!FILES.length) { console.error(`no approach charts in ${MAPS}`); process.exit(2); }

let written = 0, moved = 0;
for (const file of FILES) {
    const full = path.join(MAPS, file);
    const txt = fs.readFileSync(full, 'utf8');
    const marks = [...txt.matchAll(/inkscape:label="([^"]+)"/g)].map(m => ({ n: m[1], at: m.index }));
    const groups = marks.filter(m => /centerline/i.test(m.n));
    if (!groups.length) { console.log(`${file}: no centreline groups - skipped`); continue; }

    const repl = [];      // { at, len, text } on the whole file text
    for (let i = 0; i < groups.length; i++) {
        const gStart = txt.lastIndexOf('<g', groups[i].at);
        const gEnd = (i + 1 < groups.length) ? txt.lastIndexOf('<g', groups[i + 1].at) : txt.length;
        const seg = txt.slice(gStart, gEnd);
        const gTag = txt.slice(gStart, txt.indexOf('>', gStart) + 1);
        const gt = /translate\(\s*(-?[\d.]+)\s*[, ]\s*(-?[\d.]+)\s*\)/.exec(gTag);
        const gTr = gt ? { x: +gt[1], y: +gt[2] } : { x: 0, y: 0 };

        const paths = [];
        for (const m of seg.matchAll(/<path\b[^>]*>/gs)) {
            const pText = m[0];
            const d = /(\bd=")([^"]*)(")/.exec(pText);
            if (!d) continue;
            const w = +((/stroke-width:\s*([\d.]+)/.exec(pText) || [, 0])[1]);
            const pts = ptsOf(d[2]);
            if (pts.length < 2) continue;
            // the offset of the d VALUE inside the whole file
            const valueAt = gStart + m.index + pText.indexOf('d="') + 3;
            paths.push({ text: pText, d: d[2], w, pts, valueAt, valueLen: d[2].length });
        }
        if (!paths.length) continue;

        // the runway stroke is the widest, and at equal width the longest
        let runwayIdx = -1, runwayLen = -1;
        paths.forEach((p, i) => {
            const a = p.pts[0], b = p.pts[p.pts.length - 1];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (runwayIdx < 0 || p.w > paths[runwayIdx].w + 1e-9
                || (Math.abs(p.w - paths[runwayIdx].w) < 1e-9 && len > runwayLen)) {
                runwayIdx = i; runwayLen = len;
            }
        });
        const runway = { ...paths[runwayIdx], a: paths[runwayIdx].pts[0], b: paths[runwayIdx].pts[paths[runwayIdx].pts.length - 1] };
        // keep the original object identity out of the lead-in list - a copy
        // would leave the runway stroke in it and rewrite that path twice
        const lead = paths.filter((_, i) => i !== runwayIdx);
        const tickPts = lead.flatMap(p => p.pts);
        if (!tickPts.length) { console.log(`  ${file}: a centreline group with no lead-in dashes - skipped`); continue; }

        // the lead-in runs outward from the threshold, so the runway end nearest
        // the dashes is the threshold (the same rule build-runway-thresholds uses)
        const tc = tickPts.reduce((s, p) => ({ x: s.x + p.x / tickPts.length, y: s.y + p.y / tickPts.length }), { x: 0, y: 0 });
        const nearIsA = Math.hypot(runway.a.x - tc.x, runway.a.y - tc.y) <= Math.hypot(runway.b.x - tc.x, runway.b.y - tc.y);
        const nearLocal = nearIsA ? runway.a : runway.b;
        const farLocal = nearIsA ? runway.b : runway.a;
        const w = p => ({ x: p.x + gTr.x + fit.chartOffsets.x, y: p.y + gTr.y + fit.chartOffsets.y });
        const nearWorld = w(nearLocal), farWorld = w(farLocal);

        // which runway is this? by AXIS - the drawn threshold sits hundreds of
        // feet from the app's own (that is the whole point), so matching by
        // position would never find it.
        const mod180 = v => ((v % 180) + 180) % 180;
        const drawnAng = Math.atan2(farLocal.y - nearLocal.y, farLocal.x - nearLocal.x) * 180 / Math.PI;
        let pair = null;
        for (const r of fit.runways) {
            const [a, b] = r.pair.split('/');
            const A = r.thresholds[a], B = r.thresholds[b];
            const wAng = Math.atan2(B.y - A.y, B.x - A.x) * 180 / Math.PI;
            const d = mod180(drawnAng - wAng);
            const off = Math.min(d, 180 - d);
            if (!pair || off < pair.off) pair = { r, a, b, off };
        }
        if (!pair || pair.off > 10) {
            console.log(`  ${file}: a drawn runway on no known runway axis (best ${pair ? pair.off.toFixed(2) : '-'} deg off) - skipped`);
            continue;
        }
        const dA = Math.hypot(pair.r.thresholds[pair.a].x - nearWorld.x, pair.r.thresholds[pair.a].y - nearWorld.y);
        const dB = Math.hypot(pair.r.thresholds[pair.b].x - nearWorld.x, pair.r.thresholds[pair.b].y - nearWorld.y);
        const nearKey = dA <= dB ? pair.a : pair.b;
        const farKey = partner[nearKey];
        if (!farKey) { console.log(`  ${file}: no reciprocal runway for ${nearKey} - skipped`); continue; }

        // one similarity (in world units): the drawn runway -> the pavement
        const vDrawn = { x: farWorld.x - nearWorld.x, y: farWorld.y - nearWorld.y };
        const vTarget = { x: target[farKey].x - target[nearKey].x, y: target[farKey].y - target[nearKey].y };
        const k = Math.hypot(vTarget.x, vTarget.y) / Math.hypot(vDrawn.x, vDrawn.y);
        const phi = Math.atan2(vTarget.y, vTarget.x) - Math.atan2(vDrawn.y, vDrawn.x);
        const c = Math.cos(phi), s = Math.sin(phi);
        const move = { x: target[nearKey].x - nearWorld.x, y: target[nearKey].y - nearWorld.y };
        // the frames differ by a translation only, so these map LOCAL points
        const mapRunway = p => ({
            x: c * k * (p.x - nearLocal.x) - s * k * (p.y - nearLocal.y) + nearLocal.x + move.x,
            y: s * k * (p.x - nearLocal.x) + c * k * (p.y - nearLocal.y) + nearLocal.y + move.y,
        });
        const mapLead = p => ({   // no scaling: the published 4 NM line stays 4 NM
            x: c * (p.x - nearLocal.x) - s * (p.y - nearLocal.y) + nearLocal.x + move.x,
            y: s * (p.x - nearLocal.x) + c * (p.y - nearLocal.y) + nearLocal.y + move.y,
        });
        // The drawn strokes are plain absolute "M x,y L x,y" (checked below), so
        // the coordinate pairs are in document order and a straight substitution
        // of every number pair is safe for these charts.
        const rewrite = (d, fn) => {
            const flat = [];
            for (const p of ptsOf(d).map(fn)) flat.push(Number(p.x.toFixed(4)), Number(p.y.toFixed(4)));
            let idx = 0;
            return d.replace(numRe, () => String(flat[idx++] ?? 0));
        };
        const absolute = d => /^\s*M[\s,]/.test(d) && !/[A-Za-z]/.test(d.replace(/[MLml]/g, ''));
        for (const p of [runway, ...lead]) {
            if (!absolute(p.d)) {
                console.log(`  ${file}: a centreline stroke is not a plain absolute line - group skipped (${p.d.slice(0, 30)})`);
                break;
            }
        }
        if ([runway, ...lead].some(p => !absolute(p.d))) continue;

        if (process.env.DEBUG_FIT) {
            console.log(`    nearLocal (${nearLocal.x}, ${nearLocal.y}) farLocal (${farLocal.x}, ${farLocal.y}) k ${k} phi ${phi}`);
            console.log(`    nearWorld (${nearWorld.x}, ${nearWorld.y}) farWorld (${farWorld.x}, ${farWorld.y})`);
            console.log(`    target near (${target[nearKey].x}, ${target[nearKey].y}) far (${target[farKey].x}, ${target[farKey].y})`);
            console.log(`    drawn  "${runway.d}"`);
            console.log(`    mapped "${rewrite(runway.d, mapRunway)}"  valueAt ${runway.valueAt} valueLen ${runway.valueLen}`);
        }
        repl.push({ at: runway.valueAt, len: runway.valueLen, text: rewrite(runway.d, mapRunway) });
        for (const p of lead) repl.push({ at: p.valueAt, len: p.valueLen, text: rewrite(p.d, mapLead) });
        moved++;
        console.log(`  ${file}: runway ${nearKey}/${farKey} scale ${k.toFixed(5)}, rotate ${(phi * 180 / Math.PI).toFixed(3)} deg, moved ${(Math.hypot(move.x, move.y) * FT).toFixed(0)} ft`);
    }

    if (!repl.length) continue;
    repl.sort((a, b) => b.at - a.at);
    let out = txt;
    for (const r of repl) out = out.slice(0, r.at) + r.text + out.slice(r.at + r.len);
    if (WRITE) { fs.writeFileSync(full, out); written++; }
}

console.log(`\n${WRITE ? `wrote ${written} chart(s)` : 'dry run'} - ${moved} drawn runway line(s) ${WRITE ? 'moved' : 'to move'}`);
if (!WRITE) console.log('pass --write to apply, then: node tools/build-runway-thresholds.mjs');
