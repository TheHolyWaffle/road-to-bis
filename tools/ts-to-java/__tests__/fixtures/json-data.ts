import foes from './data/foes.json';
import settingsJson from './data/settings.json';
import gearJson from './data/gear.json';
import labelsJson from './data/labels.json';

interface Settings {
  alpha: { x: number; y?: number; label: string };
  zeta: number;
  list: number[];
  ids: { [id: number]: string };
  note?: string;
}

export interface FoeStats {
  stats: { atk: number; def: number; spd?: number };
}

const settings = settingsJson as Settings;

const statsOf = (f: typeof foes[number]): FoeStats => ({ stats: f.stats });

const NAMES = ['stab', 'slash', 'crush', 'magic', 'ranged'] as const;

type Boost = { atk?: number; def?: number };

const BOOSTS: { [k: string]: (lvl: number) => Boost } = {
  low: (lvl) => {
    let atk; let def;
    if (lvl > 50) atk = lvl / 10;
    if (lvl > 90) def = lvl / 5;
    return { atk, def };
  },
};

// The Java leaves out a key that the type doesn't have, like `unused`.
export const caseTypedJson = () => [
  Object.keys(settings).filter((k) => k !== 'unused').join(','), Object.keys(settings.alpha).join(','), settings.alpha.y === undefined, settings.note === undefined,
  settings.alpha.label, settings.list.length, settings.zeta * 2, Object.keys(settings.ids).join(','), settings.ids[12],
].join('|');

export const caseJsonUnion = () => foes.map((f) => [
  f.name, f.level, parseInt(f.max_hit.toString()), f.stats.atk + f.stats.def, f.tags.length, f.weakness?.severity ?? 'none',
].join(':')).join(',');

export const caseJsonShared = () => foes.map((f) => {
  const s = statsOf(f).stats;
  return `${s.atk}/${s.def}/${s.spd ?? '-'}/${Object.keys(s).join('+')}`;
}).join(',');

export const caseSameValue = () => String((settingsJson as Settings) === settings);

export const caseHasOwnProperty = () => [
  Object.prototype.hasOwnProperty.call(settings.ids, 3), Object.prototype.hasOwnProperty.call(settings.ids, 4),
  Object.prototype.hasOwnProperty.call(settings, 'note'), Object.prototype.hasOwnProperty.call(settings, 'zeta'),
].join(',');

export const caseLongTuple = () => [
  NAMES.length, NAMES.includes('crush'), NAMES.includes('ranged' as typeof NAMES[number]), NAMES[4], NAMES.join('-'),
].join(',');

export const caseLambdaReturn = () => [10, 60, 95].map((l) => {
  const b = BOOSTS.low(l);
  return `${b.atk ?? 'u'}/${b.def ?? 'u'}/${Object.keys(b).join('+')}`;
}).join(',');

interface Gear {
  name: string;
  weight: number;
  speed: number;
}

const gear = gearJson as Gear[];

// The data breaks its type: the shell has no weight.
export const caseMissingRequiredField = () => gear.map((g) => {
  const copy: Gear = { ...g, speed: g.speed + 1 };
  return `${Object.keys(g).join('+')}/${Object.keys(copy).join('+')}/${g.name}`;
}).join(',');

interface Labels {
  names: string[];
  byKey: { [k: string]: string };
}

// `ignored ключ` isn't in the type, so the Java leaves it out.
const labels = labelsJson as Labels;

export const caseNonAsciiStrings = () => [
  labels.names.join('|'), labels.names.map((n) => n.length).join(','), labels.names[0] === labels.names[3],
  Object.keys(labels.byKey).join(','), Object.values(labels.byKey).join(','), labels.byKey['éé'],
  Object.keys(labels).filter((k) => k.startsWith('ignored') === false).join(','),
].join(';');
