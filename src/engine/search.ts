import { isDefined } from './dps-calc';
import { phaseSeconds, phaseTiming, SLOWEST } from './path';
import { phaseFraction, PROGRESS_INTERVAL_MS, type TaskProgress } from './phase-progress';
import type {
  CrossTask, FrontierTask, JointMember, JointTask, OnProgress, ReportTask, Task, TaskResult,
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
    onResult: (t: T, r: TaskResult, i: number) => void,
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
      onResult(t, r, i);
      out.calcs += r.calcs;
      p.ms = r.ms;
      p.fraction = 1;
      done++;
      if (done === tasks.length) report();
      else reportSometimes();
    }));
  };

  // Found loadouts come back unreported, with the dart their blowpipe fires; report tasks fill in their DPS.
  const darts = new Map<FrontierPoint, number | null>();
  const reported = new Map<string, number>();
  const reportKey = (monster: string, family: Family, p: FrontierPoint) => `${monster}|${family}|${JSON.stringify(p.loadout)}|${darts.get(p)}`;
  /** Tasks reporting every loadout not reported yet, each loadout once, and what fills in their results. */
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
        const pair = `${monster}|${family}`;
        if (!waiting.has(pair)) waiting.set(pair, { task: { monster, family }, points: new Map() });
        const { points } = waiting.get(pair)!;
        if (!points.has(key)) points.set(key, []);
        points.get(key)!.push(p);
      }
    }
    const batches = [...waiting.values()].flatMap(({ task, points }) => chunks([...points], REPORT_CHUNK).map((batch) => ({
      task: { kind: 'report', ...task, loadouts: batch.map(([, [p]]) => [p.loadout, darts.get(p)!]) } satisfies ReportTask,
      batch,
    })));
    return {
      tasks: batches.map((b) => b.task),
      fill: (i: number, values: number[]) => batches[i].batch.forEach(([key, points], k) => {
        reported.set(key, values[k]);
        points.forEach((p) => { p.dps = values[k]; });
      }),
    };
  };

  const curveMs: number[] = [];
  // Melee curves take longest, with more weapons and attack types, then ranged; starting them first keeps any one from
  // running on alone at the end.
  const curveOrder = [...pairs.keys()].sort((a, b) => FAMILIES.indexOf(pairs[a].family) - FAMILIES.indexOf(pairs[b].family));
  await runPhase('curves', curveOrder.map((i): FrontierTask => ({ kind: 'frontier', ...pairs[i] })), (t, r, k) => {
    if (r.kind !== 'frontier') return;
    (out.frontiers[t.monster] ??= {})[t.family] = r.result;
    r.result.alternatives?.forEach((p, j) => darts.set(p, r.darts[j]));
    curveMs[curveOrder[k]] = r.ms;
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
  // Slow cost curves mean slow checks, so those go first and no worker is left with them at the end.
  const byCurveMs = pairs.map((p, i) => ({ ...p, ms: curveMs[i] })).sort((a, b) => b.ms - a.ms);
  /** Cross checks of each style's item sets from the `from`th on. */
  const crossesFrom = (from: Map<Family, number>) => byCurveMs.flatMap(({ ms, ...p }) => chunks(
    [...setsByFamily.get(p.family)!.values()].slice(from.get(p.family)),
    CROSS_CHUNK,
  ).map((itemSets) => ({
    ms: (Math.max(ms, 1) * itemSets.length) / CROSS_CHUNK,
    task: {
      kind: 'cross', ...p, baseline: out.frontiers[p.monster]?.[p.family]?.baseline.loadout ?? null, itemSets,
    } satisfies CrossTask,
  })));
  // A loadout found with an item set counts once, where the first set in order found it.
  const seen = new Map<Frontier, Set<string>>();
  const addCrossResults = (crosses: { task: CrossTask }[], results: Extract<TaskResult, { kind: 'cross' }>[]) => crosses.forEach(({ task: t }, i) => {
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
  });
  const mean = curveMs.reduce((sum, ms) => sum + ms, 0) / (curveMs.length || 1);
  const reportMs = (t: ReportTask) => t.loadouts.length * mean * REPORT_WEIGHT;

  // There are only a few joint searches to keep the workers busy, so meanwhile the cost curves' other loadouts are
  // reported and the curves' item sets checked at every monster; the joint search's own sets are only checked after.
  const curveReports = reports();
  const fromCurves = crossesFrom(new Map());
  const curveSets = new Map(FAMILIES.map((f) => [f, setsByFamily.get(f)!.size]));
  const curveCrossResults: Extract<TaskResult, { kind: 'cross' }>[] = [];
  await runPhase<JointTask | ReportTask | CrossTask>('joint', [...joints, ...curveReports.tasks, ...fromCurves.map((c) => c.task)], (t, r, i) => {
    if (t.kind === 'joint' && r.kind === 'joint') r.result.forEach((ids) => addSet(t.family, ids));
    if (r.kind === 'report') curveReports.fill(i - joints.length, r.result);
    if (r.kind === 'cross') curveCrossResults[i - joints.length - curveReports.tasks.length] = r;
  }, [...joints.map(() => mean), ...curveReports.tasks.map(reportMs), ...fromCurves.map((c) => c.ms)]);
  addCrossResults(fromCurves, curveCrossResults);

  const fromJoint = crossesFrom(curveSets);
  const jointCrossResults: Extract<TaskResult, { kind: 'cross' }>[] = [];
  const checkedReports = reports();
  await runPhase<CrossTask | ReportTask>('cross', [...fromJoint.map((c) => c.task), ...checkedReports.tasks], (_, r, i) => {
    if (r.kind === 'cross') jointCrossResults[i] = r;
    if (r.kind === 'report') checkedReports.fill(i - fromJoint.length, r.result);
  }, [...fromJoint.map((c) => c.ms), ...checkedReports.tasks.map(reportMs)]);
  addCrossResults(fromJoint, jointCrossResults);

  const jointReports = reports();
  await runPhase('report', jointReports.tasks, (_, r, i) => {
    if (r.kind === 'report') jointReports.fill(i, r.result);
  });
  return out;
};
