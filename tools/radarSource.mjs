// Reads the radar entry source plus every module split out of src/main.js.
// Static verify scripts used to read src/main.js only; after the v10 modular
// split the same assertions must cover the whole radar source surface. The
// shared context prefix (ctx.) and export keywords are normalized back to the
// original monolithic source shape so existing assertions keep their meaning.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const radarFiles = [
  'main.js',
  'radarContext.js',
  'panel.js',
  'badge.js',
  'telemetry.js',
  'hover.js',
  'toast.js',
  'drawer.js',
  'split.js',
  'radarCore.js',
  'radarBoot.js',
];
const constNames = new Set(["ATASOFT_GUEST","container","timeDisplay","timeButton","displayButton","resizer","groundButton","groundAircraftButton","airportSelector","infoOverlay","fullWideButton","sideDisplay","sidePanelContent","sideButton1","sideButton2","settingsButton","airspaceBoundsCheck","fontSizeInput","fontSizeInputGround","fixFontSizeInput","fixSizeInput","groundNmInput","CHART_PINK","PINK_LABEL_LAYERS","PINK_SHAPE_LAYERS","CHART_LINE","CHART_PAVEMENT_FILL","CHART_RAMP_FILL","CHART_PANEL_TAXIWAY_LINE","CHART_PANEL_TAXIWAY_FILL","CHART_LABEL_MIN_PX","CHART_LABEL_MAX_PX","TAXIWAY_LABEL_MIN_PX","TAXIWAY_LABEL_MAX_PX","TAXIWAY_LABEL_COLOR","TAXIWAY_LINE_COLOR","RUNWAY_NUMBER_PX","RUNWAY_NUMBER_INSET_PX","RUNWAY_NUMBER_HALO_PX","RUNWAY_NUMBER_MIN_CHART_PX","RUNWAY_NUMBER_LAYER_ID","CHART_STROKE_PX","CHART_PRESENTATION_TICK_MS","chartScaleTargets","airlineMap","acftTypeMap","callsignMap","airlineRegistry","airlineRegistryByAlias","stationMap","aircraftIconMap","aircraftScaleMap","groundOffsetsMap","NM_TO_UNITS","TRAIL_SHORT_POINTS","TRAIL_FADE_MS","TRAIL_FADE_LIMIT","fadingTrails","SPEED_VECTOR_MAX_NM","runwayAidsEnabled","runwayAidsAuto","runwayAidsManual","atisApproachDismissed","scratchpadNotes","apiBase","DEFAULT_AIRLINE_LOGOS","airportBounds","previousAltitude","verticalStateMap","inFlightSVG","onGroundSVG","fixSVG","vortacSVG","vordmeSVG","PORT","MAP_MAX_ZOOM_IN_NM","MAP_MAX_ZOOM_IN_WIDTH","LABEL_PX_MIN","LABEL_PX_MAX","LABEL_PX_DEFAULT","LABEL_BADGE_W_PX","LABEL_BADGE_H_PX","failedLogoUrls","LOGO_RETRY_MS","LABEL_BADGE_GAP_PX","LABEL_CALLSIGN_ASCENT_EM","LABEL_OFFSET_PX","LABEL_CLEARANCE_PX","LABEL_DROP_PX","LABEL_GROUND_SHOW_NM_DEFAULT","LEGACY_DEFAULT_LABEL_FONT_SIZES","LABEL_GROUND_SHOW_NM_MAX","autoSquawkAssigner","aircraftTrails","trailSegmentCounts","maxTrailLength","scopeAirspaceWatcher","SCOPE_TOAST_MS","scopeToasts","soundLog","SOUND_CARD_TITLES","SOUND_KINDS_WITH_OWN_CARD","postedGoArounds","trafficCards","trafficCardsClosed","centreAdviceCards","centreAdviceClosed","scopeMarks","SCOPE_MARK_MS","SCOPE_MARK_RADIUS_PX","SCOPE_ATIS_POLL_MS","SCOPE_ATIS_LIST_PATH","AIRSPACE_POSITIONS","scopeNoPositionNotices","APPROACH_HANDOFF_POSITIONS","APPROACH_WATCH_POSITIONS","GO_AROUND_POSITIONS","approachWatcher","outboundFieldCache","handoffWatcher","handoffPanelRows","escapeHandoffText","runwayChangeWatcher","shiftTracker","fplWatcher","fplDepWatcher","routePreviewFixIndex","routePreview","routeDeviationWatcher","routeDeviatedIds","APPROACH_ATIS_POLL_MS","FP_EMPTY_VALUES","aircraftPhotoCache","AIRCRAFT_PHOTO_FAMILIES","NEUTRAL_GROUND_OFFSET","groundChartElements","groundChartPending","GROUND_CHART_STAGGER_MS","fixColorSelect","fixLabelsToggle","fixTypeLabelsToggle","settingsTopButton","ATC_ROSTER_STALE_MS","lastQueuePlace","ATC_NAME_KEY","AMENDMENT_COLUMNS","CLAIM_APPLIED_KEY","pendingLostClaims","atcNameInput","atcButton","sentenceHelperToggle","vectorStart","vectorClear","vectorColor","vectorDistance","vectorDirOnly","WIND_GROUND_RADIUS_NM","WIND_ANY_RADIUS_NM","atasoftStatusDot","atasoftStatusLabel","DATA_POLL_FAST_MS","DATA_POLL_SLOW_MS","DATA_POLL_BACKOFF_MAX_MS","DATA_POLL_HIDDEN_MS","DATA_POLL_RECOVERY_OK_COUNT","DATA_FETCH_TIMEOUT_MS","DATA_FETCH_RECONNECT_AFTER","stripsElements","stripCleared","OPS_FIELD_BY_COLUMN","OPS_SYNCED_COLUMNS","LEVEL_MATCH_FT","aircraftMotion","AIRCRAFT_MOTION_STALE_MS","RADAR_GLYPH_SCALE","GROUND_GLYPH_SCALE","RADAR_LABEL_OFFSET","RADAR_LABEL_CLEARANCE","GLYPH_STROKE_PX","GLYPH_STROKE_COLOR","ROTOR_DURATION","RANGE_RING_NM","RANGE_RING_LABEL_PX","RANGE_RING_MIN_PX","RUNWAY_AID_LENGTH_NM","RUNWAY_AID_CONE_NM","RUNWAY_AID_CONE_HALF_ANGLE_DEG","RUNWAY_AID_COLOR","runtimeRunwayThresholds","approachLines","shiftReportData","hdgTool","ATASOFT_PREDICTED_NM_TO_UNITS"]);
const letNames = new Set(["activeChartScale","speedVectorEnabled","speedVectorMinutes","trailMode","trailSelectedOnly","showFplCallsignOnRadar","windArrowEnabled","runwayAidsCalibrationMode","approachLinesEnabled","ilsConesEnabled","approachAtisAuto","atisApproachAllowed","lastAtisApproach","airlineLogoMap","adminAircraftImages","fixSize","zuluTime","isDraggingLabel","isDraggingGroundLabel","isDraggingOverlay","currentZoom","groundCurrentZoom","labelGroundShowNm","labelFontSize","groundLabelFontSize","aircraftData","groundAircraftHidden","defaultLabelOffset","groundViewVisible","start","curentAircraftId","manualFlightPlanOverrides","followSelectedAircraft","isMeasuring","measuringline","textStart","textEnd","fixFontSize","settingsAirspaceBounds","settingsMinToolbar","settingsDrawFixes","fixColorMode","fixShowLabels","fixShowTypes","currentAtisCode","measuringLineStart","textDistance","previousChartTransform","groundAircraftElements","target","currentStations","ghostTracksEnabled","scopeAlertSettings","atisInstantPollInFlight","atisWatchField","atisRequestSeq","lastCoverageSignature","approachLineCache","approachStation","filedAirportIndex","handoffStation","lastDensityFlowBusy","routePreviewEnabled","lastScopeZoneKey","sentenceHelper","aircraftPhotoRequestToken","groundChartQueueTimer","groundChartQueueRunning","atcData","atcRosterLoadedAt","atcPollingInterval","openAtcPopoverAirport","lastStaffedOnline","mapPostureHoverOpen","mapDecorRedrawHandle","heldClaimKeys","hoveredVector","doVectorDelete","atasoftLastSuccess","isFetchingData","dataPollIntervalMs","dataPollOkStreak","dataFetchFailStreak","autoFollowOwnFlightDone","approachListRequestSeq","approachListFiles","approachListIcao","departuresElements","departuresTimestamps","arrivalsElements","arrivalsTimestamps","aircraftElements","aircraftMotionFrame","replayMode","radarFitWidth","aircraftMotionTick","labelDeconflictPending","lastLabelScale","runwayAidsAirport","runwayAidsLastScale","runwayNumbersRedrawQueued","runwayNumbersLastScale","atasoftPredictedTrackVisible","atasoftPredictedTrackMinutes"]);

function normalize(source) {
  let text = source.replace(/\bctx\./g, "");
  for (const name of constNames) text = text.replace(new RegExp("^" + name + " = ", "gm"), "const " + name + " = ");
  for (const name of letNames) text = text.replace(new RegExp("^" + name + " = ", "gm"), "let " + name + " = ");
  return text;
}

let cached = null;
export function radarSourceText() {
  if (cached !== null) return cached;
  const raw = radarFiles
    .map((name) => fs.readFileSync(path.join(root, 'src', name), 'utf8'))
    .join('\n');
  cached = normalize(raw);
  return cached;
}
