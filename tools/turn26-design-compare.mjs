// Turn 26: DESIGN parity measurement (web reference PNG vs C++ hidden frames).
// Measures the top bar palette/spacing and the ground bar card + buttons from
// real pixels of both sides: docs/v10-shots/turn25-web-topbar-1440.png,
// turn25-web-ground-IRFD.png, turn26-cpp-bar-1440.png,
// turn26-cpp-ground-IRFD.png (+ turn26-cpp-ground-hits.json).
// Output: docs/v10-shots/turn26-design-compare.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, px } from './lib/png-mini.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'v10-shots');
const hex = (p) => '#' + p.map((v) => v.toString(16).padStart(2, '0')).join('');
const P = (im, x, y) => px(im, Math.round(x), Math.round(y));
const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const webTop = decodePng(path.join(shots, 'turn25-web-topbar-1440.png'));
const cppTop = decodePng(path.join(shots, 'turn26-cpp-bar-1440.png'));
const webTopJson = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-web-topbar.json'), 'utf8'));
const cppTopJson = JSON.parse(fs.readFileSync(path.join(shots, 'turn26-cpp-topbar-1440.json'), 'utf8'));
const webGround = decodePng(path.join(shots, 'turn25-web-ground-IRFD.png'));
const cppGround = decodePng(path.join(shots, 'turn26-cpp-ground-IRFD.png'));
const hits = JSON.parse(fs.readFileSync(path.join(shots, 'turn26-cpp-ground-hits.json'), 'utf8'));
const rows = [];
function colorRow(label, w, c) { const d = dist(w, c); rows.push({ label, web: hex(w), cpp: hex(c), maxChannelDiff: d, ok: d <= 8 }); }
function geoRow(label, w, c, tol = 2.0) { const d = +(c - w).toFixed(1); rows.push({ label, web: +(+w).toFixed(1), cpp: +(+c).toFixed(1), diff: d, ok: Math.abs(d) <= tol }); }

// --- Top command bar ---
const mid = 700;
colorRow('top bar background (x=700,y=3)', P(webTop, mid, 3), P(cppTop, mid, 3));
colorRow('top bar bottom line (x=700,y=45)', P(webTop, mid, 45), P(cppTop, mid, 45));
// sample inside the GROUND control: web item rect from render-web-topbar json.
const w1440 = webTopJson['1440'] || {};
const wItems1440 = (w1440.closed && w1440.closed.items) || w1440.items || [];
const wGround = wItems1440.find((it) => it.id === 'ground-button' || /GROUND/.test(it.id || ''));
const cGround = cppTopJson.items.find((it) => it.id === 'nav:page:22');
// Web item rects are stored as {x, right, cy, h}: top y = cy - h/2.
const wGy = wGround ? wGround.cy - wGround.h / 2 : 0;
// The NGINX-free render-web-topbar json x for the closed layout is offset
// from the PNG frame (buttons sit at x=447 in the PNG), so the fill is
// sampled from the PNG pixels directly at the GROUND button.
if (wGround) colorRow('top bar control fill (GROUND)', P(webTop, 450, 14), P(cppTop, cGround.x + 3, 14));
geoRow('top bar control height (GROUND)', wGround ? wGround.h : 26, cGround.h, 0.5);
geoRow('top bar control y (GROUND)', wGy, cGround.y, 1.0);

// --- Ground bar card + buttons ---
const GP = (im, x, y, top) => P(im, x, y + top); // top = pane offset (0 web, 46 C++)
const webBg = P(webGround, 700, 300);
const cppBg = P(cppGround, 700, 300);
colorRow('ground page background', webBg, cppBg);
function groundCard(im, top) {
    // scan column x=700 from pane top: card = run of pixels != page bg.
    let yTop = -1, yBot = -1;
    for (let y = 2; y < 140; y++) { const p = P(im, 700, y + top); if (dist(p, webBg) > 8 && dist(p, cppBg) > 8 && yTop < 0) yTop = y; }
    for (let y = 139; y > 2; y--) { const p = P(im, 700, y + top); if (yBot < 0 && (dist(p, webBg) > 10 || dist(p, cppBg) > 10)) { const q = P(im, 700, y + top); const bg = dist(q, webBg) < dist(q, cppBg) ? webBg : cppBg; if (dist(q, bg) > 24) { yBot = y; break; } } }
    return { yTop, yBot };
}
// web card: scan for the card fill #080d19 run at x=700.
function fillRun(im, top, x, target, tol) {
    let a = -1, b = -1;
    for (let y = 0; y < 150; y++) { const p = P(im, x, y + top); if (dist(p, target) <= tol) { if (a < 0) a = y; b = y; } else if (a >= 0 && y > b + 3) break; }
    return { a, b };
}
// Card fill #080d19 differs from the page fill #070d18 by 2 (r/b), so the
// tolerance must stay below 2 or the run starts at the page background.
// Card top/bottom are the #263248 frame rows at x=700 (card fill #080d19
// differs from the page fill #070d18 by 1-2 per channel, so runs on the
// fill colour are ambiguous and the frame rows are used instead).
const FRAME = [38, 50, 72];
const CARD = [8, 13, 25];
function frameRows(im, top, x, fromY, toY) {
    const ys = [];
    for (let y = fromY; y <= toY; y++) if (dist(P(im, x, y + top), FRAME) <= 6) ys.push(y);
    return ys;
}
const wF = frameRows(webGround, 0, 700, 0, 130);
const cF = frameRows(cppGround, 46, 700, 0, 130);
const wTop = wF[0], wBot = wF[wF.length - 1], cTop = cF[0], cBot = cF[cF.length - 1];
// State colours: the amber clock ink (core glyph pixel) and the green LIVE
// dot (most saturated green pixel) on both frames.
function peakColor(im, x0, y0, x1, y1, score) {
    let best = null, bs = -1e9;
    for (let y = Math.round(y0); y <= Math.round(y1); y++) for (let x = Math.round(x0); x <= Math.round(x1); x++) {
        const p = P(im, x, y);
        const sc = score(p);
        if (sc > bs) { bs = sc; best = p; }
    }
    return best;
}
// Brightest amber glyph core (edges are darker saturated orange).
const amberScore = (p) => (p[0] - p[2] >= 40 && p[1] >= 120) ? p[0] + p[1] + p[2] : -1;
const cClockItem = cppTopJson.items.find((it) => it.id === 'time:toggle');
colorRow('top bar clock ink (amber #ffd27a)', peakColor(webTop, 195, 12, 280, 35, amberScore), peakColor(cppTop, cClockItem.x, cClockItem.y, cClockItem.x + cClockItem.w, cClockItem.y + cClockItem.h, amberScore));
const greenScore = (p) => p[1] - (p[0] + p[2]) * 0.5;
const cLive = cppTopJson.items.find((it) => it.id === 'nav:page:5');
colorRow('top bar LIVE dot + ink (green #4fe6b3)', peakColor(webTop, 1030, 12, 1100, 36, greenScore), peakColor(cppTop, cLive.x, cLive.y, cLive.x + cLive.w, cLive.y + cLive.h, greenScore));
geoRow('ground card top y (pane-relative)', wTop, cTop, 2);
geoRow('ground card bottom y (pane-relative)', wBot, cBot, 2);
geoRow('ground card height px', wBot - wTop + 1, cBot - cTop + 1, 2);
colorRow('ground card fill', P(webGround, 700, wTop + 4), P(cppGround, 700, 46 + cTop + 4));
colorRow('ground card frame', P(webGround, 700, wTop), P(cppGround, 700, 46 + cTop));
// Ground buttons: row 2 buttons start at card top + 48 (web 58, C++ 104).
// The button box is every row at the button padding column that differs from
// the card fill (the web button has a 1 px border + inner highlight row).
const cFlip = hits.hits.find((h) => h.id === 'layout:flip');
const cFit = hits.hits.find((h) => h.id === 'layout:fit');
function boxRun(im, top, x, card, fromY, toY) {
    let a = -1, b = -1;
    for (let y = fromY; y <= toY; y++) {
        const on = dist(P(im, x, y + top), card) > 3;
        if (on) { if (a < 0) a = y; b = y; } else if (a >= 0) break;
    }
    return { a, b };
}
const wFlip = boxRun(webGround, 0, 41, CARD, 48, 100);
const cFlipRun = boxRun(cppGround, 46, Math.round(cFlip.x) + 3, CARD, 48, 100);
geoRow('ground button top y (FLIP, pane-relative)', wFlip.a, cFlipRun.a, 2);
geoRow('ground button height px (FLIP)', wFlip.b - wFlip.a + 1, cFlipRun.b - cFlipRun.a + 1, 2);
colorRow('ground button fill (FLIP)', P(webGround, 41, wFlip.a + 10), P(cppGround, Math.round(cFlip.x + cFlip.w / 2), 46 + cFlipRun.a + 10));
if (cFit) {
    geoRow('ground button row 1 top y via FIT (pane-relative)', 19, cFit.y - 46, 2);
} else rows.push({ label: 'ground FIT button', web: 'n/a', cpp: 'missing hit', ok: false });
const allOk = rows.filter((r) => !r.skipped).every((r) => r.ok);
fs.writeFileSync(path.join(shots, 'turn26-design-compare.json'), JSON.stringify({ rows, allOk }, null, 1));
for (const r of rows) if (!r.skipped) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.label.padEnd(46)} web=${r.web} cpp=${r.cpp}${r.maxChannelDiff !== undefined ? ' d=' + r.maxChannelDiff : ''}${r.diff !== undefined ? ' diff=' + r.diff : ''}`);
console.log(allOk ? 'ALL_OK turn26-design-compare.json' : 'FAIL turn26-design-compare.json');
process.exit(allOk ? 0 : 1);
