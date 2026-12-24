#!/usr/bin/env node
// ATASOFT v10.0.0 - secondary-page redesign contract (Madde 4).
//
// Verifies the shared stylesheet is wired last on every redesigned page, the
// stylesheet covers each page family, the 403/404/429 pages and .htaccess
// wiring exist, mail templates use the v10 navy kit, the profile export
// endpoint is authenticated + no-store + CSV-injection safe, and every edited
// PHP file passes php -l.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
let checks = 0;
const failures = [];
const ok = (condition, message) => { checks++; if (!condition) failures.push(message); };

const css = read('public/style-v10-pages.css');
const shared = 'style-v10-pages.css';

// 1. Stylesheet itself.
for (const token of ['--v10p-bg', '--v10p-panel:', '--v10p-accent:', '--v10p-mono', '.err-shell', '.err-btn--primary']) {
    ok(css.includes(token), `shared stylesheet lost token ${token}`);
}
ok(css.length > 12000 && (css.match(/@media/g) || []).length >= 5, 'shared stylesheet lacks responsive coverage');
ok((css.match(/!important/g) || []).length < 90, 'shared stylesheet leans on too many !important rules');
for (const family of [
    'body.status-body .status-hero',
    'body.status-body .status-metrics',
    'body.public-body .dc-layout',
    'body.public-body .dc-toc',
    'body.public-body .dc-doc',
    'body.auth-body .acct-card',
    'body.auth-body .acct-rows',
    'body.pb-body .pb-card',
    'body.pb-body .pb-table',
    'body.admin-body .admin-card',
    'body.admin-body .admin-stats',
]) {
    ok(css.includes(family), `shared stylesheet does not cover ${family}`);
}

// 2. Every redesigned page loads the shared sheet last (just before </head>).
const phpPages = ['status/index.php', 'status/incident.php', 'account.php', 'pilot.php', 'docs.php', 'guide.php', 'admin.php'];
for (const file of phpPages) {
    const source = read(file);
    const headEnd = source.indexOf('</head>');
    const head = headEnd > 0 ? source.slice(0, headEnd) : '';
    const lastLink = head.lastIndexOf('<link');
    const lastScript = head.lastIndexOf('<script');
    const links = (head.match(/<link\b[^>]*>/g) || []).filter((tag) => /rel="stylesheet"/.test(tag));
    const sharedAt = links.findIndex((tag) => tag.includes(shared));
    const tail = links.slice(sharedAt + 1);
    const adminTailOk = file === 'admin.php' && sharedAt >= 0 && tail.length === 1 && tail[0].includes('style-admin.css');
    ok(sharedAt >= 0 && (sharedAt === links.length - 1 || adminTailOk),
        `${file} does not load ${shared} as its last stylesheet link`);
    ok(lastLink > lastScript, `${file} loads the shared stylesheet before another script`);;;;
}
ok(read('admin.php').includes('<body class="admin-body">'), 'admin.php body lacks the admin-body class');
ok(read('account.php').includes('id="account-export-data"') && read('account.php').includes('/api-profile-export.php'),
    'account.php has no profile export link');
ok(read('pilot.php').includes('style-pilot.css'), 'pilot.php lost its original stylesheet');

// 3. Error pages 403 / 404 / 429.
for (const code of ['403', '404', '429']) {
    const file = `${code}.html`;
    ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
    if (!fs.existsSync(path.join(root, file))) continue;
    const html = read(file);
    ok(html.includes(`/public/${shared}?v=10.0.0`), `${file} does not load the shared stylesheet`);
    ok(html.includes(`err-shell--${code}`) && html.includes(`Error ${code}`), `${file} lacks its error design block`);
    ok(!/<script/i.test(html), `${file} must stay script-free`);
    ok(!/https?:\/\//i.test(html.replace(/https:\/\/github\.com\/atasoftofficial\/atc24radar\//g, '')), `${file} links an external host`);
    ok(html.includes('href="/"') && html.includes('href="/status"'), `${file} lacks recovery links`);
}
const htaccess = read('.htaccess');
ok(htaccess.includes('ErrorDocument 404 /404.html') && htaccess.includes('ErrorDocument 403 /403.html') && htaccess.includes('ErrorDocument 429 /429.html'),
    '.htaccess does not wire the 403/404/429 error documents');
for (const code of ['403', '404', '429']) {
    ok(new RegExp(`<Files "${code}\\.html">[\\s\\S]*?script-src 'none'; style-src 'self'`).test(htaccess),
        `.htaccess has no strict CSP block for ${code}.html`);
}
ok(/9\.1\.5/.test(read('404.html')) && !/9\.1\.2\.1/.test(read('404.html')), '404.html lost the required cache-buster text');
ok(!/style-status\.css/.test(read('404.html')), '404.html still loads the old status-only look');

// 4. Transactional mail templates.
const mail = read('inc/radar-mail.php');
for (const fn of ['atasoft_radar_mail_button(', 'atasoft_radar_mail_meta(', 'atasoft_radar_mail_steps(', 'atasoft_radar_mail_shell(',
    'atasoft_radar_mail_send_otp(', 'atasoft_radar_mail_send_queue(', 'atasoft_radar_mail_send_atc(', 'atasoft_radar_mail_send_atc_lost(', 'atasoft_radar_mail_send_welcome(']) {
    ok(mail.includes('function ' + fn), `radar-mail lost ${fn}`);
}
ok(mail.includes('#060b14') && mail.includes('#0c1523') && mail.includes('#6f9bff') && !mail.includes('#d4af37'),
    'radar-mail templates still use the old gold palette');
ok(mail.includes('class="radar-card"') && mail.includes('class="radar-footer') && mail.includes('color-scheme" content="dark only"'),
    'radar-mail shell lost the email-safe dark layout');
const mailRun = spawnSync('php', ['-r', "require 'inc/radar-mail.php'; echo atasoft_radar_mail_shell('pre', atasoft_radar_mail_meta([['Seat','IRFD_TWR']]) . atasoft_radar_mail_button('Open','https://example.test'));"], { cwd: root, encoding: 'utf8' });
ok(mailRun.status === 0 && mailRun.stdout.includes('<!DOCTYPE html>') && mailRun.stdout.includes('#6f9bff') && mailRun.stdout.includes('IRFD_TWR'),
    'radar-mail shell does not render: ' + (mailRun.stderr || '').slice(0, 200));

// 5. Profile data export.
const exp = read('api-profile-export.php');
ok(exp.includes("atasoft_auth_require_method('GET')") && exp.includes('atasoft_auth_no_store()') &&
    exp.includes('atasoft_auth_require_api(false, false, true)'), 'api-profile-export.php lacks the owner auth guard');
ok(exp.includes("'format' => 'atasoft.atc24.profile.v1'") && exp.includes("'positions' => $positions") &&
    exp.includes('Content-Disposition: attachment'), 'api-profile-export.php does not build a downloadable export');
ok(exp.includes('Cache-Control: private, no-store') && exp.includes('X-Content-Type-Options: nosniff'),
    'api-profile-export.php lacks no-store/nosniff headers');
ok(exp.includes("in_array(\$text[0], ['=', '+', '-', '@'], true)"), 'api-profile-export.php CSV export lacks formula-injection guarding');
ok(exp.includes("'email_masked'") && !/'password'|'token'|'secret'|api_key|session_hash/i.test(exp),
    'api-profile-export.php may expose secret fields');
ok(exp.includes("filename=\"atc24-profile-' . \$userId . '.json\""), 'api-profile-export.php JSON filename is not user-bound');

// 6. PHP lint for every edited PHP file.
for (const file of ['api-profile-export.php', 'account.php', 'status/index.php', 'status/incident.php', 'docs.php', 'guide.php', 'pilot.php', 'admin.php', 'inc/radar-mail.php']) {
    const lint = spawnSync('php', ['-l', file], { cwd: root, encoding: 'utf8' });
    ok(lint.status === 0, `php -l failed for ${file}: ${(lint.stdout + lint.stderr).slice(0, 160)}`);
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} pages-redesign checks)`);
