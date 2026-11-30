import { monsterByKey } from './build-player';
import { itemById } from './items';
import type { EncounterState, PathStep } from './path';
import { GEAR_SETS } from './sets';
import { FAMILY_LABEL } from './types';

/** Gear with a bonus against one kind of monster, as the dps calc applies it. */
const SLAYING: { attribute: string; kind: string; items: RegExp }[] = [
  { attribute: 'dragon', kind: 'dragons', items: /^Dragon hunter (crossbow|lance|wand)/ },
  { attribute: 'demon', kind: 'demons', items: /^(Arclight|Emberlight|Silverlight|Darklight|Bone claws|Burning claws|Scorching bow)/ },
  { attribute: 'undead', kind: 'undead', items: /^Salve amulet/ },
  { attribute: 'kalphite', kind: 'kalphites', items: /Keris/ },
  { attribute: 'golem', kind: 'golems', items: /^(Granite hammer|Barronite mace)/ },
  { attribute: 'leafy', kind: 'leafy monsters', items: /^Leaf-bladed/ },
];

const namesOf = (s: EncounterState | undefined) => new Set(Object.values(s?.loadout?.equipment ?? {})
  .map((id) => itemById(id!)?.name)
  .filter((n): n is string => !!n));

const joinAnd = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);

/** Why a bundle's items only pay off together, or null when it's nothing this can name. */
export const bundleReason = (before: EncounterState[], step: PathStep): string | null => {
  const { monster, family } = step.target;
  const was = before.find((s) => s.monster === monster);
  const now = step.states.find((s) => s.monster === monster);
  if (!was?.family) return null;
  if (was.family !== family) {
    return `They switch you from ${FAMILY_LABEL[was.family].toLowerCase()} to ${FAMILY_LABEL[family].toLowerCase()}, which takes a whole new setup.`;
  }

  const had = namesOf(was);
  const has = namesOf(now);
  const wears = (names: Set<string>, pieces: string[][]) => pieces.every((alts) => alts.some((n) => names.has(n)));
  const sets = GEAR_SETS
    .filter((s) => s.bonus && wears(had, s.pieces) && !wears(has, s.pieces))
    .map((s) => `your ${s.name.replace(/ \(.*\)$/, '').replace(/ (armour|equipment)$/, '')} set bonus`);
  const attributes: string[] = monsterByKey.get(monster)?.attributes ?? [];
  const slaying = SLAYING
    .filter((b) => attributes.includes(b.attribute))
    .flatMap((b) => [...had].filter((n) => b.items.test(n) && !has.has(n)).map((n) => `your ${n}'s bonus against ${b.kind}`));
  const losses = [...new Set([...sets, ...slaying])];
  return losses.length ? `They replace ${joinAnd(losses)}, which none of them makes up for alone.` : null;
};
