<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - readable WAF rule set.
 *
 * Keep operator-tunable lists here, not in the request path. inc/waf.php loads
 * this file once. IP ranges below are the published verification ranges for
 * the crawler named in the key; an address outside them still passes only
 * after a forward-confirmed reverse DNS check.
 *
 * Google common crawler ranges were checked on 2026-12-07. They are deliberately
 * conservative aggregates of the published per-/27 prefixes. The DNS check
 * remains the fallback for a new range.
 */

return [
    // A user-agent that claims one of these names must also pass IP verification.
    // Only the three search crawler families the operator asked to keep are here.
    'search_bot_families' => [
        'google' => [
            'ua' => '/googlebot|google-inspectiontool/i',
            'suffixes' => ['.googlebot.com', '.google.com', '.googleusercontent.com'],
        ],
        'bing' => [
            'ua' => '/bingbot|bingpreview|msnbot/i',
            'suffixes' => ['.search.msn.com', '.bing.com'],
        ],
        'yandex' => [
            'ua' => '/yandex(?:bot|images|mobilebot)/i',
            'suffixes' => ['.yandex.com', '.yandex.ru', '.yandex.net'],
        ],
    ],

    // Aggregated published Googlebot ranges. The DNS check covers the rest.
    'verified_ranges' => [
        'google' => [
            '66.249.64.0/19',
            '72.14.199.0/24',
            '74.125.148.0/22',
            '74.125.216.0/21',
        ],
        // Published Bingbot prefixes (creation 2024-01-03).
        'bing' => [
            '157.55.39.0/24', '207.46.13.0/24', '40.77.167.0/24',
            '13.66.139.0/24', '13.66.144.0/24', '52.167.144.0/24',
            '13.67.10.16/28', '13.69.66.240/28', '13.71.172.224/28',
            '139.217.52.0/28', '52.130.224.112/28', '191.233.204.224/28',
            '20.36.108.32/28', '20.43.120.16/28', '40.79.131.208/28',
            '40.79.186.176/28', '52.231.148.0/28', '20.79.107.240/28',
            '51.105.67.0/28', '20.125.163.80/28', '40.77.188.0/22',
            '65.55.210.0/24', '199.30.24.0/23', '40.77.202.0/24',
            '40.77.139.0/25', '20.74.197.0/28', '20.15.133.160/27',
            '40.77.177.0/24', '40.77.178.0/23',
        ],
        'yandex' => [],
    ],

    // Scanning and exploitation tools are refused on every path, including the
    // API. A legitimate API client never sends these names.
    'attack_tool_ua' => '/sqlmap|nikto|nmap|masscan|dirbuster|gobuster|ffuf|feroxbuster|nuclei|wpscan|acunetix|nessus|openvas|zgrab|w3af|arachni|skipfish/i',

    // SEO and content-scraping crawlers the operator does not want. This is a
    // named list, not a generic bot match, so a browser engine or a search
    // crawler is not collateral damage.
    'unwanted_bot_ua' => '/semrush|semrushbot|ahrefs|ahrefsbot|mj12bot|dotbot|blexbot|dataforseo|serpstat|seokicks|screamingfrog|sistrix|linkdex|majestic|rogerbot|seznambot|yeti|baiduspider|duckduckbot|applebot|slurp|sogou|petalbot|yandexadditional|googleother|adsbot-google|mediapartners-google|feedfetcher-google|storebot-google|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|embedly|pinterestbot|redditbot|tumblr/i',

    // These are normal HTTP libraries. They may call the public API, but a page
    // request from one is not a browser. The API exemption is deliberate.
    'automation_ua' => '/curl|wget|python-requests|python-urllib|go-http-client|java\/|okhttp|libwww-perl|httpclient|headlesschrome|phantomjs|puppeteer|playwright|selenium/i',

    // Endpoints that change state and must not be reached with GET. The
    // endpoints still enforce this themselves; the WAF returns 405 earlier.
    'post_only' => [
        '/api/emergency', '/api/emergency.php',
        '/api/goarounds',
        '/fpl-feed.php', '/client-log.php',
        '/logout', '/logout.php',
    ],

    // HTML navigation budgets. Radar JSON has its own session budget; these
    // only count document loads, never JS/CSS/images/fonts.
    'page_limit' => 120,
    'page_window' => 60,
    'page_bot_limit' => 3000,
];
