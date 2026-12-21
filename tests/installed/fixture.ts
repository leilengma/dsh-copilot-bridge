// Memory-only Harness for the installed-runtime tests. No desktop services are
// started: only the installed Loader, LLM registry, native pi-ai adapter and
// the SessionController catalog method, with fake credentials, settings,
// routes and Copilot HTTP. tests/installed/setup.ts redirects @deepseek-ai.
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import type {TestContext} from 'node:test';
import {pathToFileURL} from 'node:url';
import {Context} from '@deepseek-ai/cordis';
import {Loader} from '@deepseek-ai/cordis-plugin-loader';
import type {ConnectionFetchRoute} from '@deepseek-ai/dsh-client-connection';
import type {
  CredentialKey,
  CredentialRecord,
} from '@deepseek-ai/dsh-credentials';
import {LlmRuntime} from '@deepseek-ai/dsh-llm';
import {SessionController} from '@deepseek-ai/dsh-api-session-controller';
import {
  BRIDGE_PROVIDER as BRIDGE,
  BRIDGE_RECORD_KEY as BRIDGE_KEY,
  type ApiEnvelope,
} from '../../src/shared/contract.ts';

export {BRIDGE, BRIDGE_KEY};

const NATIVE = 'github-copilot';
const NATIVE_KEY = 'llm-pi-ai/github-copilot';
export const MODEL_IDS = ['mai-code-2', 'mai-code-2-flash'];
const TOKEN_URL = 'https://api.github.com/copilot_internal/v2/token';
const MODELS_URL = 'https://api.individual.githubcopilot.com/models';
const MANAGED_SETTINGS_URL =
  'https://api.github.com/copilot_internal/managed_settings';

export function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}
export function modelIds(models: readonly {id: string}[]) {
  return models.map((model) => model.id);
}

const modelsPayload = {
  data: MODEL_IDS.map((id) => ({
    id,
    name: `Fixture ${id}`,
    model_picker_enabled: true,
    supported_endpoints: ['/chat/completions', '/responses'],
    capabilities: {
      type: 'chat',
      limits: {max_context_window_tokens: 200_000, max_output_tokens: 32_000},
      supports: {tool_calls: true, streaming: true},
    },
  })),
};

// Not a devDependency, so typed here with what the fixture uses.
interface PiAiModule {
  Config(config: {providers: Record<string, object>}): {
    providers: {get(): unknown};
  };
  apply(ctx: Context, config: unknown): void;
}

type Inference = (init: RequestInit) => Response | Promise<Response>;
type PluginConfig = Record<string, unknown>;

/**
 * Mount the bridge from COPILOT_BRIDGE_ENTRY (a packed lib/index.js), or this
 * checkout's lib/index.js, into an installed-runtime Harness. All HTTP is
 * fixture data; sockets are blocked. Cleanup runs when the test finishes.
 */
export async function createHarness(
  t: TestContext,
  {
    models = modelsPayload,
    inference = new Map<string, Inference>(),
  }: {models?: unknown; inference?: Map<string, Inference>} = {},
) {
  const unexpectedNetwork: string[] = [];
  const requests: string[] = [];
  const rejectNetwork = (kind: string): never => {
    unexpectedNetwork.push(kind);
    throw new Error(`unexpected network: ${kind}`);
  };
  // The fetch allowlist is exhaustive, including inference. The socket guard
  // also blocks SDKs that bypass global fetch; swallowed errors still fail.
  t.mock.method(net.Socket.prototype, 'connect', () =>
    rejectNetwork('socket connection'),
  );
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const fixture = inference.get(url.split('?')[0] ?? url);
      if (
        url !== TOKEN_URL &&
        url !== MODELS_URL &&
        url !== MANAGED_SETTINGS_URL &&
        !fixture
      ) {
        return rejectNetwork('non-fixture fetch');
      }
      if (url !== MANAGED_SETTINGS_URL) {
        requests.push(url);
      }
      assert.equal(init.method ?? 'GET', fixture ? 'POST' : 'GET');
      assert.equal(init.redirect, 'error');
      assert.equal(init.signal?.aborted, false);
      const headers = new Headers(init.headers);
      assert.match(headers.get('user-agent') ?? '', /^deepseek-harness\//);
      if (url === MANAGED_SETTINGS_URL) {
        assert.equal(
          headers.get('authorization'),
          'Bearer fixture-bridge-oauth',
        );
        return Response.json({model: 'unmanaged'});
      }
      if (url === TOKEN_URL) {
        assert.equal(
          headers.get('authorization'),
          'Bearer fixture-bridge-oauth',
          'exchange must use only the bridge fixture credential',
        );
        return Response.json({
          token: 'fixture-copilot-access',
          expires_at: Date.now() / 1000 + 3600,
          refresh_in: 1800,
          endpoints: {api: 'https://api.individual.githubcopilot.com'},
        });
      }
      assert.equal(
        headers.get('authorization'),
        'Bearer fixture-copilot-access',
        'discovery/inference must use the exchanged fixture token',
      );
      return fixture ? fixture(init) : Response.json(models);
    },
  );

  const ctx = new Context();
  t.after(async () => {
    await ctx.fiber.dispose();
    assert.deepEqual(
      unexpectedNetwork,
      [],
      'no unexpected network, even if a runtime caught the rejection',
    );
  });

  const entry = path.resolve(
    process.env.COPILOT_BRIDGE_ENTRY ??
      new URL('../../lib/index.js', import.meta.url).pathname,
  );
  const bridge: unknown = await import(pathToFileURL(entry).href);
  const piAi = (await import(
    '@deepseek-ai/dsh-llm-pi-ai' as string
  )) as PiAiModule;
  const loader = new Loader(ctx);
  const runtime = new LlmRuntime(ctx);

  const records = new Map<string, CredentialRecord>([
    [
      BRIDGE_KEY,
      {
        kind: 'grant',
        payload: {type: 'github-oauth', token: 'fixture-bridge-oauth'},
      },
    ],
    [
      NATIVE_KEY,
      {
        kind: 'grant',
        payload: {
          type: 'oauth',
          access: 'fixture-native-only',
          refresh: 'fixture-native-only',
          expires: Number.MAX_SAFE_INTEGER,
        },
      },
    ],
  ]);
  const originalNativeRecord = structuredClone(records.get(NATIVE_KEY));
  const credentialWrites: string[] = [];
  ctx.provide('credentials', {
    async readRecord(key: CredentialKey) {
      assert.ok(
        key === BRIDGE_KEY || key === NATIVE_KEY,
        'unexpected credential read',
      );
      return records.get(key);
    },
    async modifyRecord(
      key: CredentialKey,
      update: (
        record: CredentialRecord | undefined,
      ) => Promise<CredentialRecord | undefined>,
    ) {
      assert.equal(key, BRIDGE_KEY, 'only bridge credentials may be written');
      credentialWrites.push(key);
      const next = await update(records.get(key));
      if (next !== undefined) {
        records.set(key, next);
        ctx.emit('credentials/record-updated', key);
      }
      return records.get(key);
    },
    async deleteRecord(key: CredentialKey) {
      assert.equal(key, BRIDGE_KEY, 'only bridge credentials may be deleted');
      credentialWrites.push(key);
      records.delete(key);
      ctx.emit('credentials/record-updated', key);
    },
  });

  const nativeConfig = piAi.Config({providers: {[NATIVE]: {}}});
  const originalNativeConfig = structuredClone(nativeConfig.providers.get());
  piAi.apply(ctx, nativeConfig);
  await settle();
  const nativeModels = await runtime.listModels(NATIVE);
  assert.ok(
    nativeModels.length > 0,
    'installed native catalog must be populated',
  );
  const originalListModels = runtime.listModels;

  const routes = new Map<string, ConnectionFetchRoute>();
  ctx.provide('connection', {
    fetch: {
      register(route: ConnectionFetchRoute) {
        assert.ok(!routes.has(route.path), `duplicate route ${route.path}`);
        routes.set(route.path, route);
        return async () => {
          routes.delete(route.path);
        };
      },
    },
  });
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({provider: BRIDGE, model: 'mai-code-2'}),
  });

  let entryId = '';
  const settingWrites: PluginConfig[] = [];
  const config = (id: string): PluginConfig =>
    (loader.resolve(id).options.config ?? {}) as PluginConfig;
  const fiber = (id: string) => {
    const {fiber} = loader.resolve(id);
    assert.ok(fiber, `entry ${id} is not loaded`);
    return fiber;
  };
  const updateConfig = async (id: string, next: PluginConfig) => {
    assert.equal(
      id,
      entryId,
      'settings writes must target only the fixture bridge entry',
    );
    settingWrites.push(structuredClone(next));
    await loader.update(id, {config: next});
  };
  const isPreference = (key: unknown) =>
    key === 'hiddenModels' || key === 'pinnedModels';
  ctx.provide('settings', {
    configure: () => () => {},
    async update(id: string, patch: PluginConfig) {
      const keys = Object.keys(patch);
      assert.equal(keys.length, 1, 'one preference per settings update');
      assert.ok(
        isPreference(keys[0]),
        'only bridge model preferences may be updated',
      );
      await updateConfig(id, {...config(id), ...patch});
    },
    async mutate(id: string, ops: {op: string; path: string[]}[]) {
      assert.equal(ops.length, 1);
      const key = ops[0]?.path[0] ?? '';
      assert.ok(
        isPreference(key),
        'only bridge model preferences may be unset',
      );
      assert.deepEqual(ops, [{op: 'unset', path: [key]}]);
      const next = {...config(id)};
      delete next[key];
      await updateConfig(id, next);
    },
  });

  loader.builtins['bridge'] = bridge;
  const updates: string[] = [];
  ctx.on('llm/models-updated', (provider: string) => {
    updates.push(provider);
  });

  const mount = async (pluginConfig: PluginConfig = {}) => {
    entryId = await loader.create({
      name: 'cordis:bridge',
      config: pluginConfig,
    });
    await loader.await();
    await settle();
    assert.ok(
      runtime.listProviders().some((provider) => provider.id === BRIDGE),
      'bridge Loader entry must register its adapter',
    );
    return entryId;
  };
  const request = async <T>(action: string, body?: unknown): Promise<T> => {
    const route = routes.get(`/api/copilot-bridge/${action}`);
    assert.ok(route, `missing route ${action}`);
    const response = await route.fetch(
      new Request(`https://localhost/api/copilot-bridge/${action}`, {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined
          ? {}
          : {
              headers: {'content-type': 'application/json'},
              body: JSON.stringify(body),
            }),
      }),
    );
    const envelope = (await response.json()) as ApiEnvelope<T>;
    assert.equal(response.status, 200, `route ${action} must succeed`);
    assert.doesNotMatch(
      JSON.stringify(envelope),
      /fixture-(?:bridge-oauth|copilot-access|native-only)/,
      'routes must not expose fixture secrets',
    );
    assert.ok(envelope.ok, `route ${action} must return a success envelope`);
    return envelope.value;
  };
  // Invoke the installed public catalog method, not a reconstruction. Full
  // SessionController startup needs unrelated session/persistence services.
  const catalog = async () => {
    const result = await SessionController.prototype.modelCatalog.call({
      ctx,
    } as unknown as SessionController);
    assert.deepEqual(
      result.failures,
      [],
      'no provider failure may be hidden by an empty picker',
    );
    return result;
  };
  const pickerIds = async (provider = BRIDGE) =>
    modelIds(
      (await catalog()).groups.find((group) => group.id === provider)?.models ??
        [],
    );
  const assertNativeUnchanged = async () => {
    assert.deepEqual(
      nativeConfig.providers.get(),
      originalNativeConfig,
      'native profile was changed',
    );
    assert.deepEqual(
      records.get(NATIVE_KEY),
      originalNativeRecord,
      'native credential was changed',
    );
    assert.equal(
      runtime.listModels,
      originalListModels,
      'bridge must not wrap runtime.listModels',
    );
    assert.deepEqual(
      await runtime.listModels(NATIVE),
      nativeModels,
      'native catalog was changed',
    );
    assert.deepEqual(
      await pickerIds(NATIVE),
      modelIds(nativeModels),
      'native picker group was changed',
    );
    assert.ok(
      updates.every((provider) => provider === BRIDGE),
      'bridge must notify only its own route',
    );
  };

  return {
    ctx,
    loader,
    runtime,
    records,
    routes,
    requests,
    credentialWrites,
    settingWrites,
    config,
    fiber,
    mount,
    request,
    catalog,
    pickerIds,
    assertNativeUnchanged,
  };
}
