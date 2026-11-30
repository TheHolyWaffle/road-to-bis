import { BudgetInput } from './budget-input';
import { InfoTip } from './info-tip';
import { Step } from './step';

export interface SearchOptions {
  /** Also plan items that need an untradeable you'd have to earn, like the Infernal cape. */
  includeEarned: boolean;
}

interface Props {
  budgetM: number | null;
  onBudgetM: (m: number | null) => void;
  options: SearchOptions;
  onOptions: (o: SearchOptions) => void;
  /** Why the search can't run yet, or null when it can. */
  runBlocker: string | null;
  running: boolean;
  onRun: () => void;
  onCancel: () => void;
}

export const BudgetStep = ({
  budgetM, onBudgetM, options, onOptions, runBlocker, running, onRun, onCancel,
}: Props) => (
  <Step index={4} title="Search">
    <BudgetInput budgetM={budgetM} onBudgetM={onBudgetM} />

    <label className="check">
      <input type="checkbox" checked={options.includeEarned} onChange={(e) => onOptions({ ...options, includeEarned: e.target.checked })} />
      Untradeables to earn
      <InfoTip label="untradeables to earn">
        Also plan items you earn rather than buy, such as the Infernal cape or Dizana&apos;s quiver, and items made with
        one. They count as almost free, so they come early in the path. Off: the path only has items you can buy.
      </InfoTip>
    </label>

    {running ? (
      <div className="row">
        <button type="button" className="primary" disabled>Searching…</button>
        <button type="button" className="quiet" onClick={onCancel}>Stop search</button>
      </div>
    ) : (
      <>
        <button type="button" className="primary" disabled={!!runBlocker} onClick={onRun}>Plan my upgrades</button>
        {runBlocker && <p className="hint">{runBlocker}</p>}
      </>
    )}
  </Step>
);
