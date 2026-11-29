<?php
// ATASOFT ATC24 Radar - template for the local admin credentials.
//
// Copy this file to inc/admin-credentials.php ON THE SERVER and replace the
// placeholder with the SHA-256 hash of the password you want:
//
//   cp inc/admin-credentials.example.php inc/admin-credentials.php
//   php -r "echo hash('sha256', 'your-password-here'), PHP_EOL;"
//
// inc/admin-credentials.php is listed in .gitignore and must never be committed:
// this repository is public and the running deployment is not. A missing or
// unreadable file makes admin.php refuse every sign-in (it never falls back to a
// default password), so a fresh clone is locked rather than open.

return [
    // 64 lowercase hex characters - the SHA-256 digest of the admin password.
    'password_hash' => '0000000000000000000000000000000000000000000000000000000000000000',
];
