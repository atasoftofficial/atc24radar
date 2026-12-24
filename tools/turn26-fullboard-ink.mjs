// Turn 26: ATIS ink parity measured ON THE FULL-WIDTH BOARD FRAMES.
// Web = turn25-web-atis-1440.png (Chromium 1440 full board, 3 columns), card
// IBTH at the rendered amber border x (≈40), y from the DOM (120.6).
// C++ = hidden selftest 1440 frame atis-board-full.png, card airport:IBTH from
// 36b-atis-board-full.json. Same scan geometry/modes as turn26-atis-ink.mjs,
// every value is relative to the card box.
// Usage: node tools/turn26-fullboard-ink.mjs <cppFrame.png> <cppState.json>
// Output: docs/v10-shots/turn26-fullboard-ink.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './lib/png-mini.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'v10-shots');
const cppPng = process.argv[2];
const statePath = process.argv[3];
if (!cppPng || !statePath) { console.log('usage: turn26-fullboard-ink.mjs <cppFrame.png> <cppState.json>'); process.exit(2); }
const web = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-web-atis.json'), 'utf8'));
const wIB = web.cards.find((c) => c.airport === 'IBTH');
const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const cIB = st.hits.filter((h) => /^airport:[A-Z]{4}$/.test(h.id)).map((h) => ({ id: h.id.replace('airport:', ''), x: h.x, y: h.y, w: h.w, h: h.h })).find((c) => c.id === 'IBTH');
if (!wIB || !cIB) { console.log('IBTH card missing', Boolean(wIB), Boolean(cIB)); process.exit(1); }
const W = decodePng(path.join(shots, 'turn25-web-atis-1440.png'));
const C = decodePng(cppPng);
const P = (img, x, y) => { const i = (Math.round(y) * img.w + Math.round(x)) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
const maxd = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));
const BG = [10, 16, 23]; // card background #0a1017
const PLATE = [5, 8, 12];

// Rendered card left border: amber pixels on the card mid row (PNG frame has
// no scrollbar, so it sits ~8 px right of the DOM rect).
let webCardX = -1;
{
    const rowY = Math.round(wIB.card.y + 80);
    for (let x = 0; x < 200; x++) {
        const p = P(W, x, rowY);
        if (p[0] >= 180 && p[1] >= 130 && p[2] <= 110 && p[0] - p[2] >= 90) { webCardX = x; break; }
    }
}
const webCard = { ...wIB.card, x: webCardX >= 0 ? webCardX : wIB.card.x };
function inkBbox(img, card, rel, mode) {
    const x0 = Math.round(card.x + rel.dx), x1 = Math.round(card.x + rel.dx + rel.w);
    const y0 = Math.round(card.y + rel.dy), y1 = Math.round(card.y + rel.dy + rel.h);
    let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const p = P(img, x, y);
        let hit = false;
        if (mode === 'white') hit = lum(p) > 130;
        else if (mode === 'amber') hit = p[0] >= 100 && p[1] >= 75 && p[0] - p[2] >= 40 && p[1] - p[2] >= 22 && p[2] <= 110;
        else if (mode === 'faint') hit = maxd(p, BG) > 42 && lum(p) > 55;
        if (hit) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; n++; }
    }
    if (maxX < 0) return null;
    return { x0: +(minX - card.x).toFixed(1), x1: +(maxX - card.x).toFixed(1), y0: +(minY - card.y).toFixed(1), y1: +(maxY - card.y).toFixed(1), n };
}
function inkRunsX(img, card, rel, thr) {
    const x0 = Math.round(card.x + rel.dx), x1 = Math.round(card.x + rel.dx + rel.w);
    const y0 = Math.round(card.y + rel.dy) + 3, y1 = Math.round(card.y + rel.dy + rel.h) - 3;
    const bgc = P(img, card.x + rel.dx + 3, card.y + rel.dy + rel.h - 3.2);
    const cols = [];
    for (let x = x0; x < x1; x++) {
        let any = false;
        for (let y = y0; y < y1; y++) { const p = P(img, x, y); if (maxd(p, bgc) > thr) { any = true; break; } }
        cols.push(any);
    }
    const runs = [];
    let s = -1;
    for (let i = 0; i <= cols.length; i++) {
        const on = i < cols.length && cols[i];
        if (on && s < 0) s = i;
        if (!on && s >= 0) { runs.push([s + x0 - card.x, i - 1 + x0 - card.x]); s = -1; }
    }
    const merged = [];
    for (const r of runs) {
        if (merged.length && r[0] - merged[merged.length - 1][1] <= 4.5) merged[merged.length - 1][1] = r[1];
        else merged.push(r.slice());
    }
    return merged.map((r) => ({ x0: +r[0].toFixed(1), x1: +r[1].toFixed(1) }));
}
function textBands(img, card, rel) {
    const x0 = Math.round(card.x + rel.dx) + 3, x1 = Math.round(card.x + rel.dx + rel.w) - 3;
    const y0 = Math.round(card.y + rel.dy) + 3, y1 = Math.round(card.y + rel.dy + rel.h) - 3;
    const plateBg = P(img, card.x + rel.dx + 4, card.y + rel.dy + 4);
    const rows = [];
    for (let y = y0; y < y1; y++) {
        let minX = 1e9, maxX = -1;
        for (let x = x0; x < x1; x++) { const p = P(img, x, y); if (maxd(p, plateBg) > 55 && lum(p) > 70) { if (x < minX) minX = x; if (x > maxX) maxX = x; } }
        rows.push(maxX >= 0 ? { minX, maxX } : null);
    }
    const bands = [];
    let s = -1, minX = 1e9, maxX = -1;
    for (let i = 0; i <= rows.length; i++) {
        const r = i < rows.length ? rows[i] : null;
        if (r) { if (s < 0) { s = i; minX = 1e9; maxX = -1; } if (r.minX < minX) minX = r.minX; if (r.maxX > maxX) maxX = r.maxX; }
        else if (s >= 0) {
            bands.push({ yTop: +(s + y0 - card.y).toFixed(1), yBot: +(i - 1 + y0 - card.y).toFixed(1), yMid: +((s + i - 1) / 2 + y0 - card.y).toFixed(2), x0: +(minX - card.x).toFixed(1), x1: +(maxX - card.x).toFixed(1) });
            s = -1;
        }
    }
    return bands;
}
const geom = {
    apt: { dx: 19, dy: 13.9, w: 45.1, h: 18 },
    info: { dx: 70.1, dy: 13.9, w: 54.8, h: 18 },
    chip0: { dx: 130.8, dy: 13, w: 65.8, h: 19.9 },
    editor: { dx: 312, dy: 40, w: 118, h: 20 },
    plate: { dx: 19, dy: 66.8, w: 411.3, h: 128 },
};
function measure(img, card) {
    const apt = inkBbox(img, card, geom.apt, 'white');
    const info = inkBbox(img, card, geom.info, 'amber');
    const chipRuns = inkRunsX(img, card, geom.chip0, 40);
    const editor = inkBbox(img, card, geom.editor, 'faint');
    const bands = textBands(img, card, geom.plate);
    const steps = bands.slice(1).map((b, i) => +(b.yMid - bands[i].yMid).toFixed(2));
    return { apt, info, chipLabel: chipRuns[0] || null, chipValue: chipRuns[1] || null, editor, line1: bands[0] || null, line2: bands[1] || null, lineCount: bands.length, lineSteps: steps };
}
const wm = measure(W, webCard);
const cm = measure(C, cIB);
const rows = [];
const pair = (label, w, c) => {
    const diffs = ['x0', 'x1', 'y0', 'y1'].filter((k) => w && c && w[k] !== undefined && c[k] !== undefined).map((k) => +(c[k] - w[k]).toFixed(1));
    const maxAbs = diffs.length ? Math.max(...diffs.map(Math.abs)) : null;
    rows.push({ label, web: w, cpp: c, maxAbs, ok: maxAbs !== null && maxAbs <= 2 });
};
pair('full-width card: airport code ink', wm.apt, cm.apt);
pair('full-width card: INFO chip ink', wm.info, cm.info);
pair('full-width card: chip label ink', wm.chipLabel, cm.chipLabel);
pair('full-width card: chip value ink', wm.chipValue, cm.chipValue);
pair('full-width card: editor ink', wm.editor, cm.editor);
pair('full-width card: verbatim line 1', wm.line1, cm.line1);
pair('full-width card: verbatim line 2', wm.line2, cm.line2);
const stepsOk = JSON.stringify(wm.lineSteps) === JSON.stringify(cm.lineSteps);
rows.push({ label: 'full-width card: verbatim line steps', web: wm.lineSteps.join(','), cpp: cm.lineSteps.join(','), diff: 0, ok: stepsOk });
const allOk = rows.every((r) => r.ok);
const out = { webFrame: 'turn25-web-atis-1440.png', webCard, cppFrame: path.basename(cppPng), cppCard: cIB, rows, allOk };
fs.writeFileSync(path.join(shots, 'turn26-fullboard-ink.json'), JSON.stringify(out, null, 1));
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.label}: max=${r.maxAbs === null ? r.web + ' vs ' + r.cpp : r.maxAbs}`);
console.log(allOk ? 'ALL_OK turn26-fullboard-ink.json' : 'FAIL turn26-fullboard-ink.json');
process.exit(allOk ? 0 : 1);
