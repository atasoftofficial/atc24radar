#pragma once

#include "pages_internal.h"
#include "v101_features.h"

namespace atc::v101ui {

std::wstring text(const std::string& value);
std::string offset(long long seconds);
std::string number(double value, int decimals = 1);
void copyClipboard(const std::string& value);
std::string readClipboard();
void line(Ui& ui, Rect area, float& y, const std::string& text, const Color& color = palette::DIM,
          float size = 9.0f, bool bold = false);
void card(Ui& ui, Rect card);
const v101::TrafficRow* selectedRow(const std::vector<v101::TrafficRow>& rows, const std::string& selected);
void atisWatch(App& app, const Snapshot& snap);
void statsWatch(App& app, const Snapshot& snap, long long now);

}

namespace atc {
void v101SavePrefs(const v101::V101State& state);
}
