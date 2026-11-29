type Delay = [number, number];
type Labelled = [string, number];
type Partial2 = [string] | [string, number];
type MaybeNum = [string, number | undefined];
type Triple = [number, string, number];

const delays = (x: number): Delay[] => (x > 1 ? [[0.25, x - 1], [0.75, x]] : [[1, x]]);

const total = (ds: Delay[]): number => {
  let sum = 0;
  for (const [p, d] of ds) sum += p * d;
  return sum;
};

export function caseNumberTuples(): string {
  const ds = delays(4);
  const first = ds[0];
  first[1] = -0;
  const t: Triple = [NaN, 'mid', 2];
  t[2] += 1;
  const [a, , c] = t;
  const parts: Partial2[] = [['x'], ['y', 3]];
  const lens = parts.map((p) => `${p.length}:${p[1] === undefined ? 'u' : p[1]}`);
  const maybe: MaybeNum = ['m', undefined];
  const maybe2: MaybeNum = ['n', 5];
  return [total(ds), 1 / first[1], ds.length, Number.isNaN(a), c, lens.join(','), maybe[1] === undefined, maybe2[1],
    first[0] === 0.25, first.length].join(' ');
}

export function caseRuntimeTuples(): string {
  const rec: Record<string, number> = { b: 2, a: 1.5 };
  const fromRecord: Labelled[] = Object.entries(rec);
  let keys = '';
  for (const [k, v] of Object.entries(rec)) keys += `${k}=${v * 2};`;
  const sums = fromRecord.map(([, v], i) => v + i);
  return `${fromRecord.map(([k, v]) => `${k}${v + 1}`).join(',')} ${keys} ${sums.join(',')}`;
}
