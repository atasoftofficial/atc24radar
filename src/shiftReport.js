// ATASOFT 9.1.0 - D16 shift report (PNG / PDF).
//
// Tracks one session: unique traffic seen, landings, departures, events and
// duration. Renders the report as a PNG (canvas) or a small PDF built here
// with the standard Helvetica font; both download from the SHIFT REPORT button.
//
// Pure tracker + text/PDF builder; tools/verify-shift-report.mjs tests them.

export function formatShiftDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}h ${String(m).padStart(2, '0')}m ${String(sec).padStart(2, '0')}s`;
}

function isoUtc(ms) {
    const d = new Date(Number(ms) || Date.now());
    return `${d.toISOString().slice(0, 19).replace('T', ' ')}Z`;
}

export function createShiftTracker(options = {}) {
    const startedAt = (options.startedAt === null || options.startedAt === undefined || options.startedAt === ''
        || !Number.isFinite(Number(options.startedAt))) ? Date.now() : Number(options.startedAt);
    const seenTraffic = new Set();
    const landings = [];
    const departures = [];
    const events = [];
    const prevGround = new Map();
    const loggedEmergency = new Set();
    const loggedEventKeys = new Set();

    return {
        startedAt,
        recordEvent(event = {}, now = Date.now()) {
            const key = `${event.type || 'EVENT'}|${event.title || ''}|${event.time || now}`;
            if (loggedEventKeys.has(key)) return;
            loggedEventKeys.add(key);
            events.push({
                time: Number(event.time) || now,
                type: String(event.type || 'EVENT').toUpperCase(),
                title: String(event.title || ''),
                detail: String(event.detail || ''),
            });
        },
        observe(map, now = Date.now()) {
            if (!map || typeof map !== 'object') return;
            for (const [id, ac] of Object.entries(map)) {
                if (!ac || typeof ac !== 'object') continue;
                const callsign = String(ac.callsign || id || '').trim().toUpperCase();
                if (!callsign) continue;
                seenTraffic.add(callsign);
                const ground = ac.isOnGround === true || ac.isTaxiing === true || ac.onGround === true;
                if (prevGround.has(callsign)) {
                    const wasGround = prevGround.get(callsign);
                    if (!wasGround && ground) landing(callsign, now);
                    else if (wasGround && !ground) departure(callsign, now);
                }
                prevGround.set(callsign, ground);
                const emergencyCode = String(ac.squawk || '').trim();
                const emergency = ac.emergency === true || ac.isEmergencyOccuring === true
                    || emergencyCode === '7700' || emergencyCode === '7600' || emergencyCode === '7500';
                if (emergency && !loggedEmergency.has(callsign)) {
                    loggedEmergency.add(callsign);
                    events.push({
                        time: now,
                        type: 'EMERGENCY',
                        title: `${callsign} emergency${emergencyCode ? ` (squawk ${emergencyCode})` : ''}`,
                        detail: 'Emergency or special squawk observed on the scope.',
                    });
                }
            }
        },
        snapshot(now = Date.now()) {
            return {
                startedAt,
                endedAt: (now === null || now === undefined || now === '' || !Number.isFinite(Number(now))) ? Date.now() : Number(now),
                trafficCount: seenTraffic.size,
                landings: landings.slice(),
                departures: departures.slice(),
                events: events.slice(),
            };
        },
    };

    function landing(callsign, now) {
        landings.push({ time: now, callsign });
        events.push({ time: now, type: 'LANDING', title: `${callsign} landed`, detail: 'Airborne to ground transition.' });
    }
    function departure(callsign, now) {
        departures.push({ time: now, callsign });
        events.push({ time: now, type: 'DEPARTURE', title: `${callsign} departed`, detail: 'Ground to airborne transition.' });
    }
}

/**
 * Build the printable shift report. Accepts the tracker snapshot plus the
 * station/controller names; every number is safe even when data is missing.
 */
export function buildShiftReport(input = {}) {
    const timeOr = (value, fallback) => {
        if (value === null || value === undefined || value === '') return fallback;
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    };
    const startedAt = timeOr(input.startedAt, Date.now());
    const endedAt = timeOr(input.endedAt, Date.now());
    const durationSeconds = Math.max(0, Math.round((endedAt - startedAt) / 1000));
    const events = (Array.isArray(input.events) ? input.events : []).map((event, index) => ({
        time: timeOr(event && event.time, startedAt + index),
        type: String((event && event.type) || 'EVENT').toUpperCase(),
        title: String((event && event.title) || ''),
        detail: String((event && event.detail) || ''),
    })).sort((a, b) => a.time - b.time);
    const landings = Array.isArray(input.landings) ? input.landings : [];
    const departures = Array.isArray(input.departures) ? input.departures : [];
    return {
        title: 'ATC24 RADAR SHIFT REPORT',
        station: String(input.station || '----').toUpperCase(),
        controller: String(input.controller || '----'),
        startedAt,
        endedAt,
        startText: isoUtc(startedAt),
        endText: isoUtc(endedAt),
        durationSeconds,
        durationText: formatShiftDuration(durationSeconds),
        trafficCount: Math.max(0, Number(input.trafficCount) || 0),
        landings: landings.length,
        departures: departures.length,
        landingsLog: landings.slice(),
        departuresLog: departures.slice(),
        events,
        generatedAt: isoUtc(timeOr(input.generatedAt, Date.now())),
    };
}

/** One line per report row; shared by PNG and PDF so both say the same thing. */
export function shiftReportLines(report) {
    const r = report || {};
    const lines = [
        'ATC24 RADAR SHIFT REPORT',
        `Station: ${r.station || '----'}    Controller: ${r.controller || '----'}`,
        `Period: ${r.startText || ''} to ${r.endText || ''}`,
        `Duration: ${r.durationText || formatShiftDuration(r.durationSeconds)}`,
        `Traffic seen: ${Number(r.trafficCount) || 0}`,
        `Landings: ${Number(r.landings) || 0}    Departures: ${Number(r.departures) || 0}`,
        `Events: ${Array.isArray(r.events) ? r.events.length : 0}`,
    ];
    for (const event of (Array.isArray(r.events) ? r.events : [])) {
        const clock = new Date(Number(event.time) || 0).toISOString().slice(11, 19);
        lines.push(`[${clock}Z] ${event.type} - ${event.title}${event.detail ? ` (${event.detail})` : ''}`);
    }
    lines.push(`Generated: ${r.generatedAt || ''}`);
    return lines;
}

function pdfEscape(value) {
    return String(value ?? '')
        .replace(/[^\x20-\x7e]/g, ' ')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
}

/** Minimal valid PDF 1.4 with one page of Helvetica text. */
export function buildShiftReportPdf(report) {
    const lines = shiftReportLines(report);
    const maxLines = 42;
    const shown = lines.length > maxLines
        ? [...lines.slice(0, maxLines - 1), `... and ${lines.length - maxLines + 1} more line(s)`]
        : lines;
    const commands = ['BT', '/F2 18 Tf', '48 780 Td', '20 TL'];
    shown.forEach((line, index) => {
        if (index === 0) {
            commands.push(`(${pdfEscape(line)}) Tj`);
        } else {
            commands.push(index === 1 ? '/F1 10 Tf' : '/F1 10 Tf');
            commands.push(`T* (${pdfEscape(line)}) Tj`);
        }
    });
    commands.push('ET');
    const stream = commands.join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((body, index) => {
        offsets.push(pdf.length);
        pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefAt = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    return new TextEncoder().encode(pdf);
}

export function shiftReportFilename(report, extension) {
    const stamp = new Date(Number(report && report.generatedAt) || Date.now())
        .toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return `atc24radar-shift-report-${(report && report.station) || 'SHIFT'}-${stamp}.${extension}`;
}

/** Draw the report onto a canvas (browser) and return it. */
export function renderShiftReportCanvas(report, doc = typeof document !== 'undefined' ? document : null) {
    if (!doc) return null;
    const lines = shiftReportLines(report);
    const width = 920;
    const lineH = 24;
    const height = Math.max(420, 150 + lines.length * lineH);
    const canvas = doc.createElement('canvas');
    const ratio = 2; // high resolution PNG
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 0, width, 6);
    ctx.fillStyle = '#67e8f9';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText(lines[0], 36, 56);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '15px system-ui, sans-serif';
    let y = 98;
    for (let i = 1; i < lines.length; i++) {
        ctx.fillStyle = i <= 6 ? '#e2e8f0' : '#94a3b8';
        ctx.fillText(lines[i], 36, y, width - 72);
        y += lineH;
    }
    return canvas;
}

function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadShiftReportPng(report, doc = document) {
    const canvas = renderShiftReportCanvas(report, doc);
    if (!canvas) return Promise.resolve(false);
    return new Promise(resolve => {
        canvas.toBlob(blob => {
            if (!blob) { resolve(false); return; }
            triggerDownload(blob, shiftReportFilename(report, 'png'));
            resolve(true);
        }, 'image/png');
    });
}

export function downloadShiftReportPdf(report) {
    const bytes = buildShiftReportPdf(report);
    triggerDownload(new Blob([bytes], { type: 'application/pdf' }), shiftReportFilename(report, 'pdf'));
    return true;
}

/**
 * Adds the SHIFT REPORT button and its panel. opts.getReport() returns a
 * buildShiftReport() object every time the panel opens.
 */
export function initShiftReportModule(opts = {}) {
    if (typeof document === 'undefined') return null;
    const topBar = document.getElementById('top-bar');
    let button = document.getElementById('shift-report-button');
    if (!button && topBar) {
        button = document.createElement('button');
        button.id = 'shift-report-button';
        button.type = 'button';
        button.className = 'shift-report-button';
        button.textContent = 'SHIFT REPORT';
        topBar.appendChild(button);
    }
    if (!button) return null;
    let overlay = document.getElementById('shift-report-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'shift-report-overlay';
        overlay.className = 'shift-report-overlay';
        overlay.innerHTML = `
            <div class="shift-report-panel" role="dialog" aria-label="Shift report">
                <div class="shift-report-head">
                    <span>SHIFT REPORT</span>
                    <button type="button" class="shift-report-close" aria-label="Close shift report">×</button>
                </div>
                <div class="shift-report-preview"></div>
                <div class="shift-report-actions">
                    <button type="button" class="shift-report-png">DOWNLOAD PNG</button>
                    <button type="button" class="shift-report-pdf">DOWNLOAD PDF</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => { if (event.target === overlay) overlay.classList.remove('show'); });
        overlay.querySelector('.shift-report-close').addEventListener('click', () => overlay.classList.remove('show'));
    }
    function open() {
        const report = typeof opts.getReport === 'function' ? opts.getReport() : buildShiftReport({});
        const preview = overlay.querySelector('.shift-report-preview');
        preview.innerHTML = '';
        const canvas = renderShiftReportCanvas(report, document);
        if (canvas) {
            canvas.className = 'shift-report-canvas';
            preview.appendChild(canvas);
        }
        overlay.querySelector('.shift-report-png').onclick = () => downloadShiftReportPng(report, document);
        overlay.querySelector('.shift-report-pdf').onclick = () => downloadShiftReportPdf(report);
        overlay.classList.add('show');
    }
    button.addEventListener('click', open);
    return { open, button };
}
