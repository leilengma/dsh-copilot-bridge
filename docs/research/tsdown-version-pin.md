# tsdown version pin and option set for the Copilot Bridge build

Research for [issue #39](https://github.com/leilengma/dsh-copilot-bridge/issues/39): which tsdown version and options should replace `scripts/build.mjs` (esbuild)? Checked on 2026-12-20 against npm metadata, the tsdown repo at tags `v0.22.2`/`v0.22.14`/`v0.23.11`, the tsdown docs and a trial build of `origin/main` (`5d4f606`) on Node 24.21.0.

## Answer

- **Pin `"tsdown": "0.23.11"` exactly** (current `latest`). The repo already pins dev tools exactly (`esbuild` `0.28.2`, `typescript` `5.9.3`). On 0.x, `^` only floats patches, and tsdown has shipped breaking changes in patch releases (see below), so an exact pin is the safer choice.
- Every option this build needs has the **same name and behaviour on 0.22.2, 0.22.14 and 0.23.11**. The config below builds on all three, with the same imports and exports. None of the 0.23.0 breaking changes affect it.
- `tsdown --config-loader native` loads a `.ts` config on Node 24 without extra packages.
- tsdown 0.23.11 adds **25 packages (28 MB, darwin-arm64)** and **no install scripts**. Dropping `esbuild` also removes one `postinstall`.
- Not a blocker for the swap, but it needs a decision: `scripts/build.mjs` also writes `THIRD_PARTY_NOTICES.txt` from esbuild's `metafile`. tsdown has no metafile option, so the notices step needs another source of module ids (see [Open item](#open-item-third-party-notices)).

## Version choice

| | Harness `^0.22.2` | `0.23.11` (latest) |
|---|---|---|
| Released | 0.22.2: 2026-06-04; 0.22.x ended at 0.22.14 on 2026-07-23 | 2026-12-19 |
| Rolldown | 0.22.2 uses rolldown 1.1.8; 0.22.14 uses 1.2.19 | rolldown `~1.5.1` |
| `engines.node` | `^22.18.0 \|\| >=24.0.0` | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` |
| Dev packages | 43 (23 MB) | 25 (28 MB) |

Sources: `npm view tsdown time dist-tags engines dependencies --registry=https://registry.npmjs.org` (dist-tags: `latest` 0.23.11, `rc` 0.23.0-rc.1, `beta` 0.23.0-beta.3). Harness pins `"tsdown": "^0.22.2"` in its root [`package.json`](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/package.json), and its `pnpm-lock.yaml` at that commit resolves it to `tsdown@0.22.2`. Its build scripts call `tsdown --config-loader native`, and its `engines.node` is `^24.22.3 || >=26.13.1`.

Harness has no tsdown behaviour we need to match: the bridge's `lib/*.js` is loaded by Harness at runtime, not built by it. That leaves two reasons to choose 0.23.11 over 0.22.x: 0.22.x gets no more releases, and 0.23.0 removed the deprecated aliases. So the options that still exist in 0.23 are the ones that will last.

### Breaking changes between 0.22.2 and 0.23.11

These come from the GitHub release notes (`gh release view vX -R rolldown/tsdown`). None affect the config below.

- **[v0.22.3](https://github.com/rolldown/tsdown/releases/tag/v0.22.3), a patch release:** "Drop node 24.0 - 24.10 support". Our `engines` is `node >=24`, so building needs **Node ≥ 24.11** from 0.22.3 on. Only the build machine needs it, not the published package.
- **[v0.22.12](https://github.com/rolldown/tsdown/releases/tag/v0.22.12):** `exe` sets a minimum Node.js version. Not used here.
- **[v0.23.0](https://github.com/rolldown/tsdown/releases/tag/v0.23.0)** migration guide: "run one final build with `tsdown@0.22.14` and resolve all deprecation warnings". Removed or changed:
  - `bundle` → `unbundle`; `outExtension` → `outExtensions`; `publicDir` → `copy`; `removeNodeProtocol` → `nodeProtocol: 'strip'`; `injectStyle` → `css.inject`.
  - `inlineOnly` / `deps.onlyAllowBundle` → `deps.onlyBundle`; `skipNodeModulesBundle` → `deps.neverBundle: true`.
  - `resolveDepSubpath` now defaults to `false`.
  - dts: `dts.oxc`/`dts.tsgo` → `dts.generator`; `dts.cjsReexport` removed.
  - attw default profile is now `esm-only`.
  - Programmatic `build()` now returns `{ bundles, watch }`.
  - Node 25 dropped; legacy `types`/`typesVersions` fallbacks removed.
- **0.23.5 and 0.23.7** deprecated some `dts.*` names, with warnings only. 0.23.9 and 0.23.10 upgraded rolldown to 1.4 and then 1.5. Both are irrelevant with `dts: false`.

Also relevant across 0.22.x: 0.22.5 "Evaluate banner/footer function addon per chunk", 0.22.10 "External `peerDependenciesMeta` deps", and 0.22.13 "Support `neverBundle: true`".

## Option names

Files are cited at tag [`v0.23.11`](https://github.com/rolldown/tsdown/tree/v0.23.11) unless stated. I checked `src/config/types.ts` at [`v0.22.2`](https://github.com/rolldown/tsdown/blob/v0.22.2/src/config/types.ts) for the same names.

| Need | Option | Stable 0.22.2 → 0.23.11? | Notes |
|---|---|---|---|
| Externals | `deps.neverBundle` (string / RegExp / array / fn; `true` only since 0.22.13) | yes | Top-level `external`/`noExternal` were already `@deprecated` in 0.22.2 (`types.ts` L195–207) and listed as removable. They are gone from the 0.23 `UserConfig`, so do not use them. |
| Force bundling | `deps.alwaysBundle` (array / fn) | yes | Checked **before** the auto-external rule in `externalStrategy` (`src/features/deps.ts`), so it overrides it. |
| Automatic externals | — | yes | Any import listed in `dependencies`, `peerDependencies`, `peerDependenciesMeta` or `optionalDependencies` is made external (`getProductionDeps`, `src/features/deps.ts` L554–561). `devDependencies` are bundled only if imported ([docs: Dependencies](https://tsdown.dev/options/dependencies)). So `@earendil-works/pi-ai` (devDependency) **is bundled and tree-shaken**, and `undici`, `zod`, `@deepseek-ai/schemastery` and `react` are external with no config. `@deepseek-ai/dsh-session-projection` and `@deepseek-ai/cordis-plugin-loader` are devDependency-only, so an explicit `/^@deepseek-ai\//` is still needed. |
| Bundling hint | `deps.onlyBundle: false` | yes | Without it, tsdown prints a hint that suggests an `onlyBundle` allow-list (`deps.ts`). `false` turns it off. |
| `.js` extension | `outExtensions: () => ({ js: '.js' })` | yes (`outExtension` singular was removed in 0.23) | Needed. **`fixedExtension` defaults to `platform === 'node'`** (`src/config/options.ts` L166), which makes the Node ESM build `index.mjs`. CJS in a `"type": "module"` package becomes `.cjs` (`resolveJsOutputExtension`, `src/features/output.ts`; same at [v0.22.2 L37–41](https://github.com/rolldown/tsdown/blob/v0.22.2/src/features/output.ts)). `outExtensions` overrides both. Harness sets `fixedExtension: false` instead; either works for ESM, but only `outExtensions` keeps the CJS client at `.js`. |
| banner / footer | Top-level `banner`/`footer` (`ChunkAddon`) map to rolldown **`postBanner`/`postFooter`** (`src/features/rolldown.ts` L358–359; v0.22.2 L303) | yes | tsdown has **no top-level `intro`**. For the client wrapper, use `outputOptions.{banner,intro,footer}` (rolldown output options) so the CJS body sits inside `factory`. |
| define | `define: Record<string,string>` | yes | `__PLUGIN_VERSION__` was fully replaced: no occurrences remained in either output. |
| `.svg` → data URL | `loader: { '.svg': 'dataurl' }` (type `ModuleTypes`) | yes | The trial output contains `data:image/svg+xml,<svg …`. |
| Platform / format / target | `platform`, `format`, `target` | yes | **CJS forces `platform: 'node'`** (`rolldown.ts`: `platform: cjsDts \|\| format === 'cjs' ? 'node' : platform`) and warns. Add `inputOptions: { platform: 'browser' }` as the [Platform docs](https://tsdown.dev/options/platform) say. `target` defaults to `engines.node` ([docs: Target](https://tsdown.dev/options/target)); set `node22` to keep today's output. |
| Single file per entry | `outputOptions: { codeSplitting: false }` | rolldown ≥ 1.1 | Needed for the host. Without it, pi-ai's dynamic imports split into `lib/node-*.js`, `promise-*.js` and `rolldown-runtime-*.js` (5 files), and `package.json#files` ships only `lib/index.js`. The older `inlineDynamicImports` is `@deprecated` in rolldown 1.5. |
| clean, two configs, one `outDir` | default `clean: true` is safe | yes | With an **array config in one `tsdown` run**, `cleanOutDir(configs)` runs **once, before any config builds** (shared `cleanPromise` in `src/build.ts` L89–92; v0.22.2 L63–66). Trial: it deleted a stale `lib/stale.txt` and kept both outputs. Use `clean: false` (as Harness does) only if the two builds run as **separate** invocations. |
| dts | `dts: false` | yes | Auto-enabled only if `package.json` has `types`/`typings`/`exports.types`, otherwise follows tsconfig `declaration` (`options.ts` L214–223). We have neither, but set it explicitly. |
| unbundle / sourcemap / minify | defaults: `unbundle=false`, `sourcemap=false`, `minify` unset (off) (`options.ts` L137, L159) | yes | Same as `build.mjs`. No need to set them. |
| `createRequire` banner | not needed | — | For Node ESM, rolldown already emits `var __require = createRequire(import.meta.url)` for bundled `require()` calls. Without the custom banner, the host still imports and exports `Config, apply, inject, name`. |

## Config loader on Node 24

- tsdown docs ([Config file](https://tsdown.dev/options/config-file)): "`native`: Loads TypeScript configuration files using native runtime support. Requires … Node.js 22.18.0+". The `unrun`/`tsx` loaders are optional peers and are not needed.
- Node's [TypeScript docs (v24.x)](https://github.com/nodejs/node/blob/v24.x/doc/api/typescript.md): type stripping is on by default and stable since v24.12.0. Limits: only erasable syntax, relative imports need explicit `.ts` extensions, and `tsconfig.json` is ignored. The repo tsconfig already enforces `erasableSyntaxOnly` and `allowImportingTsExtensions`.
- Trial: `npx tsdown --config-loader native` with a `tsdown.config.ts` worked on Node 24.21.0 with tsdown 0.22.2, 0.22.14 and 0.23.11. The config also passes `tsc --strict --module nodenext`.

## Install footprint

These are fresh `npm install -D tsdown@X --registry=https://registry.npmjs.org` runs on darwin-arm64 with npm 11.19.0. Optional per-platform bindings install only for the host platform.

- **0.23.11: 25 packages, 28 MB.** `tsdown`, `rolldown@1.5.1` with `@rolldown/binding-darwin-arm64`, `@rolldown/pluginutils`, `@oxc-project/types`, `rolldown-plugin-dts@0.31.3`, `yuku@0.30.2` with `@yuku-toolchain/darwin-arm64`, `cac`, `defu`, `empathic`, `fdir`, `get-tsconfig`, `hookable`, `import-without-cache`, `obug`, `picomatch`, `quansync`, `@quansync/fs`, `resolve-pkg-maps`, `tinyexec`, `tinyglobby`, `tinyps`, `unconfig-core`, `verkit`.
- 0.22.14: 31 packages (21 MB). 0.22.2: 43 packages (23 MB), including the Babel 8 RCs.
- **Install scripts: none.** No `preinstall`, `install` or `postinstall` in any of the 0.23.11 packages. Native code ships as prebuilt `optionalDependencies` binaries. In the project tree, `npm install-scripts ls` after adding tsdown lists only `@google/genai` (a no-op `preinstall`), `esbuild` (`postinstall: node install.js`) and `protobufjs`. None of these come from tsdown, and removing `esbuild` drops one.
- `typescript` is an optional peer (`^5 || ^6 || ^7`), and the repo already has it.

## Recommended config

Both outputs were tested with this config on tsdown 0.22.2 and 0.23.11:

- `lib/client.js` runs in a `vm` context through a fake `window.__ModuleLoader__`. It returns `apply` and `inject` and requires only `react`, `react/jsx-runtime` and `@deepseek-ai/dsh-client-ui-primitives`.
- `lib/index.js` imports in Node. Its only bare imports are `@deepseek-ai/*`, `undici`, `zod` and `node:*`.
- Sizes: client 75.4 kB and host 1.58 MB, against 81.7 kB and 1.69 MB from esbuild.

```ts
import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { name: string, version: string }
const define = { __PLUGIN_VERSION__: JSON.stringify(pkg.version) }
const outExtensions = () => ({ js: '.js' })
const clientExternal = (id: string) => id === 'react' || id === 'react/jsx-runtime' || id.startsWith('@deepseek-ai/')

export default defineConfig([
  {
    name: 'host',
    entry: { index: 'src/host/index.ts' },
    outDir: 'lib',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    dts: false,
    outExtensions,
    define,
    deps: { neverBundle: [/^@deepseek-ai\//, 'undici', 'zod'], onlyBundle: false },
    outputOptions: { codeSplitting: false },
  },
  {
    name: 'client',
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    platform: 'browser',
    format: 'cjs',
    target: 'es2022',
    dts: false,
    outExtensions,
    define,
    loader: { '.svg': 'dataurl' },
    deps: { neverBundle: clientExternal, alwaysBundle: id => !clientExternal(id), onlyBundle: false },
    inputOptions: { platform: 'browser' },
    outputOptions: {
      codeSplitting: false,
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
  },
])
```

Script: `"build": "tsdown --config-loader native"`.

Notes:

- `'undici', 'zod'` in the host's `neverBundle` duplicate the automatic `dependencies` rule. A build without them produced the same imports, but listing them keeps the intent explicit.
- The client's `alwaysBundle` copies Harness's rule (`alwaysBundle: specifier => !isRequested(specifier)` in [`packages/client/tsdown.client.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/tsdown.client.ts)): "A require() the table cannot answer is a guaranteed runtime throw". Without it, a future client import of a `dependencies` package such as `zod` would quietly become an unresolvable `require`.
- The `Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })` that esbuild's banner added by hand is now emitted by rolldown's CJS output.
- Automatic JSX comes from tsconfig `"jsx": "react-jsx"`. The output uses `require("react/jsx-runtime")`.

## Open item: THIRD_PARTY_NOTICES

`scripts/build.mjs` builds `THIRD_PARTY_NOTICES.txt` from esbuild's `host.metafile.inputs`. tsdown has no metafile. Two ways to replace it:

- read the module ids of the emitted chunks in tsdown's `hooks: { 'build:done': ({ chunks }) => … }` config option (`src/features/hooks.ts`, called in `src/build.ts` L367). This is not a plugin, so it fits "plugin-free";
- keep a separate post-build script that derives packages another way.

This was out of scope for #39 and should be decided in the migration ticket.
