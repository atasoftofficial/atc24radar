// ATASOFT: keep hitting the app's own feed so data.php accumulates trail
// points (it only records while the feed is fresh). Run it for a while, then
// tools/measure-rollout-extents.mjs reads cache/trails.json.
//
//   node tools/collect-ipph-rollouts.mjs --minutes 10 [--url http://127.0.0.1:8080/data.php]
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const MINUTES = Number(argOf('--minutes', '10')) || 10;
const URL = argOf('--url', 'http://127.0.0.1:8080/data.php');
const FT = 183.7;

const t0 = Date.now();
let ok = 0, fail = 0, groundIPPH = 0;
async function tick() {
    try {
        const r = await fetch(URL, { cache: 'no-store' });
        const j = await r.json();
        ok++;
        let g = 0;
        for (const ac of Object.values(j)) {
            const p = ac.position;
            if (!p) continue;
            const x = p.x / 100, y = p.y / 100;
            if (x > 140 && x < 235 && y > -240 && y < -180 && (ac.isOnGround || ac.isTaxiing)) g++;
        }
        groundIPPH = g;
    } catch (e) { fail++; }
    const mins = ((Date.now() - t0) / 60000).toFixed(1);
    process.stdout.write(`[${new Date().toISOString().slice(11, 19)}] +${mins}m ok=${ok} fail=${fail} on-ground near IPPH=${groundIPPH}\n`);
    if (Date.now() - t0 < MINUTES * 60000) setTimeout(tick, 6000);
    else process.stdout.write(`done: ${ok} ok, ${fail} failed\n`);
}
tick();
