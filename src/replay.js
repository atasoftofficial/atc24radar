/**
 * ATASOFT ATC24 Radar - flight replay player (v6.1.8).
 *
 * The archive side (api-replay.php) returns the position samples the radar
 * recorded while it was open; this module turns one flight's samples into
 * something a controller can watch like the live scope - a track drawn to
 * scale, a moving aircraft marker, and a timeline that can be dragged
 * backwards and forwards.
 *
 * Everything except `createReplayPlayer` is pure and has no DOM, so
 * tools/verify-replay.mjs can test the timeline maths in Node.
 */

/** A flight is split when the gap between two samples is longer than this. */
export const REPLAY_SESSION_GAP_SECONDS = 900;

/** D14: default replay window is the last 2 minutes of the recording. */
export const REPLAY_WINDOW_MINUTES = 2;
/** Same four speeds in the web player and in the C++ desktop replay bar. */
export const REPLAY_SPEEDS = Object.freeze([1, 8, 32, 120]);

/** Last `minutes` of a track (0 = full archive). Mirrors C++ replayWindow. */
export function replayWindow(points, minutes = REPLAY_WINDOW_MINUTES) {
    const list = Array.isArray(points) ? points.filter((p) => Number.isFinite(Number(p.ts))) : [];
    if (list.length < 2 || !(Number(minutes) > 0)) return list;
    const cutoff = Number(list[list.length - 1].ts) - Number(minutes) * 60;
    const out = list.filter((p) => Number(p.ts) >= cutoff);
    return out.length < 2 ? list : out;
}

/**
 * Group raw rows into flights. `rows` are {ts, x, y, ...} in time order.
 * A gap longer than `gapSeconds` starts a new flight, so a callsign reused
 * the next day does not become one impossible nine-hour track.
 *
 * @param {Array<object>} rows
 * @param {number} gapSeconds
 * @returns {Array<{from:number,to:number,points:Array<object>}>}
 */
export function groupTrackIntoSessions(rows, gapSeconds = REPLAY_SESSION_GAP_SECONDS) {
    const list = Array.isArray(rows) ? rows.filter((row) => row && Number.isFinite(Number(row.ts))) : [];
    const sessions = [];
    let current = null;
    let last = 0;
    for (const row of list) {
        const ts = Number(row.ts);
        if (!current || ts - last > gapSeconds) {
            current = { from: ts, to: ts, points: [] };
            sessions.push(current);
        }
        current.to = ts;
        current.points.push(row);
        last = ts;
    }
    return sessions;
}

/** Bounding box of a track, padded so the marker never touches the edge. */
export function trackBounds(points, padding = 0.08) {
    const valid = (points || []).filter((p) => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    if (!valid.length) {
        return { minX: -1, maxX: 1, minY: -1, maxY: 1, width: 2, height: 2 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of valid) {
        const x = Number(p.x);
        const y = Number(p.y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    let width = maxX - minX;
    let height = maxY - minY;
    if (width < 1) { width = 1; minX -= 0.5; maxX += 0.5; }
    if (height < 1) { height = 1; minY -= 0.5; maxY += 0.5; }
    const padX = width * padding;
    const padY = height * padding;
    return {
        minX: minX - padX,
        maxX: maxX + padX,
        minY: minY - padY,
        maxY: maxY + padY,
        width: width + padX * 2,
        height: height + padY * 2,
    };
}

/** Path data for a list of points inside a viewBox, y flipped for SVG. */
export function trackPath(points, bounds) {
    const box = bounds || trackBounds(points);
    const list = (points || []).filter((p) => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    if (!list.length) return '';
    const sx = (x) => ((Number(x) - box.minX) / box.width) * 1000;
    const sy = (y) => 1000 - ((Number(y) - box.minY) / box.height) * 1000;
    return list.map((p, index) => `${index === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join(' ');
}

export function formatReplayClock(seconds) {
    const value = Math.max(0, Math.round(Number(seconds) || 0));
    const minutes = Math.floor(value / 60);
    const rest = value % 60;
    if (minutes >= 60) {
        const hours = Math.floor(minutes / 60);
        return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
    }
    return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatReplayStamp(ts) {
    const value = Number(ts);
    if (!Number.isFinite(value) || value <= 0) return '—';
    const date = new Date(value * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    // ATASOFT: seconds are part of the recording. A one-second sample is only
    // useful if the archive can say WHICH second it belongs to.
    return `${pad(date.getUTCDate())} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getUTCMonth()]} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}Z`;
}

/**
 * Interpolate the aircraft's state at a given timestamp. Positions between
 * samples are linear, which is what the scope's own glide already does, and a
 * timestamp outside the track clamps to its ends.
 */
export function sampleAtTime(points, ts) {
    const list = points || [];
    if (!list.length) return null;
    const target = Number(ts);
    if (!Number.isFinite(target) || target <= Number(list[0].ts)) return list[0];
    const last = list[list.length - 1];
    if (target >= Number(last.ts)) return last;
    let low = 0;
    let high = list.length - 1;
    while (low + 1 < high) {
        const mid = (low + high) >> 1;
        if (Number(list[mid].ts) <= target) low = mid;
        else high = mid;
    }
    const a = list[low];
    const b = list[high];
    const span = Number(b.ts) - Number(a.ts);
    const ratio = span > 0 ? (target - Number(a.ts)) / span : 0;
    const mix = (key) => Number(a[key] || 0) + (Number(b[key] || 0) - Number(a[key] || 0)) * ratio;
    const hdgFrom = Number(a.hdg || 0);
    const hdgTo = Number(b.hdg || 0);
    const hdgDelta = ((hdgTo - hdgFrom + 540) % 360) - 180;
    return {
        ts: target,
        x: mix('x'),
        y: mix('y'),
        alt: Math.round(mix('alt')),
        gs: Math.round(mix('gs')),
        hdg: ((Math.round(hdgFrom + hdgDelta * ratio) % 360) + 360) % 360,
        // v7.0.4: the panel's SPD and V/S cells read the same interpolated
        // sample as the map, so both figures have to survive the mix.
        spd: Math.round(mix('spd')),
        fpm: Math.round(mix('fpm')),
        // The marker's state follows the sample it is moving away from; a
        // takeoff/landing roll therefore stays ON GROUND until it lifts off.
        ground: Boolean(a.ground),
    };
}

/**
 * Draw a replay player into `container`.
 *
 * opts: { onLocate?(): void } - the "locate on live map" callback.
 * Returns { load(points, label, liveCallsign), setSpeed(n), destroy() }.
 */
export function createReplayPlayer(container, opts = {}) {
    if (!container) return null;
    container.innerHTML = '';
    container.classList.add('replay-player');

    const screen = document.createElement('div');
    screen.className = 'replay-screen';
    screen.innerHTML = `
        <svg class="replay-svg" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Flight replay track">
            <defs>
                <radialGradient id="replay-glow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="rgba(90,170,255,.35)" />
                    <stop offset="100%" stop-color="rgba(90,170,255,0)" />
                </radialGradient>
            </defs>
            <rect x="0" y="0" width="1000" height="1000" fill="transparent" />
            <g class="replay-grid"></g>
            <path class="replay-track" fill="none" />
            <path class="replay-track-done" fill="none" />
            <circle class="replay-marker-glow" r="34" fill="url(#replay-glow)" />
            <g class="replay-marker">
                <path d="M0,-16 L10,12 L0,6 L-10,12 Z" />
            </g>
        </svg>
        <div class="replay-empty">Search a callsign to load a recorded flight.</div>
        <div class="replay-readout" aria-live="off"></div>
    `;
    container.appendChild(screen);

    const grid = screen.querySelector('.replay-grid');
    for (let i = 1; i < 6; i++) {
        const pos = (i * 1000) / 6;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(pos));
        line.setAttribute('y1', '0');
        line.setAttribute('x2', String(pos));
        line.setAttribute('y2', '1000');
        line.setAttribute('class', 'replay-grid-line');
        grid.appendChild(line);
        const horizontal = line.cloneNode();
        horizontal.setAttribute('x1', '0');
        horizontal.setAttribute('y1', String(pos));
        horizontal.setAttribute('x2', '1000');
        horizontal.setAttribute('y2', String(pos));
        grid.appendChild(horizontal);
    }

    const controls = document.createElement('div');
    controls.className = 'replay-controls';
    controls.innerHTML = `
        <button type="button" class="replay-play" aria-label="Play or pause">▶</button>
        <input class="replay-scrub" type="range" min="0" max="1000" value="0" step="1" aria-label="Replay timeline">
        <div class="replay-time"><strong class="replay-elapsed">0:00</strong><span class="replay-total">/ 0:00</span></div>
        <div class="replay-speeds" role="group" aria-label="Playback speed">
            <button type="button" data-speed="1">1×</button>
            <button type="button" data-speed="8">8×</button>
            <button type="button" data-speed="32" class="is-on">32×</button>
            <button type="button" data-speed="120">120×</button>
        </div>
        <div class="replay-windows" role="group" aria-label="Replay window">
            <button type="button" data-window="2" class="is-on">2 MIN</button>
            <button type="button" data-window="0">FULL</button>
        </div>
        <button type="button" class="replay-locate" title="Select this callsign on the live scope">Locate live</button>
    `;
    container.appendChild(controls);

    const trackPathEl = screen.querySelector('.replay-track');
    const donePathEl = screen.querySelector('.replay-track-done');
    const marker = screen.querySelector('.replay-marker');
    const glow = screen.querySelector('.replay-marker-glow');
    const emptyEl = screen.querySelector('.replay-empty');
    const readout = screen.querySelector('.replay-readout');
    const playBtn = controls.querySelector('.replay-play');
    const scrub = controls.querySelector('.replay-scrub');
    const elapsedEl = controls.querySelector('.replay-elapsed');
    const totalEl = controls.querySelector('.replay-total');
    const locateBtn = controls.querySelector('.replay-locate');

    let points = [];
    let windowMinutes = REPLAY_WINDOW_MINUTES;
    let bounds = trackBounds([]);
    let duration = 0;
    let cursor = 0; // seconds into the flight
    let speed = 32;
    let playing = false;
    let raf = 0;
    let lastFrame = 0;
    let callsign = '';
    let liveCallsign = '';

    playBtn.disabled = true;
    locateBtn.disabled = true;
    scrub.disabled = true;

    function viewPoints() {
        return replayWindow(points, windowMinutes);
    }

    function applyView() {
        const live = viewPoints();
        bounds = trackBounds(live);
        duration = live.length > 1 ? Math.max(0, Number(live[live.length - 1].ts) - Number(live[0].ts)) : 0;
        cursor = 0;
        playing = false;
        window.cancelAnimationFrame(raf);
        playBtn.textContent = '▶';
        const hasTrack = live.length > 1;
        emptyEl.style.display = hasTrack ? 'none' : '';
        emptyEl.textContent = hasTrack ? '' : 'No recorded positions for this flight yet.';
        trackPathEl.setAttribute('d', hasTrack ? trackPath(live, bounds) : '');
        donePathEl.setAttribute('d', '');
        playBtn.disabled = !hasTrack;
        locateBtn.disabled = !callsign;
        scrub.disabled = !hasTrack;
        scrub.value = '0';
        totalEl.textContent = `/ ${formatReplayClock(duration)}`;
        if (hasTrack) paint();
        else {
            elapsedEl.textContent = '0:00';
            readout.innerHTML = '';
            marker.setAttribute('transform', 'translate(-100 -100)');
            glow.setAttribute('cx', '-100');
            glow.setAttribute('cy', '-100');
        }
    }

    function paint() {
        const live = viewPoints();
        if (!live.length) return;
        const start = Number(live[0].ts);
        const at = sampleAtTime(live, start + cursor) || live[0];
        const total = Math.max(1, Number(live[live.length - 1].ts) - start);
        const index = Math.min(live.length - 1, Math.max(0, Math.round((cursor / total) * (live.length - 1))));
        const doneSlice = live.slice(0, index + 1);
        if (doneSlice.length && doneSlice[doneSlice.length - 1] !== at) doneSlice.push(at);
        donePathEl.setAttribute('d', trackPath(doneSlice, bounds));

        const sx = ((Number(at.x) - bounds.minX) / bounds.width) * 1000;
        const sy = 1000 - ((Number(at.y) - bounds.minY) / bounds.height) * 1000;
        marker.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)}) rotate(${Number(at.hdg) || 0})`);
        glow.setAttribute('cx', sx.toFixed(1));
        glow.setAttribute('cy', sy.toFixed(1));

        elapsedEl.textContent = formatReplayClock(cursor);
        totalEl.textContent = `/ ${formatReplayClock(duration)}`;
        readout.innerHTML = `
            <span><b>${escapeHtml(callsign || '—')}</b></span>
            <span>${escapeHtml(formatReplayStamp(Number(at.ts)))}</span>
            <span>ALT <b>${Math.round(Number(at.alt) || 0).toLocaleString()} ft</b></span>
            <span>GS <b>${Math.round(Number(at.gs) || 0)} kt</b></span>
            <span>HDG <b>${String(Math.round(Number(at.hdg) || 0)).padStart(3, '0')}°</b></span>
        `;
        if (document.activeElement !== scrub) {
            scrub.value = String(Math.round((cursor / total) * 1000));
        }
    }

    function frame(now) {
        if (!playing) return;
        if (!lastFrame) lastFrame = now;
        const delta = Math.min(0.25, (now - lastFrame) / 1000);
        lastFrame = now;
        cursor = Math.min(duration, cursor + delta * speed);
        paint();
        if (cursor >= duration) {
            playing = false;
            playBtn.textContent = '↺';
            playBtn.setAttribute('aria-label', 'Replay again');
            return;
        }
        raf = window.requestAnimationFrame(frame);
    }

    function toggle() {
        if (viewPoints().length < 2) return;
        if (cursor >= duration) cursor = 0;
        playing = !playing;
        lastFrame = 0;
        playBtn.textContent = playing ? '❚❚' : '▶';
        playBtn.setAttribute('aria-label', playing ? 'Pause replay' : 'Play replay');
        if (playing) raf = window.requestAnimationFrame(frame);
        else window.cancelAnimationFrame(raf);
    }

    playBtn.addEventListener('click', toggle);
    scrub.addEventListener('input', () => {
        if (viewPoints().length < 2) return;
        cursor = (Number(scrub.value) / 1000) * duration;
        playing = false;
        playBtn.textContent = '▶';
        window.cancelAnimationFrame(raf);
        paint();
    });
    controls.querySelectorAll('[data-speed]').forEach((button) => {
        button.addEventListener('click', () => {
            speed = Number(button.dataset.speed) || 32;
            controls.querySelectorAll('[data-speed]').forEach((other) => other.classList.toggle('is-on', other === button));
        });
    });
    controls.querySelectorAll('[data-window]').forEach((button) => {
        button.addEventListener('click', () => {
            windowMinutes = Number(button.dataset.window) || 0;
            controls.querySelectorAll('[data-window]').forEach((other) => other.classList.toggle('is-on', other === button));
            applyView();
        });
    });
    locateBtn.addEventListener('click', () => {
        if (typeof opts.onLocate === 'function') opts.onLocate(liveCallsign || callsign);
    });

    return {
        // `flightCallsign` is what the archive should SHOW (the filed plan
        // callsign when there is one); `liveCallsignArg` stays the game's key
        // so "Locate live" still finds the aircraft on the scope.
        load(list, flightCallsign, liveCallsignArg) {
            points = Array.isArray(list) ? list.filter((p) => Number.isFinite(Number(p.ts))) : [];
            callsign = String(flightCallsign || '');
            liveCallsign = String(liveCallsignArg || flightCallsign || '');
            applyView();
        },
        play() {
            if (!playing) toggle();
        },
        setSpeed(value) {
            speed = Number(value) || speed;
            controls.querySelectorAll('[data-speed]').forEach((other) => {
                other.classList.toggle('is-on', Number(other.dataset.speed) === speed);
            });
        },
        setWindow(minutes) {
            windowMinutes = Number(minutes) || 0;
            controls.querySelectorAll('[data-window]').forEach((other) => {
                other.classList.toggle('is-on', Number(other.dataset.window) === windowMinutes);
            });
            applyView();
        },
        destroy() {
            playing = false;
            window.cancelAnimationFrame(raf);
            container.innerHTML = '';
            container.classList.remove('replay-player');
        },
    };
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
