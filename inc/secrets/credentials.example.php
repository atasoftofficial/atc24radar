<?php
// ATASOFT ATC24 Radar - template for inc/secrets/credentials.php.
//
// Copy this file to credentials.php ON THE SERVER and fill in the values.
// credentials.php is git-ignored and denied over HTTP; this template is safe to
// commit because every value below is a placeholder.

if (!defined('ATASOFT_ATC24RADAR')) {
    http_response_code(403);
    exit('Forbidden');
}

return [
    'app_origin' => 'https://atc24radar.atasoft.xyz',
    'discord_client_id' => '',
    'discord_client_secret' => '',
    'discord_guild_id' => '',
    'discord_invite' => '',
    // Optional bot token for guilds.join; leave empty to require a manual join.
    'discord_bot_token' => '',
    'bloxlink_api_key' => '',
    'bloxlink_guild_id' => '',
    'session_days' => 15,
    // Optional private pepper for IP pseudonyms and API rate-limit buckets.
    // Generate one with: php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
    // Changing it invalidates existing rate-limit buckets and session IP hashes
    // (sessions survive; only the pseudonym changes).
    'ip_pepper' => '',
];
