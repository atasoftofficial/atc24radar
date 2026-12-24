(function () {
var el = document.getElementById('temp-countdown');
if (!el) return;
var expires = Number(el.getAttribute('data-expires-at') || 0);
var serverNow = Number(el.getAttribute('data-server-now') || 0);
var clientStart = Math.floor(Date.now() / 1000);
var status = document.getElementById('temp-status');
function pad(value) { return String(value).padStart(2, '0'); }
function tick() {
var current = serverNow + (Math.floor(Date.now() / 1000) - clientStart);
var left = Math.max(0, expires - current);
el.textContent = pad(Math.floor(left / 3600)) + ':' + pad(Math.floor((left % 3600) / 60)) + ':' + pad(left % 60);
if (left <= 0) {
el.classList.add('is-expired');
if (status) status.textContent = 'Expired - temporary access has ended. The server enforces this independently of the browser.';
}
}
tick();
setInterval(tick, 1000);
})();
(function () {
var button = document.getElementById('temp-browser-test');
var result = document.getElementById('temp-browser-result');
if (!button || !result) return;
button.addEventListener('click', async function () {
button.disabled = true;
result.className = 'api-test-result is-pending';
result.textContent = 'Testing /api/controllers...';
try {
var response = await fetch('/api/controllers', {
headers: { 'Accept': 'application/json' },
cache: 'no-store',
credentials: 'same-origin'
});
var body = await response.json().catch(function () { return null; });
if (response.ok) {
var count = Array.isArray(body) ? body.length : 0;
result.className = 'api-test-result is-ok';
result.textContent = 'HTTP ' + response.status + ' · ' + count + ' controller' + (count === 1 ? '' : 's') + ' returned.';
} else {
var error = body && body.error ? body.error : {};
result.className = 'api-test-result is-bad';
result.textContent = 'HTTP ' + response.status + (error.code ? ' · ' + error.code : '') + (error.message ? ' — ' + error.message : '');
}
} catch (error) {
result.className = 'api-test-result is-bad';
result.textContent = 'The browser test could not reach the API: ' + String(error);
} finally {
button.disabled = false;
}
});
})();
