#include "radar_internal.h"

namespace atc {
namespace radar_detail {

const FpPalette& fpPalette() {
    static const FpPalette p{Color(0.910f, 0.933f, 0.961f), Color(0.545f, 0.608f, 0.678f), Color(0.357f, 0.416f, 0.482f),
                             Color(0.169f, 0.227f, 0.290f), Color(1.0f, 0.824f, 0.478f), Color(0.898f, 0.663f, 0.235f),
                             Color(0.31f, 0.902f, 0.702f), Color(1.0f, 0.42f, 0.42f), Color(0.027f, 0.047f, 0.071f)};
    return p;
}

void fpLabel(Ui& ui, float x, float y, const wchar_t* text, const FpPalette& c) {
    ui.text(Rect(x, y, 150, 9), text, c.label, 7.4f, true, Align::Leading, true);
}

void fpDrawBox(Ui& ui, Rect box, const std::string& value, int focusId, int focusField, bool isAuto, bool isError,
               const FpPalette& c) {
    const bool focused = focusId != 0 && focusField == focusId;
    ui.fill(box, c.plate, 4.0f);
    const Color border = isError ? c.red : ((focused || isAuto) ? c.amberLine : c.border);
    ui.stroke(box, border, 1.0f, 4.0f);
    const std::wstring t = utf8ToWide(value);
    ui.text(Rect(box.x + 6, box.y, box.w - 10, box.h), ui.ellipsis(t, box.w - 10, 10.2f, true, true),
            isAuto ? c.amber : c.text, 10.2f, true, Align::Leading, true, false, Align::Center);
    if (focused) {
        const float tw = std::min(ui.textWidth(t, 10.2f, true, true), box.w - 14.0f);
        ui.fill(Rect(box.x + 6 + tw + 1, box.y + 5, 1.2f, box.h - 10), c.amber);
    }
}

} // namespace radar_detail

using namespace radar_detail;

void App::fpDrawHeader(const Rect& r, FpEdit& e) {
    const FpPalette& c = fpPalette();
    const Rect head(r.x + 1, r.y + 1, r.w - 2, 30);
    ui.fill(head, c.plate, 7.0f);
    ui.fill(Rect(head.x + 1, head.bottom(), head.w - 2, 1), c.border);
    ui.text(Rect(head.x + 11, head.y, 80, head.h), L"FLIGHT PLAN", c.amber, 9.6f, true, Align::Leading, true);
    const float titleW = ui.textWidth(L"FLIGHT PLAN", 9.6f, true, false);
    const std::wstring idW = utf8ToWide((e.callsign.empty() ? fpOpen : e.callsign) + (e.type == "VFR" ? "  VFR" : "  IFR"));
    const float pubW = e.published ? 64.0f : 0.0f;
    const float idWAvail = head.w - 11 - titleW - 44 - pubW;
    ui.text(Rect(head.x + 11 + titleW + 10, head.y, idWAvail, head.h),
            ui.ellipsis(idW, idWAvail, 10.2f, true, true), c.text, 10.2f, true, Align::Leading, true);
    if (e.published) {
        const Rect pb(head.right() - 30 - 58, head.y + 8, 58, 14);
        ui.fill(pb, Color(0.31f, 0.902f, 0.702f, 0.14f), 3.0f);
        ui.stroke(pb, Color(0.31f, 0.902f, 0.702f, 0.45f), 1.0f, 3.0f);
        ui.text(pb, L"PUBLISHED", c.green, 7.2f, true, Align::Center, true, false, Align::Center);
    }
    const Rect closeX(head.right() - 26, head.y + 4, 22, 22);
    ui.text(closeX, L"\u00d7", c.dim, 13.0f, false, Align::Center, true, false, Align::Center);
    fpHit(closeX, "fp:close");
    fpHit(Rect(head.x, head.y, head.w - 30, head.h), "fp:drag");
}

void App::fpDrawFields(const Rect& r, FpEdit& e, Rect& depInput, Rect& arrInput) {
    const FpPalette& c = fpPalette();
    using namespace atc::fpwin;
    const float pad = kFpPad, colW = kFpColW, boxH = kFpBoxH;
    const float c1x = r.x + pad, c2x = r.x + pad + colW + 6.0f;
    const bool sqError = e.note.find(atc::fpwin::kNoteNeedsDigits) != std::string::npos;
    float y = r.y + kFpFirstY;
    // Row 1: TYPE | CALLSIGN
    fpLabel(ui, c1x, y, L"TYPE", c);
    const Rect seg(c1x, y + kFpBoxDY, 92, boxH);
    const float half = (seg.w - 2.0f) * 0.5f;
    for (int i = 0; i < 2; ++i) {
        const bool vfr = i == 1;
        const bool active = (e.type == "VFR") == vfr;
        const Rect cell(seg.x + 1 + i * half, seg.y + 1, half, seg.h - 2);
        if (active) {
            ui.fill(cell, Color(0.898f, 0.663f, 0.235f, 0.16f), 3.0f);
            ui.stroke(cell, c.amberLine, 1.0f, 3.0f);
        }
        ui.text(cell, vfr ? L"VFR" : L"IFR", active ? c.amber : c.dim, 8.6f, true, Align::Center, true, false, Align::Center);
        fpHit(cell, vfr ? "fp:type:vfr" : "fp:type:ifr");
    }
    ui.stroke(seg, c.border, 1.0f, 4.0f);
    fpLabel(ui, c2x, y, L"CALLSIGN", c);
    const Rect csBox(c2x, y + kFpBoxDY, colW, boxH);
    fpDrawBox(ui, csBox, e.callsign, FocusFpCallsign, focusField, false, false, c);
    fpHit(csBox, "field:fp-callsign");
    y += kFpRowStep;
    // Row 2: ROUTE
    fpLabel(ui, c1x, y, L"ROUTE", c);
    const Rect routeBox(c1x, y + kFpBoxDY, r.w - pad * 2.0f, boxH);
    fpDrawBox(ui, routeBox, e.route, FocusFpRoute, focusField, false, false, c);
    fpHit(routeBox, "field:fp-route");
    y += kFpRowStep;
    // Row 3: CLIMB | LEVEL
    fpLabel(ui, c1x, y, L"CLIMB", c);
    const Rect climbBox(c1x, y + kFpBoxDY, colW, boxH);
    fpDrawBox(ui, climbBox, e.climb, FocusFpClimb, focusField, false, false, c);
    fpHit(climbBox, "field:fp-climb");
    fpLabel(ui, c2x, y, L"LEVEL", c);
    const Rect levelBox(c2x, y + kFpBoxDY, colW, boxH);
    fpDrawBox(ui, levelBox, e.level, FocusFpLevel, focusField, false, false, c);
    fpHit(levelBox, "field:fp-level");
    y += kFpRowStep;
    // Row 4: DEP | ARR with the airport list buttons.
    fpLabel(ui, c1x, y, L"DEP", c);
    depInput = Rect(c1x, y + kFpBoxDY, colW - 24, boxH);
    const Rect depBtn(c1x + colW - 21, y + kFpBoxDY, 21, boxH);
    fpDrawBox(ui, depInput, e.dep, FocusFpDep, focusField, false, false, c);
    fpHit(depInput, "field:fp-dep");
    ui.fill(depBtn, c.plate, 4.0f);
    ui.stroke(depBtn, fpListOpen == 1 ? c.amberLine : c.border, 1.0f, 4.0f);
    ui.text(depBtn, L"\u25be", fpListOpen == 1 ? c.amber : c.dim, 9.0f, false, Align::Center, true, false, Align::Center);
    fpHit(depBtn, "fp:dep:list");
    fpLabel(ui, c2x, y, L"ARR", c);
    arrInput = Rect(c2x, y + kFpBoxDY, colW - 24, boxH);
    const Rect arrBtn(c2x + colW - 21, y + kFpBoxDY, 21, boxH);
    fpDrawBox(ui, arrInput, e.arr, FocusFpArr, focusField, false, false, c);
    fpHit(arrInput, "field:fp-arr");
    ui.fill(arrBtn, c.plate, 4.0f);
    ui.stroke(arrBtn, fpListOpen == 2 ? c.amberLine : c.border, 1.0f, 4.0f);
    ui.text(arrBtn, L"\u25be", fpListOpen == 2 ? c.amber : c.dim, 9.0f, false, Align::Center, true, false, Align::Center);
    fpHit(arrBtn, "fp:arr:list");
    y += kFpRowStep;
    // Row 5: SQUAWK (+ AUTO badge) and the note line.
    fpLabel(ui, c1x, y, L"SQUAWK", c);
    const Rect sqBox(c1x, y + kFpBoxDY, 96.0f, boxH);
    fpDrawBox(ui, sqBox, e.squawk, FocusFpSquawk, focusField, e.autoSquawk, sqError, c);
    fpHit(sqBox, "field:fp-squawk");
    if (e.autoSquawk) {
        const Rect badge(c1x + 96.0f + 6.0f, y + kFpBoxDY, 44.0f, boxH);
        ui.fill(badge, Color(0.898f, 0.663f, 0.235f, 0.14f), 3.0f);
        ui.stroke(badge, c.amberLine, 1.0f, 3.0f);
        ui.text(badge, L"AUTO", c.amber, 7.6f, true, Align::Center, true, false, Align::Center);
    }
    const Color noteCol = sqError ? c.red : (e.autoSquawk ? c.amber : c.green);
    const std::wstring note = utf8ToWide(e.note);
    ui.text(Rect(c1x, y + kFpBoxDY + boxH + 3, r.w - pad * 2.0f, 12), ui.ellipsis(note, r.w - pad * 2.0f, 8.4f, true, true),
            noteCol, 8.4f, true, Align::Leading, true);
    // Actions.
    const Rect saveBtn(r.right() - pad - 70.0f - 6.0f - 56.0f, r.bottom() - 34.0f, 70.0f, 24.0f);
    const Rect closeBtn(r.right() - pad - 56.0f, r.bottom() - 34.0f, 56.0f, 24.0f);
    ui.fill(saveBtn, c.amberLine, 4.0f);
    ui.stroke(saveBtn, c.amberLine, 1.0f, 4.0f);
    ui.text(saveBtn, L"SAVE", c.plate, 8.6f, true, Align::Center, true, false, Align::Center);
    fpHit(saveBtn, "fp:save");
    ui.fill(closeBtn, c.plate, 4.0f);
    ui.stroke(closeBtn, c.border, 1.0f, 4.0f);
    ui.text(closeBtn, L"CLOSE", c.dim, 8.6f, true, Align::Center, true, false, Align::Center);
    fpHit(closeBtn, "fp:close");
}

void App::fpDrawListMenu(const Rect& r, FpEdit& e, const Rect& anchor) {
    const FpPalette& c = fpPalette();
    const auto& list = atc::fpwin::airports();
    const std::string cur = atc::fpwin::listSel(fpListOpen == 1 ? e.dep : e.arr, list);
    const float menuW = 76.0f;
    const float itemH = 19.0f;
    const float mx = std::clamp(anchor.x, r.x + kFpPad, r.right() - kFpPad - menuW);
    const float my = anchor.bottom() + 4.0f;
    Rect menu(mx, my, menuW, itemH * (float)list.size() + 4.0f);
    auto mp = atc::fpwin::clampWindow(menu.x, menu.y, menu.w, menu.h, (float)ui.width(), (float)ui.height());
    menu.x = mp.first;
    menu.y = mp.second;
    ui.fill(menu, c.plate, 4.0f);
    ui.stroke(menu, c.border, 1.0f, 4.0f);
    for (size_t i = 0; i < list.size(); ++i) {
        const Rect item(menu.x + 2, menu.y + 2 + (float)i * itemH, menu.w - 4, itemH);
        const bool sel = list[i] == cur;
        if (sel) ui.fill(item, Color(0.898f, 0.663f, 0.235f, 0.18f), 3.0f);
        ui.text(item, utf8ToWide(list[i]), sel ? c.amber : Color(0.718f, 0.769f, 0.839f), 9.0f, true,
                Align::Leading, true, false, Align::Center);
        fpHit(item, std::string("fp:pick:") + (fpListOpen == 1 ? "dep:" : "arr:") + list[i]);
    }
}

void App::drawFlightPlanWindow() {
    if (fpOpen.empty()) return;
    auto snap = snapshot();
    if (snap) fpSyncBoard(*snap);
    fpClampRect();
    FpEdit& e = fpEnsure(fpOpen);
    const Rect r = fpRect;
    const FpPalette& c = fpPalette();
    ui.fill(r, Color(0.039f, 0.063f, 0.090f), 6.0f);
    ui.stroke(r, c.border, 1.0f, 6.0f);
    ui.fill(Rect(r.x, r.y + 8.0f, 3.0f, r.h - 16.0f), c.amberLine, 1.5f);
    fpDrawHeader(r, e);
    Rect depInput, arrInput;
    fpDrawFields(r, e, depInput, arrInput);
    if (fpListOpen == 1 || fpListOpen == 2) fpDrawListMenu(r, e, fpListOpen == 1 ? depInput : arrInput);
}

} // namespace atc
