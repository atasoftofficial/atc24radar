<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_refund_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Refund Policy for 2027: the Service and desktop app are free, we collect no payment details, and there are no subscriptions or charges to refund." />
    <?php atasoft_public_meta('/refund-policy', 'ATC24 Radar Refund Policy | Free Service, No Charges', 'ATC24 Radar Refund Policy for 2027: the Service and desktop app are free, we collect no payment details, and there are no subscriptions or charges to refund.'); ?>
    <title>ATC24 Radar Refund Policy | Free Service, No Charges</title>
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
            <a href="/refund-policy" aria-current="page">Refunds</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Refund Policy</p>
        <h1>Refund Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_refund_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_refund_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Price</span>
                <strong>Free</strong>
            </div>
            <div class="doc-fact">
                <span>Payments</span>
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
                ATC24 Radar and its Windows desktop app are free. There are no subscriptions, purchases, paid tiers,
                in-app payments or donations, and we do not ask for or store payment details. Because we never
                charge you, there is nothing to refund. If someone claims to sell access or asks you for money in
                our name, tell us in the ATASOFT Discord server; that person is not acting for us. This project is
                independent and is not affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Free service</span>
            <span class="doc-pill">No subscriptions</span>
            <span class="doc-pill">No payment details</span>
            <span class="doc-pill">No paid tiers</span>
            <span class="doc-pill">Source: GPL-3.0</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#free">Free Service</a></li>
                <li><a href="#no-charges">No charges, no refunds</a></li>
                <li><a href="#third-party">Third-party costs</a></li>
                <li><a href="#fake-charges">Charges that claim to be ours</a></li>
                <li><a href="#donations">Donations</a></li>
                <li><a href="#consumer">Mandatory consumer rights</a></li>
                <li><a href="#gpl">GPL-3.0 software</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="free">1. Free Service</h2>
            <p>
                ATC24 Radar is a free, non-commercial, open-source community radar for a Roblox flight simulator,
                operated by ATASOFT as an independent project under GPL-3.0. The browser radar, the public pages,
                the Windows desktop app, the public API and all community features are provided at no charge. It is
                not affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink.
            </p>
            <p>
                We do not operate a shop, a checkout, a paid plan, a trial that converts into a paid plan, an
                auto-renewing subscription or an in-app purchase. We do not collect or store payment card, bank or
                billing details.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="no-charges">2. No charges, no refunds</h2>
            <p>
                Because we do not charge you for the Service, there is no payment to cancel and no amount to refund.
                This applies to every feature, including the radar, replay, ATIS board, flight planner, Centre mode
                and the Windows app. A suspension, feature change, outage or discontinuation does not create a
                refund right, because no fee was paid.
            </p>
            <ul>
                <li><strong>No subscription:</strong> you can stop using the Service at any time by signing out or erasing your account from the <a href="/account">Account</a> page.</li>
                <li><strong>No purchase history:</strong> we keep no purchase or payment records because there are no purchases.</li>
                <li><strong>No chargebacks:</strong> there is no transaction of ours to dispute with a bank or card issuer.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="third-party">3. Third-party costs</h2>
            <p>
                You may pay third parties for things that are separate from ATC24 Radar, for example Discord Nitro,
                Roblox items, your internet or mobile data plan, a hosting provider or a domain name. Those
                providers set their own prices, terms and refund policies. We do not receive that money, are not
                party to those contracts and cannot refund it. The Windows desktop app is free; if a third-party
                site offers a "paid installer" or a "premium key", it is not ours.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="fake-charges">4. Charges that claim to be ours</h2>
            <p>
                We do not use a payment processor, do not take payments in Discord, Roblox or any game, and do not
                sell access to the radar or to a seat on the scope. If someone asks you for money claiming to
                represent ATC24 Radar or ATASOFT, do not pay them; tell us in the
                <a href="<?= atasoft_refund_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>
                with screenshots and the account or website involved. We will review the report and may report
                impersonation to the platform or authority where appropriate. Report a suspected fraud to your bank
                or payment provider as well; we cannot reverse a payment we never processed.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="donations">5. Donations</h2>
            <p>
                The Service does not solicit or accept donations, tips or gifts through the site, the desktop app
                or the API. If we ever introduce a voluntary contribution option, this policy and the
                <a href="/privacy">Privacy Policy</a> will be updated before it starts, and any contribution will be
                voluntary, separate from access to the Service and never a condition for using it.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="consumer">6. Mandatory consumer rights</h2>
            <p>
                Nothing in this policy limits a right you have under mandatory consumer law in your country of
                residence. Because the Service is provided free of charge, no sale of goods or paid service occurs
                between you and ATASOFT. If a mandatory law gives you a remedy even for a free service, or if a
                payment error is shown to be caused by ATASOFT, we will honour that right. Nothing here excludes
                liability that cannot be excluded by law. See the <a href="/terms#liability">Terms of Service</a> for
                the general liability terms.
            </p>
            <p>
                If you are a consumer in Türkiye, you may use the consumer arbitration committees and consumer
                courts available under Turkish law. If you are a consumer in the EU or the UK, your local mandatory
                rights and courts remain available to you. If you are in California, nothing here limits a
                non-waivable statutory right.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="gpl">7. GPL-3.0 software</h2>
            <p>
                The source code is free software under GPL-3.0 and is provided with no warranty, as the licence
                states. You may copy, modify and redistribute it under the licence; you cannot buy a "licence key"
                from us because no paid licence exists. Paid access offered by a third party in the name of this
                project is not authorised by ATASOFT. The <a href="/intellectual-property-policy">Intellectual
                Property Policy</a> explains the licence in more detail.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">8. Changes and contact</h2>
            <p>
                We may update this policy if the Service or the law changes. The revision code and effective date
                at the top identify the current version. If a paid feature were ever introduced, we would update
                this policy and the Terms before it launched; it would not apply retroactively to a free period.
            </p>
            <p>
                Questions about this policy go to the operator in the
                <a href="<?= atasoft_refund_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
                For suspected fraud or abuse, follow the <a href="/reporting-policy">Reporting Policy</a>.
            </p>
            <div class="doc-callout">
                <p>
                    <strong>Not legal advice.</strong> This page states the Service's pricing and refund practice.
                    It is not a substitute for advice from a qualified lawyer in your jurisdiction.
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
