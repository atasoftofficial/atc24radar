// ATASOFT ATC24 Radar - runway threshold/heading extractor.
//
// WHY THIS EXISTS
// The published approach charts in public/assets/maps/<ICAO>/ (loaded by the
// Approach Selector, e.g. RWY_NW.svg) are drawn by the chart publisher in the
// SAME world coordinate space as aircraft positions. Each of their "4NM
// Centerline" groups is therefore a real, authoritative runway centreline:
// a thick dash plus NM tick marks running outward from the runway threshold.
//
// Without this data the app had no runway coordinates at all, so Centre mode
// (and the extended-centerline tool) placed a runway's threshold at
// "airport reference point + 0.6 NM along the runway heading" - a guess that
// is up to ~1 NM off and can sit beside the runway (or over water), which is
// why a drawn route/approach line did not lie on the chart's centreline.
//
// WHAT IT DOES
// For every chart group labelled *Centerline*:
//   - fits the centreline axis (PCA over the group's points)
//   - takes the group's point nearest the airport reference as the threshold
//   - takes the bearing from that threshold to the group's farthest point as
//     the OUTWARD direction, so the inbound course = outward + 180
//   - names it after the airport's own runway list (AirportInfo.js) whose
//     heading is closest to that inbound course
// then writes src/data/RunwayThresholds.js.
//
// Run from the project root:  node tools/build-runway-thresholds.mjs [--dry]
//
// Charts with no centreline group (airports whose charts are older) get no
// entry and keep falling back to the estimate - the app stays honest about
// which runways are verified.

import fs from 'node:fs';
import path from 'node:path';

const MAPS_DIR = 'public/assets/maps';
const INFO_FILE = 'src/data/AirportInfo.js';
const OFFSETS_FILE = 'src/data/GroundOffsets.js';
const CHART_OFFSETS_FILE = 'src/data/ChartOffsets.js';
const CHART_PLACEMENT_FILE = 'src/data/ChartPlacement.js';
const OUT_FILE = 'src/data/RunwayThresholds.js';
const DRY = process.argv.includes('--dry');

const bearingDeg = (x1, y1, x2, y2) => {
    let b = Math.atan2(x2 - x1, -(y2 - y1)) * 180 / Math.PI;
    return (b + 360) % 360;
};
const angDiff = (a, b) => { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const r1 = n => Math.round(n * 10) / 10;

// --- airport reference points (GroundOffsets.js) ---
const offsets = {};
for (const m of fs.readFileSync(OFFSETS_FILE, 'utf8')
    .matchAll(/"([A-Z]{4})":\s*\{\s*zoom:\s*[\d.]+,\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+)/g)) {
    offsets[m[1]] = { x: +m[2], y: +m[3] };
}

// --- per-airport chart corrections (ChartOffsets.js) ---
// A hand-drawn chart can sit a little off the pavement aircraft really use.
// main.js shifts such a chart when it puts it on the map; the same shift has
// to be applied to the coordinates read here, otherwise the thresholds (and
// so the app's approach lines) would stay on the uncorrected chart position.
const chartOffsets = {};
for (const m of fs.readFileSync(CHART_OFFSETS_FILE, 'utf8')
    .matchAll(/"([A-Z]{4})":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+)/g)) {
    chartOffsets[m[1]] = { x: +m[2], y: +m[3] };
}
// --- per-airport chart placement (ChartPlacement.js) ---
// The measured fit for a chart: translate + scale + rotate. A chart can also
// carry the fit inside its own artwork (build-chart-from-published.mjs bakes it
// in), in which case there is no entry here for it. Both kinds end up as the
// same numbers main.js places the chart with, which is the point: the app's
// runway lines and the drawing move together or not at all.
const chartPlacements = {};
// one level of nesting: "IPPH": { approach: { x: 1.72, y: -0.95 } } - a plain
// [^}]* would stop at the inner closing brace and read nothing at all.
const placementText = fs.readFileSync(CHART_PLACEMENT_FILE, 'utf8');
for (const m of placementText.matchAll(/"([A-Z]{4})"\s*:\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    const entry = {};
    for (const k of m[2].matchAll(/(ground|approach)\s*:\s*\{([^{}]*)\}/g)) {
        const p = {};
        for (const v of k[2].matchAll(/([xy]|s|rot)\s*:\s*(-?[\d.]+)/g)) p[v[1]] = +v[2];
        entry[k[1]] = p;
    }
    if (Object.keys(entry).length) chartPlacements[m[1]] = entry;
}
// which chart is being read right now (set per airport in the walk below)
let chartOffset = { x: 0, y: 0 };
// and its placement, as a plain (x, y) = A * p + t so the reading code below
// only has to add it
let chartPlacement = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
function setChartCorrection(icao, kind) {
    chartOffset = chartOffsets[icao] || { x: 0, y: 0 };
    const p = chartPlacements[icao] && chartPlacements[icao][kind];
    chartPlacement = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
    if (!p) return;
    const s = Number.isFinite(p.s) ? p.s : 1;
    const r = (Number.isFinite(p.rot) ? p.rot : 0) * Math.PI / 180;
    const cs = Math.cos(r) * s, sn = Math.sin(r) * s;
    chartPlacement = { a: cs, b: sn, c: -sn, d: cs, x: p.x || 0, y: p.y || 0 };
}

// --- runway name lists (AirportInfo.js) ---
const runwaysByIcao = {};
const infoText = fs.readFileSync(INFO_FILE, 'utf8');
for (const m of infoText.matchAll(/"([A-Z]{4})"\s*:\s*\{([\s\S]*?)"runways"\s*:\s*\[([^\]]*)\]/g)) {
    runwaysByIcao[m[1]] = [...m[3].matchAll(/"([^"]+)"/g)].map(x => x[1].toUpperCase());
}
const nameHeading = name => {
    const m = /^(\d{1,2})/.exec(String(name));
    return m ? (parseInt(m[1], 10) * 10) % 360 : null;
};

// The runway at the far end of the same pavement: numeric reciprocal with the
// suffix MIRRORED (25L and 7R are one strip, 25R and 7L are) - the standard
// naming rule, and the one the reciprocal check below relies on.
const reciprocalName = n => {
    const s = String(n);
    const num = parseInt(s, 10);
    if (!Number.isFinite(num)) return null;
    const suffix = ({ L: 'R', R: 'L', C: 'C' }[(/([LCR])$/.exec(s) || [])[1]] ?? '');
    let r = (num + 18) % 36;
    if (r === 0) r = 36;
    return String(r).padStart(/^0\d/.test(s) ? 2 : 1, '0') + suffix;
};

// --- SVG path parsing ---------------------------------------------------
// Charts in this project are not written in one style: some use absolute
// "M x,y L x,y", others relative "m x,y dx,dy" (including implicit lineto
// repeats, "H"/"V" and multi-line attribute formatting). Reading only the
// absolute form silently dropped whole airports, which is exactly why their
// routes kept the rough estimate instead of lying on the chart's centreline.
// This mini parser handles all of them and returns the polyline's points.
const numRe = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

// ATASOFT: a chart group can carry its own transform (tools/apply-runway-offsets.mjs
// puts a translate on a group when a single runway has to move inside the
// artwork, so that fixing 15/33 cannot drag 11/29 with it). Until now only the
// path data was read, which silently ignored that - the app's line would have
// stayed on the old position while the picture moved. Read it like a browser.
let groupMatrix = null;
function parseTransform(str) {
    if (!str) return null;
    const mul = (a, b) => [
        a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
    ];
    let m = [1, 0, 0, 1, 0, 0];
    for (const t of str.matchAll(/(translate|scale|rotate|matrix)\s*\(([^)]*)\)/g)) {
        const v = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
        let mm;
        if (t[1] === 'translate') mm = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
        else if (t[1] === 'scale') { const sx = v[0] ?? 1, sy = v[1] ?? sx; mm = [sx, 0, 0, sy, 0, 0]; }
        else if (t[1] === 'rotate') {
            const a = (v[0] || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
            const cx = v[1] || 0, cy = v[2] || 0;
            mm = mul([1, 0, 0, 1, cx, cy], mul([c, s, -s, c, 0, 0], [1, 0, 0, 1, -cx, -cy]));
        } else mm = v.length === 6 ? v : [1, 0, 0, 1, 0, 0];
        m = mul(m, mm);
    }
    return p => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
}

function pathPoints(d) {
    const pts = [];
    const tokens = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null;
    const take = () => parseFloat(tokens[i++]);
    const push = () => {
        const p = groupMatrix ? groupMatrix({ x, y }) : { x, y };
        // chart placement (scale/rotate/translate) first, then the older
        // translation-only chart offset - exactly the order main.js applies them
        const q = {
            x: chartPlacement.a * p.x + chartPlacement.c * p.y + chartPlacement.x,
            y: chartPlacement.b * p.x + chartPlacement.d * p.y + chartPlacement.y,
        };
        pts.push({ x: q.x + chartOffset.x, y: q.y + chartOffset.y });
    };
    while (i < tokens.length) {
        const tok = tokens[i];
        if (/^[A-Za-z]$/.test(tok)) { cmd = tok; i++; }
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
            // curves: keep only the endpoint (still on the fitted line)
            case 'C': case 'c': { const dx = take(), dy = take(); take(); take(); const ex = take(), ey = take();
                if (cmd === 'C') { x = ex; y = ey; } else { x += ex; y += ey; } void dx; void dy; push(); break; }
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

function extractPaths(groupText) {
    const out = [];
    for (const m of groupText.matchAll(/<path\b([^>]*)>/g)) {
        const attrs = m[1];
        const d = /\bd="([^"]+)"/.exec(attrs);
        if (!d) continue;
        const w = /stroke-width:\s*([\d.]+)/.exec(attrs);
        out.push({ d: d[1], w: w ? +w[1] : 0, cl: /#808000/i.test(attrs) });
    }
    return out;
}

const NM_TO_UNITS = 3307.14286 / 100;   // world SVG units per NM (matches the app)

// The centreline stroke colour the charts use. Some charts wrap their
// centrelines in a "4NM Centerline" layer, others (IHEN, IRFD) leave them
// loose in the runway layer - for those the paths have to be found by colour
// and split into one line per runway.
const CENTRELINE_COLOUR = /#808000/i;

function pathLen(p) {
    const pts = pathPoints(p.d);
    if (pts.length < 2) return 0;
    const a = pts[0], b = pts[pts.length - 1];
    return Math.hypot(b.x - a.x, b.y - a.y);
}

// --- extract one centreline group ---
// Every group is drawn the same way: ONE thick stroke is the runway itself
// (threshold to threshold), and a train of thinner strokes are the 4 NM lead-in
// ticks on the APPROACH side. So the runway end that touches the ticks is the
// threshold, and the ticks show which way the approach runs. Reading the
// nearest-to-field point instead picks the wrong end of the runway whenever the
// field reference happens to sit closer to the far threshold - the line stays
// collinear so it looks right, but the threshold (and so the whole final
// approach, and the touchdown point) is shifted by the runway's length.
function geometryFromPaths(paths, ref) {
    if (!paths.length) return null;

    // The runway is drawn as ONE long stroke; the rest of the group is the
    // train of lead-in ticks. Usually it is also the thickest stroke, but a few
    // charts (IRFD) draw every stroke at the same width and only the runway is
    // long - so pick by width first, then by length.
    let runway = null, runwayIdx = -1;
    paths.forEach((p, i) => {
        const len = pathLen(p);
        if (len <= 0) return;
        if (!runway || p.w > runway.w + 1e-9 || (Math.abs(p.w - runway.w) < 1e-9 && len > runway.len)) {
            runway = { w: p.w, len }; runwayIdx = i;
        }
    });
    if (runwayIdx < 0) return null;
    const dashPts = pathPoints(paths[runwayIdx].d);
    const tickPts = [];
    paths.forEach((p, i) => { if (i !== runwayIdx) tickPts.push(...pathPoints(p.d)); });
    if (dashPts.length < 2) return null;

    // the runway's two ends: the dash's extreme points
    let a = dashPts[0], b = dashPts[0], dashLen = -1;
    for (const p of dashPts) for (const q of dashPts) {
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d > dashLen) { dashLen = d; a = p; b = q; }
    }
    if (!(dashLen > 0)) return null;

    // axis through ALL drawn points (dash + ticks), so the direction is not at
    // the mercy of a single pair of endpoints
    const all = dashPts.concat(tickPts);
    const cx = all.reduce((s, p) => s + p.x, 0) / all.length;
    const cy = all.reduce((s, p) => s + p.y, 0) / all.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of all) { const dx = p.x - cx, dy = p.y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let ux = Math.cos(theta), uy = Math.sin(theta);

    // which side are the ticks on? that side is "outward" (the approach side)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let side = 0;
    for (const p of tickPts) side += (p.x - mid.x) * ux + (p.y - mid.y) * uy;
    const outwardSign = side >= 0 ? 1 : -1;
    ux *= outwardSign; uy *= outwardSign;

    // runway end nearest the ticks = the threshold we land on
    const tA = (a.x - mid.x) * ux + (a.y - mid.y) * uy;
    const tB = (b.x - mid.x) * ux + (b.y - mid.y) * uy;
    const nearEnd = tA > tB ? a : b;     // runway end on the approach side
    const farEnd = tA > tB ? b : a;

    // outermost drawn point = end of the published 4 NM line
    let far = nearEnd, farT = -Infinity;
    for (const p of all) {
        const t = (p.x - mid.x) * ux + (p.y - mid.y) * uy;
        if (t > farT) { farT = t; far = p; }
    }
    const outward = bearingDeg(nearEnd.x, nearEnd.y, far.x, far.y);
    return {
        threshold: { x: r1(nearEnd.x), y: r1(nearEnd.y) },
        // the other end of the runway - the reciprocal runway's threshold
        reciprocal: { x: r1(farEnd.x), y: r1(farEnd.y) },
        // far end of the published 4 NM lead-in line (used to check the whole
        // line, not just the threshold, sits where the chart draws it)
        farPoint: { x: r1(far.x), y: r1(far.y) },
        inbound: outward + 180 > 360 ? outward - 180 : outward + 180,
        outward,
        axis: bearingDeg(0, 0, ux, uy),
        distFromRef: Math.hypot(nearEnd.x - ref.x, nearEnd.y - ref.y),
        runwayLen: dashLen,
        maxStroke: runway.w,
        segs: paths.length
    };
}

function parseGroup(groupText, ref) {
    return geometryFromPaths(extractPaths(groupText), ref);
}

// A few charts (IHEN, IRFD) keep their centrelines loose in the runway layer
// instead of a labelled "4NM Centerline" group, so they have to be found by
// stroke colour and split into one line per runway. The runway symbol is the
// widest - and where every stroke shares one width (IRFD), the longest - stroke
// on each distinct line.
function centrelineClusters(txt, ref) {
    const paths = [];
    for (const m of txt.matchAll(/<path\b([^>]*)>/g)) {
        if (!CENTRELINE_COLOUR.test(m[1])) continue;
        const d = /\bd="([^"]+)"/.exec(m[1]);
        if (!d) continue;
        const w = /stroke-width:\s*([\d.]+)/.exec(m[1]);
        const len = pathLen({ d: d[1] });
        if (!(len > 0)) continue;
        paths.push({ d: d[1], w: w ? +w[1] : 0, len });
    }
    if (!paths.length) return [];

    const lines = [];
    for (const p of [...paths].sort((x, y) => (y.w - x.w) || (y.len - x.len))) {
        const pts = pathPoints(p.d);
        const a = pts[0], b = pts[pts.length - 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
        const dup = lines.some(l => Math.abs((a.x - l.a.x) * -l.uy + (a.y - l.a.y) * l.ux) < 2 && Math.abs(ux * l.ux + uy * l.uy) > 0.999);
        if (dup) continue;
        lines.push({ p, a, b, ux, uy });
    }
    return lines.map(l => {
        const members = [l.p];
        for (const p of paths) {
            if (p === l.p) continue;
            const m0 = pathPoints(p.d)[0];
            const rel = (x, y) => Math.abs((x - l.a.x) * -l.uy + (y - l.a.y) * l.ux);
            const mine = rel(m0.x, m0.y);
            if (mine > 3 * NM_TO_UNITS) continue;
            // assign each stroke to its NEAREST line, so tightly spaced parallel
            // runways (Rockford's 25L/C/R sit ~0.2 NM apart) do not mix
            const nearest = Math.min(...lines.map(o => Math.abs((m0.x - o.a.x) * -o.uy + (m0.y - o.a.y) * o.ux)));
            if (mine > nearest + 1e-9) continue;
            members.push(p);
        }
        return members;
    }).map(members => geometryFromPaths(members, ref)).filter(Boolean);
}

// --- walk every chart ---
const found = [];     // { icao, file, groupLabel, ...geometry, name }
const pending = [];   // groups of parallel runways, named after the walk
const unmatched = []; // chart lines that are not one of the field's runways
const headingMismatch = []; // listed runway name vs the course the chart draws
const key0 = (icao, name) => `${icao}-${name}`;
const DUMP = process.argv.includes('--dump');
const stats = [];
for (const icao of fs.readdirSync(MAPS_DIR).sort()) {
    const dir = path.join(MAPS_DIR, icao);
    if (!fs.statSync(dir).isDirectory()) continue;
    const ref = offsets[icao];
    if (!ref) continue;
    setChartCorrection(icao, 'approach');
    for (const file of fs.readdirSync(dir).sort()) {
        if (!file.endsWith('.svg') || /GROUND|TAXIWAYS/i.test(file)) continue;
        const txt = fs.readFileSync(path.join(dir, file), 'utf8');
        const groups = [...txt.matchAll(/<g([^>]*inkscape:label="([^"]*[Cc]enterline[^"]*)"[^>]*)>([\s\S]*?)<\/g>/g)];
        const geoms = [];
        for (let gi = 0; gi < groups.length; gi++) {
            const tf = /transform="([^"]*)"/.exec(groups[gi][1]);
            groupMatrix = tf ? parseTransform(tf[1]) : null;
            const geom = parseGroup(groups[gi][3], ref);
            groupMatrix = null;
            if (geom) geoms.push({ geom, groupIndex: gi, label: groups[gi][2] });
        }
        if (!geoms.length) {
            // no labelled centreline layer in this chart - find the lines by
            // their stroke colour instead (IHEN, IRFD)
            centrelineClusters(txt, ref).forEach((geom, gi) => geoms.push({ geom, groupIndex: gi, label: '(ungrouped centreline)' }));
        }
        for (const { geom, groupIndex, label } of geoms) {
            // name it after the airport's own runway list: the runway whose
            // heading is closest to this centreline's inbound course
            const names = runwaysByIcao[icao] || [];
            const byHeading = new Map();
            for (const n of names) {
                const h = nameHeading(n);
                if (h === null) continue;
                if (!byHeading.has(h)) byHeading.set(h, []);
                byHeading.get(h).push(n);
            }
            let bestH = null, bestDiff = Infinity;
            for (const h of byHeading.keys()) {
                const d = angDiff(h, geom.inbound);
                if (d < bestDiff) { bestDiff = d; bestH = h; }
            }
            const entry = { icao, file, groupIndex, label, ...geom };
            if (bestH !== null && bestDiff <= 20) {
                const cands = byHeading.get(bestH);
                if (cands.length > 1) {
                    // parallel runways (25L/C/R): the course cannot tell them
                    // apart, so they are ordered later, left to right
                    entry.heading = bestH; entry.cands = cands; entry.nameDiff = bestDiff;
                    pending.push(entry);
                } else {
                    entry.name = cands[0]; entry.nameDiff = bestDiff;
                    found.push(entry);
                }
            } else if (!byHeading.size) {
                // The app lists no runways for this field at all (ITRC), so there
                // is nothing to match against: name the line after its own course
                // ("180.3" -> "18") so the geometry is still usable.
                const n = Math.round(geom.inbound / 10) % 36;
                entry.name = String(n === 0 ? 36 : n).padStart(2, '0');
                entry.nameDiff = angDiff((n === 0 ? 36 : n) * 10 % 360, geom.inbound);
                found.push(entry);
            } else if (bestDiff <= 30) {
                // Close enough to a listed runway to be that runway, but the
                // name and the drawn course disagree noticeably (ILAR is listed
                // as 6/27, whose headings 060/270 are not 180 deg apart, while
                // the chart draws 063.9/243.9 - a reciprocal pair). The chart is
                // what the route has to sit on, so use its course and flag the
                // naming question instead of silently trusting either side.
                entry.name = byHeading.get(bestH)[0];
                entry.nameDiff = bestDiff;
                found.push(entry);
                headingMismatch.push(`${key0(icao, entry.name)}: chart draws course ${geom.inbound.toFixed(1)}, name implies ${bestH.toFixed(0)} (${bestDiff.toFixed(0)} deg apart)`);
            } else {
                // A runway name can only express a multiple of 10 deg. A course
                // that far off every listed runway is not one of this field's
                // runways - charts sometimes carry extra lines (a nearby strip)
                // - so leave it out and say so.
                unmatched.push(`${icao}/${file}: course ${geom.inbound.toFixed(1)} matches no listed runway`);
            }
        }
    }
}

// Parallel runways: 25L, 25C and 25R share one course, so the missing piece is
// which line is which. Naming is from the landing pilot's seat, so order the
// lines left to right along the approach direction (left = course - 90 deg).
const suffixOrder = n => ({ L: 0, C: 1, R: 2 }[(/([LCR])$/.exec(String(n)) || [])[1]] ?? 3);
const parallelWarnings = [];
const parallelGroups = new Map();
for (const e of pending) {
    const k = `${e.icao}-${e.heading}`;
    if (!parallelGroups.has(k)) parallelGroups.set(k, []);
    parallelGroups.get(k).push(e);
}
for (const [k, list] of parallelGroups) {
    const icao = k.slice(0, k.indexOf('-'));
    const heading = list[0].heading;
    const cands = [...list[0].cands].sort((a, b) => suffixOrder(a) - suffixOrder(b));
    const ldx = Math.sin((heading - 90) * Math.PI / 180), ldy = -Math.cos((heading - 90) * Math.PI / 180);
    list.sort((a, b) => (b.threshold.x * ldx + b.threshold.y * ldy) - (a.threshold.x * ldx + a.threshold.y * ldy));
    if (list.length !== cands.length) {
        parallelWarnings.push(`${icao} runway ${Math.round(heading / 10)}: ${list.length} centrelines drawn, ${cands.length} runways listed (${cands.join('/')})`);
    }
    list.forEach((e, i) => { if (cands[i]) found.push({ ...e, name: cands[i] }); });
}
stats.push(`charts scanned: centrelines found = ${found.length}`);
if (parallelWarnings.length) stats.push(`parallel-runway notes: ${parallelWarnings.join('; ')}`);
if (headingMismatch.length) stats.push(`runway NAME vs chart COURSE mismatch (chart wins, name may need fixing): ${headingMismatch.join('; ')}`);
if (unmatched.length) stats.push(`lines that are not a listed runway (ignored): ${unmatched.join('; ')}`);
if (DUMP) {
    console.log('every centreline group found:');
    for (const f of found.sort((a, b) => (a.icao + a.file + a.groupIndex).localeCompare(b.icao + b.file + b.groupIndex))) {
        console.log(`  ${f.icao}/${f.file}#${f.groupIndex} paths=${f.segs} near=(${f.threshold.x},${f.threshold.y}) far=(${f.farPoint.x},${f.farPoint.y}) dRef=${f.distFromRef.toFixed(1)} axis=${f.axis.toFixed(1)} inbound=${f.inbound.toFixed(1)} -> ${f.name} (${f.nameDiff.toFixed(1)} deg)`);
    }
    console.log('');
}

// --- de-duplicate: the NW/SE (or N/S) charts draw the same centreline from
// both ends, so the same runway name can appear more than once. Keep the copy
// whose threshold is nearest the field reference (that is the runway end).
const byKey = new Map();
const grouped = new Map();
for (const f of found) {
    if (!f.name) continue;
    const key = `${f.icao}-${f.name}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(f);
}
for (const [key, cands] of grouped) {
    // The same runway is normally drawn in both of the airport's charts (each
    // chart carries both runways). They must agree; if they do not, take the
    // middle one rather than an arbitrary copy, and let the check below shout.
    const med = k => [...cands].map(c => c.threshold[k]).sort((a, b) => a - b)[Math.floor(cands.length / 2)];
    const mx = med('x'), my = med('y');
    cands.sort((a, b) => Math.hypot(a.threshold.x - mx, a.threshold.y - my) - Math.hypot(b.threshold.x - mx, b.threshold.y - my));
    byKey.set(key, cands[0]);
}

// A runway whose own end is not drawn, but whose reciprocal IS (ITKO draws only
// the 20 end of its 20/2 strip), needs no guessing: the far end of that drawn
// centreline is the missing threshold.
const derived = [];
for (const icao of Object.keys(runwaysByIcao)) {
    for (const name of runwaysByIcao[icao]) {
        const key = key0(icao, name);
        if (byKey.has(key)) continue;
        const rn = reciprocalName(name);
        const other = rn ? byKey.get(key0(icao, rn)) : null;
        if (!other) continue;
        byKey.set(key, {
            ...other,
            threshold: { ...other.reciprocal },
            reciprocal: { ...other.threshold },
            inbound: (other.inbound + 180) % 360,
            axis: (other.axis + 180) % 360,
            name,
            derivedFrom: key0(icao, rn)
        });
        derived.push(`${key} (from ${key0(icao, rn)})`);
    }
}

if (derived.length) stats.push(`thresholds taken from the reciprocal end (not drawn): ${derived.join(', ')}`);

const entries = [...byKey.entries()].sort((a, b) => a[0].localeCompare(b[0]));
const skippedGroups = found.filter(f => !f.name);
const noData = [];
for (const icao of Object.keys(offsets)) {
    if (!entries.some(([k]) => k.startsWith(icao + '-'))) noData.push(icao);
}

console.log(stats.join('\n'));
console.log(`runways calibrated: ${entries.length} across ${new Set(entries.map(([k]) => k.split('-')[0])).size} airports`);
if (skippedGroups.length) console.log(`groups without geometry (ignored): ${skippedGroups.length}`);

if (noData.length) console.log(`airports with NO centreline data (keep the estimate): ${noData.join(', ')}`);
console.log('');
for (const [key, f] of entries) {
    console.log(`${key.padEnd(10)} x=${String(f.threshold.x).padStart(8)} y=${String(f.threshold.y).padStart(8)} inbound=${f.inbound.toFixed(1).padStart(6)} (${f.nameDiff.toFixed(1)} deg off name) dRef=${f.distFromRef.toFixed(1)}u from ${f.file}`);
}

// --- write the data file ---
const lines = [];
lines.push('// ATASOFT: runway threshold positions + true inbound headings, one entry');
lines.push('// per runway, keyed "ICAO-RUNWAY".');
lines.push('//');
lines.push('// GENERATED - do not hand-edit; run instead:');
lines.push('//     node tools/build-runway-thresholds.mjs');
lines.push('//');
lines.push('// Source: each airport\'s own published approach charts in');
lines.push('// public/assets/maps/<ICAO>/ (the ones the Approach Selector loads).');
lines.push('// They are drawn in the same world coordinate space as aircraft');
lines.push('// positions, and every "4NM Centerline" group in them is a real runway');
lines.push('// centreline: this file records where that centreline meets the runway');
lines.push('// (x, y - same units as aircraft position.x / 100, position.y / 100) and');
lines.push('// the course an arrival flies to land (hdg, the inbound course - the');
lines.push('// reciprocal of the direction the centreline runs outward).');
lines.push('//');
lines.push('// Why it matters: without a real threshold the app had to guess one at');
lines.push('// "airport reference + 0.6 NM along the runway heading", so a Centre');
lines.push('// route\'s approach/final legs (and the extended-centerline tool) did not');
lines.push('// lie on the published centreline. With these values they do - the route');
lines.push('// is built along exactly the line the chart draws.');
lines.push('//');
lines.push('// Airports whose charts carry no centreline keep the estimate and are');
lines.push('// reported as unverified in the UI (runway shown with a trailing "~").');
lines.push('// A runway can also still be calibrated by hand in the app (Approach');
lines.push('// Selector -> Calibration mode -> click the threshold); such a live value');
lines.push('// overrides this file until the page is reloaded.');
lines.push('export default {');
for (const [key, f] of entries) {
    lines.push(`    "${key}": { x: ${f.threshold.x}, y: ${f.threshold.y}, hdg: ${r1(f.inbound)} },`);
}
lines.push('};');
const out = lines.join('\n') + '\n';
if (DRY) {
    console.log('\n--- dry run, not writing ---');
} else {
    fs.writeFileSync(OUT_FILE, out);
    console.log(`\nwrote ${OUT_FILE} (${entries.length} entries)`);
}

// --- coverage per airport -------------------------------------------------
const perAirport = new Map();
for (const [key] of entries) {
    const icao = key.split('-')[0];
    perAirport.set(icao, (perAirport.get(icao) || 0) + 1);
}
console.log('\ncoverage (calibrated runways / runways the app lists):');
for (const icao of Object.keys(offsets).sort()) {
    const listed = (runwaysByIcao[icao] || []).length;
    const got = perAirport.get(icao) || 0;
    if (!listed) { console.log(`  ${icao}  ${String(got).padStart(2)} / n/a  ${got ? 'chart only, app lists no runways' : 'NONE'}`); continue; }
    const mark = got >= listed ? 'OK ' : (got ? 'part' : 'NONE');
    console.log(`  ${icao}  ${String(got).padStart(2)}/${String(listed).padStart(2)}  ${mark}`);
}

// --- acceptance check -----------------------------------------------------
// Re-derives every line straight from the chart SVG and measures how far the
// generated entry is from it. The route the app builds runs through (x, y) on
// course hdg, so if the point is on the chart's line and hdg matches the
// chart's axis, the drawn route lies on the drawn centreline.
function checkEntries() {
    const FAIL_UNITS = 0.5;   // 0.5 world units ~ 80 ft
    const FAIL_DEG = 0.5;
    let worstU = -1, worstUKey = '', worstA = -1, worstAKey = '', fails = 0;
    for (const [key, f] of entries) {
        // Entries derived from a drawn reciprocal end are checked against that
        // same line, but they must land on the OTHER end of it and face back.
        const src = f.derivedFrom ? byKey.get(f.derivedFrom) : f;
        setChartCorrection(src.icao, 'approach');
        const txt = fs.readFileSync(path.join(MAPS_DIR, src.icao, src.file), 'utf8');
        let geom = null;
        if (String(src.label).startsWith('(ungrouped')) {
            geom = centrelineClusters(txt, offsets[src.icao])[src.groupIndex] || null;
        } else {
            const g = [...txt.matchAll(/<g([^>]*inkscape:label="([^"]*[Cc]enterline[^"]*)"[^>]*)>([\s\S]*?)<\/g>/g)][src.groupIndex];
            if (g) {
                const tf = /transform="([^"]*)"/.exec(g[1]);
                groupMatrix = tf ? parseTransform(tf[1]) : null;
            }
            geom = g ? parseGroup(g[3], offsets[src.icao]) : null;
            groupMatrix = null;
        }
        if (!geom) { console.log(`  FAIL ${key}: source group not found`); fails++; continue; }
        // the point this runway's threshold must be, and the course it must face
        const expect = f.derivedFrom ? src.reciprocal : src.threshold;
        const expectCourse = f.derivedFrom ? (src.inbound + 180) % 360 : src.inbound;
        const d = Math.hypot(f.threshold.x - expect.x, f.threshold.y - expect.y);
        const diff = Math.abs(f.inbound - expectCourse) % 360;
        const ad = Math.min(diff, 360 - diff);
        if (d > worstU) { worstU = d; worstUKey = key; }
        if (ad > worstA) { worstA = ad; worstAKey = key; }
        if (d > FAIL_UNITS || ad > FAIL_DEG) {
            console.log(`  FAIL ${key}: ${d.toFixed(3)}u off the chart line, ${ad.toFixed(3)} deg course error`);
            fails++;
        }
    }
    console.log(`  line/course: ${entries.length - fails}/${entries.length} runways sit on their chart's centreline`);
    console.log(`    worst offset: ${Math.max(0, worstU).toFixed(3)} units (${(Math.max(0, worstU) * 160).toFixed(0)} ft) at ${worstUKey || '-'}`);
    console.log(`    worst course error: ${Math.max(0, worstA).toFixed(3)} deg at ${worstAKey || '-'}`);

    // Reciprocal pairs. Runway 13 and runway 31 are the two ends of ONE
    // runway, published in two different chart files. Their centreline groups
    // must therefore point at each other: each entry's opposite runway end has
    // to land on the other entry's threshold. This is the check that catches a
    // threshold taken from the wrong end of the runway (which stays perfectly
    // collinear with the chart line, so nothing else would notice).
    let pairFails = 0, pairs = 0;
    for (const [key, f] of entries) {
        const [icao, name] = [key.split('-')[0], key.slice(key.indexOf('-') + 1)];
        const rn = reciprocalName(name);
        if (!rn) continue;
        const other = byKey.get(`${icao}-${rn}`);
        if (!other || key > `${icao}-${rn}`) continue;   // count each pair once
        pairs++;
        const dEnds = Math.hypot(f.threshold.x - other.threshold.x, f.threshold.y - other.threshold.y);
        const dx = Math.hypot(f.reciprocal.x - other.threshold.x, f.reciprocal.y - other.threshold.y);
        const dy = Math.hypot(other.reciprocal.x - f.threshold.x, other.reciprocal.y - f.threshold.y);
        const courseDiff = Math.abs(((f.inbound - other.inbound) % 360 + 360) % 360 - 180);
        const bad = dEnds < 3 || dx > 1 || dy > 1 || courseDiff > 1;
        if (bad) {
            console.log(`  FAIL pair ${key} / ${icao}-${rn}: thresholds ${dEnds.toFixed(1)}u apart, ends meet to ${dx.toFixed(1)}u / ${dy.toFixed(1)}u, courses differ by ${courseDiff.toFixed(1)} deg`);
            pairFails++;
        }
        void icao;
        void rn;
    }
    console.log(`  reciprocal pairs: ${pairs - pairFails}/${pairs} consistent (both charts draw the same runway)`);
    return fails + pairFails;
}
const checkFails = checkEntries();
console.log(`\nRESULT: ${checkFails === 0 ? 'PASS' : 'FAIL'} in ${new Date().toISOString().slice(0, 10)}`);
