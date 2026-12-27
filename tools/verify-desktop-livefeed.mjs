#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
/*
 * verify-desktop-livefeed.mjs - the 1 Hz Windows live feed contract.
 *
 * Reported fault: the Windows app sat on CONNECTING… / "Reconnecting to the
 * live feed" with 0 aircraft while the website was slow or down. The live host
 * strips the Authorization header before PHP, so every /api/* call answered
 * 401 while the session itself was valid. The app then polled the API at 2 Hz,
 * fell back to data.php on 401/429/5xx (a second heavy render per second), and
 * held an SSE stream that pinned one PHP-FPM worker per desktop window.
 *
 * The contract now: aircraft, ATIS/controllers and the visible trail history
 * each get their own worker; the public API is read first at 1 Hz; only a
 * missing API route (404/405) falls back to the site endpoints; the desktop
 * sends its token as Bearer and X-ATASOFT-KEY; the server passes Authorization
 * through and accepts the key; SSE is not opened by the desktop; a failure is
 * shown with its reason and backs off. This test fails if a future edit puts
 * any of that back.
 *
 *   node tools/verify-desktop-livefeed.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

const client = read('desktop/src/client.cpp');
const clientHeader = read('desktop/src/client.h');
const app = cppSource('app');
const appNet = read('desktop/src/app_net.cpp');
const appHeader = read('desktop/src/app.h');
const common = read('desktop/src/common.cpp');
const commonHeader = read('desktop/src/common.h');
const shell = read('desktop/src/shell.cpp');
const radar = read('desktop/src/radar.cpp');
const pages = cppSource('pages');
const guard = read('api/controllers/Guard.php');
const http = read('api/config/http.php');
const bootstrap = read('api/config/bootstrap.php');
const session = read('inc/auth/session.php');
const rootHtaccess = read('.htaccess');
const apiHtaccess = read('api/.htaccess');
const sseServer = read('api/sse/stream.php');
const snapshot = read('api/controllers/Snapshot.php');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// 1. The desktop app reads the public API first, at 1 Hz, with the paired
//    desktop session as its secret. A missing route (404/405) is the only
//    reason to fall back to the older site endpoints.
const fetchAircraftStart = client.indexOf('Res<std::vector<Aircraft>> Client::fetchAircraft()');
const fetchAircraftEnd = client.indexOf('Res<std::vector<Aircraft>> Client::fetchAircraftLive()');
const fetchAircraftBody = fetchAircraftStart >= 0 && fetchAircraftEnd > fetchAircraftStart
    ? client.slice(fetchAircraftStart, fetchAircraftEnd) : '';
const fetchAtisStart = client.indexOf('Res<std::vector<AtisReport>> Client::fetchAtis()');
const fetchAtisEnd = client.indexOf('Res<TrailHistory> Client::fetchTrails(');
const fetchAtisBody = fetchAtisStart >= 0 && fetchAtisEnd > fetchAtisStart
    ? client.slice(fetchAtisStart, fetchAtisEnd) : '';
const fetchControllersStart = client.indexOf('Res<std::vector<Controller>> Client::fetchControllers()');
const fetchControllersEnd = client.indexOf('Res<std::vector<Controller>> Client::fetchControllersLive()');
const fetchControllersBody = fetchControllersStart >= 0 && fetchControllersEnd > fetchControllersStart
    ? client.slice(fetchControllersStart, fetchControllersEnd) : '';

ok(/httpGetAuth\(url\(L"\/api\/acft-data"\)/.test(fetchAircraftBody),
    'aircraft does not come from /api/acft-data');
ok(/httpGetAuth\(url\(L"\/api\/controllers"\)/.test(fetchControllersBody),
    'controllers do not come from /api/controllers');
ok(/httpGetAuth\(url\(L"\/api\/atis"\)/.test(fetchAtisBody),
    'ATIS does not come from /api/atis');
ok(/Client::fetchAircraftLive[\s\S]{0,300}?httpGetAuth\(url\(L"\/data\.php"\)/.test(client),
    'the /data.php fallback was removed');
ok(/Client::fetchAtisLive[\s\S]{0,300}?atis-list\.php\?max_age=1/.test(client),
    'the ATIS list fallback was removed');
ok(/Client::fetchControllersLive[\s\S]{0,300}?controllers\.php/.test(client),
    'the controllers fallback was removed');
ok(/if \(response\.status == 404 \|\| response\.status == 405\) \{\s*return fetchAircraftLive\(\);/.test(fetchAircraftBody),
    'fetchAircraft no longer limits the data.php fallback to a missing API route');
ok((fetchAircraftBody.match(/return fetchAircraftLive\(\)/g) || []).length === 1 &&
   !/(401|403)[^)]*\)[\s\S]{0,80}?return fetchAircraftLive\(\)/.test(fetchAircraftBody),
    'fetchAircraft falls back to data.php on auth, rate-limit or server errors again');
ok(/if \(response\.status == 404 \|\| response\.status == 405\) \{\s*return fetchAtisLive\(\);/.test(fetchAtisBody) &&
   !/response\.status == (401|403|429)|\|\| response\.status >= 500/.test(fetchAtisBody),
    'fetchAtis does not limit its fallback to a missing API route');
ok(/if \(response\.status == 404 \|\| response\.status == 405\) \{\s*return fetchControllersLive\(\);/.test(fetchControllersBody) &&
   !/response\.status == (401|403|429)|\|\| response\.status >= 500/.test(fetchControllersBody),
    'fetchControllers does not limit its fallback to a missing API route');
ok(/Client::parseAircraft\(const J& data\)/.test(client) &&
   /Client::parseAtis\(const J& data\)/.test(client) &&
   /Client::parseControllers\(const J& data\)/.test(client),
    'the shared frame parsers are missing');
ok(/static std::vector<Aircraft> parseAircraft/.test(clientHeader),
    'parseAircraft is not shared through client.h');

// 2. The token reaches PHP on the live host: the server passes Authorization
//    through, the session layer accepts X-ATASOFT-KEY, and the desktop sends
//    both headers.
ok(/RewriteCond %\{HTTP:Authorization\} \./.test(rootHtaccess) &&
   /RewriteRule \.\* - \[E=HTTP_AUTHORIZATION:%\{HTTP:Authorization\}\]/.test(rootHtaccess),
    'the root .htaccess does not pass Authorization through to PHP');
ok(/RewriteCond %\{HTTP:Authorization\} \./.test(apiHtaccess) &&
   /RewriteRule \.\* - \[E=HTTP_AUTHORIZATION:%\{HTTP:Authorization\}\]/.test(apiHtaccess),
    'api/.htaccess does not pass Authorization through to PHP');
ok(rootHtaccess.includes('SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1') &&
   apiHtaccess.includes('SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1'),
    'the .htaccess files lack the SetEnvIf fallback for LiteSpeed PHP-FPM');
ok(/HTTP_X_ATASOFT_KEY/.test(session),
    'the session layer does not read X-ATASOFT-KEY');
ok(/function atasoft_auth_request_tokens/.test(session) &&
   /preg_match\('\/\^\[a-f0-9\]\{64\}\$\/i', \$desktopKey\)/.test(session),
    'atasoft_auth_request_tokens does not validate X-ATASOFT-KEY');
const sendBlock = common.slice(common.indexOf('static HttpResponse httpRequestOnce'), common.indexOf('HttpResponse httpRequest('));
ok(/Authorization: Bearer " \+ utf8ToWide\(bearer\)/.test(sendBlock) &&
   /X-ATASOFT-KEY: " \+ utf8ToWide\(bearer\)/.test(sendBlock),
    'the desktop HTTP client does not send both Bearer and X-ATASOFT-KEY');
const sseOpen = common.slice(common.indexOf('bool SseStream::open'), common.indexOf('int SseStream::read'));
ok(/Authorization: Bearer " \+ utf8ToWide\(bearer\)/.test(sseOpen) &&
   /X-ATASOFT-KEY: " \+ utf8ToWide\(bearer\)/.test(sseOpen),
    'SseStream::open does not send X-ATASOFT-KEY');

// 3. The API accepts that token without weakening the domain path.
ok(/function atasoft_api_desktop_token/.test(http),
    'the API has no desktop token reader');
ok(/HTTP_X_ATASOFT_KEY/.test(http) && /Bearer/.test(http),
    'the desktop token is not accepted as Bearer and X-ATASOFT-KEY');
ok(/atasoft_desktop_session_user\(\$desktopToken\)/.test(guard),
    'the API does not validate the desktop session');
ok(/'desktop' => true/.test(guard),
    'the authorised desktop context is not marked');
ok(/if \(!empty\(\$app\['desktop'\]\)\) \{[\s\S]{0,400}?atasoft_desktop_session_user/.test(guard),
    'the open SSE stream is not re-checked against the desktop session');
ok(/atasoft_api_desktop_token/.test(sseServer) === false,
    'the SSE worker parses the raw token again instead of using the checked context');
ok(/max_sse_per_app|perAppLimit/.test(sseServer),
    'the stream lost its per-application connection budget');
ok(/\/inc\/desktop\.php/.test(bootstrap),
    'the API bootstrap does not load the desktop session layer');
ok(/trail/.test(snapshot) && /trails\.json/.test(snapshot),
    'the API aircraft payload no longer carries the server trail store');
ok(/atasoft_fpl_match\(\(string\) \$callsign/.test(snapshot),
    'the API does not use the shared flight-plan matcher');
ok(/atasoft_api_stored_plan/.test(snapshot) && /fpl-store\.json/.test(snapshot),
    'the API has no saved-plan fallback');
ok(/fpls-client\.json/.test(snapshot),
    'the API has no browser-posted plan fallback');
ok(/atasoft_api_fpl_files/.test(snapshot),
    'the plan fallbacks are missing from the ETag file list');
ok(/stored\['filedAt'\].*>.*plan\['filedAt'\]/s.test(snapshot),
    'a newer saved plan cannot replace an older live plan');

// 4. Aircraft, meta and trail history each run on their own worker, and the
//    desktop polls only: no SSE worker, no stream, no self-restart loop.
ok(/std::thread feedAircraftThread/.test(appHeader) &&
   /std::thread feedMetaThread/.test(appHeader) &&
   /std::thread feedTrailThread/.test(appHeader),
    'the live feed workers are missing');
ok(!/feedStreamThread/.test(appHeader) && !/std::shared_ptr<SseStream> liveStream/.test(appHeader) &&
   !/liveAuthLost/.test(appHeader) && !/liveAuthLost/.test(appNet),
    'the removed SSE worker or its feed restart loop is still present');
ok(!/\/api\/sse\/acft-data/.test(appNet) && !/SseStream/.test(appNet),
    'the desktop opens the SSE stream again');
ok(/struct SseStream/.test(commonHeader) && /int SseStream::read/.test(common),
    'the WinHTTP SSE reader is missing from common');
ok(/void App::startLiveFeed\(\)/.test(app) && /void App::stopLiveFeed\(\)/.test(app),
    'startLiveFeed/stopLiveFeed are missing');
ok(/makeClient = \[origin, token, cookieName\]/.test(app),
    'a live worker does not get its own Client with a captured token');

const aircraftSection = appNet.slice(appNet.indexOf('feedAircraftThread = std::thread'), appNet.indexOf('feedTrailThread = std::thread'));
const metaSection = appNet.slice(appNet.indexOf('feedMetaThread = std::thread'), appNet.indexOf('void App::stopLiveFeed()'));
ok(/long long waitMs = 1100;/.test(aircraftSection) && /liveWaitFor\(std::chrono::milliseconds\(waitMs\)\)/.test(aircraftSection),
    'the aircraft worker does not poll just over the 1 Hz API limit');
ok(!/milliseconds\(500\)/.test(aircraftSection) && !/2 Hz/.test(appNet),
    'the 2 Hz aircraft poll is back');
ok(/fetchAircraft\(\);[\s\S]{0,700}?applyLiveAircraft\(std::move\(result\.value\), true\)/.test(aircraftSection),
    'the aircraft worker does not feed applyLiveAircraft');
ok(/liveFeed\.dataError = reason;/.test(aircraftSection) &&
   /liveFeed\.dataStatus = result\.status;/.test(aircraftSection),
    'the aircraft worker does not record the failure status and reason');
ok(/result\.retryAfter/.test(aircraftSection) && /result\.retryAfter = retry/.test(client) &&
   /num\(nested\.isObject\(\) \? nested : body, "retry_after"\)/.test(client),
    'the aircraft worker ignores the API retry_after on 429');
ok(/str\(nested, "message"\)/.test(client),
    'the nested API error message (error.message) is not used as the feed error reason');
ok(/waitMs = std::min\(15000LL, 1500LL \* \(1LL << shift\)\)/.test(aircraftSection) &&
   /waitMs = std::min\(60000LL, std::max\(2000LL, asked\)\)/.test(aircraftSection) &&
   /waitMs = 10000;/.test(aircraftSection),
    'the aircraft worker has no bounded failure backoff');
ok(!/clearSession|stopLiveFeed|liveAuthLost/.test(aircraftSection),
    'the aircraft worker signs out or restarts the feed by itself');
ok(/liveFeed\.dataError\.clear\(\);/.test(appNet) && /liveFeed\.atisError\.clear\(\);/.test(appNet) &&
   !/dataErrorAt|feedErrorAt/.test(appNet + shell + read('desktop/src/app.h')),
    'a good frame does not clear the feed error');
ok(/fetchControllers\(\);[\s\S]{0,500}?nextControllers = now \+ std::chrono::seconds\(5\)/.test(metaSection) &&
   /fetchAtis\(\);[\s\S]{0,500}?nextAtis = now \+ std::chrono::seconds\(5\)/.test(metaSection),
    'controllers/ATIS are not polled at the five second cadence');
ok(/nextControllers = now \+ std::chrono::seconds\(std::min\(40, /.test(metaSection) &&
   /nextAtis = now \+ std::chrono::seconds\(std::min\(40, /.test(metaSection),
    'controllers/ATIS have no failure backoff');
ok(/liveFeed\.atisError = /.test(metaSection),
    'an ATIS failure is not recorded for the ATIS board');
ok(/fetchControllers\(\);[\s\S]{0,450}?applyLiveControllers/.test(metaSection),
    'the meta worker does not refresh controllers');
ok(/fetchAtis\(\);[\s\S]{0,450}?applyLiveAtis/.test(metaSection),
    'the meta worker does not refresh ATIS');
ok(/const long long retryGap = std::min\(60, 15 \* \(1 << std::min\(failures, 2\)\)\);/.test(appNet),
    'the trail worker has no 15 s change gap / failure backoff');
ok(!/if \(now >= nextData\)/.test(app),
    'the old serial aircraft poll still exists in the main worker');
ok(!/client\.fetchAtis\(\);/.test(app.split('if (client.signedIn)')[1] || ''),
    'the main worker still queues ATIS in front of chat and board');
ok(/client\.fetchControllers\(\)/.test(app) === false,
    'the main worker still queues controllers in front of chat and board');
ok(/liveStopCv\.notify_all\(\);[\s\S]{0,400}?feedAircraftThread\.join\(\)/.test(appNet),
    'stopLiveFeed does not wake the workers before joining');

// 5. The UI merges the live feed after the published snapshot, shows a clear
//    error state with the reason, and does not loop on CONNECTING.
ok(/std::lock_guard<std::mutex> liveLock\(liveFeed\.mutex\)/.test(shell),
    'the UI does not merge the live feed');
ok(/\*renderSnapshot = \*raw;[\s\S]{0,900}?renderSnapshot->aircraft = liveFeed\.aircraft/.test(shell),
    'the live aircraft merge is not applied to the rendered snapshot');
ok(/renderSnapshot->dataAt = liveFeed\.dataAt/.test(shell),
    'the live feed does not update dataAt');
ok(/renderSnapshot->feedError = liveFeed\.dataError;/.test(shell) &&
   /renderSnapshot->atisError = liveFeed\.atisError;/.test(shell),
    'the live feed error fields are not merged into the rendered snapshot');
ok(/if \(liveFeed\.dataAt > 0\) \{\s*renderSnapshot->aircraft = liveFeed\.aircraft;[\s\S]{0,220}?\}\s*(?:\/\/[^\n]*\n\s*)*renderSnapshot->dataStatus = liveFeed\.dataStatus;/.test(shell),
    'a first-load feed failure drops its HTTP status, so every error is labelled Server unreachable');
ok(/const bool live = snap->dataAt > 0 && ageSeconds\(now, snap->dataAt\) <= 15;/.test(shell) &&
    shell.includes('live ? L"LIVE"') && shell.includes('L"ERROR"') && shell.includes('L"STALE"') && shell.includes('L"CONNECTING"'),
    'the top bar LIVE pill does not show the ERROR state');
ok(/status\.maintenance \? "MAINT"|maintenance \? L"MAINT"|snap->status\.maintenance \? L"MAINT"/.test(shell),
    'the top bar lost the maintenance state');
ok(/(now - snap->dataAt > 8|ageSeconds\(now, snap->dataAt\) > 8)/.test(shell),
    'the bottom bar still uses the 4 s window that flickered between polls');
ok(/feedError \? ui\.ellipsis\(liveFeedErrorLine\(\*snap\), 236\.0f, 11\.0f\)/.test(shell) &&
   /Live feed error · " \+ liveFeedErrorLabel\(snap\.dataStatus\)/.test(appNet),
    'the bottom bar does not show the feed error with its reason');
ok(/liveFeedErrorLabel/.test(radar) && /FEED ERROR · /.test(radar) && /snap->feedError/.test(radar) &&
   /ui\.ellipsis\(detail, badge\.w - 20, 9\.0f\)/.test(radar),
    'the scope badge does not show the feed error state with its reason');
ok(/Rate limited \(HTTP 429\)/.test(appNet) && /Sign-in rejected \(HTTP 401\)/.test(appNet) &&
   /Access denied \(HTTP 403\)/.test(appNet) && /Server unreachable/.test(appNet) &&
   /Server error \(HTTP /.test(appNet),
    'the feed error labels do not name the common failure reasons');
ok(/ATIS unavailable · /.test(read('desktop/src/pages_pane_board.cpp')),
    'the ATIS board still shows "No ATIS published" for a failed feed');

// 6. Replay: auto-retry, visible error, mini-map, own clock, open the web page.
ok(/replayListAt > 5000/.test(pages) && /replayListRequested = true;[\s\S]{0,120}?postCommand\("replaylist"\)/.test(pages),
    'the Replay page does not retry a failed archive read');
ok(/snap->replayError/.test(pages),
    'a replay failure is still invisible');
ok(/const auto points = replayWindow\(snap->replay, extras\.replayMinutes\);[\s\S]{0,4000}?ui\.line\(a\.first, a\.second, b\.first, b\.second/.test(pages),
    'the Replay page has no track preview');
ok(/points\.back\(\)\.ts - points\.front\(\)\.ts/.test(app),
    'replay playback still uses the fixed 120 s clock');
ok(/replayOnScope = true;/.test(app),
    'loading a replay does not show it on the scope');
ok(/replayError/.test(appHeader),
    'Snapshot has no replayError field');

// ---------------------------------------------------------------------------
const count = failures.length;
if (count) {
    console.log(`FAIL (${count})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
