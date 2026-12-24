import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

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
    check(`${file} uses the radar API shell`, page.includes('atasoft_api_header') && page.includes('style-api.css'));
    check(`${file} does not load the light public stylesheet`, !page.includes('style-public.css'));
    check(`${file} has the public footer`, page.includes('atasoft_public_footer'));
}

check('the API header has one owner', read('inc/public-shell.php').includes('function atasoft_api_header'));
check('the API header uses the radar logo', read('inc/public-shell.php').includes('src="/logo.png"'));

const htaccess = read('.htaccess');
check('the .php clean redirect block exempts the ATIS page',
    /RewriteRule \^\(\.\+\?\)\\\.php\$ \/\$1 \[R=301,L,QSA\]/.test(htaccess)
    && htaccess.includes('(admin|replay|atis|index)\\.php$'));
check('the ATIS clean URL maps to the real file', /RewriteRule \^atis\/\?\$ atis\.php/.test(htaccess));
const router = read('tools/dev-router.php');
check('the dev router serves the ATIS page directly',
    /'atis'\s*=>\s*'atis\.php'/.test(router) && /'atis\.php'\s*=>\s*'atis\.php'/.test(router));
check('the ATIS page itself sends no redirect',
    !/header\(\s*['"]Location|atasoft_auth_redirect\(/.test(atis));

const login = read('login.php');
check('login has one public card', login.includes('public-login__card') && login.includes('public-login__discord'));
check('login does not use the old scope markup', !login.includes('auth-radar-page'));
check('login drops the old auth stylesheets',
    !login.includes('style-auth.css') && !login.includes('style-gold.css') && !login.includes('style-login.css'));

check('login uses the dark radar console skin',
    login.includes('public/style-console.css') && !login.includes('public/style-public.css')
    && login.includes('console-body console-login') && login.includes("atasoft_console_header('login')"));
const frontPage = read('inc/public-landing.php');
check('the front page uses the same dark radar console skin',
    frontPage.includes('public/style-console.css') && frontPage.includes('console-body console-home')
    && frontPage.includes("atasoft_console_header('home')"));
check('the console header is one owner and carries the radar logo',
    read('inc/public-shell.php').includes('function atasoft_console_header')
    && read('inc/public-shell.php').includes('src="/logo.png'));
check('the console skin defines the radar palette',
    read('public/style-console.css').includes('--c-accent: #8b7dff') && read('public/style-console.css').includes('--c-bg: #060814'));
check('about credits AWDEV', read('about.php').includes('AWDEV'));
check('version is 10.0.0', read('inc/version.php').includes("'10.0.0'"));

// ATASOFT v8.7.7: the root is the public front page for a visitor without a
// session. The radar keeps its gate, and the front page carries the SEO tags.
const indexPage = read('index.php');
check('index serves the public landing to a visitor without a session',
    indexPage.includes("inc/public-landing.php") && indexPage.includes('atasoft_auth_current()'));
check('the radar page still keeps the auth gate',
    indexPage.includes('atasoft_auth_require_page()'));
const landing = read('inc/public-landing.php');
for (const tag of ['rel="canonical"', 'name="robots" content="index, follow', '<h1>Live ATC radar', 'application/ld+json']) {
    check(`the front page carries ${tag}`, landing.includes(tag));
}
const publicRobots = read('robots.txt');
check('robots.txt keeps the API portal crawlable', !/^Disallow: \/api\/$/m.test(publicRobots) && publicRobots.includes('Disallow: /api/v24/'));
check('robots.txt does not block the guide or the docs',
    !/^Disallow: \/(guide|docs|about|atis|pilot)$/m.test(publicRobots));
// The sitemap is generated from sitemap.php; reading the old static XML file
// would pass only until the generated route replaced it.
const sitemap = execFileSync(process.env.PHP_BIN || 'php', ['sitemap.php'], { cwd: root, encoding: 'utf8' });
for (const path of ['/', '/login', '/atis', '/pilot?airport=IRFD', '/pilot?airport=ITKO', '/guide', '/docs', '/api', '/api/docs', '/terms', '/privacy']) {
    const url = 'https://atc24radar.atasoft.xyz' + path;
    check(`sitemap lists ${path}`, sitemap.includes(`<loc>${url}</loc>`));
}
check('the sitemap names no non-canonical /pilot URL', !sitemap.includes('<loc>https://atc24radar.atasoft.xyz/pilot</loc>'));

if (failed) {
    console.error(`\nFAILED ${failed} check(s)`);
    process.exit(1);
}
console.log('\nPASS - public access and API shell checks');
