#include <windows.h>

#include <string>
#include <vector>

#ifndef DESKTOP_ALL_ACCESS
#define DESKTOP_ALL_ACCESS 0x000F01FF
#endif

namespace {

std::wstring quoteArg(const std::wstring& arg) {
    if (!arg.empty() && arg.find_first_of(L" \t\"") == std::wstring::npos) return arg;
    std::wstring out = L"\"";
    size_t backslashes = 0;
    for (wchar_t c : arg) {
        if (c == L'\\') {
            ++backslashes;
            continue;
        }
        if (c == L'"') {
            out.append(backslashes * 2 + 1, L'\\');
            out += c;
            backslashes = 0;
            continue;
        }
        out.append(backslashes, L'\\');
        backslashes = 0;
        out += c;
    }
    out.append(backslashes * 2, L'\\');
    out += L"\"";
    return out;
}

}

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) return 64;
    const wchar_t* desktopName = argv[1];
    HDESK desktop = OpenDesktopW(desktopName, 0, FALSE, DESKTOP_ALL_ACCESS);
    if (!desktop) desktop = CreateDesktopW(desktopName, nullptr, nullptr, 0, DESKTOP_ALL_ACCESS, nullptr);
    if (!desktop) return 65;
    std::wstring command = quoteArg(argv[2]);
    for (int i = 3; i < argc; ++i) {
        command += L" ";
        command += quoteArg(argv[i]);
    }
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info, sizeof(info));
    }
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.lpDesktop = const_cast<wchar_t*>(desktopName);
    PROCESS_INFORMATION pi{};
    std::vector<wchar_t> buffer(command.begin(), command.end());
    buffer.push_back(L'\0');
    if (!CreateProcessW(nullptr, buffer.data(), nullptr, nullptr, FALSE, CREATE_SUSPENDED, nullptr, nullptr, &si, &pi)) {
        if (job) CloseHandle(job);
        CloseDesktop(desktop);
        return 66;
    }
    if (job) AssignProcessToJobObject(job, pi.hProcess);
    ResumeThread(pi.hThread);
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    if (job) {
        for (int i = 0; i < 80; ++i) {
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
            if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &accounting, sizeof(accounting), nullptr)) break;
            if (accounting.ActiveProcesses == 0) break;
            Sleep(100);
        }
        CloseHandle(job);
    }
    CloseDesktop(desktop);
    return (int)code;
}
