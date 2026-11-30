import { budgetCurve, type BudgetPoint, type PathInput } from './path';

export interface CurveRequest {
  /** With `beam` and `everyBudget` set, as the path worker's refined path came from. */
  input: PathInput;
  budgets: number[];
}

export type CurveReply = { point: BudgetPoint } | { done: true } | { error: string };

self.onmessage = (e: MessageEvent<CurveRequest>) => {
  try {
    for (const point of budgetCurve(e.data.input, e.data.budgets)) self.postMessage({ point } satisfies CurveReply);
    self.postMessage({ done: true } satisfies CurveReply);
  } catch (err) {
    self.postMessage({ error: String(err) } satisfies CurveReply);
  }
};
