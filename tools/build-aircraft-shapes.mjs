#!/usr/bin/env node
/**
 * ATASOFT - builds the radar's aircraft symbols from REAL top-view aircraft
 * shapes, and writes src/data/AircraftShapes.js.
 *
 * Why this tool exists: the scope used to draw every aircraft from a handful of
 * hand-written paths (src/data/AircraftGlyphs.js). A hand-drawn planform at
 * 12-16 px reads as a blob - a rounded body with a wing bar, i.e. roughly a fish
 * with wings. The symbols on a real radar display are the aircraft themselves,
 * scaled: a 737 has two engines under a swept wing, a Cessna has one high
 * straight wing and a nose propeller, a Chinook has two rotors in tandem. That
 * detail is what makes a symbol identifiable at a glance, and it cannot be
 * invented per class by hand - it has to come from a drawing of the aircraft.
 *
 * Source: https://github.com/RexKramer1/AircraftShapesSVG (GPL-3.0, the same
 * licence this project is under - see ATTRIBUTION.md). It publishes one
 * single-piece SVG per ICAO type designator, drawn nose-up in an 80x80 box with
 * the outline as a stroke-only path, which is exactly the geometry this app
 * needs: filling it gives a solid, real silhouette.
 *
 * What this tool does, per shape:
 *   1. downloads <CODE>.svg into public/assets/aircraft-shapes/ if it is not
 *      already there (the raw artwork is shipped, so the files are visible and
 *      redistributed under the same licence, and the build stays reproducible
 *      offline once they exist);
 *   2. reads every <path d="..."> out of it (the Inkscape namespaces, layers,
 *      metadata, patterns and text are dropped - the app has no use for them);
 *   3. measures the drawing by flattening the curves, and computes the single
 *      transform that puts the symbol nose-up at the origin, with its own
 *      half-wingspan equal to the declared span in map units;
 *   4. for a rotary-wing shape, finds the rotor hub (the widest row of the
 *      drawing - where the blades cross) and the rotor radius, so main.js can
 *      keep a real helicopter's rotor turning over the artwork;
 *   5. emits src/data/AircraftShapes.js: shape geometry, the feed-model ->
 *      shape map, the icon-category -> shape map and the resolver the app uses.
 *
 *   node tools/build-aircraft-shapes.mjs             -> rebuild + report
 *   node tools/build-aircraft-shapes.mjs --check     -> fail if the module is stale
 *   node tools/build-aircraft-shapes.mjs --offline   -> never hit the network
 *   node tools/build-aircraft-shapes.mjs --only A320,B738
 *
 * tools/verify-aircraft-glyphs.mjs then checks the *result* against the app's
 * own wiring (every type the feed can report resolves to a shape, every shape
 * exists and parses, the symbols stay legible at scope size).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const ASSET_DIR = path.join(root, 'public/assets/aircraft-shapes');
const OUT_MODULE = path.join(root, 'src/data/AircraftShapes.js');
const RAW_BASE = 'https://raw.githubusercontent.com/RexKramer1/AircraftShapesSVG/main/Shapes%20SVG/';

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const OFFLINE = argv.includes('--offline');
const onlyArg = argv.find(a => a.startsWith('--only'));
const ONLY = onlyArg ? new Set((onlyArg.split('=')[1] || '').split(',').map(s => s.trim()).filter(Boolean)) : null;

// ---------------------------------------------------------------------------
// 1. Which shape draws which aircraft
// ---------------------------------------------------------------------------
// The feed reports a *model name* ("Boeing 737", "Cessna 172", "Chinook"), so
// the map is keyed on exactly the names in src/data/AircraftIconMap.js - the
// file the rest of the app already classifies traffic with. A type without a
// drawing of its own falls back to its icon category, and an unknown type to
// DEFAULT_SHAPE, so nothing ever draws as nothing.
//
// Where the set has no drawing of the exact type, the closest type in the set
// is used and marked below: these are real aircraft, not invented shapes, so a
// stand-in still shows a genuine planform of the right family (a 767 for a
// Cessna 402 would be a different matter - that is why the stand-ins are all
// within their own class).
const MODEL_SHAPE = {
    // --- Airbus -----------------------------------------------------------
    'Airbus A220': 'BCS3',
    'Airbus A320': 'A320',
    'Airbus A330': 'A333',
    'A330 MRTT': 'A332',
    'Airbus A340': 'A343',
    'Airbus A350': 'A359',
    'Airbus A380': 'A388',
    'Airbus Beluga': 'A3ST',            // A300-600ST, its own drawing
    // --- Antonov / Ilyushin ----------------------------------------------
    'An 225': 'A225',
    'An22': 'AN12',                     // set has no An-22; An-12 is its An-12/An-26 family drawing
    // --- ATR / Bombardier regional ---------------------------------------
    ATR72: 'AT75',
    ATR72F: 'AT75',
    'Bombardier Q400': 'DH8D',
    'Bombardier CRJ700': 'CRJ7',
    'DHC-6 Twin Otter': 'D228',         // Twin Otter is not in the set; the Dornier 228 is its layout
    'DHC-6 Twin Otter Amphibian': 'D228',
    // --- Boeing ----------------------------------------------------------
    '707AF1': 'B703',
    'Boeing 707': 'B703',
    'KC-707': 'B703',
    'EC-18B': 'B703',
    'Boeing 727': 'B722',
    'Boeing 727 Cargo': 'B722',
    'C40': 'B738',
    'Boeing 737': 'B738',
    'Boeing 737 Cargo': 'B738',
    '747AF1': 'B744',
    'Boeing 747': 'B744',
    'Boeing 747 Cargo': 'B744',
    DreamLifter: 'BLCF',
    'Boeing 757': 'B752',
    'Boeing 757 Cargo': 'B752',
    'C-32': 'B752',
    KC767: 'B763',
    'Boeing 767': 'B763',
    'Boeing 767 Cargo': 'B763',
    'Boeing 777': 'B77W',
    'Boeing 777 Cargo': 'B77L',
    'Boeing 787': 'B789',
    'B29 SuperFortress': 'B29',
    'B1 Lancer': 'B1 fast',
    'B2 Spirit Bomber': 'B1 fast',      // no B-2 drawing; the Lancer is the set's flying-wing-era bomber
    // --- General aviation / trainers --------------------------------------
    'Cessna 172': 'C172',
    'Cessna 172 Amphibian': 'C172',
    'Cessna 172 Student': 'C172',
    'Cessna 182': 'C172',
    'Cessna 182 Amphibian': 'C172',
    'Cessna Caravan': 'C208',
    'Cessna Caravan Amphibian': 'C208',
    'Cessna Caravan Cargo': 'C208',
    'Cessna 402': 'B350',               // light twin; King Air is the set's twin turboprop
    'Piper PA28181': 'P28A',
    'Piper Cub': 'PC6T',
    'Piper Cub Amphibian': 'PC6T',
    'Cirrus Vision': 'SR22',
    'Diamond DA50': 'DA42',
    'Extra 300s': 'E300',
    'KingAir 260': 'B350',
    'Bombardier Learjet 45': 'LJ35',
    'E190': 'E195',
    // --- Vintage ----------------------------------------------------------
    'Fokker Dr1': 'ST75',               // set has no triplane; Stearman is its open-cockpit vintage
    Hurricane: 'P28A',
    'P51 Mustang': 'P28A',
    'P38 Lightning': 'DA42',            // no P-38 drawing; the DA42 is the set's light twin
    'F4U Corsair': 'P28A',
    'A6M Zero': 'P28A',
    // --- Military ---------------------------------------------------------
    'A10 Warthog': 'A10',
    Concorde: 'MIRA',                   // no Concorde drawing; Mirage is the set's pure delta
    'E-3 Sentry': 'E3CF',
    'Eurofighter Typhoon': 'EUFI',
    F14: 'F15',
    F15: 'F15',
    F16: 'F16',
    'F/A-18 Super Hornet': 'F18S',
    F22: 'F22',
    F35: 'F35',
    'F4 Phantom': 'F15',
    Harrier: 'VF35',
    'Hawk T1': 'HAWK',
    'English Electric Lightning': 'TOR fast',
    'Mig-15': 'F5',
    Gripen: 'SB39',
    SU27: 'F15',
    SU57: 'F22',
    'SR71 BlackBird': 'U2',             // no SR-71 drawing; the U-2 is the set's thin-winged spyplane
    'Avro Vulcan': 'B1 fast',
    // --- Transports / special --------------------------------------------
    'C130 Hercules': 'C130',
    KC130J: 'C130',
    C17: 'C17',
    P8: 'P8',
    'KC-1': 'K35E',                     // tanker; the KC-135 is the set's drawing
    'Lockheed Tristar': 'DC10',         // no L-1011 drawing; DC-10 is the same trijet layout
    'Douglas MD11': 'MD11',
    'Douglas MD11 Cargo': 'MD11',
    'Douglas MD90': 'B712',             // MD-90 is the DC-9 family; the 717 is that drawing
    // --- Rotary -----------------------------------------------------------
    Chinook: 'H47',
    'UH-60': 'H60',
    'UH-60 Coast Guard': 'H60',
    'Bell 412': 'H60',
    'Bell 412 Rescue': 'H60',
    H135: 'EC35',
    'Sikorsky S92': 'S61',
    'Sikorsky S92 Coast Guard': 'S61',
};

// The icon categories of src/data/AircraftIconMap.js. A type whose model name is
// not in MODEL_SHAPE (a new aircraft in the feed) still gets a real aircraft of
// the right kind.
const CATEGORY_SHAPE = {
    Helicopter: 'H60',
    Jet: 'F16',
    GeneralAviation: 'C172',
    TwinGa: 'B350',
    Q400: 'DH8D',
    Rear2: 'B722',
    LearJet: 'LJ35',
    NarrowAirbus: 'A320',
    NarrowBoeing: 'B738',
    757: 'B752',
    Wider2: 'A333',
    777: 'B77W',
    787: 'B789',
    Wide3: 'DC10',
    Wide4: 'A343',
    747: 'B744',
    A380: 'A388',
    Antonov: 'A225',
    Beluga: 'A3ST',
};

const DEFAULT_SHAPE = 'B738';
// Rotary traffic keeps the mint accent it has always had on the scope.
const SHAPE_FILL = { H60: '#8be9c6', H47: '#8be9c6', EC35: '#8be9c6', S61: '#8be9c6' };
const DEFAULT_FILL = '#ffcc33';

// ---------------------------------------------------------------------------
// 2b. The rotor hubs, read off the drawings
// ---------------------------------------------------------------------------
// Every rotary drawing already carries its blades, and main.js keeps a second,
// turning set on top of them so a helicopter reads as a helicopter with a rotor
// that is RUNNING. That overlay has to sit exactly where the drawn blades cross,
// so each hub is given here in the drawing's own metres, together with the blade
// length - hand-read off tools' grid preview rather than guessed, because the
// automatic guesses are wrong on this artwork: the widest row of a 4-blade X is
// the first blade-tip row (y=1 for the H135), not the row the blades cross on
// (y=4.7), and a tandem-rotor Chinook has two hubs that any single-point
// estimate would split the difference between.
const ROTOR_SPEC = {
    // x, y (metres, the drawing's own coordinates) and the blade length.
    H60: [{ x: 9.5, y: 8.6, r: 7.8 }],
    EC35: [{ x: 4.6, y: 4.7, r: 4.4 }],
    S61: [{ x: 9.75, y: 10.25, r: 9.5 }],
    H47: [{ x: 9.4, y: 8.0, r: 8.2 }, { x: 10.1, y: 21.6, r: 8.2 }],
};
const ROTARY_SHAPES = new Set(Object.keys(ROTOR_SPEC));
// A drawing that is not quite nose-up. The Chinook is drawn with its nose a few
// degrees to the right; every other shape in the set is within a degree of
// exactly nose-up (checked with tools/verify-aircraft-glyphs.mjs).
const SHAPE_ROTATION = { H47: -8 };

// ---------------------------------------------------------------------------
// 2. Real size, in map units
// ---------------------------------------------------------------------------
// A symbol's size is information: on the scope a Cessna must not look like a
// 747. The span comes from the aircraft's real wingspan in metres, mapped onto
// the range the scope draws in (a light single half-span of 7.2 map units up to
// a 79.8 m A380 at 12.2), so the icon sizes are the real ones, to scale.
const SPAN_MIN = 7.2;      // half-span, map units - C172
const SPAN_MAX = 12.2;     // half-span, map units - A380
const SPAN_MIN_M = 11.0;   // Cessna 172 wingspan
const SPAN_MAX_M = 79.8;   // Airbus A380 wingspan
const spanForMeters = (m) => SPAN_MIN + (SPAN_MAX - SPAN_MIN) * (Math.min(Math.max(m, SPAN_MIN_M), SPAN_MAX_M) - SPAN_MIN_M) / (SPAN_MAX_M - SPAN_MIN_M);

// Wingspan, metres (ICAO type designator -> the real aircraft). Only used for
// the symbol's size; the planform comes from the downloaded drawing.
const SPAN_M = {
    A10: 17.53, A225: 88.4, A320: 35.8, A332: 60.3, A333: 60.3, A343: 60.3, A359: 64.75, A388: 79.8,
    A3ST: 60.3, AN12: 38.0, AT75: 27.05, B1: 41.8, B29: 43.05, B350: 17.65, B703: 44.42, B712: 28.5,
    B722: 32.92, B738: 35.79, B744: 64.44, B752: 38.05, B763: 47.57, B77L: 64.8, B77W: 64.8, B789: 60.12,
    BCS3: 35.1, BLCF: 64.44, C130: 40.41, C17: 51.75, C172: 11.0, C208: 15.87, CRJ7: 23.24, DA42: 13.55,
    D228: 16.97, DC10: 50.4, DH8D: 28.42, E195: 28.72, E300: 8.0, E3CF: 44.42, EC35: 10.2, EUFI: 10.95, F5: 8.13,
    F15: 13.05, F16: 9.96, F18S: 13.62, F22: 13.56, F35: 10.7, H47: 18.29, H60: 16.36, HAWK: 9.39,
    K35E: 39.88, LJ35: 12.04, MD11: 51.66, MIRA: 9.0, P28A: 10.67, P8: 37.64, PC6T: 15.87, S61: 18.9,
    SB39: 8.4, SR22: 11.68, ST75: 9.8, TOR: 13.91, U2: 31.39, VF35: 10.7,
};
const spanMetersFor = (code) => {
    // "B1 fast" / "TOR fast" are keyed by their family name in SPAN_M.
    const family = code.split(' ')[0];
    return SPAN_M[code] ?? SPAN_M[family] ?? null;
};

// ---------------------------------------------------------------------------
// 3. Path handling
// ---------------------------------------------------------------------------
const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi;

/** Flattens the 'd' attributes into sampled polylines, so the drawing can be
 *  measured (curves included, not just their control points). */
function flatten(dList, steps = 12) {
    const polys = [];
    for (const d of dList) {
        const t = [...d.matchAll(TOKEN)].map(m => (m[1] !== undefined ? m[1] : parseFloat(m[2])));
        let i = 0, cmd = null, x = 0, y = 0, sx = 0, sy = 0, cur = [];
        const num = () => {
            const v = t[i++];
            if (typeof v !== 'number') throw new Error(`path: expected a number near token ${i}`);
            return v;
        };
        const push = (px, py) => cur.push([px, py]);
        const close = () => { if (cur.length >= 2) polys.push(cur); cur = []; };
        // The first coordinate pair of M/m is a moveto; ANY further pairs after
        // it are implicit linetos (`M 1,1 2,2 3,3` is a moveto and two linetos).
        // Reading them as repeated movetos splits the drawing into one-point
        // subpaths and loses that part of the shape - which is exactly how an
        // earlier version of this tool mis-measured the Cessna's left wing.
        let firstPair = true;
        while (i < t.length) {
            const tok = t[i];
            if (typeof tok === 'string') { cmd = tok; i++; firstPair = true; }
            else if (cmd === null) throw new Error('path does not start with a command');
            const rel = cmd >= 'a' && cmd <= 'z';
            switch (cmd.toUpperCase()) {
                case 'M':
                    if (firstPair) {
                        close();
                        firstPair = false;
                        x = rel ? x + num() : num(); y = rel ? y + num() : num();
                        sx = x; sy = y; push(x, y);
                    } else {
                        x = rel ? x + num() : num(); y = rel ? y + num() : num(); push(x, y);
                    }
                    break;
                case 'L':
                    x = rel ? x + num() : num(); y = rel ? y + num() : num(); push(x, y); break;
                case 'H': x = rel ? x + num() : num(); push(x, y); break;
                case 'V': y = rel ? y + num() : num(); push(x, y); break;
                case 'C': {
                    const c1x = rel ? x + num() : num(), c1y = rel ? y + num() : num();
                    const c2x = rel ? x + num() : num(), c2y = rel ? y + num() : num();
                    const ex = rel ? x + num() : num(), ey = rel ? y + num() : num();
                    const x0 = x, y0 = y;
                    for (let s = 1; s <= steps; s++) {
                        const u = s / steps, mu = 1 - u;
                        push(mu * mu * mu * x0 + 3 * mu * mu * u * c1x + 3 * mu * u * u * c2x + u * u * u * ex,
                             mu * mu * mu * y0 + 3 * mu * mu * u * c1y + 3 * mu * u * u * c2y + u * u * u * ey);
                    }
                    x = ex; y = ey; break;
                }
                case 'Q': {
                    const cx = rel ? x + num() : num(), cy = rel ? y + num() : num();
                    const ex = rel ? x + num() : num(), ey = rel ? y + num() : num();
                    const x0 = x, y0 = y;
                    for (let s = 1; s <= steps; s++) {
                        const u = s / steps, mu = 1 - u;
                        push(mu * mu * x0 + 2 * mu * u * cx + u * u * ex, mu * mu * y0 + 2 * mu * u * cy + u * u * ey);
                    }
                    x = ex; y = ey; break;
                }
                case 'Z': close(); x = sx; y = sy; break;
                default:
                    throw new Error(`unsupported path command "${cmd}"`);
            }
        }
        close();
    }
    return polys;
}

/** The <path d> values of a downloaded shape file, in document order. */
function pathData(svg) {
    const out = [];
    for (const m of svg.matchAll(/<path\b[^>]*?\bd="([^"]+)"/g)) out.push(m[1]);
    if (!out.length) {
        for (const m of svg.matchAll(/<path\b[^>]*?\bd='([^']+)'/g)) out.push(m[1]);
    }
    return out;
}

const round2 = (v) => Math.round(v * 100) / 100;

/** Rotates a point clockwise (the way SVG's rotate() does, y axis down). */
function rotatePoint(x, y, deg) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [x * c - y * s, x * s + y * c];
}

// ---------------------------------------------------------------------------
// 4. Build
// ---------------------------------------------------------------------------
async function fetchShape(code) {
    const file = path.join(ASSET_DIR, `${code}.svg`);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    if (OFFLINE) throw new Error(`${code}.svg is not in ${path.relative(root, ASSET_DIR)} and --offline was given`);
    const url = RAW_BASE + encodeURIComponent(`${code}.svg`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed for ${code}: HTTP ${res.status} (${url})`);
    const text = await res.text();
    if (!/<svg/.test(text) || !/<path/.test(text)) throw new Error(`download for ${code} is not an SVG shape (${url})`);
    fs.mkdirSync(ASSET_DIR, { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`  downloaded ${code}.svg`);
    return text;
}

const usedCodes = [...new Set([
    ...Object.values(MODEL_SHAPE),
    ...Object.values(CATEGORY_SHAPE),
    DEFAULT_SHAPE,
])].filter(c => !ONLY || ONLY.has(c)).sort();

const shapes = {};
for (const code of usedCodes) {
    const svg = await fetchShape(code);
    const d = pathData(svg);
    if (!d.length) throw new Error(`${code}: no <path d="..."> in the file`);
    // A transform on a path would silently move the drawing; the whole set is
    // drawn in plain coordinates, so refuse rather than guess.
    for (const m of svg.matchAll(/<path\b[^>]*>/g)) {
        if (/\btransform=/.test(m[0])) throw new Error(`${code}: a <path> carries a transform - handle it explicitly`);
    }
    const polys = flatten(d);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polys) for (const [x, y] of poly) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const w = maxX - minX, h = maxY - minY;
    if (!(w > 1) || !(h > 1)) throw new Error(`${code}: drawing measures ${w.toFixed(2)}x${h.toFixed(2)} - not an aircraft`);

    // Every drawing in this set is 1 unit = 1 METRE (the Cessna measures 11.1 x
    // 8.2 m, the A380 79.4 x 71.1 m, the Extra 300 8.0 x 7.2 m), so a symbol is
    // the real aircraft at one scale - the proportions, including a swept wing
    // or a rotor disc, come out right for free.
    //
    // The one thing that does NOT come from the drawing is the scale itself: a
    // true-to-life scale would draw a 79.8 m A380 eight times the size of an
    // 11 m Cessna, and the Cessna would be two pixels across. The scope range is
    // compressed instead - real wingspan in metres -> half-span in map units,
    // monotonically (see spanForMeters) - and the drawn symbol keeps the real
    // aircraft's own proportions inside that size.
    const spanM = spanMetersFor(code);
    if (!spanM) throw new Error(`${code}: no wingspan in SPAN_M - add the aircraft's real span (metres)`);
    const scale = (2 * spanForMeters(spanM)) / spanM;   // metres -> symbol units
    const rot = SHAPE_ROTATION[code] || 0;
    const cx = minX + w / 2, cy = minY + h / 2;         // the drawing's own centre

    // The mapping is `translate(T) scale(k) rotate(rot)`, applied right to left,
    // i.e. p -> T + k*R*p. T is whatever puts the ROTATED drawing's own bounding
    // box exactly on the origin - measuring the bbox after the rotation is the
    // only way the declared span and length describe what is actually drawn (a
    // rotated Chinook is wider than its unrotated file).
    const project = ([x, y]) => {
        const [rx, ry] = rotatePoint(x, y, rot);
        return [rx * scale, ry * scale];
    };
    let qMinX = Infinity, qMinY = Infinity, qMaxX = -Infinity, qMaxY = -Infinity;
    for (const poly of polys) for (const p of poly) {
        const [qx, qy] = project(p);
        if (qx < qMinX) qMinX = qx; if (qx > qMaxX) qMaxX = qx;
        if (qy < qMinY) qMinY = qy; if (qy > qMaxY) qMaxY = qy;
    }
    const tx = -round2((qMinX + qMaxX) / 2), ty = -round2((qMinY + qMaxY) / 2);
    const transform = `translate(${tx},${ty}) scale(${round2(scale * 10000) / 10000})`
        + (rot ? ` rotate(${rot})` : '');

    const entry = {
        code,
        // Each source <path> stays its own path. Joining them into one `d`
        // silently broke every file whose second path starts with a RELATIVE
        // command (most of them do): the drawing then continued from wherever
        // the first path ended, which put a second, offset aircraft beside the
        // real one. Separate paths also fill independently, so an accent path
        // over the fuselage cannot punch a hole in it.
        paths: d,
        transform,
        // Declared from the drawing, never assumed: half the symbol's own width
        // after the mapping above. A swept-wing shape ("B1 fast", "TOR fast") is
        // genuinely narrower than its aircraft's span, and the data block has to
        // clear what is actually drawn.
        span: round2((qMaxX - qMinX) / 2),
        length: round2(qMaxY - qMinY),
        meters: { span: round2(w), length: round2(h) },
        source: { minX: round2(minX), minY: round2(minY), width: round2(w), height: round2(h) },
    };
    const spec = ROTOR_SPEC[code];
    if (spec) {
        entry.rotors = spec.map(({ x, y, r }) => {
            const [px, py] = project([x, y]);
            if (Math.abs(px + tx) > entry.span || Math.abs(py + ty) > entry.length / 2) {
                throw new Error(`${code}: rotor hub (${x}, ${y}) is outside the drawing`);
            }
            return { x: round2(px + tx), y: round2(py + ty), radius: round2(r * scale) };
        });
    } else if (ROTARY_SHAPES.has(code)) {
        throw new Error(`${code}: rotary shape without a ROTOR_SPEC entry - the spinning blades need a hub`);
    }
    shapes[code] = entry;
}

// ---------------------------------------------------------------------------
// 5. Emit the module
// ---------------------------------------------------------------------------
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const lines = [];
lines.push(`// ATASOFT: the radar's aircraft symbols - REAL top-view aircraft shapes, one`
    + `\n// per aircraft type, plus the mapping from what the feed reports to the shape to`
    + `\n// draw.`
    + `\n//`
    + `\n// GENERATED FILE - do not edit by hand. Everything here comes out of`
    + `\n// tools/build-aircraft-shapes.mjs, which downloads the artwork and re-measures`
    + `\n// it; run that tool after adding a type or a shape.`
    + `\n//`
    + `\n// Artwork: https://github.com/RexKramer1/AircraftShapesSVG (GPL-3.0), one`
    + `\n// single-piece SVG per ICAO type designator, drawn nose-up. The raw files this`
    + `\n// build was made from ship alongside the app in public/assets/aircraft-shapes/.`
    + `\n// See ATTRIBUTION.md.`
    + `\n//`
    + `\n// Geometry convention: the <path> data is the drawing's own coordinate system;`
    + `\`transform\` is the one transform that puts the symbol nose-up (-y), centred on`
    + `\n// the aircraft's position, with its half-wingspan equal to \`span\` in map units.`
    + `\n// \`span\` is the real wingspan mapped onto the scope's size range, so a Cessna`
    + `\n// and a 747 are drawn the size they really are relative to each other.`
    + `\n// \`rotors\` (rotary-wing shapes) are the hubs and radii of the turning rotors`
    + `\n// in those same symbol units, for the blades main.js spins on top of the`
    + `\n// artwork.`
    + `\n`
    + `\n/** code -> { paths, transform, span, length, rotors? } */`
    + `\nexport const AIRCRAFT_SHAPES = {`);
for (const code of Object.keys(shapes).sort()) {
    const s = shapes[code];
    const rotors = s.rotors
        ? `, rotors: [${s.rotors.map(r => `{ x: ${r.x}, y: ${r.y}, radius: ${r.radius} }`).join(', ')}]`
        : '';
    lines.push(`    ${/[^A-Za-z0-9_$]/.test(code) ? q(code) : code}: {`);
    lines.push(`        paths: [${s.paths.map(q).join(', ')}],`);
    lines.push(`        transform: ${q(s.transform)},`);
    lines.push(`        span: ${s.span},`);
    lines.push(`        length: ${s.length}${rotors},`);
    lines.push('    },');
}
lines.push('};');
lines.push('');
lines.push(`/** Feed model name (src/data/AircraftIconMap.js) -> shape code. */`);
lines.push(`export const MODEL_SHAPE = {`);
for (const [model, code] of Object.entries(MODEL_SHAPE)) {
    lines.push(`    ${q(model)}: ${q(code)},`);
}
lines.push('};');
lines.push('');
lines.push(`/** Icon category (src/data/AircraftIconMap.js) -> shape code. */`);
lines.push(`export const CATEGORY_SHAPE = {`);
for (const [cat, code] of Object.entries(CATEGORY_SHAPE)) {
    lines.push(`    ${/[^A-Za-z0-9_$]/.test(cat) ? q(cat) : cat}: ${q(code)},`);
}
lines.push('};');
lines.push('');
lines.push(`export const DEFAULT_SHAPE = ${q(DEFAULT_SHAPE)};`);
lines.push(`export const SHAPE_FILL = { ${Object.entries(SHAPE_FILL).map(([k, v]) => `${k}: ${q(v)}`).join(', ')} };`);
lines.push(`export const DEFAULT_SHAPE_FILL = ${q(DEFAULT_FILL)};`);
lines.push('');
lines.push(`
function resolve(code) {
    const shape = Object.prototype.hasOwnProperty.call(AIRCRAFT_SHAPES, code)
        ? AIRCRAFT_SHAPES[code]
        : AIRCRAFT_SHAPES[DEFAULT_SHAPE];
    return {
        code: Object.prototype.hasOwnProperty.call(AIRCRAFT_SHAPES, code) ? code : DEFAULT_SHAPE,
        paths: shape.paths,
        transform: shape.transform,
        span: shape.span,
        length: shape.length,
        rotors: shape.rotors || null,
        fill: SHAPE_FILL[code] || DEFAULT_SHAPE_FILL,
    };
}

/** The shape to draw for a feed aircraft type, using the type's icon category
 *  when the type itself has no drawing. An unknown type still draws a real
 *  airliner rather than nothing. */
export function shapeForModel(model, category) {
    const name = String(model || '').trim();
    if (name && Object.prototype.hasOwnProperty.call(MODEL_SHAPE, name)) return resolve(MODEL_SHAPE[name]);
    return shapeForCategory(category);
}

export function shapeForCategory(category) {
    const code = Object.prototype.hasOwnProperty.call(CATEGORY_SHAPE, category)
        ? CATEGORY_SHAPE[category]
        : DEFAULT_SHAPE;
    return resolve(code);
}

export default AIRCRAFT_SHAPES;
`.trimStart());

const emitted = lines.join('\n');

if (CHECK) {
    const current = fs.existsSync(OUT_MODULE) ? fs.readFileSync(OUT_MODULE, 'utf8') : '';
    if (current !== emitted) {
        console.error('src/data/AircraftShapes.js is stale - run node tools/build-aircraft-shapes.mjs');
        process.exit(1);
    }
    console.log(`aircraft shapes: ${Object.keys(shapes).length} in use, module up to date`);
    process.exit(0);
}

fs.mkdirSync(path.dirname(OUT_MODULE), { recursive: true });
fs.writeFileSync(OUT_MODULE, emitted);

const bytes = Buffer.byteLength(emitted);
console.log(`aircraft shapes: ${Object.keys(shapes).length} shapes, ${(bytes / 1024).toFixed(0)} KiB of geometry`);
console.log(`  wrote ${path.relative(root, OUT_MODULE)}`);
console.log(`  artwork in ${path.relative(root, ASSET_DIR)} (${fs.readdirSync(ASSET_DIR).filter(f => f.endsWith('.svg')).length} files)`);
for (const code of Object.keys(shapes).sort()) {
    const s = shapes[code];
    console.log(`  ${code.padEnd(9)} span ${String(s.span).padStart(5)} length ${String(s.length).padStart(5)}`
        + `  metres ${String(spanMetersFor(code) ?? '-').padStart(5)}`
        + `  drawn ${String(s.meters.span).padStart(5)}m`
        + (s.rotors ? `  rotors ${s.rotors.map(r => `r=${r.radius}@${r.x},${r.y}`).join(' ')}` : ''));
}
