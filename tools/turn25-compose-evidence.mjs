// Turn 25 evidence composer: cropped side-by-side PNGs from the measured web
// and C++ frames. Usage: node compose_t25.mjs <selftestDir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, crop, hcat, save, px } from './lib/png-mini.mjs';

const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(R, 'docs', 'v10-shots');
const sel = process.argv[2];
const out = {};

// Vertical stack helper for same-width rows.
function vcat(imgs, gap, bg) {
    const W = Math.max(...imgs.map((i) => i.w));
    const H = imgs.reduce((s, i) => s + i.h, 0) + gap * (imgs.length - 1);
    const buf = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) { buf[i * 4] = bg[0]; buf[i * 4 + 1] = bg[1]; buf[i * 4 + 2] = bg[2]; buf[i * 4 + 3] = 255; }
    let oy = 0;
    for (const im of imgs) {
        for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
            const si = (y * im.w + x) * 4, di = ((oy + y) * W + x) * 4;
            buf[di] = im.data[si]; buf[di + 1] = im.data[si + 1]; buf[di + 2] = im.data[si + 2]; buf[di + 3] = 255;
        }
        oy += im.h + gap;
    }
    return { w: W, h: H, data: buf };
}
function measureBarH(img, x) {
    // Bar pixels run from row 0; the bar ends at the first row whose colour
    // equals the page canvas sampled at y=100 (sum of RGB deltas < 3).
    const bg = px(img, x, 100);
    for (let y = 0; y < 100; y++) {
        const [r, g, b] = px(img, x, y);
        if (Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) < 3) return y;
    }
    return -1;
}
const webTop = decodePng(path.join(shots, 'turn25-web-topbar-1440.png'));
const cppFull = decodePng(path.join(sel, 'fullscreen.png'));
const webBarH = measureBarH(webTop, 1420);
const cppBarH = measureBarH(cppFull, 1420);
console.log('measured bar heights: web', webBarH, 'cpp', cppBarH);
out.barHeights = { web: webBarH, cpp: cppBarH, diff: Math.abs(webBarH - cppBarH), method: 'pixel scan, column x=1420, first row that equals the page canvas' };

const webCrop = crop(webTop, 0, 0, 1440, 46, 1);
const cppCrop = crop(cppFull, 0, 0, 1440, 46, 1);
save(path.join(shots, 'turn25-topbar-web-vs-cpp.png'), hcat([webCrop, cppCrop], 8, [96, 96, 96]));
save(path.join(shots, 'turn25-topbar-web-over-cpp.png'), vcat([webCrop, cppCrop], 8, [96, 96, 96]));
console.log('topbar side-by-side written');

// Web 1280 / 1920 bars (cropped to the settled bar region, 60 px).
for (const w of [1280, 1920]) {
    const im = decodePng(path.join(shots, `turn25-web-topbar-${w}.png`));
    save(path.join(shots, `turn25-web-topbar-${w}-crop.png`), crop(im, 0, 0, w, 60, 1));
}

// Ground single panel: web panel vs C++ panel under the 46 px bar.
const webG = decodePng(path.join(shots, 'turn25-web-ground-IRFD.png'));
const cppG = decodePng(path.join(sel, 'ground-IRFD.png'));
const gWeb = crop(webG, 0, 0, webG.w, 854, 1);
const gCpp = crop(cppG, 0, 46, cppG.w, cppG.h - 46, 1);
save(path.join(shots, 'turn25-compare-ground-IRFD.png'), hcat([gWeb, gCpp], 8, [96, 96, 96]));
out.ground = { web: { w: gWeb.w, h: gWeb.h }, cpp: { w: gCpp.w, h: gCpp.h } };
console.log('ground compare written', JSON.stringify(out.ground));

// ATIS card: web IBTH card vs C++ IBTH card (both measured boxes, 6 px pad).
const webAtis = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-web-atis.json'), 'utf8'));
const cppHits = JSON.parse(fs.readFileSync(path.join(shots, 'turn25-cpp-atis-hits.json'), 'utf8'));
const wc = webAtis.cards.find((c) => c.airport === 'IBTH').card;
const cc = cppHits.cards.find((c) => c.id === 'airport:IBTH');
const webAtisPng = decodePng(path.join(shots, 'turn25-web-atis-1440.png'));
const cppAtisPng = decodePng(path.join(sel, 'atis-board.png'));
const pad = 6;
const wCard = crop(webAtisPng, Math.round(wc.x - pad), Math.round(wc.y - pad), Math.round(wc.w + 2 * pad), Math.round(wc.h + 2 * pad), 1);
const cCard = crop(cppAtisPng, Math.round(cc.x - pad), Math.round(cc.y - pad), Math.round(cc.w + 2 * pad), Math.round(cc.h + 2 * pad), 1);
save(path.join(shots, 'turn25-compare-atis-card.png'), hcat([wCard, cCard], 8, [96, 96, 96]));
console.log('atis card compare written: web crop', JSON.stringify(wc), 'cpp', JSON.stringify(cc));
fs.writeFileSync(path.join(shots, 'turn25-compare-meta.json'), JSON.stringify(out, null, 1));
