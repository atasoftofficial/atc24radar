<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - one public status record (/status/ATC24RDR-...).
 *
 * Public and maintenance-proof like /status itself. The reference is the only
 * key; an unknown reference answers 404 with a link back instead of a blank
 * page.
 */

require_once __DIR__ . '/../inc/waf-boot.php';
require_once __DIR__ . '/../inc/status.php';
require_once __DIR__ . '/../inc/public-shell.php';

atasoft_status_sync_maintenance();

$e = static fn (string $value): string => atasoft_status_e($value);
$id = strtoupper(trim((string) ($_GET['id'] ?? '')));
if ($id === '') {
    $path = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?: '');
    if (preg_match('#/status/(ATC24RDR-[A-Za-z0-9]{8}-[A-Za-z0-9]{7})/?$#', $path, $match) === 1) {
        $id = strtoupper($match[1]);
    }
}
$event = $id !== '' ? atasoft_status_find($id) : null;
if ($event === null) {
    http_response_code(404);
}
$version = atasoft_version();
$logoVersion = @filemtime(__DIR__ . '/../logo.png') ?: time();
$open = $event !== null && ($event['state'] ?? '') !== 'resolved';
$updates = $event !== null && is_array($event['updates'] ?? null) ? array_reverse($event['updates']) : [];
if ($event !== null) {
    $recordTitle = trim((string) $event['title']);
    $recordType = atasoft_status_type_label((string) $event['type']);
    $recordState = atasoft_status_state_label((string) $event['state']);
    $metaTitleBase = 'ATC24 Radar Status | ' . $recordTitle . ' | ' . $recordType . ' ' . $recordState;
    if (mb_strlen($metaTitleBase) < 50) {
        $metaTitleBase .= ' | ATASOFT';
    }
    $metaTitle = mb_strimwidth($metaTitleBase, 0, 60, '');
    $metaDescription = mb_strimwidth(
        'ATC24 Radar public status record for ' . $recordTitle . ' (' . $recordType . ', ' . $recordState
            . '). Read the affected systems, key timings and the full update timeline for this event. Updated by ATASOFT.',
        0,
        160,
        ''
    );
} else {
    $metaTitle = 'Status Record Not Found | ATC24 Radar Public Status';
    $metaDescription = 'The ATC24 Radar status record you requested does not exist. It may be an old or mistyped reference. Open the status page to see current service updates.';
}
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title><?= $e($metaTitle) ?></title>
    <meta name="description" content="<?= $e($metaDescription) ?>" />
    <?php if ($event !== null): ?>
        <?php atasoft_public_meta('/status/' . $id, $metaTitle, $metaDescription, 'article'); ?>
    <?php else: ?>
    <meta name="robots" content="noindex, nofollow" />
    <?php endif; ?>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="../public/assets/favicon.svg?v=8.1.0" />
    <link rel="apple-touch-icon" href="../public/assets/apple-touch-icon.png?v=8.1.0" />
    <?php require __DIR__ . '/../inc/fonts.php'; ?>
    <link rel="stylesheet" href="../public/style-status.css?v=<?= @filemtime(__DIR__ . '/../public/style-status.css') ?: time() ?>" />
    <link rel="stylesheet" href="../public/style-v10-pages.css?v=<?= @filemtime(__DIR__ . '/../public/style-v10-pages.css') ?: time() ?>" />
</head>

<body class="status-body">
    <header class="status-top">
        <a class="status-brand" href="/" aria-label="ATC24 Radar by ATASOFT">
            <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
        </a>
        <nav class="status-nav" aria-label="Status navigation">
            <a href="/status">Status</a>
            <a href="/">Radar</a>
            <a href="/update">Release notes</a>
            <span class="status-build">v<?= $e($version) ?></span>
        </nav>
    </header>

    <main class="status-main" id="public-content">
        <?php if ($event === null): ?>
            <section class="status-hero status-tone-info">
                <div class="status-hero-copy">
                    <p class="status-kicker">ATC24 Radar · status reference</p>
                    <h1>That status record does not exist</h1>
                    <p class="status-hero-sub">
                        No record matches <code><?= $e($id !== '' ? $id : 'the requested address') ?></code>. References look like
                        <code>ATC24RDR-XXXXXXXX-XXXXXXX</code> and are shown on every status page.
                    </p>
                </div>
            </section>
            <p class="status-updated"><a href="/status">← Back to the status page</a></p>
        <?php else: ?>
            <article class="status-hero status-record status-tone-<?= $open ? ($event['type'] === 'maintenance' ? 'warn' : 'bad') : 'ok' ?>">
                <div class="status-hero-copy">
                    <p class="status-kicker">
                        <span class="status-dot" aria-hidden="true"></span>
                        <?= $e(atasoft_status_type_label((string) $event['type'])) ?>
                        <span aria-hidden="true">·</span>
                        <?= $e(atasoft_status_state_label((string) $event['state'])) ?>
                        <span aria-hidden="true">·</span>
                        <?= $e(atasoft_status_severity_label((string) $event['severity'])) ?>
                        <?php if ($open && atasoft_status_hides_timing($event)): ?>
                            <span class="status-tag status-tag-now">Now</span>
                        <?php endif; ?>
                    </p>
                    <h1><?= $e((string) $event['title']) ?></h1>
                    <p class="status-hero-sub"><?= $e((string) $event['summary']) ?></p>
                    <p class="status-record-ref">Reference <code><?= $e((string) $event['id']) ?></code></p>
                </div>
            </article>

            <section class="status-record-grid" aria-label="Record details">
                <?php if (atasoft_status_hides_timing($event)): ?>
                    <div class="status-record-box"><span>Started</span><strong>Not published</strong></div>
                    <div class="status-record-box"><span><?= $open ? 'Expected end' : 'Resolved' ?></span><strong>Not published</strong></div>
                    <div class="status-record-box"><span><?= $open ? 'Open for' : 'Duration' ?></span><strong>Not published</strong></div>
                <?php else: ?>
                    <div class="status-record-box">
                        <span>Started</span>
                        <strong><?= $e(atasoft_status_time_label((int) $event['started_at'])) ?></strong>
                    </div>
                    <div class="status-record-box">
                        <span><?= $open ? 'Expected end' : 'Resolved' ?></span>
                        <strong><?= $open
                            ? ($event['expected_end'] > 0 ? $e(atasoft_status_date_label((int) $event['expected_end'])) : 'Not announced')
                            : $e(atasoft_status_time_label((int) $event['resolved_at'])) ?></strong>
                    </div>
                    <div class="status-record-box">
                        <span><?= $open ? 'Open for' : 'Duration' ?></span>
                        <strong><?= $e(atasoft_status_duration((int) $event['started_at'], $open ? 0 : (int) $event['resolved_at'])) ?></strong>
                    </div>
                <?php endif; ?>
                <div class="status-record-box">
                    <span>State</span>
                    <strong class="status-state-<?= $e((string) $event['state']) ?>"><?= $e(atasoft_status_state_label((string) $event['state'])) ?></strong>
                </div>
            </section>

            <section class="status-block" aria-labelledby="affected-title">
                <h2 id="affected-title">What is affected</h2>
                <?php if (empty($event['affected'])): ?>
                    <p class="status-empty">No specific system was listed for this record.</p>
                <?php else: ?>
                    <ul class="status-chips">
                        <?php foreach ((array) $event['affected'] as $item): ?>
                            <li><?= $e((string) $item) ?></li>
                        <?php endforeach; ?>
                    </ul>
                <?php endif; ?>
                <p class="status-updated">
                    <?php if ($open): ?>
                        This record is still open. The radar's own maintenance screen and <a href="/status">the status page</a>
                        remain reachable while it lasts, and the expected end is updated here if it changes.
                    <?php else: ?>
                        This record is closed. The radar and the systems listed above are available again.
                    <?php endif; ?>
                </p>
            </section>

            <section class="status-block" aria-labelledby="timeline-title">
                <div class="status-block-head">
                    <h2 id="timeline-title">Timeline</h2>
                    <span class="status-count"><?= count($updates) ?> update<?= count($updates) === 1 ? '' : 's' ?></span>
                </div>
                <?php if (!$updates): ?>
                    <p class="status-empty">No timeline entries were recorded.</p>
                <?php else: ?>
                    <ol class="status-timeline">
                        <?php foreach ($updates as $update): ?>
                            <li>
                                <?php if (atasoft_status_hides_timing($event)): ?>
                                    <span class="status-timeline-time">Not published</span>
                                <?php else: ?>
                                    <time datetime="<?= $e(gmdate('c', (int) ($update['at'] ?? 0))) ?>"><?= $e(atasoft_status_time_label((int) ($update['at'] ?? 0))) ?></time>
                                <?php endif; ?>
                                <span class="status-timeline-state status-state-<?= $e((string) ($update['state'] ?? 'ongoing')) ?>"><?= $e(atasoft_status_state_label((string) ($update['state'] ?? 'ongoing'))) ?></span>
                                <p><?= $e((string) ($update['note'] ?? '')) ?></p>
                            </li>
                        <?php endforeach; ?>
                    </ol>
                <?php endif; ?>
            </section>

            <p class="status-updated"><a href="/status">← All status records</a></p>
        <?php endif; ?>
    </main>

    <footer class="status-foot">
        <span>ATASOFT ATC24 Radar · v<?= $e($version) ?></span>
        <span>
            <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> ·
            <a href="/cookie-policy">Cookies</a> · <a href="/acceptable-use-policy">Acceptable use</a> ·
            <a href="/intellectual-property-policy">Intellectual property</a> · <a href="/security-policy">Security</a> ·
            <a href="/refund-policy">Refunds</a> · <a href="/reporting-policy">Reporting</a> ·
            <a href="/status">Status</a>
        </span>
    </footer>
</body>

</html>
