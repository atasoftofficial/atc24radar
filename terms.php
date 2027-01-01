<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_terms_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Terms of Service for 2027: eligibility, acceptable use, Discord OAuth and Roblox linking, chat moderation, simulator-only limits, GPL-3.0 source, privacy, refunds and reporting." />
    <?php atasoft_public_meta('/terms', 'ATC24 Radar Terms of Service | Rules and Acceptable Use', 'ATC24 Radar Terms of Service for 2027: eligibility, acceptable use, Discord OAuth and Roblox linking, chat moderation, simulator-only limits, GPL-3.0 source, privacy, refunds and reporting.'); ?>
    <title>ATC24 Radar Terms of Service | Rules and Acceptable Use</title>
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
            <a href="/terms" aria-current="page">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Terms of Service</p>
        <h1>Terms of Service</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_terms_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_terms_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Service</span>
                <strong>atc24radar.atasoft.xyz</strong>
            </div>
            <div class="doc-fact">
                <span>Governing law</span>
                <strong>Türkiye</strong>
            </div>
            <div class="doc-fact">
                <span>Minimum age</span>
                <strong>13+ and Discord's minimum</strong>
            </div>
        </div>


        <aside class="doc-notice" aria-labelledby="roblox-linking-title">
            <h2 id="roblox-linking-title">Roblox account linking: Discord replaces Roblox OAuth for now</h2>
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
            <p class="notice-en">
                This notice is part of the Terms. It explains the current linking method, not a new obligation:
                Discord proves your identity, Bloxlink returns the linked Roblox name, and the radar never
                receives a Roblox password. The Privacy Policy describes what is stored.
            </p>
        </aside>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is a free, open-source community radar for a Roblox flight simulator. It is an
                independent GPL-3.0 project by ATASOFT and is not affiliated with Roblox, PTFS or ATC24. Fly and
                control fairly, do not abuse other people or the API, and remember that nothing
                here is real aviation. You sign in with Discord OAuth and link a Roblox account; you accept these
                Terms and acknowledge the Privacy Policy before the radar opens. The Service is provided as-is, may change or
                go offline, and is not an air traffic control system. A session lasts 15 days. If you do not sign
                in again, your account and the linked Discord/Roblox data are erased automatically, and you can
                erase everything immediately from the Account page. The full legal set is linked in the footer.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Free, non-commercial</span>
            <span class="doc-pill">Simulator only</span>
            <span class="doc-pill">Not affiliated with PTFS / ATC24</span>
            <span class="doc-pill">Source: GPL-3.0</span>
            <span class="doc-pill">No real-world aviation use</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#agreement">Agreement</a></li>
                <li><a href="#definitions">Definitions</a></li>
                <li><a href="#account">Eligibility and account</a></li>
                <li><a href="#service">The Service</a></li>
                <li><a href="#use">Acceptable use</a></li>
                <li><a href="#moderation">Chat and moderation</a></li>
                <li><a href="#positions">Positions and queues</a></li>
                <li><a href="#emergency">Replay, Most Tracked and status</a></li>
                <li><a href="#api">Developer API</a></li>
                <li><a href="#ip">Content and intellectual property</a></li>
                <li><a href="#privacy">Privacy</a></li>
                <li><a href="#third-parties">Third-party services</a></li>
                <li><a href="#availability">Availability and disclaimers</a></li>
                <li><a href="#liability">Limitation of liability</a></li>
                <li><a href="#indemnity">Indemnity</a></li>
                <li><a href="#termination">Suspension and termination</a></li>
                <li><a href="#law">Governing law and disputes</a></li>
                <li><a href="#changes">Changes</a></li>
                <li><a href="#general">General</a></li>
                <li><a href="#contact">Contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="agreement">1. Agreement and acceptance</h2>
            <p>
                These Terms of Service ("Terms") are a binding agreement between you and ATASOFT, the operator of
                ATC24 Radar ("ATASOFT", "we", "us", "our"). By signing in with Discord, ticking the acceptance
                boxes on the consent page, or otherwise using the Service, you agree to these Terms and
                acknowledge that you have read the <a href="/privacy">Privacy Policy</a>. If you do not agree, do not use the Service; sign out and
                stop using it.
            </p>
            <p>
                These Terms incorporate the other policies in the footer: the <a href="/acceptable-use-policy">Acceptable
                Use Policy</a>, <a href="/cookie-policy">Cookie Policy</a>, <a href="/intellectual-property-policy">Intellectual
                Property Policy</a>, <a href="/security-policy">Security Policy</a>, <a href="/refund-policy">Refund
                Policy</a> and <a href="/reporting-policy">Reporting Policy</a>. They describe the same Service from
                different angles; together they are the agreement between you and ATASOFT.
            </p>
            <p>
                The consent gate records the revision you accepted and when. When the Terms or the Privacy Policy
                changes materially, a new revision is published and the gate asks you to accept or acknowledge it
                before the radar opens. If you use the Service on behalf of an organisation, you confirm that you
                are authorised to accept these Terms for it.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="definitions">2. Definitions</h2>
            <ul>
                <li><strong>"Service"</strong> means ATC24 Radar at <strong>atc24radar.atasoft.xyz</strong>, including the radar, chat, queues, replay, Most Tracked, status pages, legal pages, consent gate and developer API.</li>
                <li><strong>"Account"</strong> means the record created when you sign in with Discord OAuth and link a Roblox account.</li>
                <li><strong>"Policies"</strong> means these Terms and the Privacy, Cookie, Acceptable Use, Intellectual Property, Security, Refund and Reporting policies linked in the footer.</li>
                <li><strong>"User Content"</strong> means messages, callsigns, queue observations, flight-board annotations and any other material you submit.</li>
                <li><strong>"API"</strong> means the public data API under <code>/api</code>, granted per approved website domain.</li>
                <li><strong>"Simulator"</strong> means Roblox PTFS / ATC24 and any related community server. ATASOFT does not operate, control or endorse the Simulator or its servers.</li>
                <li><strong>"ATASOFT Discord"</strong> means the Discord server linked from this site and the consent page.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="account">3. Eligibility and your account</h2>
            <ul>
                <li>You must be at least 13 years old and meet Discord's minimum age in your country, which may be higher. You must use your own Discord and Roblox accounts.</li>
                <li>You need a Discord account, membership of the ATASOFT Discord server, and a Roblox account linked through Bloxlink. The radar matches your linked Roblox name to the public ATC24 controller roster.</li>
                <li>You are responsible for activity under your Account and for keeping your Discord account secure. Do not share your session, cookie, CSRF token or account with anyone.</li>
                <li>An Account is personal. You may not sell, transfer, rent or lend it, or create accounts to evade a suspension or a moderation decision.</li>
                <li>Tell us promptly in Discord if you believe your Account is compromised. Signing out revokes the session; signing in again rotates the token.</li>
                <li><strong>Session and erasure.</strong> A session lasts 15 days. If you do not sign in again, your Account and the linked Discord profile, email, Roblox link and community records are erased automatically 15 days after your last sign-in, once no session remains active. You can erase everything immediately from the <a href="/account">Account</a> page. Erasure is permanent and cannot be undone. This is a retention rule, not a penalty or a termination.</li>
                <li>We may refuse, suspend or terminate an Account as described in section 16.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="service">4. The Service</h2>
            <p>
                ATC24 Radar is a free, non-commercial browser radar for the Simulator. It shows simulated traffic,
                lets signed-in members claim virtual controller seats through the public roster, chat, queue for
                seats, review recorded flights and use a public data API. It is
                not a real air traffic control system, not a flight-planning service, not a navigation aid and not
                a safety-critical tool. Never use it for real flights, real dispatch, real emergencies or any
                decision affecting real aircraft or people.
            </p>
            <p>
                ATC24 Radar is an independent project published under GPL-3.0. It is not affiliated with,
                endorsed by, sponsored by or officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink, AWDEV
                or any airline or aviation authority. The Simulator, its servers and its rules are controlled by
                their own operators; these Terms do not change them. The Service is free of charge. There are no
                subscriptions, purchases, paid tiers, in-app payments or donations, and we do not ask you for
                payment details. The <a href="/refund-policy">Refund Policy</a> explains what this means.
            </p>
            <p>
                We may add, change, limit or remove features at any time, including during maintenance or when an
                upstream feed changes. The status page describes incidents and maintenance; it is not a promise
                that a feature will remain available.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="use">5. Acceptable use</h2>
            <p>
                You must use the Service lawfully and respect other members. The <a href="/acceptable-use-policy">Acceptable
                Use Policy</a> sets out the full rules and examples; this section is a summary. You must not:
            </p>
            <ul>
                <li>Harass, threaten, stalk, bully, dox, impersonate or discriminate against anyone, including on the basis of race, ethnicity, religion, sex, gender identity, sexual orientation, disability or age.</li>
                <li>Post or request another person's private information, passwords, tokens, cookies, addresses, phone numbers or account details.</li>
                <li>Post sexual content involving minors, illegal content, malware, phishing links, scams or spam.</li>
                <li>Bypass or attempt to bypass sign-in, the Bloxlink check, CSRF protection, same-origin checks, rate limits, API domain approval or any other access control.</li>
                <li>Scrape, crawl, mirror, overload or automate the Service in a way that degrades it for others, or run load tests without our written permission.</li>
                <li>Probe, scan, exploit or interfere with the server, its database, other users' sessions or the hosting infrastructure.</li>
                <li>Use radar, replay or API data to follow, identify or profile a person outside the Simulator, or to combine datasets in order to re-identify someone.</li>
                <li>Use the Service for real-world aviation, dispatch, navigation, emergency response or any safety-critical purpose.</li>
                <li>Evade a suspension, ban, rate limit or moderation decision, including through another account, domain, proxy or Origin header.</li>
                <li>Infringe intellectual-property, privacy or other rights, or violate Discord's, Roblox's or any other applicable terms or law.</li>
            </ul>
            <p>
                We may investigate suspected violations and take proportionate action, including removing content,
                resetting a seat, limiting a feature, revoking API access or suspending an Account. The
                <a href="/reporting-policy">Reporting Policy</a> explains how to report abuse and how reports are handled.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="moderation">6. Chat and moderation</h2>
            <p>
                Chat is available to signed-in members and is split into a global channel and local airport or
                position groups. Messages are visible to other signed-in members in the relevant channel and are
                deleted after 24 hours. Do not treat chat as private: anyone with access can read and screenshot
                it, and the operator may review it when handling a report.
            </p>
            <p>
                The ATASOFT Discord rules apply on every community surface. We may remove a message, reset a seat, end a session or suspend an Account to protect members or the
                Service. We are not obliged to monitor every message, but we may act when a report or a signal
                reaches us. If you disagree with a moderation decision, raise it in the ATASOFT Discord; do not
                evade it with another account or a new domain. Reports should include the channel, the time (UTC)
                and, where possible, a screenshot; the <a href="/reporting-policy">Reporting Policy</a> lists what
                to include and how we handle each report type.
            </p>
            <p>
                Safety records may be kept for a limited time after a message is removed: the audit log holds
                sign-in, verification, consent and account events for up to 30 days. The
                <a href="/privacy#retention">Privacy Policy</a> lists every retention period.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="positions">7. Controller positions and queues</h2>
            <p>
                Positions, controller names and queues come from the public ATC24 roster and your linked Roblox
                account. Claiming or holding a seat on the radar gives you no authority in the Simulator, does not
                create a real-world qualification, and does not override ATC24, PTFS or the server's own rules. The
                queue display is informational; it does not guarantee a seat, a session or a flight.
            </p>
            <p>
                We may reset a seat, a queue observation or a roster mismatch to keep the display consistent with
                the live feed, including when a controller leaves, changes position or the roster is stale.
            </p>
            <p>
                The shared flight board lets a controller annotate a callsign with the cleared level, squawk,
                runway, SID, stand, remarks and a cleared tick. Those annotations and the controller name are
                visible to signed-in members, are bounded to known fields, and are pruned after 12 hours. Do not
                type personal data, passwords or anything you would not want another controller to read into a
                remarks field; it is a shared ops board, not a private note.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="emergency">8. Replay, Most Tracked and status</h2>
            <p>
                Replay, Most Tracked and the status register are simulator features with their own limits:
            </p>
            <ul>
                <li><strong>Replay</strong> records compact position samples from the live simulator feed. Samples are kept for 24 hours; every recorded second is stored, and samples older than 24 hours are removed automatically. The archive is shared with signed-in members. Use it to review simulated flights, not to follow a person, reconstruct their schedule or publish their flight history.</li>
                <li><strong>Most Tracked</strong> shows how many signed-in accounts have a callsign selected in the last 90 seconds. It is an aggregate count, not a viewer list, and no viewing history is kept.</li>
                <li><strong>The status page</strong> is a public service register. It describes maintenance, incidents and degraded periods, contains no account data, and is not a warranty of uptime or a service-level agreement.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="api">9. Developer API</h2>
            <p>
                The API is optional and granted per website domain after a manual review. It does not use API keys:
                ownership is proven once with a verification file, and requests are attributed with the
                <code>Origin</code> (or <code>Referer</code>) header. That header is not a secret and not proof of
                ownership; the server independently enforces the domain allow-list, rate limits and resource
                admission. Full integration details are at <a href="/api/docs">/api/docs</a>.
            </p>

            <h3>9.1 Your application</h3>
            <ul>
                <li>You must have a verified Account and apply with accurate website, domain and purpose details.</li>
                <li>Approval is for the registered domain and its <code>www.</code> form only. Other subdomains must be registered separately. Approval is not transferable and does not grant exclusivity.</li>
                <li>You must publish the verification token at <code>/.well-known/atc24radar-verify.txt</code> and keep it available until verification succeeds; we may ask you to restore it during an abuse review.</li>
                <li>You are responsible for activity under your approved domains, including by your users and contractors.</li>
            </ul>

            <h3>9.2 Limits and fair use</h3>
            <ul>
                <li>Default limits are one request per second per endpoint per approved domain, a global ceiling across all websites, and a limited number of streaming connections. The documentation states the current values.</li>
                <li>Wait for <code>retry_after</code> and back off on <code>429</code> and <code>503</code>; do not retry in a tight loop, rotate domains or headers, or open parallel connections to evade a limit.</li>
                <li>Use one streaming connection per application, not one per visitor, and fan out the snapshot from your own infrastructure.</li>
                <li>We may change limits, require caching, throttle, suspend or revoke access to protect the Service or other callers.</li>
            </ul>

            <h3>9.3 Permitted and prohibited uses</h3>
            <p>
                You may display the live data on the approved website, cache it briefly for resilience, and build
                tools for the Simulator community. You must not mirror or re-publish the complete dataset as your
                own API, resell or bulk-redistribute it, use it for advertising profiles, use it to identify or
                track a person outside the Simulator, combine it with other datasets to re-identify someone, or use
                it for real-world aviation or safety-critical purposes. Do not remove or falsify attribution
                notices supplied with the data.
            </p>
            <p>
                API responses can include a pilot's public Roblox username and simulator position or traffic data.
                You are an independent controller of the data you receive and must comply with the privacy law that
                applies to you, including the GDPR, UK GDPR, KVKK and the CCPA/CPRA as in force in 2027. Do not
                build profiles of pilots, do not use the data for automated decision-making or to train
                identification technology, and do not store their names longer than your stated purpose requires.
                The <a href="/acceptable-use-policy#api">Acceptable Use Policy</a> and the
                <a href="/intellectual-property-policy">Intellectual Property Policy</a> also apply to the API.
            </p>
            <p>
                The API is provided as-is. We do not guarantee uptime, completeness, accuracy or continued
                availability of an endpoint. Where practicable we announce breaking changes in the documentation
                and on the status page.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="ip">10. Content and intellectual property</h2>
            <p>
                The Service's source code is published under the GNU General Public License v3.0 in the
                <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">ATASOFT
                repository</a>. That licence covers the code, not the ATASOFT name, logo, visual design or other
                branding, which remain reserved. Live simulator data belongs to its source and is used to operate
                the community radar; third-party names, aircraft imagery and type information belong to their
                respective owners. The <a href="/intellectual-property-policy">Intellectual Property Policy</a>
                explains the GPL-3.0 terms, third-party licences and the process for copyright complaints.
            </p>
            <p>
                You keep ownership of your User Content. By posting it, you grant us a worldwide, non-exclusive,
                royalty-free licence to host, store, reproduce, display, format, moderate and delete it solely to
                operate, protect and improve the Service. The licence ends when the content is deleted or its
                retention period expires, except for copies in backups, moderation records or legal holds. You
                confirm that you have the rights needed to post your content and that it does not infringe anyone
                else's rights.
            </p>
            <p>
                If you send feedback or a suggestion, we may use it without obligation or compensation. Nothing in
                these Terms transfers ownership of your Account or your content to us.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="privacy">11. Privacy</h2>
            <p>
                The <a href="/privacy">Privacy Policy</a> explains what we collect, why, who receives it and how
                long we keep it; it is also the KVKK information notice (aydınlatma metni). The
                <a href="/cookie-policy">Cookie Policy</a> lists every cookie and browser-storage item, and the
                <a href="/security-policy">Security Policy</a> describes our safeguards. These policies are
                incorporated into these Terms. By accepting these Terms you acknowledge the Privacy Policy at the
                same revision. If the documents appear to conflict about data processing, the Privacy Policy
                controls. We do not sell or share personal information for cross-context behavioural advertising,
                and California residents have the CCPA/CPRA rights described in the Privacy Policy.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="third-parties">12. Third-party services</h2>
            <p>
                The Service depends on Discord (OAuth sign-in and community), Bloxlink (Roblox link), Roblox
                (public profile and the Simulator), Cloudflare (CDN and security), the ATC24 live feed
                (24data.ptfs.app), AWDEV (published ATIS list), Google Fonts (typefaces) and Wikimedia (aircraft
                photographs and summaries). Those services have their own terms and privacy policies. We do not
                control them and are not responsible for their content, availability, retention or acts. A link to
                another site does not mean we endorse it. PTFS and ATC24 are not partners or sponsors of this
                project. If a provider changes its API or blocks our requests, part of the Service may stop working.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="availability">13. Availability and disclaimers</h2>
            <p>
                The Service is provided <strong>"as is"</strong> and <strong>"as available"</strong>. To the
                maximum extent permitted by law, we make no warranty, express or implied, including warranties of
                merchantability, fitness for a particular purpose, non-infringement, accuracy, quiet enjoyment or
                uninterrupted availability. We do not guarantee that the Service will be online, timely, secure,
                error-free, complete, or that any displayed aircraft, level, route, ATIS, queue or controller
                position is accurate or current.
            </p>
            <ul>
                <li>The Service is a simulator aid. It is not for real aviation, navigation, dispatch or emergency response.</li>
                <li>Upstream feeds can be delayed, stale, empty or wrong; the radar may show cached or partial data.</li>
                <li>A seat, queue place, replay recording or API response is not guaranteed.</li>
                <li>We may suspend the Service for maintenance, security, legal or operational reasons.</li>
                <li>We are not liable for a simulator account, a flight, a virtual position or a community decision.</li>
            </ul>
            <p>
                Some jurisdictions do not allow the exclusion of certain warranties, so parts of this section may
                not apply to you. Nothing in these Terms limits a right you have under mandatory consumer law.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="liability">14. Limitation of liability</h2>
            <p>
                To the maximum extent permitted by law, ATASOFT and the people who run, contribute to or host the
                Service are not liable for any indirect, incidental, special, consequential, exemplary or punitive
                damages, or for loss of profits, revenue, data, goodwill, use, a virtual seat, a flight or a
                simulator account, however caused and regardless of whether we were warned of the possibility.
            </p>
            <p>
                Our total aggregate liability for all claims arising from or relating to the Service in any
                twelve-month period is limited to the greater of (a) the amount you paid us for the Service in the
                twelve months before the claim, which is zero because the Service is free, or (b) one hundred US
                dollars (USD 100). This cap is part of the basis of the bargain and applies even if a limited
                remedy fails of its essential purpose.
            </p>
            <p>
                Nothing in these Terms excludes or limits liability for fraud, wilful misconduct, death or personal
                injury caused by negligence, or any other liability that cannot be excluded or limited by law.
                Nothing affects mandatory rights you have as a consumer in your country of residence.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="indemnity">15. Indemnity</h2>
            <p>
                To the extent permitted by law, you agree to defend, indemnify and hold harmless ATASOFT and the
                people who operate, contribute to or host the Service from claims, damages, losses, liabilities,
                costs and reasonable legal fees arising from: your User Content; your use of the Service or the
                API; your breach of these Terms; your violation of law or another person's rights; or a domain,
                application or integration you control. We will tell you about a covered claim, may participate in
                the defence, and expect you to cooperate. We may choose our own counsel. This section does not
                apply to the extent the claim is caused by our own unlawful conduct.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="termination">16. Suspension and termination</h2>
            <p>
                You may stop using the Service at any time and sign out. You can delete your Account and linked data
               immediately from the <a href="/account">Account</a> page; if you do not sign in again, it is erased
               automatically 15 days after your last sign-in, once no session remains active, as described in the Privacy Policy. We may suspend, restrict or terminate your access, a seat, a
                feature or an API application if you breach these Terms, if your use creates a security, legal or
                operational risk, if we are required to by law, or if the Service is discontinued. Where
                practicable, we will explain the reason and give you a chance to respond in Discord, except where
                doing so would create a risk or defeat a legal requirement.
            </p>
            <p>
                On termination, your right to use the Service ends, sessions are revoked and API access stops. You
                may ask for a moderation review in the ATASOFT Discord; the <a href="/reporting-policy">Reporting
                Policy</a> explains the process. Sections that by their nature should survive (intellectual
                property, disclaimers, limitation of liability, indemnity, governing law and general provisions)
                survive termination. Records are kept and deleted as described in the Privacy Policy.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="law">17. Governing law and disputes</h2>
            <p>
                These Terms are governed by the laws of the <strong>Republic of Türkiye</strong>, without regard to
                conflict-of-law rules. Before starting a formal dispute, contact us in the ATASOFT Discord and give
                us 30 days to try to resolve it informally; most issues can be fixed there.
            </p>
            <p>
                Subject to mandatory consumer protections, the courts of Istanbul have jurisdiction over disputes
                arising from these Terms or the Service. If you are a consumer resident in the EU, the UK or
                another country whose law gives you the right to sue in your local courts, nothing in this section
                removes that right. If you are a consumer in Türkiye, you may also use the consumer arbitration
                committees and consumer courts available under Turkish law. If you are a California resident,
                nothing in these Terms limits your CCPA/CPRA rights or your right to contact a data protection
                authority; the Privacy Policy explains how to use them.
            </p>
            <p>
                The Service is operated from Türkiye and is offered in English. We do not target any particular
                country, and we do not represent that the Service or its content is appropriate or available
                everywhere.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">18. Changes to these Terms</h2>
            <p>
                We may update these Terms and the other policies when the Service, the law or our practices
                change, including for the CCPA/CPRA and KVKK rules in force from 1 January 2027. The revision code
                and effective date at the top identify the current version. If a change is material, we publish
                the new revision and the consent gate asks every signed-in member to accept the Terms and to
                acknowledge the Privacy Policy again before the radar opens. We may make non-material corrections
                (for example spelling, broken links or formatting) without re-consent; they take effect when posted
                and do not change the revision code. Continued use after acceptance means you accept the new
                version; if you do not, stop using the Service.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="general">19. General</h2>
            <ul>
                <li><strong>Entire agreement:</strong> these Terms and the Privacy Policy are the entire agreement between you and us about the Service and replace earlier statements.</li>
                <li><strong>Severability:</strong> if a provision is invalid or unenforceable, it is limited or removed to the minimum extent necessary and the rest remains in force.</li>
                <li><strong>No waiver:</strong> failing to enforce a provision is not a waiver of it or of any later breach.</li>
                <li><strong>Assignment:</strong> you may not assign these Terms without our consent. We may transfer them with the project, subject to the Privacy Policy.</li>
                <li><strong>Force majeure:</strong> we are not liable for delay or failure caused by events beyond our reasonable control, including upstream outages, hosting or CDN failures, network attacks, strikes, natural events or legal orders.</li>
                <li><strong>Notices:</strong> we give notices on this page, in the ATASOFT Discord or on the status page. You give notices through the ATASOFT Discord.</li>
                <li><strong>Independent parties:</strong> these Terms do not create a partnership, agency, employment or joint venture with ATASOFT, Roblox, PTFS, ATC24, Discord or any other provider.</li>
                <li><strong>Order of precedence:</strong> if a subject-specific policy and these Terms conflict, that policy controls for that subject; the Privacy Policy controls for data processing.</li>
                <li><strong>Headings and language:</strong> headings are for convenience. The English text controls; any translation is for convenience.</li>
                <li><strong>Electronic acceptance:</strong> the consent receipt and audit record are evidence of your acceptance.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="contact">20. Contact</h2>
            <p>
                Questions about these Terms, moderation, API access or the Service go to the operator in the
                <a href="<?= atasoft_terms_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                Do not post passwords, tokens or another person's private information in a public channel. For
                abuse or moderation reports, follow the <a href="/reporting-policy">Reporting Policy</a>. For
                copyright or trademark notices, follow the <a href="/intellectual-property-policy">Intellectual
                Property Policy</a>. For privacy requests, follow the process in the <a href="/privacy#rights-how">Privacy Policy</a>.
            </p>
            <div class="doc-callout doc-callout-warn">
                <p>
                    <strong>This is a simulator.</strong> ATC24 Radar is not an air traffic control system. Never
                    use it for real flights, real navigation, dispatch or emergencies. If a real emergency is in
                    progress, contact the proper real-world emergency services.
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
