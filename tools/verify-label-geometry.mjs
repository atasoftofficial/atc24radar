#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-label-geometry.mjs - the aircraft data block ("tag") contract.
 *
 * Every one of these assertions exists because the scope has already shipped
 * the bug it prevents: a block sized in map units (so it grew with every zoom
 * step), a block placed with a world-unit offset (so it walked away from its
 * aircraft), three lines that each sat a few px further left than the one above,
 * one shared "which side is this block on" flag for the whole scope, an airline
 * badge left on the scope when its block was hidden, and a size derived from a
 * scope that had no measurable scale at all (collapsed side panel) - which baked
 * a 20x-too-big tag into the label until the next data cycle.
 *
 * Static analysis of src/main.js + public/style.css, no browser:
 *   node tools/verify-label-geometry.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mainPath = join(here, '..', 'src', 'main.js');
const cssPath = join(here, '..', 'public', 'style.css');
const mainSrc = radarSourceText();
const cssSrc = readFileSync(cssPath, 'utf8');

const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); };

// ---------------------------------------------------------------------------
// 1. The size is screen pixels, and there is exactly one way to convert it
// ---------------------------------------------------------------------------
for (const name of ['LABEL_PX_MIN', 'LABEL_PX_MAX', 'LABEL_PX_DEFAULT', 'LABEL_OFFSET_PX',
    'LABEL_DROP_PX', 'LABEL_CLEARANCE_PX', 'LABEL_BADGE_W_PX', 'LABEL_BADGE_H_PX',
    'LABEL_BADGE_GAP_PX', 'LABEL_GROUND_SHOW_NM_DEFAULT']) {
    ok(new RegExp(`const ${name} = `).test(mainSrc), `src/main.js has no ${name} constant`);
}
// The old scheme: a size in map units, multiplied by the zoom factor. If this
// ever comes back, the tag grows with the zoom again.
if (/font-size'\s*,\s*labelFontSize\s*\*/.test(mainSrc) || /font-size',\s*labelFontSize\s*\*/.test(mainSrc)) {
    fail('a label font-size is derived as labelFontSize * currentZoom again (map units, grows with zoom)');
}
if (/labelFontSize\s*\*\s*currentZoom/.test(mainSrc)) {
    fail('labelFontSize * currentZoom is back - the data block is not a map-unit size');
}
ok(/LABEL_OFFSET_PX,\s*\n?\s*\(parseFloat\(group\.dataset\.radarLabelOffset\)/.test(mainSrc.replace(/\r/g, '')) ||
    /radarLabelOffset\) \|\| RADAR_LABEL_OFFSET\) \* currentZoom \* pxPerUnit/.test(mainSrc),
    'the per-class label offset no longer follows the class half-wingspan');

// ---------------------------------------------------------------------------
// 2. The pixel-per-map-unit helper must refuse to be wrong
// ---------------------------------------------------------------------------
for (const fn of ['radarPxPerUnit', 'groundPxPerUnit']) {
    const body = mainSrc.slice(mainSrc.indexOf(`function ${fn}()`));
    const end = body.indexOf('\n}');
    const src = body.slice(0, end);
    ok(/return a > 0 && Number\.isFinite\(a\) \? a : NaN;/.test(src),
        `${fn}() does not return NaN for an unmeasurable scale (a collapsed panel would size a tag from the guess 1)`);
    ok(!/: 1;/.test(src), `${fn}() still falls back to the guess 1`);
}
// Both label writers must bail out instead of dividing by a bad scale...
for (const fn of ['updateLabel', 'updateGroundLabel']) {
    const idx = mainSrc.indexOf(`function ${fn}(`);
    ok(idx > 0, `${fn}() is gone`);
    const window = mainSrc.slice(idx, idx + 4000);
    ok(/if \(!\(pxPerUnit > 0\)\) return;|if \(!\(groundPxUnit > 0\)\) return;/.test(window),
        `${fn}() does not bail out when the scope has no measurable scale`);
}

// ---------------------------------------------------------------------------
// 3. Stacked lines are aligned using the pen advance, not the ink width
// ---------------------------------------------------------------------------
ok(/const dx = i === 0 \? 0 : -\(metrics\[i\]\.x - metrics\[i - 1\]\.x\);/.test(mainSrc),
    'the data block lines are not shifted by the measured pen advance (each line would sit a few px left of the one above)');
if (/-\(widths\[i - 1\]/.test(mainSrc)) {
    fail('a line is still shifted by the previous line INK width, which is a few px wider than the advance the renderer uses');
}
if (/LABEL_LINE_GAP_PX/.test(mainSrc)) {
    fail('LABEL_LINE_GAP_PX (the 6 px per-line left drag) is back');
}
ok(/const metrics = baseLines\.map/.test(mainSrc) && /\.getBBox\(\)/.test(mainSrc),
    'the single-line measuring pass (width + x per line) is missing');

// ---------------------------------------------------------------------------
// 4. Which side a block is on belongs to the aircraft, not to the scope
// ---------------------------------------------------------------------------
if (/^\s*let textAlign = /m.test(mainSrc)) {
    fail('the shared module-level textAlign flag is back: one block flipping sides flips every other block with it');
}
ok(/function chooseLabelAnchor\(/.test(mainSrc), 'chooseLabelAnchor() is missing');
ok(/label\.dataset\.anchor = anchor;/.test(mainSrc), 'the chosen side is not stored on the label');
ok(/label\.dataset\.anchor === 'end' \? 'end' : 'start'/.test(mainSrc),
    'the connectors do not read the side from the label');
ok(/const labelX = |anchor === 'end' \? -offsetPx : offsetPx/.test(mainSrc),
    'the block is not mirrored to the other side of the symbol for an "end" anchor');

// ---------------------------------------------------------------------------
// 5. A hidden block hides its airline badge too (and the badge stays grabbable)
// ---------------------------------------------------------------------------
const gateIdx = mainSrc.indexOf('isOnGround\') == \'true\' && groundScopeTooWide(');
ok(gateIdx > 0, 'the on-ground data-block gate is gone (updateLabel has no isOnGround check)');
// ...and it has to be a DISTANCE, not the factor the wheel accumulates: a zoom
// factor gets its meaning from the view it started at, so "2x in" on a station
// whose fitted view is 40 NM across still meant a 20 NM scope full of parked
// aircraft's blocks (the "ground blocks clutter the view from high up" report).
if (/currentZoom > LABEL_GROUND/.test(mainSrc)) {
    fail('the ground-block gate is a zoom factor again (currentZoom > LABEL_GROUND...): it means a different distance at every station and after any view change that did not come from a wheel step');
}
const scopeFn = mainSrc.slice(mainSrc.indexOf('function groundScopeTooWide('), mainSrc.indexOf('function groundScopeTooWide(') + 1200);
ok(/\/ NM_TO_UNITS/.test(scopeFn),
    'groundScopeTooWide() does not convert the visible span to NM through NM_TO_UNITS (the scale the range rings and the measuring tool use)');
ok(/!\(labelGroundShowNm > 0\)\) return false/.test(scopeFn),
    'groundScopeTooWide() has no "0 = no limit" escape (a saved 0 would hide ground blocks for good)');
ok(/Math\.max\(unitsWide, unitsTall\)/.test(scopeFn),
    'groundScopeTooWide() only looks at one dimension of the visible world');
const hiddenBlock = mainSrc.slice(gateIdx, gateIdx + 1500);
ok(/aircraft-logo-badge/.test(hiddenBlock),
    'hiding a data block no longer hides its airline-logo badge (the badge stayed on the scope on its own)');
if (/logoBadge\.style\.pointerEvents = 'none'/.test(mainSrc)) {
    fail("the airline badge is pointer-events:none again - grabbing it does nothing, which reads as 'clicking the tag does not work'");
}
ok(/logoBadge\.addEventListener\('mousedown'/.test(mainSrc), 'the airline badge cannot be used to drag its block');
ok(/\(LABEL_BADGE_GAP_PX \/ pxPerUnit\)/.test(mainSrc),
    'the badge is not lifted off the callsign by a fixed screen gap');
if (/logoH - \(2 \* currentZoom\)/.test(mainSrc)) {
    fail('the badge is lifted by 2 * currentZoom again (a zoom factor, not a length)');
}
ok(/failedLogoUrls\.set\(logoUrl, Date\.now\(\)\)/.test(mainSrc) && /LOGO_RETRY_MS/.test(mainSrc),
    'a logo that fails to load is not held back (and not retried after a while), so it is either re-requested on every cycle or lost for the session');

// The badge is mounted on the block's OWN corner: its x/y are the label's own
// x/y, the values the three lines are drawn with. Measuring the callsign's ink
// box instead is a second, independent measurement of the same thing - and when
// the two disagree (a metric read before the scope was laid out, a box measured
// while the label was hidden) the badge slides to the wrong edge of the block,
// or off it: the "the airline logo has moved" report. Nothing in here may go
// back to a text measurement.
const badgeStart = mainSrc.indexOf("const logoBadge = group.querySelector('.aircraft-logo-badge');");
ok(badgeStart > 0, 'the airline badge is no longer placed in updateLabel()');
const badgeEnd = mainSrc.indexOf('// ATASOFT: the block may have just changed side', badgeStart);
const badgeBlock = badgeStart > 0 && badgeEnd > badgeStart ? mainSrc.slice(badgeStart, badgeEnd) : '';
ok(!!badgeBlock, 'the airline-badge placement block could not be located in main.js');
ok(!/getBBox\(/.test(badgeBlock),
    'the airline badge is positioned from a text measurement again (getBBox in the badge block): that is the error that slides the logo off its own callsign');
ok(/const labelX = parseFloat\(label\.getAttribute\('x'\)\);/.test(badgeBlock) &&
    /const blockBaseline = Number\.isFinite\(labelY\) \? labelY : LABEL_DROP_PX \/ pxPerUnit;/.test(badgeBlock),
    'the badge no longer takes its corner from the label\'s own x/y (the values the lines are drawn with)');
ok(/const lx = anchor === 'end' \? anchorX - logoW : anchorX;/.test(badgeBlock),
    'the badge is not mounted on the block\'s ANCHORED corner (an "end" block mirrors it, so the badge has to mirror with it)');
ok(/const ly = blockBaseline - \(LABEL_CALLSIGN_ASCENT_EM \* fontWorld\)/.test(badgeBlock),
    'the badge is no longer lifted by the callsign\'s own ascent, so it sits on the first line instead of above it');

// ---------------------------------------------------------------------------
// 6. The geometry is re-derived whenever the scope's scale changes
// ---------------------------------------------------------------------------
ok(/function reflowAircraftLabels\(/.test(mainSrc), 'reflowAircraftLabels() is missing');
const reflowUses = (mainSrc.match(/reflowAircraftLabels\(\)/g) || []).length;
ok(reflowUses >= 3, `reflowAircraftLabels() is called only ${reflowUses - 1} time(s): the wheel step, the window resize and the container resize all change the scale`);
ok(/setInterval\(ensureLabelScale/.test(mainSrc) && /lastLabelScale/.test(mainSrc),
    'no scope-scale watchdog: the scope can re-scale with no wheel step and no resize (the saved view being applied when the map layers load, a chart switch), which leaves every block - and its airline badge - drawn at the scale of the view before it');
ok(/new ResizeObserver\(/.test(mainSrc) && /\.observe\(mapContainer\)/.test(mainSrc),
    'no ResizeObserver on the map container: the app opening/closing its own side panel changes the scope scale with no window resize event, and the blocks keep the size of the old panel');

// ---------------------------------------------------------------------------
// 7. No CSS length on a scope element pretending to be a screen pixel
// ---------------------------------------------------------------------------
const labelRule = cssSrc.match(/\.aircraft-label\s*\{[^}]*\}/);
if (labelRule) {
    for (const prop of ['width', 'height', 'position']) {
        if (new RegExp(`(^|[;{\\s])${prop}\\s*:`).test(labelRule[0])) {
            fail(`public/style.css still sets ${prop} on .aircraft-label: a CSS length inside the scope SVG is a MAP UNIT (width:100px is 100 map units), and none of it does anything on a <text>`);
        }
    }
    if (/fill\s*:/.test(labelRule[0])) {
        fail('public/style.css sets fill on .aircraft-label, which overrides the per-aircraft departure/arrival fill attribute main.js sets');
    }
}

console.log(`label geometry: ${failures.length ? 'FAIL' : 'PASS'} - size in screen px, aligned lines, per-aircraft side, badge with the block, geometry re-derived on every scale change`);
if (failures.length) {
    console.error(`\nFAIL (${failures.length}):`);
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log('PASS: the data block cannot be sized, placed or aligned from a stale or unmeasurable scope scale.');
