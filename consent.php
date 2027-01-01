<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - the Terms / Privacy acceptance gate (v6.1.8).
 *
 * Discord proves who the member is and Bloxlink proves which Roblox account
 * they fly; this page is where they accept the rules that come with that
 * access. Nothing on the radar is reachable until both boxes are ticked and
 * the accepted revision is written to the account (users.tos_version /
 * users.tos_accepted_at). A new revision in inc/version.php asks again.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';

$auth = atasoft_auth_require_page(true, true, true);
$user = $auth['user'];
$nextPath = atasoft_auth_safe_next((string) ($_POST['next'] ?? $_GET['next'] ?? '/'));

if (!atasoft_auth_is_verified($user)) {
    atasoft_auth_redirect('/verify?next=' . rawurlencode($nextPath));
}
if (!atasoft_auth_email_verified($user)) {
    atasoft_auth_redirect('/verify-email?next=' . rawurlencode($nextPath));
}
if (!atasoft_auth_consent_required($user)) {
    atasoft_auth_redirect($nextPath);
}

$e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$error = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $csrf = (string) ($_POST['csrf'] ?? '');
    $known = atasoft_auth_csrf($auth);
    $tos = isset($_POST['accept_terms']);
    $privacy = isset($_POST['accept_privacy']);
    $age = isset($_POST['confirm_age']);

    if (!atasoft_auth_same_origin()) {
        $error = 'This form has to be submitted from ATC24 Radar itself. Reload the page and try again.';
    } elseif ($known === '' || $csrf === '' || !hash_equals($known, $csrf)) {
        $error = 'Your security token expired. Reload the page and tick the boxes again.';
    } elseif (!$tos || !$privacy || !$age) {
        $error = 'All three confirmations are required: acceptance of the Terms of Service, acknowledgement of the Privacy Policy and the age/eligibility confirmation.';
    } elseif (!atasoft_auth_accept_consent((int) $user['id'])) {
        $error = 'The acceptance could not be saved. Check that storage/ is writable, then try again.';
    } else {
        atasoft_auth_audit('consent_accepted', (int) $user['id'], 'version=' . atasoft_auth_consent_version());
        // The receipt is written; return to the page the controller asked for.
        atasoft_auth_redirect($nextPath);
    }
}

$displayName = trim((string) (($user['global_name'] ?? '') !== '' ? $user['global_name'] : $user['username']));
$robloxName = trim((string) ($user['roblox_name'] ?? ''));
$consentVersion = atasoft_auth_consent_version();
$logoVersion = @filemtime(__DIR__ . '/logo.png') ?: time();
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Terms &amp; Privacy acceptance · ATC24 Radar by ATASOFT</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.2.0.1" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.2.0.1" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" <?= atasoft_sri('public/style-auth.css') ?>>
    <link rel="stylesheet" href="public/style-legal-notice.css?v=<?= @filemtime(__DIR__ . '/public/style-legal-notice.css') ?: time() ?>" <?= atasoft_sri('public/style-legal-notice.css') ?>>
    <link rel="stylesheet" href="public/style-status.css?v=<?= @filemtime(__DIR__ . '/public/style-status.css') ?: time() ?>" <?= atasoft_sri('public/style-status.css') ?>>
</head>

<body class="auth-body auth-body-doc legal-body">
    <main class="legal-shell">
        <header class="legal-brand">
            <a href="/" class="legal-logo-link" aria-label="ATC24 Radar by ATASOFT">
                <img class="atasoft-logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <span class="legal-build">v<?= $e(atasoft_version()) ?></span>
        </header>

        <section class="legal-card">
            <p class="auth-kicker">ATC24 Radar · Access</p>
            <h1>One step before the radar</h1>
            <p class="legal-lead">
                Discord and Bloxlink confirmed your account
                <?php if ($displayName !== ''): ?>(<strong><?= $e($displayName) ?></strong>)<?php endif; ?>
                <?php if ($robloxName !== ''): ?>, linked to <strong><?= $e($robloxName) ?></strong><?php endif; ?>.
                Please accept the Terms of Service and confirm that you have read the information notices below.
            </p>

            <?php if ($error !== ''): ?>
                <div class="legal-alert legal-alert-err" role="alert">
                    <span aria-hidden="true">!</span>
                    <p><?= $e($error) ?></p>
                </div>
            <?php endif; ?>

            <aside class="legal-notice" aria-labelledby="roblox-linking-title">
                <h2 id="roblox-linking-title">Roblox is linked through Discord for now</h2>
                <p lang="tr">
                    Sayın kullanıcılar, özür dileriz. Roblox OAuth yerine Roblox hesabınızı Discord üzerinden
                    bağlamak zorundayız. Sunucularımız Türkiye'de ve Roblox Türkiye'de ülke genelinde erişime
                    engelli; sunucularımız Discord'a erişebiliyor. Roblox engeli ülke genelinde kalktığında
                    Roblox OAuth'u geri getireceğiz. Anlayışınız için teşekkür ederiz.
                </p>
                <p lang="en" class="notice-en">
                    Dear users, we are sorry. We must link your Roblox account through Discord instead of
                    Roblox OAuth. Our servers are in Türkiye, where Roblox is blocked nationwide; our servers
                    can still reach Discord. We will restore Roblox OAuth when the nationwide block is lifted.
                    Thank you for your understanding.
                </p>
            </aside>

            <form method="post" class="legal-form" novalidate>
                    <input type="hidden" name="csrf" value="<?= $e(atasoft_auth_csrf($auth)) ?>" />
                    <input type="hidden" name="next" value="<?= $e($nextPath) ?>" />

                    <label class="legal-check">
                        <input type="checkbox" name="accept_terms" value="1" required />
                        <span>
                            I accept the <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
                            <span class="legal-rev">rev. <?= $e($consentVersion) ?></span> - fair conduct, no abuse of the
                            API, and no real-world aviation use.
                        </span>
                    </label>

                    <label class="legal-check">
                        <input type="checkbox" name="accept_privacy" value="1" required />
                        <span>
                            I have read and understood the <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
                            <span class="legal-rev">rev. <?= $e($consentVersion) ?></span> - I understand which account
                            details, chat, presence, position and replay samples are stored, and how to remove them.
                            This is an information notice (aydınlatma metni), not a consent to processing.
                        </span>
                    </label>

                    <label class="legal-check">
                        <input type="checkbox" name="confirm_age" value="1" required />
                        <span>
                            I meet Discord's minimum age, I am using my own account, and I know this is a simulator
                            client - not real air traffic control.
                        </span>
                    </label>

                    <div class="legal-actions">
                        <button type="submit" class="legal-submit">Accept and open the radar</button>
                        <a class="legal-secondary" href="/logout" data-submit-form="legal-logout">Sign out instead</a>
                    </div>
                </form>
                <form method="post" action="/logout" id="legal-logout" class="legal-hidden-form">
                    <input type="hidden" name="csrf" value="<?= $e(atasoft_auth_csrf($auth)) ?>" />
                </form>
                <p class="legal-note">
                    Your acceptance is saved with the revision and time. If the Terms of Service or the Privacy
                    Policy changes materially, this page appears once more before the radar opens.
                </p>
                <p class="legal-note">
                    These policies also apply: <a href="/acceptable-use-policy">Acceptable Use</a>,
                    <a href="/cookie-policy">Cookie Policy</a>, <a href="/intellectual-property-policy">Intellectual Property</a>,
                    <a href="/security-policy">Security Policy</a>, <a href="/refund-policy">Refund Policy</a> and
                    <a href="/reporting-policy">Reporting Policy</a>.
                </p>
                <p class="legal-note">
                    ATC24 Radar keeps a 15-day session. Accounts with no active session and no sign-in for 15 days
                    are erased automatically; you can erase everything immediately from the Account page after
                    signing in.
                </p>
        </section>

        <footer class="legal-foot">
            <span>ATASOFT ATC24 Radar · v<?= $e(atasoft_version()) ?></span>
            <span>
                <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> ·
                <a href="/cookie-policy">Cookies</a> · <a href="/acceptable-use-policy">Acceptable use</a> ·
                <a href="/intellectual-property-policy">Intellectual property</a> · <a href="/security-policy">Security</a> ·
                <a href="/refund-policy">Refunds</a> · <a href="/reporting-policy">Reporting</a> ·
                <a href="/status">Status</a>
            </span>
        </footer>
    </main>
    <script src="/public/ui-guard.js" defer<?= atasoft_sri('public/ui-guard.js') ?>></script>
</body>

</html>
