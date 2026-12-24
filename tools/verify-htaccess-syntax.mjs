// Turn 30: .htaccess syntax gate. Apache/LiteSpeed invalidates the WHOLE
// .htaccess file on one bad directive, unknown flag or bad regex, and every
// request in that directory (static files and ErrorDocument included) gets a
// 500. This script checks every deployed .htaccess in the repository against
// the Apache 2.4 / LiteSpeed allow-list (no php_value/php_flag, no [AND]
// RewriteCond flag, balanced sections, existing ErrorDocument targets,
// compilable regexes) so the site-wide 500 regression cannot come back.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0, failed = 0;
function check(name, ok, detail = '') {
    checks++;
    if (ok) console.log('PASS ' + name + (detail ? ' :: ' + detail : ''));
    else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// RewriteCond flags accepted by Apache 2.4 cmd_rewritecond_setflag()
// (nocase|NC, ornext|OR, novary|NV). "AND" is NOT a flag: conditions are
// ANDed by default, and an unknown flag fails the whole file.
const COND_FLAGS = new Set(['NC', 'NOCASE', 'OR', 'ORNEXT', 'NV', 'NOVARY']);
const RULE_FLAGS_NOARG = new Set(['B', 'BNEQ', 'BNP', 'C', 'CHAIN', 'DPI', 'E', 'END', 'F', 'FORBIDDEN', 'G', 'GONE', 'H', 'HANDLER',
    'L', 'LAST', 'N', 'NEXT', 'NC', 'NOCASE', 'NE', 'NOESCAPE', 'NS', 'NOSUBREQ', 'PT', 'PASSTHROUGH', 'QSA', 'QSAPPEND', 'QSD',
    'QSDISCARD', 'R', 'REDIRECT', 'S', 'SKIP', 'T', 'TYPE', 'UNC', 'UNSAFE_ALLOW3F', 'UNSAFE_PREFIXSTAT']);
const RULE_FLAGS_ARG = new Set(['R', 'REDIRECT', 'E', 'ENV', 'H', 'HANDLER', 'S', 'SKIP', 'T', 'TYPE', 'CO', 'COOKIE']);
const KNOWN_DIRECTIVES = new Set([
    'DirectoryIndex', 'Options', 'AddDefaultCharset', 'AddType', 'AddHandler', 'ErrorDocument', 'Header', 'Require', 'Deny',
    'Allow', 'Order', 'RewriteEngine', 'RewriteBase', 'RewriteCond', 'RewriteRule', 'Files', 'FilesMatch', 'IfModule', 'IfDefine',
    'DirectorySlash',
]);
const BLOCK_DIRECTIVES = new Set(['Files', 'FilesMatch', 'IfModule', 'IfDefine']);

const targets = [];
function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name.startsWith('.pkg-')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === '.htaccess') targets.push(p);
    }
}
walk(root);
targets.sort();

let totalCondFlagErrors = 0, totalDirectiveErrors = 0, totalRegexErrors = 0;
for (const file of targets) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    const raw = fs.readFileSync(file);
    const text = raw.toString('utf8');
    const lines = text.split(/\r?\n/);
    const depth = [];
    const problems = [];
    const errDoc = [];
    const conds = [];
    let sawAndFlag = false;
    lines.forEach((line, idx) => {
        const n = idx + 1;
        if (idx === 0 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) problems.push(`L${n}: UTF-8 BOM before first line`);
        const t = line.trim();
        if (!t || t.startsWith('#')) return;
        if (line.includes('\t')) problems.push(`L${n}: tab character`);
        if (/[^\x00-\x7F]/.test(line)) problems.push(`L${n}: non-ASCII character in an active line`);
        if (((line.match(/"/g) || []).length % 2) !== 0) problems.push(`L${n}: unbalanced double quotes`);
        if (/^(php_value|php_flag|php_admin_value|php_admin_flag)\b/i.test(t)) problems.push(`L${n}: ${t.split(/\s/)[0]} is not allowed on LiteSpeed/Apache shared hosts`);
        if (/^<\/[A-Za-z]+>$/.test(t)) {
            const name = t.slice(2, -1);
            if (!depth.length || depth[depth.length - 1] !== name) problems.push(`L${n}: unexpected </${name}>`);
            else depth.pop();
            return;
        }
        const open = t.match(/^<([A-Za-z]+)(?:\s+[^>]*)?>$/);
        if (open) {
            if (!BLOCK_DIRECTIVES.has(open[1])) problems.push(`L${n}: unknown section <${open[1]}>`);
            depth.push(open[1]);
            return;
        }
        const word = t.split(/\s+/)[0];
        if (!KNOWN_DIRECTIVES.has(word)) { problems.push(`L${n}: unknown directive '${word}'`); return; }
        const flagMatch = t.match(/\[([^\]]*)\]\s*$/);
        if (word === 'RewriteCond') {
            const flags = flagMatch ? flagMatch[1].split(',').map((f) => f.trim().toUpperCase()).filter(Boolean) : [];
            for (const f of flags) {
                if (!COND_FLAGS.has(f)) {
                    problems.push(`L${n}: unknown RewriteCond flag '${f}' (Apache accepts NC, OR, NV only; conditions are ANDed by default)`);
                    if (f === 'AND') sawAndFlag = true;
                }
            }
            conds.push({ n, flags });
            const m = t.match(/^RewriteCond\s+\S+\s+(.+?)\s+(?:\[[^\]]*\])?$/);
            if (m) {
                let pat = m[1];
                if (pat.startsWith('!')) pat = pat.slice(1);
                if (!/^(?:-f|-d|-s|-l|-x|-F|-U|-[a-z]{1,2}|\d{3}|<|>|=|!=|<=|>=)$/.test(pat)) {
                    try { new RegExp(pat); } catch (err) { problems.push(`L${n}: bad RewriteCond regex (${err.message})`); totalRegexErrors++; }
                }
            }
        } else if (word === 'RewriteRule') {
            const parts = t.match(/^RewriteRule\s+(\S+)\s+(\S+)(?:\s+\[([^\]]*)\])?$/);
            if (!parts) problems.push(`L${n}: malformed RewriteRule`);
            else {
                try { new RegExp(parts[1]); } catch (err) { problems.push(`L${n}: bad RewriteRule regex (${err.message})`); totalRegexErrors++; }
                const flags = (parts[3] || '').split(',').map((f) => f.trim()).filter(Boolean);
                for (const f of flags) {
                    const name = f.split('=')[0].toUpperCase();
                    if (name === 'R' && f.includes('=')) {
                        const code = (f.split('=')[1] || '').trim();
                        if (!/^(2|3|4|5)\d\d$/.test(code) && code.toUpperCase() !== 'PERMANENT' && code.toUpperCase() !== 'TEMP') problems.push(`L${n}: bad R= status '${code}'`);
                    } else if (RULE_FLAGS_ARG.has(name) && !f.includes('=')) problems.push(`L${n}: RewriteRule flag '${f}' needs an argument`);
                    else if (!RULE_FLAGS_NOARG.has(name) && !RULE_FLAGS_ARG.has(name)) problems.push(`L${n}: unknown RewriteRule flag '${f}'`);
                }
            }
            conds.length = 0;
        } else if (word === 'ErrorDocument') {
            const m = t.match(/^ErrorDocument\s+(\d{3})\s+(\S+)$/);
            if (!m) problems.push(`L${n}: malformed ErrorDocument`);
            else {
                const code = Number(m[1]);
                if (code < 400 || code > 599) problems.push(`L${n}: ErrorDocument code ${code} out of range`);
                if (m[2].startsWith('/')) {
                    const target = path.join(root, m[2].replace(/^\/+/, ''));
                    if (!fs.existsSync(target)) problems.push(`L${n}: ErrorDocument target ${m[2]} does not exist in the repo`);
                    else errDoc.push(m[2]);
                }
            }
        } else if (word === 'Header') {
            if (!/^Header\s+(?:always\s+)?(?:set|add|append|unset|setifempty)\s+/i.test(t)) problems.push(`L${n}: malformed Header`);
        } else if (word === 'DirectorySlash') {
            if (!/^DirectorySlash\s+(On|Off)$/i.test(t)) problems.push(`L${n}: malformed DirectorySlash`);
        }
    });
    if (depth.length) problems.push(`unclosed section(s): ${depth.join(', ')}`);
    if (sawAndFlag || problems.some((p) => p.includes('RewriteCond flag'))) totalCondFlagErrors++;
    if (problems.some((p) => p.includes('directive') || p.includes('section') || p.includes('BOM') || p.includes('php_'))) totalDirectiveErrors++;
    check(`.htaccess syntax: ${rel} (${lines.length} lines, ${problems.length} problem(s))`, problems.length === 0, problems.slice(0, 3).join(' | '));
}

const rootHt = fs.readFileSync(path.join(root, '.htaccess'), 'utf8');
check('root .htaccess: no [NC,AND] / unknown AND RewriteCond flag (site-wide 500 cause)', !/\[[^\]]*\bAND\b[^\]]*\]/.test(rootHt) && totalCondFlagErrors === 0);
check('root .htaccess: Mozilla + HTTP-library UA rule is still an AND of two conditions', /RewriteCond %\{HTTP_USER_AGENT\} Mozilla\/ \[NC\]\s*\n\s*RewriteCond %\{HTTP_USER_AGENT\} \(curl\|wget\|/.test(rootHt));
const theReqLine = 'RewriteCond %{THE_REQUEST} \\s/+[^?\\s]+\\.php[\\s?] [NC]';
check('root .htaccess: .php -> clean URL 301 is gated by THE_REQUEST (no loop after internal rewrite)', rootHt.includes(theReqLine) && rootHt.indexOf(theReqLine) < rootHt.indexOf('RewriteRule ^(.+?)\\.php$ /$1 [R=301,L,QSA]'));
// Behaviour proof of the THE_REQUEST gate: the original request GET /about.php
// matches (301 to /about), but the second pass after /about was rewritten to
// about.php keeps THE_REQUEST as GET /about, so it does not match again.
const theReqRe = /\s\/+[^?\s]+\.php[\s?]/i;
check('clean-URL loop guard: GET /about.php -> 301 once, internal rewrite of /about does not re-match', theReqRe.test('GET /about.php HTTP/1.1') && !theReqRe.test('GET /about HTTP/1.1') && !theReqRe.test('GET /about?x=1 HTTP/1.1'));
check('root .htaccess: admin/replay/atis/index .php exclusions are present', /!\^\/\(admin\|replay\|atis\|index\)\\\.php\$/.test(rootHt));
check('root .htaccess: ErrorDocument targets exist and are plain files', ['/404.html', '/403.html', '/429.html'].every((t) => fs.existsSync(path.join(root, t.slice(1)))) && !rootHt.includes('ErrorDocument 404 /index.php'));
check('all deployed .htaccess files: no php_value/php_flag/php_admin_* and no unknown directives', totalDirectiveErrors === 0 && targets.every((f) => !/^\s*php_(?:admin_)?(?:value|flag)\b/m.test(fs.readFileSync(f, 'utf8'))));
check('all deployed .htaccess files: no [AND] RewriteCond flag anywhere', targets.every((f) => !/RewriteCond[^\n]*\[[^\]]*\bAND\b/.test(fs.readFileSync(f, 'utf8'))));
check('root .htaccess error pages are the public files (404/403/429)', errDocOk(rootHt));
function errDocOk(t) {
    return /^ErrorDocument 404 \/404\.html$/m.test(t) && /^ErrorDocument 403 \/403\.html$/m.test(t) && /^ErrorDocument 429 \/429\.html$/m.test(t);
}

const rootHt2 = rootHt;
check('root .htaccess clean-URL rewrite target exists for /about, /data, /guide, /flight-planner', ['about.php', 'data.php', 'guide.php', 'flight-planner.php'].every((f) => fs.existsSync(path.join(root, f))) && rootHt2.includes('RewriteCond %{DOCUMENT_ROOT}/$1.php -f'));

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} (${checks - failed} of ${checks} htaccess syntax checks${failed ? ', ' + failed + ' failed' : ''})`);
process.exit(failed === 0 ? 0 : 1);
