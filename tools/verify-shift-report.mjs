import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - D16 shift report PNG/PDF.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    createShiftTracker, buildShiftReport, shiftReportLines,
    buildShiftReportPdf, shiftReportFilename, formatShiftDuration,
} from '../src/shiftReport.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

check('duration formatting and report fields', () => {
    assert.equal(formatShiftDuration(3661), '1h 01m 01s');
    const report = buildShiftReport({
        station: 'irfd', controller: 'Doruk', startedAt: 1000000, endedAt: 1000000 + 5400 * 1000,
        trafficCount: 12, landings: [{}, {}], departures: [{}],
        events: [{ time: 1000000 + 60000, type: 'emergency', title: 'THY1 squawk 7700' }],
    });
    assert.equal(report.station, 'IRFD');
    assert.equal(report.trafficCount, 12);
    assert.equal(report.landings, 2);
    assert.equal(report.departures, 1);
    assert.equal(report.durationSeconds, 5400);
    assert.equal(report.durationText, '1h 30m 00s');
    assert.equal(report.events.length, 1);
});

check('tracker counts unique traffic, landings and departures', () => {
    const tracker = createShiftTracker({ startedAt: 0 });
    tracker.observe({
        a: { callsign: 'THY1', isOnGround: false, squawk: '1234' },
        b: { callsign: 'PGS2', isOnGround: true, squawk: '4321' },
    }, 1000);
    tracker.observe({
        a: { callsign: 'THY1', isOnGround: true, squawk: '7700' },
        b: { callsign: 'PGS2', isOnGround: false, squawk: '4321' },
        c: { callsign: 'N100', isOnGround: false, squawk: '1200' },
    }, 61000);
    const snap = tracker.snapshot(121000);
    assert.equal(snap.trafficCount, 3);
    assert.equal(snap.landings.length, 1);
    assert.equal(snap.landings[0].callsign, 'THY1');
    assert.equal(snap.departures.length, 1);
    assert.equal(snap.departures[0].callsign, 'PGS2');
    assert.ok(snap.events.some(e => e.type === 'LANDING' && e.title === 'THY1 landed'));
    assert.ok(snap.events.some(e => e.type === 'DEPARTURE' && e.title === 'PGS2 departed'));
    assert.ok(!snap.events.some(e => e.type === 'EMERGENCY'));
    const report = buildShiftReport({ ...snap, station: 'IRFD', controller: 'Doruk' });
    assert.equal(report.trafficCount, 3);
    assert.equal(report.landings, 1);
    assert.equal(report.departures, 1);
    assert.equal(report.durationText, '0h 02m 01s');
});

check('report lines carry all required headings and event text', () => {
    const report = buildShiftReport({
        station: 'IRFD', controller: 'Doruk', startedAt: 0, endedAt: 600000,
        trafficCount: 7, landings: [{}, {}, {}], departures: [{}, {}],
        events: [{ time: 61000, type: 'WIND', title: 'IRFD runway change: 25 to 07' }],
    });
    const text = shiftReportLines(report).join('\n');
    assert.match(text, /ATC24 RADAR SHIFT REPORT/);
    assert.match(text, /Station: IRFD\s+Controller: Doruk/);
    assert.match(text, /Duration: 0h 10m 00s/);
    assert.match(text, /Traffic seen: 7/);
    assert.match(text, /Landings: 3\s+Departures: 2/);
    assert.match(text, /Events: 1/);
    assert.match(text, /WIND - IRFD runway change: 25 to 07/);
});

check('PDF output is a valid single-page PDF with the report text', () => {
    const report = buildShiftReport({
        station: 'IRFD', controller: 'Doruk', startedAt: 0, endedAt: 600000,
        trafficCount: 7, landings: [{}, {}, {}], departures: [{}, {}],
        events: [{ time: 61000, type: 'FLOW', title: 'Density flow arrivals' }],
        generatedAt: 600000,
    });
    const bytes = buildShiftReportPdf(report);
    const text = new TextDecoder('latin1').decode(bytes);
    assert.ok(text.startsWith('%PDF-1.4\n'));
    assert.ok(text.trim().endsWith('%%EOF'));
    assert.match(text, /\/Type \/Catalog/);
    assert.match(text, /\/BaseFont \/Helvetica/);
    assert.match(text, /ATC24 RADAR SHIFT REPORT/);
    assert.match(text, /Traffic seen: 7/);
    assert.match(text, /Landings: 3/);
    assert.match(text, /Density flow arrivals/);
    const match = text.match(/startxref\n(\d+)\n%%EOF/);
    assert.ok(match, 'startxref missing');
    assert.equal(text.slice(Number(match[1]), Number(match[1]) + 4), 'xref');
    assert.match(shiftReportFilename(report, 'pdf'), /atc24radar-shift-report-IRFD-.*\.pdf/);
});

check('web UI has SHIFT REPORT button, PNG canvas and both downloads', () => {
    const mod = src('../src/shiftReport.js');
    const main = radarSourceText();
    assert.match(mod, /button\.textContent = 'SHIFT REPORT'/);
    assert.match(mod, /DOWNLOAD PNG/);
    assert.match(mod, /DOWNLOAD PDF/);
    assert.match(mod, /const ratio = 2;/);
    assert.match(mod, /canvas\.toBlob\(blob =>/);
    assert.match(mod, /type: 'application\/pdf'/);
    assert.match(mod, /a\.download = filename/);
    assert.match(main, /initShiftReportModule\(/);
    assert.match(main, /shiftTracker\.observe\(enrichedAircraftMap\)/);
    assert.match(main, /buildShiftReport\(/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
