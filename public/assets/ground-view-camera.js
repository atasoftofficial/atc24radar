// =====================================================================
// ATASOFT v10.0.0 - ground view camera controls (external file: the page
// CSP allows 'self' scripts without touching the inline script hash).
// ---------------------------------------------------------------------
// Controls:
//   FLIP  "opposite look": mirrors the chart left/right
//   ROT   rotate 90 degrees left / right (four stops)
//   TILT  0..60 degree perspective pitch for a sloped apron look
//   RESET back to the flat, unmirrored chart
// State is saved in localStorage (key atasoft_ground_camera_v1) so a
// reload or a re-opened split restores the same camera. The transform
// lives on #chart only; toolbar, legend and note stay flat and usable.
// =====================================================================
(function () {
    'use strict';
    var KEY = 'atasoft_ground_camera_v1';
    var MIN_TILT = 0;
    var MAX_TILT = 60;
    var TILT_STEP = 5;

    var stage = document.getElementById('stage');
    var chart = document.getElementById('chart');
    if (!stage || !chart) return;

    var flipBtn = document.getElementById('cam-flip');
    var ccwBtn = document.getElementById('cam-rot-ccw');
    var cwBtn = document.getElementById('cam-rot-cw');
    var tiltInput = document.getElementById('cam-tilt');
    var tiltOut = document.getElementById('cam-tilt-out');
    var resetBtn = document.getElementById('cam-reset');
    var infoEl = document.getElementById('cam-info');
    var bar = document.getElementById('bar');

    var state = { flip: false, tilt: 0, rot: 0 };

    function clampTilt(value) {
        var n = Number(value);
        if (!isFinite(n)) return 0;
        n = Math.round(n / TILT_STEP) * TILT_STEP;
        return Math.min(MAX_TILT, Math.max(MIN_TILT, n));
    }

    function normalizeRot(value) {
        return ATAGroundCameraMath.normaliseRot(value);
    }

    try {
        var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (saved && typeof saved === 'object') {
            state.flip = saved.flip === true;
            state.tilt = clampTilt(saved.tilt);
            state.rot = normalizeRot(saved.rot);
        }
    } catch (_) { /* private mode or bad JSON: flat camera */ }

    // Keep the chart stage below the real toolbar height. The toolbar wraps
    // to two rows in a narrow split pane (and in the C++ WebView2 pane), so a
    // fixed 62 px offset would let the camera controls cover the chart.
    function syncStageTop() {
        if (!bar) return 0;
        var bottom = bar.getBoundingClientRect().bottom;
        if (!(bottom > 0)) return 0;
        var top = Math.round(bottom + 10);
        document.documentElement.style.setProperty('--gv-stage-top', top + 'px');
        return top;
    }

    // Fit the chart inside the stage when it is rotated 90/270 degrees or
    // tilted, so no corner is cropped by the stage. The formula lives in
    // assets/ground-camera-math.js and is shared with the desktop app.
    function fitScale() {
        syncStageTop();
        var w = stage.clientWidth || 1;
        var h = stage.clientHeight || 1;
        var s = ATAGroundCameraMath.groundCameraFit(w, h, state.rot, state.tilt);
        chart.style.setProperty('--gv-fit', s.toFixed(4));
    }

    function apply() {
        fitScale();
        chart.style.setProperty('--gv-flip', state.flip ? '-1' : '1');
        chart.style.setProperty('--gv-tilt', state.tilt + 'deg');
        chart.style.setProperty('--gv-rot', state.rot + 'deg');
        // Data attributes let checks and the traffic overlay read the camera
        // without parsing CSS strings; the event redraws live traffic at once.
        try {
            chart.setAttribute('data-cam-rot', String(state.rot));
            chart.setAttribute('data-cam-tilt', String(state.tilt));
            chart.setAttribute('data-cam-flip', state.flip ? '1' : '0');
        } catch (_) {}
        stage.classList.toggle('gv-camera-active', state.flip || state.tilt > 0 || state.rot !== 0);
        try {
            if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                window.dispatchEvent(new CustomEvent('ground:camera', {
                    detail: { rot: state.rot, tilt: state.tilt, flip: state.flip }
                }));
            }
        } catch (_) { /* older engine: next traffic frame still reads the CSS vars */ }
        if (flipBtn) {
            flipBtn.classList.toggle('is-on', state.flip);
            flipBtn.setAttribute('aria-pressed', state.flip ? 'true' : 'false');
        }
        if (tiltInput && Number(tiltInput.value) !== state.tilt) tiltInput.value = String(state.tilt);
        if (tiltOut) tiltOut.textContent = state.tilt + '°';
        if (infoEl) infoEl.textContent = 'ROT ' + state.rot + '° · TILT ' + state.tilt + '°' + (state.flip ? ' · FLIP' : '');
    }

    function save() {
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* private mode */ }
    }

    function setState(patch) {
        Object.assign(state, patch);
        apply();
        save();
    }

    if (flipBtn) flipBtn.addEventListener('click', function () { setState({ flip: !state.flip }); });
    if (ccwBtn) ccwBtn.addEventListener('click', function () { setState({ rot: normalizeRot(state.rot + 270) }); });
    if (cwBtn) cwBtn.addEventListener('click', function () { setState({ rot: normalizeRot(state.rot + 90) }); });
    if (tiltInput) tiltInput.addEventListener('input', function () { setState({ tilt: clampTilt(tiltInput.value) }); });
    if (resetBtn) resetBtn.addEventListener('click', function () { setState({ flip: false, tilt: 0, rot: 0 }); });

    // Panning stays usable when the chart is mirrored or rotated: remap the
    // pointer coordinates into the chart's own (untransformed) axes before
    // the page's drag handler sees them.
    function remapPointer(event) {
        if (!state.flip && state.rot === 0 && state.tilt === 0) return;
        var rect = stage.getBoundingClientRect();
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var dx = event.clientX - cx;
        var dy = event.clientY - cy;
        var fit = Number(chart.style.getPropertyValue('--gv-fit')) || 1;
        if (!(fit > 0)) fit = 1;
        // Shared inverse camera (rotateZ, fit, flip, rotateX foreshorten).
        var local = ATAGroundCameraMath.unprojectDelta(dx, dy, {
            rot: state.rot, tilt: state.tilt, flip: state.flip ? -1 : 1, fit: fit,
        });
        var rx = local.x;
        var ry = local.y;
        try {
            Object.defineProperty(event, 'clientX', { value: cx + rx, configurable: true });
            Object.defineProperty(event, 'clientY', { value: cy + ry, configurable: true });
        } catch (_) { /* older engine: unremapped pan still moves the chart */ }
    }
    ['pointerdown', 'pointermove', 'pointerup'].forEach(function (type) {
        chart.addEventListener(type, remapPointer, true);
    });

    window.addEventListener('resize', fitScale);
    if (typeof ResizeObserver !== 'undefined') {
        try {
            var observer = new ResizeObserver(fitScale);
            observer.observe(stage);
            if (bar) observer.observe(bar);
        } catch (_) { /* older engine */ }
    }
    apply();
})();
