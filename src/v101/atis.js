function splitLines(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

export function atisDiff(previous, current) {
    const before = splitLines(previous);
    const after = splitLines(current);
    if (!before.length) {
        return { changed: false, added: 0, removed: 0, lines: after.map((text) => ({ kind: 'same', text })) };
    }
    const rows = before.length;
    const cols = after.length;
    const table = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
    for (let i = rows - 1; i >= 0; i -= 1) {
        for (let j = cols - 1; j >= 0; j -= 1) {
            table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }
    const lines = [];
    let added = 0;
    let removed = 0;
    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
        if (before[i] === after[j]) {
            lines.push({ kind: 'same', text: after[j] });
            i += 1;
            j += 1;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
            lines.push({ kind: 'removed', text: before[i] });
            removed += 1;
            i += 1;
        } else {
            lines.push({ kind: 'added', text: after[j] });
            added += 1;
            j += 1;
        }
    }
    while (i < rows) {
        lines.push({ kind: 'removed', text: before[i] });
        removed += 1;
        i += 1;
    }
    while (j < cols) {
        lines.push({ kind: 'added', text: after[j] });
        added += 1;
        j += 1;
    }
    return { changed: added + removed > 0, added, removed, lines };
}
