#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
// ATASOFT v10 - scope transform (B6 HDG aim), ATCS chip (A5) and shared
// scrollbar (A6) parity checks.
//
// Part 1 reads the sources and proves the single-projection rule:
//   * drawRadar() stores the narrower scope rect (radarScopeRect) next to
//     radarRect, and makeProjection() uses it;
//   * scopeToWorld(), the HDG ac:clear aim and zoomTo()/zoom animation all
//     read the same scope frame (scopeFrame / scopeToWorld), never radarRect;
//   * the C++ ATCS chip copies badge.js renderAtcMapLabels geometry/constants;
//   * settings, chat and notepad scrollbars all call pageScrollbar() and the
//     shared wheel/drag helpers.
//
// Part 2 (when docs/v10-shots/turn21-selftest exists, or ATC24_SELFTEST_OUT
// points at a run) checks the headless self-test JSON:
//   * the HDG click round-trip at 20 NM with the panel docked;
//   * page 12/24, ground IRFD/ITKO/IBTH/IPPH, zoom, fullscreen;
//   * scrollbar geometry/state, frame p95 and idle CPU/redraw counters.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const radar = cppSource('radar');
const app = cppSource('app');
const appHeader = read('desktop/src/app.h');
const pages = cppSource('pages');
const shell = read('desktop/src/shell.cpp');
const badge = read('src/badge.js');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function between(text, start, end) {
    const a = text.indexOf(start);
    if (a < 0) return '';
    const b = text.indexOf(end, a + start.length);
    return b < 0 ? text.slice(a) : text.slice(a, b);
}

// --- 1. B6: one projection for draw, HDG aim and zoom anchor. ---
ok(/void App::drawRadar\(Rect rect\) \{\s*radarRect = rect;\s*radarScopeRect = \{\};/.test(radar),
    'drawRadar does not reset radarScopeRect with radarRect');
const drawRadar = between(radar, 'void App::drawRadar(Rect rect) {', 'const AirportPoint* ap = findAirport(airport);');
ok(!drawRadar.includes('rect.w - 372.0f') &&
    drawRadar.includes('radarScopeRect = rect;') &&
    drawRadar.includes('Projection projection = makeProjection(*this, rect);') &&
    radar.includes('const float panelW = std::min(372.0f, std::max(280.0f, overlay.w - 16.0f));'),
    'drawRadar must keep the full-window scope rect and dock the aircraft panel as an overlay');
const scopeFrame = between(radar, 'bool App::scopeFrame(', 'bool App::scopeToWorld(');
ok(scopeFrame.includes('radarScopeRect.valid()') &&
    scopeFrame.includes('scopeRadiusPx(*this)') &&
    scopeFrame.includes('scopePixelsPerUnit(radius, rangeNm > 0.0f ? rangeNm : range)') &&
    scopeFrame.includes('radarScopeRect.cx()') && scopeFrame.includes('radarScopeRect.cy()'),
    'scopeFrame does not read radarScopeRect');
// Scope ring scale parity (item 6): web fits 40 NM into min(window) so the
// 20 NM ring radius is min(window width, window height) / 2; the desktop
// projection uses the same rule instead of 0.44 x min(scope rect).
const scopeRadius = between(radar, 'float scopeRadiusPx(const App& app) {', 'Projection makeProjection(');
ok(scopeRadius.includes('0.5f * (float)std::min(app.ui.width(), app.ui.height())'),
    'scopeRadiusPx is not min(window width, window height) / 2 (web 20 NM ring rule)');
ok(radar.includes('p.scale = scopePixelsPerUnit(scopeRadiusPx(app), app.range);') &&
    !radar.includes('std::min(rect.w, rect.h) * 0.44f') && !radar.includes('std::min(radarScopeRect.w, radarScopeRect.h) * 0.44f'),
    'makeProjection/scopeFrame still use the 0.44 x scope rect radius');
const scopeToWorld = between(radar, 'bool App::scopeToWorld(', 'void drawGroundCharts(');
ok(scopeToWorld.includes('radarScopeRect.valid()') &&
    scopeToWorld.includes('radarScopeRect.contains(sx, sy)') &&
    scopeToWorld.includes('makeProjection(const_cast<App&>(*this), radarScopeRect)'),
    'scopeToWorld does not use radarScopeRect');
const acClear = between(app, 'if (id == "ac:clear") {', 'if (id == "hdg:toggle") {');
ok(acClear.includes('radarScopeRect.contains(mouseX, mouseY)') &&
    acClear.includes('scopeToWorld(mouseX, mouseY, wx, wy)') &&
    acClear.includes('hdgAimX = (float)wx;') && acClear.includes('hdgAimY = (float)wy;'),
    'ac:clear HDG aim does not use scopeToWorld');
ok(!acClear.includes('radarRect.cx()') && !acClear.includes('radarRect.w, radarRect.h'),
    'ac:clear HDG aim still computes from radarRect');
const zoomTo = between(app, 'void App::zoomTo(float value, float anchorX, float anchorY) {', 'void App::wheel(');
ok(zoomTo.includes('radarScopeRect.valid()') &&
    zoomTo.includes('scopeFrame(baseCx, baseCy, scale)') &&
    zoomTo.includes('zoomWorldX = (anchorX - (baseCx + panX)) / scale;'),
    'zoomTo does not anchor on the scope frame');
const zoomAnim = between(app, 'if (std::fabs(targetRange - range) > 0.002f) {', '// Fling inertia');
ok(zoomAnim.includes('scopeFrame(baseCx, baseCy, oldScale)') &&
    zoomAnim.includes('scopeFrame(baseCx, baseCy, newScale, next)') &&
    zoomAnim.includes('panX = zoomAnchorX - baseCx - (float)zoomWorldX * newScale;'),
    'zoom animation does not anchor on the scope frame');
ok(!/radarRect\.w, radarRect\.h\) \* 0\.44f/.test(app) && !/radarRect\.cx\(\) \+ panX/.test(app),
    'app.cpp still derives a scope projection from radarRect');
const hdgDraw = between(radar, 'void drawHdgTool(', '// ');
ok(hdgDraw.includes('toScreen(p, app.hdgAimX, app.hdgAimY)'),
    'drawHdgTool no longer projects hdgAim with the scope projection');
ok(appHeader.includes('Rect radarScopeRect;') &&
    appHeader.includes('bool scopeFrame(float& baseCx, float& baseCy, float& scale, float rangeNm = -1.0f) const;'),
    'app.h lacks radarScopeRect/scopeFrame');
ok(shell.includes('void App::draw()') && radar.includes('radarRect = rect;'),
    'scope geometry landmarks missing');

// --- 2. A5: IRFD ATCS (n) chip ported 1:1 from badge.js. ---
const atcWeb = between(badge, 'export function renderAtcMapLabels(data) {', 'export function refreshMapDecorationsForZoom()');
ok(atcWeb.includes('data.filter(c => c.holder && c.airport)') &&
    atcWeb.includes('const label = `${icao} ATCS (${controllers.length})`;') &&
    atcWeb.includes('const w = (label.length * 6.6 + 12) * u, h = 19 * u;') &&
    atcWeb.includes('const anchorX = field.x + 10 * u;') &&
    atcWeb.includes('let anchorY = field.y + 26 * u;') &&
    atcWeb.includes('guard < 12 && overlaps(box)') &&
    atcWeb.includes('anchorY += h + 3 * u;') &&
    atcWeb.includes("rect.setAttribute('rx', 3 * u);") &&
    atcWeb.includes("text.setAttribute('font-size', 11.5 * u);") &&
    atcWeb.includes("text.setAttribute('font-weight', '700');"),
    'web ATCS chip geometry changed (baseline for the C++ port)');
const atcCpp = between(radar, 'void drawAtcChips(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {', '// Port of main.js drawRunwayAid()');
// Turn 22: the chip box geometry lives once in atcChipBox() and is shared by
// drawAtcChips() and the drawAircraft() label obstacles.
const atcChip = between(radar, 'AtcChipBox atcChipBox(float pointX', '// v10.0.0 web parity: `IRFD ATCS (n)` chip');
ok(atcCpp.includes('if (c.holder.empty() || c.airport.empty()) continue;') &&
    atcCpp.includes('centreFieldFor(c.airport, "")') &&
    atcCpp.includes('std::string(g.field->code) + " ATCS (" + std::to_string(g.count) + ")"') &&
    atcCpp.includes('atcChipBox(point.x, point.y, g.field->code, g.count, u, placed)') &&
    atcCpp.includes('ui.fill(rect, chipFill, 3.0f);') &&
    atcCpp.includes('11.5f, true, Align::Center, true, true, Align::Center, nullptr, 700') &&
    atcChip.includes('std::string labelUtf8 = fieldCode + " ATCS (" + std::to_string(count) + ")";') &&
    atcChip.includes('((float)labelUtf8.size() * 6.6f + 12.0f) * u') &&
    atcChip.includes('const float h = 19.0f * u;') &&
    atcChip.includes('const float anchorX = pointX + 10.0f * u;') &&
    atcChip.includes('float anchorY = pointY + 26.0f * u;') &&
    atcChip.includes('guard < 12') && atcChip.includes('anchorY += h + 3.0f * u;') &&
    radar.includes('const AtcChipBox box = atcChipBox(pt.x, pt.y, g.field->code, g.count, u, chipPlaced);'),
    'C++ ATCS chip is not a 1:1 port of badge.js renderAtcMapLabels');
// Turn 23: the badge (and its hover popover) is the top overlay layer, so it
// is drawn right after drawAtcChips, like the web DOM badge above the SVG.
ok(radar.includes('drawAtcChips(*this, ui, projection, *snap);\n    drawPostureBadge(*this, ui, projection, *snap);'),
    'drawRadar does not draw the posture badge (popover layer) right after drawAtcChips');
ok(/8\.0f \/ 255\.0f, 13\.0f \/ 255\.0f, 19\.0f \/ 255\.0f, 0\.88f/.test(atcCpp),
    'C++ ATCS chip fill is not rgba(8,13,19,0.88)');
const badgeCss = read('public/style-v10-redesign.css');
ok(badgeCss.includes('.atc-airport-btn rect { fill: rgba(8, 13, 19, 0.88); stroke: var(--v10-line-strong);') &&
    badgeCss.includes('.atc-airport-btn text { fill: var(--v10-dim);'),
    'web ATCS chip colours changed (baseline for the C++ port)');

// --- 3. A6: settings, chat and notepad use the shared scrollbar helper. ---
const pageScrollbar = between(pages, 'Rect App::pageScrollbar(', 'float App::scrollbarValueForY(');
ok(pageScrollbar.includes('hit(track, id);') && pageScrollbar.includes('body.right() - 3.0f'),
    'pageScrollbar helper changed shape');
ok(pages.includes('trafficScrollTrack = pageScrollbar(body, trafficContentH, trafficViewH, scrollTraffic, "traffic:scroll");') &&
    pages.includes('airportScrollTrack = pageScrollbar(body, airportContentH, airportViewH, scrollAirport, "airport:scroll");'),
    'traffic/airport scrollbars do not use pageScrollbar');
ok(pages.includes('chatScrollTrack = pageScrollbar(list, chatContentH, chatViewH, maxScroll - scrollChat, "chat:scroll");'),
    'chat scrollbar does not use pageScrollbar');
ok(pages.includes('notepadScrollTrack = pageScrollbar(body, notepadContentH, notepadViewH, notepadScroll, "notepad:scroll");'),
    'notepad scrollbar does not use pageScrollbar');
ok(pages.includes('settingsScrollTrack = pageScrollbar(panel, settingsContentH + 28.0f, panel.h, scrollSettings, "settings:scroll");'),
    'settings scrollbar does not use pageScrollbar');
ok(!pages.includes('list.right() - 4.0f') && !pages.includes('track.w, thumbH}, palette::BORDER_STRONG') &&
    !pages.includes('panel.right() - 7.0f'),
    'pages.cpp still has a private scrollbar drawing block');
const wheel = between(app, 'void App::wheel(float delta, float x, float y) {', 'if (page == 22 && (pageOnly || split) && layoutRect.contains(x, y))');
ok(wheel.includes('notepadScroll = wheelScroll(notepadScroll, notepadContentH, notepadViewH, delta);') &&
    wheel.includes('scrollSettingsTarget = wheelScroll(scrollSettingsTarget, settingsContentH + 28.0f, settingsPanelRect.h, delta);') &&
    wheel.includes('scrollChat = maxScroll - wheelScroll(maxScroll - scrollChat, chatContentH, chatViewH, delta);'),
    'wheel does not use the shared wheelScroll for notepad/settings/chat');
ok(app.includes('app->scrollChat = std::clamp(chatMax - App::scrollbarValueForY(app->chatScrollTrack, app->mouseY, app->chatContentH, app->chatViewH), 0.0f, chatMax);') &&
    app.includes('app->notepadScroll = App::scrollbarValueForY(app->notepadScrollTrack, app->mouseY, app->notepadContentH, app->notepadViewH);') &&
    app.includes('app->scrollSettings = App::scrollbarValueForY(app->settingsScrollTrack, app->mouseY, app->settingsContentH + 28.0f, app->settingsPanelRect.h);'),
    'drag paths do not use scrollbarValueForY for chat/notepad/settings');
ok(app.includes('const bool chatBar = it->id == "chat:scroll";') &&
    app.includes('const bool notepadBar = it->id == "notepad:scroll";') &&
    app.includes('if (!trafficBar && !overviewBar && !chatBar && !notepadBar) break;') &&
    app.includes('app->draggingChatScroll = false;') && app.includes('app->draggingNotepadScroll = false;'),
    'WM_LBUTTONDOWN/UP/CAPTURECHANGED do not handle chat/notepad scrollbar drags with topmost-control priority');

// --- 3b. Zoom-out ceiling, label deconflict step and ground clip balance. ---
const zoomClamp = between(app, 'void App::zoomTo(float value, float anchorX, float anchorY) {', 'const float next = std::clamp(value, MIN_SCOPE_RANGE_NM, maxRange);');
ok(zoomClamp.includes('const float maxRange = 20.0f;') && !zoomClamp.includes('radius / SCOPE_NM_UNITS'),
    'zoomTo does not clamp zoom-out at the fitted 20 NM ceiling (web clampMapViewBoxWidth)');
const labelConst = between(radar + '\n' + read('desktop/src/radar_internal.h'), 'constexpr float LABEL_MIN_STEP_PX', ';');
const webLabel = read('src/labelDeconflict.js').match(/export const DECONFLICT_MIN_STEP_PX = (\d+(?:\.\d+)?);/);
ok(labelConst.includes('15.0f') && webLabel && webLabel[1] === '15',
    'C++ label solver minimum step differs from web DECONFLICT_MIN_STEP_PX (15 px)');
// --- 3c. Turn 22: scope centre parity, ring labels, ground camera controls. ---
const radarBoot = read('src/radarBoot.js');
ok(radarBoot.includes('ctx.RANGE_RING_MIN_PX = 65;') && radar.includes('if (radius < 65.0f) continue;'),
    'range ring visibility threshold differs from web RANGE_RING_MIN_PX (65 px)');
ok(radar.includes('label + L" NM", palette::RING_LABEL, 10.0f, false, Align::Center, true, false, Align::Center)') &&
    !radar.includes('projection.cx + 5, projection.cy - radius - 13'),
    'range ring label is not the web 12 o\'clock inside-ring label (centred, 10 px)');
ok(shell.includes('radarUnderChrome') &&
    shell.includes('drawRadar(Rect(0, 0, (float)ui.width(), (float)ui.height()))') &&
    shell.includes('if (!radarUnderChrome) {'),
    'main scope is not drawn on the full-window radar view rect under the chrome');
ok(pages.includes('"layout:toggle"') && pages.includes('"layout:flip"') && pages.includes('"layout:tilt"') && pages.includes('"layout:fit"') &&
    pages.includes('"layout:rotcw"') && pages.includes('"layout:rotccw"') && pages.includes('"layout:reset"') &&
    app.includes('if (id == "layout:toggle")') && app.includes('if (id == "layout:flip")') && app.includes('if (id == "layout:tilt")') &&
    app.includes('if (id == "layout:rotcw")') && app.includes('if (id == "layout:rotccw")') && app.includes('if (id == "layout:reset")') &&
    !pages.includes('ui.worldCamera(') &&
    appHeader.includes('static float groundCameraFit(float stageW, float stageH, float rotDeg, int tilt,') &&
    appHeader.includes('static void groundProjectPoint(float localX, float localY, float stageW, float stageH,') &&
    appHeader.includes('1300.0f / (1300.0f - z1)') &&
    pages.includes('const float camFit = groundCameraFit(canvas.w, canvas.h, camRot, camTilt);') &&
    pages.includes('groundProjectPoint(lx, ly, canvas.w, canvas.h, camRot, camTilt, groundFlip, camFit, sx, sy);') &&
    pages.includes('if (page == 22) {') && pages.includes('drawGroundLayout(gbody);'),
    'ground view camera controls (LAYOUT / FLIP / TILT / ROT / RESET / FIT), shared perspective camera or compact ground pane are not wired');
ok(pages.includes('if (groundLayoutOn) {') && pages.includes('LAYOUT: OFF') && pages.includes('const float atisCardW = std::min(445.3f, body.w);') && pages.includes('m.preH = 20.0f + (float)atisVerbatimLines(report).size() * 18.0f;'),
    'ground LAYOUT overlay gate or web ATIS card geometry missing');
const groundLayout = between(pages, 'void App::drawGroundLayout(Rect body) {', '\n}\n\n} // namespace atc');
ok((groundLayout.match(/\.clip\(/g) || []).length === 2 && /DRAG: PAN[\s\S]*ui\.clipPop\(\);\s*(#ifdef ATC24_QA_BUILD\s*qaGroundNativeFrames\++;\s*#endif\s*)?$/.test(groundLayout),
    'drawGroundLayout does not pop its outer body clip (EndDraw D2DERR_PUSH_POP_UNBALANCED)');

// --- 4. Runtime artifacts from the headless self-test (optional but checked
//        whenever the evidence folder exists). ---
const dir = process.env.ATC24_SELFTEST_OUT || path.join(root, 'docs', 'v10-shots', 'turn23-selftest');
if (fs.existsSync(dir)) {
    const load = (name) => {
        const file = path.join(dir, name + '.json');
        if (!fs.existsSync(file)) { failures.push(`missing selftest state ${name}.json`); checks++; return null; }
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
        catch (e) { failures.push(`invalid JSON ${name}.json: ${e.message}`); checks++; return null; }
    };
    const s = {};
    for (const name of ['00-start', '01-board', '02-radar', '03-traffic', '04-radar-after-traffic', '05-airport-overview',
        '06-radar-after-overview', '03b-tracked', '07-ground-IRFD', '08-range-in', '09-range-out', '27-radar-10nm', '28-radar-back-20nm',
        '10-selected', '11-hdg-armed',
        '12-hdg-aimed', '13-panel-closed', '14-wheel-in', '15-wheel-out', '16-fullscreen', '17-fullscreen-off',
        '29-ground-zoomed', '30-ground-fit', '31-ground-layout-off', '32-ground-layout-on', '33-ground-flip', '34-ground-tilt',
        '35-ground-camera-reset',
        '18-ground-ITKO', '19-ground-IBTH', '20-ground-IPPH', '21-settings-open', '22-settings-scrolled',
        '23-notepad-open', '24-notepad-scrolled', '25-chat-open', '26-chat-scrolled', '36-atis-board']) {
        s[name] = load(name);
    }
    if (s['00-start']) {
        ok(s['00-start'].page === 0 && s['00-start'].split === false && s['00-start'].hitCount > 5,
            `start state is not the radar (page=${s['00-start'].page} split=${s['00-start'].split} hits=${s['00-start'].hitCount})`);
    }
    if (s['01-board']) ok(s['01-board'].page === 1, 'BOARD tab click did not open page 1');
    if (s['02-radar']) ok(s['02-radar'].page === 0 && s['02-radar'].split === false, 'RADAR tab click did not return to the scope');
    if (s['03-traffic']) ok(s['03-traffic'].page === 12, 'A/C counter click did not open page 12');
    if (s['04-radar-after-traffic']) ok(s['04-radar-after-traffic'].page === 0, 'RADAR tab did not leave page 12');
    if (s['05-airport-overview']) ok(s['05-airport-overview'].page === 24 && s['05-airport-overview'].airport === 'IRFD', 'station menu did not open AIRPORT OVERVIEW (page 24)');
    if (s['03b-tracked']) ok(s['03b-tracked'].page === 12 && s['03b-tracked'].pageOnly === false, `TRACKED chip click did not open page 12 (page=${s['03b-tracked'].page})`);
    if (s['06-radar-after-overview']) ok(s['06-radar-after-overview'].page === 0, 'RADAR tab did not leave page 24');
    if (s['07-ground-IRFD']) ok(s['07-ground-IRFD'].page === 22 && s['07-ground-IRFD'].split === true && s['07-ground-IRFD'].airport === 'IRFD', 'GROUND tab did not open the IRFD ground split');
    if (s['08-range-in'] && s['09-range-out']) {
        ok(s['08-range-in'].range < 19.5 && s['08-range-in'].range > 10 && Math.abs(s['08-range-in'].targetRange - s['08-range-in'].range) < 0.3, `range - did not zoom in (range=${s['08-range-in'].range})`);
        ok(Math.abs(s['09-range-out'].range - 20) < 0.3, `range + did not return to the fitted 20 NM ceiling (range=${s['09-range-out'].range})`);
    }
    if (s['10-selected']) ok(String(s['10-selected'].selected).length > 0, 'aircraft click did not select an aircraft');
    if (s['11-hdg-armed']) ok(s['11-hdg-armed'].hdgTool === true, 'HDG chip click did not arm the vector tool');
    if (s['12-hdg-aimed']) {
        const a = s['12-hdg-aimed'];
        const f = a.scopeFrame || {};
        ok(a.hdgAim === true, 'HDG click did not set hdgAim');
        ok(f.ok === true && f.scale > 0, 'scope frame missing in 12-hdg-aimed');
        if (f.ok && f.scale > 0) {
            // Independent projection from scope rect + shared constants.
            const indepScale = (0.5 * Math.min(a.window.clientW, a.window.clientH)) / (a.range * 33.0714286);
            const scx = a.radarScopeRect.x + a.radarScopeRect.w / 2;
            const scy = a.radarScopeRect.y + a.radarScopeRect.h / 2;
            const expX = a.airportWorld.x + (a.lastClickX - scx) / indepScale;
            const expY = a.airportWorld.y + (a.lastClickY - scy) / indepScale;
            ok(Math.abs(a.panX) < 0.01 && Math.abs(a.panY) < 0.01 && Math.abs(f.scale - indepScale) < 1e-4,
                `scopeFrame scale ${f.scale} != independent ${indepScale} (or pan is not zero)`);
            ok(Math.abs(a.hdgAimX - expX) < 0.05 && Math.abs(a.hdgAimY - expY) < 0.05,
                `HDG aim ${a.hdgAimX.toFixed(3)},${a.hdgAimY.toFixed(3)} != clicked world ${expX.toFixed(3)},${expY.toFixed(3)} (independent projection, docked panel)`);
            ok(Math.abs(a.lastClickX - (scx + 150)) < 2.0 && Math.abs(a.lastClickY - (scy + 80)) < 2.0,
                `HDG click point ${a.lastClickX},${a.lastClickY} is not the intended scope point`);
            // Turn 22: the docked aircraft panel is an overlay on the right
            // 372 px, so the scope keeps the full radar rect and its centre is
            // the window centre (720,450) with the panel open.
            ok(a.radarScopeRect.w === a.radarRect.w && a.radarScopeRect.h === a.radarRect.h &&
               Math.abs(scx - a.window.clientW / 2) <= 0.5 && Math.abs(scy - a.window.clientH / 2) <= 0.5,
               'aircraft panel dock must overlay the scope, not move its centre');
        }
    }
    if (s['13-panel-closed']) ok(String(s['13-panel-closed'].selected).length === 0 && s['13-panel-closed'].hdgTool === false, 'double click did not close the panel');
    if (s['14-wheel-in'] && s['15-wheel-out']) {
        ok(s['14-wheel-in'].range < 19.5, `wheel in did not zoom (range=${s['14-wheel-in'].range})`);
        ok(Math.abs(s['15-wheel-out'].range - 20) < 0.4, `wheel out did not return to 20 NM (range=${s['15-wheel-out'].range})`);
    }
    if (s['16-fullscreen'] && s['17-fullscreen-off']) {
        ok(s['16-fullscreen'].fullscreen === true && s['16-fullscreen'].window.left === 0 && s['16-fullscreen'].window.top === 0 &&
            s['16-fullscreen'].window.clientW > s['17-fullscreen-off'].window.clientW && s['16-fullscreen'].window.clientH > s['17-fullscreen-off'].window.clientH + 100,
            `fullscreen button did not enlarge the client (${s['16-fullscreen'].window.clientW}x${s['16-fullscreen'].window.clientH} vs ${s['17-fullscreen-off'].window.clientW}x${s['17-fullscreen-off'].window.clientH})`);
        ok(s['17-fullscreen-off'].fullscreen === false && s['17-fullscreen-off'].window.clientW === s['00-start'].window.clientW && s['17-fullscreen-off'].window.clientH === s['00-start'].window.clientH,
            'F11 did not return to the windowed client');
    }
    for (const [name, icao] of [['18-ground-ITKO', 'ITKO'], ['19-ground-IBTH', 'IBTH'], ['20-ground-IPPH', 'IPPH']]) {
        if (s[name]) ok(s[name].page === 22 && s[name].split === true && s[name].airport === icao, `${name} is not the ${icao} ground split (page=${s[name].page} airport=${s[name].airport})`);
    }
    if (s['21-settings-open'] && s['22-settings-scrolled']) {
        ok(s['21-settings-open'].overlays.settingsOpen === true && s['21-settings-open'].scroll.settingsTrack.h > 0, 'settings overlay/scrollbar track missing');
        ok(s['22-settings-scrolled'].scroll.scrollSettings > s['21-settings-open'].scroll.scrollSettings, 'settings scrollbar click did not scroll');
    }
    if (s['23-notepad-open'] && s['24-notepad-scrolled']) {
        const a = s['23-notepad-open'].scroll;
        const b = s['24-notepad-scrolled'].scroll;
        ok(s['23-notepad-open'].overlays.notepadOpen === true && a.notepadContentH > a.notepadViewH && a.notepadTrack.h > 0,
            'notepad overlay has no shared scrollbar track');
        ok(b.notepadScroll > 0 && Math.abs(b.notepadScroll - 0.5 * (a.notepadContentH - a.notepadViewH)) < 0.2 * (a.notepadContentH - a.notepadViewH),
            `notepad scrollbar click did not map to half scroll (scroll=${b.notepadScroll})`);
    }
    if (s['25-chat-open']) {
        const c = s['25-chat-open'].scroll;
        ok(s['25-chat-open'].overlays.chatOpen === true && s['25-chat-open'].overlays.notepadOpen === false, 'chat overlay did not open or notepad:close was swallowed by the scrollbar');
        ok(c.chatContentH > c.chatViewH + 20 && c.chatTrack.h > 0, `chat scrollbar track missing when chat overflows (contentH=${c.chatContentH} viewH=${c.chatViewH} trackH=${c.chatTrack.h})`);
        if (s['26-chat-scrolled']) {
            const b = s['26-chat-scrolled'].scroll;
            const chatMax = c.chatContentH - c.chatViewH;
            ok(b.scrollChat > 0 && Math.abs(b.scrollChat - 0.5 * chatMax) < 0.2 * chatMax, `chat scrollbar drag did not map to half scroll (scroll=${b.scrollChat}, max=${chatMax})`);
        }
    }
    ok(['07-ground-IRFD', '18-ground-ITKO', '19-ground-IBTH', '20-ground-IPPH'].every((n) => s[n] && s[n].groundNativeFrames > 0),
        'native ground chart draw counter is 0 in a ground state (blank right pane)');
    if (s['00-start'] && s['00-start'].scopeFrame && s['00-start'].scopeFrame.ok) {
        const a = s['00-start'];
        const ring20 = 20 * 33.0714286 * a.scopeFrame.scale;
        const webRing20 = 0.5 * Math.min(a.window.clientW, a.window.clientH);
        ok(Math.abs(ring20 - webRing20) < 0.5,
            `20 NM ring radius ${ring20.toFixed(1)} px != web rule min(window)/2 = ${webRing20.toFixed(1)} px`);
        ok(Math.abs(a.scopeFrame.baseCx - a.window.clientW / 2) <= 0.5 && Math.abs(a.scopeFrame.baseCy - a.window.clientH / 2) <= 0.5 &&
            a.radarScopeRect.x === 0 && a.radarScopeRect.y === 0 && a.radarScopeRect.w === a.window.clientW && a.radarScopeRect.h === a.window.clientH,
            `scope centre ${a.scopeFrame.baseCx.toFixed(1)},${a.scopeFrame.baseCy.toFixed(1)} is not the window centre ${(a.window.clientW / 2).toFixed(1)},${(a.window.clientH / 2).toFixed(1)} (scope rect ${a.radarScopeRect.x},${a.radarScopeRect.y} ${a.radarScopeRect.w}x${a.radarScopeRect.h})`);
        ok(a.labelBadgeOverlaps === 0 && s['10-selected'] && s['10-selected'].labelBadgeOverlaps === 0,
            `data block overlaps the posture badge (00-start=${a.labelBadgeOverlaps} 10-selected=${s['10-selected'] ? s['10-selected'].labelBadgeOverlaps : '?'})`);
        const sel = s['10-selected'];
        ok(sel && sel.scopeFrame && sel.scopeFrame.ok && Math.abs(sel.scopeFrame.baseCx - sel.window.clientW / 2) <= 0.5 &&
            Math.abs(sel.scopeFrame.baseCy - sel.window.clientH / 2) <= 0.5 && sel.radarScopeRect.x === 0 && sel.radarScopeRect.y === 0 &&
            sel.radarScopeRect.w === sel.window.clientW && sel.radarScopeRect.h === sel.window.clientH,
            `selecting an aircraft moves the scope centre: 10-selected centre ${sel && sel.scopeFrame ? sel.scopeFrame.baseCx + ',' + sel.scopeFrame.baseCy : '?'} rect ${sel ? sel.radarScopeRect.w + 'x' + sel.radarScopeRect.h : '?'}`);
    }
    if (s['27-radar-10nm'] && s['28-radar-back-20nm']) {
        ok(Math.abs(s['27-radar-10nm'].range - 10) < 0.25 && Math.abs(s['28-radar-back-20nm'].range - 20) < 0.3,
            `10 NM zoom pair failed (${s['27-radar-10nm'].range} -> ${s['28-radar-back-20nm'].range})`);
    }
    if (s['07-ground-IRFD'] && s['29-ground-zoomed'] && s['30-ground-fit'] && s['31-ground-layout-off'] && s['32-ground-layout-on'] &&
        s['33-ground-flip'] && s['34-ground-tilt'] && s['35-ground-camera-reset']) {
        const g0 = s['07-ground-IRFD'].ground, gz = s['29-ground-zoomed'].ground, gf = s['30-ground-fit'].ground;
        ok(g0 && gz && gf && gz.viewW < g0.viewW * 0.95 && Math.abs(gf.viewW - g0.viewW) < 0.01 && Math.abs(gf.viewX - g0.viewX) < 0.01,
            `ground FIT did not restore the published view (${g0 && g0.viewW} -> ${gz && gz.viewW} -> ${gf && gf.viewW})`);
        ok(g0 && g0.layoutOn === true && s['31-ground-layout-off'].ground.layoutOn === false && s['32-ground-layout-on'].ground.layoutOn === true,
            'ground LAYOUT toggle state did not change');
        ok(s['33-ground-flip'].ground.flip === true && s['32-ground-layout-on'].ground.flip === false, 'ground FLIP state did not change');
        ok(s['34-ground-tilt'].ground.tilt === 15 && s['35-ground-camera-reset'].ground.tilt === 0, 'ground TILT did not step 0 -> 15 -> ... -> 0');
        ok(s['35-ground-camera-reset'].ground.layoutOn === true && s['35-ground-camera-reset'].ground.flip === false && s['35-ground-camera-reset'].ground.tilt === 0,
            'ground camera did not reset to LAYOUT on / FLIP off / TILT 0');
    }
    if (s['36-atis-board']) {
        ok(s['36-atis-board'].page === 0 && s['36-atis-board'].split === true && s['36-atis-board'].atisCount === 3,
            `ATIS board list state wrong (page=${s['36-atis-board'].page} split=${s['36-atis-board'].split} atis=${s['36-atis-board'].atisCount})`);
    }
    const framesFile = path.join(dir, 'frames.json');
    if (fs.existsSync(framesFile)) {
        const fr = JSON.parse(fs.readFileSync(framesFile, 'utf8'));
        ok(fr.frames === 90 && fr.bench_valid === true && fr.cpu_p95_ms > 0 && fr.cpu_max_ms >= fr.cpu_p95_ms &&
            fr.main_p95_ms > 0 && fr.p95_ms > 0 && fr.max_ms >= fr.p95_ms,
            `frame metrics incomplete (frames=${fr.frames} cpu_p95=${fr.cpu_p95_ms} cpu_max=${fr.cpu_max_ms} main_p95=${fr.main_p95_ms} wall_p95=${fr.p95_ms} wall_max=${fr.max_ms})`);
        ok(typeof fr.meets_60fps === 'boolean', 'meets_60fps verdict missing');
        if (fr.meets_60fps !== true) {
            console.log(`  60 FPS budget NOT MET on the offscreen software path: process CPU p95=${fr.cpu_p95_ms} ms max=${fr.cpu_max_ms} ms; main-thread CPU p95=${fr.main_p95_ms} ms; wall p95=${fr.p95_ms} ms max=${fr.max_ms} ms; system CPU=${fr.system_cpu_percent}%`);
        }
    } else { failures.push('missing selftest frames.json'); checks++; }
    const idleFile = path.join(dir, 'idle.json');
    if (fs.existsSync(idleFile)) {
        const idle = JSON.parse(fs.readFileSync(idleFile, 'utf8'));
        ok(idle.wall_ms >= 5500 && idle.redraws_per_sec <= 3.0 && idle.draws === 0,
            `idle redraw rate is not stopped (redraw requests/s=${idle.redraws_per_sec}, draws=${idle.draws})`);
        ok(idle.bridge_posts === 0, `idle ground bridge posts = ${idle.bridge_posts}`);
        ok(idle.cpu_percent < 25, `idle CPU ${idle.cpu_percent}% is too high`);
    } else { failures.push('missing selftest idle.json'); checks++; }
}

if (failures.length === 0) {
    console.log(`PASS (${checks} scope/ATCS/scrollbar checks)`);
    process.exit(0);
}
console.log(`FAIL (${failures.length} of ${checks})`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(1);
