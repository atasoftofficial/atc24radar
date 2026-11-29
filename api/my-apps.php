<?php
declare(strict_types=1);

/**
 * Developer dashboard.
 *
 * Read-only with respect to approval and moderation: a developer can see their
 * own applications, verify domain ownership and read usage. Approving,
 * rejecting, revoking, banning and changing rate limits happen only in
 * admin.php.
 *
 * Every query is scoped by the signed-in account id. An application id from the
 * URL is never trusted on its own.
 */

require_once __DIR__ . '/config/bootstrap.php';
require_once __DIR__ . '/views/layout.php';

ini_set('display_errors', '0');

$auth = atasoft_auth_require_page();
$user = $auth['user'];
$userId = (int) ($user['id'] ?? 0);
$csrf = atasoft_auth_csrf($auth);
$userLabel = (string) ($user['global_name'] ?? '') !== ''
    ? (string) $user['global_name']
    : (string) ($user['username'] ?? '');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST' && (string) ($_POST['action'] ?? '') === 'verify') {
    $appId = (int) ($_POST['app_id'] ?? 0);
    if (!atasoft_auth_same_origin() || !hash_equals($csrf, (string) ($_POST['csrf'] ?? ''))) {
        header('Location: /api/my-apps?notice=invalid', true, 303);
        exit;
    }
    $app = atasoft_api_app_for_user($appId, $userId);
    if ($app === null) {
        header('Location: /api/my-apps?notice=invalid', true, 303);
        exit;
    }
    if ((int) ($app['verified_at'] ?? 0) > 0) {
        header('Location: /api/my-apps?notice=verified#app-' . $appId, true, 303);
        exit;
    }
    $result = atasoft_api_verify_domain((string) $app['domain'], (string) $app['verification_token']);
    $now = time();
    if ($result['ok']) {
        atasoft_api_db()->prepare('UPDATE api_apps SET verified_at = ?, verification_error = \'\', updated_at = ? WHERE id = ? AND user_id = ?')
            ->execute([$now, $now, $appId, $userId]);
        atasoft_api_app_cache_invalidate();
        atasoft_api_audit('domain_verified', $appId, $userId, ['domain' => (string) $app['domain']]);
        header('Location: /api/my-apps?notice=verified#app-' . $appId, true, 303);
        exit;
    }
    atasoft_api_db()->prepare('UPDATE api_apps SET verification_error = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        ->execute([substr((string) $result['error'], 0, 300), $now, $appId, $userId]);
    atasoft_api_app_cache_invalidate();
    atasoft_api_audit('domain_verification_failed', $appId, $userId, [
        'domain' => (string) $app['domain'],
        'reason' => (string) ($result['detail']['reason'] ?? ''),
        'status' => (int) $result['status'],
    ]);
    header('Location: /api/my-apps?notice=verify_failed#app-' . $appId, true, 303);
    exit;
}

$apps = [];
$loadError = '';
try {
    $apps = atasoft_api_apps_for_user($userId);
} catch (Throwable $e) {
    $loadError = 'Your applications could not be loaded right now. Please try again shortly.';
}

$selectedId = (int) ($_GET['app'] ?? 0);
$selected = null;
if ($selectedId > 0) {
    try {
        $selected = atasoft_api_app_for_user($selectedId, $userId);
    } catch (Throwable $e) {
        $selected = null;
    }
}
$page = max(1, min(1000, (int) ($_GET['page'] ?? 1)));
$stats = null;
$recent = null;
if ($selected !== null) {
    $stats = atasoft_api_usage_stats((int) $selected['id'], $userId);
    $recent = atasoft_api_recent_requests((int) $selected['id'], $page, 10);
}

$todayByApp = [];
$todayTotal = 0;
if ($apps !== []) {
    try {
        $dayStart = (int) gmmktime(0, 0, 0, (int) gmdate('n'), (int) gmdate('j'), (int) gmdate('Y'));
        $stmt = atasoft_api_db()->prepare('SELECT a.id, COALESCE(SUM(u.requests), 0) AS n
            FROM api_apps a LEFT JOIN api_usage_minute u
              ON u.app_id = a.id AND u.minute_ts >= ?
            WHERE a.user_id = ? GROUP BY a.id');
        $stmt->execute([$dayStart, $userId]);
        foreach ((array) $stmt->fetchAll() as $row) {
            $id = (int) ($row['id'] ?? 0);
            $count = (int) ($row['n'] ?? 0);
            $todayByApp[$id] = $count;
            $todayTotal += $count;
        }
    } catch (Throwable $e) {
        $todayByApp = [];
    }
}

$counts = ['total' => count($apps), 'approved' => 0, 'pending' => 0];
foreach ($apps as $app) {
    $state = atasoft_api_app_state($app);
    if ($state['key'] === 'approved') {
        $counts['approved']++;
    } elseif ($state['key'] === 'pending') {
        $counts['pending']++;
    }
}

$flash = atasoft_api_flash();
atasoft_api_page_start('My applications', 'apps', $userLabel);
?>
<section class="api-hero">
    <p class="api-kicker">Developer dashboard</p>
    <h1>My applications</h1>
    <p class="api-lede">
        Every website registered to this account, its approval state, its rate limit and the traffic it
        generates. Approval decisions are made by ATASOFT administrators in the admin panel; this page is
        read-only apart from proving that you control the domain.
    </p>
</section>

<?php if ($loadError !== ''): ?>
    <div class="api-alert api-alert-bad"><?= atasoft_api_e($loadError) ?></div>
<?php endif; ?>
<?php if ($flash['message'] !== ''): ?>
    <div class="api-alert api-alert-<?= atasoft_api_e($flash['kind']) ?>"><?= atasoft_api_e($flash['message']) ?></div>
<?php endif; ?>

<section class="api-summary" aria-label="Summary">
    <div class="api-stat"><span>Total applications</span><b><?= (int) $counts['total'] ?></b></div>
    <div class="api-stat"><span>Approved</span><b><?= (int) $counts['approved'] ?></b></div>
    <div class="api-stat"><span>Pending</span><b><?= (int) $counts['pending'] ?></b></div>
    <div class="api-stat"><span>Requests today</span><b><?= (int) $todayTotal ?></b></div>
</section>

<div class="api-actions" style="margin:18px 0 6px;">
    <a class="api-button" href="/api/register">Register another website</a>
    <a class="api-button api-button-quiet" href="/api/playground">Temporary localhost testing</a>
    <a class="api-button api-button-quiet" href="/api/docs">Integration guide</a>
</div>

<?php if ($apps === []): ?>
    <div class="api-panel" style="margin-top:18px;">
        <h2 style="margin-top:0;">No applications yet</h2>
        <p class="api-muted">Register the website that will call the API. You will receive a verification token to
            publish at <code>/.well-known/atc24radar-verify.txt</code> on that domain.</p>
        <a class="api-button" href="/api/register">Start an application</a>
    </div>
<?php else: ?>
    <?php foreach ($apps as $app): ?>
        <?php
        $appId = (int) $app['id'];
        $state = atasoft_api_app_state($app);
        $verified = (int) ($app['verified_at'] ?? 0) > 0;
        $bannedUntil = (int) ($app['banned_until'] ?? 0);
        $interval = isset($app['rate_limit_seconds']) && $app['rate_limit_seconds'] !== null
            ? (int) $app['rate_limit_seconds']
            : (int) $config['limits']['request_interval'];
        $lastRequest = (int) ($app['last_request_at'] ?? 0);
        ?>
        <article class="api-app" id="app-<?= $appId ?>">
            <div class="api-app-head">
                <div>
                    <h3><?= atasoft_api_e((string) $app['name']) ?></h3>
                    <div class="api-host"><?= atasoft_api_e((string) $app['domain']) ?></div>
                </div>
                <span class="api-pill api-pill-<?= atasoft_api_e($state['key']) ?>"><?= atasoft_api_e($state['label']) ?></span>
            </div>
            <p class="api-muted" style="margin:10px 0 0;"><?= atasoft_api_e($state['detail']) ?></p>
            <div class="api-app-meta">
                <span>Registered <b><?= atasoft_api_e(gmdate('j M Y', (int) $app['created_at'])) ?></b></span>
                <?php if ((int) ($app['approved_at'] ?? 0) > 0): ?>
                    <span>Approved <b><?= atasoft_api_e(gmdate('j M Y', (int) $app['approved_at'])) ?></b></span>
                <?php endif; ?>
                <span>Rate limit <b>1 / <?= $interval ?> s</b></span>
                <?php if ($bannedUntil > time()): ?>
                    <span>Temporary ban until <b><?= atasoft_api_e(gmdate('j M Y, H:i', $bannedUntil)) ?> UTC</b></span>
                <?php endif; ?>
                <span>Last request <b><?= $lastRequest > 0 ? atasoft_api_e(gmdate('j M Y, H:i', $lastRequest)) . ' UTC' : 'never' ?></b></span>
                <span>Total requests <b><?= (int) ($app['total_requests'] ?? 0) ?></b></span>
                <span>Today <b><?= (int) ($todayByApp[$appId] ?? 0) ?></b></span>
            </div>
            <?php if (!$verified && (string) ($app['verification_error'] ?? '') !== ''): ?>
                <div class="api-alert api-alert-bad" style="margin-bottom:0;"><?= atasoft_api_e((string) $app['verification_error']) ?></div>
            <?php endif; ?>
            <div class="api-app-actions">
                <a class="api-button api-button-quiet" href="/api/my-apps?app=<?= $appId ?>#app-<?= $appId ?>">Details and usage</a>
                <?php if (!$verified): ?>
                    <form class="api-inline-form" method="post" action="/api/my-apps">
                        <input type="hidden" name="action" value="verify">
                        <input type="hidden" name="app_id" value="<?= $appId ?>">
                        <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                        <button class="api-button" type="submit">Verify domain</button>
                    </form>
                <?php endif; ?>
                <?php if ($state['key'] === 'approved'): ?>
                    <span class="api-muted">Ready to call <code>/api/acft-data</code> with this Origin.</span>
                <?php elseif ($state['key'] === 'pending' && $verified): ?>
                    <span class="api-muted">Domain verified. Waiting for an administrator.</span>
                <?php endif; ?>
            </div>
        </article>
    <?php endforeach; ?>
<?php endif; ?>

<?php if ($selected !== null && $stats !== null): ?>
    <?php
    $detailId = (int) $selected['id'];
    $detailState = atasoft_api_app_state($selected);
    $detailVerified = (int) ($selected['verified_at'] ?? 0) > 0;
    $detailInterval = isset($selected['rate_limit_seconds']) && $selected['rate_limit_seconds'] !== null
        ? (int) $selected['rate_limit_seconds']
        : (int) $config['limits']['request_interval'];
    $maxBar = 1;
    foreach ((array) $stats['chart'] as $point) {
        $maxBar = max($maxBar, (int) $point['requests']);
    }
    ?>
    <section class="api-section" id="details-<?= $detailId ?>">
        <div class="api-app-head" style="align-items:center;margin-bottom:6px;">
            <div>
                <h2 style="margin:0;">Application details</h2>
                <p class="api-muted" style="margin:2px 0 0;"><?= atasoft_api_e((string) $selected['name']) ?> · <?= atasoft_api_e((string) $selected['domain']) ?></p>
            </div>
            <a class="api-button api-button-quiet" href="/api/my-apps">Back to my applications</a>
        </div>

        <div class="api-panel">
            <div class="api-app-head">
                <div>
                    <h3 style="margin:0;"><?= atasoft_api_e((string) $selected['name']) ?></h3>
                    <div class="api-host"><?= atasoft_api_e((string) $selected['domain']) ?></div>
                </div>
                <span class="api-pill api-pill-<?= atasoft_api_e($detailState['key']) ?>"><?= atasoft_api_e($detailState['label']) ?></span>
            </div>
            <div class="api-app-meta">
                <span>Submitted <b><?= atasoft_api_e(gmdate('j M Y, H:i', (int) $selected['created_at'])) ?> UTC</b></span>
                <span>Approved <b><?= (int) ($selected['approved_at'] ?? 0) > 0 ? atasoft_api_e(gmdate('j M Y, H:i', (int) $selected['approved_at'])) . ' UTC' : 'not yet' ?></b></span>
                <span>Rate limit <b>1 request / <?= $detailInterval ?> s</b></span>
                <span>Verification <b><?= $detailVerified ? 'verified ' . atasoft_api_e(gmdate('j M Y', (int) $selected['verified_at'])) : 'not verified' ?></b></span>
            </div>
            <h4 style="margin:16px 0 4px;font-size:.85rem;">Submitted purpose</h4>
            <p class="api-muted" style="white-space:pre-line;margin:0;"><?= atasoft_api_e((string) $selected['purpose']) ?></p>
            <h4 style="margin:16px 0 4px;font-size:.85rem;">Access permissions</h4>
            <?php if ($detailState['api_allowed']): ?>
                <p class="api-muted" style="margin:0;">Read-only access to <code>/api/acft-data</code>, <code>/api/controllers</code>,
                    <code>/api/atis</code>, <code>/api/fpls</code>, <code>/api/dep/{ICAO}</code>, <code>/api/arr/{ICAO}</code> and
                    <code>/api/sse/acft-data</code>. No write access exists.</p>
            <?php else: ?>
                <p class="api-muted" style="margin:0;">No API access while the application is <?= atasoft_api_e(strtolower($detailState['label'])) ?>.</p>
            <?php endif; ?>
        </div>

        <?php if (!$detailVerified): ?>
            <div class="api-panel" style="margin-top:14px;">
                <h3 style="margin-top:0;">Verify domain ownership</h3>
                <p class="api-muted">Create this file on the website, containing exactly the token below and nothing else:</p>
                <p class="api-mono" style="font-size:.82rem;">https://<?= atasoft_api_e((string) $selected['domain']) ?>/.well-known/atc24radar-verify.txt</p>
                <code class="api-code"><?= atasoft_api_e((string) $selected['verification_token']) ?></code>
                <p class="api-muted" style="margin-top:10px;">The check runs server-side over HTTPS. Redirects are not followed, and the
                    file must answer HTTP 200. Press the button after publishing it.</p>
                <form class="api-inline-form" method="post" action="/api/my-apps">
                    <input type="hidden" name="action" value="verify">
                    <input type="hidden" name="app_id" value="<?= $detailId ?>">
                    <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                    <button class="api-button" type="submit">Verify domain now</button>
                </form>
            </div>
        <?php endif; ?>

        <h3>Usage</h3>
        <div class="api-summary">
            <div class="api-stat"><span>Today</span><b><?= (int) $stats['today'] ?></b></div>
            <div class="api-stat"><span>This month</span><b><?= (int) $stats['month'] ?></b></div>
            <div class="api-stat"><span>All time</span><b><?= (int) $stats['total'] ?></b></div>
            <div class="api-stat"><span>Successful</span><b><?= (int) $stats['success'] ?></b></div>
            <div class="api-stat"><span>Failed</span><b><?= (int) $stats['failed'] ?></b></div>
            <div class="api-stat"><span>Rate limited</span><b><?= (int) $stats['rate_limited'] ?></b></div>
            <div class="api-stat"><span>Avg requests / min</span><b><?= atasoft_api_e(number_format((float) $stats['avg_per_minute'], 2)) ?></b></div>
            <div class="api-stat"><span>Last request</span><b style="font-size:.95rem;"><?= (int) $stats['last_request_at'] > 0 ? atasoft_api_e(gmdate('j M, H:i', (int) $stats['last_request_at'])) . ' UTC' : 'never' ?></b></div>
        </div>

        <div class="api-panel" style="margin-top:14px;">
            <div class="api-app-head">
                <h3 style="margin:0;">Requests today by hour (UTC)</h3>
                <span class="api-muted"><?= (int) $stats['today'] ?> total</span>
            </div>
            <div class="api-chart" role="img" aria-label="Hourly request chart">
                <?php foreach ((array) $stats['chart'] as $point): ?>
                    <?php $height = (int) round(((int) $point['requests'] / $maxBar) * 100); ?>
                    <div class="api-bar-wrap" title="<?= atasoft_api_e((string) $point['label']) ?>: <?= (int) $point['requests'] ?>">
                        <div class="api-bar" style="height:<?= max(2, $height) ?>%;opacity:<?= (int) $point['requests'] > 0 ? '0.9' : '0.18' ?>;"></div>
                    </div>
                <?php endforeach; ?>
            </div>
            <div class="api-chart-labels">
                <?php foreach ((array) $stats['chart'] as $point): ?><span><?= atasoft_api_e((string) $point['label']) ?></span><?php endforeach; ?>
            </div>
        </div>

        <div class="api-panel" style="margin-top:14px;">
            <h3 style="margin-top:0;">Endpoint usage today</h3>
            <?php if ((array) $stats['endpoints'] === []): ?>
                <p class="api-empty">No request has been recorded for this application today.</p>
            <?php else: ?>
                <div class="api-table-wrap">
                    <table class="api-table">
                        <thead>
                            <tr><th>Endpoint</th><th class="num">Requests today</th><th class="num">SSE connections</th><th class="num">Failed</th></tr>
                        </thead>
                        <tbody>
                            <?php foreach ((array) $stats['endpoints'] as $endpoint): ?>
                                <tr>
                                    <td class="api-mono"><?= atasoft_api_e((string) $endpoint['endpoint']) ?></td>
                                    <td class="num"><?= (int) $endpoint['requests'] ?></td>
                                    <td class="num"><?= (int) $endpoint['sse'] ?></td>
                                    <td class="num"><?= (int) $endpoint['failed'] ?></td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                </div>
            <?php endif; ?>
        </div>

        <div class="api-panel" style="margin-top:14px;">
            <div class="api-app-head">
                <h3 style="margin:0;">Recent activity</h3>
                <span class="api-muted"><?= (int) $recent['total'] ?> recorded · page <?= (int) $recent['page'] ?> of <?= (int) $recent['pages'] ?></span>
            </div>
            <?php if ((array) $recent['items'] === []): ?>
                <p class="api-empty">No request history yet.</p>
            <?php else: ?>
                <div class="api-table-wrap">
                    <table class="api-table">
                        <thead>
                            <tr><th>Time (UTC)</th><th>Endpoint</th><th>Status</th><th class="num">Duration</th><th>Type</th></tr>
                        </thead>
                        <tbody>
                            <?php foreach ((array) $recent['items'] as $item): ?>
                                <tr>
                                    <td class="api-mono"><?= atasoft_api_e(gmdate('Y-m-d H:i:s', (int) $item['ts'])) ?></td>
                                    <td class="api-mono"><?= atasoft_api_e((string) $item['endpoint']) ?></td>
                                    <td class="api-mono"><?= (int) $item['status'] ?></td>
                                    <td class="num"><?= (int) $item['duration_ms'] ?> ms</td>
                                    <td><?= $item['kind'] === 'sse' ? 'SSE connection' : 'HTTP' ?></td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                </div>
            <?php endif; ?>
            <div class="api-pagination">
                <?php if ((int) $recent['page'] > 1): ?>
                    <a href="/api/my-apps?app=<?= $detailId ?>&amp;page=<?= (int) $recent['page'] - 1 ?>#details-<?= $detailId ?>">← Newer</a>
                <?php endif; ?>
                <span>Page <?= (int) $recent['page'] ?> / <?= (int) $recent['pages'] ?></span>
                <?php if ((int) $recent['page'] < (int) $recent['pages']): ?>
                    <a href="/api/my-apps?app=<?= $detailId ?>&amp;page=<?= (int) $recent['page'] + 1 ?>#details-<?= $detailId ?>">Older →</a>
                <?php endif; ?>
            </div>
        </div>

        <div class="api-panel" style="margin-top:14px;">
            <h3 style="margin-top:0;">Recent error responses</h3>
            <?php if ((array) $stats['errors'] === []): ?>
                <p class="api-empty">No HTTP error has been recorded recently.</p>
            <?php else: ?>
                <div class="api-table-wrap">
                    <table class="api-table">
                        <thead><tr><th>Time (UTC)</th><th>Endpoint</th><th>Status</th><th class="num">Duration</th></tr></thead>
                        <tbody>
                            <?php foreach ((array) $stats['errors'] as $error): ?>
                                <tr>
                                    <td class="api-mono"><?= atasoft_api_e(gmdate('Y-m-d H:i:s', (int) $error['ts'])) ?></td>
                                    <td class="api-mono"><?= atasoft_api_e((string) $error['endpoint']) ?></td>
                                    <td class="api-mono"><?= (int) $error['status'] ?></td>
                                    <td class="num"><?= (int) $error['duration_ms'] ?> ms</td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                </div>
            <?php endif; ?>
        </div>
    </section>
<?php endif; ?>
<?php
atasoft_api_page_end();
