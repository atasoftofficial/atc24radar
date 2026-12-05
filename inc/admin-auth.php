<?php
declare(strict_types=1);

require_once __DIR__ . '/crypto.php';

/**
 * ATASOFT ATC24 Radar - admin password verification.
 *
 * The panel's credential file may contain any of three digest shapes:
 *
 *   $argon2id$...  the current default, produced by tools/hash-admin-password.php
 *   $2y$...        a bcrypt digest (older migration path)
 *   64 hex chars   the retired unsalted SHA-256 digest
 *
 * The legacy shape is still accepted so an existing deployment is never locked
 * out, but it is reported as needing a rehash. A successful legacy sign-in
 * shows the operator the exact command that writes the Argon2id digest.
 */

/** The digest configured on this host, or '' when the file is missing/empty. */
function atasoft_admin_password_hash(): string
{
    $file = trim((string) getenv('ATASOFT_ADMIN_CREDENTIALS_FILE'));
    if ($file === '') {
        $file = __DIR__ . '/admin-credentials.php';
    }
    if (!is_readable($file)) {
        return '';
    }
    if (DIRECTORY_SEPARATOR === '/') {
        $permissions = @fileperms($file);
        if (is_int($permissions) && ($permissions & 0004) !== 0) {
            error_log('ATASOFT security: admin credentials file is world-readable; chmod 600 ' . $file);
        }
    }
    $credentials = require $file;
    if (!is_array($credentials)) {
        return '';
    }
    $hash = $credentials['password_hash'] ?? null;
    return is_string($hash) ? trim($hash) : '';
}

/** 'argon2id', 'bcrypt', 'sha256' (legacy) or '' for an unusable value. */
function atasoft_admin_hash_kind(string $hash): string
{
    $hash = trim($hash);
    if (preg_match('/^\$argon2id\$/', $hash) === 1) {
        return 'argon2id';
    }
    if (preg_match('/^\$2[aby]\$/', $hash) === 1) {
        return 'bcrypt';
    }
    if (preg_match('/^[0-9a-f]{64}$/i', $hash) === 1) {
        return 'sha256';
    }
    return '';
}

/** True only when the configured value is one of the accepted digest shapes. */
function atasoft_admin_configured(string $hash): bool
{
    return atasoft_admin_hash_kind($hash) !== '';
}

/**
 * @return array{ok:bool,legacy:bool,needs_rehash:bool}
 */
function atasoft_admin_verify(string $password, string $hash): array
{
    $kind = atasoft_admin_hash_kind($hash);
    if ($kind === '') {
        return ['ok' => false, 'legacy' => false, 'needs_rehash' => false];
    }
    if ($kind === 'sha256') {
        $ok = hash_equals(strtolower(trim($hash)), hash('sha256', $password));
        return ['ok' => $ok, 'legacy' => true, 'needs_rehash' => $ok];
    }
    $ok = password_verify($password, $hash);
    return [
        'ok' => $ok,
        'legacy' => false,
        'needs_rehash' => $ok && atasoft_crypto_password_needs_rehash($hash),
    ];
}

/** The digest the operator should store in inc/admin-credentials.php. */
function atasoft_admin_hash_password(string $password): string
{
    return atasoft_crypto_password_hash($password);
}
