#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpSource, tokenFileContent, webAssetToken, webModuleFiles } from './asset-token.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokenFile = path.join(root, 'inc', 'web-asset-token.php');
const token = webAssetToken();
const checkOnly = process.argv.includes('--check');
const stale = [];
let changed = 0;

for (const file of webModuleFiles()) {
    const before = fs.readFileSync(file, 'utf8');
    const after = bumpSource(before, token);
    if (after !== before) {
        if (checkOnly) stale.push(path.relative(root, file));
        else {
            fs.writeFileSync(file, after);
            changed += 1;
        }
    }
}

const tokenNow = fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8') : '';
if (tokenNow !== tokenFileContent(token)) {
    if (checkOnly) stale.push('inc/web-asset-token.php');
    else {
        fs.writeFileSync(tokenFile, tokenFileContent(token));
        changed += 1;
    }
}

if (checkOnly) {
    if (stale.length) {
        console.error('stale web asset versions (run node tools/bump-web-assets.mjs):');
        for (const row of stale.slice(0, 20)) console.error('  ' + row);
        process.exit(1);
    }
    console.log('web asset version ' + token + ' matches every module import');
    process.exit(0);
}

console.log('web asset version ' + token + '; updated ' + changed + ' file(s)');
