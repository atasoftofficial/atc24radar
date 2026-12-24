// =====================================================================
// ATASOFT v10.0.0 - vector-to-point maths (HDG tool)
// ---------------------------------------------------------------------
// Pure helpers behind the HDG tool so the readout can be tested without a
// browser (tools/verify-v10.mjs). The aircraft position is stored in
// feed units (hundredths of a map unit); the aim point is in map units.
// =====================================================================

export function vectorTo(aircraft, target, nmToUnits) {
    if (!aircraft || !aircraft.position || !target) return null;
    if (!Number.isFinite(nmToUnits) || nmToUnits <= 0) return null;
    const ax = Number(aircraft.position.x) / 100;
    const ay = Number(aircraft.position.y) / 100;
    const tx = Number(target.x);
    const ty = Number(target.y);
    if (![ax, ay, tx, ty].every(Number.isFinite)) return null;
    const dx = tx - ax;
    const dy = ty - ay;
    const distance = Math.hypot(dx, dy) / nmToUnits;
    let bearing = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (bearing < 0) bearing += 360;
    const heading = Number(aircraft.heading);
    let turn = '';
    if (Number.isFinite(heading)) {
        let diff = ((bearing - heading) % 360 + 540) % 360 - 180;
        if (diff > 4) turn = 'RIGHT';
        else if (diff < -4) turn = 'LEFT';
    }
    const speed = Number(aircraft.speed);
    const etaSeconds = Number.isFinite(speed) && speed > 10 && distance > 0
        ? (distance / speed) * 3600
        : 0;
    return { ax, ay, tx, ty, bearing, distance, turn, etaSeconds };
}

export function formatBearing(bearing) {
    const value = Math.round(Number(bearing) || 0) % 360;
    return String(value < 0 ? value + 360 : value).padStart(3, '0');
}

export function formatEta(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (!total) return '';
    const minutes = Math.floor(total / 60);
    const secs = total % 60;
    return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function hdgReadoutText(vector) {
    if (!vector) return '';
    const turn = vector.turn ? `${vector.turn} ` : '';
    const eta = formatEta(vector.etaSeconds);
    return `HDG ${turn}${formatBearing(vector.bearing)}°  ${vector.distance.toFixed(1)}NM${eta ? `  ${eta}` : ''}`;
}
