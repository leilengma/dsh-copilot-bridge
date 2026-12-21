// Installed Loader + LLM + bridge with synthetic credentials and Copilot HTTP.
// Run with `npm run test:installed`; see tests/installed/setup.ts.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {ModelCatalog} from '../../src/shared/contract.ts';
import {BRIDGE, createHarness, MODEL_IDS, modelIds} from './fixture.ts';

test('fixture discovery lists and resolves copilot-bridge/mai-code-2 in SessionController.modelCatalog()', async (t) => {
  const h = await createHarness(t);
  await h.mount();
  assert.deepEqual(
    h.runtime.listProviders().find((provider) => provider.id === BRIDGE),
    {id: BRIDGE, name: 'GitHub Copilot Bridge'},
  );
  const resolved = await h.runtime.resolveModelInfo(BRIDGE, 'mai-code-2');
  assert.equal(resolved.provider, BRIDGE);
  assert.equal(resolved.id, 'mai-code-2');
  assert.equal(resolved.name, 'Fixture mai-code-2');
  assert.deepEqual(resolved.context, {contextWindow: 200_000});
  const group = (await h.catalog()).groups.find((group) => group.id === BRIDGE);
  assert.equal(group?.name, 'GitHub Copilot Bridge');
  assert.deepEqual(await h.pickerIds(), MODEL_IDS);
  assert.deepEqual(
    h.requests,
    [
      'https://api.github.com/copilot_internal/v2/token',
      'https://api.individual.githubcopilot.com/models',
    ],
    'startup and picker resolution must share fixture exchange/discovery',
  );
  const management = await h.request<ModelCatalog>('models');
  assert.equal(management.state, 'ready');
  assert.equal(management.status.provider, BRIDGE);
  assert.deepEqual(modelIds(management.models), MODEL_IDS);
  assert.ok(
    management.models.every((model) => model.protocol === 'openai-responses'),
  );
  assert.equal(
    h.requests.length,
    3,
    'management metadata uses one additional fixture /models request',
  );
  assert.deepEqual(
    h.credentialWrites,
    [],
    'startup must not rewrite either credential',
  );
  assert.deepEqual(
    h.settingWrites,
    [],
    'startup must not auto-configure a native profile',
  );
  await h.assertNativeUnchanged();
});

test('unload/reload leaves the native github-copilot profile, credential and catalog untouched', async (t) => {
  const h = await createHarness(t);
  const entryId = await h.mount();
  await h.catalog();
  await h.fiber(entryId).dispose();
  assert.ok(
    !h.runtime.listProviders().some((provider) => provider.id === BRIDGE),
  );
  assert.equal(h.routes.size, 0, 'unload must remove bridge HTTP routes');
  await h.assertNativeUnchanged();
  await h.mount();
  assert.deepEqual(await h.pickerIds(), MODEL_IDS);
  await h.assertNativeUnchanged();
  assert.equal(
    h.requests.length,
    4,
    'reload must rediscover without reusing a disposed snapshot',
  );
});
