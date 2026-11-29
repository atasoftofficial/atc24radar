// ATASOFT: the geometry behind automatic data-block deconfliction.
//
// WHY THIS MODULE EXISTS
// ----------------------
// Two aircraft close together put their data blocks on top of each other, and
// then neither can be read: "A8480 / 2078ft 240kt / 64°" printed straight
// through "A320 / 2917ft 207kt / 46°". main.js owns the blocks (their measured
// boxes, their priority, the SVG), but the decision "where does this block have
// to go so it does not sit on the one above it" is pure arithmetic on
// rectangles - so it lives here, with no DOM at all, and
// tools/verify-label-deconflict.mjs can drive every rule in Node.
//
// THE RULES
// ---------
//   - Blocks only ever move VERTICALLY. The side of the symbol a block sits on
//     is the symbol's own decision (chooseLabelAnchor and the class's wingspan
//     offset); sliding a block sideways would lay it across another aircraft's
//     symbol, which is exactly what the controller is looking at the scope to
//     avoid. The leader line follows a stepped block, so it stays tied to its
//     target.
//   - A block moves in steps of its OWN HEIGHT (never less than a text line):
//     a block is three lines tall, so a "one line" step could never separate two
//     of them - that was the first version of this feature, and a cluster of
//     four aircraft piled up again exactly at the neighbouring quarter-step.
//   - The search order is what a controller expects: stay where you are, come
//     back to the symbol's own line, then step DOWN a block at a time (the free
//     air below a pair is usually where the room is), then UP.
//   - A placement is only accepted inside `bounds` (the scope). A block pushed
//     past the edge is not readable at all, which is worse than two blocks that
//     share a line.
//   - Blocks are placed in priority order (the selected aircraft, then one in an
//     emergency, then the rest in a stable order), each avoiding the ones already
//     placed. Placing every block against every other one, in one pass, would
//     either chain forever or need a solver; this greedy pass is deterministic,
//     cheap, and leaves the busy scope readable.
//   - When no free slot exists at all, the block goes to the slot that overlaps
//     LEAST instead of back to where it started: two half-covered callsigns read
//     better than one blacked-out block, and the next cycle gets another chance
//     as traffic moves.
//   - A block the controller dragged himself is LOCKED: it is never moved, and
//     the others are laid out around it. His placement wins.
//
// STABILITY
// ---------
// The search starts from the offset a block already has, so a block that has
// found a free slot keeps it instead of hopping between candidates every second
// while the aircraft barely move. A pass with nothing to resolve returns every
// offset unchanged, so a quiet scope is never touched.

/** Clear air kept between two blocks that are allowed to stay as they are. */
export const DECONFLICT_MARGIN_PX = 3;
/** Floor for the step, for a block that is somehow only one line tall. */
export const DECONFLICT_MIN_STEP_PX = 15;
/** How many blocks' worth of travel the search will try in each direction. */
export const DECONFLICT_MAX_STEPS = 6;
/**
 * How far a block may ever be from its own aircraft, in screen pixels.
 *
 * This is the hard limit, and it exists because a block belongs to ONE aircraft:
 * stepping a busy column outwards without a limit walked an ITKO aircraft's block
 * across to where IRFD is drawn - a tag sitting over another field, with a leader
 * line the length of the scope, is not a deconflicted tag, it is a lost one. Two
 * blocks' worth of travel is enough to break up the pairs and triples a scope
 * actually shows; anything tighter is resolved by the least-overlap rule below
 * instead of by walking further.
 */
export const DECONFLICT_MAX_OFFSET_PX = 96;
/** Keeps a block off the very edge of the scope, where it would be clipped. */
export const DECONFLICT_EDGE_PAD_PX = 2;

/** @typedef {{ left: number, right: number, top: number, bottom: number }} Box */

export function shiftBox(box, dy) {
    return { left: box.left, right: box.right, top: box.top + dy, bottom: box.bottom + dy };
}

/** Do two boxes sit on each other, allowing `margin` px of clear air? */
export function boxesOverlap(a, b, margin = DECONFLICT_MARGIN_PX) {
    return a.left < b.right + margin && a.right > b.left - margin
        && a.top < b.bottom + margin && a.bottom > b.top - margin;
}

/** How much of `box` would sit on top of `placed`, in px². */
export function overlapArea(box, placed, margin = DECONFLICT_MARGIN_PX) {
    let area = 0;
    for (const other of placed) {
        if (!boxesOverlap(box, other, margin)) continue;
        const w = Math.min(box.right, other.right + margin) - Math.max(box.left, other.left - margin);
        const h = Math.min(box.bottom, other.bottom + margin) - Math.max(box.top, other.top - margin);
        if (w > 0 && h > 0) area += w * h;
    }
    return area;
}

/** Is the whole box inside the scope, with a little edge padding? */
export function boxInside(box, bounds, pad = DECONFLICT_EDGE_PAD_PX) {
    if (!bounds) return true;
    return box.top >= bounds.top + pad && box.bottom <= bounds.bottom - pad;
}

/**
 * The same block on the other side of its symbol. The gap to the symbol is the
 * same on both sides, so mirroring about the symbol's screen x is exact.
 */
export function mirrorBox(box, symbolX) {
    return { left: 2 * symbolX - box.right, right: 2 * symbolX - box.left, top: box.top, bottom: box.bottom };
}

function placementInside(box, bounds, pad = DECONFLICT_EDGE_PAD_PX) {
    if (!bounds) return true;
    return box.top >= bounds.top + pad && box.bottom <= bounds.bottom - pad
        && box.left >= bounds.left + pad && box.right <= bounds.right - pad;
}

/**
 * Where a block has to go so that it clears everything already placed: the side
 * of its symbol it sits on and how far it steps down or up.
 *
 * The other side of the symbol comes before stepping far down: a block that
 * flips side is still beside its own aircraft, whereas one that steps four block
 * heights is not - and that is exactly the failure the cap and the flip are here
 * for ("it put an ITKO aircraft's block over IRFD").
 *
 * @param {Box} rect                       the block as it is drawn right now
 * @param {object} [options]
 * @param {number} [options.offset]        the offset it has right now (the search starts here)
 * @param {'start'|'end'} [options.side]   which side of its symbol it sits on now
 * @param {number} [options.symbolX]       the symbol's screen x, to mirror about
 * @param {number} [options.step]          the block's own height + margin; defaults to the floor
 * @param {number} [options.steps]         how many steps each way
 * @param {Box[]} [options.placed]         boxes already taken
 * @param {Box|null} [options.bounds]      the scope; a placement outside it is rejected
 * @param {number} [options.margin]
 * @param {boolean} [options.locked]       the controller placed this one himself
 * @param {number} [options.maxOffset]     how far it may ever be from its symbol
 * @returns {{ offset: number, side: 'start'|'end' }}
 */
export function choosePlacement(rect, options = {}) {
    const base = Number.isFinite(options.offset) ? options.offset : 0;
    const side = options.side === 'end' ? 'end' : 'start';
    if (options.locked || !rect) return { offset: base, side };

    const margin = Number.isFinite(options.margin) ? options.margin : DECONFLICT_MARGIN_PX;
    // One step clears the block completely: its own height plus the clear air.
    const ownHeight = (Number(rect.bottom) - Number(rect.top)) || 0;
    const step = Math.max(
        DECONFLICT_MIN_STEP_PX,
        Number.isFinite(options.step) ? options.step : ownHeight + margin,
    );
    const steps = Number.isFinite(options.steps) ? Math.max(0, Math.floor(options.steps)) : DECONFLICT_MAX_STEPS;
    const maxOffset = Number.isFinite(options.maxOffset) ? Math.abs(options.maxOffset) : DECONFLICT_MAX_OFFSET_PX;
    const placed = Array.isArray(options.placed) ? options.placed : [];
    const bounds = options.bounds || null;
    const symbolX = Number.isFinite(options.symbolX) ? options.symbolX : null;
    // Both sides of the symbol are candidates when it is known where the symbol
    // is; the current side is always tried first, so a block that already sits
    // somewhere sensible is not moved.
    const sides = symbolX === null ? [side] : [side, side === 'start' ? 'end' : 'start'];

    // The order matters twice over: it is what a controller expects to see, and
    // it is what keeps the layout from flickering between cycles.
    //
    //   1. its own line, on the side it is already on  - a block whose neighbour
    //      has gone belongs back beside its target;
    //   2. the offset it already has, same side            - a block that found a
    //      working slot keeps it, which is what makes this stable second to
    //      second while the traffic only drifts;
    //   3. the same two, on the OTHER side of its symbol - still beside its own
    //      aircraft: this is the cheap way out of a crowded pair, and it comes
    //      before any long walk down the scope;
    //   4. only then steps of a whole block height, down first and then up.
    //
    // The previous version interleaved those (for every vertical, both sides),
    // so a block whose slot was briefly taken by a drifting neighbour flipped
    // sides instead of holding its offset - and flipped back on the next cycle.
    const candidates = [];
    const push = (vertical, candidateSide) => {
        if (vertical !== 0 && Math.abs(vertical) > maxOffset) return;
        if (candidateSide !== side && symbolX === null) return;
        candidates.push({ vertical, side: candidateSide });
    };
    push(0, side);
    push(base, side);
    push(0, sides[1] || side);
    push(base, sides[1] || side);
    for (let i = 1; i <= steps; i++) {
        push(i * step, side);
        push(i * step, sides[1] || side);
        push(-i * step, side);
        push(-i * step, sides[1] || side);
    }

    let fallback = { offset: base, side };
    let leastOverlap = Infinity;
    const tried = new Set();
    for (const candidate of candidates) {
        const key = `${candidate.side}|${candidate.vertical}`;
        if (tried.has(key)) continue;
        tried.add(key);
        let box = shiftBox(rect, candidate.vertical - base);
        if (candidate.side !== side) box = mirrorBox(box, symbolX);
        if (!placementInside(box, bounds)) continue;
        const area = overlapArea(box, placed, margin);
        if (area === 0) return { offset: candidate.vertical, side: candidate.side };
        if (area < leastOverlap) {
            leastOverlap = area;
            fallback = { offset: candidate.vertical, side: candidate.side };
        }
    }
    // Nothing is free: the least-overlapping slot, or where it already is when
    // even that is worse.
    return leastOverlap === Infinity ? { offset: base, side } : fallback;
}

/**
 * The vertical offset alone - the same search without the other side of the
 * symbol. Kept because the step/cap rules read clearly on their own, and the
 * scope's checks use it to prove them.
 *
 * @param {Box} rect
 * @param {object} [options]  see choosePlacement
 * @returns {number}
 */
export function chooseVerticalOffset(rect, options = {}) {
    return choosePlacement(rect, { ...options, symbolX: null }).offset;
}

/**
 * Lay a whole cycle of blocks out at once.
 *
 * @param {Array<{ id: string, rect: Box, offset?: number, side?: 'start'|'end', symbolX?: number, priority?: number, locked?: boolean }>} entries
 * @param {object} [options]  { bounds, margin, steps, maxOffset }
 * @returns {Map<string, { offset: number, side: 'start'|'end' }>} id -> placement
 */
export function resolvePlacements(entries, options = {}) {
    const result = new Map();
    const list = Array.isArray(entries) ? entries.filter(entry => entry && entry.id != null && entry.rect) : [];
    if (!list.length) return result;

    // Stable order: priority first (0 = the aircraft under the controller's eye),
    // then id, so the same picture always lays out the same way.
    const ordered = [...list].sort((a, b) => {
        const pa = Number.isFinite(a.priority) ? a.priority : 9;
        const pb = Number.isFinite(b.priority) ? b.priority : 9;
        if (pa !== pb) return pa - pb;
        return String(a.id).localeCompare(String(b.id));
    });

    const placed = [];
    for (const entry of ordered) {
        const base = Number.isFinite(entry.offset) ? entry.offset : 0;
        const side = entry.side === 'end' ? 'end' : 'start';
        const placement = choosePlacement(entry.rect, {
            offset: base,
            side,
            symbolX: entry.symbolX,
            step: options.stepFor ? options.stepFor(entry) : options.step,
            steps: options.steps,
            maxOffset: options.maxOffset,
            placed,
            bounds: options.bounds || null,
            margin: options.margin,
            locked: !!entry.locked,
        });
        result.set(entry.id, placement);
        let box = shiftBox(entry.rect, placement.offset - base);
        if (placement.side !== side && Number.isFinite(entry.symbolX)) box = mirrorBox(box, entry.symbolX);
        placed.push(box);
    }
    return result;
}
