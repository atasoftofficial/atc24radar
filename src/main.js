import AirlineMapJson from "../src/data/AirlineMap.js";
import AcftTypeMapJson from "../src/data/AcftTypeMap.js";
import CallsignMapJson from "../src/data/CallsignMap.js";
// ATASOFT v6.1.6: world airline identities (ICAO/IATA/callsign/name), so an
// admin aircraft image can match an airline that never appears in the game feed.
import AirlineRegistry from "../src/data/AirlineRegistry.js?v=1";
import StationMap from "../src/data/StationMap.js";
import AircraftIconMap from "../src/data/AircraftIconMap.js";
import AircraftScaleMap from "../src/data/AircraftScaleMap.js";
// ATASOFT: aircraft type code -> Wikipedia article title, for the panel's
// reference-photo block (loadAircraftReferencePhoto, further down).
import AircraftWikiMap from "../src/data/AircraftWikiMap.js";
// Manual photo overrides for that same block - checked first, before the
// Wikipedia fetch; one slot per type code, empty until filled in by hand.
import AircraftPhotoOverrides from "../src/data/AircraftPhotoOverrides.js";
// ATASOFT: one silhouette per aircraft class (helicopter, light single, light
// twin, turboprop, rear-jet, four-engine heavy, fighter, airliner) - see that
// file's header for what each shape is and why the default has no engines.
import { shapeForModel } from '../src/data/AircraftShapes.js?v=1'; // ?v= = cache-bust, bump when this data changes
import GroundOffsets from "../src/data/GroundOffsets.js?v=2"; // ?v= = cache-bust, bump when this data changes
import ChartOffsets from '../src/data/ChartOffsets.js?v=1'; // ?v= = cache-bust, bump when this data changes
import ChartPlacement from '../src/data/ChartPlacement.js?v=1'; // measured placement (R / rotation / offset)
// ATASOFT 9.1.2: clean concrete/asphalt radar chart derivatives and their page -> world matrix.
import { RadarChartPlacements } from '../src/data/RadarChartPlacements.js?v=1';
// ATASOFT 9.1.0: the dedicated ground view. It reads the ONE layout file that
// the Windows app also ships; the radar itself no longer paints a chart.
import { openGroundView, refreshGroundView, toggleGroundView, updateGroundViewTraffic, closeGroundView, isGroundViewOpen } from './groundView.js?v=3';
import fixes from '../src/data/fixes.js';
import airportInfo from '../src/data/AirportInfo.js';
import RunwayThresholds from '../src/data/RunwayThresholds.js?v=4'; // ?v= = cache-bust, bump when this data changes
// ATASOFT: the one definition of a runway's approach line - the ILS cone, the
// extended centreline and the route builder's final segment all take their
// geometry from here, so they cannot end up on three slightly different lines.
import { createApproachLines, APPROACH_LINE_NM } from './approachLine.js?v=4';
// ATASOFT v6.1.7: pure ATIS report parsing (published runway + approach cue),
// so "Follow ATIS" can select the approach aids itself instead of waiting for
// a manual tick that the ATIS then hid again.
import { parseAtisRunways, atisApproachCue } from './approachAtis.js?v=1';
// ATASOFT: the ?v= here (and on any ES module import below) is a cache-bust
// for browsers that hold a long-lived copy of these files. BUMP it whenever
// centre.js / emergency.js change and you need every client to pick the new
// one up immediately; .htaccess also forces revalidation on /src/*.js so an
// unchanged version string can't silently keep serving old code.
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, isAircraftInEmergency, setActiveStation, setTrafficArea, playEmergencySiren, setTrafficNudgeGate } from './emergency.js?v=31';
// ATASOFT: the pure glide maths behind the smooth aircraft symbols (see
// moveAircraftTo / stepAircraftMotion below). No DOM in there, so
// tools/verify-aircraft-motion.mjs can test it in Node.
import { createGlide, retargetGlide, advanceGlide, normalizeHeading, allowsBackwardMotion } from './aircraftMotion.js?v=2';
// ATASOFT: scope alerts (ATIS change chime, CTR airspace in/out chime + mark).
// The tone generator and the airspace watcher live in their own module so
// tools/verify-scope-alerts.mjs can test the transitions in Node.
import { SCOPE_ALERT_DEFAULT_RADIUS_NM, SCOPE_ASSUMED_POSITION, SCOPE_MANUAL_POSITIONS, createAirspaceWatcher, loadScopeAlertSettings, saveScopeAlertSettings, pickOutboundField, positionsHeldForField, staffedPositionsAt, dutyPositionsFor, resolveScopePositions, splitEmergencyEntries, playScopeChime, unlockScopeAudio, setChimeListener, centreCodeForField } from './scopeAlerts.js?v=15';
// ATASOFT: what every sound on the scope means, and a running record of the ones
// that have played - the "Sounds" panel in the right-hand side panel, so a
// controller (or a new one) can look up the noise he just heard after its card
// has gone. No DOM in the store, so tools/verify-sound-log.mjs can test it.
import { createSoundLog, renderSoundLogPanel, describeSound } from './soundLog.js?v=2';
// ATASOFT: the geometry of automatic data-block deconfliction - two blocks that
// land on each other are stepped apart by whole block heights, the way a real
// scope does it. No DOM in there, so tools/verify-label-deconflict.mjs can test
// every rule in Node.
import { resolvePlacements, DECONFLICT_MARGIN_PX } from './labelDeconflict.js?v=1';
// ATASOFT: a position claimed on ATC24 sets the radar up for it - open field,
// Centre Mode + sector for a CTR, Settings -> My Position for the alerts (see
// that module's header). Pure, so tools/verify-position-claim.mjs tests it.
import { claimsForName, claimKeys, newClaims, sameClaimKeys, lostClaims, claimRadarPlan, describeClaim, airspaceFieldFor } from './positionClaim.js?v=5';
// ATASOFT: the arrival side of the alerts - ILS cone, established, handoff to
// Tower, touchdown - as a pure stage machine over the drawn approach lines, so
// a busy final reports each aircraft once and a departure along the same
// centreline does not cry "arrival" (see that module's header).
import { createApproachWatcher, arrivalsForFields } from './approachAlerts.js?v=5';
// ATASOFT: ...and the surface handoffs a ground/tower controller owes: an
// aircraft that stopped at the holding point, one that vacated the runway after
// landing, one that climbed through 1500 ft after departure (see that module).
import { createHandoffWatcher } from './handoffAlerts.js?v=1';
import { buildHandoffRows } from './handoffPanel.js?v=2';
import { spokenCallsign } from './callsignSpeech.js?v=1';
// ATASOFT: the 5-second pop-up cards those alerts appear in (dismissible, text
// only, bounded stack). Its own module so the card handling can be tested
// without a browser and main.js stays about the radar.
import { createScopeToasts, summariseCallsigns } from './scopeToasts.js?v=1';
// ATASOFT: keeps the cards out of the panels the controller opens. The aircraft
// panel is anchored bottom-right and grows to within 80px of the top edge, so
// it used to sit exactly on top of the stack; while a panel covers the usual
// corner the cards move to the other one, and back when it closes.
import { attachToastPlacement } from './toastPlacement.js?v=2';
// ATASOFT: the airspace itself - the sector DRAWN on the chart, not a circle
// around the airport (see that module's header). Centre Mode's ring and the
// CTR in/out alerts both read their boundary from here.
import { getAirspaceZone, setAirspaceMapPointResolver, circleZone, zoneContains, zoneEdgeDistance, zonePathData } from './airspace.js?v=1';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=28';
// ATASOFT: display themes. The primary Radar Mode and the Advanced per-surface
// overrides are one small module so the scope, boards and chat cannot drift.
import { initRadarTheme, setRadarMode, DEFAULT_RADAR_MODE } from './radarTheme.js?v=3';
import { needsSuggestedAuto, markSuggestedAuto } from './suggestedSettings.js?v=1';
// ATASOFT: safe AUTO SQK generator (four digits, never starts with 7 or 1).
import { generateSquawk } from './squawk.js?v=1';
// ATASOFT: filed departures/arrivals for the worked stations, straight from
// AWDEV's per-airport /dep and /arr lists (see the module header). Without it
// the DEP/ARR boards only ever showed aircraft that were already in the live
// feed, so a filed flight had no strip until it was airborne.
import { refreshAirportFlights, filedPlansFor, filedListFor } from './airportFlights.js?v=2';
// ATASOFT: a flight plan FILED to the airport this controller works is announced
// once, with its own tone - the one event on the scope that has no aircraft yet
// (see that module's header). Pure state machine, tested in Node.
import { createFplWatcher, summariseFiledArrivals, summariseFiledDepartures, entryMatchesField, FPL_ALERT_POSITIONS } from './fplAlerts.js?v=2';
// ATASOFT: shared flight board (FL / squawk / clearance cells entered by a
// controller, visible to the controller working the other end of the flight)
// and the read-only published-ATIS panel.
import { initFlightBoard, onFlightBoardChange, flightKeyFor, getFlightField, getFlightRecord, formatFlightMeta, setFlightField, isFlightBoardShared, flushFlightBoard, setFlightBoardClaimProvider, getFlightAmendmentPermission, getLastAmendmentBlock, claimFromPositions } from './flightBoard.js?v=4';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=4';
// ATASOFT: the robot voice for ATIS readback, queue/claim/online calls and the
// quieter airspace in/out readback (see src/voice.js).
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, ordinal } from './voice.js?v=16';
// ATASOFT: the ATC Sentence Helper. The templates and the variable filling are
// in src/atcPhrases.js (pure, and tested by tools/verify-sentence-helper.mjs);
// src/sentenceHelper.js only draws them into the existing aircraft panel. It
// does nothing at all until Settings -> ATC Helper -> Sentence Helper is on.
import { createSentenceHelper, isSentenceHelperEnabled, setSentenceHelperEnabled } from './sentenceHelper.js?v=1';
import { renderTaxiClearancePanel } from './taxiClearancePanel.js?v=1';
// ATASOFT: versioned URLs for the files fetched at runtime (charts, coast,
// boundaries, logos) - see that module for why a plain path kept showing an
// old chart for up to a week after it was replaced.
import { assetUrl } from './assetUrl.js?v=1';
// ATASOFT: report browser-side failed resources (the 403s in DevTools) to
// error.log via client-log.php - see that module's header.
import { initClientLog } from './clientLog.js?v=2';
// ATASOFT: the plan feed relayed by the browser - see this project's
// fpl-feed.php header for why the server cannot fetch /fpls on its own.
import { startFplBrowserFeed, fplBrowserFeedState } from './fplFallback.js?v=2';
// ATASOFT: the filed route drawn ahead of the aircraft that filed it (fixes
// still ahead + next waypoint), toggleable in Settings - see routePreview.js.
import { createRoutePreview } from './routePreview.js?v=1';
import { createRunwayChangeWatcher } from './runwayChange.js?v=1';
import { planDensityFlow } from './densityFlow.js?v=1';
import { createShiftTracker, buildShiftReport, initShiftReportModule } from './shiftReport.js?v=1';
import { initPositionHistoryModule } from './positionHistory.js?v=1';
import { initTrafficHeatmapModule, observeTrafficLoad } from './trafficHeatmap.js?v=1';
import { initTeamModeModule, updateTeamTraffic } from './teamMode.js?v=1';
import { initTrainingModeModule } from './trainingMode.js?v=1';
import { createRouteDeviationWatcher } from './routeDeviation.js?v=1';
// ATASOFT v8.8.0: ghost track and the go-around event POST share the pure
// Radar Tools helpers with the TOOLS panel and the Windows app.
import { ghostTrail } from './radarTools.js?v=1';
import { declutterSvgLabels } from './chartClarity.js?v=1';
initClientLog();

// ATASOFT v7.0.6: a shared replay link is a guest page. Live feeds, the ATC
// roster, the flight board, the plan relay and every ATIS poll require an
// account, so a guest must not issue those requests: each one would only
// return 401 while the public recording itself is already loaded. The replay
// reader and its map labels do not depend on any of them.
const ATASOFT_GUEST = typeof window !== 'undefined'
    && Boolean(window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest);

//html elements
const container = document.getElementById('svg-container');
const timeDisplay = document.getElementById('time');
const timeButton = document.getElementById('time-button');
const displayButton = document.getElementById('display-button');
const resizer = document.getElementById('resizer');
const groundButton = document.getElementById('ground-button');
const groundAircraftButton = document.getElementById('ground-aircraft');
const airportSelector = document.getElementById('airport-dropdown');
const infoOverlay = document.getElementById('info-overlay');
const fullWideButton = document.getElementById('full-wide-button');
const sideDisplay = document.getElementById('side-display');
const sidePanelContent = document.getElementById('side-panel-content');
const sideButton1 = document.getElementById('side-window-1-button');
const sideButton2 = document.getElementById('side-window-2-button');
const settingsButton = document.getElementById('settings-button');
const airspaceBoundsCheck = document.getElementById('bounds-check');
const fontSizeInput = document.getElementById('font-size-input');
const fontSizeInputGround = document.getElementById('font-size-input-ground');
const fixFontSizeInput = document.getElementById('fix-font-size');
const fixSizeInput = document.getElementById('fix-size');
const groundNmInput = document.getElementById('ground-nm-input');

// ATASOFT: the charts in public/assets/maps/<ICAO>/ are hand-drawn, so their
// drawn runways can sit slightly off the pavement aircraft really use. Every
// correction lives in data, never in the artwork:
//   - src/data/ChartPlacement.js  - translate + scale + rotate per chart
//   - src/data/ChartOffsets.js    - the older translation-only entries, still
//     honoured so nothing that was already calibrated moved
// Both are applied when the chart is placed, and tools/build-runway-thresholds.mjs
// adds exactly the same numbers when it derives the app's own runway lines from
// those charts - so the picture and the app's approach lines cannot drift apart.
function chartOffsetTransform(icao, kind = 'ground') {
    const parts = [];
    // ChartOffsets first (translation only), then the placement entry, which is
    // the measured fit and may also scale/rotate. They compose, so an airport
    // that had an offset and later got a full placement keeps both.
    const off = ChartOffsets[icao];
    if (off && (Number(off.x) || Number(off.y))) {
        parts.push(`translate(${Number(off.x) || 0},${Number(off.y) || 0})`);
    }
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

// ATASOFT: pick the chart's own lettering and its pavement/buildings out of
// the black ground-outline styling in pink. The charts are drawn at 1:1 with
// the controller's aircraft symbols, so a taxiway/runway designator or a
// terminal that reads as pink at a glance is the difference between finding
// your way around the field and squinting at a maze of black lines.
const CHART_PINK = '#a9bfd8';
const PINK_LABEL_LAYERS = ['labels', 'label', 'text'];
// ATASOFT: the runway/building outlines - and the TAXIWAYS themselves. The
// taxiway centre lines and the edge of every taxiway/apron surface are pinked
// too, so on the dark chart the taxiway structure is what you see first, in
// every airport, instead of one more black tangle of lines. The pavement fills
// below are tinted to match, so a taxiway surface can't read as black either.
const PINK_SHAPE_LAYERS = [
    'runways / buildings', 'runways/buildings', 'buildings',
    'taxiway lines', 'taxiways / ramps', 'taxiways/ramps',
];
// ATASOFT: the charts are drawn for a white page - the same artwork on the
// near-black map was a flat black pass (stroke #000000), i.e. an invisible
// chart. This is the chart's linework colour on the dark map: light enough to
// read at a glance, cool enough not to compete with the pink accents or with
// the aircraft symbols.
const CHART_LINE = '#8496ad';
// ATASOFT: pavement and apron fills. The chart is hand-drawn with black fills
// for the runways, taxiways and buildings, which on a near-black map reads as
// nothing at all - the field looked like a bare tangle of outlines. A faint
// fill (a touch lighter than the map background) is enough to make the runway
// and the aprons recognisable at a glance, without competing with the aircraft.
const CHART_PAVEMENT_FILL = '#1b2330';
// ATASOFT: the taxiway/apron fill carries the same pink as the taxiway
// outlines, just darkened enough to stay a background for the aircraft and the
// tags (the old near-black #161c29 is what made the taxiways disappear).
const CHART_RAMP_FILL = '#202b38';
// Ground panel keeps the original chart look but with the same fix applied to
// its own palette (taxiway lines were an olive #927d16 that vanished on black -
// they are CHART_PINK now, see applyPinkChartAccents).
const CHART_PANEL_TAXIWAY_LINE = CHART_PINK;
const CHART_PANEL_TAXIWAY_FILL = '#25313e';
// ATASOFT: chart lettering is held inside this band of screen pixels, so a
// designator reads the same at every zoom level instead of growing with the
// chart (see applyChartLabelScale).
const CHART_LABEL_MIN_PX = 9;
const CHART_LABEL_MAX_PX = 13;
// ATASOFT v6.1.3: the published TAXIWAYS overlay is a chart in its own right,
// and its letters are the thing a controller reads while taxiing. They get a
// larger band than the rest of the chart lettering, a sharp warm colour and a
// dark halo, so a taxiway letter is never lost against the apron or the pink
// centre lines. The overlay itself is auto-loaded for every field that ships
// one; there is no checkbox to remember (see loadApproachList).
const TAXIWAY_LABEL_MIN_PX = 11;
const TAXIWAY_LABEL_MAX_PX = 15;
const TAXIWAY_LABEL_COLOR = '#f0e2b6';
const TAXIWAY_LINE_COLOR = '#9db2c9';
// ATASOFT v6.1.3: runway designators are painted at every threshold on every
// field. They are kept at a constant screen size (like the chart lettering),
// rotated to the runway's own inbound course and inset from the threshold so
// the number sits on the pavement instead of floating outside it.
const RUNWAY_NUMBER_PX = 11;
const RUNWAY_NUMBER_INSET_PX = 20;
const RUNWAY_NUMBER_HALO_PX = 2.2;
// A pavement number is worth painting while that field's diagram is still big
// enough on screen to read. This is deliberately measured on the CHART, not in
// nautical miles: the ground diagrams are hand-drawn at their own scale and a
// 40 NM scope can still show one 700 px wide (the reported missing numbers).
// The old 8 NM gate hid every designator in exactly that view.
const RUNWAY_NUMBER_MIN_CHART_PX = 220;
const RUNWAY_NUMBER_LAYER_ID = 'runway-numbers-layer';
// ATASOFT: a chart line is always ONE SCREEN PIXEL, and that has to be a
// property of the drawing, not a number recomputed from the zoom. The old code
// wrote the weight in map units (1 world unit per pixel at the scale of the
// moment) and only corrected it from a `wheel` listener, so every zoom that did
// not fire a wheel - the toolbar buttons, a keyboard/pinch zoom, a fit or a
// panel resize that re-fits the scope - left the chart at the old weight. Zoomed
// in twelve times, a "1 px" chart line was 22 px wide and the pink accents
// merged the runways, taxiways and aprons into one solid magenta slab. With
// `non-scaling-stroke` the SVG itself keeps the weight in device pixels, so the
// chart cannot flood at any zoom, and there is no stale value to go wrong.
const CHART_STROKE_PX = 1;

function applyPinkChartAccents(root) {
    if (!root) return;
    const norm = s => String(s || '').trim().toLowerCase();
    // read the layer names off the attribute (not a g[inkscape\:label] selector),
    // because the same helper runs on charts parsed as HTML on the map and as
    // strict XML in the ground panel, and the escaped selector only matches the
    // HTML-parsed ones.
    for (const g of root.querySelectorAll('g')) {
        const label = norm(g.getAttribute('inkscape:label'));
        if (!label) continue;
        if (PINK_LABEL_LAYERS.includes(label)) {
            // designators: taxiway/runway letters and the apron names
            g.querySelectorAll('text, tspan').forEach(t => {
                // ATASOFT: override fill/stroke through the style object instead
                // of removing the whole style attribute - the chart sizes its
                // lettering with font-size inside that same attribute, so
                // dropping it made every pink label render at the SVG default
                // (16px) and blow up to several times its drawn size.
                t.style.setProperty('fill', CHART_PINK, 'important');
                t.style.setProperty('stroke', 'none', 'important');
                t.style.setProperty('font-weight', '600');
            });
        } else if (PINK_SHAPE_LAYERS.includes(label)) {
            // terminals, hangars and the runway outlines themselves. Only the
            // stroke is pinked here - the fill is owned by the caller's layer
            // styling (applyChartMapStyle on the map, the layer pass in the
            // ground panel), so pavement keeps whatever fill that gave it.
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                el.style.setProperty('stroke', CHART_PINK, 'important');
            });
        }
    }
}

// ATASOFT v6.1.3: the published TAXIWAYS.svg is loaded as its own overlay (see
// loadApproachList), and it carries no Inkscape layer names - just linework and
// text. Style it as one purposeful layer: crisp pink centre lines and large,
// warm, haloed letters that survive the dark map at every zoom.
function applyTaxiwayChartStyle(root) {
    if (!root) return;
    root.setAttribute('data-chart-kind', 'taxiways');
    root.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', TAXIWAY_LINE_COLOR);
        el.setAttribute('stroke-width', '1.35');
        el.setAttribute('vector-effect', 'non-scaling-stroke');
    });
    // Re-run the label pass at the taxiway band, then add contrast. Doing this
    // after applyChartMapStyle() matters: that pass owns the generic 9-15 px
    // band and would otherwise overwrite the larger taxiway size.
    applyChartLabelScale(root, { minPx: TAXIWAY_LABEL_MIN_PX, maxPx: TAXIWAY_LABEL_MAX_PX });
    root.querySelectorAll('text, tspan').forEach(t => {
        t.style.setProperty('fill', TAXIWAY_LABEL_COLOR, 'important');
        t.style.setProperty('stroke', '#070d18', 'important');
        t.style.setProperty('stroke-width', '0.16em', 'important');
        t.style.setProperty('stroke-linejoin', 'round', 'important');
        t.style.setProperty('paint-order', 'stroke fill', 'important');
        t.style.setProperty('font-weight', '700', 'important');
    });
}

// ATASOFT v6.1.3: every approach chart uses the same bright 1 px linework as
// the ground chart. The published "4NM Centerline" group is the line an
// arrival actually flies, so it gets the green approach accent rather than
// disappearing into the rest of the grey chart detail.
function applyApproachChartStyle(root) {
    if (!root) return;
    root.setAttribute('data-chart-kind', 'approach');
    root.querySelectorAll('g').forEach(g => {
        const label = String(g.getAttribute('inkscape:label') || '').trim().toLowerCase();
        if (!label.includes('centerline') && !label.includes('centreline')) return;
        g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
            el.setAttribute('stroke', '#7dffb2');
            el.setAttribute('stroke-width', '1.2');
            el.setAttribute('vector-effect', 'non-scaling-stroke');
        });
    });
}

// ATASOFT: the chart's own lettering (taxiway/runway designators, apron names,
// runway length captions) is vector art, so it grew with every zoom step while
// the radar tags next to it stayed the same size on screen - zoomed in, the
// pink letters ended up several times the size of a tag and the chart looked
// like it had exploded. Each label's own size is kept (a runway number stays
// bigger than a taxiway letter), but the result is held inside a fixed band of
// screen pixels, so the lettering reads the same at every zoom level.
function applyChartLabelScale(root, options = {}) {
    if (!root) return;
    const texts = root.querySelectorAll('text');
    if (!texts.length) return;
    const minPx = Number.isFinite(options.minPx) ? options.minPx : CHART_LABEL_MIN_PX;
    const maxPx = Number.isFinite(options.maxPx) ? options.maxPx : CHART_LABEL_MAX_PX;

    // screen pixels per chart unit (uniform scale - the charts are only
    // translated/rotated, never skewed).
    //
    // ATASOFT: take the scale from the first label that is actually on screen,
    // not simply the first one in the DOM. The range-ring layer starts with its
    // 1 NM label, and on a normal wide view that ring is display:none - whose
    // getScreenCTM() is null. This used to return before scaling anything, so
    // every ring label and chart designator grew with the zoom instead of
    // keeping its screen size.
    let k = 0;
    for (const t of texts) {
        const m = t.getScreenCTM();
        if (m && (m.a || m.b)) {
            k = Math.hypot(m.a, m.b) || 0;
            break;
        }
    }
    // A hidden chart (the normal state of the map's ground layer before GROUND
    // is pressed) has no screen CTM. Falling out here left its labels at the
    // drawn size until much later, which is how designators grew into the
    // enormous overlaps on the airport. The map's own viewBox/client width is
    // always available, and it also sanity-checks a stale or fractional CTM.
    // Use the chart's OWN outer SVG, not always the main scope: the ground
    // panel is zoomed independently, so borrowing the radar's scale there
    // would produce the same giant labels this check is meant to prevent.
    const ownerSvg = root.ownerSVGElement || (root.tagName && root.tagName.toLowerCase() === 'svg' ? root : null);
    const mapK = mapPixelsPerUnit(ownerSvg);
    if (!k || !mapK || k > mapK * 8 || k < mapK / 8) k = mapK;
    if (!k) return;

    texts.forEach(t => {
        if (!t.dataset.chartFs) {
            // what this label was drawn at, in the chart's own units
            const fs = parseFloat(getComputedStyle(t).fontSize);
            if (!fs) return;
            t.dataset.chartFs = String(fs);
        }
        const naturalPx = parseFloat(t.dataset.chartFs) * k;
        const targetPx = Math.min(maxPx, Math.max(minPx, naturalPx));
        t.style.fontSize = (targetPx / k) + 'px';
    });
    // E20: after resizing, shift overlapping chart labels apart and hide the
    // ones that still cannot fit, so designators never print on each other.
    try { declutterSvgLabels(root); } catch (_) { /* a chart without layout still draws */ }
}

// The map's real screen density: CSS pixels per map unit. `getScreenCTM()` is
// right for a rendered SVG but returns null for a hidden layer, and a stale
// transform can be off by a large factor. The live viewBox and the rendered
// element width come from the same layout, so this is the reliable fallback.
function mapPixelsPerUnit(svg = null) {
    svg = svg || document.getElementById('map-svg');
    if (!svg) return 0;
    const box = svg.viewBox && svg.viewBox.baseVal;
    if (!box || !(box.width > 0)) return 0;
    const rect = typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null;
    const width = (rect && rect.width) || svg.clientWidth || 0;
    return width > 0 ? width / box.width : 0;
}

// ATASOFT: one place that lays the ground chart out for the dark map - bright
// linework, a faint fill on pavement/ramps so the field reads as a shape
// instead of bare outlines, the pink accents back on top (the flattening pass
// below drops every element to one colour) and lettering at a constant screen
// size. Called when the chart loads and on every zoom step, because the stroke
// width has to follow the zoom.
function applyChartMapStyle(root) {
    if (!root) return;

    // ATASOFT: a chart line is a 1-screen-pixel hairline, and it is asked for as
    // such: `non-scaling-stroke` keeps the weight in device pixels whatever the
    // scope's zoom, so no zoom path (wheel or not) can leave a fat line behind.
    // See CHART_STROKE_PX for the magenta-slab this replaced.
    root.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
        // drop the chart's own black fills/strokes - invisible on the dark map
        el.removeAttribute('fill');
        el.removeAttribute('style');
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', CHART_LINE);
        el.setAttribute('stroke-width', CHART_STROKE_PX);
        el.setAttribute('vector-effect', 'non-scaling-stroke');
    });

    for (const g of root.querySelectorAll('g')) {
        const label = String(g.getAttribute('inkscape:label') || '').trim().toLowerCase();
        if (label === 'runways / buildings') {
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                if (el.getAttribute('fill') === 'none') el.setAttribute('fill', CHART_PAVEMENT_FILL);
            });
        } else if (label === 'taxiways / ramps') {
            g.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                if (el.getAttribute('fill') === 'none') el.setAttribute('fill', CHART_RAMP_FILL);
            });
        }
    }

    applyPinkChartAccents(root);
    applyChartLabelScale(root);
}

// ATASOFT: keep the open chart's lettering sized for the CURRENT view.
//
// The stroke weight is now the SVG's own business (CHART_STROKE_PX +
// non-scaling-stroke), but a text element has no such switch: its size is a
// number of map units, so it still has to be re-derived when the screen scale
// changes. It used to be re-derived from a `wheel` listener only, which left
// two holes: a zoom that did not go through the wheel (buttons, pinch, a fit)
// kept the previous lettering, and a chart loaded while hidden - the normal case
// in the map view, where the ground chart sits at display:none until GROUND is
// pressed - was measured at no scale at all and never scaled afterwards, so its
// designators showed up at their drawn size.
//
// This ticker closes both: once per quarter second it compares the chart's
// on-screen scale with the one it was last laid out at, and only re-runs the
// lettering pass when that actually changed (a 2% band, so a resize animation
// cannot make it thrash). It is one timer for the app, not one listener per
// chart - the old code added a `document` listener on every airport switch and
// never removed it, keeping every previous chart alive.
//
// ATASOFT: it now keeps a REGISTRY of charts instead of one reference, because
// every field's ground chart is mounted at once (see mountAllGroundCharts) and
// they all share the scope's single world scale - one measurement, one pass over
// the charts that are actually on screen.
const CHART_PRESENTATION_TICK_MS = 250;
// Map of chart -> label-band options. Ground charts use the default band;
// the TAXIWAYS overlay registers the larger taxiway band so the zoom ticker
// cannot overwrite it with the smaller general chart lettering.
const chartScaleTargets = new Map();
let activeChartScale = 0;

function setActiveChartSvg(chartEl, options) {
    options = options || {};
    if (!chartEl) return;
    chartScaleTargets.set(chartEl, options);
    activeChartScale = 0; // force one pass for the new chart
    refreshChartPresentation(true);
}

function refreshChartPresentation(force = false) {
    let k = 0;
    for (const chart of chartScaleTargets.keys()) {
        if (!chart.isConnected) {
            chartScaleTargets.delete(chart);
            continue;
        }
        const m = chart.getScreenCTM && chart.getScreenCTM();
        if (!m) continue; // hidden, or the scope is not laid out yet
        const scale = Math.hypot(m.a, m.b);
        if (scale) { k = scale; break; }
    }
    if (!k) return;
    if (!force && activeChartScale && Math.abs(k - activeChartScale) / k < 0.02) return;
    activeChartScale = k;
    for (const [chart, options] of chartScaleTargets) {
        if (chart.isConnected) applyChartLabelScale(chart, options);
    }
}

setInterval(() => refreshChartPresentation(), CHART_PRESENTATION_TICK_MS);

//maps
const airlineMap = new Map(Object.entries(AirlineMapJson));
const acftTypeMap = new Map(Object.entries(AcftTypeMapJson));
const callsignMap = new Map(Object.entries(CallsignMapJson));
// Any code an admin can type into the image library resolves to one record.
const airlineRegistry = Array.isArray(AirlineRegistry) ? AirlineRegistry : [];
const airlineRegistryByAlias = new Map();
function airlineKey(value) {
    return String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}
for (const airline of airlineRegistry) {
    const aliases = [airline.icao, airline.iata, airline.callsign, airline.name, ...(airline.aliases || [])];
    for (const alias of aliases) {
        const key = airlineKey(alias);
        if (key && !airlineRegistryByAlias.has(key)) airlineRegistryByAlias.set(key, airline);
    }
}
function resolveAirlineRecord(value) {
    const key = airlineKey(value);
    if (!key) return null;
    return airlineRegistryByAlias.get(key) || null;
}
const stationMap = new Map(Object.entries(StationMap));
const aircraftIconMap = new Map(Object.entries(AircraftIconMap));
const aircraftScaleMap = new Map(Object.entries(AircraftScaleMap));
const groundOffsetsMap = new Map(Object.entries(GroundOffsets));

// ATASOFT: shared NM <-> world-SVG-unit conversion, used by the predictive
// speed vector and the runway centerline/ILS cone tools below. Matches the
// scale already used for TCAS math in emergency.js (1 NM = 33.0714286 units).
const NM_TO_UNITS = 3307.14286 / 100;

// ATASOFT: predictive speed vector ("where will this aircraft be in N
// minutes") - settings persisted the same way voice-alerts is in
// emergency.js. Wired up in initAtasoftRadarAids() near the bottom of this
// file, and read live inside updateAircraftLayer()/updateSpeedVector().
let speedVectorEnabled = true;
// ATASOFT: 1 minute is the default now. The old 2-minute default drew a
// 20 NM line out of a fast jet - half the scope - which is the reported
// "heading indicator covering half the screen". The vector is capped in
// world units as well (see SPEED_VECTOR_MAX_NM), so a stored 2/3 cannot
// draw the same wall across the map.
let speedVectorMinutes = 1; // 1, 2 or 3 - selectable in Settings
try {
    const savedSVEnabled = localStorage.getItem('atasoft_speed_vector_enabled');
    if (savedSVEnabled !== null) speedVectorEnabled = savedSVEnabled === 'true';
    const savedSVMinutes = parseInt(localStorage.getItem('atasoft_speed_vector_minutes'), 10);
    if (savedSVMinutes >= 1 && savedSVMinutes <= 3) speedVectorMinutes = savedSVMinutes;
} catch (_) {}
// ATASOFT: trails are a radar aid, not permanent paint. The Suggested setup is
// one full-flight track for the selected aircraft only (see the migration
// below); a controller can still choose Off or a short 60-second track in
// Settings -> Radar Aids.
const TRAIL_SHORT_POINTS = 60; // one point per poll, so about 60 seconds
let trailMode = 'full';
// ATASOFT: Settings -> "Only Selected Trail". A busy scope is mostly trail
// soup; with this on, only the aircraft whose panel is open keeps a track.
let trailSelectedOnly = true;
try {
    const savedSelected = localStorage.getItem('atasoft_trail_selected_only');
    if (savedSelected !== null) trailSelectedOnly = savedSelected === 'true';
} catch (_) {}
// ATASOFT: a trail that ends (landed, left the feed, stopped being the
// selected aircraft) is faded out over this long instead of being deleted
// between two polls - see fadeTrailElement().
const TRAIL_FADE_MS = 60000;
// Safety net: at most this many tracks can be fading at once (a whole arrival
// wave landing together must not leave hundreds of invisible SVG groups).
const TRAIL_FADE_LIMIT = 30;
const fadingTrails = [];
try {
    // ATASOFT: one-time migration. Before trails got this setting they were
    // always painted, so a stored "full" is the old default rather than a
    // choice the controller made - leaving it there would keep the whole
    // flight's track on the scope after this update. Once this marker exists,
    // an explicit Full flight choice is respected like any other setting.
    const TRAIL_PREF_KEY = 'atasoft_trail_pref_v2';
    if (!localStorage.getItem(TRAIL_PREF_KEY)) {
        // Suggested defaults: one full-flight track, and only for the
        // selected aircraft. "Only Selected Trail" keeps a busy sector quiet
        // even in full-flight mode.
        localStorage.setItem('atasoft_trail_mode', 'full');
        localStorage.setItem('atasoft_trail_selected_only', 'true');
        localStorage.setItem(TRAIL_PREF_KEY, '1');
    }
    const savedTrailMode = localStorage.getItem('atasoft_trail_mode');
    if (savedTrailMode === 'off' || savedTrailMode === 'short' || savedTrailMode === 'full') {
        trailMode = savedTrailMode;
    }
} catch (_) {}
// ATASOFT: 5 NM is the ceiling. At 450-500 kt a one-minute vector is already
// 7.5-8.3 NM, i.e. a line roughly a third of the 20 NM scope in each direction;
// the longer 2/3-minute choices used to cross the whole display. A shorter
// trend line still answers "where is it going" without becoming a heading wall.
const SPEED_VECTOR_MAX_NM = 5;

// ATASOFT: show the pilot's own FILED (FPL) callsign on the radar tag itself
// (e.g. "Delta-39W") instead of the constructed ICAO+number ("DAL3454"), so
// a custom callsign is recognisable at a glance instead of only showing up
// once the aircraft is clicked. Defaults ON since that's the whole point of
// the feature; the ICAO-style code is always still available - it just moves
// into the aircraft panel as its own "ICAO Callsign" line. No FPL -> same
// ICAO+number label as before, so nothing goes blank.
let showFplCallsignOnRadar = true;
try {
    const savedFplLabel = localStorage.getItem('atasoft_fpl_callsign_on_radar');
    if (savedFplLabel !== null) showFplCallsignOnRadar = savedFplLabel === 'true';
} catch (_) {}

// ATASOFT: wind arrow at the selected airport (see setWinds/drawAirportWindArrow).
let windArrowEnabled = true;
try {
    const savedWindArrow = localStorage.getItem('atasoft_wind_arrow_enabled');
    if (savedWindArrow !== null) windArrowEnabled = savedWindArrow === 'true';
} catch (_) {}

// ATASOFT: extended runway centerline / ILS approach cone toggle state -
// per "ICAO-RWY" key (e.g. "IRFD-25L"), populated from checkboxes rendered
// per-runway in the Approach Selector overlay (renderRunwayAidToggles()).
const runwayAidsEnabled = new Set();
let runwayAidsCalibrationMode = false;

// ATASOFT v6.1.6: approach centerlines and the ILS cone are separate display
// aids. Either can be switched off without losing the other; both default on.
// "Follow ATIS" can hide them for a visual approach and show them again when
// the field publishes an instrument approach, while the master switches above
// still decide whether the aid is allowed at all.
let approachLinesEnabled = true;
let ilsConesEnabled = true;
let approachAtisAuto = true;
let atisApproachAllowed = true;
// ATASOFT v6.1.7: the ATIS auto selector's own state. `runwayAidsAuto` holds
// the keys the report selected, `runwayAidsManual` the keys the controller
// ticked by hand (a manual tick is never removed by a later ATIS), and
// `atisApproachDismissed` the keys the controller unticked while the same
// report was current, so the next poll does not immediately re-tick them.
const runwayAidsAuto = new Set();
const runwayAidsManual = new Set();
const atisApproachDismissed = new Set();
let lastAtisApproach = { field: '', arrival: [], departure: [], cue: null };
try {
    const savedApproachLines = localStorage.getItem('atasoft_approach_lines_enabled');
    if (savedApproachLines !== null) approachLinesEnabled = savedApproachLines === 'true';
    const savedIlsCones = localStorage.getItem('atasoft_ils_cones_enabled');
    if (savedIlsCones !== null) ilsConesEnabled = savedIlsCones === 'true';
    const savedAtisAuto = localStorage.getItem('atasoft_approach_atis_auto');
    if (savedAtisAuto !== null) approachAtisAuto = savedAtisAuto === 'true';
} catch (_) {}

function approachAidsVisible() {
    return {
        lines: approachLinesEnabled && (!approachAtisAuto || atisApproachAllowed),
        cones: ilsConesEnabled && (!approachAtisAuto || atisApproachAllowed),
    };
}

// ATASOFT: per-aircraft ATC scratchpad note (id -> short text), same idea as
// the scratch box on a real paper/EFS strip. In-memory only, this tab's
// session - aircraft ids are per-flight anyway, so nothing meaningful to
// persist across a reload. Read by updateLabel() (radar tag) and the
// flight-strip board; written from the #scratchpad-input field.
const scratchpadNotes = new Map();

const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

// ATASOFT: airline logos, managed through /admin.php (backend-only,
// password protected - see README/ATTRIBUTION). The JSON file it writes is
// just a plain ICAO -> logo URL map. The bundled defaults point at our own
// /public/assets/airline-logos copies; tools/sync-airline-logos.php fills any
// missing copy from its original Imgur source once, and C++ embeds the same
// PNG files so the desktop panel never depends on Imgur.
const DEFAULT_AIRLINE_LOGOS = {
    "EIN": "/public/assets/airline-logos/EIN.png",
    "ACA": "/public/assets/airline-logos/ACA.png",
    "AAL": "/public/assets/airline-logos/AAL.png",
    "BAW": "/public/assets/airline-logos/BAW.png",
    "DAL": "/public/assets/airline-logos/DAL.png",
    "EZY": "/public/assets/airline-logos/EZY.png",
    "JBU": "/public/assets/airline-logos/JBU.png",
    "QFA": "/public/assets/airline-logos/QFA.png",
    "QTR": "/public/assets/airline-logos/QTR.png",
    "SAS": "/public/assets/airline-logos/SAS.png",
    "NKS": "/public/assets/airline-logos/NKS.png",
    "THY": "/public/assets/airline-logos/THY.png",
    "RYS": "/public/assets/airline-logos/RYS.png",
    "AFR": "/public/assets/airline-logos/AFR.png",
    "CFG": "/public/assets/airline-logos/CFG.png",
    "LOT": "/public/assets/airline-logos/LOT.png",
    "DLH": "/public/assets/airline-logos/DLH.png",
    "UAE": "/public/assets/airline-logos/UAE.png",
    "KAL": "/public/assets/airline-logos/KAL.png",
    "EXS": "/public/assets/airline-logos/EXS.png",
    "RYR": "/public/assets/airline-logos/RYR.png",
    "SWA": "/public/assets/airline-logos/SWA.png",
    "TOM": "/public/assets/airline-logos/TOM.png",
    "KLM": "/public/assets/airline-logos/KLM.png",
    "BTI": "/public/assets/airline-logos/BTI.png",
    "SIA": "/public/assets/airline-logos/SIA.png",
    "CPA": "/public/assets/airline-logos/CPA.png",
    "THA": "/public/assets/airline-logos/THA.png",
    "ANZ": "/public/assets/airline-logos/ANZ.png",
    "NYT": "/public/assets/airline-logos/NYT.png",
    "SWR": "/public/assets/airline-logos/SWR.png",
    "UAL": "/public/assets/airline-logos/UAL.png",
    "WAD": "/public/assets/airline-logos/WAD.png",
    "BGA": "/public/assets/airline-logos/BGA.png",
    "BEE": "/public/assets/airline-logos/BEE.png",
    "FDX": "/public/assets/airline-logos/FDX.png",
    "UPS": "/public/assets/airline-logos/UPS.png",
    "DHV": "/public/assets/airline-logos/DHV.png",
    "GPG": "/public/assets/airline-logos/GPG.png",
    "ADB": "/public/assets/airline-logos/ADB.png",
    "PAA": "/public/assets/airline-logos/PAA.png",
    "IBE": "/public/assets/airline-logos/IBE.png",
    "BRO": "/public/assets/airline-logos/BRO.png",
    "PTC": "/public/assets/airline-logos/PTC.png",
    "CEB": "/public/assets/airline-logos/CEB.png",
    "AFL": "/public/assets/airline-logos/AFL.png",
    "AZU": "/public/assets/airline-logos/AZU.png"
};

// ATASOFT: preloaded with bundled logos so logos ALWAYS display even if
// static JSON fetch fails or returns 403 on shared hosting.
let airlineLogoMap = new Map(Object.entries(DEFAULT_AIRLINE_LOGOS));

function loadAirlineLogos() {
    if (ATASOFT_GUEST) return;
    const urls = [`${apiBase}/logos.php`, assetUrl('public/assets/airline-logos.json')];
    (async () => {
        for (const url of urls) {
            try {
                const r = await fetch(url, { cache: 'no-store' });
                if (r.ok) {
                    const json = await r.json();
                    if (json && typeof json === 'object' && Object.keys(json).length > 0) {
                        for (const [k, v] of Object.entries(json)) {
                            if (v) airlineLogoMap.set(k, v);
                        }
                        if (curentAircraftId && aircraftData[curentAircraftId]) {
                            updateOverlay(curentAircraftId, aircraftData[curentAircraftId]);
                        }
                        return;
                    }
                }
            } catch (_) {}
        }
    })();
}
loadAirlineLogos();
setInterval(loadAirlineLogos, 60000); // pick up admin.php changes without a reload

// ATASOFT v6.1.6: the admin-managed aircraft image library. The radar only
// reads public URLs; adding, replacing and deleting is done in /admin.php.
let adminAircraftImages = [];
function loadAdminAircraftImages() {
    if (ATASOFT_GUEST) return;
    fetch(`${apiBase}/aircraft-images.php`, { credentials: 'same-origin', cache: 'no-store' })
        .then(response => response.ok ? response.json() : null)
        .then(data => {
            if (!data || !Array.isArray(data.entries)) return;
            adminAircraftImages = data.entries.filter(entry => entry && entry.airline && entry.url);
        })
        .catch(() => {});
}
loadAdminAircraftImages();
setInterval(loadAdminAircraftImages, 60000);

function normalizeAircraftImageModel(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function aircraftImageModelMatches(entryModel, info, typeCode) {
    const wanted = normalizeAircraftImageModel(entryModel);
    if (!wanted) return true; // airline-wide image
    const type = normalizeAircraftImageModel(typeCode);
    const raw = normalizeAircraftImageModel(info?.aircraftType);
    if (!type && !raw) return false;
    return wanted === type || wanted === raw
        || (raw.length >= 4 && raw.includes(wanted))
        || (wanted.length >= 4 && wanted.includes(raw));
}

function aircraftImageAirlineMatches(entry, id, info) {
    const wanted = airlineKey(entry.airline);
    if (!wanted) return false;
    const candidates = airlineLogoCandidates(id, info).map(airlineKey);
    if (candidates.includes(wanted)) return true;
    const wantedRecord = resolveAirlineRecord(entry.airline);
    const identity = airlineIdentityFor(id, info);
    return !!(wantedRecord && identity && wantedRecord.icao === identity.icao);
}

function findAdminAircraftImage(id, info, typeCode) {
    const matches = adminAircraftImages.filter(entry =>
        aircraftImageAirlineMatches(entry, id, info)
        && aircraftImageModelMatches(entry.model, info, typeCode));
    if (!matches.length) return null;
    // A model-specific image beats the airline's default; newest wins a tie.
    matches.sort((a, b) => {
        const aSpecific = a.model ? 1 : 0;
        const bSpecific = b.model ? 1 : 0;
        if (aSpecific !== bSpecific) return bSpecific - aSpecific;
        return Number(b.added_at || 0) - Number(a.added_at || 0);
    });
    return matches[0];
}

// ATASOFT v6.1.6: one place that lists every name/code a flight might carry.
// The feed's carrier token, the game nickname maps, the filed callsign prefix
// and the filed airline field all become candidates. A registry lookup then
// turns any of them into an airline identity (ICAO + IATA + callsign + name).
function airlineCandidates(id, info) {
    const out = [];
    const add = (value) => {
        const text = String(value || '').trim();
        if (!text) return;
        const upper = text.toUpperCase();
        if (!out.includes(upper)) out.push(upper);
        const key = airlineKey(text);
        if (key && !out.includes(key)) out.push(key);
    };

    if (id) {
        const carrier = String(id).split("-")[0].trim();
        add(carrier);
        add(callsignMap.get(carrier));
        add(airlineMap.get(carrier));
        const prefix = carrier.match(/^([A-Za-z]{2,4})/);
        if (prefix) add(prefix[1]);
    }

    const fp = info?.flightPlan || null;
    if (fp) {
        add(fp.airline);
        add(fp.airlineName);
        add(fp.icao);
        add(fp.iata);
        const fpCallsign = String(fp.callsign || '');
        const prefix = fpCallsign.match(/^([A-Za-z]{2,4})/);
        if (prefix) add(prefix[1]);
    }
    return out;
}

function airlineIdentityFor(id, info) {
    const candidates = airlineCandidates(id, info);
    for (const candidate of candidates) {
        const record = resolveAirlineRecord(candidate);
        if (record) return record;
    }
    return null;
}

function getAirlineIcao(id, info) {
    if (!id) return null;
    const candidates = airlineCandidates(id, info);

    // Direct logo-map keys (admin may have entered ICAO, IATA, callsign or
    // name). Exact first, then a normalised comparison.
    for (const candidate of candidates) {
        if (airlineLogoMap.has(candidate)) return candidate;
    }
    for (const candidate of candidates) {
        const key = airlineKey(candidate);
        for (const [logoKey] of airlineLogoMap) {
            if (airlineKey(logoKey) === key) return logoKey;
        }
    }

    // World airline registry: an ICAO here is authoritative even when the
    // airline has no logo (or is not flying in this session at all).
    const identity = airlineIdentityFor(id, info);
    if (identity) return identity.icao;

    // Game nickname maps still cover private/GA callsigns the registry does
    // not list; keep their ICAO for the callsign display.
    const carrier = String(id).split("-")[0].trim();
    const fromCallsignMap = callsignMap.get(carrier);
    if (fromCallsignMap) return fromCallsignMap;

    return null;
}

function airlineLogoCandidates(id, info) {
    const out = airlineCandidates(id, info);
    const add = (value) => {
        const text = String(value || '').trim();
        if (!text) return;
        const upper = text.toUpperCase();
        if (!out.includes(upper)) out.push(upper);
        const key = airlineKey(text);
        if (key && !out.includes(key)) out.push(key);
    };
    const identity = airlineIdentityFor(id, info);
    if (identity) {
        add(identity.icao);
        add(identity.iata);
        add(identity.callsign);
        add(identity.name);
        for (const alias of identity.aliases || []) add(alias);
    }
    return out;
}

function getAirlineLogoUrl(id, info) {
    if (!id) return null;
    const candidates = airlineLogoCandidates(id, info);
    for (const candidate of candidates) {
        if (airlineLogoMap.has(candidate)) return airlineLogoMap.get(candidate) || null;
    }
    for (const candidate of candidates) {
        const key = airlineKey(candidate);
        for (const [logoKey, url] of airlineLogoMap) {
            if (airlineKey(logoKey) === key) return url || null;
        }
    }
    return null;
}

// Precomputed airport bounds for trail simplification (FPS optimization: calculated once on point insertion)
const airportBounds = Object.entries(GroundOffsets).map(([code, data]) => {
    const radius = Math.max(22, Math.min(45, 1 / (data.zoom * 2)));
    return {
        code,
        minX: data.x - radius,
        maxX: data.x + radius,
        minY: data.y - radius,
        maxY: data.y + radius,
        cx: data.x,
        cy: data.y,
        rSq: radius * radius
    };
});

function isPointOverAirport(x, y) {
    for (let i = 0; i < airportBounds.length; i++) {
        const b = airportBounds[i];
        if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) {
            const dx = x - b.cx;
            const dy = y - b.cy;
            if (dx * dx + dy * dy <= b.rSq) {
                return true;
            }
        }
    }
    return false;
}

// ATASOFT: rough ETA to a destination airport, from current position/speed.
// Straight-line distance (no route/STAR modeling - we don't have that data),
// so it's an estimate, same spirit as the existing "N/A -> click to set"
// manual airport tagging. Returns null when it can't be computed (unknown
// airport, or too slow/stationary for a meaningful estimate).
function computeEtaText(posX, posY, arrivalIcao, speedKts) {
    const b = airportBounds.find(a => a.code === arrivalIcao);
    if (!b || !(speedKts >= 20)) return null;
    const distNM = Math.hypot(posX - b.cx, posY - b.cy) / NM_TO_UNITS;
    if (distNM < 1) return 'Landing';
    const minutesOut = Math.round((distNM / speedKts) * 60);
    if (minutesOut > 480) return null; // implausibly far off to bother showing
    const eta = new Date(Date.now() + minutesOut * 60000);
    const etaClock = eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${etaClock}z (~${minutesOut}m)`;
}

// ATASOFT: straight-line route-completion bar (dep -> current position -> arr)
// for the aircraft panel. Same honesty rule as computeEtaText above: this
// project has no real route/STAR geometry, so it's a straight-line distance
// ratio, not "percent of the filed route flown" - and it returns '' (nothing
// rendered, box stays collapsed) whenever either airport isn't in this
// station's own airportBounds table, rather than guess.
function buildRouteProgressHTML(posX, posY, departureIcao, arrivalIcao, speedKts) {
    const dep = airportBounds.find(a => a.code === departureIcao);
    const arr = airportBounds.find(a => a.code === arrivalIcao);
    if (!dep || !arr || posX === null || posY === null) return '';

    const totalNM = Math.hypot(arr.cx - dep.cx, arr.cy - dep.cy) / NM_TO_UNITS;
    if (totalNM < 1) return ''; // same airport, or too close to mean anything

    const flownNM = Math.hypot(posX - dep.cx, posY - dep.cy) / NM_TO_UNITS;
    const remainingNM = Math.hypot(arr.cx - posX, arr.cy - posY) / NM_TO_UNITS;
    const pct = Math.max(0, Math.min(100, (flownNM / totalNM) * 100)).toFixed(1);

    let minutesOut = null;
    let etaClock = '';
    let remainingFrag = remainingNM < 1 ? '<1 nm' : `${Math.round(remainingNM)} nm`;
    if (speedKts >= 20) {
        minutesOut = Math.round((remainingNM / speedKts) * 60);
        if (remainingNM < 1) remainingFrag += ' &middot; landing';
        else if (minutesOut <= 480) remainingFrag += ` &middot; in ${minutesOut}m`;
        if (minutesOut <= 480) {
            const eta = new Date(Date.now() + minutesOut * 60000);
            etaClock = eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        }
    }
    const flownFrag = flownNM < 1 ? '<1 nm' : `${Math.round(flownNM)} nm`;

    // ATASOFT v6.1.6: the airport names sit above the bar and the ETA is the
    // first line under it. The marker is one plain UTF-8 aircraft glyph in a
    // single accent colour - no emoji styling, no second colour.
    const markerPct = Math.min(98, Math.max(2, parseFloat(pct))).toFixed(1);
    const depName = airportNameOf(departureIcao) || departureIcao;
    const arrName = airportNameOf(arrivalIcao) || arrivalIcao;
    const etaFrag = etaClock
        ? `ETA <b>${etaClock}z</b>${minutesOut !== null ? ` &middot; ${minutesOut} min` : ''}`
        : 'ETA &mdash;';

    return `
        <div class="route-progress-head" title="${departureIcao} → ${arrivalIcao}">
            <span class="route-progress-airport">${departureIcao}<b>${depName}</b></span>
            <span class="route-progress-head-arrow" aria-hidden="true">✈</span>
            <span class="route-progress-airport is-arrival">${arrivalIcao}<b>${arrName}</b></span>
        </div>
        <div class="route-progress-track" title="${departureIcao} → ${arrivalIcao} · straight-line progress, ${pct}% flown">
            <div class="route-progress-fill" style="width:${pct}%"></div>
            <div class="route-progress-plane" style="left:${markerPct}%">
                <span class="route-progress-plane-glyph" role="img" aria-label="aircraft position on the route">✈︎</span>
            </div>
        </div>
        <div class="route-progress-meta">
            <span class="route-progress-eta">${etaFrag}</span>
            <span class="route-progress-flown">${flownFrag} flown</span>
            <span class="route-progress-remain">${remainingFrag}</span>
        </div>`;
}

// Client-side altitude tracking for climb/descend vertical movement indicators
const previousAltitude = new Map();
const verticalStateMap = new Map();

//svg
let fixSize = 9; // Settings -> Suggested: 90
const inFlightSVG = `<svg  id="plane-icon" xmlns="http://www.w3.org/2000/svg"  width="24"  height="24"  viewBox="0 0 24 24"  fill="none"  stroke="currentColor"  stroke-width="2"  stroke-linecap="round"  stroke-linejoin="round"  class="icon icon-tabler icons-tabler-outline icon-tabler-plane"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2 -7h-4l-2 2h-3l2 -4l-2 -4h3l2 2h4l-2 -7h3z" /></svg>`;
const onGroundSVG = `<svg  id="plane-icon" xmlns="http://www.w3.org/2000/svg"  width="24"  height="24"  viewBox="0 0 24 24"  fill="none"  stroke="currentColor"  stroke-width="2"  stroke-linecap="round"  stroke-linejoin="round"  class="icon icon-tabler icons-tabler-outline icon-tabler-plane-inflight"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M15 11.085h5a2 2 0 1 1 0 4h-15l-3 -6h3l2 2h3l-2 -7h3l4 7z" /><path d="M3 21h18" /></svg>`;
const fixSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${fixSize}" height="${fixSize}" fill="white" class="bi bi-triangle" viewBox="0 0 16 16"><path d="M7.938 2.016A.13.13 0 0 1 8.002 2a.13.13 0 0 1 .063.016.15.15 0 0 1 .054.057l6.857 11.667c.036.06.035.124.002.183a.2.2 0 0 1-.054.06.1.1 0 0 1-.066.017H1.146a.1.1 0 0 1-.066-.017.2.2 0 0 1-.054-.06.18.18 0 0 1 .002-.183L7.884 2.073a.15.15 0 0 1 .054-.057m1.044-.45a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767z"/></svg>`;
const vortacSVG = `<svg fill="#ffffffff" width="${fixSize}" height="${fixSize}" viewBox="0 0 32 32" id="Layer_1" data-name="Layer 1" xmlns="http://www.w3.org/2000/svg"><defs><style>.cls-1 {fill: none;}</style></defs><circle cx="16" cy="14" r="2"/><path d="M29.8682,10.5039l-4-7a.9992.9992,0,0,0-1.3828-.3613L19.7231,6H12.2769L7.5146,3.1426a.9992.9992,0,0,0-1.3828.3613l-4,7a1,1,0,0,0,.3536,1.3535l4.7758,2.8657L11,21.2656V27a1,1,0,0,0,1,1h8a1,1,0,0,0,1-1V21.2656l3.7388-6.5425,4.7758-2.8657A1,1,0,0,0,29.8682,10.5039ZM18.8484,21H13.1516L8.5757,12.9922,11.4287,8h9.1426l2.853,4.9922Z" transform="translate(0 0)"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32" transform="translate(32 32) rotate(-180)"/></svg>`;
const vordmeSVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg" width="${fixSize}" height="${fixSize}" viewBox="0 0 185.20833 158.75" version="1.1" id="svg1" xml:space="preserve"><defs id="defs1"></defs><g id="layer1" transform="translate(-5.9005295,-54.13221)"><g id="g1" transform="matrix(6.6145833,0,0,6.6145833,-7.3286368,27.673878)" style="fill:none;fill-opacity:1;stroke:#000000;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"><circle cx="16" cy="16" r="2" id="circle1" style="fill:#ffffff;fill-opacity:1;stroke:none;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"/><path class="cls-1" d="M 30,6 A 2.0023,2.0023 0 0 0 28,4 H 4 A 2.0023,2.0023 0 0 0 2,6 v 20 a 2.0023,2.0023 0 0 0 2,2 h 24 a 2.0023,2.0023 0 0 0 2,-2 z M 28,12.9258 22.9636,6 H 28 Z M 27.7637,16 20.491,26 H 11.509 L 4.2363,16 11.509,6 h 8.982 z M 9.0364,6 4,12.9248 V 6 Z M 4,19.0752 9.0364,26 H 4 Z M 22.9636,26 28.001,19.0737 28,26 Z" id="path1" style="fill:#ffffff;fill-opacity:1;stroke:none;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"/></g></g></svg>`;

//websocket localhost port
const PORT = 4000;

let zuluTime = false;
let isDraggingLabel = { bool: false, label: null, group: null, start: { x: 0, y: 0 } };
let isDraggingGroundLabel = { bool: false, label: null, group: null, start: { x: 0, y: 0 } };
let isDraggingOverlay = false;
let currentZoom = 1;
// ATASOFT: the scope has a floor and a ceiling. The wheel can never shrink the
// fitted, whole-map view (the first viewBox is the maximum extent), and it can
// never zoom closer than a 0.1-nautical-mile window. That gives the web radar
// a 10x closer view than the old one-NM limit, enough to read a runway/apron
// without letting the controller get lost in empty pixels at an absurd
// magnification. Both limits are applied to the viewBox, not to a wheel
// counter, so a programmatic fit or a resize cannot leave the scope outside
// them either. The native Windows scope has its own range floor and is not
// governed by this web constant.
const MAP_MAX_ZOOM_IN_NM = 0.1;
const MAP_MAX_ZOOM_IN_WIDTH = MAP_MAX_ZOOM_IN_NM * NM_TO_UNITS;

function mapZoomWidthBounds(initialWidth) {
    const fitted = Number(initialWidth);
    if (!Number.isFinite(fitted) || fitted <= 0) return null;
    return {
        min: Math.min(fitted, MAP_MAX_ZOOM_IN_WIDTH),
        max: fitted,
    };
}

function clampMapViewBoxWidth(width, initialWidth) {
    const bounds = mapZoomWidthBounds(initialWidth);
    if (!bounds || !Number.isFinite(width)) return width;
    return Math.min(bounds.max, Math.max(bounds.min, width));
}

let groundCurrentZoom = 0.04;
// ATASOFT: the data block's size, in SCREEN PIXELS.
// It used to be a map-unit figure, which is why the same setting rendered at
// under 7 px on a narrow window and at 20+ px on a wide one - the scope SVG is
// scaled to the panel, so map units are not a unit of legibility - and why a
// zoom step used to change it at all. A tag is now measured in the pixels it is
// actually read at: this number IS the on-screen size, the Settings field shows
// it x10, and the world-unit value the SVG needs is just
// labelFontSize / (screen pixels per map unit), recomputed whenever the label is
// drawn. Same size on every screen, at every zoom level.
// The band is clamped because a stored setting can still hold a number from the
// old map-unit scheme (startup wrote the current value into the Settings field
// on every load, and that field persists, so a stored figure is not necessarily
// a choice).
const LABEL_PX_MIN = 9;
const LABEL_PX_MAX = 16;
const LABEL_PX_DEFAULT = 12;
const LABEL_BADGE_W_PX = 26;
const LABEL_BADGE_H_PX = 17;
// Airline-logo URLs that failed to load, with when. Setting href on every data
// cycle and every zoom step made the browser re-request a dead image dozens of
// times a second; instead a failure is remembered and retried only after a
// minute, because these are hotlinked and a 403 is usually transient (the
// airline's own file sitting behind a rate limit) rather than a dead link.
const failedLogoUrls = new Map();
const LOGO_RETRY_MS = 60000;
// Screen-pixel gap between the bottom of the airline badge and the top of the
// callsign it sits above.
const LABEL_BADGE_GAP_PX = 2;
// Height of a data block's first line above its baseline, in em: the badge above
// the callsign is lifted by this so it clears the text.
const LABEL_CALLSIGN_ASCENT_EM = 0.78;
// Where the block sits relative to its aircraft, in screen pixels: how far to
// the right of it the text starts, and how far down the first line's baseline
// sits. Both fixed, so the block keeps its place at every zoom level.
const LABEL_OFFSET_PX = 10;
// ...and how much clear air to leave past the class's own half wingspan on top
// of that, in the same screen pixels. A symbol is ~15 px across, so the flat
// 10 px floor alone would put a block's text almost on the symbol's wing tip.
const LABEL_CLEARANCE_PX = 6;
const LABEL_DROP_PX = 4;
// ATASOFT: automatic data-block deconfliction - a block that would print
// through another one steps vertically by its own height until it clears it,
// and never further than DECONFLICT_MAX_OFFSET_PX from its own aircraft (a tag
// belongs to ONE target: pushed without a limit, a busy column walked a block off
// its own field and onto another one). The search, the step, the margin and that
// cap live in src/labelDeconflict.js; see deconflictAircraftLabels() below for
// how the scope applies the answer.
// ATASOFT: how wide the scope may be, in nautical miles, before an aircraft ON
// THE GROUND stops getting its data block - i.e. you have to be within this many
// NM of what you are looking at for ground traffic to show its callsign. 0 turns
// the gate off (ground blocks at every zoom).
// This used to be a threshold on `currentZoom`, the factor the wheel
// accumulates (0.5 = "2x in from the fitted view"). A factor is the wrong
// measure for this: the fitted view is 40 NM across at a station like IRFD, so
// "2x in" still meant a 20 NM wide scope with every parked aircraft's block
// drawn on it - the "looking from high up, the ground blocks clutter the scope"
// report. A span in NM means the same thing on every station (a tower field's
// fitted view and a centre's are nothing like each other), it is what the
// controller actually reads off the range rings, and it cannot go stale the way
// a factor read off one gesture can when the view changes without a wheel step
// (the fitted view being applied at load, a station or chart switch).
// 5 NM is the depth the block used to come back at before this build (upstream's
// 0.0965 gate, ~3.9 NM), which is the behaviour that was asked for: blocks on
// the apron when you are working the ground, none when you are looking at the
// whole area. Tunable in Settings (Ground Labels Within).
const LABEL_GROUND_SHOW_NM_DEFAULT = 5;
let labelGroundShowNm = LABEL_GROUND_SHOW_NM_DEFAULT;
// Every value this build has shipped as its own default (in the old map-unit
// scheme and in the pixel scheme). Startup persisted them by itself, so a stored
// value equal to one of these is not a choice and is ignored.
const LEGACY_DEFAULT_LABEL_FONT_SIZES = [10, 14, 18];
let labelFontSize = 12;
let groundLabelFontSize = 12;

// ATASOFT: screen pixels per map unit, as the scope is rendered right now - the
// scope SVG is scaled to the panel, so this changes with the window and with
// every zoom step, and it is exactly what a fixed-pixel size has to be divided
// by. The ground view has its own SVG and its own diagram scale.
// ATASOFT: it returns NaN when the scope has no measurable scale at all - a
// collapsed side panel (the map container is width 0 while the strips are open),
// or the SVG not being laid out yet. Sizing a label from a guess in that state
// bakes a wrong size into it: "12 / 1" is 12 map units, which on the way back
// from a collapsed panel is a data block 20x its proper size, and the airline
// logo with it. NaN is that signal - callers must skip the update and leave the
// label as it was rather than place it wrongly.
function radarPxPerUnit() {
    const svg = document.getElementById('map-svg');
    const ctm = svg && svg.getScreenCTM();
    const a = ctm && ctm.a;
    return a > 0 && Number.isFinite(a) ? a : NaN;
}

function groundPxPerUnit() {
    const svg = document.querySelector('#ground-map-svg');
    const ctm = svg && svg.getScreenCTM();
    const a = ctm && ctm.a;
    return a > 0 && Number.isFinite(a) ? a : NaN;
}

// A size the user just typed: held inside the band, so the block can never be
// made illegible or absurd from the Settings field.
function clampLabelPx(px) {
    if (!Number.isFinite(px)) return LABEL_PX_DEFAULT;
    return Math.min(LABEL_PX_MAX, Math.max(LABEL_PX_MIN, px));
}

// A size read back from storage: it may be a leftover of the old map-unit scheme
// (where the same box could hold "25" meaning 25 map units, i.e. a 40 px tag), so
// anything outside the band falls back to the default instead of to the nearest
// edge - the point is that a legacy figure cannot produce a huge block.
function sanitizeStoredLabelPx(px) {
    if (!Number.isFinite(px)) return LABEL_PX_DEFAULT;
    if (px < LABEL_PX_MIN || px > LABEL_PX_MAX) return LABEL_PX_DEFAULT;
    return px;
}

// ATASOFT: the ground-block depth limit (Settings: Ground Labels Within) - how
// many NM across the scope may be before on-ground aircraft lose their data
// block. 0 is legitimate and means "no limit", so only a negative or absurd
// value falls back to the default, and a figure above the widest view a scope
// can show (a few hundred NM) is capped rather than stored.
const LABEL_GROUND_SHOW_NM_MAX = 500;
function sanitizeGroundShowNm(nm) {
    if (!Number.isFinite(nm)) return LABEL_GROUND_SHOW_NM_DEFAULT;
    if (nm < 0 || nm > LABEL_GROUND_SHOW_NM_MAX) return LABEL_GROUND_SHOW_NM_DEFAULT;
    return nm;
}

// ATASOFT: which side of its own symbol a data block sits on, decided per
// aircraft from where the block would actually land on screen: to the right of
// the symbol by default, flipped to the left when it would run off the
// right-hand edge of the scope (a block for an aircraft near the edge would
// otherwise be half cut off). The answer is stored on the label
// (dataset.anchor). Upstream kept the side in one module-level `textAlign`
// shared by the WHOLE scope, so one block flipping over flipped every block
// drawn after it - and a block drawn on the "end" side extends leftwards from
// its anchor point, i.e. straight across its own symbol.
// `preferred` is the side deconflictAircraftLabels() asked for (a block that
// would print through its neighbour can be moved to the other side of its own
// symbol instead of being walked far down the scope). The edge rule still wins:
// a block that does not fit on the preferred side goes to the one it fits on, so
// a tag can never be pushed off the scope by its preference.
function chooseLabelAnchor(label, screenX, blockWidthPx, offsetPx, preferred) {
    const svg = label && label.ownerSVGElement;
    const width = (svg && svg.clientWidth) || 0;
    if (!width) return preferred === 'end' ? 'end' : 'start';
    const fitsStart = screenX + offsetPx + blockWidthPx <= width - 4;
    const fitsEnd = screenX - offsetPx - blockWidthPx >= 4;
    if (preferred === 'end') return fitsEnd ? 'end' : 'start';
    if (preferred === 'start') return fitsStart ? 'start' : 'end';
    return screenX + offsetPx + blockWidthPx > width - 4 ? 'end' : 'start';
}
let aircraftData = {};
let groundAircraftHidden = false;
let defaultLabelOffset = 5;
// ATASOFT 9.1.3: the clean concrete/asphalt radar chart is drawn on the scope.
// GROUND toggles the split ground view (src/groundView.js) with the layout
// overlay; the chart itself is always visible.
let groundViewVisible = true;
let start = { x: 0, y: 0 };
let curentAircraftId = null;
// ATASOFT: manual departure/arrival tags an ATC/pilot can set per aircraft
// (see openAirportPicker) when the real filed plan isn't available. Client
// side only, per browser tab; cleared once that aircraft leaves the feed.
let manualFlightPlanOverrides = {};
// ATASOFT: true while the map camera should keep re-centering on the
// selected aircraft every update (see updateAircraftLayer). Turned on when
// an aircraft is selected, off when deselected, its flight ends, or the
// user manually grabs the map to pan it themselves.
let followSelectedAircraft = false;
let isMeasuring = false;
let measuringline = null;
let textStart = null;
let textEnd = null;
// ATASOFT: fix names were the smallest lettering on the scope (8 units, plain
// white). 10 and a dark halo is the "slightly larger, easier to read" change -
// the label is the same object, it just reads over land/coastline now.
let fixFontSize = 10.4; // Settings -> Suggested: 104
// ATASOFT: persisted display settings. Loaded here (before anything reads
// them) and applied back into the Settings inputs by applyPersistedSettings()
// at the end of initAtasoftRadarAids(), so a reload keeps the controller's
// chosen font sizes / toggles instead of resetting to the defaults.
let settingsAirspaceBounds = true;
let settingsMinToolbar = true;
let settingsDrawFixes = true;
// ATASOFT: waypoint readability options. The symbol type has a colour, the
// label can be hidden, and the type tag is optional; all are persisted.
let fixColorMode = 'type';
let fixShowLabels = true;
let fixShowTypes = false;
try {
    const _lf = parseFloat(localStorage.getItem('atasoft_font_size'));
    // A stored value equal to one of the defaults this build has shipped is the
    // one applyPersistedSettings() writes on every startup (it fires a 'change' on
    // the Settings field), so it is not a user choice - only a different value
    // wins over the current default.
    if (Number.isFinite(_lf) && !LEGACY_DEFAULT_LABEL_FONT_SIZES.includes(_lf)) labelFontSize = _lf;
    labelFontSize = sanitizeStoredLabelPx(labelFontSize);
    const _glf = parseFloat(localStorage.getItem('atasoft_font_size_ground'));
    if (Number.isFinite(_glf)) groundLabelFontSize = sanitizeStoredLabelPx(_glf);
    const _ff = parseFloat(localStorage.getItem('atasoft_fix_font_size'));
    if (Number.isFinite(_ff)) fixFontSize = _ff;
    const _fs = parseFloat(localStorage.getItem('atasoft_fix_size'));
    if (Number.isFinite(_fs)) fixSize = _fs;
    const _ab = localStorage.getItem('atasoft_airspace_bounds');
    if (_ab !== null) settingsAirspaceBounds = _ab === 'true';
    const _mt = localStorage.getItem('atasoft_min_toolbar');
    if (_mt !== null) settingsMinToolbar = _mt === 'true';
    const _df = localStorage.getItem('atasoft_draw_fixes');
    if (_df !== null) settingsDrawFixes = _df === 'true';
    const _fcm = localStorage.getItem('atasoft_fix_color_mode');
    if (_fcm === 'type' || _fcm === 'classic' || _fcm === 'contrast') fixColorMode = _fcm;
    const _fsl = localStorage.getItem('atasoft_fix_show_labels');
    if (_fsl !== null) fixShowLabels = _fsl === 'true';
    const _fst = localStorage.getItem('atasoft_fix_show_types');
    if (_fst !== null) fixShowTypes = _fst === 'true';
    const _gsn = parseFloat(localStorage.getItem('atasoft_ground_show_nm'));
    if (Number.isFinite(_gsn)) labelGroundShowNm = sanitizeGroundShowNm(_gsn);
} catch (_) {}
let currentAtisCode = "Atis Error";
let measuringLineStart = null;
let textDistance = null;
let previousChartTransform = null;
let groundAircraftElements = {}; // Maps aircraft ID to <g> element
let target;
let currentStations = new Set();;
currentStations.add(airportSelector.value)

const aircraftTrails = {};
// ATASOFT v8.8.0: a separate faint 30-point track, independent of the normal
// trail mode. It reads the server-recorded trail from the feed, so it works
// even when the controller's own trail is Off or Selected-only.
let ghostTracksEnabled = false;
try {
    ghostTracksEnabled = localStorage.getItem('atasoft_ghost_track') === '1';
} catch (_) {}
// how many <line> segments have already been drawn for each aircraft's
// trail, so drawTrail() only has to append the newest segment instead of
// rebuilding the whole path every update (cheap even for very long flights).
const trailSegmentCounts = {};
// ATASOFT: the flight trail is no longer truncated - it now persists for the
// entire flight (takeoff to landing), as requested. This ceiling is only a
// safety net against unbounded memory growth if a tab is left open for an
// extreme, unrealistic amount of time (~16h+ of continuous polling); it will
// never be reached by a normal PTFS flight.
const maxTrailLength = 20000;

window.addEventListener('load', function () {
    fetchMapLayer(container);
    atisLetter(airportSelector.value);
});

// ---------------------------------------------------------------------------
// ATASOFT: scope alerts - the ATIS chime and the CTR airspace in/out chime.
//
// Three signals, all tied to the position the ONLINE ATC LIST reports for
// "My ATC24 Name" (Settings -> Operations) - the same source the board trusts
// for amendment rights, so a name that holds no position hears nothing:
//
//   ATIS      the letter of the airport being worked changed;
//   ENTER     an aircraft crossed into the airspace (CTR position only);
//   EXIT      one crossed out of it.
//
// Enter/exit are drawn on the scope as well as heard: a green ring for an entry
// and an amber one for an exit, for five seconds (the card's own lifetime), so
// a controller who looked away for the chime can still see who it was.
//
// The airspace is the sector the chart DRAWS around the selected airport
// (src/airspace.js reads those boundary lines), not a circle around the map
// point: a circle claimed the sea and other fields' sectors as "yours". The
// Settings radius is only a cap for rays that leave the sheet, and a field with
// no drawn boundary falls back to the circle. Everything here is cheap and
// cannot throw into the render: updateScopeAirspace() is called once per poll,
// not per frame.
// ---------------------------------------------------------------------------
let scopeAlertSettings = loadScopeAlertSettings();
const scopeAirspaceWatcher = createAirspaceWatcher();
// ATASOFT: how long a notification stays before it dismisses itself. Ten
// seconds, not five: a controller reads a card with the callsigns and the
// distance on it, and five seconds was gone before a strip could be checked.
// Hovering still pauses the countdown, and the X still closes it at once.
const SCOPE_TOAST_MS = 10000;
const scopeToasts = createScopeToasts(document.getElementById('scope-toasts'), { ttlMs: SCOPE_TOAST_MS });
// ATASOFT: a card behind the open aircraft panel was a card nobody read. The
// stack checks its corners on every card, on resize and whenever a panel opens
// or closes (a class change on the blocker), and sits in the free one.
attachToastPlacement(document.getElementById('scope-toasts'));
// ATASOFT: the record behind the "Sounds" panel - every tone that actually
// played, with the sentence that says what it meant (see src/soundLog.js). The
// chime listener is the single hook, so a new tone cannot be added without being
// written down here too, and the siren is logged where it is triggered.
const soundLog = createSoundLog();
// ATASOFT: the chat/queue module records every tone it plays in the same
// right-side sound log, so no sound is ever unexplained. It is a function, not
// a second store, because the panel must stay the only owner of the log.
window.__atasoftSoundLog = (kind, detail) => {
    try { soundLog.log(kind, detail); } catch (_) {}
};

// ATASOFT: every tone also leaves a CARD, not just a line in the Sounds panel.
// The traffic nudge ("dit dit") and the emergency siren used to play with no
// notification at all: a controller looking at a strip heard a noise, could not
// tell what it was about, and the card stack said nothing. Every sound the scope
// can make now shows what it meant - title, then the sentence with the
// callsigns, the distance and the clock position where there is one.
const SOUND_CARD_TITLES = {
    traffic: 'Traffic alert',
    siren: 'Emergency declared',
};

// The kinds whose own code already shows a richer card (grouped callsigns, the
// detection wording). A second card for the same event would just stack two
// notifications, so the generic one is skipped for these.
const SOUND_KINDS_WITH_OWN_CARD = new Set([
    'atis', 'enter', 'exit', 'emergency', 'claim',
    // The approach alerts build their own cards: they carry the runway, the
    // distance to the threshold and, for a handoff, the Tower frequency - a
    // generic "what does this tone mean" card on top of that would be noise.
    'cone', 'approach', 'handoff', 'landed',
    // A go-around has its own card with the reason and the callsign.
    'goaround',
    // ...and the loss of a position has nothing generic to say about it.
    'lost',
    // A traffic conflict has the one card that LIVES for as long as the conflict
    // does (see reconcileTrafficCards): the tone fires again every ten seconds
    // while the pair is still converging, and a fresh ten-second card for each
    // repeat would stack six cards for one conflict.
    'traffic',
    // A filed arrival carries the callsign, the route, the level and the filing
    // time on its own card (see updateFplAlerts) - the generic one would repeat
    // half of it and lose the rest.
    'fpl',
]);

function showSoundCard(kind, detail) {
    const title = SOUND_CARD_TITLES[kind];
    if (!title) return;
    scopeToasts.show({
        kind,
        title,
        detail: detail ? String(detail) : describeSound(kind),
    });
}

setChimeListener((kind, detail) => {
    soundLog.log(kind, detail);
    if (!SOUND_KINDS_WITH_OWN_CARD.has(kind)) showSoundCard(kind, detail);
});

/**
 * ATASOFT: one event is one TONE and one CARD - never one without the other.
 *
 * The reported case: a controller with Pop-up Notifications switched off heard
 * a chime, looked at the stack and found nothing - "the sound comes but there is
 * no notification, so you cannot tell what it was". The switches used to be
 * applied separately (card behind `toasts`, tone behind the chime row), so any
 * combination with the chime on and the cards off produced exactly that.
 *
 * Now the CARD is the caption of the tone: whenever an event's chime is played,
 * its card is shown as well, whatever the two switches say. They still mean
 * something - with both off the event is silent and invisible, and the chime
 * rows also gate the traffic nudge and the sound the scope makes - but a tone
 * can no longer arrive with nothing on screen to explain it.
 *
 * @param {string} kind    card kind ('in', 'out', 'atis', 'handoff', ...)
 * @param {string} title   the card's title line
 * @param {string} detail  the sentence: callsigns, distance, frequency
 * @param {boolean} chime  whether this event's tone is wanted
 * @param {string} [tone]  chime kind when it differs from the card kind
 *                         ('in' is drawn as a card but sounds as 'enter')
 * @returns {number|null}  the card id, or null when both were off
 */
function announceEvent(kind, title, detail, chime, tone = kind, options = {}) {
    const sound = !!chime;
    if (!scopeAlertSettings.toasts && !sound) return null;
    const id = scopeToasts.show({ kind, title, detail });
    if (sound) playScopeChime(tone, `${title}: ${detail}`);
    // Every card gets the robot voice by default. Airspace already has its
    // dedicated quieter announcement and ATIS reads the full report, so those
    // callers pass { spoken: false } and are not read twice.
    if (options.spoken !== false) announceNotice(kind, title, detail);
    return id;
}

// ATASOFT v8.8.0: one POST per detected go-around, fire-and-forget. The approach
// stage machine is untouched; a failed request only loses one statistic row.
const postedGoArounds = new Set();
function postGoAround(icao, runway, callsign, type) {
    try {
        const airport = String(icao || '').trim().toUpperCase();
        const rwy = String(runway || '').trim().toUpperCase();
        const call = String(callsign || '').trim().toUpperCase().slice(0, 16);
        if (!/^[A-Z]{4}$/.test(airport) || !/^[A-Z0-9]{1,4}$/.test(rwy) || !call) return;
        // A group can contain the same event only once, but this also absorbs a
        // duplicated poll without suppressing a real second go-around later.
        const bucket = Math.floor(Date.now() / 10000);
        const key = `${airport}|${rwy}|${call}|${bucket}`;
        if (postedGoArounds.has(key)) return;
        postedGoArounds.add(key);
        if (postedGoArounds.size > 160) {
            const oldest = postedGoArounds.values().next().value;
            postedGoArounds.delete(oldest);
        }
        const session = window.ATASOFT_SESSION;
        if (session && session.guest) return;
        const t = String(type || '').trim().toUpperCase().slice(0, 8);
        fetch(`${apiBase}/api/goarounds`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-ATASOFT-CSRF': window.ATASOFT_CSRF || '',
            },
            body: JSON.stringify({
                airport,
                runway: rwy,
                callsign: call,
                type: /^[A-Z0-9]{1,8}$/.test(t) ? t : '',
                ts: Math.floor(Date.now() / 1000),
            }),
        }).catch(() => { /* the statistic is best-effort */ });
    } catch (_) { /* a failed statistic must never break the alert */ }
}

// ---------------------------------------------------------------------------
// ATASOFT: THE TRAFFIC CARD STAYS UNTIL THE TRAFFIC ENDS.
//
// A traffic conflict is a condition, not an event: it lasts until the two
// aircraft are no longer converging. The card used to be a normal ten-second
// toast, so it described the first second of the conflict and then vanished
// while the pair was still closing - after that the tone every ten seconds was
// the only trace left, and a controller who glanced away had nothing to read.
//
// So the card is RECONCILED from the alert engine on every poll (the engine
// already keeps the active list - getActiveTrafficConflicts): one sticky card per
// conflicting pair, its distance and clock position updated live, and removed on
// the poll where the pair separates. The X still closes it; that closes it for
// the rest of that particular conflict (trafficCardsClosed), so it cannot come
// back a second later and it does not need the traffic to end to be honoured.
// ---------------------------------------------------------------------------
const trafficCards = new Map(); // pair key -> card id
const trafficCardsClosed = new Set(); // pair keys the controller closed by hand
// ATASOFT: an X on a traffic card means "I have seen this pair, stop telling
// me". The tone is the reminder FOR that card, so it goes quiet with it: the
// reported case was a closed card and a "dit dit" every ten seconds for the rest
// of a two-minute conflict, with nothing left on screen to explain it.
setTrafficNudgeGate((key) => trafficCardsClosed.has(key));

function reconcileTrafficCards() {
    try {
        const conflicts = getActiveTrafficConflicts();
        const active = new Set();
        for (const conflict of conflicts) {
            if (!conflict || !conflict.key) continue;
            active.add(conflict.key);
            if (trafficCardsClosed.has(conflict.key)) continue;
            const id = trafficCards.get(conflict.key);
            if (id === undefined) {
                const cardId = scopeToasts.show({
                    kind: 'traffic',
                    title: conflict.title,
                    detail: conflict.detail,
                    sticky: true,
                    onDismiss: () => trafficCardsClosed.add(conflict.key),
                });
                if (cardId !== null && cardId !== undefined) {
                    trafficCards.set(conflict.key, cardId);
                    // A conflict card is a notification too: read the pair and
                    // its distance, not just the periodic nudge tone.
                    let spokenCard = `${conflict.title}. ${conflict.detail}`;
                    for (const name of conflict.names || []) {
                        if (name) spokenCard = spokenCard.split(name).join(spokenCallsign(name));
                    }
                    announceTraffic(spokenCard, conflict.key);
                }
            } else {
                scopeToasts.update(id, { title: conflict.title, detail: conflict.detail });
            }
        }
        // The pair separated (or the alert list was reset): the card goes with it.
        for (const key of [...trafficCards.keys()]) {
            if (active.has(key)) continue;
            scopeToasts.dismiss(trafficCards.get(key));
            trafficCards.delete(key);
        }
        // ...and a closed card is forgotten once its conflict is over, so the
        // same pair conflicting again later is announced again.
        for (const key of [...trafficCardsClosed]) {
            if (!active.has(key)) trafficCardsClosed.delete(key);
        }
    } catch (error) {
        console.error('Traffic card error:', error);
    }
}
// ATASOFT: the Centre's separation instructions get the same sticky-card
// treatment as the emergency traffic conflicts: one card per pair, updated in
// place, closed by its X until the pair separates. The card names both aircraft
// and the exact command(s) - a warning without an instruction is not useful.
const centreAdviceCards = new Map();
const centreAdviceClosed = new Set();

function reconcileCentreAdviceCards() {
    try {
        const adviceList = getCentreAdviceSummaries();
        const active = new Set();
        for (const advice of adviceList) {
            if (!advice || !advice.key) continue;
            active.add(advice.key);
            if (centreAdviceClosed.has(advice.key)) continue;
            const id = centreAdviceCards.get(advice.key);
            if (id === undefined) {
                const cardId = scopeToasts.show({
                    kind: 'traffic',
                    title: advice.title,
                    detail: advice.detail,
                    sticky: true,
                    onDismiss: () => centreAdviceClosed.add(advice.key),
                });
                if (cardId !== null && cardId !== undefined) {
                    centreAdviceCards.set(advice.key, cardId);
                    // Every new advice card is spoken; the Notifications ->
                    // Traffic row is the switch for the whole category.
                    announceTraffic(advice.text, advice.key);
                }
            } else {
                scopeToasts.update(id, { title: advice.title, detail: advice.detail });
            }
        }
        for (const key of [...centreAdviceCards.keys()]) {
            if (active.has(key)) continue;
            scopeToasts.dismiss(centreAdviceCards.get(key));
            centreAdviceCards.delete(key);
        }
        for (const key of [...centreAdviceClosed]) {
            if (!active.has(key)) centreAdviceClosed.delete(key);
        }
    } catch (error) {
        console.error('Centre advice card error:', error);
    }
}

// ATASOFT: airspace.js holds the geometry but not the airport table, so the
// lookup is handed to it once instead of a second copy of GroundOffsets.
setAirspaceMapPointResolver((icao) => GroundOffsets[String(icao || '').toUpperCase()] || null);
const scopeMarks = new Map(); // callsign -> { kind: 'in' | 'out', until: epoch ms }
// How long an entry/exit stays ringed on the scope. Five seconds, deliberately
// shorter than the ten-second card: the ring is a pointer to "that one, just
// now", not a lingering annotation on an aircraft the controller has already
// seen (asked for explicitly - the ring itself stays at five seconds).
const SCOPE_MARK_MS = 5000;
const SCOPE_MARK_RADIUS_PX = 20; // screen radius of the ring, independent of zoom
// ATIS changes when a controller publishes an update, not every second. A
// five-second poll keeps the letter current without spending one PHP worker
// per radar tab per second on a value that rarely moves.
const SCOPE_ATIS_POLL_MS = 5000;
// The same full-list endpoint the /atis board polls. Both now share the
// five-second cache, so their requests collapse into one upstream read.
const SCOPE_ATIS_LIST_PATH = 'atis-list.php?max_age=5';
let atisInstantPollInFlight = false;
let atisWatchField = '';
let atisRequestSeq = 0;

// Browsers keep an AudioContext suspended until the page has been touched, so
// the first chime would be silent. Both listeners are one-shot.
['pointerdown', 'keydown'].forEach((event) => {
    window.addEventListener(event, unlockScopeAudio, { once: true });
});

/**
 * Every position this controller holds over one FIELD (from the ATC list).
 *
 * "Over the field" deliberately includes the centre station that publishes its
 * airspace: the online list puts a big CTR under a "CC" code (IZCC, IPCC,
 * ISCC ...), not under the field's own code, so a lookup by field code alone
 * found nothing and every scope alert stayed silent - the reported "an aircraft
 * left ITKO and nothing happened". See positionsHeldForField().
 */
function scopeAtcName() {
    const nameEl = document.getElementById('atasoft-atc-name');
    return nameEl ? String(nameEl.value || '').trim() : '';
}

function scopePositionsAt(airport) {
    const name = scopeAtcName();
    if (!name) return [];
    // Roster first, then Settings -> My Position, then the documented CTR
    // assumption (see resolveScopePositions). The roster wins so a listed
    // controller is never scoped by a stale setting; the fallbacks exist so a
    // name the list has not caught up with still gets its alerts instead of a
    // silent scope - the reported "left ITKO, nothing happened" case.
    return resolveScopePositions(
        positionsHeldForField(atcData, name, airport),
        scopeAlertSettings.atcPosition,
        name,
    );
}

/** The position this controller holds at the selected airport, or ''. */
function scopeMyPosition() {
    const held = scopePositionsAt(airportSelector ? airportSelector.value : '');
    return held.length ? held[0] : '';
}

/**
 * The positions this controller is ON DUTY for at a field - his own, plus the
 * tower/ground jobs nobody else has taken at that field.
 *
 * A centre controller owns the field when Tower and Ground are unstaffed; that
 * is what makes "ITKO CTR is online, Tower is not" mean the surface advisories
 * (holding point, vacated runway) reach him instead of nobody. See
 * dutyPositionsFor() for the rules, and note that an unread roster (`atcData`
 * still empty) proves nothing about who is online, so nothing is absorbed then.
 *
 * @returns {{ positions: string[], acting: string[] }}
 */
function scopeRosterKnown() {
    return Array.isArray(atcData)
        && atcData.length > 0
        && atcRosterLoadedAt > 0
        && Date.now() - atcRosterLoadedAt <= ATC_ROSTER_STALE_MS;
}

function scopeDutyAt(airport) {
    const field = String(airport || '').trim().toUpperCase();
    const held = field ? scopePositionsAt(field) : [];
    // An empty/stale roster cannot prove that Tower or Ground is offline, so
    // no job is absorbed from it. scopeRosterKnown() also gates the handoff
    // cards: "advise contact Tower" must never be said while the roster is
    // unknown, because that is exactly the case that sent a CTR to a closed
    // Tower frequency.
    const staffed = field && scopeRosterKnown() ? staffedPositionsAt(atcData, field) : null;
    return dutyPositionsFor(held, staffed);
}

// The positions that actually own a piece of airspace, and therefore get the
// in/out traffic alerts. GND/DEL have no airspace of their own; TWR and APP do
// (the field's sector on the chart), so silencing them was the reason a tower
// controller saw nothing when an aircraft left his field.
const AIRSPACE_POSITIONS = new Set(['TWR', 'APP', 'CTR']);

function scopeHoldsAirspace() {
    return scopePositionsAt(airportSelector ? airportSelector.value : '')
        .some(position => AIRSPACE_POSITIONS.has(position));
}

// One "why is nothing sounding" card per name+field, so a controller who has not
// typed his name (or who is not on the list at this field) learns it instead of
// staring at a silent scope.
const scopeNoPositionNotices = new Set();

// One coverage card per name + field + covered-position set. It is re-armed
// when the coverage ends, so a Tower that goes offline again later is announced
// again instead of being hidden by the first card.
let lastCoverageSignature = '';

/**
 * Tell the controller which offline position he is covering. The duty set is
 * already what the handoff and approach cards act on; this is the one sentence
 * that explains why a CTR is suddenly reading landing and taxi calls, or why a
 * TWR is being told a vacated runway is his. The card and the robot voice come
 * from the same announceEvent() path as every other scope alert.
 */
function announceDutyCoverage(station, duty) {
    const field = String(station || '').trim().toUpperCase();
    const acting = Array.isArray(duty && duty.acting)
        ? duty.acting.map(position => String(position || '').toUpperCase()).filter(Boolean)
        : [];
    if (!field || !acting.length) {
        lastCoverageSignature = '';
        return;
    }
    const name = scopeAtcName().toLowerCase();
    if (!name) return;
    const sorted = [...new Set(acting)].sort();
    const signature = `${name}|${field}|${sorted.join(',')}`;
    if (signature === lastCoverageSignature) return;

    const hasTower = sorted.includes('TWR');
    const hasApproach = sorted.includes('APP');
    const hasGround = sorted.includes('GND');
    let title = '';
    let detail = '';
    if (hasTower && hasApproach && hasGround) {
        title = `Tower, Approach and Ground offline - you have the field - ${field}`;
        detail = `${field}: Tower, Approach and Ground are offline. Keep the finals, clear the landing and taxi the traffic after it vacates.`;
    } else if (hasTower && hasApproach) {
        title = `Tower and Approach offline - finals and landing are yours - ${field}`;
        detail = `${field}: Tower and Approach are offline. Keep the finals and clear the landing.`;
    } else if (hasTower && hasGround) {
        title = `Tower and Ground offline - you have the field - ${field}`;
        detail = `${field}: Tower and Ground are offline. Keep the arrivals, clear the landing and taxi the traffic after it vacates.`;
    } else if (hasTower) {
        // Approach is staffed: only the landing is this controller's job. Do
        // not tell a CTR to work finals somebody else is already working.
        title = `Tower offline - landing is yours - ${field}`;
        detail = `${field}: Tower is offline. Clear the landing; Approach is staffed.`;
    } else if (hasGround) {
        title = `Ground offline - taxi is yours - ${field}`;
        detail = `${field}: Ground is offline. Taxi the landing traffic after it vacates the runway.`;
    } else if (hasApproach) {
        title = `Approach offline - finals are yours - ${field}`;
        detail = `${field}: Approach is offline. Keep the arrivals and the finals.`;
    } else {
        return;
    }
    const cardId = announceEvent('handoff', title, detail, scopeAlertSettings.airspaceChime, 'handoff');
    // If both cards and sound are off there is nothing to remember: enabling
    // them later should still produce the warning instead of being suppressed
    // by a signature from a silent poll.
    if (cardId !== null && cardId !== undefined) lastCoverageSignature = signature;
}

/**
 * One poll of airspace membership. Called from fetchData() with the same
 * aircraft map the scope was just drawn from, so a mark and its chime always
 * describe the picture on screen.
 */
function updateScopeAirspace(data) {
    try {
        const now = Date.now();
        for (const [id, mark] of scopeMarks) {
            if (mark.until <= now || !data || !data[id]) scopeMarks.delete(id);
        }

        const station = airportSelector ? airportSelector.value : '';
        const point = GroundOffsets[station];
        const holdsAirspace = scopeHoldsAirspace();
        // ATASOFT: the worked airspace is the sector the chart draws around this
        // field (see src/airspace.js). The Settings radius is only a cap for rays
        // that run off the sheet; an airport with no drawn boundary falls back to
        // the plain circle.
        // Drawn for the field on screen whoever is working it (it is the chart's
        // own sector, not a claim); the ALERTS below need a controlling position.
        const zone = point
            ? (getAirspaceZone(document.getElementById('map-svg'), station, scopeAlertSettings.radiusNM * NM_TO_UNITS)
                || circleZone(point.x, point.y, scopeAlertSettings.radiusNM * NM_TO_UNITS))
            : null;
        renderScopeAirspaceZone(zone, station);
        // ATASOFT: that same sector is the area the traffic alerts belong to
        // (see setTrafficArea in src/emergency.js). A converging pair outside
        // the controller's airspace is somebody else's problem: it must not
        // raise a card or a tone here. The zone test is the drawn boundary, so
        // it matches the airspace the in/out alerts use; a controller holding a
        // tower/approach/centre position is the one who owns it.
        setTrafficArea(point && holdsAirspace && zone
            ? { station, contains: (x, y) => zoneContains(zone, x, y) }
            : null);
        // The watcher runs while EITHER the cards or the chime are wanted: a
        // controller who muted the sounds still wants to see who crossed, and
        // the marks are the cheapest half of this feature.
        const watchAirspace = holdsAirspace
            && (scopeAlertSettings.toasts || scopeAlertSettings.airspaceChime);
        scopeAirspaceWatcher.setActive(watchAirspace);

        // One card per name+field so the controller always knows WHICH position
        // the scope is alerting for: no name at all, or a name the online list
        // does not carry at this field (then the Settings position / the CTR
        // assumption is used - and the card says so instead of leaving the
        // scope's behaviour unexplained).
        if (scopeAlertSettings.toasts && point) {
            const name = scopeAtcName();
            const rosterHeld = name ? positionsHeldForField(atcData, name, station) : [];
            const noticeKey = `${name}|${station}`;
            if (!name) {
                if (!scopeNoPositionNotices.has(noticeKey)) {
                    scopeNoPositionNotices.add(noticeKey);
                    scopeToasts.show({
                        kind: 'info',
                        title: `Airspace alerts are off for ${station}`,
                        detail: 'Set Settings -> Operations -> "My ATC24 Name" to the name that holds the position here.',
                    });
                    announceNotice('surface', `Airspace alerts are off for ${station}`, 'Set Settings, Operations, My ATC24 Name to the name that holds the position here.');
                }
            } else if (!rosterHeld.length && !scopeNoPositionNotices.has(noticeKey)) {
                const used = String(scopeAlertSettings.atcPosition || SCOPE_ASSUMED_POSITION).toUpperCase();
                scopeNoPositionNotices.add(noticeKey);
                scopeToasts.show({
                    kind: 'info',
                    title: `Alerts on for ${station} as ${used}`,
                    detail: `"${name}" is not on the online ATC list for ${station}, so the open field is treated as yours as ${used}. Change it with Settings -> My Position.`
                        + (AIRSPACE_POSITIONS.has(used) ? '' : ' Entry/exit chimes need a TWR, APP or CTR position.'),
                });
                announceNotice('surface', `Alerts on for ${station} as ${used}`, `The open field is treated as yours as ${used}.`);
            }
        }

        if (watchAirspace && point) {
            const transitions = scopeAirspaceWatcher.update(data, {
                cx: point.x,
                cy: point.y,
                radiusUnits: scopeAlertSettings.radiusNM * NM_TO_UNITS,
                zone,
                // Identity of the shape being tested. The first poll of a page - or
                // the one before the chart has loaded - can still be the circle, and
                // the next the drawn sector; the watcher re-seeds silently when this
                // changes, so a guess being replaced by the real sector is not
                // reported as a dozen aircraft leaving at once.
                key: `${station}|${zone && zone.chartDerived ? 'chart' : 'circle'}|${zone && Array.isArray(zone.points) ? zone.points.length : Math.round((zone && zone.radius) || 0)}`,
                // The polygon test: inside the DRAWN sector, not inside a circle.
                contains: zone ? (x, y) => zoneContains(zone, x, y) : undefined,
            });
            // ATASOFT: an aircraft that is already in an emergency is not an
            // ordinary arrival. Its entry gets a red flashing card, a heavier
            // red EM ring and the urgent klaxon INSTEAD of the green entry
            // card and chime - and none of that is controlled by the two
            // alert switches: an emergency is not a preference.
            const split = splitEmergencyEntries(transitions.entered, isAircraftInEmergency);
            const emergencyEntries = split.emergencies;
            const routineEntries = split.routine;

            for (const id of transitions.entered) {
                const kind = emergencyEntries.includes(id) ? 'emergency' : 'in';
                scopeMarks.set(id, { kind, until: now + SCOPE_MARK_MS });
            }
            for (const id of transitions.exited) scopeMarks.set(id, { kind: 'out', until: now + SCOPE_MARK_MS });

            // One card and one chime per batch, not per aircraft: an arrival
            // wave must not turn into a wall of cards or a burst of tones.
            if (routineEntries.length) {
                // Card + tone as one event (see announceEvent): the entry card
                // also appears when only the chime is switched on, because a
                // tone nobody can attribute is worse than no tone at all.
                const entered = summariseCallsigns(scopeCallsignsFor(data, routineEntries));
                announceEvent(
                    'in',
                    `Airspace entry - ${station}`,
                    `${entered} entered ${station} airspace`,
                    scopeAlertSettings.airspaceChime,
                    'enter',
                    { spoken: false },
                );
                // The same call, quieter than ATIS/queue/online (see voice.js).
                announceAirspace(`${entered} entered ${station} airspace.`, `entry:${station}:${routineEntries.join(',')}`);
            }
            if (emergencyEntries.length) {
                announceEvent(
                    'emergency',
                    `EMERGENCY entry - ${station}`,
                    `${summariseCallsigns(scopeCallsignsFor(data, emergencyEntries))} in emergency entered ${station} airspace`,
                    true,
                );
            }
            if (transitions.exited.length) {
                // ATASOFT: the card also says WHERE the aircraft goes and on
                // which frequency - an exit is only half the information a
                // controller needs (see outboundContactsFor).
                const contacts = outboundContactsFor(data, transitions.exited, station);
                announceEvent(
                    'out',
                    `Airspace exit - ${station}`,
                    contacts
                        .map(group => group.contact
                            ? `${summariseCallsigns(group.callsigns)} - contact ${group.contact}`
                            : summariseCallsigns(group.callsigns))
                        .join('\n'),
                    scopeAlertSettings.airspaceChime,
                    'exit',
                    { spoken: false },
                );
                announceAirspace(`Airspace exit ${station}. ${contacts.map(group => group.contact
                    ? `${summariseCallsigns(group.callsigns)} contact ${group.contact}`
                    : summariseCallsigns(group.callsigns)).join('. ')}`, `exit:${station}:${transitions.exited.join(',')}`);
            }
        }

        renderScopeMarks(data);
    } catch (error) {
        console.error('Scope alert error:', error);
    }
}

/**
 * The callsigns a controller reads for these aircraft, for the alert cards.
 *
 * The feed key is the IN-GAME name ("Oantas-8946"); the flight the strip and
 * the tag are about is the FILED callsign in flightPlan.callsign ("QFA-2376").
 * A card naming the game handle makes a controller match the alert against the
 * wrong aircraft, so the filed callsign wins whenever there is one and the feed
 * key is only the fallback for an aircraft with no plan in the feed.
 */
function scopeCallsignsFor(data, ids) {
    const list = Array.isArray(ids) ? ids : [];
    return list.map((id) => {
        const info = data ? data[id] : null;
        const plan = info && info.flightPlan;
        const filed = plan && typeof plan.callsign === 'string' ? plan.callsign.trim() : '';
        return filed || String(id);
    });
}

// ---------------------------------------------------------------------------
// ATASOFT: the ARRIVAL alerts - ILS cone, established, handoff to Tower and
// touchdown (see src/approachAlerts.js for the stage machine and the reasons a
// departure or an overflight is not announced as an arrival).
//
// Who gets them: an APP or CTR controller working this field is the one who
// hands arrivals over, so he hears the cone, the localizer capture and the
// handoff. A TWR controller gets the touchdown card for his own runway and is
// never told to hand an aircraft to himself.
//
// The geometry is the chart's own approach line (src/approachLine.js) - the same
// line the green ILS cone and centreline are drawn from, so the card can never
// describe a different line than the one on the scope.
// ---------------------------------------------------------------------------
const APPROACH_HANDOFF_POSITIONS = new Set(['APP', 'CTR']);
const APPROACH_WATCH_POSITIONS = new Set(['TWR', 'APP', 'CTR']);
const GO_AROUND_POSITIONS = new Set(['TWR', 'APP', 'CTR']);
const approachWatcher = createApproachWatcher();
let approachLineCache = { key: '', lines: [] };
let approachStation = '';

/** The drawn approach lines of the open field, rebuilt only when the field does. */
function approachLinesForStation(station) {
    const info = station ? airportInfo[station] : null;
    const runways = info && Array.isArray(info.runways) ? info.runways : [];
    const key = `${station}|${runways.join(',')}`;
    if (approachLineCache.key === key) return approachLineCache.lines;
    const lines = [];
    for (const rwy of runways) {
        // One source of truth: the same lookup the cone, the centreline and the
        // route builder use (main.js: getRunwayAidGeometry).
        const line = approachLines.getApproachLine(station, rwy);
        if (!line) continue;
        lines.push({ key: line.key, icao: station, rwy, inbound: line.inbound, line });
    }
    approachLineCache = { key, lines };
    return lines;
}

/**
 * A published frequency of the field (TWR/GND/CTR), as "118.100", or ''.
 * Ground is worked over Tower when the field publishes no GND: the GND lookup
 * returns the Tower value with " (via TWR)" so a handoff card cannot read as a
 * Ground frequency that does not exist. When Tower is missing too, the GND
 * lookup falls back to the Centre frequency and marks it " (via CTR)".
 */
function frequencyFor(station, position) {
    const info = airportInfo[station];
    const published = (role) => {
        const freq = info && info.frequency ? Number(info.frequency[role]) : NaN;
        return Number.isFinite(freq) && freq > 0 ? freq : NaN;
    };
    const direct = published(position);
    if (Number.isFinite(direct)) return direct.toFixed(3);
    if (position === 'GND') {
        const tower = published('TWR');
        if (Number.isFinite(tower)) return `${tower.toFixed(3)} (via TWR)`;
        const centre = published('CTR');
        if (Number.isFinite(centre)) return `${centre.toFixed(3)} (via CTR)`;
    }
    return '';
}

/** The published Tower frequency, as "118.100", or '' when this field has none. */
function towerFrequencyFor(station) {
    return frequencyFor(station, 'TWR');
}

// ---------------------------------------------------------------------------
// ATASOFT: WHO TO HAND AN AIRCRAFT TO when it leaves this airspace.
//
// An exit card used to say only "left ITKO airspace" - the controller then had
// to work out which neighbour the aircraft was now in and dig the frequency out
// of the charts by hand. Both halves of that already exist in the page: every
// field's sector is the polygon src/airspace.js builds from the drawn boundary
// lines, and the published frequencies are in AirportInfo. So an exit now names
// the field whose airspace the aircraft has just entered and the frequency to
// hand it to ("IBTH Control 128.600").
//
// The picking rules live in pickOutboundField() (src/scopeAlerts.js, pure and
// tested): the field it just left and fields the SAME station works are never
// named - a crossing between two fields of one controller is not a handoff.
// ---------------------------------------------------------------------------
const outboundFieldCache = new Map();

/**
 * Every field the map draws, as { code, x, y, contains(x, y), edgeDistance(x, y) },
 * cached per cap. The zones themselves are cached in airspace.js; this only
 * saves rebuilding the closures once per poll. A scope whose chart has not
 * finished loading has no zones at all, and that result is deliberately NOT
 * cached (every later exit would then be frequency-less for the rest of the
 * session).
 */
function outboundFieldChoices(capUnits) {
    const key = String(Math.round(capUnits));
    if (outboundFieldCache.has(key)) return outboundFieldCache.get(key);
    const svg = document.getElementById('map-svg');
    const list = Object.keys(GroundOffsets)
        // Only an airspace somebody actually publishes a position for is a
        // handoff target. A UNICOM field (a station the airport records do not
        // contain at all) has no controller to hand anything to, so the card
        // names the next real sector instead of a tower nobody answers.
        .filter(code => airportInfo[stationGroupFor(code)])
        .map((code) => {
            const point = GroundOffsets[code];
            const zone = svg ? getAirspaceZone(svg, code, capUnits) : null;
            return {
                code,
                x: point.x,
                y: point.y,
                contains: zone ? (x, y) => zoneContains(zone, x, y) : null,
                edgeDistance: zone ? (x, y) => zoneEdgeDistance(zone, x, y) : null,
            };
        });
    if (list.some(field => field.contains)) outboundFieldCache.set(key, list);
    return list;
}

/** The station that works a field: the chart's own field -> station table. */
function stationGroupFor(icao) {
    const code = String(icao || '').toUpperCase();
    return stationMap.get(code) || code;
}

/** The label the rest of the UI uses for a field ("Perth"), or its code. */
function fieldLabelFor(icao) {
    const code = String(icao || '').toUpperCase();
    const info = airportInfo[code];
    const name = info && typeof info.name === 'string' ? info.name.trim() : '';
    return name || code;
}

/**
 * The field a filed plan names, as a code this build knows, or ''.
 *
 * The network's own filed feed stores the identifier ("IRFD"), while the
 * documented Discord form and older plans use the PTFS name ("Greater
 * Rockford"), so both forms are accepted: the identifier table first, then the
 * long and short names, then the same names with every space and punctuation
 * mark stripped ("Greater  Rockford", "greater-rockford" and "GREATERROCKFORD"
 * are one airport - the reported "an IRFD-bound aircraft kept alerting at
 * IPPH" was a destination the strict lookup could not resolve, so the plan
 * was kept as "no evidence" at every airport instead of being dropped at all
 * but one). '' means "this build has no such airport", which callers
 * must read as "no evidence", never as "and therefore it is not coming here".
 */
let filedAirportIndex = null;
function stripAirportLabel(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function filedAirportCode(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const upper = text.toUpperCase();
    if (airportInfo[upper]) return upper;
    if (!filedAirportIndex) {
        filedAirportIndex = new Map();
        for (const code of Object.keys(airportInfo)) {
            const info = airportInfo[code];
            for (const label of [info && info.fullName, info && info.name]) {
                const key = String(label || '').trim().toUpperCase();
                if (key && !filedAirportIndex.has(key)) filedAirportIndex.set(key, code);
                const stripped = stripAirportLabel(label);
                if (stripped && !filedAirportIndex.has(stripped)) filedAirportIndex.set(stripped, code);
            }
        }
    }
    return filedAirportIndex.get(upper) || filedAirportIndex.get(stripAirportLabel(text)) || '';
}

/**
 * "Saint Barthélemy Control 128.600" - the contact to hand an aircraft to, or
 * the field's own label when nothing is published.
 *
 * The frequency is looked up on the STATION that works the field, not on the
 * field itself: an aircraft leaving for Lukla is handed to Perth Control, which
 * is what the chart's own field -> station table says works that airspace (the
 * field publishes only a tower frequency of its own). Control first - the
 * airspace is the centre's job - and a field's own tower only when the station
 * publishes no centre frequency at all.
 */
function contactForField(icao) {
    const code = String(icao || '').toUpperCase();
    if (!code) return '';
    const station = stationGroupFor(code);
    const control = frequencyFor(station, 'CTR');
    if (control) return `${fieldLabelFor(station)} Control ${control}`;
    const tower = frequencyFor(code, 'TWR');
    if (tower) return `${fieldLabelFor(code)} Tower ${tower}`;
    return fieldLabelFor(code);
}

/**
 * The callsigns that just left, grouped by the contact they are going to.
 * Returns [{ contact, callsigns }]; `contact` is '' when no neighbour could be
 * named (an aircraft out over open water), and that group reads exactly as the
 * card always did.
 */
function outboundContactsFor(data, ids, station) {
    const list = Array.isArray(ids) ? ids : [];
    // The range the alerts already watch, never narrower than 30 NM: a
    // neighbour named from further away than the sector itself would be a
    // guess, not a handoff.
    const limitUnits = Math.max(Number(scopeAlertSettings.radiusNM) || 0, 30) * NM_TO_UNITS;
    const fields = outboundFieldChoices(limitUnits);
    const groups = new Map();

    for (const id of list) {
        const info = data ? data[id] : null;
        const callsign = scopeCallsignsFor(data, [id])[0] || String(id);
        const position = info && info.position;
        let contact = '';
        if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
            const target = pickOutboundField({
                x: position.x / 100,
                y: position.y / 100,
                ownField: station,
                heading: info.heading === null || info.heading === undefined ? NaN : Number(info.heading),
                fields,
                limitUnits,
                // Two fields the same station works (IPPH and ILKL) are one
                // controller's airspace: crossing between them is not a handoff.
                groupOf: stationGroupFor,
            });
            if (target) contact = contactForField(target.code);
        }
        if (!groups.has(contact)) groups.set(contact, []);
        groups.get(contact).push(callsign);
    }

    return [...groups].map(([contact, callsigns]) => ({ contact, callsigns }));
}

/** One card for one stage on one runway, however many aircraft reached it. */
function approachCardTitle(group, duty) {
    const base = `${group.icao} ${group.rwy}`;
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    if (group.kind === 'cone') return `ILS cone - ${base}`;
    if (group.kind === 'approach') return `Established - ${base}`;
    if (group.kind === 'handoff') {
        return acting.includes('TWR')
            ? `Tower offline - landing - ${base}`
            : `Handoff to Tower - ${base}`;
    }
    return `Touchdown - ${base}`;
}

/**
 * The sentence on the card. English, in the words a controller would use on
 * frequency - the same wording the guide documents, so the scope and the manual
 * cannot drift apart.
 */
function describeApproachGroup(group, duty) {
    const tower = towerFrequencyFor(group.icao);
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const towerOffline = acting.includes('TWR');
    const groundOffline = acting.includes('GND');
    const shown = group.items.slice(0, 3).map((item) => {
        const callsign = item.callsign || item.id;
        const nm = `${Math.max(0, Number(item.alongNM) || 0).toFixed(1)} NM`;
        if (group.kind === 'cone') return `${callsign} entering the ${group.rwy} localizer, ${nm} final`;
        if (group.kind === 'approach') {
            return towerOffline
                ? `${callsign} established on the ${group.rwy} approach, ${nm} - Tower is offline, expect to land`
                : `${callsign} established on the ${group.rwy} approach, ${nm} - expect Tower handoff soon`;
        }
        if (group.kind === 'handoff') {
            return towerOffline
                ? `${callsign} on last approach, ${nm} - Tower is offline, ${groundOffline ? 'landing and taxi are yours' : 'the landing is yours'}`
                : `${callsign} on last approach, ${nm} - advise contact Tower${tower ? ` ${tower}` : ''}`;
        }
        return `${callsign} landing ${group.rwy}${groundOffline ? ' - Ground is offline, the taxi is yours' : ''}`;
    });
    const extra = group.items.length - shown.length;
    return shown.join(' \u00b7 ') + (extra > 0 ? ` \u00b7 +${extra} more` : '');
}

/**
 * One poll of the arrival alerts. Called with the same aircraft map the scope was
 * drawn from, right after the airspace alerts, so a card and the picture agree.
 */
function updateApproachAlerts(data) {
    try {
        const station = airportSelector ? String(airportSelector.value || '') : '';
        if (station !== approachStation) {
            // A different field is a different set of finals: re-arm quietly so
            // the traffic already on final there is not announced as a wave.
            approachStation = station;
            approachWatcher.reset();
        }
        const duty = station ? scopeDutyAt(station) : { positions: [], acting: [] };
        const positions = duty.positions;
        // Explain the extra work taken on before the first arrival calls: a CTR
        // covering an offline Tower/Ground, or a TWR covering Ground.
        announceDutyCoverage(station, duty);
        const canWatch = positions.some(position => APPROACH_WATCH_POSITIONS.has(position));
        const wanted = scopeAlertSettings.toasts || scopeAlertSettings.airspaceChime;
        approachWatcher.setActive(!!station && canWatch && wanted);
        if (!station || !canWatch || !wanted || !data) return;

        const lines = approachLinesForStation(station);
        // Only the aircraft actually arriving here: a plan that names another
        // field of this build is somebody else's arrival, however close to our
        // final it happens to fly. Aircraft without a resolvable plan are kept
        // (see arrivalsForFields - "no plan" is not evidence).
        const arrivals = arrivalsForFields(data, lines.map(entry => entry.icao), filedAirportCode);
        const events = approachWatcher.update(arrivals, lines);
        const handsOff = positions.some(position => APPROACH_HANDOFF_POSITIONS.has(position));

        const groups = new Map();
        const collect = (kind, list) => {
            if (!list || !list.length) return;
            // Never name a Tower/Ground frequency from an unread or stale
            // roster. The coverage card fires once the roster is fresh again;
            // a wrong "contact Tower" is worse than a delayed handoff card.
            if (kind === 'handoff' && !scopeRosterKnown()) return;
            // A TWR position only hears the touchdown on its own runway.
            if (kind !== 'landed' && !handsOff) return;
            for (const event of list) {
                const key = `${kind}|${event.icao} ${event.rwy}`;
                if (!groups.has(key)) groups.set(key, { kind, icao: event.icao, rwy: event.rwy, items: [] });
                groups.get(key).items.push(event);
            }
        };
        collect('cone', events.cone);
        collect('approach', events.established);
        collect('handoff', events.handoff);
        collect('landed', events.landed);

        for (const group of groups.values()) {
            const callsigns = scopeCallsignsFor(data, group.items.map(item => item.id));
            group.items.forEach((item, index) => { item.callsign = callsigns[index] || item.id; });
            const title = approachCardTitle(group, duty);
            const detail = describeApproachGroup(group, duty);
            announceEvent(group.kind, title, detail, scopeAlertSettings.airspaceChime);
            if (group.kind === 'handoff') {
                pushHandoffPanel(buildHandoffRows('approach', group.items, group.icao, duty, airportInfo[group.icao], Date.now()));
            }
        }

        // A go-around is not a normal arrival stage: it must reach TWR, APP and
        // CTR even when the Centre Mode route is off (a TWR has no route). The
        // reason is attached here from the live runway occupancy, or from the
        // route advisory when one exists, so the card and the voice say WHY.
        const goArounds = Array.isArray(events.goAround) ? events.goAround : [];
        if (goArounds.length && positions.some(position => GO_AROUND_POSITIONS.has(position))) {
            const occupancy = getRunwayOccupancy();
            const grouped = new Map();
            for (const event of goArounds) {
                const key = `${event.icao}|${event.rwy}`;
                if (!grouped.has(key)) grouped.set(key, { icao: event.icao, rwy: event.rwy, items: [] });
                grouped.get(key).items.push(event);
            }
            for (const group of grouped.values()) {
                const callsigns = scopeCallsignsFor(data, group.items.map(item => item.id));
                const reasons = group.items.map((item, index) => {
                    let reason = '';
                    try {
                        const briefing = getArrivalBriefing(item.id);
                        if (briefing && briefing.goAround) reason = briefing.goAround;
                    } catch (_) { /* the occupancy fallback below is enough */ }
                    if (!reason) {
                        const occ = occupancy.find(row => row.icao === item.icao
                            && row.rwy === item.rwy
                            && (row.ids || []).some(id => id !== item.id));
                        const others = occ ? occ.ids.filter(id => id !== item.id) : [];
                        reason = others.length
                            ? `RWY ${item.rwy} occupied by ${scopeCallsignsFor(data, others).join(', ')}`
                            : `climbed away from the ${item.rwy} final`;
                    }
                    return `${callsigns[index] || item.id} going around RWY ${item.rwy} - ${reason}`;
                });
                announceEvent(
                    'goaround',
                    `GO AROUND - ${group.icao} ${group.rwy}`,
                    reasons.join(' \u00b7 '),
                    scopeAlertSettings.airspaceChime,
                    'handoff',
                );
                group.items.forEach((item, index) => {
                    const info = data && data[item.id];
                    const plan = info && info.flightPlan;
                    postGoAround(
                        group.icao,
                        group.rwy,
                        callsigns[index] || item.id,
                        (plan && (plan.aircraft || plan.type)) || (info && info.aircraftType) || '',
                    );
                });
            }
        }
    } catch (error) {
        console.error('Approach alert error:', error);
    }
}

// ---------------------------------------------------------------------------
// ATASOFT: the SURFACE handoffs (see src/handoffAlerts.js).
//
// Which one is yours depends on the positions on duty at this field (see
// scopeDutyAt - a CTR covering an unstaffed Tower/Ground is on duty for those
// too):
//   GND - an aircraft that was taxiing has STOPPED at the holding point next to
//         the runway: tell the pilot to contact Tower;
//   TWR - an aircraft that landed has LEFT THE RUNWAY: contact Ground; and one
//         that departed has climbed through 1500 ft: contact Centre.
// APP/CTR are never told to hand an aircraft to themselves, and a visitor's tab
// (no position) stays silent. When the job is one the controller is COVERING
// because the position is offline, the card says so instead of naming a
// frequency nobody answers ("Tower is offline, the departure is yours").
// ---------------------------------------------------------------------------
const handoffWatcher = createHandoffWatcher();
let handoffStation = '';
// B9: the panel keeps the last few handoffs with sector / from / to, so the
// controller can see who handed what to whom after the toast has faded.
const handoffPanelRows = [];
const escapeHandoffText = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));
function renderHandoffPanel() {
    if (typeof document === 'undefined' || !document.body) return;
    let panel = document.getElementById('handoff-panel');
    if (!handoffPanelRows.length) {
        if (panel) panel.style.display = 'none';
        return;
    }
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'handoff-panel';
        panel.className = 'handoff-panel';
        document.body.appendChild(panel);
        panel.addEventListener('click', (event) => {
            if (event.target && event.target.id === 'handoff-panel-clear') {
                handoffPanelRows.length = 0;
                renderHandoffPanel();
            }
        });
    }
    panel.style.display = 'block';
    panel.innerHTML = `<div class="handoff-panel-head"><span>HANDOFF PANEL</span><button id="handoff-panel-clear" type="button">Clear</button></div>
        <table class="handoff-panel-table"><thead><tr><th>Aircraft</th><th>Sector</th><th>From</th><th>To</th></tr></thead><tbody>${
        handoffPanelRows.map(row => `<tr title="${escapeHandoffText(row.reason)}${row.runway ? ` RWY ${escapeHandoffText(row.runway)}` : ''}"><td>${escapeHandoffText(row.callsign)}</td><td>${escapeHandoffText(row.sector)}</td><td>${escapeHandoffText(row.from)}</td><td>${escapeHandoffText(row.to)}</td></tr>`).join('')
    }</tbody></table>`;
}
function pushHandoffPanel(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    for (const row of rows) handoffPanelRows.unshift(row);
    handoffPanelRows.length = Math.min(handoffPanelRows.length, 8);
    renderHandoffPanel();
}

function handoffCardTitle(kind, station, duty) {
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const positions = duty && Array.isArray(duty.positions) ? duty.positions : [];
    if (kind === 'tower') {
        if (acting.includes('TWR')) return `Tower offline - departure - ${station}`;
        if (positions.includes('TWR')) return `Departure ready - ${station}`;
        return `Handoff to Tower - ${station}`;
    }
    if (kind === 'ground') {
        return acting.includes('GND')
            ? `Ground offline - taxi - ${station}`
            : `Handoff to Ground - ${station}`;
    }
    return `Handoff to Centre - ${station}`;
}

/** The sentence on the card, English, with the published frequency when known. */
function describeHandoffGroup(kind, items, station, duty) {
    const target = kind === 'tower' ? 'TWR' : (kind === 'ground' ? 'GND' : 'CTR');
    const freq = frequencyFor(station, target);
    const acting = duty && Array.isArray(duty.acting) ? duty.acting : [];
    const shown = items.slice(0, 3).map((item) => {
        const callsign = item.callsign || item.id;
        const tower = freq ? ` ${freq}` : '';
        if (kind === 'tower') {
            const nm = Number(item.distanceNM);
            const where = Number.isFinite(nm) ? ` (${nm.toFixed(1)} NM from the threshold)` : '';
            const ownsTower = duty && Array.isArray(duty.positions) && duty.positions.includes('TWR');
            const action = acting.includes('TWR')
                ? 'Tower is offline, the departure is yours'
                : (ownsTower ? 'departure is ready for Tower' : `advise contact Tower${tower}`);
            return `${callsign} stopped at the ${item.rwy} holding point${where} - ${action}`;
        }
        if (kind === 'ground') {
            const action = acting.includes('GND')
                ? 'Ground is offline, the taxi is yours'
                : `advise contact Ground${tower}`;
            return `${callsign} vacated ${item.rwy} - ${action}`;
        }
        const altitude = Number(item.altitude);
        const level = Number.isFinite(altitude) ? ` through ${Math.round(altitude).toLocaleString('en-US')} ft` : '';
        return `${callsign} airborne${level} - advise contact Centre${tower}`;
    });
    const extra = items.length - shown.length;
    return shown.join(' \u00b7 ') + (extra > 0 ? ` \u00b7 +${extra} more` : '');
}

// C11: wind / runway change. Watches the field wind (same resolver as the
// top bar) and the published ATIS runways; only chart runways are candidates.
const runwayChangeWatcher = createRunwayChangeWatcher();
const shiftTracker = createShiftTracker({ startedAt: Date.now() });
function updateRunwayChangeAlert(data) {
    try {
        const station = airportSelector ? String(airportSelector.value || '').toUpperCase() : '';
        if (!station) return;
        const wind = getAirportWind(station);
        let atis = null;
        try {
            const published = getPublishedAtisFor(station);
            atis = published ? (parsePublishedAtis(published) || published) : null;
        } catch (_) { /* no ATIS is fine: the wind still decides */ }
        const queue = Object.entries(data || {})
            .filter(([, ac]) => ac && ac.position)
            .map(([id, ac]) => ({ id, position: ac.position, alt: ac.altitude ?? 0 }));
        const event = runwayChangeWatcher.update({
            airport: station,
            wind: wind ? { dir: wind.dir, spd: wind.spd } : null,
            airportInfoEntry: airportInfo[station],
            thresholds: RunwayThresholds,
            atis,
            queue,
        });
        if (!event || !event.text) return;
        window.__atasoftRunwayChange = event;
        announceNotice('surface', 'RUNWAY CHANGE', event.text);
        shiftTracker.recordEvent({ type: 'RUNWAY', title: event.text });
    } catch (error) {
        console.error('Runway change alert error:', error);
    }
}

// C12: density flow. A busy runway holds departures and other traffic until
// arrivals have landed, then clears departures before sending others in.
let lastDensityFlowBusy = false;
function updateDensityFlowAlert(data) {
    try {
        const station = airportSelector ? String(airportSelector.value || '').toUpperCase() : '';
        if (!station) return;
        const info = airportInfo[station];
        let atis = null;
        try {
            const published = getPublishedAtisFor(station);
            atis = published ? (parsePublishedAtis(published) || published) : null;
        } catch (_) { /* ATIS is optional */ }
        const chartRunways = info && Array.isArray(info.runways) ? info.runways : [];
        const runways = atis && Array.isArray(atis.dep) && atis.dep.length
            ? atis.dep.slice(0, 2)
            : chartRunways.slice(0, 1);
        if (!runways.length) return;
        const aircraft = Object.entries(data || {})
            .filter(([, ac]) => ac && (ac.callsign || ac.position))
            .map(([id, ac]) => {
                const ground = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
                return {
                    id, callsign: ac.callsign || id,
                    phase: ground ? 'departure' : 'arrival',
                    state: ground ? 'ground' : 'air',
                    emergency: ac.emergency === true || String(ac.squawk || '') === '7700',
                };
            });
        const plan = planDensityFlow({ aircraft, runways });
        window.__atasoftDensityFlow = plan;
        if (plan.busy && !lastDensityFlowBusy) {
            announceNotice('surface', 'FLOW CONTROL', plan.summary);
            shiftTracker.recordEvent({ type: 'FLOW', title: plan.summary });
        }
        lastDensityFlowBusy = plan.busy;
    } catch (error) {
        console.error('Density flow error:', error);
    }
}

/** One poll of the surface handoffs, from the same snapshot the scope drew. */
function updateHandoffAlerts(data) {
    try {
        const station = airportSelector ? String(airportSelector.value || '') : '';
        if (station !== handoffStation) {
            // A different field is different runways and taxiways: re-arm quietly
            // so nothing at the new field is announced as a fresh stop/vacating.
            handoffStation = station;
            handoffWatcher.reset();
        }
        // ON DUTY, not just held: a CTR covering an unstaffed Tower/Ground is
        // the controller who clears the taxi and the departure (scopeDutyAt).
        const duty = station ? scopeDutyAt(station) : { positions: [], acting: [] };
        const positions = duty.positions;
        announceDutyCoverage(station, duty);
        const isGround = positions.includes('GND');
        const isTower = positions.includes('TWR');
        const actsTower = duty.acting.includes('TWR');
        const actsGround = duty.acting.includes('GND');
        // A centre/approach controller already owns the departure - the
        // "contact Centre" card would be telling him to call himself.
        const ownsCentre = positions.includes('CTR') || positions.includes('APP');
        const holdsSurface = isGround || isTower;
        const wanted = scopeAlertSettings.toasts || scopeAlertSettings.airspaceChime;
        handoffWatcher.setActive(!!station && holdsSurface && wanted);
        if (!station || !holdsSurface || !wanted || !data) return;
        if (!scopeRosterKnown()) return;

        const events = handoffWatcher.update(data, approachLinesForStation(station));
        const groups = [];
        // The holding point is Ground's cue to hand off to Tower - and the cue a
        // controller covering Tower needs that a departure is waiting.
        if ((isGround || actsTower) && events.tower.length) groups.push(['tower', events.tower]);
        // The vacated runway is Tower's cue to hand off to Ground - and a
        // covered-Ground controller's cue that the taxi is his.
        if ((isTower || actsGround) && events.ground.length) groups.push(['ground', events.ground]);
        if (isTower && !ownsCentre && events.centre.length) groups.push(['centre', events.centre]);

        for (const [kind, items] of groups) {
            const callsigns = scopeCallsignsFor(data, items.map(item => item.id));
            items.forEach((item, index) => { item.callsign = callsigns[index] || item.id; });
            const title = handoffCardTitle(kind, station, duty);
            const detail = describeHandoffGroup(kind, items, station, duty);
            // The 'handoff' card kind, because that is what it is - the title
            // and the sentence name the frequency it goes to.
            announceEvent('handoff', title, detail, scopeAlertSettings.airspaceChime);
            pushHandoffPanel(buildHandoffRows(kind, items, station, duty, airportInfo[station], Date.now()));
        }
    } catch (error) {
        console.error('Handoff alert error:', error);
    }
}

// ---------------------------------------------------------------------------
// ATASOFT: a plan filed to the airport you are working - or out of it
// (src/fplAlerts.js).
//
// WHO GETS IT: a controller holding CTR, TWR or GND at a field this scope is
// working - the arrival is coming to HIS airport, the departure is leaving it,
// so both strips are his. An APP controller gets the aircraft on the final
// instead (updateApproachAlerts), and a visitor (no name / no position) gets
// nothing.
//
// The trigger is the filed lists themselves (airport-flights.php type=arr and
// type=dep), not the live feed: a pilot files while still parked at the other
// end, so this is the only way the destination controller hears about a
// departure toward his field - and the only way its own controller hears about
// one leaving it. The first snapshot of a field is absorbed silently - opening
// an airport must not announce the plans already on its board.
//
// SCOPING: entries are read from the per-field lists this scope already polls,
// and entryMatchesField() drops any entry whose own endpoint resolves to a
// DIFFERENT known field - a mixed-upstream list must never put an IRFD strip
// on an IPPH controller's scope. Two watchers (arr + dep) so a circuit flight
// (out of and into the same field) is one strip per direction, not one
// identity swallowing the other.
// ---------------------------------------------------------------------------
const fplWatcher = createFplWatcher();
const fplDepWatcher = createFplWatcher();

// ---------------------------------------------------------------------------
// ATASOFT: the filed route drawn ahead of the aircraft that filed it.
//
// A controller sees where each flight is going: a thin line from the symbol
// through the filed fixes still AHEAD of it to the arrival field, with the
// next waypoint named - the pilot's own fixes in filed order, nothing
// invented (see src/routePreview.js). One instance for the session; the
// cursor per aircraft survives poll to poll so a flown waypoint never jumps
// back ahead. Settings -> Filed Route Preview toggles it (on by default);
// the aircraft panel names the same next waypoint with its distance.
// ---------------------------------------------------------------------------
const routePreviewFixIndex = new Map();
for (const fix of Array.isArray(fixes) ? fixes : []) {
    const id = String((fix && fix.identifier) || '').trim().toUpperCase();
    if (id && !routePreviewFixIndex.has(id)) routePreviewFixIndex.set(id, fix);
}
const routePreview = createRoutePreview();
const routeDeviationWatcher = createRouteDeviationWatcher();
const routeDeviatedIds = new Set();
let routePreviewEnabled = true;
try {
    const stored = window.localStorage.getItem('atasoft_route_preview');
    if (stored !== null) routePreviewEnabled = stored === 'true';
} catch (_) {}
function routePreviewDeps() {
    return { fixIndex: routePreviewFixIndex, airportInfo, airportPoints: GroundOffsets };
}
function renderRoutePreview(data) {
    const previews = routePreview.update(data, routePreviewDeps());
    // B10: deviation is evaluated even when the filed-route line is hidden.
    const deviation = routeDeviationWatcher.update(previews, Date.now());
    routeDeviatedIds.clear();
    for (const id of deviation.deviated.keys()) routeDeviatedIds.add(id);
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('route-preview-layer');
    if (!routePreviewEnabled) {
        if (layer) layer.innerHTML = '';
        return;
    }
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'route-preview-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    const u = getWorldUnitsPerPixel();
    if (!previews.size) {
        layer.innerHTML = '';
        return;
    }
    let html = '';
    for (const item of previews.values()) {
        const d = item.points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('');
        html += `<path d="${d}" fill="none" stroke="rgba(127,216,255,0.5)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="5 4"/>`;
        const tip = item.points[item.points.length > 1 ? 1 : 0];
        const nm = Number.isFinite(item.nextNm) ? ` ${item.nextNm.toFixed(1)}NM` : '';
        html += `<text x="${(tip.x + 4 * u).toFixed(2)}" y="${(tip.y - 4 * u).toFixed(2)}" fill="#7fd8ff" font-size="${(8 * u).toFixed(2)}" stroke-width="${(2 * u).toFixed(2)}" text-anchor="start">${item.nextFix}${nm}</text>`;
    }
    layer.innerHTML = html;
}

/**
 * The fields whose filed arrivals belong to this controller, and the signature
 * that makes a change of them re-seed the watcher quietly.
 */
function fplWatchFields() {
    const fields = [];
    const held = [];
    for (const raw of currentStations) {
        const field = String(raw || '').trim().toUpperCase();
        if (!field || !airportInfo[field] || fields.includes(field)) continue;
        const mine = scopePositionsAt(field)
            .map(position => String(position || '').toUpperCase())
            .filter(position => FPL_ALERT_POSITIONS.has(position));
        if (!mine.length) continue;
        fields.push(field);
        for (const position of mine) held.push(`${field}:${position}`);
    }
    held.sort();
    return { fields, signature: `${fields.join(',')}|${held.join(',')}` };
}

/** One poll of the filed arrival AND departure alerts, from the airport-flights cache. */
function updateFplAlerts() {
    try {
        const watch = fplWatchFields();
        const arrEntries = [];
        const depEntries = [];
        // A field whose list has not been fetched yet says nothing about what was
        // already filed, so the run stays in the watcher's seeding state instead
        // of announcing a whole board one poll later.
        let complete = watch.fields.length > 0;
        for (const field of watch.fields) {
            const arrSnapshot = filedListFor('arr', field);
            const depSnapshot = filedListFor('dep', field);
            if (!arrSnapshot || !depSnapshot) {
                complete = false;
                continue;
            }
            for (const plan of arrSnapshot.list) {
                const entry = { field, plan };
                if (entryMatchesField(entry, 'arr', filedAirportCode)) arrEntries.push(entry);
            }
            for (const plan of depSnapshot.list) {
                const entry = { field, plan };
                if (entryMatchesField(entry, 'dep', filedAirportCode)) depEntries.push(entry);
            }
        }

        const freshArr = fplWatcher.update(arrEntries, { signature: `arr|${watch.signature}`, complete });
        const freshDep = fplDepWatcher.update(depEntries, { signature: `dep|${watch.signature}`, complete });
        if (!freshArr.length && !freshDep.length) return;
        if (!scopeAlertSettings.toasts && !scopeAlertSettings.airspaceChime) return;

        // One card per field per direction, however many plans landed in the same
        // poll: a quiet evening files one at a time, a wave should not fill the stack.
        const announce = (fresh, kind, titleFor, summarise) => {
            const byField = new Map();
            for (const item of fresh) {
                if (!byField.has(item.field)) byField.set(item.field, []);
                byField.get(item.field).push(item.plan);
            }
            for (const [field, plans] of byField) {
                announceEvent(kind, titleFor(field), summarise(plans), scopeAlertSettings.airspaceChime);
            }
        };
        announce(freshArr, 'fpl', (field) => `New arrival filed - ${field}`, summariseFiledArrivals);
        announce(freshDep, 'fpl', (field) => `New departure filed - ${field}`, summariseFiledDepartures);
    } catch (error) {
        console.error('FPL alert error:', error);
    }
}

/**
 * Draws the selected field's airspace: the chart's own sector, closed into a
 * polygon (src/airspace.js). It is the drawing the chart already shows, not a
 * claim about who is working it, so it is drawn regardless of position - the
 * ALERTS remain CTR-only (see updateScopeAirspace).
 *
 * The circle of the first version claimed a boundary the chart does not have,
 * which is exactly what made the scope look like "everywhere is airspace";
 * this outline sits on the drawn boundary lines instead. Only rebuilt when the
 * shape actually changes - it is static geometry, not a per-poll layer.
 */
let lastScopeZoneKey = '';
function renderScopeAirspaceZone(zone, station) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('airspace-zone-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'airspace-zone-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }

    // Cheap identity for the static geometry: the airport and the cap are the
    // only things that can change it, so no per-poll string building.
    const key = zone
        ? `${station}|${zone.chartDerived ? 'chart' : 'circle'}|${Math.round(zone.cx)},${Math.round(zone.cy)},${Math.round(zone.capUnits || zone.radius || 0)}`
        : '';
    if (key === lastScopeZoneKey) return;
    lastScopeZoneKey = key;
    layer.textContent = '';
    if (!zone) return;

    const NS = 'http://www.w3.org/2000/svg';
    const shape = document.createElementNS(NS, zone.chartDerived ? 'path' : 'circle');
    if (zone.chartDerived) {
        shape.setAttribute('d', zonePathData(zone));
    } else {
        shape.setAttribute('cx', zone.cx);
        shape.setAttribute('cy', zone.cy);
        shape.setAttribute('r', zone.radius);
    }
    // ATASOFT: the sector is a REGION, so the inside is filled: the drawn
    // boundary is the outline of a shaded area on the scope, not a floating
    // loop of dashes. The fill is deliberately faint (the traffic has to stay
    // readable through it) and it sits BELOW the chart linework, so the drawing
    // still shows through - only the corner is darker.
    //
    // The stroke is solid and matches the chart's own boundary colour: the
    // polygon is snapped onto those drawn lines (see buildAirspaceZone), so a
    // dashed second line next to them only made the sector look off by a few
    // pixels. Solid, on top, it reads as the same line.
    // Theme-aware: gold modes paint the selected sector gold, the dark
    // themes keep their existing accent. Never hard-code the old violet.
    shape.setAttribute('class', 'scope-airspace-zone');
    // No text label here: SVG text cannot be kept at a constant on-screen size
    // with non-scaling-stroke, and this layer is static (it is not rebuilt on
    // zoom), so a label would grow into the scope. Centre Mode draws its own
    // label for the same sector.
    layer.appendChild(shape);
}

/** Draws (or clears) the entry/exit rings for the marks that are still live. */
function renderScopeMarks(data) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('scope-alerts-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'scope-alerts-layer');
        layer.setAttribute('pointer-events', 'none');
        svg.appendChild(layer);
    }
    layer.textContent = '';
    if (!scopeMarks.size || !data) return;

    // A ring the same size on screen at any zoom: radarPxPerUnit() is screen
    // pixels per world unit, so this is a pixel radius converted to map units.
    const pxPerUnit = radarPxPerUnit();
    const radius = pxPerUnit > 0 ? SCOPE_MARK_RADIUS_PX / pxPerUnit : SCOPE_MARK_RADIUS_PX;

    for (const [id, mark] of scopeMarks) {
        const aircraft = data[id];
        const position = aircraft && aircraft.position;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) continue;

        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('transform', `translate(${position.x / 100}, ${position.y / 100})`);

        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ring.setAttribute('r', String(radius));
        ring.setAttribute('class', `scope-mark scope-mark--${mark.kind}`);

        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('class', `scope-mark-label scope-mark-label--${mark.kind}`);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('y', String(-radius - 4 / (pxPerUnit > 0 ? pxPerUnit : 1)));
        // ATASOFT: the IN/OUT text has to be a constant size ON SCREEN, like the
        // ring it labels. It was 9px in the stylesheet, which is 9 MAP units -
        // so it grew with every zoom step until one entry covered the scope (the
        // reported giant "IN"). The size and the halo stroke are now converted
        // from screen pixels per frame, the same way the ring radius is; the y
        // offset above is already in map units for the same reason.
        const pxPerUnitNow = pxPerUnit > 0 ? pxPerUnit : 1;
        const labelPx = mark.kind === 'emergency' ? 10 : 9;
        label.style.fontSize = `${labelPx / pxPerUnitNow}px`;
        label.style.strokeWidth = `${3 / pxPerUnitNow}px`;
        label.textContent = mark.kind === 'in' ? 'IN' : (mark.kind === 'emergency' ? 'EM' : 'OUT');

        group.appendChild(ring);
        group.appendChild(label);
        layer.appendChild(group);
    }
}

// ATASOFT: the station's ATIS is otherwise only read when the station changes,
// so a letter that changes while this tab sits on the scope would never be
// noticed - and the chime is exactly about that moment. Poll the full published
// list at the same one-second cadence as the /atis board, only while the tab is
// visible and the feature is on. The list response carries the new report
// itself, so the readback cannot come from a 15s-old panel copy.
setInterval(() => {
    if (ATASOFT_GUEST || atisInstantPollInFlight || document.hidden) return;
    if (!scopeAlertSettings.toasts && !scopeAlertSettings.atisChime) return;
    // Only worth asking when there is someone to notify: no position at this
    // station means the answer would be discarded anyway.
    if (!scopeMyPosition()) return;
    const icao = String(airportSelector.value || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(icao)) return;
    atisInstantPollInFlight = true;
    atisLetter(icao).finally(() => { atisInstantPollInFlight = false; });
}, SCOPE_ATIS_POLL_MS);

// ATASOFT v6.1.7: "Follow ATIS" has to work even when the scope ATIS chime is
// off or no position is claimed - the one-second poll above is gated on both,
// which is why the auto selector never saw a report on a normal visitor tab.
// This slower poll only feeds the Approach Selector.
const APPROACH_ATIS_POLL_MS = 10000;
setInterval(() => {
    if (ATASOFT_GUEST || document.hidden || !approachAtisAuto || atisInstantPollInFlight) return;
    const chimePollActive = (scopeAlertSettings.toasts || scopeAlertSettings.atisChime) && scopeMyPosition();
    if (chimePollActive) return; // the one-second poll already reads this field
    const icao = String(airportSelector.value || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(icao)) return;
    atisInstantPollInFlight = true;
    atisLetter(icao).finally(() => { atisInstantPollInFlight = false; });
}, APPROACH_ATIS_POLL_MS);

function runOnMapLoad() {
    // ATASOFT: the charts are on by default (see groundViewVisible), so the
    // GROUND button starts lit to match what is already on the scope.
    applyGroundChartVisibility();
    loadAirportData(airportSelector);
    document.querySelectorAll('.overlay').forEach(el => {
        overlaySetup(el);
    });
    loadApproachList(airportSelector.value);
    renderRunwayAidToggles(airportSelector.value);
    // ATASOFT v6.1.3: runway designators do not depend on the selected field or
    // on the Approach Selector - draw every known threshold once, then let the
    // zoom watcher keep them at a readable screen size.
    watchRunwayNumberZoom();
    initSentenceHelper();
    initVoiceSettings();
    fetchData();
    loadTopDown();
}

// ---------------------------------------------------------------------
// ATASOFT: the ATC Sentence Helper is wired here, from the values this file
// already has - it is given functions, not copies of the data, so there is
// exactly one aircraft feed, one ATIS list and one set of airport/fix records
// in the page. Every input it reads already existed for the panel itself.
// ---------------------------------------------------------------------
let sentenceHelper = null;

function initSentenceHelper() {
    if (sentenceHelper) return sentenceHelper;
    const fixIdentifiers = new Set(fixes.map(f => String(f.identifier || '').toUpperCase()));
    sentenceHelper = createSentenceHelper({
        // The same online-controller rule the flight board uses (the linked
        // Discord/Bloxlink name), so the helper and the amendment lock cannot
        // disagree about which position this user holds.
        getAtcPositions: () => myAtcPositions(),
        getPublishedAtisFor: (icao) => getPublishedAtisFor(icao),
        parsePublishedAtis: (entry) => parsePublishedAtis(entry),
        getSquawk: (key) => (key ? (getFlightField(key, 'squawk') || '') : ''),
        getAirportInfo: () => airportInfo,
        getFixIdentifiers: () => fixIdentifiers,
        getStationIcao: () => (airportSelector && airportSelector.value) || '',
        getStationLabel: (icao) => stationMap.get(icao) || icao,
        getRunways: (icao) => (airportInfo[icao] && Array.isArray(airportInfo[icao].runways) ? airportInfo[icao].runways : []),
        getIcaoCallsign: (id, info) => {
            const parts = String(id).split('-');
            return (getAirlineIcao(id, info) || callsignMap.get(parts[0]) || parts[0]) + (parts[1] || '');
        },
        getAircraftCode: (info) => (info && acftTypeMap.get(info.aircraftType)) || '',
        flightKey: (id) => flightKeyFor(id),
        reRender: (id) => selectAircraftById(id),
    });
    return sentenceHelper;
}

// Update time display every second
function updateTime() {
    const now = new Date();
    timeDisplay.textContent = zuluTime
        ? now.toUTCString().split(' ')[4] + ' UTC'
        : now.toLocaleTimeString();
}
setInterval(updateTime, 1000);

function getHighestZIndex() {
    const overlays = document.querySelectorAll('.overlay');
    let highest = 0;
    overlays.forEach(el => {
        const z = parseInt(window.getComputedStyle(el).zIndex, 10);
        if (!isNaN(z) && z > highest) {
            highest = z;
        }
    });
    return highest;
}

function overlaySetup(overlay) {
    let currentX;
    let currentY;
    overlay.style.zIndex = '100';

    overlay.addEventListener('mousedown', e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
        if (e.button == 0) {
            isDraggingOverlay = true;
            target = overlay;
            start = { x: e.clientX, y: e.clientY };
            const match = overlay.style.transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
            currentX = match ? parseFloat(match[1]) : 0;
            currentY = match ? parseFloat(match[2]) : 0;
            e.preventDefault();
            overlay.style.zIndex = getHighestZIndex() + 1;
        }
    });

    let lastX;
    let lastY;
    document.addEventListener('mousemove', e => {
        if (!isDraggingOverlay || target != overlay || overlay.id == 'changes-overlay') return;

        let x;
        let y;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;

        x = currentX + dx + parseInt(getComputedStyle(overlay).getPropertyValue('left'), 10) < 0 || currentX + dx + parseInt(getComputedStyle(overlay).getPropertyValue('left'), 10) + overlay.offsetWidth > window.innerWidth ? lastX : currentX + dx;
        y = currentY + dy + parseInt(getComputedStyle(overlay).getPropertyValue('top'), 10) < 0 || currentY + dy + parseInt(getComputedStyle(overlay).getPropertyValue('top'), 10) + overlay.offsetHeight > window.innerHeight ? lastY : currentY + dy;

        overlay.style.transform = `translate(${x}px, ${y}px)`;
        lastX = x
        lastY = y
    });

    document.addEventListener('mouseup', () => {
        if (isDraggingOverlay) {
            const style = window.getComputedStyle(overlay).transform;
            const matrix = new DOMMatrix(style);
        }
        isDraggingOverlay = false;
    });

    const closeButton = overlay.querySelector('.close-svg');

    closeButton.addEventListener('click', () => {
        curentAircraftId = null;
        // Closing the aircraft panel must take the generated Centre route off
        // the scope in the same click, not on some later data cycle.
        hideCentreRoutePanel();
        clearTrailsExceptSelected();
        closeButton.parentElement.classList.remove('show');
    });
}

function displayOverlay(id, info) {
    if (curentAircraftId == id) {
        curentAircraftId = null;
        followSelectedAircraft = false;
        hideCentreRoutePanel();
        // ATASOFT: this said `overlay`, which is not a variable in this scope -
        // it threw `ReferenceError: overlay is not defined` every time an
        // already-selected aircraft was clicked (its own label or symbol), so
        // the panel could not be closed and, worse, the selection had already
        // been cleared by the two lines above: the panel stayed on screen with
        // the PREVIOUS aircraft's data and (since the data cycle only refreshes
        // the selected aircraft) it never caught up. That is the "clicking a
        // plane does nothing / the panel shows an old aircraft" report.
        infoOverlay.classList.remove('show');
        setSelectedAircraftVisual(null);
        clearTrailsExceptSelected();
        return;
    } else {
        curentAircraftId = id;
        followSelectedAircraft = true;
        // A new aircraft always starts with its route briefing collapsed, even
        // if the previous aircraft's was open.
        hideCentreRoutePanel();
        infoOverlay.classList.add('show');
        setSelectedAircraftVisual(id);
        clearTrailsExceptSelected();
    }
    try {
        updateOverlay(id, info)
    } catch (err) {
        // The panel is rendered from live third-party data field by field, so
        // one unexpected value must not take the whole selection down with it
        // (it used to leave a half-drawn panel behind, which reads as "the
        // panel is showing an old aircraft"). Loud in the console, and the
        // selection stays consistent either way.
        console.error('[ATASOFT] could not render the aircraft panel:', err);
    }
}

// ATASOFT: used by callsign search - always selects (never toggles off),
// since the person is searching for a specific aircraft, not clicking one
// they can already see.
function selectAircraftById(id) {
    if (!aircraftData[id]) return false;
    curentAircraftId = id;
    followSelectedAircraft = true;
    hideCentreRoutePanel();
    infoOverlay.classList.add('show');
    setSelectedAircraftVisual(id);
    clearTrailsExceptSelected();
    updateOverlay(id, aircraftData[id]);
    // ATASOFT v6.1.8: tell src/radarExtras.js which aircraft is selected, so
    // the Most Tracked panel can heartbeat it and the live-locate button in the
    // replay player can re-select it. A CustomEvent keeps the two modules
    // independent - radarExtras never imports this file.
    try {
        const selected = aircraftData[id] || {};
        window.dispatchEvent(new CustomEvent('atasoft:aircraft-selected', {
            detail: { id: String(id), callsign: String(selected.callsign || id) },
        }));
    } catch (_) { /* the selection itself already happened */ }
    return true;
}

// ATASOFT: small window bridges so centre.js (a self-contained module, same
// reasoning as emergency.js's window.updateIncidentMarkers bridge - avoids a
// circular import back into main.js) can read the main airport selector,
// trigger a selection, and read the current selection.
window.__atasoftMainAirportValue = () => airportSelector ? airportSelector.value : null;
// ATASOFT: who is physically on a runway right now (emergency.js's own
// corridor check). Centre Mode reads it to decide whether an arrival on final
// can land, or has to go around.
window.__atasoftRunwayOccupancy = () => getRunwayOccupancy();
window.__atasoftSelectAircraft = (id) => selectAircraftById(id);
window.__atasoftCurrentSelectedId = () => curentAircraftId;
// ATASOFT v6.1.8: the one documented bridge for src/radarExtras.js (Most
// Tracked, the live status tiles and the replay recorder). It exposes only
// read access to the current snapshot, the selected callsign and the existing
// select function - no radar internals are handed out.
window.ATC24RadarBridge = {
    getAircraft: () => aircraftData,
    getSelectedId: () => curentAircraftId,
    select: (id) => selectAircraftById(id),
    // Read-only field wind for the live runway queue. It uses the same
    // resolver as the top-bar readout, so the queue and the wind badge cannot
    // disagree, and it sends no request.
    getAirportWind: (icao) => getAirportWind(icao),
    // ATASOFT v8.8.0: TOOLS -> GHOST 30 S. A separate faint layer; the normal
    // Trail mode keeps its own setting and drawing path.
    setGhostTrack: (on) => {
        ghostTracksEnabled = Boolean(on);
        try { localStorage.setItem('atasoft_ghost_track', ghostTracksEnabled ? '1' : '0'); } catch (_) {}
        drawGhostTracks(aircraftData);
        return ghostTracksEnabled;
    },
    getGhostTrack: () => ghostTracksEnabled,
    // ATASOFT v6.1.9: src/replayScope.js plays a recording on this map; this
    // flag stops the live follow camera from overwriting its viewBox.
    setReplayMode: (on) => {
        replayMode = Boolean(on);
        if (replayMode) {
            const ghost = document.getElementById('ghost-tracks-layer');
            if (ghost) ghost.textContent = '';
        }
    },
    // ATASOFT v7.0.4: replay draws its labels and aircraft symbols at the same
    // fixed screen size as the live scope. It needs the scope's own scale and
    // label size; reading them here is what keeps the two pixel-identical at
    // every zoom instead of re-deriving a lookalike from the viewBox.
    getScopeMetrics: () => ({
        zoom: currentZoom,
        pxPerUnit: mapPixelsPerUnit(),
        labelPx: labelFontSize,
        fitWidth: radarFitWidth,
    }),
    // ATASOFT v7.0.5: a replay data block is not a lookalike. It uses the same
    // callsign the live tag shows (ICAO+number, or the filed callsign when that
    // setting is on), the same departure/arrival/VFR colour, and the same
    // airline logo badge. Keeping the rule here means replay cannot drift from
    // the live scope when a logo or a label setting changes.
    getReplayLabel: (id, info) => {
        if (!id) return null;
        const state = info && typeof info === 'object' ? info : {};
        const fp = state.flightPlan && typeof state.flightPlan === 'object' ? state.flightPlan : null;
        const parts = String(id).split('-');
        const carrier = parts[0] || '';
        const number = parts[1] || '';
        const icaoCode = getAirlineIcao(id, state) || callsignMap.get(carrier) || carrier;
        const fplCallsign = fp && typeof fp.callsign === 'string' ? fp.callsign.trim() : '';
        const callsign = (showFplCallsignOnRadar && fplCallsign ? fplCallsign : icaoCode + number);
        let color = 'white';
        if (fp) {
            if (currentStations.has(fp.departing)) color = '#48b8fb';
            if (currentStations.has(fp.arriving)) color = '#fce241';
            if (fp.flightrules == 'VFR' && (currentStations.has(fp.departing) || currentStations.has(fp.arriving))) {
                color = '#48fb99ff';
            }
        }
        return { callsign, color, logoUrl: getAirlineLogoUrl(id, state) };
    },
};
// centre.js rebuilds only its own route section after the Show/Hide click;
// refreshing the panel here keeps every other value exactly as it was.
window.__atasoftRefreshSelectedPanel = () => {
    if (!curentAircraftId || !aircraftData[curentAircraftId]) return;
    updateOverlay(curentAircraftId, aircraftData[curentAircraftId]);
};

// ATASOFT: the arrival briefing in the aircraft panel. One highlighted runway,
// the alternative runways (None when there are none), the field's arrival and
// departure counts, and an occupied-runway warning that makes the alternatives
// blink. Values come from centre.js's live plan, never from a stored route.
function renderArrivalBriefing(id) {
    const briefing = getArrivalBriefing(id);
    if (!briefing) return '';
    const occupiedClass = briefing.occupied ? ' is-occupied' : '';
    // A full runway makes the alternatives row blink even when the only honest
    // alternative is "None": silence would hide the one line the controller
    // must see before clearing the approach.
    const blinkClass = briefing.occupied ? ' is-blink' : '';
    const goAround = briefing.goAround
        ? `<div class="briefing-warn">GO AROUND ADVISED - ${atcText(briefing.goAround)}</div>`
        : '';
    const occupied = briefing.occupied
        ? `<div class="briefing-warn">${atcText(briefing.occupiedText)}</div>`
        : '';
    // Runway traffic: who else is on this field's arrival runways and how the
    // selected flight sits in that sequence. Compact by default (three rows),
    // with the rest available on hover rather than turning the panel into a
    // second flight board.
    const trafficRows = (briefing.traffic || []).filter(row => row.isSelected || row.rwy === briefing.runway);
    const trafficHtml = trafficRows.slice(0, 3).map(row => `
        <div class="briefing-traffic-row${row.isSelected ? ' is-self' : ''}${row.conflict ? ' is-conflict' : ''}"${trafficRows.length > 3 && trafficRows.indexOf(row) === 2 ? ` title="${atcText(trafficRows.slice(3).map(r => `${r.callsign} RWY ${r.rwy || '?'} #${r.seq || '?'}`).join(' · '))}"` : ''}>
            <span>${atcText(row.callsign)}${row.isSelected ? ' (this flight)' : ''}</span>
            <span>${row.rwy ? 'RWY ' + atcText(row.rwy) : 'RWY ?'}${row.seq ? ` · #${row.seq}/${row.total || '?'}` : ''}</span>
            <span>${row.distNm != null ? row.distNm.toFixed(1) + ' NM' : '—'}${row.spacingNm != null ? ` · ${row.spacingNm.toFixed(1)} NM gap` : ''}</span>
        </div>`).join('');
    const trafficOverflow = trafficRows.length > 3
        ? `<div class="briefing-note">+${trafficRows.length - 3} more on this runway - hover the last row.</div>`
        : '';
    const sequence = briefing.sequenceText
        ? `<div class="briefing-row briefing-sequence${briefing.sequence && briefing.sequence.conflict ? ' is-conflict' : ''}">
                <span class="briefing-label">RUNWAY SEQUENCE</span>
                <span>${atcText(briefing.sequenceText)}</span>
            </div>`
        : '';
    const checks = (briefing.runwayChecks || []).length
        ? `<details class="briefing-check">
                <summary>QUICK RWY CHECK</summary>
                ${briefing.windText ? `<div class="briefing-wind">${atcText(briefing.windText)}</div>` : ''}
                ${briefing.runwayChecks.map(row => `
                    <div class="briefing-check-row${row.selected ? ' is-selected' : ''}">
                        <span class="briefing-check-rwy">${row.selected ? '●' : '○'} RWY ${atcText(row.rwy)}</span>
                        <span>${row.headwindKt != null
                            ? (row.headwindKt >= 0 ? `${row.headwindKt} kt head` : `${Math.abs(row.headwindKt)} kt tail`)
                            : 'wind n/a'}${row.crosswindKt != null ? ` / ${row.crosswindKt} kt cross` : ''}</span>
                        <span>${row.farSide ? 'far side' : 'direct join'}${row.loadN ? ` · ${row.loadN} in trail` : ''}</span>
                    </div>`).join('')}
            </details>`
        : '';
    return `
        <div class="briefing-card">
            <div class="briefing-head">
                <span>ARRIVAL BRIEFING</span>
                <span class="briefing-icao">${atcText(briefing.icao)}</span>
            </div>
            <div class="briefing-row">
                <span class="briefing-label">ESTIMATED RUNWAY</span>
                <span class="briefing-runway${occupiedClass}">${briefing.runway ? `RWY ${atcText(briefing.runway)}` : 'UNKNOWN'}</span>
            </div>
            <div class="briefing-row">
                <span class="briefing-label">ALTERNATIVE RUNWAYS</span>
                <span class="briefing-alt${blinkClass}">${atcText(briefing.alternatesText)}</span>
            </div>
            ${sequence}
            <div class="briefing-row">
                <span class="briefing-label">TRAFFIC EST.</span>
                <span class="briefing-traffic"><b>${briefing.arrivals}</b> Arrivals · <b>${briefing.departures}</b> Departures</span>
            </div>
            ${trafficHtml ? `<div class="briefing-traffic-list">${trafficHtml}</div>${trafficOverflow}` : ''}
            ${checks}
            ${briefing.estimated ? '<div class="briefing-note">Estimated from published ATIS, wind and live traffic.</div>' : ''}
            ${occupied}
            ${goAround}
        </div>`;
}

// ATASOFT: gives the selected aircraft's icon a clear highlight (a CSS class
// beats the inline SVG fill attribute, so this doesn't fight updateLabel/etc).
// Targets .aircraft-plane-shape (the visible icon), NOT the hidden .aircraft-icon
// circle that caused the "white blob" bug when selected.
function setSelectedAircraftVisual(id) {
    // Remove selection from all plane shapes and remove all existing rings
    document.querySelectorAll('.aircraft-plane-shape.selected-aircraft, .ground-aircraft-plane-shape.selected-aircraft').forEach(el => {
        el.classList.remove('selected-aircraft');
    });
    document.querySelectorAll('.aircraft-selection-ring').forEach(el => el.remove());

    if (!id) return;
    const group = aircraftElements[id];
    if (!group) return;

    // Highlight the plane shape only — no crosshair/ring. A symbol is more than
    // one path (the drawing's body plus its accent), so the class goes on the
    // symbol group and the whole aircraft lights up.
    const planeShape = group.querySelector('.aircraft-plane-shape') || group.querySelector('.ground-aircraft-plane-shape');
    if (planeShape) {
        planeShape.classList.add('selected-aircraft');
        const symbol = planeShape.closest('.aircraft-symbol');
        if (symbol) symbol.classList.add('selected-aircraft');
    }
}

// ATASOFT: pilots regularly file a literal "N/A" (or "-", or nothing at
// all) into the route / cruise / rules fields of a real, matched flight
// plan. Printing that verbatim made a perfectly good plan look like the
// radar had failed to load it, so those sentinel values are shown as NONE
// instead. Real values are passed through untouched.
const FP_EMPTY_VALUES = new Set(['', 'n/a', 'n.a.', 'na', 'none', 'nil', 'null', 'undefined', '-', '--', '---']);
function fpField(value) {
    const text = (value === null || value === undefined) ? '' : String(value).trim();
    return FP_EMPTY_VALUES.has(text.toLowerCase()) ? 'NONE' : text;
}

// ATASOFT: the name of an airport, or an empty string for one this build has
// no record of. A filed plan can name anywhere, while the airport table here is
// only what this station build knows, so reading `.name` straight off the
// lookup threw a TypeError inside the panel's flight-plan branch - and because
// that threw half way through the render, the panel kept the previous
// aircraft's route and details while its header moved to the new one: the
// "the FPL matches but the panel shows nothing / shows an old aircraft" report.
function airportNameOf(icao) {
    const entry = icao ? airportInfo[icao] : null;
    return entry && entry.name ? entry.name : '';
}

// ATASOFT: reference photo of the aircraft TYPE (not this specific tail), from
// Wikipedia's public REST API - see AircraftWikiMap.js for the type -> article
// mapping and why some types have none. Cached per Wikipedia title so
// re-selecting the same type never re-fetches. A type with no mapping, or a
// fetch that fails, just leaves the photo block hidden - same "no data beats
// fabricated data" rule the rest of this panel already follows (computeEtaText
// above, REQ ALT in centre.js).
const aircraftPhotoCache = new Map(); // wikiTitle -> {src, page, title} | null (null = tried, nothing usable)
let aircraftPhotoRequestToken = 0;

function renderAircraftPhoto(photoBox, result) {
    if (!result || !result.src) {
        photoBox.innerHTML = '';
        photoBox.classList.remove('show');
        return;
    }
    const altText = result.title || result.altFallback || 'Aircraft reference photo';
    let creditHtml = '';
    if (result.page) {
        // Wikipedia result: always has a title and a page to link credit to.
        creditHtml = `<a class="aircraft-photo-credit" href="${result.page}" target="_blank" rel="noopener noreferrer">${altText} &middot; reference photo via Wikipedia</a>`;
    } else if (result.title) {
        // Manual override with creditText filled in, but no page to link -
        // plain text, not a link.
        creditHtml = `<span class="aircraft-photo-credit">${result.title}</span>`;
    }
    // An override with no creditText at all: just the photo, no credit strip.
    photoBox.innerHTML = `<img src="${result.src}" alt="${altText}" loading="lazy">${creditHtml}`;
    photoBox.classList.add('show');
}

// ATASOFT v8.7.2: the exact type article is best, but a feed model often
// has no article of its own. A family is then used, never another family:
// A329 -> A32x, A339 -> A33x, A359 -> A35x, B738 -> B73x, B789 -> B78x.
// This is why an A329 can show an A320 and never an A350.
const AIRCRAFT_PHOTO_FAMILIES = {
    A32: ['A320', 'A321', 'A322', 'A20N', 'A21N'],
    A33: ['A332', 'A333', 'A339'],
    A35: ['A359', 'A35K'],
    A38: ['A388'],
    B73: ['B737', 'B738', 'B739', 'B38M', 'B39M'],
    B74: ['B742', 'B744', 'B748'],
    B75: ['B752', 'B753'],
    B76: ['B762', 'B763', 'B764'],
    B77: ['B772', 'B773', 'B77L', 'B77W'],
    B78: ['B788', 'B789', 'B78X'],
    E17: ['E170', 'E175'],
    E19: ['E190', 'E195', 'E290'],
    CRJ: ['CRJ2', 'CRJ7', 'CRJ9', 'CRJX'],
    AT7: ['AT72', 'AT75', 'AT76'],
    DH8: ['DH8A', 'DH8B', 'DH8C', 'DH8D'],
};

function aircraftPhotoFamilyCandidates(typeCode) {
    const code = String(typeCode || '').trim().toUpperCase();
    if (!code) return [];
    const family = Object.keys(AIRCRAFT_PHOTO_FAMILIES).find(prefix => code.startsWith(prefix));
    if (!family) return [];
    return AIRCRAFT_PHOTO_FAMILIES[family]
        .filter(candidate => candidate !== code && AircraftWikiMap[candidate]);
}

// A local, always-present visual for types with no article and no family
// article. It is deliberately a drawing, not a fabricated photo.
function renderAircraftSilhouette(photoBox, typeCode) {
    if (!photoBox) return;
    const safeType = String(typeCode || 'AIRCRAFT')
        .replace(/[<>&"']/g, '')
        .slice(0, 12)
        .toUpperCase() || 'AIRCRAFT';
    photoBox.innerHTML = `<div class="aircraft-photo-fallback" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:132px;padding:14px 10px;text-align:center">
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" style="width:62px;height:62px;display:block;opacity:.78">
            <g fill="none" stroke="#7cffb2" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
                <path d="M60 12c3 0 5 4 5 10v20l34 20v7l-34-9v19l10 8v5l-15-4-15 4v-5l10-8V80L21 89v-7l34-20V22c0-6 2-10 5-10z"/>
                <path d="M55 22h10M48 70h24"/>
            </g>
        </svg>
        <span style="font:600 11px/1.1 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.12em;color:#bdf7d4">${safeType}</span>
        <span style="font:500 9px/1.3 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.08em;color:#7fae93">REFERENCE PHOTO NOT AVAILABLE</span>
    </div>`;
    photoBox.classList.add('show');
}

async function loadAircraftReferencePhoto(id, typeCode, info) {
    const photoBox = document.getElementById('aircraft-photo-container');
    if (!photoBox) return;

    // ATASOFT v6.1.6: an admin-entered image wins over every automatic source.
    // It is matched by airline (ICAO/IATA/callsign/name) and, when given, by
    // aircraft model; otherwise the type photo / Wikipedia fallback below is
    // used exactly as before.
    const adminImage = findAdminAircraftImage(id, info, typeCode);
    if (adminImage) {
        renderAircraftPhoto(photoBox, {
            src: adminImage.url,
            page: null,
            title: adminImage.credit || null,
            altFallback: `${adminImage.airline}${adminImage.model ? ' ' + adminImage.model : ''}`,
        });
        return;
    }

    // Manual override wins outright when filled in - no fetch, no cache, no
    // "is this still the selected aircraft" race to worry about.
    const override = typeCode ? AircraftPhotoOverrides[typeCode] : null;
    if (override && override.src) {
        renderAircraftPhoto(photoBox, {
            src: override.src,
            page: null,
            // Empty creditText means no credit line at all (see this file's
            // own header comment) - but the <img alt> should still say
            // something useful, so that one keeps a fallback.
            title: override.creditText || null,
            altFallback: (AircraftWikiMap[typeCode] || typeCode || 'Aircraft').replace(/_/g, ' '),
        });
        return;
    }

    const exactTitle = typeCode ? AircraftWikiMap[typeCode] : null;
    const familyCode = (!exactTitle && typeCode) ? (aircraftPhotoFamilyCandidates(typeCode)[0] || null) : null;
    const wikiTitle = exactTitle || (familyCode ? AircraftWikiMap[familyCode] : null);
    if (!wikiTitle) {
        renderAircraftSilhouette(photoBox, typeCode);
        return;
    }

    if (aircraftPhotoCache.has(wikiTitle)) {
        const cached = aircraftPhotoCache.get(wikiTitle);
        if (cached) renderAircraftPhoto(photoBox, cached);
        else renderAircraftSilhouette(photoBox, typeCode);
        return;
    }

    // Show the local drawing immediately; it is replaced by the photo when
    // the article returns a usable image.
    renderAircraftSilhouette(photoBox, typeCode);
    const myToken = ++aircraftPhotoRequestToken;

    let result = null;
    try {
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
        if (res.ok) {
            const data = await res.json();
            const src = (data.thumbnail && data.thumbnail.source) || (data.originalimage && data.originalimage.source) || null;
            if (src) {
                const page = (data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page)
                    || `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle)}`;
                result = { src, page, title: data.title || wikiTitle.replace(/_/g, ' ') };
            }
        }
    } catch (e) {
        // offline, blocked, renamed article, etc. - result stays null.
    }

    aircraftPhotoCache.set(wikiTitle, result);
    // The panel may have moved on to a different aircraft (or another request
    // for the same type may already be in flight) while this was pending -
    // never paint a stale photo over whatever is selected now.
    if (myToken === aircraftPhotoRequestToken && curentAircraftId === id) {
        if (result) renderAircraftPhoto(photoBox, result);
        else renderAircraftSilhouette(photoBox, typeCode);
    }
}

function updateOverlay(id, info) {
    const callsignParts = id.split("-");
    const carrier = callsignParts[0];
    const number = callsignParts[1];

    // ATASOFT: Centre Mode - generate this aircraft's temporary route the
    // first time it's selected while Centre Mode is on (spec: routes are
    // created when the Centre clicks an aircraft, not automatically for
    // everyone). Re-selecting an aircraft that already has a route does
    // nothing here - evaluateCentreMode() keeps it updated every cycle.
    if (isCentreModeEnabled() && isCentreAutoRouteEnabled() && info.position && !getCentreRoute(id)) {
        requestCentreRoute(id);
    }

    const icon = info.isOnGround || info.isTaxiing ? onGroundSVG : inFlightSVG;
    // ATASOFT: flight-plan matching needs 24data's own WebSocket feed (not
    // available from this PHP backend - see DEPLOYMENT.md), so departure/
    // arrival is usually unknown. Instead of leaving a dead-end "N/A", let
    // an ATC/pilot manually tag the airports themselves; kept client-side
    // only (per browser tab), cleared once the aircraft leaves the feed.
    const manualPlan = manualFlightPlanOverrides[id];
    const effectiveDeparting = info.flightPlan ? info.flightPlan.departing : (manualPlan && manualPlan.departing);
    const effectiveArriving = info.flightPlan ? info.flightPlan.arriving : (manualPlan && manualPlan.arriving);
    const posX = info.position ? info.position.x / 100 : null;
    const posY = info.position ? info.position.y / 100 : null;

    if (info.flightPlan != null) {
        const fp = info.flightPlan;
        const etaText = posX !== null ? computeEtaText(posX, posY, fp.arriving, info.speed) : null;
        infoOverlay.querySelector('#route-container').innerHTML = `
            <div id="departure" class="route">
                ${fp.departing || '----'}
                <span class="airport-name">${airportNameOf(fp.departing)}</span>
            </div>
            <div id="arrival" class="route">
                ${fp.arriving || '----'}
                <span class="airport-name">${airportNameOf(fp.arriving)}</span>
            </div>
            <div id="plane-icon-container"></div>`;

        // ATASOFT: this card used to repeat the callsign already shown in the
        // header and then the whole plan again in the "FLIGHT PLAN" card at
        // the bottom of the panel. One plan, once: cruise and rules as the two
        // values a controller scans for, then the filed route. The header now
        // carries the filed callsign itself (plus the ICAO code - see
        // #callsign-bar below), so a "FILED C/S" row here would print the same
        // text twice; only who filed it (fp.robloxName) is its own thing.
        const filedPilot = fpField(fp.robloxName);
        infoOverlay.querySelector('#flight-plan').innerHTML = `
            <div id="fp-info" class="fp-summary">
                <div class="fp-summary-head">
                    <span class="fp-summary-title">FILED FLIGHT PLAN</span>
                    <span class="fp-badge-row">
                        <span class="fp-badge">${fpField(fp.flightrules)}</span>
                        <span class="fp-badge fp-badge-fl">${fpField(fp.flightlevel)}</span>
                    </span>
                </div>
                <div class="fp-route-row">
                    <span class="fp-route-label">ROUTE</span>
                    <span class="fp-route-val">${fpField(fp.route)}</span>
                </div>
                ${(() => {
                    // ATASOFT: the waypoint this flight is actually flying to -
                    // the same cursor the scope line uses, so the panel and the
                    // picture name the same fix. Nothing when there is no filed
                    // fix ahead (on the ground, no plan, all fixes flown).
                    try {
                        const next = routePreview.nextFor(id, aircraftData, routePreviewDeps());
                        if (!next || !next.nextFix) return '';
                        const nm = Number.isFinite(next.nextNm) ? ` · ${next.nextNm.toFixed(1)} NM` : '';
                        return `<div class="fp-route-row"><span class="fp-route-label">NEXT</span><span class="fp-route-val">${next.nextFix}${nm}</span></div>`;
                    } catch (_) { return ''; }
                })()}
                <div class="fp-meta-row">
                    <span>Status <b>${info.flightStatus || '—'}</b></span>
                    ${etaText ? `<span>ETA <b>${etaText}</b></span>` : ''}
                    ${fp.filedAt ? `<span>Filed <b>${new Date(fp.filedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}z</b></span>` : ''}
                    ${filedPilot !== 'NONE' ? `<span>Pilot <b>${filedPilot}</b></span>` : ''}
                </div>
            </div>
        `;
    } else {
        const routeBox = (role, icao) => {
            if (icao && airportInfo[icao]) {
                return `<div id="${role}" class="route route-manual" data-role="${role}" title="Click to change">
                    ${icao}<span class="airport-name">${airportInfo[icao].name} *</span>
                </div>`;
            }
            // ATASOFT: an unset departure/arrival shows the same four-dash
            // placeholder the FLIGHT PLAN card uses for a missing airport
            // ("----"), not "N/A" - which reads like a broken value rather
            // than "nothing filed yet, click to set it".
            return `<div id="${role}" class="route route-manual route-unset" data-role="${role}" title="Click to select airport">
                ----<span class="airport-name">Click to set</span>
            </div>`;
        };

        infoOverlay.querySelector('#route-container').innerHTML =
            routeBox('departure', effectiveDeparting) +
            routeBox('arrival', effectiveArriving) +
            `<div id="plane-icon-container"></div>`;

        // ATASOFT: no callsign block here - the header already carries it.
        // The manual DEP/ARR boxes above are the only thing this flight can
        // be given, so the card says exactly that, once.
        infoOverlay.querySelector('#flight-plan').innerHTML = `
            <div id="fp-info" class="fp-no-plan">
                <span class="fp-no-plan-title">NO FILED FLIGHT PLAN</span>
                <span>Click the DEP / ARR boxes above to tag this flight.</span>
            </div>
        `;

        infoOverlay.querySelectorAll('.route-manual').forEach(box => {
            box.addEventListener('click', () => openAirportPicker(id, box));
        });
    }

    // ATASOFT: route-completion bar - works the same whether the route came
    // from a filed plan or the manual DEP/ARR tag, since both end up in
    // effectiveDeparting/effectiveArriving above. Empty string from the
    // builder (unknown airport, or too close to mean anything) collapses
    // the box via the .show class never being added.
    const progressBox = infoOverlay.querySelector('#route-progress-container');
    if (progressBox) {
        const progressHtml = buildRouteProgressHTML(posX, posY, effectiveDeparting, effectiveArriving, info.speed);
        progressBox.innerHTML = progressHtml;
        progressBox.classList.toggle('show', progressHtml !== '');
    }

    // ATASOFT: the header used to LEAD with the constructed ICAO callsign
    // ("AAL1781") - a code neither the pilot nor the FPL uses. It now leads
    // with the callsign from the FILED FLIGHT PLAN ("Delta-39W", "Cathay
    // 7046"), i.e. what the pilot actually filed and what ATC says on the
    // radio; with no plan on file it falls back to the feed's own callsign
    // ("American-175"), the text on the radar tag. The ICAO code stays as one
    // small line underneath, so a handoff or a strip still has it.
    const resolvedIcao = getAirlineIcao(id, info) || callsignMap.get(carrier) || '';
    const icaoCode = resolvedIcao || carrier;
    const callsignDisplay = icaoCode + number;
    const airlineName = airlineMap.get(carrier) || callsignMap.get(carrier) || '';
    const filedCallsignHeader = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    const normalCallsign = filedCallsignHeader || id;
    // Only promise an ICAO callsign when one was actually resolved. For a GA /
    // private callsign with no airline match the code above falls back to the
    // carrier text, which would print the nonsense "ICAO Striker2863" - a
    // made-up code is worse than no line at all.
    const showIcaoLine = /^[A-Z]{3}$/.test(String(resolvedIcao).toUpperCase())
        && callsignDisplay.toUpperCase() !== normalCallsign.toUpperCase();
    infoOverlay.querySelector('#callsign-bar').innerHTML =
        `<span class="callsign-code">${normalCallsign}</span>` +
        (showIcaoLine ? `<span class="callsign-icao">ICAO ${callsignDisplay}</span>` : '') +
        (airlineName ? `<span class="callsign-airline-name">${airlineName}</span>` : '');
    infoOverlay.querySelector('#player-name').innerHTML = info.playerName || '';
    // ATASOFT: some feed types are not in AcftTypeMap (the player's own custom
    // model name can arrive verbatim). Fall back to what the feed says instead
    // of printing "undefined" beside the callsign.
    const resolvedTypeCode = acftTypeMap.get(info.aircraftType);
    infoOverlay.querySelector('#aircraft-tag').innerHTML = resolvedTypeCode || info.aircraftType || '—';
    // ATASOFT: reference photo of this type, if AircraftWikiMap has it - a
    // custom/unmapped model name (no resolvedTypeCode) just hides the block.
    loadAircraftReferencePhoto(id, resolvedTypeCode, info);
    // ATASOFT: shared FL / squawk card for this flight (see flightBoard.js).
    renderFlightOpsCard(id, info, callsignDisplay);

    // ATASOFT: airline logo next to the callsign/aircraft-type header, if
    // one has been configured for this airline via /admin.php.
    // Uses getAirlineLogoUrl(id, info) — multi-source ICAO resolver.
    const logoUrl = getAirlineLogoUrl(id, info);
    let logoBox = infoOverlay.querySelector('#airline-logo-box');
    let logoEl = infoOverlay.querySelector('#airline-logo');
    if (logoUrl) {
        if (!logoBox) {
            logoBox = document.createElement('div');
            logoBox.id = 'airline-logo-box';
            infoOverlay.querySelector('#callsign-container').prepend(logoBox);
        }
        if (!logoEl) {
            logoEl = document.createElement('img');
            logoEl.id = 'airline-logo';
            logoEl.setAttribute('referrerpolicy', 'no-referrer');
            logoEl.setAttribute('onerror', "this.style.display='none'");
            logoBox.appendChild(logoEl);
        }
        logoEl.src = logoUrl;
        logoEl.alt = airlineMap.get(carrier) || carrier;
        logoEl.style.display = '';
        logoBox.style.display = '';
    } else {
        if (logoBox) logoBox.style.display = 'none';
    }

    // ATASOFT: the panel used to print the airline name and aircraft type a
    // second time here (both are already in the header), then scatter altitude,
    // heading and speed through a sentence-like row. They are now one compact
    // instrument grid, in the data face and large enough to read at a glance.
    // Winds come from the SAME resolver as the top-bar field wind, so the panel
    // can no longer disagree with the main readout; if no reading near the
    // selected field exists, the aircraft's own reported wind is labelled as
    // such instead of being presented as the field wind.
    const fieldWind = getAirportWind(airportSelector ? airportSelector.value : null);
    const fieldWindText = fieldWind
        ? `${String(fieldWind.dir).padStart(3, '0')}°/${String(fieldWind.spd).padStart(2, '0')}kt`
        : '';
    const acftWindText = info.wind ? String(info.wind) : '';
    const windText = fieldWindText || acftWindText || '—';
    const windLabel = fieldWindText ? 'WIND · FIELD' : (acftWindText ? 'WIND · ACFT' : 'WIND');
    const altitudeText = (info.altitude === null || info.altitude === undefined) ? '—' : `${info.altitude}`;
    const headingText = (info.heading === null || info.heading === undefined) ? '—' : String(info.heading).padStart(3, '0');
    const speedText = (info.speed === null || info.speed === undefined) ? '—' : `${Math.round(info.speed)}`;
    // ATASOFT: speed and groundSpeed are two separate fields the feed actually
    // sends (data.php passes both through untouched - see docs.php). A redesign
    // pass had collapsed them into one cell still labelled "GS" while quietly
    // binding it to `speed`, which is wrong whenever the two differ (wind).
    // Keep both, correctly labelled, instead of guessing they're the same number.
    const groundSpeedText = (info.groundSpeed === null || info.groundSpeed === undefined) ? '—' : `${Math.round(info.groundSpeed)}`;
    const fpmNumber = Number(info.fpm);
    const fpmText = Number.isFinite(fpmNumber) && info.fpm !== null && info.fpm !== undefined
        ? `${fpmNumber > 0 ? '+' : ''}${fpmNumber}` : '—';
    const fpmClass = fpmNumber > 0 ? 'is-up' : (fpmNumber < 0 ? 'is-down' : '');

    infoOverlay.querySelector("#detailed-info").innerHTML = `
                <div class="ac-data-grid">
                    <div class="ac-data-cell">
                        <span class="ac-data-label">ALT</span>
                        <span class="ac-data-value">${altitudeText}<small>ft</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">HDG</span>
                        <span class="ac-data-value">${headingText}<small>°</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">SPD</span>
                        <span class="ac-data-value">${speedText}<small>kt</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">GS</span>
                        <span class="ac-data-value">${groundSpeedText}<small>kt</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">V/S</span>
                        <span class="ac-data-value ${fpmClass}">${fpmText}<small>fpm</small></span>
                    </div>
                    <div class="ac-data-cell ac-data-cell-wide">
                        <span class="ac-data-label">${windLabel}</span>
                        <span class="ac-data-value">${windText}</span>
                    </div>
                </div>
                ${buildAltitudeHistoryHTML(id)}
    `;
    infoOverlay.querySelector('#plane-icon-container').innerHTML = icon;

    // ATASOFT: scratchpad - sync the (stable, never-recreated) input's value
    // to this aircraft's saved note, but never while the controller is
    // actively typing in it. See setupScratchpad() for the write side.
    const scratchInput = document.getElementById('scratchpad-input');
    if (scratchInput && document.activeElement !== scratchInput) {
        scratchInput.dataset.forId = id;
        scratchInput.value = scratchpadNotes.get(id) || '';
    }

    // ATASOFT: Centre Mode route block - appended after the flight-plan
    // panel, only present when Centre Mode is on and this aircraft has an
    // active generated route (see centre.js).
    let centreBlock = document.getElementById('centre-route-container');
    if (!centreBlock) {
        centreBlock = document.createElement('div');
        centreBlock.id = 'centre-route-container';
        const fpBlock = document.getElementById('scratchpad-container');
        if (fpBlock && fpBlock.parentNode) fpBlock.parentNode.insertBefore(centreBlock, fpBlock.nextSibling);
    }
    centreBlock.innerHTML = getCentreRoutePanelHtml(id);

    // ATASOFT: arrival briefing - runway, alternatives, traffic counts.
    let briefingBlock = document.getElementById('arrival-briefing');
    if (!briefingBlock) {
        briefingBlock = document.createElement('div');
        briefingBlock.id = 'arrival-briefing';
        const scratch = document.getElementById('scratchpad-container');
        if (scratch && scratch.parentNode) scratch.parentNode.insertBefore(briefingBlock, scratch);
    }
    briefingBlock.innerHTML = renderArrivalBriefing(id);

    // C13: taxi clearance phrase from the ground chart for the selected
    // aircraft, with its own KOPYALA button. Hidden for airborne traffic.
    try {
        const taxiStation = airportSelector ? String(airportSelector.value || '').toUpperCase() : '';
        renderTaxiClearancePanel(id, info, {
            callsign: callsignDisplay || id,
            airport: taxiStation,
            runways: (airportInfo[taxiStation] && airportInfo[taxiStation].runways) || [],
        });
    } catch (err) {
        console.error('[ATASOFT] taxi clearance render:', err);
    }

    // ATASOFT: the ATC Sentence Helper, appended last so nothing the panel
    // already draws moves or shrinks. It renders nothing while its setting is
    // off, and its own render is cached against the panel's values, so the
    // once-per-second refresh of this busy panel is not rebuilding it.
    try {
        (sentenceHelper || initSentenceHelper()).render(id, info);
    } catch (err) {
        console.error('[ATASOFT] sentence helper render:', err);
    }

    // ATASOFT: the separate "FLIGHT PLAN" card at the bottom of this panel was
    // a second printout of the same plan (same DEP/ARR, same route, same FL) -
    // the reported "flight plan written out twice". Everything it carried now
    // lives once, in #flight-plan above; this container is kept only so older
    // markup/tests can still find it, and is always empty.
    const extraContainer = infoOverlay.querySelector('#fpl-extra-container');
    if (extraContainer) extraContainer.innerHTML = '';
}

// ATASOFT: lets an ATC/pilot manually tag an aircraft's departure/arrival
// airport when there's no real filed plan to show (see updateOverlay).
// Turns the clicked N/A box into a small dropdown of every known airport;
// picking one saves it (client-side, this browser tab only) and re-renders
// the panel so it shows like a real filed route (marked with a small `*`).
function openAirportPicker(id, box) {
    if (box.querySelector('select')) return; // already open

    const role = box.dataset.role; // 'departure' | 'arrival'
    const overrideKey = role === 'departure' ? 'departing' : 'arriving';
    const current = (manualFlightPlanOverrides[id] && manualFlightPlanOverrides[id][overrideKey]) || '';

    const icaos = Object.keys(airportInfo).sort();
    const options = ['<option value="">— Select —</option>']
        .concat(icaos.map(code => `<option value="${code}" ${code === current ? 'selected' : ''}>${code} · ${airportInfo[code].name}</option>`))
        .join('');

    box.innerHTML = `<select class="apt-pick">${options}</select>`;
    const select = box.querySelector('select');
    select.addEventListener('click', e => e.stopPropagation());
    select.addEventListener('change', () => {
        if (!manualFlightPlanOverrides[id]) manualFlightPlanOverrides[id] = {};
        if (select.value) {
            manualFlightPlanOverrides[id][overrideKey] = select.value;
        } else {
            delete manualFlightPlanOverrides[id][overrideKey];
        }
        if (aircraftData[id]) updateOverlay(id, aircraftData[id]);
    });
    select.focus();
}

// ATASOFT: renders a small altitude-history sparkline (this flight only,
// since it was picked up on radar) for the aircraft inspection panel, using
// the same per-point altitude data recorded for the colored trail. Shows
// nothing but an honest placeholder if there isn't a flight in progress yet.
function buildAltitudeHistoryHTML(id) {
    const points = aircraftTrails[id];
    if (!points || points.length < 2) {
        return `
                <hr style="width: 100%;"></hr>
                <span style="opacity:.6; font-size:.85em;">Altitude history: not airborne / no data yet</span>
        `;
    }

    const alts = points.map(p => p.alt).filter(a => a !== null && a !== undefined && !isNaN(a));
    if (alts.length < 2) {
        return `
                <hr style="width: 100%;"></hr>
                <span style="opacity:.6; font-size:.85em;">Altitude history: not airborne / no data yet</span>
        `;
    }

    const w = 220, h = 42, pad = 3;
    const min = Math.min(...alts);
    const max = Math.max(...alts);
    const span = Math.max(1, max - min);

    const step = w / (alts.length - 1);
    let d = '';
    alts.forEach((a, i) => {
        const x = i * step;
        const y = h - pad - ((a - min) / span) * (h - pad * 2);
        d += (i === 0 ? `M ${x.toFixed(1)},${y.toFixed(1)}` : ` L ${x.toFixed(1)},${y.toFixed(1)}`);
    });

    const last = alts[alts.length - 1];
    const lastX = (alts.length - 1) * step;
    const lastY = h - pad - ((last - min) / span) * (h - pad * 2);

    return `
                <hr style="width: 100%;"></hr>
                <span style="font-size:.85em; opacity:.85;">Altitude history (this flight) · min ${min}ft · max ${max}ft</span>
                <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block; margin-top:4px;">
                    <path d="${d}" fill="none" stroke="${altitudeToColor((min + max) / 2)}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                    <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2.4" fill="${altitudeToColor(last)}" />
                </svg>
    `;
}



// ATASOFT: the dark halo behind a fix name. It has to follow the label's own
// size (the same currentZoom the font-size uses) or it becomes a grey blob at
// one zoom and vanishes at another - the exact bug the aircraft data block's
// halo is sized to avoid. See --label-halo in public/style.css.
function fixLabelStrokeWidth(unit = getWorldUnitsPerPixel()) {
    // ATASOFT: a halo is a screen-space width, so it is sized in pixels and
    // converted with the live units-per-pixel. The old 0.6-map-unit floor only
    // made sense at the wide fitted view; at the 0.1-NM zoom limit it became
    // ~180 px of grey around every fix name, so there is no map-unit floor.
    return (fixFontSize * unit * 0.26).toFixed(4);
}

function drawFixes() {
    //delete existing
    document.querySelectorAll('.fix-svg').forEach(el => el.remove());

    const svg = document.getElementById('fix-container');
    // ATASOFT: applyPersistedSettings() fires the Draw Fixes toggle before the
    // map SVG exists on a cold load, and drawFixes() then read .innerHTML of
    // null. Missing the fixes layer for one cycle is harmless - the map load
    // calls drawFixes() again.
    if (!svg) return;
    svg.dataset.fixColor = fixColorMode;
    svg.dataset.fixLabels = fixShowLabels ? 'true' : 'false';
    svg.dataset.fixTypes = fixShowTypes ? 'true' : 'false';
    let svgContent = '';
    // ATASOFT: one conversion for every fix on this pass - the labels' size
    // and their gap from the symbol are screen pixels (see below).
    const fixUnit = getWorldUnitsPerPixel();
    const fixHalo = fixLabelStrokeWidth(fixUnit);

    fixes.forEach(fix => {
        // Translate coordinates
        const x = fix.x / 33.4 + 20;
        const y = fix.y / 33.4 + 12;
        const fixType = String(fix.type || 'waypoint').toLowerCase();
        const typeTag = { waypoint: 'WPT', vortac: 'VORTAC', vordme: 'VOR/DME' }[fixType] || 'FIX';

        let icon = fixSVG;
        if (fixType === 'vortac') {
            icon = vortacSVG;
        } else if (fixType === 'vordme') {
            icon = vordmeSVG;
        }
        // Your custom SVG for a fix (as a string), using a <g> with transform
        // ATASOFT: the label's size and its gap from the symbol are screen
        // pixels, converted with the live units-per-pixel (not the zoom
        // factor - see fixLabelStrokeWidth).
        const customSVG = `
            <g data-fix-x="${x}" data-fix-y="${y}" transform="translate(${x - fixSize * fixUnit}, ${y - fixSize * fixUnit})" class="fix-svg fix-type-${fixType}" data-fix-type="${fixType}" data-fix-id="${fix.identifier}">
                ${icon}
                <text class="fix-name" x="${2 * fixUnit}" y="${-2 * fixUnit}" fill="#ffffff" font-size="${fixFontSize * fixUnit}" font-weight="600" letter-spacing="0.03em" stroke="var(--label-halo)" stroke-width="${fixHalo}" paint-order="stroke">${fix.identifier}</text>
                <text class="fix-type-label" x="${2 * fixUnit}" y="${(fixFontSize * 0.72 + 2) * fixUnit}" font-size="${fixFontSize * 0.56 * fixUnit}" font-weight="500" letter-spacing="0.04em" stroke="var(--label-halo)" stroke-width="${fixHalo}" paint-order="stroke">${typeTag}</text>
            </g>
        `;

        svgContent += customSVG;
    });

    // Assign all at once
    svg.innerHTML += svgContent;

    // fixSize is the applied value (loaded from storage, or set by the input's
    // own change listener just before this call). Reading the HTML input back
    // here could overwrite a persisted size with the markup default on a cold
    // load, which is the other half of the "fixes reset after reload" bug.
    document.querySelectorAll('.fix-svg').forEach(el => {
        el.querySelector('svg').setAttribute('width', fixSize * fixUnit);
        el.querySelector('svg').setAttribute('height', fixSize * fixUnit);
    });
}

// Re-derive the whole fix overlay from the live scope scale. On a wheel step
// the map grows in world units, so the icon, both text lines, their offsets
// and the halo all have to be resized together; updating only the first text
// node left the type label and fitted-view offsets at the old magnification
// (thousands of pixels at the 0.1-NM limit).
function refreshFixPresentation() {
    const unit = getWorldUnitsPerPixel();
    if (!(unit > 0) || !Number.isFinite(unit)) return;
    const halo = fixLabelStrokeWidth(unit);
    document.querySelectorAll('.fix-svg').forEach(el => {
        const x = Number(el.dataset.fixX);
        const y = Number(el.dataset.fixY);
        if (Number.isFinite(x) && Number.isFinite(y)) {
            el.setAttribute('transform', `translate(${x - fixSize * unit}, ${y - fixSize * unit})`);
        }
        const icon = el.querySelector('svg');
        if (icon) {
            icon.setAttribute('width', fixSize * unit);
            icon.setAttribute('height', fixSize * unit);
        }
        const name = el.querySelector('.fix-name');
        if (name) {
            name.setAttribute('x', 2 * unit);
            name.setAttribute('y', -2 * unit);
            name.setAttribute('font-size', fixFontSize * unit);
            name.setAttribute('stroke-width', halo);
        }
        const type = el.querySelector('.fix-type-label');
        if (type) {
            type.setAttribute('x', 2 * unit);
            type.setAttribute('y', (fixFontSize * 0.72 + 2) * unit);
            type.setAttribute('font-size', fixFontSize * 0.56 * unit);
            type.setAttribute('stroke-width', halo);
        }
    });
}

airportSelector.addEventListener('change', () => {
    document.getElementById('airport-dropdown-app').value = airportSelector.value
    // ATASOFT: re-scope the alert engine to the field that is now open, and
    // move the wind readout straight away. Waiting for the next 3 s data poll
    // left the previous airport's alerts and wind on screen (and its sounds
    // armed) for a few seconds after the switch.
    setActiveStation(airportSelector.value);
    setWinds();
    fetchAtisLetter(airportSelector.value);
});

function updateAirportSelector() {
    loadAirportData(airportSelector);
    groundAircraftElements = {};
    document.querySelectorAll('#ground-container').forEach(cont => {
        loadGroundDisplay(cont.parentElement);
    });
    document.querySelectorAll('#chart-container').forEach(cont => {
        addAirportChart(cont.parentElement);
        previousChartTransform = null;
    });
    document.querySelector('#departures-table tbody').innerHTML = '';
    departuresElements = {};
    departuresTimestamps = {};
    updateDepartures(aircraftData);
    // ATASOFT: the arrivals board is station-driven too (it holds rows for the
    // airports in currentStations), so it has to be cleared here as well -
    // otherwise the previous airport's arrival rows linger until the next
    // data cycle, looking like they belong to the airport just selected.
    document.querySelector('#arrivals-table tbody').innerHTML = '';
    arrivalsElements = {};
    arrivalsTimestamps = {};
    updateArrivals(aircraftData);
    applyFlightBoardToTables();
    loadRunwayOptions();
    MultiselectDropdown();
    generateATIS();
    loadApproachList(airportSelector.value);
    renderRunwayAidToggles(airportSelector.value);
    currentStations = new Set();
    currentStations.add(airportSelector.value);
    // ATASOFT: the DEP/ARR boards are built from currentStations, so fetch the
    // new airport's filed lists immediately instead of leaving the board empty
    // until the normal 10 s refresh window comes round.
    refreshAirportFlights(currentStations, { force: true });
    loadTopDown();
    refreshAutoSquawkButtons();
}

document.getElementById('airport-dropdown-app').addEventListener('change', () => {
    loadApproachList(document.getElementById('airport-dropdown-app').value);
    airportSelector.value = document.getElementById('airport-dropdown-app').value
    updateAirportSelector()
});

/**
 * ATASOFT: does this build ship a chart for the field?
 *
 * GroundOffsets is the list the whole map is drawn from - the ground view, the
 * labels, the runway aids and the zoom limits all read `GroundOffsets[folder]`
 * - and `public/assets/maps/<ICAO>/GROUND.svg` exists for exactly those codes.
 * AirportInfo also names IBAR, which has no chart folder and no offset: opening
 * it fetched maps/IBAR/GROUND.svg (404) and then every later render that did
 * `GroundOffsets['IBAR'].zoom` threw, taking the scope down. This predicate is
 * the one place that answers "can the radar actually show this field?".
 */
function hasGroundChart(folder) {
    return Object.prototype.hasOwnProperty.call(GroundOffsets, String(folder || '').toUpperCase());
}

/**
 * ATASOFT: the chart offset of a field, or a neutral one.
 *
 * Used by the code that runs every render (ground labels, chart rotation). It
 * used to read `GroundOffsets[field].r` directly, so one field without an entry
 * threw a TypeError on EVERY data cycle - the scope stopped updating instead of
 * drawing one label slightly off. The neutral value draws the chart unrotated at
 * zoom 1, which is what an unmapped field should look like.
 */
const NEUTRAL_GROUND_OFFSET = { zoom: 1, x: 0, y: 0, r: 0 };
function groundOffsetFor(folder) {
    return groundOffsetsMap.get(folder) || NEUTRAL_GROUND_OFFSET;
}

// ---------------------------------------------------------------------------
// ATASOFT: EVERY FIELD'S GROUND CHART, MOUNTED ONCE.
//
// The map used to hold exactly ONE ground chart - the open field's - so an
// airport's pavement only existed while that airport was selected, and every
// switch fetched, re-parsed and re-appended the whole chart (written back
// through `boundaries-svg.innerHTML +=`, which re-serialises the entire world
// map each time). A controller looking at a sector should see the fields inside
// it, not one diagram at a time:
//
//   - every field that HAS a chart (GroundOffsets is exactly the list the chart
//     folders ship with - see hasGroundChart) is mounted ONCE, as its own
//     <svg id="groundview-svg-ICAO"> inside that field's chart-offset group;
//   - the open field's chart goes in first, the rest follow on a short stagger
//     so the scope never stalls parsing 1.3 MB of drawing in one frame, and the
//     fields nearest it fill in first;
//   - GROUND shows/hides them all together;
//   - opening another airport mounts NOTHING: its chart is already there. The
//     approach line and the approach charts are the only per-field drawings.
const groundChartElements = new Map(); // ICAO -> mounted <svg>
const groundChartPending = new Map(); // ICAO -> in-flight promise
const GROUND_CHART_STAGGER_MS = 120;
let groundChartQueueTimer = null;
let groundChartQueueRunning = false;

/** Every field this build ships a ground chart for. */
function groundChartFields() {
    return Object.keys(GroundOffsets).filter(hasGroundChart);
}

/** Charts stay visible; GROUND now toggles the split ground view. */
function applyGroundChartVisibility() {
    for (const chart of groundChartElements.values()) {
        chart.style.display = groundViewVisible ? 'block' : 'none';
    }
    scheduleRunwayNumberRedraw();
}

/** Mount one field's clean concrete/asphalt radar chart from public/assets/radar-charts. */
function mountRadarChart(folder, placement) {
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
    groundChartElements.set(icao, wrap);
    scheduleRunwayNumberRedraw();
    return wrap;
}

/** Mount one field's chart (idempotent, one request in flight per field). */
function ensureGroundChart(folder) {
    const icao = String(folder || '').toUpperCase();
    // ATASOFT: no chart for this field - do not request one (the 404 was the
    // first half of the crash that took the scope down).
    if (!hasGroundChart(icao)) return Promise.resolve(null);
    const mounted = groundChartElements.get(icao);
    if (mounted) return Promise.resolve(mounted);
    if (groundChartPending.has(icao)) return groundChartPending.get(icao);

    const placement = RadarChartPlacements[icao];
    if (placement) {
        try {
            const chart = mountRadarChart(icao, placement);
            const resolved = Promise.resolve(chart);
            groundChartPending.set(icao, resolved);
            resolved.finally(() => groundChartPending.delete(icao));
            return resolved;
        } catch (err) {
            console.warn('[ATASOFT] radar chart for', icao, 'did not load:', err.message);
            return Promise.resolve(null);
        }
    }

    return Promise.resolve(null);
}

/**
 * Mount the charts that are not on the map yet - nearest to `priorityField`
 * first, one per stagger, so panning and zooming stay responsive while the rest
 * of the world's pavement arrives.
 */
function mountAllGroundCharts(priorityField) {
    if (groundChartQueueRunning) return;
    const station = String(priorityField || (airportSelector ? airportSelector.value : '') || '').toUpperCase();
    const centre = GroundOffsets[station] || null;
    const fields = groundChartFields().filter(icao => !groundChartElements.has(icao));
    if (!fields.length) return;

    if (centre) {
        const distance = (icao) => {
            const off = GroundOffsets[icao];
            return off ? Math.hypot(off.x - centre.x, off.y - centre.y) : Infinity;
        };
        fields.sort((a, b) => distance(a) - distance(b));
    }

    groundChartQueueRunning = true;
    const step = () => {
        const icao = fields.shift();
        if (!icao) {
            groundChartQueueRunning = false;
            groundChartQueueTimer = null;
            return;
        }
        ensureGroundChart(icao).finally(() => {
            groundChartQueueTimer = setTimeout(step, GROUND_CHART_STAGGER_MS);
        });
    };
    step();
}

function loadAirportData(airportSelector) {
    const folder = airportSelector.value;

    // 9.1.2: follow the selected field in the ground view when it is open,
    // and keep the clean gold chart mounted on the radar for every field.
    refreshGroundView(folder);
    ensureGroundChart(folder);
    mountAllGroundCharts(folder);

    const stationCenter = stationMap.get(folder) || folder;
    // ATASOFT: an unknown folder used to throw here, which the ground layer's
    // own .catch turned into an "Error loading groundview" alert - for a label,
    // not for anything that had actually failed to load. Fall back to the
    // station's own code and the tower-only default.
    const stationMeta = airportInfo[folder];
    const stationType = stationMeta && stationMeta.frequency && stationMeta.frequency.CTR != null ? 'CTR' : 'TWR';
    document.querySelector('#station-info').innerHTML = `${stationCenter}-${stationType} (${currentAtisCode})`
    /*
    document.querySelector('#station-info').innerHTML = `
        ${stationCenter}-${stationType}
        <select id="station-type">
            <option value="CTR">null</option>
            <option value="GND">null</option>
        </select>
        `;*/
}

function loadGroundChartSVG(airportSelector, cont) {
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
                    el.setAttribute('stroke', CHART_PANEL_TAXIWAY_LINE);
                    el.setAttribute('stroke-width', 0.03 * groundCurrentZoom / groundOffsetsMap.get(folder).zoom);
                });
            }

            document.addEventListener('wheel', () => {
                const taxiwaysLines = getLayer('Taxiway Lines');
                if (taxiwaysLines) {
                    taxiwaysLines.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                        el.setAttribute('stroke-width', 0.03 * groundCurrentZoom / groundOffsetsMap.get(folder).zoom);
                    });
                }
            })

            // Style Taxiways
            const taxiways = getLayer('Taxiways / Ramps');
            if (taxiways) {
                taxiways.querySelectorAll('path, rect, circle, polygon, polyline, ellipse').forEach(el => {
                    el.removeAttribute('fill');
                    el.removeAttribute('style');
                    el.setAttribute('fill', CHART_PANEL_TAXIWAY_FILL);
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
                    el.setAttribute('fill', CHART_PAVEMENT_FILL);
                    el.setAttribute('stroke', 'none');
                    el.setAttribute('stroke-width', 0.5 * groundCurrentZoom);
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
                applyChartLabelScale(taxiwaysSVG, { minPx: TAXIWAY_LABEL_MIN_PX, maxPx: TAXIWAY_LABEL_MAX_PX });
                textElements.forEach(el => {
                    el.style.setProperty('fill', TAXIWAY_LABEL_COLOR, 'important');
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

//tool to rotate taxiway labels
function updateTaxiwayLabelRotation(cameraRotationDeg) {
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

function downloadModifiedTaxiwaysSVG(filename = 'TAXIWAYS.svg') {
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

timeButton.addEventListener('click', () => {
    zuluTime = !zuluTime;
    timeButton.textContent = zuluTime ? 'UTC' : 'LOCAL';
    updateTime();
});

airspaceBoundsCheck.addEventListener('change', () => {
    settingsAirspaceBounds = airspaceBoundsCheck.checked;
    // boundaries.svg is fetched and injected asynchronously (see below), so
    // this may run before it exists - guard instead of throwing.
    const boundsSvg = document.getElementById('boundaries-svg');
    if (boundsSvg) boundsSvg.style.display = settingsAirspaceBounds ? 'block' : 'none';
    try { localStorage.setItem('atasoft_airspace_bounds', String(settingsAirspaceBounds)); } catch (_) {}
});

fontSizeInput.addEventListener('change', () => {
    labelFontSize = clampLabelPx(parseFloat(fontSizeInput.value) / 10);
    try { localStorage.setItem('atasoft_font_size', String(labelFontSize)); } catch (_) {}
    updateAircraftLayer(aircraftData);
});

fontSizeInputGround.addEventListener('change', () => {
    groundLabelFontSize = clampLabelPx(parseFloat(fontSizeInputGround.value) / 10);
    try { localStorage.setItem('atasoft_font_size_ground', String(groundLabelFontSize)); } catch (_) {}
    document.querySelectorAll('#ground-container').forEach(cont => {
        updateGroundAircraftLayer(aircraftData, cont);
    });
});

// ATASOFT: how close to the ground the scope has to be for on-ground aircraft to
// show a data block (see LABEL_GROUND_SHOW_NM_DEFAULT). Applied immediately, so
// the effect is visible while the field is being tuned.
groundNmInput.addEventListener('change', () => {
    labelGroundShowNm = sanitizeGroundShowNm(parseFloat(groundNmInput.value));
    try { localStorage.setItem('atasoft_ground_show_nm', String(labelGroundShowNm)); } catch (_) {}
    updateAircraftLayer(aircraftData);
});

fixFontSizeInput.addEventListener('change', () => {
    fixFontSize = parseFloat(fixFontSizeInput.value) / 10;
    try { localStorage.setItem('atasoft_fix_font_size', String(fixFontSize)); } catch (_) {}
    if (settingsDrawFixes) drawFixes();
});

fixSizeInput.addEventListener('change', () => {
    fixSize = parseFloat(fixSizeInput.value) / 10;
    try { localStorage.setItem('atasoft_fix_size', String(fixSize)); } catch (_) {}
    if (settingsDrawFixes) drawFixes();
});

const fixColorSelect = document.getElementById('fix-color-mode');
if (fixColorSelect) {
    fixColorSelect.value = fixColorMode;
    fixColorSelect.addEventListener('change', () => {
        fixColorMode = ['type', 'classic', 'contrast'].includes(fixColorSelect.value) ? fixColorSelect.value : 'type';
        try { localStorage.setItem('atasoft_fix_color_mode', fixColorMode); } catch (_) {}
        if (settingsDrawFixes) drawFixes();
    });
}

const fixLabelsToggle = document.getElementById('fix-labels-toggle');
if (fixLabelsToggle) {
    fixLabelsToggle.checked = fixShowLabels;
    fixLabelsToggle.addEventListener('change', () => {
        fixShowLabels = fixLabelsToggle.checked;
        try { localStorage.setItem('atasoft_fix_show_labels', String(fixShowLabels)); } catch (_) {}
        if (settingsDrawFixes) drawFixes();
    });
}

const fixTypeLabelsToggle = document.getElementById('fix-type-labels-toggle');
if (fixTypeLabelsToggle) {
    fixTypeLabelsToggle.checked = fixShowTypes;
    fixTypeLabelsToggle.addEventListener('change', () => {
        fixShowTypes = fixTypeLabelsToggle.checked;
        try { localStorage.setItem('atasoft_fix_show_types', String(fixShowTypes)); } catch (_) {}
        if (settingsDrawFixes) drawFixes();
    });
}

groundAircraftButton.addEventListener('click', () => {
    groundAircraftHidden = !groundAircraftHidden;
    document.querySelectorAll('.aircraft-group').forEach(group => {
        group.style.display = groundAircraftHidden && group.getAttribute('isOnGround') == 'true' ? 'none' : 'block';
    });
    groundAircraftButton.style.background = !groundAircraftHidden ? '#3e3e3e' : '#303030';
    groundAircraftButton.style.border = !groundAircraftHidden ? '3px solid #4B5DA3' : 'none';
});

groundButton.addEventListener('click', () => {
    // 9.1.3: GROUND toggles the split ground view. The radar stays on the
    // left with its own zoom/pan; the ground radar opens on the right.
    toggleGroundView(airportSelector.value);
});

displayButton.addEventListener('click', () => {
    // The side display and the ground split share the right half; opening
    // one closes the other instead of stacking two panes.
    if (isGroundViewOpen()) closeGroundView();
    if (sideDisplay.style.width == '100vw') {
        expandCollapse();
        return;
    }
    if (container.style.width == '50vw') {
        displayButton.style.left = '10px';
        container.style.width = '100vw';
        sideDisplay.style.width = '0';
        fullWideButton.style.display = 'none';
        sidePanelContent.style.display = 'none';
        resizer.style.width = '0';
        displayButton.innerText = '▶';
    } else {
        displayButton.style.left = `${(window.innerWidth / 2) + 10}px`;
        container.style.width = '50vw';
        sideDisplay.style.width = '50vw';
        fullWideButton.style.display = 'block';
        sidePanelContent.style.display = 'flex';
        resizer.style.width = '1px';
        displayButton.innerText = '◀';
    }
});

fullWideButton.addEventListener('click', () => {
    expandCollapse();
});

function expandCollapse() {
    if (sideDisplay.style.width == '100vw') {
        displayButton.style.left = `${(window.innerWidth / 2) + 10}px`;
        container.style.width = '50vw';
        sideDisplay.style.width = '50vw';
        resizer.style.width = '1px';
        fullWideButton.style.display = 'block';
    } else {
        displayButton.style.left = `${window.innerWidth - 40}px`;
        container.style.width = '0';
        sideDisplay.style.width = '100vw';
        resizer.style.width = '0';
        fullWideButton.style.display = 'none';
    }
}

sideButton1.addEventListener('click', () => {
    const sideWindow1 = document.getElementById('side-window-1');
    const sideWindow2 = document.getElementById('side-window-2');
    sideWindow1.style.height = sideWindow1.style.height == '50%' ? '100%' : '50%';
    sideWindow2.style.display = sideWindow2.style.display == 'flex' ? 'none' : 'flex';
    sideButton1.innerHTML = sideButton1.innerHTML == '▼' ? '▲' : '▼';
});

sideButton2.addEventListener('click', () => {
    const sideWindow1 = document.getElementById('side-window-1');
    const sideWindow2 = document.getElementById('side-window-2');
    sideWindow2.style.height = sideWindow2.style.height == '100%' ? '50%' : '100%';
    sideWindow1.style.display = sideWindow1.style.display == 'none' ? 'flex' : 'none';
    sideButton2.innerHTML = sideButton2.innerHTML == '▼' ? '▲' : '▼';
});

function toggleSettingsPanel() {
    const overlay = document.getElementById('settings-overlay');
    if (!overlay) return;
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
    const topButton = document.getElementById('settings-top-button');
    if (topButton) topButton.setAttribute('aria-expanded', String(overlay.classList.contains('show')));
}
settingsButton.addEventListener('click', toggleSettingsPanel);
settingsButton.setAttribute('role', 'button');
settingsButton.setAttribute('tabindex', '0');
settingsButton.setAttribute('aria-label', 'Open radar settings');
settingsButton.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleSettingsPanel();
});
const settingsTopButton = document.getElementById('settings-top-button');
if (settingsTopButton) settingsTopButton.addEventListener('click', toggleSettingsPanel);

// ---------------------------------------------------------------------------
// ATASOFT: Online ATC controllers — fetched from controllers.php (proxies
// AWDEV /controllers). Shows a floating overlay card list + SVG map labels.
// Polling starts when the overlay opens and stops when it closes.
// ---------------------------------------------------------------------------
let atcData = [];
// The roster is the ONLY proof that Tower/Ground is online. An old list is not
// proof either: if controllers.php stops answering, a position that has since
// gone offline would keep being named as a handoff target. Keep the last good
// list for the map, but stop treating its staffed positions as current after
// this age.
let atcRosterLoadedAt = 0;
const ATC_ROSTER_STALE_MS = 20000;
let atcPollingInterval = null;
let openAtcPopoverAirport = null;

/** Resolve a centre code (IRCC/IOCC/IBCC) to the field whose map button owns
 *  the airspace. This is the same rule Settings -> My Position uses. */
function atcFieldFor(code) {
    const known = [...groundOffsetsMap.keys()];
    const current = airportSelector ? String(airportSelector.value || '') : '';
    return airspaceFieldFor(code, known, current) || String(code || '').toUpperCase();
}

/** The controller names and queue handles above come from a third-party feed. */
function atcText(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

async function fetchControllers() {
    if (ATASOFT_GUEST) return;
    try {
        const res = await fetch(`${apiBase}/controllers.php`);
        if (!res.ok) return;
        const data = await res.json();
        // controllers.php answers [] when its upstream is unavailable, so an
        // empty array is not evidence that nobody is online and must not clear
        // the last good roster.
        if (Array.isArray(data) && data.length) {
            atcData = data;
            atcRosterLoadedAt = Date.now();
            renderAtcOverlay(atcData);
            renderAtcMapLabels(atcData);
            // The positions in this list are what decides whether flight-plan
            // amendments are allowed, so a change here re-checks every open row.
            applyAmendmentLocks();
            // AUTO SQK is stricter than a plain amendment (GND/TWR, or a CTR
            // covering both offline), so it follows the same roster update.
            refreshAutoSquawkButtons();
            // ...and it is where a newly claimed position is noticed: the radar
            // configures itself for it once (see handleAtcClaims).
            handleAtcClaims();
        }
    } catch (e) { /* silent fail — radar keeps working */ }
}

// ATASOFT: a position coming online at the worked field is exactly the kind of
// event a controller should not have to spot in a list - one card and one
// spoken call ("IRFD Tower Is Online"). The first poll only seeds the set, so a
// page load with ten controllers already online does not read ten sentences.
let lastStaffedOnline = null;
// The queue position last announced for each position, so a controller who is
// 5th in line hears it once (and again only if the line actually moves).
const lastQueuePlace = new Map();

function announceAtcChanges(active) {
    const now = new Map();
    for (const controller of active) {
        if (!controller || !controller.holder || !controller.airport) continue;
        now.set(`${controller.airport}|${controller.position}`, controller);
    }

    if (lastStaffedOnline === null) {
        lastStaffedOnline = now;
    } else {
        const field = airportSelector ? airportSelector.value : null;
        for (const [key, controller] of now.entries()) {
            if (lastStaffedOnline.has(key)) continue;
            if (atcFieldFor(controller.airport) !== field) continue;
            const label = `${controller.airport}_${controller.position}`;
            scopeToasts.show({
                kind: 'online',
                title: `${label} is online`,
                detail: `${controller.holder} is now controlling ${label}.`,
            });
            announceOnline(label);
        }
        lastStaffedOnline = now;
    }

    const myName = localAtcName();
    if (!myName) return;
    const wanted = myName.trim().toLowerCase();
    const seen = new Set();
    for (const controller of active) {
        if (!controller || !controller.holder || !Array.isArray(controller.queue)) continue;
        const place = controller.queue.findIndex(name => String(name || '').trim().toLowerCase() === wanted);
        if (place < 0) continue;
        const key = `${controller.airport}|${controller.position}`;
        seen.add(key);
        if (lastQueuePlace.get(key) !== place) {
            lastQueuePlace.set(key, place);
            const label = `${controller.airport}_${controller.position}`;
            scopeToasts.show({
                kind: 'queue',
                title: `Queued - ${label}`,
                detail: `You are ${ordinal(place + 1)} in line for ${label}.`,
            });
            announceQueue(label, place + 1);
        }
    }
    for (const key of [...lastQueuePlace.keys()]) {
        if (!seen.has(key)) lastQueuePlace.delete(key);
    }
}

function renderAtcOverlay(data) {
    const container = document.getElementById('atc-list-container');
    const countEl = document.getElementById('atc-online-count');
    if (!container || !countEl) return;

    const active = data.filter(c => c && c.holder && c.airport);
    announceAtcChanges(active);
    countEl.textContent = `(${active.length} Active)`;
    const atcButton = document.getElementById('atc-button');
    if (atcButton) atcButton.textContent = active.length ? `ONLINE ATCS (${active.length})` : 'ONLINE ATCS';

    if (!active.length) {
        container.innerHTML = '<div class="atc-empty">No active controllers online.</div>';
        return;
    }

    // Group by the FIELD the position works, not by the raw code: IRCC CTR is
    // the centre over IRFD and IOCC CTR is the centre over ITKO. The old list
    // filtered on groundOffsetsMap.has(airport), so those two centres vanished
    // from the IRFD/ITKO ATCS buttons entirely.
    const groups = new Map();
    for (const c of active) {
        const field = atcFieldFor(c.airport);
        if (!groups.has(field)) groups.set(field, []);
        groups.get(field).push(c);
    }
    const current = airportSelector ? String(airportSelector.value || '').toUpperCase() : '';
    const ordered = [...groups.entries()].sort((a, b) => {
        if (a[0] === current) return -1;
        if (b[0] === current) return 1;
        return a[0].localeCompare(b[0]);
    });

    container.innerHTML = ordered.map(([field, controllers]) => {
        const cards = controllers.map(c => {
            const queue = Array.isArray(c.queue) ? c.queue.filter(Boolean).map(String) : [];
            const position = String(c.position || 'UNK').toUpperCase().replace(/[^A-Z]/g, '') || 'UNK';
            return `
                <div class="atc-card">
                    <div class="atc-card-header">
                        <span class="atc-airport-code">${atcText(c.airport || field)}</span>
                        <span class="atc-position-pill atc-pos-${position}">${atcText(position)}</span>
                    </div>
                    <div class="atc-holder"><span class="atc-holder-dot" aria-hidden="true"></span>${atcText(c.holder)}</div>
                    <div class="atc-queue-info${queue.length ? '' : ' is-empty'}">
                        <span class="atc-queue-badge">${queue.length} waiting</span>
                        <span class="atc-queue-next">${queue.length ? `next ${atcText(queue[0])}` : 'no queue'}</span>
                    </div>
                </div>`;
        }).join('');
        return `
            <section class="atc-group">
                <header class="atc-group-head">
                    <span class="atc-group-code"><span class="atc-online-dot" aria-hidden="true"></span>${atcText(field)}</span>
                    <span class="atc-group-count">${controllers.length} online</span>
                </header>
                ${cards}
            </section>`;
    }).join('');
}

// ATASOFT: one compact "[ICAO] ATCS (n)" button per airport with active
// controllers, instead of one overlapping text label per controller. Click
// to expand a small popover listing that airport's positions, grouped -
// matches real ATC24 Radar airport buttons in spirit (click to reveal,
// nothing permanently covering the map).
//
// WHERE IT SITS: at the airport's OWN position, taken from GroundOffsets.js.
// Those x/y values ARE world map units - the very same numbers centre.js and
// emergency.js use to place a field (see airportPoints in centre.js, and the
// ground view's viewBox). They are NOT centimetres or percent: dividing them
// by 100 (which this code did) collapsed every airport onto the map origin,
// which is why the whole board's ATC buttons used to stack up in one spot a
// few units from (0, 0) instead of sitting on their own fields. The button is
// nudged a few screen pixels below/right of the reference point so it never
// covers the pavement. Buttons whose boxes would collide - two fields close
// together at a wide zoom - are pushed straight down a line at a time, so no
// two labels can ever be drawn on top of each other.
function renderAtcMapLabels(data) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    svg.querySelectorAll('.atc-label-group').forEach(el => el.remove()); // legacy cleanup

    let layer = document.getElementById('atc-airport-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'atc-airport-layer');
        svg.appendChild(layer);
    }
    layer.innerHTML = '';

    const byField = new Map();
    data.filter(c => c.holder && c.airport).forEach(c => {
        const field = atcFieldFor(c.airport);
        if (!field || !groundOffsetsMap.has(field)) return;
        if (!byField.has(field)) byField.set(field, []);
        byField.get(field).push(c);
    });
    if (byField.size === 0) { openAtcPopoverAirport = null; return; }

    const NS = 'http://www.w3.org/2000/svg';
    const u = getWorldUnitsPerPixel();

    // Boxes already placed, in world units: { x, y, w, h } with y at the TOP.
    const placedBoxes = [];
    const overlaps = (box) => placedBoxes.some(p =>
        box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y);

    for (const [icao, controllers] of byField.entries()) {
        const field = groundOffsetsMap.get(icao);
        if (!field) continue;
        const label = `${icao} ATCS (${controllers.length})`;
        // Readable at a glance: the old 8.5 px caption was the smallest text on
        // the scope. 11.5 px matches a data block's secondary line.
        const w = (label.length * 6.6 + 12) * u, h = 19 * u;
        const anchorX = field.x + 10 * u;
        let anchorY = field.y + 26 * u; // box bottom edge = anchor, so it hangs under the field
        let box = { x: anchorX, y: anchorY - h, w, h };
        for (let guard = 0; guard < 12 && overlaps(box); guard++) {
            anchorY += h + 3 * u;
            box = { x: anchorX, y: anchorY - h, w, h };
        }
        placedBoxes.push(box);

        const btn = document.createElementNS(NS, 'g');
        btn.classList.add('atc-airport-btn');
        btn.setAttribute('transform', `translate(${anchorX}, ${anchorY})`);

        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', 0); rect.setAttribute('y', -h);
        rect.setAttribute('width', w); rect.setAttribute('height', h);
        rect.setAttribute('rx', 3 * u);
        btn.appendChild(rect);

        const text = document.createElementNS(NS, 'text');
        text.setAttribute('x', w / 2); text.setAttribute('y', -h / 2 + 4.2 * u);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', 11.5 * u);
        text.setAttribute('font-weight', '700');
        text.textContent = label;
        btn.appendChild(text);

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openAtcPopoverAirport = openAtcPopoverAirport === icao ? null : icao;
            renderAtcMapLabels(atcData);
        });
        layer.appendChild(btn);

        if (openAtcPopoverAirport === icao) {
            const pop = document.createElementNS(NS, 'g');
            pop.classList.add('atc-airport-popover');
            pop.setAttribute('transform', `translate(${anchorX}, ${anchorY + 4 * u})`);

            const lineH = 15 * u;
            const popW = Math.max(w, 156 * u);
            const popH = lineH * controllers.length + 10 * u;
            const prect = document.createElementNS(NS, 'rect');
            prect.setAttribute('x', 0); prect.setAttribute('y', 0);
            prect.setAttribute('width', popW); prect.setAttribute('height', popH);
            prect.setAttribute('rx', 3 * u);
            pop.appendChild(prect);

            controllers.forEach((c, i) => {
                const t = document.createElementNS(NS, 'text');
                t.setAttribute('x', 7 * u);
                t.setAttribute('y', (i + 1) * lineH);
                t.setAttribute('font-size', 10.5 * u);
                t.textContent = `${c.airport || icao} ${c.position || 'UNK'} · ${c.holder}`;
                pop.appendChild(t);
            });
            layer.appendChild(pop);
        }
    }
}

// ATASOFT: the map decorations whose size is set once, in world units, from
// "world units per screen pixel" (the ATC buttons and the wind readout). Zooming
// changes that ratio, so a decoration drawn at the old ratio grows with the map
// until something redraws it - the reported "elements not scaling properly when
// zooming". A wheel sends a burst of events, so coalesce them into one redraw
// just after the burst. setTimeout (not rAF): a background tab pauses rAF, and
// these labels would then be left at the old size.
let mapDecorRedrawHandle = 0;
function refreshMapDecorationsForZoom() {
    if (mapDecorRedrawHandle) return;
    mapDecorRedrawHandle = setTimeout(() => {
        mapDecorRedrawHandle = 0;
        if (!document.getElementById('map-svg')) return;
        if (atcData.length) renderAtcMapLabels(atcData);
        const icao = airportSelector ? airportSelector.value : null;
        if (icao) drawAirportWindArrow(icao, getAirportWind(icao));
    }, 50);
}

// ---------------------------------------------------------------------------
// ATASOFT: who may amend a flight plan.
//
// Amending a flight - the cleared level, runway, SID, stand, remarks and the
// cleared tick - is a controller action, and the panel's own board is shared
// with every other controller working that flight. So the radar checks the
// identity below against the SAME online-controller feed the ATC buttons come
// from (controllers.php): if that name does not hold a position for the
// flight's airport, every controller-entered cell is read-only. The squawk is
// part of the same rule now: no position, no write.
//
// Nothing is invented here either way: no name set, or no position on the feed,
// both mean "not confirmed" - which is the read-only side. The same rule is
// enforced server-side in flightboard.php, so a hand-made POST cannot skip it.
// ---------------------------------------------------------------------------
const ATC_NAME_KEY = 'atasoft_atc_name';
const AMENDMENT_COLUMNS = ['climb', 'fl', 'rwy', 'sid', 'stand', 'rmk', 'squawk'];

// ATASOFT: the controller name is no longer typed. It comes from the signed-in
// Discord account through Bloxlink, so the roster match cannot be spoofed by
// editing a local field. The manual value remains only as a legacy fallback for
// a page that is somehow rendered outside the sign-in gate.
function linkedAtcName() {
    const linked = (typeof window !== 'undefined' && window.ATASOFT_SESSION)
        ? window.ATASOFT_SESSION.roblox_name
        : '';
    return String(linked || '').trim().slice(0, 24);
}

function localAtcName() {
    const linked = linkedAtcName();
    if (linked) return linked;
    try { return (localStorage.getItem(ATC_NAME_KEY) || '').trim(); } catch (_) { return ''; }
}

function setLocalAtcName(name) {
    const linked = linkedAtcName();
    if (linked) return linked;
    const clean = String(name || '').trim().slice(0, 24);
    try {
        if (clean) localStorage.setItem(ATC_NAME_KEY, clean);
        else localStorage.removeItem(ATC_NAME_KEY);
    } catch (_) {}
    return clean;
}

/** The positions the online-controller feed reports for this user right now. */
function myAtcPositions() {
    const name = localAtcName().toLowerCase();
    if (!name) return [];
    return atcData.filter(c => c && c.holder && String(c.holder).toLowerCase() === name);
}

/**
 * The claim check the flight board asks before it lets anyone amend a flight.
 * Mirrors flightboard.php's own rule exactly: a position at one of the
 * flight's airports, or a CTR position (which covers the field by definition);
 * with no airports known, any held position is all that can be checked.
 */
function atcClaimFor(airports) {
    const name = localAtcName();
    if (!name) {
        return {
            held: false, who: '',
            reason: 'Set your ATC24 name in Settings so the radar can check your controlling position',
        };
    }
    // The rule itself lives in flightBoard.js (claimFromPositions) so the client
    // and the verification tool ask exactly the same question.
    return claimFromPositions(myAtcPositions(), airports, name);
}

/** Pushes one control's read-only state + explanation, including the
 *  squawk cell. */
function setAmendmentLock(input, permission, label) {
    if (!input) return;
    if (permission.held) {
        input.readOnly = false;
        input.setAttribute('aria-readonly', 'false');
        input.classList.remove('ops-locked');
        if (input.dataset.lockTitle) {
            input.title = input.dataset.lockTitle;
            delete input.dataset.lockTitle;
        } else {
            input.removeAttribute('title');
        }
    } else {
        if (input.readOnly !== true && !input.dataset.lockTitle) input.dataset.lockTitle = input.title || '';
        input.readOnly = true;
        input.setAttribute('aria-readonly', 'true');
        input.classList.add('ops-locked');
        input.title = `${label} is read-only: ${permission.reason}. Claim a position for this field to edit it.`;
    }
}

/**
 * Applies the amendment rule to every open board row and to the aircraft
 * panel's OPS card. Runs on every data cycle and whenever the ATC list or the
 * name setting changes, so a position claimed (or given up) mid-shift takes
 * effect without a reload.
 */
function applyAmendmentLocks() {
    document.querySelectorAll('#departures-table tbody tr, #arrivals-table tbody tr').forEach(row => {
        if (!row.dataset || !row.dataset.flightKey) return;
        const permission = getFlightAmendmentPermission({
            dep: row.dataset.opsDep || '', arr: row.dataset.opsArr || '',
        });
        for (const column of AMENDMENT_COLUMNS) {
            const input = row.querySelector(`input[name="${column}"]`);
            if (input) setAmendmentLock(input, permission, column.toUpperCase());
        }
        const cleared = row.querySelector('input[name="c"]');
        if (cleared) {
            cleared.disabled = !permission.held;
            cleared.classList.toggle('ops-locked', !permission.held);
            cleared.title = permission.held
                ? 'Mark this flight cleared'
                : `Cleared tick is read-only: ${permission.reason}. Claim a position for this field to edit it.`;
        }
    });

    const card = document.getElementById('flight-ops-container');
    const flInput = card && card.querySelector('#flight-ops-fl');
    if (flInput) {
        const permission = getFlightAmendmentPermission({
            dep: flInput.dataset.opsDep || '', arr: flInput.dataset.opsArr || '',
        });
        setAmendmentLock(flInput, permission, 'FL');
    }

    // The OPS card's squawk is the same controller-entered field as a board
    // row's squawk: lock it with the rest when the user holds no seat.
    const sqInput = card && card.querySelector('#flight-ops-squawk');
    if (sqInput) {
        const permission = getFlightAmendmentPermission({
            dep: flInput ? (flInput.dataset.opsDep || '') : '',
            arr: flInput ? (flInput.dataset.opsArr || '') : '',
        });
        setAmendmentLock(sqInput, permission, 'SQUAWK');
    }

    updateClaimStatus();
}

/** The one-line answer to "can I amend flights?", shown in Settings. */
function updateClaimStatus() {
    const el = document.getElementById('atasoft-claim-status');
    if (!el) return;
    const name = localAtcName();
    // The most recent refusal (if it is recent) is appended: it is the answer to
    // "why did that cell not take my typing?", in the panel the setting lives in.
    const blocked = getLastAmendmentBlock();
    const blockNote = blocked && (Date.now() - blocked.at) < 60000
        ? ` Last refusal: ${blocked.label || blocked.field || 'amendment'} - ${blocked.reason}.`
        : '';
    if (!name) {
        el.textContent = 'not set';
        el.className = 'atasoft-claim-status';
        el.title = 'Amendments to a flight plan, including the squawk, are read-only until a position is held.' + blockNote;
        return;
    }
    const mine = myAtcPositions();
    if (!mine.length) {
        el.textContent = 'no position';
        el.className = 'atasoft-claim-status atasoft-claim-status--no';
        el.title = `ATC24 does not show ${name} holding a controlling position right now.` + blockNote;
        return;
    }
    const held = mine.map(p => `${p.airport || '?'} ${p.position || '?'}`).join(', ');
    el.textContent = held;
    el.className = 'atasoft-claim-status atasoft-claim-status--yes';
    el.title = `${name} is shown as ${held} - flight-plan amendments at those fields are enabled.` + blockNote;
}

setFlightBoardClaimProvider(atcClaimFor);

// ---------------------------------------------------------------------------
// ATASOFT: a claimed ATC24 position sets the radar up for it.
//
// Claiming on ATC24 ("IOCC CTR", "IRFD TWR") used to leave this radar exactly
// as it was: the controller then had to open the right field, switch Centre Mode
// on, pick the sector and set Settings -> My Position by hand. The online ATC
// list already says what he is working, so the radar now applies it in one go:
//
//   - a CTR claim opens the field whose airspace it publishes (IOCC -> ITKO)
//     and turns Centre Mode on for it;
//   - a field position (TWR / APP / GND / DEL) opens that field and leaves
//     Centre Mode off;
//   - Settings -> My Position is set to the claimed position, so the scope
//     alerts keep working even while the roster lags behind the claim.
//
// WHEN it acts matters: only for a position this browser has not already
// configured itself for (kept in CLAIM_APPLIED_KEY). A reload, or the same
// claim polled again eight seconds later, must not yank the station back from
// wherever the controller has since navigated to; and the FIRST poll of a page
// is compared against that stored answer, so claiming on ATC24 and only then
// opening/refreshing the radar still works.
//
// The decisions are pure and tested (src/positionClaim.js); this block is the
// side effects: station, Centre Mode, My Position, chime, card.
// ---------------------------------------------------------------------------
const CLAIM_APPLIED_KEY = 'atasoft_claim_applied_v1';

function loadAppliedClaims() {
    try {
        const raw = localStorage.getItem(CLAIM_APPLIED_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return { name: '', keys: [] };
        return {
            name: String(parsed.name || ''),
            keys: Array.isArray(parsed.keys) ? parsed.keys.map(String) : [],
        };
    } catch (_) {
        return { name: '', keys: [] };
    }
}

function saveAppliedClaims(name, keys) {
    try {
        localStorage.setItem(CLAIM_APPLIED_KEY, JSON.stringify({
            name: String(name || ''),
            keys: (Array.isArray(keys) ? keys : []).map(String),
        }));
    } catch (_) { /* private mode: the claim still applies this session */ }
}

function forgetAppliedClaims() {
    try { localStorage.removeItem(CLAIM_APPLIED_KEY); } catch (_) {}
}

/** Opens the claimed field, sets Centre Mode and My Position, then says so. */
function applyClaimToRadar(claim, plan, name) {
    // ATASOFT: only move to a field the airport menu actually offers. Setting
    // the selector to a code with no option leaves it on '' (or on a code with
    // no chart), and the next render throws on GroundOffsets[field] - a broken
    // scope for a claim, which is the one thing this feature must never do. A
    // field that cannot be opened keeps the open one; the card says so.
    const target = plan.station;
    const canOpen = !!target && !!airportSelector && Array.from(airportSelector.options).some((o) => o.value === target);
    const keptField = !!target && !canOpen;
    if (target && airportSelector && airportSelector.value !== target && canOpen) {
        airportSelector.value = target;
        const dropdown = document.getElementById('airport-dropdown-app');
        if (dropdown && Array.from(dropdown.options).some((o) => o.value === target)) dropdown.value = target;
        // The same path the airport menus use, so the chart, the DEF/ARR boards
        // and the alerts all move with it - not just the label.
        updateAirportSelector();
        // The ground chart is re-requested by updateAirportSelector; a failure
        // there must not reach the claim (loadAirportData keeps it in the log).
    }

    applyCentreConfiguration({ enabled: plan.centreMode, airspaceIcao: plan.airspaceIcao || undefined });

    if (plan.position && SCOPE_MANUAL_POSITIONS.includes(plan.position)) {
        scopeAlertSettings.atcPosition = plan.position;
        saveScopeAlertSettings(scopeAlertSettings);
        const select = document.getElementById('scope-position');
        if (select) select.value = plan.position;
    }

    // A different field is a different sector: re-arm the watcher quietly so the
    // traffic already inside the new one is not announced as thirty arrivals.
    scopeNoPositionNotices.clear();
    scopeAirspaceWatcher.setActive(false);
    renderScopeMarks(aircraftData);

    const station = (canOpen ? target : '') || (airportSelector ? airportSelector.value : '');
    const where = plan.unresolved || keptField
        ? `ATC24 does not name a field of this build for ${claim.airport}, so the open field (${station}) was kept.`
        : `Radar set to ${station}${plan.centreMode
            ? ` - Centre Mode ON, airspace ${plan.airspaceIcao || station}`
            : ' - Centre Mode OFF'}.`;

    // A pleasant chime, then the card that explains the change: the radar just
    // moved under the controller's hands, so it has to say why.
    unlockScopeAudio();
    playScopeChime('claim', `ATC24: ${name} holding ${claim.airport} ${claim.position} - ${where}`);
    scopeToasts.show({
        kind: 'claim',
        title: `ATC position detected - ${describeClaim(claim, plan)}`,
        detail: `ATC24 shows ${name} holding ${claim.airport} ${claim.position}. ${where} My Position is now ${plan.position}.`,
    });
    // "You're now IBCC" - the CTR code for a field is the same one the online
    // list publishes (IBTH CTR -> IBCC), so the voice names the station the
    // controller actually sees, not an invented callsign.
    const claimLabel = claim.position === 'CTR'
        ? (centreCodeForField(claim.airport) || `${claim.airport}_CTR`)
        : `${claim.airport}_${claim.position}`;
    announceClaim(claimLabel);
}

/**
 * "ATC24 no longer shows you holding this position" - the card and the chime.
 *
 * Confirmed on TWO consecutive refreshes before anything sounds: controllers.php
 * is a proxy in front of somebody else's feed and can answer with a partial (or
 * temporarily empty) list, and a chime for that would be wrong every time. A
 * position that comes back cancels the pending loss silently.
 *
 * Deliberately not behind the alert switches: unlike a traffic alert this is the
 * scope explaining why it has gone quiet, and it happens once per position - not
 * a preference anyone wants to mute by accident.
 */
const pendingLostClaims = new Set();
// The positions this name was last seen holding. Seeded from the saved claim so
// a page reload with a released position still reports it once.
let heldClaimKeys = null;

function resetHeldClaims() {
    heldClaimKeys = null;
    pendingLostClaims.clear();
}

function reportLostClaims(name, claims) {
    if (heldClaimKeys === null) {
        const applied = loadAppliedClaims();
        heldClaimKeys = new Set(
            applied.name.toLowerCase() === name.toLowerCase() ? applied.keys : [],
        );
    }
    const lost = lostClaims([...heldClaimKeys], claims);
    const lostKeys = new Set(lost.map(claim => `${claim.airport}|${claim.position}`));
    for (const key of [...pendingLostClaims]) {
        if (!lostKeys.has(key)) pendingLostClaims.delete(key);
    }

    for (const claim of lost) {
        const key = `${claim.airport}|${claim.position}`;
        if (!pendingLostClaims.has(key)) {
            pendingLostClaims.add(key);
            continue;
        }
        pendingLostClaims.delete(key);
        heldClaimKeys.delete(key);
        const where = `${claim.airport} ${claim.position}`;
        unlockScopeAudio();
        playScopeChime('lost', `${name}: ATC24 no longer shows ${where}`);
        scopeToasts.show({
            kind: 'lost',
            title: `ATC position ended - ${where}`,
            detail: `ATC24 no longer lists ${name} on ${where}. The radar keeps its last setup; claim the position again to switch the alerts back on.`,
        });
        announceNotice('claim', `ATC position ended - ${where}`, `ATC24 no longer lists ${name} on ${where}.`);
    }

    for (const key of claimKeys(claims)) heldClaimKeys.add(key);
}

/** Compares the online list against the last claim this browser configured for. */
function handleAtcClaims() {
    try {
        const name = localAtcName();
        if (!name) { forgetAppliedClaims(); resetHeldClaims(); return; }
        const claims = claimsForName(atcData, name);
        const keys = claimKeys(claims);
        const applied = loadAppliedClaims();
        const sameName = applied.name.toLowerCase() === name.toLowerCase();
        const previous = sameName ? applied.keys : [];
        const fresh = newClaims(previous, claims);

        // ATASOFT: a position that WAS held and is not held any more. The other
        // half of the claim chime: a controller whose position is released,
        // taken or simply dropped by ATC24 must be told, or the scope goes quiet
        // and looks broken while he is still talking to aircraft.
        reportLostClaims(name, claims);

        if (!fresh.length) {
            // Remember the current set so giving a position up (and claiming it
            // again later) counts as a new claim, without a chime for the loss.
            if (!sameName || !sameClaimKeys(previous, keys)) saveAppliedClaims(name, keys);
            return;
        }

        // Two positions claimed in the same poll (a centre and its ground): the
        // airspace one wins, because it is the one that needs the sector on the
        // scope. The card names the claim that was applied.
        const claim = fresh.find((c) => c.position === 'CTR') || fresh[0];
        const plan = claimRadarPlan(claim, {
            // ATASOFT: only the fields this build can actually draw. A claim is
            // applied by moving the airport selector, and everything downstream
            // (map, ground view, labels, zoom) reads GroundOffsets for that
            // field - so a code in AirportInfo with no chart (IBAR) must never
            // become the plan's station: it fetched a 404 GROUND.svg and then
            // threw on the first render, which looked like the site crashing
            // the moment the position was detected.
            fields: Object.keys(GroundOffsets),
            currentStation: airportSelector ? airportSelector.value : '',
        });
        applyClaimToRadar(claim, plan, name);
        saveAppliedClaims(name, keys);
    } catch (error) {
        // A claim is a convenience: it must never take the radar's data loop
        // down with it.
        console.error('ATC claim handling failed:', error);
    }
}

const atcNameInput = document.getElementById('atasoft-atc-name');
if (atcNameInput) {
    atcNameInput.value = localAtcName();
    const commitName = () => {
        const clean = setLocalAtcName(atcNameInput.value);
        atcNameInput.value = clean;
        applyAmendmentLocks();
        refreshAutoSquawkButtons();
        // ATASOFT: the scope alerts are scoped by this name, so the position is
        // re-resolved at once and the sector re-armed silently (a new name must
        // not chime for traffic that is already inside it).
        scopeNoPositionNotices.clear();
        scopeAirspaceWatcher.setActive(false);
        renderScopeMarks(aircraftData);
        // A new identity is a different claim: forget what the previous name was
        // set up for and let the current one configure the radar (if it holds a
        // position on the list we already have).
        forgetAppliedClaims();
        resetHeldClaims();
        handleAtcClaims();
    };
    atcNameInput.addEventListener('change', commitName);
    atcNameInput.addEventListener('blur', commitName);
    atcNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commitName(); } });
}
updateClaimStatus();

const atcButton = document.getElementById('atc-button');
if (atcButton) {
    atcButton.addEventListener('click', () => {
        const overlay = document.getElementById('atc-overlay');
        if (!overlay) return;
        overlay.classList.toggle('show');
        overlay.style.zIndex = getHighestZIndex() + 1;
    });
}
// ATASOFT: poll continuously (not just while the list panel happens to be
// open) so the per-airport map buttons stay live - controllers.php is
// already cached 6s server-side, so this adds no real extra upstream load.
if (!ATASOFT_GUEST) {
    fetchControllers();
    atcPollingInterval = setInterval(fetchControllers, 8000);
}
document.addEventListener('click', () => {
    if (openAtcPopoverAirport) { openAtcPopoverAirport = null; renderAtcMapLabels(atcData); }
});

document.getElementById('min-tool').addEventListener('click', () => {
    settingsMinToolbar = document.getElementById('min-tool').checked;
    try { localStorage.setItem('atasoft_min_toolbar', String(settingsMinToolbar)); } catch (_) {}
    // A class, not an inline cssText rewrite: the old inline branch had a
    // `right 0` typo and erased every responsive/top-bar rule on toggle. The
    // class keeps the compact look while leaving layout to the stylesheet.
    const topBar = document.getElementById('top-bar');
    if (topBar) topBar.classList.toggle('is-minimal', settingsMinToolbar);
});

// ATASOFT: the Sentence Helper toggle. New setting, off by default; toggling
// it adds or removes only its own container inside the aircraft panel.
const sentenceHelperToggle = document.getElementById('sentence-helper-toggle');
if (sentenceHelperToggle) {
    sentenceHelperToggle.addEventListener('change', () => {
        const on = setSentenceHelperEnabled(sentenceHelperToggle.checked);
        const helper = initSentenceHelper();
        // The helper caches its own on/off flag (so the once-a-second panel
        // refresh does not re-read storage on every pass), which means turning
        // the setting ON has to reach it here - otherwise the toggle only took
        // effect after a reload, and the panel looked like it ignored it.
        helper.setEnabled(on);
        helper.clear();
        if (on && curentAircraftId && aircraftData[curentAircraftId]) {
            helper.render(curentAircraftId, aircraftData[curentAircraftId]);
        }
    });
}

document.getElementById('fix-button').addEventListener('click', () => {
    settingsDrawFixes = document.getElementById('fix-button').checked;
    try { localStorage.setItem('atasoft_draw_fixes', String(settingsDrawFixes)); } catch (_) {}
    if (document.getElementById('fix-button').checked) {
        drawFixes();
    } else {
        document.querySelectorAll('.fix-svg').forEach(el => el.remove());
    }
})

// ---------------------------------------------------------------------
// AUTO SQK
// ---------------------------------------------------------------------
// ATASOFT: AUTO SQK is a surface-control action, not a general board action.
// It is available to a controller actually holding Ground or Tower at the
// worked field. A CTR may use it only while BOTH Ground and Tower are offline
// there (the centre then owns the surface). An APP/DEL seat, a spectator, or a
// CTR with a staffed Ground/Tower has no business issuing a squawk, and the
// button is disabled with the reason in its tooltip.
function autoSquawkPermission() {
    const field = String(airportSelector ? airportSelector.value : '').trim().toUpperCase();
    if (!field) {
        return { allowed: false, reason: 'open the airport you are working first' };
    }
    const name = localAtcName();
    if (!name) {
        return { allowed: false, reason: 'set your ATC24 name and claim a Ground or Tower seat first' };
    }
    const held = positionsHeldForField(atcData, name, field)
        .map(position => String(position || '').trim().toUpperCase())
        .filter(Boolean);
    if (held.includes('GND') || held.includes('TWR')) {
        return { allowed: true, reason: '' };
    }
    if (!held.includes('CTR')) {
        const mine = held.length ? held.join('/') : 'no position';
        return {
            allowed: false,
            reason: `needs Ground or Tower at ${field} (you hold ${mine})`,
        };
    }
    // A centre may only take the surface when nobody else is working it. An
    // unknown/stale roster is not proof that Tower is offline.
    if (!scopeRosterKnown()) {
        return {
            allowed: false,
            reason: 'the online roster is not current, so offline Ground/Tower coverage cannot be confirmed',
        };
    }
    const staffed = staffedPositionsAt(atcData, field)
        .map(position => String(position || '').trim().toUpperCase());
    if (staffed.includes('GND') || staffed.includes('TWR')) {
        const online = ['GND', 'TWR'].filter(position => staffed.includes(position)).join(' and ');
        return {
            allowed: false,
            reason: `CTR may assign squawks only while Ground and Tower are offline at ${field} (${online} online)`,
        };
    }
    return { allowed: true, reason: '' };
}

/** Reflects the current seat in both AUTO SQK buttons. */
function refreshAutoSquawkButtons() {
    const permission = autoSquawkPermission();
    document.querySelectorAll('[data-auto-squawk]').forEach(button => {
        if (!button.dataset.autoSquawkTitle) {
            button.dataset.autoSquawkTitle = button.title || 'Assign a unique four-digit squawk to every empty row.';
        }
        button.disabled = !permission.allowed;
        button.classList.toggle('is-locked', !permission.allowed);
        button.setAttribute('aria-disabled', String(!permission.allowed));
        button.title = permission.allowed
            ? button.dataset.autoSquawkTitle
            : `AUTO SQK locked - ${permission.reason}.`;
    });
}

// Fills only the EMPTY squawk cells in one board. An existing controller
// assignment is never overwritten, and each generated value is added to the
// used set before the next flight, so one click cannot duplicate a code.
// The write goes straight through flightBoard.setFlightField(), whose return
// value is checked: a squawk is reported as assigned only when the shared
// board actually accepted it, never merely because the input was filled.
function assignAutoSquawks(tableSelector) {
    if (!autoSquawkPermission().allowed) return 0;
    const inputs = Array.from(document.querySelectorAll(`${tableSelector} input[name="squawk"]`));
    if (!inputs.length) return 0;
    // Both boards share the same flight board store, so uniqueness is checked
    // across every squawk cell on screen, not only this table's rows.
    const used = new Set(Array.from(document.querySelectorAll('input[name="squawk"]'))
        .map(input => String(input.value || '').replace(/\D/g, ''))
        .filter(Boolean));
    let assigned = 0;
    for (const input of inputs) {
        if (String(input.value || '').trim()) continue;
        const row = input.closest('tr');
        const key = row && row.dataset ? row.dataset.flightKey : null;
        if (!key) continue;
        const dep = row.dataset.opsDep || '';
        const arr = row.dataset.opsArr || '';
        // The same per-flight rule as typing: a row whose flight is outside the
        // controller's field cannot be written even when the button is enabled.
        if (!getFlightAmendmentPermission({ dep, arr }).held) continue;
        const code = generateSquawk(used);
        if (!code) break;
        const accepted = setFlightField(key, 'squawk', code, {
            by: currentControllerLabel(), dep, arr,
        });
        if (!accepted) continue;
        // setFlightField lasts on the shared board; this keeps the visible cell
        // in step without firing a second change event that would re-post it.
        input.value = code;
        used.add(code);
        assigned++;
        syncRowOpsTitle(row);
    }
    flushFlightBoard();
    return assigned;
}

function initAutoSquawkButtons() {
    document.querySelectorAll('[data-auto-squawk]').forEach(button => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            if (!autoSquawkPermission().allowed) {
                refreshAutoSquawkButtons();
                return;
            }
            const table = button.dataset.autoSquawk;
            if (!table) return;
            const count = assignAutoSquawks(table);
            const previous = button.textContent;
            button.textContent = count ? `ASSIGNED ${count}` : 'NO EMPTY SQK';
            button.classList.add('is-done');
            setTimeout(() => {
                button.textContent = previous;
                button.classList.remove('is-done');
            }, 1800);
        });
    });
    refreshAutoSquawkButtons();
}

// ---------------------------------------------------------------------
// Settings -> Suggested
// ---------------------------------------------------------------------
// Applies the controller's supplied reference values through the SAME inputs
// and listeners as a manual change, so persistence, redraw and shared-board
// behaviour are identical. It is a button, not a startup overwrite: an
// existing controller's saved choices are never silently replaced.
function applySuggestedSettings() {
    const setInput = (id, value) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = String(value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const setCheckbox = (id, value) => {
        const el = document.getElementById(id);
        if (!el || el.type !== 'checkbox') return;
        el.checked = !!value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const clickToggle = (id, value) => {
        const el = document.getElementById(id);
        if (!el || el.type !== 'checkbox') return;
        el.checked = !!value;
        // These two old controls listen for click rather than change.
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };

    // Operations / sizes / fixed values from the reference images.
    setCheckbox('centre-mode-toggle', true);
    setCheckbox('centre-debug-toggle', false);
    setCheckbox('fpl-callsign-on-radar-toggle', true);
    setInput('font-size-input', 120);
    setInput('font-size-input-ground', 120);
    setInput('ground-nm-input', 5);
    setInput('fix-font-size', 104);
    setInput('fix-size', 90);
    setInput('fix-color-mode', 'type');
    clickToggle('fix-button', true);
    setCheckbox('fix-labels-toggle', true);
    setCheckbox('fix-type-labels-toggle', false);
    setCheckbox('bounds-check', true);
    clickToggle('min-tool', true);

    // Radar aids.
    setCheckbox('speed-vector-toggle', true);
    setInput('speed-vector-minutes', '1');
    setCheckbox('wind-arrow-toggle', true);
    setInput('trail-mode', 'full');
    setCheckbox('trail-selected-only', true);
    setCheckbox('approach-lines-toggle', true);
    setCheckbox('ils-cones-toggle', true);
    setCheckbox('atis-approach-auto-toggle', true);

    // Alerts / audio / notifications from the reference images. Voice Alerts
    // is the emergency/traffic alert channel in that screenshot (off); the
    // robotic readback master switch below it stays on. Either can be turned
    // back on immediately - Suggested changes controls, it never removes them.
    setCheckbox('voice-alerts-toggle', false);
    setCheckbox('voice-auto-read-toggle', true);
    setCheckbox('scope-toasts-toggle', true);
    setCheckbox('scope-atis-chime', true);
    setCheckbox('scope-airspace-chime', true);
    setInput('scope-airspace-radius', 40);
    setCheckbox('route-preview-toggle', true);
    setInput('scope-position', 'CTR');

    // 9.1.0: Suggested is the preset a new controller flies with. Traffic
    // Advisory is on, and every channel starts at 20% so the first load is
    // quiet enough to think over.
    const notificationValues = {
        atis: { on: true, volume: 20 },
        claim: { on: true, volume: 20 },
        queue: { on: true, volume: 20 },
        online: { on: true, volume: 20 },
        airspace: { on: true, volume: 20 },
        traffic: { on: true, volume: 20 },
        fpl: { on: true, volume: 20 },
        surface: { on: true, volume: 20 },
        emergency: { on: true, volume: 20 },
    };
    for (const [kind, values] of Object.entries(notificationValues)) {
        const row = document.querySelector(`[data-notification="${kind}"]`);
        if (!row) continue;
        const toggle = row.querySelector('[data-notify-toggle]');
        const range = row.querySelector('[data-notify-volume]');
        if (toggle) {
            toggle.checked = values.on;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (range) {
            range.value = String(values.volume);
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    // Display theme: suggested is the gold-transparent console (gold accent,
    // gold script face, clear panels). Advanced overrides stay available and
    // are re-applied the next time the controller changes one.
    const modeSelect = document.getElementById('radar-mode-select');
    if (modeSelect) {
        modeSelect.value = DEFAULT_RADAR_MODE;
        modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
        setRadarMode(DEFAULT_RADAR_MODE);
    }
}

function initSuggestedSettingsButton() {
    const button = document.getElementById('settings-suggested');
    if (!button) return;
    button.addEventListener('click', () => {
        applySuggestedSettings();
        const previous = button.textContent;
        button.textContent = 'APPLIED';
        button.classList.add('is-applied');
        setTimeout(() => {
            button.textContent = previous;
            button.classList.remove('is-applied');
        }, 1600);
    });
}

document.getElementById('notepad-icon').addEventListener('click', () => {
    const overlay = document.getElementById('notepad-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

document.getElementById('departures-icon').addEventListener('click', () => {
    const overlay = document.getElementById('departures-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

document.getElementById('arrivals-icon').addEventListener('click', () => {
    const overlay = document.getElementById('arrivals-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

document.getElementById('atis-icon').addEventListener('click', () => {
    const overlay = document.getElementById('atis-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
    generateATIS();
});

document.getElementById('approach-button').addEventListener('click', () => {
    const overlay = document.getElementById('approach-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

document.getElementById('vector-icon').addEventListener('click', () => {
    const overlay = document.getElementById('vector-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

document.getElementById('station-icon').addEventListener('click', () => {
    const overlay = document.getElementById('station-overlay');
    overlay.classList.contains('show') ? overlay.classList.remove('show') : overlay.classList.add('show');
    overlay.style.zIndex = getHighestZIndex() + 1;
});

//station settings
function loadTopDown() {
    const stationToggles = document.getElementById('station-toggles');
    stationToggles.innerHTML = '';

    for (const [key, value] of stationMap) {
        if (value === airportSelector.value && key != airportSelector.value) {
            const label = document.createElement('label');
            label.setAttribute('for', `${key}-topdown`);
            label.style.fontSize = '.8em';
            label.style.marginRight = 'auto';
            label.textContent = key;

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `${key}-topdown`;

            checkbox.addEventListener('change', () => {
                if (checkbox.checked) {
                    currentStations.add(key);
                } else {
                    currentStations.delete(key);
                }
            });
            const cont = document.createElement('div');
            cont.classList.add('topdown-div')
            cont.append(label);
            cont.append(checkbox);

            stationToggles.append(cont);
        }
    }
}

//runway assignment selector : 
var style = document.createElement('style');
style.setAttribute("id", "multiselect_dropdown_styles");

document.head.appendChild(style);

function loadRunwayOptions() {
    const dep = document.getElementById('depRwy');
    const arr = document.getElementById('arrRwy');
    dep.innerHTML = '';
    arr.innerHTML = '';
    for (const runway of airportInfo[airportSelector.value].runways) {
        const opt = document.createElement('option');
        opt.setAttribute('value', runway);
        opt.innerHTML = runway;
        dep.appendChild(opt);
    }
    for (const runway of airportInfo[airportSelector.value].runways) {
        const opt = document.createElement('option');
        opt.setAttribute('value', runway);
        opt.innerHTML = runway;
        arr.appendChild(opt);
    }
}

function MultiselectDropdown(options) {
    var config = {
        search: true,
        height: 'auto',
        placeholder: 'select',
        txtSelected: 'selected',
        txtAll: 'All',
        width: '100%',
        ...options
    };
    function newEl(tag, attrs) {
        var e = document.createElement(tag);
        if (attrs !== undefined) Object.keys(attrs).forEach(k => {
            if (k === 'class') { Array.isArray(attrs[k]) ? attrs[k].forEach(o => o !== '' ? e.classList.add(o) : 0) : (attrs[k] !== '' ? e.classList.add(attrs[k]) : 0) }
            else if (k === 'style') {
                Object.keys(attrs[k]).forEach(ks => {
                    e.style[ks] = attrs[k][ks];
                });
            }
            else if (k === 'text') { attrs[k] === '' ? e.innerHTML = '&nbsp;' : e.innerText = attrs[k] }
            else e[k] = attrs[k];
        });
        return e;
    }

    document.querySelectorAll('.multiselect-dropdown').forEach(el => el.remove());

    document.querySelectorAll("select[multiple]").forEach((el, k) => {
        var div = newEl('div', { class: 'multiselect-dropdown', style: { width: config.style?.width, padding: config.style?.padding ?? '' } });
        el.style.display = 'none';
        el.parentNode.insertBefore(div, el.nextSibling);
        var listWrap = newEl('div', { class: 'multiselect-dropdown-list-wrapper' });
        var list = newEl('div', { class: 'multiselect-dropdown-list', style: { height: config.height } });
        var search = newEl('input', { class: ['multiselect-dropdown-search'].concat([config.searchInput?.class ?? 'form-control']), style: { width: '100%', display: el.attributes['multiselect-search']?.value === 'true' ? 'block' : 'none' }, placeholder: 'search' });
        listWrap.appendChild(search);
        div.appendChild(listWrap);
        listWrap.appendChild(list);

        el.loadOptions = () => {
            list.innerHTML = '';

            if (el.attributes['multiselect-select-all']?.value == 'true') {
                var op = newEl('div', { class: 'multiselect-dropdown-all-selector' })
                var ic = newEl('input', { type: 'checkbox' });
                op.appendChild(ic);
                op.appendChild(newEl('label', { text: config.txtAll }));

                op.addEventListener('click', () => {
                    op.classList.toggle('checked');
                    op.querySelector("input").checked = !op.querySelector("input").checked;

                    var ch = op.querySelector("input").checked;
                    list.querySelectorAll("input").forEach(i => i.checked = ch);
                    Array.from(el.options).map(x => x.selected = ch);

                    el.dispatchEvent(new Event('change'));
                });
                ic.addEventListener('click', (ev) => {
                    ic.checked = !ic.checked;
                });

                list.appendChild(op);
            }

            Array.from(el.options).map(o => {
                var op = newEl('div', { class: o.selected ? 'checked' : '', optEl: o })
                var ic = newEl('input', { type: 'checkbox', checked: o.selected });
                op.appendChild(ic);
                op.appendChild(newEl('label', { text: o.text }));

                op.addEventListener('click', () => {
                    op.classList.toggle('checked');
                    op.querySelector("input").checked = !op.querySelector("input").checked;
                    op.optEl.selected = !!!op.optEl.selected;
                    el.dispatchEvent(new Event('change'));
                });
                ic.addEventListener('click', (ev) => {
                    ic.checked = !ic.checked;
                });

                list.appendChild(op);
            });
            div.listEl = listWrap;

            div.refresh = () => {
                div.querySelectorAll('span.optext, span.placeholder').forEach(t => div.removeChild(t));
                var sels = Array.from(el.selectedOptions);
                if (sels.length > (el.attributes['multiselect-max-items']?.value ?? 5)) {
                    div.appendChild(newEl('span', { class: ['optext', 'maxselected'], text: sels.length + ' ' + config.txtSelected }));
                }
                else {
                    sels.map(x => {
                        var c = newEl('span', { class: 'optext', text: x.text });
                        div.appendChild(c);
                    });
                }
                if (0 == el.selectedOptions.length) div.appendChild(newEl('span', { class: 'placeholder', text: el.attributes['placeholder']?.value ?? config.placeholder }));
            };
            div.refresh();
        }
        el.loadOptions();

        search.addEventListener('input', () => {
            list.querySelectorAll("div").forEach(d => {
                var txt = d.querySelector("label").innerText.toUpperCase();
                d.style.display = txt.includes(search.value.toUpperCase()) ? 'block' : 'none';
            });
        });

        div.addEventListener('click', () => {
            div.listEl.style.display = 'block';
            search.focus();
            search.select();
        });

        document.addEventListener('click', function (event) {

            if (!div.contains(event.target) && !event.target.classList.contains('atis-dropdown')) {
                listWrap.style.display = 'none';
                div.refresh();
            }
        });
    });
}

window.addEventListener('load', () => {
    loadRunwayOptions();
    MultiselectDropdown();
});

//vectoring stuff
let hoveredVector = null;
const vectorStart = document.getElementById('vector-start');
const vectorClear = document.getElementById('vector-clear');
const vectorColor = document.getElementById('vector-color');
const vectorDistance = document.getElementById('vector-distance');
const vectorDirOnly = document.getElementById('vector-direction-only');

let doVectorDelete = true;

vectorStart.addEventListener('click', () => {
    vectorStart.innerHTML = vectorStart.innerHTML == 'Start' ? 'Stop' : 'Start';
    doVectorDelete = doVectorDelete ? false : true;
});

vectorClear.addEventListener('click', () => {
    document.getElementById('vector-container').innerHTML = '';
    isMeasuring = false;
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Delete') {
        if (hoveredVector) {
            hoveredVector.remove();
            hoveredVector = null;
        }

        if (isMeasuring) {
            document.getElementById('vector-container').querySelector('.vector')?.remove();
            isMeasuring = false;
        }
    }
    if (e.key === 'Escape') {
        if (isMeasuring) {
            document.getElementById('vector-container').querySelector('.vector')?.remove();
            isMeasuring = false;
        }
    }
});

//saving and loading vectors
function extractVectorData() {
    const svg = document.getElementById("vector-container");
    if (!svg.innerHTML) {
        alert('No vectors to export');
        return;
    }
    const vectors = svg.querySelectorAll('.vector');
    const vectorData = [];

    vectors.forEach((vector) => {
        const color = vector.getAttribute('color');
        const distanceDisplayed = vector.getAttribute('distance') === 'true';
        const dirOnly = vector.getAttribute('dirOnly') === 'true';

        const line = vector.querySelector('line');
        const factor = parseFloat(line.getAttribute('factor'));
        const x1 = parseFloat(line.getAttribute('x1'));
        const y1 = parseFloat(line.getAttribute('y1'));
        const x2 = parseFloat(line.getAttribute('x2'));
        const y2 = parseFloat(line.getAttribute('y2'));

        vectorData.push({
            color,
            distance_displayed: distanceDisplayed,
            dirOnly: dirOnly,
            factor: factor,
            coordinates: { x1, y1, x2, y2 }
        });
    });

    return vectorData;
}

document.getElementById('vector-export').addEventListener('click', () => {
    const vectorData = extractVectorData();
    if (!vectorData) return;
    const fileName = prompt("Enter the file name (without extension):", "vector_data");
    if (fileName) {
        const blob = new Blob([JSON.stringify(vectorData, null, 2)], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `${fileName}.json`;  // Use the user-specified file name
        link.click();
    } else {
        alert("Export cancelled. No file name provided.");
    }
});

document.getElementById('vector-import').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    // When a file is selected, read it
    input.onchange = function (event) {
        const file = event.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = function (e) {
                const vectorData = JSON.parse(e.target.result);
                console.log('Imported Data:', vectorData);
                createVectorElement(vectorData);
            };
            reader.readAsText(file);
        }
    };
    input.click();
});

function createVectorElement(vectorData) {
    vectorData.forEach(data => {
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('class', 'vector');

        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", data.coordinates.x1);
        line.setAttribute("y1", data.coordinates.y1);
        line.setAttribute("x2", data.coordinates.x2);
        line.setAttribute("y2", data.coordinates.y2);
        line.setAttribute("stroke", data.color);
        group.setAttribute("color", data.color);
        line.setAttribute("stroke-width", 1 * currentZoom);
        line.setAttribute("id", "measuringline");
        line.setAttribute("factor", data.factor);

        const start = document.createElementNS("http://www.w3.org/2000/svg", "text");
        start.setAttribute("fill", "white");
        start.setAttribute("font-size", 12 * currentZoom);
        start.setAttribute("text-anchor", "middle");
        start.setAttribute("id", "textStart");

        const end = document.createElementNS("http://www.w3.org/2000/svg", "text");
        end.setAttribute("fill", "white");
        end.setAttribute("font-size", 12 * currentZoom);
        end.setAttribute("text-anchor", "middle");
        end.setAttribute("id", "textEnd");

        const dx = data.coordinates.x2 - data.coordinates.x1;
        const dy = data.coordinates.y2 - data.coordinates.y1;
        const heading = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
        const oppositeHeading = (heading + 180) % 360;
        let distance = null;

        distance = document.createElementNS("http://www.w3.org/2000/svg", "text");
        distance.setAttribute("fill", "white");
        distance.setAttribute("font-size", 12 * currentZoom);
        distance.setAttribute("text-anchor", "middle");

        if (!data.dirOnly) {
            start.textContent = `${Math.round(heading)}°`;
            end.textContent = `${Math.round(oppositeHeading)}°`;
            group.setAttribute('dirOnly', false);

            if (data.distance_displayed) {
                const distPx = Math.sqrt(dx * dx + dy * dy);
                const distStuds = distPx * 100; // 100 studs per px
                const distNM = distStuds / 3307.14286;
                distance.textContent = `${distNM.toFixed(2)} NM`;
                group.setAttribute("distance", "true");
            } else {
                distance = document.createElementNS("http://www.w3.org/2000/svg", "text");
                distance.setAttribute("display", "none");
                group.setAttribute("distance", "false");
            }
        } else {
            distance.textContent = `${Math.round(heading)}`;
            group.setAttribute("dirOnly", true);
        }


        distance.setAttribute("x", (data.coordinates.x1 + data.coordinates.x2) / 2);
        distance.setAttribute("y", (data.coordinates.y1 + data.coordinates.y2) / 2);
        distance.setAttribute("font-size", 12 * currentZoom);

        document.addEventListener('wheel', () => {
            group.querySelector("line").setAttribute("stroke-width", 1 * currentZoom);
            group.querySelectorAll("text").forEach(text => {
                text.setAttribute("font-size", 12 * currentZoom);
            });

            const measuringline = group.querySelector("#measuringline");
            const textStart = group.querySelector("#textStart");
            textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * data.factor) * currentZoom);
            textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * currentZoom);

            const textEnd = group.querySelector("#textEnd");
            textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * data.factor) * currentZoom);
            textEnd.setAttribute("y", parseFloat(measuringline.getAttribute("y2")) + 4 * currentZoom);
        });

        group.addEventListener('mouseover', () => {
            hoveredVector = group;
        });

        // Track mouseout to clear the current hovered element
        group.addEventListener('mouseout', () => {
            if (hoveredVector === group) {
                hoveredVector = null;
            }
        });

        group.appendChild(line);
        group.appendChild(start);
        group.appendChild(end);
        group.appendChild(distance);

        group.querySelector("line").setAttribute("stroke-width", 1 * currentZoom);
        group.querySelectorAll("text").forEach(text => {
            text.setAttribute("font-size", 12 * currentZoom);
        });

        const measuringline = group.querySelector("#measuringline");
        const textStart = group.querySelector("#textStart");
        console.log(parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(data.factor) * currentZoom));
        textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(data.factor) * currentZoom));
        textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * currentZoom);

        const textEnd = group.querySelector("#textEnd");
        textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * parseFloat(data.factor) * currentZoom));
        textEnd.setAttribute("y", parseFloat(measuringline.getAttribute("y2")) + 4 * currentZoom);

        document.getElementById('vector-container').insertAdjacentElement("afterbegin", group);
    });
}


//atis stuff
document.getElementById('atis-gen-button').addEventListener('click', () => {
    generateATIS();
    copyATIS();
})

document.getElementById('atis-overlay').querySelectorAll('input, select, textarea').forEach(el => {
    el.addEventListener('input', generateATIS);
    el.addEventListener('change', generateATIS);
});

function generateATIS() {
    const nextLetter = letter => String.fromCharCode((letter.charCodeAt(0) - 65 + 1) % 26 + 65);
    const code = nextLetter(currentAtisCode);
    const qnh = document.getElementById('qnh').value;
    const charts = document.getElementById('charts').value;
    const depRwys = Array.from(document.getElementById('depRwy').selectedOptions).map(opt => opt.value).join(' ');;
    const arrRwys = Array.from(document.getElementById('arrRwy').selectedOptions).map(opt => opt.value).join(' ');;

    const time = new Date().toISOString().slice(11, 16).replace(':', '') + 'z';

    // ATASOFT: the ATIS wind must be the SELECTED FIELD's wind, not the first
    // aircraft in the feed (which is usually nowhere near this station). Same
    // resolver as the top-bar readout and the aircraft panel.
    const fieldWind = getAirportWind(airportSelector.value);
    const dir = fieldWind ? String(fieldWind.dir).padStart(3, '0') : '000';
    const speed = fieldWind ? String(fieldWind.spd).padStart(2, '0') : '00';

    const chartsLink = charts == 'Offical' ? `https://github.com/Treelon/ptfs-charts/tree/main/${airportInfo[airportSelector.value].ChartsLinkPath}` : '';

    const atis =
        `${airportSelector.value} ATIS INFO ${code} TIME ${time}
DEP RWY ${depRwys} ARR RWY ${arrRwys}
${dir}/${speed} 9999 OVC045 00/06 Q${qnh}
ACKNOWLEDGE RECEIPT OF INFORMATION ${code}
AND ADVISE AFCT TYPE ON FIRST CONTACT WITH ${airportInfo[airportSelector.value].name.toUpperCase()}
END OF INFORMATION ${code}

Charts Link: ${chartsLink}`;

    const command = `/updateatis airport: ${airportSelector.value} arr_rwys: ${arrRwys} dep_rwys: ${depRwys} qnh: ${qnh} chart_link: ${chartsLink}`;

    document.getElementById('output').textContent = atis;
    document.getElementById('output').setAttribute('command', command);
}

function copyATIS() {
    const text = document.getElementById('output').getAttribute('command');
    navigator.clipboard.writeText(text).then(() => {
        document.getElementById('copied-text').innerHTML = 'ATIS command copied';
    });
}

// ATASOFT: wind readout + map arrow, specific to the currently selected
// airport - prefers a ground aircraft actually sitting there (real surface
// wind for that field) and only falls back to "closest aircraft with wind
// data" when none is on the ground there yet. No extra network calls - this
// still runs off the same aircraftData already fetched by fetchData().
// How far a reading may be from the field and still be called its wind.
const WIND_GROUND_RADIUS_NM = 2;  // a reading on the airport itself
const WIND_ANY_RADIUS_NM = 8;     // aircraft in the circuit / initial climb

function getAirportWind(icao) {
    const b = airportBounds.find(a => a.code === icao);
    if (!b) return null;
    let bestGround = null, bestGroundDist = Infinity;
    let bestAny = null, bestAnyDist = Infinity;
    for (const ac of Object.values(aircraftData)) {
        if (!ac || !ac.wind || !ac.position) continue;
        const parts = String(ac.wind).split('/');
        if (parts.length < 2) continue;
        const dir = parseInt(parts[0], 10), spd = parseInt(parts[1], 10);
        if (!Number.isFinite(dir) || !Number.isFinite(spd)) continue;
        // Full distance comparison in NM. This used to pick the first aircraft
        // in the feed whenever none was parked on the field - which is exactly
        // why the panel and the top bar could show two different winds. A
        // reading farther than the circuit is no reading for this field.
        const distNm = Math.hypot(ac.position.x / 100 - b.cx, ac.position.y / 100 - b.cy) / NM_TO_UNITS;
        const onGround = ac.isOnGround === true || ac.isTaxiing === true;
        if (onGround && distNm <= WIND_GROUND_RADIUS_NM && distNm < bestGroundDist) {
            bestGroundDist = distNm;
            bestGround = { dir, spd };
        }
        if (distNm <= WIND_ANY_RADIUS_NM && distNm < bestAnyDist) {
            bestAnyDist = distNm;
            bestAny = { dir, spd };
        }
    }
    return bestGround || bestAny || null;
}

function setWinds() {
    const icao = airportSelector ? airportSelector.value : null;
    const wind = icao ? getAirportWind(icao) : null;
    const container = document.getElementById('wind-container');
    if (container) {
        container.innerHTML = wind
            ? `W: ${String(wind.dir).padStart(3, '0')}/${String(wind.spd).padStart(2, '0')}`
            : 'W: No Data';
    }
    drawAirportWindArrow(icao, wind);
}

// Small arrow + label at the selected airport's map position, pointing the
// direction the wind is blowing TOWARD. Toggleable (Radar Aids setting);
// redrawn here each poll cycle - cheap (a handful of SVG attribute writes),
// so it doesn't add any delay.
function drawAirportWindArrow(icao, wind) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let g = document.getElementById('wind-arrow-layer');
    const b = icao ? airportBounds.find(a => a.code === icao) : null;

    if (!windArrowEnabled || !wind || !b) {
        if (g) g.style.display = 'none';
        return;
    }
    if (!g) {
        g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('id', 'wind-arrow-layer');
        g.setAttribute('pointer-events', 'none');
        const NS = 'http://www.w3.org/2000/svg';
        const line = document.createElementNS(NS, 'line');
        line.setAttribute('class', 'wind-arrow-shaft');
        line.setAttribute('stroke', '#7fd8ff');
        line.setAttribute('stroke-width', 1.4);
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        line.setAttribute('marker-end', 'url(#wind-arrow-head)');
        g.appendChild(line);
        const text = document.createElementNS(NS, 'text');
        text.setAttribute('class', 'wind-arrow-label');
        text.setAttribute('fill', '#7fd8ff');
        text.setAttribute('text-anchor', 'middle');
        g.appendChild(text);

        // Arrowhead marker (defined once, reused)
        if (!document.getElementById('wind-arrow-head')) {
            let defs = svg.querySelector('defs');
            if (!defs) {
                defs = document.createElementNS(NS, 'defs');
                svg.insertBefore(defs, svg.firstChild);
            }
            const marker = document.createElementNS(NS, 'marker');
            marker.setAttribute('id', 'wind-arrow-head');
            marker.setAttribute('markerWidth', 6);
            marker.setAttribute('markerHeight', 6);
            marker.setAttribute('refX', 4);
            marker.setAttribute('refY', 3);
            marker.setAttribute('orient', 'auto');
            marker.setAttribute('markerUnits', 'userSpaceOnUse');
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', 'M0,0 L6,3 L0,6 Z');
            path.setAttribute('fill', '#7fd8ff');
            marker.appendChild(path);
            defs.appendChild(marker);
        }
        svg.appendChild(g);
    }

    g.style.display = '';
    const u = getWorldUnitsPerPixel();
    const lenPx = 34, gapPx = 16; // shaft length / gap from the airport center, in screen px
    // Wind direction is reported as the bearing it blows FROM; the arrow is
    // drawn pointing where it blows TO (dir + 180), same convention as a
    // simple wind-sock readout.
    const rad = ((wind.dir + 180) % 360) * Math.PI / 180;
    const dx = Math.sin(rad), dy = -Math.cos(rad);
    const x1 = b.cx + dx * gapPx * u, y1 = b.cy + dy * gapPx * u;
    const x2 = b.cx + dx * (gapPx + lenPx) * u, y2 = b.cy + dy * (gapPx + lenPx) * u;

    const line = g.querySelector('.wind-arrow-shaft');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);

    const text = g.querySelector('.wind-arrow-label');
    text.setAttribute('x', x2 + dx * 12 * u);
    text.setAttribute('y', y2 + dy * 12 * u + 3 * u);
    text.setAttribute('font-size', 8 * u);
    text.textContent = `${String(wind.dir).padStart(3, '0')}°/${wind.spd}kt`;
}

window.addEventListener('load', function () {
    const sideButtons = document.querySelectorAll('.sidebar-button');
    sideButtons.forEach(button => {
        const id = button.getAttribute('id');
        button.addEventListener('click', () => {
            const container = button.parentElement;
            const buttons = container.querySelectorAll('.sidebar-button');
            buttons.forEach(child => {
                child.style.display = 'none';
            });

            //create back button
            const backButton = document.createElement('button');
            backButton.setAttribute('id', 'side-panel-back');
            backButton.classList.add('back-button');
            if (document.getElementById('min-tool').checked && container.id === 'side-window-1') {
                backButton.style.top = '50px';
            }
            backButton.innerHTML = '↩';
            container.appendChild(backButton);

            backButton.addEventListener('click', () => {
                Array.from(container.children).forEach(child => {
                    if (child.classList.contains('sidebar-button') || child.classList.contains('side-window-button')) {
                        child.style.display = 'block';
                    } else {
                        child.remove();
                    }
                });
            });

            //find corret function, can replace with switch later
            if (id == 'groundview-button') {
                openGroundView(airportSelector.value);
            } else if (id == 'charts-button') {
                addAirportChart(button.parentElement);
            } else if (id == 'soundlog-button') {
                // ATASOFT: what every tone means, plus the ones this session has
                // actually played. Rendered from the store, so closing the panel
                // (which removes its DOM) does not lose the record.
                renderSoundLogPanel(button.parentElement, soundLog);
            }
        });
    });
});


function loadGroundDisplay(cont) {
    groundAircraftElements = {};
    if (cont.querySelector('.ground-svg-container')) {
        cont.querySelector('.ground-svg-container').remove();
    }
    const groundView = document.createElement('div');
    groundView.classList.add('ground-svg-container');
    groundView.setAttribute('id', 'ground-container')
    cont.appendChild(groundView);
    fetchMapLayerGround(groundView);
    setTimeout(() => {
        if (aircraftData != null) {
            updateGroundAircraftLayer(aircraftData, groundView);
        }
    }, 200);
}

// ATASOFT: backend switched from a persistent Node/Express process to
// plain PHP endpoints (data.php / atis.php / approaches.php) sitting next
// to this file's page, because the target hosting is shared cPanel hosting
// geared toward PHP (no reliable way to keep a Node process or a WebSocket
// upgrade alive there - see DEPLOYMENT.md). PHP does the upstream fetch to
// 24data.ptfs.app server-side, which is required: 24data's own docs say
// browsers can't call it directly (no permissive Allow-Origin header), so
// it has to go through our own server, not straight from this page.
// window.ATASOFT_API_HOST stays supported for a split-domain setup (backend
// on a different subdomain); left null (the default), requests are simply
// relative to this page. (apiBase is declared at top of file.)

// ATASOFT: the old client-side WebSocket to our own backend is gone - it
// never had an onmessage handler (never did anything), and PHP has no
// equivalent to keep it alive anyway. All data comes from data.php polling
// below. Flight-plan matching (which needed a persistent connection to
// 24data's own WebSocket) is not carried over to the PHP backend for the
// same reason; aircraft without a plan already show "No FLP", exactly like
// before whenever no plan had been filed.

// ---------------------------------------------------------------------------
// ATASOFT: live connection / data-freshness indicator (top bar).
// Driven by the actual polling loop below, not a fake/optimistic value.
// ---------------------------------------------------------------------------
const atasoftStatusDot = document.querySelector('#atasoft-status .atasoft-status__dot');
const atasoftStatusLabel = document.querySelector('#atasoft-status .atasoft-status__label');
let atasoftLastSuccess = 0;

function setAtasoftStatus(state) {
    if (!atasoftStatusDot || !atasoftStatusLabel) return;
    atasoftStatusDot.setAttribute('data-state', state);
    const labels = { connecting: 'CONNECTING', live: 'LIVE', reconnecting: 'RECONNECTING', stale: 'STALE' };
    atasoftStatusLabel.textContent = labels[state] || state.toUpperCase();
}

setInterval(() => {
    // A hidden tab is not "stale" - there is nothing on screen to be stale,
    // and its slow poll rate (DATA_POLL_HIDDEN_MS) would otherwise flip this
    // indicator every time the window is minimised.
    if (document.hidden) return;
    if (atasoftLastSuccess && Date.now() - atasoftLastSuccess > 15000) {
        setAtasoftStatus('stale');
    }
}, 5000);

let isFetchingData = false;

// ATASOFT: adaptive polling, one update per second - never faster.
//
// 500 ms was more load for no better picture: the aircraft positions only
// change when 24data refreshes them (about once a second) and data.php renders
// one snapshot per second, so the extra polls returned the same body while
// costing a PHP worker each. On a shared host that is exactly what turns a
// busy scope into 502/524 for everybody. One second is still real-time radar
// (the symbol is interpolated between reports), so the fast rate IS the normal
// rate; a failing request slows to 2 s, then doubles to 4, 8 and 15 s. A run of
// clean replies halves the interval back down, so a short blip does not leave
// the scope at the outage rate for half a minute.
const DATA_POLL_FAST_MS = 1000;
const DATA_POLL_SLOW_MS = 2000;
const DATA_POLL_BACKOFF_MAX_MS = 15000;
// ATASOFT: a tab in the background keeps its scope frozen anyway (the frame
// loop is paused), so it sends no request at all. That load is what fills a
// shared host's PHP worker pool and comes back as 502/524 for everyone -
// including the controller who is actually looking at it. This timer only
// checks whether the tab has returned; the visibility handler below refreshes
// at once when it has.
const DATA_POLL_HIDDEN_MS = 5000;
const DATA_POLL_RECOVERY_OK_COUNT = 30; // clean slow-rate cycles before retrying fast
let dataPollIntervalMs = DATA_POLL_FAST_MS;
let dataPollOkStreak = 0;

// ATASOFT: a poll that never answers must not hold the radar hostage. A slow
// origin used to leave this promise pending for as long as the host took (10 s
// and more, measured), which stopped the poll loop entirely and left the scope
// frozen on the last frame while the indicator said STALE. Aborting after this
// long keeps the loop moving: the next tick tries again, and a request that
// arrives late is simply ignored.
const DATA_FETCH_TIMEOUT_MS = 8000;

// ATASOFT: how many polls in a row have failed. One timeout is a missed frame
// (quiet); two in a row - or any 502/network error - is the connection saying
// something, and then the indicator is allowed to say RECONNECTING too.
const DATA_FETCH_RECONNECT_AFTER = 2;
let dataFetchFailStreak = 0;

// ATASOFT: a pilot who opens the radar should land on his own aircraft, not
// have to search for its callsign. The feed carries flightPlan.robloxName, so
// this is an exact account-to-plan match; one success per page and never a
// hijack of a manually selected aircraft.
let autoFollowOwnFlightDone = false;
function maybeAutoFollowOwnFlight(data) {
    if (autoFollowOwnFlightDone) return;
    if (curentAircraftId) { autoFollowOwnFlightDone = true; return; }
    const me = String((window.ATASOFT_SESSION && window.ATASOFT_SESSION.roblox_name) || '').trim().toLowerCase();
    if (!me) return;

    const matches = Object.entries(data || {}).filter(([, info]) => {
        const plan = info && info.flightPlan;
        if (!plan || typeof plan !== 'object') return false;
        return String(plan.robloxName || '').trim().toLowerCase() === me;
    });
    if (!matches.length) return;
    matches.sort((a, b) => Number((b[1]?.flightPlan?.filedAt) || 0) - Number((a[1]?.flightPlan?.filedAt) || 0));
    const [id, info] = matches[0];
    if (!selectAircraftById(id)) return;
    autoFollowOwnFlightDone = true;

    const plan = info.flightPlan || {};
    const callsign = plan.callsign || plan.realCallsign || plan.ingameCallsign || id;
    const route = [plan.departing, plan.arriving].filter(Boolean).join(' → ');
    const detail = [callsign, route, plan.aircraft].filter(Boolean).join(' · ');
    const meta = [{ label: 'CALLSIGN', value: callsign, tone: 'good' }];
    if (route) meta.push({ label: 'ROUTE', value: route });
    if (plan.aircraft) meta.push({ label: 'TYPE', value: plan.aircraft });
    try {
        window.dispatchEvent(new CustomEvent('atasoft:notify', {
            detail: {
                eyebrow: 'AUTO FOLLOW',
                icon: '✈',
                title: 'Following your flight',
                detail: detail || 'Your filed flight is now selected on the scope.',
                meta,
                kind: 'follow',
                ttlMs: 18000,
            },
        }));
    } catch (_) {
        // The aircraft is selected either way; the card is an extra.
    }
}

// Returns true on a good response, false on a failed one, null if skipped.
async function fetchData() {
    if (isFetchingData) return null;
    // A shared replay link is a guest page: its recording and traffic come
    // from the public archive, so do not poll the signed-in live feed (or log
    // a 401 every three seconds).
    if (window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return null;
    isFetchingData = true;
    let enrichedAircraftMap;
    const abortController = new AbortController();
    const abortTimer = setTimeout(() => abortController.abort(), DATA_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(`${apiBase}/data.php`, { signal: abortController.signal });
        if (!response.ok) throw new Error(`Network response was not ok (${response.status})`);
        enrichedAircraftMap = await response.json();
    } catch (error) {
        // ATASOFT: our own timeout is not a disconnect. data.php answering
        // slower than DATA_FETCH_TIMEOUT_MS (a shared host under load) used to
        // be logged as "Error fetching data: AbortError ..." and flipped the
        // indicator to RECONNECTING on a single missed frame - the scope looked
        // like it had lost the API while the next poll was already on its way.
        // A missed frame is a warning; the 15 s staleness ticker still marks a
        // real outage STALE, and a 502/network error still says RECONNECTING.
        dataFetchFailStreak++;
        if (error && error.name === 'AbortError') {
            console.warn(`[ATASOFT] data.php did not answer within ${DATA_FETCH_TIMEOUT_MS / 1000}s - retrying`);
            // Sustained slowness is still an outage to the controller watching
            // the scope, so the second missed frame in a row does say so.
            if (dataFetchFailStreak >= DATA_FETCH_RECONNECT_AFTER) setAtasoftStatus('reconnecting');
        } else {
            console.error("Error fetching data:", error);
            setAtasoftStatus('reconnecting');
        }
        isFetchingData = false;
        return false;
    } finally {
        clearTimeout(abortTimer);
    }

    // Rendering problems must not be mistaken for a bad connection (they
    // would wrongly slow the poll rate), so they are handled separately.
    try {
        aircraftData = enrichedAircraftMap;
        // B6: the live feed has no transponder code for every source, but the
        // shared flight board does. Copy it onto the target so 7700/7600/7500
        // enter the same emergency-mode detector as the feed's own squawk.
        try {
            for (const [acId, ac] of Object.entries(enrichedAircraftMap)) {
                if (!ac || typeof ac !== 'object' || ac.squawk) continue;
                const boardSquawk = getFlightField(acId, 'squawk') || getFlightField(ac.callsign || '', 'squawk');
                if (boardSquawk) ac.squawk = boardSquawk;
            }
        } catch (_) { /* the board may not be ready yet */ }
        // ATASOFT v6.1.8: hand the fresh snapshot to src/radarExtras.js (live
        // tiles, Most Tracked rows and the replay recorder read it from here
        // instead of polling data.php a second time).
        try {
            window.dispatchEvent(new CustomEvent('atasoft:feed', { detail: enrichedAircraftMap }));
        } catch (_) { /* the scope is drawn either way */ }
        updateAircraftLayer(enrichedAircraftMap);
        updateGroundViewTraffic(enrichedAircraftMap);
        maybeAutoFollowOwnFlight(enrichedAircraftMap);
        // ATASOFT: airspace in/out chimes + marks for a CENTRE controller, on
        // the same snapshot that was just drawn (see updateScopeAirspace).
        updateScopeAirspace(enrichedAircraftMap);
        // ATASOFT: ...and the arrivals themselves - ILS cone, established,
        // handoff to Tower, touchdown (see updateApproachAlerts).
        updateApproachAlerts(enrichedAircraftMap);
        updateRunwayChangeAlert(enrichedAircraftMap);
        updateDensityFlowAlert(enrichedAircraftMap);
        try { shiftTracker.observe(enrichedAircraftMap); } catch (_) { /* reporting never blocks the feed */ }
        observeTrafficLoad(enrichedAircraftMap);
        try { updateTeamTraffic(enrichedAircraftMap, airportSelector ? airportSelector.value : undefined); } catch (_) { /* team mode is optional */ }
        // ATASOFT: ...and the surface handoffs (holding point / vacated runway /
        // departure through 1500 ft) for a GND or TWR position.
        updateHandoffAlerts(enrichedAircraftMap);
        // ATASOFT: the alert engine is scoped to the station this controller is
        // working (Settings -> Alerts & Audio -> Alert Scope). Tell it which
        // airport that is BEFORE evaluating, so no alert from another field is
        // ever raised, sounded or counted at this one.
        setActiveStation(airportSelector ? airportSelector.value : null);
        evaluateEmergenciesAndTraffic(enrichedAircraftMap, curentAircraftId, document.getElementById('map-svg'), currentZoom);
        // ATASOFT: the traffic card is a CONDITION, not an event - it stays on
        // screen while the pair is still converging (see reconcileTrafficCards).
        reconcileTrafficCards();
        evaluateCentreMode(enrichedAircraftMap, curentAircraftId, document.getElementById('map-svg'), currentZoom);
        // ATASOFT: ...and turn the Centre's separation instructions into the
        // same sticky cards the emergency traffic conflicts use.
        reconcileCentreAdviceCards();
        // ATASOFT: the filed fixes still ahead of each flight, drawn from the
        // symbol to the arrival field (Settings -> Filed Route Preview). Same
        // snapshot as everything else, so the line and the label agree.
        renderRoutePreview(enrichedAircraftMap);
        document.querySelectorAll('#ground-container').forEach(cont => {
            updateGroundAircraftLayer(enrichedAircraftMap, cont);
        });
        // ATASOFT: top up the filed DEP/ARR lists (throttled inside, keeps the
        // previous list on failure) so the boards below can show filed flights
        // that are not in the live feed yet.
        refreshAirportFlights(currentStations);
        // ATASOFT: ...and did a plan just get FILED to one of the fields this
        // controller holds CTR/TWR/GND at? That has no aircraft on the scope yet.
        updateFplAlerts();
        preserveFocusWhileUpdating(() => {
            updateDepartures(enrichedAircraftMap);
        });
        preserveFocusWhileUpdating(() => {
            updateArrivals(enrichedAircraftMap);
        });
        renderFlightStrips(enrichedAircraftMap);
        // ATASOFT: rows created above pick up any shared FL/squawk that was
        // set before this radar had the flight on a board, and every row is
        // re-checked against the live altitude (level check).
        applyFlightBoardToTables(enrichedAircraftMap);
        setWinds();
    } catch (error) {
        console.error("Error rendering data:", error);
    } finally {
        isFetchingData = false;
    }

    atasoftLastSuccess = Date.now();
    dataFetchFailStreak = 0;
    setAtasoftStatus('live');
    return true;
}

async function dataPollLoop() {
    if (document.hidden) {
        setTimeout(dataPollLoop, DATA_POLL_HIDDEN_MS);
        return;
    }
    const ok = await fetchData();
    if (ok === true) {
        dataPollOkStreak++;
        if (dataPollIntervalMs !== DATA_POLL_FAST_MS && dataPollOkStreak >= DATA_POLL_RECOVERY_OK_COUNT) {
            dataPollIntervalMs = DATA_POLL_FAST_MS;
            dataPollOkStreak = 0;
            console.info(`[ATASOFT] polling stable - back to ${DATA_POLL_FAST_MS} ms`);
        } else if (dataPollIntervalMs > DATA_POLL_SLOW_MS) {
            // A clean cycle is a reason to probe sooner, but not to jump from a
            // 15 s outage interval straight back to 1 s and add a burst.
            dataPollIntervalMs = Math.max(DATA_POLL_SLOW_MS, Math.floor(dataPollIntervalMs / 2));
        }
    } else if (ok === false) {
        dataPollOkStreak = 0;
        if (dataPollIntervalMs === DATA_POLL_FAST_MS) {
            console.warn(`[ATASOFT] ${DATA_POLL_FAST_MS} ms polling failed - falling back to ${DATA_POLL_SLOW_MS} ms`);
            dataPollIntervalMs = DATA_POLL_SLOW_MS;
        } else if (dataPollIntervalMs < DATA_POLL_BACKOFF_MAX_MS) {
            const next = Math.min(DATA_POLL_BACKOFF_MAX_MS, dataPollIntervalMs * 2);
            if (next !== dataPollIntervalMs) {
                dataPollIntervalMs = next;
                console.warn(`[ATASOFT] polling still failing - backing off to ${next} ms`);
            }
        }
    }
    setTimeout(dataPollLoop, dataPollIntervalMs);
}
// Start slightly delayed (like the old 2 s setInterval did) so the map layers
// exist before the first aircraft render; runOnMapLoad also calls fetchData().
setTimeout(dataPollLoop, DATA_POLL_SLOW_MS);
// ATASOFT: coming back to the tab refreshes immediately instead of waiting out
// the hidden-tab interval (the guard inside fetchData() prevents an overlap).
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fetchData();
});
// ATASOFT: separately from the radar data, relay the flight-plan feed this
// browser can reach to the server (data.php uses it only while its own feed is
// empty/stale). Fails silently when the browser cannot reach it either.
if (!ATASOFT_GUEST) startFplBrowserFeed();
window.__atasoftFplFeedState = fplBrowserFeedState;

let approachListRequestSeq = 0;
let approachListFiles = [];
let approachListIcao = '';

// 9.1.0: the selector names the plate type from the published filename.
// Original ptfs-charts plates are <ICAO> Ground Chart.svg / Heliport Chart.svg
// and approach plates such as <ICAO> 06 ILS.svg. The old derived GROUND.svg,
// TAXIWAYS.svg and RWY_*.svg names stay recognised for old links only.
function chartKindLabel(file) {
    const name = String(file || '').toUpperCase();
    if (name === 'GROUND.SVG' || / (?:GROUND|HELIPORT) CHART\.SVG$/.test(name)) return 'GROUND';
    if (name === 'TAXIWAYS.SVG') return 'TAXIWAYS';
    if (name.startsWith('RWY_')) return 'RUNWAY';
    return 'APPROACH';
}

function approachSearchQuery() {
    const input = document.getElementById('approach-search');
    return input ? input.value.trim().toLowerCase() : '';
}

function renderApproachToggles(icao, requestSeq) {
    const container = document.getElementById('approach-toggles');
    if (!container) return;
    container.innerHTML = '';
    const query = approachSearchQuery();
    let shown = 0;
    approachListFiles.forEach(file => {
        const kind = chartKindLabel(file);
        const haystack = `${icao} ${file} ${kind}`.toLowerCase();
        if (query && !haystack.includes(query)) return;
        shown += 1;
        const row = document.createElement('div');
        row.className = 'approach-row';
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.dataset.file = file;

        // ATASOFT v6.1.3: the published taxiway overlay is no longer a manual
        // chart. Every field that ships TAXIWAYS.svg gets it on automatically,
        // and the box is shown checked + disabled so the layer is visible and
        // clearly not something the controller has to remember to switch on.
        const isTaxiways = /^TAXIWAYS\.svg$/i.test(file);
        if (isTaxiways) {
            checkbox.checked = true;
            checkbox.disabled = true;
            checkbox.title = 'Taxiway overlay loads automatically for every airport';
            loadApproachSVG(icao, file, requestSeq);
        } else {
            checkbox.addEventListener('change', e => {
                if (e.target.checked) {
                    loadApproachSVG(icao, file);
                } else {
                    removeApproachSVG(file);
                }
            });
        }

        const name = document.createElement('span');
        name.className = 'approach-name';
        name.textContent = file.replace('.svg', '') + (isTaxiways ? ' · AUTO' : '');
        const badge = document.createElement('span');
        badge.className = 'approach-kind';
        badge.textContent = kind;
        label.appendChild(checkbox);
        label.appendChild(name);
        label.appendChild(badge);
        row.appendChild(label);
        container.appendChild(row);
    });
    if (!shown) {
        const empty = document.createElement('div');
        empty.className = 'approach-empty';
        empty.textContent = 'No chart matches this search.';
        container.appendChild(empty);
    }
}

async function loadApproachList(icao) {
    // The approach list is a signed-in endpoint; a shared replay does not need
    // the live approach toggles, so a guest does not ask for them at all.
    if (ATASOFT_GUEST) return;
    // An airport switch clears the old charts immediately, but the new files
    // are fetched asynchronously. Without a generation check, a slow response
    // for the previous field could land after the new field and paint the
    // wrong TAXIWAYS/approach overlay (and then block the new one by id).
    const requestSeq = ++approachListRequestSeq;
    const svgContainer = document.getElementById('map-svg');
    if (svgContainer) {
        // The chart may sit inside its airport's chart-offset group (see
        // chartOffsetTransform). Removing only the inner SVG left an empty
        // wrapper behind on every airport switch; remove the wrapper too.
        svgContainer.querySelectorAll('.approach-path').forEach(el => {
            const wrap = el.closest('g.chart-offset');
            (wrap || el).remove();
        });
    }

    // 9.1.0: the catalogue is the primary list. It names each plate, is cached
    // by the API and carries the same files the folder scan would return. The
    // old endpoint stays as a fallback for a host that has not deployed the
    // catalogue route yet.
    let files = [];
    try {
        const catalogRes = await fetch(`${apiBase}/api/charts?icao=${icao}`);
        if (catalogRes.ok) {
            const catalog = await catalogRes.json();
            files = (Array.isArray(catalog.charts) ? catalog.charts : [])
                .filter(chart => chart && chart.file && chart.kind !== 'ground')
                .map(chart => chart.file);
        }
    } catch (_) { /* the fallback below still answers */ }
    if (!files.length) {
        const res = await fetch(`${apiBase}/approaches.php?icao=${icao}`);
        if (!res.ok) return console.error('Could not load approaches');
        const raw = await res.json();
        // The original ground chart is shown by GROUND / the chart library;
        // approach toggles only list the remaining original plates.
        files = (Array.isArray(raw) ? raw : []).filter(file =>
            !/ (?:Ground|Heliport) Chart\.svg$/i.test(String(file)));
    }
    approachListFiles = files;
    approachListIcao = icao;
    if (requestSeq !== approachListRequestSeq) return;
    renderApproachToggles(icao, requestSeq);
}

// The selector is rebuilt only when the field or the query changes; a chart
// that is already on the map keeps its checkbox state.
document.getElementById('approach-search')?.addEventListener('input', () => {
    if (!approachListIcao) return;
    renderApproachToggles(approachListIcao, approachListRequestSeq);
});

/**
 * Applies one fresh published-list entry. The entry is passed through to the
 * voice on a real change, so the readback is the report that carried the new
 * letter - not an older copy from the panel's 15-second cache.
 */
// ATASOFT v6.1.6: ATIS-driven approach aid visibility. A visual/VFR report
// hides the centerline and cone; a published instrument approach shows them.
// No clear cue changes nothing, and the manual master switches are respected.
// ATASOFT v6.1.7: the same report now also selects the runway - see
// applyAtisRunwaySelection() below.
function applyAtisApproachVisibility(entry) {
    if (!entry) return;
    const field = String(entry.airport || '').toUpperCase();
    const raw = [entry.content, ...(Array.isArray(entry.lines) ? entry.lines : [])]
        .filter(Boolean).join('\n').toUpperCase();
    if (!raw) return;
    if (!approachAtisAuto) {
        refreshAtisApproachStatus();
        return;
    }

    const { arrival, departure } = parseAtisRunways(raw);
    const cue = atisApproachCue(raw);
    if (field && field === String(airportSelector.value || '').toUpperCase()) {
        lastAtisApproach = { field, arrival, departure, cue };
        applyAtisRunwaySelection(field, arrival.length ? arrival : departure);
        refreshAtisApproachStatus();
    }

    // A runway the controller ticked by hand outranks the report, then an
    // explicit instrument/visual word, then the mere presence of a selected
    // ATIS runway (which is why the lines now appear for a plain
    // "ARR RWY 25L" report that carries no approach type at all).
    let next = null;
    if (runwayAidsManual.size) next = true;
    else if (cue === 'instrument') next = true;
    else if (cue === 'visual') next = false;
    else if (runwayAidsAuto.size) next = true;
    if (next === null || next === atisApproachAllowed) return;
    atisApproachAllowed = next;
    redrawAllRunwayAids();
    refreshAtisApproachStatus();
}

// ATASOFT v6.1.7: follow the published runway. The ATIS arrival runway (or the
// departure runway when the report carries only that) becomes the selected
// approach aid in the Approach Selector, and the previous automatic pick is
// cleared. Manual ticks survive, and an unticked runway is not re-ticked until
// the field or the report changes.
function applyAtisRunwaySelection(icao, runways) {
    const field = String(icao || '').toUpperCase();
    if (!field || field !== String(airportSelector.value || '').toUpperCase()) return;
    if (runwayAidsAirport !== field) return; // the selector is not built for this field yet

    const known = new Set(((airportInfo[field] && airportInfo[field].runways) || [])
        .map(r => String(r).toUpperCase()));
    const wanted = [];
    runways.forEach(rwy => {
        const key = `${field}-${rwy}`;
        if (known.has(String(rwy).toUpperCase()) && !atisApproachDismissed.has(key)) wanted.push(key);
    });

    let changed = false;
    Array.from(runwayAidsAuto).forEach(key => {
        if (wanted.includes(key)) return;
        runwayAidsAuto.delete(key);
        if (runwayAidsManual.has(key)) return;
        if (runwayAidsEnabled.delete(key)) {
            removeRunwayAid(key);
            changed = true;
        }
    });
    wanted.forEach(key => {
        if (runwayAidsManual.has(key) || runwayAidsAuto.has(key)) return;
        runwayAidsAuto.add(key);
        if (!runwayAidsEnabled.has(key)) {
            runwayAidsEnabled.add(key);
            changed = true;
        }
    });

    if (!changed) return;
    runwayAidsLastScale = getWorldUnitsPerPixel();
    redrawAllRunwayAids();
    renderRunwayAidToggles(field); // show the automatic ticks in the overlay
}

function setAtisApproachStatus(text) {
    const el = document.getElementById('atis-approach-status');
    if (el) el.textContent = text;
}

// One line in the Approach Selector that says what the ATIS auto selector did,
// so "no lines on the scope" is never a silent surprise.
function refreshAtisApproachStatus() {
    if (!approachAtisAuto) {
        setAtisApproachStatus('AUTO OFF - tick the runways you want below');
        return;
    }
    const field = String(lastAtisApproach.field || '').toUpperCase();
    if (!field) {
        setAtisApproachStatus('ATIS AUTO - waiting for the published report');
        return;
    }
    const autoKeys = Array.from(runwayAidsAuto);
    const manual = runwayAidsManual.size > 0;
    if (!autoKeys.length && !manual) {
        setAtisApproachStatus(`ATIS AUTO ${field} - no arrival runway published, tick a runway below`);
        return;
    }
    const vis = approachAidsVisible();
    const label = manual
        ? 'manual selection'
        : autoKeys.map(k => `RWY ${k.slice(k.indexOf('-') + 1)}`).join(' / ') + ' selected';
    setAtisApproachStatus(`ATIS AUTO ${field} - ${label}, ILS/APP lines ${vis.lines || vis.cones ? 'shown' : 'hidden'}`);
}

function acceptAtisEntry(entry, requestedIcao) {
    const letter = String((entry && entry.letter) || '').toUpperCase();
    // `airport` is the field the ATIS belongs to; the requested ICAO is only a
    // fallback, because the chime must be about the field this controller is
    // on duty at, not whichever station the page happened to ask last.
    const atisField = String((entry && entry.airport) || requestedIcao || '').toUpperCase();
    if (!letter) return currentAtisCode;
    // A station switch is a new watch, not an information change. Without this
    // guard, switching from a field whose letter was A to one whose letter was
    // B announced B as a fresh ATIS and read the wrong field's report.
    const previousAtis = atisWatchField === atisField ? String(currentAtisCode || '') : '';
    atisWatchField = atisField;
    // A new information letter is a new report: a runway the controller
    // unticked under the previous letter may be the right one again now.
    if (currentAtisCode && currentAtisCode !== letter) atisApproachDismissed.clear();
    // Apply even when the letter has not changed: the panel may have just
    // fetched the report for an already-known letter on first load.
    applyAtisApproachVisibility(entry);
    if (currentAtisCode == letter) return currentAtisCode;

    console.log(`ATIS letter updated: ${currentAtisCode} -> ${letter}`);
    currentAtisCode = letter;
    // Notify only on a REAL change - the first load starts from "Atis Error",
    // which is not a new information letter - and only when this controller
    // holds a position at that airport, so a visitor's tab stays silent.
    if (/^[A-Z]$/.test(previousAtis) && atisField && scopePositionsAt(atisField).length) {
        announceEvent(
            'atis',
            `ATIS ${atisField} - information ${letter}`,
            `A new information letter is published: ${previousAtis} to ${letter}`,
            scopeAlertSettings.atisChime,
            'atis',
            { spoken: false },
        );
        // The list response that produced the change also carries its fresh
        // `content`/`lines`. Never use the panel cache here: it can still hold
        // the previous letter and that is exactly how the old report was read
        // after the new letter had already been announced.
        if (entry && String(entry.letter || '').toUpperCase() === letter) {
            announceAtisChange(entry);
        }
    }
    // Only relabel the station when this build actually knows the airport the
    // ATIS came from - `airportInfo[data.airport].frequency` threw for anything
    // else and cost the panel its letter.
    const atisAirport = airportInfo[atisField];
    if (atisAirport) {
        document.querySelector('#station-info').innerHTML = `${stationMap.get(atisField)}-${atisAirport.frequency.CTR == null ? 'TWR' : 'CTR'} (${currentAtisCode})`;
    }
    return letter;
}

async function atisLetter(icao) {
    if (ATASOFT_GUEST) return currentAtisCode;
    const requested = String(icao || '').toUpperCase();
    const requestSeq = ++atisRequestSeq;
    try {
        const response = await fetch(`${apiBase}/${SCOPE_ATIS_LIST_PATH}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const list = await response.json();
        if (!Array.isArray(list)) throw new Error('Unexpected ATIS payload');
        // A response for a field the controller has already switched away from
        // must not overwrite the new field's letter (or read its old report).
        if (requestSeq !== atisRequestSeq
            || requested !== String(airportSelector.value || '').toUpperCase()) {
            return currentAtisCode;
        }
        const entry = list.find((item) => String((item && item.airport) || '').toUpperCase() === requested);
        // A field with no published report is not an error at this cadence. Keep
        // the last known letter and try again on the next second.
        if (!entry || !entry.letter) return currentAtisCode;
        return acceptAtisEntry(entry, requested);
    } catch (err) {
        // A transient failure must not turn a valid current letter into "Atis
        // Error" and make the next success look like a change.
        console.error('Error fetching ATIS letter:', err);
        return currentAtisCode;
    }
}

async function fetchAtisLetter(icao) {
    const currentAtisLetter = await atisLetter(icao);
    // The selector may have moved while the request was in flight. Do not let
    // the old field's response relabel or reload the new field.
    if (String(icao || '').toUpperCase() !== String(airportSelector.value || '').toUpperCase()) return;
    currentAtisCode = currentAtisLetter;
    updateAirportSelector();
}

let departuresElements = {};
let departuresTimestamps = {};
// ==========================================================================
// ATASOFT: Flight Strip Board - classic ATC strip bay for the airports the
// controller is currently working (reuses currentStations, same scope as
// the existing Departures/Arrivals tables). Rows are created once per
// aircraft and left in the DOM after that (only text content is updated
// each cycle) so drag order, the "cleared" tick and the scratchpad input
// never get disturbed by the next poll - and the panel is skipped entirely
// while closed, so it costs nothing when not in use.
// ==========================================================================
const stripsElements = { departures: {}, arrivals: {} };
const stripCleared = new Set();

function renderFlightStrips(data) {
    const panel = document.getElementById('strips-overlay');
    if (!panel || !panel.classList.contains('show')) return;
    renderStripSection('departures', data);
    renderStripSection('arrivals', data);
}

function renderStripSection(section, data) {
    const body = document.getElementById(`strips-${section}-body`);
    if (!body) return;
    const newIds = new Set();

    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp) continue;
        if (section === 'departures') {
            if (!currentStations.has(fp.departing)) continue;
            if (info.flightStatus === 'descending' || info.flightStatus === 'inFlight' || info.flightStatus === 'cruising') continue;
        } else {
            if (!currentStations.has(fp.arriving)) continue;
            if (info.isOnGround) continue;
        }
        newIds.add(id);

        let row = stripsElements[section][id];
        if (!row) {
            row = buildStripRow(section, id);
            stripsElements[section][id] = row;
            body.appendChild(row);
        }
        updateStripRow(row, id, info);
    }

    for (const id of Object.keys(stripsElements[section])) {
        if (!newIds.has(id)) {
            stripsElements[section][id].remove();
            delete stripsElements[section][id];
            stripCleared.delete(id);
        }
    }
}

function buildStripRow(section, id) {
    const row = document.createElement('div');
    row.className = 'strip-row';
    row.dataset.id = id;
    row.draggable = true;
    row.innerHTML = `
        <div class="strip-drag-handle">⠿</div>
        <div class="strip-callsign"></div>
        <div class="strip-route"></div>
        <div class="strip-vitals"></div>
        <input class="strip-scratch" type="text" maxlength="14" placeholder="note" autocomplete="off">
        <input class="strip-cleared-check" type="checkbox" title="Mark handled">
    `;

    row.addEventListener('click', (e) => {
        if (e.target.closest('input') || e.target.closest('.strip-drag-handle')) return;
        selectAircraftById(id);
    });

    const scratch = row.querySelector('.strip-scratch');
    scratch.addEventListener('click', e => e.stopPropagation());
    scratch.addEventListener('input', () => {
        const value = scratch.value.toUpperCase();
        if (value) scratchpadNotes.set(id, value);
        else scratchpadNotes.delete(id);
        const group = aircraftElements[id];
        const ac = aircraftData[id];
        if (group && ac) updateLabel(group, ac, id);
        const sideInput = document.getElementById('scratchpad-input');
        if (sideInput && sideInput.dataset.forId === id && document.activeElement !== sideInput) {
            sideInput.value = value;
        }
    });

    const clearedBox = row.querySelector('.strip-cleared-check');
    clearedBox.addEventListener('click', e => e.stopPropagation());
    clearedBox.addEventListener('change', () => {
        if (clearedBox.checked) { stripCleared.add(id); row.classList.add('strip-cleared'); }
        else { stripCleared.delete(id); row.classList.remove('strip-cleared'); }
    });

    // Simple native drag-to-reorder within this section only.
    row.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
        row.classList.add('strip-dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('strip-dragging'));
    row.addEventListener('dragover', e => e.preventDefault());
    row.addEventListener('drop', e => {
        e.preventDefault();
        const draggedId = e.dataTransfer.getData('text/plain');
        const draggedRow = stripsElements[section][draggedId];
        if (draggedRow && draggedRow !== row && draggedRow.parentNode === row.parentNode) {
            row.parentNode.insertBefore(draggedRow, row);
        }
    });

    return row;
}

function updateStripRow(row, id, info) {
    const fp = info.flightPlan;
    const carrier = id.split('-')[0];
    const number = id.split('-')[1] || '';
    const icaoCode = getAirlineIcao(id, info) || callsignMap.get(carrier) || carrier;
    const callsignText = (showFplCallsignOnRadar && fp.callsign) ? fp.callsign : (icaoCode + number);

    const callsignBox = row.querySelector('.strip-callsign');
    const stripLogoUrl = getAirlineLogoUrl(id, info);
    let stripLogo = callsignBox.querySelector('.strip-airline-logo');
    if (stripLogoUrl) {
        if (!stripLogo) {
            stripLogo = document.createElement('img');
            stripLogo.className = 'strip-airline-logo';
            stripLogo.alt = '';
            stripLogo.loading = 'lazy';
            stripLogo.referrerPolicy = 'no-referrer';
            stripLogo.addEventListener('error', () => stripLogo.remove());
            callsignBox.prepend(stripLogo);
        }
        if (stripLogo.getAttribute('src') !== stripLogoUrl) stripLogo.src = stripLogoUrl;
    } else if (stripLogo) {
        stripLogo.remove();
    }
    let callsignLabel = callsignBox.querySelector('.strip-callsign-text');
    if (!callsignLabel) {
        callsignLabel = document.createElement('span');
        callsignLabel.className = 'strip-callsign-text';
        callsignBox.appendChild(callsignLabel);
    }
    callsignLabel.textContent = callsignText;
    callsignBox.title = `${callsignText} · ${getAirlineIcao(id, info) || carrier}`;
    row.querySelector('.strip-route').textContent = `${fp.departing || '----'} → ${fp.arriving || '----'}`;
    row.querySelector('.strip-vitals').textContent =
        `${Math.round(info.altitude || 0)}ft / ${Math.round(info.speed || 0)}kt`;

    const scratch = row.querySelector('.strip-scratch');
    if (document.activeElement !== scratch) {
        scratch.value = scratchpadNotes.get(id) || '';
    }

    const clearedBox = row.querySelector('.strip-cleared-check');
    clearedBox.checked = stripCleared.has(id);
    row.classList.toggle('strip-cleared', stripCleared.has(id));
}

function initFlightStripsPanel() {
    const btn = document.getElementById('strips-button');
    const panel = document.getElementById('strips-overlay');
    if (!btn || !panel) return;
    btn.addEventListener('click', () => {
        panel.classList.toggle('show');
        if (panel.classList.contains('show')) renderFlightStrips(aircraftData);
    });
    const closeBtn = panel.querySelector('.close-svg');
    if (closeBtn) closeBtn.addEventListener('click', () => panel.classList.remove('show'));
}

function updateDepartures(data) {
    const newIds = new Set();
    const filedDepartures = filedPlansFor('dep', currentStations, data);

    //add new rows
    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp || !currentStations.has(fp.departing) || (fp.flightStatus === "landed" || info.flightStatus === "desceding" || info.flightStatus === "inFlight")) continue;

        newIds.add(id);

        const currentAltitude = parseInt(info.altitude);
        let inputCruising = document.querySelector(`#cruise-input-${id}`);
        let filedCruisingAltitude = inputCruising
            ? parseInt(inputCruising.value)
            : parseInt(fp.cruisingAltitude);
        const isCruising = info.flightStatus === "cruising" || info.flightStatus === "climbing";

        if (isCruising && (currentAltitude === filedCruisingAltitude)) {
            const group = arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete arrivalsElements[id];
            delete arrivalsTimestamps[id];
        }
        if (info.flightStatus === 'landed' || info.flightStatus === 'cruising' || info.flightStatus === 'descending') {
            const group = departuresElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete departuresElements[id];
            delete departuresTimestamps[id];

            continue;
        }

        const currentTimestamp = fp.timestamp;

        if (!departuresElements[id] || departuresTimestamps[id] !== currentTimestamp) {

            if (departuresElements[id]) departuresElements[id].remove();

            addDepartureRow(info, id);
            departuresTimestamps[id] = currentTimestamp;
        }
    }

    // ATASOFT: filed-but-not-yet-tracked departures (airport-flights.php).
    // A strip belongs on the board as soon as the plan is filed, exactly like
    // the reference site, instead of only once the aircraft is airborne and
    // matched to its plan by data.php.
    for (const { id, plan } of filedDepartures) {
        newIds.add(id);
        const filedAt = plan.filedAt || 0;
        if (!departuresElements[id] || departuresTimestamps[id] !== filedAt) {
            if (departuresElements[id]) departuresElements[id].remove();
            addDepartureRow({ flightPlan: plan, aircraftType: plan.aircraft, filedOnly: true }, id);
            departuresTimestamps[id] = filedAt;
        }
    }

    //delete rows
    for (const id in departuresElements) {
        if (!newIds.has(id)) {
            const group = departuresElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete departuresElements[id];
            delete departuresTimestamps[id];
        }
    }

    reorderDepartureRows();
}

// ATASOFT: the fileable aircraft type to show in a table's TYPE column. The
// live feed reports a model name ("Airbus A330") that AcftTypeMap turns into
// the short code (A333); a filed plan (airport-flights.php) reports whatever
// the pilot filed, which is usually already a code ("A340", "a350") but can
// be a model name - so look both up and fall back to what was filed, rather
// than leaving the cell empty for every filed row.
function tableAircraftType(info) {
    const raw = info && info.aircraftType;
    if (!raw) return '';
    const mapped = acftTypeMap.get(raw);
    if (mapped) return mapped;
    return info.filedOnly ? String(raw).toUpperCase() : '';
}

// ATASOFT: mark a row that came from the filed-plan feed (no live aircraft
// behind it yet) so it is visibly a filed strip, never mistaken for a radar
// contact with telemetry. Purely presentational - nothing here is invented.
function markFiledOnlyRow(row, plan) {
    row.classList.add('fpl-only-row');
    const filed = plan && plan.filedAt ? new Date(plan.filedAt).toLocaleTimeString() : null;
    row.title = 'Filed flight plan - no live aircraft in the feed yet'
        + (filed ? `\nFiled: ${filed}` : '')
        + (plan && plan.robloxName ? `\nPilot: ${plan.robloxName}` : '');
}

// v6.1.6: the same airline logo the scope already uses, now on the strip and
// both ARR/DEP board callsign cells.
function applyBoardCallsignLogo(cell, id, info) {
    const url = getAirlineLogoUrl(id, info);
    if (!url) return;
    cell.classList.add('board-callsign-cell');
    const logo = document.createElement('img');
    logo.className = 'board-airline-logo';
    logo.src = url;
    logo.alt = '';
    logo.loading = 'lazy';
    logo.referrerPolicy = 'no-referrer';
    logo.addEventListener('error', () => logo.remove());
    cell.prepend(logo);
}

function addDepartureRow(info, id) {
    const tableBody = document.querySelector('#departures-table tbody');
    const fp = info.flightPlan;

    // Define columns info: name and input type (or "label" for readonly)
    // ATASOFT: the cells a controller types (FL, SQK, RWY, SID, RMK and the
    // "cleared" tick) are backed by the shared flight board, keyed by this
    // flight's callsign - the same key the arrival board of the same flight
    // uses, so a level or squawk entered here is read straight back there.
    const boardKey = planFlightKey(fp);
    const columns = [
        { name: 'callsign', type: 'text', value: fp.callsign || '' },
        { name: 'type', type: 'text', value: tableAircraftType(info) },
        { name: 'arrival', type: 'label', value: fp.arriving || '' },
        { name: 'flightRules', type: 'label', value: fp.flightrules || '' },
        { name: 'rwy', type: 'text', value: boardKey ? getFlightField(boardKey, 'rwy') : '' },
        { name: 'sid', type: 'text', value: boardKey ? getFlightField(boardKey, 'sid') : '' },
        // The FL column. Still named "climb" internally because
        // updateDepartures() reads #cruise-input-<row id> for its cruise-level
        // comparison - the stored value is the shared board's `fl`.
        { name: 'climb', type: 'text', value: (boardKey ? getFlightField(boardKey, 'fl') : '') || fp.flightlevel || '' },
        { name: 'squawk', type: 'text', value: boardKey ? getFlightField(boardKey, 'squawk') : '' },
        { name: 'c', type: 'checkbox', value: boardKey ? getFlightField(boardKey, 'cleared') === '1' : false },
        { name: 'rmk', type: 'text', value: boardKey ? getFlightField(boardKey, 'rmk') : '' },
    ];

    // Create a new table row
    const newRow = document.createElement('tr');
    newRow.id = id;
    if (boardKey) {
        newRow.dataset.flightKey = boardKey;
        if (fp.departing) newRow.dataset.opsDep = fp.departing;
        if (fp.arriving) newRow.dataset.opsArr = fp.arriving;
    }
    newRow.dataset.filedFl = fp.flightlevel || '';
    if (info.filedOnly) markFiledOnlyRow(newRow, fp);

    columns.forEach(col => {
        const cell = document.createElement('td');

        if (col.type === 'label') {
            // Disabled input for label
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value;
            input.disabled = true;
            input.style.width = '100%';
            input.autocomplete = 'off';
            cell.appendChild(input);

        } else if (col.type === 'checkbox') {
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.name = col.name;
            input.checked = col.value === true;  // set checked state
            input.style.display = 'block';
            input.style.margin = '0 auto';
            cell.style.textAlign = 'center';
            input.autocomplete = 'off';
            cell.appendChild(input);

            input.addEventListener('change', () => {
                if (input.checked) {
                    input.dataset.checkedAt = Date.now();
                } else {
                    delete input.dataset.checkedAt;
                }
                commitRowOpsField(newRow, 'c', input.checked);
                reorderDepartureRows();
                // ATASOFT: the data argument is required - updateDepartures()
                // walks it, so calling it with nothing threw
                // "Cannot convert undefined or null to object" the moment a
                // row's cleared tick was used.
                updateDepartures(aircraftData);
            });

        } else if (col.name === 'climb') {
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('id', `cruise-input-${id}`)
            input.setAttribute('maxlength', '6');
            input.title = 'Cruise level for this flight - shared with the other controller';
            input.dataset.baseTitle = input.title;
            input.autocomplete = 'off';
            cell.appendChild(input);
        } else {
            // Default text input
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('maxlength', col.name === 'squawk' ? '4' : '40');
            input.autocomplete = 'off';
            if (col.name === 'squawk') input.title = 'Discrete squawk assigned to this flight (starts empty) - shared';
            cell.appendChild(input);
        }

        // ATASOFT: every operator-entered cell of a row is pushed to the
        // shared board on change (never per keystroke), so another controller
        // sees it within a couple of seconds.
        const boardField = OPS_FIELD_BY_COLUMN[col.name];
        if (boardField) {
            const input = cell.querySelector('input');
            if (input) {
                input.addEventListener('change', () => {
                    commitRowOpsField(newRow, col.name, input.type === 'checkbox' ? input.checked : input.value);
                });
            }
        }

        if (col.name === 'callsign') applyBoardCallsignLogo(cell, id, info);
        newRow.appendChild(cell);
    });

    tableBody.appendChild(newRow);
    departuresElements[id] = newRow;
    syncRowOpsTitle(newRow);
}

function reorderDepartureRows() {
    const tableBody = document.querySelector('#departures-table tbody');

    const unchecked = [];
    const checked = [];

    for (const id in departuresElements) {
        const row = departuresElements[id];
        const cb = row.querySelector('input[name="c"]');
        const isChecked = cb?.checked;

        if (isChecked) {
            checked.push({ id, checkedAt: parseInt(cb.dataset.checkedAt || '0') });
        } else {
            unchecked.push({ id, timestamp: departuresTimestamps[id] });
        }
    }

    // Sort unchecked by flightplan timestamp (newest first)
    unchecked.sort((a, b) => b.timestamp - a.timestamp);

    // Sort checked by checkedAt (newest first — so they appear at top of checked group)
    checked.sort((a, b) => a.checkedAt - b.checkedAt);

    const sortedIds = [...checked.map(e => e.id), ...unchecked.map(e => e.id)];

    for (const id of sortedIds) {
        const row = departuresElements[id];
        if (row) tableBody.appendChild(row); // reordering
    }
}

let arrivalsElements = {};
let arrivalsTimestamps = {};
function updateArrivals(data) {
    const newIds = new Set();
    const filedArrivals = filedPlansFor('arr', currentStations, data);

    //add new rows
    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp || !currentStations.has(fp.arriving) || info.isOnGround) continue;

        newIds.add(id);

        const currentAltitude = parseInt(info.altitude);
        const isCruising = info.flightStatus === "cruising" || "climbing";

        if (info.flightStatus === 'landed') {
            const group = arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete arrivalsElements[id];
            delete arrivalsTimestamps[id];

            continue;
        }

        const currentTimestamp = fp.timestamp;

        if (!arrivalsElements[id] || arrivalsTimestamps[id] !== currentTimestamp) {

            if (arrivalsElements[id]) arrivalsElements[id].remove();

            addArrivalsRow(info, id);
            arrivalsTimestamps[id] = currentTimestamp;
        }
    }

    // ATASOFT: filed-but-not-yet-tracked arrivals (airport-flights.php) - the
    // inbound board should list a flight from the moment its plan is filed.
    for (const { id, plan } of filedArrivals) {
        newIds.add(id);
        const filedAt = plan.filedAt || 0;
        if (!arrivalsElements[id] || arrivalsTimestamps[id] !== filedAt) {
            if (arrivalsElements[id]) arrivalsElements[id].remove();
            addArrivalsRow({ flightPlan: plan, aircraftType: plan.aircraft, filedOnly: true }, id);
            arrivalsTimestamps[id] = filedAt;
        }
    }

    //delete rows
    for (const id in arrivalsElements) {
        if (!newIds.has(id)) {
            const group = arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete arrivalsElements[id];
            delete arrivalsTimestamps[id];
        }
    }

    //reorderDepartureRows();
}

function addArrivalsRow(info, id) {
    const tableBody = document.querySelector('#arrivals-table tbody');
    const fp = info.flightPlan;

    // Define columns info: name and input type (or "label" for readonly)
    // ATASOFT: same shared board as the departure table (see
    // addDepartureRow) - the arrival controller reads the level and squawk
    // the departure controller issued, and can change them if the flight is
    // re-cleared en route.
    const boardKey = planFlightKey(fp);
    const columns = [
        { name: 'callsign', type: 'text', value: fp.callsign || '' },
        { name: 'type', type: 'text', value: tableAircraftType(info) },
        // ATASOFT: where the inbound is coming FROM. When the system already
        // knows it (the flight's own filed plan carries its departure
        // airport) it is written here for the controller instead of being
        // left for someone to type - which is the point at a busy field.
        // Empty, with the reason in the tooltip, when there is no plan yet.
        { name: 'from', type: 'label', value: fp.departing || '' },
        { name: 'rwy', type: 'text', value: boardKey ? getFlightField(boardKey, 'rwy') : '' },
        { name: 'fl', type: 'text', value: (boardKey ? getFlightField(boardKey, 'fl') : '') || fp.flightlevel || '' },
        { name: 'squawk', type: 'text', value: boardKey ? getFlightField(boardKey, 'squawk') : '' },
        { name: 'stand', type: 'text', value: boardKey ? getFlightField(boardKey, 'stand') : '' },
        { name: 'rmk', type: 'text', value: boardKey ? getFlightField(boardKey, 'rmk') : '' },
    ];

    // Create a new table row
    const newRow = document.createElement('tr');
    newRow.id = id;
    if (boardKey) {
        newRow.dataset.flightKey = boardKey;
        if (fp.departing) newRow.dataset.opsDep = fp.departing;
        if (fp.arriving) newRow.dataset.opsArr = fp.arriving;
    }
    newRow.dataset.filedFl = fp.flightlevel || '';
    if (info.filedOnly) markFiledOnlyRow(newRow, fp);

    columns.forEach(col => {
        const cell = document.createElement('td');

        if (col.type === 'label') {
            // Disabled input for label
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value;
            input.disabled = true;
            input.style.width = '100%';
            input.autocomplete = 'off';
            cell.appendChild(input);
            if (col.name === 'from') {
                // Says where the value came from (or why there is none) - it
                // is read from the filed plan, never guessed.
                const name = col.value && airportInfo[col.value] ? ` - ${airportInfo[col.value].name}` : '';
                input.title = col.value
                    ? `From ${col.value}${name} (from this flight's filed plan)`
                    : 'Not known yet - this flight has no filed plan on the feed';
            }
        } else {
            // Default text input
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('maxlength', col.name === 'squawk' ? '4' : '40');
            input.autocomplete = 'off';
            if (col.name === 'fl') {
                input.title = 'Cleared level - shared with the other controller';
                // Kept so the level-check tooltip (see applyLevelMatch) can
                // hand the plain explanation back when the flight is not on
                // its level.
                input.dataset.baseTitle = input.title;
            }
            if (col.name === 'squawk') input.title = 'Discrete squawk assigned to this flight (starts empty) - shared';
            cell.appendChild(input);
        }

        const boardField = OPS_FIELD_BY_COLUMN[col.name];
        if (boardField) {
            const input = cell.querySelector('input');
            if (input) {
                input.addEventListener('change', () => {
                    commitRowOpsField(newRow, col.name, input.value);
                });
            }
        }

        if (col.name === 'callsign') applyBoardCallsignLogo(cell, id, info);
        newRow.appendChild(cell);
    });

    tableBody.appendChild(newRow);
    arrivalsElements[id] = newRow;
    syncRowOpsTitle(newRow);
}

// ==========================================================================
// ATASOFT: shared flight board integration.
//
// The DEP/ARR boards and the aircraft panel all read and write the same
// per-flight record (see flightBoard.js), so the level a departure controller
// clears a flight at, and the squawk they issue, are the same values the
// arrival controller sees - and either of them can change them. Values are
// committed on `change` (blur / Enter / tick), never on every keystroke, so a
// shared write can't happen mid-word.
// ==========================================================================

// Table column -> shared-board field. 'climb' is the departure table's FL
// column (see addDepartureRow); 'c' is its cleared tick.
const OPS_FIELD_BY_COLUMN = {
    climb: 'fl', fl: 'fl', squawk: 'squawk', rwy: 'rwy', sid: 'sid', stand: 'stand', rmk: 'rmk', c: 'cleared',
};

// Columns whose input the board is allowed to rewrite while the row is open.
const OPS_SYNCED_COLUMNS = ['climb', 'fl', 'squawk', 'rwy', 'sid', 'stand', 'rmk'];

/** The shared-board key for a flight plan, or null when it has no callsign. */
function planFlightKey(fp) {
    if (!fp) return null;
    return flightKeyFor(fp.callsign || fp.realcallsign || fp.robloxName || '');
}

/**
 * Who made the edit, as an honest label: the controller's own ATC24 name when
 * one is set (that is what the shared board's "set by" line and the
 * server-side amendment check both need), otherwise the station this radar is
 * working.
 */
function currentControllerLabel() {
    const name = localAtcName();
    if (name) return name;
    return airportSelector && airportSelector.value ? airportSelector.value : '';
}

function commitRowOpsField(row, column, value) {
    const field = OPS_FIELD_BY_COLUMN[column];
    const key = row && row.dataset ? row.dataset.flightKey : null;
    if (!field || !key) return;
    setFlightField(key, field, value, {
        by: currentControllerLabel(),
        dep: row.dataset.opsDep || '',
        arr: row.dataset.opsArr || '',
    });
    syncRowOpsTitle(row);
}

/** Read-only tooltip on a row's callsign cell: what is on the shared board
 *  for this flight and who put it there. Never shown when there is nothing. */
function syncRowOpsTitle(row) {
    if (!row || !row.dataset) return;
    const key = row.dataset.flightKey;
    if (!key) return;
    const input = row.querySelector('input[name="callsign"]');
    if (!input) return;
    const meta = formatFlightMeta(getFlightRecord(key));
    if (meta) input.title = meta;
    else input.removeAttribute('title');
}

/**
 * Applies shared-board values to the rows already on screen. Runs on every
 * board change and once per data cycle, so a row created before the board
 * arrived (or edited by another controller since) shows the current values.
 * Never touches the element the controller is typing in, and never invents a
 * value for a field nobody has set.
 */
function applyFlightBoardToTables(data) {
    const live = data || aircraftData || {};
    document.querySelectorAll('#departures-table tbody tr, #arrivals-table tbody tr').forEach(row => {
        const key = row.dataset ? row.dataset.flightKey : null;
        const rec = key ? getFlightRecord(key) : null;

        if (rec) {
            for (const column of OPS_SYNCED_COLUMNS) {
                const input = row.querySelector(`input[name="${column}"]`);
                if (!input || input === document.activeElement) continue;
                const field = OPS_FIELD_BY_COLUMN[column];
                let value = typeof rec[field] === 'string' ? rec[field] : '';
                // No controller-set level (never set, or just cleared) means the
                // column falls back to the LEVEL THE PILOT FILED - the same value
                // it showed before there was a shared board - rather than keeping
                // a stale value on screen or showing an empty level.
                if (value === '' && field === 'fl') value = row.dataset.filedFl || '';
                if (input.value !== value) input.value = value;
            }
        }

        // ATASOFT: runs for every row, with or without a shared record - the
        // level check is about what the aircraft is doing right now.
        applyLevelMatch(row, live, rec);

        if (!rec) return;
        const cleared = row.querySelector('input[name="c"]');
        if (cleared && cleared !== document.activeElement) {
            const wanted = rec.cleared === '1';
            if (cleared.checked !== wanted) {
                cleared.checked = wanted;
                if (wanted) cleared.dataset.checkedAt = cleared.dataset.checkedAt || Date.now();
                else delete cleared.dataset.checkedAt;
            }
        }
        syncRowOpsTitle(row);
    });

    // The amendment rule is part of what the board shows (read-only cells carry
    // the reason), so it is refreshed with the values on every cycle.
    applyAmendmentLocks();
}

// --- level check: mark a flight that is sitting on its level ------------

// ATASOFT: how close to the cleared level still counts as "on level". A real
// level bust is tens of feet, but the feed's altitude is rounded and an
// aircraft in level flight still bobs a little, so a small band is used
// instead of an exact match (the reporter asked for FL050 +/- 200 ft).
const LEVEL_MATCH_FT = 200;

/**
 * Reads a level the way controllers write it and returns FEET, or null when
 * the text is not a level at all (so nothing is marked on a half-typed cell):
 *   "FL050" / "FL50" / "050" / "340" -> flight level, x100 ft
 *   "5000" / "10500"                  -> already feet
 */
function parseLevelFeet(value) {
    const text = String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!text) return null;
    const level = text.startsWith('FL') ? text.slice(2) : text;
    if (!/^\d+$/.test(level)) return null;
    if (text.startsWith('FL')) return level.length <= 3 ? parseInt(level, 10) * 100 : null;
    if (level.length <= 3) return parseInt(level, 10) * 100; // "050", "340" = a level
    if (level.length <= 5) return parseInt(level, 10);       // "5000" = feet
    return null;
}

/**
 * Marks (green) the FL cell of a row whose aircraft is actually ON that level
 * right now, within LEVEL_MATCH_FT. The level compared against is the one in
 * the cell - the controller's cleared level when one was set, otherwise the
 * filed one - and the tooltip says which, plus the live altitude. A row with
 * no live aircraft (a filed-only strip) is never marked, because there is no
 * altitude to compare.
 */
function applyLevelMatch(row, live, rec) {
    const input = row.querySelector('input[name="climb"], input[name="fl"]');
    if (!input) return;
    const baseTitle = input.dataset.baseTitle || 'Level';

    const info = live ? live[row.id] : null;
    const altitude = info && typeof info.altitude === 'number' ? info.altitude : null;
    const levelFt = parseLevelFeet(input.value);
    const airborne = altitude !== null && !info.isOnGround;
    const onLevel = airborne && levelFt !== null && Math.abs(altitude - levelFt) <= LEVEL_MATCH_FT;
    const differs = airborne && levelFt !== null && !onLevel;

    input.classList.toggle('fl-level-match', onLevel);
    row.classList.toggle('fl-level-mismatch', differs);

    if (onLevel) {
        const source = rec && rec.fl ? 'cleared level' : 'filed level';
        input.title = `At ${altitude} ft - ON LEVEL ${input.value} (${levelFt} ft, ${source})`;
    } else if (differs) {
        const delta = altitude - levelFt;
        input.title = `At ${altitude} ft - ${Math.abs(delta)} ft ${delta > 0 ? 'above' : 'below'} ${input.value} (${levelFt} ft)`;
    } else {
        input.title = baseTitle;
    }
}

// --- aircraft panel: FL + squawk for the selected flight ----------------

function renderFlightOpsCard(id, info, callsignDisplay) {
    const container = document.getElementById('flight-ops-container');
    if (!container) return;

    // Prefer the filed callsign (the same key the boards use); fall back to
    // the ICAO callsign shown in this panel when no plan is filed.
    const key = planFlightKey(info && info.flightPlan) || flightKeyFor(callsignDisplay);
    if (!key) {
        container.innerHTML = '';
        return;
    }

    if (container.dataset.forKey !== key) {
        container.dataset.forKey = key;
        container.innerHTML = `
            <div class="flight-ops-card">
                <div class="flight-ops-head">
                    <span class="flight-ops-title">OPS - SHARED WITH THE OTHER CONTROLLER</span>
                    <span class="flight-ops-status" id="flight-ops-status"></span>
                </div>
                <div class="flight-ops-row">
                    <label for="flight-ops-fl">FL</label>
                    <input id="flight-ops-fl" name="fl" type="text" maxlength="6" autocomplete="off" placeholder="e.g. FL340"
                        data-ops-dep="${(info.flightPlan && info.flightPlan.departing) || ''}"
                        data-ops-arr="${(info.flightPlan && info.flightPlan.arriving) || ''}">
                    <label for="flight-ops-squawk">SQUAWK</label>
                    <input id="flight-ops-squawk" name="squawk" type="text" maxlength="4" autocomplete="off" placeholder="----">
                </div>
                <div class="flight-ops-note" id="flight-ops-note"></div>
            </div>`;
        const push = (field, input) => {
            if (!input) return;
            input.addEventListener('change', () => {
                setFlightField(key, field, input.value, {
                    by: currentControllerLabel(),
                    dep: (info.flightPlan && info.flightPlan.departing) || '',
                    arr: (info.flightPlan && info.flightPlan.arriving) || '',
                });
                syncFlightOpsCard();
            });
        };
        push('fl', container.querySelector('#flight-ops-fl'));
        push('squawk', container.querySelector('#flight-ops-squawk'));
    }

    syncFlightOpsCard();
}

/** Mirrors the shared record into the open panel card - but never into the
 *  input the controller is typing in. */
function syncFlightOpsCard() {
    const container = document.getElementById('flight-ops-container');
    if (!container || !container.dataset.forKey) return;
    const key = container.dataset.forKey;
    const rec = getFlightRecord(key);
    const flInput = container.querySelector('#flight-ops-fl');
    const sqInput = container.querySelector('#flight-ops-squawk');
    if (flInput && flInput !== document.activeElement) flInput.value = (rec && rec.fl) || '';
    if (sqInput && sqInput !== document.activeElement) sqInput.value = (rec && rec.squawk) || '';

    const note = container.querySelector('#flight-ops-note');
    if (note) {
        const meta = formatFlightMeta(rec);
        const permission = getFlightAmendmentPermission({
            dep: flInput ? (flInput.dataset.opsDep || '') : '',
            arr: flInput ? (flInput.dataset.opsArr || '') : '',
        });
        const base = meta
            ? meta.replace('\n', ' - ')
            : 'Nothing set yet. FL and squawk typed here are shared with every other controller on this flight.';
        // The reason an amendment is refused is part of the card, not a
        // console message: the controller has to be able to see it.
        note.textContent = permission.held
            ? base
            : `${base} | Flight-plan cells read-only: ${permission.reason}.`;
        note.classList.toggle('flight-ops-note--locked', !permission.held);
        applyAmendmentLocks();
    }
    const status = container.querySelector('#flight-ops-status');
    if (status) {
        const shared = isFlightBoardShared();
        status.textContent = shared ? 'SHARED' : 'LOCAL ONLY';
        status.className = 'flight-ops-status ' + (shared ? 'shared' : 'local');
        status.title = shared
            ? 'Saved on the server: other controllers see these values.'
            : 'The shared board is unreachable, so these values are only in this browser.';
    }
}

// --- published ATIS -> generator ----------------------------------------

/** Selects the published runways on a runway <select> AND refreshes the custom
 *  multiselect widget that mirrors it (the widget builds its own checkbox list
 *  from the native select's state, so the native state alone is not enough). */
function applyRunwaySelection(selectEl, runways) {
    if (!selectEl) return [];
    const wanted = new Set((runways || []).map(r => String(r).toUpperCase()));
    const matched = [];
    Array.from(selectEl.options).forEach(option => {
        const isWanted = wanted.has(String(option.value).toUpperCase());
        option.selected = isWanted;
        if (isWanted) matched.push(String(option.value));
    });
    if (typeof selectEl.loadOptions === 'function') selectEl.loadOptions();
    selectEl.dispatchEvent(new Event('change'));
    return matched;
}

/**
 * Loads a published report into the generator: the information letter it is
 * next after (the generator builds the NEXT report), its dep/arr runways and
 * its QNH. Only values that are really published are applied - a missing QNH
 * or runway list is reported in the status label instead of guessed.
 */
function applyPublishedAtisToGenerator(entry, parsed) {
    parsed = parsed || parsePublishedAtis(entry);
    const icao = String(parsed.airport || '').toUpperCase();
    if (icao && airportInfo[icao] && airportSelector.value !== icao) {
        airportSelector.value = icao;
        const dropdown = document.getElementById('airport-dropdown-app');
        if (dropdown) dropdown.value = icao;
        updateAirportSelector();
    }

    if (parsed.letter) {
        // The published letter IS the current information; the generator
        // produces the next one (see generateATIS).
        currentAtisCode = parsed.letter;
    }

    const matchedDep = applyRunwaySelection(document.getElementById('depRwy'), parsed.dep);
    const matchedArr = applyRunwaySelection(document.getElementById('arrRwy'), parsed.arr);

    const qnhInput = document.getElementById('qnh');
    if (qnhInput && parsed.qnhHpa) qnhInput.value = String(parsed.qnhHpa);

    generateATIS();

    const label = document.getElementById('copied-text');
    if (label) {
        const bits = [];
        if (parsed.letter) bits.push(`ATIS ${parsed.letter} was current`);
        if (matchedDep.length) bits.push(`DEP RWY ${matchedDep.join(' ')}`);
        if (matchedArr.length) bits.push(`ARR RWY ${matchedArr.join(' ')}`);
        if (parsed.qnhSource) bits.push(`QNH ${parsed.qnhSource}`);
        const missing = [];
        if (parsed.dep.length > matchedDep.length) missing.push(`dep runway(s) ${parsed.dep.join('/')} not in this field's runway list`);
        if (parsed.arr.length > matchedArr.length) missing.push(`arr runway(s) ${parsed.arr.join('/')} not in this field's runway list`);
        label.textContent = `Loaded from published ATIS: ${bits.join(' - ')}${missing.length ? `. Note: ${missing.join('; ')}.` : ''}`;
    }
}

function preserveFocusWhileUpdating(updateFunction) { //note
    const activeEl = document.activeElement;
    if (!activeEl || !activeEl.name || activeEl.type != 'text') {
        // No focused input, just update normally
        updateFunction();
        return;
    }

    const inputName = activeEl.name;
    // ATASOFT: a row without an id used to reach querySelector('#') below and
    // throw "'#' is not a valid selector" - which aborted the whole render
    // every second while a strip input had focus. Nothing to re-focus without
    // an id, so just update.
    const rowEl = activeEl.parentElement && activeEl.parentElement.parentElement;
    const rowId = rowEl ? rowEl.id : '';
    if (!rowId) {
        updateFunction();
        return;
    }
    const selectionStart = activeEl.selectionStart;
    const selectionEnd = activeEl.selectionEnd;

    updateFunction();

    // ATASOFT: restoring focus is cosmetic - it must never be able to abort a
    // render. A row can disappear between the update and this lookup (the
    // aircraft left the feed), and a throw here used to skip the rest of
    // fetchData() - departures, arrivals, strips, boards and winds - every
    // second for as long as the input stayed focused (reported in the console
    // as "Failed to execute 'querySelector' ... '#' is not a valid selector").
    try {
        const tableBody = rowEl.parentElement;
        if (!tableBody) return;
        const row = rowId ? tableBody.querySelector(`#${CSS.escape(rowId)}`) : null;
        if (!row) return;
        const input = row.querySelector(`input[name="${CSS.escape(inputName)}"]`);
        if (input) {
            input.focus();
        }
    } catch (_) {
        // Nothing to restore - the update itself already happened.
    }
    /*
    let inputToFocus = null;
    for (const input of inputs) {
        if (input.value === inputValue) {
            inputToFocus = input;
            break;
        }
    }

    if (inputToFocus) {
        inputToFocus.focus();
        if (selectionStart !== null && selectionEnd !== null) {
            inputToFocus.setSelectionRange(selectionStart, selectionEnd);
        }
    }*/
}

function addAirportChart(container) {
    // 9.1.2: the chart library shows the clean, transparent, gold radar chart.
    // The untouched originals stay under public/assets/maps/<ICAO>/.
    const chartUrl = assetUrl(`public/assets/radar-charts/${airportSelector.value}.svg`);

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
    img.alt = `${airportSelector.value} Radar Chart`;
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
            previousChartTransform = transform;
            img.style.transform =
                `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`;
        }

        if (previousChartTransform != null) {
            transform = previousChartTransform;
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
            previousChartTransform = transform;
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

//aircraft fetures
function updateGroundAircraftLayer(data, cont) {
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

        let group = groundAircraftElements[id];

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
                label.setAttribute('font-size', clampLabelPx(groundLabelFontSize) / firstGroundPx);
                label.setAttribute('x', LABEL_OFFSET_PX / firstGroundPx);
                label.setAttribute('y', LABEL_DROP_PX / firstGroundPx);
                label.dataset.pxPerUnit = String(firstGroundPx);
            }
            label.classList.add("ground-aircraft-label");
            label.setAttribute('id', "aircraft-label");
            // Screen-pixel offsets, as updateGroundLabel derives them.
            label.setAttribute("x", LABEL_OFFSET_PX / groundPxPerUnit()); // offset for label
            label.setAttribute("y", LABEL_DROP_PX / groundPxPerUnit()); // offset for label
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
                    isDraggingGroundLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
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
                displayOverlay(id, aircraftData[id]);
            });

            group.appendChild(icon);
            group.appendChild(label);
            group.insertBefore(connector, group.firstChild);
            svg.appendChild(group);

            groundAircraftElements[id] = group;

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
    for (const id in groundAircraftElements) {
        if (!newIds.has(id)) {
            const group = groundAircraftElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete groundAircraftElements[id];
            console.log(`Removed ground aircraft ${id}`);
        }
    }

    //console.log(groundAircraftElements);
}

function updateGroundLabel(group, info, id) {
    if (!group || !info) return;
    const text = group.querySelector("text");
    const label = group.querySelector(".ground-aircraft-label");
    if (!text || !label) return;

    let color = 'white';

    if (info.flightPlan != null) {
        if (currentStations.has(info.flightPlan.departing)) {
            color = '#48b8fb';
        }
        if (currentStations.has(info.flightPlan.arriving)) {
            color = '#fce241';
        }
        if (info.flightPlan.flightrules == 'VFR' && (currentStations.has(info.flightPlan.departing) || currentStations.has(info.flightPlan.arriving))) {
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
        clampLabelPx(groundLabelFontSize * groundSliderValue) / groundPxUnit);
    label.dataset.pxPerUnit = String(groundPxUnit);

    const callsignParts = id.split("-");
    const carrier = callsignParts[0];
    const number = callsignParts[1] || '';

    const star = label.getAttribute('pinned') == 'true' ? '★ ' : '';
    const icaoCode = getAirlineIcao(id, info) || callsignMap.get(carrier) || carrier;
    const typeDisplay = acftTypeMap.get(info.aircraftType) || info.aircraftType || '';
    const fplCallsignGround = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    const groundCallsignText = showFplCallsignOnRadar && fplCallsignGround ? fplCallsignGround : (icaoCode + number);

    text.innerHTML = `
        <tspan id='span1' dx="0" dy="0em">${star + groundCallsignText + ' ' + info.speed}kt ${typeDisplay}</tspan>
    `;
    if (info.flightPlan == null) {
        text.querySelector('#span1').innerHTML += " [NO FLP]";
    }
    text.setAttribute('transform', `rotate(-${groundOffsetFor(airportSelector.value).r})`);

    // ATASOFT: the block's place - which side of the symbol it goes on and the
    // fixed screen-pixel gap to it (see chooseLabelAnchor) - needs the block's
    // measured width, so it is set here, after the text exists. It used to be a
    // shared `textAlign` flag plus a world-unit offset, which is why these blocks
    // walked away from their aircraft as the diagram was zoomed in.
    const blockWidth = text.getBBox().width;
    const anchor = chooseLabelAnchor(label, (label.getScreenCTM() || { e: 0 }).e, blockWidth, LABEL_OFFSET_PX);
    label.dataset.anchor = anchor;
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', (anchor === 'end' ? -LABEL_OFFSET_PX : LABEL_OFFSET_PX) / groundPxUnit);
        label.setAttribute('y', LABEL_DROP_PX / groundPxUnit);
    }
    updateGroundConnector(group);
}

function updateGroundConnector(group) {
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

    const rad = -groundOffsetFor(airportSelector.value).r * Math.PI / 180; // negative to go from screen → map
    const fromX = x * Math.cos(rad) - y * Math.sin(rad);
    const fromY = x * Math.sin(rad) + y * Math.cos(rad);

    // Set line attributes (converted into group-relative coords)
    connector.setAttribute("x1", fromX);
    connector.setAttribute("y1", fromY);
    connector.setAttribute("x2", circleCenter.x);
    connector.setAttribute("y2", circleCenter.y);
}

function labelGroundMove(e, label, svg, group, start) {
    if (!isDraggingGroundLabel.bool || isDraggingGroundLabel.label != label) {
        return;
    }
    let adjustX = 1;
    let adjustY = 1;

    if (window.innerWidth < svg.getAttribute('width')) {
        adjustX = svg.getAttribute('width') / window.innerWidth;
    }

    if (window.innerHeight < svg.getAttribute('height')) {
        adjustY = svg.getAttribute('height') / window.innerHeight;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    start.x = e.clientX;
    start.y = e.clientY;

    const x = parseFloat(label.getAttribute('x')) + dx * groundCurrentZoom * adjustX;
    const y = parseFloat(label.getAttribute('y')) + dy * groundCurrentZoom * adjustY;
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    //connector
    updateGroundConnector(group);
}

/*
...................................................................................................................*/

//aircraft fetures
let aircraftElements = {}; // Maps aircraft ID to <g> element

// ATASOFT: the glide maths lives in src/aircraftMotion.js (pure, no DOM) so it
// can be tested in Node; this half is the frame loop and the SVG writes. Every
// poll now re-aims each symbol from where it currently is, so a report that
// lands mid-glide continues the movement instead of restarting it (see the
// module header for why the scope needed this at all).
const aircraftMotion = new Map(); // id -> glide state (src/aircraftMotion.js)
let aircraftMotionFrame = 0;
// ATASOFT v6.1.9: while a recorded flight is playing on the real scope, the
// live follow camera must not fight the replay camera for the same viewBox.
let replayMode = false;
// The scope's fitted viewBox width, recorded when the coast chart sets the
// initial camera. Replay uses it to size its aircraft symbols exactly like the
// live ones without guessing from a zoom factor that a programmatic view change
// may not have updated.
let radarFitWidth = 0;
let aircraftMotionTick = 0;
// How long a pending frame may go without ever running before it is treated as
// dead. requestAnimationFrame is paused in a hidden tab, and a handle requested
// just before the tab was hidden can sit there forever: the aircraft would then
// stay frozen for the rest of the session because every later poll saw
// "a frame is already pending" and asked for nothing. One poll (1 s) is a safe
// threshold - a running loop updates this stamp on every frame.
const AIRCRAFT_MOTION_STALE_MS = 600;

// Writes the interpolated position and heading onto the aircraft's group. The
// camera follow lives here too: the scope is centred on the symbol's CURRENT
// position, not on the raw poll target, so the map does not jump ahead of the
// aircraft it is following (and back again on the next frame).
function drawAircraftMotion(id, state, group) {
    group.setAttribute('transform', `translate(${state.x.toFixed(3)}, ${state.y.toFixed(3)})`);
    if (state.rotater === undefined) state.rotater = group.querySelector('#rotater');
    if (state.rotater) state.rotater.setAttribute('transform', `rotate(${normalizeHeading(state.heading).toFixed(2)})`);
    // The trail's newest leg has to end where the nose is, not where the last
    // poll reported it: otherwise the symbol glides away and leaves its own
    // track pointing at empty space for the rest of the poll window.
    updateTrailHead(id, state);
    if (!replayMode && id == curentAircraftId && followSelectedAircraft) {
        const mapSvg = document.getElementById('map-svg');
        if (mapSvg) {
            const vb = mapSvg.viewBox.baseVal;
            vb.x = state.x - vb.width / 2;
            vb.y = state.y - vb.height / 2;
        }
    }
}

function stepAircraftMotion(now) {
    aircraftMotionFrame = 0;
    aircraftMotionTick = now;
    let active = false;
    for (const [id, state] of aircraftMotion) {
        const group = aircraftElements[id];
        if (!group) { aircraftMotion.delete(id); continue; }
        if (advanceGlide(state, now)) active = true;
        drawAircraftMotion(id, state, group);
    }
    if (active) scheduleAircraftMotion();
}

function scheduleAircraftMotion() {
    const now = performance.now();
    if (aircraftMotionFrame && now - aircraftMotionTick < AIRCRAFT_MOTION_STALE_MS) return;
    if (aircraftMotionFrame) {
        cancelAnimationFrame(aircraftMotionFrame);
        aircraftMotionFrame = 0;
    }
    aircraftMotionFrame = requestAnimationFrame(stepAircraftMotion);
}

// A new report for one aircraft: start (or re-aim) its glide from wherever it
// is right now. Safe to call with a brand-new aircraft - it appears in place.
function moveAircraftTo(id, group, x, y, heading, info) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const state = aircraftMotion.get(id);
    if (!state) {
        const fresh = createGlide(x, y, heading);
        aircraftMotion.set(id, fresh);
        drawAircraftMotion(id, fresh, group);
        return;
    }
    // Forward-only: a fixed-wing aircraft never glides backwards, however the
    // report jitters (see aircraftMotion.js). Helicopters and ground movement
    // are exempt, and are the only things that may travel against the nose.
    const options = { allowBackward: allowsBackwardMotion(info) };
    if (retargetGlide(state, x, y, heading, performance.now(), options)) scheduleAircraftMotion();
}

function updateAircraftLayer(data) {
    // ATASOFT v7.0.8: while a recording plays, the live scope must not create
    // or move current aircraft behind it. Replay draws only the recorded
    // second, so a late live feed can never flash today's traffic over it.
    if (replayMode) return;
    const newIds = new Set();
    const svg = document.getElementById('map-svg');

    let trailsLayer = document.getElementById('trails-layer');
    if (!trailsLayer && svg) {
        trailsLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        trailsLayer.setAttribute('id', 'trails-layer');
        svg.appendChild(trailsLayer); // ensures it's above the map and other background layers
    }
    // ATASOFT: #map-svg is injected asynchronously (the map loads after this
    // module's settings listeners run), so a persisted settings toggle that
    // fires on load used to reach here with svg === null and throw
    // "Cannot read properties of null (reading 'appendChild')". Missing the
    // trails layer for one cycle is harmless - the next data cycle adds it.
    if (!trailsLayer) return;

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

        let group = aircraftElements[id];

        if (!group) {
            // Create new group for aircraft + label
            console.log(`Creating new group for aircraft ${id}`);
            group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.setAttribute('id', `ac-${id}`);
            group.classList.add('aircraft-group');

            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            icon.setAttribute('r', 2);
            icon.setAttribute('r', parseFloat(icon.getAttribute('r')) * currentZoom);
            icon.setAttribute('fill', '#f2f2fb');
            icon.classList.add('aircraft-icon');
            icon.style.cursor = 'pointer';
            // ATASOFT: double-clicking the aircraft's own radar dot also
            // opens its info panel, same as double-clicking its label.
            icon.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                displayOverlay(id, aircraftData[id]);
            });

            const planeIcon = getPlaneIcon(type, group, heading);

            const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
            label.setAttribute("fill", "white");
            // Screen pixels, exactly as updateLabel derives it on every cycle.
            // radarPxPerUnit() reads the scope SVG, so it is valid even here,
            // before this label is attached to the map - and NaN when the scope
            // has no measurable scale, in which case nothing is set and
            // updateLabel() sizes it on the way out of that state.
            label.classList.add("aircraft-label");
            label.setAttribute('id', "aircraft-label");
            const firstPxPerUnit = radarPxPerUnit();
            const firstFontWorld = labelFontSize / firstPxPerUnit;
            if (firstPxPerUnit > 0) {
                label.setAttribute('font-size', firstFontWorld);
                // Screen-pixel offsets, exactly as updateLabel derives them on
                // every cycle (see LABEL_OFFSET_PX / LABEL_DROP_PX).
                const firstOffsetPx = Math.max(
                    LABEL_OFFSET_PX,
                    (parseFloat(group.dataset.radarLabelOffset) || RADAR_LABEL_OFFSET) * currentZoom * firstPxPerUnit
                        + LABEL_CLEARANCE_PX);
                label.setAttribute("x", firstOffsetPx / firstPxPerUnit);
                label.setAttribute("y", LABEL_DROP_PX / firstPxPerUnit); // offset for label
            }
            label.setAttribute('pinned', 'false');

            const connector = document.createElementNS("http://www.w3.org/2000/svg", "line")
            connector.setAttribute("stroke", "white");
            connector.setAttribute("stroke-width", 0.5);
            connector.classList.add("label-connector");

            //event listeners for moveing
            label.addEventListener('mousedown', e => {
                if (e.button == 0) {
                    // ATASOFT perf patch: carry the group + drag origin in the
                    // shared drag state so ONE global mousemove handler can
                    // drive it (see the listeners registered once below).
                    isDraggingLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
                    e.preventDefault();
                }
                if (e.button == 1) {
                    const pin = label.getAttribute('pinned') == 'false' ? 'true' : 'false';
                    label.setAttribute('pinned', pin);
                    updateLabel(group, aircraftData[id], id);
                }
            });


            label.addEventListener("dblclick", function () {
                displayOverlay(id, aircraftData[id]);
            });

            // ATASOFT: airline-logo badge rendered inside the aircraft label area.
            // We create it as a sibling to the label text so it tracks with dragging.
            // href + xlink:href for maximum browser SVG compatibility.
            const logoBadge = document.createElementNS('http://www.w3.org/2000/svg', 'image');
            logoBadge.classList.add('aircraft-logo-badge');
            logoBadge.setAttribute('display', 'none');
            logoBadge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
            // ATASOFT: no `crossorigin` here. It switched the SVG <image> to a
            // CORS request, and the hotlinked airline logos (imgur) answer
            // some of those with 403 - the badge failed while the same URL
            // loaded fine as a plain image. The panel's <img> never needed it
            // either. `referrerpolicy` keeps the request looking like a normal
            // image load, which is what these hosts expect.
            logoBadge.setAttribute('referrerpolicy', 'no-referrer');
            // ATASOFT: the badge is part of the tag, so grabbing it has to move
            // the tag and double-clicking it has to open the aircraft - it is
            // pointer-events:none only in the sense that it must not swallow
            // clicks from the text underneath, which it cannot (it sits above
            // the first line, not on it).
            logoBadge.style.cursor = 'pointer';
            logoBadge.style.imageRendering = 'auto';
            logoBadge.addEventListener('mousedown', e => {
                if (e.button === 0) {
                    isDraggingLabel = { bool: true, label: label, group: group, start: { x: e.clientX, y: e.clientY } };
                    e.preventDefault();
                }
            });
            logoBadge.addEventListener('dblclick', () => {
                displayOverlay(id, aircraftData[id]);
            });

            group.appendChild(icon);
            group.appendChild(logoBadge);
            group.appendChild(label);
            group.insertBefore(connector, group.firstChild);
            svg.appendChild(group);

            aircraftElements[id] = group;

        }

        //update position (gliding, not snapping - see moveAircraftTo). This
        // also drives the follow camera and the symbol's heading, so the tag,
        // the trail and the camera all use the same interpolated position.
        moveAircraftTo(id, group, x / 100, y / 100, heading, info);
        const motion = aircraftMotion.get(id);

        //handle trails only if aircraft is not on the ground
        // ATASOFT: the full flight trail (takeoff -> landing) is kept for as
        // long as the aircraft is airborne - see maxTrailLength above. Each
        // point also records altitude so the trail can be colored by
        // altitude history (drawTrail / altitudeToColor), and whether it was
        // recorded on the ground (drawn dashed/grey instead, see drawTrail)
        // so it doesn't visually clutter the airport diagram underneath it.
        // ATASOFT: is this aircraft allowed a track right now? Off is an
        // explicit setting, so it clears at once; with "Only Selected Trail"
        // on, every other aircraft's track is retired and fades out over a
        // minute instead of blinking away the moment another one is clicked.
        const wantTrail = trailMode !== 'off' && (!trailSelectedOnly || id === curentAircraftId);
        if (!wantTrail) {
            retireTrail(id, trailMode === 'off' || trailSelectedOnly);
        } else if (!isOnGround || !info.isTaxiing) {
            if (!aircraftTrails[id]) {
                // ATASOFT: seed from the server-recorded trail (data.php)
                // so a tab opened mid-flight still shows the route flown
                // so far, not just points captured from now on.
                aircraftTrails[id] = Array.isArray(info.trail)
                    ? info.trail.map(p => {
                        const px = p[0] / 100, py = p[1] / 100;
                        return { x: px, y: py, alt: p[2], onGround: !!p[3], isOverAirport: isPointOverAirport(px, py) };
                    })
                    : [];
                if (trailMode === 'short' && aircraftTrails[id].length > TRAIL_SHORT_POINTS) {
                    aircraftTrails[id] = aircraftTrails[id].slice(-TRAIL_SHORT_POINTS);
                }
            }

            // ATASOFT: isOverAirport computed ONCE here at push time (not in
            // the render loop) — avoids calling isPointOverAirport() 60x/s
            // per aircraft, which would tank FPS with many planes in the air.
            // The newest trail point is the symbol's CURRENT (interpolated)
            // position, not the poll target: a target-only trail drew its tip
            // up to a second of flight ahead of the nose, so the aircraft
            // looked detached from its own track.
            const ptX = motion ? motion.x : x / 100;
            const ptY = motion ? motion.y : y / 100;
            // Do not log a point the aircraft has not moved to. A stationary
            // target (or a background tab, where the frame loop is paused and
            // the symbol does not advance between reports) would otherwise
            // stack thousands of identical points into a zero-length segment.
            const lastPoint = aircraftTrails[id][aircraftTrails[id].length - 1];
            const moved = !lastPoint || Math.abs(lastPoint.x - ptX) > 1e-4 || Math.abs(lastPoint.y - ptY) > 1e-4;
            if (moved) {
                aircraftTrails[id].push({ x: ptX, y: ptY, alt: altitude, onGround: !!isOnGround, isOverAirport: isPointOverAirport(ptX, ptY) });
            }

            // ATASOFT: a short trail keeps only the newest minute. Trimming one
            // point on every poll would change the group's first point every
            // time and force drawTrail() to rebuild the whole path set each
            // second; trim in blocks instead, so the rebuild happens about
            // every 20 s (the trail momentarily holds up to 80 s of track).
            const trailCap = trailMode === 'short' ? TRAIL_SHORT_POINTS : maxTrailLength;
            const trailTrimAt = trailMode === 'short' ? trailCap + 20 : trailCap;
            if (aircraftTrails[id].length > trailTrimAt) {
                aircraftTrails[id] = aircraftTrails[id].slice(-trailCap);
            }

            drawTrail(id, aircraftTrails[id]);
        } else {
            // Landed / on ground - the flight is over. The drawn track stays
            // on the scope and fades out over TRAIL_FADE_MS.
            retireTrail(id);
        }

        //hide/show ground aircraft
        group.style.display = groundAircraftHidden && (isOnGround || info.isTaxiing) ? 'none' : 'block';
        const isGroundOn = isOnGround || info.isTaxiing ? true : false
        group.setAttribute('isOnGround', isGroundOn);

        //label stuff
        updateLabel(group, info, id);

        // ATASOFT: the heading is eased inside moveAircraftTo() now (it has to
        // share the position's timeline so a turn and a move stay in step),
        // so nothing to rotate here. The speed vector still follows the nose.
        updateSpeedVector(group, info.speed ?? 0, isGroundOn);

        // ATASOFT: a declared/engine-detected emergency flashes the aircraft's
        // own symbol, not just the alert button and the list dot. See
        // isAircraftInEmergency() in src/emergency.js and the .is-emergency
        // rule in public/style.css.
        const offRoute = routeDeviatedIds.has(id);
        if (group.dataset.offRoute !== String(offRoute)) {
            group.dataset.offRoute = String(offRoute);
            group.classList.toggle('is-off-route', offRoute);
            const offShapes = group.__planeShapes ||
                (group.__planeShapes = group.querySelectorAll('.aircraft-plane-shape'));
            offShapes.forEach(shape => shape.classList.toggle('is-off-route', offRoute));
        }
        const emergency = isAircraftInEmergency(id);
        if (group.dataset.emergency !== String(emergency)) {
            group.dataset.emergency = String(emergency);
            group.classList.toggle('aircraft-emergency', emergency);
            const shapes = group.__planeShapes ||
                (group.__planeShapes = group.querySelectorAll('.aircraft-plane-shape'));
            shapes.forEach(shape => shape.classList.toggle('is-emergency', emergency));
            // ATASOFT: one short siren when an aircraft ENTERS an emergency (and
            // the red EM tag appears in its block - see updateLabel). Driven by
            // the same state change as the symbol, so it cannot sound twice for
            // one emergency, and cannot sound for an aircraft that is not one.
            // It is logged only when it actually sounded, so a muted scope's
            // sound log stays empty instead of listing noises nobody heard.
            if (emergency && playEmergencySiren()) {
                const plan = info && info.flightPlan;
                const shown = plan && typeof plan.callsign === 'string' && plan.callsign.trim()
                    ? plan.callsign.trim()
                    : id;
                const sirenText = `${shown} declared an emergency - red EM tag on its block`;
                soundLog.log('siren', sirenText);
                // ...and a card, so the siren is never a noise with no answer to
                // "what was that about?" (the siren does not go through
                // playScopeChime, so it is announced here).
                showSoundCard('siren', sirenText);
                announceNotice('emergency', 'Emergency', sirenText);
            }
        }

        if (id == curentAircraftId) {
            // ATASOFT: the panel is filled from live third-party data, one
            // aircraft at a time. A single unexpected value in one aircraft's
            // panel must not abort the rest of this frame - it used to throw
            // out of the whole per-aircraft loop, so every other block on that
            // tick kept the previous position, size and panel content.
            try {
                updateOverlay(id, info);
            } catch (err) {
                console.error(`[ATASOFT] could not refresh the panel for ${id}:`, err);
            }
        }
    }

    // Remove aircraft no longer in the data
    for (const id in aircraftElements) {
        if (!newIds.has(id)) {
            const group = aircraftElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete aircraftElements[id];
            console.log(`Removed aircraft ${id}`);
            scratchpadNotes.delete(id); // flight's over - note no longer means anything

            // Also retire the trail. In selected-only mode the deleted/left
            // aircraft must not leave its old tail on the scope at all.
            retireTrail(id, trailSelectedOnly);
            delete manualFlightPlanOverrides[id];
            aircraftMotion.delete(id);

            // ATASOFT: the aircraft we were tracking landed / left the feed -
            // stop following and close its panel instead of chasing nothing.
            if (id == curentAircraftId) {
                curentAircraftId = null;
                followSelectedAircraft = false;
                hideCentreRoutePanel();
                infoOverlay.classList.remove('show');
            }
        }
    }

    // ATASOFT: the 30-second ghost track is its own layer and never changes
    // the normal trail mode above.
    drawGhostTracks(data);

    // ATASOFT: every block on the scope is now at this cycle's position, so
    // step apart the ones that landed on top of each other.

    scheduleLabelDeconflicts();

    //console.log(aircraftElements);
}

// ATASOFT 9.1.3: one size step up from 9.1.2. The old 0.55 drew every
// aircraft as a dot; 0.85 made the planform readable but still a little shy
// next to the Windows scope. 1.0 matches the desktop glyphScale (1.0f), and
// the existing counter-scale keeps a close zoom from growing the icon into the
// map. The ground view uses 0.65, the desktop groundGlyphScale.
const RADAR_GLYPH_SCALE = 1.0;
const GROUND_GLYPH_SCALE = 0.65;
// Minimum gap between the widest point of a symbol and the start of its data
// block, in map units (RADAR_LABEL_OFFSET is the floor for the narrow ones).
const RADAR_LABEL_OFFSET = 7.6;
const RADAR_LABEL_CLEARANCE = 1.6;

// ATASOFT: the outline of every aircraft symbol, in SCREEN pixels. It is drawn
// with vector-effect:non-scaling-stroke, so it stays one hairline at every zoom
// instead of growing into a thick grey band (at 0.6 map units it was a
// sub-pixel, i.e. invisible, on a wide view and 4 px of mush when zoomed in).
// 0.7 px, down from 1.05: the symbols are 13-18 px long on the scope, so a
// one-pixel rim was eating a fifth of every wing and the whole tailplane - the
// stabiliser and the fin closed up into a blob at the size the scope actually
// draws them. A hairline edge still separates two overlapping targets.
const GLYPH_STROKE_PX = 0.7;
// A warm amber, not the near-black brown it was: the rim exists to give the
// yellow planform an edge, not to dull it. At 0.7 px the fill stays dominant
// and the aircraft reads as a bright yellow shape at every zoom.
const GLYPH_STROKE_COLOR = '#9a7412';

// ATASOFT: one blade pair, `r` the blade length, in the symbol's own units. It
// is drawn thin: the artwork underneath already carries four blades, so this is
// the motion, not a second rotor.
function rotorBladePath(r) {
    const w = Math.max(0.16, r * 0.05);
    return `M${-w},${-r} L${w},${-r} L${w},${r} L${-w},${r} Z `
        + `M${-r},${-w} L${r},${-w} L${r},${w} L${-r},${w} Z`;
}

// One turn of that rotor. 0.9 s is fast enough to read as running and slow
// enough not to strobe on a 60 Hz display (and at 13 px it must not flicker).
const ROTOR_DURATION = 0.9;

// ATASOFT: the aircraft symbols are the real top-view drawings of the type
// (src/data/AircraftShapes.js, generated from public/assets/aircraft-shapes by
// tools/build-aircraft-shapes.mjs), inlined as path data so there is no fetch
// to fail at display time. They are sized the same way the always-visible radar
// dot already is - a `data-scale` value multiplied by `delta` on every
// wheel-zoom tick (see both wheel handlers below) - so a symbol can never
// shrink to "just a dot" again regardless of zoom level or aircraft type.
function getPlaneIcon(type, group, heading) {
    const isGroundView = !group.classList.contains('aircraft-group');
    const zoom = isGroundView ? groundCurrentZoom : currentZoom;

    const outerG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    outerG.setAttribute('transform', `rotate(${heading})`);
    outerG.setAttribute('id', 'rotater');
    outerG.style.cursor = 'pointer';

    // ATASOFT: pick the aircraft. These are REAL top-view drawings of the
    // type - one single-piece SVG per aircraft, in public/assets/aircraft-shapes
    // and baked into src/data/AircraftShapes.js by tools/build-aircraft-shapes.mjs
    // - chosen by the feed's own model name and falling back to the type's icon
    // category. So a 737 is drawn as a 737 (two engines under a swept wing), a
    // Cessna as a high-wing single with a nose propeller, a Chinook with two
    // rotors in tandem; an unknown type still draws a real airliner rather than
    // nothing. The shapes are filled, not outlined: at the 13-16 px the scope
    // draws an aircraft, a wireframe outline is unreadable, while the filled
    // planform is instantly recognisable.
    const category = aircraftIconMap.get(type);
    const symbol = shapeForModel(type, category);
    const baseScale = isGroundView ? GROUND_GLYPH_SCALE : RADAR_GLYPH_SCALE;

    // The counter-scale group: the symbol's size is re-derived on every zoom
    // step (see the wheel handlers below) so it stays a constant number of
    // pixels on screen instead of growing with the map.
    const scaleG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    scaleG.setAttribute('class', 'aircraft-symbol-scale');
    scaleG.dataset.scale = baseScale * zoom;
    scaleG.setAttribute('transform', `scale(${scaleG.dataset.scale})`);

    // ...and the normalisation group: the drawing comes in its own coordinates
    // (1 unit = 1 metre, nose up). This one transform centres the aircraft on
    // its reported position, points the nose along -y and scales it so that its
    // own half wingspan is exactly `span` map units - measured off the drawing
    // by the build tool, never hand-written here.
    const shapeG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    shapeG.setAttribute('class', 'aircraft-symbol');
    shapeG.dataset.shape = symbol.code;
    shapeG.setAttribute('transform', symbol.transform);

    // One <path> per path in the drawing. They must stay separate: several of
    // the files carry a second path that starts with a RELATIVE command, and
    // concatenating them into a single `d` would place it wherever the first
    // path happened to end. Filling them separately also means an accent path
    // over the fuselage cannot punch a hole in the body.
    for (const d of symbol.paths) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        p.dataset.glyph = symbol.code;
        p.setAttribute('fill', symbol.fill);
        p.setAttribute('fill-rule', 'nonzero');
        // ATASOFT: the rim is a screen-space hairline (see GLYPH_STROKE_PX), so
        // the planform keeps a defined edge at every zoom instead of losing it
        // on a wide view and smearing into a grey band when zoomed in.
        p.setAttribute('stroke', GLYPH_STROKE_COLOR);
        p.setAttribute('stroke-width', GLYPH_STROKE_PX);
        p.setAttribute('vector-effect', 'non-scaling-stroke');
        p.setAttribute('stroke-linejoin', 'round');
        p.classList.add(isGroundView ? 'ground-aircraft-plane-shape' : 'aircraft-plane-shape');
        shapeG.appendChild(p);
    }

    // ATASOFT: where this aircraft's data block starts, in map units (before
    // the zoom factor the caller applies). A 747 is more than twice as wide as
    // a Cessna, so one fixed offset either clipped the light aircraft's label
    // across its wing or left the heavy's floating a mile away - the offset
    // follows the drawing's own half wingspan.
    if (!isGroundView) {
        group.dataset.radarLabelOffset = String(
            Math.max(RADAR_LABEL_OFFSET, symbol.span * baseScale + RADAR_LABEL_CLEARANCE)
        );
    }

    // ATASOFT: the rotor of a rotary-wing aircraft TURNS. The drawings already
    // carry the blades seen from above, static; on top of them a translucent
    // disc and a second blade pair are animated about the hub with an SVG
    // animateTransform, so the rotor reads as running rather than parked. It
    // runs from the moment the symbol exists, needs no JavaScript tick, and -
    // because the rotation is about the hub inside the already-normalised
    // symbol - stays correct at every zoom level and every flight heading. The
    // hub is the point where that drawing's blades actually cross (measured by
    // the build tool); a Chinook gets two, turning opposite ways.
    for (const hub of symbol.rotors || []) {
        const hubG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        hubG.setAttribute('class', 'rotor-hub');
        hubG.setAttribute('transform', `translate(${hub.x},${hub.y})`);
        hubG.setAttribute('pointer-events', 'none');

        const disc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        disc.setAttribute('class', 'rotor-disc');
        disc.setAttribute('r', hub.radius);
        disc.setAttribute('fill', symbol.fill);
        hubG.appendChild(disc);

        const spinner = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        spinner.setAttribute('class', 'rotor-blades');
        const anim = document.createElementNS('http://www.w3.org/2000/svg', 'animateTransform');
        anim.setAttribute('attributeName', 'transform');
        anim.setAttribute('type', 'rotate');
        anim.setAttribute('from', symbol.rotors.length > 1 && symbol.rotors.indexOf(hub) === 1 ? '360' : '0');
        anim.setAttribute('to', symbol.rotors.length > 1 && symbol.rotors.indexOf(hub) === 1 ? '0' : '360');
        anim.setAttribute('dur', `${ROTOR_DURATION}s`);
        anim.setAttribute('repeatCount', 'indefinite');
        spinner.appendChild(anim);

        const blades = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        blades.setAttribute('class', 'rotor-blade');
        blades.setAttribute('d', rotorBladePath(hub.radius));
        blades.setAttribute('fill', symbol.fill);
        spinner.appendChild(blades);
        hubG.appendChild(spinner);
        shapeG.appendChild(hubG);
    }

    scaleG.appendChild(shapeG);
    outerG.appendChild(scaleG);

    // ATASOFT: predictive speed vector - a thin line out of the aircraft's
    // nose showing where it will be in 1/2/3 minutes, with a dot at each
    // whole minute. Lives inside the rotating group, so heading is handled
    // for free (local -y = nose direction); only its length is updated, by
    // updateSpeedVector() on every data cycle. Radar view only. Length is in
    // true world units (not counter-scaled by zoom) so it represents real
    // distance; vector-effect keeps its stroke a constant on-screen width.
    if (!isGroundView) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        svg.setAttribute('class', 'speed-vector-group');
        svg.setAttribute('pointer-events', 'none');
        svg.style.display = 'none';

        const vline = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        vline.setAttribute('class', 'speed-vector-line');
        vline.setAttribute('x1', 0);
        vline.setAttribute('y1', 0);
        vline.setAttribute('x2', 0);
        vline.setAttribute('y2', 0);
        vline.setAttribute('stroke', '#33ccff');
        vline.setAttribute('stroke-width', 1);
        vline.setAttribute('stroke-opacity', 0.7);
        vline.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(vline);

        for (let m = 1; m <= 3; m++) {
            const tick = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            tick.setAttribute('class', 'speed-vector-tick');
            tick.dataset.min = m;
            tick.setAttribute('cx', 0);
            tick.setAttribute('cy', 0);
            tick.setAttribute('r', 0.6);
            tick.setAttribute('fill', '#33ccff');
            svg.appendChild(tick);
        }

        // Behind the plane glyph so the icon stays on top
        outerG.insertBefore(svg, scaleG);
    }

    // ATASOFT: clicking the aircraft symbol itself opens its info panel. One
    // click, not two: the symbol is the thing an ATC aims at, and a dblclick
    // handler is both harder to hit and - if a click handler is added beside it
    // - loses a race with it, because the browser fires click, click, then
    // dblclick. Selecting is also one-way on purpose: a reflex double-click (or
    // clicking the same aircraft again) leaves its panel open and showing that
    // aircraft, and it is closed with the panel's own X. displayOverlay's
    // toggle stays where it belongs, on the data block, where a single click is
    // already the label drag.
    const ownerId = group.id.replace(/^ac-/, '');
    outerG.addEventListener('click', (e) => {
        e.stopPropagation();
        if (aircraftData[ownerId]) selectAircraftById(ownerId);
    });

    group.insertBefore(outerG, group.firstChild);
}

function rotatePlaneIcon(group, heading) {
    const rotater = group.querySelector('#rotater');
    if (rotater == null) return;
    rotater.setAttribute('transform', `rotate(${heading})`);
}

// ATASOFT: updates the predictive speed vector length/visibility for one
// aircraft group. Called every data cycle. Hidden for ground aircraft, very
// slow targets (direction would just jitter) and when the toggle is off.
function updateSpeedVector(group, speedKts, isOnGround) {
    const vg = group.querySelector('.speed-vector-group');
    if (!vg) return;
    if (!speedVectorEnabled || isOnGround || !(speedKts >= 30)) {
        vg.style.display = 'none';
        return;
    }
    vg.style.display = '';
    const unitsPerMinute = (speedKts / 60) * NM_TO_UNITS; // knots -> NM/min -> world units
    // ATASOFT: never draw beyond SPEED_VECTOR_MAX_NM. A 640 kt target's
    // "2 minute" vector used to run ~21 NM - across the whole 20 NM scope - and
    // read as a heading line instead of a range prediction. The line stops at
    // the cap; only the whole-minute ticks that still fit are shown.
    const maxMinutes = Math.min(speedVectorMinutes, SPEED_VECTOR_MAX_NM / Math.max(unitsPerMinute / NM_TO_UNITS, 1e-6));
    const line = vg.querySelector('.speed-vector-line');
    if (line) line.setAttribute('y2', -unitsPerMinute * maxMinutes);
    vg.querySelectorAll('.speed-vector-tick').forEach(tick => {
        const m = parseInt(tick.dataset.min, 10);
        if (m > maxMinutes + 1e-6) {
            tick.style.display = 'none';
        } else {
            tick.style.display = '';
            tick.setAttribute('cy', -unitsPerMinute * m);
            // ATASOFT: a tick is a screen marker, not map artwork. 0.6 world
            // units was 0.3 px on a wide view (invisible), so the minute dots
            // only appeared after zooming in; convert a fixed 2.2 px instead.
            tick.setAttribute('r', 2.2 * getWorldUnitsPerPixel());
        }
    });
}

function refreshAllSpeedVectors() {
    document.querySelectorAll('#map-svg .aircraft-group').forEach(group => {
        const id = group.id.replace(/^ac-/, '');
        const ac = aircraftData[id];
        if (!ac) return;
        const onGround = ac.isOnGround === true || ac.isTaxiing === true;
        updateSpeedVector(group, ac.speed ?? 0, onGround);
    });
}

// ATASOFT: drop every drawn flight trail and the points behind it. Used when
// the trail mode changes, so switching to Off does not leave old tracks on the
// scope until the aircraft concerned happens to refresh.
function clearTrailsExceptSelected() {
    if (!trailSelectedOnly) return;
    // Fading groups no longer carry a trail-<id> id, so they cannot be matched
    // to an aircraft any more. In selected-only mode every one of them belongs
    // to a previous selection and must go now, not after the fade timer.
    for (const entry of fadingTrails.splice(0)) {
        clearTimeout(entry.timer);
        entry.el.remove();
    }
    const keepId = curentAircraftId ? `trail-${curentAircraftId}` : null;
    document.querySelectorAll('#map-svg .trail').forEach(el => {
        if (!keepId || el.id !== keepId) el.remove();
    });
    for (const id of Object.keys(aircraftTrails)) {
        if (id === curentAircraftId) continue;
        delete aircraftTrails[id];
        delete trailSegmentCounts[id];
    }
    for (const id of Object.keys(trailSegmentCounts)) {
        if (id === curentAircraftId) continue;
        delete trailSegmentCounts[id];
    }
}

function clearAllTrails() {
    document.querySelectorAll('#map-svg .trail').forEach(el => el.remove());
    const ghostLayer = document.getElementById('ghost-tracks-layer');
    if (ghostLayer) ghostLayer.textContent = '';
    // Tracks that are mid-fade are .trail elements too, so they are already
    // gone - but their timers must not outlive them.
    for (const entry of fadingTrails.splice(0)) {
        clearTimeout(entry.timer);
        entry.el.remove();
    }
    for (const id of Object.keys(aircraftTrails)) delete aircraftTrails[id];
    for (const id of Object.keys(trailSegmentCounts)) delete trailSegmentCounts[id];
}

// ATASOFT: keeps a finished track on the scope and fades it to nothing over
// TRAIL_FADE_MS. The element loses its `trail-<id>` id first, so a returning
// callsign starts a new group instead of appending to the dying one, and it is
// flagged so the frame loop stops extending its tail (see updateTrailHead).
function fadeTrailElement(el) {
    if (!el || el.__retired) return;
    el.__retired = true;
    el.removeAttribute('id');
    el.classList.add('trail-fading');
    void el.getBoundingClientRect(); // commit the starting opacity first
    el.style.opacity = '0';

    const entry = { el, timer: 0 };
    entry.timer = setTimeout(() => {
        el.remove();
        const i = fadingTrails.indexOf(entry);
        if (i !== -1) fadingTrails.splice(i, 1);
    }, TRAIL_FADE_MS + 500);
    fadingTrails.push(entry);

    while (fadingTrails.length > TRAIL_FADE_LIMIT) {
        const oldest = fadingTrails.shift();
        clearTimeout(oldest.timer);
        oldest.el.remove();
    }
}

// ATASOFT: one place that ends a trail. `immediate` is for an explicit
// "trails off" (the controller asked for a clean scope); every other ending
// fades. "Only Selected Trail" always ends immediately: a tail left behind
// for a minute after selecting another aircraft is exactly the reported bug.
function retireTrail(id, immediate) {
    if (trailSelectedOnly) immediate = true;
    const el = document.getElementById(`trail-${id}`);
    if (el) {
        if (immediate) {
            el.remove();
        } else {
            fadeTrailElement(el);
        }
    }
    delete aircraftTrails[id];
    delete trailSegmentCounts[id];
}

// ATASOFT: re-renders every visible aircraft label immediately (radar +
// ground view) - used when the FPL-callsign-on-radar toggle changes, so the
// switch takes effect at once instead of waiting for the next poll cycle.
function refreshAllLabels() {
    for (const [id, group] of Object.entries(aircraftElements)) {
        const ac = aircraftData[id];
        if (ac) updateLabel(group, ac, id);
    }
    document.querySelectorAll('#ground-container').forEach(cont => {
        if (typeof aircraftData === 'object') updateGroundAircraftLayer(aircraftData, cont);
    });
}

function labelMove(e, label, svg, group, start) {
    if (!isDraggingLabel.bool || isDraggingLabel.label != label) {
        return;
    }
    let adjustX = 1;
    let adjustY = 1;

    if (window.innerWidth < svg.getAttribute('width')) {
        adjustX = svg.getAttribute('width') / window.innerWidth;
    }

    if (window.innerHeight < svg.getAttribute('height')) {
        adjustY = svg.getAttribute('height') / window.innerHeight;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    start.x = e.clientX;
    start.y = e.clientY;    const x = parseFloat(label.getAttribute('x')) + dx * currentZoom * adjustX;
    const y = parseFloat(label.getAttribute('y')) + dy * currentZoom * adjustY;
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    // ATASOFT: the user placed this label by hand - the zoom response in
    // updateLabel must not snap it back to the aircraft.
    label.dataset.userOffset = '1';

    //connector
    updateConnector(group);
}

// =====================================================================
// ATASOFT perf patch: ONE set of global listeners for label drag /
// measuring / wheel-zoom.
// Previously updateAircraftLayer() attached a fresh document 'mousemove' +
// 'mouseup' + svg 'wheel' listener every time a NEW aircraft appeared, so
// with traffic the handlers multiplied: every mouse move ran N identical
// handlers and every wheel notch re-labelled every aircraft N times. That
// was the real cause of the reported "kasma" (lag). Registered once here,
// document-level, so they don't depend on when #map-svg gets created.
// =====================================================================
document.addEventListener('mousemove', (e) => {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    if (isDraggingLabel.bool && isDraggingLabel.label && isDraggingLabel.group) {
        labelMove(e, isDraggingLabel.label, svg, isDraggingLabel.group, isDraggingLabel.start);
    }
    if (isMeasuring) {
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const svgP = pt.matrixTransform(svg.getScreenCTM().inverse());
        updateMeasuringTool(svgP.x, svgP.y);
    }
});
document.addEventListener('mouseup', () => { isDraggingLabel.bool = false; });
document.addEventListener('wheel', (e) => {
    const svg = document.getElementById('map-svg');
    if (!svg || !svg.contains(e.target)) return;
    if (!Object.keys(aircraftElements).length) return;
    reflowAircraftLabels();
    refreshMapDecorationsForZoom();
    const trailUnit = getWorldUnitsPerPixel();
    document.querySelectorAll('.trail-segment').forEach(seg => {
        seg.setAttribute('stroke-width', 1 * trailUnit);
        if (seg.dataset.ground === '1') seg.setAttribute('stroke-dasharray', `${3 * trailUnit},${2.5 * trailUnit}`);
    });
}, { passive: true });

// ATASOFT: maps an altitude (ft) to a color so the trail visually encodes
// altitude history along the route - low/ground level reads as warm amber,
// climbing shifts through cyan, cruise altitude settles into the ATASOFT
// accent purple. Real values only; unknown altitude falls back to neutral.
function altitudeToColor(alt) {
    if (alt === null || alt === undefined || isNaN(alt)) return '#8a93b8';
    const clamped = Math.max(0, Math.min(38000, alt));
    const t = clamped / 38000;
    const hueStart = 40;   // amber near the ground
    const hueEnd = 262;    // ATASOFT purple at cruise altitude
    const hue = hueStart + (hueEnd - hueStart) * t;
    return `hsl(${hue.toFixed(0)}, 88%, ${(62 - t * 8).toFixed(0)}%)`;
}

// ATASOFT: the trail is a curve, not a chain of straight chords. One cubic
// Bezier per pair of reported positions, with its control points taken from
// the Catmull-Rom spline through the neighbouring positions, so the line runs
// smoothly THROUGH every point instead of cornering at each one. A turn that
// the feed samples in four steps now reads as one curve.
//
// It is still built incrementally - a flight can log tens of thousands of
// points - so only ONE segment is ever appended per poll: the segment that
// just became final (its own next point is known now). The last segment has no
// future point yet, so it is drawn as a provisional tail and replaced on the
// next poll, when its curve can be computed properly. That is two small path
// elements per aircraft per poll, not a rebuild.
function trailSegmentPath(points, index, provisional) {
    const a = points[index - 1];
    const b = points[index];
    if (!a || !b) return null;
    // Neighbours: the point before (clamped at the start) and, for a final
    // segment, the point after. A provisional tail uses its own end point,
    // i.e. a straight-in tangent.
    const before = points[Math.max(0, index - 2)] || a;
    const after = provisional ? b : (points[index + 1] || b);
    const c1x = a.x + (b.x - before.x) / 6;
    const c1y = a.y + (b.y - before.y) / 6;
    const c2x = b.x - (after.x - a.x) / 6;
    const c2y = b.y - (after.y - a.y) / 6;
    return `M${a.x.toFixed(3)},${a.y.toFixed(3)} C${c1x.toFixed(3)},${c1y.toFixed(3)} ${c2x.toFixed(3)},${c2y.toFixed(3)} ${b.x.toFixed(3)},${b.y.toFixed(3)}`;
}

// The colour of a segment is sampled at the MIDDLE of its altitude change, not
// at its end: two adjacent segments then differ by half the climb they used to,
// which is what turns a staircase of colour into a gradient. altitudeToColor is
// linear in altitude, so the midpoint is exactly the blend of the two endpoint
// colours.
function trailSegmentColor(a, b) {
    const altA = Number(a.alt);
    const altB = Number(b.alt);
    if (Number.isFinite(altA) && Number.isFinite(altB)) return altitudeToColor((altA + altB) / 2);
    return altitudeToColor(Number.isFinite(altB) ? altB : altA);
}

// ATASOFT v8.8.0: the ghost track is the server-recorded last 30 points of
// every aircraft, drawn once behind the live trails. It is deliberately not
// built from aircraftTrails: that store follows the "Only Selected Trail"
// setting, while this layer must show the whole scope when switched on.
function ghostTracksLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById('ghost-tracks-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'ghost-tracks-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    return layer;
}

function drawGhostTracks(source = aircraftData) {
    const layer = ghostTracksLayer();
    if (!layer) return;
    layer.textContent = '';
    if (!ghostTracksEnabled || replayMode) return;
    const feed = source && typeof source === 'object' ? source : {};
    for (const [id, info] of Object.entries(feed)) {
        if (!info || typeof info !== 'object') continue;
        // Server trail first (it covers every aircraft even when the normal
        // trail is Off). It is written once per ~3 s upstream refresh, so its
        // last 11 points are the requested 30 seconds. The local history is the
        // fallback and is written once per ~1 s poll (30 points).
        const serverTrail = Array.isArray(info.trail) && info.trail.length > 0;
        const rawTrail = serverTrail ? info.trail : (aircraftTrails[id] || []);
        const points = ghostTrail(rawTrail, serverTrail ? 11 : 30);
        if (points.length < 2) continue;
        const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        ghost.setAttribute('class', 'ghost-track');
        ghost.setAttribute('fill', 'none');
        ghost.setAttribute('stroke', '#9ec5ff');
        ghost.setAttribute('stroke-width', '1');
        ghost.setAttribute('stroke-opacity', '0.34');
        ghost.setAttribute('stroke-linecap', 'round');
        ghost.setAttribute('stroke-linejoin', 'round');
        ghost.setAttribute('vector-effect', 'non-scaling-stroke');
        ghost.setAttribute('d', points.map((point, index) =>
            `${index ? 'L' : 'M'}${point.x.toFixed(3)},${point.y.toFixed(3)}`).join(' '));
        layer.appendChild(ghost);
    }
}

function drawTrail(id, points) {
    const trailsLayer = document.getElementById('trails-layer');
    if (!trailsLayer) return;
    let group = document.getElementById(`trail-${id}`);

    if (!group) {
        group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        group.setAttribute('id', `trail-${id}`);
        group.classList.add('trail');
        trailsLayer.appendChild(group);
        trailSegmentCounts[id] = 0;
        group.dataset.firstPoint = '';
    }

    if (points.length < 2) return;

    // If the oldest points were dropped (the 20 000 point safety ceiling), every
    // stored index is off by however many were removed: clear once and rebuild.
    // This happens hours into a flight, never in normal use.
    const firstX = points[0].x.toFixed(4), firstY = points[0].y.toFixed(4);
    if (group.dataset.firstPoint !== `${firstX},${firstY}`) {
        group.dataset.firstPoint = `${firstX},${firstY}`;
        while (group.firstChild) group.removeChild(group.firstChild);
        group.__tail = null;
        trailSegmentCounts[id] = 0;
    }

    // The provisional end segment is always replaced: it was drawn without the
    // point that has just arrived.
    if (group.__tail) {
        group.__tail.remove();
        group.__tail = null;
    }

    const appendSegment = (index, provisional) => {
        const d = trailSegmentPath(points, index, provisional);
        if (!d) return null;
        const a = points[index - 1];
        const b = points[index];
        const seg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        seg.classList.add('trail-segment');
        seg.setAttribute('d', d);
        seg.setAttribute('fill', 'none');
        // ATASOFT: a trail is a screen-width line. `currentZoom` is a zoom
        // FACTOR, not world-units-per-pixel, so using it here made a trail get
        // thicker as it got steeper zoom steps (1 px -> ~2 px -> ~4 px).
        const u = getWorldUnitsPerPixel();
        // ATASOFT: taxi/ground-roll portions of the trail (takeoff/landing
        // roll, taxiing) are drawn dashed, grey and semi-transparent instead
        // of the vivid altitude color, so they read as a quiet reference
        // line rather than clutter on top of the airport ground diagram.
        // b.isOverAirport is also checked (precomputed at push time, not here)
        // so airborne-but-low segments near airports are also drawn quietly.
        if (b.onGround || b.isOverAirport) {
            seg.setAttribute('stroke', '#9aa3c9');
            seg.setAttribute('stroke-opacity', '0.45');
            seg.setAttribute('stroke-dasharray', `${3 * u},${2.5 * u}`);
            seg.dataset.ground = '1';
        } else {
            seg.setAttribute('stroke', trailSegmentColor(a, b));
        }
        seg.setAttribute('stroke-width', 1 * u);
        seg.setAttribute('stroke-linecap', 'round');
        seg.setAttribute('stroke-linejoin', 'round');
        group.appendChild(seg);
        return seg;
    };

    // Segments 1 .. n-2 are final (the one after them is known).
    const finalCount = points.length - 2;
    const drawn = trailSegmentCounts[id] || 0;
    for (let i = Math.max(1, drawn + 1); i <= finalCount; i++) appendSegment(i, false);
    if (finalCount > drawn) trailSegmentCounts[id] = finalCount;

    // ...and the newest leg, whose far end follows the symbol between polls
    // (see updateTrailHead). It starts at the second-newest point: the newest
    // one is where the symbol was when this poll arrived, which lies on the
    // curve, so one segment covers both.
    group.__tail = appendSegment(points.length - 1, true);
    group.__tailFrom = points[points.length - 2] || null;
    group.__tailPrev = points[Math.max(0, points.length - 3)] || null;
}

// Redraws only the newest trail leg so it ends at the moving symbol. One cubic
// per aircraft per frame; with 30+ targets that measures at ~0.1 ms, i.e. the
// frame budget of a single DOM write. When the aircraft is not moving the leg
// is left exactly as drawTrail() left it.
function updateTrailHead(id, state) {
    let group = state.trailEl;
    if (!group || !group.isConnected) {
        group = document.getElementById(`trail-${id}`);
        state.trailEl = group || null;
    }
    // A track that is fading is history now - never extend its tail.
    if (!group || group.__retired || !group.__tail || !group.__tailFrom) return;
    const a = group.__tailFrom;
    const before = group.__tailPrev || a;
    const x = state.x, y = state.y;
    if (Math.abs(a.x - x) < 1e-4 && Math.abs(a.y - y) < 1e-4) return;
    const c1x = a.x + (x - before.x) / 6, c1y = a.y + (y - before.y) / 6;
    const c2x = x - (x - a.x) / 6, c2y = y - (y - a.y) / 6;
    group.__tail.setAttribute('d',
        `M${a.x.toFixed(3)},${a.y.toFixed(3)} C${c1x.toFixed(3)},${c1y.toFixed(3)} ` +
        `${c2x.toFixed(3)},${c2y.toFixed(3)} ${x.toFixed(3)},${y.toFixed(3)}`);
}

function updateConnector(group) {
    const text = group.querySelector("text");
    const bbox = text.getBBox();
    const connector = group.querySelector(".label-connector");
    const label = group.querySelector(".aircraft-label");
    if (!label || !connector) return;

    // ATASOFT: a screen-space hairline (the label connector is drawn at a fixed
    // 1 px so it stays crisp instead of scaling with the map).
    connector.setAttribute("stroke-width", 0.8);
    connector.setAttribute("vector-effect", "non-scaling-stroke");

    // The block's side belongs to the aircraft, not to the scope: it is decided
    // in updateLabel() and stored on the label. This used to be a module-level
    // `textAlign` flag that every aircraft shared, so one block flipping to the
    // left of its symbol flipped every other block with it (and left them
    // sitting on top of their own symbol).
    text.setAttribute('text-anchor', label.dataset.anchor === 'end' ? 'end' : 'start');

    // A label with no text yet has an empty box: nothing to connect to.
    if (!bbox.width && !bbox.height) {
        connector.setAttribute('display', 'none');
        return;
    }

    // Meet the block in the middle of its own text box, so the leader line reads
    // the same whether the block is on the right or the left of the aircraft.
    const fromX = bbox.x + bbox.width / 2;
    const fromY = bbox.y + bbox.height / 2;

    // Set line attributes (converted into group-relative coords)
    connector.setAttribute("x1", fromX);
    connector.setAttribute("y1", fromY);
    connector.setAttribute("x2", 0);
    connector.setAttribute("y2", 0);
}

// ATASOFT: is the scope showing more of the world than the ground-block limit,
// so that every parked aircraft's block would be clutter on it? Measured from
// what is actually on the screen - client size divided by screen pixels per map
// unit is the map units visible, in NM through the same 33.0714 units per NM the
// range rings and the measuring tool are drawn with - rather than from a zoom
// factor, so the answer is the same whichever way the view got where it is.
function groundScopeTooWide(pxPerUnit) {
    if (!(labelGroundShowNm > 0)) return false; // 0 = no limit
    const svg = document.getElementById('map-svg');
    if (!svg || !(pxPerUnit > 0)) return false;
    // The LARGER of the two visible spans counts: if the scope is showing 30 NM
    // across in either direction, it is a wide look and the blocks would be
    // clutter on it, whatever the other dimension happens to hold.
    const unitsWide = svg.clientWidth > 0 ? svg.clientWidth / pxPerUnit : (svg.viewBox.baseVal.width || 0);
    const unitsTall = svg.clientHeight > 0 ? svg.clientHeight / pxPerUnit : (svg.viewBox.baseVal.height || 0);
    const spanNm = Math.max(unitsWide, unitsTall) / NM_TO_UNITS;
    return Number.isFinite(spanNm) && spanNm > labelGroundShowNm;
}

function updateLabel(group, info, id) {
    if (!group || !info) return;
    const text = group.querySelector("text");
    const label = group.querySelector(".aircraft-label");
    const connector = group.querySelector(".label-connector");
    if (!text || !label || !connector) return;

    // ATASOFT: the block's size and placement are derived FIRST, before the
    // decision to hide it. A hidden label kept whatever size it had when it was
    // last drawn, so an on-ground aircraft's tag came back huge and displaced as
    // soon as the scope was zoomed in far enough to reveal it - the "the tag
    // falls apart when I zoom in" report. Deriving it every time means a label
    // can never reappear wrong.
    // The size is a fixed number of screen pixels (see labelFontSize): the world
    // unit figure the SVG needs is that number divided by the current screen
    // pixels per map unit, so it is the same size on every screen and at every
    // zoom.
    // The offset has to be derived the same way, and NOT from `currentZoom`: a
    // world-unit offset is a different number of pixels at every zoom step, which
    // walked the block away from its own aircraft as the scope was zoomed in (the
    // "the tag scatters when I zoom in" report - the text stayed 12 px but the
    // gap grew until the block was nowhere near the target). Both the gap and the
    // vertical drop are now fixed screen offsets, with the custom class offset
    // kept as the floor so a wide heavy can never be given a tag that sits on its
    // wing tip.
    const pxPerUnit = radarPxPerUnit();
    // Nothing measurable to divide by (collapsed panel / scope not laid out):
    // leave the label exactly as it is rather than size it from a guess.
    if (!(pxPerUnit > 0)) return;
    const fontWorld = labelFontSize / pxPerUnit;
    label.setAttribute('font-size', fontWorld);
    label.dataset.pxPerUnit = String(pxPerUnit);
    // The gap to the symbol: the class's own half wingspan in screen pixels (the
    // dataset value is in map units at the calibrated scale, and this is that in
    // pixels) plus a fixed clearance, never less than the flat floor. So a wide
    // heavy's block clears its wing tip and a light single's does not float.
    const offsetPx = Math.max(
        LABEL_OFFSET_PX,
        (parseFloat(group.dataset.radarLabelOffset) || RADAR_LABEL_OFFSET) * currentZoom * pxPerUnit
            + LABEL_CLEARANCE_PX);
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', offsetPx / pxPerUnit);
        // ATASOFT: plus whatever step deconflictAircraftLabels() had to give
        // this block so it would not print through its neighbour of the moment.
        // Kept here, in the block's own placement, so the offset moves the
        // text, its halo, the airline badge below and the leader line as one.
        label.setAttribute('y', (LABEL_DROP_PX + labelPushYPx(label)) / pxPerUnit);
    }

    if (group.getAttribute('isOnGround') == 'true' && groundScopeTooWide(pxPerUnit) && label.getAttribute('pinned') == 'false') {
        text.innerHTML = '';
        label.setAttribute('display', 'none');
        connector.setAttribute('display', 'none');
        // ATASOFT: the airline badge is a separate element and is NOT covered by
        // hiding the text - it used to stay on the scope on its own, a white
        // airline box floating beside an aircraft with no data block (and, since
        // it is pointer-events:none, clicking that box did nothing).
        const hiddenBadge = group.querySelector('.aircraft-logo-badge');
        if (hiddenBadge) hiddenBadge.setAttribute('display', 'none');
        return;
    } else {
        label.setAttribute('display', 'block');
        connector.setAttribute('display', 'block');
    }
    let color = 'white'

    if (info.flightPlan) {
        if (currentStations.has(info.flightPlan.departing)) {
            color = '#48b8fb';
        }
        if (currentStations.has(info.flightPlan.arriving)) {
            color = '#fce241';
        }
        if (info.flightPlan.flightrules == 'VFR' && (currentStations.has(info.flightPlan.departing) || currentStations.has(info.flightPlan.arriving))) {
            color = '#48fb99ff';
        }
        text.setAttribute("fill", color);
    }

    const callsignParts = id.split("-");
    const carrier = callsignParts[0];
    const number = callsignParts[1];

    // ATASOFT: vertical movement indicator & rate — ↥ climb (green) / ↧ descent (red)
    // tracked client-side using previousAltitude Map; only shown airborne.
    const prevRaw = previousAltitude.get(id);
    const now = Date.now();
    const currAlt = info.altitude;
    const prevEntry = typeof prevRaw === 'object' && prevRaw !== null
        ? prevRaw
        : (typeof prevRaw === 'number' ? { alt: prevRaw, ts: now - 1000, fpm: 0 } : null);

    let vArrow = '';
    let vColor = '';
    let fpm = 0;

    if (!info.isOnGround && !info.isTaxiing && prevEntry && prevEntry.alt !== null && currAlt !== null) {
        const dt = (now - prevEntry.ts) / 1000;
        if (dt >= 0.4 && dt <= 10) {
            const delta = currAlt - prevEntry.alt;
            fpm = Math.round((delta / dt) * 60);
            if (fpm >= 60) {
                vArrow = ` ↥${Math.abs(fpm)}`;
                vColor = '#4fe6b3'; // green for climb
            } else if (fpm <= -60) {
                vArrow = ` ↧${Math.abs(fpm)}`;
                vColor = '#ff5f6d'; // red for descent
            }
        } else if (prevEntry.fpm) {
            fpm = prevEntry.fpm;
            if (fpm >= 60) {
                vArrow = ` ↥${Math.abs(fpm)}`;
                vColor = '#4fe6b3';
            } else if (fpm <= -60) {
                vArrow = ` ↧${Math.abs(fpm)}`;
                vColor = '#ff5f6d';
            }
        }
    }
    previousAltitude.set(id, { alt: currAlt, ts: now, fpm: fpm });
    info.fpm = fpm;

    // Build callsign display: by default the pilot's own filed (FPL)
    // callsign when there is one (e.g. "Delta-39W") - the whole point being
    // that a custom callsign is readable straight off the radar, not only
    // after clicking the aircraft. Falls back to the real ICAO code + flight
    // number (e.g. "DLH7628") whenever there's no FPL, or when the setting
    // is switched off.
    const star = label.getAttribute('pinned') == 'true' ? ' ★' : '';
    const icaoCode = getAirlineIcao(id, info) || callsignMap.get(carrier) || carrier;
    const icaoStyleCallsign = icaoCode + number;
    const fplCallsign = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    const labelCallsign = (showFplCallsignOnRadar && fplCallsign ? fplCallsign : icaoStyleCallsign) + star;

    const vSpanHtml = vArrow ? `<tspan fill="${vColor}">${vArrow}</tspan>` : '';
    const scratchNote = scratchpadNotes.get(id);
    const centreExtra = getCentreLabelExtra(id); // { text, color } or null - Centre Mode REQ HDG line

    // ATASOFT: generic stack of "extra" label lines below the standard 3
    // (callsign / alt+speed / heading+type) - currently the scratchpad note
    // and, in Centre Mode, the required-heading line. Each is optional and
    // independently toggleable; any number can stack.
    const extraLines = [];
    if (scratchNote) extraLines.push({ text: scratchNote, color: 'var(--warning)' });
    if (centreExtra) extraLines.push(centreExtra);

    // ATASOFT: an aircraft in an emergency carries a red EM tag in front of its
    // callsign, so it is readable at a glance without opening anything. The tag
    // is a tspan with its own fill - the rest of the block keeps its FPL colour.
    const emergencyTag = isAircraftInEmergency(id)
        ? '<tspan fill="#ff5f6d" font-weight="bold">EM</tspan> '
        : '';
    const baseLines = [
        { id: 'tspan1', html: emergencyTag + labelCallsign },
        { id: 'tspan2', html: `${info.altitude}ft${vSpanHtml}ㅤ${info.speed}kt` },
        { id: 'tspan3', html: `${info.heading}°ㅤ${acftTypeMap.get(info.aircraftType)}` }
    ];
    extraLines.forEach((l, i) => baseLines.push({ id: `tspanExtra${i}`, html: l.text, color: l.color }));

    // Pass 1: lay every line out on ONE line (dx=0, dy=0) and measure it. Two
    // numbers matter: a line's ink width (the block is as wide as its widest
    // line) and, more importantly, where each line STARTS. The x-difference
    // between two consecutive tspans of that single-line layout is exactly the
    // pen advance the renderer will use for the first of them, which is what
    // Pass 2 needs to bring the next line back to the start of the block. A
    // line's ink width is not that advance - it is a few px wider - and using
    // the width is what left every line of every block ~9 px further left than
    // the line above it (the "the tag falls apart" look).
    text.innerHTML = baseLines.map(l => `<tspan id="pre-${l.id}" dx="0" dy="0em">${l.html}</tspan>`).join('');
    const metrics = baseLines.map(l => {
        const b = text.querySelector(`#pre-${l.id}`).getBBox();
        return { width: b.width, x: b.x };
    });
    const widths = metrics.map(m => m.width);

    // Pass 2: stack the lines. A tspan's dx is relative to where the pen already
    // is - the end of the line above - so each line needs exactly the advance of
    // the line before it, taken from the single-line layout of Pass 1. That puts
    // every line on the block's start x using the renderer's own arithmetic: no
    // unit conversion, and nothing for rounding to accumulate.
    text.innerHTML = baseLines.map((l, i) => {
        const dx = i === 0 ? 0 : -(metrics[i].x - metrics[i - 1].x);
        const dy = i === 0 ? '0em' : '1.2em';
        const fill = l.color ? ` fill="${l.color}"` : '';
        return `<tspan id="${l.id}" dx="${dx}" dy="${dy}"${fill}>${l.html}</tspan>`;
    }).join('');

    // ATASOFT: which side of the symbol this block sits on (see
    // chooseLabelAnchor). Applied by moving x to the other side: with
    // text-anchor 'end' the block then runs leftwards from that point, so the
    // 10 px gap is preserved on either side.
    const blockWidthPx = (widths.length ? Math.max(...widths) : 0) * pxPerUnit;
    const screenX = (label.getScreenCTM() || { e: 0 }).e;
    const anchor = chooseLabelAnchor(label, screenX, blockWidthPx, offsetPx, label.dataset.sideLock || '');
    text.setAttribute('text-anchor', anchor);
    label.dataset.anchor = anchor;
    if (label.dataset.userOffset !== '1') {
        label.setAttribute('x', (anchor === 'end' ? -offsetPx : offsetPx) / pxPerUnit);
    }


    // ATASOFT: airline-logo badge - MOUNTED ON THE BLOCK, i.e. its bottom-left
    // corner is derived from the block's own corner (the label's x/y) and nothing
    // else. It used to be placed from the callsign tspan's measured ink box, which
    // is a second, independent measurement of the same thing: whenever it did not
    // agree with where the lines were actually drawn (a text metric read at
    // another scale, a bbox measured while the label was hidden) the badge slid
    // off the block, and at a deep zoom the badge - sized like the text in screen
    // pixels - was left hanging at the old scale. Deriving it from the same x/y the
    // lines are placed with makes that impossible: the badge moves with the block
    // on every zoom step because it IS the block's corner.
    const logoBadge = group.querySelector('.aircraft-logo-badge');
    if (logoBadge) {
        try {
            const logoUrl = getAirlineLogoUrl(id, info);
            if (logoUrl) {
                // A fixed screen size, like the text it sits above.
                const logoW = LABEL_BADGE_W_PX / pxPerUnit;
                const logoH = LABEL_BADGE_H_PX / pxPerUnit;
                const labelX = parseFloat(label.getAttribute('x'));
                const labelY = parseFloat(label.getAttribute('y'));
                const anchorX = Number.isFinite(labelX) ? labelX : offsetPx / pxPerUnit;
                const blockBaseline = Number.isFinite(labelY) ? labelY : LABEL_DROP_PX / pxPerUnit;
                // The badge is mounted on the block's own corner, the one the
                // block is anchored on - i.e. the corner nearest its aircraft.
                // That corner is the label's own x and nothing else. It used to
                // be that x shifted by the block's measured width whenever the
                // block ran to the left of the symbol, which made the badge's
                // place depend on a text measurement being exactly right at every
                // zoom - and it is not (see the note on text-rendering in
                // style.css). At depth that measurement came back many times the
                // real block width, and the badge was pushed exactly that far off
                // its own callsign: the "the logo slides off when I zoom in"
                // report. Anchored this way the badge cannot be anywhere but on
                // the block, at any zoom.
                const lx = anchor === 'end' ? anchorX - logoW : anchorX;
                // The callsign's cap height above its own baseline, so the badge
                // clears the text rather than touching it: ~0.78em for the
                // monospaced stack the blocks use, plus the halo.
                const ly = blockBaseline - (LABEL_CALLSIGN_ASCENT_EM * fontWorld)
                    - (LABEL_BADGE_GAP_PX / pxPerUnit) - logoH;

                // A logo that 403s is held back for a minute rather than
                // re-requested on every data cycle and every zoom step (see
                // failedLogoUrls); after that it is tried again, so a transient
                // failure does not cost the badge for the whole session.
                const failedAt = failedLogoUrls.get(logoUrl);
                if (failedAt && Date.now() - failedAt < LOGO_RETRY_MS) {
                    logoBadge.setAttribute('display', 'none');
                } else {
                    if (logoBadge.getAttribute('href') !== logoUrl) {
                        logoBadge.setAttribute('href', logoUrl);
                        logoBadge.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', logoUrl);
                    }
                    logoBadge.setAttribute('width', logoW);
                    logoBadge.setAttribute('height', logoH);
                    logoBadge.setAttribute('x', lx);
                    logoBadge.setAttribute('y', ly);
                    logoBadge.setAttribute('preserveAspectRatio', 'xMidYMid meet');
                    logoBadge.setAttribute('display', 'block');
                    logoBadge.onerror = () => {
                        failedLogoUrls.set(logoUrl, Date.now());
                        logoBadge.setAttribute('display', 'none');
                    };
                }
            } else {
                logoBadge.setAttribute('display', 'none');
            }
        } catch (_) {
            logoBadge.setAttribute('display', 'none');
        }
    }

    // ATASOFT: the block may have just changed side (or size), so the leader line
    // has to follow in the same pass. Callers that pair this with
    // updateConnector() themselves simply do it twice, which is idempotent.
    updateConnector(group);
}

// ---------------------------------------------------------------------------
// ATASOFT: automatic data-block deconfliction
// ---------------------------------------------------------------------------
// WHY: two aircraft close together - a busy final, a pair of heavies on
// adjacent routes - put their data blocks on top of each other, and then
// neither can be read: "A8480 / 2078ft 240kt / 64°" printed straight through
// "A320 / 2917ft 207kt / 46°". Nothing in this build answered that; the block
// was placed beside its own symbol and left there.
//
// WHAT IT DOES: once a cycle's blocks are laid out, their rendered boxes are
// handed to src/labelDeconflict.js, which places them in priority order (the
// aircraft you have selected, then one in an emergency, then the rest in a
// stable order), each at the first vertical offset where it clears the blocks
// already placed. A block steps by its own height, DOWN first and then UP, and
// never sideways: the side is the symbol's own decision (chooseLabelAnchor) and
// sliding a block sideways would lay it over another aircraft's symbol - exactly
// what a controller is looking at the scope to avoid. It also never travels more
// than two block heights from its own symbol (DECONFLICT_MAX_OFFSET_PX): past
// that the tag is closer to some other part of the scope than to its target, and
// a block sitting over the next field is worse than a shared line. The leader
// line follows, so a stepped block is still visibly tied to its own target.
//
// WHERE THE OFFSET LIVES: `data-push-y` on the label, in screen pixels, folded
// into the block's own y by updateLabel(). That keeps ONE placement rule (the
// block's baseline) instead of a second, shadow position that could disagree
// with it - and it is why the halo, the airline badge and the connector all move
// with the text.
//
// PROPERTIES THE CONTROLLER FEELS:
//   - a quiet scope is untouched: a block that fits sits at offset 0, so a pass
//     with no overlap writes nothing at all;
//   - it is stable: the search remembers the offset a block already has, so a
//     block that found a free slot keeps it instead of hopping between
//     candidates every second;
//   - it never pushes a block off the scope (a block past the edge is not
//     readable at all, which is worse than a shared line between two);
//   - a block the controller dragged himself is never moved - his placement
//     wins, and the others are laid out around it;
//   - it is coalesced to one pass per frame, because a wheel burst re-flows
//     every block once per notch.
let labelDeconflictPending = false;

/** The vertical step a block was given, in screen pixels (0 when it fits). */
function labelPushYPx(label) {
    const value = parseFloat(label && label.dataset ? label.dataset.pushY : 0);
    return Number.isFinite(value) ? value : 0;
}

function scheduleLabelDeconflicts() {
    if (labelDeconflictPending) return;
    labelDeconflictPending = true;
    const run = () => {
        labelDeconflictPending = false;
        try {
            deconflictAircraftLabels();
        } catch (err) {
            // A block that cannot be measured (a hidden scope, a half-built
            // group) must never take the render down with it.
            console.warn('[ATASOFT] label deconfliction skipped:', err);
        }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
}

/** Every aircraft whose data block is actually on the scope right now. */
function deconflictEntries() {
    const entries = [];
    for (const [id, group] of Object.entries(aircraftElements)) {
        const info = aircraftData[id];
        if (!group || !group.isConnected || !info) continue;
        if (group.style.display === 'none') continue;
        const label = group.querySelector('.aircraft-label');
        const text = group.querySelector('text');
        if (!label || !text) continue;
        if (label.getAttribute('display') === 'none' || !text.textContent.trim()) continue;
        entries.push({ id, group, label });
    }
    return entries;
}

function labelDeconflictPriority(entry) {
    if (entry.id === curentAircraftId) return 0;
    return isAircraftInEmergency(entry.id) ? 1 : 2;
}

function deconflictAircraftLabels() {
    // Nothing measurable (collapsed panel, scope not laid out): leave the blocks
    // exactly as they are rather than decide from a guess.
    if (!(radarPxPerUnit() > 0)) return;

    const scope = document.getElementById('map-svg');
    const bounds = scope ? scope.getBoundingClientRect() : null;

    const entries = [];
    const items = [];
    for (const entry of deconflictEntries()) {
        const rect = entry.label.getBoundingClientRect();
        if (!rect.width && !rect.height) continue; // not drawn yet: no box to place
        // The symbol's screen x, so a block can be mirrored to the other side of
        // its own aircraft instead of being walked down the scope. The group sits
        // at the aircraft's position, so its CTM's e is that x.
        const matrix = entry.group.getScreenCTM ? entry.group.getScreenCTM() : null;
        entries.push(entry);
        items.push({
            id: entry.id,
            rect,
            offset: labelPushYPx(entry.label),
            side: entry.label.dataset.anchor === 'end' ? 'end' : 'start',
            symbolX: matrix ? matrix.e : undefined,
            priority: labelDeconflictPriority(entry),
            // His own drag is an input to this pass, never an output.
            locked: entry.label.dataset.userOffset === '1',
        });
    }

    const wanted = resolvePlacements(items, { bounds, margin: DECONFLICT_MARGIN_PX });
    if (!wanted.size) return;

    const moved = [];
    for (const entry of entries) {
        const placement = wanted.get(entry.id);
        if (!placement || !Number.isFinite(placement.offset)) continue;
        const side = placement.side === 'end' ? 'end' : 'start';
        const sideChanged = side !== (entry.label.dataset.anchor === 'end' ? 'end' : 'start');
        if (!sideChanged && placement.offset === labelPushYPx(entry.label)) continue;
        entry.label.dataset.pushY = String(placement.offset);
        // The side is asked for on the label; updateLabel() honours it unless the
        // block no longer fits there (see chooseLabelAnchor).
        entry.label.dataset.sideLock = side;
        moved.push(entry);
    }

    // Only the blocks that actually changed are re-laid out (the pass runs up to
    // once a frame, and re-deriving all of them would rewrite every block on
    // every wheel notch). updateLabel() writes the new y - which moves the halo
    // and the airline badge with it - and the connector follows a stepped block.
    for (const entry of moved) {
        updateLabel(entry.group, aircraftData[entry.id], entry.id);
        updateConnector(entry.group);
    }
}

// ATASOFT: re-derive every data block from the scope's CURRENT scale. A block's
// size and its offset are a fixed number of screen pixels, so both have to be
// recomputed whenever the scope's scale changes - and the scale changes on much
// more than a wheel step: opening/closing the side panel resizes the map, so
// does the window, and the ground view has a scale of its own. One function for
// all of it means a block can never be left at the size or the offset of a view
// that no longer exists (which is what a "the tag grows with the zoom" report
// always turns out to be).
// The screen-pixels-per-map-unit the blocks were last drawn at, so the watchdog
// below can tell whether they still match the scope.
let lastLabelScale = 0;

function reflowAircraftLabels() {
    const px = radarPxPerUnit();
    if (px > 0) lastLabelScale = px;
    for (const [acId, group] of Object.entries(aircraftElements)) {
        if (group && group.parentNode && aircraftData[acId]) {
            updateLabel(group, aircraftData[acId], acId);
            updateConnector(group);
        }
    }
    for (const [acId, group] of Object.entries(groundAircraftElements)) {
        if (group && group.parentNode && aircraftData[acId]) {
            updateGroundLabel(group, aircraftData[acId], acId);
            updateGroundConnector(group);
        }
    }
    // ATASOFT: a new scale means new block sizes, so the overlaps have changed.
    scheduleLabelDeconflicts();
}

window.addEventListener('resize', () => {
    const mapSvg = document.getElementById('map-svg');
    updateAircraftLayer(aircraftData, mapSvg);
    reflowAircraftLabels();
    refreshFixPresentation();
});

// ATASOFT: the scope's scale also changes with NO event to listen for at all.
// The sharpest case is at startup: the map layers load, the scope's viewBox is
// applied (the saved view, or this build's own chart bounds), and every block
// that was drawn before that is left at the scale of the old view - which is
// exactly "the tag and the airline logo are drawn as big as the view they were
// last drawn in" (one tag measured 16.7 map units of font where 10.6 was right,
// i.e. the block and its badge ~1.6x too big). A wheel step and a panel resize
// both re-derive the blocks, but a view change does not, and neither does a data
// cycle that failed to arrive. So the scale itself is checked a few times a
// second against the scale the blocks were drawn at: one matrix read and one
// number compare per tick, and a re-derivation only when they disagree. That
// makes it impossible for a block to be left at a view that no longer exists.
function ensureLabelScale() {
    const px = radarPxPerUnit();
    if (!(px > 0)) return;                       // collapsed panel: nothing to derive from
    if (lastLabelScale && Math.abs(lastLabelScale - px) / px <= 0.02) return;
    reflowAircraftLabels();
}
setInterval(ensureLabelScale, 250);

// The map container changing size for ANY reason - the display button, the
// full-window button, dragging the resizer, a window resize - changes the
// scope's scale, so every block has to be re-derived. A ResizeObserver catches
// all of them, including the ones the app does to itself (those fire no window
// resize event at all, and used to leave the blocks sized for the old panel).
if (typeof ResizeObserver === 'function') {
    const mapContainer = document.getElementById('svg-container') || document.getElementById('map-svg');
    if (mapContainer) {
        let lastW = 0;
        let lastH = 0;
        new ResizeObserver(() => {
            const rect = mapContainer.getBoundingClientRect();
            // Collapsed (0 x 0): there is no scale to derive anything from.
            if (!rect.width || !rect.height) return;
            if (Math.abs(rect.width - lastW) < 0.5 && Math.abs(rect.height - lastH) < 0.5) return;
            lastW = rect.width;
            lastH = rect.height;
            reflowAircraftLabels();
            refreshFixPresentation();
        }).observe(mapContainer);
    }
}

function updateMeasuringTool(x, y) {
    if (measuringline == null) return;
    measuringline.setAttribute("x2", x);
    measuringline.setAttribute("y2", y);
    measuringline.setAttribute("stroke-width", 1 * currentZoom);

    const dx = x - measuringLineStart.x;
    const dy = y - measuringLineStart.y;
    const heading = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    const oppositeHeading = (heading + 180) % 360;

    const factor = dx > 0 ? 1 : -1;
    measuringline.setAttribute('factor', factor);

    if (!vectorDirOnly.checked) {
        textStart.textContent = `${Math.round(heading)}°`;
        textStart.setAttribute("x", measuringLineStart.x - (20 * factor) * currentZoom);
        textStart.setAttribute("y", measuringLineStart.y + 4 * currentZoom);
        textStart.setAttribute("font-size", 12 * currentZoom);

        textEnd.textContent = `${Math.round(oppositeHeading)}°`;
        textEnd.setAttribute("x", x + (20 * factor) * currentZoom);
        textEnd.setAttribute("y", y + 4 * currentZoom);
        textEnd.setAttribute("font-size", 12 * currentZoom);

        if (vectorDistance.checked) {
            // Distance in px, then convert to NM
            const distPx = Math.sqrt(dx * dx + dy * dy);
            const distStuds = distPx * 100; // 100 studs per px
            const distNM = distStuds / 3307.14286;
            textDistance.textContent = `${distNM.toFixed(2)} NM`;
        } else {
            textDistance.textContent = '';
        }
    } else {
        textDistance.textContent = `${Math.round(heading)}°`;
        textStart.textContent = '';
        textEnd.textContent = '';
    }

    textDistance.setAttribute("x", (measuringLineStart.x + x) / 2);
    textDistance.setAttribute("y", (measuringLineStart.y + y) / 2);
    textDistance.setAttribute("font-size", 12 * currentZoom);
}

function fetchMapLayerGround(container) {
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
                el.setAttribute('stroke-width', 1 * groundCurrentZoom);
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
                        clampLabelPx(groundLabelFontSize * (parseFloat(slider.value) || 1)) / pxUnit);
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
            const rotation = groundOffsetsMap.get(airportSelector.value).r;
            svg.style.transform = `rotate(${rotation}deg)`

            //zoom in or out
            let maxZoom = groundOffsetsMap.get(airportSelector.value).zoom;
            groundCurrentZoom = maxZoom;
            viewBox.x = groundOffsetsMap.get(airportSelector.value).x;
            viewBox.y = groundOffsetsMap.get(airportSelector.value).y;

            viewBox.width *= groundCurrentZoom;
            viewBox.height *= groundCurrentZoom;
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
                const off = groundOffsetsMap.get(airportSelector.value);
                return off ? { x: off.x, y: off.y } : { x: 0, y: 0 };
            })();

            // Chart moves opposite to the viewBox, so "up" means +y on the
            // viewBox: the arrow labels describe what the CHART does.
            const nudge = (dx, dy) => {
                const off = groundOffsetsMap.get(airportSelector.value);
                if (!off) return;
                const step = parseFloat(stepSelect.value) || 5;
                off.x = Math.round((off.x + dx * step) * 1000) / 1000;
                off.y = Math.round((off.y + dy * step) * 1000) / 1000;
                viewBox.x = off.x;
                viewBox.y = off.y;
                const dX = Math.round((off.x - nudgeBase.x) * 1000) / 1000;
                const dY = Math.round((off.y - nudgeBase.y) * 1000) / 1000;
                nudgeReadout.textContent = `"${airportSelector.value}": { zoom: ${off.zoom}, x: ${off.x}, y: ${off.y}, r: ${off.r} },`;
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
                groundCurrentZoom *= delta;

                if (groundCurrentZoom >= maxZoom) {
                    groundCurrentZoom = maxZoom;
                    viewBox.x = groundOffsetsMap.get(airportSelector.value).x;
                    viewBox.y = groundOffsetsMap.get(airportSelector.value).y;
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
                    if (id && aircraftData[id]) {
                        updateGroundLabel(group, aircraftData[id], id);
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

            loadGroundChartSVG(airportSelector, container);
        })
        .catch(err => {
            console.error(err);
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}

// ATASOFT: the radar range rings. The repository ships rings.svg for this
// job, but its labelled circles are not on one scale - its 1 NM ring is 33
// map units (which is the scale the rest of the app uses, see NM_TO_UNITS),
// while its outer ring is 248 units and is labelled "10nm", i.e. 7.5 NM. A
// controller reading a range off the scope cannot be given a mislabelled
// ring, so the circles are generated here at exact whole-NM radii instead of
// reusing that file. 20 NM is included because the published airspace and the
// en-route traffic sit well outside the 10 NM circle.
const RANGE_RING_NM = [1, 2.5, 5, 10, 20];

function buildRangeRings(layer) {
    const NS = 'http://www.w3.org/2000/svg';
    // ATASOFT: one group per range so a ring and its label are hidden
    // together. On a wide view the 1 NM / 2.5 NM rings are only a few pixels
    // around the centre reticle; their labels stacked up in the middle of the
    // scope and read as a stray "NM" annotation (the reported "what is that NM
    // thing in the middle"). They appear once they are big enough to read.
    for (const nm of RANGE_RING_NM) {
        const radius = nm * NM_TO_UNITS;

        const group = document.createElementNS(NS, 'g');
        group.setAttribute('class', 'range-ring-group');
        group.dataset.nm = String(nm);

        const circle = document.createElementNS(NS, 'circle');
        // The 10 NM ring is the one distances are read against, so it gets one
        // grade more contrast than the other ranges (see public/style.css).
        circle.setAttribute('class', nm === 10 ? 'range-ring range-ring-major' : 'range-ring');
        circle.setAttribute('cx', 0);
        circle.setAttribute('cy', 0);
        circle.setAttribute('r', radius);
        circle.setAttribute('vector-effect', 'non-scaling-stroke');
        group.appendChild(circle);

        // One label per ring, on the 12 o'clock spoke just inside the circle,
        // so it never sits on top of the 3 o'clock data.
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('class', 'range-ring-label');
        label.setAttribute('x', 0);
        label.setAttribute('y', radius - 5);
        label.setAttribute('text-anchor', 'middle');
        label.textContent = `${nm} NM`;
        group.appendChild(label);
        layer.appendChild(group);
    }

    // ATASOFT: a small centre reticle under the traffic. It marks where the
    // scope is centred (which is where the ranges and the published airspace
    // are measured from) and gives the empty middle of a wide view something to
    // read as "a radar" rather than as a dark rectangle. Deliberately the
    // quietest line on the map: four short arms with a gap in the middle, so a
    // target sitting on the centre is never obscured.
    const RETICLE_ARM = 9;
    const reticle = document.createElementNS(NS, 'g');
    reticle.setAttribute('class', 'scope-reticle');
    reticle.setAttribute('pointer-events', 'none');
    reticle.setAttribute('aria-hidden', 'true');
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const arm = document.createElementNS(NS, 'line');
        arm.setAttribute('x1', dx * RETICLE_ARM * 0.34);
        arm.setAttribute('y1', dy * RETICLE_ARM * 0.34);
        arm.setAttribute('x2', dx * RETICLE_ARM);
        arm.setAttribute('y2', dy * RETICLE_ARM);
        reticle.appendChild(arm);
    }
    layer.appendChild(reticle);

    // The rings are vector art in map units, so their labels would grow with
    // every zoom step. Unlike chart lettering (which keeps its own relative
    // sizes inside an 8-13 px band), a range label is a unit marker: it has to
    // stay ONE size on screen, or "10 NM" reads bigger at zoom-in than at the
    // wide view it is used to measure.
    updateRangeRingLabels(layer);
    updateRangeRingVisibility(layer);
    document.addEventListener('wheel', () => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    });
    window.addEventListener('resize', () => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    });
    // The rings are built before fetchMapLayer() sets the scope's initial
    // viewBox, so the first visibility pass sees the coast file's own viewBox -
    // which is why the 2.5 NM label used to sit in the middle of the wide view.
    setTimeout(() => {
        updateRangeRingLabels(layer);
        updateRangeRingVisibility(layer);
    }, 0);
}

// ATASOFT: pin the range labels to a constant number of screen pixels. The
// conversion is taken from a label that is actually rendered - a hidden ring's
// getScreenCTM() is null (see applyChartLabelScale for the same trap).
const RANGE_RING_LABEL_PX = 10;
// ATASOFT: the ring layer is looked up rather than captured, so this can be
// called from the scope's own zoom handler too (the document-level listener in
// buildRangeRings is kept for resize and programmatic zoom, but a synthetic or
// handled wheel event is not guaranteed to reach it).
function refreshRangeRingScale() {
    const layer = document.querySelector('.range-rings');
    if (!layer) return;
    updateRangeRingLabels(layer);
    updateRangeRingVisibility(layer);
}

function updateRangeRingLabels(layer) {
    if (!layer) return;
    const labels = layer.querySelectorAll('.range-ring-label');
    if (!labels.length) return;
    let k = 0;
    for (const t of labels) {
        const m = t.getScreenCTM();
        if (m && (m.a || m.b)) { k = Math.hypot(m.a, m.b); break; }
    }
    if (!k) return;
    labels.forEach(t => {
        t.style.fontSize = `${(RANGE_RING_LABEL_PX / k).toFixed(3)}px`;
        // The label sits just inside its ring; that gap has to shrink in map
        // units as the scope zooms in, or it walks into the circle's centre.
        const nm = parseFloat(t.parentElement && t.parentElement.dataset.nm);
        if (Number.isFinite(nm)) t.setAttribute('y', nm * NM_TO_UNITS - (4 / k));
    });
}

// A range ring is readable when its on-screen radius is at least this many
// pixels. Below that it (and its label) only adds ink around the centre.
const RANGE_RING_MIN_PX = 65;

// ATASOFT: show only the rings that have room for their label at the current
// zoom. The ring geometry itself never changes, so a controller still reads
// distance from the nearest labelled ring; hiding the tiny ones is what stops
// "1 NM 2.5 NM" piling up in the middle of a 40 NM-wide view.
function updateRangeRingVisibility(layer) {
    const svg = document.getElementById('map-svg');
    if (!layer || !svg) return;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const width = vb && vb.width > 0 ? vb.width : 0;
    const screenWidth = svg.clientWidth || 0;
    if (!(width > 0) || !(screenWidth > 0)) return;
    const pxPerUnit = screenWidth / width;
    layer.querySelectorAll('.range-ring-group').forEach(group => {
        const nm = parseFloat(group.dataset.nm);
        if (!Number.isFinite(nm)) return;
        group.style.display = nm * NM_TO_UNITS * pxPerUnit >= RANGE_RING_MIN_PX ? '' : 'none';
    });
}

function fetchMapLayer(container) {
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
            // ATASOFT: the landmass artwork is hand-coloured #333333 (one island
            // group in rgb(51,51,51)), a flat dark grey that sat too close to
            // the old background value for the coast to read as a shape. The
            // colour stays in the asset, but points at the stylesheet's own
            // variables, so the whole scope palette - land, land edge, airspace
            // bounds and the range rings - is decided in public/style.css.
            // The coast artwork is drawn with no outline at all (`stroke:none`),
            // so the land read as one unbroken block with no coastline. The
            // outline is redirected to the same edge colour here; its width
            // comes from the stylesheet, as a non-scaling hairline.
            svgText = svgText
                .replace(/#333333/gi, 'var(--map-land)')
                .replace(/rgb\(\s*51\s*,\s*51\s*,\s*51\s*\)/gi, 'var(--map-land-edge)')
                .replace(/stroke\s*:\s*none/gi, 'stroke:var(--map-land-edge)');
            container.innerHTML += svgText;

            const svg = container.querySelector('svg');
            if (!svg) throw new Error('No <svg> element found in file');

            svg.setAttribute('id', 'map-svg');

            // ATASOFT: the coast shapes are wrapped in their own group so the
            // stylesheet can colour exactly them. The airspace bounds, the
            // airport charts and the fixes are appended into this same element
            // later, so a bare `#map-svg path` rule would repaint all of them.
            const coastLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            coastLayer.setAttribute('class', 'coast-layer');
            while (svg.firstChild) coastLayer.appendChild(svg.firstChild);
            svg.appendChild(coastLayer);

            // ATASOFT: range rings around the scope centre, so the display
            // reads as a radar and a distance can be judged at a glance. The
            // rings group is inserted now, synchronously, so it always sits
            // under the boundaries and the charts whatever loads first, and
            // under every aircraft (they are appended last).
            const ringsLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            ringsLayer.setAttribute('class', 'range-rings');
            ringsLayer.setAttribute('pointer-events', 'none');
            svg.appendChild(ringsLayer);
            buildRangeRings(ringsLayer);

            //get viewBox
            const viewBox = svg.viewBox.baseVal;

            //screen center the SVG
            const bbox = svg.getBBox();
            viewBox.width = bbox.width;
            viewBox.height = bbox.height;
            viewBox.x = -viewBox.width / 2;
            viewBox.y = -viewBox.height / 2;
            const initialViewBoxX = viewBox.x;
            const initialViewBoxY = viewBox.y;
            let initalviewBoxwidth = viewBox.width;
            let initalviewBoxheight = viewBox.height;
            radarFitWidth = viewBox.width;

            /*
            window.addEventListener('resize', () => {
                //update viewBox refence size
                const bbox = svg.getBBox();
                viewBox.width = bbox.width;
                viewBox.height = bbox.height;
                viewBox.x = -viewBox.width / 2;
                viewBox.y = -viewBox.height / 2;
                initalviewBoxwidth = viewBox.width;
                initalviewBoxheight = viewBox.height;
            }); */

            let isPanning = false;
            let start = { x: 0, y: 0 };

            svg.addEventListener('mousedown', e => {
                if (e.button === 2) {
                    isPanning = true;
                    start = { x: e.clientX, y: e.clientY };
                    // ATASOFT: the user just grabbed the map themselves -
                    // stop auto-following the selected aircraft so it isn't
                    // fighting their pan every update.
                    followSelectedAircraft = false;
                    e.preventDefault();
                }
            });

            //measuring tool
            svg.addEventListener('dblclick', (e) => {
                if (['tspan1', 'tspan2', 'tspan3'].includes(e.target.getAttribute('id')) || String(e.target.getAttribute('id')).startsWith('tspanExtra')) return;
                const pt = svg.createSVGPoint();
                pt.x = e.clientX;
                pt.y = e.clientY;
                const svgP = pt.matrixTransform(svg.getScreenCTM().inverse());
                const x = svgP.x;
                const y = svgP.y;

                if (!isMeasuring) {
                    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    group.setAttribute('class', 'vector');

                    measuringLineStart = { x, y };

                    measuringline = document.createElementNS("http://www.w3.org/2000/svg", "line");
                    measuringline.setAttribute("x1", x);
                    measuringline.setAttribute("y1", y);
                    measuringline.setAttribute("x2", x);
                    measuringline.setAttribute("y2", y);
                    measuringline.setAttribute("stroke", vectorColor.value);
                    group.setAttribute("color", vectorColor.value);
                    measuringline.setAttribute("stroke-width", "1");
                    measuringline.setAttribute("id", "measuringline");

                    textStart = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    textStart.setAttribute("fill", "white");
                    textStart.setAttribute("font-size", "12px");
                    textStart.setAttribute("text-anchor", "middle");
                    textStart.setAttribute("id", "textStart");

                    textEnd = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    textEnd.setAttribute("fill", "white");
                    textEnd.setAttribute("font-size", "12px");
                    textEnd.setAttribute("text-anchor", "middle");
                    textEnd.setAttribute("id", "textEnd");

                    textDistance = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    textDistance.setAttribute("fill", "white");
                    textDistance.setAttribute("font-size", "12px");
                    textDistance.setAttribute("text-anchor", "middle");

                    const distanceOn = vectorDistance.checked ? 'true' : 'false';
                    group.setAttribute('distance', distanceOn);

                    if (vectorDirOnly.checked) {
                        group.setAttribute('distance', false);
                        group.setAttribute('dirOnly', true);
                    } else {
                        group.setAttribute('dirOnly', false);
                    }

                    document.addEventListener('wheel', () => {
                        group.querySelector("line").setAttribute("stroke-width", 1 * currentZoom);
                        group.querySelectorAll("text").forEach(text => {
                            text.setAttribute("font-size", 12 * currentZoom);
                        });

                        const measuringline = group.querySelector("#measuringline");
                        const textStart = group.querySelector("#textStart");
                        textStart.setAttribute("x", parseFloat(measuringline.getAttribute("x1")) - (20 * parseFloat(measuringline.getAttribute('factor'))) * currentZoom);
                        textStart.setAttribute("y", parseFloat(measuringline.getAttribute("y1")) + 4 * currentZoom);

                        const textEnd = group.querySelector("#textEnd");
                        textEnd.setAttribute("x", parseFloat(measuringline.getAttribute("x2")) + (20 * parseFloat(measuringline.getAttribute('factor'))) * currentZoom);
                        textEnd.setAttribute("y", parseFloat(measuringline.getAttribute("y2")) + 4 * currentZoom);
                    });

                    group.addEventListener('mouseover', () => {
                        hoveredVector = group;
                    });

                    // Track mouseout to clear the current hovered element
                    group.addEventListener('mouseout', () => {
                        if (hoveredVector === group) {
                            hoveredVector = null;
                        }
                    });

                    group.appendChild(measuringline);
                    group.appendChild(textStart);
                    group.appendChild(textEnd);
                    group.appendChild(textDistance);

                    document.getElementById('vector-container').insertAdjacentElement("afterbegin", group);
                    isMeasuring = true;
                } else {
                    // Clear all elements and reset state
                    if (doVectorDelete) {
                        document.getElementById('vector-container').querySelector('.vector').remove();
                    }
                    measuringline = textStart = textEnd = null;
                    measuringLineStart = null;
                    isMeasuring = false;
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

                //update viewBox position
                viewBox.x -= dx;
                viewBox.y -= dy;

                //update start point
                start.x = e.clientX;
                start.y = e.clientY;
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
                const mouseX = e.offsetX;
                const mouseY = e.offsetY;

                //calculate relative position
                const rect = svg.getBoundingClientRect();
                const zoomPointX = viewBox.x + (e.clientX - rect.left) / rect.width * viewBox.width;
                const zoomPointY = viewBox.y + (e.clientY - rect.top) / rect.height * viewBox.height;

                //zoom in or out - the fit is the widest allowed view, and a
                // 0.1-NM window is the closest. `appliedDelta` is what the
                // viewBox actually changed by, so when a wheel step is clipped
                // at a limit the aircraft symbols and data blocks do not keep
                // scaling as if the full step had happened.
                const rawDelta = e.deltaY < 0 ? 1 - zoomIntensity : 1 + zoomIntensity;
                const previousWidth = viewBox.width;
                const nextWidth = clampMapViewBoxWidth(previousWidth * rawDelta, initalviewBoxwidth);
                const appliedDelta = previousWidth > 0 ? nextWidth / previousWidth : 1;
                if (!Number.isFinite(appliedDelta) || Math.abs(appliedDelta - 1) < 1e-9) {
                    // Already at the fit / closest limit - do not drift. If the
                    // fit is where we are, a further wheel-out restores the
                    // centred whole-map view after the user has panned it.
                    const bounds = mapZoomWidthBounds(initalviewBoxwidth);
                    if (bounds && Math.abs(viewBox.width - bounds.max) < 1e-9) {
                        viewBox.x = initialViewBoxX;
                        viewBox.y = initialViewBoxY;
                    }
                    return;
                }
                viewBox.width = nextWidth;
                viewBox.height *= appliedDelta;

                const zoomBounds = mapZoomWidthBounds(initalviewBoxwidth);
                const atFullMap = zoomBounds && appliedDelta > 1 && Math.abs(nextWidth - zoomBounds.max) < 1e-9;
                if (atFullMap) {
                    // When the user reaches the fitted limit, show the WHOLE map
                    // again rather than a full-width window panned off one edge.
                    viewBox.x = initialViewBoxX;
                    viewBox.y = initialViewBoxY;
                } else {
                    //adjust x/y so zoom is centered on cursor
                    viewBox.x = zoomPointX - (mouseX / svg.clientWidth) * viewBox.width;
                    viewBox.y = zoomPointY - (mouseY / svg.clientHeight) * viewBox.height;
                }

                const planeIcons = svg.querySelectorAll('.aircraft-icon');

                planeIcons.forEach(child => {
                    child.setAttribute('r', parseFloat(child.getAttribute('r')) * appliedDelta);
                });

                // ATASOFT: keep the aircraft symbol's on-screen size constant
                // across zoom, exactly like the dot above. The counter-scale
                // sits on one group per aircraft, so the shape, its accent path
                // and any turning rotors stay together at every zoom level.
                svg.querySelectorAll('.aircraft-symbol-scale').forEach(group => {
                    const newScale = parseFloat(group.dataset.scale) * appliedDelta;
                    group.dataset.scale = newScale;
                    group.setAttribute('transform', `scale(${newScale})`);
                });

                currentZoom *= appliedDelta;
                // Range labels are unit markers, not chart lettering: this pins
                // them to a constant 10 px on screen on the very wheel step
                // that changed the scale.
                refreshRangeRingScale();

                // ATASOFT: re-render every radar data block on the same wheel, so
                // the callsign/altitude/heading text keeps a constant on-screen
                // size and stays beside its aircraft while the scope is zoomed.
                // Without this the text scaled with the map until the next 3 s
                // data cycle caught up - the giant callsign reported on a zoomed
                // scope. updateLabel re-derives the font size and the offset from
                // currentZoom, updateConnector follows the text block.
                reflowAircraftLabels();
                // The whole-minute dots on the predictive vector are sized from
                // currentZoom, so they have to be re-derived on the same wheel
                // step as everything else; before this they kept the size of
                // the previous zoom until the next feed poll.
                refreshAllSpeedVectors();

                // Keep icons, both fix text lines, offsets and halo at a
                // constant screen size while the viewBox changes.
                refreshFixPresentation();
                if (typeof window.updateIncidentMarkers === 'function') {
                    window.updateIncidentMarkers(svg, currentZoom);
                }
                //console.log(currentZoom);
                //console.log('x', viewBox.x, ' y', viewBox.y);
            });

            //fetch boundaries SVG
            fetch(assetUrl('public/assets/boundaries.svg'))
                .then(response => {
                    if (!response.ok) {
                        throw new Error('Failed to load SVG: ' + response.status);
                    }
                    return response.text();
                })
                .then(async boundariesText => {
                    // ATASOFT: same treatment as the coast layer - the airspace
                    // boundaries are drawn in #333333, which on the new land
                    // colour is invisible. Only the paint colour is redirected;
                    // every other style property (display, font-size, the
                    // non-scaling-stroke hairlines) is left exactly as drawn.
                    boundariesText = boundariesText.replace(/#333333/gi, 'var(--map-boundary)');
                    const svg = document.getElementById('map-svg')
                    svg.innerHTML += boundariesText;

                    const boundaries = svg.querySelector('svg');
                    if (!boundaries) throw new Error('No <svg> element found in file');

                    boundaries.setAttribute('id', 'boundaries-svg');
                    // ATASOFT: honour the persisted Airspace Bounds setting the
                    // first time the boundaries layer actually exists.
                    boundaries.style.display = settingsAirspaceBounds ? 'block' : 'none';

                    runOnMapLoad();

                    //add vector layer
                    const vectorLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    vectorLayer.setAttribute('id', 'vector-container');
                    svg.appendChild(vectorLayer);

                    //add fix layer
                    const fixLayer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                    fixLayer.setAttribute('id', 'fix-container');
                    svg.appendChild(fixLayer);

                    // ATASOFT: the persisted Draw Fixes toggle fires during
                    // startup, BEFORE this asynchronously-loaded layer exists.
                    // drawFixes() correctly bails out then, but nothing used
                    // to call it again here - so after a reload the checkbox
                    // stayed ticked while the scope stayed empty until the
                    // controller unticked and reticked it. Now the map finish
                    // line paints the saved state itself.
                    if (settingsDrawFixes) drawFixes();
                })
                .catch(err => {
                    console.error(err);
                    container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
                })
        })
        .catch(err => {
            console.error(err);
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}
// =====================================================================
// ATASOFT: extended runway centerline + ILS approach cone
// ---------------------------------------------------------------------
// Draws, per selected runway, a 15 NM centerline out from the threshold
// (ticks every 1 NM, longer every 5 NM, numbered every 5 NM) and a +/-5 deg
// localizer-style cone. The cone itself is shorter than the centreline: at
// 15 NM it covered most of the approach view and read as a solid slab.
// Runway heading comes from its name (25L -> 250 deg);
// the approach path extends along the reciprocal (arrivals come FROM there).
// Threshold position: RunwayThresholds.js if calibrated, otherwise an
// approximation from the airport center in GroundOffsets (see that file).
// =====================================================================
const RUNWAY_AID_LENGTH_NM = APPROACH_LINE_NM; // 15 NM of published-looking approach line
// Visual localizer funnel. The extended centreline still runs the full 15 NM;
// only the shaded cone is shortened, so the approach picture stays readable.
const RUNWAY_AID_CONE_NM = 8;
const RUNWAY_AID_CONE_HALF_ANGLE_DEG = 5;
const RUNWAY_AID_COLOR = '#33ff99';
const runtimeRunwayThresholds = {}; // set live by calibration mode, before being pasted into RunwayThresholds.js

// ATASOFT: the shared approach-line geometry (see src/approachLine.js).
// Keeping the calibration overlay in the lookup means a threshold clicked in
// Calibration mode moves the cone, the centreline AND the routes at once.
const approachLines = createApproachLines({
    thresholds: RunwayThresholds,
    airports: airportBounds,
    live: () => runtimeRunwayThresholds,
});

// ATASOFT: publish the live calibration results so other modules use the same
// calibrated threshold instead of their own centre-of-field estimate. main.js
// owns the calibration UI, so it publishes and centre.js consumes - centre.js
// cannot import main.js (that would be a circular import).
window.__atasoftRunwayThresholds = () => runtimeRunwayThresholds;

let runwayAidsAirport = null;
let runwayAidsLastScale = null;

// NOTE: the runway's heading is no longer parsed here - a name can only ever
// give a multiple of ten degrees, which is not a published course. The course
// and the threshold now come from src/approachLine.js (the chart's own line).
function getRunwayAidGeometry(icao, rwy) {
    // One source of truth: the chart's own course and threshold (see
    // src/approachLine.js). The cone, the extended centreline, the route
    // builder's final leg and the safety corridor all read this same line, so
    // they sit on top of each other on every airport.
    const line = approachLines.getApproachLine(icao, rwy);
    if (!line) return null;
    return {
        key: line.key,
        tx: line.tx, ty: line.ty,
        dirX: line.dirX, dirY: line.dirY,
        approachHdg: line.outward,
        calibrated: line.verified,
    };
}

function getRunwayAidsLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById('runway-aids-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'runway-aids-layer');
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        // keep aids underneath trails/aircraft
        if (trails && trails.parentNode === svg) svg.insertBefore(layer, trails);
        else svg.appendChild(layer);
    }
    return layer;
}

// world units per screen pixel (so tick/label sizes stay constant on screen).
// The viewBox/client-width ratio is used first: it is the actual scale the
// browser applies to the map, while a stale CTM (or DOM code measuring before
// layout) is exactly what produced oversized runway numbers and chart letters.
function getWorldUnitsPerPixel() {
    const k = mapPixelsPerUnit();
    if (k > 0) return 1 / k;
    return currentZoom || 1;
}

function removeRunwayAid(key) {
    const layer = document.getElementById('runway-aids-layer');
    if (!layer) return;
    layer.querySelectorAll('.runway-aid').forEach(g => {
        if (g.dataset.key === key) g.remove();
    });
}

function drawRunwayAid(icao, rwy) {
    const geo = getRunwayAidGeometry(icao, rwy);
    const layer = getRunwayAidsLayer();
    if (!geo || !layer) return;
    removeRunwayAid(geo.key);

    const NS = 'http://www.w3.org/2000/svg';
    const u = getWorldUnitsPerPixel(); // world units per screen px
    const pxPerNM = NM_TO_UNITS / u;
    const { tx, ty, dirX, dirY } = geo;
    const perpX = -dirY, perpY = dirX;
    const lenUnits = RUNWAY_AID_LENGTH_NM * NM_TO_UNITS;
    const coneUnits = RUNWAY_AID_CONE_NM * NM_TO_UNITS;

    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'runway-aid');
    g.dataset.key = geo.key;

    // v6.1.6: each half of the aid has its own switch (and ATIS auto mode).
    const vis = approachAidsVisible();
    if (!vis.lines && !vis.cones) return;

    // ILS cone (funnel widening away from the threshold)
    const a = RUNWAY_AID_CONE_HALF_ANGLE_DEG * Math.PI / 180;
    const rot = (ang) => {
        const c = Math.cos(ang), s = Math.sin(ang);
        return { x: dirX * c - dirY * s, y: dirX * s + dirY * c };
    };
    const d1 = rot(a), d2 = rot(-a);
    const cone = document.createElementNS(NS, 'polygon');
    cone.setAttribute('points',
        `${tx},${ty} ${tx + d1.x * coneUnits},${ty + d1.y * coneUnits} ${tx + d2.x * coneUnits},${ty + d2.y * coneUnits}`);
    cone.setAttribute('fill', RUNWAY_AID_COLOR);
    cone.setAttribute('fill-opacity', 0.07);
    cone.setAttribute('stroke', RUNWAY_AID_COLOR);
    cone.setAttribute('stroke-opacity', 0.45);
    cone.setAttribute('stroke-width', 0.8);
    cone.setAttribute('vector-effect', 'non-scaling-stroke');
    if (vis.cones) g.appendChild(cone);

    // Extended centerline
    const cl = document.createElementNS(NS, 'line');
    cl.setAttribute('x1', tx); cl.setAttribute('y1', ty);
    cl.setAttribute('x2', tx + dirX * lenUnits); cl.setAttribute('y2', ty + dirY * lenUnits);
    cl.setAttribute('stroke', RUNWAY_AID_COLOR);
    cl.setAttribute('stroke-width', 1);
    cl.setAttribute('stroke-opacity', 0.9);
    cl.setAttribute('vector-effect', 'non-scaling-stroke');
    if (vis.lines) g.appendChild(cl);

    // NM ticks: every 1 NM (only when they'd be >= 6 px apart), longer every 5 NM
    for (let i = 1; i <= RUNWAY_AID_LENGTH_NM; i++) {
        if (!vis.lines) break;
        const major = i % 5 === 0;
        if (!major && pxPerNM < 6) continue;
        const px = tx + dirX * i * NM_TO_UNITS;
        const py = ty + dirY * i * NM_TO_UNITS;
        const half = (major ? 5 : 2.5) * u;
        const tick = document.createElementNS(NS, 'line');
        tick.setAttribute('x1', px - perpX * half); tick.setAttribute('y1', py - perpY * half);
        tick.setAttribute('x2', px + perpX * half); tick.setAttribute('y2', py + perpY * half);
        tick.setAttribute('stroke', RUNWAY_AID_COLOR);
        tick.setAttribute('stroke-width', 1);
        tick.setAttribute('vector-effect', 'non-scaling-stroke');
        g.appendChild(tick);

        if (major) {
            const t = document.createElementNS(NS, 'text');
            t.setAttribute('x', px + perpX * 9 * u);
            t.setAttribute('y', py + perpY * 9 * u + 3 * u);
            t.setAttribute('text-anchor', 'middle');
            t.setAttribute('fill', RUNWAY_AID_COLOR);
            t.setAttribute('font-size', 9 * u);
            t.textContent = `${i}`;
            g.appendChild(t);
        }
    }

    // Runway label at the outer end (with "~" when the threshold is only approximate)
    const lbl = document.createElementNS(NS, 'text');
    lbl.setAttribute('x', tx + dirX * lenUnits + dirX * 10 * u);
    lbl.setAttribute('y', ty + dirY * lenUnits + dirY * 10 * u);
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('fill', RUNWAY_AID_COLOR);
    lbl.setAttribute('font-size', 10 * u);
    lbl.setAttribute('font-weight', 'bold');
    lbl.textContent = `${geo.calibrated ? '' : '~'}RWY ${String(rwy).toUpperCase()}`;
    if (vis.lines || vis.cones) g.appendChild(lbl);

    // The outer label sits 15 NM from the threshold and is often outside the
    // viewport. Put the same designator on the cone itself, so a controller
    // who turns the centreline off still sees which runway the cone belongs to.
    if (vis.cones) {
        const coneLbl = document.createElementNS(NS, 'text');
        coneLbl.setAttribute('x', tx + dirX * RUNWAY_AID_CONE_NM * 0.75 * NM_TO_UNITS + perpX * 12 * u);
        coneLbl.setAttribute('y', ty + dirY * RUNWAY_AID_CONE_NM * 0.75 * NM_TO_UNITS + perpY * 12 * u);
        coneLbl.setAttribute('text-anchor', 'middle');
        coneLbl.setAttribute('fill', RUNWAY_AID_COLOR);
        coneLbl.setAttribute('font-size', 10 * u);
        coneLbl.setAttribute('font-weight', 'bold');
        coneLbl.setAttribute('paint-order', 'stroke');
        coneLbl.setAttribute('stroke', '#04120c');
        coneLbl.setAttribute('stroke-width', 3 * u);
        coneLbl.setAttribute('stroke-linejoin', 'round');
        coneLbl.textContent = `${geo.calibrated ? '' : '~'}RWY ${String(rwy).toUpperCase()}`;
        g.appendChild(coneLbl);
    }

    layer.appendChild(g);
}

function redrawAllRunwayAids() {
    if (!runwayAidsAirport) return;
    runwayAidsEnabled.forEach(key => {
        const idx = key.indexOf('-');
        drawRunwayAid(key.slice(0, idx), key.slice(idx + 1));
    });
}

// ATASOFT v6.1.3: every runway designator, at every threshold, on every field.
// This is deliberately independent of the Approach Selector and of the runway
// aid checkboxes: a controller looking at the scope should not have to select a
// field or tick anything to know which runway is which. The numbers are painted
// just inside the threshold, rotated to the runway's inbound course, and kept
// at a constant screen size so they read at any zoom.
function runwayNumberDesignator(rwy) {
    const raw = String(rwy || '').trim().toUpperCase();
    const m = raw.match(/^(\d{1,2})([LCR]?)$/);
    if (!m) return raw;
    return `${m[1].padStart(2, '0')}${m[2]}`;
}

function getRunwayNumbersLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = document.getElementById(RUNWAY_NUMBER_LAYER_ID);
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', RUNWAY_NUMBER_LAYER_ID);
        layer.setAttribute('pointer-events', 'none');
        const trails = document.getElementById('trails-layer');
        const runwayAids = document.getElementById('runway-aids-layer');
        const before = runwayAids || trails;
        if (before && before.parentNode === svg) svg.insertBefore(layer, before);
        else svg.appendChild(layer);
    }
    return layer;
}

// Chart loading and the GROUND toggle both change whether the pavement is
// visible; coalesce their redraws into the next frame instead of rebuilding
// the label layer once per chart during the initial stagger.
let runwayNumbersRedrawQueued = false;
function scheduleRunwayNumberRedraw() {
    if (runwayNumbersRedrawQueued) return;
    runwayNumbersRedrawQueued = true;
    const run = () => {
        runwayNumbersRedrawQueued = false;
        drawAllRunwayNumbers();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else run();
}

function drawAllRunwayNumbers() {
    const layer = getRunwayNumbersLayer();
    if (!layer) return;
    // A not-yet-laid-out scope has no honest screen scale. Drawing with the
    // currentZoom fallback here is exactly how a fresh load produced giant
    // numbers before the first resize; wait for a measurable viewBox instead.
    const svg = document.getElementById('map-svg');
    const width = svg && svg.getBoundingClientRect ? svg.getBoundingClientRect().width : 0;
    if (!(width > 0)) return;
    const u = getWorldUnitsPerPixel();
    if (!Number.isFinite(u) || u <= 0) return;
    layer.textContent = '';

    // Runtime calibration values override the generated thresholds exactly as
    // they do for the approach line / ILS cone.
    const thresholds = Object.assign({}, RunwayThresholds, runtimeRunwayThresholds);
    for (const [key, threshold] of Object.entries(thresholds)) {
        if (!threshold) continue;
        const x0 = Number(threshold.x);
        const y0 = Number(threshold.y);
        const hdg = Number(threshold.hdg);
        if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(hdg)) continue;
        const parts = key.split('-');
        const rwy = parts.length > 1 ? parts.slice(1).join('-') : key;
        // Only label pavement that is actually on screen at a readable size.
        // This keeps the numbers in the wide view from screenshot 1 without
        // turning a full-map view into a wall of labels from every field.
        const icao = String(parts[0] || '').toUpperCase();
        const chart = groundChartElements.get(icao);
        const chartWidth = chart && typeof chart.getBoundingClientRect === 'function'
            ? chart.getBoundingClientRect().width
            : 0;
        if (!(chartWidth >= RUNWAY_NUMBER_MIN_CHART_PX)) continue;

        const rad = hdg * Math.PI / 180;
        const inwardX = Math.sin(rad);
        const inwardY = -Math.cos(rad);
        const x = x0 + inwardX * RUNWAY_NUMBER_INSET_PX * u;
        const y = y0 + inwardY * RUNWAY_NUMBER_INSET_PX * u;

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'runway-number');
        text.dataset.runway = key;
        text.setAttribute('x', x.toFixed(2));
        text.setAttribute('y', y.toFixed(2));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'middle');
        // ATASOFT: keep the designator parallel to the runway but never
        // upside down. hdg - 90 is the baseline angle; the reciprocal
        // threshold lands at 160-200 degrees, which SVG would paint as an
        // inverted "25L" / "07R". Folding that angle back into [-90, 90]
        // keeps the text on the same centreline and readable from either end.
        let labelAngle = hdg - 90;
        if (labelAngle > 90) labelAngle -= 180;
        else if (labelAngle < -90) labelAngle += 180;
        text.setAttribute('transform', `rotate(${labelAngle.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})`);
        text.setAttribute('font-size', `${(RUNWAY_NUMBER_PX * u).toFixed(2)}px`);
        text.setAttribute('font-weight', '600');
        text.setAttribute('font-family', 'var(--font-data), ui-monospace, monospace');
        text.setAttribute('letter-spacing', `${(0.4 * u).toFixed(2)}px`);
        text.setAttribute('fill', '#e4ebf5');
        text.setAttribute('stroke', '#04070f');
        text.setAttribute('stroke-width', `${(RUNWAY_NUMBER_HALO_PX * u).toFixed(2)}px`);
        text.setAttribute('stroke-linejoin', 'round');
        text.setAttribute('paint-order', 'stroke fill');
        text.textContent = runwayNumberDesignator(rwy);
        layer.appendChild(text);
    }
}

let runwayNumbersLastScale = 0;
function watchRunwayNumberZoom() {
    const svg = document.getElementById('map-svg');
    if (!svg || svg.dataset.runwayNumberWatch) return;
    svg.dataset.runwayNumberWatch = '1';

    const redraw = () => {
        const next = getWorldUnitsPerPixel();
        if (!Number.isFinite(next) || next <= 0) return;
        if (runwayNumbersLastScale && Math.abs(next - runwayNumbersLastScale) / runwayNumbersLastScale < 0.02) return;
        runwayNumbersLastScale = next;
        drawAllRunwayNumbers();
    };

    let queued = false;
    new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            redraw();
        });
    }).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
    window.addEventListener('resize', redraw);
    redraw();
}

// ATASOFT: redraw the approach/centerline overlays on window resize so they
// never keep a stale on-screen scale (part of the "radar lines not fully
// drawn" report - after a resize the scale changes but the aids kept their
// old tick/label sizes until the next zoom).
window.addEventListener('resize', () => {
    if (runwayAidsEnabled.size) redrawAllRunwayAids();
});

// Ticks/labels are sized in screen pixels, so they must be redrawn when the
// map zoom changes (panning alone doesn't change the scale).
function watchRunwayAidZoom() {
    const svg = document.getElementById('map-svg');
    if (!svg || svg.dataset.runwayAidWatch) return;
    svg.dataset.runwayAidWatch = '1';
    let queued = false;
    new MutationObserver(() => {
        if (queued || runwayAidsEnabled.size === 0) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            const scale = getWorldUnitsPerPixel();
            if (runwayAidsLastScale && Math.abs(scale - runwayAidsLastScale) / runwayAidsLastScale < 0.02) return;
            runwayAidsLastScale = scale;
            redrawAllRunwayAids();
        });
    }).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
}

function renderRunwayAidToggles(icao) {
    const container = document.getElementById('centerline-toggles');
    if (!container) return;

    // Switching airports clears the previous airport's aids (same as approach charts)
    if (runwayAidsAirport !== icao) {
        runwayAidsEnabled.clear();
        runwayAidsAuto.clear();
        runwayAidsManual.clear();
        atisApproachDismissed.clear();
        lastAtisApproach = { field: '', arrival: [], departure: [], cue: null };
        const layer = document.getElementById('runway-aids-layer');
        if (layer) layer.innerHTML = '';
        runwayAidsAirport = icao;
        refreshAtisApproachStatus();
    }

    container.innerHTML = '';
    const runways = (airportInfo[icao] && airportInfo[icao].runways) || [];
    runways.forEach(rwy => {
        const key = `${icao}-${String(rwy).toUpperCase()}`;
        const label = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = runwayAidsEnabled.has(key);
        cb.addEventListener('change', e => {
            if (e.target.checked) {
                // An explicit tick outranks the ATIS: the aids are drawn even
                // when the report carries a visual/VFR cue.
                runwayAidsManual.add(key);
                runwayAidsAuto.delete(key);
                atisApproachDismissed.delete(key);
                atisApproachAllowed = true;
                runwayAidsEnabled.add(key);
                runwayAidsLastScale = getWorldUnitsPerPixel();
                drawRunwayAid(icao, rwy);
            } else {
                runwayAidsManual.delete(key);
                runwayAidsAuto.delete(key);
                atisApproachDismissed.add(key);
                runwayAidsEnabled.delete(key);
                removeRunwayAid(key);
            }
            refreshAtisApproachStatus();
        });
        label.appendChild(cb);
        label.append(` RWY ${rwy}${runwayAidsAuto.has(key) ? ' · ATIS' : ''}`);
        container.appendChild(label);
        container.appendChild(document.createElement('br'));
    });
    watchRunwayAidZoom();
}

// Calibration mode: click the map on a runway threshold to log a ready-to-paste
// RunwayThresholds.js line (also applied live so the result is visible at once).
function initRunwayAidCalibration() {
    const svg = document.getElementById('map-svg');
    const cb = document.getElementById('runway-aid-calibration');
    if (!svg || !cb) return;
    cb.addEventListener('change', () => { runwayAidsCalibrationMode = cb.checked; });

    let downPos = null;
    svg.addEventListener('mousedown', e => { downPos = { x: e.clientX, y: e.clientY }; });
    svg.addEventListener('click', e => {
        if (!runwayAidsCalibrationMode) return;
        // ignore the click that ends a pan/drag
        if (downPos && Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 4) return;

        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        const x = Math.round(p.x * 10) / 10, y = Math.round(p.y * 10) / 10;

        const firstOn = Array.from(runwayAidsEnabled)[0] || `${runwayAidsAirport || airportSelector.value}-`;
        const key = (prompt(`Threshold key for x=${x}, y=${y}  (format ICAO-RWY, e.g. IRFD-25L):`, firstOn) || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{3,5}-\d{1,2}[LCR]?$/.test(key)) return;

        runtimeRunwayThresholds[key] = { x, y };
        // The calibration changes a threshold used by the approach line AND the
        // painted runway designator; redraw the latter immediately.
        drawAllRunwayNumbers();
        const line = `"${key}": { x: ${x}, y: ${y} },`;
        console.log('[ATASOFT] RunwayThresholds.js entry:\n' + line);
        try { navigator.clipboard && navigator.clipboard.writeText(line); } catch (_) {}
        if (runwayAidsEnabled.has(key)) {
            const idx = key.indexOf('-');
            drawRunwayAid(key.slice(0, idx), key.slice(idx + 1));
        }
    });
}

// Settings wiring for the predictive speed vector + runway aids.
function initAtasoftRadarAids() {
    const fplLabelToggle = document.getElementById('fpl-callsign-on-radar-toggle');
    if (fplLabelToggle) {
        fplLabelToggle.checked = showFplCallsignOnRadar;
        fplLabelToggle.addEventListener('change', () => {
            showFplCallsignOnRadar = fplLabelToggle.checked;
            try { localStorage.setItem('atasoft_fpl_callsign_on_radar', String(showFplCallsignOnRadar)); } catch (_) {}
            refreshAllLabels(); // instant, no delay - don't wait for the next poll
        });
    }

    const svToggle = document.getElementById('speed-vector-toggle');
    const svMinutes = document.getElementById('speed-vector-minutes');
    if (svToggle) {
        svToggle.checked = speedVectorEnabled;
        svToggle.addEventListener('change', () => {
            speedVectorEnabled = svToggle.checked;
            try { localStorage.setItem('atasoft_speed_vector_enabled', String(speedVectorEnabled)); } catch (_) {}
            refreshAllSpeedVectors();
        });
    }
    if (svMinutes) {
        svMinutes.value = String(speedVectorMinutes);
        svMinutes.addEventListener('change', () => {
            const v = parseInt(svMinutes.value, 10);
            if (v >= 1 && v <= 3) speedVectorMinutes = v;
            try { localStorage.setItem('atasoft_speed_vector_minutes', String(speedVectorMinutes)); } catch (_) {}
            refreshAllSpeedVectors();
        });
    }

    // ATASOFT: flight trails are now an explicit aid (off / last minute / full
    // flight) instead of permanent paint. Changing the mode drops the trails
    // already drawn, so the scope shows the chosen mode at once.
    const trailSelect = document.getElementById('trail-mode');
    if (trailSelect) {
        trailSelect.value = trailMode;
        trailSelect.addEventListener('change', () => {
            const mode = trailSelect.value;
            trailMode = (mode === 'short' || mode === 'full') ? mode : 'off';
            try { localStorage.setItem('atasoft_trail_mode', trailMode); } catch (_) {}
            clearAllTrails();
            updateAircraftLayer(aircraftData);
        });
    }

    // ATASOFT: "Only Selected Trail" - keep a track only for the aircraft whose
    // panel is open, so a sector full of departures stops looking like a web.
    // v6.1.6: approach centerline / ILS cone switches. Both default on; the
    // ATIS auto switch decides whether the current report may hide or show them.
    const approachLinesToggle = document.getElementById('approach-lines-toggle');
    if (approachLinesToggle) {
        approachLinesToggle.checked = approachLinesEnabled;
        approachLinesToggle.addEventListener('change', () => {
            approachLinesEnabled = approachLinesToggle.checked;
            try { localStorage.setItem('atasoft_approach_lines_enabled', String(approachLinesEnabled)); } catch (_) {}
            redrawAllRunwayAids();
        });
    }
    const ilsConesToggle = document.getElementById('ils-cones-toggle');
    if (ilsConesToggle) {
        ilsConesToggle.checked = ilsConesEnabled;
        ilsConesToggle.addEventListener('change', () => {
            ilsConesEnabled = ilsConesToggle.checked;
            try { localStorage.setItem('atasoft_ils_cones_enabled', String(ilsConesEnabled)); } catch (_) {}
            redrawAllRunwayAids();
        });
    }
    const atisApproachToggle = document.getElementById('atis-approach-auto-toggle');
    if (atisApproachToggle) {
        atisApproachToggle.checked = approachAtisAuto;
        atisApproachToggle.addEventListener('change', () => {
            approachAtisAuto = atisApproachToggle.checked;
            try { localStorage.setItem('atasoft_approach_atis_auto', String(approachAtisAuto)); } catch (_) {}
            atisApproachAllowed = true;
            if (!approachAtisAuto) {
                // The current ticks stay on the scope; they simply stop being
                // driven by the report from now on.
                runwayAidsAuto.clear();
            } else {
                // Read the report at once instead of waiting for the next poll.
                const icao = String(airportSelector.value || '').toUpperCase();
                if (/^[A-Z]{4}$/.test(icao)) atisLetter(icao);
            }
            refreshAtisApproachStatus();
            redrawAllRunwayAids();
            renderRunwayAidToggles(airportSelector.value);
        });
    }

    const trailSelectedToggle = document.getElementById('trail-selected-only');
    if (trailSelectedToggle) {
        trailSelectedToggle.checked = trailSelectedOnly;
        trailSelectedToggle.addEventListener('change', () => {
            trailSelectedOnly = trailSelectedToggle.checked;
            try { localStorage.setItem('atasoft_trail_selected_only', String(trailSelectedOnly)); } catch (_) {}
            // Switching the aid on or off starts from a clean scope; in
            // selected-only mode the selected aircraft's track is seeded again
            // by the next data cycle.
            clearAllTrails();
            updateAircraftLayer(aircraftData);
        });
    }
    // ATASOFT: scope alerts (ATIS change chime, CTR airspace in/out chime and
    // marks). Both are only audible while the online ATC list reports a
    // position for "My ATC24 Name", so leaving them on by default is quiet for
    // anyone who is not controlling.
    const scopeToastsToggle = document.getElementById('scope-toasts-toggle');
    if (scopeToastsToggle) {
        scopeToastsToggle.checked = scopeAlertSettings.toasts;
        scopeToastsToggle.addEventListener('change', () => {
            scopeAlertSettings.toasts = scopeToastsToggle.checked;
            saveScopeAlertSettings(scopeAlertSettings);
        });
    }

    const scopeAtisToggle = document.getElementById('scope-atis-chime');
    if (scopeAtisToggle) {
        scopeAtisToggle.checked = scopeAlertSettings.atisChime;
        scopeAtisToggle.addEventListener('change', () => {
            scopeAlertSettings.atisChime = scopeAtisToggle.checked;
            saveScopeAlertSettings(scopeAlertSettings);
        });
    }

    const scopeAirspaceToggle = document.getElementById('scope-airspace-chime');
    if (scopeAirspaceToggle) {
        scopeAirspaceToggle.checked = scopeAlertSettings.airspaceChime;
        scopeAirspaceToggle.addEventListener('change', () => {
            scopeAlertSettings.airspaceChime = scopeAirspaceToggle.checked;
            saveScopeAlertSettings(scopeAlertSettings);
            // Re-arm quietly: switching the feature on must not sound for the
            // traffic that is already inside the airspace.
            scopeAirspaceWatcher.setActive(false);
            renderScopeMarks(aircraftData);
        });
    }

    // ATASOFT: Settings -> My Position. "Auto" leaves the online ATC list in
    // charge; anything else scopes the alerts to this controller for the airport
    // that is open, which is what makes a name the list does not carry yet
    // audible instead of silently dead (see resolveScopePositions).
    const scopePositionSelect = document.getElementById('scope-position');
    if (scopePositionSelect) {
        scopePositionSelect.value = scopeAlertSettings.atcPosition || '';
        scopePositionSelect.addEventListener('change', () => {
            const next = String(scopePositionSelect.value || '').toUpperCase();
            scopeAlertSettings.atcPosition = SCOPE_MANUAL_POSITIONS.includes(next) ? next : '';
            scopePositionSelect.value = scopeAlertSettings.atcPosition;
            saveScopeAlertSettings(scopeAlertSettings);
            // Re-arm quietly: changing position must not sound for the traffic
            // that is already inside the sector.
            scopeAirspaceWatcher.setActive(false);
            renderScopeMarks(aircraftData);
            // A new position deserves its explanatory card again, even for a
            // name+field that was already explained once.
            scopeNoPositionNotices.clear();
        });
    }

    const scopeRadiusInput = document.getElementById('scope-airspace-radius');
    if (scopeRadiusInput) {
        scopeRadiusInput.value = String(scopeAlertSettings.radiusNM);
        scopeRadiusInput.addEventListener('change', () => {
            const value = parseInt(scopeRadiusInput.value, 10);
            scopeAlertSettings.radiusNM = Number.isFinite(value)
                ? Math.min(200, Math.max(5, value))
                : SCOPE_ALERT_DEFAULT_RADIUS_NM;
            scopeRadiusInput.value = String(scopeAlertSettings.radiusNM);
            saveScopeAlertSettings(scopeAlertSettings);
            scopeAirspaceWatcher.setActive(false);
        });
    }

    initRunwayAidCalibration();
    renderRunwayAidToggles(airportSelector.value);

    const routePreviewToggle = document.getElementById('route-preview-toggle');
    if (routePreviewToggle) {
        routePreviewToggle.checked = routePreviewEnabled;
        routePreviewToggle.addEventListener('change', () => {
            routePreviewEnabled = routePreviewToggle.checked;
            try { localStorage.setItem('atasoft_route_preview', String(routePreviewEnabled)); } catch (_) {}
            // Off clears the layer at once instead of leaving the last lines
            // on the scope until the next poll; on re-enables on the next
            // poll like every other layer.
            if (!routePreviewEnabled) {
                const layer = document.getElementById('route-preview-layer');
                if (layer) layer.innerHTML = '';
            }
        });
    }

    const windToggle = document.getElementById('wind-arrow-toggle');
    if (windToggle) {
        windToggle.checked = windArrowEnabled;
        windToggle.addEventListener('change', () => {
            windArrowEnabled = windToggle.checked;
            try { localStorage.setItem('atasoft_wind_arrow_enabled', String(windArrowEnabled)); } catch (_) {}
            setWinds();
        });
    }

    setupScratchpad();
    initFlightStripsPanel();
    initCentreModule();
    // ATASOFT: shared flight board + published ATIS panel. The board is what
    // makes a level/squawk typed on one radar show up on another; the ATIS
    // panel is read-only upstream data (atis-list.php) with a USE button that
    // loads the published runways/QNH into the generator below.
    if (!ATASOFT_GUEST) initFlightBoard();
    onFlightBoardChange(() => {
        applyFlightBoardToTables();
        syncFlightOpsCard();
    });
    // ATASOFT: a level/squawk only reaches the shared board on `change`, i.e.
    // when the cell is left. A controller who types a value and then switches
    // away or closes the tab would never leave the cell, so the last edited
    // cell is committed (and flushed) on the way out - still never per
    // keystroke while they are typing.
    const commitFocusedOpsInput = () => {
        const el = document.activeElement;
        if (!el || !el.name || !OPS_FIELD_BY_COLUMN[el.name] || !el.closest) return;
        const row = el.closest('tr');
        if (!row || !row.dataset || !row.dataset.flightKey) return;
        commitRowOpsField(row, el.name, el.type === 'checkbox' ? el.checked : el.value);
        flushFlightBoard();
    };
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') commitFocusedOpsInput();
    });
    window.addEventListener('pagehide', commitFocusedOpsInput);
    if (!ATASOFT_GUEST) {
        initAtisPanel({
            getStations: () => currentStations,
            onApply: applyPublishedAtisToGenerator,
        });
    }
    applyPersistedSettings();
}

// ATASOFT: push the values loaded from localStorage back into the Settings
// inputs and apply them (firing the same listeners the user would), so the
// UI reflects saved state on load instead of the hard-coded HTML defaults.
function applyPersistedSettings() {
    const setAndFire = (el, value) => {
        if (!el) return;
        el.value = String(value);
        el.dispatchEvent(new Event('change'));
    };
    setAndFire(fontSizeInput, labelFontSize * 10);
    setAndFire(fontSizeInputGround, groundLabelFontSize * 10);
    setAndFire(fixFontSizeInput, fixFontSize * 10);
    setAndFire(fixSizeInput, fixSize * 10);
    setAndFire(groundNmInput, labelGroundShowNm);
    const fixColor = document.getElementById('fix-color-mode');
    if (fixColor) {
        fixColor.value = fixColorMode;
        fixColor.dispatchEvent(new Event('change'));
    }
    const fixLabels = document.getElementById('fix-labels-toggle');
    if (fixLabels) {
        fixLabels.checked = fixShowLabels;
        fixLabels.dispatchEvent(new Event('change'));
    }
    const fixTypes = document.getElementById('fix-type-labels-toggle');
    if (fixTypes) {
        fixTypes.checked = fixShowTypes;
        fixTypes.dispatchEvent(new Event('change'));
    }

    if (airspaceBoundsCheck) {
        airspaceBoundsCheck.checked = settingsAirspaceBounds;
        airspaceBoundsCheck.dispatchEvent(new Event('change'));
    }
    const minTool = document.getElementById('min-tool');
    if (minTool) {
        minTool.checked = settingsMinToolbar;
        minTool.dispatchEvent(new Event('click'));
    }
    const fixBtn = document.getElementById('fix-button');
    if (fixBtn) {
        fixBtn.checked = settingsDrawFixes;
        fixBtn.dispatchEvent(new Event('click'));
    }
    // ATASOFT: bring the helper toggle back to the stored preference (it is a
    // no-op when the setting is off, which is the default).
    if (sentenceHelperToggle) {
        sentenceHelperToggle.checked = isSentenceHelperEnabled();
        sentenceHelperToggle.dispatchEvent(new Event('change'));
    }
}

// ATASOFT: writes keystrokes into scratchpadNotes for whichever aircraft the
// panel is currently showing (scratchInput.dataset.forId, kept in sync by
// updateOverlay), and repaints just that one label immediately - no reason
// to wait for the next poll cycle for something the controller just typed.
function setupScratchpad() {
    const input = document.getElementById('scratchpad-input');
    if (!input) return;
    input.addEventListener('input', () => {
        const id = input.dataset.forId;
        if (!id) return;
        const value = input.value.toUpperCase();
        if (value) scratchpadNotes.set(id, value);
        else scratchpadNotes.delete(id);

        const group = aircraftElements[id];
        const ac = aircraftData[id];
        if (group && ac) updateLabel(group, ac, id);
    });
}

function loadApproachSVG(path, file, requestSeq = approachListRequestSeq) {
    fetch(assetUrl(`public/assets/maps/${path}/${file}`))
        .then(response => {
            if (!response.ok) throw new Error('Failed to load SVG: ' + response.status);
            return response.text();
        })
        .then(svgText => {
            // A response from a field the controller has already switched away
            // from must not append its chart to the new field's scope.
            if (requestSeq !== approachListRequestSeq) return;
            const temp = document.createElement('div');
            temp.innerHTML = svgText.trim();

            const importedSVG = temp.querySelector('svg');
            if (!importedSVG) throw new Error('No <svg> found in file');

            const svgId = 'approach-' + file.replace(/[^A-Za-z0-9_-]+/g, '_');
            // loadApproachList() may be called again when the same field is
            // reopened; never stack a second copy of the same published chart.
            if (document.getElementById(svgId)) return;
            // (9.1.0) Original plates keep their published SVG page/viewBox.
            const isTaxiways = /^TAXIWAYS\.svg$/i.test(file);
            importedSVG.id = svgId;
            importedSVG.classList.add('approach-path');
            importedSVG.style.pointerEvents = 'none';

            const svgContainer = document.getElementById('map-svg');
            if (!svgContainer) throw new Error('No map layer to draw the chart on');
            // ATASOFT: a TAXIWAYS overlay belongs to the ground drawing, not to
            // the approach drawing; use its placement kind so a future measured
            // offset cannot move it with the runway charts.
            const shift = chartOffsetTransform(path, isTaxiways ? 'ground' : 'approach');
            if (shift) {
                const wrap = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                wrap.setAttribute('class', 'chart-offset');
                wrap.dataset.icao = path;
                wrap.setAttribute('transform', shift);
                wrap.appendChild(importedSVG);
                svgContainer.appendChild(wrap);
            } else {
                svgContainer.appendChild(importedSVG);
            }

            // ATASOFT v6.1.3: approach and runway charts used to be appended
            // raw. The published artwork is black-on-white, so on this dark map
            // it was a nearly invisible tangle. Apply the same map treatment
            // as GROUND.svg AFTER the chart is connected, so its lettering can
            // be measured against the real scope scale. The taxiway overlay and
            // the 4 NM centreline get their own high-contrast pass.
            applyChartMapStyle(importedSVG);
            if (isTaxiways) applyTaxiwayChartStyle(importedSVG);
            else applyApproachChartStyle(importedSVG);
            setActiveChartSvg(importedSVG, isTaxiways
                ? { minPx: TAXIWAY_LABEL_MIN_PX, maxPx: TAXIWAY_LABEL_MAX_PX }
                : {});
        })
        .catch(err => {
            console.error(err);
            const container = document.getElementById('map-svg');
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}

function removeApproachSVG(file) {
    const svgId = 'approach-' + file.replace(/[^A-Za-z0-9_-]+/g, '_');
    const elem = document.getElementById(svgId);
    if (!elem) return;
    // the chart may be wrapped in its airport's correction group - drop that too
    const wrap = elem.closest('g.chart-offset');
    (wrap || elem).remove();
}

/*fetch rings SVG **currently disabled
fetch('public/assets/rings.svg')
    .then(response => {
        if (!response.ok) {
            throw new Error('Failed to load SVG: ' + response.status);
        }
        return response.text();
    })
    .then(async ringsText => {
        const svg = document.getElementById('boundaries-svg')
        svg.innerHTML += ringsText;

        const rings = svg.querySelector('svg');
        if (!rings) throw new Error('No <svg> element found in file');

        rings.setAttribute('id', 'rings-svg');

        const inner = document.createElementNS("http://www.w3.org/2000/svg", "g");
        inner.setAttribute("transform", "translate(0, 100)"); // <-- Your offset here
        while (rings.firstChild) {
            inner.appendChild(rings.firstChild);
        }
        rings.appendChild(inner);

        svg.appendChild(rings); // Append to the main map SVG

    })
    .catch(err => {
        console.error(err);
        container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
    }); */

// ATASOFT: search an aircraft by callsign (e.g. "Byanair" or "Byanair-123")
// and jump straight to it - selects it, opens its info panel, and starts
// following it on the map, same as clicking it directly.
(function setupCallsignSearch() {
    const input = document.getElementById('callsign-search');
    const btn = document.getElementById('callsign-search-btn');
    if (!input || !btn) return;

    function runSearch() {
        const query = input.value.trim().toLowerCase();
        if (!query) return;

        let matchId = null;
        const cleanQueryEarly = query.replace(/[^a-z0-9]/g, '');

        // 1st priority: the callsign filed in the flight plan. Some pilots file
        // their own (FPL callsign Delta-39W on a plane whose radar key is
        // Delta-3454), so "39W", "delta-39w" and "Delta39w" must all find it.
        // Exact match on the whole callsign (with or without the carrier), or
        // on its flight-number part. If several planes match, the newest plan wins.
        if (cleanQueryEarly.length >= 2) {
            let bestFiledAt = -1;
            for (const id of Object.keys(aircraftData)) {
                const fp = aircraftData[id].flightPlan;
                const fplCallsign = fp && typeof fp.callsign === 'string' ? fp.callsign.trim() : '';
                if (!fplCallsign) continue;

                // carrier + flight part, with or without a separator (Delta-39W / Delta39W)
                const fplSplit = fplCallsign.match(/^([A-Za-z]+)[\s_-]*(.*)$/);
                const fplCarrier = fplSplit ? fplSplit[1] : fplCallsign;
                const fplNumber = fplSplit ? fplSplit[2] : '';
                const cleanFpl = fplCallsign.toLowerCase().replace(/[^a-z0-9]/g, '');
                const radioName = (callsignMap.get(fplCarrier) || fplCarrier || '').toLowerCase();
                const icao = (getAirlineIcao(fplCallsign, aircraftData[id]) || '').toLowerCase();
                const candidates = [
                    cleanFpl,
                    (radioName + fplNumber).toLowerCase().replace(/[^a-z0-9]/g, ''),
                    (icao + fplNumber).toLowerCase().replace(/[^a-z0-9]/g, ''),
                    fplNumber.toLowerCase().replace(/[^a-z0-9]/g, '')
                ];
                if (!candidates.includes(cleanQueryEarly)) continue;

                const filedAt = Number(fp.filedAt) || 0;
                if (filedAt > bestFiledAt) {
                    bestFiledAt = filedAt;
                    matchId = id;
                }
            }
        }

        // ATASOFT v6.1.9: a controller may not know the callsign. Search the
        // fields the scope already has: pilot name, departure/arrival airport
        // (ICAO or published name) and aircraft type. Aircraft without a filed
        // FPL are included because this reads the live feed row, not the plan.
        const cleanAny = query.replace(/[^a-z0-9]/g, '');
        if (!matchId && cleanAny.length >= 2) {
            let bestScore = 0;
            for (const id of Object.keys(aircraftData)) {
                const info = aircraftData[id] || {};
                const fp = info.flightPlan || {};
                const pilot = String(fp.robloxName || info.playerName || '')
                    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
                const dep = String(fp.departing || '').trim().toUpperCase();
                const arr = String(fp.arriving || '').trim().toUpperCase();
                const airports = [dep, arr, airportNameOf(dep), airportNameOf(arr)]
                    .map((value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, ''))
                    .filter(Boolean);
                // ATASOFT v6.1.9: include the resolved ICAO code, so a search
                // for "B738" finds an aircraft whose feed only says "Boeing 737".
                const resolvedType = acftTypeMap.get(info.aircraftType) || acftTypeMap.get(fp.aircraft) || '';
                const types = [info.aircraftType, info.type, fp.aircraft, resolvedType]
                    .map((value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, ''))
                    .filter(Boolean);
                const cleanPilot = pilot.replace(/[^a-z0-9]/g, '');
                let score = 0;
                if (cleanPilot && cleanPilot === cleanAny) score = 5;
                else if (cleanPilot && cleanPilot.includes(cleanAny)) score = 4;
                else if (airports.some((value) => value === cleanAny)) score = 3;
                else if (airports.some((value) => value.includes(cleanAny))) score = 2;
                else if (types.some((value) => value === cleanAny)) score = 2;
                else if (types.some((value) => value.includes(cleanAny))) score = 1;
                if (score > bestScore) {
                    bestScore = score;
                    matchId = id;
                }
            }
        }

        const queryDigits = query.replace(/\D/g, '');
        const targetDigits = queryDigits.length >= 3 ? queryDigits.slice(-4) : (queryDigits.length > 0 ? queryDigits : null);

        for (const id of (matchId ? [] : Object.keys(aircraftData))) {
            const callsignParts = id.split('-');
            const carrier = callsignParts[0];
            const number = callsignParts[1] || '';
            const idDigits = (number || id).replace(/\D/g, '');

            // 1. If query has digits, match last 4 digits (e.g. THY-1234, Turkish1234, 1234)
            if (targetDigits && idDigits) {
                if (idDigits.slice(-4) === targetDigits || idDigits.endsWith(queryDigits)) {
                    matchId = id;
                    break;
                }
            }

            // 2. Direct text / ICAO / radio name matching
            const radioName = (callsignMap.get(carrier) || carrier || '').toLowerCase();
            const icao = (getAirlineIcao(id, aircraftData[id]) || '').toLowerCase();
            const cleanQuery = query.replace(/[^a-z0-9]/g, '');
            const cleanId = id.toLowerCase().replace(/[^a-z0-9]/g, '');
            const cleanRadio = (radioName + number).toLowerCase().replace(/[^a-z0-9]/g, '');
            const cleanIcao = (icao + number).toLowerCase().replace(/[^a-z0-9]/g, '');

            if (cleanId.includes(cleanQuery) || cleanRadio.includes(cleanQuery) || cleanIcao.includes(cleanQuery)) {
                matchId = id;
                break;
            }
        }

        if (matchId) {
            selectAircraftById(matchId);
            input.style.borderColor = '';
        } else {
            // brief visual "not found" cue instead of a blocking alert()
            input.style.borderColor = 'var(--danger)';
            setTimeout(() => { input.style.borderColor = ''; }, 900);
        }
    }

    btn.addEventListener('click', runSearch);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') runSearch();
    });
})();

// ATASOFT: "All Airports" ground/approach overview. Deliberately built as a
// fully separate, self-contained screen using plain <img> tags (the browser
// renders a standalone SVG file as an image on its own, respecting that
// file's own viewBox) instead of hooking into loadGroundChartSVG/
// addAirportChart - those two are tightly wired to a single shared
// `airportSelector.value` (ATIS text, runway assignment, departures/
// arrivals filtering all key off it), so reusing them for 20 airports at
// once risked breaking that working single-airport flow. This overview
// never touches any of it.
(function setupAllAirportsOverview() {
    const openBtn = document.getElementById('all-airports-button');
    const overlay = document.getElementById('all-airports-overlay');
    const closeBtn = document.getElementById('all-airports-close');
    const grid = document.getElementById('all-airports-grid');
    const lightbox = document.getElementById('all-airports-lightbox');
    const lightboxImg = document.getElementById('all-airports-lightbox-img');
    const lightboxTitle = document.getElementById('all-airports-lightbox-title');
    const lightboxClose = document.getElementById('all-airports-lightbox-close');
    if (!openBtn || !overlay || !grid) return;

    let built = false;

    // ATASOFT: a GROUND.svg is a piece of the world map, not a picture of one
    // airport: its geometry sits at world coordinates (e.g. -111,172) while the
    // file's own viewBox is still "0 0 963 920". Rendered straight into an
    // <img> that is an empty white box - which is exactly what the ALL APT tab
    // showed. Each chart is fetched once, framed onto its own ink bounds, and
    // handed to the page as a blob URL, so the same file reads as a chart in
    // the grid and in the lightbox without changing the artwork.
    const chartUrls = new Map();

    async function chartUrl(icao, file) {
        const key = `${icao}/${file}`;
        if (chartUrls.has(key)) return chartUrls.get(key);
        // 9.1.2: ground/heliport plates show the clean concrete/asphalt radar chart; the
        // approach plates stay the untouched originals.
        const isGround = / (?:Ground|Heliport) Chart.svg$/i.test(String(file || ''));
        const url = isGround
            ? `public/assets/radar-charts/${icao}.svg`
            : `public/assets/maps/${icao}/${String(file).split('/').map(encodeURIComponent).join('/')}`;
        chartUrls.set(key, url);
        return url;
    }

    function openLightbox(icao, file, label) {
        lightboxTitle.textContent = `${icao} — ${label}`;
        lightbox.classList.add('show');
        lightboxImg.removeAttribute('src');
        chartUrl(icao, file).then(src => { lightboxImg.src = src; });
    }

    function addAirportCard(icao, files) {
        const meta = (typeof airportInfo !== 'undefined' && airportInfo[icao]) ? airportInfo[icao] : null;
        const list = Array.isArray(files) ? files.slice() : [];
        const groundFile = list.find(file => / (?:Ground|Heliport) Chart\.svg$/i.test(file))
            || `${icao} Ground Chart.svg`;

        const card = document.createElement('div');
        card.className = 'all-airport-card';

        const h4 = document.createElement('h4');
        const code = document.createElement('span');
        code.textContent = icao;
        const name = document.createElement('span');
        name.className = 'apt-name';
        name.textContent = meta ? meta.name : '';
        h4.appendChild(code);
        h4.appendChild(name);
        card.appendChild(h4);

        const thumb = document.createElement('img');
        thumb.className = 'all-airport-ground-thumb';
        thumb.loading = 'lazy';
        thumb.alt = `${icao} original ground chart`;
        thumb.addEventListener('click', () => openLightbox(icao, groundFile, 'Ground'));
        chartUrl(icao, groundFile).then(src => { if (src) thumb.src = src; });
        card.appendChild(thumb);

        const approachRow = document.createElement('div');
        approachRow.className = 'all-airport-approaches';
        card.appendChild(approachRow);
        grid.appendChild(card);

        list.forEach(file => {
            const label = file.replace(/\.svg$/i, '').replace(/_/g, ' ');
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'all-airport-approach-btn';
            b.textContent = label;
            b.addEventListener('click', () => openLightbox(icao, file, label));
            approachRow.appendChild(b);
        });
    }

    function buildGrid() {
        const selectorCodes = Array.from(airportSelector.options)
            .map(o => o.value)
            .filter(v => /^[A-Z]{4}$/.test(v));
        // 9.1.0: the chart library lists every airport with an original plate
        // in the catalogue (31 fields, 63 original charts), not only the fields
        // in the radar selector.
        fetch(`${apiBase}/api/charts`)
            .then(r => r.ok ? r.json() : null)
            .then(catalog => {
                const byAirport = {};
                (catalog && Array.isArray(catalog.charts) ? catalog.charts : []).forEach(chart => {
                    if (!chart || !chart.icao || !chart.file) return;
                    (byAirport[chart.icao] = byAirport[chart.icao] || []).push(chart.file);
                });
                const codes = Array.from(new Set([...selectorCodes, ...Object.keys(byAirport)])).sort();
                if (!codes.length) return;
                return Promise.all(codes.map(icao => {
                    if (byAirport[icao] && byAirport[icao].length) {
                        return Promise.resolve(addAirportCard(icao, byAirport[icao]));
                    }
                    return fetch(`approaches.php?icao=${icao}`)
                        .then(r => r.ok ? r.json() : [])
                        .then(files => addAirportCard(icao, files))
                        .catch(() => addAirportCard(icao, []));
                }));
            })
            .catch(() => {
                // Offline/old host: fall back to the selector fields and the
                // filesystem list endpoint.
                selectorCodes.forEach(icao => {
                    fetch(`approaches.php?icao=${icao}`)
                        .then(r => r.ok ? r.json() : [])
                        .then(files => addAirportCard(icao, files))
                        .catch(() => addAirportCard(icao, []));
                });
            });
    }

    openBtn.addEventListener('click', () => {
        if (!built) { buildGrid(); built = true; }
        // ATASOFT: the aircraft panel is a fixed overlay above this one, so an
        // open panel used to sit on top of the ALL APT grid. Close it (and
        // drop the selection, not just hide the panel) before showing charts.
        if (infoOverlay) infoOverlay.classList.remove('show');
        curentAircraftId = null;
        followSelectedAircraft = false;
        hideCentreRoutePanel();
        setSelectedAircraftVisual(null);
        clearTrailsExceptSelected();
        overlay.classList.add('show');
    });
    closeBtn.addEventListener('click', () => overlay.classList.remove('show'));
    lightboxClose.addEventListener('click', () => lightbox.classList.remove('show'));
    lightbox.addEventListener('click', e => { if (e.target === lightbox) lightbox.classList.remove('show'); });
})();

// ATASOFT: Initialize Emergency & Traffic Awareness System
initEmergencyModule();
// D16: shift report PNG/PDF button in the top bar.
const shiftReportData = () => ({
    ...shiftTracker.snapshot(),
    station: airportSelector ? airportSelector.value : '----',
    controller: (window.ATASOFT_SESSION && (window.ATASOFT_SESSION.name || window.ATASOFT_SESSION.username)) || 'Controller',
});
initShiftReportModule({
    getReport: () => buildShiftReport(shiftReportData()),
});
// D17: ATC position history + rating (saved when the session ends).
initPositionHistoryModule({
    getSession: () => ({ ...shiftReportData(), endedAt: Date.now() }),
});
// D18: hourly traffic load heat map (calmest hour highlighted).
initTrafficHeatmapModule({});
// E21: team mode - two ATCs share TOWER and GROUND work in the same room.
initTeamModeModule({ getStation: () => (airportSelector ? airportSelector.value : '----') });
// E22: training mode - artificial traffic and scored actions/mistakes.
initTrainingModeModule({});
// Display theme + Suggested controls before the persisted radar controls, so
// the first paint already carries the saved scope look.
initRadarTheme();
initSuggestedSettingsButton();
initAutoSquawkButtons();
initAtasoftRadarAids();
// =====================================================================
// ATASOFT: Vector-to-point ("heading ver") tool
// ---------------------------------------------------------------------
// With an aircraft selected, enable HDG and click anywhere on the map: this
// draws a dashed line from the selected aircraft to that point and shows the
// REQUIRED heading (real bearing, 3-digit) and distance in NM, updated live
// every data cycle so it stays correct as the aircraft moves. This is the
// "select the aircraft, tell me the heading" workflow - no route needed.
// =====================================================================
const hdgTool = { enabled: false, target: null };

function getHdgLayer() {
    const svg = document.getElementById('map-svg');
    if (!svg) return null;
    let layer = svg.querySelector('#hdg-tool-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'hdg-tool-layer');
        layer.setAttribute('pointer-events', 'none');
        svg.appendChild(layer);
    }
    return layer;
}

function drawHdgTool() {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    const layer = getHdgLayer();
    if (!layer) return;
    layer.innerHTML = '';
    if (!hdgTool.enabled || !hdgTool.target) return;

    const ac = curentAircraftId ? aircraftData[curentAircraftId] : null;
    if (!ac || !ac.position) return;

    const ax = ac.position.x / 100, ay = ac.position.y / 100;
    const tx = hdgTool.target.x, ty = hdgTool.target.y;
    const dx = tx - ax, dy = ty - ay;
    const distNM = Math.hypot(dx, dy) / NM_TO_UNITS;
    let brg = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (brg < 0) brg += 360;

    const NS = 'http://www.w3.org/2000/svg';
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', ax); line.setAttribute('y1', ay);
    line.setAttribute('x2', tx); line.setAttribute('y2', ty);
    line.setAttribute('stroke', '#ffd466');
    line.setAttribute('stroke-width', 1.4);
    line.setAttribute('stroke-dasharray', '5,3');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    layer.appendChild(line);

    // Sizes are screen pixels converted through the live map scale. currentZoom
    // is a zoom FACTOR, not pixels per map unit: using it here made the readout
    // grow with the square of the zoom, so the label became a giant smear as
    // soon as the controller zoomed in. getWorldUnitsPerPixel() is the same
    // conversion the aircraft data blocks use.
    const worldPerPx = Math.max(1e-6, getWorldUnitsPerPixel());
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', tx); dot.setAttribute('cy', ty);
    dot.setAttribute('r', 3.2 * worldPerPx);
    dot.setAttribute('fill', '#ffd466');
    layer.appendChild(dot);

    const label = document.createElementNS(NS, 'text');
    // Keep the readout on the map: when the aim point is near the right edge
    // the label runs leftwards from it instead of off the scope, and a click
    // near the top puts the line below the point. The family, halo and weight
    // come from #hdg-tool-layer text in style.css, so the gold theme cannot
    // turn this into the serif display face.
    const viewBox = svg.viewBox.baseVal;
    const nearRight = viewBox && viewBox.width > 0 && (tx - viewBox.x) > viewBox.width * 0.72;
    // The readout is the whole point of the tool, so it is drawn like a data
    // block, not a caption: 17 px bold with the halo from #hdg-tool-layer.
    const labelSize = 17 * worldPerPx;
    let labelY = ty - 8 * worldPerPx;
    if (viewBox && viewBox.height > 0 && (labelY - viewBox.y) < 15 * worldPerPx) {
        labelY = ty + 18 * worldPerPx;
    }
    label.setAttribute('x', tx + (nearRight ? -7 : 7) * worldPerPx);
    label.setAttribute('y', labelY);
    label.setAttribute('text-anchor', nearRight ? 'end' : 'start');
    label.setAttribute('fill', '#ffd466');
    label.setAttribute('font-size', labelSize);
    label.setAttribute('font-weight', '600');
    // ATASOFT: a heading alone doesn't say which way to turn. The shortest
    // turn from where the aircraft is actually pointing is the same real
    // calculation Centre mode states (see centre.js turnDirection) - within
    // 4 deg there is nothing to turn and the direction is left out, so the
    // label reads  HDG LEFT 180°  4.2NM  /  HDG 180°  4.2NM.
    const turn = turnDirection(Number(ac.heading), brg);
    label.textContent = `HDG ${turn ? `${turn} ` : ''}${String(Math.round(brg)).padStart(3, '0')}°  ${distNM.toFixed(1)}NM`;
    layer.appendChild(label);
}

(function initHdgTool() {
    const btn = document.getElementById('hdg-button');
    if (!btn) return;
    btn.addEventListener('click', () => {
        hdgTool.enabled = !hdgTool.enabled;
        if (!hdgTool.enabled) hdgTool.target = null;
        btn.classList.toggle('menu-button-active', hdgTool.enabled);
        drawHdgTool();
    });
    // Click anywhere on the radar map to set the aim point.
    document.addEventListener('click', (e) => {
        if (!hdgTool.enabled) return;
        const svg = document.getElementById('map-svg');
        if (!svg || !svg.contains(e.target)) return;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        hdgTool.target = { x: p.x, y: p.y };
        drawHdgTool();
    });
    // Keep it current as the aircraft moves (independent of the data loop).
    setInterval(() => { if (hdgTool.enabled) drawHdgTool(); }, 250);
})();

// =====================================================================
// ATASOFT perf patch (ground view): ONE set of global listeners for
// dragging ground labels and for ground-chart zoom relabelling.
// updateGroundAircraftLayer() previously attached a new mousemove +
// mouseup + wheel listener per ground aircraft, which multiplied exactly
// like the radar ones above - same "kasma" cause, ground side.
// =====================================================================
document.addEventListener('mousemove', (e) => {
    if (isDraggingGroundLabel.bool && isDraggingGroundLabel.label && isDraggingGroundLabel.group) {
        const svg = isDraggingGroundLabel.label.ownerSVGElement;
        if (svg) labelGroundMove(e, isDraggingGroundLabel.label, svg, isDraggingGroundLabel.group, isDraggingGroundLabel.start);
    }
});
document.addEventListener('mouseup', () => { isDraggingGroundLabel.bool = false; });
document.addEventListener('wheel', (e) => {
    const target = e.target;
    const svg = target && (target.ownerSVGElement || (target.closest && target.closest('svg')));
    if (!svg || !svg.closest || !svg.closest('#ground-container')) return;
    if (!Object.keys(groundAircraftElements).length) return;
    for (const [id, g] of Object.entries(groundAircraftElements)) {
        const ac = aircraftData[id];
        if (g && g.parentNode && ac && (ac.isOnGround || ac.isTaxiing)) {
            updateGroundLabel(g, ac, id);
            updateGroundConnector(g);
        }
    }
}, { passive: true });


// =====================================================================
// ATASOFT 8.7.3.1 - OPS bridge and predicted tracks
// ---------------------------------------------------------------------
// The OPS panel is a separate module. It reads only this small bridge and
// never reaches into the radar's render loop. The predicted-track overlay is
// a layer of dashed lines in map coordinates, so pan/zoom move it with the
// chart exactly like the existing scope marks.
// =====================================================================
let atasoftPredictedTrackVisible = false;
let atasoftPredictedTrackMinutes = 2;
const ATASOFT_PREDICTED_NM_TO_UNITS = 33.0714286;

function atasoftDrawPredictedTracks() {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let layer = document.getElementById('predicted-tracks-layer');
    if (!layer) {
        layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('id', 'predicted-tracks-layer');
        layer.setAttribute('pointer-events', 'none');
        layer.setAttribute('aria-hidden', 'true');
        svg.appendChild(layer);
    }
    layer.textContent = '';
    if (!atasoftPredictedTrackVisible) return;

    const minutes = atasoftPredictedTrackMinutes;
    for (const ac of Object.values(aircraftData || {})) {
        if (!ac || ac.isOnGround || ac.onGround || ac.isTaxiing) continue;
        const p = ac.position;
        const speed = Number(ac.groundSpeed);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (!Number.isFinite(speed) || speed < 30) continue;

        const heading = Number(ac.heading) || 0;
        const radians = heading * Math.PI / 180;
        const distance = speed * (minutes / 60) * ATASOFT_PREDICTED_NM_TO_UNITS;
        const x = p.x / 100;
        const y = p.y / 100;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(x));
        line.setAttribute('y1', String(y));
        line.setAttribute('x2', String(x + Math.sin(radians) * distance));
        line.setAttribute('y2', String(y - Math.cos(radians) * distance));
        line.setAttribute('class', 'predicted-track');
        layer.appendChild(line);
    }
}

function atasoftOpsSnapshot() {
    const levels = [];
    try {
        for (const id of Object.keys(aircraftData || {})) {
            const key = flightKeyFor(id);
            const level = getFlightField(key, 'fl');
            if (level) levels.push({ callsign: id, level });
        }
    } catch (_) {}
    const alerts = [];
    const now = Date.now();
    try {
        for (const [id, mark] of scopeMarks) {
            if (mark.until > now) alerts.push({ id, kind: mark.kind, text: mark.kind === 'in' ? 'AIRSPACE IN' : 'AIRSPACE OUT' });
        }
    } catch (_) {}
    const airport = (airportSelector && airportSelector.value) || '';
    let airportPosition = null;
    try {
        const offset = GroundOffsets[airport];
        if (offset) airportPosition = { icao: airport, x: offset.x / NM_TO_UNITS, y: offset.y / NM_TO_UNITS };
    } catch (_) {}
    let atis = null;
    try {
        atis = getPublishedAtisFor(airport) || null;
    } catch (_) {}
    return {
        aircraft: aircraftData || {},
        selectedId: curentAircraftId,
        airport,
        airportInfo,
        airportPosition,
        atis,
        queue: [],
        alerts,
        clearedLevels: levels,
        now,
    };
}

async function atasoftOpsControllers() {
    try {
        const response = await fetch('controllers.php', {
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
        });
        if (!response.ok) return [];
        const data = await response.json();
        if (Array.isArray(data)) return data;
        if (data && Array.isArray(data.controllers)) return data.controllers;
        if (data && data.controllers && typeof data.controllers === 'object') return Object.values(data.controllers);
        if (data && Array.isArray(data.queue)) return data.queue;
        if (data && data.queue && typeof data.queue === 'object') return Object.values(data.queue);
        return [];
    } catch (_) {
        return [];
    }
}

window.ATASOFT_OPS = {
    snapshot: atasoftOpsSnapshot,
    getControllers: atasoftOpsControllers,
    setPredictedTrack(enabled, minutes) {
        atasoftPredictedTrackVisible = !!enabled;
        atasoftPredictedTrackMinutes = [1, 2, 3, 5].includes(Number(minutes)) ? Number(minutes) : 2;
        atasoftDrawPredictedTracks();
    },
};

setInterval(atasoftDrawPredictedTracks, 800);
window.dispatchEvent(new Event('atasoft:ops-ready'));


// =====================================================================
// ATASOFT 9.1.0 - automatic Suggested preset
// ---------------------------------------------------------------------
// Apply the complete Suggested setup once after this patch is deployed, so a
// controller does not have to open Settings and press SUGGESTED. The versioned
// marker makes it a one-time migration: choices made afterwards are saved as
// usual and are not overwritten on the next load.
// =====================================================================
try {
    const autoStorage = window.localStorage;
    if (needsSuggestedAuto(autoStorage)) {
        applySuggestedSettings();
        markSuggestedAuto(autoStorage);
    }
} catch (error) {
    // Private mode or a broken build must not stop the radar; the SUGGESTED
    // button still applies the same preset.
    console.warn('ATASOFT: automatic Suggested preset could not be stored.', error);
}
