// Summarises a JFR recording of the benchmark: the hottest methods by CPU samples (self and total), and where the
// most bytes are allocated.
//   node tools/ts-to-java/jfr-top.ts <recording.jfr> [rows]
import { execFileSync } from 'node:child_process';

const [file, rowsArg] = process.argv.slice(2);
if (!file) throw new Error('Usage: jfr-top.ts <recording.jfr> [rows]');
const rows = Number(rowsArg ?? 25);

type Frame = { method: { type: { name: string }; name: string }; lineNumber: number };
type Event = { values: { stackTrace?: { frames: Frame[] }; weight?: number; objectClass?: { name: string } } };

const jfr = process.env.JAVA_HOME ? `${process.env.JAVA_HOME}/bin/jfr` : 'jfr';
const read = (event: string): Event[] => {
  const out = execFileSync(jfr, ['print', '--json', '--stack-depth', '64', '--events', event, file], {
    encoding: 'utf8', maxBuffer: 1 << 30,
  });
  return (JSON.parse(out) as { recording: { events: Event[] } }).recording.events;
};

const name = (f: Frame) => `${f.method.type.name.replace(/^com\.roadtobis\.dpscalc\./, '')}.${f.method.name}`;

const table = (title: string, counts: Map<string, number>, total: number, unit: (n: number) => string) => {
  console.log(`\n${title}`);
  [...counts].sort((a, b) => b[1] - a[1]).slice(0, rows).forEach(([k, n]) => {
    console.log(`${((n / total) * 100).toFixed(1).padStart(6)}%  ${unit(n).padStart(10)}  ${k}`);
  });
};

const cpu = read('jdk.ExecutionSample');
const self = new Map<string, number>();
const inclusive = new Map<string, number>();
for (const e of cpu) {
  const frames = e.values.stackTrace?.frames ?? [];
  if (!frames.length) continue;
  const top = `${name(frames[0])}:${frames[0].lineNumber}`;
  self.set(top, (self.get(top) ?? 0) + 1);
  for (const m of new Set(frames.map(name))) inclusive.set(m, (inclusive.get(m) ?? 0) + 1);
}
table(`CPU self (${cpu.length} samples)`, self, cpu.length, String);
table('CPU total', inclusive, cpu.length, String);

const alloc = read('jdk.ObjectAllocationSample');
const byType = new Map<string, number>();
const bySite = new Map<string, number>();
let bytes = 0;
for (const e of alloc) {
  const w = e.values.weight ?? 0;
  bytes += w;
  const type = e.values.objectClass?.name ?? '?';
  byType.set(type, (byType.get(type) ?? 0) + w);
  // The first frame outside the JDK is the code that asked for the object.
  const frame = (e.values.stackTrace?.frames ?? []).find((f) => !/^(java|jdk|sun)\./.test(f.method.type.name));
  const site = frame ? `${name(frame)}:${frame.lineNumber}` : '?';
  bySite.set(site, (bySite.get(site) ?? 0) + w);
}
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
table(`Allocated by type (${mb(bytes)} sampled)`, byType, bytes, mb);
table('Allocated by site', bySite, bytes, mb);
