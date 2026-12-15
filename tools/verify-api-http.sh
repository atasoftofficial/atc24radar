#!/usr/bin/env bash
# Local HTTP smoke test for the public API.
#
# Expects `php -S 127.0.0.1:8137 tools/dev-router.php` running with
# ATASOFT_ENV=test and ATASOFT_DB_PATH pointing at storage/api-verify.sqlite,
# seeded by tools/seed-api-http.php.

set -u
BASE="http://127.0.0.1:8137"
TMP="storage/api-http-tmp"
mkdir -p "$TMP"
PASS=0
FAIL=0

check() {
    local ok="$1" label="$2" detail="${3:-}"
    if [ "$ok" = "1" ]; then
        PASS=$((PASS + 1))
        printf '  ok   %s\n' "$label"
    else
        FAIL=$((FAIL + 1))
        printf '  FAIL %s%s\n' "$label" "${detail:+ — $detail}"
    fi
}

# req METHOD PATH ORIGIN: sets STATUS and writes body/headers to $TMP.
req() {
    local method="$1" path="$2" origin="${3:-}"
    local args=(-sS -X "$method" -o "$TMP/body" -D "$TMP/headers" -w '%{http_code}')
    if [ -n "$origin" ]; then
        args+=(-H "Origin: $origin")
    fi
    STATUS=$(curl "${args[@]}" "$BASE$path" || echo "000")
}

body_has() { grep -q "$1" "$TMP/body"; }
header_has() { grep -qi "$1" "$TMP/headers"; }

echo "== Unauthorised and unknown routes =="
req GET /api/acft-data
check "$([ "$STATUS" = "401" ] && echo 1)" "no Origin answers 401" "status=$STATUS"
check "$(body_has UNAUTHORIZED && echo 1)" "error code UNAUTHORIZED"
req GET /api/acft-data "https://unknown.example"
check "$([ "$STATUS" = "401" ] && echo 1)" "unregistered domain answers 401" "status=$STATUS"
check "$(body_has DOMAIN_NOT_APPROVED && echo 1)" "error code DOMAIN_NOT_APPROVED"
req GET /api/acft-data "https://pending.example"
check "$([ "$STATUS" = "403" ] && echo 1)" "pending application answers 403" "status=$STATUS"
req GET /api/acft-data "https://revoked.example"
check "$([ "$STATUS" = "403" ] && echo 1)" "revoked domain answers 403" "status=$STATUS"
check "$(body_has DOMAIN_REVOKED && echo 1)" "error code DOMAIN_REVOKED"
req GET /api/acft-data "https://banned.example"
check "$([ "$STATUS" = "403" ] && echo 1)" "banned domain answers 403" "status=$STATUS"
check "$(body_has TEMPORARILY_BANNED && echo 1)" "error code TEMPORARILY_BANNED"
req GET /api/nope
check "$([ "$STATUS" = "404" ] && echo 1)" "unknown endpoint answers 404" "status=$STATUS"
check "$(body_has NOT_FOUND && echo 1)" "error code NOT_FOUND"
req POST /api/acft-data "https://alpha.example"
check "$([ "$STATUS" = "405" ] && echo 1)" "POST is refused with 405" "status=$STATUS"
check "$(header_has '^Allow:' && echo 1)" "Allow header present"

echo "== Data endpoints =="
req GET /api/acft-data "https://alpha.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "aircraft returns 200" "status=$STATUS"
check "$(header_has 'content-type: application/json' && echo 1)" "aircraft content type"
check "$(header_has 'cache-control:.*no-cache' && header_has '^etag:' && echo 1)" "responses revalidate with an ETag"
php -r '$d=json_decode(file_get_contents($argv[1]),true); if(!is_array($d)||$d===[]){exit(1);} foreach($d as $row){ if(!array_key_exists("flightPlan",$row)){exit(2);} if($row["flightPlan"]!==null){$a=strtolower(trim((string)$row["playerName"]));$b=strtolower(trim((string)$row["flightPlan"]["robloxName"]));if($a===""||$a!==$b){exit(3);} } }' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "aircraft JSON and matching invariant"

req GET /api/acft-data "https://alpha.example"
check "$([ "$STATUS" = "429" ] && echo 1)" "second immediate request is rate limited" "status=$STATUS"
check "$(body_has RATE_LIMITED && echo 1)" "error code RATE_LIMITED"
check "$(body_has retry_after && echo 1)" "retry_after is present"
check "$(header_has '^Retry-After:' && echo 1)" "Retry-After header present"

req GET /api/controllers "https://alpha.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "another endpoint is not blocked by the aircraft interval" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(is_array($d)&&array_is_list($d)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "independent endpoint response is a JSON array"
req GET /api/controllers "https://alpha.example"
check "$([ "$STATUS" = "429" ] && echo 1)" "the same endpoint is independently rate limited" "status=$STATUS"

req GET /api/controllers "https://beta.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "controllers returns 200" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(is_array($d)&&array_is_list($d)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "controllers is a JSON array"

req GET /api/atis "https://gamma.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "atis returns 200" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(is_array($d)&&array_is_list($d)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "atis is a JSON array"

req GET /api/fpls "https://delta.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "fpls returns 200" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(is_array($d)&&array_is_list($d)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "fpls is a JSON array"

echo "== Airport filters =="
sleep 2.2
req GET /api/dep/IRFD "https://delta.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "departures return 200" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); if(!is_array($d)||!array_is_list($d)){exit(1);} foreach($d as $p){ if(strtoupper(trim((string)($p["departing"]??"")))!=="IRFD"){exit(2);} }' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "departures contain only that airport"
sleep 2.2
req GET /api/arr/IRFD "https://delta.example"
check "$([ "$STATUS" = "200" ] && echo 1)" "arrivals return 200" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); if(!is_array($d)||!array_is_list($d)){exit(1);} foreach($d as $p){ if(strtoupper(trim((string)($p["arriving"]??"")))!=="IRFD"){exit(2);} }' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "arrivals contain only that airport"
sleep 2.2
req GET /api/dep/TOOLONG "https://delta.example"
check "$([ "$STATUS" = "400" ] && echo 1)" "invalid ICAO answers 400" "status=$STATUS"
check "$(body_has INVALID_AIRPORT && echo 1)" "error code INVALID_AIRPORT"

echo "== Health =="
req GET /api/health
check "$([ "$STATUS" = "200" ] && echo 1)" "health answers without Origin" "status=$STATUS"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(is_array($d)&&array_key_exists("upstream",$d)&&array_key_exists("state",$d)&&array_key_exists("queue",$d)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "health shape includes upstream/state/queue"
php -r '$d=json_decode(file_get_contents($argv[1]),true); exit(isset($d["state"])&&in_array($d["state"],["online","degraded","down"],true)?0:1);' "$TMP/body"
check "$([ $? = 0 ] && echo 1)" "health state is a known value"

echo "== Pages and file protection =="
req GET /api/docs
check "$([ "$STATUS" = "200" ] && echo 1)" "documentation is public" "status=$STATUS"
check "$(body_has 'ATC24Radar API' && echo 1)" "documentation renders"
req GET /api/
check "$([ "$STATUS" = "200" ] && echo 1)" "API landing renders" "status=$STATUS"
check "$(body_has 'The radar feed' && echo 1)" "landing has its headline"

req GET /api/register
check "$([ "$STATUS" = "302" ] && echo 1)" "register requires sign-in" "status=$STATUS"
check "$(header_has '^location: /login' && echo 1)" "register redirects to login"
req GET /api/my-apps
check "$([ "$STATUS" = "302" ] && echo 1)" "my-apps requires sign-in" "status=$STATUS"
check "$(header_has '^location: /login' && echo 1)" "my-apps redirects to login"

req GET /api/config/config.php
check "$([ "$STATUS" = "403" ] && echo 1)" "api/config is not reachable" "status=$STATUS"
req GET /api/storage/index.php
check "$([ "$STATUS" = "403" ] && echo 1)" "api/storage is not reachable" "status=$STATUS"
req GET /api/register.php
check "$([ "$STATUS" = "404" ] && echo 1)" "PHP extension is hidden" "status=$STATUS"
req GET /api/assets/dashboard.css
check "$([ "$STATUS" = "200" ] && echo 1)" "dashboard CSS is served" "status=$STATUS"
check "$(header_has 'content-type: text/css' && echo 1)" "CSS content type"

echo "== Server-Sent Events =="
curl -sS -N --max-time 4 -H "Origin: https://alpha.example" -D "$TMP/sse-headers" "$BASE/api/sse/acft-data" -o "$TMP/sse" 2>/dev/null || true
check "$(grep -qi 'content-type: text/event-stream' "$TMP/sse-headers" && echo 1)" "SSE content type"
check "$(grep -q '^event: aircraft' "$TMP/sse" && echo 1)" "SSE sends aircraft events"
check "$(grep -q '^event: status' "$TMP/sse" && echo 1)" "SSE sends a status event"
check "$(grep -q '^event: controllers' "$TMP/sse" && echo 1)" "SSE sends controllers on the same connection"
check "$(grep -q '^event: atis' "$TMP/sse" && echo 1)" "SSE sends ATIS on the same connection"
check "$(grep -q '^event: flightplans' "$TMP/sse" && echo 1)" "SSE sends flight plans on the same connection"
check "$(grep -q '^retry:' "$TMP/sse" && echo 1)" "SSE sends a reconnect hint"
check "$(grep -qi 'x-accel-buffering: no' "$TMP/sse-headers" && echo 1)" "SSE disables proxy buffering"

echo
echo "----------------------------------------"
echo "passed: $PASS   failed: $FAIL"
[ "$FAIL" = "0" ]
