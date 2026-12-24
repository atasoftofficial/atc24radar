// ATASOFT v10 - bug hunt turn 2 native probe.
// Modes: json | aircraft | path <utf8-dir> | clock | sse <url>
#include "common.h"
#include "client.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <thread>
#include <vector>

using namespace atc;

namespace {
int checks = 0;
int failures = 0;
void check(const std::string& name, bool ok, const std::string& detail = "") {
    checks++;
    std::printf("%s %s", ok ? "PASS" : "FAIL", name.c_str());
    if (!ok && !detail.empty()) std::printf(" :: %s", detail.c_str());
    std::printf("\n");
    if (!ok) failures++;
}
bool utf8Valid(const std::string& s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = (unsigned char)s[i];
        if (c < 0x80) { i++; continue; }
        int n = 0;
        uint32_t cp = 0;
        if ((c & 0xE0) == 0xC0) { n = 1; cp = c & 0x1F; }
        else if ((c & 0xF0) == 0xE0) { n = 2; cp = c & 0x0F; }
        else if ((c & 0xF8) == 0xF0) { n = 3; cp = c & 0x07; }
        else return false;
        if (i + n >= s.size()) return false;
        for (int k = 1; k <= n; ++k) {
            unsigned char cc = (unsigned char)s[i + k];
            if ((cc & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (cc & 0x3F);
        }
        if ((n == 1 && cp < 0x80) || (n == 2 && cp < 0x800) || (n == 3 && (cp < 0x10000 || cp > 0x10FFFF)) ||
            (cp >= 0xD800 && cp <= 0xDFFF)) return false;
        i += (size_t)n + 1;
    }
    return true;
}
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 2) return 2;
    const std::wstring mode = argv[1];
    if (mode == L"json") {
        for (const char* bad : {"", "{", "{\"a\":1", "[1,2", "{\"a\":1} trailing", "NaN", "Infinity", "-Infinity",
                                "+1", ".5", "01", "0x1p2", "1.", "1e", "1e309", "-", "\"unterminated"}) {
            bool ok = true;
            J::parse(bad, &ok);
            check(std::string("rejects invalid JSON: ") + bad, !ok);
        }
        for (const char* good : {"0", "-0", "1.25", "1e3", "-2.5E-2", "{\"a\":1}", "[true,false,null]"}) {
            bool ok = true;
            J v = J::parse(good, &ok);
            check(std::string("accepts valid JSON: ") + good, ok, "ok=false");
            (void)v;
        }
        bool ok = false;
        J hi = J::parse("\"\\uD800\\u0041\"", &ok);
        check("lone high surrogate becomes U+FFFD and keeps the next escaped char",
              ok && hi.isString() && hi.text == "\xEF\xBF\xBD" "A" && utf8Valid(hi.text),
              "ok=" + std::to_string(ok) + " text=" + hi.text);
        ok = false;
        J lo = J::parse("\"\\uDC00\"", &ok);
        check("lone low surrogate becomes U+FFFD", ok && lo.isString() && lo.text == "\xEF\xBF\xBD" && utf8Valid(lo.text));
        ok = false;
        J pair = J::parse("\"\\uD83D\\uDE00\"", &ok);
        check("valid surrogate pair stays a valid emoji", ok && pair.isString() && pair.text == "\xF0\x9F\x98\x80" && utf8Valid(pair.text));
        ok = false;
        J big = J::parse("{\"n\":1e308}", &ok);
        check("finite large JSON number is accepted", ok && big["n"].isNumber());
    } else if (mode == L"aircraft") {
        std::string raw = "{";
        for (int i = 0; i < 10000; ++i) {
            if (i) raw += ",";
            char key[16];
            std::snprintf(key, sizeof key, "AC%05d", i);
            raw += "\"" + std::string(key) + "\":{\"flightPlan\":{\"callsign\":\"" + key +
                   "\",\"departing\":\"IRFD\",\"arriving\":\"ITKO\"},\"position\":{\"x\":100,\"y\":200},"
                   "\"altitude\":" + std::to_string(1000 + i) + ",\"speed\":220,\"groundSpeed\":220,\"heading\":90,"
                   "\"playerName\":\"Pilot\",\"aircraftType\":\"A320\",\"trail\":[[100,200,1000,0]]}";
        }
        raw += "}";
        const auto t0 = std::chrono::steady_clock::now();
        bool ok = false;
        J data = J::parse(raw, &ok);
        std::vector<Aircraft> list = ok ? Client::parseAircraft(data) : std::vector<Aircraft>{};
        const long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
        check("10,000 aircraft JSON parses", ok && list.size() == 10000, "ok=" + std::to_string(ok) + " count=" + std::to_string(list.size()));
        check("10,000 aircraft keep fields and trail", !list.empty() && list[9999].callsign == "AC09999" &&
              list[9999].altitude == 10999 && list[9999].trail.size() == 1 && list[9999].x == 1.0);
        check("10,000 aircraft parse under 5 seconds", ms < 5000, std::to_string(ms) + "ms");
    } else if (mode == L"path") {
        if (argc < 3) return 2;
        const std::wstring base = argv[2];
        const std::wstring dir = joinPath(joinPath(base, L"Türkçe Şube"), L"日志");
        CreateDirectoryW(joinPath(base, L"Türkçe Şube").c_str(), nullptr);
        CreateDirectoryW(dir.c_str(), nullptr);
        const std::wstring file = joinPath(dir, L"kayıt-ğüşiöç.log");
        DeleteFileW(file.c_str());
        const std::string line1 = "first ğüşiöç 日志 line\r\n";
        const std::string line2 = "second ğüşiöç 日志 line\r\n";
        check("append to Turkish/Chinese UTF-16 path succeeds", appendUtf8File(file, line1) && appendUtf8File(file, line2));
        std::string got;
        readFile(file, got);
        check("UTF-8 log content is intact", got == line1 + line2, "len=" + std::to_string(got.size()));
        // concurrent appends from 8 threads must not tear lines
        std::vector<std::thread> threads;
        const std::string prefix = "T";
        for (int t = 0; t < 8; ++t) {
            threads.emplace_back([&, t] {
                for (int i = 0; i < 20; ++i) {
                    appendUtf8File(file, prefix + std::to_string(t) + "-" + std::to_string(i) + "-xxxxxxxxxxxxxxxx\r\n");
                }
            });
        }
        for (auto& th : threads) th.join();
        std::string after;
        readFile(file, after);
        int lines = 0;
        bool intact = true;
        size_t pos = 0;
        while (pos < after.size()) {
            size_t nl = after.find("\r\n", pos);
            if (nl == std::string::npos) { intact = false; break; }
            std::string row = after.substr(pos, nl - pos);
            lines++;
            if (row != "first ğüşiöç 日志 line" && row != "second ğüşiöç 日志 line" && (row.size() < 10 || row[0] != 'T')) intact = false;
            pos = nl + 2;
        }
        check("concurrent append keeps 162 whole lines", lines == 162 && intact, "lines=" + std::to_string(lines));
        const std::wstring impossible = joinPath(joinPath(base, L"no-such-dir-xyz"), L"out.log");
        check("write failure (missing/read-only path) returns false, no crash", !writeFileAtomic(impossible, "x"));
        DeleteFileW(file.c_str());
    } else if (mode == L"clock") {
        check("normal age is exact", ageSeconds(2000, 1000) == 1000);
        check("system clock moved backward is treated as stale", ageSeconds(500, 1000) >= 999999999LL);
        check("missing timestamp is stale", ageSeconds(500, 0) >= 999999999LL);
    } else if (mode == L"sse") {
        if (argc < 3) return 2;
        const std::wstring base = argv[2];
        auto runOne = [&](const std::wstring& path, int expectedMode) {
            SseStream stream;
            std::wstring err;
            if (!stream.open(base + path, "", "", 8000, err)) {
                check(wideToUtf8(L"sse open " + path), false, "open failed");
                return;
            }
            if (expectedMode == 0) {
                std::string name, data;
                int got = 0;
                for (int i = 0; i < 5 && got == 0; ++i) got = stream.read(name, data, err);
                check("half SSE frame is joined once the terminator arrives",
                      got == 1 && name == "aircraft" && data == "{\"a\":1}", "got=" + std::to_string(got) + " data=" + data);
            } else if (expectedMode == 1) {
                int got = 0;
                const auto t0 = std::chrono::steady_clock::now();
                std::string last;
                for (int i = 0; i < 2000; ++i) {
                    std::string name, data;
                    int r = stream.read(name, data, err);
                    if (r != 1) break;
                    got++;
                    last = data;
                }
                const long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
                check("2,000 rapid SSE frames are all read in order",
                      got == 2000 && last.find("\"i\":1999") != std::string::npos,
                      "got=" + std::to_string(got) + " ms=" + std::to_string(ms));
            } else {
                std::string name, data;
                int r = stream.read(name, data, err);
                check("oversized SSE frame is bounded and rejected", r < 0, "r=" + std::to_string(r));
            }
            stream.close();
        };
        runOne(L"/half", 0);
        runOne(L"/rapid", 1);
        runOne(L"/huge", 2);
        // cancel race: repeated open + blocking read + cancel
        const std::wstring silent = base + L"/silent";
        bool cancelOk = true;
        for (int i = 0; i < 5; ++i) {
            SseStream stream;
            std::wstring err;
            if (!stream.open(silent, "", "", 8000, err)) { cancelOk = false; break; }
            int result = 0;
            std::thread reader([&] {
                std::string name, data;
                result = stream.read(name, data, err);
            });
            std::this_thread::sleep_for(std::chrono::milliseconds(80));
            stream.cancel();
            reader.join();
            if (result != -1) { cancelOk = false; break; }
            stream.close();
        }
        check("thread race: 5 cancel cycles unblock read cleanly", cancelOk);
    } else {
        return 2;
    }
    std::printf("RESULT %d/%d checks passed\n", checks - failures, checks);
    return failures == 0 ? 0 : 1;
}
