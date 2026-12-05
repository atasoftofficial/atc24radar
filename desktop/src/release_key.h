#pragma once

/**
 * ATASOFT ATC24 Radar - pinned release signing keys.
 *
 * The private half lives outside the repository (.keys/, git-ignored). Rotation
 * keeps the previous key in this table until the new one has shipped: the
 * manifest names its key_id, so an installed updater can verify a manifest
 * signed by either key while the transition completes.
 *
 * Generate a key:  node tools/ed25519-keygen.mjs --id atc24-2027-01
 * Sign a manifest: ATC24_RELEASE_KEY=.keys/release-ed25519.pem node tools/sign-desktop-release.mjs ...
 */
namespace atc {

struct ReleaseKey {
    const char* id;
    const char* publicKeyHex; // 32-byte Ed25519 public key, lowercase hex
};

inline constexpr const char* RELEASE_SIGNATURE_ALG = "ed25519";

inline constexpr ReleaseKey RELEASE_KEYS[] = {
    {"atc24-2026-01", "2684380d9e3d20d05ad04c86ec186924fc8df1f713ea2587d61caac563fe8c62"},
};

} // namespace atc
