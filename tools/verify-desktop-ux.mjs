import fs from 'node:fs';

const root = process.cwd();
const read = (path) => fs.readFileSync(`${root}/${path}`, 'utf8');
const count = (text, needle) => text.split(needle).length - 1;
const app = read('desktop/src/app.cpp');
const header = read('desktop/src/app.h');
const shell = read('desktop/src/shell.cpp');
const pages = read('desktop/src/pages.cpp');
const radar = read('desktop/src/radar.cpp');
const theme = read('src/radarTheme.js');
const release = read('tools/build-desktop-release.php');
const updates = read('inc/updates.php');

let failed = 0;
function check(label, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) ++failed;
}

check('card state fields exist', [
  'bool uxCardShown = false;',
  'bool introSuppressed = false;',
  'bool resumeDismissed = false;',
  'bool soundMuted = false;',
].every((field) => header.includes(field)));

check('whats-new and theme markers are read', app.includes('L"UxWhatsNewSeen"') && app.includes('L"UxThemeOfferSeen"'));
check('markers are written only twice each', count(app, 'L"UxWhatsNewSeen"') === 3 && count(app, 'L"UxThemeOfferSeen"') === 3);
check('startup does not mark the cards seen', !app.includes('if (seen.empty()) regSetString'));
check('one card per launch is set when drawn', shell.includes('uxCardShown = true;') && count(shell, 'uxCardShown') >= 2);
check('existing installs skip the intro card', shell.includes('!introSuppressed'));
check('whats-new is offered before the theme', shell.indexOf('Card::WhatsNew;') >= 0 && shell.indexOf('else if (whatsNewPending) card = Card::WhatsNew;') < shell.indexOf('else if (themeOfferPending) card = Card::Theme;'));
check('BROWSER page 15 is restorable', app.includes('if (resumePage == 10) resumePage = 0;') && !app.includes('resumePage == 10 || resumePage == 15) resumePage = 0;'));
check('resume opens the saved page', app.includes('page = resumePage;'));
check('resume dismissal is persisted', /if \(id == "resume:dismiss"\)[\s\S]{0,120}saveUiPrefs\(\)/.test(app));
check('PAGE to RADAR clears focus and airport menu', /if \(id == "nav:mode:radar"\)[^\n]*focusField = 0;[^\n]*airportMenu = false;/.test(app));
check('signed-out search and help are blocked', count(app, 'if (!snapshot()->signedIn) return;') >= 2);
check('mute stops queued speech', app.includes('g_voiceQueue.clear();') && app.includes('New alerts are muted.'));
check('mute gates voice and chimes', app.includes('if (soundMuted) return;') && app.includes('if (soundMuted && !force) return;'));
check('ATIS no-match offers CLEAR', pages.includes('No ATIS report matches this search.') && pages.includes('"atis:clear"'));
check('normal sign-out has context', shell.includes('Your workspace is still here. Sign in with the same account to continue.'));
check('new release fallback text is present', shell.includes('First-run card, Ctrl+K search and keyboard help'));
check('PAGE mode has a RADAR button', pages.includes('"nav:mode:radar"'));
check('colour-safe covers every VFR tag', radar.includes('const bool vfr = upper(ac.rules) == "VFR";'));
check('compact tables reach ATIS', pages.includes('const float atisCardH = compactRows ? 92.0f : 108.0f;'));
check('theme default note matches the code', theme.includes("DEFAULT_RADAR_MODE = 'transparent'") && theme.includes('Transparent - radar black - by default') && !theme.includes('Gold transparent by default'));
check('release notes describe the updater recovery',
  updates.includes('retries the same HTTPS request without a proxy')
  && updates.includes('Windows zip can install from its own signed manifest'));

if (failed) {
  console.error(`\nFAILED ${failed} check(s)`);
  process.exit(1);
}
console.log(`\nPASS - 22 UX source checks`);
