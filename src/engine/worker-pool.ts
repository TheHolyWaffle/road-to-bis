import type { OnProgress, SearchContext, Task, TaskResult } from './task-runner';
import type { WorkerRequest } from './calc-worker';
import { pairKey } from './types';

interface Pending {
  task: Task;
  keys: string[];
  resolve: (r: TaskResult) => void;
  reject: (e: Error) => void;
  onProgress?: OnProgress;
}

/** The monsters and styles whose DPS a task works out, which the worker that runs it keeps cached. */
export const cacheKeys = (task: Task) => (task.kind === 'joint'
  ? task.members.map((m) => pairKey(m.monster, task.family))
  : [pairKey(task.monster, task.family)]);

/**
 * Which queued task a worker takes: the first whose DPS it has cached from earlier tasks, since a cold worker works
 * all of that out again, or else the first.
 */
export const nextTask = (queue: { keys: string[] }[], cached: ReadonlySet<string>) => {
  const i = queue.findIndex((t) => t.keys.some((k) => cached.has(k)));
  return i === -1 ? 0 : i;
};

/** One worker per core, leaving one for the page. */
export const poolSize = () => Math.max(1, (navigator.hardwareConcurrency || 4) - 1);

export class WorkerPool {
  private workers: Worker[] = [];

  get size() {
    return this.workers.length;
  }

  private idle: Worker[] = [];

  private cached = new Map<Worker, Set<string>>();

  private pumpQueued = false;

  private queue: (Pending & { id: number })[] = [];

  private inFlight = new Map<number, Pending>();

  private nextId = 0;

  private closed = false;

  constructor(ctx: SearchContext, size = poolSize()) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./calc-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; result?: TaskResult; error?: string; progress?: number }>) => {
        if (this.closed) return;
        const pending = this.inFlight.get(e.data.id)!;
        if (e.data.progress !== undefined) {
          pending.onProgress?.(e.data.progress);
          return;
        }
        this.inFlight.delete(e.data.id);
        if (e.data.error) pending.reject(new Error(e.data.error));
        else pending.resolve(e.data.result!);
        this.idle.push(w);
        this.pump();
      };
      // A worker that fails to load or crashes never replies, so its tasks would wait forever.
      w.onerror = (e) => {
        e.preventDefault();
        this.close(new Error(`A search worker stopped${e.message ? `: ${e.message}` : ''}. Reload the page and try again.`));
      };
      w.onmessageerror = () => this.close(new Error('A search worker stopped. Reload the page and try again.'));
      w.postMessage({ type: 'init', ctx } satisfies WorkerRequest);
      this.workers.push(w);
      this.idle.push(w);
      this.cached.set(w, new Set());
    }
  }

  run = (task: Task, onProgress?: OnProgress): Promise<TaskResult> => new Promise((resolve, reject) => {
    if (this.closed) {
      reject(new Error('Search cancelled'));
      return;
    }
    this.queue.push({
      id: this.nextId++, task, keys: cacheKeys(task), resolve, reject, onProgress,
    });
    // A phase's tasks are all queued before any is handed out, so each worker can be given one it has cached.
    if (this.pumpQueued) return;
    this.pumpQueued = true;
    queueMicrotask(() => {
      this.pumpQueued = false;
      this.pump();
    });
  });

  private pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop()!;
      const cached = this.cached.get(w)!;
      const [job] = this.queue.splice(nextTask(this.queue, cached), 1);
      job.keys.forEach((k) => cached.add(k));
      this.inFlight.set(job.id, job);
      job.onProgress?.(0);
      w.postMessage({ type: 'task', id: job.id, task: job.task } satisfies WorkerRequest);
    }
  }

  private close(err: Error) {
    if (this.closed) return;
    this.closed = true;
    this.workers.forEach((w) => w.terminate());
    [...this.queue, ...this.inFlight.values()].forEach((j) => j.reject(err));
    this.queue = [];
    this.inFlight.clear();
    this.idle = [];
  }

  terminate() {
    this.close(new Error('Search cancelled'));
  }
}
