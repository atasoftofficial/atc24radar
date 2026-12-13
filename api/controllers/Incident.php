<?php
declare(strict_types=1);

/**
 * Automatic incident management for API overload.
 *
 * The public record is the site's existing status register (inc/status.php),
 * not a second status system. One continuous overload event maps to one status
 * record: a burst of 429s cannot open a record per second, and recovery is only
 * declared after the pressure has been gone for the configured settle period.
 *
 * The Discord message uses the existing operator webhook helper. Webhook URLs
 * are never logged and never leave the server.
 */

/** @return array<string, mixed> */
function atasoft_api_overload_metrics(): array
{
    $pressure = function_exists('atasoft_api_pressure_summary') ? atasoft_api_pressure_summary() : [];
    return [
        'memory_ratio' => (float) ($pressure['memory_ratio'] ?? 0),
        'load_ratio' => (float) ($pressure['load_ratio'] ?? 0),
        'active' => (int) ($pressure['active'] ?? 0),
        'queued' => (int) ($pressure['queued'] ?? 0),
        'sse' => (int) ($pressure['sse'] ?? 0),
        'reasons' => array_values(array_map('strval', (array) ($pressure['reasons'] ?? []))),
    ];
}

/** @return array<string, mixed> */
function atasoft_api_overload_discord_payload(string $incidentId, bool $open): array
{
    $config = atasoft_api_config();
    $url = $config['public_origin'] . '/status/' . rawurlencode($incidentId);
    $role = defined('ATASOFT_OPERATOR_ROLE_ID') ? (string) ATASOFT_OPERATOR_ROLE_ID : '';
    return [
        'content' => ($role !== '' ? '<@&' . $role . '> ' : '')
            . ($open
                ? '**ATC24Radar API is experiencing server overload.**'
                : '**ATC24Radar API has recovered.**'),
        'allowed_mentions' => [
            'parse' => [],
            'roles' => $role !== '' ? [$role] : [],
        ],
        'embeds' => [[
            'title' => $open ? 'Our Servers Are overloaded' : 'ATC24Radar API has recovered',
            'description' => $open
                ? "ATC24Radar API is experiencing server overload.\n\nOur Servers Are overloaded.\n\nIncident:\n" . $url
                : "The overload incident has been resolved and service has recovered.\n\nIncident:\n" . $url,
            'color' => $open ? 0xE5484D : 0x4FE6B3,
            'url' => $url,
            'footer' => ['text' => 'ATASOFT ATC24Radar API'],
            'timestamp' => gmdate('c'),
        ]],
    ];
}

function atasoft_api_overload_notify(string $incidentId, bool $open): bool
{
    if (!defined('ATASOFT_OPERATOR_WEBHOOK') || !function_exists('atasoft_discord_webhook')) {
        atasoft_api_log('incident', 'webhook_unavailable', ['incident' => $incidentId]);
        return false;
    }
    $payload = atasoft_api_overload_discord_payload($incidentId, $open);
    $result = atasoft_discord_webhook((string) ATASOFT_OPERATOR_WEBHOOK, $payload);
    $ok = !empty($result['ok']);
    atasoft_api_log('incident', $ok ? ($open ? 'emergency_sent' : 'recovery_sent') : 'webhook_failed', [
        'incident' => $incidentId,
        'status' => (int) ($result['status'] ?? 0),
        'error' => (string) ($result['error'] ?? ''),
    ]);
    return $ok;
}

/**
 * Called by the admission controller. $overloaded is the measured state, not a
 * request-level guess: ordinary per-domain rate limiting must never open an
 * incident.
 *
 * @param array<string, mixed> $metrics
 */
function atasoft_api_overload_watch(bool $overloaded, array $metrics = []): void
{
    try {
        $now = time();
        // A healthy observation must reset the streak even when it lands inside
        // the 15-second recovery throttle. Otherwise true -> false (throttled)
        // -> true could open an incident after an intervening healthy sample.
        if (!$overloaded && (string) atasoft_api_kv_get('overload_streak', '0') !== '0') {
            atasoft_api_kv_delete('overload_streak');
        }
        $last = (int) atasoft_api_kv_get('overload_checked_at', '0');
        if ($now - $last < ($overloaded ? 5 : 15)) {
            return;
        }
        atasoft_api_kv_set('overload_checked_at', (string) $now);

        // One sampled spike is not an incident. Require two throttled checks in
        // a row (about five seconds apart) before opening a record or sending a
        // Discord ping; any healthy check resets the streak. Genuine overload
        // keeps rejecting requests and passes this gate immediately after.
        if ($overloaded) {
            $streak = (int) atasoft_api_kv_get('overload_streak', '0') + 1;
            atasoft_api_kv_set('overload_streak', (string) min(10, $streak), 60);
            if ($streak < 2) {
                return;
            }
        }

        // A recovery announcement can fail after the status record is already
        // resolved (Discord 5xx, timeout, temporary webhook outage). Keep the
        // incident reference and retry it on the next throttled health or
        // admission check instead of silently losing the announcement.
        $pendingRecovery = (string) atasoft_api_kv_get('overload_recovery_pending', '');
        if ($pendingRecovery !== '' && atasoft_api_overload_notify($pendingRecovery, false)) {
            atasoft_api_kv_delete('overload_recovery_pending');
        }

        $incidentId = (string) atasoft_api_kv_get('overload_incident_id', '');

        if ($overloaded) {
            atasoft_api_kv_delete('overload_healthy_since');

            if ($incidentId !== '') {
                $event = atasoft_status_find($incidentId);
                if ($event === null || ($event['state'] ?? '') === 'resolved') {
                    // An operator closed it by hand. Never reopen the same
                    // reference; a genuinely new overload opens a new one.
                    atasoft_api_kv_delete('overload_incident_id');
                    atasoft_api_kv_delete('overload_notified_id');
                    $incidentId = '';
                }
            }
            if ($incidentId === '') {
                foreach (atasoft_status_open() as $event) {
                    if (($event['source'] ?? '') === 'api-overload') {
                        $incidentId = (string) ($event['id'] ?? '');
                        break;
                    }
                }
            }
            if ($incidentId === '') {
                $created = atasoft_status_create([
                    'title' => 'Our Servers Are overloaded',
                    'type' => 'incident',
                    'severity' => 'major',
                    'state' => 'ongoing',
                    'summary' => 'ATC24Radar API is receiving more requests than it can serve safely. '
                        . 'The API is shedding load automatically and will recover without intervention.',
                    'affected' => 'ATC24Radar API, Radar, ATC data',
                ], ['source' => 'api-overload', 'privacy' => 'api']);
                if (!$created['ok']) {
                    atasoft_api_log('incident', 'create_failed', [
                        'error' => (string) ($created['error'] ?? ''),
                        'metrics' => $metrics,
                    ]);
                    return;
                }
                $incidentId = (string) ($created['event']['id'] ?? '');
                atasoft_api_kv_set('overload_incident_id', $incidentId);
                atasoft_api_audit('overload_incident_opened', null, null, ['incident' => $incidentId, 'metrics' => $metrics]);
            }

            if ($incidentId !== '') {
                atasoft_api_kv_set('overload_incident_id', $incidentId);
                if ((string) atasoft_api_kv_get('overload_notified_id', '') !== $incidentId) {
                    if (atasoft_api_overload_notify($incidentId, true)) {
                        atasoft_api_kv_set('overload_notified_id', $incidentId);
                    }
                }
            }
            return;
        }

        if ($incidentId === '') {
            atasoft_api_kv_delete('overload_healthy_since');
            return;
        }
        $event = atasoft_status_find($incidentId);
        if ($event === null || ($event['state'] ?? '') === 'resolved') {
            atasoft_api_kv_delete('overload_incident_id');
            atasoft_api_kv_delete('overload_healthy_since');
            return;
        }

        $healthySince = (int) atasoft_api_kv_get('overload_healthy_since', '0');
        if ($healthySince <= 0) {
            atasoft_api_kv_set('overload_healthy_since', (string) $now);
            return;
        }
        $settle = (int) atasoft_api_config()['pressure']['recovery_seconds'];
        if ($now - $healthySince < $settle) {
            return;
        }

        $resolved = atasoft_status_resolve($incidentId, 'The API recovered and normal service resumed.');
        if (!$resolved['ok']) {
            atasoft_api_log('incident', 'resolve_failed', [
                'incident' => $incidentId,
                'error' => (string) ($resolved['error'] ?? ''),
            ]);
            return;
        }
        if (!atasoft_api_overload_notify($incidentId, false)) {
            atasoft_api_kv_set('overload_recovery_pending', $incidentId);
        } else {
            atasoft_api_kv_delete('overload_recovery_pending');
        }
        atasoft_api_audit('overload_incident_resolved', null, null, ['incident' => $incidentId]);
        atasoft_api_kv_delete('overload_incident_id');
        atasoft_api_kv_delete('overload_healthy_since');
        atasoft_api_kv_delete('overload_notified_id');
    } catch (Throwable $e) {
        atasoft_api_log('incident', 'watch_failed', ['error' => $e->getMessage()]);
    }
}
