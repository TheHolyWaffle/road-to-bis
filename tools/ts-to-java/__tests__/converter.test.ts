// Converts the fixtures to Java, runs every exported `case*` function in both languages and compares the strings they
// return. Set TS_TO_JAVA_WORK to a directory to keep the generated Java there.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import ts from '../ts.ts';
import { Converter } from '../converter.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');
const runtime = path.join(here, '../../../runelite/dps-calc/src/main/java/com/roadtobis/dpscalc/runtime');
const PKG = 'fixtures';

const hasJava = (() => {
  try {
    execFileSync('javac', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const javaFiles = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.java')).map((f) => path.join(dir, f));

const fixtureFiles = readdirSync(fixtures).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')).map((f) => path.join(fixtures, f));
const declarationFiles = readdirSync(fixtures).filter((f) => f.endsWith('.d.ts')).map((f) => path.join(fixtures, f));

const convertFixtures = () => {
  const program = ts.createProgram({
    rootNames: [...declarationFiles, ...fixtureFiles],
    options: {
      strict: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts'], noEmit: true, types: [],
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, resolveJsonModule: true, esModuleInterop: true,
    },
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) {
    throw new Error(ts.formatDiagnostics(diagnostics, {
      getCanonicalFileName: (f) => f, getCurrentDirectory: () => here, getNewLine: () => '\n',
    }));
  }
  const converter = new Converter(program, fixtures, PKG, [], false);
  const files = converter.run(fixtureFiles.map((f) => program.getSourceFile(f)!));
  return { files, resources: converter.resources };
};

const moduleClass = (file: string) => `${path.basename(file, '.ts').replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase())}Module`;

const work = process.env.TS_TO_JAVA_WORK ?? mkdtempSync(path.join(tmpdir(), 'ts-to-java-'));
afterAll(() => { if (!process.env.TS_TO_JAVA_WORK) rmSync(work, { recursive: true, force: true }); });

describe.skipIf(!hasJava)('converted fixtures', async () => {
  const cases: { file: string, name: string, expected: string }[] = [];
  for (const file of fixtureFiles) {
    const mod = await import(file) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      if (name.startsWith('case') && typeof fn === 'function') cases.push({ file, name, expected: String(fn()) });
    }
  }

  const actual = new Map<string, string>();
  let failure: Error | null = null;
  const run = (cmd: string, args: string[]) => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      throw new Error(`${cmd} failed:\n${(e as { stderr?: string }).stderr ?? e}`);
    }
  };
  const runJava = () => {
    if (failure) throw failure;
    if (actual.size) return;
    try {
      compileAndRun();
    } catch (e) {
      failure = e as Error;
      throw e;
    }
  };
  const compileAndRun = () => {
    const src = path.join(work, 'src');
    const { files, resources } = convertFixtures();
    for (const f of files) {
      const imports = [...f.imports].filter((i) => i.slice(0, i.lastIndexOf('.')) !== f.pkg).sort();
      const p = path.join(src, ...f.pkg.split('.'), `${f.name}.java`);
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, `package ${f.pkg};\n\n${imports.map((i) => `import ${i};\n`).join('')}\n${f.body}`);
    }
    const calls = cases.map((c) => `System.out.println(${JSON.stringify(`${c.file}#${c.name}`)} + "\\t" + ${moduleClass(c.file)}.${c.name}().replace("\\n", "\\\\n"));`);
    writeFileSync(path.join(src, PKG, 'Main.java'), `package ${PKG};\n\npublic class Main {\n    public static void main(String[] args) {\n        ${calls.join('\n        ')}\n    }\n}\n`);
    const classes = path.join(work, 'classes');
    run('javac', ['--release', '11', '-Xlint:-options', '-d', classes, ...javaFiles(runtime), ...javaFiles(src)]);
    for (const [r, from] of resources) {
      const to = path.join(classes, ...r.split('/'));
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(from, to);
    }
    const out = run('java', ['-Xmx256m', '-cp', classes, `${PKG}.Main`]);
    for (const line of out.trimEnd().split('\n')) {
      const tab = line.indexOf('\t');
      actual.set(line.slice(0, tab), line.slice(tab + 1));
    }
  };

  it.each(cases.map((c) => [`${path.basename(c.file)} ${c.name}`, c] as const))('%s', (_, c) => {
    runJava();
    expect(actual.get(`${c.file}#${c.name}`)).toBe(c.expected.replace(/\n/g, '\\n'));
  });
});
