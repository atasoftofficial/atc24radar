#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-aircraft-panel.mjs - the aircraft inspection panel's contract.
 *
 * Every assertion here is a bug this build has already shipped:
 *
 *  - displayOverlay() referred to `overlay`, a variable that does not exist in
 *    its scope. It threw `ReferenceError: overlay is not defined` every time an
 *    already-selected aircraft was clicked. The two lines above it had already
 *    cleared the selection, so the panel stayed on screen with the PREVIOUS
 *    aircraft's data and - since only the selected aircraft is refreshed each
 *    cycle - it never caught up. From the outside: "clicking a plane does not
 *    open the panel" and "the panel shows an old aircraft".
 *
 *  - updateOverlay() read `airportInfo[fp.departing].name` for a filed plan.
 *    A plan can name an airport this build's table does not have (the table is
 *    a snapshot), and that threw a TypeError half way through the render, so
 *    the panel kept the old flight plan while its header moved to the new
 *    aircraft - "the FPL matches but the panel shows nothing / an old one".
 *
 *  - the aircraft symbol only opened the panel on dblclick. A symbol is the one
 *    thing an ATC aims at, and a dblclick handler that shares the target with a
 *    click handler loses to it (click, click, dblclick), so a reflex
 *    double-click ended up toggling the panel open and shut again.
 *
 * Static analysis of src/main.js, no browser:
 *   node tools/verify-aircraft-panel.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mainPath = join(here, '..', 'src', 'main.js');
const mainSrc = radarSourceText();

const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); };

// The source of one top-level function, so an assertion can be scoped to it.
function functionSource(name) {
    const start = mainSrc.indexOf(`function ${name}(`);
    if (start < 0) return null;
    const bodyStart = mainSrc.indexOf('{', start);
    let depth = 0;
    for (let i = bodyStart; i < mainSrc.length; i++) {
        const c = mainSrc[i];
        if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) return mainSrc.slice(start, i + 1);
        }
    }
    return null;
}

// ---------------------------------------------------------------------------
// 1. Opening/closing the panel only ever touches real variables
// ---------------------------------------------------------------------------
const displaySrc = functionSource('displayOverlay');
ok(displaySrc !== null, 'displayOverlay() is gone - nothing can select an aircraft');
if (displaySrc) {
    // Any `overlay` that is not `infoOverlay` is the ReferenceError back again.
    const bareOverlay = displaySrc
        .split('\n')
        .map((line, i) => ({ line: line, no: i }))
        .filter(({ line }) => /(^|[^A-Za-z0-9_$.])overlay\s*\./.test(line));
    ok(bareOverlay.length === 0,
        `displayOverlay() references an undefined 'overlay' (line ${bareOverlay[0] ? bareOverlay[0].no + 1 : '?'} of the function): ` +
        'it throws a ReferenceError instead of opening or closing the panel, leaving a stale panel on screen');
    ok(/infoOverlay\.classList\.add\('show'\)/.test(displaySrc),
        'displayOverlay() does not open the panel (#info-overlay .show)');
    ok(/infoOverlay\.classList\.remove\('show'\)/.test(displaySrc),
        'displayOverlay() cannot close the panel again');
    ok(/try\s*\{[\s\S]*updateOverlay\(id, info\)[\s\S]*\}\s*catch/.test(displaySrc),
        'displayOverlay() renders the panel without guarding it: one unexpected field leaves a half-drawn panel behind and takes the selection down with it');
}

// The close button is the one way out of a one-way selection.
const overlaySetupSrc = functionSource('overlaySetup');
ok(overlaySetupSrc !== null && /closeButton\.addEventListener\('click'/.test(overlaySetupSrc) &&
    /curentAircraftId = null/.test(overlaySetupSrc),
    "the panel's close button no longer clears the selection");

// ---------------------------------------------------------------------------
// 2. The panel's render path never dereferences an unguarded lookup
// ---------------------------------------------------------------------------
const overlaySrc = functionSource('updateOverlay');
ok(overlaySrc !== null, 'updateOverlay() is gone - the panel cannot be filled in');
if (overlaySrc) {
    ok(/airportNameOf\(/.test(overlaySrc),
        "the panel's filed departure/arrival names do not go through the guarding airportNameOf() helper");
    ok(/if \(id == curentAircraftId\) \{[\s\S]{0,900}?updateOverlay\(id, info\);/.test(mainSrc),
        'the data cycle no longer refreshes the selected aircraft, so a hung render is never corrected');
    ok(/if \(id == curentAircraftId\) \{[\s\S]{0,900}?try \{[\s\S]{0,300}?updateOverlay\(id, info\);/.test(mainSrc),
        'the per-aircraft panel refresh is unguarded: one unexpected field aborts the rest of the frame, so every other aircraft keeps the previous position and size');
}
// A code that arrives with the FEED (a filed plan, an ATIS response) can name
// an airport this build's table does not have, so it may never be dereferenced
// directly. Codes from the app's own tables - Object.keys(airportInfo), the
// station selector, the chart folder - cannot be unknown and are not part of
// this rule.
for (const fn of ['updateOverlay', 'atisLetter', 'computeEtaText']) {
    const src = functionSource(fn);
    if (src === null) continue;
    const feedLookups = (src.match(/airportInfo\[(?:fp|info|data)\.[^\]]*\][^?\n]?\./g) || []);
    ok(feedLookups.length === 0,
        `${fn}() dereferences a FEED airport code without a guard (${feedLookups.join(', ')}): an unknown airport throws and freezes what it is rendering`);
}

// ---------------------------------------------------------------------------
// 3. The symbol is a single-click target
// ---------------------------------------------------------------------------
ok(/outerG\.addEventListener\('click'/.test(mainSrc),
    'the aircraft symbol does not open its panel on a click');
if (/outerG\.addEventListener\('dblclick'/.test(mainSrc)) {
    fail("the aircraft symbol opens its panel on dblclick again: a click handler beside it loses the race (click, click, dblclick) and a reflex double-click toggles the panel open and shut");
}
ok(/if \(aircraftData\[ownerId\]\) selectAircraftById\(ownerId\);/.test(mainSrc),
    'the symbol click does not re-read the live data for that aircraft before selecting it');

// The data block keeps the toggle (a single click there is the label drag), and
// it must still route to displayOverlay.
ok(/label\.addEventListener\("dblclick", function \(\) \{\s*\n\s*displayOverlay\(id, aircraftData\[id\]\);/.test(mainSrc),
    'double-clicking a data block no longer opens its panel');

console.log(`aircraft panel: ${failures.length ? 'FAIL' : 'PASS'} - selection opens the panel, its render path is guarded, the data cycle keeps it live, the symbol is a single-click target`);
if (failures.length) {
    console.error(`\nFAIL (${failures.length}):`);
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log('PASS: clicking an aircraft cannot leave a stale panel on screen, and no unknown airport can freeze its render.');
