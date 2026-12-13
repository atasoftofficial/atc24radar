<?php
declare(strict_types=1);

/**
 * ATC24Radar Public API documentation.
 *
 * A static page: no database, no session, no upstream call. It is public on
 * purpose, so a developer can read the contract before registering.
 */

require_once dirname(__DIR__, 2) . '/inc/waf-boot.php';
require_once dirname(__DIR__, 2) . '/inc/version.php';
require_once dirname(__DIR__, 2) . '/inc/public-shell.php';
$version = function_exists('atasoft_version') ? atasoft_version() : '';
$e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#060814">
<title>ATC24 Radar API Docs | Endpoints, Auth and Rate Limits</title>
<meta name="description" content="Integrate the ATC24 Radar API: registration, domain approval, authentication, aircraft, controllers, ATIS, flight plans, health, SSE and rate limits.">
<?php atasoft_public_meta('/api/docs', 'ATC24 Radar API Docs | Endpoints, Auth and Rate Limits', 'Integrate the ATC24 Radar API: registration, domain approval, authentication, aircraft, controllers, ATIS, flight plans, health, SSE and rate limits.', 'article'); ?>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" media="print" onload="this.media='all'">
<noscript><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"></noscript>
<link rel="stylesheet" href="/api/assets/dashboard.css">
<style>
    .docs-layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 34px; max-width: 1180px; margin: 0 auto; padding: 30px 24px 70px; }
    .docs-nav { position: sticky; top: 78px; align-self: start; font-size: .85rem; }
    .docs-nav h2, .docs-nav .docs-nav-title { font-size: .7rem; letter-spacing: .12em; text-transform: uppercase; color: var(--api-dim); margin: 0 0 10px; }
    .docs-nav a { display: block; color: var(--api-dim); padding: 5px 0; }
    .docs-nav a:hover { color: var(--api-text); text-decoration: none; }
    .docs-body { min-width: 0; }
    .docs-body section { padding: 8px 0 26px; border-bottom: 1px solid var(--api-border); margin-bottom: 26px; }
    .docs-body section:last-child { border-bottom: 0; }
    .docs-body h1 { font-size: clamp(1.8rem, 3.6vw, 2.6rem); margin: 0 0 8px; letter-spacing: -.02em; }
    .docs-body h2 { font-size: 1.35rem; margin: 0 0 8px; scroll-margin-top: 84px; }
    .docs-body h3 { font-size: 1rem; margin: 22px 0 6px; }
    .docs-body p, .docs-body li { color: rgba(242,242,251,.74); }
    .docs-body ul, .docs-body ol { padding-left: 22px; }
    .docs-body li { margin: 4px 0; }
    .docs-table { width: 100%; border-collapse: collapse; font-size: .84rem; margin-top: 10px; }
    .docs-table th { text-align: left; color: var(--api-dim); font-size: .7rem; text-transform: uppercase; letter-spacing: .05em; padding: 7px 9px; border-bottom: 1px solid var(--api-border); }
    .docs-table td { padding: 8px 9px; border-bottom: 1px solid var(--api-border); vertical-align: top; }
    .docs-table code { color: var(--api-cyan); }
    .docs-param { display: inline-block; font-family: var(--api-mono); font-size: .76rem; padding: 2px 7px; border-radius: 5px; background: rgba(139,125,255,.14); color: #cfc9ff; margin-right: 6px; }
    .api-code { margin: 10px 0; }
    .docs-note { border-left: 3px solid var(--api-accent); padding: 8px 0 8px 14px; margin: 14px 0; color: var(--api-dim); font-size: .88rem; }
    @media (max-width: 900px) { .docs-layout { grid-template-columns: 1fr; } .docs-nav { position: static; border-bottom: 1px solid var(--api-border); padding-bottom: 14px; } .docs-nav a { display: inline-block; margin-right: 14px; } }
</style>
<link rel="stylesheet" href="/public/style-api.css?v=<?= rawurlencode(ATASOFT_VERSION) ?>"></head>
<body class="api-body public-body public-api">
<?php atasoft_api_header('docs'); ?>

<div class="docs-layout">
    <nav class="docs-nav" aria-label="Documentation sections">
        <p class="docs-nav-title">Guide</p>
        <a href="#overview">Overview</a>
        <a href="#access">Getting access</a>
        <a href="#temporary-access">Temporary localhost access</a>
        <a href="#auth">Authentication model</a>
        <a href="#conventions">Conventions</a>
        <a href="#acft-data">Aircraft</a>
        <a href="#controllers">Controllers</a>
        <a href="#atis">ATIS</a>
        <a href="#fpls">Flight plans</a>
        <a href="#dep-arr">Departures and arrivals</a>
        <a href="#health">Health</a>
        <a href="#sse">Live streaming (SSE)</a>
        <a href="#limits">Rate limits</a>
        <a href="#errors">Errors</a>
        <a href="#examples">Code examples</a>
        <a href="#best-practices">Best practices</a>
    </nav>

    <main class="docs-body" id="public-content">
        <section id="overview">
            <h1>ATC24Radar API</h1>
            <p>The ATC24Radar API publishes the same live data the radar shows to its controllers:
                aircraft positions, online ATC positions, published ATIS and filed flight plans. It is operated
                by ATASOFT and is available to approved websites.</p>
            <p>Browser websites are approved by domain. The ATC24 Radar for Windows desktop app uses the
                revocable 15-day session token it already holds from its sign-in instead: send it as
                <code>Authorization: Bearer &lt;token&gt;</code> or <code>X-ATASOFT-KEY: &lt;token&gt;</code>.
                It gets the same one-request-per-second-per-endpoint contract and can open one live stream.</p>
            <p>There is no separate browser API key. Access is granted per website domain after a manual review, and every request
                is attributed to that domain. Each normal endpoint is polled no more than once every second;
                applications that need continuous updates use one Server-Sent Events connection that carries
                aircraft, controllers, ATIS and flight-plan changes.</p>
            <table class="docs-table">
                <thead><tr><th>Item</th><th>Value</th></tr></thead>
                <tbody>
                    <tr><td>Base URL</td><td><code>https://atc24radar.atasoft.xyz/api</code></td></tr>
                    <tr><td>Format</td><td>JSON, UTF-8, no response caching</td></tr>
                    <tr><td>Time</td><td>Unix seconds or milliseconds exactly as the live feed provides them</td></tr>
                    <tr><td>Normal interval</td><td>1 request / 1 s per endpoint per approved website</td></tr>
                    <tr><td>Live stream</td><td><code>/api/sse/acft-data</code>, all datasets, about 1 update / s</td></tr>
                    <tr><td>Authentication</td><td>Approved domain (<code>Origin</code>/<code>Referer</code>), or the Windows app's paired session token</td></tr>
                    <tr><td>API version</td><td>v<?= $e($version) ?></td></tr>
                </tbody>
            </table>
        </section>

        <section id="access">
            <h2>Getting access</h2>
            <ol>
                <li>Sign in to ATC24Radar with Discord and complete the account verification the site requires.</li>
                <li>Open <a href="/api/register">/api/register</a> and submit the website name, the exact domain and a description of the intended use.</li>
                <li>The application is created as <strong>Pending review</strong>. A random verification token is generated for it.</li>
                <li>Publish the token at <code>https://your-domain.example/.well-known/atc24radar-verify.txt</code>.
                    The file must answer HTTP 200 over HTTPS, must not redirect, and must contain exactly the token
                    (surrounding whitespace is ignored).</li>
                <li>Open <a href="/api/my-apps">/api/my-apps</a> and press <strong>Verify domain</strong>.</li>
                <li>An ATASOFT administrator reviews the website and approves, rejects, revokes or temporarily bans it.
                    The dashboard shows the decision and, once approved, the current rate limit.</li>
            </ol>
            <h3>Application states</h3>
            <table class="docs-table">
                <thead><tr><th>State</th><th>What it means</th><th>API access</th></tr></thead>
                <tbody>
                    <tr><td><span class="api-pill api-pill-pending">Pending</span></td><td>Waiting for domain verification and/or review.</td><td>No</td></tr>
                    <tr><td><span class="api-pill api-pill-approved">Approved</span></td><td>Reviewed and allowed.</td><td>Yes</td></tr>
                    <tr><td><span class="api-pill api-pill-rejected">Rejected</span></td><td>The application was not accepted.</td><td>No</td></tr>
                    <tr><td><span class="api-pill api-pill-revoked">Revoked</span></td><td>Access was withdrawn after approval.</td><td>No</td></tr>
                    <tr><td><span class="api-pill api-pill-banned">Temporarily banned</span></td><td>Approval is intact but access is suspended until a stated time.</td><td>No</td></tr>
                </tbody>
            </table>
            <div class="docs-note">The developer dashboard is read-only for approval decisions. Only an ATASOFT
                administrator can approve, reject, revoke, ban or change a rate limit.</div>
        </section>

        <section id="temporary-access">
            <h2>Temporary localhost testing access</h2>
            <p>While building on a local machine you do not need a permanently approved domain. Sign in, open
                <a href="/api/playground">/api/playground</a> and press <strong>I'm gonna test</strong>. The
                playground asks for the public IP address of the computer running your local server.</p>
            <ol>
                <li>Submit the address the server actually observes for your request. Private, loopback, CGNAT
                    and reserved addresses are refused.</li>
                <li>When the submitted address matches the address the server observes, the grant is activated
                    immediately in the same request. A pending fallback challenge (valid for ten minutes) is only
                    kept if activation itself could not complete.</li>
                <li>Once activated, API requests from that address are accepted for exactly four hours. The
                    countdown in the playground is informative; the database timestamp is what the API enforces,
                    so closing the browser does not extend the grant.</li>
                <li>You can revoke the grant at any time in the playground.</li>
            </ol>
            <p>The active playground panel also has a <strong>Test /api/controllers</strong> button. It sends the
                request from the current browser, so the browser must use the same address family (IPv4 or IPv6)
                as the grant. Both families are accepted by the address check; use the address the playground shows.</p>
            <p>Temporary access is isolated from the permanent domain register:</p>
            <ul>
                <li>It applies to the read-only API data endpoints; it never grants admin-panel access.</li>
                <li>It never approves a domain or changes an application. Nothing is written to <code>api_apps</code>.</li>
                <li>Each endpoint has its own testing interval (default one request per second), and the global request
                    ceiling, admission queue and overload protection still apply.</li>
                <li>It is scoped to the signed-in account in the playground and cannot read another developer's
                    applications or statistics.</li>
                <li>Only a loopback <code>Origin</code>, this site's own playground origin, or no <code>Origin</code>
                    at all (for a local server) can use a temporary grant. A normal website still needs an approved domain.</li>
            </ul>
            <div class="docs-note">The server reads the client address from the connection. Forwarding headers are
                ignored unless the request comes from an explicitly trusted reverse proxy; Cloudflare is trusted on
                this deployment and an operator can change that with <code>ATASOFT_API_TRUST_CLOUDFLARE</code> or
                <code>ATASOFT_API_TRUSTED_PROXIES</code>.</div>
        </section>

        <section id="auth">
            <h2>Authentication model</h2>
            <p>Every data request must identify the approved website with an <code>Origin</code> header. A
                <code>Referer</code> header is accepted when <code>Origin</code> is absent. Requests without either
                header are refused with <code>401 UNAUTHORIZED</code>, because the API cannot attribute them to an
                approved domain.</p>
            <p>Browsers send <code>Origin</code> automatically on cross-origin requests. Server-side clients must set
                it explicitly:</p>
            <pre class="api-code">Origin: https://your-domain.example</pre>
            <h3>What this header is, and is not</h3>
            <p>Any non-browser client can send any <code>Origin</code> value. It is therefore <strong>not</strong> a
                secret and <strong>not</strong> proof of domain ownership. Ownership is established once, during
                registration, by the verification file. The header is used for attribution, per-domain rate limiting
                and correct CORS behaviour. The server enforces the domain whitelist, per-domain intervals, a global
                ceiling and resource-based admission control independently of what the header claims.</p>
            <h3>CORS</h3>
            <p>For an approved origin the API replies with <code>Access-Control-Allow-Origin</code> set to that exact
                origin and <code>Vary: Origin</code>. No credentials or cookies are used, so
                <code>Access-Control-Allow-Credentials</code> is never sent. Preflight requests
                (<code>OPTIONS</code>) are accepted for approved origins without consuming a request slot.</p>
            <p>The <code>www.</code> form of a registered domain is accepted automatically; other subdomains are not.
                Register every host that will call the API.</p>
        </section>

        <section id="conventions">
            <h2>Conventions</h2>
            <ul>
                <li>Successful responses are JSON with <code>Content-Type: application/json; charset=utf-8</code>.</li>
                <li>Errors always use the envelope described in <a href="#errors">Errors</a>.</li>
                <li>Successful responses carry a strong <code>ETag</code> and <code>Last-Modified</code>. Send the ETag back in <code>If-None-Match</code>; an unchanged snapshot answers <code>304</code> with no body. The 1 Hz poll stays the same, but a repeated poll costs almost nothing.</li>
                <li>Field names and types come from the live feed and are preserved. The API adds two fields to
                    aircraft rows (<code>flightPlan</code> and <code>trail</code>); it does not rename or reshape upstream values.</li>
                <li>A missing value is <code>null</code> or absent, never invented.</li>
            </ul>
        </section>

        <section id="acft-data">
            <h2>Aircraft</h2>
            <p><span class="docs-param">GET</span> <code>/api/acft-data</code></p>
            <p>Every aircraft currently in the live feed, as a JSON object keyed by callsign. Each row keeps the
                upstream field names and types, and adds exactly one field:</p>
            <table class="docs-table">
                <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
                <tbody>
                    <tr><td><code>playerName</code></td><td>string</td><td>Roblox username of the pilot. This is the only key used to attach a flight plan.</td></tr>
                    <tr><td><code>aircraftType</code></td><td>string</td><td>Aircraft type as filed in the radar.</td></tr>
                    <tr><td><code>heading</code></td><td>number</td><td>Heading in degrees.</td></tr>
                    <tr><td><code>altitude</code></td><td>number</td><td>Altitude in feet.</td></tr>
                    <tr><td><code>speed</code></td><td>number</td><td>Speed as published by the feed.</td></tr>
                    <tr><td><code>position</code></td><td>object</td><td><code>{"x": number, "y": number}</code> in the radar's world coordinates.</td></tr>
                    <tr><td><code>wind</code></td><td>number | object</td><td>Wind value exactly as the feed sends it.</td></tr>
                    <tr><td><code>isOnGround</code></td><td>bool</td><td>True while the aircraft is on the ground.</td></tr>
                    <tr><td><code>groundSpeed</code></td><td>number</td><td>Ground speed as published by the feed.</td></tr>
                    <tr><td><code>isEmergencyOccuring</code></td><td>bool</td><td>Emergency flag from the feed (upstream spelling).</td></tr>
                    <tr><td><code>flightPlan</code></td><td>object | null</td><td>The plan whose <code>robloxName</code> equals this row's <code>playerName</code>; <code>null</code> when none is filed.</td></tr>
                    <tr><td><code>trail</code></td><td>array</td><td>The same server-side trail points the website draws, oldest first. Empty when no trail exists yet.</td></tr>
                </tbody>
            </table>
            <pre class="api-code">{
  "Belta-3605": {
    "isEmergencyOccuring": false,
    "heading": 205,
    "playerName": "Xfriex1",
    "altitude": 5193,
    "aircraftType": "B738",
    "position": { "x": 1204, "y": -338 },
    "speed": 240,
    "wind": 0,
    "isOnGround": false,
    "groundSpeed": 238,
    "flightPlan": {
      "robloxName": "Xfriex1",
      "callsign": "BEL3605",
      "realcallsign": "belta 3605",
      "aircraft": "B738",
      "flightrules": "IFR",
      "departing": "IRFD",
      "arriving": "ITKO",
      "route": "GPS",
      "flightlevel": "350",
      "filedAt": 1795309326788
    }
  }
}</pre>
            <div class="docs-note">Matching is case-insensitive on the exact string and nothing else. No plan is ever
                attached to a different pilot, and no field is synthesised when a plan is missing. An empty live map is
                returned as <code>{}</code>, never as an empty array.</div>
        </section>

        <section id="controllers">
            <h2>Controllers</h2>
            <p><span class="docs-param">GET</span> <code>/api/controllers</code></p>
            <p>An array of online ATC positions. Fields: <code>holder</code> (username), <code>heldSince</code>
                (Unix milliseconds), <code>claimable</code> (bool), <code>airport</code> (ICAO), <code>position</code>
                (suffix such as <code>CTR</code>), and <code>queue</code> (ordered array of usernames waiting).</p>
            <pre class="api-code">[
  {
    "holder": "otwheels2323",
    "heldSince": 1795308198805,
    "claimable": false,
    "airport": "IRCC",
    "position": "CTR",
    "queue": ["InvictusVokrium", "Avgeek_1230", "poolgokid5"]
  }
]</pre>
        </section>

        <section id="atis">
            <h2>ATIS</h2>
            <p><span class="docs-param">GET</span> <code>/api/atis</code></p>
            <p>An array of published ATIS. <code>content</code> is the complete text; <code>lines</code> is the same
                text split by the feed and is preserved exactly. <code>letter</code> is the information letter and
                <code>editor</code> the username that published it.</p>
            <pre class="api-code">[
  {
    "airport": "ISAU",
    "letter": "P",
    "content": "ISAU ATIS INFO P TIME 2250Z ...",
    "lines": ["ISAU ATIS INFO P TIME 2250Z", "DEP RWY 26 ARR RWY 26"],
    "editor": "lulu_bomb"
  }
]</pre>
        </section>

        <section id="fpls">
            <h2>Flight plans</h2>
            <p><span class="docs-param">GET</span> <code>/api/fpls</code></p>
            <p>An array of every filed plan with the upstream fields unchanged: <code>robloxName</code>,
                <code>callsign</code>, <code>realcallsign</code>, <code>aircraft</code>, <code>flightrules</code>,
                <code>departing</code>, <code>arriving</code>, <code>route</code>, <code>flightlevel</code> and
                <code>filedAt</code> (Unix milliseconds).</p>
            <pre class="api-code">[
  {
    "robloxName": "TedBedBaDead520",
    "callsign": "ACA-1727",
    "realcallsign": "AirCanadian-2803",
    "aircraft": "B777",
    "flightrules": "IFR",
    "departing": "IRFD",
    "arriving": "ITKO",
    "route": "GPS",
    "flightlevel": "040",
    "filedAt": 1795309326788
  }
]</pre>
            <p>There is no identifier shared by aircraft and flight plans other than the pilot's Roblox username.
                Never match on callsign, aircraft type or route.</p>
        </section>

        <section id="dep-arr">
            <h2>Departures and arrivals</h2>
            <p><span class="docs-param">GET</span> <code>/api/dep/{ICAO}</code> and
                <span class="docs-param">GET</span> <code>/api/arr/{ICAO}</code></p>
            <p>Returns the flight-plan objects whose <code>departing</code> (or <code>arriving</code>) equals the
                requested airport, compared case-insensitively. The airport must be exactly four letters or digits;
                anything else answers <code>400 INVALID_AIRPORT</code>. An airport with no traffic returns
                <code>[]</code>.</p>
            <pre class="api-code">GET /api/dep/IRFD

[
  {
    "robloxName": "IamAlex9612",
    "callsign": "TEDEX 5027",
    "realcallsign": "tedex 5027",
    "aircraft": "ATR 72",
    "flightrules": "IFR",
    "departing": "IRFD",
    "arriving": "IPPH",
    "route": "OSHNN1 SILVA CAMEL SISTA SISTA2",
    "flightlevel": "030",
    "filedAt": 1795309435031
  }
]</pre>
        </section>

        <section id="health">
            <h2>Health</h2>
            <p><span class="docs-param">GET</span> <code>/api/health</code></p>
            <p>Operational state, suitable for a monitor. Public: it needs no Origin header and is limited to
                60 requests per minute per address. <code>upstream</code> is true only when live aircraft data is
                present and fresh; a stale or missing feed is never reported as healthy.</p>
            <table class="docs-table">
                <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
                <tbody>
                    <tr><td><code>upstream</code></td><td>bool</td><td>Aircraft feed connected and within its freshness window.</td></tr>
                    <tr><td><code>downstreamWS</code></td><td>int</td><td>Open streaming connections right now.</td></tr>
                    <tr><td><code>aircraft</code>, <code>controllers</code>, <code>atis</code>, <code>flightPlans</code></td><td>int</td><td>Rows in the current snapshot of each dataset.</td></tr>
                    <tr><td><code>state</code>, <code>status</code></td><td>string</td><td><code>online</code>, <code>degraded</code> or <code>down</code>.</td></tr>
                    <tr><td><code>database</code></td><td>bool</td><td>Application database reachable.</td></tr>
                    <tr><td><code>overload</code></td><td>object</td><td><code>{"active": bool, "incident": string|null}</code>: whether an overload incident is open, and its public reference.</td></tr>
                    <tr><td><code>queue</code></td><td>object</td><td>Active, queued and utilisation of the bounded admission queue.</td></tr>
                    <tr><td><code>cache</code></td><td>object</td><td>Age in seconds of each upstream snapshot.</td></tr>
                    <tr><td><code>performance</code></td><td>object</td><td>Sampled CPU/load, PHP memory, active HTTP and SSE workers, admission queue, APCu hit/miss counts and SQLite read/write timings. Fields are additive and may be ignored by older clients.</td></tr>
                    <tr><td><code>version</code>, <code>generated_at</code></td><td>string, int</td><td>API release and Unix seconds when the answer was built.</td></tr>
                </tbody>
            </table>
            <pre class="api-code">{
  "upstream": true,
  "downstreamWS": 11,
  "aircraft": 29,
  "controllers": 37,
  "atis": 23,
  "flightPlans": 14,
  "state": "online",
  "status": "online",
  "database": true,
  "overload": { "active": false, "incident": null },
  "queue": { "active": 1, "queued": 0, "utilization": 0 },
  "cache": { "aircraft_age": 1, "controllers_age": 3, "atis_age": 4, "fpls_age": 2 },
  "version": "<?= $e($version) ?>",
  "generated_at": 1795309500
}</pre>
            <p>During a platform overload the endpoint may answer <code>429 SERVER_OVERLOADED</code> itself. Treat that
                as degraded, not as healthy. A monitor should alert on <code>state != "online"</code> for two
                consecutive checks rather than on a single sample.</p>
        </section>

        <section id="sse">
            <h2>Live streaming (SSE)</h2>
            <p><span class="docs-param">GET</span> <code>/api/sse/acft-data</code> with <code>Accept: text/event-stream</code></p>
            <p>One persistent connection replaces polling. The server reads the shared snapshots, serialises each
                dataset once, and every connected client receives the same dataset events. Aircraft is sent about
                once per second; controllers, ATIS and flight plans are re-sent when their shared cache changes.
                Do not open a new connection per widget or per page; open one and share the data inside your application.</p>
            <h3>Polling versus streaming</h3>
            <ul>
                <li><strong>Polling</strong>: one ordinary request per second per endpoint; each endpoint has its own
                    interval. Simple, works behind any proxy, good for dashboards that refresh slowly.</li>
                <li><strong>SSE</strong>: one connection, about one aircraft update per second and controller, ATIS
                    and flight-plan updates as they change, automatic reconnect, lower request overhead. Use it for a
                    live map and its side panels.</li>
            </ul>
            <h3>Frames</h3>
            <pre class="api-code">retry: 3000

event: status
data: {"upstream":true,"code":"OK"}

event: aircraft
data: {"Belta-3605":{"heading":205,...}}

event: controllers
data: [{"callsign":"LTBA_TWR",...}]

event: atis
data: [{"airport":"LTBA",...}]

event: flightplans
data: [{"callsign":"THY1",...}]

: heartbeat 1795309501</pre>
            <ul>
                <li><code>aircraft</code>: same object as <code>GET /api/acft-data</code>, sent about every second.</li>
                <li><code>controllers</code>: same array as <code>GET /api/controllers</code>.</li>
                <li><code>atis</code>: same array as <code>GET /api/atis</code>.</li>
                <li><code>flightplans</code>: same array as <code>GET /api/fpls</code>.</li>
                <li><code>status</code>: sent when the feed state changes. <code>{"upstream":false,"code":"UPSTREAM_UNAVAILABLE","message":"..."}</code> means retry quietly; the stream stays open.</li>
                <li><code>: heartbeat</code>: an SSE comment every 10 seconds. It carries no data; ignore it.</li>
            </ul>
            <h3>Connection lifecycle</h3>
            <ul>
                <li>The server closes a stream after about 60 seconds. Reconnect; do not treat it as an error.</li>
                <li>At most 2 concurrent streams per approved website and 2 per Windows app, with 12 platform-wide. The next stream answers
                    <code>429 RATE_LIMITED</code> with <code>retry_after</code>.</li>
                <li>The stream is authorised at connect time and re-checked every 15 seconds. A revoke, ban or expired temporary grant stops the stream without waiting for a reconnect.</li>
                <li>SSE updates are not HTTP requests for rate-limiting purposes; only the connection itself is counted.</li>
            </ul>
        </section>

        <section id="limits">
            <h2>Rate limits</h2>
            <table class="docs-table">
                <thead><tr><th>Scope</th><th>Default</th><th>Response when exceeded</th></tr></thead>
                <tbody>
                    <tr><td>Normal endpoints, per endpoint per approved website</td><td>1 request / 1 s</td><td><code>429 RATE_LIMITED</code></td></tr>
                    <tr><td>Normal endpoints, all websites combined</td><td>1,200 requests / min</td><td><code>429 SERVER_OVERLOADED</code></td></tr>
                    <tr><td>Health, per address</td><td>60 requests / min</td><td><code>429 RATE_LIMITED</code></td></tr>
                    <tr><td>Streaming connections</td><td>3 / application, 40 total</td><td><code>429 RATE_LIMITED</code></td></tr>
                    <tr><td>Server under resource pressure</td><td>Bounded queue, then shed</td><td><code>429 SERVER_OVERLOADED</code></td></tr>
                </tbody>
            </table>
            <p>The interval is a true minimum between accepted requests <strong>for each endpoint</strong>, not a fixed
                window: two calls to the same endpoint at a window boundary do not both pass. A call to a different
                endpoint has its own bucket and does not consume or wait on the first endpoint's interval. An
                administrator can extend an application's interval (1 to 3600 seconds) or restore the default; the
                current value is shown on <a href="/api/my-apps">My applications</a>.</p>
            <p>Every rejection carries a <code>retry_after</code> value in the JSON body and a <code>Retry-After</code>
                header. Wait at least that long. Repeatedly retrying immediately can extend the time you are refused.
                Requests refused for rate limiting or overload are still counted, so back off rather than hammering.</p>
            <div class="docs-note">Do not try to evade limits with extra domains, rotating headers or parallel
                connections. Overload protection is based on the server's own resources and applies to every caller.</div>
        </section>

        <section id="errors">
            <h2>Errors</h2>
            <p>Every failure uses one envelope. Additional safe fields (such as <code>status</code> or
                <code>retry_after</code>) may be present; unknown fields must be ignored.</p>
            <pre class="api-code">{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Request limit exceeded. This endpoint may send one request every 1 second.",
    "retry_after": 2
  }
}</pre>
            <table class="docs-table">
                <thead><tr><th>HTTP</th><th>code</th><th>When</th></tr></thead>
                <tbody>
                    <tr><td>400</td><td><code>INVALID_REQUEST</code></td><td>The request is malformed or unsupported.</td></tr>
                    <tr><td>400</td><td><code>INVALID_AIRPORT</code></td><td>The ICAO in the path is not four letters or digits.</td></tr>
                    <tr><td>401</td><td><code>UNAUTHORIZED</code></td><td>No <code>Origin</code> and no <code>Referer</code> header.</td></tr>
                    <tr><td>401</td><td><code>DOMAIN_NOT_APPROVED</code></td><td>The domain has no application on file.</td></tr>
                    <tr><td>403</td><td><code>DOMAIN_NOT_APPROVED</code></td><td>The application is pending, rejected or not verified.</td></tr>
                    <tr><td>403</td><td><code>DOMAIN_REVOKED</code></td><td>Access was withdrawn.</td></tr>
                    <tr><td>403</td><td><code>TEMPORARILY_BANNED</code></td><td>A temporary ban is in effect; see <code>retry_after</code>.</td></tr>
                    <tr><td>404</td><td><code>NOT_FOUND</code></td><td>No endpoint matches the path.</td></tr>
                    <tr><td>405</td><td><code>INVALID_REQUEST</code></td><td>Method other than GET, HEAD or OPTIONS.</td></tr>
                    <tr><td>429</td><td><code>RATE_LIMITED</code></td><td>This endpoint's 1 second interval, the health limit or the SSE connection limit was exceeded.</td></tr>
                    <tr><td>429</td><td><code>SERVER_OVERLOADED</code></td><td>The platform is shedding load because its worker pool is under pressure.</td></tr>
                    <tr><td>429</td><td><code>RATE_LIMITED</code></td><td>The global per-minute request ceiling was reached. This is a quota, not an incident.</td></tr>
                    <tr><td>500</td><td><code>INTERNAL_ERROR</code></td><td>Unexpected server failure. No internal detail is returned.</td></tr>
                    <tr><td>503</td><td><code>UPSTREAM_UNAVAILABLE</code></td><td>The live feed cannot be read right now.</td></tr>
                </tbody>
            </table>
            <h3>Retry behaviour</h3>
            <ul>
                <li><code>429</code>: wait <code>retry_after</code> seconds, then retry once.</li>
                <li><code>429 SERVER_OVERLOADED</code>: treat as temporary; exponential backoff starting at 5 seconds.</li>
                <li><code>503</code>: back off 10 to 30 seconds. The previous snapshot may still be served for a short while.</li>
                <li><code>401</code>, <code>403</code>, <code>404</code>, <code>400</code>: retrying will not help.
                    Check the application state on <a href="/api/my-apps">My applications</a> or the path in this guide.</li>
                <li>Never retry a stream connection in a tight loop. <code>EventSource</code> already uses the server's
                    <code>retry: 3000</code> hint.</li>
            </ul>
        </section>

        <section id="examples">
            <h2>Code examples</h2>
            <h3>JavaScript: polling</h3>
<pre class="api-code">async function loadAircraft() {
  const response = await fetch('https://atc24radar.atasoft.xyz/api/acft-data', {
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 429) {
      const wait = (body.error?.retry_after ?? 5) * 1000;
      return new Promise(resolve => setTimeout(() => resolve(loadAircraft()), wait));
    }
    throw new Error(body.error?.code ?? 'HTTP ' + response.status);
  }
  return response.json();
}

// One poll per second; do not schedule a second loop.
setInterval(() => {
  loadAircraft().then(map => render(map)).catch(console.error);
}, 1000);</pre>
            <p>The browser sends <code>Origin</code> automatically. Do not set it manually; browsers forbid it.</p>

            <h3>JavaScript: live stream</h3>
<pre class="api-code">const stream = new EventSource('https://atc24radar.atasoft.xyz/api/sse/acft-data');

stream.addEventListener('aircraft', event => {
  const aircraft = JSON.parse(event.data);
  render(aircraft);
});

stream.addEventListener('status', event => {
  const status = JSON.parse(event.data);
  setFeedState(status.upstream ? 'live' : 'reconnecting');
});

stream.addEventListener('controllers', event => {
  renderControllers(JSON.parse(event.data));
});

stream.addEventListener('atis', event => {
  renderAtis(JSON.parse(event.data));
});

stream.addEventListener('flightplans', event => {
  renderFlightPlans(JSON.parse(event.data));
});

stream.onerror = () => {
  // EventSource reconnects by itself using the server's retry hint.
  setFeedState('reconnecting');
};

window.addEventListener('beforeunload', () => stream.close());</pre>

            <h3>PHP: server-side request</h3>
<pre class="api-code">&lt;?php
$origin = 'https://your-domain.example'; // the approved domain

$ch = curl_init('https://atc24radar.atasoft.xyz/api/acft-data');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER =&gt; true,
    CURLOPT_TIMEOUT        =&gt; 10,
    CURLOPT_HTTPHEADER     =&gt; [
        'Accept: application/json',
        'Origin: ' . $origin,
    ],
]);

$raw = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
curl_close($ch);

if ($status !== 200) {
    $error = json_decode((string) $raw, true)['error'] ?? [];
    error_log('ATC24Radar API: ' . ($error['code'] ?? $status));
    exit;
}

$aircraft = json_decode((string) $raw, true);
foreach ($aircraft as $callsign =&gt; $row) {
    if ($row['flightPlan'] !== null) {
        // $row['flightPlan']['departing'], ['arriving'], ...
    }
}</pre>
            <div class="docs-note">A server-side client must send <code>Origin</code> explicitly. If you cannot set
                request headers, the API cannot attribute the call and will answer <code>401</code>.</div>
        </section>

        <section id="best-practices">
            <h2>Best practices</h2>
            <ul>
                <li><strong>Respect the interval.</strong> One second is a floor, not a target. Cache the last response
                    and serve your users from it.</li>
                <li><strong>Poll or stream, not both.</strong> If you need faster-than-one-second updates, use one
                    SSE connection and stop polling the datasets it already carries.</li>
                <li><strong>One connection per application, not per visitor.</strong> Fan out the shared snapshot from
                    your own server or a single browser tab.</li>
                <li><strong>Back off on 429 and 503.</strong> Use <code>retry_after</code>, then exponential backoff with
                    jitter. Never retry in a loop.</li>
                <li><strong>Expect nulls.</strong> A pilot may not have filed a plan; <code>flightPlan</code> can be
                    <code>null</code>. Show "no flight plan" instead of inventing a route.</li>
                <li><strong>Use UTC.</strong> Times are Unix values; format them in the user's timezone only at display
                    time.</li>
                <li><strong>Keep credentials out of the browser.</strong> There is no API key to leak, but do not put
                    internal webhook URLs or admin URLs in client code.</li>
                <li><strong>Monitor before your users do.</strong> Poll <code>/api/health</code> at most once a minute and
                    alert on two consecutive non-online states.</li>
                <li><strong>Attribute the source.</strong> A visible "Data by ATC24Radar" link is appreciated and helps
                    users understand where the live data comes from.</li>
                <li><strong>Do not mirror the API.</strong> Re-publishing the complete dataset as your own API is not an
                    approved use; describe your use case in the application if you are unsure.</li>
            </ul>
            <h3>Operational references</h3>
            <ul>
                <li>Status and incidents: <a href="/status">atc24radar.atasoft.xyz/status</a></li>
                <li>Your applications, limits and usage: <a href="/api/my-apps">/api/my-apps</a></li>
                <li>Access requests: <a href="/api/register">/api/register</a></li>
            </ul>
            <p class="api-muted">ATC24Radar is a community flight simulator radar operated by ATASOFT. The data
                reflects that live simulation, not real-world aviation.</p>
        </section>
    </main>
</div>
<?php atasoft_public_footer(); ?>
</body>
</html>
