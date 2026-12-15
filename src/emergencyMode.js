// ATASOFT 9.1.0 - B6 emergency mode.
//
// 7700 / 7600 / 7500 each turn the scope red and show the controller what to
// do next plus the station frequencies. The detector is data-in/data-out so
// tools/verify-emergency-mode.mjs can drive every code without a DOM.

export const EMERGENCY_CODES = Object.freeze({
    '7700': {
        label: 'General Emergency',
        steps: [
            'Confirm squawk 7700 and the callsign on the scope.',
            'Clear the frequency for the crew.',
            'Ask intentions, souls on board, fuel and endurance.',
            'Vector to the nearest suitable airport and give priority.',
            'Notify Approach, Tower and emergency services; keep traffic clear.',
        ],
    },
    '7600': {
        label: 'Radio Failure',
        steps: [
            'Attempt contact on the current and backup frequencies.',
            'Check light-gun, route and level compliance.',
            'Keep traffic clear and expect a NORDO aircraft.',
            'Vector to a suitable airport and watch for the published route.',
        ],
    },
    '7500': {
        label: 'Unlawful Interference',
        steps: [
            'Do not alarm the crew; acknowledge discreetly.',
            'Follow the security checklist and notify the supervisor.',
            'Keep other traffic clear; do not query intentions openly.',
            'Coordinate with Approach, Tower and emergency services.',
        ],
    },
});

export function emergencyCodeFor(aircraft) {
    const raw = String(aircraft && (aircraft.squawk ?? aircraft.transponder ?? '')).replace(/[^0-9]/g, '');
    if (raw.length === 4 && EMERGENCY_CODES[raw]) return raw;
    if (raw.length === 3) {
        const padded = raw.padStart(4, '0');
        if (EMERGENCY_CODES[padded]) return padded;
    }
    if (aircraft && (aircraft.emergency === true || aircraft.isEmergencyOccuring === true)) return '7700';
    return '';
}

export function emergencyFrequencyList(stationInfo, stationCode = '') {
    const freq = (stationInfo && stationInfo.frequency) || {};
    const order = ['DEL', 'GND', 'TWR', 'APP', 'CTR'];
    const rows = [];
    for (const role of order) {
        const value = Number(freq[role]);
        if (Number.isFinite(value) && value > 0) rows.push({ role, mhz: value.toFixed(3) });
    }
    if (rows.length === 0 && stationCode) {
        rows.push({ role: 'CTR', mhz: '124.850', fallback: true });
    }
    return rows;
}

export function collectEmergencyMode(aircraftData) {
    const items = [];
    for (const [id, ac] of Object.entries(aircraftData || {})) {
        if (!ac || typeof ac !== 'object') continue;
        const code = emergencyCodeFor(ac);
        if (!code) continue;
        const info = EMERGENCY_CODES[code];
        items.push({
            id,
            callsign: String(ac.callsign || ac.name || id),
            code,
            label: info.label,
            steps: info.steps.slice(),
        });
    }
    items.sort((a, b) => (a.code === '7500' ? -1 : b.code === '7500' ? 1 : 0));
    return {
        active: items.length > 0,
        codes: [...new Set(items.map((item) => item.code))],
        aircraft: items,
    };
}
