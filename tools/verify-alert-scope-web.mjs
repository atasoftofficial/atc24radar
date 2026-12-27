#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-alert-scope-web.mjs - alerts belong to the selected airspace only.
 *
 * The reported bug: at IBTH/IBCC the IRFD traffic still produced voice and
 * sound but no notification card. This drives src/emergency.js in Node with
 * real speed/dive/traffic helpers and checks that:
 *   - speed and dive alerts/cards fire only for an aircraft over the selected
 *     station, never for the same violation at a neighbouring field;
 *   - Alert Scope Off silences both;
 *   - a station switch clears the queued alert clips and cancels speech;
 *   - main.js gates the emergency siren and the airspace watcher through the
 *     same point-in-my-airspace filter.
 *
 *   node tools/verify-alert-scope-web.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

const failures = [];
let checks = 0;
function ok(condition, message) {
    checks += 1;
    if (!condition) failures.push(message);
}
function loadDataModule(path) {
    const src = read(path)
        .replace(/^export default\s*/m, 'const __def = ')
        .replace(/^export /gm, '');
    return new Function(`${src}\nreturn __def;`)();
}
function loadAdviceModule() {
    const src = read('src/trafficAdvice.js').replace(/^export /gm, '');
    return new Function(`${src}\nreturn { pairAdvice, pairPlan, pairMeasure, turnNeedNM };`)();
}
function loadEngineModule(adviceModule) {
    const src = read('src/trafficEngine.js')
        .replace(/^import .*$/gm, '')
        .replace(/^export /gm, '');
    return new Function('pairPlan', 'pairMeasure',
        `${src}\nreturn { createTrafficEngine, bearingTo, NM_TO_WORLD };`)(
        adviceModule.pairPlan,
        adviceModule.pairMeasure,
    );
}
function loadSpeedLimitModule() {
    const src = read('src/speedLimit.js').replace(/^export /gm, '');
    return new Function(`${src}\nreturn { createSpeedLimitWatcher };`)();
}
function loadDiveModule() {
    const src = read('src/diveAlert.js').replace(/^export /gm, '');
    return new Function(`${src}\nreturn { createDiveWatcher };`)();
}

// Audio stub: Node has no HTMLAudioElement. Records plays/pauses and exposes
// the 'ended' listener so the queue can be driven deterministically.
const audioInstances = [];
globalThis.Audio = class AudioStub {
    constructor() {
        this.src = '';
        this.currentTime = 0;
        this.played = [];
        this.paused = false;
        this.listeners = {};
        audioInstances.push(this);
    }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    play() { this.played.push(this.src); return Promise.resolve(); }
    pause() { this.paused = true; this.pauseCount = (this.pauseCount || 0) + 1; }
};

const announcements = [];
const cards = [];
const cancelledSpeech = [];
const nudges = [];

const emergencySrc = read('src/emergency.js');
const goAroundRuleSrc = read('src/goAroundRule.js').replace(/^export /gm, '');
const body = goAroundRuleSrc + '\n' + emergencySrc
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '');

const stubEl = () => ({
    style: {}, innerHTML: '', textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    querySelectorAll: () => [], querySelector: () => null,
    appendChild() {}, setAttribute() {}, addEventListener() {},
});
const documentStub = {
    getElementById: (id) => (id === 'map-svg' ? null : stubEl()),
    querySelector: () => stubEl(),
    querySelectorAll: () => [],
    createElementNS: () => stubEl(),
    addEventListener() {},
};

const emergency = (function loadModule() {
    const factory = new Function(
        'GroundOffsets', 'RunwayThresholds', 'airportInfoData', 'createApproachLines',
        'assetUrl', 'document', 'clockPosition', 'playScopeChime', 'pairAdvice',
        'createTrafficEngine', 'announceTraffic', 'createSpeedLimitWatcher',
        'createDiveWatcher', 'cancelSpeech', 'spokenCallsign', 'localStorage',
        `${body}
        return {
            setActiveStation, setAlertScope, setTrafficArea, setVoiceAlerts,
            setAlertCardSink, playAudioAlertSequence, evaluateEmergenciesAndTraffic,
            getActiveIncidents, isTrafficPointInMyArea,
        };`,
    );
    return factory(
        loadDataModule('src/data/GroundOffsets.js'),
        loadDataModule('src/data/RunwayThresholds.js'),
        loadDataModule('src/data/AirportInfo.js'),
        () => ({ getApproachLine: () => null }),
        (file) => String(file),
        documentStub,
        () => 12,
        (kind) => { nudges.push(kind); },
        loadAdviceModule().pairAdvice,
        loadEngineModule(loadAdviceModule()).createTrafficEngine,
        (text) => { announcements.push(String(text)); return true; },
        loadSpeedLimitModule().createSpeedLimitWatcher,
        loadDiveModule().createDiveWatcher,
        () => { cancelledSpeech.push(Date.now()); },
        (callsign) => String(callsign),
        { getItem: () => null, setItem: () => {} },
    );
})();

emergency.setAlertCardSink((card) => cards.push(card));

const offsets = loadDataModule('src/data/GroundOffsets.js');
const NM = 33.0714286;
const ibth = offsets.IBTH;
const irfd = offsets.IRFD;

// --- Speed and dive alerts stay in the selected airspace --------------------
{
    emergency.setAlertScope('station');
    emergency.setActiveStation('IBTH');
    // The reported leak: the default 40 NM IBTH circle includes IRFD (7.8 NM).
    emergency.setTrafficArea({
        station: 'IBTH',
        contains: (x, y) => Math.hypot(x - ibth.x, y - ibth.y) < 40 * NM,
    });
    emergency.setVoiceAlerts(false); // no incident clips during the loop test

    const make = (x, y, callsign, altitude) => ({
        position: { x: x * 100, y: y * 100 },
        altitude,
        speed: 300,
        heading: 90,
        isOnGround: false,
        isTaxiing: false,
        callsign,
    });

    const realNow = Date.now;
    let fakeNow = 1_000_000;
    Date.now = () => fakeNow;
    try {
        const frame0 = {
            OWN1: make(ibth.x, ibth.y, 'OWN1', 2000),
            OTHER1: make(irfd.x, irfd.y, 'AF635', 2000),
        };
        emergency.evaluateEmergenciesAndTraffic(frame0, null, null, 1);
        ok(announcements.some(text => text.includes('OWN1') && text.includes('250 kts')),
            'the selected station speed alert did not speak');
        ok(cards.some(card => card.title === 'SPEED LIMIT' && card.detail.includes('OWN1')),
            'the selected station speed alert produced no notification card');
        ok(!announcements.some(text => text.includes('AF635')),
            'the neighbouring field speed alert spoke at IBTH');
        ok(!cards.some(card => card.detail.includes('AF635')),
            'the neighbouring field speed alert produced a notification card at IBTH');

        // Second frame: a steep dive on both aircraft. Only OWN1 may speak/card.
        fakeNow += 1000;
        const frame1 = {
            OWN1: make(ibth.x, ibth.y, 'OWN1', 1900),
            OTHER1: make(irfd.x, irfd.y, 'AF635', 1900),
        };
        emergency.evaluateEmergenciesAndTraffic(frame1, null, null, 1);
        ok(announcements.some(text => text.includes('OWN1') && text.includes('nose down too steep')),
            'the selected station dive alert did not speak');
        ok(cards.some(card => card.title === 'STEEP DESCENT' && card.detail.includes('OWN1')),
            'the selected station dive alert produced no notification card');
        ok(!announcements.some(text => text.includes('AF635')),
            'the neighbouring field dive alert spoke at IBTH');
        ok(!cards.some(card => card.detail.includes('AF635')),
            'the neighbouring field dive alert produced a notification card at IBTH');

        // Alert Scope Off silences a fresh own-field violation too.
        emergency.setAlertScope('off');
        const beforeAnn = announcements.length;
        const beforeCards = cards.length;
        fakeNow += 1000;
        const frame2 = {
            OWN2: make(ibth.x, ibth.y, 'OWN2', 1000),
            OTHER2: make(irfd.x, irfd.y, 'AF636', 1000),
        };
        emergency.evaluateEmergenciesAndTraffic(frame2, null, null, 1);
        ok(announcements.length === beforeAnn && cards.length === beforeCards,
            'Alert Scope Off still produced speed/dive voice or cards');
    } finally {
        Date.now = realNow;
    }
}

// --- Station switch drops the old station's queued clips and speech --------
{
    emergency.setAlertScope('station');
    emergency.setActiveStation('IBTH');
    emergency.setTrafficArea({ station: 'IBTH', contains: () => true });
    emergency.setVoiceAlerts(true);
    const beforeCancelled = cancelledSpeech.length;
    const beforeInstances = audioInstances.length;

    emergency.playAudioAlertSequence(['emergency.mp3', 'traffic-emergency.mp3'], 'station-a', 0);
    const audio = audioInstances[audioInstances.length - 1];
    ok(audio && audio.played.length === 1 && audio.played[0].endsWith('emergency.mp3'),
        'the first alert clip did not start');

    emergency.setActiveStation('IPPH');
    ok(cancelledSpeech.length > beforeCancelled,
        'switching station did not cancel the speaking queue');
    ok(audio.paused && audio.pauseCount >= 1,
        'switching station did not stop the playing alert clip');
    // Emulate the HTMLAudioElement 'ended' event after the flush: the queued
    // second clip from the old station must not start.
    if (audio.listeners.ended) audio.listeners.ended();
    ok(audio.played.length === 1,
        'a queued clip from the previous station still played after the switch');
    ok(audioInstances.length === beforeInstances + 1,
        'switching station created an unexpected extra audio element');

    emergency.playAudioAlertSequence(['emergency.mp3'], 'station-b', 0);
    ok(audio.played.length === 2 && audio.played[1].endsWith('emergency.mp3'),
        'the new station alert clip did not play after the flush');
}

// --- Static wiring: main.js uses the same filter everywhere -----------------
{
    const mainSrc = radarSourceText();
    const emergencySrcNow = read('src/emergency.js');
    ok(/import \{[^}]*\bsetActiveStation\b[^}]*isTrafficPointInMyArea[^}]*isPointInActiveStationArea[^}]*setAlertCardSink[^}]*\} from '\.\/emergency\.js\?v=[0-9]+'/.test(mainSrc),
        'main.js does not import the scoped alert helpers (including setActiveStation) from emergency.js?v=32');
    ok(/function activateStation\(value\)\s*\{\s*const changed = setActiveStation\(value\);/.test(mainSrc),
        'activateStation() calls setActiveStation() without importing it');
    ok(!/scopeAirspaceWatcher\.reset\(\)/.test(mainSrc),
        'activateStation() calls a non-existent scopeAirspaceWatcher.reset()');
    ok(/setAlertCardSink\(/.test(mainSrc),
        'main.js never registers the notification-card sink for speed/dive/incident alerts');
    ok(!/playEmergencySiren/.test(mainSrc), 'the removed emergency siren wiring is still in the radar layer');
    ok(/import \{[^}]*\bzoneContainsForStation\b[^}]*\bzoneFingerprint\b[^}]*\} from '\.\/airspace\.js\?v=[0-9]+'/.test(mainSrc)
        && /contains: zone \? \(x, y\) => zoneContainsForStation\(zone, x, y, isPointInActiveStationArea\)/.test(mainSrc),
        'the airspace entry/exit watcher does not use the chart-authoritative zone helper (nearest-field ownership must remain only for the circle fallback)');
    ok(/activateStation\(airportSelector\.value\);/.test(mainSrc) && /updateAirportSelector\(\);/.test(mainSrc),
        'selecting a station does not immediately re-scope and refresh the watched fields');
    ok(/function activateStation\(value\)[\s\S]{0,600}?cancelSpeech\(\)/.test(mainSrc),
        'changing station does not cancel the old speech queue');
    ok(/import \{[^}]*cancelSpeech[^}]*\} from '\.\/voice\.js\?v=[0-9]+'/.test(mainSrc),
        'main.js does not import cancelSpeech');
    ok(/function aircraftPointInMyArea\(ac\)/.test(emergencySrcNow)
        && /emitAlertCard\('traffic', 'SPEED LIMIT'/.test(emergencySrcNow)
        && /emitAlertCard\('traffic', 'STEEP DESCENT'/.test(emergencySrcNow),
        'emergency.js does not emit notification cards for scoped speed/dive alerts');
    ok(/if \(!aircraftPointInMyArea\(ac\)\) \{[\s\S]{0,120}?speedLimitWatcher\.reset\(event\.id\)/.test(emergencySrcNow)
        && /if \(!aircraftPointInMyArea\(ac\)\) \{[\s\S]{0,120}?diveWatcher\.reset\(event\.id\)/.test(emergencySrcNow),
        'out-of-scope speed/dive events do not reset their watcher state');
    const toolsSrc = read('src/toolsPanel.js');
    ok(/isTrafficPointInMyArea/.test(toolsSrc) && /from '\.\/emergency\.js\?v=[0-9]+'/.test(toolsSrc),
        'the radar-tools watchlist does not use the selected-airspace filter');
    ok(/const matches = watchlistMatches\(live, entries\);/.test(toolsSrc)
        && /watchMatches = matches;/.test(toolsSrc),
        'the watchlist panel must keep showing out-of-airspace targets (visual tracking unchanged)');
    ok(/if \(!inScope\) continue;\s*toast\('WATCHLIST'/.test(toolsSrc)
        && /if \(!inScope\) continue;[\s\S]{0,220}?announceNotice\('traffic', 'WATCHLIST'/.test(toolsSrc),
        'watchlist toast/voice announcements must be gated by the selected airspace');
}

if (failures.length) {
    console.error(`FAIL - ${failures.length} of ${checks} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS - ${checks} checks.`);
