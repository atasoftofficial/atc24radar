import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.0 - D15 ATIS page web/C++ parity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const web = src('../src/atisBoard.js');
const panel = src('../src/atisPanel.js');
const pages = cppSource('pages');
const client = src('../desktop/src/client.cpp');

const FIELDS = ['DEP RWY', 'ARR RWY', 'WIND', 'QNH', 'TRANS LEVEL'];

check('web board shows airport, INFO letter, derived chips, editor and verbatim text in order', () => {
    const apt = web.indexOf("apt.className = 'at-item-apt'");
    const info = web.indexOf('INFO ${entry.letter}');
    let last = -1;
    for (const field of FIELDS) {
        const pos = web.indexOf(`'${field}'`, last + 1);
        assert.ok(pos > last, `web chip ${field} missing or out of order`);
        last = pos;
    }
    assert.ok(apt > -1 && info > apt && last > info);
    const editor = web.indexOf('editor.textContent = entry.editor ? `by ${entry.editor}`');
    const text = web.indexOf("text.className = 'at-item-text'");
    assert.ok(editor > last && text > editor, 'web editor/text order differs');
    assert.match(web, /entry\.lines\.join\('\\n'\)[\s\S]*String\(entry\.content \|\| ''\)/);
});

check('web parser derives runways, wind, QNH (Q/A) and transition level only from the text', () => {
    assert.match(panel, /DEP\\s\+RWY/);
    assert.match(panel, /ARR\\s\+RWY/);
    assert.match(panel, /\\b\(\\d\{3\}\)\\\/\(\\d\{2,3\}\)\\b/);
    assert.ok(panel.includes('out.qnhSource = `Q${qMatch[1]}`'), 'QNH Q source missing');
    assert.ok(panel.includes('out.qnhSource = `A${aMatch[1]} (${out.qnhHpa} hPa)`'), 'QNH A conversion missing');
    assert.match(panel, /TRANSITION LEVEL\\s\+\(\\d\{3\}\)/);
});

check('C++ ATIS board uses the same field labels in the same order', () => {
    let last = -1;
    // Turn 25: the web-parity cards draw the chips through drawValueChip().
    for (const field of FIELDS) {
        const pos = pages.indexOf(`drawValueChip("${field}"`, last + 1);
        assert.ok(pos > last, `C++ chip ${field} missing or out of order`);
        last = pos;
    }
    assert.match(pages, /"INFO " \+ r\.letter|INFO \?/);
    assert.match(pages, /std::string\(\) : \("by " \+ r\.editor\)/);
    assert.ok(pages.indexOf('parseAtisFields(report)') < pages.indexOf('drawValueChip("DEP RWY"'));
    assert.ok(pages.indexOf('drawValueChip("TRANS LEVEL"') < pages.indexOf('const auto verbatim = atisVerbatimLines(report);'));
});

check('C++ ATIS parser has the same QNH A conversion and derived fields', () => {
    assert.match(pages, /DEP\\\\s\+RWY/);
    assert.match(pages, /ARR\\\\s\+RWY/);
    assert.match(pages, /windRe\("\\\\b\(\\\\d\{3\}\)\\\\\/\(\\\\d\{2,3\}\)\\\\b"\)/);
    assert.match(pages, /fields\.qnh = "Q" \+ match\[1\]\.str\(\)/);
    assert.match(pages, /"A" \+ match\[1\]\.str\(\) \+ " \(" \+ std::to_string\(hpa\) \+ " hPa\)"/);
    assert.match(pages, /TRANSITION LEVEL/);
    assert.match(pages, /33\.8639/);
});

check('both sides sort by airport code, filter by airport prefix and show the same empty text', () => {
    assert.match(web, /String\(\(a && a\.airport\) \|\| ''\)\.toUpperCase\(\)/);
    assert.match(web, /startsWith\(want\)/);
    assert.match(client, /std::string ac = upper\(a\.airport\)/);
    assert.match(client, /if \(ac\.empty\(\)\) return false;/);
    assert.match(pages, /upper\(report\.airport\)\.rfind\(atisQuery, 0\) != 0/);
    assert.match(pages, /No ATIS published at the moment\./);
    assert.match(pages, /No published ATIS for an airport code starting with /);
    assert.match(web, /No ATIS published at the moment\./);
    assert.match(web, /No published ATIS is not reachable|Published ATIS is not reachable right now\./);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
