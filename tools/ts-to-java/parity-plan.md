# DPS calc Java parity plan

Coordinator state for converting the whole TypeScript DPS calc to Java. Coordinator branch: `dps-calc-java-parity`.
Workers branch from it as `dps-java/<slug>` and are merged back with `git merge --no-ff` after verification.

## Status

- `--report` unsupported constructs: 71 after chunk 1 (baseline 134, 2026-11-28)
- Running worker: chunk 2, thread `mcp:launch:25567327239c48e2f75818327c20a369d60fc85cb63ebef34e7b0218fa1af4d1` ([link](t3-thread://v2/f6329901-7b5b-4e6a-9250-727871a66da8/mcp:launch:25567327239c48e2f75818327c20a369d60fc85cb63ebef34e7b0218fa1af4d1)), branch `dps-java/object-types`
- Coordinator heartbeat: scheduled task `scheduled-task:9df302ec-2c01-4222-91ad-7e6e54c2c1a1` (every 10 min, fallback; the coordinator waits on the worker with `t3_thread_wait` right after launching, and settles each worker thread after merging)

## Chunks

| # | Slug | Scope | Status | Thread | Notes |
|---|------|-------|--------|--------|-------|
| 1 | element-access | Computed-key element access/assignment on fixed-shape objects (`skills[k]`, `offensive[style.type]`), computed property names, assignment to tuple/array elements, destructuring assignment and destructured parameters, `Float64Array` (+`subarray`), `keyof T` | merged | mcp:launch:adf8706e… (settled) | 134→71. Added `claws.ts`, `Player.ts` to entries; converter test harness `tools/ts-to-java/__tests__/converter.test.ts` |
| 2 | object-types | Anonymous object types (in unions, arrays, records like `{melee: number[]; ...}`), intersection types, literal-typed object types (`{transformInaccurate: false}`), `Pick<>`, spreads after other properties and of different types, number-keyed records, unions of tuples / classes (`AttackDistribution \| HitDistribution`, `[HitTransformer] \| [HitTransformer, TransformOpts]`), `Partial<X>` presence semantics for spreads | running | mcp:launch:25567327… | |
| 3 | builtins | `Object.keys/entries`, `Number.isFinite`, `Array.fill/flat`, `String.split`, `Map.values`, for-of over non-arrays, `string \| string[]` and other mixed unions, `process.env`, `console.warn`, throwing non-Errors, implicit-any locals, `never`, unresolved properties/identifiers, UI-only types (`StaticImageData`, `ChartEntry`) | todo | | |
| 4 | data | JSON imports (equipment.json, spells.json, monsters) loaded as Java resources; equipment/monster/spell data and aliases usable from Java | todo | | |
| 5 | javac | Full closure from `PlayerVsNPCCalc.ts` + `dps-calc.ts` exports + `NPCVsPlayerCalc.ts` in `config.ts` entries, generating and compiling with javac | todo | | |
| 6 | pvn-golden | Java golden test for `player-vs-npc.json` (all fields), Java-side player building from item ids; fix semantic diffs until green | todo | | |
| 7 | extra-parity | Golden coverage for `calculateEquipmentBonusesFromGear`, `scaleMonster` (raids), `NPCVsPlayerCalc`, `getTtkDistribution`; then the upstream-bump check | todo | | |

## Notes

- Baseline: `npm run dps-golden` and `(cd runelite && ./gradlew test)` green before chunk 1.
- Worker brief template: the first message of chunk 1's thread (chunk scope, then shared Background / Constraints / Done sections). Reuse its shared sections for later chunks.
- Chunk 1 findings for later: JS orders integer-like keys first in `Object.keys/entries` (chunk 3, maps are LinkedHashMap). Javac issues seen on the full closure (chunk 5): `BaseCalc<default>` generic arg, ambiguous `Js.or(Double, double)`, `new Array<T>(n)` → `new List<>(n)`. Float64Array out-of-range reads give NaN (README).
