// Benchmarks the Java calc and appends the run to runelite/dps-calc/bench/results.jsonl, one line per run.
//   node tools/ts-to-java/bench.ts                       gate, then a timeline run for the current commit
//   node tools/ts-to-java/bench.ts --experiment "<idea>"  the same, kept off the timeline as a named experiment
//   node tools/ts-to-java/bench.ts --no-gate              skip the gate (numbers only, never to justify a merge)
// The gate: the generated Java is what the converter writes, every golden test passes, and no more golden values
// differ from the TypeScript's in the last bit than in the baseline.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const gradleDir = path.join(root, 'runelite');
const build = path.join(gradleDir, 'dps-calc', 'build');
const results = path.join(gradleDir, 'dps-calc', 'bench', 'results.jsonl');

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const experiment = flag('--experiment');
const gate = !args.includes('--no-gate');

type Run = Record<string, number | string | boolean | null>;

const run = (cmd: string, cmdArgs: string[], cwd = root) => execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const history = (): Run[] => (existsSync(results)
  ? readFileSync(results, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Run)
  : []);

// Lower is better for every metric.
const METRICS: [string, string][] = [
  ['dpsUs', 'µs per optimizer step (bonuses + calc + DPS)'],
  ['dpsKb', 'KB allocated per optimizer step'],
  ['ttkUs', 'µs per TTK distribution'],
  ['ttkKb', 'KB allocated per TTK distribution'],
  ['bossTtkUs', 'µs per TTK distribution, 1k-10k HP monsters'],
  ['bossTtkKb', 'KB allocated per TTK distribution, 1k-10k HP'],
  ['npcUs', 'µs per monster-vs-player DPS'],
  ['npcKb', 'KB allocated per monster-vs-player DPS'],
  ['dataLoadMs', 'ms to load the item, monster and spell data'],
  ['dataHeapMb', 'MB of heap after loading the data'],
];

const past = history();
const timeline = past.filter((r) => !r.experiment);
let inexact: number | null = null;
if (gate) {
  run('node', ['tools/ts-to-java/convert.ts', '--check']);
  run('./gradlew', ['-q', 'test'], gradleDir);
  inexact = Number(readFileSync(path.join(build, 'golden-inexact.txt'), 'utf8').split('\n')[0]);
  const baseline = timeline.reduce((m, r) => (typeof r.inexact === 'number' ? Math.min(m, r.inexact) : m), Infinity);
  if (inexact > baseline) {
    console.error(`Gate failed: ${inexact} golden values differ from the TypeScript's in the last bit, baseline ${baseline}.`
      + ` See ${path.join(build, 'golden-inexact.txt')}.`);
    process.exit(1);
  }
}

mkdirSync(build, { recursive: true });
const out = path.join(build, 'bench.json');
// One benchmark at a time on this machine, as runs in other worktrees would skew each other's timings.
const lock = path.join(tmpdir(), 'dps-java-bench.lock');
const sleep = new Int32Array(new SharedArrayBuffer(4));
for (let waited = false; ;) {
  try {
    mkdirSync(lock);
    break;
  } catch {
    const since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
    if (since !== undefined && Date.now() - since > 20 * 60_000) rmSync(lock, { recursive: true, force: true });
    if (!waited) console.log('Waiting for another benchmark to finish...');
    waited = true;
    Atomics.wait(sleep, 0, 0, 2000);
  }
}
// Each workload in its own JVM, as one's JIT profile slows the next.
const numbers: Run = {};
try {
  for (const only of ['dps', 'ttk', 'bossTtk', 'npc']) {
    run('./gradlew', ['-q', 'bench', `-PbenchOut=${out}`, `-PbenchOnly=${only}`], gradleDir);
    const r = JSON.parse(readFileSync(out, 'utf8')) as Run;
    for (const [k, v] of Object.entries(r)) {
      // Every JVM loads the data, and the fastest load is the least noisy.
      if (!(k in numbers) || (k === 'dataLoadMs' && (v as number) < (numbers[k] as number))) numbers[k] = v;
    }
  }
} finally {
  rmSync(lock, { recursive: true, force: true });
}
const entry: Run = {
  date: new Date().toISOString(),
  commit: git('rev-parse', '--short', 'HEAD'),
  subject: git('log', '-1', '--format=%s'),
  dirty: git('status', '--porcelain', '--', 'runelite', 'tools').length > 0,
  experiment: experiment ?? null,
  gated: gate,
  inexact,
  ...numbers,
};
mkdirSync(path.dirname(results), { recursive: true });
appendFileSync(results, `${JSON.stringify(entry)}\n`);

const prev = timeline.at(-1);
const first = timeline[0];
const fmt = (v: unknown) => (typeof v === 'number' ? v.toFixed(v < 10 ? 2 : 1) : '-');
const pct = (now: number, then: unknown) => (typeof then === 'number' && then > 0
  ? `${now <= then ? '' : '+'}${(((now - then) / then) * 100).toFixed(1)}%` : '');
console.log(`\n${experiment ? `Experiment "${experiment}"` : 'Timeline run'} at ${entry.commit}${entry.dirty ? ' (dirty)' : ''}`
  + `${inexact === null ? '' : `, ${inexact} inexact golden values`}`);
for (const [key, label] of METRICS) {
  const now = numbers[key] as number;
  console.log(`  ${label.padEnd(50)} ${fmt(now).padStart(9)}  vs last ${pct(now, prev?.[key]).padStart(7)}  vs first ${pct(now, first?.[key]).padStart(7)}`);
}
