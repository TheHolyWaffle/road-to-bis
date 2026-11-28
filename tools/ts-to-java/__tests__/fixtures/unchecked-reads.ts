const THRESHOLDS: { [id: number]: number } = { 1: 140, 2: 75 };
const NAMED: Record<string, number> = { a: 3 };
const FLAGS: Record<string, boolean> = { on: true };

const thresholdFor = (id: number): string => {
  const threshold = THRESHOLDS[id];
  if (threshold !== undefined && id > 0) return `${threshold + 64}`;
  return `none ${threshold === undefined} ${threshold + 1}`;
};

const orDefault = (id: number): number | undefined => THRESHOLDS[id];

export function caseRecordReads(): string {
  const missing = NAMED.b;
  const flag = FLAGS.off;
  const sum = THRESHOLDS[3] + 1;
  return `${thresholdFor(1)} ${thresholdFor(3)} ${missing === undefined} ${missing * 2} ${sum} ${THRESHOLDS[9] ?? -1} `
    + `${orDefault(2)} ${orDefault(4) === undefined} ${flag === undefined} ${!flag} ${NAMED.a < NAMED.z} ${-NAMED.z}`;
}

export function caseArrayReads(): string {
  const xs = [1, 2];
  const third = xs[2];
  const total = xs[0] + xs[5];
  return `${third === undefined} ${third !== undefined ? third : 'none'} ${total} ${xs[1] > xs[4]}`;
}
