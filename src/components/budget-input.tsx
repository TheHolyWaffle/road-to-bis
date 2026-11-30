import { InfoTip } from './info-tip';

interface Props {
  /** In millions of gp; null for no limit. */
  budgetM: number | null;
  onBudgetM: (m: number | null) => void;
}

export const BudgetInput = ({ budgetM, onBudgetM }: Props) => (
  <label className="budget-inline">
    <span>Budget</span>
    <input
      type="number"
      min={0}
      placeholder="No limit"
      value={budgetM ?? ''}
      onChange={(e) => onBudgetM(e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value)))}
    />
    <span className="unit">M gp</span>
    <InfoTip label="budget">
      How much gp you can put in, after selling what the path replaces. The steps within it are planned for that amount,
      so they can differ from the plan without a budget. Steps past your budget are dimmed, and the table above the path
      shows your setups once you&apos;ve done them. Changing it after a search updates the plan without searching again.
    </InfoTip>
  </label>
);
