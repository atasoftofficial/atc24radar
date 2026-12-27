#include "pages_internal.h"
#include "shape_lookup.h"

namespace atc {
using namespace pages_detail;

void App::drawGroundLayout(Rect body) {
    ui.fill(body, palette::BG);
    ui.clip(body);
#ifdef ATC24_QA_BUILD
    qaGroundLabels.clear();
#endif

    auto snap = snapshot();
    const LayoutAirport* layout = findAirportLayout(airport);
    if (!layout) {
        ui.text(Rect(body.x + 18, body.y + 22, body.w - 36, 24),
                utf8ToWide("GROUND VIEW - " + airport), palette::TEXT_COLOR, 13.0f, true,
                Align::Leading, true);
        ui.text(Rect(body.x + 18, body.y + 58, body.w - 36, 60),
                L"No published ground layout for this field. The app does not draw a guessed one.",
                palette::WARNING, 10.0f, false, Align::Leading, false, true);
        button(Rect(body.right() - 92, body.y + 16, 76, 26), "BACK", "nav:radar", false, true);
        groundRetryAt = 0;
        ui.clipPop();
        return;
    }

    if (layoutIcao != airport || layoutViewW <= 0.0f || layoutViewH <= 0.0f) {
        layoutIcao = airport;
        layoutViewX = layout->hasRadarView ? layout->radarX : layout->viewX;
        layoutViewY = layout->hasRadarView ? layout->radarY : layout->viewY;
        layoutViewW = std::max(0.01f, layout->hasRadarView ? layout->radarW : layout->viewW);
        layoutViewH = std::max(0.01f, layout->hasRadarView ? layout->radarH : layout->viewH);
    }

    // 10.0.0: embed=1 gives the WebView2 pane the same compact toolbar inset
    // as the web split iframe, and the camera controls load from the same page.
    const std::wstring chartUrl = client.origin + L"/public/ground-view.html?icao=" + utf8ToWide(airport) +
        L"&v=" + utf8ToWide(APP_VERSION_A) + L"&embed=1";
    if (browser.groundPageActive() && !browserOverlayOpen()) {
        // 9.1.3: WebView2 paints the whole ground pane above Direct2D. Skip
        // the hidden header, frequency strip, chips and fallback canvas while
        // the child is visible so a split frame does not draw the ground view
        // twice. Keep the rect and navigation bookkeeping for wheel/drag.
        layoutRect = Rect(body.x + 14.0f, body.y + 54.0f, body.w - 28.0f,
                          std::max(60.0f, body.bottom() - (body.y + 54.0f) - 40.0f));
        browserViewRect = body.inset(1.0f);
        groundRetryAt = 0;
        if (!browser.showing(chartUrl) && browser.failedUrl() != chartUrl) browser.navigateGroundUrl(chartUrl);
        ui.clipPop();
        return;
    }
    // WebView2 is ready but the ground document is not active yet (loading,
    // blocked, or failed). Keep the native chart and live traffic visible
    // instead of leaving the right pane black; the child is hidden until the
    // page commits. 10.0.0 root fix: a failed ground load retries on a 5 s
    // cooldown. Before, failedUrl == chartUrl blocked navigateGroundUrl for
    // the rest of the session, so one network blip froze ground mode on the
    // Direct2D fallback even after the connection came back.
    const DWORD groundTick = GetTickCount();
    const bool groundFailed = browser.failedUrl() == chartUrl;
    const bool groundRetryDue = groundFailed &&
        (groundRetryAt == 0 || (DWORD)(groundTick - groundRetryAt) >= 5000);
    if (browser.ready() && !browserOverlayOpen() && !browser.showing(chartUrl) &&
        (!groundFailed || groundRetryDue)) {
        if (groundFailed) groundRetryAt = groundTick;
        browser.navigateGroundUrl(chartUrl);
    }

    // Turn 26: web ground bar parity (public/ground-view.html #bar, measured
    // from docs/v10-shots/turn25-web-ground-IRFD.png at 1440x900): one
    // floating rounded card (10 px inset, 87 px high, #080d19 fill, #263248
    // 1 px frame, radius 8) with two 29 px rows of #13203a / #edf3ff 12 px
    // buttons (padding 10, radius 5). Row 1: 16 px bold title, 12 px counts,
    // 11 px frequencies, green LIVE dot, LAYOUT, -, +, FIT. Row 2: FLIP,
    // arrows 90, TILT label + slider, RESET, ROT/TILT readout, CLOSE.
    const Color gCard(0.039f, 0.063f, 0.090f, 1.0f);
    const Color gFrame(0.169f, 0.227f, 0.290f, 1.0f);
    const Color gCtl(0.055f, 0.086f, 0.125f, 1.0f);
    const Color gCtlHover(0.075f, 0.114f, 0.157f, 1.0f);
    const Color gBtnInk(0.910f, 0.933f, 0.961f, 1.0f);
    const Color gDim(0.545f, 0.608f, 0.678f, 1.0f);
    const Color gLive(0.561f, 0.890f, 0.690f, 1.0f);
    const Color gLiveDot(0.310f, 0.871f, 0.630f, 1.0f);
    const Color gBlue(0.898f, 0.663f, 0.235f, 1.0f);
    const float gPaneX = body.x;
    const float gPaneW = body.w;
    const float gPaneTop = body.y;
    // Full-bleed chart background exactly like the web page (--bg #070d18).
    ui.fill(Rect(gPaneX, gPaneTop, gPaneW, body.h), Color(0.0235f, 0.0314f, 0.0784f, 1.0f));
    Rect barCard(gPaneX + 10.0f, gPaneTop + 10.0f, gPaneW - 20.0f, 87.0f);
    ui.fill(barCard, gCard, 8.0f);
    ui.stroke(barCard, gFrame, 1.0f, 8.0f);
    const float row1Y = barCard.y + 9.0f;
    const float row2Y = barCard.y + 48.0f;
    const float gBtnH = 29.0f;
    auto gbtn = [&](float x, float rowY, float w, const std::string& label, const std::string& id, bool active, bool hot) {
        Rect r(x, rowY, w, gBtnH);
        const bool hov = hovered(r);
        ui.fill(r, hov ? gCtlHover : gCtl, 5.0f);
        ui.stroke(r, active ? gBlue : (hot ? gBtnInk.withAlpha(0.55f) : gFrame), active ? 1.4f : 1.0f, 5.0f);
        ui.text(r, utf8ToWide(label), gBtnInk, 12.0f, false, Align::Center, false, false, Align::Center);
        if (!id.empty()) hit(r, id);
        return r;
    };
    auto gbtnW = [&](const std::string& label) {
        return ui.textWidth(utf8ToWide(label), 12.0f, false, false) + 22.0f;
    };
    {
        const std::wstring title = utf8ToWide(airport + " \u00B7 GROUND RADAR");
        const float titleW = ui.textWidth(title, 16.0f, true, false);
        ui.text(Rect(barCard.x + 12.0f, row1Y, titleW + 12.0f, gBtnH), title, gBtnInk, 16.0f, true,
                Align::Leading, false, false, Align::Center);
        float lx = barCard.x + 12.0f + titleW + 12.0f;
        auto freqText = [](float mhz) {
            if (mhz <= 0.0f) return std::string("\u2014");
            char buffer[16];
            std::snprintf(buffer, sizeof buffer, "%.3f", mhz);
            return std::string(buffer);
        };
        const std::string countsText = std::to_string(layout->taxiwayCount) + " lines \u00B7 " +
            std::to_string(layout->letterCount) + " letters \u00B7 " + std::to_string(layout->gateCount) +
            " gates \u00B7 " + std::to_string(layout->fuelCount) + " fuel \u00B7 " +
            std::to_string(layout->hangarCount) + " hangars";
        const std::wstring countsW = utf8ToWide(countsText);
        const float countsWidth = ui.textWidth(countsW, 12.0f, false, false);
        ui.text(Rect(lx, row1Y, countsWidth + 8.0f, gBtnH), countsW, gDim, 12.0f, false,
                Align::Leading, false, false, Align::Center);
        lx += countsWidth + 10.0f;
        const float ctr = layout->freqCtr;
        const float twr = layout->freqTwr;
        float gndMhz = layout->freqGnd;
        const char* gndVia = "";
        if (gndMhz <= 0.0f && twr > 0.0f) { gndMhz = twr; gndVia = " (via TWR)"; }
        else if (gndMhz <= 0.0f && ctr > 0.0f) { gndMhz = ctr; gndVia = " (via CTR)"; }
        const std::string freqLine = "CTR " + freqText(ctr) + " \u00B7 TWR " + freqText(twr) +
                                     " \u00B7 GND " + freqText(gndMhz) + gndVia;
        const std::wstring freqW = utf8ToWide(freqLine);
        const float freqWidth = ui.textWidth(freqW, 11.0f, false, false);
        ui.text(Rect(lx, row1Y, freqWidth + 8.0f, gBtnH), freqW, gDim, 11.0f, false,
                Align::Leading, false, false, Align::Center);
        // Right cluster, right to left: FIT, +, -, LAYOUT, LIVE.
        float rx = barCard.right() - 12.0f;
        {
            const std::string fitLabel = "FIT";
            rx -= gbtnW(fitLabel);
            gbtn(rx, row1Y, gbtnW(fitLabel), fitLabel, "layout:fit", false, false);
            rx -= 10.0f;
            rx -= gbtnW("+");
            gbtn(rx, row1Y, gbtnW("+"), "+", "ground:zoom:in", false, false);
            rx -= 10.0f;
            rx -= gbtnW("\u2212");
            gbtn(rx, row1Y, gbtnW("\u2212"), "\u2212", "ground:zoom:out", false, false);
            rx -= 10.0f;
            const std::string layoutLabel = groundLayoutOn ? "LAYOUT: ON" : "LAYOUT: OFF";
            rx -= gbtnW(layoutLabel);
            gbtn(rx, row1Y, gbtnW(layoutLabel), layoutLabel, "layout:toggle", false, false);
            rx -= 10.0f;
        }
        int groundCount = 0;
        for (const auto& ac : snap->aircraft) if (ac.ground) groundCount++;
        // Turn 26: the live pill carries the state the old "PUBLISHED LAYOUT
        // · NO TRAFFIC MAP" status line showed; without a published map the
        // pill says NO TRAFFIC MAP in the dim ink and the dot is muted.
        const bool hasWorld = layout->hasWorld;
        const std::wstring liveText = hasWorld ? (L"LIVE \u00B7 " + std::to_wstring(groundCount)) : L"NO TRAFFIC MAP";
        const Color liveInk = hasWorld ? gLive : gDim;
        const float liveW = ui.textWidth(liveText, 11.0f, true, false);
        rx -= 6.0f + 5.0f + liveW;
        ui.circle(rx + 3.0f, row1Y + gBtnH * 0.5f, 3.0f, hasWorld ? gLiveDot : gDim);
        if (hasWorld) ui.circle(rx + 3.0f, row1Y + gBtnH * 0.5f, 6.0f, gLiveDot.withAlpha(0.22f), false, 1.0f);
        ui.text(Rect(rx + 11.0f, row1Y, liveW + 8.0f, gBtnH), liveText, liveInk, 11.0f, true, Align::Leading,
                false, false, Align::Center);
    }
    {
        float cx = barCard.x + 12.0f;
        auto row2Btn = [&](const std::string& label, const std::string& id, bool active, bool hot) {
            const float w = gbtnW(label);
            gbtn(cx, row2Y, w, label, id, active, hot);
            cx += w + 10.0f;
        };
        row2Btn("FLIP", "layout:flip", groundFlip, false);
        row2Btn("\u27F2 90\u00B0", "layout:rotccw", groundRot != 0, false);
        row2Btn("\u27F3 90\u00B0", "layout:rotcw", groundRot != 0, false);
        char tiltLabel[24];
        std::snprintf(tiltLabel, sizeof tiltLabel, "TILT %d\u00B0", groundTilt);
        const float tiltW = ui.textWidth(utf8ToWide(tiltLabel), 12.0f, false, false);
        ui.text(Rect(cx, row2Y, tiltW + 6.0f, gBtnH), utf8ToWide(tiltLabel), gDim, 12.0f, false,
                Align::Leading, false, false, Align::Center);
        const float controlsX = cx;
        cx += tiltW + 10.0f;
        Rect track(cx, row2Y + 13.0f, 104.0f, 4.0f);
        ui.fill(track, Color(0.110f, 0.153f, 0.200f, 1.0f), 2.0f);
        const float knobX = track.x + track.w * std::clamp((float)groundTilt / 60.0f, 0.0f, 1.0f);
        ui.fill(Rect(track.x, track.y, std::max(0.0f, knobX - track.x), track.h), gBlue.withAlpha(0.55f), 2.0f);
        ui.circle(knobX, track.cy(), 6.0f, gBlue);
        ui.circle(knobX, track.cy(), 6.0f, gBtnInk.withAlpha(0.85f), false, 1.0f);
        hit(Rect(controlsX, row2Y, tiltW + 10.0f + 104.0f, gBtnH), "layout:tilt");
        cx += 104.0f + 14.0f;
        row2Btn("RESET", "layout:reset", groundFlip || groundTilt != 0 || groundRot != 0, false);
        char info[48];
        std::snprintf(info, sizeof info, "ROT %d\u00B0 \u00B7 TILT %d\u00B0", groundRot, groundTilt);
        const float infoW = ui.textWidth(utf8ToWide(info), 11.0f, false, false);
        ui.text(Rect(cx, row2Y, infoW + 8.0f, gBtnH), utf8ToWide(info), gDim, 11.0f, false,
                Align::Leading, false, false, Align::Center);
        cx += infoW + 10.0f;
        row2Btn("CLOSE", "nav:radar", false, true);
    }
    float y = barCard.bottom() + 10.0f;

    Rect canvas(body.x + 14, y, body.w - 28.0f, std::max(60.0f, body.bottom() - y - 40.0f));
    layoutRect = canvas;
    // 9.1.2: the clean radar chart is the bottom layer and
    // airport-layouts.json is a separate overlay on top. WebView2 renders the
    // same chart page as the website (clean chart + layout layer with its own
    // LAYOUT: ON/OFF toggle, which hides only the overlay). When WebView2 is
    // ready it covers the whole ground pane, including the Direct2D header, so
    // only one ground-view window is visible (no stacked toolbar or double
    // chart). The Direct2D drawing below stays as the fallback while the
    // viewer starts or when an overlay hides WebView2.
    // Web chart surface: same #070d18 as the page, no frame (full-bleed).
    ui.fill(canvas, Color(0.027f, 0.051f, 0.094f, 1.0f), 0.0f);
    ui.clip(canvas);
    ui.circle(canvas.cx(), canvas.cy(), canvas.w * 0.5f, Color(0.07f, 0.11f, 0.18f, 0.35f), false, 1.0f);

    const float scale = std::min(canvas.w / std::max(0.001f, layoutViewW),
                                 canvas.h / std::max(0.001f, layoutViewH));
    const float worldCX = layoutViewX + layoutViewW * 0.5f;
    const float worldCY = layoutViewY + layoutViewH * 0.5f;
#ifdef ATC24_QA_BUILD
    qaGroundZoom = (layout->hasRadarView ? layout->radarW : layout->viewW) / std::max(0.001f, layoutViewW);
#endif
    const float screenCX = canvas.cx();
    const float screenCY = canvas.cy();
    (void)screenCX;
    (void)screenCY;
    // Turn 23 camera: one transform for web and desktop. App::groundCameraFit
    // and App::groundProjectPoint mirror public/assets/ground-camera-math.js
    // (fit for ROT 90/270 and TILT, flip, rotateX with a 1300 px perspective,
    // rotateZ). layout->rotation stays the chart's own base orientation; the
    // ROT buttons add groundRot. Every path point is projected here and drawn
    // under worldEnd(), so the chart really gets the web 3D perspective
    // instead of the affine fit x cos approximation of turn 22.
    const float camRot = layout->rotation + (float)groundRot;
    const int camTilt = groundTilt;
    const float camFit = groundCameraFit(canvas.w, canvas.h, camRot, camTilt);
    const float flipSign = groundFlip ? -1.0f : 1.0f;
    auto project = [&](float wx, float wy) {
        const float lx = canvas.w * 0.5f + (wx - worldCX) * scale;
        const float ly = canvas.h * 0.5f + (wy - worldCY) * scale;
        float sx = 0.0f, sy = 0.0f;
        groundProjectPoint(lx, ly, canvas.w, canvas.h, camRot, camTilt, groundFlip, camFit, sx, sy);
        return D2D1::Point2F(sx + canvas.x, sy + canvas.y);
    };
    // QA camera probe: four chart points (25%/75% of the canvas) projected by
    // the same function that paints the chart. The state JSON stores them so
    // tools/verify-camera-math-parity.mjs can compare C++ with the JS module.
    layoutCamW = canvas.w;
    layoutCamH = canvas.h;
    layoutCamFit = camFit;
    layoutCamRot = camRot;
    layoutCamTilt = camTilt;
    layoutCamFlip = groundFlip;
    layoutProbeCount = 4;
    const float probeLocal[4][2] = {{canvas.w * 0.25f, canvas.h * 0.25f}, {canvas.w * 0.75f, canvas.h * 0.25f},
                                    {canvas.w * 0.25f, canvas.h * 0.75f}, {canvas.w * 0.75f, canvas.h * 0.75f}};
    for (int i = 0; i < 4; ++i) {
        float sx = 0.0f, sy = 0.0f;
        groundProjectPoint(probeLocal[i][0], probeLocal[i][1], canvas.w, canvas.h, camRot, camTilt,
                           groundFlip, camFit, sx, sy);
        layoutProbe[i][0] = probeLocal[i][0];
        layoutProbe[i][1] = probeLocal[i][1];
        layoutProbe[i][2] = sx;
        layoutProbe[i][3] = sy;
    }

    const int baseKey = 20000000 + (int)(std::hash<std::string>{}(layout->icao) % 700) * 10000;
    // Projected chart paths are cached per camera state; forget the block when
    // the camera (rot, tilt, flip, fit, canvas) or the airport changes.
    uint64_t camSig = 1469598103934665603ULL;
    auto mixCam = [&](float v) {
        camSig ^= (uint64_t)(int)std::lround(v * 100.0f);
        camSig *= 1099511628211ULL;
    };
    mixCam(canvas.w); mixCam(canvas.h); mixCam(camFit); mixCam(camRot);
    mixCam((float)camTilt); mixCam(groundFlip ? 1.0f : 0.0f);
    static uint64_t lastGroundCamSig = 0;
    static int lastGroundCamBase = 0;
    if (camSig != lastGroundCamSig || baseKey != lastGroundCamBase) {
        ui.forgetShapes(baseKey, baseKey + 9999);
        lastGroundCamSig = camSig;
        lastGroundCamBase = baseKey;
    }
    ui.worldEnd();
    std::vector<float> projectedPath;
    auto paintPaths = [&](const std::vector<LayoutPath>& paths, int offset, Color fill, Color stroke,
                          float strokePx, bool fillClosedOnly) {
        for (size_t i = 0; i < paths.size(); ++i) {
            const auto& path = paths[i];
            const Color actualFill = (path.closed || !fillClosedOnly) ? fill : Color(0, 0, 0, 0);
            projectedPath.clear();
            projectedPath.reserve(path.points.size());
            for (size_t k = 0; k + 1 < path.points.size(); k += 2) {
                const auto point = project(path.points[k], path.points[k + 1]);
                projectedPath.push_back(point.x);
                projectedPath.push_back(point.y);
            }
            ui.worldShape(baseKey + offset + (int)i, projectedPath.data(), (int)(projectedPath.size() / 2),
                          path.closed, actualFill, stroke, strokePx);
        }
    };
    paintPaths(layout->pavements, 0, Color(0.110f, 0.133f, 0.165f, 1.0f), Color(0.259f, 0.306f, 0.369f, 0.95f), 0.8f, true);
    paintPaths(layout->aprons, 3000, Color(0.145f, 0.173f, 0.212f, 1.0f), Color(0.310f, 0.365f, 0.431f, 0.95f), 0.9f, true);
    if (groundLayoutOn) {
        paintPaths(layout->taxiwayLines, 6000, Color(0, 0, 0, 0), Color(0.055f, 0.067f, 0.078f, 0.9f), 4.6f, false);
        paintPaths(layout->taxiwayLines, 7000, Color(0, 0, 0, 0), Color(0.62f, 0.66f, 0.72f, 1.0f), 2.2f, false);
    }
    ui.worldEnd();

    struct Box { float left, top, right, bottom; };
    if (groundLayoutOn) {
    struct DrawLabel { const LayoutLabel* label; int priority; float px; Color color; bool bold; };
    std::vector<DrawLabel> labels;
    labels.reserve(layout->labels.size());
    for (const auto& label : layout->labels) {
        int priority = 0;
        float px = 9.0f;
        bool bold = true;
        Color color = palette::DIM;
        if (label.kind == "taxiway") { priority = 6; px = 10.5f; bold = false; color = Color(0.62f, 0.66f, 0.72f, 1.0f); }
        else if (label.kind == "stand") { priority = 4; px = 9.0f; color = Color(0.81f, 0.88f, 0.96f, 1.0f); }
        else if (label.kind == "fuel") { priority = 5; px = 10.0f; color = Color(1.0f, 0.70f, 0.42f, 1.0f); }
        else if (label.kind == "hangar") { priority = 5; px = 10.0f; color = palette::SUCCESS; }
        else if (label.kind == "runway") { priority = 7; px = 11.5f; color = Color(1.0f, 1.0f, 1.0f, 0.98f); }
        else { priority = 1; px = 9.0f; color = Color(0.62f, 0.70f, 0.79f, 1.0f); }
        labels.push_back({&label, priority, px, color, bold});
    }
    std::sort(labels.begin(), labels.end(), [](const DrawLabel& a, const DrawLabel& b) {
        return a.priority > b.priority;
    });

    std::vector<Box> kept;
    for (const auto& entry : labels) {
        const auto point = project(entry.label->x, entry.label->y);
        if (point.x < canvas.x - 20 || point.x > canvas.right() + 20 ||
            point.y < canvas.y - 20 || point.y > canvas.bottom() + 20) continue;
        const std::wstring value = utf8ToWide(entry.label->text);
        if (value.empty()) continue;
        const float width = ui.textWidth(value, entry.px, entry.bold, true);
        float x = point.x + (entry.label->kind == "stand" ? 4.0f : 0.0f);
        float labelY = point.y - (entry.label->kind == "stand" ? 0.0f : 7.0f);
        const float angle = entry.label->rotate * flipSign + camRot;
        if (entry.label->centered && entry.label->kind != "stand") {
            const float rad = angle * 3.14159265f / 180.0f;
            x -= std::cos(rad) * width * 0.5f;
            labelY -= std::sin(rad) * width * 0.5f;
        }
        Box box{std::min(x, x + width) - 2, labelY - entry.px, std::max(x, x + width) + 2, labelY + 4};
        if (box.right < canvas.x || box.left > canvas.right() || box.bottom < canvas.y || box.top > canvas.bottom()) continue;
        bool overlap = false;
        for (const auto& other : kept) {
            if (box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top) {
                overlap = true;
                break;
            }
        }
        if (overlap) continue;
        kept.push_back(box);
#ifdef ATC24_QA_BUILD
        {
            QaLabelBox qaBox;
            qaBox.text = entry.label->text;
            qaBox.kind = entry.label->kind;
            qaBox.x = box.left;
            qaBox.y = box.top;
            qaBox.w = box.right - box.left;
            qaBox.h = box.bottom - box.top;
            qaGroundLabels.push_back(qaBox);
        }
#endif

        const auto marker = project(entry.label->x, entry.label->y);
        if (entry.label->kind == "stand") {
            ui.circle(marker.x, marker.y, 2.2f, Color(0.56f, 0.66f, 0.79f, 0.95f), false, 1.0f);
        } else if (entry.label->kind == "fuel") {
            const float r = 3.4f;
            ui.line(marker.x, marker.y - r, marker.x + r, marker.y, Color(1.0f, 0.70f, 0.42f, 1.0f), 1.1f);
            ui.line(marker.x + r, marker.y, marker.x, marker.y + r, Color(1.0f, 0.70f, 0.42f, 1.0f), 1.1f);
            ui.line(marker.x, marker.y + r, marker.x - r, marker.y, Color(1.0f, 0.70f, 0.42f, 1.0f), 1.1f);
            ui.line(marker.x - r, marker.y, marker.x, marker.y - r, Color(1.0f, 0.70f, 0.42f, 1.0f), 1.1f);
        } else if (entry.label->kind == "hangar") {
            ui.stroke(Rect(marker.x - 3.5f, marker.y - 3.5f, 7.0f, 7.0f), palette::SUCCESS, 1.0f, 1.0f);
        }
        ui.textOutlinedRotated(x, labelY, value, entry.color, entry.px, palette::BG, angle, entry.bold, true);
    }
    }

    // 9.1.3: live traffic on the fallback ground view. WebView2 normally owns
    // this pane and receives the same snapshot through PostWebMessageAsJson;
    // this path keeps the ground radar live when WebView2 is unavailable.
    if (layout->hasWorld) {
        const float det = layout->worldA * layout->worldD - layout->worldB * layout->worldC;
        if (std::fabs(det) > 1e-6f) {
            const float ia = layout->worldD / det;
            const float ib = -layout->worldB / det;
            const float ic = -layout->worldC / det;
            const float id = layout->worldA / det;
            const float ie = (layout->worldC * layout->worldF - layout->worldD * layout->worldE) / det;
            const float iff = (layout->worldB * layout->worldE - layout->worldA * layout->worldF) / det;
            std::vector<Box> trafficKept;
            for (const auto& ac : snap->aircraft) {
                if (ac.callsign.empty()) continue;
                const float px = ia * (float)ac.x + ic * (float)ac.y + ie;
                const float py = ib * (float)ac.x + id * (float)ac.y + iff;
                const auto point = project(px, py);
                if (point.x < canvas.x - 24 || point.x > canvas.right() + 24 ||
                    point.y < canvas.y - 24 || point.y > canvas.bottom() + 24) continue;
                const aircraft::Shape* shape = shapeForType(ac.type);
                const bool depHere = !ac.dep.empty() && ac.dep == airport;
                const bool arrHere = !ac.arr.empty() && ac.arr == airport;
                const bool vfrHere = upper(ac.rules) == "VFR" && (depHere || arrHere);
                Color tone = vfrHere ? Color(0.282f, 0.984f, 0.600f)
                            : arrHere ? Color(0.988f, 0.886f, 0.255f)
                            : depHere ? Color(0.282f, 0.722f, 0.984f)
                            : Color(1.0f, 1.0f, 1.0f);
                Color fill = ac.ground ? Color(0.72f, 0.73f, 0.76f) : tone;
                Color stroke = ac.ground ? Color(0.35f, 0.38f, 0.44f) : Color(0.05f, 0.08f, 0.12f);
                if (shape) {
                    const int shapeIndex = (int)(shape - aircraft::SHAPES);
                    for (int i = 0; i < shape->polygonCount; ++i) {
                        const auto& polygon = shape->polygons[i];
                        ui.glyph(30000000 + shapeIndex * 64 + i, polygon.points, polygon.count,
                                 0.8f, point.x, point.y, (float)ac.displayHeading + layout->rotation, fill, stroke, 0.8f);
                    }
                } else {
                    ui.circle(point.x, point.y, 4.0f, fill);
                }
                // Three-line data block like the radar and the shared web
                // ground page: callsign / altitude speed / heading type squawk.
                const std::wstring line1 = utf8ToWide(ac.callsign);
                const std::wstring line2 = utf8ToWide(std::to_string(ac.altitude) + "ft  " + std::to_string(ac.groundspeed) + "kt");
                char hdgBuf[8];
                std::snprintf(hdgBuf, sizeof(hdgBuf), "%03d", ((ac.displayHeading % 360) + 360) % 360);
                std::wstring line3 = utf8ToWide(std::string(hdgBuf) + "\u00b0 " + ac.type + (ac.squawk.empty() ? std::string() : " SQ " + ac.squawk));
                const float labelW = std::max({ ui.textWidth(line1, 9.0f, true, true), ui.textWidth(line2, 8.2f, false, true), ui.textWidth(line3, 8.2f, false, true) });
                float labelX = point.x + 9.0f;
                float labelY = point.y - 16.0f;
                if (labelX + labelW > canvas.right() - 4.0f) labelX = point.x - 9.0f - labelW;
                if (labelY < canvas.y + 2.0f) labelY = point.y + 8.0f;
                const Box labelBox{labelX - 2.0f, labelY - 9.0f, labelX + labelW + 2.0f, labelY + 21.0f};
                bool labelOverlap = false;
                for (const auto& other : trafficKept) {
                    if (labelBox.left < other.right && labelBox.right > other.left &&
                        labelBox.top < other.bottom && labelBox.bottom > other.top) {
                        labelOverlap = true;
                        break;
                    }
                }
                if (!labelOverlap) {
                    trafficKept.push_back(labelBox);
                    const Color textTone = tone;
                    ui.text(Rect(labelX, labelY, 140, 12), line1, textTone, 9.0f, true, Align::Leading, true, false, Align::Leading, nullptr, 700);
                    ui.text(Rect(labelX, labelY + 9.5f, 140, 11), line2, textTone.withAlpha(0.94f), 8.2f, false, Align::Leading, true, false, Align::Leading, nullptr, 600);
                    ui.text(Rect(labelX, labelY + 19.0f, 140, 11), line3, textTone.withAlpha(0.92f), 8.2f, false, Align::Leading, true, false, Align::Leading, nullptr, 600);
                }
            }
        }
    }
    ui.clipPop();

    const std::string missing = [&]() {
        std::string text;
        if (!layout->letterCount) text += "chart has no taxiway letters; ";
        if (!layout->gateCount) text += "no gate/stand numbers; ";
        if (!layout->fuelCount) text += "no fuel point; ";
        if (!layout->hangarCount) text += "no hangar label; ";
        if (!layout->taxiwayCount) text += "no taxiway lines; ";
        if (text.empty()) text = groundLayoutOn ? "every published layout group is shown; "
                                                 : "LAYOUT is off (taxiways, labels and markers hidden); ";
        return text;
    }();
    ui.text(Rect(body.x + 16, body.bottom() - 34, body.w - 32, 12),
            utf8ToWide(missing + "layout data: ptfs-charts, CC BY-SA 4.0. Nothing is added by hand."),
            palette::FAINT, 7.4f, false, Align::Leading, true);
    ui.text(Rect(body.x + 16, body.bottom() - 20, body.w - 32, 12),
            L"DRAG: PAN  ·  WHEEL: ZOOM  ·  ESC: CLOSE", palette::FAINT, 7.0f, false,
            Align::Leading, true);
    // Close the clip pushed at the top of the function. Only the canvas clip
    // was popped before; the leftover push made EndDraw return
    // D2DERR_PUSH_POP_UNBALANCED (0x88990016) on every native ground frame.
    ui.clipPop();
#ifdef ATC24_QA_BUILD
    qaGroundNativeFrames++;
#endif
}

} // namespace atc
