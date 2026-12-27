// Radar boot module: top-level state and event wiring from src/main.js, executed once on load.
import { ctx } from './radarContext.js?v=444292522';
import AirlineMapJson from "../src/data/AirlineMap.js?v=444292522";
import AcftTypeMapJson from "../src/data/AcftTypeMap.js?v=444292522";
import CallsignMapJson from "../src/data/CallsignMap.js?v=444292522";
import AirlineRegistry from "../src/data/AirlineRegistry.js?v=444292522";
import StationMap from "../src/data/StationMap.js?v=444292522";
import AircraftIconMap from "../src/data/AircraftIconMap.js?v=444292522";
import AircraftScaleMap from "../src/data/AircraftScaleMap.js?v=444292522";
import AircraftWikiMap from "../src/data/AircraftWikiMap.js?v=444292522";
import AircraftPhotoOverrides from "../src/data/AircraftPhotoOverrides.js?v=444292522";
import { shapeForModel } from '../src/data/AircraftShapes.js?v=444292522';
import GroundOffsets from "../src/data/GroundOffsets.js?v=444292522";
import ChartOffsets from '../src/data/ChartOffsets.js?v=444292522';
import ChartPlacement from '../src/data/ChartPlacement.js?v=444292522';
import { RadarChartPlacements } from '../src/data/RadarChartPlacements.js?v=444292522';
import { openGroundView, refreshGroundView, toggleGroundView, updateGroundViewTraffic, closeGroundView, isGroundViewOpen, restoreGroundView } from './groundView.js?v=444292522';
import fixes from '../src/data/fixes.js?v=444292522';
import airportInfo from '../src/data/AirportInfo.js?v=444292522';
import RunwayThresholds from '../src/data/RunwayThresholds.js?v=444292522';
import { createApproachLines, APPROACH_LINE_NM } from './approachLine.js?v=444292522';
import { parseAtisRunways, atisApproachCue } from './approachAtis.js?v=444292522';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=444292522';
import { createGlide, retargetGlide, advanceGlide, normalizeHeading, allowsBackwardMotion } from './aircraftMotion.js?v=444292522';
import { SCOPE_ALERT_DEFAULT_RADIUS_NM, SCOPE_ASSUMED_POSITION, SCOPE_MANUAL_POSITIONS, createAirspaceWatcher, loadScopeAlertSettings, saveScopeAlertSettings, pickOutboundField, positionsHeldForField, staffedPositionsAt, dutyPositionsFor, resolveScopePositions, playScopeChime, unlockScopeAudio, setChimeListener, centreCodeForField } from './scopeAlerts.js?v=444292522';
import { createSoundLog, renderSoundLogPanel, describeSound } from './soundLog.js?v=444292522';
import { resolvePlacements, DECONFLICT_MARGIN_PX } from './labelDeconflict.js?v=444292522';
import { claimsForName, claimKeys, newClaims, sameClaimKeys, lostClaims, claimRadarPlan, describeClaim, airspaceFieldFor } from './positionClaim.js?v=444292522';
import { createApproachWatcher, arrivalsForFields } from './approachAlerts.js?v=444292522';
import { createHandoffWatcher } from './handoffAlerts.js?v=444292522';
import { buildHandoffRows } from './handoffPanel.js?v=444292522';
import { spokenCallsign } from './callsignSpeech.js?v=444292522';
import { createScopeToasts, summariseCallsigns } from './scopeToasts.js?v=444292522';
import { attachToastPlacement } from './toastPlacement.js?v=444292522';
import { getAirspaceZone, setAirspaceMapPointResolver, circleZone, zoneContains, zoneEdgeDistance, zonePathData, zoneContainsForStation, zoneFingerprint } from './airspace.js?v=444292522';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=444292522';
import { initRadarTheme, setRadarMode, DEFAULT_RADAR_MODE } from './radarTheme.js?v=444292522';
import { needsSuggestedAuto, markSuggestedAuto } from './suggestedSettings.js?v=444292522';
import { generateSquawk } from './squawk.js?v=444292522';
import { createAutoSquawkAssigner } from './squawkAssign.js?v=444292522';
import { initTopbar, stationPosture, atisState, formatFrequency } from './topbar.js?v=444292522';
import { postureBadgeModel, renderMapPostureBadge as renderPostureBadgeOnMap } from './postureBadge.js?v=444292522';
import { safePhotoSrc, photoLoadOutcome, photoPlaceholderText, nextPhotoToken, photoRequestIsCurrent } from './photoFrame.js?v=444292522';
import { setupAircraftPanelDock } from './panelDock.js?v=444292522';
import { renderAircraftTelemetryBox } from './aircraftTelemetry.js?v=444292522';
import { initAircraftHoverPreview } from './mapHover.js?v=444292522';
import { findAirportMatch, openAirportPanel, refreshAirportPanel, closeAirportPanel, isAirportPanelOpen, getAirportPanelCode } from './airportPanel.js?v=444292522';
import { vectorTo, hdgReadoutText } from './vectorTool.js?v=444292522';
import { refreshAirportFlights, filedPlansFor, filedListFor } from './airportFlights.js?v=444292522';
import { createFplWatcher, summariseFiledArrivals, summariseFiledDepartures, entryMatchesField, FPL_ALERT_POSITIONS } from './fplAlerts.js?v=444292522';
import { initFlightBoard, onFlightBoardChange, flightKeyFor, getFlightField, getFlightRecord, formatFlightMeta, setFlightField, applyFlightPatch, isFlightBoardShared, flushFlightBoard, setFlightBoardClaimProvider, getFlightAmendmentPermission, getLastAmendmentBlock, claimFromPositions } from './flightBoard.js?v=444292522';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=444292522';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal } from './voice.js?v=444292522';
import { createSentenceHelper, isSentenceHelperEnabled, setSentenceHelperEnabled } from './sentenceHelper.js?v=444292522';
import { renderTaxiClearancePanel } from './taxiClearancePanel.js?v=444292522';
import { assetUrl } from './assetUrl.js?v=444292522';
import { initClientLog } from './clientLog.js?v=444292522';
import { startFplBrowserFeed, fplBrowserFeedState } from './fplFallback.js?v=444292522';
import { createRoutePreview } from './routePreview.js?v=444292522';
import { createRunwayChangeWatcher } from './runwayChange.js?v=444292522';
import { planDensityFlow } from './densityFlow.js?v=444292522';
import { createShiftTracker, buildShiftReport, initShiftReportModule } from './shiftReport.js?v=444292522';
import { initPositionHistoryModule } from './positionHistory.js?v=444292522';
import { initTrafficHeatmapModule, observeTrafficLoad } from './trafficHeatmap.js?v=444292522';
import { initTeamModeModule, updateTeamTraffic } from './teamMode.js?v=444292522';
import { initTrainingModeModule } from './trainingMode.js?v=444292522';
import { createRouteDeviationWatcher } from './routeDeviation.js?v=444292522';
import { ghostTrail } from './radarTools.js?v=444292522';
import { declutterSvgLabels } from './chartClarity.js?v=444292522';
import { activateStation, applyAmendmentLocks, atasoftDrawPredictedTracks, atasoftOpsControllers, atasoftOpsSnapshot, atcClaimFor, dataPollLoop, drawHdgTool, fetchControllers, fetchData, fetchMapLayer, forgetAppliedClaims, getWorldUnitsPerPixel, handleAtcClaims, initAtasoftRadarAids, initAutoSquawkButtons, initSentenceHelper, mapPixelsPerUnit, redrawAllRunwayAids, refreshAutoSquawkButtons, refreshChartPresentation, resetHeldClaims, scheduleHdgFrame, setScopeZoom, updateClaimStatus, updateMeasuringTool, updateTime } from './radarCore.js?v=444292522';
import { MultiselectDropdown, airlineKey, applySuggestedSettings, atisLetter, copyATIS, fetchAtisLetter, generateATIS, getAirlineIcao, getAirlineLogoUrl, getAirportWind, initSuggestedSettingsButton, loadAdminAircraftImages, loadAirlineLogos, loadApproachList, loadRunwayOptions, openAirportOverview, renderApproachToggles, setWinds, updateAirportSelector, updateOverlay } from './panel.js?v=444292522';
import { clampLabelPx, ensureLabelScale, initMapHoverPreview, labelGroundMove, labelMove, reflowAircraftLabels, sanitizeGroundShowNm, sanitizeStoredLabelPx } from './hover.js?v=444292522';
import { announceEvent, setAtasoftStatus, showSoundCard } from './toast.js?v=444292522';
import { drawFixes, localAtcName, refreshFixPresentation, refreshMapDecorationsForZoom, renderAtcMapLabels, renderScopeMarks, scopeMyPosition, setLocalAtcName } from './badge.js?v=444292522';
import { airportNameOf, expandCollapse, getHighestZIndex, selectAircraftById, setSelectedAircraftVisual, toggleSettingsPanel } from './drawer.js?v=444292522';
import { clearTrailsExceptSelected, createVectorElement, drawGhostTracks, extractVectorData, updateAircraftLayer } from './telemetry.js?v=444292522';
import { addAirportChart, updateGroundAircraftLayer, updateGroundConnector, updateGroundLabel } from './split.js?v=444292522';

initClientLog();
ctx.ATASOFT_GUEST = typeof window !== 'undefined'
    && Boolean(window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest);
ctx.container = document.getElementById('svg-container');
ctx.timeDisplay = document.getElementById('time');
ctx.timeButton = document.getElementById('time-button');
ctx.displayButton = document.getElementById('display-button');
ctx.resizer = document.getElementById('resizer');
ctx.groundButton = document.getElementById('ground-button');
ctx.groundAircraftButton = document.getElementById('ground-aircraft');
ctx.airportSelector = document.getElementById('airport-dropdown');
ctx.infoOverlay = document.getElementById('info-overlay');
ctx.fullWideButton = document.getElementById('full-wide-button');
ctx.sideDisplay = document.getElementById('side-display');
ctx.sidePanelContent = document.getElementById('side-panel-content');
ctx.sideButton1 = document.getElementById('side-window-1-button');
ctx.sideButton2 = document.getElementById('side-window-2-button');
ctx.settingsButton = document.getElementById('settings-button');
ctx.airspaceBoundsCheck = document.getElementById('bounds-check');
ctx.fontSizeInput = document.getElementById('font-size-input');
ctx.fontSizeInputGround = document.getElementById('font-size-input-ground');
ctx.fixFontSizeInput = document.getElementById('fix-font-size');
ctx.fixSizeInput = document.getElementById('fix-size');
ctx.groundNmInput = document.getElementById('ground-nm-input');
ctx.CHART_PINK = '#a9bfd8';
ctx.PINK_LABEL_LAYERS = ['labels', 'label', 'text'];
ctx.PINK_SHAPE_LAYERS = [
    'runways / buildings', 'runways/buildings', 'buildings',
    'taxiway lines', 'taxiways / ramps', 'taxiways/ramps',
];
ctx.CHART_LINE = '#8496ad';
ctx.CHART_PAVEMENT_FILL = '#1b2330';
ctx.CHART_RAMP_FILL = '#202b38';
ctx.CHART_PANEL_TAXIWAY_LINE = ctx.CHART_PINK;
ctx.CHART_PANEL_TAXIWAY_FILL = '#25313e';
ctx.CHART_LABEL_MIN_PX = 9;
ctx.CHART_LABEL_MAX_PX = 13;
ctx.TAXIWAY_LABEL_MIN_PX = 11;
ctx.TAXIWAY_LABEL_MAX_PX = 15;
ctx.TAXIWAY_LABEL_COLOR = '#f0e2b6';
ctx.TAXIWAY_LINE_COLOR = '#9db2c9';
ctx.RUNWAY_NUMBER_PX = 11;
ctx.RUNWAY_NUMBER_INSET_PX = 20;
ctx.RUNWAY_NUMBER_HALO_PX = 2.2;
ctx.RUNWAY_NUMBER_MIN_CHART_PX = 220;
ctx.RUNWAY_NUMBER_LAYER_ID = 'runway-numbers-layer';
ctx.CHART_STROKE_PX = 1;
ctx.CHART_PRESENTATION_TICK_MS = 250;
ctx.chartScaleTargets = new Map();
ctx.activeChartScale = 0;
setInterval(() => refreshChartPresentation(), ctx.CHART_PRESENTATION_TICK_MS);
ctx.airlineMap = new Map(Object.entries(AirlineMapJson));
ctx.acftTypeMap = new Map(Object.entries(AcftTypeMapJson));
ctx.callsignMap = new Map(Object.entries(CallsignMapJson));
ctx.airlineRegistry = Array.isArray(AirlineRegistry) ? AirlineRegistry : [];
ctx.airlineRegistryByAlias = new Map();
for (const airline of ctx.airlineRegistry) {
    const aliases = [airline.icao, airline.iata, airline.callsign, airline.name, ...(airline.aliases || [])];
    for (const alias of aliases) {
        const key = airlineKey(alias);
        if (key && !ctx.airlineRegistryByAlias.has(key)) ctx.airlineRegistryByAlias.set(key, airline);
    }
}
ctx.stationMap = new Map(Object.entries(StationMap));
ctx.aircraftIconMap = new Map(Object.entries(AircraftIconMap));
ctx.aircraftScaleMap = new Map(Object.entries(AircraftScaleMap));
ctx.groundOffsetsMap = new Map(Object.entries(GroundOffsets));
ctx.NM_TO_UNITS = 3307.14286 / 100;
ctx.speedVectorEnabled = true;
ctx.speedVectorMinutes = 1;
try {
    const savedSVEnabled = localStorage.getItem('atasoft_speed_vector_enabled');
    if (savedSVEnabled !== null) ctx.speedVectorEnabled = savedSVEnabled === 'true';
    const savedSVMinutes = parseInt(localStorage.getItem('atasoft_speed_vector_minutes'), 10);
    if (savedSVMinutes >= 1 && savedSVMinutes <= 3) ctx.speedVectorMinutes = savedSVMinutes;
} catch (_) {}
ctx.TRAIL_SHORT_POINTS = 60;
ctx.trailMode = 'full';
ctx.trailSelectedOnly = false;
ctx.TRAIL_FADE_MS = 60000;
ctx.TRAIL_FADE_LIMIT = 30;
ctx.fadingTrails = [];
try {
    // ATASOFT: one-time migration. Before trails got this setting they were
    // always painted, so a stored "full" is the old default rather than a
    // choice the controller made - leaving it there would keep the whole
    // flight's track on the scope after this update. Once this marker exists,
    // an explicit Full flight choice is respected like any other setting.
    // v3: show full-flight tracks for every visible aircraft by default,
    // matching the desktop scope, so trails appear without selecting a target.
    const TRAIL_PREF_KEY = 'atasoft_trail_pref_v3';
    if (!localStorage.getItem(TRAIL_PREF_KEY)) {
        localStorage.setItem('atasoft_trail_mode', 'full');
        localStorage.setItem('atasoft_trail_selected_only', 'false');
        localStorage.setItem(TRAIL_PREF_KEY, '1');
    }
    const savedSelected = localStorage.getItem('atasoft_trail_selected_only');
    if (savedSelected !== null) ctx.trailSelectedOnly = savedSelected === 'true';
    const savedTrailMode = localStorage.getItem('atasoft_trail_mode');
    if (savedTrailMode === 'off' || savedTrailMode === 'short' || savedTrailMode === 'full') {
        ctx.trailMode = savedTrailMode;
    }
} catch (_) {}
ctx.SPEED_VECTOR_MAX_NM = 5;
ctx.showFplCallsignOnRadar = true;
try {
    const savedFplLabel = localStorage.getItem('atasoft_fpl_callsign_on_radar');
    if (savedFplLabel !== null) ctx.showFplCallsignOnRadar = savedFplLabel === 'true';
} catch (_) {}
ctx.windArrowEnabled = true;
try {
    const savedWindArrow = localStorage.getItem('atasoft_wind_arrow_enabled');
    if (savedWindArrow !== null) ctx.windArrowEnabled = savedWindArrow === 'true';
} catch (_) {}
ctx.runwayAidsEnabled = new Set();
ctx.runwayAidsCalibrationMode = false;
ctx.approachLinesEnabled = true;
ctx.ilsConesEnabled = true;
ctx.approachAtisAuto = true;
ctx.atisApproachAllowed = true;
ctx.runwayAidsAuto = new Set();
ctx.runwayAidsManual = new Set();
ctx.atisApproachDismissed = new Set();
ctx.lastAtisApproach = { field: '', arrival: [], departure: [], cue: null };
try {
    const savedApproachLines = localStorage.getItem('atasoft_approach_lines_enabled');
    if (savedApproachLines !== null) ctx.approachLinesEnabled = savedApproachLines === 'true';
    const savedIlsCones = localStorage.getItem('atasoft_ils_cones_enabled');
    if (savedIlsCones !== null) ctx.ilsConesEnabled = savedIlsCones === 'true';
    const savedAtisAuto = localStorage.getItem('atasoft_approach_atis_auto');
    if (savedAtisAuto !== null) ctx.approachAtisAuto = savedAtisAuto === 'true';
} catch (_) {}
ctx.scratchpadNotes = new Map();
ctx.apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';
ctx.DEFAULT_AIRLINE_LOGOS = {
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
ctx.airlineLogoMap = new Map(Object.entries(ctx.DEFAULT_AIRLINE_LOGOS));
loadAirlineLogos();
setInterval(loadAirlineLogos, 60000);
ctx.adminAircraftImages = [];
loadAdminAircraftImages();
setInterval(loadAdminAircraftImages, 60000);
ctx.airportBounds = Object.entries(GroundOffsets).map(([code, data]) => {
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
ctx.previousAltitude = new Map();
ctx.verticalStateMap = new Map();
ctx.fixSize = 9;
ctx.inFlightSVG = `<svg  id="plane-icon" xmlns="http://www.w3.org/2000/svg"  width="24"  height="24"  viewBox="0 0 24 24"  fill="none"  stroke="currentColor"  stroke-width="2"  stroke-linecap="round"  stroke-linejoin="round"  class="icon icon-tabler icons-tabler-outline icon-tabler-plane"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2 -7h-4l-2 2h-3l2 -4l-2 -4h3l2 2h4l-2 -7h3z" /></svg>`;
ctx.onGroundSVG = `<svg  id="plane-icon" xmlns="http://www.w3.org/2000/svg"  width="24"  height="24"  viewBox="0 0 24 24"  fill="none"  stroke="currentColor"  stroke-width="2"  stroke-linecap="round"  stroke-linejoin="round"  class="icon icon-tabler icons-tabler-outline icon-tabler-plane-inflight"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M15 11.085h5a2 2 0 1 1 0 4h-15l-3 -6h3l2 2h3l-2 -7h3l4 7z" /><path d="M3 21h18" /></svg>`;
ctx.fixSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${ctx.fixSize}" height="${ctx.fixSize}" fill="white" class="bi bi-triangle" viewBox="0 0 16 16"><path d="M7.938 2.016A.13.13 0 0 1 8.002 2a.13.13 0 0 1 .063.016.15.15 0 0 1 .054.057l6.857 11.667c.036.06.035.124.002.183a.2.2 0 0 1-.054.06.1.1 0 0 1-.066.017H1.146a.1.1 0 0 1-.066-.017.2.2 0 0 1-.054-.06.18.18 0 0 1 .002-.183L7.884 2.073a.15.15 0 0 1 .054-.057m1.044-.45a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767z"/></svg>`;
ctx.vortacSVG = `<svg fill="#ffffffff" width="${ctx.fixSize}" height="${ctx.fixSize}" viewBox="0 0 32 32" id="Layer_1" data-name="Layer 1" xmlns="http://www.w3.org/2000/svg"><defs><style>.cls-1 {fill: none;}</style></defs><circle cx="16" cy="14" r="2"/><path d="M29.8682,10.5039l-4-7a.9992.9992,0,0,0-1.3828-.3613L19.7231,6H12.2769L7.5146,3.1426a.9992.9992,0,0,0-1.3828.3613l-4,7a1,1,0,0,0,.3536,1.3535l4.7758,2.8657L11,21.2656V27a1,1,0,0,0,1,1h8a1,1,0,0,0,1-1V21.2656l3.7388-6.5425,4.7758-2.8657A1,1,0,0,0,29.8682,10.5039ZM18.8484,21H13.1516L8.5757,12.9922,11.4287,8h9.1426l2.853,4.9922Z" transform="translate(0 0)"/><rect id="_Transparent_Rectangle_" data-name="&lt;Transparent Rectangle&gt;" class="cls-1" width="32" height="32" transform="translate(32 32) rotate(-180)"/></svg>`;
ctx.vordmeSVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg" width="${ctx.fixSize}" height="${ctx.fixSize}" viewBox="0 0 185.20833 158.75" version="1.1" id="svg1" xml:space="preserve"><defs id="defs1"></defs><g id="layer1" transform="translate(-5.9005295,-54.13221)"><g id="g1" transform="matrix(6.6145833,0,0,6.6145833,-7.3286368,27.673878)" style="fill:none;fill-opacity:1;stroke:#000000;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"><circle cx="16" cy="16" r="2" id="circle1" style="fill:#ffffff;fill-opacity:1;stroke:none;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"/><path class="cls-1" d="M 30,6 A 2.0023,2.0023 0 0 0 28,4 H 4 A 2.0023,2.0023 0 0 0 2,6 v 20 a 2.0023,2.0023 0 0 0 2,2 h 24 a 2.0023,2.0023 0 0 0 2,-2 z M 28,12.9258 22.9636,6 H 28 Z M 27.7637,16 20.491,26 H 11.509 L 4.2363,16 11.509,6 h 8.982 z M 9.0364,6 4,12.9248 V 6 Z M 4,19.0752 9.0364,26 H 4 Z M 22.9636,26 28.001,19.0737 28,26 Z" id="path1" style="fill:#ffffff;fill-opacity:1;stroke:none;stroke-width:1.00006;stroke-dasharray:none;stroke-opacity:1"/></g></g></svg>`;
ctx.PORT = 4000;
ctx.zuluTime = false;
ctx.isDraggingLabel = { bool: false, label: null, group: null, start: { x: 0, y: 0 } };
ctx.isDraggingGroundLabel = { bool: false, label: null, group: null, start: { x: 0, y: 0 } };
ctx.isDraggingOverlay = false;
ctx.currentZoom = 1;
ctx.MAP_MAX_ZOOM_IN_NM = 0.1;
ctx.MAP_MAX_ZOOM_IN_WIDTH = ctx.MAP_MAX_ZOOM_IN_NM * ctx.NM_TO_UNITS;
ctx.groundCurrentZoom = 0.04;
ctx.LABEL_PX_MIN = 9;
ctx.LABEL_PX_MAX = 16;
ctx.LABEL_PX_DEFAULT = 12;
ctx.LABEL_BADGE_W_PX = 26;
ctx.LABEL_BADGE_H_PX = 17;
ctx.failedLogoUrls = new Map();
ctx.LOGO_RETRY_MS = 60000;
ctx.LABEL_BADGE_GAP_PX = 2;
ctx.LABEL_CALLSIGN_ASCENT_EM = 0.78;
ctx.LABEL_OFFSET_PX = 10;
ctx.LABEL_CLEARANCE_PX = 6;
ctx.LABEL_DROP_PX = 4;
ctx.LABEL_GROUND_SHOW_NM_DEFAULT = 5;
ctx.labelGroundShowNm = ctx.LABEL_GROUND_SHOW_NM_DEFAULT;
ctx.LEGACY_DEFAULT_LABEL_FONT_SIZES = [10, 14, 18];
ctx.labelFontSize = 12;
ctx.groundLabelFontSize = 12;
ctx.LABEL_GROUND_SHOW_NM_MAX = 500;
ctx.aircraftData = {};
ctx.autoSquawkAssigner = createAutoSquawkAssigner();
ctx.groundAircraftHidden = false;
ctx.defaultLabelOffset = 5;
ctx.groundViewVisible = true;
ctx.start = { x: 0, y: 0 };
ctx.curentAircraftId = null;
ctx.manualFlightPlanOverrides = {};
ctx.followSelectedAircraft = false;
ctx.isMeasuring = false;
ctx.measuringline = null;
ctx.textStart = null;
ctx.textEnd = null;
ctx.fixFontSize = 10.4;
ctx.settingsAirspaceBounds = true;
ctx.settingsMinToolbar = true;
ctx.settingsDrawFixes = true;
ctx.fixColorMode = 'type';
ctx.fixShowLabels = true;
ctx.fixShowTypes = false;
try {
    const _lf = parseFloat(localStorage.getItem('atasoft_font_size'));
    // A stored value equal to one of the defaults this build has shipped is the
    // one applyPersistedSettings() writes on every startup (it fires a 'change' on
    // the Settings field), so it is not a user choice - only a different value
    // wins over the current default.
    if (Number.isFinite(_lf) && !ctx.LEGACY_DEFAULT_LABEL_FONT_SIZES.includes(_lf)) ctx.labelFontSize = _lf;
    ctx.labelFontSize = sanitizeStoredLabelPx(ctx.labelFontSize);
    const _glf = parseFloat(localStorage.getItem('atasoft_font_size_ground'));
    if (Number.isFinite(_glf)) ctx.groundLabelFontSize = sanitizeStoredLabelPx(_glf);
    const _ff = parseFloat(localStorage.getItem('atasoft_fix_font_size'));
    if (Number.isFinite(_ff)) ctx.fixFontSize = _ff;
    const _fs = parseFloat(localStorage.getItem('atasoft_fix_size'));
    if (Number.isFinite(_fs)) ctx.fixSize = _fs;
    const _ab = localStorage.getItem('atasoft_airspace_bounds');
    if (_ab !== null) ctx.settingsAirspaceBounds = _ab === 'true';
    const _mt = localStorage.getItem('atasoft_min_toolbar');
    if (_mt !== null) ctx.settingsMinToolbar = _mt === 'true';
    const _df = localStorage.getItem('atasoft_draw_fixes');
    if (_df !== null) ctx.settingsDrawFixes = _df === 'true';
    const _fcm = localStorage.getItem('atasoft_fix_color_mode');
    if (_fcm === 'type' || _fcm === 'classic' || _fcm === 'contrast') ctx.fixColorMode = _fcm;
    const _fsl = localStorage.getItem('atasoft_fix_show_labels');
    if (_fsl !== null) ctx.fixShowLabels = _fsl === 'true';
    const _fst = localStorage.getItem('atasoft_fix_show_types');
    if (_fst !== null) ctx.fixShowTypes = _fst === 'true';
    const _gsn = parseFloat(localStorage.getItem('atasoft_ground_show_nm'));
    if (Number.isFinite(_gsn)) ctx.labelGroundShowNm = sanitizeGroundShowNm(_gsn);
} catch (_) {}
ctx.currentAtisCode = "Atis Error";
ctx.measuringLineStart = null;
ctx.textDistance = null;
ctx.previousChartTransform = null;
ctx.groundAircraftElements = {};
ctx.target = undefined;
ctx.currentStations = new Set();
;
ctx.currentStations.add(ctx.airportSelector.value)
ctx.aircraftTrails = {};
ctx.ghostTracksEnabled = false;
try {
    ctx.ghostTracksEnabled = localStorage.getItem('atasoft_ghost_track') === '1';
} catch (_) {}
ctx.trailSegmentCounts = {};
ctx.maxTrailLength = 20000;
window.addEventListener('load', function () {
    fetchMapLayer(ctx.container);
    atisLetter(ctx.airportSelector.value);
});
ctx.scopeAlertSettings = loadScopeAlertSettings();
ctx.scopeAirspaceWatcher = createAirspaceWatcher();
ctx.SCOPE_TOAST_MS = 10000;
ctx.scopeToasts = createScopeToasts(document.getElementById('scope-toasts'), { ttlMs: ctx.SCOPE_TOAST_MS });
attachToastPlacement(document.getElementById('scope-toasts'));
ctx.soundLog = createSoundLog();
window.__atasoftSoundLog = (kind, detail) => {
    try { ctx.soundLog.log(kind, detail); } catch (_) {}
};
ctx.SOUND_CARD_TITLES = {
    traffic: 'Traffic alert',
};
ctx.SOUND_KINDS_WITH_OWN_CARD = new Set([
    'atis', 'enter', 'exit', 'claim',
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
setChimeListener((kind, detail) => {
    ctx.soundLog.log(kind, detail);
    if (!ctx.SOUND_KINDS_WITH_OWN_CARD.has(kind)) showSoundCard(kind, detail);
});
setAlertCardSink(({ kind = 'traffic', title, detail } = {}) => {
    if (!ctx.scopeAlertSettings.toasts) return;
    announceEvent(kind, title, detail, false, kind, { spoken: false });
});
ctx.postedGoArounds = new Set();
ctx.trafficCards = new Map();
ctx.trafficCardsClosed = new Set();
setTrafficNudgeGate((key) => ctx.trafficCardsClosed.has(key));
ctx.centreAdviceCards = new Map();
ctx.centreAdviceClosed = new Set();
setAirspaceMapPointResolver((icao) => GroundOffsets[String(icao || '').toUpperCase()] || null);
ctx.scopeMarks = new Map();
ctx.SCOPE_MARK_MS = 5000;
ctx.SCOPE_MARK_RADIUS_PX = 20;
ctx.SCOPE_ATIS_POLL_MS = 5000;
ctx.SCOPE_ATIS_LIST_PATH = 'atis-list.php?max_age=5';
ctx.atisInstantPollInFlight = false;
ctx.atisWatchField = '';
ctx.atisRequestSeq = 0;
['pointerdown', 'keydown'].forEach((event) => {
    window.addEventListener(event, unlockScopeAudio, { once: true });
});
ctx.AIRSPACE_POSITIONS = new Set(['TWR', 'APP', 'CTR']);
ctx.scopeNoPositionNotices = new Set();
ctx.lastCoverageSignature = '';
ctx.APPROACH_HANDOFF_POSITIONS = new Set(['APP', 'CTR']);
ctx.APPROACH_WATCH_POSITIONS = new Set(['TWR', 'APP', 'CTR']);
ctx.GO_AROUND_POSITIONS = new Set(['TWR', 'APP', 'CTR']);
ctx.approachWatcher = createApproachWatcher();
ctx.approachLineCache = { key: '', lines: [] };
ctx.approachStation = '';
ctx.outboundFieldCache = new Map();
ctx.filedAirportIndex = null;
ctx.handoffWatcher = createHandoffWatcher();
ctx.handoffStation = '';
ctx.handoffPanelStation = '';
ctx.handoffPanelSources = new Map();
ctx.handoffPanelRows = [];
ctx.escapeHandoffText = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));
ctx.runwayChangeWatcher = createRunwayChangeWatcher();
ctx.shiftTracker = createShiftTracker({ startedAt: Date.now() });
ctx.lastDensityFlowBusy = false;
ctx.fplWatcher = createFplWatcher();
ctx.fplDepWatcher = createFplWatcher();
ctx.routePreviewFixIndex = new Map();
for (const fix of Array.isArray(fixes) ? fixes : []) {
    const id = String((fix && fix.identifier) || '').trim().toUpperCase();
    if (id && !ctx.routePreviewFixIndex.has(id)) ctx.routePreviewFixIndex.set(id, fix);
}
ctx.routePreview = createRoutePreview();
ctx.routeDeviationWatcher = createRouteDeviationWatcher();
ctx.routeDeviatedIds = new Set();
ctx.routePreviewEnabled = true;
try {
    const stored = window.localStorage.getItem('atasoft_route_preview');
    if (stored !== null) ctx.routePreviewEnabled = stored === 'true';
} catch (_) {}
ctx.lastScopeZoneKey = '';
setInterval(() => {
    if (ctx.ATASOFT_GUEST || ctx.atisInstantPollInFlight || document.hidden) return;
    if (!ctx.scopeAlertSettings.toasts && !ctx.scopeAlertSettings.atisChime) return;
    // Only worth asking when there is someone to notify: no position at this
    // station means the answer would be discarded anyway.
    if (!scopeMyPosition()) return;
    const icao = String(ctx.airportSelector.value || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(icao)) return;
    ctx.atisInstantPollInFlight = true;
    atisLetter(icao).finally(() => { ctx.atisInstantPollInFlight = false; });
}, ctx.SCOPE_ATIS_POLL_MS);
ctx.APPROACH_ATIS_POLL_MS = 10000;
setInterval(() => {
    if (ctx.ATASOFT_GUEST || document.hidden || !ctx.approachAtisAuto || ctx.atisInstantPollInFlight) return;
    const chimePollActive = (ctx.scopeAlertSettings.toasts || ctx.scopeAlertSettings.atisChime) && scopeMyPosition();
    if (chimePollActive) return; // the one-second poll already reads this field
    const icao = String(ctx.airportSelector.value || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(icao)) return;
    ctx.atisInstantPollInFlight = true;
    atisLetter(icao).finally(() => { ctx.atisInstantPollInFlight = false; });
}, ctx.APPROACH_ATIS_POLL_MS);
ctx.sentenceHelper = null;
setInterval(updateTime, 1000);
window.__atasoftMainAirportValue = () => ctx.airportSelector ? ctx.airportSelector.value : null;
window.__atasoftRunwayOccupancy = () => getRunwayOccupancy();
window.__atasoftSelectAircraft = (id) => selectAircraftById(id);
window.__atasoftCurrentSelectedId = () => ctx.curentAircraftId;
window.ATC24RadarBridge = {
    getAircraft: () => ctx.aircraftData,
    getSelectedId: () => ctx.curentAircraftId,
    select: (id) => selectAircraftById(id),
    // Read-only field wind for the live runway queue. It uses the same
    // resolver as the top-bar readout, so the queue and the wind badge cannot
    // disagree, and it sends no request.
    getAirportWind: (icao) => getAirportWind(icao),
    // ATASOFT v8.8.0: TOOLS -> GHOST 30 S. A separate faint layer; the normal
    // Trail mode keeps its own setting and drawing path.
    setGhostTrack: (on) => {
        ctx.ghostTracksEnabled = Boolean(on);
        try { localStorage.setItem('atasoft_ghost_track', ctx.ghostTracksEnabled ? '1' : '0'); } catch (_) {}
        drawGhostTracks(ctx.aircraftData);
        return ctx.ghostTracksEnabled;
    },
    getGhostTrack: () => ctx.ghostTracksEnabled,
    // ATASOFT v6.1.9: src/replayScope.js plays a recording on this map; this
    // flag stops the live follow camera from overwriting its viewBox.
    setReplayMode: (on) => {
        ctx.replayMode = Boolean(on);
        if (ctx.replayMode) {
            const ghost = document.getElementById('ghost-tracks-layer');
            if (ghost) ghost.textContent = '';
        }
    },
    // ATASOFT v7.0.4: replay draws its labels and aircraft symbols at the same
    // fixed screen size as the live scope. It needs the scope's own scale and
    // label size; reading them here is what keeps the two pixel-identical at
    // every zoom instead of re-deriving a lookalike from the viewBox.
    getScopeMetrics: () => ({
        zoom: ctx.currentZoom,
        pxPerUnit: mapPixelsPerUnit(),
        labelPx: ctx.labelFontSize,
        fitWidth: ctx.radarFitWidth,
    }),
    setScopeZoom: (zoom) => setScopeZoom(zoom),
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
        const icaoCode = getAirlineIcao(id, state) || ctx.callsignMap.get(carrier) || carrier;
        const fplCallsign = fp && typeof fp.callsign === 'string' ? fp.callsign.trim() : '';
        const callsign = (ctx.showFplCallsignOnRadar && fplCallsign ? fplCallsign : icaoCode + number);
        let color = 'white';
        if (fp) {
            if (ctx.currentStations.has(fp.departing)) color = '#48b8fb';
            if (ctx.currentStations.has(fp.arriving)) color = '#fce241';
            if (fp.flightrules == 'VFR' && (ctx.currentStations.has(fp.departing) || ctx.currentStations.has(fp.arriving))) {
                color = '#48fb99ff';
            }
        }
        return { callsign, color, logoUrl: getAirlineLogoUrl(id, state) };
    },
};
window.__atasoftRefreshSelectedPanel = () => {
    if (!ctx.curentAircraftId || !ctx.aircraftData[ctx.curentAircraftId]) return;
    updateOverlay(ctx.curentAircraftId, ctx.aircraftData[ctx.curentAircraftId]);
};
ctx.FP_EMPTY_VALUES = new Set(['', 'n/a', 'n.a.', 'na', 'none', 'nil', 'null', 'undefined', '-', '--', '---']);
ctx.aircraftPhotoCache = new Map();
ctx.aircraftPhotoRequestToken = 0;
ctx.AIRCRAFT_PHOTO_FAMILIES = {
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
ctx.airportSelector.addEventListener('change', () => {
    document.getElementById('airport-dropdown-app').value = ctx.airportSelector.value
    // ATASOFT: re-scope the alert engine to the field that is now open, and
    // move the wind readout straight away. Waiting for the next 3 s data poll
    // left the previous airport's alerts and wind on screen (and its sounds
    // armed) for a few seconds after the switch.
    activateStation(ctx.airportSelector.value);
    // Refresh boards and the watched station set now instead of waiting for
    // the ATIS response; a failed ATIS fetch used to leave currentStations on
    // the previous airport and keep its filed-plan alerts alive.
    updateAirportSelector();
    setWinds();
    fetchAtisLetter(ctx.airportSelector.value);
});
document.getElementById('airport-dropdown-app').addEventListener('change', () => {
    loadApproachList(document.getElementById('airport-dropdown-app').value);
    ctx.airportSelector.value = document.getElementById('airport-dropdown-app').value
    updateAirportSelector()
});
ctx.NEUTRAL_GROUND_OFFSET = { zoom: 1, x: 0, y: 0, r: 0 };
ctx.groundChartElements = new Map();
ctx.groundChartPending = new Map();
ctx.GROUND_CHART_STAGGER_MS = 120;
ctx.groundChartQueueTimer = null;
ctx.groundChartQueueRunning = false;
ctx.timeButton.addEventListener('click', () => {
    ctx.zuluTime = !ctx.zuluTime;
    ctx.timeButton.textContent = ctx.zuluTime ? 'UTC' : 'LOCAL';
    updateTime();
});
ctx.airspaceBoundsCheck.addEventListener('change', () => {
    ctx.settingsAirspaceBounds = ctx.airspaceBoundsCheck.checked;
    // boundaries.svg is fetched and injected asynchronously (see below), so
    // this may run before it exists - guard instead of throwing.
    const boundsSvg = document.getElementById('boundaries-svg');
    if (boundsSvg) boundsSvg.style.display = ctx.settingsAirspaceBounds ? 'block' : 'none';
    try { localStorage.setItem('atasoft_airspace_bounds', String(ctx.settingsAirspaceBounds)); } catch (_) {}
});
ctx.fontSizeInput.addEventListener('change', () => {
    ctx.labelFontSize = clampLabelPx(parseFloat(ctx.fontSizeInput.value) / 10);
    try { localStorage.setItem('atasoft_font_size', String(ctx.labelFontSize)); } catch (_) {}
    updateAircraftLayer(ctx.aircraftData);
});
ctx.fontSizeInputGround.addEventListener('change', () => {
    ctx.groundLabelFontSize = clampLabelPx(parseFloat(ctx.fontSizeInputGround.value) / 10);
    try { localStorage.setItem('atasoft_font_size_ground', String(ctx.groundLabelFontSize)); } catch (_) {}
    document.querySelectorAll('#ground-container').forEach(cont => {
        updateGroundAircraftLayer(ctx.aircraftData, cont);
    });
});
ctx.groundNmInput.addEventListener('change', () => {
    ctx.labelGroundShowNm = sanitizeGroundShowNm(parseFloat(ctx.groundNmInput.value));
    try { localStorage.setItem('atasoft_ground_show_nm', String(ctx.labelGroundShowNm)); } catch (_) {}
    updateAircraftLayer(ctx.aircraftData);
});
ctx.fixFontSizeInput.addEventListener('change', () => {
    ctx.fixFontSize = parseFloat(ctx.fixFontSizeInput.value) / 10;
    try { localStorage.setItem('atasoft_fix_font_size', String(ctx.fixFontSize)); } catch (_) {}
    if (ctx.settingsDrawFixes) drawFixes();
});
ctx.fixSizeInput.addEventListener('change', () => {
    ctx.fixSize = parseFloat(ctx.fixSizeInput.value) / 10;
    try { localStorage.setItem('atasoft_fix_size', String(ctx.fixSize)); } catch (_) {}
    if (ctx.settingsDrawFixes) drawFixes();
});
ctx.fixColorSelect = document.getElementById('fix-color-mode');
if (ctx.fixColorSelect) {
    ctx.fixColorSelect.value = ctx.fixColorMode;
    ctx.fixColorSelect.addEventListener('change', () => {
        ctx.fixColorMode = ['type', 'classic', 'contrast'].includes(ctx.fixColorSelect.value) ? ctx.fixColorSelect.value : 'type';
        try { localStorage.setItem('atasoft_fix_color_mode', ctx.fixColorMode); } catch (_) {}
        if (ctx.settingsDrawFixes) drawFixes();
    });
}
ctx.fixLabelsToggle = document.getElementById('fix-labels-toggle');
if (ctx.fixLabelsToggle) {
    ctx.fixLabelsToggle.checked = ctx.fixShowLabels;
    ctx.fixLabelsToggle.addEventListener('change', () => {
        ctx.fixShowLabels = ctx.fixLabelsToggle.checked;
        try { localStorage.setItem('atasoft_fix_show_labels', String(ctx.fixShowLabels)); } catch (_) {}
        if (ctx.settingsDrawFixes) drawFixes();
    });
}
ctx.fixTypeLabelsToggle = document.getElementById('fix-type-labels-toggle');
if (ctx.fixTypeLabelsToggle) {
    ctx.fixTypeLabelsToggle.checked = ctx.fixShowTypes;
    ctx.fixTypeLabelsToggle.addEventListener('change', () => {
        ctx.fixShowTypes = ctx.fixTypeLabelsToggle.checked;
        try { localStorage.setItem('atasoft_fix_show_types', String(ctx.fixShowTypes)); } catch (_) {}
        if (ctx.settingsDrawFixes) drawFixes();
    });
}
ctx.groundAircraftButton.addEventListener('click', () => {
    ctx.groundAircraftHidden = !ctx.groundAircraftHidden;
    document.querySelectorAll('.aircraft-group').forEach(group => {
        group.style.display = ctx.groundAircraftHidden && group.getAttribute('isOnGround') == 'true' ? 'none' : 'block';
    });
    ctx.groundAircraftButton.style.background = !ctx.groundAircraftHidden ? '#3e3e3e' : '#303030';
    ctx.groundAircraftButton.style.border = !ctx.groundAircraftHidden ? '3px solid #4B5DA3' : 'none';
});
ctx.groundButton.addEventListener('click', () => {
    // 9.1.3: GROUND toggles the split ground view. The radar stays on the
    // left with its own zoom/pan; the ground radar opens on the right.
    toggleGroundView(ctx.airportSelector.value);
});
ctx.displayButton.addEventListener('click', () => {
    // The side display and the ground split share the right half; opening
    // one closes the other instead of stacking two panes.
    if (isGroundViewOpen()) closeGroundView();
    if (ctx.sideDisplay.style.width == '100vw') {
        expandCollapse();
        return;
    }
    if (ctx.container.style.width == '50vw') {
        ctx.displayButton.style.left = '10px';
        ctx.container.style.width = '100vw';
        ctx.sideDisplay.style.width = '0';
        ctx.fullWideButton.style.display = 'none';
        ctx.sidePanelContent.style.display = 'none';
        ctx.resizer.style.width = '0';
        ctx.displayButton.innerText = '▶';
    } else {
        ctx.displayButton.style.left = `${(window.innerWidth / 2) + 10}px`;
        ctx.container.style.width = '50vw';
        ctx.sideDisplay.style.width = '50vw';
        ctx.fullWideButton.style.display = 'block';
        ctx.sidePanelContent.style.display = 'flex';
        ctx.resizer.style.width = '1px';
        ctx.displayButton.innerText = '◀';
    }
});
ctx.fullWideButton.addEventListener('click', () => {
    expandCollapse();
});
ctx.sideButton1.addEventListener('click', () => {
    const sideWindow1 = document.getElementById('side-window-1');
    const sideWindow2 = document.getElementById('side-window-2');
    sideWindow1.style.height = sideWindow1.style.height == '50%' ? '100%' : '50%';
    sideWindow2.style.display = sideWindow2.style.display == 'flex' ? 'none' : 'flex';
    ctx.sideButton1.innerHTML = ctx.sideButton1.innerHTML == '▼' ? '▲' : '▼';
});
ctx.sideButton2.addEventListener('click', () => {
    const sideWindow1 = document.getElementById('side-window-1');
    const sideWindow2 = document.getElementById('side-window-2');
    sideWindow2.style.height = sideWindow2.style.height == '100%' ? '50%' : '100%';
    sideWindow1.style.display = sideWindow1.style.display == 'none' ? 'flex' : 'none';
    ctx.sideButton2.innerHTML = ctx.sideButton2.innerHTML == '▼' ? '▲' : '▼';
});
ctx.settingsButton.addEventListener('click', toggleSettingsPanel);
ctx.settingsButton.setAttribute('role', 'button');
ctx.settingsButton.setAttribute('tabindex', '0');
ctx.settingsButton.setAttribute('aria-label', 'Open radar settings');
ctx.settingsButton.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    toggleSettingsPanel();
});
ctx.settingsTopButton = document.getElementById('settings-top-button');
if (ctx.settingsTopButton) ctx.settingsTopButton.addEventListener('click', toggleSettingsPanel);
ctx.atcData = [];
ctx.atcRosterLoadedAt = 0;
ctx.ATC_ROSTER_STALE_MS = 20000;
ctx.atcPollingInterval = null;
ctx.openAtcPopoverAirport = null;
ctx.lastStaffedOnline = null;
ctx.lastQueuePlace = new Map();
ctx.mapPostureHoverOpen = false;
document.addEventListener('DOMContentLoaded', initMapHoverPreview);
window.addEventListener('load', initMapHoverPreview);
if (document.readyState !== 'loading') initMapHoverPreview();
ctx.mapDecorRedrawHandle = 0;
ctx.ATC_NAME_KEY = 'atasoft_atc_name';
ctx.AMENDMENT_COLUMNS = ['climb', 'fl', 'rwy', 'sid', 'stand', 'rmk', 'squawk'];
setFlightBoardClaimProvider(atcClaimFor);
ctx.CLAIM_APPLIED_KEY = 'atasoft_claim_applied_v1';
ctx.pendingLostClaims = new Set();
ctx.heldClaimKeys = null;
ctx.atcNameInput = document.getElementById('atasoft-atc-name');
if (ctx.atcNameInput) {
    ctx.atcNameInput.value = localAtcName();
    const commitName = () => {
        const clean = setLocalAtcName(ctx.atcNameInput.value);
        ctx.atcNameInput.value = clean;
        applyAmendmentLocks();
        refreshAutoSquawkButtons();
        // ATASOFT: the scope alerts are scoped by this name, so the position is
        // re-resolved at once and the sector re-armed silently (a new name must
        // not chime for traffic that is already inside it).
        ctx.scopeNoPositionNotices.clear();
        ctx.scopeAirspaceWatcher.setActive(false);
        renderScopeMarks(ctx.aircraftData);
        // A new identity is a different claim: forget what the previous name was
        // set up for and let the current one configure the radar (if it holds a
        // position on the list we already have).
        forgetAppliedClaims();
        resetHeldClaims();
        handleAtcClaims();
    };
    ctx.atcNameInput.addEventListener('change', commitName);
    ctx.atcNameInput.addEventListener('blur', commitName);
    ctx.atcNameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commitName(); } });
}
updateClaimStatus();
ctx.atcButton = document.getElementById('atc-button');
if (ctx.atcButton) {
    ctx.atcButton.addEventListener('click', () => {
        const overlay = document.getElementById('atc-overlay');
        if (!overlay) return;
        overlay.classList.toggle('show');
        overlay.style.zIndex = getHighestZIndex() + 1;
    });
}
if (!ctx.ATASOFT_GUEST) {
    fetchControllers();
    ctx.atcPollingInterval = setInterval(fetchControllers, 8000);
}
document.addEventListener('click', () => {
    if (ctx.openAtcPopoverAirport) { ctx.openAtcPopoverAirport = null; renderAtcMapLabels(ctx.atcData); }
});
document.getElementById('min-tool').addEventListener('click', () => {
    ctx.settingsMinToolbar = document.getElementById('min-tool').checked;
    try { localStorage.setItem('atasoft_min_toolbar', String(ctx.settingsMinToolbar)); } catch (_) {}
    // A class, not an inline cssText rewrite: the old inline branch had a
    // `right 0` typo and erased every responsive/top-bar rule on toggle. The
    // class keeps the compact look while leaving layout to the stylesheet.
    const topBar = document.getElementById('top-bar');
    if (topBar) topBar.classList.toggle('is-minimal', ctx.settingsMinToolbar);
});
ctx.sentenceHelperToggle = document.getElementById('sentence-helper-toggle');
if (ctx.sentenceHelperToggle) {
    ctx.sentenceHelperToggle.addEventListener('change', () => {
        const on = setSentenceHelperEnabled(ctx.sentenceHelperToggle.checked);
        const helper = initSentenceHelper();
        // The helper caches its own on/off flag (so the once-a-second panel
        // refresh does not re-read storage on every pass), which means turning
        // the setting ON has to reach it here - otherwise the toggle only took
        // effect after a reload, and the panel looked like it ignored it.
        helper.setEnabled(on);
        helper.clear();
        if (on && ctx.curentAircraftId && ctx.aircraftData[ctx.curentAircraftId]) {
            helper.render(ctx.curentAircraftId, ctx.aircraftData[ctx.curentAircraftId]);
        }
    });
}
document.getElementById('fix-button').addEventListener('click', () => {
    ctx.settingsDrawFixes = document.getElementById('fix-button').checked;
    try { localStorage.setItem('atasoft_draw_fixes', String(ctx.settingsDrawFixes)); } catch (_) {}
    if (document.getElementById('fix-button').checked) {
        drawFixes();
    } else {
        document.querySelectorAll('.fix-svg').forEach(el => el.remove());
    }
})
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
window.addEventListener('load', () => {
    loadRunwayOptions();
    MultiselectDropdown();
});
ctx.hoveredVector = null;
ctx.vectorStart = document.getElementById('vector-start');
ctx.vectorClear = document.getElementById('vector-clear');
ctx.vectorColor = document.getElementById('vector-color');
ctx.vectorDistance = document.getElementById('vector-distance');
ctx.vectorDirOnly = document.getElementById('vector-direction-only');
ctx.doVectorDelete = true;
ctx.vectorStart.addEventListener('click', () => {
    ctx.vectorStart.innerHTML = ctx.vectorStart.innerHTML == 'Start' ? 'Stop' : 'Start';
    ctx.doVectorDelete = ctx.doVectorDelete ? false : true;
});
ctx.vectorClear.addEventListener('click', () => {
    document.getElementById('vector-container').innerHTML = '';
    ctx.isMeasuring = false;
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Delete') {
        if (ctx.hoveredVector) {
            ctx.hoveredVector.remove();
            ctx.hoveredVector = null;
        }

        if (ctx.isMeasuring) {
            document.getElementById('vector-container').querySelector('.vector')?.remove();
            ctx.isMeasuring = false;
        }
    }
    if (e.key === 'Escape') {
        if (ctx.isMeasuring) {
            document.getElementById('vector-container').querySelector('.vector')?.remove();
            ctx.isMeasuring = false;
        }
    }
});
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
document.getElementById('atis-gen-button').addEventListener('click', () => {
    generateATIS();
    copyATIS();
})
document.getElementById('atis-overlay').querySelectorAll('input, select, textarea').forEach(el => {
    el.addEventListener('input', generateATIS);
    el.addEventListener('change', generateATIS);
});
ctx.WIND_GROUND_RADIUS_NM = 2;
ctx.WIND_ANY_RADIUS_NM = 8;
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
                openGroundView(ctx.airportSelector.value);
            } else if (id == 'charts-button') {
                addAirportChart(button.parentElement);
            } else if (id == 'soundlog-button') {
                // ATASOFT: what every tone means, plus the ones this session has
                // actually played. Rendered from the store, so closing the panel
                // (which removes its DOM) does not lose the record.
                renderSoundLogPanel(button.parentElement, ctx.soundLog);
            }
        });
    });
});
ctx.atasoftStatusDot = document.querySelector('#atasoft-status .atasoft-status__dot');
ctx.atasoftStatusLabel = document.querySelector('#atasoft-status .atasoft-status__label');
ctx.atasoftLastSuccess = 0;
setInterval(() => {
    // A hidden tab is not "stale" - there is nothing on screen to be stale,
    // and its slow poll rate (DATA_POLL_HIDDEN_MS) would otherwise flip this
    // indicator every time the window is minimised.
    if (document.hidden) return;
    if (ctx.atasoftLastSuccess && Date.now() - ctx.atasoftLastSuccess > 15000) {
        setAtasoftStatus('stale');
    }
}, 5000);
ctx.isFetchingData = false;
ctx.DATA_POLL_FAST_MS = 500;
ctx.DATA_POLL_SLOW_MS = 1500;
ctx.DATA_POLL_BACKOFF_MAX_MS = 15000;
ctx.DATA_POLL_HIDDEN_MS = 5000;
ctx.DATA_POLL_RECOVERY_OK_COUNT = 2;
ctx.dataPollIntervalMs = ctx.DATA_POLL_FAST_MS;
ctx.dataPollOkStreak = 0;
ctx.DATA_FETCH_TIMEOUT_MS = 4000;
ctx.DATA_FETCH_RECONNECT_AFTER = 2;
ctx.dataFetchFailStreak = 0;
ctx.autoFollowOwnFlightDone = false;
setTimeout(dataPollLoop, 250);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fetchData();
});
if (!ctx.ATASOFT_GUEST) startFplBrowserFeed();
window.__atasoftFplFeedState = fplBrowserFeedState;
ctx.approachListRequestSeq = 0;
ctx.approachListFiles = [];
ctx.approachListIcao = '';
document.getElementById('approach-search')?.addEventListener('input', () => {
    if (!ctx.approachListIcao) return;
    renderApproachToggles(ctx.approachListIcao, ctx.approachListRequestSeq);
});
ctx.departuresElements = {};
ctx.departuresTimestamps = {};
ctx.stripsElements = { departures: {}, arrivals: {} };
ctx.stripCleared = new Set();
ctx.arrivalsElements = {};
ctx.arrivalsTimestamps = {};
ctx.OPS_FIELD_BY_COLUMN = {
    climb: 'fl', fl: 'fl', squawk: 'squawk', rwy: 'rwy', sid: 'sid', stand: 'stand', rmk: 'rmk', c: 'cleared',
    callsign: 'callsign', arrival: 'arr', from: 'dep',
};
ctx.OPS_SYNCED_COLUMNS = ['callsign', 'arrival', 'from', 'climb', 'fl', 'squawk', 'rwy', 'sid', 'stand', 'rmk'];
ctx.LEVEL_MATCH_FT = 200;
ctx.aircraftElements = {};
ctx.aircraftMotion = new Map();
ctx.aircraftMotionFrame = 0;
ctx.replayMode = false;
ctx.radarFitWidth = 0;
ctx.aircraftMotionTick = 0;
ctx.AIRCRAFT_MOTION_STALE_MS = 600;
ctx.RADAR_GLYPH_SCALE = 1.0;
ctx.GROUND_GLYPH_SCALE = 0.65;
ctx.RADAR_LABEL_OFFSET = 7.6;
ctx.RADAR_LABEL_CLEARANCE = 1.6;
ctx.GLYPH_STROKE_PX = 0.7;
ctx.GLYPH_STROKE_COLOR = '#9a7412';
ctx.ROTOR_DURATION = 0.9;
document.addEventListener('mousemove', (e) => {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    if (ctx.isDraggingLabel.bool && ctx.isDraggingLabel.label && ctx.isDraggingLabel.group) {
        labelMove(e, ctx.isDraggingLabel.label, svg, ctx.isDraggingLabel.group, ctx.isDraggingLabel.start);
    }
    if (ctx.isMeasuring) {
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const svgP = pt.matrixTransform(svg.getScreenCTM().inverse());
        updateMeasuringTool(svgP.x, svgP.y);
    }
});
document.addEventListener('mouseup', () => { ctx.isDraggingLabel.bool = false; });
document.addEventListener('wheel', (e) => {
    const svg = document.getElementById('map-svg');
    if (!svg || !svg.contains(e.target)) return;
    if (!Object.keys(ctx.aircraftElements).length) return;
    reflowAircraftLabels();
    refreshMapDecorationsForZoom();
    const trailUnit = getWorldUnitsPerPixel();
    document.querySelectorAll('.trail-segment').forEach(seg => {
        seg.setAttribute('stroke-width', 1.4 * trailUnit);
        if (seg.dataset.ground === '1') seg.setAttribute('stroke-dasharray', `${3 * trailUnit},${2.5 * trailUnit}`);
    });
}, { passive: true });
ctx.labelDeconflictPending = false;
ctx.lastLabelScale = 0;
window.addEventListener('resize', () => {
    const mapSvg = document.getElementById('map-svg');
    updateAircraftLayer(ctx.aircraftData, mapSvg);
    reflowAircraftLabels();
    refreshFixPresentation();
});
setInterval(ensureLabelScale, 250);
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
ctx.RANGE_RING_NM = [1, 2.5, 5, 10, 20];
ctx.RANGE_RING_LABEL_PX = 10;
ctx.RANGE_RING_MIN_PX = 65;
ctx.RUNWAY_AID_LENGTH_NM = APPROACH_LINE_NM;
ctx.RUNWAY_AID_CONE_NM = 8;
ctx.RUNWAY_AID_CONE_HALF_ANGLE_DEG = 5;
ctx.RUNWAY_AID_COLOR = '#8c98a6';
ctx.runtimeRunwayThresholds = {};
ctx.approachLines = createApproachLines({
    thresholds: RunwayThresholds,
    airports: ctx.airportBounds,
    live: () => ctx.runtimeRunwayThresholds,
});
window.__atasoftRunwayThresholds = () => ctx.runtimeRunwayThresholds;
ctx.runwayAidsAirport = null;
ctx.runwayAidsLastScale = null;
ctx.runwayNumbersRedrawQueued = false;
ctx.runwayNumbersLastScale = 0;
window.addEventListener('resize', () => {
    if (ctx.runwayAidsEnabled.size) redrawAllRunwayAids();
});
(function setupCallsignSearch() {
    const input = document.getElementById('callsign-search');
    const btn = document.getElementById('callsign-search-btn');
    if (!input || !btn) return;

    function runSearch() {
        const query = input.value.trim().toLowerCase();
        if (!query) return;

        // ATASOFT v10.0.0: an airport code or name opens the airport overview.
        const airportCode = findAirportMatch(query);
        if (airportCode) {
            openAirportOverview(airportCode);
            input.style.borderColor = '';
            return;
        }

        let matchId = null;
        const cleanQueryEarly = query.replace(/[^a-z0-9]/g, '');

        // 1st priority: the callsign filed in the flight plan. Some pilots file
        // their own (FPL callsign Delta-39W on a plane whose radar key is
        // Delta-3454), so "39W", "delta-39w" and "Delta39w" must all find it.
        // Exact match on the whole callsign (with or without the carrier), or
        // on its flight-number part. If several planes match, the newest plan wins.
        if (cleanQueryEarly.length >= 2) {
            let bestFiledAt = -1;
            for (const id of Object.keys(ctx.aircraftData)) {
                const fp = ctx.aircraftData[id].flightPlan;
                const fplCallsign = fp && typeof fp.callsign === 'string' ? fp.callsign.trim() : '';
                if (!fplCallsign) continue;

                // carrier + flight part, with or without a separator (Delta-39W / Delta39W)
                const fplSplit = fplCallsign.match(/^([A-Za-z]+)[\s_-]*(.*)$/);
                const fplCarrier = fplSplit ? fplSplit[1] : fplCallsign;
                const fplNumber = fplSplit ? fplSplit[2] : '';
                const cleanFpl = fplCallsign.toLowerCase().replace(/[^a-z0-9]/g, '');
                const radioName = (ctx.callsignMap.get(fplCarrier) || fplCarrier || '').toLowerCase();
                const icao = (getAirlineIcao(fplCallsign, ctx.aircraftData[id]) || '').toLowerCase();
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
            for (const id of Object.keys(ctx.aircraftData)) {
                const info = ctx.aircraftData[id] || {};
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
                const resolvedType = ctx.acftTypeMap.get(info.aircraftType) || ctx.acftTypeMap.get(fp.aircraft) || '';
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

        for (const id of (matchId ? [] : Object.keys(ctx.aircraftData))) {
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
            const radioName = (ctx.callsignMap.get(carrier) || carrier || '').toLowerCase();
            const icao = (getAirlineIcao(id, ctx.aircraftData[id]) || '').toLowerCase();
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
        const selectorCodes = Array.from(ctx.airportSelector.options)
            .map(o => o.value)
            .filter(v => /^[A-Z]{4}$/.test(v));
        // 9.1.0: the chart library lists every airport with an original plate
        // in the catalogue (31 fields, 63 original charts), not only the fields
        // in the radar selector.
        fetch(`${ctx.apiBase}/api/charts`)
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
        if (ctx.infoOverlay) ctx.infoOverlay.classList.remove('show');
        ctx.curentAircraftId = null;
        ctx.followSelectedAircraft = false;
        hideCentreRoutePanel();
        setSelectedAircraftVisual(null);
        clearTrailsExceptSelected();
        overlay.classList.add('show');
    });
    closeBtn.addEventListener('click', () => overlay.classList.remove('show'));
    lightboxClose.addEventListener('click', () => lightbox.classList.remove('show'));
    lightbox.addEventListener('click', e => { if (e.target === lightbox) lightbox.classList.remove('show'); });
})();
initEmergencyModule();
ctx.shiftReportData = () => ({
    ...ctx.shiftTracker.snapshot(),
    station: ctx.airportSelector ? ctx.airportSelector.value : '----',
    controller: (window.ATASOFT_SESSION && (window.ATASOFT_SESSION.name || window.ATASOFT_SESSION.username)) || 'Controller',
});
initShiftReportModule({
    getReport: () => buildShiftReport(ctx.shiftReportData()),
});
initPositionHistoryModule({
    getSession: () => ({ ...ctx.shiftReportData(), endedAt: Date.now() }),
});
initTrafficHeatmapModule({});
initTeamModeModule({ getStation: () => (ctx.airportSelector ? ctx.airportSelector.value : '----') });
initTrainingModeModule({});
initRadarTheme();
initSuggestedSettingsButton();
initAutoSquawkButtons();
initAtasoftRadarAids();
ctx.hdgTool = { enabled: false, target: null, nodes: null, scheduled: false };
(function initHdgTool() {
    const btn = document.getElementById('hdg-button');
    if (!btn) return;
    btn.addEventListener('click', () => {
        ctx.hdgTool.enabled = !ctx.hdgTool.enabled;
        if (!ctx.hdgTool.enabled) ctx.hdgTool.target = null;
        btn.classList.toggle('menu-button-active', ctx.hdgTool.enabled);
        btn.setAttribute('aria-pressed', ctx.hdgTool.enabled ? 'true' : 'false');
        drawHdgTool();
        scheduleHdgFrame();
    });
    // Click anywhere on the radar map to set the aim point.
    document.addEventListener('click', (e) => {
        if (!ctx.hdgTool.enabled) return;
        const svg = document.getElementById('map-svg');
        if (!svg || !svg.contains(e.target)) return;
        const pt = svg.createSVGPoint();
        pt.x = e.clientX; pt.y = e.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        ctx.hdgTool.target = { x: p.x, y: p.y };
        drawHdgTool();
        scheduleHdgFrame();
    });
    // Escape clears the vector without leaving the tool.
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && ctx.hdgTool.target) {
            ctx.hdgTool.target = null;
            drawHdgTool();
        }
    });
    // New feed data redraws immediately; the frame loop keeps it smooth between polls.
    window.addEventListener('atasoft:feed', () => { if (ctx.hdgTool.enabled && ctx.hdgTool.target) drawHdgTool(); });
})();
(function initV101HdgHook() {
    window.addEventListener('atasoft:v101-hdg', (event) => {
        const heading = Number(event.detail && event.detail.heading);
        const targetId = ctx.curentAircraftId || String((event.detail && event.detail.id) || '');
        const ac = targetId ? ctx.aircraftData[targetId] : null;
        if (!ac || !ac.position || !Number.isFinite(heading)) return;
        const rad = heading * Math.PI / 180;
        const reach = 20 * ctx.NM_TO_UNITS;
        const ax = Number(ac.position.x) / 100;
        const ay = Number(ac.position.y) / 100;
        ctx.hdgTool.enabled = true;
        ctx.hdgTool.target = { x: ax + Math.sin(rad) * reach, y: ay - Math.cos(rad) * reach };
        const btn = document.getElementById('hdg-button');
        if (btn) {
            btn.classList.add('menu-button-active');
            btn.setAttribute('aria-pressed', 'true');
        }
        drawHdgTool();
        scheduleHdgFrame();
    });
})();
document.addEventListener('mousemove', (e) => {
    if (ctx.isDraggingGroundLabel.bool && ctx.isDraggingGroundLabel.label && ctx.isDraggingGroundLabel.group) {
        const svg = ctx.isDraggingGroundLabel.label.ownerSVGElement;
        if (svg) labelGroundMove(e, ctx.isDraggingGroundLabel.label, svg, ctx.isDraggingGroundLabel.group, ctx.isDraggingGroundLabel.start);
    }
});
document.addEventListener('mouseup', () => { ctx.isDraggingGroundLabel.bool = false; });
document.addEventListener('wheel', (e) => {
    const target = e.target;
    const svg = target && (target.ownerSVGElement || (target.closest && target.closest('svg')));
    if (!svg || !svg.closest || !svg.closest('#ground-container')) return;
    if (!Object.keys(ctx.groundAircraftElements).length) return;
    for (const [id, g] of Object.entries(ctx.groundAircraftElements)) {
        const ac = ctx.aircraftData[id];
        if (g && g.parentNode && ac && (ac.isOnGround || ac.isTaxiing)) {
            updateGroundLabel(g, ac, id);
            updateGroundConnector(g);
        }
    }
}, { passive: true });
ctx.atasoftPredictedTrackVisible = false;
ctx.atasoftPredictedTrackMinutes = 2;
ctx.ATASOFT_PREDICTED_NM_TO_UNITS = 33.0714286;
window.ATASOFT_OPS = {
    snapshot: atasoftOpsSnapshot,
    getControllers: atasoftOpsControllers,
    setPredictedTrack(enabled, minutes) {
        ctx.atasoftPredictedTrackVisible = !!enabled;
        ctx.atasoftPredictedTrackMinutes = [1, 2, 3, 5].includes(Number(minutes)) ? Number(minutes) : 2;
        atasoftDrawPredictedTracks();
    },
};
setInterval(atasoftDrawPredictedTracks, 800);
window.dispatchEvent(new Event('atasoft:ops-ready'));
window.ATASOFT_OPEN_AIRPORT = openAirportOverview;
setTimeout(() => { restoreGroundView(ctx.airportSelector ? ctx.airportSelector.value : ''); }, 0);
window.addEventListener('atasoft:atis', () => { if (document.getElementById('map-svg')) renderAtcMapLabels(ctx.atcData); });
window.addEventListener('atasoft:station', () => { if (document.getElementById('map-svg')) renderAtcMapLabels(ctx.atcData); });
window.ATASOFT_TOPBAR = initTopbar({
    getStation: () => (ctx.airportSelector ? ctx.airportSelector.value : ''),
    getFrequencies: (icao) => (airportInfo[icao] && airportInfo[icao].frequency) || {},
    getAtis: (icao) => {
        let entry = null;
        try { entry = getPublishedAtisFor(icao); } catch (_) { entry = null; }
        if (entry) return entry;
        const station = String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase();
        if (station === String(icao || '').toUpperCase() && ctx.currentAtisCode) {
            return { airport: station, letter: ctx.currentAtisCode, content: '' };
        }
        return null;
    },
    onAirport: (icao) => openAirportOverview(icao),
});
try {
    if (window.ATASOFT_TOPBAR) {
        window.ATASOFT_TOPBAR.setAircraft(ctx.aircraftData);
        window.ATASOFT_TOPBAR.setControllers(ctx.atcData);
    }
} catch (_) {}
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
