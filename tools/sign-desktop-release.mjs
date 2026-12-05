// =============================================================================
// ATASOFT ATC24 Radar - sign a packaged desktop manifest.
//
//   node tools/sign-desktop-release.mjs storage/desktop/8.6.0/manifest.json
//   ATC24_RELEASE_KEY=.keys/release-ed25519.pem node tools/sign-desktop-release.mjs ...
//
// The private key never enters the repository. The matching public key lives in
// desktop/src/release_key.h and is compiled into the installer and updater.
// Without a key the release build fails; an unsigned manifest is not shippable.
// =============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestPayload } from './manifest-payload.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = process.argv[2];
if (!manifestPath) {
    console.error('Usage: node tools/sign-desktop-release.mjs <manifest.json> [private-key.pem]');
    process.exit(2);
}
const keyPath = process.argv[3] || process.env.ATC24_RELEASE_KEY || path.join(root, '.keys', 'release-ed25519.pem');
const keyId = process.env.ATC24_RELEASE_KEY_ID || 'atc24-2026-01';

if (!fs.existsSync(keyPath)) {
    console.error(`Release key not found: ${keyPath}`);
    console.error('Generate one with: node tools/ed25519-keygen.mjs');
    process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
delete manifest.signature;

const privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath));
const payload = Buffer.from(manifestPayload(manifest), 'utf8');
const signature = crypto.sign(null, payload, privateKey);

manifest.signature = {
    alg: 'ed25519',
    key_id: keyId,
    value: signature.toString('hex'),
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
console.log(`Signed ${path.basename(manifestPath)} with ${keyId} (${signature.length} bytes)`);
