// Golden cases for the Java conversion of the calc in runelite/dps-calc: inputs, and what the TypeScript calc returns
// for them. `npm run dps-golden` writes them to scratch/dps-golden, where the Java tests read them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import {
  allMonsters, buildMonster, buildPlayer, monsterByKey, monsterKey, playerContext,
} from '../build-player';
import {
  availableEquipment, EngineMath, equipmentAliases, EquipmentCategory, getCombatStylesForCategory, HitDist, PlayerVsNPCCalc, Potion, spells,
  type EquipmentPiece, type PlayerEquipment,
} from '../dps-calc';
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

const playerVsNpcCases = () => {
  const r = rng(3);
  return Array.from({ length: 800 }, (_, i) => {
    const loadout = i % 2 ? recommendedLoadout(r) : randomLoadout(r);
    const monster = buildMonster(monsterKey(loadout.monster));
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
    let expected: Record<string, unknown>;
    try {
      const calc = new PlayerVsNPCCalc(player, monster);
      const dist = calc.getDistribution();
      expected = {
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
    } catch (e) {
      expected = { error: (e as Error).message };
    }
    // What the Java test builds the same player and monster from, through the converted calc's own data.
    const input = {
      items: Object.fromEntries(SLOTS.map((s) => [s, equipment[s]?.id ?? null])),
      monster: {
        // Some monsters share a key; the index says which one buildMonster found.
        index: allMonsters.indexOf(monsterByKey.get(monsterKey(monster))!),
        id: monster.id,
        name: monster.name,
        version: monster.version,
        inputs: monster.inputs,
      },
      style: { name: style.name, type: style.type, stance: style.stance },
      spell: spell?.name ?? null,
    };
    return {
      input, player, monster, expected,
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
  });
});
