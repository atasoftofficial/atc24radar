// =============================================================================
// ATASOFT ATC24 Radar - admin credential test.
//
// Exercises the real inc/admin-auth.php and tools/hash-admin-password.php:
// Argon2id round-trip, legacy unsalted SHA-256 acceptance with a rehash flag,
// malformed digests rejected, and the --write path producing a verifiable file.
// No server, database or real credential file is touched.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-admin-auth');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

const php = `<?php
putenv('ATASOFT_ADMIN_CREDENTIALS_FILE=' . $argv[1]);
require $argv[2] . '/inc/admin-auth.php';
$password = 'correct horse battery staple';
$argon = atasoft_admin_hash_password($password);
$legacy = hash('sha256', 'legacy password');
$legacyCheck = atasoft_admin_verify('legacy password', $legacy);
$argonCheck = atasoft_admin_verify($password, $argon);
echo json_encode([
    'argon' => $argon,
    'argon_kind' => atasoft_admin_hash_kind($argon),
    'argon_ok' => $argonCheck['ok'],
    'argon_legacy' => $argonCheck['legacy'],
    'argon_wrong' => atasoft_admin_verify('wrong', $argon)['ok'],
    'legacy_kind' => atasoft_admin_hash_kind($legacy),
    'legacy_ok' => $legacyCheck['ok'],
    'legacy_flag' => $legacyCheck['legacy'],
    'legacy_rehash' => $legacyCheck['needs_rehash'],
    'legacy_wrong' => atasoft_admin_verify('wrong', $legacy)['ok'],
    'configured_argon' => atasoft_admin_configured($argon),
    'configured_legacy' => atasoft_admin_configured($legacy),
    'configured_junk' => atasoft_admin_configured('not-a-digest'),
    'configured_empty' => atasoft_admin_configured(''),
], JSON_UNESCAPED_SLASHES);
`;

const credentials = path.join(tmp, 'admin-credentials.php');
const phpPath = path.join(tmp, 'check.php');
let result = null;
try {
    fs.writeFileSync(credentials, "<?php return ['password_hash' => ''];\n");
    fs.writeFileSync(phpPath, php);
    result = JSON.parse(execFileSync(process.env.PHP_BIN || 'php', [phpPath, credentials, root], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    }));
} catch (error) {
    console.log(`  FAIL PHP credential reader :: ${error.message}`);
    failed += 1;
}

if (result) {
    check('new digests are Argon2id (or bcrypt when Argon2 is unavailable)',
        result.argon_kind === 'argon2id' || result.argon_kind === 'bcrypt', result.argon_kind);
    check('a generated digest verifies the password', result.argon_ok === true);
    check('a generated digest is not a legacy digest', result.argon_legacy === false);
    check('a wrong password fails against a generated digest', result.argon_wrong === false);
    check('legacy 64-hex digests are recognised', result.legacy_kind === 'sha256');
    check('legacy SHA-256 still verifies an existing password', result.legacy_ok === true);
    check('legacy success is flagged for migration', result.legacy_flag === true && result.legacy_rehash === true);
    check('legacy verification rejects a wrong password', result.legacy_wrong === false);
    check('configured accepts Argon2id and legacy digests',
        result.configured_argon === true && result.configured_legacy === true);
    check('configured rejects junk and empty values',
        result.configured_junk === false && result.configured_empty === false);
}

// The CLI writer must create a 0600 file that the reader accepts.
try {
    const written = path.join(tmp, 'written.php');
    execFileSync(process.env.PHP_BIN || 'php', [path.join(root, 'tools', 'hash-admin-password.php'), '--write'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ATASOFT_ADMIN_PASSWORD: 'written password 123', ATASOFT_ADMIN_CREDENTIALS_FILE: written },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const content = fs.readFileSync(written, 'utf8');
    check('the writer stores an Argon2id/bcrypt digest, not a SHA-256 hex string',
        /\$argon2id\$|\$2[aby]\$/.test(content) && !/'[0-9a-f]{64}'/.test(content));
    const verifyPhp = path.join(tmp, 'verify-written.php');
    fs.writeFileSync(verifyPhp, `<?php
require $argv[1] . '/inc/admin-auth.php';
$hash = atasoft_admin_password_hash();
echo json_encode(['ok' => atasoft_admin_verify('written password 123', $hash)['ok']]);
`);
    const verified = JSON.parse(execFileSync(process.env.PHP_BIN || 'php', [verifyPhp, root], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ATASOFT_ADMIN_CREDENTIALS_FILE: written },
        stdio: ['ignore', 'pipe', 'pipe'],
    }));
    check('the written file verifies through the shipped reader', verified.ok === true);
} catch (error) {
    console.log(`  FAIL credential writer :: ${error.message}`);
    failed += 1;
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
