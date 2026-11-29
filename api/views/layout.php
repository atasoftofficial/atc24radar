<?php
declare(strict_types=1);

/** Shared HTML shell for /api/register and /api/my-apps. */

function atasoft_api_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function atasoft_api_page_start(string $title, string $active = '', string $userLabel = ''): void
{
    $nav = [
        'docs' => ['/api/docs', 'Documentation'],
        'register' => ['/api/register', 'Register'],
        'apps' => ['/api/my-apps', 'My applications'],
        'playground' => ['/api/playground', 'Temporary testing'],
    ];
    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('X-Frame-Options: DENY');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    ?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= atasoft_api_e($title) ?> · ATC24Radar API</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/api/assets/dashboard.css">
</head>
<body class="api-body">
<header class="api-top">
    <a class="api-brand" href="/">ATC24<b>Radar</b> <span>API</span></a>
    <nav class="api-nav">
        <?php foreach ($nav as $key => [$href, $label]): ?>
            <a href="<?= atasoft_api_e($href) ?>"<?= $key === $active ? ' class="is-current" aria-current="page"' : '' ?>><?= atasoft_api_e($label) ?></a>
        <?php endforeach; ?>
        <a href="/status">Status</a>
        <a href="/">Radar</a>
        <?php if ($userLabel !== ''): ?><span class="api-user"><?= atasoft_api_e($userLabel) ?></span><?php endif; ?>
    </nav>
</header>
<main class="api-main">
    <?php
}

function atasoft_api_page_end(): void
{
    ?>
</main>
<footer class="api-foot">
    <span>ATASOFT ATC24Radar API · v<?= atasoft_api_e(function_exists('atasoft_version') ? atasoft_version() : '') ?></span>
    <span><a href="/api/docs">Documentation</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/status">Status</a></span>
</footer>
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
