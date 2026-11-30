import { describe, expect, it } from 'vitest';
import { findMonsterKey } from '../../lib/monster-presets';
import { createTaskRunner } from '../task-runner';
import { type Frontier, type MonsterSpec, SLOTS } from '../types';
import { maxedSettings, sampleOwnedIds } from './fixtures';

const PRIMORDIAL_BOOTS = 13239;
const sarachnis = findMonsterKey(['Sarachnis'])!;

const frontier = (ownedIds: number[], spec: Partial<MonsterSpec>): Frontier => {
  const monster: MonsterSpec = {
    key: sarachnis, weight: 1, families: ['melee'], onTask: false, ...spec,
  };
  const run = createTaskRunner({
    ownedIds, settings: maxedSettings, monsters: [monster], candidates: [[PRIMORDIAL_BOOTS, 30_000_000]],
  });
  const r = run({ kind: 'frontier', monster: sarachnis, family: 'melee' });
  if (r.kind !== 'frontier') throw new Error(r.kind);
  return r.result;
};

const used = (f: Frontier) => [f.baseline, ...f.points, ...f.alternatives ?? []]
  .flatMap((p) => (p.loadout ? SLOTS.map((s) => p.loadout!.equipment[s]) : []));

describe('blocked gear', () => {
  const owned = sampleOwnedIds().filter((id) => id !== PRIMORDIAL_BOOTS);

  it('never uses a blocked item you could buy', () => {
    expect(used(frontier(owned, {}))).toContain(PRIMORDIAL_BOOTS);
    expect(used(frontier(owned, { blocked: [PRIMORDIAL_BOOTS] }))).not.toContain(PRIMORDIAL_BOOTS);
  });

  it('never uses a blocked item you own', () => {
    const weapon = frontier(owned, {}).baseline.loadout!.equipment.weapon!;
    const f = frontier(owned, { blocked: [weapon] });
    expect(f.baseline.loadout).not.toBeNull();
    expect(used(f)).not.toContain(weapon);
  });

  it('uses a blocked item the monster requires', () => {
    const f = frontier(owned, { required: { feet: [PRIMORDIAL_BOOTS] }, blocked: [PRIMORDIAL_BOOTS] });
    expect(f.points.at(-1)!.loadout.equipment.feet).toBe(PRIMORDIAL_BOOTS);
  });
});
