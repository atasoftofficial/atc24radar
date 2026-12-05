<?php
declare(strict_types=1);

require_once __DIR__ . '/../crypto.php';

/**
 * ATASOFT ATC24 Radar - email verification and operational notifications.
 *
 * Two jobs:
 *   1. prove that the signed-in controller owns the email address on the
 *      account with a 6-digit, 10-minute, attempt-limited OTP;
 *   2. turn the live queue/ATC transitions the radar already computes into
 *      short emails, so a controller away from the computer still hears about
 *      "queued", "your turn / now ATC" and "no longer ATC".
 *
 * The SMTP transport is the operator's own inc/secrets/mail.php. No credential
 * is ever returned to the browser, written to a log or included in an audit
 * row. The OTP itself is stored only as a password_hash digest.
 */

require_once __DIR__ . '/../radar-mail.php';

const ATASOFT_EMAIL_OTP_TTL = 600;
const ATASOFT_EMAIL_OTP_RESEND_SECONDS = 60;
const ATASOFT_EMAIL_OTP_MAX_ATTEMPTS = 5;

function atasoft_auth_email_name(array $user): string
{
    foreach (['roblox_name', 'roblox_display_name', 'global_name', 'username'] as $key) {
        $value = trim((string) ($user[$key] ?? ''));
        if ($value !== '') {
            return $value;
        }
    }
    return 'Controller';
}

function atasoft_auth_email_mask(string $email): string
{
    $email = trim($email);
    $at = strrpos($email, '@');
    if ($at === false || $at < 1) {
        return '';
    }
    $local = substr($email, 0, $at);
    $domain = substr($email, $at + 1);
    $visible = substr($local, 0, 1);
    if ($visible === '') {
        $visible = '*';
    }
    return $visible . str_repeat('•', max(2, min(8, strlen($local) - 1))) . '@' . $domain;
}

function atasoft_auth_email_client_ip(): string
{
    $ip = trim((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '';
}

function atasoft_auth_email_client_device(): string
{
    $ua = trim((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''));
    if ($ua === '') {
        return 'Unknown device';
    }
    return mb_substr(preg_replace('/[\x00-\x1F\x7F]+/', ' ', $ua) ?: 'Unknown device', 0, 160, 'UTF-8');
}

function atasoft_auth_email_refresh(int $userId): ?array
{
    try {
        $stmt = atasoft_auth_db()->prepare('SELECT * FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    } catch (Throwable $e) {
        return null;
    }
}

/**
 * Permanently stores a new address and invalidates any previous proof. The
 * caller must send a fresh OTP; changing an email never inherits trust.
 */
function atasoft_auth_email_set_address(int $userId, string $email): array
{
    $email = trim($email);
    if (!atasoft_mail_valid_email($email)) {
        return ['ok' => false, 'error' => 'invalid_email'];
    }
    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('SELECT email, email_confirmed_at FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        if (!$row) {
            return ['ok' => false, 'error' => 'account_missing'];
        }
        $same = strcasecmp(trim((string) $row['email']), $email) === 0;
        if ($same && (int) $row['email_confirmed_at'] > 0) {
            return ['ok' => true, 'error' => '', 'changed' => false];
        }
        $pdo->prepare('UPDATE users SET email = ?, email_confirmed_at = 0, email_otp_hash = NULL,
                email_otp_expires = 0, email_otp_sent_at = 0, email_otp_attempts = 0, updated_at = ?
            WHERE id = ?')->execute([$email, time(), $userId]);
        atasoft_auth_audit('email_address_changed', $userId, 'otp_required');
        return ['ok' => true, 'error' => '', 'changed' => true];
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => 'store_failed'];
    }
}

function atasoft_auth_email_set_notifications(int $userId, bool $enabled): bool
{
    try {
        atasoft_auth_db()->prepare('UPDATE users SET mail_notifications = ?, updated_at = ? WHERE id = ?')
            ->execute([$enabled ? 1 : 0, time(), $userId]);
        atasoft_auth_audit('email_notifications', $userId, $enabled ? 'on' : 'off');
        return true;
    } catch (Throwable $e) {
        return false;
    }
}

/**
 * Creates and sends one OTP. Returns a small, browser-safe result:
 *   ok / cooldown / rate_limited / missing_email / invalid_email / mail_error.
 * The code is never returned from this function and never logged.
 */
function atasoft_auth_email_issue_otp(array $user, bool $force = false): array
{
    $userId = (int) ($user['id'] ?? 0);
    $email = trim((string) ($user['email'] ?? ''));
    if ($userId <= 0) {
        return ['ok' => false, 'error' => 'account_missing', 'retry_after' => 0];
    }
    if ($email === '') {
        return ['ok' => false, 'error' => 'missing_email', 'retry_after' => 0];
    }
    if (!atasoft_mail_valid_email($email)) {
        return ['ok' => false, 'error' => 'invalid_email', 'retry_after' => 0];
    }
    if ((int) ($user['email_confirmed_at'] ?? 0) > 0) {
        return ['ok' => true, 'error' => 'already_verified', 'retry_after' => 0];
    }

    $now = time();
    $sentAt = (int) ($user['email_otp_sent_at'] ?? 0);
    if (!$force && $sentAt > 0 && $now - $sentAt < ATASOFT_EMAIL_OTP_RESEND_SECONDS) {
        return [
            'ok' => false,
            'error' => 'cooldown',
            'retry_after' => max(1, ATASOFT_EMAIL_OTP_RESEND_SECONDS - ($now - $sentAt)),
        ];
    }
    if (!atasoft_auth_rate_limit('email_otp_user:' . $userId, 5, 600)
        || !atasoft_auth_rate_limit('email_otp_ip:' . atasoft_auth_ip_hash(), 20, 600)) {
        return ['ok' => false, 'error' => 'rate_limited', 'retry_after' => 60];
    }

    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $hash = atasoft_crypto_password_hash($code);
    if (!is_string($hash) || $hash === '') {
        return ['ok' => false, 'error' => 'store_failed', 'retry_after' => 0];
    }

    try {
        atasoft_auth_db()->prepare('UPDATE users SET email_otp_hash = ?, email_otp_expires = ?,
                email_otp_sent_at = ?, email_otp_attempts = 0, updated_at = ?
            WHERE id = ?')->execute([$hash, $now + ATASOFT_EMAIL_OTP_TTL, $now, $now, $userId]);
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => 'store_failed', 'retry_after' => 0];
    }

    $sent = atasoft_radar_mail_send_otp(
        $email,
        atasoft_auth_email_name($user),
        $code,
        atasoft_auth_email_client_ip(),
        atasoft_auth_email_client_device(),
        (int) (ATASOFT_EMAIL_OTP_TTL / 60)
    );
    if (empty($sent['ok'])) {
        // Do not leave a code the controller never received. A fresh send is
        // allowed as soon as the mail path recovers.
        try {
            atasoft_auth_db()->prepare('UPDATE users SET email_otp_hash = NULL, email_otp_expires = 0,
                    email_otp_sent_at = 0, email_otp_attempts = 0 WHERE id = ?')->execute([$userId]);
        } catch (Throwable $ignored) {
            // The OTP simply expires; the important half is the error result.
        }
        error_log('ATC24 Radar OTP mail failed for user ' . $userId . ': ' . (string) ($sent['error'] ?? 'unknown'));
        atasoft_auth_audit('email_otp_mail_failed', $userId, 'transport');
        return ['ok' => false, 'error' => 'mail_error', 'retry_after' => 30];
    }

    atasoft_auth_audit('email_otp_sent', $userId, 'expires=' . ($now + ATASOFT_EMAIL_OTP_TTL));
    return ['ok' => true, 'error' => '', 'retry_after' => ATASOFT_EMAIL_OTP_RESEND_SECONDS];
}

/**
 * Verifies a 6-digit OTP. Wrong attempts are counted on the account, so a
 * copied code cannot be brute-forced from another browser.
 */
function atasoft_auth_email_verify_otp(array $user, string $code, ?bool $notifications = null): array
{
    $userId = (int) ($user['id'] ?? 0);
    $code = preg_replace('/\D/', '', (string) $code) ?? '';
    if ($userId <= 0) {
        return ['ok' => false, 'error' => 'account_missing', 'attempts_left' => 0];
    }
    if (strlen($code) !== 6) {
        return ['ok' => false, 'error' => 'invalid_code', 'attempts_left' => ATASOFT_EMAIL_OTP_MAX_ATTEMPTS];
    }
    if (!atasoft_auth_rate_limit('email_otp_verify:' . $userId, 20, 600)) {
        return ['ok' => false, 'error' => 'rate_limited', 'attempts_left' => 0];
    }

    $fresh = atasoft_auth_email_refresh($userId);
    if (!$fresh) {
        return ['ok' => false, 'error' => 'account_missing', 'attempts_left' => 0];
    }
    $hash = (string) ($fresh['email_otp_hash'] ?? '');
    $expires = (int) ($fresh['email_otp_expires'] ?? 0);
    $attempts = (int) ($fresh['email_otp_attempts'] ?? 0);
    if ($hash === '' || $expires <= 0) {
        return ['ok' => false, 'error' => 'no_code', 'attempts_left' => 0];
    }
    if ($expires < time()) {
        return ['ok' => false, 'error' => 'expired', 'attempts_left' => 0];
    }
    if ($attempts >= ATASOFT_EMAIL_OTP_MAX_ATTEMPTS) {
        return ['ok' => false, 'error' => 'locked', 'attempts_left' => 0];
    }
    if (!atasoft_crypto_password_verify($code, $hash)) {
        $attempts += 1;
        try {
            atasoft_auth_db()->prepare('UPDATE users SET email_otp_attempts = ?, updated_at = ? WHERE id = ?')
                ->execute([$attempts, time(), $userId]);
        } catch (Throwable $ignored) {
            // The response still says the attempt failed.
        }
        atasoft_auth_audit('email_otp_failed', $userId, 'attempt=' . $attempts);
        $left = max(0, ATASOFT_EMAIL_OTP_MAX_ATTEMPTS - $attempts);
        return ['ok' => false, 'error' => $left === 0 ? 'locked' : 'invalid_code', 'attempts_left' => $left];
    }

    try {
        $now = time();
        atasoft_auth_db()->prepare('UPDATE users SET email_confirmed_at = ?, email_otp_hash = NULL,
                email_otp_expires = 0, email_otp_sent_at = 0, email_otp_attempts = 0, updated_at = ?
            WHERE id = ?')->execute([$now, $now, $userId]);
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => 'store_failed', 'attempts_left' => 0];
    }
    // Apply the checkbox from the verification form before the welcome mail is
    // composed, so an unchecked box is not told that notifications are open.
    if ($notifications !== null) {
        atasoft_auth_email_set_notifications($userId, $notifications);
    }

    $verifiedUser = atasoft_auth_email_refresh($userId);
    atasoft_auth_audit('email_verified', $userId, 'otp');
    if ($verifiedUser) {
        $email = (string) ($verifiedUser['email'] ?? '');
        $name = atasoft_auth_email_name($verifiedUser);
        if ($email !== '' && (int) ($verifiedUser['mail_notifications'] ?? 1) === 1) {
            atasoft_radar_mail_defer(static function () use ($email, $name): void {
                $result = atasoft_radar_mail_send_welcome($email, $name);
                if (empty($result['ok'])) {
                    error_log('ATC24 Radar welcome mail failed.');
                }
            });
        }
    }

    return ['ok' => true, 'error' => '', 'attempts_left' => ATASOFT_EMAIL_OTP_MAX_ATTEMPTS, 'user' => $verifiedUser];
}

/** Queues work after the HTTP response where the host supports it. */
function atasoft_radar_mail_defer(callable $job): void
{
    register_shutdown_function(static function () use ($job): void {
        if (function_exists('fastcgi_finish_request')) {
            @fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            @litespeed_finish_request();
        } elseif (function_exists('flush')) {
            @flush();
        }
        try {
            $job();
        } catch (Throwable $e) {
            error_log('ATC24 Radar deferred mail failed: ' . get_class($e));
        }
    });
}

function atasoft_radar_mail_claim_event(int $userId, string $kind, string $eventKey): bool
{
    try {
        $stmt = atasoft_auth_db()->prepare('INSERT OR IGNORE INTO mail_events
            (user_id, kind, event_key, status, created_at) VALUES (?, ?, ?, ?, ?)');
        $stmt->execute([$userId, $kind, mb_substr($eventKey, 0, 200, 'UTF-8'), 'queued', time()]);
        if ($stmt->rowCount() !== 1) {
            return false;
        }
        if (random_int(1, 100) === 1) {
            atasoft_auth_db()->prepare('DELETE FROM mail_events WHERE created_at < ?')
                ->execute([time() - 90 * 86400]);
        }
        return true;
    } catch (Throwable $e) {
        return false;
    }
}

function atasoft_radar_mail_finish_event(int $userId, string $eventKey, bool $ok): void
{
    try {
        atasoft_auth_db()->prepare('UPDATE mail_events SET status = ?, error = ?, sent_at = ?
            WHERE user_id = ? AND event_key = ?')
            ->execute([$ok ? 'sent' : 'failed', $ok ? null : 'transport', time(), $userId, mb_substr($eventKey, 0, 200, 'UTF-8')]);
    } catch (Throwable $ignored) {
        // The audit is best effort.
    }
}

/**
 * The live-state hook called by api-state.php after queue_sync(). It records
 * the transition immediately and defers the SMTP work until after the polling
 * response has been sent.
 *
 * Queue events are one-shot by construction in positions.php, but the mail
 * event table is a second guard (two tabs, a retried request). Held seats are
 * compared with mail_state so the first poll after a seat is claimed sends
 * "now ATC" and the first empty poll sends "no longer ATC".
 */
function atasoft_radar_notify_state(array $user, array $claims, array $queueEvents): void
{
    $userId = (int) ($user['id'] ?? 0);
    if ($userId <= 0) {
        return;
    }
    $email = trim((string) ($user['email'] ?? ''));
    $enabled = (int) ($user['email_confirmed_at'] ?? 0) > 0
        && (int) ($user['mail_notifications'] ?? 1) === 1
        && $email !== ''
        && atasoft_mail_valid_email($email);
    $name = atasoft_auth_email_name($user);

    $labels = [];
    foreach ($claims as $claim) {
        $label = trim((string) ($claim['label'] ?? ''));
        if ($label !== '') {
            $labels[$label] = true;
        }
    }
    $current = array_keys($labels);
    sort($current, SORT_STRING);

    $previous = [];
    try {
        $stmt = atasoft_auth_db()->prepare('SELECT last_positions FROM mail_state WHERE user_id = ?');
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        if ($row) {
            $decoded = json_decode((string) $row['last_positions'], true);
            if (is_array($decoded)) {
                $previous = array_values(array_filter(array_map(static fn ($label): string => trim((string) $label), $decoded), static fn (string $label): bool => $label !== ''));
            }
        }
    } catch (Throwable $e) {
        $previous = [];
    }

    // Record the new snapshot before sending, so a second concurrent poll sees
    // the transition as already handled rather than sending the same mail twice.
    try {
        atasoft_auth_db()->prepare('INSERT INTO mail_state (user_id, last_positions, updated_at)
            VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET
            last_positions = excluded.last_positions, updated_at = excluded.updated_at')
            ->execute([$userId, json_encode($current, JSON_UNESCAPED_SLASHES), time()]);
    } catch (Throwable $e) {
        // Without state we can still send a one-shot queue event.
    }

    if (!$enabled) {
        return;
    }

    $promoted = [];
    $events = is_array($queueEvents) ? $queueEvents : [];
    foreach ($events as $event) {
        if (!is_array($event)) {
            continue;
        }
        $type = (string) ($event['type'] ?? '');
        $label = trim((string) ($event['label'] ?? ''));
        if ($label === '') {
            continue;
        }
        $at = (int) ($event['at'] ?? time());
        if ($type === 'joined') {
            $key = 'queue:joined:' . $label . ':' . $at;
            if (!atasoft_radar_mail_claim_event($userId, 'queue', $key)) {
                continue;
            }
            $rank = max(1, (int) ($event['rank'] ?? ((int) ($event['ahead'] ?? 0) + 1)));
            $ahead = max(0, (int) ($event['ahead'] ?? 0));
            atasoft_radar_mail_defer(static function () use ($email, $name, $label, $rank, $ahead, $userId, $key): void {
                $result = atasoft_radar_mail_send_queue($email, $name, $label, $rank, $ahead);
                atasoft_radar_mail_finish_event($userId, $key, !empty($result['ok']));
                if (empty($result['ok'])) {
                    error_log('ATC24 Radar queue mail failed.');
                }
            });
        } elseif ($type === 'your_turn') {
            $promoted[$label] = true;
            $key = 'queue:turn:' . $label . ':' . $at;
            if (!atasoft_radar_mail_claim_event($userId, 'atc', $key)) {
                continue;
            }
            atasoft_radar_mail_defer(static function () use ($email, $name, $label, $userId, $key): void {
                $result = atasoft_radar_mail_send_atc($email, $name, $label);
                atasoft_radar_mail_finish_event($userId, $key, !empty($result['ok']));
                if (empty($result['ok'])) {
                    error_log('ATC24 Radar ATC mail failed.');
                }
            });
        }
    }

    // A seat claimed without a queue entry: still tell the controller the radar
    // is live. One mail for the seat set, not one per position.
    if ($current && !$previous) {
        $unpromoted = array_values(array_filter($current, static fn (string $label): bool => !isset($promoted[$label])));
        if ($unpromoted) {
            $seat = implode(', ', $unpromoted);
            $key = 'atc:active:' . $seat . ':' . time();
            if (atasoft_radar_mail_claim_event($userId, 'atc', $key)) {
                atasoft_radar_mail_defer(static function () use ($email, $name, $seat, $userId, $key): void {
                    $result = atasoft_radar_mail_send_atc($email, $name, $seat);
                    atasoft_radar_mail_finish_event($userId, $key, !empty($result['ok']));
                });
            }
        }
    } elseif (!$current && $previous) {
        $seat = implode(', ', $previous);
        $key = 'atc:lost:' . $seat . ':' . time();
        if (atasoft_radar_mail_claim_event($userId, 'atc_lost', $key)) {
            atasoft_radar_mail_defer(static function () use ($email, $name, $seat, $userId, $key): void {
                $result = atasoft_radar_mail_send_atc_lost($email, $name, $seat);
                atasoft_radar_mail_finish_event($userId, $key, !empty($result['ok']));
            });
        }
    }
}
