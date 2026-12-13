// =============================================================================
// ATASOFT ATC24 Radar - end-to-end test of the signed-in layer.
//
// No real Discord/Bloxlink/Roblox account is used and no production database is
// touched. A small fake provider speaks the three HTTPS APIs, the PHP built-in
// server runs the real entry points through tools/dev-router.php, and a real
// SQLite file is created in tools/.tmp-auth-test. The test asserts:
//
//   * every page/endpoint is behind /login, except login/privacy/terms;
//   * the OAuth state is single-use and is bound to a short-lived HttpOnly/SameSite=Lax cookie;
//   * the session row stores SHA-256(cookie), not the cookie;
//   * the 15-day expiry is exact;
//   * a not-in-guild Bloxlink 404 lands on /verify and the 25 s retry cooldown
//     is enforced by the server;
//   * the direct profile and three public mirrors race; the first usable
//     response wins and AllOrigins is used only after all of them fail;
//   * a successful Bloxlink + Roblox lookup is cached (one Roblox attempt per
//     sign-in, not one per page view);
//   * chat requires a position, requires same-origin + CSRF, is stored and
//     filtered by local airspace region;
//   * queue join / your-turn events fire once;
//   * a 7700 mark is published to /api-state.php and can be cleared;
//   * logout revokes the row and expires a session.
//
// The scratch directory is removed when the run passes. On a failure it is kept
// so the PHP log and database can be inspected.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-auth-test');
const dbPath = path.join(tmp, 'auth.sqlite');
const controllersPath = path.join(tmp, 'controllers.json');
const flightboardPath = path.join(tmp, 'flightboard.json');
const secretsPath = path.join(tmp, 'credentials.php');
const phpLogPath = path.join(tmp, 'php-server.log');
const mailPath = path.join(tmp, 'mail.jsonl');
const consentVersion = '2026-12-10';

fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });

let checks = 0;
const failures = [];
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failures.push(name + (detail ? ` :: ${detail}` : ''));
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}

function phpValue(value) {
    if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    if (typeof value === 'number') return String(value);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (value && typeof value === 'object') {
        return '[' + Object.entries(value)
            .map(([key, item]) => `'${key}' => ${phpValue(item)}`)
            .join(', ') + ']';
    }
    return 'null';
}

function phpDb(code) {
    const encoded = Buffer.from(dbPath, 'utf8').toString('base64');
    const script = `$pdo = new PDO('sqlite:'.base64_decode('${encoded}'));`
        + `$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);`
        + code;
    return execFileSync(process.env.PHP_BIN || 'php', ['-r', script], { encoding: 'utf8' }).trim();
}

const discordUser = {
    id: '214858075650260992',
    username: 'testcontroller',
    global_name: 'Test Controller',
    discriminator: '0',
    avatar: null,
    email: 'test@example.com',
    verified: true,
    avatar_decoration_data: null,
};

const robloxProfile = {
    description: '',
    created: '2017-10-18T13:49:56.79Z',
    isBanned: false,
    externalAppDisplayName: null,
    hasVerifiedBadge: false,
    id: 146941966,
    name: 'dorukbabapro2025',
    displayName: 'dorukbabapro2025',
};

let bloxlinkMode = 'not_in_guild'; // not_in_guild | verified
let robloxMode = 'ok'; // ok | direct_fail
let proxyMode = 'ok'; // ok | fail
let allOriginsMode = 'ok'; // ok | fail | fail_once
let allOriginsFailuresRemaining = 0;
let robloxCalls = 0;
let proxyCalls = 0;
let allOriginsCalls = 0;
let joinCalls = 0;
let tokenCalls = 0;
let tokenBody = '';

const fake = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
        const json = (status, payload) => {
            response.writeHead(status, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(payload));
        };

        if (request.method === 'POST' && url.pathname === '/api/oauth2/token') {
            tokenCalls += 1;
            tokenBody = raw;
            if (!raw.includes('code=test-code') || !raw.includes('client_secret=')) {
                return json(400, { error: 'invalid_grant' });
            }
            // Discord documents exactly grant_type/code/redirect_uri plus the
            // client credentials here; scope belongs on the authorize URL.
            if (raw.includes('scope=')) {
                return json(400, { error: 'invalid_request', error_description: 'scope_not_allowed_here' });
            }
            return json(200, {
                access_token: 'test-access-token',
                token_type: 'Bearer',
                expires_in: 604800,
                scope: 'openid identify email',
            });
        }

        if (request.method === 'GET' && url.pathname === '/api/users/@me') {
            if (request.headers.authorization !== 'Bearer test-access-token') {
                return json(401, { message: '401: Unauthorized' });
            }
            return json(200, discordUser);
        }

        if (request.method === 'PUT' && /^\/api\/guilds\/[^/]+\/members\/[^/]+$/.test(url.pathname)) {
            if (request.headers.authorization !== 'Bot test-bot-token') {
                return json(401, { message: '401: Unauthorized' });
            }
            joinCalls += 1;
            response.writeHead(204);
            return response.end();
        }

        if (request.method === 'GET' && /^\/v4\/public\/guilds\/[^/]+\/discord-to-roblox\/[^/]+$/.test(url.pathname)) {
            if (request.headers.authorization !== 'test-bloxlink-key') {
                return json(401, { error: 'Unauthorized' });
            }
            if (bloxlinkMode === 'verified') {
                return json(200, { robloxID: '146941966' });
            }
            return json(404, { error: 'User not found' });
        }

        if (request.method === 'GET' && url.pathname === '/v1/users/146941966') {
            robloxCalls += 1;
            if (robloxMode === 'direct_fail') {
                return json(503, { error: 'direct_blocked' });
            }
            return json(200, robloxProfile);
        }

        if (request.method === 'GET' && url.pathname === '/raw') {
            allOriginsCalls += 1;
            const target = String(url.searchParams.get('url') || '');
            if (!target.endsWith('/v1/users/146941966')) {
                return json(400, { error: 'bad_target' });
            }
            if (allOriginsMode === 'fail' || allOriginsFailuresRemaining > 0) {
                if (allOriginsFailuresRemaining > 0) allOriginsFailuresRemaining -= 1;
                return json(520, { error: 'origin_timeout' });
            }
            return json(200, robloxProfile);
        }

        return json(404, { error: 'not_found', path: url.pathname });
    });
});

await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
const fakePort = fake.address().port;

const profileFake = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/v1/users/146941966') {
        proxyCalls += 1;
        if (proxyMode === 'fail') {
            response.writeHead(503, { 'Content-Type': 'application/json' });
            return response.end(JSON.stringify({ error: 'proxy_unavailable' }));
        }
        response.writeHead(200, { 'Content-Type': 'application/json' });
        return response.end(JSON.stringify(robloxProfile));
    }
    response.writeHead(404, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ error: 'not_found' }));
});
await new Promise((resolve) => profileFake.listen(0, '127.0.0.1', resolve));
const proxyPort = profileFake.address().port;

const phpPort = await freePort();
const origin = `http://127.0.0.1:${phpPort}`;
const base = origin;

fs.writeFileSync(secretsPath, `<?php
if (!defined('ATASOFT_ATC24RADAR')) { http_response_code(403); exit('Forbidden'); }
return ${phpValue({
    app_origin: origin,
    discord_client_id: 'test-client-id',
    discord_client_secret: 'test-client-secret',
    discord_guild_id: '1568873323264483339',
    discord_invite: 'https://discord.gg/ZMTC96wSx4',
    discord_bot_token: 'test-bot-token',
    discord_api_base: `http://127.0.0.1:${fakePort}/api`,
    discord_oauth_base: `http://127.0.0.1:${fakePort}/oauth2/authorize`,
    bloxlink_api_key: 'test-bloxlink-key',
    bloxlink_guild_id: '1568873323264483339',
    bloxlink_api_base: `http://127.0.0.1:${fakePort}`,
    roblox_api_base: `http://127.0.0.1:${fakePort}`,
    roblox_roproxy_base: `http://127.0.0.1:${proxyPort}`,
    roblox_ff_roproxy_base: `http://127.0.0.1:${proxyPort}`,
    roblox_rotunnel_base: `http://127.0.0.1:${proxyPort}`,
    roblox_allorigins_base: `http://localhost:${fakePort}/raw`,
    roblox_allorigins_retry_delay_ms: 50,
    oauth_redirect_uri: `${origin}/login`,
    session_days: 15,
})};
`);

const logFd = fs.openSync(phpLogPath, 'a');
const php = spawn(process.env.PHP_BIN || 'php', [
    '-S', `127.0.0.1:${phpPort}`, '-t', root, path.join(root, 'tools', 'dev-router.php'),
], {
    cwd: root,
    env: {
        ...process.env,
        ATASOFT_ENV: 'test',
        ATASOFT_SECRETS_FILE: secretsPath,
        ATASOFT_DB_PATH: dbPath,
        ATASOFT_CONTROLLERS_FILE: controllersPath,
        ATASOFT_FLIGHTBOARD_FILE: flightboardPath,
        ATASOFT_COOKIE_SECURE: '0',
        ATASOFT_ROBLOX_ALLORIGINS_RETRY_DELAY_MS: '50',
        ATASOFT_MAIL_CAPTURE_PATH: mailPath,
    },
    stdio: ['ignore', logFd, logFd],
    windowsHide: true,
});

let cookie = '';
let oauthStateCookie = '';
async function request(pathname, options = {}) {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Cookie')) {
        const jar = [];
        if (cookie) jar.push(`atasoft_session=${cookie}`);
        if (oauthStateCookie) jar.push(`atasoft_oauth_state=${oauthStateCookie}`);
        if (jar.length) headers.set('Cookie', jar.join('; '));
    }
    const response = await fetch(base + pathname, { ...options, headers, redirect: 'manual' });
    const cookies = typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie') || ''];
    for (const line of cookies) {
        const match = /(?:^|,\s*)atasoft_session=([^;]*)/.exec(line || '');
        // PHP signs a deletion as value "deleted" plus a past expiry; both an
        // empty value and "deleted" mean the jar no longer has a session.
        if (match) cookie = match[1] && match[1] !== 'deleted' ? decodeURIComponent(match[1]) : '';
        const stateMatch = /(?:^|,\s*)atasoft_oauth_state=([^;]*)/.exec(line || '');
        if (stateMatch) oauthStateCookie = stateMatch[1] && stateMatch[1] !== 'deleted' ? decodeURIComponent(stateMatch[1]) : '';
    }
    return response;
}

function writeControllers(entries) {
    fs.writeFileSync(controllersPath, JSON.stringify(entries));
}

function csrfOf(payload) {
    return payload && payload.csrf ? payload.csrf : '';
}

// Redirects now preserve the requested destination as ?next=/. Compare the
// path and the query values we care about instead of one brittle full string;
// a missing or wrong destination still fails the check.
function redirectsTo(response, pathname, params = {}) {
    if (response.status !== 302) return false;
    const value = String(response.headers.get('location') || '');
    if (value === '') return false;
    const target = new URL(value, origin);
    if (target.pathname !== pathname) return false;
    return Object.entries(params).every(([key, expected]) => target.searchParams.get(key) === expected);
}

function capturedMails() {
    try {
        return fs.readFileSync(mailPath, 'utf8')
            .split('\n')
            .filter((line) => line.trim() !== '')
            .map((line) => JSON.parse(line));
    } catch (error) {
        return [];
    }
}

function latestMailContaining(needle) {
    const list = capturedMails();
    for (let i = list.length - 1; i >= 0; i -= 1) {
        if (String(list[i].subject || '').includes(needle)) return list[i];
    }
    return null;
}

async function main() {
    // Wait for the PHP server to answer a real page.
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
        try {
            const response = await fetch(base + '/login', { redirect: 'manual' });
            if (response.status === 200) { ready = true; break; }
        } catch (error) { /* not up yet */ }
        await sleep(120);
    }
    if (!ready) throw new Error('PHP server did not start');

    console.log('1. The wall');
    const rootResponse = await request('/');
    const rootHtml = await rootResponse.text();
    check('anonymous / serves the indexable public front page',
        rootResponse.status === 200
        && rootHtml.includes('name="robots" content="index, follow')
        && rootHtml.includes(`rel="canonical" href="${origin}/"`)
        && rootHtml.includes('<h1>Live ATC radar'),
        `${rootResponse.status} ${rootResponse.headers.get('location')}`);

    const loginPage = await request('/login');
    const loginHtml = await loginPage.text();
    check('login page renders the Discord action', loginPage.status === 200 && loginHtml.includes('Continue with Discord') && loginHtml.includes('/auth-discord'));
    check('login page shows a clear Discord server button', loginHtml.includes('public-login__invite') && loginHtml.includes('Join the ATASOFT Discord'));
    const loginCanonical = `${origin}/login`;
    check('login page is indexable with canonical and rich SEO metadata', loginHtml.includes('name="robots" content="index, follow') && loginHtml.includes(`rel="canonical" href="${loginCanonical}"`) && loginHtml.includes('property="og:title"') && loginHtml.includes('application/ld+json'));
    check('login page links privacy and terms', loginHtml.includes('/privacy') && loginHtml.includes('/terms'));

    const dataAnonymous = await request('/data.php');
    check('anonymous data.php is 401 JSON', dataAnonymous.status === 401 && String(dataAnonymous.headers.get('content-type')).includes('application/json'));

    // ATASOFT v6.1.8: /admin is deliberately outside the Discord guard. It has
    // its own password gate, and the operator must reach it even when their
    // Discord session is missing, expired or unverified.
    const adminAnonymous = await request('/admin');
    const adminAnonymousHtml = await adminAnonymous.text();
    check('anonymous /admin serves its own password gate',
        adminAnonymous.status === 200 && adminAnonymousHtml.includes('name="password"') && !String(adminAnonymous.headers.get('location') || '').includes('/login'),
        `${adminAnonymous.status} ${adminAnonymous.headers.get('location')}`);

    for (const guarded of ['/flight-planner', '/follow-flight', '/sky-art-maker']) {
        const response = await request(guarded);
        check(`anonymous ${guarded} is gated`, response.status === 302 && String(response.headers.get('location')).startsWith('/login'), `${response.status} ${response.headers.get('location')}`);
    }
    // The public pages a visitor can read without an account are indexable:
    // they answer 200, carry a canonical URL and are listed in the sitemap.
    for (const publicPath of ['/docs', '/guide', '/about', '/atis', '/pilot', '/download']) {
        const response = await request(publicPath);
        const html = await response.text();
        check(`anonymous ${publicPath} is public and indexable`,
            response.status === 200 && html.includes(`rel="canonical" href="${origin}${publicPath}`),
            `${response.status} ${response.headers.get('location')}`);
    }
    const atisJsonAnonymous = await request('/atis?icao=IRFD&format=json');
    check('anonymous ATIS JSON is 401, not a redirect', atisJsonAnonymous.status === 401 && String(atisJsonAnonymous.headers.get('content-type')).includes('application/json'));

    const chatAnonymous = await request('/api/chat?scope=global');
    check('anonymous chat API is 401 JSON', chatAnonymous.status === 401);
    const clientLogAnonymous = await request('/client-log.php', { method: 'POST', body: '{}' });
    check('anonymous client log beacon is 401', clientLogAnonymous.status === 401);
    const fplAnonymous = await request('/fpl-feed.php', { method: 'POST', body: '{"plans":[]}' });
    check('anonymous flight-plan relay is 401', fplAnonymous.status === 401);

    const privacy = await request('/privacy');
    check('privacy policy is public', privacy.status === 200 && (await privacy.text()).includes('Privacy Policy'));
    const terms = await request('/terms');
    check('terms of service are public', terms.status === 200 && (await terms.text()).includes('Terms of Service'));

    console.log('2. OAuth');
    const start = await request('/auth-discord');
    const authorize = new URL(String(start.headers.get('location')));
    const state = authorize.searchParams.get('state');
    check('auth start redirects to the provider', start.status === 302 && authorize.origin === `http://127.0.0.1:${fakePort}`);
    const authorizeScope = authorize.searchParams.get('scope') || '';
    check('authorize scope asks only for identify and email',
        authorizeScope.includes('identify') && authorizeScope.includes('email')
        && !authorizeScope.includes('guilds.join'));
    check('authorize redirect_uri is /login', authorize.searchParams.get('redirect_uri') === `${origin}/login`);
    check('state is 64 hex characters', /^[a-f0-9]{64}$/.test(state || ''));
    const stateCookieHeader = start.headers.getSetCookie().find((line) => line.startsWith('atasoft_oauth_state=')) || '';
    check('OAuth state cookie is HttpOnly, SameSite=Lax and scoped to /login',
        /HttpOnly/i.test(stateCookieHeader) && /SameSite=Lax/i.test(stateCookieHeader) && /Path=\/login/i.test(stateCookieHeader));

    const callback = await request(`/login?code=test-code&state=${state}&iss=${encodeURIComponent('https://discord.com')}`);
    check('callback with a not-in-guild account lands on /verify', callback.status === 302 && String(callback.headers.get('location')).startsWith('/verify'), String(callback.headers.get('location')));

    const replayedCallback = await request(`/login?code=test-code&state=${state}`);
    const replayedHtml = await replayedCallback.text();
    check(
        'a replayed OAuth state is rejected and leaves a reference id',
        replayedCallback.status === 200 && replayedHtml.includes('expired') && /Reference\s*<code>/.test(replayedHtml),
        `${replayedCallback.status} ${replayedHtml.slice(0, 120)}`
    );

    const bindingStart = await request('/auth-discord');
    const bindingState = new URL(String(bindingStart.headers.get('location'))).searchParams.get('state');
    const tokensBeforeBinding = tokenCalls;
    oauthStateCookie = '';
    const bindingRejected = await request(`/login?code=test-code&state=${bindingState}&iss=${encodeURIComponent('https://discord.com')}`);
    const bindingHtml = await bindingRejected.text();
    check('callback without the browser state cookie is rejected before exchange',
        bindingRejected.status === 200 && bindingHtml.includes('expired') && tokenCalls === tokensBeforeBinding,
        `${bindingRejected.status} ${bindingHtml.slice(0, 120)}`);

    const issuerStart = await request('/auth-discord');
    const issuerState = new URL(String(issuerStart.headers.get('location'))).searchParams.get('state');
    const tokensBeforeIssuer = tokenCalls;
    const issuerRejected = await request(
        `/login?code=test-code&state=${issuerState}&iss=${encodeURIComponent('https://evil.example')}`
    );
    const issuerHtml = await issuerRejected.text();
    check(
        'callback rejects a foreign issuer before token exchange',
        issuerRejected.status === 200 && issuerHtml.includes('unexpected sign-in issuer') && tokenCalls === tokensBeforeIssuer,
        `${issuerRejected.status} ${issuerHtml.slice(0, 120)}`
    );

    const rawCookie = cookie;
    check('session cookie is 64 hex characters', /^[a-f0-9]{64}$/.test(rawCookie));
    const cookieHeader = callback.headers.getSetCookie().find((line) => line.startsWith('atasoft_session=')) || '';
    check('session cookie is HttpOnly', /HttpOnly/i.test(cookieHeader));
    check('session cookie is SameSite=Lax', /SameSite=Lax/i.test(cookieHeader));

    const verifyPage = await request('/verify');
    const verifyHtml = await verifyPage.text();
    check('verify page asks the user to join and run Bloxlink', verifyPage.status === 200 && verifyHtml.includes('see you on our Discord server') && verifyHtml.includes('If you'), verifyHtml.slice(0, 160));
    check('verify page makes the Discord server action prominent', verifyHtml.includes('auth-server-cta is-priority') && verifyHtml.includes('JOIN THE ATASOFT DISCORD SERVER') && verifyHtml.indexOf('auth-server-cta') < verifyHtml.indexOf('auth-discord-verify'));

    const csrfSession = await (await request('/api-session.php')).json();
    check('session API works before verification (for the CSRF token)', csrfSession.ok === true && Boolean(csrfSession.csrf));
    const csrf = csrfOf(csrfSession);
    check('account is marked not_in_guild', csrfSession.user && csrfSession.user.verification_state === 'not_in_guild');
    check('unverified state API is 403', (await request('/api-state.php')).status === 403);

    const cooldown = await request('/verify', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': origin,
        },
        body: `csrf=${encodeURIComponent(csrf)}`,
    });
    check('server enforces the 25-second retry cooldown', cooldown.status === 302 && String(cooldown.headers.get('location')).includes('error=cooldown'), String(cooldown.headers.get('location')));

    console.log('3. Bloxlink + Roblox');
    const resetUnverified = () => phpDb(`$pdo->exec("UPDATE users SET last_verify_at = 0, verification_state = 'unverified', verification_error = NULL, roblox_id = NULL, roblox_name = NULL, roblox_display_name = NULL, roblox_created = NULL, roblox_banned = 0, roblox_verified_at = NULL");`);
    const verifyPost = () => request('/verify', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': origin,
        },
        body: `csrf=${encodeURIComponent(csrf)}`,
    });

    bloxlinkMode = 'verified';
    resetUnverified();
    robloxMode = 'direct_fail';
    proxyMode = 'fail';
    allOriginsMode = 'fail';
    const failed = await verifyPost();
    const failedHtml = await failed.text();
    check('all profile routes failing keeps the user on the verification page',
        failed.status === 200 && failedHtml.includes('Roblox profile temporarily unavailable'),
        `${failed.status} ${failedHtml.slice(0, 140)}`);
    check('the failure page shows green Bloxlink and red Roblox steps',
        failedHtml.includes('auth-timeline-item is-done')
        && failedHtml.includes('auth-timeline-item is-error')
        && failedHtml.includes('Roblox profile unavailable')
        && failedHtml.includes('auth-meta-error'),
        failedHtml.slice(0, 240));
    check('the failure page explains the background polling and leaks no JSON',
        failedHtml.includes('polled several Roblox APIs')
        && !failedHtml.includes('direct_blocked')
        && !failedHtml.includes('origin_timeout')
        && !failedHtml.includes('proxy_unavailable'),
        failedHtml.slice(0, 240));
    check('the failure page keeps the Discord server action prominent',
        failedHtml.includes('auth-server-cta is-priority')
        && failedHtml.includes('JOIN THE ATASOFT DISCORD SERVER'),
        failedHtml.slice(0, 240));

    resetUnverified();
    robloxMode = 'direct_fail';
    proxyMode = 'ok';
    allOriginsMode = 'ok';
    const proxyCallsBefore = proxyCalls;
    const allOriginsCallsBeforeProxy = allOriginsCalls;
    const proxyVerified = await verifyPost();
    check('a mirror profile verifies the account without AllOrigins',
        redirectsTo(proxyVerified, '/verify-email', { send: '1', next: '/' })
        && proxyCalls > proxyCallsBefore
        && allOriginsCalls === allOriginsCallsBeforeProxy,
        `${proxyVerified.status} ${proxyVerified.headers.get('location')} proxy=${proxyCalls - proxyCallsBefore} allorigins=${allOriginsCalls - allOriginsCallsBeforeProxy}`);

    resetUnverified();
    robloxMode = 'direct_fail';
    proxyMode = 'fail';
    allOriginsMode = 'fail_once';
    allOriginsFailuresRemaining = 1;
    const allOriginsCallsBeforeFallback = allOriginsCalls;
    const fallbackStarted = Date.now();
    const verified = await verifyPost();
    const fallbackElapsed = Date.now() - fallbackStarted;
    check('AllOrigins is the last resort and retries once after every mirror fails',
        redirectsTo(verified, '/verify-email', { send: '1', next: '/' })
        && allOriginsCalls - allOriginsCallsBeforeFallback === 2
        && fallbackElapsed >= 30,
        `${verified.status} ${verified.headers.get('location')} allorigins=${allOriginsCalls - allOriginsCallsBeforeFallback} elapsed=${fallbackElapsed}ms`);

    console.log('3b. Email ownership and OTP');
    const emailPage = await request('/verify-email');
    const emailHtml = await emailPage.text();
    check('the email gateway page renders for a Bloxlink-verified account',
        emailPage.status === 200
        && emailHtml.includes('Email <span class="auth-gradient-text">verification</span> for notifications')
        && emailHtml.includes('6-digit code'),
        `${emailPage.status} ${emailHtml.slice(0, 160)}`);
    const emailSend = await request('/verify-email?send=1');
    check('the first email gateway visit sends the OTP once',
        redirectsTo(emailSend, '/verify-email', { sent: '1', next: '/' }),
        `${emailSend.status} ${emailSend.headers.get('location')}`);
    const otpMail = latestMailContaining('verification code');
    const otpCode = otpMail ? (String(otpMail.html || '').match(/font-size:\d+px[^>]*>\s*(\d{6})/) || [])[1] : '';
    check('the verification mail reaches the captured SMTP envelope',
        Boolean(otpMail)
        && String(otpMail.to) === 'test@example.com'
        && String(otpMail.from).includes('noreply@atasoft.xyz')
        && /^\d{6}$/.test(String(otpCode || '')),
        otpMail ? `${otpMail.to} ${otpMail.subject} code=${otpCode}` : 'no mail captured');
    check('the verification mail uses the radar template and the account name',
        Boolean(otpMail)
        && String(otpMail.html).includes('ATC24 Radar')
        && String(otpMail.subject).includes('ATC24 Radar')
        && String(otpMail.html).includes('dorukbabapro2025'),
        otpMail ? String(otpMail.subject) : 'no mail captured');

    const badEmailPost = await request('/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin },
        body: new URLSearchParams({ csrf, action: 'verify', code: '000000' }).toString(),
    });
    const badEmailHtml = await badEmailPost.text();
    check('a wrong OTP is refused without consuming the account',
        badEmailPost.status === 200 && badEmailHtml.includes('The code is incorrect'),
        `${badEmailPost.status} ${badEmailHtml.slice(0, 160)}`);
    const emailVerified = await request('/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin },
        body: new URLSearchParams({ csrf, action: 'verify', code: otpCode, notifications: '1' }).toString(),
    });
    check('the correct OTP passes the email gate',
        emailVerified.status === 302 && String(emailVerified.headers.get('location')) === '/',
        `${emailVerified.status} ${emailVerified.headers.get('location')}`);
    let welcomeMail = latestMailContaining("Your account is ready");
    for (let attempt = 0; !welcomeMail && attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        welcomeMail = latestMailContaining("Your account is ready");
    }
    check('a verified controller receives the radar welcome mail', Boolean(welcomeMail), welcomeMail ? String(welcomeMail.subject) : 'no welcome mail');

    // ATASOFT v6.1.8: a newly verified account has not accepted the Terms and
    // Privacy Policy yet, so the first radar request must go to /consent, and
    // the POST records the accepted revision on the account.
    const consentGate = await request('/');
    check('a verified account must accept the terms before the radar',
        redirectsTo(consentGate, '/consent', { next: '/' }),
        `${consentGate.status} ${consentGate.headers.get('location')}`);
    const consentPage = await request('/consent');
    const consentHtml = await consentPage.text();
    check('the consent page shows both documents and the submit action',
        consentPage.status === 200
        && consentHtml.includes('/terms')
        && consentHtml.includes('/privacy')
        && consentHtml.includes('Accept and open the radar'),
        consentPage.status);
    const consentPost = await request('/consent', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': origin,
        },
        body: `csrf=${encodeURIComponent(csrf)}&accept_terms=1&accept_privacy=1&confirm_age=1`,
    });
    check('accepting both documents unlocks the account',
        consentPost.status === 302 && String(consentPost.headers.get('location')) === '/',
        `${consentPost.status} ${consentPost.headers.get('location')}`);
    const consentRows = JSON.parse(phpDb('echo json_encode($pdo->query("SELECT tos_version, tos_accepted_at FROM users LIMIT 1")->fetchAll(PDO::FETCH_ASSOC));'));
    check('the accepted revision is stored on the account',
        consentVersion !== ''
        && (consentRows[0] || {}).tos_version === consentVersion
        && Number((consentRows[0] || {}).tos_accepted_at) > 0,
        `configured=${consentVersion} ${JSON.stringify(consentRows[0] || {})}`);

    // ATASOFT v6.1.3: a newly verified account has not opened the current
    // release notes yet, so the first radar request must go to /update. Opening
    // that page records the receipt; the next radar request must pass.
    const releaseGate = await request('/');
    check('an unread release redirects the verified account to /update',
        redirectsTo(releaseGate, '/update', { next: '/' }),
        `${releaseGate.status} ${releaseGate.headers.get('location')}`);
    const releasePage = await request('/update');
    const releaseHtml = await releasePage.text();
    check('the release page opens for the verified account', releasePage.status === 200
        && releaseHtml.includes("I've read this - take me to the radar")
        && releaseHtml.includes('v6.1.3'), `${releasePage.status}`);

    const index = await request('/');
    const indexHtml = await index.text();
    check('radar renders for the verified account', index.status === 200 && indexHtml.includes('window.ATASOFT_SESSION'));
    const indexCanonical = `${origin}/`;
    check('signed-in radar page is excluded from search indexes', indexHtml.includes('name="robots" content="noindex, nofollow"') && indexHtml.includes(`rel="canonical" href="${indexCanonical}"`) && indexHtml.includes('application/ld+json'));
    check('radar embeds the linked Roblox name', indexHtml.includes('dorukbabapro2025'));
    check('radar loads the chat module', indexHtml.includes('src/chat.js'));
    check('radar top bar offers settings and logout', indexHtml.includes('id="settings-top-button"') && indexHtml.includes('class="top-logout-form"') && indexHtml.includes('name="csrf"'));
    check('name field is read-only', /id="atasoft-atc-name"[^>]*readonly/i.test(indexHtml));
    const emailSettings = await request('/verify-email?settings=1');
    const emailSettingsHtml = await emailSettings.text();
    check('the radar exposes the email notification preference page',
        emailSettings.status === 200
        && emailSettingsHtml.includes('Send queue and ATC emails')
        && emailSettingsHtml.includes('Save preference'),
        `${emailSettings.status} ${emailSettingsHtml.slice(0, 160)}`);

    const dbRows = JSON.parse(phpDb('echo json_encode($pdo->query("SELECT token_hash, csrf, created_at, expires_at, user_id FROM sessions ORDER BY id DESC LIMIT 1")->fetchAll(PDO::FETCH_ASSOC));'));
    const dbSession = dbRows[0] || {};
    const cookieHash = crypto.createHash('sha256').update(rawCookie).digest('hex');
    check('database stores SHA-256(cookie), not the cookie', dbSession.token_hash === cookieHash && dbSession.token_hash !== rawCookie);
    check('session lifetime is exactly 15 days', Number(dbSession.expires_at) - Number(dbSession.created_at) === 15 * 86400, `${Number(dbSession.expires_at) - Number(dbSession.created_at)}`);
    const userRows = JSON.parse(phpDb('echo json_encode($pdo->query("SELECT discord_id, roblox_id, roblox_name, verification_state, avatar_url FROM users LIMIT 1")->fetchAll(PDO::FETCH_ASSOC));'));
    const dbUser = userRows[0] || {};
    check('Roblox identity is stored on the account', dbUser.roblox_id === '146941966' && dbUser.roblox_name === 'dorukbabapro2025' && dbUser.verification_state === 'verified');
    check('Discord id is stored', dbUser.discord_id === discordUser.id);
    check('Discord profile avatar is stored', String(dbUser.avatar_url).startsWith('https://cdn.discordapp.com/embed/avatars/'));

    const robloxBefore = robloxCalls;
    const proxyBeforeCache = proxyCalls;
    const allOriginsBeforeCache = allOriginsCalls;
    await request('/api-session.php');
    await request('/api-session.php');
    check('Roblox API is not called again for the same session',
        robloxCalls === robloxBefore
        && proxyCalls === proxyBeforeCache
        && allOriginsCalls === allOriginsBeforeCache,
        `direct=${robloxCalls} proxy=${proxyCalls} allorigins=${allOriginsCalls}`);
    check('guilds.join is never requested or attempted', joinCalls === 0, `joins=${joinCalls}`);
    check('token was exchanged once', tokenCalls === 1, `tokens=${tokenCalls}`);
    check(
        'token exchange sends the documented form fields and no scope',
        tokenBody.includes('grant_type=authorization_code')
            && tokenBody.includes('code=test-code')
            && tokenBody.includes('redirect_uri=')
            && !tokenBody.includes('scope=')
    );

    console.log('4. Chat');
    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IRFD', position: 'GND', queue: [], heldSince: 1 }]);
    const sessionNow = await (await request('/api-session.php')).json();
    const csrfNow = csrfOf(sessionNow);
    check('position comes from the roster', sessionNow.positions && sessionNow.positions[0] && sessionNow.positions[0].label === 'IRFD_GND');

    const noCsrf = await request('/api-chat.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin },
        body: JSON.stringify({ scope: 'global', body: 'no token' }),
    });
    check('chat POST without CSRF is 403', noCsrf.status === 403);

    const evilOrigin = await request('/api-chat.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': 'https://evil.example', 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ scope: 'global', body: 'cross origin' }),
    });
    check('chat POST from another origin is 403', evilOrigin.status === 403);

    const globalPost = await request('/api-chat.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ scope: 'global', body: 'global test message' }),
    });
    check('chat POST with a position and CSRF succeeds', globalPost.status === 200 && (await globalPost.json()).ok === true);

    const localPost = await request('/api-chat.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ scope: 'local', body: 'Rockford ground test' }),
    });
    check('local chat POST succeeds', localPost.status === 200);

    const globalFeed = await (await request('/api-chat.php?scope=global&after=0')).json();
    const localFeed = await (await request('/api-chat.php?scope=local&after=0')).json();
    check('global chat returns the message', JSON.stringify(globalFeed.messages || []).includes('global test message'));
    check('local chat returns the Rockford message', JSON.stringify(localFeed.messages || []).includes('Rockford ground test'));
    check('local group is Rockford', (localFeed.groups || []).includes('Rockford'));

    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IPPH', position: 'TWR', queue: [], heldSince: 1 }]);
    const perthPost = await request('/api-chat.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ scope: 'local', body: 'Perth tower test' }),
    });
    check('local chat POST from Perth succeeds', perthPost.status === 200);
    const perthFeed = await (await request('/api-chat.php?scope=local&after=0')).json();
    const perthText = JSON.stringify(perthFeed.messages || []);
    check('local chat shows Perth but not Rockford', perthText.includes('Perth tower test') && !perthText.includes('Rockford ground test'));

    console.log('5. Shared flight board');
    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IRFD', position: 'GND', queue: [], heldSince: 1 }]);
    const boardPost = await request('/flightboard.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({
            action: 'set', key: 'TEST123', by: 'dorukbabapro2025',
            fields: { squawk: '4271', fl: 'FL100', dep: 'IRFD', arr: 'ITKO' },
        }),
    });
    check('a controller with a seat saves squawk and FL', boardPost.status === 200, `${boardPost.status} ${await boardPost.text()}`);
    const boardGet = await (await request('/flightboard.php')).json();
    const boardRecord = (boardGet.flights || {}).TEST123 || {};
    check('the shared board stores the squawk', boardRecord.squawk === '4271', JSON.stringify(boardRecord));
    check('the shared board stores the level', boardRecord.fl === 'FL100', JSON.stringify(boardRecord));

    writeControllers([]);
    const boardBlocked = await request('/flightboard.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({
            action: 'set', key: 'TEST123', by: 'dorukbabapro2025',
            fields: { squawk: '4272' },
        }),
    });
    const boardBlockedBody = await boardBlocked.json();
    check('squawk without a position is refused by the server', boardBlocked.status === 403 && Array.isArray(boardBlockedBody.blocked) && boardBlockedBody.blocked.includes('squawk'), JSON.stringify(boardBlockedBody));
    const boardAfter = await (await request('/flightboard.php')).json();
    check('a refused squawk does not overwrite the stored one', ((boardAfter.flights || {}).TEST123 || {}).squawk === '4271');

    // The "by" body field is display data, never authority. The signed-in
    // account here is dorukbabapro2025; naming the other holder must not borrow
    // that controller's IRFD seat.
    writeControllers([{ holder: 'someoneelse', airport: 'IRFD', position: 'GND', queue: [], heldSince: 1 }]);
    const boardSpoof = await request('/flightboard.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({
            action: 'set', key: 'TEST123', by: 'someoneelse',
            fields: { squawk: '4273' },
        }),
    });
    check('a body-supplied by cannot borrow another controller seat', boardSpoof.status === 403, `${boardSpoof.status} ${await boardSpoof.text()}`);

    console.log('5. Queue');
    writeControllers([{ holder: 'someoneelse', airport: 'IRFD', position: 'GND', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const queuedState = await (await request('/api-state.php')).json();
    const queuedEvent = Array.isArray(queuedState.queue_events) ? queuedState.queue_events.find((event) => event.type === 'joined' && event.airport === 'IRFD' && event.position === 'GND') : null;
    const queuedRow = Array.isArray(queuedState.queue) ? queuedState.queue.find((row) => row.airport === 'IRFD' && row.position === 'GND') : null;
    check('joining a queue produces one notification event', Boolean(queuedEvent));
    check('queue wait is reported', Boolean(queuedRow));
    check('queue rank is exposed as a 1-based human number', queuedEvent?.rank === 1 && queuedRow?.rank === 1, JSON.stringify({ event: queuedEvent, row: queuedRow }));
    await sleep(80);
    const queueMail = latestMailContaining("Queue #1 for IRFD_GND");
    check('joining the queue sends the radar queue notification',
        Boolean(queueMail)
        && String(queueMail.subject).includes('Queue #1 for IRFD_GND')
        && String(queueMail.html).includes('IRFD_GND')
        && String(queueMail.to) === 'test@example.com',
        queueMail ? String(queueMail.subject) : 'no queue mail');

    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IRFD', position: 'GND', queue: [], heldSince: 1 }]);
    const turnState = await (await request('/api-state.php')).json();
    check('reaching the front produces a your_turn event once', Array.isArray(turnState.queue_events) && turnState.queue_events.some((event) => event.type === 'your_turn' && event.airport === 'IRFD'));
    await sleep(80);
    const atcMail = latestMailContaining("You are cleared for ATC");
    check('taking the seat sends the radar ATC notification',
        Boolean(atcMail)
        && String(atcMail.subject).includes('You are cleared for ATC')
        && String(atcMail.subject).includes('IRFD_GND')
        && String(atcMail.html).includes('IRFD_GND'),
        atcMail ? String(atcMail.subject) : 'no ATC mail');

    // A stale roster must not re-announce a queue the player already left.
    writeControllers([{ holder: 'someoneelse', airport: 'IBCC', position: 'CTR', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const staleTime = new Date(Date.now() - 120000);
    fs.utimesSync(controllersPath, staleTime, staleTime);
    const staleState = await (await request('/api-state.php')).json();
    check('a stale controller cache cannot announce a queue join', !(staleState.queue_events || []).some((event) => event.type === 'joined'), JSON.stringify(staleState.queue_events));

    // Disappearing from a fresh queue list must notify the player that they left.
    writeControllers([{ holder: 'someoneelse', airport: 'IBCC', position: 'CTR', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const leaveJoinState = await (await request('/api-state.php')).json();
    check('leave test joins the IBCC queue', (leaveJoinState.queue_events || []).some((event) => event.type === 'joined' && event.airport === 'IBCC' && event.position === 'CTR'), JSON.stringify(leaveJoinState.queue_events));
    writeControllers([{ holder: 'someoneelse', airport: 'IBCC', position: 'CTR', queue: [], heldSince: 1 }]);
    const leftState = await (await request('/api-state.php')).json();
    const leftEvent = (leftState.queue_events || []).find((event) => event.type === 'left' && event.airport === 'IBCC' && event.position === 'CTR');
    check('leaving a queue produces one left event', Boolean(leftEvent), JSON.stringify(leftState.queue_events));
    const leftAgainState = await (await request('/api-state.php')).json();
    check('the left event is not repeated', !(leftAgainState.queue_events || []).some((event) => event.type === 'left'), JSON.stringify(leftAgainState.queue_events));

    // Regression: a promotion can arrive as holder == me while the same entry
    // still lists me in queue[0] for a poll. That frame used to be dropped, so
    // the radar showed "#1 in queue" and the held seat at the same time and no
    // "your turn" card (or voice) ever came.
    writeControllers([{ holder: 'someoneelse', airport: 'IBCC', position: 'CTR', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const beforePromotion = await (await request('/api-state.php')).json();
    check('promotion test starts queued at IBCC', (beforePromotion.queue_events || []).some((event) => event.type === 'joined' && event.airport === 'IBCC' && event.position === 'CTR'), JSON.stringify(beforePromotion.queue_events));

    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IBCC', position: 'CTR', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const promoted = await (await request('/api-state.php')).json();
    const promotionEvent = (promoted.queue_events || []).find((event) => event.type === 'your_turn' && event.airport === 'IBCC' && event.position === 'CTR');
    check('a promotion still listed in the queue raises your_turn', Boolean(promotionEvent), JSON.stringify(promoted.queue_events));
    check('the promoted position is reported as held', (promoted.positions || []).some((position) => position.airport === 'IBCC' && position.position === 'CTR'), JSON.stringify(promoted.positions));
    check('the promoted seat is no longer waiting in the queue', !(promoted.queue || []).some((row) => row.airport === 'IBCC' && row.position === 'CTR'), JSON.stringify(promoted.queue));
    const promotedAgain = await (await request('/api-state.php')).json();
    check('the your_turn event is not repeated', !(promotedAgain.queue_events || []).some((event) => event.type === 'your_turn'), JSON.stringify(promotedAgain.queue_events));

    // A held seat is a fact the roster states directly, so a snapshot older than
    // the 30 s queue threshold must still resolve the waiting row instead of
    // leaving "#1 in queue" on screen forever.
    writeControllers([{ holder: 'someoneelse', airport: 'IRFD', position: 'APP', queue: ['dorukbabapro2025'], heldSince: 1 }]);
    const beforeStalePromotion = await (await request('/api-state.php')).json();
    check('stale-promotion test starts queued at IRFD APP', (beforeStalePromotion.queue_events || []).some((event) => event.type === 'joined' && event.airport === 'IRFD' && event.position === 'APP'), JSON.stringify(beforeStalePromotion.queue_events));
    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IRFD', position: 'APP', queue: [], heldSince: 1 }]);
    const stalePromotionTime = new Date(Date.now() - 90000);
    fs.utimesSync(controllersPath, stalePromotionTime, stalePromotionTime);
    const stalePromotion = await (await request('/api-state.php')).json();
    check('a held seat still raises your_turn when the roster is older than 30 s', (stalePromotion.queue_events || []).some((event) => event.type === 'your_turn' && event.airport === 'IRFD' && event.position === 'APP'), JSON.stringify(stalePromotion.queue_events));

    writeControllers([{ holder: 'dorukbabapro2025', airport: 'IRFD', position: 'GND', queue: [], heldSince: 1 }]);

    console.log('6. 7700');
    const emergency = await request('/api-emergency.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ callsign: 'TEST123', squawk: '7700', active: true }),
    });
    check('7700 is published by a controller', emergency.status === 200 && (await emergency.json()).active === true);
    const withEmergency = await (await request('/api-state.php')).json();
    check('every session sees the 7700 mark', Array.isArray(withEmergency.emergencies) && withEmergency.emergencies.some((mark) => mark.callsign === 'TEST123'));

    const cleared = await request('/api-emergency.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ callsign: 'TEST123', squawk: '7700', active: false }),
    });
    check('7700 can be cleared', cleared.status === 200 && (await cleared.json()).active === false);
    const afterClear = await (await request('/api-state.php')).json();
    check('cleared mark disappears from the state', !(afterClear.emergencies || []).some((mark) => mark.callsign === 'TEST123'));

    writeControllers([]);
    await request('/api-state.php');
    await sleep(80);
    const lostMail = capturedMails().slice().reverse().find((mail) =>
        String(mail.subject || '').includes('Position update') && String(mail.subject || '').includes('IRFD_GND'));
    check('losing the seat sends the radar "you are not ATC anymore" mail',
        Boolean(lostMail)
        && String(lostMail.subject).includes('Position update')
        && String(lostMail.subject).includes('IRFD_GND')
        && String(lostMail.html).includes('no longer ATC'),
        lostMail ? String(lostMail.subject) : 'no lost-seat mail');
    const noSeat = await request('/api-emergency.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': origin, 'X-ATASOFT-CSRF': csrfNow },
        body: JSON.stringify({ callsign: 'TEST123', squawk: '7700', active: true }),
    });
    check('7700 without a position is refused', noSeat.status === 403);

    console.log('7. Clean URLs, private paths and expiry');
    check('clean /guide works for a session', (await request('/guide')).status === 200);
    check('/about.html maps to the guarded about page', (await request('/about.html')).status === 200);
    check('private secrets path is denied', (await request('/inc/secrets/credentials.php')).status === 403);
    check('private storage path is denied', (await request('/storage/atc24radar.sqlite')).status === 403);

    const savedCookie = cookie;
    cookie = '';
    check('anonymous clean /guide stays public', (await request('/guide')).status === 200);
    check('anonymous /api/chat is 401', (await request('/api/chat')).status === 401);
    const badState = await request(`/login?code=test-code&state=${'a'.repeat(64)}`);
    check('an unknown OAuth state is rejected on the page', badState.status === 200 && (await badState.text()).includes('expired'));
    cookie = savedCookie;

    const logoutCsrf = csrfOf(await (await request('/api-session.php')).json());
    const logout = await request('/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin },
        body: `csrf=${encodeURIComponent(logoutCsrf)}`,
    });
    check('logout redirects to /login', logout.status === 302 && String(logout.headers.get('location')).startsWith('/login'));
    check('logout clears the cookie', cookie === '');
    const revoked = JSON.parse(phpDb('echo json_encode($pdo->query("SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NOT NULL")->fetch(PDO::FETCH_ASSOC));'));
    check('logout revokes the session row', Number(revoked.n) >= 1, `revoked=${revoked.n}`);
    const afterLogoutRoot = await request('/');
    const afterLogoutHtml = await afterLogoutRoot.text();
    check('after logout / returns the public front page', afterLogoutRoot.status === 200 && afterLogoutHtml.includes('name="robots" content="index, follow'));

    // A second sign-in is needed to prove expiry. The same fake account is used.
    const secondStart = await request('/auth-discord');
    const secondState = new URL(String(secondStart.headers.get('location'))).searchParams.get('state');
    const secondLogin = await request(`/login?code=test-code&state=${secondState}`);
    check('second sign-in works', secondLogin.status === 302);
    phpDb('$pdo->exec("UPDATE sessions SET expires_at = 1");');
    const expiredRoot = await request('/');
    const expiredHtml = await expiredRoot.text();
    check('an expired session falls back to the public front page', expiredRoot.status === 200 && expiredHtml.includes('<h1>Live ATC radar'));
    check('an expired session is refused by the radar API', (await request('/api/chat')).status === 401);
}

try {
    await main();
} catch (error) {
    failures.push(`uncaught: ${error && error.stack ? error.stack : error}`);
    console.error(error);
} finally {
    try { php.kill(); } catch (error) { /* already gone */ }
    try { profileFake.close(); } catch (error) { /* already closed */ }
    try { fake.close(); } catch (error) { /* already closed */ }
    await sleep(200);
}

console.log('');
console.log(`checks: ${checks}, failures: ${failures.length}`);
if (failures.length) {
    for (const failure of failures) console.log(`  - ${failure}`);
    console.log(`scratch kept for inspection: ${tmp}`);
    try {
        const log = fs.readFileSync(phpLogPath, 'utf8').split('\n').slice(-25).join('\n');
        if (log.trim()) console.log('PHP server (tail):\n' + log);
    } catch (error) { /* no log */ }
    process.exit(1);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('RESULT: PASS - signed-in layer verified; scratch directory removed');
process.exit(0);
