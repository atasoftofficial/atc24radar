import { radarSourceText } from './radarSource.mjs';
// ATASOFT v10.0.0 - notepad overlay behaviour checks (Node vm, fake DOM).
// Verifies: open/close, character+line count, autosave draft and restore,
// Ctrl+S save, Clear, Copy, Download, Tab indent, and index/main wiring.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/notepad.js'), 'utf8');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function makeClassList() {
    const set = new Set();
    return {
        add: (name) => set.add(name),
        remove: (name) => set.delete(name),
        contains: (name) => set.has(name),
        toggle: (name, force) => {
            const next = force === undefined ? !set.has(name) : !!force;
            if (next) set.add(name); else set.delete(name);
            return next;
        },
    };
}
function makeElement(id) {
    const listeners = {};
    return {
        id, style: {}, value: '', textContent: '', selectionStart: 0, selectionEnd: 0,
        classList: makeClassList(),
        addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
        dispatch: (type, event = {}) => { for (const fn of listeners[type] || []) fn(event); },
        focus() {}, select() {}, remove() {}, appendChild() {}, click() {},
        setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
        querySelector: () => null,
    };
}

// Load the module with a minimal export shim (strip the DOM bootstrap).
const context = { globalThis: {}, console, Date, Number, String, setTimeout, clearTimeout, Blob, URL };
vm.createContext(context);
const plain = source
    .replace(/export const NOTEPAD_KEY = '([^']+)';/, 'const NOTEPAD_KEY = "$1";')
    .replace(/export function/g, 'function')
    .replace(/if \(typeof document !== 'undefined'[\s\S]*$/, '') +
    '\nglobalThis.NOTEPAD_KEY = NOTEPAD_KEY; globalThis.notepadStats = notepadStats; globalThis.notepadFilename = notepadFilename; globalThis.initNotepad = initNotepad;';
vm.runInContext(plain, context);
const { notepadStats, notepadFilename, initNotepad, NOTEPAD_KEY } = context.globalThis;

// 1. Pure helpers.
ok(NOTEPAD_KEY === 'atc24.notepad.v10', 'storage key changed');
const stats = notepadStats('IRFD TOWER\nRunway 25L\nQNH 0998');
ok(stats.chars === 30 && stats.lines === 3 && stats.words === 6, 'notepadStats wrong: ' + JSON.stringify(stats));
ok(notepadStats('').lines === 0 && notepadStats('').words === 0, 'empty stats must be zero');
const fileName = notepadFilename(new Date(2026, 11, 21, 5, 7));
ok(fileName === 'atc24-notepad-20261221-0507.txt', 'filename pattern wrong: ' + fileName);

// 2. Fake DOM.
const ids = {};
for (const id of ['notepad-overlay', 'notepad-icon', 'notepad-input', 'notepad-count', 'notepad-status',
    'notepad-copy', 'notepad-download', 'notepad-clear', 'airport-dropdown']) {
    ids[id] = makeElement(id);
}
ids['airport-dropdown'].value = 'IRFD';
ids['notepad-overlay'].querySelector = () => makeElement('close');
let copied = '';
let downloaded = '';
let blobText = '';
const doc = {
    getElementById: (id) => ids[id] || null,
    querySelectorAll: () => [],
    createElement: () => ({ href: '', download: '', click() { downloaded = this.download; }, remove() {} }),
    body: { appendChild() {} },
    execCommand: () => true,
};
const store = new Map();
const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
};
const env = {
    navigator: { clipboard: { writeText: (text) => { copied = text; return Promise.resolve(); } } },
    Blob: class { constructor(parts) { blobText = parts.join(''); } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    addEventListener() {},
};

const api = initNotepad(doc, storage, env);
ok(api && api.key === 'atc24.notepad.v10:IRFD', 'notepad init/key failed');
ok(ids['notepad-count'].textContent === '0 chars · 0 lines', 'initial count wrong');

// Open via toolbar icon.
ids['notepad-icon'].dispatch('click', { preventDefault() {} });
ok(ids['notepad-overlay'].classList.contains('show'), 'click must open the overlay');
ok(Number(ids['notepad-overlay'].style.zIndex) > 100, 'overlay z-index not raised');

// Type and Ctrl+S.
ids['notepad-input'].value = 'CLEARANCE\nDAL3454 FL060';
ids['notepad-input'].dispatch('input');
ok(ids['notepad-count'].textContent === '23 chars · 2 lines', 'count after typing wrong: ' + ids['notepad-count'].textContent);
ids['notepad-input'].dispatch('keydown', { key: 's', ctrlKey: true, preventDefault() {} });
ok(store.get('atc24.notepad.v10:IRFD') === 'CLEARANCE\nDAL3454 FL060', 'Ctrl+S did not save the draft');
ok(ids['notepad-status'].textContent === 'Saved on this device', 'save status missing');

// Tab inserts two spaces.
ids['notepad-input'].setSelectionRange(0, 0);
ids['notepad-input'].dispatch('keydown', { key: 'Tab', preventDefault() {} });
ok(ids['notepad-input'].value.startsWith('  CLEARANCE'), 'Tab indent failed');

// Copy.
ids['notepad-copy'].dispatch('click');
await Promise.resolve();
ok(copied === ids['notepad-input'].value, 'copy did not send the draft to the clipboard');
ok(ids['notepad-status'].textContent === 'Copied', 'copy status missing');

// Download.
ids['notepad-download'].dispatch('click');
ok(downloaded.endsWith('.txt') && blobText === ids['notepad-input'].value, 'download did not build the .txt blob');

// Clear removes the stored draft.
ids['notepad-clear'].dispatch('click');
ok(ids['notepad-input'].value === '' && !store.has('atc24.notepad.v10:IRFD'), 'clear did not wipe text and draft');
ok(ids['notepad-status'].textContent === 'Cleared', 'clear status missing');

// Draft restore on a fresh instance (fresh overlay + icon bind a new handler).
store.set('atc24.notepad.v10:IRFD', 'RESTORED NOTE');
ids['notepad-overlay'] = makeElement('notepad-overlay');
ids['notepad-overlay'].querySelector = () => makeElement('close');
ids['notepad-icon'] = makeElement('notepad-icon');
ids['notepad-input'] = makeElement('notepad-input');
const second = initNotepad(doc, storage, env);
ok(second && ids['notepad-input'].value === 'RESTORED NOTE', 'saved draft not restored on load');
ids['notepad-icon'].dispatch('click', { preventDefault() {} }); // open
ok(ids['notepad-overlay'].classList.contains('show'), 'fresh icon must open the overlay');
ids['notepad-icon'].dispatch('click', { preventDefault() {} }); // close
ok(!ids['notepad-overlay'].classList.contains('show'), 'second click must close the overlay');

// 2b. Storage quota failure must not claim the draft was saved.
const failIds = {};
for (const id of ['notepad-overlay', 'notepad-icon', 'notepad-input', 'notepad-count', 'notepad-status',
    'notepad-copy', 'notepad-download', 'notepad-clear', 'airport-dropdown']) {
    failIds[id] = makeElement(id);
}
failIds['airport-dropdown'].value = 'IRFD';
failIds['notepad-overlay'].querySelector = () => makeElement('close');
let failStores = 0;
const failDoc = {
    getElementById: (id) => failIds[id] || null,
    querySelectorAll: () => [],
    createElement: () => makeElement('a'),
    body: { appendChild() {} },
    execCommand: () => true,
};
const failStorage = {
    getItem: () => null,
    setItem: () => { failStores++; throw new Error('QuotaExceededError'); },
    removeItem: () => {},
};
initNotepad(failDoc, failStorage, env);
failIds['notepad-icon'].dispatch('click', { preventDefault() {} });
failIds['notepad-input'].value = 'UNSAVED NOTE';
failIds['notepad-input'].dispatch('input');
failIds['notepad-input'].dispatch('keydown', { key: 's', ctrlKey: true, preventDefault() {} });
ok(failStores > 0 && failIds['notepad-status'].textContent.includes('Could not save draft'),
    'storage full failure did not tell the controller'); // storage full failure
ok(failIds['notepad-input'].value === 'UNSAVED NOTE' && failIds['notepad-count'].textContent === '12 chars · 1 lines',
    'storage full failure lost or miscounted the draft text');

// 3. Page wiring.
const index = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
ok(index.includes('src/notepad.js'), 'index.php does not load src/notepad.js');
ok(index.includes('public/notepad-v10.css'), 'index.php does not load notepad-v10.css');
for (const id of ['notepad-count', 'notepad-copy', 'notepad-download', 'notepad-clear', 'notepad-status']) {
    ok(index.includes(`id="${id}"`), `index.php is missing #${id}`);
}
const main = radarSourceText();
ok(!main.includes("document.getElementById('notepad-icon').addEventListener('click'"), 'main.js still binds the old notepad toggle');
ok(fs.existsSync(path.join(root, 'public/notepad-v10.css')), 'notepad stylesheet missing');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log('  - ' + message);
    process.exit(1);
}
console.log(`PASS (${checks} notepad checks)`);
