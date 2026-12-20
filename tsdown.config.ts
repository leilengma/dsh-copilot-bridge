/**
 * Build the two release artifacts from TypeScript sources.
 *
 * - `lib/index.js`: the Host plugin, an ES module loaded by the Harness Loader.
 * - `lib/client.js`: the Web client, a CommonJS body wrapped in the Harness
 *   `window.__ModuleLoader__.load()` envelope, whose `require` resolves the
 *   shared React and Harness client packages.
 */
import {readFileSync} from 'node:fs';
import {defineConfig, type UserConfig} from 'tsdown';
import {writeThirdPartyNotices} from './scripts/third-party-notices.mjs';

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as {
  name: string;
  version: string;
};

const shared = {
  outDir: 'lib',
  dts: false,
  hash: false,
  outExtensions: () => ({js: '.js'}),
  define: {__PLUGIN_VERSION__: JSON.stringify(pkg.version)},
} satisfies UserConfig;

// Harness's __ModuleLoader__ answers these requires with its own copies; any
// other require would throw at run time, so everything else is bundled.
const clientExternals = ['react', 'react/jsx-runtime', /^@deepseek-ai\//];
const isClientExternal = (id: string) =>
  clientExternals.some((external) =>
    typeof external === 'string' ? id === external : external.test(id),
  );

export default defineConfig([
  {
    ...shared,
    entry: {index: 'src/host/index.ts'},
    format: 'esm',
    platform: 'node',
    target: 'node22',
    // Bundle only reachable SDK code, not pi-ai's full install-time dependency tree.
    // Keep Harness module identity and use installed undici and projection schemas.
    deps: {neverBundle: [/^@deepseek-ai\//, 'undici', 'zod']},
    // One file, like esbuild without splitting: inline pi-ai's lazy provider imports.
    outputOptions: {codeSplitting: false},
    hooks: {
      'build:done': (ctx) =>
        writeThirdPartyNotices(
          ctx.chunks.flatMap((c) => (c.type === 'chunk' ? c.moduleIds : [])),
        ),
    },
  },
  {
    ...shared,
    entry: {client: 'src/client/index.tsx'},
    format: 'cjs',
    target: 'es2022',
    // CJS output otherwise forces platform node.
    inputOptions: {platform: 'browser'},
    loader: {'.svg': 'dataurl'},
    deps: {
      neverBundle: clientExternals,
      alwaysBundle: (id) => !isClientExternal(id),
      onlyBundle: false,
    },
    // Harness-specific wrapper: the Web client is registered with
    // window.__ModuleLoader__.load(), which calls `factory` with a `require`
    // for the shared packages. Rolldown's CJS preamble goes inside `factory`.
    outputOptions: {
      banner: [
        'window.__ModuleLoader__.load({',
        `  id: ${JSON.stringify(pkg.name)},`,
        '  factory: (require) => {',
        '    var module = { exports: {} };',
        '    var exports = module.exports;',
      ].join('\n'),
      footer: '    return module.exports;\n  }\n});',
    },
  },
]);
