#include "app.h"
#include "aircraft_shapes.h"
#include "airline_data.h"
#include "ground_chart_data.h"
#include "ground_chart_labels.h"

#include "map_data.h"
#include "runway_data.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <unordered_map>
#include <vector>

namespace atc {

namespace {
constexpr float NM = SCOPE_NM_UNITS;

// Names and frequencies are the website's own (src/data/AirportInfo.js), so a
// card that says "contact Perth Control 135.250" names the same place as web.
const AirportPoint AIRPORTS[] = {
    {"IRFD", "Rockford", -40.284f, 192.385f, 118.100f, 120.400f, 124.850f},
    {"IPPH", "Perth", 149.800f, -188.145f, 127.400f, 121.700f, 135.250f},
    {"ITKO", "Tokyo", -102.527f, -347.135f, 118.800f, 118.225f, 132.300f},
    {"IBTH", "Saint Barthelemy", 53.037f, -49.047f, 118.700f, -1.0f, 128.600f},
    {"IBLT", "Boltic", -116.757f, 171.214f, 120.250f},
    {"IGAR", "Garry", -172.201f, 228.842f, 125.600f},
    {"IGRV", "Grindavik", -439.279f, -35.305f, 118.300f, 121.900f, 126.750f},
    {"ISAU", "Sauthamptona", -467.809f, 270.469f, 118.200f, 130.880f, 127.825f},
    {"IMLR", "Mellor", -203.568f, 139.236f, 133.850f},
    {"ILAR", "Larnaca", 202.706f, 316.396f, 121.200f, 119.400f, 126.300f},
    {"IPAP", "Paphos", 305.925f, 332.054f, 119.900f, 120.800f},
    {"IIAB", "McConnell", 215.125f, 387.844f, 127.250f, 118.000f},
    {"IHEN", "Henstridge", 167.116f, 408.350f, 130.250f},
    {"IZOL", "Izolirani", 432.147f, 23.684f, 118.700f, 121.900f, 124.650f},
    {"IJAF", "Al Najaf", 454.502f, -4.410f, 119.100f, 121.700f},
    {"ISCM", "RAF Scampton", 354.007f, -56.652f, 121.300f},
    {"IDCS", "Saba", -51.602f, -451.768f, 118.250f},
    {"ILKL", "Lukla", 221.503f, -169.288f, 120.150f},
    {"ISKP", "Skopelos", 252.873f, 130.219f, 123.250f},
    {"ITRC", "Trac", -24.186f, 299.137f},
};

struct Projection {
    Rect rect;
    float cx;
    float cy;
    float scale;
    const AirportPoint* airport;
    float airportWorldX;
    float airportWorldY;
};

Projection makeProjection(App& app, Rect rect) {
    Projection p;
    p.rect = rect;
    p.cx = rect.cx() + app.panX;
    p.cy = rect.cy() + app.panY;
    p.airport = findAirport(app.airport);
    p.airportWorldX = p.airport ? p.airport->x : 0;
    p.airportWorldY = p.airport ? p.airport->y : 0;
    float radius = std::min(rect.w, rect.h) * 0.44f;
    p.scale = scopePixelsPerUnit(radius, app.range);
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

Color glyphFill(const aircraft::Shape& shape) {
    return Color::hex(shape.fill && *shape.fill ? shape.fill : aircraft::DEFAULT_FILL);
}

// src/main.js altitudeToColor: hsl(40..262, 88%, 62..54%). Amber on the
// ground, cyan in the climb, the ATASOFT purple at cruise.
Color altitudeTrailColor(double altitude) {
    const double t = std::clamp(altitude, 0.0, 38000.0) / 38000.0;
    const double hue = 40.0 + 222.0 * t;
    const double sat = 0.88;
    const double light = (62.0 - 8.0 * t) / 100.0;
    const double c = (1.0 - std::fabs(2.0 * light - 1.0)) * sat;
    const double hp = hue / 60.0;
    const double x = c * (1.0 - std::fabs(std::fmod(hp, 2.0) - 1.0));
    double r = 0, g = 0, b = 0;
    if (hp < 1) { r = c; g = x; }
    else if (hp < 2) { r = x; g = c; }
    else if (hp < 3) { g = c; b = x; }
    else if (hp < 4) { g = x; b = c; }
    else if (hp < 5) { r = x; b = c; }
    else { r = c; b = x; }
    const double m = light - c / 2.0;
    return Color((float)(r + m), (float)(g + m), (float)(b + m));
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
// The browser's icaoStyleCallsign fallback: the feed key is "Carrier-1234",
// the game nickname map turns Carrier into its ICAO code, and the number is
// kept. Native used to print the raw hyphenated key, which is never what the
// website shows when a flight has no filed callsign.
struct ParsedAircraftKey {
    std::string carrier;
    std::string number;
};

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

} // namespace

bool App::scopeToWorld(float sx, float sy, double& wx, double& wy) const {
    if (!radarRect.valid() || !radarRect.contains(sx, sy)) return false;
    Projection projection = makeProjection(const_cast<App&>(*this), radarRect);
    if (projection.scale <= 0.0f) return false;
    wx = projection.airportWorldX + (sx - projection.cx) / projection.scale;
    wy = projection.airportWorldY + (sy - projection.cy) / projection.scale;
    return true;
}

namespace {

// 9.1.2: the clean ground chart is drawn on the scope again. Concrete/aprons
// are solid gray, runways/buildings are solid asphalt with a light edge,
// taxiway lines are finer gold, taxiway labels are gold and larger, and all
// other labels are bold black with a light outline. The world geometry comes
// from ground_chart_data.h and the labels from the shared
// airport-layouts.json world transform (ground_chart_labels.h).
void drawGroundCharts(App& app, Ui& ui, const Projection& p) {
    if (!app.showGroundChart) return;
    static const Color gold(1.0f, 0.831f, 0.0f, 0.95f);
    static const Color labelGold(1.0f, 0.831f, 0.0f, 0.98f);
    static const Color concrete(0.702f, 0.702f, 0.702f, 1.0f);
    static const Color asphalt(0.141f, 0.169f, 0.208f, 1.0f);
    static const Color lightEdge(0.933f, 0.957f, 1.0f, 0.95f);
    static const Color labelInk(0.020f, 0.027f, 0.051f, 1.0f);
    for (int chartIndex = 0; chartIndex < grounddata::CHART_COUNT; ++chartIndex) {
        const auto& chart = grounddata::CHARTS[chartIndex];
        const auto topLeft = toScreen(p, chart.minX, chart.minY);
        const auto bottomRight = toScreen(p, chart.maxX, chart.maxY);
        const float width = bottomRight.x - topLeft.x;
        const float height = bottomRight.y - topLeft.y;
        if (width < 10.0f && height < 10.0f) continue;
        if (bottomRight.x < p.rect.x - 40 || topLeft.x > p.rect.right() + 40 ||
            bottomRight.y < p.rect.y - 40 || topLeft.y > p.rect.bottom() + 40) continue;
        for (int pathIndex = 0; pathIndex < chart.pathCount; ++pathIndex) {
            const auto& path = chart.paths[pathIndex];
            if (!path.points || path.count < 2) continue;
            const bool closed = (path.flags & 1) != 0;
            const bool pavement = (path.flags & 2) != 0;
            const bool ramp = (path.flags & 4) != 0;
            const Color fill = pavement ? asphalt : (ramp ? concrete : Color(0, 0, 0, 0));
            const Color stroke = (pavement || ramp) ? lightEdge : gold;
            ui.worldShape(600000 + chartIndex * 4096 + pathIndex,
                          path.points, path.count, closed, fill, stroke, 1.0f);
        }
        const auto* labelChart = groundlabels::findLabelChart(chart.icao);
        if (!labelChart || labelChart->count <= 0) continue;
        if (std::max(width, height) < 60.0f) continue;
        for (int labelIndex = 0; labelIndex < labelChart->count; ++labelIndex) {
            const auto& entry = labelChart->labels[labelIndex];
            const auto screen = toScreen(p, entry.x, entry.y);
            if (!p.rect.inset(-20).contains(screen.x, screen.y)) continue;
            const std::wstring value = utf8ToWide(entry.text ? entry.text : "");
            if (value.empty()) continue;
            const bool taxiLabel = entry.kind == 0;
            const float px = taxiLabel ? 10.5f : (entry.kind == 1 ? 9.4f : 8.2f);
            float x = screen.x;
            float y = screen.y;
            if (entry.centered) {
                const float half = ui.textWidth(value, px, false, true) * 0.5f;
                const float rad = entry.rotate * 3.14159265f / 180.0f;
                x -= std::cos(rad) * half;
                y -= std::sin(rad) * half;
            }
            if (taxiLabel) {
                ui.textOutlinedRotated(x, y, value, labelGold, px, palette::HALO, entry.rotate, false, true);
            } else {
                ui.textOutlinedRotated(x, y, value, labelInk, px, lightEdge, entry.rotate, false, true);
            }
        }
    }
}

void drawMap(App& app, Ui& ui, const Projection& p) {
    const float ox = p.cx - p.airportWorldX * p.scale;
    const float oy = p.cy - p.airportWorldY * p.scale;
    ui.world(p.scale, ox, oy);

    // Coast: same 42 hand-drawn islands the browser injects, filled and edged
    // exactly like #map-svg .coast-layer.
    for (int i = 0; i < mapdata::COAST_COUNT; ++i) {
        ui.worldShape(1000 + i, mapdata::COAST[i].points, mapdata::COAST[i].count, true,
                      palette::LAND, palette::LAND_EDGE, 1.0f);
    }

    drawGroundCharts(app, ui, p);

    if (app.airspaceBounds) {
        for (int i = 0; i < mapdata::BOUNDARY_COUNT; ++i) {
            ui.worldShape(2000 + i, mapdata::BOUNDARIES[i].points, mapdata::BOUNDARIES[i].count,
                          false, Color(0, 0, 0, 0), palette::BOUNDARY, 1.0f);
        }
    }

    // Boundary lettering is map-unit type in the browser; keep it in map units
    // so it grows in when the controller zooms, exactly like the chart.
    for (int i = 0; i < mapdata::BOUNDARY_LABEL_COUNT; ++i) {
        const auto& label = mapdata::BOUNDARY_LABELS[i];
        const float rad = label.rotate * 3.14159265f / 180.0f;
        const float sx = label.x * std::cos(rad) - label.y * std::sin(rad);
        const float sy = label.x * std::sin(rad) + label.y * std::cos(rad);
        auto screen = toScreen(p, sx, sy);
        if (!p.rect.inset(-80).contains(screen.x, screen.y)) continue;
        const float px = std::max(4.0f, label.size * p.scale);
        ui.textOutlinedRotated(screen.x, screen.y, utf8ToWide(label.text), palette::BOUNDARY_LABEL,
                               px, palette::HALO, label.rotate, false, true);
    }

    // Controller-drawn Centre airways. They are deliberately drawn after the
    // chart boundaries so a workshop route is never mistaken for airspace.
    for (size_t i = 0; i < app.extras.routes.size(); ++i) {
        const auto& route = app.extras.routes[i];
        if (!route.visible || route.airport != app.airport || route.points.size() < 2) continue;
        std::vector<float> xy;
        int key = 700000 + (int)i * 17;
        for (const auto& point : route.points) {
            xy.push_back(point.x);
            xy.push_back(point.y);
            key = key * 31 + (int)std::lround(point.x + point.y * 3.0f);
        }
        ui.worldShape(key, xy.data(), (int)route.points.size(), false,
                      Color(0, 0, 0, 0), centreRouteColor(route.color),
                      (int)i == app.extras.suggestedRoute ? 3.0f : 1.6f);
    }
    if (app.extras.routeDrawing && app.extras.routeDraft.size() >= 2) {
        std::vector<float> xy;
        int key = 710000;
        for (const auto& point : app.extras.routeDraft) {
            xy.push_back(point.x);
            xy.push_back(point.y);
            key = key * 31 + (int)std::lround(point.x + point.y * 3.0f);
        }
        ui.worldShape(key, xy.data(), (int)app.extras.routeDraft.size(), false,
                      Color(0, 0, 0, 0), palette::TEXT_COLOR, 1.4f);
    }

    // The selected sector, shaded exactly like the website's
    // .scope-airspace-zone (accent fill at .08, solid accent stroke). The
    // polygon is the same one the entry/exit alert tests against.
    if (app.airspaceOutline.size() >= 3 &&
        app.airspaceOutlineKey.rfind(app.airport + "#", 0) == 0) {
        std::vector<float> xy;
        xy.reserve(app.airspaceOutline.size() * 2);
        for (const auto& point : app.airspaceOutline) {
            xy.push_back(point.first);
            xy.push_back(point.second);
        }
        ui.worldShape(900000 + app.airspaceOutlineVersion, xy.data(),
                      (int)app.airspaceOutline.size(), true,
                      palette::ACCENT.withAlpha(0.08f), palette::ACCENT.withAlpha(0.85f), 1.4f);
    }
    ui.worldEnd();
}

void drawFixes(App& app, Ui& ui, const Projection& p) {
    if (!app.showFixes) return;
    const float zoom = fittedWorldWidth() / (2.0f * std::max(MIN_SCOPE_RANGE_NM, app.range) * NM);
    const float symbolSize = std::clamp(9.0f * zoom, 4.0f, 13.0f) * (app.fixSizePercent / 90.0f);
    const float labelSize = std::clamp(10.4f * zoom * ((float)app.fixFontTenths / 104.0f), 8.0f, 13.0f);
    for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
        const auto& fix = mapdata::FIXES[i];
        auto screen = toScreen(p, fix.x, fix.y);
        if (!p.rect.inset(-30).contains(screen.x, screen.y)) continue;
        const std::string type = lower(fix.type ? fix.type : "waypoint");
        Color color = Color(0.42f, 0.88f, 1.0f);
        if (app.fixColorMode == 1) color = Color(0.92f, 0.94f, 1.0f);
        else if (app.fixColorMode == 2) color = palette::TEXT_COLOR;
        else if (type == "vortac") color = Color(1.0f, 0.78f, 0.35f);
        else if (type == "vordme") color = Color(0.55f, 0.98f, 0.68f);
        if (type == "vortac") {
            ui.triangle(screen.x, screen.y - symbolSize * 0.55f,
                        screen.x - symbolSize * 0.55f, screen.y + symbolSize * 0.45f,
                        screen.x + symbolSize * 0.55f, screen.y + symbolSize * 0.45f, color, false, 1.2f);
            ui.circle(screen.x, screen.y, symbolSize * 0.20f, color);
        } else if (type == "vordme") {
            ui.circle(screen.x, screen.y, symbolSize * 0.45f, color, false, 1.2f);
            ui.circle(screen.x, screen.y, symbolSize * 0.18f, color);
        } else {
            ui.circle(screen.x, screen.y, symbolSize * 0.40f, color, false, 1.2f);
        }
        if (app.fixLabels) {
            ui.textOutlined(Rect(screen.x + symbolSize * 0.75f, screen.y - labelSize * 0.9f, 150, labelSize * 1.4f),
                            utf8ToWide(fix.id ? fix.id : ""), color, labelSize, palette::HALO, false, true);
        }
        if (app.fixTypes) {
            ui.textOutlined(Rect(screen.x + symbolSize * 0.75f, screen.y + labelSize * 0.35f, 150, labelSize),
                            utf8ToWide(type == "vortac" ? "VORTAC" : type == "vordme" ? "VOR/DME" : "WPT"),
                            palette::DIM, labelSize * 0.75f, palette::HALO, false, true);
        }
    }
}

void drawAirports(App& app, Ui& ui, const Projection& p) {
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const auto& airport = airports[i];
        auto screen = toScreen(p, airport.x, airport.y);
        if (!p.rect.inset(-60).contains(screen.x, screen.y)) continue;
        bool active = app.airport == airport.code;
        Color color = active ? palette::ACCENT : palette::DIM.withAlpha(0.45f);
        if (!active && !app.showAllAirports && app.range > 18.0f) continue;
        ui.circle(screen.x, screen.y, active ? 3.0f : 2.0f, color);
        ui.textOutlined(Rect(screen.x + 6, screen.y - 7, 130, 14), utf8ToWide(airport.code), color,
                        9.0f, palette::HALO, active, true);
    }
}

// Port of main.js drawRunwayAid()/approachLine.js: the chart threshold and
// inbound course come from src/data/RunwayThresholds.js. The extended
// centreline runs 15 NM, the shaded localizer cone only 8 NM at +/-5 degrees,
// with 1 NM ticks (longer and numbered every 5 NM).
void drawApproachAids(App& app, Ui& ui, const Projection& p) {
    const bool lines = app.approachLines && (!app.followAtis || app.atisApproachAllowed);
    const bool cones = app.ilsCones && (!app.followAtis || app.atisApproachAllowed);
    if (!lines && !cones) return;
    const auto* runways = runwaydata::findAirport(app.airport.c_str());
    if (!runways) return;

    // APP SEL is a set: every ticked runway gets its own threshold, extended
    // centreline and localizer cone, exactly like the website's runway-aid set.
    std::vector<std::string> selection;
    for (const auto& name : app.approachRunways) {
        if (name.empty()) continue;
        bool known = false;
        for (int i = 0; i < runways->count; ++i) {
            if (name == runways->runways[i]) { known = true; break; }
        }
        if (known && std::find(selection.begin(), selection.end(), name) == selection.end()) {
            selection.push_back(name);
        }
    }
    if (selection.empty() && !app.approachRunway.empty()) selection.push_back(app.approachRunway);
    // No APP SEL tick and no ATIS arrival runway: the website still shows an
    // approach line for the field, so draw every published runway instead of
    // the primary one alone. That is why the native ARR/DEP aids looked
    // missing next to the browser, which always had a line on screen.
    if (selection.empty()) {
        for (int i = 0; i < runways->count; ++i) {
            if (runways->runways[i] && *runways->runways[i]) selection.push_back(runways->runways[i]);
        }
    }
    if (selection.empty()) return;

    const Color aid = Color(0.2f, 1.0f, 0.6f);
    const float coneNm = 8.0f;
    const float lineNm = 15.0f;
    const float pxPerNm = NM * p.scale;

    for (const auto& runway : selection) {
        const auto* threshold = runwaydata::findThreshold(app.airport.c_str(), runway.c_str());
        const int inbound = threshold ? ((int)std::lround(threshold->heading) % 360)
                                      : runwaydata::headingFromName(runway.c_str());
        const int outward = (inbound + 180) % 360;
        const float rad = (float)outward * 3.14159265f / 180.0f;
        const float dirX = std::sin(rad);
        const float dirY = -std::cos(rad);

        const AirportPoint* field = findAirport(app.airport);
        if (!field && !threshold) continue;
        float tx, ty;
        if (threshold) {
            tx = threshold->x;
            ty = threshold->y;
        } else {
            tx = field->x + dirX * 0.6f * NM;
            ty = field->y + dirY * 0.6f * NM;
        }

        const float perpX = -dirY, perpY = dirX;
        auto at = [&](float nm) {
            return toScreen(p, tx + dirX * nm * NM, ty + dirY * nm * NM);
        };
        const auto thresholdPoint = toScreen(p, tx, ty);
        const auto outerPoint = at(lineNm);

        if (cones) {
            const float a = 5.0f * 3.14159265f / 180.0f;
            const float c1 = std::cos(a), s1 = std::sin(a);
            const float d1x = dirX * c1 - dirY * s1, d1y = dirX * s1 + dirY * c1;
            const float d2x = dirX * c1 + dirY * s1, d2y = -dirX * s1 + dirY * c1;
            const auto p1 = toScreen(p, tx + d1x * coneNm * NM, ty + d1y * coneNm * NM);
            const auto p2 = toScreen(p, tx + d2x * coneNm * NM, ty + d2y * coneNm * NM);
            ui.triangle(thresholdPoint.x, thresholdPoint.y, p1.x, p1.y, p2.x, p2.y,
                        aid.withAlpha(0.07f), true);
            ui.triangle(thresholdPoint.x, thresholdPoint.y, p1.x, p1.y, p2.x, p2.y,
                        aid.withAlpha(0.45f), false, 0.8f);
        }

        if (lines) {
            ui.line(thresholdPoint.x, thresholdPoint.y, outerPoint.x, outerPoint.y,
                    aid.withAlpha(0.9f), 1.0f);
            for (int i = 1; i <= 15; ++i) {
                const bool major = (i % 5) == 0;
                if (!major && pxPerNm < 6.0f) continue;
                const auto point = at((float)i);
                const float half = major ? 5.0f : 2.5f;
                ui.line(point.x - perpX * half, point.y - perpY * half,
                        point.x + perpX * half, point.y + perpY * half,
                        aid.withAlpha(0.9f), 1.0f);
                if (major) {
                    ui.text(Rect(point.x + perpX * 9.0f - 12.0f, point.y + perpY * 9.0f - 7.0f, 24.0f, 14.0f),
                            std::to_wstring(i), aid, 9.0f, false, Align::Center, true, false, Align::Center);
                }
            }
            std::wstring label = utf8ToWide(std::string(threshold ? "" : "~") + "RWY " + runway);
            ui.text(Rect(outerPoint.x + dirX * 10.0f - 45.0f, outerPoint.y + dirY * 10.0f - 7.0f, 90.0f, 14.0f),
                    label, aid, 10.0f, true, Align::Center, true, false, Align::Center);
        }
    }
}

// Port of src/routePreview.js: the filed fixes still ahead of each aircraft,
// drawn from the symbol through the next fixes to the arrival field. The
// cursor is per aircraft and only walks forward when the aircraft is within
// the same 3 NM waypoint radius the website uses, so a flown fix never jumps
// back ahead of the aircraft.
std::vector<int> routeFixIndices(App& app, const std::string& route) {
    auto cached = app.routeFixCache.find(route);
    if (cached != app.routeFixCache.end()) return cached->second;
    std::vector<int> result;
    std::string token;
    auto flush = [&]() {
        if (token.empty()) return;
        for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
            if (mapdata::FIXES[i].id && token == mapdata::FIXES[i].id) {
                result.push_back(i);
                break;
            }
        }
        token.clear();
    };
    for (char c : upper(route)) {
        if (std::isalnum((unsigned char)c)) token.push_back(c);
        else flush();
    }
    flush();
    app.routeFixCache[route] = result;
    return result;
}

void dashedLine(Ui& ui, D2D1_POINT_2F a, D2D1_POINT_2F b, Color color, float width) {
    const float dx = b.x - a.x, dy = b.y - a.y;
    const float length = std::sqrt(dx * dx + dy * dy);
    if (length < 0.5f) return;
    const float ux = dx / length, uy = dy / length;
    for (float t = 0; t < length; t += 9.0f) {
        const float end = std::min(length, t + 5.0f);
        ui.line(a.x + ux * t, a.y + uy * t, a.x + ux * end, a.y + uy * end, color, width);
    }
}

void drawRoutePreviews(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (!app.routePreview) return;
    const Color color = Color(0.498f, 0.847f, 1.0f, 0.5f);
    for (const auto& ac : snap.aircraft) {
        if (app.routeSelectedOnly && ac.key != app.selected && ac.callsign != app.selected) continue;
        if (ac.ground || ac.route.empty()) continue;
        const std::vector<int> fixes = routeFixIndices(app, ac.route);
        if (fixes.empty()) continue;
        auto& state = app.routeCursors[ac.key];
        if (state.route != ac.route) {
            state.route = ac.route;
            state.cursor = 0;
        }
        auto distanceNm = [&](int index) {
            const auto& fix = mapdata::FIXES[index];
            return (float)std::sqrt((fix.x - ac.x) * (fix.x - ac.x) + (fix.y - ac.y) * (fix.y - ac.y)) / NM;
        };
        while (state.cursor < (int)fixes.size() && distanceNm(fixes[(size_t)state.cursor]) <= 3.0f) {
            ++state.cursor;
        }
        if (state.cursor >= (int)fixes.size()) continue;

        auto previous = toScreen(p, ac.x, ac.y);
        for (int i = state.cursor; i < (int)fixes.size(); ++i) {
            const auto& fix = mapdata::FIXES[fixes[(size_t)i]];
            auto next = toScreen(p, fix.x, fix.y);
            dashedLine(ui, previous, next, color, 1.0f);
            previous = next;
        }
        if (const AirportPoint* arrival = findAirport(ac.arr)) {
            auto next = toScreen(p, arrival->x, arrival->y);
            dashedLine(ui, previous, next, color, 1.0f);
        }
        const auto& next = mapdata::FIXES[fixes[(size_t)state.cursor]];
        auto nextPoint = toScreen(p, next.x, next.y);
        char distance[32];
        snprintf(distance, sizeof(distance), "%.1f", distanceNm(fixes[(size_t)state.cursor]));
        const std::wstring label = utf8ToWide(std::string(next.id ? next.id : "") + " " + distance + "NM");
        ui.textOutlined(Rect(nextPoint.x + 4, nextPoint.y - 14, 150, 14), label,
                        Color(0.498f, 0.847f, 1.0f), 8.0f, palette::HALO, false, true);
    }
}

// Port of main.js getAirportWind(): a ground reading within 2 NM wins, then
// any aircraft within 8 NM of the field. The feed's "dir/spd" string is the
// only wind source the browser has, so it is the only one here too.
struct AirportWind { int dir = 0; int spd = 0; bool ok = false; };

AirportWind airportWind(const Snapshot& snap, const AirportPoint* field) {
    AirportWind result;
    if (!field) return result;
    float bestGround = 1e9f, bestAny = 1e9f;
    AirportWind ground, any;
    for (const auto& ac : snap.aircraft) {
        if (ac.wind.empty()) continue;
        const size_t slash = ac.wind.find('/');
        if (slash == std::string::npos) continue;
        int dir = 0, spd = 0;
        try {
            dir = std::stoi(ac.wind.substr(0, slash));
            spd = std::stoi(ac.wind.substr(slash + 1));
        } catch (...) { continue; }
        const float dx = (float)(ac.x - field->x);
        const float dy = (float)(ac.y - field->y);
        const float distance = std::sqrt(dx * dx + dy * dy) / NM;
        if (ac.ground && distance <= 2.0f && distance < bestGround) {
            bestGround = distance;
            ground = {dir, spd, true};
        }
        if (distance <= 8.0f && distance < bestAny) {
            bestAny = distance;
            any = {dir, spd, true};
        }
    }
    return ground.ok ? ground : any;
}

void drawWindArrow(Ui& ui, const Projection& p, const AirportPoint* field, const AirportWind& wind) {
    if (!wind.ok || !field) return;
    const Color color(0.498f, 0.847f, 1.0f);
    const auto center = toScreen(p, field->x, field->y);
    const float rad = (float)((wind.dir + 180) % 360) * 3.14159265f / 180.0f;
    const float dx = std::sin(rad), dy = -std::cos(rad);
    const float x1 = center.x + dx * 16.0f, y1 = center.y + dy * 16.0f;
    const float x2 = center.x + dx * 50.0f, y2 = center.y + dy * 50.0f;
    ui.line(x1, y1, x2, y2, color, 1.4f);
    // Arrowhead: the same 6 x 6 triangle as #wind-arrow-head, oriented along
    // the shaft; the native renderer has no marker defs, so it is drawn here.
    const float px = -dy, py = dx;
    ui.triangle(x2, y2, x2 - dx * 7.0f + px * 3.0f, y2 - dy * 7.0f + py * 3.0f,
                x2 - dx * 7.0f - px * 3.0f, y2 - dy * 7.0f - py * 3.0f, color, true);
    wchar_t label[32];
    swprintf(label, 32, L"%03d°/%02dkt", wind.dir, wind.spd);
    ui.textOutlined(Rect(x2 + dx * 12.0f - 40.0f, y2 + dy * 12.0f - 7.0f, 80.0f, 14.0f),
                    label, color, 8.0f, palette::HALO, false, true, Align::Center);
}

// Port of main.js drawHdgTool(): a dashed vector from the selected aircraft to
// the clicked aim point, with the real bearing, turn direction and distance.
// The readout is mono, bold and haloed like every other scope label, and it
// flips to the left near the edge so it never runs off the radar.
void drawHdgTool(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (!app.hdgTool || !app.hdgAim) return;
    const Aircraft* target = nullptr;
    for (const auto& ac : snap.aircraft) {
        if (!app.selected.empty() && (ac.callsign == app.selected || ac.key == app.selected)) {
            target = &ac;
            break;
        }
    }
    if (!target) return;

    const auto from = toScreen(p, target->x, target->y);
    const auto to = toScreen(p, app.hdgAimX, app.hdgAimY);

    const Color gold(1.0f, 0.831f, 0.4f);
    dashedLine(ui, from, to, gold.withAlpha(0.9f), 1.4f);
    ui.circle(to.x, to.y, 3.0f, gold);
    ui.circle(to.x, to.y, 6.0f, gold.withAlpha(0.45f), false, 1.0f);

    const double dx = (double)app.hdgAimX - target->x;
    const double dy = (double)app.hdgAimY - target->y;
    const float distance = (float)std::sqrt(dx * dx + dy * dy) / NM;
    double bearing = std::atan2(dx, -dy) * 180.0 / 3.141592653589793;
    if (bearing < 0.0) bearing += 360.0;
    int heading = (int)std::lround(bearing) % 360;
    int turn = (heading - target->heading) % 360;
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;

    std::wstring label = L"HDG ";
    if (turn > 4) label += L"RIGHT ";
    else if (turn < -4) label += L"LEFT ";
    wchar_t rest[64];
    swprintf(rest, 64, L"%03d\u00b0  %.1fNM", heading, distance);
    label += rest;

    // Same readout weight as the web scope after the size pass: a heading and
    // distance a controller can read without leaning in.
    const float size = 15.5f;
    const float width = ui.textWidth(label, size, true, true);
    float x = to.x + 10.0f;
    float y = to.y - 30.0f;
    if (x + width > p.rect.right() - 6.0f) x = to.x - 10.0f - width;
    if (y < p.rect.y + 8.0f) y = to.y + 14.0f;
    ui.textOutlined(Rect(x, y, width + 4.0f, 21.0f), label, gold, size, palette::HALO,
                    true, true);
}

// 8.7.5 data-block layout limits. Named here so the one report that matters
// ("the tag moves too fast to read") can be tuned in one place instead of
// hunting constants inside the placement loop.
constexpr float LABEL_EDGE_PAD_PX = 2.0f;
constexpr float LABEL_MARGIN_PX = 3.0f;
constexpr float LABEL_TOUCH_GAP_PX = 0.5f;
constexpr float LABEL_HOME_CLEARANCE_PX = 6.0f;
constexpr float LABEL_HOLD_MS = 800.0f;
constexpr float LABEL_MAX_OFFSET_PX = 96.0f;
constexpr float LABEL_MIN_STEP_PX = 18.0f;
// A tag changes slot only when the other slot is at least this much less
// covered. A few pixels of drift must never flip two tags back and forth.
constexpr float LABEL_IMPROVE_FRACTION = 0.20f;

// Keep the history request bounded to what the controller can actually see.
// "Only selected trail" still means the selected aircraft plus everything on
// screen; off-screen fleet history is never requested or drawn. The cached
// signature makes this pass run once per data frame or view change, not every
// paint.
void updateTrailWanted(App& app, const Snapshot& snap, const Projection& p) {
    size_t signature = std::hash<std::string>{}(app.airport);
    auto mix = [&signature](long long value) {
        signature ^= std::hash<long long>{}(value) + 0x9e3779b97f4a7c15ULL + (signature << 6) + (signature >> 2);
    };
    mix((long long)std::lround(app.range * 1000.0f));
    mix((long long)std::lround(app.panX * 100.0f));
    mix((long long)std::lround(app.panY * 100.0f));
    mix((long long)app.trailMode);
    mix(app.ghostTracks ? 1 : 0);
    mix(app.trailSelectedOnly ? 1 : 0);
    mix(app.showGroundAircraft ? 1 : 0);
    mix(snap.dataAt);
    signature ^= std::hash<std::string>{}(app.selected);
    if (signature == app.trailWantedSignature) return;
    app.trailWantedSignature = signature;

    std::unordered_set<std::string> wanted;
    std::string selectedKey;
    if (app.trailMode != 0 || app.ghostTracks) {
        for (const auto& ac : snap.aircraft) {
            if (!app.showGroundAircraft && ac.ground) continue;
            const std::string key = ac.key.empty() ? ac.callsign : ac.key;
            if (key.empty()) continue;
            const bool selected = !app.selected.empty() &&
                (ac.callsign == app.selected || ac.key == app.selected);
            if (selected) selectedKey = key;
            // False narrows the scope back to the selected aircraft only; true
            // is the default selected + visible rule. Do not request history
            // for aircraft whose trails will not be drawn.
            if (!selected && !app.trailSelectedOnly) continue;
            // 23 non-selected visible keys leave one slot for a selected
            // aircraft that is outside the viewport (the endpoint accepts 24).
            if (wanted.size() >= 23 && !selected) continue;
            const auto point = toScreen(p, ac.x, ac.y);
            if (!p.rect.inset(-40).contains(point.x, point.y)) continue;
            wanted.insert(key);
        }
        if (!selectedKey.empty()) wanted.insert(selectedKey);
    }

    std::lock_guard<std::mutex> lock(app.trailWantedMutex);
    if (wanted != app.trailWanted || selectedKey != app.trailWantedSelected) {
        app.trailWanted = std::move(wanted);
        app.trailWantedSelected = selectedKey;
        ++app.trailWantedVersion;
    }
}

void drawAircraft(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    updateTrailWanted(app, snap, p);
    D2D1_POINT_2F mouse = D2D1::Point2F(app.mouseX, app.mouseY);
    app.hoverCallsign.clear();
    const bool pointerOnScope = p.rect.contains(mouse.x, mouse.y) &&
        !(app.aircraftPanelRect.valid() && app.aircraftPanelRect.contains(mouse.x, mouse.y)) &&
        !(app.chatPanelRect.valid() && app.chatPanelRect.contains(mouse.x, mouse.y)) &&
        !app.settingsOpen;
    float closest = pointerOnScope ? 20.0f : 0.0f;
    // The website's symbol group is counter-scaled on every wheel step, so an
    // aircraft is a CONSTANT number of screen pixels at every zoom level and
    // in every panel size. 0.85 px per shape unit is RADAR_GLYPH_SCALE, and the
    // ground view's 0.55 is GROUND_GLYPH_SCALE - the same two numbers.
    const float glyphScale = 1.0f;
    const float groundGlyphScale = 0.65f;
    const bool groundTooWide = app.groundLabelsNm > 0 && (2.0f * app.range) > app.groundLabelsNm;
    const DWORD now = GetTickCount();

    // Browser .trail-fading: a track whose flight left the feed is not erased
    // between polls; it stays where it was flown and fades out over one minute.
    if (app.trailAirport != app.airport) {
        app.trailAirport = app.airport;
        app.lastTrails.clear();
        app.fadingTrails.clear();
        app.trailDataAt = -1;
    }
    if (app.trailMode != 0 || app.ghostTracks) {
        if (snap.dataAt != app.trailDataAt) {
            app.trailDataAt = snap.dataAt;
            std::unordered_set<std::string> live;
            for (const auto& ac : snap.aircraft) {
                const std::string key = ac.key.empty() ? ac.callsign : ac.key;
                if (!ac.trail.empty()) {
                    live.insert(key);
                    app.lastTrails[key] = ac.trail;
                }
            }
            for (auto it = app.lastTrails.begin(); it != app.lastTrails.end();) {
                if (!live.count(it->first)) {
                    app.fadingTrails[it->first] = {it->second, now + 60000};
                    it = app.lastTrails.erase(it);
                } else {
                    ++it;
                }
            }
        }
        for (auto it = app.fadingTrails.begin(); it != app.fadingTrails.end();) {
            if (now >= it->second.until || it->second.points.size() < 2) {
                it = app.fadingTrails.erase(it);
                continue;
            }
            // The selected + visible scope switch also applies to a track that
            // has just left the feed; otherwise a narrowed scope would keep
            // drawing every other aircraft's fade for a minute.
            if (!app.trailSelectedOnly &&
                (app.selected.empty() || it->first != app.selected)) {
                ++it;
                continue;
            }
            const float life = (float)(it->second.until - now) / 60000.0f;
            const auto& points = it->second.points;
            // The live trail keeps up to 3000 points; the fade must not cut it
            // shorter than the trail it replaces (the browser fades the whole
            // SVG group).
            size_t start = points.size() > 3000 ? points.size() - 3000 : 1;
            for (size_t i = std::max<size_t>(1, start); i < points.size(); ++i) {
                const auto& a4 = points[i - 1];
                const auto& b4 = points[i];
                auto a = toScreen(p, a4[0], a4[1]);
                auto b = toScreen(p, b4[0], b4[1]);
                const bool ground = a4[3] > 0.5 || b4[3] > 0.5;
                Color trailColor = ground
                    ? Color(0.604f, 0.639f, 0.788f, 0.45f * life)
                    : altitudeTrailColor((a4[2] + b4[2]) * 0.5f);
                if (!ground) trailColor.a = 0.55f * life;
                if (ground) dashedScreenLine(ui, a.x, a.y, b.x, b.y, trailColor, 1.0f);
                else ui.line(a.x, a.y, b.x, b.y, trailColor, 1.0f);
            }
            app.animationUntil = now + 80;
            ++it;
        }
    }

    // Radar Tools ghost track: the last ~30 seconds of every target, independent
    // of the normal trail mode. The server trail records once per ~3 s refresh,
    // so 11 points is the same 30 s window the web ghost layer uses. One faint
    // screen-width line; no altitude colour and no ground styling.
    if (app.ghostTracks) {
        for (const auto& ac : snap.aircraft) {
            if (!app.showGroundAircraft && ac.ground) continue;
            const auto& points = ac.trail;
            if (points.size() < 2) continue;
            const size_t start = points.size() > 11 ? points.size() - 11 : 1;
            for (size_t i = start; i < points.size(); ++i) {
                auto a = toScreen(p, points[i - 1][0], points[i - 1][1]);
                auto b = toScreen(p, points[i][0], points[i][1]);
                ui.line(a.x, a.y, b.x, b.y, Color(0.58f, 0.72f, 1.0f, 0.30f), 1.0f);
            }
        }
    }

    // A data block is collected first and drawn after every symbol, so the
    // placement pass can see all of them at once. This is the native side of
    // src/labelDeconflict.js: blocks only move vertically, by their own height,
    // never further than two block heights from their aircraft, and the scope
    // edge always wins over a preferred side.
    struct LabelEntry {
        const Aircraft* ac = nullptr;
        D2D1_POINT_2F point{};
        Color tone{};
        std::wstring line1, line2, line3, arrow, alt;
        float size = 12.0f;
        float lineH = 14.0f;
        float blockW = 0.0f;
        float baseY = 0.0f;
        float badgeOffset = 0.0f;
        bool badge = false;
        std::wstring badgePath;
        bool emergency = false;
        bool selected = false;
        bool pinned = false;
        bool hover = false;
        bool baseRight = true;
        int fpm = 0;
    };
    std::vector<LabelEntry> labels;

    for (const auto& ac : snap.aircraft) {
        if (!app.showGroundAircraft && ac.ground) continue;
        // When the range is too wide for ground labels, the old code still drew
        // the ground symbol and then skipped its label and hit box. Those were
        // the "ghost aircraft": visible planforms with no data block that could
        // not be clicked. Hide the whole target instead.
        if (groundTooWide && ac.ground) continue;
        auto point = toScreen(p, ac.x, ac.y);
        if (!p.rect.inset(-40).contains(point.x, point.y)) continue;
        bool dim = !matchesSearch(ac, app.search);
        bool selected = !app.selected.empty() && (ac.callsign == app.selected || ac.key == app.selected);
        bool hoveredAc = false;
        float dx = point.x - mouse.x;
        float dy = point.y - mouse.y;
        float distance = std::sqrt(dx * dx + dy * dy);
        hoveredAc = pointerOnScope && distance <= 12.0f;
        if (distance < closest) {
            closest = distance;
            app.hoverCallsign = ac.callsign;
        }

        // src/main.js altitudeToColor + trailSegmentColor: each segment is
        // coloured by the midpoint of its altitude change, ground roll is the
        // grey dashed reference, and the line is one screen pixel wide. Every
        // aircraft in this loop is already on screen (the inset test above),
        // so the default selected + visible rule only has to honour the scope
        // switch: off means selected only. The selected trail is wider and
        // fully opaque; the older part of every track fades so it is
        // distinguishable from the newest part.
        if (app.trailMode != 0 && (selected || app.trailSelectedOnly) && !ac.trail.empty()) {
            size_t start = 1;
            if (app.trailMode == 1 && ac.trail.size() > 60) start = ac.trail.size() - 60;
            // A busy scope can show twenty-three visible tracks. Keep the
            // selected one at the full 3000 points and each other visible track
            // at the last ten minutes; the history endpoint uses the same budget.
            else if (!selected && ac.trail.size() > 600) start = ac.trail.size() - 600;
            const size_t span = ac.trail.size() > start ? ac.trail.size() - start : 0;
            for (size_t i = start; i < ac.trail.size(); ++i) {
                const auto& a4 = ac.trail[i - 1];
                const auto& b4 = ac.trail[i];
                auto a = toScreen(p, a4[0], a4[1]);
                auto b = toScreen(p, b4[0], b4[1]);
                // A long off-screen track must not consume a draw call per
                // segment. Both ends outside the same edge means the segment
                // cannot cross the scope.
                const float margin = 8.0f;
                if ((a.x < p.rect.x - margin && b.x < p.rect.x - margin) ||
                    (a.x > p.rect.right() + margin && b.x > p.rect.right() + margin) ||
                    (a.y < p.rect.y - margin && b.y < p.rect.y - margin) ||
                    (a.y > p.rect.bottom() + margin && b.y > p.rect.bottom() + margin)) {
                    continue;
                }
                const bool ground = a4[3] > 0.5 || b4[3] > 0.5;
                Color trailColor = ground
                    ? Color(0.604f, 0.639f, 0.788f, 0.45f)
                    : altitudeTrailColor((a4[2] + b4[2]) * 0.5);
                trailColor.a *= dim ? 0.22f : (selected ? 1.0f : 0.78f);
                const float age = span > 0 ? (float)(i - start) / (float)span : 1.0f;
                trailColor.a *= (selected ? 0.55f : 0.35f) +
                    (selected ? 0.45f : 0.65f) * std::min(1.0f, age * 3.0f);
                const float width = selected ? 1.6f : 1.0f;
                if (ground) dashedScreenLine(ui, a.x, a.y, b.x, b.y, trailColor, width);
                else ui.line(a.x, a.y, b.x, b.y, trailColor, width);
            }
        }

        // Hover ring and the selected pulse. The browser speaks selection with
        // a solid cyan rim; the native scope adds a restrained pulse so a click
        // has immediate feedback even before the panel finishes sliding in.
        if (selected) {
            const float pulse = 0.5f + 0.5f * std::sin((float)now / 300.0f);
            ui.circle(point.x, point.y, 11.0f + pulse * 3.0f,
                      palette::CYAN.withAlpha(0.16f + 0.10f * pulse), false, 1.1f);
            app.animationUntil = now + 80;
        } else if (hoveredAc) {
            ui.circle(point.x, point.y, 11.0f, palette::CYAN.withAlpha(0.50f), false, 1.0f);
        }

        // Real planform, filled like the website, at a constant screen size.
        const aircraft::Shape* shape = shapeForType(ac.type);
        Color fill = shape ? glyphFill(*shape) : Color::hex(aircraft::DEFAULT_FILL);
        Color stroke = Color(0.604f, 0.455f, 0.071f);
        float strokePx = 0.7f;
        if (ac.ground) {
            fill = Color(0.72f, 0.73f, 0.76f);
        }
        if (ac.emergency) {
            const bool white = ((now / 350) % 2) != 0;
            fill = white ? Color(1, 1, 1) : palette::DANGER;
            stroke = Color(1, 1, 1);
            strokePx = 1.3f;
        } else if (selected) {
            fill = Color(1.0f, 0.847f, 0.302f);
            stroke = palette::CYAN.withAlpha(0.95f);
            strokePx = 1.6f;
        }
        if (!ac.emergency && app.pinned.count(ac.key)) {
            // The website's pinned rim is the warning gold and 1 px, which is
            // deliberately lighter than the selected cyan rim.
            stroke = palette::WARNING;
            strokePx = 1.0f;
        }
        if (dim) fill.a = 0.22f;
        if (shape) {
            for (int i = 0; i < shape->polygonCount; ++i) {
                const auto& polygon = shape->polygons[i];
                const int shapeIndex = shape ? (int)(shape - aircraft::SHAPES) : 0;
                ui.glyph(4000 + shapeIndex * 64 + i, polygon.points, polygon.count,
                         ac.ground ? groundGlyphScale : glyphScale,
                         point.x, point.y, (float)ac.displayHeading, fill, stroke, strokePx);
            }
        } else {
            ui.circle(point.x, point.y, 5.0f, fill);
        }

        // Running rotors: the website overlays a faint swept disc and two
        // half-opacity blades over the artwork at 400 deg/s (0.9 s a turn).
        if (shape && !ac.ground && !dim) {
            struct Rotor { float x, y, radius; };
            Rotor rotors[2];
            int rotorCount = 0;
            if (!std::strcmp(shape->code, "H60")) { rotors[0] = {0.46f, -2.21f, 7.24f}; rotorCount = 1; }
            else if (!std::strcmp(shape->code, "EC35")) { rotors[0] = {0.11f, -1.94f, 6.21f}; rotorCount = 1; }
            else if (!std::strcmp(shape->code, "S61")) { rotors[0] = {-0.03f, 0.16f, 7.82f}; rotorCount = 1; }
            else if (!std::strcmp(shape->code, "H47")) {
                rotors[0] = {-0.58f, -5.14f, 6.93f};
                rotors[1] = {1.6f, 6.16f, 6.93f};
                rotorCount = 2;
            }
            if (rotorCount > 0) {
                const float scale = ac.ground ? groundGlyphScale : glyphScale;
                const float rad = (float)ac.displayHeading * 3.14159265f / 180.0f;
                const float cs = std::cos(rad), sn = std::sin(rad);
                const float bladeAngle = (float)(now % 900) * 0.4f * 3.14159265f / 180.0f;
                Color disc = fill;
                disc.a = 0.16f;
                Color blade = fill;
                blade.a = 0.62f;
                for (int i = 0; i < rotorCount; ++i) {
                    const float hx = point.x + (rotors[i].x * cs - rotors[i].y * sn) * scale;
                    const float hy = point.y + (rotors[i].x * sn + rotors[i].y * cs) * scale;
                    const float radius = rotors[i].radius * scale;
                    if (radius < 2.0f) continue;
                    ui.circle(hx, hy, radius, disc, true);
                    const float ux = std::cos(bladeAngle), uy = std::sin(bladeAngle);
                    const float thickness = std::max(0.7f, radius * 0.10f);
                    ui.line(hx - ux * radius, hy - uy * radius, hx + ux * radius, hy + uy * radius,
                            blade, thickness);
                    ui.line(hx + uy * radius, hy - ux * radius, hx - uy * radius, hy + ux * radius,
                            blade, thickness);
                }
            }
        }

        // Speed vector: the website's #33ccff line at 1/2/3 minutes, capped at
        // 5 NM, with a 2.2 px dot at every whole minute that fits. Targets
        // slower than 30 kt and ground traffic are left alone (the direction
        // would only jitter).
        if (app.speedVectors && !ac.ground && !dim && ac.speed >= 30) {
            const float nmPerMinute = (float)ac.speed / 60.0f;
            const float maxMinutes = std::min((float)app.vectorMinutes, 5.0f / nmPerMinute);
            const float length = nmPerMinute * maxMinutes * NM * p.scale;
            const float rad = (float)ac.displayHeading * 3.14159265f / 180.0f;
            const float ux = std::sin(rad), uy = -std::cos(rad);
            const float ex = point.x + ux * length;
            const float ey = point.y + uy * length;
            const Color vectorColor(0.2f, 0.8f, 1.0f, 0.7f);
            ui.line(point.x, point.y, ex, ey, vectorColor, 1.0f);
            for (int minute = 1; minute <= 3; ++minute) {
                if ((float)minute > maxMinutes + 1e-4f) break;
                const float t = nmPerMinute * (float)minute * NM * p.scale;
                ui.circle(point.x + ux * t, point.y + uy * t, 2.2f, vectorColor);
            }
        }

        // Predicted track: a dashed 2-minute projection from the current
        // heading and GROUND speed, in the same map units as the speed vector.
        // It follows the trail scope: selected + visible by default, selected
        // only when that switch is off. Ground traffic is skipped.
        if (app.predictedTrack && !ac.ground && !dim &&
            (app.trailSelectedOnly || selected)) {
            const int gs = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
            if (gs >= 30) {
                const float length = ((float)gs / 60.0f) * 2.0f * NM * p.scale;
                const float rad = (float)ac.heading * 3.14159265f / 180.0f;
                const float ux = std::sin(rad), uy = -std::cos(rad);
                const float ex = point.x + ux * length;
                const float ey = point.y + uy * length;
                Color trackColor(1.0f, 0.847f, 0.302f, selected ? 0.72f : 0.48f);
                dashedLine(ui, point, D2D1::Point2F(ex, ey), trackColor,
                           selected ? 1.4f : 1.0f);
                ui.circle(ex, ey, 2.0f, trackColor);
            }
        }

        // A search dims a tag, it never removes it. Skipping the block left a
        // planform on the scope with no tag and no hit box: the "ghost
        // aircraft" a controller could see but not click.

        // The symbol is always a click target, tag or no tag, so the panel
        // opens even while a search hides or dims the block.
        app.hit(Rect(point.x - 18, point.y - 18, 36, 36),
                "ac:" + (ac.key.empty() ? ac.callsign : ac.key));

        // Trend in ft/min, the website's ↥ / ↧ readout. Sampled once a second.
        int fpm = 0;
        auto found = app.altTrack.find(ac.key);
        if (found == app.altTrack.end()) {
            app.altTrack[ac.key] = {ac.altitude, now, 0};
        } else if (now - found->second.at >= 900) {
            float dt = (now - found->second.at) / 1000.0f;
            // main.js uses Math.round, which rounds a negative half UP
            // (-2.5 -> -2); lround rounds it away from zero (-2.5 -> -3).
            fpm = dt > 0.4f && dt < 10.0f
                ? (int)std::floor((ac.altitude - found->second.alt) / dt * 60.0f + 0.5f)
                : found->second.fpm;
            if (std::abs(fpm) < 60) fpm = 0;
            found->second = {ac.altitude, now, fpm};
        } else {
            fpm = found->second.fpm;
        }

        LabelEntry entry;
        entry.ac = &ac;
        entry.point = point;
        entry.tone = labelTone(ac, app.airport);
        if (dim) entry.tone.a *= 0.30f;
        entry.size = (float)std::clamp(ac.ground ? app.groundLabelSize : app.labelSize, 9, 16);
        entry.lineH = entry.size * 1.2f;
        entry.emergency = ac.emergency;
        entry.selected = selected;
        entry.pinned = app.pinned.count(ac.key) != 0;
        entry.hover = hoveredAc;
        entry.fpm = fpm;
        // Web tag badge: the airline logo sits above the callsign on the same
        // side as the block, at a fixed 26x17 screen pixels (LABEL_BADGE_W_PX /
        // LABEL_BADGE_H_PX) with a 2 px gap. The block reserves the space even
        // while the PNG is still being cached, so it does not jump on arrival.
        const std::string badgeCarrier = logoIcaoFor(ac.key);
        entry.badge = app.media && app.media->logoKnown(badgeCarrier);
        if (entry.badge) {
            entry.badgePath = app.media->logo(badgeCarrier);
            entry.badgeOffset = 17.0f + 2.0f;
        }
        const bool useFiled = app.fplCallsignOnRadar && !ac.filedCallsign.empty();
        entry.line1 = utf8ToWide(useFiled ? ac.filedCallsign : icaoStyleCallsign(ac));
        if (ac.emergency) entry.line1 = L"EM " + entry.line1;
        if (entry.pinned) entry.line1 = L"★ " + entry.line1;
        if (app.colorSafeTraffic && !ac.emergency) {
            const bool dep = !ac.dep.empty() && ac.dep == app.airport;
            const bool arr = !ac.arr.empty() && ac.arr == app.airport;
            const bool vfr = upper(ac.rules) == "VFR";
            if (vfr) entry.line1 = L"■ " + entry.line1;
            else if (arr) entry.line1 = L"● " + entry.line1;
            else if (dep) entry.line1 = L"▲ " + entry.line1;
        }
        wchar_t alt[64];
        swprintf(alt, 64, L"%dft", ac.altitude);
        entry.alt = alt;
        entry.line2 = entry.alt;
        if (fpm >= 60) entry.arrow = L" ↥" + std::to_wstring(fpm);
        else if (fpm <= -60) entry.arrow = L" ↧" + std::to_wstring(-fpm);
        entry.line2 += entry.arrow;
        entry.line2 += L"\u3164";
        entry.line2 += std::to_wstring(ac.speed) + L"kt";
        wchar_t hdg[48];
        swprintf(hdg, 48, L"%d\u00b0", ac.heading);
        entry.line3 = hdg;
        entry.line3 += L"\u3164";
        entry.line3 += utf8ToWide(ac.type);

        const float width1 = ui.textWidth(entry.line1, entry.size, false, true);
        const float width2 = ui.textWidth(entry.line2, entry.size, false, true);
        const float width3 = ui.textWidth(entry.line3, entry.size, false, true);
        entry.blockW = std::max({width1, width2, width3});
        if (entry.badge) entry.blockW = std::max(entry.blockW, 26.0f);
        // src/main.js: LABEL_OFFSET_PX 10, LABEL_DROP_PX 4, first line raised
        // by LABEL_CALLSIGN_ASCENT_EM 0.78. Fixed screen pixels at every zoom.
        entry.baseRight = point.x + 10.0f + entry.blockW <= p.rect.right() - 6.0f;
        entry.baseY = point.y + 4.0f - entry.size * 0.78f;
        labels.push_back(entry);
    }

    struct Box {
        float left = 0, top = 0, right = 0, bottom = 0;
    };
    // Placement memory lives on App (autoLabelPlacements), so it survives a
    // redraw and follows the aircraft's own key.
    std::vector<Box> placed;
    const float edge = LABEL_EDGE_PAD_PX;
    const float margin = LABEL_MARGIN_PX;

    // Forget labels for aircraft that are no longer in the feed, so a reused
    // key never inherits another target's drag or automatic step.
    {
        std::unordered_set<std::string> liveKeys;
        for (const auto& ac : snap.aircraft) liveKeys.insert(ac.key.empty() ? ac.callsign : ac.key);
        for (auto it = app.userLabelOffsets.begin(); it != app.userLabelOffsets.end();) {
            if (liveKeys.count(it->first) == 0) it = app.userLabelOffsets.erase(it);
            else ++it;
        }
        for (auto it = app.autoLabelPlacements.begin(); it != app.autoLabelPlacements.end();) {
            if (liveKeys.count(it->first) == 0) it = app.autoLabelPlacements.erase(it);
            else ++it;
        }
    }

    std::stable_sort(labels.begin(), labels.end(), [&](const LabelEntry& a, const LabelEntry& b) {
        auto rank = [&](const LabelEntry& entry) {
            if (entry.selected) return 0;
            const std::string key = entry.ac->key.empty() ? entry.ac->callsign : entry.ac->key;
            // A tag the controller placed by hand is laid out first, so the
            // automatic tags are the ones that move around it.
            if (app.userLabelOffsets.count(key) != 0) return 1;
            return entry.emergency ? 2 : 3;
        };
        const int pa = rank(a);
        const int pb = rank(b);
        if (pa != pb) return pa < pb;
        return a.ac->key < b.ac->key;
    });

    for (const auto& entry : labels) {
        auto boxFor = [&](float dy, bool right) {
            Box box;
            box.left = right ? entry.point.x + 10.0f : entry.point.x - 10.0f - entry.blockW;
            box.right = box.left + entry.blockW;
            // The badge belongs to the block: its 19 px sit above the callsign
            // and take part in deconfliction, exactly like the web tag.
            box.top = entry.baseY + dy - entry.badgeOffset;
            box.bottom = box.top + entry.lineH * 3.0f + entry.badgeOffset;
            return box;
        };
        auto inside = [&](const Box& box) {
            return box.left >= p.rect.x + edge && box.right <= p.rect.right() - edge
                && box.top >= p.rect.y + edge && box.bottom <= p.rect.bottom() - edge;
        };
        auto overlap = [&](const Box& box, float gap = LABEL_MARGIN_PX) {
            float area = 0.0f;
            for (const auto& other : placed) {
                const float w = std::min(box.right, other.right + gap) - std::max(box.left, other.left - gap);
                const float h = std::min(box.bottom, other.bottom + gap) - std::max(box.top, other.top - gap);
                if (w > 0.0f && h > 0.0f) area += w * h;
            }
            return area;
        };

        const std::string key = entry.ac->key.empty() ? entry.ac->callsign : entry.ac->key;
        const float blockH = entry.lineH * 3.0f + entry.badgeOffset;
        float chosenDY = 0.0f;
        bool rightSide = entry.baseRight;
        Box chosen = boxFor(0.0f, entry.baseRight);

        auto user = app.userLabelOffsets.find(key);
        if (user != app.userLabelOffsets.end()) {
            // The controller moved this tag. It stays where he put it, in
            // screen pixels from its own aircraft (src/main.js userOffset=1),
            // and the automatic pass never touches it again.
            chosen.left = entry.point.x + user->second.dx;
            chosen.top = entry.point.y + user->second.dy;
            chosen.right = chosen.left + entry.blockW;
            chosen.bottom = chosen.top + blockH;
            const float minLeft = p.rect.x + edge;
            const float minTop = p.rect.y + edge;
            chosen.left = std::clamp(chosen.left, minLeft, std::max(minLeft, p.rect.right() - edge - entry.blockW));
            chosen.top = std::clamp(chosen.top, minTop, std::max(minTop, p.rect.bottom() - edge - blockH));
            chosen.right = chosen.left + entry.blockW;
            chosen.bottom = chosen.top + blockH;
            user->second.dx = chosen.left - entry.point.x;
            user->second.dy = chosen.top - entry.point.y;
            rightSide = chosen.left >= entry.point.x;
        } else if (!app.autoLabelLayout) {
            // Automatic layout off: every tag sits beside its symbol. This is
            // the quiet, fixed scope some controllers prefer.
            chosenDY = 0.0f;
            rightSide = entry.baseRight;
            chosen = boxFor(chosenDY, rightSide);
        } else {
            auto& prior = app.autoLabelPlacements[key];
            if (!prior.seen) {
                prior.seen = true;
                prior.dy = 0.0f;
                prior.right = entry.baseRight;
            }
            const Box priorBox = boxFor(prior.dy, prior.right);
            const bool priorInside = inside(priorBox);
            const bool priorClear = priorInside && overlap(priorBox, LABEL_TOUCH_GAP_PX) <= 0.001f;
            const Box homeBox = boxFor(0.0f, entry.baseRight);
            // Extra clearance for the move home: a block that is one pixel
            // clear must not send the tag home and back every frame.
            const bool homeClear = inside(homeBox) && overlap(homeBox, LABEL_HOME_CLEARANCE_PX) <= 0.001f;
            const bool held = priorInside && prior.changedAt != 0 &&
                (DWORD)(now - prior.changedAt) < (DWORD)LABEL_HOLD_MS;

            const bool displaced = prior.dy != 0.0f || prior.right != entry.baseRight;
            if (!held && displaced && homeClear) {
                // Its own line is clearly free again: one move home, then the
                // 500 ms hold keeps it there. The extra clearance is what stops
                // a tag hopping between its line and a step at a boundary.
                chosen = homeBox;
                chosenDY = 0.0f;
                rightSide = entry.baseRight;
                prior.changedAt = now;
            } else if (priorClear || held) {
                // A clear block is left exactly where it is. This is the rule
                // that makes the tag readable: the old loop re-derived the
                // place every frame and stored a box coordinate, so a tag with
                // an airline badge crept up 19 px per frame and snapped back.
                chosen = priorBox;
                chosenDY = prior.dy;
                rightSide = prior.right;
            } else {
                // The website's order: its own line, the place it already has,
                // the other side of its symbol, then whole-block steps down
                // and up. A block never travels sideways on its own.
                const float step = std::max(LABEL_MIN_STEP_PX, blockH + margin);
                const float overlapGain = std::max(8.0f, entry.blockW * blockH * LABEL_IMPROVE_FRACTION);
                struct Candidate { float dy; bool right; };
                std::vector<Candidate> candidates;
                auto addCandidate = [&](float dy, bool right) {
                    if (std::abs(dy) <= LABEL_MAX_OFFSET_PX) candidates.push_back({dy, right});
                };
                addCandidate(0.0f, entry.baseRight);
                addCandidate(prior.dy, prior.right);
                addCandidate(0.0f, !entry.baseRight);
                addCandidate(prior.dy, !entry.baseRight);
                for (int i = 1; i <= 6; ++i) {
                    const float dy = step * (float)i;
                    addCandidate(dy, entry.baseRight);
                    addCandidate(dy, !entry.baseRight);
                    addCandidate(-dy, entry.baseRight);
                    addCandidate(-dy, !entry.baseRight);
                }
                Box best = priorBox;
                float bestDY = prior.dy;
                bool bestRight = prior.right;
                float bestArea = priorInside ? overlap(priorBox, margin) : 1e30f;
                bool found = false;
                for (const auto& candidate : candidates) {
                    const Box box = boxFor(candidate.dy, candidate.right);
                    if (!inside(box)) continue;
                    const float area = overlap(box, margin);
                    if (area <= 0.001f) {
                        chosen = box;
                        chosenDY = candidate.dy;
                        rightSide = candidate.right;
                        found = true;
                        break;
                    }
                    // Only a clearly better slot wins: a tag that wobbles by
                    // a few square pixels must not jump between slots.
                    if (area + overlapGain < bestArea) {
                        bestArea = area;
                        best = box;
                        bestDY = candidate.dy;
                        bestRight = candidate.right;
                    }
                }
                if (!found) {
                    // No free slot. Stay on the current place unless another
                    // slot is clearly less covered: this is the readable
                    // fallback, and the 500 ms hold stops it running around.
                    const float priorArea = priorInside ? overlap(priorBox, margin) : 1e30f;
                    if (bestArea < 1e30f && bestArea + overlapGain < priorArea) {
                        chosen = best;
                        chosenDY = bestDY;
                        rightSide = bestRight;
                    } else {
                        chosen = priorBox;
                        chosenDY = prior.dy;
                        rightSide = prior.right;
                    }
                }
                if (chosenDY != prior.dy || rightSide != prior.right) prior.changedAt = now;
            }
            prior.dy = chosenDY;
            prior.right = rightSide;
        }
        auto placement = app.autoLabelPlacements.find(key);
        if (placement == app.autoLabelPlacements.end()) {
            placement = app.autoLabelPlacements.emplace(key, App::AutoLabelPlacement{}).first;
        }
        placement->second.drawDX = chosen.left - entry.point.x;
        placement->second.drawDY = chosen.top - entry.point.y;
        placed.push_back(chosen);

        const float connectX = rightSide ? chosen.left : chosen.left + entry.blockW;
        const float connectY = chosen.top + (entry.lineH * 3.0f + entry.badgeOffset) * 0.5f;
        // CSS .label-connector: stroke-opacity 0.6; hover is a readable lift.
        ui.line(connectX, connectY, entry.point.x, entry.point.y,
                entry.tone.withAlpha(entry.hover ? 0.9f : 0.6f), entry.hover ? 1.1f : 0.8f);
        if (entry.hover || entry.selected) {
            ui.fill(Rect(chosen.left, chosen.top, chosen.right - chosen.left, chosen.bottom - chosen.top),
                    palette::CYAN.withAlpha(entry.selected ? 0.08f : 0.06f), 3.0f);
        }

        const Color halo = palette::HALO;
        const float textTop = chosen.top + entry.badgeOffset;
        if (entry.badge) {
            // Inboard corner, like the web: on a left-hand block the badge's
            // right edge is the block's right edge (the side nearest the
            // aircraft), not the far outboard edge.
            const float badgeX = rightSide ? chosen.left : chosen.left + entry.blockW - 26.0f;
            Rect badgeBox(badgeX, chosen.top, 26.0f, 17.0f);
            ui.fill(badgeBox, Color(0.043f, 0.055f, 0.110f, 0.94f), 3.0f);
            ui.stroke(badgeBox, entry.tone.withAlpha(0.38f), 1.0f, 3.0f);
            if (!entry.badgePath.empty()) ui.imageFit(entry.badgePath, badgeBox.inset(1.5f), ImageFit::Contain);
        }
        ui.textOutlined(Rect(chosen.left, textTop, entry.blockW + 2, entry.lineH), entry.line1,
                        entry.tone, entry.size, halo, entry.emergency, true);
        ui.textOutlined(Rect(chosen.left, textTop + entry.lineH, entry.blockW + 2, entry.lineH),
                        entry.line2, entry.tone, entry.size, halo, true, true);
        ui.textOutlined(Rect(chosen.left, textTop + entry.lineH * 2, entry.blockW + 2, entry.lineH),
                        entry.line3, entry.tone.withAlpha(0.92f), entry.size, halo, true, true);
        // The arrow keeps the website's green / red, painted over the white line.
        if (!entry.arrow.empty()) {
            const float prefixW = ui.textWidth(entry.alt, entry.size, false, true);
            ui.textOutlined(Rect(chosen.left + prefixW, textTop + entry.lineH, entry.blockW, entry.lineH),
                            entry.arrow, entry.fpm >= 0 ? Color(0.310f, 0.902f, 0.702f) : Color(1.0f, 0.373f, 0.427f),
                            entry.size, halo, true, true);
        }
        // Clicking the aircraft OR anywhere on its data block opens the same
        // aircraft panel (the website's tag is part of the hit target). The
        // block was previously dead space, which is why clicking a tag looked
        // like the panel was broken.
        // The planform is about 15 px across, so a 14 px box left the wings and
        // tail dead. A 30 px box makes the whole symbol a click target.
        app.hit(Rect(entry.point.x - 18, entry.point.y - 18, 36, 36), "ac:" + key);
        app.hit(Rect(chosen.left - 2, chosen.top - 2, entry.blockW + 4,
                     entry.lineH * 3.0f + entry.badgeOffset + 4), "label:" + key);
        // Middle click on the data block toggles the website's pin star. The
        // rectangle is the same one the left click opens the panel with.
        app.pinHits.push_back({Rect(chosen.left - 2, chosen.top - 2, entry.blockW + 4,
                                    entry.lineH * 3.0f + entry.badgeOffset + 4), "pin:" + key});
    }
}
void drawScopeMarks(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    const DWORD now = GetTickCount();
    app.scopeMarks.erase(std::remove_if(app.scopeMarks.begin(), app.scopeMarks.end(),
                                        [&](const App::ScopeMark& mark) { return mark.until <= now; }),
                         app.scopeMarks.end());
    if (app.scopeMarks.empty()) return;
    for (const auto& mark : app.scopeMarks) {
        const Aircraft* found = nullptr;
        for (const auto& ac : snap.aircraft) {
            if ((ac.key.empty() ? ac.callsign : ac.key) == mark.key) { found = &ac; break; }
        }
        if (!found) continue;
        const D2D1_POINT_2F point = toScreen(p, found->x, found->y);
        const float x = point.x;
        const float y = point.y;
        const Color tone = mark.kind == 2 ? Color(1.0f, 0.231f, 0.231f)
                          : mark.kind == 1 ? Color(0.941f, 0.651f, 0.235f)
                                           : Color(0.263f, 0.851f, 0.482f);
        ui.circle(x, y, 20.0f, tone, false, mark.kind == 2 ? 2.4f : 1.6f);
        const wchar_t* label = mark.kind == 2 ? L"EM" : mark.kind == 1 ? L"OUT" : L"IN";
        ui.text(Rect(x - 20.0f, y - 36.0f, 40.0f, 13.0f), label, tone, 8.8f, true,
                Align::Center, true, false, Align::Center);
    }
}
} // namespace

const AirportPoint* airportTable(size_t& count) {
    count = std::size(AIRPORTS);
    return AIRPORTS;
}

const AirportPoint* findAirport(const std::string& code) {
    for (const auto& airport : AIRPORTS) {
        if (code == airport.code) return &airport;
    }
    return nullptr;
}

void App::drawRadar(Rect rect) {
    radarRect = rect;
    if (!rect.valid()) return;
    auto snap = snapshot();
    ui.clip(rect);
    ui.fill(rect, palette::MAP);

    Projection projection = makeProjection(*this, rect);
    drawMap(*this, ui, projection);

    // The website's ring set: 1 / 2.5 / 5 / 10 / 20 NM.
    const float ringDistances[] = {1.0f, 2.5f, 5.0f, 10.0f, 20.0f};
    for (float nm : ringDistances) {
        if (nm > range) continue;
        float radius = nm * NM * projection.scale;
        if (radius < 4) continue;
        bool major = nm >= 10.0f;
        ui.circle(projection.cx, projection.cy, radius,
                  major ? palette::RING_MAJOR : palette::RING, false, 1.0f);
        std::wstring label = (nm == std::floor(nm)) ? std::to_wstring((int)nm) : L"2.5";
        ui.text(Rect(projection.cx + 5, projection.cy - radius - 13, 60, 12),
                label + L" NM", palette::RING_LABEL, 9.0f, false, Align::Leading, true);
    }

    const AirportPoint* ap = findAirport(airport);
    const AirportWind windReading = airportWind(*snap, ap);

    drawFixes(*this, ui, projection);
    drawAirports(*this, ui, projection);
    if (windArrow) drawWindArrow(ui, projection, ap, windReading);
    drawApproachAids(*this, ui, projection);
    drawRoutePreviews(*this, ui, projection, *snap);
    drawAircraft(*this, ui, projection, *snap);
    drawScopeMarks(*this, ui, projection, *snap);
    // The website's incident rings: one hollow ring at the pair's midpoint,
    // amber for a Traffic Advisory and red for a confirmed Traffic Alert. They
    // come from the engine's markers, so closing a card does not hide one.
    const DWORD trafficNow = GetTickCount();
    for (const auto& marker : trafficMarkers) {
        if ((DWORD)(trafficNow - marker.at) > 3000) continue;
        const D2D1_POINT_2F point = toScreen(projection, marker.midX, marker.midY);
        const Color tone = marker.critical ? palette::DANGER : palette::WARNING;
        // An acute pair gets a heavier ring and a second outer ring, so "this
        // one is very close" is visible without reading the card.
        ui.circle(point.x, point.y, 18.0f, tone, false,
                  marker.acute ? 2.6f : (marker.critical ? 2.0f : 1.3f));
        if (marker.acute) ui.circle(point.x, point.y, 24.0f, tone, false, 1.2f);
        ui.text(Rect(point.x - 18.0f, point.y - 31.0f, 36.0f, 12.0f),
                marker.critical ? L"RA" : L"TA", tone, 8.4f, true, Align::Center, true);
    }
    drawHdgTool(*this, ui, projection, *snap);

    if (replayOnScope && !snap->replay.points.empty()) {
        drawReplayOverlay(rect);
    }

    // Background clicks are handled by WM_MOUSEMOVE's fallback (ac:clear).
    // Registering the whole radar as a hit here would sit on top of every
    // aircraft hit and swallow selection clicks.

    // The website draws the station, ATIS letter, wind and range controls in
    // its top bar, not as floating chips over the scope. They live in
    // App::drawScopeBar() now; the chart itself starts clean.

    // Scale bar. A 5 NM bar is wider than the scope long before the ground
    // zoom, so use the largest round length that still fits on screen.
    static const float barChoices[] = {5.0f, 2.0f, 1.0f, 0.5f, 0.2f, 0.1f, 0.05f, 0.02f};
    const float barLimit = rect.w * 0.34f;
    float barNm = barChoices[sizeof(barChoices) / sizeof(barChoices[0]) - 1];
    for (float nm : barChoices) {
        if (nm * NM * projection.scale <= barLimit) { barNm = nm; break; }
    }
    const float barLength = barNm * NM * projection.scale;
    float barX = rect.x + 18;
    float barY = rect.bottom() - 28;
    ui.line(barX, barY, barX + barLength, barY, palette::DIM, 1.0f);
    ui.line(barX, barY - 4, barX, barY + 4, palette::DIM, 1.0f);
    ui.line(barX + barLength, barY - 4, barX + barLength, barY + 4, palette::DIM, 1.0f);
    ui.text(Rect(barX, barY - 18, barLength + 20, 12), scopeRangeText(barNm), palette::FAINT, 9.0f, false, Align::Center, true);

    if (!selected.empty()) {
        auto found = std::find_if(snap->aircraft.begin(), snap->aircraft.end(), [&](const Aircraft& ac) {
            return ac.callsign == selected || ac.key == selected;
        });
        const Aircraft* shown = found != snap->aircraft.end() ? &*found : nullptr;
        if (!shown && boardSelection &&
            (boardSelection->key == selected || boardSelection->callsign == selected)) {
            shown = &*boardSelection;
        }
        if (shown) {
            // #info-overlay: 280 px wide, 20 px from the scope's right and
            // bottom edges, max-height calc(100vh - 80px), overflow-y auto.
            const float panelW = std::min(280.0f, std::max(260.0f, rect.w - 40.0f));
            const float panelH = std::min(rect.h - 24.0f, std::max(240.0f, rect.h - 40.0f));
            aircraftPanelRect = Rect(rect.right() - panelW - 20.0f,
                                     rect.bottom() - panelH - 20.0f, panelW, panelH);
            // Website surface override: only the panel's plate follows
            // Settings -> Graphics -> Advanced -> Aircraft panel; its text and
            // accents stay on the global radar theme. The map underneath keeps
            // its own surface.
            palette::apply(theme);
            drawAircraftPanel(aircraftPanelRect, *shown);
            palette::apply(surfaceMode(0));
        } else {
            aircraftPanelRect = {};
        }
    } else {
        aircraftPanelRect = {};
    }

    long long now = (long long)std::chrono::duration_cast<std::chrono::seconds>(
                        std::chrono::system_clock::now().time_since_epoch()).count();
    bool stale = snap->dataAt == 0 || now - snap->dataAt > 15;
    if (stale) {
        Rect badge(rect.cx() - 92, rect.y + 14, 184, 30);
        ui.fill(badge, Color(0.22f, 0.12f, 0.03f, 0.92f), 7.0f);
        ui.stroke(badge, Color(1.0f, 0.71f, 0.33f, 0.5f), 1.0f, 7.0f);
        ui.text(badge, snap->dataAt == 0 ? L"CONNECTING…" : L"STALE · RETRYING", palette::WARNING, 10.0f,
                true, Align::Center, true, false, Align::Center);
    }
    ui.clipPop();
}

void App::drawReplayOverlay(Rect rect) {
    auto snap = snapshot();
    const auto points = replayWindow(snap->replay, extras.replayMinutes);
    if (points.empty()) return;
    Projection projection = makeProjection(*this, rect);
    for (size_t i = 1; i < points.size(); ++i) {
        auto a = toScreen(projection, points[i - 1].x, points[i - 1].y);
        auto b = toScreen(projection, points[i].x, points[i].y);
        float t = (float)i / (float)points.size();
        Color color = t <= replayProgress ? palette::ACCENT.withAlpha(0.85f) : palette::ACCENT.withAlpha(0.22f);
        ui.line(a.x, a.y, b.x, b.y, color, 2.0f);
    }
    size_t index = (size_t)(std::clamp(replayProgress, 0.0f, 1.0f) * (points.size() - 1));
    const auto& point = points[index];
    auto screen = toScreen(projection, point.x, point.y);
    ui.circle(screen.x, screen.y, 7.0f, palette::ACCENT, true);
    ui.circle(screen.x, screen.y, 11.0f, palette::ACCENT.withAlpha(0.5f), false, 1.2f);
    ui.text(Rect(screen.x + 12, screen.y - 12, 160, 26),
            utf8ToWide(snap->replay.callsign + "  " + std::to_string(point.alt) + " ft"),
            palette::TEXT_COLOR, 10.0f, true, Align::Leading, true);

    // D14: same 2-minute window, 1x/8x/32x/120x speeds and play/pause/scrub
    // controls as the web replay player.
    Rect bar(rect.cx() - 250, rect.bottom() - 78, 500, 54);
    replayScrubRect = {bar.x + 50, bar.y + 30, bar.w - 110, 4};
    ui.fill(bar, palette::DEEP.withAlpha(0.94f), 8.0f);
    ui.stroke(bar, palette::BORDER_STRONG, 1.0f, 8.0f);
    Rect play(bar.x + 8, bar.y + 19, 34, 24);
    ui.fill(play, palette::ACCENT, 5.0f);
    ui.text(play, replayPlaying ? L"II" : L"▶", palette::BG, 11.0f, true, Align::Center, true, false, Align::Center);
    hit(play, "replay:play");
    Rect track(bar.x + 50, bar.y + 30, bar.w - 110, 4);
    ui.fill(track, Color(1, 1, 1, 0.12f), 2.0f);
    ui.fill({track.x, track.y, track.w * replayProgress, track.h}, palette::ACCENT, 2.0f);
    hit({track.x, track.y - 10, track.w, 24}, "replay:scrub");
    const int speeds[4] = {1, 8, 32, 120};
    for (int i = 0; i < 4; ++i) {
        const int sp = speeds[i];
        Rect sb(bar.x + 50 + i * 52, bar.y + 5, 48, 18);
        const bool on = replaySpeed == sp;
        ui.fill(sb, on ? palette::ACCENT : palette::PANEL_ALT, 4.0f);
        ui.text(sb, utf8ToWide(std::to_string(sp) + "x"), on ? palette::BG : palette::DIM,
                8.0f, true, Align::Center, true, false, Align::Center);
        hit(sb, "replay:speed:" + std::to_string(sp));
    }
    const long long replaySpan = points.size() > 1 ? points.back().ts - points.front().ts : 0;
    const long long elapsed = (long long)std::llround(std::clamp(replayProgress, 0.0f, 1.0f) * (double)replaySpan);
    const long long totalSec = std::max(0LL, replaySpan);
    const std::string clockText = std::to_string(elapsed / 60) + ":" + (elapsed % 60 < 10 ? "0" : "") + std::to_string(elapsed % 60) +
                                  " / " + std::to_string(totalSec / 60) + ":" + (totalSec % 60 < 10 ? "0" : "") + std::to_string(totalSec % 60);
    ui.text(Rect(bar.x + 270, bar.y + 5, 190, 18),
            utf8ToWide((extras.replayMinutes == 2 ? std::string("2 MIN") : (extras.replayMinutes == 0 ? std::string("FULL") : "last " + std::to_string(extras.replayMinutes) + " min")) +
                       "  ·  " + clockText),
            palette::DIM, 8.5f, false, Align::Leading, true);
    Rect close(bar.right() - 32, bar.y + 19, 24, 24);
    ui.text(close, L"×", palette::DIM, 15.0f, false, Align::Center, false, false, Align::Center);
    hit(close, "replay:close");
}

namespace {
// #info-overlay is not the generic .overlay plate: every surface theme ships
// its own background/border pair for this panel in public/style.css and
// public/style-gold.css. Keep those values here instead of deriving them from
// the chrome palette, so Gold transparent stays 94% transparent like the web.
struct PanelPlate {
    Color bg;
    Color border;
    Color top;
    Color cell;
    Color cellBorder;
    Color accentHover;
    Color accentRing;
};

PanelPlate aircraftPanelPlate(int mode) {
    switch (mode) {
        case 1: // transparent
            return {Color(0.0157f, 0.0314f, 0.0549f, 0.01f),
                    Color(1.0f, 1.0f, 1.0f, 0.34f),
                    Color(0.4353f, 0.3882f, 0.8471f),
                    Color(0.0157f, 0.0314f, 0.0549f, 0.01f),
                    Color(1.0f, 1.0f, 1.0f, 0.22f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
        case 2: // cyan black
            return {Color(0.0118f, 0.0824f, 0.1059f),
                    Color(0.0431f, 0.3373f, 0.3882f),
                    Color(0.1098f, 0.7686f, 0.8627f),
                    Color(0.0235f, 0.1255f, 0.1569f),
                    Color(0.0471f, 0.2745f, 0.3216f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
        case 3: // gold
            return {Color(0.0902f, 0.0667f, 0.0275f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.40f),
                    Color(0.8314f, 0.6863f, 0.2157f),
                    Color(0.1255f, 0.0941f, 0.0392f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.24f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.16f),
                    Color(0.6627f, 0.5255f, 0.1333f)};
        case 4: // gold transparent
            return {Color(0.0784f, 0.0588f, 0.0235f, 0.06f),
                    Color(0.9529f, 0.8588f, 0.5647f, 0.42f),
                    Color(0.8314f, 0.6863f, 0.2157f),
                    Color(0.0784f, 0.0588f, 0.0235f, 0.05f),
                    Color(0.9529f, 0.8588f, 0.5647f, 0.25f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.16f),
                    Color(0.6627f, 0.5255f, 0.1333f)};
        default: // full dark
            return {Color(0.0667f, 0.0784f, 0.1647f),
                    Color(0.7059f, 0.7373f, 1.0f, 0.24f),
                    Color(0.4353f, 0.3882f, 0.8471f),
                    Color(0.0314f, 0.0353f, 0.1020f),
                    Color(0.5882f, 0.6275f, 1.0f, 0.14f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
    }
}
} // namespace

void App::drawAircraftPanel(Rect rect, const Aircraft& ac) {
    auto snap = snapshot();
    const int panelMode = surfaceMode(1);
    PanelPlate plate = aircraftPanelPlate(panelMode);
    // #info-overlay is a dark glass plate on every published surface theme.
    // A stale surface value used to paint it light blue; pin the plate here.
    plate.bg = Color(0.043f, 0.051f, 0.075f, 0.97f);
    plate.border = Color(0.55f, 0.60f, 0.80f, 0.30f);
    plate.cell = Color(0.075f, 0.090f, 0.130f, 0.94f);
    plate.cellBorder = Color(0.55f, 0.60f, 0.80f, 0.16f);
    const Color savedText = palette::TEXT_COLOR;
    const Color savedDim = palette::DIM;
    const Color savedFaint = palette::FAINT;
    struct PanelPaletteGuard {
        Color text, dim, faint;
        ~PanelPaletteGuard() { palette::TEXT_COLOR = text; palette::DIM = dim; palette::FAINT = faint; }
    } paletteGuard{savedText, savedDim, savedFaint};
    palette::TEXT_COLOR = Color(0.945f, 0.953f, 0.980f);
    palette::DIM = Color(0.824f, 0.855f, 0.910f, 0.82f);
    palette::FAINT = Color(0.690f, 0.735f, 0.820f, 0.60f);
    // .callsign-code is accent-2 on gold surfaces and #47e3f4 on cyan; the
    // global theme's cyan token is only correct for the dark/transparent plate.
    const Color callsignColor = (panelMode == 3 || panelMode == 4)
        ? Color(0.9412f, 0.8431f, 0.5490f)
        : panelMode == 2 ? Color(0.2784f, 0.8902f, 0.9569f) : palette::CYAN;
    const std::string key = ac.key.empty() ? ac.callsign : ac.key;
    const DWORD panelNow = GetTickCount();
    if (aircraftPanelKey != key) {
        aircraftPanelKey = key;
        aircraftPanelShown = key;
        aircraftPanelOpenedAt = panelNow;
        scrollAircraftPanel = 0.0f;
        scrollAircraftTarget = 0.0f;
        animationUntil = panelNow + 240;
    }
    float reveal = 1.0f;
    if (aircraftPanelOpenedAt != 0) {
        reveal = std::clamp((float)(panelNow - aircraftPanelOpenedAt) / 180.0f, 0.0f, 1.0f);
        if (reveal < 1.0f) animationUntil = panelNow + 60;
    }
    const float revealEase = 1.0f - (1.0f - reveal) * (1.0f - reveal);
    if (revealEase < 0.999f) rect.x += (1.0f - revealEase) * 18.0f;
    aircraftPanelRect = rect;

    // .overlay { border-radius: 10px; padding: 14px; border: 1px solid
    // var(--hairline-strong); } - the final website layer, not the old 5 px
    // approximation. #info-overlay keeps one hairline along the top.
    ui.fill(rect, plate.bg, 10.0f);
    ui.stroke(rect, ac.emergency ? palette::DANGER.withAlpha(0.7f) : plate.border, 1.0f, 10.0f);

    // .overlay { padding: 14px; } - the panel's own inset, not a second card.
    const float padX = 14.0f;
    const float topPad = 14.0f;
    const float cw = rect.w - padX * 2;
    const float contentTop = rect.y + 14.0f;
    const float contentBottom = rect.bottom() - 14.0f;
    float y = rect.y + topPad - scrollAircraftPanel;

    auto visibleHit = [&](Rect area, const std::string& id) {
        if (area.y >= contentTop - 0.5f && area.bottom() <= contentBottom + 0.5f) hit(area, id);
    };
    auto text = [&](Rect area, const std::wstring& value, Color color, float size, bool bold = false,
                    Align align = Align::Leading, bool mono = false, bool wrap = false,
                    Align vertical = Align::Leading) {
        // Transparent / gold-transparent panels add text-shadow: 0 1px 2px
        // rgba(0,0,0,.9) on the website so labels stay legible over the map.
        if (panelMode == 1 || panelMode == 4) {
            ui.text({area.x, area.y + 1.0f, area.w, area.h}, value, Color(0, 0, 0, 0.90f),
                    size, bold, align, mono, wrap, vertical);
        }
        ui.text(area, value, color, size, bold, align, mono, wrap, vertical);
    };

    ui.clip({rect.x + 1, contentTop, rect.w - 2, contentBottom - contentTop});

    const bool filed = !ac.filedCallsign.empty() || !ac.route.empty() ||
                       !ac.dep.empty() || !ac.arr.empty();
    const std::string carrier = carrierOf(ac.key);
    const std::string logoCarrier = logoIcaoFor(ac.key);
    const bool logoExpected = media->logoKnown(logoCarrier);
    const std::wstring logoPath = logoExpected ? media->logo(logoCarrier) : std::wstring();
    const std::string airline = upper(airlinedata::nameFor(carrier.c_str()));
    std::string normalCallsign = !ac.filedCallsign.empty() ? ac.filedCallsign : ac.callsign;
    if (normalCallsign.empty()) normalCallsign = ac.key;
    const std::string icaoLine = icaoStyleCallsign(ac);
    const bool showIcao = icaoLine.size() >= 3 && icaoLine != normalCallsign;

    float headerX = rect.x + padX;
    if (logoExpected) {
        Rect logoBox(headerX, y, 30, 30);
        ui.fill(logoBox, plate.cell, 7.0f);
        ui.stroke(logoBox, plate.cellBorder, 1.0f, 7.0f);
        if (!logoPath.empty()) ui.imageFit(logoPath, logoBox.inset(3.0f), ImageFit::Contain);
        headerX += 35.0f;
    }
    const std::string tagText = ac.type.empty() ? "--" : upper(ac.type);
    const float tagW = std::max(38.0f, ui.textWidth(utf8ToWide(tagText), 9.6f, true, true) + 10.0f);
    Rect tag(rect.right() - padX - tagW, y + 1.0f, tagW, 19);
    ui.fill(tag, plate.accentHover, 5.0f);
    ui.stroke(tag, plate.accentRing, 1.0f, 5.0f);
    text(tag, utf8ToWide(tagText), palette::TEXT_COLOR, 9.6f, false, Align::Center, true, false, Align::Center);
    const float callsignW = std::max(60.0f, rect.right() - padX - tagW - 5.0f - headerX);
    text(Rect(headerX, y - 1.0f, callsignW, 21), utf8ToWide(normalCallsign), callsignColor, 18.4f,
         true, Align::Leading, true);
    float lineY = y + 21.0f;
    if (showIcao) {
        text(Rect(headerX, lineY, callsignW, 11), utf8ToWide("ICAO " + icaoLine), palette::DIM,
             8.0f, false, Align::Leading, true);
        lineY += 9.0f;
    }
    if (!airline.empty()) {
        text(Rect(headerX, lineY, callsignW, 11), utf8ToWide(airline), palette::DIM, 8.8f,
             false, Align::Leading, true);
    }
    y += 40.0f;
    text(Rect(rect.x + padX, y, cw, 15), utf8ToWide(ac.player), palette::TEXT_COLOR.withAlpha(0.85f),
         9.6f, false, Align::Leading, true, false, Align::Center);
    y += 19.0f;

    // DETAILED INFO: the live values sit directly under the callsign/player
    // header, before the photo and the filed-plan cards. On the website the
    // ALT/HDG/SPD/GS/V/S/WIND grid is the first block a click reveals; keeping
    // it at the bottom made a controller scroll before seeing the numbers.
    y += 6.0f;
    const float gap = 4.0f;
    const float cellW = (cw - gap * 3.0f) / 4.0f;
    auto dataCell = [&](Rect cell, const wchar_t* label, const std::wstring& value,
                        const wchar_t* unit, Color valueColor) {
        ui.fill(cell, plate.cell, 4.0f);
        ui.stroke(cell, plate.cellBorder, 1.0f, 4.0f);
        text(Rect(cell.x + 5, cell.y + 3, cell.w - 10, 9), label, palette::DIM, 8.5f, true, Align::Leading, true);
        text(Rect(cell.x + 5, cell.y + 12, cell.w - 10, 16), value, valueColor,
             14.5f, true, Align::Leading, true);
        if (unit && *unit) {
            const float valueW = ui.textWidth(value, 14.5f, true, true);
            text(Rect(cell.x + 7 + valueW, cell.y + 17, cell.w - valueW - 9, 10), unit,
                 palette::DIM, 7.6f, false, Align::Leading, true);
        }
    };
    wchar_t headingText[16];
    swprintf(headingText, 16, L"%03d", ac.heading);
    dataCell(Rect(rect.x + padX, y, cellW, 31), L"ALT", std::to_wstring(ac.altitude), L"ft", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap), y, cellW, 31), L"HDG", headingText, L"°", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap) * 2, y, cellW, 31), L"SPD", std::to_wstring(ac.speed), L"kt", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap) * 3, y, cellW, 31), L"GS", std::to_wstring(ac.groundspeed), L"kt", palette::TEXT_COLOR);
    y += 35.0f;
    int fpm = 0;
    auto fpmEntry = altTrack.find(ac.key);
    if (fpmEntry != altTrack.end()) fpm = fpmEntry->second.fpm;
    Rect vsCell(rect.x + padX, y, cellW, 31);
    ui.fill(vsCell, plate.cell, 4.0f);
    ui.stroke(vsCell, plate.cellBorder, 1.0f, 4.0f);
    text(Rect(vsCell.x + 5, vsCell.y + 3, vsCell.w - 10, 9), L"V/S", palette::DIM, 8.5f, true, Align::Leading, true);
    std::wstring fpmValue = fpm > 0 ? L"+" + std::to_wstring(fpm) : std::to_wstring(fpm);
    text(Rect(vsCell.x + 5, vsCell.y + 12, vsCell.w - 10, 16), fpmValue,
         fpm > 0 ? palette::SUCCESS : (fpm < 0 ? palette::DANGER : palette::TEXT_COLOR),
         14.5f, true, Align::Leading, true);
    Rect windCell(rect.x + padX + cellW + gap, y, cw - cellW - gap, 31);
    ui.fill(windCell, plate.cell, 4.0f);
    ui.stroke(windCell, plate.cellBorder, 1.0f, 4.0f);
    const AirportPoint* currentField = findAirport(airport);
    const AirportWind panelWind = airportWind(*snap, currentField);
    std::string windText = "—";
    std::wstring windLabel = L"WIND";
    if (panelWind.ok) {
        wchar_t wind[32];
        swprintf(wind, 32, L"%03d°/%02dkt", panelWind.dir, panelWind.spd);
        windText = wideToUtf8(wind);
        windLabel = L"WIND · FIELD";
    } else if (!ac.wind.empty()) {
        windText = ac.wind;
        windLabel = L"WIND · ACFT";
    }
    text(Rect(windCell.x + 5, windCell.y + 3, windCell.w - 10, 9), windLabel, palette::DIM, 8.5f, true, Align::Leading, true);
    text(Rect(windCell.x + 5, windCell.y + 12, windCell.w - 10, 16), utf8ToWide(windText), palette::TEXT_COLOR,
         13.2f, true, Align::Leading, true);
    y += 39.0f;

    // Reference photo of the type, only once it is really on disk. The website
    // hides the block while loading or when AircraftWikiMap has no entry.
    const aircraft::Shape* shape = shapeForType(ac.type);
    const std::string photoType = shape ? shape->code : ac.type;
    MediaCache::Photo photo = media->photo(photoType);
    WIN32_FILE_ATTRIBUTE_DATA photoInfo{};
    const bool photoLarge = GetFileAttributesExW(photo.path.c_str(), GetFileExInfoStandard, &photoInfo) &&
        (((unsigned long long)photoInfo.nFileSizeHigh << 32) | photoInfo.nFileSizeLow) > 30000ULL;
    if (!photo.path.empty() && photoLarge) {
        y += 8.0f;
        Rect photoRect(rect.x + padX, y, cw, cw * 9.0f / 16.0f);
        ui.fill(photoRect, plate.cell, 6.0f);
        ui.clip(photoRect.inset(1.0f));
        ui.imageFit(photo.path, photoRect.inset(1.0f), ImageFit::Cover);
        ui.clipPop();
        ui.fill(photoRect.inset(1.0f), Color(0.020f, 0.028f, 0.050f, 0.42f), 6.0f);
        Rect credit(photoRect.x, photoRect.bottom() - 20.0f, photoRect.w, 20.0f);
        ui.fill(credit, Color(0.016f, 0.024f, 0.055f, 0.72f));
        text(Rect(credit.x + 6, credit.y, credit.w - 12, credit.h), utf8ToWide(photo.credit),
             palette::DIM, 9.5f, false, Align::Leading, false, false, Align::Center);
        ui.stroke(photoRect, plate.cellBorder, 1.0f, 6.0f);
        y += photoRect.h + 8.0f;
        // The photo is clipped to its box; repaint the body plate below it so a
        // leaked cover bitmap can never tint the whole information panel.
        // The photo's backdrop ran square into the plate and squared off the
        // bottom corners; keep the 10 px radius the overlay is drawn with.
        if (y < rect.bottom() - 2.0f) ui.fill({rect.x + 1, y, rect.w - 2, rect.bottom() - y - 2}, plate.bg, 10.0f);
    }

    // Dep → arr boxes, exactly 60 px high with the circular plane badge.
    y += 4.0f;
    Rect routeBox(rect.x + padX, y, cw, 60);
    const float half = routeBox.w * 0.5f;
    Rect depBox(routeBox.x, routeBox.y, half, routeBox.h);
    Rect arrBox(routeBox.x + half, routeBox.y, half, routeBox.h);
    ui.fill(depBox, plate.cell, 5.0f);
    ui.fill(arrBox, plate.cell, 5.0f);
    ui.fill({routeBox.cx() - 1, routeBox.y, 2, routeBox.h}, plate.bg, 1.0f);
    const AirportPoint* depField = ac.dep.empty() ? nullptr : findAirport(ac.dep);
    const AirportPoint* arrField = ac.arr.empty() ? nullptr : findAirport(ac.arr);
    text(Rect(depBox.x, depBox.y + 5, depBox.w, 28), utf8ToWide(ac.dep.empty() ? "----" : ac.dep),
         palette::CYAN, 22.4f, true, Align::Center, true, false, Align::Center);
    text(Rect(depBox.x, depBox.y + 34, depBox.w, 14),
         utf8ToWide(depField ? depField->name : (ac.dep.empty() ? "NO FILED DEP" : ac.dep)),
         palette::DIM, 9.0f, false, Align::Center, false, false, Align::Center);
    text(Rect(arrBox.x, arrBox.y + 5, arrBox.w, 28), utf8ToWide(ac.arr.empty() ? "----" : ac.arr),
         palette::CYAN, 22.4f, true, Align::Center, true, false, Align::Center);
    text(Rect(arrBox.x, arrBox.y + 34, arrBox.w, 14),
         utf8ToWide(arrField ? arrField->name : (ac.arr.empty() ? "NO FILED ARR" : ac.arr)),
         palette::DIM, 9.0f, false, Align::Center, false, false, Align::Center);
    Rect planeBadge(routeBox.cx() - 14, routeBox.cy() - 14, 28, 28);
    ui.fill(planeBadge, plate.cell, 14.0f);
    ui.stroke(planeBadge, plate.border, 1.0f, 14.0f);
    ui.triangle(planeBadge.cx() - 5, planeBadge.cy() - 5, planeBadge.cx() + 6, planeBadge.cy(),
                planeBadge.cx() - 5, planeBadge.cy() + 5, palette::CYAN);
    y += 64.0f;

    float flownNm = 0.0f;
    float remainingNm = 0.0f;
    float totalNm = 0.0f;
    float progress = 0.0f;
    // A filed-only strip has no current position, so a straight-line progress
    // bar from (0,0) would be invented data. The website's filed-only row
    // likewise has no live route-progress/ETA card.
    bool routeKnown = !ac.boardOnly && depField && arrField && (depField != arrField);
    if (routeKnown) {
        // src/main.js buildRouteProgressHTML(): straight-line flown / total,
        // and the card is hidden when the two fields are less than 1 NM apart.
        const float vx = (float)(arrField->x - depField->x);
        const float vy = (float)(arrField->y - depField->y);
        const float length2 = vx * vx + vy * vy;
        totalNm = std::sqrt(length2) / NM;
        if (totalNm < 1.0f) {
            routeKnown = false;
        } else {
            const float px = (float)ac.x - depField->x;
            const float py = (float)ac.y - depField->y;
            flownNm = std::sqrt(px * px + py * py) / NM;
            const float rx = (float)ac.x - arrField->x;
            const float ry = (float)ac.y - arrField->y;
            remainingNm = std::sqrt(rx * rx + ry * ry) / NM;
            progress = std::clamp(flownNm / totalNm, 0.0f, 1.0f);
        }
    }
    if (routeKnown) {
        const float headY = y + 4.0f;
        text(Rect(rect.x + padX, headY, cw * 0.55f, 13),
             utf8ToWide(std::string(depField->code) + "  " + depField->name), palette::TEXT_COLOR,
             10.9f, true, Align::Leading, true);
        text(Rect(rect.x + padX + cw * 0.55f, headY, cw * 0.45f, 13),
             utf8ToWide(std::string(arrField->code) + "  " + arrField->name), palette::TEXT_COLOR,
             10.9f, true, Align::Trailing, true);
        // The website builds this card from info.speed (not groundspeed) and
        // accepts 20 kt or more; it also rounds the minutes before formatting.
        const float speed = (float)ac.speed;
        int etaMinutes = 0;
        bool etaKnown = false;
        if (speed >= 20.0f) {
            etaMinutes = (int)std::lround(remainingNm / speed * 60.0f);
            etaKnown = etaMinutes <= 480;
        }
        // Date#toLocaleTimeString in the browser is LOCAL time; the old native
        // ETA called shortTime(), which is UTC, so it could differ by hours.
        auto localClock = [](long long epoch) {
            time_t value = (time_t)epoch;
            tm local{};
            localtime_s(&local, &value);
            wchar_t buffer[16];
            swprintf(buffer, 16, L"%02d:%02d", local.tm_hour, local.tm_min);
            return std::wstring(buffer);
        };
        Rect track(rect.x + padX, y + 23.0f, cw, 6);
        ui.fill(track, plate.cell, 3.0f);
        ui.stroke(track, plate.cellBorder, 1.0f, 3.0f);
        if (progress > 0.005f) {
            ui.fill({track.x, track.y, track.w * progress, track.h}, palette::CYAN, 3.0f);
        }
        ui.circle(track.x, track.cy(), 3.5f, plate.cell, true);
        ui.circle(track.x, track.cy(), 3.5f, plate.border, false, 1.0f);
        ui.circle(track.right(), track.cy(), 3.5f, palette::CYAN, true);
        // main.js route-progress marker is clamped to 2-98% of the track.
        const float markerPct = std::clamp(progress, 0.02f, 0.98f);
        const float planeX = track.x + track.w * markerPct;
        ui.circle(planeX, track.cy(), 12.0f, Color(0.043f, 0.059f, 0.122f), true);
        ui.circle(planeX, track.cy(), 12.0f, palette::CYAN, false, 1.0f);
        ui.triangle(planeX - 4, track.cy() - 4, planeX + 5, track.cy(),
                    planeX - 4, track.cy() + 4, palette::CYAN);
        wchar_t etaText[48] = L"ETA --:--Z";
        if (etaKnown) {
            const std::wstring eta = localClock((long long)time(nullptr) + (long long)etaMinutes * 60);
            swprintf(etaText, 48, L"ETA %sZ · %d min", eta.c_str(), etaMinutes);
        }
        const std::wstring flownLabel = flownNm < 1.0f ? L"<1 NM FLOWN"
            : utf8ToWide(fmtInt((int)std::lround(flownNm)) + " NM FLOWN");
        const std::wstring remainingLabel = remainingNm < 1.0f ? L"<1 NM · LANDING"
            : utf8ToWide(fmtInt((int)std::lround(remainingNm)) + " NM TO GO");
        text(Rect(rect.x + padX, y + 36.0f, cw * 0.36f, 14), flownLabel,
             palette::DIM, 11.2f, false, Align::Leading, true);
        text(Rect(rect.x + padX + cw * 0.30f, y + 36.0f, cw * 0.40f, 14), etaText,
             palette::CYAN, 11.2f, true, Align::Center, true);
        text(Rect(rect.x + padX + cw * 0.68f, y + 36.0f, cw * 0.32f, 14), remainingLabel,
             palette::DIM, 11.2f, false, Align::Trailing, true);
        y += 58.0f;
    }

    // FILED FLIGHT PLAN: the panel's single plan summary. The old duplicate
    // card at the bottom is deliberately not drawn twice.
    y += 4.0f;
    if (filed) {
        Rect card(rect.x + padX, y, cw, 111);
        ui.fill(card, plate.cell, 6.0f);
        ui.stroke(card, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(card.x + 9, card.y + 7, card.w - 90, 16), L"FILED FLIGHT PLAN", palette::CYAN,
             11.5f, true, Align::Leading, true);
        float badgeX = card.right() - 9.0f;
        if (!ac.level.empty()) {
            const std::string value = "FL" + ac.level;
            const float width = std::max(32.0f, ui.textWidth(utf8ToWide(value), 10.6f, true, true) + 10.0f);
            badgeX -= width;
            Rect badge(badgeX, card.y + 7, width, 17);
            ui.fill(badge, palette::HOVER, 4.0f);
            ui.stroke(badge, palette::CYAN.withAlpha(0.35f), 1.0f, 4.0f);
            text(badge, utf8ToWide(value), palette::CYAN, 10.6f, true, Align::Center, true, false, Align::Center);
            badgeX -= 4.0f;
        }
        if (!ac.rules.empty()) {
            const std::string value = upper(ac.rules);
            const float width = std::max(30.0f, ui.textWidth(utf8ToWide(value), 10.6f, true, true) + 10.0f);
            badgeX -= width;
            Rect badge(badgeX, card.y + 7, width, 17);
            ui.fill(badge, palette::HOVER, 4.0f);
            ui.stroke(badge, plate.cellBorder, 1.0f, 4.0f);
            text(badge, utf8ToWide(value), palette::DIM, 10.6f, true, Align::Center, true, false, Align::Center);
        }
        ui.fill({card.x + 9, card.y + 29, card.w - 18, 1}, plate.cellBorder);
        text(Rect(card.x + 9, card.y + 34, card.w - 18, 10), L"ROUTE", palette::DIM,
             9.9f, true, Align::Leading, true);
        Rect routeValue(card.x + 9, card.y + 46, card.w - 18, 42);
        ui.fill(routeValue, plate.cell, 4.0f);
        text(routeValue.inset(4.0f, 2.0f, 4.0f, 2.0f),
             utf8ToWide(ac.route.empty() ? "NO ROUTE FILED" : ac.route),
             ac.route.empty() ? palette::FAINT : palette::TEXT_COLOR, 12.5f, false,
             Align::Leading, true, true);
        const std::string meta = "DEP " + (ac.dep.empty() ? std::string("----") : ac.dep) +
            "   ARR " + (ac.arr.empty() ? std::string("----") : ac.arr) +
            "   CRZ " + (ac.level.empty() ? std::string("--") : ("FL" + ac.level));
        text(Rect(card.x + 9, card.y + 93, card.w - 18, 12), utf8ToWide(meta), palette::DIM,
             10.6f, false, Align::Leading, true);
        y += 115.0f;
    } else {
        Rect card(rect.x + padX, y, cw, 54);
        ui.fill(card, plate.cell, 6.0f);
        ui.stroke(card, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(card.x + 9, card.y + 7, card.w - 18, 13), L"NO FILED PLAN", palette::TEXT_COLOR,
             10.0f, true, Align::Leading, true);
        text(Rect(card.x + 9, card.y + 23, card.w - 18, 25),
             L"The feed has no flight-plan record for this aircraft.", palette::DIM,
             10.0f, false, Align::Leading, false, true);
        y += 58.0f;
    }

    if (filed) {
        // #fpl-extra-container. The current website keeps the element empty
        // because everything else is already above; the native panel uses it
        // for the four filed values the feed does carry, so no information is
        // printed twice inside the same card.
        Rect extra(rect.x + padX, y, cw, 60);
        ui.fill(extra, plate.cell.withAlpha(0.6f), 5.0f);
        ui.stroke(extra, plate.cellBorder, 1.0f, 5.0f);
        auto extraCell = [&](float cx, float cy, const wchar_t* label, const std::string& value) {
            text(Rect(cx, cy, cw * 0.5f - 14, 10), label, palette::FAINT, 7.8f, true, Align::Leading, true);
            text(Rect(cx, cy + 9, cw * 0.5f - 14, 13), utf8ToWide(value), palette::TEXT_COLOR,
                 9.6f, true, Align::Leading, true);
        };
        extraCell(extra.x + 7, extra.y + 5, L"FILED CALLSIGN", normalCallsign);
        extraCell(extra.x + cw * 0.5f + 2, extra.y + 5, L"RULES", ac.rules.empty() ? "--" : upper(ac.rules));
        extraCell(extra.x + 7, extra.y + 30, L"CRUISE", ac.level.empty() ? "--" : ("FL" + ac.level));
        int fixes = 0;
        for (const std::string& token : atc::split(ac.route, ' ')) if (!token.empty()) ++fixes;
        extraCell(extra.x + cw * 0.5f + 2, extra.y + 30, L"ROUTE FIXES", fixes ? std::to_string(fixes) : "--");
        y += 64.0f;
    }

    // ARRIVAL BRIEFING: runway, alternatives and live traffic around the filed
    // arrival field. Wind is the same field reading the top bar uses.
    const std::string arrival = ac.arr.empty() ? airport : ac.arr;
    const runwaydata::AirportRunways* arrivalRunways = runwaydata::findAirport(arrival.c_str());
    if (arrivalRunways && arrivalRunways->count > 0) {
        const AirportPoint* arrivalField = findAirport(arrival);
        const AirportWind fieldWind = airportWind(*snap, arrivalField);
        // The only runways the briefing may name as alternatives are the ones
        // the arrival field's ATIS publishes for arrivals. The old card listed
        // every runway of the field, so an aircraft at a field with no report
        // still read "ALTERNATIVE RUNWAYS 09/27" - an alternative nobody had
        // published. With no report the row is NONE.
        const std::vector<std::string> atisArrival = atisArrivalRunways(*snap, arrival);
        std::string runway;
        if (!approachRunway.empty() && (arrival == airport || ac.arr == airport)) runway = approachRunway;
        if (!atisArrival.empty() &&
            (runway.empty() || std::find(atisArrival.begin(), atisArrival.end(), runway) == atisArrival.end())) {
            runway = atisArrival.front();
        }
        if (runway.empty()) {
            float best = -1e9f;
            for (int i = 0; i < arrivalRunways->count; ++i) {
                const char* candidate = arrivalRunways->runways[i];
                if (!candidate) continue;
                float score = 1.0f;
                if (fieldWind.ok) {
                    const int heading = runwaydata::headingFromName(candidate);
                    const float diff = (float)((fieldWind.dir - heading + 540) % 360 - 180) * 3.14159265f / 180.0f;
                    score = std::cos(diff) * (float)fieldWind.spd;
                }
                if (score > best) { best = score; runway = candidate; }
            }
        }
        std::string alternates;
        for (const auto& candidate : atisArrival) {
            if (candidate.empty() || runway == candidate) continue;
            if (!alternates.empty()) alternates += "  ";
            alternates += candidate;
        }
        int arrivals = 0, departures = 0;
        bool occupied = false;
        std::vector<std::pair<float, std::string>> sequence;
        if (arrivalField) {
            for (const auto& other : snap->aircraft) {
                const float dx = (float)(other.x - arrivalField->x);
                const float dy = (float)(other.y - arrivalField->y);
                const float distance = std::sqrt(dx * dx + dy * dy) / NM;
                if (distance > 45.0f) continue;
                if (other.arr == arrival && other.key != ac.key) {
                    ++arrivals;
                    sequence.push_back({distance, other.callsign.empty() ? other.key : other.callsign});
                }
                if (other.dep == arrival && other.key != ac.key) ++departures;
                if (other.ground && other.key != ac.key && distance < 2.0f) occupied = true;
            }
            std::stable_sort(sequence.begin(), sequence.end());
            if (sequence.size() > 3) sequence.resize(3);
        }
        const float extraRows = sequence.empty() ? 0.0f : 13.0f + (float)sequence.size() * 13.0f;
        const float briefingH = 7 + 18 + 3 * 17 + extraRows + 14 + 7;
        Rect briefing(rect.x + padX, y, cw, briefingH);
        ui.fill(briefing, plate.cell, 6.0f);
        ui.stroke(briefing, plate.cellBorder, 1.0f, 6.0f);
        ui.fill({briefing.x, briefing.y + 5, 3, briefing.h - 10}, palette::CYAN, 1.5f);
        text(Rect(briefing.x + 8, briefing.y + 6, briefing.w - 60, 14), L"ARRIVAL BRIEFING",
             palette::CYAN, 10.1f, true, Align::Leading, true);
        text(Rect(briefing.right() - 58, briefing.y + 6, 50, 14), utf8ToWide(arrival),
             palette::DIM, 9.0f, false, Align::Trailing, true);
        ui.fill({briefing.x + 8, briefing.y + 21, briefing.w - 16, 1}, plate.cellBorder);
        text(Rect(briefing.x + 8, briefing.y + 25, 100, 13), L"ESTIMATED RUNWAY", palette::DIM,
             9.2f, false, Align::Leading, true);
        Rect runwayChip(briefing.right() - 65, briefing.y + 24, 57, 15);
        ui.fill(runwayChip, occupied ? palette::DANGER.withAlpha(0.18f) : palette::CYAN.withAlpha(0.16f), 4.0f);
        ui.stroke(runwayChip, occupied ? palette::DANGER.withAlpha(0.65f) : palette::CYAN.withAlpha(0.5f), 1.0f, 4.0f);
        text(runwayChip, utf8ToWide("RWY " + runway), occupied ? Color(1.0f, 0.561f, 0.596f) : palette::CYAN,
             12.3f, true, Align::Center, true, false, Align::Center);
        text(Rect(briefing.x + 8, briefing.y + 42, 100, 13), L"ALTERNATIVE RUNWAYS", palette::DIM,
             9.2f, false, Align::Leading, true);
        text(Rect(briefing.x + 120, briefing.y + 42, briefing.w - 128, 13),
             utf8ToWide(alternates.empty() ? "NONE" : alternates),
             occupied ? palette::WARNING : palette::TEXT_COLOR, 9.6f, false, Align::Trailing, true);
        text(Rect(briefing.x + 8, briefing.y + 59, 100, 13), L"TRAFFIC EST.", palette::DIM,
             9.2f, false, Align::Leading, true);
        text(Rect(briefing.x + 100, briefing.y + 59, briefing.w - 108, 13),
             utf8ToWide(std::to_string(arrivals) + " Arrivals  ·  " + std::to_string(departures) + " Departures"),
             palette::CYAN, 9.6f, true, Align::Trailing, true);
        float rowY = briefing.y + 76;
        if (!sequence.empty()) {
            text(Rect(briefing.x + 8, rowY, briefing.w - 16, 11), L"INBOUND SEQUENCE",
                 palette::FAINT, 8.2f, true, Align::Leading, true);
            rowY += 13.0f;
            for (const auto& row : sequence) {
                text(Rect(briefing.x + 8, rowY, briefing.w * 0.65f, 12), utf8ToWide(row.second),
                     palette::TEXT_COLOR, 9.0f, false, Align::Leading, true);
                wchar_t distance[32];
                swprintf(distance, 32, L"%.1f NM", row.first);
                text(Rect(briefing.x + briefing.w * 0.6f, rowY, briefing.w * 0.32f, 12), distance,
                     palette::DIM, 9.0f, false, Align::Trailing, true);
                rowY += 13.0f;
            }
        }
        text(Rect(briefing.x + 8, rowY + 1, briefing.w - 16, 11),
             L"Estimated from published ATIS, wind and live traffic.", palette::DIM,
             8.4f, false, Align::Leading, false);
        y += briefingH + 5.0f;
    }

    // SCRATCHPAD: amber strip, local to this controller, exactly like the
    // website's #scratchpad-input.
    y += 6.0f;
    Rect padLabel(rect.x + padX, y + 6.0f, 72, 14);
    text(padLabel, L"SCRATCHPAD", palette::DIM, 9.4f, true, Align::Leading, true);
    Rect pad(rect.x + padX + 74, y, cw - 74, 26);
    ui.fill(pad, palette::WARNING.withAlpha(0.10f), 5.0f);
    ui.stroke(pad, focusField == 21 ? palette::WARNING : palette::WARNING.withAlpha(0.40f),
              focusField == 21 ? 1.4f : 1.0f, 5.0f);
    const std::string& note = scratchpads[selected];
    text(Rect(pad.x + 6, pad.y, pad.w - 12, pad.h),
         note.empty() ? L"e.g. S250, ILS25L" : utf8ToWide(note),
         note.empty() ? palette::WARNING.withAlpha(0.45f) : palette::WARNING,
         10.4f, true, Align::Leading, false, false, Align::Center);
    visibleHit(pad, "field:scratchpad");
    y += 28.0f;

    // CENTRE ROUTE: the website's generated-route card, reduced to the values
    // this client can derive honestly from the live position and the filed
    // arrival. It only appears while Centre Mode is on, exactly like
    // getCentreRoutePanelHtml() returning '' when centreState.enabled is off.
    if (centreMode && arrField) {
        const float vx = (float)(arrField->x - ac.x);
        const float vy = (float)(arrField->y - ac.y);
        const float distance = std::sqrt(vx * vx + vy * vy) / NM;
        int bearing = (int)std::lround(std::atan2(vx, -vy) * 180.0f / 3.14159265f);
        bearing = (bearing + 360) % 360;
        int turn = ((bearing - ac.heading + 540) % 360) - 180;
        const char* turnText = turn > 4 ? "R" : (turn < -4 ? "L" : "");
        const int advisedAlt = (int)std::lround(distance * 318.0f / 100.0f) * 100;
        std::string centreRunway;
        const runwaydata::AirportRunways* centreRunways = runwaydata::findAirport(arrival.c_str());
        if (!approachRunway.empty() && (arrival == airport || ac.arr == airport)) centreRunway = approachRunway;
        else if (centreRunways && centreRunways->count > 0) centreRunway = centreRunways->runways[0];
        int sequence = 0, total = 0;
        for (const auto& other : snap->aircraft) {
            if (other.arr != arrival || other.key == ac.key) continue;
            const float ox = (float)(other.x - arrField->x);
            const float oy = (float)(other.y - arrField->y);
            if (std::sqrt(ox * ox + oy * oy) / NM > 45.0f) continue;
            ++total;
            if (distance < std::sqrt(ox * ox + oy * oy) / NM) ++sequence;
        }
        ++sequence;
        ++total;
        const float centreH = 7 + 17 + 6 * 14 + 7;
        Rect centre(rect.x + padX, y, cw, centreH);
        ui.fill(centre, plate.cell, 6.0f);
        ui.stroke(centre, plate.cellBorder, 1.0f, 6.0f);
        ui.fill({centre.x, centre.y + 5, 3, centre.h - 10},
                ac.emergency ? palette::DANGER : palette::CYAN, 1.5f);
        auto centreRow = [&](float rowY, const wchar_t* label, const std::string& value, Color color) {
            text(Rect(centre.x + 8, rowY, 86, 13), label, palette::DIM, 8.8f, false, Align::Leading, true);
            text(Rect(centre.x + 92, rowY, centre.w - 100, 13), utf8ToWide(value), color,
                 9.7f, true, Align::Leading, true);
        };
        text(Rect(centre.x + 8, centre.y + 6, centre.w - 16, 14),
             ac.emergency ? L"CENTRE ROUTE : EMERGENCY" : L"CENTRE ROUTE : ACTIVE",
             ac.emergency ? palette::DANGER : palette::CYAN, 10.1f, true, Align::Leading, true);
        centreRow(centre.y + 23, L"Destination", ac.arr, palette::TEXT_COLOR);
        centreRow(centre.y + 37, L"Runway", centreRunway.empty() ? "UNVERIFIED" : centreRunway, palette::CYAN);
        centreRow(centre.y + 51, L"Req. Heading", std::to_string(bearing) + "\u00b0 " + turnText, palette::TEXT_COLOR);
        centreRow(centre.y + 65, L"Req. Altitude", "~" + fmtInt(advisedAlt) + "ft (3\u00b0)", palette::TEXT_COLOR);
        centreRow(centre.y + 79, L"Sequence", "#" + std::to_string(sequence) + " of " +
                  std::to_string(total) + "  \u00b7  " + fmtInt((int)std::lround(distance)) + " NM", palette::TEXT_COLOR);
        text(Rect(centre.x + 8, centre.y + 93, centre.w - 16, 11),
             L"Advisory only: heading and 3\u00b0 path from the live position.", palette::FAINT,
             8.2f, false, Align::Leading, false);
        y += centreH + 5.0f;
    }

    std::vector<int> altitudes;
    for (const auto& point : ac.trail) {
        if (point[2] != 0.0) altitudes.push_back((int)std::lround(point[2]));
    }
    text(Rect(rect.x + padX, y, cw, 10), L"ALTITUDE HISTORY", palette::FAINT, 8.0f, true, Align::Leading, true);
    y += 11.0f;
    Rect history(rect.x + padX, y, cw, 42);
    ui.fill(history, plate.cell.withAlpha(0.55f), 4.0f);
    ui.stroke(history, plate.cellBorder, 1.0f, 4.0f);
    if (altitudes.size() >= 2) {
        const int low = *std::min_element(altitudes.begin(), altitudes.end());
        const int high = *std::max_element(altitudes.begin(), altitudes.end());
        const float span = (float)std::max(1, high - low);
        const float stepX = (history.w - 6.0f) / (float)(altitudes.size() - 1);
        auto pointFor = [&](size_t i) {
            const float px = history.x + 3.0f + stepX * (float)i;
            const float py = history.bottom() - 3.0f - ((float)altitudes[i] - low) / span * (history.h - 6.0f);
            return D2D1::Point2F(px, py);
        };
        for (size_t i = 1; i < altitudes.size(); ++i) {
            auto a = pointFor(i - 1);
            auto b = pointFor(i);
            ui.line(a.x, a.y, b.x, b.y, palette::CYAN, 1.2f);
        }
        text(Rect(history.x + 4, history.y + 2, 60, 9), utf8ToWide(std::to_string(high) + " ft"),
             palette::DIM, 7.5f, false, Align::Leading, true);
        text(Rect(history.x + 4, history.bottom() - 10, 60, 9), utf8ToWide(std::to_string(low) + " ft"),
             palette::FAINT, 7.5f, false, Align::Leading, true);
    } else {
        text(Rect(history.x + 6, history.y, history.w - 12, history.h),
             L"Altitude history: not airborne / no data yet", palette::DIM.withAlpha(0.75f),
             9.8f, false, Align::Leading, false, false, Align::Center);
    }
    y += 48.0f;

    // OPS: shared FL / squawk card. The web stores these on /flightboard.php;
    // the native client reads and writes the same endpoint.
    y += 6.0f;
    Rect ops(rect.x + padX, y, cw, 170);
    ui.fill(ops, plate.cell, 6.0f);
    ui.stroke(ops, plate.cellBorder, 1.0f, 6.0f);
    text(Rect(ops.x + 9, ops.y + 7, ops.w - 92, 15), L"OPS · SHARED WITH THE OTHER CONTROLLER",
         palette::CYAN, 8.4f, true, Align::Leading, true);
    const bool shared = snap->flightBoardShared;
    const bool boardChecked = snap->flightBoardAt > 0 || !snap->flightBoardError.empty();
    Rect opsStatus(ops.right() - 68, ops.y + 6, 60, 16);
    const Color opsTone = !boardChecked ? palette::DIM : (shared ? palette::SUCCESS : palette::WARNING);
    ui.fill(opsStatus, opsTone.withAlpha(0.14f), 8.0f);
    ui.stroke(opsStatus, opsTone.withAlpha(0.5f), 1.0f, 8.0f);
    text(opsStatus, !boardChecked ? L"SYNCING" : (shared ? L"SHARED" : L"LOCAL ONLY"),
         opsTone, 7.8f, true, Align::Center, true, false, Align::Center);
    const auto recordIt = snap->flightBoard.find(atc::boardKey(key));
    const bool hasRecord = recordIt != snap->flightBoard.end();
    auto draftIt = panelOpsDrafts.find(key);
    const bool haveDraft = draftIt != panelOpsDrafts.end();
    const std::string recordFl = hasRecord ? recordIt->second.fl : std::string();
    const std::string recordSquawk = hasRecord ? recordIt->second.squawk : std::string();
    const std::string recordRwy = hasRecord ? recordIt->second.rwy : std::string();
    const std::string recordSid = hasRecord ? recordIt->second.sid : std::string();
    const std::string recordStand = hasRecord ? recordIt->second.stand : std::string();
    const std::string recordRmk = hasRecord ? recordIt->second.rmk : std::string();
    const bool recordCleared = hasRecord && recordIt->second.cleared == "1";
    auto valueOr = [&](const std::string& draftValue, const std::string& recordValue) {
        return haveDraft ? draftValue : recordValue;
    };
    const std::string shownFl = valueOr(haveDraft ? draftIt->second.level : std::string(), recordFl);
    const std::string shownSquawk = valueOr(haveDraft ? draftIt->second.squawk : std::string(), recordSquawk);
    const std::string shownRwy = valueOr(haveDraft ? draftIt->second.rwy : std::string(), recordRwy);
    const std::string shownSid = valueOr(haveDraft ? draftIt->second.sid : std::string(), recordSid);
    const std::string shownStand = valueOr(haveDraft ? draftIt->second.stand : std::string(), recordStand);
    const std::string shownRmk = valueOr(haveDraft ? draftIt->second.rmk : std::string(), recordRmk);
    const bool shownCleared = haveDraft ? draftIt->second.cleared : recordCleared;
    auto opsField = [&](Rect area, const std::string& value, const wchar_t* placeholder,
                        int fieldId, const std::string& id) {
        ui.fill(area, plate.cell, 4.0f);
        ui.stroke(area, focusField == fieldId ? palette::CYAN : plate.cellBorder,
                  focusField == fieldId ? 1.3f : 1.0f, 4.0f);
        text(Rect(area.x + 5, area.y, area.w - 10, area.h), utf8ToWide(value.empty() ? "" : value),
             value.empty() ? palette::FAINT : palette::TEXT_COLOR, 10.0f, true,
             Align::Leading, true, false, Align::Center);
        if (value.empty()) text(Rect(area.x + 5, area.y, area.w - 10, area.h), placeholder,
                                palette::FAINT, 9.2f, false, Align::Leading, true, false, Align::Center);
        visibleHit(area, id);
    };
    text(Rect(ops.x + 9, ops.y + 31, 18, 20), L"FL", palette::DIM, 9.2f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 27, ops.y + 30, 60, 22), shownFl, L"FL340", 22, "field:ops-fl");
    text(Rect(ops.x + 94, ops.y + 31, 44, 20), L"SQUAWK", palette::DIM, 8.4f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 139, ops.y + 30, 45, 22), shownSquawk, L"----", 23, "field:ops-squawk");
    Rect opsSave(ops.right() - 52, ops.y + 30, 43, 22);
    ui.fill(opsSave, palette::CYAN.withAlpha(0.16f), 4.0f);
    ui.stroke(opsSave, palette::CYAN, 1.0f, 4.0f);
    text(opsSave, L"SAVE", palette::CYAN, 9.0f, true, Align::Center, true, false, Align::Center);
    visibleHit(opsSave, "panel:ops-save");

    text(Rect(ops.x + 9, ops.y + 60, 30, 20), L"RWY", palette::DIM, 8.8f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 41, ops.y + 59, 40, 22), shownRwy, L"25L", 31, "field:ops-rwy");
    text(Rect(ops.x + 88, ops.y + 60, 24, 20), L"SID", palette::DIM, 8.8f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 114, ops.y + 59, 52, 22), shownSid, L"----", 32, "field:ops-sid");
    Rect cleared(ops.right() - 64, ops.y + 59, 55, 22);
    ui.fill(cleared, shownCleared ? palette::SUCCESS.withAlpha(0.18f) : palette::FIELD, 4.0f);
    ui.stroke(cleared, shownCleared ? palette::SUCCESS : plate.cellBorder, 1.0f, 4.0f);
    text(cleared, shownCleared ? L"CLEARED ✓" : L"CLEARED", shownCleared ? palette::SUCCESS : palette::DIM,
         7.9f, true, Align::Center, true, false, Align::Center);
    visibleHit(cleared, "panel:ops-cleared");

    text(Rect(ops.x + 9, ops.y + 89, 39, 20), L"STAND", palette::DIM, 8.6f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 51, ops.y + 88, 40, 22), shownStand, L"----", 33, "field:ops-stand");
    text(Rect(ops.x + 98, ops.y + 89, 34, 20), L"RMK", palette::DIM, 8.6f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 132, ops.y + 88, ops.w - 141, 22), shownRmk, L"REMARKS", 34, "field:ops-rmk");

    std::string opsNote;
    if (!shared && !snap->flightBoardError.empty()) {
        opsNote = "LOCAL ONLY: " + snap->flightBoardError;
    } else if (hasRecord && (!recordIt->second.by.empty() || !recordIt->second.fl.empty())) {
        opsNote = "Set by " + (recordIt->second.by.empty() ? std::string("controller") : recordIt->second.by) +
                  (recordIt->second.fl.empty() ? std::string() : " · FL " + recordIt->second.fl) +
                  (recordIt->second.squawk.empty() ? std::string() : " · SQK " + recordIt->second.squawk);
    } else {
        opsNote = "Every field here is shared with the other controller on this flight.";
    }
    text(Rect(ops.x + 9, ops.y + 118, ops.w - 18, 46), utf8ToWide(opsNote),
         (!shared && !snap->flightBoardError.empty()) ? palette::WARNING : palette::DIM,
         8.5f, false, Align::Leading, false, true);
    y += 178.0f;

    // SENTENCE HELPER: off by default exactly like the website. The panel owns
    // a compact switch because the native Settings page has no copy of it yet.
    y += 4.0f;
    if (!sentenceHelperEnabled) {
        Rect off(rect.x + padX, y, cw, 28);
        ui.fill(off, palette::ELEVATED, 5.0f);
        ui.stroke(off, plate.cellBorder, 1.0f, 5.0f);
        text(Rect(off.x + 8, off.y, 130, off.h), L"SENTENCE HELPER", palette::CYAN,
             9.2f, true, Align::Leading, true, false, Align::Center);
        text(Rect(off.x + 105, off.y, off.w - 160, off.h), L"OFF", palette::FAINT,
             8.8f, false, Align::Leading, true, false, Align::Center);
        Rect enable(off.right() - 52, off.y + 5, 46, 18);
        ui.fill(enable, palette::CYAN.withAlpha(0.13f), 4.0f);
        ui.stroke(enable, palette::CYAN.withAlpha(0.55f), 1.0f, 4.0f);
        text(enable, L"ENABLE", palette::CYAN, 8.3f, true, Align::Center, true, false, Align::Center);
        visibleHit(enable, "sh:toggle");
        y += 32.0f;
    } else {
        const std::vector<std::string> phrases = panelPhrases(ac);
        const float phraseH = 58.0f;
        const float cardH = 7 + 16 + 12 + 4 + 26 + 4 + (float)phrases.size() * phraseH + 7;
        Rect helper(rect.x + padX, y, cw, cardH);
        ui.fill(helper, palette::ELEVATED, 6.0f);
        ui.stroke(helper, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(helper.x + 8, helper.y + 6, 160, 14), L"SENTENCE HELPER", palette::CYAN,
             9.2f, true, Align::Leading, true);
        Rect hide(helper.right() - 48, helper.y + 5, 42, 17);
        ui.fill(hide, palette::CYAN.withAlpha(0.12f), 4.0f);
        ui.stroke(hide, palette::CYAN.withAlpha(0.5f), 1.0f, 4.0f);
        text(hide, L"HIDE", palette::CYAN, 8.1f, true, Align::Center, true, false, Align::Center);
        visibleHit(hide, "sh:toggle");
        text(Rect(helper.x + 8, helper.y + 22, helper.w - 16, 11),
             L"Phrases use this flight's live values. Nothing is invented.", palette::DIM,
             8.3f, false, Align::Leading, false);
        // Variable/source strip: the website's five provenance buckets, reduced
        // to the ones this panel actually has a value for.
        float varY = helper.y + 37;
        auto variable = [&](float vx, float vy, const wchar_t* name, const std::string& value,
                            const wchar_t* source, Color sourceColor) {
            ui.fill({vx, vy + 2, 2, 10}, sourceColor);
            text(Rect(vx + 5, vy - 1, 62, 9), name, palette::DIM, 7.8f, true, Align::Leading, true);
            text(Rect(vx + 5, vy + 7, 76, 10), utf8ToWide(value), palette::TEXT_COLOR, 8.6f, true, Align::Leading, true);
            text(Rect(vx + 5, vy + 16, 76, 8), source, palette::FAINT, 6.7f, false, Align::Leading, true);
        };
        wchar_t headingValue[16];
        swprintf(headingValue, 16, L"%03d°", ac.heading);
        std::string runwayForHelper = approachRunway;
        if (runwayForHelper.empty() && arrivalRunways && arrivalRunways->count > 0) runwayForHelper = arrivalRunways->runways[0];
        variable(helper.x + 8, varY, L"CALLSIGN", normalCallsign, L"FEED", palette::SUCCESS);
        variable(helper.x + 94, varY, L"ALT", std::to_string(ac.altitude), L"FEED", palette::SUCCESS);
        variable(helper.x + 170, varY, L"HDG", wideToUtf8(headingValue), L"FEED", palette::SUCCESS);
        variable(helper.x + 8, varY + 24, L"RWY", runwayForHelper.empty() ? "--" : runwayForHelper, L"ATIS / FIELD", palette::CYAN);
        variable(helper.x + 94, varY + 24, L"SQUAWK", shownSquawk.empty() ? "--" : shownSquawk, L"SHARED OPS", palette::WARNING);
        variable(helper.x + 170, varY + 24, L"TYPE", ac.type.empty() ? "--" : ac.type, L"FEED", palette::SUCCESS);
        float phraseY = varY + 47;
        for (size_t i = 0; i < phrases.size(); ++i) {
            Rect phrase(helper.x + 8, phraseY, helper.w - 16, phraseH - 4);
            ui.fill(phrase, plate.cell, 4.0f);
            ui.stroke(phrase, plate.cellBorder, 1.0f, 4.0f);
            text(Rect(phrase.x + 5, phrase.y + 3, phrase.w - 10, 9), L"INSTRUCTION", palette::FAINT,
                 7.8f, true, Align::Leading, true);
            text(Rect(phrase.x + 5, phrase.y + 12, phrase.w - 10, 27), utf8ToWide(phrases[i]),
                 palette::TEXT_COLOR, 9.5f, false, Align::Leading, false, true);
            Rect copy(phrase.right() - 47, phrase.y + 33, 42, 16);
            ui.fill(copy, palette::CYAN.withAlpha(0.12f), 3.0f);
            ui.stroke(copy, palette::CYAN.withAlpha(0.5f), 1.0f, 3.0f);
            text(copy, L"COPY", palette::CYAN, 7.8f, true, Align::Center, true, false, Align::Center);
            visibleHit(copy, "sh:copy:" + std::to_string(i));
            phraseY += phraseH;
        }
        y += cardH + 5.0f;
    }

    ui.clipPop();
    aircraftPanelContentH = (y + scrollAircraftPanel) - (rect.y + 14.0f) + 14.0f;
    const float maxScroll = std::max(0.0f, aircraftPanelContentH - (rect.h - 28.0f));
    if (scrollAircraftPanel > maxScroll) scrollAircraftPanel = maxScroll;
    if (maxScroll > 0.5f) {
        const float trackX = rect.right() - 6.0f;
        const float trackY = rect.y + 14.0f;
        const float trackH = rect.h - 28.0f;
        const float thumbH = std::max(28.0f, trackH * (rect.h - 28.0f) / aircraftPanelContentH);
        const float thumbY = trackY + (trackH - thumbH) * std::clamp(scrollAircraftPanel / maxScroll, 0.0f, 1.0f);
        ui.fill({trackX, trackY, 2, trackH}, Color(1, 1, 1, 0.06f), 1.0f);
        ui.fill({trackX, thumbY, 2, thumbH}, palette::CYAN.withAlpha(0.35f), 1.0f);
    }

    // The close button stays on top of the scrolled content, like the website's
    // absolutely positioned .close-svg; 15×15 at top 7 / right 2.
    Rect close(rect.right() - 17.0f, rect.y + 7.0f, 15, 15);
    ui.text(close, L"×", palette::DANGER, 14.0f, true, Align::Center, false, false, Align::Center);
    hit(close, "ac:close");
}

} // namespace atc
