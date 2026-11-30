import { PROGRESS_INTERVAL_MS } from './phase-progress';
import { createTaskRunner, type SearchContext, type Task } from './task-runner';

export type WorkerRequest =
  | { type: 'init'; ctx: SearchContext }
  | { type: 'task'; id: number; task: Task };

let run: ReturnType<typeof createTaskRunner> | null = null;

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    run = createTaskRunner(msg.ctx);
    return;
  }
  try {
    let last = performance.now();
    const result = run!(msg.task, (progress) => {
      const now = performance.now();
      if (now - last < PROGRESS_INTERVAL_MS) return;
      last = now;
      self.postMessage({ id: msg.id, progress });
    });
    self.postMessage({ id: msg.id, result });
  } catch (err) {
    self.postMessage({ id: msg.id, error: String(err) });
  }
};
