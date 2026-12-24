import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';

let passed = 0;
async function check(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
function assert(cond, message) { if (!cond) throw new Error(message); }
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const manifestPath = 'storage/desktop/10.0.0/manifest.json';
let manifest = null;
let byPath = {};
await check('v10.0.0 signed manifest exists and is signed', () => {
    assert(exists(manifestPath), manifestPath + ' missing');
    manifest = JSON.parse(read(manifestPath));
    assert(manifest.version === '10.0.0', 'version=' + manifest.version);
    assert(manifest.signature && manifest.signature.alg === 'ed25519', 'no ed25519 signature');
    assert(/^[a-f0-9]{128}$/.test(manifest.signature.value), 'bad signature value');
});
if (!manifest) process.exit(1);
byPath = Object.fromEntries(manifest.files.map((f) => [f.path, f]));

await check('manifest lists app, updater, installer, uninstaller, loader and ground layout', () => {
    for (const name of ['ATC24Radar.exe', 'ATC24RadarUpdater.exe', 'ATC24RadarInstaller.exe', 'ATC24Uninstaller.exe', 'WebView2Loader.dll', 'airport-layouts.json', 'coast.svg', 'boundaries.svg', 'rings.svg', 'favicon.svg']) {
        assert(byPath[name], 'missing ' + name);
    }
});
await check('every manifest file exists with exact size and SHA-256', () => {
    for (const file of manifest.files) {
        const full = path.join(root, 'storage/desktop/10.0.0', file.path);
        assert(fs.existsSync(full), 'missing file ' + file.path);
        const data = fs.readFileSync(full);
        assert(data.length === file.size, 'size ' + file.path);
        assert(sha(data) === file.sha256, 'sha ' + file.path);
    }
});
await check('manifest signature verifies with the pinned release key', () => {
    const out = execFileSync(process.execPath, [path.join(root, 'tools/verify-release-signature.mjs'), path.join(root, manifestPath)], { encoding: 'utf8' });
    assert(out.length > 0, 'verify-release-signature gave no output');
});
await check('release notes exist and never mention emergency mode', () => {
    assert(Array.isArray(manifest.notes) && manifest.notes.length >= 4, 'notes=' + (manifest.notes || []).length);
    assert(!/emergency/i.test(JSON.stringify(manifest.notes)), 'notes mention emergency');
    const source = read('tools/build-desktop-release.php');
    assert(source.includes("$version = $argv[1] ?? '10.0.0';"), 'build-desktop-release default version is not 10.0.0');
    assert(!/emergency/i.test(source.split("'notes'")[1].split("'files'")[0]), 'build script notes mention emergency');
});
await check('installer theme strings exist for running app and locked files', () => {
    const src = read('inc/desktop.php');
    assert(src.includes("'already_running' => 'ATC24 Radar is still running.',"), 'no already_running string');
    assert(src.includes("'files_locked' => 'Setup could not replace the program files.',"), 'no files_locked string');
});

function freePort() {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(() => resolve(port));
        });
    });
}
async function get(port, urlPath) {
    const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, { headers: { 'User-Agent': UA } });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, buffer, text: buffer.toString('utf8') };
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function escapeHtml(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

const port = await freePort();
const server = spawn(process.env.PHP_BIN || 'php', ['-S', `127.0.0.1:${port}`, '-t', root, path.join(root, 'tools', 'dev-router.php')], {
    cwd: root, stdio: 'ignore', env: { ...process.env, ATASOFT_ENV: 'test' },
});
try {
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
        try { await fetch(`http://127.0.0.1:${port}/download`, { headers: { 'User-Agent': UA } }); ready = true; } catch { await sleep(150); }
    }
    assert(ready, 'dev server did not start');

    const prev = await get(port, '/api/v24/installer.php?action=bootstrap');
    const boot = JSON.parse(prev.text);

    await check('GET /download shows v10.0.0 with downloads, notes and previous versions', async () => {
        const page = await get(port, '/download');
        assert(page.status === 200, 'status=' + page.status);
        assert(page.text.includes('Download ATC24 Radar v10.0.0 for Windows'), 'no v10 downloads heading');
        assert(page.text.includes('What is new in v10.0.0'), 'no v10 notes heading');
        assert(page.text.includes('Previous versions'), 'no previous versions section');
        assert(!/emergency/i.test(page.text), 'page mentions emergency');
        assert(page.text.includes('href="/download/latest-version"'), 'no installer link');
        assert(page.text.includes('ATC24RadarInstaller-10.0.0.exe'), 'no installer file name');
        assert(page.text.includes('ATC24Uninstaller-10.0.0.exe'), 'no uninstaller file name');
        assert(page.text.includes('/api/v24/installer.php?action=uninstaller&amp;version=10.0.0'), 'no uninstaller link');
        assert(page.text.includes('/api/v24/installer.php?action=manifest&amp;version=10.0.0'), 'no manifest link');
        for (const note of manifest.notes) {
            assert(page.text.includes(escapeHtml(note)), 'notes list misses: ' + note.slice(0, 40));
        }
    });

    await check('previous versions lists every older release with its links', async () => {
        const page = await get(port, '/download');
        const dirs = fs.readdirSync(path.join(root, 'storage/desktop')).filter((d) => /^[0-9]/.test(d) && fs.existsSync(path.join(root, 'storage/desktop', d, 'manifest.json')));
        const older = dirs.filter((d) => d !== '10.0.0');
        const section = page.text.split('id="previous-versions"')[1] || '';
        assert(section.length > 0, 'no previous versions section');
        let expectedChips = 0;
        for (const version of older) {
            assert(section.includes('>v' + version + '<'), 'missing version v' + version);
            const data = JSON.parse(fs.readFileSync(path.join(root, 'storage/desktop', version, 'manifest.json'), 'utf8'));
            const hasUn = data.files.some((f) => f.path === 'ATC24Uninstaller.exe');
            assert(section.includes('action=download&amp;version=' + version + '"'), 'installer link for ' + version);
            assert(section.includes('action=manifest&amp;version=' + version + '"'), 'manifest link for ' + version);
            if (hasUn) assert(section.includes('action=uninstaller&amp;version=' + version + '"'), 'uninstaller link for ' + version);
            expectedChips += 2 + (hasUn ? 1 : 0);
        }
        assert(older.length >= 40, 'older versions=' + older.length);
        assert((section.match(/class="dl-chip"/g) || []).length === expectedChips, 'previous version chip count mismatch');
    });

    await check('bootstrap advertises v10.0.0 with matching files and the new strings', async () => {
        assert(boot.ok === true, 'ok=' + boot.ok);
        assert(boot.version === '10.0.0', 'version=' + boot.version);
        assert(boot.files.length === manifest.files.length, 'file count ' + boot.files.length + ' vs ' + manifest.files.length);
        for (const file of boot.files) {
            assert(file.url.includes('action=file') && file.url.includes('version=10.0.0') && file.url.includes('name=' + encodeURIComponent(file.path)), 'bad url for ' + file.path);
            assert(byPath[file.path] && byPath[file.path].sha256 === file.sha256, 'sha mismatch for ' + file.path);
        }
        assert(boot.signature && boot.signature.value === manifest.signature.value, 'bootstrap signature mismatch');
        const strings = boot.installer.theme.strings;
        assert(strings.already_running === 'ATC24 Radar is still running.', 'already_running=' + strings.already_running);
        assert(strings.files_locked === 'Setup could not replace the program files.', 'files_locked missing');
    });

    await check('installer download serves the v10.0.0 package with the manifest hash', async () => {
        for (const urlPath of ['/download/latest-version', '/api/v24/installer.php?action=download&version=10.0.0']) {
            const res = await get(port, urlPath);
            assert(res.status === 200, urlPath + ' status=' + res.status);
            assert((res.headers.get('content-disposition') || '').includes('ATC24RadarInstaller-10.0.0.exe'), urlPath + ' filename');
            assert(sha(res.buffer) === byPath['ATC24RadarInstaller.exe'].sha256, urlPath + ' sha mismatch');
        }
    });

    await check('uninstaller and manifest downloads match the signed manifest', async () => {
        const un = await get(port, '/api/v24/installer.php?action=uninstaller&version=10.0.0');
        assert(un.status === 200, 'uninstaller status=' + un.status);
        assert((un.headers.get('content-disposition') || '').includes('ATC24Uninstaller-10.0.0.exe'), 'uninstaller filename');
        assert(sha(un.buffer) === byPath['ATC24Uninstaller.exe'].sha256, 'uninstaller sha mismatch');
        const mf = await get(port, '/api/v24/installer.php?action=manifest&version=10.0.0');
        assert(mf.status === 200, 'manifest status=' + mf.status);
        const served = JSON.parse(mf.text);
        assert(served.version === '10.0.0' && served.signature.value === manifest.signature.value, 'manifest body mismatch');
        assert(sha(mf.buffer) === sha(fs.readFileSync(path.join(root, manifestPath))), 'manifest bytes differ from disk');
    });

    await check('previous version downloads keep serving their own files', async () => {
        for (const version of ['9.1.5', '8.7.7', '8.0.0']) {
            const dir = path.join(root, 'storage/desktop', version);
            const data = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
            const res = await get(port, '/api/v24/installer.php?action=download&version=' + version);
            assert(res.status === 200, version + ' installer status=' + res.status);
            assert(sha(res.buffer) === sha(fs.readFileSync(path.join(dir, 'ATC24RadarInstaller.exe'))), version + ' installer bytes');
            const unPath = path.join(dir, 'ATC24Uninstaller.exe');
            const un = await get(port, '/api/v24/installer.php?action=uninstaller&version=' + version);
            if (fs.existsSync(unPath)) {
                assert(un.status === 200, version + ' uninstaller status=' + un.status);
                assert(sha(un.buffer) === sha(fs.readFileSync(unPath)), version + ' uninstaller bytes');
            } else {
                assert(un.status === 404, version + ' uninstaller should be 404, got ' + un.status);
                assert(!data.files.some((f) => f.path === 'ATC24Uninstaller.exe'), version + ' manifest lists uninstaller');
            }
            const mf = await get(port, '/api/v24/installer.php?action=manifest&version=' + version);
            assert(mf.status === 200 && JSON.parse(mf.text).version === version, version + ' manifest endpoint');
        }
    });

    await check('file endpoint still refuses names outside the manifest', async () => {
        const res = await get(port, '/api/v24/installer.php?action=file&version=10.0.0&name=' + encodeURIComponent('../manifest.json'));
        assert(res.status === 404, 'traversal status=' + res.status);
    });
} finally {
    server.kill();
}
console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
