#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as core from '../src/flightPlanCore.js';
import * as edit from '../src/flightPlanEdit.js';
import AirportInfo from '../src/data/AirportInfo.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
const failures = [];
function check(name, cond, detail = '') {
    checks += 1;
    console.log(`${cond ? '  ok  ' : 'FAIL  '}${name}${!cond && detail ? ' :: ' + detail : ''}`);
    if (!cond) failures.push(name);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const port = srv.address().port;
            srv.close(() => resolve(port));
        });
    });
}

function canConnect(port) {
    return new Promise((resolve) => {
        const socket = net.connect(port, '127.0.0.1');
        const done = (value) => { socket.destroy(); resolve(value); };
        socket.setTimeout(400, () => done(false));
        socket.once('connect', () => done(true));
        socket.once('error', () => done(false));
    });
}

function call(port, pathname, headers) {
    return new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', headers }, (res) => {
            let raw = '';
            res.on('data', (chunk) => { raw += chunk; });
            res.on('end', () => {
                let json = null;
                try { json = JSON.parse(raw); } catch (_) { json = null; }
                resolve({ status: res.statusCode, json, raw: raw.slice(0, 160) });
            });
        });
        req.on('error', (err) => resolve({ status: 0, json: null, raw: err.message }));
        req.setTimeout(8000, () => { req.destroy(); resolve({ status: 0, json: null, raw: 'timeout' }); });
        req.end();
    });
}

function runGuard(middleware, req) {
    return new Promise((resolve) => {
        const res = {
            statusCode: 200,
            body: null,
            status(code) { this.statusCode = code; return this; },
            json(payload) { this.body = payload; resolve({ status: this.statusCode, body: payload }); return this; },
        };
        middleware(req, res, () => resolve({ status: 200, body: { next: true } }));
    });
}

const planner = read('src/flightPlanner.js');
const coreSrc = read('src/flightPlanCore.js');
const editSrc = read('src/flightPlanEdit.js');
const winSrc = read('src/flightPlanWindow.js');
const followSrc = read('src/followFlight.js');
const skySrc = read('src/skyArt.js');

check('flightPlanner.js no longer assigns plan through a bracket key', !/plan\s*\[/.test(planner));
check('the old tainted assignment lines are gone', !planner.includes('plan[field] = el.value') && !planner.includes("plan[other] = ''"));
check('flightPlanner.js saves text fields through setPlanField', (planner.match(/setPlanField\(plan, field, el\.value\)/g) || []).length === 4);
check('the airport change clears the old runway through setPlanField', planner.includes("setPlanField(plan, other, '');"));
check('flightPlanner.js imports setPlanField from the bumped core module', /import \{[\s\S]*?\bsetPlanField\b[\s\S]*?\} from '\.\/flightPlanCore\.js\?v=[0-9]+';/.test(planner));
check('flightPlanCore.js rejects proto keys and unknown fields', coreSrc.includes("UNSAFE_PLAN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])") && coreSrc.includes('PLAN_FIELDS.includes(field) && !UNSAFE_PLAN_KEYS.has(field)'));
check('flightPlanCore.js writes an own data property, never a prototype setter', coreSrc.includes('Object.defineProperty(plan, field, { value, writable: true, enumerable: true, configurable: true })'));
check('flightPlanWindow.js also saves through the allowlisted setter', winSrc.includes('setFpField(state.plan, field, v)') && !/state\.plan\[[^\]]*\]\s*=/.test(winSrc) && /} from '\.\/flightPlanEdit\.js\?v=[0-9]+';/.test(winSrc));
check('every core importer uses the bumped cache version', /} from '\.\/flightPlanCore\.js\?v=[0-9]+';/.test(followSrc) && /} from '\.\/flightPlanCore\.js\?v=[0-9]+';/.test(skySrc));

const plan = core.sanitizeDraft({ callsign: 'QFA123', depIcao: 'IRFD' }, AirportInfo);
check('sanitizeDraft returns a plain plan object', plan && typeof plan === 'object' && !Array.isArray(plan) && Object.getPrototypeOf(plan) === Object.prototype);
const rejected = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'polluted', 'depIcao;', '', 'DEPICAO'];
check('setPlanField rejects __proto__, constructor, prototype and every non-allowlisted key', rejected.every((key) => core.setPlanField(plan, key, 'pwned') === false));
check('a rejected key never adds an own property or changes the prototype', !Object.prototype.hasOwnProperty.call(plan, '__proto__') && !Object.prototype.hasOwnProperty.call(plan, 'polluted') && Object.getPrototypeOf(plan) === Object.prototype && plan.constructor === Object && typeof plan.toString === 'function');
check('Object.prototype is not polluted', ({}).polluted === undefined && !('polluted' in {}) && Object.prototype.polluted === undefined);

const loose = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"depIcao":"IRFD","callsign":"QFA123"}');
check('setPlanField refuses the tainted keys of a parsed JSON payload', core.setPlanField(loose, '__proto__', { polluted: true }) === false && core.setPlanField(loose, 'constructor', { prototype: { polluted: true } }) === false && Object.getPrototypeOf(loose) === Object.prototype && loose.polluted === undefined && ({}).polluted === undefined);
const drafted = core.sanitizeDraft(loose, AirportInfo);
check('draft load keeps only allowlisted fields and never pollutes', drafted.depIcao === 'IRFD' && drafted.callsign === 'QFA123' && Object.keys(drafted).every((key) => core.PLAN_FIELDS.includes(key)) && ({}).polluted === undefined);
const bare = Object.create(null);
check('a null-prototype plan also accepts allowlisted fields', core.setPlanField(bare, 'callsign', 'QFA1') === true && bare.callsign === 'QFA1' && core.setPlanField(bare, '__proto__', 'x') === false);

const uiFields = ['ingameCallsign', 'callsign', 'robloxName', 'aircraft', 'flightRules', 'airportNameMode', 'flightLevel'];
check('every FPL window text field still saves', uiFields.every((field) => core.setPlanField(plan, field, 'X') === true && plan[field] === 'X'));
const depRunways = core.runwayOptions(AirportInfo, 'IRFD');
const arrRunways = core.runwayOptions(AirportInfo, 'IMLR');
check('the test airports have runways', depRunways.length > 0 && arrRunways.length > 0);
const pairSaved = core.setPlanField(plan, 'depIcao', 'IRFD') && core.setPlanField(plan, 'depRunway', depRunways[0])
    && core.setPlanField(plan, 'arrIcao', 'IMLR') && core.setPlanField(plan, 'arrRunway', arrRunways[0]);
check('airport and runway changes save', pairSaved === true && plan.depIcao === 'IRFD' && plan.depRunway === depRunways[0] && plan.arrIcao === 'IMLR');
const cleared = core.setPlanField(plan, 'depIcao', 'IGAR') && core.setPlanField(plan, 'depRunway', '');
check('changing the airport clears the old runway the same way as before', cleared === true && plan.depIcao === 'IGAR' && plan.depRunway === '');
const reloaded = core.sanitizeDraft(JSON.parse(JSON.stringify(plan)), AirportInfo);
check('the saved draft reloads with the same values', reloaded.ingameCallsign === 'X' && reloaded.callsign === 'X' && reloaded.aircraft === 'X' && reloaded.depIcao === 'IGAR' && reloaded.arrIcao === 'IMLR' && reloaded.arrRunway === arrRunways[0] && reloaded.depRunway === '');

const board = edit.normalizePlan({ callsign: 'QFA123', dep: 'IRFD' });
const boardRejected = ['__proto__', 'constructor', 'prototype', 'depIcao', 'ingameCallsign', 'polluted', ''].every((key) => edit.setFpField(board, key, 'pwned') === false);
check('setFpField rejects proto keys and fields outside FP_FIELDS', boardRejected && !Object.prototype.hasOwnProperty.call(board, '__proto__') && ({}).polluted === undefined && board.constructor === Object);
check('setFpField accepts every FP_FIELDS entry', edit.FP_FIELDS.every((field) => {
    const target = edit.normalizePlan({});
    return edit.setFpField(target, field, 'AB') === true && target[field] === 'AB';
}) && editSrc.includes("UNSAFE_PLAN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])"));

const legacySrc = read('legacy-node-backend/app.js');
const guardSrc = read('legacy-node-backend/session-guard.js');
check('app.js puts /atis/:icao behind the session middleware', /app\.get\('\/atis\/:icao', requireSession, \(req, res\) => \{/.test(legacySrc) && legacySrc.includes("require('./session-guard')"));
check('the guard reads the website cookie or bearer token and fails closed', guardSrc.includes("'atasoft_session'") && guardSrc.includes('api-session.php') && guardSrc.includes("'login_required'") && guardSrc.includes("'auth_unavailable'"));
check('the legacy backend has no dev-login or auth bypass switch', !/dev-login|devLogin|skipAuth/i.test(guardSrc) && !/dev-login|devLogin/i.test(legacySrc));

check('the session check request has a timeout so a stalled endpoint fails closed', guardSrc.includes('timeout: timeoutMs') && guardSrc.includes('timeoutMs = 5000'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-prbl-'));
let appProcess = null;
let mockServer = null;
try {
    for (const name of ['app.js', 'session-guard.js', 'package.json', 'package-lock.json']) {
        fs.copyFileSync(path.join(root, 'legacy-node-backend', name), path.join(tmp, name));
    }
    const install = spawnSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: tmp, encoding: 'utf8', timeout: 150000, shell: true });
    const installed = install.status === 0 && fs.existsSync(path.join(tmp, 'node_modules', 'express'));
    check('legacy backend dependencies install for a real HTTP run', installed, String(install.stderr || install.stdout || '').slice(0, 200));

    if (installed) {
        const authPort = await freePort();
        const appPort = await freePort();
        const validToken = 'a3f1'.repeat(16);
        mockServer = http.createServer((req, res) => {
            const match = /(?:^|;\s*)atasoft_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
            if (req.url === '/api-session.php' && match && match[1] === validToken) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, user: { id: 1 } }));
                return;
            }
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'login_required' }));
        });
        await new Promise((resolve) => mockServer.listen(authPort, '127.0.0.1', resolve));
        appProcess = spawn(process.execPath, ['app.js'], {
            cwd: tmp,
            env: { ...process.env, PORT: String(appPort), ALLOWED_ORIGINS: `http://127.0.0.1:${appPort}`, ATC24_AUTH_ORIGIN: `http://127.0.0.1:${authPort}` },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let appOutput = '';
        appProcess.stdout.on('data', (chunk) => { appOutput += chunk.toString(); });
        appProcess.stderr.on('data', (chunk) => { appOutput += chunk.toString(); });
        let ready = false;
        for (let i = 0; i < 100 && !ready; i++) {
            await sleep(100);
            ready = await canConnect(appPort);
        }
        check('legacy backend starts on the test port', ready, appOutput.slice(0, 200));
        if (ready) {
            const anon = await call(appPort, '/atis/EGLL', {});
            check('GET /atis/:icao without a session is refused with 401 login_required', anon.status === 401 && anon.json && anon.json.error === 'login_required', JSON.stringify(anon));
            const badCookie = await call(appPort, '/atis/EGLL', { cookie: 'atasoft_session=' + 'b'.repeat(64) });
            check('GET /atis/:icao with an unknown session cookie is refused', badCookie.status === 401 && badCookie.json && badCookie.json.error === 'login_required', JSON.stringify(badCookie));
            const malformed = await call(appPort, '/atis/EGLL', { cookie: 'atasoft_session=not-a-real-token' });
            check('GET /atis/:icao with a malformed cookie is refused', malformed.status === 401 && malformed.json && malformed.json.error === 'login_required', JSON.stringify(malformed));
            const wrongName = await call(appPort, '/atis/EGLL', { cookie: 'other=' + validToken });
            check('GET /atis/:icao with the token under the wrong cookie name is refused', wrongName.status === 401, JSON.stringify(wrongName));
            const badBearer = await call(appPort, '/atis/EGLL', { authorization: 'Bearer ' + 'c'.repeat(64) });
            check('GET /atis/:icao with an unknown bearer token is refused', badBearer.status === 401 && badBearer.json && badBearer.json.error === 'login_required', JSON.stringify(badBearer));
            const authed = await call(appPort, '/atis/EGLL', { cookie: 'theme=dark; atasoft_session=' + validToken });
            const authedReached = authed.status === 200
                ? (authed.json && authed.json.airport === 'EGLL' && typeof authed.json.letter === 'string')
                : (authed.status === 404 && authed.json && authed.json.error === 'ATIS data not available for this airport.');
            check('GET /atis/:icao with a signed-in session reaches the handler', authedReached, JSON.stringify(authed));
            const bearer = await call(appPort, '/atis/EGLL', { authorization: 'Bearer ' + validToken });
            const bearerReached = bearer.status === 200
                ? (bearer.json && bearer.json.airport === 'EGLL')
                : (bearer.status === 404 && bearer.json && bearer.json.error === 'ATIS data not available for this airport.');
            check('GET /atis/:icao with a signed-in bearer token reaches the handler', bearerReached, JSON.stringify(bearer));
            const data = await call(appPort, '/data', {});
            check('the existing panel route /data still answers without a session', data.status === 200 && data.json !== null, JSON.stringify(data).slice(0, 120));
        }

        const requireTmp = createRequire(path.join(tmp, 'package.json'));
        const guard = requireTmp(path.join(tmp, 'session-guard.js'));
        const okReq = { headers: { cookie: 'x=1; atasoft_session=' + validToken } };
        const allowed = await runGuard(guard.createSessionGuard({ verify: async () => 'ok' }), okReq);
        const expectedHash = crypto.createHash('sha256').update(validToken).digest('hex');
        check('guard calls next() and records the token hash for an accepted session', allowed.body && allowed.body.next === true && okReq.atc24Session && okReq.atc24Session.tokenHash === expectedHash);
        const denied = await runGuard(guard.createSessionGuard({ verify: async () => 'denied' }), { headers: { cookie: 'atasoft_session=' + validToken } });
        check('guard answers 401 login_required when the session check denies', denied.status === 401 && denied.body && denied.body.error === 'login_required');
        const down = await runGuard(guard.createSessionGuard({ verify: async () => 'unavailable' }), { headers: { cookie: 'atasoft_session=' + validToken } });
        check('guard fails closed with 503 auth_unavailable when the session check is down', down.status === 503 && down.body && down.body.error === 'auth_unavailable');
        const missing = await runGuard(guard.createSessionGuard({ verify: async () => 'ok' }), { headers: {} });
        check('guard refuses a request with no session before calling the verifier', missing.status === 401 && missing.body && missing.body.error === 'login_required');
        const closedPort = await freePort();
        const refused = await runGuard(guard.createSessionGuard({ authOrigin: 'http://127.0.0.1:' + closedPort }), { headers: { cookie: 'atasoft_session=' + validToken } });
        check('guard answers 503 auth_unavailable when the session endpoint refuses the connection', refused.status === 503 && refused.body && refused.body.error === 'auth_unavailable', JSON.stringify(refused));
        const stallPort = await freePort();
        const stallServer = http.createServer(() => {});
        const stallUp = await new Promise((resolve) => {
            stallServer.once('error', () => resolve(false));
            stallServer.listen(stallPort, '127.0.0.1', () => resolve(true));
        });
        if (stallUp) {
            const startedAt = Date.now();
            const stalled = await runGuard(guard.createSessionGuard({ authOrigin: 'http://127.0.0.1:' + stallPort, timeoutMs: 400 }), { headers: { cookie: 'atasoft_session=' + validToken } });
            const elapsed = Date.now() - startedAt;
            check('guard answers 503 auth_unavailable within the timeout when the session endpoint stalls', stalled.status === 503 && stalled.body && stalled.body.error === 'auth_unavailable' && elapsed >= 350 && elapsed < 4000, 'elapsed=' + elapsed);
            if (typeof stallServer.closeAllConnections === 'function') stallServer.closeAllConnections();
            stallServer.close();
        } else {
            check('stall server for the guard timeout test started', false);
        }
        check('guard accepts the cookie or bearer token and ignores everything else', guard.sessionToken({ headers: { cookie: 'a=1; atasoft_session=' + validToken } }, 'atasoft_session') === validToken
            && guard.sessionToken({ headers: { authorization: 'Bearer ' + validToken } }, 'atasoft_session') === validToken
            && guard.sessionToken({ headers: { cookie: 'atasoft_session=short' } }, 'atasoft_session') === '');
    }
} finally {
    if (appProcess) { try { appProcess.kill(); } catch (_) {} }
    if (mockServer) { try { mockServer.close(); } catch (_) {} }
    await sleep(400);
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) {}
}
console.log(`\n${checks} checks, ${failures.length} failed`);
if (failures.length) {
    for (const name of failures) console.log('FAILED: ' + name);
    process.exitCode = 1;
} else {
    console.log('PASS');
}
