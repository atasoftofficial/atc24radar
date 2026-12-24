import { cppSource } from './cpp-source.mjs';
// Turn 27: Flight Plan window checks (web + C++ parity).
//   node tools/verify-flight-plan.mjs [--cpp-state <selftest dir>]
// Pure rule tests (same module both sides), source wiring checks for the web
// window and the C++ window, and — when a hidden self-test directory is given
// or ATC24_FP_STATE_DIR is set — the C++ run states against the same rules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    FP_AIRPORTS, FP_WINDOW_INSETS, applyBoardRecordToPlan, clampWindowPos, collectOtherSquawks, editSquawk,
    feedAircraftKey, feedAircraftList, fpBoardKey, fpListSel, fpSeedFor, fpListIndex, generateSquawk, normalizePlan, pickDepArr,
    seedPlanFromFeed,
    planToBoardFields, sanitizeFpField, validSquawk,
} from '../src/flightPlanEdit.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}

// ---------- 1. Squawk conflict -> auto ----------
{
    const others = ['4521', '1234', '7000'];
    const r = editSquawk('4521', others, 'THY123');
    check('conflict: a live squawk of another aircraft is refused', r.ok === true && r.autoAssigned === true && r.rejected === '4521', JSON.stringify(r));
    check('conflict: an auto squawk replaces it (4 octal digits, unique)', validSquawk(r.value) && r.value !== '4521' && !others.includes(r.value), r.value);
    check('conflict: the note marks the conflict and the AUTO squawk', /IN USE/.test(r.note) && /AUTO/.test(r.note) && r.note.includes(r.value), r.note);
    const low = editSquawk(' 4521 ', others, 'THY123');
    check('conflict: whitespace/case normalisation keeps the same decision', low.autoAssigned === true && low.rejected === '4521');
    const many = new Set(others);
    let allUnique = true;
    for (let i = 0; i < 64; ++i) {
        const v = generateSquawk(fpSeedFor('THY' + i), many);
        if (!validSquawk(v) || many.has(v)) { allUnique = false; break; }
        many.add(v);
    }
    check('auto generator never repeats a used squawk (64 in a row)', allUnique, `used=${many.size}`);
    const detA = editSquawk('4521', others, 'THY123').value;
    const detB = editSquawk('4521', others, 'THY123').value;
    check('auto squawk is deterministic for the same aircraft and used set', detA === detB, detA);
    check('auto squawk is free even when the first pick is taken', !many.has(generateSquawk(fpSeedFor('THY0'), many)));
}
// ---------- 2. Empty / free / invalid ----------
{
    const others = ['4521', '1234'];
    const e = editSquawk('', others, 'THY1');
    check('empty squawk is accepted (cleared, not auto)', e.ok === true && e.value === '' && e.autoAssigned === false && /CLEARED/.test(e.note), JSON.stringify(e));
    check('whitespace-only squawk is accepted as cleared', editSquawk('   ', others, 'THY1').value === '');
    const f = editSquawk('7042', others, 'THY1');
    check('free squawk is accepted as typed', f.ok === true && f.value === '7042' && f.autoAssigned === false && /SQUAWK SET/.test(f.note));
    for (const bad of ['12', '12345', '4589', '12a4', '7788']) {
        const b = editSquawk(bad, others, 'THY1');
        check(`invalid squawk "${bad}" is refused with a hint`, b.ok === false && b.autoAssigned === false && /NEEDS 4 DIGITS/.test(b.note), b.note);
    }
}
// ---------- 3. Window clamping ----------
{
    const W = 330, H = 262, VW = 1440, VH = 900;
    const inside = clampWindowPos(500, 300, W, H, VW, VH);
    check('clamp: a window inside the viewport does not move', inside.x === 500 && inside.y === 300);
    const neg = clampWindowPos(-200, -40, W, H, VW, VH);
    check('clamp: negative drag stops at the 8 px top-left margin', neg.x === 8 && neg.y === 8, JSON.stringify(neg));
    const br = clampWindowPos(5000, 5000, W, H, VW, VH);
    check('clamp: bottom-right drag stops 8 px inside the viewport', br.x === VW - W - 8 && br.y === VH - H - 8, JSON.stringify(br));
    const small = clampWindowPos(200, 200, W, H, 300, 240);
    check('clamp: viewport smaller than the window keeps the 8 px origin', small.x === 8 && small.y === 8, JSON.stringify(small));
    const big = clampWindowPos(100, 100, 330, 262, 1360, 900);
    check('clamp: 1360 width still keeps the window fully on screen', big.x + W <= 1360 - 8 && big.y + H <= 900 - 8);
    // Turn 28: the window stays between the top bar and the bottom bar so the
    // bar hits can never win a click on SAVE/CLOSE.
    const ins = clampWindowPos(5000, 5000, W, H, 1440, 900, 8, FP_WINDOW_INSETS);
    check('clamp with bar insets: bottom-right stop is above the bottom bar (1440x900 -> 1102,602)', ins.x === 1102 && ins.y === 602, JSON.stringify(ins));
    const ins2 = clampWindowPos(-5000, -5000, W, H, 1440, 900, 8, FP_WINDOW_INSETS);
    check('clamp with bar insets: top-left stop is below the top bar (8,54)', ins2.x === 8 && ins2.y === 54, JSON.stringify(ins2));
    const ins3 = clampWindowPos(5000, 5000, W, H, 1360, 900, 8, FP_WINDOW_INSETS);
    check('clamp with bar insets: 1360x900 bottom-right stays clear of the bottom bar', ins3.x === 1022 && ins3.y === 602, JSON.stringify(ins3));
}
// ---------- 4. DEP/ARR two-way sync ----------
{
    let plan = normalizePlan({ type: 'IFR', callsign: 'THY1', dep: '', arr: '' });
    plan = pickDepArr(plan, 'dep', 'ITKO');
    check('DEP list -> field: picking ITKO sets dep and highlights the list', plan.dep === 'ITKO' && fpListSel(plan.dep) === 'ITKO');
    plan = { ...plan, dep: 'IRFD' };
    check('DEP field -> list: typing IRFD highlights IRFD', fpListSel(plan.dep) === 'IRFD');
    plan = { ...plan, dep: 'IR' };
    check('DEP field -> list: partial IR highlights the first match (IRFD)', fpListSel(plan.dep) === 'IRFD' && fpListIndex('IR') === FP_AIRPORTS.indexOf('IRFD'));
    plan = pickDepArr(plan, 'arr', 'IPPH');
    check('ARR list -> field: picking IPPH sets arr and highlights the list', plan.arr === 'IPPH' && fpListSel(plan.arr) === 'IPPH');
    plan = { ...plan, arr: 'IB' };
    check('ARR field -> list: partial IB highlights the first match (IBTH)', fpListSel(plan.arr) === 'IBTH');
    check('empty DEP/ARR highlight nothing', fpListSel('') === '' && fpListIndex('') === -1);
    check('list pick is a no-op for other fields', pickDepArr(plan, 'level', 'ITKO').level === plan.level);
    // Board record <-> window fields.
    const fromBoard = applyBoardRecordToPlan(plan, { fl: 'FL350', squawk: '6042', dep: 'IRFD', arr: 'ITKO' });
    check('board -> window: FL/squawk/DEP/ARR are the same data', fromBoard.level === 'FL350' && fromBoard.squawk === '6042' && fromBoard.dep === 'IRFD' && fromBoard.arr === 'ITKO');
    const patch = planToBoardFields(fromBoard);
    check('window -> board: FL/squawk/DEP/ARR round-trip', patch.fl === 'FL350' && patch.squawk === '6042' && patch.dep === 'IRFD' && patch.arr === 'ITKO');
    const keep = applyBoardRecordToPlan(fromBoard, { fl: 'FL270' });
    check('board edit of FL reaches the open window without losing other fields', keep.level === 'FL270' && keep.squawk === '6042' && keep.dep === 'IRFD' && keep.arr === 'ITKO');
    const others = collectOtherSquawks([
        { callsign: 'THY1', squawk: '4521' }, { callsign: 'PGS12', squawk: '1234' }, { callsign: 'NJE9', squawk: '7000' },
    ], 'THY1', new Map([['NJE9', { squawk: '7654' }]]));
    check('conflict set: own squawk excluded, other live squawks and saved plans included', !others.has('4521') && others.has('1234') && others.has('7654') && !others.has('7000'), [...others].join(','));
    // Turn 28 bug (b): a spaced callsign is keyed by the board key on both sides.
    check('board key: "QA 1" -> "QA-1" (same rule as flightKeyFor and atc::boardKey)', fpBoardKey('QA 1') === 'QA-1' && fpBoardKey(' qa_1 ') === 'QA-1' && fpBoardKey('QA--1') === 'QA-1');
    const spaced = collectOtherSquawks([{ callsign: 'QA 1', squawk: '1234' }, { callsign: 'PGS12', squawk: '4521' }], 'QA-1', new Map([['QA-1', { squawk: '1234' }], ['PGS12', { squawk: '4521' }]]));
    check('spaced callsign: own squawk never leaks into the conflict set', !spaced.has('1234') && spaced.has('4521'), [...spaced].join(','));
    const ownKeep = editSquawk('1234', spaced, 'QA-1');
    check('spaced callsign: unchanged own squawk is accepted (no auto regeneration)', ownKeep.ok === true && ownKeep.autoAssigned === false && ownKeep.value === '1234', JSON.stringify(ownKeep));
    const otherClash = editSquawk('4521', spaced, 'QA-1');
    check("spaced callsign: another aircraft's squawk is refused and auto-replaced", otherClash.autoAssigned === true && validSquawk(otherClash.value) && otherClash.value !== '4521' && !spaced.has(otherClash.value), otherClash.value);
    // Turn 28 auditor gap 1: the live data.php feed is a map keyed by callsign
    // with the filed plan in ac.flightPlan and no callsign/key member.
    const feed = {
        'QA 1': { heading: 90, altitude: 900, squawk: '1234', flightPlan: { callsign: 'QA 1', flightrules: 'VFR', departing: 'IRFD', arriving: 'ITKO', route: 'IRFD DCT ITKO', flightlevel: 'FL090' } },
        'PGS12': { heading: 270, altitude: 33000, squawk: '4521', flightPlan: null },
    };
    check('live feed shape: aircraft key comes from the map key, not ac.callsign', feedAircraftKey('QA 1', feed['QA 1']) === 'QA-1' && feedAircraftKey('PGS12', feed['PGS12']) === 'PGS12');
    const feedList = feedAircraftList(feed);
    const feedOthers = collectOtherSquawks(feedList, 'QA-1', new Map([['QA-1', { squawk: '1234' }], ['PGS12', { squawk: '4521' }]]));
    check('live feed shape: conflict set excludes own 1234 and includes PGS12 4521 (never empty)', !feedOthers.has('1234') && feedOthers.has('4521') && feedList.length === 2, [...feedOthers].join(','));
    const feedOwn = editSquawk('1234', feedOthers, 'QA-1');
    const feedClash = editSquawk('4521', feedOthers, 'QA-1');
    check('live feed shape: own unchanged squawk accepted, other aircraft squawk refused -> auto', feedOwn.ok === true && feedOwn.autoAssigned === false && feedOwn.value === '1234' && feedClash.autoAssigned === true && feedClash.value !== '4521' && !feedOthers.has(feedClash.value), feedClash.value);
    const seeded = seedPlanFromFeed('QA 1', feed['QA 1'], null, 'QA-1');
    check('live feed shape: filed ac.flightPlan seeds the window (VFR, IRFD, ITKO, route, FL090, callsign)', seeded.type === 'VFR' && seeded.callsign === 'QA 1' && seeded.dep === 'IRFD' && seeded.arr === 'ITKO' && seeded.route === 'IRFD DCT ITKO' && seeded.level === 'FL090' && seeded.squawk === '1234', JSON.stringify(seeded));
    const seededBare = seedPlanFromFeed('QFA123', { squawk: '7001' }, null, 'QFA123');
    check('live feed shape: bare aircraft falls back to map key and live squawk, IFR by default', seededBare.type === 'IFR' && seededBare.callsign === 'QFA123' && seededBare.squawk === '7001' && seededBare.dep === '');
    const hostileBoard = applyBoardRecordToPlan(plan, { fl: 'FL3<5>0', dep: 'I<RF>D', arr: 'it!ko', squawk: '60<42' });
    check('board record path uses the same sanitiser as typing/normalise', !/[<>!]/.test(hostileBoard.level + hostileBoard.dep + hostileBoard.arr + hostileBoard.squawk) && hostileBoard.level === 'FL350' && hostileBoard.dep === 'IRFD' && hostileBoard.arr === 'ITKO' && hostileBoard.squawk === '6042', JSON.stringify({ fl: hostileBoard.level, dep: hostileBoard.dep, arr: hostileBoard.arr }));
    check('DEP/ARR list pick uses the same sanitiser', pickDepArr(plan, 'dep', 'I<RF>D').dep === 'IRFD' && pickDepArr(plan, 'arr', 'it!ko').arr === 'ITKO');
    const dirty = normalizePlan({ callsign: '<img src=x onerror=alert(1)>' + 'A'.repeat(40), route: 'A'.repeat(200) + '<script>', climb: 'x'.repeat(40), level: '9'.repeat(40), dep: 'i<>t!ko', arr: 'irfd<>', squawk: '12ab3456', type: 'vfr' });
    check('normalizePlan strips HTML metacharacters and caps 16/64/8/6/4/4/4', !/[<>]/.test(dirty.callsign + dirty.route + dirty.dep + dirty.arr) && dirty.callsign.length <= 16 && dirty.route.length <= 64 && dirty.climb.length <= 8 && dirty.level.length <= 6 && dirty.dep === 'ITKO' && dirty.arr === 'IRFD' && dirty.squawk === '1234' && dirty.type === 'VFR', JSON.stringify({ cs: dirty.callsign, dep: dirty.dep, sq: dirty.squawk }));
    check('sanitizeFpField keeps the shared allowlist per field', sanitizeFpField('dep', 'i t-k!o') === 'ITKO' && sanitizeFpField('squawk', '45 21x') === '4521' && sanitizeFpField('route', 'IRFD ITKO<script>'.repeat(9)).length === 64);
}
// ---------- 5. Parity between src/flightPlanEdit.js and desktop/src/flightplan_window.h ----------
{
    const js = read('src/flightPlanEdit.js');
    const h = read('desktop/src/flightplan_window.h');
    const jsAir = (js.match(/FP_AIRPORTS = \[([^\]]+)\]/) || [])[1] || '';
    const hAir = (h.match(/list = \{([^}]+)\}/) || [])[1] || '';
    const norm = (s) => s.replace(/["'\s]/g, '');
    check('shared airport list is identical in web and C++', jsAir && norm(jsAir) === norm(hAir), norm(jsAir));
    const needles = ['1664525', '1013904223', '2166136261', '16777619', '% 7', '% 8'];
    const hNeedles = ['1664525u', '1013904223u', '2166136261u', '16777619u', '% 7u', '% 8u'];
    check('shared LCG/FNV auto-squawk constants match', needles.every((n, i) => js.includes(n) && h.includes(hNeedles[i])) && js.includes('>>> 8') && h.includes('>> 8'));
    check('shared squawk notes match', ['SQUAWK CLEARED', 'SQUAWK NEEDS 4 DIGITS 0-7', 'IN USE - AUTO ', 'SQUAWK SET'].every((n) => js.includes(n) && h.includes(n)));
    check('shared 8 px clamp margin in both implementations', js.includes('FP_WINDOW_MIN_MARGIN = 8') && /clampWindow\([^)]*margin = 8\.0f/.test(h));
    check('C++ editSquawk has the same three branches (empty / invalid / conflict)', /if \(inVal === ''\)|if \(in\.empty\(\)\)/.test(h) && /!validSquawk\(in\)/.test(h) && /otherSquawks\.count\(in\)/.test(h));
}
// ---------- 6. Web wiring ----------
{
    const idx = read('index.php');
    const win = read('src/flightPlanWindow.js');
    const tel = read('src/telemetry.js');
    const css = read('public/style-v10-redesign.css');
    const fb = read('src/flightBoard.js');
    check('index.php has the Flight Plan window markup and fields',
        ['id="fp-window"', 'id="fp-drag"', 'id="fp-type-ifr"', 'id="fp-type-vfr"', 'id="fp-callsign"', 'id="fp-route"', 'id="fp-climb"',
         'id="fp-level"', 'id="fp-dep"', 'id="fp-arr"', 'id="fp-dep-list"', 'id="fp-arr-list"', 'id="fp-squawk"', 'id="fp-auto"',
         'id="fp-note"', 'id="fp-save"', 'id="fp-close"', 'src/flightPlanWindow.js'].every((n) => idx.includes(n)));
    const panel = read('src/panel.js');
    check('FPL boxes are gone from the map and the aircraft panel carries the FPL button',
        !tel.includes('ac-fpl-btn') && panel.includes("fplButton.id = 'panel-fpl-button'") && panel.includes("fplButton.dataset.fplId = id;") && idx.includes('id="aircraft-photo-container"'));
    check('flightPlanWindow opens from the delegated panel FPL button and wires the close/save buttons',
        win.includes("closest('#panel-fpl-button, .ac-fpl-btn')") && win.includes("trigger.getAttribute('data-fpl-id') || ctx.curentAircraftId") && win.includes("$('fp-save').addEventListener") && win.includes("$('fp-close').addEventListener"));
    check('flightPlanWindow drags the header and clamps to the viewport',
        win.includes("head.addEventListener('mousedown'") && win.includes("window.addEventListener('mousemove'") && win.includes('clampWindowPos(x, y, w, h, vw, vh, undefined, FP_WINDOW_INSETS)'));
    check('flightPlanWindow runs the live conflict check on save and marks AUTO',
        win.includes('collectOtherSquawks(feedAircraftList(ctx.aircraftData), state.openKey, boardView())') && win.includes('editSquawk(state.plan.squawk') && win.includes('el.auto.hidden = !p.autoSquawk') && win.includes('res.autoAssigned'));
    check('flightPlanWindow clamps with the bar insets and shares the board key for the conflict check',
        win.includes('FP_WINDOW_INSETS') && win.includes('clampWindowPos(x, y, w, h, vw, vh, undefined, FP_WINDOW_INSETS)') && win.includes('flightKeyFor(id) || feedAircraftKey(id, ac)') && win.includes('feedAircraftKey, feedAircraftList') && win.includes('seedPlanFromFeed(id, ac, record, key)'));
    check('flightPlanWindow uses the single shared sanitiser (no sanitizeInput wrapper, normalizePlan loops FP_FIELDS)', win.indexOf('flightPlanEdit.js?v=') !== -1 && win.includes('sanitizeFpField,') && win.includes('sanitizeFpField(field, input.value)') && !win.includes('sanitizeInput') && read('src/flightPlanEdit.js').includes('for (const field of FP_FIELDS)'));
    check('Turn 31: flightPlanWindow publishes every FPL field through ONE board patch and keeps all fields two-way with the board listener',
        win.includes('applyFlightPatch(state.openKey, planToBoardFields(state.plan)') && win.includes("force: true, by: 'FPL', publish: true")
        && win.includes('onFlightBoardChange(() =>') && win.includes('applyBoardRecordToPlan(state.plan, patch)') && win.includes('recordSnap(') && win.includes('state.board = next')
        && win.includes("for (const k of ['type', 'callsign', 'route', 'climb', 'fl', 'dep', 'arr', 'squawk'])") && win.includes('PUBLISHED') && win.includes("$('fp-published')"));
    check('flightBoard setFlightField delegates to applyFlightPatch; the claim gate is skipped only with force: true and idempotent saves send nothing',
        fb.includes('function setFlightField(key, field, value, options)') && fb.includes('return applyFlightPatch(key, { [field]: value }, options);')
        && fb.includes('const gated = changedFields.filter(f => AMENDMENT_FIELDS.includes(f));') && fb.includes('if (gated.length && opts.force !== true)')
        && fb.includes('if (!changedFields.length && !(wantsPublish && !alreadyPublished))') && fb.includes('pendingFields') && fb.includes('pendingPublish'));
    check('CSS styles the FPL badge and the 330 px Flight Plan card', css.includes('.ac-fpl-btn') && css.includes('#fp-window.fp-window') && css.includes('width: 330px') && css.includes('is-auto'));
    check('flightPlanWindow has ONE source for shared fields: no second plans Map; the board store is the source', !win.includes('plans: new Map') && !win.includes('state.plans') && win.includes('boardView()') && win.includes('getFlightRecord(state.openKey)'));
    check('flightPlanWindow has no unused module exports (loaded as a page module)', !/^\s*export\s/m.test(win) && !win.includes('initFlightPlanWindow') && !win.includes('openFlightPlanFor') && !win.includes('closeFlightPlan') && !win.includes('window.ATASOFT_FP'));
    check('flightPlanWindow stays compact while carrying the shared publish/merge logic (<= 360 lines)', win.split('\n').length <= 360, win.split('\n').length + ' lines');
    const fpStart = css.indexOf('/* Turn 29: Flight Plan window');
    const fpEnd = css.indexOf('/* ATIS alignment: radar console details');
    const fpCss = css.slice(fpStart, fpEnd > fpStart ? fpEnd : undefined);
    check('Flight Plan CSS uses the C++ geometry offsets (168/47/152 columns, 10/186/310 note, 188/264 actions) and stays <= 70 lines', fpCss.includes('.fp-i-cs { left: 168px; top: 47px; width: 152px; }') && fpCss.includes('.fp-save { left: 188px; width: 70px;') && fpCss.includes('.fp-close-btn { left: 264px; width: 56px; }') && fpCss.includes('.fp-note { position: absolute; left: 10px; top: 186px; width: 310px;') && fpCss.split('\n').length <= 70, fpCss.split('\n').length + ' lines');
}
// ---------- 7. C++ wiring ----------
{
    const radar = cppSource('radar');
    const app = cppSource('app');
    const ah = read('desktop/src/app.h');
    const st = read('desktop/src/app_selftest.cpp');
    const pages = cppSource('pages');
    const shell = read('desktop/src/shell.cpp');
    const up = read('desktop/src/updater.cpp');
    const common = read('desktop/src/common.cpp');
    const hdr = read('desktop/src/flightplan_window.h');
    check('C++ radar shows the FPL button in the aircraft panel (not over the map) and opens acplan:<key>',
        radar.includes('L"FPL"') && radar.includes('visibleHit(fpl, "acplan:" + key);') && !radar.includes('entry.point.y - 31.0f'));
    check('C++ Flight Plan window draws title, drag hit, type, callsign, route, climb, level, DEP/ARR, squawk, AUTO, SAVE/CLOSE',
        radar.includes('void App::drawFlightPlanWindow()') && ['fp:drag', 'fp:type:ifr', 'fp:type:vfr', 'field:fp-callsign', 'field:fp-route', 'field:fp-climb',
         'field:fp-level', 'field:fp-dep', 'field:fp-arr', 'fp:dep:list', 'fp:arr:list', 'field:fp-squawk', 'fp:save', 'fp:close', 'L"AUTO"', 'L"FLIGHT PLAN"'].every((n) => radar.includes(n))
        && radar.includes('if (!fpOpen.empty()) drawFlightPlanWindow();'));
    check('C++ window drags from the title bar and clamps every move',
        app.includes('app->fpDragging = true') && app.includes('app->fpRect.x = app->mouseX - app->fpDragDx;') && app.includes('app->fpClampRect();') && ah.includes('void fpClampRect();'));
    check('C++ fpSave reuses the shared conflict/auto rule and marks the saved plan PUBLISHED',
        app.includes('atc::fpwin::editSquawk(e.squawk, others, fpOpen)') && app.includes('e.autoSquawk = res.autoAssigned;')
        && app.includes('e.note = res.ok ? (res.note +') && app.includes('PUBLISHED") : res.note;') && app.includes('cleanBar(rec.climb) + "|1"'));
        app.includes('atc::fpwin::editSquawk(e.squawk, others, fpOpen)') && app.includes('e.autoSquawk = res.autoAssigned;')
    check('C++ typing edits the window fields and Enter saves',
        app.includes('atc::fpwin::isFpFocus(focusField) && !fpOpen.empty()') && app.includes('case atc::fpwin::FocusFpCallsign: target = &fe.callsign; limit = 16; break;')
        && app.includes('case atc::fpwin::FocusFpSquawk:   target = &fe.squawk;   limit = 4;  break;') && app.includes('atc::fpwin::isFpFocus(focusField)) {\n            fpSave();') && !/focusField == 6[1-7]/.test(app));
    check('C++ DEP/ARR list picks update the field and the list highlight follows the field',
        app.includes('id.rfind("fp:pick:", 0) == 0') && st.includes('atc::fpwin::listSel(e.dep, list)') && radar.includes('atc::fpwin::listSel(fpListOpen == 1 ? e.dep : e.arr, list)'));
    check('C++ Flight Plan hits have one owner: fpHit() feeds the hit list at the window draw position (inside drawRadar), no late queue',
        radar.includes('fpHit(saveBtn, "fp:save")') && !radar.includes('hit(saveBtn') && !radar.includes('hit(item') && !radar.includes('hit(box') &&
        shell.includes('void App::fpHit(Rect rect, const std::string& id) {\n    hit(rect, id);\n}') && !shell.includes('fpAppendHits') && !shell.includes('fpWindowHits')
        && shell.indexOf('drawRadar(') < shell.indexOf('drawSettingsOverlay();') && shell.indexOf('drawRadar(') < shell.indexOf('drawTopBar();'));
    check('C++ Flight Plan window draw is split into header / fields / list functions',
        radar.includes('void App::fpDrawHeader(') && radar.includes('void App::fpDrawFields(') && radar.includes('void App::fpDrawListMenu(') && radar.includes('fpSyncBoard(*snap);'));
    check('C++ Flight Plan clamp uses the shared bar-inset helper (no dead H+18 argument)',
        app.includes('clampWindowToBars(fpRect.x, fpRect.y, fpRect.w, fpRect.h, (float)ui.width(), (float)ui.height())') && !app.includes('ui.height() + 18.0f')
        && hdr.includes('kWindowInsetTop = 54.0f') && hdr.includes('kWindowInsetBottom = 36.0f') && hdr.includes('clampWindowToBars('));
    check('C++ focus ids are named enum values; field list and note strings live once in flightplan_window.h',
        hdr.includes('enum FieldFocus : int') && hdr.includes('FocusFpSquawk = 67') && hdr.includes('kNoteDepSet') && hdr.includes('kNoteArrSet')
        && app.includes('atc::fpwin::kNoteDepSet') && !app.includes('"DEP SET "') && radar.includes('atc::fpwin::kNoteNeedsDigits') && !hdr.includes('fields()')
        && app.includes('e.note = e.squawk.empty() ? atc::fpwin::kNoteCleared : atc::fpwin::kNoteSet'));
    check('C++ board -> window live merge (fpSyncBoard) uses the shared board record; QA override hook is under ATC24_QA_BUILD',
        app.includes('void App::fpSyncBoard(const Snapshot& snap)') && radar.includes('fpSyncBoard(*snap);') && app.includes('bool App::fpBoardRecord(')
        && app.includes('#ifdef ATC24_QA_BUILD\n    auto qa = qaBoardEdits.find(key);'));
    check('C++ board row overlay follows a saved window edit for DEP/ARR/FL/squawk (window -> board)',
        pages.includes('if (!fpOv->second.dep.empty()) shownDep = fpOv->second.dep;') && pages.includes('if (!fpOv->second.arr.empty()) shownArr = fpOv->second.arr;') && pages.includes('departureBoard ? shownArr : shownDep'));
    check('C++ private temp script: random 128-bit name, CREATE_NEW, self-deleting; no fixed pid name in updater/uninstaller',
        common.includes('bool writePrivateTempScript(') && common.includes('CREATE_NEW') && common.includes('randomHex(16)')
        && up.includes('writePrivateTempScript(dir, L"atc24-uninstall-", L".cmd", script, scriptPath)') && !up.includes('atc24-uninstall-%lu')
        && !read('desktop/src/uninstaller.cpp').includes('atc24-uninstall-%lu') && read('desktop/src/uninstaller.cpp').includes('writePrivateTempScript(tempDir, L"atc24-uninstall-", L".ps1"'));
    check('C++ DEP/ARR list shows a saved Flight Plan edit by canonical key (window -> list, callsign included)',
        pages.includes('auto fpOv = fpEdits.find(rowKey);') && pages.includes('squawk = fpOv->second.squawk;')
        && pages.includes('shownCallsign = fpOv->second.callsign;') && pages.includes('const std::string rowKey ='));
    check('C++ hidden selftest has the Flight Plan states (44..53) and state JSON block',
        ['44-fp-open', '45-fp-squawk-conflict', '46-fp-squawk-empty', '47-fp-dep-typed', '48-fp-arr-list-open', '49-fp-arr-picked',
         '50-fp-dragged', '51-fp-drag-clamped-br', '52-fp-drag-clamped-tl', '53-fp-closed', '58-fp-pre-merge', '59-fp-board-merge', '60-fp-window-board', '61-fp-closed', '62-fp-settings-overlap', '63-fp-overlap-closed',
         '64-fp-sync-open', '64b-fp-cpp-saved', '65-fp-double-save', '66-fp-reopened', '67-fp-remote-pre', '68-fp-remote-merged', '69-fp-cpp-remerge',
         '70-fp-landing-pre', '71-fp-landed', '72-fp-landed-closed'].every((n) => st.includes(`"${n}"`))
        && st.includes('"flightPlan\\":%s') && st.includes('std::string App::fpStateJson()'));
}
// ---------- 8. C++ hidden run states (optional dir, same rules) ----------
{
    const args = process.argv.slice(2);
    let dir = process.env.ATC24_FP_STATE_DIR || '';
    const i = args.indexOf('--cpp-state');
    if (i >= 0 && args[i + 1]) dir = args[i + 1];
    if (dir && fs.existsSync(dir)) {
        const load = (n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, n + '.json'), 'utf8')); } catch (_) { return null; } };
        const open = load('44-fp-open'), conflict = load('45-fp-squawk-conflict'), empty = load('46-fp-squawk-empty');
        const dep = load('47-fp-dep-typed'), listOpen = load('48-fp-arr-list-open'), picked = load('49-fp-arr-picked');
        const dragged = load('50-fp-dragged'), br = load('51-fp-drag-clamped-br'), tl = load('52-fp-drag-clamped-tl'), closed = load('53-fp-closed');
        const brSave = load('54-fp-br-save'), brClose = load('55-fp-br-close'), tlSave = load('56-fp-tl-save'), tlClose = load('57-fp-tl-close');
        check('[C++ run] FPL button on every aircraft opens the window (330x262) with all controls',
            open && open.flightPlan && open.flightPlan.open === true && open.flightPlan.rect.w === 330 && open.flightPlan.rect.h === 262
            && ['fp:save', 'fp:close', 'fp:drag', 'field:fp-squawk', 'field:fp-dep', 'field:fp-arr', 'fp:dep:list', 'fp:arr:list'].every((n) => (open.hitIds || []).includes(n))
            && (open.hitIds || []).filter((x) => x.startsWith('acplan:')).length >= 1, open ? `acplan=${(open.hitIds || []).filter((x) => x.startsWith('acplan:')).length}` : 'missing');
        check('[C++ run] conflicting squawk is refused and replaced by an AUTO squawk',
            conflict && conflict.flightPlan && conflict.flightPlan.autoSquawk === true && validSquawk(conflict.flightPlan.squawk)
            && conflict.flightPlan.squawk !== conflict.flightPlan.rejected && /IN USE - AUTO/.test(conflict.flightPlan.note || ''),
            conflict ? `${conflict.flightPlan.rejected} -> ${conflict.flightPlan.squawk}` : 'missing');
        check('[C++ run] empty squawk is accepted as cleared', empty && empty.flightPlan && empty.flightPlan.squawk === '' && empty.flightPlan.autoSquawk === false && /CLEARED/.test(empty.flightPlan.note || ''));
        check('[C++ run] DEP typing moves the list selection', dep && dep.flightPlan && dep.flightPlan.dep === 'ITKO' && dep.flightPlan.depListSel === 'ITKO');
        check('[C++ run] ARR list opens and a pick updates field + highlight', listOpen && listOpen.flightPlan && listOpen.flightPlan.listOpen === 2
            && (listOpen.hitIds || []).includes('fp:pick:arr:ITKO') && picked && picked.flightPlan && picked.flightPlan.arr === 'ITKO'
            && picked.flightPlan.arrListSel === 'ITKO' && picked.flightPlan.listOpen === 0);
        check('[C++ run] window drags and stays clamped above the bottom bar and below the top bar (8,54 / W-8,H-36)',
            dragged && dragged.flightPlan && open && Math.abs(dragged.flightPlan.rect.x - open.flightPlan.rect.x) > 40
            && br && br.flightPlan && br.window && Math.abs(br.flightPlan.rect.x + br.flightPlan.rect.w - (br.window.clientW - 8)) <= 2
            && Math.abs(br.flightPlan.rect.y + br.flightPlan.rect.h - (br.window.clientH - 36)) <= 2
            && tl && tl.flightPlan && Math.abs(tl.flightPlan.rect.x - 8) <= 0.6 && Math.abs(tl.flightPlan.rect.y - 54) <= 0.6,
            br ? `br=${br.flightPlan.rect.x},${br.flightPlan.rect.y} tl=${tl && tl.flightPlan.rect.x},${tl && tl.flightPlan.rect.y}` : 'missing');
        check('[C++ run] close removes the window and its hits', closed && closed.flightPlan && closed.flightPlan.open === false
            && !(closed.hitIds || []).some((x) => x === 'fp:save' || x === 'fp:close' || x === 'fp:drag' || x.startsWith('fp:pick:')));
        const corner = (st, id) => {
            const hs = ((st && st.hits) || []).filter((hh) => hh.id === id);
            if (!hs.length) return null;
            const h = hs.reduce((a, b) => (b.y > a.y ? b : a));
            return { x: h.x + h.w - 3, y: h.y + h.h - 3, bottom: h.y + h.h };
        };
        const near = (a, b) => a && b && Math.abs(a.x - b.x) <= 1.0 && Math.abs(a.y - b.y) <= 1.0;
        const sCorner = corner(brSave, 'fp:save');
        check('[C++ run] bottom-right clamp: clicking the SAVE corner saves the plan (window owns the click, no settings hit)',
            brSave && brSave.flightPlan && brSave.flightPlan.open === true && brSave.flightPlan.saved === true && brSave.overlays && brSave.overlays.settingsOpen === false
            && sCorner && near({ x: brSave.lastClickX, y: brSave.lastClickY }, sCorner) && sCorner.bottom <= brSave.window.clientH - 36,
            brSave && sCorner ? `click=${brSave.lastClickX},${brSave.lastClickY} corner=${sCorner.x},${sCorner.y} btnBottom=${sCorner.bottom} barTop=${brSave.window.clientH - 28}` : 'missing');
        const cCorner = corner(brSave, 'fp:close');
        check('[C++ run] bottom-right clamp: clicking the CLOSE corner closes the window (no bar hit)',
            brClose && brClose.flightPlan && brClose.flightPlan.open === false && brClose.overlays && brClose.overlays.settingsOpen === false
            && brClose.overlays.notepadOpen === false && cCorner && near({ x: brClose.lastClickX, y: brClose.lastClickY }, cCorner),
            brClose && cCorner ? `click=${brClose.lastClickX},${brClose.lastClickY} corner=${cCorner.x},${cCorner.y}` : 'missing');
        const tsCorner = corner(tlSave, 'fp:save');
        check('[C++ run] top-left clamp: clicking the SAVE corner saves the plan (no notepad hit)',
            tlSave && tlSave.flightPlan && tlSave.flightPlan.open === true && tlSave.flightPlan.saved === true && tlSave.overlays && tlSave.overlays.notepadOpen === false
            && tlSave.flightPlan.rect.x === 8 && Math.abs(tlSave.flightPlan.rect.y - 54) <= 0.6 && tsCorner && near({ x: tlSave.lastClickX, y: tlSave.lastClickY }, tsCorner),
            tlSave && tsCorner ? `click=${tlSave.lastClickX},${tlSave.lastClickY} corner=${tsCorner.x},${tsCorner.y}` : 'missing');
        const tcCorner = corner(tlSave, 'fp:close');
        check('[C++ run] top-left clamp: clicking the CLOSE corner closes the window (no notepad hit)',
            tlClose && tlClose.flightPlan && tlClose.flightPlan.open === false && tlClose.overlays && tlClose.overlays.notepadOpen === false
            && tcCorner && near({ x: tlClose.lastClickX, y: tlClose.lastClickY }, tcCorner),
            tlClose && tcCorner ? `click=${tlClose.lastClickX},${tlClose.lastClickY} corner=${tcCorner.x},${tcCorner.y}` : 'missing');
        const preMerge = load('58-fp-pre-merge'), boardMerge = load('59-fp-board-merge'), winBoard = load('60-fp-window-board'), closed29 = load('61-fp-closed');
        check('[C++ run] board -> window: a board edit while the window is open merges DEP/ARR/squawk/FL and keeps type/route/callsign',
            preMerge && boardMerge && boardMerge.flightPlan && boardMerge.flightPlan.open === true
            && boardMerge.flightPlan.dep === 'IBTH' && boardMerge.flightPlan.arr === 'IGAR' && boardMerge.flightPlan.squawk === '6042' && boardMerge.flightPlan.level === 'FL250'
            && boardMerge.flightPlan.type === preMerge.flightPlan.type && boardMerge.flightPlan.route === preMerge.flightPlan.route && boardMerge.flightPlan.callsign === preMerge.flightPlan.callsign
            && boardMerge.flightPlan.boardRecord && boardMerge.flightPlan.boardRecord.dep === 'IBTH' && boardMerge.flightPlan.boardRecord.squawk === '6042'
            && boardMerge.flightPlan.note === 'SQUAWK SET',
            boardMerge ? `dep=${boardMerge.flightPlan.dep} arr=${boardMerge.flightPlan.arr} sq=${boardMerge.flightPlan.squawk} lvl=${boardMerge.flightPlan.level}` : 'missing');
        check('[C++ run] window -> board: DEP picked in the window shows on the board row while the board record keeps its own DEP',
            winBoard && winBoard.flightPlan && winBoard.flightPlan.dep === 'IPPH' && winBoard.flightPlan.boardRow && winBoard.flightPlan.boardRow.dep === 'IPPH'
            && winBoard.flightPlan.boardRow.arr === 'IGAR' && winBoard.flightPlan.boardRow.fl === 'FL250' && winBoard.flightPlan.boardRow.squawk === '6042'
            && winBoard.flightPlan.boardRecord && winBoard.flightPlan.boardRecord.dep === 'IBTH' && winBoard.flightPlan.note === 'DEP SET IPPH',
            winBoard ? `dep=${winBoard.flightPlan.dep} row=${JSON.stringify(winBoard.flightPlan.boardRow)}` : 'missing');
        check('[C++ run] the window closes after the merge states and keeps no window hits', closed29 && closed29.flightPlan && closed29.flightPlan.open === false
            && !(closed29.hitIds || []).some((x) => x.startsWith('fp:') || x.startsWith('field:fp-')));
        const ov = load('62-fp-settings-overlap'), ovc = load('63-fp-overlap-closed');
        const oh = (ov && ov.hits) || [];
        const lastFp = oh.reduce((m, h, i) => (/^(fp:|field:fp-)/.test(h.id) ? i : m), -1);
        const blkIdx = oh.findIndex((h) => h.id === 'settings:block');
        const blk = oh[blkIdx], fr = ov && ov.flightPlan && ov.flightPlan.rect;
        const ovArea = blk && fr ? Math.max(0, Math.min(blk.x + blk.w, fr.x + fr.w) - Math.max(blk.x, fr.x)) * Math.max(0, Math.min(blk.y + blk.h, fr.y + fr.h) - Math.max(blk.y, fr.y)) : 0;
        check('[C++ run] Settings over the Flight Plan window at the bottom-right clamp: hits are in draw order (every Settings overlay hit after every FP hit), so the reverse scan picks the visible Settings panel',
            ov && ov.flightPlan && ov.flightPlan.open === true && fr && ov.window && fr.x === ov.window.clientW - 8 - 330 && Math.abs(fr.y - (ov.window.clientH - 36 - 262)) <= 0.6 && ov.overlays && ov.overlays.settingsOpen === true
            && lastFp >= 0 && blkIdx > lastFp && ovArea > 0,
            ov && fr ? `fpRect=${fr.x},${fr.y} lastFp=${lastFp} settingsBlock=${blkIdx} overlapArea=${Math.round(ovArea)}` : 'missing');
        check('[C++ run] closing Settings and the window leaves no FP hits', ovc && ovc.flightPlan && ovc.flightPlan.open === false && ovc.overlays && ovc.overlays.settingsOpen === false
            && !(ovc.hitIds || []).some((x) => x.startsWith('fp:') || x.startsWith('field:fp-')));
        let probe = null;
        try { probe = JSON.parse(fs.readFileSync(path.join(dir, 'scriptprobe.json'), 'utf8')); } catch (_) { probe = null; }
        check('[C++ run] private temp script: random name in temp, distinct, marker ran, self-deleted, cannot run again',
            probe && probe.ok === true && probe.created === true && probe.distinct === true && probe.inTemp === true && probe.tokenLen >= 32
            && probe.markerRan === true && probe.selfDeleted === true && probe.rerunBlocked === true,
            probe ? `name=${probe.name} token=${probe.tokenLen}` : 'missing');
    } else {
        console.log('NOTE  C++ run states not provided here; verify-headless-selftest.mjs checks them on the hidden run');
    }
}
const failed = checks.filter((c) => !c.ok);
console.log(`\n${failed.length === 0 ? 'PASS' : 'FAIL'} (${checks.length} flight-plan checks, ${failed.length} failed)`);
if (failed.length) { for (const f of failed) console.log('  - ' + f.name); process.exit(1); }
