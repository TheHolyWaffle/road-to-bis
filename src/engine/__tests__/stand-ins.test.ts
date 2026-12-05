import { describe, expect, it } from 'vitest';
import { findMonsterKey } from '../../lib/monster-presets';
import { itemById } from '../items';
import { buildPath } from '../path';
import { runSearch } from '../search';
import { createTaskRunner } from '../task-runner';
import type { MonsterSpec } from '../types';
import { sampleOwnedIds, sampleSettings } from './fixtures';

const NEITIZNOT = 10828;
const FACEGUARD = 24271;
const graardor = findMonsterKey(['General Graardor'])!;
const kril = findMonsterKey(["K'ril Tsutsaroth"])!;

/** The sample bank's path at two melee bosses, where a free faceguard can be made from the owned Helm of Neitiznot. */
const plan = async (atKril: Partial<MonsterSpec> = {}) => {
  // The Helm of Neitiznot is the only helm, so it's what every setup starts in.
  const ownedIds = sampleOwnedIds().filter((id) => id === NEITIZNOT || itemById(id)?.slot !== 'head');
  const monsters: MonsterSpec[] = [
    { key: graardor, weight: 1, families: ['melee'], onTask: false },
    { key: kril, weight: 1, families: ['melee'], onTask: false, ...atKril },
  ];
  const candidates: [number, number][] = [[FACEGUARD, 0]];
  const run = createTaskRunner({ ownedIds, settings: sampleSettings, monsters, candidates });
  const { frontiers } = await runSearch({ monsters, ownedIds, workers: 1 }, async (task) => run(task), () => {});
  return buildPath({
    monsters,
    frontiers,
    ownedIds,
    buyCost: new Map(candidates),
    resale: new Map(),
    parts: new Map([[FACEGUARD, [{ name: 'helm of neitiznot', quantity: 1, id: NEITIZNOT, unitCost: 50e3 }]]]),
    stock: new Map(),
    sell: false,
  });
};

const heads = (path: Awaited<ReturnType<typeof plan>>) => (path.steps.at(-1)?.states ?? path.start).map((s) => s.loadout?.equipment.head);

describe('items made from gear you wear', () => {
  it('makes the faceguard and wears it wherever the helm was worn', async () => {
    const path = await plan();
    expect(path.start.map((s) => s.loadout?.equipment.head)).toEqual([NEITIZNOT, NEITIZNOT]);
    expect(path.steps.map((s) => [s.buy, s.consumed])).toEqual([[[FACEGUARD], [NEITIZNOT]]]);
    expect(heads(path)).toEqual([FACEGUARD, FACEGUARD]);
  });

  it('keeps the helm while a monster that blocks the faceguard wears it', async () => {
    const path = await plan({ blocked: [FACEGUARD] });
    expect(path.steps.flatMap((s) => s.consumed)).not.toContain(NEITIZNOT);
    expect(heads(path)[1]).toBe(NEITIZNOT);
  });

  it('keeps the helm while a monster requires it', async () => {
    const path = await plan({ required: { head: [NEITIZNOT] } });
    expect(path.steps.flatMap((s) => s.consumed)).not.toContain(NEITIZNOT);
    expect(heads(path)[1]).toBe(NEITIZNOT);
  });
});
