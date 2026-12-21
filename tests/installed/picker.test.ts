// Real Loader -> bridge routes -> SessionController picker catalog, with the
// installed api-remotes Host-to-Gateway event source driving a consumer cache.
// Not a browser DOM/WebSocket test: the physical browser transport, rendered
// picker selection and live inference are not exercised.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {apply as applyRemotes} from '@deepseek-ai/dsh-api-remotes';
import type {AuthStatus, ModelCatalog} from '../../src/shared/contract.ts';
import {
  BRIDGE,
  BRIDGE_KEY,
  createHarness,
  modelIds,
  settle,
} from './fixture.ts';

type EventSource = (
  signal: AbortSignal,
) => AsyncIterable<{event: string; args: unknown[]}>;

test('installed picker follows pin, visibility and sign-out changes through forwarded events', async (t) => {
  const h = await createHarness(t);
  let eventSource: EventSource | undefined;
  h.ctx.provide('typertGateway', {
    registerRemoteEvents(source: EventSource) {
      assert.equal(
        eventSource,
        undefined,
        'only one installed forwarding source is expected',
      );
      eventSource = source;
      return () => {};
    },
  });
  applyRemotes(h.ctx);
  assert.ok(
    eventSource,
    'installed api-remotes must register its Gateway event source',
  );

  // Refresh the cache only from forwarded frames, never from ctx.on: a
  // Host-only notification cannot make these cached-picker assertions pass.
  const abort = new AbortController();
  let forwardedUpdates = 0;
  let cached: string[] = [];
  let streamError: unknown;
  const consumeEvents = (async () => {
    try {
      for await (const frame of eventSource(abort.signal)) {
        if (frame.event !== 'llm/models-updated') {
          continue;
        }
        assert.deepEqual(
          frame.args,
          [BRIDGE],
          'forwarded updates must identify the bridge, not the native route',
        );
        cached = await h.pickerIds();
        forwardedUpdates++;
      }
    } catch (error) {
      streamError = error;
    }
  })();
  t.after(async () => {
    abort.abort();
    await consumeEvents;
    if (streamError) {
      throw streamError;
    }
  });

  const expectPicker = async (expected: string[], after: number) => {
    // All I/O is immediate fixture data; bound the wait so a missing forwarded
    // notification fails instead of hanging or silently using a fresh read.
    for (let turn = 0; turn < 100; turn++) {
      if (streamError) {
        throw streamError;
      }
      if (
        forwardedUpdates > after &&
        JSON.stringify(cached) === JSON.stringify(expected)
      ) {
        break;
      }
      await settle();
    }
    assert.ok(
      forwardedUpdates > after,
      'visibility/pin/auth change must cross the installed Host-to-Gateway event source',
    );
    assert.deepEqual(
      cached,
      expected,
      'forwarded event must refresh the consumer picker cache',
    );
    assert.deepEqual(
      await h.pickerIds(),
      expected,
      'actual SessionController catalog must match the consumer cache',
    );
    await h.assertNativeUnchanged();
  };

  const id = await h.mount({enterpriseUrl: ''});
  const fiber = h.fiber(id);
  await expectPicker(['mai-code-2', 'mai-code-2-flash'], 0);
  const models = async () => await h.request<ModelCatalog>('models');
  const change = async (
    action: 'pinned-models' | 'hidden-models',
    body: {pinnedModels: string[]} | {hiddenModels: string[]},
    expected: string[],
  ) => {
    // Drain prior immediate fixture events before measuring this mutation.
    await settle();
    const before = forwardedUpdates;
    const status = await h.request<AuthStatus>(action, body);
    assert.deepEqual(
      'pinnedModels' in body
        ? (status.pinnedModels ?? [])
        : status.hiddenModels,
      'pinnedModels' in body ? body.pinnedModels : body.hiddenModels,
    );
    await expectPicker(expected, before);
    assert.equal(h.fiber(id), fiber, `${action} must not restart the plugin`);
  };
  const pin = (pinnedModels: string[], expected: string[]) =>
    change('pinned-models', {pinnedModels}, expected);
  const hide = (hiddenModels: string[], expected: string[]) =>
    change('hidden-models', {hiddenModels}, expected);

  await t.test('pins reorder the picker, pinned first and stable', async () => {
    await pin(['mai-code-2-flash'], ['mai-code-2-flash', 'mai-code-2']);
    await pin([], ['mai-code-2', 'mai-code-2-flash']);
    assert.equal(
      Object.hasOwn(h.config(id), 'pinnedModels'),
      false,
      'unpinning all must unset pinnedModels',
    );
    // Pin insertion order must not replace the catalog-relative ordering.
    await pin(
      ['mai-code-2-flash', 'mai-code-2'],
      ['mai-code-2', 'mai-code-2-flash'],
    );
    await pin(['mai-code-2-flash'], ['mai-code-2-flash', 'mai-code-2']);
  });

  await t.test(
    'hiding filters the picker but keeps management rows restorable',
    async () => {
      await hide(['mai-code-2'], ['mai-code-2-flash']);
      assert.equal(
        (await h.runtime.resolveModelInfo(BRIDGE, 'mai-code-2')).id,
        'mai-code-2',
        'hiding remains advisory for an existing session',
      );
      const hidden = await models();
      assert.deepEqual(
        modelIds(hidden.models),
        ['mai-code-2-flash', 'mai-code-2'],
        'management rows must remain pinned-first and restorable when hidden',
      );
      assert.deepEqual(hidden.status.hiddenModels, ['mai-code-2']);
      await hide([], ['mai-code-2-flash', 'mai-code-2']);
      assert.equal(
        Object.hasOwn(h.config(id), 'hiddenModels'),
        false,
        'revealing all must unset hiddenModels',
      );
      await hide(['mai-code-2', 'mai-code-2-flash'], []);
      assert.deepEqual(
        modelIds((await models()).models),
        ['mai-code-2-flash', 'mai-code-2'],
        'all-hidden must retain the full pinned-first management table',
      );
      await hide(['mai-code-2-flash'], ['mai-code-2']);
      assert.deepEqual(
        (await models()).status.pinnedModels,
        ['mai-code-2-flash'],
        'hiding a pin must retain it',
      );
      await pin([], ['mai-code-2']);
      assert.deepEqual(
        (await models()).status.hiddenModels,
        ['mai-code-2-flash'],
        'unpinning hidden rows must not reveal them',
      );
      await hide([], ['mai-code-2', 'mai-code-2-flash']);
      await pin(['mai-code-2-flash'], ['mai-code-2-flash', 'mai-code-2']);
    },
  );

  await t.test(
    'sign-out empties the picker and keeps the native route untouched',
    async () => {
      const before = forwardedUpdates;
      assert.equal(
        (await h.request<AuthStatus>('logout', {})).authenticated,
        false,
      );
      await expectPicker([], before);
      assert.equal(
        h.records.has(BRIDGE_KEY),
        false,
        'sign-out must delete the bridge fixture credential',
      );
      assert.deepEqual(
        h.credentialWrites,
        [BRIDGE_KEY],
        'native credentials must never be written or deleted',
      );
      assert.equal(
        Object.hasOwn(h.config(id), 'hiddenModels'),
        false,
        'sign-out must unset hiddenModels',
      );
      assert.equal(
        Object.hasOwn(h.config(id), 'pinnedModels'),
        false,
        'sign-out must unset pinnedModels',
      );
      assert.equal(
        h.config(id)['enterpriseUrl'],
        '',
        'sign-out must retain bridge enterprise configuration',
      );
      assert.deepEqual(
        (await models()).models,
        [],
        'sign-out must drop the management snapshot',
      );
      assert.equal(h.fiber(id), fiber, 'sign-out must update without restart');
    },
  );
});
