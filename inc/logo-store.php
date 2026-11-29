<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - airline logo localiser.
 *
 * The original site hot-linked 47 logos from Imgur. Imgur answers 403 to some
 * desktop/datacentre clients, and a logo that has to cross the network while
 * the aircraft panel opens makes the panel feel broken. This keeps one copy per
 * ICAO designator on our own host:
 *
 *   public/assets/airline-logos/<ICAO>.png
 *
 * The first web request fills any missing file from its original Imgur source,
 * validates that the bytes really are a small PNG, then rewrites
 * public/assets/airline-logos.json to the local URL. The website and the
 * desktop client both read that JSON, so neither ever hot-links Imgur after the
 * first run. A file lock plus a six-hour marker keeps a busy site from
 * re-checking Imgur on every request.
 */

function atasoft_logo_sources(): array
{
    return [
        'EIN' => 'https://i.imgur.com/NMJMs8Z.png',
        'ACA' => 'https://i.imgur.com/Te8gWVQ.png',
        'AAL' => 'https://i.imgur.com/HJ52ZM4.png',
        'BAW' => 'https://i.imgur.com/wkOMl8u.png',
        'DAL' => 'https://i.imgur.com/9lQ4sGL.png',
        'EZY' => 'https://i.imgur.com/IapjrQb.png',
        'JBU' => 'https://i.imgur.com/rkbrBUK.png',
        'QFA' => 'https://i.imgur.com/PJ9jlHw.png',
        'QTR' => 'https://i.imgur.com/unUDqiJ.png',
        'SAS' => 'https://i.imgur.com/oSItzU0.png',
        'NKS' => 'https://i.imgur.com/qgK0UGE.png',
        'THY' => 'https://i.imgur.com/6C7dSxa.png',
        'RYS' => 'https://i.imgur.com/ZupKYlH.png',
        'AFR' => 'https://i.imgur.com/EB6xNlA.png',
        'CFG' => 'https://i.imgur.com/oZ9rHyw.png',
        'LOT' => 'https://i.imgur.com/qbhAvaR.png',
        'DLH' => 'https://i.imgur.com/jkNVJ2C.png',
        'UAE' => 'https://i.imgur.com/q8EGGD4.png',
        'KAL' => 'https://i.imgur.com/Gikdho7.png',
        'EXS' => 'https://i.imgur.com/V8NRXBu.png',
        'RYR' => 'https://i.imgur.com/ZupKYlH.png',
        'SWA' => 'https://i.imgur.com/lans6VF.png',
        'TOM' => 'https://i.imgur.com/FlyPuyo.png',
        'KLM' => 'https://i.imgur.com/H9VuLnb.png',
        'BTI' => 'https://i.imgur.com/DhddUFP.png',
        'SIA' => 'https://i.imgur.com/6GMO8jf.png',
        'CPA' => 'https://i.imgur.com/xzOILxT.png',
        'THA' => 'https://i.imgur.com/RqeUuyv.png',
        'ANZ' => 'https://i.imgur.com/DofKECX.png',
        'NYT' => 'https://i.imgur.com/bl3Rh6g.png',
        'SWR' => 'https://i.imgur.com/GnjO00W.png',
        'UAL' => 'https://i.imgur.com/WXalyYx.png',
        'WAD' => 'https://i.imgur.com/rrgnrZY.png',
        'BGA' => 'https://i.imgur.com/A4qir8b.png',
        'BEE' => 'https://i.imgur.com/AYljapk.png',
        'FDX' => 'https://i.imgur.com/LnkW4LN.png',
        'UPS' => 'https://i.imgur.com/GLpfXFr.png',
        'DHV' => 'https://i.imgur.com/Ypapqv0.png',
        'GPG' => 'https://i.imgur.com/6q8p3zJ.png',
        'ADB' => 'https://i.imgur.com/J7Diri4.png',
        'PAA' => 'https://i.imgur.com/0bUaFai.png',
        'IBE' => 'https://i.imgur.com/ikvjiDp.png',
        'BRO' => 'https://i.imgur.com/ffk7gj3.png',
        'PTC' => 'https://i.imgur.com/Ifg4oAm.png',
        'CEB' => 'https://i.imgur.com/EYCBeb0.png',
        'AFL' => 'https://i.imgur.com/CUgo4OX.png',
        'AZU' => 'https://i.imgur.com/PCHO9s2.png',
    ];
}

function atasoft_logo_origin(): string
{
    if (function_exists('atasoft_desktop_origin')) {
        return rtrim((string) atasoft_desktop_origin(), '/');
    }
    $env = getenv('ATASOFT_APP_ORIGIN');
    if (is_string($env) && $env !== '') return rtrim($env, '/');
    return 'https://atc24radar.atasoft.xyz';
}

function atasoft_logo_download(string $url, string $target): bool
{
    $bytes = '';
    if (function_exists('curl_init')) {
        $curl = curl_init($url);
        if ($curl === false) return false;
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 6,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_USERAGENT => 'ATASOFT-ATC24Radar-Logo/1.0',
            CURLOPT_MAXFILESIZE => 3 * 1024 * 1024,
        ]);
        $body = curl_exec($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        curl_close($curl);
        if (is_string($body) && $status >= 200 && $status < 300) $bytes = $body;
    } elseif ((bool) ini_get('allow_url_fopen')) {
        $context = stream_context_create([
            'http' => ['timeout' => 6, 'user_agent' => 'ATASOFT-ATC24Radar-Logo/1.0'],
            'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
        ]);
        $body = @file_get_contents($url, false, $context, 0, 3 * 1024 * 1024 + 1);
        if (is_string($body)) $bytes = $body;
    }
    if ($bytes === '' || strlen($bytes) > 3 * 1024 * 1024) return false;
    $info = @getimagesizefromstring($bytes);
    if (!is_array($info) || ($info['mime'] ?? '') !== 'image/png') return false;
    if ((int) $info[0] < 8 || (int) $info[1] < 8 ||
        (int) $info[0] > 1600 || (int) $info[1] > 1600) return false;
    $temporary = $target . '.tmp-' . bin2hex(random_bytes(4));
    if (@file_put_contents($temporary, $bytes, LOCK_EX) !== strlen($bytes)) {
        @unlink($temporary);
        return false;
    }
    if (!@rename($temporary, $target)) {
        @unlink($temporary);
        return false;
    }
    return true;
}

/**
 * Ensures the local library and JSON are complete. Safe to call on every
 * request: when the marker is fresh and all files exist it only reads the
 * directory once.
 */
function atasoft_logo_store_sync(int $maxDownloads = 8): array
{
    $root = dirname(__DIR__);
    $directory = $root . '/public/assets/airline-logos';
    $jsonPath = $root . '/public/assets/airline-logos.json';
    $marker = $root . '/cache/airline-logos.checked';
    if (!is_dir($directory) && !@mkdir($directory, 0775, true) && !is_dir($directory)) {
        return [];
    }

    $sources = atasoft_logo_sources();
    $existing = [];
    foreach (glob($directory . '/*.png') ?: [] as $file) {
        $icao = strtoupper(pathinfo($file, PATHINFO_FILENAME));
        if (preg_match('/^[A-Z0-9]{2,4}$/', $icao)) $existing[$icao] = $file;
    }

    // A marker written after a partial batch used to suppress the remaining
    // downloads for six hours, so a fresh host could stay on hot-linked Imgur
    // URLs all day. The cooldown only applies once every source is local.
    $missingSources = array_diff(array_keys($sources), array_keys($existing));
    $fresh = $missingSources === [] && is_file($marker) &&
             (time() - (int) @filemtime($marker) < 6 * 3600);
    if (!$fresh) {
        $lockPath = $root . '/cache/airline-logos.lock';
        $lock = @fopen($lockPath, 'c');
        $locked = $lock && @flock($lock, LOCK_EX | LOCK_NB);
        if ($locked) {
            $downloads = 0;
            foreach ($sources as $icao => $url) {
                if (isset($existing[$icao]) || $downloads >= $maxDownloads) continue;
                $target = $directory . '/' . $icao . '.png';
                if (atasoft_logo_download($url, $target)) {
                    $existing[$icao] = $target;
                    ++$downloads;
                }
            }
            @file_put_contents($marker, (string) time(), LOCK_EX);
            @flock($lock, LOCK_UN);
        }
        if ($lock) @fclose($lock);
    }

    $origin = atasoft_logo_origin();
    $map = [];
    if (is_file($jsonPath)) {
        $decoded = json_decode((string) @file_get_contents($jsonPath), true);
        if (is_array($decoded)) {
            foreach ($decoded as $key => $value) {
                if (is_string($key) && is_string($value) && $value !== '') {
                    $map[strtoupper($key)] = $value;
                }
            }
        }
    }
    foreach (array_keys($existing) as $icao) {
        $map[$icao] = $origin . '/public/assets/airline-logos/' . $icao . '.png';
    }
    ksort($map);
    if ($map !== [] && is_writable(dirname($jsonPath))) {
        $encoded = json_encode($map, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        if (is_string($encoded) && @file_get_contents($jsonPath) !== $encoded . "\n") {
            @file_put_contents($jsonPath, $encoded . "\n", LOCK_EX);
        }
    }
    return $map;
}
