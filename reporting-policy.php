<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_report_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Reporting Policy for 2027: how to report abuse, chat violations, API misuse, security issues, copyright infringement and privacy requests, and what happens next." />
    <?php atasoft_public_meta('/reporting-policy', 'ATC24 Radar Reporting Policy | Abuse, Security and Appeals', 'ATC24 Radar Reporting Policy for 2027: how to report abuse, chat violations, API misuse, security issues, copyright infringement and privacy requests, and what happens next.'); ?>
    <title>ATC24 Radar Reporting Policy | Abuse, Security and Appeals</title>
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
            <a href="/reporting-policy" aria-current="page">Reporting</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Reporting Policy</p>
        <h1>Reporting Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_report_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_report_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Main channel</span>
                <strong><a href="<?= atasoft_report_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord</a></strong>
            </div>
            <div class="doc-fact">
                <span>Urgent safety</span>
                <strong>Local emergency services</strong>
            </div>
            <div class="doc-fact">
                <span>Project</span>
                <strong>Independent · GPL-3.0</strong>
            </div>
        </div>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                Report abuse, chat violations, API misuse, security issues, copyright problems or
                privacy requests to the operator in the ATASOFT Discord server. Include the time in UTC, the
                channel, airport or callsign, the accounts involved and evidence. Do not post passwords, tokens or
                another person's private information in a public channel. For a real-world emergency, contact your
                local emergency services. ATC24 Radar is a free, independent GPL-3.0 simulator project and is not
                affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Report in Discord</span>
            <span class="doc-pill">Time in UTC</span>
            <span class="doc-pill">Attach evidence</span>
            <span class="doc-pill">Good-faith reports protected</span>
            <span class="doc-pill">Appeals reviewed</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#scope">Scope</a></li>
                <li><a href="#how">How to report</a></li>
                <li><a href="#include">What to include</a></li>
                <li><a href="#types">Report types and handling</a></li>
                <li><a href="#not">What not to do</a></li>
                <li><a href="#next">What happens next</a></li>
                <li><a href="#appeals">Moderation appeals</a></li>
                <li><a href="#legal">Emergency and legal requests</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="scope">1. Scope</h2>
            <p>
                This Reporting Policy explains how to report a problem with <strong>atc24radar.atasoft.xyz</strong>,
                the Windows desktop app and the developer API (together, the "Service"), what information helps us
                act, and what happens after a report. It is part of the <a href="/terms">Terms of Service</a> and
                works with the <a href="/acceptable-use-policy">Acceptable Use Policy</a>, the
                <a href="/security-policy">Security Policy</a>, the <a href="/intellectual-property-policy">Intellectual
                Property Policy</a> and the <a href="/privacy">Privacy Policy</a>.
            </p>
            <p>
                ATASOFT is an independent project published under GPL-3.0. It is not affiliated with, endorsed by or
                officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink or AWDEV. Reports to us do not replace
                a report to Discord, Roblox or the police where those channels are needed.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="how">2. How to report</h2>
            <p>
                The reporting channel is the <a href="<?= atasoft_report_e($invite) ?>" target="_blank" rel="noopener">ATASOFT
                Discord server</a>. Open a private conversation with the operator or use the report channel the
                server provides. If you cannot use Discord, ask another member to pass your report on, or use the
                contact link on the <a href="/status">status page</a>.
            </p>
            <ul>
                <li><strong>Do not</strong> post passwords, tokens, cookies, addresses, phone numbers or another person's private information in a public channel.</li>
                <li><strong>Do not</strong> send the same report to several staff members or spam the channel; one complete report is easier to handle.</li>
                <li><strong>Real-world emergency:</strong> if someone is in immediate danger or a real aircraft or person is at risk, contact your local emergency services first. ATC24 Radar is not an emergency service.</li>
                <li><strong>Platform issues:</strong> report Discord conduct to Discord, and Roblox or Simulator conduct to Roblox or the Simulator's operators. We can act only on our own Service and accounts.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="include">3. What to include</h2>
            <p>A useful report is specific and verifiable. Include what you know:</p>
            <ul>
                <li><strong>What happened:</strong> a short description of the conduct, content or technical issue.</li>
                <li><strong>When:</strong> the date and time in UTC, as precisely as you can.</li>
                <li><strong>Where:</strong> the page URL, chat channel (global or local), airport, callsign, replay reference or endpoint involved.</li>
                <li><strong>Who:</strong> the Discord display name or id and the Roblox name of the accounts involved. Do not guess; say if you are unsure.</li>
                <li><strong>Evidence:</strong> screenshots, message timestamps, URLs, callsigns or a short description of the steps that reproduce a technical issue.</li>
                <li><strong>Your contact:</strong> the Discord account we can reply to. You may report anonymously, but we may not be able to ask follow-up questions or tell you the outcome.</li>
            </ul>
            <p>
                For a security vulnerability, follow the <a href="/security-policy#disclosure">Security Policy</a>
                instead of posting details publicly. For a copyright notice, include the items listed in the
                <a href="/intellectual-property-policy#complaints">Intellectual Property Policy</a>. For a privacy
                request, follow the <a href="/privacy#rights-how">Privacy Policy</a>.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="types">4. Report types and handling</h2>
            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>How each report type is handled</caption>
                    <thead>
                        <tr><th scope="col">Type</th><th scope="col">What we do</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Chat, harassment or spam</strong></td>
                            <td>We review the messages, the channel scope and the audit log, which keeps sign-in, verification, consent and account events for up to 30 days. We may remove content, mute or suspend the account or restrict the feature. Chat messages are deleted after 24 hours; a screenshot may be the only remaining evidence.</td>
                        </tr>
                        <tr>
                            <td><strong>API misuse</strong></td>
                            <td>We check the application, domain, verification token, request logs and rate-limit records. We may require a fix, throttle, suspend or revoke API access. API request logs are kept for 7 days and API audit events for 90 days.</td>
                        </tr>
                        <tr>
                            <td><strong>Security vulnerability</strong></td>
                            <td>Handled under the <a href="/security-policy">Security Policy</a>: private report, containment, fix and coordinated disclosure. We do not discuss a live vulnerability publicly while it is unpatched.</td>
                        </tr>
                        <tr>
                            <td><strong>Copyright or trademark</strong></td>
                            <td>Handled under the <a href="/intellectual-property-policy">Intellectual Property Policy</a>. We may remove or disable the material, notify the member and consider a counter-notice.</td>
                        </tr>
                        <tr>
                            <td><strong>Privacy request or complaint</strong></td>
                            <td>Handled under the <a href="/privacy">Privacy Policy</a>. Deletion can be done immediately on the <a href="/account">Account</a> page. CCPA/CPRA requests are answered within 45 days (extendable once by 45 days), KVKK applications within 30 days, and GDPR requests within one month (extendable by two months).</td>
                        </tr>
                        <tr>
                            <td><strong>Impersonation or scam</strong></td>
                            <td>We review the account or site, may report it to the platform or registrar, and warn the community where appropriate. We never ask for payment; see the <a href="/refund-policy">Refund Policy</a>.</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>

        <section class="doc-section">
            <h2 id="not">5. What not to do</h2>
            <ul>
                <li>Do not file a report you know is false, or use the reporting process to harass someone.</li>
                <li>Do not retaliate against a reporter, a witness or a member who exercised a privacy right.</li>
                <li>Do not post exploit details, private data, passwords or tokens in a public channel.</li>
                <li>Do not access another person's account or data to gather evidence; describe the issue and let us investigate.</li>
                <li>Do not run denial-of-service, load or scan tests against the live Service.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="next">6. What happens next</h2>
            <ul>
                <li><strong>Acknowledgement:</strong> we aim to acknowledge a report within 5 business days. Urgent safety or security reports are prioritised; we aim to acknowledge them within 2 business days.</li>
                <li><strong>Triage:</strong> we check the evidence, the relevant logs and the rules that apply. We may ask you for more detail or a clearer screenshot.</li>
                <li><strong>Action:</strong> we may take no action, remove content, warn a member, reset a seat, limit a feature, revoke API access, suspend or terminate an account, or report the conduct to a platform or authority where required.</li>
                <li><strong>Privacy of enforcement:</strong> we do not usually disclose the exact action taken against another member. We may tell you that the report was reviewed and whether action was taken, without revealing personal data.</li>
                <li><strong>Records:</strong> report details are kept only as long as needed to handle the report and any appeal, in line with the retention periods in the <a href="/privacy#retention">Privacy Policy</a>.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="appeals">7. Moderation appeals</h2>
            <p>
                If you disagree with a moderation decision, ask for a review in the ATASOFT Discord server within 30
                days of the decision if possible. Explain which decision you are appealing and why, and include any
                new evidence. A different operator or a second review will look at the record. We may uphold,
                shorten or reverse the decision. Do not evade a suspension with another account, domain or proxy
                while an appeal is pending; evasion is a separate violation and may end the review.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="legal">8. Emergency and legal requests</h2>
            <p>
                <strong>Emergency:</strong> if there is an immediate risk to life, contact your local emergency
                services. We are a free community radar for a Roblox flight simulator and cannot dispatch help.
            </p>
            <p>
                <strong>Legal requests:</strong> law-enforcement and legal requests should be sent to the operator in
                the ATASOFT Discord server, asking for the formal written channel. We review whether a request is
                valid, narrow our response to what is required and, where lawful, tell the affected member. We may
                preserve records for a legal hold when a valid request requires it. We do not sell personal data.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">9. Changes and contact</h2>
            <p>
                We may update this policy when the Service, the law or our practices change. The revision code and
                effective date at the top identify the current version. A material change is reflected in the
                consent gate for the Terms and Privacy Policy when required.
            </p>
            <p>
                Reports, questions and appeals go to the operator in the
                <a href="<?= atasoft_report_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
            </p>
            <div class="doc-callout doc-callout-warn">
                <p>
                    <strong>This is a simulator.</strong> ATC24 Radar is not an air traffic control system and not an
                    emergency service. Never use it for real flights, real navigation, dispatch or emergencies.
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
