<?php
declare(strict_types=1);

/**
 * ATASOFT v8.7.7 - the public front page at "/".
 *
 * Until this release a visitor without a session was redirected straight from
 * "/" to /login. A search engine therefore never saw the front page: the root
 * answered 302, and the only indexable URL was the sign-in form. This file is
 * what "/" now renders for a visitor without a session, so the root URL is a
 * real 200 page with a title, a description, one H1, links to every public
 * page and structured data. The radar itself is unchanged and still behind the
 * Discord wall: index.php exits here only when atasoft_auth_current() is null.
 *
 * The page reads no feed and starts no session work beyond the guard check in
 * index.php: it is static text plus the shared public shell.
 */

require_once __DIR__ . '/public-shell.php';
require_once __DIR__ . '/version.php';

$landingOrigin = atasoft_public_origin();
$landingTitle = 'ATC24 Radar | Live ATC & Flight Tracking for Roblox';
$landingDescription = 'Live ATC radar for Roblox PTFS and ATC24. Track aircraft, active controllers, ATIS reports and flight plans on one free scope, with no install needed.';
$landingCanonical = $landingOrigin . '/';
$landingImage = $landingOrigin . '/public/assets/apple-touch-icon.png';
$landingSchema = [
    '@context' => 'https://schema.org',
    '@graph' => [
        [
            '@type' => 'Organization',
            '@id' => $landingOrigin . '/#organization',
            'name' => 'ATASOFT',
            'url' => $landingOrigin . '/',
            'logo' => [
                '@type' => 'ImageObject',
                'url' => $landingImage,
                'width' => 180,
                'height' => 180,
            ],
        ],
        [
            '@type' => 'WebSite',
            '@id' => $landingOrigin . '/#website',
            'url' => $landingCanonical,
            'name' => 'ATC24 Radar',
            'alternateName' => 'ATASOFT ATC24 Radar',
            'description' => $landingDescription,
            'inLanguage' => 'en',
            'publisher' => ['@id' => $landingOrigin . '/#organization'],
        ],
        [
            '@type' => 'WebPage',
            '@id' => $landingCanonical . '#webpage',
            'url' => $landingCanonical,
            'name' => $landingTitle,
            'description' => $landingDescription,
            'isPartOf' => ['@id' => $landingOrigin . '/#website'],
            'about' => ['@id' => $landingOrigin . '/#app'],
            'inLanguage' => 'en',
        ],
        [
            '@type' => 'SoftwareApplication',
            '@id' => $landingOrigin . '/#app',
            'name' => 'ATC24 Radar',
            'alternateName' => 'ATASOFT ATC24 Radar',
            'url' => $landingCanonical,
            'description' => $landingDescription,
            'applicationCategory' => 'GameApplication',
            'operatingSystem' => 'Web, Windows 10, Windows 11',
            'isAccessibleForFree' => true,
            'offers' => [
                '@type' => 'Offer',
                'price' => '0',
                'priceCurrency' => 'USD',
            ],
            'featureList' => [
                'Live Roblox PTFS and ATC24 traffic',
                'Active ATC positions and sector boundaries',
                'Published ATIS reports on one board',
                'Flight strips and flight plans',
                'Recorded flight replay',
                'Native Windows desktop app',
            ],
            'publisher' => ['@id' => $landingOrigin . '/#organization'],
            'inLanguage' => 'en',
        ],
        [
            '@type' => 'FAQPage',
            '@id' => $landingCanonical . '#faq',
            'mainEntity' => [
                [
                    '@type' => 'Question',
                    'name' => 'Is ATC24 Radar free?',
                    'acceptedAnswer' => [
                        '@type' => 'Answer',
                        'text' => 'Yes. ATC24 Radar is free to use and its source is published under GPL-3.0. There is no paid tier and no advert.',
                    ],
                ],
                [
                    '@type' => 'Question',
                    'name' => 'Do I need a Roblox account to use ATC24 Radar?',
                    'acceptedAnswer' => [
                        '@type' => 'Answer',
                        'text' => 'You sign in with Discord. Bloxlink links your Roblox account to Discord, and the radar reads the linked Roblox name. Roblox sign-in is not used.',
                    ],
                ],
                [
                    '@type' => 'Question',
                    'name' => 'Which network does ATC24 Radar cover?',
                    'acceptedAnswer' => [
                        '@type' => 'Answer',
                        'text' => 'ATC24 Radar covers Roblox Pilot Training Flight Simulator and ATC24. The station selector lists 20 airports, and the radar follows the live traffic, ATC positions and ATIS reports for them.',
                    ],
                ],
                [
                    '@type' => 'Question',
                    'name' => 'Can I look at ATC24 Radar without an account?',
                    'acceptedAnswer' => [
                        '@type' => 'Answer',
                        'text' => 'Yes. The ATIS board, the pilot board, the guide, the docs, the API documentation, the status page and the download page are public. Only the radar scope needs a Discord account.',
                    ],
                ],
            ],
        ],
    ],
];
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
    <title><?= htmlspecialchars($landingTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></title>
    <meta name="description" content="<?= htmlspecialchars($landingDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="author" content="ATASOFT" />
    <meta name="application-name" content="ATC24 Radar" />
    <meta name="theme-color" content="#060814" />
    <link rel="canonical" href="<?= htmlspecialchars($landingCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <link rel="alternate" hreflang="en" href="<?= htmlspecialchars($landingCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <link rel="alternate" hreflang="x-default" href="<?= htmlspecialchars($landingCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />

    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ATC24 Radar" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="<?= htmlspecialchars($landingTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:description" content="<?= htmlspecialchars($landingDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:url" content="<?= htmlspecialchars($landingCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image" content="<?= htmlspecialchars($landingImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image:width" content="180" />
    <meta property="og:image:height" content="180" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="ATASOFT ATC24 Radar icon" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="<?= htmlspecialchars($landingTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:description" content="<?= htmlspecialchars($landingDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image" content="<?= htmlspecialchars($landingImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image:alt" content="ATASOFT ATC24 Radar icon" />
    <script type="application/ld+json" nonce="<?= htmlspecialchars(atasoft_csp_nonce(), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"><?= json_encode($landingSchema, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>

    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=<?= rawurlencode(ATASOFT_VERSION) ?>" />
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=<?= rawurlencode(ATASOFT_VERSION) ?>" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=<?= rawurlencode(ATASOFT_VERSION) ?>" />
    <?php require __DIR__ . '/fonts.php'; ?>
    <!-- ATASOFT v8.7.7: the front page is a console surface, so it shares the
         gold radar skin with the sign-in page instead of the paper sheet. -->
    <link rel="stylesheet" href="public/style-console.css?v=<?= @filemtime(__DIR__ . '/../public/style-console.css') ?: time() ?>">
</head>

<body class="console-body console-home">
<?php atasoft_console_header('home'); ?>

<main class="public-main" id="public-content">
    <section class="public-hero">
        <div>
            <p class="public-kicker">ATASOFT / Live network radar</p>
            <h1>Live ATC radar for <em>Roblox PTFS / ATC24</em>.</h1>
            <p class="public-hero__lede">
                ATC24 Radar puts aircraft, active controllers, ATIS reports and flight plans on one
                tactical scope. It is a free browser radar for Roblox Pilot Training Flight Simulator
                and ATC24, built by ATASOFT for the people who work the positions.
            </p>
            <div class="public-actions">
                <a class="public-button" href="/login">SIGN IN WITH DISCORD <span aria-hidden="true">&rarr;</span></a>
                <a class="public-button public-button--quiet" href="/atis">OPEN THE ATIS BOARD</a>
                <a class="public-button public-button--quiet" href="/download">WINDOWS APP</a>
            </div>
        </div>
        <aside class="public-panel" aria-label="Radar facts">
            <p class="public-panel__label">The scope at a glance</p>
            <dl class="public-stats">
                <div><dt>Network</dt><dd>PTFS / ATC24</dd></div>
                <div><dt>Airports</dt><dd>20 stations</dd></div>
                <div><dt>Sign-in</dt><dd>Discord</dd></div>
                <div><dt>Cost</dt><dd>Free</dd></div>
            </dl>
        </aside>
    </section>

    <section class="public-section" id="scope">
        <div class="public-section__aside">
            <span class="public-section__index">01 / SCOPE</span>
            <h2>What the radar shows</h2>
        </div>
        <div class="public-section__content">
            <h2>Traffic, positions and plans on one screen.</h2>
            <p>
                The radar reads the public network feeds used by Roblox PTFS and ATC24. Every aircraft
                gets a data block with its callsign, type, altitude, speed and route. Every online
                controller is placed on the scope, so you can see who already owns a field before you
                claim it. Nothing is typed twice and nothing is guessed.
            </p>
            <div class="public-grid">
                <article class="public-card">
                    <h3>Aircraft and flight strips</h3>
                    <p>Callsign, type, altitude, speed, departure, arrival and a live trail. The strip
                        board carries the clearance, runway, stand and remarks for each flight.</p>
                </article>
                <article class="public-card">
                    <h3>ATC positions</h3>
                    <p>Online controllers and their airports or sectors, drawn on the same map as the
                        traffic. The queue and turn notifications use the same live list.</p>
                </article>
                <article class="public-card">
                    <h3>ATIS board</h3>
                    <p>Every published ATIS report at once, searchable by four-letter airport code and
                        refreshed once a second. The report text stays verbatim.</p>
                </article>
                <article class="public-card">
                    <h3>Flight planner</h3>
                    <p>Build a route from the real Fixes table, read the distance and the heading, and
                        generate the ATC24 Discord flight-plan command.</p>
                </article>
                <article class="public-card">
                    <h3>Replay</h3>
                    <p>Recorded flights open on the same scope. Search a callsign, then scrub or play
                        the track with its original data blocks.</p>
                </article>
                <article class="public-card">
                    <h3>Windows app</h3>
                    <p>The native Windows 10 and 11 client keeps the same scope, boards and planner,
                        with a background updater and a one-file installer.</p>
                </article>
            </div>
        </div>
    </section>

    <section class="public-section" id="access">
        <div class="public-section__aside">
            <span class="public-section__index">02 / ACCESS</span>
            <h2>How to sign in</h2>
        </div>
        <div class="public-section__content">
            <h2>One Discord account opens the scope.</h2>
            <ol>
                <li><strong>Join the ATASOFT Discord server.</strong> The radar checks membership on
                    every sign-in.</li>
                <li><strong>Run /verify.</strong> Bloxlink links your Roblox account to Discord. This is
                    the access gate, and it fills in your ATC24 name automatically.</li>
                <li><strong>Sign in here.</strong> One Discord approval returns you to the page you
                    asked for, with your linked identity already on the scope.</li>
            </ol>
            <p>
                There is no separate radar password and no Roblox sign-in. The radar runs on servers in
                Türkiye, where Roblox is blocked, so Discord carries the account instead.
            </p>
            <p class="public-note">
                New to the scope? The <a href="/guide">guide</a> walks through every panel and button,
                and the <a href="/docs">docs</a> list every endpoint and data shape.
            </p>
            <div class="public-actions">
                <a class="public-button" href="/login">SIGN IN WITH DISCORD <span aria-hidden="true">&rarr;</span></a>
                <a class="public-button public-button--quiet" href="/guide">READ THE GUIDE</a>
            </div>
        </div>
    </section>

    <section class="public-section" id="public-pages">
        <div class="public-section__aside">
            <span class="public-section__index">03 / PUBLIC</span>
            <h2>No account needed</h2>
        </div>
        <div class="public-section__content">
            <h2>No sign-in needed.</h2>
            <p>
                These pages are open to everyone, including search engines. They read the same public
                data as the radar and never ask for a session.
            </p>
            <div class="public-grid">
                <article class="public-card">
                    <h3><a href="/atis">ATIS board</a></h3>
                    <p>Every published report, one second refresh, search by airport code.</p>
                </article>
                <article class="public-card">
                    <h3><a href="/pilot">Pilot board</a></h3>
                    <p>Filed departures and arrivals, ATIS and airport status for each station.</p>
                </article>
                <article class="public-card">
                    <h3><a href="/guide">Guide</a></h3>
                    <p>The user manual: the scope, the boards, the planner, settings and fixes.</p>
                </article>
                <article class="public-card">
                    <h3><a href="/docs">Docs</a></h3>
                    <p>The technical reference: architecture, endpoints, data shapes and checks.</p>
                </article>
                <article class="public-card">
                    <h3><a href="/api">API portal</a></h3>
                    <p>The public API, its documentation, and app registration for developers.</p>
                </article>
                <article class="public-card">
                    <h3><a href="/status">Status</a></h3>
                    <p>The live service record and every past incident.</p>
                </article>
            </div>
        </div>
    </section>

    <section class="public-section" id="desktop">
        <div class="public-section__aside">
            <span class="public-section__index">04 / DESKTOP</span>
            <h2>Windows app</h2>
        </div>
        <div class="public-section__content">
            <h2>The same scope, off the browser.</h2>
            <p>
                ATC24 Radar Desktop is a native Windows 10 and 11 x64 application. It carries the radar,
                the ATIS board, the flight board, the planner and replay in one window, reads the live
                feed on its own worker, and updates itself in the background. The installer, the app,
                the updater and the uninstaller are built and signed together.
            </p>
            <div class="public-actions">
                <a class="public-button" href="/download">DOWNLOAD FOR WINDOWS <span aria-hidden="true">&rarr;</span></a>
                <a class="public-button public-button--quiet" href="/about">ABOUT &amp; CREDITS</a>
            </div>
        </div>
    </section>

    <section class="public-section" id="faq">
        <div class="public-section__aside">
            <span class="public-section__index">05 / FAQ</span>
            <h2>Common questions</h2>
        </div>
        <div class="public-section__content">
            <h2>Before you ask.</h2>
            <h3>Is ATC24 Radar free?</h3>
            <p>Yes. It is free to use, there is no paid tier, and the source is published under GPL-3.0.</p>

            <h3>Do I need a Roblox account?</h3>
            <p>
                No Roblox sign-in is used. Bloxlink links your Roblox account to Discord, and the radar
                reads the linked Roblox name from that link.
            </p>

            <h3>Which airports does it cover?</h3>
            <p>
                The station selector lists the 20 airports of the PTFS / ATC24 network, including IRFD,
                IPPH, ITKO, ILAR and IGAR. Each one has its own charts, ATIS and board.
            </p>

            <h3>Can I use it without an account?</h3>
            <p>
                Yes, for the public pages: the ATIS board, the pilot board, the guide, the docs, the API
                documentation, the status page and the download page. Only the radar scope needs a
                Discord account.
            </p>

            <h3>Does it work on a phone?</h3>
            <p>
                The public boards and the guide work on a phone. The radar scope is built for a desktop
                screen, and the Windows app is the full native client.
            </p>
        </div>
    </section>

    <div class="public-endcap">
        <div>
            <strong>Ready to work a position?</strong>
            <p>Sign in with Discord and the scope opens with your linked ATC24 name.</p>
        </div>
        <a class="public-button" href="/login">OPEN THE RADAR <span aria-hidden="true">&rarr;</span></a>
    </div>
</main>

<?php atasoft_public_footer(); ?>
</body>

</html>
