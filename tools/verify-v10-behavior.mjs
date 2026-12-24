// ATASOFT v10.0.0 - behaviour tests for the v10 UI modules.
//
// These run the real exported code in Node with small fake DOM objects.
// They replace regex-only confidence for three interactions:
//   1. toast placement    (src/toastPlacement.js)
//   2. tools drawer       (src/topbar.js initTopbar -> setToolsOpen / fold toggle)
//   3. aircraft panel     (src/panelDock.js setupAircraftPanelDock drag/clamp/persist)
import {
    TOAST_PLACEMENTS, rectsIntersect, resolvePlacement, pickPlacement, attachToastPlacement,
} from '../src/toastPlacement.js';
import {
    clampPanelPosition, clampAircraftPanelPos, setupAircraftPanelDock, AIRCRAFT_PANEL_POS_KEY,
} from '../src/panelDock.js';

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function near(a, b, eps = 0.01) { return Math.abs(Number(a) - Number(b)) <= eps; }

class FakeClassList {
    constructor() { this.set = new Set(); }
    add(...names) { for (const n of names) this.set.add(n); }
    remove(...names) { for (const n of names) this.set.delete(n); }
    contains(name) { return this.set.has(name); }
    toggle(name, force) {
        if (force === undefined) { this.set.has(name) ? this.set.delete(name) : this.set.add(name); return this.set.has(name); }
        if (force) this.set.add(name); else this.set.delete(name);
        return !!force;
    }
    toString() { return Array.from(this.set).join(' '); }
}

function makeStyle() {
    const map = new Map();
    return {
        map,
        setProperty(key, value) { map.set(key, String(value)); },
        getPropertyValue(key) { return map.has(key) ? map.get(key) : ''; },
        removeProperty(key) { map.delete(key); },
    };
}

function makeElement(tag, id = '') {
    const listeners = {};
    const el = {
        tagName: String(tag || 'div').toUpperCase(),
        id,
        className: '',
        title: '',
        type: '',
        textContent: '',
        innerHTML: '',
        hidden: false,
        dataset: {},
        classList: new FakeClassList(),
        style: makeStyle(),
        attrs: {},
        children: [],
        parentElement: null,
        listeners,
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
        removeAttribute(name) { delete this.attrs[name]; },
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        dispatch(type, event = {}) {
            event.type = type;
            event.target = event.target || el;
            event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
            event.stopPropagation = event.stopPropagation || (() => {});
            for (const fn of listeners[type] || []) fn(event);
            return event;
        },
        appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
        insertBefore(child, ref) {
            child.parentElement = this;
            const index = this.children.indexOf(ref);
            if (index >= 0) this.children.splice(index, 0, child); else this.children.push(child);
            return child;
        },
        getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
        closest() { return null; },
        querySelector(sel) {
            const cls = sel.startsWith('.') ? sel.slice(1) : null;
            for (const c of this.children) {
                if (cls && String(c.className || '').split(/\s+/).includes(cls)) return c;
                if (!cls && c.tagName === sel.toUpperCase()) return c;
            }
            return null;
        },
        querySelectorAll() { return []; },
    };
    return el;
}

// =========================================================================
// 1. Toast placement
// =========================================================================
{
    ok(rectsIntersect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 20, bottom: 20 }), 'rectsIntersect should detect overlapping boxes');
    ok(!rectsIntersect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 30, top: 30, right: 40, bottom: 40 }), 'rectsIntersect should reject separate boxes');
    ok(rectsIntersect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 15, top: 0, right: 25, bottom: 10 }, 8), 'rectsIntersect margin should expand the blocker');

    const vw = 1163, height = 120, width = 284, gap = 16, safeTop = 152, bottomInset = 48;
    const candidates = [
        { name: 'top-right', left: vw - gap - width, top: safeTop, width, height },
        { name: 'top-left', left: gap, top: safeTop, width, height },
        { name: 'bottom-left', left: gap, top: 926 - bottomInset - height, width, height },
    ].map((c) => ({ ...c, right: c.left + c.width, bottom: c.top + c.height }));

    ok(pickPlacement(candidates, [], 8) === 'top-right', 'free scope should use top-right');
    const rightBlocker = { left: 792, top: 81, right: 1164, bottom: 926 };
    ok(resolvePlacement(candidates, [rightBlocker], 8).name === 'top-left', 'aircraft panel on the right should move toasts to top-left');
    ok(resolvePlacement(candidates, [rightBlocker], 8).blocked === false, 'top-left is free, so the stack is not blocked');
    const leftBlocker = { left: 0, top: 60, right: 360, bottom: 500 };
    ok(resolvePlacement(candidates, [rightBlocker, leftBlocker], 8).name === 'bottom-left', 'both top corners blocked should fall back to bottom-left');
    ok(resolvePlacement(candidates, [rightBlocker, leftBlocker, { left: 0, top: 700, right: 400, bottom: 926 }], 8).blocked === true, 'all corners blocked should mark the stack raised');
    ok(TOAST_PLACEMENTS.join(',') === 'top-right,top-left,bottom-left', 'placement order changed');
}

{
    // attachToastPlacement with a fake document: it must toggle the anchor class,
    // publish the measured safe top, and move out of the way of open panels.
    const container = makeElement('div', 'scope-toasts');
    const bar = makeElement('div', 'top-bar');
    bar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1163, bottom: 140, width: 1163, height: 60 });
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 284, bottom: 120, width: 284, height: 120 });
    const blockers = { '#info-overlay': [], '#side-display': [] };
    const doc = {
        defaultView: null,
        getElementById: (id) => (id === 'top-bar' ? bar : (id === 'side-display' ? blockers['#side-display'][0] || null : null)),
        querySelectorAll: (selector) => blockers[selector] || [],
        body: makeElement('body'),
    };
    const view = {
        innerWidth: 1163,
        innerHeight: 926,
        addEventListener() {},
        removeEventListener() {},
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    };
    doc.defaultView = view;
    container.ownerDocument = doc;

    const api = attachToastPlacement(container, { blockers: ['#info-overlay', '#side-display'] });
    ok(typeof api.relayout === 'function' && typeof api.detach === 'function', 'attachToastPlacement should return relayout/detach');
    ok(container.classList.contains('scope-toasts--top-right'), 'free scope should anchor the stack top-right');
    ok(!container.classList.contains('scope-toasts--top-left') && !container.classList.contains('scope-toasts--bottom-left'), 'only one anchor class should be active');
    ok(container.style.getPropertyValue('--scope-toasts-safe-top') === '152px', 'safe top should sit 12px below the measured top bar: ' + container.style.getPropertyValue('--scope-toasts-safe-top'));

    // Open the aircraft panel on the right: stack moves to top-left.
    const panel = makeElement('div', 'info-overlay');
    panel.getBoundingClientRect = () => ({ left: 792, top: 81, right: 1164, bottom: 300, width: 372, height: 219 });
    blockers['#info-overlay'] = [panel];
    api.relayout();
    ok(container.classList.contains('scope-toasts--top-left') && !container.classList.contains('scope-toasts--top-right'), 'open aircraft panel should move toasts to top-left');

    // Open the side display too: no top corner is free -> bottom-left.
    const side = makeElement('div', 'side-display');
    side.getBoundingClientRect = () => ({ left: 0, top: 80, right: 864, bottom: 500, width: 864, height: 420 });
    blockers['#side-display'] = [side];
    api.relayout();
    ok(container.classList.contains('scope-toasts--bottom-left'), 'open side display + right panel should move toasts to bottom-left');

    // A hidden blocker (opacity 0) must not count.
    panel.hidden = true;
    view.getComputedStyle = (el) => (el === panel ? { display: 'block', visibility: 'visible', opacity: '0' } : { display: 'block', visibility: 'visible', opacity: '1' });
    blockers['#side-display'] = [];
    api.relayout();
    ok(container.classList.contains('scope-toasts--top-right'), 'faded-out panel should not block its corner');
    api.detach();
}

// =========================================================================
// 2. Tools drawer + fold toggle (real initTopbar)
// =========================================================================
async function testTopbar() {
    const { initTopbar } = await import('../src/topbar.js');
    const ids = ['top-bar', 'top-menu-toggle', 'top-shell', 'counter-aircraft', 'counter-controllers', 'counter-maintenance', 'counter-aircraft-chip', 'top-station-name', 'top-posture-summary', 'top-airport-open', 'top-station', 'atasoft-status'];
    const elements = {};
    for (const id of ids) elements[id] = makeElement('div', id);
    const bar = elements['top-bar'];
    bar.insertBefore = function (child, ref) { child.parentElement = this; this.children.push(child); return child; };
    bar.appendChild = function (child) { child.parentElement = this; this.children.push(child); return child; };
    for (const child of bar.children) child.parentElement = bar;
    const shell = elements['top-shell'];
    // Turn 25: the single command bar is 46 px high (web --v10-bar-h); the TOOLS
    // dropdown is an absolute overlay under the bar, so the shell height stays
    // 46 px with the panel open.
    shell.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1163, bottom: 46, width: 1163, height: 46 });
    const storage = new Map();
    const localStorage = {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
        removeItem: (k) => { storage.delete(k); },
    };
    const document = {
        getElementById: (id) => elements[id] || null,
        createElement: (tag) => makeElement(tag),
        documentElement: makeElement('html'),
        body: makeElement('body'),
        addEventListener() {},
    };
    const window = { addEventListener() {}, matchMedia: undefined };
    const oldDoc = globalThis.document, oldWin = globalThis.window, oldStore = globalThis.localStorage;
    const oldSetInterval = globalThis.setInterval, oldClearInterval = globalThis.clearInterval, oldFetch = globalThis.fetch;
    globalThis.document = document;
    globalThis.window = window;
    globalThis.localStorage = localStorage;
    const intervals = [];
    globalThis.setInterval = (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; };
    globalThis.clearInterval = () => {};
    globalThis.fetch = () => Promise.reject(new Error('offline test'));
    let api = null;
    try {
        api = initTopbar({
            getStation: () => 'IRFD',
            getFrequencies: () => ({ TWR: 118.1, GND: 120.4 }),
            getAtis: () => ({ airport: 'IRFD', letter: 'A', content: 'DEP RWY 25' }),
            onAirport: () => {},
        });
        await new Promise((r) => setTimeout(r, 5));

        const toggle = elements['top-menu-toggle'];
        const moreBtn = bar.children.find((child) => child.id === 'top-more');
        ok(!!api, 'initTopbar should return its API');
        ok(!!moreBtn, 'initTopbar should create the TOOLS button');
        ok(shell.classList.contains('menu-collapsed') === false, 'command bar should start expanded on a wide viewport');
        ok(toggle.getAttribute('aria-expanded') === 'true' && toggle.textContent === '▾', 'fold toggle should start expanded');
        ok(moreBtn.getAttribute('aria-expanded') === 'false' && moreBtn.textContent === 'TOOLS ▾', 'TOOLS button should start closed');
        ok(document.documentElement.style.getPropertyValue('--v10-shell-h') === '46px', 'shell height should be published: ' + document.documentElement.style.getPropertyValue('--v10-shell-h'));
        ok(api.isOpen() === true, 'isOpen should report the expanded bar');

        // Open the tools drawer through the API.
        api.setToolsOpen(true);
        ok(shell.classList.contains('top-tools-open'), 'setToolsOpen(true) should add top-tools-open');
        ok(moreBtn.getAttribute('aria-expanded') === 'true' && moreBtn.textContent === 'TOOLS ▴', 'TOOLS button should reflect the open drawer');
        ok(toggle.getAttribute('aria-expanded') === 'true' && toggle.getAttribute('aria-label') === 'Hide the command bar', 'opening TOOLS should keep the fold toggle in sync');
        ok(shell.classList.contains('menu-collapsed') === false, 'opening TOOLS should expand a folded bar');
        ok(document.documentElement.style.getPropertyValue('--v10-shell-h') === '46px', 'shell height should stay 46px with the drawer open: ' + document.documentElement.style.getPropertyValue('--v10-shell-h'));

        // Click the fold toggle: bar folds, state persisted.
        toggle.dispatch('click');
        ok(shell.classList.contains('menu-collapsed'), 'clicking the fold toggle should collapse the bar');
        ok(toggle.getAttribute('aria-expanded') === 'false' && toggle.getAttribute('aria-label') === 'Show the command bar' && toggle.textContent === '▸', 'fold toggle should show the collapsed state');
        ok(storage.get('atasoft_top_menu_open') === '0', 'folding should persist atasoft_top_menu_open=0');
        ok(api.isOpen() === false, 'isOpen should report the folded bar');

        // Open tools again while folded: the fold toggle must catch up.
        api.setToolsOpen(false);
        api.setToolsOpen(true);
        ok(toggle.getAttribute('aria-expanded') === 'true' && toggle.textContent === '▾', 'setToolsOpen(true) on a folded bar should resync the fold toggle');
        ok(shell.classList.contains('menu-collapsed') === false && shell.classList.contains('top-tools-open'), 'bar should be expanded and show the drawer');

        // Click the TOOLS button itself: closes the drawer and updates aria/text.
        moreBtn.dispatch('click');
        ok(shell.classList.contains('top-tools-open') === false, 'clicking TOOLS should close the drawer');
        ok(moreBtn.getAttribute('aria-expanded') === 'false' && moreBtn.textContent === 'TOOLS ▾', 'closed TOOLS button should reset aria/text');
        ok(toggle.getAttribute('aria-expanded') === 'true', 'closing TOOLS should not fold the bar');

        // Click TOOLS again: opens.
        moreBtn.dispatch('click');
        ok(shell.classList.contains('top-tools-open') === true && moreBtn.getAttribute('aria-expanded') === 'true', 'second TOOLS click should reopen the drawer');
    } finally {
        globalThis.document = oldDoc;
        globalThis.window = oldWin;
        globalThis.localStorage = oldStore;
        globalThis.setInterval = oldSetInterval;
        globalThis.clearInterval = oldClearInterval;
        globalThis.fetch = oldFetch;
    }
}

// =========================================================================
// 3. Aircraft panel drag / clamp / persist (real setupAircraftPanelDock)
// =========================================================================
function makeDockHarness(saved = null) {
    const storage = new Map();
    if (saved !== null) storage.set(AIRCRAFT_PANEL_POS_KEY, JSON.stringify(saved));
    const view = { innerWidth: 1163, innerHeight: 926 };
    const winListeners = {};
    const observers = [];
    const window = {
        innerWidth: view.innerWidth,
        innerHeight: view.innerHeight,
        addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
        dispatch(type, event = {}) { for (const fn of winListeners[type] || []) fn(event); },
    };
    const document = {
        createElement: (tag) => makeElement(tag),
    };
    const overlay = makeElement('div', 'info-overlay');
    overlay.offsetWidth = 372;
    overlay.offsetHeight = 845;
    overlay.rect = { left: 792, top: 81, width: 372, height: 845 };
    overlay.getBoundingClientRect = () => overlay.rect;
    overlay.insertBefore = function (child, ref) { child.parentElement = this; this.firstChild = child; this.grip = child; return child; };
    overlay.firstChild = null;
    const localStorage = {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
        removeItem: (k) => { storage.delete(k); },
    };
    class FakeMutationObserver {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe() {}
        disconnect() {}
        fire() { this.callback(); }
    }
    setupAircraftPanelDock(overlay, {
        window, document, localStorage,
        MutationObserver: FakeMutationObserver,
        requestAnimationFrame: (fn) => fn(),
    });
    function setViewport(w, h) {
        view.innerWidth = w; view.innerHeight = h;
        window.innerWidth = w; window.innerHeight = h;
    }
    function target(matches) {
        return { closest: (selector) => (matches.some((m) => selector.includes(m)) ? {} : null) };
    }
    return { overlay, storage, window, observers, setViewport, target, localStorage };
}

{
    const h = makeDockHarness();
    const o = h.overlay;
    ok(!!o.grip && o.grip.id === 'aircraft-panel-grip', 'setup should insert the drag grip');
    ok(!o.classList.contains('is-detached'), 'a fresh panel starts docked');

    // A click on a button is ignored.
    o.dispatch('mousedown', { button: 0, clientX: 900, clientY: 110, target: h.target(['button']) });
    h.window.dispatch('mousemove', { clientX: 950, clientY: 200 });
    h.window.dispatch('mouseup', {});
    ok(!o.classList.contains('is-detached'), 'mousedown on a button must not start a drag');

    // A plain click on the header (no move) never detaches the panel.
    o.dispatch('mousedown', { button: 0, clientX: 900, clientY: 120, target: h.target(['#callsign-container']) });
    h.window.dispatch('mousemove', { clientX: 901, clientY: 121 });
    h.window.dispatch('mouseup', {});
    ok(!o.classList.contains('is-detached'), 'click without movement must not detach the docked panel');
    ok(!h.storage.has(AIRCRAFT_PANEL_POS_KEY), 'click without movement must not save a position');

    // Real drag: 108/39 grab offset, moves to (692, 261).
    o.dispatch('mousedown', { button: 0, clientX: 900, clientY: 120, target: h.target(['#aircraft-panel-grip']) });
    h.window.dispatch('mousemove', { clientX: 800, clientY: 300 });
    ok(o.classList.contains('is-detached') && o.classList.contains('is-dragging'), 'first real move should detach and mark dragging');
    ok(o.style.getPropertyValue('--ap-left') === '692px' && o.style.getPropertyValue('--ap-top') === '73px', 'drag should follow the pointer offset and clamp the tall panel top: ' + o.style.getPropertyValue('--ap-left') + ',' + o.style.getPropertyValue('--ap-top'));

    // Drag far off-screen: clamped to the viewport margin (8px).
    h.window.dispatch('mousemove', { clientX: 5000, clientY: 5000 });
    ok(o.style.getPropertyValue('--ap-left') === '783px' && o.style.getPropertyValue('--ap-top') === '73px', 'drag should clamp inside the viewport: ' + o.style.getPropertyValue('--ap-left') + ',' + o.style.getPropertyValue('--ap-top'));
    h.window.dispatch('mouseup', {});
    ok(!o.classList.contains('is-dragging'), 'mouseup should clear the dragging class');
    ok(h.storage.get(AIRCRAFT_PANEL_POS_KEY) === JSON.stringify({ left: 783, top: 73 }), 'mouseup should persist the clamped position: ' + h.storage.get(AIRCRAFT_PANEL_POS_KEY));

    // Viewport shrinks: the saved position is re-clamped and saved again.
    h.setViewport(800, 700);
    h.window.dispatch('resize', {});
    ok(o.style.getPropertyValue('--ap-left') === '420px' && o.style.getPropertyValue('--ap-top') === '8px', 'resize should re-clamp the panel: ' + o.style.getPropertyValue('--ap-left') + ',' + o.style.getPropertyValue('--ap-top'));
    ok(h.storage.get(AIRCRAFT_PANEL_POS_KEY) === JSON.stringify({ left: 420, top: 8 }), 'resize should persist the re-clamped position');

    // Double-click the grip: back to the right dock, saved spot removed.
    o.grip.dispatch('dblclick', {});
    ok(!o.classList.contains('is-detached'), 'double-click on the grip should dock the panel');
    ok(o.style.getPropertyValue('--ap-left') === '' && o.style.getPropertyValue('--ap-top') === '', 'docking should clear the position variables');
    ok(!h.storage.has(AIRCRAFT_PANEL_POS_KEY), 'docking should remove the saved position');
}

{
    // Restore on load (saved spot, clamped for the current viewport).
    const h = makeDockHarness({ left: 239, top: 40 });
    const o = h.overlay;
    ok(!o.classList.contains('is-detached'), 'panel starts docked until it is shown');
    o.classList.add('show');
    h.observers[0].fire();
    ok(o.classList.contains('is-detached'), 'showing the panel should restore the saved spot');
    ok(o.style.getPropertyValue('--ap-left') === '239px' && o.style.getPropertyValue('--ap-top') === '40px', 'restored position should match the saved spot');

    // Saved spot from a bigger screen: clamped into the smaller viewport.
    const small = makeDockHarness({ left: 783, top: 800 });
    small.setViewport(800, 700);
    small.overlay.classList.add('show');
    small.observers[0].fire();
    ok(small.overlay.style.getPropertyValue('--ap-left') === '420px' && small.overlay.style.getPropertyValue('--ap-top') === '8px', 'restore should clamp a stale saved position');
}

// Pure clamp cross-check against the module wrapper.
{
    const overlay = { offsetWidth: 372, offsetHeight: 845 };
    const c = clampAircraftPanelPos(overlay, -300, 5000, { innerWidth: 1163, innerHeight: 926 });
    ok(c.left === 8 && c.top === 73, 'clampAircraftPanelPos should clamp to 8px margin: ' + JSON.stringify(c));
    const fallback = clampPanelPosition({ left: 239, top: 40, width: 372, height: 845, vw: 1163, vh: 926, margin: 8 });
    ok(fallback.left === 239 && fallback.top === 40, 'clampPanelPosition should keep a spot inside the viewport');
}

await testTopbar();

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} v10 behavior checks)`);
