// ATASOFT 9.1.0 - E21 team mode.
//
// Two controllers at the same station join one team room and split the work:
// TOWER works airborne traffic (landing / departure clearances) and GROUND
// works traffic on the ground (taxi / holding point). The room is shared
// across tabs/windows with BroadcastChannel and localStorage; members are
// listed with their role, and a TOWER controller can hand a task to GROUND
// (and back) without losing it.
//
// Pure role/work logic + storage adapter; tools/verify-team-mode.mjs tests it.

export const TEAM_STORAGE_KEY = 'atasoft_team_session_v1';
export const TEAM_ROLES = Object.freeze(['TOWER', 'GROUND', 'OBSERVER']);

/** Two joined controllers always get different work: first TOWER, second GROUND. */
export function assignTeamRoles(members) {
    const list = (Array.isArray(members) ? members : []).filter(Boolean);
    const used = new Set();
    return list.map((member, index) => {
        const preferred = String(member.preferredRole || member.role || '').toUpperCase();
        let role = '';
        if (index === 0) role = 'TOWER';
        else if (index === 1) role = 'GROUND';
        else if (preferred === 'TOWER' && !used.has('TOWER')) role = 'TOWER';
        else if (preferred === 'GROUND' && !used.has('GROUND')) role = 'GROUND';
        else if (!used.has('GROUND')) role = 'GROUND';
        else role = 'OBSERVER';
        if (used.has(role) && role !== 'OBSERVER') role = used.has('TOWER') ? 'GROUND' : 'TOWER';
        used.add(role);
        return { ...member, role };
    });
}

export function teamRoomCode(station) {
    return 'TEAM-' + String(station || '----').trim().toUpperCase();
}

/** Split live traffic into GROUND and TOWER task lists. */
export function buildTeamTasks(aircraft, airport) {
    const field = String(airport || '').toUpperCase();
    const tasks = [];
    for (const [id, ac] of Object.entries(aircraft || {})) {
        if (!ac || typeof ac !== 'object') continue;
        const callsign = String(ac.callsign || id || '').trim();
        if (!callsign) continue;
        const ground = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
        if (ground) {
            tasks.push({
                id: `GND-${callsign}`, callsign, role: 'GROUND', kind: 'ground',
                action: 'taxi', text: `GND: taxi ${callsign} to holding point / stand`,
                station: field || String(ac.airport || ac.station || '').toUpperCase(),
            });
        } else {
            tasks.push({
                id: `TWR-${callsign}`, callsign, role: 'TOWER', kind: 'air',
                action: ac.altitude !== undefined && Number(ac.altitude) <= 3000 ? 'clear_land' : 'sequence',
                text: `TWR: ${callsign} ${Number(ac.altitude) <= 3000 ? 'clear to land / sequence' : 'sequence approach'}`,
                station: field || String(ac.airport || ac.station || '').toUpperCase(),
            });
        }
    }
    return tasks;
}

/** Assign each task to the team member working that role. */
export function splitTeamWork(members, tasks) {
    const assigned = assignTeamRoles(members);
    const byRole = new Map(assigned.map(member => [member.role, member]));
    return (Array.isArray(tasks) ? tasks : []).map(task => {
        const owner = byRole.get(task.role) || byRole.get('OBSERVER') || assigned[0] || null;
        return { ...task, owner: owner ? owner.id : '', ownerName: owner ? owner.name : '' };
    });
}

/** Hand a task to the other controller (TOWER <-> GROUND). */
export function handoffTeamTask(task) {
    if (!task) return null;
    const nextRole = task.role === 'TOWER' ? 'GROUND' : 'TOWER';
    return {
        ...task,
        role: nextRole,
        action: nextRole === 'GROUND' ? 'taxi' : 'clear_land',
        text: nextRole === 'GROUND'
            ? `GND: taxi ${task.callsign} to holding point / stand`
            : `TWR: ${task.callsign} sequence approach / clear to land`,
        handedOffFrom: task.role,
    };
}

export function createTeamSession(options = {}) {
    const storageKey = options.storageKey || TEAM_STORAGE_KEY;
    const station = String(options.station || '----').toUpperCase();
    const room = options.room || teamRoomCode(station);
    let storage = options.storage;
    if (!storage) {
        try { if (typeof localStorage !== 'undefined') storage = localStorage; } catch (_) { storage = null; }
    }
    let channel = options.channel || null;
    // Browser tabs share the room over BroadcastChannel; in Node tests the
    // storage adapter alone is enough and an open channel would hold the event loop.
    if (!channel && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
        try { channel = new BroadcastChannel(`atasoft-team-${room}`); } catch (_) { channel = null; }
    }
    let me = null;
    let members = [];
    let tasks = [];
    const listeners = new Set();
    const read = () => {
        if (!storage) return [];
        try {
            const raw = storage.getItem(storageKey);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) { return []; }
    };
    const write = (list) => {
        if (!storage) return;
        try { storage.setItem(storageKey, JSON.stringify({ room, members: list })); } catch (_) { /* ignore */ }
    };
    const readMembers = () => {
        if (!storage) return members.slice();
        try {
            const raw = storage.getItem(storageKey);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed && parsed.room === room && Array.isArray(parsed.members)) return parsed.members;
        } catch (_) { /* ignore */ }
        return [];
    };
    const notify = () => {
        for (const fn of listeners) { try { fn(snapshot()); } catch (_) { /* ignore listener errors */ } }
    };
    function snapshot() {
        const list = readMembers();
        const assigned = assignTeamRoles(list);
        const self = assigned.find(m => me && m.id === me.id) || null;
        return {
            station, room, joined: !!self,
            me: self,
            role: self ? self.role : '',
            members: assigned,
            tasks: self ? splitTeamWork(assigned, tasks).filter(t => t.role === self.role || self.role === 'OBSERVER') : [],
            allTasks: splitTeamWork(assigned, tasks),
        };
    }
    function join(member = {}) {
        const id = String(member.id || `${member.name || 'ATC'}-${Math.random().toString(36).slice(2, 8)}`);
        me = {
            id,
            name: String(member.name || 'ATC'),
            station,
            joinedAt: Date.now(),
            preferredRole: member.preferredRole ? String(member.preferredRole).toUpperCase() : '',
        };
        const list = readMembers().filter(m => m.id !== me.id);
        list.push(me);
        write(list);
        if (channel) { try { channel.postMessage({ type: 'join', room, member: me }); } catch (_) { /* ignore */ } }
        notify();
        return snapshot();
    }
    function leave() {
        if (!me) return;
        write(readMembers().filter(m => m.id !== me.id));
        if (channel) { try { channel.postMessage({ type: 'leave', room, id: me.id }); } catch (_) { /* ignore */ } }
        me = null;
        notify();
    }
    function updateAircraft(aircraft, airport = station) {
        tasks = buildTeamTasks(aircraft, airport);
        notify();
    }
    function handoff(taskId) {
        const index = tasks.findIndex(t => t.id === taskId);
        if (index < 0) return null;
        const moved = handoffTeamTask(tasks[index]);
        tasks[index] = { ...moved, id: tasks[index].id };
        notify();
        return moved;
    }
    if (channel && typeof channel.addEventListener === 'function') {
        channel.addEventListener('message', () => notify());
    }
    return {
        snapshot, join, leave, updateAircraft, handoff,
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        close() {
            leave();
            if (channel && typeof channel.close === 'function') { try { channel.close(); } catch (_) { /* ignore */ } }
        },
    };
}

let teamSession = null;
let teamOptions = {};

function escapeTeamHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
}

function renderTeam(root, snap) {
    if (!root) return;
    const role = escapeTeamHtml(snap.role || 'NOT JOINED');
    const memberRows = snap.members.length
        ? snap.members.map(m => `<div class="team-member${snap.me && m.id === snap.me.id ? ' is-me' : ''}"><span class="team-member-name">${escapeTeamHtml(m.name)}</span><span class="team-role team-role-${escapeTeamHtml(String(m.role || '').toLowerCase())}">${escapeTeamHtml(m.role)}</span></div>`).join('')
        : '<div class="team-empty">No controllers in this room yet.</div>';
    const taskRows = snap.tasks.length
        ? snap.tasks.slice(0, 12).map(t => `<div class="team-task"><span class="team-task-text">${escapeTeamHtml(t.text)}</span><button type="button" data-handoff="${escapeTeamHtml(t.id)}">HANDOFF</button></div>`).join('')
        : '<div class="team-empty">No tasks for this role right now.</div>';
    root.innerHTML = `
        <div class="team-session-line"><span class="team-room">${escapeTeamHtml(snap.room)}</span><strong class="team-my-role">ROLE: ${role}</strong></div>
        <div class="team-members">${memberRows}</div>
        <div class="team-tasks">${snap.joined ? taskRows : '<div class="team-empty">Join the room to share TOWER and GROUND work with another ATC.</div>'}</div>
        <div class="team-join-row">
            <input class="team-name" type="text" maxlength="24" placeholder="Your ATC name" value="${escapeTeamHtml(snap.me ? snap.me.name : '')}">
            <button type="button" class="team-join">${snap.joined ? 'LEAVE' : 'JOIN TEAM'}</button>
        </div>`;
    const joinBtn = root.querySelector('.team-join');
    if (joinBtn) {
        joinBtn.addEventListener('click', () => {
            if (!teamSession) return;
            if (teamSession.snapshot().joined) teamSession.leave();
            else {
                const name = (root.querySelector('.team-name').value || '').trim() || 'ATC';
                teamSession.join({ name });
            }
            renderTeam(root, teamSession.snapshot());
        });
    }
    root.querySelectorAll('[data-handoff]').forEach(button => {
        button.addEventListener('click', () => {
            if (teamSession) { teamSession.handoff(button.dataset.handoff); renderTeam(root, teamSession.snapshot()); }
        });
    });
}

/** Adds the TEAM MODE button and its panel. */
export function initTeamModeModule(opts = {}) {
    teamOptions = opts || {};
    teamSession = createTeamSession({
        station: opts.getStation ? opts.getStation() : '----',
        storage: opts.storage,
        channel: opts.channel,
    });
    teamSession.onChange(snap => {
        if (typeof document === 'undefined') return;
        const root = document.querySelector('#team-mode-overlay .team-mode-body');
        if (root) renderTeam(root, snap);
    });
    if (typeof document === 'undefined') return teamSession;
    const topBar = document.getElementById('top-bar');
    let button = document.getElementById('team-mode-button');
    if (!button && topBar) {
        button = document.createElement('button');
        button.id = 'team-mode-button';
        button.type = 'button';
        button.className = 'team-mode-button';
        button.textContent = 'TEAM MODE';
        topBar.appendChild(button);
    }
    let overlay = document.getElementById('team-mode-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'team-mode-overlay';
        overlay.className = 'team-mode-overlay';
        overlay.innerHTML = `
            <div class="team-mode-panel" role="dialog" aria-label="Team mode">
                <div class="team-mode-head">
                    <span>TEAM MODE - TOWER / GROUND</span>
                    <button type="button" class="team-mode-close" aria-label="Close team mode">×</button>
                </div>
                <div class="team-mode-body"></div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => { if (event.target === overlay) overlay.classList.remove('show'); });
        overlay.querySelector('.team-mode-close').addEventListener('click', () => overlay.classList.remove('show'));
    }
    function open() {
        renderTeam(overlay.querySelector('.team-mode-body'), teamSession.snapshot());
        overlay.classList.add('show');
    }
    if (button) button.addEventListener('click', open);
    return { session: teamSession, open };
}

export function updateTeamTraffic(aircraft, airport) {
    if (teamSession) teamSession.updateAircraft(aircraft, airport || teamOptions.getStation && teamOptions.getStation());
}
