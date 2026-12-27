(function () {
    'use strict';
    var NS = 'http://www.w3.org/2000/svg';
    var ASSET_VERSION = '9.1.5';
    var params = new URLSearchParams(location.search);
    var icao = String(params.get('icao') || '').toUpperCase();
    var embed = params.get('embed') === '1';
    if (embed) document.body.classList.add('embed');
    var svg = document.getElementById('chart');
    var title = document.getElementById('title');
    var countsEl = document.getElementById('counts');
    var freqEl = document.getElementById('frequencies');
    var liveEl = document.getElementById('live');
    var note = document.getElementById('note');
    var errorEl = document.getElementById('error');
    function syncStageBounds() {
        var stageEl = document.getElementById('stage');
        var barEl = document.getElementById('bar');
        if (!stageEl || !barEl) return;
        var top = Math.ceil(barEl.getBoundingClientRect().bottom + 6);
        var footerTop = window.innerHeight - 56;
        var legendEl = document.getElementById('legend');
        var noteEl = document.getElementById('note');
        if (legendEl && legendEl.offsetParent !== null) footerTop = Math.min(footerTop, legendEl.getBoundingClientRect().top - 6);
        if (noteEl && noteEl.offsetParent !== null && noteEl.textContent.trim()) footerTop = Math.min(footerTop, noteEl.getBoundingClientRect().top - 6);
        stageEl.style.top = Math.max(0, top) + 'px';
        stageEl.style.bottom = Math.max(40, Math.ceil(window.innerHeight - footerTop)) + 'px';
    }
    window.addEventListener('resize', syncStageBounds);
    window.addEventListener('load', syncStageBounds);
    var toggleBtn = document.getElementById('layout-toggle');
    var views = {};
    var view = null;
    var labels = [];
    var layoutLayer = null;
    var taxiLayer = null;
    var taxiRoute = null;
    var taxiPage = null;
    var taxiIcao = '';
    var TAXI_STORAGE_KEY = 'atasoft_v101_taxi_active';
    var layoutVisible = true;
    var ready = false;
    var traffic = [];
    var trafficLayer = null;
    var trafficOverlay = null;
    var trafficGroups = [];
    var trafficNodes = new Map();
    var worldToPage = null;
    var trafficFrame = 0;
    var chartFrame = 0;
    var trafficPending = false;

    // The camera layer writes --gv-rot / --gv-tilt / --gv-flip / --gv-fit on
    // #chart. Traffic lives in a flat overlay above the transformed chart, so
    // these values are read back here to place each symbol and datablock in
    // stage pixels. Rotation turns the symbol to its true heading; the data
    // block stays upright and repositions to the nearest clear side.
    function cameraState() {
        function deg(name) {
            var n = parseFloat(chart.style.getPropertyValue(name));
            return isFinite(n) ? n : 0;
        }
        var rot = Math.round(deg('--gv-rot') / 90) * 90;
        rot = ((rot % 360) + 360) % 360;
        var fitRaw = parseFloat(chart.style.getPropertyValue('--gv-fit'));
        return {
            rot: rot,
            tilt: deg('--gv-tilt'),
            flip: chart.style.getPropertyValue('--gv-flip') === '-1' ? -1 : 1,
            fit: isFinite(fitRaw) && fitRaw > 0 ? fitRaw : 1
        };
    }

    function ensureTrafficOverlay() {
        if (trafficOverlay) return;
        var stageEl = document.getElementById('stage');
        if (!stageEl) return;
        trafficOverlay = el('svg', { id: 'traffic-overlay', 'aria-hidden': 'true' });
        trafficLayer = el('g', { id: 'ground-traffic-layer' });
        trafficOverlay.appendChild(trafficLayer);
        stageEl.appendChild(trafficOverlay);
    }

    function trafficTone(ac) {
        if (ac.emergency === true) return 'is-emergency';
        if (ac.tone === 'dep') return 'is-dep';
        if (ac.tone === 'arr') return 'is-arr';
        if (ac.tone === 'vfr') return 'is-vfr';
        if (ac.ground === true) return 'is-neutral';
        return 'is-neutral';
    }

    // The overlay fills #stage, so its pixels are the stage's pixels.
    function stageBox() {
        return document.getElementById('stage').getBoundingClientRect();
    }

    // Map a chart user-space point to stage pixels through the camera.
    // The live SVG screen matrix already contains the viewBox mapping and the
    // CSS camera transform (fit, rotateZ, rotateX, flip). Using
    // svg.getBoundingClientRect() here was wrong once the chart was rotated or
    // scaled: that box is the transformed outline, so traffic slid off the
    // airport at 90/180/270 degrees and under a non-1 fit.
    function pageToScreen(px, py, cam, rect) {
        if (!view) return { x: 0, y: 0, scale: 1 };
        var m = svg.getScreenCTM ? svg.getScreenCTM() : null;
        if (m && typeof svg.createSVGPoint === 'function') {
            var pt = svg.createSVGPoint();
            pt.x = px;
            pt.y = py;
            var screen = pt.matrixTransform(m);
            return { x: screen.x - rect.left, y: screen.y - rect.top, scale: cam.fit };
        }
        // Fallback (no CTM): untransformed layout size, still never the
        // transformed getBoundingClientRect() outline.
        var w = svg.clientWidth || rect.width;
        var h = svg.clientHeight || rect.height;
        var pxPerUnit = Math.min(w / view.width, h / view.height);
        if (!(pxPerUnit > 0)) pxPerUnit = 1;
        var ox = (w - view.width * pxPerUnit) / 2;
        var oy = (h - view.height * pxPerUnit) / 2;
        var lx = ox + (px - view.x) * pxPerUnit;
        var ly = oy + (py - view.y) * pxPerUnit;
        // One math source for the browser and the desktop: the CSS camera
        // transform (perspective 1300 px, rotateZ, rotateX, flip, fit) is
        // mirrored by ATAGroundCameraMath.projectPoint.
        return ATAGroundCameraMath.projectPoint(lx, ly, w, h, cam);
    }

    function el(name, attrs) {
        var node = document.createElementNS(NS, name);
        if (attrs) Object.keys(attrs).forEach(function (key) { node.setAttribute(key, String(attrs[key])); });
        return node;
    }

    function fail(message) {
        errorEl.style.display = 'flex';
        errorEl.textContent = message;
        note.textContent = '';
    }

    if (!/^[A-Z]{3,4}$/.test(icao)) {
        fail('Invalid airport code. Use ?icao=IRFD.');
        return;
    }

    function applyView() {
        if (!view) return;
        svg.setAttribute('viewBox', view.x + ' ' + view.y + ' ' + view.width + ' ' + view.height);
        scheduleTrafficLayout();
    }

    function scheduleChartLayout() {
        if (chartFrame) return;
        chartFrame = requestAnimationFrame(function () {
            chartFrame = 0;
            sizeLabels();
        });
    }

    function sizeLabels() {
        scheduleTrafficLayout();
        if (!layoutLayer || !view) return;
        // Layout size, NOT getBoundingClientRect(): the latter is the rotated/
        // scaled outline once the camera is active. Including cam.fit keeps a
        // taxiway/gate label the same on-screen size after a 90 degree turn.
        var cam = cameraState();
        var w = svg.clientWidth, h = svg.clientHeight;
        if (!w || !h) return;
        var pxPerUnit = Math.min(w / view.width, h / view.height) * cam.fit;
        if (!(pxPerUnit > 0)) return;
        labels.forEach(function (entry) {
            entry.inner.setAttribute('transform', 'scale(' + (1 / pxPerUnit).toFixed(5) + ')');
            entry.group.classList.remove('is-hidden');
        });
        // Batch the chart-label collision pass: write all transforms first,
        // then read every box, then hide overlaps. Reading and hiding inside
        // the same loop forced a layout per label on every wheel zoom.
        var rects = new Map();
        labels.forEach(function (entry) {
            var r = entry.group.getBoundingClientRect();
            if (r.width && r.height) rects.set(entry, { left: r.left, right: r.right, top: r.top, bottom: r.bottom });
        });
        var boxes = [];
        labels.slice().sort(function (a, b) { return (b.priority || 0) - (a.priority || 0); }).forEach(function (entry) {
            var r = rects.get(entry);
            if (!r) return;
            for (var i = 0; i < boxes.length; i++) {
                var o = boxes[i];
                if (r.left - 2 < o.right && r.right + 2 > o.left && r.top - 1 < o.bottom && r.bottom + 1 > o.top) {
                    entry.group.classList.add('is-hidden');
                    return;
                }
            }
            boxes.push(r);
        });
    }

    function addShape(group, points, closed, style) {
        if (!Array.isArray(points) || points.length < 2) return;
        var pairs = Array.isArray(points[0]);
        var count = pairs ? points.length : Math.floor(points.length / 2);
        if (count < 2) return;
        var d = '';
        for (var i = 0; i < count; i++) {
            var x = pairs ? points[i][0] : points[i * 2];
            var y = pairs ? points[i][1] : points[i * 2 + 1];
            d += (i ? ' L ' : 'M ') + x + ' ' + y;
        }
        if (closed) d += ' Z';
        // non-scaling-stroke: the casing/core widths are screen pixels, so a
        // taxiway keeps the same weight at every zoom and camera fit.
        var path = el('path', { d: d, 'vector-effect': 'non-scaling-stroke' });
        Object.keys(style).forEach(function (key) { path.style.setProperty(key, style[key]); });
        group.appendChild(path);
    }

    // chart.world maps page -> world. Traffic arrives in world units, so the
    // page needs the inverse to place aircraft on the chart.
    function inverseWorld(world) {
        if (!world) return null;
        var a = Number(world.a), b = Number(world.b), c = Number(world.c);
        var d = Number(world.d), e = Number(world.e), f = Number(world.f);
        var det = a * d - b * c;
        if (!isFinite(det) || Math.abs(det) < 1e-9) return null;
        return {
            a: d / det, b: -b / det, c: -c / det, d: a / det,
            e: (c * f - d * e) / det, f: (b * e - a * f) / det
        };
    }

    function flushTrafficLayout() {
        if (!trafficPending) return;
        trafficPending = false;
        sizeTraffic();
        collideTrafficLabels();
    }

    function scheduleTrafficLayout() {
        trafficPending = true;
        if (trafficFrame) return;
        trafficFrame = requestAnimationFrame(function () {
            trafficFrame = 0;
            flushTrafficLayout();
        });
    }

    // Pointer drag and wheel input must not stop the live picture. If the host
    // throttles requestAnimationFrame (WebView2 under pointer capture, a
    // hidden frame, or a busy split), flush the pending traffic layout here.
    window.setInterval(function () {
        if (!trafficPending) return;
        if (trafficFrame) {
            cancelAnimationFrame(trafficFrame);
            trafficFrame = 0;
        }
        flushTrafficLayout();
    }, 250);

    function sizeTraffic() {
        if (!trafficGroups.length || !view || !trafficLayer) return;
        var rect = stageBox();
        if (!rect.width || !rect.height) return;
        var cam = cameraState();
        trafficGroups.forEach(function (entry) {
            var s = pageToScreen(entry.px, entry.py, cam, rect);
            entry.sx = s.x;
            entry.sy = s.y;
            // The camera rotates the chart clockwise by cam.rot; the symbol's
            // heading is chart-relative, so add the camera rotation and mirror
            // the heading when the chart is flipped. The datablock stays
            // upright in screen pixels and is placed to the clear side.
            var heading = (cam.flip === -1 ? -entry.heading : entry.heading) + cam.rot;
            var symScale = Math.max(0.72, Math.min(1.28, s.scale));
            entry.icon.setAttribute('transform',
                'translate(' + s.x.toFixed(2) + ' ' + s.y.toFixed(2) + ') rotate(' + heading.toFixed(1) + ') scale(' + symScale.toFixed(3) + ')');
            var rightSide = entry.labelRight;
            var labelX = s.x + (rightSide ? entry.labelDX : -entry.labelDX);
            var labelY = s.y + entry.labelDY;
            // Keep the datablock inside the overlay; flip the side when the
            // block would run off the right or left edge.
            if (rightSide && labelX > rect.width - 112) {
                rightSide = false;
                labelX = s.x - entry.labelDX;
            } else if (!rightSide && labelX < 112) {
                rightSide = true;
                labelX = s.x + entry.labelDX;
            }
            if (labelY < 8) labelY = s.y + 16;
            if (labelY > rect.height - 38) labelY = s.y - 34;
            entry.text.setAttribute('text-anchor', rightSide ? 'start' : 'end');
            entry.label.setAttribute('transform',
                'translate(' + labelX.toFixed(2) + ' ' + labelY.toFixed(2) + ')');
            if (entry.leader) {
                entry.leader.setAttribute('x1', s.x.toFixed(2));
                entry.leader.setAttribute('y1', s.y.toFixed(2));
                entry.leader.setAttribute('x2', (labelX + (rightSide ? -2 : 2)).toFixed(2));
                entry.leader.setAttribute('y2', (labelY - 4).toFixed(2));
            }
        });
    }

    function collideTrafficLabels() {
        if (!trafficGroups.length) return;
        trafficGroups.forEach(function (entry) {
            entry.label.classList.remove('is-hidden');
            if (entry.leader) entry.leader.style.display = '';
        });
        var order = trafficGroups.slice().sort(function (a, b) { return b.priority - a.priority; });
        // Read every label box before writing any class back. Reading and
        // hiding one by one forced a layout per label on every traffic update.
        var rects = new Map();
        order.forEach(function (entry) {
            var r = entry.label.getBoundingClientRect();
            if (r.width && r.height) rects.set(entry, { left: r.left, right: r.right, top: r.top, bottom: r.bottom });
        });
        var boxes = [];
        order.forEach(function (entry) {
            var r = rects.get(entry);
            if (!r) return;
            for (var i = 0; i < boxes.length; i++) {
                var o = boxes[i];
                if (r.left - 2 < o.right && r.right + 2 > o.left && r.top - 1 < o.bottom && r.bottom + 1 > o.top) {
                    entry.label.classList.add('is-hidden');
                    if (entry.leader) entry.leader.style.display = 'none';
                    return;
                }
            }
            boxes.push(r);
        });
    }

    function renderTraffic() {
        ensureTrafficOverlay();
        if (!trafficLayer) return;
        if (!worldToPage) {
            trafficNodes.forEach(function (entry) {
                if (entry.icon.parentNode) entry.icon.parentNode.removeChild(entry.icon);
                if (entry.label.parentNode) entry.label.parentNode.removeChild(entry.label);
                if (entry.leader && entry.leader.parentNode) entry.leader.parentNode.removeChild(entry.leader);
            });
            trafficNodes.clear();
            trafficGroups = [];
            liveEl.textContent = 'LIVE · NO MAP';
            return;
        }
        var rect = stageBox();
        var seen = new Set();
        var baseCounts = Object.create(null);
        var groups = [];
        traffic.forEach(function (ac) {
            var wx = Number(ac.x), wy = Number(ac.y);
            if (!isFinite(wx) || !isFinite(wy)) return;
            var px = worldToPage.a * wx + worldToPage.c * wy + worldToPage.e;
            var py = worldToPage.b * wx + worldToPage.d * wy + worldToPage.f;
            if (!isFinite(px) || !isFinite(py)) return;
            var heading = Number(ac.heading) || 0;
            var ground = ac.ground === true;
            var emergency = ac.emergency === true;
            var cam = cameraState();
            var stagePos = pageToScreen(px, py, cam, rect);
            var labelRight = stagePos.x <= rect.width * 0.78;
            var labelBelow = stagePos.y < 64;
            var labelDX = 12;
            var labelDY = labelBelow ? 15 : -32;
            var baseKey = String(ac.callsign || '') || '—';
            var duplicate = baseCounts[baseKey] || 0;
            baseCounts[baseKey] = duplicate + 1;
            var key = duplicate ? baseKey + '#' + duplicate : baseKey;
            seen.add(key);
            var entry = trafficNodes.get(key);
            if (!entry) {
                var leader = el('line', { 'class': 'ground-traffic-leader' });
                trafficLayer.appendChild(leader);
                var group = el('g', { 'class': 'ground-traffic', 'data-callsign': ac.callsign || '' });
                group.appendChild(el('path', {
                    'class': 'ground-traffic-symbol',
                    d: 'M 0 -8 L 1.8 -2 L 6.4 1.6 L 6.4 3.4 L 1.6 1.6 L 1.6 5.4 L 3.4 6.8 L 3.4 8 L 0 7 L -3.4 8 L -3.4 6.8 L -1.6 5.4 L -1.6 1.6 L -6.4 3.4 L -6.4 1.6 L -1.8 -2 Z'
                }));
                trafficLayer.appendChild(group);
                var label = el('g', { 'class': 'ground-traffic-label', 'data-callsign': ac.callsign || '' });
                var text = el('text', { x: '0', y: '0' });
                var line1 = el('tspan', { 'class': 'gt-line1', x: '0', dy: '0' });
                var line2 = el('tspan', { 'class': 'gt-line2', x: '0', dy: '1.15em' });
                var line3 = el('tspan', { 'class': 'gt-line3', x: '0', dy: '1.15em' });
                text.appendChild(line1); text.appendChild(line2); text.appendChild(line3);
                label.appendChild(text);
                trafficLayer.appendChild(label);
                entry = { icon: group, label: label, text: text, line1: line1, line2: line2, line3: line3, leader: leader };
                trafficNodes.set(key, entry);
            }
            // Reuse the same symbol/label nodes between updates; only the
            // transform, colour class and text change instead of rebuilding
            // the whole traffic SVG group each second.
            var tone = trafficTone(ac);
            entry.icon.setAttribute('class', 'ground-traffic ' + tone + (ground ? ' is-ground' : ''));
            entry.label.setAttribute('class', 'ground-traffic-label ' + tone + (ground ? ' is-ground' : ''));
            entry.text.setAttribute('text-anchor', labelRight ? 'start' : 'end');
            entry.line1.textContent = String(ac.callsign || '—');
            var alt = Math.round(Number(ac.altitude) || 0);
            var spd = Math.round(Number(ac.speed) || 0);
            entry.line2.textContent = alt + 'ft  ' + spd + 'kt';
            var hdg = String(((Math.round(Number(ac.heading) || 0) % 360) + 360) % 360).padStart(3, '0');
            var typeText = ac.type ? (' ' + String(ac.type).toUpperCase()) : '';
            var sqDigits = ac.squawk ? String(ac.squawk).replace(/\D/g, '').slice(0, 4) : '';
            entry.line3.textContent = hdg + '°' + typeText + (sqDigits ? ' SQ ' + sqDigits : '');
            entry.labelRight = labelRight;
            entry.labelBelow = labelBelow;
            entry.labelDX = labelDX;
            entry.labelDY = labelDY;
            entry.px = px;
            entry.py = py;
            entry.heading = heading;
            entry.labelDX = labelDX;
            entry.labelDY = labelDY;
            entry.priority = emergency ? 3 : (ground ? 2 : 1);
            groups.push(entry);
        });
        var stale = [];
        trafficNodes.forEach(function (entry, key) { if (!seen.has(key)) stale.push(key); });
        stale.forEach(function (key) {
            var entry = trafficNodes.get(key);
            if (entry.icon.parentNode) entry.icon.parentNode.removeChild(entry.icon);
            if (entry.label.parentNode) entry.label.parentNode.removeChild(entry.label);
            if (entry.leader && entry.leader.parentNode) entry.leader.parentNode.removeChild(entry.leader);
            trafficNodes.delete(key);
        });
        trafficGroups = groups;
        liveEl.textContent = 'LIVE · ' + traffic.length;
        scheduleTrafficLayout();
    }

    function setTraffic(list) {
        traffic = Array.isArray(list) ? list : [];
        if (trafficLayer) {
            renderTraffic();
            // Apply positions now, not only from the next animation frame:
            // live traffic must keep moving while the pointer is captured or
            // the host throttles rAF. Label collision still runs in rAF.
            sizeTraffic();
        } else {
            liveEl.textContent = 'LIVE · ' + traffic.length;
        }
    }

    function diag(text) {
        // Host-side diagnostic line (ATC24 Radar writes it to browser.log).
        try {
            if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
                window.chrome.webview.postMessage('ground:diag:' + String(text).slice(0, 180));
            }
        } catch (_) {}
    }

    function postReady() {
        try {
            if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
                window.chrome.webview.postMessage('ground:ready');
            }
        } catch (_) {}
        if (window.parent && window.parent !== window) {
            try { window.parent.postMessage('ground:ready', '*'); } catch (_) {}
        }
    }

    function draw(airport) {
        svg.replaceChildren();
        var v = airport.view;
        var chart = airport.chart || {};
        var radar = chart.radar || {};
        var baseView = radar.viewBox || v;
        svg.setAttribute('viewBox', baseView.x + ' ' + baseView.y + ' ' + baseView.width + ' ' + baseView.height);
        view = { x: baseView.x, y: baseView.y, width: baseView.width, height: baseView.height };
        views.base = { x: baseView.x, y: baseView.y, width: baseView.width, height: baseView.height };
        worldToPage = inverseWorld(chart.world);

        var page = radar.viewBox || chart.viewBox || v;
        var cleanName = radar.file ? String(radar.file).split('/').pop() : (icao + '.svg');
        var base = el('g', { 'class': 'ground-chart-base' });
        svg.appendChild(base);
        layoutLayer = el('g', { id: 'ground-layout-layer' });
        svg.appendChild(layoutLayer);
        taxiLayer = el('g', { id: 'ground-taxi-layer' });
        svg.appendChild(taxiLayer);
        taxiPage = v;
        taxiIcao = icao;
        // 10.0.0: the clean radar chart (concrete/apron fills, runways, taxiway
        // surfaces, helipads, baked labels) is fetched as text and inlined into
        // this <g>. It is the same request the layout JSON already makes, and
        // the drawing becomes native vector content in the page's own viewBox.
        // The Windows WebView2 pane used to draw the layout overlay over an
        // empty pane when the chart sat in an SVG <image>; <image> stays only
        // as the fallback when the text fetch fails.
        var chartHref = 'assets/radar-charts/' + encodeURIComponent(cleanName) + '?v=' + ASSET_VERSION;
        function inlineChart(text) {
            try {
                var doc = new DOMParser().parseFromString(text, 'image/svg+xml');
                var root = doc && doc.documentElement;
                if (!root || String(root.nodeName).toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) return false;
                var nodes = Array.prototype.slice.call(root.childNodes);
                for (var i = 0; i < nodes.length; i++) base.appendChild(document.importNode(nodes[i], true));
                return base.getElementsByTagName('path').length > 0;
            } catch (_) { return false; }
        }
        function imageChartFallback() {
            base.replaceChildren();
            base.appendChild(el('image', {
                'class': 'ground-chart-image',
                href: chartHref,
                x: page.x, y: page.y, width: page.width, height: page.height,
                preserveAspectRatio: 'none'
            }));
        }
        fetch(chartHref)
            .then(function (response) {
                if (!response.ok) throw new Error('chart HTTP ' + response.status);
                return response.text();
            })
            .then(function (text) {
                if (inlineChart(text)) {
                    diag('chart inline ' + cleanName);
                } else {
                    imageChartFallback();
                    diag('chart image fallback (inline failed) ' + cleanName);
                }
            })
            .catch(function (error) {
                imageChartFallback();
                diag('chart image fallback (' + String(error && error.message || error).slice(0, 80) + ') ' + cleanName);
            });

        // Taxiways stay clearly visible: a dark casing keeps the gold line
        // readable over concrete, asphalt and the baked chart lines.
        var taxiCasing = el('g', { 'class': 'ground-taxiway-casing' });
        var taxi = el('g', { 'class': 'ground-taxiway' });
        (airport.elements.taxiwayLines || []).forEach(function (shape) {
            addShape(taxiCasing, shape.points, shape.closed, {
                fill: 'none', stroke: '#140f05', 'stroke-width': '5px', 'stroke-linejoin': 'round', 'stroke-linecap': 'round'
            });
            addShape(taxi, shape.points, shape.closed, {
                fill: 'none', stroke: '#ffe066', 'stroke-width': '2.3px', 'stroke-linejoin': 'round', 'stroke-linecap': 'round'
            });
        });
        layoutLayer.appendChild(taxiCasing);
        layoutLayer.appendChild(taxi);

        // Crisp screen-size overlay labels for runway numbers, taxiway letters,
        // gates and aprons. Taxiway identifiers are wide, letter-spaced and
        // not bold; gate badges replace the old 2 px dots.
        var priorities = { runway: 7, taxiway: 6, apron: 5, building: 5, fuel: 4, hangar: 4, stand: 3 };
        var fontSizes = { runway: 11.5, taxiway: 10.5, apron: 9, building: 9, fuel: 8, hangar: 8, stand: 9 };
        var labelGroup = el('g', { 'class': 'ground-labels' });
        labels = [];
        (airport.elements.labels || []).forEach(function (label) {
            var kind = label.kind;
            if (!priorities[kind]) return;
            var group = el('g', {
                'class': 'ground-label ground-label-' + kind,
                transform: 'translate(' + label.x + ' ' + label.y + ') rotate(' + (label.rotate || 0) + ')'
            });
            var inner = el('g', { 'class': 'ground-label-inner' });
            group.appendChild(inner);
            if (kind === 'stand') {
                inner.appendChild(el('circle', { 'class': 'ground-gate-ring', r: '8.5' }));
                var gateText = el('text', { x: '0', y: '3.2', 'text-anchor': 'middle', 'font-size': String(fontSizes.stand) });
                gateText.textContent = String(label.text || '');
                inner.appendChild(gateText);
            } else if (kind === 'fuel') {
                inner.appendChild(el('path', { 'class': 'ground-fuel-diamond', d: 'M 0 -14 L 4.2 -9.8 L 0 -5.6 L -4.2 -9.8 Z' }));
                var fuelText = el('text', { x: '0', y: '3', 'text-anchor': 'middle', 'font-size': String(fontSizes.fuel) });
                fuelText.textContent = 'FUEL';
                inner.appendChild(fuelText);
            } else if (kind === 'hangar') {
                inner.appendChild(el('rect', { 'class': 'ground-hangar-box', x: '-4.2', y: '-13.8', width: '8.4', height: '8.4' }));
                var hangarText = el('text', { x: '0', y: '3', 'text-anchor': 'middle', 'font-size': String(fontSizes.hangar) });
                hangarText.textContent = 'HANGAR';
                inner.appendChild(hangarText);
            } else {
                var cap = el('text', {
                    x: '0', y: '0',
                    'text-anchor': label.centered === false ? 'start' : 'middle',
                    'dominant-baseline': 'central',
                    'font-size': String(fontSizes[kind] || 10)
                });
                cap.textContent = String(label.text || '');
                inner.appendChild(cap);
            }
            labelGroup.appendChild(group);
            labels.push({ group: group, inner: inner, priority: priorities[kind] || 0, kind: kind });
        });
        layoutLayer.appendChild(labelGroup);

        renderTaxi();
        ensureTrafficOverlay();
        if (trafficLayer) trafficLayer.replaceChildren();
        trafficGroups = [];
        trafficNodes = new Map();
        renderTraffic();

        var c = airport.counts || {};
        title.textContent = icao + ' · GROUND RADAR';
        countsEl.textContent = (c.taxiwayLines || 0) + ' lines · ' + (c.taxiwayLabels || 0) + ' letters · ' +
            (c.gates || 0) + ' gates · ' + (c.runwayNumbers || 0) + ' runway nos · ' +
            (c.fuel || 0) + ' fuel · ' + (c.hangars || 0) + ' hangars';

        // 9.1.3: the three-role frequency strip. CTR, TWR and GND always
        // appear in that order; a missing position is an em dash. Ground falls
        // back to Tower (via TWR) when the field publishes no GND, then to
        // Centre (via CTR) when Tower is missing too.
        var freq = airport.frequency || {};
        var mhz = function (role) {
            var value = Number(freq[role]);
            return isFinite(value) && value > 0 ? value.toFixed(3) : '—';
        };
        var gnd = mhz('GND');
        var gndVia = '';
        if (gnd === '—') {
            if (mhz('TWR') !== '—') { gnd = mhz('TWR'); gndVia = 'TWR'; }
            else if (mhz('CTR') !== '—') { gnd = mhz('CTR'); gndVia = 'CTR'; }
        }
        freqEl.textContent = 'CTR ' + mhz('CTR') + ' · TWR ' + mhz('TWR') + ' · GND ' + gnd +
            (gndVia ? ' (via ' + gndVia + ')' : '');
        note.textContent = 'Live traffic from the scope feed. Radar chart: radar-charts/' + icao + '.svg (clean concrete/asphalt chart with gold taxiways; source: ptfs-charts). Layout overlay: taxiway lines and markers. ESC / CLOSE: close.';
        syncStageBounds();
        applyLayoutVisibility();
        requestAnimationFrame(sizeLabels);
        ready = true;
        postReady();
    }

    function applyLayoutVisibility() {
        if (!layoutLayer) return;
        layoutLayer.style.display = layoutVisible ? '' : 'none';
        toggleBtn.textContent = layoutVisible ? 'LAYOUT: ON' : 'LAYOUT: OFF';
        toggleBtn.setAttribute('aria-pressed', layoutVisible ? 'true' : 'false');
        if (layoutVisible) requestAnimationFrame(sizeLabels);
    }

    toggleBtn.addEventListener('click', function () {
        layoutVisible = !layoutVisible;
        applyLayoutVisibility();
    });
    function zoomBy(factor) {
        if (!ready || !view) return;
        var nextWidth = view.width * factor;
        if (nextWidth < views.base.width * 0.18 || nextWidth > views.base.width * 9) return;
        var cx = view.x + view.width / 2;
        var cy = view.y + view.height / 2;
        view.width *= factor;
        view.height *= factor;
        view.x = cx - view.width / 2;
        view.y = cy - view.height / 2;
        applyView();
        scheduleChartLayout();
    }
    document.getElementById('zoom-in').addEventListener('click', function () { zoomBy(0.82); });
    document.getElementById('zoom-out').addEventListener('click', function () { zoomBy(1.22); });
    document.getElementById('fit').addEventListener('click', function () {
        view = { x: views.base.x, y: views.base.y, width: views.base.width, height: views.base.height };
        applyView();
        scheduleChartLayout();
    });
    var closing = false;
    var closingTimer = 0;
    function clearClosing() {
        closing = false;
        if (closingTimer) {
            window.clearTimeout(closingTimer);
            closingTimer = 0;
        }
    }
    // The Windows host reuses this page across close/reopen. A focus change or
    // a fresh traffic snapshot means the pane is active again, so an earlier
    // close timer must never swallow the next CLOSE click.
    window.addEventListener('focus', clearClosing);
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) clearClosing();
    });
    function closeView() {
        if (closing) return;
        closing = true;
        // Never stay latched: a host that ignores one message must not make
        // the CLOSE button and Esc permanently dead.
        closingTimer = window.setTimeout(clearClosing, 650);
        try {
            if (window.chrome && window.chrome.webview &&
                typeof window.chrome.webview.postMessage === 'function') {
                window.chrome.webview.postMessage('ground:close');
                return;
            }
        } catch (_) {}
        if (window.parent && window.parent !== window) {
            try { window.parent.postMessage('ground:close', '*'); return; } catch (_) {}
        }
        if (window.opener && !window.opener.closed) {
            try { window.opener.postMessage('ground:close', '*'); } catch (_) {}
        }
        if (history.length > 1) { history.back(); return; }
        try { window.close(); } catch (_) {}
        window.setTimeout(function () {
            if (!window.closed) {
                try { window.location.href = '../index.php'; } catch (_) {}
            }
        }, 80);
    }
    var closeBtn = document.getElementById('close');
    closeBtn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        closeView();
    });
    closeBtn.focus({ preventScroll: true });
    document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closeView();
    }, true);

    svg.addEventListener('wheel', function (event) {
        if (!ready) return;
        event.preventDefault();
        var rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var factor = event.deltaY < 0 ? 0.9 : 1.1;
        var nextWidth = view.width * factor;
        if (nextWidth < views.base.width * 0.18 || nextWidth > views.base.width * 9) return;
        var fx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        var fy = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
        var ax = view.x + view.width * fx;
        var ay = view.y + view.height * fy;
        view.width *= factor;
        view.height *= factor;
        view.x = ax - (ax - view.x) * factor;
        view.y = ay - (ay - view.y) * factor;
        applyView();
        scheduleChartLayout();
    }, { passive: false });

    var drag = null;
    svg.addEventListener('pointerdown', function (event) {
        if (!ready || event.button !== 0) return;
        event.preventDefault();
        drag = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            view: { x: view.x, y: view.y, width: view.width, height: view.height }
        };
        try { svg.setPointerCapture(event.pointerId); } catch (_) {}
        svg.classList.add('panning');
    });
    svg.addEventListener('pointermove', function (event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        var rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        view.x = drag.view.x - (event.clientX - drag.x) * (drag.view.width / rect.width);
        view.y = drag.view.y - (event.clientY - drag.y) * (drag.view.height / rect.height);
        applyView();
    });
    function endDrag(event) {
        if (drag && event && typeof event.pointerId === 'number' && event.pointerId !== drag.pointerId) return;
        if (drag) {
            try {
                if (svg.hasPointerCapture && svg.hasPointerCapture(drag.pointerId)) {
                    svg.releasePointerCapture(drag.pointerId);
                }
            } catch (_) {}
        }
        drag = null;
        svg.classList.remove('panning');
    }
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('blur', function () { endDrag(); });
    window.addEventListener('resize', scheduleChartLayout);
    // Camera changes are broadcast by ground-view-camera.js after it writes
    // the CSS variables; redraw traffic so symbols turn with the chart and
    // datablocks move to the clear side without waiting for the next feed.
    window.addEventListener('ground:camera', function () {
        // Chart labels are counter-scaled inside the transformed chart; re-run
        // it so a 90 degree turn (fit 0.53) does not shrink taxiway letters.
        sizeLabels();
        if (!trafficLayer) return;
        renderTraffic();
        sizeTraffic();
        scheduleTrafficLayout();
    });

    // One traffic contract for both hosts: the web split posts a message, the
    // Windows WebView2 host posts the same JSON through PostWebMessageAsJson.
    function normalizeTaxiRoute(route) {
        if (!route || typeof route !== 'object' || !Array.isArray(route.points)) return null;
        var points = [];
        for (var i = 0; i < route.points.length; i += 1) {
            var point = route.points[i];
            var x = Number(point && point.x);
            var y = Number(point && point.y);
            if (!isFinite(x) || !isFinite(y)) continue;
            points.push({ x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) });
        }
        if (!points.length) return null;
        return {
            callsign: String(route.callsign || '').toUpperCase(),
            airport: String(route.airport || '').toUpperCase(),
            points: points
        };
    }

    function readStoredTaxi() {
        try {
            var raw = window.localStorage.getItem(TAXI_STORAGE_KEY);
            return raw ? normalizeTaxiRoute(JSON.parse(raw)) : null;
        } catch (_) {
            return null;
        }
    }

    function renderTaxi() {
        if (!taxiLayer || !taxiPage) return;
        taxiLayer.replaceChildren();
        var route = taxiRoute;
        if (!route || !route.points.length) return;
        if (route.airport && taxiIcao && route.airport !== taxiIcao) return;
        var page = taxiPage;
        var coords = route.points.map(function (point) {
            return {
                x: page.x + (point.x / 100) * page.width,
                y: page.y + (point.y / 100) * page.height
            };
        });
        if (coords.length > 1) {
            var points = coords.map(function (point) { return point.x.toFixed(2) + ',' + point.y.toFixed(2); }).join(' ');
            taxiLayer.appendChild(el('polyline', {
                points: points, fill: 'none', stroke: '#060b12', 'stroke-width': '5',
                'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke'
            }));
            taxiLayer.appendChild(el('polyline', {
                points: points, fill: 'none', stroke: '#6fd6e8', 'stroke-width': '2.2',
                'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke'
            }));
        }
        var radius = Math.max(1.4, page.width * 0.011);
        coords.forEach(function (point, index) {
            taxiLayer.appendChild(el('circle', {
                cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: (index === 0 ? radius * 1.2 : radius).toFixed(2),
                fill: index === 0 ? '#64d38a' : '#6fd6e8', stroke: '#060b12', 'stroke-width': '0.8'
            }));
        });
    }

    function receiveMessage(payload) {
        if (!payload || typeof payload !== 'object') return;
        if (payload.type === 'traffic' && Array.isArray(payload.aircraft)) {
            clearClosing();
            setTraffic(payload.aircraft);
        } else if (payload.type === 'taxi') {
            taxiRoute = normalizeTaxiRoute(payload.route);
            renderTaxi();
            return;
        }
    }
    taxiRoute = readStoredTaxi();
    window.addEventListener('storage', function (event) {
        if (event.key !== TAXI_STORAGE_KEY) return;
        taxiRoute = readStoredTaxi();
        renderTaxi();
    });
    window.addEventListener('message', function (event) {
        // Only the same-origin parent frame may drive the ground view. An empty
        // origin (sandboxed/opaque sender) is refused, not accepted.
        if (event.origin !== location.origin) return;
        receiveMessage(event.data);
    });
    try {
        if (window.chrome && window.chrome.webview && typeof window.chrome.webview.addEventListener === 'function') {
            window.chrome.webview.addEventListener('message', function (event) { receiveMessage(event.data); });
        }
    } catch (_) {}

    fetch('assets/maps/airport-layouts.json?v=' + ASSET_VERSION)
        .then(function (response) {
            if (!response.ok) throw new Error('layout data: HTTP ' + response.status);
            return response.json();
        })
        .then(function (data) {
            var airport = data.airports && data.airports[icao];
            if (!airport) {
                fail('No original chart is published for ' + icao + '.');
                return;
            }
            draw(airport);
        })
        .catch(function (error) {
            fail('The ground view could not load: ' + error.message);
        });
})();
