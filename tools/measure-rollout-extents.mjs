// ATASOFT: measure where the pavement REALLY is, from how aircraft move.
//
// WHY: the guide (Zedruc, "How To Align Airport Layouts") says to measure your
// reference points in-game and on the chart, at the same spots. The most
// accurate in-game measurement available here is the on-ground rollout: an
// aircraft that is rolling on a runway is ON the real pavement. Projecting
// those points onto a runway's axis gives the real centreline (position and
// direction) AND how far along the runway aircraft actually got.
//
//   node tools/measure-rollout-extents.mjs --icao IPPH [--trails f1,f2]
//
// Reads src/data/RunwayThresholds.js for the runway lines and one or more trail
// stores ({ trails: { callsign: [[x, y, alt, onGround], ...] } }).
import fs from 'node:fs';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', 'IPPH')).toUpperCase();
const FILES = (argOf('--trails', 'cache/trails.json') || '').split(',').map(s => s.trim()).filter(Boolean);
const FT = 183.7;

const rwys = {};
for (const m of fs.readFileSync('src/data/RunwayThresholds.js', 'utf8')
    .matchAll(/"([A-Z]{4})-([0-9]{1,2}[LCR]?)":\s*\{\s*x:\s*(-?[\d.]+),\s*y:\s*(-?[\d.]+),\s*hdg:\s*(-?[\d.]+)/g)) {
    if (m[1] !== ICAO) continue;
    const hdg = ((+m[5] % 360) + 360) % 360;
    rwys[m[2]] = { rwy: m[2], x: +m[3], y: +m[4], hdg, u: { x: Math.sin(hdg * Math.PI / 180), y: -Math.cos(hdg * Math.PI / 180) } };
}
if (!Object.keys(rwys).length) { console.error(`no ${ICAO} runways in RunwayThresholds.js`); process.exit(2); }

const acc = {};   // rwy -> points {along, perp, callsign}
for (const r of Object.keys(rwys)) acc[r] = [];

for (const f of FILES) {
    if (!fs.existsSync(f)) { console.warn(`skip missing ${f}`); continue; }
    let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.warn(`skip bad ${f}`); continue; }
    const store = j.trails || j;
    for (const [cs, pts] of Object.entries(store)) {
        if (!Array.isArray(pts)) continue;
        for (const p of pts) {
            if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
            if (p[3] !== 1) continue;                // on the ground only
            const x = p[0] / 100, y = p[1] / 100;
            let best = null;
            for (const r of Object.values(rwys)) {
                const dx = x - r.x, dy = y - r.y;
                const along = dx * r.u.x + dy * r.u.y;
                const perp = dx * r.u.y - dy * r.u.x;
                if (Math.abs(perp) > 0.7) continue;
                if (along < -3 || along > 30) continue;
                if (!best || Math.abs(perp) < Math.abs(best.perp)) best = { rwy: r.rwy, along, perp };
            }
            if (best) acc[best.rwy].push({ ...best, cs });
        }
    }
}

console.log(`\n${ICAO} - where aircraft really roll (1 unit = ${FT} ft)`);
for (const r of Object.values(rwys)) {
    const list = acc[r.rwy];
    if (!list.length) { console.log(`  RWY ${r.rwy.padEnd(3)}  no on-ground points`); continue; }
    const alongs = list.map(p => p.along).sort((a, b) => a - b);
    const perps = list.map(p => p.perp);
    const meanPerp = perps.reduce((a, b) => a + b, 0) / perps.length;
    const pct = q => alongs[Math.min(alongs.length - 1, Math.max(0, Math.floor(q * alongs.length)))];
    console.log(`  RWY ${r.rwy.padEnd(3)}  app line at (${r.x}, ${r.y}) hdg ${r.hdg}`);
    console.log(`      ${list.length} on-ground points from ${new Set(list.map(p => p.cs)).size} aircraft, users: ${[...new Set(list.map(p => p.cs))].slice(0, 4).join(', ')}`);
    console.log(`      along the runway: ${(pct(0.02) * FT).toFixed(0)} ft .. ${(pct(0.98) * FT).toFixed(0)} ft  (mean perpendicular ${(meanPerp * FT).toFixed(0)} ft)`);
}

// --- what the app's own runway lines say, for comparison --------------------
console.log('\n  app runway lines (threshold to threshold):');
for (const a of Object.keys(rwys)) {
    const b = String((parseInt(a, 10) + 18) % 36).padStart(2, '0');
    if (!rwys[b]) continue;
    const A = rwys[a], B = rwys[b];
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    if (parseInt(a, 10) < parseInt(b, 10)) console.log(`    ${a}/${b}: ${len.toFixed(2)} u = ${(len * FT).toFixed(0)} ft`);
}
console.log('');
