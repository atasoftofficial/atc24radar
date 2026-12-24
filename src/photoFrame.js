// =====================================================================
// ATASOFT v10.0.0 - pure helpers for the aircraft photo frame.
// ---------------------------------------------------------------------
// src/main.js uses these in renderAircraftPhoto() / renderAircraftSilhouette().
// Keeping them pure lets tools/verify-v10.mjs test the frame states:
//   safePhotoSrc()       only http(s) or same-origin '/...' URLs
//   photoLoadOutcome()   pending -> ready | failed (placeholder)
//   photoPlaceholderText() clean ICAO type label for the placeholder
// =====================================================================

/** Only a real http(s) URL or a same-origin root-relative path is accepted. */
export function safePhotoSrc(rawSrc) {
    const s = String(rawSrc == null ? '' : rawSrc).trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    return '';
}

/**
 * State of the <img> probe. The frame stays hidden while pending; it is
 * shown only after a real decode (ready) or with the placeholder (failed).
 */
export function photoLoadOutcome(state) {
    if (!state || state.complete !== true) return 'pending';
    return Number(state.naturalWidth) > 0 ? 'ready' : 'failed';
}

/** Clean label for the placeholder tile (letters, digits and hyphens only). */
export function photoPlaceholderText(typeCode) {
    const cleaned = String(typeCode == null ? '' : typeCode).replace(/[^A-Za-z0-9-]/g, '').slice(0, 12).toUpperCase();
    return cleaned || 'AIRCRAFT';
}

/** Strictly increasing frame token; a new request (or placeholder) invalidates older ones. */
export function nextPhotoToken(previous) {
    const n = Number(previous);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) + 1 : 1;
}

/** True only while `requestToken` is still the active request for the frame. */
export function photoRequestIsCurrent(activeToken, requestToken) {
    return Number(activeToken) > 0 && Number(activeToken) === Number(requestToken);
}

