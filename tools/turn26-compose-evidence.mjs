// Turn 26 evidence composer: stacks web (top) and C++ (bottom) crops at 1:1
// so every comparison image in docs/V10_TURN21_EVIDENCE.md is the raw pixels
// of the captured frames, with a 6 px magenta divider between the panels.
import { decodePng, crop, hcat, save } from './lib/png-mini.mjs';

const S = 'docs/v10-shots/';
const OUT = process.argv[2] || S;
function vcat(imgs, gap = 6, bg = [255, 0, 255]) {
    const w = Math.max(...imgs.map((i) => i.w));
    const h = imgs.reduce((s, i) => s + i.h, 0) + gap * (imgs.length - 1);
    const data = Buffer.alloc(w * h * 4, 255);
    for (let i = 0; i < w * h; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
    let y = 0;
    for (const im of imgs) {
        for (let r = 0; r < im.h; r++) data.set(im.data.subarray(r * im.w * 4, (r + 1) * im.w * 4), ((y + r) * w) * 4);
        y += im.h + gap;
    }
    return { w, h, data };
}

const webTop = decodePng(S + 'turn25-web-topbar-1440.png');
const cppBar = decodePng(S + 'turn26-cpp-bar-1440.png');
save(OUT + 'turn26-compare-topbar.png', vcat([crop(webTop, 0, 0, 1440, 50, 1), crop(cppBar, 0, 0, 1440, 50, 1)]));

const webGround = decodePng(S + 'turn25-web-ground-IRFD.png');
const cppGround = decodePng(S + 'turn26-cpp-ground-IRFD.png');
save(OUT + 'turn26-compare-ground.png', vcat([crop(webGround, 0, 0, 1440, 112, 1), crop(cppGround, 0, 46, 1440, 112, 1)]));

const webAtis = decodePng(S + 'turn25-web-atis-1440.png');
const cppSplit = decodePng(S + 'turn26-cpp-atis-board-split.png');
save(OUT + 'turn26-compare-atis-card.png', hcat([crop(webAtis, 40, 120, 446, 228, 1), crop(cppSplit, 858, 434, 446, 228, 1)], 6, [255, 0, 255]));

// Four C++ top bar widths, each cropped to the first 60 px (bar 46 + card edge).
const widths = [1200, 1280, 1440, 1920];
const bars = widths.map((w) => crop(decodePng(S + `turn26-cpp-bar-${w}.png`), 0, 0, w, 60, 1));
save(OUT + 'turn26-cpp-bars-all.png', vcat(bars));
console.log('WROTE turn26-compare-topbar.png, turn26-compare-ground.png, turn26-compare-atis-card.png, turn26-cpp-bars-all.png');
