#include "radar_internal.h"

namespace atc {
using namespace radar_detail;

bool App::scopeFrame(float& baseCx, float& baseCy, float& scale, float rangeNm) const {
    if (!radarScopeRect.valid()) return false;
    const float radius = scopeRadiusPx(*this);
    scale = scopePixelsPerUnit(radius, rangeNm > 0.0f ? rangeNm : range);
    if (scale <= 0.0f) return false;
    baseCx = radarScopeRect.cx();
    baseCy = radarScopeRect.cy();
    return true;
}

bool App::scopeToWorld(float sx, float sy, double& wx, double& wy) const {
    if (!radarScopeRect.valid() || !radarScopeRect.contains(sx, sy)) return false;
    Projection projection = makeProjection(const_cast<App&>(*this), radarScopeRect);
    if (projection.scale <= 0.0f) return false;
    wx = projection.airportWorldX + (sx - projection.cx) / projection.scale;
    wy = projection.airportWorldY + (sy - projection.cy) / projection.scale;
    return true;
}

void App::drawRadar(Rect rect) {
    radarRect = rect;
    radarScopeRect = {};
    if (!rect.valid()) return;
    auto snap = snapshot();
    ui.clip(rect);
    ui.fill(rect, palette::MAP);

    // Turn 22: the docked aircraft panel is an overlay on the right 372 px
    // (the web #info-overlay). The scope always uses the full rect, so
    // selecting an aircraft never moves the centre (720,450), the rings or
    // the aircraft under the cursor; the panel covers the right edge only.
    radarScopeRect = rect;

    Projection projection = makeProjection(*this, rect);
    drawMap(*this, ui, projection);

    // The website's ring set: 1 / 2.5 / 5 / 10 / 20 NM.
    const float ringDistances[] = {1.0f, 2.5f, 5.0f, 10.0f, 20.0f};
    for (float nm : ringDistances) {
        if (nm > range) continue;
        float radius = nm * NM * projection.scale;
        // Turn 22 web parity (src/radarBoot.js RANGE_RING_MIN_PX = 65): a ring
        // group is hidden until its radius is 65 px, so the 1 NM and 2.5 NM
        // rings and labels stay out of the 20 NM centre. Line weights are the
        // web values from public/style.css: 1.2 px minor, 1.6 px major (10 NM).
        if (radius < 65.0f) continue;
        bool major = nm >= 10.0f;
        ui.circle(projection.cx, projection.cy, radius,
                  major ? palette::RING_MAJOR : palette::RING, false, major ? 1.6f : 1.2f);
        std::wstring label = (nm == std::floor(nm)) ? std::to_wstring((int)nm) : L"2.5";
        // One label per ring on the 12 o'clock spoke just inside the circle
        // (web .range-ring-label: x 0, y radius-5, text-anchor middle, 10 px).
        // Skip the label when its box would be clipped by the window top (the
        // 20 NM ring at 20 NM range touches y = 0; the web label is under the
        // header there too, so it must not show a half-cut text at the edge).
        const float labelTop = projection.cy - radius - 5.0f;
        if (labelTop >= 0.0f) {
            ui.text(Rect(projection.cx - 40.0f, labelTop, 80.0f, 12.0f),
                    label + L" NM", palette::RING_LABEL, 10.0f, false, Align::Center, true, false, Align::Center);
        }
    }

    const AirportPoint* ap = findAirport(airport);
    const AirportWind windReading = airportWind(*snap, ap);

    drawFixes(*this, ui, projection);
    drawAirports(*this, ui, projection);
    if (windArrow) drawWindArrow(ui, projection, ap, windReading);
    drawApproachAids(*this, ui, projection);
    drawRoutePreviews(*this, ui, projection, *snap);
    drawAircraft(*this, ui, projection, *snap);
    // The web badge is a DOM overlay above the SVG, so a data block can never
    // paint over its C/T/G/ATIS boxes and the hover popover sits above the
    // ATCS chips (turn 23: badge drawn after the chips).
    drawAtcChips(*this, ui, projection, *snap);
    drawPostureBadge(*this, ui, projection, *snap);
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

    if (replayOnScope && !snap->replay.points.empty() && !snap->replayRequestKey.empty()
        && snap->replayReadyKey == snap->replayRequestKey) {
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
    // Turn 22: when the main scope is painted on the full-window radar view
    // rect (under the chrome), the overlay widgets still sit in the content
    // rectangle so they stay clear of the header and the status bar.
    const bool fullWindowView = rect.x == 0.0f && rect.y == 0.0f &&
        rect.w == (float)ui.width() && rect.h == (float)ui.height();
    const Rect overlay = fullWindowView && contentRect.valid() ? contentRect : rect;
    const float barLimit = overlay.w * 0.34f;
    float barNm = barChoices[sizeof(barChoices) / sizeof(barChoices[0]) - 1];
    for (float nm : barChoices) {
        if (nm * NM * projection.scale <= barLimit) { barNm = nm; break; }
    }
    const float barLength = barNm * NM * projection.scale;
    float barX = overlay.x + 18;
    float barY = overlay.bottom() - 28;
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
            // #info-overlay docked right: 372 px wide, full content height,
            // flush to the right and bottom edges, like the web panel.
            const float panelW = std::min(372.0f, std::max(280.0f, overlay.w - 16.0f));
            radarOverlayRect = overlay;
            if (aircraftPanelFloating) {
                const float fh = aircraftPanelCollapsed
                    ? 48.0f : std::min(std::max(220.0f, overlay.h - 16.0f), 620.0f);
                aircraftPanelX = std::clamp(aircraftPanelX, overlay.x, std::max(overlay.x, overlay.right() - panelW));
                aircraftPanelY = std::clamp(aircraftPanelY, overlay.y, std::max(overlay.y, overlay.bottom() - fh));
                aircraftPanelRect = Rect(aircraftPanelX, aircraftPanelY, panelW, fh);
            } else {
                const float panelH = aircraftPanelCollapsed ? 48.0f : overlay.h;
                aircraftPanelRect = Rect(overlay.right() - panelW, overlay.y, panelW, panelH);
            }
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
    if (!fpOpen.empty()) drawFlightPlanWindow();
    bool stale = snap->dataAt == 0 || ageSeconds(now, snap->dataAt) > 15;
    if (stale) {
        const bool failed = snap->signedIn && !snap->feedError.empty();
        const std::wstring badgeLabel = failed
            ? utf8ToWide(upper(wideToUtf8(L"FEED ERROR · " + liveFeedErrorLabel(snap->dataStatus))))
            : (snap->dataAt == 0 ? L"CONNECTING…" : L"STALE · RETRYING");
        const std::wstring detail = failed ? utf8ToWide(snap->feedError) : std::wstring();
        const float maxW = std::max(184.0f, overlay.w - 32.0f);
        const float labelW = std::min(std::max(184.0f, ui.textWidth(badgeLabel, 10.0f, true, true) + 36.0f), maxW);
        const float detailW = detail.empty() ? 0.0f
            : std::min(std::max(184.0f, ui.textWidth(detail, 9.0f, false, true) + 36.0f), std::min(maxW, 560.0f));
        const float badgeW = std::max(labelW, detailW);
        Rect badge(overlay.cx() - badgeW * 0.5f, overlay.y + 14, badgeW, detail.empty() ? 30.0f : 48.0f);
        ui.fill(badge, failed ? Color(0.20f, 0.07f, 0.07f, 0.94f) : Color(0.22f, 0.12f, 0.03f, 0.92f), 7.0f);
        ui.stroke(badge, failed ? Color(1.0f, 0.36f, 0.36f, 0.55f) : Color(1.0f, 0.71f, 0.33f, 0.5f), 1.0f, 7.0f);
        if (detail.empty()) {
            ui.text(badge, badgeLabel, failed ? palette::DANGER : palette::WARNING, 10.0f,
                    true, Align::Center, true, false, Align::Center);
        } else {
            // The label names the failure class; the second line carries the
            // server's own reason (rate limit, expired session, outage).
            ui.text(Rect(badge.x, badge.y + 4, badge.w, 18), badgeLabel, palette::DANGER, 10.0f,
                    true, Align::Center, true, false, Align::Center);
            ui.text(Rect(badge.x + 10, badge.y + 22, badge.w - 20, 20),
                    ui.ellipsis(detail, badge.w - 20, 9.0f), palette::WARNING, 9.0f,
                    false, Align::Center, true, false, Align::Center);
        }
    }
    ui.clipPop();
}

void App::drawReplayOverlay(Rect rect) {
    auto snap = snapshot();
    const auto points = replayWindow(snap->replay, extras.replayMinutes);
    if (points.empty()) return;
    Projection projection = makeProjection(*this, rect);
    const long long spanTs = points.back().ts - points.front().ts;
    for (size_t i = 1; i < points.size(); ++i) {
        auto a = toScreen(projection, points[i - 1].x, points[i - 1].y);
        auto b = toScreen(projection, points[i].x, points[i].y);
        const float t = spanTs > 0
            ? (float)((double)(points[i].ts - points.front().ts) / (double)spanTs)
            : (float)i / (float)points.size();
        Color color = t <= replayProgress ? palette::ACCENT.withAlpha(0.85f) : palette::ACCENT.withAlpha(0.22f);
        ui.line(a.x, a.y, b.x, b.y, color, 2.0f);
    }
    const ReplayPoint point = replayPointAt(points, replayProgress);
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
    {
        const auto events = v101::replayTimelineEvents(snap->replay.points, snap->replay.events);
        const long long firstTs = snap->replay.points.front().ts;
        const long long lastTs = snap->replay.points.back().ts;
        for (const auto& event : events) {
            const float pct = (float)(v101::replayEventPercent(event, firstTs, lastTs) / 100.0);
            const Color tone = event.type == "emergency" ? palette::DANGER
                : event.type == "conflict" ? palette::WARNING
                : event.type == "landing" ? palette::SUCCESS : palette::CYAN;
            ui.circle(track.x + track.w * pct, bar.y + 16.0f, 3.0f, tone);
        }
    }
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

} // namespace atc
