// ATASOFT v10.0.0 - SseStream cancel/read probe used by tools/verify-cpp-connectivity.mjs.
//
// Usage: sse_cancel_cli.exe <url> <cancel|event>
//   cancel : open the stream, read in a worker, cancel() after 250 ms and
//            report how long read() took to return -1 (logout/swap freeze fix).
//   event  : open the stream and report the first event name/data as 1.
#include "common.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <thread>

using namespace atc;

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) {
        std::wprintf(L"usage: sse_cancel_cli <url> <cancel|event>\n");
        return 2;
    }
    const std::wstring url = argv[1];
    const std::wstring mode = argv[2];

    SseStream stream;
    std::wstring error;
    const auto opened = std::chrono::steady_clock::now();
    if (!stream.open(url, "", "", 8000, error)) {
        std::wprintf(L"open_failed status=%d error=%ls\n", stream.status, error.c_str());
        return 3;
    }
    const long long openMs = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - opened).count();

    if (mode == L"event") {
        std::string eventName, data;
        int got = 0;
        for (int i = 0; i < 20 && got == 0; ++i) got = stream.read(eventName, data, error);
        std::wprintf(L"event_result=%d open_ms=%lld name=%hs data=%hs\n", got, openMs,
                     eventName.c_str(), data.c_str());
        return got == 1 ? 0 : 4;
    }

    std::string eventName, data;
    int result = 0;
    long long readMs = 0;
    std::thread reader([&] {
        const auto start = std::chrono::steady_clock::now();
        result = stream.read(eventName, data, error);
        readMs = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - start).count();
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
    const auto cancelStart = std::chrono::steady_clock::now();
    stream.cancel();
    reader.join();
    const long long cancelMs = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - cancelStart).count();
    std::wprintf(L"cancel_result=%d read_ms=%lld cancel_ms=%lld open_ms=%lld error=%ls\n",
                 result, readMs, cancelMs, openMs, error.c_str());
    return result == -1 && cancelMs < 1500 ? 0 : 5;
}
