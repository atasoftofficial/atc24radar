# ATASOFT v10.0.0 — performance pass (turn 7)

## Replay global report (server, `inc/replay-extras.php`)

**What was slow.** `atasoft_replay_global_report()` decorated every flight in
the window with `atasoft_replay_decorate_summary()`, which ran two SELECT
statements per flight (`replay_edits` + `replay_runway_records`). A 24-hour
window with 60 flights issued 1 (hours) + 1 (flights) + 120 (N+1) = 122 SQL
statements per request.

**Fix.** `atasoft_replay_decorate_many()` loads edits and runway records for
all callsigns with two batched `IN (...)` queries and applies the same
matching rules in memory (`from_ts <= to AND to_ts >= from` for edits;
±300 s landing/takeoff window or open takeoff for runways). Statement count
drops from 122 to 4.

**Benchmark.** PHP 8.2.33 CLI, copy of `storage/atc24radar.sqlite` with 60
synthetic flights × 30 samples (1,800 track rows) spread over two hours,
24-hour UTC window, 1 warm-up + 20 measured iterations, 3 independent runs:

| Run | Before avg | After avg |
|-----|-----------:|----------:|
| 1 | 11.76 ms | 2.82 ms |
| 2 | 11.50 ms | 2.79 ms |
| 3 | 11.15 ms | 2.69 ms |
| **Mean** | **11.47 ms** | **2.77 ms** |

**Result:** −8.70 ms per report, 75.9 % faster (about 4.1× throughput).
`php tools/verify-replay-v10.php` passes after the change.

Reproduce with `php tools/bench-replay-global.php` (the benchmark script lives
in `tools/`).

## Native app frame draw (turn 8)

Offscreen `App::draw()` benchmark in the `ATC24_CAPTURE_DIR` hook
(`ATC24_BENCH_FRAMES=12`, 1 warm-up + 12 timed frames, 1440x900, live
workspace ~35 aircraft, software D2D renderer, 3 views per run):

| View | Before (snapshot cache off) | After (cache on) | Gain |
|------|-----------------------------|------------------|------|
| Radar | 70.21 / 70.75 ms | 62.23 / 62.14 ms | -8.3 ms (~11.7 %) |
| Chat drawer | 70.22 ms | 62.01 ms | -8.2 ms (~11.7 %) |

Before disables only the `snapshot()` per-tick cache with
`ATC24_QA_NO_SNAPSHOT_CACHE=1`; the difference is the repeated snapshot
rebuild inside one paint. Session swap / SSE cancel probe: silent stream read
aborted in `read_ms=258 cancel_ms=0` (previously blocked up to the 60 s receive
timeout).
