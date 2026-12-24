// Design-system gate: one token file, linked by every screen, one font family,
// fixed heading hierarchy (h1 800, h2 700, body 400).
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let checks = 0; const failures = [];
const ok = (c, m) => { checks++; if (!c) failures.push(m); };
const tokens = read('public/style-v10-pages.css');
for (const token of ['--v10-color-bg', '--v10-color-surface', '--v10-color-surface-2', '--v10-color-accent', '--v10-color-gold', '--v10-color-text', '--v10-font-ui', '--v10-space-4', '--v10-radius-lg', '--v10-shadow-card', '--v10-border']) {
    ok(tokens.includes(token + ':'), 'token missing: ' + token);
}
ok(tokens.includes('"Segoe UI"'), 'token font family is not Segoe UI');
ok(tokens.includes('--v10-weight-h1: 800') && tokens.includes('--v10-weight-h2: 700') && tokens.includes('--v10-weight-body: 400'), 'heading weights are not 800/700/400');
ok(tokens.includes('font-weight: var(--v10-weight-h1)') && tokens.includes('font-weight: var(--v10-weight-h2)'), 'h1/h2 do not use the weight tokens');
ok(tokens.includes(':focus-visible') && tokens.includes(':hover'), 'focus/hover states missing');
const pages = ['index.php', 'status/index.php', 'account.php', 'docs.php', 'guide.php', 'admin.php', 'pilot.php', 'replay.php', '403.html', '404.html', '429.html'];
for (const page of pages) {
    ok(fs.existsSync(path.join(root, page)), 'page missing: ' + page);
    if (fs.existsSync(path.join(root, page))) {
        ok(read(page).includes('style-v10-pages.css') || (page === 'replay.php' && read(page).includes('index.php')) || (page === 'replay.php' && read(page).includes("require __DIR__ . '/index.php'")), 'page does not load design tokens: ' + page);
    }
}
const css = tokens;
ok(!fs.existsSync(path.join(root, 'public/v10-tokens.css')), 'tokens overlay file must not exist');
if (failures.length) { console.log(`FAIL (${failures.length}) of ${checks}\n`); for (const f of failures) console.log('  - ' + f); process.exit(1); }
console.log(`PASS (${checks} design-system checks)`);
