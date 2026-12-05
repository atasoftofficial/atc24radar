<?php
// ATASOFT ATC24 Radar - template for the local admin credentials.
//
// Copy this file to inc/admin-credentials.php ON THE SERVER, or let the tool
// create it, and store an Argon2id digest generated on that server:
//
//   php tools/hash-admin-password.php --write
//
// The tool reads the password from standard input (or ATASOFT_ADMIN_PASSWORD),
// writes a 0600 file and never prints the password. If the PHP build has no
// Argon2 support it stores a bcrypt cost-12 digest instead; both are accepted.
//
// A 64-hex unsalted SHA-256 digest from an older release is still accepted so
// the panel cannot lock itself out, but it is reported as needing a rehash.
//
// inc/admin-credentials.php is listed in .gitignore and must never be
// committed: this repository is public and the running deployment is not. A
// missing or unreadable file makes admin.php refuse every sign-in (it never
// falls back to a default password), so a fresh clone is locked rather than
// open.

return [
    // Argon2id digest ($argon2id$...), bcrypt ($2y$...) or legacy SHA-256.
    'password_hash' => '',
];
