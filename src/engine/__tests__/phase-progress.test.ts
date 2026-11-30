import { describe, expect, it } from 'vitest';
import { phaseFraction, type TaskProgress } from '../phase-progress';

const waiting = (weight = 1): TaskProgress => ({
  weight, start: null, fraction: 0, ms: null,
});
const running = (start: number, fraction: number, weight = 1): TaskProgress => ({
  weight, start, fraction, ms: null,
});
const finished = (start: number, ms: number, weight = 1): TaskProgress => ({
  weight, start, fraction: 1, ms,
});

describe('phaseFraction', () => {
  it('is done once every task is', () => {
    expect(phaseFraction([finished(0, 10)], 2, 0, 10)).toBe(1);
    expect(phaseFraction([], 2, 0, 0)).toBe(1);
  });

  it('counts finished work until any task has a run time', () => {
    expect(phaseFraction([running(0, 0.05), waiting(), waiting(2), waiting()], 2, 0, 1)).toBeCloseTo(0.05 / 5);
  });

  it('expects a lone slow task to hold up the phase, however much else is done', () => {
    // Three of four tasks took 1s; the fourth is a tenth done after 1s, so it has 9s to go.
    const tasks = [finished(0, 1000), finished(0, 1000), finished(0, 1000), running(0, 0.1)];
    expect(phaseFraction(tasks, 4, 0, 1000)).toBeCloseTo(0.1);
  });

  it('spreads waiting tasks over the workers, sized by weight', () => {
    // 1s per unit of weight from the finished task. In queue order the two workers take 1s each, then 2s more on one.
    const tasks = [finished(0, 1000), waiting(), waiting(), waiting(2)];
    expect(phaseFraction(tasks, 2, 0, 1000)).toBeCloseTo(1000 / 4000);
  });
});
