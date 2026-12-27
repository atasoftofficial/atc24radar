// =====================================================================
// ATASOFT v10.0.0 - aircraft panel telemetry (frequency + history trail).
// ---------------------------------------------------------------------
// Extracted from src/main.js so the panel readout has its own module:
//   - telemetryModel() is pure and tested in Node;
//   - renderAircraftTelemetry() only writes the two cells and adds .show.
// The frequency is the station's live role frequency: GND on the ground;
// TWR for an arrival into the station or an aircraft inside the ILS cone;
// CTR for a departure from the station or an aircraft inside its airspace;
// otherwise the station's tower, ground or centre frequency. Falls back to
// the aircraft's own tuned frequency. The trail cell shows the real point count
// and the altitude span instead of a made-up duration.
// =====================================================================

/**
 * @param {{station:string, info:object, frequencies:object, trail:Array, formatFrequency:Function}} input
 */
export function telemetryModel({ station, info, frequencies, trail, formatFrequency, inAirspace, inIlsCone }) {
    const code = String(station || '').toUpperCase();
    const freqs = (frequencies && typeof frequencies === 'object') ? frequencies : {};
    const onGround = !!(info && (info.isOnGround === true || info.isTaxiing === true || info.onGround === true));
    const fp = info && info.flightPlan && typeof info.flightPlan === 'object' ? info.flightPlan : null;
    const planField = (name) => (fp && fp[name] != null ? String(fp[name]).trim().toUpperCase() : '');
    const departing = !!code && planField('departing') === code;
    const arriving = !!code && planField('arriving') === code;
    const has = (key) => Number.isFinite(Number(freqs[key])) && Number(freqs[key]) > 0;
    let primaryKey = '';
    if (onGround) {
        primaryKey = has('GND') ? 'GND' : (has('TWR') ? 'TWR' : (has('CTR') ? 'CTR' : ''));
    } else if (arriving || inIlsCone === true) {
        // Arrivals and aircraft inside the ILS cone talk to the field's Tower
        // (IRFD 118.100; every other field uses its own published TWR).
        primaryKey = has('TWR') ? 'TWR' : (has('CTR') ? 'CTR' : (has('GND') ? 'GND' : ''));
    } else if (departing || inAirspace === true) {
        // Departures and aircraft inside the station's airspace talk to the
        // airspace's own frequency (IRFD departures: 124.850).
        primaryKey = has('CTR') ? 'CTR' : (has('TWR') ? 'TWR' : (has('GND') ? 'GND' : ''));
    } else {
        primaryKey = has('TWR') ? 'TWR' : (has('GND') ? 'GND' : (has('CTR') ? 'CTR' : ''));
    }
    const fmt = typeof formatFrequency === 'function' ? formatFrequency : (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v).toFixed(3) : '');
    const direct = info && info.frequency != null ? fmt(info.frequency) : '';
    const stationFreq = primaryKey ? fmt(freqs[primaryKey]) : '';
    const freqValue = stationFreq || direct;
    const freqLabel = stationFreq ? `${primaryKey} · ${code}` : (direct ? 'FREQ · ACFT' : 'FREQ');
    const points = Array.isArray(trail) ? trail : [];
    let trailValue = 'NO TRAIL YET';
    let trailNote = '';
    if (points.length > 1) {
        // Trail points carry position and altitude (no timestamp): show the
        // real point count and the altitude span instead of a fake duration.
        trailValue = `${points.length} PTS`;
        const altA = Number(points[0] && points[0].alt);
        const altB = Number(points[points.length - 1] && points[points.length - 1].alt);
        if (Number.isFinite(altA) && Number.isFinite(altB)) trailNote = `${Math.round(altA)}→${Math.round(altB)} FT`;
    } else if (points.length === 1) {
        trailValue = '1 PT';
    }
    return { station: code, freqLabel, freqValue, trailValue, trailNote };
}

function defaultHtmlEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

export function telemetryHtml(model, escapeHtml) {
    const esc = typeof escapeHtml === 'function' ? escapeHtml : defaultHtmlEscape;
    return `<div class="ac-telemetry-cell"><span class="ac-telemetry-label">${esc(model.freqLabel)}</span>`
        + `<span class="ac-telemetry-value">${esc(model.freqValue || '—')}${model.freqValue ? ' <small>MHz</small>' : ''}</span></div>`
        + `<div class="ac-telemetry-cell"><span class="ac-telemetry-label">HISTORY TRAIL</span>`
        + `<span class="ac-telemetry-value">${esc(model.trailValue)}${model.trailNote ? ` <small>${esc(model.trailNote)}</small>` : ''}</span></div>`;
}

export function renderAircraftTelemetryBox(box, info, ctx = {}) {
    if (!box) return null;
    const model = telemetryModel({
        station: ctx.station,
        info,
        frequencies: ctx.frequencies,
        trail: ctx.trail,
        formatFrequency: ctx.formatFrequency,
        inAirspace: ctx.inAirspace === true,
        inIlsCone: ctx.inIlsCone === true,
    });
    box.innerHTML = telemetryHtml(model, ctx.escapeHtml);
    box.classList.add('show');
    return model;
}
