<?php
require_once __DIR__ . '/inc/auth/page-guard.php';
require_once __DIR__ . '/inc/update-guard.php';
// ATASOFT ATC24 Radar - Sky Art Maker.
//
// The page for drawing a picture in the sky with a temporary route. There is no
// flight plan, no filed route and no new endpoint: you type your normal
// callsign, click points on the radar and the page turns those clicks into a
// temporary waypoint route, then reads the SAME live feed the radar reads
// (data.php) and gives you the LIVE heading direct to the point you are flying
// to next - recomputed ten times a second, and carried between the one-second
// position reports by the same gliding position the Follow Flight page uses
// (src/livePosition.js), so the heading, the distance and the turn all move with
// the aircraft instead of stepping once a second.
//
// Which point is "next" comes from the shared route sequencing in
// src/flightPlanCore.js (legBehind/advanceCursor) - the same rule the planner
// and the follow page use: a point is only ever marked flown when the aircraft
// is really past it (on it inside the waypoint radius, or measurably beyond it
// along the leg that reaches it), and a point already behind the aircraft is
// always handed over. So a point that is still ahead is never written off, and a
// point that is behind never keeps the heading pointing backwards.
//
// Drawing is local: the points live in this browser (localStorage) and in the
// share link the page builds from them. Nothing is filed and nothing is sent.
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Sky Art Maker - ATC24 Radar - ATASOFT</title>
    <meta name="description" content="Draw a picture in the sky: click points on the radar to build a temporary waypoint route and fly it with a live direct-to-waypoint heading." />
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
    <link rel="stylesheet" href="public/style-skyart.css?v=<?= @filemtime(__DIR__ . '/public/style-skyart.css') ?: time() ?>" <?= atasoft_sri('public/style-skyart.css') ?>>

<script src="/public/radar-config.js?v=<?= @filemtime(__DIR__ . '/public/radar-config.js') ?: time() ?>"></script>
    <script type="module" src="src/skyArt.js?v=<?= @filemtime(__DIR__ . '/src/skyArt.js') ?: time() ?>" <?= atasoft_sri('src/skyArt.js') ?>></script>
</head>

<body class="fp-body sa-body">
    <div id="top-bar" class="fp-topbar">
        <a id="name" class="fp-brand" href="index.php" aria-label="ATC24 Radar by ATASOFT">
            <span class="fp-brand-mark" aria-hidden="true"><i></i></span>
            <span class="fp-brand-name">ATC24 <b>RADAR</b></span>
            <span class="fp-brand-by">ATASOFT</span>
        </a>
        <div class="fp-nav">
            <a class="menu-button fp-navlink" href="index.php">&larr; RADAR</a>
            <a class="menu-button fp-navlink" href="flight-planner.php">FLIGHT PLANNER</a>
            <a class="menu-button fp-navlink" href="follow-flight.php">FOLLOW FLIGHT</a>
            <span class="menu-button fp-navlink fp-navlink-active">SKY ART</span>
            <a class="menu-button fp-navlink" href="atis.php">ATIS</a>
            <a class="menu-button fp-navlink" href="about.html">ABOUT</a>
            <a class="menu-button fp-navlink" href="https://github.com/atasoftofficial/atc24radar/"
                target="_blank" rel="noopener" title="Complete source code - GPL-3.0">SOURCE</a>
        </div>
        <div class="fp-topbar-spacer"></div>
        <div id="sa-status" class="atasoft-status" title="Aircraft data connection status">
            <span class="atasoft-status__dot" data-state="connecting"></span>
            <span class="atasoft-status__label">CONNECTING</span>
        </div>
    </div>

    <main class="sa-main">
        <!-- The controls. The callsign is the normal one (the one the radar
             shows), and the buttons are the whole editing model: there is no
             route table to fill in, because the route IS the picture. -->
        <section class="sa-bar">
            <label class="sa-field">
                <span class="sa-field-label">YOUR CALLSIGN</span>
                <input id="sa-callsign" class="sa-input" type="text" autocomplete="off" spellcheck="false"
                    maxlength="32" placeholder="e.g. KAL27ER" aria-label="Your callsign in the live feed" />
            </label>
            <span id="sa-match" class="sa-chip" title="Whether your aircraft has been found in the live feed">NO AIRCRAFT YET</span>
            <span class="sa-bar-spacer"></span>
            <button id="sa-undo" class="sa-btn" type="button" title="Remove the last point you placed">UNDO POINT</button>
            <button id="sa-close" class="sa-btn" type="button" title="Close the shape: add the first point again as the last one">CLOSE SHAPE</button>
            <button id="sa-clear" class="sa-btn sa-btn-danger" type="button" title="Remove every point">CLEAR</button>
            <button id="sa-finish" class="sa-btn sa-btn-primary" type="button" title="The drawing is complete - stop adding points and fly it">FINISH DRAWING</button>
            <button id="sa-route-only" class="sa-btn sa-btn-toggle is-off" type="button"
                title="Hide the project's own waypoints and charts, so only your drawing is on the map">ROUTE ONLY</button>
        </section>

        <!-- The glance block: the heading to fly RIGHT NOW (direct to the point
             being flown to), the point itself, how much of the drawing is done,
             and the state of the flight the page is following. -->
        <section class="sa-hud" aria-live="polite">
            <div class="sa-tile" id="sa-tile-hdg">
                <span class="sa-tile-label">Required heading (direct to point)</span>
                <span class="sa-tile-headline">
                    <span class="sa-tile-value" id="sa-hdg">---</span>
                    <span class="sa-turn" id="sa-turn"></span>
                </span>
                <span class="sa-tile-sub" id="sa-hdg-sub">waiting for the aircraft</span>
            </div>
            <div class="sa-tile sa-tile-wide" id="sa-tile-point">
                <span class="sa-tile-label">Next point</span>
                <span class="sa-tile-value" id="sa-point">---</span>
                <span class="sa-tile-sub" id="sa-point-sub">nothing drawn yet</span>
            </div>
            <div class="sa-tile" id="sa-tile-draw">
                <span class="sa-tile-label">Drawing</span>
                <span class="sa-tile-value" id="sa-draw">0 / 0</span>
                <span class="sa-tile-sub" id="sa-draw-sub">click the map to place a point</span>
            </div>
            <div class="sa-tile" id="sa-tile-flight">
                <span class="sa-tile-label">Flight · current</span>
                <span class="sa-tile-value sa-tile-value-small" id="sa-flight">---</span>
                <span class="sa-tile-sub" id="sa-flight-sub">not matched</span>
            </div>
        </section>

        <div id="sa-advisory" class="sa-advisory" aria-live="polite"></div>

        <section class="sa-stage">
            <div class="sa-map-wrap">
                <div class="fp-scope-bar sa-map-bar">
                    <span class="fp-scope-title">SKY ART <span id="sa-map-title">--</span></span>
                    <span class="fp-scope-actions">
                        <button id="sa-zoom-in" class="fp-mini" type="button" title="Zoom in">+</button>
                        <button id="sa-zoom-out" class="fp-mini" type="button" title="Zoom out">&minus;</button>
                        <button id="sa-fit-art" class="fp-mini" type="button" title="Fit the whole drawing">FIT ART</button>
                        <button id="sa-follow" class="fp-mini fp-toggle is-on" type="button" title="Keep your aircraft centred">FOLLOW A/C</button>
                        <span id="sa-scope-status" class="fp-scope-status"></span>
                    </span>
                </div>
                <svg id="sa-plan-view" class="fp-plan-view" preserveAspectRatio="xMidYMid slice"></svg>
                <div class="sa-scope-hint">
                    Click the map to place a point. Drag to pan, wheel (or + / &minus;) to zoom.
                    Points are numbered in the order you place them - that order is the route.
                </div>
            </div>

            <aside class="sa-side">
                <div class="fp-card">
                    <div class="fp-card-title">ART ROUTE</div>
                    <div class="fp-hint">
                        The order you clicked. A point turns <strong>flown</strong> only when your
                        aircraft is really past it; the next one is always the point ahead.
                        How close you have to be counts in the drawing's own scale: half the
                        distance to the next point, up to a mile. Two points the drawing cannot
                        tell apart - the row says <span class="sa-route-same">&asymp; ART-1</span> -
                        are passed together, in one step, and never before you are there.
                    </div>
                    <div id="sa-route" class="sa-route"></div>
                </div>
                <div class="fp-card">
                    <div class="fp-card-title">SHARE THE DRAWING</div>
                    <div class="fp-hint">
                        The drawing is a list of coordinates, so the link below rebuilds the
                        whole picture for anyone who opens it. The image is the map as you see
                        it. Nothing is uploaded - the link carries the points itself.
                    </div>
                    <div class="sa-share-actions">
                        <button id="sa-copy-link" class="fp-button fp-button-primary" type="button">COPY SHARE LINK</button>
                        <button id="sa-copy-image" class="fp-button" type="button">COPY IMAGE</button>
                        <button id="sa-save-png" class="fp-button" type="button">SAVE PNG</button>
                    </div>
                    <div id="sa-share-note" class="sa-share-note"></div>
                </div>
                <div class="fp-card">
                    <div class="fp-card-title">HOW TO FLY IT</div>
                    <ol class="sa-help">
                        <li>Type your callsign, then click points ahead of the aircraft - the shape
                            you want to draw.</li>
                        <li>Fly the <strong>direct heading</strong> in the first box. It is measured to
                            the next unflown point from your live position, and it is corrected as the
                            feed updates.</li>
                        <li>Press <strong>FINISH DRAWING</strong> when the shape is complete, and
                            <strong>ROUTE ONLY</strong> to see just your own route on the map.</li>
                    </ol>
                </div>
            </aside>
        </section>
    </main>

    <a id="credits" href="about.html">Credits &amp; License · ATASOFT</a>
</body>

</html>
