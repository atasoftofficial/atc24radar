<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - public status page (/status).
 *
 * Reachable without a Discord session, and never replaced by the maintenance
 * guard: this is the page a controller is pointed at while the radar itself is
 * down. It answers three questions at a glance - is the radar up, what is open
 * right now, and what happened before - and every record links to its permanent
 * reference page (/status/ATC24RDR-XXXXXXXX-XXXXXXX).
 */

require_once __DIR__ . '/../inc/waf-boot.php';
require_once __DIR__ . '/../inc/status.php';
require_once __DIR__ . '/../inc/public-shell.php';

atasoft_status_sync_maintenance();

$e = static fn (string $value): string => atasoft_status_e($value);
$events = atasoft_status_all();
$open = array_values(array_filter($events, static fn (array $event): bool => ($event['state'] ?? '') !== 'resolved'));
$past = array_values(array_filter($events, static fn (array $event): bool => ($event['state'] ?? '') === 'resolved'));
$summary = atasoft_status_summary();
$live = atasoft_status_live_stats();
$maintenance = atasoft_maintenance_read();
$version = atasoft_version();
$logoVersion = @filemtime(__DIR__ . '/../logo.png') ?: time();
$updatedAt = $live['updated_at'] > 0 ? atasoft_status_time_label((int) $live['updated_at']) : 'waiting for a radar client';

function atasoft_status_number(?int $value): string
{
    return $value === null ? '—' : (string) $value;
}
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>ATC24 Radar Status | Live Service &amp; Incident History</title>
    <meta name="description" content="Live operational status for ATC24 Radar: current maintenance, open incidents, degraded services and a permanent public record for every event." />
    <?php atasoft_public_meta('/status', 'ATC24 Radar Status | Live Service & Incident History', 'Live operational status for ATC24 Radar: current maintenance, open incidents, degraded services and a permanent public record for every event.'); ?>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="../public/assets/favicon.svg?v=8.1.0" />
    <link rel="apple-touch-icon" href="../public/assets/apple-touch-icon.png?v=8.1.0" />
    <?php require __DIR__ . '/../inc/fonts.php'; ?>
    <link rel="stylesheet" href="../public/style-status.css?v=<?= @filemtime(__DIR__ . '/../public/style-status.css') ?: time() ?>" />
</head>

<body class="status-body" data-status-key="<?= $e($summary['key']) ?>">
    <header class="status-top">
        <a class="status-brand" href="/" aria-label="ATC24 Radar by ATASOFT">
            <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
        </a>
        <nav class="status-nav" aria-label="Status navigation">
            <a href="/">Radar</a>
            <a href="/update">Release notes</a>
            <a href="/status" class="is-current" aria-current="page">Status</a>
            <?php if (!empty($maintenance['enabled'])): ?>
                <span class="status-pill status-pill-warn">Maintenance</span>
            <?php endif; ?>
            <span class="status-build">v<?= $e($version) ?></span>
        </nav>
    </header>

    <main class="status-main" id="public-content">
        <section class="status-hero status-tone-<?= $e($summary['tone']) ?>" aria-live="polite">
            <div class="status-hero-copy">
                <p class="status-kicker"><span class="status-dot" aria-hidden="true"></span> ATC24 Radar · live service status</p>
                <h1><?= $e($summary['label']) ?></h1>
                <p class="status-hero-sub">
                    <?php if ($summary['key'] === 'maintenance'): ?>
                        The radar is in a maintenance window. /status and every record below stay reachable while the
                        work is carried out; the radar pages reopen automatically when maintenance ends.
                    <?php elseif ($summary['open'] > 0): ?>
                        <?= (int) $summary['open'] ?> open status record<?= $summary['open'] === 1 ? '' : 's' ?>. Each one
                        lists what is affected, when it started and when it is expected to end.
                    <?php else: ?>
                        Aircraft tracking, ATC data, flight planning, replay and the community chat are answering
                        normally. No maintenance is active and no incident is open.
                    <?php endif; ?>
                </p>
            </div>
            <dl class="status-metrics">
                <div>
                    <dt>Aircraft in the live feed</dt>
                    <dd data-status-live="aircraft"><?= $e(atasoft_status_number($live['aircraft'])) ?></dd>
                    <span><?= $live['airborne'] !== null ? (int) $live['airborne'] . ' airborne' : 'no recent snapshot' ?></span>
                </div>
                <div>
                    <dt>Online ATCs</dt>
                    <dd data-status-live="controllers"><?= $e(atasoft_status_number($live['controllers'])) ?></dd>
                    <span>from the live controller list</span>
                </div>
                <div>
                    <dt>Open status records</dt>
                    <dd data-status-live="open"><?= (int) $summary['open'] ?></dd>
                    <span>maintenance, incidents, degraded</span>
                </div>
            </dl>
        </section>

        <p class="status-updated">
            Radar figures read from the live cache at <?= $e($updatedAt) ?>. Status records are written by the
            operator and are never edited silently: every change adds a line to the record's timeline.
        </p>

        <section class="status-block" aria-labelledby="current-title">
            <div class="status-block-head">
                <h2 id="current-title">Current</h2>
                <span class="status-count"><?= count($open) ?> open</span>
            </div>
            <?php if (!$open): ?>
                <p class="status-empty">Nothing is open right now. The most recent resolved records are below.</p>
            <?php else: ?>
                <ul class="status-list">
                    <?php foreach ($open as $event): ?>
                        <li class="status-item status-type-<?= $e((string) $event['type']) ?>">
                            <a class="status-item-main" href="/status/<?= $e((string) $event['id']) ?>">
                                <span class="status-item-tags">
                                    <span class="status-tag status-tag-<?= $e((string) $event['type']) ?>"><?= $e(atasoft_status_type_label((string) $event['type'])) ?></span>
                                    <span class="status-tag status-tag-state"><?= $e(atasoft_status_state_label((string) $event['state'])) ?></span>
                                    <span class="status-tag status-tag-<?= $e((string) $event['severity']) ?>"><?= $e(atasoft_status_severity_label((string) $event['severity'])) ?></span>
                                    <?php if (atasoft_status_hides_timing($event)): ?><span class="status-tag status-tag-now">Now</span><?php endif; ?>
                                </span>
                                <span class="status-item-title"><?= $e((string) $event['title']) ?></span>
                                <span class="status-item-summary"><?= $e((string) $event['summary']) ?></span>
                                <?php if (atasoft_status_hides_timing($event)): ?>
                                    <span class="status-item-meta">Timing is not published for this record.</span>
                                <?php else: ?>
                                    <span class="status-item-meta">
                                        Started <?= $e(atasoft_status_time_label((int) $event['started_at'])) ?>
                                        <span aria-hidden="true">·</span>
                                        <?= $event['expected_end'] > 0 ? 'Expected end ' . $e(atasoft_status_date_label((int) $event['expected_end'])) : 'No end time announced' ?>
                                        <span aria-hidden="true">·</span>
                                        open <?= $e(atasoft_status_duration((int) $event['started_at'])) ?>
                                    </span>
                                <?php endif; ?>
                            </a>
                            <span class="status-ref"><?= $e((string) $event['id']) ?></span>
                        </li>
                    <?php endforeach; ?>
                </ul>
            <?php endif; ?>
        </section>

        <section class="status-block" aria-labelledby="history-title">
            <div class="status-block-head">
                <h2 id="history-title">History</h2>
                <span class="status-count"><?= count($past) ?> resolved</span>
            </div>
            <?php if (!$past): ?>
                <p class="status-empty">No resolved maintenance or incident record has been published yet.</p>
            <?php else: ?>
                <div class="status-table-wrap">
                    <table class="status-table">
                        <thead>
                            <tr>
                                <th scope="col">Reference</th>
                                <th scope="col">Record</th>
                                <th scope="col">Type</th>
                                <th scope="col">Started</th>
                                <th scope="col">Resolved</th>
                                <th scope="col">Duration</th>
                            </tr>
                        </thead>
                        <tbody>
                            <?php foreach (array_slice($past, 0, 40) as $event): ?>
                                <tr>
                                    <td><a class="status-ref-link" href="/status/<?= $e((string) $event['id']) ?>"><?= $e((string) $event['id']) ?></a></td>
                                    <td><?= $e((string) $event['title']) ?></td>
                                    <td><span class="status-tag status-tag-<?= $e((string) $event['type']) ?>"><?= $e(atasoft_status_type_label((string) $event['type'])) ?></span></td>
                                    <?php if (atasoft_status_hides_timing($event)): ?>
                                        <td>Not published</td><td>Not published</td><td>Not published</td>
                                    <?php else: ?>
                                        <td><?= $e(atasoft_status_time_label((int) $event['started_at'])) ?></td>
                                        <td><?= $e(atasoft_status_time_label((int) $event['resolved_at'])) ?></td>
                                        <td><?= $e(atasoft_status_duration((int) $event['started_at'], (int) $event['resolved_at'])) ?></td>
                                    <?php endif; ?>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                </div>
            <?php endif; ?>
        </section>

        <section class="status-block status-block-quiet" aria-labelledby="about-title">
            <h2 id="about-title">About these records</h2>
            <p class="status-empty">
                Each maintenance window or incident gets a permanent reference such as
                <code>ATC24RDR-XXXXXXXX-XXXXXXX</code>. The address never changes, so it can be quoted in
                Discord and still open the full record later. The operator publishes the start, expected
                end, affected systems and every progress note; the radar's maintenance switch opens and
                closes its own record automatically.
            </p>
            <p class="status-empty" style="margin-top:10px;">
                <strong>/status</strong> and every record stay reachable while the radar is under
                maintenance &mdash; this is the one page that must answer when the radar does not.
            </p>
        </section>
    </main>

    <footer class="status-foot">
        <span>ATASOFT ATC24 Radar · v<?= $e($version) ?></span>
        <span>
            <a href="/terms">Terms</a> ·
            <a href="/privacy">Privacy</a> ·
            <a href="/update">Release notes</a> ·
            <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source</a>
        </span>
    </footer>

    <script>
        // Refresh the three live figures without reloading the page, so a
        // controller watching /status during an incident sees the radar come
        // back. The status records themselves are server-rendered.
        (function () {
            var nodes = document.querySelectorAll('[data-status-live]');
            if (!nodes.length) return;
            function paint(data) {
                if (!data || !data.ok) return;
                nodes.forEach(function (node) {
                    var key = node.getAttribute('data-status-live');
                    if (key === 'open') { node.textContent = String(data.open_count || 0); return; }
                    var value = data.live && data.live[key];
                    node.textContent = (value === null || value === undefined) ? '—' : String(value);
                });
            }
            function tick() {
                fetch('/api-status', { credentials: 'same-origin', cache: 'no-store' })
                    .then(function (response) { return response.ok ? response.json() : null; })
                    .then(paint)
                    .catch(function () { /* the server-rendered values stay in place */ });
            }
            window.setInterval(tick, 30000);
            tick();
        })();
    </script>
</body>

</html>
