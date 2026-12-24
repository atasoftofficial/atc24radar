#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::startWorker() {
    worker = std::thread([this] {
        Snapshot work;
        work.user = client.user;
        work.signedIn = client.signedIn;
        work.position = client.position;
        work.restoring = client.signedIn;
        work.loginState = client.signedIn ? "idle" : "signed_out";
        publish(work);

        bool restored = false;
        bool loginPending = false;
        auto nextLoginPoll = std::chrono::steady_clock::now();
        auto nextTracked = std::chrono::steady_clock::now();
        auto nextBoard = std::chrono::steady_clock::now();
        auto nextStatus = std::chrono::steady_clock::now();
        auto nextPosition = std::chrono::steady_clock::now();
        auto nextUpdate = std::chrono::steady_clock::now();
        auto loginStarted = std::chrono::steady_clock::now();
        auto lastPublish = std::chrono::steady_clock::now();

        auto persistUser = [&] {
            loginBusy = false;
            work.signedIn = client.signedIn;
            work.user = client.user;
            work.position = client.position;
            work.loginState = client.signedIn ? "idle" : "signed_out";
            work.authUrl.clear();
            work.loginError.clear();
            if (client.signedIn) startLiveFeed();
            publish(work);
        };

        auto downloadStarted = std::chrono::steady_clock::now();
        auto nextReadyPoll = std::chrono::steady_clock::now();
        auto beginDownload = [&] {
            if (work.update.version.empty()) return;
            if (startUpdater(L"--download")) {
                work.updateDownloading = true;
                work.updateDownloaded = false;
                downloadStarted = std::chrono::steady_clock::now();
            }
        };
        auto refreshUpdate = [&] {
            auto result = client.fetchUpdate();
            if (!result.ok) return;
            const bool sameDownload = work.updateDownloading && work.update.version == result.value.version;
            work.update = result.value;
            work.updateCheckedAt = (long long)time(nullptr);
            if (sameDownload) return;
            work.updateDownloading = false;
            work.updateDownloaded = false;
            if (!work.update.available) return;
            if (updateIsReady(work.update.version)) {
                work.updateDownloaded = true;
            } else if (backgroundUpdates.load()) {
                beginDownload();
            }
        };

        while (running) {
            auto now = std::chrono::steady_clock::now();

            // A live feed worker that got a 401/403 ends its generation. Sign
            // out once, from this single thread, so the UI and chat cannot be
            // left half-authenticated.
            if (liveAuthLost.exchange(false)) {
                stopLiveFeed();
                client.clearSession();
                work = Snapshot{};
                work.restoring = false;
                work.loginState = "signed_out";
                work.sessionError = "Your session expired. Sign in again.";
                publish(work);
            }

            if (!restored) {
                restored = true;
                if (client.signedIn) {
                    auto result = client.restore();
                    if (result.ok) {
                        work.signedIn = true;
                        work.user = client.user;
                        work.position = client.position;
                        work.sessionError.clear();
                        work.loginState = "idle";
                        startLiveFeed();
                    } else if (result.status == 401 || result.status == 403) {
                        work.signedIn = false;
                        work.loginState = result.status == 401 ? "signed_out" : "error";
                        work.loginError = result.error;
                        work.sessionError = result.error;
                    } else {
                        // Offline is not the same as signed out; keep the token
                        // and let the next poll recover.
                        work.signedIn = client.signedIn;
                        work.sessionError = result.error;
                    }
                }
                work.restoring = false;
                publish(work);
                nextBoard = now;
                nextStatus = now;
                nextPosition = now;
                nextUpdate = now;
            }

            std::string command;
            {
                std::lock_guard<std::mutex> lock(commandMutex);
                if (!commands.empty()) {
                    command = commands.front();
                    commands.pop_front();
                }
            }
            if (!command.empty()) {
                if (command == "signin") {
                    // Hand the browser the link before any network round trip.
                    // The approval page registers the pending challenge itself,
                    // so a slow API, a 503 or an old upload can never leave the
                    // SIGN IN button looking dead again.
                    if (!client.prepareLogin()) {
                        work.loginState = "error";
                        work.loginError = "Could not create a secure sign-in challenge.";
                        loginBusy = false;
                    } else {
                        work.loginState = "waiting";
                        work.loginError.clear();
                        work.authUrl = wideToUtf8(client.loginUrl());
                        loginPending = true;
                        loginStarted = now;
                        nextLoginPoll = now;
                        loginBusy = false;
                        auto message = std::make_unique<std::wstring>(utf8ToWide(work.authUrl));
                        if (PostMessageW(hwnd, WM_APP_AUTH_URL, 0, (LPARAM)message.get())) {
                            message.release(); // the window procedure owns and deletes it
                        }
                    }
                    publish(work);
                } else if (command == "signin:cancel") {
                    loginPending = false;
                    work.loginState = "idle";
                    work.loginError.clear();
                    publish(work);
                } else if (command.rfind("deep:", 0) == 0) {
                    std::string code = command.substr(5);
                    auto result = client.exchangeCode(code, {});
                    if (result.ok) {
                        persistUser();
                        nextStatus = now;
                        loginPending = false;
                    } else {
                        work.loginState = "error";
                        work.loginError = result.error;
                        publish(work);
                    }
                } else if (command == "logout") {
                    stopLiveFeed();
                    client.logout();
                    loginPending = false;
                    work = Snapshot{};
                    work.restoring = false;
                    work.loginState = "signed_out";
                    publish(work);
                } else if (command.rfind("board:", 0) == 0) {
                    auto rest = command.substr(6);
                    auto colon = rest.find(':');
                    if (colon != std::string::npos) {
                        std::string icao = rest.substr(0, colon);
                        std::string type = rest.substr(colon + 1);
                        auto result = client.fetchBoard(icao, type);
                        if (result.ok) {
                            work.board = result.value;
                            work.boardAirport = icao;
                            work.boardType = type;
                        } else {
                            work.error = result.error;
                        }
                        publish(work);
                    }
                } else if (command.rfind("charts:", 0) == 0) {
                    const std::string icao = command.substr(7);
                    auto result = client.fetchApproachCharts(icao);
                    if (result.ok) {
                        work.approachCharts = std::move(result.value);
                        work.approachChartAirport = icao;
                        work.approachChartError.clear();
                        work.approachChartsLoaded = true;
                    } else {
                        work.approachChartError = result.error;
                        work.approachChartsLoaded = true;
                    }
                    publish(work);
                } else if (command == "replaylist") {
                    auto result = client.fetchReplayRecent();
                    if (result.ok) {
                        work.replays = result.value;
                        work.replayError.clear();
                    } else {
                        work.replayError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("replay:load:", 0) == 0) {
                    auto result = client.fetchReplay(command.substr(12));
                    if (result.ok) {
                        work.replay = result.value;
                        work.replayError.clear();
                    } else {
                        work.replayError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("replayglobal:", 0) == 0) {
                    // Payload: date|hour|minute|window in the local timezone.
                    std::vector<std::string> parts = atc::split(command.substr(13), '|');
                    while (parts.size() < 4) parts.push_back("");
                    int windowMinutes = 60;
                    try { windowMinutes = std::stoi(parts[3]); } catch (...) { windowMinutes = 60; }
                    windowMinutes = std::max(15, std::min(1440, windowMinutes));
                    std::string label;
                    auto result = client.fetchReplayGlobal(parts[0], parts[1], parts[2], windowMinutes, "", &label);
                    if (result.ok) {
                        work.replays = result.value;
                        work.replayGlobalLabel = label;
                        work.replayError.clear();
                    } else {
                        work.replays.clear();
                        work.replayGlobalLabel.clear();
                        work.replayError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("replayedit:", 0) == 0) {
                    // Payload: callsign|edited callsign ("-" clears)|altitude offset ft.
                    std::vector<std::string> parts = atc::split(command.substr(11), '|');
                    while (parts.size() < 3) parts.push_back("");
                    // Strict integer parse: reject malformed drafts such as "5-0".
                    const std::string altText = trim(parts[2]);
                    bool altValid = !altText.empty() && altText.size() <= 7;
                    for (size_t i = 0; i < altText.size() && altValid; i++) {
                        const char c = altText[i];
                        if (i == 0 && c == '-') continue;
                        if (!std::isdigit((unsigned char)c)) altValid = false;
                    }
                    int altitudeOffset = 0;
                    if (altValid) {
                        try { altitudeOffset = std::stoi(altText); } catch (...) { altitudeOffset = 0; }
                    }
                    altitudeOffset = std::max(-20000, std::min(20000, altitudeOffset));
                    const std::string edited = parts[1] == "-" ? std::string() : upper(trim(parts[1]));
                    long long from = 0, to = 0;
                    if (!work.replay.points.empty()) {
                        from = work.replay.points.front().ts;
                        to = work.replay.points.back().ts;
                    }
                    auto saved = client.saveReplayEdit(parts[0], from, to, edited, altitudeOffset);
                    if (saved.ok) {
                        auto reloaded = client.fetchReplay(parts[0]);
                        if (reloaded.ok) {
                            work.replay = reloaded.value;
                            work.replayError.clear();
                        } else {
                            work.replayError = reloaded.error;
                        }
                    } else {
                        work.replayError = saved.error;
                    }
                    publish(work);
                } else if (command.rfind("radartools:", 0) == 0) {
                    const std::string icao = upper(command.substr(11));
                    auto result = client.fetchRadarTools(icao);
                    if (result.ok) {
                        work.radarTools = result.value;
                        work.radarToolsAirport = icao;
                        work.radarToolsAt = (long long)time(nullptr);
                        work.radarToolsError.clear();
                    } else {
                        work.radarToolsAirport = icao;
                        work.radarTools = RadarTools{};
                        work.radarToolsError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("goaround:", 0) == 0) {
                    // Fire-and-forget. The stage detector has already spoken and
                    // drawn its card; a statistics write must not feed back into
                    // approach state or block the UI if the host is offline.
                    std::vector<std::string> parts = atc::split(command.substr(9), '|');
                    if (parts.size() >= 4) {
                        client.recordGoAround(parts[0], parts[1], parts[2], parts[3]);
                    }
                } else if (command == "status") {
                    auto result = client.fetchStatus();
                    if (result.ok) {
                        work.status = result.value;
                        work.statusAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.status.ok = true;
                        work.status.maintenance = true;
                        work.status.key = "maintenance";
                        work.status.label = "Maintenance in progress";
                    }
                    publish(work);
                } else if (command.rfind("chat:poll", 0) == 0) {
                    const std::string scope = command.size() > 10 ? command.substr(10) : "global";
                    auto& messages = scope == "local" ? work.chatLocalMessages : work.chatGlobal;
                    auto& cursor = scope == "local" ? work.chatAfterLocal : work.chatAfterGlobal;
                    auto result = client.fetchChat(scope, cursor);
                    if (result.ok) {
                        work.chatOnline = true;
                        work.chatConnectionError.clear();
                        for (auto& message : result.value.messages) {
                            if (message.id <= cursor) continue;
                            cursor = std::max(cursor, message.id);
                            messages.push_back(std::move(message));
                        }
                        // The browser trims a channel to its last 200 messages.
                        if (messages.size() > 260) {
                            messages.erase(messages.begin(), messages.begin() + (long)(messages.size() - 200));
                        }
                        if (scope == "local") work.chatLoadedLocal = true;
                        else work.chatLoadedGlobal = true;
                        work.chatCanSend = result.value.canSend;
                        work.chatGroups = std::move(result.value.groups);
                        work.chatPositions = std::move(result.value.positions);
                        if (result.value.serverTime > 0) work.chatServerTime = result.value.serverTime;
                    } else {
                        work.chatOnline = false;
                        if (result.status == 401) {
                            work.chatConnectionError = "Chat session expired - sign in again.";
                        } else if (result.status == 403) {
                            work.chatConnectionError = result.error.empty()
                                ? "Verify your Discord account to use chat."
                                : result.error;
                        } else if (result.status == 0) {
                            work.chatConnectionError = "Chat is offline - retrying.";
                        } else {
                            work.chatConnectionError = "Chat is unavailable (HTTP " +
                                std::to_string(result.status) + ") - retrying.";
                        }
                    }
                    publish(work);
                } else if (command.rfind("track:", 0) == 0) {
                    auto result = client.trackAircraft(command.substr(6));
                    if (result.ok) {
                        work.tracked = result.value;
                        work.trackedAt = (long long)time(nullptr);
                    }
                    publish(work);
                } else if (command == "chat:reset") {
                    work.chatGlobal.clear();
                    work.chatLocalMessages.clear();
                    work.chatAfterGlobal = 0;
                    work.chatAfterLocal = 0;
                    work.chatLoadedGlobal = false;
                    work.chatLoadedLocal = false;
                    work.chatGroups.clear();
                    work.chatPositions.clear();
                    work.chatServerTime = 0;
                    work.chatError.clear();
                    work.chatConnectionError.clear();
                    work.chatOnline = false;
                    publish(work);
                } else if (command.rfind("chat:send:", 0) == 0) {
                    std::string rest = command.substr(10);
                    const bool local = rest.rfind("local:", 0) == 0;
                    const size_t prefix = local ? 6 : 7;
                    const std::string text = rest.size() > prefix ? rest.substr(prefix) : std::string();
                    auto result = client.sendChat(local ? "local" : "global", text);
                    if (result.ok) {
                        auto& messages = local ? work.chatLocalMessages : work.chatGlobal;
                        auto& cursor = local ? work.chatAfterLocal : work.chatAfterGlobal;
                        work.chatOnline = true;
                        work.chatConnectionError.clear();
                        if (result.value.id > cursor) {
                            cursor = result.value.id;
                            messages.push_back(result.value);
                        }
                        ++work.chatSentCount;
                        work.chatError.clear();
                    } else {
                        work.chatError = result.error;
                        ++work.chatErrorCount;
                    }
                    publish(work);
                } else if (command == "atis:refresh") {
                    auto result = client.fetchAtis();
                    if (result.ok) {
                        work.atis = std::move(result.value);
                        work.atisAt = (long long)time(nullptr);
                        work.atisStatus = 200;
                    } else {
                        work.atisStatus = result.status;
                    }
                    publish(work);
                } else if (command.rfind("flightops:", 0) == 0) {
                    // key|fl|squawk|dep|arr|rwy|sid|stand|rmk|cleared|type
                    // [|callsign|route|climb|publish] (Turn 31: FPL SAVE sends
                    // the last four; panel-ops keeps the 11-part form).
                    auto parts = atc::split(command.substr(10), '|');
                    if (parts.size() >= 11) {
                        const std::string by = client.user.robloxName.empty()
                            ? client.user.displayName() : client.user.robloxName;
                        FlightOpsRecord fields;
                        fields.fl = parts[1];
                        fields.squawk = parts[2];
                        fields.dep = parts[3];
                        fields.arr = parts[4];
                        fields.rwy = parts[5];
                        fields.sid = parts[6];
                        fields.stand = parts[7];
                        fields.rmk = parts[8];
                        fields.cleared = parts[9];
                        fields.type = parts[10];
                        bool publishFpl = false;
                        if (parts.size() >= 15) {
                            fields.callsign = parts[11];
                            fields.route = parts[12];
                            fields.climb = parts[13];
                            publishFpl = parts[14] == "1";
                        }
                        auto result = client.updateFlightBoard(parts[0], by, fields, publishFpl);
                        if (result.ok) {
                            work.flightBoard[parts[0]] = result.value;
                            work.flightBoardShared = true;
                            work.flightBoardError.clear();
                            work.flightBoardAt = (long long)time(nullptr);
                        } else {
                            if (result.hasValue) {
                                // A 403 amendment gate can still have saved the
                                // context fields and the ungated squawk. Show
                                // what the server accepted, alongside the reason.
                                work.flightBoard[parts[0]] = result.value;
                                work.flightBoardShared = true;
                                work.flightBoardAt = (long long)time(nullptr);
                            } else {
                                work.flightBoardShared = false;
                            }
                            work.flightBoardError = result.error.empty()
                                ? "The shared flight board did not accept the change."
                                : result.error;
                            // Tell the UI the write failed so the window stops
                            // claiming PUBLISHED and SAVE can retry it.
                            work.flightBoardFailedKey = parts[0];
                            ++work.flightBoardFailSeq;
                        }
                        publish(work);
                    }
                } else if (command == "update:check") {
                    refreshUpdate();
                    publish(work);
                } else if (command == "update:download") {
                    beginDownload();
                    publish(work);
                }
            }

            if (loginPending && now >= nextLoginPoll) {
                nextLoginPoll = now + std::chrono::seconds(2);
                auto poll = client.pollLogin({}, {});
                if (poll.ok && poll.value == "signed_in") {
                    persistUser();
                    loginPending = false;
                    nextStatus = now;
                } else if (!poll.ok && poll.status != 0 && poll.status != 429) {
                    if (poll.unauthorized()) {
                        work.loginState = "error";
                        work.loginError = poll.error;
                        loginPending = false;
                        publish(work);
                    }
                }
                if (now - loginStarted > std::chrono::minutes(10)) {
                    loginPending = false;
                    loginBusy = false;
                    work.loginState = "error";
                    work.loginError = "The sign-in request expired. Try again.";
                    publish(work);
                }
            }

            if (client.signedIn) {
                // Aircraft, ATIS and controllers live in the dedicated feed
                // workers above. This thread keeps chat, board, status, tracked
                // and updates responsive without ever queueing in front of a
                // 1 s aircraft frame.
                if (now >= nextTracked) {
                    nextTracked = now + std::chrono::seconds(10);
                    auto result = client.fetchTracked();
                    if (result.ok) {
                        work.tracked = result.value;
                        work.trackedAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.tracked = TrackedSnapshot{};
                        work.trackedAt = 0;
                    }
                }
                if (now >= nextBoard) {
                    nextBoard = now + std::chrono::seconds(2);
                    auto result = client.fetchFlightBoard();
                    if (result.ok) {
                        work.flightBoard = std::move(result.value);
                        work.flightBoardShared = true;
                        work.flightBoardError.clear();
                        work.flightBoardAt = (long long)time(nullptr);
                    } else {
                        work.flightBoardShared = false;
                        work.flightBoardError = result.error;
                        if (result.status == 503) {
                            work.flightBoard.clear();
                            work.flightBoardAt = 0;
                        }
                    }
                }
                if (now >= nextStatus) {
                    nextStatus = now + std::chrono::seconds(20);
                    auto result = client.fetchStatus();
                    if (result.ok) {
                        work.status = result.value;
                        work.statusAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.status.ok = true;
                        work.status.maintenance = true;
                        work.status.key = "maintenance";
                        work.status.label = "Maintenance in progress";
                    }
                }
                if (now >= nextPosition) {
                    // A queue join or an ATC claim has to appear on Discord and
                    // in the scope within a couple of seconds, not on the next
                    // half-minute tick.
                    nextPosition = now + std::chrono::seconds(3);
                    client.fetchPosition();
                    work.position = client.position;
                    if (!client.signedIn) {
                        stopLiveFeed();
                        work.signedIn = false;
                        work.loginState = "signed_out";
                        work.sessionError = "Your session expired. Sign in again.";
                    }
                }
            }

            // The manifest is checked every 30 s even when the session has
            // expired: the update feed is public and Settings stays useful.
            if (now >= nextUpdate) {
                nextUpdate = now + std::chrono::seconds(30);
                refreshUpdate();
            }
            if (now >= nextReadyPoll) {
                nextReadyPoll = now + std::chrono::seconds(2);
                if (work.updateDownloading) {
                    if (updateIsReady(work.update.version)) {
                        work.updateDownloading = false;
                        work.updateDownloaded = true;
                        publish(work);
                    } else if (now - downloadStarted > std::chrono::minutes(5)) {
                        // A stuck download must not keep the card spinning
                        // forever; the next minute retries.
                        work.updateDownloading = false;
                        publish(work);
                    }
                }
            }

            if (now - lastPublish > std::chrono::milliseconds(300)) {
                lastPublish = now;
                publish(work);
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
    });
}

void App::applyLiveAircraft(std::vector<Aircraft> aircraft, bool appendTrail) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    const long long now = (long long)time(nullptr);
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> nextTrails;
    for (auto& ac : aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        auto old = liveFeed.trails.find(key);
        if (appendTrail) {
            std::vector<std::array<double, 4>> trail =
                old != liveFeed.trails.end() ? old->second : ac.trail;
            const std::array<double, 4> point{ac.x, ac.y, (double)ac.altitude, ac.ground ? 1.0 : 0.0};
            if (trail.empty() || std::abs(trail.back()[0] - point[0]) > 1e-6 ||
                std::abs(trail.back()[1] - point[1]) > 1e-6) {
                trail.push_back(point);
            }
            if (trail.size() > 3000) {
                trail.erase(trail.begin(), trail.begin() + (long)(trail.size() - 3000));
            }
            ac.trail = trail;
        } else if (ac.trail.empty() && old != liveFeed.trails.end()) {
            ac.trail = old->second;
        }
        if (!ac.trail.empty()) nextTrails[key] = ac.trail;
    }
    liveFeed.trails.swap(nextTrails);
    liveFeed.aircraft = std::move(aircraft);
    liveFeed.dataAt = now;
    liveFeed.dataFrameSeq++;
    liveFeed.dataStatus = 200;
}

void App::applyLiveTrails(
    const std::unordered_map<std::string, std::vector<std::array<double, 4>>>& trails) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    for (const auto& entry : trails) {
        if (entry.first.empty() || entry.second.size() < 2) continue;
        // The server answer is authoritative for the flight boundary: its
        // 900 s session split must replace a longer local vector, otherwise a
        // reused callsign could be joined across two flights. The live poll
        // appends the newest point again on its next frame.
        liveFeed.trails[entry.first] = entry.second;
    }
    for (auto& ac : liveFeed.aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        auto stored = liveFeed.trails.find(key);
        if (stored != liveFeed.trails.end()) {
            ac.trail = stored->second;
        }
    }
}

void App::applyLiveAtis(std::vector<AtisReport> atis) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.atis = std::move(atis);
    liveFeed.atisAt = (long long)time(nullptr);
    liveFeed.atisStatus = 200;
}

void App::applyLiveControllers(std::vector<Controller> controllers) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.controllers = std::move(controllers);
    liveFeed.controllersAt = (long long)time(nullptr);
}

// 10.0.0: every feed sleep goes through here. stopLiveFeed() sets liveRunning
// false and notifies, so a worker parked in a backoff sleep returns at once
// instead of holding join() for up to 30 seconds on logout / sign-in swap.
void App::liveWaitFor(std::chrono::milliseconds duration) {
    std::unique_lock<std::mutex> lock(liveStopMutex);
    liveStopCv.wait_for(lock, duration, [this] { return !liveRunning.load() || !running.load(); });
}

void App::startLiveFeed() {
    // A sign-in change starts a new generation. Joining the old threads here
    // is safe: this method runs on the main worker, never on a feed thread.
    stopLiveFeed();
    std::lock_guard<std::mutex> life(liveThreadMutex);
    if (!running || liveRunning.exchange(true)) return;
    liveAuthLost = false;

    const std::string token = client.token;
    const std::string cookieName = client.cookieName;
    const std::wstring origin = client.origin;
    const std::string cookie = token.empty() ? std::string() : cookieName + "=" + token;
    {
        std::lock_guard<std::mutex> lock(liveFeed.mutex);
        liveFeed.sseConnected = false;
        liveFeed.sseReconnects = 0;
    }

    auto makeClient = [origin, token, cookieName]() {
        Client net;
        net.origin = origin;
        net.token = token;
        net.cookieName = cookieName;
        net.signedIn = true;
        return net;
    };

    // 2 Hz aircraft poll. It always reads the public API first; the SSE thread
    // adds the same frames a moment sooner when the host allows a stream.
    feedAircraftThread = std::thread([this, makeClient] {
        Client net = makeClient();
        auto next = std::chrono::steady_clock::now();
        while (liveRunning && running) {
            auto result = net.fetchAircraft();
            if (result.ok) {
                applyLiveAircraft(std::move(result.value), true);
            } else {
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.dataStatus = result.status;
                }
                // Only 401 means the session is gone. A 403 can be a
                // consent/ban/WAF answer; clearing the token for it would
                // force a needless sign-in and lose the desktop pairing.
                if (result.status == 401) {
                    liveAuthLost = true;
                    liveRunning = false;
                    break;
                }
            }
            auto now = std::chrono::steady_clock::now();
            next += std::chrono::milliseconds(500);
            if (next < now - std::chrono::milliseconds(1500)) next = now + std::chrono::milliseconds(500);
            const long long waitMs = std::chrono::duration_cast<std::chrono::milliseconds>(
                next - std::chrono::steady_clock::now()).count();
            liveWaitFor(std::chrono::milliseconds(std::max(20LL, waitMs)));
        }
    });

    // Visible/selected history gets its own worker. It requests only the
    // scope's own callsigns, at most once every five seconds, so a 24 h query
    // can never sit in front of the 1 Hz aircraft poll.
    feedTrailThread = std::thread([this, makeClient] {
        Client net = makeClient();
        long long lastVersion = -1;
        long long lastAttempt = 0;
        long long lastSuccess = 0;
        while (liveRunning && running) {
            std::unordered_set<std::string> wanted;
            std::string selected;
            long long version = 0;
            {
                std::lock_guard<std::mutex> lock(trailWantedMutex);
                wanted = trailWanted;
                selected = trailWantedSelected;
                version = trailWantedVersion;
            }
            const long long now = (long long)time(nullptr);
            const bool changed = version != lastVersion;
            const bool refresh = lastSuccess > 0 && now - lastSuccess >= 60;
            if (!wanted.empty() && (changed || refresh) && now - lastAttempt >= 5) {
                std::vector<std::string> list;
                list.reserve(wanted.size() + 1);
                if (!selected.empty() && wanted.count(selected)) list.push_back(selected);
                for (const auto& callsign : wanted) {
                    if (!selected.empty() && callsign == selected) continue;
                    list.push_back(callsign);
                }
                if (list.size() > 24) list.resize(24);
                auto result = net.fetchTrails(list, selected);
                lastAttempt = now;
                if (result.ok) {
                    bool any = false;
                    for (const auto& entry : result.value.trails) {
                        if (entry.second.size() >= 2) {
                            any = true;
                            break;
                        }
                    }
                    if (any) {
                        applyLiveTrails(result.value.trails);
                        lastVersion = version;
                        lastSuccess = now;
                    } else {
                        // A new flight may have no archive rows for a second or
                        // two. Do not treat the empty answer as a 60 s success;
                        // retry on the normal five second cadence.
                        lastVersion = -1;
                    }
                } else {
                    // A transient 429/5xx must not wait for the one-minute
                    // refresh; retry on the same bounded cadence.
                    lastVersion = -1;
                }
            }
            liveWaitFor(std::chrono::milliseconds(500));
        }
    });

    // Controllers and ATIS get their own worker: every second while the
    // stream is down, and otherwise straight from the stream. A slow roster
    // or ATIS call can never delay a single aircraft frame.
    feedMetaThread = std::thread([this, makeClient] {
        Client controllersNet = makeClient();
        Client atisNet = makeClient();
        auto nextControllers = std::chrono::steady_clock::now();
        auto nextAtis = std::chrono::steady_clock::now();
        while (liveRunning && running) {
            auto now = std::chrono::steady_clock::now();
            bool streamUp = false;
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                const long long nowSeconds = (long long)time(nullptr);
                streamUp = liveFeed.sseConnected && liveFeed.sseAt > 0 &&
                           ageSeconds(nowSeconds, liveFeed.sseAt) <= 10;
            }
            // While the stream is up it already pushes controllers and ATIS
            // the moment their shared cache changes; polling them too would
            // spend three API requests a second per controller for the same
            // bytes. When the stream drops, this worker becomes the 1 s
            // polling fallback until it reconnects.
            if (!streamUp && now >= nextControllers) {
                nextControllers = now + std::chrono::seconds(1);
                auto result = controllersNet.fetchControllers();
                if (result.ok) applyLiveControllers(std::move(result.value));
            }
            if (!streamUp && now >= nextAtis) {
                nextAtis = now + std::chrono::seconds(1);
                auto result = atisNet.fetchAtis();
                if (result.ok) applyLiveAtis(std::move(result.value));
            }
            liveWaitFor(std::chrono::milliseconds(100));
        }
    });

    // One multiplexed SSE connection carries aircraft, controllers, ATIS and
    // flight plans. It reconnects with a short backoff on any close. A 401/403
    // only slows the retry: the 1 Hz poll decides whether the session is gone.
    feedStreamThread = std::thread([this, origin, cookie, token] {
        using namespace std::chrono;
        int backoff = 500;
        while (liveRunning && running) {
            auto stream = std::make_shared<SseStream>();
            {
                std::lock_guard<std::mutex> lock(liveStreamMutex);
                liveStream = stream;
            }
            std::wstring error;
            if (!stream->open(origin + L"/api/sse/acft-data", cookie, token, 8000, error)) {
                const int status = stream->status;
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.sseConnected = false;
                }
                // A missing desktop API path (old host) also answers 401 here.
                // Polling decides whether the session is really gone, so the
                // stream backs off instead of signing the app out by itself.
                const int wait = (status == 401 || status == 403) ? 30000 : backoff;
                liveWaitFor(milliseconds(wait));
                backoff = std::min(8000, backoff * 2);
                continue;
            }
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                liveFeed.sseConnected = true;
                liveFeed.sseAt = (long long)time(nullptr);
                liveFeed.sseReconnects++;
            }
            backoff = 750;
            bool upstreamOk = true;
            while (liveRunning && running) {
                std::string eventName, data;
                const int got = stream->read(eventName, data, error);
                if (got < 0) break;
                if (got == 0) continue;
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.sseAt = (long long)time(nullptr);
                }
                J json = J::parse(data);
                if (eventName == "status") {
                    upstreamOk = json["upstream"].flag(true);
                } else if (eventName == "aircraft") {
                    // An empty map with upstream down is not "no traffic"; keep
                    // the last good scope until the status event says OK again.
                    if (upstreamOk || json.size() > 0) {
                        applyLiveAircraft(Client::parseAircraft(json), false);
                    }
                } else if (eventName == "controllers") {
                    applyLiveControllers(Client::parseControllers(json));
                } else if (eventName == "atis") {
                    applyLiveAtis(Client::parseAtis(json));
                }
            }
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                liveFeed.sseConnected = false;
            }
            if (liveRunning && running) {
                liveWaitFor(milliseconds(backoff));
                backoff = std::min(8000, backoff * 2);
            }
        }
        {
            std::lock_guard<std::mutex> lock(liveStreamMutex);
            liveStream.reset();
        }
    });
}

void App::stopLiveFeed() {
    std::lock_guard<std::mutex> life(liveThreadMutex);
    liveRunning = false;
    // Wake parked workers and abort a blocking SSE read before joining. The
    // old order joined first, so a 30 s 401 backoff or a quiet stream read
    // froze logout / sign-in swap for the whole wait.
    liveStopCv.notify_all();
    {
        std::lock_guard<std::mutex> lock(liveStreamMutex);
        if (liveStream) liveStream->cancel();
    }
    if (feedAircraftThread.joinable()) feedAircraftThread.join();
    if (feedTrailThread.joinable()) feedTrailThread.join();
    if (feedMetaThread.joinable()) feedMetaThread.join();
    if (feedStreamThread.joinable()) feedStreamThread.join();
    {
        std::lock_guard<std::mutex> lock(liveStreamMutex);
        liveStream.reset();
    }
    {
        std::lock_guard<std::mutex> wanted(trailWantedMutex);
        trailWanted.clear();
        trailWantedSelected.clear();
        ++trailWantedVersion;
    }
    // A signed-out window must not keep drawing the previous account's last
    // frame. Clear every dataset, not just the stream flag.
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.aircraft.clear();
    liveFeed.atis.clear();
    liveFeed.controllers.clear();
    liveFeed.trails.clear();
    liveFeed.dataAt = 0;
    liveFeed.dataFrameSeq = 0;
    liveFeed.atisAt = 0;
    liveFeed.controllersAt = 0;
    liveFeed.dataStatus = 0;
    liveFeed.atisStatus = 0;
    liveFeed.sseConnected = false;
    liveFeed.sseAt = 0;
}

void App::recordParityEvent(const std::string& type, const std::string& title,
                            const std::string& detail) {
    parity::ShiftEvent event;
    event.time = (long long)std::time(nullptr);
    event.type = upper(type);
    event.title = title;
    event.detail = detail;
    parity.events.push_back(event);
    if (parity.events.size() > 200) parity.events.erase(parity.events.begin());
}

void App::observeParity(const Snapshot& snap) {
    if (parity.sessionStartedAt <= 0) parity.sessionStartedAt = (long long)std::time(nullptr);
    const long long now = (long long)std::time(nullptr);
    for (const auto& ac : snap.aircraft) {
        const std::string callsign = upper(ac.callsign.empty() ? ac.key : ac.callsign);
        if (callsign.empty()) continue;
        parity.seenTraffic.insert(callsign);
        const bool ground = ac.ground;
        auto previous = parity.prevGround.find(callsign);
        if (previous != parity.prevGround.end()) {
            if (!previous->second && ground) {
                ++parity.landings;
                recordParityEvent("LANDING", callsign + " landed", "Airborne to ground transition.");
            } else if (previous->second && !ground) {
                ++parity.departures;
                recordParityEvent("DEPARTURE", callsign + " departed", "Ground to airborne transition.");
            }
        }
        parity.prevGround[callsign] = ground;
    }

    // D18: one sample per minute, keeping the peak of that minute.
    const long long minute = now / 60;
    if (minute != parity.lastLoadMinute) {
        parity.lastLoadMinute = minute;
        parity.loadSamples.push_back({now * 1000, (int)snap.aircraft.size()});
        if (parity.loadSamples.size() > 20000) parity.loadSamples.erase(parity.loadSamples.begin());
    }

    // C11: chart runways only, ATIS first, wind shift threshold 30 degrees.
    std::vector<std::string> chartRunways;
    if (const auto* field = runwaydata::findAirport(airport.c_str())) {
        for (int i = 0; i < field->count; ++i) chartRunways.emplace_back(field->runways[i]);
    }
    if (!chartRunways.empty()) {
        int windDir = 0, windSpeed = 0;
        fieldWind(snap, windDir, windSpeed);
        const std::vector<std::string> atisDep = atisRunwaysFor(snap, airport, true);
        const std::vector<std::string> atisArr = atisRunwaysFor(snap, airport, false);
        std::string current = lastRecommendedRunway;
        if (current.empty()) current = snap.radarTools.weather.runway;
        if (current.empty()) current = chartRunways.front();
        const auto event = parity::updateRunwayChange(parity.runwayWatcher, airport, chartRunways,
                                                      windDir, windSpeed, atisDep, atisArr, current);
        if (!event.text.empty()) {
            runwayChangeBanner = "RUNWAY CHANGE  " + (event.from.empty() ? std::string("----") : event.from) +
                                 " \u2192 " + event.runway;
            runwayChangeUntil = GetTickCount() + 60000;
            pushToast("RUNWAY CHANGE", event.text, 2);
            if (notifyTraffic || notifySurface) speak(event.text, std::max(volumeTraffic, volumeSurface));
            recordParityEvent("RUNWAY CHANGE", event.text, event.reason);
        }
    }

    // C12: strict arrivals -> departures -> others, two-runway spread.
    std::vector<parity::FlowAircraft> flow;
    for (const auto& ac : snap.aircraft) {
        if (!aircraftInAlertScope(ac)) continue;
        parity::FlowAircraft row;
        row.id = ac.key.empty() ? ac.callsign : ac.key;
        row.callsign = ac.callsign.empty() ? ac.key : ac.callsign;
        row.phase = ac.ground ? "departure" : "arrival";
        row.ground = ac.ground;
        row.runway = snap.radarTools.weather.runway;
        flow.push_back(row);
    }
    std::vector<std::string> activeRunways;
    for (const auto& rwy : atisRunwaysFor(snap, airport, false)) {
        if (std::find(activeRunways.begin(), activeRunways.end(), rwy) == activeRunways.end()) activeRunways.push_back(rwy);
    }
    for (const auto& rwy : atisRunwaysFor(snap, airport, true)) {
        if (std::find(activeRunways.begin(), activeRunways.end(), rwy) == activeRunways.end()) activeRunways.push_back(rwy);
    }
    if (activeRunways.empty()) {
        for (const auto& rwy : chartRunways) {
            if (activeRunways.size() >= 2) break;
            activeRunways.push_back(rwy);
        }
    }
    parity.flow = parity::planDensityFlow(flow, activeRunways);
    if (parity.flow.busy && (!parity.flowBusyLast || parity.flow.stage != parity.flowStageLast)) {
        const std::string text = "FLOW CONTROL. " + parity.flow.summary;
        pushToast("FLOW CONTROL", parity.flow.summary, 1);
        if (notifyTraffic) speak(text, volumeTraffic);
        recordParityEvent("FLOW CONTROL", parity.flow.summary, "Density flow stage change.");
    }
    parity.flowBusyLast = parity.flow.busy;
    parity.flowStageLast = parity.flow.stage;

    // E21: heartbeat and role refresh. The room file is shared by both windows.
    if (parity.teamJoined) {
        const DWORD tick = GetTickCount();
        if (tick - parity.teamSeenAt >= 4000) {
            parity.teamSeenAt = tick;
            parity::TeamMember me;
            me.id = parity.teamId;
            me.name = parity.teamName;
            me.role = "";
            me.joinedAt = parity.teamJoinedAt;
            me.lastSeen = now;
            parity::saveTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), me);
            refreshTeam();
        }
    }
}

} // namespace atc
