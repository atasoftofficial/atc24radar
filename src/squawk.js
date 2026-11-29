// =====================================================================
// ATASOFT ATC24 Radar - discrete squawk generator
// ---------------------------------------------------------------------
// Rules requested for the AUTO SQK button:
//   * exactly four digits;
//   * the first digit is never 7 or 1 (so 7700/7600/7500 and the 1xxx range
//     can never be produced even by accident);
//   * the remaining digits use the real octal squawk alphabet (0-7);
//   * emergency codes 7500 / 7600 / 7700 are refused explicitly as a second
//     guard, and every code already on the board is skipped so one click never
//     assigns the same squawk to two flights.
// =====================================================================

const FIRST_DIGITS = ['0', '2', '3', '4', '5', '6'];
const NEXT_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7'];
const RESERVED = new Set(['7500', '7600', '7700']);

function pick(list, random) {
    const index = Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * list.length);
    return list[index];
}

/**
 * Returns a four-digit squawk string not present in `used`, or '' if every
 * candidate is exhausted (practically impossible; callers should stop).
 * `random` is injectable so the verifier can test the rule deterministically.
 */
export function generateSquawk(used, random = Math.random) {
    const taken = new Set();
    if (used && typeof used.forEach === 'function') {
        used.forEach(value => {
            const text = String(value == null ? '' : value).replace(/\D/g, '');
            if (text) taken.add(text);
        });
    } else if (used && typeof used[Symbol.iterator] === 'function') {
        for (const value of used) {
            const text = String(value == null ? '' : value).replace(/\D/g, '');
            if (text) taken.add(text);
        }
    }

    // 128 attempts is plenty for a board with a few dozen flights. The fallback
    // walks the candidate space deterministically, so a run of unlucky random
    // numbers can never make the button silently do nothing.
    for (let attempt = 0; attempt < 128; attempt++) {
        const code = [
            pick(FIRST_DIGITS, random),
            pick(NEXT_DIGITS, random),
            pick(NEXT_DIGITS, random),
            pick(NEXT_DIGITS, random),
        ].join('');
        if (!RESERVED.has(code) && !taken.has(code)) return code;
    }

    for (const first of FIRST_DIGITS) {
        for (let n = 0; n < 512; n++) {
            const code = first + n.toString(8).padStart(3, '0');
            if (!RESERVED.has(code) && !taken.has(code)) return code;
        }
    }
    return '';
}

/** True when a value is a legal AUTO SQK result (used by the verifier/UI). */
export function isValidGeneratedSquawk(value) {
    const text = String(value == null ? '' : value);
    return /^[0-7]{4}$/.test(text)
        && !/^[17]/.test(text)
        && !RESERVED.has(text);
}
