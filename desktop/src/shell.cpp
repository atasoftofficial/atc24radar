#include "app.h"

#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>

namespace atc {

namespace {
std::string navLabel(int page) {
    switch (page) {
        case 0: return "ATIS";
        case 1: return "BOARD";
        case 2: return "APPROACHES";
        case 3: return "PLANNER";
        case 4: return "REPLAY";
        case 5: return "STATUS";
        case 6: return "TUTORIALS";
        case 7: return "UPDATES";
        case 8: return "ACCOUNT";
        case 9: return "SETTINGS";
        case 10: return "CHAT";
        case 11: return "CENTRE";
        case 12: return "TRAFFIC";
        case 13: return "ONLINE ATCS";
        case 14: return "APP SETTINGS";
        case 15: return "BROWSER";
        case 16: return "RADAR TOOLS";
        case 17: return "OPS";
        case 18: return "PILOT";
        case 19: return "SOUNDS";
        case 21: return "ATC DESK";
        case 22: return "GROUND";
        case 23: return "SHIFT";
        default: return "";
    }
}
} // namespace

std::string fmtInt(int value) {
    std::string text = std::to_string(value);
    for (int i = (int)text.size() - 3; i > 0; i -= 3) text.insert((size_t)i, ",");
    return text;
}

std::wstring clockUtc() {
    SYSTEMTIME st{};
    GetSystemTime(&st);
    wchar_t buffer[24];
    swprintf(buffer, 24, L"%02u:%02u:%02uZ", st.wHour, st.wMinute, st.wSecond);
    return buffer;
}

std::wstring shortTime(long long epoch) {
    if (epoch <= 0) return L"—";
    time_t value = (time_t)epoch;
    tm utc{};
    gmtime_s(&utc, &value);
    wchar_t buffer[16];
    swprintf(buffer, 16, L"%02d:%02d", utc.tm_hour, utc.tm_min);
    return buffer;
}

std::wstring ageLabel(long long epoch) {
    if (epoch <= 0) return L"waiting";
    long long now = (long long)std::chrono::duration_cast<std::chrono::seconds>(
                        std::chrono::system_clock::now().time_since_epoch()).count();
    if (now < epoch) return L"clock changed";
    long long delta = now - epoch;
    if (delta < 2) return L"1s ago";
    if (delta < 60) return std::to_wstring(delta) + L"s ago";
    return std::to_wstring(delta / 60) + L"m ago";
}

Color App::toneColor(const std::string& tone) const {
    if (tone == "danger" || tone == "outage" || tone == "major") return palette::DANGER;
    if (tone == "warning" || tone == "degraded" || tone == "minor") return palette::WARNING;
    if (tone == "maintenance") return palette::ACCENT;
    return palette::SUCCESS;
}

void App::hit(Rect rect, const std::string& id) {
    if (rect.valid()) hits.push_back({rect, id});
}

// Turn 29: the Flight Plan window owns its hits through fpHit(), which feeds
// the normal hit list at the window's real draw position (inside drawRadar).
// Later overlays (bars, chat, Settings, Notepad, ATIS, tools sheet, menus)
// are drawn after it, so the reverse hit scan gives an overlap to the visible
// overlay first. The window clamp keeps it 8 px clear of both bars, so a bar
// hit can never overlap the window.
void App::fpHit(Rect rect, const std::string& id) {
    hit(rect, id);
}

void App::button(Rect rect, const std::string& label, const std::string& id, bool primary, bool small,
                 bool disabled) {
    // #top-bar .menu-button: UI face, 600 weight, a 1 px frame and a crisp
    // inner accent ring on hover. :active translates the caption one pixel
    // down; the hit rectangle itself stays put. :disabled is 42% opacity and
    // cannot be activated, exactly like .board-auto-squawk:disabled.
    const bool hover = !disabled && hovered(rect);
    const bool pressed = mouseDown && hover;
    Color base = primary ? palette::ACCENT : palette::CONTROL;
    if (primary) base = pressed ? palette::ACCENT.withAlpha(0.78f) : (hover ? palette::ACCENT_HOVER : palette::ACCENT);
    else base = pressed ? palette::DEEP : (hover ? palette::HOVER : palette::CONTROL);
    ui.fill(rect, base, 6.0f);
    if (!primary) {
        ui.stroke(rect, hover ? palette::BORDER_STRONG : palette::BORDER, 1.0f, 6.0f);
        if (hover) {
            // outline: 1px solid var(--accent-ring); outline-offset: -1px;
            ui.stroke({rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2},
                      palette::ACCENT.withAlpha(0.55f), 1.0f, 5.0f);
        }
    }
    if (disabled) {
        // One translucent plate over the whole control gives the same visual
        // result as opacity: .42 without changing the button geometry.
        ui.fill(rect, palette::BG.withAlpha(0.58f), 6.0f);
    }
    const float size = small ? 9.8f : 10.8f;
    const std::wstring caption = ui.ellipsis(utf8ToWide(label), rect.w - (small ? 10.0f : 14.0f),
                                              size, true, false);
    Color captionColor = primary ? palette::BG : (hover ? palette::TEXT_COLOR : palette::DIM);
    if (disabled) captionColor = captionColor.withAlpha(0.42f);
    ui.text({rect.x, rect.y + (pressed ? 1.0f : 0.0f), rect.w, rect.h}, caption,
            captionColor, size, true, Align::Center, false, false, Align::Center, palette::uiFont());
    // Disabled controls still need a hit box for cursor: not-allowed; the
    // prefixed id is deliberately inert in handleAction. See WM_SETCURSOR.
    hit(rect, disabled ? "disabled:" + id : id);
}

void App::field(Rect rect, const std::string& value, const std::string& placeholder,
                const std::string& id, int fieldId, bool mono) {
    const bool focused = focusField == fieldId;
    ui.fill(rect, focused ? palette::PANEL_ALT : palette::FIELD, 6.0f);
    ui.stroke(rect, focused ? palette::ACCENT : palette::BORDER, focused ? 1.4f : 1.0f, 6.0f);
    if (focused) {
        // :focus-visible { outline: 2px solid var(--accent-ring);
        // outline-offset: 2px; } - the native equivalent, outside the field.
        ui.stroke({rect.x - 2, rect.y - 2, rect.w + 4, rect.h + 4},
                  palette::ACCENT.withAlpha(0.55f), 1.0f, 8.0f);
    }
    std::wstring shown = value.empty() ? utf8ToWide(placeholder) : utf8ToWide(value);
    shown = ui.ellipsis(shown, std::max(1.0f, rect.w - 16.0f), 11.0f, false, mono);
    ui.text(rect.inset(8, 0, 8, 0), shown, value.empty() ? palette::FAINT : palette::TEXT_COLOR,
            11.0f, false, Align::Leading, mono, false, Align::Center);
    if (focused) {
        // A caret the controller can actually see. The old line never blinked
        // and sat on top of the text, so after a click the field looked idle.
        float textW = value.empty() ? 0 : ui.textWidth(utf8ToWide(value), 11.0f, false, mono);
        float caretX = std::min(rect.right() - 4.0f, rect.x + 8 + textW + 1);
        if ((GetTickCount() / 530u) % 2u == 0u) {
            ui.line(caretX, rect.y + 5, caretX, rect.bottom() - 5, palette::CYAN, 1.8f);
        }
        // Keep repainting while a field owns the keyboard so the blink runs.
        animationUntil = std::max(animationUntil, GetTickCount() + 60);
    }
    hit(rect, id);
}

void App::sectionTitle(Rect rect, const std::string& kicker, const std::string& title) {
    ui.text(Rect(rect.x, rect.y, rect.w, 13), utf8ToWide(kicker), palette::CYAN, 9.0f, true,
            Align::Leading, true);
    ui.text(Rect(rect.x, rect.y + 16, rect.w, 26), utf8ToWide(title), palette::TEXT_COLOR, 19.0f, true,
            Align::Leading, false);
}

void App::pushToast(const std::string& title, const std::string& text, int tone) {
    ToastCard card;
    card.title = title;
    card.text = text;
    card.tone = tone;
    card.until = GetTickCount() + 10000;
    toasts.push_back(card);
    while (toasts.size() > 3) toasts.pop_front();
    toast = text;
    toastUntil = card.until;
}

void App::toastMessage(const std::string& message) {
    pushToast("SCOPE NOTICE", message, 0);
}

std::string App::selectedAirportName() const {
    if (const AirportPoint* field = findAirport(airport)) return field->name;
    return {};
}

// src/positionClaim.js airspaceFieldFor(): a CTR is published under its own
// "CC" code, not the field's ICAO. The four pinned codes cover the centres
// whose prefix does not name a field; the generic rule is the field's first
// two letters + CC, preferring the field already open. This is also what lets
// IOCC CTR own surface alerts and AUTO SQK at ITKO.
bool App::autoSquawkAllowed(const Snapshot& snap) {
    const std::string me = snap.user.robloxName.empty() ? snap.user.displayName() : snap.user.robloxName;
    if (me.empty() || !snap.signedIn) return false;
    auto mentionsMe = [&](const std::string& holder) {
        const std::string mine = trim(me);
        return !mine.empty() && lower(trim(holder)) == lower(mine);
    };
    bool ground = false, tower = false, centre = false, otherSurface = false;
    for (const auto& controller : snap.controllers) {
        if (fieldForController(controller.airport) != airport) continue;
        const std::string position = upper(controller.position);
        if (mentionsMe(controller.holder)) {
            if (position == "GND") ground = true;
            else if (position == "TWR") tower = true;
            else if (position == "CTR") centre = true;
        } else if (position == "GND" || position == "TWR") {
            otherSurface = true;
        }
    }
    const long long rosterAge = ageSeconds((long long)time(nullptr), snap.controllersAt);
    const bool rosterFresh = !snap.controllers.empty() && rosterAge <= 20;
    return ground || tower || (centre && !otherSurface && rosterFresh);
}

std::string App::fieldForController(const std::string& code) const {
    static const std::pair<const char*, const char*> overrides[] = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
    };
    const std::string station = upper(trim(code));
    if (station.empty()) return {};
    if (findAirport(station)) return station;
    for (const auto& entry : overrides) {
        if (station == entry.first) return entry.second;
    }
    if (station.size() != 4 || station.substr(2) != "CC") return {};
    const std::string prefix = station.substr(0, 2);
    std::string best;
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const std::string field = airports[i].code;
        if (field.size() != 4 || field.substr(0, 2) != prefix) continue;
        if (field == airport) return field;
        if (best.empty()) best = field;
    }
    return best;
}

namespace {
// Port of src/aircraftMotion.js. The feed reports once a second; the scope
// repaints at 60 Hz, so each report starts a 900 ms linear glide from wherever
// the symbol currently is. Headings turn the short way round. A report that
// drags a fixed-wing aircraft backwards is held for a cycle (jitter) and adopted
// as a snap once it is real, so a symbol never reverses on the scope.
constexpr DWORD GLIDE_MS = 900;
constexpr double GLIDE_NM_UNITS = 33.0714286;
constexpr double GLIDE_TELEPORT_UNITS = 8.0 * GLIDE_NM_UNITS;
constexpr double GLIDE_BACKWARD_UNITS = 0.5 * GLIDE_NM_UNITS;
constexpr int GLIDE_BACKWARD_MAX_POLLS = 3;

void evalGlide(const App::AircraftGlide& glide, DWORD now, double& x, double& y, double& heading) {
    double t = 1.0;
    if (glide.duration > 0) {
        t = (double)(now - glide.start) / (double)glide.duration;
        if (t < 0.0) t = 0.0;
        if (t > 1.0) t = 1.0;
    }
    x = glide.fromX + (glide.toX - glide.fromX) * t;
    y = glide.fromY + (glide.toY - glide.fromY) * t;
    // The symbol turns the short way over the same 900 ms as the position.
    // Only the SYMBOL and its speed vector read this value; `ac.heading`
    // stays the feed heading so the data block prints the current number
    // at once, exactly as requested.
    heading = std::fmod(glide.fromHeading + glide.turn * t + 360.0, 360.0);
}

bool rotaryWingType(const Aircraft& ac) {
    const std::string type = lower(ac.type);
    static const char* names[] = {"heli", "rotor", "chopper", "gyro", "bell", "robinson",
                                   "r22", "r44", "r66", "h125", "h135", "h145", "as350",
                                   "as355", "aw139", "uh", "ec1"};
    for (const char* name : names) {
        if (type.find(name) != std::string::npos) return true;
    }
    return false;
}
} // namespace

std::shared_ptr<Snapshot> App::snapshot() {
    std::shared_ptr<Snapshot> raw;
    {
        std::lock_guard<std::mutex> lock(shared.mutex);
        raw = shared.snap;
    }
    if (!raw) return raw;
    const DWORD now = GetTickCount();
    // 9.1.3: a single paint calls snapshot() from the top bar, scope bar,
    // scope, pane and status bar. Copying the whole snapshot and evaluating
    // every glide five times per frame made the split view stutter; reuse the
    // frame built for this tick until new data arrives.
#ifdef ATC24_QA_BUILD
    static const bool noSnapshotCache = []() {
        const char* env = std::getenv("ATC24_QA_NO_SNAPSHOT_CACHE");
        return env && *env;
    }();
    if (!noSnapshotCache && renderSnapshot && snapshotRaw == raw.get() && snapshotTick == now &&
        snapshotQa == qaPreview && snapshotOverlayRev == boardOverlayRev) {
        return renderSnapshot;
    }
#else
    if (renderSnapshot && snapshotRaw == raw.get() && snapshotTick == now &&
        snapshotOverlayRev == boardOverlayRev) {
        return renderSnapshot;
    }
#endif
    snapshotRaw = raw.get();
    snapshotTick = now;
    snapshotOverlayRev = boardOverlayRev;
#ifdef ATC24_QA_BUILD
    snapshotQa = qaPreview;
#endif
    if (!renderSnapshot) renderSnapshot = std::make_shared<Snapshot>(*raw);
    else *renderSnapshot = *raw;
#ifdef ATC24_QA_BUILD
    if (qaPreview) {
        renderSnapshot->signedIn = true;
        renderSnapshot->restoring = false;
        renderSnapshot->status.maintenance = false;
        renderSnapshot->status.overloaded = false;
        if (renderSnapshot->dataStatus == 503) renderSnapshot->dataStatus = 200;
        renderSnapshot->update.available = false;
    }
#endif

    // The dedicated live feed is merged here, on the UI thread, so aircraft
    // can never wait behind the main worker's chat/board/status calls. A
    // maintenance lock still wins: no live frame is drawn under it.
    {
        std::lock_guard<std::mutex> liveLock(liveFeed.mutex);
        if (!renderSnapshot->status.maintenance) {
            if (liveFeed.dataAt > 0) {
                renderSnapshot->aircraft = liveFeed.aircraft;
                renderSnapshot->dataAt = liveFeed.dataAt;
                renderSnapshot->dataFrameSeq = liveFeed.dataFrameSeq;
            }
            // The status moves with every answer, also for a first-load failure
            // before any frame exists; otherwise a 429/401/5xx is mislabelled
            // "Server unreachable".
            renderSnapshot->dataStatus = liveFeed.dataStatus;
            renderSnapshot->feedError = liveFeed.dataError;
            renderSnapshot->atisError = liveFeed.atisError;
            if (liveFeed.atisAt > 0) {
                renderSnapshot->atis = liveFeed.atis;
                renderSnapshot->atisAt = liveFeed.atisAt;
                renderSnapshot->atisStatus = liveFeed.atisStatus;
            }
            if (liveFeed.controllersAt > 0) {
                renderSnapshot->controllers = liveFeed.controllers;
                renderSnapshot->controllersAt = liveFeed.controllersAt;
            }
        }
    }

    // Items 12 + 13: apply the shared flight board and the local FPL edits to
    // whichever aircraft list this snapshot carries (the dedicated live feed
    // or the polled fallback), before the automatic squawk pass. A board
    // record is matched by feed id, callsign and filed callsign; squawk / FL /
    // DEP / ARR from the board override the filed plan, so the C++ panel and
    // datablock always show the same values as the website, also before the
    // first live frame.
    if (!renderSnapshot->status.maintenance) {
        auto applyBoardRecord = [&](const std::string& boardKey, const FlightOpsRecord& rec, bool fullOverride) {
            if (boardKey.empty()) return;
            for (auto& ac : renderSnapshot->aircraft) {
                const std::string k1 = atc::boardKey(ac.key);
                const std::string k2 = atc::boardKey(ac.callsign);
                const std::string k3 = atc::boardKey(ac.filedCallsign);
                if (k1 != boardKey && k2 != boardKey && k3 != boardKey) continue;
                const bool published = rec.published == "1";
                if (fullOverride || published) {
                    // A PUBLISHED plan record is authoritative: every FPL
                    // field mirrors it, including values cleared to empty.
                    ac.level = rec.fl;
                    ac.squawk = rec.squawk;
                    ac.dep = rec.dep;
                    ac.arr = rec.arr;
                    if (published) {
                        ac.route = rec.route;
                        ac.climb = rec.climb;
                        // A cleared callsign falls back to the feed's own
                        // identity; a cleared record value must never keep the
                        // old published callsign on the panel.
                        ac.callsign = rec.callsign.empty()
                            ? (ac.filedCallsign.empty() ? ac.key : ac.filedCallsign)
                            : rec.callsign;
                        if (rec.type == "IFR" || rec.type == "VFR" || rec.type == "SVFR") ac.rules = rec.type;
                    }
                } else {
                    if (!rec.fl.empty()) ac.level = rec.fl;
                    if (!rec.squawk.empty()) ac.squawk = rec.squawk;
                    if (!rec.dep.empty()) ac.dep = rec.dep;
                    if (!rec.arr.empty()) ac.arr = rec.arr;
                    if (!rec.route.empty()) ac.route = rec.route;
                    if (!rec.climb.empty()) ac.climb = rec.climb;
                    if (!rec.callsign.empty()) ac.callsign = rec.callsign;
                    if (rec.type == "IFR" || rec.type == "VFR" || rec.type == "SVFR") ac.rules = rec.type;
                }
                ac.fplPublished = published;
                ac.fplPublishedBy = published ? rec.publishedBy : std::string();
            }
        };
        for (const auto& entry : renderSnapshot->flightBoard) {
            applyBoardRecord(entry.first, entry.second, false);
        }
        const DWORD overlayNow = GetTickCount();
        for (auto it = localBoardEdits.begin(); it != localBoardEdits.end();) {
            if ((DWORD)(overlayNow - it->second.at) > 4000) it = localBoardEdits.erase(it);
            else ++it;
        }
        for (const auto& entry : localBoardEdits) {
            applyBoardRecord(entry.first, entry.second.rec, true);
        }
#ifdef ATC24_QA_BUILD
        for (const auto& entry : qaBoardEdits) {
            applyBoardRecord(entry.first, entry.second, false);
        }
#endif
        // v10.0.0: every aircraft gets a unique, non-7 squawk before the scope
        // draws it; feed and board codes are never replaced. The deterministic
        // pass keys on the sorted feed keys, matching src/squawkAssign.js.
        assignAutoSquawks(renderSnapshot->aircraft, autoSquawks);
    }

    if (renderSnapshot->dataAt != glideDataAt || renderSnapshot->dataFrameSeq != glideDataSeq) {
        glideDataAt = renderSnapshot->dataAt;
        glideDataSeq = renderSnapshot->dataFrameSeq;
        std::unordered_map<std::string, AircraftGlide> next;
        next.reserve(renderSnapshot->aircraft.size());
        for (const auto& ac : renderSnapshot->aircraft) {
            const std::string key = ac.key.empty() ? ac.callsign : ac.key;
            if (key.empty()) continue;
            double cx = ac.x, cy = ac.y, ch = (double)ac.heading;
            auto old = aircraftGlides.find(key);
            if (old != aircraftGlides.end()) evalGlide(old->second, now, cx, cy, ch);

            AircraftGlide glide;
            glide.fromX = cx;
            glide.fromY = cy;
            glide.fromHeading = ch;
            glide.toX = ac.x;
            glide.toY = ac.y;
            const double dx = ac.x - cx;
            const double dy = ac.y - cy;
            const double distance = std::hypot(dx, dy);
            bool snap = distance > GLIDE_TELEPORT_UNITS;
            const bool allowBackward = ac.ground || rotaryWingType(ac);
            if (!snap && !allowBackward && distance > 0.0001) {
                const double rad = ch * 3.14159265358979 / 180.0;
                const double forward = std::sin(rad) * dx - std::cos(rad) * dy;
                if (forward < -1e-9) {
                    const int polls = (old == aircraftGlides.end() ? 0 : old->second.backwardPolls) + 1;
                    if (-forward > GLIDE_BACKWARD_UNITS || polls > GLIDE_BACKWARD_MAX_POLLS) {
                        snap = true;
                    } else {
                        glide.backwardPolls = polls;
                        glide.toX = cx;
                        glide.toY = cy;
                    }
                }
            }

            double turn = std::fmod(((double)ac.heading - ch + 540.0), 360.0) - 180.0;
            if (snap) {
                glide.fromX = ac.x;
                glide.fromY = ac.y;
                glide.toX = ac.x;
                glide.toY = ac.y;
                glide.fromHeading = (double)ac.heading;
                turn = 0.0;
                glide.duration = 0;
                glide.backwardPolls = 0;
            } else {
                glide.turn = turn;
                glide.start = now;
                glide.duration = GLIDE_MS;
            }
            next[key] = glide;
        }
        aircraftGlides.swap(next);
        animationUntil = now + GLIDE_MS;
    }

    for (auto& ac : renderSnapshot->aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        auto it = aircraftGlides.find(key);
        if (it == aircraftGlides.end()) continue;
        ac.displayHeading = ac.heading;
        double x = ac.x, y = ac.y, heading = (double)ac.heading;
        evalGlide(it->second, now, x, y, heading);
        ac.x = x;
        ac.y = y;
        ac.displayHeading = (int)std::lround(heading) % 360;
    }
    return renderSnapshot;
}
void App::publish(const Snapshot& next) {
    auto copy = std::make_shared<Snapshot>(next);
    copy->backgroundUpdates = backgroundUpdates.load();
    // Maintenance is a data boundary, not just a banner. When the status
    // register says the radar is closed (or a radar endpoint answered 503),
    // publish no aircraft, ATIS, controller, board, chat, replay or tracked
    // data so a stale frame cannot be used under the lock.
    const bool maintenanceLock = copy->status.maintenance || copy->dataStatus == 503;
    if (maintenanceLock) {
        copy->aircraft.clear();
        copy->atis.clear();
        copy->controllers.clear();
        copy->board.clear();
        copy->chatGlobal.clear();
        copy->chatLocalMessages.clear();
        copy->chatGroups.clear();
        copy->chatPositions.clear();
        copy->replays.clear();
        copy->tracked = TrackedSnapshot{};
        copy->replay = ReplayTrack{};
        copy->radarTools = RadarTools{};
        copy->radarToolsAt = 0;
        copy->flightBoard.clear();
        copy->flightBoardShared = false;
        copy->dataAt = 0;
        copy->atisAt = 0;
        copy->trackedAt = 0;
        copy->controllersAt = 0;
        copy->flightBoardAt = 0;
    }
    {
        std::lock_guard<std::mutex> lock(shared.mutex);
        shared.snap = copy;
    }
    invalidate();
}

void App::invalidate() {
    // Item 1: coalesce repaints. A tick or a burst of mouse moves can ask for
    // ten frames in a row; one queued WM_PAINT already draws the latest state,
    // so further requests are dropped until that paint starts.
    if (!hwnd || paintPending || IsIconic(hwnd)) return;
#ifdef ATC24_QA_BUILD
    qaInvalidates++;
#endif
    paintPending = true;
    InvalidateRect(hwnd, nullptr, FALSE);
}

namespace {
// 10.0.0: subtle seasonal card, drawn only inside the Christmas / New Year
// window when the shipped WebP exists beside the executable. Same art as web.
void drawSeasonalCard(Ui& ui, const Rect& area) {
    const std::time_t now = std::time(nullptr);
    std::tm local{};
    localtime_s(&local, &now);
    const int month = local.tm_mon + 1;
    const int day = local.tm_mday;
    const wchar_t* file = nullptr;
    const wchar_t* label = nullptr;
    if ((month == 12 && day >= 27) || (month == 1 && day <= 3)) {
        file = L"new-year-runway.webp";
        label = L"NEW YEAR";
    } else if (month == 12 && day >= 1 && day <= 26) {
        file = L"christmas-tower.webp";
        label = L"WINTER";
    }
    if (!file) return;
    const std::wstring path = joinPath(appDir(), std::wstring(L"assets\\seasonal\\") + file);
    if (!fileExists(path)) return;
    Rect card{area.x + 14.0f, area.bottom() - 86.0f, 132.0f, 70.0f};
    ui.fill(card, palette::PANEL.withAlpha(0.96f), 16.0f);
    ui.clip(Rect{card.x + 2, card.y + 2, card.w - 4, card.h - 4});
    ui.imageFit(path, Rect{card.x + 2, card.y + 2, card.w - 4, card.h - 4}, ImageFit::Cover, 0.92f);
    ui.clipPop();
    ui.stroke(card, palette::GOLD.withAlpha(0.45f), 1.0f, 16.0f);
    ui.text(Rect{card.x + 10, card.bottom() - 22.0f, card.w - 20, 16}, label, palette::GOLD_SOFT,
            8.0f, true, Align::Leading, true);
}
} // namespace

#ifdef ATC24_QA_BUILD
void App::qaProfMark(int slot) {
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    if (qaProfiling && qaProfLast && slot >= 0 && slot < 4) {
        static LARGE_INTEGER freq{};
        if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
        qaProfAcc[slot] += (double)(now.QuadPart - qaProfLast) * 1000.0 / (double)freq.QuadPart;
    }
    qaProfLast = now.QuadPart;
}
#endif

void App::draw() {
#ifdef ATC24_QA_BUILD
    qaDraws++;
    if (qaProfiling) qaProfMark(-1);
#endif
    auto snap = snapshot();
    // The BROWSER page requests a WebView2 rect. Clearing it first means every
    // early return (login, maintenance, another page) hides the child instead
    // of leaving a stale browser floating over the new layout.
    browserViewRect = {};
    // The chrome (top bar, scope bar, Settings, status) follows the global
    // radar theme. Each panel then receives its own data-surface-* plate: the
    // map, aircraft panel, chat, boards and notification cards are independent.
    palette::apply(theme);
    ui.clear(palette::BG);
    hits.clear();
    pinHits.clear();
    ui.fill({0, 0, (float)ui.width(), (float)ui.height()}, palette::BG);
    const bool maintenanceLock = snap->status.maintenance || snap->dataStatus == 503;
    const bool updateBanner = snap->update.available && !snap->updateDownloaded && !snap->updateDownloading;
    const float bannerHeight = (snap->status.maintenance || snap->status.overloaded || updateBanner) ? 38.0f : 0.0f;
    // Turn 25: ONE 46 px command bar (web #top-bar height). The tab row and
    // the scope strip open in the TOOLS dropdown, so the chrome is one bar
    // and the content starts right below it.
    float top = 46.0f;
    float bottom = (float)ui.height() - 28.0f;
    contentRect = {0, top, (float)ui.width(), bottom - top};
    // Turn 22 scope centre parity: the main scope is drawn on the whole-window
    // radar view rect (centre = window centre 720,450 at 1440x900; 20 NM ring
    // radius = min(window w,h)/2 = 450 px). It is painted UNDER the chrome,
    // like the web canvas under its top bar, so the header deck never clips
    // the 20 NM ring at a narrower content rect. Split/page panes keep their
    // own pane rect and centre.
    const bool radarUnderChrome = snap->signedIn && !maintenanceLock && !split && !pageOnly &&
        page == 0 && bannerHeight <= 0.0f;
    if (radarUnderChrome) {
        palette::apply(surfaceMode(0));
        drawRadar(Rect(0, 0, (float)ui.width(), (float)ui.height()));
        palette::apply(theme);
    }
    drawTopBar();
#ifdef ATC24_QA_BUILD
    qaProfMark(0); // chrome: top bar + nav + scope bar
#endif

    if (!snap->signedIn) {
        drawLogin(contentRect);
        drawStatusBar();
        syncBrowser();
        return;
    }

    Rect bannerArea = contentRect;
    // A build that is already downloaded gets no banner: it waits silently
    // until the user opens Settings and presses Install, and the next manifest
    // is checked on the normal one-minute cadence.
    if (bannerHeight > 0) {
        drawBanner({contentRect.x, contentRect.y, contentRect.w, bannerHeight});
        contentRect.y += bannerHeight;
        contentRect.h -= bannerHeight;
    }
    (void)bannerArea;

    if (maintenanceLock) {
        drawMaintenanceLock(contentRect);
        drawStatusBar();
        drawSettingsOverlay();
        syncBrowser();
        return;
    }

    const bool boardSurface = page == 1 || page == 11;
    if (pageOnly) {
        if (boardSurface) palette::applySurface(surfaceMode(3), palette::Surface::Boards);
        else palette::apply(theme);
        drawPane(contentRect);
        palette::apply(theme);
        splitterRect = {};
    } else if (split) {
        float leftWidth = std::clamp(contentRect.w * splitRatio, 520.0f, contentRect.w - 380.0f);
        Rect radar(contentRect.x, contentRect.y, leftWidth - 3, contentRect.h);
        splitterRect = {contentRect.x + leftWidth - 3, contentRect.y, 6, contentRect.h};
        Rect pane(contentRect.x + leftWidth + 3, contentRect.y, contentRect.w - leftWidth - 3, contentRect.h);
        palette::apply(surfaceMode(0));
        drawRadar(radar);
        if (boardSurface) palette::applySurface(surfaceMode(3), palette::Surface::Boards);
        else palette::apply(theme);
        drawPane(pane);
        palette::apply(theme);
        if (hovered(splitterRect) || draggingSplit) {
            ui.fill({splitterRect.x + 2, splitterRect.y, 2, splitterRect.h}, palette::ACCENT.withAlpha(0.8f));
        } else {
            ui.fill({splitterRect.x + 2, splitterRect.y, 1, splitterRect.h}, palette::BORDER);
        }
        hit(splitterRect, "split:drag");
    } else {
        if (!radarUnderChrome) {
            palette::apply(surfaceMode(0));
            drawRadar(contentRect);
            palette::apply(theme);
        }
        splitterRect = {};
    }
#ifdef ATC24_QA_BUILD
    qaProfMark(1); // main pane (radar or workspace)
#endif

    drawUxCards(contentRect);
    drawStatusBar();
    palette::applySurface(surfaceMode(2), palette::Surface::Chat);
    drawChatOverlay();
    palette::apply(theme);
    drawSettingsOverlay();
    drawNotepadOverlay();
    drawAtisReportOverlay();
    palette::applySurface(surfaceMode(4), palette::Surface::Toasts);
    drawToasts();
    drawTrafficCards();
    {
        // Item 2: the handoff panel is redrawn from handoffRows on every frame,
        // so its target frequencies follow the live table. In a split
        // workspace it stays inside the left radar pane.
        Rect handoffArea = contentRect;
        if (split && !pageOnly) {
            const float leftWidth = std::clamp(contentRect.w * splitRatio, 520.0f, contentRect.w - 380.0f);
            handoffArea = {contentRect.x, contentRect.y, leftWidth - 3, contentRect.h};
        }
        drawHandoffPanel(handoffArea);
    }
    drawSeasonalCard(ui, contentRect);
    palette::apply(theme);
    drawToolsSheet();
    drawSearchOverlay();
    drawShortcutsOverlay();
    drawTooltip();
    // Turn 25: the airport menu drops from the 46 px bar to y=52 and so lies
    // over the page toolbar (ground FIT/ROT/... at y=70..96). Draw it last:
    // it stays on top and its hits win the reverse hit scan over page buttons.
    drawAirportMenu(contentRect);
    if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);
    syncBrowser();
#ifdef ATC24_QA_BUILD
    qaProfMark(2); // overlays, status, cards, browser sync
#endif
}

bool App::browserOverlayOpen() const {
    return settingsOpen || notepadOpen || chatOpen || airportMenu ||
           searchOpen || shortcutsOpen || !atisReportAirport.empty();
}

void App::syncBrowser() {
    // WebView2 paints above every Direct2D surface. A settings overlay, the
    // chat drawer, the notepad, ATIS full text or the airport menu would be
    // hidden behind it, so the child is made invisible while any of them is
    // open. The page keeps its scroll position and history while hidden.
    const bool show = browser.ready() && browserViewRect.valid() && !browserOverlayOpen();
    browser.setBounds(browserViewRect, ui.scale());
    browser.setVisible(show);
}

void App::drawTopBar() {
    auto snap = snapshot();
    // Turn 26: command bar restyled to the web #top-bar (palette and spacing
    // measured from docs/v10-shots/turn26-web-topbar-1440.png and its JSON):
    // flat #060a10 fill, 1 px #1c2733 bottom line, logo 70x22 at (10,12),
    // glyph + bold amber counter readouts (12 px, gap 8), 5 px item gap,
    // 26 px controls (#0b131c fill, #1c2733 border, 9.5 px 600 text, 3 px
    // radius), #2b3a4a borders on station select, search box and TOOLS,
    // amber #e5a93c accents (active underline, station arrow), clock 12.5 px
    // bold mono. Item order is the web order, left to right:
    //   logo + counters (A/C, ATC, ISS) · LOCAL clock · station select ·
    //   AIRPORT · GROUND · search + FIND · wind readout · TOOLS · LIVE ·
    //   SETTINGS · account
    // Platform-only trailing items: the four window buttons (Windows). The
    // long tail (tabs, scope controls, VOL, DOWNLOAD APP) lives in the TOOLS
    // dropdown (drawToolsSheet), so the chrome height never changes.
    const Color kBar(0.024f, 0.039f, 0.063f, 1.0f);        // #060a10
    const Color kLine(0.110f, 0.153f, 0.200f, 1.0f);       // #1c2733
    const Color kStrong(0.169f, 0.227f, 0.290f, 1.0f);     // #2b3a4a
    const Color kCtl(0.043f, 0.075f, 0.110f, 1.0f);        // #0b131c
    const Color kHover(0.075f, 0.114f, 0.157f, 1.0f);      // #131d28
    const Color kInk(0.910f, 0.933f, 0.961f, 1.0f);        // #e8eef5
    const Color kText(0.714f, 0.769f, 0.827f, 1.0f);       // #b6c4d3
    const Color kDim(0.545f, 0.584f, 0.647f, 1.0f);        // #8b95a5
    const Color kFaint(0.357f, 0.416f, 0.482f, 1.0f);      // #5b6a7b
    const Color kAmber(0.898f, 0.663f, 0.235f, 1.0f);      // #e5a93c
    const Color kAmberHi(1.0f, 0.824f, 0.478f, 1.0f);      // #ffd27a
    const Color kGreen(0.310f, 0.902f, 0.702f, 1.0f);      // #4fe6b3 (web LIVE dot + ink)
    const float W = (float)ui.width();
    ui.fill(Rect(0, 0, W, 46), kBar);
    ui.fill(Rect(0, 45, W, 1), kLine);

    const bool narrow = W < 1380.0f;
    const bool tight = W < 1240.0f;

    // 1. logo (web brand mark 22 px high, 70 px wide)
    ui.drawLogo(Rect(10, 12, 70, 22));

    float x = 91.0f;
    const float cy = 23.0f;
    auto chip = [&](const std::string& label, const std::string& id, bool active, bool strong) {
        const float w = ui.textWidth(utf8ToWide(label), 9.5f, false, false, nullptr, 600) + 20.0f;
        Rect r(x, 10, w, 26);
        const bool hov = hovered(r);
        ui.fill(r, hov ? kHover : kCtl, 3.0f);
        ui.stroke(r, active ? kAmber.withAlpha(0.75f) : (strong ? kStrong : kLine), 1.0f, 3.0f);
        if (active) ui.fill({r.x + 6, r.bottom() - 3, r.w - 12, 2}, kAmber, 1.0f);
        ui.text(r, utf8ToWide(label), (active || strong) ? kInk : kText, 9.5f, false, Align::Center,
                false, false, Align::Center, nullptr, 600);
        if (!id.empty()) hit(r, id);
        x += w + 5.0f;
    };

    // 2. counters: 14 px glyph + 12 px bold amber number, no boxes (web).
    {
        auto counter = [&](int kind, const std::string& number, const std::string& id, bool warn) {
            const float groupX = x;
            const float numW = ui.textWidth(utf8ToWide(number), 12.0f, false, true, nullptr, 700);
            const float w = 14.0f + 3.0f + numW;
            Rect r(groupX - 4.0f, 9.0f, w + 8.0f, 28.0f);
            const bool hov = hovered(r);
            if (hov) ui.fill(r, kHover, 3.0f);
            const float gx = groupX + 7.0f, gy = cy;
            if (kind == 0) {
                // aircraft: small plane silhouette
                ui.line(gx - 5, gy + 2, gx + 5, gy - 2, kFaint, 1.5f);
                ui.line(gx - 1, gy - 3, gx + 3, gy + 4, kFaint, 1.5f);
                ui.line(gx - 4, gy - 1, gx - 2, gy + 1, kFaint, 1.2f);
                ui.circle(gx + 5, gy - 2, 1.4f, kFaint);
            } else if (kind == 1) {
                // controller: dot in two rings
                ui.circle(gx, gy, 1.6f, kFaint);
                ui.circle(gx, gy, 4.4f, kFaint.withAlpha(0.75f), false, 1.2f);
                ui.circle(gx, gy, 7.0f, kFaint.withAlpha(0.35f), false, 1.0f);
            } else {
                // alert triangle
                ui.triangle(gx, gy - 6, gx - 6.5f, gy + 5.5f, gx + 6.5f, gy + 5.5f,
                            warn ? kAmber : kFaint, false, 1.4f);
                ui.line(gx, gy - 2.5f, gx, gy + 1.5f, warn ? kAmber : kFaint, 1.4f);
                ui.circle(gx, gy + 3.6f, 0.8f, warn ? kAmber : kFaint);
            }
            ui.text(Rect(groupX + 17.0f, 10, numW + 8.0f, 26), utf8ToWide(number), warn ? kAmber : kAmberHi,
                    12.0f, false, Align::Leading, true, false, Align::Center, nullptr, 700);
            hit(r, id);
            x = groupX + w + 8.0f;
        };
        counter(0, fmtInt((int)snap->aircraft.size()), "stats:aircraft", false);
        counter(1, fmtInt((int)snap->controllers.size()), "stats:atc", false);
        counter(2, std::to_string((int)snap->status.open.size()), "stats:issues", !snap->status.open.empty());
    }

    // 3. LOCAL / UTC clock: small label + bold mono time, one hit group.
    {
        SYSTEMTIME local{}; GetLocalTime(&local);
        SYSTEMTIME utc{}; GetSystemTime(&utc);
        wchar_t clockText[24];
        if (utcClock) swprintf(clockText, 24, L"%02u:%02u:%02uZ", utc.wHour, utc.wMinute, utc.wSecond);
        else swprintf(clockText, 24, L"%02u:%02u:%02u", local.wHour, local.wMinute, local.wSecond);
        const std::wstring label = utcClock ? L"UTC" : L"LOCAL";
        const float labelW = ui.textWidth(label, 8.5f, false, false, nullptr, 700);
        const float timeW = ui.textWidth(clockText, 12.5f, false, true, nullptr, 700);
        Rect r(x - 4.0f, 9.0f, labelW + 5.0f + timeW + 12.0f, 28.0f);
        if (hovered(r)) ui.fill(r, kHover, 3.0f);
        ui.text(Rect(x, 10, labelW + 4.0f, 26), label, kFaint, 8.5f, false, Align::Leading, false, false,
                Align::Center, nullptr, 700);
        ui.text(Rect(x + labelW + 5.0f, 10, timeW + 8.0f, 26), clockText, kAmberHi, 12.5f, false, Align::Leading,
                true, false, Align::Center, nullptr, 700);
        hit(r, "time:toggle");
        x = x + labelW + 5.0f + timeW + 9.0f;
    }

    // 4. station select (web #airport-dropdown, #2b3a4a border, amber arrow)
    {
        const float sw = narrow ? 74.0f : 82.0f;
        Rect st(x, 10, sw, 26);
        const bool stHover = hovered(st);
        ui.fill(st, stHover || airportMenu ? kHover : kCtl, 3.0f);
        ui.stroke(st, airportMenu ? kAmber : (stHover ? kAmber.withAlpha(0.55f) : kStrong), 1.0f, 3.0f);
        ui.text(Rect(st.x + 9, st.y, st.w - 26, st.h), utf8ToWide(airport), kInk, 11.0f, false,
                Align::Leading, false, false, Align::Center, nullptr, 700);
        ui.text(Rect(st.right() - 18, st.y, 12, st.h), L"\u25BE", kAmber, 11.0f, false,
                Align::Center, false, false, Align::Center);
        hit(st, "airport:menu");
        x += sw + 5.0f;
    }

    // 5. AIRPORT (web #top-posture; visible again at 1280 after the CSS fix)
    if (!tight) chip("AIRPORT", "open:airport-overview", page == 24 && split, false);

    // 6. GROUND
    chip("GROUND", "nav:page:22", page == 22, false);

    // 7. search + FIND (one box, FIND as the suffix button inside it)
    {
        const float searchW = tight ? 70.0f : (narrow ? 92.0f : 127.0f);
        const float findW = 44.0f;
        Rect sb(x, 10, searchW + findW, 26);
        ui.fill(sb, searchFocus ? kHover : kCtl, 3.0f);
        ui.stroke(sb, searchFocus ? kAmber : kStrong, 1.0f, 3.0f);
        ui.line(sb.right() - findW, 13, sb.right() - findW, 33, kLine, 1.0f);
        const float textW = searchW - 16.0f;
        const std::wstring shown = search.empty() ? std::wstring(L"Search")
                                                  : ui.ellipsis(utf8ToWide(search), textW, 10.5f, false, false);
        ui.text(Rect(sb.x + 8, sb.y, textW + 4.0f, sb.h), shown, search.empty() ? kFaint : kInk, 10.5f,
                false, Align::Leading, false, false, Align::Center, nullptr, 500);
        hit(Rect(sb.x, sb.y, searchW, sb.h), "field:radar");
        Rect findR(sb.right() - findW, sb.y, findW, sb.h);
        if (hovered(findR)) ui.fill({findR.x + 1, findR.y + 1, findR.w - 2, findR.h - 2}, kHover, 2.5f);
        ui.text(findR, L"FIND", kText, 9.5f, false, Align::Center, false, false, Align::Center, nullptr, 600);
        hit(findR, "find:callsign");
        x += searchW + findW + 5.0f;
    }

    // 8. wind readout (web #top-info-cont)
    if (!tight) {
        int windDir = 0, windSpd = 0;
        bool windOk = false;
        if (const AirportPoint* field = findAirport(airport)) {
            float bestGround = 1e9f, bestAny = 1e9f;
            for (const auto& ac : snap->aircraft) {
                if (ac.wind.empty()) continue;
                const size_t slash = ac.wind.find('/');
                if (slash == std::string::npos) continue;
                int dir = 0, spd = 0;
                try { dir = std::stoi(ac.wind.substr(0, slash)); spd = std::stoi(ac.wind.substr(slash + 1)); } catch (...) { continue; }
                const float wx = (float)(ac.x - field->x), wy = (float)(ac.y - field->y);
                const float distance = std::sqrt(wx * wx + wy * wy) / 33.0714286f;
                if (ac.ground && distance <= 2.0f && distance < bestGround) { bestGround = distance; windDir = dir; windSpd = spd; windOk = true; }
                if (distance <= 8.0f && distance < bestAny) { bestAny = distance; windDir = dir; windSpd = spd; windOk = true; }
            }
        }
        const float windW = narrow ? 78.0f : 86.0f;
        Rect wind(x, 10, windW, 26);
        ui.fill(wind, kCtl, 3.0f);
        ui.stroke(wind, kLine, 1.0f, 3.0f);
        wchar_t windText[24];
        if (windOk) swprintf(windText, 24, L"W: %03d/%02d", windDir, windSpd);
        else wcscpy(windText, L"W: No Data");
        ui.text(Rect(wind.x + 9, wind.y, wind.w - 12, wind.h), windText, kDim, narrow ? 9.0f : 9.5f, false,
                Align::Leading, true, false, Align::Center, nullptr, 600);
        x += windW + 5.0f;
    }

    // 9. TOOLS: opens the full tool set under the bar (web #top-more)
    chip(toolsOpen ? "TOOLS \u25B4" : "TOOLS \u25BE", "nav:tools", toolsOpen, true);

    // Right cluster, right to left: window buttons · account · SETTINGS · LIVE.
    Rect fullscreenBtn(W - 184, 2, 46, 42);
    Rect minimize(W - 138, 2, 46, 42);
    Rect maximize(W - 92, 2, 46, 42);
    Rect close(W - 46, 2, 46, 42);
    float right = W - 190.0f;

    if (snap->signedIn) {
        // 12. account (compact: 40 px avatar-only below 1400 px)
        const bool compactUser = W < 1400.0f;
        const float userW = compactUser ? 40.0f : 120.0f;
        Rect userBox(right - userW, 10, userW, 26);
        bool hover = hovered(userBox);
        ui.fill(userBox, hover ? kHover : kCtl, 3.0f);
        ui.stroke(userBox, hover ? kStrong : kLine, 1.0f, 3.0f);
        std::string initials = snap->user.displayName();
        std::wstring initial = utf8ToWide(initials.empty() ? "A" : initials.substr(0, 1));
        const float avatarX = compactUser ? userBox.cx() : userBox.x + 15;
        ui.circle(avatarX, userBox.cy(), 8.5f, Color(0.086f, 0.141f, 0.227f, 1.0f));
        ui.circle(avatarX, userBox.cy(), 8.5f, kAmber.withAlpha(0.45f), false, 1.0f);
        ui.text(Rect(avatarX - 9, userBox.cy() - 8, 18, 16), initial, kAmberHi, 9.5f, false,
                Align::Center, false, false, Align::Center, nullptr, 700);
        if (!compactUser) {
            const std::wstring displayName = ui.ellipsis(utf8ToWide(snap->user.displayName()), userBox.w - 34, 10.5f, false, false);
            ui.text(Rect(userBox.x + 28, userBox.y, userBox.w - 32, userBox.h), displayName,
                    kInk, 10.5f, false, Align::Leading, false, false, Align::Center, nullptr, 600);
        }
        hit(userBox, "nav:account");
        right -= userW + 5.0f;

        // 11. SETTINGS
        {
            const std::string label = "SETTINGS";
            const float setW = ui.textWidth(utf8ToWide(label), 9.5f, false, false, nullptr, 600) + 20.0f;
            Rect appSettings(right - setW, 10, setW, 26);
            const bool gearHover = hovered(appSettings);
            ui.fill(appSettings, gearHover ? kHover : kCtl, 3.0f);
            ui.stroke(appSettings, gearHover ? kStrong : kLine, 1.0f, 3.0f);
            ui.text(appSettings, utf8ToWide(label), gearHover ? kInk : kText, 9.5f, false, Align::Center,
                    false, false, Align::Center, nullptr, 600);
            hit(appSettings, "settings:open");
            right -= setW + 5.0f;
        }
    } else {
        Rect signin(right - 68, 10, 68, 26);
        const bool hov = hovered(signin);
        ui.fill(signin, kAmber.withAlpha(hov ? 0.24f : 0.16f), 3.0f);
        ui.stroke(signin, kAmber, 1.0f, 3.0f);
        ui.text(signin, L"SIGN IN", kAmberHi, 9.5f, false, Align::Center, false, false, Align::Center, nullptr, 600);
        hit(signin, "signin");
        right -= 73.0f;
    }

    // 10. LIVE / STALE / CONNECTING pill (web #atasoft-status, 3 px radius)
    {
        const long long now = (long long)std::chrono::duration_cast<std::chrono::seconds>(
                                  std::chrono::system_clock::now().time_since_epoch()).count();
        const bool live = snap->dataAt > 0 && ageSeconds(now, snap->dataAt) <= 15;
        const bool feedError = !live && snap->signedIn && !snap->feedError.empty();
        const std::wstring liveLabel = snap->status.maintenance ? L"MAINT"
            : snap->status.overloaded ? L"OVERLOAD" : live ? L"LIVE" : feedError ? L"ERROR"
            : (snap->dataAt > 0 ? L"STALE" : L"CONNECTING");
        const Color liveColor = snap->status.maintenance ? kAmber
            : snap->status.overloaded ? palette::DANGER : live ? kGreen : feedError ? palette::DANGER : palette::WARNING;
        const float statusW = narrow ? 84.0f : 90.0f;
        Rect status(right - statusW, 10, statusW, 26);
        ui.fill(status, kCtl, 3.0f);
        ui.stroke(status, kLine, 1.0f, 3.0f);
        if (live) {
            float pulse = 0.30f + 0.40f * (float)((GetTickCount64() % 1600) / 1600.0);
            ui.circle(status.x + 13, status.cy(), 6.0f, liveColor.withAlpha(pulse * 0.45f), false, 1.1f);
        }
        ui.circle(status.x + 13, status.cy(), 3.0f, liveColor);
        ui.text(Rect(status.x + 21, status.y, status.w - 23, status.h), liveLabel, liveColor, 9.0f, false,
                Align::Leading, false, false, Align::Center, nullptr, 700);
        hit(status, "nav:page:5");
        right -= statusW + 5.0f;
    }

    // window controls (platform-only trailing items, unchanged hit ids)
    for (auto [rect, id] : {std::tuple{fullscreenBtn, std::string("window:fullscreen")},
                            std::tuple{minimize, std::string("window:min")},
                            std::tuple{maximize, std::string("window:max")},
                            std::tuple{close, std::string("window:close")}}) {
        bool hover = hovered(rect);
        Rect plate{rect.x + 5, rect.y + 6, rect.w - 10, rect.h - 10};
        if (hover || (id == "window:fullscreen" && fullscreen)) {
            ui.fill(plate, id == "window:close" ? palette::DANGER.withAlpha(0.88f) : kHover, 3.0f);
            if (id == "window:close") ui.stroke(plate, palette::DANGER, 1.0f, 3.0f);
            if (id == "window:fullscreen" && fullscreen) ui.stroke(plate, kAmber.withAlpha(0.6f), 1.0f, 3.0f);
        }
        const Color ink = hover ? kInk : (id == "window:fullscreen" && fullscreen ? kAmber : kDim);
        const float cx = rect.cx(), cyy = rect.cy();
        if (id == "window:min") {
            ui.line(cx - 5, cyy, cx + 5, cyy, ink, 1.6f);
        } else if (id == "window:max") {
            ui.stroke({cx - 5, cyy - 5, 10, 10}, ink, 1.6f, 1.0f);
        } else if (id == "window:fullscreen") {
            // Four corner brackets: enter/leave fullscreen (same as F11).
            const float a = 5.0f, b = 2.4f;
            ui.line(cx - a, cyy - a, cx - a + b, cyy - a, ink, 1.6f);
            ui.line(cx - a, cyy - a, cx - a, cyy - a + b, ink, 1.6f);
            ui.line(cx + a, cyy - a, cx + a - b, cyy - a, ink, 1.6f);
            ui.line(cx + a, cyy - a, cx + a, cyy - a + b, ink, 1.6f);
            ui.line(cx - a, cyy + a, cx - a + b, cyy + a, ink, 1.6f);
            ui.line(cx - a, cyy + a, cx - a, cyy + a - b, ink, 1.6f);
            ui.line(cx + a, cyy + a, cx + a - b, cyy + a, ink, 1.6f);
            ui.line(cx + a, cyy + a, cx + a, cyy + a - b, ink, 1.6f);
        } else {
            ui.line(cx - 5, cyy - 5, cx + 5, cyy + 5, ink, 1.6f);
            ui.line(cx + 5, cyy - 5, cx - 5, cyy + 5, ink, 1.6f);
        }
        hit(rect, id);
    }
}

void App::drawToolsSheet() {
    if (!toolsOpen) return;
    // Click-away backdrop: a press outside the sheet closes it. Drawn first so
    // the sheet's own hits (added later) win the reverse hit walk.
    hit(Rect(0, 46, (float)ui.width(), (float)ui.height() - 46), "tools:close");
    Rect panel(0, 46, (float)ui.width(), 74);
    ui.fill(panel, palette::TOOLBAR, 0.0f);
    ui.line(0, 46.5f, (float)ui.width(), 46.5f, palette::BORDER, 1.0f);
    drawNav(48.0f);
    drawScopeBar(82.0f);
    ui.line(0, 120.5f, (float)ui.width(), 120.5f, palette::BORDER_STRONG, 1.0f);
    ui.fill({0, 121, (float)ui.width(), 3}, palette::BG.withAlpha(0.55f));
}

void App::drawNav(float y0) {
    // Turn 25: the tab row is no longer persistent chrome; TOOLS opens it in
    // the dropdown sheet at y0 (46 + 2 px under the command bar).
    Rect nav(0, y0, (float)ui.width(), 34);
    ui.gradient(nav, palette::TOOLBAR, palette::PANEL_SOFT.withAlpha(0.94f));
    ui.line(0, y0 + 0.5f, (float)ui.width(), y0 + 0.5f, palette::TEXT_COLOR.withAlpha(0.045f), 1.0f);
    ui.line(0, y0 + 33.5f, (float)ui.width(), y0 + 33.5f, palette::BORDER, 1.0f);

    struct NavTabSpec { std::string label; bool active; std::string id; };
    std::vector<NavTabSpec> navTabs;
    navTabs.push_back({"RADAR", !split && !pageOnly, "nav:radar"});
    for (int i = 0; i <= 10; ++i) {
        // SETTINGS is the docked overlay opened by the website's bottom-right
        // gear, not a workspace page, so it has no nav tab.
        if (i == 9) continue;
        std::string label = navLabel(i);
        if (i == 6 && tutorialProgress != 0) {
            int done = 0;
            for (int bit = 0; bit < 6; ++bit) {
                if ((tutorialProgress & (1 << bit)) != 0) ++done;
            }
            label += " " + std::to_string(done) + "/6";
        }
        navTabs.push_back({label, !pageOnly && split && page == i, "nav:page:" + std::to_string(i)});
    }
    // ATC24Browser is a workspace page, not a website section: it gets its own
    // tab after CHAT so SPLIT -> BROWSER is a single click.
    navTabs.push_back({"BROWSER", !pageOnly && split && page == 15, "nav:page:15"});
    navTabs.push_back({"TOOLS", !pageOnly && split && page == 16, "nav:page:16"});
    // Native parity surfaces. They sit after TOOLS so the website order above
    // is untouched; the nav scrolls horizontally only on very narrow windows.
    navTabs.push_back({"OPS", !pageOnly && split && page == 17, "nav:page:17"});
    navTabs.push_back({"V10.1", !pageOnly && split && page == 25, "nav:page:25"});
    navTabs.push_back({"SHIFT", !pageOnly && split && page == 23, "nav:page:23"});
    navTabs.push_back({"DESK", !pageOnly && split && page == 21, "nav:page:21"});
    navTabs.push_back({"GROUND", !pageOnly && split && page == 22, "nav:page:22"});
    navTabs.push_back({"PILOT", !pageOnly && split && page == 18, "nav:page:18"});
    navTabs.push_back({"SOUNDS", !pageOnly && split && page == 19, "nav:page:19"});
    float tabPad = 16.0f;
    const float tabAvail = (float)ui.width() - 246.0f - 12.0f - 6.0f;
    float tabTotal = 0.0f;
    for (const auto& item : navTabs) tabTotal += ui.textWidth(utf8ToWide(item.label), 11.0f, true, false) + tabPad + 1.0f;
    if (tabTotal > tabAvail) {
        const float need = tabTotal - tabAvail;
        const float shrink = (float)((int)(need / (float)navTabs.size()) + 1);
        tabPad = std::max(3.0f, tabPad - shrink);
    }
    float x = 12;
    for (const auto& item : navTabs) {
        const std::string& label = item.label;
        const bool active = item.active;
        float width = ui.textWidth(utf8ToWide(label), 11.0f, true, false) + tabPad;
        Rect rect(x, y0, width, 34);
        const bool hover = hovered(rect);
        // Web .menu-button.is-active: accent wash + ring, white label, plus a
        // 2 px accent underline that marks the current deck like a tab.
        if (active) {
            ui.gradient({rect.x + 3, rect.y + 3, rect.w - 6, rect.h - 7},
                        palette::ACCENT.withAlpha(0.24f), palette::ACCENT.withAlpha(0.10f), 5.0f);
            ui.stroke({rect.x + 3, rect.y + 3, rect.w - 6, rect.h - 7}, palette::ACCENT.withAlpha(0.48f), 1.0f, 5.0f);
            ui.fill({rect.x + 9, rect.y + rect.h - 4, rect.w - 18, 2}, palette::ACCENT, 1.0f);
        } else if (hover) {
            // Item 7a: hover used to draw the same accent ring and underline
            // as the active tab. A pointer resting on GROUND then made GROUND
            // look selected while the right pane showed another page (the
            // 22:35 AIRPORT OVERVIEW frame). Hover is now a quiet background
            // tint only; the ring and underline mean "active" and nothing else.
            ui.fill({rect.x + 3, rect.y + 3, rect.w - 6, rect.h - 7}, palette::PANEL_ALT.withAlpha(0.70f), 5.0f);
        }
        ui.text(rect, utf8ToWide(label), (active || hover) ? palette::TEXT_COLOR : palette::DIM,
                11.0f, true, Align::Center, false, false, Align::Center, palette::uiFont());
        hit(rect, item.id);
        x += width + 1;
    }

    // The website's display control has three states: the scope alone, the
    // scope with a page beside it, and the page alone (radar closed).
    Rect modes((float)ui.width() - 246, y0 + 4, 232, 26);
    ui.gradient(modes, palette::DEEP.withAlpha(0.92f), palette::PANEL_SOFT, 5.0f);
    ui.stroke(modes, palette::BORDER, 1.0f, 5.0f);
    struct Mode { const wchar_t* label; std::string id; bool active; };
    const Mode modeList[] = {
        {L"RADAR", "nav:mode:radar", !split && !pageOnly},
        {L"SPLIT", "nav:mode:split", split && !pageOnly},
        {L"PAGE", "nav:mode:page", pageOnly},
    };
    float mx = modes.x + 3;
    for (const auto& mode : modeList) {
        float mw = (modes.w - 6) / 3.0f;
        Rect cell(mx, modes.y + 2, mw - 2, modes.h - 4);
        if (mode.active) {
            ui.gradient(cell, palette::ACCENT.withAlpha(0.30f), palette::ACCENT.withAlpha(0.12f), 4.0f);
            ui.stroke(cell, palette::ACCENT.withAlpha(0.55f), 1.0f, 4.0f);
        } else if (hovered(cell)) {
            ui.fill(cell, palette::PANEL_ALT, 4.0f);
            ui.stroke(cell, palette::BORDER_STRONG, 1.0f, 4.0f);
        }
        ui.text(cell, mode.label, mode.active ? palette::TEXT_COLOR : palette::DIM, 11.0f, true,
                Align::Center, false, false, Align::Center, palette::uiFont());
        hit(cell, mode.id);
        mx += mw;
    }
}

void App::drawScopeBar(float y0) {
    auto snap = snapshot();
    // Turn 25: the scope strip lives in the TOOLS dropdown sheet at y0.
    Rect bar(0, y0, (float)ui.width(), 38);
    ui.gradient(bar, palette::PANEL_SOFT, palette::PANEL.withAlpha(0.96f));
    ui.fill({0, y0 + 37, (float)ui.width(), 1}, palette::BG.withAlpha(0.55f));
    ui.line(0, y0 + 37.5f, (float)ui.width(), y0 + 37.5f, palette::BORDER, 1.0f);
    ui.clip(bar);

    // The full labels need ~1.5 k px once the fixed station/wind/ATIS
    // readouts are counted. Below that the compact labels fit without the
    // search box or the right-hand readouts ever colliding.
    const bool compact = ui.width() < 1520;
    const float h = 30.0f;
    const float y = bar.y + 4.0f;
    float x = 12.0f;
    auto chip = [&](const std::string& label, const std::string& id, bool active, float width = 0.0f) {
        if (width <= 0) width = ui.textWidth(utf8ToWide(label), 11.0f, true, true) + (compact ? 8 : 12);
        Rect rect(x, y, width, h);
        const bool hover = hovered(rect);
        if (active) {
            ui.gradient(rect, palette::ACCENT.withAlpha(0.28f), palette::ACCENT.withAlpha(0.12f), 5.0f);
            ui.stroke(rect, palette::ACCENT.withAlpha(0.60f), 1.0f, 5.0f);
            ui.fill({rect.x + 6, rect.bottom() - 3, rect.w - 12, 2}, palette::ACCENT, 1.0f);
        } else if (hover) {
            ui.fill(rect, palette::PANEL_ALT, 5.0f);
            ui.stroke(rect, palette::BORDER_STRONG, 1.0f, 5.0f);
        } else {
            // Resting chips get a faint plate so the strip reads as controls,
            // not floating text, without adding visual weight.
            ui.fill(rect, palette::CONTROL.withAlpha(0.42f), 5.0f);
            ui.stroke(rect, palette::BORDER.withAlpha(0.55f), 1.0f, 5.0f);
        }
        ui.text(rect, utf8ToWide(label), active ? palette::TEXT_COLOR : palette::DIM, 11.0f, true,
                Align::Center, true, false, Align::Center);
        hit(rect, id);
        x += width + 4.0f;
    };

    // Clock: LOCAL / UTC, exactly the website's time button.
    SYSTEMTIME local{}; GetLocalTime(&local);
    SYSTEMTIME utc{}; GetSystemTime(&utc);
    wchar_t clockText[24];
    if (utcClock) swprintf(clockText, 24, L"%02u:%02u:%02uZ", utc.wHour, utc.wMinute, utc.wSecond);
    else swprintf(clockText, 24, L"%02u:%02u:%02u", local.wHour, local.wMinute, local.wSecond);
    chip(utcClock ? "UTC" : "LOCAL", "time:toggle", false);
    ui.text(Rect(x - 2, y, 86, h), clockText, palette::TEXT_COLOR, 13.0f, false,
            Align::Leading, true, false, Align::Center);
    x += 88.0f;

    chip(compact ? "GND A/C" : "GROUND AIRCRAFT", "ground:toggle", showGroundAircraft);

    // Station select. The website's label is part of the menu; the scope no
    // longer draws a floating airport/range chip of its own.
    if (!compact) {
        ui.text(Rect(x, y, 104, h), L"STATION SELECT", palette::FAINT, 11.0f, true,
                Align::Leading, true, false, Align::Center);
        x += 106;
    }
    const float stationWidth = compact ? 72.0f : 104.0f;
    Rect station(x, y, stationWidth, h);
    const bool stationHover = hovered(station);
    ui.gradient(station, airportMenu ? palette::ACCENT.withAlpha(0.26f) : (stationHover ? palette::PANEL_ALT : palette::CONTROL),
                airportMenu ? palette::ACCENT.withAlpha(0.08f) : palette::DEEP.withAlpha(0.72f), 5.0f);
    ui.stroke(station, airportMenu || stationHover ? palette::ACCENT.withAlpha(0.72f) : palette::BORDER, 1.0f, 5.0f);
    if (airportMenu) ui.fill({station.x + 1, station.y + 4, 2, station.h - 8}, palette::ACCENT, 1.0f);
    ui.text(Rect(station.x + 8, station.y, station.w - 24, station.h), utf8ToWide(airport),
            palette::TEXT_COLOR, 13.0f, true, Align::Leading, true, false, Align::Center);
    ui.text(Rect(station.right() - 18, station.y, 12, station.h), L"▾", palette::ACCENT, 11.0f, false,
            Align::Center, false, false, Align::Center);
    hit(station, "airport:menu");
    x += stationWidth + 4;

    chip("GROUND", "nav:page:2", false);
    chip("APP Sel", "nav:page:2", false);
    chip(compact ? "ALL" : "ALL APT", "apts:toggle", showAllAirports);
    chip(compact ? "ATC" : "ONLINE ATCS", "nav:page:13", false);
    chip("ATIS", "nav:page:0", page == 0);
    chip(compact ? "STRIPS" : "ARR / DEP", "nav:page:1", page == 1);
    chip(compact ? "TRACKED" : "TRACKED", "nav:page:12", false);
    chip("REPLAY", "nav:page:4", false);
    chip("FPL", "nav:page:3", false);
    chip(compact ? "ART" : "SKY ART", "open:skyart", false);
    chip("CENTRE", "nav:page:11", centreMode);
    chip("HDG", "hdg:toggle", hdgTool);

    Rect searchBox(x, y, compact ? 118.0f : 168.0f, h);
    ui.gradient(searchBox, palette::FIELD, palette::DEEP.withAlpha(0.82f), 5.0f);
    ui.stroke(searchBox, searchFocus ? palette::ACCENT : palette::BORDER, searchFocus ? 1.4f : 1.0f, 5.0f);
    if (searchFocus) ui.stroke(searchBox.inset(1.0f), palette::ACCENT.withAlpha(0.30f), 1.0f, 4.0f);
    ui.text(Rect(searchBox.x + 8, searchBox.y, searchBox.w - 16, searchBox.h),
            search.empty() ? (compact ? L"Search" : L"Search callsign, type, airport") : utf8ToWide(search),
            search.empty() ? palette::FAINT : palette::TEXT_COLOR, 11.0f, false,
            Align::Leading, true, false, Align::Center);
    hit(searchBox, "field:radar");
    x += searchBox.w + 4;
    chip("FIND", "find:callsign", false, 48);
    // Turn 25: VOL lives in the tool sheet (the single bar has the web order).
    chip(soundMuted ? "MUTE" : "VOL", "alerts:mute", soundMuted);

    // Right-hand station readouts: the selected ATIS letter, wind and the
    // same LIVE / STALE pill the website shows.
    long long now = (long long)std::chrono::duration_cast<std::chrono::seconds>(
                        std::chrono::system_clock::now().time_since_epoch()).count();
    const bool live = snap->dataAt > 0 && ageSeconds(now, snap->dataAt) <= 15;
    const bool feedError = !live && snap->signedIn && !snap->feedError.empty();
    const std::wstring liveLabel = snap->status.maintenance ? L"MAINT"
        : snap->status.overloaded ? L"OVERLOAD" : live ? L"LIVE" : feedError ? L"ERROR"
        : (snap->dataAt > 0 ? L"STALE" : L"CONNECTING");
    const Color liveColor = snap->status.maintenance ? palette::ACCENT
        : snap->status.overloaded ? palette::DANGER : live ? palette::SUCCESS : feedError ? palette::DANGER : palette::WARNING;
    float right = (float)ui.width() - 10;
    Rect status(right - 82, y, 82, h);
    ui.gradient(status, palette::CONTROL, palette::DEEP.withAlpha(0.86f), 13.0f);
    ui.stroke(status, liveColor.withAlpha(0.34f), 1.0f, 13.0f);
    if (live) {
        float statusPulse = 0.30f + 0.40f * (float)((GetTickCount64() % 1600) / 1600.0);
        ui.circle(status.x + 13, status.cy(), 6.0f, liveColor.withAlpha(statusPulse * 0.45f), false, 1.1f);
    }
    ui.circle(status.x + 13, status.cy(), 3.2f, liveColor);
    ui.text(Rect(status.x + 22, status.y, status.w - 26, status.h), liveLabel, liveColor, 11.0f, true,
            Align::Leading, true, false, Align::Center);
    hit(status, "nav:page:5");
    right -= 86;

    // The right-hand readouts only draw when they fit beside the chip strip.
    // At 1100 px the chips end around x=1005, so the pill is the only readout
    // that can stay; showing ATIS/wind there used to paint over FIND.
    auto placeReadout = [&](float width, const std::function<void(Rect)>& paint) {
        if (right - width < x + 6.0f) return;
        Rect slot(right - width, y, width, h);
        paint(slot);
        right -= width + 4.0f;
    };

    std::string letter;
    for (const auto& report : snap->atis) {
        if (report.airport == airport) { letter = report.letter; break; }
    }
    placeReadout(62, [&](Rect atis) {
        const bool atisHover = hovered(atis);
        ui.fill(atis, atisHover ? palette::PANEL_ALT : palette::CONTROL, 5.0f);
        ui.stroke(atis, atisHover ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 5.0f);
        ui.text(Rect(atis.x + 7, atis.y, 34, atis.h), L"ATIS", palette::DIM, 11.0f, true,
                Align::Leading, true, false, Align::Center);
        ui.text(Rect(atis.x + 33, atis.y, 24, atis.h), utf8ToWide(letter.empty() ? "—" : letter),
                palette::ACCENT, 11.0f, true, Align::Center, true, false, Align::Center);
        hit(atis, "nav:page:0");
    });

    // Wind, computed exactly like the scope's own airportWind helper: a ground
    // report within 2 NM wins over any aircraft within 8 NM.
    int windDir = 0, windSpd = 0;
    bool windOk = false;
    if (const AirportPoint* field = findAirport(airport)) {
        float bestGround = 1e9f, bestAny = 1e9f;
        for (const auto& ac : snap->aircraft) {
            if (ac.wind.empty()) continue;
            const size_t slash = ac.wind.find('/');
            if (slash == std::string::npos) continue;
            int dir = 0, spd = 0;
            try { dir = std::stoi(ac.wind.substr(0, slash)); spd = std::stoi(ac.wind.substr(slash + 1)); } catch (...) { continue; }
            const float wx = (float)(ac.x - field->x), wy = (float)(ac.y - field->y);
            const float distance = std::sqrt(wx * wx + wy * wy) / 33.0714286f;
            if (ac.ground && distance <= 2.0f && distance < bestGround) { bestGround = distance; windDir = dir; windSpd = spd; windOk = true; }
            if (distance <= 8.0f && distance < bestAny) { bestAny = distance; windDir = dir; windSpd = spd; windOk = true; }
        }
    }
    placeReadout(92, [&](Rect wind) {
        ui.fill(wind, palette::CONTROL.withAlpha(0.7f), 5.0f);
        ui.stroke(wind, palette::BORDER, 1.0f, 5.0f);
        wchar_t windText[24];
        if (windOk) swprintf(windText, 24, L"W: %03d/%02d", windDir, windSpd);
        else wcscpy(windText, L"W: No Data");
        ui.text(wind, windText, palette::DIM, 11.0f, false, Align::Center, true, false, Align::Center);
    });

    ui.clipPop();
}

void App::drawAirportMenu(Rect rect) {
    if (!airportMenu) return;
    // Click-away layer first, so the list below it wins the reverse hit walk.
    hit(rect, "airport:menu:close");
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    const int columns = 2;
    const float itemW = 218.0f;
    const float itemH = 26.0f;
    const int rows = (int)((count + columns - 1) / columns);
    Rect panel(12, 52, itemW * columns + 16, rows * itemH + 42);
    ui.fill(panel, palette::CARD.withAlpha(0.98f), 9.0f);
    ui.stroke(panel, palette::BORDER_STRONG, 1.0f, 9.0f);
    ui.text(Rect(panel.x + 12, panel.y + 8, panel.w - 24, 18), L"STATION SELECT", palette::ACCENT, 8.5f, true,
            Align::Leading, true);
    for (size_t i = 0; i < count; ++i) {
        const int col = (int)(i % columns);
        const int row = (int)(i / columns);
        Rect item(panel.x + 8 + col * itemW, panel.y + 32 + row * itemH, itemW - 4, itemH - 2);
        const bool active = airport == airports[i].code;
        if (active) ui.fill(item, palette::ACCENT.withAlpha(0.16f), 4.0f);
        else if (hovered(item)) ui.fill(item, palette::PANEL_ALT, 4.0f);
        ui.text(Rect(item.x + 8, item.y, 52, item.h), utf8ToWide(airports[i].code),
                active ? palette::ACCENT : palette::TEXT_COLOR, 9.5f, true, Align::Leading, true, false, Align::Center);
        ui.text(Rect(item.x + 64, item.y, item.w - 70, item.h), utf8ToWide(airports[i].name),
                active ? palette::TEXT_COLOR : palette::DIM, 8.6f, false, Align::Leading, false, false, Align::Center);
        hit(item, "airport:" + std::string(airports[i].code));
    }
}

void App::drawToasts() {
    toastBlock_ = {};
    if (toasts.empty()) return;
    const int toastMode = surfaceMode(4);
    const bool toastShadow = toastMode == 1 || toastMode == 4;
    const float width = std::min(320.0f, (float)ui.width() * 0.42f);
    const float gap = 8.0f;
    const float padY = 8.8f;      // .55rem
    const float textX = 12.0f;    // .7rem left padding + border
    const float textW = std::max(1.0f, width - textX - 34.0f);
    const float titleSize = 13.0f;
    const float bodySize = 11.0f;
    // .scope-toasts sits right under the 46 px command bar (turn 25).
    const float safeTop = 48.0f;
    const float bottomInset = 48.0f;

    struct SizedToast { const ToastCard* card; float titleH; float bodyH; float height; };
    std::vector<SizedToast> ordered;
    ordered.reserve(toasts.size());
    float stackH = 0.0f;
    for (auto it = toasts.rbegin(); it != toasts.rend(); ++it) {
        const std::wstring title = utf8ToWide(it->title);
        const std::wstring body = utf8ToWide(it->text);
        const float titleH = std::max(13.0f, ui.textHeight(title, textW, titleSize, true, false, true));
        const float bodyH = body.empty() ? 0.0f : ui.textHeight(body, textW, bodySize, false, false, true);
        // CSS: padding .55rem top/bottom, line-height 1.25, no fixed height.
        const float height = std::max(46.0f, padY * 2.0f + titleH + (bodyH > 0 ? 2.0f + bodyH : 0.0f));
        ordered.push_back({&*it, titleH, bodyH, height});
        stackH += height + gap;
    }
    if (stackH > 0) stackH -= gap;

    auto overlaps = [](const Rect& a, const Rect& b) {
        const float margin = 8.0f;
        return a.x < b.right() + margin && b.x - margin < a.right() &&
               a.y < b.bottom() + margin && b.y - margin < a.bottom();
    };
    std::vector<Rect> blockers;
    if (aircraftPanelRect.valid()) blockers.push_back(aircraftPanelRect);
    if (settingsOpen && settingsPanelRect.valid()) blockers.push_back(settingsPanelRect);
    if (chatOpen && chatPanelRect.valid()) blockers.push_back(chatPanelRect);
    if (notepadOpen && notepadRect.valid()) blockers.push_back(notepadRect);
    if (split) blockers.push_back({(float)ui.width() * splitRatio, 70.0f,
                                   (float)ui.width() * (1.0f - splitRatio), (float)ui.height() - 70.0f});

    struct Spot { float x; float y; bool top; };
    const Spot spots[] = {
        {(float)ui.width() - width - 16.0f, safeTop, true},
        {16.0f, safeTop, true},
        {16.0f, (float)ui.height() - bottomInset - stackH, false},
    };
    Spot spot = spots[0];
    bool free = false;
    for (const auto& candidate : spots) {
        if (candidate.y < 80.0f || candidate.y + stackH > ui.height() - 8.0f) continue;
        const Rect box(candidate.x, candidate.y, width, stackH);
        bool blocked = false;
        for (const auto& blocker : blockers) {
            if (overlaps(box, blocker)) { blocked = true; break; }
        }
        if (!blocked) { spot = candidate; free = true; break; }
    }
    // Every corner is taken (aircraft panel plus an open side page on a narrow
    // window). The website raises the stack above the panels rather than hiding
    // it; we keep top-right and draw last, which is the same result.
    if (!free) spot = spots[0];

    toastBlock_ = Rect(spot.x, spot.y, width, stackH);
    float y = spot.y;
    for (auto it = ordered.begin(); it != ordered.end(); ++it) {
        const ToastCard& card = *it->card;
        Rect box(spot.x, y, width, it->height);
        y += it->height + gap;
        const Color tone = card.tone == 3 ? palette::DANGER : card.tone == 2 ? palette::WARNING
                         : card.tone == 1 ? palette::SUCCESS : palette::CYAN;
        ui.fill(box, palette::CARD, 8.0f);
        ui.stroke(box, card.tone == 3 ? tone.withAlpha(0.55f) : palette::BORDER, 1.0f, 8.0f);
        // .scope-toast has border-left-width: 4px; the card is neutral, only
        // that edge carries the tone.
        ui.fill({box.x, box.y, 4, box.h}, tone, 1.0f);
        const Rect titleRect(box.x + textX, box.y + padY - 1.0f, textW, it->titleH);
        const Rect bodyRect(box.x + textX, titleRect.bottom() + 2.0f, textW, it->bodyH);
        if (toastShadow) {
            ui.text({titleRect.x, titleRect.y + 1, titleRect.w, titleRect.h}, utf8ToWide(card.title),
                    Color(0, 0, 0, 0.90f), titleSize, true, Align::Leading, false, true);
            ui.text({bodyRect.x, bodyRect.y + 1, bodyRect.w, bodyRect.h}, utf8ToWide(card.text),
                    Color(0, 0, 0, 0.90f), bodySize, false, Align::Leading, false, true);
        }
        // Item 5: notification detail lines are pure white and fully opaque,
        // matching the website's #ffffff toast detail text. Only the urgent
        // siren variant tints its title red.
        const Color toastInk(1.0f, 1.0f, 1.0f, 1.0f);
        ui.text(titleRect, utf8ToWide(card.title),
                card.tone == 3 ? tone : toastInk, titleSize, true, Align::Leading, false, true);
        ui.text(bodyRect, utf8ToWide(card.text), toastInk,
                bodySize, false, Align::Leading, false, true);
        Rect close(box.right() - 28, box.y + 5, 22, 22);
        const bool closeHover = hovered(close);
        if (closeHover) ui.fill(close, palette::HOVER, 4.0f);
        ui.text(close, L"×", closeHover ? palette::TEXT_COLOR : palette::DIM, 13.0f, false,
                Align::Center, false, false, Align::Center);
        // Each card closes itself, not whichever card happens to be first in
        // the queue. The index walks from the newest card backwards.
        const size_t toastIndex = toasts.size() - 1 - (size_t)(it - ordered.begin());
        hit(close, "toast:close:" + std::to_string((int)toastIndex));
    }
}

void App::drawTrafficCards() {
    const DWORD now = GetTickCount();
    trafficCards.erase(std::remove_if(trafficCards.begin(), trafficCards.end(),
                                      [now](const TrafficCard& card) {
                                          return (DWORD)(now - card.at) > 3000;
                                      }),
                       trafficCards.end());
    if (trafficCards.empty()) return;
    const float width = std::min(320.0f, (float)ui.width() * 0.42f);
    const float padY = 8.8f;
    const float textX = 12.0f;
    const float textW = std::max(1.0f, width - textX - 34.0f);
    const float titleSize = 13.0f;
    const float bodySize = 11.0f;
    // Top-left: the aircraft panel owns the right edge, and this stack is
    // always visible even while that panel is open. When the toast stack had
    // to take that corner too, it keeps the first rows and the traffic cards
    // start below it instead of covering each other.
    float y = 132.0f;
    if (toastBlock_.w > 0 && toastBlock_.x < 16.0f + width) {
        y = std::max(y, toastBlock_.bottom() + 8.0f);
    }
    int drawn = 0;
    for (auto it = trafficCards.rbegin(); it != trafficCards.rend() && drawn < 4; ++it, ++drawn) {
        const TrafficCard& card = *it;
        const std::wstring title = utf8ToWide(card.title);
        const std::wstring body = utf8ToWide(card.detail);
        const float titleH = std::max(13.0f, ui.textHeight(title, textW, titleSize, true, false, true));
        const float bodyH = body.empty() ? 0.0f : ui.textHeight(body, textW, bodySize, false, false, true);
        const float height = std::max(46.0f, padY * 2.0f + titleH + (bodyH > 0 ? 2.0f + bodyH : 0.0f));
        Rect box(16.0f, y, width, height);
        y += height + 8.0f;
        const Color tone = card.critical ? palette::DANGER : palette::WARNING;
        ui.fill(box, palette::CARD, 8.0f);
        ui.stroke(box, card.critical ? tone.withAlpha(0.62f) : palette::BORDER, 1.0f, 8.0f);
        ui.fill({box.x, box.y, 4, box.h}, tone, 1.0f);
        const Rect titleRect(box.x + textX, box.y + padY - 1.0f, textW, titleH);
        const Rect bodyRect(box.x + textX, titleRect.bottom() + 2.0f, textW, bodyH);
        ui.text(titleRect, title, card.critical ? tone : palette::TEXT_COLOR, titleSize,
                true, Align::Leading, false, true);
        ui.text(bodyRect, body, palette::TEXT_COLOR, bodySize, false, Align::Leading, false, true);
        Rect close(box.right() - 28, box.y + 5, 22, 22);
        const bool closeHover = hovered(close);
        if (closeHover) ui.fill(close, palette::HOVER, 4.0f);
        const Color closeInk = closeHover ? palette::TEXT_COLOR : palette::DIM;
        ui.line(close.cx() - 4, close.cy() - 4, close.cx() + 4, close.cy() + 4, closeInk, 1.6f);
        ui.line(close.cx() + 4, close.cy() - 4, close.cx() - 4, close.cy() + 4, closeInk, 1.6f);
        hit(close, "traffic:close:" + card.key);
    }
    if (drawn < (int)trafficCards.size()) {
        ui.text(Rect(16.0f, y, width, 14.0f),
                L"+" + std::to_wstring(trafficCards.size() - (size_t)drawn) + L" more traffic",
                palette::DIM, 11.0f, false, Align::Leading, false, false);
    }
}

void App::drawHandoffPanel(Rect area) {
    if (handoffRows.empty() || pageOnly || !area.valid()) return;
    const float width = std::min(380.0f, std::max(260.0f, area.w - 28.0f));
    const int rows = std::min((int)handoffRows.size(), 8);
    const float headH = 34.0f;
    const float tableH = 20.0f;
    const float rowH = 24.0f;
    const float height = headH + tableH + rows * rowH + 10.0f;
    const Rect box(area.right() - width - 14.0f, area.bottom() - height - 12.0f, width, height);
    ui.fill({box.x - 2, box.y - 2, box.w + 4, box.h + 4}, Color(0.02f, 0.04f, 0.07f, 0.35f), 11.0f);
    ui.fill(box, palette::CARD.withAlpha(0.97f), 9.0f);
    ui.stroke(box, palette::BORDER_STRONG, 1.0f, 9.0f);
    ui.fill({box.x, box.y + 8.0f, 3.0f, box.h - 16.0f}, palette::ACCENT, 1.5f);
    ui.text(Rect(box.x + 14.0f, box.y + 9.0f, box.w - 90.0f, 18.0f), L"HANDOFF PANEL",
            palette::TEXT_COLOR, 10.5f, true, Align::Leading, true);
    Rect clear(box.right() - 60.0f, box.y + 6.0f, 48.0f, 22.0f);
    const bool clearHover = hovered(clear);
    ui.fill(clear, clearHover ? palette::HOVER : palette::CONTROL, 5.0f);
    ui.stroke(clear, palette::BORDER, 1.0f, 5.0f);
    ui.text(clear, L"Clear", clearHover ? palette::TEXT_COLOR : palette::DIM, 9.0f, true,
            Align::Center, true);
    hit(clear, "handoff:clear");
    // Columns mirror the web panel: AIRCRAFT | SECTOR | FROM | TO.
    const float x0 = box.x + 14.0f;
    const float cwAircraft = 108.0f, cwSector = 84.0f, cwFrom = 42.0f;
    const float toX = x0 + cwAircraft + cwSector + cwFrom;
    const float toW = std::max(40.0f, box.right() - 12.0f - toX);
    float y = box.y + headH;
    ui.line(x0, y - 4.0f, box.right() - 12.0f, y - 4.0f, palette::BORDER, 1.0f);
    ui.text(Rect(x0, y, cwAircraft, 14.0f), L"AIRCRAFT", palette::FAINT, 7.8f, true, Align::Leading, true);
    ui.text(Rect(x0 + cwAircraft, y, cwSector, 14.0f), L"SECTOR", palette::FAINT, 7.8f, true, Align::Leading, true);
    ui.text(Rect(x0 + cwAircraft + cwSector, y, cwFrom, 14.0f), L"FROM", palette::FAINT, 7.8f, true, Align::Leading, true);
    ui.text(Rect(toX, y, toW, 14.0f), L"TO", palette::WARNING, 7.8f, true, Align::Leading, true);
    y += tableH;
    for (int i = 0; i < rows; ++i) {
        const HandoffRow& row = handoffRows[(size_t)i];
        const std::string fromRole = handoffFromRole(row.kind);
        const std::wstring callsign = utf8ToWide(row.callsign);
        const std::wstring sector = utf8ToWide(row.station + " " + fromRole);
        const std::wstring from = utf8ToWide(fromRole);
        const std::wstring to = handoffTargetText(row.station, row.kind);
        const float cellH = rowH - 4.0f;
        ui.text(Rect(x0, y, cwAircraft - 4.0f, cellH),
                ui.ellipsis(callsign, cwAircraft - 4.0f, 9.8f, true, true),
                palette::TEXT_COLOR, 9.8f, true, Align::Leading, true);
        ui.text(Rect(x0 + cwAircraft, y, cwSector - 4.0f, cellH),
                ui.ellipsis(sector, cwSector - 4.0f, 9.0f, false, true),
                palette::DIM, 9.0f, false, Align::Leading, true);
        ui.text(Rect(x0 + cwAircraft + cwSector, y, cwFrom, cellH),
                ui.ellipsis(from, cwFrom, 9.0f, false, true),
                palette::DIM, 9.0f, false, Align::Leading, true);
        ui.text(Rect(toX, y, toW, cellH),
                ui.ellipsis(to, toW, 9.0f, true, true),
                palette::WARNING, 9.0f, true, Align::Leading, true);
        y += rowH;
    }
    hit(box, "handoff:block");
}

namespace {
const wchar_t* tooltipFor(const std::string& id) {
    if (id == "time:toggle") return L"Switch the scope clock between local time and UTC";
    if (id == "ground:toggle") return L"Show or hide aircraft on the ground";
    if (id == "airport:menu") return L"Choose the radar station";
    if (id == "airport:scroll") return L"Scroll the airport overview";
    if (id == "traffic:scroll") return L"Scroll the live traffic list";
    if (id == "ops:scroll") return L"Scroll the OPS traffic list";
    if (id == "apts:toggle") return L"Show every airport on the scope";
    if (id == "nav:page:0" || id == "atis") return L"ATIS board";
    if (id == "nav:page:1") return L"Arrivals and departures board";
    if (id == "nav:page:2") return L"Approaches and ground charts";
    if (id == "nav:page:3") return L"Flight planner";
    if (id == "nav:page:4") return L"Replay archive";
    if (id == "nav:page:5") return L"System status";
    if (id == "nav:page:6") return L"Step-by-step desktop tutorials";
    if (id == "nav:page:11") return L"Centre mode";
    if (id == "nav:page:12") return L"Most tracked traffic";
    if (id == "nav:page:13") return L"Online ATCs";
    if (id == "nav:page:24") return L"Airport overview - runways, frequencies and neighbouring towers";
    if (id == "nav:page:25") return L"V10.1 tools - what-if vector, declutter, strips, profiles, events, taxi, ATIS diff, stats, training";
    if (id == "nav:page:14" || id == "settings:open") return L"Radar settings";
    if (id == "nav:page:15") return L"ATC24Browser - YouTube and the web in the split pane";
    if (id == "nav:page:16") return L"Radar Tools - landing sequence, unplanned traffic, weather, go-arounds, watchlist and ghost tracks";
    if (id == "browser:back") return L"Back";
    if (id == "browser:forward") return L"Forward";
    if (id == "browser:reload") return L"Reload the page";
    if (id == "browser:home") return L"ATC24Browser start page";
    if (id == "browser:go") return L"Open the address in ATC24Browser";
    if (id == "browser:youtube") return L"Open YouTube";
    if (id == "browser:music") return L"Open YouTube Music";
    if (id == "browser:google") return L"Open Google";
    if (id == "browser:wikipedia") return L"Open Wikipedia";
    if (id == "browser:retry") return L"Retry WebView2";
    if (id == "browser:runtime") return L"Install the Microsoft Edge WebView2 Runtime";
    if (id == "field:browser") return L"Type a URL or a YouTube search";
    if (id == "nav:account") return L"This PC's account and session";
    if (id == "nav:radar") return L"Back to the scope";
    if (id == "nav:split") return L"Show the scope and workspace side by side";
    if (id == "split:drag") return L"Drag to resize the scope and workspace";
    if (id == "hdg:toggle") return L"Vector tool: click the scope to aim the selected aircraft";
    if (id == "stats:aircraft") return L"Aircraft in the live feed - open live traffic";
    if (id == "stats:atc") return L"Controllers online - open the ATC list";
    if (id == "stats:issues") return L"Open maintenance and incidents";
    if (id == "find:callsign") return L"Find the callsign in the scope search";
    if (id == "field:radar") return L"Search callsign, aircraft type or airport";
    if (id == "notepad:toggle") return L"Notepad (Ctrl+N)";
    if (id == "notepad:close") return L"Close the notepad";
    if (id == "chat:toggle-open") return L"Community radio chat";
    if (id == "chat:close") return L"Close chat";
    if (id == "ac:close") return L"Close the aircraft panel";
    if (id == "ac:copytag") return L"Copy the callsign";
    if (id == "open:web") return L"Open the web radar";
    if (id == "panel:ops-save") return L"Save FL and squawk to the shared flight board";
    if (id == "status:refresh") return L"Refresh the status feed";
    if (id == "update:check") return L"Check for a newer build";
    if (id == "update:download") return L"Download the update in the background";
    if (id == "settings:reset") return L"Restore the website's suggested settings";
    if (id.rfind("settings:slide:", 0) == 0) return L"Drag to adjust this value";
    if (id.rfind("settings:pick:", 0) == 0) return L"Choose an option";
    if (id.rfind("settings:menu:", 0) == 0) return L"Choose an option";
    if (id.rfind("plan:fix:", 0) == 0) return L"Add this fix to the flight plan";
    if (id.rfind("board:row:", 0) == 0) return L"Select this aircraft on the scope";
    if (id.rfind("replay:", 0) == 0) return L"Replay archive";
    if (id.rfind("toast:close", 0) == 0) return L"Dismiss this notification";
    return nullptr;
}
} // namespace

void App::drawTooltip() {
    if (draggingSplit || hdgAim || searchOpen || shortcutsOpen) return;
    for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
        if (!it->rect.contains(mouseX, mouseY)) continue;
        const wchar_t* tip = tooltipFor(it->id);
        if (!tip) return;
        const float w = ui.textWidth(tip, 11.0f, false, true) + 18.0f;
        Rect box(mouseX + 14.0f, mouseY + 18.0f, w, 26.0f);
        if (box.right() > ui.width() - 8.0f) box.x = mouseX - w - 12.0f;
        if (box.bottom() > ui.height() - 32.0f) box.y = mouseY - 30.0f;
        box.x = std::max(8.0f, box.x);
        box.y = std::max(8.0f, box.y);
        ui.fill(box, palette::CARD, 6.0f);
        ui.stroke(box, palette::BORDER_STRONG, 1.0f, 6.0f);
        ui.text(box, tip, palette::TEXT_COLOR, 11.0f, false, Align::Center, true, false, Align::Center);
        return;
    }
}

void App::drawStatusBar() {
    auto snap = snapshot();
    float y = (float)ui.height() - 28;
    // Turn 22: translucent plate so the main scope's 20 NM ring bottom arc
    // (which reaches the window bottom edge, as on the web) stays visible.
    ui.fill({0, y, (float)ui.width(), 28}, palette::TOOLBAR.withAlpha(0.82f));
    ui.line(0, y + 0.5f, (float)ui.width(), y + 0.5f, palette::BORDER, 1.0f);
    long long now = (long long)std::chrono::duration_cast<std::chrono::seconds>(
                        std::chrono::system_clock::now().time_since_epoch()).count();
    // 1 s polling can miss a beat while a shared host swaps a worker. An 8 s
    // window keeps the pill steady without hiding a real outage (the scope
    // badge and the 15 s LIVE pill still go stale on their own schedule).
    bool stale = snap->dataAt == 0 || ageSeconds(now, snap->dataAt) > 8;
    const bool locked = snap->status.maintenance || snap->dataStatus == 503;
    const bool feedError = snap->signedIn && stale && !locked && !snap->feedError.empty();
    Color dot = locked ? palette::ACCENT : feedError ? palette::DANGER : stale ? palette::WARNING : palette::SUCCESS;
    ui.circle(16, y + 14, 3.0f, dot);
    std::wstring left = snap->signedIn
        ? (locked ? L"Radar locked · maintenance"
                  : feedError ? ui.ellipsis(liveFeedErrorLine(*snap), 236.0f, 11.0f)
                              : stale ? L"Reconnecting to the live feed" : L"Live feed connected")
        : L"Signed out";
    ui.text(Rect(26, y, 240, 28), left, palette::FAINT, 11.0f, false, Align::Leading, true, false, Align::Center);

    // Website layout: the notepad and CHAT sit at the bottom left, the radar
    // SETTINGS at the bottom right. The title-bar gear is the app's own
    // settings page. Signed-out windows show none of these: the radar overlays
    // are not drawn behind the login card, so a visible button would be inert.
    if (snap->signedIn) {
        Rect notepad(276, y + 3, 64, 22);
        const bool noteHover = hovered(notepad);
        ui.fill(notepad, notepadOpen ? palette::ACCENT.withAlpha(0.22f) : (noteHover ? palette::PANEL_ALT : palette::CONTROL), 4.0f);
        ui.stroke(notepad, notepadOpen ? palette::ACCENT.withAlpha(0.6f) : palette::BORDER, 1.0f, 4.0f);
        ui.text(notepad, L"NOTE", notepadOpen ? palette::TEXT_COLOR : palette::DIM, 11.0f, true,
                Align::Center, false, false, Align::Center);
        hit(notepad, "notepad:toggle");

        Rect chat(346, y + 3, 62, 22);
        const bool chatHover = hovered(chat);
        ui.fill(chat, chatOpen ? palette::ACCENT.withAlpha(0.22f) : (chatHover ? palette::PANEL_ALT : palette::CONTROL), 4.0f);
        ui.stroke(chat, chatOpen ? palette::ACCENT.withAlpha(0.6f) : palette::BORDER, 1.0f, 4.0f);
        ui.circle(chat.x + 12, chat.cy(), 2.6f, palette::SUCCESS);
        ui.text(Rect(chat.x + 20, chat.y, chat.w - 24, chat.h), L"CHAT", palette::TEXT_COLOR, 11.0f, true,
                Align::Leading, true, false, Align::Center);
        hit(chat, "nav:page:10");

        // Queue position detector: the same /api-position queue the website shows
        // in its presence card. It follows the airport you joined, not the scope.
        if (snap->position.queued) {
            const std::wstring label = L"QUEUE " + utf8ToWide(snap->position.queueAirport) + L" #" +
                                       std::to_wstring(snap->position.queueRank);
            const float width = ui.textWidth(label, 7.8f, true, true) + 22;
            Rect queue(416, y + 3, width, 22);
            ui.fill(queue, palette::WARNING.withAlpha(0.14f), 4.0f);
            ui.stroke(queue, palette::WARNING.withAlpha(0.45f), 1.0f, 4.0f);
            ui.circle(queue.x + 11, queue.cy(), 2.4f, palette::WARNING);
            ui.text(Rect(queue.x + 18, queue.y, queue.w - 22, queue.h), label, palette::WARNING, 11.0f, true,
                    Align::Leading, true, false, Align::Center);
        }
    }

    ui.text(Rect(0, y, (float)ui.width(), 28), utf8ToWide(std::string("ATC24 RADAR v") + APP_VERSION_A + "  ·  NATIVE DIRECT2D"),
            Color(0.95f, 0.95f, 0.98f, 0.28f), 11.0f, false, Align::Center, true, false, Align::Center);

    if (snap->signedIn) {
        settingsGearRect = {(float)ui.width() - 100, y, 88, 28};
        Rect settings = settingsGearRect.inset(4.0f, 3.0f, 4.0f, 3.0f);
        const bool settingsHover = hovered(settings);
        const bool settingsPressed = mouseDown && settingsHover;
        ui.fill(settings, settingsPressed ? palette::HOVER : (settingsHover ? palette::PANEL_ALT : palette::CONTROL), 4.0f);
        ui.stroke(settings, palette::BORDER, 1.0f, 4.0f);
        Rect settingsCaption = settings;
        if (settingsPressed) settingsCaption.y += 1.0f;
        ui.text(settingsCaption, L"SETTINGS", palette::DIM, 11.0f, true, Align::Center, true, false, Align::Center);
        hit(settingsGearRect, "settings:open");
    }

    std::wstring right = L"RPC " + utf8ToWide(rpcStatusLabel()) + L"   ·   " + clockUtc();
    ui.text(Rect((float)ui.width() - 340, y, 238, 28), right,
            Color(0.95f, 0.95f, 0.98f, 0.34f), 11.0f, false, Align::Trailing, true, false, Align::Center);
}

void App::drawBanner(Rect rect) {
    auto snap = snapshot();
    Color base;
    std::string message;
    std::string action;
    std::string actionId;
    if (snap->status.maintenance) {
        base = Color(0.18f, 0.14f, 0.34f, 1.0f);
        message = "Maintenance in progress · " + snap->status.label;
        action = "STATUS";
        actionId = "nav:page:5";
    } else if (snap->status.overloaded) {
        base = Color(0.34f, 0.08f, 0.12f, 1.0f);
        message = "Our Servers Are overloaded. The radar will recover automatically.";
        action = "STATUS";
        actionId = "nav:page:5";
    } else {
        base = Color(0.16f, 0.13f, 0.34f, 1.0f);
        message = "ATC24 Radar v" + snap->update.version + " is available.";
        action = "INSTALL";
        actionId = "update:install";
    }
    ui.fill(rect, base, 0.0f);
    ui.line(rect.x, rect.bottom() - 0.5f, rect.right(), rect.bottom() - 0.5f, palette::BORDER_STRONG, 1.0f);
    ui.circle(rect.x + 22, rect.cy(), 3.5f, base.r > 0.3f ? palette::DANGER : palette::WARNING);
    ui.text(Rect(rect.x + 36, rect.y, rect.w - 200, rect.h), utf8ToWide(message), palette::TEXT_COLOR, 11.0f,
            false, Align::Leading, true, false, Align::Center);
    Rect actionRect(rect.right() - 122, rect.y + 8, 104, 22);
    button(actionRect, action, actionId, false, true);
}

void App::drawMaintenanceLock(Rect rect) {
    auto snap = snapshot();
    if (!rect.valid()) return;
    ui.gradient(rect, palette::ELEVATED, palette::BG, 0.0f);

    // A quiet, non-interactive scope behind the card. It makes the lock read
    // as the radar being closed rather than as a broken or empty screen.
    for (int i = 1; i <= 4; ++i) {
        ui.circle(rect.cx(), rect.cy(), 76.0f * i, palette::ACCENT.withAlpha(0.045f), false, 1.0f);
    }
    ui.line(rect.cx() - 300, rect.cy(), rect.cx() + 300, rect.cy(), palette::ACCENT.withAlpha(0.035f), 1.0f);
    ui.line(rect.cx(), rect.cy() - 300, rect.cx(), rect.cy() + 300, palette::ACCENT.withAlpha(0.035f), 1.0f);

    const Incident* issue = nullptr;
    for (const auto& open : snap->status.open) {
        if (open.type == "maintenance") { issue = &open; break; }
    }
    if (!issue && !snap->status.open.empty()) issue = &snap->status.open.front();

    const float cardW = std::min(680.0f, std::max(300.0f, rect.w - 32.0f));
    const float cardH = std::min(360.0f, std::max(260.0f, rect.h - 32.0f));
    Rect card(rect.cx() - cardW * 0.5f, rect.cy() - cardH * 0.5f, cardW, cardH);
    ui.fill({card.x - 10, card.y - 10, card.w + 20, card.h + 20}, palette::ACCENT.withAlpha(0.05f), 22.0f);
    ui.fill(card, palette::CARD.withAlpha(0.97f), 16.0f);
    ui.stroke(card, palette::ACCENT.withAlpha(0.55f), 1.0f, 16.0f);
    ui.fill({card.x + 16, card.y + 1, card.w - 32, 2}, palette::ACCENT, 1.0f);
    hit(card, "status:block");

    const float x = card.x + 24.0f;
    const float w = card.w - 48.0f;
    float y = card.y + 24.0f;
    ui.text(Rect(x, y, w, 16), L"RADAR LOCKED", palette::ACCENT, 10.5f, true,
            Align::Leading, true, false, Align::Center);
    y += 22.0f;
    ui.text(Rect(x, y, w, 32), L"Maintenance in progress", palette::TEXT_COLOR, 25.0f, true,
            Align::Leading, true, false, Align::Center);
    y += 38.0f;
    ui.text(Rect(x, y, w, 20),
            utf8ToWide(issue ? issue->title : std::string("The live radar is temporarily closed.")),
            palette::TEXT_COLOR, 12.5f, true, Align::Leading, false, false, Align::Center);
    y += 22.0f;
    const std::wstring reason = utf8ToWide(issue && !issue->summary.empty()
        ? issue->summary
        : std::string("Aircraft tracking, ATIS, the board and flight planning are unavailable while the operator works on the service. The app stays open so you can read the status register and check for updates."));
    ui.text(Rect(x, y, w, 64), reason, palette::DIM, 10.5f, false,
            Align::Leading, false, true, Align::Leading);
    y += 68.0f;
    if (issue && !issue->id.empty()) {
        ui.text(Rect(x, y, w, 14), utf8ToWide("Reference " + issue->id), palette::FAINT, 8.8f, false,
                Align::Leading, true);
        y += 16.0f;
    }
    if (issue && issue->expectedAt > 0) {
        std::time_t expected = (std::time_t)issue->expectedAt;
        std::tm tm{};
        gmtime_s(&tm, &expected);
        wchar_t date[64]{};
        wcsftime(date, 64, L"%d %b %Y, %H:%M UTC", &tm);
        ui.text(Rect(x, y, w, 14), std::wstring(L"Expected back ") + date, palette::DIM, 9.2f, false,
                Align::Leading, true);
    }

    Rect statusButton(x, card.bottom() - 54.0f, 178, 30);
    button(statusButton, "OPEN STATUS PAGE", "open:status", true, true);
    Rect retryButton(statusButton.right() + 10, statusButton.y, 130, 30);
    button(retryButton, "RETRY NOW", "status:retry", false, true);
    ui.text(Rect(x, card.bottom() - 20.0f, w, 14),
            L"The scope will unlock automatically when the window closes.", palette::FAINT, 8.2f, false,
            Align::Leading, true);
}

void App::drawLogin(Rect rect) {
    auto snap = snapshot();
    ui.gradient(rect, palette::ELEVATED, palette::BG, 0.0f);

    // A quiet scope behind the card: range rings plus the cardinal crosshair.
    // They are decoration only and never touch the form's contrast.
    for (int i = 1; i <= 4; ++i) {
        ui.circle(rect.cx(), rect.cy(), 86.0f * i, palette::ACCENT.withAlpha(0.055f), false, 1.0f);
    }
    ui.line(rect.cx() - 360, rect.cy(), rect.cx() + 360, rect.cy(), palette::ACCENT.withAlpha(0.035f), 1.0f);
    ui.line(rect.cx(), rect.cy() - 360, rect.cx(), rect.cy() + 360, palette::ACCENT.withAlpha(0.035f), 1.0f);

    Rect card(rect.cx() - 260, rect.cy() - 215, 520, 430);
    ui.fill({card.x - 8, card.y - 8, card.w + 16, card.h + 16}, palette::ACCENT.withAlpha(0.035f), 24.0f);
    ui.fill(card, palette::CARD.withAlpha(0.98f), 18.0f);
    ui.stroke(card, palette::BORDER_STRONG, 1.0f, 18.0f);

    Rect logo(card.cx() - 118, card.y + 24, 236, 78);
    ui.drawLogo(logo);

    // One display face, one clear gap. The old Segoe Print title needed more
    // line height than its 30 px box, so the subtitle printed on top of it.
    ui.text(Rect(card.x + 32, card.y + 118, card.w - 64, 40), L"ATC24 Radar for Windows",
            palette::TEXT_COLOR, 27.0f, true, Align::Center, false, false, Align::Leading,
            palette::headingFont());
    ui.text(Rect(card.x + 54, card.y + 164, card.w - 108, 38),
            L"A native scope for PTFS controllers. Sign in with Discord in your browser; the app never sees your password.",
            palette::DIM, 10.5f, false, Align::Center, false, true, Align::Leading);

    if (snap->restoring) {
        ui.text(Rect(card.x + 30, card.y + 236, card.w - 60, 24), L"Restoring your session…",
                palette::CYAN, 12.0f, true, Align::Center, true, false, Align::Center);
    } else if (snap->loginState == "waiting") {
        ui.circle(card.cx(), card.y + 240, 12.0f, palette::CYAN.withAlpha(0.16f));
        ui.circle(card.cx(), card.y + 240, 12.0f, palette::CYAN.withAlpha(0.62f), false, 1.5f);
        ui.circle(card.cx(), card.y + 240, 3.2f, palette::CYAN);
        ui.text(Rect(card.x + 40, card.y + 262, card.w - 80, 40),
                L"Waiting for your browser…\nApprove the device in the page that just opened. If nothing opened, copy the link.",
                palette::DIM, 10.5f, false, Align::Center, false, true, Align::Leading);
        const float buttonY = card.y + 320;
        button(Rect(card.cx() - 199, buttonY, 126, 34), "OPEN AGAIN", "signin:open", false, true);
        button(Rect(card.cx() - 63, buttonY, 126, 34), "COPY LINK", "signin:copy", false, true);
        button(Rect(card.cx() + 73, buttonY, 126, 34), "CANCEL", "signin:cancel", false, true);
    } else {
        if (!snap->sessionError.empty()) {
            ui.text(Rect(card.x + 40, card.y + 206, card.w - 80, 26),
                    utf8ToWide(snap->sessionError + " Your workspace is still here."),
                    palette::WARNING, 9.2f, false, Align::Center, false, true);
        } else {
            ui.text(Rect(card.x + 40, card.y + 206, card.w - 80, 26),
                    L"Your workspace is still here. Sign in with the same account to continue.",
                    palette::FAINT, 9.2f, false, Align::Center, false, true);
        }
        button(Rect(card.cx() - 130, card.y + 238, 260, 42), "SIGN IN WITH DISCORD", "signin", true, false);
        ui.text(Rect(card.x + 44, card.y + 292, card.w - 88, 34),
                snap->loginError.empty() ? L"Your browser handles the account. Only a one-time code comes back." : utf8ToWide(snap->loginError),
                snap->loginError.empty() ? palette::FAINT : palette::DANGER, 9.5f, false, Align::Center, false, true);
    }

    ui.line(card.x + 40, card.y + 358, card.right() - 40, card.y + 358, palette::BORDER, 1.0f);
    ui.text(Rect(card.x + 30, card.y + 368, card.w - 60, 16),
            L"Terms and Privacy apply. Signing in creates a revocable 15-day device session.",
            Color(0.95f, 0.95f, 0.98f, 0.34f), 8.5f, false, Align::Center, true);
    Rect privacy(card.x + 40, card.y + 392, card.w - 80, 18);
    ui.text(privacy, L"atc24radar.atasoft.xyz  ·  Open the web radar instead  →", palette::CYAN.withAlpha(0.75f),
            9.0f, false, Align::Center, true);
    hit(privacy, "open:web");
}


void App::drawUxCards(Rect rect) {
    auto snap = snapshot();
    if (!snap->signedIn || pageOnly || settingsOpen || chatOpen || notepadOpen ||
        searchOpen || shortcutsOpen || uxCardShown) return;

    enum class Card { None, Intro, Theme, WhatsNew, Resume };
    Card card = Card::None;
    if (!introDismissed && !introSuppressed && tutorialProgress == 0) card = Card::Intro;
    else if (whatsNewPending) card = Card::WhatsNew;
    else if (themeOfferPending) card = Card::Theme;
    else if (!resumeDismissed && resumePage > 0 && resumePage != page) card = Card::Resume;
    if (card == Card::None) return;
    uxCardShown = true;

    const float width = std::min(390.0f, std::max(300.0f, rect.w - 40.0f));
    float height = 154.0f;
    if (card == Card::Theme) height = 172.0f;
    if (card == Card::WhatsNew) height = 206.0f;
    Rect box(rect.x + 18.0f, rect.y + 18.0f, width, height);
    ui.fill({box.x - 2, box.y - 2, box.w + 4, box.h + 4}, palette::ACCENT.withAlpha(0.10f), 12.0f);
    ui.fill(box, palette::CARD.withAlpha(0.98f), 11.0f);
    ui.stroke(box, palette::BORDER_STRONG, 1.0f, 11.0f);
    ui.fill({box.x, box.y + 10.0f, 3.0f, box.h - 20.0f}, palette::ACCENT, 1.5f);
    hit(box, "ux:block");

    const float x = box.x + 18.0f;
    const float cw = box.w - 36.0f;
    std::wstring kicker;
    std::wstring title;
    std::wstring body;
    if (card == Card::Intro) {
        kicker = L"NEW HERE?";
        title = L"Start in three short steps";
        body = L"Pick a station, open the scope, then take one two-minute lesson. The TUTORIALS tab keeps your progress.";
    } else if (card == Card::Theme) {
        kicker = L"NEW LOOK";
        title = L"Try the Suggested theme?";
        body = L"The Transparent look is the suggested theme. Use it now, or keep your current theme.";
    } else if (card == Card::WhatsNew) {
        kicker = L"WHAT'S NEW IN 8.7.5.1";
        title = L"Three things to know";
    } else {
        kicker = L"WELCOME BACK";
        title = L"Continue where you left off";
        body = utf8ToWide("Your last workspace: " + navLabel(resumePage) + " at " + airport + ".");
    }
    ui.text(Rect(x, box.y + 14, cw, 12), kicker, palette::CYAN, 7.8f, true, Align::Leading, true);
    ui.text(Rect(x, box.y + 28, cw, 22), title, palette::TEXT_COLOR, 16.0f, true, Align::Leading);
    if (card != Card::WhatsNew) {
        ui.text(Rect(x, box.y + 54, cw, 54), body, palette::DIM, 9.5f, false,
                Align::Leading, false, true);
    } else {
        std::vector<std::string> lines;
        for (const auto& line : atc::split(snap->update.notes, '\n')) {
            if (!trim(line).empty()) lines.push_back(trim(line));
        }
        if (lines.empty()) {
            lines = {"API-first 1-second feed and a live SSE stream",
                     "Replay loads the web archive with a track preview",
                     "The API portal now uses the radar's dark console design"};
        }
        float ly = box.y + 56;
        for (int i = 0; i < 3 && i < (int)lines.size(); ++i) {
            ui.circle(x + 3, ly + 7, 2.0f, palette::ACCENT);
            ui.text(Rect(x + 11, ly, cw - 11, 20),
                    ui.ellipsis(utf8ToWide(lines[(size_t)i]), cw - 11.0f, 9.2f, false, false),
                    palette::DIM, 9.2f, false, Align::Leading, true);
            ly += 20.0f;
        }
    }

    const float by = box.bottom() - 44.0f;
    if (card == Card::Intro) {
        button(Rect(x, by, 128, 28), "START", "intro:start", true, true);
        button(Rect(x + 136, by, 96, 28), "LATER", "intro:later", false, true);
    } else if (card == Card::Theme) {
        button(Rect(x, by, 118, 28), "USE", "theme:preview", true, true);
        button(Rect(x + 126, by, 96, 28), "KEEP", "theme:keep", false, true);
    } else if (card == Card::WhatsNew) {
        button(Rect(x, by, 118, 28), "DETAILS", "whatsnew:details", true, true);
        button(Rect(x + 126, by, 96, 28), "CLOSE", "whatsnew:close", false, true);
    } else {
        button(Rect(x, by, 118, 28), "RESUME", "resume:open", true, true);
        button(Rect(x + 126, by, 96, 28), "RADAR", "resume:dismiss", false, true);
    }
}

void App::drawSearchOverlay() {
    if (!searchOpen) return;
    palette::apply(theme);
    const int count = std::min(8, (int)searchActions.size());
    const float width = std::min(620.0f, (float)ui.width() - 32.0f);
    const float height = 104.0f + (float)std::max(1, count) * 33.0f + 22.0f;
    Rect panel(((float)ui.width() - width) * 0.5f, 104.0f, width, height);
    hit({0, 0, (float)ui.width(), (float)ui.height()}, "search:close");
    ui.fill(panel, palette::CARD.withAlpha(0.985f), 12.0f);
    ui.stroke(panel, palette::BORDER_STRONG, 1.0f, 12.0f);
    hit(panel, "search:block");
    const float x = panel.x + 18.0f;
    const float cw = panel.w - 36.0f;
    ui.text(Rect(x, panel.y + 12, cw, 12), L"COMMAND SEARCH", palette::CYAN, 8.0f, true,
            Align::Leading, true);
    Rect field(x, panel.y + 30, cw, 36);
    ui.fill(field, palette::FIELD, 6.0f);
    ui.stroke(field, palette::ACCENT, 1.2f, 6.0f);
    ui.text(Rect(field.x + 10, field.y, field.w - 20, field.h),
            searchQuery.empty() ? L"Type a page, airport or action..." : utf8ToWide(searchQuery) + L"|",
            searchQuery.empty() ? palette::FAINT : palette::TEXT_COLOR, 11.0f, false,
            Align::Leading, true, false, Align::Center);
    float y = panel.y + 76.0f;
    for (int i = 0; i < count; ++i) {
        Rect row(x, y, cw, 30.0f);
        const bool active = i == searchIndex;
        if (active) {
            ui.fill(row, palette::ACCENT.withAlpha(0.16f), 5.0f);
            ui.stroke(row, palette::ACCENT.withAlpha(0.45f), 1.0f, 5.0f);
        } else if (hovered(row)) {
            ui.fill(row, palette::PANEL_ALT, 5.0f);
        }
        ui.text(Rect(row.x + 9, row.y, row.w - 18, row.h),
                ui.ellipsis(utf8ToWide(searchLabels[(size_t)i]), row.w - 18.0f, 9.8f, false, false),
                active ? palette::TEXT_COLOR : palette::DIM, 9.8f, active, Align::Leading, true,
                false, Align::Center);
        hit(row, "search:result:" + std::to_string(i));
        y += 33.0f;
    }
    if (count == 0) {
        ui.text(Rect(x, y, cw, 24), L"No result.", palette::DIM, 9.5f, false, Align::Leading, true);
    }
    ui.text(Rect(x, panel.bottom() - 28, cw, 14),
            L"UP / DOWN select  -  ENTER open  -  ESC close", palette::FAINT, 8.0f, false,
            Align::Leading, true);
}

void App::drawShortcutsOverlay() {
    if (!shortcutsOpen) return;
    palette::apply(theme);
    const float width = std::min(520.0f, (float)ui.width() - 32.0f);
    const float height = 360.0f;
    Rect panel(((float)ui.width() - width) * 0.5f, 120.0f, width, height);
    hit({0, 0, (float)ui.width(), (float)ui.height()}, "shortcuts:close");
    ui.fill(panel, palette::CARD.withAlpha(0.985f), 12.0f);
    ui.stroke(panel, palette::BORDER_STRONG, 1.0f, 12.0f);
    hit(panel, "shortcuts:block");
    const float x = panel.x + 20.0f;
    const float cw = panel.w - 40.0f;
    ui.text(Rect(x, panel.y + 16, cw, 14), L"KEYBOARD", palette::CYAN, 8.5f, true, Align::Leading, true);
    ui.text(Rect(x, panel.y + 32, cw, 26), L"Work faster", palette::TEXT_COLOR, 18.0f, true, Align::Leading);
    const struct { const wchar_t* keys; const wchar_t* what; } rows[] = {
        {L"Ctrl+K", L"Search pages, airports and actions"},
        {L"Ctrl+F", L"Search callsigns on the scope"},
        {L"F9", L"Open or close Settings"},
        {L"Ctrl+N", L"Open the notepad"},
        {L"+ / -", L"Zoom the scope in or out"},
        {L"Arrow keys", L"Pan the scope"},
        {L"R", L"Back to the radar from PAGE mode"},
        {L"Esc", L"Close the topmost panel"},
        {L"?", L"Show this card"},
    };
    float y = panel.y + 70.0f;
    for (const auto& row : rows) {
        ui.text(Rect(x, y, 104, 20), row.keys, palette::ACCENT, 9.8f, true, Align::Leading, true);
        ui.text(Rect(x + 112, y, cw - 112, 20), row.what, palette::DIM, 9.8f, false,
                Align::Leading, true);
        y += 24.0f;
    }
    button(Rect(panel.right() - 110, panel.bottom() - 42, 90, 28), "CLOSE",
           "shortcuts:close", true, true);
}
} // namespace atc
