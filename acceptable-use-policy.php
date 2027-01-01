<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_aup_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Acceptable Use Policy for 2027: fair conduct, chat and board rules, API limits, security research and the actions we take on abuse." />
    <?php atasoft_public_meta('/acceptable-use-policy', 'ATC24 Radar Acceptable Use Policy | Fair Conduct and API Rules', 'ATC24 Radar Acceptable Use Policy for 2027: fair conduct, chat and board rules, API limits, security research and the actions we take on abuse.'); ?>
    <title>ATC24 Radar Acceptable Use Policy | Fair Conduct and API Rules</title>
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
            <a href="/privacy">Privacy</a>
            <a href="/acceptable-use-policy" aria-current="page">Acceptable use</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Acceptable Use Policy</p>
        <h1>Acceptable Use Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_aup_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_aup_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Applies to</span>
                <strong>Users, visitors and API developers</strong>
            </div>
            <div class="doc-fact">
                <span>Service</span>
                <strong>atc24radar.atasoft.xyz</strong>
            </div>
            <div class="doc-fact">
                <span>Project</span>
                <strong>Independent · GPL-3.0</strong>
            </div>
        </div>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is a free, open-source simulator radar, not real air traffic control. Treat other
                members fairly, do not abuse chat, the shared boards or the API, and do not attack the Service or other
                people's accounts. This policy is part of the <a href="/terms">Terms of Service</a>. It is not
                affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink. We may remove content, limit a feature,
                revoke API access or suspend an account when the rules are broken.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Simulator only</span>
            <span class="doc-pill">Respect other members</span>
            <span class="doc-pill">Fair chat and boards</span>
            <span class="doc-pill">API fair use</span>
            <span class="doc-pill">Report abuse in Discord</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#scope">Scope</a></li>
                <li><a href="#rules">Core rules</a></li>
                <li><a href="#prohibited">Prohibited conduct</a></li>
                <li><a href="#chat">Chat and shared boards</a></li>
                <li><a href="#api">API and developer rules</a></li>
                <li><a href="#security">Security and research</a></li>
                <li><a href="#enforcement">Moderation and enforcement</a></li>
                <li><a href="#reporting">Reporting violations</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="scope">1. Scope</h2>
            <p>
                This Acceptable Use Policy ("AUP") applies to everyone who uses
                <strong>atc24radar.atasoft.xyz</strong>, the Windows desktop app, the Discord sign-in flow, the
                developer API under <code>/api</code> and any public page or community feature (together, the
                "Service"). It applies to signed-in members, visitors, API applicants and the domains they
                register.
            </p>
            <p>
                The Service is an independent GPL-3.0 project operated by ATASOFT. It is not affiliated with,
                endorsed by or officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink, AWDEV or any
                airline or aviation authority. Your use of Discord, Roblox, Bloxlink and the Simulator is also
                governed by their own rules.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="rules">2. Core rules</h2>
            <ul>
                <li><strong>Use it as a simulator.</strong> The radar is a community tool for a Roblox flight simulator. It is not a real air traffic control, navigation, dispatch or emergency system. Never use it for real flights or decisions affecting real aircraft or people.</li>
                <li><strong>Be fair and lawful.</strong> Follow the law that applies to you, the <a href="/terms">Terms of Service</a>, the Discord server rules and the Simulator's own rules.</li>
                <li><strong>Use your own account.</strong> Sign in with your own Discord account and link your own Roblox account. Do not share your session, cookie, CSRF token or account.</li>
                <li><strong>Respect privacy.</strong> Do not post another person's private information, passwords, tokens, addresses, phone numbers or account details, and do not use radar, replay or API data to follow or profile a person outside the Simulator.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="prohibited">3. Prohibited conduct</h2>
            <p>You must not:</p>
            <ul>
                <li>Harass, threaten, stalk, bully, dox, impersonate or discriminate against anyone on the basis of race, ethnicity, religion, sex, gender identity, sexual orientation, disability, age or any other protected characteristic.</li>
                <li>Post sexual content involving minors, illegal content, malware, phishing links, scams, spam or content that infringes another person's rights.</li>
                <li>Ask for or reveal another person's private information, passwords, API keys, tokens, cookies, addresses, phone numbers or account details.</li>
                <li>Bypass or attempt to bypass Discord sign-in, the Bloxlink check, CSRF protection, same-origin checks, rate limits, API domain approval, the WAF or any other access control.</li>
                <li>Scrape, crawl, mirror, overload or automate the Service in a way that degrades it for others, or run load tests without our written permission.</li>
                <li>Probe, scan, exploit or interfere with the server, its database, other users' sessions or the hosting infrastructure, except good-faith research that follows the <a href="/security-policy">Security Policy</a>.</li>
                <li>Use radar, replay, Most Tracked or API data to follow, identify, monitor or profile a person outside the Simulator, or combine datasets to re-identify someone.</li>
                <li>Use the Service for real-world aviation, dispatch, navigation, emergency response or any safety-critical purpose.</li>
                <li>Evade a suspension, ban, rate limit or moderation decision, including through another account, domain, proxy or forged <code>Origin</code> header.</li>
                <li>Resell, bulk-redistribute or mirror the API data, use it for advertising profiles, or remove or falsify attribution notices.</li>
                <li>Use personal information from the Service to train automated decision-making technology (ADMT) or identification technology, or to build behaviour profiles.</li>
                <li>Violate Discord's, Roblox's, Bloxlink's or any other applicable terms or law.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="chat">4. Chat and shared boards</h2>
            <ul>
                <li>Chat is visible to signed-in members in the relevant global or local channel and is deleted after 24 hours. Do not treat it as private.</li>
                <li>Do not post personal data, passwords, tokens or anything you would not want another controller to read in chat, the flight board or a remarks field. The flight board is a shared operations board, not a private note; annotations are pruned after 12 hours.</li>
                <li>Do not spam, flood, impersonate staff or another controller, or use chat to harass or phish.</li>
                <li>Moderation may review chat and flight-board records when handling a report. The audit log keeps sign-in, verification, consent and account events for up to 30 days.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="api">5. API and developer rules</h2>
            <p>
                The developer API is optional and granted per website domain after a manual review. It does not use
                API keys: ownership is proven with a verification file, and requests are attributed with the
                <code>Origin</code> (or <code>Referer</code>) header. The server enforces the domain allow-list, rate
                limits and resource admission. Full integration details are at <a href="/api/docs">/api/docs</a>.
            </p>
            <ul>
                <li><strong>Accurate registration:</strong> apply with a verified account and accurate website, domain and purpose details. Approval covers the registered domain and its <code>www.</code> form only; other subdomains must be registered separately.</li>
                <li><strong>Verification file:</strong> publish the token at <code>/.well-known/atc24radar-verify.txt</code> and keep it available until verification succeeds; restore it if we ask during an abuse review.</li>
                <li><strong>Limits and backoff:</strong> default limits are one request per second per endpoint per approved domain, a global ceiling across all websites, and a limited number of streaming connections. Wait for <code>retry_after</code> and back off on <code>429</code> and <code>503</code>; do not rotate domains, headers or parallel connections to evade a limit.</li>
                <li><strong>Streaming:</strong> use one streaming connection per application, not one per visitor, and fan out the snapshot from your own infrastructure.</li>
                <li><strong>Permitted use:</strong> display the live simulator data on the approved website, cache it briefly for resilience, and build tools for the Simulator community.</li>
                <li><strong>Prohibited use:</strong> mirror or re-publish the complete dataset as your own API, resell or bulk-redistribute it, use it for advertising profiles, use it to identify or track a person outside the Simulator, combine it with other datasets to re-identify someone, use it for real-world aviation or safety-critical purposes, or remove or falsify attribution notices.</li>
                <li><strong>Independent controller:</strong> API responses can include a pilot's public Roblox username and simulator traffic data. You are an independent controller of the data you receive and must comply with the law that applies to you, including the GDPR, UK GDPR, KVKK and the CCPA/CPRA in force in 2027. Give your own notices, obtain any consent your use requires, do not build pilot profiles, do not train ADMT or identification technology on the data, and do not store names longer than your stated purpose requires.</li>
                <li><strong>Changes and revocation:</strong> we may change limits, require caching, throttle, suspend or revoke access to protect the Service or other callers. The API is provided as-is, with no guarantee of uptime, completeness, accuracy or continued availability.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="security">6. Security and research</h2>
            <p>
                Do not access, modify, delete or disclose another person's account, session or data. Good-faith
                security research is welcome only when it follows the <a href="/security-policy">Security Policy</a>:
                report it privately in the ATASOFT Discord server, do not test third-party services, do not run
                denial-of-service tests or social engineering, and do not publish details before we have had a
                reasonable time to fix the issue.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="enforcement">7. Moderation and enforcement</h2>
            <p>
                We may investigate suspected violations and take proportionate action, including removing content,
                resetting a seat, limiting a feature, ending a session, revoking API
                access, suspending or terminating an Account, or reporting conduct to the relevant platform or
                authority where required by law. We are not obliged to monitor every message, but we may act when a
                report or a signal reaches us.
            </p>
            <p>
                We consider the context, the harm and any history before acting. If you disagree with a moderation
                decision, raise it in the ATASOFT Discord server; do not evade it with another account, domain or
                proxy. The <a href="/reporting-policy">Reporting Policy</a> explains how reports and appeals are
                handled.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="reporting">8. Reporting violations</h2>
            <p>
                Report abuse, chat violations, API misuse or security issues in the
                <a href="<?= atasoft_aup_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                Include the channel, airport or callsign, the time in UTC, the accounts involved and, where
                possible, a screenshot. Do not post passwords, tokens or another person's private information in a
                public channel. The <a href="/reporting-policy">Reporting Policy</a> lists what to include for each
                report type and what happens next.
            </p>
            <p>
                For an emergency in the real world, contact your local emergency services. Discord and Roblox
                platform issues should also be reported to Discord or Roblox directly.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">9. Changes and contact</h2>
            <p>
                We may update this policy when the Service, the law or our practices change. The revision code and
                effective date at the top identify the current version. A material change is reflected in the
                consent gate for the Terms and Privacy Policy when required. Continued use after a change means
                you accept the updated policy; if you do not agree, stop using the Service.
            </p>
            <p>
                Questions about this policy go to the operator in the
                <a href="<?= atasoft_aup_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
            </p>
            <div class="doc-callout doc-callout-warn">
                <p>
                    <strong>This is a simulator.</strong> ATC24 Radar is not an air traffic control system. Never
                    use it for real flights, real navigation, dispatch or emergencies.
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
