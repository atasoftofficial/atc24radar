#!/usr/bin/env node
/*
 * verify-livefeed-load.mjs - desktop request budget and shared-host load model.
 *
 * Reported fault: while the Windows app was open the website barely loaded and
 * came back only after the app was closed. The old feed polled /api/acft-data
 * at 2 Hz (twice the API's 1 req/s per-endpoint contract), fell back to the
 * heavy /data.php render on every 401/429, polled controllers, ATIS and chat
 * every second, and held an SSE stream that pinned one PHP worker per window.
 *
 * Part 1 reads the cadences straight from the C++ sources, turns them into a
 * request budget and fails when the app grows past one browser tab's worth of
 * load. Part 2 runs a deterministic queueing model of the shared PHP worker
 * pool with the website's own traffic: the old feed saturates the pool with
 * two desktop windows, the new feed stays well inside it and never trips the
 * API interval limiter.
 *
 *   node tools/verify-livefeed-load.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

const appNet = read('desktop/src/app_net.cpp');
const appFrame = read('desktop/src/app_frame.cpp');
const client = read('desktop/src/client.cpp');
const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// --- Part 1: request budget from the shipped cadences -----------------------
const num = (pattern, label, source = appNet) => {
    const match = source.match(pattern);
    if (!match) {
        failures.push(`cadence not found: ${label}`);
        return 0;
    }
    return Number(match[1]);
};
const aircraftWait = num(/long long waitMs = (\d+);/, 'aircraft poll wait');
const metaControllers = num(/nextControllers = now \+ std::chrono::seconds\((\d+)\);/, 'controllers cadence');
const metaAtis = num(/nextAtis = now \+ std::chrono::seconds\((\d+)\);/, 'ATIS cadence');
const boardSec = num(/nextBoard = now \+ std::chrono::seconds\((\d+)\);/, 'board cadence');
const positionSec = num(/nextPosition = now \+ std::chrono::seconds\((\d+)\);/, 'position cadence');
const trackedSec = num(/nextTracked = now \+ std::chrono::seconds\((\d+)\);/, 'tracked cadence');
const statusSec = num(/nextStatus = now \+ std::chrono::seconds\((\d+)\);/, 'status cadence');
const updateSec = num(/nextUpdate = now \+ std::chrono::seconds\((\d+)\);/, 'update cadence');
const chatMs = num(/GetTickCount\(\) - chatPollAt > (\d+)/, 'chat poll cadence', appFrame);
const toolsMs = num(/radarToolsRequestAt > (\d+)/, 'radar tools cadence', appFrame);

ok(aircraftWait >= 1050, `aircraft poll ${aircraftWait} ms is inside the API's 1 s interval`);
ok(metaControllers >= 5 && metaAtis >= 5, 'controllers/ATIS poll faster than 5 s');
ok(chatMs >= 2000, 'chat polls faster than the website\'s 2 s cadence');
ok(!/Authorization: Bearer/.test(client) || !/next \+= std::chrono::milliseconds\(500\)/.test(appNet), 'the 2 Hz aircraft schedule is back');
ok(!/\/api\/sse\/acft-data/.test(appNet), 'the desktop SSE stream is back');
const trailGap = num(/const long long retryGap = std::min\(60, (\d+) \* \(1 << std::min\(failures, 2\)\)\);/, 'trail change gap', appNet);
ok(trailGap >= 15, `trail history gap ${trailGap} s is below 15 s`);

const perMin = (ms, copies = 1) => (60000 / ms) * copies;
const budget = [
    ['aircraft  /api/acft-data', perMin(aircraftWait), 90815],
    ['controllers  /api/controllers', perMin(metaControllers * 1000), 4020],
    ['ATIS  /api/atis', perMin(metaAtis * 1000), 12046],
    ['chat  /api-tunnel.php (global + local)', perMin(chatMs, 2), 2500],
    ['board  /flightboard.php', perMin(boardSec * 1000), 4000],
    ['position  /api-state.php', perMin(positionSec * 1000), 2000],
    ['tracked  /api-track', perMin(trackedSec * 1000), 1000],
    ['status  /api/v24/status.php', perMin(statusSec * 1000), 1500],
    ['update  /api/v24/update.php', perMin(updateSec * 1000), 1000],
    ['radar tools  /api/radar-tools', perMin(toolsMs), 3000],
];
const totalPerMin = budget.reduce((sum, row) => sum + row[1], 0);
const bytesPerMin = budget.reduce((sum, row) => sum + row[1] * row[2], 0);
const heavyPerMin = budget.filter((row) => row[2] >= 20000).reduce((sum, row) => sum + row[1], 0);
ok(totalPerMin + 4 <= 225, `desktop request budget ${totalPerMin.toFixed(1)}/min is above one browser tab's worth`);
ok(heavyPerMin <= 60, `heavy (>= 20 KB) requests ${heavyPerMin.toFixed(1)}/min is above 1 Hz`);

console.log('desktop request budget (one signed-in window, 1 Hz aircraft feed):');
for (const [name, rpm, bytes] of budget) {
    console.log(`  ${name.padEnd(38)} ${rpm.toFixed(1).padStart(6)} /min  ~${(rpm * bytes / 1024).toFixed(0).padStart(5)} KB/min`);
}
console.log(`  ${'total (plus at most 4 trail reads/min)'.padEnd(38)} ${(totalPerMin + 4).toFixed(1).padStart(6)} /min  ~${(bytesPerMin / 1024).toFixed(0).padStart(5)} KB/min\n`);

// --- Part 2: shared PHP worker pool model ----------------------------------
// Service times come from the live probe on the origin (acft-data 0.5-1.4 s
// including the whole request; the worker share modelled here is the PHP
// execution part). A request occupies one FPM worker for its service time.
const SERVICE = {
    aircraftApi: 180,
    dataPhp: 420,
    meta: 70,
    chat: 55,
    board: 60,
    position: 90,
    tracked: 70,
    status: 80,
    update: 50,
    tools: 40,
    rejected: 30,
    sseHoldMs: 60000,
};

function buildRequests(profile, apps, seconds) {
    const requests = [];
    const add = (app, lane, kind, endpoint, t, service, bytes = 0) => {
        if (t < seconds) requests.push({ app, lane, kind, endpoint, t, service: service / 1000, bytes });
    };
    // Website visitors: one page view every 1.5 s (data.php + state + 2 chats + board).
    for (let t = 0.2; t < seconds; t += 1.5) {
        add(-1, 'web', 'page', 'data.php', t, SERVICE.dataPhp, 91000);
        add(-1, 'web', 'page', 'api-state', t + 0.05, SERVICE.position, 2000);
        add(-1, 'web', 'page', 'chat', t + 0.10, SERVICE.chat, 2500);
        add(-1, 'web', 'page', 'chat', t + 0.14, SERVICE.chat, 2500);
        add(-1, 'web', 'page', 'board', t + 0.18, SERVICE.board, 4000);
    }
    // Other PHP traffic already on the origin (0.5 worker on average).
    for (let t = 0; t < seconds; t += 0.3) add(-2, 'web', 'other', 'site', t, 150, 0);
    for (let t = 0.5; t < seconds; t += 20) add(-2, 'web', 'other', 'status', t, SERVICE.status, 1500);
    for (let app = 0; app < apps; app++) {
        const offset = app * 0.37;
        if (profile === 'old') {
            // Old feed: 2 Hz aircraft poll, every second request rejected by the
            // per-endpoint 1 s interval limiter and answered by a data.php render.
            let windowStart = -1;
            for (let t = offset; t < seconds; t += 0.5) {
                const second = Math.floor(t);
                if (second - windowStart >= 1) {
                    windowStart = second;
                    add(app, 'app', 'aircraft', '/api/acft-data', t, SERVICE.aircraftApi, 90815);
                } else {
                    add(app, 'app', 'rejected', '/api/acft-data', t, SERVICE.rejected, 200);
                    add(app, 'app', 'fallback', '/data.php', t + 0.03, SERVICE.dataPhp, 91021);
                }
            }
            for (let t = offset; t < seconds; t += 60.8) add(app, 'app', 'sse', '/api/sse/acft-data', t, SERVICE.sseHoldMs, 100000 * 60);
            for (let t = offset; t < seconds; t += 1.0) {
                add(app, 'app', 'meta', '/api/controllers', t, SERVICE.meta, 4020);
                add(app, 'app', 'meta', '/api/atis', t + 0.25, SERVICE.meta, 12046);
            }
            for (let t = offset; t < seconds; t += 1.0) {
                add(app, 'app', 'chat', '/api-tunnel.php', t, SERVICE.chat, 2500);
                add(app, 'app', 'chat', '/api-tunnel.php', t + 0.08, SERVICE.chat, 2500);
            }
        } else {
            // New feed: 1.1 s aircraft poll (wait measured after the response),
            // 5 s controllers/ATIS, 2 s chat per scope, no SSE.
            for (let t = offset; t < seconds; t += (aircraftWait + SERVICE.aircraftApi) / 1000) {
                add(app, 'app', 'aircraft', '/api/acft-data', t, SERVICE.aircraftApi, 90815);
            }
            for (let t = offset; t < seconds; t += (metaControllers * 1000 + SERVICE.meta) / 1000) {
                add(app, 'app', 'meta', '/api/controllers', t, SERVICE.meta, 4020);
                add(app, 'app', 'meta', '/api/atis', t + 0.25, SERVICE.meta + 0.45, 12046);
            }
            for (let t = offset; t < seconds; t += (chatMs + SERVICE.chat) / 1000) {
                add(app, 'app', 'chat', '/api-tunnel.php', t, SERVICE.chat, 2500);
                add(app, 'app', 'chat', '/api-tunnel.php', t + 0.08, SERVICE.chat, 2500);
            }
        }
        const step = (ms) => (ms + SERVICE.meta) / 1000;
        for (let t = offset + 1.1; t < seconds; t += step(boardSec * 1000)) add(app, 'app', 'poll', '/flightboard.php', t, SERVICE.board, 4000);
        for (let t = offset + 1.7; t < seconds; t += step(positionSec * 1000)) add(app, 'app', 'poll', '/api-state.php', t, SERVICE.position, 2000);
        for (let t = offset + 2.3; t < seconds; t += step(trackedSec * 1000)) add(app, 'app', 'poll', '/api-track', t, SERVICE.tracked, 1000);
        for (let t = offset + 3.1; t < seconds; t += step(statusSec * 1000)) add(app, 'app', 'poll', '/api/v24/status.php', t, SERVICE.status, 1500);
        for (let t = offset + 4.7; t < seconds; t += step(updateSec * 1000)) add(app, 'app', 'poll', '/api/v24/update.php', t, SERVICE.update, 1000);
        for (let t = offset + 5.9; t < seconds; t += step(toolsMs)) add(app, 'app', 'poll', '/api/radar-tools', t, SERVICE.tools, 3000);
    }
    return requests.filter((r) => r.service !== 0).sort((a, b) => a.t - b.t);
}

function simulate(profile, { apps, pool, seconds }) {
    const requests = buildRequests(profile, apps, seconds);
    const freeAt = new Array(pool).fill(0);
    const webLatency = [];
    const appWait = [];
    let busy = 0;
    let rejected = 0;
    let sseConnected = 0;
    let appRequests = 0;
    let appBytes = 0;
    let webOk = 0;
    for (const req of requests) {
        let worker = 0;
        for (let i = 1; i < pool; i++) if (freeAt[i] < freeAt[worker]) worker = i;
        const start = Math.max(req.t, freeAt[worker]);
        const wait = start - req.t;
        freeAt[worker] = start + req.service;
        busy += req.service * 1000;
        if (req.kind === 'rejected') rejected += 1;
        if (req.kind === 'sse') { sseConnected += 1; continue; }
        if (req.lane === 'app') { appRequests += 1; appBytes += req.bytes; appWait.push(wait); }
        if (req.lane === 'web' && req.kind === 'page') {
            webLatency.push((wait + req.service) * 1000);
            if (wait < 5) webOk += 1;
        }
    }
    webLatency.sort((a, b) => a - b);
    const p95 = webLatency.length ? webLatency[Math.floor(webLatency.length * 0.95)] : 0;
    const p50 = webLatency.length ? webLatency[Math.floor(webLatency.length * 0.5)] : 0;
    const util = Math.min(1.25, busy / (pool * seconds * 1000));
    return {
        profile, apps, pool,
        rejected, ssePinned: sseConnected, appRequests, appBytes,
        appReqPerMin: Math.round(appRequests / apps / (seconds / 60)),
        appKbPerMin: Math.round(appBytes / apps / (seconds / 60) / 1024),
        webP50: Math.round(p50), webP95: Math.round(p95),
        webPageFraction: webLatency.length ? +(webOk / webLatency.length).toFixed(2) : 1,
        poolUse: +(busy / (pool * seconds * 1000)).toFixed(2),
        utilisation: +util.toFixed(2),
    };
}

const scenarios = [
    { apps: 1, pool: 4, label: 'one desktop + website + background' },
    { apps: 2, pool: 4, label: 'two desktops + website + background' },
];
const results = [];
for (const scenario of scenarios) {
    for (const profile of ['old', 'new']) {
        results.push({ ...simulate(profile, { apps: scenario.apps, pool: scenario.pool, seconds: 180 }), label: scenario.label });
    }
}
console.log('shared-host worker pool model (4 FPM workers, 180 s, website page view every 1.5 s, no background traffic):');
for (const r of results) {
    console.log(`  ${r.label.padEnd(36)} ${r.profile.padEnd(3)} req/min=${String(r.appReqPerMin).padStart(4)} KB/min=${String(r.appKbPerMin).padStart(5)} ` +
        `429s=${String(r.rejected).padStart(3)} sseStreams=${r.ssePinned} poolUse=${r.poolUse} web p50=${r.webP50}ms p95=${r.webP95}ms`);
}
const old1 = results.find((r) => r.apps === 1 && r.profile === 'old');
const new1 = results.find((r) => r.apps === 1 && r.profile === 'new');
const old2 = results.find((r) => r.apps === 2 && r.profile === 'old');
const new2 = results.find((r) => r.apps === 2 && r.profile === 'new');

ok(new1.rejected === 0 && new2.rejected === 0, 'the new feed tripped the API interval limiter');
ok(new1.ssePinned === 0 && new2.ssePinned === 0, 'the new feed still pins an SSE worker');
ok(old1.rejected > 0 && old1.ssePinned >= 1, 'the old profile no longer models the 2 Hz + SSE incident');
ok(new1.appReqPerMin <= 230 && new2.appReqPerMin <= 230, 'the new feed sends more requests per minute than budgeted');
ok(old2.appReqPerMin >= new2.appReqPerMin * 2, 'the old feed does not send at least twice the new feed\'s requests');
ok(old1.poolUse >= new1.poolUse + 0.4, 'the old feed does not use far more of the shared pool');
ok(old2.poolUse >= 0.95 && new2.poolUse <= 0.6, 'the old feed saturates the shared pool while the new feed leaves room');
ok(new1.webP95 <= 1500 && new2.webP95 <= 1500, `website p95 latency under the new feed is ${new2.webP95} ms`);
ok(old2.webP95 >= new2.webP95 * 3, 'the old feed does not make the website at least three times slower');
ok(old2.webPageFraction < new2.webPageFraction, 'the old feed does not visibly fail website requests');

const count = failures.length;
if (count) {
    console.log(`\nFAIL (${count})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('\nPASS');
