import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ModelPreferences} from '../src/host/harness/model-preferences.ts';

test('catalog outages preserve saved pins without permitting new ones', async () => {
  const writes: Array<readonly string[] | undefined> = [];
  const warnings: string[] = [];
  const preferences = new ModelPreferences(
    {
      writable: () => true,
      readHidden: () => ['hidden'],
      readAutoTier: () => undefined,
      writeAutoTier: async () => {},
      readPinned: () => ['saved'],
      writeHidden: async () => {},
      writePinned: async (ids) => {
        writes.push(ids);
      },
    },
    () => {
      throw new Error('catalog unavailable');
    },
    {warn: (message) => warnings.push(message)},
  );
  assert.deepEqual(preferences.snapshot(), {
    hiddenModels: ['hidden'],
    pinnedModels: ['saved'],
  });
  await preferences.setPinned(['saved']);
  await assert.rejects(
    preferences.setPinned(['saved', 'new']),
    /supported account model list/,
  );
  assert.deepEqual(writes, [['saved']]);
  assert.match(warnings[0] ?? '', /catalog unavailable/);
});
