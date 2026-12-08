import { describe, expect, it } from 'vitest';
import recommended from '../../data/recommended-equipment.json';
import { representatives, weaponFamilies } from '../../engine/items';
import { FAMILIES } from '../../engine/types';
import {
  defaultFamilies, FIGHTS, findMonsterKey, type MonsterRef, PRESETS, RAIDS,
} from '../monster-presets';

describe('monster presets', () => {
  it.each([
    ...PRESETS, ...RAIDS.map((r) => [r.name, r.monsters] as const), ...FIGHTS.map((f) => [f.name, f.phases.map((p) => p.ref)] as const),
  ])('%s only names monsters that exist', (_, refs) => {
    expect(refs.filter((ref) => findMonsterKey(ref) === null)).toEqual([]);
  });
});

const TOA_STRATEGY_TABLES: [MonsterRef, string][] = [
  [['Akkha'], 'Akkha'], [['Ba-Ba'], 'Ba-Ba'], [['Kephri', 'Shielded'], 'Kephri'], [['Zebak', 'Normal'], 'Zebak'],
  [['Obelisk (Tombs of Amascut)'], 'Obelisk'], [["Elidinis' Warden", 'Active'], 'Wardens (Phase 2)'],
  [["Elidinis' Warden", 'Core-ejected'], 'Core (Phase 2)'], [["Tumeken's Warden", 'Damaged'], 'Wardens (Phase 3/4)'],
];

describe('Tombs of Amascut styles', () => {
  const weapons = new Map(representatives.filter((e) => e.slot === 'weapon').map((e) => [e.name.toLowerCase(), e]));

  it('covers every phase of the raid', () => {
    expect(TOA_STRATEGY_TABLES.map(([ref]) => ref)).toEqual(RAIDS.find((r) => r.name === 'Tombs of Amascut')!.monsters);
  });

  it.each(TOA_STRATEGY_TABLES)('%s starts with the styles the wiki recommends weapons for', (ref, style) => {
    const table = recommended.find((t) => t.page === 'Tombs of Amascut/Strategies' && t.style === style)!;
    const families = new Set(table.slots.weapon!.flat().flatMap((name) => {
      const weapon = weapons.get(name.toLowerCase());
      return weapon ? weaponFamilies(weapon) : [];
    }));
    expect(defaultFamilies(findMonsterKey(ref)!)).toEqual(FAMILIES.filter((f) => families.has(f)));
  });
});
