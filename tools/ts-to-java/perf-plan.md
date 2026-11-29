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

## Ideas

## Experiments
