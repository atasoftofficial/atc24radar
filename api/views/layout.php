<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/inc/public-shell.php';

/** Shared HTML shell for /api/register and /api/my-apps. */

function atasoft_api_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function atasoft_api_page_start(string $title, string $active = '', string $userLabel = ''): void
{
    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('X-Frame-Options: DENY');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    ?>
<!doctype html>
<html lang="en">
<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#060814">
<meta name="robots" content="noindex, nofollow">
<title><?= atasoft_api_e($title) ?> · ATC24Radar API</title>
<?php require dirname(__DIR__, 2) . '/inc/fonts.php'; ?>
<link rel="stylesheet" href="/api/assets/dashboard.css" <?= atasoft_sri('api/assets/dashboard.css') ?>>
<link rel="stylesheet" href="/public/style-api.css?v=<?= rawurlencode(ATASOFT_VERSION) ?>" <?= atasoft_sri('public/style-api.css') ?>>
<link rel="stylesheet" href="/public/style-v10-pages.css?v=<?= rawurlencode(ATASOFT_VERSION) ?>">
</head>
<body class="api-body public-body public-api">
<?php atasoft_api_header($active, $userLabel); ?>
<main class="api-main" id="public-content">
    <?php
}

function atasoft_api_page_end(): void
{
    ?>
</main>
<?php atasoft_public_footer(); ?>
<script src="/public/ui-guard.js" defer<?= atasoft_sri('public/ui-guard.js') ?>></script>
</body>
</html>
    <?php
}

/** @return array{kind:string,message:string} */
function atasoft_api_flash(): array
{
    $notice = (string) ($_GET['notice'] ?? '');
    $messages = [
        'created' => ['ok', 'Application submitted. Publish the verification file, then verify the domain from this page.'],
        'verified' => ['ok', 'Domain ownership verified. The application is now waiting for an administrator to review it.'],
        'verify_failed' => ['bad', 'The verification file could not be confirmed. Check the path, the token and that the domain is reachable over HTTPS.'],
        'rate' => ['bad', 'Too many registration attempts. Please try again later.'],
        'invalid' => ['bad', 'Check the highlighted fields and try again.'],
    ];
    if (!isset($messages[$notice])) {
        return ['kind' => '', 'message' => ''];
    }
    return ['kind' => $messages[$notice][0], 'message' => $messages[$notice][1]];
}
