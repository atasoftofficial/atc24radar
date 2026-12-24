import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.0 - D14 replay last 2 minutes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replayWindow, REPLAY_WINDOW_MINUTES, REPLAY_SPEEDS } from '../src/replay.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

check('default replay window is 2 minutes and speeds match the desktop bar', () => {
    assert.equal(REPLAY_WINDOW_MINUTES, 2);
    assert.deepEqual([...REPLAY_SPEEDS], [1, 8, 32, 120]);
});

check('replayWindow keeps the last 2 minutes of the recording', () => {
    const pts = [0, 60, 120, 180, 240, 300].map((ts, i) => ({ ts, x: i, y: i }));
    const out = replayWindow(pts, 2);
    assert.deepEqual(out.map(p => p.ts), [180, 240, 300]);
    assert.equal(replayWindow(pts, 0).length, 6);
    assert.equal(replayWindow(pts).length, 3);
});

check('short tracks are never cut below two points', () => {
    assert.deepEqual(replayWindow([{ ts: 10 }, { ts: 40 }], 2).map(p => p.ts), [10, 40]);
    assert.deepEqual(replayWindow([{ ts: 10 }], 2).map(p => p.ts), [10]);
    assert.deepEqual(replayWindow([], 2), []);
});

check('web player has 2 MIN/FULL window buttons, slider and the four speeds', () => {
    const web = src('../src/replay.js');
    assert.match(web, /data-window="2" class="is-on">2 MIN/);
    assert.match(web, /data-window="0">FULL/);
    assert.match(web, /class="replay-scrub" type="range"/);
    for (const s of [1, 8, 32, 120]) assert.match(web, new RegExp(`data-speed="${s}"`));
    assert.match(web, /return replayWindow\(points, windowMinutes\)/);
});

check('C++ desktop uses the same 2-minute window, speeds and controls', () => {
    const header = src('../desktop/src/extras.h');
    const extras = src('../desktop/src/extras.cpp');
    const radar = cppSource('radar');
    const app = cppSource('app');
    const pages = cppSource('pages');
    assert.match(header, /int replayMinutes = 2;/);
    assert.match(extras, /std::vector<ReplayPoint> replayWindow\(const ReplayTrack& track, int minutes\)/);
    assert.match(extras, /point\.ts >= cutoff/);
    assert.match(radar, /replayWindow\(snap->replay, extras\.replayMinutes\)/);
    assert.match(radar, /const int speeds\[4\] = \{1, 8, 32, 120\}/);
    assert.match(radar, /"replay:speed:"/);
    assert.match(radar, /hit\(\{track\.x, track\.y - 10, track\.w, 24\}, "replay:scrub"\)/);
    assert.match(radar, /hit\(play, "replay:play"\)/);
    assert.match(app, /replaySpeed = std::clamp\(std::stoi\(id\.substr\(13\)\), 1, 120\)/);
    assert.match(app, /\* speed \/ seconds/);
    assert.match(pages, /"2 MIN", "replay:window:2"/);
    assert.match(pages, /"replay:window:0"/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
