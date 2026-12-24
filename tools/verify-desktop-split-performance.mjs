import { cppSource } from './cpp-source.mjs';
// 9.1.3: split ground view input routing and repaint performance guards.
// The native scope sits beside the WebView2 ground page. Wheel and zoom keys
// must reach the scope even while the child owns focus, and the split paint
// loop must not rebuild the fleet/ground DOM/text layouts every frame.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const app = cppSource('app');
const appHeader = read('desktop/src/app.h');
const shell = read('desktop/src/shell.cpp');
const ui = read('desktop/src/ui.cpp');
const uiHeader = read('desktop/src/ui.h');
const browser = read('desktop/src/browser.cpp');
const ground = read('public/ground-view.html') + '\n' + read('public/assets/ground-view-page.js');
const pages = cppSource('pages');

let checks = 0;
const failures = [];
function ok(condition, label) {
    checks++;
    if (!condition) failures.push(label);
}

const routeStart = app.indexOf('bool App::routeSplitGroundInput(MSG& message)');
const routeEnd = app.indexOf('void App::speak(', routeStart);
const route = routeStart >= 0 && routeEnd > routeStart ? app.slice(routeStart, routeEnd) : '';

ok(routeStart >= 0 && appHeader.includes('bool routeSplitGroundInput(MSG& message);'),
    'split ground input router is not declared/defined');
ok(/while \(GetMessageW\(&message, nullptr, 0, 0\) > 0\) \{[\s\S]{0,600}?routeSplitGroundInput\(message\)/.test(app),
    'the message pump does not route split-ground input before dispatch');
ok(route.includes('if (page != 22 || !split) return false;'),
    'input routing must be limited to the split ground view');
ok(route.includes('WM_MOUSEWHEEL') && route.includes('radarRect.contains(x, y)') &&
   route.includes('wheel((float)GET_WHEEL_DELTA_WPARAM(message.wParam), x, y);'),
    'wheel over the radar pane is not routed to scope zoom');
ok(route.includes('browserViewRect.contains(x, y)') && route.includes('ChildWindowFromPointEx') &&
   route.includes('SendMessageW(child, WM_MOUSEWHEEL'),
    'wheel over the WebView2 ground pane is not forwarded to the ground page');
ok(['VK_OEM_PLUS', 'VK_ADD', 'VK_OEM_MINUS', 'VK_SUBTRACT', 'VK_HOME',
    'VK_LEFT', 'VK_RIGHT', 'VK_UP', 'VK_DOWN'].every(key => route.includes(key)) &&
   route.includes('handleKey(key);'),
    'zoom/pan keys are not routed to the radar pane while WebView2 owns focus');
ok(route.includes('message.hwnd != hwnd') && route.includes('GetCursorPos'),
    'key routing does not handle WebView2 focus with the pointer on the radar');
ok(app.includes('if (page == 22 && (pageOnly || split) && layoutRect.contains(x, y))') &&
   app.includes('const float nextW = layoutViewW * factor;') &&
   app.includes('layoutDragging = true;') && app.includes('layoutViewX -='),
    'ground panel wheel zoom/pan was changed or removed');
ok(app.includes('app->radarRect.contains(app->mouseX, app->mouseY) &&') &&
   app.includes('app->draggingRadar = true;') && app.includes('app->panX += dx;'),
    'radar drag pan is missing');
ok(app.includes('if (key == VK_OEM_PLUS || key == VK_ADD) { zoomTo(steppedScopeRange(targetRange, 2.0f, true)); return; }') &&
   app.includes('if (key == VK_OEM_MINUS || key == VK_SUBTRACT) { zoomTo(steppedScopeRange(targetRange, 2.0f, false)); return; }'),
    'radar keyboard zoom shortcuts were changed');

// Performance: one evaluated snapshot per tick, throttled split paint loop,
// cached DirectWrite layouts, cached ground-page address and reused SVG nodes.
ok(appHeader.includes('const Snapshot* snapshotRaw = nullptr;') && appHeader.includes('DWORD snapshotTick = 0;') &&
   shell.includes('snapshotRaw == raw.get() && snapshotTick == now') &&
   shell.includes('return renderSnapshot;') && shell.includes('snapshotQa == qaPreview'),
    'snapshot() is not cached per tick/raw snapshot');
ok(/if \(!noSnapshotCache && renderSnapshot && snapshotRaw == raw\.get\(\) && snapshotTick == now[\s\S]{0,200}snapshotOverlayRev == boardOverlayRev\) \{[\s\S]{0,80}?return renderSnapshot;[\s\S]{0,520}\*renderSnapshot = \*raw;/.test(shell),
    'snapshot cache is not invalidated for new raw data/ticks');
ok(appHeader.includes('DWORD splitFrameAt = 0;') && appHeader.includes('DWORD splitIdlePaintAt = 0;'),
    'split repaint budget fields are missing');
const frameStart = app.indexOf('void App::frame()');
const frame = frameStart >= 0 && routeStart > frameStart ? app.slice(frameStart, routeStart) : '';
ok(frame.includes('if (IsIconic(hwnd)) return;'), 'frame() still paints while the window is minimized');
ok(frame.includes('const bool splitGround = page == 22 && split;') &&
   frame.includes('splitFrameAt != 0 && (DWORD)(frameNow - splitFrameAt) < 30') &&
   frame.includes('if (splitGround) splitFrameAt = frameNow;'),
    'split animation frame loop is not capped to ~30 Hz');
const tickStart = app.indexOf('void App::tick()');
const tickEnd = app.indexOf('void App::pushGroundTraffic(', tickStart);
const tick = tickStart >= 0 && tickEnd > tickStart ? app.slice(tickStart, tickEnd) : '';
ok(tick.includes('if (IsIconic(hwnd)) return;') && tick.includes('if (page == 22 && split)') &&
   tick.includes('if (repaintNow < animationUntil) { invalidate(); return; }') &&
   tick.includes('repaintNow - splitIdlePaintAt >= 500'),
    'split idle repaint is not throttled while live animation is kept');
ok(uiHeader.includes('std::unordered_map<std::wstring, IDWriteTextLayout*> m_layouts;') &&
   uiHeader.includes('std::unordered_map<std::wstring, float> m_textWidths;') &&
   ui.includes('IDWriteTextLayout* Ui::layoutFor(') &&
   ui.includes('m_target->DrawTextLayout('),
    'DirectWrite text layout/width cache is missing');
ok(ui.includes('for (auto& [key, layout] : m_layouts) if (layout) layout->Release();') &&
   ui.includes('if (m_layouts.size() >= 6000)') && ui.includes('if (m_textWidths.size() >= 8000)'),
    'text cache release/bounds are missing');
const isGroundStart = browser.indexOf('bool AtcBrowser::Impl::isGroundPage() const {');
const isGroundEnd = isGroundStart >= 0 ? browser.indexOf('\n}', isGroundStart) : -1;
const isGround = isGroundStart >= 0 && isGroundEnd > isGroundStart ? browser.slice(isGroundStart, isGroundEnd) : '';
ok(browser.includes('bool groundPage = false;') &&
   browser.includes('const bool groundDocument = groundNavigation && browserGroundDocumentUrl(source);') &&
   browser.includes('groundPage = groundDocument;') &&
   isGround.includes('return groundPage && !navigationFailed;') &&
   !isGround.includes('currentAddress()') && !isGround.includes('->get_Source'),
    'isGroundPage() does not use the committed-source ground flag');
ok(pages.includes('browser.groundPageActive() && !browserOverlayOpen()') &&
   pages.includes('layoutRect = Rect(body.x + 14.0f, body.y + 54.0f, body.w - 28.0f,') &&
   pages.includes('Rect canvas(body.x + 14, y, body.w - 28.0f, std::max(60.0f, body.bottom() - y - 40.0f));') &&
   pages.includes('layoutRect = canvas;') &&
   shell.includes('bool App::browserOverlayOpen() const') &&
   !pages.includes('if (!browser.ready())'),
    'split frame does not skip Direct2D only while the ground page is active');
const frameScaleCheck = frame.includes('const float frameScale = splitGround && previousFrameAt != 0') &&
    frame.includes('std::pow(0.90f, frameScale)') && frame.includes('std::pow(0.70f, frameScale)');
ok(frameScaleCheck, '30 Hz split cap does not keep pan/scroll easing time-based');
// Turn 24: textOutlined now rasterises the 8 halo offsets + ink once into a
// cached ID2D1Bitmap and blits it with one DrawBitmap; the old 9-pass path is
// only the fallback when the bitmap render target fails.
const textOutlinedBody = ui.slice(ui.indexOf('void Ui::textOutlined('), ui.indexOf('void Ui::textOutlinedRotated('));
ok(/auto layout = layoutFor\(value, size, bold, mono, align, Align::Leading, false, nullptr, rect\.w, rect\.h(?:, weight)?\);/.test(ui) &&
   textOutlinedBody.includes('outlineCacheGet(key, bw, bh)') && textOutlinedBody.includes('renderOutlineBitmap(') &&
   textOutlinedBody.includes('DrawBitmap(bitmap,') && textOutlinedBody.includes('D2D1_BITMAP_INTERPOLATION_MODE_LINEAR'),
    'textOutlined is not the cached single-bitmap blit (nine passes per label again?)');
const renderStart = ground.indexOf('function renderTraffic()');
const renderEnd = ground.indexOf('function setTraffic(', renderStart);
const renderTraffic = renderStart >= 0 && renderEnd > renderStart ? ground.slice(renderStart, renderEnd) : '';
ok(ground.includes('var trafficNodes = new Map();') &&
   renderTraffic.includes('trafficNodes.get(key)') && renderTraffic.includes('trafficNodes.set(key, entry)') &&
   renderTraffic.includes('stale') && !renderTraffic.includes('replaceChildren'),
    'ground traffic still rebuilds the whole SVG layer instead of reusing nodes');
const collideStart = ground.indexOf('function collideTrafficLabels()');
const collide = collideStart >= 0 ? ground.slice(collideStart, renderStart) : '';
ok(collide.includes('var rects = new Map();') &&
   collide.indexOf('getBoundingClientRect') < collide.lastIndexOf('classList.add'),
    'ground label collision still interleaves reads and class writes');
const sizeLabels = ground.slice(ground.indexOf('function sizeLabels()'), ground.indexOf('function addShape('));
ok(sizeLabels.includes('var rects = new Map();') &&
   sizeLabels.indexOf('getBoundingClientRect') < sizeLabels.lastIndexOf('classList.add'),
    'ground chart label sizing still interleaves reads and class writes');

if (failures.length) {
    console.error(`verify-desktop-split-performance: ${failures.length}/${checks} FAILED`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
}
console.log(`verify-desktop-split-performance: ${checks}/${checks} PASS`);
