#include "radar_internal.h"

namespace atc {
namespace radar_detail {

static void drawAltitudeTrail(Ui& ui, D2D1_POINT_2F a, D2D1_POINT_2F b, double altA, double altB, Color baseColor, float width) {
    const int parts = trailColorSampleCount(altA, altB, std::hypot(b.x - a.x, b.y - a.y));
    for (int part = 0; part < parts; ++part) {
        const float t0 = (float)part / (float)parts;
        const float t1 = (float)(part + 1) / (float)parts;
        Color sampleColor = parts == 1
            ? baseColor
            : altitudeTrailColor(altA + (altB - altA) * (((double)part + 0.5) / (double)parts));
        if (parts > 1) sampleColor.a = baseColor.a;
        ui.line(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0,
                a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1,
                sampleColor, width);
    }
}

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
                const bool ground = a4[3] > 0.5 || b4[3] > 0.5 ||
                    pointOverAirport(a4[0], a4[1]) || pointOverAirport(b4[0], b4[1]);
                Color trailColor = ground
                    ? Color(0.604f, 0.639f, 0.788f, 0.45f * life)
                    : altitudeTrailColor((a4[2] + b4[2]) * 0.5f);
                if (!ground) trailColor.a = 0.55f * life;
                if (ground) {
                    dashedScreenLine(ui, a.x, a.y, b.x, b.y, trailColor, 1.4f);
                } else {
                    drawAltitudeTrail(ui, a, b, a4[2], b4[2], trailColor, 1.4f);
                }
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
        bool selected = false;
        bool pinned = false;
        bool hover = false;
        bool baseRight = true;
        int fpm = 0;
    };
    std::vector<LabelEntry> labels;
    v101LoadPrefs(app.v101);
    const auto declutter = app.v101.declutter.enabled
        ? v101::declutterState((double)app.range, (int)snap.aircraft.size())
        : v101::DeclutterState{};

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
                const bool ground = a4[3] > 0.5 || b4[3] > 0.5 ||
                    pointOverAirport(a4[0], a4[1]) || pointOverAirport(b4[0], b4[1]);
                Color trailColor = ground
                    ? Color(0.604f, 0.639f, 0.788f, 0.45f)
                    : altitudeTrailColor((a4[2] + b4[2]) * 0.5);
                trailColor.a *= dim ? 0.22f : (selected ? 1.0f : 0.78f);
                const float age = span > 0 ? (float)(i - start) / (float)span : 1.0f;
                trailColor.a *= (selected ? 0.55f : 0.35f) +
                    (selected ? 0.45f : 0.65f) * std::min(1.0f, age * 3.0f);
                // v10.0.0: the flight trail is one step thicker (1.4 px) and
                // still thickens for the selected target, matching the web's
                // 1.4 * u trail (telemetry.js).
                const float width = selected ? 1.8f : 1.4f;
                if (ground) {
                    dashedScreenLine(ui, a.x, a.y, b.x, b.y, trailColor, width);
                } else {
                    drawAltitudeTrail(ui, a, b, a4[2], b4[2], trailColor, width);
                }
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
        } else if (selected) {
            fill = Color(1.0f, 0.847f, 0.302f);
            stroke = palette::CYAN.withAlpha(0.95f);
            strokePx = 1.6f;
        }
        if (app.pinned.count(ac.key)) {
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

        if (declutter.hideTags && !selected && !hoveredAc && app.pinned.count(ac.key) == 0 && !ac.emergency) continue;
        LabelEntry entry;
        entry.ac = &ac;
        entry.point = point;
        entry.tone = labelTone(ac, app.airport);
        if (dim) entry.tone.a *= 0.30f;
        entry.size = (float)std::clamp(ac.ground ? app.groundLabelSize : app.labelSize, 9, 16);
        entry.lineH = entry.size * 1.2f;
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
        if (entry.pinned) entry.line1 = L"★ " + entry.line1;
        if (app.colorSafeTraffic) {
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
        if (declutter.showSpeed) {
            entry.line2 += L"\u3164";
            entry.line2 += std::to_wstring(ac.speed) + L"kt";
        }
        wchar_t hdg[48];
        swprintf(hdg, 48, L"%d\u00b0", ac.heading);
        entry.line3 = hdg;
        if (declutter.showType) {
            entry.line3 += L"\u3164";
            entry.line3 += utf8ToWide(ac.type);
        }
        // v10.0.0: the discrete squawk is part of every data block.
        if (!ac.squawk.empty()) {
            entry.line3 += L" SQ ";
            entry.line3 += utf8ToWide(ac.squawk);
        }

        const float width1 = ui.textWidth(entry.line1, entry.size, true, true);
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
    // Turn 22 (B4): the C/T/G/ATIS posture badge is a fixed obstacle, exactly
    // like the web DOM badge over the SVG. A data block never prints over the
    // four boxes or the tower pin; the solver steps it to a free slot instead.
    // Posture badge box (drawPostureBadge geometry): boxes span cx +- 54 px,
    // from 71 px above the field (pin top) to 24 px above it (box bottom).
    constexpr float POSTURE_BADGE_HALF_W = 54.0f;
    constexpr float POSTURE_BADGE_TOP_PX = 71.0f;
    constexpr float POSTURE_BADGE_BOTTOM_PX = 24.0f;
    app.labelBadgeOverlaps = 0;
    if (const AirportPoint* badgeField = findAirport(app.airport)) {
        const auto badgePoint = toScreen(p, badgeField->x, badgeField->y);
        if (p.rect.inset(-30).contains(badgePoint.x, badgePoint.y)) {
            placed.push_back(Box{badgePoint.x - POSTURE_BADGE_HALF_W, badgePoint.y - POSTURE_BADGE_TOP_PX,
                                 badgePoint.x + POSTURE_BADGE_HALF_W, badgePoint.y - POSTURE_BADGE_BOTTOM_PX});
        }
    }
    // Turn 22: the `IRFD ATCS (n)` chip is also a fixed obstacle (the same
    // atcChipBox() helper drawAtcChips() uses), so a data block never prints
    // over the airport chip.
    {
        struct ChipGroup { const AirportPoint* field = nullptr; int count = 0; };
        std::vector<ChipGroup> groups;
        for (const auto& c : snap.controllers) {
            if (c.holder.empty() || c.airport.empty()) continue;
            const std::string fieldCode = centreFieldFor(c.airport, "");
            if (fieldCode.empty()) continue;
            const AirportPoint* field = findAirport(fieldCode);
            if (!field) continue;
            bool found = false;
            for (auto& g : groups) {
                if (g.field == field) { g.count++; found = true; break; }
            }
            if (!found) groups.push_back(ChipGroup{field, 1});
        }
        const float u = 1.0f / p.scale;
        std::vector<AtcChipBox> chipPlaced;
        for (const auto& g : groups) {
            const auto pt = toScreen(p, g.field->x, g.field->y);
            if (!p.rect.inset(-40).contains(pt.x, pt.y)) continue;
            const AtcChipBox box = atcChipBox(pt.x, pt.y, g.field->code, g.count, u, chipPlaced);
            placed.push_back(Box{box.left, box.top, box.right, box.bottom});
        }
    }
    const size_t fixedObstacles = placed.size();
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
            return 3;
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
        for (size_t oi = 0; oi < fixedObstacles; ++oi) {
            if (chosen.left < placed[oi].right && chosen.right > placed[oi].left &&
                chosen.top < placed[oi].bottom && chosen.bottom > placed[oi].top) {
                app.labelBadgeOverlaps++;
                break;
            }
        }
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
        // Same hierarchy as the web data block: callsign 700, detail lines 600.
        ui.textOutlined(Rect(chosen.left, textTop, entry.blockW + 2, entry.lineH), entry.line1,
                        entry.tone, entry.size, halo, false, true, Align::Leading, 700);
        ui.textOutlined(Rect(chosen.left, textTop + entry.lineH, entry.blockW + 2, entry.lineH),
                        entry.line2, entry.tone, entry.size, halo, true, true, Align::Leading, 600);
        ui.textOutlined(Rect(chosen.left, textTop + entry.lineH * 2, entry.blockW + 2, entry.lineH),
                        entry.line3, entry.tone.withAlpha(0.92f), entry.size, halo, true, true, Align::Leading, 600);
        // The arrow keeps the website's green / red, painted over the white line.
        if (!entry.arrow.empty()) {
            const float prefixW = ui.textWidth(entry.alt, entry.size, false, true);
            ui.textOutlined(Rect(chosen.left + prefixW, textTop + entry.lineH, entry.blockW, entry.lineH),
                            entry.arrow, entry.fpm >= 0 ? Color(0.310f, 0.902f, 0.702f) : Color(1.0f, 0.373f, 0.427f),
                            entry.size, halo, true, true, Align::Leading, 600);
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

} // namespace radar_detail

} // namespace atc
