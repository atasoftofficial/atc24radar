<?php
declare(strict_types=1);

/**
 * ATC24 Radar v8.2.0.1 - approve a Windows device.
 *
 * The app opens this page in the system browser. The controller signs in with
 * the normal Discord session, sees the device name and approves it once. The
 * page then hands a single-use code to atc24radar://; the app also polls, so a
 * browser that refuses the custom protocol does not block the sign-in.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/desktop.php';

$state = strtolower(trim((string) ($_GET['state'] ?? '')));
$challenge = strtolower(trim((string) ($_GET['challenge'] ?? '')));
$deviceHint = (string) ($_GET['device'] ?? 'Windows PC');

$error = '';
$errorTitle = 'Link expired';
$pair = null;
try {
    $pair = atasoft_desktop_pair_for_page($state);

    // The desktop app opens this page immediately, before it calls the API, so
    // a slow or failing endpoint cannot stop the browser from opening. When the
    // page is the first to see the challenge, register the pending attempt here
    // exactly as /api/v24/auth.php?action=start would.
    if ($pair === null && atasoft_desktop_is_hex($state, 16) && atasoft_desktop_is_hex($challenge, 32)) {
        if (!atasoft_auth_rate_limit('desktop_page:' . atasoft_auth_ip_hash(), 20, 60)) {
            $errorTitle = 'Too many attempts';
            $error = 'Too many sign-in attempts from this connection. Wait a minute and open the link again.';
        } elseif (atasoft_desktop_start($challenge, $state, $deviceHint) !== null) {
            $pair = atasoft_desktop_pair_for_page($state);
        }
    }
} catch (Throwable $e) {
    error_log('atc24 desktop page: ' . $e->getMessage());
    $errorTitle = 'Sign-in unavailable';
    $error = 'The sign-in store is unavailable right now. Check the website storage permissions and error log, then start again from ATC24 Radar.';
}

$authorizedCode = '';
$alreadyAuthorized = false;

if ($error !== '') {
    // The storage message is already actionable; keep it in the card below.
} elseif ($pair === null) {
    $error = 'This sign-in link is invalid or has expired. Start again from ATC24 Radar.';
} else {
    $auth = atasoft_auth_current();
    if (!$auth) {
        atasoft_auth_redirect('/login?next=' . rawurlencode('/desktop-auth?state=' . $state));
    }
    $auth = atasoft_auth_require_page();
    $user = $auth['user'];

    if ((int) $pair['authorized_at'] > 0) {
        $alreadyAuthorized = true;
    } elseif (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
        $sent = (string) ($_POST['csrf'] ?? '');
        $known = (string) ($auth['session']['csrf'] ?? '');
        if (!atasoft_auth_same_origin()) {
            http_response_code(403);
            $error = 'This form is only accepted from ATC24 Radar.';
        } elseif ($known === '' || !hash_equals($known, $sent)) {
            $error = 'Your security token expired. Reload this page and try again.';
        } else {
            $authorizedCode = (string) atasoft_desktop_authorize((int) $user['id'], $state);
            if ($authorizedCode === '') {
                $error = 'This device could not be authorized. Start again from ATC24 Radar.';
            }
        }
    }

    $device = htmlspecialchars((string) $pair['device'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $name = htmlspecialchars((string) (($user['global_name'] ?? '') !== '' ? $user['global_name'] : ($user['username'] ?? 'Controller')), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $avatar = trim((string) ($user['avatar_url'] ?? ''));
    $csrf = htmlspecialchars((string) ($auth['session']['csrf'] ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $deepLink = $authorizedCode !== ''
        ? 'atc24radar://auth?code=' . rawurlencode($authorizedCode) . '&state=' . rawurlencode($state)
        : '';
}

function atc24x(string $value): string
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
    <meta name="robots" content="noindex, nofollow" />
    <title>Authorize ATC24 Radar for Windows</title>
    <link rel="icon" href="public/assets/favicon.svg?v=8.2.0.1" type="image/svg+xml" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-desktop-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-desktop-auth.css') ?: time() ?>">
</head>
<body>
<div class="shell">
    <aside class="brand">
        <img class="logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
        <div>
            <div class="eyebrow">ATASOFT DESKTOP</div>
            <h1>ATC24 Radar<br />for Windows</h1>
        </div>
        <p>A native radar scope for PTFS. The desktop app never asks for your Discord password.</p>
        <div class="pill"><span class="dot"></span> SECURE DEVICE LINK</div>
    </aside>
    <main class="main">
        <?php if ($error !== ''): ?>
            <div class="card error">
                <h3><?= atc24x($errorTitle) ?></h3>
                <p><?= atc24x($error) ?></p>
            </div>
            <div class="actions">
                <a class="button cancel" href="/download">Back to download</a>
            </div>
        <?php elseif (!empty($alreadyAuthorized)): ?>
            <h2>Device already approved</h2>
            <p class="lead">ATC24 Radar has everything it needs. Return to the app - it will finish signing in on its own.</p>
            <div class="card success">
                <h3>You can close this tab</h3>
                <p>The app polls this authorization once every two seconds. No code needs to be copied.</p>
            </div>
        <?php elseif ($authorizedCode !== ''): ?>
            <h2>Device approved</h2>
            <p class="lead">Return to ATC24 Radar. If Windows asks whether to open the app, choose <strong>Open ATC24 Radar</strong>.</p>
            <div class="card success">
                <h3>Authorization complete</h3>
                <p>This one-time code expires in three minutes and is useless without the key held by the app.</p>
                <a class="button open" href="<?= atc24x($deepLink) ?>">OPEN ATC24 RADAR</a>
            </div>
            <p class="fine">The link uses the <code>atc24radar://</code> protocol registered by the installer. If nothing happens, simply switch back to the app.</p>
        <?php else: ?>
            <h2>Authorize this device</h2>
            <p class="lead">ATC24 Radar for Windows wants to use your existing ATC24 Radar account. Approve it once; you can revoke the session from the app or the website at any time.</p>

            <div class="card">
                <div class="device">
                    <div class="icon">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
                    </div>
                    <div>
                        <b><?= $device ?></b>
                        <span>Windows 10/11 &middot; x64 &middot; ATC24 Radar Desktop</span>
                    </div>
                </div>
                <div class="account">
                    <?php if ($avatar !== ''): ?>
                        <img src="<?= atc24x($avatar) ?>" alt="" />
                    <?php else: ?>
                        <div class="avatar-fallback"><?= atc24x(strtoupper(substr($name, 0, 1))) ?></div>
                    <?php endif; ?>
                    <div>
                        <b><?= $name ?></b>
                        <small>Signed in with Discord</small>
                    </div>
                </div>
            </div>

            <ul class="scopes">
                <li>Read live aircraft, ATIS, controllers, flight board and replay for your positions</li>
                <li>Use your own revocable 15-day session - no password is ever sent to the app</li>
                <li>Keep your Terms of Service acceptance and Privacy Policy acknowledgement exactly as it is</li>
            </ul>

            <form method="post" action="/desktop-auth?state=<?= atc24x($state) ?>">
                <input type="hidden" name="csrf" value="<?= $csrf ?>" />
                <div class="actions">
                    <button class="approve" type="submit">AUTHORIZE ATC24 RADAR</button>
                    <a class="cancel" href="/">CANCEL</a>
                </div>
            </form>
            <p class="fine">Only approve this if you started the sign-in from the app on this PC. The request expires after ten minutes.</p>
        <?php endif; ?>
        <p class="legal">
            <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/cookie-policy">Cookies</a> ·
            <a href="/acceptable-use-policy">Acceptable use</a> · <a href="/intellectual-property-policy">Intellectual property</a> ·
            <a href="/security-policy">Security</a> · <a href="/refund-policy">Refunds</a> ·
            <a href="/reporting-policy">Reporting</a>
        </p>
    </main>
</div>
</body>
</html>
