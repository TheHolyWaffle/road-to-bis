import { isDefined } from './dps-calc';
import { phaseSeconds, phaseTiming, SLOWEST } from './path';
import { phaseFraction, PROGRESS_INTERVAL_MS, type TaskProgress } from './phase-progress';
import type {
  CrossTask, FrontierTask, JointMember, JointTask, OnProgress, Task, TaskResult,
} from './task-runner';
import {
  type Family, FAMILIES, fightsOf, type Frontier, type FrontierPoint, gearIds, type MonsterSpec,
} from './types';

interface SearchInput {
  monsters: MonsterSpec[];
  ownedIds: number[];
  /** How many tasks run at once, for estimating how long the rest will take. */
  workers: number;
}

export type Phase = 'curves' | 'joint' | 'cross';

export interface Progress {
  phase: Phase;
  /** Finished tasks. */
  done: number;
  total: number;
  /** How much of the phase's expected wall time has passed. */
  fraction: number;
  calcs: number;
}

/**
 * Item sets per cross check task. A monster and style's checks can take far longer than any other task, so they're
 * split to keep every worker busy.
 */
const CROSS_CHUNK = 16;

const chunks = <T>(xs: T[], size: number) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

export interface SearchOutput {
  /** monster key -> style -> cost curve */
  frontiers: Record<string, Partial<Record<Family, Frontier>>>;
  calcs: number;
}

/**
 * What a DPS more at each monster adds to the path's weighted average speed-up, at the gear you own: a fight's share of
 * the weight, times its phase's share of the kill time, over the DPS you have there now.
 */
const dpsWeights = (monsters: MonsterSpec[], frontiers: SearchOutput['frontiers']) => {
  const fights = fightsOf(monsters);
  const totalWeight = fights.reduce((sum, f) => sum + monsters[f.phases[0]].weight, 0) || 1;
  const weights = new Map<string, number>();
  for (const fight of fights) {
    const share = monsters[fight.phases[0]].weight / totalWeight;
    const phases = fight.phases.map((i) => {
      const m = monsters[i];
      const curves = Object.values(frontiers[m.key] ?? {}).filter(isDefined);
      const timing = phaseTiming(m, curves.flatMap((f) => [f.baseline, ...f.points].map((p) => p.dps)));
      const now = Math.max(timing.top / SLOWEST, ...curves.map((f) => f.baseline.dps));
      return { key: m.key, now, seconds: phaseSeconds(timing, now) };
    });
    const seconds = phases.reduce((sum, p) => sum + p.seconds, 0);
    for (const p of phases) {
      if (p.seconds > 0) weights.set(p.key, (share * (p.seconds / seconds)) / p.now);
    }
  }
  return weights;
};

/**
 * Traces every monster and style's cost curve, then looks for the items that help most across all the monsters at
 * once, then checks each item set found at every monster, so an item bought for one monster is valued wherever it
 * helps. `onUpdate` fires as each phase starts and ends, and every so often in between.
 */
export const runSearch = async (
  input: SearchInput,
  exec: (task: Task, onProgress: OnProgress) => Promise<TaskResult>,
  onUpdate: (p: Progress) => void,
): Promise<SearchOutput> => {
  const out: SearchOutput = { frontiers: {}, calcs: 0 };
  const pairs = input.monsters.flatMap((m) => m.families.map((family) => ({ monster: m.key, family })));

  /** Runs a phase's tasks, where `weights` are their expected relative run times. */
  const runPhase = async <T extends Task>(
    phase: Phase,
    tasks: T[],
    onResult: (t: T, r: Extract<TaskResult, { kind: T['kind'] }>, i: number) => void,
    weights = tasks.map(() => 1),
  ) => {
    let done = 0;
    const startedAt = performance.now();
    const progress = weights.map((weight): TaskProgress => ({
      weight, start: null, fraction: 0, ms: null,
    }));
    let reportedAt = 0;
    const report = () => {
      reportedAt = performance.now();
      onUpdate({
        phase, done, total: tasks.length, fraction: phaseFraction(progress, input.workers, startedAt, reportedAt), calcs: out.calcs,
      });
    };
    const reportSometimes = () => {
      if (performance.now() - reportedAt >= PROGRESS_INTERVAL_MS) report();
    };
    report();
    await Promise.all(tasks.map(async (t, i) => {
      const p = progress[i];
      const r = await exec(t, (fraction) => {
        p.start ??= performance.now();
        p.fraction = fraction;
        reportSometimes();
      });
      onResult(t, r as Extract<TaskResult, { kind: T['kind'] }>, i);
      out.calcs += r.calcs;
      p.ms = r.ms;
      p.fraction = 1;
      done++;
      if (done === tasks.length) report();
      else reportSometimes();
    }));
  };

  const curveMs: number[] = [];
  await runPhase('curves', pairs.map((p): FrontierTask => ({ kind: 'frontier', ...p })), (t, r, i) => {
    (out.frontiers[t.monster] ??= {})[t.family] = r.result;
    curveMs[i] = r.ms;
  });

  const owned = new Set(input.ownedIds);
  const setsByFamily = new Map<Family, Map<string, number[]>>(FAMILIES.map((f) => [f, new Map()]));
  const addSet = (family: Family, ids: number[]) => {
    const sorted = ids.filter((id) => !owned.has(id)).sort((a, b) => a - b);
    if (sorted.length) setsByFamily.get(family)!.set(sorted.join(','), sorted);
  };
  for (const { monster, family } of pairs) {
    const f = out.frontiers[monster]?.[family];
    for (const p of [...f?.points ?? [], ...f?.alternatives ?? []]) addSet(family, gearIds(p.loadout));
  }

  const weights = dpsWeights(input.monsters, out.frontiers);
  const joints = FAMILIES.map((family): JointTask => {
    let scale = 0;
    const members = pairs.filter((p) => p.family === family).flatMap((p): JointMember[] => {
      const f = out.frontiers[p.monster]?.[family];
      const weight = weights.get(p.monster);
      if (!f || !weight) return [];
      scale += weight * (f.points.at(-1)?.dps ?? 0);
      return [{ monster: p.monster, baseline: f.baseline.loadout, weight }];
    });
    return {
      kind: 'joint', family, members, bundles: [...setsByFamily.get(family)!.values()], scale,
    };
  }).filter((t) => t.members.length > 1 && t.scale > 0);
  await runPhase('joint', joints, (t, r) => r.result.forEach((ids) => addSet(t.family, ids)));

  // Slow cost curves mean slow checks, so those go first and no worker is left with them at the end.
  const crosses = pairs
    .map((p, i) => ({ ...p, ms: curveMs[i] }))
    .sort((a, b) => b.ms - a.ms)
    .flatMap(({ ms, ...p }) => chunks([...setsByFamily.get(p.family)!.values()], CROSS_CHUNK).map((itemSets) => ({
      ms: (Math.max(ms, 1) * itemSets.length) / CROSS_CHUNK,
      task: {
        kind: 'cross', ...p, baseline: out.frontiers[p.monster]?.[p.family]?.baseline.loadout ?? null, itemSets,
      } satisfies CrossTask,
    })));
  const crossResults: FrontierPoint[][] = [];
  await runPhase('cross', crosses.map((c) => c.task), (_, r, i) => { crossResults[i] = r.result; }, crosses.map((c) => c.ms));
  const seen = new Map<Frontier, Set<string>>();
  crosses.forEach(({ task: t }, i) => {
    const f = out.frontiers[t.monster]![t.family]!;
    const keys = seen.get(f) ?? new Set<string>();
    seen.set(f, keys);
    for (const p of crossResults[i]) {
      const key = JSON.stringify(p.loadout);
      if (keys.has(key)) continue;
      keys.add(key);
      (f.alternatives ??= []).push(p);
    }
  });
  return out;
};
