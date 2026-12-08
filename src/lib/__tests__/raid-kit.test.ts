import { describe, expect, it } from 'vitest';
import type { EncounterState } from '../../engine/path';
import type { Family, LoadoutRef } from '../../engine/types';
import { raidKit } from '../raid-kit';

const state = (family: Family | null, equipment: LoadoutRef['equipment']): EncounterState => ({
  monster: 'm',
  family,
  score: 1,
  loadout: family ? {
    equipment, styleName: '', styleStance: null, spell: null,
  } : null,
});

const MELEE = { head: 1, body: 2, weapon: 3, shield: 4 };
const RANGED = { head: 5, body: 6, weapon: 7 };

describe('raid kit', () => {
  it('goes in wearing the setup most of the kill uses and carries the rest', () => {
    const states = [state('melee', MELEE), state('ranged', RANGED), state('melee', MELEE)];
    const kit = raidKit(states, [0, 1, 2], (i) => [10, 15, 10][i])!;
    expect(kit.worn).toBe(states[0]);
    expect(kit.switches).toEqual([5, 7, 6]);
  });

  it('counts the slot a two-handed weapon frees up', () => {
    // Swapping in 3 items takes off 4: the shield needs a slot of its own.
    const kit = raidKit([state('melee', MELEE), state('ranged', RANGED)], [0, 1], (i) => [20, 10][i])!;
    expect(kit.slots).toBe(4);
  });

  it('only switches the items that differ', () => {
    const kit = raidKit([state('melee', MELEE), state('melee', { ...MELEE, weapon: 8 })], [0, 1], () => 1)!;
    expect(kit.switches).toEqual([8]);
    expect(kit.slots).toBe(1);
  });

  it('carries the setup for while a phase protects against the worn style', () => {
    const kit = raidKit([{ ...state('melee', MELEE), second: state('ranged', RANGED) }], [0], () => 1)!;
    expect(kit.switches).toEqual([5, 7, 6]);
    expect(kit.slots).toBe(4);
  });

  it('leaves out phases with no setup', () => {
    expect(raidKit([state(null, {})], [0], () => 0)).toBeNull();
    const kit = raidKit([state(null, {}), state('ranged', RANGED)], [0, 1], () => 1)!;
    expect(kit.switches).toEqual([]);
  });
});
