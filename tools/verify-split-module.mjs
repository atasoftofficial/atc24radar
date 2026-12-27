// Module test for src/split.js (ground/split feature module split out of src/main.js).
import { webAssetToken } from './asset-token.mjs';
const asset = webAssetToken();
const { ctx } = await import(`../src/radarContext.js?v=${asset}`);
const { hasGroundChart, groundChartFields, groundOffsetFor, groundScopeTooWide } = await import(`../src/split.js?v=${asset}`);

let checks = 0;
let failed = 0;
function ok(name, cond, detail = '') {
    checks++;
    if (cond) console.log(`  ok   ${name}`);
    else { failed++; console.error(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
}

const fields = groundChartFields();
ok('groundChartFields lists the ground charts shipped with the app', Array.isArray(fields) && fields.length > 0);
const first = fields[0];
ok('hasGroundChart recognises a known field case-insensitively', hasGroundChart(first) && hasGroundChart(String(first).toLowerCase()));
ok('hasGroundChart rejects an unknown field', hasGroundChart('ZZZZ') === false && hasGroundChart('') === false);

const knownOffset = { x: 11, y: 22 };
const neutralOffset = { x: 0, y: 0 };
ctx.groundOffsetsMap = new Map([[first, knownOffset]]);
ctx.NEUTRAL_GROUND_OFFSET = neutralOffset;
ok('groundOffsetFor returns the field offset', groundOffsetFor(first) === knownOffset);
ok('groundOffsetFor falls back to the neutral offset', groundOffsetFor('ZZZZ') === neutralOffset);

ctx.NM_TO_UNITS = 33.0714286;
ctx.labelGroundShowNm = 12;
const scopeSvg = { clientWidth: 10 * ctx.NM_TO_UNITS, clientHeight: 8 * ctx.NM_TO_UNITS, viewBox: { baseVal: { width: 0, height: 0 } } };
globalThis.document = { getElementById: (id) => (id === 'map-svg' ? scopeSvg : null) };
ok('groundScopeTooWide is false for a narrow scope', groundScopeTooWide(1) === false);
ok('groundScopeTooWide is true once the visible span exceeds the limit', (ctx.labelGroundShowNm = 5, groundScopeTooWide(1) === true));
ok('groundScopeTooWide treats zero as no limit', (ctx.labelGroundShowNm = 0, groundScopeTooWide(1) === false));
ok('groundScopeTooWide ignores a non-positive scale', (ctx.labelGroundShowNm = 5, groundScopeTooWide(0) === false));

console.log(`${failed ? 'FAIL' : 'PASS'} split module: ${checks - failed}/${checks} checks`);
process.exit(failed ? 1 : 0);
