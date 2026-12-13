// =====================================================================
// ATASOFT ATC24 Radar - shared traffic rules
// ---------------------------------------------------------------------
// One source for the numbers the browser and the native desktop use. The
// browser imports this module directly; tools/build-traffic-rules-cpp.mjs
// writes desktop/src/traffic_rules.h from it. Do not copy these values into a
// second hand-written table.
// =====================================================================

// Emergency is strongest, then a predicted loss of separation, then an
// aircraft established on an approach, then a descent, then normal airborne
// traffic, then ground traffic.
export const URGENCY_RANK = Object.freeze({
    emergency: 0,
    conflict: 1,
    approach: 2,
    descend: 3,
    normal: 4,
    ground: 5,
});

// Runway allocation and same-runway spacing. The browser runway queue and the
// native OPS queue both read this object.
export const RUNWAY_RULES = Object.freeze({
    // At or above HIGH = long approach; at or below LOW = short approach.
    highAltitudeFt: 15000,
    lowAltitudeFt: 5000,
    // Threshold-distance bands.
    nearBandNm: 4,
    farBandNm: 12,
    // A wind below this is not a runway-priority wind.
    minWindKt: 3,
    // Runways within this headwind difference are tied.
    headwindToleranceKt: 3,
    // A runway change needs a material wind change, a clear gain, and a
    // minimum dwell since the aircraft was assigned its runway.
    switchWindDeltaDeg: 45,
    switchWindSpeedDeltaKt: 5,
    switchHeadwindMarginKt: 5,
    switchMinDwellMs: 20000,
    // Same-runway spacing warning: 3 NM / 1,000 ft.
    separationNm: 3,
    separationFt: 1000,
    // Local approach test for an airport queue.
    approachDistanceNm: 20,
    approachWideDistanceNm: 40,
    approachAltitudeFt: 15000,
    minSpeedKt: 40,
    // An aircraft no longer in the feed is forgotten after this long.
    forgetAfterMs: 120000,
});

export const TRAFFIC_RULES = Object.freeze({
    urgency: URGENCY_RANK,
    runway: RUNWAY_RULES,
});
