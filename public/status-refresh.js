(function () {
var nodes = document.querySelectorAll('[data-status-live]');
if (!nodes.length) return;
var metrics = document.querySelector('.status-metrics');
var updated = document.querySelector('.status-updated');
var note = document.createElement('span');
note.className = 'status-refresh';
note.setAttribute('role', 'status');
if (updated) updated.appendChild(note);
function state(kind, text) {
if (metrics) metrics.setAttribute('aria-busy', kind === 'loading' ? 'true' : 'false');
note.className = 'status-refresh' + (kind ? ' is-' + kind : '');
note.textContent = text || '';
}
function paint(data) {
if (!data || !data.ok) return false;
nodes.forEach(function (node) {
var key = node.getAttribute('data-status-live');
if (key === 'open') { node.textContent = String(data.open_count || 0); return; }
var value = data.live && data.live[key];
node.textContent = (value === null || value === undefined) ? '—' : String(value);
});
return true;
}
function tick() {
state('loading', 'Refreshing live figures…');
fetch('/api-status', { credentials: 'same-origin', cache: 'no-store' })
.then(function (response) { return response.ok ? response.json() : null; })
.then(function (data) {
if (paint(data)) { state('', ''); return; }
state('error', 'Live figures could not be refreshed — showing the last server snapshot.');
})
.catch(function () {
state('error', 'Live figures could not be refreshed — showing the last server snapshot.');
});
}
window.setInterval(tick, 30000);
tick();
})();
