// =====================================================================
// ATASOFT ATC24 Radar - pair resolution advice
// ---------------------------------------------------------------------
// The wording a traffic card gives for a pair the engine has already
// confirmed. Pure: no DOM, no state, no timers.
//
// tools/verify-traffic-advice.mjs drives every case in Node, and
// desktop/src/traffic.cpp carries the same rule for the Windows scope:
//
//   * vertical (a confirmed Alert, or any pair inside 1 NM): the pair is
//     split in height. The higher aircraft climbs 1000 ft and the lower
//     keeps its level; at the same level the first callsign climbs and the
//     other descends 1000 ft;
//   * otherwise: each aircraft turns 30 degrees away from the other, so the
//     two headings open the gap instead of crossing.
// =====================================================================

function padHeading(value) {
    return String(value).padStart(3, '0');
}

/**
 * The new heading for a 30 degree turn away from the other aircraft.
 * Clock 1..5 is to the right of the nose, so the own ship turns left.
 * Clock 6..11 is to the left or dead astern, so it turns right. Clock 12
 * (dead ahead) also breaks right, the standard pass.
 */
export function turnHeading(heading, clock) {
    const base = Number.isFinite(Number(heading)) ? Math.round(Number(heading)) : 0;
    const left = clock !== null && clock >= 1 && clock <= 5;
    return ((base + (left ? -30 : 30)) % 360 + 360) % 360;
}

export function turnInstruction(heading, clock) {
    const left = clock !== null && clock >= 1 && clock <= 5;
    return `turn ${left ? 'left' : 'right'} 30 to HDG ${padHeading(turnHeading(heading, clock))}`;
}

/**
 * The resolution sentence for one pair, without the "Resolve:" / "Suggest:"
 * prefix the tier adds. `vertical` is true for a confirmed Traffic Alert - a
 * turn cannot open the gap in the last seconds, so the Alert always splits in
 * height, even when the pair is still 1-2 NM apart.
 */
export function pairAdvice({
    nameA,
    nameB,
    headingA,
    headingB,
    altitudeA,
    altitudeB,
    clockA,
    clockB,
    distanceNM,
    altDiff,
    vertical = false,
}) {
    const gap = Number.isFinite(Number(altDiff))
        ? Number(altDiff)
        : Math.abs(Number(altitudeA) - Number(altitudeB));

    if (vertical || distanceNM <= 1.0) {
        if (gap >= 300) {
            const aIsHigh = Number(altitudeA) >= Number(altitudeB);
            const highName = aIsHigh ? nameA : nameB;
            const lowName = aIsHigh ? nameB : nameA;
            const highAlt = Math.round(Number(aIsHigh ? altitudeA : altitudeB) || 0);
            const lowAlt = Math.round(Number(aIsHigh ? altitudeB : altitudeA) || 0);
            // Climbing into the other's level is only right when the higher
            // one has room; near the ceiling the lower one goes down instead.
            if (highAlt < 40000) {
                return `${highName} climb 1000 ft, ${lowName} maintain ${lowAlt} ft.`;
            }
            return `${lowName} descend 1000 ft, ${highName} maintain ${highAlt} ft.`;
        }
        // Same level (under 300 ft apart): a fixed split. The callsign order
        // keeps the same aircraft climbing on every poll.
        const climber = nameA <= nameB ? nameA : nameB;
        const descender = nameA <= nameB ? nameB : nameA;
        return `${climber} climb 1000 ft, ${descender} descend 1000 ft.`;
    }

    return `${nameA} ${turnInstruction(headingA, clockA)}, ${nameB} ${turnInstruction(headingB, clockB)}.`;
}
