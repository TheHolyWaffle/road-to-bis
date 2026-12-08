import { monsterByKey } from './build-player';
import { MonsterAttribute } from './dps-calc';
import { itemById } from './items';
import type { EncounterState, PathStep } from './path';
import { GEAR_SETS, type GearSet } from './sets';
import { type Family, FAMILY_LABEL, gearIds } from './types';

/** Gear with a bonus against one kind of monster, as the dps calc applies it. */
const SLAYING: { attribute: MonsterAttribute; kind: string; items: RegExp; families?: Family[] }[] = [
  { attribute: MonsterAttribute.DRAGON, kind: 'dragons', items: /^Dragon hunter (crossbow|lance|wand)/ },
  { attribute: MonsterAttribute.DEMON, kind: 'demons', items: /^(Arclight|Emberlight|Silverlight|Darklight|Bone claws|Burning claws|Scorching bow)/ },
  { attribute: MonsterAttribute.UNDEAD, kind: 'undead', items: /^Salve amulet/, families: ['melee'] },
  { attribute: MonsterAttribute.UNDEAD, kind: 'undead', items: /^Salve amulet\(e?i\)/, families: ['ranged', 'magic'] },
  { attribute: MonsterAttribute.KALPHITE, kind: 'kalphites', items: /Keris/ },
  { attribute: MonsterAttribute.GOLEM, kind: 'golems', items: /^(Granite hammer|Barronite mace)/ },
  { attribute: MonsterAttribute.LEAFY, kind: 'leafy monsters', items: /^Leaf-bladed/ },
];

const namesOf = (s: EncounterState | undefined) => new Set((s?.loadout ? gearIds(s.loadout) : [])
  .map((id) => itemById(id)?.name)
  .filter((n): n is string => !!n));

const joinAnd = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);

/** Why a bundle's items only pay off together, or null when it's nothing this can name. */
export const bundleReason = (before: EncounterState[], step: PathStep): string | null => {
  const { monster, family } = step.target;
  // Where a kill takes two styles, the step may be for the second one.
  const ofFamily = (s: EncounterState | undefined) => (s?.second?.family === family ? s.second : s);
  const was = ofFamily(before.find((s) => s.monster === monster));
  const now = ofFamily(step.states.find((s) => s.monster === monster));
  if (!was?.family) return null;
  if (was.family !== family) {
    return `They switch you from ${FAMILY_LABEL[was.family].toLowerCase()} to ${FAMILY_LABEL[family].toLowerCase()}, which takes a whole new setup.`;
  }

  const had = namesOf(was);
  const has = namesOf(now);
  const wears = (names: Set<string>, { pieces, weapon }: GearSet) => [...pieces, ...weapon ? [weapon] : []]
    .every((alts) => alts.some((n) => names.has(n)));
  const sets = GEAR_SETS
    .filter((s) => s.bonus && wears(had, s) && !wears(has, s))
    .map((s) => `your ${s.bonus} set bonus`);
  const attributes = monsterByKey.get(monster)?.attributes ?? [];
  const slaying = SLAYING
    .filter((b) => attributes.includes(b.attribute) && (!b.families || b.families.includes(family)))
    .filter((b) => ![...has].some((n) => b.items.test(n)))
    .flatMap((b) => [...had].filter((n) => b.items.test(n)).map((n) => `your ${n}'s bonus against ${b.kind}`));
  const losses = [...sets, ...slaying];
  return losses.length ? `They replace ${joinAnd(losses)}, which none of them makes up for alone.` : null;
};
