import { describe, expect, it } from 'vitest';
import { findMonsterKey } from '../../lib/monster-presets';
import { bundleReason } from '../bundle-reason';
import type { EncounterState, PathStep } from '../path';
import type { Family, LoadoutRef } from '../types';

const vorkath = findMonsterKey(['Vorkath', 'Post-quest'])!;

const VOID_RANGED = {
  head: 11664, body: 13072, legs: 13073, hands: 8842,
};
const DHCB = 21012;
const TWISTED_BUCKLER = 21000;
const MASORI = { head: 27226, body: 27229, legs: 27232 };
const ASCENSION_CROSSBOWS = 34681;

const state = (equipment: LoadoutRef['equipment'], family: Family = 'ranged'): EncounterState => ({
  monster: vorkath, family, score: 1, loadout: { equipment, styleName: 'Rapid', styleStance: 'Rapid', spell: null },
});

const step = (after: EncounterState): PathStep => ({
  buy: [], costs: [], sell: [], consumed: [], spent: 0, refunded: 0, totalSpent: 0, gain: 0,
  target: { monster: vorkath, family: 'ranged' }, states: [after],
});

describe('bundleReason', () => {
  const now = state({ ...VOID_RANGED, weapon: DHCB, shield: TWISTED_BUCKLER });

  it('names the void set bonus and the dragon hunter crossbow that Masori and Ascension crossbows replace', () => {
    expect(bundleReason([now], step(state({ ...VOID_RANGED, ...MASORI, weapon: ASCENSION_CROSSBOWS })))).toBe(
      "They replace your Void set bonus and your Dragon hunter crossbow's bonus against dragons, which none of them makes up for alone.",
    );
  });

  it('names a switch of style', () => {
    expect(bundleReason([state({}, 'melee')], step(now))).toBe('They switch you from melee to ranged, which takes a whole new setup.');
  });

  it('has nothing to say when no bonus is lost', () => {
    expect(bundleReason([now], step(state({ ...VOID_RANGED, weapon: DHCB, ring: 28310 })))).toBeNull();
  });
});
