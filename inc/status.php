<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - public status register (v6.1.8).
 *
 * Every maintenance window, incident and degraded period is one record with a
 * permanent public reference of the form
 *
 *     ATC24RDR-XXXXXXXX-XXXXXXX
 *
 * The records live in storage/status-events.json (denied over HTTP by
 * storage/.htaccess) for the same reason maintenance does: the status page has
 * to answer while the radar, its database or its sign-in layer is the thing
 * being repaired. The file is small, written atomically, and capped so a
 * runaway loop cannot grow it without bound.
 *
 * The register is public on purpose: /status, /status/<reference> and the
 * status JSON are readable without a Discord session, and the maintenance
 * guard never replaces them.
 */

require_once __DIR__ . '/version.php';
require_once __DIR__ . '/time.php';
require_once __DIR__ . '/maintenance.php';

const ATASOFT_STATUS_MAX_EVENTS = 250;
const ATASOFT_STATUS_ID_PATTERN = '/^ATC24RDR-[A-Z0-9]{8}-[A-Z0-9]{7}$/';
const ATASOFT_STATUS_MAX_AGE_DAYS = 400;

/**
 * Two records with the same title, type and source whose start times are this
 * close together are the same event, not two: a reloaded form, a double click
 * and two overlapping health checks all land seconds apart. The older record
 * (the original) is kept and the copy is dropped.
 */
const ATASOFT_STATUS_DUPLICATE_WINDOW = 600;

function atasoft_status_path(): string
{
    $override = getenv('ATASOFT_STATUS_PATH');
    if ($override !== false && $override !== '') {
        return $override;
    }
    return dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'status-events.json';
}

/** @return array{events:array<int,array<string,mixed>>,updated_at:int} */
function atasoft_status_defaults(): array
{
    return ['events' => [], 'updated_at' => 0];
}

/** @return array{events:array<int,array<string,mixed>>,updated_at:int} */
function atasoft_status_read(): array
{
    $state = atasoft_status_defaults();
    $path = atasoft_status_path();
    if (!is_readable($path)) {
        return $state;
    }
    $decoded = json_decode((string) @file_get_contents($path), true);
    if (!is_array($decoded) || !isset($decoded['events']) || !is_array($decoded['events'])) {
        return $state;
    }
    $events = [];
    foreach ($decoded['events'] as $event) {
        if (!is_array($event)) {
            continue;
        }
        $id = strtoupper(trim((string) ($event['id'] ?? '')));
        if (preg_match(ATASOFT_STATUS_ID_PATTERN, $id) !== 1) {
            continue;
        }
        $events[] = array_merge(atasoft_status_blank_event(), $event, ['id' => $id]);
    }
    $state['events'] = $events;
    $state['updated_at'] = (int) ($decoded['updated_at'] ?? 0);
    return $state;
}

/** @param array<string, mixed> $state */
function atasoft_status_write(array $state): bool
{
    $path = atasoft_status_path();
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return false;
    }
    $events = [];
    foreach ((array) ($state['events'] ?? []) as $event) {
        if (is_array($event) && preg_match(ATASOFT_STATUS_ID_PATTERN, strtoupper((string) ($event['id'] ?? ''))) === 1) {
            $events[] = $event;
        }
    }
    // A copy is never written back. Every write path (create, update,
    // maintenance sync, the API overload watcher) ends here, so even a record
    // an older build already stored is collapsed on the next write.
    $deduped = atasoft_status_dedupe_events($events);
    $events = $deduped['events'];
    usort($events, static function (array $a, array $b): int {
        return ((int) ($b['started_at'] ?? 0)) <=> ((int) ($a['started_at'] ?? 0));
    });
    if (count($events) > ATASOFT_STATUS_MAX_EVENTS) {
        $events = array_slice($events, 0, ATASOFT_STATUS_MAX_EVENTS);
    }
    $payload = [
        'updated_at' => time(),
        'events' => array_values($events),
    ];
    $json = json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($json)) {
        return false;
    }
    $tmp = $path . '.tmp.' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        @unlink($tmp);
        return false;
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    @chmod($path, 0600);
    return true;
}

/**
 * One writer at a time. Two requests that both read the register before either
 * wrote used to be able to add the same record twice; the lock makes the
 * read-check-write sequence in create/update/sync atomic.
 *
 * @return resource|null
 */
function atasoft_status_lock()
{
    $handle = @fopen(atasoft_status_path() . '.lock', 'c');
    if ($handle === false) {
        return null;
    }
    @chmod(atasoft_status_path() . '.lock', 0600);
    $deadline = microtime(true) + 3.0;
    while (!@flock($handle, LOCK_EX | LOCK_NB)) {
        if (microtime(true) >= $deadline) {
            // A stuck writer must not take the admin panel down with it; the
            // atomic rename in write() still keeps the file readable.
            break;
        }
        usleep(20000);
    }
    return $handle;
}

/** @param resource|null $handle */
function atasoft_status_unlock($handle): void
{
    if (!is_resource($handle)) {
        return;
    }
    @flock($handle, LOCK_UN);
    @fclose($handle);
}

/**
 * A stable identity for a record. The public reference is deliberately left
 * out: a copy has its own reference, which is exactly what has to be caught.
 *
 * @param array<string, mixed> $event
 */
function atasoft_status_fingerprint(array $event): string
{
    $title = trim((string) ($event['title'] ?? ''));
    $title = function_exists('mb_strtolower') ? mb_strtolower($title, 'UTF-8') : strtolower($title);
    return $title
        . '|' . strtolower(trim((string) ($event['type'] ?? 'incident')))
        . '|' . strtolower(trim((string) ($event['source'] ?? 'manual')));
}

/**
 * @param array<string, mixed> $a
 * @param array<string, mixed> $b
 */
function atasoft_status_same_event(array $a, array $b): bool
{
    if (atasoft_status_fingerprint($a) !== atasoft_status_fingerprint($b)) {
        return false;
    }
    // A closed record and an open one are not copies of each other: the
    // operator may open the same incident again later.
    if ((($a['state'] ?? '') === 'resolved') !== (($b['state'] ?? '') === 'resolved')) {
        return false;
    }
    $startA = (int) ($a['started_at'] ?? 0) ?: (int) ($a['created_at'] ?? 0);
    $startB = (int) ($b['started_at'] ?? 0) ?: (int) ($b['created_at'] ?? 0);
    return abs($startA - $startB) <= ATASOFT_STATUS_DUPLICATE_WINDOW;
}

/**
 * Collapse duplicate copies, keeping the oldest record of each group.
 *
 * @param array<int, array<string, mixed>> $events
 * @return array{events:array<int, array<string, mixed>>,removed:int}
 */
function atasoft_status_dedupe_events(array $events): array
{
    $ordered = array_values($events);
    usort($ordered, static function (array $a, array $b): int {
        return [(int) ($a['created_at'] ?? 0), (int) ($a['started_at'] ?? 0), (string) ($a['id'] ?? '')]
            <=> [(int) ($b['created_at'] ?? 0), (int) ($b['started_at'] ?? 0), (string) ($b['id'] ?? '')];
    });
    $kept = [];
    $removed = 0;
    foreach ($ordered as $event) {
        foreach ($kept as $existing) {
            if (atasoft_status_same_event($existing, $event)) {
                $removed++;
                continue 2;
            }
        }
        $kept[] = $event;
    }
    return ['events' => $kept, 'removed' => $removed];
}

/**
 * @param array<int, array<string, mixed>> $events
 * @param array<string, mixed> $candidate
 * @return array<string, mixed>|null
 */
function atasoft_status_find_duplicate(array $events, array $candidate): ?array
{
    foreach ($events as $event) {
        if (atasoft_status_same_event($event, $candidate)) {
            return $event;
        }
    }
    return null;
}

/** @return array{ok:bool,removed:int,before:int,after:int,error:string} */
function atasoft_status_dedupe(): array
{
    $lock = atasoft_status_lock();
    try {
        $state = atasoft_status_read();
        $before = count($state['events']);
        $result = atasoft_status_dedupe_events($state['events']);
        if ($result['removed'] <= 0) {
            return ['ok' => true, 'removed' => 0, 'before' => $before, 'after' => $before, 'error' => ''];
        }
        $state['events'] = $result['events'];
        if (!atasoft_status_write($state)) {
            return [
                'ok' => false,
                'removed' => 0,
                'before' => $before,
                'after' => $before,
                'error' => 'The status register could not be written. Check that storage/ is writable.',
            ];
        }
        return [
            'ok' => true,
            'removed' => $result['removed'],
            'before' => $before,
            'after' => count($result['events']),
            'error' => '',
        ];
    } finally {
        atasoft_status_unlock($lock);
    }
}

/**
 * Collapse copies an older build already stored, the moment a page loads, so
 * the operator never has to press anything and a reload cannot leave a copy on
 * screen. It reads first without the lock: a clean register never locks or
 * writes, so this stays cheap on every request.
 */
function atasoft_status_autoclean(): int
{
    $state = atasoft_status_read();
    if (count($state['events']) < 2) {
        return 0;
    }
    $probe = atasoft_status_dedupe_events($state['events']);
    if ($probe['removed'] <= 0) {
        return 0;
    }
    $cleanup = atasoft_status_dedupe();
    return $cleanup['ok'] ? (int) $cleanup['removed'] : 0;
}
/** @return array{ok:bool,error:string,event:array<string,mixed>} */
function atasoft_status_delete(string $id): array
{
    $id = strtoupper(trim($id));
    if (preg_match(ATASOFT_STATUS_ID_PATTERN, $id) !== 1) {
        return ['ok' => false, 'error' => 'No status record has that reference.', 'event' => atasoft_status_blank_event()];
    }
    $lock = atasoft_status_lock();
    try {
        $state = atasoft_status_read();
        $removed = null;
        $kept = [];
        foreach ($state['events'] as $event) {
            if ($removed === null && strtoupper((string) ($event['id'] ?? '')) === $id) {
                $removed = $event;
                continue;
            }
            $kept[] = $event;
        }
        if ($removed === null) {
            return ['ok' => false, 'error' => 'No status record has that reference.', 'event' => atasoft_status_blank_event()];
        }
        $state['events'] = $kept;
        if (!atasoft_status_write($state)) {
            return ['ok' => false, 'error' => 'The status register could not be written. Check that storage/ is writable.', 'event' => $removed];
        }
        return ['ok' => true, 'error' => '', 'event' => $removed];
    } finally {
        atasoft_status_unlock($lock);
    }
}

/** @return array{ok:bool,removed:int,error:string} */
function atasoft_status_delete_all(): array
{
    $lock = atasoft_status_lock();
    try {
        $state = atasoft_status_read();
        $removed = count($state['events']);
        $state['events'] = [];
        if (!atasoft_status_write($state)) {
            return ['ok' => false, 'removed' => 0, 'error' => 'The status register could not be written. Check that storage/ is writable.'];
        }
        return ['ok' => true, 'removed' => $removed, 'error' => ''];
    } finally {
        atasoft_status_unlock($lock);
    }
}

/** @return array<string, mixed> */
function atasoft_status_blank_event(): array
{
    return [
        'id' => '',
        'title' => '',
        'type' => 'incident',
        'severity' => 'minor',
        'state' => 'ongoing',
        'summary' => '',
        'affected' => [],
        'started_at' => 0,
        'expected_end' => 0,
        'resolved_at' => 0,
        'updates' => [],
        'source' => 'manual',
        'privacy' => '',
        'created_at' => 0,
        'updated_at' => 0,
    ];
}

/** @return array<string, string> */
function atasoft_status_types(): array
{
    return [
        'maintenance' => 'Maintenance',
        'incident' => 'Incident',
        'degraded' => 'Degraded service',
        'info' => 'Notice',
    ];
}

/** @return array<string, string> */
function atasoft_status_states(): array
{
    return [
        'ongoing' => 'Ongoing',
        'monitoring' => 'Monitoring',
        'resolved' => 'Resolved',
    ];
}

/** @return array<string, string> */
function atasoft_status_severities(): array
{
    return [
        'minor' => 'Minor',
        'major' => 'Major',
        'critical' => 'Critical',
    ];
}

function atasoft_status_type_label(string $type): string
{
    $types = atasoft_status_types();
    return $types[$type] ?? 'Incident';
}

function atasoft_status_state_label(string $state): string
{
    $states = atasoft_status_states();
    return $states[$state] ?? 'Ongoing';
}

function atasoft_status_severity_label(string $severity): string
{
    $severities = atasoft_status_severities();
    return $severities[$severity] ?? 'Minor';
}

/** A fresh, unique public reference. */
function atasoft_status_new_id(array $events): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $taken = [];
    foreach ($events as $event) {
        $taken[strtoupper((string) ($event['id'] ?? ''))] = true;
    }
    for ($attempt = 0; $attempt < 40; $attempt++) {
        $first = '';
        for ($i = 0; $i < 8; $i++) {
            $first .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }
        $second = '';
        for ($i = 0; $i < 7; $i++) {
            $second .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }
        $id = 'ATC24RDR-' . $first . '-' . $second;
        if (!isset($taken[$id])) {
            return $id;
        }
    }
    // Astronomically unlikely; still never return a duplicate.
    return 'ATC24RDR-' . strtoupper(bin2hex(random_bytes(4))) . '-' . strtoupper(bin2hex(random_bytes(4)));
}

function atasoft_status_cut(string $value, int $length): string
{
    $value = trim($value);
    return function_exists('mb_substr') ? mb_substr($value, 0, $length, 'UTF-8') : substr($value, 0, $length);
}

function atasoft_status_timestamp(string $value): int
{
    return atasoft_time_parse($value);
}

/**
 * Validate/normalise an admin submission into a stored event.
 *
 * @param array<string, mixed> $input
 * @param array<string, mixed>|null $existing
 * @return array{ok:bool,error:string,event:array<string,mixed>}
 */
function atasoft_status_normalize(array $input, ?array $existing = null): array
{
    $event = $existing !== null ? array_merge(atasoft_status_blank_event(), $existing) : atasoft_status_blank_event();

    $title = atasoft_status_cut((string) ($input['title'] ?? ($event['title'] ?? '')), 120);
    $summary = atasoft_status_cut((string) ($input['summary'] ?? ($event['summary'] ?? '')), 2000);
    $type = strtolower(trim((string) ($input['type'] ?? ($event['type'] ?? 'incident'))));
    $state = strtolower(trim((string) ($input['state'] ?? ($event['state'] ?? 'ongoing'))));
    $severity = strtolower(trim((string) ($input['severity'] ?? ($event['severity'] ?? 'minor'))));
    $affectedRaw = $input['affected'] ?? ($event['affected'] ?? '');
    $affected = [];
    if (is_array($affectedRaw)) {
        $parts = $affectedRaw;
    } else {
        $parts = preg_split('/[,;\n]+/', (string) $affectedRaw) ?: [];
    }
    foreach ($parts as $part) {
        $part = atasoft_status_cut((string) $part, 60);
        if ($part !== '' && !in_array($part, $affected, true) && count($affected) < 10) {
            $affected[] = $part;
        }
    }

    $startedInput = trim((string) ($input['started_at'] ?? ''));
    $expectedInput = trim((string) ($input['expected_end'] ?? ''));
    $started = $startedInput !== '' ? atasoft_status_timestamp($startedInput) : (int) ($event['started_at'] ?? 0);
    $expected = $expectedInput !== '' ? atasoft_status_timestamp($expectedInput) : (int) ($event['expected_end'] ?? 0);
    if ($startedInput !== '' && $started <= 0) {
        return ['ok' => false, 'error' => 'The start time is not a readable date.', 'event' => $event];
    }
    if ($expectedInput !== '' && $expected <= 0) {
        return ['ok' => false, 'error' => 'The expected end is not a readable date.', 'event' => $event];
    }

    if (!isset(atasoft_status_types()[$type])) {
        return ['ok' => false, 'error' => 'Choose a valid status type.', 'event' => $event];
    }
    if (!isset(atasoft_status_states()[$state])) {
        return ['ok' => false, 'error' => 'Choose a valid status state.', 'event' => $event];
    }
    if (!isset(atasoft_status_severities()[$severity])) {
        $severity = 'minor';
    }
    $privacy = strtolower(trim((string) ($input['privacy'] ?? ($event['privacy'] ?? ''))));
    if (!in_array($privacy, ['', 'api'], true)) {
        $privacy = '';
    }
    if ($title === '') {
        return ['ok' => false, 'error' => 'Give the status record a short title.', 'event' => $event];
    }
    if ($started <= 0) {
        $started = time();
    }

    $event['title'] = $title;
    $event['summary'] = $summary;
    $event['type'] = $type;
    $event['state'] = $state;
    $event['severity'] = $severity;
    $event['affected'] = $affected;
    $event['privacy'] = $privacy;
    $event['started_at'] = $started;
    $event['expected_end'] = $expected;
    if ($state === 'resolved') {
        $event['resolved_at'] = (int) ($event['resolved_at'] ?? 0) ?: time();
    } else {
        $event['resolved_at'] = 0;
    }
    if ($event['resolved_at'] > 0 && $event['resolved_at'] < $started) {
        $event['resolved_at'] = $started;
    }
    $event['updated_at'] = time();

    return ['ok' => true, 'error' => '', 'event' => $event];
}

/**
 * Open a record. A submission that matches a live record of the same kind
 * (same title, type and source, started within the duplicate window) returns
 * that record instead of opening a copy, so a reloaded form, a double click or
 * a repeated health check can never grow the register twice.
 *
 * @param array<string, mixed> $input
 * @param array<string, mixed> $extra
 * @return array{ok:bool,error:string,event:array<string,mixed>,duplicate:bool}
 */
function atasoft_status_create(array $input, array $extra = []): array
{
    $lock = atasoft_status_lock();
    try {
        return atasoft_status_create_locked($input, $extra);
    } finally {
        atasoft_status_unlock($lock);
    }
}

/**
 * @param array<string, mixed> $input
 * @param array<string, mixed> $extra
 * @return array{ok:bool,error:string,event:array<string,mixed>,duplicate:bool}
 */
function atasoft_status_create_locked(array $input, array $extra = []): array
{
    $state = atasoft_status_read();
    $normalized = atasoft_status_normalize($input);
    if (!$normalized['ok']) {
        return $normalized + ['duplicate' => false];
    }
    $event = $normalized['event'];
    if (isset($extra['source'])) {
        $source = atasoft_status_cut(trim((string) $extra['source']), 40);
        $event['source'] = $source !== '' ? $source : 'manual';
    }
    if (isset($extra['privacy'])) {
        $privacy = strtolower(trim((string) $extra['privacy']));
        $event['privacy'] = in_array($privacy, ['', 'api'], true) ? $privacy : '';
    }
    $existing = atasoft_status_find_duplicate($state['events'], $event);
    if ($existing !== null) {
        return ['ok' => true, 'error' => '', 'event' => $existing, 'duplicate' => true];
    }
    $event['id'] = atasoft_status_new_id($state['events']);
    $event['created_at'] = time();
    $event['updates'] = [[
        'at' => $event['started_at'] ?: time(),
        'state' => $event['state'],
        'note' => 'Status record opened.',
    ]];
    $state['events'][] = $event;
    if (!atasoft_status_write($state)) {
        return ['ok' => false, 'error' => 'The status register could not be written. Check that storage/ is writable.', 'event' => $event, 'duplicate' => false];
    }
    return ['ok' => true, 'error' => '', 'event' => $event, 'duplicate' => false];
}

/**
 * @param array<string, mixed> $input
 * @return array{ok:bool,error:string,event:array<string,mixed>}
 */
function atasoft_status_update_event(string $id, array $input): array
{
    $lock = atasoft_status_lock();
    try {
        return atasoft_status_update_event_locked($id, $input);
    } finally {
        atasoft_status_unlock($lock);
    }
}

/** @return array{ok:bool,error:string,event:array<string,mixed>} */
function atasoft_status_update_event_locked(string $id, array $input): array
{
    $id = strtoupper(trim($id));
    $state = atasoft_status_read();
    $found = null;
    foreach ($state['events'] as $index => $event) {
        if (strtoupper((string) $event['id']) === $id) {
            $found = $event;
            $foundIndex = $index;
            break;
        }
    }
    if ($found === null) {
        return ['ok' => false, 'error' => 'No status record has that reference.', 'event' => atasoft_status_blank_event()];
    }
    $normalized = atasoft_status_normalize($input, $found);
    if (!$normalized['ok']) {
        return $normalized;
    }
    $event = $normalized['event'];
    // The maintenance switch owns its own record. Closing that record while
    // the switch is still on used to make the next sync open a fresh copy;
    // refuse the contradiction instead of manufacturing a duplicate.
    if (($found['source'] ?? '') === 'maintenance'
        && $event['state'] === 'resolved'
        && !empty(atasoft_maintenance_read()['enabled'])) {
        return [
            'ok' => false,
            'error' => 'This maintenance record is owned by the maintenance switch. Turn maintenance mode off to close it.',
            'event' => $found,
        ];
    }
    $note = atasoft_status_cut((string) ($input['note'] ?? ''), 500);
    $updates = is_array($event['updates'] ?? null) ? $event['updates'] : [];
    $previousState = (string) ($found['state'] ?? '');
    // A re-sent update must not fill the timeline with the same line twice.
    $last = $updates !== [] ? $updates[count($updates) - 1] : null;
    $repeat = is_array($last)
        && (string) ($last['note'] ?? '') === $note
        && (string) ($last['state'] ?? '') === (string) $event['state']
        && (int) ($last['at'] ?? 0) >= time() - 120;
    if (!$repeat && ($note !== '' || $previousState !== $event['state'])) {
        $updates[] = [
            'at' => time(),
            'state' => $event['state'],
            'note' => $note !== '' ? $note : 'Status changed to ' . strtolower(atasoft_status_state_label($event['state'])) . '.',
        ];
    }
    if (count($updates) > 40) {
        $updates = array_slice($updates, -40);
    }
    $event['updates'] = array_values($updates);
    $event['updated_at'] = time();
    $state['events'][$foundIndex] = $event;
    if (!atasoft_status_write($state)) {
        return ['ok' => false, 'error' => 'The status register could not be written. Check that storage/ is writable.', 'event' => $event];
    }
    return ['ok' => true, 'error' => '', 'event' => $event];
}

/** @return array{ok:bool,error:string,event:array<string,mixed>} */
function atasoft_status_resolve(string $id, string $note = ''): array
{
    return atasoft_status_update_event($id, [
        'state' => 'resolved',
        'note' => $note !== '' ? $note : 'Resolved.',
    ]);
}

/** @return array<int, array<string, mixed>> newest first */
function atasoft_status_all(): array
{
    $state = atasoft_status_read();
    $events = $state['events'];
    usort($events, static function (array $a, array $b): int {
        return ((int) ($b['started_at'] ?? 0)) <=> ((int) ($a['started_at'] ?? 0));
    });
    return $events;
}

/** @return array<int, array<string, mixed>> */
function atasoft_status_open(): array
{
    return array_values(array_filter(atasoft_status_all(), static function (array $event): bool {
        return ($event['state'] ?? '') !== 'resolved';
    }));
}

/** @return array<string, mixed>|null */
function atasoft_status_find(string $id): ?array
{
    $id = strtoupper(trim($id));
    if (preg_match(ATASOFT_STATUS_ID_PATTERN, $id) !== 1) {
        return null;
    }
    foreach (atasoft_status_all() as $event) {
        if (strtoupper((string) $event['id']) === $id) {
            return $event;
        }
    }
    return null;
}

/**
 * Overall state for the banner and the radar tile.
 *
 * @return array{key:string,label:string,tone:string,maintenance:bool,open:int,affected:int}
 */
function atasoft_status_summary(): array
{
    $maintenance = atasoft_maintenance_read();
    $open = atasoft_status_open();
    $worst = '';
    $rank = ['operational' => 0, 'info' => 1, 'degraded' => 2, 'incident' => 3, 'maintenance' => 4];
    $labels = [
        'operational' => 'All systems operational',
        'info' => 'Service notice',
        'degraded' => 'Degraded performance',
        'incident' => 'Active incident',
        'maintenance' => 'Maintenance in progress',
    ];
    $tones = [
        'operational' => 'ok',
        'info' => 'info',
        'degraded' => 'warn',
        'incident' => 'bad',
        'maintenance' => 'warn',
    ];
    $worst = 'operational';
    foreach ($open as $event) {
        $type = (string) ($event['type'] ?? 'incident');
        $key = $type === 'maintenance' ? 'maintenance' : ($type === 'degraded' ? 'degraded' : ($type === 'info' ? 'info' : 'incident'));
        if ($rank[$key] > $rank[$worst]) {
            $worst = $key;
        }
    }
    if (!empty($maintenance['enabled'])) {
        $worst = 'maintenance';
    }
    return [
        'key' => $worst,
        'label' => $labels[$worst],
        'tone' => $tones[$worst],
        'maintenance' => !empty($maintenance['enabled']),
        'open' => count($open),
        'affected' => count(array_filter($open, static fn(array $e): bool => ($e['state'] ?? '') !== 'resolved')),
    ];
}

/**
 * One open maintenance record per maintenance window, created when the switch
 * turns on and resolved when it turns off. Manual records are never touched.
 */
function atasoft_status_sync_maintenance(): void
{
    $lock = atasoft_status_lock();
    try {
        atasoft_status_sync_maintenance_locked();
    } finally {
        atasoft_status_unlock($lock);
    }
}

function atasoft_status_sync_maintenance_locked(): void
{
    $maintenance = atasoft_maintenance_read();
    $state = atasoft_status_read();
    $openAuto = null;
    $alreadyRecorded = false;
    $currentStarted = (int) ($maintenance['started_at'] ?? 0);
    foreach ($state['events'] as $event) {
        if (($event['source'] ?? '') !== 'maintenance') {
            continue;
        }
        // The window already has its record, open or deliberately closed.
        // Opening another one on the next page load is what produced copies.
        if ($currentStarted > 0 && (int) ($event['started_at'] ?? 0) === $currentStarted) {
            $alreadyRecorded = true;
        }
        if ($openAuto === null && ($event['state'] ?? '') !== 'resolved') {
            $openAuto = $event;
        }
    }

    if (!empty($maintenance['enabled'])) {
        $reason = trim((string) ($maintenance['reason'] ?? ''));
        if ($reason === '') {
            $reason = 'Routine maintenance and service updates.';
        }
        $eta = trim((string) ($maintenance['eta'] ?? ''));
        $expected = 0;
        if ($eta !== '') {
            // A legacy date-only ETA means the end of that Pacific day, the
            // same 11:59 PM the admin form shows for the stored value.
            $expected = atasoft_status_timestamp(preg_match('/^\d{4}-\d{2}-\d{2}$/', $eta) === 1 ? $eta . 'T23:59' : $eta);
        }
        if ($openAuto === null) {
            // A record for this exact window - open, or closed by the operator
            // - means the window is already published. Never open a copy on
            // the next page load while the switch is still on.
            if ($alreadyRecorded) {
                return;
            }
            $event = atasoft_status_blank_event();
            $event['id'] = atasoft_status_new_id($state['events']);
            $event['title'] = 'Scheduled maintenance';
            $event['type'] = 'maintenance';
            $event['severity'] = 'major';
            $event['state'] = 'ongoing';
            $event['summary'] = $reason;
            $event['affected'] = ['Radar', 'ATC data', 'Flight planning'];
            $event['started_at'] = (int) ($maintenance['started_at'] ?? 0) ?: time();
            $event['expected_end'] = $expected;
            $event['source'] = 'maintenance';
            $event['created_at'] = time();
            $event['updated_at'] = time();
            $event['updates'] = [[
                'at' => $event['started_at'],
                'state' => 'ongoing',
                'note' => 'Maintenance window opened automatically from the radar maintenance switch.',
            ]];
            $state['events'][] = $event;
            atasoft_status_write($state);
        } else {
            $changed = false;
            foreach ($state['events'] as $index => $event) {
                if (($event['id'] ?? '') !== ($openAuto['id'] ?? '')) {
                    continue;
                }
                if (trim((string) ($event['summary'] ?? '')) !== $reason) {
                    $event['summary'] = $reason;
                    $changed = true;
                }
                if ((int) ($event['expected_end'] ?? 0) !== $expected) {
                    $event['expected_end'] = $expected;
                    $changed = true;
                }
                if ($changed) {
                    $event['updated_at'] = time();
                    $state['events'][$index] = $event;
                }
            }
            if ($changed) {
                atasoft_status_write($state);
            }
        }
        return;
    }

    if ($openAuto !== null) {
        $resolvedAny = false;
        foreach ($state['events'] as $index => $event) {
            if (($event['source'] ?? '') !== 'maintenance' || ($event['state'] ?? '') === 'resolved') {
                continue;
            }
            $event['state'] = 'resolved';
            $event['resolved_at'] = time();
            $event['updated_at'] = time();
            $updates = is_array($event['updates'] ?? null) ? $event['updates'] : [];
            $updates[] = [
                'at' => time(),
                'state' => 'resolved',
                'note' => 'Maintenance finished and the radar reopened.',
            ];
            $event['updates'] = $updates;
            $state['events'][$index] = $event;
            $resolvedAny = true;
        }
        if ($resolvedAny) {
            atasoft_status_write($state);
        }
    }
}

function atasoft_status_time_label(int $timestamp): string
{
    return atasoft_time_label($timestamp);
}

function atasoft_status_date_label(int $timestamp): string
{
    return atasoft_time_label($timestamp, 'Not set');
}

function atasoft_status_duration(int $from, int $to = 0): string
{
    if ($from <= 0) {
        return '—';
    }
    $to = $to > 0 ? $to : time();
    $seconds = max(0, $to - $from);
    if ($seconds < 60) {
        return max(1, $seconds) . ' sec';
    }
    $minutes = (int) round($seconds / 60);
    if ($minutes < 60) {
        return $minutes . ' min';
    }
    $hours = intdiv($minutes, 60);
    if ($hours < 48) {
        return $hours . ' h ' . str_pad((string) ($minutes % 60), 2, '0', STR_PAD_LEFT) . ' min';
    }
    return intdiv($hours, 24) . ' d ' . ($hours % 24) . ' h';
}

/**
 * Some records are about the API itself. Their dates and duration are an
 * operational signal the public contract says must not be published, while the
 * incident, its state and its affected services still are.
 */
function atasoft_status_hides_timing(array $event): bool
{
    return (string) ($event['privacy'] ?? '') === 'api';
}

/**
 * Plain public shape for JSON consumers (radar tiles, status page refresh).
 *
 * @param array<string, mixed> $event
 * @return array<string, mixed>
 */
function atasoft_status_public(array $event): array
{
    $open = ($event['state'] ?? '') !== 'resolved';
    $hidden = atasoft_status_hides_timing($event);
    return [
        'id' => (string) ($event['id'] ?? ''),
        'title' => (string) ($event['title'] ?? ''),
        'type' => (string) ($event['type'] ?? 'incident'),
        'type_label' => atasoft_status_type_label((string) ($event['type'] ?? 'incident')),
        'severity' => (string) ($event['severity'] ?? 'minor'),
        'severity_label' => atasoft_status_severity_label((string) ($event['severity'] ?? 'minor')),
        'state' => (string) ($event['state'] ?? 'ongoing'),
        'state_label' => atasoft_status_state_label((string) ($event['state'] ?? 'ongoing')),
        'summary' => (string) ($event['summary'] ?? ''),
        'affected' => array_values(array_map('strval', (array) ($event['affected'] ?? []))),
        'timing_hidden' => $hidden,
        'started_at' => $hidden ? null : (int) ($event['started_at'] ?? 0),
        'expected_end' => $hidden ? null : (int) ($event['expected_end'] ?? 0),
        'resolved_at' => $hidden ? null : (int) ($event['resolved_at'] ?? 0),
        'duration' => $hidden ? null : atasoft_status_duration((int) ($event['started_at'] ?? 0), $open ? 0 : (int) ($event['resolved_at'] ?? 0)),
        'url' => '/status/' . rawurlencode((string) ($event['id'] ?? '')),
    ];
}

/**
 * Live radar figures for the status page and the scope tiles. Read from the
 * same cache files data.php / controllers.php already keep, so the status page
 * causes no extra upstream traffic; a stale cache reports null instead of a
 * number that might be hours old.
 *
 * @return array{aircraft:?int,airborne:?int,controllers:?int,updated_at:int}
 */
function atasoft_status_live_stats(): array
{
    $result = ['aircraft' => null, 'airborne' => null, 'controllers' => null, 'updated_at' => 0];
    $root = dirname(__DIR__);
    require_once __DIR__ . '/upstream.php';

    // v10.0.0 fix: /status and /api-status.php used to read only the radar's
    // flat cache files and reject them at 300 s. With no radar tab open the
    // cache was never refreshed, so the public status page showed "-" for
    // aircraft and updated_at=0 while the feed itself was healthy. Refresh the
    // same shared cache on a stale read (short timeout, attempt gap, never
    // more than once per 20 s), then accept a recent copy. A last-known copy
    // up to one hour old is still shown with its real updated_at timestamp.
    $acft = $root . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'acft-data.json';
    $acftRaw = null;
    if (is_readable($acft) && (time() - (int) @filemtime($acft)) < 5) {
        $acftRaw = @file_get_contents($acft);
    } else {
        $acftRaw = atasoft_get_cached_curl($acft, 'https://24data.ptfs.app/acft-data', 5, 2, null, 20);
    }
    $acftAge = is_readable($acft) ? time() - (int) @filemtime($acft) : PHP_INT_MAX;
    if (is_string($acftRaw) && $acftRaw !== '' && $acftAge < 3600) {
        $decoded = json_decode($acftRaw, true);
        if (is_array($decoded)) {
            $total = 0;
            $airborne = 0;
            foreach ($decoded as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $total++;
                if (empty($item['isOnGround'])) {
                    $airborne++;
                }
            }
            $result['aircraft'] = $total;
            $result['airborne'] = $airborne;
            $result['updated_at'] = (int) @filemtime($acft);
        }
    }
    $controllers = $root . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'controllers.json';
    $controllersRaw = null;
    if (is_readable($controllers) && (time() - (int) @filemtime($controllers)) < 6) {
        $controllersRaw = @file_get_contents($controllers);
    } else {
        $controllersRaw = atasoft_get_cached_curl($controllers, 'https://ws.awdevsoftware.org/controllers', 6, 2, null, 20);
    }
    $controllersAge = is_readable($controllers) ? time() - (int) @filemtime($controllers) : PHP_INT_MAX;
    if (is_string($controllersRaw) && $controllersRaw !== '' && $controllersAge < 3600) {
        $decoded = json_decode($controllersRaw, true);
        if (isset($decoded['controllers']) && is_array($decoded['controllers'])) {
            $decoded = $decoded['controllers'];
        }
        if (is_array($decoded)) {
            // The feed carries every known position, including unstaffed and
            // queued ones. Only a position with a real holder is an online ATC.
            $online = 0;
            foreach ($decoded as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $holder = isset($item['holder']) ? trim((string) $item['holder']) : '';
                $airport = isset($item['airport']) ? trim((string) $item['airport']) : '';
                if ($holder === '' || $airport === '' || preg_match('/^(offline|closed|vacant|unstaffed)$/i', $holder)) {
                    continue;
                }
                $state = isset($item['state']) ? strtolower(trim((string) $item['state'])) : '';
                if ($state === 'offline' || $state === 'closed') {
                    continue;
                }
                $online++;
            }
            $result['controllers'] = $online;
        }
    }
    return $result;
}

/** HTML escape used by every status/consent page. */
function atasoft_status_e(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
