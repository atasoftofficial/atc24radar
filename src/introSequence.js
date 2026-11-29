/* ATASOFT - first-visit intro sequence.
 *
 * Three flat screens over one static radar scope, shown before the map is
 * looked at: welcome -> Discord invite -> thank you -> the radar.
 *
 * This module owns only that layer. It reads no feed, writes no session and
 * never touches main.js: the radar boots behind the overlay exactly as it did
 * before this file existed, and dismissing the intro only removes a fixed
 * element from the page.
 *
 * Why it lives in its own module instead of main.js: main.js is a 7k-line
 * bootstrap with its own polling and rendering; a decorative overlay has no
 * business sharing its failure modes. If this file 404s or throws, the radar
 * still runs - the overlay just stays on the welcome screen with a working
 * Skip button.
 *
 * The "seen" flag is read in an inline script in index.php <head> (before
 * first paint) so a returning visitor never sees a frame of this. This module
 * only ever WRITES it.
 */

const INTRO_KEY = 'atasoft_intro_seen';

const root = document.getElementById('intro-sequence');

// The head gate already decided; if it marked the page as seen (or storage was
// readable and the flag is set) there is nothing to do here at all.
if (root && !document.documentElement.classList.contains('intro-skip')) {
    const steps = Array.from(root.querySelectorAll('[data-intro-step]'));
    const progressSegments = Array.from(root.querySelectorAll('.intro-progress-seg'));
    const LAST = steps.length - 1;
    const THANKS_AUTO_MS = 2600;
    // How long the outgoing screen keeps painting while it fades. Must stay in
    // step with the .intro-step.is-leaving animation in public/style.css.
    const LEAVE_MS = 220;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    let index = 0;
    let finished = false;
    let thanksTimer = 0;
    let leaveTimer = 0;

    function markSeen() {
        try {
            window.localStorage.setItem(INTRO_KEY, '1');
        } catch (err) {
            /* Private mode / blocked storage: the intro simply shows again on
               the next visit. Never let that throw into the page. */
        }
    }

    /** Focus the active screen's primary action, so keyboard and screen-reader
     *  users land inside the dialog instead of on the radar behind it. */
    function focusStep() {
        const step = steps[index];
        if (!step) return;
        const target = step.querySelector('[data-intro-next], [data-intro-discord]');
        if (target && typeof target.focus === 'function') {
            try {
                target.focus({ preventScroll: true });
            } catch (err) {
                target.focus();
            }
        }
    }

    function show(next) {
        if (finished || next < 0 || next > LAST || next === index) return;

        // Cross-fade rather than a hard swap: the old screen is taken out of the
        // flow and fades over the new one for one short beat. Any earlier leave
        // is cleared first, so a fast Continue-Continue cannot leave two
        // absolutely positioned screens stacked on top of each other.
        window.clearTimeout(leaveTimer);
        steps.forEach(step => step.classList.remove('is-leaving'));
        const previous = steps[index];
        if (previous) {
            previous.classList.remove('is-active');
            previous.classList.add('is-leaving');
            leaveTimer = window.setTimeout(() => previous.classList.remove('is-leaving'), LEAVE_MS);
        }

        steps.forEach((step, i) => {
            const active = i === next;
            step.classList.toggle('is-active', active);
            step.setAttribute('aria-hidden', active ? 'false' : 'true');
        });
        // The three-step bar: filled up to and including the current screen.
        progressSegments.forEach((segment, i) => segment.classList.toggle('is-on', i <= next));
        const title = steps[next].querySelector('.intro-title');
        if (title && title.id) root.setAttribute('aria-labelledby', title.id);
        index = next;
        window.clearTimeout(thanksTimer);
        // The thank-you screen is the last one: it completes on its own so the
        // radar comes up without a second decision, but keeps its button for
        // anyone who would rather press it.
        if (next === LAST) thanksTimer = window.setTimeout(finish, THANKS_AUTO_MS);
        focusStep();
    }

    function nextStep() {
        if (index < LAST) show(index + 1);
        else finish();
    }

    function finish() {
        if (finished) return;
        finished = true;
        window.clearTimeout(thanksTimer);
        window.clearTimeout(leaveTimer);
        markSeen();
        document.documentElement.classList.add('intro-skip');
        root.classList.add('is-dismissed');
        // Remove the layer once its fade has played (or immediately when the
        // user asked for reduced motion). The timeout is the safety net: a
        // transitionend listener alone would leak the node if the tab is
        // backgrounded mid-fade and the event never fires.
        window.setTimeout(() => {
            if (root.isConnected) root.remove();
        }, reduceMotion.matches ? 0 : 420);
    }

    root.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        if (target.closest('[data-intro-skip]')) {
            event.preventDefault();
            finish();
            return;
        }

        // The Discord link is a real link: it must open normally, we only move
        // the sequence on to the thank-you screen behind it.
        if (target.closest('[data-intro-discord]')) {
            show(LAST);
            return;
        }

        if (target.closest('[data-intro-next]')) {
            event.preventDefault();
            nextStep();
            return;
        }

        // "Click anywhere to continue" applies to the first screen only; the
        // later screens carry their own buttons and a link, and a stray click
        // on the panel should not skip the invite.
        if (index === 0 && target.closest('.intro-body')) nextStep();
    });

    root.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            finish();
            return;
        }
        // Keep Tab inside the dialog while it is up: the radar behind it is
        // fully loaded and must not receive focus through the overlay.
        if (event.key !== 'Tab') return;
        const focusables = Array.from(root.querySelectorAll('button, a[href]'))
            .filter(el => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    });

    // Skip gets the Escape key even when focus has drifted out of the dialog
    // (e.g. the user clicked the scope artwork).
    document.addEventListener('keydown', (event) => {
        if (!finished && event.key === 'Escape') {
            event.preventDefault();
            finish();
        }
    });

    steps.forEach((step, i) => {
        step.setAttribute('aria-hidden', i === 0 ? 'false' : 'true');
    });
    progressSegments.forEach((segment, i) => segment.classList.toggle('is-on', i === 0));
    focusStep();
}
