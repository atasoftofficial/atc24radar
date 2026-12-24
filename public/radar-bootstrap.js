(function () {
    var node = document.getElementById('atasoft-bootstrap');
    if (!node) return;
    var data;
    try {
        data = JSON.parse(node.textContent || '{}');
    } catch (err) {
        return;
    }
    if (data.session) window.ATASOFT_SESSION = data.session;
    window.ATASOFT_CSRF = data.csrf || '';
    window.ATASOFT_API_BASE = data.api_base || '';
    if (typeof window.ATASOFT_API_HOST === 'undefined') window.ATASOFT_API_HOST = data.api_host || null;
    window.ATASOFT_REPLAY_PAGE = Boolean(data.replay_page);
})();
