#include "app_internal.h"

namespace atc {
namespace app_detail {

void clearVoiceQueue() {
    std::lock_guard<std::mutex> lock(g_voiceMutex);
    g_voiceEpoch.fetch_add(1);
    g_voiceQueue.clear();
}

// ---------------------------------------------------------------------------
// Web Audio chimes, rendered as PCM and played by winmm.
//
// The old Beep() calls used the motherboard buzzer: on most machines they are
// a harsh click, on some they are silent, and they cannot carry the website's
// waveform or envelope. This renders the exact CHIME_SPECS from
// src/scopeAlerts.js - same frequencies, note lengths, gaps, waveform (sine /
// triangle / square) and gain - into a short 44.1 kHz mono WAV and plays it.
// The exponential attack/decay is the web envelope, so a scope chime sounds
// like the browser instead of a PC speaker beep.
// ---------------------------------------------------------------------------
void playScopeTone(const std::vector<double>& frequencies, double noteSeconds,
                   double gapSeconds, double gain, int waveform) {
    constexpr int sampleRate = 44100;
    constexpr double twoPi = 6.28318530717958647692;
    const double note = std::max(0.02, noteSeconds);
    const double gap = std::max(0.0, gapSeconds);
    const size_t noteSamples = (size_t)std::lround(note * sampleRate);
    const size_t gapSamples = (size_t)std::lround(gap * sampleRate);
    const size_t total = std::max<size_t>(1, (noteSamples + gapSamples) * frequencies.size());
    std::vector<short> pcm(total, 0);
    size_t cursor = 0;
    for (double frequency : frequencies) {
        for (size_t i = 0; i < noteSamples; ++i) {
            const double t = (double)i / sampleRate;
            const double phase = twoPi * frequency * t;
            double sample = std::sin(phase);
            if (waveform == 1) sample = (2.0 / 3.14159265358979323846) * std::asin(sample);
            else if (waveform == 2) sample = sample >= 0.0 ? 1.0 : -1.0;
            // Exponential ramp to 1/10000, plus a 20 ms attack: the web
            // envelope, and a square-edged start would click.
            double envelope = gain * std::pow(0.0001 / std::max(0.0002, gain), t / note);
            if (t < 0.02) envelope *= t / 0.02;
            if (cursor < pcm.size()) pcm[cursor++] = (short)std::clamp(sample * envelope * 32767.0, -32767.0, 32767.0);
        }
        cursor += gapSamples;
    }

    const size_t dataBytes = pcm.size() * sizeof(short);
    std::vector<unsigned char> wav(44 + dataBytes, 0);
    auto put32 = [&](size_t at, std::uint32_t value) {
        wav[at] = (unsigned char)(value & 0xFF);
        wav[at + 1] = (unsigned char)((value >> 8) & 0xFF);
        wav[at + 2] = (unsigned char)((value >> 16) & 0xFF);
        wav[at + 3] = (unsigned char)((value >> 24) & 0xFF);
    };
    auto put16 = [&](size_t at, std::uint16_t value) {
        wav[at] = (unsigned char)(value & 0xFF);
        wav[at + 1] = (unsigned char)((value >> 8) & 0xFF);
    };
    std::memcpy(wav.data(), "RIFF", 4);
    put32(4, (std::uint32_t)(36 + dataBytes));
    std::memcpy(wav.data() + 8, "WAVEfmt ", 8);
    put32(16, 16);
    put16(20, 1);
    put16(22, 1);
    put32(24, sampleRate);
    put32(28, sampleRate * 2);
    put16(32, 2);
    put16(34, 16);
    std::memcpy(wav.data() + 36, "data", 4);
    put32(40, (std::uint32_t)dataBytes);
    std::memcpy(wav.data() + 44, pcm.data(), dataBytes);

    static std::mutex audioMutex;
    std::thread([wav = std::move(wav)]() mutable {
        std::lock_guard<std::mutex> lock(audioMutex);
        PlaySoundW(reinterpret_cast<LPCWSTR>(wav.data()), nullptr,
                   SND_MEMORY | SND_SYNC | SND_NODEFAULT);
    }).detach();
}

} // namespace app_detail

using namespace app_detail;

void App::speak(const std::string& text, int volume, bool force, int rate, int priority, bool agingExempt) {
    if (text.empty()) return;
    if (soundMuted && !force) return;
    // Web Alerts & Audio -> Robotic Voice is the master switch for every
    // spoken notification; Voice Alerts only gates traffic alert tones.
    // TEST VOICE is the documented exception and still speaks with the master
    // switch off, exactly like /atis TEST VOICE on the website.
    if (!voiceAtis && !force) return;
    if (masterVolume <= 0 && !force) return;
    if (volume < 0) volume = force ? 95 : masterVolume;
    volume = std::clamp(volume * (force ? kVoiceVolumeMax : masterVolume) / kVoiceVolumeMax, 0, kVoiceVolumeMax);
    if (volume <= 0) return;
    // src/voice.js speak(): every sentence goes through expandForSpeech(), so
    // bare ICAO codes, position labels, frequencies, flight levels and any
    // callsign are read exactly as the website reads them.
    std::wstring sentence = utf8ToWide(atc::spoken::expandForSpeech(text));
    if (sentence.empty()) return;
    {
        std::lock_guard<std::mutex> lock(g_voiceMutex);
        const unsigned long long epoch = g_voiceEpoch.load();
        if (!g_voiceStarted) {
            g_voiceStarted = true;
            std::thread(voiceWorker).detach();
        }
        // Busy airspace (>= threshold airborne) reads faster: ordinary 0.84 ->
        // 1.26 (SAPI 2), traffic 1.26 -> 1.9 step (SAPI 6). Same multiplier
        // policy as src/voiceDensity.js; threshold is adjustable.
        int effectiveRate = rate;
        if (g_activeAircraftCount.load() >= g_voiceDensityThreshold.load()) {
            effectiveRate = rate >= kSapiRateTrafficThreshold ? g_voiceDensityTrafficRate.load() : g_voiceDensityVoiceRate.load();
        }
        // src/speechQueue.js: at seven items drop the oldest low-priority
        // sentence and keep the newest important one. Never drop a higher or
        // equal-priority item for a new low-priority sentence.
        const int entryPriority = std::max(1, priority);
        bool dropNew = false;
        if (g_voiceQueue.size() >= kVoiceQueueLimit) {
            size_t victim = 0;
            bool foundLower = false;
            for (size_t i = 0; i < g_voiceQueue.size(); ++i) {
                if (g_voiceQueue[i].priority < entryPriority) {
                    victim = i;
                    foundLower = true;
                    break;
                }
            }
            if (!foundLower) {
                int lowest = 99;
                for (size_t i = 0; i < g_voiceQueue.size(); ++i) {
                    if (g_voiceQueue[i].priority < lowest) {
                        lowest = g_voiceQueue[i].priority;
                        victim = i;
                    }
                }
                if (lowest > entryPriority) dropNew = true;
            }
            if (!dropNew) g_voiceQueue.erase(g_voiceQueue.begin() + (long long)victim);
        }
        // Item 7: queue / queue-order changes (flag) and emergencies (priority 3)
        // never expire while waiting; ordinary sentences older than 8 s are skipped.
        const bool keep = agingExempt || entryPriority >= 3;
        if (!dropNew) g_voiceQueue.push_back({std::move(sentence), volume, effectiveRate, entryPriority, epoch, GetTickCount64(), keep});
    }
    g_voiceCv.notify_one();
}

void App::alertTone(int kind) {
    if (soundMuted) return;
    DWORD now = GetTickCount();
    if (now - lastAlertSound < 900) return;
    lastAlertSound = now;
    static const char* soundNames[] = {
        "Position set up", "Airspace entry", "Airspace exit", "ATIS change", "Traffic conflict",
        "ILS cone entry", "Established on the approach", "Handoff due", "Landed", "ATC position ended",
        "Traffic alert", "Flight plan filed",
    };
    if (kind >= 0 && kind <= 11) {
        extras.sounds.push_back({kind, soundNames[kind], (DWORD)time(nullptr)});
        if (extras.sounds.size() > 100) extras.sounds.erase(extras.sounds.begin());
    }
    // src/scopeAlerts.js CHIME_SPECS. 0 claim, 1 enter, 2 exit, 3 atis,
    // 4 traffic conflict, 5 cone, 6 approach, 7 handoff, 8 landed, 9 lost,
    // 10 traffic nudge, 11 flight plan filed.
    switch (kind) {
        case 3: playScopeTone({880.0, 1174.7}, 0.17, 0.0, 0.14, 0); break;
        case 1: playScopeTone({587.3, 880.0}, 0.13, 0.0, 0.17, 1); break;
        case 2: playScopeTone({880.0, 587.3}, 0.13, 0.0, 0.17, 1); break;
        case 4: playScopeTone({1046.5, 784.0, 1046.5, 784.0, 1046.5, 784.0}, 0.075, 0.0, 0.13, 2); break;
        case 5: playScopeTone({523.25, 698.46}, 0.10, 0.02, 0.13, 1); break;
        case 6: playScopeTone({880.0, 880.0}, 0.09, 0.10, 0.12, 0); break;
        case 7: playScopeTone({1046.5, 880.0}, 0.19, 0.02, 0.14, 0); break;
        case 8: playScopeTone({440.0, 392.0}, 0.16, 0.02, 0.11, 0); break;
        case 9: playScopeTone({659.25, 349.23}, 0.20, 0.02, 0.15, 0); break;
        case 10: playScopeTone({680.0, 680.0}, 0.075, 0.075, 0.11, 2); break;
        case 11: playScopeTone({659.25, 659.25, 880.0}, 0.07, 0.07, 0.12, 1); break;
        default: playScopeTone({523.25, 659.25, 783.99}, 0.14, 0.01, 0.12, 0); break;
    }
}

std::vector<TrafficField> App::alertScopeFields() const {
    std::vector<TrafficField> fields;
    size_t fieldCount = 0;
    const AirportPoint* airports = airportTable(fieldCount);
    fields.reserve(fieldCount);
    for (size_t i = 0; i < fieldCount; ++i) {
        fields.push_back({airports[i].code, airports[i].x, airports[i].y});
    }
    return fields;
}

bool App::aircraftInAlertScope(const Aircraft& ac) const {
    if (alertScope == 2) return false;
    if (alertScope == 1) return true;
    const auto fields = alertScopeFields();
    const std::vector<std::pair<float, float>>* sector = nullptr;
    if (airspaceOutline.size() >= 3 && airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
        sector = &airspaceOutline;
    }
    return trafficPointInScope(ac.x, ac.y, fields, airport, sector, alertScope);
}

bool App::hasFplAlertPosition(const Snapshot& snap) const {
    const std::string me = trim(snap.user.robloxName.empty() ? snap.user.displayName() : snap.user.robloxName);
    if (me.empty()) return false;
    auto mentionsMe = [&](const std::string& holder) {
        return lower(trim(holder)) == lower(me);
    };
    bool rosterHasMeAtField = false;
    for (const auto& controller : snap.controllers) {
        if (fieldForController(controller.airport) != airport) continue;
        if (!mentionsMe(controller.holder)) continue;
        rosterHasMeAtField = true;
        if (isFplAlertPosition(controller.position)) return true;
    }
    if (rosterHasMeAtField) return false;
    if (!scopePosition.empty()) return isFplAlertPosition(scopePosition);
    // Same fallback as the website's resolveScopePositions(): a signed-in name
    // with no roster entry and no manual position works the field as CTR.
    return true;
}

void App::resetAlertQueue() {
    clearVoiceQueue();
    toasts.clear();
    trafficEngine.reset();
    trafficCards.clear();
    trafficMarkers.clear();
    trafficDismissed.clear();
    trafficSpokenAt.clear();
    speedLimitSpoken.clear();
    diveSamples.clear();
    diveSpoken.clear();
    lastAlertSound = 0;
}

void App::resetStationAlerts() {
    resetAlertQueue();
    fplSeen.clear();
    fplSeeded = false;
    watchSeen.clear();
    watchSeeded = false;
    onlineSeen.clear();
    onlineSeeded = false;
    surfaceWatches.clear();
    surfaceAirport.clear();
    surfaceSeeded = false;
    approachWatches.clear();
    approachRates.clear();
    approachWatchAirport.clear();
    approachSeeded = false;
    scopeMarks.clear();
    airspaceInside.clear();
}

} // namespace atc
