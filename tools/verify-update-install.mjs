import { cppSource } from './cpp-source.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// =============================================================================
// ATASOFT ATC24 Radar - one-click install handoff.
//
//   node tools/verify-update-install.mjs
//
// The app INSTALL button used to open the updater with --show only. The updater
// then waited for a second click, and a second --install process stopped at the
// single-instance guard. This gate keeps the version in the handoff: the app
// passes --show --install <version>, the new updater forwards it to the live
// window over WM_COPYDATA, and a busy check keeps the request until it ends.
// =============================================================================

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
let failed = 0;
let skipped = 0;

function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

function read(relative) {
    return fs.readFileSync(path.join(root, relative), 'utf8');
}

function skip(name, detail = '') {
    skipped += 1;
    console.log(`  skip ${name}${detail ? ` :: ${detail}` : ''}`);
}

const app = cppSource('app');
const versionMatch = read('desktop/src/common.h').match(/APP_VERSION_A = "([^"]+)"/);
const releaseVersion = versionMatch ? versionMatch[1] : '';
const releaseManifestPath = releaseVersion
    ? path.join(root, 'storage', 'desktop', releaseVersion, 'manifest.json')
    : '';
const appHeader = read('desktop/src/app.h');
const updater = read('desktop/src/updater.cpp');
const installer = read('desktop/src/installer.cpp');

check('the app accepts the version for the updater',
    appHeader.includes('void openUpdater(const std::string& version = {});'));
check('the app opens the updater with --show',
    app.includes('std::wstring args = L"--show";'));
check('the app appends --install <version>',
    app.includes('args += L" --install " + utf8ToWide(version);'));
check('the app validates the version before the handoff',
    app.includes('validReleaseVersion(version)') && app.includes('openUpdater(const std::string& version)'));
check('the INSTALL action passes the offered version',
    app.includes('openUpdater(snapshot()->update.version);'));
check('the INSTALL action no longer calls the empty overload',
    !app.includes('        openUpdater();\n'));

check('the updater handles WM_COPYDATA', updater.includes('case WM_COPYDATA: {'));
check('the updater validates the copied version',
    updater.includes('if (validReleaseVersion(version)) state->queueInstall(version);'));
check('the updater queues the copied version', updater.includes('state->queueInstall(version);'));
check('the queue keeps a busy check',
    updater.includes('void queueInstall(const std::string& version) {')
    && updater.includes('installPending = true;')
    && updater.includes('if (!busy.load()) {'));
check('a completed check releases a pending install',
    updater.includes('if (installPending && !stagedInstall.empty()) {')
    && updater.includes('installPending = false;')
    && updater.includes('startStagedInstall();'));
check('a failed check still releases a pending install',
    (updater.match(/if \(installPending && !stagedInstall\.empty\(\)\) \{/g) || []).length >= 2);
check('a second instance forwards the version to the live window',
    updater.includes('COPYDATASTRUCT data{};')
    && updater.includes('data.lpData = (void*)installVersion.data();')
    && updater.includes('SendMessageW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data));'));
check('the install thread copies the version, not the mutable member',
    updater.includes('const std::string version = stagedInstall;')
    && updater.includes('bool ok = installStaged(version);'));
check('the updater rejects the same or an older build',
    updater.includes('compareReleaseVersions(version, installed) <= 0')
    && updater.includes('const std::string installed = wideToUtf8(currentVersion);'));
check('the helper compares dotted versions numerically',
    read('desktop/src/common.h').includes('int compareReleaseVersions(')
    && read('desktop/src/common.cpp').includes('int compareReleaseVersions(const std::string& a, const std::string& b)'));
check('a running image is renamed instead of being left for a reboot',
    updater.includes('std::wstring previous = to + L".old";')
    && updater.includes('MoveFileExW(to.c_str(), previous.c_str(),')
    && updater.includes('MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_WRITE_THROUGH)')
    && !updater.includes('CopyFileW(from.c_str(), to.c_str(), FALSE)'));
check('a scheduled replacement is not recorded as installed',
    updater.includes('if (allApplied && !scheduled) writeVersion(local.version);')
    && updater.includes('pendingReboot = allApplied && scheduled;')
    && updater.includes('Windows will finish the update when you restart.'));
check('the staged ready file is the full signed manifest',
    updater.includes('return writeFileAtomic(readyPath, response.body) ? 0 : 1;'));
check('a delta may leave unchanged files in the installation',
    updater.includes('// --download stages only files whose local hash differs.')
    && updater.includes('if (!fileExists(to) || fileSize(to) != size || lower(sha256FileHex(to)) != sha) return false;'));
check('the packaging tool stages and swaps atomically',
    read('tools/build-desktop-release.php').includes("$storage . '/.staging-' . $version")
    && read('tools/build-desktop-release.php').includes('rename($dest, $final)'));
check('the installer can use a bundled signed payload',
    installer.includes('bool loadLocalBootstrap(Bootstrap& next, std::string& error)')
    && installer.includes('next.localPayload = true;'));
check('the installer verifies the bundled manifest signature',
    installer.includes('verifyManifestSignature(root, &signatureError)')
    && installer.includes('if (!fileExists(manifestPath))'));
check('the installer verifies every bundled file before staging and after the privileged copy',
    installer.includes('Local SHA-256 verification failed for')
    && installer.includes('copyReplace(source, destination, file.sha256)')
    && installer.includes('if (lower(sha256FileHex(next)) != sha256) {')
    && installer.includes('if (lower(sha256FileHex(to)) != sha256) {'));
check('the installer exposes a local payload verifier', installer.includes('--verify-local'));
if (releaseManifestPath && fs.existsSync(releaseManifestPath)) {
    check(`the packaged release carries the ${releaseVersion} manifest`, true);
} else {
    skip(`the packaged release carries the ${releaseVersion} manifest`, 'signed payload not built');
}

const buildDir = process.env.ATC24_DESKTOP_BUILD || path.join(root, 'desktop', 'build');
const exe = path.join(buildDir, 'ATC24RadarUpdater.exe');
check('the updater EXE exists', fs.existsSync(exe));
if (fs.existsSync(exe)) {
    const binary = fs.readFileSync(exe);
    check('the updater EXE carries the install switch',
        binary.includes(Buffer.from('--install')) || binary.includes(Buffer.from('--install', 'utf16le')));
    if (releaseManifestPath && fs.existsSync(releaseManifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(releaseManifestPath, 'utf8'));
        const entry = (manifest.files || []).find((file) => file.path === 'ATC24RadarUpdater.exe');
        const sha = crypto.createHash('sha256').update(binary).digest('hex');
        check(`the ${releaseVersion} release manifest names this exact updater`,
            Boolean(entry) && entry.sha256 === sha && entry.size === fs.statSync(exe).size,
            entry ? `manifest ${entry.sha256.slice(0, 12)} / exe ${sha.slice(0, 12)}` : 'no entry');
    } else {
        skip(`the signed ${releaseVersion} manifest names this exact updater`, 'signed payload not built');
    }
}

// Prove the real binary accepts the full update response and rejects the old
// changed-files subset. ready.json now stores the whole signed response, so a
// delta that stages only the changed files still verifies at install time.
if (fs.existsSync(exe) && releaseManifestPath && fs.existsSync(releaseManifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(releaseManifestPath, 'utf8'));
    const signedManifest = Boolean(manifest.signature && manifest.signature.alg);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-manifest-'));
    const resultFile = path.join(temp, 'result.txt');
    const verify = (name, body) => {
        const file = path.join(temp, name);
        fs.writeFileSync(file, JSON.stringify(body));
        fs.rmSync(resultFile, { force: true });
        const run = spawnSync(exe, ['--verify-manifest', file, '--verify-result', resultFile], {
            cwd: root, timeout: 20000, windowsHide: true,
        });
        const result = fs.existsSync(resultFile) ? fs.readFileSync(resultFile, 'utf8').trim() : '';
        return { ok: run.status === 0, result };
    };
    try {
        const full = { ok: true, update_available: true, ...manifest };
        const fullRun = verify('full-response.json', full);
        if (signedManifest) {
            check('the real updater accepts the full signed response', fullRun.ok,
                fullRun.result);
        } else {
            check('the real updater rejects an unsigned response', !fullRun.ok,
                fullRun.result || 'the updater accepted an unsigned manifest');
        }

        const subset = {
            ...manifest,
            files: manifest.files.filter((file) => file.path.endsWith('.exe')),
        };
        check('the subset has fewer files than the manifest',
            subset.files.length > 0 && subset.files.length < manifest.files.length);
        const subsetRun = verify('subset-response.json', subset);
        check(signedManifest
            ? 'the real updater rejects a changed-files subset'
            : 'the real updater rejects an unsigned changed-files subset',
            !subsetRun.ok,
            subsetRun.result || 'the updater accepted an invalid signature');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
} else {
    skip('the real updater accepts the full signed response', 'signed manifest or EXE missing');
    skip('the real updater rejects a changed-files subset', 'signed manifest or EXE missing');
}

console.log(`\n  ${checks} checks, ${failed} failed, ${skipped} skipped`);
if (failed > 0) {
    console.log('FAIL');
    process.exit(1);
}
console.log('PASS');
