#pragma once

/**
 * ATASOFT ATC24 Radar - desktop crypto profile.
 *
 * The algorithm names the signed-update path depends on live here, not inside
 * updater.cpp or installer.cpp. A future move to another signature scheme
 * changes this header, the verifier behind verifyManifestSignature() and the
 * signer in tools/, without touching the install logic.
 *
 * Hash: SHA-256 is still used for per-file integrity. The signature itself is
 * Ed25519 over the canonical manifest text (see manifest_verify.cpp); it does
 * not rely on a separate digest.
 */
namespace atc {

inline constexpr const char* ATC24_CRYPTO_PROFILE = "atc24-v1";
inline constexpr const char* ATC24_MANIFEST_HASH = "sha256";
inline constexpr const char* ATC24_MANIFEST_SIGNATURE = "ed25519";

} // namespace atc
