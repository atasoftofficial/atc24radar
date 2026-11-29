<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - Bloxlink -> Roblox identity.
 *
 * The Discord sign-in proves who the Discord account is. This step proves that
 * the same person is on the ATASOFT Discord server and has linked Roblox there:
 *
 *   GET /v4/public/guilds/{guild}/discord-to-roblox/{discord_id}
 *       200 {"robloxID":"146941966"}   -> linked
 *       404 {"error":"User not found"} -> not on the server / not verified
 *
 * A 404 is a real, user-fixable state (join + /verify with Bloxlink), not a
 * server error. The Roblox profile is then read once from the public
 * users.roblox.com API and cached on the account for the whole session, so a
 * signed-in user does not generate a Roblox request per page view.
 */

const ATASOFT_AUTH_VERIFY_COOLDOWN = 25; // seconds, matches the on-screen countdown

/**
 * Secret-free Bloxlink diagnostics. The configured server key is never written;
 * the raw response is capped and the key is replaced if it ever appears.
 */
function atasoft_auth_bloxlink_log(string $event, array $fields = [], bool $includeContext = true): void
{
    $config = atasoft_auth_config();
    $key = (string) ($config['bloxlink_api_key'] ?? '');
    $entry = [
        'ts' => gmdate('c'),
        'event' => $event,
    ];
    foreach ($fields as $field => $value) {
        $field = preg_replace('/[^a-z0-9_\-]/i', '_', (string) $field) ?: 'field';
        if (in_array($field, ['api_key', 'authorization', 'client_secret', 'token'], true)) {
            continue;
        }
        if (is_string($value) && $key !== '') {
            $value = str_replace($key, '[redacted]', $value);
        }
        if (is_array($value) || is_object($value)) {
            $value = json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        } elseif (is_bool($value)) {
            $value = $value ? 1 : 0;
        } elseif (!is_scalar($value) && $value !== null) {
            $value = '[value]';
        }
        if (is_string($value) && strlen($value) > 6000) {
            $value = substr($value, 0, 6000) . '…[truncated]';
        }
        $entry[$field] = $value;
    }
    if ($includeContext) {
        $entry['api_key_present'] = $key !== '';
        $entry['guild_id'] = (string) ($config['bloxlink_guild_id'] ?? '');
    }
    $dir = dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'storage';
    if (!is_dir($dir)) {
        return;
    }
    $file = $dir . DIRECTORY_SEPARATOR . 'bloxlink-debug.log';
    if (is_file($file) && (int) @filesize($file) > 524288) {
        @rename($file, $file . '.1');
    }
    $line = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if (is_string($line)) {
        @file_put_contents($file, $line . PHP_EOL, FILE_APPEND | LOCK_EX);
        @chmod($file, 0600);
    }
}

/**
 * Single Bloxlink guild lookup. Keeping this in one place means the real
 * verification path and the CLI probe use exactly the same URL, header and
 * response parser.
 *
 * @return array{status:int, json:mixed, body:string, error:?string, transport:string, doh_url:?string, curl_errno:int, curl_error:string, endpoint:string, guild_id:string, discord_user_id:string}
 */
function atasoft_auth_bloxlink_lookup(string $discordId): array
{
    $config = atasoft_auth_config();
    $key = (string) ($config['bloxlink_api_key'] ?? '');
    $guildId = (string) ($config['bloxlink_guild_id'] ?? '');
    $endpoint = rtrim((string) $config['bloxlink_api_base'], '/')
        . '/v4/public/guilds/' . rawurlencode($guildId)
        . '/discord-to-roblox/' . rawurlencode($discordId);
    $diagnostic = [
        'endpoint' => $endpoint,
        'guild_id' => $guildId,
        'discord_user_id' => $discordId,
        'authorization_header' => 'raw_key',
        'bloxlink_api_problem' => (string) ($config['bloxlink_api_problem'] ?? ''),
        'roblox_api_problem' => (string) ($config['roblox_api_problem'] ?? ''),
    ];

    if (($config['bloxlink_api_problem'] ?? '') !== '' || ($config['roblox_api_problem'] ?? '') !== '') {
        atasoft_auth_bloxlink_log('lookup_skipped', $diagnostic + ['reason' => 'endpoint_invalid']);
        return [
            'status' => 0, 'json' => null, 'body' => '', 'error' => 'endpoint_invalid',
            'transport' => '', 'doh_url' => null, 'curl_errno' => 0, 'curl_error' => '',
            'endpoint' => $endpoint, 'guild_id' => $guildId, 'discord_user_id' => $discordId,
        ];
    }
    if ($key === '') {
        atasoft_auth_bloxlink_log('lookup_skipped', $diagnostic + ['reason' => 'bloxlink_not_configured']);
        return [
            'status' => 0, 'json' => null, 'body' => '', 'error' => 'bloxlink_not_configured',
            'transport' => '', 'doh_url' => null, 'curl_errno' => 0, 'curl_error' => '',
            'endpoint' => $endpoint, 'guild_id' => $guildId, 'discord_user_id' => $discordId,
        ];
    }
    if (preg_match('/^\d{17,20}$/', $discordId) !== 1) {
        atasoft_auth_bloxlink_log('lookup_skipped', $diagnostic + ['reason' => 'bad_discord_user_id']);
        return [
            'status' => 0, 'json' => null, 'body' => '', 'error' => 'bad_user',
            'transport' => '', 'doh_url' => null, 'curl_errno' => 0, 'curl_error' => '',
            'endpoint' => $endpoint, 'guild_id' => $guildId, 'discord_user_id' => $discordId,
        ];
    }

    atasoft_auth_bloxlink_log('lookup_start', $diagnostic);
    $response = atasoft_auth_http('GET', $endpoint, [
        'Authorization: ' . $key,
        'Accept: application/json',
    ], null, 9);
    $body = (string) ($response['body'] ?? '');
    atasoft_auth_bloxlink_log('lookup_response', [
        'http_status' => (int) ($response['status'] ?? 0),
        'curl_errno' => (int) ($response['curl_errno'] ?? 0),
        'curl_error' => (string) ($response['curl_error'] ?? ''),
        'transport' => (string) ($response['transport'] ?? ''),
        'doh_url' => $response['doh_url'] ?? null,
        'response_body' => $body,
    ]);

    return $response + [
        'endpoint' => $endpoint,
        'guild_id' => $guildId,
        'discord_user_id' => $discordId,
    ];
}

function atasoft_auth_verify_cooldown_remaining(array $user): int
{
    $last = (int) ($user['last_verify_at'] ?? 0);
    return max(0, ATASOFT_AUTH_VERIFY_COOLDOWN - (time() - $last));
}

/** A proxy's 200 HTML/error page is not a Roblox profile; require a name. */
function atasoft_auth_roblox_profile_usable(array $result): bool
{
    return ($result['error'] ?? null) === null
        && (int) ($result['status'] ?? 0) === 200
        && is_array($result['json'] ?? null)
        && trim((string) ($result['json']['name'] ?? '')) !== '';
}

/**
 * Public read-only profile routes. The direct API is first; the mirrors use
 * the documented subdomain form (users.<mirror>/v1/users/{id}), not the mirror
 * root, which serves HTML or 404. Invalid or unconfigured routes are skipped.
 *
 * @return array<string,string> provider => profile URL
 */
function atasoft_auth_roblox_profile_targets(string $robloxId): array
{
    $config = atasoft_auth_config();
    $path = '/v1/users/' . rawurlencode($robloxId);
    $targets = [];

    $directBase = rtrim((string) ($config['roblox_api_base'] ?? ''), '/');
    if ($directBase !== '' && (string) ($config['roblox_api_problem'] ?? '') === '') {
        $targets['direct'] = $directBase . $path;
    }

    $mirrors = [
        'roproxy' => ['roblox_roproxy_base', 'roblox_roproxy_problem'],
        'ff_roproxy' => ['roblox_ff_roproxy_base', 'roblox_ff_roproxy_problem'],
        'rotunnel' => ['roblox_rotunnel_base', 'roblox_rotunnel_problem'],
    ];
    foreach ($mirrors as $label => [$baseKey, $problemKey]) {
        $base = rtrim((string) ($config[$baseKey] ?? ''), '/');
        if ($base === '' || (string) ($config[$problemKey] ?? '') !== '') {
            continue;
        }
        $targets[$label] = $base . $path;
    }
    return $targets;
}

/**
 * @return array{ok:bool, state:string, retry_after:int, roblox:array, message:string}
 */
function atasoft_auth_verify_roblox(int $userId, bool $force = false): array
{
    $config = atasoft_auth_config();
    $pdo = atasoft_auth_db();
    $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
    $stmt->execute([$userId]);
    $user = $stmt->fetch();
    if (!$user) {
        return ['ok' => false, 'state' => 'error', 'retry_after' => 0, 'roblox' => [], 'message' => 'account_missing'];
    }

    $remaining = atasoft_auth_verify_cooldown_remaining($user);
    if (!$force && $remaining > 0) {
        return [
            'ok' => false,
            'state' => (string) $user['verification_state'],
            'retry_after' => $remaining,
            'roblox' => [],
            'message' => 'cooldown',
        ];
    }

    $now = time();
    // Record the attempt before the network calls, so a slow request cannot be
    // hammered by a queue of retries.
    $pdo->prepare('UPDATE users SET last_verify_at = ?, updated_at = ? WHERE id = ?')
        ->execute([$now, $now, $userId]);

    $fail = static function (string $state, string $message) use ($pdo, $userId, $now): array {
        $pdo->prepare('UPDATE users SET verification_state = ?, verification_error = ?, updated_at = ? WHERE id = ?')
            ->execute([$state, $message, $now, $userId]);
        return [
            'ok' => false,
            'state' => $state,
            'retry_after' => ATASOFT_AUTH_VERIFY_COOLDOWN,
            'roblox' => [],
            'message' => $message,
        ];
    };

    $response = atasoft_auth_bloxlink_lookup((string) $user['discord_id']);
    if ($response['error'] !== null) {
        $reason = in_array($response['error'], ['endpoint_invalid', 'bloxlink_not_configured', 'bad_user'], true)
            ? $response['error']
            : 'bloxlink_network';
        return $fail('error', $reason);
    }

    if ($response['status'] === 404) {
        return $fail('not_in_guild', 'not_in_guild');
    }

    if ($response['status'] === 429) {
        $result = $fail('error', 'bloxlink_rate_limited');
        $result['retry_after'] = 60;
        return $result;
    }

    if ($response['status'] !== 200 || !is_array($response['json'])) {
        return $fail('error', 'bloxlink_' . (int) $response['status']);
    }

    $robloxId = preg_replace('/\D/', '', (string) ($response['json']['robloxID'] ?? $response['json']['robloxId'] ?? '')) ?? '';
    if ($robloxId === '') {
        return $fail('not_in_guild', 'roblox_not_linked');
    }

    $profileUrl = rtrim((string) $config['roblox_api_base'], '/') . '/v1/users/' . rawurlencode($robloxId);
    $profileLog = static function (array $result, string $provider, string $endpoint, int $attempt) use ($robloxId): array {
        return [
            'provider' => $provider,
            'endpoint' => $endpoint,
            'roblox_id' => $robloxId,
            'attempt' => $attempt,
            'http_status' => (int) ($result['status'] ?? 0),
            'curl_errno' => (int) ($result['curl_errno'] ?? 0),
            'curl_error' => (string) ($result['curl_error'] ?? ''),
            'transport' => (string) ($result['transport'] ?? ''),
            'doh_url' => $result['doh_url'] ?? null,
            'response_body' => (string) ($result['body'] ?? ''),
        ];
    };

    $targets = atasoft_auth_roblox_profile_targets($robloxId);
    $winner = null;
    $profile = [
        'status' => 0, 'body' => '', 'json' => null, 'error' => 'profile_unavailable',
        'transport' => '', 'doh_url' => null, 'curl_errno' => 0, 'curl_error' => '',
    ];

    if ($targets === []) {
        atasoft_auth_bloxlink_log('roblox_profile_skipped', [
            'roblox_id' => $robloxId,
            'reason' => 'no_valid_profile_route',
            'direct_problem' => (string) ($config['roblox_api_problem'] ?? ''),
            'roproxy_problem' => (string) ($config['roblox_roproxy_problem'] ?? ''),
            'ff_roproxy_problem' => (string) ($config['roblox_ff_roproxy_problem'] ?? ''),
            'rotunnel_problem' => (string) ($config['roblox_rotunnel_problem'] ?? ''),
        ], false);
    } else {
        foreach ($targets as $provider => $endpoint) {
            atasoft_auth_bloxlink_log('roblox_profile_start', [
                'provider' => $provider,
                'endpoint' => $endpoint,
                'roblox_id' => $robloxId,
                'attempt' => 1,
            ], false);
        }

        $race = atasoft_auth_http_race(
            $targets,
            static function (array $result): bool {
                return atasoft_auth_roblox_profile_usable($result);
            },
            6
        );

        if ($race['available']) {
            foreach ($race['results'] as $provider => $result) {
                atasoft_auth_bloxlink_log(
                    'roblox_profile_response',
                    $profileLog($result, (string) $provider, (string) ($targets[$provider] ?? ''), 1),
                    false
                );
            }
            atasoft_auth_bloxlink_log('roblox_profile_race', [
                'roblox_id' => $robloxId,
                'winner' => $race['winner'],
                'elapsed_ms' => $race['elapsed_ms'],
                'routes' => array_keys($targets),
            ], false);
            if ($race['winner'] !== null && is_array($race['result'])) {
                $winner = (string) $race['winner'];
                $profile = $race['result'];
            }
        } else {
            // ext-curl is missing on a rare host; use the same routes in order.
            foreach ($targets as $provider => $endpoint) {
                $result = atasoft_auth_http(
                    'GET',
                    $endpoint,
                    ['Accept: application/json'],
                    null,
                    3,
                    $provider === 'direct',
                    false
                );
                atasoft_auth_bloxlink_log('roblox_profile_response', $profileLog($result, $provider, $endpoint, 1), false);
                $profile = $result;
                if (atasoft_auth_roblox_profile_usable($result)) {
                    $winner = $provider;
                    break;
                }
            }
        }
    }

    // AllOrigins is the last resort, never the primary route. Two attempts,
    // five seconds apart by default, so a rate-limited/520 service gets a
    // second chance without making the page wait for a third.
    if ($winner === null) {
        $allOriginsBase = rtrim((string) ($config['roblox_allorigins_base'] ?? ''), '/');
        $allOriginsProblem = (string) ($config['roblox_allorigins_problem'] ?? '');
        if ($allOriginsBase === '' || $allOriginsProblem !== '') {
            atasoft_auth_bloxlink_log('roblox_profile_allorigins_skipped', [
                'roblox_id' => $robloxId,
                'reason' => $allOriginsProblem !== '' ? $allOriginsProblem : 'allorigins_not_configured',
                'last_status' => (int) ($profile['status'] ?? 0),
                'last_error' => (string) ($profile['error'] ?? ''),
            ], false);
        } else {
            $allOriginsUrl = $allOriginsBase . '?url=' . rawurlencode($profileUrl);
            $retryDelayMs = max(0, min(5000, (int) ($config['roblox_allorigins_retry_delay_ms'] ?? 5000)));
            for ($attempt = 1; $attempt <= 2; $attempt++) {
                atasoft_auth_bloxlink_log('roblox_profile_allorigins_start', [
                    'provider' => 'allorigins',
                    'endpoint' => $allOriginsUrl,
                    'target' => $profileUrl,
                    'roblox_id' => $robloxId,
                    'attempt' => $attempt,
                    'delay_ms' => $retryDelayMs,
                ], false);
                // AllOrigins resolves normally; skip the separate DoH lookup
                // so the two attempts stay within the page's time budget.
                $profile = atasoft_auth_http('GET', $allOriginsUrl, ['Accept: application/json'], null, 5, false, false);
                atasoft_auth_bloxlink_log('roblox_profile_allorigins_response', $profileLog($profile, 'allorigins', $allOriginsUrl, $attempt), false);
                if (atasoft_auth_roblox_profile_usable($profile)) {
                    $winner = 'allorigins';
                    break;
                }
                if ($attempt < 2 && $retryDelayMs > 0) {
                    usleep($retryDelayMs * 1000);
                }
            }
        }
    }

    if ($winner === null || !atasoft_auth_roblox_profile_usable($profile)) {
        atasoft_auth_bloxlink_log('roblox_profile_failed', [
            'roblox_id' => $robloxId,
            'last_status' => (int) ($profile['status'] ?? 0),
            'last_error' => (string) ($profile['error'] ?? ''),
            'last_transport' => (string) ($profile['transport'] ?? ''),
        ], false);
        return $fail('error', 'roblox_' . (int) ($profile['status'] ?? 0));
    }
    $name = trim((string) ($profile['json']['name'] ?? ''));
    if ($name === '') {
        return $fail('error', 'roblox_profile_empty');
    }
    atasoft_auth_bloxlink_log('roblox_profile_selected', [
        'roblox_id' => $robloxId,
        'provider' => $winner,
    ], false);

    $pdo->prepare('UPDATE users SET
            roblox_id = ?, roblox_name = ?, roblox_display_name = ?, roblox_created = ?,
            roblox_banned = ?, roblox_verified_at = ?,
            verification_state = ?, verification_error = NULL, updated_at = ?
        WHERE id = ?')->execute([
        $robloxId,
        substr($name, 0, 64),
        substr((string) ($profile['json']['displayName'] ?? $name), 0, 64),
        substr((string) ($profile['json']['created'] ?? ''), 0, 40),
        !empty($profile['json']['isBanned']) ? 1 : 0,
        $now,
        'verified',
        $now,
        $userId,
    ]);

    atasoft_auth_audit('roblox_verified', $userId, 'roblox_id=' . $robloxId);
    return [
        'ok' => true,
        'state' => 'verified',
        'retry_after' => 0,
        'roblox' => [
            'id' => $robloxId,
            'name' => $name,
            'display_name' => (string) ($profile['json']['displayName'] ?? $name),
            'created' => (string) ($profile['json']['created'] ?? ''),
            'banned' => !empty($profile['json']['isBanned']),
        ],
        'message' => 'verified',
    ];
}

/**
 * CLI probe used by tools/oauth-doctor.php. A documented Bloxlink test user is
 * queried with the configured server key; a 404 means the endpoint and key are
 * working but that test user is not in the guild. No key is printed.
 *
 * @return array{status:int, curl_errno:int, curl_error:string, transport:string, doh_url:?string, body:string, json:mixed, error:?string, endpoint:string, guild_id:string, discord_user_id:string, key_present:bool}
 */
function atasoft_auth_bloxlink_probe(string $discordId): array
{
    $config = atasoft_auth_config();
    $response = atasoft_auth_bloxlink_lookup($discordId);
    return [
        'status' => (int) ($response['status'] ?? 0),
        'curl_errno' => (int) ($response['curl_errno'] ?? 0),
        'curl_error' => (string) ($response['curl_error'] ?? ''),
        'transport' => (string) ($response['transport'] ?? ''),
        'doh_url' => $response['doh_url'] ?? null,
        'body' => (string) ($response['body'] ?? ''),
        'json' => $response['json'] ?? null,
        'error' => $response['error'] ?? null,
        'endpoint' => (string) ($response['endpoint'] ?? ''),
        'guild_id' => (string) ($config['bloxlink_guild_id'] ?? ''),
        'discord_user_id' => $discordId,
        'key_present' => (string) ($config['bloxlink_api_key'] ?? '') !== '',
    ];
}
