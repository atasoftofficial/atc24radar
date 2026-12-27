#pragma once

#include "common.h"

#include <windows.h>

#include <string>

namespace atc_lock {

inline bool closeOwnWindow(const wchar_t* className, bool updater, DWORD waitMs, bool* existed) {
    bool found = false;
    const ULONGLONG deadline = GetTickCount64() + waitMs;
    for (;;) {
        HWND window = FindWindowW(className, nullptr);
        if (!window) {
            if (existed) *existed = found;
            return true;
        }
        found = true;
        PostMessageW(window, updater ? WM_COMMAND : WM_CLOSE, updater ? 4 : 0, 0);
        if (GetTickCount64() >= deadline) {
            if (existed) *existed = found;
            return false;
        }
        Sleep(150);
    }
}

inline int closeOwnWindows() {
    int closed = 0;
    bool existed = false;
    if (closeOwnWindow(L"ATC24RadarMainWindow", false, 8000, &existed) && existed) closed |= 1;
    if (closeOwnWindow(L"ATC24RadarUpdaterWindow", true, 6000, &existed) && existed) closed |= 2;
    return closed;
}

inline void appendLogLine(const std::wstring& logPath, const std::string& line) {
    if (logPath.empty()) return;
    std::string text = atc::isoUtcNow() + " " + line + "\r\n";
    HANDLE file = CreateFileW(logPath.c_str(), FILE_APPEND_DATA,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                              nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(file, text.data(), (DWORD)text.size(), &written, nullptr);
    CloseHandle(file);
}

}
