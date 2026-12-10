<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - email ownership gateway (step 3).
 *
 * Discord proves the account, Bloxlink proves the Roblox identity, and this page
 * proves the controller can read the address that will receive queue/ATC mail.
 * The code is six digits, expires in ten minutes, allows five wrong attempts
 * and is stored only as a password_hash digest.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';

$next = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));
$auth = atasoft_auth_current();
if (!$auth) {
    $resume = '/verify-email' . ($next !== '/' ? '?next=' . rawurlencode($next) : '');
    atasoft_auth_redirect('/login?next=' . rawurlencode($resume));
}
$user = $auth['user'];
if (!atasoft_auth_is_verified($user)) {
    atasoft_auth_redirect('/verify');
}

$e = static fn ($value): string => htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$csrf = atasoft_auth_csrf($auth);
$settingsMode = isset($_GET['settings']);
$error = '';
$notice = '';

$fresh = atasoft_auth_email_refresh((int) $user['id']);
if ($fresh) {
    $user = $fresh;
}
$email = trim((string) ($user['email'] ?? ''));
$confirmed = atasoft_auth_email_verified($user);

if ($confirmed && !$settingsMode) {
    atasoft_auth_redirect($next);
}

if (isset($_GET['saved'])) {
    $notice = 'Your notification preference has been saved.';
}
if (isset($_GET['sent'])) {
    $notice = 'A 6-digit code has been sent. Check your inbox and spam folder.';
}

// The login and Bloxlink callbacks land here with ?send=1 once. The guard is a
// POST elsewhere, but this first GET is the one place an automatic send is
// wanted; the one-minute cooldown prevents a refresh from mailing repeatedly.
if (!$confirmed && isset($_GET['send']) && $email !== '') {
    $result = atasoft_auth_email_issue_otp($user);
    if (!empty($result['ok'])) {
        atasoft_auth_redirect('/verify-email?sent=1&next=' . rawurlencode($next));
    }
    $reason = (string) ($result['error'] ?? '');
    if ($reason === 'cooldown') {
        $notice = 'A code was sent recently. Check your inbox; wait '
            . max(1, (int) ($result['retry_after'] ?? 0)) . ' seconds for a new code.';
    } elseif ($reason === 'mail_error') {
        $notice = 'The code could not be sent. You can try again with the button below.';
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $sent = (string) ($_POST['csrf'] ?? '');
    if (!atasoft_auth_same_origin()) {
        $error = 'This form was not submitted from ATC24 Radar. Refresh the page and try again.';
    } elseif ($csrf === '' || $sent === '' || !hash_equals($csrf, $sent)) {
        $error = 'Your security token has expired. Refresh the page and try again.';
    } else {
        $action = (string) ($_POST['action'] ?? '');
        if ($action === 'send') {
            $target = trim((string) ($_POST['email'] ?? $email));
            if ($target === '') {
                $error = 'Enter an email address first.';
            } elseif (!atasoft_mail_valid_email($target)) {
                $error = 'Enter a valid email address.';
            } else {
                if (strcasecmp($target, $email) !== 0 || !$confirmed) {
                    $set = atasoft_auth_email_set_address((int) $user['id'], $target);
                    if (empty($set['ok'])) {
                        $error = 'The email address could not be saved. Try again.';
                    } else {
                        $fresh = atasoft_auth_email_refresh((int) $user['id']);
                        if ($fresh) {
                            $user = $fresh;
                            $email = trim((string) ($user['email'] ?? ''));
                        }
                    }
                }
                if ($error === '') {
                    $result = atasoft_auth_email_issue_otp($user);
                    if (!empty($result['ok'])) {
                        atasoft_auth_redirect('/verify-email?sent=1&next=' . rawurlencode($next));
                    }
                    $code = (string) ($result['error'] ?? 'mail_error');
                    $retry = (int) ($result['retry_after'] ?? 0);
                    $error = match ($code) {
                        'cooldown' => 'Wait ' . max(1, $retry) . ' seconds for a new code.',
                        'rate_limited' => 'You requested too many codes. Try again in a few minutes.',
                        'missing_email' => 'There is no email address on your account. You can add one below.',
                        'invalid_email' => 'The Discord email address is invalid. Enter a new address below.',
                        'mail_error' => 'Email could not be sent right now. Try again in a minute.',
                        'already_verified' => 'This email address is already verified.',
                        default => 'The code could not be sent. Try again.',
                    };
                }
            }
        } elseif ($action === 'verify' && !$confirmed) {
            $code = (string) ($_POST['code'] ?? '');
            $result = atasoft_auth_email_verify_otp($user, $code, isset($_POST['notifications']));
            if (!empty($result['ok'])) {
                atasoft_auth_audit('email_gate_passed', (int) $user['id'], 'otp');
                atasoft_auth_redirect($next);
            }
            $reason = (string) ($result['error'] ?? 'invalid_code');
            $left = (int) ($result['attempts_left'] ?? 0);
            $error = match ($reason) {
                'invalid_code' => 'The code is incorrect. You have ' . $left . ' attempts left.',
                'expired' => 'The code has expired. Request a new one.',
                'locked' => 'Too many incorrect attempts. Request a new code.',
                'no_code' => 'Request a code to your email address first.',
                'rate_limited' => 'Too many attempts. Try again in a few minutes.',
                'store_failed' => 'Verification could not be saved. Try again.',
                default => 'The code could not be verified. Try again.',
            };
        } elseif ($action === 'settings' && $confirmed) {
            if (atasoft_auth_email_set_notifications((int) $user['id'], isset($_POST['notifications']))) {
                atasoft_auth_redirect('/verify-email?settings=1&saved=1');
            }
            $error = 'The notification preference could not be saved. Try again.';
        }
    }
}

$fresh = atasoft_auth_email_refresh((int) $user['id']);
if ($fresh) {
    $user = $fresh;
}
$email = trim((string) ($user['email'] ?? ''));
$confirmed = atasoft_auth_email_verified($user);
$masked = atasoft_auth_email_mask($email);
$hasCode = (string) ($user['email_otp_hash'] ?? '') !== '' && (int) ($user['email_otp_expires'] ?? 0) > time();
$sentAt = (int) ($user['email_otp_sent_at'] ?? 0);
$retryAfter = max(0, ATASOFT_EMAIL_OTP_RESEND_SECONDS - (time() - $sentAt));
$displayName = trim((string) (($user['global_name'] ?? '') !== '' ? $user['global_name'] : ($user['roblox_name'] ?? $user['username'] ?? '')));
if ($displayName === '') {
    $displayName = 'Controller';
}
$logoVersion = @filemtime(__DIR__ . '/logo.png') ?: time();
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Email verification · ATC24 Radar</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" />
    <style>
        .auth-email-main { max-width: 680px; margin: 0 auto; }
        .auth-email-card { padding: 30px 30px 26px; }
        .auth-email-address { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:18px 0 22px; padding:14px 16px; border:1px solid rgba(148,163,184,.22); border-radius:12px; background:rgba(15,23,42,.45); }
        .auth-email-address strong { color:#e2e8f0; font-size:14px; word-break:break-all; }
        .auth-email-address span { color:#5be2a1; font-size:11px; font-weight:700; letter-spacing:.8px; text-transform:uppercase; }
        .auth-email-form { display:grid; gap:12px; margin-top:12px; }
        .auth-email-label { display:block; color:#94a3b8; font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; }
        .auth-email-input { width:100%; box-sizing:border-box; border:1px solid rgba(148,163,184,.3); border-radius:11px; background:rgba(2,6,23,.65); color:#f8fafc; padding:14px 15px; font:inherit; font-size:14px; outline:none; }
        .auth-email-input:focus { border-color:#2dd4bf; box-shadow:0 0 0 3px rgba(45,212,191,.14); }
        .auth-email-code { text-align:center; font-family:"IBM Plex Mono",Consolas,monospace; font-size:30px; font-weight:600; letter-spacing:10px; padding:15px 8px 15px 18px; }
        .auth-email-check { display:flex; gap:10px; align-items:flex-start; color:#cbd5e1; font-size:13px; line-height:1.6; }
        .auth-email-check input { margin-top:3px; accent-color:#2dd4bf; }
        .auth-email-actions { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-top:8px; }
        .auth-email-button { border:0; border-radius:11px; padding:13px 20px; font:inherit; font-size:13px; font-weight:800; letter-spacing:.3px; cursor:pointer; color:#03121b; background:linear-gradient(135deg,#5eead4,#38bdf8); }
        .auth-email-button[disabled] { opacity:.48; cursor:not-allowed; }
        .auth-email-button-secondary { color:#e2e8f0; background:rgba(148,163,184,.12); border:1px solid rgba(148,163,184,.25); }
        .auth-email-note { color:#94a3b8; font-size:12px; line-height:1.7; margin:14px 0 0; }
        .auth-email-error { margin:0 0 16px; padding:12px 14px; border:1px solid rgba(248,113,113,.35); border-radius:11px; background:rgba(127,29,29,.28); color:#fecaca; font-size:13px; line-height:1.6; }
        .auth-email-ok { margin:0 0 16px; padding:12px 14px; border:1px solid rgba(45,212,191,.3); border-radius:11px; background:rgba(13,148,136,.16); color:#99f6e4; font-size:13px; line-height:1.6; }
        .auth-email-divider { height:1px; background:rgba(148,163,184,.16); margin:24px 0; }
        .auth-email-small { font-size:12px; color:#94a3b8; line-height:1.7; }
        .auth-email-small a { color:#7dd3fc; }
        @media (max-width:640px){ .auth-email-card{padding:22px 18px;} .auth-email-code{font-size:26px;letter-spacing:8px;} }
    </style>
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" />
</head>

<body class="auth-body auth-body-verification" data-radar-mode="gold-transparent">
    <div class="auth-verify-shell">
        <header class="auth-nav auth-nav-verify auth-nav-center">
            <a class="auth-brand auth-brand-link" href="/" aria-label="ATASOFT ATC24 Radar">
                <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div class="auth-nav-meta">
                <span class="auth-live-dot" aria-hidden="true"></span>
                <span>Secure session</span>
                <span class="auth-nav-divider" aria-hidden="true"></span>
                <a class="auth-nav-link" href="/account">Manage account</a>
                <form method="post" action="/logout" style="display:inline;margin:0;">
                    <input type="hidden" name="csrf" value="<?= $e($csrf) ?>" />
                    <button type="submit" class="auth-nav-link"
                        style="background:none;border:0;padding:0;font:inherit;cursor:pointer;">Sign out</button>
                </form>
            </div>
        </header>

        <main class="auth-verify-main auth-email-main">
            <div class="auth-verify-heading">
                <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Email security · Step 3 / 3</p>
                <h1>Email <span class="auth-gradient-text">verification</span> for notifications</h1>
                <p class="auth-verify-sub">
                    Discord and Bloxlink have verified your account. We'll send a short notification to this address
                    when you join the queue, when it's your turn, and when you are no longer ATC.
                </p>
            </div>

            <section class="auth-verification-panel auth-email-card" aria-labelledby="email-verify-title">
                <div class="auth-panel-head">
                    <div>
                        <p class="auth-panel-kicker">Account email</p>
                        <h2 id="email-verify-title"><?= $confirmed ? 'Verified' : 'Verify with a 6-digit code' ?></h2>
                    </div>
                    <span class="auth-state-badge <?= $confirmed ? 'auth-state-ok' : 'auth-state-pending' ?>">
                        <span class="auth-state-dot" aria-hidden="true"></span><?= $confirmed ? 'Verified' : 'Pending' ?>
                    </span>
                </div>

                <?php if ($error !== ''): ?>
                    <div class="auth-email-error" role="alert"><?= $e($error) ?></div>
                <?php endif; ?>
                <?php if ($notice !== ''): ?>
                    <div class="auth-email-ok" role="status"><?= $e($notice) ?></div>
                <?php endif; ?>

                <?php if ($email !== ''): ?>
                    <div class="auth-email-address">
                        <strong><?= $e($masked !== '' ? $masked : $email) ?></strong>
                        <span><?= $confirmed ? '✓ verified' : 'awaiting code' ?></span>
                    </div>
                <?php endif; ?>

                <?php if ($confirmed && $settingsMode): ?>
                    <p class="auth-email-small">
                        <strong><?= $e($displayName) ?></strong>, you can choose to have queue and ATC notifications sent to this address.
                        Security and account emails (verification, sign-in alerts) are independent of this preference.
                    </p>
                    <form class="auth-email-form" method="post" action="/verify-email?settings=1">
                        <input type="hidden" name="csrf" value="<?= $e($csrf) ?>" />
                        <input type="hidden" name="action" value="settings" />
                        <label class="auth-email-check">
                            <input type="checkbox" name="notifications" value="1" <?= ((int) ($user['mail_notifications'] ?? 0) === 1) ? 'checked' : '' ?> />
                            <span>Send queue and ATC emails (recommended).</span>
                        </label>
                        <div class="auth-email-actions">
                            <button class="auth-email-button" type="submit">Save preference</button>
                            <a class="auth-email-button auth-email-button-secondary" href="/" style="text-decoration:none;">Back to radar</a>
                        </div>
                    </form>
                <?php elseif (!$confirmed): ?>
                    <?php if ($email === ''): ?>
                        <p class="auth-email-small">Discord did not share an email address. Enter the address where you want to receive notifications below; we'll send the code there.</p>
                    <?php endif; ?>
                    <form class="auth-email-form" method="post" action="/verify-email">
                        <input type="hidden" name="csrf" value="<?= $e($csrf) ?>" />
                        <input type="hidden" name="action" value="send" />
                        <?php if ($email === ''): ?>
                            <label class="auth-email-label" for="email-address">Email address</label>
                            <input class="auth-email-input" id="email-address" name="email" type="email" maxlength="254"
                                autocomplete="email" required placeholder="you@example.com" />
                        <?php else: ?>
                            <input type="hidden" name="email" value="<?= $e($email) ?>" />
                        <?php endif; ?>
                        <div class="auth-email-actions">
                            <button class="auth-email-button" type="submit" <?= $retryAfter > 0 ? 'disabled' : '' ?>>
                                <?= $email === '' ? 'Send code' : ($hasCode ? 'Send new code' : 'Send 6-digit code') ?>
                            </button>
                            <?php if ($retryAfter > 0): ?>
                                <span class="auth-email-note"><?= (int) $retryAfter ?> seconds until a new code.</span>
                            <?php endif; ?>
                        </div>
                    </form>

                    <?php if ($hasCode): ?>
                        <div class="auth-email-divider"></div>
                        <form class="auth-email-form" method="post" action="/verify-email">
                            <input type="hidden" name="csrf" value="<?= $e($csrf) ?>" />
                            <input type="hidden" name="action" value="verify" />
                            <label class="auth-email-label" for="email-otp">6-digit code from your email</label>
                            <input class="auth-email-input auth-email-code" id="email-otp" name="code" type="text"
                                inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"
                                required autofocus placeholder="000000" aria-describedby="email-otp-help" />
                            <p class="auth-email-note" id="email-otp-help">The code is valid for 10 minutes. After 5 incorrect attempts, request a new one.</p>
                            <label class="auth-email-check">
                                <input type="checkbox" name="notifications" value="1" checked />
                                <span>Receive queue and ATC notifications by email.</span>
                            </label>
                            <div class="auth-email-actions">
                                <button class="auth-email-button" type="submit">Verify and open radar</button>
                            </div>
                        </form>
                    <?php endif; ?>

                    <div class="auth-email-divider"></div>
                    <details>
                        <summary class="auth-email-small" style="cursor:pointer;">Change email address</summary>
                        <form class="auth-email-form" method="post" action="/verify-email" style="margin-top:12px;">
                            <input type="hidden" name="csrf" value="<?= $e($csrf) ?>" />
                            <input type="hidden" name="action" value="send" />
                            <label class="auth-email-label" for="email-new">New email address</label>
                            <input class="auth-email-input" id="email-new" name="email" type="email" maxlength="254"
                                autocomplete="email" required placeholder="new@example.com" />
                            <div class="auth-email-actions">
                                <button class="auth-email-button auth-email-button-secondary" type="submit">Send code to this address</button>
                            </div>
                        </form>
                    </details>
                <?php endif; ?>

                <p class="auth-email-note">
                    Never share the code. This email is sent from <strong>noreply@atasoft.xyz</strong> for your ATC24 Radar account.
                </p>
            </section>

            <footer class="auth-footer auth-footer-verify">
                <p>ATASOFT ATC24 Radar <span aria-hidden="true">·</span> Email security</p>
                <nav aria-label="Support links">
                    <a href="/privacy">Privacy</a>
                    <a href="/terms">Terms of Service</a>
                </nav>
            </footer>
        </main>
    </div>
</body>

</html>
