// Turn 26: ATIS card ink parity. Scans the real pixels of the web card PNG
// (turn25-web-atis-1440.png, Chromium) and the C++ hidden-run frame
// (atis-board.png, 1360x900 split board) inside the IBTH card and compares
// the first/last ink x of the airport code, INFO chip, first value chip
// label + value, editor, first verbatim line, plus the verbatim line step.
// Output: docs/v10-shots/turn26-atis-ink-compare.json (all diffs <= 2 px).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './lib/png-mini.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'v10-shots');
const webPng = process.argv[2] || path.join(shots, 'turn25-web-atis-1440.png');
const cppPng = process.argv[3];
const hitsPath = process.argv[4];
if (!cppPng || !hitsPath) { console.log('usage: turn26-atis-ink.mjs [webPng] <cppPng> <cppHitsJson>'); process.exit(2); }
const web = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-web-atis.json'), 'utf8'));
const wIB = web.cards.find((c) => c.airport === 'IBTH');
const hits = JSON.parse(fs.readFileSync(hitsPath, 'utf8'));
const cIB = hits.cards.find((c) => c.id === 'airport:IBTH');
if (!wIB || !cIB) { console.log('IBTH card missing', Boolean(wIB), Boolean(cIB)); process.exit(1); }
const W = decodePng(webPng);
const C = decodePng(cppPng);
// The Chromium screenshot renders the board at the full 1440 px window (no
// classic scrollbar), so its first card sits 8 px right of the DOM rect that
// was measured with the 16 px scrollbar viewport. Detect the amber left border
// of the first card in the PNG itself; keep the DOM y.
let webCardX = -1;
{
    const rowY = Math.round(wIB.card.y + 80);
    for (let x = 0; x < 200; x++) {
        const p = (() => { const i = (rowY * W.w + x) * W.bpp; return [W.data[i], W.data[i + 1], W.data[i + 2]]; })();
        if (p[0] >= 180 && p[1] >= 130 && p[2] <= 110 && p[0] - p[2] >= 90) { webCardX = x; break; }
    }
}
const webCard = { ...wIB.card, x: webCardX >= 0 ? webCardX : wIB.card.x };
const P = (img, x, y) => { const i = (Math.round(y) * img.w + Math.round(x)) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const lum = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
const maxd = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));
const BG = [10, 16, 23]; // card background #0a1017
const PLATE = [5, 8, 12]; // plate/chip background #05080c

// bbox of ink in a region (card-relative box), ink = pixel far from local bg.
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
        else if (mode === 'plate') hit = maxd(p, PLATE) > 55 && lum(p) > 60;
        if (hit) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; n++; }
    }
    if (maxX < 0) return null;
    return { x0: +(minX - card.x).toFixed(1), x1: +(maxX - card.x).toFixed(1), y0: +(minY - card.y).toFixed(1), y1: +(maxY - card.y).toFixed(1), n };
}
function inkRunsX(img, card, rel, bgcIn, thr) {
    const x0 = Math.round(card.x + rel.dx), x1 = Math.round(card.x + rel.dx + rel.w);
    const y0 = Math.round(card.y + rel.dy) + 3, y1 = Math.round(card.y + rel.dy + rel.h) - 3;
    // local background sampled inside the chip fill (below the glyphs)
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
    // merge runs separated by < 4 px (glyph spacing inside a word)
    const merged = [];
    for (const r of runs) {
        if (merged.length && r[0] - merged[merged.length - 1][1] <= 4.5) merged[merged.length - 1][1] = r[1];
        else merged.push(r.slice());
    }
    return merged.map((r) => ({ x0: +r[0].toFixed(1), x1: +r[1].toFixed(1) }));
}
// verbatim ink bands (rows) in the plate, with x extents per band.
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
    const chipRuns = inkRunsX(img, card, geom.chip0, PLATE, 40);
    const editor = inkBbox(img, card, geom.editor, 'faint');
    const bands = textBands(img, card, geom.plate);
    const steps = bands.slice(1).map((b, i) => +(b.yMid - bands[i].yMid).toFixed(2));
    return {
        apt, info, chipLabel: chipRuns[0] || null, chipValue: chipRuns[1] || null, chipRuns,
        editor: editor ? { ...editor, rightGap: +(445.3 - 17 - editor.x1).toFixed(1) } : null,
        line1: bands[0] || null, line2: bands[1] || null, lineCount: bands.length, lineSteps: steps,
    };
}
const wm = measure(W, webCard);
const cm = measure(C, cIB);
const rows = [];
function row(label, w, c, fields) {
    let maxAbs = 0;
    const diff = {};
    for (const f of fields) { const d = +(c[f] - w[f]).toFixed(1); diff[f] = d; if (Math.abs(d) > maxAbs) maxAbs = Math.abs(d); }
    rows.push({ label, web: Object.fromEntries(fields.map((f) => [f, w[f]])), cpp: Object.fromEntries(fields.map((f) => [f, c[f]])), diff, maxAbs: +maxAbs.toFixed(1), ok: maxAbs <= 2.0 });
}
row('airport code ink (IBTH)', wm.apt, cm.apt, ['x0', 'x1', 'y0', 'y1']);
row('INFO chip ink (INFO S)', wm.info, cm.info, ['x0', 'x1', 'y0', 'y1']);
row('chip label ink (DEP RWY)', wm.chipLabel, cm.chipLabel, ['x0', 'x1']);
row('chip value ink (9)', wm.chipValue, cm.chipValue, ['x0', 'x1']);
row('editor ink (by theonezocker1234)', wm.editor, cm.editor, ['x0', 'x1', 'y0', 'y1']);
row('verbatim line 1 ink', wm.line1, cm.line1, ['x0', 'x1', 'yMid']);
row('verbatim line 2 ink', wm.line2, cm.line2, ['x0', 'x1', 'yMid']);
const wStep = wm.lineSteps[0], cStep = cm.lineSteps[0];
const stepRow = { label: 'verbatim line step', web: wStep, cpp: cStep, diff: +(cStep - wStep).toFixed(2), maxAbs: +Math.abs(cStep - wStep).toFixed(2), webSteps: wm.lineSteps, cppSteps: cm.lineSteps, ok: Math.abs(cStep - wStep) <= 0.6 && cm.lineSteps.every((s) => Math.abs(s - cStep) <= 0.8) && wm.lineSteps.every((s) => Math.abs(s - wStep) <= 0.8) };
const allOk = rows.every((r) => r.ok) && stepRow.ok;
const out = { webPng: path.basename(webPng), cppPng: path.basename(cppPng), webCard, webCardDom: wIB.card, cppCard: cIB, rows, stepRow, allOk };
fs.writeFileSync(path.join(shots, 'turn26-atis-ink-compare.json'), JSON.stringify(out, null, 1));
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.label.padEnd(34)} web=${JSON.stringify(r.web)} cpp=${JSON.stringify(r.cpp)} max=${r.maxAbs}`);
console.log(`${stepRow.ok ? 'ok  ' : 'FAIL'} line step web=${wStep} cpp=${cStep} diff=${stepRow.diff}`);
console.log(allOk ? 'ALL_OK turn26-atis-ink-compare.json' : 'FAIL turn26-atis-ink-compare.json');
process.exit(allOk ? 0 : 1);
