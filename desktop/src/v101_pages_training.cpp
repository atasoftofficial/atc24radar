#include "v101_pages.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Training(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>&) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"TRAINING FROM REPLAY", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    const auto& track = snap.replay;
    if (track.points.size() < 2) {
        line(ui, cardRect, y, "LOAD A REPLAY FLIGHT FIRST; THE RECORDING BECOMES A TRAINING SCENARIO WITH FOUR SCORED QUESTIONS.");
        return;
    }
    const std::string key = track.callsign + "|" + std::to_string(track.rangeFrom);
    if (v101.replayEvents.key != key) {
        v101.replayEvents.key = key;
        v101.replayEvents.events = v101::replayTimelineEvents(track.points, track.events);
        v101.training.scenario = v101::trainingFromReplay(track.callsign, track.points, track.events);
        v101.training.ready = v101.training.scenario.valid;
        v101.training.running = false;
        v101.training.complete = false;
        v101.training.step = 0;
        v101.training.answers.clear();
    }
    if (!v101.training.ready && (v101.training.scenario = v101::trainingFromReplay(track.callsign, track.points, track.events)).valid) {
        v101.training.ready = true;
    }
    const auto& scenario = v101.training.scenario;
    if (!scenario.valid) {
        line(ui, cardRect, y, "THIS RECORDING IS TOO SHORT FOR A SCENARIO.");
        return;
    }
    line(ui, cardRect, y, scenario.title, palette::ACCENT, 9.8f, true);
    line(ui, cardRect, y, "DURATION " + offset(scenario.durationSec) + "  ·  " + std::to_string(scenario.traffic.size()) +
         " TRAFFIC SAMPLE(S)  ·  " + std::to_string(scenario.events.size()) + " EVENT(S)", palette::DIM, 8.8f);
    y += 6.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 16), L"SCENARIO STEPS", palette::FAINT, 8.2f, true, Align::Leading, true);
    y += 20.0f;
    const int total = (int)scenario.steps.size();
    for (int i = 0; i < total; ++i) {
        const bool activeStep = v101.training.running && !v101.training.complete && i == v101.training.step;
        const bool doneStep = v101.training.running && i < v101.training.step;
        const std::string prefix = doneStep ? "[x] " : (activeStep ? "> " : "");
        line(ui, cardRect, y, prefix + std::to_string(i + 1) + ".  " + scenario.steps[(size_t)i],
             activeStep ? palette::ACCENT : (doneStep ? palette::SUCCESS : palette::TEXT_COLOR), 9.0f, activeStep);
    }
    if (v101.training.running && !scenario.traffic.empty()) {
        const int stepIndex = std::clamp(v101.training.step, 0, std::max(0, (int)scenario.steps.size() - 1));
        const double at = stepIndex < (int)scenario.stepAt.size() ? scenario.stepAt[(size_t)stepIndex] : 0.0;
        const int index = std::clamp((int)std::floor(at * (double)scenario.traffic.size()), 0, (int)scenario.traffic.size() - 1);
        const auto& sample = scenario.traffic[(size_t)index];
        line(ui, cardRect, y, "STEP TRAFFIC  " + (sample.callsign.empty() ? sample.id : sample.callsign) + "  ·  " +
             std::to_string(sample.altitude) + " FT  ·  " + std::to_string(sample.speed) + " KT  ·  HDG " +
             std::to_string(sample.heading) + "  ·  " + (sample.ground ? "GROUND" : "AIRBORNE"), palette::CYAN, 8.8f);
    }
    const auto& questions = scenario.questions;
    const int activeStep = std::clamp(v101.training.step, 0, std::max(0, total - 1));
    bool answered = false;
    y += 4.0f;
    if (v101.training.running && v101.training.complete) {
        const auto score = v101::trainingScore(scenario, v101.training.answers);
        line(ui, cardRect, y, "SCENARIO COMPLETE  ·  " + std::to_string(total) + "/" + std::to_string(total) + " STEPS", palette::SUCCESS, 9.4f, true);
        line(ui, cardRect, y, "QUIZ SCORE " + std::to_string(score.correct) + "/" + std::to_string(score.total) + "  ·  " + std::to_string(score.percent) + "%",
             palette::ACCENT, 9.6f, true);
        for (int i = 0; i < (int)questions.size(); ++i) {
            const auto& q = questions[(size_t)i];
            const bool hasAnswer = i < (int)v101.training.answers.size() && v101.training.answers[(size_t)i] >= 0;
            const int chosen = hasAnswer ? v101.training.answers[(size_t)i] : -1;
            const bool ok = hasAnswer && chosen == q.correct;
            const std::string given = hasAnswer && chosen < (int)q.options.size() ? q.options[(size_t)chosen] : std::string("NO ANSWER");
            line(ui, cardRect, y, "Q" + std::to_string(i + 1) + " " + (ok ? "CORRECT" : "INCORRECT") + "  ·  " + given +
                 (ok ? std::string() : "  ·  ANSWER " + std::string(1, (char)('A' + q.correct)) + ".  " + q.options[(size_t)q.correct]),
                 ok ? palette::SUCCESS : palette::DANGER, 8.6f, ok);
        }
        button(Rect(cardRect.x + 14.0f, y, 100, 26), "RESTART", "v101:training:restart", true, true);
        y += 36.0f;
    } else if (v101.training.running) {
        line(ui, cardRect, y, "STEP " + std::to_string(v101.training.step + 1) + " OF " + std::to_string(total), palette::CYAN, 9.2f, true);
        if (activeStep < (int)questions.size()) {
            const auto& q = questions[(size_t)activeStep];
            answered = activeStep < (int)v101.training.answers.size() && v101.training.answers[(size_t)activeStep] >= 0;
            const int chosen = answered ? v101.training.answers[(size_t)activeStep] : -1;
            line(ui, cardRect, y, "CHECKPOINT QUESTION " + std::to_string(activeStep + 1) + " OF " + std::to_string(questions.size()), palette::FAINT, 8.2f, true);
            line(ui, cardRect, y, q.prompt, palette::TEXT_COLOR, 9.2f, true);
            const float optionW = std::min(cardRect.w - 28.0f, 520.0f);
            for (int i = 0; i < (int)q.options.size(); ++i) {
                Rect opt(cardRect.x + 14.0f, y, optionW, 24.0f);
                button(opt, std::string(1, (char)('A' + i)) + ".  " + q.options[(size_t)i],
                       "v101:training:answer:" + std::to_string(i), answered && i == q.correct, true, answered);
                if (answered && i == chosen && i != q.correct) ui.stroke(opt, palette::DANGER, 1.6f, 5.0f);
                y += 26.0f;
            }
            if (answered) {
                line(ui, cardRect, y, chosen == q.correct ? "CORRECT" : "INCORRECT  ·  CORRECT ANSWER " + std::string(1, (char)('A' + q.correct)),
                     chosen == q.correct ? palette::SUCCESS : palette::DANGER, 9.0f, true);
            }
        }
        button(Rect(cardRect.x + 14.0f, y, 140, 26), "COMPLETE STEP", "v101:training:next", true, true, !answered);
        button(Rect(cardRect.x + 164.0f, y, 100, 26), "RESTART", "v101:training:restart", false, true);
        y += 36.0f;
    } else {
        button(Rect(cardRect.x + 14.0f, y, 140, 26), "START TRAINING", "v101:training:start", true, true);
        button(Rect(cardRect.x + 164.0f, y, 150, 26), "REBUILD SCENARIO", "v101:training:build", false, true);
        y += 36.0f;
        line(ui, cardRect, y, "FOUR QUESTIONS  ·  ANSWERS LOCK ONCE CHOSEN  ·  SCORE SHOWN AT THE END", palette::FAINT, 8.2f);
    }
    if (!scenario.events.empty()) {
        std::string list;
        for (const auto& label : scenario.events) {
            if (!list.empty()) list += "  ·  ";
            list += label;
        }
        line(ui, cardRect, y, "EVENTS  " + list, palette::CYAN, 8.6f);
    }
}

bool App::handleV101Training(const std::string& id) {
    auto snap = snapshot();
    auto& scenario = v101.training.scenario;
    if (id == "v101:training:build") {
        const auto& track = snap->replay;
        if (track.points.size() >= 2) {
            scenario = v101::trainingFromReplay(track.callsign, track.points, track.events);
            v101.training.ready = scenario.valid;
            v101.training.running = false;
            v101.training.complete = false;
            v101.training.step = 0;
            v101.training.answers.clear();
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:start") {
        if (scenario.valid) {
            v101.training.running = true;
            v101.training.complete = false;
            v101.training.step = 0;
            v101.training.answers.clear();
            replayProgress = 0.0f;
            replayPlaying = false;
        }
        invalidate();
        return true;
    }
    if (id.rfind("v101:training:answer:", 0) == 0) {
        if (scenario.valid && v101.training.running && !v101.training.complete) {
            const int step = std::clamp(v101.training.step, 0, std::max(0, (int)scenario.questions.size() - 1));
            try { v101::answerTraining(v101.training.answers, scenario, step, std::stoi(id.substr(21))); } catch (...) {}
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:next") {
        if (scenario.valid && v101.training.running && !v101.training.complete) {
            const int total = (int)scenario.steps.size();
            const int step = std::clamp(v101.training.step, 0, std::max(0, total - 1));
            const bool answered = step < (int)v101.training.answers.size() && v101.training.answers[(size_t)step] >= 0;
            if (answered) {
                v101.training.step = std::min(total, v101.training.step + 1);
                v101.training.complete = v101.training.step >= total;
                const int index = std::clamp(v101.training.step, 0, (int)scenario.stepAt.size() - 1);
                const double seek = scenario.stepAt.empty() ? 1.0 : scenario.stepAt[(size_t)index];
                replayProgress = (float)seek;
                replayPlaying = false;
            }
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:restart") {
        v101.training.running = false;
        v101.training.complete = false;
        v101.training.step = 0;
        v101.training.answers.clear();
        replayProgress = 0.0f;
        replayPlaying = false;
        invalidate();
        return true;
    }
    return false;
}

}
