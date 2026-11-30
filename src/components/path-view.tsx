import { Fragment, useState } from 'react';
import { monsterLabel } from '../engine/build-player';
import { bundleReason } from '../engine/bundle-reason';
import { itemById } from '../engine/items';
import {
  type BudgetPoint, type EncounterState, killSeconds, type Path, type PathStep, statesAfter,
} from '../engine/path';
import { FAMILY_LABEL } from '../engine/types';
import {
  equipmentImage, formatDps, formatGp, formatPercent, formatSeconds, plural, wikiLink,
} from '../lib/format';
import { BudgetCurve } from './budget-curve';
import { BudgetInput } from './budget-input';
import { Up } from './encounters-panel';
import { Gp } from './gp';
import { InfoTip } from './info-tip';
import { ItemIcon } from './item-icon';
import { type ItemAction, LoadoutIcons } from './loadout-icons';
import { MonsterLink } from './monster-link';

interface Props {
  path: Path;
  /** In millions of gp; null shows the whole path. */
  budgetM: number | null;
  onBudgetM: (m: number | null) => void;
  /** How many steps fit `shownBudget`. */
  within: number;
  /** The budget the path shown was planned for, in gp, which lags `budgetM` while its plan is on its way. */
  shownBudget: number | null;
  updating: boolean;
  /** Each budget's own plan, for the chart; null before the path for every budget is known. */
  curve: { points: BudgetPoint[]; total: number; done: boolean } | null;
  /** Sell gear once the path no longer uses it. */
  sell: boolean;
  onSell: (sell: boolean) => void;
  stale: boolean;
  /** Why the search can't run yet, or null when it can. */
  runBlocker: string | null;
  onRun: () => void;
  /** Still looking for a better order than the one shown. */
  refining: boolean;
  durationMs?: number;
  /** Blocks the items at every monster and searches again. */
  onBlock: (ids: number[]) => void;
  /** What an item's menu offers at a monster, besides its wiki page. */
  actions?: (id: number, monster: string) => ItemAction[];
  /** The name of the only fight, when there's just one. */
  onlyFight?: string;
}

const names = (ids: number[]) => ids.map((id) => itemById(id)?.name ?? `#${id}`).join(' + ');

const styleText = (s: EncounterState) => (s.family ? FAMILY_LABEL[s.family] : 'No usable setup');

const ItemLinks = ({ ids }: { ids: number[] }) => (
  <span className="upgrade-items">
    {ids.map((id) => {
      const item = itemById(id)!;
      return (
        <a key={id} className="wiki-item" href={wikiLink(item.name)} target="_blank" rel="noreferrer">
          <img src={equipmentImage(item.image)} alt="" />
          {item.name}
        </a>
      );
    })}
  </span>
);

const FightTimes = ({ path, before, after }: { path: Path; before: EncounterState[]; after: EncounterState[] }) => {
  const t0 = killSeconds(path, before);
  const t1 = killSeconds(path, after);
  const fights = path.encounters
    .map((e, k) => ({ e, from: t0[k], to: t1[k] }))
    .filter(({ e, from, to }) => e.phases.length > 1 && to < from - 1e-9);
  if (!fights.length) return null;
  return (
    <ul className="fight-times">
      {fights.map(({ e, from, to }) => (
        <li key={e.name}>
          {`${e.name}, whole kill: ${formatSeconds(from)} to ${formatSeconds(to)} `}
          <span className="up">{formatPercent(from / to - 1)}</span>
        </li>
      ))}
    </ul>
  );
};

const StepDetail = ({
  path, step, before, onBlock, actions, blockLabel,
}: { path: Path; step: PathStep; before: EncounterState[]; onBlock: () => void; actions: Props['actions']; blockLabel: string }) => {
  const pairs = step.states.map((after, i) => ({ after, b: before[i] }));
  const changed = pairs.filter(({ after, b }) => after.score > b.score + 1e-9);
  const same = pairs.filter((p) => !changed.includes(p));
  return (
    <div className="upgrade-detail">
      <FightTimes path={path} before={before} after={step.states} />
      {step.requiredFor ? (
        <p className="hint">
          Every setup at these monsters wears it, so the setups under Now already count it, and the rest of the path builds
          on it.
        </p>
      ) : (
        <>
          <div className="step-monsters">
            {changed.map(({ after, b }) => (
              <div key={after.monster} className="step-monster">
                <LoadoutIcons loadout={after.loadout} highlight={step.buy} actions={actions && ((id) => actions(id, after.monster))} />
                <div className="step-monster-info">
                  <MonsterLink monsterKey={after.monster} />
                  <span className="muted">
                    {after.family && <span className={`style-dot family-${after.family}`} aria-hidden />}
                    {b.family === after.family ? styleText(after) : `${styleText(b)} to ${styleText(after)}`}
                  </span>
                  <span className="step-dps">
                    {`${formatDps(b.score)} → ${formatDps(after.score)} DPS`}
                    <Up from={b.score} to={after.score} />
                  </span>
                </div>
              </div>
            ))}
          </div>
          {same.length > 0 && (
            <p className="hint">
              {'No faster at '}
              {same.map(({ after }, i) => (
                <Fragment key={after.monster}>
                  {i > 0 && ', '}
                  <MonsterLink monsterKey={after.monster} />
                </Fragment>
              ))}
            </p>
          )}
        </>
      )}
      <div className="step-footer">
        <div className="step-notes">
          {step.requiredFor && <ItemLinks ids={step.buy} />}
          {step.consumed.length > 0 && (
            <div className="row">
              <span className="hint">Uses up your</span>
              <ItemLinks ids={step.consumed} />
            </div>
          )}
          {step.sell.length > 0 && (
            <div className="row">
              <span className="hint">Sell, as nothing on your path uses them any more:</span>
              <ItemLinks ids={step.sell} />
            </div>
          )}
        </div>
        {!step.requiredFor && (
          <button type="button" className="quiet" onClick={onBlock}>
            {`Block ${step.buy.length > 1 ? 'these ' : ''}${blockLabel}`}
          </button>
        )}
      </div>
    </div>
  );
};

export const PathView = ({
  path, budgetM, onBudgetM, within, shownBudget, updating, curve, sell, onSell, stale, runBlocker, onRun, refining, durationMs, onBlock, actions, onlyFight,
}: Props) => {
  const [open, setOpen] = useState<number | null>(null);
  const reached = within > 0 ? path.steps[within - 1] : null;
  const last = path.steps.at(-1);
  const maxGain = Math.max(1e-9, ...path.steps.map((s) => s.gain));
  const oneFight = onlyFight !== undefined;

  return (
    <section className="results" aria-labelledby="results-title">
      <header className="results-head">
        <h2 id="results-title">Your path to best in slot</h2>
        <div className="results-controls">
          <label className="check">
            <input type="checkbox" checked={sell} onChange={(e) => onSell(e.target.checked)} />
            Sell what&apos;s replaced
            <InfoTip label="sell what's replaced">
              Gear sells back on the GE for close to what you paid, so a stepping stone costs little more than the 2% GE
              tax and the gap between buy and sell prices. On: once no style at any monster still uses an item, and no
              better setup on its way to best in slot does, the path sells it to pay for the next step. Gear the path
              never used, like spec weapons, is never sold. Changing this needs a new search, as the search looks for
              setups that are cheap after selling.
            </InfoTip>
          </label>
          <BudgetInput budgetM={budgetM} onBudgetM={onBudgetM} />
        </div>
      </header>
      {stale && (
        <div className="notice row spread">
          <span>Your gear, levels, monsters or search options changed since this search.</span>
          {runBlocker ?? <button type="button" className="primary" onClick={onRun}>Search again</button>}
        </div>
      )}
      <p className="hint">
        {last
          ? `Every step to best in slot, best value first: ${plural(path.steps.length, 'step')}, ${formatGp(last.totalSpent).text} gp in all, ${formatPercent(last.gain)} faster${oneFight ? '' : ' on average'}.`
          : 'Your gear is already the best this search could find.'}
        {shownBudget !== null && ` With ${formatGp(shownBudget).text} gp: ${reached ? `${plural(within, 'step')}, ${formatPercent(reached.gain)} faster.` : 'not enough for the first step.'}`}
        {durationMs !== undefined && ` Search took ${(durationMs / 1000).toFixed(1)}s.`}
        <span className={refining || updating ? 'planning' : 'planning invisible'} aria-hidden>
          {updating
            ? `Planning for ${budgetM === null ? 'no budget' : `${formatGp(budgetM * 1e6).text} gp`}…`
            : 'Looking for a better order…'}
        </span>
      </p>
      <p className="visually-hidden" role="status">
        {updating
          ? `Planning for ${budgetM === null ? 'no budget' : `${formatGp(budgetM * 1e6).text} gp`}…`
          : `Showing the plan for ${shownBudget === null ? 'no budget' : `${formatGp(shownBudget).text} gp`}.`}
      </p>
      {curve && curve.total > 1 && (
        <BudgetCurve points={curve.points} total={curve.total} done={curve.done} budgetM={budgetM} onBudgetM={onBudgetM} />
      )}

      {path.steps.length > 0 && (
        <div className="upgrade-row upgrade-header">
          <span className="rank">#</span>
          <span className="upgrade-header-item">Buy</span>
          <span className="upgrade-cost">Cost</span>
          <span className="upgrade-total">Spent so far</span>
          <span className="upgrade-header-value">
            {oneFight ? 'Faster' : 'Faster on average'}
            <InfoTip label={oneFight ? 'faster' : 'faster on average'}>
              {oneFight
                ? 'How much faster you kill than with your gear now.'
                : `How much faster you kill, on average over your monsters and weighted by how much you fight each, than
                with your gear now. Each counts by its own speed-up, so a slow kill matters as much as a fast one.`}
              {' The phases of a fight count together, by how long a whole kill takes.'}
            </InfoTip>
          </span>
        </div>
      )}
      <ol className="upgrade-list">
        {path.steps.map((step, i) => {
          const isOpen = open === i;
          const before = statesAfter(path, i);
          const helped = path.encounters.filter((e) => e.phases.some((j) => step.states[j].score > before[j].score + 1e-9)).length;
          const toggle = () => setOpen(isOpen ? null : i);
          const net = step.spent - step.refunded;
          const overBudget = i >= within;
          return [
            shownBudget !== null && i === within && (
              <li key="budget" className="budget-line">{`Over your ${formatGp(shownBudget).text} budget`}</li>
            ),
            <li
              key={i}
              className={[isOpen && 'is-open', overBudget && 'is-over'].filter(Boolean).join(' ') || undefined}
              style={{ borderLeft: `3px solid var(--${step.target.family})` }}
            >
              {/* Clicking anywhere on the row expands it; the rank button is the keyboard-accessible control. */}
              <div className="upgrade-row" onClick={(e) => { if (!(e.target as HTMLElement).closest('a, button')) toggle(); }}>
                <button type="button" className="rank" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} details for step ${i + 1}`} onClick={toggle}>
                  {i + 1}
                  <span className="chevron" aria-hidden />
                </button>
                <span className="upgrade-icons">
                  {step.buy.slice(0, 3).map((id) => <ItemIcon key={id} id={id} size={34} tabIndex={-1} />)}
                </span>
                <span className="upgrade-name">
                  <ul className="buy-list">
                    {step.buy.map((id, k) => (
                      <li key={id}>
                        <span className="buy-name">{names([id])}</span>
                        {step.buy.length > 1 && <Gp amount={step.costs[k]} />}
                      </li>
                    ))}
                  </ul>
                  {step.buy.length > 1 && (
                    <small className="together-note">
                      Only pays off together
                      <InfoTip label="only pays off together">
                        {bundleReason(before, step) ?? 'None of these is faster than what you have on its own, only together.'}
                      </InfoTip>
                    </small>
                  )}
                  {step.requiredFor ? (
                    <small>{`Required for ${step.requiredFor.map(monsterLabel).join(', ')}, so it comes first`}</small>
                  ) : (
                    <small>
                      {path.start.length > 1 // Phases of one fight still name the phase.
                        ? `For ${monsterLabel(step.target.monster)} (${FAMILY_LABEL[step.target.family].toLowerCase()})`
                        : FAMILY_LABEL[step.target.family]}
                      {helped > 1 && `, helps ${helped} fights`}
                      {`, ${formatPercent(step.gain - (i === 0 ? 0 : path.steps[i - 1].gain))}`}
                    </small>
                  )}
                  {step.sell.length > 0 && <small className="sell-note">{`Sell ${names(step.sell)}`}</small>}
                </span>
                <span className="upgrade-cost">
                  <Gp amount={Math.abs(net)} />
                  {net < 0 && <small>gp back</small>}
                  {step.refunded > 0 && <small>{`after selling for ${formatGp(step.refunded).text}`}</small>}
                </span>
                <span className="upgrade-total"><Gp amount={Math.max(0, step.totalSpent)} /></span>
                <span className="upgrade-value">
                  <span className="value-bar" aria-hidden><span style={{ width: `${Math.max(2, (step.gain / maxGain) * 100)}%` }} /></span>
                  <span className="value-number">{step.requiredFor ? 'Required' : formatPercent(step.gain)}</span>
                </span>
              </div>
              {isOpen && (
                <StepDetail
                  path={path}
                  step={step}
                  before={before}
                  onBlock={() => onBlock(step.buy)}
                  blockLabel={onlyFight === undefined ? 'everywhere' : `at ${onlyFight}`}
                  actions={actions}
                />
              )}
            </li>,
          ];
        })}
      </ol>
    </section>
  );
};
