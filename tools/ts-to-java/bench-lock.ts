// One benchmark at a time on this machine, as timing runs in other worktrees would skew each other.
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const lock = path.join(tmpdir(), 'dps-java-bench.lock');

export const withBenchLock = <R>(f: () => R): R => {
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
  try {
    return f();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
};
