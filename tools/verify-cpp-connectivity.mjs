import { cppSource } from './cpp-source.mjs';
// ATASOFT v10.0.0 - C++ connectivity / stability regression gate.
//
// Covers the fixes made in this pass with real behavior where possible:
//   1. /status live figures: inc/status.php refreshes the shared cache through
//      atasoft_get_cached_curl instead of returning null after 300 s.
//   2. logout / sign-in swap freeze: App::stopLiveFeed() wakes feed sleeps and
//      cancels the SSE request; SseStream::cancel() aborts a blocking read.
//      A compiled probe (desktop/tests/sse_cancel_cli.cpp + common.cpp) talks
//      to a real local HTTP SSE server that sends headers and then stays
//      silent; cancel() must make read() return -1 in well under a second.
//   3. browser crash recovery: WebView2 ProcessFailed handler is registered,
//      removed on shutdown and routes through the restart recovery path.
//   4. tunnel/channel/token invariants for the desktop chat path.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function runAsync(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; child.kill(); }, options.timeout || 30000);
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', (error) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: String(error), timedOut }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr, timedOut }); });
    });
}

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const failures = [];
let checks = 0;
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- 1. /status live stats refresh -----------------------------------------
const statusSrc = read('inc/status.php');
ok(statusSrc.includes("require_once __DIR__ . '/upstream.php';") &&
   statusSrc.includes("atasoft_get_cached_curl($acft, 'https://24data.ptfs.app/acft-data'") &&
   statusSrc.includes("atasoft_get_cached_curl($controllers, 'https://ws.awdevsoftware.org/controllers'") &&
   statusSrc.includes('$acftAge < 3600') && !statusSrc.includes('< 300) {'),
   '/status live stats still drop to null when the radar cache is older than 300 s');
const statusHttp = await runAsync('curl', ['-s', '-m', '15', 'http://127.0.0.1:8124/api-status.php'], { timeout: 20000 });
let statusJson = null;
try { statusJson = JSON.parse(statusHttp.stdout); } catch (_) { statusJson = null; }
if (statusJson) {
    ok(statusJson.ok === true && statusJson.live && statusJson.live.aircraft !== null &&
       statusJson.live.updated_at > 0,
       'live /api-status.php still answers aircraft=null or updated_at=0: ' + JSON.stringify(statusJson.live));
    ok(statusJson.live.updated_at >= Math.floor(Date.now() / 1000) - 3600,
       '/api-status.php updated_at is older than one hour');
} else {
    failures.push('could not read /api-status.php from the local dev server');
    checks++;
}

// --- 2. SSE cancel behavior -------------------------------------------------
const sseSrc = read('desktop/src/common.cpp');
const appSrc = cppSource('app');
const appHeader = read('desktop/src/app.h');
ok(sseSrc.includes('void SseStream::cancel()') && sseSrc.includes('cancelled.store(true)') &&
   sseSrc.includes('WinHttpCloseHandle(req)'), 'SseStream::cancel() is missing');
ok(!sseSrc.includes('std::max(60000, receiveTimeoutMs)') && sseSrc.includes('std::max(5000, receiveTimeoutMs)'),
   'SSE receive timeout still has the 60 s floor that blocked logout');
ok(appSrc.includes('void App::liveWaitFor(') && appSrc.includes('liveStopCv.notify_all();') &&
   appSrc.includes('if (liveStream) liveStream->cancel();') && !/std::this_thread::sleep_(for|until)\(/.test(
       appSrc.slice(appSrc.indexOf('void App::startLiveFeed()'), appSrc.indexOf('void App::stopLiveFeed()'))),
   'feed workers still use non-interruptible sleeps or stopLiveFeed does not cancel the SSE read');
ok(appSrc.indexOf('liveStopCv.notify_all();') < appSrc.indexOf('if (feedStreamThread.joinable()) feedStreamThread.join();'),
   'stopLiveFeed notifies after joining the stream thread');
ok(appHeader.includes('std::shared_ptr<SseStream> liveStream;') && appHeader.includes('std::condition_variable liveStopCv;'),
   'App does not own the cancellable stream / stop condition');

// Real probe against a local HTTP server that sends SSE headers and goes quiet.
const server = http.createServer((req, res) => {
    if (req.url === '/event') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
    res.write('event: aircraft\ndata: {"ok":true}\n\n');
        return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
    res.write(': connected\n\n');
    // Stay silent: read() blocks waiting for the next heartbeats.
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-sse-'));
const probe = path.join(tempDir, 'sse_cancel_cli.exe');
const cxx = fs.existsSync('C:/tools-temp/w64devkit/bin/g++.exe') ? 'C:/tools-temp/w64devkit/bin/g++.exe' : 'g++';
const compile = spawnSync(cxx, [
    '-std=c++20', '-O1', '-municode', `-I${path.join(root, 'desktop/src')}`,
    path.join(root, 'desktop/tests/sse_cancel_cli.cpp'),
    path.join(root, 'desktop/src/common.cpp'),
    '-o', probe,
    '-lwinhttp', '-lcrypt32', '-lbcrypt', '-lws2_32', '-lshlwapi', '-luser32', '-lgdi32', '-ladvapi32',
    '-lshell32', '-lole32', '-loleaut32', '-luuid', '-lpsapi', '-lwinmm',
    '-static-libgcc', '-static-libstdc++',
], { encoding: 'utf8', timeout: 180000 });
ok(compile.status === 0, 'SSE probe failed to compile: ' + (compile.stderr || '').split('\n').slice(0, 4).join(' | '));
if (compile.status === 0) {
    // Async spawn: spawnSync would block this process's HTTP server event loop.
    const cancelRun = await runAsync(probe, [`http://127.0.0.1:${port}/silent`, 'cancel'], { timeout: 12000 });
    const text = cancelRun.stdout || '';
    const readMs = Number((text.match(/read_ms=(\d+)/) || [])[1]);
    const cancelMs = Number((text.match(/cancel_ms=(\d+)/) || [])[1]);
    ok(cancelRun.status === 0 && readMs < 2000 && cancelMs < 1500,
       `SseStream::cancel() did not abort a silent stream quickly: ${text.trim()} (status ${cancelRun.status}, timeout ${cancelRun.timedOut})`);
    console.log('  sse cancel probe:', text.trim());
    const eventRun = await runAsync(probe, [`http://127.0.0.1:${port}/event`, 'event'], { timeout: 12000 });
    console.log('  sse event probe:', (eventRun.stdout || '').trim());
    ok(eventRun.status === 0 && /event_result=1/.test(eventRun.stdout || '') &&
       /name=aircraft/.test(eventRun.stdout || '') && /data=\{"ok":true\}/.test(eventRun.stdout || ''),
       'SseStream still cannot read a normal SSE event: ' + (eventRun.stdout || eventRun.stderr || 'timed out'));
}
server.close();
fs.rmSync(tempDir, { recursive: true, force: true });

// --- 3. WebView2 crash recovery --------------------------------------------
const browserSrc = read('desktop/src/browser.cpp');
const browserHeader = read('desktop/src/browser.h');
ok(browserHeader.includes('friend class ProcessFailedHandler;') && browserSrc.includes('class ProcessFailedHandler'),
   'WebView2 ProcessFailed handler class is missing');
ok(browserSrc.includes('webview->add_ProcessFailed(processFailed, &processFailedToken)') &&
   browserSrc.includes('webview->remove_ProcessFailed(processFailedToken)'),
   'ProcessFailed is not registered/removed');
ok(browserSrc.includes('void AtcBrowser::Impl::onProcessFailed(') &&
   browserSrc.includes('logNavigationFailure(target.empty() ? L"(process-failed)" : target, 9000 + (int)kind)') &&
   browserSrc.includes('processRecoveries >= 3') && browserSrc.includes('postRestart(target);'),
   'ProcessFailed does not log, throttle and route to restart recovery');
ok(browserSrc.includes('navigationFailed = true;') && browserSrc.includes('lastFailedUrl = target;'),
   'ProcessFailed does not satisfy the WM_APP_BROWSER_RESTART guard');

// --- 4. desktop chat tunnel contract ---------------------------------------
const clientSrc = read('desktop/src/client.cpp');
ok(clientSrc.includes('L"chat-local" : L"chat-global"') &&
   clientSrc.includes('fetchChat') && clientSrc.includes('sendChat') &&
   clientSrc.includes('X-ATASOFT-CSRF: ') && clientSrc.includes('httpPost(url(L"/api-tunnel.php")'),
   'desktop chat does not use the shared tunnel channel contract');
ok(!clientSrc.includes('api-chat.php'), 'desktop chat still targets the web endpoint instead of the tunnel');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} C++ connectivity/stability checks)`);
