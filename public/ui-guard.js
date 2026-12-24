/* ATASOFT — small interaction guards shared by admin, account, consent and the
 * API playground. Kept in one external file so CSP does not need inline event
 * handlers (onclick/onsubmit/onerror) anywhere on those pages.
 *
 *   data-confirm="message"        on a <form>: confirm before submit
 *   data-submit-form="form-id"    on a link/button: submit that form instead
 *   data-fallback-src="url"       on an <img>: swap to this URL on error
 *   data-hide-on-error            on an <img>: hide it when it fails to load
 */
(function () {
    'use strict';

    document.addEventListener('submit', function (event) {
        var form = event.target;
        if (!form || !form.getAttribute) return;
        var message = form.getAttribute('data-confirm');
        if (message && !window.confirm(message)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.defaultPrevented) return;
        // Loading state: the page is about to navigate, so mark the form and
        // its submit buttons busy for the whole round trip.
        form.setAttribute('aria-busy', 'true');
        var buttons = form.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]');
        for (var i = 0; i < buttons.length; i++) {
            var button = buttons[i];
            if (button.disabled) continue;
            button.classList.add('is-busy');
            if (!button.hasAttribute('data-busy-label')) {
                button.setAttribute('data-busy-label', button.tagName === 'INPUT' ? button.value : button.textContent);
                if (button.tagName === 'INPUT') {
                    button.value = 'Working...';
                } else {
                    button.textContent = 'Working...';
                }
            }
        }
    }, true);

    document.addEventListener('click', function (event) {
        var target = event.target;
        var trigger = target && target.closest ? target.closest('[data-submit-form]') : null;
        if (!trigger) return;
        if (trigger.tagName === 'A' && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) {
            return;
        }
        var form = document.getElementById(trigger.getAttribute('data-submit-form'));
        if (!form) return;
        event.preventDefault();
        if (typeof form.requestSubmit === 'function') {
            form.requestSubmit();
        } else {
            form.submit();
        }
    });

    // Error events do not bubble, so listen in the capture phase.
    document.addEventListener('error', function (event) {
        var img = event.target;
        if (!img || img.tagName !== 'IMG') return;
        var fallback = img.getAttribute('data-fallback-src');
        if (fallback) {
            if (img.getAttribute('src') !== fallback) img.src = fallback;
            return;
        }
        if (img.hasAttribute('data-hide-on-error')) img.style.visibility = 'hidden';
    }, true);
})();
