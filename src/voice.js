// =====================================================================
// ATASOFT ATC24 Radar - robot voice
// ---------------------------------------------------------------------
// One voice for the events a controller asked to HEAR rather than read:
//
//   * the full ATIS, one second after its notification, read end to end;
//   * "You're now Barthelemy" when a position is claimed;
//   * "You're Queued Barthelemy, 5th in line" when your name is in a queue;
//   * "Rockford Tower is online" when a position at the worked field appears;
//   * airspace entry / exit calls, at a lower volume than the rest.
//
// The browser's own speechSynthesis is used: no audio files, no network, no
// per-message download. A US English voice is preferred (US male first), the
// utterance language is always en-US, and the pitch/rate are set low and flat
// so it reads like the automated FAA ATIS voice, not a presenter.
//
// Settings -> Notifications controls each event's own voice switch and volume
// in localStorage; every event defaults to ON, with airspace quieter than
// ATIS/queue/online. The /atis page's TEST VOICE button bypasses the master
// switch (force:true) so a controller can always check the audio path.
// =====================================================================

import { buildAtisBroadcast, SAMPLE_ATIS_ENTRY, SAMPLE_ATIS_TEXT, spokenIcao, spokenDigits, naturaliseAirportNames } from './arrivalBriefing.js?v=804894396';
import { expandAirlineCallsigns } from './airlineSpeech.js?v=804894396';
import { isCallsignLike, spokenCallsign } from './callsignSpeech.js?v=804894396';
import { enqueueSpeech, shiftSpeech, clearSpeech, speechPriority, isStaleSpeech } from './speechQueue.js?v=804894396';
import { setVoiceDensityCount, voiceRateMultiplier, getVoiceDensitySettings, setVoiceDensitySettings } from './voiceDensity.js?v=804894396';

const STORAGE_KEY = 'atasoft_voice_auto_read';
const VOLUME_KEY = 'atasoft_voice_volume';
const NOTIFICATION_KEY = 'atasoft_voice_notification_prefs';
const VOICE_RATE = 0.84;
// Traffic is read 0.5x faster than every other announcement. A conflict is
// time-critical and its sentence is short; the controller must hear it before
// the pair closes, not after. ATIS and the other cards keep the slow voice.
const TRAFFIC_RATE = Math.min(2, VOICE_RATE * 1.5);
const VOICE_PITCH = 0.5;

// Per-event voice settings. Every event defaults to readable; airspace calls
// stay quieter than ATIS/queue/online, and each row can be switched off or
// re-levelled in Settings -> Notifications.
const NOTIFICATION_DEFAULTS = {
    atis: { enabled: true, volume: 95 },
    claim: { enabled: true, volume: 95 },
    queue: { enabled: true, volume: 95 },
    online: { enabled: true, volume: 95 },
    airspace: { enabled: true, volume: 50 },
    traffic: { enabled: true, volume: 100 },
    fpl: { enabled: true, volume: 90 },
    surface: { enabled: true, volume: 90 },
};
const NOTIFICATION_KIND_BY_EVENT = {
    atis: 'atis', claim: 'claim', queue: 'queue', online: 'online',
    in: 'airspace', out: 'airspace', airspace: 'airspace',
    traffic: 'traffic', fpl: 'fpl', goaround: 'traffic',
    approach: 'surface', final: 'surface', handoff: 'surface',
    stop: 'surface', vacate: 'surface', runway: 'surface', surface: 'surface',
};

let autoRead = true;
let masterVolume = 1;
let lastSpoken = new Map(); // key -> epoch ms
let pendingTimers = new Set();
// Our own bounded queue. speechSynthesis's queue is unbounded, so old readbacks
// would otherwise play after the condition that caused them has gone.
const speechQueue = [];
let speechBusy = false;

function pumpSpeech(synth) {
    if (speechBusy || !synth) return;
    // Item 7: skip notifications that went stale while waiting in the queue.
    // Queue / queue-order announcements and emergencies are never skipped.
    let item = null;
    while ((item = shiftSpeech(speechQueue))) {
        if (isStaleSpeech(item, Date.now())) continue;
        break;
    }
    if (!item) return;
    speechBusy = true;
    const finish = () => {
        speechBusy = false;
        pumpSpeech(synth);
    };
    item.utterance.onend = finish;
    item.utterance.onerror = finish;
    try {
        synth.speak(item.utterance);
    } catch (_) {
        finish();
    }
}

export function setActiveAircraftCount(count) {
    return setVoiceDensityCount(count);
}

function clampNotificationVolume(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.round(Math.min(100, Math.max(0, number)));
}

function loadNotificationPrefs() {
    const out = {};
    for (const [kind, defaults] of Object.entries(NOTIFICATION_DEFAULTS)) {
        out[kind] = { enabled: defaults.enabled, volume: defaults.volume };
    }
    try {
        const raw = typeof localStorage !== 'undefined'
            ? JSON.parse(localStorage.getItem(NOTIFICATION_KEY) || 'null')
            : null;
        if (raw && typeof raw === 'object') {
            for (const kind of Object.keys(out)) {
                const saved = raw[kind];
                if (!saved || typeof saved !== 'object') continue;
                if (typeof saved.enabled === 'boolean') out[kind].enabled = saved.enabled;
                out[kind].volume = clampNotificationVolume(saved.volume, out[kind].volume);
            }
        }
    } catch (_) { /* private mode: defaults apply */ }
    return out;
}

let notificationPrefs = loadNotificationPrefs();

function saveNotificationPrefs(storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
        if (store) store.setItem(NOTIFICATION_KEY, JSON.stringify(notificationPrefs));
    } catch (_) { /* quota/private mode: this session still applies */ }
}

/** Maps a card kind ('in', 'fpl', ...) to a Settings -> Notifications row. */
export function notificationKindFor(kind) {
    const key = String(kind || '').toLowerCase();
    return NOTIFICATION_KIND_BY_EVENT[key] || (NOTIFICATION_DEFAULTS[key] ? key : 'surface');
}

export function getNotificationPref(kind) {
    const category = notificationKindFor(kind);
    return { ...notificationPrefs[category] };
}

export function setNotificationPref(kind, patch = {}, storage) {
    const category = notificationKindFor(kind);
    const current = notificationPrefs[category] || NOTIFICATION_DEFAULTS.surface;
    notificationPrefs[category] = {
        enabled: patch.enabled == null ? current.enabled : !!patch.enabled,
        volume: clampNotificationVolume(patch.volume, current.volume),
    };
    saveNotificationPrefs(storage);
    return { ...notificationPrefs[category] };
}

try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) autoRead = saved === 'true';
    const volume = parseFloat(localStorage.getItem(VOLUME_KEY));
    if (Number.isFinite(volume) && volume >= 0 && volume <= 1) masterVolume = volume;
} catch (_) { /* private mode: defaults apply for this session */ }

export function isVoiceAutoRead() {
    return autoRead;
}

export function setVoiceAutoRead(enabled, storage) {
    autoRead = !!enabled;
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
        if (store) store.setItem(STORAGE_KEY, String(autoRead));
    } catch (_) { /* quota/private mode: the session setting still applies */ }
    if (!autoRead) cancelSpeech();
    return autoRead;
}

export function getVoiceVolume() {
    return masterVolume;
}

export function setVoiceVolume(value, storage) {
    const volume = Number(value);
    if (!Number.isFinite(volume)) return masterVolume;
    masterVolume = Math.min(1, Math.max(0, volume));
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    try {
        if (store) store.setItem(VOLUME_KEY, String(masterVolume));
    } catch (_) {}
    return masterVolume;
}

function synthesis() {
    if (typeof window === 'undefined') return null;
    return window.speechSynthesis || null;
}

function availableVoices() {
    const synth = synthesis();
    if (!synth || typeof synth.getVoices !== 'function') return [];
    try {
        return synth.getVoices() || [];
    } catch (_) {
        return [];
    }
}

let selectedVoice = null;
let voiceListBound = false;

/**
 * Picks the most machine-like English male voice the platform offers.
 *
 * Cloud "Natural"/"Online" voices are never eligible. They are the ones that
 * made the same notification sound like David one minute and a neural AI voice
 * the next; the scope must always use the flat, desktop FAA-style delivery.
 */
function pickVoice(voices) {
    const all = Array.isArray(voices) ? voices : [];
    const robotic = all.filter(voice => {
        const name = String(voice.name || '');
        return !/natural|online|neural|google|premium|enhanced/i.test(name);
    });
    // If the platform offers only Natural/Google voices, use none. Falling
    // back to the full list is exactly how an AI voice got selected before.
    if (!robotic.length) return null;
    const us = robotic.filter(voice => /^en[-_]US$/i.test(String(voice.lang || '')));
    const english = robotic.filter(voice => /^en([-_]|$)/i.test(String(voice.lang || '')));
    const pool = us.length ? us : (english.length ? english : robotic);
    // US male desktop voices first; Microsoft David is the usual Windows en-US
    // voice and is the closest to the flat, synthesized FAA ATIS delivery.
    const preferredNames = [
        'Microsoft David', 'Microsoft Guy', 'Microsoft Mark',
        'Microsoft Christopher', 'Microsoft Eric', 'Microsoft Steffan',
        'Microsoft Ryan', 'Microsoft George',
    ];
    for (const wanted of preferredNames) {
        const found = pool.find(voice => String(voice.name || '').toLowerCase().includes(wanted.toLowerCase()));
        if (found) return found;
    }
    const female = /zira|hazel|aria|jenny|sonia|libby|michelle|eva|susan|linda|heera|samantha|victoria|karen|moira|tessa|fiona/i;
    const byLang = pool.find(voice => /^en[-_]US$/i.test(String(voice.lang || ''))
        && !female.test(String(voice.name || '')))
        || pool.find(voice => /^en/i.test(String(voice.lang || ''))
            && !female.test(String(voice.name || '')));
    return byLang || null;
}

/**
 * One voice for EVERY announcement. The browser can populate getVoices()
 * asynchronously, and selecting per utterance made the first claim ("You're
 * now I B C C") use the system default while a later ATIS used a different
 * voice. Pick once, remember it, and only fall back to the browser default if
 * the platform genuinely has no voice list.
 */
function preferredVoice() {
    if (selectedVoice) return selectedVoice;
    const voices = availableVoices();
    if (!voices.length) return null;
    selectedVoice = pickVoice(voices);
    return selectedVoice;
}

function bindVoiceList() {
    if (voiceListBound) return;
    const synth = synthesis();
    if (!synth) return;
    voiceListBound = true;
    const refresh = () => {
        if (selectedVoice) return;
        const voices = availableVoices();
        if (voices.length) selectedVoice = pickVoice(voices);
    };
    try {
        if (typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', refresh);
        else synth.onvoiceschanged = refresh;
    } catch (_) {}
    refresh();
}

// Four-letter UPPERCASE words that are aviation terms, not ICAO codes. They
// must stay words even though an unknown ICAO code now falls back to NATO.
const SPOKEN_AS_WORD = new Set(['ATIS', 'WIND', 'INFO']);

export function expandForSpeech(text) {
    const raw = String(text == null ? '' : text).trim();
    // A callsign on its own is never left to the TTS engine's guess: TAWJY is
    // five NATO letters and N56T82 is letters and digits one by one.
    if (isCallsignLike(raw)) return spokenCallsign(raw);
    // "CPA" in a traffic card is the closest point of approach, not the
    // Cathay airline code. Say the words before the airline expander sees a
    // bare three-letter designator.
    const source = raw.replace(/\bCPA\b/g, 'closest approach');
    // Long names already spelled out in a card ("contact Saint Barthélemy
    // Control") are reduced to the same short name a code would say, so a
    // handoff line and its airport code never disagree.
    return naturaliseAirportNames(expandAirlineCallsigns(source))
        // The advice arrow is a printed separator, not a word: "-> 1.2 NM"
        // reads "to 1.2 NM", never "greater than".
        .replace(/->/g, 'to')
        // A position label such as IRFD_TWR is read as "Rockford Tower",
        // never "IRFD underscore TWR".
        .replace(/\b([A-Z]{4})_(TWR|GND|CTR|APP|DEL)\b/g, (_, icao, position) => `${spokenIcao(icao)} ${positionWord(position)}`)
        // Hyphenated letter codes are always spelled: A-B -> Alpha Bravo.
        // Do not include spaces here: "ATIS WIND" is two words, not a code.
        .replace(/\b([A-Z]{1,4}(?:-[A-Z]{1,4})+)\b/g, (whole, code) => {
            const spoken = spokenIcao(code);
            return spoken === code ? whole : spoken;
        })
        // A bare airport/centre code ("IRFD airspace", "IBCC Tower") uses its
        // spoken name when known, and NATO letters when unknown. Keep genuine
        // uppercase words such as ATIS/WIND as words.
        .replace(/\b([A-Z]{4})\b/g, (whole, code) => {
            if (SPOKEN_AS_WORD.has(code)) return whole;
            const spoken = spokenIcao(code);
            return spoken === code ? whole : spoken;
        })
        // VHF frequencies are read digit by digit around an explicit decimal:
        // 118.100 -> one one eight decimal one zero zero. Pad 119.3 to 119.300.
        .replace(/\b(1[0-3]\d)\.(\d{1,3})\b/g, (_, integer, fraction) => `${spokenDigits(integer)} decimal ${spokenDigits(fraction.padEnd(3, '0'))}`)
        // Traffic-card units are words on the radio, not abbreviations:
        // HDG 204 -> heading two zero four, 1.3 NM -> 1.3 nautical miles,
        // 1000 ft -> 1000 feet, 274 kt -> 274 knots, 32 s -> 32 seconds.
        .replace(/\bHDG\s*(\d{1,3})\b/g, (_, heading) => `heading ${spokenDigits(String(heading).padStart(3, '0'))}`)
        .replace(/\bNM\b/g, 'nautical miles')
        .replace(/\bFT\b/gi, 'feet')
        .replace(/\bkt\b/gi, 'knots')
        .replace(/\b(\d+)\s*s\b/g, '$1 seconds')
        .replace(/\bTWR\b/g, 'Tower')
        .replace(/\bGND\b/g, 'Ground')
        .replace(/\bCTR\b/g, 'Center')
        .replace(/\bAPP\b/g, 'Approach')
        .replace(/\bDEL\b/g, 'Delivery')
        .replace(/\bFL(\d{2,3})\b/g, (_, digits) => `Flight level ${digits.split('').map(d => ({
            '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
            '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
        }[d] || d)).join(' ')}`)
        .replace(/\s+/g, ' ')
        .trim();
}

function positionWord(position) {
    return {
        TWR: 'Tower', GND: 'Ground', CTR: 'Center', APP: 'Approach', DEL: 'Delivery',
    }[String(position || '').toUpperCase()] || String(position || '');
}

/** "IBCC" -> "Barthelemy"; "IRFD_TWR" -> "Rockford Tower". */
export function spokenLabel(label) {
    const text = String(label == null ? '' : label).trim().toUpperCase().replace(/^_+|_+$/g, '');
    if (!text) return '';
    const match = text.match(/^([A-Z]{4})[_\s-]*([A-Z]{3,4})$/);
    if (match) {
        const name = spokenIcao(match[1]);
        const role = positionWord(match[2]);
        // "ICCC CTR" is the generic Centre station: "Center", not "Center Center".
        return name === role ? name : `${name} ${role}`;
    }
    if (/^[A-Z]{4}$/.test(text) || /^[A-Z0-9]{1,4}(?:[-\s][A-Z0-9]{1,4})+$/.test(text)) return spokenIcao(text);
    return text.replace(/_/g, ' ');
}

export function ordinal(value) {
    const n = Math.max(0, parseInt(value, 10) || 0);
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10]) || 'th'}`;
}

/**
 * Speaks one sentence. Returns true when it was handed to the speech
 * synthesiser. `force` bypasses the auto-read switch (the /atis test button).
 * `key` is a de-duplication key so the same ATIS letter or the same traffic
 * advice is not read twice in a row.
 */
export function speak(text, options = {}) {
    const sentence = expandForSpeech(text);
    if (!sentence) return false;
    if (!autoRead && !options.force) return false;

    const synth = synthesis();
    if (!synth || typeof window === 'undefined' || typeof window.SpeechSynthesisUtterance !== 'function') {
        return false;
    }
    // Chrome may pause the synthesiser until a user gesture; resuming here is
    // harmless when it is already running and lets an ATIS readback start on
    // the first event after the controller has touched the scope.
    try { if (typeof synth.resume === 'function') synth.resume(); } catch (_) {}

    // getVoices() can be empty for a moment after page load. Do not let the
    // first claim fall back to a different system voice while a later ATIS uses
    // the chosen one: wait briefly for the voice list, then speak with the same
    // cached voice either way.
    if (!selectedVoice && !availableVoices().length && !options.voiceWait) {
        const timer = setTimeout(() => {
            pendingTimers.delete(timer);
            speak(text, { ...options, voiceWait: true });
        }, 400);
        pendingTimers.add(timer);
        return true;
    }
    const selected = preferredVoice();
    // No robotic desktop voice means no announcement. The browser default can
    // be a Natural/Google/AI voice, and the user asked for one FAA-style male
    // delivery, never a different model between sentences.
    if (!selected) return false;

    const key = options.key ? String(options.key) : '';
    const now = Date.now();
    const cooldownMs = Number.isFinite(options.cooldownMs) ? options.cooldownMs : 2500;
    if (key) {
        const last = lastSpoken.get(key);
        if (last && now - last < cooldownMs) return false;
        lastSpoken.set(key, now);
        // Keep the de-duplication map bounded on a long shift.
        if (lastSpoken.size > 80) {
            const oldest = [...lastSpoken.entries()].sort((a, b) => a[1] - b[1]).slice(0, 20);
            for (const [oldKey] of oldest) lastSpoken.delete(oldKey);
        }
    }

    if (options.interrupt) {
        clearSpeech(speechQueue);
        speechBusy = false;
        try { synth.cancel(); } catch (_) {}
    }

    const utterance = new window.SpeechSynthesisUtterance(sentence);
    utterance.voice = selected;
    // The requested ATIS accent is US English for every announcement, even when
    // the only installed voice is a fallback.
    try { utterance.lang = 'en-US'; } catch (_) {}
    const volume = Number(options.volume);
    utterance.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1)) * masterVolume;
    const baseRate = Number.isFinite(options.rate) ? options.rate : VOICE_RATE;
    // A busy airspace reads faster. The factor is 1 until the configured
    // threshold is reached (10 aircraft by default).
    utterance.rate = Math.min(2.6, baseRate * voiceRateMultiplier(!!options.trafficAlert));
    utterance.pitch = Number.isFinite(options.pitch) ? options.pitch : VOICE_PITCH;

    const priority = Number.isFinite(options.priority)
        ? options.priority
        : speechPriority(options.kind || (options.trafficAlert ? 'traffic' : 'ordinary'));
    const queued = enqueueSpeech(speechQueue, {
        utterance, priority,
        kind: String(options.kind || (options.trafficAlert ? 'traffic' : '')),
        queuedAt: Date.now(),
        exempt: options.exempt === true,
        maxAgeMs: Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : undefined,
    });
    if (!queued.accepted) return false;
    pumpSpeech(synth);
    return true;
}

/** Speaks only when the event's own Notifications row is enabled. */
function voiceFor(kind, text, options = {}) {
    const category = notificationKindFor(kind);
    const pref = notificationPrefs[category] || NOTIFICATION_DEFAULTS.surface;
    if (!pref.enabled) return false;
    // Carry the event kind so queue / queue-order announcements stay exempt
    // from the stale-sentence skip in pumpSpeech().
    return speak(text, { ...options, kind: options.kind || category, volume: pref.volume / 100 });
}

export function cancelSpeech() {
    const synth = synthesis();
    clearSpeech(speechQueue);
    speechBusy = false;
    if (synth && typeof synth.cancel === 'function') {
        try { synth.cancel(); } catch (_) {}
    }
    for (const timer of pendingTimers) clearTimeout(timer);
    pendingTimers.clear();
}

function later(callback, delayMs) {
    if (!(delayMs > 0)) {
        callback();
        return null;
    }
    const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        callback();
    }, delayMs);
    pendingTimers.add(timer);
    return timer;
}

/**
 * Reads a published ATIS one second after its notification. The delay is the
 * requested one: the card/chime lands first, then the whole report is read,
 * and `interrupt` is false so an in-progress read is finished rather than cut.
 */
export function announceAtisChange(entry, options = {}) {
    if (!entry) return false;
    const delay = Number.isFinite(options.delayMs) ? options.delayMs : 1000;
    const text = buildAtisBroadcast(entry, { spoken: true });
    const key = `atis:${entry.airport || ''}:${entry.letter || ''}`;
    later(() => {
        // Check the row again when the delayed readback actually starts, so
        // switching ATIS off during the one-second card delay stays silent.
        voiceFor('atis', text, {
            key,
            cooldownMs: 120000,
            interrupt: false,
            force: !!options.force,
        });
    }, delay);
    return true;
}

/** The /atis TEST VOICE button: the exact sample, always spoken. */
export function speakAtisSample(options = {}) {
    const text = buildAtisBroadcast(SAMPLE_ATIS_ENTRY, { spoken: true });
    return speak(text || SAMPLE_ATIS_TEXT, {
        volume: 0.95,
        force: true,
        interrupt: true,
        key: `atis-sample:${Date.now()}`,
        cooldownMs: 0,
        ...options,
    });
}

export function announceClaim(label) {
    const spoken = spokenLabel(label);
    if (!spoken) return false;
    return voiceFor('claim', `You're now ${spoken}.`, {
        interrupt: true,
        key: `claim:${label}`,
        cooldownMs: 5000,
    });
}

export function announceQueue(label, place) {
    const spoken = spokenLabel(label);
    if (!spoken) return false;
    return voiceFor('queue', `You're Queued ${spoken}, ${ordinal(place)} in line.`, {
        interrupt: true,
        key: `queue:${label}:${place}`,
        cooldownMs: 8000,
    });
}

export function announceOnline(label) {
    const spoken = spokenLabel(label);
    if (!spoken) return false;
    return voiceFor('online', `${spoken} Is Online.`, {
        interrupt: false,
        key: `online:${label}`,
        cooldownMs: 30000,
    });
}

/** Airspace calls are deliberately quieter than ATIS/queue/online. */
export function announceAirspace(text, key) {
    return voiceFor('airspace', text, {
        interrupt: false,
        key: key ? `airspace:${key}` : null,
        cooldownMs: 8000,
    });
}

export function announceTraffic(text, key) {
    return voiceFor('traffic', text, {
        interrupt: false,
        rate: TRAFFIC_RATE,
        trafficAlert: true,
        kind: 'traffic',
        key: key ? `traffic:${key}` : null,
        cooldownMs: 20000,
    });
}

/**
 * The generic voice path for every scope card (airspace is handled by
 * announceAirspace and ATIS by announceAtisChange, so those callers opt out
 * with { spoken: false }). The event kind selects the Notifications row.
 */
export function announceNotice(kind, title, detail, options = {}) {
    const category = notificationKindFor(kind);
    const text = options.text || [title, detail].filter(Boolean).join('. ');
    if (!text) return false;
    const key = options.key || `notice:${category}:${title || ''}:${String(detail || '').slice(0, 48)}`;
    return voiceFor(category, text, {
        interrupt: false,
        cooldownMs: 12000,
        ...(category === 'traffic' ? { rate: TRAFFIC_RATE, trafficAlert: true, kind: 'traffic' } : {}),
        ...options,
        key,
    });
}

function initNotificationControls() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-notification]').forEach(row => {
        const kind = row.dataset.notification;
        if (!NOTIFICATION_DEFAULTS[kind]) return;
        const toggle = row.querySelector('[data-notify-toggle]');
        const range = row.querySelector('[data-notify-volume]');
        const output = row.querySelector('[data-notify-output]');
        if (!toggle || !range) return;
        const pref = notificationPrefs[kind];
        toggle.checked = pref.enabled;
        range.value = String(pref.volume);
        if (output) output.textContent = `${pref.volume}%`;
        range.disabled = !toggle.checked;
        if (toggle.dataset.notifyBound) return;
        toggle.dataset.notifyBound = '1';
        const apply = () => {
            const next = setNotificationPref(kind, {
                enabled: toggle.checked,
                volume: Number(range.value),
            });
            range.disabled = !next.enabled;
            if (output) output.textContent = `${next.volume}%`;
        };
        toggle.addEventListener('change', apply);
        range.addEventListener('input', apply);
    });
}

/** Wires the Settings -> Alerts & Audio master switch and Notifications rows. */
export function initVoiceSettings() {
    const toggle = typeof document !== 'undefined' ? document.getElementById('voice-auto-read-toggle') : null;
    if (toggle) {
        toggle.checked = autoRead;
        if (!toggle.dataset.voiceBound) {
            toggle.dataset.voiceBound = '1';
            toggle.addEventListener('change', () => setVoiceAutoRead(toggle.checked));
        }
    }
    // A4: threshold and factors are real settings, stored by voiceDensity.js.
    if (typeof document !== 'undefined') {
        const threshold = document.getElementById('voice-density-threshold');
        const voiceFactor = document.getElementById('voice-density-voice');
        const trafficFactor = document.getElementById('voice-density-traffic');
        const current = getVoiceDensitySettings();
        if (threshold) threshold.value = String(current.threshold);
        if (voiceFactor) voiceFactor.value = String(current.voiceMultiplier);
        if (trafficFactor) trafficFactor.value = String(current.trafficMultiplier);
        const applyDensity = () => {
            const saved = setVoiceDensitySettings({
                threshold: threshold ? Number(threshold.value) : current.threshold,
                voiceMultiplier: voiceFactor ? Number(voiceFactor.value) : current.voiceMultiplier,
                trafficMultiplier: trafficFactor ? Number(trafficFactor.value) : current.trafficMultiplier,
            });
            if (threshold) threshold.value = String(saved.threshold);
            if (voiceFactor) voiceFactor.value = String(saved.voiceMultiplier);
            if (trafficFactor) trafficFactor.value = String(saved.trafficMultiplier);
        };
        for (const input of [threshold, voiceFactor, trafficFactor]) {
            if (!input || input.dataset.voiceDensityBound) continue;
            input.dataset.voiceDensityBound = '1';
            input.addEventListener('change', applyDensity);
        }
    }
    initNotificationControls();
    return autoRead;
}

// The radar's Settings toggle is shared with the /atis tab; a storage event
// keeps an already-open page in step when the other tab changes it.
try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', event => {
            if (!event) return;
            if (event.key === STORAGE_KEY) {
                autoRead = event.newValue === 'true';
                if (!autoRead) cancelSpeech();
            } else if (event.key === NOTIFICATION_KEY) {
                notificationPrefs = loadNotificationPrefs();
                initNotificationControls();
            }
        });
    }
} catch (_) {}

// The speech engine can change its voice list after load; warming it up here
// means the first real announcement already has a voice to pick.
try {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
        bindVoiceList();
        preferredVoice();
    }
} catch (_) {}

// Exposed for a quick console check on the scope: window.__atasoftVoice.speak(...).
try {
    if (typeof window !== 'undefined') {
        window.__atasoftVoice = {
            speak, speakAtisSample, announceAtisChange, announceClaim, announceQueue,
            announceOnline, announceAirspace, announceTraffic, announceNotice,
            getNotificationPref, setNotificationPref, notificationKindFor,
            setVoiceAutoRead, isVoiceAutoRead,
            getVoiceDensitySettings, setVoiceDensitySettings,
        };
    }
} catch (_) {}
