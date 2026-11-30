import { budgetCurve, type BudgetPoint, type PathInput } from './path';

export interface CurveRequest {
  /** With `beam` and `everyBudget` set, as the path worker's refined path came from. */
  input: PathInput;
  budgets: number[];
}

/** A budget that fails to plan just leaves a gap in the curve. */
export type CurveReply = { point: BudgetPoint } | { done: true };

self.onmessage = (e: MessageEvent<CurveRequest>) => {
  try {
    for (const point of budgetCurve(e.data.input, e.data.budgets)) self.postMessage({ point } satisfies CurveReply);
  } finally {
    self.postMessage({ done: true } satisfies CurveReply);
  }
};
