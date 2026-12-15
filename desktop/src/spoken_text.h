// =====================================================================
// ATASOFT ATC24 Radar - spoken text for the Windows voice
// ---------------------------------------------------------------------
// A direct port of the website's speech layer, so the SAPI voice and the
// browser's speechSynthesis say the same words:
//
//   src/airlineSpeech.js  expandAirlineCallsigns()  DAL1234 -> Delta one two three four
//   src/arrivalBriefing.js spokenIcao()             IBTH    -> Barthelemy
//   src/voice.js          expandForSpeech()         whole sentence, in order
//   src/arrivalBriefing.js buildAtisBroadcast()     FAA-style ATIS readback
//
// The rule from the website is preserved exactly:
//   * a known airport code is read as its short local name (IBTH -> Barthelemy);
//   * an unknown code is never read as bare letters, but in the NATO alphabet;
//   * a registered airline designator uses its radio name (BAW -> Speedbird),
//     an unregistered one is spelled in NATO letters (ZZZ123 -> Zulu Zulu Zulu
//     one two three), and a 4-6 letter operator code is always spelled
//     (EXEC1F -> Echo X-ray Echo Charlie one Foxtrot).
// =====================================================================
#pragma once

#include "app.h"
#include "airline_data.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <regex>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace atc {
namespace spoken {

inline std::string upperAscii(std::string value) {
    for (char& c : value) c = (char)std::toupper((unsigned char)c);
    return value;
}

inline std::string trimCopy(const std::string& value) {
    size_t start = value.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return {};
    size_t end = value.find_last_not_of(" \t\r\n");
    return value.substr(start, end - start + 1);
}

// One letter as its NATO word ("K" -> "Kilo").
inline std::string natoLetter(char c) {
    switch (std::toupper((unsigned char)c)) {
        case 'A': return "Alpha"; case 'B': return "Bravo"; case 'C': return "Charlie";
        case 'D': return "Delta"; case 'E': return "Echo"; case 'F': return "Foxtrot";
        case 'G': return "Golf"; case 'H': return "Hotel"; case 'I': return "India";
        case 'J': return "Juliett"; case 'K': return "Kilo"; case 'L': return "Lima";
        case 'M': return "Mike"; case 'N': return "November"; case 'O': return "Oscar";
        case 'P': return "Papa"; case 'Q': return "Quebec"; case 'R': return "Romeo";
        case 'S': return "Sierra"; case 'T': return "Tango"; case 'U': return "Uniform";
        case 'V': return "Victor"; case 'W': return "Whiskey"; case 'X': return "X-ray";
        case 'Y': return "Yankee"; case 'Z': return "Zulu";
        default: return std::string(1, c);
    }
}

inline std::string digitWord(char c) {
    switch (c) {
        case '0': return "zero"; case '1': return "one"; case '2': return "two";
        case '3': return "three"; case '4': return "four"; case '5': return "five";
        case '6': return "six"; case '7': return "seven"; case '8': return "eight";
        case '9': return "nine";
        default: return std::string(1, c);
    }
}

// spokenDigits() on the website: every character, digit by digit.
inline std::string digits(const std::string& value) {
    std::string out;
    for (char c : value) {
        if (!out.empty()) out += ' ';
        out += digitWord(c);
    }
    return out;
}

// spokenNato() on the website: letters and digits one by one.
inline std::string natoWord(const std::string& value) {
    std::string out;
    for (char c : value) {
        if (c == '-' || c == '_' || c == '/' || c == ' ') {
            if (!out.empty() && out.back() != ' ') out += ' ';
            continue;
        }
        if (!out.empty() && out.back() != ' ') out += ' ';
        out += std::isalpha((unsigned char)c) ? natoLetter(c) : digitWord(c);
    }
    while (!out.empty() && out.back() == ' ') out.pop_back();
    return out;
}

// Three-letter tokens followed by digits that are NOT airline designators
// (src/airlineSpeech.js NON_AIRLINE_CODES): QNH1013, RWY25, HDG090...
inline const std::unordered_set<std::string>& nonAirlineCodes() {
    static const std::unordered_set<std::string> codes = {
        "ADF", "AGL", "ALT", "APP", "APU", "ATC", "BKN", "CLB", "CLR",
        "CTR", "DEL", "DES", "DEW", "DME", "ENG", "ETA", "FAF",
        "FEW", "FPL", "FPM", "GND", "HDG", "IAF", "IAP", "IAS", "IFR",
        "ILS", "LOC", "MAP", "MDA", "MET", "MSL", "NDB", "NSC", "OAT",
        "OBS", "OVC", "PAX", "QDM", "QDR", "QFE", "QNE", "QNH", "QTE",
        "QTF", "RNP", "RVR", "RWY", "SCT", "SID", "SIG", "SKC", "SPD",
        "TAF", "TAS", "TCH", "TRL", "TWR", "UTC", "VFR", "VIS", "VOR",
        "VRB",
    };
    return codes;
}

// src/airlineSpeech.js AIRLINE_TELEPHONY: a radio name is not always the
// display name (BAW is Speedbird, not British Airways).
inline const std::unordered_map<std::string, std::string>& airlineTelephony() {
    static const std::unordered_map<std::string, std::string> telephony = {
        {"EIN", "Shamrock"}, {"ACA", "Air Canada"}, {"AAL", "American"},
        {"BAW", "Speedbird"}, {"DAL", "Delta"}, {"EZY", "Easy"},
        {"JBU", "JetBlue"}, {"QFA", "Qantas"}, {"QTR", "Qatari"},
        {"SAS", "Scandinavian"}, {"NKS", "Spirit"}, {"THY", "Turkish"},
        {"RYS", "Ryanair"}, {"AFR", "Air France"}, {"CFG", "Condor"},
        {"LOT", "Lot"}, {"DLH", "Lufthansa"}, {"UAE", "Emirates"},
        {"KAL", "Korean Air"}, {"EXS", "Channex"}, {"RYR", "Ryanair"},
        {"SWA", "Southwest"}, {"TOM", "T U I"}, {"KLM", "K L M"},
        {"BTI", "Air Baltic"}, {"SIA", "Singapore"}, {"CPA", "Cathay"},
        {"THA", "Thai"}, {"ANZ", "New Zealand"}, {"NYT", "New York"},
        {"SWR", "Swiss"}, {"UAL", "United"}, {"WAD", "Waddington"},
        {"BGA", "British Global"}, {"BEE", "Jersey"}, {"FDX", "FedEx"},
        {"UPS", "U P S"}, {"DHV", "Worldstar"}, {"GPG", "Golf Papa Golf"},
        {"ADB", "Antonov"}, {"PAA", "Clipper"}, {"IBE", "Iberia"},
        {"BRO", "Broadsword"}, {"PTC", "Pacific Coastal"}, {"CEB", "Cebu Pacific"},
        {"AFL", "Aeroflot"}, {"AZU", "Azul"}, {"ETD", "Etihad"},
        {"PAL", "Philippine"}, {"ABY", "Air Arabia"}, {"PGT", "SunTurk"},
        {"TKJ", "Anatolia"}, {"ASA", "Alaska"},
    };
    return telephony;
}

inline std::string plainAirlineName(std::string value) {
    static const std::regex suffixes(
        "\\b(?:Airlines?|Airways|Air Lines|Aviation|Air Depot)\\b", std::regex::icase);
    static const std::regex airWord("\\bAir\\b", std::regex::icase);
    static const std::regex spaces("\\s+");
    value = std::regex_replace(value, suffixes, " ");
    value = std::regex_replace(value, airWord, " ");
    value = std::regex_replace(value, spaces, " ");
    return trimCopy(value);
}

inline bool isThreeLetters(const std::string& code) {
    if (code.size() != 3) return false;
    for (char c : code) if (!std::isalpha((unsigned char)c)) return false;
    return true;
}

// The spoken form of an airline ICAO designator. Registered codes use their
// radio name; an unknown three-letter code falls back to the NATO alphabet.
inline std::string airlineCode(const std::string& value) {
    const std::string code = upperAscii(trimCopy(value));
    if (!isThreeLetters(code)) return code;
    const auto& telephony = airlineTelephony();
    const auto known = telephony.find(code);
    if (known != telephony.end()) return known->second;
    if (nonAirlineCodes().count(code)) return code;
    for (int i = 0; i < airlinedata::CALLSIGN_COUNT; ++i) {
        if (code != airlinedata::CALLSIGNS[i].value) continue;
        const std::string name = plainAirlineName(airlinedata::nameFor(airlinedata::CALLSIGNS[i].carrier));
        if (!name.empty()) return name;
        break;
    }
    return natoWord(code);
}

}  // namespace spoken
}  // namespace atc

// ---------------------------------------------------------------------
// Regex helper: rebuild a string, replacing every match through `fn`.
// ---------------------------------------------------------------------
namespace atc {
namespace spoken {

template <typename Fn>
std::string replaceMatches(const std::string& text, const std::regex& pattern, Fn fn) {
    std::string out;
    size_t last = 0;
    for (std::sregex_iterator it(text.begin(), text.end(), pattern), end; it != end; ++it) {
        const std::smatch& match = *it;
        const size_t position = (size_t)match.position();
        out.append(text, last, position - last);
        out += fn(match);
        last = position + (size_t)match.length();
    }
    out.append(text, last, std::string::npos);
    return out;
}

// ---------------------------------------------------------------------
// src/airlineSpeech.js expandAirlineCallsigns()
// ---------------------------------------------------------------------
inline std::string expandAirlineCallsigns(const std::string& text) {
    if (text.empty()) return text;
    // A US registration: N642AT is "November six four two Alpha Tango".
    static const std::regex registration("\\b[Nn](\\d{1,4})([A-Za-z]{1,2})\\b");
    std::string out = replaceMatches(text, registration, [](const std::smatch& match) {
        return "November " + digits(match[1].str()) + " " + natoWord(match[2].str());
    });
    // A short carrier/registration code before a flight number: SB-78 is
    // "Sierra Bravo seven eight". Two letters only: DAL-123 is an airline
    // designator and stays with the rule below. Aircraft type prefixes
    // (IL-76, TU-154, AN-24) are not callsigns and stay untouched.
    static const std::unordered_set<std::string> aircraftTypePrefixes = {
        "IL", "TU", "AN", "YK", "SU", "MD", "DH", "AT", "CR", "ER",
        "RJ", "LJ", "PA", "CJ", "BE", "BN", "DO", "DV", "SF", "EM",
    };
    static const std::regex shortCarrier("\\b([A-Za-z]{2})-(\\d{1,4})([A-Za-z]{0,2})\\b");
    out = replaceMatches(out, shortCarrier, [](const std::smatch& match) {
        if (aircraftTypePrefixes.count(upperAscii(match[1].str()))) return match[0].str();
        const std::string suffix = match[3].str();
        const std::string tail = suffix.empty() ? std::string() : " " + natoWord(suffix);
        return natoWord(match[1].str()) + " " + digits(match[2].str()) + tail;
    });
    static const std::regex callsign(
        "\\b([A-Za-z]{3})([-\\s_/]?)(\\d{1,4})([A-Za-z]{0,2})\\b");
    out = replaceMatches(out, callsign, [](const std::smatch& match) {
        const std::string code = upperAscii(match[1].str());
        const bool registered = airlineTelephony().count(code) > 0;
        if (!registered && nonAirlineCodes().count(code)) return match[0].str();
        const std::string airline = registered ? airlineCode(code) : natoWord(code);
        const std::string suffix = match[4].str();
        const std::string tail = suffix.empty() ? std::string() : " " + natoWord(suffix);
        std::string result = airline + " " + digits(match[3].str()) + tail;
        // "DAL 2103" keeps one space, not two.
        return trimCopy(result);
    });

    // A callsign can also start with a four-to-six-letter operator code and
    // still not be an airline designator: EXEC1F is read one letter at a time.
    static const std::regex operatorCode("\\b([A-Z]{4,6})(\\d{1,4})([A-Z]{0,2})\\b");
    out = replaceMatches(out, operatorCode, [](const std::smatch& match) {
        const std::string suffix = match[3].str();
        const std::string tail = suffix.empty() ? std::string() : " " + natoWord(suffix);
        return natoWord(match[1].str()) + " " + digits(match[2].str()) + tail;
    });

    // A bare registered code ("DAL") is expanded too; a bare unknown code is
    // not, because three letters alone are more likely a fix or an abbreviation.
    static const std::regex bareCode("\\b([A-Z]{3})\\b");
    return replaceMatches(out, bareCode, [](const std::smatch& match) {
        const std::string code = match[1].str();
        const auto& telephony = airlineTelephony();
        const auto known = telephony.find(code);
        if (known != telephony.end()) return known->second;
        return match[0].str();
    });
}

// ---------------------------------------------------------------------
// src/arrivalBriefing.js: a code is not a name
// ---------------------------------------------------------------------
inline std::string naturalAirportName(const std::string& value) {
    static const std::regex prefix("^(?:Greater|Saint|St\\.?|Air Base|RAF|Al)\\s+",
                                   std::regex::icase);
    static const std::regex suffix(
        "\\s+(?:International|Intl\\.?|Airport|Airfield|AFB|Air Force Base|Air Base)$",
        std::regex::icase);
    const std::string original = trimCopy(value);
    if (original.empty()) return {};
    std::string reduced = std::regex_replace(original, prefix, "");
    reduced = std::regex_replace(reduced, suffix, "");
    reduced = trimCopy(reduced);
    return reduced.empty() ? original : reduced;
}

// Airports that live only in the ATIS/roster feed, plus the published names
// that are not the local label (src/arrivalBriefing.js overrides).
inline const std::unordered_map<std::string, std::string>& airportOverrides() {
    static const std::unordered_map<std::string, std::string> overrides = {
        {"IPPH", "Perth"}, {"IBRD", "Bird Island"}, {"IKFL", "Keflavik"},
        {"ITEY", "Pingeyri"}, {"ITRC", "Training Centre"}, {"ICCC", "Center"},
    };
    return overrides;
}

// A centre code publishes a station, not a field: say the field it covers.
inline std::string centreField(const std::string& code) {
    static const std::unordered_map<std::string, std::string> fields = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
        {"IRCC", "IRFD"}, {"IZCC", "IZOL"}, {"ISCC", "ISAU"},
    };
    const auto found = fields.find(code);
    return found == fields.end() ? std::string() : found->second;
}

inline std::string airportName(const std::string& value) {
    const std::string code = upperAscii(trimCopy(value));
    const auto& overrides = airportOverrides();
    const auto override = overrides.find(code);
    if (override != overrides.end()) return override->second;
    std::string field = centreField(code);
    if (field.empty()) field = code;
    if (const AirportPoint* point = findAirport(field)) {
        if (point->name && *point->name) return naturalAirportName(point->name);
    }
    return {};
}

// A four-letter code with a known field is its spoken name; anything else is
// spelled in the NATO alphabet, never as bare letters.
inline std::string icao(const std::string& value) {
    const std::string text = upperAscii(trimCopy(value));
    static const std::regex codeShape("^[A-Z0-9]{1,4}(?:[-\\s][A-Z0-9]{1,4})*$");
    static const std::regex fourLetters("^[A-Z]{4}$");
    if (std::regex_match(text, codeShape)) {
        if (std::regex_match(text, fourLetters)) {
            const std::string name = airportName(text);
            if (!name.empty()) return name;
        }
        return natoWord(text);
    }
    return text;
}

inline std::string positionWord(const std::string& role) {
    const std::string word = upperAscii(role);
    if (word == "TWR") return "Tower";
    if (word == "GND") return "Ground";
    if (word == "CTR") return "Center";
    if (word == "APP") return "Approach";
    if (word == "DEL") return "Delivery";
    return role;
}

// ---------------------------------------------------------------------
// src/callsignSpeech.js: deterministic callsign reading.
//   TAWJY     -> Tango Alfa Whiskey Juliett Yankee
//   N56T82    -> November Five Six Tango Eight Two
//   delta-64h -> Delta sixty four Hotel (Delta sixty four Heavy if heavy)
// ---------------------------------------------------------------------
inline std::string callsignNumberWord(int value) {
    static const char* ones[] = {"zero", "one", "two", "three", "four", "five", "six",
        "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
        "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"};
    static const char* tens[] = {"", "", "twenty", "thirty", "forty", "fifty", "sixty",
        "seventy", "eighty", "ninety"};
    value = std::clamp(value, 0, 9999);
    if (value < 20) return ones[value];
    if (value < 100) {
        std::string out = tens[value / 10];
        if (value % 10) out += std::string(" ") + ones[value % 10];
        return out;
    }
    if (value < 1000) {
        std::string out = std::string(ones[value / 100]) + " hundred";
        if (value % 100) out += " " + callsignNumberWord(value % 100);
        return out;
    }
    std::string out = callsignNumberWord(value / 1000) + " thousand";
    if (value % 1000) out += " " + callsignNumberWord(value % 1000);
    return out;
}

inline bool isHeavyType(const std::string& type) {
    std::string code;
    for (char c : upperAscii(type)) if (std::isalnum((unsigned char)c)) code += c;
    if (code.empty()) return false;
    static const std::unordered_set<std::string> exact = {
        "A388", "A225", "B748", "B744", "B742", "B741", "B77W", "B772", "B773",
        "B778", "B779", "A332", "A333", "A339", "A342", "A343", "A345", "A346",
        "A359", "A35K", "B788", "B789", "B78X", "C5M", "C17", "MD11", "DC10",
        "IL76", "AN124", "AN225", "A400"};
    if (exact.count(code)) return true;
    static const char* prefixes[] = {"A33", "A34", "A35", "A38", "B74", "B77", "B78", "C5", "AN12", "IL76"};
    for (const char* prefix : prefixes) if (code.rfind(prefix, 0) == 0) return true;
    return false;
}

inline std::string spokenCallsignText(const std::string& value, bool heavy = false) {
    const std::string original = trimCopy(value);
    if (original.empty()) return {};
    const std::string upper = upperAscii(original);
    const std::regex airlineShape("^[A-Z]{3}[0-9]{1,4}[A-Z]?$");
    if (std::regex_match(upper, airlineShape)) {
        std::string spoken = expandAirlineCallsigns(upper);
        if (heavy) {
            const std::string tail = " Hotel";
            if (spoken.size() > tail.size() && spoken.compare(spoken.size() - tail.size(), tail.size(), tail) == 0)
                spoken.replace(spoken.size() - tail.size(), tail.size(), " Heavy");
            else if (spoken.find("Heavy") == std::string::npos) spoken += " Heavy";
        }
        return spoken;
    }

    const std::regex filedShape("^([A-Z]{2,6})-?([0-9]{1,4})([A-Z])?$");
    std::smatch m;
    const bool hasLower = std::any_of(original.begin(), original.end(), [](unsigned char c) { return std::islower(c); });
    if (std::regex_match(upper, m, filedShape) && (original.find('-') != std::string::npos || hasLower)) {
        std::string base = m[1].str();
        for (char& c : base) c = (char)std::tolower((unsigned char)c);
        if (!base.empty()) base[0] = (char)std::toupper((unsigned char)base[0]);
        std::string out = base + " " + callsignNumberWord(std::stoi(m[2].str()));
        if (m[3].matched) {
            const std::string suffix = m[3].str();
            out += " " + (suffix == "H" ? (heavy ? std::string("Heavy") : std::string("Hotel")) : natoWord(suffix));
        } else if (heavy) {
            out += " Heavy";
        }
        return out;
    }

    // Mixed tokens the airline table knows (EXEC1F) keep that reading.
    const std::string expanded = expandAirlineCallsigns(upper);
    if (!expanded.empty() && expanded != upper) {
        if (heavy && expanded.find("Heavy") == std::string::npos) return expanded + " Heavy";
        return expanded;
    }

    if (upper.size() >= 2 && upper.size() <= 8 &&
        std::all_of(upper.begin(), upper.end(), [](unsigned char c) { return std::isupper(c); })) {
        return natoWord(upper);
    }

    std::string out;
    for (char raw : upper) {
        unsigned char c = (unsigned char)raw;
        std::string word;
        if (std::isalpha(c)) word = natoWord(std::string(1, raw));
        else if (std::isdigit(c)) {
            static const char* digits[] = {"Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"};
            word = digits[raw - '0'];
        }
        if (word.empty()) continue;
        if (!out.empty()) out += ' ';
        out += word;
    }
    if (heavy && out.find("Heavy") == std::string::npos) out += " Heavy";
    return out;
}

inline bool isCallsignLike(const std::string& value) {
    const std::string text = trimCopy(value);
    if (text.empty() || text.find_first_of(" \t\r\n") != std::string::npos) return false;
    const std::string upper = upperAscii(text);
    static const std::unordered_set<std::string> words = {
        "ATIS", "WIND", "INFO", "TRAFFIC", "CAUTION", "WARNING", "CLEARED", "CONTACT",
        "TOWER", "GROUND", "CENTER", "APPROACH", "DELIVERY", "EMERGENCY", "CONFLICT",
        "RUNWAY", "TAXIWAY", "HOLD", "SHORT"};
    if (words.count(upper)) return false;
    const std::regex letters("^[A-Z]{2,8}$");
    const std::regex mixed("^[A-Z0-9-]{3,12}$");
    if (std::regex_match(upper, letters)) return true;
    return std::regex_match(upper, mixed) &&
           upper.find_first_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ") != std::string::npos &&
           upper.find_first_of("0123456789") != std::string::npos;
}

// ---------------------------------------------------------------------
// src/voice.js expandForSpeech(): the exact order the website applies.
// ---------------------------------------------------------------------
inline std::string expandForSpeech(const std::string& text) {
    if (text.empty()) return text;
    if (isCallsignLike(text)) return spokenCallsignText(trimCopy(text));
    // "CPA" in a traffic card is the closest point of approach, not Cathay.
    static const std::regex cpaWord("\\bCPA\\b");
    std::string out = expandAirlineCallsigns(std::regex_replace(text, cpaWord, "closest approach"));

    // The advice arrow is a printed separator, not a word: "-> 1.2 NM" reads
    // "to 1.2 NM", never "greater than". Must match src/voice.js.
    for (size_t at = out.find("->"); at != std::string::npos; at = out.find("->", at)) {
        out.replace(at, 2, "to");
        at += 2;
    }

    // A position label such as IRFD_TWR is read as "Rockford Tower".
    static const std::regex position(
        "\\b([A-Z]{4})_(TWR|GND|CTR|APP|DEL)\\b");
    out = replaceMatches(out, position, [](const std::smatch& match) {
        return icao(match[1].str()) + " " + positionWord(match[2].str());
    });

    // Hyphenated letter codes are always spelled: A-B -> Alpha Bravo.
    static const std::regex hyphenated("\\b([A-Z]{1,4}(?:-[A-Z]{1,4})+)\\b");
    out = replaceMatches(out, hyphenated, [](const std::smatch& match) {
        const std::string code = match[1].str();
        const std::string spoken = icao(code);
        return spoken == code ? match[0].str() : spoken;
    });

    // A bare airport/centre code uses its spoken name when known, and NATO
    // letters when unknown. ATIS, WIND and INFO are words, not codes.
    static const std::regex bareCode("\\b([A-Z]{4})\\b");
    out = replaceMatches(out, bareCode, [](const std::smatch& match) {
        const std::string code = match[1].str();
        if (code == "ATIS" || code == "WIND" || code == "INFO") return match[0].str();
        const std::string spoken = icao(code);
        return spoken == code ? match[0].str() : spoken;
    });

    // VHF frequencies are read digit by digit around an explicit decimal.
    static const std::regex frequency("\\b(1[0-3]\\d)\\.(\\d{1,3})\\b");
    out = replaceMatches(out, frequency, [](const std::smatch& match) {
        std::string fraction = match[2].str();
        while (fraction.size() < 3) fraction += '0';
        return digits(match[1].str()) + " decimal " + digits(fraction);
    });

    static const std::regex roleTower("\\bTWR\\b");
    static const std::regex roleGround("\\bGND\\b");
    static const std::regex roleCentre("\\bCTR\\b");
    static const std::regex roleApproach("\\bAPP\\b");
    static const std::regex roleDelivery("\\bDEL\\b");
    out = std::regex_replace(out, roleTower, "Tower");
    out = std::regex_replace(out, roleGround, "Ground");
    out = std::regex_replace(out, roleCentre, "Center");
    out = std::regex_replace(out, roleApproach, "Approach");
    out = std::regex_replace(out, roleDelivery, "Delivery");

    // FL350 is "Flight level three five zero".
    static const std::regex flightLevel("\\bFL(\\d{2,3})\\b");
    out = replaceMatches(out, flightLevel, [](const std::smatch& match) {
        return "Flight level " + digits(match[1].str());
    });

    // Traffic-card units are words on the radio, not abbreviations:
    // HDG 204 -> heading two zero four, 1.3 NM -> 1.3 nautical miles.
    static const std::regex heading("\\bHDG\\s*(\\d{1,3})\\b");
    out = replaceMatches(out, heading, [](const std::smatch& match) {
        return "heading " + digits(match[1].str());
    });
    out = std::regex_replace(out, std::regex("\\bNM\\b"), "nautical miles");
    out = std::regex_replace(out, std::regex("\\bFT\\b", std::regex::icase), "feet");
    out = std::regex_replace(out, std::regex("\\bkt\\b", std::regex::icase), "knots");
    out = replaceMatches(out, std::regex("\\b(\\d+)\\s*s\\b"), [](const std::smatch& match) {
        return match[1].str() + " seconds";
    });

    static const std::regex spaces("\\s+");
    out = std::regex_replace(out, spaces, " ");
    return trimCopy(out);
}

// ---------------------------------------------------------------------
// src/arrivalBriefing.js buildAtisBroadcast(entry, { spoken: true })
// ---------------------------------------------------------------------
struct AtisWeather {
    std::string airport;
    std::string letter;
    std::vector<std::string> dep;
    std::vector<std::string> arr;
    bool hasWind = false;
    bool windVariable = false;
    int windDir = 0;
    int windSpeed = 0;
    bool hasQnh = false;
    int qnh = 0;
    bool hasAltimeter = false;
    int altimeterHundredths = 0;
    bool hasTemperature = false;
    bool hasDewPoint = false;
    int temperature = 0;
    int dewPoint = 0;
    std::string timeZulu;
    std::string cloudCover;
    int cloudBaseFt = -1;
    std::string approach = "VISUAL";
    std::string visibility = "Clear";
};

inline std::vector<std::string> runwayTokens(const std::string& text) {
    static const std::regex runway("^\\d{1,2}[LCR]?$");
    std::vector<std::string> out;
    std::string token;
    for (size_t i = 0; i <= text.size(); ++i) {
        const char c = i < text.size() ? text[i] : ' ';
        if (std::isalnum((unsigned char)c)) token.push_back((char)std::toupper((unsigned char)c));
        else if (!token.empty()) {
            if (std::regex_match(token, runway)) out.push_back(token);
            token.clear();
        }
    }
    return out;
}

inline std::vector<std::string> atisRunways(const std::string& content, bool arrival) {
    static const std::regex dep("\\bDEP\\s+RWY[ \\t]+([0-9]{1,2}[LRC]?(?:[ \\t]+[0-9]{1,2}[LRC]?)*)");
    static const std::regex arr("\\bARR\\s+RWY[ \\t]+([0-9]{1,2}[LRC]?(?:[ \\t]+[0-9]{1,2}[LRC]?)*)");
    std::vector<std::string> out;
    std::istringstream stream(content);
    std::string line;
    while (std::getline(stream, line)) {
        std::smatch match;
        if (std::regex_search(line, match, arrival ? arr : dep)) {
            out = runwayTokens(match[1].str());
        }
    }
    return out;
}

inline AtisWeather parseAtis(const std::string& content, const std::string& airport,
                             const std::string& letter) {
    AtisWeather out;
    out.airport = upperAscii(trimCopy(airport));
    out.letter = upperAscii(trimCopy(letter));
    out.dep = atisRunways(content, false);
    out.arr = atisRunways(content, true);

    std::smatch match;
    if (std::regex_search(content, match, std::regex("\\b(VRB|\\d{3})\\/(\\d{2,3})\\b"))) {
        out.hasWind = true;
        out.windVariable = upperAscii(match[1].str()) == "VRB";
        if (!out.windVariable) out.windDir = std::atoi(match[1].str().c_str());
        out.windSpeed = std::atoi(match[2].str().c_str());
    }
    std::smatch qnhMatch, altMatch;
    const bool hasQ = std::regex_search(content, qnhMatch, std::regex("\\bQ(\\d{3,4})\\b"));
    const bool hasA = std::regex_search(content, altMatch, std::regex("\\bA(\\d{4})\\b"));
    if (hasQ) {
        out.hasQnh = true;
        out.qnh = std::atoi(qnhMatch[1].str().c_str());
    }
    if (hasA) {
        out.hasAltimeter = true;
        out.altimeterHundredths = std::atoi(altMatch[1].str().c_str());
    } else if (out.hasQnh) {
        out.hasAltimeter = true;
        // src/arrivalBriefing.js rounds the hPa value up before converting, so
        // Q1013 is 29.92 inHg and the readback says two nine nine two.
        out.altimeterHundredths = (int)std::lround(out.qnh * 0.02953 * 100.0 + 0.5);
    }

    std::smatch tempMatch;
    if (std::regex_search(content, tempMatch, std::regex("\\b(M?\\d{2})\\/(M?\\d{2})\\b"))) {
        auto signedValue = [](std::string value) {
            const bool negative = !value.empty() && (value[0] == 'M' || value[0] == 'm');
            if (negative) value.erase(value.begin());
            const int number = std::atoi(value.c_str());
            return negative ? -number : number;
        };
        out.hasTemperature = true;
        out.temperature = signedValue(tempMatch[1].str());
        out.hasDewPoint = true;
        out.dewPoint = signedValue(tempMatch[2].str());
    }

    if (std::regex_search(content, match, std::regex("\\bTIME\\s+(\\d{4})Z?\\b")) ||
        std::regex_search(content, match, std::regex("\\b(\\d{4})Z\\b"))) {
        out.timeZulu = match[1].str();
    }

    int worstRank = -1;
    static const std::regex cloudRe("\\b(SKC|CLR|NSC|FEW|SCT|BKN|OVC)(\\d{3})?\\b");
    for (std::sregex_iterator it(content.begin(), content.end(), cloudRe), end; it != end; ++it) {
        const std::string cover = upperAscii((*it)[1].str());
        int rank = 0;
        if (cover == "FEW") rank = 1;
        else if (cover == "SCT") rank = 2;
        else if (cover == "BKN") rank = 3;
        else if (cover == "OVC") rank = 4;
        if (rank < worstRank) continue;
        worstRank = rank;
        out.cloudCover = cover;
        out.cloudBaseFt = (*it)[2].matched ? std::atoi((*it)[2].str().c_str()) * 100 : -1;
    }
    if (out.cloudCover == "BKN" || out.cloudCover == "OVC") {
        out.approach = "ILS";
        out.visibility = "Zero";
    }
    return out;
}

inline std::string numberWord(int value) {
    static const char* ones[] = {"zero", "one", "two", "three", "four", "five", "six",
                                 "seven", "eight", "nine", "ten", "eleven", "twelve",
                                 "thirteen", "fourteen", "fifteen", "sixteen",
                                 "seventeen", "eighteen", "nineteen"};
    static const char* tens[] = {"", "", "twenty", "thirty", "forty", "fifty", "sixty",
                                 "seventy", "eighty", "ninety"};
    if (value < 20) return ones[value];
    if (value < 100) {
        std::string out = tens[value / 10];
        if (value % 10) out += std::string(" ") + ones[value % 10];
        return out;
    }
    return digits(std::to_string(value));
}

inline std::string altitudeFt(int value) {
    if (value >= 1000) {
        std::string out = numberWord(value / 1000) + " thousand";
        if (value % 1000) out += " " + altitudeFt(value % 1000);
        return out;
    }
    if (value >= 100) {
        std::string out = numberWord(value / 100) + " hundred";
        if (value % 100) out += " " + numberWord(value % 100);
        return out;
    }
    return numberWord(value);
}

inline std::string spokenRunway(const std::string& value) {
    const std::string text = upperAscii(trimCopy(value));
    static const std::regex shape("^(\\d{1,2})([LRC])?$");
    std::smatch match;
    if (!std::regex_match(text, match, shape)) return text;
    std::string number = match[1].str();
    while (number.size() < 2) number = "0" + number;
    std::string out = digits(number);
    const std::string suffix = match[2].str();
    if (suffix == "L") out += " left";
    else if (suffix == "R") out += " right";
    else if (suffix == "C") out += " center";
    return out;
}

inline std::string spokenTemperature(int value) {
    return std::string(value < 0 ? "minus " : "") + digits(std::to_string(std::abs(value)));
}

inline std::string spokenSky(const AtisWeather& parsed) {
    if (parsed.cloudCover.empty()) return "not reported";
    if (parsed.cloudCover == "SKC" || parsed.cloudCover == "CLR") return "sky clear";
    if (parsed.cloudCover == "NSC") return "no significant cloud";
    std::string word = "clouds";
    if (parsed.cloudCover == "FEW") word = "few";
    else if (parsed.cloudCover == "SCT") word = "scattered";
    else if (parsed.cloudCover == "BKN") word = "broken";
    else if (parsed.cloudCover == "OVC") word = "overcast";
    if (parsed.cloudBaseFt >= 0) word += " at " + altitudeFt(parsed.cloudBaseFt);
    return word;
}

inline std::string spokenAltimeter(const AtisWeather& parsed) {
    if (!parsed.hasAltimeter) return "not reported";
    std::string value = std::to_string(parsed.altimeterHundredths);
    while (value.size() < 4) value = "0" + value;
    if (value.size() > 4) value = value.substr(value.size() - 4);
    return digits(value);
}

// The FAA-style spoken report, word for word the website's buildFaaAtisBroadcast().
inline std::string atisBroadcast(const AtisReport& report) {
    std::string content = report.content;
    for (const auto& line : report.lines) {
        content += "\n";
        content += line;
    }
    const AtisWeather parsed = parseAtis(content, report.airport, report.letter);

    const std::string field = icao(parsed.airport).empty() ? "the field" : icao(parsed.airport);
    const std::string letter = parsed.letter.empty()
        ? "unknown"
        : (parsed.letter.size() == 1 ? natoLetter(parsed.letter[0]) : parsed.letter);
    const std::string time = parsed.timeZulu.empty() ? "" : ", " + digits(parsed.timeZulu) + " Zulu";

    auto runwayList = [](const std::vector<std::string>& runways, bool arrival) {
        if (runways.empty()) return std::string("not published");
        std::string out;
        for (const auto& runway : runways) {
            if (!out.empty()) out += ", ";
            out += spokenRunway(runway);
        }
        (void)arrival;
        return out;
    };
    const std::string arr = runwayList(parsed.arr, true);
    const std::string dep = runwayList(parsed.dep, false);
    const std::string wind = parsed.hasWind
        ? (parsed.windVariable
            ? "variable at " + digits(std::to_string(parsed.windSpeed))
            : digits(std::to_string(parsed.windDir)) + " at " + digits(std::to_string(parsed.windSpeed)))
        : "not reported";
    const std::string tempLine = parsed.hasTemperature && parsed.hasDewPoint
        ? "Temperature " + spokenTemperature(parsed.temperature) + ", dew point " +
              spokenTemperature(parsed.dewPoint) + ". "
        : (parsed.hasTemperature
              ? "Temperature " + spokenTemperature(parsed.temperature) + ". "
              : (parsed.hasDewPoint
                     ? "Dew point " + spokenTemperature(parsed.dewPoint) + ". "
                     : ""));
    const std::string approach = parsed.approach == "ILS" ? "I L S" : "visual";
    std::string visibility = parsed.visibility;
    for (char& c : visibility) c = (char)std::tolower((unsigned char)c);

    return "This is " + field + " Information " + letter + time + ". " +
           "Arrival " + (parsed.arr.size() == 1 ? "runway " : "runways ") + arr + ", " +
           "departure " + (parsed.dep.size() == 1 ? "runway " : "runways ") + dep + ". " +
           "Expect " + approach + " approach. " +
           "Wind " + wind + ". " +
           "Visibility " + visibility + ". " +
           "Sky condition " + spokenSky(parsed) + ". " +
           tempLine +
           "Altimeter " + spokenAltimeter(parsed) + ". " +
           "Advise on initial contact you have information " + letter + ".";
}

}  // namespace spoken
}  // namespace atc
