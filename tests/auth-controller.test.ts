import type {CopilotAccount} from '../src/host/auth/account.ts';
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mockHttp} from './helpers/http.ts';
import {
  credentialKey,
  type CredentialKey,
  type CredentialRecord,
} from '@deepseek-ai/dsh-credentials';
import {
  AuthController,
  type EnterpriseConfig,
} from '../src/host/auth/auth-controller.ts';
import type {CredentialStore} from '../src/host/harness/bridge-credentials.ts';
import {authRoutes} from '../src/host/harness/routes.ts';
import {
  ModelPreferences,
  type ModelPreferenceStore,
} from '../src/host/harness/model-preferences.ts';

const BRIDGE = credentialKey('copilot-bridge', 'github');
const NATIVE = credentialKey('llm-pi-ai', 'github-copilot');
const nativeRecord: CredentialRecord = {
  kind: 'grant',
  payload: {type: 'oauth', refresh: 'ghu_native', access: 'a', expires: 1},
};

class FakeCredentials implements CredentialStore {
  readonly records = new Map<string, CredentialRecord>();
  /** Every key read, written, or deleted, in order. */
  readonly touched: string[] = [];
  async readRecord(key: CredentialKey) {
    this.touched.push(key);
    return this.records.get(key);
  }
  async modifyRecord(
    key: CredentialKey,
    update: (
      current: CredentialRecord | undefined,
    ) => Promise<CredentialRecord | undefined>,
  ) {
    this.touched.push(key);
    const next = await update(this.records.get(key));
    if (next !== undefined) {
      this.records.set(key, next);
    }
    return this.records.get(key);
  }
  async deleteRecord(key: CredentialKey) {
    this.touched.push(key);
    this.records.delete(key);
  }
}

/** Mirrors the Host wiring: the saved value is the `https://<host>/` form, or absent. */
class FakeConfig implements EnterpriseConfig, ModelPreferenceStore {
  value = '';
  hidden: string[] | undefined;
  pinned: string[] | undefined;
  readAutoTier() {
    return undefined;
  }
  async writeAutoTier() {}
  readPinned() {
    return this.pinned ?? [];
  }
  async writePinned(ids: readonly string[] | undefined) {
    this.pinned = ids === undefined ? undefined : [...ids];
  }
  canWrite = true;
  failHiddenWrite = false;
  readHidden() {
    return this.hidden ?? [];
  }
  async writeHidden(ids: readonly string[] | undefined) {
    if (this.failHiddenWrite) {
      throw new Error('config write failed');
    }
    this.hidden = ids === undefined ? undefined : [...ids];
  }
  read() {
    return this.value;
  }
  writable() {
    return this.canWrite;
  }
  async write(host: string | undefined) {
    this.value = host === undefined ? '' : `https://${host}/`;
  }
}

interface Harness {
  readonly credentials: FakeCredentials;
  readonly config: FakeConfig;
  readonly started: Array<string | undefined>;
  readonly polls: Array<{access_token: string} | {error: string}>;
  readonly warnings: string[];
  readonly signedIn: CopilotAccount[];
  pollCount: number;
  signedOut: number;
  /** Catalog ids the controller sees; undefined while unknown. */
  catalog: readonly string[] | undefined;
  /** Run the pending poll timer and let its async work settle. */
  tick(ms?: number): Promise<void>;
  readonly controller: AuthController;
}

function harness(
  t: TestContext,
  options: {
    authorize?: (signal: AbortSignal | undefined) => Promise<Response>;
    poll?: () => Response;
  } = {},
): Harness {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: 0});
  const credentials = new FakeCredentials();
  const config = new FakeConfig();
  const h: Harness = {
    credentials,
    config,
    started: [],
    polls: [],
    warnings: [],
    signedIn: [],
    pollCount: 0,
    signedOut: 0,
    catalog: undefined,
    controller: new AuthController(
      () => credentials,
      config,
      new ModelPreferences(config, () => h.catalog, {
        warn: (message) => h.warnings.push(message),
      }),
      {
        info() {},
        warn(message) {
          h.warnings.push(message);
        },
        error() {},
      },
      {
        onSignedIn: (account) => {
          h.signedIn.push(account);
        },
        onSignedOut: () => {
          h.signedOut++;
        },
      },
    ),
    async tick(ms = 5000) {
      t.mock.timers.tick(ms);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
  const routes: Parameters<typeof mockHttp>[1] = {};
  for (const host of ['github.com', 'octocorp.ghe.com']) {
    routes[`https://${host}/login/device/code`] = (_, init) => {
      h.started.push(host);
      return (
        options.authorize?.(init?.signal ?? undefined) ??
        Response.json({
          device_code: 'dev',
          user_code: 'ABCD-1234',
          verification_uri: `https://${host}/login/device`,
          expires_in: 900,
          interval: 5,
        })
      );
    };
    routes[`https://${host}/login/oauth/access_token`] = () => {
      h.pollCount++;
      return (
        options.poll?.() ??
        Response.json(h.polls.shift() ?? {error: 'authorization_pending'})
      );
    };
  }
  mockHttp(t, routes);
  return h;
}

async function signIn(h: Harness, token = 'ghu_new'): Promise<void> {
  await h.controller.login();
  h.polls.push({access_token: token});
  await h.tick();
}

function signedInAs(h: Harness, payload: object) {
  return h.credentials.records.set(BRIDGE, {kind: 'grant', payload});
}

test('sign-in writes only copilot-bridge/github and never touches the native pi-ai record', async (t) => {
  const h = harness(t);
  h.credentials.records.set(NATIVE, nativeRecord);
  await signIn(h, 'ghu_bridge');
  assert.deepEqual(h.credentials.records.get(BRIDGE), {
    kind: 'grant',
    payload: {type: 'github-oauth', token: 'ghu_bridge'},
  });
  assert.equal(h.credentials.records.get(NATIVE), nativeRecord);
  const status = await h.controller.status();
  assert.equal(status.authenticated, true);
  assert.equal(status.provider, 'copilot-bridge');
  await h.controller.logout();
  assert.equal(h.credentials.records.get(NATIVE), nativeRecord);
  assert.ok(
    !h.credentials.touched.includes(NATIVE),
    'native record is never read, written, or deleted',
  );
});

test('a native credential alone does not sign the bridge in', async (t) => {
  const h = harness(t);
  h.credentials.records.set(NATIVE, nativeRecord);
  const status = await h.controller.status();
  assert.equal(status.authenticated, false);
  assert.equal(status.provider, 'copilot-bridge');
});

test('completed sign-in unsets hidden models and notifies the host with the account', async (t) => {
  const h = harness(t);
  h.config.hidden = ['a'];
  await signIn(h, 'ghu_x');
  assert.equal(h.config.hidden, undefined);
  assert.deepEqual(h.signedIn, [{token: 'ghu_x'}]);
  assert.equal((await h.controller.status()).state, 'authenticated');
});

test('sign-out deletes the bridge record, unsets hidden models, keeps enterpriseUrl, and notifies the host', async (t) => {
  const h = harness(t);
  await h.controller.setEnterpriseUrl('octocorp.ghe.com');
  await signIn(h);
  h.config.hidden = ['a'];
  const status = await h.controller.logout();
  assert.equal(status.authenticated, false);
  assert.equal(h.credentials.records.has(BRIDGE), false);
  assert.equal(h.config.hidden, undefined);
  assert.equal(h.config.value, 'https://octocorp.ghe.com/');
  assert.equal(status.enterpriseUrl, 'https://octocorp.ghe.com/');
  assert.equal(h.signedOut, 1);
});

test('sign-out unsets hidden models even without a credential', async (t) => {
  const h = harness(t);
  h.config.hidden = ['a'];
  const status = await h.controller.logout();
  assert.equal(h.config.hidden, undefined);
  assert.equal(status.hiddenModels, undefined);
});

test('hidden-model reset and host hook failures do not fail sign-in or logout', async (t) => {
  const h = harness(t);
  const failing = new AuthController(
    () => h.credentials,
    h.config,
    new ModelPreferences(h.config, () => h.catalog, {
      warn: (message) => h.warnings.push(message),
    }),
    {
      info() {},
      warn(message) {
        h.warnings.push(message);
      },
      error() {},
    },
    {
      onSignedIn: () => {
        throw new Error('hook failed');
      },
      onSignedOut: async () => {
        throw new Error('hook failed');
      },
    },
  );
  h.config.hidden = ['a'];
  h.config.failHiddenWrite = true;
  await failing.login();
  h.polls.push({access_token: 'ghu_x'});
  await h.tick();
  assert.equal((await failing.status()).authenticated, true);
  assert.equal((await failing.logout()).authenticated, false);
  assert.match(h.warnings.join('\n'), /hook failed/);
});

test('slow-down adds five seconds for this login only; retry keeps that interval', async (t) => {
  const h = harness(t);
  await h.controller.login();
  h.polls.push({error: 'slow_down'}, {error: 'authorization_pending'});
  await h.tick();
  await h.tick(9999);
  assert.equal(h.pollCount, 1);
  await h.tick(1);
  await h.tick(9999);
  assert.equal(h.pollCount, 2);
  await h.tick(1);
  assert.equal(h.pollCount, 3);
  h.controller.cancelLogin();
  await h.controller.login();
  await h.tick();
  assert.equal(h.pollCount, 4);
  h.controller.dispose();
});

test('a network failure retries without exposing the transport error', async (t) => {
  const h = harness(t, {
    poll: () => {
      throw new Error('test-device-secret');
    },
  });
  await h.controller.login();
  await h.tick();
  const status = await h.controller.status();
  assert.equal(status.state, 'pending');
  assert.doesNotMatch(JSON.stringify(status), /test-device-secret/);
  await h.tick();
  assert.equal(h.pollCount, 2);
});

test('an unusable token response ends the attempt without exposing the parsing error', async (t) => {
  const h = harness(t, {poll: () => Response.json(null)});
  await h.controller.login();
  await h.tick();
  assert.equal(
    (await h.controller.status()).message,
    'GitHub device polling failed.',
  );
  await h.tick();
  assert.equal(h.pollCount, 1);
});

test('serializing a pending controller does not disclose the sign-in code', async (t) => {
  const h = harness(t);
  const status = await h.controller.login();
  assert.ok(status.userCode);
  assert.ok(!JSON.stringify(h.controller).includes(status.userCode));
  h.controller.dispose();
});

test('a credential write failure ends the flow in error without notifying sign-in', async (t) => {
  const h = harness(t);
  await h.controller.login();
  h.credentials.modifyRecord = async () => {
    throw new Error('credential storage failed');
  };
  h.polls.push({access_token: 'ghu_new'});
  await h.tick();
  const status = await h.controller.status();
  assert.equal(status.authenticated, false);
  assert.equal(status.state, 'error');
  assert.deepEqual(h.signedIn, []);
});

test('an already-authenticated login answers status without restarting OAuth', async (t) => {
  const h = harness(t);
  signedInAs(h, {token: 'ghu_test'});
  assert.equal((await h.controller.login()).authenticated, true);
  assert.deepEqual(h.started, []);
});

test('a malformed bridge record reads as signed out', async (t) => {
  const h = harness(t);
  signedInAs(h, {refresh: 'ghu_old_format'});
  assert.equal((await h.controller.status()).authenticated, false);
});

test('status lists the catalog and saved hidden ids, sorted, only when signed in', async (t) => {
  const h = harness(t);
  h.catalog = ['z-model', 'a-model'];
  h.config.hidden = ['z-model', 'z-model', 'gone'];
  assert.equal((await h.controller.status()).availableModels, undefined);
  signedInAs(h, {token: 'ghu_test'});
  const status = await h.controller.status();
  assert.deepEqual(status.availableModels, ['a-model', 'z-model']);
  assert.equal(status.modelCount, 2);
  assert.deepEqual(status.hiddenModels, ['z-model']);
  assert.deepEqual(
    h.config.hidden,
    ['z-model', 'z-model', 'gone'],
    'status never prunes the saved list',
  );
  h.catalog = undefined;
  const unknown = await h.controller.status();
  assert.equal(unknown.availableModels, undefined);
  assert.deepEqual(unknown.hiddenModels, ['z-model', 'gone']);
});

async function postHidden(h: Harness, body: unknown, raw = false) {
  const route = authRoutes(h.controller).find((route) =>
    route.path.endsWith('/hidden-models'),
  );
  assert.ok(route);
  assert.deepEqual(route.methods, ['POST']);
  assert.equal(route.requestBody, 'buffered');
  return route.fetch(
    new Request('https://localhost/api/copilot-bridge/hidden-models', {
      method: 'POST',
      body: raw ? String(body) : JSON.stringify(body),
    }),
  );
}

test('hidden-models route rejects malformed bodies and ids outside a known catalog without saving', async (t) => {
  const h = harness(t);
  signedInAs(h, {token: 'ghu_test'});
  h.catalog = ['a', 'b'];
  for (const body of [
    null,
    {},
    {hiddenModels: 'a'},
    {hiddenModels: [1]},
    {hiddenModels: ['']},
    {hiddenModels: ['unknown']},
    {hiddenModels: ['A']},
  ]) {
    const response = await postHidden(h, body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);
    assert.equal(h.config.hidden, undefined);
  }
  assert.equal((await postHidden(h, '{', true)).status, 400);
});

test('hidden-models route refuses a read-only profile without changing its saved selection', async (t) => {
  const h = harness(t);
  signedInAs(h, {token: 'ghu_test'});
  h.config.hidden = ['a'];
  h.config.canWrite = false;
  const response = await postHidden(h, {hiddenModels: ['b']});
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /settings service/);
  assert.deepEqual(h.config.hidden, ['a']);
});

test('hidden-models route deduplicates, hides all, and unsets the key on an empty list', async (t) => {
  const h = harness(t);
  signedInAs(h, {token: 'ghu_test'});
  h.catalog = ['a', 'b'];
  const response = await postHidden(h, {hiddenModels: ['a', 'a', 'b']});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.value.hiddenModels, ['a', 'b']);
  assert.deepEqual(h.config.hidden, ['a', 'b']);
  assert.equal((await postHidden(h, {hiddenModels: []})).status, 200);
  assert.equal(h.config.hidden, undefined);
});

test('accepts any ids while the catalog is unknown; surfaces persistence errors', async (t) => {
  const h = harness(t);
  signedInAs(h, {token: 'ghu_test'});
  assert.equal((await postHidden(h, {hiddenModels: ['a']})).status, 200);
  assert.deepEqual(h.config.hidden, ['a']);
  h.config.failHiddenWrite = true;
  assert.equal((await postHidden(h, {hiddenModels: []})).status, 500);
  assert.deepEqual(h.config.hidden, ['a']);
});

test('signs in against the configured enterprise host and stores it in the bridge record', async (t) => {
  const h = harness(t);
  const saved = await h.controller.setEnterpriseUrl(
    'https://octocorp.ghe.com/',
  );
  assert.equal(saved.githubHost, 'octocorp.ghe.com');
  assert.equal(saved.enterpriseUrl, 'https://octocorp.ghe.com/');
  const pending = await h.controller.login();
  assert.deepEqual(h.started, ['octocorp.ghe.com']);
  assert.equal(pending.state, 'pending');
  assert.equal(
    pending.verificationUri,
    'https://octocorp.ghe.com/login/device',
  );
  h.polls.push({access_token: 'ghu_test'});
  await h.tick();
  assert.deepEqual(h.credentials.records.get(BRIDGE), {
    kind: 'grant',
    payload: {
      type: 'github-oauth',
      token: 'ghu_test',
      enterpriseHost: 'octocorp.ghe.com',
    },
  });
  assert.deepEqual(h.signedIn, [
    {token: 'ghu_test', enterpriseHost: 'octocorp.ghe.com'},
  ]);
  const status = await h.controller.status();
  assert.equal(status.authenticated, true);
  assert.equal(status.signedInHost, undefined);
});

test('an empty URL resets the saved value to github.com', async (t) => {
  const h = harness(t);
  await h.controller.setEnterpriseUrl('octocorp.ghe.com');
  const reset = await h.controller.setEnterpriseUrl('');
  assert.equal(reset.enterpriseUrl, '');
  assert.equal(reset.githubHost, 'github.com');
});

test('rejects an invalid URL without touching the saved value', async (t) => {
  const h = harness(t);
  await h.controller.setEnterpriseUrl('octocorp.ghe.com');
  await assert.rejects(h.controller.setEnterpriseUrl('ftp://nope'));
  assert.equal(h.config.value, 'https://octocorp.ghe.com/');
});

test('refuses to save when the configuration is not writable', async (t) => {
  const h = harness(t);
  h.config.canWrite = false;
  await assert.rejects(
    h.controller.setEnterpriseUrl('octocorp.ghe.com'),
    /settings service/,
  );
});

for (const lifecycle of ['dispose', 'logout', 'host-switch'] as const) {
  test(`${lifecycle} during device authorization aborts the request and its late response cannot schedule polling`, async (t) => {
    let release!: (device: Response) => void;
    const response = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let signal: AbortSignal | undefined;
    const h = harness(t, {
      authorize: async (requestSignal) => {
        signal = requestSignal;
        return response;
      },
    });
    const pending = h.controller.login();
    const cancelled = assert.rejects(pending, /cancelled/);
    await new Promise((resolve) => setImmediate(resolve));
    if (lifecycle === 'dispose') {
      h.controller.dispose();
    } else if (lifecycle === 'logout') {
      await h.controller.logout();
    } else {
      await h.controller.setEnterpriseUrl('acme.ghe.com');
      await h.controller.setEnterpriseUrl('');
    }
    release(
      Response.json({
        device_code: 'late-device',
        user_code: 'LATE-CODE',
        expires_in: 900,
        interval: 5,
      }),
    );
    await cancelled;
    assert.equal(signal?.aborted, true);
    h.polls.push({access_token: 'ghu_stale'});
    await h.tick();
    assert.equal((await h.controller.status()).state, 'signed-out');
    assert.deepEqual(h.signedIn, []);
    assert.equal(h.pollCount, 0);
    assert.equal(h.credentials.records.size, 0);
    if (lifecycle === 'dispose') {
      await assert.rejects(h.controller.login(), /disposed/);
    }
  });
}

for (const lifecycle of ['dispose', 'logout', 'host-switch'] as const) {
  for (const replacement of [false, true]) {
    test(`${lifecycle} before a queued credential mutation prevents stale sign-in${replacement ? ' without overwriting replacement account or preferences' : ''}`, async (t) => {
      const h = harness(t);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const modify = h.credentials.modifyRecord.bind(h.credentials);
      h.credentials.modifyRecord = async (key, update) => {
        await gate;
        return modify(key, update);
      };
      await h.controller.login();
      h.polls.push({access_token: 'ghu_stale'});
      await h.tick();
      if (lifecycle === 'dispose') {
        h.controller.dispose();
      } else if (lifecycle === 'logout') {
        await h.controller.logout();
      } else {
        await h.controller.setEnterpriseUrl('replacement.ghe.com');
      }
      if (replacement) {
        signedInAs(h, {token: 'ghu_replacement'});
      }
      h.config.hidden = ['replacement-hidden'];
      h.config.pinned = ['replacement-pinned'];
      release();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(
        h.credentials.records.get(BRIDGE),
        replacement
          ? {kind: 'grant', payload: {token: 'ghu_replacement'}}
          : undefined,
      );
      assert.deepEqual(h.config.hidden, ['replacement-hidden']);
      assert.deepEqual(h.config.pinned, ['replacement-pinned']);
      assert.deepEqual(h.signedIn, []);
    });
  }
}

for (const boundary of [
  'credential-write',
  'credential-readback',
  'hidden-reset',
  'pinned-reset',
] as const) {
  test(`cancellation during ${boundary} leaves replacement preferences and sign-in hook untouched`, async (t) => {
    const h = harness(t);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let waiting = false;
    const wait = async () => {
      waiting = true;
      await gate;
    };
    await h.controller.login();
    if (boundary === 'credential-write') {
      const modify = h.credentials.modifyRecord.bind(h.credentials);
      h.credentials.modifyRecord = async (key, update) => {
        const result = await modify(key, update);
        await wait();
        return result;
      };
    } else if (boundary === 'credential-readback') {
      const read = h.credentials.readRecord.bind(h.credentials);
      h.credentials.readRecord = async (key) => {
        const result = await read(key);
        await wait();
        return result;
      };
    } else if (boundary === 'hidden-reset') {
      const write = h.config.writeHidden.bind(h.config);
      h.config.writeHidden = async (ids) => {
        await write(ids);
        await wait();
      };
    } else {
      const write = h.config.writePinned.bind(h.config);
      h.config.writePinned = async (ids) => {
        await write(ids);
        await wait();
      };
    }
    h.polls.push({access_token: 'ghu_cancelled'});
    await h.tick();
    assert.ok(waiting, `fixture must reach ${boundary} before cancellation`);
    h.controller.dispose();
    signedInAs(h, {token: 'ghu_replacement'});
    h.config.hidden = ['replacement-hidden'];
    h.config.pinned = ['replacement-pinned'];
    release();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(h.credentials.records.get(BRIDGE), {
      kind: 'grant',
      payload: {token: 'ghu_replacement'},
    });
    assert.deepEqual(h.config.hidden, ['replacement-hidden']);
    assert.deepEqual(h.config.pinned, ['replacement-pinned']);
    assert.deepEqual(h.signedIn, []);
  });
}

test('changing the host cancels a pending device flow', async (t) => {
  const h = harness(t);
  await h.controller.login();
  const status = await h.controller.setEnterpriseUrl('octocorp.ghe.com');
  assert.equal(status.state, 'signed-out');
  h.polls.push({access_token: 'ghu_stale'});
  await h.tick();
  assert.equal(h.credentials.records.size, 0);
});

test('reports a credential issued by a different host than the configured one', async (t) => {
  const h = harness(t);
  await signIn(h, 'ghu_dotcom');
  const status = await h.controller.setEnterpriseUrl('octocorp.ghe.com');
  assert.equal(status.authenticated, true);
  assert.equal(status.signedInHost, 'github.com');
  assert.equal(status.githubHost, 'octocorp.ghe.com');
});

test('a denied authorization ends the flow with a message and stores nothing', async (t) => {
  const h = harness(t);
  await h.controller.login();
  h.polls.push({error: 'access_denied'});
  await h.tick();
  const status = await h.controller.status();
  assert.equal(status.state, 'denied');
  assert.match(status.message ?? '', /denied/);
  assert.equal(h.credentials.records.size, 0);
  assert.deepEqual(h.signedIn, []);
});
