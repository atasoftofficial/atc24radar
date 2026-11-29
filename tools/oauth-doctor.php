<?php
declare(strict_types=1);

/**
 * CLI-only OAuth doctor.
 *
 * Run on the server from the site root:
 *   php tools/oauth-doctor.php
 *   php tools/oauth-doctor.php --no-network
 *   php tools/oauth-doctor.php --discord-id=123456789012345678
 *
 * It sends one deliberately invalid authorization code to Discord so the token
 * endpoint can reject it. A 400 / invalid_grant is the expected, healthy result:
 * it proves TLS, the client id and the client secret were accepted. It never
 * prints the client secret, bot token or Bloxlink key, and never creates a
 * session. CLI only; tools/.htaccess denies it over HTTP as well.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    exit("CLI only.\n");
}

require_once dirname(__DIR__) . '/inc/auth/bootstrap.php';

$config = atasoft_auth_config();
$noNetwork = in_array('--no-network', $argv ?? [], true);
$probeDiscordId = '214858075650260992';
foreach (($argv ?? []) as $argument) {
    $argument = (string) $argument;
    if (strpos($argument, '--discord-id=') !== 0) {
        continue;
    }
    $candidate = substr($argument, strlen('--discord-id='));
    if (preg_match('/^\d{17,20}$/', $candidate) !== 1) {
        fwrite(STDERR, "Invalid --discord-id. Use a 17-20 digit Discord snowflake.\n");
        exit(2);
    }
    $probeDiscordId = $candidate;
}
$redirectProblem = (string) ($config['oauth_redirect_uri_problem'] ?? '');
$discordApiProblem = (string) ($config['discord_api_problem'] ?? '');
$discordOauthProblem = (string) ($config['discord_oauth_problem'] ?? '');
$bloxlinkProblem = (string) ($config['bloxlink_api_problem'] ?? '');
$robloxProblem = (string) ($config['roblox_api_problem'] ?? '');
$robloxMirrors = [
    'roproxy' => ['base' => 'roblox_roproxy_base', 'problem' => 'roblox_roproxy_problem'],
    'ff_roproxy' => ['base' => 'roblox_ff_roproxy_base', 'problem' => 'roblox_ff_roproxy_problem'],
    'rotunnel' => ['base' => 'roblox_rotunnel_base', 'problem' => 'roblox_rotunnel_problem'],
];
$robloxAllOriginsProblem = (string) ($config['roblox_allorigins_problem'] ?? '');
$ca = atasoft_auth_ca_bundle();
$doh = function_exists('curl_init') ? atasoft_auth_doh_url() : null;

function doctor_value($value): string
{
    return trim((string) $value) !== '' ? (string) $value : '(empty)';
}

function doctor_secret_status(string $name, string $value): string
{
    $length = strlen($value);
    return $name . ': ' . ($length > 0 ? 'set (' . $length . ' characters)' : 'MISSING');
}

/** @return array{a:list<string>, aaaa:list<string>} */
function doctor_dns_ips(string $host): array
{
    $a = [];
    $aaaa = [];
    if (function_exists('dns_get_record')) {
        foreach ((array) @dns_get_record($host, DNS_A) as $record) {
            if (!empty($record['ip'])) {
                $a[] = (string) $record['ip'];
            }
        }
        foreach ((array) @dns_get_record($host, DNS_AAAA) as $record) {
            if (!empty($record['ipv6'])) {
                $aaaa[] = (string) $record['ipv6'];
            }
        }
    }
    if (!$a && function_exists('gethostbynamel')) {
        foreach ((array) @gethostbynamel($host) as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                $a[] = (string) $ip;
            }
        }
    }
    return ['a' => array_values(array_unique($a)), 'aaaa' => array_values(array_unique($aaaa))];
}

function doctor_tcp_probe(string $ip, int $port = 443, float $timeout = 3.0): string
{
    $target = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) ? '[' . $ip . ']' : $ip;
    $errno = 0;
    $errstr = '';
    $socket = @stream_socket_client('tcp://' . $target . ':' . $port, $errno, $errstr, $timeout);
    if (!is_resource($socket)) {
        return 'FAIL (' . ($errstr !== '' ? $errstr : 'errno ' . $errno) . ')';
    }
    fclose($socket);
    return 'OK';
}

echo "ATASOFT ATC24 Radar - OAuth doctor\n";
echo str_repeat('=', 37) . "\n";
echo 'environment: ' . ($config['environment'] ?? 'production') . "\n";
echo 'app_origin: ' . doctor_value($config['app_origin']) . "\n";
echo 'oauth_redirect_uri: ' . doctor_value($config['oauth_redirect_uri']) . "\n";
echo 'redirect_exact_match: ' . ($redirectProblem === '' ? 'OK' : 'FAIL - ' . $redirectProblem) . "\n";
echo 'discord_api_endpoint: ' . ($discordApiProblem === '' ? 'OK' : 'FAIL - ' . $discordApiProblem) . "\n";
echo 'discord_oauth_endpoint: ' . ($discordOauthProblem === '' ? 'OK' : 'FAIL - ' . $discordOauthProblem) . "\n";
echo 'bloxlink_endpoint: ' . ($bloxlinkProblem === '' ? 'OK' : 'FAIL - ' . $bloxlinkProblem) . "\n";
echo 'roblox_endpoint: ' . ($robloxProblem === '' ? 'OK' : 'FAIL - ' . $robloxProblem) . "\n";
echo 'roblox_profile_strategy: parallel race; AllOrigins last resort' . "\n";
foreach ($robloxMirrors as $label => $keys) {
    echo 'roblox_' . $label . '_base: ' . doctor_value($config[$keys['base']] ?? '') . "\n";
    $mirrorProblem = (string) ($config[$keys['problem']] ?? '');
    echo 'roblox_' . $label . '_endpoint: ' . ($mirrorProblem === '' ? 'OK' : 'FAIL - ' . $mirrorProblem) . "\n";
}
echo 'roblox_allorigins_base: ' . doctor_value($config['roblox_allorigins_base'] ?? '') . "\n";
echo 'roblox_allorigins_endpoint: ' . ($robloxAllOriginsProblem === '' ? 'OK' : 'FAIL - ' . $robloxAllOriginsProblem) . "\n";
echo 'roblox_allorigins_retry_delay_ms: ' . (int) ($config['roblox_allorigins_retry_delay_ms'] ?? 5000) . "\n";
echo 'discord_issuer: ' . doctor_value($config['discord_issuer'] ?? '') . "\n";
echo 'configured: ' . (!empty($config['configured']) ? 'yes' : 'no') . "\n";
echo doctor_secret_status('discord_client_id', (string) $config['discord_client_id']) . "\n";
echo doctor_secret_status('discord_client_secret', (string) $config['discord_client_secret']) . "\n";
echo doctor_secret_status('bloxlink_api_key', (string) $config['bloxlink_api_key']) . "\n";
echo doctor_secret_status('discord_bot_token (optional)', (string) $config['discord_bot_token']) . "\n";
echo 'ca_bundle: ' . ($ca !== null ? $ca : 'MISSING - TLS verification will fail') . "\n";
echo 'doh_url: ' . ($doh !== null ? $doh : 'disabled') . "\n";
echo 'doh_constant: ' . (defined('CURLOPT_DOH_URL') ? 'available' : 'MISSING') . "\n";
echo 'curl_extension: ' . (function_exists('curl_init') ? 'loaded' : 'not loaded (stream fallback)') . "\n";
echo 'php_version: ' . PHP_VERSION . "\n";
if (function_exists('curl_version')) {
    $curl = curl_version();
    echo 'curl_version: ' . (string) ($curl['version'] ?? 'unknown') . "\n";
}
echo 'openssl: ' . (extension_loaded('openssl') ? OPENSSL_VERSION_TEXT : 'not loaded') . "\n";
echo 'storage_writable: ' . (is_dir(dirname(__DIR__) . '/storage') && is_writable(dirname(__DIR__) . '/storage') ? 'yes' : 'no') . "\n";
echo 'oauth_debug_log: ' . dirname(__DIR__) . '/storage/oauth-debug.log' . "\n";
echo 'bloxlink_debug_log: ' . dirname(__DIR__) . '/storage/bloxlink-debug.log' . "\n";

if ($redirectProblem !== '' || $discordApiProblem !== '' || $discordOauthProblem !== '') {
    echo "\nRESULT: OAuth endpoint configuration is invalid; fix the URL(s) above before probing.\n";
    exit(1);
}
if ($noNetwork) {
    echo "\nRESULT: configuration checked; network probe skipped (--no-network).\n";
    exit(0);
}
if ($ca === null) {
    echo "\nRESULT: CA bundle is missing; a token exchange over HTTPS cannot be verified.\n";
    exit(1);
}

$apiHost = (string) (parse_url((string) $config['discord_api_base'], PHP_URL_HOST) ?: 'discord.com');
$dns = doctor_dns_ips($apiHost);
$dnsA = $dns['a'] !== [] ? implode(', ', $dns['a']) : 'none';
$dnsAaaa = $dns['aaaa'] !== [] ? implode(', ', $dns['aaaa']) : 'none';
echo 'dns_a(' . $apiHost . '): ' . $dnsA . "\n";
echo 'dns_aaaa(' . $apiHost . '): ' . $dnsAaaa . "\n";
if ($dns['a'] === [] && $dns['aaaa'] === []) {
    echo "\nWARNING: system DNS did not return an address for {$apiHost}; the token probe will still try the configured DoH resolver.\n";
}
foreach (array_slice($dns['a'], 0, 3) as $ip) {
    echo 'tcp_443_ipv4(' . $ip . '): ' . doctor_tcp_probe($ip) . "\n";
}
foreach (array_slice($dns['aaaa'], 0, 2) as $ip) {
    echo 'tcp_443_ipv6(' . $ip . '): ' . doctor_tcp_probe($ip) . "\n";
}

echo "\nProbing Discord token endpoint with a deliberately invalid code...\n";
$probe = atasoft_auth_discord_token('oauth-doctor-' . bin2hex(random_bytes(8)));
$status = (int) ($probe['status'] ?? 0);
$curlErrno = (int) ($probe['curl_errno'] ?? 0);
$discordError = (string) ($probe['discord_error'] ?? '');
$description = (string) ($probe['discord_error_description'] ?? '');

echo 'http_status: ' . $status . "\n";
echo 'curl_errno: ' . $curlErrno . "\n";
echo 'curl_error: ' . doctor_value($probe['curl_error'] ?? '') . "\n";
echo 'transport: ' . doctor_value($probe['transport'] ?? '') . "\n";
echo 'probe_doh_url: ' . doctor_value($probe['doh_url'] ?? '') . "\n";
echo 'discord_error: ' . doctor_value($discordError) . "\n";
echo 'discord_error_description: ' . doctor_value($description) . "\n";

echo "\nProbing Bloxlink guild lookup...\n";
$bloxlinkProbe = atasoft_auth_bloxlink_probe($probeDiscordId);
$bloxlinkStatus = (int) ($bloxlinkProbe['status'] ?? 0);
$bloxlinkBody = trim((string) ($bloxlinkProbe['body'] ?? ''));
echo 'bloxlink_probe_user: ' . doctor_value($bloxlinkProbe['discord_user_id'] ?? '') . "\n";
echo 'bloxlink_probe_key: ' . (!empty($bloxlinkProbe['key_present']) ? 'set (value not shown)' : 'MISSING') . "\n";
echo 'bloxlink_probe_status: ' . $bloxlinkStatus . "\n";
echo 'bloxlink_probe_curl_errno: ' . (int) ($bloxlinkProbe['curl_errno'] ?? 0) . "\n";
echo 'bloxlink_probe_curl_error: ' . doctor_value($bloxlinkProbe['curl_error'] ?? '') . "\n";
echo 'bloxlink_probe_transport: ' . doctor_value($bloxlinkProbe['transport'] ?? '') . "\n";
echo 'bloxlink_probe_doh_url: ' . doctor_value($bloxlinkProbe['doh_url'] ?? '') . "\n";
echo 'bloxlink_probe_body: ' . ($bloxlinkBody !== '' ? substr($bloxlinkBody, 0, 500) : '(empty)') . "\n";
if ($bloxlinkStatus === 404) {
    echo "RESULT: Bloxlink reached; endpoint and server key were accepted (test user not in guild).\n";
} elseif ($bloxlinkStatus === 401 || $bloxlinkStatus === 403) {
    echo "RESULT: Bloxlink rejected the server key (HTTP {$bloxlinkStatus}). Check the key and guild pair.\n";
} elseif ($bloxlinkStatus === 200) {
    echo "RESULT: Bloxlink reached and returned a linked test user.\n";
} elseif ((int) ($bloxlinkProbe['curl_errno'] ?? 0) !== 0) {
    echo "RESULT: Bloxlink was not reached (cURL error). Check DoH/outbound HTTPS to api.blox.link.\n";
} else {
    echo "RESULT: Bloxlink returned an unexpected response; inspect storage/bloxlink-debug.log.\n";
}

if ($curlErrno === 60 || $curlErrno === 77 || $curlErrno === 83) {
    echo "\nRESULT: TLS certificate verification failed (curl errno {$curlErrno}). Check the CA bundle path.\n";
    exit(1);
}
if ($discordError === 'invalid_client' || in_array($status, [401, 403], true)) {
    echo "\nRESULT: Discord rejected the client id/secret (invalid_client). Check the server credentials.\n";
    exit(1);
}
if ($discordError === 'invalid_grant' && $status === 400) {
    echo "\nRESULT: OK - TLS and client credentials were accepted; the dummy code was rejected as expected.\n";
    exit(0);
}
if ($status === 0) {
    echo "\nRESULT: no HTTP response. Check outbound HTTPS/DNS from PHP, then retry.\n";
    exit(1);
}

echo "\nRESULT: unexpected response. Read storage/oauth-debug.log after a real sign-in attempt.\n";
exit(1);
