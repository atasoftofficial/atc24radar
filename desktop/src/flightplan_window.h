#pragma once
// Turn 27: shared Flight Plan edit rules. This header mirrors
// src/flightPlanEdit.js exactly: live squawk conflict check, deterministic
// auto squawk, invalid input rejection, window clamping and the DEP/ARR
// airport list lookups.
// Turn 29: window geometry, the field list, the note strings and the named
// focus ids live here once so the window draw, the action handlers and the
// hidden self-test never repeat a magic number or a string.
#include <algorithm>
#include <cctype>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

namespace atc {
namespace fpwin {

// Window geometry (web FP_WINDOW_INSETS / #fp-window CSS use the same values).
inline constexpr float kWindowW = 330.0f;
inline constexpr float kWindowH = 262.0f;
inline constexpr float kWindowMargin = 8.0f;
inline constexpr float kWindowInsetTop = 54.0f;     // top bar 46 + 8
inline constexpr float kWindowInsetBottom = 36.0f;  // bottom bar 28 + 8

// Named App::focusField ids for the Flight Plan fields (61..67 on the wire).
enum FieldFocus : int {
    FocusFpCallsign = 61,
    FocusFpRoute = 62,
    FocusFpClimb = 63,
    FocusFpLevel = 64,
    FocusFpDep = 65,
    FocusFpArr = 66,
    FocusFpSquawk = 67,
};
inline bool isFpFocus(int focus) { return focus >= FocusFpCallsign && focus <= FocusFpSquawk; }

// Squawk note strings (web editSquawk returns the same text).
inline constexpr const char* kNoteCleared = "SQUAWK CLEARED";
inline constexpr const char* kNoteNeedsDigits = "SQUAWK NEEDS 4 DIGITS 0-7";
inline constexpr const char* kNoteInUsePrefix = "SQUAWK ";
inline constexpr const char* kNoteInUseMid = " IN USE - AUTO ";
inline constexpr const char* kNoteSet = "SQUAWK SET";
inline constexpr const char* kNoteDepSet = "DEP SET ";
inline constexpr const char* kNoteArrSet = "ARR SET ";

inline const std::vector<std::string>& airports() {
    static const std::vector<std::string> list = {"IBTH", "IGAR", "IGRV", "ISAU", "IPPH", "IRFD", "ITKO", "IBLT"};
    return list;
}

inline std::string trimUpper(const std::string& raw) {
    size_t a = 0, b = raw.size();
    while (a < b && std::isspace((unsigned char)raw[a])) ++a;
    while (b > a && std::isspace((unsigned char)raw[b - 1])) --b;
    std::string out;
    out.reserve(b - a);
    for (size_t i = a; i < b; ++i) out.push_back((char)std::toupper((unsigned char)raw[i]));
    return out;
}

inline bool allowsChar(int focus, char raw) {
    const unsigned char c = (unsigned char)raw;
    switch (focus) {
        case FocusFpSquawk: return std::isdigit(c) != 0;
        case FocusFpDep:
        case FocusFpArr: return std::isalpha(c) != 0;
        case FocusFpCallsign: return std::isalnum(c) != 0 || c == ' ' || c == '_' || c == '-';
        case FocusFpRoute: return std::isalnum(c) != 0 || c == ' ' || c == '.' || c == '/' || c == '_' || c == '-';
        case FocusFpClimb:
        case FocusFpLevel: return std::isalnum(c) != 0;
        default: return false;
    }
}

inline bool validSquawk(const std::string& v) {
    if (v.size() != 4) return false;
    for (char c : v) {
        if (c < '0' || c > '7') return false;
    }
    return true;
}

// Deterministic four-digit octal squawk generator (same LCG as the web
// module), so the same aircraft and the same used set give the same auto
// squawk on both clients.
inline std::string generateSquawk(unsigned seed, const std::unordered_set<std::string>& used) {
    unsigned x = seed ? seed : 1u;
    for (int attempt = 0; attempt < 4096; ++attempt) {
        x = x * 1664525u + 1013904223u;
        unsigned v = x >> 8;
        int d0 = 1 + (int)(v % 7u);
        v /= 7u;
        int d1 = (int)(v % 8u);
        v /= 8u;
        int d2 = (int)(v % 8u);
        v /= 8u;
        int d3 = (int)(v % 8u);
        std::string s;
        s.push_back((char)('0' + d0));
        s.push_back((char)('0' + d1));
        s.push_back((char)('0' + d2));
        s.push_back((char)('0' + d3));
        if (!used.count(s)) return s;
    }
    for (int n = 0; n < 4096; ++n) {
        int d0 = 1 + (n % 7), d1 = (n / 7) % 8, d2 = (n / 56) % 8, d3 = (n / 448) % 8;
        std::string s;
        s.push_back((char)('0' + d0));
        s.push_back((char)('0' + d1));
        s.push_back((char)('0' + d2));
        s.push_back((char)('0' + d3));
        if (!used.count(s)) return s;
    }
    return "7000";
}

inline unsigned seedFor(const std::string& key) {
    unsigned h = 2166136261u;
    for (char c : key) {
        h ^= (unsigned char)std::toupper((unsigned char)c);
        h *= 16777619u;
    }
    return (h & 0x7fffffffu) | 1u;
}

struct SquawkEdit {
    bool ok = false;
    bool autoAssigned = false;
    std::string value;
    std::string rejected;
    std::string note;
};

inline SquawkEdit editSquawk(const std::string& rawInput, const std::unordered_set<std::string>& otherSquawks,
                             const std::string& key) {
    SquawkEdit r;
    const std::string in = trimUpper(rawInput);
    if (in.empty()) {
        r.ok = true;
        r.value = "";
        r.note = kNoteCleared;
        return r;
    }
    if (!validSquawk(in)) {
        r.ok = false;
        r.value = in;
        r.rejected = in;
        r.note = kNoteNeedsDigits;
        return r;
    }
    if (otherSquawks.count(in)) {
        std::unordered_set<std::string> used = otherSquawks;
        used.insert(in);
        const std::string gen = generateSquawk(seedFor(key), used);
        r.ok = true;
        r.autoAssigned = true;
        r.value = gen;
        r.rejected = in;
        r.note = std::string(kNoteInUsePrefix) + in + kNoteInUseMid + gen;
        return r;
    }
    r.ok = true;
    r.value = in;
    r.note = kNoteSet;
    return r;
}

inline int listIndex(const std::string& value, const std::vector<std::string>& list) {
    const std::string v = trimUpper(value);
    if (v.empty()) return -1;
    for (size_t i = 0; i < list.size(); ++i) {
        if (list[i].rfind(v, 0) == 0) return (int)i;
    }
    return -1;
}

inline std::string listSel(const std::string& value, const std::vector<std::string>& list) {
    const int i = listIndex(value, list);
    return i >= 0 ? list[(size_t)i] : std::string();
}

inline std::pair<float, float> clampWindow(float x, float y, float w, float h, float vw, float vh,
                                           float margin = 8.0f) {
    const float maxX = std::max(margin, vw - w - margin);
    const float maxY = std::max(margin, vh - h - margin);
    float cx = x;
    if (cx < margin) cx = margin;
    if (cx > maxX) cx = maxX;
    float cy = y;
    if (cy < margin) cy = margin;
    if (cy > maxY) cy = maxY;
    return {cx, cy};
}

// The Flight Plan window clamp: between the top bar and the bottom bar with
// kWindowMargin on the sides. Same result as the web clampWindowPos(...,
// FP_WINDOW_INSETS). Kept as one function so App::fpClampRect has no magic
// numbers and no dead arguments.
inline std::pair<float, float> clampWindowToBars(float x, float y, float w, float h, float vw, float vh) {
    const float maxX = std::max(kWindowMargin, vw - w - kWindowMargin);
    const float maxY = std::max(kWindowInsetTop, vh - kWindowInsetBottom - h);
    float cx = std::min(std::max(x, kWindowMargin), maxX);
    float cy = std::min(std::max(y, kWindowInsetTop), maxY);
    return {cx, cy};
}

} // namespace fpwin
} // namespace atc
