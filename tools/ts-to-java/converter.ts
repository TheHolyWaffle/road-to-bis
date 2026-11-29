import path from 'node:path';
import ts from './ts.ts';
import type * as T from '../../vendor/osrs-dps-calc/node_modules/typescript/lib/typescript.d.ts';

export interface JavaFile {
  pkg: string;
  name: string;
  imports: Set<string>;
  body: string;
  /** Shared constants by their Java value, added to the class's body as `private static final` fields. */
  constants?: Map<string, { name: string, type: string }>;
}

export interface Problem {
  file: string;
  line: number;
  message: string;
}

class Unsupported extends Error {
  readonly node: T.Node;

  constructor(node: T.Node, message: string) {
    super(message);
    this.node = node;
  }
}

const JAVA_KEYWORDS = new Set(`abstract assert boolean break byte case catch char class const continue default do double
  else enum extends final finally float for goto if implements import instanceof int interface long native new package
  private protected public return short static strictfp super switch synchronized this throw throws transient try void
  volatile while var record yield true false null`.split(/\s+/));

const RUNTIME = 'com.roadtobis.dpscalc.runtime';

const isNullLit = (n: T.Expression) => n.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(n) && n.text === 'undefined');
const javaIdent = (name: string) => (JAVA_KEYWORDS.has(name) ? `${name}_` : name);
const pascal = (s: string) => s.replace(/(^|[-_\s])(\w)/g, (_, __, c: string) => c.toUpperCase());
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const indent = (text: string, by = '    ') => text.split('\n').map((l) => (l ? by + l : l)).join('\n');

const javaString = (s: string) => `"${[...s].map((c) => {
  if (c === '"') return '\\"';
  if (c === '\\') return '\\\\';
  if (c === '\n') return '\\n';
  if (c === '\r') return '\\r';
  if (c === '\t') return '\\t';
  const code = c.codePointAt(0)!;
  if (code < 0x20 || code > 0x7e) return c.split('').map((u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  return c;
}).join('')}"`;

const javaNumber = (n: number) => {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return `${n}.0`;
  const s = String(n);
  return /[.eE]/.test(s) ? s : `${s}.0`;
};

/** A data class generated from a type's properties rather than from one declaration. */
interface Shape {
  pkg: string;
  name: string;
  type: T.Type;
  origin: T.Node;
  structure: string;
  hasIndex: boolean;
  emitted: boolean;
  fieldList: Field[];
}

interface Field {
  key: string;
  name: string;
  type: string;
  optional: boolean;
}

/** An element or map entry that is written through a method call. */
type ElementTarget = T.ElementAccessExpression | T.PropertyAccessExpression;

/** `array[index] += rhs` (or `-=`, `++`, `--`) kept in locals while `loop` runs. */
interface Promotion {
  loop: T.Node;
  stmt: T.ExpressionStatement;
  array: T.Expression;
  index: T.Expression;
  rhs: T.Expression | null;
  minus: boolean;
  names: { arr: string, key: string, acc: string } | null;
}

interface Scope {
  names: Set<string>;
}

/** State for the function body being emitted. */
interface FnCtx {
  isStatic: boolean;
  className: string;
  scopes: Scope[];
  /** Locals that lambdas capture and that are reassigned, held in a Ref. */
  refs: Set<T.Symbol>;
  /** Locals whose Java type is boxed, such as lambda parameters. */
  boxed: Set<T.Symbol>;
  /** Boxed number or boolean locals that hold an unchecked read, so may be undefined. */
  unchecked: Set<T.Symbol>;
  temp: number;
  /** Labels to break out of a switch emitted as an if chain. */
  switches: { node: T.SwitchStatement; label: string }[];
  returnType: T.Type | null;
}

export class Converter {
  readonly program: T.Program;

  readonly checker: T.TypeChecker;

  private readonly engineSrc: string;

  private readonly basePackage: string;

  private readonly skip: Set<string>;

  private readonly collect: boolean;

  readonly problems: Problem[] = [];

  /** The JSON files the Java reads, by resource path. */
  readonly resources = new Map<string, string>();

  private readonly queue: T.Node[] = [];

  private readonly seen = new Set<T.Node>();

  private readonly moduleMembers = new Map<T.SourceFile, Set<T.Node>>();

  private cur: JavaFile | null = null;

  private fn: FnCtx | null = null;

  private names = new Map<T.Symbol, string>();

  private readonly shapes = new Map<string, Shape>();

  private readonly shapeOfType = new Map<T.Type, Shape>();

  private readonly shapesByStructure = new Map<string, Shape>();

  private readonly shapesByFields = new Map<string, Shape>();

  private readonly shapeQueue: Shape[] = [];

  private readonly extraFiles: JavaFile[] = [];

  constructor(program: T.Program, engineSrc: string, basePackage: string, skip: string[], collect: boolean) {
    this.program = program;
    this.checker = program.getTypeChecker();
    this.engineSrc = engineSrc;
    this.basePackage = basePackage;
    this.skip = new Set(skip);
    this.collect = collect;
  }

  run(entries: T.SourceFile[]): JavaFile[] {
    const files = new Map<string, JavaFile>();
    const add = (f: JavaFile | null) => {
      if (f) files.set(`${f.pkg}.${f.name}`, f);
    };
    for (const sf of entries) {
      if (this.isJsonFile(sf)) continue;
      for (const st of sf.statements) {
        if (ts.isVariableStatement(st)) st.declarationList.declarations.forEach((d) => this.isSkipped(d) || this.require(d));
        else if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isExportAssignment(st)) continue;
        else if (!this.isSkipped(st)) this.require(st);
      }
    }
    const drain = () => {
      let changed = false;
      while (this.queue.length || this.shapeQueue.length) {
        changed = true;
        const shape = this.shapeQueue.shift();
        if (shape) {
          add(this.guard(shape.origin, () => this.emitShape(shape)));
          continue;
        }
        const decl = this.queue.shift()!;
        if (this.isModuleMember(decl)) {
          const sf = decl.getSourceFile();
          if (!this.moduleMembers.has(sf)) this.moduleMembers.set(sf, new Set());
          this.moduleMembers.get(sf)!.add(decl);
        } else add(this.guard(decl, () => this.emitTypeDecl(decl)));
      }
      return changed;
    };
    drain();
    // After the code's own types, so that classes the JSON shares with them take their names.
    for (const sf of entries) if (this.isJsonFile(sf)) add(this.guard(sf.statements[0] ?? sf, () => this.emitJsonModule(sf)));
    drain();
    // Module members are emitted after the queue drains, but emitting them can queue more declarations.
    const emittedModules = new Map<T.SourceFile, number>();
    for (;;) {
      let changed = false;
      for (const [sf, members] of [...this.moduleMembers]) {
        if (emittedModules.get(sf) === members.size) continue;
        emittedModules.set(sf, members.size);
        changed = true;
        add(this.emitModule(sf, members));
      }
      if (drain()) changed = true;
      if (!changed) break;
    }
    this.extraFiles.forEach(add);
    return [...files.values()].sort((a, b) => `${a.pkg}.${a.name}`.localeCompare(`${b.pkg}.${b.name}`));
  }

  private problem(node: T.Node, message: string) {
    const sf = node.getSourceFile();
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    this.problems.push({ file: path.relative(path.dirname(this.engineSrc), sf.fileName), line: line + 1, message });
  }

  /** Runs an emit step; when collecting problems, records an unsupported construct and carries on. */
  private guard<R>(node: T.Node, f: () => R): R | null {
    if (!this.collect) return f();
    try {
      return f();
    } catch (e) {
      if (e instanceof Unsupported) {
        this.problem(e.node, e.message);
        return null;
      }
      throw e;
    }
  }

  private fail(node: T.Node, message: string): never {
    throw new Unsupported(node, `${message}: \`${node.getText().slice(0, 80).replace(/\s+/g, ' ')}\``);
  }

  /** Where an unsupported construct is, for error messages. */
  where(e: unknown): string | null {
    if (!(e instanceof Unsupported)) return null;
    const sf = e.node.getSourceFile();
    const { line } = sf.getLineAndCharacterOfPosition(e.node.getStart());
    return `${path.relative(path.dirname(this.engineSrc), sf.fileName)}:${line + 1}  ${e.message}`;
  }

  // ---- Declarations and naming ----

  private isEngineFile(sf: T.SourceFile) {
    return (sf.fileName.startsWith(this.engineSrc) && !sf.isDeclarationFile) || this.isJsonFile(sf);
  }

  /** A JSON file of the engine's, which TypeScript reads as a module whose default export is its value. */
  private isJsonFile(sf: T.SourceFile) {
    const root = path.dirname(this.engineSrc) + path.sep;
    return sf.fileName.endsWith('.json') && sf.fileName.startsWith(root) && !sf.fileName.slice(root.length).split(path.sep).includes('node_modules');
  }

  /** Whether config.skip leaves out a top-level declaration, named by its class or as `Module.member`. */
  private isSkipped(decl: T.Node) {
    if (this.isModuleMember(decl)) {
      const name = (decl as T.FunctionDeclaration | T.VariableDeclaration).name;
      return !!name && ts.isIdentifier(name) && this.skip.has(`${this.moduleClass(decl.getSourceFile())}.${name.text}`);
    }
    const named = decl as T.ClassDeclaration | T.InterfaceDeclaration | T.EnumDeclaration | T.TypeAliasDeclaration;
    return !!named.name && this.skip.has(named.name.text);
  }

  private isModuleMember(decl: T.Node) {
    return ts.isFunctionDeclaration(decl) || ts.isVariableDeclaration(decl);
  }

  private require(decl: T.Node) {
    if (this.seen.has(decl)) return;
    if (ts.isTypeAliasDeclaration(decl) && !this.isObjectAlias(decl)) return;
    if (ts.isImportDeclaration(decl) || ts.isExpressionStatement(decl)) return;
    if (this.isSkipped(decl)) this.fail(decl, 'Use of a skipped declaration');
    this.seen.add(decl);
    this.queue.push(decl);
  }

  private isObjectAlias(decl: T.TypeAliasDeclaration) {
    return ts.isTypeLiteralNode(decl.type);
  }

  private packageOf(sf: T.SourceFile) {
    let rel = path.relative(this.engineSrc, path.dirname(sf.fileName));
    if (rel.startsWith('..')) rel = path.relative(path.dirname(this.engineSrc), path.dirname(sf.fileName));
    return rel ? `${this.basePackage}.${rel.split(path.sep).map((p) => p.toLowerCase()).join('.')}` : this.basePackage;
  }

  private moduleClass(sf: T.SourceFile) {
    const base = path.basename(sf.fileName);
    return this.isJsonFile(sf) ? `${pascal(base.replace(/\.json$/, ''))}JsonModule` : `${pascal(base.replace(/\.tsx?$/, ''))}Module`;
  }

  private declName(decl: T.Node): string {
    if ((ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl) || ts.isEnumDeclaration(decl)
      || ts.isTypeAliasDeclaration(decl)) && decl.name) return decl.name.text;
    if (ts.isTypeLiteralNode(decl) && ts.isTypeAliasDeclaration(decl.parent)) return decl.parent.name.text;
    return this.siteName(decl) ?? this.fail(decl, 'Anonymous object type');
  }

  /** A class name for an anonymous type, from where it is written: `Owner` + `Property`, an alias, or a variable. */
  private siteName(node: T.Node): string | null {
    let p = node.parent;
    while (p && (ts.isUnionTypeNode(p) || ts.isIntersectionTypeNode(p) || ts.isParenthesizedTypeNode(p) || ts.isArrayTypeNode(p)
      || ts.isTypeOperatorNode(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)
      || ts.isArrayLiteralExpression(p))) p = p.parent;
    if (!p) return null;
    if (ts.isExpressionStatement(p) && ts.isSourceFile(p.parent) && this.isJsonFile(p.parent)) {
      return `${pascal(path.basename(p.parent.fileName).replace(/\.json$/, ''))}Json`;
    }
    if (ts.isMappedTypeNode(p) || ts.isIndexSignatureDeclaration(p)) {
      const outer = this.siteName(p);
      return outer ? `${outer}Value` : null;
    }
    if (ts.isTypeAliasDeclaration(p) || ts.isInterfaceDeclaration(p)) return p.name.text;
    const named = (n: T.Node): string | null => {
      if ((ts.isInterfaceDeclaration(n) || ts.isClassDeclaration(n)) && n.name) return n.name.text;
      if (ts.isTypeLiteralNode(n) || ts.isObjectLiteralExpression(n)) return this.siteName(n);
      return null;
    };
    if ((ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)
      || ts.isMethodSignature(p)) && (ts.isIdentifier(p.name) || (ts.isStringLiteral(p.name) && /^[A-Za-z_$][\w$]*$/.test(p.name.text)))) {
      const owner = named(p.parent);
      return owner ? owner + capitalize(p.name.text) : null;
    }
    if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name && ts.isIdentifier(p.name)) {
      const own = /^[A-Z0-9_]+$/.test(p.name.text) ? pascal(p.name.text.toLowerCase()) : capitalize(p.name.text);
      let fn: T.Node | undefined = p.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      if (!fn) return own;
      const fnName = (fn as T.SignatureDeclaration).name;
      const outer = ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || !fnName ? this.siteName(fn) : this.siteName(fnName);
      return outer ? outer + own : null;
    }
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) return this.siteName(p);
    if (ts.isParameter(p) && ts.isIdentifier(p.name)) {
      const fn = p.parent;
      const fnName = (fn as T.SignatureDeclaration).name;
      const outer = ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || !fnName ? this.siteName(fn) : this.siteName(fnName);
      return outer ? outer + capitalize(p.name.text) : null;
    }
    return null;
  }

  /** Imports a generated class into the file being written and returns its simple name. */
  private classRef(decl: T.Node): string {
    const target = ts.isTypeAliasDeclaration(decl) ? decl.type : decl;
    if (!this.isEngineFile(decl.getSourceFile())) this.fail(decl, 'Type from outside the engine');
    if (ts.isTypeLiteralNode(target) && !ts.isTypeAliasDeclaration(target.parent)) {
      return this.shapeRef(this.typeOf(target), target, this.declName(target));
    }
    this.require(decl);
    const name = this.declName(target);
    this.importClass(this.packageOf(decl.getSourceFile()), name);
    return name;
  }

  private shapeFields(t: T.Type, at: T.Node): Field[] {
    return t.getProperties().map((p) => this.propField(p, at));
  }

  private propField(p: T.Symbol, at: T.Node): Field {
    const optional = (p.flags & ts.SymbolFlags.Optional) !== 0;
    return {
      key: p.getName(), name: javaIdent(p.getName()), type: this.jtype(this.checker.getTypeOfSymbolAtLocation(p, at), at, optional), optional,
    };
  }

  private indexValue(t: T.Type, at: T.Node): string | null {
    const infos = this.checker.getIndexInfosOfType(t);
    if (!infos.length) return null;
    if (infos.length > 1 || !this.isStr(infos[0].keyType)) this.fail(at, 'Index signature in an object type');
    return this.jtype(infos[0].type, at, true);
  }

  /**
   * The class for an anonymous object type, an intersection or a mapped type: named after where it is first written, and
   * shared by types with the same fields, which TypeScript lets values pass between.
   */
  private shapeRef(t: T.Type, origin: T.Node, name: string): string {
    let shape = this.shapeOfType.get(t);
    if (!shape) {
      const pkg = this.packageOf(origin.getSourceFile());
      const { fieldList, index } = this.withFile(this.newFile(pkg, name), () => ({
        fieldList: this.shapeFields(t, origin),
        index: this.indexValue(t, origin),
      }));
      const fields = fieldList.map((f) => `${f.key}:${f.type}`).sort().join(';');
      const structure = `${fields};[]:${index}`;
      const named = this.shapes.get(`${pkg}.${name}`);
      if (named && named.structure !== structure) this.fail(origin, `Two different types named ${name}`);
      let existing = named ?? this.shapesByStructure.get(structure);
      // A class with an index signature also holds objects with just the same fields, which TypeScript lets pass to it.
      const sameFields = existing ? undefined : this.shapesByFields.get(fields);
      if (sameFields && sameFields.hasIndex && !index) existing = sameFields;
      else if (sameFields && !sameFields.hasIndex && index && !sameFields.emitted) {
        Object.assign(sameFields, {
          type: t, origin, structure, hasIndex: true, fieldList,
        });
        this.shapesByStructure.set(structure, sameFields);
        existing = sameFields;
      }
      if (!existing && this.isJsonFile(origin.getSourceFile())) existing = this.engineShapeFor(fieldList, index);
      shape = existing ?? {
        pkg, name, type: t, origin, structure, hasIndex: !!index, emitted: false, fieldList,
      };
      if (!existing) {
        this.shapes.set(`${pkg}.${name}`, shape);
        this.shapesByStructure.set(structure, shape);
        if (!this.shapesByFields.has(fields)) this.shapesByFields.set(fields, shape);
        this.shapeQueue.push(shape);
      }
      this.shapeOfType.set(t, shape);
    }
    this.importClass(shape.pkg, shape.name);
    return shape.name;
  }

  /**
   * For an object in a JSON file, the class of the code's own type that has the same fields, or more that are optional,
   * which TypeScript lets the JSON's value pass to.
   */
  private engineShapeFor(fields: Field[], index: string | null): Shape | undefined {
    let best: Shape | undefined;
    for (const s of this.shapes.values()) {
      if (this.isJsonFile(s.origin.getSourceFile()) || s.hasIndex !== !!index) continue;
      if (!fields.every((f) => s.fieldList.some((g) => g.key === f.key && g.type === f.type))) continue;
      if (!s.fieldList.every((g) => g.optional || fields.some((f) => f.key === g.key))) continue;
      if (!best || s.fieldList.length < best.fieldList.length) best = s;
    }
    return best;
  }

  private emitShape(s: Shape): JavaFile {
    s.emitted = true;
    const f = this.newFile(s.pkg, s.name);
    this.withFile(f, () => {
      const fields = this.shapeFields(s.type, s.origin);
      f.body = this.dataClassBody(s.name, '', fields, [], fields, this.indexValue(s.type, s.origin));
    });
    return f;
  }

  /** For a mapped type from the standard library, such as Pick<X, K>, the type X it maps. */
  private mappedBase(n: T.Type): T.Type | null {
    const decl = n.getSymbol()?.declarations?.[0];
    if (!decl || !ts.isMappedTypeNode(decl) || !decl.getSourceFile().isDeclarationFile) return null;
    if (n.aliasSymbol && n.aliasTypeArguments?.length && n.aliasSymbol.declarations?.[0]?.getSourceFile().isDeclarationFile) {
      return n.aliasTypeArguments[0];
    }
    const aliasDecl = n.aliasSymbol?.declarations?.[0];
    if (aliasDecl && ts.isTypeAliasDeclaration(aliasDecl) && ts.isTypeReferenceNode(aliasDecl.type) && aliasDecl.type.typeArguments?.length) {
      return this.typeOf(aliasDecl.type.typeArguments[0]);
    }
    return null;
  }

  /** The Java type for a mapped type like Partial<X> or Pick<X, K>: X's class where its fields fit, else its own class. */
  private mappedJtype(n: T.Type, base: T.Type, at: T.Node): string {
    const baseJ = this.jtype(base, at);
    const own = this.withFile(this.newFile('', ''), () => this.shapeFields(n, at));
    const baseFields = this.withFile(this.newFile('', ''), () => this.shapeFields(this.nonNullable(base), at));
    const fits = own.every((f) => baseFields.some((b) => b.key === f.key && b.type === f.type));
    if (fits) return baseJ;
    const aliasDecl = n.aliasSymbol?.declarations?.[0];
    const engineAlias = aliasDecl && this.isEngineFile(aliasDecl.getSourceFile()) ? n.aliasSymbol!.getName() : null;
    const baseDecl = this.nonNullable(base).getSymbol()?.declarations?.[0] ?? at;
    return this.shapeRef(n, aliasDecl && engineAlias ? aliasDecl : baseDecl, engineAlias ?? `${n.aliasSymbol?.getName() ?? 'Mapped'}${baseJ.replace(/<.*$/, '')}`);
  }

  private moduleRef(sf: T.SourceFile): string {
    const name = this.moduleClass(sf);
    this.importClass(this.packageOf(sf), name);
    return name;
  }

  private importClass(pkg: string, name: string) {
    if (this.cur && pkg !== this.cur.pkg) this.cur.imports.add(`${pkg}.${name}`);
  }

  private use(fqcn: string) {
    this.cur?.imports.add(fqcn);
    return fqcn.slice(fqcn.lastIndexOf('.') + 1);
  }

  private rt(name: string) {
    return this.use(`${RUNTIME}.${name}`);
  }

  // ---- Types ----

  private typeOf(node: T.Node) {
    return this.checker.getTypeAtLocation(node);
  }

  private nonNullable(t: T.Type) {
    return this.checker.getNonNullableType(t);
  }

  private static isNullish(t: T.Type) {
    return (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) !== 0;
  }

  private parts(t: T.Type) {
    return (t.isUnion() ? t.types : [t]).filter((p) => !Converter.isNullish(p));
  }

  private allParts(t: T.Type, flags: T.TypeFlags) {
    const ps = this.parts(t);
    return ps.length > 0 && ps.every((p) => (p.flags & flags) !== 0);
  }

  isNum(t: T.Type) {
    return this.allParts(t, ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral);
  }

  isStr(t: T.Type) {
    return this.allParts(t, ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral
      | ts.TypeFlags.StringMapping);
  }

  isBool(t: T.Type) {
    return this.allParts(t, ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral);
  }

  isBigInt(t: T.Type) {
    return this.allParts(t, ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral);
  }

  isNullable(t: T.Type) {
    return t.isUnion() ? t.types.some(Converter.isNullish) : Converter.isNullish(t);
  }

  private isArray(t: T.Type) {
    const n = this.nonNullable(t);
    return this.checker.isArrayType(n) || this.isListTuple(n) || this.arrayUnionElement(n) !== null;
  }

  /**
   * For a union of array types whose elements have one Java type, like the `string[] | never[]` of a JSON file's
   * arrays, the array type whose element type stands for them all.
   */
  private arrayUnionElement(t: T.Type): T.Type | null {
    if (!t.isUnion() || !t.types.every((p) => this.checker.isArrayType(p))) return null;
    const real = t.types.filter((p) => !(this.checker.getTypeArguments(p as T.TypeReference)[0].flags & ts.TypeFlags.Never));
    if (!real.length) return t.types[0];
    const jts = new Set(this.withFile(this.newFile('', ''), () => real.map((p) => this.jtype(this.checker.getTypeArguments(p as T.TypeReference)[0], p.getSymbol()?.declarations?.[0] ?? this.program.getSourceFiles()[0], true))));
    return jts.size === 1 ? real[0] : null;
  }

  /** A tuple too long for a Java tuple class whose elements are all strings, numbers or booleans, like names `as const`. */
  private isListTuple(t: T.Type) {
    if (!this.checker.isTupleType(t)) return false;
    const elems = this.typeArgs(t);
    if (elems.length <= 4) return false;
    const kinds = new Set(elems.map((x) => {
      if (this.isStr(x)) return 'string';
      if (this.isNum(x)) return 'number';
      return this.isBool(x) ? 'boolean' : null;
    }));
    return kinds.size === 1 && !kinds.has(null);
  }

  private isTuple(t: T.Type) {
    return this.tupleElements(t) !== null;
  }

  /**
   * The element types of a tuple, or of a union of tuples that are each a prefix of the longest, like `[A] | [A, B]`,
   * which share one Java tuple class whose `length` tells them apart.
   */
  private tupleElements(t: T.Type): readonly T.Type[] | null {
    const ps = this.parts(t);
    if (!ps.length || !ps.every((p) => this.checker.isTupleType(p) && !this.isListTuple(p))) return null;
    const lists = ps.map((p) => this.typeArgs(p));
    const longest = lists.reduce((a, b) => (b.length > a.length ? b : a));
    return lists.every((l) => l.every((x, i) => x === longest[i])) ? longest : null;
  }

  /** For each element of a tuple type, whether it is a number in every member of the union, so held as a double. */
  private tupleDoubles(t: T.Type): boolean[] {
    const els = this.tupleElements(t)!;
    const shortest = Math.min(...this.parts(t).map((p) => this.typeArgs(p).length));
    return els.map((e, i) => i < shortest && this.isNum(e) && !this.isNullable(e));
  }

  private readonly tupleClasses = new Map<string, JavaFile>();

  /** The class for tuples whose elements are doubles where `mask` says, and type parameters elsewhere, made on first use. */
  private primitiveTuple(mask: boolean[]): string {
    const name = `Tuple${mask.map((d) => (d ? 'D' : 'O')).join('')}`;
    const pkg = `${this.basePackage}.tuple`;
    if (!this.tupleClasses.has(name)) {
      const f = this.newFile(pkg, name);
      const tps = 'ABCD'.slice(0, mask.length).split('');
      const typeOf = (i: number) => (mask[i] ? 'double' : tps[i]);
      const generics = tps.filter((_, i) => !mask[i]);
      const cls = `${name}${generics.length ? `<${generics.join(', ')}>` : ''}`;
      f.imports.add(`${RUNTIME}.JsTuple`);
      const fields = mask.map((_, i) => `public ${typeOf(i)} e${i};`);
      const ctors: string[] = [];
      for (let n = mask.length; n > 0 && (n === mask.length || !mask.slice(n).some((d) => d)); n--) {
        const params = mask.slice(0, n).map((_, i) => `${typeOf(i)} e${i}`).join(', ');
        const sets = [...mask.slice(0, n).map((_, i) => `this.e${i} = e${i};`), `this.length = ${n};`];
        ctors.push(`public ${name}(${params}) {\n${indent(sets.join('\n'))}\n}`);
      }
      const cases = mask.map((_, i) => `case ${i}:\n    return e${i};`).join('\n');
      const get = `@Override\npublic Object get(int i) {\n${indent(`switch (i) {\n${indent(`${cases}\ndefault:\n    throw new IndexOutOfBoundsException();`)}\n}`)}\n}`;
      const len = '@Override\npublic int length() {\n    return length;\n}';
      const members = [...fields, 'public final int length;', '', ctors.join('\n\n'), '', len, '', get].join('\n');
      f.body = `/** A tuple that holds its number elements as doubles. */\npublic final class ${cls} implements JsTuple {\n${indent(members)}\n}\n`;
      this.tupleClasses.set(name, f);
      this.extraFiles.push(f);
    }
    this.importClass(pkg, name);
    return name;
  }

  /** A list of tuples that the runtime made as Tuple2s, copied into the class the converter uses for `listType`. */
  private retuple(code: string, listType: T.Type, at: T.Node): string {
    if (!this.isArray(listType)) return code;
    const et = this.typeArgs(this.nonNullable(listType))[0];
    if (!this.isTuple(et) || !this.tupleDoubles(et).includes(true)) return code;
    const cls = this.jtype(et, at).replace(/<.*$/, '');
    const x = this.temp('r');
    const n = this.tupleElements(et)!.length;
    const diamond = cls.length !== this.jtype(et, at).length ? '<>' : '';
    return `${this.rt('JsArray')}.map(${code}, ${x} -> new ${cls}${diamond}(${[...Array(n).keys()].map((i) => `${x}.e${i}`).join(', ')}))`;
  }

  /** Whether the Java type is Object: unknown, any, never, or a union of types with nothing in common in Java. */
  private isOpaque(t: T.Type): boolean {
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.NonPrimitive)) return true;
    return this.isMixedUnion(t);
  }

  private isMixedUnion(t: T.Type): boolean {
    const ps = this.parts(t);
    if (ps.length < 2 || this.isNum(t) || this.isStr(t) || this.isBool(t) || this.isBigInt(t) || this.isTuple(t)) return false;
    return !ps.every((p) => (p.flags & ts.TypeFlags.EnumLiteral) !== 0);
  }

  private isLibType(t: T.Type, ...names: string[]) {
    const sym = this.nonNullable(t).getSymbol();
    return !!sym && names.includes(sym.getName())
      && !!sym.declarations?.some((d) => d.getSourceFile().isDeclarationFile);
  }

  private isMap(t: T.Type) {
    return this.isLibType(t, 'Map', 'ReadonlyMap');
  }

  /** A `Map<number, number>`, which is a JsNumberMap storing its keys and values unboxed. */
  private isNumberMap(t: T.Type) {
    const n = this.nonNullable(t);
    if (!this.isMap(n)) return false;
    const plain = (x: T.Type) => this.isNum(x) && !this.parts(x).some((p) => (p.flags & ts.TypeFlags.EnumLike) !== 0);
    return this.typeArgs(n).every(plain);
  }

  private isFloat64Array(t: T.Type) {
    return this.isLibType(t, 'Float64Array');
  }

  /** Key and value types of an object type that becomes a Java map: a Record, an index signature or a mapped type. */
  private mapTypes(t: T.Type): { key: T.Type, value: T.Type } | null {
    const n = this.nonNullable(t);
    if (n.aliasSymbol?.getName() === 'Record' && n.aliasTypeArguments?.length === 2) {
      return { key: n.aliasTypeArguments[0], value: n.aliasTypeArguments[1] };
    }
    const decl = n.getSymbol()?.declarations?.[0];
    const infos = this.checker.getIndexInfosOfType(n);
    if (infos.length === 1 && n.getProperties().length === 0
      && (!decl || (ts.isTypeLiteralNode(decl) && decl.members.length === 1))) {
      return { key: infos[0].keyType, value: infos[0].type };
    }
    if (decl && ts.isMappedTypeNode(decl) && this.isEngineFile(decl.getSourceFile()) && !decl.nameType && decl.typeParameter.constraint && decl.type) {
      return { key: this.typeOf(decl.typeParameter.constraint), value: this.typeOf(decl.type) };
    }
    // An object literal keyed only by numbers, like `{ 12006: [...], 4151: [...] }`, is a number-keyed record.
    const props = n.getProperties();
    if (decl && ts.isObjectLiteralExpression(decl) && props.length && props.every((p) => String(Number(p.getName())) === p.getName())) {
      const values = props.map((p) => this.checker.getBaseTypeOfLiteralType(this.checker.getTypeOfSymbolAtLocation(p, decl)));
      const jts = new Set(values.map((v) => this.withFile(this.newFile('', ''), () => this.jtype(v, decl, true))));
      if (jts.size > 1) this.fail(decl, 'Number-keyed object literal with values of different types');
      return { key: this.checker.getNumberType(), value: values[0] };
    }
    return null;
  }

  private isRecord(t: T.Type) {
    return this.mapTypes(t) !== null;
  }

  private mapKeyType(k: T.Type, at: T.Node) {
    if (this.isStr(k)) return 'String';
    if (this.isNum(k)) return 'Double';
    return this.fail(at, `Map key type ${this.checker.typeToString(k)}`);
  }

  /** The Java map key for a TypeScript property key, which JavaScript turns into a string. */
  private mapKey(k: T.Type, e: T.Expression): string {
    const et = this.typeOf(e);
    if (this.isNum(k)) {
      if (!this.isNum(et)) this.fail(e, 'Non-number key of a number-keyed object');
      return ts.isNumericLiteral(e) ? javaNumber(Number(e.text)) : `${this.rt('Js')}.key(${this.expr(e)})`;
    }
    return this.isNum(et) ? `${this.rt('Js')}.str(${this.expr(e)})` : this.expr(e);
  }

  /** Whether the type becomes a generated data class, whose fields can be read and written by name. */
  private isDataClass(t: T.Type): boolean {
    const n = this.nonNullable(t);
    const alias = n.aliasSymbol?.getName();
    if ((alias === 'Partial' || alias === 'Required' || alias === 'Readonly') && n.aliasTypeArguments?.length === 1) {
      return this.isDataClass(n.aliasTypeArguments[0]);
    }
    if (this.isRecord(n)) return false;
    const base = this.mappedBase(n);
    if (base) return this.isDataClass(base);
    if (n.isIntersection()) return true;
    if (n.isUnion() && n.types.every((p) => this.isJsonObject(p))) return true;
    const decl = n.getSymbol()?.declarations?.[0];
    return !!decl && this.isEngineFile(decl.getSourceFile())
      && (ts.isInterfaceDeclaration(decl) || ts.isTypeLiteralNode(decl) || ts.isObjectLiteralExpression(decl));
  }

  /** `code`, an Object, cast to the Java type for `t` where that has one. */
  private castTo(t: T.Type, at: T.Node, code: string) {
    let jt: string;
    try {
      jt = this.jtype(t, at, true);
    } catch (err) {
      if (err instanceof Unsupported) return code;
      throw err;
    }
    return jt === 'Object' ? code : `((${jt}) ${code})`;
  }

  private typeArgs(t: T.Type): readonly T.Type[] {
    return this.checker.getTypeArguments((this.arrayUnionElement(t) ?? t) as T.TypeReference);
  }

  private fnSignature(t: T.Type): T.Signature | null {
    const n = this.nonNullable(t);
    const sigs = n.getCallSignatures();
    if (sigs.length === 1 && n.getProperties().length === 0) return sigs[0];
    return null;
  }

  private paramType(p: T.Symbol, at: T.Node) {
    return this.checker.getTypeOfSymbolAtLocation(p, p.valueDeclaration ?? at);
  }

  /** The type an argument for the parameter has, which for a rest parameter is its element type. */
  private argType(p: T.Symbol, at: T.Node) {
    const t = this.paramType(p, at);
    const d = p.valueDeclaration;
    if (d && ts.isParameter(d) && d.dotDotDotToken && this.checker.isArrayType(t)) return this.typeArgs(t)[0];
    return t;
  }

  private fnType(sig: T.Signature, at: T.Node, arity = sig.getParameters().length) {
    const params = sig.getParameters().slice(0, arity).map((p) => this.jtype(this.paramType(p, at), at, true));
    const ret = sig.getReturnType();
    const isVoid = (ret.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0;
    if (params.length > 4) this.fail(at, 'Function type with more than four parameters');
    const name = this.rt(`${isVoid ? 'V' : ''}Fn${params.length}`);
    const args = isVoid ? params : [...params, this.jtype(ret, at, true)];
    return args.length ? `${name}<${args.join(', ')}>` : name;
  }

  /** The Java type for a TypeScript type; `boxed` for generic arguments and nullable values. */
  jtype(t: T.Type, at: T.Node, boxed = false): string {
    const nullable = this.isNullable(t);
    const b = boxed || nullable;
    if (this.isNum(t)) return b ? 'Double' : 'double';
    if (this.isBool(t)) return b ? 'Boolean' : 'boolean';
    if (this.isStr(t)) return 'String';
    if (this.isBigInt(t)) return this.rt('JsBigInt');
    const ps = this.parts(t);
    if (ps.length === 0) return (t.flags & ts.TypeFlags.Void) ? 'void' : 'Object';
    const tuple = this.tupleElements(t);
    if (tuple) {
      if (tuple.length < 2 || tuple.length > 4) this.fail(at, 'Tuple size');
      const mask = this.tupleDoubles(t);
      if (mask.includes(true)) {
        const objs = tuple.filter((_, i) => !mask[i]).map((e) => this.jtype(e, at, true));
        return `${this.primitiveTuple(mask)}${objs.length ? `<${objs.join(', ')}>` : ''}`;
      }
      return `${this.rt(`Tuple${tuple.length}`)}<${tuple.map((e) => this.jtype(e, at, true)).join(', ')}>`;
    }
    const json = this.jsonUnionJtype(t, at);
    if (json) return json;
    if (this.isMixedUnion(t)) return 'Object';
    const n = ps[0];
    if (n.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Never)) return 'Object';
    if (n.flags & ts.TypeFlags.TypeParameter) return n.getSymbol()!.getName();
    if (n.flags & ts.TypeFlags.Index) return 'String';
    if (this.isFloat64Array(n)) return this.rt('Float64Array');
    if (this.isAssetType(n)) return 'String';
    if (this.checker.isArrayType(n) || this.isListTuple(n)) return `${this.use('java.util.List')}<${this.jtype(this.typeArgs(n)[0], at, true)}>`;
    if (this.isNumberMap(n)) return this.rt('JsNumberMap');
    if (this.isMap(n)) {
      const [k, v] = this.typeArgs(n);
      return `${this.rt('JsMap')}<${this.jtype(k, at, true)}, ${this.jtype(v, at, true)}>`;
    }
    const map = this.mapTypes(n);
    if (map) return `${this.use('java.util.Map')}<${this.mapKeyType(map.key, at)}, ${this.jtype(map.value, at, true)}>`;
    const alias = n.aliasSymbol?.getName();
    if ((alias === 'Required' || alias === 'Readonly') && n.aliasTypeArguments?.length === 1) {
      return this.jtype(n.aliasTypeArguments[0], at, boxed);
    }
    const base = this.mappedBase(n);
    if (base) return this.mappedJtype(n, base, at);
    if (n.isIntersection()) return this.intersectionJtype(n, at);
    const sig = this.fnSignature(n);
    if (sig) return this.fnType(sig, at);
    const sym = n.getSymbol();
    const decl = sym?.declarations?.[0];
    if (decl && ts.isObjectLiteralExpression(decl) && this.isEngineFile(decl.getSourceFile())) {
      return this.shapeRef(n, decl, this.declName(decl));
    }
    if (decl && this.isEngineFile(decl.getSourceFile()) && (ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl)
      || ts.isTypeLiteralNode(decl) || ts.isEnumDeclaration(decl))) {
      const aliasDecl = n.aliasSymbol?.declarations?.[0];
      const name = this.classRef(aliasDecl && ts.isTypeAliasDeclaration(aliasDecl) ? aliasDecl : decl);
      const target = (n as T.TypeReference).target;
      // A class's type arguments end with its `this` type.
      const args = target && target !== n ? this.typeArgs(n).slice(0, target.typeParameters?.length ?? 0) : [];
      return args.length ? `${name}<${args.map((a) => this.jtype(a, at, true)).join(', ')}>` : name;
    }
    return this.fail(at, `Type ${this.checker.typeToString(t)}`);
  }

  private isJsonObject(t: T.Type) {
    const d = t.getSymbol()?.declarations?.[0];
    return !!d && ts.isObjectLiteralExpression(d) && this.isJsonFile(d.getSourceFile());
  }

  /**
   * A union that a JSON file's values make, such as its array's objects of slightly different shapes, as one class with
   * every field, or a union of array types, as one list type when the arrays' elements agree in Java.
   */
  private jsonUnionJtype(t: T.Type, at: T.Node): string | null {
    const ps = this.parts(t);
    if (ps.length < 2) return null;
    if (ps.every((p) => this.isJsonObject(p))) {
      const d = ps[0].getSymbol()!.declarations![0];
      return this.shapeRef(this.nonNullable(t), d, this.declName(d));
    }
    const array = this.arrayUnionElement(this.nonNullable(t));
    return array ? `${this.use('java.util.List')}<${this.jtype(this.typeArgs(array)[0], at, true)}>` : null;
  }

  private intersectionJtype(n: T.IntersectionType, at: T.Node): string {
    const aliasDecl = n.aliasSymbol?.declarations?.[0];
    if (aliasDecl && ts.isTypeAliasDeclaration(aliasDecl) && this.isEngineFile(aliasDecl.getSourceFile())) {
      return this.shapeRef(n, aliasDecl, aliasDecl.name.text);
    }
    for (const m of n.types) {
      const d = m.getSymbol()?.declarations?.[0];
      if (d && (ts.isTypeLiteralNode(d) || ts.isMappedTypeNode(d)) && this.isEngineFile(d.getSourceFile())) {
        const name = this.siteName(d);
        if (name) return this.shapeRef(n, d, name);
      }
    }
    return this.fail(at, `Anonymous intersection type ${this.checker.typeToString(n)}`);
  }

  // ---- Type declarations ----

  private newFile(pkg: string, name: string): JavaFile {
    return { pkg, name, imports: new Set(), body: '' };
  }

  private withFile<R>(f: JavaFile, g: () => R): R {
    const prev = this.cur;
    this.cur = f;
    try {
      const r = g();
      if (f.constants?.size) {
        // First in the class, so that they're set before any other static initializer can read them.
        const open = f.body.indexOf('{\n');
        if (open < 0) throw new Error(`No class body in ${f.name}`);
        const fields = [...f.constants].map(([value, c]) => `private static final ${c.type} ${c.name} = ${value};`);
        f.body = `${f.body.slice(0, open + 2)}${indent(fields.join('\n'))}\n\n${f.body.slice(open + 2)}`;
        f.constants.clear();
      }
      return r;
    } finally {
      this.cur = prev;
    }
  }

  private emitTypeDecl(decl: T.Node): JavaFile | null {
    const sf = decl.getSourceFile();
    const target = ts.isTypeAliasDeclaration(decl) ? decl.type : decl;
    const f = this.newFile(this.packageOf(sf), this.declName(target));
    this.withFile(f, () => {
      if (ts.isClassDeclaration(decl)) f.body = this.emitClass(decl);
      else if (ts.isEnumDeclaration(decl)) f.body = this.emitEnum(decl);
      else if (ts.isInterfaceDeclaration(decl) || ts.isTypeLiteralNode(target)) {
        f.body = this.emitDataClass(target as T.InterfaceDeclaration | T.TypeLiteralNode);
      } else this.fail(decl, 'Declaration kind');
    });
    return f;
  }

  private emitEnum(decl: T.EnumDeclaration) {
    const lines = decl.members.map((m) => {
      const v = this.checker.getConstantValue(m);
      if (v === undefined) this.fail(m, 'Computed enum member');
      const name = javaIdent(m.name.getText());
      return typeof v === 'string'
        ? `public static final String ${name} = ${javaString(v)};`
        : `public static final double ${name} = ${javaNumber(v)};`;
    });
    return `public final class ${decl.name.text} {\n${indent(`private ${decl.name.text}() {\n}\n\n${lines.join('\n')}`)}\n}\n`;
  }

  /** Interfaces and object types become plain classes with public fields. */
  private emitDataClass(decl: T.InterfaceDeclaration | T.TypeLiteralNode) {
    const name = this.declName(decl);
    let ext = '';
    if (ts.isInterfaceDeclaration(decl) && decl.heritageClauses?.length) {
      const types = decl.heritageClauses.flatMap((h) => h.types);
      if (types.length > 1) this.fail(decl, 'Interface extending several interfaces');
      ext = ` extends ${this.jtype(this.typeOf(types[0]), types[0])}`;
    }
    const fields: Field[] = [];
    let index: string | null = null;
    for (const m of decl.members) {
      if (ts.isIndexSignatureDeclaration(m)) {
        if (index || ext || m.parameters.length !== 1 || !this.isStr(this.typeOf(m.parameters[0]))) this.fail(m, 'Index signature in an object type');
        index = this.jtype(this.typeOf(m.type), m, true);
        continue;
      }
      if (!ts.isPropertySignature(m) && !ts.isMethodSignature(m)) this.fail(m, 'Object type member');
      const sym = this.checker.getSymbolAtLocation(m.name)!;
      const t = ts.isMethodSignature(m) ? this.typeOf(m) : this.checker.getTypeOfSymbolAtLocation(sym, m);
      fields.push({
        key: sym.getName(), name: javaIdent(sym.getName()), type: this.jtype(t, m, !!m.questionToken), optional: !!m.questionToken,
      });
    }
    // Inherited fields get setters too, so that a chain of them returns this class.
    const own = new Set(fields.map((fl) => fl.key));
    const all = this.typeOf(ts.isInterfaceDeclaration(decl) ? decl.name : decl).getProperties().map((p) => this.propField(p, decl));
    return this.dataClassBody(name, ext, fields, all.filter((fl) => !own.has(fl.key)), all, index);
  }

  /** `index` is the Java value type of a string index signature, whose other keys are kept in a map. */
  private dataClassBody(name: string, ext: string, fields: Field[], inherited: Field[], all: Field[], index: string | null) {
    const out: string[] = fields.map((fl) => `public ${fl.type} ${fl.name};`);
    if (index) out.push(`public final ${this.use('java.util.Map')}<String, ${index}> $rest = new ${this.rt('JsRecord')}<>();`);
    const copyBody = [`${name} c = new ${name}();`, ...all.map((fl) => `c.${fl.name} = this.${fl.name};`), ...(index ? ['c.$rest.putAll(this.$rest);'] : []),
      'c.copyOwn(this);', 'return c;'];
    out.push('', `public ${name} copy() {\n${indent(copyBody.join('\n'))}\n}`);
    const keyList = all.map((fl) => javaString(fl.key)).join(', ');
    out.push('', `private static final String[] FIELDS = {${keyList}};`);
    out.push('', `@Override\nprotected String[] fields() {\n    return FIELDS;\n}`);
    const optionalKeys = all.filter((fl) => fl.optional);
    const optionalBody = optionalKeys.length
      ? `switch (k) {\n${indent([...optionalKeys.map((fl) => `case ${javaString(fl.key)}:`), '    return true;', 'default:', '    return false;'].join('\n'))}\n}`
      : 'return false;';
    out.push('', `@Override\nprotected boolean optional(String k) {\n${indent(optionalBody)}\n}`);
    if (index) out.push('', `@Override\nprotected ${this.use('java.util.Map')}<String, ?> rest() {\n    return this.$rest;\n}`);
    // o[k] and o[k] = v for a computed key k.
    const boxedOf = (jt: string) => ({ double: 'Double', boolean: 'Boolean' }[jt] ?? jt);
    const getCases = fields.map((fl) => `case ${javaString(fl.key)}:\n    return this.${fl.name};`);
    getCases.push(`default:\n    return ${ext ? 'super.get(k)' : index ? 'this.$rest.get(k)' : 'null'};`);
    out.push('', `@Override\npublic Object get(String k) {\n${indent(`switch (k) {\n${indent(getCases.join('\n'))}\n}`)}\n}`);
    const setCases = fields.map((fl) => `case ${javaString(fl.key)}:\n    this.${fl.name} = (${boxedOf(fl.type)}) v;\n    own(k);\n    return this;`);
    let setDefault: string;
    if (ext) setDefault = 'super.set(k, v);\n    return this;';
    else if (index) setDefault = `this.$rest.put(k, (${index}) v);\n    own(k);\n    return this;`;
    else setDefault = `throw ${this.rt('Js')}.error("No property " + k);`;
    setCases.push(`default:\n    ${setDefault}`);
    const generic = (jt: string | null) => !!jt && (jt.includes('<') || /^[A-Z]$/.test(jt));
    const unchecked = fields.some((fl) => generic(fl.type)) || generic(index) ? '@SuppressWarnings("unchecked")\n' : '';
    out.push('', `@Override\n${unchecked}public ${name} set(String k, Object v) {\n${indent(`switch (k) {\n${indent(setCases.join('\n'))}\n}`)}\n}`);
    for (const fl of [...fields, ...inherited]) {
      out.push('', `public ${name} set${capitalize(fl.name)}(${fl.type} v) {\n${indent(`this.${fl.name} = v;\nown(${javaString(fl.key)});\nreturn this;`)}\n}`);
    }
    const heritage = ext || ` extends ${this.rt('JsData')}`;
    return `public class ${name}${heritage} {\n${indent(out.join('\n'))}\n}\n`;
  }

  private memberSkipped(cls: string, member: T.ClassElement) {
    return !!member.name && this.skip.has(`${cls}.${member.name.getText()}`);
  }

  private emitClass(decl: T.ClassDeclaration) {
    const name = decl.name!.text;
    const mods = decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) ? 'abstract ' : '';
    const typeParams = decl.typeParameters?.length ? `<${decl.typeParameters.map((p) => p.name.text).join(', ')}>` : '';
    let ext = '';
    for (const h of decl.heritageClauses ?? []) {
      if (h.token === ts.SyntaxKind.ExtendsKeyword) ext = ` extends ${this.jtype(this.typeOf(h.types[0]), h.types[0])}`;
    }
    const members: string[] = [];
    for (const m of decl.members) {
      if (this.memberSkipped(name, m)) continue;
      const out = this.guard(m, () => this.emitClassMember(name, m));
      if (out) members.push(out);
    }
    return `public ${mods}class ${name}${typeParams}${ext} {\n${indent(members.join('\n\n'))}\n}\n`;
  }

  private visibility(m: T.Node) {
    if (this.hasModifier(m, ts.SyntaxKind.PrivateKeyword)) return 'private';
    if (this.hasModifier(m, ts.SyntaxKind.ProtectedKeyword)) return 'protected';
    return 'public';
  }

  private hasModifier(m: T.Node, kind: T.SyntaxKind) {
    const mods = ts.canHaveModifiers(m) ? ts.getModifiers(m) ?? [] : [];
    return mods.some((x) => x.kind === kind);
  }

  private emitClassMember(cls: string, m: T.ClassElement): string | null {
    const isStatic = this.hasModifier(m, ts.SyntaxKind.StaticKeyword);
    const vis = this.visibility(m);
    if (ts.isPropertyDeclaration(m)) {
      const sym = this.checker.getSymbolAtLocation(m.name)!;
      const t = this.checker.getTypeOfSymbolAtLocation(sym, m);
      const type = this.jtype(t, m, !!m.questionToken);
      const fin = isStatic && this.hasModifier(m, ts.SyntaxKind.ReadonlyKeyword) ? 'final ' : '';
      const init = m.initializer ? ` = ${this.inFn({ isStatic, className: cls, returnType: null }, () => this.expr(m.initializer!, t))}` : '';
      return `${vis} ${isStatic ? 'static ' : ''}${fin}${type} ${javaIdent(sym.getName())}${init};`;
    }
    if (ts.isConstructorDeclaration(m)) {
      const props = m.parameters.filter((p) => ts.isParameterPropertyDeclaration(p, m));
      const fields = props.map((p) => {
        const t = this.typeOf(p.name);
        return `${this.visibility(p)} ${this.jtype(t, p, !!p.questionToken)} ${javaIdent(p.name.getText())};`;
      });
      const assigns = props.map((p) => `this.${javaIdent(p.name.getText())} = ${javaIdent(p.name.getText())};`);
      const ctors = this.emitFunction(m, { isStatic: false, className: cls, name: cls, vis: 'public', prologue: assigns, isCtor: true });
      return [...fields, ...(fields.length ? [''] : []), ctors].join('\n');
    }
    if (ts.isMethodDeclaration(m)) {
      const name = m.name.getText();
      return this.emitFunction(m, {
        isStatic,
        className: cls,
        name: javaIdent(name),
        vis,
        override: name === 'toString',
        isAbstract: this.hasModifier(m, ts.SyntaxKind.AbstractKeyword),
      });
    }
    if (ts.isGetAccessorDeclaration(m)) {
      return this.emitFunction(m, { isStatic, className: cls, name: `get${capitalize(m.name.getText())}`, vis });
    }
    if (ts.isSetAccessorDeclaration(m)) {
      return this.emitFunction(m, { isStatic, className: cls, name: `set${capitalize(m.name.getText())}`, vis });
    }
    if (ts.isSemicolonClassElement(m)) return null;
    return this.fail(m, 'Class member');
  }

  // ---- Module classes (top-level functions and constants) ----

  private emitModule(sf: T.SourceFile, members: Set<T.Node>): JavaFile {
    const name = this.moduleClass(sf);
    const f = this.newFile(this.packageOf(sf), name);
    this.withFile(f, () => {
      const ordered = [...members].sort((a, b) => a.pos - b.pos);
      const out: string[] = [`private ${name}() {\n}`];
      for (const d of ordered) {
        const text = this.guard(d, () => this.emitModuleMember(name, d));
        if (text) out.push(text);
      }
      f.body = `public final class ${name} {\n${indent(out.join('\n\n'))}\n}\n`;
    });
    return f;
  }

  private emitModuleMember(cls: string, d: T.Node): string {
    if (ts.isFunctionDeclaration(d)) {
      return this.emitFunction(d, { isStatic: true, className: cls, name: javaIdent(d.name!.text), vis: 'public' });
    }
    const v = d as T.VariableDeclaration;
    if (!ts.isIdentifier(v.name)) this.fail(v, 'Destructured module constant');
    const init = v.initializer;
    if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
      return this.emitFunction(init, { isStatic: true, className: cls, name: javaIdent(v.name.text), vis: 'public' });
    }
    const t = this.typeOf(v.name);
    const isConst = (v.parent.flags & ts.NodeFlags.Const) !== 0;
    const value = init ? ` = ${this.inFn({ isStatic: true, className: cls, returnType: null }, () => this.expr(init, t))}` : '';
    return `public static ${isConst ? 'final ' : ''}${this.jtype(t, v)} ${javaIdent(v.name.text)}${value};`;
  }

  // ---- Functions ----

  private inFn<R>(opts: { isStatic: boolean, className: string, returnType: T.Type | null }, g: () => R): R {
    const prev = this.fn;
    this.fn = {
      ...opts, scopes: [{ names: new Set() }], refs: new Set(), boxed: new Set(), unchecked: new Set(), temp: 0, switches: [],
    };
    try {
      return g();
    } finally {
      this.fn = prev;
    }
  }

  private emitFunction(node: T.SignatureDeclaration & { body?: T.Node }, o: {
    isStatic: boolean, className: string, name: string, vis: string, prologue?: string[], isCtor?: boolean,
    override?: boolean, isAbstract?: boolean,
  }): string {
    const sig = this.checker.getSignatureFromDeclaration(node)!;
    const ret = o.isCtor ? null : sig.getReturnType();
    return this.inFn({ isStatic: o.isStatic, className: o.className, returnType: ret }, () => {
      this.markRefs(node);
      const unpack: string[] = [];
      const params = node.parameters.map((p) => {
        const optional = !!p.questionToken || !!p.initializer;
        if (!ts.isIdentifier(p.name)) {
          const t = this.typeOf(p);
          const name = this.temp('p');
          if (node.body) unpack.push(...this.destructure(p.name, name, t));
          return {
            p, name, type: this.jtype(t, p, !!p.questionToken), optional, sym: null,
          };
        }
        const sym = this.checker.getSymbolAtLocation(p.name)!;
        const t = this.typeOf(p.name);
        const name = this.declareLocal(sym, p.name.text);
        return {
          p, name, type: this.jtype(t, p, !!p.questionToken), optional, sym,
        };
      });
      const firstOptional = params.findIndex((p) => p.optional);
      const retType = ret ? this.jtype(ret, node) : '';
      const typeParams = node.typeParameters?.length ? `<${node.typeParameters.map((p) => {
        const bound = p.constraint ? this.jtype(this.typeOf(p.constraint), p) : 'Object';
        const c = bound === 'Object' ? '' : ` extends ${bound}`;
        return p.name.text + c;
      }).join(', ')}> ` : '';
      const head = (ps: typeof params) => `${o.override ? '@Override\n' : ''}${o.vis} ${o.isStatic ? 'static ' : ''}${o.isAbstract ? 'abstract ' : ''}${typeParams}${o.isCtor ? '' : `${retType} `}${o.name}(${ps.map((p) => `${p.type} ${p.name}`).join(', ')})`;

      let body: string;
      if (!node.body) body = '';
      else {
        const refInit = params.filter((p) => p.sym && this.fn!.refs.has(p.sym));
        const pre = [...(o.prologue ?? []), ...unpack, ...refInit.map((p) => `${this.rt('Ref')}<${this.jtype(this.typeOf(p.p.name), p.p, true)}> ${p.name}$ref = new Ref<>(${p.name});`)];
        // A captured, reassigned parameter is read through its Ref from here on.
        for (const p of refInit) this.names.set(p.sym!, `${p.name}$ref`);
        if (ts.isBlock(node.body)) {
          const stmts = this.block(node.body.statements);
          body = [...pre, ...stmts].join('\n');
        } else {
          body = [...pre, ret && (ret.flags & ts.TypeFlags.Void) ? `${this.expr(node.body as T.Expression)};` : `return ${this.expr(node.body as T.Expression, ret ?? undefined)};`].join('\n');
        }
        for (const p of refInit) this.names.set(p.sym!, p.name);
      }
      const out: string[] = [];
      out.push(node.body ? `${head(params)} {\n${indent(body)}\n}` : `${head(params)};`);
      // Trailing optional parameters become overloads that pass the defaults.
      if (firstOptional >= 0 && node.body) {
        for (let n = params.length - 1; n >= firstOptional; n--) {
          if (!params.slice(n).every((p) => p.optional)) continue;
          const args = params.map((p, i) => {
            if (i < n) return p.name;
            return p.p.initializer ? this.expr(p.p.initializer, this.typeOf(p.p)) : 'null';
          });
          const call = o.isCtor ? `this(${args.join(', ')});` : `${retType === 'void' ? '' : 'return '}${o.name}(${args.join(', ')});`;
          out.push(`${head(params.slice(0, n))} {\n${indent(call)}\n}`);
        }
      }
      return out.join('\n\n');
    });
  }

  /** Finds locals that a nested function captures and that are assigned after their declaration. */
  private markRefs(fnNode: T.Node) {
    const assigned = new Set<T.Symbol>();
    const captured = new Set<T.Symbol>();
    const fnOf = (n: T.Node): T.Node => {
      let p = n.parent;
      while (p && !ts.isFunctionLike(p)) p = p.parent;
      return p;
    };
    const visit = (n: T.Node) => {
      if (ts.isIdentifier(n)) {
        const sym = this.checker.getSymbolAtLocation(n);
        const decl = sym?.valueDeclaration;
        if (sym && decl && (ts.isVariableDeclaration(decl) || ts.isParameter(decl)) && decl.getSourceFile() === n.getSourceFile()) {
          const declFn = fnOf(decl);
          if (declFn && fnOf(n) !== declFn && !(ts.isVariableDeclaration(decl) && decl.name === n) && !(ts.isParameter(decl) && decl.name === n)) {
            captured.add(sym);
          }
          const p = n.parent;
          const isWrite = (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
            && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment)
            || ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p))
              && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken));
          if (isWrite) assigned.add(sym);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(fnNode);
    for (const s of captured) if (assigned.has(s)) this.fn!.refs.add(s);
  }

  private declareLocal(sym: T.Symbol, name: string): string {
    const ctx = this.fn!;
    let jn = javaIdent(name);
    const taken = (x: string) => ctx.scopes.some((s) => s.names.has(x));
    if (taken(jn)) {
      let i = 1;
      while (taken(`${jn}$${i}`)) i++;
      jn = `${jn}$${i}`;
    }
    ctx.scopes[ctx.scopes.length - 1].names.add(jn);
    this.names.set(sym, jn);
    return jn;
  }

  private temp(prefix = 't') {
    const ctx = this.fn!;
    let jn: string;
    do jn = `$${prefix}${ctx.temp++}`; while (ctx.scopes.some((s) => s.names.has(jn)));
    ctx.scopes[ctx.scopes.length - 1].names.add(jn);
    return jn;
  }

  private scoped<R>(g: () => R): R {
    this.fn!.scopes.push({ names: new Set() });
    try {
      return g();
    } finally {
      this.fn!.scopes.pop();
    }
  }

  // ---- Statements ----

  private block(stmts: readonly T.Statement[]): string[] {
    return this.scoped(() => stmts.flatMap((s) => this.guard(s, () => this.stmt(s)) ?? [`/* UNSUPPORTED */`]));
  }

  private body(s: T.Statement): string {
    if (ts.isBlock(s)) return `{\n${indent(this.block(s.statements).join('\n'))}\n}`;
    return `{\n${indent(this.scoped(() => this.stmt(s)).join('\n'))}\n}`;
  }

  private stmt(s: T.Statement): string[] {
    if (ts.isBlock(s)) return [this.body(s)];
    if (ts.isEmptyStatement(s)) return [];
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.flatMap((d) => this.varDecl(d));
    if (ts.isReturnStatement(s)) {
      if (!s.expression) return ['return;'];
      return [`return ${this.expr(s.expression, this.fn!.returnType ?? undefined)};`];
    }
    if (ts.isIfStatement(s)) {
      let out = `if (${this.cond(s.expression)}) ${this.body(s.thenStatement)}`;
      if (s.elseStatement) {
        out += ts.isIfStatement(s.elseStatement) ? ` else ${this.stmt(s.elseStatement).join('\n')}` : ` else ${this.body(s.elseStatement)}`;
      }
      return [out];
    }
    if (ts.isExpressionStatement(s)) {
      const pr = this.promotionsOf(s).byStmt.get(s);
      return pr?.names ? this.promotedAdd(pr) : this.exprStmt(s.expression);
    }
    if (ts.isIterationStatement(s, false)) return this.promotedLoop(s, () => this.loopStmt(s));
    return this.otherStmt(s);
  }

  private loopStmt(s: T.IterationStatement): string[] {
    if (ts.isForStatement(s)) {
      return [this.scoped(() => {
        let init = '';
        this.intLoopCounter(s);
        if (s.initializer) {
          if (ts.isVariableDeclarationList(s.initializer)) {
            const decls = s.initializer.declarations.flatMap((d) => this.intDecl(d) ?? this.varDecl(d));
            if (decls.length !== 1) this.fail(s.initializer, 'For loop with several declarations');
            init = decls[0].replace(/;$/, '');
          } else init = this.expr(s.initializer);
        }
        const cond = s.condition ? this.cond(s.condition) : '';
        const inc = s.incrementor ? this.expr(s.incrementor) : '';
        return `for (${init}; ${cond}; ${inc}) ${this.body(s.statement)}`;
      })];
    }
    if (ts.isForOfStatement(s)) return [this.forOf(s)];
    if (ts.isWhileStatement(s)) return [`while (${this.cond(s.expression)}) ${this.body(s.statement)}`];
    if (ts.isDoStatement(s)) return [`do ${this.body(s.statement)} while (${this.cond(s.expression)});`];
    return this.fail(s, `Statement ${ts.SyntaxKind[s.kind]}`);
  }

  private otherStmt(s: T.Statement): string[] {
    if (ts.isBreakStatement(s)) {
      if (s.label) this.fail(s, 'Labelled break');
      const sw = this.enclosingBreakTarget(s);
      return sw ? [`break ${sw};`] : ['break;'];
    }
    if (ts.isContinueStatement(s)) {
      if (s.label) this.fail(s, 'Labelled continue');
      return ['continue;'];
    }
    if (ts.isThrowStatement(s)) {
      if (!this.isLibType(this.typeOf(s.expression), 'Error')) this.fail(s, 'Throwing a non-Error');
      return [`throw ${this.expr(s.expression)};`];
    }
    if (ts.isSwitchStatement(s)) return [this.switchStmt(s)];
    if (ts.isFunctionDeclaration(s)) this.fail(s, 'Nested function declaration');
    return this.fail(s, `Statement ${ts.SyntaxKind[s.kind]}`);
  }

  private enclosingBreakTarget(s: T.BreakStatement): string | null {
    let p: T.Node = s.parent;
    while (p) {
      if (ts.isIterationStatement(p, false)) return null;
      if (ts.isSwitchStatement(p)) return this.fn!.switches.find((x) => x.node === p)!.label;
      if (ts.isFunctionLike(p)) return null;
      p = p.parent;
    }
    return null;
  }

  /** Switches become labelled if chains, as JavaScript compares cases with === and allows any discriminant. */
  private switchStmt(s: T.SwitchStatement): string {
    const label = this.temp('switch');
    this.fn!.switches.push({ node: s, label });
    const disc = this.temp('s');
    const dt = this.typeOf(s.expression);
    const out: string[] = [`${this.jtype(dt, s.expression)} ${disc} = ${this.expr(s.expression)};`];
    const groups: { labels: T.Expression[], isDefault: boolean, stmts: readonly T.Statement[] }[] = [];
    let pending: T.Expression[] = [];
    let pendingDefault = false;
    for (const c of s.caseBlock.clauses) {
      if (ts.isDefaultClause(c)) pendingDefault = true;
      else pending.push(c.expression);
      if (c.statements.length) {
        groups.push({ labels: pending, isDefault: pendingDefault, stmts: c.statements });
        pending = [];
        pendingDefault = false;
      }
    }
    if (pending.length || pendingDefault) groups.push({ labels: pending, isDefault: pendingDefault, stmts: [] });
    groups.forEach((g, i) => {
      const last = g.stmts[g.stmts.length - 1];
      const ends = !last || ts.isBreakStatement(last) || ts.isReturnStatement(last) || ts.isThrowStatement(last) || ts.isContinueStatement(last);
      if (!ends && i < groups.length - 1) this.fail(s, 'Switch case that falls through');
    });
    const branches: string[] = [];
    let def: string | null = null;
    for (const g of groups) {
      const stmts = g.stmts.length && ts.isBreakStatement(g.stmts[g.stmts.length - 1]) && !(g.stmts[g.stmts.length - 1] as T.BreakStatement).label
        ? g.stmts.slice(0, -1) : g.stmts;
      const body = `{\n${indent(this.block(stmts).join('\n'))}\n}`;
      if (g.isDefault) {
        if (g.labels.length) this.fail(s, 'Default clause sharing a body with cases');
        def = body;
      } else {
        const conds = g.labels.map((l) => this.equality(disc, dt, l, false));
        branches.push(`if (${conds.join(' || ')}) ${body}`);
      }
    }
    let chain = branches.join(' else ');
    if (def) chain = chain ? `${chain} else ${def}` : def;
    out.push(chain);
    this.fn!.switches.pop();
    return `${label}: {\n${indent(out.join('\n'))}\n}`;
  }

  private forOf(s: T.ForOfStatement): string {
    return this.scoped(() => {
      const it = s.expression;
      const itType = this.typeOf(it);
      if (!ts.isVariableDeclarationList(s.initializer) || s.initializer.declarations.length !== 1) {
        this.fail(s, 'For-of without a single declaration');
      }
      const d = (s.initializer as T.VariableDeclarationList).declarations[0];
      if (ts.isCallExpression(it) && ts.isPropertyAccessExpression(it.expression) && ts.isIdentifier(it.expression.expression)
        && it.expression.expression.text === 'Object' && ['keys', 'entries'].includes(it.expression.name.text)) {
        this.consumedOnly.add(it);
      }
      // Map.entries() / Object.entries() style iteration over a JsMap.
      if (ts.isCallExpression(it) && ts.isPropertyAccessExpression(it.expression)
        && this.isMap(this.typeOf(it.expression.expression)) && ['entries', 'keys', 'values'].includes(it.expression.name.text)) {
        const m = this.expr(it.expression.expression);
        const [kt, vt] = this.typeArgs(this.nonNullable(this.typeOf(it.expression.expression)));
        const kind = it.expression.name.text;
        if (kind === 'entries') {
          const e = this.temp('e');
          const entry = `${this.use('java.util.Map')}.Entry<${this.jtype(kt, it, true)}, ${this.jtype(vt, it, true)}>`;
          const binds = this.bindPattern(d.name, [`${e}.getKey()`, `${e}.getValue()`], [kt, vt]);
          return `for (${entry} ${e} : ${m}.entrySet()) {\n${indent([...binds, ...this.loopBody(s.statement)].join('\n'))}\n}`;
        }
        const et = kind === 'keys' ? kt : vt;
        const src = kind === 'keys' ? `${m}.keySet()` : `${m}.values()`;
        return this.simpleForOf(d, et, src, s);
      }
      if (this.isArray(itType)) {
        const et = this.typeArgs(this.nonNullable(itType))[0];
        return this.arrayForOf(d, et, it, s);
      }
      const typedEntries = ts.isCallExpression(it) && ts.isPropertyAccessExpression(it.expression) && !it.arguments.length
        && this.isFloat64Array(this.typeOf(it.expression.expression)) && ['entries', 'keys', 'values'].includes(it.expression.name.text);
      if (typedEntries || this.isFloat64Array(itType)) return this.typedArrayForOf(s, d, typedEntries ? (it as T.CallExpression) : null);
      return this.fail(s, 'For-of over a non-array');
    });
  }

  /** A for-of over a Float64Array or its entries(), keys() or values(), which reads the elements live, by index. */
  private typedArrayForOf(s: T.ForOfStatement, d: T.VariableDeclaration, call: T.CallExpression | null): string {
    const arrNode = call ? ((call.expression as T.PropertyAccessExpression).expression) : s.expression;
    const kind = call ? (call.expression as T.PropertyAccessExpression).name.text : 'values';
    const out: string[] = [];
    let arr = this.expr(arrNode);
    if (!this.isPure(arrNode)) {
      const tmp = this.temp('a');
      out.push(`${this.rt('Float64Array')} ${tmp} = ${arr};`);
      arr = tmp;
    }
    const i = this.temp('i');
    let binds: string[];
    const indexBinding = kind === 'keys' ? d : kind === 'entries' && ts.isArrayBindingPattern(d.name) ? d.name.elements[0] : undefined;
    const intIndex = indexBinding && !ts.isOmittedExpression(indexBinding) && ts.isIdentifier(indexBinding.name)
      ? this.checker.getSymbolAtLocation(indexBinding.name)! : null;
    if (intIndex && this.onlyWrittenBy(intIndex, s, undefined)) this.intLocals.set(intIndex, [0, Converter.INT_MAX - 9]);
    const indexValue = intIndex && this.intLocals.has(intIndex) ? i : `(double) ${i}`;
    if (kind === 'entries') {
      if (!ts.isArrayBindingPattern(d.name)) this.fail(d, 'Typed array entry without a binding pattern');
      const els = (d.name as T.ArrayBindingPattern).elements;
      binds = this.bindPattern(d.name, [indexValue, `${arr}.get(${i})`], els.map((el) => this.typeOf(el)));
      if (indexValue === i) binds[0] = binds[0].replace(/^double /, 'int ');
    } else {
      const value = kind === 'keys' ? indexValue : `${arr}.get(${i})`;
      if (!ts.isIdentifier(d.name)) this.fail(d, 'Destructured typed array element');
      const name = this.declareLocal(this.checker.getSymbolAtLocation(d.name)!, (d.name as T.Identifier).text);
      binds = [`${value === i ? 'int' : 'double'} ${name} = ${value};`];
    }
    const valueName = kind === 'keys' ? undefined
      : kind === 'entries' ? (d.name as T.ArrayBindingPattern).elements[1] : d;
    const skipZeros = valueName && !ts.isOmittedExpression(valueName) && ts.isIdentifier(valueName.name)
      && this.skipsZeros(s.statement, this.checker.getSymbolAtLocation(valueName.name)!);
    const loop = skipZeros
      ? `for (int ${i} = ${arr}.nextNonZero(0); ${i} < ${arr}.length(); ${i} = ${arr}.nextNonZero(${i} + 1))`
      : `for (int ${i} = 0; ${i} < ${arr}.length(); ${i}++)`;
    out.push(`${loop} {\n${indent([...binds, ...this.loopBody(s.statement)].join('\n'))}\n}`);
    return out.join('\n');
  }

  /** Whether a loop body does nothing when `v` is ±0: pure declarations, then `if (v === 0) continue;`. */
  private skipsZeros(body: T.Statement, v: T.Symbol): boolean {
    if (!ts.isBlock(body)) return false;
    for (const st of body.statements) {
      if (ts.isVariableStatement(st)) {
        if (!st.declarationList.declarations.every((dd) => ts.isIdentifier(dd.name) && (!dd.initializer || this.isSideEffectFree(dd.initializer)))) return false;
        continue;
      }
      if (!ts.isIfStatement(st) || st.elseStatement) return false;
      const then = ts.isBlock(st.thenStatement) && st.thenStatement.statements.length === 1
        ? st.thenStatement.statements[0] : st.thenStatement;
      if (!ts.isContinueStatement(then) || then.label) return false;
      const c = st.expression;
      if (!ts.isBinaryExpression(c) || c.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false;
      const isV = (x: T.Expression) => ts.isIdentifier(x) && this.checker.getSymbolAtLocation(x) === v;
      const isZero = (x: T.Expression) => ts.isNumericLiteral(x) && Number(x.text) === 0;
      return (isV(c.left) && isZero(c.right)) || (isZero(c.left) && isV(c.right));
    }
    return false;
  }

  /** Pure reads that cannot throw: no calls, getters, or property reads of possibly-nullish values. */
  private isSideEffectFree(e: T.Expression): boolean {
    if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword || ts.isLiteralExpression(e)
      || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
    if (ts.isParenthesizedExpression(e)) return this.isSideEffectFree(e.expression);
    if (ts.isConditionalExpression(e)) {
      return this.isSideEffectFree(e.condition) && this.isSideEffectFree(e.whenTrue) && this.isSideEffectFree(e.whenFalse);
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      const primitive = (x: T.Expression) => (this.typeOf(x).flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike)) !== 0;
      return op >= ts.SyntaxKind.FirstBinaryOperator && op <= ts.SyntaxKind.LastBinaryOperator
        && !(op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment)
        && op !== ts.SyntaxKind.CommaToken && op !== ts.SyntaxKind.InKeyword && op !== ts.SyntaxKind.InstanceOfKeyword
        && primitive(e.left) && primitive(e.right) && this.isSideEffectFree(e.left) && this.isSideEffectFree(e.right);
    }
    const definite = (x: T.Expression) => !this.typeOf(x).isUnion() || this.nonNullable(this.typeOf(x)) === this.typeOf(x);
    if (ts.isPropertyAccessExpression(e)) {
      return !e.questionDotToken && !this.isGetter(e) && definite(e.expression) && this.isSideEffectFree(e.expression);
    }
    if (ts.isElementAccessExpression(e)) {
      return !e.questionDotToken && this.isArray(this.typeOf(e.expression)) && definite(e.expression)
        && this.isSideEffectFree(e.expression) && this.isSideEffectFree(e.argumentExpression);
    }
    return false;
  }

  /** A for-of over an array, which like JavaScript's array iterator reads the length and each element live, by index. */
  private arrayForOf(d: T.VariableDeclaration, et: T.Type, it: T.Expression, s: T.ForOfStatement) {
    const arr = this.temp('a');
    const i = this.temp('i');
    const head = `var ${arr} = ${this.expr(it)};\nfor (int ${i} = 0; ${i} < ${arr}.size(); ${i}++)`;
    if (ts.isIdentifier(d.name)) {
      const sym = this.checker.getSymbolAtLocation(d.name)!;
      const name = this.declareLocal(sym, d.name.text);
      const bind = `${this.jtype(et, d, false)} ${name} = ${arr}.get(${i});`;
      return `${head} {\n${indent([bind, ...this.loopBody(s.statement)].join('\n'))}\n}`;
    }
    const tmp = this.temp('x');
    const binds = this.destructure(d.name, tmp, et);
    const bind = `${this.jtype(et, d)} ${tmp} = ${arr}.get(${i});`;
    return `${head} {\n${indent([bind, ...binds, ...this.loopBody(s.statement)].join('\n'))}\n}`;
  }

  private simpleForOf(d: T.VariableDeclaration, et: T.Type, src: string, s: T.ForOfStatement) {
    if (ts.isIdentifier(d.name)) {
      const sym = this.checker.getSymbolAtLocation(d.name)!;
      const name = this.declareLocal(sym, d.name.text);
      return `for (${this.jtype(et, d, false)} ${name} : ${src}) ${this.body(s.statement)}`;
    }
    const tmp = this.temp('x');
    const binds = this.destructure(d.name, tmp, et);
    return `for (${this.jtype(et, d)} ${tmp} : ${src}) {\n${indent([...binds, ...this.loopBody(s.statement)].join('\n'))}\n}`;
  }

  private loopBody(s: T.Statement): string[] {
    return ts.isBlock(s) ? this.block(s.statements) : this.scoped(() => this.stmt(s));
  }

  private bindPattern(name: T.BindingName, values: string[], types: readonly T.Type[]): string[] {
    if (!ts.isArrayBindingPattern(name)) this.fail(name, 'Binding pattern');
    return (name as T.ArrayBindingPattern).elements.flatMap((el, i) => {
      if (ts.isOmittedExpression(el)) return [];
      if (!ts.isIdentifier(el.name)) this.fail(el, 'Nested binding pattern');
      const sym = this.checker.getSymbolAtLocation(el.name)!;
      const jn = this.declareLocal(sym, (el.name as T.Identifier).text);
      return [`${this.jtype(types[i], el)} ${jn} = ${values[i]};`];
    });
  }

  /** Bindings for `const [a, b] = x` and `const { a, b } = x`, reading from the Java expression `src`. */
  private destructure(name: T.BindingName, src: string, t: T.Type): string[] {
    if (ts.isArrayBindingPattern(name)) {
      if (this.isTuple(t)) {
        const els = this.typeArgs(this.nonNullable(t));
        return this.bindPattern(name, els.map((_, i) => `${src}.e${i}`), els);
      }
      if (this.isArray(t)) {
        const et = this.typeArgs(this.nonNullable(t))[0];
        return this.bindPattern(name, name.elements.map((_, i) => `${this.rt('JsArray')}.get(${src}, ${i})`), name.elements.map(() => et));
      }
      return this.fail(name, 'Array destructuring of a non-array');
    }
    if (ts.isObjectBindingPattern(name)) {
      return name.elements.flatMap((el) => {
        if (el.dotDotDotToken || !ts.isIdentifier(el.name)) this.fail(el, 'Object binding element');
        const key = el.propertyName ? el.propertyName.getText() : (el.name as T.Identifier).text;
        const sym = this.checker.getSymbolAtLocation(el.name)!;
        const jn = this.declareLocal(sym, (el.name as T.Identifier).text);
        const et = this.typeOf(el.name);
        const value = `${src}.${javaIdent(key)}`;
        const withDefault = el.initializer ? `${this.rt('Js')}.coalesce(${value}, ${this.expr(el.initializer, et)})` : value;
        return [`${this.jtype(et, el)} ${jn} = ${withDefault};`];
      });
    }
    return this.fail(name, 'Binding');
  }

  /** Whether TypeScript gives the local an evolving type, from `let x;` or `const xs = [];`, set by later writes. */
  private isEvolving(d: T.VariableDeclaration, t: T.Type) {
    if (d.type) return false;
    if (!d.initializer) return (t.flags & ts.TypeFlags.Any) !== 0;
    return ts.isArrayLiteralExpression(d.initializer) && !d.initializer.elements.length && this.isArray(t)
      && (this.typeArgs(this.nonNullable(t))[0].flags & (ts.TypeFlags.Any | ts.TypeFlags.Never)) !== 0;
  }

  /** The type an evolving local settles on: the one TypeScript gives every read of it, and every value written to it. */
  private evolvedType(d: T.VariableDeclaration, sym: T.Symbol): T.Type {
    let scope: T.Node = d;
    while (scope.parent && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
    const found: T.Type[] = [];
    const settled = (t: T.Type) => !(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never))
      && !(this.isArray(t) && this.typeArgs(this.nonNullable(t))[0].flags & (ts.TypeFlags.Any | ts.TypeFlags.Never));
    const visit = (n: T.Node) => {
      if (ts.isIdentifier(n) && n !== d.name && this.valueSymbol(n) === sym) {
        const p = n.parent;
        const isWrite = ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        const t = isWrite ? this.checker.getBaseTypeOfLiteralType(this.typeOf(p.right)) : this.typeOf(n);
        if (settled(t)) found.push(t);
      }
      ts.forEachChild(n, visit);
    };
    visit(scope);
    if (!found.length) this.fail(d, 'Local with an implicit any type');
    const jts = new Set(found.map((t) => this.jtype(t, d, true)));
    if (jts.size > 1) this.fail(d, `Local whose type evolves through ${[...jts].join(', ')}`);
    return found.find((t) => this.isNullable(t)) ?? found[0];
  }

  /** The declaration of an int local, `init` its initializer as Java int code. */
  private intDecl(d: T.VariableDeclaration, init?: string): string[] | null {
    if (!ts.isIdentifier(d.name)) return null;
    const sym = this.checker.getSymbolAtLocation(d.name)!;
    if (!this.intLocals.has(sym)) return null;
    const value = init ?? this.intForm(d.initializer!)!.code;
    return [`int ${this.declareLocal(sym, d.name.text)} = ${value};`];
  }

  private varDecl(d: T.VariableDeclaration): string[] {
    let t = this.typeOf(d.name);
    if (!ts.isIdentifier(d.name)) {
      if (!d.initializer) this.fail(d, 'Destructuring without an initializer');
      const init = d.initializer!;
      const it = this.typeOf(init);
      const simple = ts.isIdentifier(init) || ts.isPropertyAccessExpression(init) && !ts.isOptionalChain(init);
      if (simple && ts.isObjectBindingPattern(d.name)) return this.destructure(d.name, this.expr(init), it);
      const tmp = this.temp('d');
      return [`${this.jtype(it, d)} ${tmp} = ${this.expr(init, it)};`, ...this.destructure(d.name, tmp, it)];
    }
    const sym = this.checker.getSymbolAtLocation(d.name)!;
    if (this.isEvolving(d, t)) t = this.evolvedType(d, sym);
    const name = this.declareLocal(sym, d.name.text);
    const isConst = (d.parent.flags & ts.NodeFlags.Const) !== 0;
    if (d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) && !isConst) {
      this.fail(d, 'Reassignable local function');
    }
    if (this.fn!.refs.has(sym)) {
      const loop = d.parent.parent;
      if ((ts.isForStatement(loop) || ts.isForOfStatement(loop) || ts.isForInStatement(loop)) && this.capturedPastIteration(loop, sym)) {
        this.fail(d, 'Loop variable captured by a closure that may outlive its iteration');
      }
      const jt = this.jtype(t, d, true);
      return [`${this.rt('Ref')}<${jt}> ${name} = new Ref<>(${d.initializer ? this.expr(d.initializer, t) : 'null'});`];
    }
    if (t.flags & ts.TypeFlags.Any) this.fail(d, 'Local with an implicit any type');
    const unchecked = !!d.initializer && this.isUncheckedRead(d.initializer);
    if (unchecked) {
      this.fn!.boxed.add(sym);
      this.fn!.unchecked.add(sym);
    }
    const jt = this.jtype(t, d, unchecked);
    // Undefined until it is assigned, which Java must see before it is read.
    if (!d.initializer) return [this.isNullable(t) ? `${jt} ${name} = null;` : `${jt} ${name};`];
    return [`${jt} ${name} = ${this.expr(d.initializer, t)};`];
  }

  private exprStmt(e: T.Expression): string[] {
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      const c = this.cond(e.left);
      return [`if (${e.operatorToken.kind === ts.SyntaxKind.BarBarToken ? `!(${c})` : c}) {\n${indent(this.exprStmt(e.right).join('\n'))}\n}`];
    }
    if (ts.isOptionalChain(e) && !this.chainInner.has(e)) {
      const { base, path } = this.chainParts(e);
      if (this.isPure(base)) return [`if (${this.expr(base)} != null) {\n${indent(`${this.plainChain(e, path)};`)}\n}`];
    }
    if (ts.isParenthesizedExpression(e)) return this.exprStmt(e.expression);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && (ts.isArrayLiteralExpression(e.left) || ts.isObjectLiteralExpression(e.left))) {
      const rt = this.typeOf(e.right);
      const tmp = this.temp('d');
      return [`${this.jtype(rt, e.right)} ${tmp} = ${this.expr(e.right, rt)};`, ...this.assignPattern(e.left, tmp, rt)];
    }
    this.stmtExprs.add(e);
    // An element updated in place is read and written, so its object and key are evaluated once, first.
    const updated = this.updatedElement(e);
    const pre: string[] = [];
    const hoisted: T.Node[] = [];
    if (updated) {
      for (const n of ts.isElementAccessExpression(updated) ? [updated.expression, updated.argumentExpression] : [updated.expression]) {
        if (this.isPure(n)) continue;
        const tmp = this.temp('t');
        pre.push(`${this.jtype(this.typeOf(n), n)} ${tmp} = ${this.expr(n)};`);
        this.subst.set(n, tmp);
        hoisted.push(n);
      }
    }
    let code: string;
    try {
      code = this.expr(e);
    } finally {
      this.stmtExprs.delete(e);
      hoisted.forEach((n) => this.subst.delete(n));
    }
    if (pre.length) return [...pre, `${code};`];
    const ok = ts.isCallExpression(e) || ts.isNewExpression(e) || ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment || ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e);
    if (!ok) this.fail(e, 'Expression statement');
    return [`${code};`];
  }

  // ---- Expressions ----

  /** A boolean Java expression for a condition, with JavaScript truthiness. */
  cond(e: T.Expression): string {
    const t = this.typeOf(e);
    if (ts.isParenthesizedExpression(e)) return `(${this.cond(e.expression)})`;
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return this.not(e.operand);
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return `${this.cond(e.left)} && ${this.cond(e.right)}`;
      if (k === ts.SyntaxKind.BarBarToken) return `${this.cond(e.left)} || ${this.cond(e.right)}`;
    }
    if (this.isBool(t) && !this.mayBeNull(e)) return this.expr(e);
    if (this.isObjectLike(t)) return `${this.paren(e)} != null`;
    return `${this.rt('Js')}.truthy(${this.expr(e)})`;
  }

  /** `!e` as a Java condition. */
  private not(e: T.Expression): string {
    if (this.isObjectLike(this.typeOf(e)) && !ts.isParenthesizedExpression(e)) return `${this.paren(e)} == null`;
    const c = this.cond(e);
    return /^[\w$.]+(\(.*\))?$/s.test(c) && !c.includes(' ') ? `!${c}` : `!(${c})`;
  }

  private isObjectLike(t: T.Type) {
    const ps = this.parts(t);
    return ps.length > 0 && ps.every((p) => (p.flags & ts.TypeFlags.Object) !== 0);
  }

  /** Whether the Java value can be null, which `?.` allows even where TypeScript's type says otherwise. */
  private mayBeNull(e: T.Expression): boolean {
    if (ts.isParenthesizedExpression(e)) return this.mayBeNull(e.expression);
    return this.isNullable(this.typeOf(e)) || (ts.isOptionalChain(e) && !this.chainInner.has(e)) || this.isUncheckedRead(e);
  }

  /**
   * A number or boolean that TypeScript types as always there but that can be undefined: an element of an array or of
   * a type with an index signature, or a local holding one.
   */
  private isUncheckedRead(e: T.Expression): boolean {
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    const t = this.typeOf(e);
    if (!(this.isNum(t) || this.isBool(t)) || this.isNullable(t)) return false;
    if (ts.isIdentifier(e)) {
      const sym = this.valueSymbol(e);
      return !!sym && !!this.fn?.unchecked.has(sym);
    }
    let objT: T.Type;
    if (ts.isElementAccessExpression(e)) {
      objT = this.typeOf(e.expression);
      if (this.isTuple(objT) || this.isFloat64Array(objT) || this.isProcessEnv(e.expression)) return false;
    } else if (ts.isPropertyAccessExpression(e)) {
      objT = this.typeOf(e.expression);
      if (this.isProcessEnv(e.expression) || !this.isRecord(objT)) return false;
    } else return false;
    return this.checker.getIndexInfosOfType(this.nonNullable(objT)).length > 0;
  }

  /** Whether the expression's consumer handles an undefined unchecked read itself, rather than as NaN or false. */
  private keepsUndefined(e: T.Expression, expected?: T.Type): boolean {
    if (expected && this.isNullable(expected)) return true;
    let n: T.Node = e;
    while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
    const p = n.parent;
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken].includes(k) || (k === ts.SyntaxKind.QuestionQuestionToken && p.left === n);
    }
    if (ts.isVariableDeclaration(p)) return p.initializer === n && ts.isIdentifier(p.name);
    return ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isTypeAssertionExpression(p) || ts.isTypeOfExpression(p);
  }

  /** An unchecked read used as a number reads as NaN, and as a boolean as false, as undefined does in JavaScript. */
  private checkedRead(e: T.Expression, raw: string, expected?: T.Type): string {
    if (!this.isUncheckedRead(e) || this.keepsUndefined(e, expected)) return raw;
    return `${this.rt('Js')}.${this.isNum(this.typeOf(e)) ? 'num' : 'bool'}(${raw})`;
  }

  private paren(e: T.Expression) {
    const c = this.expr(e);
    return ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isElementAccessExpression(e)
      || ts.isParenthesizedExpression(e) || e.kind === ts.SyntaxKind.ThisKeyword ? c : `(${c})`;
  }

  /** Whether the Java expression for a number or boolean is a primitive rather than a boxed value. */
  private isPrimitive(e: T.Expression): boolean {
    if (ts.isParenthesizedExpression(e)) return this.isPrimitive(e.expression);
    if (ts.isNumericLiteral(e) || ts.isBinaryExpression(e) || ts.isPrefixUnaryExpression(e)) return true;
    if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
    if (ts.isIdentifier(e)) {
      const sym = this.checker.getSymbolAtLocation(e);
      return !!sym && !this.fn?.boxed.has(sym) && !this.fn?.refs.has(sym) && !this.isNullable(this.typeOf(e));
    }
    if (ts.isPropertyAccessExpression(e) && !ts.isOptionalChain(e)) {
      const sym = this.checker.getSymbolAtLocation(e.name);
      const d = sym?.valueDeclaration;
      return !!d && this.isEngineFile(d.getSourceFile()) && !this.isNullable(this.typeOf(e))
        && !(ts.isPropertySignature(d) && d.questionToken) && !(ts.isPropertyDeclaration(d) && d.questionToken);
    }
    return false;
  }

  /** `a === b` for a Java expression `a` of type `at` and a TypeScript expression `b`. */
  private equality(a: string, at: T.Type, bNode: T.Expression, negate: boolean, aNode?: T.Expression): string {
    const bt = this.typeOf(bNode);
    if (isNullLit(bNode)) {
      // A Java primitive is never null, though JavaScript may give undefined where TypeScript's type says otherwise.
      if (aNode && (this.isNum(at) || this.isBool(at)) && this.isPrimitive(aNode)) {
        if (!this.isPure(aNode)) this.fail(aNode, 'Comparing an impure non-nullable value with null');
        return negate ? 'true' : 'false';
      }
      return `${a} ${negate ? '!=' : '=='} null`;
    }
    if (aNode && isNullLit(aNode)) return `${this.expr(bNode)} ${negate ? '!=' : '=='} null`;
    const b = this.expr(bNode);
    const not = negate ? '!' : '';
    if (this.isOpaque(at) || this.isOpaque(bt)) {
      if (ts.isStringLiteralLike(bNode)) return `${not}${b}.equals(${a})`;
      return `${not}${this.rt('Js')}.same(${a}, ${b})`;
    }
    if ((this.isNum(at) && this.isNum(bt)) || (this.isBool(at) && this.isBool(bt))) {
      const nullable = this.isNullable(at) || this.isNullable(bt) || (!!aNode && this.isUncheckedRead(aNode)) || this.isUncheckedRead(bNode);
      const prim = (aNode ? this.isPrimitive(aNode) : !this.isNullable(at)) || this.isPrimitive(bNode);
      if (!nullable && prim) return `${a} ${negate ? '!=' : '=='} ${b}`;
      if (!nullable) return `${not}${this.rt('Js')}.eq(${a}, ${b})`;
      return `${not}${this.rt('Js')}.same(${a}, ${b})`;
    }
    if (this.isStr(at) || this.isStr(bt)) {
      if (ts.isStringLiteralLike(bNode)) return `${not}${b}.equals(${a})`;
      if (aNode && ts.isStringLiteralLike(aNode)) return `${not}${a}.equals(${b})`;
      return `${not}${this.use('java.util.Objects')}.equals(${a}, ${b})`;
    }
    if (this.isBigInt(at)) return `${not}${a}.equals(${b})`;
    return `${a} ${negate ? '!=' : '=='} ${b}`;
  }

  /** Whether evaluating the expression twice is safe and cheap. */
  /** The map and key of `m.get(k)` on a JsNumberMap, when the default it is or'd with is a number. */
  private numberMapGet(e: T.Expression, dflt: T.Expression): [string, string] | null {
    let c = e;
    while (ts.isParenthesizedExpression(c)) c = c.expression;
    if (!ts.isCallExpression(c) || !ts.isPropertyAccessExpression(c.expression) || c.expression.name.text !== 'get'
      || c.expression.questionDotToken || c.arguments.length !== 1 || !this.isNumberMap(this.typeOf(c.expression.expression))
      || !this.isNum(this.typeOf(dflt))) return null;
    return [this.paren(c.expression.expression), this.expr(c.arguments[0])];
  }

  private isPure(e: T.Expression): boolean {
    if (this.subst.has(e)) return true;
    if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword || ts.isLiteralExpression(e)) return true;
    if (ts.isPropertyAccessExpression(e)) return !this.isGetter(e) && this.isPure(e.expression);
    if (ts.isElementAccessExpression(e)) return this.isPure(e.expression) && this.isPure(e.argumentExpression);
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return this.isPure(e.expression);
    return false;
  }

  private isGetter(e: T.PropertyAccessExpression) {
    const sym = this.checker.getSymbolAtLocation(e.name);
    return !!sym?.declarations?.some((d) => ts.isGetAccessorDeclaration(d));
  }

  private chainInner = new Set<T.Node>();

  /** `Object.keys/entries(x)` calls that only a for-of reads, which may share a record's cached, read-only list. */
  private consumedOnly = new Set<T.Node>();

  /** Expressions emitted as statements, whose value is unused. */
  private stmtExprs = new Set<T.Node>();

  private subst = new Map<T.Node, string>();

  private chainParts(e: T.Expression) {
    let q: any = e;
    const path: T.Node[] = [];
    for (;;) {
      path.push(q);
      if (q.questionDotToken) break;
      q = q.expression;
    }
    return { base: q.expression as T.Expression, path };
  }

  /** The chain with its `?.` read as `.`, for use once the base is known not to be null. */
  private plainChain(e: T.Expression, path: T.Node[], expected?: T.Type) {
    path.forEach((n) => this.chainInner.add(n));
    try {
      return this.expr(e, expected);
    } finally {
      path.forEach((n) => this.chainInner.delete(n));
    }
  }

  /** `a?.b.c` becomes `(a == null ? null : a.b.c)`. */
  private optionalChain(e: T.Expression, expected?: T.Type): string {
    const { base, path } = this.chainParts(e);
    const b = this.expr(base);
    if (this.isPure(base)) return `(${b} == null ? null : ${this.plainChain(e, path, expected)})`;
    const v = this.temp('o');
    this.subst.set(base, v);
    try {
      return `${this.rt('Js')}.opt(${b}, ${v} -> ${this.plainChain(e, path, expected)})`;
    } finally {
      this.subst.delete(base);
    }
  }

  expr(e: T.Expression, expected?: T.Type): string {
    const s = this.subst.get(e);
    if (s) return s;
    if (ts.isOptionalChain(e) && !this.chainInner.has(e)) return this.optionalChain(e, expected);
    if (ts.isParenthesizedExpression(e)) return `(${this.expr(e.expression, expected)})`;
    if (ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) {
      const inner = this.typeOf(e.expression);
      // An undefined that is asserted to be a number reads as NaN in arithmetic, and d3 skips both.
      if (this.isNum(inner) && this.mayBeNull(e.expression) && !this.isNullable(this.typeOf(e))) {
        return `${this.rt('Js')}.num(${this.expr(e.expression)})`;
      }
      // A literal asserted to a type is built as that type.
      let lit: T.Expression = e.expression;
      while (ts.isParenthesizedExpression(lit)) lit = lit.expression;
      // So is a JSON file's value.
      const json = ts.isIdentifier(lit) && !ts.isNonNullExpression(e) && !ts.isSatisfiesExpression(e) ? this.jsonImport(this.valueSymbol(lit)) : null;
      if (json) return this.jsonValue(json, this.typeOf(e), e);
      const asserted = (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e))
        && (ts.isObjectLiteralExpression(lit) || ts.isArrayLiteralExpression(lit));
      return this.expr(e.expression, asserted ? this.typeOf(e) : expected);
    }
    if (ts.isTypeOfExpression(e)) return `${this.rt('Js')}.typeOf(${this.expr(e.expression)})`;
    if (ts.isNumericLiteral(e)) return javaNumber(Number(e.text));
    if (ts.isBigIntLiteral(e)) return `${this.rt('JsBigInt')}.valueOf(${e.text.replace(/n$/, '')}L)`;
    if (ts.isStringLiteralLike(e)) return javaString(e.text);
    if (ts.isTemplateExpression(e)) return this.template(e);
    if (e.kind === ts.SyntaxKind.TrueKeyword) return 'true';
    if (e.kind === ts.SyntaxKind.FalseKeyword) return 'false';
    if (e.kind === ts.SyntaxKind.NullKeyword) return 'null';
    if (e.kind === ts.SyntaxKind.ThisKeyword) return this.fn?.isStatic ? this.fn.className : 'this';
    if (e.kind === ts.SyntaxKind.SuperKeyword) return 'super';
    if (ts.isIdentifier(e)) {
      const sym = this.valueSymbol(e);
      if (sym && this.intLocals.has(sym)) return `(double) ${this.names.get(sym)}`;
      return this.checkedRead(e, this.narrowed(e, this.identifier(e)), expected);
    }
    if (ts.isPropertyAccessExpression(e)) return this.checkedRead(e, this.narrowed(e, this.propertyAccess(e)), expected);
    if (ts.isElementAccessExpression(e)) return this.checkedRead(e, this.elementAccess(e), expected);
    if (ts.isCallExpression(e)) return this.call(e);
    if (ts.isNewExpression(e)) return this.newExpr(e);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return this.lambda(e, expected ?? this.checker.getContextualType(e));
    if (ts.isArrayLiteralExpression(e)) return this.arrayLiteral(e, expected);
    if (ts.isObjectLiteralExpression(e)) return this.objectLiteral(e, expected);
    if (ts.isConditionalExpression(e)) {
      return `${this.cond(e.condition)} ? ${this.expr(e.whenTrue, expected)} : ${this.expr(e.whenFalse, expected)}`;
    }
    if (ts.isPrefixUnaryExpression(e)) return this.prefix(e);
    if (ts.isPostfixUnaryExpression(e)) {
      const updated = this.updatedElement(e);
      if (updated) {
        if (!this.stmtExprs.has(e)) this.fail(e, 'Postfix update of an element used as a value');
        return this.updateElement(e, updated, e.operator, null);
      }
      const op = e.operator === ts.SyntaxKind.PlusPlusToken ? '++' : '--';
      return `${this.lvalue(e.operand)}${op}`;
    }
    if (ts.isBinaryExpression(e)) return this.binary(e, expected);
    return this.fail(e, `Expression ${ts.SyntaxKind[e.kind]}`);
  }

  /** A value whose declared Java type is Object, cast to the type TypeScript has narrowed it to here. */
  /** The symbol an identifier reads, which for a shorthand property `{ x }` is the variable x. */
  private valueSymbol(e: T.Identifier) {
    const p = e.parent;
    if (ts.isShorthandPropertyAssignment(p) && p.name === e) return this.checker.getShorthandAssignmentValueSymbol(p);
    return this.checker.getSymbolAtLocation(e);
  }

  private narrowed(e: T.Identifier | T.PropertyAccessExpression, code: string): string {
    let sym = ts.isIdentifier(e) ? this.valueSymbol(e) : this.checker.getSymbolAtLocation(e.name);
    if (!sym || code === 'null') return code;
    if (sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
    if (!(sym.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Property))) return code;
    if (!this.isOpaque(this.checker.getTypeOfSymbol(sym))) return code;
    const t = this.typeOf(e);
    if (this.isOpaque(t)) return code;
    let jt: string;
    try {
      jt = this.jtype(t, e);
    } catch (err) {
      if (err instanceof Unsupported) return code;
      throw err;
    }
    return jt === 'Object' ? code : `((${jt}) ${code})`;
  }

  private template(e: T.TemplateExpression): string {
    const parts: string[] = [];
    if (e.head.text) parts.push(javaString(e.head.text));
    for (const span of e.templateSpans) {
      parts.push(this.toStr(span.expression));
      if (span.literal.text) parts.push(javaString(span.literal.text));
    }
    if (!parts.length) return '""';
    if (!parts[0].startsWith('"') && !parts[0].startsWith(`${this.rt('Js')}.str(`)) parts.unshift('""');
    return parts.join(' + ');
  }

  /** String(x) with JavaScript formatting. */
  private toStr(e: T.Expression): string {
    const t = this.typeOf(e);
    if (this.isStr(t) && !this.isNullable(t)) return this.paren(e);
    return `${this.rt('Js')}.str(${this.expr(e)})`;
  }

  private identifier(e: T.Identifier): string {
    if (e.text === 'undefined') return 'null';
    if (e.text === 'Infinity') return 'Double.POSITIVE_INFINITY';
    if (e.text === 'NaN') return 'Double.NaN';
    let sym = this.valueSymbol(e);
    if (!sym) return this.fail(e, 'Unresolved identifier');
    const asset = this.assetPath(sym);
    if (asset !== null) return javaString(asset);
    const json = this.jsonImport(sym);
    if (json) return this.jsonValue(json, this.typeOf(e), e);
    if (sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
    const local = this.names.get(sym);
    if (local) return this.fn?.refs.has(sym) ? `${local}.v` : local;
    const decl = sym.valueDeclaration ?? sym.declarations?.[0];
    if (!decl) return this.fail(e, 'Identifier without a declaration');
    const sf = decl.getSourceFile();
    if (!this.isEngineFile(sf)) return this.fail(e, `Global ${e.text}`);
    if (ts.isClassDeclaration(decl) || ts.isEnumDeclaration(decl)) return this.classRef(decl);
    if (ts.isVariableDeclaration(decl) || ts.isFunctionDeclaration(decl)) {
      const top = ts.isFunctionDeclaration(decl) ? decl.parent : decl.parent.parent.parent;
      if (ts.isSourceFile(top)) {
        this.require(decl);
        const init = ts.isVariableDeclaration(decl) ? decl.initializer : undefined;
        if (ts.isFunctionDeclaration(decl) || (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)))) {
          if (!ts.isCallExpression(e.parent) || e.parent.expression !== e) {
            return `${this.moduleRef(sf)}::${javaIdent(e.text)}`;
          }
        }
        return `${this.moduleRef(sf)}.${javaIdent(sym.getName())}`;
      }
    }
    return this.fail(e, 'Identifier');
  }

  /** `process.env`, which reads the runtime's map, empty unless the application fills it. */
  private isProcessEnv(n: T.Expression) {
    return ts.isPropertyAccessExpression(n) && n.name.text === 'env' && ts.isIdentifier(n.expression)
      && n.expression.text === 'process' && !!this.libDecl(n.expression);
  }

  /** For an import of a non-code file, such as an image, declared by a wildcard module: the path it imports. */
  private assetPath(sym: T.Symbol): string | null {
    if (!(sym.flags & ts.SymbolFlags.Alias)) return null;
    let imp: T.Node | undefined = sym.declarations?.[0];
    while (imp && !ts.isImportDeclaration(imp)) imp = imp.parent;
    if (!imp || !ts.isStringLiteral((imp as T.ImportDeclaration).moduleSpecifier)) return null;
    const target = this.checker.getAliasedSymbol(sym).declarations?.[0];
    let mod: T.Node | undefined = target;
    while (mod && !ts.isModuleDeclaration(mod)) mod = mod.parent;
    if (!mod || !ts.isStringLiteral((mod as T.ModuleDeclaration).name) || !(mod as T.ModuleDeclaration).name.text.includes('*')) return null;
    return ((imp as T.ImportDeclaration).moduleSpecifier as T.StringLiteral).text;
  }

  /** For the default import of a JSON file, the file. */
  private jsonImport(sym: T.Symbol | undefined): T.SourceFile | null {
    if (!sym || !(sym.flags & ts.SymbolFlags.Alias)) return null;
    const target = this.checker.getAliasedSymbol(sym);
    const d = target.valueDeclaration ?? target.declarations?.[0];
    return d && ts.isSourceFile(d) && this.isJsonFile(d) ? d : null;
  }

  /** A JSON file's value, read from the library's resources as the Java type for `t` the first time it is needed. */
  private jsonValue(sf: T.SourceFile, t: T.Type, at: T.Node): string {
    const resource = `${this.packageOf(sf).replace(/\./g, '/')}/${path.basename(sf.fileName)}`;
    this.resources.set(resource, sf.fileName);
    const JsJson = this.rt('JsJson');
    return `${JsJson}.load(${javaString(resource)}, new ${JsJson}.As<${this.jtype(t, at, true)}>() {})`;
  }

  private emitJsonModule(sf: T.SourceFile): JavaFile {
    const name = this.moduleClass(sf);
    const f = this.newFile(this.packageOf(sf), name);
    this.withFile(f, () => {
      const root = (sf.statements[0] as T.ExpressionStatement).expression;
      const t = this.typeOf(root);
      const value = this.jsonValue(sf, t, root);
      const get = `public static ${this.jtype(t, root)} value() {\n    return ${value};\n}`;
      f.body = `public final class ${name} {\n${indent(`private ${name}() {\n}\n\n${get}`)}\n}\n`;
    });
    return f;
  }

  private assetTypeSet: Set<T.Type> | null = null;

  /** The types of the files that wildcard modules declare, such as an image's metadata, which become their path. */
  private isAssetType(t: T.Type) {
    if (!this.assetTypeSet) {
      this.assetTypeSet = new Set();
      for (const m of this.checker.getAmbientModules()) {
        if (!m.getName().includes('*')) continue;
        for (const x of this.checker.getExportsOfModule(m)) {
          const d = x.valueDeclaration ?? x.declarations?.[0];
          if (d) this.assetTypeSet.add(this.checker.getTypeOfSymbolAtLocation(x, d));
        }
      }
    }
    return this.assetTypeSet.has(t);
  }

  private propertyAccess(e: T.PropertyAccessExpression): string {
    const objT = this.typeOf(e.expression);
    const name = e.name.text;
    if (this.isProcessEnv(e)) return `${this.rt('Js')}.ENV`;
    if (this.isProcessEnv(e.expression)) return `${this.rt('Js')}.ENV.get(${javaString(name)})`;
    if (ts.isIdentifier(e.expression) && e.expression.text === 'Math' && !this.checker.getSymbolAtLocation(e.expression)?.valueDeclaration?.getSourceFile().fileName.startsWith(this.engineSrc)) {
      const consts: Record<string, string> = { PI: 'Math.PI', E: 'Math.E' };
      if (consts[name]) return consts[name];
    }
    if (ts.isIdentifier(e.expression) && e.expression.text === 'Number') {
      const consts: Record<string, string> = {
        MAX_SAFE_INTEGER: '9007199254740991.0', MIN_SAFE_INTEGER: '-9007199254740991.0', MAX_VALUE: 'Double.MAX_VALUE',
        POSITIVE_INFINITY: 'Double.POSITIVE_INFINITY', NEGATIVE_INFINITY: 'Double.NEGATIVE_INFINITY', EPSILON: 'Math.ulp(1.0)',
      };
      if (consts[name]) return consts[name];
    }
    if (name === 'length' && this.isTuple(objT)) return `((double) ${this.paren(e.expression)}.length)`;
    if (name === 'length' && (this.isArray(objT) || this.isStr(objT))) return `${this.rt('Js')}.length(${this.expr(e.expression)})`;
    if (name === 'length' && this.isFloat64Array(objT)) return `${this.paren(e.expression)}.length()`;
    if (name === 'size' && this.isMap(objT)) return `${this.rt('Js')}.size(${this.expr(e.expression)})`;
    if (this.isRecord(objT)) return `${this.expr(e.expression)}.get(${javaString(name)})`;
    const sym = this.checker.getSymbolAtLocation(e.name);
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
    // Properties of mapped types have no declaration.
    if (sym && !decl && this.isDataClass(objT) && this.nonNullable(objT).getProperty(name)) return `${this.expr(e.expression)}.${javaIdent(name)}`;
    if (!sym || !decl) return this.fail(e, 'Unresolved property');
    if (!this.isEngineFile(decl.getSourceFile())) return this.fail(e, `Property ${name} of a library type`);
    if (ts.isEnumMember(decl)) return `${this.classRef(decl.parent)}.${javaIdent(name)}`;
    const obj = this.expr(e.expression);
    if (ts.isGetAccessorDeclaration(decl)) return `${obj}.get${capitalize(name)}()`;
    if (ts.isMethodDeclaration(decl) && !(ts.isCallExpression(e.parent) && e.parent.expression === e)) {
      return `${obj}::${javaIdent(name)}`;
    }
    return `${obj}.${javaIdent(name)}`;
  }

  private elementAccess(e: T.ElementAccessExpression): string {
    const objT = this.typeOf(e.expression);
    const idx = e.argumentExpression;
    if (this.isProcessEnv(e.expression)) return `${this.rt('Js')}.ENV.get(${this.expr(idx)})`;
    if (this.isTuple(objT)) {
      if (!ts.isNumericLiteral(idx)) this.fail(e, 'Tuple element with a computed index');
      return `${this.expr(e.expression)}.e${Number((idx as T.NumericLiteral).text)}`;
    }
    if (this.isFloat64Array(objT)) return `${this.expr(e.expression)}.get(${this.index(idx)})`;
    if (this.isArray(objT)) {
      return `${this.rt('JsArray')}.${this.isNumArray(e.expression) ? 'numAt' : 'get'}(${this.expr(e.expression)}, ${this.index(idx)})`;
    }
    const map = this.mapTypes(objT);
    if (map) return `${this.expr(e.expression)}.get(${this.mapKey(map.key, idx)})`;
    if (this.isMap(objT)) return `${this.expr(e.expression)}.get(${this.expr(idx)})`;
    if (ts.isStringLiteralLike(idx)) return `${this.expr(e.expression)}.${javaIdent(idx.text)}`;
    if (this.isDataClass(objT) && this.isStr(this.typeOf(idx))) {
      return this.castTo(this.typeOf(e), e, `${this.expr(e.expression)}.get(${this.expr(idx)})`);
    }
    return this.fail(e, 'Element access');
  }

  /** Whether writing the element takes a method call rather than a Java assignment. */
  private isSetterTarget(e: T.Expression): e is ElementTarget {
    if (ts.isPropertyAccessExpression(e)) return this.isRecord(this.typeOf(e.expression));
    if (!ts.isElementAccessExpression(e)) return false;
    const ot = this.typeOf(e.expression);
    if (this.isTuple(ot)) return false;
    if (this.isFloat64Array(ot) || this.isArray(ot) || this.isRecord(ot)) return true;
    return !ts.isStringLiteralLike(e.argumentExpression);
  }

  private lvalue(e: T.Expression): string {
    if (ts.isIdentifier(e)) return this.subst.get(e) ?? this.identifier(e);
    if (ts.isPropertyAccessExpression(e)) {
      if (this.isGetter(e)) this.fail(e, 'Assignment through an accessor');
      return this.subst.get(e) ?? this.propertyAccess(e);
    }
    if (ts.isParenthesizedExpression(e)) return this.lvalue(e.expression);
    if (ts.isElementAccessExpression(e) && !this.isSetterTarget(e)) return this.elementAccess(e);
    return this.fail(e, 'Assignment target');
  }

  /** `target = value` for a Java expression `value`; `isStmt` when the assignment's own value is unused. */
  private assign(target: T.Expression, value: string, isStmt: boolean): string {
    if (ts.isParenthesizedExpression(target)) return this.assign(target.expression, value, isStmt);
    if (this.isSetterTarget(target)) {
      const ot = this.typeOf(target.expression);
      const obj = this.expr(target.expression);
      if (ts.isPropertyAccessExpression(target)) {
        if (!isStmt) this.fail(target, 'Assignment to a computed key used as a value');
        return `${obj}.put(${javaString(target.name.text)}, ${value})`;
      }
      const idx = target.argumentExpression;
      if (this.isFloat64Array(ot)) return `${obj}.set(${this.index(idx)}, ${value})`;
      if (this.isArray(ot)) return `${this.rt('JsArray')}.set(${obj}, ${this.index(idx)}, ${value})`;
      if (!isStmt) this.fail(target, 'Assignment to a computed key used as a value');
      const map = this.mapTypes(ot);
      if (map) return `${obj}.put(${this.mapKey(map.key, idx)}, ${value})`;
      if (this.isDataClass(ot) && this.isStr(this.typeOf(idx))) return `${obj}.set(${this.expr(idx)}, ${value})`;
      return this.fail(target, 'Assignment target');
    }
    return `${this.lvalue(target)} = ${value}`;
  }

  /** `target op= rhs`, or `++target` with `rhs` 1, for a target written through a method call. */
  private updateElement(e: T.Expression, target: ElementTarget, k: T.SyntaxKind, rhs: T.Expression | null): string {
    if (!this.isPure(target.expression) || (ts.isElementAccessExpression(target) && !this.isPure(target.argumentExpression))) {
      this.fail(e, 'Compound assignment to an impure element');
    }
    const added = this.typedArrayAdd(e, target, k, rhs);
    if (added) return added;
    const read = this.expr(target);
    const bitwise = Converter.COMPOUND_BITWISE[k];
    let value: string;
    if (bitwise !== undefined) {
      value = `(double) (${this.rt('Js')}.toInt32(${read}) ${Converter.BITWISE[bitwise]} ${this.int32(rhs!)})`;
    } else if (k === ts.SyntaxKind.AsteriskAsteriskEqualsToken) value = `${this.rt('Js')}.pow(${read}, ${this.expr(rhs!)})`;
    else if (k === ts.SyntaxKind.PlusEqualsToken && this.isStr(this.typeOf(target))) value = `${read} + ${this.toStr(rhs!)}`;
    else {
      const ops: Partial<Record<T.SyntaxKind, string>> = {
        [ts.SyntaxKind.PlusEqualsToken]: '+',
        [ts.SyntaxKind.MinusEqualsToken]: '-',
        [ts.SyntaxKind.AsteriskEqualsToken]: '*',
        [ts.SyntaxKind.SlashEqualsToken]: '/',
        [ts.SyntaxKind.PercentEqualsToken]: '%',
        [ts.SyntaxKind.PlusPlusToken]: '+',
        [ts.SyntaxKind.MinusMinusToken]: '-',
      };
      if (!ops[k] || !this.isNum(this.typeOf(target))) this.fail(e, 'Compound assignment to an element');
      const r = !rhs ? '1.0' : ts.isBinaryExpression(rhs) || ts.isConditionalExpression(rhs) ? `(${this.expr(rhs)})` : this.expr(rhs);
      value = `${read} ${ops[k]} ${r}`;
    }
    return this.assign(target, value, this.stmtExprs.has(e));
  }

  /** `a[i] += x`, `-=`, `++` or `--` on a Float64Array as one `add`, when reading `x` first is unobservable. */
  private typedArrayAdd(e: T.Expression, target: ElementTarget, k: T.SyntaxKind, rhs: T.Expression | null): string | null {
    if (!ts.isElementAccessExpression(target) || !this.isFloat64Array(this.typeOf(target.expression))) return null;
    const plus = k === ts.SyntaxKind.PlusEqualsToken || k === ts.SyntaxKind.PlusPlusToken;
    if (!plus && k !== ts.SyntaxKind.MinusEqualsToken && k !== ts.SyntaxKind.MinusMinusToken) return null;
    if (ts.isPostfixUnaryExpression(e) && !this.stmtExprs.has(e)) return null;
    if (rhs && (!this.isNum(this.typeOf(rhs)) || !(this.isPure(rhs) || this.isSideEffectFree(rhs)))) return null;
    const simple = !rhs || ts.isIdentifier(rhs) || ts.isNumericLiteral(rhs) || ts.isPropertyAccessExpression(rhs);
    const r = !rhs ? '1.0' : simple ? this.expr(rhs) : `(${this.expr(rhs)})`;
    return `${this.expr(target.expression)}.add(${this.index(target.argumentExpression)}, ${plus ? r : `-${r}`})`;
  }

  // ---- Int locals ----

  /** Number locals that always hold an integer in int range, so are Java ints, with the range of their values. */
  private readonly intLocals = new Map<T.Symbol, [number, number]>();

  private static readonly INT_MIN = -2147483648;

  private static readonly INT_MAX = 2147483647;

  /** Java int code for an expression that is always an integer in int range, with its range, or null. */
  private intForm(e: T.Expression): { code: string, lo: number, hi: number } | null {
    if (ts.isParenthesizedExpression(e)) {
      const r = this.intForm(e.expression);
      return r && { ...r, code: `(${r.code})` };
    }
    if (ts.isNumericLiteral(e)) {
      const v = Number(e.text);
      return Number.isInteger(v) && v >= Converter.INT_MIN && v <= Converter.INT_MAX ? { code: String(v), lo: v, hi: v } : null;
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) {
      const v = -Number(e.operand.text);
      return Number.isInteger(v) && v !== 0 && v >= Converter.INT_MIN ? { code: `(${v})`, lo: v, hi: v } : null;
    }
    if (ts.isIdentifier(e)) {
      const sym = this.valueSymbol(e);
      const range = sym && this.intLocals.get(sym);
      return range ? { code: this.names.get(sym!)!, lo: range[0], hi: range[1] } : null;
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === 'length' && !e.questionDotToken && !this.subst.has(e)) {
      const ot = this.typeOf(e.expression);
      if (this.isNullable(ot) || this.isTuple(ot)) return null;
      if (this.isFloat64Array(ot)) return { code: `${this.paren(e.expression)}.intLength()`, lo: 0, hi: Converter.INT_MAX - 8 };
      if (this.checker.isArrayType(ot)) return { code: `${this.paren(e.expression)}.size()`, lo: 0, hi: Converter.INT_MAX };
      if (this.isStr(ot)) return { code: `${this.paren(e.expression)}.length()`, lo: 0, hi: Converter.INT_MAX };
      return null;
    }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.PlusToken || e.operatorToken.kind === ts.SyntaxKind.MinusToken)) {
      const a = this.intForm(e.left);
      const b = a && this.intForm(e.right);
      if (!a || !b) return null;
      const plus = e.operatorToken.kind === ts.SyntaxKind.PlusToken;
      const lo = plus ? a.lo + b.lo : a.lo - b.hi;
      const hi = plus ? a.hi + b.hi : a.hi - b.lo;
      if (lo < Converter.INT_MIN || hi > Converter.INT_MAX) return null;
      const r = ts.isBinaryExpression(e.right) ? `(${b.code})` : b.code;
      return { code: `${a.code} ${plus ? '+' : '-'} ${r}`, lo, hi };
    }
    return null;
  }

  /** An index for a Java int overload where it is an int, else the number. */
  private index(e: T.Expression): string {
    return this.intForm(e)?.code ?? this.expr(e);
  }

  /** Whether every reference to a local is in its own function, and only `allowed` writes it. */
  private onlyWrittenBy(sym: T.Symbol, scope: T.Node, allowed: T.Node | undefined): boolean {
    if (this.fn?.refs.has(sym)) return false;
    const fn = this.enclosingFn(scope);
    return Converter.refsTo(this.enclosingFn(scope), sym, this.checker).every((r) => this.enclosingFn(r) === fn
      && (!Converter.isWriteTarget(r) || (!!allowed && r.pos >= allowed.pos && r.end <= allowed.end)));
  }

  /**
   * Registers a for loop's counter as an int local when it starts at an int, moves only in the incrementor by a
   * constant, and a conjunct of the condition bounds it by an int, so that it stays in int range.
   */
  private intLoopCounter(s: T.ForStatement): void {
    const list = s.initializer;
    if (!list || !ts.isVariableDeclarationList(list) || list.declarations.length !== 1 || !s.condition || !s.incrementor) return;
    const d = list.declarations[0];
    if (!ts.isIdentifier(d.name) || !d.initializer) return;
    const t = this.typeOf(d.name);
    if (!this.isNum(t) || this.isNullable(t)) return;
    const sym = this.checker.getSymbolAtLocation(d.name)!;
    const isI = (x: T.Expression) => ts.isIdentifier(x) && this.checker.getSymbolAtLocation(x) === sym;
    const inc = s.incrementor;
    let step: number;
    if ((ts.isPrefixUnaryExpression(inc) || ts.isPostfixUnaryExpression(inc)) && isI(inc.operand)) {
      if (inc.operator === ts.SyntaxKind.PlusPlusToken) step = 1;
      else if (inc.operator === ts.SyntaxKind.MinusMinusToken) step = -1;
      else return;
    } else if (ts.isBinaryExpression(inc) && isI(inc.left) && ts.isNumericLiteral(inc.right)
      && (inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken || inc.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken)) {
      const c = Number(inc.right.text);
      if (!Number.isInteger(c) || c < 1 || c > 1 << 20) return;
      step = inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ? c : -c;
    } else return;
    if (!this.onlyWrittenBy(sym, s, inc)) return;
    const init = this.intForm(d.initializer);
    if (!init) return;
    const conjuncts: T.Expression[] = [];
    const split = (c: T.Expression) => {
      while (ts.isParenthesizedExpression(c)) c = c.expression;
      if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        split(c.left);
        split(c.right);
      } else conjuncts.push(c);
    };
    split(s.condition);
    const flip: Partial<Record<T.SyntaxKind, T.SyntaxKind>> = {
      [ts.SyntaxKind.LessThanToken]: ts.SyntaxKind.GreaterThanToken,
      [ts.SyntaxKind.LessThanEqualsToken]: ts.SyntaxKind.GreaterThanEqualsToken,
      [ts.SyntaxKind.GreaterThanToken]: ts.SyntaxKind.LessThanToken,
      [ts.SyntaxKind.GreaterThanEqualsToken]: ts.SyntaxKind.LessThanEqualsToken,
    };
    for (const c of conjuncts) {
      if (!ts.isBinaryExpression(c) || flip[c.operatorToken.kind] === undefined) continue;
      let op = c.operatorToken.kind;
      let bound = c.right;
      if (isI(c.right) && !isI(c.left)) {
        op = flip[op]!;
        bound = c.left;
      } else if (!isI(c.left)) continue;
      if (Converter.refsTo(bound, sym, this.checker).length) continue;
      const b = this.intForm(bound);
      if (!b) continue;
      let range: [number, number] | null = null;
      if (step > 0 && (op === ts.SyntaxKind.LessThanToken || op === ts.SyntaxKind.LessThanEqualsToken)) {
        const last = op === ts.SyntaxKind.LessThanToken ? b.hi - 1 : b.hi;
        range = [init.lo, Math.max(init.hi, last + step)];
      } else if (step < 0 && (op === ts.SyntaxKind.GreaterThanToken || op === ts.SyntaxKind.GreaterThanEqualsToken)) {
        const last = op === ts.SyntaxKind.GreaterThanToken ? b.lo + 1 : b.lo;
        range = [Math.min(init.lo, last + step), init.hi];
      }
      if (range && range[0] >= Converter.INT_MIN && range[1] <= Converter.INT_MAX) {
        this.intLocals.set(sym, range);
        return;
      }
    }
  }

  // ---- Register promotion of typed-array sums ----

  private promotionsByFn = new Map<T.Node, { byLoop: Map<T.Node, Promotion[]>, byStmt: Map<T.Node, Promotion> }>();

  private enclosingFn(n: T.Node): T.Node {
    let p = n.parent;
    while (p && !ts.isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent;
    return p;
  }

  private promotionsOf(n: T.Node) {
    const fn = this.enclosingFn(n);
    let r = this.promotionsByFn.get(fn);
    if (!r) {
      r = this.findPromotions(fn);
      this.promotionsByFn.set(fn, r);
    }
    return r;
  }

  private static refsTo(root: T.Node, sym: T.Symbol, checker: T.TypeChecker): T.Identifier[] {
    const out: T.Identifier[] = [];
    const visit = (n: T.Node) => {
      if (ts.isIdentifier(n) && checker.getSymbolAtLocation(n) === sym && !(ts.isVariableDeclaration(n.parent) && n.parent.name === n)
        && !(ts.isParameter(n.parent) && n.parent.name === n)) out.push(n);
      ts.forEachChild(n, visit);
    };
    visit(root);
    return out;
  }

  private static isWriteTarget(n: T.Node): boolean {
    let c = n;
    while (ts.isParenthesizedExpression(c.parent)) c = c.parent;
    const p = c.parent;
    if (ts.isBinaryExpression(p) && p.left === c) {
      return p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
    }
    return (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p))
      && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken);
  }

  /** A use of a Float64Array that reads or writes its elements or length, and lets it go nowhere. */
  private isElementUse(n: T.Expression): boolean {
    const p = n.parent;
    if (ts.isElementAccessExpression(p) && p.expression === n) return true;
    return ts.isPropertyAccessExpression(p) && p.expression === n && p.name.text === 'length' && !Converter.isWriteTarget(p);
  }

  /**
   * Const locals holding Float64Arrays made here, or a list of them, that no other value can reach: every use reads or
   * writes elements, in this function, so no call can see them and nothing can read them after it returns.
   */
  private privateTypedArrays(fn: T.Node): Map<T.Symbol, 'array' | 'list'> {
    const out = new Map<T.Symbol, 'array' | 'list'>();
    const isNew = (e: T.Expression | undefined) => !!e && ts.isNewExpression(e) && ts.isIdentifier(e.expression)
      && e.expression.text === 'Float64Array' && this.isFloat64Array(this.typeOf(e));
    const arrowResult = (a: T.Expression): T.Expression | undefined => {
      if (!ts.isArrowFunction(a)) return undefined;
      if (!ts.isBlock(a.body)) return a.body;
      const [only] = a.body.statements;
      return a.body.statements.length === 1 && ts.isReturnStatement(only) ? only.expression : undefined;
    };
    const visit = (n: T.Node) => {
      ts.forEachChild(n, visit);
      if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || !n.initializer || !(n.parent.flags & ts.NodeFlags.Const)) return;
      if (this.enclosingFn(n) !== fn) return;
      const init = n.initializer;
      let kind: 'array' | 'list' | null = null;
      if (isNew(init)) kind = 'array';
      else if (ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && init.expression.name.text === 'map'
        && this.isArray(this.typeOf(init.expression.expression)) && init.arguments.length === 1 && isNew(arrowResult(init.arguments[0]))) {
        kind = 'list';
      }
      if (!kind) return;
      const sym = this.checker.getSymbolAtLocation(n.name)!;
      const ok = Converter.refsTo(fn, sym, this.checker).every((r) => {
        if (this.enclosingFn(r) !== fn) return false;
        if (kind === 'array') return this.isElementUse(r);
        const p = r.parent;
        if (ts.isElementAccessExpression(p) && p.expression === r) return !Converter.isWriteTarget(p) && this.isElementUse(p);
        if (!ts.isPropertyAccessExpression(p) || p.expression !== r) return false;
        if (p.name.text === 'length') return !Converter.isWriteTarget(p);
        const call = p.parent;
        if (p.name.text !== 'forEach' || !ts.isCallExpression(call) || call.expression !== p || call.arguments.length !== 1) return false;
        const f = call.arguments[0];
        if (!ts.isArrowFunction(f) || f.parameters.length !== 1 || !ts.isIdentifier(f.parameters[0].name)) return false;
        const param = this.checker.getSymbolAtLocation(f.parameters[0].name)!;
        return Converter.refsTo(f, param, this.checker).every((x) => this.enclosingFn(x) === f && this.isElementUse(x));
      });
      if (ok) out.set(sym, kind);
    };
    visit(fn);
    return out;
  }

  /**
   * `a[i] += x` statements on a private Float64Array (see privateTypedArrays) that run in a loop where nothing else
   * reaches that array or its list, and where `a` stays the same: the loop keeps the element in a local, writing it
   * back when the index changes and after the loop. The additions happen in the same order, so the sums are exact.
   */
  private findPromotions(fn: T.Node) {
    const byLoop = new Map<T.Node, Promotion[]>();
    const byStmt = new Map<T.Node, Promotion>();
    const priv = this.privateTypedArrays(fn);
    if (!priv.size) return { byLoop, byStmt };
    const symOf = (e: T.Expression) => (ts.isIdentifier(e) ? this.checker.getSymbolAtLocation(e) : undefined);
    const writesTo = (root: T.Node, sym: T.Symbol) => Converter.refsTo(root, sym, this.checker).some((r) => Converter.isWriteTarget(r));
    const freeLocals = (e: T.Node): T.Symbol[] | null => {
      const syms: T.Symbol[] = [];
      let ok = true;
      const visit = (n: T.Node) => {
        if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
          const s = this.checker.getSymbolAtLocation(n);
          const d = s?.valueDeclaration;
          if (!s || !d || this.fn?.refs.has(s)) ok = false;
          else if ((ts.isVariableDeclaration(d) || ts.isParameter(d)) && this.enclosingFn(d) === fn) syms.push(s);
          else if (!ts.isVariableDeclaration(d) || !(d.parent.flags & ts.NodeFlags.Const)) ok = false;
        }
        ts.forEachChild(n, visit);
      };
      visit(e);
      return ok ? syms : null;
    };
    const visit = (n: T.Node) => {
      ts.forEachChild(n, visit);
      if (!ts.isExpressionStatement(n) || this.enclosingFn(n) !== fn) return;
      const e = n.expression;
      let target: T.Expression;
      let rhs: T.Expression | null = null;
      let minus: boolean;
      if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken || e.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken)) {
        target = e.left;
        rhs = e.right;
        minus = e.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken;
      } else if ((ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e))
        && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken)) {
        target = e.operand;
        minus = e.operator === ts.SyntaxKind.MinusMinusToken;
      } else return;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (!ts.isElementAccessExpression(target) || !this.isFloat64Array(this.typeOf(target.expression))) return;
      if (rhs && (!this.isNum(this.typeOf(rhs)) || !this.isSideEffectFree(rhs))) return;
      if (!this.isSideEffectFree(target.argumentExpression)) return;
      const arr = target.expression;
      let root: T.Symbol | undefined;
      let index: T.Expression | null = null;
      if (ts.isIdentifier(arr)) {
        root = symOf(arr);
        if (!root || priv.get(root) !== 'array') return;
      } else if (ts.isElementAccessExpression(arr) && ts.isIdentifier(arr.expression)) {
        root = symOf(arr.expression);
        index = arr.argumentExpression;
        if (!root || priv.get(root) !== 'list' || !this.isSideEffectFree(index)) return;
      } else return;
      const indexLocals = index ? freeLocals(index) : [];
      if (!indexLocals) return;
      const own = new Set<T.Node>(Converter.refsTo(arr, root, this.checker));
      let loop: T.Node | null = null;
      for (let p: T.Node = n.parent; p !== fn; p = p.parent) {
        if (!ts.isIterationStatement(p, false)) continue;
        if (Converter.refsTo(p, root, this.checker).some((r) => !own.has(r))) break;
        const fixed = indexLocals.every((s) => {
          const d = s.valueDeclaration!;
          return !(d.pos >= p.pos && d.end <= p.end) && !writesTo(p, s);
        });
        if (!fixed) break;
        loop = p;
      }
      if (!loop) return;
      const pr: Promotion = {
        loop, stmt: n, array: arr, index: target.argumentExpression, rhs, minus, names: null,
      };
      byStmt.set(n, pr);
      if (!byLoop.has(loop)) byLoop.set(loop, []);
      byLoop.get(loop)!.push(pr);
    };
    visit(fn);
    return { byLoop, byStmt };
  }

  /** A loop with its promoted elements' locals set up before it and written back after it. */
  private promotedLoop(s: T.Statement, emit: () => string[]): string[] {
    const prs = this.promotionsOf(s).byLoop.get(s);
    if (!prs) return emit();
    const F = this.rt('Float64Array');
    const pre: string[] = [];
    const post: string[] = [];
    for (const pr of prs) {
      pr.names = { arr: this.temp('pa'), key: this.temp('pk'), acc: this.temp('pv') };
      pre.push(`${F} ${pr.names.arr} = ${this.expr(pr.array)};`, `double ${pr.names.key} = Double.NaN;`, `double ${pr.names.acc} = 0.0;`);
      post.push(`if (${pr.names.key} == ${pr.names.key}) {\n    ${pr.names.arr}.set(${pr.names.key}, ${pr.names.acc});\n}`);
    }
    return [...pre, ...emit(), ...post];
  }

  private promotedAdd(pr: Promotion): string[] {
    const { arr, key, acc } = pr.names!;
    const k = this.temp('k');
    const r = !pr.rhs ? '1.0' : ts.isIdentifier(pr.rhs) || ts.isNumericLiteral(pr.rhs) || ts.isPropertyAccessExpression(pr.rhs)
      ? this.expr(pr.rhs) : `(${this.expr(pr.rhs)})`;
    return [
      `double ${k} = ${this.expr(pr.index)};`,
      `if (${k} != ${key}) {\n${indent([`${arr}.set(${key}, ${acc});`, `${key} = ${k};`, `${acc} = ${arr}.get(${k});`].join('\n'))}\n}`,
      `${acc} ${pr.minus ? '-=' : '+='} ${r};`,
    ];
  }

  /** The element written through a method call by a compound assignment or increment, if `e` is one. */
  private updatedElement(e: T.Expression): ElementTarget | null {
    let target: T.Expression | null = null;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstCompoundAssignment
      && e.operatorToken.kind <= ts.SyntaxKind.LastCompoundAssignment) target = e.left;
    if ((ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e))
      && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken)) target = e.operand;
    while (target && ts.isParenthesizedExpression(target)) target = target.expression;
    return target && this.isSetterTarget(target) ? target : null;
  }

  /** Statements for `pattern = src`, a destructuring assignment from the Java expression `src` of type `t`. */
  private assignPattern(pattern: T.Expression, src: string, t: T.Type): string[] {
    const out: string[] = [];
    const assignOne = (target: T.Expression | T.ShorthandPropertyAssignment, value: string, vt: T.Type) => {
      if (ts.isShorthandPropertyAssignment(target)) {
        const sym = this.checker.getShorthandAssignmentValueSymbol(target);
        const local = sym && this.names.get(sym);
        if (!local) this.fail(target, 'Shorthand assignment to a non-local');
        out.push(`${this.fn?.refs.has(sym!) ? `${local}.v` : local} = ${value};`);
        return;
      }
      let tgt = target;
      let v = value;
      if (ts.isBinaryExpression(tgt) && tgt.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        v = `${this.rt('Js')}.coalesce(${v}, ${this.expr(tgt.right, vt)})`;
        tgt = tgt.left;
      }
      if (ts.isArrayLiteralExpression(tgt) || ts.isObjectLiteralExpression(tgt)) {
        const tmp = this.temp('d');
        out.push(`${this.jtype(vt, tgt)} ${tmp} = ${v};`, ...this.assignPattern(tgt, tmp, vt));
      } else out.push(`${this.assign(tgt, v, true)};`);
    };
    if (ts.isArrayLiteralExpression(pattern)) {
      const tuple = this.isTuple(t);
      if (!tuple && !this.isArray(t)) this.fail(pattern, 'Array destructuring of a non-array');
      const args = this.typeArgs(this.nonNullable(t));
      pattern.elements.forEach((el, i) => {
        if (ts.isOmittedExpression(el)) return;
        if (ts.isSpreadElement(el)) this.fail(el, 'Rest element in a destructuring assignment');
        if (tuple && i >= args.length) this.fail(el, 'Destructuring past the end of a tuple');
        const vt = tuple ? args[i] : args[0];
        assignOne(el, tuple ? `${src}.e${i}` : `${this.rt('JsArray')}.get(${src}, ${i})`, vt);
      });
      return out;
    }
    if (ts.isObjectLiteralExpression(pattern)) {
      const map = this.mapTypes(t);
      for (const p of pattern.properties) {
        let key: string;
        let target: T.Expression | T.ShorthandPropertyAssignment;
        if (ts.isShorthandPropertyAssignment(p)) {
          if (p.objectAssignmentInitializer) this.fail(p, 'Destructuring default in a shorthand property');
          key = p.name.text;
          target = p;
        } else if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
          key = p.name.text;
          target = p.initializer;
        } else return this.fail(p, 'Object destructuring assignment member');
        const prop = this.nonNullable(t).getProperty(key);
        const vt = map ? map.value : prop ? this.checker.getTypeOfSymbolAtLocation(prop, p) : this.fail(p, 'Unknown property');
        assignOne(target, map ? `${src}.get(${javaString(key)})` : `${src}.${javaIdent(key)}`, vt);
      }
      return out;
    }
    return this.fail(pattern, 'Destructuring assignment');
  }

  private prefix(e: T.PrefixUnaryExpression): string {
    const t = this.typeOf(e.operand);
    switch (e.operator) {
      case ts.SyntaxKind.ExclamationToken:
        return this.not(e.operand);
      case ts.SyntaxKind.MinusToken:
        return this.isBigInt(t) ? `${this.paren(e.operand)}.negate()` : `-${this.paren(e.operand)}`;
      case ts.SyntaxKind.PlusToken:
        if (this.isNum(t) && !this.isNullable(t)) return this.paren(e.operand);
        return `${this.rt('Js')}.toNumber(${this.expr(e.operand)})`;
      case ts.SyntaxKind.TildeToken:
        return `(double) ~${this.int32(e.operand)}`;
      case ts.SyntaxKind.PlusPlusToken:
      case ts.SyntaxKind.MinusMinusToken: {
        const updated = this.updatedElement(e);
        if (updated) return this.updateElement(e, updated, e.operator, null);
        return `${e.operator === ts.SyntaxKind.PlusPlusToken ? '++' : '--'}${this.lvalue(e.operand)}`;
      }
      default:
        return this.fail(e, 'Prefix operator');
    }
  }

  private static BITWISE: Partial<Record<T.SyntaxKind, string>> = {
    [ts.SyntaxKind.AmpersandToken]: '&',
    [ts.SyntaxKind.BarToken]: '|',
    [ts.SyntaxKind.CaretToken]: '^',
    [ts.SyntaxKind.LessThanLessThanToken]: '<<',
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: '>>',
  };

  private static COMPOUND_BITWISE: Partial<Record<T.SyntaxKind, T.SyntaxKind>> = {
    [ts.SyntaxKind.AmpersandEqualsToken]: ts.SyntaxKind.AmpersandToken,
    [ts.SyntaxKind.BarEqualsToken]: ts.SyntaxKind.BarToken,
    [ts.SyntaxKind.CaretEqualsToken]: ts.SyntaxKind.CaretToken,
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: ts.SyntaxKind.LessThanLessThanToken,
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: ts.SyntaxKind.GreaterThanGreaterThanToken,
  };

  /** A Java int expression with ToInt32 semantics. */
  private int32(e: T.Expression): string {
    if (ts.isParenthesizedExpression(e)) return `(${this.int32(e.expression)})`;
    if (ts.isNumericLiteral(e)) {
      const v = Number(e.text);
      const raw = e.getText();
      if (Number.isInteger(v) && v >= 0 && v <= 0xffffffff) return /^0x/i.test(raw) ? raw : String(v | 0);
    }
    if (ts.isBinaryExpression(e) && Converter.BITWISE[e.operatorToken.kind]) {
      return `${this.int32(e.left)} ${Converter.BITWISE[e.operatorToken.kind]} ${this.int32(e.right)}`;
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.TildeToken) return `~${this.int32(e.operand)}`;
    return `${this.rt('Js')}.toInt32(${this.expr(e)})`;
  }

  private bigintBinary(e: T.BinaryExpression, op: T.SyntaxKind, left: string): string {
    const r = e.right;
    const methods: Partial<Record<T.SyntaxKind, string>> = {
      [ts.SyntaxKind.PlusToken]: 'add',
      [ts.SyntaxKind.MinusToken]: 'subtract',
      [ts.SyntaxKind.AsteriskToken]: 'multiply',
      [ts.SyntaxKind.BarToken]: 'or',
      [ts.SyntaxKind.AmpersandToken]: 'and',
      [ts.SyntaxKind.CaretToken]: 'xor',
    };
    if (op === ts.SyntaxKind.LessThanLessThanToken || op === ts.SyntaxKind.GreaterThanGreaterThanToken) {
      const n = ts.isBigIntLiteral(r) ? r.text.replace(/n$/, '') : `${this.paren(r)}.intValueExact()`;
      return `${left}.${op === ts.SyntaxKind.LessThanLessThanToken ? 'shiftLeft' : 'shiftRight'}(${n})`;
    }
    const m = methods[op];
    if (!m) return this.fail(e, 'BigInt operator');
    return `${left}.${m}(${this.expr(r)})`;
  }

  private binary(e: T.BinaryExpression, expected?: T.Type): string {
    const k = e.operatorToken.kind;
    const lt = this.typeOf(e.left);
    const rt = this.typeOf(e.right);
    if (k === ts.SyntaxKind.EqualsToken) {
      if (ts.isArrayLiteralExpression(e.left) || ts.isObjectLiteralExpression(e.left)) this.fail(e, 'Destructuring assignment used as a value');
      return this.assign(e.left, this.expr(e.right, lt), this.stmtExprs.has(e));
    }
    const updated = this.updatedElement(e);
    if (updated) return this.updateElement(e, updated, k, e.right);
    const compound = Converter.COMPOUND_BITWISE[k];
    if (compound !== undefined) {
      const target = this.lvalue(e.left);
      if (this.isBigInt(lt)) return `${target} = ${this.bigintBinary(e, compound, target)}`;
      return `${target} = (double) (${this.int32(e.left)} ${Converter.BITWISE[compound]} ${this.int32(e.right)})`;
    }
    if (k === ts.SyntaxKind.PlusEqualsToken && this.isStr(lt)) return `${this.lvalue(e.left)} += ${this.toStr(e.right)}`;
    if (k >= ts.SyntaxKind.FirstCompoundAssignment && k <= ts.SyntaxKind.LastCompoundAssignment) {
      if (k === ts.SyntaxKind.AsteriskAsteriskEqualsToken) {
        const target = this.lvalue(e.left);
        return `${target} = ${this.rt('Js')}.pow(${target}, ${this.expr(e.right)})`;
      }
      if (k === ts.SyntaxKind.QuestionQuestionEqualsToken || k === ts.SyntaxKind.BarBarEqualsToken || k === ts.SyntaxKind.AmpersandAmpersandEqualsToken
        || k === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken) {
        this.fail(e, 'Logical assignment');
      }
      return `${this.lvalue(e.left)} ${e.operatorToken.getText()} ${this.expr(e.right)}`;
    }
    if (this.isBigInt(lt) && Converter.BITWISE[k] !== undefined || this.isBigInt(lt) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken].includes(k)) {
      return this.bigintBinary(e, k, this.paren(e.left));
    }
    if (Converter.BITWISE[k]) return `(double) (${this.int32(e)})`;
    if (k === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
      return `(double) (${this.rt('Js')}.toUint32(${this.expr(e.left)}) >>> (${this.int32(e.right)} & 31))`;
    }
    switch (k) {
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsEqualsToken:
      case ts.SyntaxKind.EqualsEqualsToken:
      case ts.SyntaxKind.ExclamationEqualsToken: {
        const negate = k === ts.SyntaxKind.ExclamationEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken;
        const loose = k === ts.SyntaxKind.EqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken;
        if (loose && !isNullLit(e.left) && !isNullLit(e.right)) this.fail(e, 'Loose equality');
        const il = this.intForm(e.left);
        const ir = il && this.intForm(e.right);
        if (il && ir) return `${il.code} ${negate ? '!=' : '=='} ${ir.code}`;
        return this.equality(this.expr(e.left), lt, e.right, negate, e.left);
      }
      case ts.SyntaxKind.AmpersandAmpersandToken:
      case ts.SyntaxKind.BarBarToken: {
        const and = k === ts.SyntaxKind.AmpersandAmpersandToken;
        if (this.isBool(lt) && this.isBool(rt) && !this.isNullable(lt) && !this.isNullable(rt)) {
          return `${this.expr(e.left)} ${and ? '&&' : '||'} ${this.expr(e.right)}`;
        }
        const resultT = this.typeOf(e);
        if (this.isBool(resultT) && expected && this.isBool(expected)) return this.cond(e);
        const r = this.isPure(e.right) || ts.isNumericLiteral(e.right) ? this.expr(e.right, expected) : `() -> ${this.expr(e.right, expected)}`;
        if (and) {
          if (!r.startsWith('() ->')) return `${this.rt('Js')}.and(${this.expr(e.left)}, () -> ${r})`;
          return `${this.rt('Js')}.and(${this.expr(e.left)}, ${r})`;
        }
        const fromMap = this.numberMapGet(e.left, e.right);
        if (fromMap && !r.startsWith('() ->')) return `${fromMap[0]}.getOrFalsy(${fromMap[1]}, ${r})`;
        return `${this.rt('Js')}.or(${this.expr(e.left)}, ${r})`;
      }
      case ts.SyntaxKind.QuestionQuestionToken: {
        const r = this.isPure(e.right) || ts.isLiteralExpression(e.right) ? this.expr(e.right, expected) : `() -> ${this.expr(e.right, expected)}`;
        const fromMap = this.numberMapGet(e.left, e.right);
        if (fromMap && !r.startsWith('() ->')) return `${fromMap[0]}.getOr(${fromMap[1]}, ${r})`;
        return `${this.rt('Js')}.coalesce(${this.expr(e.left)}, ${r})`;
      }
      case ts.SyntaxKind.PlusToken:
        if (this.isStr(this.typeOf(e))) {
          const l = ts.isBinaryExpression(e.left) && e.left.operatorToken.kind === ts.SyntaxKind.PlusToken && this.isStr(lt)
            ? this.expr(e.left) : this.toStr(e.left);
          return `${l} + ${this.toStr(e.right)}`;
        }
        if (!this.isNum(lt) || !this.isNum(rt)) this.fail(e, 'Addition of non-numbers');
        return `${this.expr(e.left)} + ${this.expr(e.right)}`;
      case ts.SyntaxKind.MinusToken:
      case ts.SyntaxKind.AsteriskToken:
      case ts.SyntaxKind.SlashToken:
      case ts.SyntaxKind.PercentToken:
        if (!this.isNum(lt) || !this.isNum(rt)) this.fail(e, 'Arithmetic on non-numbers');
        return `${this.expr(e.left)} ${e.operatorToken.getText()} ${this.expr(e.right)}`;
      case ts.SyntaxKind.AsteriskAsteriskToken:
        return `${this.rt('Js')}.pow(${this.expr(e.left)}, ${this.expr(e.right)})`;
      case ts.SyntaxKind.LessThanToken:
      case ts.SyntaxKind.GreaterThanToken:
      case ts.SyntaxKind.LessThanEqualsToken:
      case ts.SyntaxKind.GreaterThanEqualsToken:
        if (!this.isNum(lt) || !this.isNum(rt)) this.fail(e, 'Comparison of non-numbers');
        {
          const il = this.intForm(e.left);
          const ir = il && this.intForm(e.right);
          if (il && ir) return `${il.code} ${e.operatorToken.getText()} ${ir.code}`;
        }
        return `${this.expr(e.left)} ${e.operatorToken.getText()} ${this.expr(e.right)}`;
      case ts.SyntaxKind.InstanceOfKeyword:
        return `${this.expr(e.left)} instanceof ${this.expr(e.right)}`;
      case ts.SyntaxKind.InKeyword:
        return this.inOperator(e);
      default:
        return this.fail(e, `Binary operator ${e.operatorToken.getText()}`);
    }
  }

  /** `'k' in x`, where the members of x's union type that have k are told apart from the rest by their class. */
  private inOperator(e: T.BinaryExpression): string {
    if (!ts.isStringLiteralLike(e.left)) return this.fail(e, 'The in operator with a computed key');
    const key = e.left.text;
    const ps = this.parts(this.typeOf(e.right));
    const raw = (p: T.Type) => this.jtype(p, e).replace(/<.*$/, '');
    const withKey = ps.filter((p) => p.getProperty(key));
    const without = ps.filter((p) => !p.getProperty(key));
    if (!without.length) return 'true';
    if (!withKey.length) return 'false';
    const classes = [...new Set(withKey.map(raw))];
    if (classes.includes('Object') || without.some((p) => classes.includes(raw(p)))) this.fail(e, 'The in operator on types Java cannot tell apart');
    const x = this.paren(e.right);
    if (classes.length > 1 && !this.isPure(e.right)) this.fail(e, 'The in operator on an impure value');
    const checks = classes.map((c) => `${x} instanceof ${c}`);
    return checks.length > 1 ? `(${checks.join(' || ')})` : checks[0];
  }

  private arrayLiteral(e: T.ArrayLiteralExpression, expected?: T.Type): string {
    const ctx = expected ?? this.checker.getContextualType(e) ?? this.typeOf(e);
    const t = this.typeOf(e);
    if (this.isTuple(ctx) || (!this.isArray(ctx) && this.isTuple(t))) {
      const tt = this.isTuple(ctx) ? ctx : t;
      const member = this.parts(tt).find((p) => this.typeArgs(p).length === e.elements.length);
      if (!member) this.fail(e, 'Tuple literal of the wrong length');
      const els = this.typeArgs(member!);
      const jt = this.jtype(tt, e);
      const cls = jt.replace(/<.*$/, '');
      return `new ${cls}${cls.length !== jt.length ? '<>' : ''}(${e.elements.map((x, i) => this.expr(x, els[i])).join(', ')})`;
    }
    const at = this.isArray(ctx) ? this.nonNullable(ctx) : t;
    const et = this.isArray(at) ? this.typeArgs(at)[0] : undefined;
    if (e.elements.some(ts.isSpreadElement)) {
      const parts: string[] = [];
      let run: string[] = [];
      let runNodes: T.Expression[] = [];
      const numRun = !!et && this.jtypeIsDouble(et, e);
      const flush = () => {
        if (run.length) parts.push(numRun ? this.numList(run, runNodes) : `${this.rt('JsArray')}.of(${run.join(', ')})`);
        runNodes = [];
        run = [];
      };
      for (const el of e.elements) {
        if (ts.isSpreadElement(el)) {
          flush();
          parts.push(this.expr(el.expression));
        } else {
          run.push(this.expr(el, et));
          runNodes.push(el);
        }
      }
      flush();
      return `${this.rt('JsArray')}.concat(${parts.join(', ')})`;
    }
    const elJava = et && !(et.flags & ts.TypeFlags.Never) ? this.jtype(et, e, true) : null;
    const items = e.elements.map((x) => this.expr(x, et));
    if (elJava === 'Double') {
      if (items.length && e.elements.every((x) => Converter.isLiteral(x)) && this.onlyRead(e)) {
        return this.constant(`${this.rt('JsNumList')}.constant(${items.join(', ')})`, `${this.use('java.util.List')}<Double>`);
      }
      return this.numList(items, e.elements);
    }
    if (items.length && elJava && elJava !== 'Object' && e.elements.every((x) => Converter.isLiteral(x)) && this.onlyRead(e)) {
      return this.constant(`${this.use('java.util.Collections')}.unmodifiableList(${this.use('java.util.Arrays')}.asList(${items.join(', ')}))`,
        `${this.use('java.util.List')}<${elJava}>`);
    }
    if (!items.length) return elJava ? `${this.rt('JsArray')}.<${elJava}>of()` : `${this.rt('JsArray')}.of()`;
    return elJava && elJava !== 'Object' ? `${this.rt('JsArray')}.<${elJava}>of(${items.join(', ')})` : `${this.rt('JsArray')}.of(${items.join(', ')})`;
  }

  /** A new number array of the Java expressions `items`, converted from `nodes`. */
  private numList(items: string[], nodes: readonly T.Expression[]): string {
    if (!items.length) return `new ${this.rt('JsNumList')}()`;
    const boxed = nodes.some((x) => this.mayBeNull(x));
    return `${this.rt('JsNumList')}.${boxed ? 'ofBoxed' : 'of'}(${items.join(', ')})`;
  }

  /** Whether `f` is a one-parameter function literal that never returns undefined. */
  private returnsNumber(f: T.Expression): boolean {
    if (!(ts.isArrowFunction(f) || ts.isFunctionExpression(f)) || f.parameters.length !== 1) return false;
    if (!ts.isBlock(f.body)) return !this.mayBeNull(f.body);
    const returns: (T.Expression | undefined)[] = [];
    const visit = (n: T.Node) => {
      if (ts.isReturnStatement(n)) returns.push(n.expression);
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    ts.forEachChild(f.body, visit);
    return returns.length > 0 && returns.every((r) => !!r && !this.mayBeNull(r));
  }

  private jtypeIsDouble(t: T.Type, at: T.Node): boolean {
    return !(t.flags & ts.TypeFlags.Never) && this.jtype(t, at, true) === 'Double';
  }

  /** Whether `e`'s type is an array of numbers. */
  private isNumArray(e: T.Expression): boolean {
    const t = this.typeOf(e);
    if (!this.isArray(t)) return false;
    return this.jtypeIsDouble(this.typeArgs(this.nonNullable(t))[0], e);
  }

  private static isLiteral(e: T.Expression): boolean {
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) return ts.isNumericLiteral(e.operand);
    return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)
      || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
  }

  /** A `private static final` field of the current class holding `value`, shared by every use of the same value. */
  private constant(value: string, type: string): string {
    const f = this.cur!;
    f.constants ??= new Map();
    let c = f.constants.get(value);
    if (!c) {
      c = { name: `$CONST${f.constants.size}`, type };
      f.constants.set(value, c);
    }
    return c.name;
  }

  /** Array methods that only read the array and keep no reference to it, given callbacks that don't take the array. */
  private static readonly READ_ONLY_ARRAY = new Set(['includes', 'indexOf', 'lastIndexOf', 'join', 'some', 'every', 'find',
    'findIndex', 'map', 'filter', 'forEach', 'reduce', 'slice', 'concat', 'at']);

  /**
   * Whether the array `e` evaluates to is only ever read, and never escapes, so that every evaluation may share one
   * unmodifiable list: the receiver of a read-only array method, `Array.isArray`, `typeof`, a truth test, or an argument
   * that the called function, and every method that could override it, treats the same way.
   */
  private onlyRead(e: T.Expression, seen = new Set<T.Node>()): boolean {
    let n: T.Node = e;
    while (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent)) n = n.parent;
    const p = n.parent;
    if (ts.isPropertyAccessExpression(p) && p.expression === n) {
      if (p.name.text === 'length') return true;
      const call = p.parent;
      return ts.isCallExpression(call) && call.expression === p && Converter.READ_ONLY_ARRAY.has(p.name.text)
        && this.isArray(this.typeOf(n as T.Expression))
        && call.arguments.every((a) => !(ts.isArrowFunction(a) || ts.isFunctionExpression(a)) || a.parameters.length <= 2);
    }
    if (ts.isTypeOfExpression(p) || (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken)) return true;
    if ((ts.isIfStatement(p) || ts.isConditionalExpression(p)) && p.condition === n) return true;
    if (ts.isCallExpression(p) && p.arguments.includes(n as T.Expression)) {
      const i = p.arguments.indexOf(n as T.Expression);
      const callee = p.expression;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Array'
        && callee.name.text === 'isArray' && this.libDecl(callee.expression)) return true;
      // Searching an array for it only compares it, by identity.
      if (ts.isPropertyAccessExpression(callee) && ['includes', 'indexOf', 'lastIndexOf'].includes(callee.name.text) && i === 0
        && this.isArray(this.typeOf(callee.expression))) return true;
      const decl = this.checker.getResolvedSignature(p)?.declaration;
      if (!decl || !ts.isFunctionLike(decl) || !this.isEngineFile(decl.getSourceFile())) return false;
      const decls = ts.isMethodDeclaration(decl) ? this.methodsNamed(decl) : [decl];
      return decls.every((d) => this.paramOnlyRead(d, i, seen));
    }
    return false;
  }

  /**
   * Whether a closure in the loop reads `sym` other than as a callback that a read-only array method runs on the spot.
   * JavaScript gives each iteration of `for (let ...)` its own binding, which the one shared Ref would not, but that
   * only shows once a closure runs after its iteration.
   */
  private capturedPastIteration(loop: T.IterationStatement, sym: T.Symbol): boolean {
    let found = false;
    const visit = (n: T.Node) => {
      if (found) return;
      if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) {
        let reads = false;
        const scan = (m: T.Node) => {
          if (ts.isIdentifier(m) && this.checker.getSymbolAtLocation(m) === sym) reads = true;
          if (!reads) ts.forEachChild(m, scan);
        };
        scan(n);
        if (!reads) return;
        const call = n.parent;
        const onTheSpot = (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isCallExpression(call)
          && call.arguments.includes(n as T.Expression) && ts.isPropertyAccessExpression(call.expression)
          && Converter.READ_ONLY_ARRAY.has(call.expression.name.text) && this.isArray(this.typeOf(call.expression.expression));
        if (!onTheSpot) found = true;
        else ts.forEachChild(n.body, visit);
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(loop);
    return found;
  }

  /** Every method in the engine named like `m`, which covers whatever a call to `m` could dispatch to. */
  private methodsNamed(m: T.MethodDeclaration): T.Node[] {
    const name = m.name.getText();
    const out: T.Node[] = [];
    for (const sf of this.program.getSourceFiles()) {
      if (!this.isEngineFile(sf)) continue;
      const visit = (n: T.Node) => {
        if ((ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) && n.name.getText() === name) out.push(n);
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    return out;
  }

  private paramOnlyRead(d: T.Node, i: number, seen: Set<T.Node>): boolean {
    if (!ts.isFunctionLike(d) || !('body' in d) || !d.body) return false;
    const param = d.parameters[i];
    if (!param || param.dotDotDotToken || !ts.isIdentifier(param.name)) return false;
    if (seen.has(param)) return false;
    seen.add(param);
    const sym = this.checker.getSymbolAtLocation(param.name);
    let ok = true;
    const visit = (n: T.Node) => {
      if (!ok) return;
      if (ts.isIdentifier(n) && n !== param.name && this.checker.getSymbolAtLocation(n) === sym && !this.onlyRead(n, seen)) ok = false;
      ts.forEachChild(n, visit);
    };
    visit(d.body as T.Node);
    return ok;
  }

  private objectLiteral(e: T.ObjectLiteralExpression, expected?: T.Type): string {
    const ctx = expected ?? this.checker.getContextualType(e);
    if (!ctx) return this.fail(e, 'Object literal without a target type');
    if (ctx.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return this.untypedObject(e);
    const target = this.nonNullable(ctx);
    const mt = this.mapTypes(target);
    if (mt) {
      const map = this.use('java.util.Map');
      const numKeys = this.isNum(mt.key);
      const puts = e.properties.map((p) => {
        if (!ts.isPropertyAssignment(p)) this.fail(p, 'Record literal member');
        const pa = p as T.PropertyAssignment;
        let key: string;
        if (ts.isComputedPropertyName(pa.name)) key = this.mapKey(mt.key, pa.name.expression);
        else if (ts.isNumericLiteral(pa.name)) key = numKeys ? javaNumber(Number(pa.name.text)) : javaString(String(Number(pa.name.text)));
        else if ((ts.isIdentifier(pa.name) || ts.isStringLiteral(pa.name)) && !numKeys) key = javaString(pa.name.text);
        else key = this.fail(pa, 'Record literal key');
        return `m.put(${key}, ${this.expr(pa.initializer, mt.value)});`;
      });
      const kv = `${this.mapKeyType(mt.key, e)}, ${this.jtype(mt.value, e, true)}`;
      return `((${this.rt('Fn0')}<${map}<${kv}>>) () -> {\n${indent([`${map}<${kv}> m = new ${this.rt('JsRecord')}<>();`, ...puts, 'return m;'].join('\n'))}\n}).apply()`;
    }
    const cls = this.jtype(target, e);
    let out = `new ${cls}()`;
    // The type whose fields the object has, which a first spread of a subtype widens, as in JavaScript.
    let built = target;
    for (const p of e.properties) {
      if (ts.isSpreadAssignment(p)) {
        const st = this.typeOf(p.expression);
        const first = out === `new ${cls}()` && !this.isNullable(st);
        if (first && this.jtype(st, p) === cls) out = `${this.paren(p.expression)}.copy()`;
        else if (first && this.extendsClass(st, cls)) {
          out = `${this.paren(p.expression)}.copy()`;
          built = st;
        } else out = this.spread(out, p, built);
        continue;
      }
      let name: string;
      let value: string;
      if (ts.isPropertyAssignment(p) && ts.isComputedPropertyName(p.name) && !ts.isStringLiteralLike(p.name.expression)) {
        const ke = p.name.expression;
        if (!this.isStr(this.typeOf(ke)) || !this.isDataClass(target)) this.fail(p, 'Computed property name');
        out += `.set(${this.expr(ke)}, ${this.expr(p.initializer, this.checker.getContextualType(p.initializer))})`;
        continue;
      }
      if (ts.isPropertyAssignment(p)) {
        const pn = ts.isComputedPropertyName(p.name) ? p.name.expression : p.name;
        if (!ts.isIdentifier(pn) && !ts.isStringLiteralLike(pn)) this.fail(p, 'Computed property name');
        name = (pn as T.Identifier).text;
        const propSym = target.getProperty(name);
        const pt = propSym ? this.checker.getTypeOfSymbolAtLocation(propSym, p) : undefined;
        value = this.expr(p.initializer, pt);
      } else if (ts.isShorthandPropertyAssignment(p)) {
        name = p.name.text;
        value = this.expr(p.name);
      } else return this.fail(p, 'Object literal member');
      out += `.set${capitalize(javaIdent(name))}(${value})`;
    }
    return out;
  }

  /** An object literal passed where any value goes, such as to console.log: a map of its properties. */
  private untypedObject(e: T.ObjectLiteralExpression): string {
    const map = this.use('java.util.Map');
    const puts = e.properties.map((p) => {
      if (ts.isShorthandPropertyAssignment(p)) return `m.put(${javaString(p.name.text)}, ${this.expr(p.name)});`;
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
        return `m.put(${javaString(p.name.text)}, ${this.expr(p.initializer)});`;
      }
      return this.fail(p, 'Untyped object literal member');
    });
    return `((${this.rt('Fn0')}<${map}<String, Object>>) () -> {\n${indent([`${map}<String, Object> m = new ${this.rt('JsRecord')}<>();`, ...puts, 'return m;'].join('\n'))}\n}).apply()`;
  }

  /**
   * `{ ...src }` into the object `out` of type `target`. Fields the source's type declares as required are copied; the
   * rest are copied only where the source has them, which covers optional fields and fields of a subtype.
   */
  private spread(out: string, p: T.SpreadAssignment, target: T.Type): string {
    const st = this.nonNullable(this.typeOf(p.expression));
    if (!this.isDataClass(st)) this.fail(p, 'Spread of a non-object');
    const always: string[] = [];
    const present: string[] = [];
    for (const prop of target.getProperties()) {
      const sp = st.getProperty(prop.getName());
      (sp && !(sp.flags & ts.SymbolFlags.Optional) ? always : present).push(javaString(prop.getName()));
    }
    const list = (keys: string[]) => (keys.length ? `new String[] {${keys.join(', ')}}` : `${this.rt('JsObject')}.NONE`);
    return `${this.rt('JsObject')}.spread(${out}, ${this.expr(p.expression)}, ${list(always)}, ${list(present)})`;
  }

  /** Whether the type is an interface whose generated class extends the Java class `cls`. */
  private extendsClass(t: T.Type, cls: string): boolean {
    const n = this.nonNullable(t);
    const alias = n.aliasSymbol?.getName();
    if ((alias === 'Required' || alias === 'Readonly') && n.aliasTypeArguments?.length === 1) {
      return this.extendsClass(n.aliasTypeArguments[0], cls);
    }
    const decl = n.getSymbol()?.declarations?.[0];
    if (!decl || !ts.isInterfaceDeclaration(decl) || !this.isEngineFile(decl.getSourceFile())) return false;
    return (decl.heritageClauses ?? []).flatMap((h) => h.types).some((h) => {
      const ht = this.typeOf(h);
      return this.jtype(ht, h) === cls || this.extendsClass(ht, cls);
    });
  }

  private lambda(e: T.ArrowFunction | T.FunctionExpression, target: T.Type | undefined): string {
    const sig = target ? this.fnSignature(target) ?? this.nonNullable(target).getCallSignatures()[0] : undefined;
    const own = this.checker.getSignatureFromDeclaration(e)!;
    const ret = own.getReturnType();
    const outer = this.fn!;
    return this.scoped(() => {
      const params: string[] = [];
      const pre: string[] = [];
      e.parameters.forEach((p, i) => {
        if (ts.isIdentifier(p.name)) {
          const sym = this.checker.getSymbolAtLocation(p.name)!;
          outer.boxed.add(sym);
          const given = sig?.getParameters()[i];
          const givenType = given ? this.paramType(given, p) : undefined;
          // A parameter declared with a type, which the caller passes as any, is cast to it.
          if (p.type && (!givenType || givenType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))) {
            const jt = this.jtype(this.typeOf(p.name), p, true);
            if (jt !== 'Object') {
              const tmp = this.temp('p');
              params.push(tmp);
              pre.push(`${jt} ${this.declareLocal(sym, p.name.text)} = (${jt}) ${tmp};`);
              return;
            }
          }
          params.push(this.declareLocal(sym, p.name.text));
        } else {
          const tmp = this.temp('p');
          params.push(tmp);
          pre.push(...this.destructure(p.name, tmp, this.typeOf(p)));
        }
      });
      const arity = this.lambdaArity(e, sig);
      while (params.length < arity) params.push(this.temp('u'));
      const prevRet = outer.returnType;
      // Without its own annotation, a lambda returns what its target type says, as TypeScript checks it.
      const targetRet = sig?.getReturnType();
      const generalRet = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Void | ts.TypeFlags.TypeParameter;
      outer.returnType = !e.type && targetRet && !(targetRet.flags & generalRet) ? targetRet : ret;
      try {
        const isVoid = (ret.flags & ts.TypeFlags.Void) !== 0 || (sig && (sig.getReturnType().flags & ts.TypeFlags.Void) !== 0);
        const predicate = sig && this.isPredicateReturn(sig.getReturnType());
        let body: string;
        if (ts.isBlock(e.body)) {
          body = `{\n${indent([...pre, ...this.block(e.body.statements)].join('\n'))}\n}`;
        } else {
          const ex = e.body as T.Expression;
          const value = predicate && !(this.isBool(this.typeOf(ex)) && !this.mayBeNull(ex)) ? this.cond(ex) : this.expr(ex, sig?.getReturnType());
          if (isVoid) {
            const st = this.exprStmt(ex);
            body = pre.length || st.length > 1 ? `{\n${indent([...pre, ...st].join('\n'))}\n}` : st[0].replace(/;$/, '');
          }
          else body = pre.length ? `{\n${indent([...pre, `return ${value};`].join('\n'))}\n}` : value;
        }
        const ps = params.length === 1 ? params[0] : `(${params.join(', ')})`;
        return `${ps} -> ${body}`;
      } finally {
        outer.returnType = prevRet;
      }
    });
  }

  /** Callbacks for builtins take only the parameters they declare; engine function types need every parameter. */
  private lambdaArity(e: T.ArrowFunction | T.FunctionExpression, sig: T.Signature | undefined) {
    if (!sig) return e.parameters.length;
    const decl = sig.getDeclaration();
    if (decl && this.isEngineFile(decl.getSourceFile())) return sig.getParameters().length;
    return e.parameters.length;
  }

  private isPredicateReturn(t: T.Type) {
    return (t.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0;
  }

  private newExpr(e: T.NewExpression): string {
    const args = e.arguments ?? [];
    if (ts.isIdentifier(e.expression)) {
      const n = e.expression.text;
      if (n === 'Map' && !args.length) return this.isNumberMap(this.typeOf(e)) ? `new ${this.rt('JsNumberMap')}()` : `new ${this.rt('JsMap')}<>()`;
      if (n === 'Error') return `${this.rt('Js')}.error(${args.length ? this.expr(args[0]) : '""'})`;
      if (n === 'Array' && this.libDecl(e.expression)) return this.newArray(e, args);
    }
    const t = this.typeOf(e);
    const cls = this.jtype(t, e);
    const sig = this.checker.getResolvedSignature(e);
    return `new ${cls.replace(/<.*>$/, '<>')}(${this.args(args, sig)})`;
  }

  /** `Array(n)` or `new Array(n)`: n holes, which read as undefined. */
  private newArray(e: T.CallExpression | T.NewExpression, args: readonly T.Expression[]): string {
    const nums = this.isNumArray(e);
    if (!args.length) return nums ? `new ${this.rt('JsNumList')}()` : `${this.rt('JsArray')}.${this.elementTypeArg(e)}of()`;
    if (args.length !== 1 || !this.isNum(this.typeOf(args[0]))) this.fail(e, 'Array constructor with elements');
    if (nums) return `${this.rt('JsNumList')}.ofLength(${this.expr(args[0])})`;
    return `${this.rt('JsArray')}.${this.elementTypeArg(e)}ofLength(${this.expr(args[0])})`;
  }

  /** `<T>` for a generic runtime call returning a list of the element type of `e`'s type, where Java can't infer it. */
  private elementTypeArg(e: T.Expression): string {
    const t = this.typeOf(e);
    if (!this.isArray(t)) return '';
    const et = this.typeArgs(this.nonNullable(t))[0];
    if (et.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return '';
    const jt = this.jtype(et, e, true);
    return jt === 'Object' ? '' : `<${jt}>`;
  }

  /** A string separator, or a regular expression literal, for String.prototype.split. */
  private separator(e: T.Expression): string {
    if (!ts.isRegularExpressionLiteral(e)) {
      if (!this.isStr(this.typeOf(e)) || this.isNullable(this.typeOf(e))) this.fail(e, 'split separator');
      return this.expr(e);
    }
    const m = /^\/(.*)\/([a-z]*)$/s.exec(e.text)!;
    const [, source, flags] = m;
    if (flags) this.fail(e, 'Regular expression flags');
    // Escapes and classes that mean the same in Java's regular expressions.
    const token = /\\[^a-zA-Z0-9]|\\[dDwWtnr]|\[(?:[^\]\\&[]|\\[^a-zA-Z0-9]|\\[dDwW])*\]|[^\\[\]&{}$]|\{\d+(?:,\d*)?\}/gy;
    const tokens = source.match(token) ?? [];
    if (tokens.join('') !== source || /\(\?/.test(source)) this.fail(e, 'Regular expression');
    if (tokens.every((t) => /^\\[^a-zA-Z0-9]$|^[^.*+?^$|()[\]{}\\]$/.test(t))) {
      return javaString(tokens.map((t) => (t.length === 2 ? t[1] : t)).join(''));
    }
    return `${this.use('java.util.regex.Pattern')}.compile(${javaString(source)})`;
  }

  private args(args: readonly T.Expression[], sig: T.Signature | undefined): string {
    const params = sig?.getParameters() ?? [];
    return args.map((a, i) => {
      if (ts.isSpreadElement(a)) this.fail(a, 'Spread argument');
      const p = params[Math.min(i, params.length - 1)];
      return this.expr(a, p ? this.argType(p, a) : undefined);
    }).join(', ');
  }

  private call(e: T.CallExpression): string {
    const callee = e.expression;
    const sig = this.checker.getResolvedSignature(e);
    const args = e.arguments;
    if (callee.kind === ts.SyntaxKind.SuperKeyword) return `super(${this.args(args, sig)})`;
    if (ts.isPropertyAccessExpression(callee)) {
      const builtin = this.builtinMethod(e, callee);
      if (builtin !== null) return builtin;
      if (this.isRecord(this.typeOf(callee.expression))) return `${this.propertyAccess(callee)}.apply(${this.args(args, sig)})`;
      const sym = this.checker.getSymbolAtLocation(callee.name);
      const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
      if (!decl || !this.isEngineFile(decl.getSourceFile())) return this.fail(e, `Method ${callee.name.text} of a library type`);
      const obj = this.expr(callee.expression);
      if (ts.isMethodDeclaration(decl)) return `${obj}.${javaIdent(callee.name.text)}(${this.args(args, sig)})`;
      return `${obj}.${javaIdent(callee.name.text)}.apply(${this.args(args, sig)})`;
    }
    if (ts.isIdentifier(callee)) {
      const builtin = this.builtinFunction(e, callee);
      if (builtin !== null) return builtin;
      let sym = this.checker.getSymbolAtLocation(callee);
      if (sym && sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
      const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
      if (sym && this.names.has(sym)) return `${this.identifier(callee)}.apply(${this.args(args, sig)})`;
      if (decl && this.isEngineFile(decl.getSourceFile())) {
        const isFn = ts.isFunctionDeclaration(decl) || (ts.isVariableDeclaration(decl) && decl.initializer
          && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)));
        if (isFn) return `${this.identifier(callee)}(${this.args(args, sig)})`;
        return `${this.identifier(callee)}.apply(${this.args(args, sig)})`;
      }
      return this.fail(e, `Function ${callee.text}`);
    }
    return `${this.paren(callee)}.apply(${this.args(args, sig)})`;
  }

  private libDecl(id: T.Identifier): T.Declaration | undefined {
    let sym = this.checker.getSymbolAtLocation(id);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
    const d = sym?.valueDeclaration ?? sym?.declarations?.[0];
    return d && !this.isEngineFile(d.getSourceFile()) ? d : undefined;
  }

  private builtinFunction(e: T.CallExpression, callee: T.Identifier): string | null {
    const d = this.libDecl(callee);
    if (!d) return null;
    const file = d.getSourceFile().fileName;
    const a = e.arguments;
    const sig = this.checker.getResolvedSignature(e);
    if (file.includes('d3-array')) {
      const fns = ['sum', 'max', 'min', 'some', 'cross', 'range'];
      if (!fns.includes(callee.text)) this.fail(e, `d3.${callee.text}`);
      return this.retuple(`${this.rt('D3')}.${callee.text}(${this.args(a, sig)})`, this.typeOf(e), e);
    }
    switch (callee.text) {
      case 'BigInt': return `${this.rt('JsBigInt')}.valueOf((long) ${this.paren(a[0])})`;
      case 'Number': return this.isNum(this.typeOf(a[0])) ? this.expr(a[0]) : `${this.rt('Js')}.toNumber(${this.expr(a[0])})`;
      case 'String': return this.toStr(a[0]);
      case 'isNaN': return `Double.isNaN(${this.mayBeNull(a[0]) ? `${this.rt('Js')}.num(${this.expr(a[0])})` : this.expr(a[0])})`;
      case 'Error': return `${this.rt('Js')}.error(${a.length ? this.expr(a[0]) : '""'})`;
      case 'parseInt': return `${this.rt('Js')}.parseInt(${[this.toStr(a[0]), ...a.slice(1).map((x) => this.expr(x))].join(', ')})`;
      case 'Array': return this.newArray(e, a);
      default: return this.fail(e, `Global function ${callee.text}`);
    }
  }

  /** Whether `e` is `Object.prototype.<name>`. */
  private isObjectPrototype(e: T.Expression, name: string) {
    if (!ts.isPropertyAccessExpression(e) || e.name.text !== name || !ts.isPropertyAccessExpression(e.expression)) return false;
    const proto = e.expression;
    return proto.name.text === 'prototype' && ts.isIdentifier(proto.expression) && proto.expression.text === 'Object' && !!this.libDecl(proto.expression);
  }

  /** `Object.prototype.hasOwnProperty.call(o, k)`. */
  private hasOwn(e: T.Expression, o: T.Expression, k: T.Expression): string {
    const ot = this.typeOf(o);
    const map = this.mapTypes(ot);
    if (map) return `${this.paren(o)}.containsKey(${this.mapKey(map.key, k)})`;
    if (this.isDataClass(ot)) return `${this.paren(o)}.keys().contains(${this.toStr(k)})`;
    return this.fail(e, 'hasOwnProperty of a value that is not an object');
  }

  private builtinMethod(e: T.CallExpression, callee: T.PropertyAccessExpression): string | null {
    const objNode = callee.expression;
    const name = callee.name.text;
    const a = e.arguments;
    const sig = this.checker.getResolvedSignature(e);
    const Js = () => this.rt('Js');
    const JsArray = () => this.rt('JsArray');
    if (name === 'call' && this.isObjectPrototype(objNode, 'hasOwnProperty') && a.length === 2) return this.hasOwn(e, a[0], a[1]);
    if (ts.isIdentifier(objNode) && this.libDecl(objNode)) {
      const g = objNode.text;
      if (g === 'Math') {
        if (['floor', 'ceil', 'sqrt', 'abs'].includes(name)) return `Math.${name}(${this.args(a, sig)})`;
        // fdlibm, as V8 uses, rather than Math's intrinsics, which may differ in the last bit.
        if (['log', 'exp', 'log10', 'sin', 'cos'].includes(name)) return `StrictMath.${name}(${this.args(a, sig)})`;
        if (['trunc', 'max', 'min', 'round', 'pow'].includes(name)) return `${Js()}.${name}(${this.args(a, sig)})`;
        return this.fail(e, `Math.${name}`);
      }
      if (g === 'Number' && ['isInteger', 'isFinite', 'isNaN'].includes(name)) return `${Js()}.${name}(${this.expr(a[0])})`;
      if (g === 'Object' && (name === 'keys' || name === 'values' || name === 'entries') && a.length === 1) {
        const rt = this.typeOf(e);
        let targ = '';
        if (name !== 'keys' && this.isArray(rt)) {
          const et = this.typeArgs(this.nonNullable(rt))[0];
          const vt = name === 'entries' ? this.tupleElements(et)?.[1] : et;
          const jt = vt ? this.jtype(vt, e, true) : 'Object';
          if (jt !== 'Object') targ = `<${jt}>`;
        }
        const fn = name !== 'values' && this.consumedOnly.has(e) ? `${name}View` : name;
        return this.retuple(`${Js()}.${targ}${fn}(${this.expr(a[0])})`, rt, e);
      }
      if (g === 'console' && ['log', 'warn', 'error', 'info', 'debug'].includes(name)) {
        if (a.some(ts.isSpreadElement)) this.fail(e, 'Spread argument');
        return `${Js()}.console(${[javaString(name), ...a.map((x) => this.expr(x))].join(', ')})`;
      }
      if (g === 'Array' && name === 'isArray') return `(${this.expr(a[0])} instanceof ${this.use('java.util.List')})`;
      if (g === 'Object' || g === 'Array' || g === 'Number' || g === 'JSON') return this.fail(e, `${g}.${name}`);
    }
    const ot = this.typeOf(objNode);
    const obj = () => this.paren(objNode);
    const valueUsed = !ts.isExpressionStatement(e.parent);
    if (this.isArray(ot)) {
      const cb = (i: number) => this.expr(a[i], sig ? this.argType(sig.getParameters()[Math.min(i, sig.getParameters().length - 1)], a[i]) : undefined);
      switch (name) {
        case 'push':
          if (a.length === 1 && ts.isSpreadElement(a[0])) {
            return valueUsed ? `${JsArray()}.pushAll(${obj()}, ${this.expr(a[0].expression)})` : `${obj()}.addAll(${this.expr(a[0].expression)})`;
          }
          if (a.length !== 1) this.fail(e, 'push with several values');
          return valueUsed ? `${JsArray()}.push(${obj()}, ${cb(0)})` : `${obj()}.add(${cb(0)})`;
        case 'map': case 'filter': case 'some': case 'every': case 'find': case 'findIndex': case 'forEach':
          if (a.length !== 1) this.fail(e, `${name} with a thisArg`);
          if (name === 'map' && this.isNumArray(e)) {
            if (!this.returnsNumber(a[0])) return `${JsArray()}.mapNumBoxed(${this.expr(objNode)}, ${cb(0)})`;
            return `${this.isNumArray(objNode) ? this.rt('JsNumList') : JsArray()}.mapNum(${this.expr(objNode)}, ${cb(0)})`;
          }
          return `${this.isNumArray(objNode) ? this.rt('JsNumList') : JsArray()}.${name}(${this.expr(objNode)}, ${cb(0)})`;
        case 'reduce':
          return `${a.length === 2 && this.isNumArray(objNode) ? this.rt('JsNumList') : JsArray()}.reduce(${this.expr(objNode)}, ${a.map((_, i) => cb(i)).join(', ')})`;
        case 'includes': case 'indexOf':
          if (a.length !== 1) this.fail(e, `${name} with a start index`);
          return `${JsArray()}.${name}(${this.expr(objNode)}, ${this.expr(a[0])})`;
        case 'slice': case 'join': case 'concat':
          return `${JsArray()}.${name}(${[this.expr(objNode), ...a.map((x) => this.expr(x))].join(', ')})`;
        case 'sort':
          return `${JsArray()}.sort(${[this.expr(objNode), ...a.map((_, i) => cb(i))].join(', ')})`;
        case 'fill':
          return `${JsArray()}.fill(${[this.expr(objNode), ...a.map((x, i) => (i === 0 ? cb(0) : this.expr(x)))].join(', ')})`;
        case 'flat':
          if (a.length > 1) this.fail(e, 'flat with several arguments');
          return `${JsArray()}.${this.elementTypeArg(e)}flat(${[this.expr(objNode), ...a.map((x) => this.expr(x))].join(', ')})`;
        default:
          return this.fail(e, `Array.prototype.${name}`);
      }
    }
    if (this.isStr(ot)) {
      switch (name) {
        case 'includes': return `${obj()}.contains(${this.expr(a[0])})`;
        case 'startsWith': case 'endsWith':
          if (a.length !== 1) this.fail(e, `${name} with a position`);
          return `${obj()}.${name}(${this.expr(a[0])})`;
        case 'toLowerCase': case 'toUpperCase':
          return `${obj()}.${name}(java.util.Locale.ROOT)`;
        case 'trim': return `${Js()}.trim(${this.expr(objNode)})`;
        case 'toString': return obj();
        case 'split': {
          if (a.length !== 1) this.fail(e, 'split with a limit');
          return `${Js()}.split(${obj()}, ${this.separator(a[0])})`;
        }
        default: return this.fail(e, `String.prototype.${name}`);
      }
    }
    if (this.isNum(ot)) {
      if (name === 'toString' && !a.length) return `${Js()}.str(${this.expr(objNode)})`;
      if (name === 'toFixed') return `${Js()}.toFixed(${this.expr(objNode)}, ${a.length ? this.expr(a[0]) : '0.0'})`;
      return this.fail(e, `Number.prototype.${name}`);
    }
    if (name === 'toString' && !a.length && this.parts(ot).every((p) => this.isStr(p) || this.isNum(p) || this.isBool(p))) {
      return `${Js()}.str(${this.expr(objNode)})`;
    }
    if (this.isNumberMap(ot)) {
      switch (name) {
        case 'has': return `${obj()}.has(${this.expr(a[0])})`;
        case 'set':
          if (valueUsed) this.fail(e, 'Map.set used as a value');
          return `${obj()}.set(${this.args(a, sig)})`;
        default: break;
      }
    }
    if (this.isMap(ot)) {
      switch (name) {
        case 'get': return `${obj()}.get(${this.expr(a[0])})`;
        case 'has': return `${obj()}.containsKey(${this.expr(a[0])})`;
        case 'set':
          if (valueUsed) this.fail(e, 'Map.set used as a value');
          return `${obj()}.put(${this.args(a, sig)})`;
        case 'delete': return `${Js()}.delete(${this.expr(objNode)}, ${this.expr(a[0])})`;
        // Iterators become lists, read when the call is made.
        case 'keys': return `${JsArray()}.from(${obj()}.keySet())`;
        case 'values': return `${JsArray()}.from(${obj()}.values())`;
        case 'entries': return this.retuple(`${JsArray()}.entries(${obj()})`, this.typeOf(e), e);
        default: return this.fail(e, `Map.prototype.${name}`);
      }
    }
    if (this.isFloat64Array(ot)) {
      if (name === 'subarray' && a.length <= 2) return `${obj()}.subarray(${this.args(a, sig)})`;
      return this.fail(e, `Float64Array.prototype.${name}`);
    }
    if (this.isBigInt(ot)) return this.fail(e, `BigInt.prototype.${name}`);
    return null;
  }
}
