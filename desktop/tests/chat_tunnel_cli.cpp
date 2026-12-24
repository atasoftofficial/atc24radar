// ATASOFT v10.0.0 - desktop chat tunnel probe used by tools/tunnel-e2e.mjs.
//
// This links the REAL desktop Client::sendChat() / Client::fetchChat() over
// WinHTTP from desktop/src/client.cpp, so the end-to-end test exercises the
// exact wire code the Windows app uses, not a re-implementation.
//
// Usage:
//   chat_tunnel_cli.exe <origin> <token> <csrf> <scope:global|local> send <message>
//   chat_tunnel_cli.exe <origin> <token> <csrf> <scope:global|local> read <after>
#include "client.h"

#include <cstdio>
#include <cstdlib>
#include <string>

using namespace atc;

static std::string jsonEscapeOut(const std::string& value) {
    std::string out;
    for (unsigned char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out.push_back((char)c); break;
        }
    }
    return out;
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 6) {
        std::wprintf(L"usage: chat_tunnel_cli <origin> <token> <csrf> <scope> <send|read> [arg]\n");
        return 2;
    }
    Client net;
    net.origin = argv[1];
    net.cookieName = "atasoft_session";
    net.token = wideToUtf8(argv[2]);
    net.csrf = wideToUtf8(argv[3]);
    net.signedIn = !net.token.empty();
    const std::string scope = wideToUtf8(argv[4]);
    const std::string mode = wideToUtf8(argv[5]);

    if (mode == "send") {
        const std::string body = argc > 6 ? wideToUtf8(argv[6]) : std::string();
        Res<ChatMessage> result = net.sendChat(scope, body);
        std::printf("{\"ok\":%s,\"status\":%d,\"error\":\"%s\",\"id\":%lld,\"scope\":\"%s\",\"name\":\"%s\",\"body\":\"%s\"}\n",
                    result.ok ? "true" : "false", result.status, jsonEscapeOut(result.error).c_str(),
                    result.value.id, jsonEscapeOut(result.value.scope).c_str(),
                    jsonEscapeOut(result.value.name).c_str(), jsonEscapeOut(result.value.body).c_str());
        return result.ok ? 0 : 1;
    }
    if (mode == "read") {
        const long long after = argc > 6 ? std::atoll(wideToUtf8(argv[6]).c_str()) : 0;
        Res<ChatFeed> result = net.fetchChat(scope, after);
        std::printf("{\"ok\":%s,\"status\":%d,\"error\":\"%s\",\"can_send\":%s,\"messages\":[",
                    result.ok ? "true" : "false", result.status, jsonEscapeOut(result.error).c_str(),
                    result.value.canSend ? "true" : "false");
        for (size_t i = 0; i < result.value.messages.size(); ++i) {
            const ChatMessage& m = result.value.messages[i];
            std::printf("%s{\"id\":%lld,\"scope\":\"%s\",\"name\":\"%s\",\"body\":\"%s\",\"mine\":%s}",
                        i ? "," : "", m.id, jsonEscapeOut(m.scope).c_str(), jsonEscapeOut(m.name).c_str(),
                        jsonEscapeOut(m.body).c_str(), m.mine ? "true" : "false");
        }
        std::printf("]}\n");
        return result.ok ? 0 : 1;
    }
    std::wprintf(L"unknown mode\n");
    return 2;
}
