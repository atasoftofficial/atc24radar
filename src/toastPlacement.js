// ATASOFT: where the notification stack is allowed to sit.
//
// WHAT IT FIXES
// -------------
// The cards live in the scope's top-right corner - the one corner the strip bay
// and the data blocks never use. But the two panels the controller opens most
// often grow into exactly that corner:
//
//   - the aircraft panel (#info-overlay) is anchored bottom-right and may be
//     calc(100vh - 80px) tall, so it reaches to within 80px of the top edge -
//     it covered the whole card stack the moment an aircraft was selected;
//   - Settings (#settings-overlay) is centred, but its 200px width reaches the
//     right corner on a narrow window.
//
// A notification the controller cannot see is not a notification. So the stack
// checks the corners before it is shown and, while the top-right corner is
// covered, sits in the top-left one instead - then moves back as soon as the
// panel closes. Nothing about the cards changes: same lifetime, same hover
// pause, same X.
//
// WHY IT IS A MODULE
// ------------------
// The decision itself (which corner is free) is pure geometry and is tested in
// Node by tools/verify-scope-alerts.mjs; only the thin attach() half touches the
// DOM. The blocking list is data, so a future panel is covered by adding its
// selector instead of editing the logic.

/** Placements in preference order: the first free one wins. */
export const TOAST_PLACEMENTS = ['top-right', 'top-left', 'bottom-left'];

/**
 * Anything that can sit ON TOP of the card stack. The `.show` variants of the
 * full-width tabs are included too: when one of those is open no corner is free,
 * and the stack falls back to the usual corner RAISED above the panel rather
 * than silently disappearing behind it.
 */
export const TOAST_BLOCKER_SELECTORS = [
    '#info-overlay',
    '#settings-overlay',
    '#side-display',
    '.all-airports-overlay.show',
    '.all-airports-lightbox.show',
];

/**
 * Do two screen rectangles overlap? Both are { left, top, right, bottom }.
 * `margin` inflates the second one, so a card never sits flush against a panel
 * edge (an 8px gap reads as "separate", 0px reads as clipped).
 */
export function rectsIntersect(a, b, margin = 0) {
    if (!a || !b) return false;
    return (
        a.left < b.right + margin &&
        b.left - margin < a.right &&
        a.top < b.bottom + margin &&
        b.top - margin < a.bottom
    );
}

/**
 * The first candidate no blocker overlaps, plus whether ANY candidate was free.
 * `blocked: true` means every corner is taken (the slide-out side panel AND the
 * aircraft panel open on a small window) and the caller has to make the card
 * readable some other way - the stack then goes back to the usual corner but on
 * top of the panels, because a card behind a panel is a card nobody read.
 */
export function resolvePlacement(candidates, blockers, margin = 8) {
    const list = (Array.isArray(candidates) ? candidates : []).filter(Boolean);
    const blocking = (Array.isArray(blockers) ? blockers : []).filter(Boolean);
    for (const candidate of list) {
        if (!blocking.some((blocker) => rectsIntersect(candidate, blocker, margin))) {
            return { name: candidate.name, blocked: false };
        }
    }
    return { name: list.length ? list[0].name : null, blocked: list.length > 0 };
}

/** Just the name, for callers that only care where the stack ends up. */
export function pickPlacement(candidates, blockers, margin = 8) {
    return resolvePlacement(candidates, blockers, margin).name;
}

/**
 * Measure the panels and move the stack. Returns { relayout, detach }.
 *
 * Re-runs when a card is added (the stack's own height changes), when the
 * window is resized, and when a blocker's class/style changes - that last one
 * is how opening or closing the aircraft panel is noticed, without polling.
 *
 * @param {Element} container  the #scope-toasts stack
 * @param {object} [options]   { gap, margin, defaultTop, bottomInset, blockers }
 */
export function attachToastPlacement(container, options = {}) {
    const noop = { relayout: () => {}, detach: () => {} };
    const doc = container && container.ownerDocument;
    const view = doc && doc.defaultView;
    if (!container || !doc || !view || typeof container.getBoundingClientRect !== 'function') {
        return noop;
    }

    const gap = Number.isFinite(options.gap) ? options.gap : 16;
    const margin = Number.isFinite(options.margin) ? options.margin : 8;
    // .scope-toasts sits at top: 4.2rem. Kept as the number when the top bar is
    // hidden (a stripped page, or a viewport too short for it).
    const defaultTop = Number.isFinite(options.defaultTop) ? options.defaultTop : 67;
    // The bottom-left corner has the side-panel toggle (30px, bottom 10px).
    const bottomInset = Number.isFinite(options.bottomInset) ? options.bottomInset : 48;
    const blockerSelectors = Array.isArray(options.blockers) ? options.blockers : TOAST_BLOCKER_SELECTORS;

    /** The panel's on-screen box, or null when it is not actually shown. */
    function visibleRect(el) {
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        const style = typeof view.getComputedStyle === 'function' ? view.getComputedStyle(el) : null;
        if (style) {
            if (style.display === 'none' || style.visibility === 'hidden') return null;
            const opacity = Number.parseFloat(style.opacity);
            if (Number.isFinite(opacity) && opacity < 0.05) return null;
        }
        const rect = el.getBoundingClientRect();
        if (!rect) return null;
        if (rect.right - rect.left < 2 || rect.bottom - rect.top < 2) return null;
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }

    function relayout() {
        const vw = view.innerWidth || 0;
        const vh = view.innerHeight || 0;
        if (!vw || !vh) return;

        const box = container.getBoundingClientRect();
        const width = (box && box.width) || Math.min(320, Math.round(vw * 0.42));
        const height = (box && box.height) || 0;

        // Top-left must clear the top bar, which spans the whole width at 3vh
        // with a 60px height; measured, not guessed, so it also works when the
        // bar wraps or the window is short.
        const bar = doc.getElementById('top-bar');
        const barRect = bar && typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect() : null;
        const safeTop = barRect && barRect.height > 1
            ? Math.max(defaultTop, Math.min(vh - 40, Math.round(barRect.bottom + 12)))
            : defaultTop;
        container.style.setProperty('--scope-toasts-safe-top', `${safeTop}px`);

        const blockers = [];
        for (const selector of blockerSelectors) {
            for (const el of Array.from(doc.querySelectorAll(selector))) {
                const rect = visibleRect(el);
                if (rect) blockers.push(rect);
            }
        }

        // The slide-out panel is a COLUMN, not a corner: with it open the left
        // edge is gone, so the left anchors start to the right of it instead of
        // on top of the Ground view / Charts / Sounds buttons.
        const sidePanel = doc.getElementById('side-display');
        const sideRect = visibleRect(sidePanel);
        const leftBase = sideRect ? Math.max(gap, Math.round(sideRect.right + gap)) : gap;

        const candidates = [
            // Both top anchors clear the measured command strip. It wraps to a
            // second row on a normal desktop now, so a hard-coded 67px top
            // would put the first card underneath the bar's right-hand end.
            { name: 'top-right', left: vw - gap - width, top: safeTop },
            { name: 'top-left', left: leftBase, top: safeTop },
            { name: 'bottom-left', left: leftBase, top: vh - bottomInset - height },
        ].map((candidate) => ({
            ...candidate,
            width,
            height,
            right: candidate.left + width,
            bottom: candidate.top + height,
        }));

        const { name: chosen, blocked } = resolvePlacement(candidates, blockers, margin);
        const placement = chosen || 'top-right';
        for (const name of TOAST_PLACEMENTS) {
            container.classList.toggle(`scope-toasts--${name}`, name === placement);
        }
        container.classList.toggle('scope-toasts--raised', blocked);
    }

    // A panel opens with a fade (`opacity 0 -> 1` over 300 ms), and the class
    // change arrives at the START of it - measuring right then sees a transparent
    // box and would leave the cards under the panel. So every change re-checks
    // immediately AND once more after the fade, which is also what puts the
    // stack back when a panel closes.
    let settleTimer = null;
    function scheduleRelayout() {
        relayout();
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
            settleTimer = null;
            relayout();
        }, 360);
    }

    const observer = typeof view.MutationObserver === 'function' ? new view.MutationObserver(scheduleRelayout) : null;
    if (observer) {
        observer.observe(container, { childList: true });
        for (const selector of blockerSelectors) {
            for (const el of Array.from(doc.querySelectorAll(selector))) {
                observer.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
            }
        }
    }
    view.addEventListener('resize', relayout);
    relayout();


    return {
        relayout,
        detach() {
            if (observer) observer.disconnect();
            if (settleTimer) clearTimeout(settleTimer);
            view.removeEventListener('resize', relayout);
        },
    };
}
