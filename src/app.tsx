import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { BankStep } from './components/bank-step';
import { BudgetStep, type SearchOptions } from './components/budget-step';
import { EncountersPanel } from './components/encounters-panel';
import { MonstersStep } from './components/monsters-step';
import { PathView } from './components/path-view';
import { ProgressPanel } from './components/progress-panel';
import { StatsStep } from './components/stats-step';
import {
  buildCandidates, buyBackCosts, ownedParts, type PartUse, requiredPurchases, resaleValues,
} from './engine/candidates';
import { Potion } from './engine/dps-calc';
import {
  afterTax, BEAM, type BudgetPoint, curveBudgets, type Path, type PathInput, type PathStep, statesAfter, stepsWithin,
} from './engine/path';
import type { CurveReply, CurveRequest } from './engine/curve-worker';
import type { PathReply } from './engine/path-worker';
import { loadPrices, type PriceIndex } from './engine/prices';
import wikiRevision from './data/wiki-revision.json';
import { type Progress, runSearch, type SearchOutput } from './engine/search';
import type { SearchContext } from './engine/task-runner';
import {
  blockedIds, type CombatSettings, FAMILIES, fightsOf, type MonsterSpec, requiredIds,
} from './engine/types';
import { maxedSkills } from './engine/empty-player';
import { poolSize, WorkerPool } from './engine/worker-pool';
import { itemById } from './engine/items';
import { monsterByKey, monsterLabel } from './engine/build-player';
import { parseBank } from './lib/bank';
import { formatDay, formatMinute, plural } from './lib/format';
import { raidByKey } from './lib/monster-presets';
import { usePersisted } from './lib/use-persisted';

const DEFAULT_SETTINGS: CombatSettings = {
  skills: maxedSkills(),
  unlocked: {
    piety: true, rigour: true, augury: true, deadeye: false, mysticVigour: false,
  },
  potions: { melee: [Potion.SUPER_COMBAT], ranged: [Potion.RANGING], magic: [Potion.SATURATED_HEART] },
  spellbooks: ['standard', 'ancient', 'arceuus'],
  anyAmmo: true,
};

const REPO = 'https://github.com/TheHolyWaffle/road-to-bis';
const FEEDBACK_URL = `${REPO}/issues/new?body=${encodeURIComponent(`\n\n---\nBuild ${__APP_COMMIT__.slice(0, 7)}`)}`;

const TITLE = 'Road to BiS';

/** A raid boss or a phase is named after its raid or fight, so a preset shows as one name. */
const fightName = (m: MonsterSpec) => raidByKey.get(m.key)?.name ?? m.encounter ?? monsterByKey.get(m.key)?.name ?? m.key;

/** A phase is named after its fight. */
const fightLabel = (m: MonsterSpec) => m.encounter ?? monsterLabel(m.key);

const DEFAULT_OPTIONS: SearchOptions = { includeEarned: false };

interface SearchRun {
  out: SearchOutput;
  monsters: MonsterSpec[];
  /** What you own, plus the required items you don't, which the path gets first. */
  ownedIds: number[];
  /** Those required items you don't own, with their cost. */
  required: [id: number, cost: number][];
  /** What each item you don't own cost when the search ran. */
  candidates: [id: number, cost: number][];
  /** What buying back each tradeable item you own costs. */
  buyBack: [id: number, cost: number][];
  /** GE prices of tradeable items, owned or not, for selling what the path replaces. */
  resale: [id: number, price: number][];
  /** The owned parts each crafted upgrade's price assumes, and how many of each material you own. */
  parts: [id: number, parts: PartUse[]][];
  stock: [name: string, quantity: number][];
  signature: string;
  durationMs: number;
}

type PriceState = { status: 'loading' } | { status: 'ready'; index: PriceIndex } | { status: 'error'; message: string };

export const App = () => {
  const [bankText, setBankText] = usePersisted('bank', '');
  // Gear added on top of the bank export.
  const [extraIds] = usePersisted<number[]>('extra-ids', []);
  const [removedIds, setRemovedIds] = usePersisted<number[]>('removed-ids', []);
  const [settings, setSettings] = usePersisted('settings', DEFAULT_SETTINGS);
  const [rsn, setRsn] = usePersisted('rsn', '');
  const [monsters, setMonsters] = usePersisted<MonsterSpec[]>('monsters', []);
  const [options, setOptions] = usePersisted('search-options', DEFAULT_OPTIONS);
  const [budgetM, setBudgetM] = usePersisted<number | null>('budget-m', null);
  const [sell, setSell] = usePersisted('sell-replaced', true);
  const budget = budgetM === null ? null : Math.round(budgetM * 1e6);
  // Planning for a budget takes seconds, so it waits for typing to stop.
  const [plannedBudget, setPlannedBudget] = useState(budget);
  useEffect(() => {
    const timer = setTimeout(() => setPlannedBudget(budget), 500);
    return () => clearTimeout(timer);
  }, [budget]);

  const [prices, setPrices] = useState<PriceState>({ status: 'loading' });
  const [run, setRun] = useState<SearchRun | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [running, setRunning] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const poolRef = useRef<WorkerPool | null>(null);
  const outputRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const names = [...new Set(monsters.map(fightName))];
    const shown = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
    document.title = shown ? `${shown} · ${TITLE}` : TITLE;
  }, [monsters]);

  useEffect(() => {
    if (running) outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [running]);

  useEffect(() => {
    loadPrices()
      .then((index) => setPrices({ status: 'ready', index }))
      .catch(() => setPrices({ status: 'error', message: 'Couldn\'t load prices from the OSRS Wiki. Check your connection and reload.' }));
  }, []);

  const bank = useMemo(() => parseBank(bankText), [bankText]);
  const ownedIds = useMemo(() => {
    const removed = new Set(removedIds);
    return [...new Set([...bank.ownedIds, ...extraIds])].filter((id) => !removed.has(id));
  }, [bank, extraIds, removedIds]);

  // Items left out of setups aren't available as crafting parts either.
  const ownedQuantities = useMemo(() => {
    const quantities = new Map(bank.quantities);
    for (const id of removedIds) {
      const name = itemById(id)?.name.toLowerCase();
      if (name) quantities.delete(name);
    }
    return quantities;
  }, [bank, removedIds]);

  const families = useMemo(() => FAMILIES.filter((f) => monsters.some((m) => m.families.includes(f))), [monsters]);
  const required = useMemo(() => new Set(monsters.flatMap((m) => requiredIds(m.required))), [monsters]);
  const fights = useMemo(() => fightsOf(monsters), [monsters]);
  const blocked = useMemo(() => new Set(monsters.flatMap(blockedIds)), [monsters]);
  // No monster can use these, so the search needn't consider them.
  const excluded = useMemo(() => {
    const [first, ...rest] = monsters.map((m) => new Set(blockedIds(m)));
    return new Set(first ? [...first].filter((id) => rest.every((s) => s.has(id))) : []);
  }, [monsters]);
  const toGet = useMemo(() => (prices.status === 'ready'
    ? requiredPurchases(monsters.flatMap((m) => m.required ?? []), ownedIds, prices.index, ownedQuantities)
    : []), [prices, monsters, ownedIds, ownedQuantities]);
  // Setups are planned as if you wore the required items already; the path gets them first.
  const plannedIds = useMemo(() => [...ownedIds, ...toGet.map(([id]) => id)], [ownedIds, toGet]);
  const candidates = useMemo(() => (prices.status === 'ready'
    ? buildCandidates(plannedIds, prices.index, {
      families, excluded, ownedQuantities, includeEarned: options.includeEarned, required, blocked,
    })
    : null), [prices, plannedIds, families, excluded, ownedQuantities, options.includeEarned, required, blocked]);

  // Monster weights only affect the path, so changing them rebuilds it without a new search.
  const signature = useMemo(
    () => JSON.stringify([ownedIds, settings, monsters.map((m) => [m.key, m.families, m.onTask, m.scaling, m.required, blockedIds(m)]), candidates?.map((u) => u.key), sell]),
    [ownedIds, settings, monsters, candidates, sell],
  );

  const runBlocker = (() => {
    if (prices.status === 'loading') return 'Loading GE prices…';
    if (prices.status === 'error') return prices.message;
    if (!ownedIds.length) return 'Add your gear first.';
    if (!monsters.length) return 'Add at least one monster.';
    return null;
  })();

  const startSearch = async () => {
    if (!candidates || prices.status !== 'ready') return;
    poolRef.current?.terminate();
    const costs = candidates.map((u) => [u.itemIds[0], u.cost] as [number, number]);
    const resale = [...resaleValues(ownedIds, prices.index, candidates)];
    const owned = new Set(ownedIds);
    const ctx: SearchContext = {
      ownedIds: plannedIds,
      settings,
      monsters,
      candidates: costs,
      sales: sell ? resale.filter(([id]) => owned.has(id)).map(([id, price]) => [id, afterTax(price)]) : [],
    };
    const pool = new WorkerPool(ctx);
    poolRef.current = pool;
    setRun(null);
    setError(null);
    setProgress(null);
    setRunning(true);
    const started = Date.now();
    setStartedAt(started);
    try {
      const out = await runSearch({ monsters, ownedIds: plannedIds, workers: pool.size }, pool.run, (p) => setProgress(p));
      const { parts, stock } = ownedParts(candidates, ownedIds, prices.index, ownedQuantities, options.includeEarned);
      const finished: SearchRun = {
        out,
        monsters,
        ownedIds: plannedIds,
        required: toGet,
        candidates: costs,
        buyBack: buyBackCosts(ownedIds, prices.index),
        resale,
        parts: [...parts],
        stock: [...stock],
        signature,
        durationMs: Date.now() - started,
      };
      setRun(finished);
    } catch (e) {
      if (poolRef.current === pool) setError((e as Error).message);
    } finally {
      if (poolRef.current === pool) cancel();
    }
  };

  // Searching again waits for the render that blocks the item, so the search runs without it.
  const [searchAgain, setSearchAgain] = useState(false);
  useEffect(() => {
    if (!searchAgain) return;
    setSearchAgain(false);
    if (!runBlocker) startSearch();
  }, [searchAgain]);

  const canBlock = (m: MonsterSpec, id: number) => !requiredIds(m.required).includes(id) && !m.blocked?.includes(id);
  const block = (ids: number[], at: (m: MonsterSpec) => boolean) => {
    setMonsters(monsters.map((m) => {
      const add = at(m) ? ids.filter((id) => canBlock(m, id)) : [];
      return add.length ? { ...m, blocked: [...m.blocked ?? [], ...add] } : m;
    }));
    setSearchAgain(true);
  };
  /** Blocking at a phase blocks at its whole fight. */
  const itemActions = (id: number, key: string) => {
    const spec = monsters.find((m) => m.key === key);
    if (!spec || !canBlock(spec, id)) return [];
    const here = (m: MonsterSpec) => (spec.encounter ? m.encounter === spec.encounter : m.key === key);
    return [
      { label: `Block at ${fightLabel(spec)}`, onSelect: () => block([id], here) },
      ...(monsters.some((m) => !here(m) && canBlock(m, id)) ? [{ label: 'Block at every monster', onSelect: () => block([id], () => true) }] : []),
    ];
  };

  const cancel = () => {
    poolRef.current?.terminate();
    poolRef.current = null;
    setProgress(null);
    setRunning(false);
  };

  // Everything but the budget, so that changing the budget can reuse the search for every budget at once.
  const baseInput = useMemo((): PathInput | null => {
    if (!run) return null;
    // Weights and how phases group into fights only affect the path, so they're taken from the current setup.
    const current = new Map(monsters.map((m) => [m.key, m]));
    return {
      monsters: run.monsters.map((m) => {
        const now = current.get(m.key);
        return now ? {
          ...m, weight: now.weight, encounter: now.encounter, hp: now.hp,
        } : m;
      }),
      frontiers: run.out.frontiers,
      ownedIds: run.ownedIds,
      required: run.required,
      buyCost: new Map([...run.buyBack, ...run.candidates]),
      resale: new Map(run.resale),
      parts: new Map(run.parts),
      stock: new Map(run.stock),
      sell,
    };
  }, [run, monsters, sell]);
  const everyBudget = useRef<{ input: PathInput; steps: PathStep[] } | null>(null);
  // State as well as a ref, so the budget curve starts once it's known.
  const [everyKnown, setEveryKnown] = useState<{ input: PathInput; steps: PathStep[] } | null>(null);

  // What each budget's own plan gets, planned across workers once the path for every budget is known.
  const [curve, setCurve] = useState<{ input: PathInput; points: BudgetPoint[]; total: number; done: boolean } | null>(null);
  useEffect(() => {
    if (!everyKnown || everyKnown.input !== baseInput) return undefined;
    const input: PathInput = { ...everyKnown.input, beam: BEAM, everyBudget: everyKnown.steps };
    const budgets = curveBudgets(everyKnown.input, everyKnown.steps);
    const size = Math.min(budgets.length, poolSize());
    setCurve({
      input: everyKnown.input, points: [], total: budgets.length, done: !budgets.length,
    });
    let left = size;
    const workers = Array.from({ length: size }, (_, k) => {
      const worker = new Worker(new URL('./engine/curve-worker.ts', import.meta.url), { type: 'module' });
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        worker.terminate();
        left -= 1;
        if (!left) setCurve((c) => c && (c.input === everyKnown.input ? { ...c, done: true } : c));
      };
      worker.onmessage = (e: MessageEvent<CurveReply>) => {
        if ('point' in e.data) {
          const { point } = e.data;
          setCurve((c) => c && (c.input === everyKnown.input ? { ...c, points: [...c.points, point] } : c));
        } else finish();
      };
      // A worker that dies leaves gaps, like a budget that fails to plan.
      worker.onerror = (e) => {
        e.preventDefault();
        finish();
      };
      // Every worker gets budgets from across the range, so the curve's shape shows early.
      worker.postMessage({ input, budgets: budgets.filter((_, i) => i % size === k) } satisfies CurveRequest);
      return worker;
    });
    return () => workers.forEach((w) => w.terminate());
  }, [everyKnown, baseInput]);
  const curveNow = curve?.input === baseInput ? curve : null;

  // Once the curve is planned, a budget's plan is never worse than the best point on it within that budget.
  const floor = useMemo(() => {
    if (plannedBudget === null || !curveNow?.done) return undefined;
    return curveNow.points.reduce<BudgetPoint | undefined>((best, p) => (p.budget <= plannedBudget && p.gain > (best?.gain ?? 0) ? p : best), undefined);
  }, [plannedBudget, curveNow]);
  const pathInput = useMemo(() => baseInput && { ...baseInput, budget: plannedBudget, floor }, [baseInput, plannedBudget, floor]);

  // Built in a worker, as the wider search for a better order can take seconds. The last path stays up meanwhile.
  const [planned, setPlanned] = useState<{ input: PathInput; path: Path; refined: boolean } | null>(null);
  const [failedPath, setFailedPath] = useState<PathInput | null>(null);
  useEffect(() => {
    if (!pathInput) {
      setPlanned(null);
      return undefined;
    }
    const worker = new Worker(new URL('./engine/path-worker.ts', import.meta.url), { type: 'module' });
    const fail = (message: string) => {
      setError(message);
      setFailedPath(pathInput);
    };
    worker.onmessage = (e: MessageEvent<PathReply>) => {
      if ('error' in e.data) fail(e.data.error);
      else {
        const { path: built, refined } = e.data;
        if (built.everyBudget) {
          const known = { input: baseInput!, steps: built.everyBudget };
          everyBudget.current = known;
          setEveryKnown((prev) => (prev?.input === known.input ? prev : known));
        }
        setError(null);
        setPlanned({ input: pathInput, path: built, refined });
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      fail(`Planning the path stopped${e.message ? `: ${e.message}` : ''}. Reload the page and try again.`);
    };
    worker.onmessageerror = () => fail('Planning the path stopped. Reload the page and try again.');
    const known = everyBudget.current?.input === baseInput ? everyBudget.current.steps : undefined;
    worker.postMessage({ ...pathInput, everyBudget: known } satisfies PathInput);
    return () => worker.terminate();
  }, [pathInput, baseInput]);
  const path = pathInput ? planned?.path ?? null : null;
  const refining = !!pathInput && failedPath !== pathInput && !(planned?.input === pathInput && planned.refined);

  // The path shown keeps the budget it was planned for until the new budget's plan is ready, so it changes in one go.
  const shownBudget = planned && path ? planned.input.budget ?? null : budget;
  const updating = !!path && shownBudget !== budget && failedPath !== pathInput;
  const within = path ? stepsWithin(path, shownBudget) : 0;

  return (
    <div className="app">
      <header className="masthead">
        <h1>Road to BiS</h1>
        <p>
          Your path to best in slot, best value first: what to buy, and what to sell, for the monsters you fight. Uses the
          {' '}
          <a href="https://tools.runescape.wiki/osrs-dps/" target="_blank" rel="noreferrer">OSRS Wiki DPS calculator</a>
          {' '}
          and live GE prices.
        </p>
      </header>

      <div className="layout">
        <div className="setup">
          <BankStep
            bankText={bankText}
            onBankText={setBankText}
            bankRows={bank.rows}
            bankIds={bank.ownedIds}
            extraIds={extraIds}
            removedIds={removedIds}
            onRemovedIds={setRemovedIds}
          />
          <StatsStep settings={settings} onSettings={setSettings} rsn={rsn} onRsn={setRsn} />
          <MonstersStep monsters={monsters} onMonsters={setMonsters} />
          <BudgetStep
            budgetM={budgetM}
            onBudgetM={setBudgetM}
            options={options}
            onOptions={setOptions}
            runBlocker={runBlocker}
            running={running}
            onRun={startSearch}
            onCancel={cancel}
          />
          {candidates && !runBlocker && (
            <p className="hint">{`${plural(candidates.length, 'item')} you could get${fights.length > 1 ? `, across ${plural(fights.length, 'fight')}` : ''}.`}</p>
          )}
          {error && <p className="error">{error}</p>}
        </div>

        <main className={updating ? 'output is-updating' : 'output'} ref={outputRef}>
          {running && <ProgressPanel key={startedAt} progress={progress} startedAt={startedAt} onCancel={cancel} />}
          {run && path ? (
            <>
              <EncountersPanel
                path={path}
                missing={run.required.map(([id]) => id)}
                atBudget={shownBudget === null ? null : statesAfter(path, within)}
                actions={itemActions}
              />
              <PathView
                path={path}
                budgetM={budgetM}
                onBudgetM={setBudgetM}
                within={within}
                shownBudget={shownBudget}
                updating={updating}
                curve={curveNow}
                sell={sell}
                onSell={setSell}
                stale={!running && run.signature !== signature}
                runBlocker={runBlocker}
                onRun={startSearch}
                refining={refining}
                durationMs={run.durationMs}
                onBlock={(ids) => block(ids, () => true)}
                actions={itemActions}
                onlyFight={fights.length === 1 ? fightLabel(monsters[fights[0].phases[0]]) : undefined}
              />
            </>
          ) : !running && (
            <div className="placeholder">
              <h2>No plan yet</h2>
              <p>
                Add your gear, levels and the monsters you fight above, then select Plan my upgrades. You&apos;ll get every
                step from your gear now to best in slot, ordered by how much faster you kill per gp.
              </p>
            </div>
          )}
        </main>
      </div>

      <footer className="colophon">
        {'Build '}
        <a href={`${REPO}/commit/${__APP_COMMIT__}`} target="_blank" rel="noreferrer">{__APP_COMMIT__.slice(0, 7)}</a>
        {'. Game data from '}
        <a href={`https://github.com/weirdgloop/osrs-dps-calc/commit/${__ENGINE_COMMIT__}`} target="_blank" rel="noreferrer">
          {`osrs-dps-calc ${__ENGINE_COMMIT__.slice(0, 7)}`}
        </a>
        {' and the '}
        <a href="https://oldschool.runescape.wiki/" target="_blank" rel="noreferrer">OSRS Wiki</a>
        {` (rev ${wikiRevision.revid}), updated ${formatDay(wikiRevision.timestamp)}.`}
        {prices.status === 'ready' && prices.index.asOf > 0
          && ` GE prices as of ${formatMinute(prices.index.asOf)}.`}
      </footer>

      <a className="feedback" href={FEEDBACK_URL} target="_blank" rel="noreferrer">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
          <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        Feedback
      </a>
    </div>
  );
};
