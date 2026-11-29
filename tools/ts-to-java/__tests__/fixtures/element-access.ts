export interface Stats {
  atk: number;
  def: number;
  name?: string;
}

export interface NamedStats extends Stats {
  label: string;
}

export enum Slot {
  HEAD = 0,
  BODY = 1,
}

type NumKey = 'atk' | 'def';

const statKeys: NumKey[] = ['atk', 'def'];

const counter: number[] = [0];
const next = (): number => {
  counter[0] += 1;
  return counter[0] - 1;
};

export function caseComputedRead(): string {
  const s: Stats = { atk: 3, def: 4 };
  const k: keyof Stats = 'def';
  const named: keyof Stats = 'name';
  return `${s[k]} ${statKeys.map((key) => s[key]).join(',')} ${s[named] === undefined}`;
}

export function caseComputedWrite(): string {
  const s: Stats = { atk: 3, def: 4 };
  for (const k of statKeys) {
    s[k] = s[k] * 10;
  }
  const k: 'atk' | 'def' = 'atk';
  s[k] += 5;
  s[k]++;
  ++s[k];
  return `${s.atk} ${s.def}`;
}

export function caseInheritedKeys(): string {
  const s: NamedStats = { atk: 1, def: 2, label: 'x' };
  const keys: (keyof NamedStats)[] = ['label', 'atk'];
  const out: string[] = [];
  for (const k of keys) out.push(`${s[k]}`);
  const k2: NumKey = 'atk';
  s[k2] = 9;
  return `${out.join(',')} ${s.atk}`;
}

export function caseComputedPropertyName(): string {
  const base: Stats = { atk: 1, def: 2 };
  const k: keyof Stats = 'def';
  const copy: Stats = { ...base, [k]: 7 };
  const partial: Partial<Stats> = { [k]: 5 };
  return `${base.def} ${copy.def} ${copy.atk} ${partial.def}`;
}

export function caseRecords(): string {
  const byName: Record<string, number> = { a: 1, 'b c': 2 };
  const indexed: { [k: string]: number } = { x: 10 };
  const name = 'b c';
  byName[name] = byName[name] + 1;
  indexed['y'] = 0;
  indexed.y += 3;
  const missing = indexed.z || -1;
  return `${byName.a} ${byName[name]} ${indexed.x + indexed.y} ${missing}`;
}

export function caseNumberKeys(): string {
  const scaling: { [size: number]: string } = { 1: 'one', 2: 'two' };
  const zero: { [n: number]: number } = {};
  zero[-0] = 5;
  const size = 1.0;
  return `${scaling[size]} ${scaling[2]} ${scaling[3] === undefined} ${zero[0]}`;
}

export function caseMappedTypes(): string {
  const cache: { [k in 'a' | 'b']?: number } = {};
  cache.a = 1;
  const key: 'a' | 'b' = 'b';
  const before = cache[key] === undefined;
  cache[key] = 2;
  const bySlot: { [k in Slot]: string } = { [Slot.HEAD]: 'helm', [Slot.BODY]: 'plate' };
  return `${before} ${cache.a} ${cache[key]} ${bySlot[Slot.BODY]}`;
}

export function caseTuples(): string {
  const t: [number, number] = [5, 2];
  if (t[0] > t[1]) t[1] = t[0];
  t[0] += 1;
  let a = 1;
  let b = 2;
  [a, b] = [b, a];
  const pair = (): [number, string] => [7, 'seven'];
  let n = 0;
  let s = '';
  [n, s] = pair();
  return `${t[0]} ${t[1]} ${a} ${b} ${n} ${s}`;
}

export function caseDestructuringAssignment(): string {
  let x = 0;
  let y = 0;
  let z = 0;
  const nested: [number, [number, number]] = [1, [2, 3]];
  [x, [y, z]] = nested;
  let first = 0;
  const list = [4, 5, 6];
  [, first] = list;
  const s: Stats = { atk: 8, def: 9 };
  let atk = 0;
  let d = 0;
  ({ atk, def: d } = s);
  const holder: Stats = { atk: 0, def: 0 };
  [holder.atk, holder.def] = [11, 12];
  let withDefault = 0;
  [withDefault = 42] = [] as number[];
  return `${x} ${y} ${z} ${first} ${atk} ${d} ${holder.atk} ${holder.def} ${withDefault}`;
}

export function caseImpureIndex(): string {
  counter[0] = 0;
  const arr = [10, 20, 30];
  arr[next()] += 5;
  arr[next()]++;
  const grid = [new Float64Array(2), new Float64Array(2)];
  grid[next() - 1][1] += 0.5;
  return `${arr.join(',')} ${grid[1][1]} ${counter[0]}`;
}

const sumPair = ([a, b]: [number, number]): number => a + b;

const describe = ({ atk, def = 0 }: Stats, scale: number): string => `${atk * scale}/${def * scale}`;

const second = ([, max]: [number, number]): number => max;

export function caseDestructuredParameters(): string {
  const s: Stats = { atk: 2, def: 3 };
  const fns = [(p: Stats): string => describe(p, 2)];
  return `${sumPair([1, 2])} ${describe(s, 10)} ${second([4, 9])} ${fns[0](s)}`;
}

export function caseFloat64Array(): string {
  const a = new Float64Array(4.7);
  a[0] = 1.5;
  a[3] = 2;
  a[4] = 99;
  a[-1] = 99;
  a[1.5] = 99;
  a[1] += 3;
  const outOfRange = a[10] + 1;
  return `${a.length} ${a[0]} ${a[1]} ${a[3]} ${outOfRange}`;
}

export function caseSubarray(): string {
  const w = 3;
  const root = new Float64Array(2 * w);
  const rows = [0, 1].map((i) => root.subarray(w * i, w * (i + 1)));
  rows[1][2] = 7;
  rows[0][0] = 1;
  rows[0][5] = 99;
  const tail = root.subarray(-2);
  const empty = root.subarray(4, 1);
  const mid = root.subarray(1, -1);
  mid[0] = 4;
  const vals: number[] = [];
  for (const v of root) vals.push(v);
  return `${vals.join(',')} ${tail.length} ${tail[1]} ${empty.length} ${mid.length} ${rows[0][1]}`;
}

export function caseTypedArrayIteration(): string {
  const a = new Float64Array(3);
  a[0] = 0.25;
  a[2] = 1;
  const parts: string[] = [];
  for (const [i, v] of a.entries()) {
    if (v === 0) continue;
    parts.push(`${i}:${v}`);
  }
  let keySum = 0;
  for (const i of a.keys()) keySum += i;
  return `${parts.join(',')} ${keySum}`;
}

export function caseElementOperators(): string {
  const flags = [5, 3];
  flags[0] |= 2;
  flags[1] **= 2;
  const words: Record<string, string> = { a: 'x' };
  words['a'] += 1;
  words.b = 'y';
  const t = new Float64Array(1);
  t[0] -= 1 - 3;
  const pre = ++flags[1];
  return `${flags.join(',')} ${words.a} ${words.b} ${t[0]} ${pre}`;
}

export function caseTypedArraySkipsZeros(): string {
  const root = new Float64Array(20_000);
  const row = root.subarray(3, 19_000);
  const weights = [2, 3];
  row[0] = 1;
  row[5] = -0;
  row[4095] = NaN;
  row[9000] = 0.5;
  row[18_996] = 4;
  const parts: string[] = [];
  for (const [i, v] of row.entries()) {
    const w = i > 9000 ? weights[1] : weights[0];
    if (v === 0) continue;
    if (i === 0) row[12_000] = 3;
    parts.push(`${i}:${v * w}`);
  }
  let visited = 0;
  for (const v of row) {
    visited++;
    if (v === 0) continue;
  }
  let nonZero = 0;
  for (const v of root.subarray(19_000)) {
    if (0 === v) {
      continue;
    }
    nonZero++;
  }
  return `${parts.join(',')} ${visited} ${nonZero}`;
}

export function caseOverlappingViews(): string {
  const root = new Float64Array(200_000);
  const a = root.subarray(10, 30);
  const b = root.subarray(20, 100_000);
  const c = root.subarray(5, 25);
  b[2] = 1;
  a[5] = 2;
  a[15] = 3;
  c[1] = 4;
  root[50_000] = 5;
  b[99_000] = 6;
  root.subarray(0, 0)[0] = 7;
  const reads = [root[22], c[17], b[0], root[15], root[6], c[0], b[49_980], root[99_020], a[15]];
  let sum = 0;
  let count = 0;
  for (const v of root) {
    if (v === 0) continue;
    sum += v;
    count++;
  }
  return `${reads.join(',')} ${sum} ${count} ${b.length}`;
}

export function caseArrayForOfIsLive(): string {
  let xs = [1, 2, 3];
  const seen: number[] = [];
  for (const x of xs) {
    seen.push(x);
    if (x === 1) xs.push(4);
    if (x === 2) xs = [9, 9];
  }
  const pairs: [string, number][] = [['a', 1]];
  for (const [k, v] of pairs) {
    if (v < 3) pairs.push([`${k}${v}`, v + 1]);
  }
  for (const x of [5, 6].map((n) => n * 2)) seen.push(x);
  return `${seen.join(',')} ${xs.join(',')} ${pairs.map(([k]) => k).join(',')}`;
}

export function caseTypedArrayAdd(): string {
  const a = new Float64Array(3);
  const rows = [a.subarray(0, 2), a.subarray(1)];
  const w = [0.25, 0.5];
  a[0] += 1.5;
  a[1] -= w[1] - 2;
  a[2]++;
  --a[2];
  rows[1][1] += w[0] * 2;
  const used = (a[0] += 0.5) + ++a[1];
  a[2]++;
  const out = a[5] += 1;
  const neg = new Float64Array(1);
  neg[0] = -0;
  neg[0] += 0;
  neg[0] -= 0;
  return `${a[0]},${a[1]},${a[2]} ${used} ${out} ${1 / neg[0]} ${rows[0][1]}`;
}

const promotedSums = (keys: number[], stopAt: number): string => {
  const rows = [0, 1].map(() => new Float64Array(4));
  const flat = new Float64Array(3);
  rows.forEach((r) => {
    r[0] = 0.1;
  });
  for (let j = 0; j < rows.length; j++) {
    for (const k of keys) {
      if (k === stopAt) break;
      rows[j][k] += 0.1 * (j + 1);
      rows[j][k + 1] -= 0.3;
      flat[k]++;
      --flat[k + 1];
    }
  }
  const out: number[] = [];
  for (let i = 0; i < 4; i++) {
    out.push(rows[0][i]);
    out.push(rows[1][i]);
    if (i < flat.length) out.push(flat[i]);
  }
  for (const k of keys) {
    if (k === stopAt) return `${out.join(',')} ${flat[0]}`;
    flat[k] += 0.7;
  }
  return `${out.join(',')} ${flat[0]} ${flat[1]} ${flat[2]}`;
};

const unshared = (keys: number[]): string => {
  const rows = [0].map(() => new Float64Array(3));
  const totals = new Float64Array(3);
  for (const k of keys) {
    if (k === 9) break;
    rows[0][k] += 0.1;
    rows[0][k + 1] += 0.2;
    totals[k] += 1 / 3;
  }
  for (let i = 0; i < 2; i++) {
    for (const k of keys) totals[k] -= 0.05 * i;
  }
  return `${rows[0][0]},${rows[0][1]},${rows[0][2]} ${totals[0]},${totals[1]},${totals[2]}`;
};

export function casePromotedTypedArraySums(): string {
  const grid = [new Float64Array(2)];
  for (const k of [0, 0, 1]) {
    grid[0][k] += grid[0][0] + 1;
  }
  return [
    promotedSums([0, 0, 1, 1, 0, 2, 2, 2], 9),
    promotedSums([1, NaN, NaN, 1.5, -1, 7, 1, -0, 0], 9),
    promotedSums([2, 2, 0, 3, 3], 3),
    unshared([0, 0, 1, 1, 0, 1, 1, 9, 2]),
    `${grid[0][0]},${grid[0][1]}`,
  ].join(' | ');
}
