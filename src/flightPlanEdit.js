// Turn 27: Flight Plan edit rules (pure, no DOM). Mirrors
// desktop/src/flightplan_window.h exactly: live squawk conflict check, deterministic
// auto squawk, invalid input rejection, window clamping and the DEP/ARR
// airport list lookups.

export const FP_AIRPORTS = ['IBTH', 'IGAR', 'IGRV', 'ISAU', 'IPPH', 'IRFD', 'ITKO', 'IBLT'];
export const FP_FIELDS = ['type', 'callsign', 'route', 'climb', 'level', 'dep', 'arr', 'squawk'];
export const FP_WINDOW_MIN_MARGIN = 8;
// The window stays between the top bar (46 px) and the bottom bar (28 px)
// with the 8 px margin, the same rule as C++ App::fpClampRect.
export const FP_WINDOW_INSETS = { top: 54, bottom: 36 };
const UNSAFE_PLAN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isFpField(field) {
    return typeof field === 'string' && FP_FIELDS.includes(field) && !UNSAFE_PLAN_KEYS.has(field);
}

export function setFpField(plan, field, value) {
    if (!plan || typeof plan !== 'object' || !isFpField(field)) return false;
    Object.defineProperty(plan, field, { value, writable: true, enumerable: true, configurable: true });
    return true;
}

// The shared flight-board key: trim, uppercase, runs of space/underscore/dash
// -> one dash. Same as normalizeFlightKey() in src/flightBoard.js and
// atc::boardKey() in the C++ client, so the window compares the same keys as
// the conflict check does on the other side.
export function fpBoardKey(value) {
    return fpTrimUpper(value).replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');
}

export function fpTrimUpper(raw) {
    return String(raw == null ? '' : raw).trim().toUpperCase();
}

export function validSquawk(v) {
    return /^[0-7]{4}$/.test(String(v == null ? '' : v));
}

export function fpSeedFor(key) {
    let h = 2166136261 >>> 0;
    const s = String(key == null ? '' : key).toUpperCase();
    for (let i = 0; i < s.length; ++i) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return ((h & 0x7fffffff) >>> 0) | 1;
}

// Deterministic four-digit octal squawk generator (same LCG as the C++ header).
export function generateSquawk(seed, used) {
    const taken = used instanceof Set ? used : new Set(Array.isArray(used) ? used : []);
    let x = (seed >>> 0) || 1;
    for (let attempt = 0; attempt < 4096; ++attempt) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        let v = x >>> 8;
        const d0 = 1 + (v % 7); v = Math.floor(v / 7);
        const d1 = v % 8; v = Math.floor(v / 8);
        const d2 = v % 8; v = Math.floor(v / 8);
        const d3 = v % 8;
        const s = `${d0}${d1}${d2}${d3}`;
        if (!taken.has(s)) return s;
    }
    for (let n = 0; n < 4096; ++n) {
        const s = `${1 + (n % 7)}${Math.floor(n / 7) % 8}${Math.floor(n / 56) % 8}${Math.floor(n / 448) % 8}`;
        if (!taken.has(s)) return s;
    }
    return '7000';
}

// Squawk edit: empty is accepted (cleared); anything that is not four octal
// digits is rejected with a hint; a squawk used by another live aircraft is
// refused and replaced by an auto squawk that is free.
export function editSquawk(rawInput, otherSquawks, key) {
    const inVal = fpTrimUpper(rawInput);
    const others = otherSquawks instanceof Set ? otherSquawks : new Set(Array.isArray(otherSquawks) ? otherSquawks : []);
    if (inVal === '') return { ok: true, autoAssigned: false, value: '', rejected: '', note: 'SQUAWK CLEARED' };
    if (!validSquawk(inVal)) return { ok: false, autoAssigned: false, value: inVal, rejected: inVal, note: 'SQUAWK NEEDS 4 DIGITS 0-7' };
    if (others.has(inVal)) {
        const used = new Set(others);
        used.add(inVal);
        const gen = generateSquawk(fpSeedFor(key), used);
        return { ok: true, autoAssigned: true, value: gen, rejected: inVal, note: `SQUAWK ${inVal} IN USE - AUTO ${gen}` };
    }
    return { ok: true, autoAssigned: false, value: inVal, rejected: '', note: 'SQUAWK SET' };
}

// Live squawks of every aircraft except the one being edited. The window's
// own saved plan (if any) overrides the feed value for that other aircraft.
export function collectOtherSquawks(aircraftList, ownKey, plans) {
    const own = fpBoardKey(ownKey);
    const out = new Set();
    for (const ac of aircraftList || []) {
        if (!ac) continue;
        // A live aircraft carries its canonical board key in ac.key (the feed
        // id) and possibly a published callsign override. If EITHER resolves
        // to the window's own key, the aircraft is the one being edited and
        // its squawk must never enter the conflict set (the double-save bug
        // that used to auto-replace the controller's own squawk).
        const lookupKeys = [ac.key, ac.callsign, ac.filedCallsign].map(fpBoardKey).filter(Boolean);
        if (!lookupKeys.length || lookupKeys.includes(own)) continue;
        // Plans are keyed by the canonical board key; try every alias, then
        // the raw text as a legacy fallback.
        let plan = null;
        if (plans && plans.get) {
            for (const k of lookupKeys) {
                if (plans.get(k)) { plan = plans.get(k); break; }
            }
            if (!plan) plan = plans.get(fpTrimUpper(ac.callsign || ac.key)) || null;
        }
        const value = plan && plan.squawk !== undefined ? plan.squawk : (ac.squawk || '');
        if (value) out.add(fpTrimUpper(value));
    }
    return out;
}

export function fpListIndex(value, list = FP_AIRPORTS) {
    const v = fpTrimUpper(value);
    if (!v) return -1;
    return list.findIndex(code => code.startsWith(v));
}

export function fpListSel(value, list = FP_AIRPORTS) {
    const i = fpListIndex(value, list);
    return i >= 0 ? list[i] : '';
}

// Clamp a window rectangle to the viewport with the shared 8 px margin.
export function clampWindowPos(x, y, w, h, vw, vh, margin = FP_WINDOW_MIN_MARGIN, insets = null) {
    const top = insets && insets.top != null ? insets.top : margin;
    const bottom = insets && insets.bottom != null ? insets.bottom : margin;
    const maxX = Math.max(margin, vw - w - margin);
    const maxY = Math.max(top, vh - h - bottom);
    const cx = Math.min(Math.max(x, margin), maxX);
    const cy = Math.min(Math.max(y, top), maxY);
    return { x: cx, y: cy };
}

// One allowlist sanitiser per Flight Plan field: uppercase, field charset
// only, hard length cap. Used for typing, for normalisePlan() and for data
// that arrives from a board record, so no HTML metacharacter can survive.
export function sanitizeFpField(field, raw) {
    const v = fpTrimUpper(raw);
    if (field === 'squawk') return v.replace(/[^0-9]/g, '').slice(0, 4);
    if (field === 'dep' || field === 'arr') return v.replace(/[^A-Z]/g, '').slice(0, 4);
    if (field === 'level') return v.replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (field === 'climb') return v.replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (field === 'callsign') return v.replace(/[^A-Z0-9 _-]/g, '').slice(0, 16);
    if (field === 'route') return v.replace(/[^A-Z0-9 ./_-]/g, '').slice(0, 64);
    return v;
}

export function normalizePlan(plan) {
    const src = plan || {};
    const out = {
        type: fpTrimUpper(src.type) === 'VFR' ? 'VFR' : 'IFR',
        autoSquawk: !!src.autoSquawk, note: src.note || '', saved: !!src.saved,
        published: !!src.published, publishedBy: typeof src.publishedBy === 'string' ? src.publishedBy : '',
        publishedAt: Number(src.publishedAt) || 0, fplRev: Number(src.fplRev) || 0,
    };
    for (const field of FP_FIELDS) {
        if (field !== 'type') out[field] = sanitizeFpField(field, src[field]);
    }
    return out;
}

// Board record -> window fields (fl = level). Shared fields only; the window
// keeps its own type/route/climb when the board record has no such value.
export function applyBoardRecordToPlan(plan, record) {
    const out = normalizePlan(plan);
    const rec = record || {};
    if (typeof rec.fl === 'string') out.level = sanitizeFpField('level', rec.fl);
    if (typeof rec.squawk === 'string') out.squawk = sanitizeFpField('squawk', rec.squawk);
    // String values apply even when empty: a live patch that clears a field
    // must clear the window's copy too. Only keys present in the record are
    // touched; server records omit empty fields so the feed fallback stays
    // when the window is opened with no published value for that field.
    if (typeof rec.dep === 'string') out.dep = sanitizeFpField('dep', rec.dep);
    if (typeof rec.arr === 'string') out.arr = sanitizeFpField('arr', rec.arr);
    // Turn 31: callsign, route, climb and rules are board fields too, so the
    // window reopens with the published plan instead of the stale feed copy.
    if (typeof rec.callsign === 'string') out.callsign = sanitizeFpField('callsign', rec.callsign);
    if (typeof rec.route === 'string') out.route = sanitizeFpField('route', rec.route);
    if (typeof rec.climb === 'string') out.climb = sanitizeFpField('climb', rec.climb);
    const rules = fpTrimUpper(rec.type);
    if (rules === 'IFR' || rules === 'VFR' || rules === 'SVFR') out.type = rules === 'VFR' ? 'VFR' : 'IFR';
    if ('published' in rec) out.published = rec.published === '1' || rec.published === true;
    if (typeof rec.publishedBy === 'string') out.publishedBy = rec.publishedBy;
    if (rec.publishedAt != null) out.publishedAt = Number(rec.publishedAt) || 0;
    if (rec.fplRev != null) out.fplRev = Number(rec.fplRev) || 0;
    return out;
}

// Live feed shape (data.php): the aircraft map is keyed by callsign, the
// entry itself carries no callsign/key member, and the filed plan sits in
// ac.flightPlan (callsign, flightrules, departing, arriving, route,
// flightlevel). These helpers make the window work on that real shape and
// still accept the flat shape used in unit fixtures.
export function feedAircraftKey(id, ac) {
    const a = ac || {};
    return fpBoardKey(id) || fpBoardKey(a.callsign) || fpBoardKey(a.key);
}

export function feedAircraftList(aircraftMap) {
    const out = [];
    for (const [id, ac] of Object.entries(aircraftMap || {})) {
        if (!ac || typeof ac !== 'object') continue;
        out.push({ ...ac, key: ac.key || id });
    }
    return out;
}

export function seedPlanFromFeed(id, ac, record, fallbackKey) {
    const a = ac || {};
    const fp = a.flightPlan && typeof a.flightPlan === 'object' ? a.flightPlan : {};
    const rec = record || {};
    const rules = fpTrimUpper(a.rules || a.flightrules || fp.flightrules || '');
    const pick = (...vals) => {
        for (const v of vals) {
            if (typeof v === 'string' && v.trim()) return v;
        }
        return '';
    };
    return normalizePlan({
        type: rules === 'VFR' ? 'VFR' : 'IFR',
        callsign: pick(a.callsign, fp.callsign, id, fallbackKey),
        route: pick(a.route, fp.route),
        climb: pick(a.climb, fp.climb, rec.climb),
        level: pick(a.level, fp.flightlevel, rec.fl),
        dep: pick(a.dep, fp.departing, rec.dep),
        arr: pick(a.arr, fp.arriving, rec.arr),
        squawk: pick(a.squawk, fp.squawk, rec.squawk),
        note: '',
    });
}

// Window fields -> flight board record patch. EVERY FPL field travels, so
// saving the window is a complete, idempotent publish of the plan.
export function planToBoardFields(plan) {
    const p = normalizePlan(plan);
    return {
        type: p.type, callsign: p.callsign, route: p.route, climb: p.climb,
        fl: p.level, dep: p.dep, arr: p.arr, squawk: p.squawk,
    };
}

// DEP/ARR list selection -> plan patch (list -> field). The reverse direction
// (field -> list highlight) is fpListSel(field), so both always match.
export function pickDepArr(plan, field, code) {
    if (field !== 'dep' && field !== 'arr') return plan;
    const out = { ...plan };
    out[field] = sanitizeFpField(field, code);
    return out;
}
