import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
    if (!ok) process.exitCode = 1;
}
function expect(condition, message) { if (!condition) throw new Error(message); }

const appState = read('desktop/src/app_state.cpp');
const appCpp = read('desktop/src/app.cpp');
const appH = read('desktop/src/app.h');
const browserH = read('desktop/src/browser.h');
try {
    for (const [name, source] of [['app_state.cpp', appState], ['app.cpp', appCpp], ['app.h', appH]]) {
        for (const token of ['Shell_NotifyIconW', 'trayIcon', 'trayReady', 'taskbarCreatedMessage', 'NIF_INFO', 'NIM_ADD', 'NIM_MODIFY', 'initNotifications', 'shutdownNotifications']) {
            expect(!source.includes(token), name + ' still contains ' + token);
        }
    }
    expect(appState.includes('FlashWindowEx(&flash)'), 'taskbar flash fallback missing');
    expect(!appState.includes('WM_APP + 42'), 'tray callback still shares WM_APP + 42');
    expect(browserH.includes('WM_APP_BROWSER_INVALID = WM_APP + 42'), 'browser invalid message changed');
    const notifications = read('desktop/src/app_notifications.cpp');
    expect(notifications.includes('notifyDesktop("ATC24 RADAR - ATC POSITION"'), 'ATC claim still calls notifyDesktop');
    expect(notifications.includes('notifyDesktop("ATC24 RADAR - QUEUE"'), 'queue move still calls notifyDesktop');
    check('the tray balloon and its WM_APP + 42 callback collision are gone', true);
} catch (e) {
    check('the tray balloon and its WM_APP + 42 callback collision are gone', false, e.message);
}

const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
if (!fs.existsSync(exePath)) {
    console.log('skip headless queue/ATC scenario: QA build not present');
} else {
    const PREFS = 'HKCU\\Software\\ATASOFT\\ATC24 Radar';
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-queue-'));
    const prefsBackup = path.join(work, 'prefs.reg');
    spawnSync('reg', ['export', PREFS, prefsBackup, '/y'], { encoding: 'utf8' });
    const hadPrefs = fs.existsSync(prefsBackup);
    fs.copyFileSync(exePath, path.join(work, 'ATC24Radar.exe'));
    const loader = path.join(root, 'desktop', 'build-qa', 'WebView2Loader.dll');
    if (fs.existsSync(loader)) fs.copyFileSync(loader, path.join(work, 'WebView2Loader.dll'));
    const tracePath = path.join(work, 'trace.log');
    const t0 = Date.now();
    const servedRanks = new Set();
    let claimServed = 0;
    let stateCalls = 0;
    let aircraftCalls = 0;
    let lastClaimAt = 0;
    const user = { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' };
    const json = (res, obj, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(obj));
    };
    const server = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            if (u.pathname === '/api/v24/auth.php') return json(res, { ok: true, user });
            if (u.pathname === '/api-state.php') {
                stateCalls += 1;
                const elapsed = Date.now() - t0;
                let queue = [];
                let seat = null;
                if (elapsed < 4500) {
                    queue = [{ airport: 'IRFD', rank: 3, label: 'IRFD_TWR' }];
                    servedRanks.add(3);
                } else if (elapsed < 9500) {
                    queue = [{ airport: 'IRFD', rank: 2, label: 'IRFD_TWR' }];
                    servedRanks.add(2);
                } else {
                    seat = { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' };
                    claimServed += 1;
                    lastClaimAt = Date.now();
                }
                return json(res, {
                    ok: true, user, positions: seat ? [seat] : [], primary_position: seat, queue,
                    queue_events: [], emergencies: [], server_time: Math.floor(Date.now() / 1000),
                });
            }
            if (u.pathname === '/api/acft-data' || u.pathname === '/data.php') { aircraftCalls += 1; return json(res, {}); }
            if (u.pathname === '/api/sse/acft-data') {
                res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
                res.write('event: status\ndata: {"upstream":true}\n\n');
                res.write('event: aircraft\ndata: {}\n\n');
                const timer = setInterval(() => {
                    if (res.writableEnded) return;
                    res.write('event: aircraft\ndata: {}\n\n');
                }, 1000);
                res.on('close', () => clearInterval(timer));
                return;
            }
            if (u.pathname === '/api-session.php') return json(res, { ok: true, csrf: 'a'.repeat(32) });
            if (u.pathname === '/api/v24/status.php') return json(res, { ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 0, airborne: 0, controllers: 0 }, open: [] });
            if (u.pathname === '/api/v24/update.php') return json(res, { ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
            if (u.pathname === '/api/radar-tools') return json(res, { ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
            if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(res, []);
            if (u.pathname === '/api-track') return json(res, { ok: true, watching: 0, ranking: [] });
            return json(res, { ok: true });
        });
    });
    const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: `http://127.0.0.1:${port}`,
        ATC24_QA_TOKEN: 'a'.repeat(64),
        ATC24_QA_SESSION_FILE: path.join(work, 'session-probe.bin'),
        ATC24_QA_TRACE: tracePath,
        ATC24_D2D_SOFTWARE: '1',
        ATC24_QA_HIDDEN: '1',
    };
    spawnSync('reg', ['add', PREFS, '/v', 'NotifyClaim', '/t', 'REG_SZ', '/d', '1', '/f'], { encoding: 'utf8' });
    spawnSync('reg', ['add', PREFS, '/v', 'NotifyQueue', '/t', 'REG_SZ', '/d', '1', '/f'], { encoding: 'utf8' });
    const app = spawn(path.join(work, 'ATC24Radar.exe'), ['--team'], { env, stdio: 'ignore', cwd: work, windowsHide: true });
    let exited = false;
    let exitCode = null;
    app.on('exit', (code) => { exited = true; exitCode = code; });
    try {
        const deadline = Date.now() + 18000;
        while (Date.now() < deadline && claimServed < 1) await sleep(250);
        const claimAt = Date.now();
        const callsAtClaim = stateCalls;
        await sleep(4800);
        const trace = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, 'utf8') : '';
        check('queue joined, moved up and claimed ATC in the hidden session', servedRanks.has(3) && servedRanks.has(2) && claimServed >= 1, `ranks=${[...servedRanks].join(',')} claims=${claimServed}`);
        check('the app processes the ATC claim while notifications are on', trace.includes('position ') && trace.includes('IRFD_TWR'), `trace=${JSON.stringify(trace.slice(-220))}`);
        check('the app stays alive through queue move-up and ATC claim (no crash)', !exited, `exit=${exitCode} exitAfterClaimMs=${exited ? claimAt - t0 : 'alive'}`);
        check('the app keeps polling after the ATC claim', stateCalls > callsAtClaim && lastClaimAt >= claimAt - 500, `stateCalls=${stateCalls} callsAtClaim=${callsAtClaim} aircraftCalls=${aircraftCalls}`);
    } finally {
        try { app.kill(); } catch (_) {}
        await sleep(300);
        server.close();
        if (hadPrefs) spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' });
        try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch (_) {}
    }
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed} checks passed, ${failed} failed`);
if (failed) process.exitCode = 1;
