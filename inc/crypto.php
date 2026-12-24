<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - crypto-agility layer.
 *
 * Every algorithm this site uses for hashing, keyed hashing, token generation
 * and password storage is named here once. Callers ask for the operation, not
 * for "sha256" or "argon2id", so moving to a new primitive is one environment
 * change (ATASOFT_CRYPTO_HASH / ATASOFT_CRYPTO_PASSWORD) plus a migration, never
 * a search-and-replace across the codebase.
 *
 * The defaults are the ones this deployment already uses:
 *   - SHA-256 for hashes and HMACs (session tokens, OAuth state, IP pseudonyms)
 *   - Argon2id for passwords (admin panel, email OTP), bcrypt when the PHP build
 *     has no Argon2 support
 *   - 32 random bytes (256 bits) for opaque tokens
 *   - Ed25519 for the desktop release manifest signature
 *
 * Nothing here is a secret-store. The values that must stay private still live
 * in inc/secrets/credentials.php (outside Git, denied over HTTP) or in the
 * process environment.
 */

/**
 * The active profile. Environment values are validated against a short
 * allow-list; an unknown or weak name never silently becomes the active one.
 *
 * @return array{hash:string,hmac:string,password:string,token_bytes:int,signature:string}
 */
function atasoft_crypto_profile(): array
{
    static $profile = null;
    if (is_array($profile)) {
        return $profile;
    }

    $hash = strtolower(trim((string) getenv('ATASOFT_CRYPTO_HASH')));
    $available = array_map('strtolower', hash_algos());
    // Only modern collision-resistant hashes are accepted. A stale or hostile
    // environment value such as md5/sha1 must never silently weaken session,
    // HMAC or IP-pseudonym hashing; the documented default stays SHA-256.
    $allowedHashes = ['sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-512'];
    if ($hash === '' || !in_array($hash, $allowedHashes, true) || !in_array($hash, $available, true)) {
        $hash = 'sha256';
    }

    $password = strtolower(trim((string) getenv('ATASOFT_CRYPTO_PASSWORD')));
    if ($password !== 'argon2id' && $password !== 'bcrypt') {
        $password = 'argon2id';
    }
    if ($password === 'argon2id' && !defined('PASSWORD_ARGON2ID')) {
        $password = 'bcrypt';
    }

    $tokenBytes = (int) (getenv('ATASOFT_CRYPTO_TOKEN_BYTES') ?: 32);
    if ($tokenBytes < 16 || $tokenBytes > 64) {
        $tokenBytes = 32;
    }

    $profile = [
        'hash' => $hash,
        'hmac' => $hash,
        'password' => $password,
        'token_bytes' => $tokenBytes,
        'signature' => 'ed25519',
    ];
    return $profile;
}

/** Hex digest with the configured hash. */
function atasoft_crypto_hash_hex(string $data): string
{
    $profile = atasoft_crypto_profile();
    return hash($profile['hash'], $data);
}

/** Keyed digest with the configured hash. */
function atasoft_crypto_hmac_hex(string $data, string $key): string
{
    $profile = atasoft_crypto_profile();
    return hash_hmac($profile['hmac'], $data, $key);
}

/** A fresh opaque token: cryptographically random bytes, hex encoded. */
function atasoft_crypto_token(?int $bytes = null): string
{
    $profile = atasoft_crypto_profile();
    $size = $bytes ?? (int) $profile['token_bytes'];
    if ($size < 16 || $size > 64) {
        $size = 32;
    }
    return bin2hex(random_bytes($size));
}

/** Argon2id when available, otherwise bcrypt cost 12. */
function atasoft_crypto_password_hash(string $password): string
{
    $profile = atasoft_crypto_profile();
    if ($profile['password'] === 'argon2id') {
        $hash = password_hash($password, PASSWORD_ARGON2ID, [
            'memory_cost' => 65536,
            'time_cost' => 4,
            'threads' => 2,
        ]);
        if (is_string($hash) && $hash !== '') {
            return $hash;
        }
    }
    return (string) password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
}

function atasoft_crypto_password_verify(string $password, string $hash): bool
{
    if ($hash === '') {
        return false;
    }
    return password_verify($password, $hash);
}

/** True when an existing password digest should be replaced by the active profile. */
function atasoft_crypto_password_needs_rehash(string $hash): bool
{
    if ($hash === '') {
        return false;
    }
    $profile = atasoft_crypto_profile();
    if ($profile['password'] === 'argon2id') {
        return password_needs_rehash($hash, PASSWORD_ARGON2ID, [
            'memory_cost' => 65536,
            'time_cost' => 4,
            'threads' => 2,
        ]);
    }
    return password_needs_rehash($hash, PASSWORD_BCRYPT, ['cost' => 12]);
}
