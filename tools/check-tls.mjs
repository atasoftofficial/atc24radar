// =============================================================================
// ATASOFT ATC24 Radar - live transport check.
//
//   node tools/check-tls.mjs [host]
//
// Verifies the properties the hardening claim depends on, at the public edge:
//   - TLS 1.3 (not 1.2, never 1.0/1.1)
//   - AES-256-GCM
//   - the X25519MLKEM768 hybrid group, i.e. harvest-now-decrypt-later cover
//   - HSTS with a one-year max-age
//
// It reads the negotiation from the local OpenSSL 3.5+ client. A client that
// does not implement the hybrid group will fail the group check rather than
// silently report the classical X25519 fallback.
// =============================================================================

import { execFileSync, spawnSync } from 'node:child_process';

const host = process.argv[2] || 'atc24radar.atasoft.xyz';
let failed = 0;
let checks = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

let brief = '';
const probe = spawnSync('openssl', [
    's_client', '-connect', `${host}:443`, '-servername', host, '-brief',
], { input: '\n', encoding: 'utf8' });
// s_client prints the negotiation to stderr on some Windows builds and to
// stdout on others; the same text is accepted from either stream.
brief = `${probe.stdout || ''}${probe.stderr || ''}`;
if (probe.error || probe.status !== 0) {
    console.log(`  FAIL openssl s_client :: ${probe.error ? probe.error.message : `exit ${probe.status}`}`);
    failed += 1;
}

const protocol = (brief.match(/Protocol version:\s*(\S+)/) || [])[1] || '';
const cipher = (brief.match(/Ciphersuite:\s*(\S+)/) || [])[1] || '';
const group = (brief.match(/Negotiated TLS1\.3 group:\s*(\S+)/) || [])[1] || '';
const verification = (brief.match(/Verification:\s*(\S+)/) || [])[1] || '';

check('the handshake uses TLS 1.3', protocol === 'TLSv1.3', protocol || 'no protocol');
check('the record cipher is AES-256-GCM', /AES_256_GCM/.test(cipher), cipher || 'no cipher');
check('the key agreement is the hybrid X25519MLKEM768 group',
    group === 'X25519MLKEM768', group || 'no group');
check('the certificate chain verifies', verification === 'OK', verification || 'not reported');

let headers = '';
try {
    headers = execFileSync('curl', ['-sSI', '--max-time', '20', `https://${host}`], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
} catch (error) {
    console.log(`  FAIL HTTPS headers :: ${error.message}`);
    failed += 1;
}
const hsts = (headers.match(/^strict-transport-security:\s*(.+)$/im) || [])[1] || '';
check('HSTS is present', hsts !== '', hsts || 'no header');
check('HSTS covers at least one year and subdomains',
    /max-age=(\d+)/i.test(hsts) && Number((hsts.match(/max-age=(\d+)/i) || [])[1]) >= 31536000
    && /includeSubDomains/i.test(hsts), hsts || 'no header');

console.log('');
console.log(`  ${host}: ${protocol} ${cipher} ${group}`);
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
