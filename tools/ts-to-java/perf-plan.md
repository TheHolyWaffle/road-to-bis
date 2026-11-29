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
  - `dps-java-perf/ttk`: [TTK distribution](mcp:launch:efad69033edd420cae955952ace0244290910f9e7393e6c40744aa3e9f600764)
  - `dps-java-perf/data`: [data load and heap](mcp:launch:43f5c57605adbd8c5d34aec7dafbc166cd5efdc44b38814cca6be066ad9668a9)
- Coordinator thread: `mcp:launch:3fe7fe51389b379ec3362a05ae74fb0daf63e021f8e5c26a997763ba4c6ac5e6`. Workers notify it via
  `t3_thread_send` (mode queue). Heartbeat `scheduled-task:9df302ec-2c01-4222-91ad-7e6e54c2c1a1` every 10 min is the fallback.
- The main thread works on `dpsUs`/`dpsKb` (the optimizer step).

## Landed

| Change | dpsUs | dpsKb | npcUs | Notes |
|---|---|---|---|---|
| Baseline (2026-11-29) | 1324 | 605 | 644 | 95% of a step sorted the alias table's keys in `getCanonicalItemId` |
| `JsRecord`: records keep JS key order until their keys change | 111 | 266 | 36 | |
| For-of over `Object.keys/entries` shares the record's cached list; `parseInt` without BigInteger | 85 | 116 | 26 | |

Runs before "Bench each workload in its own JVM" shared one JVM, so their `ttk`/`bossTtk` numbers are not comparable.

## Ideas

- The calc constructor's `scaleMonster` copy, `canonicalizeEquipment` and `allEquippedItems` per step.
- `JsArray.includes` / `find` over boxed lists in the alias lookup.
- `track*` helpers build detail strings even when detailed output is off.

## Experiments
