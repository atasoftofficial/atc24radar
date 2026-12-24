// =============================================================================
// ATASOFT ATC24 Radar - chat position and 24-hour retention regression test.
//
// Two bugs are covered:
//   1. /api-chat.php returned position label strings while /api-state.php and
//      the page payload returned claim objects. The 2 s chat poll replaced
//      state.positions with strings, updateIdentity() read `.label` off them,
//      and a controller who claimed a seat after the page loaded was told to
//      claim a position and could not send.
//   2. chat messages were kept for seven days and the API exposed all of them.
//      The product rule is a rolling 24 hours: the read is filtered and the
//      storage prune deletes older rows.
//
// The PHP part uses the real bootstrap and the real SQLite schema in a
// throwaway file, then inserts one row just inside the window and one just
// outside it.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const chatSrc = read('src/chat.js');
// /api-chat.php delegates to the shared chat endpoint; both files make the contract.
const apiChatSrc = read('api-chat.php') + '\n' + read('inc/auth/chat-endpoint.php');
const dbSrc = read('inc/auth/db.php');
const positionsSrc = read('inc/auth/positions.php');

const failures = [];
let checks = 0;
function ok(condition, message) {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${message}`);
    } else {
        failures.push(message);
        console.log(`  FAIL ${message}`);
    }
}

// --- 1. the client accepts both position shapes and never blocks on stale state
ok(/const CHAT_RETENTION_SECONDS = 24 \* 60 \* 60;/.test(chatSrc),
    'chat.js has no 24 h retention constant');
ok(chatSrc.includes('function positionLabel(position)'),
    'chat.js has no position-label normalizer');
ok(chatSrc.includes('state.positions.map(positionLabel)'),
    'chat.js still reads .label directly off every position shape');
ok(chatSrc.includes('state.canSend = labels.length > 0 || state.serverCanSend;'),
    'chat.js does not fall back to the server can_send answer');
ok(chatSrc.includes('state.serverCanSend = Boolean(data.can_send);'),
    'the chat poll does not record the server can_send answer');
ok(!/if \(!state\.canSend\) \{/.test(chatSrc),
    'sendMessage still rejects a message from the previous poll');
ok(chatSrc.includes('inputEl.disabled = state.sending;'),
    'the composer is still disabled by a stale position answer');
ok(chatSrc.includes('inputEl.disabled = false;'),
    'the composer is not re-enabled after a refused send');
ok(chatSrc.includes('state.serverNow = Number(data.server_time)'),
    'chat.js does not track the server clock for the 24 h window');
ok(chatSrc.includes('Number(message.created_at) >= cutoff'),
    'rendered messages are not filtered to the last 24 h');
ok(chatSrc.includes('state.messages[scope] = state.messages[scope].filter('),
    'the open-tab message copy is not pruned to the 24 h window');

// --- 2. the API returns one shape everywhere and the read/prune enforce 24 h
ok(apiChatSrc.includes("'positions' => $claims,"),
    'api-chat.php still flattens positions to label strings');
ok(apiChatSrc.includes('atasoft_auth_prune_chat();'),
    'api-chat.php never prunes the 24 h window on a post');
ok(dbSrc.includes('const ATASOFT_CHAT_RETENTION_SECONDS = 86400;'),
    'db.php has no 24 h chat retention constant');
ok(dbSrc.includes('CREATE INDEX IF NOT EXISTS chat_created_idx'),
    'chat_messages has no created_at index for the retention query');
ok(dbSrc.includes('function atasoft_auth_prune_chat(): void'),
    'db.php has no chat-only prune helper');
ok(!/7 \* 86400/.test(dbSrc),
    'db.php still keeps chat messages for seven days');
ok(positionsSrc.includes('$cutoff = time() - ATASOFT_CHAT_RETENTION_SECONDS;'),
    'the chat read has no 24 h cutoff');
ok(positionsSrc.includes("$where .= ' AND m.created_at >= ?';"),
    'the chat read does not filter by created_at');

// --- 3. real SQLite behavior: old row hidden and deleted, fresh row kept
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-chat-test-'));
const dbPath = path.join(tmp, 'auth.sqlite');
const phpPath = path.join(tmp, 'check.php');
const php = `<?php
putenv('ATASOFT_DB_PATH=' . $argv[1]);
require $argv[2] . '/inc/auth/bootstrap.php';
$pdo = atasoft_auth_db();
$now = time();
$pdo->prepare('INSERT INTO users (discord_id, username, created_at, updated_at) VALUES (?, ?, ?, ?)')
    ->execute(['chat-test-user', 'tester', $now, $now]);
$uid = (int) $pdo->lastInsertId();
$insert = $pdo->prepare('INSERT INTO chat_messages
    (scope, group_key, airport, position, label, user_id, display_name, body, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
$insert->execute(['global', '', '', '', '', $uid, 'tester', 'outside window', $now - 86401]);
$insert->execute(['global', '', '', '', '', $uid, 'tester', 'inside window', $now - 60]);
$visible = atasoft_auth_chat_messages(['id' => $uid, 'roblox_name' => 'tester'], 'global', 0);
$bodies = array_values(array_map(static function (array $row): string {
    return (string) $row['body'];
}, $visible));
atasoft_auth_prune();
$left = (int) $pdo->query('SELECT COUNT(*) FROM chat_messages')->fetchColumn();
echo json_encode([
    'visible' => $bodies,
    'left' => $left,
    'retention' => ATASOFT_CHAT_RETENTION_SECONDS,
]);
`;

try {
    fs.writeFileSync(phpPath, php);
    const output = execFileSync('php', [phpPath, dbPath, root], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const line = output.trim().split(/\r?\n/).filter(Boolean).pop();
    const result = JSON.parse(line);
    ok(result.retention === 86400,
        `the retention constant is ${result.retention}, expected 86400`);
    ok(result.visible.includes('inside window') && !result.visible.includes('outside window'),
        `the read window returned ${JSON.stringify(result.visible)}`);
    ok(result.left === 1,
        `the prune left ${result.left} row(s), expected only the fresh one`);
} catch (error) {
    failures.push(`PHP retention check crashed: ${error.message}`);
    console.log(`  FAIL PHP retention check crashed: ${error.message}`);
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('');
if (failures.length) {
    console.log(`FAIL (${failures.length})`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exit(1);
}
console.log(`PASS - ${checks} assertion(s)`);
