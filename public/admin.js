(function () {
const ref = document.getElementById('status-update-id');
const state = document.getElementById('status-update-state');
const hint = document.getElementById('status-update-hint');
if (!ref || !state || !hint) return;
const sync = function () {
const option = ref.options[ref.selectedIndex];
const managed = option && option.dataset.managed === '1';
Array.prototype.forEach.call(state.options, function (item) {
if (item.value === 'resolved') item.disabled = managed;
});
if (managed && state.value === 'resolved') state.value = 'monitoring';
hint.textContent = managed
? 'This record belongs to the maintenance switch. Use Mark monitoring here; turn maintenance off to resolve it.'
: '';
hint.style.display = managed ? 'block' : 'none';
};
ref.addEventListener('change', sync);
sync();
})();
