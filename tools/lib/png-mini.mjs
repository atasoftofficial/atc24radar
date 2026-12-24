import fs from 'node:fs'; import zlib from 'node:zlib';
export function decodePng(file) {
    const b = fs.readFileSync(file);
    let off = 8, w = 0, h = 0, type = 0;
    const idat = [];
    while (off + 8 <= b.length) {
        const len = b.readUInt32BE(off), tag = b.toString('ascii', off + 4, off + 8);
        const d = b.subarray(off + 8, off + 8 + len);
        if (tag === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; }
        else if (tag === 'IDAT') idat.push(d);
        else if (tag === 'IEND') break;
        off += 12 + len;
    }
    const bpp = type === 6 ? 4 : 3;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = w * bpp, data = Buffer.alloc(h * stride);
    let p = 0;
    for (let y = 0; y < h; y++) {
        const f = raw[p++], row = raw.subarray(p, p + stride); p += stride;
        const cur = data.subarray(y * stride, (y + 1) * stride);
        const prev = y ? data.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0, up = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
            let v = row[x];
            if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) { const q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? up : c); }
            cur[x] = v & 255;
        }
    }
    return { w, h, bpp, data };
}
export function crc32(buf) { let c = 0xffffffff; for (let n = 0; n < buf.length; n++) { let x = (c ^ buf[n]) & 255; for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1; c = (c >>> 8) ^ x; } return (c ^ 0xffffffff) >>> 0; }
export function chunk(t, d) { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
export function encodePng(w, h, rgba, file) {
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
    const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
export const px = (im, x, y) => { const i = (y * im.w + x) * im.bpp; return [im.data[i], im.data[i + 1], im.data[i + 2]]; };
export function crop(img, x0, y0, cw, ch, scale) {
    const W = cw * scale, H = ch * scale, buf = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const sx = Math.min(img.w - 1, x0 + Math.floor(x / scale)), sy = Math.min(img.h - 1, y0 + Math.floor(y / scale));
        const si = (sy * img.w + sx) * img.bpp, di = (y * W + x) * 4;
        buf[di] = img.data[si]; buf[di + 1] = img.data[si + 1]; buf[di + 2] = img.data[si + 2]; buf[di + 3] = 255;
    }
    return { w: W, h: H, data: buf };
}
export function half(img) {
    const W = Math.floor(img.w / 2), H = Math.floor(img.h / 2), buf = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const si = ((y * 2) * img.w + x * 2) * img.bpp, di = (y * W + x) * 4;
        buf[di] = img.data[si]; buf[di + 1] = img.data[si + 1]; buf[di + 2] = img.data[si + 2]; buf[di + 3] = 255;
    }
    return { w: W, h: H, data: buf };
}
export function hcat(imgs, gap = 8, bg = [255, 0, 255]) {
    const H = Math.max(...imgs.map((i) => i.h));
    const W = imgs.reduce((s, i) => s + i.w, 0) + gap * (imgs.length - 1);
    const buf = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) { buf[i * 4] = bg[0]; buf[i * 4 + 1] = bg[1]; buf[i * 4 + 2] = bg[2]; buf[i * 4 + 3] = 255; }
    let ox = 0;
    for (const im of imgs) {
        for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
            const si = (y * im.w + x) * 4, di = (y * W + ox + x) * 4;
            buf[di] = im.data[si]; buf[di + 1] = im.data[si + 1]; buf[di + 2] = im.data[si + 2]; buf[di + 3] = 255;
        }
        ox += im.w + gap;
    }
    return { w: W, h: H, data: buf };
}
export const save = (file, im) => encodePng(im.w, im.h, im.data, file);
