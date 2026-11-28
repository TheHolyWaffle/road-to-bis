type Style = 'stab' | 'slash' | 'magic';

export interface Skills {
  atk: number;
  def: number;
  hp: number;
}

export interface Foe {
  id: number;
  name: string;
  skills: Skills;
  weakness: {
    element: string;
    severity: number;
  } | null;
  defensive: {
    flat_armour: number;
    magic_resistance?: number;
  } & {
    [k in Style]: number;
  };
}

export interface Opts {
  label?: string;
  detailed?: boolean;
  scale?: number;
}

export interface InternalOpts extends Opts {
  noInit: boolean;
}

const DEFAULTS: Required<InternalOpts> = {
  label: 'none',
  detailed: false,
  scale: 1,
  noInit: false,
};

const LISTS = {
  melee: [1, 2],
  ranged: [3],
  magic: [] as number[],
};

const foe = (): Foe => ({
  id: 7,
  name: 'Rat',
  skills: { atk: 1, def: 2, hp: 3 },
  weakness: { element: 'fire', severity: 25 },
  defensive: {
    flat_armour: 0, stab: 10, slash: 20, magic: 30,
  },
});

const idOf = (m: Pick<Foe, 'id'>): number => m.id * 2;

export function caseAnonymousTypes(): string {
  const f = foe();
  const style: Style = 'slash';
  const weak = f.weakness ? `${f.weakness.element}:${f.weakness.severity}` : 'none';
  f.defensive[style] += 1;
  return `${LISTS.melee.includes(2)} ${LISTS.ranged.length} ${LISTS.magic.length} ${weak} ${f.defensive.slash} `
    + `${f.defensive.magic_resistance === undefined} ${idOf(f)}`;
}

const resolve = (o: Opts = {}): Required<InternalOpts> => ({ ...DEFAULTS, ...o });

const asInternal = (o: Partial<InternalOpts>): InternalOpts => ({ ...DEFAULTS, ...o, noInit: true }) as InternalOpts;

export function caseSpreads(): string {
  const a = resolve({ scale: 3 });
  const b = resolve({ detailed: true });
  const c = resolve(asInternal({ label: 'sub' }));
  const d: InternalOpts = { noInit: false, label: 'x', ...({ scale: 4 } as Opts) };
  const sub: Opts = { ...asInternal({}), label: 'spec' };
  const e = resolve(sub);
  return `${a.label} ${a.scale} ${a.detailed} ${b.label} ${b.detailed} ${c.label} ${c.noInit} ${d.label} ${d.scale} `
    + `${e.label} ${e.noInit}`;
}

const withSkills = (m: Foe, changes: Partial<Skills>): Foe => ({
  ...m,
  skills: {
    ...m.skills,
    ...changes,
  },
});

export function casePartials(): string {
  const f = foe();
  const changes: Partial<Skills> = {};
  changes.def = 9;
  const keys: (keyof Skills)[] = ['hp'];
  for (const k of keys) changes[k] = 0;
  const g = withSkills(f, changes);
  const armoured = { ...f.defensive, flat_armour: 5, magic_resistance: 2 };
  const h: Foe = { ...f, defensive: { ...f.defensive, stab: f.defensive.stab - 3 } };
  return `${g.skills.atk} ${g.skills.def} ${g.skills.hp} ${f.skills.def} ${changes.atk === undefined} `
    + `${armoured.flat_armour} ${armoured.magic_resistance} ${armoured.magic} ${h.defensive.stab} ${f.defensive.stab}`;
}

type Step = (n: number) => number;

type StepOpts = {
  twice: boolean,
};

const ONCE: StepOpts = { twice: false };

const applyStep = (st: Step, x: number, opts: StepOpts = ONCE): number => (opts.twice ? st(st(x)) : st(x));

export function caseTupleUnions(): string {
  const steps: ([Step] | [Step, StepOpts])[] = [];
  steps.push([(n) => n + 1]);
  steps.push([(n) => n * 3, { twice: true }]);
  steps.push([(n) => n - 2, { twice: false }]);
  let v = 1;
  const lengths: number[] = [];
  for (const s of steps) {
    lengths.push(s.length);
    v = applyStep(s[0], v, s.length > 1 ? s[1] : ONCE);
  }
  return `${v} ${lengths.join(',')}`;
}

class Box {
  constructor(public readonly size: number) {}

  describe(): string {
    return `box ${this.size}`;
  }
}

type Pair = [number, number];

const show = (value: number | string | Box | Pair): string => {
  if (typeof value === 'number') return Number.isInteger(value) ? `int ${value}` : `num ${value}`;
  if (typeof value === 'string') return `str ${value.length}`;
  if (typeof value === 'object' && 'size' in value) return value.describe();
  return `${value[0]}/${value[1]}`;
};

const ident = <T extends number | Box>(x: T): T => x;

export function caseShapeUnions(): string {
  const vals: (number | string | Box | Pair)[] = [2, 2.5, 'abc', new Box(4), [1, 3]];
  const same = (a: number | string, b: number | string): boolean => a === b;
  return `${vals.map(show).join(';')} ${same(1, 1)} ${same('a', 'a')} ${same(1, 'a')} ${ident(new Box(1)).size}`;
}

export function caseNever(): string {
  const on = false;
  const names = [...(on ? ['a'] : []), 'b'];
  return names.join(',');
}

const makePoint = (): { x: number; y: number } => ({ x: 1, y: 2 });

export function caseStructuralReuse(): string {
  const p: { x: number; y: number } = makePoint();
  const moved = { ...p, y: 5 };
  return `${p.x + p.y} ${moved.y}`;
}
