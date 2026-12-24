// Turn 26: crop + pixel-scan the hidden C++ command bar frames (1280, 1200,
// 1440, 1920) and verify the responsive rules (narrow < 1380, tight < 1240,
// compactUser < 1400) against the measured hit boxes.
// Input:  docs/v10-shots/turn26-cpp-bar-<w>.png + turn26-cpp-topbar-<w>.json
// Output: docs/v10-shots/turn26-cpp-bar-<w>-crop.png (0..60 px) + turn26-cpp-bars-scan.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, crop, save, px } from './lib/png-mini.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'v10-shots');
const hex = (p) => '#' + p.map((v) => v.toString(16).padStart(2, '0')).join('');
const widths = [1200, 1280, 1440, 1920];
const out = { method: 'offscreen QA frames of the hidden window (ATC24_QA_HIDDEN=1, ATC24_QA_SHOT) + live hit boxes', widths: {} };
let okAll = true;
for (const w of widths) {
    const pngPath = path.join(shots, `turn26-cpp-bar-${w}.png`);
    const jsonPath = path.join(shots, `turn26-cpp-topbar-${w}.json`);
    if (!fs.existsSync(pngPath) || !fs.existsSync(jsonPath)) { out.widths[w] = { missing: true }; okAll = false; continue; }
    const img = decodePng(pngPath);
    const cw = Math.min(w, img.w);
    const cropPath = path.join(shots, `turn26-cpp-bar-${w}-crop.png`);
    save(cropPath, crop(img, 0, 0, cw, 60, 1));
    const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const mid = Math.floor(cw / 2);
    const bg = px(img, mid, 3);
    const border = px(img, mid, 45);
    const below = px(img, mid, 47);
    const item = (id) => j.items.find((it) => it.id === id);
    // bar height: scan an empty column in the gap between the left flow and
    // the right cluster (never through a control or glyph) for the first
    // non-background row (the 1 px bottom line).
    const rightIds0 = new Set(['settings:open', 'nav:page:5', 'nav:account', 'window:fullscreen', 'window:min', 'window:max', 'window:close']);
    const lf = j.items.filter((it) => !rightIds0.has(it.id));
    const rc = j.items.filter((it) => rightIds0.has(it.id));
    const col = Math.round((Math.max(...lf.map((it) => it.x + it.w)) + Math.min(...rc.map((it) => it.x))) / 2);
    let barH = 0;
    for (let y = 0; y < 60; y++) { const p = px(img, col, y); if (hex(p) !== hex(bg)) { barH = y + 1; break; } }
    const W = j.window.clientW;
    const field = item('field:radar');
    const find = item('find:callsign');
    const station = item('airport:menu');
    const account = item('nav:account');
    const airport = item('open:airport-overview');
    const expect = {
        narrow: W < 1380, tight: W < 1240, compactUser: W < 1400,
    };
    const checks = {
        narrow_search: field ? Math.abs(field.w - (expect.tight ? 70 : expect.narrow ? 92 : 127)) <= 0.6 : false,
        narrow_station: station ? Math.abs(station.w - (expect.narrow ? 74 : 82)) <= 0.6 : false,
        tight_airport_hidden: expect.tight ? !airport : Boolean(airport),
        compactUser_account: account ? Math.abs(account.w - (expect.compactUser ? 40 : 120)) <= 0.6 : false,
        find_suffix: find ? Math.abs(find.w - 44) <= 0.6 : false,
    };
    // No overlaps: sort the bar items by x and compare each right edge.
    const items = j.items.slice().sort((a, b) => a.x - b.x);
    let overlap = null;
    for (let i = 1; i < items.length; i++) {
        const prev = items[i - 1];
        if (items[i].x < prev.x + prev.w - 0.6) overlap = `${prev.id} -> ${items[i].id}`;
    }
    // Left flow must end before the right cluster (account / settings / live / window buttons).
    const rightIds = new Set(['settings:open', 'nav:page:5', 'nav:account', 'window:fullscreen', 'window:min', 'window:max', 'window:close']);
    const leftFlow = items.filter((it) => !rightIds.has(it.id));
    const rightCluster = items.filter((it) => rightIds.has(it.id));
    const leftEnd = Math.max(...leftFlow.map((it) => it.x + it.w));
    const rightStart = Math.min(...rightCluster.map((it) => it.x));
    const gap = +(rightStart - leftEnd).toFixed(1);
    checks.no_overlap = !overlap;
    checks.left_flow_before_right_cluster = gap >= 0;
    const ok = Object.values(checks).every(Boolean) && barH === 46 && Math.abs(j.barH - 46) < 0.01;
    if (!ok) okAll = false;
    out.widths[w] = {
        client: `${j.window.clientW}x${j.window.clientH}`, frame: `${img.w}x${img.h}`, crop: path.basename(cropPath),
        barH, barBg: hex(bg), barBottomLine: hex(border), belowBar: hex(below),
        rules: expect, checks, overlap, leftFlowEnd: leftEnd, rightClusterStart: rightStart, gap,
        ok,
        items: items.map((it) => ({ id: it.id, x: it.x, y: it.y, w: it.w, h: it.h })),
    };
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${w}: barH=${barH} bg=${hex(bg)} line=${hex(border)} rules=${JSON.stringify(expect)} gap=${gap} ${overlap ? 'overlap=' + overlap : ''}`);
}
out.allOk = okAll;
fs.writeFileSync(path.join(shots, 'turn26-cpp-bars-scan.json'), JSON.stringify(out, null, 1));
console.log(out.allOk ? 'ALL_OK turn26-cpp-bars-scan.json' : 'FAIL turn26-cpp-bars-scan.json');
process.exit(out.allOk ? 0 : 1);
