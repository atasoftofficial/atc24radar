// ATASOFT 9.1.2 - dedicated airport ground view.
//
// ONE data file feeds the overlay in this view and the Windows app:
//   public/assets/maps/airport-layouts.json
// The bottom layer is the clean, transparent radar chart derivative
// (public/assets/radar-charts/<ICAO>.svg, built from the untouched ptfs-charts
// original by tools/build-radar-charts.mjs) in its own page coordinates:
// solid concrete/aprons, asphalt runways/buildings, gold taxiway lines and
// bold black labels (gold taxiway labels). The taxiway/gate/fuel/hangar/runway
// layout overlay is a separate sibling layer.
//
// The LAYOUT toggle only hides the overlay. With LAYOUT: OFF the clean chart
// stays fully visible.

import { assetUrl } from './assetUrl.js';

const NS = 'http://www.w3.org/2000/svg';
// The clean chart already carries every taxiway letter, runway number and
// facility label in bold black/gold. The layout overlay therefore adds only
// taxiway lines and fixed-size markers (gate dots, fuel diamonds, hangar
// boxes); it does not repaint surfaces or duplicate labels.
const MARKER_PRIORITY = {
    fuel: 5,
    hangar: 5,
    stand: 4,
};

let layoutsPromise = null;
let overlay = null;
let svg = null;
let content = null;
let state = null;
let previousFocus = null;
let openToken = 0;
let releaseInputLock = null;
let inertState = [];

function svgEl(name, attrs = {}) {
    const el = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined) continue;
        el.setAttribute(key, String(value));
    }
    return el;
}

function encodedPath(path) {
    return String(path || '').split('/').map(part => encodeURIComponent(part)).join('/');
}

function loadLayouts() {
    if (layoutsPromise) return layoutsPromise;
    layoutsPromise = fetch(assetUrl('public/assets/maps/airport-layouts.json'), { cache: 'force-cache' })
        .then(response => {
            if (!response.ok) throw new Error('layout data: HTTP ' + response.status);
            return response.json();
        })
        .catch(error => {
            layoutsPromise = null;
            throw error;
        });
    return layoutsPromise;
}

function buildOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'ground-view-overlay';
    overlay.className = 'ground-view-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'ground-view-title');
    overlay.tabIndex = -1;

    const head = document.createElement('div');
    head.className = 'ground-view-head';
    head.innerHTML = `
        <div class="ground-view-heading">
            <span class="ground-view-kicker">GROUND VIEW · RADAR CHART + LAYOUT</span>
            <strong id="ground-view-title">AIRPORT</strong>
        </div>
        <div class="ground-view-counts" id="ground-view-counts"></div>
        <div class="ground-view-actions">
            <button type="button" data-ground="layout" title="Show or hide the layout overlay (the chart stays visible)">LAYOUT: ON</button>
            <button type="button" data-ground="zoom-out" title="Zoom out">−</button>
            <button type="button" data-ground="zoom-in" title="Zoom in">+</button>
            <button type="button" data-ground="reset" title="Fit the chart">FIT</button>
            <button type="button" data-ground="close" title="Close ground view">CLOSE</button>
        </div>`;
    overlay.appendChild(head);

    const stage = document.createElement('div');
    stage.className = 'ground-view-stage';
    stage.id = 'ground-view-stage';
    svg = svgEl('svg', {
        class: 'ground-view-svg',
        preserveAspectRatio: 'xMidYMid meet',
        'aria-label': 'Airport radar chart with layout overlay',
    });
    content = svgEl('g', { class: 'ground-view-content' });
    svg.appendChild(content);
    stage.appendChild(svg);

    const legend = document.createElement('div');
    legend.className = 'ground-view-legend';
    legend.id = 'ground-view-legend';
    stage.appendChild(legend);
    overlay.appendChild(stage);

    const foot = document.createElement('div');
    foot.className = 'ground-view-foot';
    foot.innerHTML = `<span id="ground-view-note"></span>
        <span class="ground-view-credit">Original chart: ptfs-charts · CC BY-SA 4.0 · GPL-3.0 uyumlu</span>`;
    overlay.appendChild(foot);
    document.body.appendChild(overlay);

    overlay.addEventListener('click', event => {
        const action = event.target.closest('[data-ground]');
        if (!action) return;
        event.preventDefault();
        const kind = action.getAttribute('data-ground');
        if (kind === 'close') closeGroundView();
        else if (kind === 'reset') resetView();
        else if (kind === 'layout') toggleLayout();
        else if (kind === 'zoom-in') zoomAt(0.82, stage.clientWidth / 2, stage.clientHeight / 2);
        else if (kind === 'zoom-out') zoomAt(1.22, stage.clientWidth / 2, stage.clientHeight / 2);
    });

    // Keep pointer, wheel and keyboard input inside the modal so the radar
    // underneath never pans, zooms, selects aircraft or reacts to shortcuts.
    const isolatedEvents = ['wheel', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
        'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchmove', 'touchend'];
    for (const type of isolatedEvents) {
        overlay.addEventListener(type, event => event.stopPropagation(), {
            passive: type === 'wheel' || type.startsWith('touch'),
        });
    }
    overlay.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeGroundView();
            return;
        }
        if (event.key === 'Tab') {
            const focusable = Array.from(overlay.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
                .filter(el => el.offsetParent !== null);
            if (focusable.length) {
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus({ preventScroll: true });
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus({ preventScroll: true });
                }
            }
        }
        event.stopPropagation();
    });

    svg.addEventListener('wheel', event => {
        event.preventDefault();
        const rect = svg.getBoundingClientRect();
        zoomAt(event.deltaY < 0 ? 0.9 : 1.1, event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });

    let drag = null;
    svg.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        drag = { x: event.clientX, y: event.clientY, view: { ...state.view } };
        svg.setPointerCapture(event.pointerId);
        svg.classList.add('is-panning');
    });
    svg.addEventListener('pointermove', event => {
        if (!drag || !state) return;
        const rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dx = (event.clientX - drag.x) * (drag.view.width / rect.width);
        const dy = (event.clientY - drag.y) * (drag.view.height / rect.height);
        const rad = (state.airport.view.rotation || 0) * Math.PI / 180;
        const wx = dx * Math.cos(rad) + dy * Math.sin(rad);
        const wy = -dx * Math.sin(rad) + dy * Math.cos(rad);
        state.view.x = drag.view.x - wx;
        state.view.y = drag.view.y - wy;
        applyView();
    });
    const endDrag = () => {
        drag = null;
        svg.classList.remove('is-panning');
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', endDrag);

    overlay.addEventListener('pointerdown', event => {
        if (event.target === overlay || (svg && svg.contains(event.target))) {
            overlay.focus({ preventScroll: true });
        }
    }, true);

    window.addEventListener('resize', () => {
        if (!overlay.hidden) sizeLabelsAndCollide();
    });
    return overlay;
}

function applyView() {
    if (!state || !svg) return;
    const view = state.view;
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`);
    svg.style.background = '#070d18';
}

function applyLayoutVisibility() {
    if (!state) return;
    const button = overlay.querySelector('[data-ground="layout"]');
    if (button) {
        button.textContent = state.layoutVisible ? 'LAYOUT: ON' : 'LAYOUT: OFF';
        button.setAttribute('aria-pressed', state.layoutVisible ? 'true' : 'false');
        button.style.borderColor = state.layoutVisible ? 'var(--accent)' : '';
    }
    if (state.layoutLayer) state.layoutLayer.style.display = state.layoutVisible ? '' : 'none';
    if (state.labelGroup) state.labelGroup.style.display = state.layoutVisible ? '' : 'none';
    if (svg) svg.classList.toggle('layout-off', !state.layoutVisible);
    if (state.layoutVisible) sizeLabelsAndCollide();
}

function toggleLayout() {
    if (!state) return;
    state.layoutVisible = !state.layoutVisible;
    applyLayoutVisibility();
}

function draw(airport) {
    content.replaceChildren();
    const cx = airport.view.x + airport.view.width / 2;
    const cy = airport.view.y + airport.view.height / 2;
    content.setAttribute('transform', `rotate(${airport.view.rotation || 0} ${cx} ${cy})`);

    // Bottom layer: the clean gold radar chart derivative in its own cropped
    // page coordinates. The layout overlay shares those coordinates, so the
    // image is mapped one-to-one with preserveAspectRatio="none".
    const chart = airport.chart || {};
    const radar = chart.radar || {};
    const page = radar.viewBox || chart.viewBox || airport.view;
    const base = svgEl('g', { class: 'ground-chart-base' });
    const image = svgEl('image', {
        class: 'ground-chart-image',
        href: assetUrl(`public/assets/radar-charts/${state.icao}.svg`),
        x: page.x,
        y: page.y,
        width: page.width,
        height: page.height,
        preserveAspectRatio: 'none',
    });
    base.appendChild(image);
    content.appendChild(base);
    state.chartLayer = base;

    // Top layer: the generated airport-layouts.json overlay, in the same
    // chart-page coordinates. It is a sibling group, never merged with the
    // original artwork, so hiding it leaves the chart fully visible.
    const layoutLayer = svgEl('g', { class: 'ground-layout-layer', id: 'ground-layout-layer' });
    content.appendChild(layoutLayer);

    const addShape = (group, points, closed, style) => {
        if (!Array.isArray(points) || points.length < 2) return;
        const pairs = Array.isArray(points[0]);
        const count = pairs ? points.length : Math.floor(points.length / 2);
        if (count < 2) return;
        let d = '';
        for (let i = 0; i < count; i++) {
            const x = pairs ? points[i][0] : points[i * 2];
            const y = pairs ? points[i][1] : points[i * 2 + 1];
            d += `${i ? ' L' : 'M'} ${x} ${y}`;
        }
        if (closed) d += ' Z';
        const path = svgEl('path', { d, 'vector-effect': 'non-scaling-stroke' });
        for (const [key, value] of Object.entries(style)) path.style.setProperty(key, value);
        group.appendChild(path);
    };

    const taxi = svgEl('g', { class: 'ground-taxiway' });
    for (const shape of airport.elements.taxiwayLines || []) {
        addShape(taxi, shape.points, shape.closed, {
            fill: 'none',
            stroke: '#ffd45e',
            'stroke-width': '1.35',
            'stroke-linejoin': 'round',
            'stroke-linecap': 'round',
        });
    }
    layoutLayer.appendChild(taxi);

    const labels = svgEl('g', { class: 'ground-labels' });
    state.labels = [];
    for (const label of airport.elements.labels || []) {
        const kind = label.kind;
        if (!MARKER_PRIORITY[kind]) continue;
        const group = svgEl('g', {
            class: `ground-label ground-label-${kind}`,
            transform: `translate(${label.x} ${label.y}) rotate(${label.rotate || 0})`,
        });
        // The inner group is inverse-scaled against the viewBox. Its units are
        // screen pixels, so a gate dot, fuel diamond or hangar box keeps the
        // same size at every zoom instead of growing with the map.
        const inner = svgEl('g', { class: 'ground-label-inner' });
        group.appendChild(inner);
        if (kind === 'stand') {
            inner.appendChild(svgEl('circle', {
                class: 'ground-stand-dot',
                r: '2.6',
            }));
        } else if (kind === 'fuel') {
            inner.appendChild(svgEl('path', {
                class: 'ground-fuel-diamond',
                d: 'M 0 -4 L 4 0 L 0 4 L -4 0 Z',
            }));
        } else if (kind === 'hangar') {
            inner.appendChild(svgEl('rect', {
                class: 'ground-hangar-box',
                x: '-4', y: '-4', width: '8', height: '8',
            }));
        }
        labels.appendChild(group);
        state.labels.push({ group, inner, kind });
    }
    layoutLayer.appendChild(labels);
    state.layoutLayer = layoutLayer;
    state.labelGroup = labels;
}

function sizeLabelsAndCollide() {
    if (!state || !state.labelGroup || !svg || !state.layoutVisible) return;
    const svgRect = svg.getBoundingClientRect();
    if (!(svgRect.width > 0) || !state.view.width) return;
    // Screen pixels per chart unit. preserveAspectRatio="xMidYMid meet" fits
    // the whole page, so use the smaller axis ratio rather than only width.
    const pxPerUnit = Math.min(svgRect.width / state.view.width, svgRect.height / state.view.height);
    if (!(pxPerUnit > 0)) return;
    const boxes = [];
    for (const entry of state.labels) {
        entry.inner.setAttribute('transform', `scale(${(1 / pxPerUnit).toFixed(5)})`);
        entry.group.classList.remove('is-hidden');
        boxes.push(entry);
    }
    // High-value letters first. A stand number never hides a taxiway letter.
    boxes.sort((a, b) => (MARKER_PRIORITY[b.kind] || 0) - (MARKER_PRIORITY[a.kind] || 0));
    const kept = [];
    for (const entry of boxes) {
        const rect = entry.group.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const padded = { left: rect.left - 2, right: rect.right + 2, top: rect.top - 1, bottom: rect.bottom + 1 };
        if (padded.right < svgRect.left || padded.left > svgRect.right ||
            padded.bottom < svgRect.top || padded.top > svgRect.bottom) {
            entry.group.classList.add('is-hidden');
            continue;
        }
        let overlaps = false;
        for (const other of kept) {
            if (padded.left < other.right && padded.right > other.left &&
                padded.top < other.bottom && padded.bottom > other.top) {
                overlaps = true;
                break;
            }
        }
        if (overlaps) entry.group.classList.add('is-hidden');
        else kept.push(padded);
    }
}

function zoomAt(factor, localX, localY) {
    if (!state || !svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const base = state.base;
    const nextWidth = state.view.width * factor;
    if (nextWidth < base.width * 0.18 || nextWidth > base.width * 9) return;
    const fx = Math.min(1, Math.max(0, localX / rect.width));
    const fy = Math.min(1, Math.max(0, localY / rect.height));
    const anchorX = state.view.x + state.view.width * fx;
    const anchorY = state.view.y + state.view.height * fy;
    state.view.width *= factor;
    state.view.height *= factor;
    state.view.x = anchorX - (anchorX - state.view.x) * factor;
    state.view.y = anchorY - (anchorY - state.view.y) * factor;
    applyView();
    sizeLabelsAndCollide();
}

function resetView() {
    if (!state) return;
    state.view = { ...state.base };
    applyView();
    sizeLabelsAndCollide();
}

function updateHeader(icao, airport, data) {
    const title = overlay.querySelector('#ground-view-title');
    const counts = overlay.querySelector('#ground-view-counts');
    const legend = overlay.querySelector('#ground-view-legend');
    const note = overlay.querySelector('#ground-view-note');
    const c = airport.counts || {};
    title.textContent = `${icao} · RADAR CHART`;
    const chips = [
        [c.taxiwayLines || 0, 'TAXIWAY LINES'],
        [c.taxiwayLabels || 0, 'LETTERS'],
        [c.gates || 0, 'GATES/STANDS'],
        [c.runwayNumbers || 0, 'RUNWAYS'],
        [c.fuel || 0, 'FUEL'],
        [c.hangars || 0, 'HANGARS'],
        [c.aprons || 0, 'APRONS'],
    ];
    counts.replaceChildren(...chips.map(([value, label]) => {
        const chip = document.createElement('span');
        chip.className = 'ground-view-chip';
        chip.innerHTML = `<strong>${value}</strong> ${label}`;
        return chip;
    }));
    legend.innerHTML = `
        <span><i class="ground-key ground-key-taxi"></i>Taxiway</span>
        <span><i class="ground-key ground-key-stand"></i>Gate / stand</span>
        <span><i class="ground-key ground-key-fuel"></i>Fuel</span>
        <span><i class="ground-key ground-key-hangar"></i>Hangar</span>
        <span class="ground-view-hint">LAYOUT: veri katmanı (chart hep görünür) · ESC / CLOSE: kapat · Sürükle: kaydır · Tekerlek: yakınlaştır</span>`;
    const missing = [];
    if (!c.taxiwayLabels) missing.push('taxiway letters');
    if (!c.gates) missing.push('gate/stand numbers');
    if (!c.fuel) missing.push('fuel');
    if (!c.hangars) missing.push('hangar');
    if (!c.taxiwayLines) missing.push('taxiway lines');
    note.textContent = `Radar chart: radar-charts/${icao}.svg (clean concrete/asphalt chart with gold taxiways; source: ptfs-charts). ` +
        (missing.length
            ? `The published chart has no ${missing.join(', ')}; nothing is added by hand.`
            : 'Layout overlay: taxiway lines and gate, fuel and hangar markers.');
}

function setBackgroundInert(on) {
    if (on) {
        if (inertState.length) return;
        for (const el of Array.from(document.body.children)) {
            if (el === overlay) continue;
            if (['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(el.tagName)) continue;
            inertState.push({ el, hadInert: el.hasAttribute('inert'), ariaHidden: el.getAttribute('aria-hidden') });
            el.setAttribute('inert', '');
            el.setAttribute('aria-hidden', 'true');
        }
        return;
    }
    for (const item of inertState) {
        if (!item.hadInert) item.el.removeAttribute('inert');
        if (item.ariaHidden === null) item.el.removeAttribute('aria-hidden');
        else item.el.setAttribute('aria-hidden', item.ariaHidden);
    }
    inertState = [];
}

function installInputLock() {
    if (releaseInputLock) return;
    const insideOverlay = target => target instanceof Node && overlay.contains(target);
    const stopOutside = (event, redirect) => {
        if (!isGroundViewOpen() || insideOverlay(event.target)) return false;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (redirect) overlay.focus({ preventScroll: true });
        return true;
    };
    const onKeyDown = event => {
        if (!isGroundViewOpen()) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            closeGroundView();
            return;
        }
        if (event.key === 'Tab' && !insideOverlay(event.target)) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            const first = overlay.querySelector('button:not([disabled])');
            if (first) first.focus({ preventScroll: true });
            else overlay.focus({ preventScroll: true });
            return;
        }
        stopOutside(event, true);
    };
    const onKeyOther = event => stopOutside(event, false);
    const onFocusIn = event => {
        if (!isGroundViewOpen() || insideOverlay(event.target)) return;
        const close = overlay.querySelector('[data-ground="close"]');
        (close || overlay).focus({ preventScroll: true });
    };
    const onPointerDown = event => {
        if (!isGroundViewOpen() || insideOverlay(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        overlay.focus({ preventScroll: true });
    };
    const onDragStart = event => {
        if (isGroundViewOpen() && !insideOverlay(event.target)) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keypress', onKeyOther, true);
    document.addEventListener('keyup', onKeyOther, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('dragstart', onDragStart, true);
    releaseInputLock = () => {
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('keypress', onKeyOther, true);
        document.removeEventListener('keyup', onKeyOther, true);
        document.removeEventListener('focusin', onFocusIn, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('dragstart', onDragStart, true);
    };
}

export async function openGroundView(icao) {
    buildOverlay();
    const code = String(icao || '').toUpperCase();
    const token = ++openToken;
    if (overlay.hidden) previousFocus = document.activeElement;
    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ground-view-open');
    setBackgroundInert(true);
    installInputLock();
    // Take keyboard focus immediately, before the layout JSON fetch resolves,
    // so radar shortcuts can never run behind the open dialog.
    const initialClose = overlay.querySelector('[data-ground="close"]');
    if (initialClose) initialClose.focus({ preventScroll: true });
    try {
        const data = await loadLayouts();
        if (token !== openToken || overlay.hidden) return;
        const airport = data.airports[code];
        if (!airport) {
            overlay.querySelector('#ground-view-title').textContent = `${code} · NO CHART`;
            content.replaceChildren();
            overlay.querySelector('#ground-view-counts').textContent = '';
            overlay.querySelector('#ground-view-note').textContent = 'This build has no original chart for this field.';
            return;
        }
        const chartView = airport.chart?.radar?.viewBox || airport.view;
        state = {
            icao: code,
            airport,
            base: { ...chartView },
            view: { ...chartView },
            labels: [],
            labelGroup: null,
            layoutLayer: null,
            chartLayer: null,
            layoutVisible: true,
        };
        updateHeader(code, airport, data);
        draw(airport);
        applyView();
        applyLayoutVisibility();
        // Let the browser lay the overlay out before measuring text.
        requestAnimationFrame(() => sizeLabelsAndCollide());
        if (!overlay.contains(document.activeElement)) {
            const close = overlay.querySelector('[data-ground="close"]');
            if (close) close.focus({ preventScroll: true });
        }
    } catch (error) {
        if (token !== openToken || overlay.hidden) return;
        console.warn('[ATASOFT] ground view:', error);
        content.replaceChildren();
        overlay.querySelector('#ground-view-note').textContent =
            'The chart/layout data could not be loaded. The original charts remain under CHART-LICENSE.md.';
    }
}

export function closeGroundView() {
    if (!overlay) return;
    const wasOpen = !overlay.hidden;
    if (!wasOpen) return;
    openToken++;
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('ground-view-open');
    if (releaseInputLock) { releaseInputLock(); releaseInputLock = null; }
    setBackgroundInert(false);
    const target = previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)
        ? previousFocus : null;
    previousFocus = null;
    if (target) target.focus({ preventScroll: true });
}

export function isGroundViewOpen() {
    return !!overlay && !overlay.hidden;
}

export function refreshGroundView(icao) {
    if (isGroundViewOpen()) openGroundView(icao);
}
