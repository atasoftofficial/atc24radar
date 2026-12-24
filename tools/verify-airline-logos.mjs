import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// =====================================================================
// ATASOFT ATC24 Radar - airline logo library check
// ---------------------------------------------------------------------
// The website, the local JSON map and the Windows client must all describe
// the same 47 logos. This check catches a missing PNG, a stale JSON entry, a
// C++ URL table entry and an embedded blob drifting apart byte-for-byte.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logoDir = path.join(root, 'public/assets/airline-logos');
const jsonPath = path.join(root, 'public/assets/airline-logos.json');

let checks = 0;
function ok(condition, message) {
    checks += 1;
    if (!condition) {
        console.error(`FAIL: ${message}`);
        process.exitCode = 1;
    }
}

const map = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const webKeys = Object.keys(map).sort();
ok(webKeys.length === 47, `the web map has 47 entries (${webKeys.length})`);
ok(new Set(webKeys).size === webKeys.length, 'the web map has no duplicate ICAOs');

const pngFiles = fs.readdirSync(logoDir).filter((name) => /^[A-Z0-9]{3}\.png$/.test(name)).sort();
const pngKeys = pngFiles.map((name) => name.replace(/\.png$/, ''));
ok(pngKeys.length === 47, `the local directory has 47 PNGs (${pngKeys.length})`);
ok(pngKeys.join(',') === webKeys.join(','), 'the PNG files and JSON map cover the same ICAOs');

for (const icao of webKeys) {
    const file = path.join(logoDir, `${icao}.png`);
    const bytes = fs.readFileSync(file);
    ok(bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47, `${icao} is a PNG file`);
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    ok(width >= 8 && height >= 8, `${icao} has a real image size (${width}x${height})`);
    ok(String(map[icao]).endsWith(`/public/assets/airline-logos/${icao}.png`), `${icao} JSON points at the local file`);
}

const sourceText = fs.readFileSync(path.join(root, 'inc/logo-store.php'), 'utf8');
const sourceKeys = [...sourceText.matchAll(/'([A-Z0-9]{3})'\s*=>\s*'https:\/\/i\.imgur\.com\//g)].map((m) => m[1]).sort();
ok(sourceKeys.length === 47, `the Imgur source table has 47 entries (${sourceKeys.length})`);
ok(sourceKeys.join(',') === webKeys.join(','), 'every local logo has exactly one Imgur source');

const mainText = radarSourceText();
for (const icao of webKeys) {
    ok(mainText.includes(`"${icao}": "/public/assets/airline-logos/${icao}.png"`), `main.js bundles ${icao} locally`);
}

const urlText = fs.readFileSync(path.join(root, 'desktop/src/airline_logo_data.h'), 'utf8');
const urlKeys = [...urlText.matchAll(/\{"([A-Z0-9]{3})",\s*"https:\/\/atc24radar\.atasoft\.xyz\/public\/assets\/airline-logos\/\1\.png"\}/g)].map((m) => m[1]).sort();
ok(urlKeys.length === 47, `the C++ URL table has 47 entries (${urlKeys.length})`);
ok(urlKeys.join(',') === webKeys.join(','), 'the C++ URL table covers the same ICAOs');

const blobText = fs.readFileSync(path.join(root, 'desktop/src/airline_logo_blobs.h'), 'utf8');
const blobEntries = [...blobText.matchAll(/\{"([A-Z0-9]{3})",\s*((?:"[^"]*"\s*)+)\}/g)]
    .map((m) => [m[1], m[2]]);
const blobKeys = blobEntries.map(([icao]) => icao).sort();
ok(blobEntries.length === 47, `the C++ embedded blob table has 47 entries (${blobEntries.length})`);
ok(blobKeys.join(',') === webKeys.join(','), 'the C++ embedded blobs cover the same ICAOs');

// Counts alone are not enough: a stale or truncated base64 payload would still
// pass. Decode every blob and compare it with the published PNG.
for (const [icao, encoded] of blobEntries) {
    const base64 = [...encoded.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join('');
    const decoded = Buffer.from(base64, 'base64');
    const local = fs.readFileSync(path.join(logoDir, `${icao}.png`));
    ok(decoded.length === local.length && decoded.equals(local), `${icao} embedded blob matches the local PNG byte-for-byte`);
}

const mediaText = fs.readFileSync(path.join(root, 'desktop/src/media.cpp'), 'utf8');
ok(mediaText.includes('mediaImageBytes(cached)'), 'the C++ logo cache validates a cached image before use');
ok(mediaText.includes('DeleteFileW(siteFile.c_str())'), 'the C++ logo cache removes a corrupt cached image');
ok(mediaText.includes('entry.serverStarted ||'), 'the C++ logo cache starts a background server refresh');

const radarText = cppSource('radar');
ok(radarText.includes('logoIcaoFor'), 'the C++ panel maps carriers to ICAO before logo lookup');
ok(radarText.includes('media->logo(logoCarrier)'), 'the C++ panel requests the logo by ICAO');
ok(radarText.includes('parseAircraftKey'), 'the C++ panel uses one key parser for carrier and flight number');

if (!process.exitCode) console.log(`verify-airline-logos: PASS (${checks} checks)`);
