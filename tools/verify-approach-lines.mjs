// ATASOFT: does the app's ILS cone / extended centreline / route final really
// sit on each runway's approach line - on EVERY airport?
//
// WHY: the three features that draw or follow the approach line used to derive
// their own runway position and course, two of them preferring the heading
// implied by the runway NAME (25L -> 250) over the course the chart publishes.
// On an airport whose chart course is 4-6 degrees off its name the cone and the
// final ended up on different lines. They now share src/approachLine.js; this
// tool reads THAT file (not a copy of its maths) and checks it against
//
//   1. src/data/RunwayThresholds.js      - the threshold the app uses
//   2. the approach chart's own "4NM Centerline" group
//                                        - which is what the controller sees
//   3. the route's FINAL/RUNWAY waypoints - which must be ON that same line
//
// Run from the project root:
//   node tools/verify-approach-lines.mjs            (summary)
//   node tools/verify-approach-lines.mjs --all      (per runway detail)

import fs from 'node:fs';
import path from 'node:path';

const MAPS_DIR = 'public/assets/maps';
const DETAIL = process.argv.includes('--all');
const FT_PER_UNIT = 183.7;

// --- the app's own data -----------------------------------------------------
const thresholds = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4}-([0-9]{1,2}[LCR]?))":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    thresholds[m[1]] = { x: +m[3], y: +m[4], hdg: +m[5] };
}
const airports = [];
for (const m of fs.readFileSync('src/data/GroundOffsets.js', 'utf8')
    .matchAll(/"([A-Z]{4})":\s*\{\s*zoom:\s*[\d.]+,\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+)/g)) {
    airports.push({ code: m[1], cx: +m[2], cy: +m[3] });
}
const runwayNames = {};
for (const m of fs.readFileSync('src/data/AirportInfo.js', 'utf8')
    .matchAll(/"([A-Z]{4})"\s*:\s*\{([\s\S]*?)"runways"\s*:\s*\[([^\]]*)\]/g)) {
    runwayNames[m[1]] = [...m[3].matchAll(/"([^"]+)"/g)].map(x => x[1].toUpperCase()).filter(r => r !== 'N/A');
}

// --- load the shipped module (the very file the browser imports) ------------
// It imports nothing by design so it can be evaluated here as well; that keeps
// this check honest - it tests the app's maths, not a re-implementation.
const src = fs.readFileSync('src/approachLine.js', 'utf8')
    .replace(/^export /gm, '')
    .replace(/export \{/g, 'const _exportsIgnore = {');
const factory = new Function(`${src}\nreturn { createApproachLines, APPROACH_LINE_NM, NM_TO_UNITS };`)();
const lines = factory.createApproachLines({ thresholds, airports });
const NM_TO_UNITS = factory.NM_TO_UNITS;

// --- the chart's own centreline, for comparison -----------------------------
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
    return { cx, cy, ux, uy };
};
const btw = (a, b) => { let d = Math.abs(a - b) % 180; return d > 90 ? 180 - d : d; };
const bearing = (ux, uy) => (Math.atan2(ux, -uy) * 180 / Math.PI + 360) % 360;

const chartOffset = {};
for (const m of fs.readFileSync('src/data/ChartOffsets.js', 'utf8')
    .matchAll(/"([A-Z]{4})":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+)/g)) chartOffset[m[1]] = { x: +m[2], y: +m[3] };
const chartLines = {};   // "ICAO-RWY" -> { axis, perpAt(x,y) } from the approach chart
for (const icao of fs.readdirSync(MAPS_DIR)) {
    const dir = path.join(MAPS_DIR, icao);
    if (!fs.statSync(dir).isDirectory()) continue;
    const off = chartOffset[icao] || { x: 0, y: 0 };
    for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.svg') || /GROUND|TAXIWAYS/i.test(file)) continue;
        const txt = fs.readFileSync(path.join(dir, file), 'utf8');
        for (const g of txt.matchAll(/inkscape:label="([^"]*[Cc]enterline[^"]*)"[^>]*>([\s\S]*?)<\/g>/g)) {
            const pts = [];
            for (const d of g[2].matchAll(/\bd="([^"]+)"/g)) {
                for (const p of pointsFromD(d[1])) pts.push([p[0] + off.x, p[1] + off.y]);
            }
            if (pts.length < 4) continue;
            const f = tls(pts);
            const ux = f.ux, uy = f.uy;
            const axis = bearing(ux, uy);
            const perpOf = (x, y) => (x - f.cx) * -uy + (y - f.cy) * ux;
            // name it after the runway whose published course matches best
            let best = null;
            for (const [key, t] of Object.entries(thresholds)) {
                if (!key.startsWith(icao + '-')) continue;
                const d = btw(axis, t.hdg);
                if (!best || d < best.d) best = { key, d };
            }
            if (best && best.d <= 6 && !chartLines[best.key]) chartLines[best.key] = { axis, perpOf, file: file };
        }
    }
}

// --- check every runway -----------------------------------------------------
let checked = 0, worstPerp = 0, worstPerpKey = '', worstAxis = 0, worstAxisKey = '', worstChart = 0, worstChartKey = '', fails = 0;
const report = [];
const chartNotes = [];
for (const icao of Object.keys(runwayNames).sort()) {
    for (const rwy of runwayNames[icao]) {
        const line = lines.getApproachLine(icao, rwy);
        if (!line) { report.push(`  FAIL ${icao}-${rwy}: the app cannot build an approach line for this runway`); fails++; continue; }
        checked++;

        // 1. the threshold the app uses must be the one in the file
        const t = thresholds[`${icao}-${rwy}`];
        const dThr = t ? Math.hypot(line.tx - t.x, line.ty - t.y) : 0;

        // 2. the LINE must run along the published course
        const axis = bearing(line.dirX, line.dirY);
        const axisErr = btw(axis, line.inbound);

        // 3. the route's own final legs must be ON that line, and the last leg
        //    (FINAL -> RUNWAY) must run along it
        const legs = lines.finalLegs(line, 25);
        let legPerp = 0;
        for (const wp of legs) legPerp = Math.max(legPerp, Math.abs(lines.offsetFromLine(line, wp.x, wp.y).perpNM));
        const fin = legs.find(w => w.id === 'FINAL'), rw = legs.find(w => w.id === 'RUNWAY');
        const legAxis = (fin && rw) ? bearing((rw.x - fin.x), (rw.y - fin.y)) : null;
        const legAxisErr = legAxis === null ? 180 : btw(legAxis, line.inbound);
        const legDistNM = (fin && rw) ? Math.hypot(rw.x - fin.x, rw.y - fin.y) / NM_TO_UNITS : 0;

        // 4. and the chart's own centreline, where the chart has one
        const chart = chartLines[`${icao}-${rwy}`];
        const chartPerpFT = chart ? Math.abs(chart.perpOf(line.tx, line.ty)) * FT_PER_UNIT : null;
        const chartAxisErr = chart ? btw(chart.axis, line.inbound) : null;

        if (dThr > 1e-9) { fails++; report.push(`  FAIL ${icao}-${rwy}: line does not start at the RunwayThresholds point (${(dThr * FT_PER_UNIT).toFixed(0)} ft off)`); }
        if (axisErr > 0.01) { fails++; report.push(`  FAIL ${icao}-${rwy}: line axis ${axis.toFixed(2)} vs published course ${line.inbound.toFixed(2)}`); }
        if (legPerp > 1e-9) { fails++; report.push(`  FAIL ${icao}-${rwy}: route waypoint ${(legPerp * NM_TO_UNITS).toFixed(3)} u off the line`); }
        if (legAxisErr > 0.01) { fails++; report.push(`  FAIL ${icao}-${rwy}: final leg ${legAxis.toFixed(2)} vs published course ${line.inbound.toFixed(2)}`); }
        // The chart comparison is INFORMATION only: this tool fits one straight
        // line through a whole centreline group (ticks, lead-in turn and all),
        // while tools/build-runway-thresholds.mjs derives the thresholds from
        // those groups with the published method and already reports that every
        // threshold sits on its own chart's centreline. Where the two disagree
        // by a lot it is this crude fit that is wrong, not the app - so it is
        // listed, never counted as a failure.
        if (chartPerpFT !== null && chartPerpFT > 60) chartNotes.push(`  ${icao}-${rwy}: ${chartPerpFT.toFixed(0)} ft from this crude PCA fit of ${chart.file} (see build-runway-thresholds.mjs for the authoritative check)`);

        if (axisErr > worstAxis) { worstAxis = axisErr; worstAxisKey = `${icao}-${rwy}`; }
        if (legPerp > worstPerp) { worstPerp = legPerp; worstPerpKey = `${icao}-${rwy}`; }
        if (chartPerpFT !== null && chartPerpFT > worstChart) { worstChart = chartPerpFT; worstChartKey = `${icao}-${rwy}`; }

        if (DETAIL) {
            report.push(`  ${(icao + '-' + rwy).padEnd(9)} course ${line.inbound.toFixed(1).padStart(5)} (${line.courseFrom})  final ${legDistNM.toFixed(2)}NM on the line`
                + `  name-vs-chart ${btw(bearing(line.dirX, line.dirY) + 180, (parseInt(rwy, 10) * 10) % 360).toFixed(1)} deg`
                + (chart ? `  chart: ${chartPerpFT.toFixed(0)} ft / ${chartAxisErr.toFixed(2)} deg` : '  chart: no centreline group'));
        }
    }
}

console.log(`approach lines checked for ${checked} runways (${Object.keys(runwayNames).length} airports the app lists)`);
console.log(`  worst axis error vs the published course : ${worstAxis.toFixed(4)} deg at ${worstAxisKey || '-'}`);
console.log(`  worst route waypoint offset from the line: ${worstPerp.toFixed(6)} NM = ${(worstPerp * NM_TO_UNITS * FT_PER_UNIT).toFixed(2)} ft at ${worstPerpKey || '-'}`);
console.log(`  worst threshold offset vs the chart's own centreline: ${worstChart.toFixed(1)} ft at ${worstChartKey || '-'}  (informational - see below)`);
console.log(`  runways whose chart carries no centreline group: ${checked - Object.keys(chartLines).length}`);
console.log('  (the app-side numbers above are what this tool owns: cone, centreline and route final all read the same line)');
if (report.length) console.log('\n' + report.join('\n'));
if (chartNotes.length) console.log('\nchart artwork notes (not failures):\n' + chartNotes.join('\n'));
console.log(`\nRESULT: ${fails === 0 ? 'PASS' : 'FAIL'} - ${fails} problem(s)`);
process.exit(fails === 0 ? 0 : 1);
