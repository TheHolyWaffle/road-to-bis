import { describe, expect, it } from 'vitest';
import { findMonsterKey } from '../../lib/monster-presets';
import { createTaskRunner } from '../task-runner';
import type { Frontier, MonsterSpec } from '../types';
import { maxedSettings, sampleOwnedIds } from './fixtures';

const ARANEA_BOOTS = 29806;
const PRIMORDIAL_BOOTS = 13239;
const sarachnis = findMonsterKey(['Sarachnis'])!;

const frontier = (ownedIds: number[], spec: Partial<MonsterSpec>): Frontier => {
  const monster: MonsterSpec = {
    key: sarachnis, weight: 1, families: ['melee'], onTask: false, ...spec,
  };
  const run = createTaskRunner({
    ownedIds,
    settings: maxedSettings,
    monsters: [monster],
    candidates: [[ARANEA_BOOTS, 300_000], [PRIMORDIAL_BOOTS, 30_000_000]],
  });
  const r = run({ kind: 'frontier', monster: sarachnis, family: 'melee' });
  if (r.kind !== 'frontier') throw new Error(r.kind);
  return r.result;
};

describe('required gear', () => {
  const owned = sampleOwnedIds().filter((id) => id !== ARANEA_BOOTS && id !== PRIMORDIAL_BOOTS);

  it('wears the required item in every loadout', () => {
    const f = frontier(owned, { required: { feet: [ARANEA_BOOTS] } });
    const loadouts = [...f.points, ...f.alternatives ?? []].map((p) => p.loadout);
    expect(loadouts.length).toBeGreaterThan(0);
    for (const l of loadouts) expect(l.equipment.feet).toBe(ARANEA_BOOTS);
  });

  it('has no setup now when you lack the required item', () => {
    const f = frontier(owned, { required: { feet: [ARANEA_BOOTS] } });
    expect(f.baseline.loadout).toBeNull();
    expect(f.points[0].cost).toBeGreaterThanOrEqual(300_000);
  });

  it('wears an owned required item even when other gear beats it', () => {
    const f = frontier([...owned, ARANEA_BOOTS], { required: { feet: [ARANEA_BOOTS] } });
    expect(f.baseline.loadout?.equipment.feet).toBe(ARANEA_BOOTS);
  });

  it('picks the best of several allowed items', () => {
    const f = frontier(owned, { required: { feet: [ARANEA_BOOTS, PRIMORDIAL_BOOTS] } });
    expect(f.points.at(-1)!.loadout.equipment.feet).toBe(PRIMORDIAL_BOOTS);
  });
});
