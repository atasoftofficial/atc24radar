# WAF — ATASOFT ATC24 Radar

Two layers protect the site:

1. **Cloudflare edge** — volumetric DDoS, managed OWASP rules, custom
   signatures and edge rate limits. This is the layer that keeps a flood away
   from cPanel entirely. The rule template is
   [`cloudflare-waf.json`](./cloudflare-waf.json).
2. **Origin PHP gate** — `inc/waf.php`, included through
   `inc/waf-boot.php` from the two request choke points
   (`inc/auth/bootstrap.php` and `api/config/bootstrap.php`) plus the public
   status pages and the direct maintenance page. It covers the origin if the
   Cloudflare DNS record is found or the host is reached directly.

## What the origin gate does

- Resolves the real client through `inc/client-ip.php`; a direct visitor
  cannot choose its own rate-limit bucket with `CF-Connecting-IP`.
- Blocks high-confidence probes: dot paths, `.env`/`.git`/backup/SQL files,
  `wp-admin`, `phpmyadmin`, WebDAV/TRACE/PUT-style methods, request-smuggling
  header pairs, scanner user agents, SQL injection, XSS, traversal, wrapper
  and command-injection signatures. Search-crawler names are not trusted from
  the User-Agent: Googlebot, Bingbot and YandexBot pass only from a published
  IP range or after a forward-confirmed reverse DNS check.
- Refuses AI crawlers and training/answer bots by name (GPTBot, OAI-SearchBot,
  ChatGPT-User, ClaudeBot, CCBot, PerplexityBot, Bytespider, Amazonbot,
  meta-externalagent, Google-Extended and the rest of a fixed list) while
  Googlebot, Bingbot and ordinary visitors keep working. A refused request is
  answered 403 with `X-Robots-Tag: noai, noimageai` and reason `ai_crawler`.
- Rejects oversized requests before PHP reads a body: 2 MiB general, 64 KiB
  auth pages, 512 KiB `/fpl-feed.php`, 1 MiB public API.
- Applies fixed windows sized from the radar's measured traffic: 7200/min per
  IP as the flood ceiling, 3600/min per signed-in session on the app's JSON
  endpoints, 1200/min per session on ordinary form writes and 30/min per IP on
  login/consent/admin. One radar tab is about 318 requests a minute by design
  (data.php and the replay recorder once a second, chat twice per two seconds,
  ATIS/tracking/board/controllers/filed lists on slower timers), so the radar's
  own traffic can never reach a budget; eight tabs plus both auxiliary pages
  measure about 2,244.
- Counts IPv4 per host and IPv6 per /64. A residential or mobile ISP gives a
  customer a whole /64 and rotates the interface identifier, so per-address
  budgets could be reset - and bans dodged - by changing the last 64 bits.
  Sessions are budgeted separately anyway, so one household is never merged
  with another on the same ISP block.
- Twenty refusals in 15 minutes become a 5-minute ban, and only auth, write or
  global refusals are counted. A radar/polling budget notice can never ban a
  controller. Ban state is keyed by the WAF version, so an engine fix never
  inherits a stale ban.
- Exempts loopback and `ATASOFT_WAF_ALLOWLIST` entries, so local previews,
  health checks and the test suite are not rate-limited.
- Logs a JSON line per action to `storage/waf/waf.log` with the raw IP, a
  stable IP hash, the method, the path, a query-preserving URL and a reason.
  Password/token/OAuth-code/session values in that URL are replaced with
  `[redacted]`; bodies and cookies are never stored. The file is trimmed above
  2 MiB back to roughly 512 KiB, and throttle markers stop one blocked flood
  from becoming a disk-write flood.
- Prose fields (chat, remarks, descriptions, callsigns, URLs) are deliberately
  not scanned for SQL/XSS words. The endpoints escape output and use prepared
  statements; blocking the word "select" in a chat message would be a bug.

### AI crawlers

The rule is a named list, not "anything with bot in its name". Googlebot (including Image/News/InspectionTool), Bingbot and YandexBot pass
after IP verification, because the site is meant to be found by search. Other
named crawlers (SEO, social preview and non-search Google fetchers) are
refused. Blocking is checked before the injection and rate-limit work, so an
AI crawler costs one string comparison and never reaches SQLite or an upstream
fetch.

`Google-Extended` and `Applebot-Extended` are robots.txt tokens in practice:
they opt a site out of Gemini / Apple model training and are not normally sent
as a user-agent. They are in the list so a client that does send one is
refused, but they are not a substitute for a robots.txt entry, and they do not
affect Googlebot or Applebot (Search/Siri) at all. This gate is user-agent
enforcement: a crawler that lies about its name is not caught by it. The
Cloudflare template carries the same list at the edge; `ATASOFT_WAF_AI_BOTS`
adds tokens, `ATASOFT_WAF_AI_BLOCK=0` disables only this rule.

Not covered at the origin: JSON request bodies (the gate does not consume
`php://input`, which would risk the body the endpoint expects), and
volumetric floods. Cloudflare's managed rules and body inspection cover those.

### Search crawlers and the sign-in rate limit

Every page of the radar is behind the Discord login wall, so a crawler that
follows a page's `302` lands on `/login`. A normal Googlebot crawl therefore
looks exactly like a sign-in burst to a per-IP rate limit. The edge auth rule
(20 requests / 60 s / IP) answers a block - 429 by default, 403 if the rule's
response code was customised - and the origin auth budget (30/min) answers 429
right behind it. **Changing `cloudflare-waf.json` alone does nothing if the rule
is already deployed**; edit the live rule as described below.

Both layers now keep verified search crawlers out of that one budget:

- **Cloudflare** - the sign-in and dynamic-page rate-limit expressions end with
  `and not cf.bot_management.verified_bot`. Cloudflare verifies Googlebot and
  Bingbot by IP/rDNS, so a client that only copies the user-agent gets no
  exemption. Verified AI crawlers (GPTBot, ClaudeBot, ...) are still blocked by
  the AI custom rule, which runs before any rate limit.
- **Origin** - `atasoft_waf_verify_search_bot()` checks a published range or
  a forward-confirmed reverse DNS result before it raises the auth budget from
  30 to `ATASOFT_WAF_AUTH_BOT_LIMIT` (default 600/min) and the page budget from
  120 to 3,000/min. A fake `Googlebot` User-Agent gets `403` reason
  `unverified_search_bot`. The global flood ceiling, every signature rule and
  the ban escalation stay unchanged; the budget is still a fixed window, never
  unlimited.

A 403 can also come from Browser Integrity Check, Bot Fight Mode or a managed
rule challenging the crawler. **Security → Events** names the feature that
fired; fix that feature rather than allowing user agents by hand (Bot Fight
Mode cannot be skipped with a WAF rule at all).

Apply the edge fix in **Security → WAF → Rate limiting rules**: edit the
"sign-in, consent and admin" rule and append
`and not cf.bot_management.verified_bot` to its expression. If the plan's
dashboard does not offer that field, append `and not cf.client.bot` instead.
Repeat for the dynamic page ceiling rule, and append `and not cf.client.bot`
to the high-threat-score challenge rule.

Also upload `robots.txt`, `robots.php` and `sitemap.xml`: this host refuses
`.txt` files, so `/robots.txt` is routed through `robots.php` (the URL stays the
same) and the sitemap is static. Together they tell crawlers exactly which
pages are public, so a crawl no longer spends its budget on signed-in URLs.

## Deploy the origin gate

The integrations are already in the tree. Upload:

```
inc/waf.php
inc/waf-boot.php
security/waf-rules.php
security/cloudflare-waf.json
inc/public-shell.php
robots.php
api-status.php
api/v24/installer.php
api/v24/auth.php
api/v24/update.php
api/v24/status.php
inc/auth/bootstrap.php
api/config/bootstrap.php
status/index.php
status/incident.php
maintenance.php
api/docs/index.php
.htaccess
```

`storage/` must be writable (the same requirement as the SQLite session
store). The gate creates `storage/waf/` on first use.

No configuration is required: the default mode is `enforce`. For the first
24 hours on a live site, start in monitor mode, read the log, then switch:

```apache
# .htaccess or the host's PHP environment panel
SetEnv ATASOFT_WAF_MODE monitor
```

or set the same variable in cPanel's PHP environment / FPM pool. Accepted
values:

| Variable | Default | Meaning |
| --- | --- | --- |
| `ATASOFT_WAF_MODE` | `enforce` | `enforce`, `monitor` (log only), `off` |
| `ATASOFT_WAF_ALLOWLIST` | empty | comma/space separated IPs or CIDRs that bypass the gate |
| `ATASOFT_WAF_STORAGE` | `storage/waf` | counter/log directory |
| `ATASOFT_WAF_GLOBAL_LIMIT` | `7200` | requests per 60 s per IP (flood ceiling) |
| `ATASOFT_WAF_API_LIMIT` | `3600` | requests per 60 s per session on API/data endpoints |
| `ATASOFT_WAF_AUTH_LIMIT` | `30` | requests per 60 s per IP on login/admin/consent |
| `ATASOFT_WAF_WRITE_LIMIT` | `1200` | form POST requests per 60 s per session |
| `ATASOFT_WAF_AI_BLOCK` | `1` | `0` lets AI crawlers back in (the rest of the gate stays on) |
| `ATASOFT_WAF_AI_BOTS` | empty | extra AI user-agent tokens, comma/space separated |
| `ATASOFT_WAF_BOT_VERIFIED_IPS` | empty | test/operator IPs or CIDRs treated as verified crawler sources; leave unset in production |
| `ATASOFT_WAF_BOT_DNS_LOOKUP` | `1` | `0` disables the crawler PTR/forward check (offline tests only) |
| `ATASOFT_WAF_AUTH_BOT_LIMIT` | `600` | login/consent budget for a verified search crawler |

Loopback (`127.0.0.0/8`, `::1`) is always exempt. Never add a whole public
range to the allowlist to "make a problem go away"; that removes the rate limit
for every address in it. If the host puts another reverse proxy in front of
PHP, add its networks to `ATASOFT_TRUSTED_PROXIES` (read by
`inc/client-ip.php`); otherwise every visitor shares that proxy's bucket.

### Verify

```bash
php tools/verify-waf.php          # 134 offline checks, no live request
php tools/waf-report.php          # actions, reasons, top IPs/paths
php tools/waf-report.php --tail=30
php tools/waf-report.php --unban=203.0.113.10
```

From a non-loopback address, after deployment:

```bash
curl -i -A 'sqlmap/1.8' https://atc24radar.atasoft.xyz/          # 403
curl -i -X TRACE https://atc24radar.atasoft.xyz/                # 403/405
curl -i 'https://atc24radar.atasoft.xyz/data?q=1%20UNION%20SELECT%20x'  # 403
curl -i -A 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141 Safari/537.36' https://atc24radar.atasoft.xyz/privacy  # 200
curl -i https://atc24radar.atasoft.xyz/privacy                  # 403: curl is a page automation client
curl -i -A 'Mozilla/5.0 (compatible; GPTBot/1.2)' https://atc24radar.atasoft.xyz/          # 403
curl -i -A 'Mozilla/5.0 (compatible; Googlebot/2.1)' https://atc24radar.atasoft.xyz/      # 403 from a normal client (UA is not proof); use the verifier for the simulated Google range
```

### Rollback

Set `ATASOFT_WAF_MODE=off`. If that is not possible, remove the
`inc/waf-boot.php` require from the two bootstrap files. No data is stored
outside `storage/waf/`; deleting that folder is safe and only loses counters,
bans and the audit log.

## Cloudflare edge

The template in `cloudflare-waf.json` contains eight custom rules and five rate
limits. It is a template, not an auto-deployed resource. Apply it in the
Cloudflare dashboard:

1. **Security → WAF → Managed rules** — enable the Cloudflare Managed Ruleset
   and the OWASP Core Ruleset; start at the default sensitivity and review
   false positives for a day.
2. **Security → WAF → Custom rules** — create the eight rules from
   `custom_rules.rules`. The expressions are already in Cloudflare syntax. The
   AI rule blocks `GPTBot`, `ClaudeBot`, `CCBot`, `PerplexityBot`, `Bytespider`
   and peers while leaving Googlebot and Bingbot exempt. The origin gate still
   verifies the search-crawler IP; an edge exemption is not authentication.
3. **Security → WAF → Rate limiting rules** — create the rules from
   `rate_limit_rules.rules`.
4. Keep `/.well-known/` exempt from challenges: the public API proves domain
   ownership with a file there.
5. Enable **Bot Fight Mode** only if API clients are not challenged; a
   challenge on `/api/*` will look like an outage to a developer integration.

Plan limits vary: Cloudflare Free has a small custom-rule allowance and one
rate-limiting rule; Pro/Business allow more. If the plan cannot hold all four
rate limits, apply the API and auth rules first, then the global ceiling. If
`cf.threat_score` is unavailable on the plan, drop the fifth custom rule and
keep the four path/method/signature rules.

The Cloudflare connector in this workspace is currently signed out, so the
rules cannot be applied automatically from here. Open **Connectors → Cloudflare
→ Sign in** before asking for an edge deployment; the zone and plan should be
read first so the template can be trimmed to what the plan supports.

### Why not ModSecurity?

The target is shared cPanel hosting. ModSecurity/CRS is not reliably available
there, and an `.htaccess`-only rate limiter is not a real rate limiter. The PHP
gate is the part the application can guarantee; Cloudflare is the part that
absorbs the traffic before PHP starts.
