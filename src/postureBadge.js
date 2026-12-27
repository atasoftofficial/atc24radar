import { stationPosture, atisState, formatFrequency } from './topbar.js?v=804894396';

const POSITION_TITLES = { CTR: 'CTR', TWR: 'Tower', GND: 'Ground' };

export function postureBadgeModel(station, controllers, frequencies, atisEntry, currentAtisCode) {
    const code = String(station || '').trim().toUpperCase();
    const freq = frequencies && typeof frequencies === 'object' ? frequencies : {};
    const posture = stationPosture(code, controllers, freq);

    let entry = atisEntry && typeof atisEntry === 'object' ? atisEntry : null;
    if (entry && entry.airport && String(entry.airport).toUpperCase() !== code) entry = null;
    if (!entry && currentAtisCode) entry = { airport: code, letter: currentAtisCode, content: '' };
    const atis = atisState(entry);
    const letter = /^[A-Z]$/.test(atis.letter) ? atis.letter : '';
    const safeAtis = { letter, editor: atis.editor, text: atis.text };

    const slots = posture.map((p) => ({
        key: p.key,
        letter: p.letter,
        tone: p.tone,
        online: p.online,
    }));
    slots.push({ key: 'ATIS', letter: safeAtis.letter || '–', tone: 'atis', online: !!safeAtis.letter });

    const headText = `${code} · POSITION STATUS`;
    const lines = posture.map((p) => ({
        key: p.key,
        text: `${p.label} · ${p.online ? p.holders.join(', ') : 'OFFLINE'}${p.frequency ? ' · ' + formatFrequency(p.frequency) + ' MHz' : ''}`,
        off: !p.online,
    }));
    if (safeAtis.letter) {
        lines.push({
            key: 'ATIS',
            text: `ATIS ${safeAtis.letter}${safeAtis.editor ? ' · ' + safeAtis.editor : ''}`,
            off: false,
        });
        const first = String(safeAtis.text || '').split('\n').map((line) => line.trim()).filter(Boolean)[0] || '';
        if (first) lines.push({ key: 'ATIS_TEXT', text: first.slice(0, 46), off: false });
    } else {
        lines.push({ key: 'ATIS', text: 'ATIS · unavailable', off: true });
    }

    const slotInfo = {};
    for (const p of posture) {
        const title = POSITION_TITLES[p.key] || p.label;
        const who = p.online ? p.holders.join(', ') : 'OFFLINE';
        slotInfo[p.key] = {
            key: p.key,
            label: title,
            title: `${title} · ${who}`,
            head: `${code} · ${title}`,
            lines: [
                { key: p.key, text: `${title} · ${who}`, off: !p.online },
                { key: 'STATION', text: `${p.key} ${code}${p.frequency ? ' · ' + formatFrequency(p.frequency) + ' MHz' : ' · no frequency'}`, off: false },
            ],
            read: false,
        };
    }
    const atisFirst = String(safeAtis.text || '').split('\n').map((line) => line.trim()).filter(Boolean)[0] || '';
    slotInfo.ATIS = {
        key: 'ATIS',
        label: safeAtis.letter ? `ATIS information ${safeAtis.letter}` : 'ATIS information unavailable',
        title: safeAtis.letter ? `ATIS information ${safeAtis.letter}` : 'ATIS information unavailable',
        head: `${code} · ATIS`,
        lines: [
            { key: 'ATIS', text: safeAtis.letter ? `ATIS information ${safeAtis.letter}` : 'ATIS information unavailable', off: !safeAtis.letter },
            ...(safeAtis.letter && safeAtis.editor ? [{ key: 'EDITOR', text: `Published by ${safeAtis.editor}`, off: false }] : []),
            ...(safeAtis.letter && atisFirst ? [{ key: 'ATIS_TEXT', text: atisFirst.slice(0, 46), off: false }] : []),
        ],
        read: !!safeAtis.letter,
    };

    const ariaLabel = `${code} positions: `
        + posture.map((p) => `${p.label} ${p.online ? p.holders.join(', ') : 'offline'}`).join('; ')
        + `; ATIS ${safeAtis.letter || 'unavailable'}`;

    return { station: code, posture, atis: safeAtis, slots, headText, lines, ariaLabel, slotInfo };
}

let mapPostureHoverOpen = false;

export function renderMapPostureBadge(layer, NS, u, ctx = {}) {
    const doc = ctx.document || (typeof document !== 'undefined' ? document : null);
    const field = ctx.field;
    const model = ctx.model;
    if (!doc || !layer || !field || !model) return;
    const station = model.station;
    const openOverview = typeof ctx.openOverview === 'function' ? ctx.openOverview : () => {};
    const slots = model.slots;

    const cellW = 24 * u, cellH = 22 * u, boxGap = 4 * u;
    const boxR = 4.5 * u;
    const blockW = slots.length * cellW + (slots.length - 1) * boxGap;
    const blockH = cellH;
    const towerR = 10.5 * u, towerCy = towerR, towerGap = 4 * u;
    const blockTop = towerR * 2 + towerGap;
    const totalH = blockTop + blockH;
    const x0 = field.x - blockW / 2;
    const y0 = field.y - 24 * u - totalH;
    const cx0 = blockW / 2;
    const glyphSize = 11.5 * u;
    const letterSize = 12.5 * u;

    const g = doc.createElementNS(NS, 'g');
    g.classList.add('map-posture-badge');
    g.classList.add('mp-separate');
    if (mapPostureHoverOpen) g.classList.add('is-open');
    g.setAttribute('transform', `translate(${x0.toFixed(2)}, ${y0.toFixed(2)})`);
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', model.ariaLabel);

    const tower = doc.createElementNS(NS, 'g');
    tower.classList.add('mp-tower');
    const pin = doc.createElementNS(NS, 'circle');
    pin.classList.add('mp-tower-pin');
    pin.setAttribute('cx', cx0.toFixed(2)); pin.setAttribute('cy', towerCy.toFixed(2));
    pin.setAttribute('r', towerR.toFixed(2));
    tower.appendChild(pin);
    const glyph = doc.createElementNS(NS, 'text');
    glyph.classList.add('mp-tower-glyph');
    glyph.setAttribute('x', cx0.toFixed(2));
    glyph.setAttribute('y', (towerCy + glyphSize * 0.36).toFixed(2));
    glyph.setAttribute('text-anchor', 'middle');
    glyph.setAttribute('font-size', glyphSize.toFixed(2));
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = '\u{1F5FC}';
    tower.appendChild(glyph);
    const stem = doc.createElementNS(NS, 'line');
    stem.classList.add('mp-tower-stem');
    stem.setAttribute('x1', cx0.toFixed(2)); stem.setAttribute('x2', cx0.toFixed(2));
    stem.setAttribute('y1', (towerCy + towerR).toFixed(2));
    stem.setAttribute('y2', (blockTop - 0.5 * u).toFixed(2));
    tower.appendChild(stem);
    g.appendChild(tower);

    const lineH = 15 * u, popPad = 9 * u;
    const maxInfoLines = Math.max(4, ...Object.values(model.slotInfo || {}).map((info) => info.lines.length));
    const popH = (maxInfoLines + 1) * lineH + popPad * 2 + 22 * u;
    const popTop = blockTop + blockH + 12 * u;
    let popW = 200 * u;
    let popHead = null;
    const popLines = [];
    let readGroup = null;

    const pop = doc.createElementNS(NS, 'g');
    pop.classList.add('map-posture-pop');
    const popBg = doc.createElementNS(NS, 'rect');
    popBg.classList.add('mpp-bg');
    popBg.setAttribute('x', 0);
    popBg.setAttribute('y', popTop.toFixed(2));
    popBg.setAttribute('height', popH.toFixed(2));
    popBg.setAttribute('rx', (4 * u).toFixed(2));
    pop.appendChild(popBg);

    const layoutPop = (headText, lines, showRead) => {
        const maxChars = Math.max(String(headText || '').length + 2, ...lines.map((line) => String(line.text || '').length + 1), showRead ? 12 : 0);
        popW = Math.min(360 * u, Math.max(196 * u, (maxChars * 5.9 + 20) * u));
        popBg.setAttribute('width', popW.toFixed(2));
        popHead.textContent = headText;
        for (let i = 0; i < popLines.length; i++) {
            const line = lines[i];
            if (!line) {
                popLines[i].setAttribute('display', 'none');
                continue;
            }
            popLines[i].removeAttribute('display');
            popLines[i].textContent = line.text;
            popLines[i].classList.toggle('is-off', !!line.off);
            popLines[i].classList.remove('is-link');
        }
        if (readGroup) readGroup.setAttribute('display', showRead ? 'inline' : 'none');
    };

    popHead = doc.createElementNS(NS, 'text');
    popHead.classList.add('mpp-head');
    popHead.setAttribute('x', popPad.toFixed(2));
    popHead.setAttribute('y', (popTop + popPad + 10 * u).toFixed(2));
    popHead.setAttribute('font-size', (9.5 * u).toFixed(2));
    pop.appendChild(popHead);

    for (let i = 0; i < maxInfoLines; i++) {
        const t = doc.createElementNS(NS, 'text');
        t.classList.add('mpp-line');
        t.setAttribute('x', popPad.toFixed(2));
        t.setAttribute('y', (popTop + popPad + (i + 2) * lineH).toFixed(2));
        t.setAttribute('font-size', (10 * u).toFixed(2));
        pop.appendChild(t);
        popLines.push(t);
    }

    readGroup = doc.createElementNS(NS, 'g');
    readGroup.classList.add('mp-read-atis');
    readGroup.setAttribute('role', 'button');
    readGroup.setAttribute('tabindex', '0');
    readGroup.setAttribute('aria-label', 'Read ATIS aloud');
    const readRect = doc.createElementNS(NS, 'rect');
    readRect.setAttribute('x', popPad.toFixed(2));
    readRect.setAttribute('y', (popTop + popH - popPad - 18 * u).toFixed(2));
    readRect.setAttribute('width', (84 * u).toFixed(2));
    readRect.setAttribute('height', (18 * u).toFixed(2));
    readRect.setAttribute('rx', (3 * u).toFixed(2));
    readGroup.appendChild(readRect);
    const readText = doc.createElementNS(NS, 'text');
    readText.setAttribute('x', (popPad + 42 * u).toFixed(2));
    readText.setAttribute('y', (popTop + popH - popPad - 18 * u + 12.2 * u).toFixed(2));
    readText.setAttribute('text-anchor', 'middle');
    readText.setAttribute('font-size', (8.6 * u).toFixed(2));
    readText.textContent = 'READ ATIS';
    readGroup.appendChild(readText);
    const readAtis = (e) => {
        if (e) { e.stopPropagation(); if (typeof e.preventDefault === 'function') e.preventDefault(); }
        const letter = model.atis && model.atis.letter ? model.atis.letter : '';
        const text = model.atis && model.atis.text ? String(model.atis.text) : '';
        try {
            window.dispatchEvent(new CustomEvent('atasoft:read-atis', {
                detail: { station, letter, text, editor: (model.atis && model.atis.editor) || '' },
            }));
        } catch (_) { /* speech is optional */ }
    };
    readGroup.addEventListener('click', readAtis);
    readGroup.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') readAtis(e);
    });
    pop.appendChild(readGroup);

    layoutPop(model.headText, model.lines, false);
    g.appendChild(pop);

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const info = model.slotInfo && model.slotInfo[slot.key] ? model.slotInfo[slot.key] : null;
        const box = doc.createElementNS(NS, 'g');
        box.classList.add('mp-box');
        box.dataset.key = slot.key;
        const sx = i * (cellW + boxGap);
        const bg = doc.createElementNS(NS, 'rect');
        bg.classList.add('mp-seg', `mp-${slot.tone}`);
        if (slot.online) bg.classList.add('is-on');
        bg.dataset.key = slot.key;
        bg.setAttribute('x', sx.toFixed(2));
        bg.setAttribute('y', blockTop.toFixed(2));
        bg.setAttribute('width', cellW.toFixed(2));
        bg.setAttribute('height', blockH.toFixed(2));
        bg.setAttribute('rx', boxR.toFixed(2));
        box.appendChild(bg);
        if (info) {
            const tip = doc.createElementNS(NS, 'title');
            tip.textContent = info.title;
            box.appendChild(tip);
        }
        const t = doc.createElementNS(NS, 'text');
        t.classList.add('mp-letter');
        if (slot.online) t.classList.add('is-on');
        t.dataset.key = slot.key;
        t.setAttribute('x', (sx + cellW / 2).toFixed(2));
        t.setAttribute('y', (blockTop + blockH / 2 + letterSize * 0.36).toFixed(2));
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('font-size', letterSize.toFixed(2));
        t.style.fontSize = `${letterSize.toFixed(2)}px`;
        t.textContent = slot.letter;
        box.appendChild(t);
        if (info) {
            box.addEventListener('mouseenter', () => {
                layoutPop(info.head, info.lines, !!info.read && !!(model.slotInfo && model.slotInfo.ATIS && model.slotInfo.ATIS.read));
                g.classList.add('is-open');
            });
        }
        g.appendChild(box);
    }

    let closeTimer = 0;
    const open = () => { clearTimeout(closeTimer); mapPostureHoverOpen = true; g.classList.add('is-open'); };
    const close = () => { mapPostureHoverOpen = false; g.classList.remove('is-open'); layoutPop(model.headText, model.lines, false); };
    g.addEventListener('mouseenter', open);
    g.addEventListener('mouseleave', () => { closeTimer = setTimeout(close, 140); });
    pop.addEventListener('mouseenter', open);
    pop.addEventListener('mouseleave', () => { closeTimer = setTimeout(close, 140); });
    g.addEventListener('focus', open);
    g.addEventListener('blur', () => { closeTimer = setTimeout(close, 120); });
    g.addEventListener('click', (e) => { e.stopPropagation(); openOverview(station); });
    g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openOverview(station); }
    });
    layer.appendChild(g);
}
