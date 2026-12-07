import { useEffect, useRef, useState } from 'react';
import type { Phase, Progress } from '../engine/search';

interface Props {
  progress: Progress | null;
  startedAt: number;
  onCancel: () => void;
}

/** Each phase's share of the progress bar, as measured on the sample bank. */
const STEPS: [Phase, string, share: number][] = [
  ['curves', 'Find the best setup at every price, for each monster and style', 0.38],
  ['joint', 'Find the gear that helps most across all your monsters at once', 0.27],
  ['cross', 'Check what each setup\'s items do at your other monsters', 0.32],
  ['report', 'Work out each setup\'s DPS over whole kills', 0.03],
];

/** Whole seconds, e.g. "48s" or "2m 5s". */
const formatElapsed = (seconds: number) => {
  const s = Math.round(seconds);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const TICK_MS = 250;
/** How far the shown time left moves toward the latest estimate each tick, so it eases rather than jumps. */
const EASING = 0.08;

export const ProgressPanel = ({ progress, startedAt, onCancel }: Props) => {
  const activeIndex = STEPS.findIndex(([phase]) => phase === progress?.phase);
  const start = STEPS.slice(0, Math.max(0, activeIndex)).reduce((sum, [, , share]) => sum + share, 0);
  const size = progress ? STEPS[activeIndex][2] : 0;
  // Estimates can dip as tasks turn out slower than expected, but the bar shouldn't go backwards.
  const peak = useRef(0);
  peak.current = Math.max(peak.current, progress ? start + size * progress.fraction : 0);
  const fraction = peak.current;

  const [now, setNow] = useState(Date.now());
  const [remaining, setRemaining] = useState<number | null>(null);
  const latest = useRef(fraction);
  latest.current = fraction;
  // The shown time left counts down by itself and eases toward the estimate from progress so far.
  useEffect(() => {
    let shown: number | null = null;
    let last = Date.now();
    const id = setInterval(() => {
      const t = Date.now();
      const elapsed = (t - startedAt) / 1000;
      const f = latest.current;
      const estimate = f > 0.04 && elapsed > 2 ? (elapsed * (1 - f)) / f : null;
      if (estimate === null || shown === null) shown = estimate;
      else {
        shown = Math.max(0, shown - (t - last) / 1000);
        shown += (estimate - shown) * EASING;
      }
      last = t;
      setNow(t);
      setRemaining(shown);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [startedAt]);
  const elapsed = (now - startedAt) / 1000;

  return (
    <section className="search-progress" aria-label="Search progress">
      <div className="search-progress-head">
        <span className="search-progress-percent">{`${Math.floor(fraction * 100)}%`}</span>
        <span className="search-progress-time">
          {`${formatElapsed(elapsed)} elapsed`}
          {remaining !== null && (remaining < 1 ? ', almost done' : `, about ${formatElapsed(remaining)} left`)}
        </span>
        <button type="button" className="quiet" onClick={onCancel}>Stop search</button>
      </div>
      <div
        className="progress-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(fraction * 100)}
      >
        <div style={{ width: `${fraction * 100}%` }} />
      </div>
      <ol className="search-steps">
        {STEPS.map(([phase, label], i) => {
          const state = i < activeIndex ? 'done' : i === activeIndex ? 'active' : 'pending';
          return (
            <li key={phase} className={`is-${state}`} aria-current={state === 'active' ? 'step' : undefined}>
              <span>{label}</span>
              {state === 'active' && progress && <small>{`${progress.done} of ${progress.total}`}</small>}
            </li>
          );
        })}
      </ol>
      <p className="hint" aria-live="polite">
        {`${(progress?.calcs ?? 0).toLocaleString('en-GB')} DPS calculations so far.`}
      </p>
    </section>
  );
};
