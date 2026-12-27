import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function skipName(name) {
    return name.startsWith('.') || name.endsWith('.backup') || name.endsWith('.bak');
}

function walk(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skipName(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

function sortPaths(files) {
    return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function webModuleFiles() {
    const files = [];
    for (const dir of ['src', 'public']) {
        for (const file of walk(path.join(root, dir))) {
            if (file.endsWith('.js')) files.push(file);
        }
    }
    return sortPaths(files);
}

export function webAssetFiles() {
    return webModuleFiles();
}

export function bumpSource(src, token) {
    let out = src.replace(
        /(from\s*['"])(\.\.?\/[^'"]+\.js)(?:\?v=[0-9A-Za-z]+)?(['"])/g,
        `$1$2?v=${token}$3`
    );
    out = out.replace(
        /(import\(\s*['"])(\.\.?\/[^'"]+\.js)(?:\?v=[0-9A-Za-z]+)?(['"]\s*\))/g,
        `$1$2?v=${token}$3`
    );
    out = out.replace(/(\.(?:js|css))\?v=[0-9A-Za-z]+/g, `$1?v=${token}`);
    return out;
}

export function tokenFileContent(token) {
    return `<?php\nreturn '${token}';\n`;
}

export function webAssetToken() {
    const hash = crypto.createHash('sha256');
    for (const file of webAssetFiles()) {
        const rel = path.relative(root, file).replace(/\\/g, '/');
        hash.update(rel);
        hash.update('\0');
        if (rel.endsWith('.js')) {
            const normalized = bumpSource(fs.readFileSync(file, 'utf8'), 'TOKEN').replace(/\?v=TOKEN/g, '');
            hash.update(normalized);
        } else {
            hash.update(fs.readFileSync(file));
        }
        hash.update('\0');
    }
    const digest = hash.digest('hex').slice(0, 12);
    return (parseInt(digest, 16) % 900000000 + 100000000).toString();
}
