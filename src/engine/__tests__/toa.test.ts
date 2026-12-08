import { describe, expect, it } from 'vitest';
import { fullHp, killHp, monsterByKey } from '../build-player';
import { findMonsterKey } from '../../lib/monster-presets';
import {
  hitMultiplier, saltsShare, takesTwoStyles, toaUnusableFamilies,
} from '../toa';

const at = (name: string, version?: string) => monsterByKey.get(findMonsterKey([name, version])!)!;

describe('Tombs of Amascut', () => {
  it('has smelling salts at the Wardens, half the time at path bosses, and not outside the raid', () => {
    expect(saltsShare(at("Tumeken's Warden", 'Damaged'))).toBe(1);
    expect(saltsShare(at('Obelisk (Tombs of Amascut)'))).toBe(1);
    expect(saltsShare(at('Akkha'))).toBe(0.5);
    expect(saltsShare(at('Zebak', 'Normal'))).toBe(0.5);
    expect(saltsShare(at('General Graardor'))).toBeNull();
  });

  it('only blocks melee at the phase 2 Wardens', () => {
    expect(toaUnusableFamilies(at("Elidinis' Warden", 'Active'))).toEqual(['melee']);
    expect(toaUnusableFamilies(at("Tumeken's Warden", 'Active'))).toEqual(['melee']);
    expect(toaUnusableFamilies(at("Tumeken's Warden", 'Damaged'))).toEqual([]);
  });

  it("counts each hit on the core five times towards the Warden's HP", () => {
    const core = findMonsterKey(["Elidinis' Warden", 'Core-ejected'])!;
    expect(hitMultiplier(monsterByKey.get(core)!)).toBe(5);
    expect(killHp(core, { toaInvocationLevel: 300 })).toBeCloseTo(fullHp(core, { toaInvocationLevel: 300 }) / 5);
  });

  it('takes two styles at Akkha only', () => {
    expect(takesTwoStyles(at('Akkha'))).toBe(true);
    expect(takesTwoStyles(at('Ba-Ba'))).toBe(false);
  });
});
