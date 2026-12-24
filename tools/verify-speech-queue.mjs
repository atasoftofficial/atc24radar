import { cppSource } from './cpp-source.mjs';
// ATASOFT 9.1.0 - A5 seven-item speech queue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    enqueueSpeech, shiftSpeech, speechPriority, SPEECH_QUEUE_LIMIT,
} from '../src/speechQueue.js';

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

function fill(q, count, text = 'old') {
    for (let i = 0; i < count; i++) enqueueSpeech(q, { id: `${text}${i}` });
}

check('limit is seven', () => {
    assert.equal(SPEECH_QUEUE_LIMIT, 7);
});

check('eighth ordinary item drops the oldest ordinary item', () => {
    const q = [];
    fill(q, 7);
    const result = enqueueSpeech(q, { id: 'newest' });
    assert.equal(result.accepted, true);
    assert.equal(result.dropped.id, 'old0');
    assert.equal(q.length, 7);
    assert.equal(q[6].id, 'newest');
});

check('a traffic alert evicts the oldest ordinary item, not a newer traffic item', () => {
    const q = [];
    fill(q, 6);
    enqueueSpeech(q, { id: 'traffic0', kind: 'traffic' });
    const result = enqueueSpeech(q, { id: 'traffic1', kind: 'traffic' });
    assert.equal(result.accepted, true);
    assert.equal(result.dropped.id, 'old0');
    assert.ok(q.some((item) => item.id === 'traffic0'));
    assert.ok(q.some((item) => item.id === 'traffic1'));
});

check('an emergency is never dropped for an ordinary item', () => {
    const q = [];
    for (let i = 0; i < 7; i++) enqueueSpeech(q, { id: `em${i}`, kind: 'emergency' });
    const result = enqueueSpeech(q, { id: 'ordinary' });
    assert.equal(result.accepted, false);
    assert.equal(q.length, 7);
    assert.equal(shiftSpeech(q).id, 'em0');
});

check('an emergency evicts the oldest ordinary item at the limit', () => {
    const q = [];
    fill(q, 7);
    const result = enqueueSpeech(q, { id: 'mayday', kind: 'emergency' });
    assert.equal(result.accepted, true);
    assert.equal(result.dropped.id, 'old0');
    assert.equal(q[q.length - 1].id, 'mayday');
});

check('priority mapping is emergency > traffic > ordinary', () => {
    assert.ok(speechPriority('emergency') > speechPriority('traffic'));
    assert.ok(speechPriority('traffic') > speechPriority('ordinary'));
});

check('web voice.js uses the bounded queue and C++ mirrors limit seven', () => {
    const voice = readFileSync(new URL('../src/voice.js', import.meta.url), 'utf8');
    const app = cppSource('app') + '\n' + readFileSync(new URL('../desktop/src/app_internal.h', import.meta.url), 'utf8');
    assert.match(voice, /enqueueSpeech\(speechQueue/);
    assert.match(voice, /clearSpeech\(speechQueue\)/);
    assert.match(app, /kVoiceQueueLimit = 7/);
    assert.match(app, /priority < entryPriority/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
