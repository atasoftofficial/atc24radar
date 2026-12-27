#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>
#include <vector>

namespace atc::v101 {

AtisDiff atisDiff(const std::string& previous, const std::string& current) {
    AtisDiff diff;
    const auto before = detail::splitLines(previous);
    const auto after = detail::splitLines(current);
    if (before.empty()) {
        for (const auto& line : after) diff.lines.push_back({"same", line});
        return diff;
    }
    const size_t rows = before.size();
    const size_t cols = after.size();
    std::vector<std::vector<int>> table(rows + 1, std::vector<int>(cols + 1, 0));
    for (size_t i = rows; i-- > 0;) {
        for (size_t j = cols; j-- > 0;) {
            table[i][j] = before[i] == after[j] ? table[i + 1][j + 1] + 1
                                                : std::max(table[i + 1][j], table[i][j + 1]);
        }
    }
    size_t i = 0;
    size_t j = 0;
    while (i < rows && j < cols) {
        if (before[i] == after[j]) {
            diff.lines.push_back({"same", after[j]});
            ++i;
            ++j;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
            diff.lines.push_back({"removed", before[i]});
            diff.removed += 1;
            ++i;
        } else {
            diff.lines.push_back({"added", after[j]});
            diff.added += 1;
            ++j;
        }
    }
    while (i < rows) {
        diff.lines.push_back({"removed", before[i]});
        diff.removed += 1;
        ++i;
    }
    while (j < cols) {
        diff.lines.push_back({"added", after[j]});
        diff.added += 1;
        ++j;
    }
    diff.changed = diff.added + diff.removed > 0;
    return diff;
}

}
