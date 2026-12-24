<?php
require_once __DIR__ . '/inc/auth/page-guard.php';
require_once __DIR__ . '/inc/update-guard.php';
// ATASOFT ATC24 Radar - Follow Flight.
//
// The page the planner's START FLIGHT hands over to. It reads the SAME session
// the planner stored (localStorage "atasoft_fp_session"), the SAME plan fields,
// the SAME waypoint/airport/runway records and the SAME data.php feed, and it
// draws the SAME radar picture through src/plannerScope.js. It adds no
// endpoint and no second copy of any data.
//
// What it is for: one glance. The heading to fly, the level to hold, the next
// waypoint, and anything close in front - in boxes large enough to read from
// across the desk instead of a table of rows. Every number comes from the feed
// sample the radar itself sees, and between two samples the followed aircraft
// keeps moving on the heading and ground speed it reported, so the picture runs
// live rather than stepping once a second.
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Follow Flight - ATC24 Radar - ATASOFT</title>
    <meta name="description" content="Follow a filed flight on the radar: required heading, level, next waypoint and nearby traffic, live between the one-second position reports." />
    <meta name="theme-color" content="#0a0803" />

    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=8.1.0" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.1.0" />

    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <?php require_once __DIR__ . '/inc/asset-version.php'; ?>
    <meta name="atasoft-asset-version" content="<?= htmlspecialchars(atasoft_asset_version()) ?>">
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style.css?v=<?= @filemtime(__DIR__ . '/public/style.css') ?: time() ?>" <?= atasoft_sri('public/style.css') ?>>
    <link rel="stylesheet" href="public/style-v10-redesign.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-redesign.css') ?: time() ?>" <?= atasoft_sri('public/style-v10-redesign.css') ?>>
    <link rel="stylesheet" href="public/style-planner.css?v=<?= @filemtime(__DIR__ . '/public/style-planner.css') ?: time() ?>" <?= atasoft_sri('public/style-planner.css') ?>>
    <link rel="stylesheet" href="public/style-follow.css?v=<?= @filemtime(__DIR__ . '/public/style-follow.css') ?: time() ?>" <?= atasoft_sri('public/style-follow.css') ?>>

<script src="/public/radar-config.js?v=<?= @filemtime(__DIR__ . '/public/radar-config.js') ?: time() ?>"></script>
    <script type="module" src="src/followFlight.js?v=<?= @filemtime(__DIR__ . '/src/followFlight.js') ?: time() ?>" <?= atasoft_sri('src/followFlight.js') ?>></script>
</head>

<body class="fp-body ff-body">
    <div id="top-bar" class="fp-topbar">
        <a id="name" class="fp-brand" href="index.php" aria-label="ATC24 Radar by ATASOFT">
            <span class="fp-brand-mark" aria-hidden="true"><i></i></span>
            <span class="fp-brand-name">ATC24 <b>RADAR</b></span>
            <span class="fp-brand-by">ATASOFT</span>
        </a>
        <div class="fp-nav">
            <a class="menu-button fp-navlink" href="index.php">&larr; RADAR</a>
            <a class="menu-button fp-navlink" href="flight-planner.php">FLIGHT PLANNER</a>
            <span class="menu-button fp-navlink fp-navlink-active">FOLLOW FLIGHT</span>
            <a class="menu-button fp-navlink" href="sky-art-maker.php">SKY ART</a>
            <a class="menu-button fp-navlink" href="atis.php">ATIS</a>
            <a class="menu-button fp-navlink" href="https://github.com/atasoftofficial/atc24radar/"
                target="_blank" rel="noopener" title="Complete source code - GPL-3.0">SOURCE</a>
        </div>
        <div class="fp-topbar-spacer"></div>
        <div id="ff-status" class="atasoft-status" title="Aircraft data connection status">
            <span class="atasoft-status__dot" data-state="connecting"></span>
            <span class="atasoft-status__label">CONNECTING</span>
        </div>
    </div>

    <main class="ff-main">
        <div id="ff-empty" class="ff-empty" hidden>
            <div class="ff-empty-badge" aria-hidden="true">FF</div>
            <p class="ff-empty-kicker">Follow Flight &middot; Live Track</p>
            <div class="ff-empty-title">No flight session yet</div>
            <div class="ff-empty-text">
                This page follows the flight the planner started. Open the planner,
                build the route, pick the live aircraft and press <strong>START FLIGHT</strong> &mdash;
                the HUD, the moving map and the traffic advisory appear here.
            </div>
            <ol class="ff-empty-steps">
                <li><span>01</span>Open the Flight Planner and set DEP, ARR and the route</li>
                <li><span>02</span>Select the live aircraft from the feed</li>
                <li><span>03</span>Press START FLIGHT &mdash; this page follows it live</li>
            </ol>
            <div class="ff-empty-actions">
                <a class="fp-button fp-button-primary" href="flight-planner.php">OPEN FLIGHT PLANNER</a>
                <a class="fp-button ff-empty-guide" href="/guide">HOW IT WORKS</a>
            </div>
        </div>

        <div id="ff-live" class="ff-live">
            <!-- The glance block. Four boxes, each one value, recomputed ten
                 times a second from the newest feed sample (and from the
                 followed aircraft's position between samples): nothing here is
                 a static plan value. -->
            <section class="ff-hud" aria-live="polite">
                <div class="ff-tile" id="ff-tile-hdg">
                    <span class="ff-tile-label">Required heading (next waypoint)</span>
                    <!-- The heading to fly and the turn that gets there are ONE
                         line: "247° L 58" is the whole clearance. The current
                         heading is named as such on the flight tile instead of
                         sitting under the required one as a second number. -->
                    <span class="ff-tile-headline">
                        <span class="ff-tile-value" id="ff-hdg">---</span>
                        <span class="ff-turn" id="ff-turn"></span>
                    </span>
                    <span class="ff-tile-sub" id="ff-hdg-sub">waiting for the aircraft</span>
                </div>
                <div class="ff-tile" id="ff-tile-alt">
                    <span class="ff-tile-label">Required altitude</span>
                    <span class="ff-tile-value" id="ff-alt">----</span>
                    <span class="ff-tile-sub" id="ff-alt-sub">filed level</span>
                </div>
                <div class="ff-tile ff-tile-wide" id="ff-tile-wp">
                    <span class="ff-tile-label">Next waypoint</span>
                    <span class="ff-tile-value" id="ff-wp">---</span>
                    <span class="ff-tile-sub" id="ff-wp-sub">no live position</span>
                </div>
                <div class="ff-tile" id="ff-tile-state">
                    <span class="ff-tile-label">Flight · current</span>
                    <span class="ff-tile-value ff-tile-value-small" id="ff-callsign">---</span>
                    <span class="ff-tile-sub" id="ff-state">PRE-FLIGHT</span>
                </div>
            </section>

            <div id="ff-advisory" class="ff-advisory" aria-live="polite"></div>

            <section class="ff-stage">
                <div class="ff-map-wrap">
                    <div class="fp-scope-bar ff-map-bar">
                        <span class="fp-scope-title">FOLLOWING <span id="ff-map-title">--</span></span>
                        <span class="fp-scope-actions">
                            <button id="ff-zoom-in" class="fp-mini" type="button" title="Zoom in">+</button>
                            <button id="ff-zoom-out" class="fp-mini" type="button" title="Zoom out">&minus;</button>
                            <button id="ff-fit-route" class="fp-mini" type="button" title="Fit the planned route">FIT ROUTE</button>
                            <button id="ff-follow" class="fp-mini fp-toggle is-on" type="button" title="Keep the aircraft centred">FOLLOW A/C</button>
                            <span id="ff-scope-status" class="fp-scope-status"></span>
                        </span>
                    </div>
                    <svg id="ff-plan-view" class="fp-plan-view" preserveAspectRatio="xMidYMid slice"></svg>
                </div>

                <aside class="ff-side">
                    <div class="fp-card">
                        <div class="fp-card-title">FLIGHT PLAN</div>
                        <div id="ff-plan" class="ff-plan"></div>
                    </div>
                    <div class="fp-card">
                        <div class="fp-card-title">ROUTE</div>
                        <div id="ff-route" class="ff-route"></div>
                    </div>
                    <div class="fp-card">
                        <div class="fp-card-title">NEARBY TRAFFIC</div>
                        <div class="fp-hint">
                            Measured from the same feed positions the radar draws, with
                            your own aircraft advanced between reports. An advisory,
                            not a separation standard.
                        </div>
                        <div id="ff-traffic" class="ff-traffic"></div>
                    </div>
                </aside>
            </section>
        </div>
    </main>

    <a id="credits" href="about.html">Credits &amp; License · ATASOFT</a>
</body>

</html>
