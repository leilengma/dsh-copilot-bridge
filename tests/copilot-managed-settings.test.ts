import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readCopilotManagedModel} from '../src/host/copilot/copilot-managed-settings.ts';

const account = {token: 'bridge-test-grant'};

test('reads GitHub managed Auto using the bridge OAuth grant and projects only the model', async () => {
  const managedModel = await readCopilotManagedModel(account, {
    fetch: async (url, init) => {
      assert.equal(
        url,
        'https://api.github.com/copilot_internal/managed_settings',
      );
      assert.equal(init?.method, 'GET');
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer bridge-test-grant',
      );
      assert.equal(init?.redirect, 'error');
      assert.ok(init?.signal);
      return Response.json({
        model: 'auto',
        autoTier: 'balance',
        permissions: {model: 'legacy'},
      });
    },
  });
  assert.equal(managedModel, 'auto');
});

test('uses the saved Enterprise issuer and reads the legacy model when the top-level key is absent', async () => {
  const managedModel = await readCopilotManagedModel(
    {token: 'enterprise-test-grant', enterpriseHost: 'acme.ghe.com'},
    {
      fetch: async (url, init) => {
        assert.equal(
          url,
          'https://api.acme.ghe.com/copilot_internal/managed_settings',
        );
        assert.equal(
          new Headers(init?.headers).get('authorization'),
          'Bearer enterprise-test-grant',
        );
        return Response.json({permissions: {model: 'claude-sonnet-5.5'}});
      },
    },
  );
  assert.equal(managedModel, 'claude-sonnet-5.5');
});

test('never treats a legacy model as managed if the top-level setting is present but unusable', async () => {
  for (const model of ['unmanaged', null, [], {}, '', 'line\nbreak']) {
    const result = await readCopilotManagedModel(account, {
      fetch: async () => Response.json({model, permissions: {model: 'auto'}}),
    });
    assert.equal(
      result,
      undefined,
      `top-level ${JSON.stringify(model)} has precedence`,
    );
  }
});

test('treats missing settings, malformed bodies, and provider failures as unverified', async () => {
  for (const response of [
    Response.json({}),
    Response.json({autoTier: 'balance'}),
    Response.json([{model: 'auto'}]),
    new Response('not json'),
    ...[401, 403, 404, 466, 500].map((status) =>
      Response.json({model: 'auto'}, {status}),
    ),
  ]) {
    const result = await readCopilotManagedModel(account, {
      fetch: async () => response,
    });
    assert.equal(result, undefined);
  }
  await assert.doesNotReject(async () => {
    assert.equal(
      await readCopilotManagedModel(account, {
        fetch: async () => {
          throw new Error('test transport may include secrets');
        },
      }),
      undefined,
    );
  });
});

test('does not send credentials for an invalid issuer or a cancelled call', async () => {
  let requests = 0;
  const fetch = async () => {
    requests++;
    return Response.json({model: 'auto'});
  };
  for (const enterpriseHost of [
    'acme.ghe.com@unexpected.com',
    'acme.ghe.com:80',
    'acme.ghe.com/path',
    'acme..ghe.com',
  ]) {
    assert.equal(
      await readCopilotManagedModel({...account, enterpriseHost}, {fetch}),
      undefined,
    );
  }
  assert.equal(
    await readCopilotManagedModel(account, {
      fetch,
      signal: AbortSignal.abort(),
    }),
    undefined,
  );
  assert.equal(requests, 0);
});

test('does not publish a result when cancelled during a request', async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | undefined;
  const result = await readCopilotManagedModel(account, {
    signal: controller.signal,
    fetch: async (_url, init) => {
      requestSignal = init?.signal ?? undefined;
      controller.abort();
      return Response.json({model: 'auto'});
    },
  });
  assert.equal(requestSignal?.aborted, true);
  assert.equal(result, undefined);
});
