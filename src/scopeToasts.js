// ATASOFT: the scope's own pop-up notifications.
//
// WHAT IT IS
// ----------
// A small stack of cards in the corner of the scope, one per event that a
// controller must not miss while looking at the radar: a new ATIS letter for
// the airport he is working, an aircraft entering or leaving his airspace, and
// every tone the scope plays. The lifetime is the caller's (main.js passes
// ttlMs: 10000 - ten seconds); the default here is five, which is what the
// module's own tests use. A card can always be dismissed early with its X.
//
// WHY NOT window.alert() / the existing alert engine
// --------------------------------------------------
// The alert engine (emergency.js) is a list of traffic conflicts with its own
// voice alerts; it is not a transient notice. These events are one-shot - "this
// happened now" - so they belong in a toast: visible without covering the
// scope, gone on their own, dismissible.
//
// ROBUSTNESS RULES (the reason this is a module and not three lines in main.js)
// ---------------------------------------------------------------------------
//   - textContent only, never innerHTML: a callsign or an ATIS letter can only
//     ever be text, so a name from the live feed cannot become markup;
//   - the stack is bounded - the oldest card goes when a fifth arrives, so a
//     wave of arrivals can never paper over the radar;
//   - every card owns exactly one timer, cleared when it is dismissed or when
//     it is pushed out, so nothing ticks after it is gone;
//   - the timer PAUSES while the pointer is over the card and restarts at the
//     full lifetime when it leaves: a controller reading a card (or reaching
//     for its X) must not have it vanish under the cursor;
//   - no DOM and no global at import time: the container is passed in, which is
//     what lets tools/verify-scope-alerts.mjs drive it with a stub in Node;
//   - dismiss() is idempotent - the X, the timer and a programmatic clear can
//     all arrive for the same card.
//
// STICKY CARDS (a traffic conflict)
// ---------------------------------
// Most events are one-shot and the lifetime is the whole story. A traffic
// conflict is not: it is a CONDITION that lasts until the two aircraft separate,
// and a card that vanished after ten seconds told the controller about the first
// second of it and then left him with nothing. Such a card is shown with
// `sticky: true` - no timer at all - and its owner keeps it alive by calling
// update() each poll and dismiss() when the condition ends. Three consequences,
// which is why this is in the module and not in the caller:
//   - a sticky card is never EVICTED by ordinary cards (the oldest non-sticky
//     one goes instead), so a wave of arrivals cannot push an active conflict
//     off the screen;
//   - update() rewrites its title/detail in place, so the distance and clock
//     position stay current instead of freezing at detection time;
//   - onDismiss() reports an X, so the owner can leave that one conflict closed
//     instead of re-showing it a second later.

/**
 * @param {Element} container    element the cards are appended to
 * @param {object}  options      { ttlMs, max }
 * @returns {{ show: Function, update: Function, dismiss: Function, clear: Function, count: Function }}
 */
/** @param {number} [options.ttlMs] card lifetime in ms; the scope passes 10000 */
export function createScopeToasts(container, options = {}) {
    const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : 5000;
    const maxVisible = Number.isFinite(options.max) ? Math.max(1, options.max) : 4;

    const noop = { show: () => null, dismiss: () => {}, clear: () => {}, count: () => 0 };
    if (!container) return noop;

    const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function') return noop;

    let nextId = 1;
    /** id -> { el, timer, sticky, titleEl, detailEl, bodyEl, onDismiss } */
    const live = new Map();

    /** (Re)starts a card's auto-dismiss timer. One timer per card, always. */
    function armTimer(id, entry) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => dismiss(id), ttlMs);
    }

    function dismiss(id) {
        const entry = live.get(id);
        if (!entry) return;
        live.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        entry.el.classList.add('scope-toast--leaving');
        if (typeof entry.onDismiss === 'function') {
            try {
                entry.onDismiss();
            } catch (_) {
                // A caller's bookkeeping must not stop the card being removed.
            }
        }

        // The fade-out class already makes it invisible; this is about taking
        // the node out of the DOM. Both a frame and a short timer are used, and
        // the timer is the one that matters: a hidden or frozen tab runs no
        // animation frames, so an rAF-only removal left dismissed cards in the
        // page (they were invisible, but they were still there, and a page full
        // of them would keep growing).
        const remove = () => {
            if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(remove);
        setTimeout(remove, 250);
    }

    function show(event = {}) {
        const kind = String(event.kind || 'info');
        const title = String(event.title || '');
        const detail = event.detail ? String(event.detail) : '';

        const sticky = !!event.sticky;
        const card = doc.createElement('div');
        card.className = `scope-toast scope-toast--${kind}${sticky ? ' scope-toast--sticky' : ''}`;

        const body = doc.createElement('div');
        body.className = 'scope-toast__body';

        const titleEl = doc.createElement('div');
        titleEl.className = 'scope-toast__title';
        titleEl.textContent = title;
        body.appendChild(titleEl);

        let detailEl = null;
        if (detail) {
            detailEl = doc.createElement('div');
            detailEl.className = 'scope-toast__detail';
            detailEl.textContent = detail;
            body.appendChild(detailEl);
        }

        const close = doc.createElement('button');
        close.type = 'button';
        close.className = 'scope-toast__close';
        close.setAttribute('aria-label', 'Dismiss notification');
        close.textContent = '\u00d7';

        const id = nextId++;
        close.addEventListener('click', () => dismiss(id));

        card.appendChild(body);
        card.appendChild(close);
        container.appendChild(card);

        const entry = {
            el: card,
            timer: null,
            sticky,
            titleEl,
            detailEl,
            bodyEl: body,
            onDismiss: typeof event.onDismiss === 'function' ? event.onDismiss : null,
        };
        live.set(id, entry);
        // A sticky card has no lifetime at all: its owner ends it (see the
        // module header), which is how a traffic conflict stays on screen for as
        // long as the conflict does.
        if (!sticky) armTimer(id, entry);

        // Hover pause. Leaving restarts the FULL lifetime rather than the exact
        // remainder: the promise to the user is "five seconds after you stop
        // pointing at it", and a card that reappears for 200 ms because it was
        // nearly expired is worse than one that simply waits.
        card.addEventListener('mouseenter', () => {
            const current = live.get(id);
            if (!current || !current.timer) return;
            clearTimeout(current.timer);
            current.timer = null;
        });
        card.addEventListener('mouseleave', () => {
            const current = live.get(id);
            if (!current || current.timer || current.sticky) return;
            armTimer(id, current);
        });

        // Bounded stack: the oldest card leaves first - but never a sticky one,
        // and never at the cost of one: with the stack full of sticky cards the
        // new card is simply the last, because an active conflict outranks a
        // passing notice. (`break`, not a silent overrun: nothing is dropped.)
        while (live.size > maxVisible) {
            const victim = [...live].find(([, candidate]) => !candidate.sticky);
            if (!victim) break;
            dismiss(victim[0]);
        }
        return id;
    }

    /**
     * Rewrites a card that is already on screen, in place. Text only, same rules
     * as show(). Returns false when the card is gone (a cleared stack, a
     * dismissed X): the caller's next show() is then a fresh card.
     */
    function update(id, patch = {}) {
        const entry = live.get(id);
        if (!entry) return false;
        if (patch.title !== undefined) entry.titleEl.textContent = String(patch.title || '');
        if (patch.detail !== undefined) {
            const text = String(patch.detail || '');
            if (entry.detailEl) {
                entry.detailEl.textContent = text;
            } else if (text) {
                const detailEl = doc.createElement('div');
                detailEl.className = 'scope-toast__detail';
                detailEl.textContent = text;
                entry.detailEl = detailEl;
                entry.bodyEl.appendChild(detailEl);
            }
        }
        return true;
    }

    return {
        show,
        update,
        dismiss,
        clear() {
            for (const id of [...live.keys()]) dismiss(id);
        },
        count() {
            return live.size;
        },
    };
}

/**
 * "Americano-4246, Belta-1989" + "+3 more", for the detail line of an airspace
 * card. Kept pure so the "don't spam the card with 30 callsigns" rule is
 * testable and identical for entries and exits.
 */
export function summariseCallsigns(callsigns, limit = 4) {
    const list = Array.isArray(callsigns) ? callsigns.filter(Boolean).map(String) : [];
    if (!list.length) return '';
    const shown = list.slice(0, Math.max(1, limit));
    const extra = list.length - shown.length;
    return extra > 0 ? `${shown.join(', ')} +${extra} more` : shown.join(', ');
}
