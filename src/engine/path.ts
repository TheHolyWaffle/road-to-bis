import { fullHp } from './build-player';
import type { PartUse } from './candidates';
import { itemById, standsInFor } from './items';
import {
  blockedIds, type Family, FAMILIES, fightsOf, type Frontier, gearIds, type LoadoutRef, type MonsterSpec, type OptimizedLoadout, requiredIds,
} from './types';

export interface PathInput {
  monsters: MonsterSpec[];
  /** monster key -> style -> cost curve */
  frontiers: Record<string, Partial<Record<Family, Frontier>>>;
  ownedIds: number[];
  /** gp to get each item, including owned ones the path may sell and buy back. */
  buyCost: Map<number, number>;
  /** GE sell price of each tradeable item, owned or not; anything missing can't be sold. */
  resale: Map<number, number>;
  /** The owned items and materials making an item uses up, e.g. the ring an imbued ring is made from. */
  parts: Map<number, PartUse[]>;
  /** How many of each material among those parts you own, by lowercase name. */
  stock: Map<string, number>;
  /** Sell gear once no style at any monster uses it any more. */
  sell: boolean;
  /**
   * Required items you don't own yet, with their cost. They're among `ownedIds`, so setups are planned as if you wore
   * them, and the path gets them in a first step of their own.
   */
  required?: [id: number, cost: number][];
  /**
   * Search several paths at once instead of always taking the best step: from each of the `width` best paths so far,
   * try its `branching` best steps, finishing each greedily to score it.
   */
  beam?: { width: number; branching: number };
  /**
   * With a beam, also plan for this many gp: the steps within it are the best way found to spend exactly that, and
   * the path carries on from there.
   */
  budget?: number | null;
  /** The beam's path for every budget at once, from an earlier call with the same input, so it isn't searched again. */
  everyBudget?: PathStep[];
  /** The best point on the budget curve within `budget`, so its plan is used where it beats the one found for `budget`. */
  floor?: BudgetPoint;
}

export interface EncounterState {
  monster: string;
  family: Family | null;
  /** DPS. */
  score: number;
  loadout: LoadoutRef | null;
}

export interface PathStep {
  /** Items bought in this step; several only when none of them pays off without the others. */
  buy: number[];
  /** What each of `buy` costs. */
  costs: number[];
  sell: number[];
  /** Owned equipment that making a bought one uses up. */
  consumed: number[];
  /** gp spent on `buy`, and got back for `sell` after GE tax. */
  spent: number;
  refunded: number;
  /** Net gp spent from the start of the path up to and including this step. */
  totalSpent: number;
  /** Weighted mean of how much faster each fight is than at the start, e.g. 0.12 for 12%. */
  gain: number;
  /** The monster and style whose next loadout this step buys. */
  target: { monster: string; family: Family };
  /** For the first step that gets required items you don't own: the monsters that require them. */
  requiredFor?: string[];
  states: EncounterState[];
}

/** A fight: one monster, or the phases of one boss or raid, which are scored together by the time a kill takes. */
export interface Encounter {
  name: string;
  /** Indices into the monsters, and so into each list of states. */
  phases: number[];
  weight: number;
}

/** What a phase's kill time follows from. */
export interface PhaseTiming {
  /** The monster's full HP, and the share of it this phase takes. */
  hp: number;
  share: number;
  /** The best score any setup the search found gets here. */
  top: number;
}

export interface Path {
  encounters: Encounter[];
  phases: PhaseTiming[];
  start: EncounterState[];
  steps: PathStep[];
  /** The best loadout at each monster with every item owned. */
  bis: EncounterState[];
  /** With a beam, its path for every budget at once, to pass back as `everyBudget` when only the budget changes. */
  everyBudget?: PathStep[];
}

interface Option extends EncounterState {
  family: Family;
  /** Equipment ids, leaving out ammo since it's a consumable. */
  items: number[];
}

const GE_TAX = 0.02;
const GE_TAX_CAP = 5_000_000;
export const afterTax = (price: number) => price - Math.min(Math.floor(price * GE_TAX), GE_TAX_CAP);

export const EPS = 1e-9;

/** How widely the refined path searches; see `PathInput.beam`. */
export const BEAM = { width: 4, branching: 4 };
/**
 * A phase you can't damage yet counts as taking this many times as long as it would in best in slot, which keeps the
 * fight's kill time finite.
 */
export const SLOWEST = 10;

const strip = ({
  monster, family, score, loadout,
}: EncounterState): EncounterState => ({
  monster, family, score, loadout,
});

/** The best gain planning for one budget found, in gp counting required items, as a point on the budget curve. */
export interface BudgetPoint {
  budget: number;
  gain: number;
  /** Net gp the plan spends, at most `budget`. */
  spent: number;
  /** The plan's steps, not counting the first one that gets required items. */
  steps: PathStep[];
}

type Trade = Pick<PathStep, 'buy' | 'sell' | 'consumed'>;
/** What's held after a step's buying, selling and using up. */
const heldAfter = (held: Iterable<number>, step: Trade) => {
  const next = new Set([...held, ...step.buy]);
  [...step.sell, ...step.consumed].forEach((id) => next.delete(id));
  return next;
};
/** Gear bought along `steps` and still held at the end of them. */
export const itemsGotten = (steps: Trade[]) => [...steps.reduce<Set<number>>(heldAfter, new Set())];

/** What getting the required items you don't own costs. */
const upfrontOf = (required: PathInput['required']) => (required ?? []).reduce((sum, [, cost]) => sum + cost, 0);

/** The searches behind a path, sharing what they've worked out, so planning many budgets costs less than each alone. */
const planner = (input: PathInput) => {
  const { monsters } = input;
  const encounters: Encounter[] = fightsOf(monsters).map(({ name, phases }) => ({ name, phases, weight: monsters[phases[0]].weight }));
  const totalWeight = encounters.reduce((s, e) => s + e.weight, 0) || 1;
  const toOptions = (m: MonsterSpec, family: Family, loadouts: OptimizedLoadout[]): Option[] => loadouts
    .filter((p): p is OptimizedLoadout & { loadout: LoadoutRef } => !!p.loadout)
    .map((p) => ({
      monster: m.key, family, score: p.dps, loadout: p.loadout, items: gearIds(p.loadout),
    }))
    .sort((a, b) => b.score - a.score);
  /** monster -> style -> the chosen loadouts, best first */
  const perFamily = (loadouts: (f: Frontier) => OptimizedLoadout[]) => monsters.map((m) => m.families.map((family) => {
    const f = input.frontiers[m.key]?.[family];
    return f ? toOptions(m, family, loadouts(f)) : [];
  }));
  const options = perFamily((f) => [f.baseline, ...f.points, ...(f.alternatives ?? [])]);
  // Just the cost curves: the loadouts each style is heading for.
  const curves = perFamily((f) => [f.baseline, ...f.points]);

  const where = new Map(options.flatMap((byFamily, i) => byFamily.flatMap((opts, f) => opts.map((o) => [o, [i, f] as const]))));

  /** Items made from an owned part that can take its place in any loadout, by part: a faceguard for its helm. */
  const standIns = new Map<number, number[]>();
  /** The parts each stand-in replaces. */
  const standsFor = new Map<number, number[]>();
  for (const [made, uses] of input.parts) {
    for (const { id: part } of uses) {
      const [a, b] = [itemById(made), part === undefined ? undefined : itemById(part)];
      if (a && b && standsInFor(a, b)) {
        standIns.set(b.id, [...standIns.get(b.id) ?? [], made]);
        standsFor.set(made, [...standsFor.get(made) ?? [], b.id]);
      }
    }
  }
  /** Whether monster `i` lets a setup wear stand-in `id`: it isn't blocked there, nor its slot held to other items. */
  const allowedAt = monsters.map((m) => {
    const blocked = new Set(blockedIds(m));
    return (id: number) => {
      const slot = itemById(id)?.slot;
      const required = slot && m.required?.[slot];
      return !blocked.has(id) && (!required || required.includes(id));
    };
  });
  /** What `held` wears for `id` at monster `i`: the item, or one made from it that stands in for it there. */
  const wornFor = (id: number, held: Pick<Set<number>, 'has'>, i: number) => (held.has(id)
    ? id
    : standIns.get(id)?.find((m) => held.has(m) && allowedAt[i](m)));
  // One object per loadout and stand-ins, so states that wear the same can be told apart by identity.
  const wornAs = new WeakMap<Option, Map<string, Option>>();
  /** `o` as worn with `held`, scored as before since a stand-in is never slower; null when it needs gear not held. */
  const asWorn = (o: Option | null, held: Pick<Set<number>, 'has'>, i: number) => {
    if (!o || o.items.every((id) => held.has(id))) return o;
    const items = o.items.map((id) => wornFor(id, held, i));
    if (items.includes(undefined)) return null;
    if (!wornAs.has(o)) wornAs.set(o, new Map());
    const byItems = wornAs.get(o)!;
    const key = items.join(',');
    if (!byItems.has(key)) {
      const swap = new Map(o.items.map((id, k) => [id, items[k]!]));
      const equipment = Object.fromEntries(Object.entries(o.loadout!.equipment).map(([slot, id]) => [slot, id && (swap.get(id) ?? id)]));
      byItems.set(key, { ...o, items: items as number[], loadout: { ...o.loadout!, equipment } });
    }
    return byItems.get(key)!;
  };

  /** Each style's best loadout at monster `i` with the items held. */
  const bestWith = (i: number, held: Set<number>) => options[i]
    .map((opts) => asWorn(opts.find((o) => o.items.every((id) => wornFor(id, held, i) !== undefined)) ?? null, held, i));
  const bestOverall = (i: number, perFamily: (Option | null)[]): EncounterState => perFamily.reduce<EncounterState>(
    (b, o) => (o && o.score > b.score ? o : b),
    {
      monster: monsters[i].key, family: null, score: 0, loadout: null,
    },
  );
  const overall = (states: (Option | null)[][]) => states.map((s, i) => bestOverall(i, s));
  // Gear stays while any style at any monster still wears it, so you keep a working setup for every style.
  const inUse = (states: (Option | null)[][]) => new Set(states.flat().flatMap((o) => o?.items ?? []));
  /**
   * For each monster and style, the gear its cost curve's fastest loadouts use, stand-ins included: the `k`th set for
   * the `k` fastest.
   */
  const curveGear = curves.map((byFamily, i) => byFamily.map((curve) => curve.reduce((sets, o) => {
    const ids = new Set(sets.at(-1));
    o.items.forEach((id) => [id, ...(standIns.get(id) ?? []).filter(allowedAt[i])].forEach((k) => ids.add(k)));
    return [...sets, ids];
  }, [new Set<number>()])));
  /**
   * Gear a better loadout on a cost curve than `states` wear uses, by monster and style. Gear also stays while one does,
   * rather than being sold and bought back later.
   */
  const curveNeeds = (states: (Option | null)[][]) => curves.flatMap((byFamily, i) => byFamily.map((curve, f) => {
    const floor = (states[i][f]?.score ?? 0) + EPS;
    let k = 0;
    while (k < curve.length && curve[k].score > floor) k++;
    return curveGear[i][f][k];
  }));
  /** How many of `states` wear each item. */
  const wearerCounts = new WeakMap<(Option | null)[][], Map<number, number>>();
  const wearers = (states: (Option | null)[][]) => {
    if (!wearerCounts.has(states)) {
      const counts = new Map<number, number>();
      for (const o of states.flat()) new Set(o?.items).forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
      wearerCounts.set(states, counts);
    }
    return wearerCounts.get(states)!;
  };
  /** Whether any of `states` wears `id`. */
  const wears = (states: (Option | null)[][], id: number) => states.some((byFamily) => byFamily.some((o) => !!o && o.items.includes(id)));

  const phases = monsters.map((m, i) => phaseTiming(m, options[i].flat().map((o) => o.score)));
  const timing = { encounters, phases };
  const seconds = (states: EncounterState[]) => killSeconds(timing, states);

  const held = new Set(input.ownedIds);
  const current = monsters.map((_, i) => bestWith(i, held));
  const start = overall(current).map(strip);
  const startSeconds = seconds(start);
  // Each fight counts by how much faster it gets, so a slow kill matters as much as a fast one.
  const gainOf = (states: EncounterState[]) => seconds(states)
    .reduce((sum, t, e) => sum + (t > 0 ? encounters[e].weight * (startSeconds[e] / t - 1) : 0), 0) / totalWeight;

  type Move = Omit<PathStep, 'totalSpent' | 'states'> & {
    net: number; ratio: number; next: (Option | null)[][]; stock: Map<string, number>;
  };
  /**
   * Whether `a` is a better step than `b`. Steps that cost nothing after sales come first, by speed added and then by
   * gp made; the rest by speed added per gp.
   */
  const better = (a: Move, b: Move) => {
    if ((a.net <= 0) !== (b.net <= 0)) return a.net <= 0;
    const [x, y] = a.net <= 0 ? [a.gain, b.gain] : [a.ratio, b.ratio];
    if (Math.abs(x - y) > EPS) return x > y;
    return a.net <= 0 ? a.net < b.net : a.gain > b.gain;
  };

  interface Progress {
    held: Set<number>;
    /** Only gear the path has worn is ever sold; whatever else is in your bank may be for content not modelled here. */
    worn: Set<number>;
    /** Owned parts not used up yet. */
    stock: Map<string, number>;
    current: (Option | null)[][];
    gain: number;
    totalSpent: number;
    steps: PathStep[];
  }

  /**
   * Every step that adds speed, best first. With `within`, only steps that buy some of those items; with `proper` as
   * well, not all of them at once.
   */
  const idKeys = new WeakMap<Set<number>, string>();
  const ids = (set: Set<number>) => {
    if (!idKeys.has(set)) idKeys.set(set, [...set].sort((x, y) => x - y).join(','));
    return idKeys.get(set)!;
  };
  // What you hold, have worn and have left to craft with decides every step from here; only the gp spent so far differs.
  const keys = new WeakMap<Progress, string>();
  const keyOf = (p: Progress) => {
    if (!keys.has(p)) keys.set(p, `${ids(p.held)}|${ids(p.worn)}|${[...p.stock].map(([n, q]) => `${n}:${q}`).join(',')}`);
    return keys.get(p)!;
  };
  const movesCache = new Map<string, Move[]>();
  const movesFrom = (p: Progress, within: Set<number> | null = null, proper = false): Move[] => {
    const cacheKey = `${keyOf(p)}|${within ? ids(within) : '*'}|${proper}`;
    if (!movesCache.has(cacheKey)) movesCache.set(cacheKey, findMoves(p, within, proper));
    return movesCache.get(cacheKey)!;
  };
  const flatOptions = options.map((byFamily) => byFamily.flat());
  /** Loadouts by exactly what they lack, as a trie over the sorted ids, so a purchase finds the ones it completes. */
  interface LackTrie {
    options: Option[] | null;
    /** The first fastest of `options` for each monster and style. */
    best: Map<number, Option>;
    next: Map<number, LackTrie>;
  }
  interface Lacking {
    /** What each loadout lacks, sorted, and that as a key. */
    missingOf: Map<Option, number[]>;
    missingKey: Map<Option, string>;
    trie: LackTrie;
  }
  const node = (): LackTrie => ({ options: null, best: new Map(), next: new Map() });
  // Only for the latest point: moves are mostly asked for from the same one, and keeping every point's takes gigabytes.
  let lacking: { current: (Option | null)[][]; byHeld: Map<string, Lacking> } | null = null;
  /**
   * What the loadouts faster than `p`'s current ones lack. Moves are made of those alone, since a loadout no faster than
   * its style's current one never replaces it.
   */
  const lackingAt = ({ current, held }: Progress) => {
    if (lacking?.current !== current) lacking = { current, byHeld: new Map() };
    const { byHeld } = lacking;
    const heldKey = ids(held);
    let l = byHeld.get(heldKey);
    if (!l) {
      l = { missingOf: new Map(), missingKey: new Map(), trie: node() };
      // Each style's options are fastest first, so the faster ones lead.
      for (const [i, byFamily] of options.entries()) {
        for (const [f, opts] of byFamily.entries()) {
          const now = current[i][f];
          for (const o of opts) {
            if (now && o.score <= now.score) break;
            const lacks = o.items.filter((id) => wornFor(id, held, i) === undefined).sort((a, b) => a - b);
            l.missingOf.set(o, lacks);
            l.missingKey.set(o, lacks.join(','));
            let at = l.trie;
            for (const id of lacks) {
              let child = at.next.get(id);
              if (!child) at.next.set(id, child = node());
              at = child;
            }
            (at.options ??= []).push(o);
            const k = i * FAMILIES.length + f;
            const top = at.best.get(k);
            if (!top || o.score > top.score) at.best.set(k, o);
          }
        }
      }
      byHeld.set(heldKey, l);
    }
    return l;
  };
  // A move depends on nothing but `p`'s current loadouts, gain, what's held and worn, and stock, so finding moves
  // within different items from the same point reuses them.
  const evaluated = new Map<string, Map<string, Move | null>>();
  const optionIds = new Map<Option, number>();
  const optionId = (o: Option | null) => {
    if (!o) return '';
    if (!optionIds.has(o)) optionIds.set(o, optionIds.size);
    return optionIds.get(o)!;
  };
  const currentKeys = new WeakMap<(Option | null)[][], string>();
  const currentKey = (current: (Option | null)[][]) => {
    if (!currentKeys.has(current)) currentKeys.set(current, current.map((byFamily) => byFamily.map(optionId).join(',')).join(';'));
    return currentKeys.get(current)!;
  };
  const findMoves = (p: Progress, within: Set<number> | null, proper: boolean): Move[] => {
    const moves: Move[] = [];
    const tried = new Set<string>();
    const { missingOf, missingKey, trie } = lackingAt(p);
    const state = `${keyOf(p)}|${p.gain}|${currentKey(p.current)}`;
    if (!evaluated.has(state)) evaluated.set(state, new Map());
    const memo = evaluated.get(state)!;
    /** The best loadout each style gets with `buy` as well. A loadout has at most 11 items, so `buy` has few subsets. */
    const after = (buy: number[]) => {
      const next = p.current.map((s) => [...s]);
      // A stand-in also completes loadouts that lack the part it replaces.
      const covers = [...new Set([...buy, ...buy.flatMap((id) => standsFor.get(id) ?? []).filter((id) => !p.held.has(id))])]
        .sort((a, b) => a - b);
      // Every non-empty subset of `covers` some loadouts lack exactly, by its bits over `covers`, and whether `buy`
      // has all of it.
      const subsets: [mask: number, node: LackTrie, bought: boolean][] = [];
      const walk = (node: LackTrie, from: number, mask: number, bought: boolean) => {
        for (let k = from; k < covers.length; k++) {
          const child = node.next.get(covers[k]);
          if (!child) continue;
          const m = mask | (1 << k);
          const b = bought && buy.includes(covers[k]);
          if (child.options) subsets.push([m, child, b]);
          walk(child, k + 1, m, b);
        }
      };
      walk(trie, 0, 0, true);
      // In order of the bits, so of two loadouts as fast the same one wins as when counting through every subset.
      subsets.sort((a, b) => a[0] - b[0]);
      for (const [, node, bought] of subsets) {
        if (bought) {
          for (const o of node.best.values()) {
            const [i, f] = where.get(o)!;
            if (o.score > (next[i][f]?.score ?? -Infinity)) next[i][f] = o;
          }
          continue;
        }
        // What a loadout doesn't lack it can wear already, and what it lacks that isn't bought a stand-in may cover.
        for (const o of node.options!) {
          const [i, f] = where.get(o)!;
          const wearable = missingOf.get(o)!.every((id) => buy.includes(id) || standIns.get(id)?.some((m) => buy.includes(m) && allowedAt[i](m)));
          if (wearable && o.score > (next[i][f]?.score ?? -Infinity)) next[i][f] = o;
        }
      }
      return next;
    };
    /** The move buying what `o` lacks, or null when it adds no speed or can't be made. */
    const evaluate = (o: Option, missing: number[]): Move | null => {
      const chosen = after(missing);
      const gain = gainOf(overall(chosen));
      if (gain <= p.gain + EPS) return null;

      // Another monster's better loadout can make part of the bundle unnecessary.
      const buy = missing.filter((id) => wears(chosen, id) || standsFor.get(id)?.some((part) => !p.held.has(part) && wears(chosen, part)));
      // An item's price assumes the owned parts it's made from; ones an earlier item used up have to be bought.
      let { stock } = p;
      const consumed = new Set<number>();
      const costs = buy.map((id) => {
        let cost = input.buyCost.get(id) ?? Infinity;
        for (const part of input.parts.get(id) ?? []) {
          let have: number;
          // Equipment can be sold and bought back, so whether it's held is what counts.
          if (part.id !== undefined) {
            have = Number(p.held.has(part.id) && !consumed.has(part.id));
            if (have) consumed.add(part.id);
          } else {
            have = Math.min(stock.get(part.name) ?? 0, part.quantity);
            if (have) {
              if (stock === p.stock) stock = new Map(stock);
              stock.set(part.name, stock.get(part.name)! - have);
            }
          }
          if (have < part.quantity) cost += (part.quantity - have) * (part.unitCost ?? Infinity);
        }
        return cost;
      });
      const spent = costs.reduce((sum, c) => sum + c, 0);
      if (!Number.isFinite(spent)) return null;
      // As heldAfter() would have it, without copying everything held.
      const nowHeld = { has: (id: number) => (p.held.has(id) || buy.includes(id)) && !consumed.has(id) };
      // A loadout kept from `p` wears only what's held there, so it stays as is unless making something used it up.
      const next = chosen.map((byFamily, i) => byFamily.map((x, f) => (x === p.current[i][f] && !x?.items.some((id) => consumed.has(id))
        ? x
        : asWorn(x, nowHeld, i))));
      if (next.some((byFamily, i) => byFamily.some((x, f) => !x && chosen[i][f]))) return null;
      let sell: number[] = [];
      if (input.sell) {
        const sellable = [...p.worn].filter((id) => p.held.has(id) && !consumed.has(id) && input.resale.has(id));
        if (sellable.length) {
          const before = wearers(p.current);
          const changed = next.flatMap((byFamily, i) => byFamily.flatMap((x, f) => (x === p.current[i][f] ? [] : [[p.current[i][f], x]])));
          const used = (id: number) => changed.reduce((n, [was, is]) => n - Number(!!was?.items.includes(id)) + Number(!!is?.items.includes(id)), before.get(id) ?? 0) > 0;
          const needs = curveNeeds(next);
          sell = sellable.filter((id) => !used(id) && !needs.some((ids) => ids.has(id)));
        }
      }
      const refunded = sell.reduce((sum, id) => sum + afterTax(input.resale.get(id)!), 0);
      const net = spent - refunded;
      return {
        // Per billion gp, so ratios aren't so small that EPS swallows the differences.
        buy, costs, sell, consumed: [...consumed], spent, refunded, net, ratio: ((gain - p.gain) * 1e9) / net, gain, next, stock, target: { monster: o.monster, family: o.family },
      };
    };
    for (const [i, opts] of flatOptions.entries()) {
      const now = bestOverall(i, p.current[i]);
      for (const o of opts) {
        if (o.score <= now.score + EPS) continue;
        const missing = missingOf.get(o)!;
        const key = missingKey.get(o)!;
        if (!missing.length || tried.has(key)) continue;
        tried.add(key);
        if (within && (missing.some((id) => !within.has(id)) || (proper && missing.length >= within.size))) continue;
        let move = memo.get(key);
        if (move === undefined) {
          move = evaluate(o, missing);
          memo.set(key, move);
        }
        if (move) moves.push(move);
      }
    }
    return moves.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
  };
  const bestMove = (p: Progress, within: Set<number> | null = null, proper = false): Move | null => movesFrom(p, within, proper)[0] ?? null;

  const take = (p: Progress, {
    net, ratio, next, stock, ...step
  }: Move): Progress => {
    const nowHeld = heldAfter(p.held, step);
    const totalSpent = p.totalSpent + net;
    return {
      held: nowHeld,
      worn: new Set([...p.worn, ...step.buy]),
      stock,
      current: next,
      gain: step.gain,
      totalSpent,
      steps: [...p.steps, { ...step, totalSpent, states: overall(next).map(strip) }],
    };
  };
  // A bundle is bought in the smallest parts that each pay off on their own, so you can stop part way, and only items
  // that are worthless without each other stay together.
  const advance = (p: Progress, move: Move): Progress => {
    let rest = new Set(move.buy);
    for (let part = bestMove(p, rest, true); part; part = bestMove(p, rest, true)) {
      p = take(p, part);
      const { held: nowHeld } = p;
      rest = new Set([...rest].filter((id) => !nowHeld.has(id)));
    }
    const remainder = rest.size ? bestMove(p, rest) : null;
    return remainder ? take(p, remainder) : p;
  };
  /** `p` after `move`, or null when that changes nothing or any step of it goes over `budget`. */
  const stepWithin = (p: Progress, move: Move, budget: number) => {
    if (p.totalSpent + move.net > budget) return null;
    const at = advance(p, move);
    return at !== p && at.steps.slice(p.steps.length).every((s) => s.totalSpent <= budget) ? at : null;
  };
  const completions = new Map<string, { from: number; steps: PathStep[]; end: Progress }>();
  /** Takes the best step that fits in `budget` from `p` until none adds speed. */
  const complete = (p: Progress, budget = Infinity): Progress => {
    // Only the gp left matters, so the same completion serves any spend so far that leaves as much.
    const key = `${keyOf(p)}|${budget - p.totalSpent}`;
    if (!completions.has(key)) {
      const firstFit = (from: Progress) => {
        for (const move of movesFrom(from)) {
          const at = stepWithin(from, move, budget);
          if (at) return at;
        }
        return null;
      };
      let end = p;
      for (let next = firstFit(end); next; next = firstFit(end)) end = next;
      completions.set(key, { from: p.totalSpent, steps: end.steps.slice(p.steps.length), end });
    }
    const { from, steps, end } = completions.get(key)!;
    const shift = p.totalSpent - from;
    const rest = steps.map((s) => ({ ...s, totalSpent: s.totalSpent + shift }));
    return {
      ...end, totalSpent: end.totalSpent + shift, steps: [...p.steps, ...rest],
    };
  };

  const begin: Progress = {
    held, worn: inUse(current), stock: input.stock, current, gain: 0, totalSpent: 0, steps: [],
  };
  /**
   * From each of the `width` best paths so far, tries the steps `pick` chooses, finishing each within `budget` to
   * compare them. Returns the best path found, or `top` if none beats it.
   */
  const beamSearch = (
    width: number,
    budget: number,
    pick: (moves: Move[]) => Iterable<Move>,
    better: (a: Progress, b: Progress) => boolean,
    top: Progress,
  ) => {
    let beam = [begin];
    while (beam.length) {
      const children = new Map<string, { at: Progress; end: Progress }>();
      for (const p of beam) {
        for (const move of pick(movesFrom(p).filter((m) => p.totalSpent + m.net <= budget))) {
          const at = stepWithin(p, move, budget);
          if (!at) continue;
          const end = complete(at, budget);
          const key = `${keyOf(at)}|${budget === Infinity ? '' : at.totalSpent}`;
          if (!children.has(key) || better(end, children.get(key)!.end)) children.set(key, { at, end });
        }
      }
      const ranked = [...children.values()].sort((a, b) => (better(a.end, b.end) ? -1 : better(b.end, a.end) ? 1 : 0));
      if (ranked.length && better(ranked[0].end, top)) top = ranked[0].end;
      beam = ranked.slice(0, width).map((c) => c.at);
    }
    return top;
  };

  const required = input.required ?? [];
  const upfront = upfrontOf(required);
  /** The steps after a first one that gets the required items, which every other step builds on. */
  const withRequired = (rest: PathStep[]): PathStep[] => {
    if (!required.length) return rest;
    const ids = new Set(required.map(([id]) => id));
    const requiredFor = monsters.filter((m) => requiredIds(m.required).some((id) => ids.has(id)));
    const i = monsters.indexOf(requiredFor[0]);
    const first: PathStep = {
      buy: [...ids],
      costs: required.map(([, cost]) => cost),
      sell: [],
      consumed: [],
      spent: upfront,
      refunded: 0,
      totalSpent: upfront,
      gain: 0,
      target: { monster: monsters[i].key, family: start[i].family ?? monsters[i].families[0] },
      requiredFor: requiredFor.map((m) => m.key),
      states: start,
    };
    return [first, ...rest.map((s) => ({ ...s, totalSpent: s.totalSpent + upfront }))];
  };

  const beam = input.beam ?? { width: 1, branching: 1 };
  let everyBudgetSteps = input.everyBudget;
  /** The beam's path for every budget at once. */
  const forEveryBudget = () => {
    everyBudgetSteps ??= (() => {
      const greedy = complete(begin);
      const horizon = Math.max(0, ...greedy.steps.map((s) => s.totalSpent));
      const score = (p: Progress) => averageGain(p.steps, horizon);
      return beamSearch(beam.width, Infinity, (moves) => moves.slice(0, beam.branching), (a, b) => score(a) > score(b) + EPS, greedy).steps;
    })();
    return everyBudgetSteps;
  };
  /** Higher gain first, then less gp spent. */
  const cheaperOrFaster = (a: Pick<Progress, 'gain' | 'totalSpent'>, b: Pick<Progress, 'gain' | 'totalSpent'>) => (
    Math.abs(a.gain - b.gain) > EPS ? a.gain > b.gain : a.totalSpent < b.totalSpent);
  /** The best plan the beam finds for `budget` gp, not counting required items. */
  const planWithin = (budget: number) => beamSearch(
    beam.width,
    budget,
    // Value per gp, and the biggest gains that fit, which value per gp would only reach late if at all.
    (moves) => new Set([...moves.slice(0, beam.branching), ...[...moves].sort((a, b) => b.gain - a.gain || a.net - b.net).slice(0, beam.branching)]),
    cheaperOrFaster,
    complete(begin, budget),
  );

  /** The state at the end of steps an earlier plan for this input took, or null if they don't replay. */
  const replay = (steps: PathStep[]) => {
    const same = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));
    let p = begin;
    for (const s of steps) {
      const move = movesFrom(p).find((m) => same(m.buy, s.buy));
      if (!move) return null;
      p = take(p, move);
    }
    return Math.abs(p.gain - (steps.at(-1)?.gain ?? 0)) < EPS ? p : null;
  };

  /**
   * The best plan for `rest` gp, not counting required items: the beam's own, `floor`'s, or the path for every budget
   * cut there. The plan for every budget at once rarely fits a given budget best: its cheap early steps can use up gp
   * that one bigger step would have used better. `end` is where an own plan leaves off, to carry on from.
   */
  const bestWithin = (rest: number, floor?: BudgetPoint) => {
    let top = planWithin(rest);
    if (floor && floor.budget - upfront <= rest && floor.gain > top.gain + EPS) top = replay(floor.steps) ?? top;
    const every = forEveryBudget();
    const n = stepsWithin({ steps: every }, rest);
    const general = n ? every[n - 1] : null;
    // On equal gain, spending less wins: the path for every budget can buy gear a later step within it replaces.
    return general && !cheaperOrFaster(top, general)
      ? {
        gain: general.gain, spent: general.totalSpent, steps: every.slice(0, n), end: null,
      }
      : {
        gain: top.gain, spent: top.totalSpent, steps: top.steps, end: top,
      };
  };

  const build = (): Path => {
    let steps: PathStep[];
    let everyBudget: PathStep[] | undefined;
    if (!input.beam) steps = complete(begin).steps;
    else {
      everyBudget = forEveryBudget();
      steps = everyBudget;
      if (input.budget != null) {
        const { end } = bestWithin(input.budget - upfront, input.floor);
        if (end) ({ steps } = complete(end));
      }
    }

    const everything = new Set(options.flat(2).flatMap((o) => o.items));
    return {
      ...timing, start, steps: withRequired(steps), bis: monsters.map((_, i) => strip(bestOverall(i, bestWith(i, everything)))), everyBudget,
    };
  };

  /** What planning for exactly `budget` gp gets, as a manual budget would plan it. */
  const pointAt = (budget: number): BudgetPoint => {
    const rest = budget - upfront;
    if (rest < 0) {
      return {
        budget, gain: 0, spent: 0, steps: [],
      };
    }
    const { gain, spent, steps } = bestWithin(rest);
    return {
      budget, gain, spent: spent + upfront, steps,
    };
  };

  return { build, pointAt };
};

/**
 * Orders purchases from your current gear to best in slot. Each step buys whatever moves one monster to a better
 * loadout, choosing the step that adds the most (weighted, relative) speed across all monsters per gp. A step can be
 * one item or several that only pay off together, like switching style or completing a set.
 */
export const buildPath = (input: PathInput): Path => planner(input).build();

const CURVE_POINTS = 24;

/**
 * Budgets for the curve: log-spaced from the cheapest step that costs anything to the whole path. `steps` is the path
 * for every budget, which leaves out required items, so their cost is added.
 */
export const curveBudgets = (input: Pick<PathInput, 'required'>, steps: Pick<PathStep, 'totalSpent'>[], count = CURVE_POINTS) => {
  const upfront = upfrontOf(input.required);
  const costs = steps.map((s) => s.totalSpent + upfront).filter((gp) => gp > 0);
  if (!costs.length) return [];
  const lo = Math.min(...costs);
  const hi = Math.max(...costs);
  if (hi <= lo) return [hi];
  const budgets = Array.from({ length: count }, (_, k) => Math.round(lo * (hi / lo) ** (k / (count - 1))));
  // Ends first, then the middles of ever smaller gaps, so the curve's shape shows early.
  const coarseness = (k: number) => (k === 0 || k === count - 1 ? Infinity : k & -k);
  return [...new Set([...budgets.keys()].sort((a, b) => coarseness(b) - coarseness(a)).map((k) => budgets[k]))];
};

/** Plans each budget as a manual budget would, sharing the work between them. Needs `input.beam`. */
export function* budgetCurve(input: PathInput, budgets: number[]): Generator<BudgetPoint> {
  const plan = planner(input);
  for (const b of budgets) yield plan.pointAt(b);
}

/** The best gain at each budget: what a smaller budget's plan gets also counts for a bigger one. */
export const curveEnvelope = (points: BudgetPoint[]) => {
  let best: BudgetPoint | null = null;
  return [...points].sort((a, b) => a.budget - b.budget).map((p) => {
    if (!best || p.gain > best.gain + EPS) best = p;
    return { ...best, budget: p.budget };
  });
};

/** gp come in whole coins, so this is the smallest budget there is; it gives the log scale below somewhere to start. */
const SMALLEST_BUDGET = 1;

/**
 * Mean gain over budgets up to `horizon` gp on a log scale, so every doubling of the budget counts the same: a path
 * scores well by being fast at 10M as much as at 1B.
 */
export const averageGain = (steps: Pick<PathStep, 'totalSpent' | 'gain'>[], horizon: number) => {
  if (horizon <= SMALLEST_BUDGET) return steps.length ? steps.at(-1)!.gain : 0;
  const at = (gp: number) => Math.log(Math.min(Math.max(gp, SMALLEST_BUDGET), horizon));
  let area = 0;
  let from = at(0);
  let gain = 0;
  for (const s of steps) {
    // A step is in budget once every step up to it is.
    const to = Math.max(from, at(s.totalSpent));
    area += gain * (to - from);
    from = to;
    gain = s.gain;
  }
  return (area + gain * (at(horizon) - from)) / (at(horizon) - at(0));
};

/** A monster's phase timing, given the scores of the setups found for it. */
export const phaseTiming = (m: MonsterSpec, scores: number[]): PhaseTiming => {
  const hp = fullHp(m.key, m.scaling);
  return { hp, share: hp > 0 ? (m.hp ?? hp) / hp : 0, top: Math.max(0, ...scores) };
};

/** Seconds per kill of a phase at `score`. */
export const phaseSeconds = ({ hp, share, top }: PhaseTiming, score: number) => {
  // No setup can damage it, so there's nothing to speed up.
  if (!top || !share) return 0;
  return (share * hp) / Math.max(score, top / SLOWEST);
};

/** Seconds per kill of each encounter, for states like `start` or a step's. */
export const killSeconds = ({ encounters, phases }: Pick<Path, 'encounters' | 'phases'>, states: EncounterState[]) => encounters
  .map((e) => e.phases.reduce((sum, i) => sum + phaseSeconds(phases[i], states[i].score), 0));

/** The setups after the first `n` steps. */
export const statesAfter = (path: Path, n: number) => (n > 0 ? path.steps[n - 1].states : path.start);

/** How many steps of the path fit in `budget` gp, net of sales. */
export const stepsWithin = (path: Pick<Path, 'steps'>, budget: number | null) => {
  const over = budget === null ? -1 : path.steps.findIndex((s) => s.totalSpent > budget);
  return over === -1 ? path.steps.length : over;
};

/** How much faster the steps that fit in `budget` gp make you. */
export const gainWithin = (path: Pick<Path, 'steps'>, budget: number | null) => path.steps[stepsWithin(path, budget) - 1]?.gain ?? 0;

/**
 * Where the curve bends most: the point furthest above the line from its first to its last point, with gp on a log
 * scale so each doubling of the budget counts the same. Past it, each doubling adds less than before.
 */
export const sweetSpot = (curve: BudgetPoint[]) => {
  if (curve.length < 3) return null;
  const first = curve[0];
  const last = curve.at(-1)!;
  const span = Math.log(last.budget / first.budget);
  const rise = last.gain - first.gain;
  if (span <= 0 || rise <= EPS) return null;
  let best: BudgetPoint | null = null;
  let most = EPS;
  for (const p of curve) {
    const above = (p.gain - first.gain) / rise - Math.log(p.budget / first.budget) / span;
    if (above > most + EPS) {
      best = p;
      most = above;
    }
  }
  return best;
};
