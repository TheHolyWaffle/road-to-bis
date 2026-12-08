import { describe, expect, it } from 'vitest';
import { findMonsterKey } from '../../lib/monster-presets';
import {
  averageGain, budgetCurve, buildPath, curveBudgets, curveEnvelope, gainWithin, itemsGotten, killSeconds, type PathInput,
  type PathStep, sweetSpot,
} from '../path';
import { twoStyleScore } from '../toa';
import type { Frontier, MonsterSpec } from '../types';

const serpentine = findMonsterKey(['Zulrah', 'Serpentine'])!;
const magma = findMonsterKey(['Zulrah', 'Magma'])!;

const OWNED = 1;
const FOR_SERPENTINE = 2;
const FOR_MAGMA = 3;

/** A ranged loadout with the owned weapon. */
const ref = (body?: number, legs?: number) => ({
  equipment: { weapon: OWNED, body, legs }, styleName: 'Rapid', styleStance: 'Rapid', spell: null,
});

/** A ranged curve where owning `item` takes DPS from `now` to `upgraded`. */
const frontier = (now: number, item: number, upgraded: number): Frontier => ({
  baseline: { loadout: ref(), dps: now },
  points: [{ loadout: ref(item), dps: upgraded, cost: 10e6 }],
});

const input = (monsters: MonsterSpec[]): PathInput => ({
  monsters,
  frontiers: { [serpentine]: { ranged: frontier(5, FOR_SERPENTINE, 10) }, [magma]: { ranged: frontier(1, FOR_MAGMA, 2) } },
  ownedIds: [OWNED],
  buyCost: new Map([[FOR_SERPENTINE, 10e6], [FOR_MAGMA, 10e6]]),
  parts: new Map(),
  stock: new Map(),
});

const spec = (k: string, extra: Partial<MonsterSpec> = {}): MonsterSpec => ({
  key: k, weight: 1, families: ['ranged'], onTask: false, ...extra,
});

describe('path', () => {
  it('scores phases of one fight by the time a whole kill takes', () => {
    const path = buildPath(input([
      spec(serpentine, { encounter: 'Zulrah', hp: 250 }),
      spec(magma, { encounter: 'Zulrah', hp: 250 }),
    ]));
    // Serpentine takes 50s and magma 250s, so doubling magma's DPS saves far more time.
    expect(path.encounters).toHaveLength(1);
    expect(path.steps.map((s) => s.buy)).toEqual([[FOR_MAGMA], [FOR_SERPENTINE]]);
    expect(killSeconds(path, path.start)[0]).toBeCloseTo(300);
    expect(path.steps[0].gain).toBeCloseTo(300 / 175 - 1);
    expect(path.steps[1].gain).toBeCloseTo(1);
  });

  describe('at a monster that protects against one style at a time', () => {
    const akkha = findMonsterKey(['Akkha'])!;
    const MELEE_WEAPON = 4;
    const twoStyles = (magic: Frontier) => buildPath({
      ...input([spec(akkha, { families: ['melee', 'ranged', 'magic'] })]),
      frontiers: {
        [akkha]: {
          melee: { baseline: { loadout: { ...ref(), equipment: { weapon: MELEE_WEAPON } }, dps: 9 }, points: [] },
          ranged: frontier(3, FOR_SERPENTINE, 6),
          magic,
        },
      },
      ownedIds: [OWNED, MELEE_WEAPON],
    });

    it('fights with the second best style while it protects against the best', () => {
      const path = twoStyles({ baseline: { loadout: null, dps: 0 }, points: [] });
      expect(path.start[0]).toMatchObject({ family: 'melee', score: (2 * 9 + 3) / 3, second: { family: 'ranged', score: 3 } });
      // A better second style is worth buying, though it's still slower than the best.
      expect(path.steps.map((s) => s.buy)).toEqual([[FOR_SERPENTINE]]);
      expect(path.steps[0].states[0]).toMatchObject({ score: (2 * 9 + 6) / 3, second: { score: 6 } });
    });

    it('uses its best style through the prayer when the second is slower than that', () => {
      expect(twoStyleScore(9, 1).score).toBeCloseTo((2 * 9 + 9 * 0.2) / 3);
      const path = twoStyles({ baseline: { loadout: null, dps: 0 }, points: [] });
      expect(path.bis[0].second?.family).toBe('ranged');
    });
  });

  it('weighs separate monsters by their own speed-up', () => {
    const path = buildPath(input([spec(serpentine), spec(magma, { weight: 2 })]));
    expect(path.encounters).toHaveLength(2);
    expect(path.steps[0].buy).toEqual([FOR_MAGMA]);
    expect(path.steps[0].gain).toBeCloseTo(2 / 3);
  });

  it('gets required items you lack first, and plans the rest as if you wore them', () => {
    const REQUIRED = 9;
    const path = buildPath({
      ...input([spec(serpentine, { required: { feet: [REQUIRED] } })]),
      frontiers: { [serpentine]: { ranged: frontier(5, FOR_SERPENTINE, 10) } },
      ownedIds: [OWNED, REQUIRED],
      required: [[REQUIRED, 3e6]],
    });
    expect(path.start[0].score).toBe(5);
    expect(path.steps.map((s) => s.buy)).toEqual([[REQUIRED], [FOR_SERPENTINE]]);
    expect(path.steps[0].requiredFor).toEqual([serpentine]);
    expect(path.steps.map((s) => s.totalSpent)).toEqual([3e6, 13e6]);
    expect(path.steps[0].gain).toBe(0);
  });

  it('splits a bundle into parts that pay off on their own', () => {
    const curve = (withBodyAlone: boolean): Frontier => ({
      baseline: { loadout: ref(), dps: 5 },
      points: [{ loadout: ref(FOR_SERPENTINE, FOR_MAGMA), dps: 10, cost: 20e6 }],
      alternatives: withBodyAlone ? [{ loadout: ref(FOR_SERPENTINE), dps: 6, cost: 10e6 }] : [],
    });
    const run = (withBodyAlone: boolean) => buildPath({
      ...input([spec(serpentine)]), frontiers: { [serpentine]: { ranged: curve(withBodyAlone) } },
    });
    expect(run(true).steps.map((s) => s.buy)).toEqual([[FOR_SERPENTINE], [FOR_MAGMA]]);
    expect(run(false).steps.map((s) => s.buy)).toEqual([[FOR_SERPENTINE, FOR_MAGMA]]);
  });

  it('takes steps that cost nothing first, however little they add', () => {
    const path = buildPath({
      ...input([spec(serpentine)]),
      frontiers: {
        [serpentine]: {
          ranged: {
            baseline: { loadout: ref(), dps: 5 },
            points: [
              { loadout: ref(FOR_SERPENTINE), dps: 6, cost: 0 },
              { loadout: ref(undefined, FOR_MAGMA), dps: 7, cost: 50e3 },
            ],
          },
        },
      },
      buyCost: new Map([[FOR_SERPENTINE, 0], [FOR_MAGMA, 50e3]]),
    });
    expect(path.steps[0].buy).toEqual([FOR_SERPENTINE]);
  });

  it('counts an owned material as free only once', () => {
    const path = buildPath({
      ...input([spec(serpentine)]),
      frontiers: {
        [serpentine]: {
          ranged: {
            baseline: { loadout: ref(), dps: 5 },
            points: [{ loadout: ref(FOR_SERPENTINE), dps: 6, cost: 0 }, { loadout: ref(FOR_SERPENTINE, FOR_MAGMA), dps: 7, cost: 0 }],
          },
        },
      },
      buyCost: new Map([[FOR_SERPENTINE, 0], [FOR_MAGMA, 0]]),
      // Both are made from the one jaw you own.
      parts: new Map([FOR_SERPENTINE, FOR_MAGMA].map((id) => [id, [{ name: 'basilisk jaw', quantity: 1, unitCost: 3e6 }]])),
      stock: new Map([['basilisk jaw', 1]]),
    });
    expect(path.steps.map((s) => s.costs)).toEqual([[0], [3e6]]);
  });

  it('buys back owned equipment a recipe needs once it has been used up', () => {
    const HELM = 9;
    const path = buildPath({
      ...input([spec(serpentine)]),
      ownedIds: [OWNED, HELM],
      frontiers: {
        [serpentine]: {
          ranged: {
            baseline: { loadout: ref(), dps: 5 },
            points: [{ loadout: ref(FOR_SERPENTINE), dps: 6, cost: 0 }, { loadout: ref(FOR_SERPENTINE, FOR_MAGMA), dps: 7, cost: 0 }],
          },
        },
      },
      buyCost: new Map([[FOR_SERPENTINE, 0], [FOR_MAGMA, 0]]),
      parts: new Map([FOR_SERPENTINE, FOR_MAGMA].map((id) => [id, [{
        name: 'helm', quantity: 1, id: HELM, unitCost: 50e3,
      }]])),
    });
    expect(path.steps.map((s) => [s.costs, s.consumed])).toEqual([[[0], [HELM]], [[50e3], []]]);
  });

  describe('items made from a part other loadouts wear', () => {
    const NEITIZNOT = 10828;
    const FACEGUARD = 24271;
    const BLACK_MASK = 8921;
    const withHead = (head: number, body?: number) => ({ ...ref(body), equipment: { weapon: OWNED, head, body } });
    const helmPart = { name: 'helm of neitiznot', quantity: 1, id: NEITIZNOT, unitCost: 50e3 };
    /** Serpentine's upgrade is `made` from the helm; magma's setups wear the helm. */
    const plan = (made: number, atMagma: Partial<MonsterSpec> = {}, ownedIds = [OWNED, NEITIZNOT]) => buildPath({
      ...input([spec(serpentine), spec(magma, atMagma)]),
      ownedIds,
      frontiers: {
        [serpentine]: { ranged: { baseline: { loadout: ref(), dps: 4 }, points: [{ loadout: withHead(made), dps: 6, cost: 0 }] } },
        [magma]: {
          ranged: {
            baseline: { loadout: ref(), dps: 0.5 },
            points: [{ loadout: withHead(NEITIZNOT), dps: 1, cost: 0 }, { loadout: withHead(NEITIZNOT, FOR_MAGMA), dps: 2, cost: 10e6 }],
          },
        },
      },
      buyCost: new Map([[made, 0], [FOR_MAGMA, 10e6]]),
      parts: new Map([[made, [helmPart]]]),
    });
    const heads = (path: ReturnType<typeof plan>) => path.steps.at(-1)!.states.map((s) => s.loadout?.equipment.head);

    it('wears it in their place, then and in later steps', () => {
      const path = plan(FACEGUARD);
      expect(path.steps.map((s) => [s.buy, s.consumed])).toEqual([[[FACEGUARD], [NEITIZNOT]], [[FOR_MAGMA], []]]);
      expect(path.steps[0].states.map((s) => s.loadout?.equipment.head)).toEqual([FACEGUARD, FACEGUARD]);
      expect(heads(path)).toEqual([FACEGUARD, FACEGUARD]);
    });

    it('only when it has no effect of its own that could make it worse', () => {
      expect(plan(BLACK_MASK).steps.map((s) => s.buy)).toEqual([[FOR_MAGMA]]);
    });

    it('not where it is blocked', () => {
      const path = plan(FACEGUARD, { blocked: [FACEGUARD] });
      expect(path.steps.flatMap((s) => s.consumed)).not.toContain(NEITIZNOT);
      expect(heads(path)[1]).toBe(NEITIZNOT);
    });

    it('not where the part is required', () => {
      const path = plan(FACEGUARD, { required: { head: [NEITIZNOT] } });
      expect(path.steps.flatMap((s) => s.consumed)).not.toContain(NEITIZNOT);
      expect(heads(path)[1]).toBe(NEITIZNOT);
    });

    it('also upgrades loadouts that lacked the part, when you buy it to make the item', () => {
      const path = plan(FACEGUARD, {}, [OWNED]);
      expect(path.steps[0].buy).toEqual([FACEGUARD]);
      expect(path.steps[0].states.map((s) => [s.score, s.loadout?.equipment.head])).toEqual([[6, FACEGUARD], [1, FACEGUARD]]);
    });
  });

  it('plans the best use of a budget, not just the start of the full path', () => {
    const BIG = 4;
    const curve: Frontier = {
      baseline: { loadout: ref(), dps: 5 },
      points: [
        { loadout: ref(FOR_SERPENTINE), dps: 6, cost: 10e6 },
        { loadout: ref(undefined, BIG), dps: 9, cost: 100e6 },
        { loadout: ref(FOR_SERPENTINE, BIG), dps: 10, cost: 110e6 },
      ],
    };
    const plan = (budget: number | null, everyBudget?: PathStep[]) => buildPath({
      ...input([spec(serpentine)]),
      frontiers: { [serpentine]: { ranged: curve } },
      buyCost: new Map([[FOR_SERPENTINE, 10e6], [BIG, 100e6]]),
      beam: { width: 4, branching: 4 },
      budget,
      everyBudget,
    });
    const gainAt = (budget: number) => gainWithin(plan(budget), budget);
    // Every budget at once: the cheap step first. At exactly 100M, the big one alone is better.
    expect(plan(null).steps.map((s) => s.buy)).toEqual([[FOR_SERPENTINE], [BIG]]);
    expect(gainAt(100e6)).toBeCloseTo(9 / 5 - 1);
    expect(plan(100e6).steps.map((s) => s.buy)).toEqual([[BIG], [FOR_SERPENTINE]]);
    expect(gainAt(50e6)).toBeCloseTo(6 / 5 - 1);

    // Planning another budget reuses the search for every budget at once, and plans the same.
    const { everyBudget } = plan(null);
    expect(everyBudget).toEqual(plan(null).steps);
    expect(plan(100e6, everyBudget).steps).toEqual(plan(100e6).steps);
  });

  it('charts what planning each budget gets, as typing it in would', () => {
    const BIG = 4;
    const base: PathInput = {
      ...input([spec(serpentine)]),
      frontiers: {
        [serpentine]: {
          ranged: {
            baseline: { loadout: ref(), dps: 5 },
            points: [
              { loadout: ref(FOR_SERPENTINE), dps: 6, cost: 10e6 },
              { loadout: ref(undefined, BIG), dps: 9, cost: 100e6 },
              { loadout: ref(FOR_SERPENTINE, BIG), dps: 10, cost: 110e6 },
            ],
          },
        },
      },
      buyCost: new Map([[FOR_SERPENTINE, 10e6], [BIG, 100e6]]),
      beam: { width: 4, branching: 4 },
    };
    const { everyBudget } = buildPath(base);
    const budgets = curveBudgets(base, everyBudget!, 5);
    // From the cheapest step to the whole path, ends first so the shape shows early.
    expect(budgets.slice(0, 2)).toEqual([10e6, 110e6]);
    expect(budgets).toHaveLength(5);
    // Required items come first in every plan, so the curve starts after them.
    expect(curveBudgets({ required: [[9, 5e6]] }, everyBudget!, 5).slice(0, 2)).toEqual([15e6, 115e6]);
    const points = [...budgetCurve({ ...base, everyBudget }, budgets)];
    for (const p of points) expect(p.gain).toBeCloseTo(gainWithin(buildPath({ ...base, budget: p.budget }), p.budget));
    expect(points.every((p) => p.spent <= p.budget)).toBe(true);
    // 100M buys the big item alone, and 110M both.
    const at = (b: number) => itemsGotten(points.find((p) => p.budget === b)!.steps).sort();
    expect(at(10e6)).toEqual([FOR_SERPENTINE]);
    expect(at(110e6)).toEqual([FOR_SERPENTINE, BIG]);

    // A bigger budget given the best point within it plans its steps without searching them again.
    const best = points.find((p) => p.budget === 110e6)!;
    const path = buildPath({
      ...base, everyBudget, budget: 120e6, floor: best,
    });
    expect(gainWithin(path, 120e6)).toBeCloseTo(best.gain);
  });

  it('never plans a budget worse than a smaller one on the curve', () => {
    const points = curveEnvelope([
      {
        budget: 30, gain: 0.5, spent: 25, steps: [],
      },
      {
        budget: 10, gain: 0.2, spent: 10, steps: [],
      },
      {
        budget: 20, gain: 0.1, spent: 20, steps: [],
      },
    ]);
    expect(points).toEqual([
      {
        budget: 10, gain: 0.2, spent: 10, steps: [],
      },
      // 20M's own plan is worse, so it keeps 10M's, which spends 10M.
      {
        budget: 20, gain: 0.2, spent: 10, steps: [],
      },
      {
        budget: 30, gain: 0.5, spent: 25, steps: [],
      },
    ]);
  });

  it('finds where more gp stops paying off', () => {
    // Most of the gain by 100M, then little for each tenfold more.
    const curve = [1e6, 10e6, 100e6, 1e9, 10e9].map((budget, k) => ({
      budget, gain: [0.05, 0.2, 0.5, 0.55, 0.6][k], spent: budget, steps: [],
    }));
    expect(sweetSpot(curve)?.budget).toBe(100e6);
    // A straight line on the log scale has no bend.
    expect(sweetSpot(curve.map((p, k) => ({ ...p, gain: k * 0.1 })))).toBeNull();
  });

  it('buys nothing within a budget that a later step in it replaces', () => {
    const BIG = 4;
    const curve: Frontier = {
      baseline: { loadout: ref(), dps: 5 },
      points: [
        { loadout: ref(FOR_SERPENTINE), dps: 6, cost: 1e6 },
        { loadout: ref(BIG, FOR_MAGMA), dps: 9, cost: 100e6 },
      ],
    };
    const plan = (budget: number | null) => buildPath({
      ...input([spec(serpentine)]),
      frontiers: { [serpentine]: { ranged: curve } },
      buyCost: new Map([[FOR_SERPENTINE, 1e6], [BIG, 90e6], [FOR_MAGMA, 10e6]]),
      beam: { width: 4, branching: 4 },
      budget,
    });
    // A stepping stone for smaller budgets, but wasted once the budget covers what replaces it.
    expect(plan(null).steps.map((s) => s.buy)).toEqual([[FOR_SERPENTINE], [FOR_MAGMA, BIG]]);
    expect(plan(150e6).steps.map((s) => s.buy)).toEqual([[FOR_MAGMA, BIG]]);
  });

  it('tells small budgets apart', () => {
    expect(averageGain([{ totalSpent: 10e3, gain: 0.1 }], 1e6)).toBeGreaterThan(averageGain([{ totalSpent: 500e3, gain: 0.1 }], 1e6));
  });
});
