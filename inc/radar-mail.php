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
    define('ATASOFT_MAIL_FROM', 'noreply@atasoft.xyz');
}
if (!function_exists('atasoft_mail_send_smtp')) {
    /** @return array{ok:bool,error:string} */
    function atasoft_mail_send_smtp(string $toEmail, string $toName, string $subject, string $html, string $plain): array
    {
        return ['ok' => false, 'error' => 'mail_not_configured'];
    }
}

if (!function_exists("atasoft_mail_valid_email")) {
    /**
     * Public fallback for a fresh clone or a host that has not copied the
     * server-only mail.php yet. The operator transport may define its own
     * stricter validator; that definition wins when present.
     */
    function atasoft_mail_valid_email($email): bool
    {
        if (!is_string($email)) {
            return false;
        }
        $email = trim($email);
        if ($email === "" || strlen($email) > 254) {
            return false;
        }
        return filter_var($email, FILTER_VALIDATE_EMAIL) !== false;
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

/**
 * v10.0.0 mail kit - one calm operations-console language in every client.
 * Primary: one blue accent CTA. Secondary: outlined quiet button.
 */
function atasoft_radar_mail_button(string $label, string $url, bool $secondary = false): string
{
    $label = atasoft_radar_mail_e($label);
    $url = atasoft_radar_mail_e($url);
    $background = $secondary ? '#101c2e' : '#6f9bff';
    $foreground = $secondary ? '#cfe0ff' : '#06101f';
    $border = $secondary ? 'border:1px solid #2b3e5c;' : 'border:1px solid #6f9bff;';
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 6px;">'
        . '<tr><td bgcolor="' . $background . '" style="' . $border . 'border-radius:9px;background-color:' . $background . ';">'
        . '<a href="' . $url . '" target="_blank" rel="noopener" '
        . 'style="display:inline-block;padding:13px 26px;font-family:Arial,Helvetica,sans-serif;font-size:12px;'
        . 'font-weight:bold;letter-spacing:.8px;text-transform:uppercase;color:' . $foreground . ';text-decoration:none;border-radius:9px;">'
        . $label . '</a></td></tr></table>';
}

function atasoft_radar_mail_meta(array $rows): string
{
    $count = count($rows);
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        . 'bgcolor="#08101c" style="width:100%;background-color:#08101c;border:1px solid #1d2b42;'
        . 'border-radius:12px;margin:20px 0;">';
    $index = 0;
    foreach ($rows as $row) {
        $label = atasoft_radar_mail_e((string) ($row[0] ?? ''));
        $value = (string) ($row[1] ?? '');
        $divider = $index < $count - 1 ? 'border-bottom:1px solid #1d2b42;' : '';
        $html .= '<tr>'
            . '<td style="padding:12px 16px;' . $divider . 'font-family:Consolas,\'Courier New\',monospace;font-size:10px;'
            . 'letter-spacing:1.3px;text-transform:uppercase;color:#93a5bd;font-weight:bold;vertical-align:middle;">'
            . $label . '</td>'
            . '<td style="padding:12px 16px;' . $divider . 'font-family:Consolas,\'Courier New\',monospace;font-size:13px;'
            . 'color:#eaf1fb;text-align:right;vertical-align:middle;">' . $value . '</td>'
            . '</tr>';
        ++$index;
    }
    return $html . '</table>';
}

/** A compact numbered "what happens next" block shared by the account mails. */
function atasoft_radar_mail_steps(array $steps): string
{
    $html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        . 'style="width:100%;margin:18px 0 6px;">';
    $number = 1;
    foreach ($steps as $step) {
        $text = (string) $step;
        if ($text === '') {
            continue;
        }
        $html .= '<tr>'
            . '<td width="34" valign="top" style="padding:0 10px 12px 0;">'
            . '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
            . '<td width="26" height="26" bgcolor="#0e1a2c" style="width:26px;height:26px;background-color:#0e1a2c;'
            . 'border:1px solid #2b3e5c;border-radius:8px;text-align:center;font-family:Consolas,\'Courier New\',monospace;'
            . 'font-size:12px;font-weight:bold;color:#9cc0ff;">' . $number . '</td></tr></table></td>'
            . '<td valign="top" style="padding:3px 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
            . 'line-height:1.65;color:#c5d2e3;">' . $text . '</td>'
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
        . '<meta name="color-scheme" content="dark only">'
        . '<meta name="supported-color-schemes" content="dark only">'
        . '<meta name="x-apple-disable-message-reformatting">'
        . '<title>ATC24 Radar</title>'
        . '<style>'
        . ':root{color-scheme:dark only;supported-color-schemes:dark only;}'
        . 'body,table,td{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}'
        . 'img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none;}'
        . 'a{text-decoration:none;}'
        . '[data-ogsc] .radar-bg,[data-ogsb] .radar-bg{background-color:#060b14!important;}'
        . '[data-ogsc] .radar-card,[data-ogsb] .radar-card{background-color:#0c1523!important;}'
        . '[data-ogsc] .radar-body,[data-ogsb] .radar-body{color:#eaf1fb!important;}'
        . '[data-ogsc] .radar-footer,[data-ogsb] .radar-footer{background-color:#08101c!important;}'
        . '@media (max-width:620px){'
        . '.radar-card{width:100%!important;}'
        . '.radar-pad{padding-left:20px!important;padding-right:20px!important;}'
        . '.radar-head{padding-top:18px!important;padding-bottom:18px!important;}'
        . '.radar-head-label{display:none!important;}'
        . '.radar-title{font-size:23px!important;}'
        . '.radar-code{font-size:28px!important;letter-spacing:7px!important;}'
        . '}'
        . '</style>'
        . '</head>'
        . '<body class="radar-bg" bgcolor="#060b14" style="margin:0;padding:0;background-color:#060b14;'
        . 'font-family:Arial,Helvetica,sans-serif;color:#eaf1fb;">'
        . '<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;color:transparent;'
        . 'font-size:1px;line-height:1px;">' . $preheader . '</div>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#060b14" '
        . 'class="radar-bg" style="background-color:#060b14;padding:34px 12px;"><tr><td align="center">'
        . '<table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c1523" '
        . 'class="radar-card" style="width:100%;max-width:620px;background-color:#0c1523;border:1px solid #1d2b42;'
        . 'border-radius:16px;overflow:hidden;">'
        . '<tr><td bgcolor="#6f9bff" style="height:3px;background-color:#6f9bff;'
        . 'background-image:linear-gradient(90deg,#3559a8,#6f9bff 50%,#9cc0ff);font-size:0;line-height:0;">&nbsp;</td></tr>'
        . '<tr><td bgcolor="#08101c" class="radar-head radar-pad" '
        . 'style="background-color:#08101c;border-bottom:1px solid #1d2b42;padding:21px 30px;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td width="46" align="left" style="vertical-align:middle;">'
        . '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td width="40" height="40" bgcolor="#0e1a2c" style="width:40px;height:40px;background-color:#0e1a2c;'
        . 'border:1px solid #2b3e5c;border-radius:10px;text-align:center;vertical-align:middle;'
        . 'font-family:Consolas,\'Courier New\',monospace;font-size:15px;font-weight:bold;line-height:40px;color:#9cc0ff;" '
        . 'aria-hidden="true">AT</td></tr></table></td>'
        . '<td style="padding-left:14px;vertical-align:middle;">'
        . '<div style="font-family:Arial,Helvetica,sans-serif;font-size:17px;font-weight:bold;'
        . 'letter-spacing:2.4px;color:#eaf1fb;">ATC24 <span style="color:#6f9bff;">RADAR</span></div>'
        . '<div style="font-family:Consolas,\'Courier New\',monospace;font-size:9px;font-weight:bold;'
        . 'letter-spacing:2px;color:#93a5bd;margin-top:5px;">ATASOFT &middot; LIVE OPERATIONS</div>'
        . '</td>'
        . '<td class="radar-head-label" align="right" style="vertical-align:middle;font-family:Consolas,\'Courier New\',monospace;'
        . 'font-size:9px;font-weight:bold;letter-spacing:1.6px;color:#6f829c;text-transform:uppercase;">Operations notice</td>'
        . '</tr></table></td></tr>'
        . '<tr><td bgcolor="#0c1523" class="radar-card radar-body radar-pad" '
        . 'style="background-color:#0c1523;padding:32px 32px 30px;color:#eaf1fb;">'
        . $contentHtml
        . '</td></tr>'
        . '<tr><td bgcolor="#08101c" class="radar-footer radar-pad" '
        . 'style="background-color:#08101c;border-top:1px solid #1d2b42;padding:22px 30px;color:#93a5bd;'
        . 'font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
        . '<td style="padding-bottom:6px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
        . 'font-weight:bold;letter-spacing:.4px;color:#eaf1fb;">ATC24 Radar '
        . '<span style="font-family:Consolas,\'Courier New\',monospace;font-size:9px;font-weight:bold;'
        . 'letter-spacing:1.5px;color:#6f829c;">BY ATASOFT</span></td></tr>'
        . '<tr><td style="padding-bottom:13px;font-size:12px;color:#93a5bd;">'
        . 'Live ATC positions, queues and flight tracking.'
        . '</td></tr><tr><td style="padding-bottom:14px;">'
        . '<a href="' . atasoft_radar_mail_e($origin) . '" target="_blank" rel="noopener" '
        . 'style="color:#9cc0ff;text-decoration:none;font-weight:bold;margin-right:18px;">Open radar</a>'
        . '<a href="' . atasoft_radar_mail_e($origin . '/account') . '" target="_blank" rel="noopener" '
        . 'style="color:#93a5bd;text-decoration:none;margin-right:18px;">Manage account</a>'
        . '<a href="' . atasoft_radar_mail_e($support) . '" target="_blank" rel="noopener" '
        . 'style="color:#93a5bd;text-decoration:none;margin-right:18px;">Support</a>'
        . '<a href="' . atasoft_radar_mail_e($origin . '/privacy') . '" target="_blank" rel="noopener" '
        . 'style="color:#93a5bd;text-decoration:none;">Privacy</a>'
        . '</td></tr><tr><td style="border-top:1px solid #1d2b42;padding-top:12px;font-size:10px;'
        . 'line-height:1.7;color:#6f829c;">'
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
    $content = '<p style="margin:0 0 11px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:2.2px;text-transform:uppercase;color:#6f9bff;">SECURITY VERIFICATION</p>'
        . '<h1 class="radar-title" style="margin:0 0 14px;font-family:Georgia,\'Times New Roman\',serif;font-size:27px;'
        . 'line-height:1.28;font-weight:bold;color:#eaf1fb;">Verify your email address</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Hi <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($safeName) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Use the code below to finish signing in to your ATC24 Radar account.</p>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#08101c" '
        . 'style="width:100%;background-color:#08101c;border:1px solid #2b3e5c;border-radius:14px;margin:22px 0 18px;">'
        . '<tr><td align="center" style="padding:20px 14px 2px;font-family:Arial,Helvetica,sans-serif;font-size:9px;'
        . 'font-weight:bold;letter-spacing:2.2px;color:#93a5bd;">YOUR VERIFICATION CODE</td></tr>'
        . '<tr><td align="center" class="radar-code" style="padding:4px 12px 22px;'
        . 'font-family:Consolas,\'Courier New\',monospace;font-size:38px;font-weight:bold;letter-spacing:12px;'
        . 'color:#9cc0ff;">' . atasoft_radar_mail_e($code) . '</td></tr></table>'
        . '<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.7;color:#93a5bd;">'
        . 'This code is valid for <strong style="color:#eaf1fb;">' . $expiresMinutes . ' minutes</strong>. '
        . 'After 5 incorrect attempts, you will need to request a new code.</p>'
        . atasoft_radar_mail_meta([
            ['Device', atasoft_radar_mail_e($device !== '' ? $device : 'Unknown device')],
            ['IP address', atasoft_radar_mail_e($ip !== '' ? $ip : '—')],
            ['Valid for', $expiresMinutes . ' minutes'],
        ])
        . '<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;color:#6f829c;">'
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
    $content = '<p style="margin:0 0 11px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:2.2px;text-transform:uppercase;color:#6f9bff;">QUEUE TRACKING</p>'
        . '<h1 class="radar-title" style="margin:0 0 14px;font-family:Georgia,\'Times New Roman\',serif;font-size:27px;'
        . 'line-height:1.28;font-weight:bold;color:#eaf1fb;">You\'re in the queue</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Hi <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Your queue entry for <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($seat) . '</strong> is confirmed; ' . $awaiting . '.</p>'
        . atasoft_radar_mail_meta([
            ['Position', atasoft_radar_mail_e($seat)],
            ['Your place', '<strong style="color:#9cc0ff;font-family:Georgia,\'Times New Roman\',serif;font-size:18px;">#' . $rank . '</strong>'],
            ['People ahead', (string) $ahead],
        ])
        . atasoft_radar_mail_steps([
            'Keep ATC24 Radar open or watch your inbox. We\'ll email you the moment the seat becomes yours.',
            'Open the radar when you get the turn email, claim the position and complete the normal handover.',
            'Names and queue order come from the live ATC24 list. If the queue moves, the radar always shows the current place.',
        ])
        . atasoft_radar_mail_button('Open radar and watch the queue', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;color:#6f829c;">'
        . 'Queue status is read from the live ATC24 list. You can change this preference or sign out browsers in your '
        . '<a href="' . atasoft_radar_mail_e(atasoft_radar_mail_origin() . '/account') . '" target="_blank" rel="noopener" style="color:#9cc0ff;font-weight:bold;">account settings</a>.'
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
    $content = '<p style="margin:0 0 11px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:2.2px;text-transform:uppercase;color:#6f9bff;">POSITION ACTIVE</p>'
        . '<h1 class="radar-title" style="margin:0 0 14px;font-family:Georgia,\'Times New Roman\',serif;font-size:27px;'
        . 'line-height:1.28;font-weight:bold;color:#eaf1fb;">You\'re now ATC</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Hi <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . '<strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($seat) . '</strong> is now yours. The queue is complete; open the radar and take over the position.</p>'
        . atasoft_radar_mail_meta([
            ['Position', atasoft_radar_mail_e($seat)],
            ['Status', '<strong style="color:#93d9a0;">ATC · active</strong>'],
        ])
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0e1a2c" '
        . 'style="width:100%;background-color:#0e1a2c;border:1px solid #1d2b42;border-left:3px solid #6f9bff;border-radius:10px;margin:20px 0;">'
        . '<tr><td style="padding:15px 17px;font-family:Arial,Helvetica,sans-serif;font-size:13px;'
        . 'line-height:1.7;color:#c5d2e3;"><strong style="color:#9cc0ff;">Your seat is live.</strong> '
        . 'Open the native app or the web radar and take over the position before another controller does.'
        . '</td></tr></table>'
        . atasoft_radar_mail_button('Open radar and take over', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;color:#6f829c;">'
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
    $content = '<p style="margin:0 0 11px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:2.2px;text-transform:uppercase;color:#ff8877;">POSITION CLOSED</p>'
        . '<h1 class="radar-title" style="margin:0 0 14px;font-family:Georgia,\'Times New Roman\',serif;font-size:27px;'
        . 'line-height:1.28;font-weight:bold;color:#eaf1fb;">You are no longer ATC</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Hi <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'You no longer hold <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($seat) . '</strong> on the live ATC24 list. '
        . 'The position may have closed or been taken over by another user.</p>'
        . atasoft_radar_mail_meta([
            ['Last position', atasoft_radar_mail_e($seat)],
            ['Status', '<strong style="color:#ff8877;">Not ATC</strong>'],
        ])
        . atasoft_radar_mail_button('Rejoin the queue on the radar', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;color:#6f829c;">'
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
    $content = '<p style="margin:0 0 11px;font-family:Arial,Helvetica,sans-serif;font-size:10px;font-weight:bold;'
        . 'letter-spacing:2.2px;text-transform:uppercase;color:#6f9bff;">ACCOUNT READY</p>'
        . '<h1 class="radar-title" style="margin:0 0 14px;font-family:Georgia,\'Times New Roman\',serif;font-size:27px;'
        . 'line-height:1.28;font-weight:bold;color:#eaf1fb;">Verified — you\'re all set</h1>'
        . '<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Hi <strong style="color:#eaf1fb;">' . atasoft_radar_mail_e($name) . '</strong>,</p>'
        . '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;color:#c5d2e3;">'
        . 'Your email address has been verified. We\'ll send a short notification to this address when you join a queue, '
        . 'when it\'s your turn, and if you lose an ATC seat.</p>'
        . atasoft_radar_mail_meta([
            ['Email', '<strong>' . atasoft_radar_mail_e($toEmail) . '</strong>'],
            ['Notifications', '<strong style="color:#93d9a0;">On</strong>'],
        ])
        . atasoft_radar_mail_steps([
            'Open the radar to see live traffic and take a position when you are ready.',
            'Queue and ATC updates arrive at this address; security mail is always sent.',
            'Everything can be reviewed later from Manage account, including the browsers signed in to your account.',
        ])
        . atasoft_radar_mail_button('Open radar', atasoft_radar_mail_origin())
        . '<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.75;color:#6f829c;">'
        . 'Manage your alerts and signed-in browsers from '
        . '<a href="' . atasoft_radar_mail_e(atasoft_radar_mail_origin() . '/account') . '" target="_blank" rel="noopener" style="color:#9cc0ff;font-weight:bold;">Manage account</a>.'
        . '</p>';
    $html = atasoft_radar_mail_shell('Email verified · notifications on', $content);
    $plain = "Hi {$name},\n\nYour email address has been verified. Queue and ATC notifications will be sent to this address.\n\n"
        . "Open radar: " . atasoft_radar_mail_origin() . "\n"
        . "Manage account: " . atasoft_radar_mail_origin() . "/account\n\nATC24 Radar by ATASOFT\n";
    return atasoft_radar_mail_deliver($toEmail, $name, $subject, $html, $plain);
}
