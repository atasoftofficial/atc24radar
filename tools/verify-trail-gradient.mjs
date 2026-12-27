#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trailColorForAltitude, trailColorSampleCount, trailHistorySampleCount } from '../src/radarCore.js';
import { tokenFileContent, webAssetToken } from './asset-token.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const webCore = read('src/radarCore.js');
const webTelemetry = read('src/telemetry.js');
const webReplay = read('src/replayScope.js');
const webBoot = read('src/radarBoot.js');
const webCss = read('public/style-status.css');
const assetPhp = read('inc/asset-version.php');
const cppGeo = read('desktop/src/radar_geo.cpp');
const cppHeader = read('desktop/src/radar_internal.h');
const cppTraffic = read('desktop/src/radar_traffic.cpp');
const cppPanel = read('desktop/src/radar_panel.cpp');
const indexPhp = read('index.php');
const bump = read('tools/bump-web-assets.mjs');
const assetToken = read('tools/asset-token.mjs');

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
    if (!ok) failures += 1;
}
function countMatches(src, re) {
    return (src.match(re) || []).length;
}

check('web exports both sampling rules and keeps the 0.1 FL interpolation in trailColorForAltitude',
    webCore.includes('export function trailColorSampleCount(altA, altB, lengthPx)') &&
    webCore.includes('export function trailHistorySampleCount(altA, altB)') &&
    webCore.includes('const fl = Math.floor(Math.max(0, feet) / 10 + 0.5) / 10;'));

check('web drawTrail shares one sampled-subsegment builder for final and provisional pieces',
    webTelemetry.includes('function appendSampledTrailSegment(group, curve, altA, altB, parts, width, asTail)') &&
    webTelemetry.includes('return appendSampledTrailSegment(group, trailSegmentCurve(points, index), altA, altB, parts, 1.4 * u, provisional)') &&
    webTelemetry.includes('trailColorSampleCount(altA, altB, lengthPx)') &&
    webTelemetry.includes('trailColorForAltitude(altA + (altB - altA) * ((k + 0.5) / parts))') &&
    countMatches(webTelemetry, /trailColorForAltitude\(altA \+ \(altB - altA\) \* \(\(k \+ 0\.5\) \/ parts\)\)/g) === 1);

check('web sampled tail updates only when the drawn end moves, and single-sample segments keep the midpoint call',
    webTelemetry.includes('group.__tailEnd = { x, y };') &&
    webTelemetry.includes('const last = group.__tailEnd;') &&
    webTelemetry.includes('trailSegmentColor(a, b)') &&
    webTelemetry.includes('trailSegmentPath(points, index, provisional)'));

check('web ground/airport segments remain grey dashed',
    webTelemetry.includes("seg.setAttribute('stroke', '#9aa3c9')") &&
    webTelemetry.includes("seg.setAttribute('stroke-dasharray', `${3 * u},${2.5 * u}`)"));

check('web altitude history samples every segment with the shared history rule and keeps the end dot',
    webTelemetry.includes('trailSegmentColor({ alt: alts[i - 1] }, { alt: a })') &&
    webTelemetry.includes('const parts = trailHistorySampleCount(alts[i - 1], a);') &&
    webTelemetry.includes('fill="${trailColorForAltitude(last)}"'));

check('web replay altitude history uses the same sampled colour rule and the old blue polyline CSS is gone',
    webReplay.includes('trailHistorySampleCount(slice[i - 1].alt, slice[i].alt)') &&
    webReplay.includes('trailColorForAltitude(sampleAlt)') &&
    !webReplay.includes('polyline points="${coords}"') &&
    !webCss.includes('.rs-alt-spark polyline') && webCss.includes('.rs-alt-spark line'));

check('C++ declares and implements both sample-count helpers with the same constants as the web',
    cppHeader.includes('int trailColorSampleCount(double altA, double altB, double lengthPx);') &&
    cppHeader.includes('int trailHistorySampleCount(double altA, double altB);') &&
    cppGeo.includes('/ 1000.0') && cppGeo.includes('/ 26.0') && cppGeo.includes('48.0') &&
    cppGeo.includes('/ 2000.0') && cppGeo.includes('47.0'));

check('C++ trails use one shared sampled-segment drawer in both trail loops',
    cppTraffic.includes('static void drawAltitudeTrail(Ui& ui, D2D1_POINT_2F a, D2D1_POINT_2F b, double altA, double altB, Color baseColor, float width)') &&
    cppTraffic.includes('trailColorSampleCount(altA, altB, std::hypot(b.x - a.x, b.y - a.y))') &&
    cppTraffic.includes('altitudeTrailColor(altA + (altB - altA) * (((double)part + 0.5) / (double)parts))') &&
    countMatches(cppTraffic, /drawAltitudeTrail\(ui, a, b, a4\[2\], b4\[2\], trailColor, (?:1\.4f|width)\)/g) === 2);

check('C++ keeps midpoint base colour and grey dashed airport/ground segments in both loops',
    countMatches(cppTraffic, /altitudeTrailColor\(\(a4\[2\] \+ b4\[2\]\) \* 0\.5f?\)/g) >= 2 &&
    countMatches(cppTraffic, /dashedScreenLine\(ui, a\.x, a\.y, b\.x, b\.y, trailColor/g) >= 2 &&
    countMatches(cppTraffic, /pointOverAirport\(a4\[0\], a4\[1\]\) \|\| pointOverAirport\(b4\[0\], b4\[1\]\)/g) >= 2);

check('C++ altitude history uses the shared sampled rule plus the midpoint fast path',
    cppPanel.includes('trailHistorySampleCount((double)altitudes[i - 1], (double)altitudes[i])') &&
    cppPanel.includes('altitudeTrailColor(sampleAlt), 1.6f') &&
    cppPanel.includes('altitudeTrailColor(mid), 1.6f') &&
    cppPanel.includes('altitudeTrailColor((double)altitudes.back()), true)'));

for (const [label, src] of [['radarBoot', webBoot], ['telemetry', webTelemetry], ['radarCore', webCore], ['replayScope', webReplay]]) {
    const imports = [...src.matchAll(/(?:from\s*['"]|import\(\s*['"])(\.\.?\/[^'"]+\.js(?:\?v=[0-9A-Za-z]+)?)['"]/g)].map((m) => m[1]);
    const unversioned = imports.filter((spec) => !/\?v=[0-9A-Za-z]+$/.test(spec));
    check(`web module imports in ${label}.js carry the cache-busting version`, imports.length > 0 && unversioned.length === 0,
        unversioned.length ? unversioned.slice(0, 4).join(', ') : `${imports.length} imports`);
}

const tokenFile = path.join(root, 'inc', 'web-asset-token.php');
const tokenOnDisk = fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8') : '';
const token = webAssetToken();
check('one content token drives module imports and index.php entries; runtime assets keep the mtime version',
    indexPhp.includes('src/main.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>') &&
    !indexPhp.includes('src/main.js?v=<?= @filemtime(') &&
    assetPhp.includes('function atasoft_web_asset_version(): string') &&
    assetPhp.includes("'/inc/web-asset-token.php'") &&
    tokenOnDisk === tokenFileContent(token) &&
    assetToken.includes("['src', 'public']") &&
    bump.includes('webAssetToken()'));

const devkit = process.env.W64DEVKIT || 'C:\\tools-temp\\w64devkit';
const gxx = path.join(devkit, 'bin', process.platform === 'win32' ? 'g++.exe' : 'g++');
function extractFn(src, signature) {
    const start = src.indexOf(signature);
    if (start < 0) return '';
    const end = src.indexOf('\n}\n', start);
    return end > start ? src.slice(start, end + 3) : '';
}
const cppSampleFn = extractFn(cppGeo, 'int trailColorSampleCount(double altA, double altB, double lengthPx) {');
const cppHistoryFn = extractFn(cppGeo, 'int trailHistorySampleCount(double altA, double altB) {');
if (!cppSampleFn || !cppHistoryFn) {
    check('C++ sample-count helpers extracted for the parity probe', false);
} else {
    const probeSrc = [
        '#include <algorithm>',
        '#include <cmath>',
        '#include <cstdio>',
        '#include <cstdlib>',
        'namespace atc {',
        'namespace radar_detail {',
        cppSampleFn,
        cppHistoryFn,
        '}',
        '}',
        'int main(int argc, char** argv) {',
        '    for (int i = 1; i + 2 < argc; i += 3) {',
        '        const double a = std::strtod(argv[i], nullptr);',
        '        const double b = std::strtod(argv[i + 1], nullptr);',
        '        const double len = std::strtod(argv[i + 2], nullptr);',
        '        std::printf("%d %d\\n", atc::radar_detail::trailColorSampleCount(a, b, len), atc::radar_detail::trailHistorySampleCount(a, b));',
        '    }',
        '    return 0;',
        '}',
        '',
    ].join('\n');
    const srcPath = path.join(os.tmpdir(), `atc24-trail-samples-${process.pid}.cpp`);
    const exePath = path.join(os.tmpdir(), `atc24-trail-samples-${process.pid}${process.platform === 'win32' ? '.exe' : ''}`);
    fs.writeFileSync(srcPath, probeSrc);
    const compiled = spawnSync(gxx, ['-std=c++20', '-O1', srcPath, '-o', exePath], { encoding: 'utf8' });
    const cases = [
        [0, 50000, 800],
        [2000, 2050, 8],
        [0, 1000, 500],
        [10000, 20000, 100],
        [300, 900, 5],
        [0, 48000, 0],
        [-500, 2500, 10],
        [30000, 42000, 20],
        [42000, 50000, 20],
        [14500, 20000, 20],
        [0, 0, 0],
    ];
    if (compiled.status !== 0) {
        check('C++ sample-count parity probe builds', false, (compiled.stderr || compiled.stdout || '').slice(0, 160));
    } else {
        const args = cases.flatMap((row) => row.map(String));
        const cppRows = (spawnSync(exePath, args, { encoding: 'utf8' }).stdout || '').trim().split(/\r?\n/).map((row) => row.trim().split(/\s+/).map(Number));
        const webRows = cases.map(([a, b, len]) => [trailColorSampleCount(a, b, len), trailHistorySampleCount(a, b)]);
        const allOdd = webRows.every((row) => row[1] === 1 || row[1] % 2 === 1);
        check('web and C++ compute the same trail and history sample counts for every test segment',
            JSON.stringify(cppRows) === JSON.stringify(webRows) && webRows[0][0] === 48 && webRows[1][0] === 1 && allOdd,
            `web=${JSON.stringify(webRows)} cpp=${JSON.stringify(cppRows)}`);
        try { fs.rmSync(srcPath, { force: true }); fs.rmSync(exePath, { force: true }); } catch (_) {}
    }
}

const stops = [[0, '#ff5a66'], [1500, '#ff9658'], [3000, '#bed55d'], [14000, '#7187d0'], [20000, '#5d72f6'], [38000, '#101940'], [50000, '#000000']];
check('tracked stops include red, orange mix, yellow-green mix, purple-blue, blue, navy and ink',
    stops.every(([alt, hex]) => trailColorForAltitude(alt) === hex),
    stops.map(([alt]) => `${alt}->${trailColorForAltitude(alt)}`).join(' '));

console.log(`\n${failures ? 'FAIL' : 'PASS'} trail gradient verification (${failures} failed)`);
process.exit(failures ? 1 : 0);
