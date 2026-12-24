import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// ATASOFT desktop ground zoom check.
//
// The Windows scope is the native C++ radar. The web scope has its own 0.1-NM
// zoom-in window limit; the Windows scope goes closer so a ground controller
// can fill the screen with an apron. The old code lowered the floor in App::zoomTo to
// 0.5 NM, but makeProjection still clamped the scale at 1 NM, so the wheel
// stopped at a 2.27 NM window and the apron stayed small.
//
// This checks the C++ floor, every scale site, the controls and the apron
// coverage with the same formula and the real published apron bounds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const common = read('desktop/src/common.h');
const app = cppSource('app');
const radar = cppSource('radar');
const pages = cppSource('pages');
const mainJs = radarSourceText();
const groundView = read('src/groundView.js');
const groundHtml = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js');

let checks = 0;
let failed = 0;
function check(name, condition) {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}`);
    }
}

const floorMatch = /constexpr float MIN_SCOPE_RANGE_NM = ([\d.]+)f;/.exec(common);
const floor = floorMatch ? Number(floorMatch[1]) : NaN;
check('common.h defines the 0.015 NM scope floor', floorMatch && Math.abs(floor - 0.015) < 1e-9);
check('the shared scale helper clamps at the floor',
    common.includes('inline float scopePixelsPerUnit(float radiusPx, float rangeNm)') &&
    common.includes('return radiusPx / (std::max(MIN_SCOPE_RANGE_NM, rangeNm) * SCOPE_NM_UNITS);'));
check('the projection uses the shared scale helper',
    radar.includes('p.scale = scopePixelsPerUnit(scopeRadiusPx(app), app.range);') &&
    radar.includes('return 0.5f * (float)std::min(app.ui.width(), app.ui.height());'));
check('the zoom anchor and heading tool use the shared scope projection',
    radar.includes('scale = scopePixelsPerUnit(radius, rangeNm > 0.0f ? rangeNm : range);') &&
    radar.includes('Projection projection = makeProjection(const_cast<App&>(*this), radarScopeRect);') &&
    app.includes('scopeFrame(baseCx, baseCy, oldScale)') &&
    app.includes('scopeFrame(baseCx, baseCy, newScale, next)') &&
    app.includes('if (scopeToWorld(mouseX, mouseY, wx, wy)) {'));
check('the old one-NM scale clamp is gone',
    !/std::max\(1\.0f, (?:app\.)?range\)/.test(app + radar) &&
    !/std::max\(1\.0f, next\)/.test(app));
check('zoomTo clamps to the shared floor',
    app.includes('const float next = std::clamp(value, MIN_SCOPE_RANGE_NM, maxRange);'));
check('fix symbol and label sizing uses the floor',
    radar.includes('std::max(MIN_SCOPE_RANGE_NM, app.range)'));
check('range buttons keep the 5 NM step with the ground-band fallback',
    app.includes('if (id == "range:+") { zoomTo(steppedScopeRange(range, 5.0f, false)); return; }') &&
    app.includes('if (id == "range:-") { zoomTo(steppedScopeRange(range, 5.0f, true)); return; }'));
check('+ and - keys keep the 2 NM step with the ground-band fallback',
    app.includes('zoomTo(steppedScopeRange(targetRange, 2.0f, true))') &&
    app.includes('zoomTo(steppedScopeRange(targetRange, 2.0f, false))'));
check('wheel zoom keeps the 10% step',
    app.includes('const float factor = wheelAccum > 0.0f ? 0.9f : 1.1f;') &&
    app.includes('zoomTo(targetRange * factor, x, y);'));
check('Home and double-click still reset to 20 NM',
    (app.match(/zoomTo\(20\.0f\)/g) || []).length >= 2);
check('the scale bar steps down for close views',
    radar.includes('barChoices[] = {5.0f, 2.0f, 1.0f, 0.5f, 0.2f, 0.1f, 0.05f, 0.02f}') &&
    !radar.includes('fiveNm') && radar.includes('scopeRangeText(barNm)'));
check('range text keeps decimals at ground ranges',
    common.includes('swprintf(text, 24, L"%g NM", (double)rangeNm);') &&
    app.includes('wideToUtf8(scopeRangeText(range))'));
check('the desktop guide names the close ground range',
    pages.includes('The closest view is a 0.015 NM range'));
check('the web scope uses its 0.1-NM zoom-in limit',
    mainJs.includes('const MAP_MAX_ZOOM_IN_NM = 0.1;') &&
    mainJs.includes('clampMapViewBoxWidth(previousWidth * rawDelta'));
check('the web ground views keep their own zoom limit',
    groundHtml.includes('nextWidth < views.base.width * 0.18') &&
    groundHtml.includes('views.base.width * 9'));

// Controls, using the same rule as steppedScopeRange() in common.h.
const step = (current, stepNm, zoomIn) => {
    const c = current <= 0 ? floor : current;
    if (zoomIn) {
        const additive = c - stepNm;
        return additive >= 0.5 ? additive : c * 0.5;
    }
    return c < 1 ? c * 2 : c + stepNm;
};
const clampRange = (value, max = 20) => Math.min(max, Math.max(floor, value));
const buttonSteps = [];
for (let r = 20, i = 0; i < 40 && r > floor; i++) {
    r = clampRange(step(r, 5, true));
    buttonSteps.push(r);
}
const keySteps = [];
for (let r = 20, i = 0; i < 60 && r > floor; i++) {
    r = clampRange(step(r, 2, true));
    keySteps.push(r);
}
check('range buttons and keys reach the ground floor without a jump',
    buttonSteps.includes(floor) && keySteps.includes(floor) &&
    buttonSteps.every((v, i) => i === 0 || v >= buttonSteps[i - 1] * 0.499) &&
    keySteps.every((v, i) => i === 0 || v >= keySteps[i - 1] * 0.499));
check('range steps above the old 0.5 NM floor stay unchanged',
    step(8, 5, true) === 3 && step(3, 2, true) === 1 && step(2.5, 2, true) === 0.5 &&
    step(20, 5, false) === 25 && step(20, 2, false) === 22);
check('range steps inside the ground band halve and double',
    step(2, 2, true) === 1 && step(0.5, 5, true) === 0.25 &&
    Math.abs(step(floor, 5, false) - floor * 2) < 1e-9);

// Projection coverage with the real apron bounds (airport-layouts.json world
// units) on a full-screen pane and a narrow split pane.
const NM = 33.0714286;
const layouts = JSON.parse(read('public/assets/maps/airport-layouts.json'));
const airBlock = radar.slice(radar.indexOf('const AirportPoint AIRPORTS[]'),
    radar.indexOf('};', radar.indexOf('const AirportPoint AIRPORTS[]')));
const scopeAirports = [...airBlock.matchAll(/\{"([A-Z]{4})"/g)].map((m) => m[1]);
const aprons = [];
for (const icao of scopeAirports) {
    const airport = layouts.airports[icao];
    const world = airport && airport.chart && airport.chart.world;
    if (!world || !airport.elements || !airport.elements.aprons || !airport.elements.aprons.length) continue;
    let best = null;
    for (const apron of airport.elements.aprons) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of apron.points) {
            const wx = world.a * x + world.c * y + world.e;
            const wy = world.b * x + world.d * y + world.f;
            minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
            minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        }
        const box = { icao, w: maxX - minX, h: maxY - minY };
        if (!best || box.w * box.h > best.w * best.h) best = box;
    }
    aprons.push(best);
}
const panes = [{ name: 'full screen', w: 1600, h: 760 }, { name: 'split pane', w: 540, h: 760 }];
let worst = '';
for (const pane of panes) {
    for (const apron of aprons) {
        const radius = Math.min(pane.w, pane.h) * 0.44;
        const scaleAt = (range) => radius / (Math.max(floor, range) * NM);
        const perRangeW = pane.w / scaleAt(1);
        const perRangeH = pane.h / scaleAt(1);
        const fit = Math.max(apron.w / perRangeW, apron.h / perRangeH);
        if (fit < floor - 1e-9 || fit > 20) {
            worst = `${apron.icao} ${pane.name} fit ${fit.toFixed(4)} NM`;
            break;
        }
        const visW = perRangeW * fit;
        const visH = perRangeH * fit;
        if (apron.w > visW + 1e-4 || apron.h > visH + 1e-4) {
            worst = `${apron.icao} ${pane.name} clipped at fit`;
            break;
        }
    }
    if (worst) break;
}
check(`every scope apron fills a ${panes.map((p) => p.name).join(' and ')} scope (${aprons.length} airports)`,
    aprons.length >= 19 && !worst);
const irfd = aprons.find((apron) => apron.icao === 'IRFD');
const bigRadius = Math.min(1600, 760) * 0.44;
const oldVisible = { w: 1600 / (bigRadius / NM), h: 760 / (bigRadius / NM) };
const oldCover = Math.max(irfd.w / oldVisible.w, irfd.h / oldVisible.h);
check('the old 1 NM clamp kept the Rockford apron under half the scope', oldCover < 0.5);
console.log(`  info Rockford apron: old 1 NM clamp showed ${(oldCover * 100).toFixed(0)}% of it; closest window ${(floor / 0.44).toFixed(3)} NM on the short side`);

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    if (worst) console.log(`  ${worst}`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
