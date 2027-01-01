<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/public-shell.php';

$config = atasoft_auth_config();
$revision = atasoft_auth_consent_version();
$version = atasoft_version();
$invite = (string) $config['discord_invite'];

function atasoft_ip_e(string $value): string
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
    <meta name="description" content="ATC24 Radar Intellectual Property Policy for 2027: the GPL-3.0 source licence, ATASOFT branding, third-party credits, user content and copyright complaint process." />
    <?php atasoft_public_meta('/intellectual-property-policy', 'ATC24 Radar Intellectual Property Policy | GPL-3.0, Brand and Notices', 'ATC24 Radar Intellectual Property Policy for 2027: the GPL-3.0 source licence, ATASOFT branding, third-party credits, user content and copyright complaint process.'); ?>
    <title>ATC24 Radar Intellectual Property Policy | GPL-3.0, Brand and Notices</title>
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
            <a href="/intellectual-property-policy" aria-current="page">IP policy</a>
            <a href="/status">Status</a>
            <a href="/login">Sign in</a>
        </nav>
    </header>

    <main class="doc-main">
        <p class="doc-kicker">ATC24 Radar · Intellectual Property Policy</p>
        <h1>Intellectual Property Policy</h1>
        <p class="doc-meta">
            Revision <code><?= atasoft_ip_e($revision) ?></code> · Effective 1 January 2027 · Applies to
            ATC24 Radar v<?= atasoft_ip_e($version) ?>
        </p>

        <div class="doc-facts">
            <div class="doc-fact">
                <span>Operator</span>
                <strong>ATASOFT</strong>
            </div>
            <div class="doc-fact">
                <span>Source licence</span>
                <strong>GPL-3.0</strong>
            </div>
            <div class="doc-fact">
                <span>Branding</span>
                <strong>Reserved</strong>
            </div>
            <div class="doc-fact">
                <span>Affiliation</span>
                <strong>None with PTFS / ATC24</strong>
            </div>
        </div>

        <div class="doc-summary">
            <strong>The short version</strong>
            <p>
                ATC24 Radar is an independent, open-source project. Its source code is published under the GNU
                General Public License v3.0. That licence does not cover the ATASOFT name, logo or visual branding.
                The project is not affiliated with Roblox, PTFS, ATC24, Discord or Bloxlink. Simulator data and
                third-party artwork belong to their sources; credits are listed on the <a href="/about">About &amp;
                credits</a> page and in <code>ATTRIBUTION.md</code>. If you believe content here infringes your
                rights, tell us in Discord so we can review and remove it.
            </p>
        </div>

        <p class="doc-pills" aria-label="Key points">
            <span class="doc-pill">Code: GPL-3.0</span>
            <span class="doc-pill">Branding reserved</span>
            <span class="doc-pill">Independent project</span>
            <span class="doc-pill">Credits respected</span>
            <span class="doc-pill">Notice and takedown</span>
        </p>

        <nav class="doc-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>
                <li><a href="#scope">Scope</a></li>
                <li><a href="#source">Source code and GPL-3.0</a></li>
                <li><a href="#brand">ATASOFT name and branding</a></li>
                <li><a href="#third-party">Third-party content and data</a></li>
                <li><a href="#user-content">User content</a></li>
                <li><a href="#complaints">Copyright complaints</a></li>
                <li><a href="#trademarks">Trademarks and false affiliation</a></li>
                <li><a href="#changes">Changes and contact</a></li>
            </ol>
        </nav>

        <section class="doc-section">
            <h2 id="scope">1. Scope</h2>
            <p>
                This Intellectual Property Policy explains the ownership and licence terms of the software, text,
                artwork, data and branding that make up <strong>atc24radar.atasoft.xyz</strong>, the Windows desktop
                app and the developer API (together, the "Service"). It is part of the <a href="/terms">Terms of
                Service</a> and should be read with the <a href="/reporting-policy">Reporting Policy</a>.
            </p>
            <p>
                The Service is operated by ATASOFT as an independent project. It is not affiliated with, endorsed
                by, sponsored by or officially connected to Roblox, PTFS, ATC24, Discord, Bloxlink or AWDEV. The
                names, logos and marks of those parties belong to their owners and are used only to describe the
                Simulator, the feeds or the services involved.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="source">2. Source code and GPL-3.0</h2>
            <p>
                The Service's source code is free software licensed under the <strong>GNU General Public License,
                version 3 (GPL-3.0)</strong>. The complete source is published in the
                <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">ATASOFT
                repository</a>, and the licence text is in <code>LICENSE</code>. Under GPL-3.0 you may run, study,
                copy, modify and redistribute the code, provided that you:
            </p>
            <ul>
                <li>keep the copyright notices, the licence text and the attribution notices intact;</li>
                <li>provide the corresponding source code for any copy or modified version you distribute, under GPL-3.0;</li>
                <li>do not add restrictions that limit the rights the licence grants, and do not use technical measures to prevent others from exercising them;</li>
                <li>do not imply that a modified version is endorsed by ATASOFT or by the original authors; and</li>
                <li>accept that the code comes with no warranty, as GPL-3.0 states.</li>
            </ul>
            <p>
                GPL-3.0 includes a patent grant for contributors. It does not grant any right to use the ATASOFT
                name, logo or trade dress, and it does not cover third-party content identified in section 4.
                Forks and hosted copies must keep the licence notices and should link to the original repository.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="brand">3. ATASOFT name and branding</h2>
            <p>
                The <strong>ATASOFT</strong> name, the ATC24 Radar name and logo, the gold radar visual design, the
                site's layout, the policy texts and other branding are not licensed under GPL-3.0 and remain the
                property of ATASOFT or their respective owners. You may refer to the project by name for accurate,
                nominative purposes (for example, in a review or a list of compatible tools), but you may not:
            </p>
            <ul>
                <li>use the ATASOFT or ATC24 Radar logo or name as the name of your own product, server or service;</li>
                <li>suggest that your fork, website, API client or community is operated by, sponsored by or endorsed by ATASOFT, PTFS, ATC24 or Roblox; or</li>
                <li>copy the site's distinctive look in a way that confuses users about who operates it.</li>
            </ul>
            <p>
                A fork may keep the historical credit "based on ATC24 Radar by ATASOFT" and must state that it is
                an independent modified version. It must not use the ATASOFT branding as its own.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="third-party">4. Third-party content and data</h2>
            <p>
                The Service depends on public data and third-party works. We do not claim ownership of them; they
                remain subject to their own licences, terms and notices:
            </p>
            <ul>
                <li><strong>t-arpin / atc24radar</strong> (GPL-3.0): the functional base this project is derived from — ATC24 polling, radar renderer, ground view, split view, aircraft drawings, labels, measuring tool and chart overlays. That project also credits Tristan3D3.</li>
                <li><strong>ATC24 live feed and public controller roster</strong> (24data.ptfs.app): simulator traffic, aircraft, controller, ATIS and flight-plan data, used to operate the community radar. The feed is not an official ATASOFT feed and PTFS/ATC24 does not sponsor this project.</li>
                <li><strong>AWDEV</strong> (ws.awdevsoftware.org): the published ATIS list. Report text is shown verbatim and credited on the <a href="/about">About</a> page.</li>
                <li><strong>Discord, Roblox, Bloxlink and Cloudflare</strong>: sign-in, linking, profile data and infrastructure; their own terms and policies apply.</li>
                <li><strong>RexKramer1 / AircraftShapesSVG</strong> (GPL-3.0): the top-view aircraft drawings used on the scope.</li>
                <li><strong>Treelon / ptfs-charts</strong> (CC BY-SA 4.0): the source artwork for the rebuilt IPPH ground and runway charts. Those three SVG files stay CC BY-SA 4.0 and keep their attribution notice; the licence is one-way compatible with GPL-3.0.</li>
                <li><strong>IBM Plex Sans and Mono</strong> (SIL Open Font License 1.1): typefaces loaded from Google Fonts.</li>
                <li><strong>Wikimedia</strong>: aircraft photographs and article summaries shown in aircraft panels, under their own licences.</li>
                <li><strong>Airlines, aircraft manufacturers, airports and their logos or names</strong>: trademarks of their respective owners, shown for identification only.</li>
            </ul>
            <p>
                The full credit list and licence notes are on the <a href="/about">About &amp; credits</a> page and in
                <a href="https://github.com/atasoftofficial/atc24radar/blob/main/ATTRIBUTION.md" target="_blank" rel="noopener">ATTRIBUTION.md</a>.
                If a credit is missing or wrong, tell us in Discord and we will correct it.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="user-content">5. User content</h2>
            <p>
                You keep ownership of the content you submit: chat messages, callsigns, queue observations,
                flight-board annotations, feedback and any other material ("User Content"). By
                posting it, you grant ATASOFT a worldwide, non-exclusive, royalty-free licence to host, store,
                reproduce, display, format, moderate and delete it solely to operate, protect and improve the
                Service.
            </p>
            <ul>
                <li>The licence ends when the content is deleted or its retention period expires, except for copies in backups, moderation records or legal holds.</li>
                <li>Chat messages are deleted after 24 hours; flight-board annotations after 12 hours. Replay samples are simulator traffic records handled under the Privacy Policy; they are kept for 24 hours at full resolution and samples older than 24 hours are removed automatically. A valid deletion request removes samples that carry your linked Roblox pilot name.</li>
                <li>You confirm that you have the rights needed to post your content and that it does not infringe anyone's copyright, trademark, privacy or other rights.</li>
                <li>If you send feedback or a suggestion, we may use it without obligation or compensation.</li>
                <li>Nothing in this policy transfers ownership of your Account or your User Content to ATASOFT.</li>
            </ul>
        </section>

        <section class="doc-section">
            <h2 id="complaints">6. Copyright complaints</h2>
            <p>
                If you believe content on the Service infringes your copyright, send a notice to the operator in
                the <a href="<?= atasoft_ip_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>
                and ask for the current email or written channel for a formal notice. We accept notices under the
                applicable law, including the Turkish Law on Intellectual and Artistic Works (FSEK) notice-and-
                takedown process, the US Digital Millennium Copyright Act (17 U.S.C. § 512) and the EU/UK
                equivalents.
            </p>
            <p>A complete copyright notice should include:</p>
            <ul>
                <li>your physical or electronic signature, and your name and contact details;</li>
                <li>identification of the copyrighted work or works you say are infringed;</li>
                <li>the exact URL, callsign, message or other location of the material on the Service, with enough detail for us to find it;</li>
                <li>a statement that you have a good-faith belief that the use is not authorised by the copyright owner, its agent or the law;</li>
                <li>a statement, under penalty of perjury where the law requires it, that the information in the notice is accurate and that you are the owner or authorised to act for the owner; and</li>
                <li>if the notice concerns a user's content, enough information for us to identify the account involved.</li>
            </ul>
            <p>
                We review complete notices promptly. We may remove or disable the material, notify the affected
                member, ask for a counter-notice and restore the material if a valid counter-notice is received,
                unless a court order says otherwise. We may terminate the accounts of repeat infringers. Knowingly
                false notices can create liability for the sender; we may forward a notice to the affected member
                or to the relevant authority. Do not post personal data in a public channel.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="trademarks">7. Trademarks and false affiliation</h2>
            <p>
                We do not authorise anyone to use the ATASOFT or ATC24 Radar name, logo or domain in a way that
                suggests an official connection with ATASOFT, Roblox, PTFS, ATC24, Discord or any airline or
                aviation authority. Unauthorised copies, paid clones, phishing pages or domains that impersonate the
                Service should be reported in the <a href="/reporting-policy">Reporting Policy</a> process. We may
                report impersonation to the hosting provider, the registrar, Discord or Roblox, or the competent
                authority.
            </p>
        </section>

        <section class="doc-section">
            <h2 id="changes">8. Changes and contact</h2>
            <p>
                We may update this policy when the Service, its licences or the law change. The revision code and
                effective date at the top identify the current version. A material change is reflected in the
                consent gate for the Terms and Privacy Policy when required. Continued use after a change means
                you accept the updated policy.
            </p>
            <p>
                Questions, corrections and notices go to the operator in the
                <a href="<?= atasoft_ip_e($invite) ?>" target="_blank" rel="noopener">ATASOFT Discord server</a>.
            </p>
            <div class="doc-callout">
                <p>
                    <strong>Not legal advice.</strong> This page describes how this project handles intellectual
                    property. It is not a substitute for advice from a qualified lawyer in your jurisdiction.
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
