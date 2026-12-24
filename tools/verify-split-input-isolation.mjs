import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// 9.1.5: split ground view input isolation and close regression gate.
//
// The split has two independent live panes. Clicking, dragging or zooming one
// pane must never stop the traffic or animation of either pane, and the ground
// view must always close (CLOSE, Esc, GROUND or a tab change) and restore the
// full-screen radar. These checks read the web and Windows input/update paths
// and verify that no pane's pointer state gates the live data flow.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const html = [read('public/ground-view.html'), read('public/assets/ground-view-page.js'), read('public/assets/ground-view-page.css')].join('\n');
const split = read('src/groundView.js');
const main = radarSourceText();
const app = cppSource('app');
const appHeader = read('desktop/src/app.h');
const browser = read('desktop/src/browser.cpp');
const browserHeader = read('desktop/src/browser.h');
const browserUrl = read('desktop/src/browser_url.cpp');
const pages = cppSource('pages');
const common = read('desktop/src/common.h');
const version = read('inc/version.php');
const updates = read('inc/updates.php');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks += 1;
    if (!condition) failures.push(message);
}

// Web ground page: traffic updates must not depend on an animation frame or
// on the pointer being idle. Pointer capture belongs to the ground SVG only.
const setTrafficStart = html.indexOf('function setTraffic(list)');
const setTrafficEnd = html.indexOf('function postReady()', setTrafficStart);
const setTraffic = setTrafficStart >= 0 && setTrafficEnd > setTrafficStart ? html.slice(setTrafficStart, setTrafficEnd) : '';
ok(setTraffic.includes('renderTraffic();') && setTraffic.includes('sizeTraffic();') &&
    setTraffic.indexOf('renderTraffic();') < setTraffic.indexOf('sizeTraffic();'),
    'web ground page does not apply traffic positions immediately on every snapshot');
ok(/window\.setInterval\(function \(\) \{[\s\S]{0,400}?flushTrafficLayout\(\);[\s\S]{0,80}?\}, 250\);/.test(html),
    'web ground page has no watchdog to flush traffic layout while rAF is throttled');
ok(html.includes('function scheduleChartLayout()') &&
    html.includes('chartFrame = requestAnimationFrame') &&
    /scheduleChartLayout\(\);/.test(html),
    'web ground chart label work is not coalesced off the wheel/drag path');
ok(!/function receiveTraffic\([\s\S]{0,260}?\bif \(drag|function setTraffic\([\s\S]{0,260}?\bif \(drag/.test(html),
    'web ground traffic is gated on the pointer drag state');
ok(html.includes('pointerId: event.pointerId') && html.includes('event.pointerId !== drag.pointerId') &&
    html.includes("svg.addEventListener('lostpointercapture', endDrag)") &&
    html.includes("window.addEventListener('blur', function () { endDrag(); })"),
    'web ground drag has no per-pointer reset/cancel path');
ok(html.includes('try { svg.setPointerCapture(event.pointerId); } catch (_) {}') &&
    html.includes('try {\n                if (svg.hasPointerCapture'),
    'web ground pointer capture is not guarded/released safely');

// Web close: every path restores the full-screen radar, and the iframe close
// latch resets even if the host ignores a message.
ok(html.includes('closingTimer = window.setTimeout(clearClosing, 650)') &&
    html.includes('function clearClosing()') && html.includes('closing = false;'),
    'web ground page can permanently latch CLOSE/Esc after one ignored message');
ok(split.includes('export function closeGroundView()') &&
    split.includes('applySplitWidths();') && /radar\.style\.width = open \? radarVw : '100vw'/.test(split) &&
    split.includes('saveSplitState(false)') &&
    split.includes("document.body.classList.remove('ground-split-open')") &&
    split.includes('pane.hidden = true') &&
    split.includes("frame.src = 'about:blank'"),
    'web split close does not restore the full-screen radar and hide the iframe');
ok(split.includes('installTabClose()') && split.includes("closest('#top-bar button, #top-bar a')") &&
    split.includes('closeGroundView();'),
    'web split does not close when another workspace tab is chosen');
ok(split.includes('export function openGroundView(icao)') &&
    !split.includes('export function installTabClose') &&
    split.includes('event.preventDefault();\n        closeGroundView();'),
    'web split does not export the ground open path or lets focus on the iframe block host Esc close');
ok(split.includes('const sameOrigin = !event.origin || event.origin === window.location.origin') &&
    split.includes("event.data === 'ground:close'"),
    'web split does not accept the same-origin close message');
ok(main.includes('updateGroundViewTraffic(enrichedAircraftMap);') &&
    main.includes('groundButton.addEventListener(\'click\'') &&
    main.includes('toggleGroundView(airportSelector.value)'),
    'web host does not feed or toggle the split');

// Windows: the live traffic push runs from the timer, independent of paint.
const tickStart = app.indexOf('void App::tick()');
const tickEnd = app.indexOf('void App::pushGroundTraffic(', tickStart);
const tick = tickStart >= 0 && tickEnd > tickStart ? app.slice(tickStart, tickEnd) : '';
ok(tick.includes('if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);'),
    'Windows ground traffic push still depends only on WM_PAINT/draw');
ok(pages.includes('browser.groundPageActive() && !browserOverlayOpen()') &&
    pages.includes('browserViewRect = body.inset'),
    'Windows split still loses the active WebView2 bounds');
const dragMove = app.slice(app.indexOf('} else if (app->mouseDown && app->draggingRadar) {'), app.indexOf('case WM_LBUTTONDBLCLK:'));
ok(dragMove.includes('app->invalidate();') && dragMove.includes('UpdateWindow(hwnd);'),
    'Windows scope drag does not force a paint during mouse capture');
const layoutMove = app.slice(app.indexOf('if (app->layoutDragging) {'), app.indexOf('if (app->labelDrag.active'));
ok(layoutMove.includes('app->invalidate();') && layoutMove.includes('UpdateWindow(hwnd);'),
    'Windows layout drag does not force a paint during mouse capture');
ok(app.includes('const bool splitGround = page == 22 && split;') &&
    app.includes('if (splitGround) splitFrameAt = frameNow;') &&
    app.includes('if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);'),
    'Windows split frame loop no longer keeps live animation running');

// Windows close: Esc/CLOSE work on the first and every later open.
const routeStart = app.indexOf('bool App::routeSplitGroundInput(MSG& message)');
const routeEnd = app.indexOf('void App::speak(', routeStart);
const route = routeStart >= 0 && routeEnd > routeStart ? app.slice(routeStart, routeEnd) : '';
ok(route.includes('if (key == VK_ESCAPE)') && route.includes('handleAction("nav:radar");'),
    'Windows message loop does not close the ground view on Esc while WebView2 owns focus');
ok(app.includes('app->browser.resetGroundClose();') &&
    browserHeader.includes('void resetGroundClose();') &&
    browser.includes('void AtcBrowser::Impl::resetGroundClose()') &&
    browser.includes('closePosted = false;'),
    'Windows close latch is not reset after a close/reopen cycle');
ok(browser.includes('if (!args || (!isGroundPage() && !groundNavigation)) return;') &&
    browser.includes('get_WebMessageAsJson(&raw)') &&
    browser.includes('message.front() == L\'\"\' && message.back() == L\'\"\''),
    'Windows ground message decoder rejects JSON-string close/ready messages');
ok(browser.includes('if (!isGroundPage() && !groundNavigation) return;') &&
    browser.includes('args->put_Handled(TRUE);') && browser.includes('postClose();'),
    'Windows Esc accelerator is not accepted while the ground page is loading');
ok(/if \(id == "nav:radar"\) \{[\s\S]{0,500}?page = 0;[\s\S]{0,500}?layoutRect = \{\};/.test(app) &&
    /if \(id == "nav:mode:radar"\) \{[\s\S]{0,500}?page = 0;[\s\S]{0,500}?focusField = 0;[\s\S]{0,120}?airportMenu = false;/.test(app),
    'Windows RADAR close leaves page 22 active or stale layout hit area');
ok(app.includes('case WM_APP_BROWSER_CLOSE:') &&
    /case WM_APP_BROWSER_CLOSE:[\s\S]{0,900}?handleAction\("nav:radar"\);[\s\S]{0,500}?resetGroundClose\(\);/.test(app),
    'Windows WM_APP_BROWSER_CLOSE does not close and reset the latch');

// The error card must not cover the toolbar: CLOSE stays clickable when the
// layout fetch or the ICAO fails. Reopening a reused desktop page must also
// reset the close latch before the 650 ms timer.
ok(html.includes('#error { display: none; position: fixed; inset: 0; align-items: center; justify-content: center; text-align: center; padding: 30px; color: #ffd45e; z-index: 4; pointer-events: none; }'),
    'ground page error overlay can cover the CLOSE button');
ok(html.includes("window.addEventListener('focus', clearClosing);") &&
    /function receiveTraffic\(payload\) \{[\s\S]{0,300}?clearClosing\(\);/.test(html),
    'reused desktop ground page does not reset its close latch on focus or new traffic');

// Local loopback origin override: the shared ground page must stay an
// embedded ground document there too, so desktop testing uses the same page.
ok(browserUrl.includes('const bool loopbackHost = host == L"127.0.0.1" || host == L"localhost";') &&
    browserUrl.includes('return (blockedHost || loopbackHost) && isGroundDocumentPath(lowerUrl);'),
    'ground document URL check rejects the supported loopback test origin');

// Version consistency (v10.0.0; the 9.1.5 notes stay in history).
ok(version.includes("'10.0.0'") && common.includes('APP_VERSION = L"10.0.0"') &&
    common.includes('APP_VERSION_A = "10.0.0"'),
    'current version is not 10.0.0 in version.php/common.h');
ok(updates.includes("'version' => '9.1.5'") &&
    updates.includes('SPLIT INPUT ISOLATION AND GROUND CLOSE FIXES'),
    '9.1.5 release notes are missing');

if (failures.length) {
    console.error(`verify-split-input-isolation: ${failures.length}/${checks} FAILED`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
}
console.log(`verify-split-input-isolation: ${checks}/${checks} PASS`);
