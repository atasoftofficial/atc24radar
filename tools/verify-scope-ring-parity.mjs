#!/usr/bin/env node
// v10.0.0 scope ring scale parity: web vs C++ at 20 NM.
//
// The web scope fits a 40 NM square viewBox into the whole window
// (preserveAspectRatio "xMidYMid meet"), so the 20 NM ring radius is
// min(window width, window height) / 2 = 450 px on a 1440x900 window.
// The desktop scope used 0.44 x min(scope rect) = 326 px (0.725x). Both use
// the window rule now. This gate measures the ring in both screenshots by
// pixel colour on the horizontal centre row and writes a side-by-side proof.
// Turn 22: the bottom arc crossings at ten fixed columns also solve the
// centre row (cy = y - sqrt(R^2 - dx^2)) and prove the C++ ring is not
// clipped: web and C++ must both be at y = 450 +- 2 px (|dy| <= 2 px).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const webFile = path.join(root, 'docs', 'v10-shots', 'turn20-web-radar-20nm.png');
const cppFile = path.join(root, 'docs', 'v10-shots', 'turn23-cpp-radar-20nm.png');
const outFile = path.join(root, 'docs', 'v10-shots', 'turn21-scope-ring-parity.png');

let checks = 0;
const failures = [];
const ok = (cond, msg) => { checks++; if (!cond) failures.push(msg); };

function decodePng(file) {
    const b = fs.readFileSync(file);
    let off = 8, w = 0, h = 0, depth = 0, type = 0;
    const idat = [];
    while (off + 8 <= b.length) {
        const len = b.readUInt32BE(off);
        const tag = b.toString('ascii', off + 4, off + 8);
        const data = b.subarray(off + 8, off + 8 + len);
        if (tag === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; }
        else if (tag === 'IDAT') idat.push(data);
        else if (tag === 'IEND') break;
        off += 12 + len;
    }
    if (depth !== 8 || (type !== 6 && type !== 2)) throw new Error(`unsupported PNG ${file} (depth=${depth} type=${type})`);
    const bpp = type === 6 ? 4 : 3;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = w * bpp;
    const out = Buffer.alloc(h * stride);
    let pos = 0;
    for (let y = 0; y < h; y++) {
        const f = raw[pos++];
        const row = raw.subarray(pos, pos + stride); pos += stride;
        const cur = out.subarray(y * stride, (y + 1) * stride);
        const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0, up = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
            let v = row[x];
            if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? up : c); }
            cur[x] = v & 255;
        }
    }
    return { w, h, bpp, data: out };
}
function crc32(buf) {
    let crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
        let c = (crc ^ buf[n]) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(tag, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(tag, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba, file) {
    const stride = w * 4;
    const raw = Buffer.alloc((stride + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// Ring stroke colours on the 20 NM circle (the major ring):
//   web turn20 shot: dim green stroke (around 9,18,12 on the map background)
//   C++ software D2D frame: RING_MAJOR (124,255,178, a=0.20) over MAP (6,11,20) -> (27,54,47)
const ringRule = {
    web: (r, g, b) => g >= 10 && g <= 45 && g > r + 3 && g >= b + 1 && r <= 25,
    cpp: (r, g, b) => g >= 40 && g <= 95 && g > r + 15 && g > b + 2 && r <= 60,
};
function measureRing(img, cx, cy, expected, mode) {
    const rule = ringRule[mode];
    const px = (x, y) => { const i = (y * img.w + x) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
    const hit = (x, y) => { if (x < 0 || y < 0 || x >= img.w || y >= img.h) return false; const [r, g, b] = px(x, y); return rule(r, g, b); };
    const row = Math.round(cy);
    const measureSide = (sign) => {
        // Expected x on the centre row; search a +-16 px window and 9 rows.
        const expX = Math.round(cx + sign * expected);
        const cols = [];
        for (let x = expX - 16; x <= expX + 16; x++) {
            let n = 0;
            for (let y = row - 4; y <= row + 4; y++) if (hit(x, y)) n++;
            if (n >= 5) cols.push(x);
        }
        if (!cols.length) return null;
        return cols.reduce((a, b) => a + b, 0) / cols.length;
    };
    const left = measureSide(-1), right = measureSide(1);
    return { left, right, radius: (left != null && right != null) ? (right - left) / 2 : null };
}

const web = decodePng(webFile);
const cpp = decodePng(cppFile);
ok(web.w === 1440 && web.h === 900, `web shot is ${web.w}x${web.h}, expected 1440x900`);
ok(cpp.w === 1440 && cpp.h === 900, `C++ shot is ${cpp.w}x${cpp.h}, expected 1440x900`);
const webExpected = 0.5 * Math.min(web.w, web.h);
const cppExpected = 0.5 * Math.min(cpp.w, cpp.h);
// Web scope centre is the window centre; C++ scope centre is the radar pane
// centre (0,130 + 1440x742 -> 720,501).
// Turn 22: centre parity. Both scopes must be centred on the window centre
// (720,450 at 1440x900). The bottom arc crosses five fixed columns at
// y = cy + sqrt(R^2 - dx^2); those crossings are visible above the status
// bar, so the measured lowest ring pixel per column solves for cy:
//   cy = y - sqrt(R^2 - dx^2)
// The median of the ten estimates is the centre row; the same columns also
// prove the bottom arc is really drawn (not clipped at the old content rect).
function measureCentreY(img, cx, expected, mode) {
    const rule = ringRule[mode];
    const px = (x, y) => { const i = (y * img.w + x) * img.bpp; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
    const hit = (x, y) => { if (x < 0 || y < 0 || x >= img.w || y >= img.h) return false; const [r, g, b] = px(x, y); return rule(r, g, b); };
    const estimates = [];
    let columnsHit = 0;
    for (const dx of [-260, -240, -220, -200, -180, 180, 200, 220, 240, 260]) {
        const x = Math.round(cx + dx);
        const span = Math.sqrt(Math.max(0, expected * expected - dx * dx));
        let lowest = null;
        for (let y = Math.min(img.h - 1, Math.round(expected + span + 12)); y >= Math.max(0, Math.round(expected + span - 12)); y--) {
            if (hit(x, y)) { lowest = y; break; }
        }
        if (lowest == null) continue;
        columnsHit++;
        estimates.push(lowest - span);
    }
    estimates.sort((a, b) => a - b);
    const cy = estimates.length ? estimates[Math.floor(estimates.length / 2)] : null;
    return { cy, columnsHit };
}
const webC = measureCentreY(web, 720, webExpected, 'web');
const cppC = measureCentreY(cpp, 720, cppExpected, 'cpp');
ok(webC.cy != null && Math.abs(webC.cy - 450) <= 2.0, `web scope centre y ${webC.cy == null ? 'not found' : webC.cy.toFixed(1)} != 450 (bottom arc columns hit=${webC.columnsHit})`);
ok(cppC.cy != null && Math.abs(cppC.cy - 450) <= 2.0, `C++ scope centre y ${cppC.cy == null ? 'not found' : cppC.cy.toFixed(1)} != 450 (bottom arc columns hit=${cppC.columnsHit})`);
if (webC.cy != null && cppC.cy != null) {
    ok(Math.abs(webC.cy - cppC.cy) <= 2.0, `scope centre y differs: web ${webC.cy.toFixed(1)} vs C++ ${cppC.cy.toFixed(1)} (|dy| > 2 px)`);
}
ok(cppC.columnsHit === 10, `C++ 20 NM ring bottom arc is clipped: only ${cppC.columnsHit} of 10 columns show the arc above the status bar`);
const webM = measureRing(web, 720, webC.cy != null ? webC.cy : 450, webExpected, 'web');
const cppM = measureRing(cpp, 720, cppC.cy != null ? cppC.cy : 450, cppExpected, 'cpp');
const fmt = (m) => m.radius == null ? 'not found' : `L=${m.left.toFixed(1)} R=${m.right.toFixed(1)} radius=${m.radius.toFixed(1)} px`;
console.log(`  web ring: ${fmt(webM)} centre=720,${webC.cy == null ? '?' : webC.cy.toFixed(1)} (window rule 450.0 px, centre 720,450)`);
console.log(`  C++ ring: ${fmt(cppM)} centre=720,${cppC.cy == null ? '?' : cppC.cy.toFixed(1)} (window rule 450.0 px, centre 720,450)`);
ok(webM.radius != null && Math.abs(webM.radius - webExpected) <= 2.0, `web 20 NM ring radius ${fmt(webM)} != ${webExpected} px`);
ok(cppM.radius != null && Math.abs(cppM.radius - cppExpected) <= 2.0, `C++ 20 NM ring radius ${fmt(cppM)} != ${cppExpected} px`);
if (webM.radius != null && cppM.radius != null) {
    ok(Math.abs(webM.radius - cppM.radius) <= 2.0, `web ${webM.radius.toFixed(1)} px vs C++ ${cppM.radius.toFixed(1)} px differ by more than 2 px`);
}

// Side-by-side proof: both frames at 50% (720x450 each, 1452x450 with a 12 px
// divider). Vertical magenta markers sit on the measured ring left/right
// columns; a horizontal marker sits on each scope centre row.
{
    const halfW = 720, halfH = 450, gap = 12, outW = halfW * 2 + gap, outH = halfH;
    const out = Buffer.alloc(outW * outH * 4, 0);
    for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
        const di = (y * outW + x) * 4;
        if (x >= halfW && x < halfW + gap) { out[di] = 40; out[di + 1] = 52; out[di + 2] = 68; out[di + 3] = 255; continue; }
        const src = x < halfW ? web : cpp;
        const lx = x < halfW ? x : x - halfW - gap;
        let r = 0, g = 0, b = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const si = ((y * 2 + dy) * src.w + (lx * 2 + dx)) * src.bpp;
            r += src.data[si]; g += src.data[si + 1]; b += src.data[si + 2];
        }
        out[di] = r >> 2; out[di + 1] = g >> 2; out[di + 2] = b >> 2; out[di + 3] = 255;
    }
    const mark = (x, color) => { if (x < 0 || x >= outW) return; for (let y = 0; y < outH; y++) if (y % 6 < 4) { const i = (y * outW + x) * 4; out[i] = color[0]; out[i + 1] = color[1]; out[i + 2] = color[2]; } };
    const hmark = (y, color) => { if (y < 0 || y >= outH) return; for (let x = 0; x < outW; x++) if (x % 6 < 4) { const i = (y * outW + x) * 4; out[i] = color[0]; out[i + 1] = color[1]; out[i + 2] = color[2]; } };
    const magenta = [255, 45, 149], amber = [255, 196, 64];
    if (webM.radius != null) {
        mark(Math.round(webM.left / 2), magenta); mark(Math.round(webM.right / 2), magenta);
        hmark(Math.round((webC.cy != null ? webC.cy : 450) / 2), amber);
    }
    if (cppM.radius != null) {
        mark(halfW + gap + Math.round(cppM.left / 2), magenta); mark(halfW + gap + Math.round(cppM.right / 2), magenta);
        hmark(Math.round((cppC.cy != null ? cppC.cy : 450) / 2), amber);
    }
    encodePng(outW, outH, out, outFile);
}

if (failures.length === 0) {
    console.log(`PASS (${checks} scope ring parity checks) - proof image ${path.relative(root, outFile)}`);
    process.exit(0);
}
console.log(`FAIL (${failures.length} of ${checks})`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(1);
