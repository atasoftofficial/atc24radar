// ATASOFT 9.1.3 - the three-role frequency strip.
//
// The web and the Windows app must show the same CTR, TWR and GND rows, use an
// em dash for a position the field does not publish, show Ground over the
// Tower frequency (marked "via TWR") when the field has no GND, and show the
// Centre frequency (marked "via CTR") when both GND and TWR are missing.
// ATC24 has no Approach position, so no APP/approach frequency may remain in
// any record, strip, card, phrase template or handoff message.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import airportInfo from '../src/data/AirportInfo.js';
import { FREQUENCY_ROLES, frequencyRows, frequencyText } from '../src/frequencyPanel.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed += 1;
        console.log(`PASS ${name}`);
    } catch (error) {
        console.error(`FAIL ${name}`);
        throw error;
    }
}

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

check('the strip has exactly the three roles CTR, TWR and GND in that order', () => {
    assert.deepEqual([...FREQUENCY_ROLES], ['CTR', 'TWR', 'GND']);
    const rows = frequencyRows({ frequency: { CTR: 124.85, TWR: 118.1, GND: 120.4 } });
    assert.deepEqual(rows.map(row => row.role), ['CTR', 'TWR', 'GND']);
    assert.deepEqual(rows.map(row => row.mhz), ['124.850', '118.100', '120.400']);
    assert.equal(rows.some(row => row.via), false);
    assert.equal(rows.some(row => /APP/i.test(row.role)), false);
});

check('an APP key in a record is ignored and never makes a row', () => {
    const rows = frequencyRows({ frequency: { CTR: 124.85, TWR: 118.1, GND: 120.4, APP: 119.3 } });
    assert.deepEqual(rows.map(row => row.role), ['CTR', 'TWR', 'GND']);
    assert.equal(JSON.stringify(rows).includes('APP'), false);
    assert.equal(JSON.stringify(rows).includes('119.300'), false);
});

check('a missing GND falls back to TWR and says via TWR', () => {
    const rows = frequencyRows({ frequency: { CTR: null, TWR: 125.6, GND: null } });
    assert.equal(rows[2].role, 'GND');
    assert.equal(rows[2].mhz, '125.600');
    assert.equal(rows[2].via, 'TWR');
});

check('missing GND and TWR fall back to CTR and say via CTR', () => {
    const rows = frequencyRows({ frequency: { CTR: 124.85, TWR: null, GND: null } });
    assert.equal(rows[0].mhz, '124.850');
    assert.equal(rows[1].mhz, '—');
    assert.equal(rows[2].role, 'GND');
    assert.equal(rows[2].mhz, '124.850');
    assert.equal(rows[2].via, 'CTR');
});

check('a field with no record shows three em dashes and no APP row', () => {
    const rows = frequencyRows(null);
    assert.deepEqual(rows.map(row => row.role), ['CTR', 'TWR', 'GND']);
    assert.deepEqual(rows.map(row => row.mhz), ['—', '—', '—']);
    assert.equal(rows.some(row => row.via), false);
});

check('frequencyText is the same strip as one line', () => {
    assert.equal(
        frequencyText({ frequency: { CTR: 124.85, TWR: 118.1, GND: null } }),
        'CTR 124.850 · TWR 118.100 · GND 118.100 (via TWR)',
    );
    assert.equal(
        frequencyText({ frequency: { CTR: 124.85, TWR: null, GND: null } }),
        'CTR 124.850 · TWR — · GND 124.850 (via CTR)',
    );
});

check('the web ground view renders three roles, both fallbacks, no APP, and a narrow-safe bar', () => {
    const page = read('../public/ground-view.html');
    assert.match(page, /id="frequencies"/);
    const blockStart = page.indexOf('var freq = airport.frequency');
    const block = page.slice(blockStart, page.indexOf('note.textContent', blockStart));
    assert.ok(block.length > 0, 'ground view frequency block is missing');
    assert.match(block, /'CTR ' \+ mhz\('CTR'\)/);
    assert.match(block, /TWR ' \+ mhz\('TWR'\)/);
    assert.match(block, /GND ' \+ gnd/);
    assert.match(block, /gndVia = 'TWR'/);
    assert.match(block, /gndVia = 'CTR'/);
    assert.doesNotMatch(block, /APP|APPROACH/);
    assert.match(page, /#frequencies\s*\{[^}]*min-width:\s*0/);
    assert.match(page, /#frequencies\s*\{[^}]*max-width:\s*100%/);
    assert.match(page, /#frequencies\s*\{[^}]*overflow:\s*hidden/);
    assert.match(page, /#frequencies\s*\{[^}]*text-overflow:\s*ellipsis/);
    assert.match(page, /@media \(max-width: 760px\)[\s\S]*?#frequencies/);
});

check('the Windows emergency strip and ground header use only CTR, TWR and GND', () => {
    const shell = read('../desktop/src/shell.cpp');
    const pages = read('../desktop/src/pages.cpp');
    const shellBlock = shell.slice(shell.indexOf('std::wstring freqs = L"FREQUENCIES"'), shell.indexOf('const Rect freqRect'));
    assert.ok(shellBlock.length > 0, 'Windows emergency frequency block is missing');
    assert.match(shellBlock, /L"CTR"/);
    assert.match(shellBlock, /L"TWR"/);
    assert.match(shellBlock, /L"GND"/);
    assert.ok(shellBlock.includes('L" (via "'), 'Windows emergency strip lacks the via label');
    assert.match(shellBlock, /gndVia = L"TWR"/);
    assert.match(shellBlock, /gndVia = L"CTR"/);
    assert.doesNotMatch(shellBlock, /APP|APPROACH|freqApp/);
    const pagesStart = pages.indexOf('// 9.1.3: the same three-role frequency strip');
    const pagesBlock = pages.slice(pagesStart, pages.indexOf('y += 52.0f;', pagesStart));
    assert.ok(pagesBlock.length > 0, 'Windows ground view frequency block is missing');
    assert.match(pagesBlock, /"CTR "/);
    assert.match(pagesBlock, /TWR "/);
    assert.match(pagesBlock, /GND "/);
    assert.match(pagesBlock, /\(via TWR\)/);
    assert.match(pagesBlock, /\(via CTR\)/);
    assert.match(pagesBlock, /ui\.ellipsis/);
    assert.match(pagesBlock, /body\.w - 28\.0f/);
    assert.doesNotMatch(pagesBlock, /APP|APPROACH|freqApp/);
    assert.doesNotMatch(shell, /freqApp/);
    assert.doesNotMatch(pages, /freqApp/);
});

check('handoff cards, phrases and the Windows surface handoff use the fallback chain with no APP', () => {
    const main = read('../src/main.js');
    const phrases = read('../src/atcPhrases.js');
    const handoff = read('../src/handoffPanel.js');
    const app = read('../desktop/src/app.cpp');
    assert.match(main, /position === 'GND'[\s\S]{0,400}via TWR/);
    assert.match(main, /position === 'GND'[\s\S]{0,500}via CTR/);
    assert.match(phrases, /function groundFrequency[\s\S]{0,500}via TWR/);
    assert.match(phrases, /function groundFrequency[\s\S]{0,600}via CTR/);
    assert.match(handoff, /target\.role === 'GND'/);
    assert.match(handoff, /viaRole = 'TWR'/);
    assert.match(handoff, /viaRole = 'CTR'/);
    assert.match(handoff, /approach: \{ from: 'CTR'/);
    assert.match(app, /role == "GND"[\s\S]{0,500}via TWR/);
    assert.match(app, /role == "GND"[\s\S]{0,700}via CTR/);
    for (const [name, source] of [['main.js', main], ['atcPhrases.js', phrases], ['handoffPanel.js', handoff], ['app.cpp', app]]) {
        assert.doesNotMatch(source, /FREQ_APP|freqApp|frequency\[['"]APP['"]\]|"APP"\s*:/, `${name} still carries an APP frequency`);
    }
    assert.doesNotMatch(main, /'APP',\s*'Approach'|contact .* Approach on/);
    assert.doesNotMatch(phrases, /Approach on \{FREQ_APP\}|departure frequency \{FREQ_APP\}|roles: \['APPROACH'\]|APP: 'APPROACH'|APPROACH: 'Approach'/);
    assert.doesNotMatch(handoff, /\bAPP\b|APPROACH/);
    assert.doesNotMatch(app, /->app\b|hub->app|field->app/);
    const freqBlock = main.slice(main.indexOf('function frequencyFor'), main.indexOf('function towerFrequencyFor'));
    assert.doesNotMatch(freqBlock, /APP|Approach/);
    const contactBlock = app.slice(app.indexOf('std::string contactForField'), app.indexOf('std::string positionContact'));
    assert.doesNotMatch(contactBlock, /APP|Approach/);
    const gndBlock = app.slice(app.indexOf('std::string positionContact'), app.indexOf('using AirspacePolygon'));
    assert.doesNotMatch(gndBlock, /APP|Approach/);
});

check('the Windows ground fallback reads only CTR, TWR and GND from the layout frequency record', () => {
    const header = read('../desktop/src/layout_data.h');
    const parser = read('../desktop/src/layout_data.cpp');
    const pages = read('../desktop/src/pages.cpp');
    assert.match(header, /freqCtr/);
    assert.match(header, /freqTwr/);
    assert.match(header, /freqGnd/);
    assert.doesNotMatch(header, /freqApp/);
    assert.match(parser, /value\["frequency"\]/);
    assert.match(parser, /frequency\["CTR"\]/);
    assert.match(parser, /frequency\["TWR"\]/);
    assert.match(parser, /frequency\["GND"\]/);
    assert.doesNotMatch(parser, /frequency\["APP"\]|freqApp/);
    assert.match(pages, /layout->freqCtr/);
    assert.doesNotMatch(pages, /layout->freqApp/);
});

check('no APP or APPROACH frequency remains in any airport record or source', () => {
    for (const [code, info] of Object.entries(airportInfo)) {
        const freq = info.frequency || {};
        assert.equal(Object.prototype.hasOwnProperty.call(freq, 'APP'), false, `${code} still has APP`);
        assert.equal(Object.keys(freq).some(key => /APP/i.test(key)), false, `${code} has an approach key`);
    }
    const layoutsRaw = read('../public/assets/maps/airport-layouts.json');
    assert.doesNotMatch(layoutsRaw, /"APP"\s*:/);
    const layouts = JSON.parse(layoutsRaw);
    for (const [code, layout] of Object.entries(layouts.airports)) {
        if (!layout.frequency) continue;
        assert.equal(Object.prototype.hasOwnProperty.call(layout.frequency, 'APP'), false, `${code} layout still has APP`);
    }
    const radar = read('../desktop/src/radar.cpp');
    const table = radar.slice(radar.indexOf('const AirportPoint AIRPORTS[]'), radar.indexOf('struct Projection'));
    assert.ok(table.length > 0, 'Windows AIRPORTS table is missing');
    assert.doesNotMatch(table, /\bAPP\b|\.app\b/);
    const appHeader = read('../desktop/src/app.h');
    const airportStruct = appHeader.slice(appHeader.indexOf('struct AirportPoint'), appHeader.indexOf('const AirportPoint* airportTable'));
    assert.ok(airportStruct.length > 0, 'AirportPoint struct is missing');
    assert.doesNotMatch(airportStruct, /\bapp\b/);
    const emergencyMode = read('../src/emergencyMode.js');
    assert.doesNotMatch(emergencyMode, /freq\.APP|freqApp|FREQ_APP/);
    const emergency = read('../src/emergency.js');
    assert.doesNotMatch(emergency, /FREQ_APP|freq\.APP|frequency\.APP|Approach frequency/);
});

check('the web, the layout JSON and the Windows table carry the same CTR, TWR and GND', () => {
    const layouts = JSON.parse(read('../public/assets/maps/airport-layouts.json'));
    const radar = read('../desktop/src/radar.cpp');
    const table = radar.slice(radar.indexOf('const AirportPoint AIRPORTS[]'), radar.indexOf('struct Projection'));
    const windows = new Map();
    for (const line of table.split('\n')) {
        const match = line.match(/^\s*\{"([A-Z]{4})",\s*"[^"]*",\s*([^}]+)\}/);
        if (!match) continue;
        const values = match[2].split(',').map(value => Number(value.trim().replace(/f$/, '')));
        assert.ok(values.length <= 5, `${match[1]} has more than x, y, TWR, GND and CTR`);
        const [, , twr = -1, gnd = -1, ctr = -1] = values;
        windows.set(match[1], { twr, gnd, ctr });
    }
    const expected = (value) => {
        const mhz = Number(value);
        return Number.isFinite(mhz) && mhz > 0 ? mhz : -1;
    };
    for (const [code, info] of Object.entries(airportInfo)) {
        const freq = info.frequency || {};
        const layout = layouts.airports[code];
        assert.ok(layout, `${code} missing from airport-layouts.json`);
        assert.deepEqual(layout.frequency, freq, `${code} layout frequency drift`);
        const win = windows.get(code);
        // IBAR is chart-only: it has no GroundOffsets point, so the Windows
        // scope table has no row for it. The web ground view still shows it.
        if (!win) continue;
        assert.equal(win.twr, expected(freq.TWR), `${code} Windows TWR drift`);
        assert.equal(win.gnd, expected(freq.GND), `${code} Windows GND drift`);
        assert.equal(win.ctr, expected(freq.CTR), `${code} Windows CTR drift`);
    }
    assert.ok(windows.has('ITRC') && !windows.has('IBAR'), 'Windows table no longer matches the scope station list');
});

console.log(`\n${passed} checks passed`);
