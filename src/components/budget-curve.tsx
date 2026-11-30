import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { itemById } from '../engine/items';
import {
  type BudgetPoint, curveEnvelope, EPS, itemsGotten, sweetSpot,
} from '../engine/path';
import { equipmentImage, formatGp, formatPercent } from '../lib/format';
import { InfoTip } from './info-tip';

interface Props {
  points: BudgetPoint[];
  /** How many budgets are being planned in all. */
  total: number;
  done: boolean;
  /** In millions of gp. */
  budgetM: number | null;
  onBudgetM: (m: number) => void;
}

const HEIGHT = 214;
const PAD = {
  top: 38, right: 16, bottom: 26, left: 44,
};
/** Item sprites above each rise in the line. */
const ICON = 22;
const MAX_ICONS = 3;
const MORE_WIDTH = 20;
/** Room between neighbouring groups of sprites, so each reads as its own rise. */
const GAP = 10;

/** A budget input takes millions; rounding up keeps every bit of a point's budget. */
const toM = (gp: number) => Math.ceil(gp / 1e5) / 10;

/** Round gp amounts for a log axis: 1, 2 and 5 of each power of ten, thinned to fit. */
const gpTicks = (lo: number, hi: number, room: number) => {
  for (const steps of [[1, 2, 5], [1, 3], [1]]) {
    const ticks: number[] = [];
    for (let p = 10 ** Math.floor(Math.log10(lo)); p <= hi; p *= 10) {
      for (const s of steps) if (p * s >= lo && p * s <= hi) ticks.push(p * s);
    }
    if (ticks.length <= room) return ticks;
  }
  return [];
};

const percentTicks = (max: number) => {
  const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1].find((s) => max / s <= 5) ?? 1;
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, k) => k * step);
};

const percent = (x: number) => `${Math.round(x * 100)}%`;

/** What each point's plan has that the one before it on the curve doesn't. */
const newItems = (curve: BudgetPoint[]) => curve.map((p, i) => {
  if (i && p.gain <= curve[i - 1].gain + EPS) return [];
  const before = new Set(i ? itemsGotten(curve[i - 1].steps) : []);
  return itemsGotten(p.steps).filter((id) => !before.has(id) && itemById(id));
});

const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
};

/** How much faster each budget's own plan gets you, as you'd see by typing that budget in. */
export const BudgetCurve = ({
  points, total, done, budgetM, onBudgetM,
}: Props) => {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const curve = useMemo(() => curveEnvelope(points), [points]);
  const added = useMemo(() => newItems(curve), [curve]);
  const spot = useMemo(() => (done ? sweetSpot(curve) : null), [curve, done]);

  if (curve.length < 2) {
    return (
      <div className="budget-curve" ref={ref}>
        <p className="hint">{`Planning each budget for the chart… ${points.length} of ${total}`}</p>
      </div>
    );
  }

  const lo = curve[0].budget;
  const hi = curve.at(-1)!.budget;
  const top = Math.max(...curve.map((p) => p.gain), 1e-9);
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (gp: number) => PAD.left + (hi > lo ? (Math.log(gp / lo) / Math.log(hi / lo)) * plotW : plotW / 2);
  const yTicks = percentTicks(top);
  const yMax = Math.max(top, yTicks.at(-1)!);
  const plotY = (gain: number) => PAD.top + plotH - (gain / yMax) * plotH;

  // Sprites of what each rise adds sit above it, the biggest rises nearest their line. A group that would overlap one
  // already placed, or the line where a later rise climbs under it, moves up, and the chart grows to fit.
  const placed: { i: number; left: number; top: number; w: number; under: number }[] = [];
  curve
    .map((p, i) => ({ i, rise: p.gain - (i ? curve[i - 1].gain : 0) }))
    .filter(({ i }) => added[i].length)
    .sort((a, b) => b.rise - a.rise)
    .forEach(({ i }) => {
      const n = added[i].length;
      const w = Math.min(n, MAX_ICONS) * ICON + (n > MAX_ICONS ? MORE_WIDTH : 0);
      const left = Math.min(Math.max(x(curve[i].budget) - w / 2, 0), width - w);
      const highest = Math.max(...curve.filter((p) => x(p.budget) <= left + w).map((p) => p.gain));
      const clear = (top: number) => placed.every((o) => left + w + GAP <= o.left || o.left + o.w + GAP <= left
        || top + ICON + GAP / 2 <= o.top || o.top + ICON + GAP / 2 <= top);
      let top = plotY(highest) - ICON - 4;
      while (!clear(top)) top -= ICON + 4;
      placed.push({
        i, left, top, w, under: plotY(curve[i].gain),
      });
    });
  const lift = Math.max(0, ...placed.map((o) => -o.top));
  const padTop = PAD.top + lift;
  const height = HEIGHT + lift;
  const y = (gain: number) => plotY(gain) + lift;

  // A plan keeps its gain until a bigger budget's plan beats it.
  const line = curve.map((p, i) => (i ? `H${x(p.budget)}V${y(p.gain)}` : `M${x(p.budget)},${y(p.gain)}`)).join('');
  const area = `${line}H${x(hi)}V${y(0)}H${x(lo)}Z`;
  const budget = budgetM === null ? null : budgetM * 1e6;
  const shown = hover === null ? null : curve[hover];
  const full = curve.at(-1)!;

  /** The point nearest the pointer, along the gp axis. */
  const nearest = (clientX: number, svg: SVGSVGElement) => {
    const px = clientX - svg.getBoundingClientRect().left;
    let best = 0;
    curve.forEach((p, i) => { if (Math.abs(x(p.budget) - px) < Math.abs(x(curve[best].budget) - px)) best = i; });
    return best;
  };

  return (
    <div className="budget-curve" ref={ref}>
      <div className="budget-curve-head">
        <h3>
          Faster at each budget
          <InfoTip label="faster at each budget">
            Each point plans that budget on its own, just as typing it in as your budget would, so it can beat the first
            steps of the path below. A plan for less gp fits a bigger budget too, so the line never drops. Select a point to
            use its budget.
          </InfoTip>
        </h3>
        {!done && <span className="hint">{`Planning ${points.length} of ${total} budgets…`}</span>}
      </div>
      {spot && (
        <p className="sweet-spot">
          <span>
            {`Sweet spot: ${formatGp(spot.budget).text} gp gets you ${(spot.gain * 100).toFixed(1)}% faster, `}
            {`${percent(spot.gain / full.gain)} of the speed-up for ${percent(spot.budget / full.budget)} of the gp. `}
            Past it, each extra gp adds less.
          </span>
          <button type="button" className="quiet" onClick={() => onBudgetM(toM(spot.budget))}>Use this budget</button>
        </p>
      )}
      <div className="curve-plot">
        <svg
          width={width}
          height={height}
          aria-hidden
          onPointerMove={(e) => setHover(nearest(e.clientX, e.currentTarget))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => onBudgetM(toM(curve[nearest(e.clientX, e.currentTarget)].budget))}
        >
          {yTicks.map((t) => (
            <g key={t} className="grid">
              <line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end">{percent(t)}</text>
            </g>
          ))}
          {gpTicks(lo, hi, Math.max(2, Math.floor(plotW / 56))).map((t) => (
            <text key={t} className="axis" x={x(t)} y={height - 6} textAnchor="middle">{formatGp(t).text}</text>
          ))}
          <path className="curve-area" d={area} />
          <path className="curve-line" d={line} />
          {budget !== null && budget >= lo && budget <= hi && (
            <g className="curve-budget">
              <line x1={x(budget)} x2={x(budget)} y1={padTop} y2={padTop + plotH} />
              {/* Low down, clear of the line, and on whichever side has room. */}
              <text
                x={x(budget) + (x(budget) > PAD.left + plotW * 0.8 ? -4 : 4)}
                y={padTop + plotH - 6}
                textAnchor={x(budget) > PAD.left + plotW * 0.8 ? 'end' : 'start'}
              >
                Your budget
              </text>
            </g>
          )}
          {placed.filter((o) => o.top + ICON + 4 < o.under - 1).map(({ i, top, under }) => (
            <line key={i} className="curve-leader" x1={x(curve[i].budget)} x2={x(curve[i].budget)} y1={top + lift + ICON + 2} y2={under + lift - 3} />
          ))}
          {spot && <circle className="curve-spot" cx={x(spot.budget)} cy={y(spot.gain)} r={6} />}
          {shown && (
            <g className="curve-hover">
              <line x1={x(shown.budget)} x2={x(shown.budget)} y1={padTop} y2={padTop + plotH} />
              <circle cx={x(shown.budget)} cy={y(shown.gain)} r={4.5} />
            </g>
          )}
        </svg>
        {shown && (
          <div
            className="curve-tooltip"
            style={{ left: Math.min(Math.max(x(shown.budget), 70), width - 70), top: y(shown.gain) - 10 }}
          >
            <strong>{`${formatGp(shown.budget).text} gp`}</strong>
            <span>{`${formatPercent(shown.gain)} faster`}</span>
            {added[hover!].map((id) => <span key={id} className="curve-tooltip-item">{`+ ${itemById(id)!.name}`}</span>)}
          </div>
        )}
        {placed.map(({
          i, left, top, w,
        }) => (
          <div key={i} className="curve-items" style={{ left, top: top + lift, width: w }} aria-hidden>
            {added[i].slice(0, MAX_ICONS).map((id) => (
              <img key={id} src={equipmentImage(itemById(id)!.image)} alt="" width={ICON} height={ICON} />
            ))}
            {added[i].length > MAX_ICONS && <span>{`+${added[i].length - MAX_ICONS}`}</span>}
          </div>
        ))}
      </div>
      <details className="curve-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th scope="col">Budget</th><th scope="col">Faster</th><th scope="col">Adds</th></tr></thead>
          <tbody>
            {curve.map((p, i) => (
              <tr key={p.budget}>
                <td>{`${formatGp(p.budget).text} gp`}</td>
                <td>{formatPercent(p.gain)}</td>
                <td>{added[i].map((id) => itemById(id)!.name).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
};
