<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_privacy_e(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="ATC24 Radar Privacy Policy for 2027: Discord OAuth data, Roblox links, simulator traffic and replay records, retention, CCPA/CPRA rights, GPC signals and the KVKK information notice." />
    <?php atasoft_public_meta('/privacy', 'ATC24 Radar Privacy Policy | Data, Discord, CCPA/CPRA and KVKK', 'ATC24 Radar Privacy Policy for 2027: Discord OAuth data, Roblox links, simulator traffic and replay records, retention, CCPA/CPRA rights, GPC signals and the KVKK information notice.'); ?>
    <title>ATC24 Radar Privacy Policy | Data, Discord and Retention</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.2.0.1" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-status.css?v=<?= @filemtime(__DIR__ . '/public/style-status.css') ?: time() ?>" <?= atasoft_sri('public/style-status.css') ?>>
    <link rel="stylesheet" href="public/style-legal-notice.css?v=<?= @filemtime(__DIR__ . '/public/style-legal-notice.css') ?: time() ?>" <?= atasoft_sri('public/style-legal-notice.css') ?>>
</head>

<body class="doc-body">
    <header class="doc-top">
        <a href="/" aria-label="ATC24 Radar">
            <img class="atasoft-logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
        </a>
        <nav>
            <a href="/terms">Terms</a>
            <a href="/privacy" aria-current="page">Privacy</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Privacy Policy</p>
        <h1>Privacy Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_privacy_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_privacy_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Data controller</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Service</span>
                <strong>atc24radar.atasoft.xyz</strong>
            </div>
            <div class="doc-fact">
                <span>Privacy contact</span>
                <strong><a href="<?= atasoft_privacy_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord</a></strong>
            </div>
            <div class="doc-fact">
                <span>Minimum age</span>
                <strong>13+ and Discord's minimum</strong>
            </div>
        </div>


        <aside class="doc-notice" aria-labelledby="roblox-linking-title">
            <h2 id="roblox-linking-title">Roblox is linked through Discord for now</h2>
            <p lang="tr">
                Sayın kullanıcılar, özür dileriz. Roblox OAuth yerine Roblox hesabınızı Discord üzerinden
                bağlamak zorundayız. Sunucularımız Türkiye'de ve Roblox Türkiye'de ülke genelinde erişime
                engelli; sunucularımız Discord'a erişebiliyor. Roblox engeli ülke genelinde kalktığında
                Roblox OAuth'u geri getireceğiz. Anlayışınız için teşekkür ederiz.
            </p>
            <p lang="en" class="notice-en">
                Dear users, we are sorry. We must link your Roblox account through Discord instead of Roblox
                OAuth. Our servers are in Türkiye, where Roblox is blocked nationwide; our servers can still
                reach Discord. We will restore Roblox OAuth when the nationwide block is lifted. Thank you for
                your understanding.
            </p>
            <p>
                Discord and Bloxlink process the link. The radar receives the linked Roblox username and the
                public profile fields needed to show it; it never receives a Roblox password or a Roblox OAuth
                token. When Roblox OAuth returns, this page is updated before the change is enabled.
            </p>
        </aside>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is a free, open-source community radar for a Roblox flight simulator. We collect what
                is needed to sign you in with Discord OAuth, link your Roblox account, keep you signed in, run
                chat, queues, replay and Most Tracked, and operate the public API. The radar displays simulator
                traffic and position data from the public ATC24 feed; it does not collect your device's location.
                We do not sell or share your data, we do not run advertising or analytics trackers, and we never
                receive your Discord password or keep your Discord access token. Most records disappear within
                hours or days; the exact periods are listed below. <strong>A session lasts 15 days. If you do not
                sign in again, your account and all Discord and Roblox data linked to it are erased automatically
                15 days after your last sign-in. You can erase everything immediately from the Account page.</strong>
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">No sale or sharing</span>
            <span class="doc-pill">No advertising</span>
            <span class="doc-pill">No analytics cookies</span>
            <span class="doc-pill">Discord OAuth only</span>
            <span class="doc-pill">IP stored as a keyed hash</span>
            <span class="doc-pill">No ADMT for significant decisions</span>
            <span class="doc-pill">GPC / OOPS honoured</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#who">Who we are</a></li>
                <li><a href="#collect">What we collect</a></li>
                <li><a href="#how">How we collect it</a></li>
                <li><a href="#why">Why we use it</a></li>
                <li><a href="#cookies">Cookies and browser storage</a></li>
                <li><a href="#share">Who we share it with</a></li>
                <li><a href="#transfers">International transfers</a></li>
                <li><a href="#retention">How long we keep it</a></li>
                <li><a href="#security">How we protect it</a></li>
                <li><a href="#rights">Your rights</a></li>
                <li><a href="#children">Children</a></li>
                <li><a href="#automated">Automated decisions</a></li>
                <li><a href="#api">The public API</a></li>
                <li><a href="#changes">Changes</a></li>
                <li><a href="#kvkk">Türkiye (KVKK) notice</a></li>
                <li><a href="#contact">Contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="who">1. Who we are</h2>
            <p>
                ATC24 Radar is a free, non-commercial, open-source community radar for the Roblox PTFS / ATC24
                flight simulator, published under GPL-3.0. It is operated under the name <strong>ATASOFT</strong>
                ("ATASOFT", "we", "us", "our"). ATASOFT is an independent project and is not affiliated with,
                endorsed by or connected to Roblox, PTFS, ATC24, Discord or Bloxlink. For the purposes of the
                EU/UK General Data Protection Regulation (GDPR), the California Consumer Privacy Act as amended by
                the California Privacy Rights Act (CCPA/CPRA) and, where it applies, Türkiye's Personal Data
                Protection Law No. 6698 (KVKK), ATASOFT is the controller of the processing described in this
                policy. This Privacy Policy also serves as the KVKK information notice (aydınlatma metni).
            </p>
            <p>
                This policy applies to <strong>atc24radar.atasoft.xyz</strong>, its pages and the Windows desktop
                app, including the radar, the sign-in and consent pages, the public status register, the
                documentation, and the developer API under <code>/api</code> (together, the "Service"). It does
                not apply to Discord, Bloxlink, Roblox, Cloudflare, the ATC24 live feed, AWDEV, Google Fonts,
                Wikimedia or any other third party. Those services have their own privacy policies.
            </p>
            <p>
                We are not affiliated with Roblox, PTFS, ATC24, Discord, Bloxlink, AWDEV or any airline or aviation
                authority. The fastest way to reach us is the
                <a href="<?= atasoft_privacy_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                We do not publish a postal address; if you need one for a legal or privacy notice, ask us in
                Discord and we will provide the appropriate contact or written channel.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="collect">2. What we collect</h2>
            <p>
                We collect only the data the features you use actually need. We do not collect payment details,
                passwords, your device's GPS or precise location, contacts, microphone or camera data, biometric
                data, health data or advertising identifiers. The positions, callsigns, routes and replay samples
                described below are simulator aircraft traffic from the public ATC24 feed, not your location. The
                table is a summary; the sub-sections give the detail.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Data at a glance</caption>
                    <thead>
                        <tr><th scope="col">Category</th><th scope="col">What it includes</th><th scope="col">Typical retention</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Discord account</strong></td>
                            <td>User id, username, display name, discriminator, avatar and decoration, email and email-verified flag, account creation date, last sign-in.</td>
                            <td>15 days after the last sign-in with no active session, then erased automatically; immediate deletion from <a href="/account">Account</a>.</td>
                        </tr>
                        <tr>
                            <td><strong>Roblox link</strong></td>
                            <td>Roblox id, username, display name, account creation date, banned flag, verification state and time.</td>
                            <td>Until you relink, or 15 days after the last sign-in with no active session (automatic erasure).</td>
                        </tr>
                        <tr>
                            <td><strong>Session and security</strong></td>
                            <td>Session token hash, CSRF secret, expiry and last-seen times, IP hash, user-agent hash, OAuth state hash, audit events.</td>
                            <td>15 days for sessions; 10 minutes for OAuth state; 30 days for audit rows.</td>
                        </tr>
                        <tr>
                            <td><strong>Community features</strong></td>
                            <td>Chat messages, queue observations, flight-board annotations, Most Tracked heartbeats, release-note read receipts, consent receipt.</td>
                            <td>90 seconds to 12 hours, except queues, consent and read receipts.</td>
                        </tr>
                        <tr>
                            <td><strong>Simulator traffic and replay records</strong></td>
                            <td>Simulator aircraft position, callsign, filed callsign, aircraft type, Roblox pilot name, departure and arrival, filed route and level, altitude, airspeed, groundspeed, heading, vertical speed and time. These are simulator records, not your device location.</td>
                            <td>24 hours at full resolution; samples are removed automatically after 24 hours.</td>
                        </tr>
                        <tr>
                            <td><strong>Developer API</strong></td>
                            <td>Application name, domain and purpose; domain verification token; request metadata with a hashed IP; usage counts; audit events; temporary-access IP.</td>
                            <td>7 to 90 days for logs; application until removal.</td>
                        </tr>
                        <tr>
                            <td><strong>Diagnostics</strong></td>
                            <td>Error and sign-in diagnostics, client-side failure reports, and standard access logs kept by our hosting and CDN providers.</td>
                            <td>Size-rotated (512 KB) or provider-defined.</td>
                        </tr>
                        <tr>
                            <td><strong>Browser storage</strong></td>
                            <td>Display and layer preferences, volume, dismissed panels and an optional legacy controller name, stored by your browser.</td>
                            <td>Until you clear your browser data.</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <h3>2.1 Discord account</h3>
            <p>
                Sign-in uses Discord OAuth 2.0 with the <code>identify</code>, <code>email</code> and
                <code>openid</code> scopes. Discord returns your user id, username, global display name,
                discriminator, avatar hash, optional avatar decoration, email address, email-verified flag and
                account creation date. We store those fields, plus the time you last signed in. Joining the
                ATASOFT Discord server is a manual step on the login page; the radar does not request
                <code>guilds.join</code> and never adds you to a server automatically.
            </p>
            <ul>
                <li><strong>We never receive or store your Discord password.</strong></li>
                <li><strong>We do not store your Discord access token.</strong> It is used during the callback only to read your profile, then discarded. The radar never adds you to a server.</li>
                <li>Your email is stored because Discord includes it in the profile you authorise. We do not send marketing email, sell it, or use it for advertising. It is available for account identification, security and support.</li>
                <li>Queue and ATC notification email is opt-in. It is off for new accounts and can be changed at any time on the <a href="/account">Account</a> page; verification and security messages are always sent.</li>
            </ul>

            <h3>2.2 Roblox link</h3>
            <p>
                To confirm that you are a member of the ATASOFT community and to know which Roblox controller you
                are, we ask Bloxlink for the Roblox account linked to your Discord id in the ATASOFT guild, then
                read that account's public Roblox profile. We store the Roblox id, username, display name, account
                creation date, the public banned flag, the verification state and the time of the last check.
                These requests are made server-to-server. We never receive your Roblox password, cookie or
                inventory.
            </p>

            <h3>2.3 Session and security data</h3>
            <p>
                When you sign in, the server creates a random session token and puts it in an HttpOnly cookie. The
                database stores only a SHA-256 hash of that token, together with a per-session CSRF secret, the
                creation, expiry and last-seen times, a revocation time, a hash of your IP address and a hash of
                your browser's user-agent string. Hashing the IP means we can recognise repeated requests from the
                same network for rate limiting and session binding without keeping the address itself in the radar
                database. The hash is keyed with a server-side secret (a "pepper"), so it cannot be reversed by
                guessing addresses without that secret.
            </p>
            <p>
                The OAuth flow also stores a one-time state value as a hash, with its creation and expiry times and
                an IP hash, and sets a separate short-lived state cookie. This is what prevents another site from
                starting a sign-in on your behalf. The state expires after 10 minutes.
            </p>
            <p>
                Like every web service, our servers necessarily receive the connecting IP address and standard
                request headers to deliver a page. Our hosting provider and Cloudflare keep their own access logs;
                we do not use those logs to build profiles of individual users.
            </p>

            <h3>2.4 Chat, queues and flight board</h3>
            <ul>
                <li><strong>Chat:</strong> the message body (up to 280 characters), the channel scope (global or a local airport/position group), the airport and position labels that apply, your Discord display name, your account id and the time. Chat is visible to signed-in members in the channel where you post it and is deleted after 24 hours.</li>
                <li><strong>Queues:</strong> the airport, position, field, your place ahead in the queue, join and notification times and a status. Queue observations are tied to your account and are replaced as the public roster changes. We do not store a separate "claim" on an ATC position: your held position is read from the public ATC24 controller roster by matching your linked Roblox name.</li>
                <li><strong>Flight board annotations:</strong> the cleared level, squawk, runway, SID, stand, remarks, cleared tick, departure, arrival, type and the controller name saved with a callsign. These are controller-entered ops notes, shared with signed-in members, bounded to known fields of 40 characters and pruned after 12 hours (at most 800 records).</li>
                <li><strong>Most Tracked:</strong> one row per account and callsign with the last heartbeat time. It answers "how many signed-in accounts are watching this callsign in the last 90 seconds". There is no viewing history; a closed tab stops counting, and stale rows are cleaned within an hour.</li>
                <li><strong>Consent receipt:</strong> the revision string you accepted and the time you accepted it, stored on your account so the consent gate knows not to ask again.</li>
                <li><strong>Release-note read receipts:</strong> which release notes your account has already opened, so the same update page is not shown twice. Removed when the account is deleted.</li>
            </ul>

            <h3>2.5 Replay and Most Tracked records</h3>
            <p>
                While a radar tab is open, it sends compact position samples for the aircraft on the scope: callsign,
                filed callsign, map position, altitude, airspeed, groundspeed, heading, vertical speed, aircraft type,
                the Roblox pilot name, departure and arrival airports, the filed route, rules and cruise level, a
                ground flag and a timestamp. These samples power the replay panel and the archive search. A separate
                live trail cache keeps the recent positions of aircraft currently in the feed so the scope can draw
                their tracks; it is overwritten as they move, callsigns drop out when they leave the feed, and it is
                not linked to an account.
            </p>
            <ul>
                <li><strong>Replay:</strong> the samples are visible to signed-in members, are not linked to your Discord account, and form a rolling 24-hour archive: every recorded second is kept for the last 24 hours, and samples older than 24 hours are removed automatically. A recording is not deleted when the flight ends while it is inside that window. A valid deletion request removes samples that carry your linked Roblox pilot name.</li>
                <li><strong>Most Tracked:</strong> the heartbeat table keeps one row per account and callsign for 90 seconds, then the row stops counting; stale rows are cleaned within an hour.</li>
            </ul>

            <h3>2.6 Developer API</h3>
            <p>
                The public API is granted per website domain after a manual review. It does not use API keys.
                Applications store the website name, domain, the purpose you write, a domain-verification token and
                method, the review status, an optional administrator note, counters and timestamps. Requests are
                attributed with the <code>Origin</code> (or <code>Referer</code>) header and recorded with the
                endpoint, method, response status, duration, connection kind, a hashed IP and the time. Temporary
                localhost testing access stores the public IP address you are testing from in plain text, because
                the server has to authorise that address; it is not linked to your browsing history.
            </p>

            <h3>2.7 Diagnostics and server logs</h3>
            <p>
                When an upstream feed fails or a sign-in step breaks, the server writes a diagnostic line: the
                upstream URL, HTTP status, cURL error, a short response snippet, the Cloudflare ray where present,
                and for browser-reported failures the page URL and status. The logs do not contain cookies, request
                headers, passwords or tokens. Sign-in diagnostics redact state, codes, tokens and secrets before
                writing. The radar log rotates at 512 KB; API log files are deleted after 14 days.
            </p>

            <h3>2.8 Browser storage</h3>
            <p>
                The radar saves display preferences in your browser's <code>localStorage</code>: label and fix sizes,
                trail and speed-vector settings, map layers, volume and voice alerts, which panels you closed, the
                last route preview, the intro and release-note flags, and an optional legacy controller name. These
                values stay on your device and are not sent to us as a profile. Clearing site data removes them.
                The controller name shown on the roster normally comes from your linked Roblox account, not from
                this field. The <a href="/cookie-policy">Cookie Policy</a> lists the storage categories in full.
            </p>

            <h3>2.9 What we do not collect</h3>
            <ul>
                <li>No Discord or Roblox password, token, cookie or payment card.</li>
                <li>No device GPS or precise location, contacts, address book, microphone, camera, photos or files. The radar's position data is simulated aircraft traffic, not the user's location.</li>
                <li>No biometric, health, genetic, criminal-offence or trade-union data.</li>
                <li>No advertising identifiers, cross-site tracking pixels or behavioural advertising profiles.</li>
                <li>No purchase history, because the Service is free.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="how">3. How we collect it</h2>
            <ul>
                <li><strong>Directly from you:</strong> when you sign in, accept the Terms and this policy, send a chat message, join a queue, annotate the flight board, apply for API access or contact us.</li>
                <li><strong>Automatically:</strong> session creation, CSRF checks, rate limiting, health checks, error diagnostics, replay sampling and API request accounting.</li>
                <li><strong>From third parties:</strong> Discord (OAuth profile, email, guild membership), Bloxlink (the Roblox link in the ATASOFT guild), Roblox's public profile endpoint and the published AWDEV ATIS list. We do not buy data from brokers or receive data from data brokers.</li>
                <li><strong>From public simulator data:</strong> the ATC24 live feed (24data.ptfs.app), the public controller roster and AWDEV publish callsigns, positions, routes, aircraft types, ATIS reports and controller names. We match your linked Roblox name to that roster; we do not receive private game data.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="why">4. Why we use it, and our legal bases</h2>
            <p>
                Where the GDPR or UK GDPR applies, we rely on the legal bases below. Where KVKK applies, we rely
                on the grounds in Article 5(2): performance of a contract (c), compliance with a legal obligation
                (ç) and our legitimate interests (f), and on explicit consent under Article 5(1) only where no
                other ground applies (for example optional notification emails). Under the KVKK Board's principle
                decision No. 2026/347 of 18 February 2026, this information notice is separate from any explicit
                consent: we do not ask you to consent to this notice, and where explicit consent is needed we ask
                for it separately and you can withdraw it at any time.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Purpose and legal basis</caption>
                    <thead>
                        <tr><th scope="col">Purpose</th><th scope="col">Data used</th><th scope="col">Legal basis</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td>Create and run your account, sign you in, verify your Roblox link and hold a session.</td>
                            <td>Discord profile, email, Roblox link, session and consent records.</td>
                            <td>Performance of a contract (Art. 6(1)(b) GDPR).</td>
                        </tr>
                        <tr>
                            <td>Provide chat, queues, replay, Most Tracked and the public API.</td>
                            <td>Community records, replay samples, API application and usage data.</td>
                            <td>Performance of a contract; legitimate interests in operating the community features.</td>
                        </tr>
                        <tr>
                            <td>Keep the Service secure: rate limits, CSRF and origin checks, abuse detection, audit trail, diagnostics.</td>
                            <td>IP hash, user-agent hash, session metadata, audit and diagnostic rows.</td>
                            <td>Legitimate interests (Art. 6(1)(f)): protecting the Service, its members and the operator.</td>
                        </tr>
                        <tr>
                            <td>Moderate chat and seats, handle reports and enforce the Terms.</td>
                            <td>Chat, account identifiers and queue records.</td>
                            <td>Legitimate interests; performance of a contract.</td>
                        </tr>
                        <tr>
                            <td>Send the operator's Discord channel a status notice or critical alert.</td>
                            <td>Callsign, display name, position and times.</td>
                            <td>Legitimate interests in safety and coordination; contract.</td>
                        </tr>
                        <tr>
                            <td>Meet legal obligations and respond to lawful requests.</td>
                            <td>Whatever is strictly required for the request.</td>
                            <td>Legal obligation (Art. 6(1)(c)).</td>
                        </tr>
                        <tr>
                            <td>Anything not covered above, where consent is the only available basis, such as optional queue or ATC notification email.</td>
                            <td>Only the data described at the point of consent.</td>
                            <td>Explicit consent (Art. 6(1)(a) GDPR; KVKK Art. 5(1)); asked separately and you may withdraw it at any time.</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <p>
                Our legitimate interests are running a small, free community radar; keeping it available and
                secure; preventing spam, evasion of moderation and abuse of the API; and understanding failures
                well enough to fix them. We do not use your data for advertising, profiling, automated scoring or
                decisions that produce legal or similarly significant effects. In 2027 terms, we do not sell or
                share personal information, do not process sensitive personal information, do not use automated
                decision-making technology (ADMT) for a significant decision, and do not use personal information
                to train ADMT or identification technology.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="cookies">5. Cookies and browser storage</h2>
            <p>
                We set only the cookies needed to sign you in and to protect the sign-in flow, plus Cloudflare's
                security cookies. We do not use analytics, advertising, social or cross-site tracking cookies, so
                there is no cookie-consent banner to dismiss; blocking the essential cookies will simply prevent
                sign-in. The <a href="/cookie-policy">Cookie Policy</a> explains each cookie, its duration and the
                browser-storage items. Under the GDPR/ePrivacy rules and KVKK guidance, strictly necessary cookies
                are used on the contract and legitimate-interest grounds; we do not set non-essential cookies. We
                honour an opt-out preference signal such as Global Privacy Control (GPC) as an opt-out of sale or
                sharing, and we do not sell or share personal information in any case.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Cookies set on this site</caption>
                    <thead>
                        <tr><th scope="col">Name</th><th scope="col">Purpose</th><th scope="col">Duration</th><th scope="col">Type</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><code>atasoft_session</code></td>
                            <td>Carries the random session token. HttpOnly, SameSite=Lax, Secure on HTTPS. The server stores only its hash.</td>
                            <td>15 days</td>
                            <td>Essential, first party</td>
                        </tr>
                        <tr>
                            <td><code>atasoft_oauth_state</code></td>
                            <td>Second proof that the Discord callback returned to the browser that started the flow. HttpOnly, SameSite=Lax, path <code>/login</code>.</td>
                            <td>10 minutes</td>
                            <td>Essential, first party</td>
                        </tr>
                        <tr>
                            <td><code>PHPSESSID</code></td>
                            <td>Operator-only admin panel session. Not created for ordinary radar users.</td>
                            <td>Browser session</td>
                            <td>Essential, staff only</td>
                        </tr>
                        <tr>
                            <td><code>__cf_bm</code>, <code>cf_clearance</code></td>
                            <td>Set by Cloudflare, our CDN and bot-protection provider, when its security checks require them. We do not control their values or durations.</td>
                            <td>Short-lived, per Cloudflare</td>
                            <td>Essential security, third party</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <p>
                Your browser may also store the preferences described in section 2.8. Those are not cookies, are
                not sent to us with every request, and can be removed through your browser's site-data settings.
                You can block or delete cookies in your browser at any time; doing so signs you out and clears the
                OAuth state. The <a href="/cookie-policy">Cookie Policy</a> lists every item and explains how to
                control it.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="share">6. Who we share it with</h2>
            <p>
                We do not sell your personal data and do not share it for cross-context behavioural advertising as
                those terms are defined by the CCPA/CPRA. We do not give data to data brokers, do not process
                sensitive personal information, and do not offer financial incentives for data. We share data only
                with the service providers needed to run the Service, with other members where a feature is
                inherently shared, and where the law requires it. Service providers may use the data only to
                provide their service to us and are bound by their contracts and their own legal obligations.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Service providers and recipients</caption>
                    <thead>
                        <tr><th scope="col">Provider</th><th scope="col">Purpose</th><th scope="col">Data involved</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Discord</strong></td>
                            <td>OAuth sign-in, guild membership, operator and critical webhooks.</td>
                            <td>Discord id, profile, email, guild membership check; callsign, display name and position in a status notice.</td>
                        </tr>
                        <tr>
                            <td><strong>Bloxlink</strong></td>
                            <td>Resolves the Roblox account linked to your Discord id in the ATASOFT guild.</td>
                            <td>Discord id, guild id; returns the Roblox id.</td>
                        </tr>
                        <tr>
                            <td><strong>Roblox and public profile mirrors</strong></td>
                            <td>Reads the public profile for the linked Roblox id. If the direct endpoint is unavailable, server-side requests may go through public mirrors (roproxy, ff-roproxy, rotunnel, AllOrigins).</td>
                            <td>Roblox id; returns public username, display name, creation date and banned flag. No account credentials.</td>
                        </tr>
                        <tr>
                            <td><strong>Cloudflare</strong></td>
                            <td>CDN, TLS, WAF, bot protection and request routing.</td>
                            <td>IP address, request headers, cookies and standard connection metadata, under Cloudflare's policy.</td>
                        </tr>
                        <tr>
                            <td><strong>Hosting provider</strong></td>
                            <td>Servers, storage and access logs for the site and its databases.</td>
                            <td>All data stored by the Service, plus standard server access logs.</td>
                        </tr>
                        <tr>
                            <td><strong>ATC24 live feed (ws.awdevsoftware.org)</strong></td>
                            <td>Live aircraft, controllers, ATIS and filed flight plans. The server fetches this data; some radar panels also request it directly from your browser.</td>
                            <td>Server requests carry no account data. Direct browser requests disclose your IP and the airport or dataset requested to that host.</td>
                        </tr>
                        <tr>
                            <td><strong>Google Fonts</strong></td>
                            <td>Serves the IBM Plex typefaces used by the radar pages.</td>
                            <td>Your IP address and browser user-agent reach Google when the font CSS and files load.</td>
                        </tr>
                        <tr>
                            <td><strong>Wikimedia</strong></td>
                            <td>Wikipedia summaries and aircraft photographs requested by the radar and replay panels.</td>
                            <td>Your IP address and the article title requested reach Wikimedia.</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <p>
                <strong>No sale, no sharing, no sensitive personal information:</strong> we do not sell personal
                information for money or other valuable consideration, do not share it for cross-context
                behavioural advertising, and do not collect or use sensitive personal information as defined by
                the CPRA (including precise geolocation, account log-in credentials, biometric or health data).
                We are not a data broker and the California Delete Act's Data Broker Registry / DROP mechanism
                does not apply to us. Simulator positions and traffic are public game data, not a user's precise
                location.
            </p>
            <p>
                <strong>Shared with other members:</strong> chat messages, queue positions, flight-board annotations,
                replay samples and Most Tracked counts are visible to signed-in members as part
                of those features. Your
                Discord email, session data and audit records are not shown to other members. The public status
                register describes the Service and contains no account data.
            </p>
            <p>
                <strong>Operator notices:</strong> a status incident or a critical alert is posted
                to a private operator channel in Discord with the status details and the times. Discord then stores that message under its own policy, and we
                cannot guarantee that server staff will delete it on request.
            </p>
            <p>
                <strong>Legal and safety:</strong> we may disclose data if we are legally required to, if a
                competent authority makes a lawful request, or if disclosure is necessary to protect the rights,
                safety or property of the Service, its members or the public. We will narrow the disclosure to what
                is required and, where lawful, tell the affected member.
            </p>
            <p>
                <strong>Business changes:</strong> if the project is transferred to another operator, the records
                described here may transfer with it, subject to this policy and applicable law. We do not sell data
                as a standalone asset.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="transfers">7. International transfers</h2>
            <p>
                The Service is operated from, and its database is hosted in, a location chosen by the operator.
                Some providers process data outside your country: Discord and Roblox are based in the United
                States, Cloudflare operates a global network, and Google and Wikimedia are US-based. Where data
                leaves the EEA or the UK, we rely on the transfer mechanism the provider makes available, such as
                an adequacy decision, the EU Standard Contractual Clauses or the UK Addendum, or on a lawful
                derogation for the specific request. For transfers from Türkiye under KVKK Article 9, where the
                KVKK Board has not announced an adequacy decision for the destination country, we use a safeguard
                such as the Board's standard contract (notified to the Board within five business days of
                signature), binding corporate rules or an approved undertaking. Explicit consent under Article
                9(6)(a) is used only for an occasional transfer where no other mechanism applies, after you are
                informed of the risks. You can ask us in Discord for the mechanism that applies to a particular
                provider and transfer.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="retention">8. How long we keep it</h2>
            <p>
                We keep records for the shortest period the feature needs. Where a period is enforced by an
                opportunistic clean-up (rather than a scheduled job), the row may survive a little longer than the
                active period but is never shown after it expires.
            </p>
            <p>
                <strong>Automatic account erasure after 15 days.</strong> A session lasts 15 days. If you do not
                sign in again, your account and the linked Discord profile, email, Roblox link, sessions, chat,
                queues, mail records, consent receipt, desktop pairings and API applications are deleted
                automatically once your last sign-in is more than 15 days old and no session remains active. The
                purge runs at most once an hour. You can erase the same records immediately from the
                <a href="/account">Account</a> page; erasure cannot be undone.
            </p>
            <p>
                <strong>Deletion covers data about you, from any source.</strong> Effective 1 January 2027, the
                California right to delete covers personal information we have collected from you or otherwise
                obtained about you. When we receive a verified deletion request, we delete the account-linked
                records and the records about you that we can identify, and we ask our service providers to do the
                same. Where we obtained information about you from a third party (for example the public simulator
                feed or Roblox) and cannot delete an anonymous archive entry without disproportionate effort, we
                keep only the minimum record needed to make sure that information stays deleted and is not used
                for another purpose. We do not sell or share personal information, so there are no third-party
                buyers or advertising recipients to notify. The <a href="/account">Account</a> page is our online
                deletion method; the ATASOFT Discord server is our other request channel.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Retention periods</caption>
                    <thead>
                        <tr><th scope="col">Record</th><th scope="col">Period</th><th scope="col">Notes</th></tr>
                    </thead>
                    <tbody>
                        <tr><td><strong>Session and CSRF data</strong></td><td>15 days from sign-in</td><td>Expired sessions are purged within about a day; the account is erased once the last sign-in is more than 15 days old and no session is active.</td></tr>
                        <tr><td><strong>Account and linked records</strong></td><td>15 days after the last sign-in, or immediately from the Account page</td><td>The account row and every cascading record are erased; the purge is opportunistic and runs at most once an hour.</td></tr>
                        <tr><td><strong>OAuth state</strong></td><td>10 minutes</td><td>Stale rows are purged within an hour.</td></tr>
                        <tr><td><strong>Discord profile and Roblox link</strong></td><td>Until 15 days after the last sign-in, or immediate deletion</td><td>Refreshed when you sign in or re-verify; erased automatically with the account.</td></tr>
                        <tr><td><strong>Consent receipt</strong></td><td>Until account deletion</td><td>Revision and acceptance time.</td></tr>
                        <tr><td><strong>Chat messages</strong></td><td>24 hours</td><td>Reads are filtered even before the next prune.</td></tr>
                        <tr><td><strong>Queue observations</strong></td><td>Until replaced, left, or account deletion</td><td>No standalone claim record is kept.</td></tr>
                        <tr><td><strong>Flight board annotations</strong></td><td>12 hours</td><td>Controller-entered fields and controller name; at most 800 records.</td></tr>
                        <tr><td><strong>Release-note read receipt</strong></td><td>Until account deletion</td><td>Which release your account has opened.</td></tr>
                        <tr><td><strong>Most Tracked heartbeat</strong></td><td>90 seconds</td><td>Stale rows are cleaned within an hour.</td></tr>
                        <tr><td><strong>Replay samples</strong></td><td>24 hours (full resolution)</td><td>Not linked to your Discord account; includes the Roblox pilot name. A valid deletion request removes samples that carry your linked pilot name.</td></tr>
                        <tr><td><strong>Radar audit log</strong></td><td>30 days</td><td>Sign-in, verification, consent and account events.</td></tr>
                        <tr><td><strong>Radar rate-limit counters</strong></td><td>24 hours</td><td>One row per bucket.</td></tr>
                        <tr><td><strong>API request log</strong></td><td>7 days</td><td>At most 500 rows per application.</td></tr>
                        <tr><td><strong>API per-minute usage</strong></td><td>40 days</td><td>Counts and durations, no message content.</td></tr>
                        <tr><td><strong>API audit</strong></td><td>90 days</td><td>Administrative and security events.</td></tr>
                        <tr><td><strong>Temporary API access</strong></td><td>4 hours active</td><td>Expired or revoked grants are deleted after 90 days; the public IP is stored in plain text.</td></tr>
                        <tr><td><strong>API application</strong></td><td>Until you ask us to remove it, or access is revoked</td><td>Kept as long as needed to administer access and handle abuse.</td></tr>
                        <tr><td><strong>Error and sign-in diagnostics</strong></td><td>Size-rotated at 512 KB</td><td>API log files are deleted after 14 days.</td></tr>
                        <tr><td><strong>Hosting and CDN logs</strong></td><td>Provider-defined</td><td>We do not control Cloudflare's or the host's retention.</td></tr>
                        <tr><td><strong>Status register</strong></td><td>Up to 400 days, 250 records</td><td>Public service history, no account data.</td></tr>
                        <tr><td><strong>Browser preferences</strong></td><td>Until you clear site data</td><td>Stored only in your browser.</td></tr>
                    </tbody>
                </table>
            </div>
        </section>

        <section class="doc-section">
            <h2 id="security">9. How we protect it</h2>
            <p>
                These measures are summarized here and described in more detail in the
                <a href="/security-policy">Security Policy</a>.
            </p>
            <ul>
                <li>HTTPS in production; cookies are HttpOnly, SameSite=Lax and Secure on HTTPS.</li>
                <li>Session tokens are stored only as SHA-256 hashes; CSRF tokens are compared in constant time.</li>
                <li>IP addresses used for sessions, audit and API logs are keyed hashes, not plain addresses. Temporary API testing is the one exception, explained above.</li>
                <li>State-changing requests require a same-origin check and a per-session CSRF token; the API uses method and origin checks plus domain allow-listing.</li>
                <li>Rate limits cover sign-in, chat, API requests and admin login. The limiter fails closed if its store is unavailable.</li>
                <li>Database queries are parameterised; the database, secrets and logs sit outside the public web root and are denied over HTTP.</li>
                <li>Admin access uses a separate session cookie, a strict same-site policy, login rate limiting and session-id rotation.</li>
                <li>Diagnostic logs redact tokens, codes and secrets, and carry no cookies or request headers.</li>
            </ul>
            <p>
                No service is perfectly secure. If you believe your account or the Service has been compromised,
                sign out (which revokes the session), sign in again to rotate the token, and tell us in Discord.
                If a personal-data breach occurs, we notify the KVKK Board and affected persons as soon as possible
                under KVKK Article 12(5), the competent supervisory authority within 72 hours where the GDPR
                requires it, and affected California residents where California Civil Code section 1798.82
                requires it. We also publish service incidents on the <a href="/status">status page</a>.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="rights">10. Your rights</h2>
            <p>
                Depending on where you live, you may have some or all of the rights below. We do not discriminate
                against you for exercising them. This section reflects the CCPA/CPRA as amended with effect from
                1 January 2027 and the KVKK as in force in 2027; section 15 sets out the KVKK information notice.
            </p>

            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>Rights and how to use them</caption>
                    <thead>
                        <tr><th scope="col">Right</th><th scope="col">What it means</th></tr>
                    </thead>
                    <tbody>
                        <tr><td><strong>Access</strong></td><td>Ask whether we process your data and receive a copy of the account-linked records we hold.</td></tr>
                        <tr><td><strong>Correction</strong></td><td>Ask us to correct inaccurate account data. Discord and Roblox profile fields are refreshed from those services at sign-in.</td></tr>
                        <tr><td><strong>Deletion</strong></td><td>Erase your account and linked records immediately from the Account page (type DELETE to confirm), subject to the retention and legal exceptions below. Automatic erasure does the same 15 days after your last sign-in.</td></tr>
                        <tr><td><strong>Restriction and objection</strong></td><td>Ask us to stop or limit processing based on legitimate interests, for example security logging. We may refuse where we have compelling grounds or a legal obligation.</td></tr>
                        <tr><td><strong>Portability</strong></td><td>Receive the account data you gave us in a structured, machine-readable format.</td></tr>
                        <tr><td><strong>Withdraw consent</strong></td><td>Where processing relies on consent, withdraw it at any time; earlier processing remains lawful.</td></tr>
                        <tr><td><strong>Opt out of sale or sharing</strong></td><td>We do not sell or share personal information. You can still send an opt-out request, and we honour a Global Privacy Control (GPC) or other opt-out preference signal (OOPS) as an opt-out of sale/sharing.</td></tr>
                        <tr><td><strong>Limit use of sensitive personal information</strong></td><td>We do not collect sensitive personal information. If that changes, you may limit its use as the CCPA/CPRA allows.</td></tr>
                        <tr><td><strong>Non-discrimination</strong></td><td>We do not deny the Service, change its quality or price, or retaliate because you exercise a privacy right.</td></tr>
                        <tr><td><strong>Complain</strong></td><td>Complain to your local data-protection authority. In Türkiye, that is the KVKK Authority (Kişisel Verileri Koruma Kurulu); in the EU/UK, your national regulator; in California, the California Privacy Protection Agency or the Attorney General.</td></tr>
                    </tbody>
                </table>
            </div>

            <p>
                <strong>California (CCPA/CPRA, as in force on 1 January 2027):</strong> you may know what
                categories of personal information we collect and why, request a copy, request deletion, request
                correction, opt out of sale or sharing, limit the use of sensitive personal information, and be
                free from discrimination. From 1 January 2027, the right to delete covers personal information we
                collected from you or obtained about you from another source. As an exclusively online business
                with a direct relationship with you, we provide an online deletion method on the
                <a href="/account">Account</a> page and accept requests through the ATASOFT Discord server; ask us
                there if you need our current email address for a written request.
            </p>
            <p>
                We do not sell or share personal information, do not use or disclose sensitive personal information
                for any purpose that requires a limit request, and do not offer financial incentives for personal
                information. We honour an opt-out preference signal such as Global Privacy Control (GPC) as a
                request to opt out of sale/sharing; because we do not sell or share, no opt-out is needed, and we
                will not treat you differently for sending the signal. We do not use ADMT to make a significant
                decision about you (such as a decision about financial or lending services, housing, education,
                employment or healthcare), do not build behavioural profiles, and do not use personal information
                to train ADMT or identification technology. We do not sell or share personal information or
                process sensitive personal information, so the CPPA risk-assessment triggers do not apply to our
                current processing; if we begin any triggering activity, we will complete a risk assessment before
                it starts. We do not derive revenue from selling or sharing personal information, so the CPPA
                cybersecurity-audit requirements do not apply. The browser-side opt-out signal requirement in
                AB 566 applies to browser developers, not to ATC24 Radar. We are not a data broker and do not
                participate in the Delete Act (DROP) system.
            </p>
            <p>
                We do not knowingly sell or share the personal information of consumers under 16, do not use ADMT
                or profiling for them, do not use dark patterns to obtain consent, and do not collect their precise
                geolocation. You may use an authorised agent to submit a request with written permission; we may
                ask for proof of authorisation and may ask you to verify your identity directly.
            </p>
            <p>
                <strong>Türkiye (KVKK):</strong> you may learn whether your data is processed, request information,
                learn the purpose, learn the recipients, request correction or deletion or destruction, request
                notification of those recipients, object to a result that harms you, and claim compensation for
                damage caused by unlawful processing. Section 15 gives the full information notice and the
                application process; applications are answered within 30 days under KVKK Article 13.
            </p>

            <h3 id="rights-how">How to make a request</h3>
            <p>
                Contact us in the <a href="<?= atasoft_privacy_e($invite) ?>" target="_blank" rel="noopener">ATASOFT
                Discord server</a> and include your Discord id and the request. For deletion you can also use the
                online method on the <a href="/account">Account</a> page. We may ask you to prove control of the
                account, for example by responding from the same Discord account or completing a challenge, and we
                may ask an authorised agent for written proof of authorisation. We answer CCPA/CPRA requests within
                45 days of receipt (we may extend once by another 45 days with notice), KVKK applications within 30
                days, and GDPR requests within one month (extendable by two months with notice). We will tell you
                if we need more time and why. Requests are free unless they are manifestly unfounded or repetitive.
            </p>
            <p>
                <strong>You can erase your account immediately from the <a href="/account">Account</a> page</strong>
                (type DELETE to confirm). Automatic erasure does the same thing 15 days after your last sign-in
                once the session has expired. Deletion removes the Discord profile, email, Roblox link, session,
                consent, chat, queue, presence, update receipt, desktop pairing and API application rows
                through database cascades, and removes replay samples that carry your linked Roblox pilot name.
                Some records are not linked to your account or must be kept for a limited time: audit entries are
                unlinked and their detail erased but the security event remains for up to 30 days, API audit rows
                for up to 90 days, diagnostics until they rotate, and replay samples that do not carry your pilot
                name remain part of the anonymous archive. Discord messages already posted to the operator's
                server remain under Discord's retention. We will explain what was deleted and what remains.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="children">11. Children</h2>
            <p>
                The Service is not directed at children under 13. You must meet Discord's minimum age in your
                country, which may be higher than 13, and you must use your own Discord and Roblox accounts. We do
                not knowingly collect data from a child below the applicable minimum. If we learn that an account
                belongs to a child below that age, we remove the account and its linked records. We do not sell or
                share the personal information of consumers under 16, do not use ADMT or profiling for them, and do
                not use dark patterns or precise geolocation for them. If you believe a child has signed in, tell
                us in Discord.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="automated">12. Automated decisions, profiling and tracking</h2>
            <p>
                We do not use automated decision-making technology (ADMT) to make a significant decision about
                you, do not make automated decisions that produce legal or similarly significant effects, do not
                build behavioural profiles, do not infer characteristics from systematic observation, and do not
                use your data to train ADMT or identification technology. Rate limits, spam checks and moderation
                are operational safeguards; moderation decisions are made by a person. The CPPA's ADMT
                requirements that apply from 1 January 2027 (pre-use notice, opt-out or human appeal, and access)
                are therefore not triggered by our current processing; if that changes, we will update this policy
                and provide the required notice and controls before the change. We honour an opt-out preference
                signal such as Global Privacy Control (GPC) as an opt-out of sale/sharing. We do not respond to
                browser "Do Not Track" signals separately because we do not track users across sites and do not
                sell or share personal information in the first place.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="api">13. The public API</h2>
            <p>
                The developer API returns live simulator data: aircraft positions, controllers, ATIS and filed
                flight plans. Responses can include a pilot's Roblox username, which is public in the simulator,
                but do not include Discord ids, email addresses, sessions, consent records or any other account
                data. API applications are linked to the applying Discord account, and request metadata is
                recorded as described in section 2.6. Developers who use the API are independent controllers of
                the data they receive and must comply with the law that applies to them, including the GDPR, UK
                GDPR, KVKK and the CCPA/CPRA as in force in 2027. They must give their own notices and obtain any
                consent their use requires, must not use the data to identify, track or harass a person outside
                the simulator, must not build advertising profiles or train ADMT or identification technology on
                it, and must not sell or share it unlawfully.
            </p>
            <p>
                The API documentation at <a href="/api/docs">/api/docs</a> describes the endpoints, the domain
                approval model and the rate limits.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">14. Changes to this policy</h2>
            <p>
                We may update this policy when the Service or the law changes, including for the CCPA/CPRA and KVKK
                rules in force from 1 January 2027. The revision code and effective date at the top identify the
                version you are reading. If a change is material, we publish the new revision here and the consent
                gate asks every signed-in member to accept the Terms and to acknowledge this policy again before
                the radar opens. Non-material corrections (for example spelling, broken links or formatting) may be
                made without re-consent; they take effect when posted and do not change the revision code. The
                acknowledgement stored on your account records which revision you read.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="kvkk">15. Türkiye (KVKK) information notice</h2>
            <p>
                This section is the information notice (aydınlatma metni) required by Law No. 6698 on the
                Protection of Personal Data (KVKK), as amended (including Law No. 7499). It is a notice, not a
                consent form. As required by the KVKK Board's principle decision No. 2026/347 of 18 February 2026,
                this notice and any explicit consent (açık rıza) are kept separate: we do not ask you to consent to
                this notice, and where we need explicit consent we ask for it in a separate statement.
            </p>
            <ul>
                <li><strong>Data controller:</strong> ATASOFT, operator of atc24radar.atasoft.xyz. Contact: the ATASOFT Discord server.</li>
                <li><strong>Purposes:</strong> creating and running your account, Discord OAuth sign-in, linking your Roblox account, chat, queues, flight board, replay and Most Tracked, the public API, security and abuse prevention, diagnostics, and optional notification email.</li>
                <li><strong>Recipients:</strong> Discord, Bloxlink, Roblox, Cloudflare, our hosting provider, the ATC24 live feed, AWDEV, Google Fonts, Wikimedia, and other signed-in members where a feature is shared. We do not transfer data for advertising or sell it.</li>
                <li><strong>Collection method and legal grounds:</strong> collected directly from you, automatically and from the providers above. We rely on KVKK Article 5(2)(c) (contract), (ç) (legal obligation) and (f) (legitimate interest), and on Article 5(1) explicit consent only where no other ground applies (for example optional queue or ATC notification emails).</li>
                <li><strong>Overseas transfers:</strong> under KVKK Article 9, where no adequacy decision exists we use the Board's standard contract and notify it within five business days of signature, or another Article 9 safeguard; explicit consent is used only for an occasional transfer where no other mechanism applies.</li>
                <li><strong>Retention and erasure:</strong> the periods in section 8 apply; a session lasts 15 days, and an account is erased automatically once the last sign-in is more than 15 days old and no session remains active. You can erase your account and linked records immediately from the <a href="/account">Account</a> page.</li>
                <li><strong>Your rights (KVKK Article 11):</strong> learn whether your data is processed; request information; learn the purpose and recipients; request correction; request deletion or destruction; request that recipients be notified; object to a result that harms you; claim compensation for damage; and exercise the other rights in section 10.</li>
                <li><strong>Applications (KVKK Article 13):</strong> contact us in the ATASOFT Discord server with your Discord id and request; ask there for the current written or registered-email channel for a formal application. Applications are answered free of charge within 30 days. You may complain to the KVKK Board (Kişisel Verileri Koruma Kurulu) if your application is not answered or you disagree with the result.</li>
                <li><strong>Security and breach notice:</strong> we apply the technical and organisational measures in section 9 and in the <a href="/security-policy">Security Policy</a>. If a breach occurs, we notify the KVKK Board and affected persons as soon as possible under KVKK Article 12(5).</li>
                <li><strong>VERBİS:</strong> where registration with the Data Controllers' Registry (VERBİS) is required, the operator keeps the registration current.</li>
            </ul>
            <div class="doc-callout">
                <p>
                    <strong>This notice is not a consent form.</strong> It explains how we process your data. Do
                    not sign a consent statement inside this notice; we will ask for any explicit consent
                    separately.
                </p>
            </div>
        </section>

        <section class="doc-section">
            <h2 id="contact">16. Contact and complaints</h2>
            <p>
                Privacy questions, access requests, deletion requests and complaints go to the operator in the
                <a href="<?= atasoft_privacy_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                Include your Discord id so we can find the account; do not post passwords, tokens or other people's
                private information in a public channel. If Discord is unavailable, use the contact link on the
                <a href="/status">status page</a>.
            </p>
            <p>
                If you are not satisfied with our answer, you may complain to your local supervisory authority. We
                will cooperate with a lawful investigation. This policy is provided in English; any translation is
                for convenience and the English text controls.
            </p>
            <div class="doc-callout">
                <p>
                    <strong>Not legal advice.</strong> This page describes the Service's actual data practices. It
                    is not a substitute for advice from a qualified lawyer in your jurisdiction.
                </p>
            </div>

            <p class="doc-foot">
                <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookie-policy">Cookies</a> ·
                <a href="/acceptable-use-policy">Acceptable use</a> · <a href="/intellectual-property-policy">Intellectual property</a> ·
                <a href="/security-policy">Security</a> · <a href="/refund-policy">Refunds</a> ·
                <a href="/reporting-policy">Reporting</a> · <a href="/status">Status</a> ·
                <a href="/api/docs">API documentation</a> · <a href="/login">Back to sign in</a>
            </p>
        </section>
    </main>
</body>

</html>
