#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>
#include <cmath>

namespace atc::v101 {

namespace {

TrainingQuestion rotateQuestion(const std::string& prompt, const std::string& correctText,
                                const std::vector<std::string>& distractors, int slot) {
    std::vector<std::string> list;
    list.push_back(correctText);
    for (const auto& item : distractors) {
        if (item.empty()) continue;
        if (std::find(list.begin(), list.end(), item) != list.end()) continue;
        if (list.size() >= 4) break;
        list.push_back(item);
    }
    if (list.size() < 2) list.push_back(correctText == "NONE" ? "NO EVENT" : "NONE");
    const int n = (int)list.size();
    const int shift = ((slot % n) + n) % n;
    TrainingQuestion question;
    question.prompt = prompt;
    for (int i = 0; i < n; ++i) question.options.push_back(list[(size_t)((i + shift) % n)]);
    question.correct = (int)(std::find(question.options.begin(), question.options.end(), correctText) - question.options.begin());
    return question;
}

void pushUnique(std::vector<std::string>& list, const std::string& value) {
    if (value.empty()) return;
    if (std::find(list.begin(), list.end(), value) == list.end()) list.push_back(value);
}

}

TrainingScenario trainingFromReplay(const std::string& callsign, const std::vector<ReplayPoint>& points,
                                    const std::vector<ReplayEvent>& events) {
    TrainingScenario scenario;
    if (points.size() < 2) return scenario;
    const auto first = points.front();
    const auto last = points.back();
    std::string name = detail::filterChars(callsign, true);
    if (name.size() > 12) name.resize(12);
    if (name.empty()) name = "TRAIN";
    const auto timeline = replayTimelineEvents(points, events);
    bool hasEmergency = false;
    bool hasGoAround = false;
    bool hasLanding = false;
    for (const auto& event : timeline) {
        if (event.type == "emergency") hasEmergency = true;
        if (event.type == "go-around") hasGoAround = true;
        if (event.type == "landing") hasLanding = true;
        scenario.events.push_back(event.label);
    }
    std::string focus = "Vector and sequencing";
    if (hasEmergency) focus = "Emergency priority handling";
    else if (hasGoAround) focus = "Go-around and re-sequencing";
    else if (hasLanding) focus = "Approach to landing sequence";
    else if (first.ground || last.ground) focus = "Ground movement and taxi";
    scenario.valid = true;
    scenario.callsign = name;
    scenario.focus = focus;
    scenario.title = "TRAINING " + name + ": " + focus;
    scenario.from = first.ts;
    scenario.to = last.ts;
    scenario.durationSec = std::max(0LL, last.ts - first.ts);
    const size_t step = std::max<size_t>(1, points.size() / 12);
    for (size_t i = 0; i < points.size() && scenario.traffic.size() < 12; i += step) {
        const auto& point = points[i];
        TrafficRow row;
        row.callsign = name + "-" + std::to_string(scenario.traffic.size() + 1);
        row.x = point.x;
        row.y = point.y;
        row.altitude = point.alt;
        row.heading = detail::normHeading(point.hdg);
        row.speed = std::max(0, point.gs);
        row.ground = point.ground;
        scenario.traffic.push_back(row);
    }
    std::string secondStep = "Monitor " + std::to_string(scenario.traffic.size()) +
        " traffic sample(s) along the track and issue the next heading or altitude change.";
    std::string thirdStep = "Check separation with neighbouring traffic and resolve any conflict.";
    if (!timeline.empty()) {
        const long long offset = std::max(0LL, (long long)std::llround((double)(timeline.front().ts - first.ts) / 1000.0));
        secondStep = "Prepare for " + timeline.front().label + " at +" + std::to_string(offset) + " s and issue the correct instruction.";
        if (timeline.size() > 1) {
            const auto& lastEvent = timeline.back();
            const long long lateOffset = std::max(0LL, (long long)std::llround((double)(lastEvent.ts - first.ts) / 1000.0));
            thirdStep = "Review the " + lastEvent.label + " at +" + std::to_string(lateOffset) + " s and check separation with neighbouring traffic.";
        }
    }
    scenario.steps = {
        "Identify " + name + " and confirm position and altitude at +0 s.",
        secondStep,
        thirdStep,
        focus,
    };
    scenario.stepAt = {0.0, 0.35, 0.7, 1.0};

    std::vector<std::string> sampleNames;
    for (const auto& row : scenario.traffic) {
        if (!row.callsign.empty() && row.callsign != name) sampleNames.push_back(row.callsign);
    }
    const std::string noTraffic = "NO TRAFFIC";
    scenario.questions.push_back(rotateQuestion("Which callsign is the training flight?", name,
        {sampleNames.size() > 0 ? sampleNames[0] : std::string(),
         sampleNames.size() > 1 ? sampleNames[1] : std::string(),
         noTraffic}, 1));

    std::vector<std::string> labels;
    for (const auto& event : timeline) pushUnique(labels, event.label);
    if (!timeline.empty()) {
        std::vector<std::string> distractors;
        for (size_t i = 1; i < labels.size(); ++i) distractors.push_back(labels[i]);
        distractors.push_back("CONFLICT");
        distractors.push_back("NO EVENT");
        scenario.questions.push_back(rotateQuestion("Which event is first in the recording?", timeline.front().label, distractors, 2));
    } else {
        const int count = (int)scenario.traffic.size();
        scenario.questions.push_back(rotateQuestion("How many traffic samples does the scenario carry?", std::to_string(count),
            {std::to_string(count + 1), std::to_string(count > 1 ? count - 1 : count + 2)}, 2));
    }

    if (timeline.size() > 1) {
        const std::string lastLabel = timeline.back().label;
        std::vector<std::string> distractors;
        for (const auto& label : labels) {
            if (label != lastLabel) distractors.push_back(label);
        }
        distractors.push_back("LANDING");
        distractors.push_back("NO EVENT");
        scenario.questions.push_back(rotateQuestion("Which event is last in the recording?", lastLabel, distractors, 0));
    } else {
        const int altitude = last.alt;
        scenario.questions.push_back(rotateQuestion("What is the last recorded altitude?", std::to_string(altitude) + " FT",
            {std::to_string(altitude + 1000) + " FT", std::to_string(std::max(0, altitude - 1000)) + " FT"}, 0));
    }

    const std::vector<std::string> focusOptions = {
        "Emergency priority handling",
        "Go-around and re-sequencing",
        "Approach to landing sequence",
        "Vector and sequencing",
        "Ground movement and taxi",
    };
    std::vector<std::string> focusDistractors;
    for (const auto& option : focusOptions) {
        if (option != focus) focusDistractors.push_back(option);
    }
    scenario.questions.push_back(rotateQuestion("What is the training focus?", focus, focusDistractors, 1));
    return scenario;
}

TrainingScore trainingScore(const TrainingScenario& scenario, const std::vector<int>& answers) {
    TrainingScore score;
    score.total = (int)scenario.questions.size();
    int correct = 0;
    for (int i = 0; i < score.total; ++i) {
        if (i < (int)answers.size() && answers[(size_t)i] >= 0 && answers[(size_t)i] == scenario.questions[(size_t)i].correct) {
            correct += 1;
        }
    }
    score.correct = correct;
    score.percent = score.total ? (int)std::lround((double)correct / score.total * 100.0) : 0;
    return score;
}

void answerTraining(std::vector<int>& answers, const TrainingScenario& scenario, int step, int optionIndex) {
    const int total = (int)scenario.questions.size();
    if (total <= 0) return;
    const int index = std::max(0, std::min(total - 1, step));
    if ((int)answers.size() <= index) answers.resize((size_t)index + 1, -1);
    if (answers[(size_t)index] >= 0) return;
    const int options = (int)scenario.questions[(size_t)index].options.size();
    if (optionIndex < 0 || optionIndex >= options) return;
    answers[(size_t)index] = optionIndex;
}

}
