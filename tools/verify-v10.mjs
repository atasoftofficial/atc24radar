import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// ATASOFT v10.0.0 verification: automatic squawks, command bar counters and
// posture chips, airport overview, HDG vector maths, landing tails, replay
// retention, .php redirect fix and version metadata.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { createAutoSquawkAssigner, isAutoSquawk, normaliseSquawk } from '../src/squawkAssign.js';
import { countTraffic, countControllers, stationPosture, atisState, formatFrequency, centreCodeFor } from '../src/topbar.js';
import { postureBadgeModel } from '../src/postureBadge.js';
import { safePhotoSrc, photoLoadOutcome, photoPlaceholderText, nextPhotoToken, photoRequestIsCurrent } from '../src/photoFrame.js';
import { clampPanelPosition } from '../src/panelDock.js';
import { findAirportMatch, findAirportMatches, airportOverview } from '../src/airportPanel.js';
import { vectorTo, formatBearing, formatEta, hdgReadoutText } from '../src/vectorTool.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let checks = 0;
let failures = 0;
function check(name, condition) {
    checks++;
    if (condition) return;
    failures++;
    console.log(`FAIL ${name}`);
}

// --- Version metadata ---
check('version.php is 10.0.0', /ATASOFT_VERSION', '10\.0\.0'/.test(read('inc/version.php')));
check('package.json is 10.0.0', JSON.parse(read('package.json')).version === '10.0.0');
check('desktop common.h is 10.0.0', read('desktop/src/common.h').includes('APP_VERSION_A = "10.0.0"'));
check('desktop app.rc is 10.0.0', read('desktop/src/app.rc').includes('"FileVersion", "10.0.0"'));
check('update notes carry 10.0.0', read('inc/updates.php').includes("'version' => '10.0.0'"));
check('CHANGELOG prepares 10.0.0', read('CHANGELOG.md').includes('## 10.0.0'));

// --- Auto squawk ---
{
    let seed = 0;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const assigner = createAutoSquawkAssigner(random);
    const map = {
        'A-1': { callsign: 'A-1', squawk: '' },
        'B-2': { callsign: 'B-2', squawk: '4321' },
        'C-3': { callsign: 'C-3', squawk: '7700' },
    };
    assigner.assign(map);
    check('auto squawk assigned', isAutoSquawk(map['A-1'].squawk));
    check('feed code kept', map['B-2'].squawk === '4321');
    check('emergency code kept', map['C-3'].squawk === '7700');
    check('auto squawk not 7-leading', !map['A-1'].squawk.startsWith('7'));
    check('auto squawk differs from taken codes', map['A-1'].squawk !== '4321' && map['A-1'].squawk !== '7700');
    // A later aircraft bringing in the same code as an earlier auto code wins;
    // the auto aircraft is re-coded instead of duplicating it.
    const firstCode = map['A-1'].squawk;
    map['E-5'] = { callsign: 'E-5', squawk: firstCode };
    assigner.assign(map);
    check('feed squawk beats an older auto code', map['E-5'].squawk === firstCode && map['A-1'].squawk !== firstCode && isAutoSquawk(map['A-1'].squawk));
    check('auto codes stay unique after the conflict', new Set([map['A-1'].squawk, map['B-2'].squawk, map['C-3'].squawk, map['E-5'].squawk]).size === 4);
    delete map['E-5'];
    assigner.assign(map);
    const first = map['A-1'].squawk;
    assigner.assign(map);
    check('auto squawk is stable across polls', map['A-1'].squawk === first);
    map['D-4'] = { callsign: 'D-4' };
    assigner.assign(map);
    check('new aircraft gets a unique code', isAutoSquawk(map['D-4'].squawk) && map['D-4'].squawk !== first);
    delete map['A-1'];
    assigner.assign(map);
    check('code released when aircraft leaves', !assigner.has('A-1'));
    const many = {};
    for (let i = 0; i < 400; i++) many[`T-${i}`] = { callsign: `T-${i}` };
    createAutoSquawkAssigner(random).assign(many);
    const codes = Object.values(many).map((ac) => ac.squawk);
    check('400 aircraft all unique', new Set(codes).size === 400);
    check('400 aircraft all valid', codes.every(isAutoSquawk));
    check('normaliseSquawk takes digits only', normaliseSquawk('0 123') === '0123' && normaliseSquawk('12') === '');
    check('isAutoSquawk rejects 7 and 1', !isAutoSquawk('7000') && !isAutoSquawk('1234') && isAutoSquawk('2345'));
}

// --- Top bar counters and posture ---
{
    check('counter counts total and airborne/ground', (() => {
        const c = countTraffic({ a: { isOnGround: false }, b: { isTaxiing: true }, c: { squawk: '7700' } });
        return c.total === 3 && c.airborne === 2 && c.ground === 1 && c.emergency === undefined;
    })());
    const controllers = [
        { airport: 'ITKO', position: 'TWR', holder: 'Alice' },
        { airport: 'ITCC', position: 'CTR', holder: 'Bob' },
        { airport: 'IRFD', position: 'GND', holder: 'Cara' },
        { airport: 'ITKO', position: 'GND', holder: 'Dan' },
    ];
    const ctrl = countControllers(controllers);
    check('controller counter counts holders', ctrl.total === 4);
    const posture = stationPosture('ITKO', controllers, { TWR: 118.8, GND: 118.225, CTR: 132.3 });
    const byKey = Object.fromEntries(posture.map((p) => [p.key, p]));
    check('C posture follows the centre code', byKey.CTR.online && byKey.CTR.holders.includes('Bob'));
    check('T posture is online at ITKO', byKey.TWR.online && byKey.TWR.holders.includes('Alice'));
    check('G posture is online at ITKO', byKey.GND.online && byKey.GND.holders.includes('Dan'));
    check('posture carries the frequency', byKey.TWR.frequency === 118.8);
    const towerOnly = Object.fromEntries(stationPosture('ITKO', [{ airport: 'ITKO', position: 'TWR', holder: 'Alice' }], {}).map((p) => [p.key, p]));
    check('a tower controller does not light C or G', towerOnly.TWR.online && !towerOnly.CTR.online && !towerOnly.GND.online);
    const centreOnCentreCode = Object.fromEntries(stationPosture('ITKO', [{ airport: 'ITCC', position: 'CTR', holder: 'Bob' }], {}).map((p) => [p.key, p]));
    check('a centre controller on ITCC lights only C', centreOnCentreCode.CTR.online && !centreOnCentreCode.TWR.online && !centreOnCentreCode.GND.online);
    const groundOnly = Object.fromEntries(stationPosture('ITKO', [{ airport: 'ITKO', position: 'GND', holder: 'Cara' }], {}).map((p) => [p.key, p]));
    check('a ground controller lights only G', groundOnly.GND.online && !groundOnly.CTR.online && !groundOnly.TWR.online);
    const empty = Object.fromEntries(stationPosture('IRFD', [], {}).map((p) => [p.key, p]));
    check('offline station chips are offline', !empty.CTR.online && !empty.TWR.online && !empty.GND.online);
    check('ATIS state parses letter and text', (() => {
        const a = atisState({ letter: 'i', editor: 'x', lines: ['A', 'B'] });
        return a.letter === 'I' && a.text === 'A\nB';
    })());
    check('frequency shows three decimals', formatFrequency(118.8) === '118.800' && formatFrequency(0) === '');
    check('centre code helper', centreCodeFor('ITKO') === 'ITCC' && centreCodeFor('ITCC') === '');
}

// --- Airport overview ---
{
    check('airport lookup by ICAO', findAirportMatch('ITKO') === 'ITKO');
    check('airport lookup by name', findAirportMatch('Tokyo') === 'ITKO');
    check('airport lookup by RJTT alias', findAirportMatch('RJTT') === 'ITKO');
    check('airport lookup by full name', findAirportMatch('Greater Rockford') === 'IRFD');
    check('unknown airport has no match', findAirportMatch('ZZZZ') === '');
    check('multiple matches are ranked', findAirportMatches('Tok', 10).length >= 1);
    const overview = airportOverview('ITKO', {
        atis: { airport: 'ITKO', letter: 'J', editor: 'tester', content: 'DEP RWY 13 ARR RWY 20 Q1013' },
        controllers: [{ airport: 'ITKO', position: 'TWR', holder: 'Alice' }],
    });
    check('overview returns ICAO and full name', overview && overview.icao === 'ITKO' && overview.fullName === 'Tokyo Intl.');
    check('overview lists every runway with headings', overview.runways.length === 4 && overview.runways.some((r) => r.name === '13' && r.heading === 128));
    check('overview lists frequencies', overview.frequencies.some((f) => f.key === 'TWR' && f.mhz === '118.800'));
    check('overview carries the airspace', overview.airspace.some((a) => a.key === 'CTR' && a.code === 'ITCC'));
    check('overview parses active runways from ATIS', overview.activeRunways.departure.includes('13') && overview.activeRunways.arrival.includes('20'));
    check('overview shows ATIS letter and text', overview.atis.letter === 'J' && overview.atis.text.includes('DEP RWY 13'));
    check('overview lists online controllers', overview.online.length === 1 && overview.online[0].holder === 'Alice');
    check('unknown airport overview is null', airportOverview('ZZZZ', {}) === null);
}

// --- Map posture badge model (behaviour) ---
{
    const controllers = [
        { airport: 'ITKO', position: 'TWR', holder: 'Alice' },
        { airport: 'ITCC', position: 'CTR', holder: 'Bob' },
        { airport: 'ITKO', position: 'GND', holder: 'Dan' },
        { airport: 'IRFD', position: 'TWR', holder: 'Other' },
        { airport: 'ITCC', position: 'GND', holder: 'WrongField' },
    ];
    const freqs = { CTR: 132.3, TWR: 118.8, GND: 118.225 };
    const m = postureBadgeModel('ITKO', controllers, freqs, { airport: 'ITKO', letter: 'j', editor: 'Eve', content: 'DEP RWY 13\nARR RWY 20' }, 'K');
    const byKey = Object.fromEntries(m.posture.map((p) => [p.key, p]));
    check('badge: C/T/G match the field and centre only', byKey.CTR.online && byKey.CTR.holders.join() === 'Bob' && byKey.TWR.online && byKey.TWR.holders.join() === 'Alice' && byKey.GND.online && byKey.GND.holders.join() === 'Dan');
    check('badge: TWR/GND at another code (IRFD, ITCC) never light T or G', !byKey.TWR.holders.includes('Other') && !byKey.GND.holders.includes('WrongField'));
    check('badge: one contiguous group of four slots C, T, G, ATIS', m.slots.map((s) => s.key).join(',') === 'CTR,TWR,GND,ATIS' && m.slots.map((s) => s.letter).join('') === 'CTGJ' && m.slots.every((s) => s.online));
    check('badge: published ATIS entry wins over the fallback letter', m.atis.letter === 'J' && m.slots[3].letter === 'J');
    check('badge: popover lists holders, frequencies, ATIS and first line', m.headText === 'ITKO · POSITION STATUS' && m.lines.some((l) => l.text === 'Tower · Alice · 118.800 MHz') && m.lines.some((l) => l.text === 'Ground · Dan · 118.225 MHz') && m.lines.some((l) => l.text === 'Center · Bob · 132.300 MHz') && m.lines.some((l) => l.text === 'ATIS J · Eve') && m.lines.some((l) => l.text === 'DEP RWY 13'));
    check('badge: aria label names every position and ATIS', m.ariaLabel.includes('Center Bob') && m.ariaLabel.includes('Tower Alice') && m.ariaLabel.includes('Ground Dan') && m.ariaLabel.includes('ATIS J'));
    const centreField = postureBadgeModel('ITKO', [{ airport: 'ITKO', position: 'CTR', holder: 'X' }, { airport: 'ITCC', position: 'TWR', holder: 'Y' }], {});
    check('badge: CTR on the field code lights only C, TWR on ITCC lights nothing', centreField.posture[0].online && !centreField.posture[1].online && centreField.posture[1].holders.length === 0 && !centreField.posture[2].online);
    const wrongFieldAtis = postureBadgeModel('IRFD', [], {}, { airport: 'ITKO', letter: 'A', content: 'WRONG FIELD' }, 'M');
    check('badge: another field ATIS entry is rejected, fallback letter used', wrongFieldAtis.atis.letter === 'M' && wrongFieldAtis.slots[3].letter === 'M' && wrongFieldAtis.atis.text === '' && !wrongFieldAtis.lines.some((l) => l.text.includes('WRONG FIELD')));
    const noAtis = postureBadgeModel('IRFD', [], {}, null, '');
    check('badge: offline station with no ATIS shows four offline slots', noAtis.slots.length === 4 && noAtis.slots.every((s) => !s.online) && noAtis.slots[3].letter === '–' && noAtis.lines.some((l) => l.text === 'Center · OFFLINE') && noAtis.lines.some((l) => l.text === 'ATIS · unavailable'));
    const badLetter = postureBadgeModel('IRFD', [], {}, { airport: 'IRFD', letter: '1', content: '' }, '');
    check('badge: a non-letter ATIS value is not shown as a letter', badLetter.atis.letter === '' && badLetter.slots[3].online === false);
}

// --- Photo frame states (behaviour) ---
{
    check('photo: accepts http(s) and same-origin paths', safePhotoSrc('https://upload.wikimedia.org/a.jpg') === 'https://upload.wikimedia.org/a.jpg' && safePhotoSrc('/public/assets/x.png') === '/public/assets/x.png');
    check('photo: rejects javascript, data and protocol-relative URLs', safePhotoSrc('javascript:alert(1)') === '' && safePhotoSrc('data:image/png;base64,AA') === '' && safePhotoSrc('//evil.example/x.png') === '');
    check('photo: pending image keeps the frame hidden', photoLoadOutcome({ complete: false, naturalWidth: 0 }) === 'pending');
    check('photo: decoded image reveals the frame', photoLoadOutcome({ complete: true, naturalWidth: 640 }) === 'ready');
    check('photo: broken image falls back to the placeholder', photoLoadOutcome({ complete: true, naturalWidth: 0 }) === 'failed');
    check('photo: placeholder label is a clean type code', photoPlaceholderText(' b789<script>') === 'B789SCRIPT' && photoPlaceholderText('') === 'AIRCRAFT');
    check('photo: token increases and only the active request is current', nextPhotoToken(0) === 1 && nextPhotoToken('4') === 5 && nextPhotoToken('bad') === 1 && photoRequestIsCurrent('5', 5) && !photoRequestIsCurrent('6', 5) && !photoRequestIsCurrent(0, 0));
    check('photo: slow photo for aircraft A is rejected after B starts', (() => {
        const frame = { token: nextPhotoToken(0) };
        const tokenA = frame.token;
        const tokenB = nextPhotoToken(frame.token);
        frame.token = tokenB;
        return !photoRequestIsCurrent(frame.token, tokenA) && photoRequestIsCurrent(frame.token, tokenB);
    })());
}

// --- Aircraft panel clamp maths (behaviour) ---
{
    const view = { width: 372, height: 667, vw: 1163, vh: 926, margin: 8 };
    check('panel clamp: a spot inside the viewport stays put', JSON.stringify(clampPanelPosition({ ...view, left: 239, top: 245 })) === JSON.stringify({ left: 239, top: 245 }));
    check('panel clamp: negative coordinates snap to the margin', JSON.stringify(clampPanelPosition({ ...view, left: -300, top: -90 })) === JSON.stringify({ left: 8, top: 8 }));
    check('panel clamp: far right / bottom stay fully on screen', JSON.stringify(clampPanelPosition({ ...view, left: 5000, top: 5000 })) === JSON.stringify({ left: 783, top: 251 }));
    check('panel clamp: tiny viewport never returns a negative spot', (() => {
        const c = clampPanelPosition({ width: 372, height: 667, vw: 320, vh: 480, left: 100, top: 100, margin: 8 });
        return c.left === 8 && c.top === 8;
    })());
    check('panel click without movement never detaches (code path)', (() => {
        const dock = read('src/panelDock.js');
        return dock.includes('if (Math.abs(e.clientX - drag.startX) <= 2 && Math.abs(e.clientY - drag.startY) <= 2) return;') && dock.includes('drag = { startX: e.clientX, startY: e.clientY, rectLeft: rect.left');
    })());
}

// --- HDG vector maths ---
{
    const v = vectorTo({ position: { x: 0, y: 0 }, heading: 90, speed: 120 }, { x: 0, y: 1 }, 1);
    check('bearing is measured from north', Math.round(v.bearing) === 180);
    check('distance is in NM', Math.abs(v.distance - 1) < 1e-9);
    check('turn direction is right', v.turn === 'RIGHT');
    check('time to point uses ground speed', Math.abs(v.etaSeconds - 30) < 1e-6);
    check('bearing pads to three digits', formatBearing(4) === '004' && formatBearing(359.6) === '000');
    check('ETA formats m:ss', formatEta(75) === '1:15' && formatEta(0) === '');
    check('readout includes heading, distance and time', hdgReadoutText(v).includes('HDG RIGHT 180°') && hdgReadoutText(v).includes('1.0NM') && hdgReadoutText(v).includes('0:30'));
    const aligned = vectorTo({ position: { x: 0, y: 0 }, heading: 180 }, { x: 0, y: 1 }, 1);
    check('within 4 degrees there is no turn word', aligned.turn === '');
    check('missing target returns null', vectorTo({ position: { x: 0, y: 0 } }, null, 1) === null);
}

// --- Wiring ---
{
    const main = radarSourceText();
    const index = read('index.php');
    const topbar = read('src/topbar.js');
    const dock = read('src/panelDock.js');
    const badge = read('src/postureBadge.js');
    const telemetry = read('src/aircraftTelemetry.js');
    const hover = read('src/mapHover.js');
    check('main imports the auto squawk assigner', /from '\.\/squawkAssign\.js\?v=[0-9]+'/.test(main));
    check('main assigns squawks in fetchData', main.includes('autoSquawkAssigner.assign(enrichedAircraftMap)'));
    check('data block prints the squawk', main.includes('class="label-squawk"') && main.includes('SQ ${atcText(squawkText)}'));
    check('landed aircraft no longer retire their trail', !/Landed \/ on ground - the flight is over\. The drawn track stays/.test(main));
    check('main imports the top bar and airport panel', main.includes("from './topbar.js?v=") && /from '\.\/topbar\.js\?v=\d+'/.test(main) && /from '\.\/airportPanel\.js\?v=\d+'/.test(main));
    check('the redesigned console sheet is loaded last', index.lastIndexOf('public/style-v10-redesign.css') > index.lastIndexOf('public/style-ops.css'));
    const redesign = read('public/style-v10-redesign.css');
    check('aircraft panel is docked right at a fixed width', /html body #info-overlay \{[\s\S]*?right: 0 !important;[\s\S]*?width: 372px !important;/.test(redesign));
    check('airport overview CSS has one owner (no duplicate apt block in redesign sheet)', !redesign.includes('body .apt-card') && read('public/style-v10.css').includes('.apt-card'));
    check('no dead --ap-right/--ap-bottom vars remain', !redesign.includes('--ap-right') && !redesign.includes('--ap-bottom'));
    check('aircraft panel is draggable, remembers its spot and is clamped', dock.includes('export function setupAircraftPanelDock(') && dock.includes("AIRCRAFT_PANEL_POS_KEY = 'atasoft_aircraft_panel_pos_v1'") && dock.includes('export function clampAircraftPanelPos(') && dock.includes('storage.setItem(AIRCRAFT_PANEL_POS_KEY') && main.includes("from './panelDock.js") && main.includes('if (overlay.id === \'info-overlay\') setupAircraftPanelDock(overlay);') && redesign.includes('#info-overlay.is-detached'));
    check('aircraft panel header shows a logo or monogram placeholder', main.includes('airline-logo-mono') && redesign.includes('#info-overlay .airline-logo-mono'));
    check('aircraft panel carries frequency and trail telemetry', telemetry.includes('export function telemetryModel(') && telemetry.includes('HISTORY TRAIL') && main.includes("from './aircraftTelemetry.js") && main.includes('renderAircraftTelemetry(id, info);') && index.includes('id="aircraft-telemetry"') && redesign.includes('.ac-telemetry-cell'));
    check('map hover preview exists', hover.includes('export function initAircraftHoverPreview(') && hover.includes('map-hover-preview') && main.includes("from './mapHover.js") && redesign.includes('.map-hover-preview'));
    check('photo frame guards late callbacks with an ownership token', main.includes('const isCurrentRequest = () => photoBox.querySelector(\'img\') === photoImg') && main.includes('photoRequestIsCurrent(photoBox.dataset.photoToken, frameToken)') && main.includes("photoBox.dataset.photoToken = String(nextPhotoToken("));
    // Turn 25: the secondary buttons live in #top-tools-panel (single 46 px bar);
    // the panel stays hidden until TOOLS is pressed.
    check('tools panel holds secondary buttons until TOOLS is pressed', topbar.includes("toolsPanel.id = 'top-tools-panel'") && topbar.includes('if (isSecondary) toolsPanel.appendChild(child);') && redesign.includes('#top-tools-panel { position: absolute;') && redesign.includes('display: none; flex-wrap: wrap;') && redesign.includes('#top-shell.top-tools-open #top-tools-panel { display: flex;') && redesign.includes('--v10-bar-h: 46px'));
    check('top bar builds the TOOLS button and publishes the shell height', topbar.includes("moreBtn.id = 'top-more'") && topbar.includes("'--v10-shell-h'"));
    check('opening TOOLS syncs the fold toggle state and the panel has close paths', /const setToolsOpen = \(open\) => \{[\s\S]*?if \(open\) setOpen\(true, false\);/.test(topbar) && topbar.includes("event.key === 'Escape'") && topbar.includes("target.closest('button, a, .menu-button')") && topbar.includes("'pointerdown'"));
    check('selecting an aircraft never locks the camera', main.includes('followSelectedAircraft = true') === false);
    check('generic overlay drag skips the aircraft panel (own dock handler)', main.includes("if (overlay.id === 'info-overlay') return;"));
    check('C/T/G + ATIS badge is drawn on the map over the field', main.includes('function renderMapPostureBadge(') && main.includes('renderMapPostureBadge(layer, NS, u);') && redesign.includes('.map-posture-badge'));
    check('map badge uses the pure posture model', badge.includes('export function postureBadgeModel(') && main.includes('postureBadgeModel(station, atcData, freq, atisEntry, currentAtisCode)') && main.includes("from './postureBadge.js"));
    check('map badge draws a UTF-8 tower glyph above four separate boxes', badge.includes("glyph.classList.add('mp-tower-glyph')") && badge.includes("\\u{1F5FC}") && badge.includes("box.classList.add('mp-box')") && badge.includes("t.classList.add('mp-letter')") && badge.includes("g.classList.add('mp-separate')") && redesign.includes('.mp-tower-pin') && redesign.includes('.mp-tower-glyph') && redesign.includes('.mp-box') && redesign.includes('.mp-seg.mp-blue.is-on') && !/\.mp-letter\s*\{[^}]*font-size/.test(redesign));
    check('web frequencies list CTR/TWR/GND only, with regional sibling towers', (() => { const api = read('src/airportPanel.js'); return api.includes('export function towerFieldsFor(') && api.includes('FREQ_ORDER = [\'CTR\', \'TWR\', \'GND\']') && api.includes('ChartsLinkPath') && !api.includes("'Delivery'"); })());
    check('map posture badge sits above the airport', badge.includes('field.y - 24 * u - totalH') && main.includes('renderMapPostureBadge(layer, NS, u);'));
    check('photo frame reveals on load and swaps to a placeholder on error', main.includes('photoLoadOutcome(') && main.includes("photoImg.addEventListener('error', fail, { once: true })") && main.includes('renderAircraftSilhouette(photoBox, typeLabel)') && redesign.includes('.aircraft-photo-fallback'));
    check('search opens the airport overview first', main.includes('const airportCode = findAirportMatch(query);') && main.includes('openAirportOverview(airportCode);'));
    check('top bar is initialised with live hooks', main.includes('window.ATASOFT_TOPBAR = initTopbar({'));
    check('HDG tool reuses one layer and runs per frame', main.includes('function scheduleHdgFrame()') && main.includes('hdgReadoutText(vector)'));
    check('index loads the v10 sheet', index.includes('public/style-v10.css'));
    check('index has the fold-out shell and toggle', index.includes('id="top-shell"') && index.includes('id="top-menu-toggle"'));
    check('index has the centred brand and three counters', index.includes('id="top-brand"') && index.includes('id="counter-aircraft"') && index.includes('id="counter-controllers"') && index.includes('id="counter-maintenance"'));
    check('single posture surface: no top-bar chip DOM, only an accessible summary', index.includes('id="top-posture-summary"') && !index.includes('top-posture-cells') && !topbar.includes('buildPostureCells') && !topbar.includes('top-posture-cells') && !read('public/style-v10.css').includes('.posture-cell') && !redesign.includes('.posture-cell'));
    check('single posture surface: map badge is the only renderer', !main.includes('function buildPostureCells') && (main.match(/function renderMapPostureBadge\(/g) || []).length === 1 && (badge.match(/function renderMapPostureBadge\(/g) || []).length === 1 && topbar.includes("getElementById('top-posture-summary')"));
    check('top bar listens for the window feed event', topbar.includes("window.addEventListener('atasoft:feed'"));
    check('top bar persists the fold state', topbar.includes("localStorage.setItem(MENU_KEY"));
    const css = read('public/style-v10.css');
    check('v10 sheet folds the bar', css.includes('#top-shell.menu-collapsed #top-bar'));
    check('toast anchors stay owned by toastPlacement (no !important top/right override)', !/html body #scope-toasts \{[^}]*(top|right)\s*:/s.test(redesign) && read('src/toastPlacement.js').includes('scope-toasts--${name}') && read('public/style.css').includes('.scope-toasts--bottom-left'));
    check('no dead mpp-atis rule or old selected check remains', !redesign.includes('.mpp-atis') && !main.includes('station === selected'));
    check('v10 sheet respects reduced motion', css.includes('prefers-reduced-motion'));
    const desktopTraffic = read('desktop/src/traffic.cpp');
    const desktopRadar = cppSource('radar');
    check('Windows assigns auto squawks', desktopTraffic.includes('void assignAutoSquawks(') && read('desktop/src/shell.cpp').includes('assignAutoSquawks(renderSnapshot->aircraft, autoSquawks)'));
    check('Windows data block prints the squawk', desktopRadar.includes('entry.line3 += L" SQ "'));
}

// --- Secure tunnel ---
{
    const tunnel = read('api-tunnel.php');
    const chatEndpoint = read('inc/auth/chat-endpoint.php');
    check('tunnel requires the session API', tunnel.includes('atasoft_auth_require_api()'));
    check('tunnel delegates to the one shared chat endpoint', tunnel.includes('atasoft_auth_chat_endpoint($scope, $channel, $jsonBody)') && read('api-chat.php').includes('atasoft_auth_chat_endpoint()'));
    check('shared chat endpoint keeps CSRF, claim check and store in one place', chatEndpoint.includes('atasoft_auth_require_csrf($auth)') && chatEndpoint.includes('atasoft_auth_chat_post($user, $scope, $text)') && chatEndpoint.includes('atasoft_auth_chat_messages($user, $scope, $after)') && chatEndpoint.includes('atasoft_auth_prune_chat()'));
    check('tunnel accepts only the two chat channels', tunnel.includes("$channel !== 'chat-global' && $channel !== 'chat-local'") && !tunnel.includes('tunnel_append') && !tunnel.includes('storage/tunnel'));
    check('tunnel no longer copies chat rules', !tunnel.includes('atasoft_auth_require_csrf') && !tunnel.includes('atasoft_auth_chat_post') && !tunnel.includes('rate_limited'));
    check('tunnel has no private channel branch left', !tunnel.includes('atasoft_tunnel_read') && !tunnel.includes('atasoft_tunnel_append'));
    const client = read('desktop/src/client.cpp');
    check('Windows polls chat over the tunnel', client.includes('/api-tunnel.php?channel='));
    check('Windows posts chat over the tunnel', client.includes('httpPost(url(L"/api-tunnel.php"), payload'));
    check('/api/tunnel rewrite exists', read('.htaccess').includes('RewriteRule ^api/tunnel/?$ api-tunnel.php [L,QSA]'));
    check('dev router serves /api/tunnel', read('tools/dev-router.php').includes("'api/tunnel' => 'api-tunnel.php'"));
}

// --- Replay retention, redirect and status fixes ---
{
    const store = read('inc/replay-store.php');
    check('replay retention is 24 hours', store.includes('ATASOFT_REPLAY_RETENTION_SECONDS = 86400'));
    const htaccess = read('.htaccess');
    check('.php redirect uses the RewriteRule capture', htaccess.includes('RewriteRule ^(.+?)\\.php$ /$1 [R=301,L,QSA]'));
    check('.php redirect never captures index.php', htaccess.includes('!^/(admin|replay|atis|index)\\.php$'));
    check('no legacy %1 redirect remains', !htaccess.includes('RewriteRule ^ /%1 [R=301,L,QSA]'));
    check('status index keeps its clean URL', /RewriteRule \^ \/status\/ \[R=301,L,QSA\]/.test(htaccess));
    check('api-status has an explicit rewrite', htaccess.includes('RewriteRule ^api-status/?$ api-status.php [L,QSA]'));
    check('verify-v618 contract still holds', /THE_REQUEST.*\\.php/.test(htaccess) && /\{HTTP_ACCEPT\} text\/html/.test(htaccess));
}

if (failures) {
    console.log(`FAIL (${failures} of ${checks} checks failed)`);
    process.exit(1);
}
console.log(`PASS (${checks} checks)`);
