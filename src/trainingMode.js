// ATASOFT 9.1.0 - E22 training mode.
//
// Generates artificial traffic for three scenarios (conflict, sequence,
// emergency) using the same TRN101/TRN201/TRN301 callsigns as the desktop
// training traffic. Each aircraft expects one correct action; every submitted
// action is scored (+10 correct, -5 mistake) and mistakes are listed with the
// reason, so the controller gets a final score and summary.
//
// Pure session logic; tools/verify-training-mode.mjs tests it.

export const TRAINING_SCENARIOS = Object.freeze([
    { key: 'conflict', title: 'TRAINING 1 - THE CONFLICT' },
    { key: 'sequence', title: 'TRAINING 2 - THE SEQUENCE' },
    { key: 'emergency', title: 'TRAINING 3 - THE EMERGENCY' },
]);

export const TRAINING_ACTIONS = Object.freeze(['land', 'takeoff', 'taxi', 'hold', 'emergency']);

function aircraft(base) {
    return {
        id: base.callsign,
        callsign: base.callsign,
        type: base.type,
        phase: base.ground ? 'ground' : 'air',
        ground: !!base.ground,
        altitude: base.altitude,
        speed: base.speed,
        heading: base.heading,
        xNm: base.xNm,
        yNm: base.yNm,
        expected: base.expected,
        instruction: base.instruction,
    };
}

/** Deterministic artificial traffic for one scenario (0..2). */
export function generateTrainingTraffic(scenario = 0) {
    switch (Math.max(0, Math.min(2, Number(scenario) || 0))) {
        case 0:
            return [
                aircraft({ callsign: 'TRN101', type: 'B738', xNm: -18, yNm: -5, altitude: 10000, speed: 240, heading: 90, expected: 'land', instruction: 'TRN101 is inbound; clear it to land.' }),
                aircraft({ callsign: 'TRN102', type: 'A320', xNm: -3, yNm: -5, altitude: 10000, speed: 230, heading: 270, expected: 'hold', instruction: 'TRN102 conflicts with TRN101; hold or sequence it.' }),
                aircraft({ callsign: 'TRN103', type: 'E190', xNm: -30, yNm: 8, altitude: 7000, speed: 180, heading: 120, expected: 'land', instruction: 'TRN103 is sequenced behind; clear it to land.' }),
            ];
        case 1:
            return [
                aircraft({ callsign: 'TRN201', type: 'B738', xNm: -20, yNm: 0, altitude: 6000, speed: 180, heading: 90, expected: 'land', instruction: 'TRN201 is first on final; clear it to land.' }),
                aircraft({ callsign: 'TRN202', type: 'A320', xNm: -30, yNm: 8, altitude: 5000, speed: 160, heading: 120, expected: 'hold', instruction: 'TRN202 is behind TRN201; hold it.' }),
                aircraft({ callsign: 'TRN203', type: 'C172', xNm: 1, yNm: 1, altitude: 0, speed: 0, heading: 90, ground: true, expected: 'takeoff', instruction: 'TRN203 is holding; clear it for takeoff after TRN201 lands.' }),
            ];
        default:
            return [
                aircraft({ callsign: 'TRN301', type: 'B738', xNm: -24, yNm: -4, altitude: 8000, speed: 220, heading: 90, expected: 'emergency', instruction: 'TRN301 reports an emergency; acknowledge it.' }),
                aircraft({ callsign: 'TRN302', type: 'A320', xNm: 1.5, yNm: 1.5, altitude: 0, speed: 0, heading: 180, ground: true, expected: 'taxi', instruction: 'TRN302 is on the ground; give it a taxi instruction.' }),
                aircraft({ callsign: 'TRN303', type: 'B77W', xNm: -10, yNm: 14, altitude: 34000, speed: 480, heading: 150, expected: 'land', instruction: 'TRN303 is inbound; clear it to land.' }),
            ];
    }
}

export function createTrainingSession(options = {}) {
    const scenario = Math.max(0, Math.min(2, Number(options.scenario) || 0));
    let traffic = generateTrainingTraffic(scenario);
    let currentScenario = scenario;
    const results = new Map();
    let mistakes = [];
    let score = 0;
    let correct = 0;

    function start(index = currentScenario) {
        currentScenario = Math.max(0, Math.min(2, Number(index) || 0));
        traffic = generateTrainingTraffic(currentScenario);
        results.clear();
        mistakes = [];
        score = 0;
        correct = 0;
    }

    function submit(callsign, action) {
        const code = String(callsign || '').trim().toUpperCase();
        const act = String(action || '').trim().toLowerCase();
        const target = traffic.find(ac => ac.callsign === code);
        if (!target) {
            const mistake = { callsign: code, action: act, expected: '', reason: 'Unknown training aircraft.', points: -5 };
            mistakes.push(mistake);
            score -= 5;
            return { ok: false, points: -5, mistake };
        }
        if (results.has(code)) {
            const mistake = { callsign: code, action: act, expected: target.expected, reason: 'Already answered; no double score.', points: 0 };
            return { ok: false, points: 0, mistake, duplicate: true };
        }
        if (act === target.expected) {
            results.set(code, { callsign: code, action: act, correct: true });
            score += 10;
            correct += 1;
            return { ok: true, correct: true, points: 10, expected: target.expected };
        }
        const mistake = {
            callsign: code, action: act, expected: target.expected,
            reason: `Expected ${target.expected.toUpperCase()}, got ${act ? act.toUpperCase() : 'NOTHING'}.`,
            points: -5,
        };
        mistakes.push(mistake);
        score -= 5;
        results.set(code, { callsign: code, action: act, correct: false });
        return { ok: false, correct: false, points: -5, mistake, expected: target.expected };
    }

    function finish() {
        const total = traffic.length;
        const answered = results.size;
        const mistakeCount = mistakes.length;
        let grade = 'D';
        if (score >= 25) grade = 'A';
        else if (score >= 15) grade = 'B';
        else if (score >= 5) grade = 'C';
        return {
            scenario: currentScenario,
            title: TRAINING_SCENARIOS[currentScenario].title,
            score,
            correct,
            answered,
            total,
            mistakes: mistakeCount,
            mistakeList: mistakes.slice(),
            grade,
            complete: answered >= total,
            summary: `${TRAINING_SCENARIOS[currentScenario].title}: ${correct}/${total} correct, ${mistakeCount} mistake(s), score ${score} (${grade}).`,
        };
    }

    start(scenario);
    return {
        start, submit, finish,
        getScenario: () => currentScenario,
        getTraffic: () => traffic.map(ac => ({ ...ac })),
        getResults: () => new Map(results),
        getScore: () => score,
    };
}

let training = null;
let trainingRoot = null;

function renderTraining(root) {
    if (!root || !training) return;
    trainingRoot = root;
    const snapped = training.finish();
    const traffic = training.getTraffic();
    const results = training.getResults();
    const scenarioButtons = TRAINING_SCENARIOS.map((s, i) =>
        `<button type="button" data-training-scenario="${i}" class="${i === training.getScenario() ? 'is-on' : ''}">${s.title}</button>`).join('');
    const rows = traffic.map(ac => {
        const done = results.get(ac.callsign);
        const actions = TRAINING_ACTIONS.map(act =>
            `<button type="button" data-training-action="${act}" data-callsign="${ac.callsign}"${done ? ' disabled' : ''}>${act.toUpperCase()}</button>`).join('');
        return `<div class="training-aircraft${done ? (done.correct ? ' is-correct' : ' is-wrong') : ''}">
            <div class="training-aircraft-head">
                <strong>${ac.callsign}</strong><span>${ac.type} · ${ac.phase.toUpperCase()} · ${ac.altitude} ft · ${ac.speed} kt</span>
            </div>
            <div class="training-aircraft-hint">${ac.instruction}</div>
            <div class="training-actions">${actions}</div>
            ${done ? `<div class="training-result">${done.correct ? 'CORRECT (+10)' : 'MISTAKE (-5)'}</div>` : ''}
        </div>`;
    }).join('');
    const mistakesHtml = snapped.mistakeList.length
        ? snapped.mistakeList.map(m => `<div class="training-mistake">${m.callsign}: ${m.reason} (${m.points})</div>`).join('')
        : '<div class="training-empty">No mistakes yet.</div>';
    root.innerHTML = `
        <div class="training-scenarios">${scenarioButtons}</div>
        <div class="training-scoreline"><strong>SCORE: ${snapped.score}</strong><span>${snapped.correct}/${snapped.total} correct · ${snapped.mistakes} mistake(s) · grade ${snapped.grade}</span></div>
        <div class="training-list">${rows}</div>
        <div class="training-mistakes"><div class="training-section-title">MISTAKES</div>${mistakesHtml}</div>
        <div class="training-summary">${snapped.complete ? snapped.summary : 'Answer each aircraft with the correct action.'}</div>`;
    root.querySelectorAll('[data-training-scenario]').forEach(button => {
        button.addEventListener('click', () => {
            training.start(Number(button.dataset.trainingScenario));
            renderTraining(root);
        });
    });
    root.querySelectorAll('[data-training-action]').forEach(button => {
        button.addEventListener('click', () => {
            training.submit(button.dataset.callsign, button.dataset.trainingAction);
            renderTraining(root);
        });
    });
}

/** Adds the TRAINING MODE button and panel. */
export function initTrainingModeModule(opts = {}) {
    training = opts.session || createTrainingSession({ scenario: opts.scenario || 0 });
    if (typeof document === 'undefined') return training;
    const topBar = document.getElementById('top-bar');
    let button = document.getElementById('training-mode-button');
    if (!button && topBar) {
        button = document.createElement('button');
        button.id = 'training-mode-button';
        button.type = 'button';
        button.className = 'training-mode-button';
        button.textContent = 'TRAINING MODE';
        topBar.appendChild(button);
    }
    let overlay = document.getElementById('training-mode-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'training-mode-overlay';
        overlay.className = 'training-mode-overlay';
        overlay.innerHTML = `
            <div class="training-mode-panel" role="dialog" aria-label="Training mode">
                <div class="training-mode-head">
                    <span>TRAINING MODE - ARTIFICIAL TRAFFIC</span>
                    <button type="button" class="training-mode-close" aria-label="Close training mode">×</button>
                </div>
                <div class="training-mode-body"></div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => { if (event.target === overlay) overlay.classList.remove('show'); });
        overlay.querySelector('.training-mode-close').addEventListener('click', () => overlay.classList.remove('show'));
    }
    function open() {
        renderTraining(overlay.querySelector('.training-mode-body'));
        overlay.classList.add('show');
    }
    if (button) button.addEventListener('click', open);
    return { session: training, open };
}
