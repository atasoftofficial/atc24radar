// ATASOFT 9.1.3 - the one frequency strip the web and the Windows app show.
//
// ATC24 publishes CTR, TWR and GND frequencies per field, but not every field
// has every position. The strip therefore always lists the same three roles in
// the same order:
//
//   CTR  TWR  GND
//
// A missing value is shown as an em dash, never guessed. When a field has no
// Ground frequency, Ground is worked over the Tower frequency; the GND row then
// carries the Tower value and says "via TWR" so the controller can see why the
// two rows match. If Tower is missing too, the GND row carries the Centre
// frequency and says "via CTR". When the field publishes none of the three,
// GND stays an em dash.
//
// The data is src/data/AirportInfo.js's `frequency` object. The Windows app
// carries the same values in AirportPoint (desktop/src/radar.cpp), so both
// platforms render the same strip.

export const FREQUENCY_ROLES = Object.freeze(['CTR', 'TWR', 'GND']);

function published(value) {
    const mhz = Number(value);
    return Number.isFinite(mhz) && mhz > 0 ? mhz.toFixed(3) : '';
}

/**
 * The three rows of the strip for one airport record.
 *
 * @param {{frequency?: object}|null|undefined} stationInfo
 * @returns {Array<{role: string, mhz: string, via?: string}>}
 */
export function frequencyRows(stationInfo) {
    const freq = (stationInfo && stationInfo.frequency) || {};
    const ctr = published(freq.CTR);
    const twr = published(freq.TWR);
    const gnd = published(freq.GND);
    const [ctrRole, twrRole, gndRole] = FREQUENCY_ROLES;
    let gndMhz = gnd || '—';
    let gndVia = '';
    if (!gnd) {
        if (twr) { gndMhz = twr; gndVia = 'TWR'; }
        else if (ctr) { gndMhz = ctr; gndVia = 'CTR'; }
    }
    return [
        { role: ctrRole, mhz: ctr || '—' },
        { role: twrRole, mhz: twr || '—' },
        { role: gndRole, mhz: gndMhz, ...(gndVia ? { via: gndVia } : {}) },
    ];
}

/** "CTR 124.850 · TWR 118.100 · GND 120.400" */
export function frequencyText(stationInfo) {
    return frequencyRows(stationInfo)
        .map(row => `${row.role} ${row.mhz}${row.via ? ` (via ${row.via})` : ''}`)
        .join(' · ');
}
