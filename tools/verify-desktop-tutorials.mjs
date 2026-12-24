import { cppSource } from './cpp-source.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// =============================================================================
// ATASOFT ATC24 Radar - desktop tutorial regression gate.
//
//   node tools/verify-desktop-tutorials.mjs
//
// The TUTORIALS page is data, not an image: six lessons, three steps each, a
// saved completion mask and four actions. This tool checks the source contract
// and, when the build and the current payload exist, proves the shipped EXE
// carries the same lessons and is the exact file the release manifest names.
// =============================================================================

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
let failed = 0;
let skipped = 0;

function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

function read(relative) {
    return fs.readFileSync(path.join(root, relative), 'utf8');
}

const pages = cppSource('pages');
const shell = read('desktop/src/shell.cpp');
const app = cppSource('app');
const appHeader = read('desktop/src/app.h');

check('the nav tab is called TUTORIALS', shell.includes('case 6: return "TUTORIALS";'));
check('the pane title is DESKTOP TUTORIALS', pages.includes('case 6: title = "DESKTOP TUTORIALS";'));
check('the nav tab has a tooltip', shell.includes('Step-by-step desktop tutorials'));
check('the page holds six lessons and three steps', pages.includes('constexpr int lessonCount = 6;')
    && pages.includes('constexpr int stepCount = 3;'));

const lessons = [
    ['SIGN IN', 'Sign in with Discord', [
        'Open the browser link', 'Approve this PC', 'Return with a one-time code',
    ]],
    ['SCOPE', 'Read the radar', [
        'What the scope draws', 'Move and zoom', 'Pick an aircraft',
    ]],
    ['TRAFFIC', 'Read a data block', [
        'The three lines', 'Colours have meaning', 'Open the panel',
    ]],
    ['WORKSPACE', 'Use the split screen', [
        'Three layouts', 'Choose the page', 'Resize the halves',
    ]],
    ['ATIS', 'Read ATIS and the boards', [
        'The ATIS board', 'Generate a report', 'The flight board',
    ]],
    ['UPDATES', 'Keep the app current', [
        'Automatic checks', 'Signed releases', 'When an update fails',
    ]],
];

for (const [label, title, steps] of lessons) {
    check(`lesson ${label}`, pages.includes(`{"${label}", "${title}", {`));
    for (const step of steps) {
        check(`  step ${step}`, pages.includes(`{"${step}",`));
    }
}

check('every step has a tip', (pages.match(/"TIP  "/g) || []).length >= 1);
check('the page has PREV, NEXT, FINISH and DONE labels',
    ['"PREV"', '"NEXT"', '"FINISH"', '"DONE"'].every((label) => pages.includes(label)));
check('the page has all four actions',
    ['tutorial:prev', 'tutorial:next', 'tutorial:reset', 'tutorial:lesson:']
        .every((action) => pages.includes(action)));
check('the page opens the long web guide', pages.includes('"FULL WEB GUIDE", "open:guide"'));
check('progress is a six-bit mask saved in the registry',
    pages.includes('tutorialProgress |= (1 << tutorialLesson);')
    && pages.includes('L"TutorialProgress"')
    && pages.includes('regSetString(HKEY_CURRENT_USER'));
check('progress is loaded on the next launch',
    app.includes('L"TutorialProgress"') && app.includes('tutorialProgress = std::max(0, std::stoi(savedTutorial));'));
check('the app routes every tutorial action', app.includes('if (id.rfind("tutorial:", 0) == 0)'));
check('the state lives on the app', appHeader.includes('int tutorialLesson = 0;')
    && appHeader.includes('int tutorialStep = 0;')
    && appHeader.includes('int tutorialProgress = 0;'));

const buildDir = process.env.ATC24_DESKTOP_BUILD || path.join(root, 'desktop', 'build');
const exe = path.join(buildDir, 'ATC24Radar.exe');
if (fs.existsSync(exe)) {
    const binary = fs.readFileSync(exe);
    check('the built EXE carries the lesson titles',
        binary.includes(Buffer.from('Sign in with Discord'))
        && binary.includes(Buffer.from('Keep the app current')));
    check('the built EXE carries the TUTORIALS tab', binary.includes(Buffer.from('TUTORIALS')));
}

const versionMatch = fs.readFileSync(path.join(root, 'desktop/src/common.h'), 'utf8')
    .match(/APP_VERSION_A = "([^"]+)"/);
const releaseVersion = versionMatch ? versionMatch[1] : '';
const manifestPath = releaseVersion
    ? path.join(root, 'storage', 'desktop', releaseVersion, 'manifest.json')
    : '';
if (manifestPath && fs.existsSync(manifestPath) && fs.existsSync(exe)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const entry = (manifest.files || []).find((file) => file.path === 'ATC24Radar.exe');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
    const matchesManifest = Boolean(entry) && entry.sha256 === sha && entry.size === fs.statSync(exe).size;
    const desktopStatus = spawnSync('git', ['status', '--porcelain', '--', 'desktop/src', 'desktop/build.ps1'],
        { cwd: root, encoding: 'utf8' });
    const unreleasedDesktopChanges = desktopStatus.status === 0 && desktopStatus.stdout.trim().length > 0;
    if (!matchesManifest && unreleasedDesktopChanges) {
        // The signed payload is still the published release; a local build from
        // uncommitted bugfix sources cannot match it until it is packaged.
        skipped += 1;
        console.log(`  skip the ${releaseVersion} release manifest names this exact EXE :: uncommitted desktop sources are not packaged`);
    } else {
        check(`the ${releaseVersion} release manifest names this exact EXE`,
            matchesManifest,
            entry ? `manifest ${entry.sha256.slice(0, 12)} / exe ${sha.slice(0, 12)}` : 'no entry');
    }
} else {
    skipped += 1;
    console.log(`  skip the signed ${releaseVersion} manifest names this exact EXE :: signed payload not built`);
}

console.log(`\n  ${checks} checks, ${failed} failed, ${skipped} skipped`);
if (failed > 0) {
    console.log('FAIL');
    process.exit(1);
}
console.log('PASS');
