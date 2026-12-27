import { normHeading } from './shared.js?v=444292522';
import { replayTimelineEvents } from './events.js?v=444292522';

const FOCUS_OPTIONS = [
    'Emergency priority handling',
    'Go-around and re-sequencing',
    'Approach to landing sequence',
    'Vector and sequencing',
    'Ground movement and taxi',
];

function rotateQuestion(prompt, correctText, distractors, slot) {
    const list = [correctText];
    for (const item of distractors) {
        const value = String(item === undefined || item === null ? '' : item);
        if (value && !list.includes(value) && list.length < 3) list.push(value);
    }
    if (list.length < 2) list.push(correctText === 'NONE' ? 'NO EVENT' : 'NONE');
    const shift = ((slot % list.length) + list.length) % list.length;
    const options = list.slice(shift).concat(list.slice(0, shift));
    return { prompt, options, correct: options.indexOf(correctText) };
}

function buildTrainingQuestions(callsign, focus, traffic, events, lastAltitude) {
    const sampleNames = traffic.map((row) => row.callsign).filter((name) => name && name !== callsign);
    const q0 = rotateQuestion('Which callsign is the training flight?', callsign,
        [sampleNames[0], sampleNames[1], 'NO TRAFFIC'], 1);
    let q1;
    if (events.length) {
        const labels = [...new Set(events.map((event) => event.label))];
        q1 = rotateQuestion('Which event is first in the recording?', events[0].label,
            [...labels.slice(1), 'CONFLICT', 'NO EVENT'], 2);
    } else {
        q1 = rotateQuestion('How many traffic samples does the scenario carry?', String(traffic.length),
            [String(traffic.length + 1), String(traffic.length > 1 ? traffic.length - 1 : traffic.length + 2)], 2);
    }
    let q2;
    if (events.length > 1) {
        const labels = [...new Set(events.map((event) => event.label))];
        const lastLabel = events[events.length - 1].label;
        q2 = rotateQuestion('Which event is last in the recording?', lastLabel,
            [...labels.filter((label) => label !== lastLabel), 'LANDING', 'NO EVENT'], 0);
    } else {
        q2 = rotateQuestion('What is the last recorded altitude?', `${lastAltitude} FT`,
            [`${lastAltitude + 1000} FT`, `${Math.max(0, lastAltitude - 1000)} FT`], 0);
    }
    const q3 = rotateQuestion('What is the training focus?', focus,
        FOCUS_OPTIONS.filter((item) => item !== focus), 1);
    return [q0, q1, q2, q3];
}

export function trainingScore(scenario, answers) {
    const questions = scenario && Array.isArray(scenario.questions) ? scenario.questions : [];
    const given = Array.isArray(answers) ? answers : [];
    let correct = 0;
    for (let i = 0; i < questions.length; i += 1) {
        if (given[i] !== undefined && given[i] !== null && Number(given[i]) === Number(questions[i].correct)) correct += 1;
    }
    const total = questions.length;
    return { correct, total, percent: total ? Math.round((correct / total) * 100) : 0 };
}

export function answerTraining(run, scenario, optionIndex) {
    const base = run && typeof run === 'object' ? run : {};
    const total = scenario && Array.isArray(scenario.questions) ? scenario.questions.length : 0;
    const step = Math.max(0, Math.min(Math.max(0, total - 1), Number(base.step) || 0));
    const answers = Array.isArray(base.answers) ? base.answers.slice() : [];
    if (answers[step] === undefined) answers[step] = Number(optionIndex);
    return { ...base, answers };
}

export function trainingFromReplay(flight = {}, points = []) {
    const list = (Array.isArray(points) ? points : []).filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)));
    if (list.length < 2) return null;
    const first = list[0];
    const last = list[list.length - 1];
    const callsign = String(flight.callsign || flight.displayCallsign || 'TRAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'TRAIN';
    const events = replayTimelineEvents(list, flight.events || []);
    const kinds = new Set(events.map((event) => event.type));
    let focus = 'Vector and sequencing';
    if (kinds.has('emergency')) focus = 'Emergency priority handling';
    else if (kinds.has('go-around')) focus = 'Go-around and re-sequencing';
    else if (kinds.has('landing')) focus = 'Approach to landing sequence';
    else if (Number(first.ground) === 1 || Number(last.ground) === 1 || first.ground === true || last.ground === true) focus = 'Ground movement and taxi';
    const step = Math.max(1, Math.floor(list.length / 12));
    const traffic = [];
    for (let i = 0; i < list.length && traffic.length < 12; i += step) {
        const point = list[i];
        traffic.push({
            callsign: `${callsign}-${traffic.length + 1}`,
            x: Number(point.x) || 0,
            y: Number(point.y) || 0,
            altitude: Math.round(Number(point.alt) || 0),
            heading: normHeading(point.hdg),
            speed: Math.max(0, Math.round(Number(point.gs) || 0)),
            ground: Number(point.ground) === 1 || point.ground === true,
        });
    }
    const from = Number(first.ts) || 0;
    const to = Number(last.ts) || 0;
    const firstEvent = events[0] || null;
    const lastEvent = events.length > 1 ? events[events.length - 1] : null;
    const secondStep = firstEvent
        ? `Prepare for ${firstEvent.label} at +${Math.max(0, Math.round((Number(firstEvent.ts) - from) / 1000))} s and issue the correct instruction.`
        : `Monitor ${traffic.length} traffic sample(s) along the track and issue the next heading or altitude change.`;
    const thirdStep = lastEvent
        ? `Review the ${lastEvent.label} at +${Math.max(0, Math.round((Number(lastEvent.ts) - from) / 1000))} s and check separation with neighbouring traffic.`
        : 'Check separation with neighbouring traffic and resolve any conflict.';
    const steps = [
        { at: 0, instruction: `Identify ${callsign} and confirm position and altitude at +0 s.` },
        { at: 0.35, instruction: secondStep },
        { at: 0.7, instruction: thirdStep },
        { at: 1, instruction: focus },
    ];
    const questions = buildTrainingQuestions(callsign, focus, traffic, events, Math.round(Number(last.alt) || 0));
    return {
        callsign,
        title: `TRAINING ${callsign}: ${focus}`,
        focus,
        from,
        to,
        durationSec: Math.max(0, Math.round(to - from)),
        steps,
        questions,
        events: events.map((event) => event.label),
        traffic,
    };
}
