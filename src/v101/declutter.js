export const DECLUTTER_KEY = 'atasoft_v101_declutter';

export function declutterState({ rangeNm = 20, trafficCount = 0 } = {}) {
    const range = Math.max(1, Number(rangeNm) || 20);
    const count = Math.max(0, Number(trafficCount) || 0);
    if (count >= 30 || range >= 150) {
        return { level: 'minimal', showType: false, showSpeed: false, showAltitude: true, hideTags: true };
    }
    if (count >= 12 || range >= 60) {
        return { level: 'compact', showType: false, showSpeed: false, showAltitude: true, hideTags: false };
    }
    return { level: 'full', showType: true, showSpeed: true, showAltitude: true, hideTags: false };
}

export function declutterTagLines(row, selected, state) {
    const tags = [];
    const callsign = String((row && row.callsign) || '').toUpperCase();
    if (!callsign) return tags;
    tags.push(callsign);
    if (selected) {
        if (row.altitude !== undefined) tags.push(String(row.altitude));
        if (Number(row.speed) > 0) tags.push(String(row.speed));
        if (row.type) tags.push(String(row.type));
        return tags;
    }
    if (!state || state.level === 'full') {
        if (row.altitude !== undefined) tags.push(String(row.altitude));
        if (row.speed !== undefined && Number(row.speed) > 0) tags.push(String(row.speed));
        if (row.type) tags.push(String(row.type));
        return tags;
    }
    if (state.hideTags) return [];
    if (state.showAltitude && row.altitude !== undefined) tags.push(String(row.altitude));
    if (state.showSpeed && Number(row.speed) > 0) tags.push(String(row.speed));
    if (state.showType && row.type) tags.push(String(row.type));
    return tags;
}
