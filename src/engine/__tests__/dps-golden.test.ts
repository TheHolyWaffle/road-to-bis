// Golden cases for the Java conversion of the calc in runelite/dps-calc: inputs, and what the TypeScript calc returns
// for them. `npm run dps-golden` writes them to scratch/dps-golden, where the Java tests read them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import {
  allMonsters, buildMonster, buildPlayer, monsterByKey, monsterKey, playerContext,
} from '../build-player';
import {
  ammoApplicability, AmmoApplicability, availableEquipment, BLOWPIPE_IDS, calculateCombatLevel, calculateEquipmentBonusesFromGear, EngineMath, equipmentAliases, EquipmentCategory,
  getCombatStylesForCategory, getDefaultCombatStyle, getMonsters, HitDist, INITIAL_MONSTER_INPUTS, NPCVsPlayerCalc, PlayerVsNPCCalc,
  Potion, PotionMap, Prayer, scaleMonster, spellByName, spells,
  type EquipmentPiece, type Monster, type Player, type PlayerEquipment, type PlayerSkills,
} from '../dps-calc';
import { getCanonicalEquipment, WEAPON_SPEC_COSTS } from '@/lib/Equipment';
import {
  MONSTER_PHASES_BY_ID, TOB_EM_MONSTER_IDS, TOB_MONSTER_IDS, TOMBS_OF_AMASCUT_MONSTER_IDS,
} from '@/lib/constants';
import { getDefenceFloor } from '@/lib/scaling/DefenceReduction';
import { MonsterAttribute } from '@/enums/MonsterAttribute';
import { FeatureStatus } from '@/utils';
import type { CalcOpts } from '@/lib/BaseCalc';
import recommendedEquipment from '../../data/recommended-equipment.json';
import { emptyEquipment } from '../empty-player';
import { maxedSettings } from './maxed-settings';
import type { CombatSettings, Family } from '../types';

const outDir = new URL('../../../scratch/dps-golden/', import.meta.url);

/** mulberry32, so that the cases only change when the calc does. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type Rng = ReturnType<typeof rng>;
const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

// ---- HitDist ----

type Transformer = [name: string, ...args: number[]];
interface DistSpec {
  base: ['linear', number, number, number] | ['single', number, [number, boolean][]];
  transforms: { t: Transformer, transformInaccurate: boolean }[];
}
type AttackOp = ['firstHitMax'] | ['firstHitAccurate'] | ['firstHitMinimum', number] | ['scaleDamage', number, number]
  | ['scaleProbability', number] | ['flatten'] | ['transform', Transformer, boolean];

const transformer = ([name, ...a]: Transformer): HitDist.HitTransformer => {
  switch (name) {
    case 'flatLimit': return HitDist.flatLimitTransformer(a[0], a[1]);
    case 'linearMin': return HitDist.linearMinTransformer(a[0], a[1]);
    case 'linearMax': return HitDist.linearMaxTransformer(a[0], a[1]);
    case 'cappedReroll': return HitDist.cappedRerollTransformer(a[0], a[1], a[2]);
    case 'multiply': return HitDist.multiplyTransformer(a[0], a[1], a[2]);
    case 'division': return HitDist.divisionTransformer(a[0], a[1]);
    case 'flatAdd': return HitDist.flatAddTransformer(a[0], a[1]);
    default: throw new Error(name);
  }
};

const randomTransformer = (r: Rng): Transformer => {
  switch (int(r, 0, 6)) {
    case 0: return ['flatLimit', int(r, 5, 30), int(r, 0, 3)];
    case 1: return ['linearMin', int(r, 0, 20), int(r, 0, 3)];
    case 2: return ['linearMax', int(r, 0, 20), int(r, 0, 3)];
    case 3: return ['cappedReroll', int(r, 3, 20), int(r, 0, 10), int(r, 0, 2)];
    case 4: return ['multiply', int(r, 1, 7), int(r, 1, 4), int(r, 0, 2)];
    case 5: return ['division', int(r, 1, 4), int(r, 0, 2)];
    default: return ['flatAdd', int(r, -3, 10), int(r, 0, 2)];
  }
};

const randomDist = (r: Rng): DistSpec => {
  const accuracy = r() < 0.15 ? 1 : r();
  const base: DistSpec['base'] = r() < 0.7
    ? ['linear', accuracy, int(r, 0, 3), int(r, 3, 30)]
    : ['single', accuracy, Array.from({ length: int(r, 1, 3) }, () => [int(r, 0, 25), r() < 0.8] as [number, boolean])];
  const transforms = Array.from({ length: int(r, 0, 2) }, () => ({ t: randomTransformer(r), transformInaccurate: r() < 0.5 }));
  return { base, transforms };
};

const randomOp = (r: Rng): AttackOp => {
  switch (int(r, 0, 6)) {
    case 0: return ['firstHitMax'];
    case 1: return ['firstHitAccurate'];
    case 2: return ['firstHitMinimum', int(r, 0, 10)];
    case 3: return ['scaleDamage', int(r, 1, 5), int(r, 1, 3)];
    case 4: return ['scaleProbability', r()];
    case 5: return ['flatten'];
    default: return ['transform', randomTransformer(r), r() < 0.5];
  }
};

const buildDist = ({ base, transforms }: DistSpec) => {
  let d = base[0] === 'linear'
    ? HitDist.HitDistribution.linear(base[1], base[2], base[3])
    : HitDist.HitDistribution.single(base[1], base[2].map(([dmg, acc]) => new HitDist.Hitsplat(dmg, acc)));
  for (const { t, transformInaccurate } of transforms) d = d.transform(transformer(t), { transformInaccurate });
  return d;
};

const applyOp = (a: HitDist.AttackDistribution, op: AttackOp) => {
  switch (op[0]) {
    case 'firstHitMax': return a.firstHitMax();
    case 'firstHitAccurate': return a.firstHitAccurate();
    case 'firstHitMinimum': return a.firstHitMinimum(op[1]);
    case 'scaleDamage': return a.scaleDamage(op[1], op[2]);
    case 'scaleProbability': return a.scaleProbability(op[1]);
    case 'flatten': return a.flatten();
    default: return a.transform(transformer(op[1]), { transformInaccurate: op[2] });
  }
};

/** The same delays the Java test gives. */
const delayProvider: HitDist.WeaponDelayProvider = (wh) => (wh.getSum() % 2 === 0 ? [[1, 4]] : [[0.25, 3], [0.75, 5]]);

const hitDistCases = () => {
  const r = rng(1);
  const cases = [];
  while (cases.length < 400) {
    const dists = Array.from({ length: int(r, 1, 3) }, () => randomDist(r));
    const ops = Array.from({ length: int(r, 0, 2) }, () => randomOp(r));
    let a = new HitDist.AttackDistribution(dists.map(buildDist));
    for (const op of ops) a = applyOp(a, op);
    // Zipping multiplies the sizes; the calc never zips anything close to this.
    if (a.dists.reduce((n, d) => n * d.size(), 1) > 50_000) continue;
    const single = a.singleHitsplat;
    cases.push({
      dists,
      ops,
      expected: {
        expectedDamage: a.getExpectedDamage(),
        min: a.getMin(),
        max: a.getMax(),
        zippedSize: a.zipped.size(),
        singleHitsplat: single.hits.map((h) => [h.probability, h.getSum(), h.anyAccurate()]),
        delays: single.withProbabilisticDelays(delayProvider).map(([wh, delay]) => [wh.probability, wh.getSum(), delay]),
      },
    });
  }
  return cases;
};

const mathCases = () => {
  const r = rng(2);
  return Array.from({ length: 300 }, () => {
    const [a, b, c, d, e] = Array.from({ length: 5 }, () => int(r, -50, 500));
    const p = r();
    const k = int(r, 0, 10);
    const n = k + int(r, 0, 10);
    return {
      args: {
        a, b, c, d, e, p, k, n,
      },
      expected: {
        lerp: b === c ? null : EngineMath.lerp(a, b, c, d, e),
        iLerp: c === d ? null : EngineMath.iLerp(a, b, c, d, e),
        iSqrt: EngineMath.iSqrt(Math.abs(a)),
        addPercent: EngineMath.addPercent(a, b),
        choose: EngineMath.choose(k, n),
        binomal: EngineMath.binomal(p, k, n),
      },
    };
  });
};

// ---- The whole calc ----

const FAMILY_POTIONS: Record<Family, Potion[][]> = {
  melee: [[], [Potion.SUPER_COMBAT], [Potion.ATTACK, Potion.STRENGTH], [Potion.OVERLOAD_PLUS]],
  ranged: [[], [Potion.RANGING], [Potion.SUPER_RANGING]],
  magic: [[], [Potion.MAGIC], [Potion.SATURATED_HEART], [Potion.IMBUED_HEART]],
};

const familyOf = (type: string | null): Family => {
  if (type === 'ranged') return 'ranged';
  if (type === 'magic') return 'magic';
  return 'melee';
};

const bySlot = new Map<string, EquipmentPiece[]>();
for (const e of availableEquipment) {
  if (!bySlot.has(e.slot)) bySlot.set(e.slot, []);
  bySlot.get(e.slot)!.push(e);
}

const randomSettings = (r: Rng, family: Family): CombatSettings => ({
  ...maxedSettings,
  skills: {
    ...maxedSettings.skills,
    atk: int(r, 40, 99),
    str: int(r, 40, 99),
    def: int(r, 40, 99),
    ranged: int(r, 40, 99),
    magic: int(r, 40, 99),
    hp: int(r, 40, 99),
    prayer: int(r, 43, 99),
  },
  unlocked: {
    piety: r() < 0.6, rigour: r() < 0.6, augury: r() < 0.6, deadeye: r() < 0.3, mysticVigour: r() < 0.3,
  },
  potions: { ...maxedSettings.potions, [family]: pick(r, FAMILY_POTIONS[family]) },
});

const SLOTS: (keyof PlayerEquipment)[] = ['head', 'cape', 'neck', 'ammo', 'weapon', 'body', 'shield', 'legs', 'hands', 'feet', 'ring'];
const byName = new Map<string, EquipmentPiece>();
for (const e of availableEquipment) if (!byName.has(e.name)) byName.set(e.name, e);

const equipmentFrom = (f: (slot: keyof PlayerEquipment) => EquipmentPiece | null) => {
  const equipment = emptyEquipment();
  for (const s of SLOTS) equipment[s] = f(s);
  return equipment;
};

/** Random items in every slot, which reach item effects that good gear never combines. */
const randomLoadout = (r: Rng) => ({
  monster: pick(r, allMonsters),
  equipment: equipmentFrom((s) => (r() < (s === 'weapon' ? 0.05 : 0.2) ? null : pick(r, bySlot.get(s)!))),
  family: undefined as Family | undefined,
});

/** Gear from the wiki's recommended equipment, at the monster the page is for. */
const recommendedLoadout = (r: Rng) => {
  const rec = pick(r, Object.values(recommendedEquipment));
  const name = rec.page.split('/')[0];
  const matches = allMonsters.filter((m) => m.name === name);
  const equipment = equipmentFrom((s) => {
    const tiers = (rec.slots as Record<string, string[][]>)[s];
    if (!tiers?.length) return null;
    return byName.get(pick(r, tiers[int(r, 0, Math.min(2, tiers.length - 1))])) ?? null;
  });
  const style = (rec.style ?? '').toLowerCase();
  let family: Family | undefined;
  if (style.includes('mag')) family = 'magic';
  else if (style.includes('rang')) family = 'ranged';
  else if (style.includes('melee')) family = 'melee';
  return { monster: matches.length ? pick(r, matches) : pick(r, allMonsters), equipment, family };
};

/** A player and monster for the loadout, and what the Java test builds the same ones from. */
const loadoutCase = (r: Rng, loadout: { monster: Monster | Omit<Monster, 'inputs'>, equipment: PlayerEquipment, family?: Family }, inputs?: Monster['inputs']) => {
  const monster = buildMonster(monsterKey(loadout.monster));
  if (inputs) monster.inputs = inputs;
  const { equipment } = loadout;
  const weapon = equipment.weapon;
  if (weapon?.isTwoHanded) equipment.shield = null;
  const styles = getCombatStylesForCategory(weapon?.category ?? EquipmentCategory.UNARMED);
  const usable = styles.length ? styles : getCombatStylesForCategory(EquipmentCategory.UNARMED);
  const preferred = usable.filter((st) => loadout.family && familyOf(st.type) === loadout.family);
  const style = pick(r, preferred.length ? preferred : usable);
  const spell = style.type === 'magic' && r() < 0.8 ? pick(r, spells) : null;
  const family = familyOf(style.type);
  const ctx = playerContext(family, randomSettings(r, family), r() < 0.3, monster);
  const player = buildPlayer({ equipment, style, spell }, ctx);
  const input = {
    items: Object.fromEntries(SLOTS.map((s) => [s, equipment[s]?.id ?? null])),
    monster: monsterInput(monster),
    style: { name: style.name, type: style.type, stance: style.stance },
    spell: spell?.name ?? null,
  };
  return { input, player, monster };
};

// Some monsters share a key; the index says which one buildMonster found.
const monsterInput = (monster: Monster) => ({
  index: allMonsters.indexOf(monsterByKey.get(monsterKey(monster))!),
  id: monster.id,
  name: monster.name,
  version: monster.version,
  inputs: monster.inputs,
});

/** The player without its gear, which the Java test builds from item ids. */
const withoutGear = (player: Player) => ({ ...player, equipment: emptyEquipment() });

const errorOf = (f: () => Record<string, unknown>) => {
  try {
    return f();
  } catch (e) {
    return { error: (e as Error).message };
  }
};

const pvnResults = (calc: PlayerVsNPCCalc) => {
  const dist = calc.getDistribution();
  return {
    maxAttackRoll: calc.getMaxAttackRoll(),
    npcDefenceRoll: calc.getNPCDefenceRoll(),
    hitChance: calc.getHitChance(),
    max: calc.getMax(),
    expectedDamage: dist.getExpectedDamage(),
    expectedAttackSpeed: calc.getExpectedAttackSpeed(),
    dps: calc.getDps(),
    htk: calc.getHtk(),
    ttk: calc.getTtk(),
    ttkDistribution: [...calc.getTtkDistribution()],
  };
};

const playerVsNpcCases = () => {
  const r = rng(3);
  return Array.from({ length: 800 }, (_, i) => {
    const { input, player, monster } = loadoutCase(r, i % 2 ? recommendedLoadout(r) : randomLoadout(r));
    const expected = errorOf(() => pvnResults(new PlayerVsNPCCalc(player, monster)));
    return {
      input, player, monster, expected,
    };
  });
};

// ---- NPC vs player ----

/** Gear that changes what a monster hits, with the monsters it is for. */
const DEFENSIVE_GEAR: [slot: keyof PlayerEquipment, item: string, monsters: string[]][] = [
  ['head', 'Nose peg', ['Aberrant spectre']],
  ['head', 'Face mask', ['Dust devil']],
  ['head', 'Earmuffs', ['Banshee']],
  ['head', 'Spiny helmet', ['Wall beast']],
  ['head', 'Reinforced goggles', ['Sourhog']],
  ['head', 'Slayer helmet (i)', ['Aberrant spectre', 'Dust devil', 'Banshee', 'Wall beast', 'Sourhog']],
  ['shield', 'Neitiznot shield', ['Ice troll female', 'Thrower Troll', 'Thrower troll (Trollheim)']],
  ['shield', 'Elysian spirit shield', []],
  ['shield', "Dinh's bulwark", []],
  ['shield', 'Rondache', []],
  ['body', 'Justiciar chestguard', []],
  ['body', "Torag's platebody", []],
];
const JUSTICIAR: [keyof PlayerEquipment, string][] = [['head', 'Justiciar faceguard'], ['body', 'Justiciar chestguard'], ['legs', 'Justiciar legguards']];
const TORAGS: [keyof PlayerEquipment, string][] = [['head', "Torag's helm"], ['body', "Torag's platebody"], ['legs', "Torag's platelegs"], ['weapon', "Torag's hammers"]];

const styledMonsters = allMonsters.filter((m) => m.style);
const byStyle = (st: string) => styledMonsters.filter((m) => m.style === st);
const DEFENCE_POTIONS = [Potion.DEFENCE, Potion.SUPER_DEFENCE, Potion.SUPER_COMBAT, Potion.OVERLOAD_PLUS, Potion.FORGOTTEN_BREW];

const npcVsPlayerCases = () => {
  const r = rng(4);
  const prayers = Object.values(Prayer).filter((p): p is Prayer => typeof p === 'number');
  return Array.from({ length: 400 }, (_, i) => {
    const loadout = i % 2 ? recommendedLoadout(r) : randomLoadout(r);
    const kind = int(r, 0, 4);
    if (kind === 0) loadout.monster = pick(r, byStyle('magic'));
    else if (kind === 1) loadout.monster = pick(r, byStyle('ranged'));
    else if (kind === 2) loadout.monster = pick(r, styledMonsters);
    else if (kind === 3) {
      const [slot, item, monsters] = pick(r, DEFENSIVE_GEAR);
      const set = item.startsWith('Justiciar') ? JUSTICIAR : item.startsWith('Torag') ? TORAGS : [[slot, item] as const];
      for (const [s, name] of set) loadout.equipment[s] = byName.get(name) ?? null;
      const named = allMonsters.filter((m) => monsters.includes(m.name));
      loadout.monster = named.length && r() < 0.8 ? pick(r, named) : pick(r, styledMonsters);
    }
    const { input, player, monster } = loadoutCase(r, loadout);
    player.skills.def = int(r, 1, 99);
    player.skills.magic = int(r, 1, 99);
    player.skills.hp = int(r, 10, 99);
    const potion = r() < 0.5 ? pick(r, DEFENCE_POTIONS) : null;
    if (potion !== null) {
      for (const [k, v] of Object.entries(PotionMap[potion].calculateFn(player.skills)) as [keyof PlayerSkills, number][]) player.boosts[k] = v;
    }
    // Torag's set effect is from missing hitpoints.
    if (r() < 0.4) player.boosts.hp = -int(r, 0, player.skills.hp - 1);
    if (r() < 0.6) player.prayers = Array.from(new Set(Array.from({ length: int(r, 1, 3) }, () => pick(r, prayers))));
    if (r() < 0.2) {
      const styles = getCombatStylesForCategory(player.equipment.weapon?.category ?? EquipmentCategory.UNARMED);
      if (styles.length) player.style = pick(r, styles);
      Object.assign(player, calculateEquipmentBonusesFromGear(player, monster));
    }
    const expected = errorOf(() => {
      const calc = new NPCVsPlayerCalc(player, monster);
      return {
        npcMaxAttackRoll: calc.getNPCMaxAttackRoll(),
        npcMaxHit: calc.getNPCMaxHit(),
        playerDefenceRoll: calc.getPlayerDefenceRoll(),
        hitChance: calc.getHitChance(),
        expectedDamage: calc.getDistribution().getExpectedDamage(),
        hits: calc.getDistribution().singleHitsplat.hits.map((h) => [h.probability, h.getSum()]),
        dpt: calc.getDpt(),
        dps: calc.getDps(),
        averageDamageTaken: calc.getAverageDamageTaken() ?? null,
        userIssues: calc.userIssues,
      };
    });
    return {
      input: { ...input, style: { name: player.style.name, type: player.style.type, stance: player.style.stance } },
      player: withoutGear(player),
      expected,
    };
  });
};

// ---- Monster scaling ----

const idsIn = (ids: number[]) => allMonsters.filter((m) => ids.includes(m.id));
const COX = allMonsters.filter((m) => m.attributes.includes(MonsterAttribute.XERICIAN));
const TOB = idsIn([...TOB_MONSTER_IDS, ...TOB_EM_MONSTER_IDS]);
const TOA = idsIn(TOMBS_OF_AMASCUT_MONSTER_IDS);
const VARDORVIS = allMonsters.filter((m) => m.name === 'Vardorvis');
const PHASED = allMonsters.filter((m) => MONSTER_PHASES_BY_ID[m.id]);
const FLOORED = allMonsters.filter((m) => getDefenceFloor({ ...m, inputs: INITIAL_MONSTER_INPUTS }) > 0);

const randomReductions = (r: Rng): Monster['inputs']['defenceReductions'] => {
  const some = (lo: number, hi: number) => (r() < 0.35 ? int(r, lo, hi) : 0);
  return {
    vulnerability: r() < 0.3,
    accursed: r() < 0.2,
    elderMaul: some(1, 3),
    dwh: some(1, 4),
    arclight: some(1, 3),
    emberlight: some(1, 3),
    bgs: some(1, 600),
    tonalztic: some(1, 3),
    seercull: some(1, 60),
    ayak: some(1, 120),
  };
};

const randomInputs = (r: Rng, m: Omit<Monster, 'inputs'>, kind: string): Monster['inputs'] => {
  const inputs: Monster['inputs'] = {
    ...INITIAL_MONSTER_INPUTS,
    monsterCurrentHp: int(r, 0, m.skills.hp),
    defenceReductions: kind === 'reductions' || r() < 0.25 ? randomReductions(r) : INITIAL_MONSTER_INPUTS.defenceReductions,
  };
  if (kind === 'cox') {
    inputs.partySize = r() < 0.5 ? int(r, 1, 5) : int(r, 1, 100);
    inputs.isFromCoxCm = r() < 0.5;
    inputs.partyMaxCombatLevel = int(r, 3, 126);
    inputs.partySumMiningLevel = int(r, 1, 99 * inputs.partySize);
    inputs.partyMaxHpLevel = int(r, 10, 99);
  } else if (kind === 'tob') {
    inputs.partySize = int(r, 0, 6);
  } else if (kind === 'toa') {
    inputs.toaInvocationLevel = 5 * int(r, 0, 120);
    inputs.toaPathLevel = int(r, -1, 7);
    inputs.partySize = int(r, 0, 9);
  } else if (kind === 'vardorvis') {
    inputs.monsterCurrentHp = int(r, 0, 1400);
  } else if (kind === 'phase') {
    inputs.phase = pick(r, MONSTER_PHASES_BY_ID[m.id]);
  }
  if (r() < 0.15) inputs.demonbaneVulnerability = int(r, 0, 200);
  return inputs;
};

const SCALING_POOLS: [string, Omit<Monster, 'inputs'>[]][] = [
  ['cox', COX], ['tob', TOB], ['toa', TOA], ['vardorvis', VARDORVIS], ['phase', PHASED], ['reductions', FLOORED], ['reductions', allMonsters],
];

const scaleMonsterCases = () => {
  const r = rng(5);
  return Array.from({ length: 700 }, (_, i) => {
    const [kind, pool] = SCALING_POOLS[i % SCALING_POOLS.length];
    const base = pick(r, pool);
    const monster = { ...buildMonster(monsterKey(base)), inputs: randomInputs(r, base, kind) };
    const scaled = scaleMonster(monster);
    // A player against every fourth one, through the whole calc.
    let calc;
    if (i % 4 === 0) {
      const loadout = r() < 0.5 ? recommendedLoadout(r) : randomLoadout(r);
      loadout.monster = base;
      const c = loadoutCase(r, loadout, monster.inputs);
      calc = { input: c.input, player: withoutGear(c.player), expected: errorOf(() => pvnResults(new PlayerVsNPCCalc(c.player, c.monster))) };
    }
    return {
      kind, monster: monsterInput(monster), scaled, calc,
    };
  });
};

// ---- Equipment ----

const weaponsIn = (categories: EquipmentCategory[]) => bySlot.get('weapon')!.filter((e) => categories.includes(e.category as EquipmentCategory));
const AMMO_WEAPONS = [
  ...weaponsIn([EquipmentCategory.BOW, EquipmentCategory.CROSSBOW, EquipmentCategory.THROWN, EquipmentCategory.CHINCHOMPA, EquipmentCategory.GUN]),
  ...bySlot.get('weapon')!.filter((e) => BLOWPIPE_IDS.includes(e.id)),
];
const ammoKinds = ['dart', 'bolts', 'arrow', 'javelin'];
const AMMO = bySlot.get('ammo')!;
const KINDED_AMMO = AMMO.filter((e) => ammoKinds.some((k) => e.name.toLowerCase().includes(k)));

const validAmmoCache = new Map<number, EquipmentPiece[]>();
const validAmmo = (weapon: EquipmentPiece) => {
  if (!validAmmoCache.has(weapon.id)) {
    validAmmoCache.set(weapon.id, AMMO.filter((a) => ammoApplicability(weapon.id, a.id) === AmmoApplicability.INCLUDED));
  }
  return validAmmoCache.get(weapon.id)!;
};

const AMMO_USERS = AMMO_WEAPONS.filter((w) => validAmmo(w).length);

const equipmentCases = () => {
  const r = rng(6);
  return Array.from({ length: 2000 }, (_, i) => {
    const equipment = equipmentFrom((s) => (r() < 0.15 ? null : pick(r, bySlot.get(s)!)));
    if (i % 3 === 0) {
      equipment.weapon = r() < 0.7 ? pick(r, AMMO_USERS) : pick(r, AMMO_WEAPONS);
      const valid = validAmmo(equipment.weapon);
      const p = r();
      if (p < 0.6 && valid.length) equipment.ammo = pick(r, valid);
      else equipment.ammo = p < 0.85 ? pick(r, KINDED_AMMO) : pick(r, AMMO);
      // Blowpipes take their dart from item vars.
      if (BLOWPIPE_IDS.includes(equipment.weapon.id) && r() < 0.7) {
        const dart = pick(r, KINDED_AMMO.filter((e) => e.name.toLowerCase().includes('dart')));
        equipment.weapon = { ...equipment.weapon, itemVars: { blowpipeDartId: dart.id, blowpipeDartName: dart.name } };
      }
    }
    const { input, player, monster } = loadoutCase(r, { monster: pick(r, allMonsters), equipment });
    const weapon = player.equipment.weapon;
    return {
      input: { ...input, itemVars: weapon?.itemVars ?? null },
      player: withoutGear(player),
      expected: {
        bonuses: player.bonuses,
        offensive: player.offensive,
        defensive: player.defensive,
        attackSpeed: player.attackSpeed,
        ammoApplicability: ammoApplicability(weapon?.id, player.equipment.ammo?.id),
        canonicalIds: (() => {
          const canonical = getCanonicalEquipment(player.equipment);
          return Object.fromEntries(SLOTS.map((s) => [s, canonical[s]?.id ?? null]));
        })(),
        monsterId: monster.id,
      },
    };
  });
};

// ---- The rest of the API, and the data ----

const apiCases = () => {
  const r = rng(7);
  const categories = Object.values(EquipmentCategory);
  const skillsAt = (f: () => number): PlayerSkills => ({
    atk: f(), def: f(), hp: f(), magic: f(), prayer: f(), ranged: f(), str: f(), mining: f(), herblore: f(), farming: f(),
  });
  const levels = [1, 2, 10, 13, 25, 40, 50, 60, 70, 75, 80, 90, 98, 99, 110, 120];
  const potionSkills = [...levels.map((l) => skillsAt(() => l)), ...Array.from({ length: 30 }, () => skillsAt(() => int(r, 1, 120)))];
  const potions = Object.values(Potion).filter((p): p is Potion => typeof p === 'number');
  return {
    combatStyles: categories.map((c) => [c, getCombatStylesForCategory(c), getDefaultCombatStyle(c)]),
    combatLevels: Array.from({ length: 400 }, () => {
      const skills = skillsAt(() => int(r, 1, 99));
      return [skills, calculateCombatLevel(skills)];
    }),
    potions: potions.map((p) => [p, PotionMap[p].name, PotionMap[p].order, potionSkills.map((s) => [s, PotionMap[p].calculateFn(s)])]),
    spells: [...spells.map((s) => s.name), 'Not a spell', ''].map((n) => [n, spellByName(n)]),
    ammoApplicability: Array.from({ length: 3000 }, () => {
      const weapon = r() < 0.1 ? undefined : (r() < 0.6 ? pick(r, AMMO_WEAPONS) : pick(r, bySlot.get('weapon')!)).id;
      const ammo = r() < 0.1 ? undefined : (r() < 0.6 ? pick(r, KINDED_AMMO) : pick(r, AMMO)).id;
      return [weapon ?? null, ammo ?? null, ammoApplicability(weapon, ammo)];
    }),
    equipmentAliases,
    monsters: getMonsters(),
    equipment: availableEquipment,
    spellList: spells,
  };
};

// ---- Calc options ----

const SPEC_WEAPONS = Object.keys(WEAPON_SPEC_COSTS).map((n) => byName.get(n)).filter((e): e is EquipmentPiece => !!e);

const calcOptsCases = () => {
  const r = rng(8);
  return Array.from({ length: 300 }, (_, i) => {
    const loadout = i % 2 ? recommendedLoadout(r) : randomLoadout(r);
    if (r() < 0.6) loadout.equipment.weapon = pick(r, SPEC_WEAPONS);
    let inputs: Monster['inputs'] | undefined;
    if (r() < 0.3) {
      const [kind, pool] = pick(r, SCALING_POOLS);
      loadout.monster = pick(r, pool);
      inputs = randomInputs(r, loadout.monster, kind);
    }
    const { input, player, monster } = loadoutCase(r, loadout, inputs);
    if (r() < 0.3) player.buffs.soulreaperStacks = int(r, 0, 5);
    const opts: CalcOpts = {};
    if (r() < 0.5) opts.loadoutName = `loadout ${i}`;
    if (r() < 0.6) opts.detailedOutput = true;
    if (r() < 0.25) opts.disableMonsterScaling = true;
    if (r() < 0.3) opts.usingSpecialAttack = true;
    if (r() < 0.25) {
      opts.overrides = {};
      if (r() < 0.5) opts.overrides.accuracy = r();
      if (r() < 0.5) opts.overrides.attackRoll = int(r, 0, 60_000);
      if (r() < 0.5) opts.overrides.defenceRoll = int(r, 0, 60_000);
    }
    const results = (calc: PlayerVsNPCCalc) => ({
      ...pvnResults(calc),
      minAndMax: calc.getMinAndMax(),
      displayHitChance: calc.getDisplayHitChance(),
      doTExpected: calc.getDoTExpected(),
      doTMax: calc.getDoTMax(),
      attackSpeed: calc.getAttackSpeed(),
      dpt: calc.getDpt(),
      prayerTicks: calc.getPrayerTicks(),
      prayerDuration: calc.getPrayerDuration(),
      specCost: calc.getSpecCost() ?? null,
      specSupported: calc.isSpecSupported(),
      specDps: calc.getSpecCost() || calc.isSpecSupported() === FeatureStatus.IMPLEMENTED ? calc.getSpecDps() : null,
      userIssues: calc.userIssues,
      details: calc.details,
    });
    const expected = errorOf(() => {
      const calc = new PlayerVsNPCCalc(player, monster, opts);
      const out = results(calc);
      const spec = calc.getSpecCalc();
      return { ...out, spec: spec ? results(spec) : null };
    });
    return {
      input, opts, player: withoutGear(player), expected,
    };
  });
};

describe.skipIf(!process.env.DPS_GOLDEN)('golden cases for the Java calc', () => {
  it('writes them', () => {
    // The app's items.ts empties the calc's alias table; the cases are for the calc as it ships.
    if (!Object.keys(equipmentAliases).length) throw new Error('equipmentAliases was emptied; keep items.ts out of this test');
    mkdirSync(outDir, { recursive: true });
    // JSON has no NaN or Infinity, so they are written as strings.
    const nonFinite = (_: string, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v);
    const write = (name: string, cases: unknown[]) => writeFileSync(new URL(name, outDir), JSON.stringify(cases, nonFinite));
    write('hit-dist.json', hitDistCases());
    write('math.json', mathCases());
    write('player-vs-npc.json', playerVsNpcCases());
    write('npc-vs-player.json', npcVsPlayerCases());
    write('scale-monster.json', scaleMonsterCases());
    write('equipment.json', equipmentCases());
    write('api.json', [apiCases()]);
    write('calc-opts.json', calcOptsCases());
  }, 600_000);
});
