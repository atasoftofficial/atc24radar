import {
    loadControllerProfile,
    saveControllerProfile,
    serializeProfileStore,
} from '../profiles.js?v=444292522';
import { DECLUTTER_KEY } from '../declutter.js?v=444292522';
import { STORE_KEYS } from './uiShared.js?v=444292522';

const SLOTS = ['GND', 'TWR', 'CTR'];

export function renderProfiles(api) {
    const state = api.state;
    const slot = state.profileSlot;
    const saved = loadControllerProfile(state.profiles, slot);
    const chips = SLOTS.map((name) => `<button class="v101-btn ${slot === name ? 'primary' : ''}" data-v101="profile-slot" data-slot="${name}">${name}</button>`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>CONTROLLER PROFILES</b> · separate radar layout for GND, TWR and CTR</div>
<div class="v101-row">${chips}</div>
<div class="v101-row">SLOT <b>${slot}</b> · CURRENT RANGE ${Number(api.currentRange()).toFixed(1)} NM</div>
<div class="v101-row ${saved ? 'v101-cyan' : 'v101-muted'}">${saved ? `SAVED RANGE ${saved.range.toFixed(1)} NM` : 'NO SAVED LAYOUT FOR THIS POSITION'}</div>
<div class="v101-row"><button class="v101-btn primary" data-v101="profile-save">SAVE CURRENT LAYOUT</button>
<button class="v101-btn" data-v101="profile-load" ${saved ? '' : 'disabled'}>LOAD SAVED LAYOUT</button></div>
<div class="v101-row v101-muted">A profile stores the radar range and declutter mode for that position; loading applies them to this browser.</div>
</div>`;
}

export function handleProfiles(api, action, target) {
    const state = api.state;
    if (action === 'profile-slot') {
        state.profileSlot = String(target.getAttribute('data-slot') || 'GND');
    } else if (action === 'profile-save') {
        state.profiles = saveControllerProfile(state.profiles, state.profileSlot, { range: api.currentRange() });
        api.writeStore(STORE_KEYS.profiles, serializeProfileStore(state.profiles));
    } else if (action === 'profile-load') {
        const saved = loadControllerProfile(state.profiles, state.profileSlot);
        if (!saved) return false;
        api.writeStore(STORE_KEYS.range, String(saved.range));
        api.state.declutterOn = true;
        api.writeStore(DECLUTTER_KEY, '1');
        api.applyRadarZoom(Math.max(0.05, Math.min(20, 20 / saved.range)));
    } else {
        return false;
    }
    return true;
}
