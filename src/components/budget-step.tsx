import { InfoTip } from './info-tip';
import { Step } from './step';

export interface SearchOptions {
  /** Also plan items that need an untradeable you'd have to earn, like the Infernal cape. */
  includeEarned: boolean;
}

interface Props {
  options: SearchOptions;
  onOptions: (o: SearchOptions) => void;
  canRun: string | null;
  running: boolean;
  onRun: () => void;
  onCancel: () => void;
}

export const BudgetStep = ({
  options, onOptions, canRun, running, onRun, onCancel,
}: Props) => (
  <Step index={4} title="Search">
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
        <button type="button" className="primary" disabled={!!canRun} onClick={onRun}>Plan my upgrades</button>
        {canRun && <p className="hint">{canRun}</p>}
      </>
    )}
  </Step>
);
