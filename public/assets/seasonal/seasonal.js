// ATASOFT ATC24 Radar 10.0.0 - seasonal badge (Christmas / New Year).
//
// Self-contained: injecting this script is enough (the CSS link is added too
// if the page did not load it). It shows one subtle pill in the lower-left
// corner during the seasonal window:
//   - Christmas: December 1 .. December 26
//   - New Year:  December 27 .. January 3
// A query parameter ?season=christmas|newyear previews a season any time;
// ?season=off hides the badge. Dismissing stores a choice for this browser
// session/season in localStorage, so the overlay never returns unwanted.
(function () {
    'use strict';
    var BASE = (function () {
        var script = document.currentScript;
        var src = script && script.src ? script.src : '';
        var cut = src.indexOf('assets/seasonal/');
        return cut >= 0 ? src.slice(0, cut + 'assets/seasonal/'.length) : 'public/assets/seasonal/';
    })();

    var params = new URLSearchParams(window.location.search);
    var forced = (params.get('season') || '').toLowerCase();
    if (forced === 'off' || forced === '0' || forced === 'none') return;

    function pickSeason(now) {
        var month = now.getMonth() + 1;
        var day = now.getDate();
        if (month === 12 && day >= 1 && day <= 26) return 'christmas';
        if ((month === 12 && day >= 27) || (month === 1 && day <= 3)) return 'newyear';
        return '';
    }

    var season = (forced === 'christmas' || forced === 'newyear') ? forced : pickSeason(new Date());
    if (!season) return;

    var KEY = 'atasoft_seasonal_dismissed_v1';
    var year = new Date().getFullYear();
    try {
        if (localStorage.getItem(KEY) === season + ':' + year) return;
    } catch (_) { /* private mode: show once per load */ }

    var COPY = {
        christmas: {
            file: 'christmas-tower',
            pill: 'Season\'s greetings from ATC24 Radar',
            title: 'Merry Christmas from ATASOFT',
            text: 'Clear skies, calm frequencies and safe landings from the whole ATC24 Radar team.'
        },
        newyear: {
            file: 'new-year-runway',
            pill: 'Happy New Year from ATC24 Radar',
            title: 'Happy New Year',
            text: 'New year, same steady hand on the scope. Best wishes from the ATC24 Radar team.'
        }
    };

    function ensureCss() {
        if (document.querySelector('link[data-seasonal-css]')) return;
        if (Array.prototype.some.call(document.querySelectorAll('link[rel="stylesheet"]'), function (link) {
            return /seasonal\.css/.test(link.getAttribute('href') || '');
        })) return;
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = BASE + 'seasonal.css?v=444292522';
        link.setAttribute('data-seasonal-css', '');
        document.head.appendChild(link);
    }

    function htmlEscape(value) {
        return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function reducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function build() {
        if (document.querySelector('.seasonal-badge')) return;
        ensureCss();
        var copy = COPY[season];
        var wrap = document.createElement('div');
        wrap.className = 'seasonal-badge';
        wrap.setAttribute('data-season', season);
        var still = BASE + copy.file + '.webp';
        var animated = BASE + copy.file + '.gif';
        wrap.innerHTML =
            '<div class="seasonal-card" role="dialog" aria-label="' + htmlEscape(copy.title) + '" hidden>' +
                '<button type="button" class="seasonal-card__close" aria-label="Close seasonal message">\u00d7</button>' +
                '<img class="seasonal-card__art" alt="' + htmlEscape(copy.title) + '" width="1200" height="648" loading="lazy">' +
                '<p class="seasonal-card__title">' + htmlEscape(copy.title) + '</p>' +
                '<p class="seasonal-card__text">' + htmlEscape(copy.text) + '</p>' +
            '</div>' +
            '<button type="button" class="seasonal-badge__button" aria-expanded="false">' +
                '<img class="seasonal-badge__thumb" alt="" width="34" height="22" loading="lazy">' +
                '<span class="seasonal-badge__dot" aria-hidden="true"></span>' +
                '<span>' + htmlEscape(season === 'christmas' ? 'CHRISTMAS' : 'NEW YEAR') + '</span>' +
            '</button>';

        var button = wrap.querySelector('.seasonal-badge__button');
        var card = wrap.querySelector('.seasonal-card');
        var art = wrap.querySelector('.seasonal-card__art');
        var thumb = wrap.querySelector('.seasonal-badge__thumb');
        var close = wrap.querySelector('.seasonal-card__close');
        thumb.src = still;

        function dismiss() {
            try { localStorage.setItem(KEY, season + ':' + year); } catch (_) { /* ignore */ }
            wrap.remove();
        }

        function setOpen(open) {
            card.hidden = !open;
            button.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) {
                art.src = reducedMotion() ? still : animated;
            } else {
                art.removeAttribute('src');
            }
        }

        button.addEventListener('click', function () {
            setOpen(card.hidden);
        });
        close.addEventListener('click', function (event) {
            event.stopPropagation();
            dismiss();
        });
        card.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') {
                setOpen(false);
                button.focus();
            }
        });
        document.body.appendChild(wrap);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', build, { once: true });
    } else {
        build();
    }
})();
