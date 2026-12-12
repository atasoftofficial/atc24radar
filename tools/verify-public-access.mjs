import fs from 'node:fs';

// Source-level guard: the reference pages stay public, the ATIS JSON stays
// authenticated, and the public shell is used by every redesigned surface.
const root = process.cwd();
const read = (file) => fs.readFileSync(`${root}/${file}`, 'utf8');
let failed = 0;

function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` :: ${detail}` : ''}`);
    if (!ok) ++failed;
}

for (const file of ['about.php', 'docs.php', 'guide.php']) {
    const page = read(file);
    check(`${file} has no page guard`, !page.includes('auth/page-guard.php'));
    check(`${file} uses the public shell`, page.includes('inc/public-shell.php') && page.includes('atasoft_public_header'));
    check(`${file} uses the public footer`, page.includes('atasoft_public_footer'));
    check(`${file} loads the public stylesheet`, page.includes('style-public.css'));
}

const atis = read('atis.php');
check('ATIS HTML is public', !atis.includes('atasoft_auth_require_page'));
check('ATIS JSON keeps the API auth', atis.includes('atasoft_auth_require_api'));
check('ATIS HTML loads the public shell', atis.includes("atasoft_public_header('atis')"));
check('ATIS no longer carries the update guard on HTML', !atis.includes('update-guard.php'));

for (const file of ['api/index.php', 'api/docs/index.php', 'api/views/layout.php']) {
    const page = read(file);
    check(`${file} uses the public API shell`, page.includes('atasoft_public_header') && page.includes('style-public.css'));
    check(`${file} uses the shared API subnav`, page.includes('atasoft_public_api_nav'));
    check(`${file} has the public footer`, page.includes('atasoft_public_footer'));
}

check('the API subnav has one owner', read('inc/public-shell.php').includes('function atasoft_public_api_nav'));

const login = read('login.php');
check('login has one public card', login.includes('public-login__card') && login.includes('public-login__discord'));
check('login does not use the old scope markup', !login.includes('auth-radar-page'));
check('login drops the old auth stylesheets',
    !login.includes('style-auth.css') && !login.includes('style-gold.css') && !login.includes('style-login.css'));

check('about credits AWDEV', read('about.php').includes('AWDEV'));
check('version is 8.7.3.2', read('inc/version.php').includes("'8.7.3.2'"));

if (failed) {
    console.error(`\nFAILED ${failed} check(s)`);
    process.exit(1);
}
console.log('\nPASS - public access and API shell checks');
