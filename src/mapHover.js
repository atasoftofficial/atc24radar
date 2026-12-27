// =====================================================================
// ATASOFT v10.0.0 - map hover preview (compact aircraft tooltip).
// ---------------------------------------------------------------------
// Hovering any aircraft group shows callsign, type, altitude, speed,
// heading, route and the station frequency next to the cursor. The model
// is pure (hoverPreviewModel) and tested in Node; the DOM part wires one
// tooltip element and keeps it inside the viewport.
// =====================================================================

/**
 * @param {object} info  aircraft record from the live feed
 * @param {{station?:string, frequencies?:object, typeLabel?:string, formatFrequency?:Function}} ctx
 */
export function hoverPreviewModel(info, ctx = {}) {
    const ac = info && typeof info === 'object' ? info : {};
    const station = String(ctx.station || '').toUpperCase();
    const freqs = (ctx.frequencies && typeof ctx.frequencies === 'object') ? ctx.frequencies : {};
    const fmt = typeof ctx.formatFrequency === 'function' ? ctx.formatFrequency : (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v).toFixed(3) : '');
    const onGround = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
    const key = onGround && freqs.GND ? 'GND' : 'TWR';
    const freq = freqs[key] || freqs.TWR || freqs.GND || freqs.CTR;
    return {
        callsign: String(ac.callsign || (ac.flightPlan && ac.flightPlan.callsign) || '').toUpperCase(),
        typeText: String(ctx.typeLabel || ac.aircraftType || '—'),
        altitude: ac.altitude != null ? `${ac.altitude} ft` : '—',
        speed: ac.speed != null ? `${Math.round(ac.speed)} kt` : '—',
        heading: ac.heading != null ? `${String(ac.heading).padStart(3, '0')}°` : '—',
        route: ac.flightPlan ? `${ac.flightPlan.departing || '----'} → ${ac.flightPlan.arriving || '----'}` : '',
        freqKey: key,
        station,
        freq: freq ? fmt(freq) : '',
    };
}

function defaultHtmlEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

export function hoverPreviewHtml(model, escapeHtml) {
    const esc = typeof escapeHtml === 'function' ? escapeHtml : defaultHtmlEscape;
    return `<div class="mhp-head"><b>${esc(model.callsign)}</b><span>${esc(model.typeText)}</span></div>`
        + `<div class="mhp-row"><span>ALT</span><b>${esc(model.altitude)}</b><span>SPD</span><b>${esc(model.speed)}</b><span>HDG</span><b>${esc(model.heading)}</b></div>`
        + (model.route ? `<div class="mhp-row"><span>ROUTE</span><b>${esc(model.route)}</b></div>` : '')
        + (model.freq ? `<div class="mhp-row"><span>${esc(model.freqKey)} ${esc(model.station)}</span><b>${esc(model.freq)} MHz</b></div>` : '');
}

export function initAircraftHoverPreview(ctx = {}) {
    const doc = ctx.document || (typeof document !== 'undefined' ? document : null);
    const win = ctx.window || (typeof window !== 'undefined' ? window : null);
    if (!doc || !win) return false;
    const svg = ctx.getSvg ? ctx.getSvg() : null;
    if (!svg || doc.getElementById('map-hover-preview')) return false;
    const tip = doc.createElement('div');
    tip.id = 'map-hover-preview';
    tip.className = 'map-hover-preview';
    tip.hidden = true;
    doc.body.appendChild(tip);
    const hide = () => { if (!tip.hidden) tip.hidden = true; };
    svg.addEventListener('mousemove', (e) => {
        const group = e.target && e.target.closest ? e.target.closest('.aircraft-group') : null;
        const id = group ? String(group.id || '').replace(/^ac-/, '') : '';
        const info = id && ctx.getAircraft ? ctx.getAircraft(id) : null;
        if (!id || !info) { hide(); return; }
        const station = ctx.getStation ? String(ctx.getStation() || '').toUpperCase() : '';
        const model = hoverPreviewModel(info, {
            station,
            frequencies: ctx.getFrequencies ? ctx.getFrequencies(station) : {},
            typeLabel: (ctx.getTypeLabel ? ctx.getTypeLabel(info.aircraftType) : info.aircraftType) || '—',
            formatFrequency: ctx.formatFrequency,
        });
        if (!model.callsign) model.callsign = String(id).toUpperCase();
        tip.innerHTML = hoverPreviewHtml(model, ctx.escapeHtml);
        tip.hidden = false;
        const rect = tip.getBoundingClientRect();
        const left = Math.min(Math.max(8, e.clientX + 14), Math.max(8, win.innerWidth - rect.width - 8));
        const top = Math.min(Math.max(8, e.clientY + 14), Math.max(8, win.innerHeight - rect.height - 8));
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
    });
    svg.addEventListener('mouseleave', hide);
    return true;
}
