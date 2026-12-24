// Turn 25: measure the C++ ATIS cards from the hidden-run frame pixels.
// Input: atis-board.png (1360x900) + turn25-cpp-atis-hits.json (card hit boxes).
// Output: turn25-cpp-atis-measured.json
import fs from 'node:fs';
import { decodePng } from './lib/png-mini.mjs';

const [pngPath, hitsPath, outPath] = process.argv.slice(2);
const img = decodePng(pngPath);
const hits = JSON.parse(fs.readFileSync(hitsPath, 'utf8'));
const px = (x, y) => { const i = (y * img.w + x) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };

function components(x0, x1, y0, y1, match, minArea) {
    const W = x1 - x0, H = y1 - y0;
    const mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (match(x0 + x, y0 + y)) mask[y * W + x] = 1;
    const seen = new Uint8Array(W * H);
    const comps = [];
    const stack = [];
    for (let s = 0; s < W * H; s++) {
        if (!mask[s] || seen[s]) continue;
        stack.length = 0; stack.push(s); seen[s] = 1;
        let minX = W, maxX = 0, minY = H, maxY = 0, n = 0;
        while (stack.length) {
            const p = stack.pop(); const x = p % W, y = (p - x) / W; n++;
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const q = ny * W + nx;
                if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
            }
        }
        if (n >= minArea) comps.push({ x: x0 + minX, y: y0 + minY, w: maxX - minX + 1, h: maxY - minY + 1, n });
    }
    return comps;
}

const round1 = (v) => +(+v).toFixed(1);
const out = { frame: 'atis-board.png', size: { w: img.w, h: img.h }, method: 'pixel scan of the hidden-run frame + card hit box from the app state', cards: [] };
for (const c of hits.cards) {
    const card = { x: c.x, y: c.y, w: c.w, h: c.h };
    const x0 = Math.round(card.x), x1 = Math.round(card.x + card.w), y0 = Math.round(card.y), y1 = Math.round(card.y + card.h);
    const rec = { id: c.id, card };
    // INFO letter chip: amber-ish text/border/fill cluster in the first head row.
    let ix0 = 1e9, ix1 = -1, iy0 = 1e9, iy1 = -1;
    for (let y = y0 + 8; y < y0 + 40; y++) for (let x = x0 + 30; x < Math.min(x1 - 4, x0 + 260); x++) {
        const [r, g, b] = px(x, y);
        if (r >= 100 && g >= 75 && r - b >= 40 && g - b >= 22 && b <= 110) {
            if (x < ix0) ix0 = x; if (x > ix1) ix1 = x; if (y < iy0) iy0 = y; if (y > iy1) iy1 = y;
        }
    }
    if (ix1 >= ix0) rec.infoChip = { dx: round1(ix0 - card.x), dy: round1(iy0 - card.y), w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 };
    // Value chips and the verbatim plate: their fill is #05080c (5,8,12), distinct
    // from the card background #0a1017 (10,16,23). Blob bbox + 1 px border.
    const blobs = components(x0 + 4, x1 - 4, y0 + 4, y1 - 4, (x, y) => { const [r, g, b] = px(x, y); return r <= 8 && g <= 11 && b <= 16 && b >= 8; }, 60)
        .map((b) => ({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2, n: b.n }));
    rec.chips = blobs.filter((b) => b.w >= 40 && b.w <= 170 && b.h >= 14 && b.h <= 24 && b.y < y0 + 70)
        .sort((a, b) => (a.y - b.y) || (a.x - b.x))
        .map((b) => ({ dx: round1(b.x - card.x), dy: round1(b.y - card.y), w: b.w, h: b.h }));
    const plate = blobs.filter((b) => b.w > 300 && b.h > 80).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (plate) rec.plate = { dx: round1(plate.x - card.x), dy: round1(plate.y - card.y), w: plate.w, h: plate.h };
    // Editor (faint gray text, right side of the second head row).
    let ex0 = 1e9, ex1 = -1, ey0 = 1e9, ey1 = -1;
    for (let y = y0 + 36; y < y0 + 66; y++) for (let x = Math.round(card.x + card.w * 0.5); x < x1 - 4; x++) {
        const [r, g, b] = px(x, y);
        if (b - r >= 10 && r >= 30 && r <= 130 && g >= 40 && g <= 140 && b >= 55 && b <= 160) {
            if (x < ex0) ex0 = x; if (x > ex1) ex1 = x; if (y < ey0) ey0 = y; if (y > ey1) ey1 = y;
        }
    }
    if (ex1 >= ex0) rec.editor = { dx: round1(ex0 - card.x), dy: round1(ey0 - card.y), w: ex1 - ex0 + 1, h: ey1 - ey0 + 1, rightGap: round1(card.x + card.w - 1 - ex1) };
    // Airport code glyphs (bright ink, left of the INFO chip).
    let ax0 = 1e9, ax1 = -1, ay0 = 1e9, ay1 = -1;
    for (let y = y0 + 8; y < y0 + 38; y++) for (let x = x0 + 10; x < x0 + 90; x++) {
        const [r, g, b] = px(x, y);
        if (r >= 190 && g >= 195 && b >= 200) { if (x < ax0) ax0 = x; if (x > ax1) ax1 = x; if (y < ay0) ay0 = y; if (y > ay1) ay1 = y; }
    }
    if (ax1 >= ax0) rec.airportText = { dx: round1(ax0 - card.x), dy: round1(ay0 - card.y), w: ax1 - ax0 + 1, h: ay1 - ay0 + 1 };
    // Verbatim line bands inside the plate (bright ink rows).
    if (plate) {
        const bands = [];
        let cur = null;
        for (let y = plate.y + 3; y < plate.y + plate.h - 3; y++) {
            let ink = 0;
            for (let x = plate.x + 6; x < plate.x + plate.w - 6; x++) { const [r, g, b] = px(x, y); if (r >= 150 && g >= 155 && b >= 160) ink++; }
            if (ink >= 3) { if (!cur) cur = { a: y, b: y }; else cur.b = y; } else if (cur) { bands.push(cur); cur = null; }
        }
        if (cur) bands.push(cur);
        rec.verbatimBands = bands.map((b) => ({ dy: round1(b.a - card.y), n: b.b - b.a + 1 }));
        const steps = [];
        for (let i = 1; i < bands.length; i++) steps.push(round1(bands[i].a - bands[i - 1].a));
        rec.lineStep = steps;
        rec.lines = bands.length;
    }
    out.cards.push(rec);
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
for (const c of out.cards) {
    console.log(c.id, 'card', JSON.stringify(c.card));
    console.log('  info', JSON.stringify(c.infoChip), '| apt', JSON.stringify(c.airportText));
    console.log('  chips', c.chips.map((x) => `(${x.dx},${x.dy},${x.w},${x.h})`).join(' '));
    console.log('  editor', JSON.stringify(c.editor));
    console.log('  plate', JSON.stringify(c.plate), 'lines', c.lines, 'step', JSON.stringify(c.lineStep));
}
