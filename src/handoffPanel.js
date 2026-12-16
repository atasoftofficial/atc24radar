// ATASOFT 9.1.0 - B9 handoff panel records.
//
// Every handoff card already names the aircraft and the target frequency. The
// panel answers the three questions a controller asks next: which sector is
// the traffic in, who is handing it over, and who receives it. Pure row
// builder so tools/verify-handoff-panel.mjs can check all three directions.

const SURFACE_TARGETS = {
    tower: { from: 'GND', to: 'TWR', label: 'Tower', role: 'TWR' },
    ground: { from: 'TWR', to: 'GND', label: 'Ground', role: 'GND' },
    centre: { from: 'TWR', to: 'CTR', label: 'Centre', role: 'CTR' },
    // Arrivals are handed to Tower by the Centre controller: ATC24 has no
    // separate Approach position or frequency.
    approach: { from: 'CTR', to: 'TWR', label: 'Tower', role: 'TWR' },
};

/**
 * @param {'tower'|'ground'|'centre'|'approach'} kind
 * @param {Array<{callsign?:string,id?:string,rwy?:string}>} items
 * @param {string} station airport code
 * @param {{positions?:string[], acting?:string[]}} duty
 * @param {{frequency?:object}} stationInfo
 * @param {number} now
 */
export function buildHandoffRows(kind, items, station, duty, stationInfo, now = Date.now()) {
    const target = SURFACE_TARGETS[kind] || SURFACE_TARGETS.centre;
    const acting = Array.isArray(duty && duty.acting) ? duty.acting : [];
    const positions = Array.isArray(duty && duty.positions) ? duty.positions : [];
    const from = target.from;
    const to = acting.includes(target.role) ? `${target.to} (offline)` : target.to;
    const sector = `${station || '----'} ${from}`;
    const published = (role) => {
        const value = stationInfo && stationInfo.frequency ? Number(stationInfo.frequency[role]) : NaN;
        return Number.isFinite(value) && value > 0 ? value : NaN;
    };
    let freqValue = published(target.role);
    let viaRole = '';
    if (!Number.isFinite(freqValue) && target.role === 'GND') {
        freqValue = published('TWR');
        if (Number.isFinite(freqValue)) viaRole = 'TWR';
        else {
            freqValue = published('CTR');
            if (Number.isFinite(freqValue)) viaRole = 'CTR';
        }
    }
    const frequency = Number.isFinite(freqValue) ? freqValue.toFixed(3) : '';
    return (Array.isArray(items) ? items : []).map((item, index) => ({
        id: `${kind}-${item.id || item.callsign || index}-${now}`,
        callsign: String(item.callsign || item.id || '----'),
        kind,
        sector,
        from: `${from}${positions.includes(from) ? '' : ' (not on duty)'}`,
        to: `${target.label}${frequency ? ` ${frequency}${viaRole ? ` (via ${viaRole})` : ''}` : ''}${acting.includes(target.role) ? ' (offline)' : ''}`,
        runway: item.rwy || '',
        reason: kind === 'tower' ? 'Holding point'
            : kind === 'ground' ? 'Runway vacated'
                : kind === 'approach' ? 'Established on final' : 'Airborne 1500 ft',
        at: now,
    }));
}
