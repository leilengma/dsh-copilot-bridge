import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {builtinModules} from 'node:module';
import {test} from 'node:test';
import {parseAst} from 'rolldown/parseAst';

const SHIPPED_FILES = ['lib/index.js', 'lib/client.js'] as const;
const IMPORT_KINDS = ['static', 'dynamic', 'require'] as const;
type ShippedFile = (typeof SHIPPED_FILES)[number];
type ImportKind = (typeof IMPORT_KINDS)[number];
type ImportCounts = Partial<
  Record<ShippedFile, Partial<Record<ImportKind, number>>>
>;

interface AllowedImport {
  file: ShippedFile;
  packageName: string;
  kind: ImportKind;
  reason: string;
}

// Every package the shipped bundles may still load at run time. Each entry is
// one package in one file with one kind of import; subpaths map to their
// package. The test fails on unlisted, stale or undeclared entries.
const ALLOWED_IMPORTS: readonly AllowedImport[] = [
  ...['@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-credentials'].map(
    (packageName): AllowedImport => ({
      file: 'lib/index.js',
      packageName,
      kind: 'static',
      reason:
        'Peer dependency: Harness provides it and the plugin must use the host copy.',
    }),
  ),
  ...['@deepseek-ai/schemastery', 'undici', 'zod'].map(
    (packageName): AllowedImport => ({
      file: 'lib/index.js',
      packageName,
      kind: 'static',
      reason:
        'Declared dependency, installed with the plugin and deliberately not bundled.',
    }),
  ),
  ...['react', '@deepseek-ai/dsh-client-ui-primitives'].map(
    (packageName): AllowedImport => ({
      file: 'lib/client.js',
      packageName,
      kind: 'require',
      reason:
        "Peer dependency: Harness's __ModuleLoader__ answers it with its own copy; any other require throws at run time.",
    }),
  ),
];

// The plugin runs inside Harness's Node host; Rolldown's createRequire helper
// also adds node:module. Built-ins are never allowed in the browser client.
const NODE_BUILTINS_ALLOWED_IN: ShippedFile = 'lib/index.js';

// Imports whose specifier is not a string literal, pinned by count. pi-ai
// lazily loads node:fs, node:os and node:path through one computed import().
const COMPUTED_IMPORTS: ImportCounts = {'lib/index.js': {dynamic: 1}};

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

interface FoundImport {
  file: ShippedFile;
  kind: ImportKind;
  specifier: string | undefined;
}

function stringLiteral(node: unknown): string | undefined {
  if (
    isNode(node) &&
    node['type'] === 'Literal' &&
    typeof node['value'] === 'string'
  ) {
    return node['value'];
  }
  return undefined;
}

function isNode(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string'
  );
}

function findImports(file: ShippedFile): FoundImport[] {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const found: FoundImport[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    if (isNode(value)) {
      const type = value['type'];
      if (
        type === 'ImportDeclaration' ||
        ((type === 'ExportNamedDeclaration' ||
          type === 'ExportAllDeclaration') &&
          value['source'])
      ) {
        found.push({
          file,
          kind: 'static',
          specifier: stringLiteral(value['source']),
        });
      } else if (type === 'ImportExpression') {
        found.push({
          file,
          kind: 'dynamic',
          specifier: stringLiteral(value['source']),
        });
      } else if (type === 'CallExpression') {
        const callee = value['callee'];
        const args = value['arguments'];
        if (
          isNode(callee) &&
          callee['type'] === 'Identifier' &&
          (callee['name'] === 'require' || callee['name'] === '__require') &&
          Array.isArray(args)
        ) {
          found.push({
            file,
            kind: 'require',
            specifier: stringLiteral(args[0]),
          });
        }
      }
    }
    for (const child of Object.values(value)) {
      visit(child);
    }
  };
  visit(parseAst(source));
  return found;
}

function isNodeBuiltin(specifier: string): boolean {
  return (
    specifier.startsWith('node:') ||
    builtinModules.includes(specifier.replace(/^node:/, ''))
  );
}

function packageOf(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@')
    ? parts.slice(0, 2).join('/')
    : (parts[0] ?? specifier);
}

test('pi-ai is a build-time dependency, not an installed plugin dependency', () => {
  assert.equal(pkg.dependencies['@earendil-works/pi-ai'], undefined);
  assert.equal(pkg.devDependencies['@earendil-works/pi-ai'], '~1.3.0');
  const lock = JSON.parse(
    readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
});

test('the shipped bundles import only allowlisted packages', () => {
  const found = SHIPPED_FILES.flatMap(findImports);
  const computed: ImportCounts = {};
  const used = new Set<AllowedImport>();
  let usesNodeBuiltins = false;
  for (const {file, kind, specifier} of found) {
    if (specifier === undefined) {
      const counts = (computed[file] ??= {});
      counts[kind] = (counts[kind] ?? 0) + 1;
      continue;
    }
    if (isNodeBuiltin(specifier)) {
      assert.equal(
        file,
        NODE_BUILTINS_ALLOWED_IN,
        `Node built-in ${specifier} in ${file}`,
      );
      usesNodeBuiltins = true;
      continue;
    }
    const packageName = packageOf(specifier);
    const entry = ALLOWED_IMPORTS.find(
      (allowed) =>
        allowed.file === file &&
        allowed.kind === kind &&
        allowed.packageName === packageName,
    );
    assert.ok(entry, `unlisted ${kind} import of ${specifier} in ${file}`);
    used.add(entry);
  }
  for (const file of SHIPPED_FILES) {
    for (const kind of IMPORT_KINDS) {
      assert.equal(
        computed[file]?.[kind] ?? 0,
        COMPUTED_IMPORTS[file]?.[kind] ?? 0,
        `computed ${kind} import specifiers in ${file}`,
      );
    }
  }
  assert.ok(
    usesNodeBuiltins,
    `stale rule: no Node built-in imports in ${NODE_BUILTINS_ALLOWED_IN}`,
  );
  for (const entry of ALLOWED_IMPORTS) {
    assert.ok(
      used.has(entry),
      `stale allowlist entry: ${entry.kind} ${entry.packageName} in ${entry.file}`,
    );
  }
});

test('every allowlisted package is a declared dependency or peer', () => {
  for (const {packageName} of ALLOWED_IMPORTS) {
    assert.ok(
      Object.hasOwn(pkg.dependencies, packageName) ||
        Object.hasOwn(pkg.peerDependencies, packageName),
      `undeclared allowlisted package: ${packageName}`,
    );
  }
});

test('the host bundle embeds pi-ai, no unused provider SDKs, and its notices', () => {
  const source = readFileSync(
    new URL('../lib/index.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    source,
    /node_modules\/(?:@google\/genai|protobufjs|@aws-sdk)\//,
    'unused provider SDKs must not be embedded',
  );
  assert.ok(pkg.files.includes('THIRD_PARTY_NOTICES.txt'));
  const notices = readFileSync(
    new URL('../THIRD_PARTY_NOTICES.txt', import.meta.url),
    'utf8',
  );
  const bundled = [
    ...new Set(
      [...source.matchAll(/node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//g)].map(
        (match) => match[1],
      ),
    ),
  ];
  assert.ok(
    bundled.includes('@earendil-works/pi-ai'),
    'public pi-ai transports must be embedded',
  );
  for (const name of bundled) {
    const dependency = JSON.parse(
      readFileSync(
        new URL(`../node_modules/${name}/package.json`, import.meta.url),
        'utf8',
      ),
    );
    assert.ok(
      notices.includes(`${name}@${dependency.version}\n`),
      `missing bundled license: ${name}`,
    );
  }
});
