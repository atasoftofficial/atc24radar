#!/usr/bin/env node
/*
 * verify-desktop-voice.mjs - the native notification readback contract.
 *
 * The Windows app has one robotic voice (voiceAtis) and one Notifications row
 * per event. The rows are VOICE switches: switching one off must not remove its
 * card or its chime. The 8.7.5 report was the opposite - new surface and
 * approach cards appeared with the robotic voice on but stayed silent, because
 * their speak() calls were gated on the Voice Alerts (Emergency & Traffic)
 * switch, which Suggested leaves off.
 *
 * These are source contracts, not audio tests. They fail if a future edit puts
 * a speak() back behind voiceAlerts or behind the whole detection block.
 *
 *   node tools/verify-desktop-voice.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

const app = read('desktop/src/app.cpp');
const pages = read('desktop/src/pages.cpp');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// 1. The master switch still owns every spoken sentence.
ok(/void App::speak\([\s\S]{0,900}?if \(!voiceAtis && !force\) return;/.test(app),
    'speak() no longer honours the Robotic Voice master switch (or lost the TEST VOICE exception)');

// 2. No spoken sentence is gated by the emergency/traffic TONE switch.
const speechLines = app.split('\n').filter((line) => /\bspeak\(/.test(line));
ok(speechLines.every((line) => !/voiceAlerts/.test(line)),
    'a speak() call still depends on the Voice Alerts tone switch');
ok(!/voiceAlerts\s*&&\s*notify/.test(app),
    'a speech gate still ANDs Voice Alerts with a Notifications row');

// 3. Surface and approach speech follows the Runway / surface / handoff row.
for (const fragment of [
    'entering the " + best.runway + " ILS cone.',
    'established on the " + best.runway + " approach.',
    'landed runway " + best.runway',
    'contact " + positionContact(airport, "TWR")',
    'contact " + positionContact(airport, "GND")',
    'contact " + positionContact(airport, "CTR")',
]) {
    const line = app.split('\n').find((candidate) => /\bspeak\(/.test(candidate) && candidate.includes(fragment));
    ok(line && /if \(notifySurface\) speak\(/.test(line),
        `surface/approach speech is not gated by notifySurface: ${fragment}`);
    ok(line && !/voiceAlerts/.test(line),
        `surface/approach speech is still gated by voiceAlerts: ${fragment}`);
}

// 4. A go-around is read by either the traffic row or the surface row.
ok(/if \(notifyTraffic \|\| notifySurface\)\s+speak\(spokenCallsign\(ac\) \+ ", going around\."/.test(app),
    'go-around speech does not follow Traffic advisory or Runway / surface / handoff');

// 5. A card that has no voice row of its own must not stay silent.
ok(/if \(notifyEmergency\)\s+speak\("Emergency\. " \+ spokenCallsign\(ac\)/.test(app),
    'the EMERGENCY card is not read by the Emergency row');
ok(/pushToast\("EMERGENCY ENDED"[\s\S]{0,400}?if \(notifyEmergency\)\s+speak\("Emergency ended\./.test(app),
    'the EMERGENCY ENDED card has no Emergency voice');
ok(/pushToast\("POSITION", "ATC position released"[\s\S]{0,500}?if \(notifyClaim\)\s+speak\("ATC position ended\./.test(app),
    'the POSITION released card has no Position claim voice');

// 6. The notification rows are voice-only, as the Settings note promises.
ok(!/void App::checkSurfaceAlerts\(const Snapshot& snap\) \{\s*if \(!notifySurface\)/.test(app),
    'switching Runway / surface / handoff off removes its card along with its voice');
ok(/const bool wanted = scopeToasts \|\| airspaceChime \|\| notifySurface \|\| notifyTraffic;/.test(app),
    'the approach detector dies when cards, chimes and both go-around voice rows are off');
ok(!/if \(notifyTraffic\) \{\s*const long long nowSeconds/.test(app),
    'the Traffic advisory row still gates the card and tone, not only the voice');
ok(/Voice Alerts enables the emergency and traffic alert tones/.test(pages),
    'the Alerts note does not explain that Voice Alerts is the tone switch');

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
