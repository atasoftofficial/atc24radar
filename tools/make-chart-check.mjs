// ATASOFT: write public/ipph-chart-check.html - one look at the ground chart
// with the app's own runway lines on top of it.
//
//   node tools/ipph-chart-fit.mjs      # measures the chart + the app's lines
//   node tools/make-chart-check.mjs    # writes the page
//
// The chart stays exactly as published (rigid). The app's runway lines - and so
// the approach charts' drawn runways - were moved onto the chart's pavement by
// tools/fit-approach-runways.mjs, which is what this page is for: it draws the
// chart, the app's runway lines, the app's thresholds, and marks any pavement
// end that does not sit on its threshold. The table also shows what the app's
// lines were before (read from the backup the fit tool keeps), so the change is
// visible.
//
// The page loads the chart and the JSON over HTTP, so it needs the dev server
// (php -S 127.0.0.1:8080) and lives under public/ for that reason.
import fs from 'node:fs';

const FIT = '.chart-src/ipph-fit.json';
const OUT = 'public/ipph-chart-check.html';
const BEFORE = '.chart-src/prev/RunwayThresholds.before-approachfit.js';
const fit = JSON.parse(fs.readFileSync(FIT, 'utf8'));

// what the app's runway lines used to be, if the backup is still around
const before = {};
if (fs.existsSync(BEFORE)) {
    for (const m of fs.readFileSync(BEFORE, 'utf8')
        .matchAll(new RegExp(`"${fit.icao}-([0-9]{1,2}[LCR]?)":\\s*\\{\\s*x:\\s*(-?[\\d.]+),\\s*y:\\s*(-?[\\d.]+)`, 'g'))) {
        before[m[1]] = { x: +m[2], y: +m[3] };
    }
}

// view window: the field, with margin
let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
for (const r of fit.runways) {
    for (const t of Object.values(r.thresholds)) {
        minX = Math.min(minX, t.x); maxX = Math.max(maxX, t.x);
        minY = Math.min(minY, t.y); maxY = Math.max(maxY, t.y);
    }
}
const pad = 14;
const win = { x: minX - pad, y: minY - pad, w: (maxX - minX) + 2 * pad, h: (maxY - minY) + 2 * pad };

const rows = fit.runways.map(r => {
    const [a, b] = r.pair.split('/');
    const err = (e, want) => Math.max(Math.abs(e.along - want), Math.abs(e.across));
    const worst = Math.max(err(r.ends[a], 0), err(r.ends[b], r.appLengthFt));
    let oldLen = null;
    if (before[a] && before[b]) {
        oldLen = Math.hypot(before[b].x - before[a].x, before[b].y - before[a].y) * fit.ft;
    }
    return { pair: r.pair, appFt: r.appLengthFt, drawnFt: r.drawnLengthFt, worst, oldLen, before: before[a] ? { [a]: before[a], [b]: before[b] } : null };
});

const script = [
    "const NS='http://www.w3.org/2000/svg';",
    'const FIT=' + JSON.stringify(fit) + ';',
    'const WIN=' + JSON.stringify(win) + ';',
    'const BEFORE=' + JSON.stringify(before) + ';',
    "const PINK='#ff2f92', YEL='#ffd21e', GREEN='#39ff88', RED='#ff5d5d';",
    'function el(tag,attrs){const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);return e;}',
    // the same layer treatment main.js gives the ground panel. The label is read
    // off the attribute, not with a g[inkscape:label] selector: that escaped
    // selector does not match a chart parsed as strict XML (see main.js).
    'function styleChart(host){',
    " for(const g of host.querySelectorAll('g')){",
    "  const label=(g.getAttribute('inkscape:label')||'').toLowerCase();",
    '  if(!label) continue;',
    "  const shapes=g.querySelectorAll('path,rect,circle,polygon,polyline,ellipse');",
    "  if(label==='taxiway lines') shapes.forEach(e=>{e.removeAttribute('style');e.setAttribute('fill','none');e.setAttribute('stroke',PINK);e.setAttribute('stroke-width','0.03');});",
    "  else if(label==='taxiways / ramps') shapes.forEach(e=>{e.removeAttribute('style');e.setAttribute('fill','#3d2540');});",
    "  else if(label==='runways / buildings') shapes.forEach(e=>{e.removeAttribute('style');e.setAttribute('fill','#1b2231');e.setAttribute('stroke','none');});",
    ' }',
    '}',
    "fetch('/public/assets/maps/'+FIT.icao+'/GROUND.svg').then(r=>r.text()).then(txt=>{",
    " const svg=document.getElementById('chart');",
    " svg.setAttribute('viewBox',[WIN.x,WIN.y,WIN.w,WIN.h].join(' '));",
    " const doc=new DOMParser().parseFromString(txt,'image/svg+xml');",
    " const inner=doc.querySelector('g[id$=\"-ground-chart\"]');",
    " const root=el('g',{transform:'translate('+FIT.chartOffsets.x+','+FIT.chartOffsets.y+')'});",
    ' root.appendChild(document.importNode(inner,true));',
    ' svg.appendChild(root);',
    ' styleChart(root);',
    ' for(const r of FIT.runways){',
    "  const a=r.pair.split('/')[0], b=r.pair.split('/')[1];",
    '  const A=r.thresholds[a], B=r.thresholds[b];',
    '  const L=Math.hypot(B.x-A.x,B.y-A.y), ux=(B.x-A.x)/L, uy=(B.y-A.y)/L;',
    "  svg.appendChild(el('line',{x1:A.x,y1:A.y,x2:B.x,y2:B.y,stroke:YEL,'stroke-width':0.07,'stroke-linecap':'round'}));",
    "  for(const t of [A,B]) svg.appendChild(el('circle',{cx:t.x,cy:t.y,r:0.18,fill:'none',stroke:YEL,'stroke-width':0.05}));",
    '  if(BEFORE[a]&&BEFORE[b]){',
    "   svg.appendChild(el('line',{x1:BEFORE[a].x,y1:BEFORE[a].y,x2:BEFORE[b].x,y2:BEFORE[b].y,stroke:RED,'stroke-width':0.05,'stroke-dasharray':'0.3 0.2'}));",
    '  }',
    '  for(const end of [a,b]){',
    '   const e=r.ends[end], want=(end===a)?0:r.appLengthFt;',
    '   const alongE=e.along-want;',
    '   if(Math.abs(alongE)<20&&Math.abs(e.across)<20) continue;',
    '   const t=r.thresholds[end];',
    '   const px=t.x+ux*e.along/FIT.ft, py=t.y+uy*e.along/FIT.ft;',
    "   svg.appendChild(el('line',{x1:t.x,y1:t.y,x2:px,y2:py,stroke:GREEN,'stroke-width':0.06,'stroke-dasharray':'0.15 0.1'}));",
    "   const lbl=el('text',{x:px,y:py,'font-size':0.6,fill:GREEN});",
    "   lbl.textContent=end+': '+(alongE>0?'+':'')+Math.round(alongE)+' ft';",
    '   svg.appendChild(lbl);',
    '  }',
    ' }',
    '});',
].join('\n');

const table = rows.map(r => {
    const [a, b] = r.pair.split('/');
    const cls = r.worst > 40 ? 'bad' : 'good';
    const old = r.oldLen ? `${r.oldLen.toFixed(0)} ft` : '-';
    return `<tr><td>${r.pair}</td><td>${r.appFt.toFixed(0)} ft</td><td>${old}</td>`
        + `<td>${r.drawnFt.toFixed(0)} ft</td><td class="${cls}">worst ${r.worst.toFixed(1)} ft</td></tr>`;
}).join('\n');

const page = [
    '<!doctype html>',
    `<html><head><meta charset="utf-8"><title>${fit.icao} ground chart vs app runway lines</title>`,
    '<style>',
    ' html,body{margin:0;background:#0b0f17;color:#dfe7f5;font:13px/1.5 system-ui}',
    ' header{padding:10px 14px;border-bottom:1px solid #232c3d}',
    ' h1{margin:0 0 4px;font-size:15px}',
    ' svg{display:block;width:100%;height:74vh;background:#0b0f17;border-top:1px solid #232c3d}',
    ' table{border-collapse:collapse;margin:12px 14px;font-size:12px}',
    ' td,th{border:1px solid #232c3d;padding:3px 8px;text-align:left}',
    ' .bad{color:#ff8a8a} .good{color:#7ee787}',
    ' code{color:#ffb300}',
    ' figcaption{padding:0 14px 14px;color:#8fa0b8}',
    '</style></head><body>',
    '<header>',
    `<h1>${fit.icao} ground chart vs the app's own runway lines</h1>`,
    `<div>chart <code>${fit.chart}</code> &middot; rigid placement translate(${fit.placement.tx}, ${fit.placement.ty})`
        + ` scale(${fit.placement.scale}) rotate(${fit.placement.rot}) &middot; the app also adds ChartOffsets(${fit.chartOffsets.x}, ${fit.chartOffsets.y})</div>`,
    '<div><span style="color:#ffd21e">yellow solid</span> = the app\'s runway line now (and the approach charts\' drawn runway)'
        + ' &middot; <span style="color:#ff5d5d">red dashed</span> = where that line was before'
        + ' &middot; yellow circles = the app\'s thresholds &middot; green = a pavement end that is off its threshold</div>',
    '</header>',
    '<svg id="chart"></svg>',
    '<table><tr><th>runway</th><th>app line now</th><th>app line before</th><th>drawn pavement</th><th>pavement end error</th></tr>',
    table,
    '</table>',
    '<figcaption>Rule the page is built on: the published artwork is never redrawn to fix a placement - the drawing is the'
        + ' measurement, and the app\'s own runway line is what moves. 1 world unit = ' + fit.ft + ' ft.</figcaption>',
    `<script>${script}</script></body></html>`,
    '',
].join('\n');

fs.writeFileSync(OUT, page);
console.log(`wrote ${OUT} (${page.length} bytes) - view it on the dev server`);
console.log(rows.map(r => `${r.pair}: app line now ${r.appFt.toFixed(0)} ft, before ${r.oldLen ? r.oldLen.toFixed(0) : '-'} ft, pavement ${r.drawnFt.toFixed(0)} ft, worst end error ${r.worst.toFixed(1)} ft`).join('\n'));
