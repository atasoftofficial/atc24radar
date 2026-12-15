// ATASOFT 9.1.0 - bounded speech queue.
//
// The browser's speechSynthesis queue is unbounded. A busy scanner loop can
// put minutes of old readbacks in front of the one emergency the controller
// needs now. This queue keeps at most seven items:
//
//   * emergency = 3, traffic = 2, ordinary = 1;
//   * when full, the oldest LOWEST-priority item is dropped;
//   * a new low-priority item is dropped when every queued item outranks it.
//
// Pure functions; desktop/src/app.cpp mirrors the same rule.

export const SPEECH_QUEUE_LIMIT = 7;

export function speechPriority(kind) {
    if (kind === 'emergency') return 3;
    if (kind === 'traffic') return 2;
    return 1;
}

export function enqueueSpeech(queue, item, limit = SPEECH_QUEUE_LIMIT) {
    const entry = { ...item, priority: Number(item?.priority) || speechPriority(item?.kind) };
    if (!Number.isFinite(entry.priority) || entry.priority <= 0) entry.priority = 1;
    if (queue.length < limit) {
        queue.push(entry);
        return { accepted: true, dropped: null };
    }

    let victim = -1;
    for (let i = 0; i < queue.length; i++) {
        if (queue[i].priority < entry.priority) {
            victim = i;
            break;
        }
        if (victim < 0 || queue[i].priority < queue[victim].priority) victim = i;
    }

    // Every existing item outranks the new one. The new sentence is stale by
    // the time it could play; skip it. On an equal-priority full queue the
    // OLDEST item loses, so the newest sentence is always the one heard.
    if (queue[victim] && queue[victim].priority > entry.priority) {
        return { accepted: false, dropped: null };
    }

    const [dropped] = queue.splice(victim, 1);
    queue.push(entry);
    return { accepted: true, dropped: dropped || null };
}

export function shiftSpeech(queue) {
    return queue.length ? queue.shift() : null;
}

export function clearSpeech(queue) {
    queue.length = 0;
}
