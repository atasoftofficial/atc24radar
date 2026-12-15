// ATASOFT 9.1.0 - E19 desktop web connection retry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
const header = src('../desktop/src/common.h');
const common = src('../desktop/src/common.cpp');

check('HttpResponse records whether the request was sent', () => {
    assert.match(header, /bool sent = false;/);
    assert.match(common, /result\.sent = true;/);
    assert.ok(common.indexOf('result.sent = true;') > common.indexOf('if (!sent) {'), 'sent is set only after SendRequest succeeds');
});

check('reads retry directly and POST retries only when nothing was sent', () => {
    assert.match(common, /const bool retryDirect = safeToRetry \|\| \(!result\.sent && result\.status == 0\);/);
    assert.match(common, /if \(!retryDirect \|\| result\.ok\(\) \|\| result\.status > 0 \|\| loopback\) return result;/);
    assert.match(common, /WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY/);
    assert.match(common, /WINHTTP_ACCESS_TYPE_NO_PROXY/);
    // Direct fallback must not replay a POST whose bytes already went out.
    assert.ok(common.indexOf('retryDirect') < common.indexOf('HttpResponse direct = httpRequestOnce'));
});

check('SSE stream falls back once to a direct connection when the proxy path fails', () => {
    assert.match(common, /if \(attempt\(WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY\)\) return true;/);
    assert.match(common, /if \(status > 0\) return false;/);
    assert.match(common, /return attempt\(WINHTTP_ACCESS_TYPE_NO_PROXY\);/);
    assert.match(common, /auto attempt = \[&\]\(DWORD accessType\) -> bool/);
    // A non-200 HTTP answer is a real server response and is not retried.
    assert.match(common, /The live stream answered HTTP/);
});

check('desktop still uses the canonical site and TLS floor', () => {
    assert.match(src('../desktop/src/common.h'), /DEFAULT_ORIGIN = L"https:\/\/atc24radar\.atasoft\.xyz"/);
    assert.match(common, /WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2/);
    assert.match(common, /Refusing a non-HTTPS request/);
    assert.match(common, /Refusing a non-HTTPS stream/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
