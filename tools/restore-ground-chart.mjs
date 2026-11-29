// ATASOFT: undo the surgical runway shifts in a GROUND.svg and repair the two
// tags a bad splice mangled, so the chart is a valid drawing again.
//
// WHY: apply-runway-offsets.mjs marked everything it moved with data-rwy-offset
// and a translate() token, and its element splice cut two start tags in half
// (a duplicated <path ..., and a <g ...> whose tail was replaced by a <text ...).
// Both make the XML invalid, so the browser parser drops the whole runways
// layer - the runway pavement simply disappears off the chart.
//
// Every change this repo made to the artwork is an attribute token, never a
// coordinate, so removing those tokens restores the original drawing byte for
// byte as far as geometry goes.
//
// Usage:
//   node tools/restore-ground-chart.mjs --icao IPPH [--write] [--keep-transforms]
//
// Without --write it only reports what it would do.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ICAO = (argOf('--icao', '') || '').toUpperCase();
const WRITE = args.includes('--write');
const KEEP = args.includes('--keep-transforms');
if (!ICAO) { console.error('usage: node tools/restore-ground-chart.mjs --icao IPPH [--write] [--keep-transforms]'); process.exit(2); }

const file = `public/assets/maps/${ICAO}/GROUND.svg`;
let t = fs.readFileSync(file, 'utf8');
const before = t;

const report = [];

// --- 1. the two tags the element splice cut in half -------------------------
//
// A) a <path> start tag whose head was left in front of a full copy of itself,
//    with the tail of the original stranded after it.
const A_OLD = `<path
       style="fill:#000000;fill-opacity:1;strok<path
       style="fill:#000000;fill-opacity:1;stroke:#000000;stroke-width:0.1;stroke-dasharray:none;stroke-opacity:1"
       d="m 128.36917,65.750003 4.74936,1.825913 -53.129616,138.194474 -4.749212,-1.82604 z"
       id="path27"  data-rwy-offset="1" transform="translate(5.9629,10.8246)"/>:#000000;stroke-width:0.1;stroke-dasharray:none;stroke-opacity:1"
       d="m 128.36917,65.750003 4.74936,1.825913 -53.129616,138.194474 -4.749212,-1.82604 z"
       id="path27" />`;
const A_NEW = `<path
       style="fill:#000000;fill-opacity:1;stroke:#000000;stroke-width:0.1;stroke-dasharray:none;stroke-opacity:1"
       d="m 128.36917,65.750003 4.74936,1.825913 -53.129616,138.194474 -4.749212,-1.82604 z"
       id="path27" />`;
if (t.includes(A_OLD)) { t = t.replace(A_OLD, A_NEW); report.push('repaired the duplicated <path> tag'); }
else report.push('duplicated <path> tag: NOT FOUND (already clean?)');

// B) a <g ...> whose attributes were replaced by the <text ...> it contains,
//    plus a duplicated tail of that <text ...> left behind it.
const B1_OLD = `<g
       id="g<text`;
const B1_NEW = `<g
       id="g-lbl-rwy-caption"><text`;
const B2_OLD = `</tspan></text>'Inter Semi-Bold';text-align:end;text-anchor:end;stroke-width:0.264583">4375'</tspan></text>`;
if (t.includes(B1_OLD) && t.includes(B2_OLD)) {
    t = t.replace(B1_OLD, B1_NEW).replace(B2_OLD, '</tspan></text>');
    report.push('repaired the broken label group around the runway length caption');
} else report.push('broken label group: NOT FOUND (already clean?)');

// --- 2. the shift tokens ----------------------------------------------------
if (!KEEP) {
    const nAttrs = (t.match(/data-rwy-offset="1"/g) || []).length;
    t = t.replace(/ {0,2}data-rwy-offset="1"/g, '');
    // a whole-attribute translate is removed with the attribute itself
    t = t.replace(/ transform="translate\(-?5\.9629,-?10\.8246\)"/g, '');
    // a translate prepended to an existing transform is removed from that value
    t = t.replace(/translate\(-?5\.9629,-?10\.8246\) ?/g, '');
    report.push(`removed ${nAttrs} shift marker(s) and their translate() tokens`);
}

// --- 3. report --------------------------------------------------------------
const opens = (t.match(/<g\b/g) || []).length, closes = (t.match(/<\/g>/g) || []).length;
const bad = [...t.matchAll(/<[A-Za-z][^<>]*</g)];
report.push(`<g> ${opens} / </g> ${closes}  ${opens === closes ? 'balanced' : 'UNBALANCED'}`);
report.push(`mangled tag signatures left: ${bad.length}`);
if (bad.length) for (const m of bad.slice(0, 5)) report.push(`   @${m.index} ${JSON.stringify(t.slice(m.index, m.index + 90))}`);

// tag-name balance across the whole file: every element that is opened inside
// svg must have a matching end tag (self-closed tags excluded)
const voids = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'image', 'stop', 'tspan']);
const stack = [];
for (const m of t.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|[^>"])*?)(\/?)>/g)) {
    const [, close, name, attrs, selfClose] = m;
    const tag = `${name}`;
    if (close) {
        const want = tag;
        // pop until the match, ignore unknowns (comments, processing instr.)
        const at = stack.lastIndexOf(want);
        if (at < 0) { stack.push('!' + want); continue; }
        stack.length = at;
    } else if (!selfClose) stack.push(tag);
}
report.push(`unclosed elements after the svg root: ${stack.length ? stack.join(' > ') : 'none'}`);

if (WRITE && t.length !== before.length) {
    const bak = path.join(path.dirname(file), 'GROUND.svg.preshift-backup');
    if (!fs.existsSync(bak)) { fs.writeFileSync(bak, before); report.push(`wrote backup ${bak}`); }
    fs.writeFileSync(file, t);
    report.push(`wrote ${file} (${before.length} -> ${t.length} bytes)`);
}
console.log(report.join('\n'));
