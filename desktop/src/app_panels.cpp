#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::regenerateAtis() {
    auto snap = snapshot();
    std::string letter;
    for (const auto& report : snap->atis) {
        if (report.airport == airport && !report.letter.empty()) { letter = report.letter; break; }
    }
    char code = 'A';
    if (!letter.empty()) {
        const char current = (char)std::toupper((unsigned char)letter[0]);
        if (current >= 'A' && current <= 'Z') code = (char)('A' + (current - 'A' + 1) % 26);
    }
    std::string qnh;
    for (unsigned char c : atisQnh) if (std::isdigit(c) && qnh.size() < 4) qnh.push_back((char)c);
    if (qnh.empty()) qnh = "1013";
    auto joinRunways = [](const std::vector<std::string>& list) {
        std::string out;
        for (const auto& runway : list) {
            if (!out.empty()) out += ' ';
            out += runway;
        }
        return out;
    };
    int windDir = 0, windSpd = 0;
    const bool hasWind = atisWindFor(*snap, airport, windDir, windSpd);
    wchar_t wind[16];
    swprintf(wind, 16, L"%03d/%02d", hasWind ? windDir : 0, hasWind ? windSpd : 0);
    SYSTEMTIME utc{}; GetSystemTime(&utc);
    wchar_t clock[16];
    swprintf(clock, 16, L"%02u%02uz", utc.wHour, utc.wMinute);
    const AirportPoint* field = findAirport(airport);
    const std::string fieldName = field && field->name ? upper(field->name) : airport;
    const std::string dep = joinRunways(atisDepRunways);
    const std::string arr = joinRunways(atisArrRunways);
    const std::string chartPath = atisChartsPath(airport);
    const std::string charts = atisChartsOfficial && !chartPath.empty()
        ? "https://github.com/Treelon/ptfs-charts/tree/main/" + chartPath : std::string();
    const std::string info(1, code);
    atisGenerated =
        airport + " ATIS INFO " + info + " TIME " + wideToUtf8(clock) + "\r\n" +
        "DEP RWY " + dep + " ARR RWY " + arr + "\r\n" +
        wideToUtf8(wind) + " 9999 OVC045 00/06 Q" + qnh + "\r\n" +
        "ACKNOWLEDGE RECEIPT OF INFORMATION " + info + "\r\n" +
        "AND ADVISE AFCT TYPE ON FIRST CONTACT WITH " + fieldName + "\r\n" +
        "END OF INFORMATION " + info + "\r\n\r\n" +
        "Charts Link: " + charts;
    atisCommand = "/updateatis airport: " + airport + " arr_rwys: " + arr +
        " dep_rwys: " + dep + " qnh: " + qnh + " chart_link: " + charts;
    atisGeneratedAirport = airport;
}

void App::usePublishedAtis() {
    auto snap = snapshot();
    const AtisReport* current = nullptr;
    for (const auto& report : snap->atis) {
        if (report.airport == airport) { current = &report; break; }
    }
    if (!current) {
        toastMessage("No published ATIS for " + airport + " to load.");
        return;
    }
    const std::string raw = atisReportText(*current);
    std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
    if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
    std::vector<std::string> departure = atisRunwaysIn(atisRunwaySection(raw, false));
    if (!arrival.empty()) atisArrRunways = arrival;
    if (!departure.empty()) atisDepRunways = departure;
    static const std::regex qnhPattern("Q(?:NH)?\\s*(\\d{3,4})", std::regex::icase);
    std::smatch match;
    if (std::regex_search(raw, match, qnhPattern) && match.size() > 1) atisQnh = match[1].str();
    regenerateAtis();
    toastMessage("Published ATIS loaded into the generator.");
}

// Turn 27: Flight Plan window state helpers. The edit rules (squawk conflict,
// auto squawk, clamping, DEP/ARR list lookup) live in flightplan.h and mirror
// src/flightPlanEdit.js.
App::FpEdit& App::fpEnsure(const std::string& rawKey) {
    const std::string key = atc::boardKey(rawKey);
    auto it = fpEdits.find(key);
    if (it != fpEdits.end()) return it->second;
    FpEdit e;
    e.present = true;
    e.callsign = key;
    auto snap = snapshot();
    std::string matchedCallKey;
    for (const auto& ac : snap->aircraft) {
        const std::string feedKey = atc::boardKey(ac.key);
        const std::string callKey = atc::boardKey(ac.callsign);
        // Item 11: the panel opens the window with the feed id (ac.key), while
        // the filed callsign can differ (e.g. Turkey-3835 vs THY8993). Match
        // both so the window opens with the aircraft's real data.
        if (feedKey != key && callKey != key) continue;
        e.callsign = ac.callsign.empty() ? ac.key : ac.callsign;
        e.route = ac.route;
        e.climb = ac.climb;
        e.level = ac.level;
        e.dep = ac.dep;
        e.arr = ac.arr;
        e.squawk = ac.squawk;
        e.type = atc::fpwin::trimUpper(ac.rules) == "VFR" ? "VFR" : "IFR";
        matchedCallKey = callKey;
        break;
    }
    // The shared board record may be filed under the feed key or under the
    // filed callsign; merge both so the window opens with squawk/FL/DEP/ARR
    // and the board baseline the web window uses.
    auto mergeRecord = [&](const FlightOpsRecord& r) {
        if (!r.fl.empty()) e.level = r.fl;
        // A PUBLISHED plan with no squawk was cleared by its controller.
        if (!r.squawk.empty() || r.published == "1") e.squawk = r.squawk;
        if (!r.dep.empty()) e.dep = r.dep;
        if (!r.arr.empty()) e.arr = r.arr;
        if (!r.callsign.empty()) e.callsign = r.callsign;
        if (!r.route.empty()) e.route = r.route;
        if (!r.climb.empty()) e.climb = r.climb;
        const std::string rules = atc::fpwin::trimUpper(r.type);
        if (rules == "IFR" || rules == "VFR" || rules == "SVFR") e.type = rules == "VFR" ? "VFR" : "IFR";
        if (r.published == "1") {
            // A PUBLISHED record is authoritative for every FPL field: a value
            // cleared on the board clears it here too (last write wins).
            e.level = r.fl;
            e.squawk = r.squawk;
            e.dep = r.dep;
            e.arr = r.arr;
            e.callsign = r.callsign;
            e.route = r.route;
            e.climb = r.climb;
            e.published = true;
            e.publishedBy = r.publishedBy;
            e.publishedAt = r.publishedAt;
            e.fplRev = r.fplRev;
        }
        e.boardFl = r.fl; e.boardSquawk = r.squawk; e.boardDep = r.dep; e.boardArr = r.arr;
        e.boardCallsign = r.callsign; e.boardRoute = r.route; e.boardClimb = r.climb; e.boardType = r.type;
        e.boardPublished = r.published; e.boardPublishedBy = r.publishedBy;
        e.boardPublishedAt = r.publishedAt; e.boardFplRev = r.fplRev;
    };
    const std::string lookups[2] = {key, matchedCallKey};
    bool mergedAny = false;
    for (const std::string& lookup : lookups) {
        if (lookup.empty()) continue;
        auto rec = snap->flightBoard.find(lookup);
        if (rec != snap->flightBoard.end()) { mergeRecord(rec->second); mergedAny = true; }
#ifdef ATC24_QA_BUILD
        auto qa = qaBoardEdits.find(lookup);
        if (qa != qaBoardEdits.end()) { mergeRecord(qa->second); mergedAny = true; }
#endif
    }
    // Only a record that was actually merged is a synced baseline; a fresh
    // flight with no record yet keeps its optimistic state until the save
    // response or the next poll brings the record.
    e.boardSynced = mergedAny;
    e.callsign = atc::fpwin::trimUpper(e.callsign);
    e.route = atc::fpwin::trimUpper(e.route);
    e.level = atc::fpwin::trimUpper(e.level);
    e.dep = atc::fpwin::trimUpper(e.dep).substr(0, 4);
    e.arr = atc::fpwin::trimUpper(e.arr).substr(0, 4);
    e.squawk = atc::fpwin::trimUpper(e.squawk);
    return fpEdits.emplace(key, e).first->second;
}

void App::fpClampRect() {
    if (ui.width() <= 0 || ui.height() <= 0) return;
    using namespace atc::fpwin;
    if (fpRect.w <= 0.0f || fpRect.h <= 0.0f) fpRect = Rect(0, 0, kWindowW, kWindowH);
    // Turn 29: clampWindowToBars owns the bar insets (top 54 / bottom 36) and
    // the 8 px side margin (same as the web FP_WINDOW_INSETS). No dead
    // arguments: X and Y come from the one helper that knows the bars.
    const auto pos = clampWindowToBars(fpRect.x, fpRect.y, fpRect.w, fpRect.h, (float)ui.width(), (float)ui.height());
    fpRect.x = pos.first;
    fpRect.y = pos.second;
}

// Turn 29: board -> window live merge. The board record is the source for
// DEP/ARR/FL/squawk; when the record changes while the window is open, only
// the fields whose board value changed are copied (unsaved typing in the
// other fields stays). The first call records the baseline: the window was
// seeded from the same record when it opened (App::fpEnsure).
bool App::fpBoardRecord(const Snapshot& snap, const std::string& key, FlightOpsRecord& out) const {
#ifdef ATC24_QA_BUILD
    auto qa = qaBoardEdits.find(key);
    if (qa != qaBoardEdits.end()) {
        out = qa->second;
        return true;
    }
#endif
    auto it = snap.flightBoard.find(key);
    if (it == snap.flightBoard.end()) return false;
    out = it->second;
    return true;
}

void App::fpSyncBoard(const Snapshot& snap) {
    if (fpOpen.empty()) return;
    FpEdit& e = fpEnsure(fpOpen);
    if (snap.flightBoardFailSeq != e.lastFailSeq) {
        e.lastFailSeq = snap.flightBoardFailSeq;
        if (snap.flightBoardFailedKey.empty() || snap.flightBoardFailedKey == fpOpen) {
            // The save never reached the board: drop the optimistic PUBLISHED
            // state and the posted signature so SAVE retries the same plan.
            e.saved = false;
            e.published = false;
            e.publishedBy.clear();
            e.publishedAt.clear();
            e.fplRev = 0;
            e.lastPostedSig.clear();
            e.note = "SAVE NOT PUBLISHED - TRY AGAIN";
            localBoardEdits.erase(fpOpen);
            ++boardOverlayRev;
        }
    }
    FlightOpsRecord rec;
    if (!fpBoardRecord(snap, fpOpen, rec)) {
        if (e.boardSynced || e.boardSeen) {
            e.boardSynced = false;
            e.boardDep.clear(); e.boardArr.clear(); e.boardSquawk.clear(); e.boardFl.clear();
            e.boardCallsign.clear(); e.boardRoute.clear(); e.boardClimb.clear(); e.boardType.clear();
            e.boardPublished.clear(); e.boardPublishedBy.clear(); e.boardPublishedAt.clear();
            e.boardFplRev = 0;
            e.published = false; e.publishedBy.clear(); e.publishedAt.clear(); e.fplRev = 0;
            // The record was retired (landing cleanup): drop the stale window
            // values and re-seed from the feed, which no longer carries a plan.
            // boardSeen guards against wiping a seeded plan before a record
            // ever existed for a flight.
            if (e.boardSeen) {
            e.boardSeen = false;
            e.saved = false;
            e.lastPostedSig.clear();
            // Landing cleanup retires the whole plan: clear every field and do
            // NOT re-seed from the feed - the feed can still carry the landed
            // flight's old plan for a poll or two, and the next plan must come
            // from the shared board (API) only.
            e.callsign.clear();
            e.route.clear(); e.climb.clear(); e.level.clear(); e.dep.clear(); e.arr.clear(); e.squawk.clear();
            e.type = "IFR";
            e.autoSquawk = false;
            e.rejected.clear();
            e.note = "FPL CLEARED";
            }
        }
        return;
    }
    e.boardSeen = true;
    // Compare with the baseline the window was seeded from (or the last
    // synced record): only changed board fields are copied, so unsaved window
    // edits on the other fields survive. Every FPL field is covered.
    auto syncField = [&](const std::string& next, std::string& base, std::string& target,
                         bool allowEmpty, size_t cap) -> bool {
        const bool baseChanged = next != base;
        base = next;
        if (!baseChanged) return false;
        if (next.empty() && !allowEmpty) return false;
        std::string v = atc::fpwin::trimUpper(next);
        if (cap > 0 && v.size() > cap) v.resize(cap);
        if (v == target) return false; // echo of our own save / pick
        target = v;
        return true;
    };
    const bool sqChanged = rec.squawk != e.boardSquawk &&
        atc::fpwin::trimUpper(rec.squawk).substr(0, 4) != e.squawk;
    bool copied = false;
    // Last write wins. A PUBLISHED record is authoritative: a field cleared
    // on the board clears the window field too. A plain ops record (dep/arr/
    // squawk/FL from the board table, not published) never wipes the FPL
    // fields it does not carry (callsign/route/climb keep their values).
    const bool publishedPlan = rec.published == "1";
    copied |= syncField(rec.dep, e.boardDep, e.dep, true, 4);
    copied |= syncField(rec.arr, e.boardArr, e.arr, true, 4);
    copied |= syncField(rec.fl, e.boardFl, e.level, true, 6);
    copied |= syncField(rec.squawk, e.boardSquawk, e.squawk, true, 4);
    copied |= syncField(rec.callsign, e.boardCallsign, e.callsign, publishedPlan, 16);
    copied |= syncField(rec.route, e.boardRoute, e.route, publishedPlan, 64);
    copied |= syncField(rec.climb, e.boardClimb, e.climb, publishedPlan, 8);
    const std::string rules = atc::fpwin::trimUpper(rec.type);
    if (rules == "IFR" || rules == "VFR" || rules == "SVFR") {
        const std::string nextType = rules == "VFR" ? "VFR" : "IFR";
        if (rules != e.boardType && nextType != e.type) {
            e.type = nextType;
            copied = true;
        }
    }
    e.boardType = rec.type;
    const bool pubChanged = rec.published != e.boardPublished || rec.fplRev != e.boardFplRev ||
        rec.publishedBy != e.boardPublishedBy || rec.publishedAt != e.boardPublishedAt;
    e.boardPublished = rec.published; e.boardPublishedBy = rec.publishedBy;
    e.boardPublishedAt = rec.publishedAt; e.boardFplRev = rec.fplRev;
    if (pubChanged) {
        e.published = rec.published == "1";
        e.publishedBy = rec.publishedBy;
        e.publishedAt = rec.publishedAt;
        e.fplRev = rec.fplRev;
    }
    // Refresh the status note with the merged value; do not leave a stale
    // "SQUAWK CLEARED" / "DEP SET ..." from the earlier window edit.
    if (sqChanged) e.note = e.squawk.empty() ? atc::fpwin::kNoteCleared : atc::fpwin::kNoteSet;
    else if (copied) e.note.clear();
    e.boardSynced = true;
}

void App::fpOpenFor(const std::string& id) {
    const std::string key = atc::boardKey(id);
    if (key.empty()) return;
    fpOpen = key;
    fpEnsure(key);
    fpListOpen = 0;
    focusField = 0;
    if (!fpPlaced) {
        const bool besidePanel = aircraftPanelRect.valid() && aircraftPanelRect.w > 0.0f && aircraftPanelRect.x > 100.0f;
        const float fx = besidePanel ? aircraftPanelRect.x - atc::fpwin::kWindowW - 12.0f
            : (radarScopeRect.valid() ? radarScopeRect.cx() + 70.0f : 760.0f);
        const float fy = 132.0f;
        fpRect = Rect(fx, fy, atc::fpwin::kWindowW, atc::fpwin::kWindowH);
        fpPlaced = true;
    }
    fpClampRect();
    invalidate();
}

void App::fpSave() {
    if (fpOpen.empty()) return;
    FpEdit& e = fpEnsure(fpOpen);
    e.type = e.type == "VFR" ? "VFR" : "IFR";
    e.callsign = atc::fpwin::trimUpper(e.callsign);
    e.route = atc::fpwin::trimUpper(e.route);
    e.climb = atc::fpwin::trimUpper(e.climb);
    e.level = atc::fpwin::trimUpper(e.level);
    e.dep = atc::fpwin::trimUpper(e.dep).substr(0, 4);
    e.arr = atc::fpwin::trimUpper(e.arr).substr(0, 4);
    // Live squawk conflict check: every OTHER live aircraft's squawk counts,
    // with the window's own saved plan overriding the feed value.
    std::unordered_set<std::string> others;
    auto snap = snapshot();
    for (const auto& ac : snap->aircraft) {
        const std::string k1 = atc::boardKey(ac.key);
        const std::string k2 = atc::boardKey(ac.callsign);
        const std::string k3 = atc::boardKey(ac.filedCallsign);
        // Turn 31: fpOpen is the feed-id board key. The old test compared the
        // callsign key with it, so the aircraft's own squawk counted as "in
        // use" and a FL/DEP/ARR-only save auto-replaced it.
        if (k1 == fpOpen || k2 == fpOpen || k3 == fpOpen) continue;
        if (k1.empty() && k2.empty() && k3.empty()) continue;
        std::string sq = ac.squawk;
        auto oit = fpEdits.find(!k1.empty() ? k1 : k2);
        if (oit != fpEdits.end() && !oit->second.squawk.empty()) sq = oit->second.squawk;
        sq = atc::fpwin::trimUpper(sq);
        if (!sq.empty()) others.insert(sq);
    }
    auto res = atc::fpwin::editSquawk(e.squawk, others, fpOpen);
    e.squawk = res.value;
    e.autoSquawk = res.autoAssigned;
    e.rejected = res.rejected;
    e.note = res.ok ? (res.note + " · PUBLISHED") : res.note;
    e.saved = res.ok;
    if (res.ok) {
        // Idempotent double SAVE: the same plan is already on the board, so a
        // second click must neither re-post it nor bump its revision.
        const std::string sig = e.level + "|" + e.squawk + "|" + e.dep + "|" + e.arr + "|" + e.type + "|" +
                                e.callsign + "|" + e.route + "|" + e.climb;
        if (sig == e.lastPostedSig) { invalidate(); return; }
        e.lastPostedSig = sig;
        // Item 13: an FPL SAVE is a real shared-board edit on web and Windows.
        // Merge with the existing record (keep rwy/sid/stand/rmk/cleared), post
        // flightops: and overlay the values locally at once so the panel and
        // the datablock change immediately, before the next board poll.
        FlightOpsRecord rec;
        bool haveRecord = false;
        auto own = snap->flightBoard.find(fpOpen);
        if (own != snap->flightBoard.end()) { rec = own->second; haveRecord = true; }
        const std::string callKey = atc::boardKey(e.callsign);
        auto byCall = callKey.empty() ? snap->flightBoard.end() : snap->flightBoard.find(callKey);
        if (byCall != snap->flightBoard.end()) {
            if (!haveRecord) { rec = byCall->second; haveRecord = true; }
            else {
                if (rec.rwy.empty()) rec.rwy = byCall->second.rwy;
                if (rec.sid.empty()) rec.sid = byCall->second.sid;
                if (rec.stand.empty()) rec.stand = byCall->second.stand;
                if (rec.rmk.empty()) rec.rmk = byCall->second.rmk;
                if (rec.cleared.empty()) rec.cleared = byCall->second.cleared;
            }
        }
        rec.fl = e.level;
        rec.squawk = e.squawk;
        rec.dep = e.dep;
        rec.arr = e.arr;
        rec.type = e.type;
        rec.callsign = e.callsign;
        rec.route = e.route;
        rec.climb = e.climb;
        // Every accepted FPL SAVE publishes the plan (server stamps the final
        // PUBLISHED metadata from the session identity).
        rec.published = "1";
        rec.publishedBy = "FPL";
        rec.publishedAt = std::to_string((long long)time(nullptr) * 1000);
        rec.fplRev = rec.fplRev + 1;
        e.published = true;
        e.publishedBy = "FPL";
        e.publishedAt = rec.publishedAt;
        e.fplRev = rec.fplRev;
        rec.by = "FPL";
        rec.updatedAt = (long long)GetTickCount64();
        auto cleanBar = [](std::string value) {
            std::string out;
            for (unsigned char c : value) {
                if (c == '|') continue;
                out.push_back((char)std::toupper(c));
            }
            return trim(out);
        };
        // Turn 31: one canonical key - the feed-id board key the web FPL
        // window and savePanelOps use. Posting under the callsign created a
        // second board record for the same aircraft.
        const std::string postKey = fpOpen;
        postCommand("flightops:" + postKey + "|" + cleanBar(rec.fl) + "|" + cleanBar(rec.squawk) + "|" +
                    cleanBar(rec.dep) + "|" + cleanBar(rec.arr) + "|" + cleanBar(rec.rwy) + "|" +
                    cleanBar(rec.sid) + "|" + cleanBar(rec.stand) + "|" + cleanBar(rec.rmk) + "|" +
                    cleanBar(rec.cleared) + "|" + cleanBar(rec.type) + "|" + cleanBar(rec.callsign) + "|" +
                    cleanBar(rec.route) + "|" + cleanBar(rec.climb) + "|1");
        localBoardEdits[postKey] = {rec, GetTickCount64()};
        ++boardOverlayRev;
    }
    invalidate();
}

void App::savePanelOps() {
    if (selected.empty()) return;
    auto snap = snapshot();
    auto found = std::find_if(snap->aircraft.begin(), snap->aircraft.end(), [&](const Aircraft& ac) {
        return ac.key == selected || ac.callsign == selected;
    });
    Aircraft boardOnly;
    const Aircraft* target = found != snap->aircraft.end() ? &*found : nullptr;
    if (!target && boardSelection &&
        (boardSelection->key == selected || boardSelection->callsign == selected)) {
        target = &*boardSelection;
    }
    if (!target) {
        // A filed-only row clicked on the board has no live Aircraft entry.
        // Rebuild the same minimal target here if the panel was opened from a
        // stale snapshot; the server still owns the actual strip.
        const std::string wanted = atc::boardKey(selected);
        if (wanted.empty()) return;
        for (const auto& row : snap->board) {
            if (atc::boardKey(row.callsign) != wanted) continue;
            boardOnly.key = wanted;
            boardOnly.callsign = row.callsign;
            boardOnly.filedCallsign = row.callsign;
            boardOnly.type = row.aircraft;
            boardOnly.dep = row.dep;
            boardOnly.arr = row.arr;
            boardOnly.route = row.route;
            boardOnly.rules = row.rules;
            boardOnly.player = row.player;
            boardOnly.level = row.level;
            boardOnly.boardOnly = true;
            boardSelection = boardOnly;
            target = &*boardSelection;
            break;
        }
    }
    if (!target) return;
    const std::string key = atc::boardKey(target->key.empty() ? target->callsign : target->key);
    if (key.empty()) return;
    auto draft = panelOpsDrafts.find(selected);
    PanelOpsDraft values;
    if (draft != panelOpsDrafts.end()) values = draft->second;
    auto record = snap->flightBoard.find(key);
    if (record != snap->flightBoard.end()) {
        if (draft == panelOpsDrafts.end()) {
            values.level = record->second.fl;
            values.squawk = record->second.squawk;
            values.rwy = record->second.rwy;
            values.sid = record->second.sid;
            values.stand = record->second.stand;
            values.rmk = record->second.rmk;
            values.cleared = record->second.cleared == "1";
        }
    }
    auto clean = [](std::string value) {
        std::string out;
        for (unsigned char c : value) {
            if (c == '|') continue;
            out.push_back((char)std::toupper(c));
        }
        return trim(out);
    };
    const std::string squawk = clean(values.squawk);
    postCommand("flightops:" + key + "|" + clean(values.level) + "|" + squawk + "|" +
                target->dep + "|" + target->arr + "|" + clean(values.rwy) + "|" + clean(values.sid) +
                "|" + clean(values.stand) + "|" + clean(values.rmk) + "|" +
                (values.cleared ? "1" : "") + "|" + clean(target->type));
    toastMessage("Saving the shared flight strip…");
}

std::vector<std::string> App::panelPhrases(const Aircraft& ac) {
    std::vector<std::string> phrases;
    const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
    if (callsign.empty()) return phrases;
    wchar_t altitude[32];
    swprintf(altitude, 32, L"%d", ac.altitude);
    wchar_t heading[16];
    swprintf(heading, 16, L"%03d", ac.heading);
    const std::string alt = wideToUtf8(altitude);
    const std::string hdg = wideToUtf8(heading);

    phrases.push_back(callsign + ", radar contact, maintain " + alt + " feet.");
    phrases.push_back(callsign + ", turn heading " + hdg + ", maintain " + alt + " feet.");
    phrases.push_back(callsign + ", speed " + std::to_string(ac.speed) + " knots.");

    std::string runway = approachRunway;
    if (runway.empty() && !ac.arr.empty()) {
        const auto* field = runwaydata::findAirport(ac.arr.c_str());
        if (field && field->count > 0) runway = field->runways[0];
    }
    if (!runway.empty()) phrases.push_back(callsign + ", expect runway " + runway + ".");

    auto board = snapshot();
    const auto record = board->flightBoard.find(atc::boardKey(ac.key));
    if (record != board->flightBoard.end() && !record->second.squawk.empty()) {
        phrases.push_back(callsign + ", squawk " + record->second.squawk + ", ident.");
    } else if (!ac.squawk.empty()) {
        phrases.push_back(callsign + ", squawk " + ac.squawk + ", ident.");
    }
    return phrases;
}

void App::copyPanelPhrase(int index) {
    auto snap = snapshot();
    auto found = std::find_if(snap->aircraft.begin(), snap->aircraft.end(), [&](const Aircraft& ac) {
        return ac.key == selected || ac.callsign == selected;
    });
    if (found == snap->aircraft.end()) return;
    auto phrases = panelPhrases(*found);
    if (index < 0 || index >= (int)phrases.size()) return;
    copyToClipboard(utf8ToWide(phrases[(size_t)index]));
    toastMessage("Phrase copied: " + phrases[(size_t)index]);
}

} // namespace atc
