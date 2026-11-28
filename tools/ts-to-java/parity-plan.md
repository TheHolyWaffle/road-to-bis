# DPS calc Java parity plan

Coordinator state for converting the whole TypeScript DPS calc to Java. Coordinator branch: `dps-calc-java-parity`.
Workers branch from it as `dps-java/<slug>` and are merged back with `git merge --no-ff` after verification.

## Status

- `--report` unsupported constructs: 134 (baseline, 2026-11-28)
- Running worker: chunk 1, thread `mcp:launch:adf8706ebc2cd08d31460349384ff93c94c41fb400ff87d23bc03df7d8dec4c8` ([link](t3-thread://v2/f6329901-7b5b-4e6a-9250-727871a66da8/mcp:launch:adf8706ebc2cd08d31460349384ff93c94c41fb400ff87d23bc03df7d8dec4c8)), branch `dps-java/element-access`
- Coordinator heartbeat: scheduled task `scheduled-task:9df302ec-2c01-4222-91ad-7e6e54c2c1a1` (every 30 min)

## Chunks

| # | Slug | Scope | Status | Thread | Notes |
|---|------|-------|--------|--------|-------|
| 1 | element-access | Computed-key element access/assignment on fixed-shape objects (`skills[k]`, `offensive[style.type]`), computed property names, assignment to tuple/array elements, destructuring assignment and destructured parameters, `Float64Array` (+`subarray`), `keyof T` | running | mcp:launch:adf8706e… | |
| 2 | object-types | Anonymous object types (in unions, arrays, records like `{melee: number[]; ...}`), intersection types, literal-typed object types (`{transformInaccurate: false}`), `Pick<>`, spreads after other properties and of different types, number-keyed records, unions of tuples / classes (`AttackDistribution \| HitDistribution`, `[HitTransformer] \| [HitTransformer, TransformOpts]`) | todo | | |
| 3 | builtins | `Object.keys/entries`, `Number.isFinite`, `Array.fill/flat`, `String.split`, `Map.values`, for-of over non-arrays, `string \| string[]` and other mixed unions, `process.env`, `console.warn`, throwing non-Errors, implicit-any locals, `never`, unresolved properties/identifiers, UI-only types (`StaticImageData`, `ChartEntry`) | todo | | |
| 4 | data | JSON imports (equipment.json, spells.json, monsters) loaded as Java resources; equipment/monster/spell data and aliases usable from Java | todo | | |
| 5 | javac | Full closure from `PlayerVsNPCCalc.ts` + `dps-calc.ts` exports + `NPCVsPlayerCalc.ts` in `config.ts` entries, generating and compiling with javac | todo | | |
| 6 | pvn-golden | Java golden test for `player-vs-npc.json` (all fields), Java-side player building from item ids; fix semantic diffs until green | todo | | |
| 7 | extra-parity | Golden coverage for `calculateEquipmentBonusesFromGear`, `scaleMonster` (raids), `NPCVsPlayerCalc`, `getTtkDistribution`; then the upstream-bump check | todo | | |

## Notes

- Baseline: `npm run dps-golden` and `(cd runelite && ./gradlew test)` green before chunk 1.
- Worker brief template: the first message of chunk 1's thread (chunk scope, then shared Background / Constraints / Done sections). Reuse its shared sections for later chunks.
