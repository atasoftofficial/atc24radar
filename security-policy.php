<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_security_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Security Policy for 2027: technical and organisational safeguards, session and API controls, incident response, breach notification and responsible disclosure." />
    <?php atasoft_public_meta('/security-policy', 'ATC24 Radar Security Policy | Safeguards and Disclosure', 'ATC24 Radar Security Policy for 2027: technical and organisational safeguards, session and API controls, incident response, breach notification and responsible disclosure.'); ?>
    <title>ATC24 Radar Security Policy | Safeguards and Disclosure</title>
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
            <a href="/security-policy" aria-current="page">Security</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Security Policy</p>
        <h1>Security Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_security_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_security_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Scope</span>
                <strong>Website, desktop app, API</strong>
            </div>
            <div class="doc-fact">
                <span>Sign-in</span>
                <strong>Discord OAuth 2.0</strong>
            </div>
            <div class="doc-fact">
                <span>Project</span>
                <strong>Independent · GPL-3.0</strong>
            </div>
        </div>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is a free, open-source community radar, not a bank or a safety-critical system. We use
                HTTPS, hashed session tokens, keyed IP hashes, CSRF and origin checks, rate limits, a WAF,
                parameterised database queries and strict cookie flags to protect the Service. No system is
                perfectly secure. Report a vulnerability privately in the ATASOFT Discord server and give us a
                reasonable time to fix it before you publish. This project is independent and is not affiliated
                with Roblox, PTFS, ATC24, Discord or Bloxlink.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">HTTPS and HSTS</span>
            <span class="doc-pill">Hashed session tokens</span>
            <span class="doc-pill">CSRF and origin checks</span>
            <span class="doc-pill">WAF and rate limits</span>
            <span class="doc-pill">Responsible disclosure</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#scope">Scope and principles</a></li>
                <li><a href="#measures">Technical and organisational measures</a></li>
                <li><a href="#accounts">Accounts and sessions</a></li>
                <li><a href="#retention">Retention and deletion</a></li>
                <li><a href="#incidents">Incident response and breach notice</a></li>
                <li><a href="#disclosure">Vulnerability disclosure</a></li>
                <li><a href="#vendors">Vendors and shared responsibility</a></li>
                <li><a href="#compliance">Compliance</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="scope">1. Scope and principles</h2>
            <p>
                This Security Policy covers <strong>atc24radar.atasoft.xyz</strong>, the Windows desktop app and the
                developer API (together, the "Service"). It describes the safeguards we use to protect accounts,
                simulator traffic and replay records, chat, API metadata and the Service itself. It is part of the
                <a href="/terms">Terms of Service</a> and should be read with the <a href="/privacy">Privacy Policy</a>.
            </p>
            <p>
                ATASOFT is an independent project published under GPL-3.0. It is not affiliated with, endorsed by or
                officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink or AWDEV. We apply security measures
                that are proportionate to a free community service. We do not claim ISO 27001, SOC 2 or any other
                certification.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="measures">2. Technical and organisational measures</h2>
            <ul>
                <li><strong>Transport:</strong> HTTPS in production with HTTP Strict Transport Security (HSTS), certificate validation on outbound requests, and a Content Security Policy.</li>
                <li><strong>Cookies:</strong> session and OAuth state cookies are HttpOnly, SameSite=Lax and Secure on HTTPS. The admin session has its own cookie and a strict same-site policy.</li>
                <li><strong>Session tokens:</strong> the browser holds an opaque random token; the database stores only its SHA-256 hash. Signing in again rotates the token, and signing out revokes the session.</li>
                <li><strong>IP addresses:</strong> session, audit and API logs use a keyed hash with a server-side secret, not the plain address. The one exception is temporary API testing, where the public IP must be stored so the server can authorise it; the Privacy Policy explains this.</li>
                <li><strong>Request integrity:</strong> state-changing requests require a same-origin check and a per-session CSRF token compared in constant time. Browser API calls also prove the same origin; the public API uses method and origin checks plus a domain allow-list and ownership verification.</li>
                <li><strong>Input and output:</strong> database queries are parameterised, output is escaped, and the WAF blocks high-confidence injection, traversal and scanner signatures.<sup>1</sup></li>
                <li><strong>Rate limits and overload control:</strong> limits cover sign-in, chat, emergencies, API requests and admin login. The limiter fails closed if its store is unavailable. The API detects overload and opens a status incident instead of silently failing.</li>
                <li><strong>Admin access:</strong> the operator panel uses a separate login, rate limiting and session-id rotation. Database files, secrets and logs sit outside the public web root and are denied over HTTP.</li>
                <li><strong>Headers:</strong> <code>X-Content-Type-Options: nosniff</code>, <code>X-Frame-Options: DENY</code>, a restrictive <code>Referrer-Policy</code>, a <code>Permissions-Policy</code> that disables camera, microphone, geolocation, payment and USB, and no <code>X-Powered-By</code> header.</li>
                <li><strong>Logging:</strong> diagnostic logs redact tokens, codes and secrets and carry no cookies, passwords or request headers. API log files are deleted after 14 days; the radar log rotates at 512 KB.</li>
                <li><strong>Desktop app:</strong> the device session is revocable and stored encrypted with Windows DPAPI. Updates are verified against pinned release signing keys.</li>
                <li><strong>People and process:</strong> access to production secrets is limited to the operator; changes are reviewed and tested before upload; backups and deploy artefacts are kept out of the public web root.</li>
            </ul>
            <p style="font-size:.78rem;color:#8fa2bd;">
                <sup>1</sup> A web application firewall reduces risk; it is not a guarantee that every malicious
                request is blocked.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="accounts">3. Accounts and sessions</h2>
            <ul>
                <li>Sign-in uses Discord OAuth 2.0 with the <code>identify</code>, <code>email</code> and <code>openid</code> scopes. We never receive or store your Discord password or access token.</li>
                <li>Roblox is linked through Bloxlink in the ATASOFT Discord guild. The radar receives the linked Roblox username and public profile fields, never a Roblox password or OAuth token.</li>
                <li>A browser session lasts 15 days. If you do not sign in again, the account and linked records are erased automatically 15 days after your last sign-in, once no session remains active. You can erase everything immediately from the <a href="/account">Account</a> page.</li>
                <li>Keep your Discord account secure, preferably with multi-factor authentication. Do not share your session cookie, CSRF token or account. If you think your account is compromised, sign out (which revokes the session), sign in again to rotate the token, sign out other browsers from the Account page, and tell us in Discord.</li>
                <li>The Windows app uses its own revocable 15-day device session, separate from your browser session. Signing out browsers does not close the app.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="retention">4. Retention and deletion</h2>
            <p>
                We keep records for the shortest period the feature needs. The exact periods are in the
                <a href="/privacy#retention">Privacy Policy</a>: chat 24 hours, flight-board annotations 12 hours,
                Most Tracked heartbeats 90 seconds, audit records 30 days, API request logs 7 days, API audit
                90 days. Replay samples form a rolling 24-hour simulator archive (full 1 Hz); samples older than
                24 hours are removed automatically, and a valid deletion request removes samples that carry your
                linked Roblox pilot name. The 15-day automatic erasure and the Account page are described in the
                Privacy Policy.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="incidents">5. Incident response and breach notice</h2>
            <p>
                When we detect a security incident, we contain it, preserve evidence, investigate the cause,
                remediate it and review what needs to change. Service incidents are published on the
                <a href="/status">status page</a>; critical alerts may also be posted to the operator's Discord
                channel.
            </p>
            <p>
                If a personal-data breach occurs, we notify the people and authorities the law requires, without
                undue delay:
            </p>
            <ul>
                <li><strong>Türkiye (KVKK):</strong> we notify the KVKK Board and the affected data subjects as soon as possible under KVKK Article 12(5), using the Board's breach notification form.</li>
                <li><strong>EEA and UK (GDPR/UK GDPR):</strong> we notify the competent supervisory authority within 72 hours of becoming aware where required, and affected individuals without undue delay where the breach is likely to result in a high risk to their rights and freedoms.</li>
                <li><strong>California:</strong> we notify affected California residents where California Civil Code section 1798.82 requires it, and the Attorney General where the law requires it.</li>
                <li><strong>Others:</strong> we notify any other regulator, platform or law-enforcement body where the law requires it. A notice describes what happened, what data and people are affected, what we are doing and what you can do to protect yourself.</li>
            </ul>
            <p>
                A notice is not an admission of liability. We cooperate with lawful investigations and with the
                providers involved.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="disclosure">6. Vulnerability disclosure</h2>
            <p>
                If you find a security weakness, report it privately to the operator in the
                <a href="<?= atasoft_security_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>
                and ask for the security contact. Include:
            </p>
            <ul>
                <li>a description of the issue and the affected URL, endpoint or desktop component;</li>
                <li>the steps to reproduce it and a proof of concept that does not harm real users;</li>
                <li>the impact you believe it has and any suggested fix; and</li>
                <li>your contact details and whether you want to be credited.</li>
            </ul>
            <p><strong>Rules for good-faith research:</strong></p>
            <ul>
                <li>Do not access, modify, delete or publish another person's account, session or data.</li>
                <li>Do not use denial-of-service, brute-force, spam or load tests, and do not run automated scanners against the live Service.</li>
                <li>Do not test Discord, Roblox, Bloxlink, Cloudflare or other third-party services under this policy.</li>
                <li>Do not use social engineering, phishing or physical intrusion.</li>
                <li>Do not disclose the issue publicly before we have fixed it or agreed a disclosure date; we aim to acknowledge a report within 3 business days and will give you a realistic fix timeline.</li>
            </ul>
            <p>
                For research that follows these rules, we will not pursue legal action against you for the research
                itself, to the extent permitted by law, and we will not ask a platform to do so. This safe harbour
                does not protect unlawful conduct, data theft, harm to other users or third-party rights. We do not
                currently offer a paid bug bounty, and nothing in this policy is a promise of payment.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="vendors">7. Vendors and shared responsibility</h2>
            <p>
                We rely on Discord (OAuth), Bloxlink (Roblox link), Roblox (public profile), Cloudflare (CDN, WAF,
                TLS), our hosting provider, the ATC24 live feed, AWDEV, Google Fonts and Wikimedia. Each provider is
                responsible for the security of its own service. We choose providers that publish security
                practices, keep the credentials we hold for them out of the repository and limit data shared with
                them to what the feature needs.
            </p>
            <p>
                The Service is provided as-is. A provider outage, block or change can reduce or stop a feature; we
                cannot guarantee availability, and no system is perfectly secure.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="compliance">8. Compliance</h2>
            <p>
                We maintain the technical and organisational measures required by GDPR Article 32 and KVKK Article
                12. Under the CCPA/CPRA as in force from 1 January 2027 we do not sell or share personal
                information, do not process sensitive personal information, do not use ADMT for significant
                decisions and do not train ADMT or identification technology on personal information; the current
                risk-assessment triggers and cybersecurity-audit thresholds therefore do not apply to our
                processing. If that changes, we will assess the activity before it starts and update this policy.
            </p>
            <p>
                Where VERBİS registration is required, the operator keeps it current. Where a service provider
                processes data for us, it acts on our documented instructions.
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
                Security reports, questions and requests go to the operator in the
                <a href="<?= atasoft_security_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                Do not post exploit details or another person's private data in a public channel. For abuse reports,
                follow the <a href="/reporting-policy">Reporting Policy</a>.
            </p>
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
