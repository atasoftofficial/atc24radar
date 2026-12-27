#include "radar_internal.h"

namespace atc {
namespace radar_detail {

// v10.0.0 scope scale parity: the web scope fits a 40 NM square viewBox
// (width 2 x 20 NM x 33.0714286 = 1322.86 units) into the whole window with
// preserveAspectRatio "xMidYMid meet". The 20 NM ring radius is therefore
// min(window width, window height) / 2: 450 px at 1440x900, 540 px at
// 1920x1080. The desktop scope used 0.44 x min(scope rect) = 326 px at
// 1440x900 (0.725x smaller than the web). Both use the window rule now.
float scopeRadiusPx(const App& app) {
    return 0.5f * (float)std::min(app.ui.width(), app.ui.height());
}

Projection makeProjection(App& app, Rect rect) {
    Projection p;
    p.rect = rect;
    p.cx = rect.cx() + app.panX;
    p.cy = rect.cy() + app.panY;
    p.airport = findAirport(app.airport);
    p.airportWorldX = p.airport ? p.airport->x : 0;
    p.airportWorldY = p.airport ? p.airport->y : 0;
    p.scale = scopePixelsPerUnit(scopeRadiusPx(app), app.range);
    return p;
}

D2D1_POINT_2F toScreen(const Projection& p, double worldX, double worldY) {
    return D2D1::Point2F(
        p.cx + (float)(worldX - p.airportWorldX) * p.scale,
        p.cy + (float)(worldY - p.airportWorldY) * p.scale);
}

Color labelTone(const Aircraft& ac, const std::string& airport) {
    const bool dep = !ac.dep.empty() && ac.dep == airport;
    const bool arr = !ac.arr.empty() && ac.arr == airport;
    if (upper(ac.rules) == "VFR" && (dep || arr)) return Color(0.282f, 0.984f, 0.600f);
    if (arr) return Color(0.988f, 0.886f, 0.255f);
    if (dep) return Color(0.282f, 0.722f, 0.984f);
    return Color(1.0f, 1.0f, 1.0f);
}

} // namespace radar_detail

const aircraft::Shape* shapeForType(const std::string& value) {
    const std::string code = upper(trim(value));
    // MODEL_SHAPES keys are the feed model names in their original case
    // ("Boeing 737"). Comparing the UPPERCASED value with them made every
    // model miss and fall through to the 737 default, so the whole scope
    // looked like one aircraft. Match case-insensitively, then still allow
    // an exact ICAO designator (B738, A320, H60) as a direct lookup.
    const std::string folded = lower(trim(value));
    for (int i = 0; i < aircraft::MODEL_SHAPE_COUNT; ++i) {
        if (folded == lower(aircraft::MODEL_SHAPES[i].model)) {
            const std::string shapeCode = aircraft::MODEL_SHAPES[i].code;
            for (int s = 0; s < aircraft::SHAPE_COUNT; ++s) {
                if (shapeCode == aircraft::SHAPES[s].code) return &aircraft::SHAPES[s];
            }
        }
    }
    for (int s = 0; s < aircraft::SHAPE_COUNT; ++s) {
        if (code == aircraft::SHAPES[s].code) return &aircraft::SHAPES[s];
    }
    for (int s = 0; s < aircraft::SHAPE_COUNT; ++s) {
        if (std::string(aircraft::SHAPES[s].code) == aircraft::DEFAULT_SHAPE_CODE) return &aircraft::SHAPES[s];
    }
    return nullptr;
}

namespace radar_detail {

Color glyphFill(const aircraft::Shape& shape) {
    return Color::hex(shape.fill && *shape.fill ? shape.fill : aircraft::DEFAULT_FILL);
}

// ATASOFT: web parity for src/radarCore.js trailColorForAltitude(). Old
// red/yellow/green bands stay as the base, every 0.1 flight level (10 ft) is
// mixed between the stops: red through FL10, red->yellow FL10-20,
// yellow->green FL20-50, green through FL100, then purple-blue above FL100
// (FL160 purple, FL230 blue), navy at FL300 and black from FL500.
Color altitudeTrailColor(double altitude) {
    if (!std::isfinite(altitude)) return Color(0.541f, 0.576f, 0.722f);
    struct Stop { double fl; double r; double g; double b; };
    static const Stop STOPS[] = {
        {0, 255, 90, 102}, {10, 255, 90, 102}, {20, 255, 210, 74},
        {50, 61, 220, 132}, {100, 61, 220, 132}, {160, 139, 92, 246},
        {230, 59, 130, 246}, {300, 27, 42, 107}, {500, 0, 0, 0},
    };
    const double fl = std::floor(std::max(0.0, altitude) / 10.0 + 0.5) / 10.0;
    if (fl >= 500.0) return Color(0.0f, 0.0f, 0.0f);
    for (size_t i = 1; i < sizeof(STOPS) / sizeof(STOPS[0]); ++i) {
        if (fl > STOPS[i].fl) continue;
        const Stop& lo = STOPS[i - 1];
        const Stop& hi = STOPS[i];
        const double span = hi.fl - lo.fl;
        const double t = span > 0.0 ? (fl - lo.fl) / span : 1.0;
        const double r = lo.r + (hi.r - lo.r) * t;
        const double g = lo.g + (hi.g - lo.g) * t;
        const double b = lo.b + (hi.b - lo.b) * t;
        return Color((float)(r / 255.0), (float)(g / 255.0), (float)(b / 255.0));
    }
    return Color(0.0f, 0.0f, 0.0f);
}

int trailColorSampleCount(double altA, double altB, double lengthPx) {
    if (!std::isfinite(altA) || !std::isfinite(altB)) return 1;
    const double altSteps = std::ceil(std::abs(altB - altA) / 1000.0);
    const double pxSteps = std::ceil(std::max(0.0, lengthPx) / 26.0);
    return (int)std::clamp(std::max({1.0, altSteps, pxSteps}), 1.0, 48.0);
}

int trailHistorySampleCount(double altA, double altB) {
    if (!std::isfinite(altA) || !std::isfinite(altB)) return 1;
    int parts = (int)std::clamp(std::ceil(std::abs(altB - altA) / 2000.0), 1.0, 47.0);
    if (parts > 1 && parts % 2 == 0) ++parts;
    return parts;
}

// Web parity for ctx.airportBounds / isPointOverAirport() (src/radarBoot.js,
// src/hover.js): a circle around each airport centre whose radius comes from
// the same GroundOffsets.js zoom as clamp(22, 45, 1 / (zoom * 2)). The radius
// lives in each AIRPORTS row, so the draw loops only do a short numeric check.
// Airport-over trail pieces therefore turn grey and dashed on both platforms.
bool pointOverAirport(double worldX, double worldY) {
    for (size_t i = 0; i < AIRPORT_COUNT; ++i) {
        const double radius = AIRPORTS[i].overRadius;
        if (radius <= 0.0) continue;
        const double dx = worldX - AIRPORTS[i].x;
        const double dy = worldY - AIRPORTS[i].y;
        if (dx * dx + dy * dy <= radius * radius) return true;
    }
    return false;
}

// SVG trail segments are screen-space hairlines; ground portions are the
// browser #9aa3c9 3/2.5 px dash, not a solid line.
void dashedScreenLine(Ui& ui, float x1, float y1, float x2, float y2, Color color, float width) {
    const float dx = x2 - x1;
    const float dy = y2 - y1;
    const float length = std::sqrt(dx * dx + dy * dy);
    if (length < 0.5f) return;
    const float ux = dx / length;
    const float uy = dy / length;
    for (float d = 0.0f; d < length; d += 5.5f) {
        const float e = std::min(length, d + 3.0f);
        ui.line(x1 + ux * d, y1 + uy * d, x1 + ux * e, y1 + uy * e, color, width);
    }
}

ParsedAircraftKey parseAircraftKey(const std::string& key) {
    ParsedAircraftKey parsed;
    parsed.carrier = key;
    const size_t dash = key.find('-');
    if (dash != std::string::npos) {
        parsed.carrier = key.substr(0, dash);
        parsed.number = key.substr(dash + 1);
        return parsed;
    }
    // Some feed keys use "Carrier 1234" instead of "Carrier-1234". Strip
    // only a numeric flight-number suffix, so multi-word names stay intact.
    const size_t space = key.rfind(' ');
    if (space != std::string::npos && space + 1 < key.size()) {
        bool numeric = true;
        for (size_t i = space + 1; i < key.size(); ++i) {
            if (key[i] < '0' || key[i] > '9') { numeric = false; break; }
        }
        if (numeric) {
            parsed.carrier = key.substr(0, space);
            parsed.number = key.substr(space + 1);
        }
    }
    return parsed;
}

std::string carrierOf(const std::string& key) {
    return parseAircraftKey(key).carrier;
}

// The feed key carries the game carrier name ("AirFrans-4754"), while the
// logo tables are indexed by ICAO (AFR). The old panel passed the raw name to
// logoKnown(), so the 47 bundled logos were never found. Convert first, then
// fall back to the raw carrier for keys that already contain an ICAO.
std::string logoIcaoFor(const std::string& key) {
    const std::string carrier = carrierOf(key);
    const char* icao = airlinedata::icaoFor(carrier.c_str());
    return icao && *icao ? icao : carrier;
}

std::string icaoStyleCallsign(const Aircraft& ac) {
    const ParsedAircraftKey parsed = parseAircraftKey(ac.key);
    return std::string(airlinedata::icaoFor(parsed.carrier.c_str())) + parsed.number;
}

bool matchesSearch(const Aircraft& ac, const std::string& query) {
    if (query.empty()) return true;
    std::string needle = lower(query);
    std::string haystack = lower(ac.callsign + " " + ac.key + " " + ac.type + " " + ac.dep + " " +
                                 ac.arr + " " + ac.player + " " + ac.route);
    return haystack.find(needle) != std::string::npos;
}

float fittedWorldWidth() {
    // The published coast drawing's own extent, exactly the bbox the browser
    // fits on the first frame. Used for the constant on-screen symbol size.
    return 963.55f;
}

} // namespace radar_detail

} // namespace atc
