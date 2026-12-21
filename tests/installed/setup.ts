// Preloaded with --import by `npm run test:installed`, which runs under the
// installed Harness Electron in Node mode. Every @deepseek-ai import, from the
// tests and from the plugin bundle alike, resolves to the installed app's copy,
// so the tests exercise the shipped Harness, not this checkout's devDependencies.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

assert.ok(
  process.versions.electron,
  'run with the installed Harness executable and ELECTRON_RUN_AS_NODE=1',
);
// <App>.app/Contents/MacOS/<exe> -> <App>.app/Contents/Resources/app.asar/dsh/node_modules
const modules =
  process.env.DSH_HARNESS_MODULES ??
  path.resolve(process.execPath, '../../Resources/app.asar/dsh/node_modules');
const hostParent = pathToFileURL(path.join(modules, '__installed__.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    return specifier.startsWith('@deepseek-ai/')
      ? nextResolve(specifier, {...context, parentURL: hostParent})
      : nextResolve(specifier, context);
  },
});
