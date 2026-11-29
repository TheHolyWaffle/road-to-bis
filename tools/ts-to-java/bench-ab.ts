// Times the Java calc at another commit against the working tree, interleaved and under the benchmark lock, so that
// both see the same machine. Prints each workload's runs and medians; nothing is recorded.
//   node tools/ts-to-java/bench-ab.ts <git ref> [workloads, default dps,ttk,bossTtk,npc] [pairs, default 3]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBenchLock } from './bench-lock.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [ref, workloadsArg, pairsArg] = process.argv.slice(2);
if (!ref) throw new Error('Usage: bench-ab.ts <git ref> [workloads] [pairs]');
const workloads = (workloadsArg ?? 'dps,ttk,bossTtk,npc').split(',');
const pairs = Number(pairsArg ?? 3);

const base = mkdtempSync(path.join(tmpdir(), 'dps-java-ab-'));
execFileSync('git', ['worktree', 'add', '-q', '--detach', base, ref], { cwd: root, stdio: 'inherit' });
mkdirSync(path.join(base, 'scratch'), { recursive: true });
symlinkSync(path.join(root, 'scratch', 'dps-golden'), path.join(base, 'scratch', 'dps-golden'));

const time = (tree: string, only: string) => {
  const out = path.join(tree, 'runelite', 'dps-calc', 'build', 'ab.json');
  execFileSync('./gradlew', ['-q', 'bench', `-PbenchOut=${out}`, `-PbenchOnly=${only}`], { cwd: path.join(tree, 'runelite'), stdio: 'ignore' });
  const r = JSON.parse(readFileSync(out, 'utf8')) as Record<string, number>;
  return [r[`${only}Us`], r[`${only}Kb`]];
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

try {
  withBenchLock(() => {
    for (const w of workloads) {
      const a: number[][] = [];
      const b: number[][] = [];
      for (let i = 0; i < pairs; i++) {
        a.push(time(base, w));
        b.push(time(root, w));
      }
      const fmt = (rs: number[][]) => `${rs.map((r) => r[0].toFixed(1)).join(' ')} µs (median ${median(rs.map((r) => r[0])).toFixed(1)}, ${median(rs.map((r) => r[1])).toFixed(1)} KB)`;
      const d = (median(b.map((r) => r[0])) / median(a.map((r) => r[0])) - 1) * 100;
      console.log(`${w.padEnd(8)} ${ref}: ${fmt(a)}\n${''.padEnd(8)} tree: ${fmt(b)}  ${d >= 0 ? '+' : ''}${d.toFixed(1)}%`);
    }
  });
} finally {
  execFileSync('git', ['worktree', 'remove', '--force', base], { cwd: root, stdio: 'inherit' });
  if (existsSync(base)) rmSync(base, { recursive: true, force: true });
}
