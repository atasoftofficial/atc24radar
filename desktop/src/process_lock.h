#pragma once

#include "common.h"

#include <windows.h>
#include <restartmanager.h>
#include <tlhelp32.h>

#include <algorithm>
#include <cwctype>
#include <iterator>
#include <string>
#include <vector>

namespace atc_lock {

struct ProcessEntry {
    DWORD pid = 0;
    std::wstring name;
    std::wstring path;
};

inline std::wstring foldCase(std::wstring value) {
    for (auto& c : value) c = (wchar_t)towlower(c);
    return value;
}

inline std::wstring baseName(const std::wstring& path) {
    size_t slash = path.find_last_of(L"\\/");
    return slash == std::wstring::npos ? path : path.substr(slash + 1);
}

inline std::wstring normalizeDir(const std::wstring& dir) {
    std::wstring out = dir;
    if (out.rfind(L"\\\\?\\", 0) == 0) out = out.substr(4);
    while (out.size() > 3 && (out.back() == L'\\' || out.back() == L'/')) out.pop_back();
    return out;
}

inline std::wstring processImagePath(DWORD pid) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return {};
    wchar_t buffer[32768]{};
    DWORD size = (DWORD)std::size(buffer);
    std::wstring path;
    if (QueryFullProcessImageNameW(process, 0, buffer, &size)) path.assign(buffer, size);
    CloseHandle(process);
    if (path.rfind(L"\\\\?\\", 0) == 0) path = path.substr(4);
    return path;
}

inline std::vector<ProcessEntry> processesInDir(const std::wstring& dir, const wchar_t* keepName = nullptr) {
    std::vector<ProcessEntry> out;
    const std::wstring root = foldCase(normalizeDir(dir));
    if (root.empty()) return out;
    const std::wstring prefix = root + L"\\";
    const DWORD self = GetCurrentProcessId();
    const std::wstring keep = keepName ? foldCase(keepName) : std::wstring();
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return out;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    if (Process32FirstW(snapshot, &entry)) {
        do {
            if (entry.th32ProcessID == 0 || entry.th32ProcessID == self) continue;
            std::wstring name = entry.szExeFile;
            if (!keep.empty() && foldCase(name) == keep) continue;
            std::wstring path = processImagePath(entry.th32ProcessID);
            if (path.empty()) continue;
            std::wstring folded = foldCase(path);
            if (folded.size() <= prefix.size() || folded.compare(0, prefix.size(), prefix) != 0) continue;
            out.push_back({entry.th32ProcessID, name, path});
        } while (Process32NextW(snapshot, &entry));
    }
    CloseHandle(snapshot);
    return out;
}

inline std::wstring label(const ProcessEntry& entry) {
    return entry.name + L" (PID " + std::to_wstring((unsigned long)entry.pid) + L")";
}

inline std::wstring joinLabels(const std::vector<ProcessEntry>& entries, const std::wstring& separator = L", ") {
    std::wstring out;
    for (const auto& entry : entries) {
        if (!out.empty()) out += separator;
        out += label(entry);
    }
    return out;
}

inline bool processAlive(DWORD pid) {
    HANDLE process = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    bool alive = WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
    CloseHandle(process);
    return alive;
}

struct CloseRequest {
    const std::vector<ProcessEntry>* entries = nullptr;
    int posted = 0;
};

inline BOOL CALLBACK closeWindowProc(HWND window, LPARAM param) {
    CloseRequest* request = reinterpret_cast<CloseRequest*>(param);
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    for (const auto& entry : *request->entries) {
        if (entry.pid != pid) continue;
        wchar_t cls[128]{};
        GetClassNameW(window, cls, (int)std::size(cls));
        if (_wcsicmp(cls, L"ATC24RadarUpdaterWindow") == 0) {
            PostMessageW(window, WM_COMMAND, 4, 0);
        } else {
            PostMessageW(window, WM_CLOSE, 0, 0);
        }
        ++request->posted;
        break;
    }
    return TRUE;
}

inline int requestClose(const std::vector<ProcessEntry>& entries) {
    CloseRequest request;
    request.entries = &entries;
    request.posted = 0;
    EnumWindows(closeWindowProc, reinterpret_cast<LPARAM>(&request));
    return request.posted;
}

inline std::vector<ProcessEntry> waitForExit(const std::vector<ProcessEntry>& entries, DWORD timeoutMs) {
    ULONGLONG deadline = GetTickCount64() + timeoutMs;
    std::vector<ProcessEntry> alive = entries;
    for (;;) {
        std::vector<ProcessEntry> remaining;
        for (const auto& entry : alive) {
            if (processAlive(entry.pid)) remaining.push_back(entry);
        }
        alive.swap(remaining);
        if (alive.empty() || GetTickCount64() >= deadline) return alive;
        Sleep(100);
    }
}

inline std::vector<ProcessEntry> terminateProcesses(const std::vector<ProcessEntry>& entries) {
    std::vector<ProcessEntry> ended;
    for (const auto& entry : entries) {
        HANDLE process = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, entry.pid);
        if (!process) continue;
        if (TerminateProcess(process, 1) && WaitForSingleObject(process, 5000) == WAIT_OBJECT_0) {
            ended.push_back(entry);
        }
        CloseHandle(process);
    }
    return ended;
}

inline std::vector<ProcessEntry> fileLockers(const std::wstring& file) {
    std::vector<ProcessEntry> out;
    DWORD session = 0;
    wchar_t key[CCH_RM_SESSION_KEY + 1]{};
    if (RmStartSession(&session, 0, key) != ERROR_SUCCESS) return out;
    LPCWSTR resources[] = {file.c_str()};
    if (RmRegisterResources(session, 1, resources, 0, nullptr, 0, nullptr) == ERROR_SUCCESS) {
        UINT needed = 0;
        UINT count = 0;
        DWORD reasons = 0;
        std::vector<RM_PROCESS_INFO> info(8);
        DWORD status = RmGetList(session, &needed, &count, info.data(), &reasons);
        if (status == ERROR_MORE_DATA && needed > 0) {
            info.resize(needed);
            count = needed;
            status = RmGetList(session, &needed, &count, info.data(), &reasons);
        }
        if (status == ERROR_SUCCESS) {
            for (UINT i = 0; i < count && i < info.size(); ++i) {
                DWORD pid = info[i].Process.dwProcessId;
                std::wstring path = processImagePath(pid);
                std::wstring name = path.empty() ? std::wstring(info[i].strAppName) : baseName(path);
                bool seen = false;
                for (const auto& existing : out) {
                    if (existing.pid == pid) seen = true;
                }
                if (seen || (name.empty() && pid == 0)) continue;
                if (name.empty()) name = L"PID " + std::to_wstring((unsigned long)pid);
                out.push_back({pid, name, path});
            }
        }
    }
    RmEndSession(session);
    return out;
}

inline bool scheduleDeleteOnReboot(const std::wstring& path) {
    return MoveFileExW(path.c_str(), nullptr, MOVEFILE_DELAY_UNTIL_REBOOT) != 0;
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
