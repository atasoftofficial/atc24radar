// ATASOFT ATC24 Radar 10.0.0 - Madde 6 checks:
//   1. Barthelemy airspace cleanup (two redundant boundary segments removed,
//      one straight segment between their remaining endpoints);
//   2. 31 GitHub approach charts (24Charts) registered and intact;
//   3. Christmas / New Year seasonal WebP + GIF assets for web and desktop.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function parsePath(d) {
    const tokens = String(d || '').match(/[a-zA-Z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) || [];
    let i = 0;
    let cmd = null;
    let x = 0;
    let y = 0;
    const points = [];
    const num = () => parseFloat(tokens[i++]);
    while (i < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
        const upper = String(cmd || '').toUpperCase();
        const relative = cmd !== upper;
        if (upper === 'M' || upper === 'L') {
            const nx = num();
            const ny = num();
            x = relative ? x + nx : nx;
            y = relative ? y + ny : ny;
            points.push([x, y]);
            if (upper === 'M') cmd = relative ? 'l' : 'L';
        } else if (upper === 'H') {
            const nx = num();
            x = relative ? x + nx : nx;
            points.push([x, y]);
        } else if (upper === 'V') {
            const ny = num();
            y = relative ? y + ny : ny;
            points.push([x, y]);
        } else {
            break;
        }
    }
    return points;
}

// ---------------------------------------------------------------------------
// 1. Barthelemy airspace cleanup
// ---------------------------------------------------------------------------
{
    const svg = read('public/assets/boundaries.svg');
    const match = svg.match(/<path\b[^>]*\bd="([^"]+)"[^>]*\bid="path59"/);
    ok(!!match, 'path59 (Barthelemy outer boundary) is missing from boundaries.svg');
    const d = match ? match[1] : '';
    // Old tail: ... (165,-51) -> (219,-3) -> (200.3418,68.643461) = two segments.
    // New tail: ... (165,-51) -> (200.3418,68.643461) = one straight segment.
    ok(!/\b54,48\b/.test(d) && !/-18\.6582,71\.643461/.test(d),
        'the two redundant Barthelemy segments are still in path59: ' + d);
    ok(/\b35\.3418,119\.643461\b/.test(d),
        'the straight replacement segment (165,-51 -> 200.3418,68.643461) is missing: ' + d);
    const points = parsePath(d);
    const last = points[points.length - 1];
    const prev = points[points.length - 2];
    ok(points.length === 6, `path59 should have 6 vertices, got ${points.length}: ${JSON.stringify(points)}`);
    ok(prev && Math.abs(prev[0] - 165) < 0.01 && Math.abs(prev[1] + 51) < 0.01,
        'the straight line no longer starts at the (165,-51) corner: ' + JSON.stringify(prev));
    ok(last && Math.abs(last[0] - 200.3418) < 0.01 && Math.abs(last[1] - 68.643461) < 0.01,
        'the straight line no longer ends at (200.3418,68.643461): ' + JSON.stringify(last));
    ok(!points.some(([px, py]) => Math.abs(px - 219) < 0.01 && Math.abs(py + 3) < 0.01),
        'the redundant (219,-3) corner is still present');

    // The merged Barthelemy + Skopelos airspace must still share one cell:
    // no drawn segment may cross the straight line between IBTH and ISKP.
    const layerStart = svg.indexOf('id="layer13"');
    const layer = layerStart >= 0 ? svg.slice(layerStart) : '';
    const segments = [];
    for (const tag of layer.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)) {
        const pts = parsePath(tag[1]);
        for (let i = 0; i + 1 < pts.length; i++) segments.push([pts[i], pts[i + 1]]);
    }
    const a = [53.03730392456055, -49.046810150146484]; // GroundOffsets IBTH
    const b = [252.87281799316406, 130.21929931640625]; // GroundOffsets ISKP
    let crossings = 0;
    for (const [[x1, y1], [x2, y2]] of segments) {
        const d1x = b[0] - a[0];
        const d1y = b[1] - a[1];
        const d2x = x2 - x1;
        const d2y = y2 - y1;
        const den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((x1 - a[0]) * d2y - (y1 - a[1]) * d2x) / den;
        const u = ((x1 - a[0]) * d1y - (y1 - a[1]) * d1x) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) crossings++;
    }
    ok(crossings === 0, `a drawn boundary still divides Barthelemy and Skopelos (${crossings} crossings)`);
    ok(!/SKOPELOS - 124\.200/i.test(svg), 'old Skopelos label is back in the chart');
}

// ---------------------------------------------------------------------------
// 2. 31 GitHub approach charts (24Charts)
// ---------------------------------------------------------------------------
{
    const manifestFile = 'public/assets/maps/github-approach-charts-manifest.json';
    ok(exists(manifestFile), 'github-approach-charts-manifest.json is missing');
    let manifest = null;
    try { manifest = JSON.parse(read(manifestFile)); } catch (_) { manifest = null; }
    ok(!!manifest && manifest.count === 31 && Array.isArray(manifest.files) && manifest.files.length === 31,
        'GitHub approach manifest must list 31 charts');
    const files = manifest && Array.isArray(manifest.files) ? manifest.files : [];
    ok(manifest && manifest.sourceRepo === 'https://github.com/ptfstools/24charts' &&
        /^[0-9a-f]{40}$/.test(manifest.upstreamCommit || ''),
        'GitHub approach manifest must pin the 24charts repository and commit');
    ok(manifest && manifest.airports.length === 12, 'GitHub approach charts should cover 12 airports');
    const bad = [];
    const badImages = [];
    for (const entry of files) {
        const rel = `public/assets/maps/${entry.icao}/${entry.file}`;
        if (!exists(rel)) { bad.push(rel + ' missing'); continue; }
        const body = read(rel);
        if (sha256(rel) !== entry.sha256) bad.push(rel + ' sha mismatch');
        if (!body.includes('<svg') || !body.includes('data:image/webp;base64,') ||
            !body.includes('24charts') || !body.includes('<title>')) badImages.push(rel);
        if (!/ GHA /.test(entry.file)) bad.push(rel + ' lacks GHA marker');
        if (entry.kind !== 'approach' || entry.source !== 'github-24charts') bad.push(rel + ' bad kind/source');
        if (!(entry.width >= 700 && entry.height >= 900)) bad.push(rel + ' unexpected dimensions');
    }
    ok(bad.length === 0, 'GitHub approach chart files are missing or corrupt: ' + bad.slice(0, 3).join(', '));
    ok(badImages.length === 0, 'GitHub approach SVG wrappers lack embedded WebP/credit/title: ' + badImages.slice(0, 3).join(', '));
    const original = JSON.parse(read('public/assets/maps/ptfs-charts-manifest.json'));
    ok(original.count === 63 && original.files.length === 63,
        'the 63 original ptfs-charts manifest entries must stay unchanged');
    const originalNames = new Set(original.files.map((entry) => `${entry.icao}/${entry.file}`));
    ok(files.every((entry) => !originalNames.has(`${entry.icao}/${entry.file}`)),
        'a GitHub approach chart collides with an original ptfs-charts plate');
    const controllers = read('api/controllers/Charts.php');
    ok(controllers.includes("'source' => str_contains(\$file, ' GHA ') ? 'github-24charts' : 'ptfs-charts'") &&
        controllers.includes('catalog-10.0') && !controllers.includes("'catalog-9.1'"),
        'Charts.php does not tag GitHub approach charts or bump the catalogue cache key');
}

// ---------------------------------------------------------------------------
// 3. Seasonal assets (web + desktop)
// ---------------------------------------------------------------------------
{
    const seasonalDir = 'public/assets/seasonal';
    const desktopDir = 'desktop/assets/seasonal';
    const stills = ['christmas-tower.webp', 'new-year-runway.webp'];
    const gifs = ['christmas-tower.gif', 'new-year-runway.gif'];
    for (const file of [...stills, ...gifs, 'seasonal.css', 'seasonal.js', 'manifest.json']) {
        ok(exists(`${seasonalDir}/${file}`), `seasonal asset missing: ${seasonalDir}/${file}`);
    }
    for (const file of stills) {
        const full = path.join(root, seasonalDir, file);
        if (!exists(`${seasonalDir}/${file}`)) continue;
        const buf = fs.readFileSync(full);
        ok(buf.length > 8000 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP',
            `seasonal WebP is not a WebP image: ${file}`);
        ok(exists(`${desktopDir}/${file}`) && sha256(`${seasonalDir}/${file}`) === sha256(`${desktopDir}/${file}`),
            `desktop copy of ${file} is missing or different`);
    }
    for (const file of gifs) {
        const full = path.join(root, seasonalDir, file);
        if (!exists(`${seasonalDir}/${file}`)) continue;
        const buf = fs.readFileSync(full);
        ok(buf.length > 50000 && /^GIF8[79]a/.test(buf.toString('ascii', 0, 6)),
            `seasonal GIF is not an animated GIF: ${file}`);
        ok(exists(`${desktopDir}/${file}`) && sha256(`${seasonalDir}/${file}`) === sha256(`${desktopDir}/${file}`),
            `desktop copy of ${file} is missing or different`);
    }
    ok(exists(`${desktopDir}/seasonal.json`), 'desktop/assets/seasonal/seasonal.json is missing');
    let manifest = null;
    try { manifest = JSON.parse(read(`${seasonalDir}/manifest.json`)); } catch (_) { manifest = null; }
    ok(!!manifest && manifest.seasons && manifest.seasons.christmas && manifest.seasons.newyear &&
        manifest.seasons.christmas.still === 'christmas-tower.webp' &&
        manifest.seasons.newyear.still === 'new-year-runway.webp',
        'seasonal manifest does not describe both seasons');
    const js = read(`${seasonalDir}/seasonal.js`);
    ok(js.includes("'christmas'") && js.includes("'newyear'") && js.includes('.webp') && js.includes('.gif') &&
        js.includes('atasoft_seasonal_dismissed_v1') && js.includes('prefers-reduced-motion'),
        'seasonal.js does not implement both seasons, WebP/GIF swap and dismissal');
    const helper = read('inc/seasonal.php');
    ok(helper.includes('function atasoft_seasonal_head') && helper.includes('seasonal.css') && helper.includes('seasonal.js'),
        'inc/seasonal.php helper is missing');
    const css = read(`${seasonalDir}/seasonal.css`);
    ok(css.includes('.seasonal-badge') && css.includes('.seasonal-card') && css.includes('body.embed .seasonal-badge'),
        'seasonal.css is missing badge/card/embed rules');
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} airspace/approach/seasonal checks)`);
