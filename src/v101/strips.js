import { normalizeTraffic } from './shared.js?v=444292522';

const STRIP_BAYS = ['DEP', 'TAXI', 'ARR'];

function stripBay(row, station) {
    const code = String(station || '').toUpperCase();
    if (row.ground) return 'TAXI';
    if (code && row.arr === code && row.altitude < 12000) return 'ARR';
    return 'DEP';
}

export function buildFlightStrips(input, station = '') {
    const board = { DEP: [], TAXI: [], ARR: [] };
    for (const row of normalizeTraffic(input)) {
        const bay = stripBay(row, station);
        board[bay].push({
            id: row.id || row.callsign,
            callsign: row.callsign,
            type: row.type,
            bay,
            emergency: row.emergency,
            altitude: row.altitude,
            dep: row.dep,
            arr: row.arr,
        });
    }
    for (const bay of STRIP_BAYS) {
        board[bay].sort((a, b) => Number(b.emergency) - Number(a.emergency) || a.callsign.localeCompare(b.callsign));
    }
    return board;
}

export function moveStrip(board, id, bay) {
    const next = { DEP: [], TAXI: [], ARR: [] };
    if (!board || typeof board !== 'object' || !STRIP_BAYS.includes(bay)) return next;
    let moved = null;
    for (const name of STRIP_BAYS) {
        for (const strip of Array.isArray(board[name]) ? board[name] : []) {
            if (!strip || typeof strip !== 'object') continue;
            if (String(strip.id) === String(id)) {
                moved = { ...strip, bay };
            } else if (STRIP_BAYS.includes(name)) {
                next[name].push({ ...strip, bay: name });
            }
        }
    }
    if (moved) next[bay].unshift(moved);
    return next;
}

export function serializeStrips(board) {
    const clean = { DEP: [], TAXI: [], ARR: [] };
    for (const bay of STRIP_BAYS) {
        for (const strip of (board && Array.isArray(board[bay]) ? board[bay] : [])) {
            if (!strip || !strip.id) continue;
            clean[bay].push(String(strip.id));
        }
    }
    return JSON.stringify(clean);
}

export function parseStripOrder(text) {
    try {
        const data = JSON.parse(String(text || ''));
        if (!data || typeof data !== 'object') return null;
        const order = {};
        for (const bay of STRIP_BAYS) {
            order[bay] = Array.isArray(data[bay]) ? data[bay].map(String) : [];
        }
        return order;
    } catch (_) {
        return null;
    }
}

export function applyStripOrder(board, order) {
    const next = { DEP: [], TAXI: [], ARR: [] };
    if (!board || typeof board !== 'object') return next;
    const used = new Set();
    if (order && typeof order === 'object') {
        for (const bay of STRIP_BAYS) {
            for (const id of Array.isArray(order[bay]) ? order[bay] : []) {
                const key = String(id);
                if (used.has(key)) continue;
                for (const from of STRIP_BAYS) {
                    const list = Array.isArray(board[from]) ? board[from] : [];
                    const hit = list.find((strip) => strip && String(strip.id) === key);
                    if (hit) {
                        used.add(key);
                        next[bay].push({ ...hit, bay });
                        break;
                    }
                }
            }
        }
    }
    for (const bay of STRIP_BAYS) {
        for (const strip of Array.isArray(board[bay]) ? board[bay] : []) {
            if (!strip) continue;
            const key = String(strip.id);
            if (used.has(key)) continue;
            used.add(key);
            next[bay].push({ ...strip, bay });
        }
    }
    return next;
}

export function parseStrips(text, input, station = '') {
    return applyStripOrder(buildFlightStrips(input, station), parseStripOrder(text));
}
