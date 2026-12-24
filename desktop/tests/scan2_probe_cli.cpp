// ATASOFT v10 - security scan 2 native probe.
// Modes: paths | download <url> <file> <maxBytes>
#include "common.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>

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
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 2) return 2;
    const std::wstring mode = argv[1];
    if (mode == L"paths") {
        // DLL / network path forcing: UNC, forward-slash UNC, extended UNC and
        // device paths are all remote; local drive and extended local are not.
        check("raw UNC is network", isNetworkPath(L"\\\\server\\share\\ATC24Radar.exe"));
        check("forward-slash UNC is network", isNetworkPath(L"//server/share/ATC24Radar.exe"));
        check("extended UNC is network", isNetworkPath(L"\\\\?\\UNC\\server\\share\\ATC24Radar.exe"));
        check("extended UNC lower-case prefix is network", isNetworkPath(L"\\\\?\\unc\\server\\share\\ATC24Radar.exe"));
        check("device path is network", isNetworkPath(L"\\\\.\\pipe\\atc24"));
        check("local drive is not network", !isNetworkPath(L"C:\\Program Files (x86)\\ATC24 Radar\\ATC24Radar.exe"));
        check("local forward-slash drive is not network", !isNetworkPath(L"C:/Program Files/ATC24 Radar/ATC24Radar.exe"));
        check("extended local drive is not network", !isNetworkPath(L"\\\\?\\C:\\Program Files\\ATC24 Radar\\ATC24Radar.exe"));
        check("relative path is not network", !isNetworkPath(L"bin\\ATC24Radar.exe"));
        check("empty path is not network", !isNetworkPath(L""));

        // Local DLL loading with the same flags as browser.cpp must work for a
        // real system module without consulting the current directory/PATH.
        wchar_t sys[MAX_PATH]{};
        UINT n = GetSystemDirectoryW(sys, MAX_PATH);
        bool loadedWithSafeFlags = false;
        if (n > 0 && n < MAX_PATH) {
            std::wstring versionDll = joinPath(std::wstring(sys, n), L"version.dll");
            HMODULE hm = LoadLibraryExW(versionDll.c_str(), nullptr,
                                        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
            loadedWithSafeFlags = hm != nullptr;
            if (hm) FreeLibrary(hm);
        }
        check("LoadLibraryExW with DLL_LOAD_DIR+SYSTEM32 loads a system DLL", loadedWithSafeFlags);

        // Long/Turkish path handling still writes atomically when the directory exists.
        const std::wstring base = argc >= 3 ? argv[2] : L".";
        std::wstring depth = base;
        for (int i = 0; i < 4; ++i) {
            depth = joinPath(depth, L"uzun-şube-ğüşiöç-" + std::to_wstring(i));
            CreateDirectoryW(depth.c_str(), nullptr);
        }
        std::wstring deepFile = joinPath(depth, L"kayıt-日志.log");
        check("nested UTF-16 long path write succeeds", writeFileAtomic(deepFile, "satır-ğüşiöç\r\n"));
        std::string got;
        check("nested UTF-16 long path read matches", readFile(deepFile, got) && got == "satır-ğüşiöç\r\n");
        DeleteFileW(deepFile.c_str());

        // Failure paths: directory used as a file, missing directory, and a
        // path longer than the filesystem limit all fail cleanly and leave no
        // partial/temp file behind.
        check("writeFileAtomic to a directory fails cleanly", !writeFileAtomic(base, "x"));
        check("writeFileAtomic to a missing directory fails cleanly", !writeFileAtomic(joinPath(joinPath(base, L"missing-xyz"), L"out.log"), "x"));
        check("appendUtf8File to a directory fails cleanly", !appendUtf8File(base, "x"));
        std::wstring tooLong = base + L"\\" + std::wstring(40000, L'a');
        check("over-long path fails cleanly without crash", !writeFileAtomic(tooLong, "x"));

        // JSON key injection / prototype keys stay ordinary object keys and
        // cannot alter process state or crash the parser.
        bool ok = false;
        J proto = J::parse("{\"__proto__\":{\"polluted\":true},\"constructor\":{\"prototype\":{\"polluted\":true}},\"prototype\":\"x\"}", &ok);
        check("JSON keys __proto__/constructor/prototype parse as data", ok && proto.isObject());
        check("prototype key stays a normal field", ok && proto["__proto__"]["polluted"].flag() && proto["constructor"]["prototype"]["polluted"].flag());
        check("non-object JSON with prototype keys is rejected safely", [] {
            bool good = true;
            J::parse("[\"__proto__\", \"constructor\", \"prototype\"] trailing", &good);
            return !good;
        }());

        std::printf("checks=%d failures=%d\n", checks, failures);
        return failures == 0 ? 0 : 1;
    }
    if (mode == L"download") {
        if (argc < 5) return 2;
        const std::wstring url = argv[2];
        const std::wstring file = argv[3];
        const uint64_t maxBytes = _wcstoui64(argv[4], nullptr, 10);
        DeleteFileW(file.c_str());
        std::wstring error;
        uint64_t lastProgress = 0;
        bool monotonic = true;
        const auto t0 = std::chrono::steady_clock::now();
        bool ok = httpDownload(url, file, [&](uint64_t received, uint64_t) {
            if (received < lastProgress) monotonic = false;
            lastProgress = received;
        }, error, 180000, maxBytes);
        const long long ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - t0).count();
        const uint64_t bytes = fileSize(file);
        std::printf("ok=%d monotonic=%d bytes=%llu progress=%llu ms=%lld error=%s\n",
                    ok ? 1 : 0, monotonic ? 1 : 0, (unsigned long long)bytes,
                    (unsigned long long)lastProgress, ms, wideToUtf8(error).c_str());
        return ok ? 0 : 1;
    }
    return 2;
}
