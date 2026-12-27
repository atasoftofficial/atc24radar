// Module test for src/hover.js (hover/label feature module split out of src/main.js).
import { webAssetToken } from './asset-token.mjs';
const asset = webAssetToken();
const { ctx } = await import(`../src/radarContext.js?v=${asset}`);
const { clampLabelPx, sanitizeStoredLabelPx, sanitizeGroundShowNm, chooseLabelAnchor, fixLabelStrokeWidth } = await import(`../src/hover.js?v=${asset}`);

let checks = 0;
let failed = 0;
function ok(name, cond, detail = '') {
    checks++;
    if (cond) console.log(`  ok   ${name}`);
    else { failed++; console.error(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
}

ctx.LABEL_PX_MIN = 10;
ctx.LABEL_PX_MAX = 24;
ctx.LABEL_PX_DEFAULT = 14;
ctx.LABEL_GROUND_SHOW_NM_DEFAULT = 12;
ctx.LABEL_GROUND_SHOW_NM_MAX = 50;

ok('clampLabelPx uses the default for a non-finite value', clampLabelPx(NaN) === 14 && clampLabelPx(undefined) === 14);
ok('clampLabelPx clamps to the min and max constants', clampLabelPx(5) === 10 && clampLabelPx(30) === 24);
ok('clampLabelPx keeps an in-range value', clampLabelPx(16.5) === 16.5);
ok('sanitizeStoredLabelPx rejects an out-of-range stored value', sanitizeStoredLabelPx(9) === 14 && sanitizeStoredLabelPx(25) === 14);
ok('sanitizeStoredLabelPx keeps a stored value inside the bounds', sanitizeStoredLabelPx(10) === 10 && sanitizeStoredLabelPx(24) === 24);
ok('sanitizeGroundShowNm keeps zero as no-limit and clamps invalid values', sanitizeGroundShowNm(0) === 0 && sanitizeGroundShowNm(-1) === 12 && sanitizeGroundShowNm(51) === 12 && sanitizeGroundShowNm(20) === 20);

const label = { ownerSVGElement: { clientWidth: 400 } };
ok('chooseLabelAnchor flips start to end at the right edge', chooseLabelAnchor(label, 380, 60, 10, 'start') === 'end');
ok('chooseLabelAnchor keeps start when the block fits', chooseLabelAnchor(label, 100, 60, 10, 'start') === 'start');
ok('chooseLabelAnchor flips end to start at the left edge', chooseLabelAnchor(label, 20, 60, 10, 'end') === 'start');
ok('chooseLabelAnchor defaults safely without an SVG host', chooseLabelAnchor(null, 100, 60, 10, 'end') === 'end' && chooseLabelAnchor(null, 100, 60, 10, undefined) === 'start');

ctx.fixFontSize = 14;
ok('fixLabelStrokeWidth scales the halo with the live unit size', fixLabelStrokeWidth(2) === '7.2800' && fixLabelStrokeWidth(1) === '3.6400');

console.log(`${failed ? 'FAIL' : 'PASS'} hover module: ${checks - failed}/${checks} checks`);
process.exit(failed ? 1 : 0);
