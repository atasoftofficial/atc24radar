// =============================================================================
// ATASOFT ATC24 Radar - community radio chat, queue notices and 7700 marks
// -----------------------------------------------------------------------------
// This module is the browser half of the signed-in layer. It owns:
//   * the small chat panel (bottom right) with GLOBAL and LOCAL channels;
//   * the two-bell "new message" sound and its right-side card;
//   * the "you are queued / it is your turn" notices;
//   * the server-wide 7700 emergency marks (red EM tag + urgent tone);
//   * the "Are you sure?" gate in front of a 7700 squawk.
//
// Security rules it follows:
//   * every message is written with textContent, never innerHTML;
//   * the identity on a message comes from the server (label + Roblox name),
//     never from the browser;
//   * a POST carries the per-session CSRF header; the server re-checks both the
//     origin and the seat before accepting it.
//
// The module is inert without window.ATASOFT_SESSION, so the login/verify pages
// (which do not load it) cannot accidentally start polling.
// =============================================================================

import { spokenIcao } from './arrivalBriefing.js?v=8';

const session = (typeof window !== 'undefined' && window.ATASOFT_SESSION) ? window.ATASOFT_SESSION : null;
const CHAT_RETENTION_SECONDS = 24 * 60 * 60;

if (session && session.id) {
    initChat();
}

function initChat() {
    const state = {
        scope: 'global',
        cursors: { global: 0, local: 0 },
        messages: { global: [], local: [] },
        unread: { global: 0, local: 0 },
        bootstrapped: { global: false, local: false },
        known: new Set(),
        canSend: Boolean(session.can_send),
        // The server's answer, kept separately from the locally-derived label
        // check: a fresh claim must not be overwritten by a chat poll whose
        // positions field uses a different shape.
        serverCanSend: Boolean(session.can_send),
        serverNow: 0,
        sending: false,
        groups: Array.isArray(session.groups) ? session.groups.slice() : [],
        positions: Array.isArray(session.positions) ? session.positions.slice() : [],
        muted: readFlag('atasoft_chat_muted', false),
        open: readFlag('atasoft_chat_open', false),
        queues: new Map(),
        queueInitialised: false,
        queueNotified: new Set(),
        seenEmergencies: new Set(),
        emergenciesReady: false,
        chatTimer: 0,
        stateTimer: 0,
        confirmResolver: null,
    };

    const root = document.createElement('aside');
    root.id = 'atasoft-chat';
    root.className = 'atasoft-chat' + (state.open ? ' is-open' : '');
    root.innerHTML = `
        <button class="atasoft-chat-toggle" type="button" aria-expanded="false" aria-controls="atasoft-chat-panel">
            <span class="dot" aria-hidden="true"></span>
            <span>CHAT</span>
            <span class="atasoft-chat-badge" hidden>0</span>
            <span class="atasoft-chat-toggle-queue" data-el="queue-toggle" hidden></span>
        </button>
        <section class="atasoft-chat-panel" id="atasoft-chat-panel" aria-label="Community radio chat">
            <header class="atasoft-chat-head">
                <strong>COMMUNITY RADIO</strong>
                <button class="atasoft-chat-iconbtn" type="button" data-act="mute" title="Mute chat sounds" aria-label="Mute chat sounds">SND</button>
                <button class="atasoft-chat-iconbtn" type="button" data-act="close" title="Close chat" aria-label="Close chat">X</button>
            </header>
            <div class="atasoft-chat-account">
                <img class="atasoft-chat-avatar" alt="" data-el="avatar" />
                <span class="atasoft-chat-identity" data-el="identity"></span>
                <span data-el="seat"></span>
            </div>
            <div class="atasoft-chat-queue" data-el="queue" hidden>
                <span class="atasoft-chat-queue-dot" aria-hidden="true"></span>
                <span class="atasoft-chat-queue-label">IN QUEUE</span>
                <span class="atasoft-chat-queue-copy" data-el="queue-copy"></span>
                <span class="atasoft-chat-queue-rank" data-el="queue-rank"></span>
            </div>
            <div class="atasoft-chat-tabs" role="tablist" aria-label="Chat channels">
                <button class="atasoft-chat-tab is-active" type="button" role="tab" aria-selected="true" data-scope="global">
                    GLOBAL <span class="unread" data-unread="global" hidden>0</span>
                </button>
                <button class="atasoft-chat-tab" type="button" role="tab" aria-selected="false" data-scope="local">
                    LOCAL <span class="unread" data-unread="local" hidden>0</span>
                </button>
            </div>
            <div class="atasoft-chat-scope" data-el="scope"></div>
            <div class="atasoft-chat-messages" data-el="messages" role="log" aria-live="polite"></div>
            <form class="atasoft-chat-compose" data-el="compose">
                <input type="text" maxlength="280" autocomplete="off" spellcheck="false"
                    data-el="input" placeholder="Write to global chat" aria-label="Chat message" />
                <button class="atasoft-chat-send" type="submit" data-el="send">SEND</button>
            </form>
            <div class="atasoft-chat-foot">
                <span data-el="hint">15-day Discord session</span>
                <form method="post" action="/logout">
                    <input type="hidden" name="csrf" value="" data-el="logout-csrf" />
                    <button type="submit">SIGN OUT</button>
                </form>
            </div>
        </section>
    `;
    document.body.appendChild(root);

    const toasts = document.createElement('div');
    toasts.className = 'atasoft-chat-toasts';
    toasts.setAttribute('aria-live', 'polite');
    document.body.appendChild(toasts);

    const el = (name) => root.querySelector(`[data-el="${name}"]`);
    const toggle = root.querySelector('.atasoft-chat-toggle');
    const badge = root.querySelector('.atasoft-chat-badge');
    const queueToggleEl = el('queue-toggle');
    const messagesEl = el('messages');
    const inputEl = el('input');
    const sendEl = el('send');
    const scopeEl = el('scope');
    const hintEl = el('hint');
    const avatarEl = el('avatar');
    const identityEl = el('identity');
    const seatEl = el('seat');
    const queueEl = el('queue');
    const queueCopyEl = el('queue-copy');
    const queueRankEl = el('queue-rank');
    const composeEl = el('compose');
    const muteBtn = root.querySelector('[data-act="mute"]');

    el('logout-csrf').value = session.csrf || '';
    if (session.avatar_url) {
        avatarEl.src = session.avatar_url;
        avatarEl.alt = '';
    } else {
        avatarEl.removeAttribute('src');
        avatarEl.alt = '';
        avatarEl.style.visibility = 'hidden';
    }

    updateIdentity();
    setOpen(state.open, false);

    toggle.addEventListener('click', () => setOpen(true, true));
    root.querySelector('[data-act="close"]').addEventListener('click', () => setOpen(false, true));
    muteBtn.addEventListener('click', () => {
        state.muted = !state.muted;
        writeFlag('atasoft_chat_muted', state.muted);
        updateMuteButton();
    });
    updateMuteButton();

    root.querySelectorAll('[data-scope]').forEach((button) => {
        button.addEventListener('click', () => switchScope(button.dataset.scope, true));
    });

    composeEl.addEventListener('submit', (event) => {
        event.preventDefault();
        sendMessage();
    });

    // Enter belongs to the message, never to the browser's form action. The
    // submit handler above already prevents the reload, but handling the key
    // here makes that independent of implicit form submission (and of an old
    // cached script that did not stop it): sending a message must never throw
    // away the draft by reloading the radar.
    inputEl.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        sendMessage();
    });

    // The browser will not start an AudioContext until the page is touched.
    ['pointerdown', 'keydown'].forEach((eventName) => {
        window.addEventListener(eventName, unlockAudio, { once: true });
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            pollChat('global', { initial: false });
            pollChat('local', { initial: false });
            pollState();
        }
    });

    installSquawkGuard();

    // main.js uses this bridge for the "your own flight is on the scope"
    // auto-follow card. Keeping the card renderer here means every notice uses
    // the same queue/chat styling and the same textContent-only safety rule.
    window.addEventListener('atasoft:notify', (event) => {
        if (event && event.detail && typeof event.detail === 'object') showToast(event.detail);
    });
    window.__atasoftNotify = (payload) => {
        if (payload && typeof payload === 'object') showToast(payload);
    };

    // The first pass is deliberately silent: the last 60 messages are history,
    // not a burst of notifications for a page that was just opened.
    pollChat('global', { initial: true });
    pollChat('local', { initial: true });
    pollState();
    state.chatTimer = window.setInterval(() => {
        pollChat('global', { initial: false });
        pollChat('local', { initial: false });
    }, 2000);
    state.stateTimer = window.setInterval(pollState, 3000);

    // --- panel ---------------------------------------------------------
    function setOpen(open, persist) {
        state.open = open;
        root.classList.toggle('is-open', open);
        toggle.setAttribute('aria-expanded', String(open));
        if (open) {
            state.unread[state.scope] = 0;
            updateBadges();
            renderMessages();
            window.setTimeout(() => {
                if (document.activeElement === inputEl) return;
                inputEl.focus({ preventScroll: true });
            }, 40);
        }
        if (persist) writeFlag('atasoft_chat_open', open);
    }

    function updateMuteButton() {
        muteBtn.textContent = state.muted ? 'MUTE' : 'SND';
        muteBtn.title = state.muted ? 'Chat sounds are muted' : 'Mute chat sounds';
        muteBtn.setAttribute('aria-pressed', String(state.muted));
    }

    function updateBadges() {
        const total = state.unread.global + state.unread.local;
        badge.textContent = String(total > 99 ? '99+' : total);
        badge.hidden = total === 0;
        ['global', 'local'].forEach((scope) => {
            const node = root.querySelector(`[data-unread="${scope}"]`);
            if (!node) return;
            node.textContent = String(state.unread[scope] > 99 ? '99+' : state.unread[scope]);
            node.hidden = state.unread[scope] === 0;
            const tab = root.querySelector(`[data-scope="${scope}"]`);
            if (tab) tab.classList.toggle('is-active', scope === state.scope);
            if (tab) tab.setAttribute('aria-selected', String(scope === state.scope));
        });
    }

    function switchScope(scope, persist) {
        if (scope !== 'local') scope = 'global';
        state.scope = scope;
        state.unread[scope] = 0;
        updateBadges();
        updateScopeLine();
        renderMessages();
        inputEl.placeholder = scope === 'local'
            ? 'Write to your local airspace'
            : 'Write to global chat';
        if (persist) {
            // Nothing to persist beyond the open state; keep the focus.
            inputEl.focus({ preventScroll: true });
        }
        // A tab switch is also a good moment to pick up anything missed.
        pollChat(scope, { initial: false });
    }

    // /api-chat.php once returned label strings while /api-state.php and the
    // initial page payload returned claim objects. Accept both here: the 2 s
    // chat poll must never turn a held seat into "NO POSITION" and disable the
    // composer for a controller who is actually online.
    function positionLabel(position) {
        if (typeof position === 'string') return position.trim();
        if (!position || typeof position !== 'object') return '';
        return typeof position.label === 'string' ? position.label.trim() : '';
    }

    function updateIdentity() {
        const name = session.roblox_display_name || session.roblox_name || session.username || 'Signed in';
        const labels = state.positions.map(positionLabel).filter(Boolean);
        identityEl.textContent = name;
        identityEl.title = `${session.roblox_name || ''}${session.roblox_id ? ' · Roblox ' + session.roblox_id : ''}`;
        seatEl.textContent = labels.length ? labels.join(' · ') : 'NO POSITION';
        seatEl.style.color = labels.length ? '#5be2a1' : '#ffbf5b';
        state.canSend = labels.length > 0 || state.serverCanSend;
        // The server is the authority on whether a message is allowed. Never
        // disable the box from a possibly stale poll: a controller who just
        // claimed a seat must still be able to type. If the claim is really
        // absent the POST returns 403 and the existing message stays in the box.
        inputEl.disabled = state.sending;
        sendEl.disabled = state.sending;
        hintEl.textContent = state.canSend ? 'POSITION LINKED · READY' : 'CLAIM A POSITION BEFORE SENDING';
        updateScopeLine();
    }

    function updateScopeLine() {
        if (state.scope === 'global') {
            scopeEl.textContent = 'ALL SIGNED-IN CONTROLLERS';
        } else {
            scopeEl.textContent = state.groups.length
                ? 'LOCAL · ' + state.groups.join(' / ')
                : 'LOCAL · claim an ATC24 position to unlock your airspace';
        }
    }

    function renderMessages() {
        const list = state.messages[state.scope];
        messagesEl.textContent = '';
        const cutoff = (state.serverNow || Math.floor(Date.now() / 1000)) - CHAT_RETENTION_SECONDS;
        const visible = list.filter((message) => Number(message.created_at) >= cutoff);
        if (!visible.length) {
            const empty = document.createElement('div');
            empty.className = 'atasoft-chat-empty';
            if (state.scope === 'local' && !state.groups.length) {
                empty.textContent = 'Local chat is the airspace you control. Claim an ATC24 position and this channel opens for that region.';
            } else {
                empty.textContent = 'No messages in the last 24 hours yet. Say hello.';
            }
            messagesEl.appendChild(empty);
            return;
        }
        const fragment = document.createDocumentFragment();
        for (const message of visible.slice(-200)) {
            const row = document.createElement('div');
            row.className = 'atasoft-chat-message' + (message.mine ? ' is-mine' : '');
            const who = document.createElement('span');
            who.className = 'who';
            who.textContent = `${message.label || 'ATC'} ${message.name || ''}`.trim();
            const when = document.createElement('span');
            when.className = 'when';
            when.textContent = clock(message.created_at);
            const body = document.createElement('span');
            body.className = 'body';
            body.textContent = message.body;
            row.append(who, when, document.createTextNode(' '), body);
            fragment.appendChild(row);
        }
        messagesEl.appendChild(fragment);
        messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    // --- polling -------------------------------------------------------
    async function pollChat(scope, options) {
        const initial = Boolean(options && options.initial) || !state.bootstrapped[scope];
        try {
            const after = initial ? 0 : state.cursors[scope];
            const response = await fetch(`/api-chat.php?scope=${scope}&after=${after}`, {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { 'Accept': 'application/json' },
            });
            if (response.status === 401) { go('/login'); return; }
            if (response.status === 403) { go('/verify'); return; }
            if (!response.ok) return;
            const data = await response.json();
            if (!data || !data.ok) return;

            state.serverCanSend = Boolean(data.can_send);
            state.serverNow = Number(data.server_time) || state.serverNow || Math.floor(Date.now() / 1000);
            if (Array.isArray(data.groups)) state.groups = data.groups;
            if (Array.isArray(data.positions)) {
                state.positions = data.positions;
            }
            updateIdentity();

            // Keep the browser copy to the same rolling 24 h window as the
            // server, including a tab that stayed open across the cutoff.
            const cutoff = state.serverNow - CHAT_RETENTION_SECONDS;
            state.messages[scope] = state.messages[scope].filter(
                (message) => Number(message.created_at) >= cutoff
            );

            const fresh = [];
            for (const message of Array.isArray(data.messages) ? data.messages : []) {
                if (!message || !Number.isFinite(Number(message.id))) continue;
                if (state.known.has(message.id)) continue;
                state.known.add(message.id);
                state.cursors[scope] = Math.max(state.cursors[scope], Number(message.id));
                state.messages[scope].push(message);
                fresh.push(message);
            }
            if (state.messages[scope].length > 260) {
                state.messages[scope] = state.messages[scope].slice(-200);
            }

            const wasBootstrapped = state.bootstrapped[scope];
            state.bootstrapped[scope] = true;

            if (fresh.length) {
                const others = fresh.filter((message) => !message.mine);
                if (wasBootstrapped && others.length) {
                    for (const message of others) {
                        notifyMessage(scope, message);
                    }
                    if (state.scope !== scope || !state.open) {
                        state.unread[scope] += others.length;
                        updateBadges();
                    }
                }
                if (state.scope === scope) renderMessages();
            } else if (state.scope === scope) {
                // The first empty response still has to replace "loading" text.
                if (!messagesEl.childElementCount) renderMessages();
            }
        } catch (error) {
            // A polling failure is not a page failure; the next tick retries.
        }
    }

    async function pollState() {
        try {
            const response = await fetch('/api-state.php', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { 'Accept': 'application/json' },
            });
            if (response.status === 401) { go('/login'); return; }
            if (response.status === 403) { go('/verify'); return; }
            if (!response.ok) return;
            const data = await response.json();
            if (!data || !data.ok) return;

            if (Array.isArray(data.positions)) {
                state.positions = data.positions;
                state.serverCanSend = data.positions.length > 0;
                updateIdentity();
            }
            const waiting = Array.isArray(data.queue) ? data.queue : [];
            const waitingKeys = new Set(waiting.map(queueKey).filter(Boolean));
            for (const event of Array.isArray(data.queue_events) ? data.queue_events : []) {
                // A queue event must be backed by the queue snapshot in the SAME
                // response. This prevents a stale queue_watch row from producing
                // a "queued" card after the API has already removed the player.
                if (!event || !event.airport || !event.position) continue;
                if (event.type === 'joined' && !waitingKeys.has(queueKey(event))) continue;
                notifyQueue(event);
            }
            updateQueue(waiting);
            updateEmergencies(Array.isArray(data.emergencies) ? data.emergencies : []);
        } catch (error) {
            // Ignore; the next poll retries.
        }
    }

    // --- queue state --------------------------------------------------
    function queueKey(row) {
        if (!row || !row.airport || !row.position) return '';
        return `${String(row.airport).toUpperCase()}|${String(row.position).toUpperCase()}`;
    }

    // Is this airport + position one of the seats the signed-in account holds
    // right now? Used only to explain a queue row that vanished.
    function heldSeat(airport, position) {
        const seatKey = queueKey({ airport, position });
        if (!seatKey) return false;
        return state.positions.some((row) => queueKey(row) === seatKey);
    }

    function queueEventKey(type, row) {
        const base = `${type}|${queueKey(row)}`;
        if (type === 'moved') {
            return `${base}|${Number(row && row.from) || 0}>${Number(row && row.rank) || 0}`;
        }
        return base;
    }

    function updateQueue(waiting) {
        const previous = state.queues;
        const next = new Map();
        for (const row of Array.isArray(waiting) ? waiting : []) {
            const key = queueKey(row);
            if (!key) continue;
            const ahead = Math.max(0, Number(row.ahead) || 0);
            const rank = Number(row.rank);
            next.set(key, {
                airport: String(row.airport || ''),
                position: String(row.position || ''),
                label: String(row.label || ''),
                ahead,
                rank: Number.isFinite(rank) && rank > 0 ? rank : ahead + 1,
            });
        }

        // The initial poll only paints the strip; the server's joined event (or
        // the first later poll) owns the audible card, so a page refresh does
        // not replay a queue notice. While the page is open, a new row or a
        // move into first place is announced from the snapshot itself as well.
        if (state.queueInitialised) {
            for (const [key, row] of next) {
                const previousRow = previous.get(key);
                if (!previousRow) {
                    state.queueNotified.delete(`left|${key}`);
                    notifyQueue({ type: 'joined', ...row });
                } else if (previousRow.rank > row.rank) {
                    notifyQueue({
                        type: row.rank === 1 ? 'next' : 'moved',
                        ...row,
                        from: previousRow.rank,
                    });
                }
            }
        }
        for (const key of previous.keys()) {
            if (!next.has(key)) {
                const dropped = previous.get(key);
                state.queueNotified.delete(`joined|${key}`);
                state.queueNotified.delete(`next|${key}`);
                state.queueNotified.delete(`your_turn|${key}`);
                // ATC24 can hand the seat over in the same poll that the queue
                // row disappears. The server's queue_events already covers the
                // normal case; this fallback covers a row that was never
                // recorded (a stale roster at join time) so a first-in-line
                // controller still hears "You're now IBCC" when the seat becomes
                // theirs. A row that simply disappears while the seat is still
                // someone else's stays silent - that is the "left queue" case.
                if (state.queueInitialised && dropped && dropped.rank === 1 && heldSeat(dropped.airport, dropped.position)) {
                    notifyQueue({
                        type: 'your_turn',
                        airport: dropped.airport,
                        position: dropped.position,
                        label: dropped.label,
                        ahead: 0,
                        rank: 0,
                    });
                }
            }
        }
        state.queues = next;
        state.queueInitialised = true;
        renderQueue();
    }

    function renderQueue() {
        const rows = [...state.queues.values()].sort((a, b) => a.rank - b.rank);
        if (!rows.length) {
            queueEl.hidden = true;
            queueEl.classList.remove('is-next');
            queueToggleEl.hidden = true;
            queueToggleEl.textContent = '';
            queueToggleEl.classList.remove('is-next');
            return;
        }
        const first = rows[0];
        queueEl.hidden = false;
        queueEl.classList.toggle('is-next', first.rank === 1);
        queueCopyEl.textContent = rows.length === 1
            ? `${first.airport} ${first.position}`
            : `${rows.length} queues · ${first.airport} ${first.position}`;
        queueRankEl.textContent = first.rank === 1 ? 'NEXT' : `#${first.rank}`;
        queueToggleEl.hidden = false;
        queueToggleEl.textContent = first.rank === 1 ? 'NEXT' : `#${first.rank}`;
        queueToggleEl.classList.toggle('is-next', first.rank === 1);
    }

    // --- notifications -------------------------------------------------
    function notifyMessage(scope, message) {
        const where = scope === 'local' ? `Local chat · ${message.group || 'your airspace'}` : 'Global chat';
        showToast({
            eyebrow: scope === 'local' ? 'LOCAL CHAT' : 'GLOBAL CHAT',
            icon: 'C',
            title: `${message.label || 'ATC'} ${message.name || ''}`.trim(),
            detail: message.body,
            meta: [
                { label: 'CHANNEL', value: scope === 'local' ? 'LOCAL' : 'GLOBAL', tone: 'accent' },
                { label: 'FROM', value: message.label || 'ATC' },
            ],
            kind: 'chat',
            onClick: () => { setOpen(true, true); switchScope(scope, false); },
        });
        bell(scope === 'local' ? [784, 988] : [880, 1174.66]);
        logSound('chat', `${where}: ${message.label || 'ATC'} ${message.name || ''}`);
    }

    function notifyQueue(event) {
        if (!event || !event.airport || !event.position) return;
        const type = ['your_turn', 'next', 'moved', 'left'].includes(event.type) ? event.type : 'joined';
        const key = queueEventKey(type, event);
        // A moved card is generated only from a real rank snapshot, so repeated
        // improvements (including 6 -> 5 after an earlier 6 -> 5) must notify.
        if (type !== 'moved') {
            if (state.queueNotified.has(key)) return;
            state.queueNotified.add(key);
        }

        const ahead = Number.isFinite(Number(event.ahead)) ? Math.max(0, Number(event.ahead)) : 0;
        const suppliedRank = Number(event.rank);
        const rank = Number.isFinite(suppliedRank) && suppliedRank > 0 ? suppliedRank : ahead + 1;
        const positionLabel = `${event.airport} ${event.position}`;
        const isTurn = type === 'your_turn';
        const isNext = type === 'next';
        const isMoved = type === 'moved';
        const isLeft = type === 'left';
        const previousRank = Number(event.from);
        const hasPreviousRank = Number.isFinite(previousRank) && previousRank > rank;
        const playerWord = ahead === 1 ? 'player is' : 'players are';
        const title = isTurn
            ? `Your turn · ${positionLabel}`
            : isNext
                ? `You're next · ${positionLabel}`
                : isMoved
                    ? `You moved up to #${rank}`
                    : isLeft
                        ? `You left the queue · ${positionLabel}`
                        : `You're #${rank} in line`;
        const detail = isTurn
            ? 'The queue reached you. Claim the position in ATC24 now.'
            : isNext
                ? 'You are first in line. Keep this page open — the seat can open at any moment.'
                : isMoved
                    ? `${hasPreviousRank ? `You moved up from #${previousRank} to #${rank}. ` : ''}${ahead > 0 ? `${ahead} ${playerWord} still ahead of you for ${positionLabel}.` : `You are at the front of the queue for ${positionLabel}.`}`
                    : isLeft
                        ? `You are no longer waiting for ${positionLabel}. The seat may have closed or your queue entry was removed.`
                        : ahead > 0
                            ? `${ahead} ${playerWord} ahead of you for ${positionLabel}. We will notify you when it is your turn.`
                            : `You are first in line for ${positionLabel}. We will notify you when it is your turn.`;
        const meta = isLeft
            ? [
                { label: 'POSITION', value: positionLabel, tone: 'accent' },
                { label: 'QUEUE', value: 'LEFT', tone: 'warn' },
            ]
            : isMoved
                ? [
                    { label: 'POSITION', value: positionLabel, tone: 'accent' },
                    { label: 'WAS', value: hasPreviousRank ? `#${previousRank}` : '—', tone: 'accent' },
                    { label: 'NOW', value: `#${rank}`, tone: 'warn' },
                ]
                : [
                    { label: 'POSITION', value: positionLabel, tone: 'accent' },
                    { label: 'QUEUE', value: isTurn ? 'READY' : `#${rank}`, tone: isTurn || rank === 1 ? 'good' : 'warn' },
                ];
        if (ahead > 0 && !isTurn && !isMoved && !isLeft) meta.push({ label: 'AHEAD', value: String(ahead) });

        showToast({
            eyebrow: isTurn ? 'QUEUE READY' : 'QUEUE UPDATE',
            icon: isTurn ? '✓' : isNext ? '!' : isMoved ? '↑' : isLeft ? '↘' : 'Q',
            title,
            detail,
            meta,
            kind: 'queue',
            ttlMs: isTurn ? 20000 : isLeft ? 14000 : 16000,
            onClick: () => setOpen(true, true),
        });
        bell(isTurn ? [659.25, 880, 1046.5] : isLeft ? [659.25, 440] : isMoved ? [587.33, 783.99] : [587.33, 880]);
        if (isTurn) speakYourTurn(event);
        logSound('queue', `${isTurn ? 'Your turn' : isNext ? 'Next in line' : isMoved ? `Queue moved #${hasPreviousRank ? previousRank : '?'} -> #${rank}` : isLeft ? 'Left queue' : `Queued #${rank}`}: ${positionLabel}`);
    }

    function updateEmergencies(list) {
        const map = {};
        const stated = new Set();
        for (const mark of list) {
            if (!mark || !mark.callsign) continue;
            const id = String(mark.callsign).toUpperCase();
            map[id] = mark;
            map[String(mark.callsign)] = mark;
            stated.add(id);
            if (!state.emergenciesReady) continue;
            if (mark.mine) continue;
            if (state.seenEmergencies.has(id)) continue;
            state.seenEmergencies.add(id);
            showToast({
                eyebrow: 'EMERGENCY',
                icon: '7700',
                title: `Emergency · ${mark.callsign}`,
                detail: `${mark.by || 'A controller'} published squawk 7700. Red EM tag on the scope.`,
                meta: [
                    { label: 'SQUAWK', value: '7700', tone: 'danger' },
                    { label: 'BY', value: mark.by || 'Controller' },
                ],
                kind: 'emergency',
                onClick: () => setOpen(true, true),
            });
            bell([1046.5, 880, 1046.5], 0.085);
            logSound('emergency', `${mark.callsign} squawking 7700 (${mark.by || 'controller'})`);
        }
        window.__atasoftServerEmergencies = map;
        window.__atasoftServerEmergencyList = list;
        if (!state.emergenciesReady) {
            state.emergenciesReady = true;
            for (const id of stated) state.seenEmergencies.add(id);
        }
        // A mark that expired must be forgotten so a later 7700 re-announces.
        for (const id of [...state.seenEmergencies]) {
            if (!stated.has(id)) state.seenEmergencies.delete(id);
        }
    }

    function showToast({ title, detail, kind, onClick, eyebrow, icon, meta, ttlMs }) {
        while (toasts.children.length >= 4) {
            toasts.removeChild(toasts.firstElementChild);
        }
        const card = document.createElement('div');
        card.className = 'atasoft-chat-toast' + (kind ? ` is-${kind}` : '');
        card.setAttribute('role', 'status');

        const head = document.createElement('div');
        head.className = 'atasoft-chat-toast-head';

        const badge = document.createElement('span');
        badge.className = 'atasoft-chat-toast-icon';
        badge.textContent = icon || '•';
        badge.setAttribute('aria-hidden', 'true');

        const copy = document.createElement('div');
        copy.className = 'atasoft-chat-toast-copy';
        if (eyebrow) {
            const small = document.createElement('div');
            small.className = 'atasoft-chat-toast-eyebrow';
            small.textContent = eyebrow;
            copy.appendChild(small);
        }
        const heading = document.createElement('div');
        heading.className = 'atasoft-chat-toast-title';
        heading.textContent = title;
        copy.appendChild(heading);

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'atasoft-chat-toast-close';
        close.setAttribute('aria-label', 'Dismiss notification');
        close.textContent = '×';

        head.append(badge, copy, close);
        card.appendChild(head);

        if (detail) {
            const body = document.createElement('div');
            body.className = 'atasoft-chat-toast-detail';
            body.textContent = detail;
            card.appendChild(body);
        }

        if (Array.isArray(meta) && meta.length) {
            const metaEl = document.createElement('div');
            metaEl.className = 'atasoft-chat-toast-meta';
            for (const item of meta) {
                const chip = document.createElement('span');
                chip.className = 'atasoft-chat-toast-chip';
                if (item && typeof item === 'object') {
                    if (item.tone) chip.classList.add(`is-${item.tone}`);
                    if (item.label) {
                        const label = document.createElement('span');
                        label.className = 'atasoft-chat-toast-chip-label';
                        label.textContent = item.label;
                        chip.appendChild(label);
                    }
                    if (item.value !== undefined && item.value !== null) {
                        const value = document.createElement('strong');
                        value.textContent = String(item.value);
                        chip.appendChild(value);
                    }
                } else if (item !== undefined && item !== null) {
                    chip.textContent = String(item);
                }
                metaEl.appendChild(chip);
            }
            card.appendChild(metaEl);
        }

        if (onClick) {
            card.addEventListener('click', (event) => {
                if (event.target instanceof Element && event.target.closest('button')) return;
                onClick();
            });
            card.style.cursor = 'pointer';
        }
        toasts.appendChild(card);

        const lifetime = Number.isFinite(Number(ttlMs))
            ? Math.max(3000, Math.min(30000, Number(ttlMs)))
            : 10000;
        let remaining = lifetime;
        let started = Date.now();
        let handle = 0;
        const remove = () => { window.clearTimeout(handle); card.remove(); };
        const arm = () => {
            started = Date.now();
            handle = window.setTimeout(remove, remaining);
        };
        close.addEventListener('click', (event) => {
            event.stopPropagation();
            remove();
        });
        card.addEventListener('mouseenter', () => {
            window.clearTimeout(handle);
            remaining = Math.max(0, remaining - (Date.now() - started));
        });
        card.addEventListener('mouseleave', () => {
            if (remaining <= 0) { remove(); return; }
            arm();
        });
        arm();
    }

    // --- sending -------------------------------------------------------
    async function sendMessage() {
        if (state.sending) return;
        const body = inputEl.value.trim();
        if (!body) return;
        // Do not reject from the last poll's answer. The server checks the
        // claim again on the POST; this avoids losing a message from a
        // controller whose position was claimed after the page loaded.
        state.sending = true;
        sendEl.disabled = true;
        inputEl.disabled = true;
        try {
            const response = await fetch('/api-chat.php', {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'X-ATASOFT-CSRF': session.csrf || '',
                },
                body: JSON.stringify({ scope: state.scope, body }),
            });
            const data = await response.json().catch(() => null);
            if (response.status === 401) { go('/login'); return; }
            if (response.status === 403 && data && data.error === 'verification_required') { go('/verify'); return; }
            if (!response.ok || !data || !data.ok) {
                showToast({
                    title: 'Message not sent',
                    detail: (data && data.message) || 'The server refused the message.',
                    kind: 'error',
                });
                return;
            }
            const message = data.message;
            if (message && !state.known.has(message.id)) {
                state.known.add(message.id);
                state.cursors[state.scope] = Math.max(state.cursors[state.scope], Number(message.id));
                state.messages[state.scope].push(message);
                renderMessages();
            }
            inputEl.value = '';
        } catch (error) {
            showToast({ title: 'Message not sent', detail: 'The connection dropped. Try again.', kind: 'error' });
        } finally {
            state.sending = false;
            inputEl.disabled = false;
            sendEl.disabled = false;
            inputEl.focus({ preventScroll: true });
        }
    }

    // --- 7700 ----------------------------------------------------------
    function installSquawkGuard() {
        document.addEventListener('focusin', (event) => {
            const input = event.target;
            if (!(input instanceof HTMLInputElement) || input.name !== 'squawk') return;
            input.dataset.atasoftPrev = input.value;
        }, true);

        document.addEventListener('change', (event) => {
            const input = event.target;
            if (!(input instanceof HTMLInputElement) || input.name !== 'squawk') return;
            const value = input.value.trim();
            const callsign = callsignForSquawk(input);

            if (value !== '7700') {
                if (input.dataset.atasoftWasEmergency === '1') {
                    input.dataset.atasoftWasEmergency = '0';
                    if (callsign) clearEmergency(callsign);
                }
                return;
            }
            if (input.dataset.atasoftConfirmed === '1') {
                delete input.dataset.atasoftConfirmed;
                return;
            }

            // Stop the board's own change handler before it saves the value.
            event.preventDefault();
            event.stopImmediatePropagation();

            if (!callsign) {
                input.value = input.dataset.atasoftPrev || '';
                showToast({
                    title: '7700 not published',
                    detail: 'The radar could not tell which flight this squawk belongs to.',
                    kind: 'error',
                });
                return;
            }

            confirmEmergency(callsign).then((accepted) => {
                if (!accepted) {
                    input.value = input.dataset.atasoftPrev || '';
                    return;
                }
                input.dataset.atasoftConfirmed = '1';
                input.dataset.atasoftWasEmergency = '1';
                input.dispatchEvent(new Event('change', { bubbles: true }));
                publishEmergency(callsign, input);
            });
        }, true);
    }

    function callsignForSquawk(input) {
        const panel = input.closest('#flight-ops-container');
        if (panel && panel.dataset && panel.dataset.forKey) return String(panel.dataset.forKey).trim();
        const row = input.closest('tr');
        if (row && row.dataset && row.dataset.flightKey) return String(row.dataset.flightKey).trim();
        const cell = input.closest('[data-flight-key]');
        if (cell && cell.dataset) return String(cell.dataset.flightKey).trim();
        return '';
    }

    function confirmEmergency(callsign) {
        return new Promise((resolve) => {
            state.confirmResolver = resolve;
            let overlay = document.getElementById('atasoft-confirm');
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.id = 'atasoft-confirm';
                overlay.className = 'atasoft-confirm';
                overlay.hidden = true;
                overlay.innerHTML = `
                    <div class="atasoft-confirm-card" role="dialog" aria-modal="true" aria-labelledby="atasoft-confirm-title">
                        <h2 id="atasoft-confirm-title">Are you sure?</h2>
                        <p>
                            This will be announced on ATC24 Radar for every user. The flight will carry a red
                            EM tag and an audible emergency warning on every signed-in radar.
                        </p>
                        <p data-el="confirm-callsign"></p>
                        <div class="atasoft-confirm-actions">
                            <button type="button" data-act="cancel">Cancel</button>
                            <button type="button" class="primary" data-act="accept">Publish 7700</button>
                        </div>
                    </div>
                `;
                document.body.appendChild(overlay);
            }
            overlay.querySelector('[data-el="confirm-callsign"]').textContent = `Flight: ${callsign}`;
            overlay.hidden = false;
            const finish = (accepted) => {
                overlay.hidden = true;
                const resolver = state.confirmResolver;
                state.confirmResolver = null;
                if (resolver) resolver(accepted);
            };
            const accept = overlay.querySelector('[data-act="accept"]');
            const cancel = overlay.querySelector('[data-act="cancel"]');
            accept.onclick = () => finish(true);
            cancel.onclick = () => finish(false);
            overlay.onclick = (event) => { if (event.target === overlay) finish(false); };
            document.addEventListener('keydown', function escape(event) {
                if (event.key !== 'Escape') return;
                document.removeEventListener('keydown', escape, true);
                finish(false);
            }, true);
            accept.focus();
        });
    }

    async function publishEmergency(callsign, input) {
        try {
            const response = await fetch('/api-emergency.php', {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'X-ATASOFT-CSRF': session.csrf || '',
                },
                body: JSON.stringify({ callsign, squawk: '7700', active: true }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data || !data.ok) {
                input.dataset.atasoftWasEmergency = '0';
                input.value = input.dataset.atasoftPrev || '';
                showToast({
                    title: '7700 not published',
                    detail: (data && data.message) || 'Claim an ATC24 position before declaring an emergency.',
                    kind: 'error',
                });
                return;
            }
            const mark = {
                callsign,
                squawk: '7700',
                created_at: data.created_at,
                expires_at: data.expires_at,
                by: session.roblox_name || session.username || '',
                mine: true,
            };
            const map = window.__atasoftServerEmergencies || {};
            map[String(callsign).toUpperCase()] = mark;
            map[callsign] = mark;
            window.__atasoftServerEmergencies = map;
            state.seenEmergencies.add(String(callsign).toUpperCase());
            showToast({
                eyebrow: 'EMERGENCY',
                icon: '7700',
                title: `7700 published · ${callsign}`,
                detail: 'Every signed-in radar now sees the red EM tag and hears the emergency warning.',
                meta: [{ label: 'SQUAWK', value: '7700', tone: 'danger' }],
                kind: 'emergency',
            });
            logSound('emergency', `You published 7700 for ${callsign}`);
        } catch (error) {
            input.dataset.atasoftWasEmergency = '0';
            input.value = input.dataset.atasoftPrev || '';
            showToast({ title: '7700 not published', detail: 'The connection dropped. Try again.', kind: 'error' });
        }
    }

    async function clearEmergency(callsign) {
        try {
            await fetch('/api-emergency.php', {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'X-ATASOFT-CSRF': session.csrf || '',
                },
                body: JSON.stringify({ callsign, squawk: '7700', active: false }),
            });
            const map = window.__atasoftServerEmergencies || {};
            delete map[String(callsign).toUpperCase()];
            delete map[callsign];
            window.__atasoftServerEmergencies = map;
            state.seenEmergencies.delete(String(callsign).toUpperCase());
        } catch (error) {
            // The mark expires on its own after 15 minutes.
        }
    }

    // --- audio ---------------------------------------------------------
    let audio = null;

    function unlockAudio() {
        try {
            const Context = window.AudioContext || window.webkitAudioContext;
            if (!Context) return;
            if (!audio) audio = new Context();
            if (audio.state === 'suspended') audio.resume();
            // Warm the speech engine on the same gesture that opens the audio
            // context; some browsers refuse to speak before a real interaction.
            if (window.speechSynthesis) window.speechSynthesis.getVoices();
        } catch (error) {
            // No audio: the text cards still carry every event.
        }
    }

    // ATC24 hands the seat over silently, and a controller watching the scope
    // should HEAR it, not only read a card. The browser voice is the only way to
    // say the actual seat ("You're now IBCC"). It is delayed past the three-note
    // chime so the two do not talk over each other, and it follows the same mute
    // switch as every other sound in the panel.
    let speechTimer = 0;

    function spokenSeat(airport, position, label) {
        // The chat's own speech path must use the same airport names as the
        // rest of the robot voice: IRFD -> Rockford, IBCC -> Barthelemy.
        const field = spokenIcao(airport) || String(airport || '').toUpperCase();
        const role = {
            DEL: 'Delivery',
            GND: 'Ground',
            TWR: 'Tower',
            APP: 'Approach',
            CTR: '',
        }[String(position || '').toUpperCase()];
        if (role === undefined) return String(label || field).replace(/_/g, ' ');
        return role ? `${field} ${role}` : field;
    }

    function speakYourTurn(event) {
        if (state.muted) return;
        try {
            const synth = window.speechSynthesis;
            const Utterance = window.SpeechSynthesisUtterance;
            if (!synth || typeof Utterance !== 'function') return;
            window.clearTimeout(speechTimer);
            speechTimer = window.setTimeout(() => {
                if (state.muted) return;
                try {
                    // One announcement at a time: a newer seat replaces the old
                    // sentence instead of queueing behind it.
                    synth.cancel();
                    const utterance = new Utterance(`You're now ${spokenSeat(event.airport, event.position, event.label)}`);
                    utterance.lang = 'en-US';
                    utterance.rate = 1;
                    utterance.pitch = 1.02;
                    utterance.volume = 0.95;
                    const voice = (synth.getVoices() || []).find((item) => /^en([-_]|$)/i.test(item.lang));
                    if (voice) utterance.voice = voice;
                    synth.speak(utterance);
                } catch (error) {
                    // The card still says which seat it is.
                }
            }, 950);
        } catch (error) {
            // Speech is an extra; the chime and the card already fired.
        }
    }

    function bell(notes, gainScale) {
        if (state.muted) return;
        unlockAudio();
        if (!audio) return;
        const now = audio.currentTime;
        const gainValue = Number.isFinite(gainScale) ? gainScale : 0.055;
        notes.forEach((frequency, index) => {
            const start = now + index * 0.19;
            const osc = audio.createOscillator();
            const gain = audio.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(frequency, start);
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.04);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.62);
            osc.connect(gain);
            gain.connect(audio.destination);
            osc.start(start);
            osc.stop(start + 0.66);
        });
    }

    function logSound(kind, detail) {
        try {
            if (typeof window.__atasoftSoundLog === 'function') {
                window.__atasoftSoundLog(kind, detail);
            }
            window.dispatchEvent(new CustomEvent('atasoft:sound', { detail: { kind, detail } }));
        } catch (error) {
            // The sound log is an aid, not a requirement.
        }
    }

    // --- helpers -------------------------------------------------------
    function clock(seconds) {
        const date = new Date(Number(seconds) * 1000);
        return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}Z`;
    }

    function go(path) {
        window.location.href = path;
    }

    function readFlag(key, fallback) {
        try {
            const raw = window.localStorage.getItem(key);
            if (raw === null) return fallback;
            return raw === '1';
        } catch (error) {
            return fallback;
        }
    }

    function writeFlag(key, value) {
        try { window.localStorage.setItem(key, value ? '1' : '0'); } catch (error) { /* private mode */ }
    }
}
