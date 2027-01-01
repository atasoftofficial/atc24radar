<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/updates.php';
require_once __DIR__ . '/inc/desktop.php';
require_once __DIR__ . '/inc/public-shell.php';
require_once __DIR__ . '/inc/icons.php';

$version = atasoft_desktop_latest_version();
$manifest = atasoft_desktop_manifest($version);
$installerExists = ($manifest !== null) && is_file(atasoft_desktop_release_dir($version) . '/ATC24RadarInstaller.exe');
$sizeMb = $manifest !== null ? number_format(((int) $manifest['total_bytes']) / 1048576, 1) : '—';
$releases = array_slice(atasoft_update_releases(), 0, 9);
$releaseNotes = $manifest !== null ? $manifest['notes'] : [];
$hasUninstaller = in_array('ATC24Uninstaller.exe', array_column($manifest['files'] ?? [], 'path'), true)
    && is_file(atasoft_desktop_release_dir($version) . '/ATC24Uninstaller.exe');
$previous = [];
foreach (atasoft_desktop_archive_versions() as $archive) {
    if ($archive['version'] === $version) {
        continue;
    }
    $stamp = $archive['released_at'] !== '' ? strtotime($archive['released_at']) : false;
    $previous[] = [
        'version' => $archive['version'],
        'date' => $stamp !== false ? gmdate('d M Y', $stamp) : '',
        'size' => number_format(((int) $archive['total_bytes']) / 1048576, 1),
        'uninstaller' => (bool) $archive['uninstaller'],
    ];
}

function dlx(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>
<!doctype html>
<html lang="en">
<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Download ATC24 Radar v<?= dlx($version) ?> | Native Windows ATC App</title>
    <meta name="description" content="Download the native Windows 10 and 11 ATC24 Radar app: live scope, ATIS board, flight planner, replay and automatic updates in one installer." />
    <?php atasoft_public_meta('/download', 'Download ATC24 Radar v' . $version . ' | Native Windows ATC App', 'Download the native Windows 10 and 11 ATC24 Radar app: live scope, ATIS board, flight planner, replay and automatic updates in one installer.'); ?>
    <meta name="theme-color" content="#060b14" />
    <link rel="icon" href="public/assets/favicon.svg?v=8.7.7" type="image/svg+xml" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-v10-pages.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-pages.css') ?: time() ?>" />
    <link rel="stylesheet" href="public/style-download.css?v=<?= @filemtime(__DIR__ . '/public/style-download.css') ?: time() ?>">
</head>
<body class="public-body dl-body">
<nav class="dl-nav" aria-label="Main navigation">
    <img class="dl-mark" src="/logo.png" alt="ATC24 Radar by ATASOFT" width="2172" height="724" decoding="async" />
    <span class="dl-by">by ATASOFT</span>
    <div class="spacer"></div>
    <a class="dl-link" href="/">RADAR</a>
    <a class="dl-link" href="/atis">ATIS</a>
    <a class="dl-link" href="/flight-planner">PLANNER</a>
    <a class="dl-link" href="/replay">REPLAY</a>
    <a class="dl-link" href="/status">STATUS</a>
    <a class="dl-link" href="/guide">GUIDE</a>
    <a class="dl-link" href="/about">ABOUT</a>
</nav>

<main class="dl-main" id="public-content">
<header class="dl-hero">
    <div>
        <div class="dl-eyebrow">WINDOWS 10 &amp; 11 · x64 · NATIVE</div>
        <h1>Your scope.<br /><span>Off the browser.</span></h1>
        <p class="dl-lead">ATC24 Radar Desktop is the same radar, ATIS board, flight board, planner and replay you know — rebuilt as a native Direct2D application. The split workspace now includes ATC24Browser, an embedded Chromium pane for YouTube and the open web, while the radar domain stays blocked in it by design.</p>
        <div class="dl-cta">
            <a class="dl-button dl-primary" href="/download/latest-version">
                <?= atasoft_icon('arrow') ?>
                <?= $installerExists ? 'DOWNLOAD ATC24 APP' : 'DOWNLOAD INSTALLER' ?>
            </a>
            <a class="dl-button dl-secondary" href="/">OPEN WEB RADAR</a>
        </div>
        <p class="dl-meta">v<?= dlx($version) ?> · <?= dlx($sizeMb) ?> MB installed · one-file installer · automatic update checks</p>
    </div>
    <div class="dl-scope" aria-hidden="true">
        <div class="grid"></div><div class="dl-ring"></div><div class="dl-ring r2"></div><div class="dl-ring r3"></div>
        <div class="dl-sweep"></div>
        <div class="top"><span>IRFD · 20 NM</span><span>LIVE · UTC</span></div>
        <div class="dl-ac a"></div><div class="dl-ac b"></div><div class="dl-ac c"></div>
        <div class="dl-tag t1">ANZ193 · 16,900</div><div class="dl-tag t2">QFA281 · 7,200</div><div class="dl-tag t3">DLH670 · 31,000</div>
        <div class="bottom"><span><b>●</b> 18 AIRCRAFT</span><span>14 CONTROLLERS</span><span>ATIS K</span><span>v<?= dlx($version) ?></span></div>
    </div>
</header>

<section class="dl-section" aria-labelledby="desktop-downloads-title" id="downloads">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-downloads-title">Download ATC24 Radar v<?= dlx($version) ?> for Windows</h2>
            <p class="sub">Signed Windows package for v<?= dlx($version) ?>: installer, uninstaller and the signed manifest it is verified against.</p>
        </div>
    </div>
    <div class="dl-downloads">
        <div class="dl-download">
            <span class="num">INSTALLER</span>
            <h3>ATC24RadarInstaller-<?= dlx($version) ?>.exe</h3>
            <p>Installs or upgrades ATC24 Radar v<?= dlx($version) ?> on Windows 10 and 11 (x64). The manifest, every application file and the WebView2 loader travel inside this package: <?= dlx($sizeMb) ?> MB installed.</p>
            <a class="dl-button dl-primary" href="/download/latest-version"><?= atasoft_icon('arrow') ?> DOWNLOAD INSTALLER</a>
        </div>
        <div class="dl-download">
            <span class="num">UNINSTALLER</span>
            <h3>ATC24Uninstaller-<?= dlx($version) ?>.exe</h3>
            <p>Standalone removal tool for v<?= dlx($version) ?>. It closes ATC24 Radar and the background updater, removes the program files, shortcuts, protocol and Windows registration, and keeps your settings in %LOCALAPPDATA%\ATC24 Radar.</p>
            <?php if ($hasUninstaller): ?>
            <a class="dl-button dl-secondary" href="/api/v24/installer.php?action=uninstaller&amp;version=<?= dlx(rawurlencode($version)) ?>">DOWNLOAD UNINSTALLER</a>
            <?php else: ?>
            <span class="dl-chip">NOT IN THIS BUILD</span>
            <?php endif; ?>
        </div>
        <div class="dl-download">
            <span class="num">SIGNED MANIFEST</span>
            <h3>manifest.json</h3>
            <p>Signed release manifest for v<?= dlx($version) ?>: version, channel, release notes, and the exact size and SHA-256 of all <?= count($manifest['files'] ?? []) ?> files (<?= dlx($sizeMb) ?> MB).</p>
            <?php if ($manifest !== null): ?>
            <a class="dl-button dl-secondary" href="/api/v24/installer.php?action=manifest&amp;version=<?= dlx(rawurlencode($version)) ?>">OPEN MANIFEST</a>
            <?php endif; ?>
        </div>
    </div>
</section>

<?php if ($releaseNotes !== []): ?>
<section class="dl-section" aria-labelledby="desktop-notes-title" id="release-notes">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-notes-title">What is new in v<?= dlx($version) ?></h2>
            <p class="sub">Release notes shipped inside the signed v<?= dlx($version) ?> manifest.</p>
        </div>
    </div>
    <ul class="dl-notes">
        <?php foreach ($releaseNotes as $note): ?>
            <li><?= dlx((string) $note) ?></li>
        <?php endforeach; ?>
    </ul>
</section>
<?php endif; ?>

<section class="dl-section" aria-labelledby="desktop-features-title">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-features-title">Built for the desk</h2>
            <p class="sub">One window, split panes and a native scope that stays out of the browser.</p>
        </div>
    </div>
    <div class="dl-cards">
        <div class="dl-card"><div class="dl-card-top"><span class="num">01 / SCOPE</span><?= atasoft_icon('radar') ?></div><h3>Native Direct2D radar</h3><p>Live traffic, trails, altitude colouring, airport diagrams, the published chart and a selectable aircraft card — drawn by the GPU, not a browser engine.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">02 / WORKSPACE</span><?= atasoft_icon('sliders') ?></div><h3>Split RADAR + ATIS</h3><p>Two independently updating panes with a divider you can drag. Widen the scope, shrink the ATIS board, or swap the second pane to board, replay or status.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">03 / ACCOUNT</span><?= atasoft_icon('lock') ?></div><h3>Browser sign-in, app session</h3><p>Discord handles the account in your default browser. The app receives a revocable 15-day session through a one-time PKCE code — never your password.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">04 / UPDATES</span><?= atasoft_icon('arrow') ?></div><h3>Changed files only</h3><p>ATC24RadarUpdater checks once a minute. It downloads only files whose SHA-256 changed, verifies every byte, then swaps them in after you choose to update.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">05 / PRESENCE</span><?= atasoft_icon('radio') ?></div><h3>Discord Rich Presence</h3><p>Your current ATC position appears on your Discord profile with the ATC24 Radar mark and a download button for other controllers.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">06 / STATUS</span><?= atasoft_icon('status') ?></div><h3>Same status as the site</h3><p>Overload, maintenance and open incidents are pulled from the same public status feed the website shows, with the same red banner and retry guidance.</p></div>
        <div class="dl-card"><div class="dl-card-top"><span class="num">07 / BROWSER</span><?= atasoft_icon('book') ?></div><h3>ATC24Browser in the split</h3><p>Open YouTube, YouTube Music or the open web in a Chromium pane without a Google account. atc24radar.atasoft.xyz and its subdomains are blocked in this browser.</p></div>
    </div>
</section>

<section class="dl-section" aria-labelledby="desktop-requirements-title">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-requirements-title">What you need</h2>
            <p class="sub">The installer checks the version and refuses to install on an unsupported system.</p>
        </div>
    </div>
    <div class="dl-req">
        <div><b>OS</b><span>Windows 10 1809+ or Windows 11, x64</span></div>
        <div><b>DISK</b><span>About <?= dlx($sizeMb) ?> MB in Program Files (x86)</span></div>
        <div><b>NETWORK</b><span>HTTPS access to atc24radar.atasoft.xyz</span></div>
        <div><b>ACCOUNT</b><span>Verified ATC24 Radar account with Discord</span></div>
        <div><b>BROWSER</b><span>Microsoft Edge WebView2 Runtime; Windows 11 and most Windows 10 PCs already have it, and the app links to the Microsoft installer if not</span></div>
    </div>
</section>

<section class="dl-section" aria-labelledby="desktop-history-title">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-history-title">Release history</h2>
            <p class="sub">Every release stays listed here. The installer always serves the newest payload.</p>
        </div>
    </div>
    <div class="dl-history">
        <?php foreach ($releases as $index => $release): ?>
            <div class="dl-release">
                <div class="v">v<?= dlx((string) $release['version']) ?><small><?= dlx((string) $release['date']) ?></small></div>
                <div>
                    <h3><?= dlx((string) $release['title']) ?></h3>
                    <p><?= dlx(mb_strimwidth((string) $release['summary'], 0, 230, '…')) ?></p>
                </div>
                <span class="dl-badge"><?= $index === 0 ? 'LATEST' : 'ARCHIVE' ?></span>
            </div>
        <?php endforeach; ?>
    </div>
</section>

<section class="dl-section" aria-labelledby="desktop-previous-title" id="previous-versions">
    <div class="dl-section-head">
        <div>
            <h2 id="desktop-previous-title">Previous versions</h2>
            <p class="sub">Every earlier Windows release stays downloadable: the installer, the uninstaller where the release shipped one, and its manifest. Old release files are never deleted.</p>
        </div>
    </div>
    <div class="dl-archives">
        <?php foreach ($previous as $entry): ?>
            <div class="dl-archive">
                <div class="v">v<?= dlx($entry['version']) ?><small><?= dlx($entry['date']) ?> · <?= dlx($entry['size']) ?> MB</small></div>
                <div class="links">
                    <a class="dl-chip" href="/api/v24/installer.php?action=download&amp;version=<?= dlx(rawurlencode($entry['version'])) ?>">INSTALLER</a>
                    <?php if ($entry['uninstaller']): ?>
                    <a class="dl-chip" href="/api/v24/installer.php?action=uninstaller&amp;version=<?= dlx(rawurlencode($entry['version'])) ?>">UNINSTALLER</a>
                    <?php endif; ?>
                    <a class="dl-chip" href="/api/v24/installer.php?action=manifest&amp;version=<?= dlx(rawurlencode($entry['version'])) ?>">MANIFEST</a>
                </div>
            </div>
        <?php endforeach; ?>
    </div>
</section>
</main>

<footer class="dl-footer">
    <span>© <?= date('Y') ?> ATASOFT · ATC24 Radar v<?= dlx(atasoft_version()) ?> · GPL-3.0</span>
    <span>
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <a href="/cookie-policy">Cookies</a>
        <a href="/acceptable-use-policy">Acceptable use</a>
        <a href="/intellectual-property-policy">Intellectual property</a>
        <a href="/security-policy">Security</a>
        <a href="/refund-policy">Refunds</a>
        <a href="/reporting-policy">Reporting</a>
        <a href="/status">Status</a>
        <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source</a>
    </span>
</footer>
</body>
</html>
