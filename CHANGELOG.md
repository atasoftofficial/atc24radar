# Changelog

## 8.9.0 - 2026-12-13

### Security

- Flight-board writes use the signed-in controller, not a body name.
- Go-arounds require a fresh position at the airport or its covering centre.
- Centre Mode traffic and route text is escaped before display.
- Guest replay traffic is limited to the shared recording.
- Desktop stream frames are capped at 8 MB.

### Performance and overload

- Trail data is kept when the store lock is busy.
- The API detects overload, records one incident and announces recovery.
- Replay records have retention, thinning and per-account limits.

### Web → desktop parity

- The Windows client carries the web traffic list and runway queue.
- Web and desktop traffic rules come from one generated source.

### SEO

- Public pages use canonical URLs and structured data.
- The sitemap is generated from the public page list.
- A public 404 page and one-origin robots rules are in place.

### WAF

- WAF rules live in one editable rule file.
- Go-around writes are POST-only.
- Crawler checks use published address ranges.

### UI and traffic

- Traffic cards, the Centre airspace list and replay controls are refreshed.
- Queue and watchlist feedback is consistent on both scopes.
