import {
    answerTraining,
    trainingFromReplay,
    trainingScore,
} from '../training.js?v=444292522';
import { esc, fmtOffset } from './uiShared.js?v=444292522';

function currentScenario(api) {
    const replay = api.state.lastReplay;
    return replay && Array.isArray(replay.points) && replay.points.length >= 2
        ? trainingFromReplay(replay, replay.points)
        : null;
}

function quizMarkup(question, activeStep, answers) {
    const chosen = answers[activeStep];
    const answered = chosen !== undefined && chosen !== null;
    const options = question.options.map((option, index) => {
        const isCorrect = index === question.correct;
        const isChosen = answered && Number(chosen) === index;
        const tone = answered && isCorrect ? 'is-correct' : (isChosen && !isCorrect ? 'is-wrong' : '');
        return `<button class="v101-btn v101-option ${tone}" data-v101="training-answer" data-option="${index}" ${answered ? 'disabled' : ''}>${String.fromCharCode(65 + index)}. ${esc(option)}</button>`;
    }).join('');
    const verdict = answered
        ? `<div class="v101-row ${Number(chosen) === question.correct ? 'v101-ok' : 'v101-danger'}"><b>${Number(chosen) === question.correct ? 'CORRECT' : 'INCORRECT'}</b>${Number(chosen) === question.correct ? '' : ` · CORRECT ANSWER: ${String.fromCharCode(65 + question.correct)}`}</div>`
        : '';
    return `<div class="v101-quiz" data-quiz>
<div class="v101-row v101-muted">QUESTION ${activeStep + 1} OF ${question.total || 0}</div>
<div class="v101-row"><b>${esc(question.prompt)}</b></div>
${options}${verdict}
</div>`;
}

function resultMarkup(scenario, answers) {
    return scenario.questions.map((question, index) => {
        const chosen = answers[index];
        const answered = chosen !== undefined && chosen !== null;
        const ok = answered && Number(chosen) === question.correct;
        const given = answered ? question.options[Number(chosen)] : 'NO ANSWER';
        const right = String.fromCharCode(65 + question.correct);
        return `<div class="v101-row ${ok ? 'v101-ok' : 'v101-danger'}">Q${index + 1} ${ok ? 'CORRECT' : 'INCORRECT'} · ${esc(given)}${ok ? '' : ` · ANSWER ${right}. ${esc(question.options[question.correct])}`}</div>`;
    }).join('');
}

export function renderTraining(api) {
    const state = api.state;
    const replay = state.lastReplay;
    const scenario = replay ? trainingFromReplay(replay, replay.points || []) : null;
    if (!scenario) {
        return '<div class="v101-card"><div class="v101-gold v101-row"><b>TRAINING FROM REPLAY</b></div><div class="v101-row">LOAD A REPLAY FLIGHT FIRST; THE RECORDING BECOMES AN INTERACTIVE TRAINING SCENARIO WITH FOUR SCORED QUESTIONS.</div></div>';
    }
    const run = state.trainingRun || {};
    const answers = Array.isArray(run.answers) ? run.answers : [];
    const score = trainingScore(scenario, answers);
    const activeStep = Math.min(run.step || 0, scenario.steps.length - 1);
    const samples = scenario.traffic || [];
    const stepFraction = run.active ? (Number(scenario.steps[activeStep].at) || 0) : 0;
    const sample = run.active && samples.length ? samples[Math.min(samples.length - 1, Math.floor(stepFraction * samples.length))] : null;
    const sampleRow = sample
        ? `<div class="v101-row v101-cyan">STEP TRAFFIC ${esc(sample.callsign)} · ${sample.altitude} FT · ${sample.speed} KT · HDG ${String(sample.heading).padStart(3, '0')} · ${sample.ground ? 'GROUND' : 'AIRBORNE'}</div>`
        : '';
    const steps = scenario.steps.map((step, index) => {
        const marker = run.active && index < run.step ? '✓ ' : run.active && index === activeStep && !run.completed ? '▶ ' : '';
        const tone = run.active && index === activeStep && !run.completed ? 'v101-gold' : (run.active && index < run.step ? 'v101-ok' : '');
        return `<div class="v101-row ${tone}">${marker}${index + 1}. ${esc(step.instruction)}</div>`;
    }).join('');
    const detachedNote = run.attached === false
        ? '<div class="v101-row v101-warn">REPLAY TIMELINE NOT OPEN · OPEN THIS FLIGHT IN REPLAY TO SEEK THE RECORDING</div>'
        : '';
    const questions = scenario.questions || [];
    const answerLocked = answers[activeStep] === undefined || answers[activeStep] === null;
    let progress;
    if (run.active && run.completed) {
        progress = `<div class="v101-row v101-ok"><b>SCENARIO COMPLETE · ${scenario.steps.length}/${scenario.steps.length} STEPS</b></div>
<div class="v101-row v101-gold"><b>QUIZ SCORE ${score.correct}/${score.total} · ${score.percent}%</b></div>
${resultMarkup(scenario, answers)}${detachedNote}
<button class="v101-btn primary" data-v101="training-restart">RESTART</button>`;
    } else if (run.active) {
        const question = questions[activeStep];
        const questionOptions = question ? { ...question, total: questions.length } : null;
        progress = `<div class="v101-row v101-cyan"><b>STEP ${run.step + 1} OF ${scenario.steps.length}</b></div>
${detachedNote}
<div class="v101-row v101-muted">CHECKPOINT QUESTION</div>
${questionOptions ? quizMarkup(questionOptions, activeStep, answers) : ''}
<div class="v101-row"><button class="v101-btn primary" data-v101="training-next" ${answerLocked ? 'disabled' : ''}>COMPLETE STEP</button> <button class="v101-btn" data-v101="training-restart">RESTART</button></div>`;
    } else {
        progress = `<div class="v101-row"><button class="v101-btn primary" data-v101="training-start">START TRAINING</button></div>
<div class="v101-row v101-muted">FOUR QUESTIONS · ANSWERS LOCK ONCE CHOSEN · SCORE SHOWN AT THE END</div>`;
    }
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>${esc(scenario.title)}</b></div>
<div class="v101-row v101-dim">DURATION ${fmtOffset(scenario.durationSec)} · ${scenario.traffic.length} TRAFFIC SAMPLE(S) · ${scenario.events.length} EVENT(S)</div>
${sampleRow}
<div class="v101-row v101-muted">SCENARIO STEPS</div>${steps}
<div class="v101-row v101-cyan">EVENTS ${esc(scenario.events.join(' · ') || 'NONE')}</div>
${progress}
</div>`;
}

export function handleTraining(api, action, target) {
    const state = api.state;
    const scenario = currentScenario(api);
    if (!scenario) return false;
    if (action === 'training-start') {
        const attached = api.seekReplayTo(0);
        state.trainingRun = { active: true, step: 0, completed: false, attached, answers: [] };
    } else if (action === 'training-answer') {
        const run = state.trainingRun || {};
        if (!run.active || run.completed) return false;
        const option = Number(target.getAttribute('data-option'));
        if (!Number.isFinite(option)) return false;
        state.trainingRun = answerTraining(run, scenario, option);
    } else if (action === 'training-next') {
        const run = state.trainingRun || {};
        const total = scenario.steps.length;
        if (!run.active || run.completed || total <= 0) return false;
        const step = Math.min(run.step || 0, total - 1);
        const answers = Array.isArray(run.answers) ? run.answers : [];
        if (answers[step] === undefined || answers[step] === null) return false;
        const next = (run.step || 0) + 1;
        const completed = next >= total;
        const stepIndex = Math.min(Math.max(next, 0), total - 1);
        const attached = api.seekReplayTo(Number(scenario.steps[stepIndex].at) || 0);
        state.trainingRun = { ...run, active: true, step: Math.min(total, next), completed, attached, answers };
    } else if (action === 'training-restart') {
        const attached = api.seekReplayTo(0);
        state.trainingRun = { active: false, step: 0, completed: false, attached, answers: [] };
    } else {
        return false;
    }
    return true;
}
