<?php
// ATASOFT ATC24 Radar - admin-managed aircraft image library (read only).
// The radar asks for this list every minute; /admin.php writes the JSON file.
// Nothing secret is in here: each entry is an airline/model key plus a public
// image URL. The endpoint still requires a session, like logos.php, so the
// library is not enumerable to anonymous visitors.
require_once __DIR__ . '/inc/auth/api-guard.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');

$file = __DIR__ . '/public/assets/aircraft-images.json';
$entries = [];
if (is_readable($file)) {
    $data = json_decode((string) file_get_contents($file), true);
    if (is_array($data)) {
        foreach ($data as $entry) {
            if (!is_array($entry)) continue;
            $airline = trim((string) ($entry['airline'] ?? ''));
            $url = trim((string) ($entry['url'] ?? ''));
            if ($airline === '' || $url === '') continue;
            $entries[] = [
                'airline' => $airline,
                'iata' => trim((string) ($entry['iata'] ?? '')),
                'callsign' => trim((string) ($entry['callsign'] ?? '')),
                'model' => trim((string) ($entry['model'] ?? '')),
                'url' => $url,
                'credit' => trim((string) ($entry['credit'] ?? '')),
                'added_at' => (int) ($entry['added_at'] ?? 0),
            ];
        }
    }
}

echo json_encode(['entries' => $entries], JSON_UNESCAPED_SLASHES);
