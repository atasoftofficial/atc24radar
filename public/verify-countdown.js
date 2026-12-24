(function () {
var button = document.querySelector('.auth-discord-verify[data-remaining]');
if (!button) return;
var label = button.querySelector('.auth-button-label');
var icon = button.querySelector('.auth-button-icon');
var base = button.getAttribute('data-label') || 'Check again';
var form = button.closest('form');
if (form) {
form.addEventListener('submit', function () {
if (button.disabled) return;
button.disabled = true;
button.classList.add('is-checking');
button.setAttribute('aria-busy', 'true');
if (label) label.textContent = 'Checking several Roblox APIs…';
if (icon) icon.textContent = '◷';
var note = document.querySelector('.auth-rate-text');
if (note) note.textContent = 'This can take longer than usual — we poll several Roblox APIs in the background. Stay on this page.';
});
}
var remaining = parseInt(button.getAttribute('data-remaining'), 10) || 0;
if (remaining <= 0) return;
button.disabled = true;

function tick() {
if (remaining <= 0) {
button.disabled = false;
if (label) label.textContent = base;
if (icon) icon.textContent = '↻';
return;
}
if (label) label.textContent = base + ' in ' + remaining + 's';
remaining -= 1;
window.setTimeout(tick, 1000);
}
tick();
}());
