import type { EncounterState } from '../engine/path';
import { SLOTS } from '../engine/types';

// Unlike gearIds(), this keeps ammo: switching it takes an inventory slot.
const itemsOf = (state: EncounterState) => SLOTS.map((s) => state.loadout?.equipment[s])
  .filter((id): id is number => id !== undefined);

/**
 * How to bring one fight's setups: go in wearing the setup the most kill time uses, and carry the rest as switches.
 * `seconds` is how long each phase takes with its setup.
 */
export const raidKit = (states: EncounterState[], phases: number[], seconds: (i: number) => number) => {
  const items = new Map(phases.filter((i) => states[i].loadout).map((i) => [i, itemsOf(states[i])]));
  if (!items.size) return null;

  const setups = new Map<string, { at: number; seconds: number }>();
  for (const [i, ids] of items) {
    const key = [...ids].sort((a, b) => a - b).join(',');
    const setup = setups.get(key) ?? { at: i, seconds: 0 };
    setup.seconds += seconds(i);
    setups.set(key, setup);
  }
  const wornAt = [...setups.values()].reduce((best, s) => (s.seconds > best.seconds ? s : best)).at;

  const worn = new Set(items.get(wornAt));
  // With the setups for while a phase protects against the worn style.
  const all = [...items.values(), ...phases.flatMap((i) => (states[i].second?.loadout ? [itemsOf(states[i].second!)] : []))];
  const carried = new Set(all.flat());
  return {
    worn: states[wornAt],
    /** In order of first use. */
    switches: [...carried].filter((id) => !worn.has(id)),
    /** Most inventory slots the gear takes; a phase wearing fewer items, like a two-handed weapon, needs one more. */
    slots: carried.size - Math.min(...all.map((ids) => ids.length)),
  };
};
