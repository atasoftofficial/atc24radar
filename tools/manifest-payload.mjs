// =============================================================================
// ATASOFT ATC24 Radar - canonical release-manifest payload.
//
// The signature covers exactly these bytes. PHP builds the manifest, this file
// (and the C++ verifier, desktop/src/manifest_verify.cpp) reconstructs the same
// text from the parsed JSON, and Ed25519 signs/verifies it. Nothing outside
// this function may change the payload: a mismatch fails closed on the client.
//
//   ATC24-MANIFEST-V1
//   version=8.6.0
//   channel=stable
//   released_at=2026-12-05T...
//   minimum_version=8.0.0
//   mandatory=0
//   file=ATC24Radar.exe\t7157248\t<64 hex>
//   ...
//
// Files are sorted by path with plain code-unit order (ASCII names), never a
// locale-aware comparison, so every implementation produces the same order.
// =============================================================================

export const MANIFEST_PREFIX = 'ATC24-MANIFEST-V1';

export function manifestPayload(manifest) {
    const files = [...(Array.isArray(manifest.files) ? manifest.files : [])]
        .map((file) => ({
            path: String(file.path ?? ''),
            size: Number(file.size ?? 0),
            sha256: String(file.sha256 ?? '').toLowerCase(),
        }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    let payload = `${MANIFEST_PREFIX}\n`;
    payload += `version=${manifest.version ?? ''}\n`;
    payload += `channel=${manifest.channel ?? 'stable'}\n`;
    payload += `released_at=${manifest.released_at ?? ''}\n`;
    payload += `minimum_version=${manifest.minimum_version ?? '8.0.0'}\n`;
    payload += `mandatory=${manifest.mandatory ? 1 : 0}\n`;
    for (const file of files) {
        payload += `file=${file.path}\t${file.size}\t${file.sha256}\n`;
    }
    return payload;
}
