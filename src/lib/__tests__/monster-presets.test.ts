import { describe, expect, it } from 'vitest';
import {
  FIGHTS, findMonsterKey, PRESETS, RAIDS, REQUIRED_GEAR, unknownRequiredItems,
} from '../monster-presets';

describe('monster presets', () => {
  it.each([
    ...PRESETS, ...RAIDS.map((r) => [r.name, r.monsters] as const), ...FIGHTS.map((f) => [f.name, f.phases.map((p) => p.ref)] as const),
  ])('%s only names monsters that exist', (_, refs) => {
    expect(refs.filter((ref) => findMonsterKey(ref) === null)).toEqual([]);
  });

  it('only demands gear for monsters and items that exist', () => {
    expect(REQUIRED_GEAR.flatMap(([names]) => names).filter((name) => findMonsterKey([name]) === null)).toEqual([]);
    expect(unknownRequiredItems()).toEqual([]);
  });
});
