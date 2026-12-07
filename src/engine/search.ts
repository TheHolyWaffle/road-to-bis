import { isDefined } from './dps-calc';
import { phaseSeconds, phaseTiming, SLOWEST } from './path';
import { phaseFraction, PROGRESS_INTERVAL_MS, type TaskProgress } from './phase-progress';
import type {
  CrossTask, FrontierTask, JointMember, JointTask, OnProgress, ReportTask, Task, TaskResult,
} from './task-runner';
import {
  type Family, FAMILIES, fightsOf, type Frontier, type FrontierPoint, gearIds, type MonsterSpec, pairKey,
} from './types';

interface SearchInput {
  monsters: MonsterSpec[];
  ownedIds: number[];
  /** How many tasks run at once, for estimating how long the rest will take. */
  workers: number;
}

export type Phase = 'curves' | 'joint' | 'cross' | 'report';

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

/** Loadouts per report task; at some monsters each one simulates whole kills, which takes a while. */
const REPORT_CHUNK = 8;

/** A report task's expected run time per loadout, relative to an average cost curve's, for progress estimates. */
const REPORT_WEIGHT = 1 / 32;

/** A task to run, its expected relative run time, and what to do with its result. */
interface Job {
  task: Task;
  weight: number;
  onResult: (r: TaskResult) => void;
}

const job = <T extends Task>(task: T, weight: number, onResult: (r: Extract<TaskResult, { kind: T['kind'] }>) => void): Job => ({
  task, weight, onResult: (r) => onResult(r as Extract<TaskResult, { kind: T['kind'] }>),
});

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

  const runPhase = async (phase: Phase, jobs: Job[]) => {
    let done = 0;
    const startedAt = performance.now();
    const progress = jobs.map(({ weight }): TaskProgress => ({
      weight, start: null, fraction: 0, ms: null,
    }));
    let reportedAt = 0;
    const report = () => {
      reportedAt = performance.now();
      onUpdate({
        phase, done, total: jobs.length, fraction: phaseFraction(progress, input.workers, startedAt, reportedAt), calcs: out.calcs,
      });
    };
    const reportSometimes = () => {
      if (performance.now() - reportedAt >= PROGRESS_INTERVAL_MS) report();
    };
    report();
    await Promise.all(jobs.map(async ({ task, onResult }, i) => {
      const p = progress[i];
      const r = await exec(task, (fraction) => {
        p.start ??= performance.now();
        p.fraction = fraction;
        reportSometimes();
      });
      onResult(r);
      out.calcs += r.calcs;
      p.ms = r.ms;
      p.fraction = 1;
      done++;
      if (done === jobs.length) report();
      else reportSometimes();
    }));
  };

  // Found loadouts come back unreported, with the dart their blowpipe fires; report tasks fill in their DPS.
  const darts = new Map<FrontierPoint, number | null>();
  const reported = new Map<string, number>();
  const reportKey = (monster: string, family: Family, p: FrontierPoint) => `${monster}|${family}|${JSON.stringify(p.loadout)}|${darts.get(p)}`;
  const curveMs: number[] = [];
  // Melee curves take longest, with more weapons and attack types, then ranged; starting them first keeps any one from
  // running on alone at the end.
  const curveOrder = [...pairs.keys()].sort((a, b) => FAMILIES.indexOf(pairs[a].family) - FAMILIES.indexOf(pairs[b].family));
  await runPhase('curves', curveOrder.map((i) => {
    const task: FrontierTask = { kind: 'frontier', ...pairs[i] };
    return job(task, 1, (r) => {
      (out.frontiers[task.monster] ??= {})[task.family] = r.result;
      r.result.alternatives?.forEach((p, j) => darts.set(p, r.darts[j]));
      curveMs[i] = r.ms;
    });
  }));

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
  // Slow cost curves mean slow checks, so those go first and no worker is left with them at the end.
  const byCurveMs = pairs.map((p, i) => ({ ...p, ms: curveMs[i] })).sort((a, b) => b.ms - a.ms);
  // A loadout found with an item set counts once, where the first set in order found it.
  const seen = new Map<Frontier, Set<string>>();
  /** Cross checks of each style's item sets from the `from`th on, and what adds their results once all are in. */
  const crossesFrom = (from: Map<Family, number>) => {
    const tasks = byCurveMs.flatMap(({ ms, ...p }) => chunks(
      [...setsByFamily.get(p.family)!.values()].slice(from.get(p.family)),
      CROSS_CHUNK,
    ).map((itemSets) => ({
      ms: (Math.max(ms, 1) * itemSets.length) / CROSS_CHUNK,
      task: {
        kind: 'cross', ...p, baseline: out.frontiers[p.monster]?.[p.family]?.baseline.loadout ?? null, itemSets,
      } satisfies CrossTask,
    })));
    const results: Extract<TaskResult, { kind: 'cross' }>[] = [];
    return {
      jobs: tasks.map(({ ms, task }, i) => job(task, ms, (r) => { results[i] = r; })),
      add: () => tasks.forEach(({ task: t }, i) => {
        const f = out.frontiers[t.monster]![t.family]!;
        const keys = seen.get(f) ?? new Set<string>();
        seen.set(f, keys);
        for (const [k, p] of results[i].result.entries()) {
          const key = JSON.stringify(p.loadout);
          if (keys.has(key)) continue;
          keys.add(key);
          darts.set(p, results[i].darts[k]);
          (f.alternatives ??= []).push(p);
        }
      }),
    };
  };
  const mean = curveMs.reduce((sum, ms) => sum + ms, 0) / (curveMs.length || 1);
  /** Jobs reporting every loadout not reported yet, each loadout once. */
  const reports = () => {
    const waiting = new Map<string, { task: Pick<ReportTask, 'monster' | 'family'>; points: Map<string, FrontierPoint[]> }>();
    for (const { monster, family } of pairs) {
      for (const p of out.frontiers[monster]?.[family]?.alternatives ?? []) {
        if (!Number.isNaN(p.dps)) continue;
        const key = reportKey(monster, family, p);
        const known = reported.get(key);
        if (known !== undefined) {
          p.dps = known;
          continue;
        }
        const pair = pairKey(monster, family);
        if (!waiting.has(pair)) waiting.set(pair, { task: { monster, family }, points: new Map() });
        const { points } = waiting.get(pair)!;
        if (!points.has(key)) points.set(key, []);
        points.get(key)!.push(p);
      }
    }
    return [...waiting.values()].flatMap(({ task, points }) => chunks([...points], REPORT_CHUNK).map((batch) => job(
      { kind: 'report', ...task, loadouts: batch.map(([, [p]]) => [p.loadout, darts.get(p)!]) } satisfies ReportTask,
      batch.length * mean * REPORT_WEIGHT,
      (r) => batch.forEach(([key, ps], k) => {
        reported.set(key, r.result[k]);
        ps.forEach((p) => { p.dps = r.result[k]; });
      }),
    )));
  };

  // There are only a few joint searches to keep the workers busy, so meanwhile the cost curves' other loadouts are
  // reported and the curves' item sets checked at every monster; the joint search's own sets are only checked after.
  const curveReports = reports();
  const fromCurves = crossesFrom(new Map());
  const curveSets = new Map(FAMILIES.map((f) => [f, setsByFamily.get(f)!.size]));
  await runPhase('joint', [
    ...joints.map((t) => job(t, mean, (r) => r.result.forEach((ids) => addSet(t.family, ids)))),
    ...curveReports,
    ...fromCurves.jobs,
  ]);
  fromCurves.add();

  const fromJoint = crossesFrom(curveSets);
  await runPhase('cross', [...fromJoint.jobs, ...reports()]);
  fromJoint.add();

  await runPhase('report', reports());
  return out;
};
