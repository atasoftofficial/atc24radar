// ATASOFT: can a flight plan be amended by someone who holds no position?
//
// WHAT THIS CHECKS (against the shipped src/flightBoard.js, loaded here with
// stubs for the browser APIs - no rule is re-implemented):
//
//   A) THE RULE (claimFromPositions)
//      A position at one of the flight's own airports, or a CTR position,
//      means yes; no position, or a position at some other field, means no -
//      with a reason that says which of those it is. Same rule the endpoint
//      applies server-side, and the same one the settings panel shows.
//
//   B) THE CLIENT GATE
//      Through the real setFlightField(): with no claim, EVERY controller
//      field (FL, RWY, SID, STAND, RMK, squawk, cleared) is refused and
//      NOTHING is sent to the board. With a claim, the squawk and the other
//      fields are accepted and sent with the controller's own name in "by".
//
//   C) A REFUSAL FROM THE SERVER
//      A 403 from flightboard.php is a decision, not a network blip: the write
//      must not stay queued (retrying it forever), the local copy must not keep
//      pretending the value was stored, and the reason must be readable for
//      the UI. Checked against the real error path.
//
// Run from the project root:
//   node tools/verify-amendment-rule.mjs          (summary + failures)
//   node tools/verify-amendment-rule.mjs --all    (every case listed)

import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');

// --- the shipped module, with its browser APIs stubbed ----------------------
const src = fs.readFileSync('src/flightBoard.js', 'utf8')
    .replace(/^export \{[^}]*\};?/gm, '')
    .replace(/^export /gm, '');

const factory = new Function(
    'fetch', 'localStorage', 'window', 'document', 'navigator', 'setTimeout', 'clearTimeout', 'console',
    `${src}\nreturn {
        claimFromPositions, setFlightBoardClaimProvider, getFlightAmendmentPermission,
        setFlightField, getFlightRecord, getLastAmendmentBlock, isFlightBoardShared,
        postBoard, pushPending, initFlightBoard,
        AMENDMENT_FIELDS, FLIGHT_BOARD_FIELDS
    };`
);

// A minimal browser.
const storage = new Map();
const localStorageStub = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
};
const timers = new Map();
let timerId = 0;
const setTimeoutStub = (fn, ms) => { timers.set(++timerId, fn); return timerId; };
const clearTimeoutStub = (id) => timers.delete(id);
const flushTimers = () => {
    for (const [id, fn] of [...timers.entries()]) { timers.delete(id); fn(); }
};
const microtasks = () => new Promise(r => setTimeout(r, 0));

// fetch records every call and answers like the endpoint does.
let requests = [];
// An explicitly armed answer (used for the 403 case) is consumed by the next
// call; otherwise the stub behaves like the endpoint: 200, with the record it
// just stored (which is what the client merges back).
let armedResponse = null;
const fetchStub = (url, options) => {
    const payload = options && options.body ? JSON.parse(options.body) : null;
    requests.push({ url, method: (options && options.method) || 'GET', payload });
    const res = armedResponse || {
        ok: true,
        status: 200,
        body: { ok: true, record: (payload && payload.fields) || {} },
    };
    armedResponse = null;
    return Promise.resolve({
        ok: res.ok,
        status: res.status,
        json: async () => res.body,
    });
};

const board = factory(
    fetchStub, localStorageStub, { addEventListener: () => {} }, { addEventListener: () => {}, visibilityState: 'visible' },
    {}, setTimeoutStub, clearTimeoutStub, console
);
const {
    claimFromPositions, setFlightBoardClaimProvider, getFlightAmendmentPermission,
    setFlightField, getFlightRecord, getLastAmendmentBlock,
    postBoard, pushPending, AMENDMENT_FIELDS,
} = board;

const failures = [];
let checks = 0;
const fail = (msg) => failures.push(msg);
const expect = (condition, msg) => { checks++; if (!condition) fail(msg); };

// =====================================================================
// A) the rule
// =====================================================================
{
    const at = (airport, position) => ({ airport, position, holder: 'Someone' });
    const cases = [
        { name: 'no position at all', positions: [], airports: { dep: 'IRFD', arr: 'ITKO' }, held: false, expectIn: 'does not show' },
        { name: 'position at the departure field', positions: [at('IRFD', 'TWR')], airports: { dep: 'IRFD', arr: 'ITKO' }, held: true, whoIn: 'IRFD TWR' },
        { name: 'position at the arrival field', positions: [at('ITKO', 'GND')], airports: { dep: 'IRFD', arr: 'ITKO' }, held: true, whoIn: 'ITKO GND' },
        { name: 'CTR position somewhere else', positions: [at('ICCC', 'CTR')], airports: { dep: 'IRFD', arr: 'ITKO' }, held: true, whoIn: 'CTR' },
        { name: 'position at an unrelated field', positions: [at('ISKP', 'TWR')], airports: { dep: 'IRFD', arr: 'ITKO' }, held: false, expectIn: 'ISKP TWR' },
        { name: 'lower-case position, upper-case flight', positions: [at('irfd', 'twr')], airports: { dep: 'IRFD', arr: 'ITKO' }, held: true },
        { name: 'no airports known (any position is all that can be checked)', positions: [at('ISKP', 'TWR')], airports: { dep: '', arr: '' }, held: true, whoIn: 'ISKP TWR' },
    ];
    for (const c of cases) {
        const answer = claimFromPositions(c.positions, c.airports, 'TESTER');
        expect(answer.held === c.held,
            `  A: "${c.name}" -> held=${answer.held}, expected ${c.held} (${answer.reason})`);
        if (c.held && c.whoIn) {
            expect(String(answer.who).includes(c.whoIn), `  A: "${c.name}" -> who="${answer.who}", expected it to name ${c.whoIn}`);
        }
        if (!c.held && c.expectIn) {
            expect(String(answer.reason).includes(c.expectIn), `  A: "${c.name}" -> reason "${answer.reason}" does not mention "${c.expectIn}"`);
        }
        if (DETAIL) console.log(`  A ${c.held ? 'allow' : 'refuse'} ${c.name}: ${answer.reason || answer.who}`);
    }
}

// =====================================================================
// B) the client gate, through the real write path
// =====================================================================
let gateResult = null;
{
    // No claim held: every controller-entered field is refused.
    setFlightBoardClaimProvider((airports) => claimFromPositions([], airports, 'NOBODY'));
    const key = 'TEST-100';
    const before = requests.length;
    const accepted = {};
    for (const field of AMENDMENT_FIELDS) {
        const value = field === 'squawk' ? '4271' : 'FL999';
        accepted[field] = setFlightField(key, field, value, { by: 'NOBODY', dep: 'IRFD', arr: 'ITKO' });
    }
    flushTimers();
    await microtasks();
    const acceptedFields = AMENDMENT_FIELDS.filter((field) => accepted[field] === true);
    expect(acceptedFields.length === 0,
        `  B: fields were accepted without a claim: ${acceptedFields.join(', ')}`);
    const sent = requests.slice(before).filter((request) => request.method === 'POST');
    expect(sent.length === 0, `  B: ${sent.length} write(s) were sent with no claim, expected none`);
    expect(!!getLastAmendmentBlock(), '  B: the refusal was not recorded for the UI');
    gateResult = {
        refusedAmendments: AMENDMENT_FIELDS.length - acceptedFields.length,
        amendmentCount: AMENDMENT_FIELDS.length,
        writesSent: sent.length,
        reason: getLastAmendmentBlock() ? getLastAmendmentBlock().reason : '',
    };

    // Now WITH a claim: squawk and level go through together.
    setFlightBoardClaimProvider((airports) => claimFromPositions(
        [{ airport: 'IRFD', position: 'TWR', holder: 'CLAIMER' }], airports, 'CLAIMER'));
    const beforeHeld = requests.length;
    const okSquawk = setFlightField(key, 'squawk', '4271', { by: 'CLAIMER', dep: 'IRFD', arr: 'ITKO' });
    const ok = setFlightField(key, 'fl', 'FL370', { by: 'CLAIMER', dep: 'IRFD', arr: 'ITKO' });
    flushTimers();
    await microtasks();
    expect(okSquawk === true, '  B: a holder of the field could not set the squawk');
    expect(ok === true, '  B: a holder of the field could not amend the level');
    const heldPosts = requests.slice(beforeHeld).filter((request) => request.method === 'POST');
    expect(heldPosts.length === 1, `  B: ${heldPosts.length} write(s) sent for a held edit, expected 1`);
    if (heldPosts.length) {
        expect(heldPosts[0].payload.fields.squawk === '4271', `  B: the squawk sent was "${heldPosts[0].payload.fields.squawk}"`);
        expect(heldPosts[0].payload.fields.fl === 'FL370', `  B: the level sent was "${heldPosts[0].payload.fields.fl}"`);
        expect(heldPosts[0].payload.by === 'CLAIMER', `  B: by="${heldPosts[0].payload.by}", expected the controller's own name`);
    }
    expect(getFlightRecord(key) && getFlightRecord(key).fl === 'FL370', '  B: the accepted level is not on the local record');
}

// =====================================================================
// C) a 403 from the endpoint is a decision, not a retry
// =====================================================================
let refusalResult = null;
{
    const key = 'TEST-200';
    // Claim says yes (so it is queued), the endpoint disagrees (stale list).
    setFlightBoardClaimProvider((airports) => claimFromPositions(
        [{ airport: 'IRFD', position: 'TWR', holder: 'CLAIMER' }], airports, 'CLAIMER'));
    setFlightField(key, 'fl', 'FL380', { by: 'CLAIMER', dep: 'IRFD', arr: 'ITKO' });
    setFlightField(key, 'squawk', '4272', { by: 'CLAIMER', dep: 'IRFD', arr: 'ITKO' });
    armedResponse = {
        ok: false,
        status: 403,
        body: {
            error: 'ATC24 does not show CLAIMER holding a controlling position right now.',
            blocked: ['fl'],
        },
    };
    flushTimers();
    for (let i = 0; i < 4; i++) await microtasks();
    const after403 = requests.filter(r => r.method === 'POST' && r.payload.key === key).length;
    expect(after403 === 1, `  C: the refused write was retried (${after403} POSTs), expected exactly 1`);
    const localAfter = getFlightRecord(key) || {};
    expect(!localAfter.fl, `  C: the local record still shows the refused level (${localAfter.fl})`);
    const block = getLastAmendmentBlock();
    expect(!!block && String(block.reason).includes('does not show'),
        `  C: the refusal reason was not kept for the UI (${block && block.reason})`);

    // A later flush must not resurrect the refused write.
    flushTimers();
    await microtasks();
    const total = requests.filter(r => r.method === 'POST' && r.payload.key === key).length;
    expect(total === 1, `  C: a later flush sent the refused write again (${total} POSTs)`);
    refusalResult = { postsSent: after403, postsAfterLaterFlush: total, localLevel: localAfter.fl || '(cleared)', reason: block ? block.reason : '' };
}

// --- report -----------------------------------------------------------------
console.log('Flight-plan amendment rule checked against the shipped src/flightBoard.js');
console.log(`  A) claim rule: ${checks} assertion(s) over no position / position at dep / at arr / CTR / other field / no airports`);
if (gateResult) {
    console.log(`  B) no claim: ${gateResult.refusedAmendments}/${gateResult.amendmentCount} amendment fields refused,`
        + ` writes sent to the board: ${gateResult.writesSent}`);
    console.log(`       wording shown to the controller: ${gateResult.reason}`);
}
if (refusalResult) {
    console.log(`  C) server 403 on a queued amendment: posts sent ${refusalResult.postsSent}, after a later flush ${refusalResult.postsAfterLaterFlush},`
        + ` local level ${refusalResult.localLevel}`);
    console.log(`       reason kept for the UI: ${refusalResult.reason}`);
}
if (failures.length) console.log('\n' + failures.join('\n'));
else console.log('  no failures');
console.log(`\nRESULT: ${failures.length === 0 ? 'PASS' : 'FAIL'} - ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
