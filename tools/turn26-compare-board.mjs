// Turn 26: full-width ATIS board comparison, web 3-column (1440 Chromium) vs
// C++ full-width frame (1360 hidden selftest: 2 columns; 1440 hidden selftest:
// 3 columns). Compares column count, column width, gap, row height, grid
// centring and card heights; writes the table JSON and a side-by-side PNG.
// Output: docs/v10-shots/turn26-board-compare.json + turn26-compare-board-full.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, crop, hcat, save } from './lib/png-mini.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'v10-shots');
const [dir1360, dir1440] = process.argv.slice(2);
if (!dir1360 || !dir1440) { console.log('usage: turn26-compare-board.mjs <selftest1360dir> <selftest1440dir>'); process.exit(2); }
const web = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-web-atis.json'), 'utf8'));
const cardsOf = (dir) => {
    const st = JSON.parse(fs.readFileSync(path.join(dir, '36b-atis-board-full.json'), 'utf8'));
    const cards = st.hits.filter((h) => /^airport:[A-Z]{4}$/.test(h.id)).map((h) => ({ id: h.id.replace('airport:', ''), x: h.x, y: h.y, w: h.w, h: h.h }));
    cards.sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
    return { st, cards };
};
const a = cardsOf(dir1360);
const b = cardsOf(dir1440);
const wCols = web.list.columns.split(/\s+/).map(parseFloat);
const webCols = wCols.length;
const webColW = +(wCols.reduce((s, v) => s + v, 0) / wCols.length).toFixed(2);
const webGap = parseFloat(web.list.gap);
const webCards = web.cards.map((c) => ({ id: c.airport, x: c.card.x, y: c.card.y, w: c.card.w, h: c.card.h }));
function gridOf(cards) {
    const rows = [];
    for (const c of cards) {
        let r = rows.find((row) => Math.abs(row.y - c.y) < 4);
        if (!r) { r = { y: c.y, h: c.h, cards: [] }; rows.push(r); }
        r.cards.push(c);
        r.h = Math.max(r.h, c.h);
    }
    rows.sort((p, q) => p.y - q.y);
    for (const r of rows) r.cards.sort((p, q) => p.x - q.x);
    const cols = Math.max(...rows.map((r) => r.cards.length));
    const g = rows[0].cards;
    const colW = g.reduce((s, c) => s + c.w, 0) / g.length;
    const gap = g.length > 1 ? g[1].x - (g[0].x + g[0].w) : (rows[1] && rows[1].cards[0] ? 0 : 0);
    const gridX = Math.min(...cards.map((c) => c.x));
    const gridW = Math.max(...cards.map((c) => c.x + c.w)) - gridX;
    return { rows, cols, colW: +colW.toFixed(2), gap: +gap.toFixed(2), gridX: +gridX.toFixed(2), gridW: +gridW.toFixed(2), cards };
}
const wg = gridOf(webCards);
const g1 = gridOf(a.cards);
const g2 = gridOf(b.cards);
// Decoded frames (web 1440 PNG, C++ 1440 + 1360 hidden frames) for the pixel
// grid-left check and the two side-by-side comparison images.
const webImg = decodePng(path.join(shots, 'turn25-web-atis-1440.png'));
const cppImg = decodePng(path.join(dir1440, 'atis-board-full.png'));
const cppImg1360 = decodePng(path.join(dir1360, 'atis-board-full.png'));
// The Chromium screenshot renders the 1440 window without the classic
// scrollbar, so its first card sits ~8 px right of the DOM rect (grid.x=32);
// find the rendered amber left border of the first card in the PNG itself.
function amberLeftX(img, rowY, fromX, toX) {
    for (let x = fromX; x < toX; x++) {
        const i = (Math.round(rowY) * img.w + x) * img.bpp;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        if (r >= 180 && g >= 130 && b <= 110 && r - b >= 90) return x;
    }
    return null;
}
const webRenderX = amberLeftX(webImg, web.cards[0].card.y + 80, 0, 300);
const rows = [];
function row(label, webV, cppV, ok) { rows.push({ label, web: webV, cpp: cppV, diff: typeof webV === 'number' && typeof cppV === 'number' ? +(cppV - webV).toFixed(2) : null, ok }); }
// The track is fixed at 445.3 px: 3 fit at 1440, 2 at 1360; derive the expected count from the window width.
const want1360 = a.st.window.clientW < 1400 ? 2 : 3;
row('column count (C++ 1360 full board)', wg.cols, g1.cols, g1.cols === want1360 && Math.abs(g1.colW - webColW) <= 2);
row('column count (C++ 1440 full board)', wg.cols, g2.cols, g2.cols === wg.cols);
row('column width px (web vs C++ 1360)', webColW, g1.colW, Math.abs(g1.colW - webColW) <= 2);
row('column width px (web vs C++ 1440)', webColW, g2.colW, Math.abs(g2.colW - webColW) <= 2);
row('column gap px (web vs C++ 1360)', webGap, g1.gap, Math.abs(g1.gap - webGap) <= 2);
row('column gap px (web vs C++ 1440)', webGap, g2.gap, Math.abs(g2.gap - webGap) <= 2);
row('grid width px (web vs C++ 1440)', +web.list.rect.w.toFixed(1), g2.gridW, Math.abs(g2.gridW - web.list.rect.w) <= 2);
row('grid left x px (web PNG vs C++ 1440)', webRenderX, g2.gridX, webRenderX !== null && Math.abs(g2.gridX - webRenderX) <= 2);
const webRow = +(web.list.rect.h).toFixed(1);
row('first row height px (web vs C++ 1360)', webRow, +g1.rows[0].h.toFixed(1), Math.abs(g1.rows[0].h - webRow) <= 2);
row('first row height px (web vs C++ 1440)', webRow, +g2.rows[0].h.toFixed(1), Math.abs(g2.rows[0].h - webRow) <= 2);
// Row step = tallest card in the first row (the row height) + the 12 px gap.
const webStep = +(webRow + 12).toFixed(1);
const cppStep = g1.rows.length > 1 ? +(g1.rows[1].y - g1.rows[0].y).toFixed(1) : null;
row('row step (row 2 y - row 1 y) px, C++ 1360', webStep, cppStep, cppStep !== null && Math.abs(cppStep - webStep) <= 2 && Math.abs(cppStep - (g1.rows[0].h + 12)) <= 2);
row('card height IBTH px (web vs C++ 1440)', +web.cards[0].card.h.toFixed(1), +b.cards.find((c) => c.id === 'IBTH').h.toFixed(1), Math.abs(b.cards.find((c) => c.id === 'IBTH').h - web.cards[0].card.h) <= 2);
const allOk = rows.every((r) => r.ok);
const out = {
    web: { viewport: web.viewport, cols: wg.cols, colW: webColW, gap: webGap, grid: web.list.rect, cards: webCards },
    cpp1360: { window: a.st.window, pageOnly: a.st.pageOnly, cols: g1.cols, colW: g1.colW, gap: g1.gap, gridX: g1.gridX, gridW: g1.gridW, rows: g1.rows.map((r) => ({ y: r.y, h: +r.h.toFixed(1), cards: r.cards })) },
    cpp1440: { window: b.st.window, pageOnly: b.st.pageOnly, cols: g2.cols, colW: g2.colW, gap: g2.gap, gridX: g2.gridX, gridW: g2.gridW, rows: g2.rows.map((r) => ({ y: r.y, h: +r.h.toFixed(1), cards: r.cards })) },
    rows, allOk,
};
fs.writeFileSync(path.join(shots, 'turn26-board-compare.json'), JSON.stringify(out, null, 1));
for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.label}: web=${r.web} cpp=${r.cpp}${r.diff !== null ? ' diff=' + r.diff : ''}`);
// Side-by-side PNGs: web board (left) vs C++ full-width board (right).
// - turn26-compare-board-full.png:  web 1440 (3 col) vs C++ 1440 (3 col)
// - turn26-compare-board-2col.png:  web 1440 (3 col) vs C++ 1360 (2 col, row 2 visible)
const wCrop = crop(webImg, 0, 0, webImg.w, 560, 1);
const cCrop = crop(cppImg, 0, 0, Math.min(1440, cppImg.w), 560, 1);
save(path.join(shots, 'turn26-compare-board-full.png'), hcat([wCrop, cCrop], 12, [255, 0, 255]));
const H2 = 780;
const wCrop2 = crop(webImg, 0, 0, webImg.w, H2, 1);
const cCrop2 = crop(cppImg1360, 0, 0, cppImg1360.w, H2, 1);
save(path.join(shots, 'turn26-compare-board-2col.png'), hcat([wCrop2, cCrop2], 12, [255, 0, 255]));
console.log(allOk ? 'ALL_OK turn26-board-compare.json + turn26-compare-board-full.png + turn26-compare-board-2col.png' : 'FAIL turn26-board-compare.json');
process.exit(allOk ? 0 : 1);
