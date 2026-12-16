// ATASOFT 9.1.3: shared go-around rule.
//
// A go-around is counted only when both conditions happen in order:
//   1. the aircraft descends with VS <= -1200 ft/min (|VS| >= 1200 ft/min in
//      the descent direction), and
//   2. it then climbs at least +500 ft above the lowest altitude seen after
//      that steep descent.
//
// Web approach alerts, the web emergency watcher and the Windows C++ port all
// use this rule. desktop/src/goaround_rule.h carries the same constants and
// helpers for the native scope.
export const GO_AROUND_MIN_DESCENT_FPM = 1200;
export const GO_AROUND_MIN_RISE_FT = 500;

export function isSteepGoAroundDescent(fpm) {
    if (fpm === null || fpm === undefined || fpm === '') return false;
    const value = Number(fpm);
    return Number.isFinite(value) && value <= -GO_AROUND_MIN_DESCENT_FPM;
}

export function isGoAroundRise(riseFt) {
    if (riseFt === null || riseFt === undefined || riseFt === '') return false;
    const value = Number(riseFt);
    return Number.isFinite(value) && value >= GO_AROUND_MIN_RISE_FT;
}

export function isGoAround(steepDescentSeen, riseFt) {
    return steepDescentSeen === true && isGoAroundRise(riseFt);
}

/**
 * Update one approach/emergency state with a new (altitude, VS) sample.
 * The first steep descent resets the low-altitude reference to that sample;
 * the function returns true only when a steep descent was seen AND the current
 * altitude is at least +500 ft above the lowest altitude after it.
 */
export function observeGoAround(state, altitude, fpm) {
    if (!state || !Number.isFinite(altitude)) return false;
    if (isSteepGoAroundDescent(fpm)) {
        if (!state.steepDescent) {
            state.steepDescent = true;
            state.minAltitude = altitude;
            state.hasMinAltitude = true;
        } else if (!state.hasMinAltitude || altitude < state.minAltitude) {
            state.minAltitude = altitude;
            state.hasMinAltitude = true;
        }
    } else if (state.steepDescent && (!state.hasMinAltitude || altitude < state.minAltitude)) {
        state.minAltitude = altitude;
        state.hasMinAltitude = true;
    }
    return state.steepDescent && state.hasMinAltitude
        && isGoAround(state.steepDescent, altitude - state.minAltitude);
}

export function resetGoAround(state) {
    if (!state) return;
    state.steepDescent = false;
    state.hasMinAltitude = false;
    state.minAltitude = 0;
}
