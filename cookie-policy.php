<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_cookie_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Cookie Policy for 2027: the essential cookies used for Discord sign-in, Cloudflare security cookies, browser storage, and why there are no tracking cookies." />
    <?php atasoft_public_meta('/cookie-policy', 'ATC24 Radar Cookie Policy | Essential Cookies and Storage', 'ATC24 Radar Cookie Policy for 2027: the essential cookies used for Discord sign-in, Cloudflare security cookies, browser storage, and why there are no tracking cookies.'); ?>
    <title>ATC24 Radar Cookie Policy | Essential Cookies and Storage</title>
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
            <a href="/cookie-policy" aria-current="page">Cookies</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Cookie Policy</p>
        <h1>Cookie Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_cookie_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_cookie_e($version) ?>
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
                <span>Tracking cookies</span>
                <strong>None</strong>
            </div>
            <div class="doc-fact">
                <span>Project</span>
                <strong>Independent · GPL-3.0</strong>
            </div>
        </div>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is a free, open-source community radar for a Roblox flight simulator, operated by
                ATASOFT. It is not affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink. We set only the
                cookies needed to sign you in with Discord and to protect the site. We do not use analytics,
                advertising, social or cross-site tracking cookies, so there is no cookie-consent banner to
                dismiss. Your browser also keeps some display preferences locally; they never become a profile.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Essential cookies only</span>
            <span class="doc-pill">No advertising cookies</span>
            <span class="doc-pill">No analytics cookies</span>
            <span class="doc-pill">GPC / OOPS honoured</span>
            <span class="doc-pill">Discord OAuth sign-in</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#scope">What this policy covers</a></li>
                <li><a href="#approach">Only essential cookies</a></li>
                <li><a href="#cookies">Cookies we set</a></li>
                <li><a href="#storage">Browser storage</a></li>
                <li><a href="#third-parties">Third-party requests</a></li>
                <li><a href="#choices">Your choices and signals</a></li>
                <li><a href="#legal">Legal basis</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="scope">1. What this policy covers</h2>
            <p>
                This Cookie Policy explains how <strong>atc24radar.atasoft.xyz</strong> and the Windows desktop app
                (together, the "Service") use cookies, similar storage technologies and browser
                <code>localStorage</code>. It is part of the <a href="/terms">Terms of Service</a> and should be
                read with the <a href="/privacy">Privacy Policy</a>, which explains the account and simulator data
                we process.
            </p>
            <p>
                ATASOFT is an independent project published under GPL-3.0. It is not affiliated with, endorsed by
                or officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink, AWDEV or any airline or aviation
                authority. Cookies set by Discord, Roblox or Cloudflare on their own pages are governed by their
                own policies, not this one.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="approach">2. Only essential cookies</h2>
            <p>
                We use only cookies that are strictly necessary to run the Service: one session cookie, one
                short-lived OAuth state cookie, an operator-only admin session cookie, and the security cookies
                Cloudflare may set at the edge. We do not use analytics, advertising, social, affiliate or
                cross-site tracking cookies, and we do not use pixels, fingerprinting or cookie syncing to build
                advertising profiles.
            </p>
            <p>
                Because there are no non-essential cookies, we do not show a cookie-consent banner. Blocking the
                essential cookies in your browser does not break the public pages, but it prevents Discord sign-in
                and the radar from working.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="cookies">3. Cookies we set</h2>
            <div class="doc-table-wrap">
                <table class="doc-table">
                    <caption>First-party and provider cookies</caption>
                    <thead>
                        <tr><th scope="col">Name</th><th scope="col">Purpose</th><th scope="col">Duration</th><th scope="col">Type</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><code>atasoft_session</code></td>
                            <td>Carries the random session token after Discord OAuth. HttpOnly, SameSite=Lax and Secure on HTTPS. The server stores only a SHA-256 hash of the token.</td>
                            <td>15 days from sign-in</td>
                            <td>Essential, first party</td>
                        </tr>
                        <tr>
                            <td><code>atasoft_oauth_state</code></td>
                            <td>Binds the one-time OAuth state to the browser that started the sign-in. HttpOnly, SameSite=Lax, path <code>/login</code>.</td>
                            <td>10 minutes</td>
                            <td>Essential, first party</td>
                        </tr>
                        <tr>
                            <td><code>PHPSESSID</code></td>
                            <td>Operator-only admin panel session. It is not created for ordinary radar users.</td>
                            <td>Browser session</td>
                            <td>Essential, staff only</td>
                        </tr>
                        <tr>
                            <td><code>__cf_bm</code>, <code>cf_clearance</code></td>
                            <td>Set by Cloudflare, our CDN and bot-protection provider, when its security checks require them. We do not control their exact values or durations.</td>
                            <td>Short-lived, per Cloudflare</td>
                            <td>Essential security, third party</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p>
                Cloudflare may add or rename its own security cookies. Its current list and durations are described
                in Cloudflare's cookie policy. We do not use its cookies for advertising or cross-site tracking.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="storage">4. Browser storage</h2>
            <p>
                The radar saves display preferences in your browser's <code>localStorage</code>. These values stay
                on your device, are not cookies, are not sent to us with every request, and are not used to build a
                profile. They include:
            </p>
            <ul>
                <li>Label, fix and ground-font sizes, trail and speed-vector settings, and map layers.</li>
                <li>Volume, voice-alert, alert-scope and chime preferences.</li>
                <li>Which panels you closed, the intro and release-note flags, and a one-time suggested-settings marker.</li>
                <li>Centre mode state, airspace selection, route preview, predicted-track settings and an optional legacy controller name.</li>
                <li>Chat mute/open state and replay-panel display preferences.</li>
            </ul>
            <p>
                Clearing your browser's site data for atc24radar.atasoft.xyz removes these values. The Windows
                desktop app keeps its own local settings and a revocable device session encrypted with Windows
                DPAPI; those are described in the <a href="/privacy">Privacy Policy</a> and the desktop settings.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="third-parties">5. Third-party requests</h2>
            <p>
                Some pages load resources from other providers. Those requests disclose your IP address and
                standard request headers to that provider, and the provider may set its own cookies under its own
                policy. We do not receive those cookies or combine them with your account.
            </p>
            <ul>
                <li><strong>Discord</strong> handles the OAuth sign-in page when you choose to sign in. We request only the <code>identify</code>, <code>email</code> and <code>openid</code> scopes.</li>
                <li><strong>Cloudflare</strong> provides CDN, TLS, WAF and bot protection for the site.</li>
                <li><strong>Google Fonts</strong> serves the IBM Plex typefaces used by the radar and these pages.</li>
                <li><strong>Wikimedia</strong> supplies aircraft photographs and article summaries shown in aircraft panels.</li>
                <li><strong>The public ATC24 feed</strong> and <strong>AWDEV</strong> supply live simulator traffic and ATIS data; some radar panels request them directly from your browser.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="choices">6. Your choices and signals</h2>
            <ul>
                <li><strong>Browser controls:</strong> you can block or delete cookies in your browser's privacy settings. Blocking the essential cookies prevents sign-in; deleting them signs you out and clears the OAuth state.</li>
                <li><strong>Opt-out preference signals:</strong> we honour Global Privacy Control (GPC) and other recognised opt-out preference signals (OOPS) as a request to opt out of sale or sharing. We do not sell or share personal information, so no opt-out is needed, and we will not treat you differently for sending a signal.</li>
                <li><strong>Do Not Track:</strong> we do not track users across sites and do not sell or share personal information; a browser "Do Not Track" header does not change how the Service works.</li>
                <li><strong>No financial incentives:</strong> we do not offer discounts, payments or other incentives in exchange for data.</li>
            </ul>
            <p>
                On California law, see the CCPA/CPRA section of the <a href="/privacy#rights">Privacy Policy</a>. We
                are not a data broker and the California Delete Act's DROP system does not apply to us.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="legal">7. Legal basis</h2>
            <ul>
                <li><strong>GDPR / UK GDPR and ePrivacy:</strong> strictly necessary cookies are used to perform the sign-in contract (Article 6(1)(b)) and for our legitimate interests in keeping the Service secure (Article 6(1)(f)); they are exempt from prior consent under the ePrivacy rules. We do not set non-essential cookies.</li>
                <li><strong>Türkiye (KVKK):</strong> essential cookies are processed under KVKK Article 5(2)(c) (contract) and (f) (legitimate interest). Where KVKK guidance treats a cookie as requiring explicit consent, we rely on the fact that we use only strictly necessary cookies and ask for separate explicit consent before any non-essential cookie is introduced.</li>
                <li><strong>CCPA/CPRA (from 1 January 2027):</strong> we do not sell or share personal information, do not process sensitive personal information, and do not use ADMT for significant decisions. We honour GPC/OOPS as an opt-out of sale/sharing.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="changes">8. Changes and contact</h2>
            <p>
                We may update this policy when the Service or the law changes. The revision code and effective date
                at the top identify the current version; a material change is also reflected in the consent gate
                for the Terms and Privacy Policy. If we ever introduce a non-essential cookie, we will update this
                policy and ask for consent where the law requires it before the cookie is set.
            </p>
            <p>
                Questions about cookies or privacy go to the operator in the
                <a href="<?= atasoft_cookie_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                For a data request, follow the <a href="/privacy#rights-how">Privacy Policy</a>.
            </p>
            <div class="doc-callout">
                <p>
                    <strong>Not legal advice.</strong> This page describes the Service's actual cookie and storage
                    practices. It is not a substitute for advice from a qualified lawyer in your jurisdiction.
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
