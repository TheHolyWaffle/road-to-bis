import { Potion } from '../dps-calc';
import type { CombatSettings } from '../types';

export const maxedSettings: CombatSettings = {
  skills: {
    atk: 99, def: 99, hp: 99, magic: 99, prayer: 99, ranged: 99, str: 99, mining: 99, herblore: 99, farming: 99,
  },
  unlocked: {
    piety: true, rigour: true, augury: true, deadeye: true, mysticVigour: true,
  },
  potions: { melee: [Potion.SUPER_COMBAT], ranged: [Potion.RANGING], magic: [Potion.SATURATED_HEART] },
  spellbooks: ['standard', 'ancient', 'arceuus'],
  anyAmmo: true,
  exactKillTime: false,
};
