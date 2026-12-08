// Tombs of Amascut mechanics the wiki DPS calculator leaves out, from the OSRS Wiki's boss pages and strategy guide.
import {
  TOA_WARDEN_CORE_EJECTED_IDS, TOMBS_OF_AMASCUT_MONSTER_IDS, TOMBS_OF_AMASCUT_PATH_MONSTER_IDS,
} from './dps-calc';
import type { Family, MonsterRef as Ref } from './types';

export type MonsterLike = { id: number; name: string; version?: string };

const CORE: Ref = ["Elidinis' Warden", 'Core-ejected'];

/** The raid's phases: each path's boss, then the Wardens. */
export const TOA_PHASES: Ref[] = [
  ['Akkha'], ['Ba-Ba'], ['Kephri', 'Shielded'], ['Zebak', 'Normal'],
  ['Obelisk (Tombs of Amascut)'], ["Elidinis' Warden", 'Active'], CORE, ["Tumeken's Warden", 'Damaged'],
];

/** Phases where the strategy guide recommends weapons of only some styles, which they start with. */
export const TOA_STYLES: [Ref, Family[]][] = [
  [['Ba-Ba'], ['melee', 'ranged']],
  [['Kephri', 'Shielded'], ['melee']],
  [['Zebak', 'Normal'], ['ranged', 'magic']],
  [["Elidinis' Warden", 'Active'], ['ranged', 'magic']],
  [CORE, ['melee']],
];

const isToa = (m: MonsterLike) => TOMBS_OF_AMASCUT_MONSTER_IDS.includes(m.id);

/** Styles that can't damage a monster: both Wardens pray against melee in phase 2. */
export const toaUnusableFamilies = (m: MonsterLike): Family[] => (
  /^(Elidinis'|Tumeken's) Warden$/.test(m.name) && m.version === 'Active' ? ['melee'] : []
);

/**
 * How much of a kill has smelling salts, or null outside the raid. The Helpful Spirit hands them out after the first two
 * paths, so the Wardens are fought with them, and each path's boss as often before them as after.
 */
export const saltsShare = (m: MonsterLike) => {
  if (!isToa(m)) return null;
  return TOMBS_OF_AMASCUT_PATH_MONSTER_IDS.includes(m.id) ? 0.5 : 1;
};

/** How much HP each point of damage takes off: the ejected core's HP is the Warden's, and hits on it count five times. */
export const hitMultiplier = (m: MonsterLike) => (TOA_WARDEN_CORE_EJECTED_IDS.includes(m.id) ? 5 : 1);

/** Whether a monster protects against one style at a time, so a kill takes two: Akkha. */
export const takesTwoStyles = (m: MonsterLike) => isToa(m) && m.name === 'Akkha';

/** About what a protection prayer leaves of an attack's damage. */
const THROUGH_PRAYER = 0.2;

/**
 * DPS at a monster that cycles through the three styles, protecting against each a third of the time: then you use
 * your second best style, or your best one through the prayer if that's faster, in which case there's no switch.
 */
export const twoStyleScore = (best: number, second: number) => ({
  score: (2 * best + Math.max(second, best * THROUGH_PRAYER)) / 3,
  switches: second > best * THROUGH_PRAYER,
});
