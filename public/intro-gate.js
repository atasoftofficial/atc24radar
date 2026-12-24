(function () {
    try {
        var seen = window.localStorage.getItem('atasoft_intro_seen') === '1';
        var replay = /(?:^|[?&])intro=1(?:&|$)/.test(window.location.search);
        if (seen && !replay) document.documentElement.classList.add('intro-skip');
    } catch (err) {}
})();
