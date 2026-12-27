// =====================================================================
// ATASOFT ATC24 Radar - one aircraft, moving between position reports
// ---------------------------------------------------------------------
// The feed reports a position about once a second, and an aircraft is not
// standing still in between. Writing each report straight onto its symbol made
// it jump once a second while the map under it moved smoothly, so the pages
// glide it: every report re-aims the symbol at where that aircraft will be one
// sample interval later, flying the heading and ground speed it reported, with
// the radar's own glide maths (src/aircraftMotion.js).
//
// This module is that whole idea in one place, so Follow Flight and the Sky Art
// Maker cannot drift apart about what "where the aircraft is right now" means.
// It owns no DOM, no timers and no fetch: the caller supplies the clock and the
// frames. Everything it reports comes from the last real report - with no
// report there is no track, and an aircraft whose ground speed the feed does not
// carry is left exactly where it was reported.
// =====================================================================

import { createGlide, retargetGlide, advanceGlide, allowsBackwardMotion } from './aircraftMotion.js?v=444292522';

// The radar's own scale (src/main.js NM_TO_UNITS, to the digit): one nautical
// mile in the world units every position in this build is measured in.
const NM_TO_UNITS = 3307.14286 / 100;

// The sample interval is MEASURED between reports rather than assumed, and
// clamped: a slower feed simply glides further, and a stalled one stops the
// symbol instead of flying it off the map.
export const SAMPLE_MS_DEFAULT = 1000;
export const SAMPLE_MS_MIN = 300;
export const SAMPLE_MS_MAX = 2600;
// Below this there is no meaningful track to extend - a parked or taxiing
// aircraft is left where it was reported.
const MIN_TRACK_KT = 20;

/** A track with no aircraft in it yet. One per followed aircraft is all a page
 *  needs; the key inside it is which aircraft it currently describes. */
export function createLiveTrack() {
    return { key: '', glide: null, sampleAt: 0, intervalMs: SAMPLE_MS_DEFAULT };
}

/** Where an aircraft flying this heading at this ground speed will be in `ms`,
 *  in world units. The heading is the radar's own convention (0 = north, and
 *  north is -y on this map). */
export function predictedPoint(x, y, heading, speed, ms) {
    if (!Number.isFinite(heading) || !Number.isFinite(speed) || speed < MIN_TRACK_KT || !(ms > 0)) return { x, y };
    const distance = (speed / 3600) * (ms / 1000) * NM_TO_UNITS;
    const rad = (heading * Math.PI) / 180;
    return { x: x + Math.sin(rad) * distance, y: y - Math.cos(rad) * distance };
}

/**
 * One new feed sample for the reported aircraft: start (or re-aim) its glide.
 *
 * The glide always spans exactly one sample interval, so at the moment the next
 * report arrives the symbol is already where it was predicted to be - the
 * correction that lands then is the prediction error alone, not a whole second
 * of movement. That is what keeps the picture free of the once-a-second jump
 * without ever letting the aircraft run away from the data.
 *
 * Returns true when the track is now aiming at something.
 */
export function aimTrack(track, key, entry, now) {
    if (!track || !key) return false;
    const pos = entry && entry.position;
    if (!pos) return false;
    const x = Number(pos.x) / 100;
    const y = Number(pos.y) / 100;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const heading = Number(entry.heading);
    let interval = track.sampleAt ? now - track.sampleAt : SAMPLE_MS_DEFAULT;
    if (!(interval > 0)) interval = SAMPLE_MS_DEFAULT;
    interval = Math.min(SAMPLE_MS_MAX, Math.max(SAMPLE_MS_MIN, interval));
    if (!track.glide || track.key !== key) {
        track.key = key;
        track.glide = createGlide(x, y, Number.isFinite(heading) ? heading : 0);
    }
    track.sampleAt = now;
    track.intervalMs = interval;
    const target = predictedPoint(x, y, heading, Number(entry.speed), interval);
    // A prediction aims one interval ahead; when the next report lands behind
    // that guess (the aircraft slowed, turned, or the interval changed) the
    // correction would be a reverse glide. Fixed-wing aircraft are held
    // forward-only here too; helicopters and ground movement follow exactly.
    const options = { allowBackward: allowsBackwardMotion(entry) };
    if (!retargetGlide(track.glide, target.x, target.y, heading, now, options)) return false;
    // One sample interval, so the symbol reaches the prediction exactly when the
    // next report does. A teleport (the same callsign reported an ocean away,
    // which retargetGlide marks with duration 0) stays a snap: gliding across
    // the map over a second would draw a track the aircraft never flew.
    if (track.glide.duration > 0) track.glide.duration = interval;
    return true;
}

/** Move the track to where it should be at `now`. Call this from the frame
 *  loop; calling it with no report ever received is harmless. */
export function advanceTrack(track, now) {
    if (!track || !track.glide) return false;
    return advanceGlide(track.glide, now);
}

/** The tracked aircraft's position in world units, or null. */
export function trackWorld(track) {
    return track && track.glide ? { x: track.glide.x, y: track.glide.y } : null;
}

/** The tracked aircraft's heading, or null. */
export function trackHeading(track) {
    return track && track.glide && Number.isFinite(track.glide.heading) ? track.glide.heading : null;
}

/** The feed every measurement should read: the radar's own samples, with the
 *  tracked aircraft's position replaced by its gliding one. Nothing else in the
 *  feed is touched - other traffic, their altitudes and their flight plans are
 *  the radar's own values. */
export function trackFeed(track, feed) {
    const source = feed || {};
    if (!track || !track.glide || !track.key || !source[track.key]) return source;
    const out = Object.assign({}, source);
    out[track.key] = Object.assign({}, source[track.key], {
        position: { x: track.glide.x * 100, y: track.glide.y * 100 },
    });
    return out;
}
