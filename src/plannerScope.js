// =====================================================================
// ATASOFT ATC24 Radar - the planner's own scope (the PLAN VIEW)
// ---------------------------------------------------------------------
// WHY THIS FILE EXISTS: the planner first shipped its plan view as a fitted
// diagram - real geometry, but a handful of dots and no map. That is useless
// for actually planning a route: you cannot see where the airport is, where
// the fixes are, how the traffic is sitting, or zoom in to click the right
// waypoint. This module is a REAL scope, built from the radar's own assets
// and its own data, so the picture the pilot plans against is the picture the
// controller works against:
//
//   * the same coast artwork (public/assets/coast.svg),
//   * the same airspace boundaries and range rings,
//   * the same hand-drawn approach charts (public/assets/maps/<ICAO>/*.svg,
//     listed by the existing approaches.php and placed with the same
//     ChartOffsets / ChartPlacement correction the radar applies),
//   * ALL of the project's real fixes (src/data/fixes.js - the same table the
//     radar draws), clickable to add/remove them from the route,
//   * every runway threshold this build has measured (src/data/RunwayThresholds.js),
//   * live aircraft from the radar's own feed, drawn with the same real
//     top-view aircraft drawings (src/data/AircraftShapes.js), the same airline logo badges
//     (logos.php) and a data block carrying their real altitude/speed/heading.
//
// The DOM ids and classes are deliberately the radar's own (#map-svg,
// .coast-layer, .range-ring, .aircraft-label, ...) so public/style.css paints
// this scope with exactly the same palette, and there is no second copy of
// the map styling to keep in sync. It uses the same world coordinate space
// and the same NM_TO_UNITS, so a distance read here is the distance there.
//
// It is additive: it reads the shared data modules and never writes to them,
// and it owns only the elements it creates inside its own scope element.
// =====================================================================

import fixesData from './data/fixes.js?v=804894396';
import AircraftIconMapJson from './data/AircraftIconMap.js?v=804894396';
import RunwayThresholds from './data/RunwayThresholds.js?v=804894396';
import ChartOffsets from './data/ChartOffsets.js?v=804894396';
import ChartPlacement from './data/ChartPlacement.js?v=804894396';
import { RadarChartPlacements } from './data/RadarChartPlacements.js?v=804894396';
import airportInfo from './data/AirportInfo.js?v=804894396';
import CallsignMapJson from './data/CallsignMap.js?v=804894396';
import AirlineMapJson from './data/AirlineMap.js?v=804894396';
import { shapeForModel } from './data/AircraftShapes.js?v=804894396';
import AcftTypeMap from './data/AcftTypeMap.js?v=804894396';
// ATASOFT: same versioned asset URLs as the radar - a re-uploaded chart must
// not keep showing from a week-long browser/CDN cache (see src/assetUrl.js).
import { assetUrl } from './assetUrl.js?v=804894396';
import { initClientLog } from './clientLog.js?v=804894396';
initClientLog();

// The same colour substitution main.js performs on these very files before it
// injects them: they are hand-drawn for a white page, so their flat #333333
// paint (and the `fill`/`stroke` attributes) is redirected at the stylesheet's
// own variables instead of being edited into the artwork.
const COAST_PAINT = [
    [/(fill|stroke)="[^"]*"/g, ''],
    [/#333333/gi, 'var(--map-land)'],
    [/rgb\(\s*51\s*,\s*51\s*,\s*51\s*\)/gi, 'var(--map-land-edge)'],
    [/stroke\s*:\s*none/gi, 'stroke:var(--map-land-edge)'],
];
const BOUNDARY_PAINT = [[/#333333/gi, 'var(--map-boundary)']];
// The canvas box every map asset in the project is drawn on (see
// src/centre.js MAP_BOUNDS - the same numbers, and the same half-extents
// main.js derives by centring this box on the origin).
const MAP_CANVAS = { w: 963.54999, h: 920.03003 };

const NS = 'http://www.w3.org/2000/svg';

// Same scale the radar uses (src/main.js NM_TO_UNITS).
const NM_TO_UNITS = 3307.14286 / 100;
// Same range rings the radar draws (src/main.js RANGE_RING_NM).
const RANGE_RING_NM = [1, 2.5, 5, 10, 20];
// The transform src/main.js drawFixes() places a fix at, to the digit.
const FIX_DIVISOR = 33.4;
const FIX_OFFSET_X = 20;
const FIX_OFFSET_Y = 12;
// Screen-constant type for the data blocks, and map-unit type for the fixes
// (the radar lets fix lettering grow with the zoom on purpose - it is the one
// label you need to read when you zoom in on a waypoint).
const LABEL_PX = 12;
const LABEL_HALO_PX = 3;
// The data block sits to the right of the symbol, one screen gap away, with
// its lines stacked 1.2em apart - the same arrangement the radar uses, so the
// same aircraft reads the same way on both pages.
const LABEL_OFFSET_PX = 13;
const LABEL_LINE_EM = 1.2;
const FIX_FONT_UNITS = 12;
const FIX_GLYPH_UNITS = 12;
// The fix symbols are hand-drawn in a 16-unit box (see FIX_GLYPHS).
const FIX_GLYPH_BOX = 16;
// The band of screen pixels a fix symbol / name is held inside (see relayout).
// Without a floor, 143 waypoints at world zoom are specks the pilot cannot
// pick out - the exact reason this scope exists.
const FIX_GLYPH_MIN_PX = 11;
const FIX_GLYPH_MAX_PX = 26;
// ATASOFT: 11 px, up from 9.5. A fix name is the only thing on this scope a
// pilot actually reads before planning the next leg; at 9.5 px on a wide view
// it was smaller than the smallest text the radar itself draws. 7 px of dark
// halo behind the letters, also constant in screen pixels.
const FIX_LABEL_MIN_PX = 11;
const FIX_LABEL_MAX_PX = 26;
const FIX_LABEL_HALO_PX = 1.9;
const FIX_GLYPH_HALF_PX = 7;

function clampPx(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}
const GLYPH_SCALE = 0.85;
// The symbol's rim, in screen pixels - the same hairline the radar uses (see
// GLYPH_STROKE_PX in src/main.js): one pixel on a 15 px planform closed the
// tailplane and the fin into a blob.
const GLYPH_STROKE_PX = 0.7;
const GLYPH_STROKE_COLOR = '#9a7412';
// The required-heading bug: a small arrow held beside the followed aircraft and
// turned to the heading it should fly, so the number at the top of the page and
// the picture on the map say the same thing. Screen pixels, like every other
// annotation on this scope.
const REQ_ARROW_PX = 16;
const REQ_OFFSET_PX = 30;
const REQ_ARROW_BOX = 10;
const REQ_ARROW_PATH = 'M0,-5 L3.6,4.2 L0,2.2 L-3.6,4.2 Z';
const LOGO_PX = 22;
const ZOOM_INTENSITY = 0.1;
const ZOOM_MIN = 0.06;
const ZOOM_MAX = 60;
// A click and a pan are the same gesture to the mouse; anything under this
// many pixels of movement counts as a click on whatever was under it.
const CLICK_SLOP_PX = 5;

const callsignMap = new Map(Object.entries(CallsignMapJson));
const airlineMap = new Map(Object.entries(AirlineMapJson));
// Same classification table the radar resolves a type through (see main.js:
// new Map(Object.entries(AircraftIconMap))).
const aircraftIconMap = new Map(Object.entries(AircraftIconMapJson));

// Compact stand-ins for the radar's own fix symbols, drawn in the same shapes
// (triangle = waypoint, square-in-circle = VOR/DME, gear = VORTAC) and sized
// per zoom the same way.
const FIX_GLYPHS = {
    waypoint: '<path d="M8 1 L15 14 L1 14 Z" />',
    vordme: '<path d="M8 2 L14 8 L8 14 L2 8 Z" /><circle cx="8" cy="8" r="2.4" />',
    vortac: '<path d="M8 1 L15 14 L1 14 Z" /><circle cx="8" cy="9" r="2.4" />',
};

// ATASOFT: the fix types are colour-coded so a route can be read at a glance
// without hovering each name: waypoint = scope cyan, VOR/DME = amber, VORTAC =
// pale violet (a tint of the accent, so the palette stays one system). The
// route colour (green) and the hover colour (accent violet) are states, not
// types - they live in public/style-planner.css and outrank these defaults, so
// a selected waypoint is still green and a hovered VORTAC still lights up.
// Every value is a palette variable, never a new hard-coded colour.
const FIX_TYPE_COLOR = {
    waypoint: 'var(--accent-2)',
    vordme: 'var(--warning)',
    vortac: 'color-mix(in srgb, var(--accent) 62%, var(--text))',
};
const FIX_DEFAULT_COLOR = 'var(--accent-2)';

function el(name, attrs) {
    const node = document.createElementNS(NS, name);
    if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
}

function text(parent, attrs, value) {
    const node = el('text', attrs);
    node.textContent = value;
    parent.appendChild(node);
    return node;
}

function fixWorld(fix) {
    return { x: Number(fix.x) / FIX_DIVISOR + FIX_OFFSET_X, y: Number(fix.y) / FIX_DIVISOR + FIX_OFFSET_Y };
}

/** The same correction the radar applies to a chart, from the same two data
 *  files, composed in the same order (ChartOffsets translate, then the
 *  measured placement's translate/scale/rotate). */
function chartTransform(icao, kind) {
    const parts = [];
    const off = ChartOffsets[icao];
    if (off && (Number(off.x) || Number(off.y))) parts.push(`translate(${Number(off.x) || 0},${Number(off.y) || 0})`);
    const place = ChartPlacement[icao] && ChartPlacement[icao][kind];
    if (place) {
        const x = Number(place.x) || 0, y = Number(place.y) || 0;
        const s = Number(place.s), rot = Number(place.rot);
        if (x || y) parts.push(`translate(${x},${y})`);
        if (Number.isFinite(s) && s !== 1) parts.push(`scale(${s})`);
        if (Number.isFinite(rot) && rot) parts.push(`rotate(${rot})`);
    }
    return parts.length ? parts.join(' ') : null;
}

/**
 * @param {object} opts
 *   svg           the scope <svg> this module draws into (required)
 *   getRoute      () => the selected fix identifiers, in order
 *   onToggleFix   (identifier) => void - a click on a fix in the scope
 *   onSelectAircraft (key) => void - a click on an aircraft
 *   onMapClick    ({x, y}) => void - a click on the map itself (world units),
 *                 i.e. not on a fix or an aircraft: this is how the Sky Art
 *                 Maker is drawn on, so the world point is passed straight
 *                 through and nothing about it is guessed here
 *   getSelectedAircraft () => key or ''
 *   apiBase       '' or the backend host, for logos.php (same as index.php)
 */
export function createPlannerScope(opts) {
    const options = Object.assign({
        svg: null,
        getRoute: () => [],
        onToggleFix: null,
        onSelectAircraft: null,
        onMapClick: null,
        getSelectedAircraft: () => '',
        onStatus: null,
        apiBase: '',
    }, opts || {});

    const svg = options.svg;
    let ready = false;
    let currentZoom = 1;
    let baseViewBox = null;         // { x, y, w, h } the initial fit
    let panning = null;
    let movedPx = 0;
    let followAircraft = true;
    let showCharts = true;
    let showFixes = true;
    let logoMap = new Map();
    let failedLogoUrls = new Map();
    // The world: one <g id="map-svg"> holding every layer, so public/style.css
    // paints the coast here with exactly the land/edge palette it uses on the
    // radar. The planner's own <svg> is the viewport, so its viewBox is the
    // single pan/zoom control for the whole picture.
    let world = null;
    const layers = {};
    const fixElements = new Map();
    const fixWorldPos = new Map();   // identifier -> world x/y, for screen-space declutter
    const planeElements = new Map();
    const chartElements = new Map();  // ICAO -> nested <svg>
    const chartRequests = new Set();
    let lastDep = '';
    let lastArr = '';
    // The aircraft the caller marked as selected, so moveAircraft() can carry
    // the requirement arrow with it without re-rendering the whole scope.
    let selectedPlaneKey = '';

    if (!svg) throw new Error('createPlannerScope needs an <svg> element');

    function status(message) {
        if (options.onStatus) options.onStatus(message);
    }

    // -----------------------------------------------------------------
    // Layers
    // -----------------------------------------------------------------
    function ensureLayer(id, parent) {
        let layer = svg.querySelector(`#${id}`);
        if (!layer) {
            layer = el('g', { id });
            (parent || world || svg).appendChild(layer);
        }
        return layer;
    }

    /** The range rings, drawn exactly like the radar's (same radii, same
     *  classes, so public/style.css colours them). */
    function buildRings(parent) {
        for (const nm of RANGE_RING_NM) {
            const radius = nm * NM_TO_UNITS;
            parent.appendChild(el('circle', {
                class: nm === 10 ? 'range-ring range-ring-major' : 'range-ring',
                cx: 0, cy: 0, r: radius, 'vector-effect': 'non-scaling-stroke',
            }));
            const label = text(parent, {
                class: 'range-ring-label', x: 0, y: radius - 5, 'text-anchor': 'middle',
            }, `${nm} NM`);
            label.setAttribute('data-base-font', '10');
        }
        // Centre reticle: shows where ranges and the published airspace are
        // measured from - the same quiet four-arm mark the radar draws.
        const reticle = el('g', { class: 'scope-reticle', 'pointer-events': 'none' });
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            reticle.appendChild(el('line', {
                x1: dx * 3, y1: dy * 3, x2: dx * 9, y2: dy * 9,
            }));
        }
        parent.appendChild(reticle);
    }

    function viewBoxRect() {
        return {
            x: svg.viewBox.baseVal.x, y: svg.viewBox.baseVal.y,
            w: svg.viewBox.baseVal.width, h: svg.viewBox.baseVal.height,
        };
    }

    function applyZoom(delta, anchor) {
        const vb = svg.viewBox.baseVal;
        const rect = svg.getBoundingClientRect();
        const nextW = Math.max(1e-3, vb.width * delta);
        const nextH = Math.max(1e-3, vb.height * delta);
        // Keep the zoom inside a sane band so the map cannot be lost.
        const zoomFactor = (baseViewBox ? baseViewBox.w / nextW : 1);
        if (zoomFactor < ZOOM_MIN || zoomFactor > ZOOM_MAX) return;
        const ax = anchor ? anchor.x : vb.x + vb.width / 2;
        const ay = anchor ? anchor.y : vb.y + vb.height / 2;
        const fx = anchor && anchor.clientX !== undefined && rect.width
            ? (anchor.clientX - rect.left) / rect.width : 0.5;
        const fy = anchor && anchor.clientY !== undefined && rect.height
            ? (anchor.clientY - rect.top) / rect.height : 0.5;
        const pointX = anchor && anchor.clientX !== undefined
            ? vb.x + fx * vb.width : ax;
        const pointY = anchor && anchor.clientY !== undefined
            ? vb.y + fy * vb.height : ay;
        vb.width = nextW;
        vb.height = nextH;
        vb.x = pointX - fx * vb.width;
        vb.y = pointY - fy * vb.height;
        // currentZoom is the scale the world is drawn at (1 = the whole world),
        // so it moves the OPPOSITE way to the viewBox: a narrower viewBox is a
        // larger zoom. fitTo() sets it the same way round.
        currentZoom = baseViewBox ? baseViewBox.w / vb.width : currentZoom / delta;
        relayout();
    }

    /** factor > 0 zooms IN (a narrower viewBox shows less of the world), factor
     *  < 0 zooms out - the same sense as the wheel, so + and the wheel agree. */
    function zoomBy(factor) {
        applyZoom(factor > 0 ? 1 - ZOOM_INTENSITY : 1 + ZOOM_INTENSITY);
    }

    /** Centres the view on a world point, keeping the current scale. */
    function centerOn(x, y) {
        const vb = svg.viewBox.baseVal;
        vb.x = x - vb.width / 2;
        vb.y = y - vb.height / 2;
    }

    /** Fits a set of world points (plus a margin in NM) in the view. */
    function fitTo(points, marginNm) {
        const list = (points || []).filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
        if (!list.length) return false;
        const margin = (Number.isFinite(marginNm) ? marginNm : 8) * NM_TO_UNITS;
        const xs = list.map(p => p.x), ys = list.map(p => p.y);
        const minX = Math.min(...xs) - margin, maxX = Math.max(...xs) + margin;
        const minY = Math.min(...ys) - margin, maxY = Math.max(...ys) + margin;
        const rect = svg.getBoundingClientRect();
        const aspect = rect.height > 0 ? rect.width / rect.height : 16 / 9;
        let w = Math.max(1e-3, maxX - minX);
        let h = Math.max(1e-3, maxY - minY);
        if (w / h > aspect) h = w / aspect; else w = h * aspect;
        const vb = svg.viewBox.baseVal;
        vb.width = w;
        vb.height = h;
        vb.x = minX - (w - (maxX - minX)) / 2;
        vb.y = minY - (h - (maxY - minY)) / 2;
        currentZoom = baseViewBox ? baseViewBox.w / w : 1;
        relayout();
        return true;
    }

    /**
     * Keeps the viewBox's aspect equal to the box's own aspect.
     *
     * The picture is drawn with preserveAspectRatio="slice" and every
     * screen-pixel size (labels, logos, fix glyphs) is derived from ONE scale,
     * so the two aspects must agree. Normally they do - fitTo() derives the
     * viewBox from the element - but the box changes aspect on its own when the
     * window crosses a layout breakpoint or the phone is rotated, and then the
     * old viewBox is cropped and every label is measured against the wrong
     * scale. Correcting only the HEIGHT keeps the current zoom (the width is
     * what sets the scale) and the current centre, so this never re-frames the
     * map under the user - it only removes the distortion.
     */
    function syncAspect() {
        const rect = svg.getBoundingClientRect();
        const vb = svg.viewBox.baseVal;
        if (!(rect.width > 0 && rect.height > 0 && vb && vb.width > 0 && vb.height > 0)) return;
        const boxAspect = rect.width / rect.height;
        const viewAspect = vb.width / vb.height;
        if (!(boxAspect > 0) || Math.abs(boxAspect - viewAspect) / viewAspect < 0.01) return;
        const cx = vb.x + vb.width / 2;
        const cy = vb.y + vb.height / 2;
        vb.height = vb.width / boxAspect;
        vb.x = cx - vb.width / 2;
        vb.y = cy - vb.height / 2;
    }

    /** The scale actually drawn, in CSS px per world unit. With
     *  preserveAspectRatio="slice" the browser uses the larger of the two
     *  ratios, which is not necessarily width / viewBox width; asking the CTM
     *  is the only way to be right when the box and the viewBox disagree. */
    function scaleFor(rect) {
        const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
        const fromCtm = ctm ? Math.hypot(ctm.a, ctm.b) : 0;
        if (fromCtm > 0 && Number.isFinite(fromCtm)) return fromCtm;
        const vb = svg.viewBox.baseVal;
        return rect.width > 0 && vb && vb.width > 0 ? rect.width / vb.width : 0;
    }

    /** Re-derives everything that is sized in screen pixels instead of map
     *  units: the data blocks, the logos, the chart lettering. Called on every
     *  zoom/pan step and on a resize, because all three change the scale. */
    function relayout() {
        syncAspect();
        const rect = svg.getBoundingClientRect();
        const pxPerUnit = scaleFor(rect);
        if (!(pxPerUnit > 0)) return;

        // The whole data block is laid out here, in screen pixels: same font
        // size, same 13 px gap from the symbol, same 1.2em line spacing on
        // every zoom step. The lines used to be three independent <text>
        // elements with no x/y at all, so they all sat on the symbol itself.
        svg.querySelectorAll('.planner-plane-block').forEach(block => {
            const lines = block.querySelectorAll('.planner-label');
            const size = LABEL_PX / pxPerUnit;
            const x = LABEL_OFFSET_PX / pxPerUnit;
            lines.forEach((node, index) => {
                node.setAttribute('font-size', size);
                node.setAttribute('x', x);
                node.setAttribute('y', size * (0.5 + index * LABEL_LINE_EM));
                node.setAttribute('stroke-width', LABEL_HALO_PX / pxPerUnit);
            });
            const logo = block.querySelector('.planner-logo');
            if (logo) {
                logo.setAttribute('width', LOGO_PX / pxPerUnit);
                logo.setAttribute('height', LOGO_PX / pxPerUnit);
                logo.setAttribute('x', x);
                logo.setAttribute('y', -LOGO_PX * 1.1 / pxPerUnit);
            }
            const connector = block.parentNode ? block.parentNode.querySelector('.planner-plane-connector') : null;
            if (connector) {
                connector.setAttribute('x1', (LABEL_OFFSET_PX * 0.35) / pxPerUnit);
                connector.setAttribute('y1', 0);
                connector.setAttribute('x2', (LABEL_OFFSET_PX - 1) / pxPerUnit);
                connector.setAttribute('y2', size * 0.5);
            }
        });
        // A fix's symbol is held inside a band of SCREEN pixels (it grows with
        // the zoom, the way the radar's does, but never below the size where a
        // waypoint symbol is just a speck and never so large it swallows the
        // chart under it). The group carries the world translation (set in
        // drawFixes) and only the glyph inside it is scaled - scaling the group
        // itself would drag every fix onto the origin instead.
        svg.querySelectorAll('.planner-fix-glyph').forEach(glyph => {
            const px = clampPx(FIX_GLYPH_UNITS * currentZoom * pxPerUnit, FIX_GLYPH_MIN_PX, FIX_GLYPH_MAX_PX);
            const scale = (px / pxPerUnit) / FIX_GLYPH_BOX;
            glyph.setAttribute('transform', `scale(${scale}) translate(${-FIX_GLYPH_BOX / 2},${-FIX_GLYPH_BOX / 2})`);
        });
        // Fix names: the one label that is meant to be read, so it keeps the
        // radar's "grows with the zoom" behaviour inside the same screen-pixel
        // band, and its offset from the symbol is a constant screen gap rather
        // than a world distance that closes up as you zoom out.
        svg.querySelectorAll('.fix-label').forEach(node => {
            const px = clampPx(FIX_FONT_UNITS * currentZoom * pxPerUnit, FIX_LABEL_MIN_PX, FIX_LABEL_MAX_PX);
            node.setAttribute('font-size', px / pxPerUnit);
            node.setAttribute('x', FIX_GLYPH_HALF_PX / pxPerUnit);
            node.setAttribute('y', -FIX_GLYPH_HALF_PX * 0.75 / pxPerUnit);
            // ATASOFT: the halo is a fixed number of SCREEN pixels (it used to
            // be a fixed number of world units, i.e. a fat smudge over the name
            // once zoomed in and a thread at world zoom). It is set together
            // with the font size, so it is always proportional to the letters
            // and always separates them from the chart underneath.
            node.setAttribute('stroke-width', FIX_LABEL_HALO_PX / pxPerUnit);
        });
        // Aircraft symbols keep ONE screen size at every zoom step, the way the
        // radar's do: the world-unit scale is divided by the zoom instead of
        // multiplied by it. Multiplying was drawing a 20 px airliner as a
        // several-hundred-pixel shape once the map was zoomed in, covering the
        // fixes, the labels and eventually the page around the scope.
        svg.querySelectorAll('.planner-plane-symbol').forEach(symbol => {
            const base = Number(symbol.dataset.baseScale) || GLYPH_SCALE;
            symbol.setAttribute('transform', `scale(${base / (currentZoom || 1)})`);
        });
        svg.querySelectorAll('.planner-req-arm').forEach(arm => {
            const scale = (REQ_ARROW_PX / pxPerUnit) / REQ_ARROW_BOX;
            arm.setAttribute('transform', `translate(${(REQ_OFFSET_PX / pxPerUnit).toFixed(4)},0) scale(${scale.toFixed(6)})`);
        });
        svg.querySelectorAll('.chart-label').forEach(node => {
            const base = Number(node.dataset.baseFont) || 10;
            const naturalPx = base * pxPerUnit / 12;   // charts are drawn 1:1 with a 12 px body
            const targetPx = Math.min(14, Math.max(7, naturalPx * 3.2));
            node.setAttribute('font-size', targetPx / pxPerUnit);
        });
        declutterLabels(rect, pxPerUnit);
    }

    /** Item 9: screen-space declutter. 143 fixes cannot all print a name at
     *  world zoom - they used to pile up into one gold blob over the chart.
     *  Route fixes are placed first (in route order), then the fixes nearest
     *  the view centre; a fix whose glyph+name box overlaps an already placed
     *  label is hidden until zooming in frees space. Aircraft data blocks get
     *  the same treatment: the followed and selected aircraft keep theirs, and
     *  a block that would sit on a visible fix label or another block is
     *  hidden while its symbol stays on the map. */
    function declutterLabels(rect, pxPerUnit) {
        const vb = svg.viewBox.baseVal;
        const toX = (wx) => (Number(wx) - vb.x) * pxPerUnit;
        const toY = (wy) => (Number(wy) - vb.y) * pxPerUnit;
        const overlaps = (list, box) => {
            for (const other of list) {
                if (box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0) return true;
            }
            return false;
        };
        const labelPx = clampPx(FIX_FONT_UNITS * currentZoom * pxPerUnit, FIX_LABEL_MIN_PX, FIX_LABEL_MAX_PX);
        const entries = [];
        for (const [identifier, group] of fixElements) {
            const pos = fixWorldPos.get(identifier);
            if (!pos) continue;
            const selected = group.classList.contains('planner-fix-selected');
            const orderNode = selected ? group.querySelector('.planner-fix-order') : null;
            const order = orderNode ? Number(orderNode.textContent) || 999 : 999;
            entries.push({ identifier, group, pos, selected, order });
        }
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        entries.sort((a, b) => {
            if (a.selected !== b.selected) return a.selected ? -1 : 1;
            if (a.selected && b.selected && a.order !== b.order) return a.order - b.order;
            const da = (toX(a.pos.x) - cx) ** 2 + (toY(a.pos.y) - cy) ** 2;
            const db = (toX(b.pos.x) - cx) ** 2 + (toY(b.pos.y) - cy) ** 2;
            return da - db;
        });
        // Aircraft data blocks first: symbols always stay; a block that would
        // sit on another block is hidden (followed / selected aircraft keep
        // theirs first). Fix names then avoid both the other fix names and the
        // visible aircraft blocks, so the map stays readable at every zoom.
        const planeEntries = [];
        for (const [id, group] of planeElements) {
            const pos = planeWorld.get(id);
            if (!pos) continue;
            const priority = group.classList.contains('planner-plane-followed') ? 0
                : (group.classList.contains('planner-plane-selected') ? 1 : 2);
            planeEntries.push({ id, group, pos, priority });
        }
        planeEntries.sort((a, b) => a.priority - b.priority);
        const blockBoxes = [];
        for (const entry of planeEntries) {
            const block = entry.group.querySelector('.planner-plane-block');
            if (!block) continue;
            const connector = entry.group.querySelector('.planner-plane-connector');
            const sx = toX(entry.pos.x);
            const sy = toY(entry.pos.y);
            const labels = Array.from(block.querySelectorAll('.planner-label'));
            const longest = Math.max(8, ...labels.map(node => String(node.textContent || '').length));
            const width = 24 + longest * LABEL_PX * 0.62;
            const box = { x0: sx + 10, y0: sy - 30, x1: sx + 10 + width, y1: sy + 22 };
            const offscreen = sx < -40 || sy < -40 || sx > rect.width + 40 || sy > rect.height + 40;
            let hide = offscreen;
            if (!hide && entry.priority > 1 && overlaps(blockBoxes, box)) hide = true;
            block.classList.toggle('planner-block-decluttered', hide);
            if (connector) connector.classList.toggle('planner-block-decluttered', hide);
            if (!hide) blockBoxes.push(box);
        }
        const fixBoxes = [];
        for (const entry of entries) {
            const sx = toX(entry.pos.x);
            const sy = toY(entry.pos.y);
            const offscreen = sx < -30 || sy < -30 || sx > rect.width + 30 || sy > rect.height + 30;
            const width = Math.max(18, entry.identifier.length * labelPx * 0.64 + 8);
            const box = { x0: sx - 10, y0: sy - 11, x1: sx + width + 8, y1: sy + 11 };
            let hide = offscreen;
            if (!hide && !entry.selected && (overlaps(fixBoxes, box) || overlaps(blockBoxes, box))) hide = true;
            entry.group.classList.toggle('planner-fix-decluttered', hide && !entry.selected);
            if (!hide && !offscreen) fixBoxes.push(box);
        }
    }

    // -----------------------------------------------------------------
    // Load
    // -----------------------------------------------------------------
    async function load() {
        try {
            await loadCoast();
            status('Map loaded');
        } catch (err) {
            console.error('[planner] map layer failed:', err);
            status('Map layer failed to load - the route list still works');
            return false;
        }
        // The rest is decoration around a working scope: each loads on its own
        // so one missing asset cannot take the map down.
        loadBoundaries();
        loadLogos();
        return true;
    }

    /** Every map asset in the project is drawn around the origin on the same
     *  canvas box, and that box IS the shared world extent - src/centre.js
     *  records the same half-extents as MAP_BOUNDS, and main.js derives them
     *  the same way (centre the artwork's own box on the origin) before it
     *  pans and zooms that very viewBox. */
    function worldRect() {
        return {
            x: -MAP_CANVAS.w / 2, y: -MAP_CANVAS.h / 2,
            w: MAP_CANVAS.w, h: MAP_CANVAS.h,
        };
    }

    /** Fetches one artwork file and hands back its root element, after the same
     *  colour substitution the radar performs on the same file. */
    async function fetchArt(url, replacements) {
        const response = await fetch(assetUrl(url));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let text = await response.text();
        for (const [pattern, value] of replacements) text = text.replace(pattern, value);
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        if (!doc.documentElement || doc.querySelector('parsererror')) {
            throw new Error(`${url} did not parse`);
        }
        return doc.documentElement;
    }

    /** Moves an artwork's children into one group of ours, so the asset's own
     *  <svg> wrapper (and its legacy canvas viewBox) never becomes a second,
     *  nested coordinate system inside the scope. <defs> stays at the world
     *  level, where the shapes that reference it can still find it. */
    function artGroup(art, klass, id) {
        const group = el('g', id ? { class: klass, id } : { class: klass });
        world.appendChild(group);
        for (const node of Array.from(art.childNodes)) {
            if (node.nodeType === 1 && String(node.nodeName).toLowerCase() === 'defs') {
                world.insertBefore(node, group);
            } else {
                group.appendChild(node);
            }
        }
        return group;
    }

    async function loadCoast() {
        const coast = await fetchArt('public/assets/coast.svg', COAST_PAINT);
        const box = worldRect();
        // The scope svg's own viewBox is the world viewport: the coast, the
        // airspace, the charts, the fixes and the aircraft are all children of
        // this one element, in the same coordinate space the radar uses, so
        // panning and zooming moves the whole picture together.
        svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
        baseViewBox = box;
        currentZoom = 1;

        world = el('g', { id: 'map-svg' });
        svg.appendChild(world);
        // <g id="map-svg"> carries the radar's own map id on purpose: the
        // stylesheet's coast rules are written against it, so the land and its
        // coastline are painted here exactly as they are on the radar.
        artGroup(coast, 'coast-layer');

        const rings = el('g', { class: 'range-rings', 'pointer-events': 'none' });
        world.appendChild(rings);
        buildRings(rings);

        layers.charts = ensureLayer('planner-charts');
        layers.airports = ensureLayer('planner-airports');
        layers.route = ensureLayer('planner-route');
        layers.fixes = ensureLayer('planner-fixes');
        layers.planes = ensureLayer('planner-planes');
        layers.requirement = ensureLayer('planner-requirement');
        // The labels have to sit above the aircraft symbols.
        layers.labels = ensureLayer('planner-labels');
        ready = true;
        return true;
    }

    async function loadBoundaries() {
        try {
            const art = await fetchArt('public/assets/boundaries.svg', BOUNDARY_PAINT);
            // The radar injects this file and gives its root the id
            // #boundaries-svg, which the stylesheet's sector rules are written
            // against - so the group keeps that id, and the file's own layers
            // stay its direct children for those rules to match.
            artGroup(art, 'planner-boundaries', 'boundaries-svg');
            relayout();
        } catch (err) {
            console.warn('[planner] airspace boundaries unavailable:', err);
        }
    }

    async function loadLogos() {
        const urls = [`${options.apiBase}/logos.php`, assetUrl('public/assets/airline-logos.json')];
        for (const url of urls) {
            try {
                const response = await fetch(url, { cache: 'no-store' });
                if (!response.ok) continue;
                const json = await response.json();
                if (json && typeof json === 'object' && Object.keys(json).length) {
                    logoMap = new Map(Object.entries(json));
                    return;
                }
            } catch (_) { /* try the next source */ }
        }
    }

    // -----------------------------------------------------------------
    // The airline logo for one aircraft, from the same logo map the radar
    // uses (logos.php) and the same callsign/airline maps it resolves with.
    // -----------------------------------------------------------------
    function airlineIcaoFor(id, info) {
        if (!id) return '';
        const carrier = String(id).split('-')[0].trim();
        const lower = carrier.toLowerCase();
        if (logoMap.has(carrier)) return carrier;
        for (const key of logoMap.keys()) if (key.toLowerCase() === lower) return key;
        const fromMap = callsignMap.get(carrier);
        if (fromMap && logoMap.has(fromMap)) return fromMap;
        for (const [key, value] of callsignMap) {
            if (key.toLowerCase() === lower && logoMap.has(value)) return value;
        }
        const full = airlineMap.get(carrier) || '';
        if (full) {
            const nameLc = full.toLowerCase();
            for (const key of logoMap.keys()) if (key.toLowerCase() === nameLc) return key;
        }
        const fpCallsign = info && info.flightPlan ? String(info.flightPlan.callsign || '') : '';
        const m = fpCallsign.match(/^([A-Za-z]{2,4})/);
        if (m && logoMap.has(m[1].toUpperCase())) return m[1].toUpperCase();
        for (const len of [4, 3]) {
            const prefix = String(id).slice(0, len).toUpperCase();
            if (logoMap.has(prefix)) return prefix;
        }
        return '';
    }

    function logoUrlFor(id, info) {
        const icao = airlineIcaoFor(id, info);
        if (!icao) return '';
        const url = logoMap.get(icao) || '';
        if (!url) return '';
        // A logo that failed once is held back (and retried after a while)
        // rather than re-requested on every data cycle - the same rule the
        // radar's own badge follows.
        const failedAt = failedLogoUrls.get(url);
        if (failedAt && Date.now() - failedAt < 120000) return '';
        return url;
    }

    // -----------------------------------------------------------------
    // Charts for the two airports of the plan (through the existing
    // approaches.php listing and the same placement data the radar uses)
    // -----------------------------------------------------------------
    function ensureCharts(depIcao, arrIcao) {
        if (!showCharts || !ready) return;
        // Only the plan's OWN two airports are kept on the map, exactly as
        // before. What changed (item 9): the planner now mounts the SAME clean
        // radar chart the scope draws - the original GitHub chart derivative in
        // public/assets/radar-charts/<ICAO>.svg with its gold #FFD400 taxiways,
        // placed through RadarChartPlacements. It no longer fetches every
        // approach plate from approaches.php and stacks them all at one point.
        const keep = new Set([String(depIcao || '').toUpperCase(), String(arrIcao || '').toUpperCase()].filter(Boolean));
        for (const group of Array.from(layers.charts.children)) {
            const code = String(group.dataset.airport || '').toUpperCase();
            if (keep.has(code)) continue;
            group.remove();
            chartElements.delete(code);
            chartRequests.delete(code);
        }
        for (const icao of [depIcao, arrIcao]) {
            const code = String(icao || '').toUpperCase();
            if (!code || !airportInfo[code]) continue;
            if (chartElements.has(code) || chartRequests.has(code)) continue;
            const placement = RadarChartPlacements[code];
            if (!placement) continue;
            chartRequests.add(code);
            const group = el('g', { class: 'planner-chart-group', 'data-airport': code });
            const shift = chartTransform(code, 'ground') || '';
            const holder = shift ? el('g', { class: 'chart-offset', transform: shift }) : el('g', { class: 'chart-offset' });
            const worldPlacement = placement.world || {};
            const placed = el('g', {
                class: 'radar-chart-placement',
                transform: 'matrix(' + [worldPlacement.a, worldPlacement.b, worldPlacement.c, worldPlacement.d, worldPlacement.e, worldPlacement.f].join(' ') + ')',
            });
            const view = placement.viewBox || {};
            const href = assetUrl(placement.file);
            const image = el('image', {
                class: 'radar-chart-image planner-chart',
                href,
                x: String(view.x), y: String(view.y),
                width: String(view.width), height: String(view.height),
                preserveAspectRatio: 'none',
                'pointer-events': 'none',
                'data-file': placement.file,
            });
            image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', href);
            placed.appendChild(image);
            holder.appendChild(placed);
            group.appendChild(holder);
            layers.charts.appendChild(group);
            chartElements.set(code, group);
            relayout();
        }
    }

    // -----------------------------------------------------------------
    // Airports: a marker and its name for every airport this build knows,
    // and the measured runway line for the plan's two thresholds.
    // -----------------------------------------------------------------
    function drawAirports(depIcao, arrIcao, depRunway, arrRunway) {
        if (!ready) return;
        const dep = String(depIcao || '').toUpperCase();
        const arr = String(arrIcao || '').toUpperCase();
        if (layers.airports.dataset.signature === `${dep}|${arr}|${depRunway}|${arrRunway}`) return;
        layers.airports.dataset.signature = `${dep}|${arr}|${depRunway}|${arrRunway}`;
        layers.airports.textContent = '';

        // Every airport with a known position gets a small marker so the pilot
        // can find the fields without hunting for a fix.
        for (const [icao, entry] of Object.entries(RunwayThresholds)) {
            const code = icao.split('-')[0];
            const name = airportInfo[code] ? (airportInfo[code].fullName || airportInfo[code].name) : code;
            const known = layers.airports.querySelector(`[data-airport-label="${code}"]`);
            if (known) continue;
            const group = el('g', { class: 'planner-airport', 'data-airport-label': code });
            group.appendChild(el('rect', {
                x: Number(entry.x) - 2.4, y: Number(entry.y) - 2.4, width: 4.8, height: 4.8,
                fill: 'none', stroke: 'var(--accent-2)', 'stroke-width': '0.7',
            }));
            text(group, {
                x: Number(entry.x) + 4, y: Number(entry.y) + 2, fill: 'var(--accent-2)',
                'font-size': '5', 'paint-order': 'stroke', stroke: 'var(--label-halo)', 'stroke-width': '1.4',
            }, `${code} ${name}`);
            layers.airports.appendChild(group);
        }

        // The plan's own two thresholds, drawn along the way an arrival flies
        // into them, so the route line visibly starts and ends at a runway.
        for (const [code, runway, colour] of [[dep, depRunway, 'var(--success)'], [arr, arrRunway, 'var(--warning)']]) {
            if (!code || !runway) continue;
            const threshold = RunwayThresholds[`${code}-${String(runway).toUpperCase()}`];
            if (!threshold) continue;
            const group = el('g', { class: 'planner-runway', 'data-runway': `${code}-${runway}` });
            const heading = Number(threshold.hdg) * Math.PI / 180;
            const dx = Math.sin(heading), dy = Math.cos(heading);
            const length = 0.9 * NM_TO_UNITS;
            group.appendChild(el('line', {
                x1: Number(threshold.x), y1: Number(threshold.y),
                x2: Number(threshold.x) + dx * length, y2: Number(threshold.y) + dy * length,
                stroke: colour, 'stroke-width': '2.2', 'stroke-linecap': 'round',
                'vector-effect': 'non-scaling-stroke',
            }));
            group.appendChild(el('line', {
                x1: Number(threshold.x), y1: Number(threshold.y),
                x2: Number(threshold.x) - dx * length * 0.35, y2: Number(threshold.y) - dy * length * 0.35,
                stroke: colour, 'stroke-width': '1', 'stroke-dasharray': '3 3',
                'vector-effect': 'non-scaling-stroke',
            }));
            text(group, {
                x: Number(threshold.x) + dx * length + 2, y: Number(threshold.y) + dy * length + 2,
                fill: colour, 'font-size': '6', 'paint-outline': 'stroke',
                'paint-order': 'stroke', stroke: 'var(--label-halo)', 'stroke-width': '1.6',
            }, `${code} RWY ${runway}`);
            layers.airports.appendChild(group);
        }
    }

    // -----------------------------------------------------------------
    // Fixes: ALL of them, from the project's own table.
    // -----------------------------------------------------------------
    function drawFixes() {
        if (!ready || fixElements.size) return;
        for (const fix of fixesData) {
            const identifier = String(fix.identifier || '').trim().toUpperCase();
            if (!identifier) continue;
            const world = fixWorld(fix);
            fixWorldPos.set(identifier, world);
            const type = FIX_GLYPHS[fix.type] ? fix.type : 'waypoint';
            const colour = FIX_TYPE_COLOR[type] || FIX_DEFAULT_COLOR;
            const group = el('g', {
                class: 'fix-svg planner-fix',
                'data-fix': identifier,
                // The type travels with the element so the stylesheet can keep
                // the default colour under the selected/hover states without
                // the two fighting over a presentation attribute.
                'data-fix-type': type,
                transform: `translate(${world.x.toFixed(2)},${world.y.toFixed(2)})`,
            });
            // The symbol is counter-scaled per zoom (relayout) so it keeps a
            // constant screen size, exactly like the radar's.
            const glyph = el('g', { class: 'planner-fix-glyph' });
            glyph.innerHTML = FIX_GLYPHS[type];
            glyph.setAttribute('fill', colour);
            glyph.setAttribute('stroke', 'var(--label-halo)');
            glyph.setAttribute('stroke-width', '0.8');
            glyph.setAttribute('transform', `translate(${-FIX_GLYPH_UNITS / 2},${-FIX_GLYPH_UNITS / 2}) scale(${FIX_GLYPH_UNITS / FIX_GLYPH_BOX})`);
            group.appendChild(glyph);
            text(group, {
                class: 'fix-label',
                x: 7, y: -6,
                fill: colour,
                'font-size': FIX_FONT_UNITS,
                'font-weight': '700',
                'letter-spacing': '0.03em',
                'paint-order': 'stroke',
                stroke: 'var(--label-halo)',
                'stroke-width': Math.max(0.6, FIX_FONT_UNITS * 0.26),
            }, identifier);
            layers.fixes.appendChild(group);
            fixElements.set(identifier, group);
        }
        relayout();
        status(`${fixElements.size} fixes from the project's own table`);
    }

    function paintFixes(route) {
        const selected = new Set((route || []).map(id => String(id).toUpperCase()));
        const selectedInOrder = new Map((route || []).map((id, index) => [String(id).toUpperCase(), index + 1]));
        for (const [identifier, group] of fixElements) {
            const isSelected = selected.has(identifier);
            const order = selectedInOrder.get(identifier);
            if (group.dataset.selected !== String(isSelected)) {
                group.dataset.selected = String(isSelected);
                // ATASOFT: the class alone carries the state now - the route
                // colour, the hover colour and the per-type default are all in
                // public/style-planner.css, in that order of precedence. The
                // old code painted fill attributes here, which could only ever
                // express two of the three states (and lost to any CSS rule
                // that set fill, so a fix's type colour could never win).
                group.classList.toggle('planner-fix-selected', isSelected);
            }
            const badge = group.querySelector('.planner-fix-order');
            if (isSelected) {
                if (!badge) {
                    const node = text(group, {
                        class: 'planner-fix-order', x: -7, y: -6, 'text-anchor': 'end',
                        fill: 'var(--success)', 'font-size': '6', 'font-weight': '700',
                        'paint-order': 'stroke', stroke: 'var(--label-halo)', 'stroke-width': '1.6',
                    }, String(order));
                    node.dataset.order = String(order);
                } else if (badge.textContent !== String(order)) {
                    badge.textContent = String(order);
                }
            } else if (badge) {
                badge.remove();
            }
        }
    }

    function setFixesVisible(visible) {
        showFixes = !!visible;
        if (layers.fixes) layers.fixes.style.display = showFixes ? '' : 'none';
    }

    /** A layer of the caller's own, inside the world group and above every
     *  layer the scope paints. The Sky Art Maker draws the route it has been
     *  given on it: the same world units as everything else, so a point placed
     *  by a click lands exactly where it is drawn, and on top of the radar
     *  picture rather than under it. */
    function overlayLayer(id) {
        const layer = ensureLayer(id, world);
        // Re-appended on every call: the scope paints its own layers in between
        // repaints, and the drawing belongs over all of them.
        (world || svg).appendChild(layer);
        return layer;
    }

    function setChartsVisible(visible) {
        showCharts = !!visible;
        if (layers.charts) layers.charts.style.display = showCharts ? '' : 'none';
        if (showCharts) ensureCharts(lastDep, lastArr);
    }

    // -----------------------------------------------------------------
    // The route line: the real thresholds and the real fix positions.
    // -----------------------------------------------------------------
    function drawRoute(plan, session) {
        if (!ready) return;
        const dep = String((plan && plan.depIcao) || '').toUpperCase();
        const arr = String((plan && plan.arrIcao) || '').toUpperCase();
        const depRwy = String((plan && plan.depRunway) || '').toUpperCase();
        const arrRwy = String((plan && plan.arrRunway) || '').toUpperCase();
        const route = (plan && plan.fixes) || [];
        const points = [];
        const push = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y }); };
        const depT = RunwayThresholds[`${dep}-${depRwy}`];
        if (depT) push(Number(depT.x), Number(depT.y));
        for (const id of route) {
            const fix = fixElements.get(String(id).toUpperCase());
            if (!fix) continue;
            const world = fixWorld(fixesData.find(f => String(f.identifier).toUpperCase() === String(id).toUpperCase()) || {});
            push(world.x, world.y);
        }
        const arrT = RunwayThresholds[`${arr}-${arrRwy}`];
        if (arrT) push(Number(arrT.x), Number(arrT.y));

        layers.route.textContent = '';
        const cursor = session ? Number(session.cursor) || 0 : 0;
        for (let i = 1; i < points.length; i++) {
            layers.route.appendChild(el('line', {
                x1: points[i - 1].x, y1: points[i - 1].y, x2: points[i].x, y2: points[i].y,
                stroke: 'var(--accent)', 'stroke-width': '1.6', 'stroke-dasharray': '6 4',
                'vector-effect': 'non-scaling-stroke',
                opacity: session && i - 1 < cursor ? '0.35' : '0.85',
            }));
        }
    }

    // -----------------------------------------------------------------
    // Live aircraft: the same silhouettes, the same logo badges and a data
    // block carrying the values the feed really has.
    // -----------------------------------------------------------------
    const planeWorld = new Map();

    function drawAircraft(feed, selectedKey, plan, followedKey) {
        if (!ready) return;
        const ids = new Set(Object.keys(feed || {}));
        for (const [id, group] of planeElements) {
            if (!ids.has(id)) { group.remove(); planeElements.delete(id); planeWorld.delete(id); }
        }
        for (const id of ids) {
            const info = feed[id];
            if (!info || !info.position) continue;
            const x = Number(info.position.x) / 100;
            const y = Number(info.position.y) / 100;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            const heading = Number(info.heading) || 0;
            const fp = info.flightPlan || null;
            const label = fp && fp.callsign ? String(fp.callsign) : id;
            let group = planeElements.get(id);
            if (!group) {
                group = el('g', { class: 'planner-plane', 'data-plane': id });
                // rotate(0) first so the inner glyph's own scale cannot be
                // disturbed by the heading transform.
                const rotator = el('g', { class: 'planner-plane-rotator' });
                // ATASOFT: the same real top-view aircraft drawings the radar
                // uses (src/data/AircraftShapes.js). The symbol group carries
                // the counter-scale, the inner group the drawing's own
                // nose-up/centred/sized transform, and one path per drawing
                // path - see getPlaneIcon() in main.js for why they must stay
                // separate.
                const symbol = el('g', { class: 'planner-plane-symbol', 'data-base-scale': GLYPH_SCALE });
                symbol.appendChild(el('g', { class: 'planner-plane-norm' }));
                rotator.appendChild(symbol);
                group.appendChild(rotator);
                // A connector from the symbol to its data block, drawn on the
                // connector layer so it can never sit over another aircraft.
                group.appendChild(el('line', { class: 'planner-plane-connector' }));
                const block = el('g', { class: 'planner-plane-block' });
                const logo = el('image', { class: 'planner-logo', preserveAspectRatio: 'xMidYMid meet' });
                logo.addEventListener('error', () => {
                    if (logo.dataset.url) failedLogoUrls.set(logo.dataset.url, Date.now());
                    logo.style.display = 'none';
                });
                block.appendChild(logo);
                block.appendChild(el('text', { class: 'planner-label' }));
                block.appendChild(el('text', { class: 'planner-label planner-label-2' }));
                block.appendChild(el('text', { class: 'planner-label planner-label-3' }));
                group.appendChild(block);
                if (options.onSelectAircraft) {
                    group.style.cursor = 'pointer';
                }
                layers.planes.appendChild(group);
                planeElements.set(id, group);
            }
            planeWorld.set(id, { x, y });

            const category = aircraftIconMap.get(info.aircraftType);
            const symbolData = shapeForModel(info.aircraftType, category);
            const symbol = group.querySelector('.planner-plane-symbol');
            if (symbol.dataset.shape !== symbolData.code) {
                symbol.dataset.shape = symbolData.code;
                const norm = symbol.querySelector('.planner-plane-norm');
                norm.setAttribute('transform', symbolData.transform);
                while (norm.firstChild) norm.removeChild(norm.firstChild);
                for (const d of symbolData.paths) {
                    norm.appendChild(el('path', {
                        class: 'planner-plane-shape',
                        d,
                        fill: symbolData.fill,
                        'fill-rule': 'nonzero',
                        stroke: GLYPH_STROKE_COLOR,
                        'stroke-width': GLYPH_STROKE_PX,
                        'vector-effect': 'non-scaling-stroke',
                        'stroke-linejoin': 'round',
                    }));
                }
            }
            const rotator = group.querySelector('.planner-plane-rotator');
            rotator.setAttribute('transform', `rotate(${heading}) translate(0,0)`);
            group.setAttribute('transform', `translate(${x.toFixed(2)},${y.toFixed(2)})`);

            const lines = group.querySelectorAll('text.planner-label');
            if (lines[0].textContent !== label) lines[0].textContent = label;
            const altitude = info.altitude === null || info.altitude === undefined ? '----' : `${Math.round(info.altitude)}ft`;
            const speed = info.speed === null || info.speed === undefined ? '---' : `${Math.round(info.speed)}kt`;
            // Three lines, the radar's own arrangement: callsign, altitude and
            // speed, then heading and the aircraft type's short code.
            const second = `${altitude}\u3000${speed}`;
            if (lines[1].textContent !== second) lines[1].textContent = second;
            // AcftTypeMap is the project's plain name -> code table, not a Map.
            const typeCode = AcftTypeMap[info.aircraftType] || info.aircraftType || '----';
            const third = `${String(Math.round(heading)).padStart(3, '0')}°\u3000${typeCode}`;
            if (lines[2] && lines[2].textContent !== third) lines[2].textContent = third;
            // The radar's label colours: departure station blue, arrival
            // station yellow, VFR green, everything else white.
            let fill = '#ffffff';
            if (fp && plan) {
                const depMatch = plan.depIcao && String(fp.departing || '').toUpperCase() === String(plan.depIcao).toUpperCase();
                const arrMatch = plan.arrIcao && String(fp.arriving || '').toUpperCase() === String(plan.arrIcao).toUpperCase();
                if (depMatch) fill = '#48b8fb';
                if (arrMatch) fill = '#fce241';
                if ((depMatch || arrMatch) && String(fp.flightrules || '').toUpperCase() === 'VFR') fill = '#48fb99';
            }
            // ATASOFT: the followed aircraft keeps its gold label - the dep/arr
            // colours above are set as an inline style (see below), which beats
            // any stylesheet, so the override has to happen here too.
            if (id === (followedKey || '')) fill = '#ffd166';
            // An inline style, not a presentation attribute: style.css already
            // paints #map-svg text, and CSS beats an attribute - which is why
            // these labels were black on the dark map until this was set here.
            lines.forEach(node => {
                if (node.style.fill !== fill) node.style.fill = fill;
            });

            const logo = group.querySelector('.planner-logo');
            const url = logoUrlFor(id, info);
            if (url && logo.dataset.url !== url) {
                logo.dataset.url = url;
                logo.setAttribute('href', url);
                logo.setAttribute('xlink:href', url);
                logo.style.display = '';
            } else if (!url) {
                logo.style.display = 'none';
            }
            group.classList.toggle('planner-plane-selected', id === selectedKey);
            // ATASOFT: the FOLLOWED aircraft (follow page, sky art) is marked
            // harder than a merely selected one: a selected contact gets the
            // accent outline, the followed one a gold ring that survives a
            // crowded scope - the reported "isaretlemiyor".
            group.classList.toggle('planner-plane-followed', id === (followedKey || ''));
        }
        selectedPlaneKey = selectedKey || '';
        relayout();
    }

    /** Move ONE aircraft symbol without rebuilding the picture.
     *
     *  The feed is one sample a second, but the follow page keeps the followed
     *  aircraft moving between samples (dead reckoning on the heading and ground
     *  speed it reported). Re-running render() for that would rebuild every
     *  label, the route and the requirement arrow sixty times a second, so this
     *  moves only what changed: the group's translation, its rotation, the
     *  requirement arrow that is pinned to it, and - with follow on - the centre
     *  of the viewBox. Everything else on the scope is drawn in world units
     *  relative to the group, so it comes along with it. */
    function moveAircraft(key, x, y, heading) {
        if (!ready || !key) return false;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
        const group = planeElements.get(key);
        if (!group) return false;
        planeWorld.set(key, { x, y });
        group.setAttribute('transform', `translate(${x.toFixed(2)},${y.toFixed(2)})`);
        const hdg = Number(heading);
        if (Number.isFinite(hdg)) {
            const rotator = group.querySelector('.planner-plane-rotator');
            if (rotator) rotator.setAttribute('transform', `rotate(${hdg}) translate(0,0)`);
        }
        if (key === selectedPlaneKey && layers.requirement) {
            const req = layers.requirement.querySelector('.planner-req');
            if (req) req.setAttribute('transform', `translate(${x.toFixed(2)},${y.toFixed(2)})`);
        }
        if (followAircraft) centerOn(x, y);
        return true;
    }

    // -----------------------------------------------------------------
    // Interaction: wheel zoom, drag pan, click a fix or an aircraft.
    // -----------------------------------------------------------------
    function clientToWorld(event) {
        const point = svg.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;
        return point.matrixTransform(svg.getScreenCTM().inverse());
    }

    svg.addEventListener('wheel', event => {
        if (!ready) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1 - ZOOM_INTENSITY : 1 + ZOOM_INTENSITY;
        applyZoom(factor, { clientX: event.clientX, clientY: event.clientY });
    }, { passive: false });

    svg.addEventListener('mousedown', event => {
        if (!ready) return;
        panning = { clientX: event.clientX, clientY: event.clientY, vb: viewBoxRect() };
        movedPx = 0;
        svg.style.cursor = 'grabbing';
        if (event.button === 2) event.preventDefault();
    });

    window.addEventListener('mousemove', event => {
        if (!panning || !ready) return;
        const rect = svg.getBoundingClientRect();
        const dx = event.clientX - panning.clientX;
        const dy = event.clientY - panning.clientY;
        movedPx = Math.max(movedPx, Math.hypot(dx, dy));
        const vb = svg.viewBox.baseVal;
        vb.x = panning.vb.x - dx * (panning.vb.w / rect.width);
        vb.y = panning.vb.y - dy * (panning.vb.h / rect.height);
        followAircraft = false;
    });

    window.addEventListener('mouseup', event => {
        if (!panning) return;
        svg.style.cursor = '';
        const wasPan = movedPx > CLICK_SLOP_PX;
        panning = null;
        if (wasPan) return;
        const target = event.target;
        const fixNode = target.closest ? target.closest('.planner-fix') : null;
        if (fixNode && options.onToggleFix) {
            options.onToggleFix(fixNode.dataset.fix);
            return;
        }
        const planeNode = target.closest ? target.closest('.planner-plane') : null;
        if (planeNode && options.onSelectAircraft) {
            options.onSelectAircraft(planeNode.dataset.plane);
            return;
        }
        // The map itself. A click that landed on no fix and no aircraft is a
        // point on the map, in world units - the caller decides what that means
        // (the Sky Art Maker draws a waypoint there; the planner ignores it).
        if (options.onMapClick && target.closest && !target.closest('.planner-req')) {
            options.onMapClick(clientToWorld(event));
        }
    });

    svg.addEventListener('contextmenu', event => event.preventDefault());

    // --- touch: the same pan and zoom, from a finger -------------------
    // Mouse events never fire for a touch screen, so the map would be a
    // static picture on a tablet. Only touch pointers are handled here - the
    // mouse path above is left exactly as it is.
    const touches = new Map();
    let pinch = null;
    // A finger that lands and lifts without moving is a TAP, and a tap on the
    // map is the same click the mouse path treats as one (the Sky Art Maker is
    // drawn with it). Without this the page could only be drawn on with a mouse.
    let touchMovedPx = 0;
    let touchStart = null;
    svg.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'touch' || !ready) return;
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size === 1) {
            followAircraft = false;
            pinch = null;
            touchMovedPx = 0;
            touchStart = { x: event.clientX, y: event.clientY };
        } else if (touches.size === 2) {
            const [a, b] = Array.from(touches.values());
            pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y) };
        }
    }, { passive: true });

    svg.addEventListener('pointermove', event => {
        if (event.pointerType !== 'touch' || !touches.has(event.pointerId) || !ready) return;
        const previous = touches.get(event.pointerId);
        if (touchStart) {
            touchMovedPx = Math.max(touchMovedPx, Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y));
        }
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size === 1) {
            const rect = svg.getBoundingClientRect();
            const vb = svg.viewBox.baseVal;
            vb.x -= (event.clientX - previous.x) * (vb.width / rect.width);
            vb.y -= (event.clientY - previous.y) * (vb.height / rect.height);
            return;
        }
        if (touches.size === 2 && pinch && pinch.distance > 0) {
            const [a, b] = Array.from(touches.values());
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            // Step by step, against the LAST distance rather than the one the
            // pinch started with, or each move would re-apply the whole pinch
            // on top of itself. Fingers further apart -> a narrower viewBox.
            const ratio = pinch.distance / distance;
            pinch.distance = distance;
            if (distance > 0 && Number.isFinite(ratio) && ratio > 0) {
                // Keep the pinch's own midpoint where it is, like a wheel there.
                applyZoom(ratio, { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
            }
        }
    }, { passive: true });

    const endTouch = event => {
        if (event.pointerType !== 'touch') return;
        const wasSingle = touches.size === 1;
        touches.delete(event.pointerId);
        if (touches.size < 2) pinch = null;
        if (!wasSingle || touchMovedPx > CLICK_SLOP_PX) { touchStart = null; return; }
        touchStart = null;
        const target = event.target;
        const fixNode = target && target.closest ? target.closest('.planner-fix') : null;
        if (fixNode && options.onToggleFix) {
            options.onToggleFix(fixNode.dataset.fix);
            return;
        }
        const planeNode = target && target.closest ? target.closest('.planner-plane') : null;
        if (planeNode && options.onSelectAircraft) {
            options.onSelectAircraft(planeNode.dataset.plane);
            return;
        }
        if (options.onMapClick) options.onMapClick(clientToWorld(event));
    };
    svg.addEventListener('pointerup', endTouch);
    svg.addEventListener('pointercancel', endTouch);

    window.addEventListener('resize', relayout);
    // The panel can be re-laid out with no window resize (a column reflows at
    // a breakpoint), which changes the scale - so watch the element too.
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => relayout()).observe(svg);
    }

    // A drag of a fix's own symbol is a pan of the map, not a click - but a
    // pan is already handled above; stop the browser's own image drag.
    svg.addEventListener('dragstart', event => event.preventDefault());

    // -----------------------------------------------------------------
    function render(state) {
        if (!ready) return;
        const plan = (state && state.plan) || {};
        const feed = (state && state.feed) || {};
        const session = (state && state.session) || null;
        const depIcao = String(plan.depIcao || '').toUpperCase();
        const arrIcao = String(plan.arrIcao || '').toUpperCase();
        lastDep = depIcao;
        lastArr = arrIcao;
        ensureCharts(depIcao, arrIcao);
        drawAirports(depIcao, arrIcao, plan.depRunway, plan.arrRunway);
        drawFixes();
        setFixesVisible(showFixes);
        paintFixes(plan.fixes);
        drawRoute(plan, session);
        drawAircraft(feed, (state && state.selectedKey) || '', plan, (state && state.followedKey) || '');
        drawRequirement(state, session);

        if (followAircraft && session && session.matchedKey && planeWorld.has(session.matchedKey)) {
            const point = planeWorld.get(session.matchedKey);
            centerOn(point.x, point.y);
        }
    }

    /** The required-heading arrow, drawn on the aircraft the session matched.
     *  Nothing is drawn without a matched aircraft and a heading the maths
     *  really produced - a bug pointing nowhere is worse than no bug. */
    function drawRequirement(state, session) {
        const layer = layers.requirement;
        if (!layer) return;
        const req = state && state.requirement ? state.requirement : null;
        const key = session && session.matchedKey ? session.matchedKey : '';
        const point = key ? planeWorld.get(key) : null;
        if (!req || !point || !Number.isFinite(req.heading)) {
            if (layer.firstChild) layer.textContent = '';
            return;
        }
        const heading = ((Number(req.heading) % 360) + 360) % 360;
        const group = el('g', { class: 'planner-req' });
        group.setAttribute('transform', `translate(${point.x.toFixed(2)},${point.y.toFixed(2)})`);
        const rotator = el('g', { class: 'planner-req-rot' });
        rotator.setAttribute('transform', `rotate(${heading.toFixed(1)})`);
        const arm = el('g', { class: 'planner-req-arm' });
        arm.appendChild(el('path', { class: 'planner-req-arrow', d: REQ_ARROW_PATH }));
        rotator.appendChild(arm);
        group.appendChild(rotator);
        layer.textContent = '';
        layer.appendChild(group);
        relayout();
    }

    function focusRoute(plan) {
        const points = [];
        const route = (plan && plan.fixes) || [];
        for (const id of route) {
            const fix = fixesData.find(f => String(f.identifier).toUpperCase() === String(id).toUpperCase());
            if (fix) points.push(fixWorld(fix));
        }
        const depT = RunwayThresholds[`${String(plan.depIcao || '').toUpperCase()}-${String(plan.depRunway || '').toUpperCase()}`];
        if (depT) points.push({ x: Number(depT.x), y: Number(depT.y) });
        const arrT = RunwayThresholds[`${String(plan.arrIcao || '').toUpperCase()}-${String(plan.arrRunway || '').toUpperCase()}`];
        if (arrT) points.push({ x: Number(arrT.x), y: Number(arrT.y) });
        return fitTo(points, 10);
    }

    function focusWorld() {
        if (!baseViewBox) return;
        const vb = svg.viewBox.baseVal;
        vb.x = baseViewBox.x;
        vb.y = baseViewBox.y;
        vb.width = baseViewBox.w;
        vb.height = baseViewBox.h;
        currentZoom = 1;
        followAircraft = false;
        relayout();
    }

    function focusAircraft(key) {
        const point = planeWorld.get(key);
        if (!point) return false;
        followAircraft = true;
        centerOn(point.x, point.y);
        relayout();
        return true;
    }

    // ATASOFT: is the aircraft still on screen? The follow page uses it to
    // re-follow by itself once a manual pan has carried the aircraft out of
    // the viewport - tracking used to die with the first accidental drag and
    // never come back (the reported "takip etmiyor"). A pan that keeps the
    // aircraft visible is still respected (no snap-back while inspecting).
    function isAircraftVisible(key) {
        const point = planeWorld.get(key);
        if (!point || !ready) return false;
        const vb = svg.viewBox.baseVal;
        return point.x >= vb.x && point.x <= vb.x + vb.width
            && point.y >= vb.y && point.y <= vb.y + vb.height;
    }

    return {
        load,
        render,
        moveAircraft,
        zoomBy,
        centerOn,
        overlayLayer,
        fitToRoute: focusRoute,
        fitToPoints: fitTo,
        fitToWorld: focusWorld,
        focusAircraft,
        isAircraftVisible,
        setFixesVisible,
        setChartsVisible,
        setFollowAircraft: (on) => { followAircraft = !!on; },
        getFollowAircraft: () => followAircraft,
        getZoom: () => currentZoom,
        isReady: () => ready,
        fixCount: () => fixElements.size,
        NM_TO_UNITS,
        RANGE_RING_NM,
    };
}

export {
    NM_TO_UNITS,
    RANGE_RING_NM,
    FIX_DIVISOR,
    FIX_OFFSET_X,
    FIX_OFFSET_Y,
    FIX_FONT_UNITS,
    FIX_GLYPH_UNITS,
    GLYPH_SCALE,
};
