#!/usr/bin/env node
// ATASOFT v10.0.0 - runtime check of the live feed error state (hidden QA build).
//
// Starts desktop/build-qa/ATC24Radar.exe against a local mock that answers
// /api/acft-data with the API's real rate-limit error first and a good frame
// later. The QA build writes the merged feed state into hits.txt (dataStatus,
// dataAt, feedError, feedErrorLine) and the mock logs every request, so this
// test proves without pixels:
//
//   * a first-load 429 shows the rate-limit label and the server's reason
//     (not "Server unreachable" and not an endless CONNECTING),
//   * the app waits retry_after before the next poll,
//   * no SSE stream and no data.php/controllers.php/atis-list.php fallback,
//   * the first good frame clears the error and polling settles at 1.1 s.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREFS = 'HKCU\\Software\\ATASOFT\\ATC24 Radar';

if (!fs.existsSync(exePath)) {
    console.log('SKIP live feed error: QA build not present (desktop/build-qa/ATC24Radar.exe)');
    process.exit(0);
}
const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ATC24Radar.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
if (running.stdout && running.stdout.includes('ATC24Radar.exe')) {
    console.log('SKIP live feed error: ATC24Radar.exe is already running');
    process.exit(0);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-feed-err-'));
const capDir = path.join(work, 'captures');
fs.mkdirSync(capDir, { recursive: true });
const prefsBackup = path.join(work, 'prefs.reg');

const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
}
const setReg = (name, value) => spawnSync('reg', ['add', PREFS, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });

async function state() {
    try { fs.unlinkSync(path.join(capDir, 'hits.txt')); } catch (_) {}
    fs.writeFileSync(path.join(capDir, 'hits.req'), '1');
    const start = Date.now();
    while (Date.now() - start < 5000) {
        await sleep(80);
        const f = path.join(capDir, 'hits.txt');
        if (fs.existsSync(f)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
                if (parsed && Array.isArray(parsed.hits)) return parsed;
            } catch (_) {}
        }
    }
    throw new Error('hits.txt was not written');
}
async function waitState(pred, timeout = 12000) {
    const start = Date.now();
    let last = null;
    while (Date.now() - start < timeout) {
        try { last = await state(); } catch (_) { await sleep(300); continue; }
        if (pred(last)) return last;
        await sleep(250);
    }
    return last;
}

const REASON = 'Request limit exceeded. This endpoint may send one request every 1 second.';
const RETRY_AFTER = 2;
let mode = 'rate';
const log = [];
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const now = Date.now();
    log.push({ t: now, path: u.pathname + u.search });
    const json = (obj, status = 200, headers = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
        res.end(JSON.stringify(obj));
    };
    const seat = { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' };
    const controllers = [{ holder: 'QaCtl', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' }];
    if (u.pathname === '/api-state.php') {
        return json({
            ok: true,
            user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' },
            positions: [seat], primary_position: seat, queue: [], queue_events: [], emergencies: [],
            server_time: Math.floor(now / 1000),
        });
    }
    if (u.pathname === '/api/v24/auth.php') return json({ ok: true, user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' } });
    if (u.pathname === '/api/acft-data') {
        if (mode === 'rate') {
            return json({ error: { code: 'RATE_LIMITED', message: REASON, retry_after: RETRY_AFTER } }, 429, { 'Retry-After': String(RETRY_AFTER) });
        }
        return json({});
    }
    if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(controllers);
    if (u.pathname === '/api/atis' || u.pathname === '/atis-list.php') return json([]);
    if (u.pathname === '/flightboard.php') return json({ ok: true, flights: {} });
    if (u.pathname === '/api-track') return json({ ok: true, watching: 0, ranking: [] });
    if (u.pathname === '/api-session.php') return json({ ok: true, csrf: 'a'.repeat(32) });
    if (u.pathname === '/api/v24/status.php') return json({ ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(now / 1000), live: { aircraft: 0, airborne: 0, controllers: 1 }, open: [] });
    if (u.pathname === '/api/v24/update.php') return json({ ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
    if (u.pathname === '/api/radar-tools') return json({ ok: true, airport: 'IRFD', generated_at: Math.floor(now / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
    if (u.pathname === '/api-tunnel.php') return json({ ok: true, messages: [], can_send: true, groups: [], positions: [], server_time: Math.floor(now / 1000) });
    if (u.pathname === '/api/trails' || u.pathname === '/api/goarounds' || u.pathname === '/approaches.php') return json({ ok: true });
    return json({ ok: true });
});

async function main() {
    const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    spawnSync('reg', ['export', PREFS, prefsBackup, '/y'], { encoding: 'utf8' });
    const havePrefs = fs.existsSync(prefsBackup);
    setReg('NotifyClaim', '0');
    setReg('Page', '0'); setReg('Split', '0'); setReg('PageOnly', '0');
    setReg('Station', 'IRFD'); setReg('SplitRatio', '0.680'); setReg('Theme', '1');

    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: `http://127.0.0.1:${port}`,
        ATC24_QA_TOKEN: 'c'.repeat(64),
        ATC24_QA_SESSION_FILE: path.join(work, 'session-probe.bin'),
        ATC24_CAPTURE_DIR: capDir,
        ATC24_QA_TRACE: path.join(capDir, 'trace.log'),
        ATC24_D2D_SOFTWARE: '1',
        ATC24_QA_HIDDEN: '1',
    };
    const app = spawn(exePath, [], { env, stdio: 'ignore', cwd: path.dirname(exePath) });
    try {
        let s = await waitState((x) => x.dataStatus === 429 && Boolean(x.feedError) && Boolean(x.feedErrorLine), 15000);
        check('a first-load 429 keeps its HTTP status (not 0 / CONNECTING)', s && s.dataStatus === 429, `dataStatus=${s && s.dataStatus} dataAt=${s && s.dataAt}`);
        check('the feed error carries the API message, not a generic fallback', s && s.feedError === REASON, JSON.stringify(s && s.feedError));
        check('the error line names the rate limit and the server reason with no frame yet',
            s && s.dataAt === 0 && s.feedErrorLine === `Live feed error · Rate limited (HTTP 429) · ${REASON}`,
            JSON.stringify(s && s.feedErrorLine));

        // Wait for the second poll (the first retry after retry_after).
        const acft = () => log.filter((x) => x.path === '/api/acft-data');
        for (let i = 0; i < 40 && acft().length < 2; i++) await sleep(150);
        const firstTwo = acft();
        const gap = firstTwo.length >= 2 ? firstTwo[1].t - firstTwo[0].t : 0;
        check('the 429 retry waits for retry_after before polling again', gap >= 1800 && gap <= 5200, `gap=${gap}ms`);

        // Server recovers: the next frame must clear the error state.
        mode = 'ok';
        s = await waitState((x) => x.dataStatus === 200 && x.feedError === '' && x.dataAt > 0, 12000);
        check('the first good frame clears the error and sets dataAt', Boolean(s) && s.dataStatus === 200 && s.feedError === '' && s.dataAt > 0,
            `dataStatus=${s && s.dataStatus} dataAt=${s && s.dataAt} feedError=${JSON.stringify(s && s.feedError)}`);

        // After recovery the poll settles just over the API's 1 s interval.
        const countAtRecovery = acft().length;
        for (let i = 0; i < 60 && acft().length < countAtRecovery + 3; i++) await sleep(200);
        const tail = acft().slice(countAtRecovery);
        const steady = [];
        for (let i = 1; i < tail.length; i++) steady.push(tail[i].t - tail[i - 1].t);
        check('after recovery the aircraft poll runs at 1 Hz (1.0-1.7 s gaps)', steady.length >= 2 && steady.every((g) => g >= 1000 && g <= 1700), `gaps=${steady.join(',')}ms`);

        const paths = log.map((x) => x.path);
        check('no SSE stream is opened', !paths.some((p) => p.startsWith('/api/sse/')), paths.filter((p) => p.startsWith('/api/sse/')).length + ' SSE calls');
        check('no heavy site fallback (data.php/controllers.php/atis-list.php) is requested',
            !paths.some((p) => /^\/(data|controllers|atis-list)\.php/.test(p)), paths.filter((p) => /\.php/.test(p) && !/^\/api\//.test(p) && p !== '/api-state.php' && p !== '/flightboard.php' && p !== '/api-session.php' && p !== '/api-tunnel.php').slice(0, 4).join(','));
        check('controllers and ATIS still refresh on their own worker', paths.includes('/api/controllers') && paths.includes('/api/atis'), `requests=${log.length}`);
    } finally {
        try { spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 }); } catch (_) {}
        await sleep(600);
        if (havePrefs) { try { spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' }); } catch (_) {} }
        server.close();
        try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
    }
}

try {
    await main();
} catch (error) {
    check('live feed error run completed', false, String(error && error.message || error).slice(0, 200));
}
const failed = checks.filter((c) => !c.ok);
if (failed.length === 0 && checks.length > 0) {
    console.log(`PASS (${checks.length} live feed error checks)`);
    process.exit(0);
}
console.log(`FAIL (${failed.length} of ${checks.length})`);
for (const f of failed) console.log(`  - ${f.name}`);
process.exit(1);
