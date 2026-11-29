<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - the replay page (v6.1.9).
 *
 * It is the radar page with one flag set: src/radarExtras.js opens the flight
 * archive on load, and choosing a flight plays it on the real map here. Keeping
 * the same page means the replay uses the exact same map, camera, panels and
 * signed-in session as the live scope - there is no second copy to drift.
 */

define('ATASOFT_REPLAY_PAGE', true);
require __DIR__ . '/index.php';
