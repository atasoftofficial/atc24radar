// ATASOFT ATC24 Radar 10.0.0 - GitHub approach charts (24Charts).
//
// Fetches 31 approach plates from the community 24Charts repository
// (https://github.com/ptfstools/24charts, published at
// https://charts.awdevsoftware.org/) and turns each one into a self-contained
// SVG plate under public/assets/maps/<ICAO>/ so the existing chart catalogue,
// approach selector, ALL APT grid and Windows chart page pick them up without
// any client change.
//
// Every output plate:
//   - keeps the upstream chart artwork untouched in meaning (only scaled down
//     to a readable 2200 px width and re-encoded as WebP for size);
//   - is named "<ICAO> GHA <title>.svg" (GHA = GitHub Approach) so it can never
//     be mistaken for one of the 63 original ptfs-charts plates;
//   - carries the upstream path, author and source URL in <desc> and in the
//     manifest public/assets/maps/github-approach-charts-manifest.json.
//
// Usage: node tools/fetch-github-approach-charts.mjs
// Needs: curl-free Node fetch, ffmpeg + ffprobe on PATH (WebP encode).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mapsDir = join(root, 'public', 'assets', 'maps');
const manifestPath = join(mapsDir, 'github-approach-charts-manifest.json');
const UPSTREAM_COMMIT = '6a268a39750559e83e40ff035bfce79b9c415a83';
const RAW_BASE = `https://raw.githubusercontent.com/ptfstools/24charts/${UPSTREAM_COMMIT}/`;
const REPO_URL = 'https://github.com/ptfstools/24charts';

// 31 approach charts, 12 airports. `src` is the repository-relative path
// under public/charts/ in ptfstools/24charts; `author` is the contributor
// folder name from that repository.
const CHARTS = [
    { icao: 'IBAR', src: 'barra/ryse/ils.jpg', author: 'ryse', title: 'ILS RWY SAND' },
    { icao: 'IBTH', src: 'barthelemy/sweet/ils loc 09.jpg', author: 'sweet', title: 'ILS LOC RWY 09' },
    { icao: 'IBTH', src: 'barthelemy/sweet/ils loc 27.jpg', author: 'sweet', title: 'ILS LOC RWY 27' },
    { icao: 'IGRV', src: 'grindavik/formicacid/ils loc 06.jpg', author: 'formicacid', title: 'ILS LOC RWY 06' },
    { icao: 'IGRV', src: 'grindavik/aeronav/rnp 06.jpg', author: 'aeronav', title: 'RNP RWY 06' },
    { icao: 'IIAB', src: 'mcconnell/aeronav/ils loc 09l.jpg', author: 'aeronav', title: 'ILS LOC RWY 09L' },
    { icao: 'IIAB', src: 'mcconnell/aeronav/ils loc 27r.jpg', author: 'aeronav', title: 'ILS LOC RWY 27R' },
    { icao: 'IJAF', src: 'najaf/midwest/ils loc 25.jpg', author: 'midwest', title: 'ILS LOC RWY 25' },
    { icao: 'IJAF', src: 'najaf/midwest/rnp y 07.jpg', author: 'midwest', title: 'RNP Y RWY 07' },
    { icao: 'IJAF', src: 'najaf/midwest/rnp z 07.jpg', author: 'midwest', title: 'RNP Z RWY 07' },
    { icao: 'IJAF', src: 'najaf/midwest/vordme 25.jpg', author: 'midwest', title: 'VOR DME RWY 25' },
    { icao: 'ILAR', src: 'larnaca/aloha/ils loc 06.jpg', author: 'aloha', title: 'ILS LOC RWY 06' },
    { icao: 'ILAR', src: 'larnaca/nikita39_ryse/vordme 24.jpg', author: 'nikita39_ryse', title: 'VOR DME RWY 24' },
    { icao: 'ILAR', src: 'larnaca/VilleWilleK10/RNAV RWY 06 CLR 1W JUSTY 1W JAMSI 3W ODUKO 2W.png', author: 'VilleWilleK10', title: 'RNAV RWY 06 CLR 1W' },
    { icao: 'ILAR', src: 'larnaca/VilleWilleK10/RNAV RWY 24 QUEEN 3R RENTS 1R LAZER 1R.png', author: 'VilleWilleK10', title: 'RNAV RWY 24 QUEEN 3R' },
    { icao: 'IPAP', src: 'paphos/sander/ils loc 17.jpg', author: 'sander', title: 'ILS LOC RWY 17' },
    { icao: 'IPAP', src: 'paphos/sander/ils loc 35.jpg', author: 'sander', title: 'ILS LOC RWY 35' },
    { icao: 'IPPH', src: 'perth/aeronav/ils loc 11.jpg', author: 'aeronav', title: 'ILS LOC RWY 11' },
    { icao: 'IPPH', src: 'perth/aeronav/rnp z 29.jpg', author: 'aeronav', title: 'RNP Z RWY 29' },
    { icao: 'IPPH', src: 'perth/nikryenat/loc dme 29.jpg', author: 'nikryenat', title: 'LOC DME RWY 29' },
    { icao: 'IPPH', src: 'perth/aeronav/stacks visual 29 33.jpg', author: 'aeronav', title: 'STACKS VISUAL RWY 29 33' },
    { icao: 'IRFD', src: 'rockford/AreoNav/APP/25CILSLOC.png', author: 'AreoNav', title: 'ILS LOC RWY 25C' },
    { icao: 'IRFD', src: 'rockford/AreoNav/APP/7CRNAV.png', author: 'AreoNav', title: 'RNAV RWY 7C' },
    { icao: 'IRFD', src: 'rockford/AreoNav/APP/7LRNAV.png', author: 'AreoNav', title: 'RNAV RWY 7L' },
    { icao: 'IRFD', src: 'rockford/AreoNav/APP/7RRNAV.png', author: 'AreoNav', title: 'RNAV RWY 7R' },
    { icao: 'ISAU', src: 'sauth/737/ils 08.jpg', author: '737', title: 'ILS RWY 08' },
    { icao: 'ISAU', src: 'sauth/nikita39_ryse/rnp 26.jpg', author: 'nikita39_ryse', title: 'RNP RWY 26' },
    { icao: 'ITKO', src: 'tokyo/nikita39_ryse/ils loc 13.jpg', author: 'nikita39_ryse', title: 'ILS LOC RWY 13' },
    { icao: 'ITKO', src: 'tokyo/nikita39_ryse/rnp 13.jpg', author: 'nikita39_ryse', title: 'RNP RWY 13' },
    { icao: 'ITKO', src: 'tokyo/nikita39_ryse/highway visual 20.jpg', author: 'nikita39_ryse', title: 'HIGHWAY VISUAL RWY 20' },
    { icao: 'IZOL', src: 'izol/midwest/ils loc 28.jpg', author: 'midwest', title: 'ILS LOC RWY 28' },
];

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const xmlEscape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const encodePath = (value) => value.split('/').map(encodeURIComponent).join('/');

const tool = (name, args) => spawnSync(name, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

if (CHARTS.length !== 31) {
    console.error(`Expected 31 charts, found ${CHARTS.length}`);
    process.exit(1);
}

const cacheDir = mkdtempSync(join(tmpdir(), 'atc24-gha-'));
const files = [];
let failed = 0;
for (const chart of CHARTS) {
    const fileName = `${chart.icao} GHA ${chart.title}.svg`;
    const sourceUrl = `${RAW_BASE}public/charts/${encodePath(chart.src)}`;
    try {
        const response = await fetch(sourceUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const source = Buffer.from(await response.arrayBuffer());
        if (source.length < 4096) throw new Error(`too small (${source.length} bytes)`);
        const isPng = /\.png$/i.test(chart.src);
        const sourcePath = join(cacheDir, `${files.length}${isPng ? '.png' : '.jpg'}`);
        const webpPath = join(cacheDir, `${files.length}.webp`);
        writeFileSync(sourcePath, source);
        // Scale down to at most 2200 px wide (never upscale), keep aspect.
        const ffmpeg = tool('ffmpeg', ['-y', '-v', 'error', '-i', sourcePath, '-vf', 'scale=min(2200\\,iw):-2', '-c:v', 'libwebp', '-quality', '80', webpPath]);
        if (ffmpeg.status !== 0 || !existsSync(webpPath)) {
            throw new Error('ffmpeg webp failed: ' + String(ffmpeg.stderr || '').slice(0, 200));
        }
        const probe = tool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', webpPath]);
        const [width, height] = String(probe.stdout || '').trim().split(',').map(Number);
        if (!(width > 100 && height > 100)) throw new Error('bad dimensions: ' + probe.stdout);
        const webp = readFileSync(webpPath);
        const base64 = webp.toString('base64');
        const svg = `<?xml version="1.0" encoding="UTF-8"?>\n` +
            `<!-- ATASOFT ATC24 Radar 10.0.0 - GitHub approach chart (GHA).\n` +
            `     Source: ${REPO_URL} / public/charts/${xmlEscape(chart.src)} @ ${UPSTREAM_COMMIT}\n` +
            `     Author: ${xmlEscape(chart.author)} (24Charts contributor). Downloaded from GitHub for ATC24 Radar.\n` +
            `     24Charts: https://charts.awdevsoftware.org/ - the upstream repository ships no license file;\n` +
            `     credit to the chart authors is kept here and in public/assets/maps/github-approach-charts-manifest.json. -->\n` +
            `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
            `<title>${xmlEscape(chart.icao)} - ${xmlEscape(chart.title)} (GitHub approach chart)</title>\n` +
            `<desc>Approach chart ${xmlEscape(chart.title)} for ${xmlEscape(chart.icao)} by ${xmlEscape(chart.author)} from 24Charts (${REPO_URL}), fetched from GitHub.</desc>\n` +
            `<image x="0" y="0" width="${width}" height="${height}" href="data:image/webp;base64,${base64}" />\n` +
            `</svg>\n`;
        const dir = join(mapsDir, chart.icao);
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
        const outPath = join(dir, fileName);
        writeFileSync(outPath, svg, 'utf8');
        files.push({
            icao: chart.icao,
            file: fileName,
            title: chart.title,
            author: chart.author,
            kind: 'approach',
            source: 'github-24charts',
            upstreamRepo: REPO_URL,
            upstreamCommit: UPSTREAM_COMMIT,
            upstreamPath: `public/charts/${chart.src}`,
            sourceUrl,
            sourceBytes: source.length,
            sourceSha256: sha256(source),
            bytes: Buffer.byteLength(svg),
            sha256: sha256(Buffer.from(svg, 'utf8')),
            width,
            height,
        });
        console.log(`ok   ${chart.icao} ${chart.title} (${Math.round(source.length / 1024)} KB -> ${Math.round(Buffer.byteLength(svg) / 1024)} KB, ${width}x${height})`);
    } catch (error) {
        failed++;
        console.error(`FAIL ${chart.icao} ${chart.title}: ${error.message}`);
    }
}

rmSync(cacheDir, { recursive: true, force: true });

if (failed > 0 || files.length !== 31) {
    console.error(`\n${files.length} of 31 charts written, ${failed} failed`);
    process.exit(1);
}

const manifest = {
    version: '10.0.0',
    source: 'GitHub - ptfstools/24charts (24Charts)',
    sourceRepo: REPO_URL,
    sourceSite: 'https://charts.awdevsoftware.org/',
    upstreamCommit: UPSTREAM_COMMIT,
    fetchedAt: new Date().toISOString(),
    licenseNote: 'The ptfstools/24charts repository ships no license file. The charts are community-contributed and published for free use on charts.awdevsoftware.org; each plate keeps its contributor name and source path here. Replace or drop any plate on the author\'s request.',
    attribution: 'Approach charts from 24Charts (https://github.com/ptfstools/24charts), contributors: ryse, sweet, formicacid, aeronav, midwest, aloha, nikita39_ryse, VilleWilleK10, sander, nikryenat, AreoNav, 737.',
    count: files.length,
    airports: [...new Set(files.map((entry) => entry.icao))].sort(),
    files,
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`\nWrote ${files.length} GitHub approach charts for ${manifest.airports.length} airports.`);
console.log(`Manifest: public/assets/maps/github-approach-charts-manifest.json`);
