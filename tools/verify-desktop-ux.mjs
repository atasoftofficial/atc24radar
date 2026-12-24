import { cppSource } from './cpp-source.mjs';
import fs from 'node:fs';

const root = process.cwd();
const read = (path) => fs.readFileSync(`${root}/${path}`, 'utf8');
const count = (text, needle) => text.split(needle).length - 1;
// Turn 24: loadUiPrefs (page restore rules) moved to app_prefs.cpp; read both
// files so the page-restore checks survive the module split.
const app = cppSource('app') + '\n' + read('desktop/src/app_prefs.cpp');
const header = read('desktop/src/app.h');
const commonHeader = read('desktop/src/common.h');
const shell = read('desktop/src/shell.cpp');
const pages = cppSource('pages');
const radar = cppSource('radar');
const extrasSource = read('desktop/src/extras.cpp');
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
check('ATIS no-match offers CLEAR', pages.includes('No published ATIS for an airport code starting with ') && pages.includes('"atis:clear"'));
check('normal sign-out has context', shell.includes('Your workspace is still here. Sign in with the same account to continue.'));
check('new release fallback text is present', shell.includes('API-first 1-second feed and a live SSE stream'));
check('PAGE mode has a RADAR button', pages.includes('"nav:mode:radar"'));
check('colour-safe covers every VFR tag', radar.includes('const bool vfr = upper(ac.rules) == "VFR";'));
check('web ATIS card geometry reaches the ATIS board (turn 25)', pages.includes('const float atisCardW = std::min(445.3f, body.w);') && pages.includes('m.headH = rows * 19.9f + (rows - 1) * 6.0f;') && pages.includes('m.preH = 20.0f + (float)atisVerbatimLines(report).size() * 18.0f;'));
check('theme default note matches the code', theme.includes("DEFAULT_RADAR_MODE = 'transparent'") && theme.includes('Transparent - radar black - by default') && !theme.includes('Gold transparent by default'));
check('ATC Desk is a real page in the shell, the title and the renderer',
  shell.includes('tab("DESK"') && shell.includes('case 21: return "ATC DESK";') &&
  pages.includes('case 21: title = "ATC DESK";') && pages.includes('drawSectorDesk(body)') &&
  header.includes('void drawSectorDesk(Rect rect);'));
check('ATC Desk shows flow, sequence, detail and alerts',
  extrasSource.includes('SectorFlow sectorFlow') && extrasSource.includes('EXPECTED IN') &&
  extrasSource.includes('EXPECTED OUT') && extrasSource.includes('ARRIVALS AND DEPARTURES') &&
  extrasSource.includes('SELECTED FLIGHT') && extrasSource.includes('TAXIWAY'));
check('the sector brief copies to the clipboard',
  extrasSource.includes('if (id == "desk:copy")') && extrasSource.includes('sectorBriefText(') &&
  extrasSource.includes('Sector brief copied to the clipboard.'));
check('the ground layout page and clean radar chart are both wired in',
  header.includes('void drawGroundLayout(Rect rect);') &&
  header.includes('float layoutViewW = 0.0f, layoutViewH = 0.0f;') &&
  header.includes('bool showGroundChart = true;') &&
  pages.includes('case 22: title = "GROUND VIEW";') &&
  pages.includes('App::drawGroundLayout(Rect body)') &&
  pages.includes('findAirportLayout(airport)') &&
  pages.includes('browser.groundPageActive()') && pages.includes('browser.navigateGroundUrl(chartUrl)') &&
  shell.includes('case 22: return "GROUND";') &&
  !header.includes('bool showTaxiways = true;') &&
  !pages.includes('settings:taxiways') &&
  radar.includes('ground_chart_data.h') && radar.includes('ground_chart_labels.h') &&
  radar.includes('drawGroundCharts'));
check('the Windows chart page has search and plate types',
  extrasSource.includes('field:chartsearch') && extrasSource.includes('kindOf') &&
  extrasSource.includes('GROUND.SVG'));
check('the Suggested preset is 9.1.2.1 with traffic on and 20%',
  commonHeader.includes('SUGGESTED_AUTO_VERSION = L"9.1.2.1"') &&
  /notifyTraffic = true;[\s\S]{0,400}masterVolume = 20;/.test(app));
check('release notes describe the updater recovery',
  updates.includes('retries the same HTTPS request without a proxy')
  && updates.includes('Windows zip can install from its own signed manifest'));

if (failed) {
  console.error(`\nFAILED ${failed} check(s)`);
  process.exit(1);
}
console.log(`\nPASS - 28 UX source checks`);
