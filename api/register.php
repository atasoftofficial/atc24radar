<?php
declare(strict_types=1);

/**
 * Developer application form.
 *
 * A signed-in, verified ATASOFT account applies with a website name, a domain
 * and a short description of the intended use. The application starts pending;
 * nothing is approved here. The domain must be proven with a token file before
 * an administrator can approve it.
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

$errors = [];
$name = '';
$domain = '';
$purpose = '';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $name = trim((string) ($_POST['name'] ?? ''));
    $domain = trim((string) ($_POST['domain'] ?? ''));
    $purpose = trim((string) ($_POST['purpose'] ?? ''));

    if (!atasoft_auth_same_origin()) {
        $errors[] = 'This form is only accepted from ATC24 Radar.';
    }
    if (!hash_equals($csrf, (string) ($_POST['csrf'] ?? ''))) {
        $errors[] = 'Your session expired. Reload the page and try again.';
    }

    $dayStart = (int) gmmktime(0, 0, 0, (int) gmdate('n'), (int) gmdate('j'), (int) gmdate('Y'));
    $ipBucket = atasoft_api_rate_bucket(
        'register:' . atasoft_api_ip_hash() . ':' . $dayStart,
        $dayStart,
        (int) $config['limits']['registration_per_ip_per_day']
    );
    if (!$ipBucket['allowed']) {
        header('Location: /api/register?notice=rate', true, 303);
        exit;
    }

    if ($errors === []) {
        $result = atasoft_api_create_application($userId, $name, $domain, $purpose);
        if ($result['ok']) {
            header('Location: /api/my-apps?notice=created#app-' . (int) $result['id'], true, 303);
            exit;
        }
        $errors[] = $result['error'];
    }
}

$flash = atasoft_api_flash();
atasoft_api_page_start('Register an application', 'register', $userLabel);
?>
<section class="api-hero">
    <p class="api-kicker">Developer access</p>
    <h1>Apply for API access</h1>
    <p class="api-lede">
        Access is granted per website, not per API key. Register the domain that will call the API,
        prove you control it, and an ATASOFT administrator will review the application.
        Approval usually needs a reachable website and a clear description of how the data will be used.
    </p>
</section>

<?php if ($flash['message'] !== ''): ?>
    <div class="api-alert api-alert-<?= atasoft_api_e($flash['kind']) ?>"><?= atasoft_api_e($flash['message']) ?></div>
<?php endif; ?>
<?php foreach ($errors as $message): ?>
    <div class="api-alert api-alert-bad"><?= atasoft_api_e($message) ?></div>
<?php endforeach; ?>

<div class="api-panel">
    <h2 style="margin-top:0;">Application details</h2>
    <p class="api-muted">You are signed in as <?= atasoft_api_e($userLabel) ?>. The application is linked to this account;
        only this account can see its status and statistics.</p>
    <form class="api-form" method="post" action="/api/register">
        <input type="hidden" name="csrf" value="<?= atasoft_api_e($csrf) ?>">
        <div class="api-field">
            <label for="name">Website name</label>
            <input id="name" name="name" type="text" maxlength="80" required
                   value="<?= atasoft_api_e($name) ?>" placeholder="e.g. VATSIM Companion">
        </div>
        <div class="api-field">
            <label for="domain">Website domain</label>
            <input id="domain" name="domain" type="text" maxlength="253" required
                   value="<?= atasoft_api_e($domain) ?>" placeholder="example.com" autocomplete="off">
            <p class="api-hint">The exact host browsers will send in the Origin header. No path, port or wildcard.
                The www. form of the same domain is accepted automatically.</p>
        </div>
        <div class="api-field">
            <label for="purpose">How will you use the API?</label>
            <textarea id="purpose" name="purpose" maxlength="2000" required
                      placeholder="Describe the pages or tools that will use the data, how often they poll, and whether you need the live stream."><?= atasoft_api_e($purpose) ?></textarea>
            <p class="api-hint">10 to 2000 characters. This is read by the administrator reviewing the application.</p>
        </div>
        <div class="api-actions" style="margin-top:0;">
            <button class="api-button" type="submit">Submit application</button>
            <a class="api-button api-button-quiet" href="/api/my-apps">My applications</a>
        </div>
    </form>
</div>

<section class="api-section">
    <h2>What happens next</h2>
    <ol class="api-muted" style="padding-left:20px;">
        <li>The application is created with the status <strong>Pending review</strong>.</li>
        <li>Publish the generated token at <code>/.well-known/atc24radar-verify.txt</code> on the domain.</li>
        <li>Press <strong>Verify domain</strong> on <a href="/api/my-apps">My applications</a>.</li>
        <li>An administrator reviews the website and approves, rejects or revokes access.</li>
    </ol>
    <p class="api-muted">You can follow every step, the current rate limit and your request statistics on the
        <a href="/api/my-apps">developer dashboard</a>. The full technical contract is in the
        <a href="/api/docs">documentation</a>.</p>
</section>
<?php
atasoft_api_page_end();
