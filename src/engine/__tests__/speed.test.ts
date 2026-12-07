import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildCandidates, buyBackCosts, ownedParts, resaleValues,
} from '../candidates';
import {
  BEAM, budgetCurve, buildPath, curveBudgets, type PathInput,
} from '../path';
import { indexPrices } from '../prices';
import { runSearch, type SearchOutput } from '../search';
import { createTaskRunner, type Task, type TaskResult } from '../task-runner';
import { cacheKeys, nextTask } from '../worker-pool';
import { monsterLabel } from '../build-player';
import { FAMILIES, type MonsterSpec } from '../types';
import { findMonsterKey, taskOnly } from '../../lib/monster-presets';
import { sampleSettings, sampleBank } from './fixtures';

const scratch = new URL('../../../scratch/', import.meta.url);
const mappingFile = new URL('mapping.json', scratch);
const latestFile = new URL('latest.json', scratch);

const BOSSES: [name: string, version?: string][] = [
  ['Vorkath', 'Post-quest'], ['General Graardor'], ["Kree'arra"], ['Commander Zilyana'], ['Zulrah', 'Serpentine'],
  ['Alchemical Hydra', 'Electric'], ['Cerberus'], ['Vardorvis', 'Post-quest'],
];

/** CPU ms, which other load on the machine skews far less than wall time. */
const cpuMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

const time = <T>(f: () => T): [T, number] => {
  const t = cpuMs();
  const r = f();
  return [r, cpuMs() - t];
};

/**
 * Times the search and path on the sample bank and checks their output against a golden run, so a speed-up can't
 * change results. `SPEED_BOSSES` picks how many bosses and `SPEED_WORKERS` the pool size; the first run for a count
 * records the golden, so record it before changing anything. Reports go to `scratch/speed/`.
 */
describe.skipIf(!existsSync(mappingFile) || !process.env.SPEED)('speed', () => {
  it('times the search and path', async () => {
    const n = Number(process.env.SPEED_BOSSES ?? 3);
    const dir = new URL('speed/', scratch);
    mkdirSync(dir, { recursive: true });
    const golden = new URL(`golden-${n}.json`, dir);

    const prices = indexPrices(JSON.parse(readFileSync(mappingFile, 'utf8')), JSON.parse(readFileSync(latestFile, 'utf8')).data);
    const { ownedIds, quantities } = sampleBank();
    const upgrades = buildCandidates(ownedIds, prices, {
      families: FAMILIES, excluded: new Set(), ownedQuantities: quantities, includeEarned: false,
    });
    const monsters: MonsterSpec[] = BOSSES.slice(0, n).map((b) => findMonsterKey(b)!).map((key) => ({
      key, weight: 1, families: FAMILIES, onTask: taskOnly(key),
    }));
    const candidates = upgrades.map((u) => [u.itemIds[0], u.cost] as [number, number]);
    // As the app's pool runs it: each worker has its own runner, so its own caches, and takes the next task when free.
    const workers = Number(process.env.SPEED_WORKERS ?? 11);
    const runners = Array.from({ length: workers }, () => createTaskRunner({
      ownedIds, settings: sampleSettings, monsters, candidates,
    }));
    const clocks = Array<number>(workers).fill(0);
    const cached = runners.map(() => new Set<string>());
    const phaseMs: Record<string, number> = {};
    let longest = 0;
    const timed: { label: string; ms: number }[] = [];
    // A phase's tasks are queued together; then the worker free first takes the next one, as the pool hands them out.
    const queue: { task: Task; keys: string[]; resolve: (r: TaskResult) => void }[] = [];
    const phaseWall: string[] = [];
    const drain = async () => {
      clocks.fill(Math.max(...clocks));
      const from = clocks[0];
      const kind = queue[0].task.kind;
      while (queue.length) {
        // Yields between tasks, or vitest's worker times out.
        await new Promise((r) => { setTimeout(r); });
        const k = clocks.indexOf(Math.min(...clocks));
        const i = process.env.SPEED_AFFINITY === '0' ? 0 : nextTask(queue, cached[k]);
        const [{ task, keys, resolve }] = queue.splice(i, 1);
        keys.forEach((key) => cached[k].add(key));
        const t = cpuMs();
        const r = runners[k](task);
        const ms = cpuMs() - t;
        clocks[k] += ms;
        longest = Math.max(longest, ms);
        phaseMs[task.kind] = (phaseMs[task.kind] ?? 0) + ms;
        timed.push({ label: `${task.kind} ${task.kind === 'joint' ? '' : monsterLabel(task.monster)} ${task.family}`, ms });
        // The search orders work by how long tasks took, which shows in its output; calcs make that repeatable.
        resolve({ ...r, ms: r.calcs });
      }
      phaseWall.push(`${kind} ${((Math.max(...clocks) - from) / 1000).toFixed(1)}s`);
    };
    const t0 = cpuMs();
    // SPEED_SEARCH=0 times only the path, on the golden run's search output.
    const search: SearchOutput = process.env.SPEED_SEARCH === '0' ? JSON.parse(readFileSync(golden, 'utf8')).search : await runSearch({ monsters, ownedIds, workers }, (task: Task) => new Promise<TaskResult>((resolve) => {
      if (!queue.length) setTimeout(drain);
      queue.push({ task, keys: cacheKeys(task), resolve });
    }), () => {});
    const searchMs = cpuMs() - t0;
    const lines = [
      `${n} bosses: search CPU ${(searchMs / 1000).toFixed(2)}s (${Object.entries(phaseMs).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)}s`).join(', ')}), ${search.calcs} calcs`,
      `wall on ${workers} workers ${(Math.max(...clocks) / 1000).toFixed(2)}s (${phaseWall.join(', ')}); longest task ${(longest / 1000).toFixed(2)}s`,
      `slowest: ${timed.sort((a, b) => b.ms - a.ms).slice(0, 8).map((t) => `${t.label} ${(t.ms / 1000).toFixed(1)}s`).join(', ')}`,
    ];
    const results: Record<string, unknown> = { search };
    // SPEED_PATH=0 times only the search.
    for (const sell of process.env.SPEED_PATH === '0' ? [] : [false, true]) {
      const input: PathInput = {
        monsters,
        frontiers: search.frontiers,
        ownedIds,
        buyCost: new Map([...buyBackCosts(ownedIds, prices), ...candidates]),
        resale: resaleValues(ownedIds, prices, upgrades),
        ...ownedParts(upgrades, ownedIds, prices, quantities, false),
        sell,
      };
      const [greedy, greedyMs] = time(() => buildPath(input));
      const [beam, beamMs] = time(() => buildPath({ ...input, beam: BEAM }));
      const budgets = curveBudgets(input, beam.everyBudget!);
      const [curve, curveMs] = time(() => [...budgetCurve({ ...input, beam: BEAM, everyBudget: beam.everyBudget }, budgets)]);
      const budget = budgets[Math.floor(budgets.length / 2)];
      const [planned, budgetMs] = time(() => buildPath({
        ...input, beam: BEAM, budget, everyBudget: beam.everyBudget,
      }));
      results[sell ? 'sell' : 'keep'] = {
        greedy, beam, curve, planned,
      };
      lines.push(`${sell ? 'sell' : 'keep'}: greedy ${(greedyMs / 1000).toFixed(2)}s, beam ${(beamMs / 1000).toFixed(2)}s, curve of ${budgets.length} ${(curveMs / 1000).toFixed(2)}s, one budget ${(budgetMs / 1000).toFixed(2)}s`);
    }
    const json = JSON.stringify(results);
    writeFileSync(new URL(`last-${n}.json`, dir), json);
    if (!existsSync(golden)) {
      // A partial run's golden would fail every full run after it.
      if (process.env.SPEED_PATH === '0') throw new Error(`No ${golden.pathname} yet: record one with a full run first.`);
      writeFileSync(golden, json);
      lines.push('recorded golden');
    } else {
      // How many calcs it took, and in what order the search filled in its records, aren't results.
      const canonical = (x: { search: SearchOutput }) => JSON.stringify({ ...x, search: { ...x.search, calcs: 0 } }, (_, v) => (
        v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
      const expected = JSON.parse(readFileSync(golden, 'utf8'));
      if (process.env.SPEED_PATH === '0') {
        delete expected.keep;
        delete expected.sell;
      }
      lines.push(canonical(results as { search: SearchOutput }) === canonical(expected) ? 'same as golden' : 'DIFFERENT FROM GOLDEN');
    }
    writeFileSync(new URL(`report-${n}.txt`, dir), `${lines.join('\n')}\n`);
    writeFileSync(new URL(`tasks-${n}.txt`, dir), timed.map((t) => `${t.label} ${t.ms.toFixed(0)}`).join('\n'));
    expect(lines.at(-1)).not.toBe('DIFFERENT FROM GOLDEN');
  }, 3_600_000);
});
