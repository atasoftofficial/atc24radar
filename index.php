<?php
// ATASOFT: /replay.php is a shareable page. A guest opening a shared replay
// link must not be sent to the Discord login wall; the page still loads the
// auth layer so a signed-in controller keeps every live feature. Recording,
// archive browsing and the rest of the account APIs keep their own guards.
$atasoftReplayPage = defined('ATASOFT_REPLAY_PAGE') && ATASOFT_REPLAY_PAGE;
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/icons.php';
$atasoftAuth = atasoft_auth_current();
if ($atasoftReplayPage) {
    $atasoftUser = $atasoftAuth['user'] ?? [];
} elseif ($atasoftAuth === null) {
    // ATASOFT v8.7.7: "\/" is the public front page for a visitor without a
    // session, so search engines get a real 200 page at the root instead of a
    // 302 to the sign-in form. The radar below is still signed-in only: a
    // session keeps every check in atasoft_auth_require_page(), and this branch
    // ends before any radar markup or data is sent.
    require __DIR__ . '/inc/public-landing.php';
    exit;
} else {
    $atasoftUser = atasoft_auth_require_page()['user'];
}
$atasoftGuest = $atasoftAuth === null;
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/update-guard.php';

$seoOrigin = rtrim((string) (atasoft_auth_config()['app_origin'] ?? 'https://atc24radar.atasoft.xyz'), '/');
$seoTitle = 'ATC24 Radar | Live ATC & Flight Tracking for Roblox';
$seoDescription = 'ATC24 Radar by ATASOFT is a live radar client for Roblox PTFS and ATC24. Track flights, active ATC positions, sectors and queue status in one tactical display.';
$seoCanonical = $seoOrigin . '/';
$seoImage = $seoOrigin . '/public/assets/apple-touch-icon.png';
$seoSchema = [
    '@context' => 'https://schema.org',
    '@graph' => [
        [
            '@type' => 'Organization',
            '@id' => $seoOrigin . '/#organization',
            'name' => 'ATASOFT',
            'url' => $seoOrigin . '/',
            'logo' => [
                '@type' => 'ImageObject',
                'url' => $seoImage,
                'width' => 180,
                'height' => 180,
            ],
        ],
        [
            '@type' => 'WebSite',
            '@id' => $seoOrigin . '/#website',
            'url' => $seoOrigin . '/',
            'name' => 'ATASOFT ATC24 Radar',
            'alternateName' => 'ATC24 Radar',
            'description' => $seoDescription,
            'inLanguage' => 'en',
            'publisher' => ['@id' => $seoOrigin . '/#organization'],
        ],
        [
            '@type' => 'WebPage',
            '@id' => $seoCanonical . '#webpage',
            'url' => $seoCanonical,
            'name' => $seoTitle,
            'description' => $seoDescription,
            'isPartOf' => ['@id' => $seoOrigin . '/#website'],
            'about' => ['@id' => $seoOrigin . '/#app'],
            'inLanguage' => 'en',
        ],
        [
            '@type' => 'WebApplication',
            '@id' => $seoOrigin . '/#app',
            'name' => 'ATASOFT ATC24 Radar',
            'alternateName' => 'ATC24 Radar',
            'url' => $seoCanonical,
            'description' => $seoDescription,
            'applicationCategory' => 'GameApplication',
            'operatingSystem' => 'Web',
            'browserRequirements' => 'Requires JavaScript, a Discord account and Bloxlink verification.',
            'isAccessibleForFree' => true,
            'offers' => [
                '@type' => 'Offer',
                'price' => '0',
                'priceCurrency' => 'USD',
            ],
            'featureList' => [
                'Live Roblox ATC24 traffic and flight tracking',
                'Active ATC positions and sector boundaries',
                'ATC queue status and turn notifications',
                'Discord and Bloxlink verified community access',
            ],
            'publisher' => ['@id' => $seoOrigin . '/#organization'],
            'inLanguage' => 'en',
        ],
    ],
];
?>
<!doctype html>
<html lang="en"<?= ($atasoftReplayPage || $atasoftGuest) ? ' class="intro-skip"' : '' ?>>

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <!-- This is the signed-in radar. It carries account state, so keep it out of search results. -->
    <meta name="robots" content="noindex, nofollow" />
    <title><?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></title>
    <meta name="description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="author" content="ATASOFT" />
    <meta name="application-name" content="ATC24 Radar" />
    <meta name="theme-color" content="#0a0803" />
    <link rel="canonical" href="<?= htmlspecialchars($seoCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />

    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ATASOFT ATC24 Radar" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="<?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:url" content="<?= htmlspecialchars($seoCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image" content="<?= htmlspecialchars($seoImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image:width" content="180" />
    <meta property="og:image:height" content="180" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="ATASOFT ATC24 Radar icon" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="<?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image" content="<?= htmlspecialchars($seoImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image:alt" content="ATASOFT ATC24 Radar icon" />
    <script type="application/ld+json" nonce="<?= htmlspecialchars(atasoft_csp_nonce(), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"><?= json_encode($seoSchema, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>

    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.2.0.1" />
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=8.2.0.1" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.2.0.1" />

    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <!-- ATASOFT: the intro gate. Inline and before the stylesheets so it runs
         before first paint: a returning visitor gets .intro-skip on <html> and
         the overlay is display:none from the very first frame, with no flash of
         the intro and no layout shift. If storage is unavailable (private mode,
         blocked cookies) the intro simply shows again - see src/introSequence.js. -->
    <script src="public/intro-gate.js?v=<?= @filemtime(__DIR__ . '/public/intro-gate.js') ?: time() ?>"></script>
    <?php require_once __DIR__ . '/inc/asset-version.php'; ?>
    <!-- ATASOFT: one build id for every runtime asset fetch (charts, coast,
         boundaries, rings, logos). src/assetUrl.js appends it as ?v=... so a
         re-uploaded file - the IPPH chart was the reported one - is fetched
         immediately instead of being served from a week-long cache. -->
    <meta name="atasoft-asset-version" content="<?= htmlspecialchars(atasoft_web_asset_version()) ?>">
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style.css?v=<?= @filemtime(__DIR__ . '/public/style.css') ?: time() ?>" <?= atasoft_sri('public/style.css') ?>>
    <!-- ATASOFT: additive sheet for the ATC Sentence Helper (and the Flight
         Planner page). Every rule in it is new or scoped, so nothing the radar
         already draws is affected by loading it. -->
    <link rel="stylesheet" href="public/style-planner.css?v=<?= @filemtime(__DIR__ . '/public/style-planner.css') ?: time() ?>" <?= atasoft_sri('public/style-planner.css') ?>>
    <!-- ATASOFT: the signed-in layer - chat panel. -->
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" <?= atasoft_sri('public/style-auth.css') ?>>
    <!-- ATASOFT v6.1.8: live tiles, Most Tracked, replay player. Kept in their
         own sheet so the console's main theme stays untouched. -->
    <link rel="stylesheet" href="public/style-status.css?v=<?= @filemtime(__DIR__ . '/public/style-status.css') ?: time() ?>" <?= atasoft_sri('public/style-status.css') ?>>
    <!-- ATASOFT v8.1: gold / gold-transparent surfaces and the single-colour
         brand mark. Additive only; the three base sheets keep every default. -->
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" <?= atasoft_sri('public/style-gold.css') ?>>
    <!-- ATASOFT v10.0.0: command bar, posture chips and airport overview. Additive only. -->
    <link rel="stylesheet" href="public/style-v10.css?v=<?= @filemtime(__DIR__ . '/public/style-v10.css') ?: time() ?>" <?= atasoft_sri('public/style-v10.css') ?>>
    <link rel="stylesheet" href="public/style-v101.css?v=<?= @filemtime(__DIR__ . '/public/style-v101.css') ?: time() ?>" <?= atasoft_sri('public/style-v101.css') ?>>

    <!-- ATASOFT: the account this page is rendered for. The Discord/Bloxlink/
         Roblox link is resolved on the server before any HTML is sent; the page
         receives only the public profile and the session's CSRF token. -->
    <?php
    $atasoftClaims = $atasoftAuth ? atasoft_auth_claims_for_user($atasoftUser) : [];
    $atasoftCsrf = $atasoftAuth ? atasoft_auth_csrf($atasoftAuth) : '';
    $atasoftSessionPayload = [
        'id' => $atasoftAuth ? (int) $atasoftUser['id'] : 0,
        'csrf' => $atasoftCsrf,
        'guest' => $atasoftGuest,
        'replay_page' => $atasoftReplayPage,
        'username' => $atasoftAuth ? (string) $atasoftUser['username'] : '',
        'global_name' => (string) ($atasoftUser['global_name'] ?? ''),
        'avatar_url' => (string) ($atasoftUser['avatar_url'] ?? ''),
        'roblox_id' => (string) ($atasoftUser['roblox_id'] ?? ''),
        'roblox_name' => (string) ($atasoftUser['roblox_name'] ?? ''),
        'roblox_display_name' => (string) ($atasoftUser['roblox_display_name'] ?? ''),
        'verification_state' => (string) ($atasoftUser['verification_state'] ?? 'pending'),
        'positions' => $atasoftClaims,
        'can_send' => count($atasoftClaims) > 0,
        'groups' => $atasoftAuth ? atasoft_auth_chat_groups($atasoftUser) : [],
        'session_expires_at' => (int) ($atasoftAuth['session']['expires_at'] ?? 0),
        'discord_invite' => (string) atasoft_auth_config()['discord_invite'],
    ];
    $atasoftBootstrap = [
        'session' => $atasoftSessionPayload,
        'csrf' => $atasoftCsrf,
        'api_base' => '',
        'api_host' => null,
        'replay_page' => $atasoftReplayPage,
    ];
    ?>
    <script type="application/json" id="atasoft-bootstrap"><?= json_encode($atasoftBootstrap, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
    <script src="public/radar-bootstrap.js?v=<?= @filemtime(__DIR__ . '/public/radar-bootstrap.js') ?: time() ?>"></script>
    <script type="module" src="src/main.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/main.js') ?>></script>
    <!-- ATASOFT v6.1.8: Most Tracked, live status tiles and the replay panel.
         A separate module that reads the scope through window.ATC24RadarBridge
         (see main.js), so it cannot hold up or break the radar's bootstrap. -->
    <script type="module" src="src/radarExtras.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/radarExtras.js') ?>></script>
    <script type="module" src="src/opsPanel.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/opsPanel.js') ?>></script>
    <!-- ATASOFT v8.8.0: Radar Tools. Same bridge and API as the Windows app;
         loaded as its own module so a tools failure cannot stop the radar. -->
    <script type="module" src="src/toolsPanel.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/toolsPanel.js') ?>></script>
    <!-- Separate module on purpose: the intro owns its own state and must not
         be able to hold up (or be held up by) the radar's bootstrap. -->
    <script type="module" src="src/introSequence.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/introSequence.js') ?>></script>
    <script src="src/changelog.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" defer <?= atasoft_sri('src/changelog.js') ?>></script>
    <link rel="stylesheet" href="public/style-ops.css?v=<?= @filemtime(__DIR__ . '/public/style-ops.css') ?: time() ?>" <?= atasoft_sri('public/style-ops.css') ?>>
    <link rel="stylesheet" href="public/style-v10-redesign.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-redesign.css') ?: time() ?>" <?= atasoft_sri('public/style-v10-redesign.css') ?>>
    <link rel="stylesheet" href="public/notepad-v10.css?v=<?= @filemtime(__DIR__ . '/public/notepad-v10.css') ?: time() ?>" <?= atasoft_sri('public/notepad-v10.css') ?>>
    <script type="module" src="src/notepad.js?v=<?= htmlspecialchars(atasoft_web_asset_version()) ?>" <?= atasoft_sri('src/notepad.js') ?>></script>
    <?php require_once __DIR__ . '/inc/seasonal.php'; echo atasoft_seasonal_head(); ?>
    <link rel="stylesheet" href="public/style-v10-pages.css">
</head>

<body<?= $atasoftGuest ? ' class="atasoft-guest"' : '' ?>>
    <!-- ATASOFT: first-visit intro sequence.

         Two flat screens over one static radar scope - sweep, rings, blips -
         shown BEFORE the map is looked at:
           welcome  ->  thank you  ->  the radar itself.

         Rules this obeys:
           * it is not a modal trap: Skip (bottom right) or Escape leaves at
             any point, and every screen has its own visible action;
           * it is shown once per browser. The tiny script in <head> reads
             localStorage['atasoft_intro_seen'] BEFORE first paint and adds
             .intro-skip to <html>, so a returning visitor never sees a frame
             of it. Append ?intro=1 to the URL to replay it;
           * nothing here touches the radar: main.js boots behind the overlay
             exactly as before, and dismissing only hides a fixed layer;
           * it uses the same flat palette as the rest of the console - no
             gradient, no glow. The sweep line and blips ARE the animation.

         Markup only: the behaviour (step order, focus, the stored flag) lives
         in src/introSequence.js. Without that module the overlay stays on the
         welcome screen with a working Continue-less Skip - which is why the
         skip button is a plain <button>, not something JS has to build. -->
    <div id="intro-sequence" class="intro" role="dialog" aria-modal="true" aria-labelledby="intro-welcome-title">
        <div class="intro-scope" aria-hidden="true">
            <svg viewBox="0 0 360 360" focusable="false">
                <!-- The scope powers up as one piece: the tick ring and the
                     rings are drawn in, then the sweep starts and the blips
                     begin to beat. Every delay is a CSS animation-delay, so the
                     whole sequence is one paint. -->
                <circle class="intro-tick-ring" cx="180" cy="180" r="176" />
                <circle class="intro-ring" cx="180" cy="180" r="170" />
                <circle class="intro-ring" cx="180" cy="180" r="158" />
                <circle class="intro-ring" cx="180" cy="180" r="118" />
                <circle class="intro-ring" cx="180" cy="180" r="78" />
                <circle class="intro-ring intro-ring-major" cx="180" cy="180" r="38" />
                <line class="intro-axis" x1="8" y1="180" x2="352" y2="180" />
                <line class="intro-axis" x1="180" y1="8" x2="180" y2="352" />
                <g class="intro-sweep">
                    <line class="intro-sweep-trail" x1="180" y1="180" x2="96" y2="30" />
                    <line class="intro-sweep-trail" x1="180" y1="180" x2="126" y2="18" />
                    <line class="intro-sweep-line" x1="180" y1="180" x2="180" y2="14" />
                </g>
                <!-- Four targets: a lit blip and the ripple it leaves behind,
                     each pair on its own delay so the scope is not blinking in
                     unison. -->
                <circle class="intro-blip-ping" cx="246" cy="96" r="3.5" style="animation-delay: 0s;" />
                <circle class="intro-blip" cx="246" cy="96" r="3.5" style="animation-delay: 0s;" />
                <circle class="intro-blip-ping" cx="112" cy="124" r="2.6" style="animation-delay: 0.9s;" />
                <circle class="intro-blip" cx="112" cy="124" r="2.6" style="animation-delay: 0.9s;" />
                <circle class="intro-blip-ping" cx="222" cy="232" r="3" style="animation-delay: 1.6s;" />
                <circle class="intro-blip" cx="222" cy="232" r="3" style="animation-delay: 1.6s;" />
                <circle class="intro-blip-ping" cx="146" cy="256" r="2.4" style="animation-delay: 2.4s;" />
                <circle class="intro-blip" cx="146" cy="256" r="2.4" style="animation-delay: 2.4s;" />
                <circle class="intro-reticle" cx="180" cy="180" r="2.6" />
                <!-- Two readouts, in the data face, bottom-left of the scope. -->
                <text class="intro-scope-readout" x="14" y="322">SWEEP 7.0 S</text>
                <text class="intro-scope-readout" x="14" y="338">RNG 1-20 NM</text>
            </svg>
        </div>

        <div class="intro-body">
            <p class="intro-kicker">PTFS / ATC24 &middot; COMMUNITY RADAR</p>

            <section class="intro-step is-active" data-intro-step="welcome">
                <!-- The title is split into words so the line can rise in
                     word by word (--i is the stagger index). It stays one
                     heading for assistive tech: the words are inline spans with
                     real spaces between them. -->
                <h1 id="intro-welcome-title" class="intro-title">
                    <span class="intro-word" style="--i: 0;">Welcome</span>
                    <span class="intro-word" style="--i: 1;">to</span>
                    <span class="intro-word" style="--i: 2;">ATC24</span>
                    <span class="intro-word" style="--i: 3;">Radar</span>
                </h1>
                <span class="intro-rule" aria-hidden="true"></span>
                <p class="intro-by">By ATASOFT</p>
                <p class="intro-lead">
                    A free browser radar for PTFS / ATC24 controllers.
                    Sign in with Discord. Your Roblox name and position are linked automatically.
                </p>
                <button type="button" class="intro-action" data-intro-next>Continue</button>
            </section>


            <section class="intro-step" data-intro-step="thanks">
                <h2 id="intro-thanks-title" class="intro-title">Thank you</h2>
                <span class="intro-rule" aria-hidden="true"></span>
                <p class="intro-lead">The scope is online. Clear skies.</p>
                <button type="button" class="intro-action" data-intro-next>Enter the scope</button>
            </section>
        </div>

        <!-- Which of the three screens is up. Decorative, and the only thing
             that survives a reduced-motion setting: the bar is not animated,
             it is just filled. -->
        <div class="intro-progress" aria-hidden="true">
            <span class="intro-progress-seg is-on"></span>
                        <span class="intro-progress-seg"></span>
        </div>

        <button type="button" class="intro-skip-link" data-intro-skip>Skip intro</button>
    </div>

    <!-- ATASOFT v6.1.8: the brand mark, centred just above the top bar (the bar
         itself is fixed-height and full of controller buttons, so the logo gets
         its own strip rather than stealing a breakpoint from them). -->
    <!-- ATASOFT v10.0.0: one shell owns the centred brand, the live counters
         under it and the fold-out command bar. The toggle folds the bar away
         (state kept in localStorage) so the scope gets the whole window. -->
    <div id="top-shell">
        <button id="top-menu-toggle" type="button" aria-controls="top-bar" aria-expanded="true"
            aria-label="Hide the command bar">▾</button>
        <!-- Turn 25: ONE command bar. The brand and the live counters live inside
             #top-bar as its first item; there is no separate brand strip and no
             second toolbar row. The fold toggle stays outside the bar so it can
             reopen a folded bar. -->
        <div id="top-bar">
        <div id="top-brand">
            <a id="top-logo" href="/" aria-label="ATC24 Radar by ATASOFT">
                <!-- ATASOFT: the original radar + ATC24 | Radar wordmark, not an
                     emoji or a recoloured glyph. The asset is transparent and keeps
                     its own navy badge so it reads on both gold and dark surfaces. -->
                <img src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div id="top-counters" role="status" aria-label="Live network counters">
                <span class="top-counter" id="counter-aircraft-chip" tabindex="0">
                    <span class="top-counter-glyph" aria-hidden="true"><?= atasoft_icon('plane', 16) ?></span><strong id="counter-aircraft">0</strong>
                </span>
                <span class="top-counter" id="counter-controllers-chip" tabindex="0"
                    data-tip="Online controllers from the live ATC24 roster">
                    <span class="top-counter-glyph" aria-hidden="true"><?= atasoft_icon('radio', 16) ?></span><strong id="counter-controllers">0</strong>
                </span>
                <span class="top-counter" id="counter-maintenance-chip" tabindex="0"
                    data-tip="Open maintenance and incident records on the status page">
                    <span class="top-counter-glyph" aria-hidden="true"><?= atasoft_icon('alert', 16) ?></span><strong id="counter-maintenance">0</strong>
                </span>
            </div>
        </div>
        <div class="time-display">
            <button id="time-button" class="menu-button">LOCAL</button>
            <span id="time">Loading ...</span>
        </div>
        <button id="ground-aircraft" class="menu-button">GROUND AIRCRAFT</button>
        <label for="airport-dropdown" class="dropdown-label">STATION SELECT</label>
        <div id="station-icon" class="menu-button tool-icon"><?= atasoft_icon('sliders', 16) ?></div>
        <select id="airport-dropdown" name="airport">
            <option value="IBLT">IBLT</option>
            <option value="IBTH">★IBTH</option>
            <option value="IDCS">IDCS</option>
            <option value="IGAR">IGAR</option>
            <option value="IGRV">★IGRV</option>
            <option value="IHEN">IHEN</option>
            <option value="IIAB">IIAB</option>
            <option value="IJAF">IJAF</option>
            <option value="ILAR">★ILAR</option>
            <option value="ILKL">ILKL</option>
            <option value="IMLR">IMLR</option>
            <option value="IPAP">IPAP</option>
            <option value="IPPH">★IPPH</option>
            <option value="IRFD" selected>★IRFD</option>
            <option value="ISAU">★ISAU</option>
            <option value="ISCM">ISCM</option>
            <option value="ISKP">ISKP</option>
            <option value="ITKO">★ITKO</option>
            <option value="ITRC">ITRC</option>
            <option value="IZOL">★IZOL</option>
        </select>
        <div id="top-posture" title="Staffed positions at the selected station and the current ATIS letter">
            <span id="top-station"><span id="top-station-name">----</span>
                <button id="top-airport-open" type="button" title="Open the airport overview">Airport</button></span>
            <!-- One posture surface: the C/T/G + ATIS badge over the field on the map.
                 This live region keeps the same state readable for screen readers. -->
            <span id="top-posture-summary" class="sr-only" role="status" aria-live="polite"></span>
        </div>
        <button id="ground-button" class="menu-button" title="Open or close the ground split view" aria-pressed="false">GROUND</button>
        <button id="approach-button" class="menu-button">APP Sel</button>
        <button id="all-airports-button" class="menu-button" title="View ground/approach charts for all airports">ALL APT</button>
        <button id="atc-button" class="menu-button" title="View online ATC positions">ONLINE ATCS</button>
        <button id="strips-button" class="menu-button" title="Flight strip board">STRIPS</button>
        <button id="tracked-button" class="menu-button is-active" title="Most tracked aircraft - who is watching what right now">TRACKED</button>
        <button id="replay-button" class="menu-button" title="Replay a recorded flight: search a callsign, then scrub or play it">REPLAY</button>
        <button id="ops-button" class="menu-button" title="Operations assistant - conflicts, sequence, shift handover and training">OPS</button>
        <!-- ATASOFT: the Flight Planner lives on its own page (a real file, no
             router) and shares this app's airport records, Fixes table, live
             feed and ATIS endpoint. Linked rather than rewritten in. -->
        <a id="flight-planner-button" class="menu-button" href="/flight-planner"
            title="Flight planner - build a route from the real Fixes table and generate the ATC24 Discord flight-plan command">FPL</a>
        <a id="pilot-button" class="menu-button" href="/pilot" title="Public pilot board - departures, arrivals, ATIS and airport status">PILOT</a>
        <!-- ATASOFT: the Sky Art Maker. Same idea - a real file, no router - and
             it reads the same live feed; it draws a temporary route from your
             clicks and guides you direct, point to point, along it. -->
        <a id="sky-art-button" class="menu-button" href="/sky-art-maker"
            title="Sky art maker - draw a picture in the sky with a temporary waypoint route and get the live direct heading to each point">SKY ART</a>
        <button id="centre-button" class="menu-button" title="Centre Mode - airspace &amp; routes" style="display:none;">CENTRE</button>
        <button id="hdg-button" class="menu-button" title="Vector to point: select an aircraft, click HDG, then click the map to get the required heading">HDG</button>
        <div style="font-size: 2em; font-weight: 100;">|</div>
        <div id="callsign-search-box" style="display:flex; align-items:center; gap:4px;">
            <input type="text" id="callsign-search" placeholder="Callsign, aircraft, airport or pilot" autocomplete="off"
                title="Search by callsign, aircraft type, departure/arrival airport or pilot name"
                style="background: var(--panel-deep); border: 1px solid var(--border); border-radius: var(--radius-sm);
                color: var(--text); padding: 5px 8px; font-family: var(--font); font-size: 0.85em; width: 190px;">
            <button id="callsign-search-btn" class="menu-button" type="button">FIND</button>
        </div>
        <div style="font-size: 2em; font-weight: 100;">|</div>
        <div id="tools">
            <div id="notepad-icon" class="menu-button tool-icon"><?= atasoft_icon('notepad', 16) ?></div>
            <div id="departures-icon" class="menu-button tool-icon"><?= atasoft_icon('depart', 16) ?></div>
            <div id="arrivals-icon" class="menu-button tool-icon"><?= atasoft_icon('arrive', 16) ?></div>
            <div id="atis-icon" class="menu-button tool-icon"><?= atasoft_icon('atis', 16) ?></div>
            <div id="vector-icon" class="menu-button tool-icon"><?= atasoft_icon('route', 16) ?><span hidden>
                <svg width="16" height="16" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"
                    xmlns:xlink="http://www.w3.org/1999/xlink" aria-hidden="true" role="img"
                    class="iconify iconify--gis" preserveAspectRatio="xMidYMid meet" fill="#000000">
                    <g id="SVGRepo_bgCarrier" stroke-width="0"></g>
                    <g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g>
                    <g id="SVGRepo_iconCarrier">
                        <path
                            d="M33.418 11c-3.497 0-6.672 1.454-8.961 3.781c-2.31 2.281-3.752 5.44-3.752 8.914c0 3.374 1.363 6.446 3.557 8.71L14.016 53.003c-.14-.016-.28-.031-.42-.043c-.332-.046-.662-.094-1.006-.094C5.673 52.867 0 58.54 0 65.457s5.673 12.6 12.59 12.6c6.916 0 12.59-5.683 12.59-12.6c0-3.425-1.397-6.539-3.64-8.816l10.194-20.498c.5.061 1.005.101 1.52.101c1.913 0 3.721-.449 5.344-1.228l.029-.012l37.28 36.684a12.405 12.405 0 0 0-1.087 5.037c0 6.916 5.674 12.59 12.59 12.59c5.79 0 10.694-3.98 12.143-9.333c.062-.217.12-.436.172-.658l.029-.148c.136-.629.238-1.27.275-1.928a3.497 3.497 0 0 0 0-1.394c-.325-5.722-4.513-10.473-9.988-11.598l-.197-2.652l-5.422.408l.178 2.357a12.505 12.505 0 0 0-3.028 1.162L44.627 29.174a12.379 12.379 0 0 0 1.299-4.817l6.328.254l.21-5.43l-7.396-.294C43.191 14.282 38.671 11 33.418 11zm50.8 0c-6.916 0-12.59 5.673-12.59 12.59c0 3.453 1.428 6.574 3.71 8.842c1.875 1.889 4.223 2.998 6.78 3.504c.115.02.228.047.345.064l.326 4.336l5.422-.408l-.328-4.362c5.138-1.588 8.933-6.341 8.933-11.976c0-6.917-5.68-12.59-12.597-12.59zm-.02 7.023c3.106 0 5.548 2.445 5.548 5.551c0 3.107-2.442 5.549-5.549 5.549c-3.106 0-5.55-2.442-5.55-5.549c0-3.106 2.444-5.55 5.55-5.55zm-50.944.122c3.107 0 5.55 2.444 5.55 5.55c0 3.107-2.443 5.55-5.55 5.55c-3.107 0-5.549-2.443-5.549-5.55c0-3.106 2.442-5.55 5.549-5.55zm24.64 1.248l-.21 5.43l10.857.433l.213-5.43zM88.62 45.348l-5.422.408l.817 10.844l5.422-.409zM12.57 59.91c3.106 0 5.548 2.444 5.548 5.55c0 3.108-2.442 5.55-5.549 5.55c-3.106 0-5.55-2.442-5.55-5.55c0-3.106 2.444-5.55 5.55-5.55zM87.55 71c3.106 0 5.549 2.444 5.549 5.55c0 3.107-2.443 5.55-5.55 5.55c-3.106 0-5.55-2.443-5.55-5.55c0-3.106 2.444-5.55 5.55-5.55z"
                            fill="#ffffff"></path>
                    </g>
                </svg>
            </div>
        </div>
        <div id="top-info-cont">
            <div id="station-info"></div>
            <div id="wind-container">W: No Data</div>
        </div>
        <div id="atasoft-status" class="atasoft-status" title="ATC24 data connection status">
            <span class="atasoft-status__dot" data-state="connecting"></span>
            <span class="atasoft-status__label">CONNECTING</span>
        </div>
        <div style="font-size: 2em; font-weight: 100;">|</div>
        <a id="name" href="/about">ATC24 Radar <span style="opacity:.55; font-weight:500;">by ATASOFT</span></a>
        <div class="top-auth">
            <a id="download-button" class="menu-button" href="/download" title="Download the native Windows app">DOWNLOAD APP</a>
            <button id="settings-top-button" class="menu-button" type="button"
                title="Open radar settings" aria-controls="settings-overlay" aria-expanded="false">SETTINGS</button>
            <?php if ($atasoftAuth): ?>
            <form method="post" action="/logout" class="top-logout-form">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($atasoftCsrf, ENT_QUOTES, 'UTF-8') ?>" />
                <button class="menu-button top-logout-button" type="submit" title="Sign out of ATC24 Radar">LOG OUT</button>
            </form>
            <?php else: ?>
            <?php
                $atasoftLoginNext = (string) ($_SERVER['REQUEST_URI'] ?? '/');
                if ($atasoftLoginNext === '' || $atasoftLoginNext[0] !== '/' || str_starts_with($atasoftLoginNext, '//')) {
                    $atasoftLoginNext = '/';
                }
            ?>
            <a class="menu-button top-login-button" href="/login?next=<?= htmlspecialchars(rawurlencode($atasoftLoginNext), ENT_QUOTES, 'UTF-8') ?>">SIGN IN</a>
            <?php endif; ?>
        </div>
        </div>
    </div>
    <div id="side-display" style="width: 0vw;">
        <div id="side-panel-content" style="display: none;">
            <div id="side-window-1" class="side-window">
                <button id="groundview-button" class="sidebar-button" title="Open the ground split view">Ground view</button>
                <button id="charts-button" class="sidebar-button">Charts</button>
                <!-- ATASOFT: what each tone means, and the ones this session has
                     played (src/soundLog.js) - a sound has to leave a sentence
                     behind, not just a noise. -->
                <button id="soundlog-button" class="sidebar-button">Sounds</button>
                <button id="side-window-1-button" class="side-window-button menu-button">▲</button>
            </div>
            <div id="side-window-2" class="side-window" style="display: none">
                <button id="groundview-button" class="sidebar-button" title="Open the ground split view">Ground view</button>
                <button id="charts-button" class="sidebar-button">Charts</button>
                <button id="soundlog-button" class="sidebar-button">Sounds</button>
                <button id="side-window-2-button" class="side-window-button menu-button">▲</button>
            </div>
        </div>
        <button id="full-wide-button" class="menu-button">▶</button>
    </div>
    <button id="display-button" class="menu-button">▶</button>
    <button id="resizer" style="width: 0px;"></button>
    <div id="svg-container" style="width: 100vw;">
    </div>
    <!-- ATASOFT: scope pop-up notifications (src/scopeToasts.js). One card per
         event a controller must not miss - a new ATIS letter for the airport he
         is working, and an aircraft entering or leaving his airspace. Each card
         lives for five seconds and has its own X. aria-live="polite" so a
         screen reader reads it without stealing focus, and the cards are text
         only (see the module: textContent, never innerHTML). -->
    <div id="scope-toasts" class="scope-toasts" role="status" aria-live="polite" aria-atomic="false"></div>
    <!--Overlays-->
    <div id="info-overlay" class="overlay">
        <svg id="close-icon" class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div id="callsign-container">
            <div id="callsign-bar"></div>
            <div id="aircraft-tag"></div>
        </div>
        <div id="player-name"></div>
        <!-- ATASOFT: reference photo of the aircraft TYPE (not this tail) -
             see loadAircraftReferencePhoto() in main.js. Empty/hidden
             whenever the type has no Wikipedia mapping or the fetch fails. -->
        <div id="aircraft-photo-container"></div>
        <!-- Frequency + trail summary for the selected aircraft (renderAircraftTelemetry). -->
        <div id="aircraft-telemetry"></div>
        <div id="route-container"></div>
        <!-- ATASOFT: straight-line route-completion bar - see
             buildRouteProgressHTML() in main.js. Hidden whenever either
             airport is unknown to this station. -->
        <div id="route-progress-container"></div>
        <div id="flight-plan">
            <div id="details-spacer"></div>
            <div id="fp-info"></div>
        </div>
        <!-- ATASOFT: highlighted arrival briefing (estimated runway,
             alternatives, live arrival/departure counts). Filled by
             renderArrivalBriefing() in main.js. -->
        <div id="arrival-briefing"></div>
        <div id="scratchpad-container">
            <label for="scratchpad-input">SCRATCHPAD</label>
            <input id="scratchpad-input" type="text" maxlength="14" placeholder="e.g. S250, ILS25L" autocomplete="off">
        </div>
        <div id="detailed-info-container">
            <div id="details-spacer"></div>
            <div id="detailed-info"></div>
        </div>
        <div id="flight-ops-container"></div>
        <div id="fpl-extra-container"></div>
    </div>
    <div id="settings-overlay" class="overlay">
        <!-- ATASOFT: the close button stays a DIRECT child of the overlay. The
             shared overlaySetup() handler closes `closeButton.parentElement`, so
             nesting it inside the header would close nothing (it removes .show
             from the header div instead of from the panel). -->
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="settings-head">
            <span class="settings-title">SETTINGS</span>
            <button id="settings-suggested" class="settings-suggested" type="button"
                title="The Suggested values are applied automatically once after this update. Press to apply them again; every value can still be changed afterwards.">SUGGESTED</button>
        </div>

        <!-- ATASOFT: one heading per group of related settings, with real space
             between the groups. It used to be one undifferentiated column: the
             Centre Mode box, the name field, five sizes and four unrelated
             toggles all ran together as a single list. -->
        <section class="settings-section">
            <h3 class="settings-section-title">Operations</h3>
            <div class="settings-row settings-row-stack">
                <div class="settings-row-head">
                    <label for="centre-mode-toggle">Centre Mode</label>
                    <input id="centre-mode-toggle" type="checkbox">
                </div>
                <p class="settings-note">
                    En-route view: pick an airspace, see its traffic and build temporary routes.
                </p>
                <div class="settings-row-head settings-row-sub">
                    <label for="centre-debug-toggle">Debug (console)</label>
                    <input id="centre-debug-toggle" type="checkbox">
                </div>
            </div>
            <div class="settings-row settings-row-stack">
                <div class="settings-row-head">
                    <label for="fpl-callsign-on-radar-toggle">FPL Callsign on Radar</label>
                    <input id="fpl-callsign-on-radar-toggle" type="checkbox" checked>
                </div>
                <p class="settings-note">
                    On: filed callsign on the tag. Off: ICAO code. The panel always shows both.
                </p>
            </div>
            <!-- ATASOFT: flight-plan amendment rights. Every controller-entered
                 field (FL, RWY, SID, STAND, RMK, squawk, cleared) is a controller
                 action, so the radar asks the online ATC list whether this name
                 holds a position for the flight's airport before it lets anyone
                 type. Without a position the board is read-only. See
                 src/flightBoard.js. -->
            <div class="settings-row settings-row-stack">
                <div class="settings-row-head">
                    <label for="atasoft-atc-name">ATC24 Identity (linked)</label>
                    <span id="atasoft-claim-status" class="atasoft-claim-status">not set</span>
                </div>
                <input id="atasoft-atc-name" class="settings-text" type="text" maxlength="24" autocomplete="off"
                    spellcheck="false" readonly value="<?= htmlspecialchars((string) ($atasoftUser['roblox_name'] ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"
                    title="Linked automatically from Discord through Bloxlink">
                <p class="settings-note">
                    Set automatically from Discord through Bloxlink; it cannot be typed here. Without a
                    position for a flight's airport, the shared board stays read-only for it.
                </p>
                <p class="settings-note">
                    When this name is claiming a NEW position, the radar sets itself up once: a CTR claim
                    opens its field and turns Centre Mode on (e.g. IOCC - ITKO).
                </p>
            </div>
            <div class="settings-row">
                <label>Account</label>
                <a href="/account" style="color:#7dd3fc;font-weight:700;text-decoration:none;"
                    title="Manage your identity, notification preference and browser sessions">Manage account</a>
            </div>
            <div class="settings-row">
                <label>Email Notifications</label>
                <a href="/verify-email?settings=1" style="color:#7dd3fc;font-weight:700;text-decoration:none;"
                    title="Manage queue and ATC email notifications">Manage</a>
            </div>
            <p class="settings-note">
                <?= htmlspecialchars((string) ($atasoftUser['email_masked'] ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>
                · <?= !empty($atasoftUser['mail_notifications']) ? 'queue and ATC emails are on' : 'email notifications are off' ?>.
                Verification and security messages are always sent.
            </p>
        </section>

        <section class="settings-section">
            <h3 class="settings-section-title">Sizes</h3>
            <div class="settings-row">
                <label for="font-size-input">Label Font Size (Radar)</label>
                <input id="font-size-input" class="settings-input" type="number" value="120">
            </div>
            <div class="settings-row">
                <label for="font-size-input-ground">Label Font Size (Ground)</label>
                <input id="font-size-input-ground" class="settings-input" type="number" value="120">
            </div>
            <div class="settings-row"
                title="Aircraft on the ground only get their data block when the scope is showing less than this many nautical miles across (0 = always).">
                <label for="ground-nm-input">Ground Labels Within (NM)</label>
                <input id="ground-nm-input" class="settings-input" type="number" min="0" value="5">
            </div>
        </section>

        <section class="settings-section">
            <h3 class="settings-section-title">Waypoints / Fixes</h3>
            <p class="settings-note">
                Navigation fixes, their colours and optional type tags.
            </p>
            <div class="settings-row">
                <label for="fix-button">Draw Fixes</label>
                <input id="fix-button" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="fix-color-mode">Fix Colours</label>
                <select id="fix-color-mode" class="settings-input">
                    <option value="type" selected>By type (cyan / amber / green)</option>
                    <option value="classic">Classic white</option>
                    <option value="contrast">High contrast</option>
                </select>
            </div>
            <div class="settings-row">
                <label for="fix-labels-toggle">Fix Names</label>
                <input id="fix-labels-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="fix-type-labels-toggle">Fix Type Tags (WPT / VOR)</label>
                <input id="fix-type-labels-toggle" type="checkbox">
            </div>
            <div class="settings-row">
                <!-- ATASOFT: 80 -> 100. The fix names on the scope were the
                     smallest lettering on the map; this is their default size
                     now (an existing install keeps whatever it already saved).
                     drawFixes() also gives each name a dark halo for contrast
                     over land/coastline. -->
                <label for="fix-font-size">Fixes Font Size</label>
                <input id="fix-font-size" class="settings-input" type="number" value="104">
            </div>
            <div class="settings-row">
                <label for="fix-size">Fixes Size</label>
                <input id="fix-size" class="settings-input" type="number" value="90">
            </div>
            <p class="settings-note fix-legend">
                <span class="fix-legend-item fix-legend-waypoint">WPT</span>
                <span class="fix-legend-item fix-legend-vordme">VOR/DME</span>
                <span class="fix-legend-item fix-legend-vortac">VORTAC</span>
                Names keep a dark halo so they stay legible over the chart.
            </p>
        </section>

        <section class="settings-section">
            <h3 class="settings-section-title">Graphics</h3>
            <div class="settings-row">
                <label for="bounds-check">Airspace Bounds</label>
                <input id="bounds-check" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="min-tool">Minimalistic Toolbar</label>
                <input id="min-tool" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="radar-mode-select">Radar Mode</label>
                <select id="radar-mode-select" class="settings-input settings-select"
                    title="Transparent is the suggested look: a true-black radar with phosphor rings and clear glass panels. Gold transparent and Gold keep the warm console; Full dark, Cyan black and the daylight Light chart are also available.">
                    <option value="transparent" selected>Transparent - radar black (Suggested)</option>
                    <option value="gold-transparent">Gold transparent</option>
                    <option value="gold">Gold</option>
                    <option value="full">Full dark</option>
                    <option value="cyan">Cyan black</option>
                    <option value="light">Light - chart</option>
                </select>
            </div>
            <button id="advanced-theme-toggle" class="settings-advanced" type="button" aria-expanded="false"
                aria-controls="advanced-theme-panel">Advanced...</button>
            <div id="advanced-theme-panel" class="settings-advanced-panel" hidden>
                <p class="settings-note">
                    Set one surface at a time. Changing Radar Mode above sets all five together;
                    these overrides let the map stay dark while the aircraft panel or chat is
                    transparent, gold or cyan. Gold surfaces also use the gold script face.
                </p>
                <div class="settings-row">
                    <label for="theme-map">Map / scope</label>
                    <select id="theme-map" class="settings-input settings-select">
                        <option value="gold-transparent">Gold transparent</option>
                        <option value="gold">Gold</option>
                        <option value="full">Full dark</option>
                        <option value="transparent">Transparent</option>
                        <option value="cyan">Cyan black</option>
                        <option value="light">Light - chart</option>
                    </select>
                </div>
                <div class="settings-row">
                    <label for="theme-panel">Aircraft panel</label>
                    <select id="theme-panel" class="settings-input settings-select">
                        <option value="gold-transparent">Gold transparent</option>
                        <option value="gold">Gold</option>
                        <option value="full">Full dark</option>
                        <option value="transparent">Transparent</option>
                        <option value="cyan">Cyan black</option>
                        <option value="light">Light - chart</option>
                    </select>
                </div>
                <div class="settings-row">
                    <label for="theme-chat">Chat</label>
                    <select id="theme-chat" class="settings-input settings-select">
                        <option value="gold-transparent">Gold transparent</option>
                        <option value="gold">Gold</option>
                        <option value="full">Full dark</option>
                        <option value="transparent">Transparent</option>
                        <option value="cyan">Cyan black</option>
                        <option value="light">Light - chart</option>
                    </select>
                </div>
                <div class="settings-row">
                    <label for="theme-boards">ARR / DEP boards</label>
                    <select id="theme-boards" class="settings-input settings-select">
                        <option value="gold-transparent">Gold transparent</option>
                        <option value="gold">Gold</option>
                        <option value="full">Full dark</option>
                        <option value="transparent">Transparent</option>
                        <option value="cyan">Cyan black</option>
                        <option value="light">Light - chart</option>
                    </select>
                </div>
                <div class="settings-row">
                    <label for="theme-toasts">Notifications</label>
                    <select id="theme-toasts" class="settings-input settings-select">
                        <option value="gold-transparent">Gold transparent</option>
                        <option value="gold">Gold</option>
                        <option value="full">Full dark</option>
                        <option value="transparent">Transparent</option>
                        <option value="cyan">Cyan black</option>
                        <option value="light">Light - chart</option>
                    </select>
                </div>
                <button id="theme-reset" class="settings-advanced" type="button">Use Radar Mode for all surfaces</button>
            </div>
        </section>

        <section class="settings-section">
            <h3 class="settings-section-title">Radar Aids</h3>
            <div class="settings-row">
                <label for="speed-vector-toggle">Predictive Speed Vector</label>
                <input id="speed-vector-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="speed-vector-minutes">Vector Length</label>
                <select id="speed-vector-minutes">
                    <option value="1" selected>1 min</option>
                    <option value="2">2 min</option>
                    <option value="3">3 min</option>
                </select>
            </div>
            <div class="settings-row">
                <label for="wind-arrow-toggle">Wind Arrow (selected airport)</label>
                <input id="wind-arrow-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="trail-mode">Flight Trails</label>
                <select id="trail-mode" class="settings-input">
                    <option value="off">Off</option>
                    <option value="short">Last 60 s</option>
                    <option value="full" selected>Full flight</option>
                </select>
            </div>
            <div class="settings-row">
                <label for="trail-selected-only">Only Selected Trail</label>
                <input id="trail-selected-only" type="checkbox">
            </div>
            <div class="settings-row">
                <label for="approach-lines-toggle">Approach Centerlines</label>
                <input id="approach-lines-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="ils-cones-toggle">ILS Cones</label>
                <input id="ils-cones-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="atis-approach-auto-toggle">Follow ATIS (auto show/hide)</label>
                <input id="atis-approach-auto-toggle" type="checkbox" checked>
            </div>
            <p class="settings-note">
                Centerlines and ILS cones toggled separately. "Follow ATIS" also picks the arrival
                runway from the report; a manual tick always wins.
            </p>
            <p class="settings-note">
                Trails show the last 60 seconds, the full flight, or only the selected aircraft.
            </p>
        </section>

        <section class="settings-section">
            <h3 class="settings-section-title">Alerts &amp; Audio</h3>
            <div class="settings-row">
                <label for="alert-scope">Alert Scope</label>
                <select id="alert-scope" class="settings-input">
                    <option value="station" selected>This station</option>
                    <option value="all">All stations</option>
                    <option value="off">Off</option>
                </select>
            </div>
            <p class="settings-note">
                This station, the whole network, or no alerts at all.
            </p>
            <div class="settings-row">
                <label for="voice-alerts-toggle">Voice Alerts (Traffic)</label>
                <input id="voice-alerts-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="voice-auto-read-toggle">Robotic Voice (master switch)</label>
                <input id="voice-auto-read-toggle" type="checkbox" checked>
            </div>
            <p class="settings-note">
                Master switch for the robotic voice. Notifications below choose what it reads.
            </p>
            <!-- ATASOFT 9.1.0: busy-airspace voice speed. At or above the
                 threshold every robotic sentence is faster; a traffic alert
                 is faster still. Stored in localStorage by voiceDensity.js. -->
            <div class="settings-row" title="Airborne aircraft at which the robotic voice speeds up.">
                <label for="voice-density-threshold">Density Speed: aircraft threshold</label>
                <input id="voice-density-threshold" class="settings-input" type="number" min="1" max="200" step="1" value="10">
            </div>
            <div class="settings-row" title="Speed factor for all robotic sentences in a busy airspace.">
                <label for="voice-density-voice">Density Speed: voice factor</label>
                <input id="voice-density-voice" class="settings-input" type="number" min="1" max="3" step="0.1" value="1.5">
            </div>
            <div class="settings-row" title="Speed factor for traffic alerts in a busy airspace.">
                <label for="voice-density-traffic">Density Speed: traffic alert factor</label>
                <input id="voice-density-traffic" class="settings-input" type="number" min="1" max="3" step="0.1" value="1.7">
            </div>
            <p class="settings-note">
                At or above this many airborne aircraft, robotic voice is 1.5x and traffic alerts 1.7x. Below it, normal.
            </p>
            <!-- ATASOFT: scope alerts (src/scopeAlerts.js). Short synthesized
                 tones - no audio file - so a controller working a position
                 hears three things without watching the scope: the station's
                 ATIS letter changed, an aircraft entered the airspace, or one
                 left it. Both are tied to the position the online ATC list
                 reports for "My ATC24 Name" above - including a big airspace
                 published under its own "CC" code (IZCC, IPCC, ISCC ...), which
                 is the station that controls the fields under it. Airspace
                 in/out works for a TWR, APP or CTR position.
                 The airspace is the sector the CHART draws around the selected
                 airport (src/airspace.js reads those boundary lines), not a
                 circle - the number below only caps how far the boundary may
                 be searched, for a field whose sector runs off the sheet. -->
            <!-- ATASOFT: which position the alerts are for. "Auto" keeps the
                 online ATC list in charge; the rest is for a name the list does
                 not carry at the open field (fresh claim, list outage, test
                 name), which used to leave the scope silent. -->
            <div class="settings-row" title="Auto follows the online ATC list. Pick a position to be alerted for the airport open in the radar even when the list does not know your name there.">
                <label for="scope-position">My Position</label>
                <select id="scope-position" class="settings-input">
                    <option value="">Auto (online ATC list)</option>
                    <option value="TWR">TWR (Tower)</option>
                    <option value="APP">APP (Approach)</option>
                    <option value="CTR">CTR (Centre)</option>
                    <option value="GND">GND (Ground)</option>
                    <option value="DEL">DEL (Delivery)</option>
                </select>
            </div>
            <div class="settings-row">
                <label for="scope-toasts-toggle">Pop-up Notifications</label>
                <input id="scope-toasts-toggle" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="scope-atis-chime">ATIS Change Chime</label>
                <input id="scope-atis-chime" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="scope-airspace-chime">Airspace In/Out Chime (TWR/APP/CTR)</label>
                <input id="scope-airspace-chime" type="checkbox" checked>
            </div>
            <div class="settings-row">
                <label for="scope-airspace-radius">Airspace Range Cap (NM)</label>
                <input id="scope-airspace-radius" class="settings-input" type="number" min="5" max="200" step="5" value="40" title="Upper limit when looking for the drawn sector boundary. The sector itself comes from the chart.">
            </div>
            <div class="settings-row">
                <label for="route-preview-toggle">Filed Route Preview</label>
                <input id="route-preview-toggle" type="checkbox" checked title="Draw each filed flight's remaining waypoints ahead of it, with the next one named. Your aircraft panel names it too.">
            </div>
            <p class="settings-note">
                Pop-up Notifications controls the cards; the two chime rows control the sounds -
                and a card is the caption of a tone, so whenever a chime plays its card is shown
                too, even with the cards switched off: no tone arrives without something on screen
                saying what it was. Turning both off is how you mute the scope. Everything is
                scoped to the airport open in the radar and to your position:
                Auto takes it from the online ATC list, and a name the list does not carry at this
                field yet is treated as <strong>CTR</strong> (or whatever My Position says) - one card
                tells you when that happens. What comes
                in, in the corner of the scope for ten seconds with an X to dismiss it early: the
                ATIS letter of the airport you are working changing (only when you hold a position
                there), and an aircraft entering or leaving the airspace you are working on a
                <strong>TWR</strong>, <strong>APP</strong> or <strong>CTR</strong> position - centre codes
                included - and that aircraft is also ringed for five seconds (green = in, amber = out).
                A card stays while the mouse is over it; it disappears ten seconds after the pointer leaves.
                Traffic conflicts
                also name the clock position and distance ("2 o'clock, 1.2 NM") and give the resolution -
                a turn away from the other aircraft, or a climb/descend split when they are inside 1 NM -
                and keep their card for as long as the pair is still converging, with a short synthesized
                nudge every ten seconds (five when the pair is acute) even while Voice Alerts is switched
                off - closing that card silences the pair's nudge too.
                If the name above holds no such position for the selected field, one card says so once
                instead of leaving the scope unexplainedly silent.
                <br><br>
                Your airspace is the sector <strong>drawn on the chart</strong> around the field you
                are working, shown on the scope as a dashed polygon on those boundary lines - not a
                circle that swallows the whole map. The range cap above only limits how far from the
                field the boundary is looked for; if a field has no drawn boundary at all, a dashed
                circle is used and labelled as such. Nothing is sent anywhere.
            </p>
        </section>

        <section class="settings-section" id="settings-notifications">
            <h3 class="settings-section-title">Notifications</h3>
            <p class="settings-note">
                Every event can be read by the same robotic voice. Switch an event off here to
                silence its voice only; the cards and chimes stay under Alerts &amp; Audio. The
                volume slider is per event, so ATIS can be clear while airspace calls stay quiet.
            </p>
            <div class="notification-list">
                <div class="notification-item" data-notification="atis">
                    <div class="notification-item-head">
                        <label for="notify-atis">ATIS change - full readback</label>
                        <input id="notify-atis" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-atis-volume" type="range" min="0" max="100" step="5" value="95" data-notify-volume aria-label="ATIS voice volume">
                        <output for="notify-atis-volume" data-notify-output>95%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="claim">
                    <div class="notification-item-head">
                        <label for="notify-claim">Position claim - "You're now ..."</label>
                        <input id="notify-claim" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-claim-volume" type="range" min="0" max="100" step="5" value="95" data-notify-volume aria-label="Claim voice volume">
                        <output for="notify-claim-volume" data-notify-output>95%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="queue">
                    <div class="notification-item-head">
                        <label for="notify-queue">Queue position</label>
                        <input id="notify-queue" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-queue-volume" type="range" min="0" max="100" step="5" value="95" data-notify-volume aria-label="Queue voice volume">
                        <output for="notify-queue-volume" data-notify-output>95%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="online">
                    <div class="notification-item-head">
                        <label for="notify-online">ATC online</label>
                        <input id="notify-online" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-online-volume" type="range" min="0" max="100" step="5" value="95" data-notify-volume aria-label="Online ATC voice volume">
                        <output for="notify-online-volume" data-notify-output>95%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="airspace">
                    <div class="notification-item-head">
                        <label for="notify-airspace">Airspace entry / exit</label>
                        <input id="notify-airspace" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-airspace-volume" type="range" min="0" max="100" step="5" value="50" data-notify-volume aria-label="Airspace voice volume">
                        <output for="notify-airspace-volume" data-notify-output>50%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="traffic">
                    <div class="notification-item-head">
                        <label for="notify-traffic">Traffic advisory</label>
                        <input id="notify-traffic" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-traffic-volume" type="range" min="0" max="100" step="5" value="100" data-notify-volume aria-label="Traffic voice volume">
                        <output for="notify-traffic-volume" data-notify-output>100%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="fpl">
                    <div class="notification-item-head">
                        <label for="notify-fpl">Flight plan filed</label>
                        <input id="notify-fpl" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-fpl-volume" type="range" min="0" max="100" step="5" value="90" data-notify-volume aria-label="Flight plan voice volume">
                        <output for="notify-fpl-volume" data-notify-output>90%</output>
                    </div>
                </div>
                <div class="notification-item" data-notification="surface">
                    <div class="notification-item-head">
                        <label for="notify-surface">Runway / surface / handoff</label>
                        <input id="notify-surface" type="checkbox" data-notify-toggle>
                    </div>
                    <div class="notification-volume">
                        <input id="notify-surface-volume" type="range" min="0" max="100" step="5" value="90" data-notify-volume aria-label="Surface voice volume">
                        <output for="notify-surface-volume" data-notify-output>90%</output>
                    </div>
                </div>
            </div>
            <p class="settings-note">
                The voice master switch is in Alerts &amp; Audio. Even with it off, TEST VOICE on
                /atis remains available so the installed voice can always be checked.
            </p>
        </section>

        <!-- ATASOFT: ATC Sentence Helper. This is a NEW setting and it is OFF
             by default, so every existing install behaves exactly as before
             until it is switched on. On: the selected aircraft's panel gains a
             role-filtered set of ready-made phrases, pre-filled from that
             aircraft's real callsign/type/position, its filed plan, the
             published ATIS and this build's airport records. Nothing is ever
             sent anywhere - a phrase is copied to the clipboard and the panel
             says so. See src/atcPhrases.js and src/sentenceHelper.js. -->
        <section class="settings-section">
            <h3 class="settings-section-title">ATC Helper</h3>
            <div class="settings-row">
                <label for="sentence-helper-toggle">Sentence Helper (aircraft panel)</label>
                <input id="sentence-helper-toggle" type="checkbox">
            </div>
            <p class="settings-note">
                Ready-made radio phrases for the selected aircraft, filled from its flight plan.
                Copying only copies - nothing is sent.
            </p>
            <div class="settings-row settings-row-link">
                <a class="about-link" href="/flight-planner">Open the Flight Planner &rarr;</a>
            </div>
        </section>
    </div>
    <div id="notepad-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="notepad-head">
            <span class="notepad-title">Notepad · local draft</span>
            <span id="notepad-count" class="notepad-count">0 chars · 0 lines</span>
        </div>
        <hr />
        <textarea id="notepad-input" spellcheck="false" placeholder="Type here... Draft saves on this device."></textarea>
        <div class="notepad-actions">
            <button type="button" id="notepad-copy" class="notepad-btn">COPY</button>
            <button type="button" id="notepad-download" class="notepad-btn">DOWNLOAD .TXT</button>
            <button type="button" id="notepad-clear" class="notepad-btn notepad-btn--danger">CLEAR</button>
            <span id="notepad-status" class="notepad-status" aria-live="polite"></span>
        </div>
    </div>
    <div id="departures-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="board-toolbar">
            <span>DEPARTURES</span>
            <button type="button" class="board-auto-squawk" data-auto-squawk="#departures-table"
                title="Assign a unique four-digit squawk to every empty row. Ground/Tower seat required; a CTR may use it only while Ground and Tower are offline. Never starts with 1 or 7; 7500/7600/7700 are refused.">AUTO SQK</button>
        </div>
        <table id="departures-table" border="1" style="border-collapse: collapse; width: 100%; text-align: left;"
            autocomplete="off">
            <!-- Column widths live in public/style.css, not inline here: at
                 phone width the stylesheet replaces them with the pixel
                 width each column needs (see the 760 px block at the end). -->
            <colgroup>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
            </colgroup>
            <thead>
                <tr>
                    <th>CALLSIGN</th>
                    <th>TYPE</th>
                    <th>ARR</th>
                    <th>FR</th>
                    <th>RWY</th>
                    <th>SID</th>
                    <th>FL</th>
                    <th>SQK</th>
                    <th>C</th>
                    <th>RMK</th>
                </tr>
            </thead>
            <tbody>
            </tbody>
        </table>
    </div>
    <div id="arrivals-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="board-toolbar">
            <span>ARRIVALS</span>
            <button type="button" class="board-auto-squawk" data-auto-squawk="#arrivals-table"
                title="Assign a unique four-digit squawk to every empty row. Ground/Tower seat required; a CTR may use it only while Ground and Tower are offline. Never starts with 1 or 7; 7500/7600/7700 are refused.">AUTO SQK</button>
        </div>
        <table id="arrivals-table" border="1" style="border-collapse: collapse; width: 100%; text-align: left;">
            <!-- Column widths: see the note on the departures colgroup above. -->
            <colgroup>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
                <col>
            </colgroup>
            <thead>
                <tr>
                    <th>CALLSIGN</th>
                    <th>TYPE</th>
                    <th>FROM</th>
                    <th>RWY</th>
                    <th>FL</th>
                    <th>SQK</th>
                    <th>STAND</th>
                    <th>RMK</th>
                </tr>
            </thead>
            <tbody>
            </tbody>
        </table>
    </div>
    <div id="atc-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="atc-overlay-header" style="display:flex; align-items:center; justify-content:space-between; padding-right:20px;">
            <span style="font-weight:600; font-size:1.05em; color:var(--accent-2);">📡 Online ATC Positions</span>
            <span id="atc-online-count" style="font-size:0.8em; color:var(--text-dim);">(0 Active)</span>
        </div>
        <hr style="margin-block:6px; border:none; border-top:1px solid var(--border);" />
        <div id="atc-list-container" class="atc-list-container">
            <div style="opacity:0.6; font-size:0.85em; padding:8px;">Loading...</div>
        </div>
    </div>
    <div id="settings-button" class="settings-icon" role="button" tabindex="0" aria-label="Open radar settings" title="Open radar settings">
        <?= atasoft_icon('gear', 18) ?>
    </div>
    <div id="atis-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="left">
            <div style="display: flex; flex-direction: column; gap: 5px;">
                <div style="font-size: 1.2em; font-weight: bold; margin-bottom: 1px;">ATIS Generator</div>
                <label>QNH: <input type="number" id="qnh" value="1013"></label>
            </div>
            <div style="display: flex; flex-direction: column; gap: 5px;">
                <label>Arrival Runway(s): <select class="atis-dropdown" multiple="multiple"
                        id="arrRwy"></select></label>
                <label>Departure Runway(s): <select class="atis-dropdown" multiple="multiple"
                        id="depRwy"></select></label>
            </div>
            <div style="display: flex; flex-direction: column; justify-content: center;">
                <button id="atis-gen-button">Copy ATIS Command</button>
            </div>
            <div style="display: flex; flex-direction: column; gap:2px">
                <h4>Charts</h4>
                <select id="charts" class="atis-dropdown">
                    <option value="N/A">N/A</option>
                    <option value="Offical">Offical</option>
                </select>
                <label id="copied-text"></label>
            </div>
        </div>
        <div class="right">
            <div id="output"></div>
            <div id="atis-published-wrap">
                <div id="atis-published-header">
                    <span class="atis-pub-title">PUBLISHED ATIS</span>
                    <span id="atis-published-status">--</span>
                    <button id="atis-published-refresh" type="button" title="Refresh the published ATIS list now">&#x21bb;</button>
                </div>
                <div style="font-size:.55em; opacity:.6; margin-bottom:4px;">
                    Live reports from the network, read-only. USE loads the published runways and QNH into the generator above.
                </div>
                <div id="atis-published-list">
                    <div class="atis-pub-empty">Loading published ATIS...</div>
                </div>
            </div>
        </div>
    </div>
    <div id="approach-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        Approach Selector
        <select id="airport-dropdown-app" name="airport">
            <option value="IBLT">IBLT</option>
            <option value="IBTH">★IBTH</option>
            <option value="IDCS"> IDCS</option>
            <option value="IGAR">IGAR</option>
            <option value="IGRV">IGRV</option>
            <option value="IHEN">IHEN</option>
            <option value="IIAB">IIAB</option>
            <option value="IJAF">IJAF</option>
            <option value="ILAR">★ILAR</option>
            <option value="ILKL">ILKL</option>
            <option value="IMLR">IMLR</option>
            <option value="IPAP">IPAP</option>
            <option value="IPPH">★IPPH</option>
            <option value="IRFD" selected>★IRFD</option>
            <option value="ISAU">ISAU</option>
            <option value="ISCM">ISCM</option>
            <option value="ISKP">ISKP</option>
            <option value="ITKO">★ITKO</option>
            <option value="ITRC">ITRC</option>
            <option value="IZOL">★IZOL</option>
        </select>
        <input id="approach-search" type="search" placeholder="Search airport, runway or chart" autocomplete="off" spellcheck="false">
        <div id="approach-toggles">
        </div>
        <hr>
        </hr>
        <div style="font-size: .8em; margin-block: 5px;">Extended Centerline &amp; ILS Cone</div>
        <div id="atis-approach-status" class="atis-approach-status">ATIS AUTO — waiting for the published report</div>
        <div id="centerline-toggles" style="font-size: .7em;">
        </div>
        <div style="font-size: .6em; margin-top: 6px; display: flex; align-items: center; gap: 4px;">
            <input id="runway-aid-calibration" type="checkbox">
            <label for="runway-aid-calibration">Calibration mode (click a threshold on the map)</label>
        </div>
    </div>
    <div id="strips-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div style="font-weight:700; font-size:1.1em; margin-bottom: 4px;">Flight Strip Board</div>
        <div style="font-size: .65em; opacity: .7; margin-bottom: 8px;">
            Departures/arrivals for your worked stations. Drag a strip to reorder; click a strip to select the aircraft.
        </div>
        <div class="strips-section-title">DEPARTURES</div>
        <div id="strips-departures-body" class="strips-body"></div>
        <div class="strips-section-title" style="margin-top: 10px;">ARRIVALS</div>
        <div id="strips-arrivals-body" class="strips-body"></div>
    </div>
    <div id="centre-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div style="font-weight:700; font-size:1.1em; color:var(--accent); margin-bottom: 6px;">Centre Mode</div>
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:.8em; margin-bottom:6px;">
            <label for="centre-airspace-select">Airspace:</label>
            <select id="centre-airspace-select"></select>
            <label for="centre-radius-input">Radius (NM):</label>
            <input id="centre-radius-input" type="number" min="10" max="150" step="5" style="width:56px;">
            <label for="centre-auto-route-toggle" style="opacity:.85;" title="When off, selecting an aircraft does not auto-build a route - you build it yourself.">Auto-route</label>
            <input id="centre-auto-route-toggle" type="checkbox">
            <button id="centre-regenerate-route" class="menu-button" style="font-size:.85em;">Regenerate Selected Route</button>
            <button id="centre-emergency-route" class="menu-button" style="font-size:.85em; border-color:#ff5f6d; color:#ff8f98;" title="Divert the selected aircraft to the nearest suitable airport">Emergency Divert</button>
        </div>
        <div style="font-size:.6em; opacity:.7; margin-bottom:8px;">
            Radius is an approximation (no real sector boundary data exists) - dashed ring on the map.
            The lighter outer ring is the surrounding "transit" buffer.
        </div>
        <div style="font-weight:700; font-size:.8em; margin-top:8px; margin-bottom:4px;">ROUTE WORKSHOP (MY AIRWAYS)</div>
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; font-size:.8em; margin-bottom:6px;">
            <label for="centre-route-kind">Kind:</label>
            <select id="centre-route-kind"></select>
            <label for="centre-route-name">Name:</label>
            <input id="centre-route-name" type="text" maxlength="40" placeholder="e.g. North arrival" style="width:130px;">
            <label for="centre-route-color">Colour:</label>
            <input id="centre-route-color" type="color" value="#4fd6ff" style="width:36px; padding:0; border:none; background:none;">
            <button id="centre-route-draw" class="menu-button" style="font-size:.85em;" title="Click points on the map - straight or zigzag, each click is a point. Esc cancels.">Draw route on map</button>
            <button id="centre-route-finish" class="menu-button" style="font-size:.85em;">Finish &amp; save</button>
            <button id="centre-route-cancel" class="menu-button" style="font-size:.85em;">Cancel</button>
        </div>
        <div style="font-size:.65em; opacity:.7; margin-bottom:6px;">
            Personal airways for this airspace only, kept in your browser - ARR for arrivals,
            DEP for departures, OFT for overflights. Draw with map clicks, then Finish &amp; save.
            Not airspace geometry: these lines never become sector boundaries.
        </div>
        <div id="centre-route-list" style="margin-bottom:6px;"></div>
        <div style="font-weight:700; font-size:.8em; margin-bottom:4px;">SUGGESTED ROUTE (SELECTED AIRCRAFT)</div>
        <div id="centre-route-suggest-output" style="font-size:.78em; margin-bottom:8px; min-height:1.2em; color:var(--accent, #7fd8ff);">Select an aircraft to get its route and join heading.</div>
        <div style="font-weight:700; font-size:.8em; margin-bottom:4px;">AIRCRAFTS IN AIRSPACE</div>
        <div id="centre-airspace-list" class="strips-body"></div>
    </div>
    <div id="vector-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        Vectoring Tool
        <div id="vectoring-toggles">
            <div style="display: flex; width: 100%; gap: 10px; margin-bottom: 5px; align-items: center;">
                <button id="vector-start" class="vector-button">Start</button>
                <button id="vector-clear" class="vector-button">Clear</button>
            </div>
            <div style="display: flex; align-items: center;">
                <label for="vector-color" style="font-size: .8em; margin-right: auto">Color</label><input type="color"
                    id="vector-color" value="#008000" />
            </div>
            <div style="display: flex; align-items: center; margin-top: 5px;">
                <label for="vector-distance" style="font-size: .8em; margin-right: auto">Show distance</label><input
                    type="checkbox" id="vector-distance" checked />
            </div>
            <div style="display: flex; align-items: center; margin-top: 5px;">
                <label for="vector-direction-only" style="font-size: .8em; margin-right: auto">Show direction
                    only</label><input type="checkbox" id="vector-direction-only" />
            </div>
            <hr style="height: 1px; border: none; background-color: rgb(116, 116, 116);">
            </hr>
            <div style="display: flex; width: 100%; gap: 10px; margin-block: 5px; align-items: center;">
                <button id="vector-export" class="vector-button" style="font-size: .6em; height: 20px;">Export</button>
                <button id="vector-import" class="vector-button" style="font-size: .6em; height: 20px;">Import</button>
            </div>
        </div>
    </div>
    <div id="station-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        Station Settings
        <div style="font-size: .8em;">Topdown</div>
        <div id="station-toggles"></div>
    </div>
    <div id="changes-overlay" class="overlay show">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        <div class="changes-header" style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
            <div style="font-weight:600;">⚙️ ATC24 Radar by ATASOFT ⚙️</div>
            <label style="font-size:.85em; display:flex; align-items:center; gap:6px; white-space:nowrap;">
            </label>
        </div>
        <hr>
        </hr>
        <div style="font-size: .7em;">
            <h3>What's new in v10</h3>
            <p>• One type scale, one spacing rhythm and one line-icon set across the radar and public pages.</p>
            <p>• The top command bar and live traffic list are easier to read; numbers align in columns.</p>
            <p>• C / T / G and ATIS remain one block under the tower pin on the scope.</p>
            <p>• The desktop download page and 403 / 404 / 429 pages use the same navy v10 design.</p>
            <h3>About this build</h3>
            <p>• This is a community client, not affiliated with Roblox, PTFS or ATC24.</p>
            <p>• Free and open source: the complete code, with its GPL-3.0 license and every credit, is
                published on GitHub.</p>
            <p style="color: var(--text-dim); font-size: .85em;"><a style="color: var(--text-dim);"
                    href="/about">Full credits, license &amp; attribution</a></p>
            <p style="color: var(--text-dim); font-size: .85em;"><a style="color: var(--text-dim);"
                    href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source
                    code &middot; github.com/atasoftofficial/atc24radar</a></p>
        </div>
    </div>
    <div id="dowtime-overlay" class="overlay">
        <svg class="close-svg" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r="18" fill="#fd5754" />
            <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
            <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round" />
        </svg>
        ❗ Notice ❗
        <hr>
        </hr>
        <div style="font-size: .7em;">
            <h3>Maintenance</h3>
            <p>• This panel is reserved for maintenance / downtime notices.</p>
            <p>• Nothing scheduled right now.</p>
        </div>
    </div>
    <a id="credits" href="/about">Credits &amp; License · ATASOFT</a>
    <a id="status-link" href="/status" target="_blank" rel="noopener"
        title="Public status page - maintenance, incidents and degraded periods">Status</a>
    <!-- ATASOFT: one human-readable build label directly above the source
         link. The value comes from inc/version.php, so a release changes one
         constant instead of hunting through the page. -->
    <span id="build-version" title="ATASOFT ATC24 Radar build">v<?= htmlspecialchars(atasoft_version()) ?></span>
    <!-- ATASOFT: the source link lives next to the credits link, not inside the
         About panel only - GPL-3.0 requires the source to be reachable from
         what users actually get, and this is the one link on every page. -->
    <a id="source" href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener"
        title="Complete source code - GPL-3.0">Source &middot; GitHub</a>

    <!-- ATASOFT: "All Airports" overview - a self-contained screen, separate
         from the single-airport dropdown/ATIS/runway/departures-arrivals
         logic, so this never touches any of that. Shows every airport's
         ground diagram muted/at-a-glance, with its approach charts one tap
         away. -->
    <div id="all-airports-overlay" class="all-airports-overlay">
        <div class="all-airports-header">
            <span>All Airports — Ground &amp; Approach Charts</span>
            <span id="all-airports-close" class="all-airports-x">✕</span>
        </div>
        <div id="all-airports-grid" class="all-airports-grid"></div>
    </div>
    <div id="all-airports-lightbox" class="all-airports-lightbox">
        <span id="all-airports-lightbox-close" class="all-airports-x">✕</span>
        <div id="all-airports-lightbox-title" class="all-airports-lightbox-title"></div>
        <img id="all-airports-lightbox-img" src="" alt="">
    </div>

    <!-- ATASOFT v6.1.8: the scope's live figures, the Most Tracked panel and the
         replay overlay. Filled by src/radarExtras.js; empty (and invisible)
         until that module runs, so the console looks the same without it. -->
    <div id="scope-stats" class="scope-stats"></div>
    <aside id="tracked-panel" class="tracked-panel" aria-label="Most Tracked Aircraft"></aside>
    <div id="replay-overlay" class="overlay replay-overlay" aria-hidden="true"></div>

    <!-- Turn 27: per-aircraft Flight Plan window (web + C++ parity). -->
    <section id="fp-window" class="fp-window" aria-hidden="true" data-open="false" role="dialog" aria-label="Flight plan">
        <header class="fp-head" id="fp-drag">
            <span class="fp-title">FLIGHT PLAN</span>
            <span class="fp-id" id="fp-key"></span>
            <span class="fp-pub" id="fp-published" hidden>PUBLISHED</span>
            <button type="button" class="fp-x" id="fp-close" aria-label="Close flight plan">×</button>
        </header>
        <span class="fp-label fp-l-type">TYPE</span>
        <div class="fp-seg" role="group" aria-label="Flight rules">
            <button type="button" class="fp-seg-btn" id="fp-type-ifr" data-type="IFR" aria-pressed="true">IFR</button>
            <button type="button" class="fp-seg-btn" id="fp-type-vfr" data-type="VFR" aria-pressed="false">VFR</button>
        </div>
        <span class="fp-label fp-l-cs">CALLSIGN</span>
        <input class="fp-input fp-i-cs" id="fp-callsign" data-fp-field="callsign" maxlength="16" autocomplete="off" spellcheck="false">
        <span class="fp-label fp-l-route">ROUTE</span>
        <input class="fp-input fp-i-route" id="fp-route" data-fp-field="route" maxlength="64" autocomplete="off" spellcheck="false">
        <span class="fp-label fp-l-climb">CLIMB</span>
        <input class="fp-input fp-i-climb" id="fp-climb" data-fp-field="climb" maxlength="8" autocomplete="off" spellcheck="false">
        <span class="fp-label fp-l-level">LEVEL</span>
        <input class="fp-input fp-i-level" id="fp-level" data-fp-field="level" maxlength="6" autocomplete="off" spellcheck="false">
        <span class="fp-label fp-l-dep">DEP</span>
        <span class="fp-pick fp-pick-dep" id="fp-dep-pick">
            <input class="fp-input" id="fp-dep" data-fp-field="dep" maxlength="4" autocomplete="off" spellcheck="false">
            <button type="button" class="fp-list-btn" id="fp-dep-list" aria-label="Departure airport list" aria-expanded="false">▾</button>
        </span>
        <span class="fp-label fp-l-arr">ARR</span>
        <span class="fp-pick fp-pick-arr" id="fp-arr-pick">
            <input class="fp-input" id="fp-arr" data-fp-field="arr" maxlength="4" autocomplete="off" spellcheck="false">
            <button type="button" class="fp-list-btn" id="fp-arr-list" aria-label="Arrival airport list" aria-expanded="false">▾</button>
        </span>
        <span class="fp-label fp-l-squawk">SQUAWK</span>
        <input class="fp-input fp-squawk" id="fp-squawk" data-fp-field="squawk" maxlength="4" autocomplete="off" spellcheck="false">
        <span class="fp-auto" id="fp-auto" hidden>AUTO</span>
        <div class="fp-note" id="fp-note" role="status"></div>
        <button type="button" class="fp-btn fp-save" id="fp-save">SAVE</button>
        <button type="button" class="fp-btn fp-close-btn" id="fp-close-bottom">CLOSE</button>
    </section>
    <script type="module" src="src/flightPlanWindow.js?v=<?= @filemtime(__DIR__ . '/src/flightPlanWindow.js') ?: time() ?>"></script>
    <!-- ATASOFT: chat and queue notices. It is inert
         unless window.ATASOFT_SESSION is present, which the page guard guarantees. -->
    <script type="module" src="src/chat.js?v=<?= @filemtime(__DIR__ . '/src/chat.js') ?: time() ?>" <?= atasoft_sri('src/chat.js') ?>></script>
</body>

</html>