export interface TaskProgress {
  /** Expected run time, relative to the phase's other tasks. */
  weight: number;
  /** When a worker picked it up, or null while it waits. */
  start: number | null;
  /** How much of it is done, from 0 to 1. */
  fraction: number;
  /** How long it took, once finished. */
  ms: number | null;
}

/** How often progress is passed on: by workers, and from the search to the page. */
export const PROGRESS_INTERVAL_MS = 100;

/** Below this, a running task's own progress says too little about how long it will take. */
const TRUSTED_FRACTION = 0.1;

/**
 * How far through a phase is, as a share of its expected wall time: the time so far, over that plus how long the
 * unfinished tasks should take spread over the workers. Counting finished work instead would race ahead while the
 * workers are busy and stall while the last few slow tasks run alone.
 */
export const phaseFraction = (tasks: TaskProgress[], workers: number, startedAt: number, now: number): number => {
  if (tasks.every((t) => t.ms !== null)) return 1;
  const runFor = (t: TaskProgress) => (t.start === null ? 0 : now - t.start);
  const ownEstimate = (t: TaskProgress) => (t.fraction >= TRUSTED_FRACTION ? runFor(t) / t.fraction : null);

  let knownMs = 0;
  let knownWeight = 0;
  for (const t of tasks) {
    const ms = t.ms ?? ownEstimate(t);
    if (ms === null) continue;
    knownMs += ms;
    knownWeight += t.weight;
  }
  if (!knownWeight) {
    const total = tasks.reduce((sum, t) => sum + t.weight, 0);
    return total ? tasks.reduce((sum, t) => sum + t.weight * t.fraction, 0) / total : 0;
  }
  const msPerWeight = knownMs / knownWeight;

  // Each worker is free once its running task ends; waiting tasks go to whichever is free first, in queue order.
  const free: number[] = [];
  const waiting: number[] = [];
  for (const t of tasks) {
    if (t.ms !== null) continue;
    const total = ownEstimate(t) ?? t.weight * msPerWeight;
    if (t.start === null) waiting.push(total);
    else free.push(Math.max(0, total - runFor(t)));
  }
  while (free.length < workers) free.push(0);
  for (const ms of waiting) {
    const i = free.indexOf(Math.min(...free));
    free[i] += ms;
  }
  const elapsed = now - startedAt;
  const remaining = Math.max(...free);
  return elapsed + remaining > 0 ? elapsed / (elapsed + remaining) : 0;
};
