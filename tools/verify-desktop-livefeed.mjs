#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
/*
 * verify-desktop-livefeed.mjs - the 1 Hz Windows live feed contract.
 *
 * Reported fault: the Windows scope looped "Reconnecting to the live feed" and
 * "Live feed connected" because one worker fetched data.php, ATIS, controllers,
 * the board and status in sequence. A slow call froze the aircraft frame until
 * the 4 s badge called it stale.
 *
 * The fix is structural: aircraft, ATIS/controllers and the SSE stream each get
 * their own worker, the public API is read first, and the UI merges that feed on
 * top of the published snapshot. This test fails if a future edit puts any of
 * those reads back in front of the aircraft path, drops the reconnect, or stops
 * the Replay page from retrying a failed archive read.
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
const appHeader = read('desktop/src/app.h');
const common = read('desktop/src/common.cpp');
const commonHeader = read('desktop/src/common.h');
const shell = read('desktop/src/shell.cpp');
const pages = cppSource('pages');
const guard = read('api/controllers/Guard.php');
const http = read('api/config/http.php');
const bootstrap = read('api/config/bootstrap.php');
const sseServer = read('api/sse/stream.php');
const snapshot = read('api/controllers/Snapshot.php');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// 1. The desktop app reads the public API first, at 1 Hz, with the paired
//    desktop session as its secret. The old site endpoints stay as fallbacks.
ok(/httpGetAuth\(url\(L"\/api\/acft-data"\)/.test(client),
    'aircraft does not come from /api/acft-data');
ok(/httpGetAuth\(url\(L"\/api\/controllers"\)/.test(client),
    'controllers do not come from /api/controllers');
ok(/httpGetAuth\(url\(L"\/api\/atis"\)/.test(client),
    'ATIS does not come from /api/atis');
ok(/Client::fetchAircraftLive[\s\S]{0,300}?httpGetAuth\(url\(L"\/data\.php"\)/.test(client),
    'the /data.php fallback was removed');
ok(/Client::fetchAtisLive[\s\S]{0,300}?atis-list\.php\?max_age=1/.test(client),
    'the ATIS list fallback was removed');
ok(/Client::fetchControllersLive[\s\S]{0,300}?controllers\.php/.test(client),
    'the controllers fallback was removed');
ok(/Client::parseAircraft\(const J& data\)/.test(client) &&
   /Client::parseAtis\(const J& data\)/.test(client) &&
   /Client::parseControllers\(const J& data\)/.test(client),
    'the shared frame parsers are missing; SSE and polling would decode differently');
ok(/static std::vector<Aircraft> parseAircraft/.test(clientHeader),
    'parseAircraft is not shared through client.h');

// 2. The API accepts that token without weakening the domain path.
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
// The Windows app must see the same plan the website shows. The API used to
// match only exact playerName === robloxName, which dropped plans the web had.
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

// 3. Aircraft, meta and SSE each run on their own worker.
ok(/std::thread feedAircraftThread/.test(appHeader) &&
   /std::thread feedMetaThread/.test(appHeader) &&
   /std::thread feedStreamThread/.test(appHeader),
    'the three live feed workers are missing');
ok(/void App::startLiveFeed\(\)/.test(app) && /void App::stopLiveFeed\(\)/.test(app),
    'startLiveFeed/stopLiveFeed are missing');
ok(/makeClient = \[origin, token, cookieName\]/.test(app),
    'a live worker does not get its own Client with a captured token');
ok(/fetchAircraft\(\);[\s\S]{0,600}?applyLiveAircraft\(std::move\(result\.value\), true\)/.test(app),
    'the aircraft worker does not feed applyLiveAircraft');
ok(/fetchControllers\(\);[\s\S]{0,400}?applyLiveControllers/.test(app),
    'the meta worker does not refresh controllers');
ok(/fetchAtis\(\);[\s\S]{0,400}?applyLiveAtis/.test(app),
    'the meta worker does not refresh ATIS');
ok(!/if \(now >= nextData\)/.test(app),
    'the old serial aircraft poll still exists in the main worker');
ok(!/client\.fetchAtis\(\);/.test(app.split('if (client.signedIn)')[1] || ''),
    'the main worker still queues ATIS in front of chat and board');
ok(/client\.fetchControllers\(\)/.test(app) === false,
    'the main worker still queues controllers in front of chat and board');

// 4. SSE listens, reconnects, and never clears the scope on an upstream blip.
ok(/origin \+ L"\/api\/sse\/acft-data"/.test(app),
    'the app does not open /api/sse/acft-data');
// v10.0.0: the stream is owned by a shared_ptr so stopLiveFeed() can cancel()
// a blocked read; it is still read incrementally with the same parser.
ok(/auto stream = std::make_shared<SseStream>\(\);[\s\S]{0,600}?stream->open/.test(app) &&
   /stream->read\(eventName, data, error\)/.test(app),
    'the SSE stream is not read incrementally');
ok(/backoff = std::min\(8000, backoff \* 2\)/.test(app),
    'the stream has no bounded reconnect backoff');
ok(/"aircraft"/.test(app) && /"controllers"/.test(app) && /"atis"/.test(app),
    'the stream does not consume the aircraft/controllers/atis events');
ok(/upstreamOk \|\| json\.size\(\) > 0/.test(app),
    'an empty aircraft event can wipe the scope during an upstream outage');
ok(/struct SseStream/.test(commonHeader) && /int SseStream::read/.test(common),
    'the WinHTTP SSE reader is missing from common');
ok(/event: text\/event-stream|Accept: text\/event-stream/.test(common),
    'the SSE request does not ask for text/event-stream');

// 5. The UI merges the live feed after the published snapshot, so a slow
//    board/chat call cannot hold aircraft back.
ok(/std::lock_guard<std::mutex> liveLock\(liveFeed\.mutex\)/.test(shell),
    'the UI does not merge the live feed');
ok(/\*renderSnapshot = \*raw;[\s\S]{0,900}?renderSnapshot->aircraft = liveFeed\.aircraft/.test(shell),
    'the live aircraft merge is not applied to the rendered snapshot');
ok(/renderSnapshot->dataAt = liveFeed\.dataAt/.test(shell),
    'the live feed does not update dataAt');
// Turn 25: the single bar shows the stream state as the LIVE pill (web
// #atasoft-status): LIVE / STALE / CONNECTING / MAINT / OVERLOAD.
ok(/const bool live = snap->dataAt > 0 && ageSeconds\(now, snap->dataAt\) <= 15;/.test(shell) &&
    shell.includes('live ? L"LIVE"') && shell.includes('L"STALE"') && shell.includes('L"CONNECTING"'),
    'the top bar LIVE pill does not show the stream state');
ok(/(now - snap->dataAt > 8|ageSeconds\(now, snap->dataAt\) > 8)/.test(shell),
    'the bottom bar still uses the 4 s window that flickered between polls');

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
