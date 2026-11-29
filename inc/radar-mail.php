<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - transactional email.
 *
 * The SMTP transport is the operator's own mail.php, copied byte for byte to
 * inc/secrets/mail.php (HTTP-denied and git-ignored). This file only supplies
 * the radar's templates and a local capture mode for tests: the production
 * send still calls atasoft_mail_send_smtp() with the same host, port, account,
 * password and noreply@atasoft.xyz sender.
 */

if (!defined('ATASOFT_MAIL_FROM_NAME')) {
    define('ATASOFT_MAIL_FROM_NAME', 'ATC24 Radar');
}
if (!defined('ATASOFT_RADAR_MAIL_LOGO_URL')) {
    define('ATASOFT_RADAR_MAIL_LOGO_URL', 'https://atc24radar.atasoft.xyz/logo.png?v=8.2.0.3');
}
if (!defined('ATASOFT_RADAR_MAIL_FALLBACK_ORIGIN')) {
    define('ATASOFT_RADAR_MAIL_FALLBACK_ORIGIN', 'https://atc24radar.atasoft.xyz');
}

// The SMTP transport is a server-only secret. A fresh clone and the public
// GitHub tree intentionally do not include it: queue/email features then
// answer a clear "not configured" result instead of taking the whole page
// down with a fatal include. Production copies inc/secrets/mail.php into place
// exactly as before.
$atasoftMailTransport = __DIR__ . '/secrets/mail.php';
if (is_file($atasoftMailTransport)) {
    require_once $atasoftMailTransport;
}
if (!defined('ATASOFT_MAIL_FROM')) {
    define('ATASOFT_MAIL_FROM', 'noreply@atc24radar.atasoft.xyz');
}
if (!function_exists('atasoft_mail_send_smtp')) {
    /** @return array{ok:bool,error:string} */
    function atasoft_mail_send_smtp(string $toEmail, string $toName, string $subject, string $html, string $plain): array
    {
        return ['ok' => false, 'error' => 'mail_not_configured'];
    }
}

function atasoft_radar_mail_origin(): string
{
    if (function_exists('atasoft_auth_config')) {
        $config = atasoft_auth_config();
        $origin = trim((string) ($config['app_origin'] ?? ''));
        if ($origin !== '') {
            return rtrim($origin, '/');
        }
    }
    return rtrim((string) ATASOFT_RADAR_MAIL_FALLBACK_ORIGIN, '/');
}

function atasoft_radar_mail_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function atasoft_radar_mail_button(string $label, string $url): string
{
    $label = atasoft_radar_mail_e($label);
    $url = atasoft_radar_mail_e($url);
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 6px;">'
        . '<tr><td bgcolor="#0b8f86" style="border-radius:11px;background-color:#0b8f86;">'
        . '<a href="' . $url . '" target="_blank" rel="noopener" '
        . 'style="display:inline-block;padding:13px 28px;font-family:Arial,Helvetica,sans-serif;font-size:14px;'
        . 'font-weight:bold;letter-spacing:.2px;color:#ffffff;text-decoration:none;border-radius:11px;">'
        . $label . '</a></td></tr></table>';
}

function atasoft_radar_mail_meta(array $rows): string
{
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        . 'bgcolor="#f6f9fd" style="width:100%;background-color:#f6f9fd;border:1px solid #e2ebf5;'
        . 'border-radius:12px;margin:20px 0;">';
    foreach ($rows as $row) {
        $label = atasoft_radar_mail_e((string) ($row[0] ?? ''));
        $value = (string) ($row[1] ?? '');
        $html .= '<tr>'
            . '<td style="padding:12px 16px 4px;font-family:Arial,Helvetica,sans-serif;font-size:10px;'
            . 'letter-spacing:1.2px;text-transform:uppercase;color:#7b8ea5;font-weight:bold;">' . $label . '</td>'
            . '<td style="padding:12px 16px 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
            . 'color:#0d1b2a;text-align:right;vertical-align:top;">' . $value . '</td>'
            . '</tr>';
    }
    return $html . '</table>';
}

/** A compact numbered "what happens next" block shared by the account mails. */
function atasoft_radar_mail_steps(array $steps): string
{
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        . 'style="width:100%;margin:18px 0 4px;">';
    $number = 1;
    foreach ($steps as $step) {
        $text = (string) $step;
        if ($text === '') {
            continue;
        }
        $html .= '<tr>'
            . '<td width="30" valign="top" style="padding:0 10px 12px 0;">'
            . '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
            . '<td width="24" height="24" bgcolor="#e8f7f5" style="width:24px;height:24px;background-color:#e8f7f5;'
            . 'border-radius:12px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:11px;'
            . 'font-weight:bold;color:#0b8f86;">' . $number . '</td></tr></table></td>'
            . '<td valign="top" style="padding:2px 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
            . 'line-height:1.6;color:#475569;">' . $text . '</td>'
            . '</tr>';
        ++$number;
    }
    return $html . '</table>';
}

function atasoft_radar_mail_shell(string $preheader, string $contentHtml): string
{
    $origin = atasoft_radar_mail_origin();
    $support = defined('ATASOFT_MAIL_SUPPORT_URL') ? (string) ATASOFT_MAIL_SUPPORT_URL : 'https://support.atasoft.xyz';
    $year = date('Y');
    $preheader = atasoft_radar_mail_e($preheader);

    return '<!DOCTYPE html><html lang="en"><head>'
        . '<meta charset="UTF-8">'
        . '<meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="color-scheme" content="light only">'
        . '<meta name="supported-color-schemes" content="light only">'
        . '<title>ATC24 Radar</title>'
        . '<style>'
        . ':root{color-scheme:light only;supported-color-schemes:light only;}'
        . 'body,table,td{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}'
        . 'img{-ms-interpolation-mode:bicubic;border:0;}'
        . '@media (prefers-color-scheme:dark){'
        . '.radar-bg{background-color:#eaf1f9!important;}'
        . '.radar-card{background-color:#ffffff!important;}'
        . '.radar-body,.radar-body *{color:#0d1b2a!important;}'
        . '.radar-footer{background-color:#071421!important;}'
        . '.radar-footer,.radar-footer *{color:#93a4b8!important;}'
        . '}'
        . '[data-ogsc] .radar-bg,[data-ogsb] .radar-bg{background-color:#eaf1f9!important;}'
        . '[data-ogsc] .radar-card,[data-ogsb] .radar-card{background-color:#ffffff!important;}'
        . '[data-ogsc] .radar-body,[data-ogsc] .radar-body *,[data-ogsb] .radar-body,[data-ogsb] .radar-body *{color:#0d1b2a!important;}'
        . '[data-ogsc] .radar-footer,[data-ogsb] .radar-footer{background-color:#071421!important;}'
        . '</style>'
        . '</head>'
        . '<body class="radar-bg" bgcolor="#eaf1f9" style="margin:0;padding:0;background-color:#eaf1f9;'
        . 'font-family:Arial,Helvetica,sans-serif;color:#0d1b2a;">'
        . '<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;color:transparent;'
        . 'font-size:1px;line-height:1px;">' . $preheader . '</div>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eaf1f9" '
        . 'class="radar-bg" style="background-color:#eaf1f9;padding:34px 12px;"><tr><td align="center">'
        . '<table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" '
        . 'class="radar-card" style="width:100%;max-width:620px;background-color:#ffffff;border:1px solid #dbe6f3;'
        . 'border-radius:20px;overflow:hidden;">'
        . '<tr><td bgcolor="#071421" style="background-color:#071421;padding:20px 30px;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td align="left" style="vertical-align:middle;">'
        . '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td style="vertical-align:middle;font-family:Georgia,\'Times New Roman\',serif;font-size:30px;'
        . 'line-height:1;color:#d4af37;" aria-hidden="true">&#9992;&#65038;</td>'
        . '</td>'
        . '<td style="padding-left:12px;vertical-align:middle;">'
        . '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#ffffff;'
        . 'letter-spacing:1.6px;">ATC24 RADAR</div>'
        . '<div style="font-family:Arial,Helvetica,sans-serif;font-size:9px;font-weight:bold;color:#8fa3b8;'
        . 'letter-spacing:1.5px;margin-top:3px;">ATASOFT · LIVE OPERATIONS</div>'
        . '</td></tr></table></td>'
        . '<td align="right" style="vertical-align:middle;font-family:Arial,Helvetica,sans-serif;font-size:9px;'
        . 'font-weight:bold;letter-spacing:1.5px;color:#8fa3b8;text-transform:uppercase;">TACTICAL NOTICE</td>'
        . '</tr></table></td></tr>'
        . '<tr><td bgcolor="#0b8f86" style="height:4px;background-color:#0b8f86;'
        . 'background-image:linear-gradient(90deg,#12b8a6,#2f7cf6);font-size:0;line-height:0;">&nbsp;</td></tr>'
        . '<tr><td bgcolor="#ffffff" class="radar-card radar-body" '
        . 'style="background-color:#ffffff;padding:34px 32px 28px;color:#0d1b2a;">'
        . $contentHtml
        . '</td></tr>'
        . '<tr><td bgcolor="#071421" class="radar-footer" '
        . 'style="background-color:#071421;padding:24px 32px;color:#93a4b8;font-family:Arial,Helvetica,sans-serif;'
        . 'font-size:12px;line-height:1.75;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td style="padding-bottom:10px;">'
        . '<strong style="color:#ffffff;font-size:13px;">ATC24 Radar by ATASOFT</strong><br>'
        . 'Live ATC positions, queues and flight tracking.'
        . '</td></tr><tr><td style="padding-bottom:12px;">'
        . '<a href="' . atasoft_radar_mail_e($origin) . '" target="_blank" rel="noopener" '
        . 'style="color:#7dd3fc;text-decoration:none;font-weight:bold;margin-right:16px;">Open radar</a>'
        . '<a href="' . atasoft_radar_mail_e($origin . '/account') . '" target="_blank" rel="noopener" '
        . 'style="color:#94a3b8;text-decoration:none;margin-right:16px;">Manage account</a>'
        . '<a href="' . atasoft_radar_mail_e($support) . '" target="_blank" rel="noopener" '
        . 'style="color:#94a3b8;text-decoration:none;margin-right:16px;">Support</a>'
        . '<a href="' . atasoft_radar_mail_e($origin . '/privacy') . '" target="_blank" rel="noopener" '
        . 'style="color:#94a3b8;text-decoration:none;">Privacy</a>'
        . '</td></tr><tr><td style="border-top:1px solid #1d2c3c;padding-top:12px;color:#6f8298;">'
        . '&copy; ' . $year . ' ATASOFT. This email was sent automatically for your ATC24 Radar account'
        . (defined('ATASOFT_VERSION') ? ' (v' . atasoft_radar_mail_e((string) ATASOFT_VERSION) . ')' : '') . '.'
        . '</td></tr></table></td></tr>'
        . '</table></td></tr></table></body></html>';
}

/**
 * Delivers through the operator's SMTP. A test run may set
 * ATASOFT_MAIL_CAPTURE_PATH to write the rendered message to a JSONL file
 * instead; production never sets it.
 */
function atasoft_radar_mail_deliver(string $toEmail, string $toName, string $subject, string $html, string $plain): array
{
    $capture = getenv('ATASOFT_MAIL_CAPTURE_PATH');
    if ($capture !== false && $capture !== '') {
        $record = [
            'to' => $toEmail,
            'name' => $toName,
            'from' => ATASOFT_MAIL_FROM,
            'subject' => $subject,
            'html' => $html,
            'plain' => $plain,
            'at' => date('c'),
        ];
        $dir = dirname($capture);
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $line = json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($line === false || @file_put_contents($capture, $line . "\n", FILE_APPEND | LOCK_EX) === false) {
            return ['ok' => false, 'error' => 'capture_write_failed'];
        }
        return ['ok' => true, 'error' => null, 'captured' => true];
    }
    return atasoft_mail_send_smtp($toEmail, $toName, $subject, $html, $plain);
}

function atasoft_radar_mail_send_otp(string $toEmail, string $toName, string $code, string $ip, string $device, int $expiresMinutes = 10): array
{
    $safeName = trim($toName) !== '' ? $toName : 'Controller';
    $expiresMinutes = max(1, min(30, $expiresMinutes));
    $subject = 'ATC24 Radar · Your email verification code';
    $content = '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:1.8px;text-transform:uppercase;color:#0b8f86;">SECURITY VERIFICATION</p>'
        . '<h1 style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:25px;line-height:1.3;'
        . 'color:#0d1b2a;">Verify your email address</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Hi <strong>' . atasoft_radar_mail_e($safeName) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Your 6-digit verification code for your ATC24 Radar account:</p>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f0fbfa" '
        . 'style="width:100%;background-color:#f0fbfa;border:1px solid #bfece7;border-radius:14px;margin:20px 0;">'
        . '<tr><td align="center" style="padding:22px 14px;font-family:Consolas,\'Courier New\',monospace;'
        . 'font-size:36px;font-weight:bold;letter-spacing:10px;color:#087f78;">'
        . atasoft_radar_mail_e($code) . '</td></tr></table>'
        . '<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.7;color:#475569;">'
        . 'This code is valid for <strong>' . $expiresMinutes . ' minutes</strong>. After 5 incorrect attempts, you will need to request a new code.'
        . '</p>'
        . atasoft_radar_mail_meta([
            ['Device', atasoft_radar_mail_e($device !== '' ? $device : 'Unknown device')],
            ['IP address', atasoft_radar_mail_e($ip !== '' ? $ip : '—')],
            ['Valid for', $expiresMinutes . ' minutes'],
        ])
        . '<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;">'
        . 'Never share this code with anyone. If you did not start this sign-in, ignore this email and check the security of your Discord account.'
        . '</p>';

    $html = atasoft_radar_mail_shell('Your ATC24 Radar verification code: ' . $code, $content);
    $plain = "Hi {$safeName},\n\n"
        . "Your ATC24 Radar email verification code:\n\n{$code}\n\n"
        . "This code is valid for {$expiresMinutes} minutes. After 5 incorrect attempts you must request a new code.\n"
        . "Device: " . ($device !== '' ? $device : 'Unknown device') . "\n"
        . "IP: " . ($ip !== '' ? $ip : '-') . "\n\n"
        . "Never share this code with anyone. If you did not start this sign-in, ignore this email.\n\n"
        . "ATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $safeName, $subject, $html, $plain);
}

function atasoft_radar_mail_send_queue(string $toEmail, string $toName, string $seat, int $rank, int $ahead): array
{
    $name = trim($toName) !== '' ? $toName : 'Controller';
    $seat = trim($seat) !== '' ? $seat : 'ATC position';
    $rank = max(1, $rank);
    $ahead = max(0, $ahead);
    $subject = 'ATC24 Radar · Queue #' . $rank . ' for ' . $seat;
    $awaiting = $ahead === 1 ? '1 controller is ahead of you' : ($ahead > 1 ? "{$ahead} controllers are ahead of you" : 'you are at the front of the queue');
    $content = '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:1.8px;text-transform:uppercase;color:#0b8f86;">QUEUE TRACKING</p>'
        . '<h1 style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:25px;line-height:1.3;'
        . 'color:#0d1b2a;">You\'re in the queue</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Hi <strong>' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Your queue entry for <strong>' . atasoft_radar_mail_e($seat) . '</strong> is confirmed; ' . $awaiting . '.'
        . '</p>'
        . atasoft_radar_mail_meta([
            ['Position', atasoft_radar_mail_e($seat)],
            ['Your place', '<strong style="color:#0b8f86;font-size:16px;">#' . $rank . '</strong>'],
            ['People ahead', (string) $ahead],
        ])
        . atasoft_radar_mail_steps([
            'Keep ATC24 Radar open or watch your inbox. We\'ll email you the moment the seat becomes yours.',
            'Open the radar when you get the turn email, claim the position and complete the normal handover.',
            'Names and queue order come from the live ATC24 list. If the queue moves, the radar always shows the current place.',
        ])
        . atasoft_radar_mail_button('Open radar and watch the queue', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;">'
        . 'Queue status is read from the live ATC24 list. You can change this preference or sign out browsers in your '
        . '<a href="' . atasoft_radar_mail_e(atasoft_radar_mail_origin() . '/account') . '" target="_blank" rel="noopener" style="color:#0b8f86;">account settings</a>.'
        . '</p>';
    $html = atasoft_radar_mail_shell('Queue #' . $rank . ' for ' . $seat . ' · live ATC24 list', $content);
    $plain = "Hi {$name},\n\nYou're in the queue for {$seat}. Your place: #{$rank}. People ahead of you: {$ahead}.\n\n"
        . "We'll email you when it's your turn. Open the radar: " . atasoft_radar_mail_origin() . "\n"
        . "Manage account: " . atasoft_radar_mail_origin() . "/account\n\nATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $name, $subject, $html, $plain);
}

function atasoft_radar_mail_send_atc(string $toEmail, string $toName, string $seat): array
{
    $name = trim($toName) !== '' ? $toName : 'Controller';
    $seat = trim($seat) !== '' ? $seat : 'ATC position';
    $subject = 'ATC24 Radar · You are cleared for ATC · ' . $seat;
    $content = '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:1.8px;text-transform:uppercase;color:#0b8f86;">POSITION ACTIVE</p>'
        . '<h1 style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:25px;line-height:1.3;'
        . 'color:#0d1b2a;">You\'re now ATC</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Hi <strong>' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . '<strong>' . atasoft_radar_mail_e($seat) . '</strong> is now yours. The queue is complete; open the radar and take over the position.'
        . '</p>'
        . atasoft_radar_mail_meta([
            ['Position', atasoft_radar_mail_e($seat)],
            ['Status', '<strong style="color:#0b8f86;">ATC · active</strong>'],
        ])
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f0fbfa" '
        . 'style="width:100%;background-color:#f0fbfa;border:1px solid #bfece7;border-radius:12px;margin:18px 0;">'
        . '<tr><td style="padding:14px 16px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
        . 'line-height:1.65;color:#334155;"><strong style="color:#0b8f86;">Your seat is live.</strong> '
        . 'Open the native app or the web radar and take over the position before another controller does.'
        . '</td></tr></table>'
        . atasoft_radar_mail_button('Open radar and take over', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;">'
        . 'This email was sent when your position was confirmed on the live ATC24 list. '
        . 'You can manage queue alerts and browser sessions in your account settings.'
        . '</p>';
    $html = atasoft_radar_mail_shell('You\'re now ATC: ' . $seat, $content);
    $plain = "Hi {$name},\n\n{$seat} is now yours. The queue is complete.\n\n"
        . "Open radar: " . atasoft_radar_mail_origin() . "\n\nATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $name, $subject, $html, $plain);
}

function atasoft_radar_mail_send_atc_lost(string $toEmail, string $toName, string $seat): array
{
    $name = trim($toName) !== '' ? $toName : 'Controller';
    $seat = trim($seat) !== '' ? $seat : 'ATC position';
    $subject = 'ATC24 Radar · Position update · ' . $seat;
    $content = '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:1.8px;text-transform:uppercase;color:#b45309;">POSITION CLOSED</p>'
        . '<h1 style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:25px;line-height:1.3;'
        . 'color:#0d1b2a;">You are no longer ATC</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Hi <strong>' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'You no longer hold <strong>' . atasoft_radar_mail_e($seat) . '</strong> on the live ATC24 list. '
        . 'The position may have closed or been taken over by another user.'
        . '</p>'
        . atasoft_radar_mail_meta([
            ['Last position', atasoft_radar_mail_e($seat)],
            ['Status', '<strong style="color:#b45309;">Not ATC</strong>'],
        ])
        . atasoft_radar_mail_button('Rejoin the queue on the radar', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;">'
        . 'If this was unexpected, check the live controller list and your active sessions in your account settings.'
        . '</p>';
    $html = atasoft_radar_mail_shell('Position update · ' . $seat . ' · no longer ATC', $content);
    $plain = "Hi {$name},\n\nYou no longer hold {$seat} on the live ATC24 list.\n\n"
        . "Open radar: " . atasoft_radar_mail_origin() . "\nManage account: " . atasoft_radar_mail_origin() . "/account\n\nATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $name, $subject, $html, $plain);
}

function atasoft_radar_mail_send_welcome(string $toEmail, string $toName): array
{
    $name = trim($toName) !== '' ? $toName : 'Controller';
    $subject = 'ATC24 Radar · Your account is ready';
    $content = '<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:1.8px;text-transform:uppercase;color:#0b8f86;">ACCOUNT READY</p>'
        . '<h1 style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:25px;line-height:1.3;'
        . 'color:#0d1b2a;">Verified — you\'re all set</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Hi <strong>' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#334155;">'
        . 'Your email address has been verified. We\'ll send a short notification to this address when you join a queue, '
        . 'when it\'s your turn, and if you lose an ATC seat.'
        . '</p>'
        . atasoft_radar_mail_meta([
            ['Email', '<strong>' . atasoft_radar_mail_e($toEmail) . '</strong>'],
            ['Notifications', '<strong style="color:#0b8f86;">On</strong>'],
        ])
        . atasoft_radar_mail_steps([
            'Open the radar to see live traffic and take a position when you are ready.',
            'Queue and ATC updates arrive at this address; security mail is always sent.',
            'Everything can be reviewed later from Manage account, including the browsers signed in to your account.',
        ])
        . atasoft_radar_mail_button('Open radar', atasoft_radar_mail_origin())
        . atasoft_radar_mail_button('Manage account', atasoft_radar_mail_origin() . '/account')
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;">'
        . 'You can turn queue and ATC notifications off at any time from your account settings.'
        . '</p>';
    $html = atasoft_radar_mail_shell('Email verified · notifications on', $content);
    $plain = "Hi {$name},\n\nYour email address has been verified. Queue and ATC notifications will be sent to this address.\n\n"
        . "Open radar: " . atasoft_radar_mail_origin() . "\n"
        . "Manage account: " . atasoft_radar_mail_origin() . "/account\n\nATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $name, $subject, $html, $plain);
}
