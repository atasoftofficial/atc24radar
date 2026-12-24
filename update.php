<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/page-guard.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/updates.php';

$e = static fn(string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$latest = atasoft_latest_update();
$releases = atasoft_update_releases();
$latestVersion = $latest ? (string) ($latest['version'] ?? '') : '';
$nextPath = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));
$userId = (int) ($atasoftUser['id'] ?? 0);
$wasUnread = $latestVersion !== '' && !atasoft_update_is_read($userId, $latestVersion);
$markedRead = $latestVersion !== '' && atasoft_update_mark_read($userId, $latestVersion);
$previous = array_values(array_filter($releases, static fn(array $release): bool => (string) ($release['version'] ?? '') !== $latestVersion));
$displayName = trim((string) ($atasoftUser['global_name'] ?? '')) ?: (string) ($atasoftUser['username'] ?? 'Controller');
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Release &amp; patch notes · ATC24 Radar by ATASOFT</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" <?= atasoft_sri('public/style-auth.css') ?>>
    <link rel="stylesheet" href="public/style-update.css?v=<?= @filemtime(__DIR__ . '/public/style-update.css') ?: time() ?>" <?= atasoft_sri('public/style-update.css') ?>>
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" <?= atasoft_sri('public/style-gold.css') ?>>
</head>

<body class="auth-body auth-body-update" data-radar-mode="gold-transparent">
    <div class="auth-update-shell">
        <header class="auth-nav auth-update-nav auth-nav-center">
            <a class="auth-brand auth-brand-link" href="/" aria-label="ATASOFT ATC24 Radar">
                <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div class="auth-nav-meta">
                <span class="auth-live-dot" aria-hidden="true"></span>
                <span><?= $e($displayName) ?></span>
                <span class="auth-nav-divider" aria-hidden="true"></span>
                <form method="post" action="/logout" class="auth-update-logout">
                    <input type="hidden" name="csrf" value="<?= $e(atasoft_auth_csrf($atasoftAuth)) ?>" />
                    <button type="submit" class="auth-nav-link">Sign out</button>
                </form>
            </div>
        </header>

        <main class="auth-update-main">
            <section class="auth-update-hero" aria-labelledby="update-title">
                <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> What's new · release &amp; patch notes</p>
                <div class="auth-update-hero-line">
                    <h1 id="update-title">ATC24 Radar <span class="auth-gradient-text">v<?= $e(atasoft_version()) ?></span></h1>
                    <span class="auth-update-badge">BUILD <?= $e(atasoft_version()) ?></span>
                </div>
                <p class="auth-update-sub">
                    <?= $e((string) ($latest['summary'] ?? 'A new ATC24 Radar build is ready.')) ?>
                </p>
                <div class="auth-update-meta">
                    <span><strong>Release</strong> <?= $e($latestVersion) ?></span>
                    <span><strong>Published</strong> <?= $e((string) ($latest['date'] ?? '')) ?></span>
                    <span><strong>Read receipt</strong> <?= $markedRead ? 'saved for this account' : 'will be saved on this visit' ?></span>
                </div>
            </section>

            <?php if ($latest): ?>
                <article class="auth-update-card auth-update-current">
                    <header class="auth-update-release-head">
                        <div>
                            <p class="auth-update-kicker">Current release</p>
                            <h2><?= $e((string) ($latest['title'] ?? 'Release notes')) ?></h2>
                        </div>
                        <span class="auth-update-pill">v<?= $e($latestVersion) ?></span>
                    </header>

                    <div class="auth-update-sections">
                        <?php foreach (($latest['sections'] ?? []) as $section): ?>
                            <section class="auth-update-section">
                                <h3><?= $e((string) ($section['heading'] ?? '')) ?></h3>
                                <ul>
                                    <?php foreach (($section['items'] ?? []) as $item): ?>
                                        <li><?= $e((string) $item) ?></li>
                                    <?php endforeach; ?>
                                </ul>
                            </section>
                        <?php endforeach; ?>
                    </div>

                    <a class="auth-update-continue" href="<?= $e($nextPath) ?>">
                        <span>I've read this - take me to the radar</span>
                        <span aria-hidden="true">→</span>
                    </a>
                    <p class="auth-update-note">
                        <?php if ($wasUnread): ?>
                            You are seeing this page because v<?= $e($latestVersion) ?> is new to this account.
                        <?php else: ?>
                            This release was already recorded as read for <?= $e($displayName) ?>.
                        <?php endif; ?>
                        Opening this page marks it as read; the radar will not send you back here until a newer release is published.
                    </p>
                </article>
            <?php else: ?>
                <div class="auth-inline-alert" role="alert">
                    <span class="auth-alert-icon" aria-hidden="true">!</span>
                    <div>
                        <strong>No release notes are available.</strong>
                        <p>The radar is still available; the release feed is empty.</p>
                    </div>
                </div>
                <a class="auth-update-continue" href="/">Take me to the radar →</a>
            <?php endif; ?>

            <?php if ($previous): ?>
                <section class="auth-update-history" aria-labelledby="previous-title">
                    <div class="auth-update-history-head">
                        <p class="auth-update-kicker">Earlier builds</p>
                        <h2 id="previous-title">Previous release notes</h2>
                    </div>
                    <?php foreach ($previous as $release): ?>
                        <details class="auth-update-release">
                            <summary>
                                <span>v<?= $e((string) ($release['version'] ?? '')) ?> · <?= $e((string) ($release['title'] ?? '')) ?></span>
                                <span class="auth-update-summary-date"><?= $e((string) ($release['date'] ?? '')) ?></span>
                            </summary>
                            <p class="auth-update-release-summary"><?= $e((string) ($release['summary'] ?? '')) ?></p>
                            <?php foreach (($release['sections'] ?? []) as $section): ?>
                                <section class="auth-update-section">
                                    <h3><?= $e((string) ($section['heading'] ?? '')) ?></h3>
                                    <ul>
                                        <?php foreach (($section['items'] ?? []) as $item): ?>
                                            <li><?= $e((string) $item) ?></li>
                                        <?php endforeach; ?>
                                    </ul>
                                </section>
                            <?php endforeach; ?>
                        </details>
                    <?php endforeach; ?>
                </section>
            <?php endif; ?>

            <p class="auth-update-footer">
                ATC24 Radar by ATASOFT · release page v<?= $e(atasoft_version()) ?> ·
                <a href="/">radar</a> · <a href="/guide">guide</a> · <a href="/about">about</a>
            </p>
        </main>
    </div>
</body>

</html>
