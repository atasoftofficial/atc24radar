// ATASOFT: tests for automatic data-block deconfliction.
//
// The report was "these boxes overlap when the aircraft are close - put a system
// in that moves them apart", and then "it put an ITKO aircraft's block over
// IRFD": a block that is walked far enough down the scope stops being that
// aircraft's block at all.
//
// src/labelDeconflict.js decides where a block has to go; this drives every rule
// in Node. A "box" here is what the browser returns for the block's rendered
// text: left/right/top/bottom in screen pixels. A block sits on one side of its
// symbol at a fixed gap, so it can also be MIRRORED to the other side - which is
// how a crowded pair is separated without walking either block away from its
// own aircraft.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'src', 'labelDeconflict.js'), 'utf8');
// src/*.js are browser ES modules, and this project has no package.json marking
// them as such for Node - the other checks import them the same way.
const {
    resolvePlacements,
    chooseVerticalOffset,
    choosePlacement,
    mirrorBox,
    overlapArea,
    boxesOverlap,
    shiftBox,
    DECONFLICT_MARGIN_PX,
    DECONFLICT_MIN_STEP_PX,
    DECONFLICT_MAX_STEPS,
    DECONFLICT_MAX_OFFSET_PX,
} = await import('data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64'));

const failures = [];
let checks = 0;

function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });

// A data block: ~90 px wide, three lines, so ~44 px tall.
const BLOCK = { width: 90, height: 44 };
const blockAt = (left, top) => box(left, top, BLOCK.width, BLOCK.height);
const GAP = 10; // the block's own gap from its symbol, in screen px

/** A block sitting to the right of a symbol at `symbolX`, `top` px down. */
const blockRightOf = (symbolX, top) => blockAt(symbolX + GAP, top);
/** ...and the mirrored one, to the left of the same symbol. */
const blockLeftOf = (symbolX, top) => box(symbolX - GAP - BLOCK.width, top, BLOCK.width, BLOCK.height);

const offsetOf = (placements, id) => placements.get(id).offset;
const sideOf = (placements, id) => placements.get(id).side;

/** Where a placement actually puts the block, including a mirrored side. */
function placedBox(entry, placement) {
    let result = shiftBox(entry.rect, placement.offset - (entry.offset || 0));
    if (placement.side !== (entry.side || 'start') && Number.isFinite(entry.symbolX)) {
        result = mirrorBox(result, entry.symbolX);
    }
    return result;
}

// ---------------------------------------------------------------------------
// 1. Geometry
// ---------------------------------------------------------------------------
{
    ok(boxesOverlap(box(0, 0, 10, 10), box(5, 5, 10, 10)), 'two clearly overlapping boxes do not register');
    ok(!boxesOverlap(box(0, 0, 10, 10), box(20, 0, 10, 10)), 'two boxes far apart register as overlapping');
    // The margin is clear air: boxes that only just touch are a collision.
    ok(boxesOverlap(box(0, 0, 10, 10), box(12, 0, 10, 10)), 'a 2 px gap is treated as clear air (it is not)');
    ok(!boxesOverlap(box(0, 0, 10, 10), box(12, 0, 10, 10), 1), 'the margin is not honoured');

    ok(overlapArea(box(0, 0, 10, 10), [box(5, 0, 10, 10)]) > 0, 'the overlap area of two intersecting boxes is zero');
    ok(overlapArea(box(0, 0, 10, 10), [box(40, 40, 10, 10)]) === 0, 'two distant boxes report overlap');

    const shifted = shiftBox(box(0, 0, 10, 10), 7);
    ok(shifted.top === 7 && shifted.bottom === 17 && shifted.left === 0 && shifted.right === 10,
        'shiftBox moves a box off its x or resizes it instead of translating it vertically');

    // Mirroring is exact: the same gap, the other side of the symbol.
    const mirrored = mirrorBox(blockRightOf(100, 50), 100);
    ok(mirrored.left === 100 - GAP - BLOCK.width && mirrored.right === 100 - GAP,
        'mirroring a block does not put it the same distance on the other side');
    ok(mirrored.top === 50 && mirrored.bottom === 50 + BLOCK.height, 'mirroring changed the block\'s height');
}

// ---------------------------------------------------------------------------
// 2. A block with nothing near it is left exactly where it is
// ---------------------------------------------------------------------------
{
    const rect = blockAt(100, 100);
    ok(chooseVerticalOffset(rect, {}) === 0, 'a lone block is not left at its own line');
    // ...and a block that had been stepped away comes home once the neighbour is
    // gone: offset 0 is preferred over its old step, which is what makes the
    // feature invisible on a quiet scope.
    ok(chooseVerticalOffset(rect, { offset: 141 }) === 0,
        'a block that no longer has a neighbour keeps its old step (it never returns to its symbol)');
    const mirrored = choosePlacement(blockAt(100, 100), { symbolX: 10 });
    ok(mirrored.offset === 0 && mirrored.side === 'start', 'a lone block flipped side or moved for no reason');
}

// ---------------------------------------------------------------------------
// 3. Two blocks on the same spot are separated - beside their aircraft, not far
//    down the scope
// ---------------------------------------------------------------------------
{
    // Both aircraft are at (roughly) the same place: the second block's only
    // nearby free space is the OTHER SIDE of its own symbol.
    const symbolA = 300;
    const symbolB = 304;
    const entries = [
        { id: 'A', rect: blockRightOf(symbolA, 200), side: 'start', symbolX: symbolA, priority: 2 },
        { id: 'B', rect: blockRightOf(symbolB, 203), side: 'start', symbolX: symbolB, priority: 2 },
    ];
    const placements = resolvePlacements(entries, { bounds: { top: 0, left: 0, right: 900, bottom: 900 } });
    ok(offsetOf(placements, 'A') === 0, 'the first block was moved even though it was free');
    ok(sideOf(placements, 'B') === 'end',
        'the second block was not moved to the other side of its own aircraft');
    ok(offsetOf(placements, 'B') === 0,
        `the second block stepped ${offsetOf(placements, 'B')} px down instead of flipping side`);
    const aBox = placedBox(entries[0], placements.get('A'));
    const bBox = placedBox(entries[1], placements.get('B'));
    ok(!boxesOverlap(aBox, bBox), 'the two blocks still overlap after deconfliction');
    ok(Math.abs(bBox.top - entries[1].rect.top) === 0, 'the flipped block also moved vertically for no reason');
}

// ---------------------------------------------------------------------------
// 4. Without knowing where the symbol is there is no mirroring - the block steps
// ---------------------------------------------------------------------------
{
    const first = blockAt(100, 100);
    const second = blockAt(105, 104);
    const placements = resolvePlacements([
        { id: 'A', rect: first, priority: 2 },
        { id: 'B', rect: second, priority: 2 },
    ]);
    const b = offsetOf(placements, 'B');
    ok(offsetOf(placements, 'A') === 0, 'the first block was moved even though it was free');
    ok(Math.abs(b) >= BLOCK.height + DECONFLICT_MARGIN_PX - 0.01,
        `the second block was only moved ${b} px for a ${BLOCK.height} px tall block (it still overlaps)`);
    ok(b > 0, 'the second block stepped up instead of down (down is where the free air is)');
    ok(!boxesOverlap(shiftBox(second, b), shiftBox(first, 0)), 'the two placed blocks still overlap');
}

// ---------------------------------------------------------------------------
// 5. Priority: the aircraft under the controller's eye keeps its place
// ---------------------------------------------------------------------------
{
    // 'A' sorts first by id, but 'B' is selected: B must win.
    const placements = resolvePlacements([
        { id: 'A', rect: blockAt(100, 100), priority: 2 },
        { id: 'B', rect: blockAt(104, 103), priority: 0 },
    ]);
    ok(offsetOf(placements, 'B') === 0, 'the selected aircraft was pushed aside by an alphabetical neighbour');
    ok(offsetOf(placements, 'A') !== 0, 'the unselected block was left on top of the selected one');
}

// ---------------------------------------------------------------------------
// 6. A block the controller dragged himself is never moved
// ---------------------------------------------------------------------------
{
    const placements = resolvePlacements([
        { id: 'A', rect: blockAt(100, 100), priority: 0, locked: true },
        { id: 'B', rect: blockAt(100, 100), priority: 2 },
    ]);
    ok(offsetOf(placements, 'A') === 0, 'a locked block was moved');
    ok(offsetOf(placements, 'B') !== 0, 'nothing moved away from the locked block');
}

// ---------------------------------------------------------------------------
// 7. Never off the scope
// ---------------------------------------------------------------------------
{
    const bounds = { top: 0, left: 0, right: 800, bottom: 200 };
    const placements = resolvePlacements([
        { id: 'A', rect: blockAt(100, 150), priority: 0 }, // near the bottom edge
        { id: 'B', rect: blockAt(100, 152), priority: 2 },
    ], { bounds });
    const b = offsetOf(placements, 'B');
    const placed = shiftBox(blockAt(100, 152), b);
    ok(placed.bottom <= bounds.bottom, `a block was pushed past the bottom of the scope (bottom ${placed.bottom} > ${bounds.bottom})`);
    ok(b < 0, 'a block near the bottom edge stepped down into the edge instead of up');

    // ...and the same on the sides: a flip that would leave the scope is refused.
    const narrow = { top: 0, left: 0, right: 420, bottom: 800 };
    const atEdge = resolvePlacements([
        { id: 'A', rect: blockRightOf(410, 300), side: 'start', symbolX: 410, priority: 0 },
        { id: 'B', rect: blockRightOf(412, 302), side: 'start', symbolX: 412, priority: 2 },
    ], { bounds: narrow });
    const bBox = placedBox(
        { rect: blockRightOf(412, 302), side: 'start', symbolX: 412 },
        atEdge.get('B'),
    );
    ok(bBox.left >= narrow.left && bBox.right <= narrow.right + 0.001,
        `a block was mirrored off the scope (${bBox.left}..${bBox.right} outside 0..${narrow.right})`);
}

// ---------------------------------------------------------------------------
// 8. A pile: several aircraft in one spot all end up readable
// ---------------------------------------------------------------------------
{
    // Three targets on top of each other - the pair/triple a real scope shows.
    // Both sides of the symbol are available, so three blocks fit beside them.
    const entries = ['A', 'B', 'C'].map((id, i) => ({
        id,
        rect: blockRightOf(300 + i * 4, 300 + i * 3),
        side: 'start',
        symbolX: 300 + i * 4,
        priority: 2,
    }));
    const placements = resolvePlacements(entries, { bounds: { top: 0, left: 0, right: 900, bottom: 900 } });
    const boxes = entries.map(entry => placedBox(entry, placements.get(entry.id)));
    let collisions = 0;
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) if (boxesOverlap(boxes[i], boxes[j])) collisions++;
    }
    ok(collisions === 0, `${collisions} of ${boxes.length * (boxes.length - 1) / 2} block pairs still overlap after deconfliction`);
    const slots = entries.map(entry => `${placements.get(entry.id).side}|${placements.get(entry.id).offset}`);
    ok(new Set(slots).size === entries.length, `two blocks in the pile were given the same slot (${slots.join(', ')})`);
}

// ---------------------------------------------------------------------------
// 9. When there is genuinely no room, the least-bad slot wins
// ---------------------------------------------------------------------------
{
    // A scope 90 px tall cannot hold two 44 px blocks: something has to overlap.
    const bounds = { top: 0, left: 0, right: 800, bottom: 90 };
    const entries = [
        { id: 'A', rect: blockAt(100, 10), priority: 0 },
        { id: 'B', rect: blockAt(100, 12), priority: 2 },
    ];
    const placements = resolvePlacements(entries, { bounds });
    ok(Number.isFinite(offsetOf(placements, 'B')), 'a block with no free slot was given no placement at all');
    const overlapNow = overlapArea(placedBox(entries[1], placements.get('B')), [placedBox(entries[0], placements.get('A'))]);
    const overlapBase = overlapArea(entries[1].rect, [placedBox(entries[0], placements.get('A'))]);
    ok(overlapNow <= overlapBase, 'the cramped case made the overlap worse instead of better');
}

// ---------------------------------------------------------------------------
// 10. Stability: the same picture lays out the same way, twice
// ---------------------------------------------------------------------------
{
    const entries = ['A', 'B', 'C'].map((id, i) => ({
        id, rect: blockRightOf(200 + i * 3, 200 + i * 2), side: 'start', symbolX: 200 + i * 3, priority: 2,
    }));
    const first = resolvePlacements(entries);
    // A second cycle sees the blocks WHERE THEY ARE NOW: the box the browser
    // reports already includes the step and the side the block was given, which
    // is exactly what main.js hands to the next pass.
    const again = resolvePlacements(entries.map(entry => {
        const placement = first.get(entry.id);
        let rect = shiftBox(entry.rect, placement.offset - (entry.offset || 0));
        if (placement.side !== entry.side) rect = mirrorBox(rect, entry.symbolX);
        return { ...entry, rect, offset: placement.offset, side: placement.side };
    }));
    for (const entry of entries) {
        ok(sideOf(first, entry.id) === sideOf(again, entry.id) && offsetOf(first, entry.id) === offsetOf(again, entry.id),
            `block ${entry.id} moved between two identical passes (${sideOf(first, entry.id)}|${offsetOf(first, entry.id)} -> ${sideOf(again, entry.id)}|${offsetOf(again, entry.id)})`);
    }
}

// ---------------------------------------------------------------------------
// 11. A block never walks away from its own aircraft
// ---------------------------------------------------------------------------
{
    // The report: an ITKO aircraft's block was placed over IRFD. A tag that far
    // from its target is not deconflicted, it is lost - so the distance is capped
    // in screen pixels, and the other side of the symbol is tried first.
    ok(DECONFLICT_MAX_OFFSET_PX > 0 && DECONFLICT_MAX_OFFSET_PX <= 160,
        `the maximum block offset (${DECONFLICT_MAX_OFFSET_PX} px) is far enough to lose the block`);

    // A deep pile: no placement may exceed the cap, even though they cannot all
    // be free at once.
    const entries = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((id, i) => ({
        id, rect: blockRightOf(400 + i * 2, 400 + i * 2), side: 'start', symbolX: 400 + i * 2, priority: 2,
    }));
    const placements = resolvePlacements(entries, { bounds: { top: 0, left: 0, right: 900, bottom: 900 } });
    const worst = Math.max(...entries.map(entry => Math.abs(offsetOf(placements, entry.id))));
    ok(worst <= DECONFLICT_MAX_OFFSET_PX + 0.001,
        `a block was placed ${worst} px from its aircraft (cap is ${DECONFLICT_MAX_OFFSET_PX})`);

    // A legacy offset from a build without the cap comes home as soon as there is room.
    ok(chooseVerticalOffset(blockAt(0, 0), { offset: 234 }) === 0,
        'a block left at an over-long offset by an older build never comes back');
    // ...and even with a neighbour in the way it stays inside the cap.
    const capped = chooseVerticalOffset(blockAt(0, 0), {
        offset: 234,
        placed: [blockAt(0, 0)],
        bounds: { top: -1000, left: -1000, right: 1000, bottom: 1000 },
    });
    ok(Math.abs(capped) <= DECONFLICT_MAX_OFFSET_PX, `a block was re-placed ${capped} px out (cap is ${DECONFLICT_MAX_OFFSET_PX})`);
}

// ---------------------------------------------------------------------------
// 12. Defensive: junk in, no crash out
// ---------------------------------------------------------------------------
{
    ok(resolvePlacements(null).size === 0, 'a null entry list produced placements');
    ok(resolvePlacements([]).size === 0, 'an empty entry list produced placements');
    ok(resolvePlacements([{ id: 'A' }]).size === 0, 'an entry with no box produced a placement');
    ok(chooseVerticalOffset(null) === 0, 'a null box produced an offset');
    ok(chooseVerticalOffset(blockAt(0, 0), { steps: -3 }) === 0, 'a negative step budget produced an offset');
    const junk = choosePlacement(blockAt(0, 0), { symbolX: NaN, side: 'sideways' });
    ok(junk.offset === 0 && junk.side === 'start', 'a nonsense side/symbol produced a placement');
    ok(DECONFLICT_MIN_STEP_PX >= 15 && DECONFLICT_MAX_STEPS >= 4,
        'the step floor/budget is too small to separate three-line blocks');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} checks)`);
