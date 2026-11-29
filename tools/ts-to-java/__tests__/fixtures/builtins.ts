import dot from './img/dot.png';

interface Offence {
  stab: number;
  slash: number;
  crush: number;
  bonus?: number;
}

interface Icon {
  name: string;
  image: FixturePicture;
}

const ICON: Icon = { name: 'dot', image: dot };

const highest = (s: Offence): keyof Offence => (Object.keys(s) as (keyof Offence)[])
  .reduce((best, k) => ((s[k] ?? 0) > (s[best] ?? 0) ? k : best));

export function caseObjectKeys(): string {
  const declared: Offence = { stab: 1, slash: 2, crush: 3 };
  const literal: Offence = { crush: 5, slash: 5, stab: 5 };
  const spread: Offence = { ...literal, bonus: 1 };
  const record: Record<string, number> = { b: 1, 10: 2, a: 3, 2: 4, '-1': 5, '01': 6 };
  const byNumber: { [k: number]: string } = {};
  byNumber[7] = 'x';
  byNumber[-1] = 'y';
  byNumber[1.5] = 'z';
  byNumber[0] = 'w';
  const values = Object.values(declared).map((v: number) => v * 2);
  const entries = Object.entries(record).map(([k, v]) => `${k}=${v}`);
  return `${Object.keys(declared).join(',')} ${Object.keys(literal).join(',')} ${Object.keys(spread).join(',')} `
    + `${highest(literal)} ${highest(declared)} ${Object.keys(record).join(',')} ${Object.keys(byNumber).join(',')} `
    + `${values.join(',')} ${entries.join(',')} ${ICON.name} ${typeof ICON.image}`;
}

const ALIASES = {
  12: [1, 2],
  3: [4],
};

export function caseNumberKeyedLiteral(): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(ALIASES)) out.push(`${parseInt(k) + 1}:${v.length}`);
  return out.join(' ');
}

export function caseNumbers(): string {
  const xs = [1.005, 2.5, -2.5, -0.0001, 1e21, 0.000001, 123.456, -0, 1.45, 8.345];
  const fixed = xs.map((x) => `${x.toFixed(2)}/${x.toFixed(0)}`);
  const finite = [1, Infinity, NaN, -Infinity].map((x) => Number.isFinite(x));
  const ints = ['42', '  -7px', '0x1F', 'abc', '3.9', '-0', '\t12'].map((s) => parseInt(s));
  return `${fixed.join(' ')} ${finite.join(',')} ${ints.join(',')} ${parseInt('ff', 16)} ${parseInt('12', 3)}`;
}

export function caseArrays(): string {
  const filled = Array(3).fill('a');
  const holes = new Array<number>(2);
  const partial = [1, 2, 3, 4].fill(0, 1, -1);
  const nested: number[][] = [[1, 2], [3], []];
  const flat = nested.flat();
  const sorted = [3, 1, 10, 2].sort((a, b) => a - b);
  const byString = [3, 1, 10, 2].sort();
  const indexed: string[] = [];
  ['x', 'y'].forEach((v, i) => indexed.push(`${v}${i}`));
  const m = new Map<string, number>();
  m.set('one', 1);
  m.set('two', 2);
  const vals = [...m.values()];
  const keys = [...m.keys()];
  return `${filled.join('')} ${holes.length} ${holes[0] === undefined} ${partial.join(',')} ${flat.join(',')} `
    + `${sorted.join(',')} ${byString.join(',')} ${indexed.join(',')} ${vals.join(',')} ${keys.join(',')}`;
}

export function caseSplit(): string {
  const parts = [
    'Fire Strike'.split(/ /),
    'a,b,,c,'.split(','),
    ''.split(','),
    ''.split(''),
    'abc'.split(''),
    'a1b22c'.split(/\d+/),
    'a1b2c'.split(/(\d)/),
    'x.y'.split('.'),
  ];
  return parts.map((p) => `[${p.join('|')}]`).join(' ');
}

const capFor = (big: boolean): number => {
  let cap;
  if (big) {
    cap = 110;
  } else {
    cap = 100;
  }
  return Math.min(cap, 105);
};

export function caseEvolvingLocals(): string {
  const evens = [];
  for (let i = 0; i < 6; i += 2) evens.push(i * 1.5);
  const sum = evens.reduce((a, b) => a + b, 0);
  return `${capFor(true)} ${capFor(false)} ${sum}`;
}

interface Hist {
  label: string | number;
  [k: string]: string | number;
}

const histogram = (n: number): (Hist & { label: string, value: number })[] => {
  const ret: { label: string, value: number }[] = [];
  for (let i = 0; i < n; i++) ret.push({ label: i.toString(), value: i / 2 });
  return ret;
};

const checked = (n: number): number => {
  if (n < 0) throw Error(`negative ${n}`);
  if (Number.isNaN(n)) throw new Error('nan');
  return n;
};

const warnings = (flag: string | undefined, bonus?: { str: number }): number => {
  if (flag) console.warn('flag set', { flag, extra: 1 });
  return bonus?.str || 0;
};

export function caseMisc(): string {
  const h = histogram(3);
  return `${h.map((x) => `${x.label}:${x.value}`).join(',')} ${checked(4)} ${warnings(process.env.TS_TO_JAVA_UNSET_FLAG)} `
    + `${warnings(undefined, { str: 3 })}`;
}

export function caseNumberKeyedEntries(): string {
  const byId: Record<number, string> = {};
  for (const id of [30, 4, 1000, 7]) byId[id] = `i${id}`;
  const entries = Object.entries(byId).map(([k, v]) => `${k}=${v}`);
  return `${entries.join(',')} ${Object.values(byId).join(',')} ${byId[1000]}`;
}

export function caseIntegerStrings(): string {
  return [2 ** 53 - 1, 2 ** 53, 2 ** 60, -(2 ** 52), 1e20, 1e21, -5, 0.5].map((x) => `${x}`).join(' ');
}

/** Far bigger than the fixtures' JVM heap: only the pages written to take memory, as with an engine's zeroed pages. */
export function caseSparseFloat64Array(): string {
  const a = new Float64Array(400_000_000);
  const view = a.subarray(399_999_000);
  view[999] = 2.5;
  a[5] += 1;
  view[0] = -0;
  return `${a[399_999_999]} ${a[5]} ${a[6]} ${1 / view[0]} ${view.length}`;
}

export function caseEntriesLoopSnapshot(): string {
  const byId: Record<number, number> = { 9: 1, 2: 2 };
  const out: string[] = [];
  // Each loop reads the entries as they were when it started, while it changes the record.
  for (let round = 0; round < 3; round++) {
    for (const [k, v] of Object.entries(byId)) {
      out.push(`${k}=${v}`);
      byId[Number(k)] = v * 10;
      byId[round] = round;
    }
    for (const k of Object.keys(byId)) out.push(k);
    out.push(`${parseInt('  -0012abc')} ${parseInt('9007199254740993')} ${parseInt('ff', 16)} ${1 / parseInt('-0')}`);
  }
  return out.join(' ');
}

export function caseBigInts(): string {
  const out: string[] = [];
  let acc = 0n;
  // Packs past 64 bits, so values move from the long form to the big one and back.
  for (const d of [255, 1, 0, 200, 7, 99, 3, 128, 64]) {
    acc <<= 8n;
    acc |= BigInt(d);
    acc = acc << 1n;
    out.push(`${acc}`);
  }
  const seen = new Map<bigint, number>();
  const a = (acc >> 40n) - 5n;
  const b = (acc >> 40n) - 5n;
  seen.set(a, 1);
  seen.set(b, (seen.get(b) ?? 0) + 1);
  const big = 9223372036854775807n;
  out.push(`${seen.size}:${seen.get(a)} ${a === b} ${big + 1n} ${(big + 1n) - 1n === big} ${-big - 1n} ${big * 3n} ${(big * 3n) & 255n} ${-(-big - 1n)}`);
  out.push(`${typeof acc} ${(acc ^ (acc >> 3n)) >> 60n} ${Number(acc >> 50n)}`);
  return out.join(' ');
}

const readsOnly = (names: string | string[]): boolean => (Array.isArray(names) ? (names as string[]).some((n) => n === 'b') : names === 'b');
const hasB = (names: string[]): boolean => names.includes('b');
const appends = (names: string[]): number => {
  names.push('x');
  return names.length;
};

class Checker {
  has(names: string[]): boolean {
    return names.includes('a');
  }
}

class MutatingChecker extends Checker {
  has(names: string[]): boolean {
    names.push('a');
    return true;
  }
}

export function caseSharedArrayLiterals(): string {
  const out: string[] = [];
  for (let i = 0; i < 2; i++) {
    // The callees that push must each get a fresh array, every time.
    out.push(`${readsOnly(['a', 'b'])} ${appends(['a'])} ${new Checker().has(['b'])} ${new MutatingChecker().has(['b'])}`);
    out.push(`${['p', 'q'].includes('q')} ${[1, 2, 3].map((x) => x * 2).join('/')} ${hasB(['a', 'b'])}`);
  }
  return out.join(' ');
}

export function caseMapSemantics(): string {
  const out: string[] = [];
  for (const n of [3, 12]) {
    const m = new Map<number, string>();
    for (let i = 0; i < n; i++) m.set(i % 2 ? i : -i, `v${i}`);
    m.delete(1);
    m.delete(0);
    m.set(0, 'zero');
    m.set(2, 'two');
    const seen: string[] = [];
    // Iteration is live: it sees what's added while it runs and skips what's deleted before it gets there.
    for (const [k, v] of m.entries()) {
      seen.push(`${k}=${v}`);
      if (k === -2) m.set(100, 'late');
      if (k === 0) m.delete(-4);
    }
    out.push(`${m.size} ${m.get(-0)} ${m.has(1)} ${m.has(-4)} ${seen.join(',')} ${[...m.keys()].join('/')}`);
  }
  return out.join(' | ');
}

export function caseNumberMap(): string {
  const m = new Map<number, number>();
  m.set(-0, 1);
  m.set(0, (m.get(0) || 0) + 1);
  m.set(NaN, 3);
  m.set(NaN, (m.get(NaN) ?? 10) + 1);
  m.set(5, 0);
  const falsy = m.get(5) || 7;
  const nullish = m.get(5) ?? 7;
  const missing = (m.get(6) || 8) + (m.get(6) ?? 9);
  m.delete(0);
  m.set(0, 4);
  for (let i = 10; i < 50; i++) m.set(i, i * 0.5);
  for (let i = 10; i < 48; i++) m.delete(i);
  const seen: string[] = [];
  for (const [k, v] of m.entries()) {
    seen.push(`${k}=${v}`);
    if (k === 5) m.set(100, 1);
  }
  const keys: number[] = [];
  for (const k of m.keys()) keys.push(k);
  return `${seen.join(',')} ${keys.join(',')} ${m.size} ${m.has(-0)} ${m.has(7)} ${falsy} ${nullish} ${missing} ${m.get(1.5) === undefined}`;
}
