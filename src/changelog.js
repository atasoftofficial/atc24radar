document.addEventListener('DOMContentLoaded', () => {
(function () {
    const CURRENT_VERSION = 'atasoft-10.0.0';
    const STORAGE_KEY = 'atasoft_changelog_seen_version';
    const overlay = document.getElementById('changes-overlay');

    if (!overlay) return;

    try {
        const seenVersion = localStorage.getItem(STORAGE_KEY);
        const forceOpen = /[?&]changelog=1\b/.test(location.search);
        if (forceOpen || !seenVersion) {
            overlay.classList.add('show');
        } else {
            overlay.classList.remove('show');
        }
    } catch (e) {}     
    // ^^^ if the stored seen version equals CURRENT_VERSION, hide the overlay (the user already saw it and decided to close it.)
    // Otherwise show it. If no value exists (first run) we show the overlay. we also localStorage errors as "error handling".  -awdev1 11/04/2024
    const closeBtn = overlay.querySelector('.close-svg');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            try { localStorage.setItem(STORAGE_KEY, CURRENT_VERSION); } catch (e) {}
            overlay.classList.remove('show');
        });
    }// also close the log on escape key for fun

    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && overlay.classList.contains('show')) {
            try { localStorage.setItem(STORAGE_KEY, CURRENT_VERSION); } catch (e) {}
            overlay.classList.remove('show');
        }
    });
})();

});
