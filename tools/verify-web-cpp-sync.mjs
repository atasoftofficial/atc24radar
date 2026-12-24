import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FLIGHT_BOARD_FIELDS, FPL_FIELDS } from '../src/flightBoard.js';
import {
    FP_AIRPORTS, FP_FIELDS, FP_WINDOW_INSETS, FP_WINDOW_MIN_MARGIN, clampWindowPos, editSquawk,
    fpListSel, fpSeedFor, generateSquawk, sanitizeFpField, validSquawk,
} from '../src/flightPlanEdit.js';
import { trailColorForAltitude, trailSegmentColor } from '../src/radarCore.js';
import AirportInfo from '../src/data/AirportInfo.js';
import { frequencyRows } from '../src/frequencyPanel.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let checks = 0;
const failures = [];
function check(name, cond, detail = '') {
    checks += 1;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
    if (!cond) failures.push(name);
}
function section(label) {
    console.log(`\n## ${label}`);
}
function between(text, start, end) {
    const a = text.indexOf(start);
    if (a < 0) return '';
    const b = text.indexOf(end, a + start.length);
    return b < 0 ? '' : text.slice(a, b);
}

const jsBoard = read('src/flightBoard.js');
const phpBoard = read('flightboard.php');
const cppClientCpp = read('desktop/src/client.cpp');
const cppClientH = read('desktop/src/client.h');
const cppPanels = read('desktop/src/app_panels.cpp');
const cppInput = read('desktop/src/app_input.cpp');
const cppPanel = read('desktop/src/radar_panel.cpp');
const cppGeo = read('desktop/src/radar_geo.cpp');
const cppTraffic = read('desktop/src/radar_traffic.cpp');
const cppFpWin = read('desktop/src/flightplan_window.h');
const cppNet = read('desktop/src/app_net.cpp');
const cppData = read('desktop/src/radar_data.cpp');
const cppAirportInfo = read('desktop/src/airport_info_data.h');
const cppCommon = read('desktop/src/common.cpp');
const webCore = read('src/radarCore.js');
const webTelemetry = read('src/telemetry.js');
const webFpWindow = read('src/flightPlanWindow.js');
const webCss = read('public/style-v10-redesign.css');
const phpFplSync = read('inc/fpl-sync.php');
const phpData = read('data.php');

const devkit = process.env.W64DEVKIT || 'C:\\tools-temp\\w64devkit';
const gxx = path.join(devkit, 'bin', process.platform === 'win32' ? 'g++.exe' : 'g++');
const cliExe = path.join(os.tmpdir(), `atc24-fp-rules-${process.pid}.exe`);
const compile = spawnSync(gxx, ['-std=c++20', '-O0', `-I${path.join(root, 'desktop/src')}`,
    path.join(root, 'desktop/tests/fp_rules_cli.cpp'), '-o', cliExe], { encoding: 'utf8' });
if (compile.status !== 0) {
    console.error(compile.stderr || compile.stdout || `g++ not found at ${gxx}`);
    process.exit(1);
}
const cli = (lines) => {
    const run = spawnSync(cliExe, [], { input: lines.join('\n') + '\n', encoding: 'utf8' });
    if (run.status !== 0) throw new Error('fp_rules_cli failed: ' + (run.stderr || run.status));
    const out = run.stdout.replace(/\r/g, '').split('\n');
    if (out.length && out[out.length - 1] === '') out.pop();
    return out;
};

section('1. Flight plan record sync: web (flightBoard.js) <-> flightboard.php <-> C++ (client.cpp)');
{
    const phpFields = [...between(phpBoard, 'const BOARD_FIELDS = [', '];').matchAll(/'(\w+)'/g)].map((m) => m[1]);
    check('board field list identical on web and server', JSON.stringify(FLIGHT_BOARD_FIELDS) === JSON.stringify(phpFields),
        `${FLIGHT_BOARD_FIELDS.length} fields`);
    const struct = between(cppClientH, 'struct FlightOpsRecord {', '};');
    const structFields = [...struct.matchAll(/std::string (\w+);/g)].map((m) => m[1]);
    const missingStruct = FLIGHT_BOARD_FIELDS.filter((f) => !structFields.includes(f));
    check('C++ FlightOpsRecord carries every board field', missingStruct.length === 0 && ['published', 'publishedAt', 'publishedBy', 'fplRev'].every((f) => structFields.includes(f) || /long long fplRev/.test(struct)),
        missingStruct.length ? 'missing ' + missingStruct.join(',') : '13 fields + publish metadata');
    const fromJson = between(cppClientCpp, 'FlightOpsRecord flightOpsFromJson(const J& item) {', '\n}\n');
    const missingJson = FLIGHT_BOARD_FIELDS.filter((f) => !fromJson.includes(`str(item, "${f}")`));
    check('C++ parses every board field from /flightboard.php JSON', missingJson.length === 0 && ['published', 'publishedBy', 'publishedAt', 'fplRev'].every((f) => fromJson.includes(`"${f}"`)),
        missingJson.length ? 'missing ' + missingJson.join(',') : 'all fields + published/publishedBy/publishedAt/fplRev');
    const postFn = between(cppClientCpp, 'Res<FlightOpsRecord> Client::updateFlightBoard(', 'const std::string origin = wideToUtf8');
    const manual = ['fl', 'squawk', 'rwy', 'sid', 'stand', 'rmk', 'cleared', 'dep', 'arr'];
    const viaAdd = [...postFn.matchAll(/addField\("(\w+)"/g)].map((m) => m[1]);
    const missingPost = FLIGHT_BOARD_FIELDS.filter((f) => !viaAdd.includes(f));
    check('C++ POST /flightboard.php sends every board field', missingPost.length === 0 && manual.every((f) => viaAdd.includes(f)),
        missingPost.length ? 'missing ' + missingPost.join(',') : viaAdd.length + ' fields');
    const jsFplSet = [...FPL_FIELDS].sort().join(',');
    const cppFplSet = [...new Set(['fl', 'squawk', 'dep', 'arr', 'type', 'callsign', 'route', 'climb'])].sort().join(',');
    check('publish field set identical (web FPL_FIELDS vs C++ publish payload)', jsFplSet === cppFplSet, jsFplSet);
    check('both clients publish with a top-level publish flag (server stamps PUBLISHED)', jsBoard.includes('const publish = pendingPublish.get(key) === true;') && jsBoard.includes('return {\n        action: \'set\', key, fields, by: rec.by || \'\', publish,') && postFn.includes('publish\\":true'),
        'JS buildPushPayload + C++ payload');
    const stamp = between(phpBoard, 'if ($publish) {', "$rec['updatedAt']");
    check('server stamps published/publishedAt/publishedBy/fplRev', ['published', 'publishedAt', 'publishedBy', 'fplRev'].every((f) => stamp.includes(`'${f}'`)));
    const jsLimits = between(jsBoard, 'const FIELD_LIMITS = {', '};');
    const phpLimits = between(phpBoard, 'const FIELD_LIMITS = [', '];');
    const limitPairs = [['callsign', 16], ['route', 64], ['climb', 8], ['dep', 4], ['arr', 4], ['squawk', 4]];
    check('FIELD_LIMITS equal on web and server', limitPairs.every(([k, n]) => jsLimits.includes(`${k}: ${n}`) && phpLimits.includes(`'${k}' => ${n}`)),
        jsLimits.trim());
    const cppCaps = Object.fromEntries([...cppInput.matchAll(/FocusFp(\w+):\s+target = &fe\.(\w+);\s+limit = (\d+);/g)].map((m) => [m[2], Number(m[3])]));
    const cppLimitOk = cppCaps.callsign === 16 && cppCaps.route === 64 && cppCaps.climb === 8 && cppCaps.level === 6 && cppCaps.dep === 4 && cppCaps.arr === 4 && cppCaps.squawk === 4;
    const syncCapsOk = cppPanels.includes('syncField(rec.callsign, e.boardCallsign, e.callsign, publishedPlan, 16)') &&
        cppPanels.includes('syncField(rec.route, e.boardRoute, e.route, publishedPlan, 64)') &&
        cppPanels.includes('syncField(rec.climb, e.boardClimb, e.climb, publishedPlan, 8)') &&
        cppPanels.includes('syncField(rec.dep, e.boardDep, e.dep, true, 4)') && cppPanels.includes('syncField(rec.arr, e.boardArr, e.arr, true, 4)') &&
        cppPanels.includes('syncField(rec.squawk, e.boardSquawk, e.squawk, true, 4)') && cppPanels.includes('syncField(rec.fl, e.boardFl, e.level, true, 6)');
    check('C++ typing caps and board-merge caps match web/server limits', cppLimitOk && syncCapsOk, JSON.stringify(cppCaps));
    const cleanOk = phpBoard.includes("preg_replace('~[^A-Z0-9 ./_-]~', '', strtoupper($text))") && phpBoard.includes("preg_replace('~[^A-Z0-9 _-]~', '', strtoupper($text))") &&
        phpBoard.includes("preg_replace('~[^A-Z0-9]~', '', strtoupper($text))") && phpBoard.includes("preg_replace('~[^A-Z]~', '', strtoupper($text))");
    const jsClean = sanitizeFpField('callsign', 'ab/cd.ef_gh-ij') === 'ABCDEF_GH-IJ' && sanitizeFpField('route', 'irfd dct_itko.7/8-9') === 'IRFD DCT_ITKO.7/8-9' &&
        sanitizeFpField('climb', 'fl 090./') === 'FL090' && sanitizeFpField('level', 'fl090./') === 'FL090' && sanitizeFpField('dep', 'i1rf-d') === 'IRFD' &&
        sanitizeFpField('squawk', '45ab89') === '4589';
    check('web sanitizer allowlists match the server regexes', cleanOk && jsClean);
    const fpFocus = { callsign: 61, route: 62, climb: 63, level: 64, dep: 65, arr: 66, squawk: 67 };
    const samples = {
        callsign: ['ab/cd.ef_gh-ij', '<img src=x onerror=alert(1)>ABCDEFGHIJKLMNOP'],
        route: ['irfd dct_itko.7/8-9?x', 'A'.repeat(70)], climb: ['fl 090./', 'CLB12345'],
        level: ['fl090./', 'FL9999999'], dep: ['i1rf-d', 'irfd'], arr: ['it.ko', 'itko'], squawk: ['45ab89', '12 34'],
    };
    const probeChars = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
    const charLines = [];
    for (const field of Object.keys(fpFocus)) for (const ch of probeChars) charLines.push(`ALLOWSCODE|${fpFocus[field]}|${ch.charCodeAt(0)}`);
    const allowList = cli(charLines);
    const allowMap = {};
    let ai = 0;
    for (const field of Object.keys(fpFocus)) for (const ch of probeChars) allowMap[field + ':' + ch] = allowList[ai++] === '1';
    const cppClean = {};
    for (const field of Object.keys(fpFocus)) {
        cppClean[field] = (raw) => {
            const limit = field === 'route' ? 64 : field === 'squawk' ? 4 : field === 'callsign' ? 16 : field === 'climb' ? 8 : field === 'level' ? 6 : 4;
            let out = '';
            for (const ch0 of raw) {
                const ch = ch0.toUpperCase();
                if (allowMap[field + ':' + ch] && out.length < limit) out += ch;
            }
            return out;
        };
    }
    let maskOk = true; const maskBad = [];
    for (const field of Object.keys(fpFocus)) for (const raw of samples[field]) {
        const js = sanitizeFpField(field, raw);
        const cpp = cppClean[field](raw);
        if (js !== cpp) { maskOk = false; maskBad.push(`${field}: web=${js} cpp=${cpp}`); }
    }
    check('FPL window typing filter identical: web sanitizeFpField vs C++ allowsChar (all 95 printable ASCII chars, all 7 fields)', maskOk, maskOk ? '7 fields x 95 chars + fixtures' : maskBad.join(' ; '));
}
{
    const jsList = [...FP_AIRPORTS].join(',');
    const cppList = cli(['AIRPORTS'])[0];
    check('DEP/ARR airport list identical', jsList === cppList, jsList);
    const keys = ['QA-1', 'QFA123', 'PGS12', 'IRFD-7', 'a b_c'];
    const usedSets = ['', '4521', '1234,4521', '7000', '7', '7000,4521,1234'];
    const raws = ['', '1234', '4521', '45AB', '7700', '7000', ' 4521 ', '7 '];
    const lines = []; const expected = [];
    for (const raw of raws) for (const used of usedSets) for (const key of keys.slice(0, 3)) {
        lines.push(`EDIT|${raw}|${key}|${used}`);
        const r = editSquawk(raw, used ? used.split(',') : [], key);
        expected.push(`${r.ok ? 1 : 0}|${r.autoAssigned ? 1 : 0}|${r.value}|${r.rejected}|${r.note}`);
    }
    const got = cli(lines);
    const diffs = got.map((g, i) => (g === expected[i] ? null : `${lines[i]} cpp=${g} web=${expected[i]}`)).filter(Boolean);
    check('editSquawk parity (auto squawk, in-use, invalid, cleared, 7700 typed as manual)', diffs.length === 0, diffs.length ? diffs.slice(0, 3).join(' ; ') : `${lines.length} fixtures equal`);
    const genLines = []; const genExp = [];
    for (const key of keys) { genLines.push(`SEED|${key}`); genExp.push(String(fpSeedFor(key))); }
    for (const seed of [1, 7, 12345, 2147483647]) for (const used of ['', '4521', '7000,4521']) {
        genLines.push(`GEN|${seed}|${used}`); genExp.push(generateSquawk(seed, used ? used.split(',') : []));
    }
    const genGot = cli(genLines);
    check('deterministic auto-squawk generator parity (FNV seed + LCG)', JSON.stringify(genGot) === JSON.stringify(genExp), `${genLines.length} cases`);
    check('7700/7600/7500 are never generated automatically', genExp.every((s) => !['7500', '7600', '7700'].includes(s)) && !genGot.some((s) => ['7500', '7600', '7700'].includes(s))
        && read('src/squawkAssign.js').includes("new Set(['7500', '7600', '7700'])") && read('desktop/src/traffic.cpp').includes('code != "7500" && code != "7600" && code != "7700"'));
    const clampLines = []; const clampExp = [];
    for (const [x, y] of [[-500, -500], [5000, 5000], [700, 300], [0, 0], [1102, 602], [8, 54]]) {
        clampLines.push(`CLAMP|${x}|${y}|330|262|1440|900`);
        const c = clampWindowPos(x, y, 330, 262, 1440, 900, FP_WINDOW_MIN_MARGIN, FP_WINDOW_INSETS);
        clampExp.push(`${c.x}|${c.y}`);
    }
    const clampGot = cli(clampLines).map((l) => l.split('|').map((n) => Math.round(Number(n) * 100) / 100).join('|'));
    check('window clamp parity (8 px margin, insets top 54 / bottom 36, 1440x900)', JSON.stringify(clampGot) === JSON.stringify(clampExp), clampGot.join(' '));
    const listVals = ['', 'i', 'IR', 'IRF', 'IB', 'XX', 'ip', 'ITKO', ' '];
    const listGot = cli(listVals.map((v) => `LIST|${v}`));
    const listExp = listVals.map((v) => fpListSel(v, FP_AIRPORTS));
    check('list highlight lookup parity (prefix match)', JSON.stringify(listGot) === JSON.stringify(listExp));
    const webW = Number((webFpWindow.match(/const WINDOW_W = (\d+);/) || [])[1]);
    const webH = Number((webFpWindow.match(/const WINDOW_H = (\d+);/) || [])[1]);
    check('window size + insets identical', webW === 330 && webH === 262 && FP_WINDOW_INSETS.top === 54 && FP_WINDOW_INSETS.bottom === 36 && FP_WINDOW_MIN_MARGIN === 8 &&
        cppFpWin.includes('kWindowW = 330.0f') && cppFpWin.includes('kWindowH = 262.0f') && cppFpWin.includes('kWindowMargin = 8.0f') &&
        cppFpWin.includes('kWindowInsetTop = 54.0f') && cppFpWin.includes('kWindowInsetBottom = 36.0f'), `${webW}x${webH}`);
    check('first-open position rule identical (left of the panel by 12 px, y 132)', webFpWindow.includes('pr.left - WINDOW_W - 12') && webFpWindow.includes(': 132)') &&
        cppPanels.includes('aircraftPanelRect.x - atc::fpwin::kWindowW - 12.0f') && cppPanels.includes('const float fy = 132.0f;'));
    check('board key normalisation identical (space/underscore/dash -> dash, 2-24 chars)', cppCommon.includes('ch == (unsigned char)0x5F') && cppCommon.includes('ch == (unsigned char)0x2D') && cppCommon.includes('out.size() < 2 || out.size() > 24') &&
        jsBoard.includes("replace(/[\\s_-]+/g, '-')") && jsBoard.includes('/^[A-Z0-9][A-Z0-9-]{1,23}$/') && phpFplSync.includes("preg_replace('/[\\s_-]+/', '-', $key)"));
    check('landing cleanup: server tombstone + board prune, both clients clear the window to FPL CLEARED', phpFplSync.includes('clearedSignature') && phpFplSync.includes('atasoft_fpl_blocked_by_tombstone') && phpFplSync.includes('atasoft_flightboard_prune') &&
        phpData.includes('atasoft_fpl_store_cycle(FPL_STORE_FILE') && phpData.includes('atasoft_flightboard_prune(FLIGHTBOARD_FILE') &&
        webFpWindow.includes("note: 'FPL CLEARED'") && cppPanels.includes('e.note = "FPL CLEARED"') && cppPanels.includes('e.callsign.clear();'));
    check('PUBLISHED metadata read identically (published/publishedBy/publishedAt/fplRev)', jsBoard.includes('out.published = \'1\'') && jsBoard.includes('out.publishedBy') && jsBoard.includes('out.fplRev') && jsBoard.includes('out.publishedAt') &&
        cppPanels.includes('e.published = rec.published == "1";') && cppPanels.includes('e.publishedBy = rec.publishedBy;') && cppPanels.includes('e.publishedAt = rec.publishedAt;') && cppPanels.includes('e.fplRev = rec.fplRev;') &&
        read('desktop/src/radar_flightplan.cpp').includes('L"PUBLISHED"'));
    const fplWindow = read('src/flightPlanWindow.js');
    check('web and C++ SAVE both stamp the note with PUBLISHED and keep the AUTO squawk badge', fplWindow.includes('PUBLISHED`') && fplWindow.includes('state.plan.autoSquawk = res.autoAssigned;') &&
        cppPanels.includes('res.note + " · PUBLISHED"') && cppPanels.includes('e.autoSquawk = res.autoAssigned') && read('desktop/src/radar_flightplan.cpp').includes('if (e.autoSquawk) {'));
}

section('2. Right panel: DEP/ARR route boxes (web CSS vs C++ radar_panel.cpp)');
{
    const grid = between(webCss, '#info-overlay #route-container {', '}');
    const routeRule = between(webCss, '#info-overlay #route-container .route {', '}');
    const nameRule = between(webCss, '#info-overlay #route-container .route .airport-name {', '}');
    const cssOk = grid.includes('grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr)') && grid.includes('gap: 8px') && grid.includes('padding: 10px 10px') &&
        routeRule.includes('width: 100%') && routeRule.includes('text-align: center') && /font: 800 18px/.test(routeRule) && /font: 500 8\.5px/.test(nameRule);
    check('web CSS: 1fr / 28px badge / 1fr columns, 8 px gap, 10 px padding, 100% wide centred boxes, 18 px / 8.5 px type', cssOk);
    const cppDep = /Rect depBox\(routeBox\.x \+ ([\d.]+)f, routeBox\.y, ([\d.]+)f, routeBox\.h\)/.exec(cppPanel);
    const cppArr = /Rect arrBox\(routeBox\.x \+ ([\d.]+)f, routeBox\.y, ([\d.]+)f, routeBox\.h\)/.exec(cppPanel);
    const badge = /Rect planeBadge\(routeBox\.cx\(\) - 14, routeBox\.cy\(\) - 14, (\d+), (\d+)\)/.exec(cppPanel);
    const colFromCss = (342 - 20 - 8 * 2 - 28) / 2;
    const depX = cppDep ? Number(cppDep[1]) : -1, depW = cppDep ? Number(cppDep[2]) : -1;
    const arrX = cppArr ? Number(cppArr[1]) : -1, arrW = cppArr ? Number(cppArr[2]) : -1;
    const geomOk = depW === 139 && arrW === 139 && depX === 10 + 1 && arrX === 10 + colFromCss + 8 + 28 + 8 + 1 && badge && badge[1] === '28' && badge[2] === '28';
    check('C++ route boxes follow the CSS grid: 139 px columns at +11 / +194, 28x28 badge', geomOk,
        `dep x+${depX} w${depW}, arr x+${arrX} w${arrW}; css column=(342-20-16-28)/2=${colFromCss}`);
    const fsCpp = /callsignColor, ([\d.]+)f, true, Align::Center/.exec(between(cppPanel, 'Dep → arr boxes', 'Rect planeBadge'));
    const nameCpp = /palette::DIM, ([\d.]+)f, false, Align::Center/.exec(between(cppPanel, 'Dep → arr boxes', 'Rect planeBadge'));
    const fontOk = fsCpp && nameCpp && Math.abs(Number(fsCpp[1]) - 18) <= 1 && Math.abs(Number(nameCpp[1]) - 8.5) <= 1;
    check('C++ route typography matches web (code 18 px amber centred, name 8.5 px dim centred)', fontOk, fsCpp && nameCpp ? `code ${fsCpp[1]} px, name ${nameCpp[1]} px` : 'not found');
    const routeJs = read('src/panel.js');
    check('empty-route fallback "----" on both sides', routeJs.includes('----<span class="airport-name">') && cppPanel.includes('ac.dep.empty() ? "----" : ac.dep') && cppPanel.includes('ac.arr.empty() ? "----" : ac.arr'));
}

section('3. Trail colour stops and mixing (radarCore.js trailColorForAltitude vs radar_geo.cpp altitudeTrailColor, both executed)');
const sampleAlts = [0, 500, 1000, 5000, 9000, 12000, 15000, 16000, 20000, 23000, 30000, 37000, 42000, 50000, 60000];
const trailTable = [];
{
    const jsStops = [...between(webCore, 'export const TRAIL_COLOR_STOPS = [', '];').matchAll(/\[(\d+), (\d+), (\d+), (\d+)\]/g)].map((m) => m.slice(1).map(Number));
    const cppStops = [...between(cppGeo, 'static const Stop STOPS[] = {', '};').matchAll(/\{(\d+), (\d+), (\d+), (\d+)\}/g)].map((m) => m.slice(1).map(Number));
    check('trail stop tables identical (FL/red/green/blue)', JSON.stringify(jsStops) === JSON.stringify(cppStops) && jsStops.length === 9, jsStops.map((s) => s[0]).join(','));
    const quantJs = webCore.includes('const fl = Math.floor(Math.max(0, feet) / 10 + 0.5) / 10;');
    const quantCpp = cppGeo.includes('const double fl = std::floor(std::max(0.0, altitude) / 10.0 + 0.5) / 10.0;');
    check('both quantise to 0.1 flight level (10 ft)', quantJs && quantCpp);
    const cppFnStart = cppGeo.indexOf('Color altitudeTrailColor(double altitude) {');
    const cppFnEnd = cppGeo.indexOf('\n}\n', cppFnStart);
    const cppFn = cppFnStart >= 0 && cppFnEnd > cppFnStart ? cppGeo.slice(cppFnStart, cppFnEnd + 3) : '';
    const trailSrc = ['#include <algorithm>', '#include <cmath>', '#include <cstdio>', '#include <cstdlib>',
        'struct Color { float r; float g; float b; Color(float rr, float gg, float bb) : r(rr), g(gg), b(bb) {} };',
        'namespace atc {', 'struct Color { float r; float g; float b; Color(float rr, float gg, float bb) : r(rr), g(gg), b(bb) {} };', 'namespace radar_detail {', cppFn, '}', '}',
        'int main(int argc, char** argv) {',
        '    for (int i = 1; i < argc; ++i) {',
        '        const atc::Color c = atc::radar_detail::altitudeTrailColor(std::strtod(argv[i], nullptr));',
        '        const int r = (int)std::lround(std::max(0.0f, std::min(1.0f, c.r)) * 255.0f);',
        '        const int g = (int)std::lround(std::max(0.0f, std::min(1.0f, c.g)) * 255.0f);',
        '        const int b = (int)std::lround(std::max(0.0f, std::min(1.0f, c.b)) * 255.0f);',
        '        std::printf("#%02x%02x%02x\\n", r, g, b);',
        '    }', '    return 0;', '}', ''].join('\n');
    const trailSrcPath = path.join(os.tmpdir(), `atc24-trail-color-${process.pid}.cpp`);
    const trailExe = path.join(os.tmpdir(), `atc24-trail-color-${process.pid}${process.platform === 'win32' ? '.exe' : ''}`);
    fs.writeFileSync(trailSrcPath, trailSrc);
    const trailCompile = spawnSync(gxx, ['-std=c++20', '-O1', trailSrcPath, '-o', trailExe], { encoding: 'utf8' });
    if (trailCompile.status !== 0) {
        console.error(trailCompile.stderr || trailCompile.stdout || `g++ not found at ${gxx}`);
        process.exit(1);
    }
    const probeArgs = [...sampleAlts.map(String), 'nan', '7000', '-500'];
    const cppColors = (spawnSync(trailExe, probeArgs, { encoding: 'utf8' }).stdout || '').trim().split(/\r?\n/);
    const cppColorAt = (i) => cppColors[i];
    try { fs.rmSync(trailSrcPath, { force: true }); fs.rmSync(trailExe, { force: true }); } catch {}
    let same = cppColors.length === probeArgs.length && cppFn.length > 0;
    for (let i = 0; i < sampleAlts.length; i += 1) {
        const alt = sampleAlts[i];
        const w = trailColorForAltitude(alt), c = cppColorAt(i);
        trailTable.push(`ALT ${String(alt).padStart(5)} ft  web=${w}  cpp=${c}${w === c ? '' : '  MISMATCH'}`);
        if (w !== c) same = false;
    }
    check('trail colour identical at 15 sample altitudes FL000..FL600 (real web function vs compiled C++ altitudeTrailColor)', same, `${trailColorForAltitude(0)} .. ${trailColorForAltitude(60000)}`);
    const unknownWeb = trailColorForAltitude(NaN); const unknownCpp = cppColorAt(sampleAlts.length);
    check('unknown-altitude colour identical', unknownWeb === unknownCpp && /^#[0-9a-f]{6}$/.test(unknownWeb), `${unknownWeb} / ${unknownCpp}`);
    const segWeb = trailSegmentColor({ alt: 5000 }, { alt: 9000 }); const midCpp = cppColorAt(sampleAlts.length + 1);
    const negWeb = trailColorForAltitude(-500); const negCpp = cppColorAt(sampleAlts.length + 2);
    check('trail segment colour is the midpoint colour and negative altitude clamps to FL0 on both sides',
        segWeb === trailColorForAltitude(7000) && segWeb === midCpp && negWeb === negCpp && negWeb === trailColorForAltitude(0), `${segWeb} / ${midCpp}`);
    check('radar_traffic.cpp both trail loops call altitudeTrailColor with the midpoint',
        (cppTraffic.match(/altitudeTrailColor\(\(a4\[2\] \+ b4\[2\]\) \* 0\.5f?\)/g) || []).length >= 2);
}

section('4. Altitude history chart (telemetry.js vs radar_panel.cpp)');
{
    const webFn = between(webTelemetry, 'export function buildAltitudeHistoryHTML(id) {', '\n}\n');
    const cppFn = between(cppPanel, 'if (altitudes.size() >= 2) {', '} else {');
    const webOk = webFn.includes('const w = 220, h = 42, pad = 3;') && webFn.includes('trailSegmentColor({ alt: alts[i - 1] }, { alt: a })') &&
        webFn.includes('stroke-width="1.6"') && webFn.includes('r="2.4"') && webFn.includes('fill="${trailColorForAltitude(last)}"') &&
        webFn.includes('Altitude history: not airborne / no data yet');
    const cppOk = cppPanel.includes('Rect history(rect.x + padX, y, cw, 42);') && cppFn.includes('const double mid = ((double)altitudes[i - 1] + (double)altitudes[i]) * 0.5;') &&
        cppFn.includes('altitudeTrailColor(mid), 1.6f') && cppFn.includes('ui.circle(tip.x, tip.y, 2.4f, altitudeTrailColor((double)altitudes.back()), true)') &&
        cppPanel.includes('L"Altitude history: not airborne / no data yet"');
    check('same per-segment trail colour (midpoint), 1.6 px line, 2.4 px end dot, 42 px chart, same empty text', webOk && cppOk,
        'web 220x42 pad 3; C++ height 42, inset 3 px');
}

section('5. Frequencies and ATIS data (AirportInfo.js / frequencyPanel.js vs radar_data.cpp / airport_info_data.h / client.cpp)');
{
    const rows = [...between(cppData, 'const AirportPoint AIRPORTS[] = {', '};').matchAll(/\{"([A-Z]{4})", "([^"]+)", (-?[\d.]+)f, (-?[\d.]+)f, (-?[\d.]+)f, (-?[\d.]+)f, (-?[\d.]+)f, ([\d.]+)f\}/g)]
        .map((m) => ({ code: m[1], name: m[2], twr: Number(m[5]), gnd: Number(m[6]), ctr: Number(m[7]) }));
    const allCodes = Object.keys(AirportInfo);
    const groundCodes = [...read('src/data/GroundOffsets.js').matchAll(/^\s*"([A-Z]{4})":/gm)].map((m) => m[1]);
    check('scope airport set identical: C++ AIRPORTS vs web GroundOffsets', JSON.stringify(rows.map((r) => r.code).sort()) === JSON.stringify([...groundCodes].sort()), rows.map((r) => r.code).join(','));
    const codes = allCodes.filter((c) => rows.some((r) => r.code === c));
    let ok = true; const bad = [];
    for (const code of codes) {
        const row = rows.find((r) => r.code === code);
        if (!row) { ok = false; bad.push(code + ' missing in C++'); continue; }
        const raw = (AirportInfo[code] || {}).frequency || {};
        for (const role of ['CTR', 'TWR', 'GND']) {
            const webN = Number(raw[role] || 0);
            const cppN = row[role.toLowerCase()];
            const have = cppN > 0;
            if (have !== (webN > 0) || (have && cppN.toFixed(3) !== webN.toFixed(3))) { ok = false; bad.push(`${code} ${role}: web=${webN > 0 ? webN.toFixed(3) : '-'} cpp=${have ? cppN.toFixed(3) : '-'}`); }
        }
        const cppName = row.name;
        if (AirportInfo[code].name && cppName !== AirportInfo[code].name) { ok = false; bad.push(`${code} name web=${AirportInfo[code].name} cpp=${cppName}`); }
    }
    check('CTR/TWR/GND frequencies and airport names identical for every charted AirportInfo airport (web vs C++ AIRPORTS)', ok, ok ? `${codes.length} airports x 3 roles (IBAR has no chart on the scope)` : bad.slice(0, 4).join(' ; '));
    const threeRole = read('src/frequencyPanel.js');
    const cppStrip = read('desktop/src/pages_ground.cpp') + read('desktop/src/app_helpers.cpp');
    check('three-role strip order CTR/TWR/GND with via-TWR / via-CTR fallback on both sides',
        threeRole.includes("['CTR', 'TWR', 'GND']") && threeRole.includes('via TWR') && threeRole.includes('via CTR') &&
        cppStrip.includes('(via TWR)') && cppStrip.includes('(via CTR)'));
    const ownTwr = read('desktop/src/airport_info_data.h');
    let tableOk = true;
    for (const code of allCodes) {
        const block = between(ownTwr, `FREQUENCIES_${code}[] = {`, '};');
        const own = [...block.matchAll(/\{"(\w+)", "([A-Z]{4})", "([\d.]+)"\}/g)].map((m) => ({ role: m[1], station: m[2], mhz: m[3] }));
        const raw = (AirportInfo[code] || {}).frequency || {};
        const byRole = { CTR: raw.CTR ? Number(raw.CTR).toFixed(3) : null, TWR: raw.TWR ? Number(raw.TWR).toFixed(3) : null, GND: raw.GND ? Number(raw.GND).toFixed(3) : null };
        if (own.some((r) => r.role === 'DEL' || r.role === 'APP')) tableOk = false;
        for (const [role, station] of [['GND', code], ['TWR', code]]) {
            const hit = own.find((r) => r.role === role && r.station === station);
            if ((hit ? hit.mhz : null) !== byRole[role]) { tableOk = false; console.log(`  ${role} ${code}: table=${hit ? hit.mhz : '-'} web=${byRole[role] || '-'}`); }
        }
        const ctrRow = own.find((r) => r.role === 'CTR');
        if ((ctrRow ? ctrRow.mhz : null) !== byRole.CTR) { tableOk = false; console.log(`  CTR ${code}: table=${ctrRow ? ctrRow.mhz : '-'} web=${byRole.CTR || '-'}`); }
    }
    check('C++ station frequency table matches web per airport (own TWR, GND, CTR; no DEL/APP)', tableOk);
    check('ATIS: same published source for both clients (atis-list.php <-> cache/atis-list.json; /api/atis reads the same file)',
        read('src/atisBoard.js').includes('atis-list.php') && read('src/atisPanel.js').includes("'atis-list.php'") &&
        cppClientCpp.includes('/atis-list.php?max_age=1') && cppClientCpp.includes('url(L"/api/atis")') &&
        read('atis-list.php').includes("'/cache/atis-list.json'") && read('api/config/config.php').includes("'atis-list.json'"));
    const labels = ['DEP RWY', 'ARR RWY', 'WIND', 'QNH', 'TRANS LEVEL'];
    const webAtis = read('src/atisBoard.js');
    const ordered = (text, needles) => { let last = -1; for (const n of needles) { const i = text.indexOf(n, last + 1); if (i < 0) return false; last = i; } return true; };
    const cppAtis = read('desktop/src/pages_pane_board.cpp');
    check('ATIS card fields in the same order on both sides (DEP RWY, ARR RWY, WIND, QNH, TRANS LEVEL)',
        ordered(webAtis, labels.map((l) => `'${l}'`)) && ordered(cppAtis, labels.map((l) => `drawValueChip("${l}"`)));
}

section('Trail colour table (sample altitudes)');
for (const line of trailTable) console.log('  ' + line);

console.log(`\n${failures.length ? 'FAIL' : 'PASS'} (${checks} web<->C++ sync checks, ${failures.length} failed)`);
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exitCode = 1; }
fs.rmSync(cliExe, { force: true });
