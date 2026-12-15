// =====================================================================
// ATASOFT ATC24 Radar - Suggested migration check
// ---------------------------------------------------------------------
// The browser check covers the full settings path; this check keeps the
// versioned marker honest: first load applies, second load does not, and a
// storage failure never throws into the radar bootstrap.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { needsSuggestedAuto, markSuggestedAuto, SUGGESTED_AUTO_KEY, SUGGESTED_AUTO_VERSION } from '../src/suggestedSettings.js';

let checks = 0;
function ok(condition, message) {
    checks += 1;
    if (!condition) {
        console.error(`FAIL: ${message}`);
        process.exitCode = 1;
    }
}

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) { this.map.set(key, String(value)); }
}

const commonHeader = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'desktop', 'src', 'common.h'), 'utf8');
ok(SUGGESTED_AUTO_VERSION === '9.1.2.1', 'the Suggested migration version is 9.1.2.1');
ok(commonHeader.includes('SUGGESTED_AUTO_VERSION = L"' + SUGGESTED_AUTO_VERSION + '"'), 'web and Windows Suggested migration versions match');

const storage = new MemoryStorage();
ok(needsSuggestedAuto(storage) === true, 'a fresh storage needs the Suggested pass');
ok(markSuggestedAuto(storage) === true, 'the marker writes successfully');
ok(storage.getItem(SUGGESTED_AUTO_KEY) === SUGGESTED_AUTO_VERSION, 'the marker stores the patch version');
ok(needsSuggestedAuto(storage) === false, 'a marked storage does not run the pass again');

storage.setItem('atasoft_voice_alerts', 'true');
ok(needsSuggestedAuto(storage) === false, 'a later manual setting does not re-trigger the migration');
ok(storage.getItem('atasoft_voice_alerts') === 'true', 'the manual setting stays untouched');

const broken = {
    getItem() { throw new Error('storage disabled'); },
    setItem() { throw new Error('storage disabled'); },
};
ok(needsSuggestedAuto(broken) === true, 'a blocked storage still requests the pass');
ok(markSuggestedAuto(broken) === false, 'a blocked storage returns false instead of throwing');
ok(needsSuggestedAuto(null) === true, 'missing storage requests the pass');

if (!process.exitCode) console.log(`verify-suggested-auto: PASS (${checks} checks)`);
