# Java calc hillclimb

Coordinator state for making the converted Java calc faster and lighter while it keeps matching the TypeScript calc.
Branch: `dps-calc-java-perf`. Experiments branch from it as `dps-java-perf/<slug>` in their own worktrees.

## Rules

- Correctness is the gate, not a metric: `node tools/ts-to-java/bench.ts` first checks that the generated Java is what
  the converter writes, runs every golden suite (1e-12) and fails if more golden values differ from the TypeScript's in
  the last bit than in the baseline. A change that breaks the gate is never merged, however fast.
- Speed-ups go into the converter or the runtime, never into generated code by hand, and never special-case one upstream
  function's names. The README's known JS-vs-Java differences list stays complete.
- One idea per commit. Bench after every change; keep what helps, revert what doesn't.

## Roles

1. **Main thread hillclimbs**: picks the worst number, makes a small, safe change, gates and benches it, commits a
   timeline run. Writes down bigger ideas instead of stopping for them.
2. **Workers chase big ideas**: one idea each, in a worktree, benched with `--experiment "<idea>"` against the current
   head. They notify the coordinator thread when done.
3. **Main thread merges what won**: an experiment that beats its baseline without regressing another metric is merged;
   one that doesn't stays in `results.jsonl` as a data point, so nobody tries it again.

## Metrics (lower is better)

From `runelite/dps-calc/bench/results.jsonl`, on the golden cases' loadouts:

- `dpsUs`, `dpsKb`: one optimizer search step (gear bonuses, a new `PlayerVsNPCCalc`, `getDps`). The main target.
- `ttkUs`, `ttkKb`: `getTtkDistribution`, used for exact kill time.
- `npcUs`, `npcKb`: `NPCVsPlayerCalc.getDps`.
- `dataLoadMs`, `dataHeapMb`: first load of the item, monster and spell data, and the heap it keeps.

## Status

- Running workers:
  - none
- Coordinator thread: `mcp:launch:3fe7fe51389b379ec3362a05ae74fb0daf63e021f8e5c26a997763ba4c6ac5e6`. Workers notify it via
  `t3_thread_send` (mode queue). Heartbeat `scheduled-task:9df302ec-2c01-4222-91ad-7e6e54c2c1a1` is the fallback (paused while no workers run).
- The main thread works on `dpsUs`/`dpsKb` (the optimizer step).
- 2026-11-29 10:23–11:31: the account's usage limit paused both workers and the main thread; T3 resumed them all.
  T3 thread timestamps are UTC (local time is UTC+1), so compare `updatedAt` with `date -u` before calling a worker
  stalled. A running worker with no new items for 20+ minutes is stalled. Misreading the zone once restarted two
  workers that were active, at 12:33 local.

## Landed

| Change | dpsUs | dpsKb | npcUs | Notes |
|---|---|---|---|---|
| Baseline (2026-11-29) | 1324 | 605 | 644 | 95% of a step sorted the alias table's keys in `getCanonicalItemId` |
| `JsRecord`: records keep JS key order until their keys change | 111 | 266 | 36 | |
| For-of over `Object.keys/entries` shares the record's cached list; `parseInt` without BigInteger | 85 | 116 | 26 | |
| `JsBigInt`: bigints as longs until they overflow | 81 | 99 | 25 | Times are CPU time from here on |
| Indexed `find`/`includes`, single-copy `JsArray.of` | 77 | 88 | 23 | |
| Merge `dps-java-perf/data` (settled): shared `JsData` layouts, faster JSON reader | 63 | 66 | ~22 | Data heap 32.3 → 4.58 MB, load 175 → ~100 ms |
| Constant array literals that are only read become shared unmodifiable lists; runtime list loops by index | ~63 | 63 | ~21 | A/B time neutral; iterator loops had let the JIT keep allocating once two list classes met |
| `JsMap` as insertion-ordered arrays, scanned while ≤ 8 keys, then an open-addressed `int[]` index with Fibonacci hashing | ~64 | 56 | ~21 | Time neutral (A/B), bytes −11%. Iteration is now live, as in JS. Masking low bits made `Double` keys collide (TTK 2×) |
| Merge `dps-java-perf/numlist` (settled): `JsNumList` over `double[]` for number arrays, primitive `includes`/`indexOf`/reads/callbacks | 55 | ~57 | 15.5 | A/B step −12%; TTK neutral. Bytes ±3 KB vary with escape analysis between JVMs |
| Merge `dps-java-perf/prim` (settled): register-promoted `a[i] += x` on private typed arrays, number tuple elements as doubles, int locals | ~61 | 56 | ~21 | TTK 1.63 → 1.11 ms; boss TTK 62 → 44 ms (A/B −27%) |
| Merge `dps-java-perf/ttk` (settled): zero-skipping typed-array for-of, per-view segment storage, `JsNumberMap`, typed-array `+=` as one add, live array for-of | 58 | 56 | 20 | TTK 1.88 → 1.63 ms, 1560 → 636 KB; boss TTK 72.6 → 61.8 ms, 20.4 → 6.1 MB |

Runs before "Bench each workload in its own JVM" shared one JVM, so their `ttk`/`bossTtk` numbers are not comparable.

## Ideas

From the TTK worker, with upper bounds measured by uncommitted hacks (raw primitive rows and int indexes reach about
2.2× on boss TTK; the inner loop does about 6 ns per iteration, and 1.55 billion of them for one 50k-HP case):
- Register-promote `a[i] += x` across loop iterations (same order, so exact). Needs proof that the typed arrays don't
  alias, and a whole-program "touches no Float64Array" effect analysis for the calls in the loop. About 18%.
- Int-typed locals and index inference (`tick`, typed-array for-of indexes), with `get(int)`/`add(int, …)`. About 10%.
- Number tuple elements as primitive fields (`Tuple2<X, Double>`), and private optional number caches (`_sum?: number`)
  as a double plus a presence flag. About 5%.
- A lazy, copy-on-write `D3.range`.
- Loop interchange or reordering would change summation order (`ttks`, `epsilon`), so it's out.

- **Number arrays backed by `double[]`** (a `List<Double>` view, with `includes`/`indexOf`/sums on the primitive array,
  and primitive reads where the converter can prove the index is in range). The alias scan in `getCanonicalItemId`, at
  about 30% of a step, is mostly pointer-chasing through boxed `Double`s, and it would also cut data heap. This overlaps
  the TTK and data workers' scopes, so it's best started after one of them lands.
- Typed JSON setters (`setDouble(k, double)`), so numbers aren't boxed only to be unboxed in `set`: about 150k
  temporary `Double`s at load. Needs the converter.
- `trimToSize` on lists read from JSON (about 150 KB). `getMonsters()` keeps the raw `MonstersJson` list next to the
  `Monster`s it maps to.
- `track*` helpers build detail strings even when detailed output is off (as the TS does). The converter could pass
  them lazily when the callee only reads them under `_details != null`.
- What's left of a step is mostly upstream's own algorithm: alias scans in both `calculateEquipmentBonusesFromGear`
  and the calc constructor, and many small hit-distribution objects.

## Against the TypeScript calc

Same golden cases in Node 26, through the web app's build of the calc (wall time, busy machine, 2026-11-29): optimizer
step 547 µs, TTK 3.1 ms, boss TTK 96 ms. Java at the time: 63 µs, 1.9 ms, 75 ms. The step is already about 9× faster
than the original; TTK is where most is left.

## Measuring

- `node tools/ts-to-java/bench-ab.ts <ref> [workloads] [pairs]` times another commit against the working tree,
  interleaved and under the benchmark lock. Use it to judge any time change smaller than about 20%. Run timings only
  through `bench.ts` or `bench-ab.ts`, never `./gradlew bench` directly, so that every timing run takes the lock.

- The workers' gates and golden runs keep the machine at a load of 16–25 on 12 cores. Even CPU time then swings ±20%,
  so judge small changes by `*Kb` (deterministic) and repeat timing runs.

## Experiments

- `dps-java-perf/numlist` (merged): `JsNumList` (holes as one NaN payload, every write canonicalising NaN) for literals,
  `new Array(n)`, concat, filter and JSON (step −12%, npc −17%); double-returning `mapNum`; small inlinable `includes`
  entry points; `D3.range` kept boxed (unboxed added a box per read); `numAt` reads; converter-routed callback methods,
  as runtime dispatch in `JsArray`'s generic methods had made lambdas escape for every caller. Trimming JSON number
  arrays saved nothing (reverted). What's left of the step: `JsNumList.includes` in the alias scan (~21%) and
  `JsArray.find` over `availableEquipment` (~19%).
- Twice a worker's gate failed with a bare `execFileSync` status 1 and passed on a rerun with no change, probably a
  Gradle daemon that another worktree's build stopped. The main thread's gates on the merged branches never failed.

- `dps-java-perf/prim` (merged): register promotion of `a[i] += x` on const local typed arrays that nothing else can
  reach (TTK −25%, boss −27%), number tuple elements as `double` fields in converter-made `TupleOD`/`TupleDD`/... classes
  (boss −6%), int loop counters and indexes (time-neutral, since the hot TTK indexes depend on data doubles), and
  optional number caches as a double plus a flag (reverted: −2% TTK, +2% step bytes, `WeightedHit` 32 → 40 bytes).
  It found two older converter gaps. A closure capturing a reassigned `for (let ...)` variable shared one binding; the
  converter now refuses one that may outlive its iteration, and allows callbacks that read-only array methods run on
  the spot. `xs.push(...[a, b])` with a tuple-typed literal fails to compile, which is loud but unsupported.

- `dps-java-perf/ttk` (merged): 7 experiments, all kept. Zero-skipping for-of (boss TTK 80 → 73 ms), dense segments
  per view (−48% boss bytes; a 64k cap ran the golden tests out of heap), live indexed array for-of, `JsNumberMap`
  (−11% boss time; a weak hash first made TTK +75%), presized `D3.range`, typed-array add (−5%), lazy slow-path caches
  (TTK −5%).

- `dps-java-perf/data` (merged): 6 experiments, all kept. Shared key-order layouts in `JsData` (heap 32 → 5.8 MB), JSON
  bound once per type (load −35%), exact ≤15-digit decimals, shared ≤12-char strings (heap → 4.58 MB; sharing every
  string, keys included, cost 19 ms of load), key matching in the text, UTF-8 parsed directly. Load changes were judged
  with an A/B harness of 15 fresh JVMs per build, interleaved.
- Merged-branch A/B for `npcUs`: pre-merge 23.1/22.1/26.0 µs against head 20.5/19.8/30.1 µs, so neutral, with noise
  at a load of about 22.
