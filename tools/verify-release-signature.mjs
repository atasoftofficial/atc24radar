// =============================================================================
// ATASOFT ATC24 Radar - release signature gate.
//
//   node tools/verify-release-signature.mjs [storage/desktop/<version>/manifest.json]
//
// With no argument it checks the newest packaged version, so a release gate
// never verifies an old folder while the app has moved on.
//
// Rebuilds the canonical payload from the packaged manifest, verifies it with
// the public key pinned in desktop/src/release_key.h, checks every file exists
// at the signed size, and proves that one changed SHA-256 makes verification
// fail. This is the same contract the C++ verifier enforces in the installer
// and updater.
// =============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestPayload } from './manifest-payload.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function newestManifest() {
    const dir = path.join(root, 'storage', 'desktop');
    if (!fs.existsSync(dir)) return null;
    const versions = fs.readdirSync(dir)
        .filter((name) => /^\d+(?:\.\d+){2,3}$/.test(name)
            && fs.existsSync(path.join(dir, name, 'manifest.json')))
        .map((name) => ({ name, parts: name.split('.').map(Number) }))
        .sort((a, b) => {
            const length = Math.max(a.parts.length, b.parts.length);
            for (let i = 0; i < length; i += 1) {
                const diff = (a.parts[i] || 0) - (b.parts[i] || 0);
                if (diff !== 0) return diff;
            }
            return 0;
        });
    return versions.length
        ? path.join(dir, versions[versions.length - 1].name, 'manifest.json')
        : null;
}

const manifestPath = process.argv[2] || newestManifest()
    || path.join(root, 'storage', 'desktop', '8.6.0', 'manifest.json');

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

function pinnedKeys() {
    const header = fs.readFileSync(path.join(root, 'desktop', 'src', 'release_key.h'), 'utf8');
    const keys = new Map();
    for (const match of header.matchAll(/\{"([^"]+)",\s*"([0-9a-f]{64})"\}/g)) {
        keys.set(match[1], match[2]);
    }
    return keys;
}

function verify(manifest) {
    const signature = manifest.signature;
    if (!signature || signature.alg !== 'ed25519') return false;
    const keys = pinnedKeys();
    const publicHex = keys.get(String(signature.key_id || ''));
    if (!publicHex) return false;
    if (!/^[0-9a-f]{128}$/.test(String(signature.value || ''))) return false;
    const publicKey = crypto.createPublicKey({
        key: Buffer.concat([
            Buffer.from('302a300506032b6570032100', 'hex'),
            Buffer.from(publicHex, 'hex'),
        ]),
        format: 'der',
        type: 'spki',
    });
    const payload = Buffer.from(manifestPayload(manifest), 'utf8');
    return crypto.verify(null, payload, publicKey, Buffer.from(signature.value, 'hex'));
}

if (!fs.existsSync(manifestPath)) {
    console.log(`  FAIL manifest exists :: ${manifestPath}`);
    console.log('');
    console.log('FAIL - 1 check, 1 failed');
    process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const signature = manifest.signature || {};

check('the manifest carries a signature object', signature && typeof signature === 'object');
check('the signature algorithm is Ed25519', signature.alg === 'ed25519', String(signature.alg));
check('the signature names a pinned key', pinnedKeys().has(String(signature.key_id || '')), String(signature.key_id));
check('the signature value is 64 bytes', /^[0-9a-f]{128}$/.test(String(signature.value || '')));
check('the signature verifies over the canonical payload', verify(manifest));

const files = Array.isArray(manifest.files) ? manifest.files : [];
let filesOk = files.length > 0;
let totalBytes = 0;
for (const file of files) {
    const filePath = path.join(path.dirname(manifestPath), String(file.path || ''));
    if (!file.path || !fs.existsSync(filePath)) {
        filesOk = false;
        console.log(`  FAIL signed file missing :: ${file.path}`);
        continue;
    }
    if (fs.statSync(filePath).size !== Number(file.size)) {
        filesOk = false;
        console.log(`  FAIL signed size mismatch :: ${file.path}`);
    }
    if (!/^[0-9a-f]{64}$/.test(String(file.sha256 || ''))) {
        filesOk = false;
        console.log(`  FAIL signed SHA-256 malformed :: ${file.path}`);
    }
    totalBytes += Number(file.size);
}
check('every signed file exists with the signed size', filesOk);
check('the manifest lists at least the four executables',
    files.filter((file) => /\.exe$/i.test(String(file.path))).length >= 4);

const tampered = JSON.parse(JSON.stringify(manifest));
if (tampered.files && tampered.files.length) {
    tampered.files[0].sha256 = '0'.repeat(64);
}
check('a changed file digest invalidates the signature', verify(tampered) === false);

const tamperedVersion = JSON.parse(JSON.stringify(manifest));
tamperedVersion.version = '0.0.0';
check('a changed version invalidates the signature', verify(tamperedVersion) === false);

console.log('');
console.log(`  version ${manifest.version}, ${files.length} files, ${(totalBytes / 1048576).toFixed(1)} MB`);
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
