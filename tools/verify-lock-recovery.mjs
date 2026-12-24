import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}
async function checkAsync(name, fn) {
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
function expect(condition, message) { if (!condition) throw new Error(message); }

const installer = read('desktop/src/installer.cpp');
const uninstaller = read('desktop/src/uninstaller.cpp');
const lockHeader = read('desktop/src/process_lock.h');
const holderSrc = read('desktop/tests/lock_holder.cpp');
const buildScript = read('desktop/build.ps1');

check('installer no longer refuses on a window class and handles target processes', () => {
    expect(!installer.includes('FindWindowW(APP_CLASS'), 'old FindWindowW(APP_CLASS gate still present');
    expect(installer.includes('bool stopTargetProcesses(const std::wstring& target)'), 'no stopTargetProcesses');
    expect(installer.includes('atc_lock::processesInDir(target'), 'no process enumeration');
    expect(installer.includes('atc_lock::requestClose(running)'), 'no graceful close request');
    expect(installer.includes('atc_lock::terminateProcesses(left)'), 'no terminate after user consent');
    expect(installer.includes('describeLockers(destination)'), 'no locked-file diagnostics');
    expect(installer.includes('fail("files_locked"'), 'no files_locked error');
    expect(installer.includes('atc_lock::scheduleDeleteOnReboot(previous)'), 'no reboot cleanup in copyReplace');
});
check('uninstaller closes every copy, retries, renames aside and names blockers', () => {
    expect(!uninstaller.includes('Some files could not be removed because another program is still'), 'old generic message still present');
    expect(!uninstaller.includes('bool closeWindows()'), 'old single-window closeWindows still present');
    expect(uninstaller.includes('void stopTargetProcesses(const std::wstring& target, RemovalReport& report)'), 'no stopTargetProcesses');
    expect(uninstaller.includes('atc_lock::requestClose(running)'), 'no graceful close');
    expect(uninstaller.includes('atc_lock::terminateProcesses(running)'), 'no forced close');
    expect(uninstaller.includes('std::wstring aside = path + L".old";'), 'no rename-aside');
    expect(uninstaller.includes('atc_lock::scheduleDeleteOnReboot(aside)'), 'no reboot scheduling for renamed files');
    expect(uninstaller.includes('atc_lock::fileLockers(path)'), 'no Restart Manager lock owners');
    expect(uninstaller.includes('buildFailureDetail(report)'), 'no detailed failure text');
    expect(uninstaller.includes('closed gracefully: '), 'no graceful close log');
    expect(uninstaller.includes('terminated: '), 'no terminate log');
    expect(uninstaller.includes('scheduled for deletion after restart: '), 'no reboot schedule log');
    expect(uninstaller.includes('leftover: '), 'no leftover log');
});
check('shared lock helper uses Toolhelp, window enumeration and Restart Manager', () => {
    for (const token of ['CreateToolhelp32Snapshot', 'QueryFullProcessImageNameW', 'EnumWindows', 'PostMessageW(window, WM_COMMAND, 4, 0)', 'TerminateProcess', 'RmStartSession', 'RmRegisterResources', 'RmGetList', 'MOVEFILE_DELAY_UNTIL_REBOOT']) {
        expect(lockHeader.includes(token), 'process_lock.h misses ' + token);
    }
});
check('new C++ files carry no comment lines', () => {
    for (const [name, source] of [['process_lock.h', lockHeader], ['lock_holder.cpp', holderSrc]]) {
        expect(!/(^|\n)\s*\/\//.test(source), name + ' has a // comment');
        expect(!source.includes('/*'), name + ' has a block comment');
    }
    for (const snippet of ['void stopTargetProcesses(const std::wstring& target) {', 'int runQaInstall(const std::wstring& target, const std::wstring& logFile) {']) {
        const source = installer.slice(installer.indexOf(snippet));
        const block = source.slice(0, source.indexOf('\n    }\n') + 6);
        expect(!/(^|\n)\s*\/\//.test(block), 'installer new block has a comment: ' + snippet.slice(0, 30));
    }
});
check('build links Restart Manager and QA builds use the asInvoker manifests', () => {
    expect(buildScript.includes("'-lrstrtmgr'"), 'no -lrstrtmgr in build.ps1');
    expect(buildScript.includes("'installer.qa.manifest'"), 'QA installer manifest not wired');
    expect(buildScript.includes("'uninstaller.qa.manifest'"), 'QA uninstaller manifest not wired');
    expect(read('desktop/src/installer.qa.manifest').includes('level="asInvoker"'), 'installer QA manifest is not asInvoker');
    expect(read('desktop/src/uninstaller.qa.manifest').includes('level="asInvoker"'), 'uninstaller QA manifest is not asInvoker');
});

const gxx = process.env.W64DEVKIT ? path.join(process.env.W64DEVKIT, 'bin', 'g++.exe') : 'C:/tools-temp/w64devkit/bin/g++.exe';
const buildDir = path.join(root, 'desktop', 'build');
const qaDir = path.join(root, 'desktop', 'build-qa');
const qaInstaller = path.join(qaDir, 'ATC24RadarInstaller.exe');
const qaUninstaller = path.join(qaDir, 'ATC24Uninstaller.exe');
const packageDir = path.join(root, 'storage', 'desktop', '10.0.0');

if (!fs.existsSync(qaInstaller) || !fs.existsSync(qaUninstaller)) {
    console.error('build-qa exes missing: run desktop/build.ps1 -Target all-qa first');
    process.exit(1);
}
if (!fs.existsSync(path.join(packageDir, 'manifest.json'))) {
    console.error('storage/desktop/10.0.0 missing: package the release first');
    process.exit(1);
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-lock-'));
const holder = path.join(base, 'lock_holder.exe');
const children = new Set();

function copyFile(from, to) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
function start(exe, args, cwd) {
    const child = spawn(exe, args, { cwd, stdio: 'ignore', windowsHide: true });
    children.add(child);
    child.on('exit', () => children.delete(child));
    child.on('error', () => children.delete(child));
    return child;
}
function waitExit(child, ms) {
    return new Promise((resolve) => {
        if (child.exitCode !== null) { resolve(child.exitCode); return; }
        const timer = setTimeout(() => resolve(null), ms);
        child.once('exit', (code) => { clearTimeout(timer); resolve(code); });
    });
}
async function run(exe, args, cwd, ms = 90000) { return waitExit(start(exe, args, cwd), ms); }
function stop(child) { try { child.kill(); } catch {} }
async function gone(child, ms = 4000) { return (await waitExit(child, ms)) !== null; }
async function waitFor(fn, ms = 12000, step = 200) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (fn()) return true;
        await sleep(step);
    }
    return fn();
}
function logText(file) { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''; }
function rmrf(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch {} }
function makeTarget(name, extra) {
    const dir = path.join(base, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ['ATC24Radar.exe', 'ATC24RadarUpdater.exe', 'ATC24RadarInstaller.exe', 'ATC24Uninstaller.exe', 'WebView2Loader.dll']) {
        copyFile(path.join(buildDir, f), path.join(dir, f));
    }
    if (extra) extra(dir);
    return dir;
}
function makePkg(name) {
    const dir = path.join(base, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(packageDir)) copyFile(path.join(packageDir, f), path.join(dir, f));
    copyFile(qaInstaller, path.join(dir, 'qa-installer.exe'));
    return dir;
}
function verifyInstalled(target) {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'manifest.json'), 'utf8'));
    for (const file of manifest.files) {
        const full = path.join(target, file.path);
        expect(fs.existsSync(full), 'installed file missing: ' + file.path);
        const data = fs.readFileSync(full);
        expect(data.length === file.size, 'installed size mismatch: ' + file.path);
        expect(sha(data) === file.sha256, 'installed sha mismatch: ' + file.path);
    }
    const install = JSON.parse(fs.readFileSync(path.join(target, 'install.json'), 'utf8'));
    expect(install.version === '10.0.0', 'install.json version=' + install.version);
}

try {
    const compile = spawnSync(gxx, ['-std=c++20', '-O2', '-DUNICODE', '-D_UNICODE', '-municode', '-o', holder, path.join(root, 'desktop', 'tests', 'lock_holder.cpp'), '-luser32', '-lkernel32'], { encoding: 'utf8' });
    if (compile.status !== 0) throw new Error('lock_holder build failed: ' + (compile.stderr || compile.stdout || ''));
    const modSrc = path.join(base, 'holdmod.cpp');
    fs.writeFileSync(modSrc, 'extern "C" __declspec(dllexport) int holdmod(void) { return 7; }\n');
    const modDll = path.join(base, 'holdmod.dll');
    const dll = spawnSync(gxx, ['-std=c++20', '-O2', '-shared', '-o', modDll, modSrc], { encoding: 'utf8' });
    if (dll.status !== 0) throw new Error('holdmod build failed: ' + (dll.stderr || dll.stdout || ''));

    await checkAsync('uninstaller: hidden app and updater windows close gracefully, folder is removed', async () => {
        const target = makeTarget('u-graceful');
        const log = path.join(base, 'u-graceful.log');
        copyFile(qaUninstaller, path.join(target, 'ATC24Uninstaller.exe'));
        copyFile(holder, path.join(target, 'lockapp.exe'));
        copyFile(holder, path.join(target, 'lockupd.exe'));
        const app = start(path.join(target, 'lockapp.exe'), ['--class', 'ATC24RadarMainWindow', '--mode', 'close'], target);
        const upd = start(path.join(target, 'lockupd.exe'), ['--class', 'ATC24RadarUpdaterWindow', '--mode', 'command'], target);
        await sleep(600);
        const code = await run(path.join(target, 'ATC24Uninstaller.exe'), ['--quiet', '--target', target, '--log', log], target);
        const text = logText(log);
        assert(code === 0, 'exit=' + code + ' log=' + text);
        expect(text.includes('closed gracefully: lockapp.exe'), 'lockapp not closed gracefully: ' + text);
        expect(text.includes('closed gracefully: lockupd.exe'), 'lockupd not closed gracefully: ' + text);
        expect(text.includes('result=ok'), 'result not ok: ' + text);
        expect(await gone(app, 2000) && await gone(upd, 2000), 'lockers still alive');
        expect(await waitFor(() => !fs.existsSync(target), 10000), 'target folder still exists');
    });

    await checkAsync('uninstaller: stuck copies are terminated and the folder is removed', async () => {
        const target = makeTarget('u-stuck');
        const log = path.join(base, 'u-stuck.log');
        copyFile(qaUninstaller, path.join(target, 'ATC24Uninstaller.exe'));
        copyFile(holder, path.join(target, 'lockapp.exe'));
        copyFile(holder, path.join(target, 'lockupd.exe'));
        const app = start(path.join(target, 'lockapp.exe'), ['--class', 'ATC24RadarMainWindow', '--mode', 'ignore'], target);
        const upd = start(path.join(target, 'lockupd.exe'), ['--class', 'ATC24RadarUpdaterWindow', '--mode', 'ignore'], target);
        await sleep(600);
        const code = await run(path.join(target, 'ATC24Uninstaller.exe'), ['--quiet', '--target', target, '--log', log], target);
        const text = logText(log);
        assert(code === 0, 'exit=' + code + ' log=' + text);
        expect(text.includes('terminated: lockapp.exe'), 'lockapp not terminated: ' + text);
        expect(text.includes('terminated: lockupd.exe'), 'lockupd not terminated: ' + text);
        expect(text.includes('result=ok'), 'result not ok: ' + text);
        expect(await gone(app, 2000) && await gone(upd, 2000), 'lockers still alive');
        expect(await waitFor(() => !fs.existsSync(target), 10000), 'target folder still exists');
    });

    await checkAsync('uninstaller: externally held file is named with its program and stays blocked', async () => {
        const target = makeTarget('u-blocked', (dir) => {
            fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'data', 'held.dat'), 'locked');
        });
        const log = path.join(base, 'u-blocked.log');
        copyFile(qaUninstaller, path.join(target, 'ATC24Uninstaller.exe'));
        const ext = path.join(base, 'ext-u');
        copyFile(holder, path.join(ext, 'lock_holder.exe'));
        const lock = start(path.join(ext, 'lock_holder.exe'), ['--hold', path.join(target, 'data', 'held.dat'), '--mode', 'ignore'], ext);
        await sleep(700);
        const code = await run(path.join(target, 'ATC24Uninstaller.exe'), ['--quiet', '--target', target, '--log', log], target);
        const text = logText(log);
        assert(code === 1, 'exit=' + code + ' log=' + text);
        expect(text.includes('leftover: ') && text.includes('held.dat'), 'leftover does not name held.dat: ' + text);
        expect(/lock_holder\.exe \(PID \d+\)/.test(text), 'blocking program is not named: ' + text);
        expect(text.includes('result=blocked'), 'result not blocked: ' + text);
        expect(fs.existsSync(path.join(target, 'data', 'held.dat')), 'held.dat should remain while blocked');
        stop(lock);
        await gone(lock, 2000);
    });

    await checkAsync('uninstaller: loaded module is renamed aside and reported for later removal', async () => {
        const target = makeTarget('u-module');
        const log = path.join(base, 'u-module.log');
        copyFile(qaUninstaller, path.join(target, 'ATC24Uninstaller.exe'));
        copyFile(modDll, path.join(target, 'holdmod.dll'));
        const ext = path.join(base, 'ext-dll');
        copyFile(holder, path.join(ext, 'lock_holder.exe'));
        const locker = start(path.join(ext, 'lock_holder.exe'), ['--load', path.join(target, 'holdmod.dll'), '--mode', 'ignore'], ext);
        await sleep(700);
        const code = await run(path.join(target, 'ATC24Uninstaller.exe'), ['--quiet', '--target', target, '--log', log], target);
        const text = logText(log);
        expect(code === 0 || code === 1, 'exit=' + code + ' log=' + text);
        const scheduled = text.includes('scheduled for deletion after restart: holdmod.dll');
        const renamed = text.includes('holdmod.dll.old');
        expect(scheduled || renamed, 'rename-aside not recorded: ' + text);
        expect(await waitFor(() => !fs.existsSync(path.join(target, 'holdmod.dll')), 10000), 'original module still present');
        expect(await waitFor(() => fs.existsSync(path.join(target, 'holdmod.dll.old')), 4000), 'renamed holdmod.dll.old missing');
        if (scheduled) assert(code === 0, 'scheduled run should exit 0, got ' + code);
        stop(locker);
        await gone(locker, 2000);
        console.log('        (elevated=' + scheduled + ', exit=' + code + ')');
    });

    await checkAsync('installer: running app and updater windows close gracefully, v10.0.0 files land', async () => {
        const pkg = makePkg('i-pkg');
        const target = path.join(base, 'i-graceful');
        fs.mkdirSync(target, { recursive: true });
        const log = path.join(base, 'i-graceful.log');
        copyFile(holder, path.join(target, 'lockapp.exe'));
        copyFile(holder, path.join(target, 'lockupd.exe'));
        const app = start(path.join(target, 'lockapp.exe'), ['--class', 'ATC24RadarMainWindow', '--mode', 'close'], target);
        const upd = start(path.join(target, 'lockupd.exe'), ['--class', 'ATC24RadarUpdaterWindow', '--mode', 'command'], target);
        await sleep(600);
        const code = await run(path.join(pkg, 'qa-installer.exe'), ['--qa-install', target, '--qa-log', log], pkg);
        const text = logText(log);
        assert(code === 0, 'exit=' + code + ' log=' + text);
        expect(text.includes('closed gracefully: ') && text.includes('lockapp.exe'), 'lockapp not closed gracefully: ' + text);
        expect(text.includes('lockupd.exe'), 'lockupd not closed gracefully: ' + text);
        expect(text.includes('qa-install result=ok version=10.0.0'), 'result missing: ' + text);
        expect(await gone(app, 2000) && await gone(upd, 2000), 'lockers still alive');
        verifyInstalled(target);
    });

    await checkAsync('installer: stuck copies are force-closed after the grace timeout and v10.0.0 files land', async () => {
        const pkg = path.join(base, 'i-pkg');
        const target = path.join(base, 'i-stuck');
        fs.mkdirSync(target, { recursive: true });
        const log = path.join(base, 'i-stuck.log');
        copyFile(holder, path.join(target, 'lockapp.exe'));
        copyFile(holder, path.join(target, 'lockupd.exe'));
        const app = start(path.join(target, 'lockapp.exe'), ['--class', 'ATC24RadarMainWindow', '--mode', 'ignore'], target);
        const upd = start(path.join(target, 'lockupd.exe'), ['--class', 'ATC24RadarUpdaterWindow', '--mode', 'ignore'], target);
        await sleep(600);
        const code = await run(path.join(pkg, 'qa-installer.exe'), ['--qa-install', target, '--qa-log', log], pkg);
        const text = logText(log);
        assert(code === 0, 'exit=' + code + ' log=' + text);
        expect(text.includes('force-closed: ') && text.includes('lockapp.exe') && text.includes('lockupd.exe'), 'force close not logged: ' + text);
        expect(text.includes('qa-install result=ok version=10.0.0'), 'result missing: ' + text);
        expect(await gone(app, 2000) && await gone(upd, 2000), 'lockers still alive');
        verifyInstalled(target);
    });

    await checkAsync('installer: externally locked target file fails with the file and program named', async () => {
        const pkg = path.join(base, 'i-pkg');
        const target = path.join(base, 'i-blocked');
        fs.mkdirSync(target, { recursive: true });
        for (const f of fs.readdirSync(packageDir)) copyFile(path.join(packageDir, f), path.join(target, f));
        const log = path.join(base, 'i-blocked.log');
        const ext = path.join(base, 'ext-i');
        copyFile(holder, path.join(ext, 'lock_holder.exe'));
        const lock = start(path.join(ext, 'lock_holder.exe'), ['--hold', path.join(target, 'ATC24RadarUpdater.exe'), '--mode', 'ignore'], ext);
        await sleep(700);
        const code = await run(path.join(pkg, 'qa-installer.exe'), ['--qa-install', target, '--qa-log', log], pkg);
        const text = logText(log);
        assert(code === 2, 'exit=' + code + ' log=' + text);
        expect(text.includes('replace failed: ') && text.includes('ATC24RadarUpdater.exe'), 'locked file not named: ' + text);
        expect(/lock_holder\.exe \(PID \d+\)/.test(text), 'locking program not named: ' + text);
        expect(text.includes('key=files_locked'), 'error key not files_locked: ' + text);
        expect(text.includes('Close that program, then click TRY AGAIN.'), 'no actionable instruction: ' + text);
        stop(lock);
        await gone(lock, 2000);
    });
} finally {
    for (const child of children) stop(child);
    await sleep(400);
    const evidence = process.env.ATC24_LOCK_EVIDENCE;
    if (evidence) {
        fs.mkdirSync(evidence, { recursive: true });
        for (const name of fs.readdirSync(base)) {
            if (name.endsWith('.log')) fs.copyFileSync(path.join(base, name), path.join(evidence, name));
        }
    }
    rmrf(base);
}
console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
