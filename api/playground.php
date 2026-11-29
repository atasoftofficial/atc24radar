<?php
declare(strict_types=1);

/**
 * Temporary localhost testing playground.
 *
 * This page is not part of the public JSON API and does not grant admin access.
 * It only creates a four-hour, address-scoped testing grant for the signed-in
 * developer. Approval of domains remains in admin.php and is never touched here.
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
$config = atasoft_api_config();
$enabled = atasoft_api_temp_access_enabled();
$observedIp = atasoft_api_client_ip();
$ipInput = $observedIp;
$errors = [];
$notice = (string) ($_GET['notice'] ?? '');

$notices = [
    'temp_challenge' => ['ok', 'Challenge created. Activate it from the computer at the submitted address within ten minutes.'],
    'temp_activated' => ['ok', 'Temporary testing access is now active. It expires four hours after activation.'],
    'temp_revoked' => ['ok', 'Temporary testing access was revoked.'],
];

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $action = (string) ($_POST['action'] ?? '');
    // The per-session CSRF token is the gate here. The old Host/Origin check
    // was brittle behind LiteSpeed/Cloudflare and blocked legitimate form
    // submissions before the CSRF token was even evaluated.
    if (!hash_equals($csrf, (string) ($_POST['csrf'] ?? ''))) {
        $errors[] = 'Your session expired. Reload the page and try again.';
    }

    if ($errors === []) {
        if ($action === 'request') {
            $ipInput = trim((string) ($_POST['ip'] ?? ''));
            $result = atasoft_api_temp_access_create_challenge($userId, $ipInput, $observedIp);
            if ($result['ok']) {
                // The submitted address already matches the address this POST
                // came from, so the challenge can be activated in the same
                // browser interaction. Keep the pending challenge as a
                // fallback for a transient activation failure.
                $activated = atasoft_api_temp_access_activate(
                    $userId,
                    (int) $result['row']['id'],
                    $result['token'],
                    $observedIp
                );
                $noticeName = $activated['ok'] ? 'temp_activated' : 'temp_challenge';
                header('Location: /api/playground?notice=' . $noticeName . '#temporary-access', true, 303);
                exit;
            }
            $errors[] = $result['error'];
        } elseif ($action === 'verify') {
            $result = atasoft_api_temp_access_activate(
                $userId,
                (int) ($_POST['access_id'] ?? 0),
                (string) ($_POST['token'] ?? ''),
                $observedIp
            );
            if ($result['ok']) {
                header('Location: /api/playground?notice=temp_activated#temporary-access', true, 303);
                exit;
            }
            $errors[] = $result['error'];
        } elseif ($action === 'revoke') {
            $result = atasoft_api_temp_access_revoke($userId, (int) ($_POST['access_id'] ?? 0));
            if ($result['ok']) {
                header('Location: /api/playground?notice=temp_revoked#temporary-access', true, 303);
                exit;
            }
            $errors[] = $result['error'];
        } else {
            $errors[] = 'Unknown playground action.';
        }
    }
}

$temp = $enabled ? atasoft_api_temp_access_for_user($userId) : null;
$history = $enabled ? atasoft_api_temp_access_history($userId, 10) : [];
$tempPublic = $temp !== null ? atasoft_api_temp_access_public($temp) : null;
$observedFamily = filter_var($observedIp, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false ? 'IPv6' : 'IPv4';
$grantFamily = $tempPublic !== null && str_contains((string) $tempPublic['public_ip'], ':') ? 'IPv6' : 'IPv4';
$familyMismatch = $tempPublic !== null && $tempPublic['status'] === 'active' && $tempPublic['active'] && $grantFamily !== $observedFamily;
$showForm = $enabled && $temp === null && (isset($_GET['start']) || $errors !== []);
$now = time();
$remaining = $tempPublic !== null ? max(0, (int) $tempPublic['remaining_seconds']) : 0;
$countdown = gmdate('H:i:s', $remaining);
$statusLabels = [
    'active' => 'Active',
    'pending' => 'Pending challenge',
    'revoked' => 'Revoked',
    'expired' => 'Expired',
];

atasoft_api_page_start('Temporary localhost testing', 'playground', $userLabel);
?>
<section class="api-hero">
    <p class="api-kicker">Temporary testing · API only</p>
    <h1>Test the API from localhost.</h1>
    <p class="api-lede">
        A public deployment needs a verified domain. While you build on your own machine, you can ask for a
        four-hour testing grant for the public address your development server uses. It is deliberately narrow:
        API data only, no admin access, no permanent domain approval, and the normal server protection still applies.
    </p>
</section>

<?php if (!$enabled): ?>
    <div class="api-alert api-alert-bad">Temporary testing access is disabled on this deployment.</div>
<?php endif; ?>
<?php if (isset($notices[$notice])): ?>
    <div class="api-alert api-alert-<?= atasoft_api_e($notices[$notice][0]) ?>"><?= atasoft_api_e($notices[$notice][1]) ?></div>
<?php endif; ?>
<?php foreach ($errors as $message): ?>
    <div class="api-alert api-alert-bad"><?= atasoft_api_e($message) ?></div>
<?php endforeach; ?>

<?php if ($tempPublic !== null && $tempPublic['status'] === 'active' && $tempPublic['active']): ?>
    <section class="api-section" id="temporary-access">
        <div class="api-app-head">
            <div>
                <p class="api-kicker" style="margin-bottom:4px;">Testing window</p>
                <h2 style="margin:0;">Temporary access is active</h2>
            </div>
            <span class="api-pill api-pill-approved">Active</span>
        </div>
        <?php if ($familyMismatch): ?>
            <div class="api-alert api-alert-info">
                This grant is for <b><?= atasoft_api_e($grantFamily) ?></b>, but this browser reaches the playground over
                <b><?= atasoft_api_e($observedFamily) ?></b>. The browser test will be refused until you revoke this grant
                and request one for the address the server observes, or open the playground over the other address family.
            </div>
        <?php endif; ?>
        <div class="api-panel" style="margin-top:14px;">
            <span class="api-label">Remaining</span>
            <div class="api-countdown" id="temp-countdown"
                 data-expires-at="<?= (int) $tempPublic['expires_at'] ?>"
                 data-server-now="<?= (int) $now ?>"
                 aria-live="polite"><?= atasoft_api_e($countdown) ?></div>
            <p class="api-muted" id="temp-status" style="margin:6px 0 0;">
                Active until <?= atasoft_api_e(gmdate('j M Y, H:i:s', (int) $tempPublic['expires_at'])) ?> UTC.
            </p>
            <div class="api-app-meta">
                <span>Authorized address <b><?= atasoft_api_e((string) $tempPublic['public_ip']) ?></b></span>
                <span>Activated <b><?= atasoft_api_e(gmdate('j M Y, H:i:s', (int) $tempPublic['activated_at'])) ?> UTC</b></span>
                <span>Testing rate limit <b>1 request / <?= (int) $tempPublic['rate_limit_seconds'] ?> s per endpoint</b></span>
                <span>Requests used <b><?= (int) ($temp['request_count'] ?? 0) ?></b></span>
            </div>
            <p class="api-muted" style="margin:14px 0 0;">
                Call the API without a domain Origin from <code><?= atasoft_api_e((string) $tempPublic['public_ip']) ?></code>,
                or from a loopback browser origin such as <code>http://localhost:3000</code>. Global admission and
                the global request ceiling still apply.
            </p>
            <div class="api-test-box">
                <h3 style="margin-top:0;">Test this browser</h3>
                <p class="api-muted" style="margin-top:0;">
                    This request is sent from the browser tab you are using now. If the grant and the browser use
                    different address families (IPv4 versus IPv6), the server will refuse it and the result below
                    will show <code>TEMPORARY_ACCESS_REQUIRED</code>.
                </p>
                <button class="api-button" type="button" id="temp-browser-test">Test /api/controllers</button>
                <p class="api-test-result" id="temp-browser-result" role="status" aria-live="polite"></p>
            </div>
            <form class="api-inline-form" method="post" action="/api/playground" style="margin-top:14px;"
                  onsubmit="return confirm('Revoke this temporary testing access now?');">
                <input type="hidden" name="action" value="revoke">
                <input type="hidden" name="access_id" value="<?= (int) $tempPublic['id'] ?>">
                <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                <button class="api-button api-button-danger" type="submit">Revoke temporary access</button>
            </form>
        </div>
    </section>
    <script>
        (function () {
            var el = document.getElementById('temp-countdown');
            if (!el) return;
            var expires = Number(el.getAttribute('data-expires-at') || 0);
            var serverNow = Number(el.getAttribute('data-server-now') || 0);
            var clientStart = Math.floor(Date.now() / 1000);
            var status = document.getElementById('temp-status');
            function pad(value) { return String(value).padStart(2, '0'); }
            function tick() {
                var current = serverNow + (Math.floor(Date.now() / 1000) - clientStart);
                var left = Math.max(0, expires - current);
                el.textContent = pad(Math.floor(left / 3600)) + ':' + pad(Math.floor((left % 3600) / 60)) + ':' + pad(left % 60);
                if (left <= 0) {
                    el.classList.add('is-expired');
                    if (status) status.textContent = 'Expired - temporary access has ended. The server enforces this independently of the browser.';
                }
            }
            tick();
            setInterval(tick, 1000);
        })();
        (function () {
            var button = document.getElementById('temp-browser-test');
            var result = document.getElementById('temp-browser-result');
            if (!button || !result) return;
            button.addEventListener('click', async function () {
                button.disabled = true;
                result.className = 'api-test-result is-pending';
                result.textContent = 'Testing /api/controllers...';
                try {
                    var response = await fetch('/api/controllers', {
                        headers: { 'Accept': 'application/json' },
                        cache: 'no-store',
                        credentials: 'same-origin'
                    });
                    var body = await response.json().catch(function () { return null; });
                    if (response.ok) {
                        var count = Array.isArray(body) ? body.length : 0;
                        result.className = 'api-test-result is-ok';
                        result.textContent = 'HTTP ' + response.status + ' · ' + count + ' controller' + (count === 1 ? '' : 's') + ' returned.';
                    } else {
                        var error = body && body.error ? body.error : {};
                        result.className = 'api-test-result is-bad';
                        result.textContent = 'HTTP ' + response.status + (error.code ? ' · ' + error.code : '') + (error.message ? ' — ' + error.message : '');
                    }
                } catch (error) {
                    result.className = 'api-test-result is-bad';
                    result.textContent = 'The browser test could not reach the API: ' + String(error);
                } finally {
                    button.disabled = false;
                }
            });
        })();
    </script>
<?php elseif ($tempPublic !== null && $tempPublic['status'] === 'pending'): ?>
    <section class="api-section" id="temporary-access">
        <div class="api-app-head">
            <div>
                <p class="api-kicker" style="margin-bottom:4px;">Verification challenge</p>
                <h2 style="margin:0;">One more step from the development machine</h2>
            </div>
            <span class="api-pill api-pill-pending">Pending</span>
        </div>
        <div class="api-panel" style="margin-top:14px;">
            <p class="api-muted" style="margin-top:0;">
                Challenge requested for <code><?= atasoft_api_e((string) $tempPublic['public_ip']) ?></code>.
                It expires at <?= atasoft_api_e(gmdate('j M Y, H:i:s', (int) $tempPublic['challenge_expires_at'])) ?> UTC.
            </p>
            <p class="api-label">One-time challenge token</p>
            <code class="api-token"><?= atasoft_api_e((string) ($temp['challenge_token'] ?? '')) ?></code>
            <p class="api-muted">
                Activate it from the computer at that public address. The server checks the address again when you
                press the button, so a token copied to another network will not work. Do not share this token.
            </p>
            <form class="api-inline-form" method="post" action="/api/playground">
                <input type="hidden" name="action" value="verify">
                <input type="hidden" name="access_id" value="<?= (int) $tempPublic['id'] ?>">
                <input type="hidden" name="token" value="<?= atasoft_api_e((string) ($temp['challenge_token'] ?? '')) ?>">
                <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                <button class="api-button" type="submit">Verify and activate for 4 hours</button>
            </form>
            <form class="api-inline-form" method="post" action="/api/playground" style="margin-top:10px;">
                <input type="hidden" name="action" value="revoke">
                <input type="hidden" name="access_id" value="<?= (int) $tempPublic['id'] ?>">
                <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                <button class="api-button api-button-quiet" type="submit">Cancel request</button>
            </form>
        </div>
    </section>
<?php elseif ($enabled): ?>
    <section class="api-section" id="temporary-access">
        <h2>Temporary localhost access</h2>
        <p class="api-muted">
            The grant is tied to the public IP address the server actually sees, not to a browser cookie, a
            domain, or an API key. It expires exactly four hours after activation, even if this tab is closed.
        </p>
        <?php if (!$showForm): ?>
            <div class="api-panel" style="margin-top:14px;">
                <h3 style="margin-top:0;">Ready to test against the live API?</h3>
                <p class="api-muted">
                    You will be asked for the public address of the computer running your localhost server.
                    The server currently sees this request from <code><?= atasoft_api_e($observedIp) ?></code>.
                </p>
                <a class="api-button" href="/api/playground?start=1#test-form">I'm gonna test</a>
            </div>
        <?php else: ?>
            <div class="api-panel" id="test-form" style="margin-top:14px;">
                <h3 style="margin-top:0;">Request a four-hour testing window</h3>
                <form class="api-form" method="post" action="/api/playground">
                    <input type="hidden" name="action" value="request">
                    <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
                    <div class="api-field">
                        <label for="ip">Public IPv4 or IPv6 address of the development machine</label>
                        <input id="ip" name="ip" type="text" maxlength="45" required autocomplete="off"
                               value="<?= atasoft_api_e($ipInput) ?>" placeholder="8.8.8.8 or 2001:4860:4860::8888">
                        <p class="api-hint">
                            This request reached the server from <code><?= atasoft_api_e($observedIp) ?></code>.
                            Use the address family this browser is using: IPv4 and IPv6 are both accepted. Submit the
                            observed address to activate the four-hour grant immediately from this computer. Private,
                            loopback, CGNAT and reserved addresses are refused.
                        </p>
                    </div>
                    <div class="api-actions" style="margin-top:0;">
                        <button class="api-button" type="submit">Request temporary access</button>
                        <a class="api-button api-button-quiet" href="/api/playground">Cancel</a>
                    </div>
                </form>
            </div>
        <?php endif; ?>
        <div class="api-panel" style="margin-top:14px;">
            <h3 style="margin-top:0;">What this grant does and does not do</h3>
            <ul class="api-muted" style="padding-left:20px;margin:0;">
                <li>It allows the API data endpoints from the authorized public address, including a loopback browser origin.</li>
                <li>It never grants admin access, never changes an application's approval, and never creates a permanent domain.</li>
        <li>Each endpoint has its own testing interval (currently 1 request / <?= (int) atasoft_api_temp_access_rate_limit_seconds() ?> s), and the global ceiling and admission protection still apply.</li>
                <li>It is visible only to this account; it cannot read another developer's applications or statistics.</li>
                <li>It can be revoked here at any time, and it expires automatically four hours after activation.</li>
            </ul>
        </div>
    </section>
<?php endif; ?>

<?php if ($history !== []): ?>
    <section class="api-section">
        <h2>Temporary access history</h2>
        <div class="api-table-wrap">
            <table class="api-table">
                <thead>
                    <tr><th>Status</th><th>Address</th><th>Requested</th><th>Activated</th><th>Expires</th><th>Revoked</th></tr>
                </thead>
                <tbody>
                    <?php foreach ($history as $row): ?>
                        <?php $rowPublic = atasoft_api_temp_access_public($row); ?>
                        <tr>
                            <td><span class="api-pill api-pill-<?= $rowPublic['status'] === 'active' ? 'approved' : ($rowPublic['status'] === 'pending' ? 'pending' : 'revoked') ?>"><?= atasoft_api_e($statusLabels[$rowPublic['status']] ?? $rowPublic['status']) ?></span></td>
                            <td class="api-mono"><?= atasoft_api_e((string) $rowPublic['public_ip']) ?></td>
                            <td class="api-mono"><?= (int) $rowPublic['created_at'] > 0 ? atasoft_api_e(gmdate('Y-m-d H:i', (int) $rowPublic['created_at'])) : '-' ?></td>
                            <td class="api-mono"><?= (int) $rowPublic['activated_at'] > 0 ? atasoft_api_e(gmdate('Y-m-d H:i', (int) $rowPublic['activated_at'])) : '-' ?></td>
                            <td class="api-mono"><?= (int) $rowPublic['expires_at'] > 0 ? atasoft_api_e(gmdate('Y-m-d H:i', (int) $rowPublic['expires_at'])) : '-' ?></td>
                            <td class="api-mono"><?= (int) $rowPublic['revoked_at'] > 0 ? atasoft_api_e(gmdate('Y-m-d H:i', (int) $rowPublic['revoked_at'])) : '-' ?></td>
                        </tr>
                    <?php endforeach; ?>
                </tbody>
            </table>
        </div>
    </section>
<?php endif; ?>
<?php
atasoft_api_page_end();
