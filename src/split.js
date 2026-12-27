// Split feature module: ground/split view charts, taxiways, ground traffic and ground layers extracted from src/main.js.
import { ctx } from './radarContext.js?v=444292522';
import GroundOffsets from "../src/data/GroundOffsets.js?v=444292522";
import { RadarChartPlacements } from '../src/data/RadarChartPlacements.js?v=444292522';
import { openGroundView, refreshGroundView, toggleGroundView, updateGroundViewTraffic, closeGroundView, isGroundViewOpen, restoreGroundView } from './groundView.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import { assetUrl } from './assetUrl.js?v=444292522';
import { applyChartLabelScale, applyPinkChartAccents, chartOffsetTransform, scheduleRunwayNumberRedraw } from './radarCore.js?v=444292522';
import { getPlaneIcon, rotatePlaneIcon } from './telemetry.js?v=444292522';
import { chooseLabelAnchor, clampLabelPx, groundPxPerUnit } from './hover.js?v=444292522';
import { atcText, displayOverlay } from './drawer.js?v=444292522';
import { getAirlineIcao } from './panel.js?v=444292522';

export function applyTaxiwayChartStyle(root) {
    if (!root) return;
    root.setAttribute('data-chart-kind', 'taxiways');
    root.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', ctx.TAXIWAY_LINE_COLOR);
        el.setAttribute('stroke-width', '1.35');
        el.setAttribute('vector-effect', 'non-scaling-stroke');
    });
    // Re-run the label pass at the taxiway band, then add contrast. Doing this
    // after applyChartMapStyle() matters: that pass owns the generic 9-15 px
    // band and would otherwise overwrite the larger taxiway size.
    applyChartLabelScale(root, { minPx: ctx.TAXIWAY_LABEL_MIN_PX, maxPx: ctx.TAXIWAY_LABEL_MAX_PX });
    root.querySelectorAll('text, tspan').forEach(t => {
        t.style.setProperty('fill', ctx.TAXIWAY_LABEL_COLOR, 'important');
        t.style.setProperty('stroke', '#070d18', 'important');
        t.style.setProperty('stroke-width', '0.16em', 'important');
        t.style.setProperty('stroke-linejoin', 'round', 'important');
        t.style.setProperty('paint-order', 'stroke fill', 'important');
        t.style.setProperty('font-weight', '700', 'important');
    });
}

export function hasGroundChart(folder) {
    return Object.prototype.hasOwnProperty.call(GroundOffsets, String(folder || '').toUpperCase());
}

export function groundOffsetFor(folder) {
    return ctx.groundOffsetsMap.get(folder) || ctx.NEUTRAL_GROUND_OFFSET;
}

export function groundChartFields() {
    return Object.keys(GroundOffsets).filter(hasGroundChart);
}

export function applyGroundChartVisibility() {
    for (const chart of ctx.groundChartElements.values()) {
        chart.style.display = ctx.groundViewVisible ? 'block' : 'none';
    }
    scheduleRunwayNumberRedraw();
}

export function mountRadarChart(folder, placement) {
    const mapSvg = document.getElementById('boundaries-svg');
    if (!mapSvg) throw new Error('no map layer to draw on');
    const icao = String(folder || '').toUpperCase();
    const NS = 'http://www.w3.org/2000/svg';

    const wrap = document.createElementNS(NS, 'g');
    wrap.setAttribute('class', 'chart-offset radar-chart');
    wrap.dataset.icao = icao;
    wrap.dataset.groundChart = icao;
    const shift = chartOffsetTransform(icao);
    if (shift) wrap.setAttribute('transform', shift);

    const world = placement.world || {};
    const placed = document.createElementNS(NS, 'g');
    placed.setAttribute('class', 'radar-chart-placement');
    placed.setAttribute('transform',
        `matrix(${world.a} ${world.b} ${world.c} ${world.d} ${world.e} ${world.f})`);

    const view = placement.viewBox;
    const image = document.createElementNS(NS, 'image');
    image.setAttribute('class', 'radar-chart-image');
    image.setAttribute('href', assetUrl(placement.file));
    image.setAttribute('x', String(view.x));
    image.setAttribute('y', String(view.y));
    image.setAttribute('width', String(view.width));
    image.setAttribute('height', String(view.height));
    // The image viewport is the chart's own cropped viewBox, so the world
    // matrix maps every chart-page coordinate onto the scope one-to-one.
    image.setAttribute('preserveAspectRatio', 'none');
    image.setAttribute('pointer-events', 'none');
    placed.appendChild(image);
    wrap.appendChild(placed);
    wrap.style.display = 'block';
    mapSvg.appendChild(wrap);
    ctx.groundChartElements.set(icao, wrap);
    scheduleRunwayNumberRedraw();
    return wrap;
}

export function ensureGroundChart(folder) {
    const icao = String(folder || '').toUpperCase();
    // ATASOFT: no chart for this field - do not request one (the 404 was the
    // first half of the crash that took the scope down).
    if (!hasGroundChart(icao)) return Promise.resolve(null);
    const mounted = ctx.groundChartElements.get(icao);
    if (mounted) return Promise.resolve(mounted);
    if (ctx.groundChartPending.has(icao)) return ctx.groundChartPending.get(icao);

    const placement = RadarChartPlacements[icao];
    if (placement) {
        try {
            const chart = mountRadarChart(icao, placement);
            const resolved = Promise.resolve(chart);
            ctx.groundChartPending.set(icao, resolved);
            resolved.finally(() => ctx.groundChartPending.delete(icao));
            return resolved;
        } catch (err) {
            console.warn('[ATASOFT] radar chart for', icao, 'did not load:', err.message);
            return Promise.resolve(null);
        }
    }

    return Promise.resolve(null);
}

export function mountAllGroundCharts(priorityField) {
    if (ctx.groundChartQueueRunning) return;
    const station = String(priorityField || (ctx.airportSelector ? ctx.airportSelector.value : '') || '').toUpperCase();
    const centre = GroundOffsets[station] || null;
    const fields = groundChartFields().filter(icao => !ctx.groundChartElements.has(icao));
    if (!fields.length) return;

    if (centre) {
        const distance = (icao) => {
            const off = GroundOffsets[icao];
            return off ? Math.hypot(off.x - centre.x, off.y - centre.y) : Infinity;
        };
        fields.sort((a, b) => distance(a) - distance(b));
    }

    ctx.groundChartQueueRunning = true;
    const step = () => {
        const icao = fields.shift();
        if (!icao) {
            ctx.groundChartQueueRunning = false;
            ctx.groundChartQueueTimer = null;
            return;
        }
        ensureGroundChart(icao).finally(() => {
            ctx.groundChartQueueTimer = setTimeout(step, ctx.GROUND_CHART_STAGGER_MS);
        });
    };
    step();
}

export function loadAirportData(airportSelector) {
    const folder = airportSelector.value;

    // 9.1.2: follow the selected field in the ground view when it is open,
    // and keep the clean gold chart mounted on the radar for every field.
    refreshGroundView(folder);
    ensureGroundChart(folder);
    mountAllGroundCharts(folder);

    const stationCenter = ctx.stationMap.get(folder) || folder;
    // ATASOFT: an unknown folder used to throw here, which the ground layer's
    // own .catch turned into an "Error loading groundview" alert - for a label,
    // not for anything that had actually failed to load. Fall back to the
    // station's own code and the tower-only default.
    const stationMeta = airportInfo[folder];
    const stationType = stationMeta && stationMeta.frequency && stationMeta.frequency.CTR != null ? 'CTR' : 'TWR';
    document.querySelector('#station-info').innerHTML = `${stationCenter}-${stationType} (${ctx.currentAtisCode})`
    /*
    document.querySelector('#station-info').innerHTML = `
        ${stationCenter}-${stationType}
        <select id="station-type">
            <option value="CTR">null</option>
            <option value="GND">null</option>
        </select>
        `;*/
}

export function loadGroundChartSVG(airportSelector, cont) {
    const folder = airportSelector.value;
    const svgPath = assetUrl(`public/assets/maps/${folder}/GROUND.svg`);
    const mapSvg = cont.querySelector('#ground-map-svg');

    // Helper: parse text into SVG element
    const parseSVG = (svgText) => {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgText, "image/svg+xml");
        return doc.documentElement;
    };

    // Remove existing ground SVG
    const existing = cont.querySelector('#groundCenter-svg');
    if (existing) {
        existing.parentNode.removeChild(existing);
    }

    const existingTaxi = cont.querySelector('#taxiwaysCenter-svg');
    if (existingTaxi) {
        existing.parentNode.removeChild(existingTaxi);
    }

    // Fetch GROUND.svg
    fetch(svgPath)
        .then(response => {
            if (!response.ok) throw new Error('Failed to load ground SVG: ' + response.status);
            return response.text();
        })
        .then(svgText => {
            const loaded = parseSVG(svgText);
            loaded.setAttribute('id', 'groundCenter-svg');

            // Manipulate layers
            const getLayer = (label) => {
                return Array.from(loaded.querySelectorAll('g')).find(el => el.getAttribute('inkscape:label') === label);
            };

            // Style Taxiway Lines
            const taxiwaysLines = getLayer('Taxiway Lines');
            if (taxiwaysLines) {
                taxiwaysLines.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                    el.removeAttribute('fill');
                    el.removeAttribute('style');
                    el.setAttribute('fill', 'none');
                    el.setAttribute('stroke', ctx.CHART_PANEL_TAXIWAY_LINE);
                    el.setAttribute('stroke-width', 0.03 * ctx.groundCurrentZoom / ctx.groundOffsetsMap.get(folder).zoom);
                });
            }

            document.addEventListener('wheel', () => {
                const taxiwaysLines = getLayer('Taxiway Lines');
                if (taxiwaysLines) {
                    taxiwaysLines.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                        el.setAttribute('stroke-width', 0.03 * ctx.groundCurrentZoom / ctx.groundOffsetsMap.get(folder).zoom);
                    });
                }
            })

            // Style Taxiways
            const taxiways = getLayer('Taxiways / Ramps');
            if (taxiways) {
                taxiways.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                    el.removeAttribute('fill');
                    el.removeAttribute('style');
                    el.setAttribute('fill', ctx.CHART_PANEL_TAXIWAY_FILL);
                });
            }

            // Style Buildings and Runways
            const buildings = getLayer('Runways / Buildings');
            if (buildings) {
                buildings.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                    el.removeAttribute('fill');
                    el.removeAttribute('style');
                    // ATASOFT: was a flat #0e0e0e - on the dark panel that made
                    // the runways and the apron slabs the darkest thing on the
                    // screen. The same faint fill the map view uses.
                    el.setAttribute('fill', ctx.CHART_PAVEMENT_FILL);
                    el.setAttribute('stroke', 'none');
                    el.setAttribute('stroke-width', 0.5 * ctx.groundCurrentZoom);
                });
            }

            // ATASOFT: same pink accents as the map view - designators and the
            // terminal/runway outlines, so the panel chart reads the same way
            applyPinkChartAccents(loaded);
            // ...and the same constant-screen-size lettering. The chart is
            // still detached at this point, so the scale is applied again
            // after it is inserted below; this first pass is harmless.
            applyChartLabelScale(loaded);
            document.addEventListener('wheel', () => applyChartLabelScale(loaded));

            // ATASOFT: the same chart correction the map view applies, so the
            // panel and the map can never show the chart at two different
            // places (see ChartOffsets.js).
            const panelShift = chartOffsetTransform(folder);
            if (panelShift) {
                const wrap = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                wrap.setAttribute('class', 'chart-offset');
                wrap.setAttribute('data-icao', folder);
                wrap.setAttribute('transform', panelShift);
                mapSvg.appendChild(wrap); // Add GROUND.svg first
                wrap.appendChild(loaded);
            } else {
                mapSvg.appendChild(loaded); // Add GROUND.svg first
            }
            // Now that it is connected, its CTM / owner scale is measurable.
            applyChartLabelScale(loaded);

            // Now fetch and append taxiways.svg
            return fetch(assetUrl(`public/assets/maps/${folder}/TAXIWAYS.svg`));
        })
        .then(response => {
            // ATASOFT: only a few fields ship a TAXIWAYS.svg (IRFD, ITKO,
            // IPPH); the other seventeen answered 404, which used to throw
            // here - logging "Failed to load taxiways SVG: 404" on every
            // airport change and skipping the styling below with it. A field
            // without that layer has no taxiway lettering, which is not an
            // error and must not look like one.
            if (!response.ok) return null;
            return response.text();
        })
        .then(taxiwaysText => {
            if (!taxiwaysText) return;
            const taxiwaysSVG = parseSVG(taxiwaysText);
            taxiwaysSVG.setAttribute('id', 'taxiwaysCenter-svg');
            mapSvg.appendChild(taxiwaysSVG);


            const textElements = taxiwaysSVG.querySelectorAll('text');
            // ATASOFT v6.1.4: ground-panel taxiway letters use the same
            // screen-pixel band as the main map. The old formula multiplied
            // the panel zoom directly into font-size, so deep zoom turned the
            // taxiway letters into huge yellow slabs.
            const designatorStyle = () => {
                applyChartLabelScale(taxiwaysSVG, { minPx: ctx.TAXIWAY_LABEL_MIN_PX, maxPx: ctx.TAXIWAY_LABEL_MAX_PX });
                textElements.forEach(el => {
                    el.style.setProperty('fill', ctx.TAXIWAY_LABEL_COLOR, 'important');
                    el.style.setProperty('stroke', '#070d18', 'important');
                    el.style.setProperty('stroke-width', '0.12em', 'important');
                    el.style.setProperty('stroke-linejoin', 'round', 'important');
                    el.style.setProperty('paint-order', 'stroke fill', 'important');
                    el.style.setProperty('font-weight', '700', 'important');
                });
            };
            designatorStyle();
            document.addEventListener('wheel', designatorStyle);
        })
        .catch(err => {
            // ATASOFT: was console.log('Error loading groundview: ...'). The
            // ground panel keeps the chart it already appended; this is a
            // missing layer, not a broken scope, so it is a warning.
            console.warn('[ATASOFT] ground panel layer failed:', err.message);
        });
}

export function updateTaxiwayLabelRotation(cameraRotationDeg) {
    const taxiwaysSvg = document.querySelector('#taxiwaysCenter-svg');

    if (!taxiwaysSvg) return;

    const textElements = taxiwaysSvg.querySelectorAll('text');

    textElements.forEach(el => {
        const x = parseFloat(el.getAttribute('x')) || 0;
        const y = parseFloat(el.getAttribute('y')) || 0;

        // Counter-rotate to keep text upright
        const rotation = -cameraRotationDeg;

        el.setAttribute('transform', `rotate(${rotation}, ${x}, ${y})`);
    });
    downloadModifiedTaxiwaysSVG();
}

export function downloadModifiedTaxiwaysSVG(filename = 'TAXIWAYS.svg') {
    const taxiwaysSvg = document.querySelector('#taxiwaysCenter-svg');
    if (!taxiwaysSvg) {
        alert('Taxiways SVG not found.');
        return;
    }

    // Clone the SVG so we don't mess with the live one
    const clone = taxiwaysSvg.cloneNode(true);

    // Create a full SVG wrapper with proper XML headers
    const svgWrapper = document.createElementNS("http://www.w3.org/2000/svg", "svg");

    // Copy attributes from original
    for (let attr of taxiwaysSvg.attributes) {
        svgWrapper.setAttribute(attr.name, attr.value);
    }

    svgWrapper.appendChild(clone);

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgWrapper);

    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    // Create download link and trigger it
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();

    // Cleanup
    URL.revokeObjectURL(url);
}

export function loadGroundDisplay(cont) {
    ctx.groundAircraftElements = {};
    if (cont.querySelector('.ground-svg-container')) {
        cont.querySelector('.ground-svg-container').remove();
    }
    const groundView = document.createElement('div');
    groundView.classList.add('ground-svg-container');
    groundView.setAttribute('id', 'ground-container')
    cont.appendChild(groundView);
    fetchMapLayerGround(groundView);
    setTimeout(() => {
        if (ctx.aircraftData != null) {
            updateGroundAircraftLayer(ctx.aircraftData, groundView);
        }
    }, 200);
}

export function addAirportChart(container) {
    // 9.1.2: the chart library shows the clean, transparent, gold radar chart.
    // The untouched originals stay under public/assets/maps/<ICAO>/.
    const chartUrl = assetUrl(`public/assets/radar-charts/${ctx.airportSelector.value}.svg`);

    if (container.querySelector('.charts-container')) {
        container.querySelector('.charts-container').remove();
    }
    const chartView = document.createElement('div');
    chartView.classList.add('charts-container');
    chartView.setAttribute('id', 'chart-container')
    container.appendChild(chartView);

    // Create wrapper
    const wrapper = document.createElement('div');
    wrapper.className = 'chart-wrapper';
    wrapper.style.position = 'relative'; // so button can be placed inside
    chartView.appendChild(wrapper);

    const img = document.createElement('img');
    img.src = chartUrl;
    img.alt = `${ctx.airportSelector.value} Radar Chart`;
    img.style.display = "block";
    wrapper.appendChild(img);

    // Add rotation button
    const rotateBtn = document.createElement('button');
    rotateBtn.innerText = "↺";
    rotateBtn.id = 'rotate-chart'

    wrapper.appendChild(rotateBtn);

    img.onload = () => {
        let transform = {
            x: 0,
            y: 0,
            scale: container.clientWidth / img.naturalHeight,
            rotation: 90
        };

        function updateTransform() {
            ctx.previousChartTransform = transform;
            img.style.transform =
                `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`;
        }

        if (ctx.previousChartTransform != null) {
            transform = ctx.previousChartTransform;
        } else {
            // Center the image initially
            transform.x = (container.clientWidth - img.naturalWidth) / 2;
            transform.y = (container.clientHeight - img.naturalHeight) / 2;
        }
        updateTransform();

        // Rotate button click
        rotateBtn.addEventListener("click", () => {
            transform.rotation -= 90;
            updateTransform();
        });

        container.querySelector('#side-panel-back').addEventListener("click", () => {
            ctx.previousChartTransform = transform;
        });

        // Panning logic
        let isPanning = false;
        let start = { x: 0, y: 0 };

        wrapper.addEventListener("mousedown", (e) => {
            e.preventDefault();
            isPanning = true;
            start.x = e.clientX - transform.x;
            start.y = e.clientY - transform.y;
            wrapper.style.cursor = "grabbing";
        });

        window.addEventListener("mousemove", (e) => {
            if (!isPanning) return;
            transform.x = e.clientX - start.x;
            transform.y = e.clientY - start.y;
            updateTransform();
        });

        window.addEventListener("mouseup", () => {
            isPanning = false;
            wrapper.style.cursor = "grab";
        });

        wrapper.addEventListener('contextmenu', e => {
            e.preventDefault();
        });

        wrapper.addEventListener("wheel", (e) => {
            e.preventDefault();

            const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
            const newScale = transform.scale * zoomFactor;

            if (newScale < 0.25250351893095774 || newScale > 1.1776727859952076) {
                return;
            }

            const rect = wrapper.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            transform.x = mouseX - ((mouseX - transform.x) * (newScale / transform.scale));
            transform.y = mouseY - ((mouseY - transform.y) * (newScale / transform.scale)); 
            transform.scale = newScale;
            updateTransform();
            // solved issue with random zoom jumps.  -awdev1 11/04/2024
        });

    };

    img.onerror = () => {
        container.innerText = 'Failed to load chart image.';
    };
}

export function updateGroundAircraftLayer(data, cont) {
    const newIds = new Set();
    const svg = cont.querySelector('#ground-map-svg');

    let start = { x: 0, y: 0 };

    for (const [id, info] of Object.entries(data)) {
        //extract aircraft info
        const heading = info.heading;
        const player = info.playerName;
        const altitude = info.altitude;
        const type = info.aircraftType;
        const { x, y } = info.position;
        const speed = info.speed;
        const isOnGround = info.isOnGround;

        const flightPlan = info.flightPlan

        /*  const flightrules = flightPlan.flightrules;
            const departing = flightPlan.departing;
            const arriving = flightPlan.arriving;
            const route = flightPlan.route;
            const flightlevel = flightPlan.flightlevel; */

        newIds.add(id);

        let group = ctx.groundAircraftElements[id];

        if (!group) {
            // Create new group for aircraft + label
            console.log(`Creating new group for aircraft ${id}`);
            group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.setAttribute('id', `ac-${id}`);

            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            icon.classList.add('ground-aircraft-icon');

            const planeIcon = getPlaneIcon(type, group, heading);

            const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
            label.setAttribute("fill", "white");
            // Screen pixels, like the radar blocks (updateGroundLabel re-derives it
            // on every data cycle and on every zoom step). Skipped entirely when
            // the diagram has no measurable scale (see radarPxPerUnit).
            const firstGroundPx = groundPxPerUnit();
            if (firstGroundPx > 0) {
                label.setAttribute('font-size', clampLabelPx(ctx.groundLabelFontSize) / firstGroundPx);
                label.setAttribute('x', ctx.LABEL_OFFSET_PX / firstGroundPx);
                label.setAttribute('y', ctx.LABEL_DROP_PX / firstGroundPx);
                label.dataset.pxPerUnit = String(firstGroundPx);
            }
            label.classList.add("ground-aircraft-label");
            label.setAttribute('id', "aircraft-label");
            // Screen-pixel offsets, as updateGroundLabel derives them.
            label.setAttribute("x", ctx.LABEL_OFFSET_PX / groundPxPerUnit()); // offset for label
            label.setAttribute("y", ctx.LABEL_DROP_PX / groundPxPerUnit()); // offset for label
            label.dataset.groundOffset = '1';
            label.setAttribute('pinned', 'false');

            const connector = document.createElementNS("http://www.w3.org/2000/svg", "line")
            connector.setAttribute("stroke", "white");
            connector.setAttribute("stroke-width", 0.5);
            connector.classList.add("ground-label-connector");

            //event listeners for moveing
            label.addEventListener('mousedown', e => {
                if (e.button == 0) {
                    // ATASOFT perf patch: shared drag state (see the single
                    // global listeners below) instead of per-aircraft ones.
                    ctx.isDraggingGroundLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
                    e.preventDefault();
                }
                if (e.button == 1) {
                    const pin = label.getAttribute('pinned') == 'false' ? 'true' : 'false';
                    label.setAttribute('pinned', pin);
                    if (label.getAttribute('pinned') == 'true') {
                        const text = group.querySelector('#span1');
                        text.innerHTML = '★ ' + text.innerHTML;
                    } else {
                        //remove the star here
                        group.querySelector('#span1').innerHTML = group.querySelector('#span1').innerHTML.replace(/^★\s*/, '');
                    }
                }
            });

            label.addEventListener("dblclick", function () {
                displayOverlay(id, ctx.aircraftData[id]);
            });

            group.appendChild(icon);
            group.appendChild(label);
            group.insertBefore(connector, group.firstChild);
            svg.appendChild(group);

            ctx.groundAircraftElements[id] = group;

        }

        if (isOnGround || altitude < 150 || info.isTaxiing) {
            //update position
            group.setAttribute('transform', `translate(${x / 100}, ${y / 100})`);

            //label stuff
            updateGroundLabel(group, info, id)

            //update icon
            rotatePlaneIcon(group, heading);
        }
        group.style.display = isOnGround || altitude < 150 || info.isTaxiing ? 'block' : 'none';

    }

    // Remove aircraft no longer in the data
    for (const id in ctx.groundAircraftElements) {
        if (!newIds.has(id)) {
            const group = ctx.groundAircraftElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.groundAircraftElements[id];
            console.log(`Removed ground aircraft ${id}`);
        }
    }

    //console.log(groundAircraftElements);
}

export function updateGroundLabel(group, info, id) {
    if (!group || !info) return;
    const text = group.querySelector("text");
    const label = group.querySelector(".ground-aircraft-label");
    if (!text || !label) return;

    let color = 'white';

    if (info.flightPlan != null) {
        if (ctx.currentStations.has(info.flightPlan.departing)) {
            color = '#48b8fb';
        }
        if (ctx.currentStations.has(info.flightPlan.arriving)) {
            color = '#fce241';
        }
        if (info.flightPlan.flightrules == 'VFR' && (ctx.currentStations.has(info.flightPlan.departing) || ctx.currentStations.has(info.flightPlan.arriving))) {
            color = '#48fb99ff';
        }
        text.setAttribute("fill", color);
    }

    // ATASOFT: the ground view's data blocks are a fixed number of screen pixels
    // as well (the diagram is scaled to the panel exactly like the radar is), with
    // the view's own size slider on top. The offset is a fixed screen offset for
    // the same reason as the radar's: a world-unit offset walks the block away
    // from its aircraft as the diagram is zoomed in.
    const groundSlider = document.getElementById('label-size-slider');
    const groundSliderValue = groundSlider ? (parseFloat(groundSlider.value) || 1) : 1;
    const groundPxUnit = groundPxPerUnit();
    // Same guard as the radar's: no measurable diagram scale, no update.
    if (!(groundPxUnit > 0)) return;
    label.setAttribute('font-size',
        clampLabelPx(ctx.groundLabelFontSize * groundSliderValue) / groundPxUnit);
    label.dataset.pxPerUnit = String(groundPxUnit);

    const callsignParts = id.split("-");
    const carrier = callsignParts[0];
    const number = callsignParts[1] || '';

    const star = label.getAttribute('pinned') == 'true' ? '★ ' : '';
    const icaoCode = getAirlineIcao(id, info) || ctx.callsignMap.get(carrier) || carrier;
    const typeDisplay = ctx.acftTypeMap.get(info.aircraftType) || info.aircraftType || '';
    const fplCallsignGround = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    const groundCallsignText = ctx.showFplCallsignOnRadar && fplCallsignGround ? fplCallsignGround : (icaoCode + number);

    text.innerHTML = `
        <tspan id='span1' dx="0" dy="0em">${atcText(star + groundCallsignText + ' ' + info.speed)}kt ${atcText(typeDisplay)}</tspan>
    `;
    if (info.flightPlan == null) {
        text.querySelector('#span1').innerHTML += " [NO FLP]";
    }
    text.setAttribute('transform', `rotate(-${groundOffsetFor(ctx.airportSelector.value).r})`);

    // ATASOFT: the block's place - which side of the symbol it goes on and the
    // fixed screen-pixel gap to it (see chooseLabelAnchor) - needs the block's
    // measured width, so it is set here, after the text exists. It used to be a
    // shared `textAlign` flag plus a world-unit offset, which is why these blocks
    // walked away from their aircraft as the diagram was zoomed in.
    const blockWidth = text.getBBox().width;
    const anchor = chooseLabelAnchor(label, (label.getScreenCTM() || { e: 0 }).e, blockWidth, ctx.LABEL_OFFSET_PX);
    label.dataset.anchor = anchor;
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', (anchor === 'end' ? -ctx.LABEL_OFFSET_PX : ctx.LABEL_OFFSET_PX) / groundPxUnit);
        label.setAttribute('y', ctx.LABEL_DROP_PX / groundPxUnit);
    }
    updateGroundConnector(group);
}

export function updateGroundConnector(group) {
    const text = group.querySelector("text");
    const bbox = text.getBBox();
    const connector = group.querySelector(".ground-label-connector");
    const label = group.querySelector(".ground-aircraft-label");
    if (!label || !connector) return;

    connector.setAttribute("stroke-width", 0.8);
    connector.setAttribute("vector-effect", "non-scaling-stroke");

    // ATASOFT: the block's side is decided per aircraft in updateGroundLabel()
    // (the same rule the radar blocks use) - not by a flag shared by every block.
    text.setAttribute('text-anchor', label.dataset.anchor === 'end' ? 'end' : 'start');

    if (!bbox.width && !bbox.height) {
        connector.setAttribute('display', 'none');
        return;
    }

    const circleCenter = { x: 0, y: 0 }; // center of group is (0, 0)

    // The block's own centre, so the leader line reads the same on either side.
    const x = bbox.x + bbox.width / 2;
    const y = bbox.y + bbox.height / 2;

    const rad = -groundOffsetFor(ctx.airportSelector.value).r * Math.PI / 180; // negative to go from screen → map
    const fromX = x * Math.cos(rad) - y * Math.sin(rad);
    const fromY = x * Math.sin(rad) + y * Math.cos(rad);

    // Set line attributes (converted into group-relative coords)
    connector.setAttribute("x1", fromX);
    connector.setAttribute("y1", fromY);
    connector.setAttribute("x2", circleCenter.x);
    connector.setAttribute("y2", circleCenter.y);
}

export function groundScopeTooWide(pxPerUnit) {
    if (!(ctx.labelGroundShowNm > 0)) return false; // 0 = no limit
    const svg = document.getElementById('map-svg');
    if (!svg || !(pxPerUnit > 0)) return false;
    // The LARGER of the two visible spans counts: if the scope is showing 30 NM
    // across in either direction, it is a wide look and the blocks would be
    // clutter on it, whatever the other dimension happens to hold.
    const unitsWide = svg.clientWidth > 0 ? svg.clientWidth / pxPerUnit : (svg.viewBox.baseVal.width || 0);
    const unitsTall = svg.clientHeight > 0 ? svg.clientHeight / pxPerUnit : (svg.viewBox.baseVal.height || 0);
    const spanNm = Math.max(unitsWide, unitsTall) / ctx.NM_TO_UNITS;
    return Number.isFinite(spanNm) && spanNm > ctx.labelGroundShowNm;
}

export function fetchMapLayerGround(container) {
    //fetch main SVG
    fetch(assetUrl('public/assets/coast.svg'))
        .then(response => {
            if (!response.ok) {
                throw new Error('Failed to load SVG: ' + response.status);
            }
            return response.text();
        })
        .then(async svgText => {
            svgText = svgText.replace(/(fill|stroke)="[^"]*"/g, '');
            container.innerHTML += svgText;

            const svg = container.querySelector('svg');
            if (!svg) throw new Error('No <svg> element found in file');

            svg.setAttribute('id', 'ground-map-svg');

            const allShapes = svg.querySelectorAll('path, rect, circle, polygon, polyline, ellipse');

            allShapes.forEach(el => {
                // Remove Inkscape-style inline fill and style
                el.removeAttribute('style');

                el.setAttribute('fill', 'black');
                el.setAttribute('stroke', 'none');
                el.setAttribute('stroke-width', 1 * ctx.groundCurrentZoom);
            });

            //slider
            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = 1;
            slider.max = 2;
            slider.step = 0.01;
            slider.value = 1;
            slider.style.cssText = `
                -webkit-appearance: none;
                height: 5px;
                width: 50px;
                border-radius: 5px;
                background: #333;
                outline: none;
                position: absolute;
                bottom: 20px;
                justify-self: center;
            `;
            slider.type = 'range';
            slider.min = '0.5';
            slider.max = '1.5';
            slider.step = '0.1';
            slider.value = 1;
            slider.setAttribute('id', 'label-size-slider')

            slider.addEventListener('input', () => {
                const pxUnit = groundPxPerUnit();
                if (!(pxUnit > 0)) return;
                const labels = svg.querySelectorAll('.ground-aircraft-label');
                labels.forEach(label => {
                    label.setAttribute('font-size',
                        clampLabelPx(ctx.groundLabelFontSize * (parseFloat(slider.value) || 1)) / pxUnit);
                    label.dataset.pxPerUnit = String(pxUnit);
                });
            });

            container.appendChild(slider);

            //get viewBox
            const viewBox = svg.viewBox.baseVal;

            //screen center the SVG
            const bbox = svg.getBBox();
            viewBox.width = bbox.width;
            viewBox.height = bbox.height;
            viewBox.x = -viewBox.width / 2;
            viewBox.y = -viewBox.height / 2;
            let initalviewBoxwidth = viewBox.width;
            let initalviewBoxheight = viewBox.height;

            //rotate
            const rotation = ctx.groundOffsetsMap.get(ctx.airportSelector.value).r;
            svg.style.transform = `rotate(${rotation}deg)`

            //zoom in or out
            let maxZoom = ctx.groundOffsetsMap.get(ctx.airportSelector.value).zoom;
            ctx.groundCurrentZoom = maxZoom;
            viewBox.x = ctx.groundOffsetsMap.get(ctx.airportSelector.value).x;
            viewBox.y = ctx.groundOffsetsMap.get(ctx.airportSelector.value).y;

            viewBox.width *= ctx.groundCurrentZoom;
            viewBox.height *= ctx.groundCurrentZoom;
            let initViewBoxWidth = viewBox.width;
            let initViewBoxHeight = viewBox.height;

            // ATASOFT: chart alignment nudge. A ground chart's spot comes from
            // the fixed GroundOffsets.js entry, and getting that spot exactly
            // right is pure trial-and-error by eye - so make it adjustable
            // here instead of guessing numbers in code. Arrows move the chart
            // by the selected step, and the readout prints the ready-to-paste
            // GroundOffsets line. The nudge is live-only (in memory): paste the
            // line into src/data/GroundOffsets.js to keep it.
            const nudgeBar = document.createElement('div');
            nudgeBar.id = 'chart-nudge-bar';
            nudgeBar.style.cssText = 'position:absolute; left:8px; bottom:8px; display:flex; flex-direction:column; gap:4px;'
                + ' font-size:.6em; background:rgba(6,8,20,.75); border:1px solid var(--border, #25304a);'
                + ' border-radius:4px; padding:5px 7px; z-index:5; max-width:340px;';

            const nudgeTitle = document.createElement('div');
            nudgeTitle.textContent = 'CHART ALIGN (moves the chart)';
            nudgeTitle.style.cssText = 'opacity:.65; letter-spacing:.4px;';
            nudgeBar.appendChild(nudgeTitle);

            const nudgeRow = document.createElement('div');
            nudgeRow.style.cssText = 'display:flex; gap:3px; align-items:center;';

            const stepSelect = document.createElement('select');
            stepSelect.id = 'chart-nudge-step';
            stepSelect.style.cssText = 'font-size:1em; background:var(--panel-deep, #0b1220); color:var(--text, #e8ecf5); border:1px solid var(--border, #25304a); border-radius:3px;';
            [1, 5, 10, 25].forEach(s => {
                const o = document.createElement('option');
                o.value = String(s);
                o.textContent = `${s}u`;
                if (s === 5) o.selected = true;
                stepSelect.appendChild(o);
            });

            const nudgeReadout = document.createElement('div');
            nudgeReadout.id = 'chart-nudge-readout';
            nudgeReadout.style.cssText = 'opacity:.85; user-select:text; font-family:monospace; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';

            const nudgeDelta = document.createElement('div');
            nudgeDelta.id = 'chart-nudge-delta';
            nudgeDelta.style.cssText = 'opacity:.6;';

            // The value as it was in GroundOffsets.js when this view opened, so
            // the readout can also show how far the chart has been nudged from
            // what is actually committed in the file.
            const nudgeBase = (() => {
                const off = ctx.groundOffsetsMap.get(ctx.airportSelector.value);
                return off ? { x: off.x, y: off.y } : { x: 0, y: 0 };
            })();

            // Chart moves opposite to the viewBox, so "up" means +y on the
            // viewBox: the arrow labels describe what the CHART does.
            const nudge = (dx, dy) => {
                const off = ctx.groundOffsetsMap.get(ctx.airportSelector.value);
                if (!off) return;
                const step = parseFloat(stepSelect.value) || 5;
                off.x = Math.round((off.x + dx * step) * 1000) / 1000;
                off.y = Math.round((off.y + dy * step) * 1000) / 1000;
                viewBox.x = off.x;
                viewBox.y = off.y;
                const dX = Math.round((off.x - nudgeBase.x) * 1000) / 1000;
                const dY = Math.round((off.y - nudgeBase.y) * 1000) / 1000;
                nudgeReadout.textContent = `"${ctx.airportSelector.value}": { zoom: ${off.zoom}, x: ${off.x}, y: ${off.y}, r: ${off.r} },`;
                nudgeDelta.textContent = `Δ from file: x ${dX >= 0 ? '+' : ''}${dX}, y ${dY >= 0 ? '+' : ''}${dY}`;
            };

            [['↑', 0, 1], ['↓', 0, -1], ['←', 1, 0], ['→', -1, 0]].forEach(([label, dx, dy]) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'menu-button';
                b.textContent = label;
                b.title = `Move the chart ${label}`;
                b.style.cssText = 'padding:1px 7px; font-size:1em; min-width:0;';
                b.addEventListener('click', () => nudge(dx, dy));
                nudgeRow.appendChild(b);
            });
            nudgeRow.appendChild(stepSelect);
            nudgeBar.appendChild(nudgeRow);
            nudgeBar.appendChild(nudgeReadout);
            nudgeBar.appendChild(nudgeDelta);
            nudge(0, 0); // seed the readout with the current values
            container.appendChild(nudgeBar);

            let isPanning = false;
            let start = { x: 0, y: 0 };

            svg.addEventListener('mousedown', e => {
                if (e.button === 2) {
                    isPanning = true;
                    start = { x: e.clientX, y: e.clientY };
                    e.preventDefault();
                }
            });

            svg.addEventListener('mousemove', e => {
                if (!isPanning) return;

                const rect = container.getBoundingClientRect();

                //calculate scale factors
                const scaleX = viewBox.width / Math.min(rect.width, initalviewBoxwidth);
                const scaleY = viewBox.height / Math.min(rect.height, initalviewBoxheight);

                const dxScreen = e.clientX - start.x;
                const dyScreen = e.clientY - start.y;
                const dx = dxScreen * scaleX;
                const dy = dyScreen * scaleY;

                // --- Apply rotation correction ---
                const rad = -rotation * Math.PI / 180; // negative to go from screen → map
                const rotatedDx = dx * Math.cos(rad) - dy * Math.sin(rad);
                const rotatedDy = dx * Math.sin(rad) + dy * Math.cos(rad);

                // Update viewBox position using rotated deltas
                viewBox.x -= rotatedDx;
                viewBox.y -= rotatedDy;

                //update start point
                start.x = e.clientX;
                start.y = e.clientY;
                //console.log(`"${airportSelector.value}": { zoom: ${groundCurrentZoom}, x: ${viewBox.x}, y: ${viewBox.y}, r: ${degOffset} },`);
            });

            svg.addEventListener('mouseup', e => {
                if (e.button === 2) {
                    isPanning = false;
                }
            });
            svg.addEventListener('mouseleave', () => {
                isPanning = false;
            });

            //prevent context menu on right click
            svg.addEventListener('contextmenu', e => {
                e.preventDefault();
            });

            svg.addEventListener('wheel', e => {
                e.preventDefault();

                const zoomIntensity = 0.1;
                const delta = e.deltaY < 0 ? 1 - zoomIntensity : 1 + zoomIntensity;
                ctx.groundCurrentZoom *= delta;

                if (ctx.groundCurrentZoom >= maxZoom) {
                    ctx.groundCurrentZoom = maxZoom;
                    viewBox.x = ctx.groundOffsetsMap.get(ctx.airportSelector.value).x;
                    viewBox.y = ctx.groundOffsetsMap.get(ctx.airportSelector.value).y;
                    viewBox.width = initViewBoxWidth;
                    viewBox.height = initViewBoxHeight;
                    return;
                }

                const centerX = viewBox.x + viewBox.width / 2;
                const centerY = viewBox.y + viewBox.height / 2;

                viewBox.width *= delta;
                viewBox.height *= delta;

                viewBox.x = centerX - viewBox.width / 2;
                viewBox.y = centerY - viewBox.height / 2;

                // ATASOFT: the ground data blocks are a fixed number of screen
                // pixels (updateGroundLabel) and their offset is a fixed screen
                // offset too, so there is nothing here to rescale by the zoom -
                // doing it anyway was what walked the block off its aircraft.
                // Re-rendering them through updateGroundLabel keeps size and
                // placement right on every wheel step, exactly like the radar's.
                svg.querySelectorAll('.ground-aircraft-label').forEach(label => {
                    const group = label.parentNode;
                    const id = group && group.id ? group.id.replace(/^ac-/, '') : null;
                    if (id && ctx.aircraftData[id]) {
                        updateGroundLabel(group, ctx.aircraftData[id], id);
                        updateGroundConnector(group);
                    }
                });

                // ATASOFT: keep the ground-view aircraft symbol's on-screen
                // size constant across this view's own zoom too. One group per
                // aircraft carries the counter-scale (the shape is drawn in
                // real-aircraft proportions inside it), so a symbol with two
                // paths and two rotors still moves as one piece.
                svg.querySelectorAll('.aircraft-symbol-scale').forEach(group => {
                    const newScale = parseFloat(group.dataset.scale) * delta;
                    group.dataset.scale = newScale;
                    group.setAttribute('transform', `scale(${newScale})`);
                });

            });

            loadGroundChartSVG(ctx.airportSelector, container);
        })
        .catch(err => {
            console.error(err);
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}
