const IDS: number[] = [3, 1, 2, -0, 7.5];
const MORE: number[] = [...IDS, 9, NaN];

export function caseIncludes(): string {
  const xs: number[] = [1, 2, NaN, -0];
  return [xs.includes(NaN), xs.includes(0), xs.includes(-0), xs.includes(3), IDS.includes(0), MORE.includes(NaN),
    xs.indexOf(NaN), xs.indexOf(0), MORE.indexOf(9)].join(',');
}

export function caseHoles(): string {
  const xs: number[] = new Array(3);
  xs[1] = 5;
  const ys: (number | undefined)[] = [1, undefined, 3];
  return [xs.length, xs[0] === undefined, xs[1], xs[7] === undefined, xs.includes(undefined as unknown as number),
    ys.includes(undefined), ys.indexOf(undefined), ys[1] === undefined, ys.join('-')].join(',');
}

export function caseNegativeZero(): string {
  const xs: number[] = [-0, 0];
  return [1 / xs[0], 1 / xs[1], xs.map((x) => -x).map((x) => 1 / x).join(';')].join(',');
}

export function caseMutation(): string {
  const xs: number[] = [];
  for (let i = 0; i < 10; i++) xs.push(i * 1.5);
  xs.sort((a, b) => b - a);
  const big = xs.filter((x) => x > 5);
  const sl = xs.slice(1, 3);
  sl[0] = 100;
  const cat = [...big, ...sl, 4];
  return `${xs.join(',')}|${big.join(',')}|${sl.join(',')}|${cat.join(',')}|${xs.length}`;
}

export function caseLiveLength(): string {
  const xs: number[] = [1, 2];
  const seen: number[] = [];
  for (const x of xs) {
    seen.push(x);
    if (xs.length < 5) xs.push(x + 10);
  }
  return `${seen.join(',')} ${xs.length}`;
}

export function caseReduce(): string {
  const xs: number[] = [1.5, 2.25, NaN, 4];
  const mapped = xs.map((x, i) => x * i);
  return [xs.reduce((a, b) => a + b, 0), mapped.join(','), xs.filter((x) => !Number.isNaN(x)).reduce((a, b) => a + b)].join(' ');
}

export function caseMapMaybeUndefined(): string {
  const xs: number[] = [1, 2, 3];
  const opt = xs.map((x) => (x > 2 ? undefined : x * 2));
  const block = xs.map((x) => {
    if (x === 2) return -0;
    return x / 2;
  });
  return [opt.join(';'), opt.includes(undefined), 1 / block[1]].join(',');
}
