#pragma once

#include "app.h"
#include "flightplan_window.h"
#include "aircraft_shapes.h"
#include "airline_data.h"
#include "ground_chart_data.h"
#include "ground_chart_labels.h"

#include "map_data.h"
#include "runway_data.h"
#include "shape_lookup.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <unordered_map>
#include <vector>

namespace atc {
namespace radar_detail {

constexpr float NM = SCOPE_NM_UNITS;

extern const AirportPoint AIRPORTS[];

extern const size_t AIRPORT_COUNT;

struct Projection {
    Rect rect;
    float cx;
    float cy;
    float scale;
    const AirportPoint* airport;
    float airportWorldX;
    float airportWorldY;
};

float scopeRadiusPx(const App& app);

Projection makeProjection(App& app, Rect rect);

D2D1_POINT_2F toScreen(const Projection& p, double worldX, double worldY);

Color labelTone(const Aircraft& ac, const std::string& airport);

Color glyphFill(const aircraft::Shape& shape);

Color altitudeTrailColor(double altitude);
int trailColorSampleCount(double altA, double altB, double lengthPx);
int trailHistorySampleCount(double altA, double altB);

bool pointOverAirport(double worldX, double worldY);

void dashedScreenLine(Ui& ui, float x1, float y1, float x2, float y2, Color color, float width);

struct ParsedAircraftKey {
    std::string carrier;
    std::string number;
};

ParsedAircraftKey parseAircraftKey(const std::string& key);

std::string carrierOf(const std::string& key);

std::string logoIcaoFor(const std::string& key);

std::string icaoStyleCallsign(const Aircraft& ac);

bool matchesSearch(const Aircraft& ac, const std::string& query);

float fittedWorldWidth();

void drawGroundCharts(App& app, Ui& ui, const Projection& p);

void drawMap(App& app, Ui& ui, const Projection& p);

void drawFixes(App& app, Ui& ui, const Projection& p);

void drawAirports(App& app, Ui& ui, const Projection& p);

std::string centreFieldFor(const std::string& code, const std::string& currentStation);

void drawPostureBadge(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

struct AtcChipBox { float left = 0, top = 0, right = 0, bottom = 0; };

AtcChipBox atcChipBox(float pointX, float pointY, const std::string& fieldCode, int count, float u, std::vector<AtcChipBox>& placed);

void drawAtcChips(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

void drawApproachAids(App& app, Ui& ui, const Projection& p);

std::vector<int> routeFixIndices(App& app, const std::string& route);

void dashedLine(Ui& ui, D2D1_POINT_2F a, D2D1_POINT_2F b, Color color, float width);

void drawRoutePreviews(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

struct AirportWind { int dir = 0; int spd = 0; bool ok = false; };

AirportWind airportWind(const Snapshot& snap, const AirportPoint* field);

void drawWindArrow(Ui& ui, const Projection& p, const AirportPoint* field, const AirportWind& wind);

void drawHdgTool(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

constexpr float LABEL_EDGE_PAD_PX = 2.0f;

constexpr float LABEL_MARGIN_PX = 3.0f;

constexpr float LABEL_TOUCH_GAP_PX = 0.5f;

constexpr float LABEL_HOME_CLEARANCE_PX = 6.0f;

constexpr float LABEL_HOLD_MS = 800.0f;

constexpr float LABEL_MAX_OFFSET_PX = 96.0f;

constexpr float LABEL_MIN_STEP_PX = 15.0f;

constexpr float LABEL_IMPROVE_FRACTION = 0.20f;

void updateTrailWanted(App& app, const Snapshot& snap, const Projection& p);

void drawAircraft(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

void drawScopeMarks(App& app, Ui& ui, const Projection& p, const Snapshot& snap);

struct FpPalette {
    Color text, dim, label, border, amber, amberLine, green, red, plate;
};

const FpPalette& fpPalette();

constexpr float kFpPad = 10.0f;

constexpr float kFpColW = 152.0f;

constexpr float kFpBoxH = 20.0f;

constexpr float kFpRowStep = 29.0f;

constexpr float kFpBoxDY = 9.0f;

constexpr float kFpFirstY = 38.0f;

void fpLabel(Ui& ui, float x, float y, const wchar_t* text, const FpPalette& c);

void fpDrawBox(Ui& ui, Rect box, const std::string& value, int focusId, int focusField, bool isAuto, bool isError, const FpPalette& c);

struct PanelPlate {
    Color bg;
    Color border;
    Color top;
    Color cell;
    Color cellBorder;
    Color accentHover;
    Color accentRing;
};

PanelPlate aircraftPanelPlate(int mode);

} // namespace radar_detail
} // namespace atc
