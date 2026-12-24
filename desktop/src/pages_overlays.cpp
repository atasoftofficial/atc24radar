#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawChatOverlay() {
    auto snap = snapshot();
    if (!snap->signedIn) {
        chatPanelRect = {};
        chatToggleRect = {};
        return;
    }
    // The chat is part of the themed radar, and data-surface-chat repaints
    // its plate independently from the scope. Keep every colour on the
    // palette so Settings -> Advanced actually reaches this panel.
    const Color authText = palette::TEXT_COLOR;
    const Color authDim = palette::DIM;
    const Color authCyan = palette::CYAN;
    const Color authPurple = palette::ACCENT;
    const Color authRed = palette::DANGER;
    const Color authGreen = palette::SUCCESS;
    const Color authAmber = palette::WARNING;
    const Color chatBorder = palette::BORDER_STRONG;
    const Color chatLine = palette::BORDER;
    const Color chatSoftLine = palette::BORDER;
    const Color chatInput = palette::FIELD;
    const Color chatButton = palette::CONTROL;
    const Color chatButtonBorder = palette::BORDER_STRONG;
    const Color chatLabel = palette::DIM;
    const Color chatScope = palette::FAINT;
    const Color chatBody = palette::TEXT_COLOR.withAlpha(0.85f);
    const Color chatWho = palette::CYAN;
    const Color chatWhen = palette::FAINT;
    const Color chatMutedText = palette::DIM;

    const int unread = chatUnreadGlobal + chatUnreadLocal;
    if (!chatOpen) {
        chatPanelRect = {};
        chatListRect = {};
        const std::wstring label = L"CHAT";
        const float textW = ui.textWidth(label, 11.0f, false, true);
        const float badgeW = unread > 0 ? (unread > 99 ? 24.0f : 17.0f) : 0.0f;
        const bool queued = snap->position.queued;
        const bool queueNext = snap->position.queueRank <= 1;
        const float queueW = queued ? (queueNext ? 38.0f : 27.0f) : 0.0f;
        const float width = 28.0f + 7.0f + 8.0f + textW + (badgeW > 0 ? 8.0f + badgeW : 0.0f) +
                            (queueW > 0 ? 8.0f + queueW : 0.0f) + 2.0f;
        Rect toggle(16.0f, (float)ui.height() - 54.0f - 35.0f, width, 35.0f);
        chatToggleRect = toggle;
        ui.fill(toggle.inset(-5.0f), Color(0, 0, 0, 0.22f), 22.5f);
        ui.fill(toggle, palette::PANEL.withAlpha(0.95f), 17.5f);
        ui.stroke(toggle, palette::BORDER_STRONG, 1.0f, 17.5f);
        ui.circle(toggle.x + 14.0f, toggle.cy(), 3.5f, authGreen);
        ui.text(Rect(toggle.x + 21.0f, toggle.y, textW + 2.0f, toggle.h), label, authText, 11.0f,
                false, Align::Leading, true, false, Align::Center);
        if (unread > 0) {
            Rect badge(toggle.right() - 14.0f - queueW - (queueW > 0 ? 8.0f : 0.0f) - badgeW,
                       toggle.y + 9.0f, badgeW, 17.0f);
            ui.fill(badge, authRed, 8.5f);
            ui.text(badge, unread > 99 ? L"99+" : std::to_wstring(unread), Color(1, 1, 1), 10.0f,
                    false, Align::Center, true, false, Align::Center);
        }
        if (queued) {
            Rect chip(toggle.right() - 14.0f - queueW, toggle.y + 10.0f, queueW, 15.0f);
            ui.stroke(chip, (queueNext ? authGreen : authAmber).withAlpha(0.42f), 1.0f, 7.5f);
            ui.text(chip, queueNext ? L"NEXT" : (L"#" + std::to_wstring(std::max(1, snap->position.queueRank))),
                    queueNext ? authGreen : authAmber, 9.0f, true, Align::Center, true, false, Align::Center);
        }
        hit(toggle, "chat:toggle-open");
        return;
    }

    const float panelW = std::min(360.0f, std::max(260.0f, (float)ui.width() - 24.0f));
    const float panelH = std::min(460.0f, std::max(220.0f, (float)ui.height() - 110.0f));
    Rect panel(16.0f, (float)ui.height() - 64.0f - panelH, panelW, panelH);
    chatPanelRect = panel;
    chatToggleRect = {};
    ui.fill(panel.inset(-8.0f), Color(0, 0, 0, 0.28f), 20.0f);
    ui.fill(panel, palette::PANEL.withAlpha(0.97f), 16.0f);
    ui.stroke(panel, chatBorder, 1.0f, 16.0f);
    hit(panel, "chat:panel");
    ui.clip(panel);

    // Header: 10/12 padding, 24 px icon buttons, bottom hairline.
    Rect head(panel.x + 1.0f, panel.y + 1.0f, panel.w - 2.0f, 44.0f);
    ui.fill(head, palette::PANEL_ALT, 0.0f);
    ui.line(head.x, head.bottom() - 0.5f, head.right(), head.bottom() - 0.5f, chatLine, 1.0f);
    ui.text(Rect(head.x + 12.0f, head.y, head.w - 92.0f, head.h), L"COMMUNITY RADIO", palette::GOLD_SOFT,
            10.0f, true, Align::Leading, true, false, Align::Center);
    Rect close(head.right() - 12.0f - 24.0f, head.y + 10.0f, 24.0f, 24.0f);
    Rect sound(close.x - 8.0f - 24.0f, close.y, 24.0f, 24.0f);
    auto iconButton = [&](Rect rect, const wchar_t* text, float size, const std::string& action) {
        ui.stroke(rect, chatBorder, 1.0f, 5.0f);
        ui.text(rect, text, chatLabel, size, false, Align::Center, true, false, Align::Center);
        hit(rect, action);
    };
    iconButton(sound, chatMuted ? L"MUTE" : L"SND", chatMuted ? 9.0f : 12.0f, "chat:toggle-mute");
    iconButton(close, L"X", 12.0f, "chat:close");

    // Account row: 22 px avatar, identity, seat.
    float y = head.bottom();
    Rect account(panel.x + 1.0f, y, panel.w - 2.0f, 38.0f);
    ui.line(account.x, account.bottom() - 0.5f, account.right(), account.bottom() - 0.5f, chatSoftLine, 1.0f);
    Rect avatar(account.x + 12.0f, account.y + 8.0f, 22.0f, 22.0f);
    std::string avatarUrl = snap->user.avatarUrl;
    if (!avatarUrl.empty() && avatarUrl.rfind("http", 0) != 0) avatarUrl = wideToUtf8(client.origin) + avatarUrl;
    std::wstring avatarFile = media->avatar(std::to_string(snap->user.id), avatarUrl);
    if (!avatarFile.empty()) {
        ui.imageFit(avatarFile, avatar, ImageFit::Cover);
    } else {
        ui.circle(avatar.cx(), avatar.cy(), 11.0f, chatInput);
        std::wstring display = utf8ToWide(snap->user.robloxName.empty() ? snap->user.displayName() : snap->user.robloxName);
        std::wstring initial = display.empty() ? L"?" : display.substr(0, 1);
        ui.text(avatar, initial, authDim, 10.0f, true, Align::Center, true, false, Align::Center);
    }
    ui.circle(avatar.cx(), avatar.cy(), 11.0f, chatButtonBorder, false, 1.0f);

    std::vector<std::string> seatLabels;
    for (const auto& seat : snap->chatPositions) {
        if (!seat.labelText.empty()) seatLabels.push_back(seat.labelText);
        else if (!seat.label().empty()) seatLabels.push_back(seat.label());
    }
    if (seatLabels.empty() && !snap->position.labelText.empty()) seatLabels.push_back(snap->position.labelText);
    else if (seatLabels.empty() && !snap->position.label().empty()) seatLabels.push_back(snap->position.label());
    std::string seatText;
    for (const auto& seat : seatLabels) {
        if (!seatText.empty()) seatText += " \u00b7 ";
        seatText += seat;
    }
    if (seatText.empty()) seatText = "NO POSITION";
    const bool canSend = !seatLabels.empty() || snap->chatCanSend;
    const float seatW = std::min(132.0f, std::max(54.0f, ui.textWidth(utf8ToWide(seatText), 9.0f, false, true) + 4.0f));
    std::wstring displayName = utf8ToWide(snap->user.robloxName.empty() ? snap->user.displayName() : snap->user.robloxName);
    ui.text(Rect(avatar.right() + 8.0f, account.y, account.w - 12.0f - 22.0f - 8.0f - seatW - 8.0f, account.h),
            displayName, authDim, 10.0f, false, Align::Leading, true, false, Align::Center);
    ui.text(Rect(account.right() - 12.0f - seatW, account.y, seatW, account.h), utf8ToWide(seatText),
            seatLabels.empty() ? authAmber : authGreen, 9.0f, false, Align::Trailing, true, false, Align::Center);
    y = account.bottom();

    // Queue strip: shown only while /api-state has a real waiting row.
    if (snap->position.queued) {
        const bool next = snap->position.queueRank <= 1;
        Rect queue(panel.x + 1.0f, y, panel.w - 2.0f, 28.0f);
        ui.fill(queue, (next ? authGreen : authAmber).withAlpha(0.07f));
        ui.line(queue.x, queue.bottom() - 0.5f, queue.right(), queue.bottom() - 0.5f, chatSoftLine, 1.0f);
        ui.circle(queue.x + 15.0f, queue.cy(), 3.0f, next ? authGreen : authAmber);
        ui.text(Rect(queue.x + 26.0f, queue.y, 60.0f, queue.h), L"IN QUEUE", palette::GOLD,
                9.0f, false, Align::Leading, true, false, Align::Center);
        std::string queueCopy = snap->position.queueLabel.empty()
            ? (snap->position.queueAirport.empty() ? "ATC24" : snap->position.queueAirport)
            : snap->position.queueLabel;
        ui.text(Rect(queue.x + 92.0f, queue.y, queue.w - 150.0f, queue.h), utf8ToWide(queueCopy),
                palette::GOLD_SOFT, 9.0f, false, Align::Leading, true, false, Align::Center);
        std::wstring rank = next ? L"NEXT" : (L"#" + std::to_wstring(std::max(1, snap->position.queueRank)));
        Rect rankBadge(queue.right() - 12.0f - 42.0f, queue.y + 6.0f, 42.0f, 16.0f);
        ui.stroke(rankBadge, (next ? authGreen : authAmber).withAlpha(0.35f), 1.0f, 8.0f);
        ui.text(rankBadge, rank, next ? authGreen : authAmber, 9.0f, true, Align::Center, true, false, Align::Center);
        y = queue.bottom();
    }

    // Tabs.
    const float tabsH = 34.0f;
    const float tabY = y + 8.0f;
    const float tabH = 26.0f;
    const float tabW = (panel.w - 20.0f - 4.0f) * 0.5f;
    Rect tabGlobal(panel.x + 10.0f, tabY, tabW, tabH);
    Rect tabLocal(panel.x + 14.0f + tabW, tabY, tabW, tabH);
    auto tab = [&](Rect rect, const wchar_t* label, bool active, int unreadCount, const std::string& action) {
        if (active) {
            ui.fill(rect, authCyan.withAlpha(0.06f), 6.0f);
            ui.stroke(rect, chatBorder, 1.0f, 6.0f);
        } else {
            ui.line(rect.x + 1.0f, rect.bottom() - 0.5f, rect.right() - 1.0f, rect.bottom() - 0.5f, chatLine, 1.0f);
        }
        ui.text(Rect(rect.x + 8.0f, rect.y, rect.w - 30.0f, rect.h), label,
                active ? authText : chatMutedText, 10.0f, false, Align::Leading, true, false, Align::Center);
        if (unreadCount > 0) {
            const float bw = unreadCount > 9 ? 20.0f : 14.0f;
            Rect badge(rect.right() - 8.0f - bw, rect.y + 6.0f, bw, 14.0f);
            ui.fill(badge, authRed, 7.0f);
            ui.text(badge, unreadCount > 99 ? L"99+" : std::to_wstring(unreadCount), Color(1, 1, 1),
                    9.0f, false, Align::Center, true, false, Align::Center);
        }
        hit(rect, action);
    };
    tab(tabGlobal, L"GLOBAL", !chatLocal, chatUnreadGlobal, "chat:scope:global");
    tab(tabLocal, L"LOCAL", chatLocal, chatUnreadLocal, "chat:scope:local");
    ui.line(panel.x + 10.0f, y + tabsH - 0.5f, panel.right() - 10.0f, y + tabsH - 0.5f, chatLine, 1.0f);
    y += tabsH;

    // Scope line.
    std::wstring scopeText = L"ALL SIGNED-IN CONTROLLERS";
    if (chatLocal) {
        if (!snap->chatGroups.empty()) {
            scopeText = L"LOCAL \u00b7 ";
            for (size_t i = 0; i < snap->chatGroups.size(); ++i) {
                if (i) scopeText += L" / ";
                scopeText += utf8ToWide(snap->chatGroups[i]);
            }
        } else {
            scopeText = L"LOCAL \u00b7 claim an ATC24 position to unlock your airspace";
        }
    }
    Rect scope(panel.x + 1.0f, y, panel.w - 2.0f, 21.0f);
    ui.line(scope.x, scope.bottom() - 0.5f, scope.right(), scope.bottom() - 0.5f, chatSoftLine, 1.0f);
    ui.text(Rect(scope.x + 12.0f, scope.y, scope.w - 24.0f, scope.h), scopeText, chatScope,
            9.0f, false, Align::Leading, true, false, Align::Center);
    y = scope.bottom();

    const float footH = 24.0f;
    const float composeH = 46.0f;
    const float listH = std::max(40.0f, panel.bottom() - 1.0f - footH - composeH - y);
    Rect list(panel.x + 1.0f, y, panel.w - 2.0f, listH);
    chatListRect = list;

    const auto& messages = chatLocal ? snap->chatLocalMessages : snap->chatGlobal;
    const bool loaded = chatLocal ? snap->chatLoadedLocal : snap->chatLoadedGlobal;
    const long long now = snap->chatServerTime > 0 ? snap->chatServerTime : (long long)time(nullptr);
    const long long cutoff = now - 24 * 60 * 60;

    struct Row {
        const ChatMessage* message = nullptr;
        std::wstring who;
        std::wstring when;
        std::vector<std::wstring> bodyLines;
        bool firstBody = false;
        float height = 0.0f;
        float whoW = 0.0f;
        float whenW = 0.0f;
        float prefixW = 0.0f;
    };
    std::vector<Row> rows;
    const float msgWidth = list.w - 20.0f - 12.0f;
    for (const auto& message : messages) {
        if (message.createdAt > 0 && message.createdAt < cutoff) continue;
        Row row;
        row.message = &message;
        std::string who = (message.label.empty() ? std::string("ATC") : message.label);
        if (!message.name.empty()) who += " " + message.name;
        row.who = utf8ToWide(who);
        row.when = chatClock(message.createdAt);
        row.whoW = ui.textWidth(row.who, 11.0f, true, true);
        row.whenW = ui.textWidth(row.when, 9.0f, false, true);
        row.prefixW = row.whoW + 5.0f + row.whenW + 5.0f;
        const float firstWidth = msgWidth - row.prefixW;
        row.firstBody = !message.body.empty() && firstWidth > 60.0f;
        row.bodyLines = wrapChatBody(utf8ToWide(message.body), row.firstBody ? firstWidth : -1.0f, msgWidth, ui);
        const float bodyRows = row.bodyLines.empty() ? 0.0f : (row.firstBody ? (float)row.bodyLines.size() : 1.0f + row.bodyLines.size());
        row.height = 8.0f + std::max(1.0f, bodyRows) * kChatLine;
        rows.push_back(std::move(row));
    }
    float total = 16.0f;
    for (size_t i = 0; i < rows.size(); ++i) total += rows[i].height + (i ? 2.0f : 0.0f);
    chatContentH = total;
    chatViewH = list.h;
    const float maxScroll = std::max(0.0f, total - list.h);
    scrollChat = std::clamp(scrollChat, 0.0f, maxScroll);
    const long long lastId = messages.empty() ? 0 : messages.back().id;
    long long& lastDrawn = chatLocal ? chatLastDrawnLocal : chatLastDrawnGlobal;
    if (lastDrawn != lastId) {
        scrollChat = 0.0f;
        lastDrawn = lastId;
    }

    ui.clip(list);
    if (!loaded) {
        // chat.js starts with an empty message box; the first poll owns the
        // empty-state copy. Do not invent a loading row the website lacks.
    } else if (rows.empty()) {
        std::wstring emptyText = (chatLocal && snap->chatGroups.empty())
            ? L"Local chat is the airspace you control. Claim an ATC24 position and this channel opens for that region."
            : L"No messages in the last 24 hours yet. Say hello.";
        ui.text(Rect(list.x + 10.0f, list.y + 20.0f, list.w - 20.0f, list.h - 40.0f), emptyText,
                chatScope, 11.0f, false, Align::Center, true, true, Align::Leading);
    } else {
        float rowY = list.bottom() - 8.0f - total + scrollChat;
        for (const auto& row : rows) {
            Rect item(list.x + 10.0f, rowY, list.w - 20.0f, row.height);
            if (item.bottom() > list.y && item.y < list.bottom()) {
                if (item.contains(mouseX, mouseY)) ui.fill(item, authCyan.withAlpha(0.04f), 5.0f);
                if (row.message->mine) ui.fill(item, authCyan.withAlpha(0.08f), 5.0f);
                const float textX = item.x + 6.0f;
                const float textY = item.y + 4.0f;
                ui.text(Rect(textX, textY, row.whoW + 2.0f, 14.0f), row.who,
                        row.message->mine ? authPurple : chatWho, 11.0f, true, Align::Leading, true);
                ui.text(Rect(textX + row.whoW + 5.0f, textY, row.whenW + 2.0f, 14.0f), row.when,
                        chatWhen, 9.0f, false, Align::Leading, true);
                float lineY = textY;
                for (size_t i = 0; i < row.bodyLines.size(); ++i) {
                    const bool sameLine = row.firstBody && i == 0;
                    const float bx = sameLine ? textX + row.prefixW : textX;
                    const float by = sameLine ? lineY : lineY + kChatLine * (row.firstBody ? (float)i : (float)(i + 1));
                    ui.text(Rect(bx, by, msgWidth + 4.0f, kChatLine), row.bodyLines[i], chatBody,
                            11.0f, false, Align::Leading, true);
                }
            }
            rowY += row.height + 2.0f;
        }
    }
    // A6: one scrollbar geometry/behaviour for chat too (shared helper).
    // scrollChat is bottom-anchored (0 = newest), so the thumb runs on the
    // inverted value and dragging maps back the same way.
    chatScrollTrack = pageScrollbar(list, chatContentH, chatViewH, maxScroll - scrollChat, "chat:scroll");
    ui.clipPop();

    // Compose and footer.
    const float composeY = panel.bottom() - 1.0f - footH - composeH;
    Rect compose(panel.x + 1.0f, composeY, panel.w - 2.0f, composeH);
    ui.fill(compose, palette::PANEL.withAlpha(0.95f));
    ui.line(compose.x, compose.y + 0.5f, compose.right(), compose.y + 0.5f, chatLine, 1.0f);
    const float sendW = 52.0f;
    Rect input(compose.x + 10.0f, compose.y + 8.0f, compose.w - 20.0f - 6.0f - sendW, 30.0f);
    Rect send(input.right() + 6.0f, input.y, sendW, input.h);
    ui.fill(input, chatInput, 10.0f);
    ui.stroke(input, focusField == 20 ? palette::ACCENT : chatBorder, 1.0f, 10.0f);
    const wchar_t* placeholder = chatLocal ? L"Write to your local airspace" : L"Write to global chat";
    std::wstring inputText = utf8ToWide(chatDraft);
    ui.text(Rect(input.x + 9.0f, input.y, input.w - 18.0f, input.h),
            inputText.empty() ? placeholder : inputText,
            inputText.empty() ? chatScope : (chatSending ? chatMutedText : authText),
            11.0f, false, Align::Leading, true, false, Align::Center);
    hit(input, "field:chat");
    const bool canSubmit = !chatDraft.empty() && !chatSending;
    ui.fill(send, canSubmit ? palette::ACCENT : chatButton, 10.0f);
    ui.stroke(send, canSubmit ? palette::ACCENT : chatButtonBorder, 1.0f, 10.0f);
    ui.text(send, L"SEND", canSubmit ? palette::ON_ACCENT : chatMutedText, 10.0f, true,
            Align::Center, true);
    if (canSubmit) hit(send, "chat:send");

    Rect foot(panel.x + 1.0f, compose.bottom(), panel.w - 2.0f, footH);
    const bool chatFault = !snap->chatError.empty() || !snap->chatConnectionError.empty();
    std::wstring hint = chatSending ? L"SENDING\u2026"
        : (!snap->chatError.empty() ? utf8ToWide(snap->chatError)
        : (!snap->chatConnectionError.empty() ? utf8ToWide(snap->chatConnectionError)
        : (canSend ? (snap->chatOnline ? L"POSITION LINKED \u00b7 LIVE" : L"CONNECTING TO CHAT\u2026")
                   : L"CLAIM A POSITION BEFORE SENDING")));
    ui.text(Rect(foot.x + 10.0f, foot.y, foot.w - 84.0f, foot.h), hint,
            chatFault ? authRed : chatWhen, 9.0f, false, Align::Leading, true, false, Align::Center);
    ui.text(Rect(foot.right() - 74.0f, foot.y, 64.0f, foot.h), L"SIGN OUT", chatMutedText, 9.0f,
            false, Align::Trailing, true, false, Align::Center);
    ui.line(foot.right() - 68.0f, foot.y + 16.0f, foot.right() - 10.0f, foot.y + 16.0f,
            chatMutedText.withAlpha(0.55f), 1.0f);
    hit(Rect(foot.right() - 78.0f, foot.y, 68.0f, foot.h), "logout");
    ui.clipPop();
}

void App::drawNotepadOverlay() {
    if (!notepadOpen) return;
    // Website #notepad-overlay: right: 5vw; bottom: 50vh; width: 200px;
    // with the textarea 200px high. The desktop keeps the same 200px plate,
    // keeps it out of the 130px command strip on short windows, and saves the
    // text locally (the website's textarea is session-only).
    const float w = 200.0f;
    const float h = 236.0f;
    const float margin = std::max(14.0f, (float)ui.width() * 0.05f);
    Rect rect((float)ui.width() - margin - w, (float)ui.height() * 0.5f - h, w, h);
    rect.y = std::max(136.0f, rect.y);
    rect.y = std::min(rect.y, (float)ui.height() - 40.0f - h);
    notepadRect = rect;

    ui.fill(rect, palette::PANEL, 12.0f);
    ui.stroke(rect, palette::BORDER_STRONG, 1.0f, 12.0f);
    hit(rect, "notepad:block");

    Rect body(rect.x + 8, rect.y + 8, rect.w - 16, rect.h - 16);
    hit(body, "field:notepad");
    const float lineH = 15.5f;
    const float textW = body.w - 6.0f;

    std::vector<std::wstring> lines;
    const std::wstring text = utf8ToWide(notepadText);
    size_t start = 0;
    while (true) {
        const size_t end = text.find(L'\n', start);
        const std::wstring paragraph = text.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
        if (paragraph.empty()) {
            lines.push_back(L"");
        } else {
            std::wstring line;
            size_t pos = 0;
            while (pos < paragraph.size()) {
                size_t space = paragraph.find(L' ', pos);
                if (space == std::wstring::npos) space = paragraph.size();
                std::wstring word = paragraph.substr(pos, space - pos);
                if (line.empty() && ui.textWidth(word, 9.6f) > textW) {
                    std::wstring part;
                    for (wchar_t ch : word) {
                        if (!part.empty() && ui.textWidth(part + ch, 9.6f) > textW) {
                            lines.push_back(part);
                            part.assign(1, ch);
                        } else {
                            part.push_back(ch);
                        }
                    }
                    line = part;
                } else if (line.empty() || ui.textWidth(line + L" " + word, 9.6f) <= textW) {
                    if (!line.empty()) line.push_back(L' ');
                    line += word;
                } else {
                    lines.push_back(line);
                    line = word;
                }
                pos = space + 1;
            }
            lines.push_back(line);
        }
        if (end == std::wstring::npos) break;
        start = end + 1;
    }
    if (lines.empty()) lines.push_back(L"");

    notepadContentH = (float)lines.size() * lineH + 8.0f;
    notepadViewH = body.h;
    const float maxScroll = std::max(0.0f, notepadContentH - body.h);
    if (notepadFollow) notepadScroll = maxScroll;
    notepadScroll = std::clamp(notepadScroll, 0.0f, maxScroll);

    ui.clip(body);
    if (notepadText.empty()) {
        ui.text(Rect(body.x, body.y, body.w, lineH), L"Type a note…", palette::FAINT, 9.6f,
                false, Align::Leading, false);
    } else {
        for (size_t i = 0; i < lines.size(); ++i) {
            const float lineY = body.y + (float)i * lineH - notepadScroll;
            if (lineY + lineH < body.y || lineY > body.bottom()) continue;
            if (!lines[i].empty()) {
                ui.text(Rect(body.x, lineY, textW, lineH), lines[i], palette::TEXT_COLOR, 9.6f,
                        false, Align::Leading, false);
            }
        }
    }
    if (focusField == 24) {
        const float caretY = body.y + (float)(lines.size() - 1) * lineH - notepadScroll + 2.0f;
        if (caretY >= body.y && caretY + lineH - 4 <= body.bottom()) {
            const float caretX = body.x + std::min(textW, ui.textWidth(lines.back(), 9.6f));
            ui.line(caretX + 1, caretY, caretX + 1, caretY + lineH - 4.0f, palette::CYAN, 1.2f);
        }
    }
    ui.clipPop();

    // A6: shared scrollbar geometry/helper (interactive like the pages).
    notepadScrollTrack = pageScrollbar(body, notepadContentH, notepadViewH, notepadScroll, "notepad:scroll");

    const float closeX = rect.right() - 10.0f;
    const float closeY = rect.y + 14.0f;
    ui.circle(closeX, closeY, 7.5f, Color::hex("#fd5754"));
    ui.line(closeX - 4, closeY - 4, closeX + 4, closeY + 4, Color::hex("#80060d"), 1.6f);
    ui.line(closeX + 4, closeY - 4, closeX - 4, closeY + 4, Color::hex("#80060d"), 1.6f);
    hit(Rect(closeX - 11, closeY - 11, 22, 22), "notepad:close");
}

void App::drawAtisReportOverlay() {
    if (atisReportAirport.empty()) return;
    auto snap = snapshot();
    const AtisReport* report = nullptr;
    for (const auto& entry : snap->atis) {
        if (entry.airport == atisReportAirport) { report = &entry; break; }
    }

    const float screenW = (float)ui.width();
    const float screenH = (float)ui.height();
    // #atis-overlay in public/style.css: a centered 12 px plate over a dimmed
    // scope, not a browser popup. The dim area closes it, like the web backdrop.
    ui.fill({0, 0, screenW, screenH}, Color(0, 0, 0, 0.58f));
    hit({0, 0, screenW, screenH}, "atis:report-close");
    const float w = std::min(660.0f, std::max(320.0f, screenW - 64.0f));
    const float h = std::min(500.0f, std::max(240.0f, screenH - 96.0f));
    Rect plate((screenW - w) * 0.5f, (screenH - h) * 0.5f, w, h);
    ui.fill(plate, palette::PANEL, 12.0f);
    ui.stroke(plate, palette::BORDER_STRONG, 1.0f, 12.0f);
    hit(plate, "atis:report-block");

    const std::string letter = report && !report->letter.empty() ? report->letter : "-";
    ui.text(Rect(plate.x + 18, plate.y + 12, plate.w - 70, 24),
            utf8ToWide("ATIS " + atisReportAirport + "  ·  INFO " + letter),
            palette::TEXT_COLOR, 15.0f, true, Align::Leading, true);
    if (report && !report->editor.empty()) {
        ui.text(Rect(plate.x + 18, plate.y + 36, plate.w - 36, 14),
                utf8ToWide("ISSUED BY " + report->editor), palette::FAINT, 8.4f,
                false, Align::Leading, true);
    }
    Rect close(plate.right() - 32, plate.y + 10, 18, 18);
    ui.text(close, L"×", palette::DANGER, 15.0f, true, Align::Center, false, false, Align::Center);
    hit(close, "atis:report-close");

    const float footerY = plate.bottom() - 42.0f;
    Rect body(plate.x + 18, plate.y + 56, plate.w - 36, footerY - plate.y - 64);
    if (!report) {
        ui.text(body, L"This ATIS report is no longer published.", palette::DIM, 11.0f,
                false, Align::Center, false, true, Align::Center);
    } else {
        std::string text = report->content;
        if (text.empty()) {
            for (const auto& line : report->lines) {
                if (!text.empty()) text += "\n";
                text += line;
            }
        }
        text.erase(std::remove(text.begin(), text.end(), '\r'), text.end());
        ui.text(body, utf8ToWide(text), palette::TEXT_COLOR, 10.4f, false,
                Align::Leading, true, true);
    }

    auto footerButton = [&](Rect area, const std::string& label, const std::string& id,
                            bool primary) {
        ui.fill(area, primary ? palette::ACCENT : palette::CONTROL, 6.0f);
        if (!primary) ui.stroke(area, palette::BORDER, 1.0f, 6.0f);
        ui.text(area, utf8ToWide(label), primary ? palette::BG : palette::TEXT_COLOR,
                9.2f, true, Align::Center, true, false, Align::Center);
        hit(area, id);
    };
    footerButton(Rect(plate.x + 18, footerY, 94, 26), "SPEAK", "atis:read:" + atisReportAirport, true);
    footerButton(Rect(plate.x + 120, footerY, 106, 26), "OPEN FIELD", "airport:" + atisReportAirport, false);
    footerButton(Rect(plate.right() - 90, footerY, 72, 26), "CLOSE", "atis:report-close", false);
}

void App::handleTutorialAction(const std::string& id) {
    constexpr int kLessonCount = 6;
    constexpr int kStepCount = 3;
    if (id.rfind("tutorial:lesson:", 0) == 0) {
        int lesson = tutorialLesson;
        try { lesson = std::stoi(id.substr(16)); } catch (...) { lesson = tutorialLesson; }
        tutorialLesson = std::clamp(lesson, 0, kLessonCount - 1);
        tutorialStep = 0;
        scrollGuide = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "tutorial:next") {
        if (tutorialStep + 1 < kStepCount) {
            ++tutorialStep;
        } else {
            tutorialProgress |= (1 << tutorialLesson);
            regSetString(HKEY_CURRENT_USER, L"Software\\ATASOFT\\ATC24 Radar",
                         L"TutorialProgress", std::to_wstring(tutorialProgress));
            int next = -1;
            for (int i = 1; i <= kLessonCount; ++i) {
                const int candidate = (tutorialLesson + i) % kLessonCount;
                if ((tutorialProgress & (1 << candidate)) == 0) { next = candidate; break; }
            }
            if (next >= 0) {
                tutorialLesson = next;
                tutorialStep = 0;
                toastMessage("Lesson complete. The next tutorial is open.");
            } else {
                tutorialStep = kStepCount - 1;
                toastMessage("All six tutorials are complete.");
            }
        }
        scrollGuide = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "tutorial:prev") {
        if (tutorialStep > 0) {
            --tutorialStep;
        } else if (tutorialLesson > 0) {
            --tutorialLesson;
            tutorialStep = kStepCount - 1;
        }
        scrollGuide = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "tutorial:reset") {
        tutorialProgress = 0;
        tutorialLesson = 0;
        tutorialStep = 0;
        scrollGuide = 0;
        regSetString(HKEY_CURRENT_USER, L"Software\\ATASOFT\\ATC24 Radar",
                     L"TutorialProgress", L"0");
        saveUiPrefs();
        toastMessage("Tutorial progress cleared.");
        invalidate();
        return;
    }
}

} // namespace atc
