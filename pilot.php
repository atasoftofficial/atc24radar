<?php
declare(strict_types=1);

// ATASOFT ATC24 Radar - public pilot board.
//
// This page is deliberately readable without a session, like the public ATIS
// board. It includes only the maintenance guard and reads the public
// pilot-data.php endpoint; it never includes inc/auth/* and never touches the
// signed-in radar endpoints.
require_once __DIR__ . '/inc/maintenance.php';
require_once __DIR__ . '/inc/public-shell.php';
atasoft_maintenance_guard();

$airports = require __DIR__ . '/inc/pilot-airports.php';

$icao = strtoupper(trim((string) ($_GET['airport'] ?? 'IRFD')));
if (!preg_match('/^[A-Z]{4}$/', $icao) || !isset($airports[$icao])) {
    $icao = 'IRFD';
}
$airportName = $airports[$icao];

$shareUrl = atasoft_public_origin() . '/pilot?airport=' . $icao;
$qrUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=' . rawurlencode($shareUrl);
$title = 'Live Departures & Arrivals | ' . $icao . ' Pilot Board | ATC24 Radar';
$description = 'Free public pilot board for ' . $airportName . ' (' . $icao . '): live departures and arrivals, published ATIS, runway and weather status, plus a share link. No sign-in.';
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <title><?= htmlspecialchars($title, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></title>
    <meta name="description" content="<?= htmlspecialchars($description, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <?php atasoft_public_meta('/pilot?airport=' . $icao, $title, $description); ?>
    <meta name="theme-color" content="#0a0803" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=8.1.0" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.1.0" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style.css?v=<?= @filemtime(__DIR__ . '/public/style.css') ?: time() ?>" <?= atasoft_sri('public/style.css') ?>>
    <link rel="stylesheet" href="public/style-planner.css?v=<?= @filemtime(__DIR__ . '/public/style-planner.css') ?: time() ?>" <?= atasoft_sri('public/style-planner.css') ?>>
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" <?= atasoft_sri('public/style-gold.css') ?>>
    <link rel="stylesheet" href="public/style-pilot.css?v=<?= @filemtime(__DIR__ . '/public/style-pilot.css') ?: time() ?>" <?= atasoft_sri('public/style-pilot.css') ?>>
    <script type="module" src="src/pilotBoard.js?v=<?= @filemtime(__DIR__ . '/src/pilotBoard.js') ?: time() ?>" <?= atasoft_sri('src/pilotBoard.js') ?>></script>
    <link rel="stylesheet" href="public/style-v10-pages.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-pages.css') ?: time() ?>" <?= atasoft_sri('public/style-v10-pages.css') ?>>
</head>

<body class="fp-body pb-body" data-radar-mode="gold-transparent" data-airport="<?= htmlspecialchars($icao, ENT_QUOTES, 'UTF-8') ?>">
    <header id="top-bar" class="fp-topbar">
        <a id="name" class="atasoft-page-brand" href="/" aria-label="ATC24 Radar by ATASOFT"><img src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" decoding="async" /></a>
        <nav class="fp-nav" aria-label="Pilot pages">
            <a class="menu-button fp-navlink" href="/">RADAR</a>
            <a class="menu-button fp-navlink" href="/atis">ATIS BOARD</a>
            <a class="menu-button fp-navlink" href="/flight-planner">FLIGHT PLANNER</a>
            <span class="menu-button fp-navlink fp-navlink-active">PILOT BOARD</span>
            <a class="menu-button fp-navlink" href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener" title="Complete source code - GPL-3.0">SOURCE</a>
        </nav>
        <div class="fp-topbar-spacer"></div>
        <div id="pb-status" class="atasoft-status" title="Public pilot data connection status">
            <span class="atasoft-status__dot" data-state="connecting"></span>
            <span class="atasoft-status__label">LOADING</span>
        </div>
    </header>

    <main class="pb-main" id="public-content">
        <section class="pb-hero">
            <div class="pb-hero-copy">
                <p class="pb-kicker">PUBLIC · READ ONLY · NO SIGN-IN</p>
                <h1>Pilot board <span><?= htmlspecialchars($icao, ENT_QUOTES, 'UTF-8') ?></span></h1>
                <p class="pb-lead">
                    Filed departures and arrivals, the published ATIS, runway and weather status for
                    <strong><?= htmlspecialchars($airportName, ENT_QUOTES, 'UTF-8') ?></strong>. It is the same public data
                    the radar uses, without the controller-only tools.
                </p>
            </div>
            <div class="pb-controls">
                <label class="pb-field" for="pb-airport">
                    <span class="pb-label">AIRPORT</span>
                    <select id="pb-airport" class="pb-select">
                        <?php foreach ($airports as $code => $name): ?>
                            <option value="<?= htmlspecialchars($code, ENT_QUOTES, 'UTF-8') ?>"<?= $code === $icao ? ' selected' : '' ?>>
                                <?= htmlspecialchars($code . ' · ' . $name, ENT_QUOTES, 'UTF-8') ?>
                            </option>
                        <?php endforeach; ?>
                    </select>
                </label>
                <button id="pb-refresh" class="menu-button pb-button" type="button" title="Fetch the latest public data">REFRESH</button>
                <button id="pb-copy-top" class="menu-button pb-button" type="button" title="Copy the share link">COPY LINK</button>
            </div>
        </section>

        <section class="pb-status-grid" aria-label="Airport status">
            <article class="pb-card pb-status-card">
                <span class="pb-card-label">ATIS</span>
                <strong id="pb-atis-letter" class="pb-status-value">—</strong>
                <span id="pb-atis-editor" class="pb-card-note">not published</span>
            </article>
            <article class="pb-card pb-status-card">
                <span class="pb-card-label">DEP RWY</span>
                <strong id="pb-dep-runways" class="pb-status-value">—</strong>
                <span class="pb-card-note">published departure runways</span>
            </article>
            <article class="pb-card pb-status-card">
                <span class="pb-card-label">ARR RWY</span>
                <strong id="pb-arr-runways" class="pb-status-value">—</strong>
                <span class="pb-card-note">published arrival runways</span>
            </article>
            <article class="pb-card pb-status-card">
                <span class="pb-card-label">WIND / QNH</span>
                <strong class="pb-status-value"><span id="pb-wind">—</span> <span class="pb-slash">/</span> <span id="pb-qnh">—</span></strong>
                <span class="pb-card-note">transition <span id="pb-transition">—</span></span>
            </article>
            <article class="pb-card pb-status-card pb-status-card--atc">
                <span class="pb-card-label">ATC</span>
                <strong id="pb-atc" class="pb-status-value">no online ATC</strong>
                <span id="pb-queue" class="pb-card-note">queue empty</span>
                <div id="pb-atc-list" class="pb-atc-list" aria-live="polite"></div>
            </article>
        </section>

        <div class="pb-boards">
            <section class="pb-card pb-board">
                <div class="pb-board-head">
                    <h2>Departures</h2>
                    <span class="pb-count"><span id="pb-count-dep">0</span> filed</span>
                </div>
                <div class="pb-table-wrap">
                    <table class="pb-table">
                        <thead>
                            <tr><th>CALLSIGN</th><th>TYPE</th><th>TO</th><th>FL</th><th>ROUTE</th><th>FILED</th></tr>
                        </thead>
                        <tbody id="pb-dep-body">
                            <tr><td colspan="6" class="pb-empty">Loading filed departures…</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>

            <section class="pb-card pb-board">
                <div class="pb-board-head">
                    <h2>Arrivals</h2>
                    <span class="pb-count"><span id="pb-count-arr">0</span> filed</span>
                </div>
                <div class="pb-table-wrap">
                    <table class="pb-table">
                        <thead>
                            <tr><th>CALLSIGN</th><th>TYPE</th><th>FROM</th><th>FL</th><th>ROUTE</th><th>FILED</th></tr>
                        </thead>
                        <tbody id="pb-arr-body">
                            <tr><td colspan="6" class="pb-empty">Loading filed arrivals…</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>
        </div>

        <section class="pb-card pb-atis-card">
            <div class="pb-board-head">
                <h2>Published ATIS</h2>
                <span class="pb-count">verbatim report</span>
            </div>
            <pre id="pb-atis-text" class="pb-atis-text">Loading the published ATIS…</pre>
        </section>

        <section class="pb-card pb-share-card">
            <div class="pb-share-copy">
                <p class="pb-kicker">SHARE THIS BOARD</p>
                <h2>Send the field, not a screenshot.</h2>
                <p>The link opens this airport's public board. The QR code encodes the same link.</p>
                <div class="pb-share-row">
                    <input id="pb-share-url" class="pb-share-input" type="text" readonly value="<?= htmlspecialchars($shareUrl, ENT_QUOTES, 'UTF-8') ?>" aria-label="Share link" />
                    <button id="pb-copy" class="menu-button pb-button" type="button">COPY LINK</button>
                </div>
            </div>
            <div class="pb-qr-wrap">
                <img id="pb-qr" class="pb-qr" src="<?= htmlspecialchars($qrUrl, ENT_QUOTES, 'UTF-8') ?>" width="220" height="220" loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="QR code for the public pilot board at <?= htmlspecialchars($icao, ENT_QUOTES, 'UTF-8') ?>" />
                <span id="pb-qr-note" class="pb-qr-note" hidden>QR image unavailable; use the link.</span>
            </div>
        </section>

        <p class="pb-updated" id="pb-updated" aria-live="polite">Waiting for data</p>
        <p class="pb-foot">
            Public, read-only data from ATC24's community feeds. Filed plans are not live radar contacts.
            Unofficial and not affiliated with PTFS/ATC24 or Roblox.
        </p>
        <p class="pb-foot">
            <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookie-policy">Cookies</a> ·
            <a href="/acceptable-use-policy">Acceptable use</a> · <a href="/intellectual-property-policy">Intellectual property</a> ·
            <a href="/security-policy">Security</a> · <a href="/refund-policy">Refunds</a> ·
            <a href="/reporting-policy">Reporting</a>
        </p>
    </main>

    <noscript>
        <p class="pb-noscript">This page needs JavaScript to refresh the public pilot data.</p>
    </noscript>
</body>

</html>
