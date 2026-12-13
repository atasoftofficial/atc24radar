<?php
declare(strict_types=1);

if (!defined('ATASOFT_API_STREAM_INTERNAL')) {
    http_response_code(403);
    exit;
}

/**
 * Server-Sent Events for the shared live ATC datasets.
 *
 * One browser connection is one PHP worker for the duration of the stream, so
 * the stream is deliberately cheap: it reads the prepared snapshot once a
 * second (the same file every other client reads), writes nothing per update,
 * and closes itself after a bounded hold time. Heartbeats keep proxies from
 * dropping an idle connection; the client reconnects with a fresh authorisation
 * check.
 */
function atasoft_api_sse_stream(array $app): void
{
    $config = atasoft_api_config();
    $tempAccessId = (int) ($app['temp_access_id'] ?? 0);
    $isTemporary = $tempAccessId > 0;
    // A temporary grant has no api_apps row. A negative synthetic id gives its
    // stream its own connection budget without inventing an application or
    // touching application statistics.
    $appId = $isTemporary ? -$tempAccessId : (int) ($app['id'] ?? 0);
    $startedAt = microtime(true);
    $sessionId = bin2hex(random_bytes(12));
    $hold = max(30, (int) $config['limits']['sse_hold_seconds']);
    $heartbeat = max(5, (int) $config['limits']['sse_heartbeat_seconds']);
    $recheckSeconds = max(2, (int) ($config['limits']['sse_recheck_seconds'] ?? 5));
    $expiresAt = $isTemporary ? (int) ($app['expires_at'] ?? 0) : 0;

    // Clean up connections whose worker died without deregistering. APCu lets
    // the pool do this once per 30 seconds instead of once per connection;
    // without APCu the database remains the safe fallback.
    $sweep = true;
    if (atasoft_api_cache_apcu_enabled()) {
        $sweep = apcu_add(atasoft_api_cache_key('sse', 'session-sweep'), 1, 30);
    }
    if ($sweep) {
        try {
            atasoft_api_db()->prepare('DELETE FROM api_sse_sessions WHERE last_beat_at < ?')
                ->execute([time() - 120]);
        } catch (Throwable $e) {
            // The limit check below fails closed if the store is unavailable.
        }
    }

    $globalActive = atasoft_api_active_sse_count();
    $appActive = atasoft_api_active_sse_count($appId);
    $perAppLimit = $isTemporary
        ? max(1, (int) ($config['temporary_access']['sse_connections'] ?? 1))
        : (!empty($app['desktop']) ? 2 : max(1, (int) $config['limits']['max_sse_per_app']));
    if ($globalActive >= (int) $config['limits']['max_sse_connections']
        || $appActive >= $perAppLimit) {
        atasoft_api_usage_record($app, '/api/sse/acft-data', 429, 0, 'sse', 'GET');
        atasoft_api_error(
            'RATE_LIMITED',
            $isTemporary
                ? 'Temporary testing access allows one open stream. Close it or use polling.'
                : 'Too many open streaming connections for this application. Close one or use polling.',
            429,
            ['retry_after' => 10]
        );
    }

    try {
        atasoft_api_db()->prepare('INSERT INTO api_sse_sessions (id, app_id, started_at, last_beat_at, ip_hash)
            VALUES (?, ?, ?, ?, ?)')->execute([$sessionId, $appId, time(), time(), atasoft_api_ip_hash()]);
        atasoft_api_sse_count_adjust($appId, 1);
    } catch (Throwable $e) {
        atasoft_api_error('INTERNAL_ERROR', 'The streaming connection could not be registered.', 503);
    }

    ignore_user_abort(true);
    @set_time_limit($hold + 30);
    @ini_set('zlib.output_compression', '0');
    @ini_set('output_buffering', '0');
    while (ob_get_level() > 0) {
        @ob_end_flush();
    }
    if (!headers_sent()) {
        header('Content-Type: text/event-stream; charset=utf-8');
        header('Cache-Control: no-cache, no-transform');
        header('X-Accel-Buffering: no');
        header('Connection: keep-alive');
        atasoft_api_security_headers();
        header('Retry-After: 0');
        header('X-Request-Id: ' . atasoft_api_request_id());
    }

    $sentStatus = '';
    $sentEvents = [];
    $lastBeat = 0;
    $lastPing = 0;
    $lastTouch = 0;
    $lastAuthCheck = 0;
    $frames = 0;
    echo "retry: 3000\n\n";
    @flush();

    try {
        while ((microtime(true) - $startedAt) < $hold) {
            if (connection_aborted()) {
                break;
            }

            $now = time();
            if ($isTemporary && $expiresAt > 0 && $now >= $expiresAt) {
                break;
            }
            if ($now - $lastAuthCheck >= $recheckSeconds) {
                $lastAuthCheck = $now;
                try {
                    if (!atasoft_api_sse_reauthorize($app)) {
                        break;
                    }
                } catch (Throwable $e) {
                    // Fail closed: an unavailable authorization store must not
                    // keep an old stream alive indefinitely.
                    break;
                }
            }

            $feed = atasoft_api_sse_feed();
            $aircraft = $feed['aircraft'];
            $status = [
                'upstream' => $aircraft !== [],
                'code' => $aircraft !== [] ? 'OK' : 'UPSTREAM_UNAVAILABLE',
                'aircraft' => count($aircraft),
                'controllers' => count($feed['controllers']),
                'atis' => count($feed['atis']),
                'flightPlans' => count($feed['flightplans']),
            ];
            if ($aircraft === []) {
                $status['message'] = 'The live aircraft feed is temporarily unavailable; retrying.';
            }
            $statusKey = sha1((string) json_encode($status, JSON_UNESCAPED_SLASHES));
            if ($statusKey !== $sentStatus) {
                echo "event: status\n";
                echo 'data: ' . json_encode($status, JSON_UNESCAPED_SLASHES) . "\n\n";
                @flush();
                $sentStatus = $statusKey;
                $frames++;
            }

            // One connection carries every read-only dataset. Event names
            // mirror the polling endpoints: aircraft, controllers, atis and
            // flightplans. Only changed datasets are re-sent after the first
            // frame, so controllers/ATIS flight-plan caches do not have to be
            // repeated every second.
            $events = [
                'aircraft' => $aircraft,
                'controllers' => $feed['controllers'],
                'atis' => $feed['atis'],
                'flightplans' => $feed['flightplans'],
            ];
            foreach ($events as $eventName => $eventData) {
                // The shared snapshot encodes this dataset once per version.
                // Reuse the bytes for every connected client; only the status
                // object is small enough to encode per frame.
                $body = (string) ($feed['json'][$eventName] ?? '');
                if ($body === '') {
                    $jsonValue = $eventName === 'aircraft' && $eventData === [] ? new stdClass() : $eventData;
                    $encoded = json_encode(
                        $jsonValue,
                        JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
                    );
                    $body = is_string($encoded) ? $encoded : ($eventName === 'aircraft' ? '{}' : '[]');
                }
                $eventKey = $eventName . ':' . sha1($body);
                if (isset($sentEvents[$eventName]) && $sentEvents[$eventName] === $eventKey) {
                    continue;
                }
                echo 'event: ' . $eventName . "\n";
                echo 'data: ' . $body . "\n\n";
                @flush();
                $sentEvents[$eventName] = $eventKey;
                $frames++;
            }
            if ($now - $lastBeat >= $heartbeat) {
                echo ': heartbeat ' . $now . "\n\n";
                @flush();
                $lastBeat = $now;
            }
            // A closed tab or a dead mobile link must free its worker within a
            // few seconds, not at the end of the hold window. connection_aborted()
            // only changes after a write, so a tiny comment frame every five
            // seconds is the cheapest reliable probe.
            if ($now - $lastPing >= 5) {
                echo ": ping\n\n";
                @flush();
                $lastPing = $now;
                if (connection_aborted()) {
                    break;
                }
            }
            if ($now - $lastTouch >= 10) {
                try {
                    atasoft_api_db()->prepare('UPDATE api_sse_sessions SET last_beat_at = ? WHERE id = ?')
                        ->execute([$now, $sessionId]);
                } catch (Throwable $e) {
                    // A missed heartbeat only makes the row stale sooner.
                }
                $lastTouch = $now;
            }
            usleep(900000);
        }
    } finally {
        try {
            atasoft_api_db()->prepare('DELETE FROM api_sse_sessions WHERE id = ?')->execute([$sessionId]);
            atasoft_api_sse_count_adjust($appId, -1);
        } catch (Throwable $e) {
            // The sweeper removes it.
        }
        $seconds = (int) round(microtime(true) - $startedAt);
        atasoft_api_usage_record($app, '/api/sse/acft-data', 200, $seconds * 1000, 'sse', 'GET');
        atasoft_api_log('sse', 'closed', [
            'app_id' => $appId,
            'seconds' => $seconds,
            'frames' => $frames,
        ]);
    }
}
