#pragma once

#include "common.h"

#include <string>

namespace atc {

/**
 * The exact bytes covered by the release signature. Returns an empty string
 * when the manifest is structurally unusable (missing path or SHA-256), which
 * the verifier treats as a failure.
 *
 * Must stay byte-identical to tools/manifest-payload.mjs.
 */
std::string manifestPayload(const J& root);

/**
 * Verifies root["signature"] over manifestPayload(root) with the pinned public
 * key named by key_id. On failure returns false and, when provided, fills
 * error with a short operator-facing reason.
 *
 * Fails closed: a missing signature, an unknown algorithm/key or a malformed
 * payload is never treated as "unsigned but acceptable".
 */
bool verifyManifestSignature(const J& root, std::string* error = nullptr);

} // namespace atc
