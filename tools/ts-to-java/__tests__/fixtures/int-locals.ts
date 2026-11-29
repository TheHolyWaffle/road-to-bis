const half = (x: number): number => x / 2;

export function caseIntLoopCounters(): string {
  const xs = [10, 20, 30, 40];
  const out: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    out.push(...[i / 2, i % 3, -i, half(i), xs[i + 1] ?? -8, xs[i - 1] ?? -7]);
    if (i === 2 && i < 2.5) out.push(i * 1e9 * 3);
  }
  for (let i = xs.length - 1; i >= 0; i -= 2) out.push(xs[i] - i);
  for (let i = 3; i > -2; i--) out.push(1 / i);
  for (let j = 0; j <= 4 && out.length < 100; j += 3) {
    for (let k = j; k < j + 2; k++) out.push(j * 10 + k);
  }
  let captured = 0;
  for (let i = 0; i < 2; i++) [5].forEach((x) => { captured += x * i; });
  const words = ['ab', 'c'];
  let chars = '';
  for (let w = 0; w < words.length; w++) {
    for (let c = 0; c < words[w].length; c++) chars += `${words[w].length - c}${c}`;
  }
  return `${out.join(',')} ${captured} ${chars}`;
}

export function caseTypedArrayIntIndexes(): string {
  const a = new Float64Array(5);
  a[1] = 2;
  a[4] = 0.5;
  const parts: string[] = [];
  for (const [i, v] of a.entries()) {
    if (v === 0) continue;
    a[i - 1] += v / 2;
    parts.push(`${i}:${v}:${i / 4}:${i + 1 < a.length ? a[i + 1] : 'end'}`);
  }
  let keys = 0;
  for (const k of a.keys()) keys += k * 0.5;
  return `${parts.join(',')} ${keys} ${a[0]},${a[3]}`;
}
