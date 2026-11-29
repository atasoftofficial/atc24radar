// ATASOFT: move ONE runway inside the artwork, without touching the rest.
//
// WHY: a chart is a single rigid drawing, so correcting a whole-chart offset can
// only ever align one runway - fix 15/33 and 11/29 goes off by the same amount
// projected on its own normal (measured: 360 ft on 15/33 would move 11/29 by
// ~275 ft, which is exactly the "fix one, break the other" loop). The two
// runways simply are not drawn consistently with each other in the source file.
//
// So this tool does the surgical version instead: it shifts only the shapes and
// lettering that belong to the chosen runway system -
//   * in the ground chart: the runway pavement path, that runway's designator
//     labels and its length caption
//   * in the approach charts: the matching "4NM Centerline" group, which is
//     what tools/build-runway-thresholds.mjs turns into the app's own runway
//     line (RunwayThresholds.js) and therefore the extended centreline / ILS
//     cone the controller sees.
// Re-run the threshold builder afterwards and the app's line follows the
// artwork exactly - the picture and the app can never drift apart.
//
// Usage (world units; 1 u = 183.7 ft):
//   node tools/apply-runway-offsets.mjs --icao IPPH --rwy 15 --dx 1.72 --dy -0.95 [--dry]
//
// --rwy takes either end of the strip (15 and 33 are the same pavement).
// The correction is written as a transform on the affected elements and marked
// with data-rwy-offset, so running the tool twice cannot double-shift anything.

import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', '') || '').toUpperCase();
const RWY = (argOf('--rwy', '') || '').toUpperCase();
const DX = parseFloat(argOf('--dx', 'NaN'));
const DY = parseFloat(argOf('--dy', 'NaN'));
const DRY = args.includes('--dry');
// 'all' (default): the whole field moves with this runway, except the runway
// that is already correct. 'runway': only this runway's own artwork moves.
const SCOPE = argOf('--scope', 'all');

if (!ICAO || !RWY || !Number.isFinite(DX) || !Number.isFinite(DY)) {
    console.error('usage: node tools/apply-runway-offsets.mjs --icao IPPH --rwy 15 --dx 1.72 --dy -0.95 [--dry]');
    process.exit(2);
}

const MAPS = `public/assets/maps/${ICAO}`;
const chartLine = p => fs.readFileSync(p, 'utf8');

// --- the runway's two ends, as the app currently has them --------------------
const rwys = {};
for (const m of chartLine('src/data/RunwayThresholds.js')
    .matchAll(new RegExp(`"(${ICAO}-([0-9]{1,2}[LCR]?))":\\s*\\{\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+),\\s*hdg:\\s*(-?[\\d.]+)`, 'g'))) {
    rwys[m[2]] = { key: m[1], x: +m[3], y: +m[4], hdg: ((+m[5] % 360) + 360) % 360 };
}
const RECIP = { 1: 19, 2: 20, 3: 21, 4: 22, 5: 23, 6: 24, 7: 25, 8: 26, 9: 27, 10: 28, 11: 29, 12: 30, 13: 31, 14: 32, 15: 33, 16: 34, 17: 35, 18: 36, 19: 1, 20: 2, 21: 3, 22: 4, 23: 5, 24: 6, 25: 7, 26: 8, 27: 9, 28: 10, 29: 11, 30: 12, 31: 13, 32: 14, 33: 15, 34: 16, 35: 17, 36: 18 };
const num = parseInt(RWY, 10);
const ends = [String(num), String(RECIP[num] || '')].filter(n => rwys[n]);
if (!ends.length) { console.error(`no threshold data for ${ICAO}-${RWY}`); process.exit(2); }

// the runway system's own axis/normal, taken from the app's line for it
const anchor = rwys[ends[0]];
const u = { x: Math.sin(anchor.hdg * Math.PI / 180), y: -Math.cos(anchor.hdg * Math.PI / 180) };
const n = { x: u.y, y: -u.x };
const along = (x, y) => (x - anchor.x) * u.x + (y - anchor.y) * u.y;     // + = away from this end
const perp = (x, y) => (x - anchor.x) * n.x + (y - anchor.y) * n.y;

// --- point helpers ----------------------------------------------------------
const numRe = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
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
    return { cx, cy, ux, uy, len: tmax - tmin, wid: 2 * wmax, axis: ((Math.atan2(ux, -uy) * 180 / Math.PI) + 360) % 180 };
};
const axisDiff = (a, b) => { let d = ((a - b) % 180 + 180) % 180; if (d > 90) d -= 180; return Math.abs(d); };

// --- the <g> elements an element sits in, innermost first -------------------
// Inkscape puts a label's own rotation on a small per-label group, so that is
// the thing to shift - but never a whole layer, or every label on the chart
// would move with the runway.
function ancestorGroups(text, idx) {
    const re = /<g\b[^>]*>|<\/g>/g;
    const tokens = [...text.slice(0, idx).matchAll(re)];
    const chain = [];
    let depth = 0;
    for (let i = tokens.length - 1; i >= 0; i--) {
        if (tokens[i][0] === '</g>') { depth++; continue; }
        if (depth === 0) chain.push({ start: tokens[i].index, tag: tokens[i][0] });
        else depth--;
    }
    return chain;
}
const isLayer = tag => /inkscape:groupmode="layer"/.test(tag) || /inkscape:label=/.test(tag);
// the outermost group that is still part of the artwork (a translate prepended
// there is applied in the layer's coordinate system, i.e. the chart's own)
function shiftTarget(text, idx, tag) {
    const chain = ancestorGroups(text, idx);
    let target = null;
    for (const g of chain) { if (isLayer(g.tag)) break; target = g; }
    return target ? { start: target.start, tag: target.tag } : { start: idx, tag };
}
// the rotation that lays a label along its runway (axis - 90), read off the
// label itself or off the small group around it
// NOTE: look at the small group FIRST. A chart letter is placed by two
// rotations: the group's (which lines the label up with its runway) and the
// text's own -90 (which turns the glyphs the right way up). Only the group's
// says which runway the label belongs to.
function labelRotation(text, idx, tag) {
    for (const g of ancestorGroups(text, idx)) {
        const m = /transform="rotate\(\s*(-?[\d.]+)/.exec(g.tag);
        if (m) return parseFloat(m[1]);
    }
    const own = /transform="rotate\(\s*(-?[\d.]+)/.exec(tag);
    return own ? parseFloat(own[1]) : null;
}

// --- add/replace a translate on a tag, without disturbing the rest ----------
function withTranslate(tag, translate) {
    if (/\bdata-rwy-offset=/.test(tag)) return { tag, changed: false, reason: 'already shifted' };
    const t = /transform="([^"]*)"/.exec(tag);
    if (t) return { tag: tag.replace(t[0], `data-rwy-offset="1" transform="${translate} ${t[1]}"`), changed: true };
    return { tag: tag.replace(/\/?>$/, m => ` data-rwy-offset="1" transform="${translate}"${m}`), changed: true };
}

// --- ground chart: pavement + designators + length caption ------------------
const groundPath = `${MAPS}/GROUND.svg`;
let ground = chartLine(groundPath);
const rootT = /id="[^"]*ground-chart[^"]*"\s*transform="translate\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*scale\(\s*([\d.]+)\s*\)\s*rotate\(\s*(-?[\d.]+)\s*\)/.exec(ground);
if (!rootT) { console.error('could not read the ground chart root transform'); process.exit(2); }
const S = +rootT[3], ROT = +rootT[4] * Math.PI / 180;
// world delta -> the chart's own (rotated, scaled) local delta
const lx = (Math.cos(-ROT) * DX - Math.sin(-ROT) * DY) / S;
const ly = (Math.sin(-ROT) * DX + Math.cos(-ROT) * DY) / S;
const localTranslate = `translate(${lx.toFixed(4)},${ly.toFixed(4)})`;

// world position of a chart-local point (what the app draws)
const toWorld = (x, y) => [ +rootT[1] + S * (x * Math.cos(ROT) - y * Math.sin(ROT)), +rootT[2] + S * (x * Math.sin(ROT) + y * Math.cos(ROT)) ];

const notes = [];
let movedLayers = 0, movedKept = 0;

// the other strip at the same field (the one that is already aligned and must
// not move): the runway whose axis differs by more than 15 deg from ours
const other = Object.values(rwys).find(r => axisDiff(r.hdg % 180, anchor.hdg % 180) > 15);
const negTranslate = `translate(${(-lx).toFixed(4)},${(-ly).toFixed(4)})`;

// a runway's pavement: the long thin path drawn on its own line
function findPavement(ref) {
    const u = { x: Math.sin(ref.hdg * Math.PI / 180), y: -Math.cos(ref.hdg * Math.PI / 180) };
    const n = { x: u.y, y: -u.x };
    let best = null;
    for (const pm of ground.matchAll(/<path\b[^>]*?\/>/gs)) {
        const d = /\bd="([^"]+)"/.exec(pm[0]);
        if (!d) continue;
        const pts = pointsFromD(d[1]).map(p => toWorld(p[0], p[1]));
        if (pts.length < 4) continue;
        const f = tls(pts);
        if (f.len < 8 || f.len / Math.max(f.wid, 0.05) < 4) continue;
        if (axisDiff(f.axis, ref.hdg % 180) > 6) continue;
        const dp = (f.cx - ref.x) * n.x + (f.cy - ref.y) * n.y;
        if (Math.abs(dp) > 2.5) continue;
        if (!best || Math.abs(f.len - 19.7) < Math.abs(best.f.len - 19.7)) best = { f, tag: pm[0], index: pm.index, dp };
    }
    return best;
}

// every label text in the chart, with what it says and the rotation that lays
// it along its runway (which is what tells the two runways' labels apart)
function* allLabels() {
    const re = /<text\b[^>]*>[\s\S]*?<\/text>/g;
    let tm;
    while ((tm = re.exec(ground))) {
        const tag = tm[0];
        const body = (tag.match(/<tspan[^>]*>([^<]*)<\/tspan>/g) || []).map(s => s.replace(/<[^>]+>/g, '')).join('').trim();
        const fs = parseFloat((/font-size:\s*([\d.]+)px/.exec(tag) || [])[1]) || 0;
        yield { tag, body, fs, index: tm.index, rot: labelRotation(ground, tm.index, tag) };
    }
}
// a caption ("4375'", "1333m") belongs to whichever strip it is closest to in
// length - the two runways differ by ~700 ft, so this separates them cleanly
// whatever the artwork does with rotations.
const captionFeet = body => {
    if (/^\d{3,4}m$/.test(body)) return parseFloat(body) * 3.28084;
    if (/^\d{3,4}'$/.test(body)) return parseFloat(body);
    return null;
};
const wantsLabel = (label, ref, refFeet) => {
    const m = label.body.replace(/^0/, '');
    // only THIS strip's designators (15/33 must not drag 11/29's lettering)
    const refNames = Object.entries(rwys).filter(([, r]) => axisDiff(r.hdg % 180, ref.hdg % 180) < 6).map(([n]) => n.replace(/^0/, ''));
    if (refNames.includes(m) && label.fs >= 4) return true;
    const ft = captionFeet(label.body);
    if (ft === null || !refFeet.every(Number.isFinite)) return false;
    // closest strip by pavement length wins
    const mine = Math.abs(ft - refFeet[0]), theirs = Math.abs(ft - refFeet[1]);
    return mine < theirs;
};

// pavement lengths of the two strips, used to tell the captions apart
const otherPavement = other ? findPavement(other) : null;
const ourPavement = findPavement(anchor);
const feetOf = pv => pv ? pv.f.len * 183.7 : NaN;

if (SCOPE === 'all') {
    // 1. the whole field moves with the runway that was wrong - the taxiways,
    //    the aprons, the gates and the lettering were all drawn around it, so
    //    moving only the strip left a gap where the rest of the airport should
    //    have come along.
    for (const name of ['Taxiway Lines', 'Taxiways / Ramps', 'Runways / Buildings', 'Labels']) {
        const i = ground.indexOf(`inkscape:label="${name}"`);
        if (i < 0) { notes.push(`layer "${name}": not found`); continue; }
        const gStart = ground.lastIndexOf('<g', i);
        const gEnd = ground.indexOf('>', i) + 1;
        const tag = ground.slice(gStart, gEnd);
        const r = withTranslate(tag, localTranslate);
        if (!r.changed) { notes.push(`layer "${name}": ${r.reason}`); continue; }
        ground = ground.slice(0, gStart) + r.tag + ground.slice(gEnd);
        movedLayers++;
        notes.push(`layer "${name}" shifted`);
    }

    // 2. put the already-correct runway back where it was: its pavement, its
    //    designators and its length caption take the opposite shift.
    if (other) {
        const pv = otherPavement;
        if (pv) {
            const r = withTranslate(pv.tag, negTranslate);
            if (r.changed) {
                ground = ground.slice(0, pv.index) + r.tag + ground.slice(pv.index + pv.tag.length);
                movedKept++;
                notes.push(`kept RWY ${other.hdg % 180}\u00b0 pavement in place (${pv.f.len.toFixed(1)} u path)`);
            }
        } else notes.push('kept runway pavement: NOT FOUND');

        for (const label of [...allLabels()]) {
            if (!wantsLabel(label, other, [feetOf(otherPavement), feetOf(ourPavement)])) continue;
            const grp = shiftTarget(ground, label.index, label.tag);
            const r = withTranslate(grp.tag, negTranslate);
            if (!r.changed) { if (/already shifted/.test(r.reason)) notes.push(`kept label "${label.body}" already shifted`); continue; }
            ground = ground.slice(0, grp.start) + r.tag + ground.slice(grp.start + grp.tag.length);
            movedKept++;
            notes.push(`kept label "${label.body}" in place`);
        }
    } else notes.push('no crossing runway found - nothing to keep in place');
} else {
    // 1. pavement: the long thin path of the runway layer that sits on this line
    const pv = ourPavement;
    if (pv) {
        const r = withTranslate(pv.tag, localTranslate);
        if (r.changed) { ground = ground.slice(0, pv.index) + r.tag + ground.slice(pv.index + pv.tag.length); movedLayers++; }
        notes.push(`pavement path: length ${pv.f.len.toFixed(2)} u, axis ${pv.f.axis.toFixed(2)}, ${(pv.dp * 183.7).toFixed(0)} ft off the app line`);
    } else notes.push('pavement path: NOT FOUND (nothing moved)');

    // 2. labels: this runway's designators and its length caption
    for (const label of [...allLabels()]) {
        if (!wantsLabel(label, anchor, [feetOf(ourPavement), feetOf(otherPavement)])) continue;
        const grp = shiftTarget(ground, label.index, label.tag);
        const r = withTranslate(grp.tag, localTranslate);
        if (!r.changed) { if (/already shifted/.test(r.reason)) notes.push(`label "${label.body}" already shifted`); continue; }
        ground = ground.slice(0, grp.start) + r.tag + ground.slice(grp.start + grp.tag.length);
        movedLayers++;
        notes.push(`label "${label.body}" rotated ${label.rot === null ? '?' : label.rot.toFixed(2)}\u00b0, shifted`);
    }
}

// --- approach charts: the 4NM Centerline group of this runway ---------------
const approachChanges = [];
for (const file of fs.readdirSync(MAPS).filter(f => /^RWY_.*\.svg$/i.test(f))) {
    const p = `${MAPS}/${file}`;
    let txt = chartLine(p);
    const groups = [...txt.matchAll(/<g\b[^>]*inkscape:label="4NM Centerline"[^>]*>/g)];
    let changedHere = 0;
    for (const gm of groups) {
        // find this group's span by depth counting
        const start = gm.index, open = gm[0];
        let depth = 1, i = start + open.length;
        const re = /<g\b[^>]*>|<\/g>/g; re.lastIndex = i;
        let m;
        while ((m = re.exec(txt))) {
            if (m[0] === '</g>') { depth--; if (depth === 0) { i = m.index; break; } } else depth++;
        }
        const span = txt.slice(start, i);
        const pts = [];
        for (const dm of span.matchAll(/\bd="([^"]+)"/g)) pts.push(...pointsFromD(dm[1]));
        if (pts.length < 4) continue;
        const f = tls(pts);
        if (axisDiff(f.axis, anchor.hdg % 180) > 6) continue;
        if (Math.abs(perp(f.cx, f.cy)) > 2.5) continue;
        const r = withTranslate(open, `translate(${DX.toFixed(4)},${DY.toFixed(4)})`);
        if (!r.changed) { notes.push(`${file}: centreline group already shifted`); continue; }
        txt = txt.slice(0, start) + r.tag + txt.slice(start + open.length);
        changedHere++;
        notes.push(`${file}: 4NM Centerline group (axis ${f.axis.toFixed(2)}, ${(perp(f.cx, f.cy) * 183.7).toFixed(0)} ft off) shifted`);
        break;                                       // one group per runway per file
    }
    if (changedHere && !DRY) fs.writeFileSync(p, txt);
    if (changedHere) approachChanges.push(file);
}

if (!DRY && movedLayers + movedKept > 0) fs.writeFileSync(groundPath, ground);

console.log(`\n${ICAO} RWY ${ends.join('/')} - shifting by (${DX}, ${DY}) u = ${(Math.hypot(DX, DY) * 183.7).toFixed(0)} ft   [scope: ${SCOPE}${other ? `, keeping RWY ${other.hdg % 180}\u00b0 in place` : ''}]`);
console.log(`   ground chart local translate: ${localTranslate}   (${DRY ? 'DRY RUN - nothing written' : 'written'})`);
console.log(`   ground chart: ${movedLayers} moved, ${movedKept} held in place`);
console.log(`   approach charts changed: ${approachChanges.join(', ') || 'none'}`);
for (const line of notes) console.log(`     - ${line}`);
console.log(`\nnext: node tools/build-runway-thresholds.mjs   (the app's runway line follows the artwork)\n`);
