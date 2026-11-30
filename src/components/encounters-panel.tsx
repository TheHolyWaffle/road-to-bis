import { type CSSProperties, useState } from 'react';
import { type EncounterState, killSeconds, type Path } from '../engine/path';
import { FAMILY_LABEL, type Slot } from '../engine/types';
import { formatDps, formatPercent, formatSeconds } from '../lib/format';
import { InfoTip } from './info-tip';
import { type ItemAction, LoadoutIcons } from './loadout-icons';
import { MonsterLink } from './monster-link';

interface Props {
  path: Path;
  /** After the steps that fit the budget, or null without a budget. */
  atBudget: EncounterState[] | null;
  /** Required items you don't own yet, which the setups now are planned as if you wore. */
  missing: number[];
  /** What an item's menu offers at a monster, besides its wiki page. */
  actions?: (id: number, monster: string) => ItemAction[];
}

export const Up = ({ from, to }: { from: number; to: number }) => (
  from > 0 && to > from + 1e-9 ? <small className="up">{` ${formatPercent(to / from - 1)}`}</small> : null
);

/** One monster's setups side by side; pointing at a slot in one shows that slot in all of them. */
const Comparison = ({
  columns, i, missing, actions,
}: { columns: [string, EncounterState[]][]; i: number; missing: number[]; actions: Props['actions'] }) => {
  const [focus, setFocus] = useState<Slot | null>(null);
  const now = columns[0][1][i];
  return (
    <div className="setup-columns setup-compare" onMouseLeave={() => setFocus(null)}>
      {columns.map(([label, states], c) => {
        const s = states[i];
        return (
          <div key={label} className="setup-column">
            <span className="setup-label">{label}</span>
            <div className="setup-dps">
              {s.family ? (
                <>
                  <span className={`style-dot family-${s.family}`} aria-hidden />
                  {`${FAMILY_LABEL[s.family]} ${formatDps(s.score)}`}
                  {c > 0 && <Up from={now.score} to={s.score} />}
                </>
              ) : <span className="muted">–</span>}
            </div>
            {s.family && (
              <LoadoutIcons
                loadout={s.loadout}
                missing={c === 0 ? missing : []}
                focus={focus}
                onFocus={setFocus}
                actions={actions && ((id) => actions(id, s.monster))}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

export const EncountersPanel = ({
  path, atBudget, missing, actions,
}: Props) => {
  const { start, bis } = path;
  const columns: [string, EncounterState[]][] = [['Now', start], ...(atBudget ? [['With budget', atBudget] as [string, EncounterState[]]] : []), ['Best in slot', bis]];
  const seconds = columns.map(([, states]) => killSeconds(path, states));

  const monster = (i: number, phase: boolean) => (
    <div key={start[i].monster} className={phase ? 'setup-monster is-phase' : 'setup-monster'}>
      <h3><MonsterLink monsterKey={start[i].monster} /></h3>
      <Comparison columns={columns} i={i} missing={missing} actions={actions} />
    </div>
  );

  return (
    <section className="setups" aria-labelledby="setups-title" style={{ '--columns': columns.length } as CSSProperties}>
      <h2 id="setups-title">
        Your setups
        <InfoTip label="your setups">
          Your best style, DPS and gear at each monster now, after the steps your budget covers, and with everything on
          the path. Point at an item to compare that slot across them. A fight in phases also shows how long a whole kill
          takes, adding up each phase&apos;s HP over your DPS there. Select an item for its menu, where you can block it
          at that monster and search again without it.
        </InfoTip>
      </h2>
      {path.encounters.map((e, k) => (e.phases.length === 1 && e.name === start[e.phases[0]].monster
        ? monster(e.phases[0], false)
        : (
          <div key={`fight:${e.name}`} className="setup-fight">
            <h3>{`${e.name}, whole kill`}</h3>
            <div className="setup-columns">
              {seconds.map((t, c) => (
                <span key={columns[c][0]} className="setup-dps">
                  <span className="setup-label">{columns[c][0]}</span>
                  {formatSeconds(t[k])}
                  {c > 0 && t[k] > 0 && t[k] < seconds[0][k] - 1e-9 && <small className="up">{` ${formatPercent(seconds[0][k] / t[k] - 1)}`}</small>}
                </span>
              ))}
            </div>
            {e.phases.map((i) => monster(i, true))}
          </div>
        )))}
    </section>
  );
};
