// ATASOFT v10.0.0 - GUI repro driver used by desktop/tests/run-gui-repros.mjs.
// Small Win32 helper: drives the real ATC24 Radar window with posted messages
// (works without the foreground desktop), measures UI-thread message latency
// with SendMessageTimeout(WM_NULL), and finds the WebView2 process tree.
// Usage:
//   gui_driver_cli find
//   gui_driver_cli info <pid>
//   gui_driver_cli click <pid> <x> <y>
//   gui_driver_cli dblclick <pid> <x> <y>
//   gui_driver_cli type <pid> <text>
//   gui_driver_cli key <pid> <vk>
//   gui_driver_cli ping <pid> <duration_ms> <interval_ms>
//   gui_driver_cli children <pid>
#include <windows.h>
#include <tlhelp32.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace {

struct FindData {
    DWORD pid = 0;
    HWND hwnd = nullptr;
    bool anyPid = false;
};

BOOL CALLBACK findWindowProc(HWND hwnd, LPARAM lParam) {
    auto* data = (FindData*)lParam;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (!data->anyPid && pid != data->pid) return TRUE;
    wchar_t cls[128] = {};
    GetClassNameW(hwnd, cls, 128);
    if (wcscmp(cls, L"ATC24RadarMainWindow") == 0 || wcscmp(cls, L"ATC24RadarQaWindow") == 0) {
        data->hwnd = hwnd;
        data->pid = pid;
        return FALSE;
    }
    return TRUE;
}

HWND mainWindow(DWORD pid, bool anyPid, DWORD* outPid = nullptr) {
    FindData data{pid, nullptr, anyPid};
    EnumWindows(findWindowProc, (LPARAM)&data);
    if (outPid) *outPid = data.pid;
    return data.hwnd;
}

void postClick(HWND hwnd, int x, int y) {
    LPARAM lp = MAKELPARAM(x, y);
    PostMessageW(hwnd, WM_MOUSEMOVE, 0, lp);
    PostMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lp);
    PostMessageW(hwnd, WM_LBUTTONUP, 0, lp);
}

struct ChildInfo {
    DWORD pid = 0;
    DWORD parent = 0;
};

int run(int argc, wchar_t** argv) {
    if (argc < 2) return 2;
    std::wstring command = argv[1];

    if (command == L"find") {
        DWORD pid = 0;
        HWND hwnd = mainWindow(0, true, &pid);
        if (!hwnd) { wprintf(L"{\"ok\":false}\n"); return 1; }
        RECT wr{}, cr{};
        GetWindowRect(hwnd, &wr);
        GetClientRect(hwnd, &cr);
        wprintf(L"{\"ok\":true,\"pid\":%lu,\"hwnd\":%llu,\"visible\":%s,\"window\":[%ld,%ld,%ld,%ld],\"client\":[%ld,%ld]}\n",
                (unsigned long)pid, (unsigned long long)(uintptr_t)hwnd, IsWindowVisible(hwnd) ? "true" : "false",
                wr.left, wr.top, wr.right - wr.left, wr.bottom - wr.top,
                cr.right, cr.bottom);
        return 0;
    }

    if (argc < 3) return 2;
    DWORD pid = (DWORD)_wtoi(argv[2]);

    if (command == L"info") {
        HWND hwnd = mainWindow(pid, false);
        if (!hwnd) { wprintf(L"{\"ok\":false,\"error\":\"window_not_found\"}\n"); return 1; }
        RECT wr{}, cr{};
        GetWindowRect(hwnd, &wr);
        GetClientRect(hwnd, &cr);
        DWORD_PTR result = 0;
        DWORD hung = SendMessageTimeoutW(hwnd, WM_NULL, 0, 0, SMTO_ABORTIFHUNG, 500, &result) ? 0 : 1;
        UINT dpi = GetDpiForWindow(hwnd);
        wprintf(L"{\"ok\":true,\"hwnd\":%llu,\"visible\":%s,\"window\":[%ld,%ld,%ld,%ld],\"client\":[%ld,%ld],\"pid\":%lu,\"dpi\":%u,\"hung\":%lu}\n",
                (unsigned long long)(uintptr_t)hwnd, IsWindowVisible(hwnd) ? "true" : "false",
                wr.left, wr.top, wr.right - wr.left, wr.bottom - wr.top,
                cr.right, cr.bottom, (unsigned long)pid, dpi, (unsigned long)hung);
        return 0;
    }

    HWND hwnd = mainWindow(pid, false);
    if (!hwnd) { wprintf(L"{\"ok\":false,\"error\":\"window_not_found\"}\n"); return 1; }

    if (command == L"resize") {
        // resize <pid> <clientW> <clientH> - resize the hidden QA window to an
        // exact client size so the command bar can be measured at 1280/1920.
        if (argc < 5) return 2;
        int w = _wtoi(argv[3]);
        int h = _wtoi(argv[4]);
        DWORD style = (DWORD)GetWindowLongPtrW(hwnd, GWL_STYLE);
        DWORD exStyle = (DWORD)GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        RECT r{0, 0, w, h};
        AdjustWindowRectEx(&r, style, FALSE, exStyle);
        SetWindowPos(hwnd, nullptr, 0, 0, r.right - r.left, r.bottom - r.top,
                     SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        RECT cr{};
        GetClientRect(hwnd, &cr);
        wprintf(L"{\"ok\":true,\"client\":[%ld,%ld]}\n", cr.right, cr.bottom);
        return 0;
    }
    if (command == L"click" || command == L"dblclick") {
        if (argc < 5) return 2;
        int x = _wtoi(argv[3]);
        int y = _wtoi(argv[4]);
        postClick(hwnd, x, y);
        if (command == L"dblclick") {
            Sleep(80);
            postClick(hwnd, x, y);
        }
        wprintf(L"{\"ok\":true}\n");
        return 0;
    }
    if (command == L"wheel") {
        // wheel <pid> <x> <y> <delta> [count] - posts WM_MOUSEWHEEL at the
        // client point (x, y), the way Windows delivers a real mouse wheel.
        if (argc < 6) return 2;
        int x = _wtoi(argv[3]);
        int y = _wtoi(argv[4]);
        int delta = _wtoi(argv[5]);
        int count = argc >= 7 ? _wtoi(argv[6]) : 1;
        if (count < 1) count = 1;
        POINT screen{x, y};
        ClientToScreen(hwnd, &screen);
        LPARAM lp = MAKELPARAM(screen.x, screen.y);
        WPARAM wp = MAKEWPARAM(0, (short)delta);
        PostMessageW(hwnd, WM_MOUSEMOVE, 0, MAKELPARAM(x, y));
        for (int i = 0; i < count; ++i) {
            PostMessageW(hwnd, WM_MOUSEWHEEL, wp, lp);
            Sleep(120);
        }
        wprintf(L"{\"ok\":true,\"count\":%d}\n", count);
        return 0;
    }
    if (command == L"type") {
        if (argc < 4) return 2;
        std::wstring text = argv[3];
        for (wchar_t c : text) {
            if (c == L'\n') c = L'\r';
            PostMessageW(hwnd, WM_CHAR, (WPARAM)c, 1);
            Sleep(3);
        }
        wprintf(L"{\"ok\":true,\"length\":%zu}\n", text.size());
        return 0;
    }
    if (command == L"key") {
        if (argc < 4) return 2;
        WPARAM vk = (WPARAM)_wtoi(argv[3]);
        PostMessageW(hwnd, WM_KEYDOWN, vk, 0);
        PostMessageW(hwnd, WM_KEYUP, vk, 0);
        wprintf(L"{\"ok\":true}\n");
        return 0;
    }
    if (command == L"ping") {
        long long duration = argc >= 4 ? _wtoi64(argv[3]) : 2000;
        long long interval = argc >= 5 ? _wtoi64(argv[4]) : 20;
        auto start = std::chrono::steady_clock::now();
        std::vector<double> samples;
        int timeouts = 0;
        while (true) {
            auto t0 = std::chrono::steady_clock::now();
            if (std::chrono::duration_cast<std::chrono::milliseconds>(t0 - start).count() >= duration) break;
            DWORD_PTR result = 0;
            if (!SendMessageTimeoutW(hwnd, WM_NULL, 0, 0, SMTO_ABORTIFHUNG | SMTO_BLOCK, 500, &result)) {
                timeouts++;
            } else {
                auto t1 = std::chrono::steady_clock::now();
                samples.push_back(std::chrono::duration<double, std::milli>(t1 - t0).count());
            }
            Sleep((DWORD)interval);
        }
        std::sort(samples.begin(), samples.end());
        double sum = 0.0, maxMs = 0.0;
        for (double v : samples) { sum += v; if (v > maxMs) maxMs = v; }
        double avg = samples.empty() ? 0.0 : sum / samples.size();
        double p95 = samples.empty() ? 0.0 : samples[(size_t)std::min<size_t>(samples.size() - 1, (size_t)(samples.size() * 0.95))];
        wprintf(L"{\"ok\":true,\"samples\":%zu,\"timeouts\":%d,\"avg_ms\":%.2f,\"p95_ms\":%.2f,\"max_ms\":%.2f}\n",
                samples.size(), timeouts, avg, p95, maxMs);
        return 0;
    }
    if (command == L"children") {
        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap == INVALID_HANDLE_VALUE) return 1;
        std::vector<ChildInfo> procs;
        PROCESSENTRY32W entry{};
        entry.dwSize = sizeof(entry);
        if (Process32FirstW(snap, &entry)) {
            do {
                procs.push_back({entry.th32ProcessID, entry.th32ParentProcessID});
            } while (Process32NextW(snap, &entry));
        }
        CloseHandle(snap);
        std::vector<DWORD> tree{pid};
        for (size_t i = 0; i < tree.size(); ++i) {
            for (const auto& p : procs) {
                if (p.parent == tree[i] && p.pid != p.parent) {
                    if (std::find(tree.begin(), tree.end(), p.pid) == tree.end()) tree.push_back(p.pid);
                }
            }
        }
        wprintf(L"{\"ok\":true,\"pids\":[");
        for (size_t i = 0; i < tree.size(); ++i) {
            if (i) wprintf(L",");
            wprintf(L"%lu", (unsigned long)tree[i]);
        }
        wprintf(L"]}\n");
        return 0;
    }
    return 2;
}

} // namespace

int wmain(int argc, wchar_t** argv) {
    SetConsoleOutputCP(CP_UTF8);
    return run(argc, argv);
}
