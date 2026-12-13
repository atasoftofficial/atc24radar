// ATASOFT: tests for the sound log - the "Sounds" panel in the right-hand side
// panel.
//
// The report was "I keep hearing sounds and I do not know what they mean; a new
// controller certainly will not - every sound needs a sentence in the right
// panel". Two things can go wrong with that, and neither is visible until a
// controller is already confused:
//
//   - a tone ships without an explanation, so the panel claims to be complete
//     while one of the noises on the scope is missing from it (check 2),
//   - the panel is a snapshot of the cards, so the sound that played while the
//     panel was closed leaves nothing behind (checks 3 and 4: the record lives in
//     the store, not the DOM).
//
// The store and the renderer are plain modules, so all of it runs in Node with a
// stub document (the same trick tools/verify-scope-alerts.mjs uses).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const logSrc = readFileSync(join(root, 'src', 'soundLog.js'), 'utf8');
const scopeSrc = readFileSync(join(root, 'src', 'scopeAlerts.js'), 'utf8').replace(/\r/g, '');
const mainSrc = readFileSync(join(root, 'src', 'main.js'), 'utf8').replace(/\r/g, '');
const indexSrc = readFileSync(join(root, 'index.php'), 'utf8').replace(/\r/g, '');
const cssSrc = readFileSync(join(root, 'public', 'style.css'), 'utf8').replace(/\r/g, '');

const { createSoundLog, renderSoundLogPanel, describeSound, legendFor, SOUND_LEGEND } =
    await import('data:text/javascript;base64,' + Buffer.from(logSrc, 'utf8').toString('base64'));

const failures = [];
let checks = 0;
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// ---------------------------------------------------------------------------
// 1. The legend is data a reader can actually use
// ---------------------------------------------------------------------------
{
    ok(SOUND_LEGEND.length >= 6, 'the legend is too short to cover the scope\'s sounds');
    const kinds = new Set();
    for (const item of SOUND_LEGEND) {
        ok(typeof item.kind === 'string' && item.kind, 'a legend entry has no kind');
        ok(!kinds.has(item.kind), `the legend lists "${item.kind}" twice`);
        kinds.add(item.kind);
        ok(item.name && item.sound && item.meaning,
            `the legend entry for "${item.kind}" is missing its name, its sound or what it means`);
        ok(item.meaning.length > 20,
            `the legend entry for "${item.kind}" does not actually explain anything`);
    }
    ok(legendFor('atis') && legendFor('atis').kind === 'atis', 'legendFor() cannot find ATIS');
    ok(legendFor('nope') === null, 'legendFor() invented an entry for a kind that does not exist');
    ok(describeSound('nope').length > 0, 'describeSound() returned nothing for an unknown kind');
    // One short sentence per kind, for a log row that has no detail of its own.
    ok(describeSound('enter') === 'Aircraft entered your airspace.',
        'a sound with no detail of its own does not fall back to a plain sentence');
    ok(describeSound('enter') !== describeSound('exit'),
        'entry and exit share a fallback sentence');
}

// ---------------------------------------------------------------------------
// 2. Every tone the scope defines has an explanation
// ---------------------------------------------------------------------------
{
    const block = scopeSrc.match(/const CHIME_SPECS = \{([\s\S]*?)\n\};/);
    ok(!!block, 'CHIME_SPECS is no longer a literal in scopeAlerts.js');
    const chimeKinds = [...(block ? block[1] : '').matchAll(/^\s{4}([a-z]+):\s*\{/gm)].map(m => m[1]);
    ok(chimeKinds.length >= 5, `the chime list does not look right (${chimeKinds.join(', ')})`);
    for (const kind of chimeKinds) {
        ok(legendFor(kind) !== null, `the scope plays "${kind}" but the Sounds panel does not explain it`);
    }
    // The emergency siren is not a chime; it has its own entry and its own log.
    ok(legendFor('siren') !== null, 'the aircraft-emergency siren has no legend entry');
}

// ---------------------------------------------------------------------------
// 3. The store: newest first, bounded, and it outlives the DOM
// ---------------------------------------------------------------------------
{
    const store = createSoundLog({ max: 3 });
    ok(store.size() === 0, 'a new sound log is not empty');

    store.log('atis', 'ATIS IRFD now information M', 1000);
    store.log('enter', 'BAW41H entered IRFD airspace', 2000);
    const rows = store.entries();
    ok(rows.length === 2, 'the log did not keep both sounds');
    ok(rows[0].text === 'BAW41H entered IRFD airspace', 'the newest sound is not first');
    ok(rows[0].at === 2000, 'the entry did not keep its timestamp');
    ok(rows[1].kind === 'atis', 'an entry lost its kind (the panel cannot label it)');

    // No detail: the legend's own sentence stands in, so an entry is never blank.
    const generic = store.log('exit');
    ok(generic.text === describeSound('exit'), 'an entry with no detail came out blank or unlabelled');

    // Bounded: the oldest fall off.
    store.log('traffic', 'AAL1 / BAW2 - 2.1 NM apart', 3000);
    store.log('siren', 'AFR123 declared an emergency', 4000);
    ok(store.size() === 3, `the log is not bounded (${store.size()} entries)`);
    ok(!store.entries().some(row => row.text.includes('BAW41H')), 'an old entry was kept past the limit');
    ok(store.entries()[0].text.includes('AFR123'), 'the bounded log lost its newest entry');

    // entries() is a copy: a caller cannot corrupt the record.
    store.entries().push({ kind: 'x', text: 'nope', at: 0 });
    ok(store.size() === 3, 'entries() handed out the live array');

    // Subscribers see every change, and stop when they say so.
    const seen = [];
    const unsubscribe = store.subscribe(list => seen.push(list.length));
    store.log('atis', 'again', 5000);
    ok(seen.length === 1, 'a subscriber was not told about a new sound');
    unsubscribe();
    store.log('atis', 'and again', 6000);
    ok(seen.length === 1, 'an unsubscribed listener was still called');

    store.clear();
    ok(store.size() === 0, 'clear() left entries behind');
    ok(seen.length === 1, 'clear() notified a listener that had unsubscribed');
}

// ---------------------------------------------------------------------------
// 4. The panel: legend, live log, text only
// ---------------------------------------------------------------------------
{
    const makeStub = () => {
        const doc = {
            createElement(tag) {
                const el = {
                    tagName: tag, className: '', children: [], attributes: {}, listeners: {}, style: {},
                    classList: { add(c) { el.className = `${el.className} ${c}`.trim(); } },
                    setAttribute(k, v) { el.attributes[k] = v; },
                    appendChild(child) { el.children.push(child); child.parentNode = el; return child; },
                    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
                    click() { for (const fn of el.listeners.click || []) fn(); },
                };
                // Setting textContent to '' empties the node, like the real thing -
                // the renderer repaints the list that way.
                let text = '';
                Object.defineProperty(el, 'textContent', {
                    get() { return text; },
                    set(value) {
                        text = String(value);
                        if (text === '') el.children.length = 0;
                    },
                });
                return el;
            },
        };
        const container = doc.createElement('div');
        container.ownerDocument = doc;
        return { doc, container };
    };

    const { container } = makeStub();
    const store = createSoundLog();
    const dispose = renderSoundLogPanel(container, store);

    const panel = container.children[0];
    ok(!!panel, 'the panel was not added to the side window');
    ok(String(panel.className).includes('sound-log'), 'the panel does not carry the .sound-log class');

    const title = panel.children[0];
    ok(/sounds/i.test(title.textContent), 'the panel has no title');

    const legend = panel.children.find(child => String(child.className).includes('sound-log__legend'));
    ok(!!legend, 'the panel has no legend');
    ok(legend.children.length === SOUND_LEGEND.length,
        `the panel lists ${legend.children.length} sounds but the legend has ${SOUND_LEGEND.length}`);

    const list = panel.children.find(child => String(child.className).includes('sound-log__list'));
    ok(!!list, 'the panel has no log list');
    ok(list.children.length === 0, 'the log list starts with rows in it');

    // A sound that plays while the panel is open appears immediately, newest first.
    store.log('atis', 'ATIS IRFD now information M', 1000);
    ok(list.children.length === 1, 'a new sound did not reach the open panel');
    store.log('enter', 'BAW41H entered IRFD airspace', 2000);
    const firstRow = list.children[0];
    ok(firstRow.children.length === 3, 'a log row is not time + name + text');
    ok(firstRow.children[1].textContent === 'Airspace entry', 'a log row is not labelled with its sound name');
    ok(firstRow.children[2].textContent === 'BAW41H entered IRFD airspace', 'a log row does not carry the event text');
    ok(/^\d\d:\d\d:\d\d$/.test(firstRow.children[0].textContent), 'a log row has no readable time');

    // A sound that played while the panel was CLOSED is not lost: it is in the
    // store, and a freshly opened panel shows it.
    dispose();
    store.log('siren', 'AFR123 declared an emergency', 3000);
    const reopened = makeStub();
    renderSoundLogPanel(reopened.container, store);
    const reopenedList = reopened.container.children[0].children.find(child => String(child.className).includes('sound-log__list'));
    ok(reopenedList.children.length === 3, 'a sound logged while the panel was closed was lost');
    ok(reopenedList.children[0].children[2].textContent.includes('AFR123'), 'the reopened panel is not newest-first');

    // The clear button empties the record (and the list).
    const clearButton = reopened.container.children[0].children.find(child => String(child.className).includes('sound-log__clear'));
    ok(!!clearButton, 'the panel has no Clear button');
    clearButton.click();
    ok(store.size() === 0, 'Clear did not empty the log');
    ok(reopenedList.children.length === 0, 'Clear left rows in the panel');
}

// ---------------------------------------------------------------------------
// 5. Wiring: the scope logs what it plays, and the panel is reachable
// ---------------------------------------------------------------------------
{
    ok(/export function setChimeListener/.test(scopeSrc), 'scopeAlerts.js cannot be observed (no setChimeListener)');
    ok(/chimeListener\(kind,/.test(scopeSrc), 'the chime listener is never called');
    ok(/export function playScopeChime\(kind, detail\)/.test(scopeSrc),
        'playScopeChime() does not accept the detail that explains the sound');

    ok(/setChimeListener\(/.test(mainSrc), 'main.js never registers the sound log');
    ok(/createSoundLog\(\)/.test(mainSrc), 'main.js never creates the sound log');
    ok(/renderSoundLogPanel\(/.test(mainSrc), 'main.js never renders the Sounds panel');
    ok(/id == 'soundlog-button'/.test(mainSrc), 'the Sounds button has no handler');
    ok(indexSrc.includes('id="soundlog-button"'), 'index.php has no Sounds button');
    ok((indexSrc.match(/id="soundlog-button"/g) || []).length >= 2,
        'only one of the two side windows has a Sounds button');

    // Every chime in the scope carries its own sentence - a bare playScopeChime('atis')
    // would log the generic line and lose the airport and the letter.
    // Chimes are played either directly (claim / lost, each with its own
    // sentence) or through announceEvent(), which passes "title: detail" for
    // every alert it raises - so the count is small on purpose, but every call
    // must still carry the explanation.
    const mainChimes = [...mainSrc.matchAll(/playScopeChime\(([^)]*)\)/g)];
    ok(mainChimes.length >= 2, `main.js plays ${mainChimes.length} chimes - that does not look right`);
    for (const match of mainChimes) {
        ok(match[1].includes(','), `playScopeChime(${match[1]}) has no explanation for the log`);
    }
    ok(/function announceEvent\([\s\S]{0,1400}?playScopeChime\(tone, `\$\{title\}: \$\{detail\}`\)/.test(mainSrc),
        'announceEvent() plays a tone without the sentence that explains it');

    // The siren is logged where it is played, and only when it really played.
    ok(/playEmergencySiren\(\)\)/.test(mainSrc) && /soundLog\.log\('siren'/.test(mainSrc),
        'the emergency siren is played without writing what it meant');

    cssSrc.split('\n').length; // (keeps the file read, no assertion on length)
    ok(cssSrc.includes('.sound-log'), 'style.css has no .sound-log rule');
    ok(cssSrc.includes('.sound-log__row--siren'), 'the log has no colour for the emergency siren');

    // Text only: nothing from the feed can become markup in the panel.
    ok(!/\.innerHTML\s*=/.test(logSrc), 'soundLog.js assigns innerHTML');
}

// ---------------------------------------------------------------------------
// Every tone also puts a CARD on the screen
//
// The log answers "what did that noise mean?" after the fact; the card answers
// it while it matters. The traffic nudge ("dit dit") and the emergency siren
// used to play with no card at all - the reported "a sound plays and nothing
// appears on the right". A tone may either have its own richer card at the call
// site (claimed kinds) or be announced from the chime listener; what must not
// happen is a tone that has neither.
// ---------------------------------------------------------------------------
{
    const specs = scopeSrc.match(/const CHIME_SPECS = \{([\s\S]*?)\n\};/);
    ok(!!specs, 'CHIME_SPECS is no longer a literal in scopeAlerts.js');
    const chimeKinds = [...(specs ? specs[1] : '').matchAll(/(\w+):\s*\{\s*tones:/g)].map(m => m[1]);
    ok(chimeKinds.length >= 5, `CHIME_SPECS yielded ${chimeKinds.length} tones - that does not look right`);

    const titleBlock = mainSrc.match(/const SOUND_CARD_TITLES = \{([\s\S]*?)\n\};/);
    ok(!!titleBlock, 'main.js has no SOUND_CARD_TITLES (a tone with no card has nowhere to get a title)');
    const cardTitled = [...(titleBlock ? titleBlock[1] : '').matchAll(/(\w+):\s*'/g)].map(m => m[1]);

    const ownCardBlock = mainSrc.match(/const SOUND_KINDS_WITH_OWN_CARD = new Set\(\[([^\]]*)\]\)/);
    ok(!!ownCardBlock, 'main.js does not say which tones already have their own card');
    const ownCard = [...(ownCardBlock ? ownCardBlock[1] : '').matchAll(/'([a-z]+)'/g)].map(m => m[1]);

    for (const kind of chimeKinds) {
        ok(cardTitled.includes(kind) || ownCard.includes(kind),
            `the '${kind}' tone plays with no notification card`);
    }
    // ...and the two that were silent are the ones announced from the listener.
    ok(cardTitled.includes('traffic'), 'the traffic nudge still has no card');
    ok(/if \(!SOUND_KINDS_WITH_OWN_CARD\.has\(kind\)\) showSoundCard\(kind, detail\)/.test(mainSrc),
        'the chime listener only logs - it does not put a card on the screen');

    // The siren does not go through playScopeChime, so it is announced where it
    // is played.
    ok(/showSoundCard\('siren'/.test(mainSrc), 'the emergency siren plays with no card');

    ok(cssSrc.includes('.scope-toast--traffic'), 'style.css has no rule for the traffic card');
    ok(cssSrc.includes('.scope-toast--siren'), 'style.css has no rule for the siren card');

    // The traffic card names the other aircraft, how far away and WHERE.
    ok(/nudgeTraffic\(key, `\$\{name2\} at \$\{conflict\.clockA\} o'clock of \$\{name1\}/.test(
            readFileSync(join(root, 'src', 'emergency.js'), 'utf8').replace(/\r/g, '')),
        'the traffic card does not say where the conflict is');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} checks)`);
