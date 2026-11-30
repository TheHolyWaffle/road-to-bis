import {
  BEAM, buildPath, type Path, type PathInput,
} from './path';

export type PathReply = { path: Path; refined: boolean } | { error: string };


// The greedy path comes back first, so there's something to show while the wider search runs. When only the budget
// changed, the last path is still up, so only the budget is planned.
self.onmessage = (e: MessageEvent<PathInput>) => {
  try {
    if (!e.data.everyBudget) self.postMessage({ path: buildPath(e.data), refined: false } satisfies PathReply);
    self.postMessage({ path: buildPath({ ...e.data, beam: BEAM }), refined: true } satisfies PathReply);
  } catch (err) {
    self.postMessage({ error: String(err) } satisfies PathReply);
  }
};
