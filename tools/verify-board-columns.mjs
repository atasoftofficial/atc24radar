// ATASOFT: can the DEP/ARR boards still squeeze their own text off the screen?
//
// WHAT THIS CHECKS
// Both boards are a fixed set of columns - ten on the departures board - and
// their widths used to be PERCENTAGES of the panel (10%, 1%, 4% ...). A
// percentage of a 340 px panel is a handful of pixels, so the browser made the
// FL cell 15 px wide for "FL340" and the callsign cell 27 px for "Shuttle 96
// Heavy". Every input in the board then clipped its own value: that is the
// "the text runs out of its box when I make the window smaller" report, and at
// 1280 px the same percentages were already cutting the last character off.
//
// A layout bug like that comes straight back the next time someone edits the
// widths, and it cannot be caught by a unit test - it is a property of the
// stylesheet and the markup together. So this tool reads those two files and
// checks the rule the fix rests on:
//
//   1. every board column asks for a PIXEL width (never a percentage), and no
//      column is narrower than MIN_COL_PX - the FL/SQK cells need to show four
//      characters plus the number/squitter they hold;
//   2. the table declares a min-width at least as wide as the sum of its
//      columns, so the columns can never be crushed below what they ask for;
//   3. the panel is wide enough for that min-width plus its own padding and
//      border, so a desktop window shows the board without a scrollbar;
//   4. the panel is capped to the viewport and can scroll sideways otherwise,
//      so on a phone it does not start off the left edge and does not clip
//      columns that need more room than the screen has;
//   5. the markup no longer carries inline percentage widths on the colgroups
//      (an inline style would silently beat every rule here), and the colgroup
//      still has one <col> per <th>.
//
// Run from the project root:
//   node tools/verify-board-columns.mjs
//   node tools/verify-board-columns.mjs --all    (list every value checked)

import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const MIN_COL_PX = 30;          // a column this narrow still shows a squawk "7000"
const MIN_TABLE_PX = 480;       // below this the board is unusable whatever we do

// Comments carry the "/* callsign */" labels right after single-line rules, so
// they are removed before the CSS is read - otherwise every selector after one
// of them parses as "/* callsign */ #departures-table ..." and is missed.
const css = fs.readFileSync('public/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const html = fs.readFileSync('index.php', 'utf8');

// --- just enough CSS reading -------------------------------------------------
// Every rule whose selector has no braces inside it, in file order (so rules
// inside @media are collected too, and a later block overrides an earlier one
// for the same property, exactly as the browser does).
const rules = [];
{
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(css))) {
        const selectors = m[1].split(',').map(s => s.trim()).filter(Boolean);
        const decls = {};
        for (const part of m[2].split(';')) {
            const i = part.indexOf(':');
            if (i < 0) continue;
            decls[part.slice(0, i).trim()] = part.slice(i + 1).trim();
        }
        for (const sel of selectors) rules.push({ sel, decls });
    }
}
const declsFor = (...sels) => {
    const out = {};
    for (const sel of sels) for (const r of rules) if (r.sel === sel) Object.assign(out, r.decls);
    return out;
};
const px = (v) => {
    if (typeof v !== 'string') return null;
    const m = /^(-?[\d.]+)px$/.exec(v.trim());
    return m ? Number(m[1]) : null;
};
// padding: one to four values, top/right/bottom/left, as the browser reads it.
const paddingX = (value) => {
    const parts = String(value || '0').trim().split(/\s+/).map(p => px(p) ?? 0);
    if (parts.length === 1) return parts[0] * 2;
    return (parts[1] || 0) + (parts[parts.length === 3 ? 1 : 3] || 0);
};

// --- the boards, from the markup ---------------------------------------------
const BOARDS = [
    { name: 'departures', table: 'departures-table', overlay: 'departures-overlay' },
    { name: 'arrivals', table: 'arrivals-table', overlay: 'arrivals-overlay' },
];

const failures = [];
const notes = [];
const fail = (msg) => failures.push(msg);

for (const board of BOARDS) {
    const tag = `#${board.table}`;

    // --- 5a. the colgroups in index.php ---
    const tableRe = new RegExp(`<table id="${board.table}"[\\s\\S]*?</table>`);
    const tableTag = tableRe.exec(html);
    if (!tableTag) { fail(`${board.name}: no <table id="${board.table}"> in index.php`); continue; }
    const colgroup = /<colgroup>([\s\S]*?)<\/colgroup>/.exec(tableTag[0]);
    if (!colgroup) { fail(`${board.name}: ${tag} has no colgroup - the column widths have nowhere to live`); continue; }
    const cols = colgroup[1].match(/<col\b[^>]*>/g) || [];
    const inlineWidth = cols.filter(c => /width\s*:/.test(c));
    if (inlineWidth.length) {
        fail(`${board.name}: ${inlineWidth.length} of ${cols.length} <col> still carry an inline width (${inlineWidth[0].trim()}) - an inline style beats the stylesheet, so the pixel widths below would be ignored`);
    }
    const headers = (tableTag[0].match(/<th\b/g) || []).length;
    if (cols.length !== headers) fail(`${board.name}: ${cols.length} <col> for ${headers} <th> - the widths would land on the wrong columns`);
    notes.push(`${board.name}: ${cols.length} columns, ${headers} headers`);

    // --- 1. every column has a pixel width ---
    let sum = 0;
    const widths = [];
    for (let i = 1; i <= cols.length; i++) {
        const decls = declsFor(`${tag} colgroup col:nth-child(${i})`);
        const w = px(decls.width);
        if (w === null) {
            fail(`${board.name}: column ${i} has no pixel width (${decls.width === undefined ? 'no rule at all' : `width: ${decls.width}`}) - a percentage column is exactly the bug: it shrinks with the panel`);
            continue;
        }
        if (w < MIN_COL_PX) fail(`${board.name}: column ${i} is ${w}px, under the ${MIN_COL_PX}px a value like "FL340" needs`);
        widths.push(w);
        sum += w;
    }

    // --- 2. the table keeps at least that width ---
    const minWidth = px(declsFor(tag)['min-width']);
    if (minWidth === null) fail(`${board.name}: ${tag} has no min-width, so its columns can still be crushed`);
    else {
        if (minWidth < MIN_TABLE_PX) fail(`${board.name}: ${tag} min-width ${minWidth}px is below the ${MIN_TABLE_PX}px a board needs to be usable`);
        if (minWidth < sum - 0.5) fail(`${board.name}: ${tag} min-width ${minWidth}px is under the ${sum}px its columns ask for, so one of them still gets squeezed`);
    }

    // --- 3./4. the panel ---
    const oSel = `#${board.overlay}`;
    const oDecls = declsFor(oSel);
    const overlayBase = declsFor('.overlay');
    // The panel has more than one width rule: the desktop one in pixels and,
    // further down the file, the phone-width one that pins it to both edges
    // (width: auto). What matters here is the pixel width it has when there is
    // room, so take the largest pixel width any of its rules declares.
    const pixelWidths = rules
        .filter(r => r.sel === oSel && px(r.decls.width) !== null)
        .map(r => px(r.decls.width));
    const width = pixelWidths.length ? Math.max(...pixelWidths) : null;
    const maxWidth = oDecls['max-width'] || overlayBase['max-width'] || '';
    const padding = paddingX(oDecls.padding || overlayBase.padding || '0');
    const border = px((oDecls['border-width'] || overlayBase['border-width'] || '0').split(/\s+/)[0]) ?? 0;
    if (width === null) fail(`${board.name}: ${oSel} has no pixel width`);
    else if (minWidth !== null && width < minWidth + padding + 2 * border) {
        fail(`${board.name}: ${oSel} is ${width}px for a ${minWidth}px board (plus ${padding}px padding and ${2 * border}px border) - it would scroll even on a desktop window`);
    }
    if (!/100vw|100%/.test(maxWidth)) fail(`${board.name}: ${oSel} has no viewport max-width (${maxWidth || 'none'}) - on a small window it starts off the left edge with the columns pushed out of reach`);
    if (oDecls['overflow-x'] !== 'auto') fail(`${board.name}: ${oSel} needs overflow-x: auto - it is the fallback that lets a column keep its own width when the window is narrower than the board`);

    notes.push(`${board.name}: columns ${widths.join('+')} = ${sum}px, min-width ${minWidth}px, panel ${width}px (+${padding}px padding), max-width ${maxWidth}`);
}

// --- report ------------------------------------------------------------------
console.log(`Board column widths checked in public/style.css + index.php (${BOARDS.length} boards)`);
for (const n of notes) console.log(`  ${n}`);
const shown = DETAIL ? failures : failures.slice(0, 12);
if (failures.length) {
    console.log('');
    for (const f of shown) console.log(`  FAIL ${f}`);
    if (!DETAIL && failures.length > shown.length) console.log(`  ... and ${failures.length - shown.length} more (run with --all)`);
}
console.log(`\nRESULT: ${failures.length === 0 ? 'PASS' : 'FAIL'} - ${failures.length} problem(s); every column keeps a pixel width >= ${MIN_COL_PX}px and the panels can scroll instead of squeezing`);
process.exit(failures.length === 0 ? 0 : 1);
