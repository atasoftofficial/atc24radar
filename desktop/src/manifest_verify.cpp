#include "manifest_verify.h"
#include "crypto_profile.h"
#include "release_key.h"

#include <windows.h>
#include <bcrypt.h>

#include <algorithm>
#include <cstring>
#include <vector>

extern "C" {
#include "../vendor/tweetnacl/tweetnacl.h"
}

namespace atc {
namespace {

bool hexToBytes(const std::string& hex, std::vector<unsigned char>& out)
{
    if (hex.empty() || (hex.size() % 2) != 0) return false;
    out.assign(hex.size() / 2, 0);
    auto nibble = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    for (size_t i = 0; i < out.size(); ++i) {
        int hi = nibble(hex[i * 2]);
        int lo = nibble(hex[i * 2 + 1]);
        if (hi < 0 || lo < 0) return false;
        out[i] = static_cast<unsigned char>((hi << 4) | lo);
    }
    return true;
}

struct ManifestFile {
    std::string path;
    uint64_t size = 0;
    std::string sha256;
};

} // namespace

std::string manifestPayload(const J& root)
{
    std::vector<ManifestFile> files;
    for (const J& file : root["files"].items) {
        ManifestFile entry;
        entry.path = file["path"].str();
        entry.size = static_cast<uint64_t>(file["size"].num(0));
        entry.sha256 = lower(file["sha256"].str());
        if (entry.path.empty() || entry.size == 0 || entry.sha256.size() != 64) {
            return {};
        }
        files.push_back(std::move(entry));
    }
    // Plain byte order, exactly like Array.prototype.sort() on the ASCII paths
    // in tools/manifest-payload.mjs. Never locale-aware.
    std::sort(files.begin(), files.end(), [](const ManifestFile& a, const ManifestFile& b) {
        return a.path < b.path;
    });

    std::string payload = "ATC24-MANIFEST-V1\n";
    payload += "version=" + root["version"].str() + "\n";
    payload += "channel=" + root["channel"].str("stable") + "\n";
    payload += "released_at=" + root["released_at"].str() + "\n";
    payload += "minimum_version=" + root["minimum_version"].str("8.0.0") + "\n";
    payload += "mandatory=" + std::string(root["mandatory"].flag() ? "1" : "0") + "\n";
    for (const ManifestFile& file : files) {
        payload += "file=" + file.path + "\t" + std::to_string(file.size) + "\t" + file.sha256 + "\n";
    }
    return payload;
}

bool verifyManifestSignature(const J& root, std::string* error)
{
    auto fail = [&](const char* message) {
        if (error) *error = message;
        return false;
    };

    const J& signature = root["signature"];
    if (!signature.isObject()) {
        return fail("The release manifest is not signed.");
    }
    if (signature["alg"].str() != ATC24_MANIFEST_SIGNATURE) {
        return fail("Unsupported release signature algorithm.");
    }

    const std::string keyId = signature["key_id"].str();
    const ReleaseKey* key = nullptr;
    for (const ReleaseKey& candidate : RELEASE_KEYS) {
        if (keyId == candidate.id) {
            key = &candidate;
            break;
        }
    }
    if (!key) {
        return fail("The release manifest names an unknown signing key.");
    }

    std::vector<unsigned char> publicKey;
    if (!hexToBytes(key->publicKeyHex, publicKey) || publicKey.size() != 32) {
        return fail("The pinned release public key is malformed.");
    }

    std::vector<unsigned char> signatureBytes;
    if (!hexToBytes(signature["value"].str(), signatureBytes) || signatureBytes.size() != 64) {
        return fail("The release manifest signature is malformed.");
    }

    const std::string payload = manifestPayload(root);
    if (payload.empty()) {
        return fail("The release manifest is incomplete.");
    }

    // TweetNaCl's open() takes signature || message and returns the message.
    std::vector<unsigned char> signedMessage;
    signedMessage.reserve(signatureBytes.size() + payload.size());
    signedMessage.insert(signedMessage.end(), signatureBytes.begin(), signatureBytes.end());
    signedMessage.insert(signedMessage.end(), payload.begin(), payload.end());

    std::vector<unsigned char> message(signedMessage.size());
    unsigned long long messageLength = 0;
    if (crypto_sign_open(message.data(), &messageLength, signedMessage.data(),
                         static_cast<unsigned long long>(signedMessage.size()),
                         publicKey.data()) != 0) {
        return fail("The release manifest signature is invalid.");
    }
    if (messageLength != payload.size()
        || std::memcmp(message.data(), payload.data(), payload.size()) != 0) {
        return fail("The release manifest signature does not cover this manifest.");
    }
    return true;
}

} // namespace atc

// TweetNaCl's key-generation routines reference this symbol even though the
// verifier never calls them. Defining it keeps the whole public-domain module
// linkable and behaves like the platform RNG if a future signer uses it.
extern "C" void randombytes(unsigned char* data, unsigned long long size)
{
    while (size > 0) {
        ULONG chunk = static_cast<ULONG>(std::min<unsigned long long>(size, 0xFFFFFFFFull));
        if (BCryptGenRandom(nullptr, data, chunk, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
            std::memset(data, 0, chunk);
        }
        data += chunk;
        size -= chunk;
    }
}
