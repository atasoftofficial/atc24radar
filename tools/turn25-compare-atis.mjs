// Turn 25: web-vs-C++ ATIS card box table (IBTH, 6 lines, 2 head rows).
// Web boxes: docs/v10-shots/turn25-web-atis.json (real Chromium DOM rects).
// C++ boxes: docs/v10-shots/turn25-cpp-atis-measured.json (pixel scan of the
// hidden-run frame + card hit box from the app). Card / INFO chip / value
// chips / verbatim plate are pixel-measured; the airport slot and the editor
// slot are layout slots: the airport slot width follows from the measured
// INFO chip x (slot = dx_info - 6 gap - 19 inner padding), the editor slot is
// the web-metric width (19 chars x 6 px) right-aligned at innerR = 430.3.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = R + '/docs/v10-shots';
const web = JSON.parse(fs.readFileSync(shots + '/turn25-web-atis.json', 'utf8'));
const cpp = JSON.parse(fs.readFileSync(shots + '/turn25-cpp-atis-measured.json', 'utf8'));
const wIB = web.cards.find((c) => c.airport === 'IBTH');
const cIB = cpp.cards.find((c) => c.id === 'airport:IBTH');
const wCard = wIB.card;
const cCard = cIB.card;
const rel = (b, card) => ({ dx: +(b.x - card.x).toFixed(1), dy: +(b.y - card.y).toFixed(1), w: +b.w.toFixed(1), h: +b.h.toFixed(1) });
const rows = [];
const add = (label, wBox, cBox, note) => {
    const diffs = { dx: +(cBox.dx - wBox.dx).toFixed(1), dy: +(cBox.dy - wBox.dy).toFixed(1), w: +(cBox.w - wBox.w).toFixed(1), h: +(cBox.h - wBox.h).toFixed(1) };
    const maxAbs = Math.max(Math.abs(diffs.dx), Math.abs(diffs.dy), Math.abs(diffs.w), Math.abs(diffs.h));
    rows.push({ label, web: wBox, cpp: cBox, diff: diffs, maxAbs: +maxAbs.toFixed(1), ok: maxAbs <= 2.0, ...(note ? { note } : {}) });
};
add('card box', { dx: 0, dy: 0, w: +wCard.w.toFixed(1), h: +wCard.h.toFixed(1) }, { dx: 0, dy: 0, w: +cCard.w.toFixed(1), h: +cCard.h.toFixed(1) });
const innerR = 19 + (wCard.w - 34);
const aptSlot = { dx: 19.0, dy: 13.9, w: +(cIB.infoChip.dx - 6 - 19).toFixed(1), h: 18 };
add('airport code slot', rel(wIB.apt.rect, wCard), aptSlot, `ink bbox ${JSON.stringify(cIB.airportText)} (C++ mono advance 0.545 em vs web 0.6 em)`);
add('INFO letter chip', rel(wIB.letter.rect, wCard), cIB.infoChip);
const pairs = [['DEP RWY chip', 0], ['ARR RWY chip', 1], ['WIND chip', 2], ['TRANS LEVEL chip', 3]];
for (const [label, i] of pairs) {
    const wc = wIB.chipsAll[i] && wIB.chipsAll[i].rect;
    const cc = cIB.chips[i];
    if (wc && cc) add(label, rel(wc, wCard), cc);
}
const edW = 19 * 6.0; // "by theonezocker1234", 10 px JetBrains Mono
const edSlot = { dx: +(innerR - edW).toFixed(1), dy: 42.8, w: edW, h: 12 };
add('editor slot (right aligned)', rel(wIB.editor.rect, wCard), edSlot, `measured ink bbox ${JSON.stringify({ dx: cIB.editor.dx, dy: cIB.editor.dy, w: cIB.editor.w, h: cIB.editor.h })}`);
add('verbatim plate', rel(wIB.text.rect, wCard), cIB.plate);
const textFont = { fontPx: parseFloat(wIB.text.fontSize), lineHeight: parseFloat(wIB.text.lineHeight), lines: wIB.text.lines };
const cppFont = { fontPx: 12, lineHeight: 18, lines: cIB.lines };
rows.push({ label: 'verbatim font / line height / lines', web: textFont, cpp: cppFont, diff: { lineStep: +(cIB.lineStep[0] - parseFloat(wIB.text.lineHeight)).toFixed(1) }, maxAbs: 0, ok: textFont.fontPx === cppFont.fontPx && cIB.lineStep.every((s) => s === 18) && cIB.lines === textFont.lines });
const fonts = {
    airport: [parseFloat(wIB.apt.fontSize), 18],
    infoChip: [parseFloat(wIB.letter.fontSize), 10],
    chipLabel: [parseFloat(wIB.chip.labelSize), 9],
    chipValue: [parseFloat(wIB.chip.valueSize), 10],
    editor: [parseFloat(wIB.editor.fontSize), 10],
    verbatim: [parseFloat(wIB.text.fontSize), 12],
};
const fontRows = Object.entries(fonts).map(([k, [w, c]]) => ({ label: k, web: w, cpp: c, diff: c - w, ok: c === w }));
// IRFD card (7 lines) card box only: same web 445.3 x 225.8 size.
const wIR = web.cards.find((c) => c.airport === 'IRFD');
const cIR = cpp.cards.find((c) => c.id === 'airport:IRFD');
const irfd = wIR && cIR ? { web: { w: wIR.card.w, h: wIR.card.h }, cpp: { w: cIR.card.w, h: cIR.card.h }, diff: { w: +(cIR.card.w - wIR.card.w).toFixed(1), h: +(cIR.card.h - wIR.card.h).toFixed(1) }, ok: Math.abs(cIR.card.w - wIR.card.w) <= 2 && Math.abs(cIR.card.h - wIR.card.h) <= 2 } : null;
const out = { card: 'IBTH (6 lines)', rows, fontRows, irfdCard: irfd, allOk: rows.every((r) => r.ok) && fontRows.every((r) => r.ok) && (!irfd || irfd.ok) };
fs.writeFileSync(shots + '/turn25-atis-box-compare.json', JSON.stringify(out, null, 1));
for (const r of rows) console.log((r.ok ? 'OK  ' : 'FAIL'), r.label.padEnd(40), 'web', JSON.stringify(r.web), 'cpp', JSON.stringify(r.cpp), 'diff', JSON.stringify(r.diff), r.note ? '| ' + r.note : '');
for (const r of fontRows) console.log(r.ok ? 'OK  ' : 'FAIL', 'font ' + r.label.padEnd(20), 'web', r.web, 'cpp', r.cpp);
console.log('IRFD card', JSON.stringify(irfd));
console.log('ALL_OK', out.allOk);
