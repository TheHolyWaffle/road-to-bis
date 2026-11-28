# DPS calc Java parity plan

Coordinator state for converting the whole TypeScript DPS calc to Java. Coordinator branch: `dps-calc-java-parity`.
Workers branch from it as `dps-java/<slug>` and are merged back with `git merge --no-ff` after verification.

## Status

- `--report` unsupported constructs: 3 after chunk 3 (24 after 2, 71 after 1; baseline 134, 2026-11-28)
- Running worker: chunk 4, thread `mcp:launch:657d58963c38d6ce7a56fad825202c8f7c2655eed1558ad33128a1b30c285047` ([link](t3-thread://v2/f6329901-7b5b-4e6a-9250-727871a66da8/mcp:launch:657d58963c38d6ce7a56fad825202c8f7c2655eed1558ad33128a1b30c285047)), branch `dps-java/data`
- Coordinator heartbeat: scheduled task `scheduled-task:9df302ec-2c01-4222-91ad-7e6e54c2c1a1` (every 10 min, fallback; workers notify the coordinator thread when done; the coordinator settles each worker thread after merging)

## Chunks

| # | Slug | Scope | Status | Thread | Notes |
|---|------|-------|--------|--------|-------|
| 1 | element-access | Computed-key element access/assignment on fixed-shape objects (`skills[k]`, `offensive[style.type]`), computed property names, assignment to tuple/array elements, destructuring assignment and destructured parameters, `Float64Array` (+`subarray`), `keyof T` | merged | mcp:launch:adf8706e… (settled) | 134→71. Added `claws.ts`, `Player.ts` to entries; converter test harness `tools/ts-to-java/__tests__/converter.test.ts` |
| 2 | object-types | Anonymous object types (in unions, arrays, records like `{melee: number[]; ...}`), intersection types, literal-typed object types (`{transformInaccurate: false}`), `Pick<>`, spreads after other properties and of different types, number-keyed records, unions of tuples / classes (`AttackDistribution \| HitDistribution`, `[HitTransformer] \| [HitTransformer, TransformOpts]`), `Partial<X>` presence semantics for spreads | merged | mcp:launch:25567327… (settled) | 71→24. `string \| string[]` done here too. 5 more entries in config.ts |
| 3 | builtins | `Object.keys/entries`, `Number.isFinite`, `Array.fill/flat`, `String.split`, `Map.values`, for-of over non-arrays, `string \| string[]` and other mixed unions, `process.env`, `console.warn`, throwing non-Errors, implicit-any locals, `never`, unresolved properties/identifiers, UI-only types (`StaticImageData`, image imports), `toFixed`, javac gaps (`Js.or` overloads, `new Array(n)`), un-skip `asHistogram` (getHtk uses it) | merged | mcp:launch:8ef7f332… (settled) | 24→3 (only JSON data globals left). 12 more entries; `skip` now empty |
| 4 | data | JSON imports (equipment.json, spells.json, monsters) loaded as Java resources; full calc (PlayerVsNPCCalc, NPCVsPlayerCalc, all `dps-calc.ts` exports) in `config.ts`, compiling; Java smoke test | running | mcp:launch:657d5896… | merged old chunks 4+5 |
| 5 | pvn-golden | Java golden test for `player-vs-npc.json` (all fields), Java-side player building from item ids; fix semantic diffs until green | todo | | |
| 6 | extra-parity | Golden coverage for `calculateEquipmentBonusesFromGear`, `scaleMonster` (raids), `NPCVsPlayerCalc`, `getTtkDistribution`; then the upstream-bump check | todo | | |

## Notes

- Baseline: `npm run dps-golden` and `(cd runelite && ./gradlew test)` green before chunk 1.
- Worker brief template: the first message of chunk 1's thread (chunk scope, then shared Background / Constraints / Done sections). Reuse its shared sections for later chunks.
- Chunk 1 findings for later: JS orders integer-like keys first in `Object.keys/entries` (chunk 3, maps are LinkedHashMap). Javac issues seen on the full closure (chunk 5): `BaseCalc<default>` generic arg, ambiguous `Js.or(Double, double)`, `new Array<T>(n)` → `new List<>(n)`. Float64Array out-of-range reads give NaN (README).
- Chunk 2 findings: first site reached names a shared anonymous class, so adding entries can rename classes. Spreads skip optional fields that are null/undefined (README). `asHistogram` skipped but `getHtk` calls it (chunk 3).
- Coordinator thread: `mcp:launch:3fe7fe51389b379ec3362a05ae74fb0daf63e021f8e5c26a997763ba4c6ac5e6`. Every worker brief ends with: notify the coordinator via `t3_thread_send` (mode queue) when finished or blocked. The heartbeat is a fallback.
- Chunk 3 findings: data classes extend `JsData` (key order); `process.env` → `Js.ENV`; console → `Js.console` (dropped); more known differences in README (new Array holes, eager Map iterators, inconsistent sort comparators).
