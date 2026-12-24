/* ATASOFT v10.0.0 - ground view camera math (one source for web and desktop).
   ---------------------------------------------------------------------
   This file is the single transform source for the ground view camera:
     - public/assets/ground-view-camera.js (fit scale, rotation stops)
     - public/ground-view.html pageToScreen() fallback (traffic overlay)
     - desktop/src/app.h (App::groundCameraFit / App::groundProjectPoint)
   The CSS transform on #chart is the list
     scale(fit) rotateZ(rot) rotateX(tilt) scaleX(flip)
   inside #stage { perspective: 1300px }. A transform list applies right to
   left, so the point goes scaleX(flip) -> rotateX(tilt) -> rotateZ(rot) ->
   scale(fit), and the stage perspective divides AFTER that using the depth
   produced by rotateX: z = y * sin(tilt) with the UNSCALED local y (2D scale
   and rotateZ do not touch z). So a point at depth z is scaled by
   d / (d - z) at the very end: the near (bottom) edge grows and the far
   (top) edge shrinks.
   Classic script on purpose: the page CSP pins external scripts by hash and
   tools/verify-camera-math-parity.mjs loads it in a Node vm. */
(function (root) {
    'use strict';
    var PERSPECTIVE_PX = 1300;
    var MIN_TILT = 0;
    var MAX_TILT = 60;

    function normaliseRot(deg) {
        var n = Number(deg);
        if (!isFinite(n)) return 0;
        n = Math.round(n / 90) * 90;
        return ((n % 360) + 360) % 360;
    }

    function clampTilt(deg) {
        var n = Number(deg);
        if (!isFinite(n)) return MIN_TILT;
        return Math.min(MAX_TILT, Math.max(MIN_TILT, n));
    }

    // Fit the chart inside the stage when it is rotated 90/270 degrees (the
    // long side must fit the short stage side) or tilted (the near edge grows
    // under perspective; this margin keeps the chart inside up to 60 deg).
    // zoom: view-box zoom factor (1 = published view, 0.9 = 210 -> 189 wheel
    // zoom in the native ground pane). dpi: physical pixel ratio (1 = 96 DPI,
    // 1.25 = 120 DPI, 1.5 = 144 DPI). Both default to 1 so existing callers
    // and the camera probe log are unchanged.
    function groundCameraFit(stageW, stageH, rotDeg, tiltDeg, zoom, dpi) {
        var w = Number(stageW) > 0 ? Number(stageW) : 1;
        var h = Number(stageH) > 0 ? Number(stageH) : 1;
        var rot = normaliseRot(rotDeg);
        var tilt = clampTilt(tiltDeg);
        var z = Number(zoom) > 0 ? Number(zoom) : 1;
        var d = Number(dpi) > 0 ? Number(dpi) : 1;
        var s = 1;
        if (rot % 180 !== 0) s = Math.min(w / h, h / w) * 0.96;
        if (tilt > 0) s *= Math.max(0.62, 1 - tilt / 180);
        return s * z * d;
    }

    function totalScale(fit, zoom, dpi) {
        var z = Number(zoom) > 0 ? Number(zoom) : 1;
        var d = Number(dpi) > 0 ? Number(dpi) : 1;
        return fit * z * d;
    }

    // Project a chart-space point (chart px, untransformed box chartW x chartH)
    // to stage pixels. cam = { rot, tilt, flip (1 or -1), fit }.
    // Same order as the CSS chain: flip -> rotateX -> rotateZ -> scale(fit)
    // -> stage perspective (z from the unscaled rotateX depth).
    function projectPoint(localX, localY, chartW, chartH, cam) {
        var c = cam || {};
        var fit = Number(c.fit) > 0 ? Number(c.fit) : 1;
        var tiltDeg = clampTilt(c.tilt);
        var rotDeg = Number(c.rot) || 0;
        var flip = c.flip === -1 ? -1 : 1;
        var tilt = tiltDeg * Math.PI / 180;
        var rot = rotDeg * Math.PI / 180;
        var scale = totalScale(fit, c.zoom, c.dpi);
        var dx = (localX - chartW / 2) * flip;
        var dy = localY - chartH / 2;
        var y1 = dy * Math.cos(tilt);
        var z1 = dy * Math.sin(tilt);
        var xr = dx * Math.cos(rot) - y1 * Math.sin(rot);
        var yr = dx * Math.sin(rot) + y1 * Math.cos(rot);
        var persp = tiltDeg > 0 ? PERSPECTIVE_PX / (PERSPECTIVE_PX - z1) : 1;
        var s = scale * persp;
        return { x: chartW / 2 + xr * s, y: chartH / 2 + yr * s, scale: s };
    }

    // Inverse of the camera for a screen-pixel delta at the stage centre
    // (stage perspective is 1 at the centre): rotateZ back, divide by fit,
    // undo flip, undo the rotateX foreshorten. Used by the web pan remap
    // (ground-view-camera.js) and mirrored by App::groundUnprojectDelta.
    function unprojectDelta(stageDx, stageDy, cam) {
        var c = cam || {};
        var fit = Number(c.fit) > 0 ? Number(c.fit) : 1;
        var tiltDeg = clampTilt(c.tilt);
        var rotDeg = Number(c.rot) || 0;
        var flip = c.flip === -1 ? -1 : 1;
        var scale = totalScale(fit, c.zoom, c.dpi);
        var rad = -rotDeg * Math.PI / 180;
        var ux = (stageDx * Math.cos(rad) - stageDy * Math.sin(rad)) / scale;
        var uy = (stageDx * Math.sin(rad) + stageDy * Math.cos(rad)) / scale;
        if (flip === -1) ux = -ux;
        var cosT = Math.cos(tiltDeg * Math.PI / 180);
        return { x: ux, y: uy / Math.max(0.2, cosT) };
    }

    root.ATAGroundCameraMath = {
        PERSPECTIVE_PX: PERSPECTIVE_PX,
        normaliseRot: normaliseRot,
        clampTilt: clampTilt,
        groundCameraFit: groundCameraFit,
        projectPoint: projectPoint,
        unprojectDelta: unprojectDelta,
    };
})(typeof globalThis !== 'undefined' ? globalThis : this);
