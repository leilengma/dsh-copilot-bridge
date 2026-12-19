import assert from 'node:assert/strict';
import {test, beforeEach, type TestContext} from 'node:test';
import {mockHttp} from './helpers/http.ts';
import {
  attributionHeaders,
  createAssistantMessage,
  createToolResultMessage,
  ReasoningEffortId,
  ToolCallId,
} from '@deepseek-ai/dsh-llm';
import type {
  ContentBlock,
  GenerateOptions,
  RequestMessage,
  StreamChunk,
} from '@deepseek-ai/dsh-llm';
import {BridgeAdapter} from '../src/host/harness/llmAdapter/bridge-adapter.ts';
import {StockCopilot} from '../src/host/harness/llmAdapter/stock-copilot.ts';
import {copilotReplayNanoAiu} from '../src/host/harness/llmAdapter/replay.ts';
import {runCreditsProjection} from '../src/host/harness/run-credits.ts';
import {
  Session,
  SessionId,
  SessionLogOffset,
  SessionSeq,
  type SessionEvent,
} from '@deepseek-ai/dsh-session';
import type {AccessToken} from '../src/host/auth/access-token.ts';
import {
  projectCatalog,
  type CatalogSnapshot,
} from '../src/host/copilot/live-catalog.ts';
import {
  anthropicThinkingPayload,
  modelsPayload,
  opus55Payload,
} from './fixtures/copilot-models.ts';

beforeEach((t) => {
  if ('mock' in t) {
    mockHttp(t, {});
  }
});

const BASE = 'https://api.enterprise.githubcopilot.com';
const autoSnapshot: CatalogSnapshot = {
  generation: 1,
  models: projectCatalog({
    data: modelsPayload.data.map((row) => ({
      ...row,
      ...(['gpt-6', 'claude-sonnet-5'].includes(row.id)
        ? {billing: {auto_discount: 0}}
        : {}),
      ...(row.id === 'kimi-k3'
        ? {
            billing: {auto_discount: 0},
            capabilities: {
              ...row.capabilities,
              limits: {
                max_context_window_tokens: 120_000,
                max_output_tokens: 8_000,
              },
            },
          }
        : {}),
    })),
  }),
};

function autoAdapter(hidden: readonly string[] = []) {
  return adapter({catalog: {ready: async () => autoSnapshot}}, hidden).instance;
}

test('Auto is offered only for a marked pool and can be hidden independently', async () => {
  assert.equal(
    (await autoAdapter().listModels('copilot-bridge'))[0]?.id,
    'auto',
  );
  assert.equal(
    (await autoAdapter(['auto']).listModels('copilot-bridge')).some(
      ({id}) => id === 'auto',
    ),
    false,
  );
  assert.equal(
    (await adapter().instance.listModels('copilot-bridge')).some(
      ({id}) => id === 'auto',
    ),
    false,
  );
  const resolved = await autoAdapter().resolveModel('copilot-bridge', 'auto');
  assert.equal(resolved.reasoning, undefined);
  assert.deepEqual(resolved.inputModalities, ['text']);
  assert.equal(resolved.context?.contextWindow, 120_000);
});

test('Auto selects on dispatch and forwards the selected model and session token', async (t) => {
  const http = fakeFetch(
    t,
    () =>
      Response.json({
        selected_model: {id: 'gpt-6'},
        session_token: 'router-session',
        expires_at: Math.floor(Date.now() / 1000) + 300,
      }),
    sse(responsesText('routed')),
  );
  const prepared = await autoAdapter().prepareCall('copilot-bridge', 'auto');
  assert.equal(prepared.model.id, 'auto');
  assert.equal(http.requests.length, 0);
  const chunks = await collect(
    prepared.stream(
      request('auto', {
        messages: [user('earlier'), user('latest')],
        maxTokens: 30_000,
      }),
    ),
  );
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
  const [selector, chat] = http.requests;
  assert.equal(selector?.url, `${BASE}/auto`);
  assert.equal(selector?.headers.get('authorization'), 'Bearer tok-1');
  assert.equal(selector?.headers.get('x-github-api-version'), '2026-08-01');
  assert.equal(selector?.redirect, 'error');
  assert.deepEqual(selector?.body, {prompt: 'latest'});
  assert.equal(chat?.url, `${BASE}/responses`);
  assert.equal(chat?.body.model, 'gpt-6');
  assert.equal(chat?.body.max_output_tokens, 8_000);
  assert.equal(chat?.headers.get('copilot-session-token'), 'router-session');
});

function autoSelection(sessionToken: string, id = 'gpt-6') {
  return Response.json({
    selected_model: {id},
    session_token: sessionToken,
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
}

test('stock Auto selects once per stream and pins the credential, endpoint and session through a refresh', async (t) => {
  const original = token(1);
  const nextBase = 'https://api.business.githubcopilot.com';
  let current = original;
  const {instance} = adapter({
    catalog: {
      ready: async () => ({...autoSnapshot, generation: current.generation}),
    },
    autoTier: () => 'efficiency',
    stock: new StockCopilot(),
    tokens: {
      current: async () => current,
      invalidate: () =>
        assert.fail('stock Auto must not invalidate during an attempt'),
    },
  });
  const http = fakeFetch(
    t,
    () => {
      current = {...token(2, nextBase), signal: original.signal};
      return autoSelection('first-session');
    },
    sse(responsesText('first')),
    () => autoSelection('second-session'),
    sse(responsesText('second')),
  );
  const prepared = await instance.prepareCall('copilot-bridge', 'auto');
  assert.equal(prepared.model.id, 'auto');
  assert.equal(http.requests.length, 0);
  for (const stream of [
    prepared.stream(request('auto', {maxTokens: 30_000})),
    instance.stream(request('auto')),
  ]) {
    const chunks = await collect(stream);
    assert.deepEqual(finishOf(chunks), {kind: 'stop'});
    const finish = chunks.at(-1);
    assert.ok(finish?.type === 'finish');
    assert.partialDeepStrictEqual(finish.replayState, {
      response: {kind: 'pi-ai', api: 'openai-responses', model: 'gpt-6'},
    });
  }
  assert.deepEqual(
    http.requests.map(({url, headers, redirect}) => [
      url,
      headers.get('authorization'),
      headers.get('copilot-session-token'),
      redirect,
    ]),
    [
      [`${BASE}/auto`, 'Bearer tok-1', null, 'error'],
      [`${BASE}/responses`, 'Bearer tok-1', 'first-session', 'error'],
      [`${nextBase}/auto`, 'Bearer tok-2', null, 'error'],
      [`${nextBase}/responses`, 'Bearer tok-2', 'second-session', 'error'],
    ],
  );
  assert.deepEqual(http.requests[0]?.body, {
    prompt: 'hello',
    tier: 'efficiency',
  });
  assert.equal(http.requests[1]?.body.model, 'gpt-6');
  assert.equal(http.requests[1]?.body.max_output_tokens, 8_000);
  assert.equal(
    http.requests[1]?.headers.get('x-github-api-version'),
    '2026-08-01',
  );
});

test('stock Auto dispatches a selected Messages model with its session token', async (t) => {
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
  });
  const http = fakeFetch(
    t,
    () => autoSelection('messages-session', 'claude-sonnet-5'),
    sse(anthropicText('routed')),
  );
  const chunks = await collect(instance.stream(request('auto')));
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
  assert.deepEqual(
    http.requests.map(({url}) => new URL(url).pathname),
    ['/auto', '/v1/messages'],
  );
  assert.equal(http.requests[1]?.body.model, 'claude-sonnet-5');
  assert.equal(
    http.requests[1]?.headers.get('copilot-session-token'),
    'messages-session',
  );
});

test('stock Auto does not send if the captured account aborts after header preparation', async (t) => {
  const account = new AbortController();
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
    tokens: {
      current: async () => ({...token(1), signal: account.signal}),
      invalidate: () =>
        assert.fail('stock Auto must not invalidate during an attempt'),
    },
  });
  const http = fakeFetch(t, () => autoSelection('unused-session'));
  const set = Headers.prototype.set;
  t.mock.method(
    Headers.prototype,
    'set',
    function (this: Headers, name: string, value: string) {
      set.call(this, name, value);
      if (name.toLowerCase() === 'copilot-session-token') {
        account.abort();
      }
    },
  );
  await assert.rejects(collect(instance.stream(request('auto'))), {
    code: 'ABORTED',
  });
  assert.equal(account.signal.aborted, true);
  assert.deepEqual(
    http.requests.map(({url}) => new URL(url).pathname),
    ['/auto'],
  );
});

test('stock Auto does not publish successful replay if the account aborts after token usage', async (t) => {
  const account = new AbortController();
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
    tokens: {
      current: async () => ({...token(1), signal: account.signal}),
      invalidate: () =>
        assert.fail('stock Auto must not invalidate during an attempt'),
    },
  });
  fakeFetch(
    t,
    () => autoSelection('router-session'),
    sse(responsesText('done')),
  );
  const chunks: StreamChunk[] = [];
  await assert.rejects(
    async () => {
      for await (const chunk of instance.stream(request('auto'))) {
        chunks.push(chunk);
        if (chunk.type === 'usage') {
          account.abort();
        }
      }
    },
    {code: 'ABORTED'},
  );
  assert.equal(chunks.at(-1)?.type, 'usage');
  assert.equal(
    chunks.some(({type}) => type === 'finish'),
    false,
  );
});

test('stock Auto refreshes once after a pre-output 401 and repeats the whole attempt', async (t) => {
  const tokens = fakeTokens(token(1));
  let current = 1;
  const {instance} = adapter({
    // A refresh moves the token generation; the next preparation must match it.
    catalog: {ready: async () => ({...autoSnapshot, generation: current})},
    stock: new StockCopilot(),
    tokens: {
      current: async () => {
        const next = await tokens.tokens.current();
        current = next.generation;
        return next;
      },
      invalidate: tokens.tokens.invalidate,
    },
  });
  const http = fakeFetch(
    t,
    // A 401 from selection: refresh, then select and send with the new token.
    httpError(401, 'private selection detail'),
    () => autoSelection('second-session'),
    sse(responsesText('ok')),
    // A 401 from inference: refresh once; a second 401 is terminal.
    () => autoSelection('third-session'),
    httpError(401, 'private inference detail'),
    () => autoSelection('fourth-session'),
    httpError(401, 'private inference detail'),
  );
  assert.deepEqual(finishOf(await collect(instance.stream(request('auto')))), {
    kind: 'stop',
  });
  const chunks = await collect(instance.stream(request('auto')));
  const finish = finishOf(chunks);
  assert.equal(finish.kind, 'error');
  assert.equal(finish.failure.code, 'AUTH');
  assert.deepEqual(
    chunks.map(({type}) => type),
    ['usage', 'finish'],
  );
  assert.doesNotMatch(
    JSON.stringify(chunks),
    /private inference detail|-session/,
  );
  assert.deepEqual(tokens.invalidated, [1, 2]);
  assert.deepEqual(
    http.requests.map(({url, headers}) => [
      new URL(url).pathname,
      headers.get('authorization'),
      headers.get('copilot-session-token'),
    ]),
    [
      ['/auto', 'Bearer tok-1', null],
      ['/auto', 'Bearer tok-2', null],
      ['/responses', 'Bearer tok-2', 'second-session'],
      ['/auto', 'Bearer tok-2', null],
      ['/responses', 'Bearer tok-2', 'third-session'],
      ['/auto', 'Bearer tok-3', null],
      ['/responses', 'Bearer tok-3', 'fourth-session'],
    ],
  );
});

test('stock Auto does not refresh onto another endpoint or account', async (t) => {
  for (const next of [
    token(2, 'https://api.business.githubcopilot.com'),
    token(2, BASE, 2),
  ]) {
    const tokens = fakeTokens(token(1));
    const {instance} = adapter({
      catalog: {ready: async () => autoSnapshot},
      stock: new StockCopilot(),
      tokens: {
        current: tokens.tokens.current,
        invalidate(stale) {
          tokens.tokens.invalidate(stale);
          tokens.set(next);
        },
      },
    });
    const http = fakeFetch(t, httpError(401, 'expired'));
    await assert.rejects(collect(instance.stream(request('auto'))), {
      code: 'AUTH',
    });
    assert.deepEqual(tokens.invalidated, [1]);
    assert.equal(http.requests.length, 1);
  }
});

test('stock Auto does not send inference when a validated selection expires', async (t) => {
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
  });
  const expiresAt = Date.now() + 5_000;
  const http = fakeFetch(t, () => {
    const response = Response.json({
      selected_model: {id: 'gpt-6'},
      session_token: 'expired-session',
      expires_at: Math.floor(expiresAt / 1_000),
    });
    const read = response.json.bind(response);
    t.mock.method(response, 'json', async () => {
      const body: unknown = await read();
      // Valid at selection validation, expired by the time inference can send.
      let now = expiresAt - 2_000;
      t.mock.method(Date, 'now', () => {
        const timestamp = now;
        now = expiresAt;
        return timestamp;
      });
      return body;
    });
    return response;
  });
  const chunks = await collect(instance.stream(request('auto')));
  assert.equal(finishOf(chunks).kind, 'error');
  assert.doesNotMatch(JSON.stringify(chunks), /expired-session/);
  assert.deepEqual(
    http.requests.map(({url}) => new URL(url).pathname),
    ['/auto'],
  );
});

test('stock Auto rejects a selection outside stock protocols without fallback', async (t) => {
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
  });
  const http = fakeFetch(t, () => autoSelection('unused-session', 'kimi-k3'));
  await assert.rejects(collect(instance.stream(request('auto'))), {
    code: 'MODEL_UNSUPPORTED',
  });
  assert.equal(http.requests.length, 1);
});

test('Auto sends the current profile tier only to the routing endpoint', async (t) => {
  const choose = () =>
    Response.json({
      selected_model: {id: 'gpt-6'},
      session_token: 'router-session',
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  const http = fakeFetch(
    t,
    choose,
    sse(responsesText('routed')),
    choose,
    sse(responsesText('routed')),
    sse(responsesText('manual')),
  );
  const preference: {tier: 'efficiency' | 'intelligence'} = {
    tier: 'efficiency',
  };
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    autoTier: () => preference.tier,
  });
  await collect(instance.stream(request('auto')));
  preference.tier = 'intelligence';
  await collect(instance.stream(request('auto')));
  await collect(instance.stream(request('gpt-6')));
  assert.deepEqual(
    http.requests.map(({url, body}) => [new URL(url).pathname, body.tier]),
    [
      ['/auto', 'efficiency'],
      ['/responses', undefined],
      ['/auto', 'intelligence'],
      ['/responses', undefined],
      ['/responses', undefined],
    ],
  );
});

test('Auto rejects outside-pool models and expired sessions without sending chat', async (t) => {
  for (const [id, expires_at] of [
    ['gpt-6', 1],
    ['mai-code-2', Math.floor(Date.now() / 1000) + 300],
  ] as const) {
    const http = fakeFetch(t, () =>
      Response.json({
        selected_model: {id},
        session_token: 'private-router-token',
        expires_at,
      }),
    );
    await assert.rejects(
      collect(autoAdapter().stream(request('auto'))),
      /Copilot Auto/,
    );
    assert.equal(http.requests.length, 1);
  }
});
test('Auto reselects with a new access token after chat returns 401', async (t) => {
  const choose = (session_token: string) => () =>
    Response.json({
      selected_model: {id: 'gpt-6'},
      session_token,
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  const http = fakeFetch(
    t,
    choose('first-session'),
    httpError(401, 'unauthorized'),
    choose('replacement-session'),
    sse(responsesText('routed')),
  );
  assert.deepEqual(
    finishOf(await collect(autoAdapter().stream(request('auto')))),
    {kind: 'stop'},
  );
  assert.deepEqual(
    http.requests.map(({url, headers}) => [
      new URL(url).pathname,
      headers.get('authorization'),
      headers.get('copilot-session-token'),
    ]),
    [
      ['/auto', 'Bearer tok-1', null],
      ['/responses', 'Bearer tok-1', 'first-session'],
      ['/auto', 'Bearer tok-2', null],
      ['/responses', 'Bearer tok-2', 'replacement-session'],
    ],
  );
});

test('account cancellation between Auto selection and dispatch sends no chat', async (t) => {
  const account = new AbortController();
  const http = fakeFetch(t, () => {
    account.abort();
    return Response.json({
      selected_model: {id: 'gpt-6'},
      session_token: 'router-session',
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  });
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    tokens: fakeTokens({...token(1), signal: account.signal}).tokens,
  });
  await assert.rejects(collect(instance.stream(request('auto'))), {
    code: 'ABORTED',
  });
  assert.equal(http.requests.length, 1);
});

test('image-only Auto sends an intent flag but does not dispatch to a text-only route', async (t) => {
  const http = fakeFetch(t, () =>
    Response.json({
      selected_model: {id: 'kimi-k3'},
      session_token: 'router-session',
      expires_at: Math.floor(Date.now() / 1000) + 300,
    }),
  );
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    loadImage: async () =>
      assert.fail('must not load an image for a text-only route'),
  });
  const image = {
    attachmentId: 'sha256:0123456789abcdef',
    mediaType: 'image/png',
    bytes: 5,
    width: 1,
    height: 1,
  };
  const messages = [
    {role: 'user', content: [{type: 'image', attachment: image}]},
  ] as unknown as RequestMessage[];
  await assert.rejects(collect(instance.stream(request('auto', {messages}))), {
    code: 'MODEL_UNSUPPORTED',
  });
  assert.deepEqual(
    http.requests.map(({body}) => body),
    [{prompt: 'Analyze the attached image.', has_image: true}],
  );
});

const snapshot: CatalogSnapshot = {
  generation: 1,
  models: projectCatalog(modelsPayload),
};
function token(
  generation: number,
  baseUrl = BASE,
  accountGeneration = 1,
): AccessToken {
  return {
    token: `tok-${generation}`,
    baseUrl,
    expiresAt: Date.now() + 3_600_000,
    generation,
    accountGeneration,
    signal: new AbortController().signal,
  };
}

interface Request {
  readonly url: string;
  readonly headers: Headers;
  readonly body: Record<string, unknown>;
  readonly redirect: RequestRedirect | undefined;
}

/** Fake HTTP endpoint: records requests and answers from a queue of response factories. */
function fakeFetch(
  t: TestContext,
  ...responses: Array<(init: RequestInit | undefined) => Response>
) {
  let unexpected = 0;
  const requests: Request[] = [];
  const fetch = (async (
    input: string | URL | globalThis.Request,
    init?: RequestInit,
  ) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    requests.push({
      url,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      redirect: init?.redirect,
    });
    const next = responses.shift();
    if (!next) {
      unexpected++;
      throw new Error('unexpected request');
    }
    return next(init);
  }) as typeof globalThis.fetch;
  t.mock.method(globalThis, 'fetch', fetch);
  t.after(() => assert.equal(unexpected, 0));
  return {requests};
}

const encoder = new TextEncoder();
function sseText(events: readonly Record<string, unknown>[], done = false) {
  return (
    events
      .map(
        (event) =>
          `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join('') + (done ? 'data: [DONE]\n\n' : '')
  );
}
function sse(events: readonly Record<string, unknown>[], done = false) {
  return () =>
    new Response(sseText(events, done), {
      status: 200,
      headers: {'content-type': 'text/event-stream'},
    });
}
function httpError(status: number, message: string) {
  return () =>
    new Response(JSON.stringify({error: {message, type: 'error'}}), {
      status,
      headers: {'content-type': 'application/json'},
    });
}

// --- provider SSE fixtures -------------------------------------------------
function responsesText(text: string) {
  return [
    {type: 'response.created', response: {id: 'resp_1'}},
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: {type: 'message', id: 'msg_1', role: 'assistant', content: []},
    },
    ...[...text].map((delta) => ({
      type: 'response.output_text.delta',
      output_index: 0,
      delta,
    })),
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        content: [{type: 'output_text', text}],
      },
    },
    {
      type: 'response.completed',
      response: {
        id: 'resp_1',
        status: 'completed',
        usage: {
          input_tokens: 12,
          output_tokens: 3,
          total_tokens: 15,
          input_tokens_details: {cached_tokens: 2},
        },
      },
    },
  ];
}
const responsesTools = [
  {type: 'response.created', response: {id: 'resp_2'}},
  {
    type: 'response.output_item.added',
    output_index: 0,
    item: {
      type: 'function_call',
      id: 'fc_a',
      call_id: 'call_a',
      name: 'read',
      arguments: '',
    },
  },
  {
    type: 'response.output_item.added',
    output_index: 1,
    item: {
      type: 'function_call',
      id: 'fc_b',
      call_id: 'call_b',
      name: 'list',
      arguments: '',
    },
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 0,
    delta: '{"pa',
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 1,
    delta: '{"dir"',
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 0,
    delta: 'th":"a.ts"}',
  },
  {
    type: 'response.function_call_arguments.delta',
    output_index: 1,
    delta: ':"src"}',
  },
  {
    type: 'response.output_item.done',
    output_index: 0,
    item: {
      type: 'function_call',
      id: 'fc_a',
      call_id: 'call_a',
      name: 'read',
      arguments: '{"path":"a.ts"}',
    },
  },
  {
    type: 'response.output_item.done',
    output_index: 1,
    item: {
      type: 'function_call',
      id: 'fc_b',
      call_id: 'call_b',
      name: 'list',
      arguments: '{"dir":"src"}',
    },
  },
  {
    type: 'response.completed',
    response: {
      id: 'resp_2',
      status: 'completed',
      usage: {input_tokens: 20, output_tokens: 8, total_tokens: 28},
    },
  },
];
function anthropicText(text: string, thinking?: string) {
  return [
    {
      type: 'message_start',
      message: {
        id: 'msg_a',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5',
        content: [],
        stop_reason: null,
        usage: {input_tokens: 9, output_tokens: 1},
      },
    },
    ...(thinking === undefined
      ? []
      : [
          {
            type: 'content_block_start',
            index: 0,
            content_block: {type: 'thinking', thinking: ''},
          },
          {
            type: 'content_block_delta',
            index: 0,
            delta: {type: 'thinking_delta', thinking},
          },
          {
            type: 'content_block_delta',
            index: 0,
            delta: {type: 'signature_delta', signature: 'sig'},
          },
          {type: 'content_block_stop', index: 0},
        ]),
    {
      type: 'content_block_start',
      index: thinking === undefined ? 0 : 1,
      content_block: {type: 'text', text: ''},
    },
    {
      type: 'content_block_delta',
      index: thinking === undefined ? 0 : 1,
      delta: {type: 'text_delta', text},
    },
    {type: 'content_block_stop', index: thinking === undefined ? 0 : 1},
    {
      type: 'message_delta',
      delta: {stop_reason: 'end_turn'},
      usage: {output_tokens: 4},
    },
    {type: 'message_stop'},
  ];
}
function completionsText(model: string, text: string) {
  return [
    {
      id: 'c1',
      object: 'chat.completion.chunk',
      created: 0,
      model,
      choices: [
        {
          index: 0,
          delta: {role: 'assistant', content: text},
          finish_reason: null,
        },
      ],
    },
    {
      id: 'c1',
      object: 'chat.completion.chunk',
      created: 0,
      model,
      choices: [{index: 0, delta: {}, finish_reason: 'stop'}],
      usage: {prompt_tokens: 7, completion_tokens: 2, total_tokens: 9},
    },
  ];
}

// --- adapter harness ---------------------------------------------------------
function fakeTokens(initial: AccessToken) {
  let current = initial;
  const invalidated: number[] = [];
  return {
    invalidated,
    set(next: AccessToken) {
      current = next;
    },
    tokens: {
      current: async () => current,
      invalidate(stale: AccessToken) {
        invalidated.push(stale.generation);
        if (stale.generation === current.generation) {
          current = token(
            current.generation + 1,
            current.baseUrl,
            current.accountGeneration,
          );
        }
      },
    },
  };
}

function adapter(
  overrides: NonNullable<ConstructorParameters<typeof BridgeAdapter>[2]> & {
    catalog?: ConstructorParameters<typeof BridgeAdapter>[0];
    tokens?: ConstructorParameters<typeof BridgeAdapter>[1];
  } = {},
  hidden: readonly string[] = [],
) {
  const tokens = fakeTokens(token(1));
  const instance = new BridgeAdapter(
    overrides.catalog ?? {ready: async () => snapshot},
    overrides.tokens ?? tokens.tokens,
    {hidden: () => hidden, ...overrides},
  );
  return {instance, tokens};
}

function user(text: string): RequestMessage {
  return {
    role: 'user',
    content: [{type: 'text', text}],
  };
}
function request(
  model: string,
  extra: Partial<GenerateOptions> = {},
): GenerateOptions {
  return {
    provider: 'copilot-bridge',
    model,
    messages: [user('hello')],
    ...extra,
  };
}

async function collect(
  stream: AsyncIterable<StreamChunk>,
): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}
function finishOf(chunks: readonly StreamChunk[]) {
  const last = chunks.at(-1);
  assert.equal(last?.type, 'finish');
  return last.reason;
}
function blockEnds(chunks: readonly StreamChunk[]) {
  return chunks.flatMap((chunk) =>
    chunk.type === 'block-end' ? [chunk.block] : [],
  );
}

// --- catalog surface -------------------------------------------------------------
test('describes itself as GitHub Copilot Bridge on route copilot-bridge', () => {
  assert.deepEqual(adapter().instance.providerInfo('copilot-bridge'), {
    id: 'copilot-bridge',
    name: 'GitHub Copilot Bridge',
  });
});

test('listModels lists visible models only: supported minus hidden, never disabled', async () => {
  const {instance} = adapter({}, ['grok-4.7']);
  const ids = (await instance.listModels('copilot-bridge')).map(
    (model) => model.id,
  );
  assert.deepEqual(ids, [
    'claude-sonnet-5',
    'gpt-6',
    'mai-code-2',
    'mai-code-2-flash',
    'gemini-3-pro',
    'kimi-k3',
  ]);
});

test('listModels awaits an in-flight discovery', async () => {
  let release: (value: CatalogSnapshot) => void = () => {};
  const pending = new Promise<CatalogSnapshot>((resolve) => {
    release = resolve;
  });
  const {instance} = adapter({catalog: {ready: () => pending}});
  const listed = instance.listModels('copilot-bridge');
  release({
    generation: 2,
    models: snapshot.models.filter((model) => model.id === 'mai-code-2'),
  });
  assert.deepEqual(
    (await listed).map((model) => model.id),
    ['mai-code-2'],
  );
});

test('a hidden model still resolves but is not listed; disabled and unknown models do not resolve', async () => {
  const {instance} = adapter({}, ['mai-code-2']);
  assert.ok(
    !(await instance.listModels('copilot-bridge')).some(
      (model) => model.id === 'mai-code-2',
    ),
  );
  const resolved = await instance.resolveModel('copilot-bridge', 'mai-code-2');
  assert.equal(resolved.id, 'mai-code-2');
  assert.equal(resolved.provider, 'copilot-bridge');
  assert.deepEqual(resolved.context, {contextWindow: 200_000});
  await assert.rejects(
    instance.resolveModel('copilot-bridge', 'claude-opus-5'),
    {code: 'UNKNOWN_MODEL'},
  );
  await assert.rejects(instance.resolveModel('copilot-bridge', 'nope'), {
    code: 'UNKNOWN_MODEL',
  });
});

test('resolveModel awaits discovery and fails retryably when no catalog is known', async () => {
  const {instance} = adapter({
    catalog: {
      ready: async () => {
        throw new Error('Copilot model discovery failed');
      },
    },
  });
  await assert.rejects(instance.resolveModel('copilot-bridge', 'mai-code-2'), {
    code: 'DISCOVERY_FAILED',
  });
  assert.deepEqual(await instance.listModels('copilot-bridge'), []);
});

test('reasoning efforts are the advertised pi-ai levels only and omitted when none', async () => {
  const {instance} = adapter();
  const efforts = async (id: string) =>
    (await instance.resolveModel('copilot-bridge', id)).reasoning?.efforts.map(
      (effort) => effort.id,
    );
  assert.deepEqual(await efforts('gpt-6'), [
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  assert.deepEqual(await efforts('claude-sonnet-5'), ['low', 'medium', 'high']);
  assert.equal(await efforts('mai-code-2-flash'), undefined);
  assert.equal(await efforts('grok-4.7'), undefined);
});

test('adaptive model resolution excludes advertised minimal, including minimal-only descriptors', async () => {
  const sources = anthropicThinkingPayload.data.filter(
    (model) => model.id !== 'claude-haiku-4.5',
  );
  for (const source of sources) {
    for (const advertised of [
      ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      ['minimal'],
    ]) {
      const models = projectCatalog({
        data: [
          {
            ...source,
            capabilities: {
              ...source.capabilities,
              supports: {reasoning_effort: advertised},
            },
          },
        ],
      });
      const {instance} = adapter({
        catalog: {ready: async () => ({generation: 1, models})},
      });
      const resolved = await instance.resolveModel('copilot-bridge', source.id);
      const prepared = await instance.prepareCall('copilot-bridge', source.id);
      const expected =
        advertised.length === 1
          ? undefined
          : ['low', 'medium', 'high', 'xhigh', 'max'];
      assert.deepEqual(
        resolved.reasoning?.efforts.map((effort) => String(effort.id)),
        expected,
        source.id,
      );
      assert.deepEqual(
        prepared.model.reasoning?.efforts.map((effort) => String(effort.id)),
        expected,
        source.id,
      );
    }
  }
});

test('input modalities: image only for vision models with an image loader, never pdf', async () => {
  assert.deepEqual(
    (await adapter().instance.resolveModel('copilot-bridge', 'gemini-3-pro'))
      .inputModalities,
    ['text'],
  );
  const {instance} = adapter({
    loadImage: async () => ({data: 'aGVsbG8=', mimeType: 'image/png'}),
  });
  assert.deepEqual(
    (await instance.resolveModel('copilot-bridge', 'gemini-3-pro'))
      .inputModalities,
    ['text', 'image'],
  );
  assert.deepEqual(
    (await instance.resolveModel('copilot-bridge', 'kimi-k3')).inputModalities,
    ['text'],
  );
});

// --- wire requests ---------------------------------------------------------------
test('keeps Copilot-reported credits separate from token usage on all three streaming protocols', async (t) => {
  const billing = {total_nano_aiu: 3_250_000_000, irrelevant: 'not persisted'};
  fakeFetch(
    t,
    sse(
      responsesText('ok').map((event) =>
        event.type === 'response.completed'
          ? {...event, copilot_usage: billing}
          : event,
      ),
    ),
    sse(
      anthropicText('ok').map((event) =>
        event.type === 'message_delta'
          ? {...event, copilot_usage: billing}
          : event,
      ),
    ),
    sse(
      completionsText('gemini-3-pro', 'ok').map((event) =>
        event.usage
          ? {...event, usage: {...event.usage, copilot_usage: billing}}
          : event,
      ),
      true,
    ),
  );
  const {instance} = adapter();
  for (const model of ['mai-code-2', 'claude-sonnet-5', 'gemini-3-pro']) {
    const chunks = await collect(instance.stream(request(model)));
    const finish = chunks.at(-1);
    assert.equal(finish?.type, 'finish');
    assert.deepEqual(finish.reason, {kind: 'stop'});
    const response = finish.replayState?.response;
    assert.ok(
      typeof response === 'object' &&
        response !== null &&
        'copilotNanoAiu' in response,
    );
    assert.equal(response.copilotNanoAiu, 3_250_000_000);
    assert.doesNotMatch(JSON.stringify(chunks), /irrelevant|not persisted/);
    assert.doesNotMatch(
      JSON.stringify(chunks.find(({type}) => type === 'usage')),
      /copilot|3250000000/,
    );
  }
});

function billedResponses(copilotUsage?: unknown) {
  return responsesText('ok').map((event) =>
    event.type === 'response.completed' && copilotUsage !== undefined
      ? {...event, copilot_usage: copilotUsage}
      : event,
  );
}

/** Messages reports cumulative snapshots; the last one here is invalid. */
function cumulativeMessages(...amounts: unknown[]) {
  const events = anthropicText('ok');
  const stop = events.findIndex(({type}) => type === 'message_delta');
  return [
    ...events.slice(0, stop),
    ...amounts.map((amount) => ({
      type: 'message_delta',
      delta: {},
      usage: {output_tokens: 4},
      copilot_usage: {total_nano_aiu: amount},
    })),
    ...events.slice(stop),
  ];
}

function reportedNanoAiu(chunks: readonly StreamChunk[]) {
  const finish = chunks.at(-1);
  assert.equal(finish?.type, 'finish');
  return copilotReplayNanoAiu(finish.replayState);
}

/** The run-credits reading for a one-reply turn settled from these chunks. */
function runCredits(chunks: readonly StreamChunk[]) {
  const finish = chunks.at(-1);
  assert.equal(finish?.type, 'finish');
  const stamp = {seq: SessionSeq(0), time: 1};
  const message = createAssistantMessage({
    content: [{type: 'text', text: 'ok'}],
    source: {
      provider: 'copilot-bridge',
      model: 'any',
      replayState: finish.replayState,
    },
  });
  const events: SessionEvent[] = [
    {...stamp, type: 'turn/start', data: {turn: 1}},
    {
      ...stamp,
      type: 'assistant/message',
      surfaceOp: 'append',
      data: {turn: 1, step: 1, message, stream: []},
    },
    {...stamp, type: 'turn/end', data: {turn: 1, reason: {kind: 'completed'}}},
  ];
  const {init, apply} = runCreditsProjection;
  const {header} = Session.create(SessionId('credits'));
  return events.reduce(
    (state, event, index) => apply(state, {...event, seq: SessionSeq(index)}),
    init(header, SessionLogOffset(0)),
  ).readings.sessionTotal;
}

test('stock route reads credits from raw Copilot events, matching the current route', async (t) => {
  const scripts = [
    {name: 'missing', model: 'mai-code-2', events: billedResponses()},
    {
      name: 'zero',
      model: 'mai-code-2',
      events: billedResponses({total_nano_aiu: 0}),
      expected: 0,
    },
    {
      name: 'invalid',
      model: 'mai-code-2',
      events: billedResponses({total_nano_aiu: '80'}),
    },
    {
      name: 'cumulative',
      model: 'claude-sonnet-5',
      events: cumulativeMessages(500, 900, -1, 1.5),
      expected: 900,
    },
  ];
  fakeFetch(t, ...scripts.flatMap(({events}) => [sse(events), sse(events)]));
  const currentRoute = adapter().instance;
  const stockRoute = adapter({stock: new StockCopilot()}).instance;
  for (const {name, model, expected} of scripts) {
    const current = await collect(currentRoute.stream(request(model)));
    const stock = await collect(stockRoute.stream(request(model)));
    assert.deepEqual(finishOf(stock), {kind: 'stop'}, name);
    assert.partialDeepStrictEqual(
      stock.at(-1),
      {replayState: {response: {kind: 'pi-ai'}}},
      name,
    );
    assert.equal(reportedNanoAiu(stock), expected, name);
    assert.deepEqual(runCredits(stock), runCredits(current), name);
    // Token counts arrive, but they are not billing evidence.
    const usage = stock.find(({type}) => type === 'usage');
    assert.ok(usage, name);
    assert.doesNotMatch(JSON.stringify(usage), /copilot/, name);
  }
});

test('stock route keeps credits per attempt and charges nothing after a failure', async (t) => {
  const cut = cumulativeMessages(500).filter(
    ({type}) => type !== 'message_stop',
  );
  fakeFetch(
    t,
    sse(billedResponses({total_nano_aiu: 111})),
    sse(billedResponses({total_nano_aiu: 222})),
    sse(cut),
    sse(cumulativeMessages(500)),
  );
  const {instance} = adapter({stock: new StockCopilot()});
  const prepared = await instance.prepareCall('copilot-bridge', 'mai-code-2');
  const charges = await Promise.all(
    [0, 1].map(async () =>
      reportedNanoAiu(await collect(prepared.stream(request('mai-code-2')))),
    ),
  );
  assert.deepEqual(charges.toSorted(), [111, 222]);
  // Credits arrive before the stream is cut or the caller aborts.
  const failed = await collect(instance.stream(request('claude-sonnet-5')));
  assert.equal(failed.at(-1)?.type, 'finish');
  assert.equal(finishOf(failed).kind, 'error');
  assert.equal(reportedNanoAiu(failed), undefined);
  const caller = new AbortController();
  const chunks: StreamChunk[] = [];
  await assert.rejects(
    async () => {
      for await (const chunk of instance.stream(
        request('claude-sonnet-5', {signal: caller.signal}),
      )) {
        chunks.push(chunk);
        if (chunk.type === 'usage') {
          caller.abort();
        }
      }
    },
    {code: 'ABORTED'},
  );
  assert.equal(
    chunks.some(({type}) => type === 'finish'),
    false,
  );
});

test('stock Auto reads credits for the selected model', async (t) => {
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
  });
  fakeFetch(
    t,
    () => autoSelection('router-session'),
    sse(billedResponses({total_nano_aiu: 42})),
  );
  assert.equal(
    reportedNanoAiu(await collect(instance.stream(request('auto')))),
    42,
  );
});

// --- saved history on the stock route --------------------------------------------
/** A Responses turn with encrypted reasoning, a commentary message, and two tool calls. */
function responsesReasoningTools() {
  const items = [
    {
      type: 'reasoning',
      id: 'rs_1',
      summary: [],
      encrypted_content: 'ENCRYPTED-1',
    },
    {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      phase: 'commentary',
      content: [{type: 'output_text', text: 'Let me look.', annotations: []}],
    },
    {
      type: 'function_call',
      id: 'fc_list',
      call_id: 'call_list',
      name: 'list_files',
      arguments: '{}',
    },
    {
      type: 'function_call',
      id: 'fc_read',
      call_id: 'call_read',
      name: 'read_file',
      arguments: '{"path":"config.json"}',
    },
  ];
  return [
    {type: 'response.created', response: {id: 'resp_tools'}},
    ...items.flatMap((item, index) => [
      {
        type: 'response.output_item.added',
        output_index: index,
        item: item.type === 'message' ? {...item, content: []} : item,
      },
      {type: 'response.output_item.done', output_index: index, item},
    ]),
    {
      type: 'response.completed',
      response: {
        id: 'resp_tools',
        status: 'completed',
        usage: {input_tokens: 10, output_tokens: 5, total_tokens: 15},
      },
    },
  ];
}

const toolOutputs: Readonly<Record<string, string>> = {
  list_files: 'a.txt\nconfig.json',
  read_file: '{"mode":"fast"}',
};

/** One recorded turn as Harness saves it: durable content plus the route's replay state. */
async function recordTurn(
  instance: BridgeAdapter,
  model: string,
): Promise<{content: ContentBlock[]; replayState: unknown}> {
  const chunks = await collect(instance.stream(request(model)));
  const finish = chunks.at(-1);
  assert.ok(finish?.type === 'finish');
  assert.deepEqual(finish.reason, {kind: 'tool-calls'});
  return {content: blockEnds(chunks), replayState: finish.replayState};
}

/** The response object of a recorded replay envelope, narrowed for patching. */
function recordedResponse(state: unknown): Record<string, unknown> {
  assert.ok(
    typeof state === 'object' &&
      state !== null &&
      'response' in state &&
      typeof state.response === 'object' &&
      state.response !== null,
  );
  return Object.fromEntries(Object.entries(state.response));
}

/** Saved history: the user prompt, the recorded assistant turn, and one result per call. */
function savedHistory(
  sourceModel: string,
  content: readonly ContentBlock[],
  replayState: unknown,
  followUp = false,
): RequestMessage[] {
  const results = content.flatMap((block) =>
    block.type === 'tool-call'
      ? [
          createToolResultMessage({
            callId: block.id,
            content: [{type: 'text', text: toolOutputs[block.name] ?? ''}],
            isError: false,
          }),
        ]
      : [],
  );
  return [
    user('hello'),
    createAssistantMessage({
      content,
      source: {
        provider: 'copilot-bridge',
        model: sourceModel,
        ...(replayState === undefined ? {} : {replayState}),
      },
    }),
    ...(followUp ? [user('continue')] : results),
  ];
}

/** The outgoing Responses input, reduced to what replay fidelity is judged by. */
function wireHistory(body: Record<string, unknown> | undefined) {
  assert.ok(Array.isArray(body?.input));
  return body.input.map((item: Record<string, unknown>) => {
    switch (item.type) {
      case 'reasoning':
        return {reasoning: item.id, encrypted: item.encrypted_content};
      case 'function_call':
        return {call: item.call_id, name: item.name};
      case 'function_call_output':
        return {result: item.call_id, output: item.output};
      default:
        return {
          [String(item.role ?? item.type)]: item.id ?? null,
          ...(item.phase === undefined ? {} : {phase: item.phase}),
        };
    }
  });
}

/** Every call in the request has exactly one real result. */
function assertPaired(history: ReturnType<typeof wireHistory>, name: string) {
  const outputs = Object.values(toolOutputs);
  for (const item of history) {
    if ('call' in item) {
      const results = history.filter(
        (other) => 'result' in other && other.result === item.call,
      );
      assert.equal(results.length, 1, `${name}: one result for ${item.call}`);
      assert.ok(outputs.includes(String(results[0]?.output)), name);
    }
  }
  for (const item of history) {
    if ('result' in item) {
      assert.ok(
        history.some((other) => 'call' in other && other.call === item.result),
        `${name}: result ${item.result} answers a call`,
      );
    }
  }
}

const hasEncryptedReasoning = (history: ReturnType<typeof wireHistory>) =>
  history.some((item) => 'encrypted' in item && item.encrypted !== undefined);

test('stock route replays a legacy Copilot turn on the same model exactly as the current route', async (t) => {
  const http = fakeFetch(
    t,
    sse(responsesReasoningTools()),
    sse(responsesText('done')),
    sse(responsesText('done')),
  );
  const current = adapter().instance;
  const stock = adapter({stock: new StockCopilot()}).instance;
  const turn = await recordTurn(current, 'gpt-6');
  const legacyState = {
    response: {
      ...recordedResponse(turn.replayState),
      copilotNanoAiu: 1234,
    },
  };
  const messages = savedHistory('gpt-6', turn.content, legacyState);
  const saved = structuredClone(messages);
  await collect(current.stream(request('gpt-6', {messages})));
  await collect(stock.stream(request('gpt-6', {messages})));
  const [, today, candidate] = http.requests.map(({body}) => body);
  assert.deepEqual(wireHistory(candidate), wireHistory(today));
  assert.deepEqual(wireHistory(candidate), [
    {user: null},
    {reasoning: 'rs_1', encrypted: 'ENCRYPTED-1'},
    {assistant: 'msg_1', phase: 'commentary'},
    {call: 'call_list', name: 'list_files'},
    {call: 'call_read', name: 'read_file'},
    {result: 'call_list', output: toolOutputs.list_files},
    {result: 'call_read', output: toolOutputs.read_file},
  ]);
  // Only the outgoing request changes; credits are still read from the session.
  assert.deepEqual(messages, saved);
  assert.equal(
    copilotReplayNanoAiu(
      messages[1]?.role === 'assistant'
        ? messages[1].source.replayState
        : undefined,
    ),
    1234,
  );
});

test('stock route replays its own turns, including a turn saved under Auto', async (t) => {
  const http = fakeFetch(
    t,
    sse(responsesReasoningTools()),
    sse(responsesText('done')),
    sse(responsesReasoningTools()),
    sse(responsesText('done')),
    () => autoSelection('router-session'),
    sse(responsesText('done')),
    () => autoSelection('router-session'),
    sse(responsesText('done')),
  );
  const current = adapter().instance;
  const stock = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
  }).instance;
  const legacy = await recordTurn(current, 'gpt-6');
  await collect(
    current.stream(
      request('gpt-6', {
        messages: savedHistory('gpt-6', legacy.content, legacy.replayState),
      }),
    ),
  );
  const candidate = await recordTurn(stock, 'gpt-6');
  assert.deepEqual(candidate.content, legacy.content);
  await collect(
    stock.stream(
      request('gpt-6', {
        messages: savedHistory(
          'gpt-6',
          candidate.content,
          candidate.replayState,
        ),
      }),
    ),
  );
  // Harness saves the public `auto` source, whichever route wrote the turn.
  for (const turn of [legacy, candidate]) {
    await collect(
      stock.stream(
        request('auto', {
          messages: savedHistory('auto', turn.content, turn.replayState),
        }),
      ),
    );
  }
  const bodies = http.requests.map(({body}) => body);
  const today = wireHistory(bodies[1]);
  assert.equal(hasEncryptedReasoning(today), true);
  for (const index of [3, 5, 7]) {
    assert.equal(bodies[index]?.model, 'gpt-6');
    assert.deepEqual(wireHistory(bodies[index]), today, `request ${index}`);
  }
});

test('stock route sends neutral history when a legacy turn cannot be replayed', async (t) => {
  const http = fakeFetch(
    t,
    sse(responsesReasoningTools()),
    ...Array.from({length: 9}, () => sse(responsesText('done'))),
  );
  const turn = await recordTurn(adapter().instance, 'gpt-6');
  const legacy = recordedResponse(turn.replayState);
  const patched = (patch: Record<string, unknown>) => ({
    response: {...legacy, ...patch},
  });
  const withoutCalls = turn.content.filter(
    (block) => block.type !== 'tool-call',
  );
  const edited = (
    type: ContentBlock['type'],
    edit: (block: ContentBlock) => ContentBlock,
  ) => {
    const index = turn.content.findIndex((block) => block.type === type);
    return turn.content.map((block, at) =>
      at === index ? edit(block) : block,
    );
  };
  const scenarios = [
    {
      name: 'model switch',
      target: 'grok-4.7',
      messages: savedHistory('gpt-6', turn.content, turn.replayState),
    },
    {
      name: 'Auto picked another model',
      target: 'grok-4.7',
      messages: savedHistory('auto', turn.content, turn.replayState),
    },
    {
      name: 'another API',
      target: 'gpt-6',
      messages: savedHistory(
        'claude-sonnet-5',
        turn.content,
        patched({api: 'anthropic-messages', model: 'claude-sonnet-5'}),
      ),
    },
    {
      name: 'another provider',
      target: 'gpt-6',
      messages: savedHistory(
        'gpt-6',
        turn.content,
        patched({provider: 'openai'}),
      ),
    },
    {
      name: 'malformed envelope',
      target: 'gpt-6',
      messages: savedHistory(
        'gpt-6',
        turn.content,
        patched({stopReason: 'later'}),
      ),
    },
    {
      name: 'Auto without a recorded model',
      target: 'gpt-6',
      messages: savedHistory('auto', turn.content, patched({model: 'auto'})),
    },
    {
      name: 'reasoning text no longer matches',
      target: 'gpt-6',
      messages: savedHistory(
        'gpt-6',
        edited('reasoning', (block) => ({...block, text: 'edited'})),
        turn.replayState,
      ),
    },
    {
      name: 'tool call id no longer matches',
      target: 'gpt-6',
      messages: savedHistory(
        'gpt-6',
        edited('tool-call', (block) => ({
          ...block,
          id: ToolCallId('call_other|fc_list'),
        })),
        turn.replayState,
      ),
    },
    {
      // Today's route would replay two calls Harness never executed.
      name: 'durable content dropped the calls',
      target: 'gpt-6',
      messages: savedHistory('gpt-6', withoutCalls, turn.replayState, true),
    },
  ];
  const stock = adapter({stock: new StockCopilot()}).instance;
  for (const {name, target, messages} of scenarios) {
    await collect(stock.stream(request(target, {messages})));
    const history = wireHistory(http.requests.at(-1)?.body);
    assert.equal(hasEncryptedReasoning(history), false, name);
    assertPaired(history, name);
  }
  const drift = wireHistory(http.requests.at(-1)?.body);
  assert.equal(
    drift.some((item) => 'call' in item),
    false,
  );
});

test('mai-code-2 streams over the Responses endpoint with Copilot auth, attribution and exact model ID', async (t) => {
  const http = fakeFetch(t, sse(responsesText('Hi!')));
  const {instance} = adapter();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  const [sent] = http.requests;
  assert.equal(sent?.url, `${BASE}/responses`);
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.body.model, 'mai-code-2');
  assert.equal(sent.body.stream, true);
  assert.equal(sent.headers.get('authorization'), 'Bearer tok-1');
  assert.equal(sent.headers.get('x-initiator'), 'user');
  assert.equal(sent.headers.get('openai-intent'), 'conversation-edits');
  assert.equal(sent.headers.get('copilot-integration-id'), 'vscode-chat');
  assert.equal(sent.headers.get('editor-version'), 'vscode/1.107.0');
  assert.equal(
    sent.headers.get('user-agent'),
    attributionHeaders()['user-agent'],
  );
  assert.equal(sent.body.reasoning, undefined);
  assert.deepEqual(
    chunks
      .filter((chunk) => chunk.type === 'text-delta')
      .map((chunk) => chunk.text),
    ['H', 'i', '!'],
  );
  assert.deepEqual(blockEnds(chunks), [{type: 'text', text: 'Hi!'}]);
  assert.deepEqual(chunks.at(-2), {
    type: 'usage',
    usage: {
      inputTokens: 10,
      outputTokens: 3,
      totalTokens: 15,
      cacheReadTokens: 2,
    },
  });
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
});

test('Opus 5.5 without an effort uses adaptive thinking and the server default effort', async (t) => {
  const http = fakeFetch(t, (init) => {
    const body = JSON.parse(String(init?.body));
    return body.thinking?.type === 'adaptive'
      ? sse(anthropicText('ok'))()
      : httpError(
          400,
          '"thinking.type.disabled" is not supported for this model. Use "thinking.type.adaptive" and "output_config.effort" to control thinking behavior.',
        )();
  });
  const {instance} = adapter({
    catalog: {
      ready: async () => ({
        generation: 1,
        models: projectCatalog(opus55Payload),
      }),
    },
  });
  const chunks = await collect(instance.stream(request('claude-opus-5.5')));
  const [sent] = http.requests;
  assert.equal(sent?.url.split('?')[0], `${BASE}/v1/messages`);
  assert.equal(sent.body.model, 'claude-opus-5.5');
  assert.deepEqual(sent.body.thinking, {
    type: 'adaptive',
    display: 'summarized',
  });
  assert.equal(
    sent.body.output_config,
    undefined,
    'no invented effort: use the upstream model default',
  );
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
});

test('Sonnet 5 streams over Anthropic Messages with Bearer auth and adaptive effort', async (t) => {
  const http = fakeFetch(t, sse(anthropicText('Done', 'pondering')));
  const {instance} = adapter();
  const chunks = await collect(
    instance.stream(
      request('claude-sonnet-5', {
        reasoningEffort: ReasoningEffortId('medium'),
      }),
    ),
  );
  const [sent] = http.requests;
  assert.equal(sent?.url.split('?')[0], `${BASE}/v1/messages`);
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.body.model, 'claude-sonnet-5');
  assert.equal(sent.headers.get('authorization'), 'Bearer tok-1');
  assert.equal(sent.headers.get('x-api-key'), null);
  assert.equal(sent.headers.get('x-initiator'), 'user');
  assert.equal(
    sent.headers.get('user-agent'),
    attributionHeaders()['user-agent'],
  );
  assert.deepEqual(sent.body.thinking, {
    type: 'adaptive',
    display: 'summarized',
  });
  assert.deepEqual(sent.body.output_config, {effort: 'medium'});
  assert.ok(
    chunks.some(
      (chunk) => chunk.type === 'reasoning-delta' && chunk.text === 'pondering',
    ),
  );
  assert.deepEqual(blockEnds(chunks), [
    {type: 'reasoning', text: 'pondering'},
    {type: 'text', text: 'Done'},
  ]);
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
});

test('known Copilot adaptive models serialize allowed advertised efforts but reject advertised minimal before HTTP', async (t) => {
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
  const models = projectCatalog({
    data: anthropicThinkingPayload.data
      .filter((model) => model.id !== 'claude-haiku-4.5')
      .map((model) => ({
        ...model,
        capabilities: {
          ...model.capabilities,
          supports: {reasoning_effort: ['minimal', ...efforts]},
        },
      })),
  });
  for (const model of models) {
    const http = fakeFetch(
      t,
      ...efforts.map(() => sse(anthropicText('ok'))),
      sse(anthropicText('minimal must not reach HTTP')),
    );
    const {instance} = adapter({
      catalog: {ready: async () => ({generation: 1, models: [model]})},
    });
    const prepared = await instance.prepareCall('copilot-bridge', model.id);
    for (const effort of efforts) {
      const chunks = await collect(
        prepared.stream(
          request(model.id, {reasoningEffort: ReasoningEffortId(effort)}),
        ),
      );
      const sent = http.requests.at(-1)!;
      assert.deepEqual(
        sent.body.thinking,
        {type: 'adaptive', display: 'summarized'},
        `${model.id}/${effort}`,
      );
      assert.deepEqual(sent.body.output_config, {effort});
      assert.equal(sent.body.model, model.id);
      assert.ok(
        !(sent.headers.get('anthropic-beta') ?? '').includes(
          'thinking-binding',
        ),
      );
      assert.ok(
        !(sent.headers.get('anthropic-beta') ?? '').includes('output-config'),
      );
      assert.deepEqual(finishOf(chunks), {kind: 'stop'});
    }
    await assert.rejects(
      collect(
        prepared.stream(
          request(model.id, {reasoningEffort: ReasoningEffortId('minimal')}),
        ),
      ),
      {code: 'UNSUPPORTED_REASONING_EFFORT'},
    );
    assert.equal(
      http.requests.length,
      efforts.length,
      'unsupported effort never reaches HTTP',
    );
  }
});

test('always-adaptive models keep the upstream default with supported, minimal-only or no advertised efforts', async (t) => {
  for (const id of [
    'claude-opus-5.5',
    'claude-sonnet-5.5',
    'claude-fable-5',
    'claude-fable-5.1',
  ]) {
    for (const efforts of [['low', 'medium', 'high'], ['minimal'], []]) {
      const source = anthropicThinkingPayload.data.find(
        (model) => model.id === id,
      )!;
      const models = projectCatalog({
        data: [
          {
            ...source,
            capabilities: {
              ...source.capabilities,
              supports: {reasoning_effort: efforts},
            },
          },
        ],
      });
      const http = fakeFetch(t, sse(anthropicText('ok')));
      const {instance} = adapter({
        catalog: {ready: async () => ({generation: 1, models})},
      });
      const prepared = await instance.prepareCall('copilot-bridge', id);
      if (efforts.length === 0) {
        assert.equal(prepared.model.reasoning, undefined);
      }
      await assert.rejects(
        collect(
          prepared.stream(
            request(id, {reasoningEffort: ReasoningEffortId('minimal')}),
          ),
        ),
        {code: 'UNSUPPORTED_REASONING_EFFORT'},
      );
      assert.equal(
        http.requests.length,
        0,
        'even advertised minimal must be rejected before HTTP',
      );
      const chunks = await collect(
        prepared.stream(request(id, {maxTokens: 1234, temperature: 0.4})),
      );
      const sent = http.requests[0]!;
      assert.deepEqual(
        sent.body.thinking,
        {type: 'adaptive', display: 'summarized'},
        id,
      );
      assert.equal(sent.body.output_config, undefined);
      assert.equal(sent.body.max_tokens, 1234);
      assert.equal(
        sent.body.temperature,
        undefined,
        'adaptive thinking does not accept sampling temperature',
      );
      assert.equal(sent.redirect, 'error');
      assert.equal(sent.headers.get('authorization'), 'Bearer tok-1');
      assert.equal(
        sent.headers.get('user-agent'),
        attributionHeaders()['user-agent'],
      );
      assert.deepEqual(finishOf(chunks), {kind: 'stop'});
      await assert.rejects(
        collect(
          prepared.stream(
            request(id, {reasoningEffort: ReasoningEffortId('max')}),
          ),
        ),
        {code: 'UNSUPPORTED_REASONING_EFFORT'},
      );
      assert.equal(http.requests.length, 1);
    }
  }
});

test('genuine legacy Haiku retains minimal budget thinking and no-effort off behavior', async (t) => {
  const source = anthropicThinkingPayload.data.find(
    (model) => model.id === 'claude-haiku-4.5',
  )!;
  const models = projectCatalog({
    data: [
      {
        ...source,
        capabilities: {
          ...source.capabilities,
          supports: {reasoning_effort: ['minimal', 'low', 'medium', 'high']},
        },
      },
    ],
  });
  const http = fakeFetch(
    t,
    sse(anthropicText('ok')),
    sse(anthropicText('ok')),
    sse(anthropicText('ok')),
  );
  const {instance} = adapter({
    catalog: {ready: async () => ({generation: 1, models})},
  });
  const resolved = await instance.resolveModel(
    'copilot-bridge',
    'claude-haiku-4.5',
  );
  assert.deepEqual(
    resolved.reasoning?.efforts.map((effort) => String(effort.id)),
    ['minimal', 'low', 'medium', 'high'],
  );
  await collect(
    instance.stream(
      request('claude-haiku-4.5', {
        reasoningEffort: ReasoningEffortId('medium'),
      }),
    ),
  );
  assert.deepEqual(http.requests[0]?.body.thinking, {
    type: 'enabled',
    budget_tokens: 8192,
    display: 'summarized',
  });
  assert.equal(http.requests[0]?.body.output_config, undefined);
  await collect(instance.stream(request('claude-haiku-4.5')));
  assert.deepEqual(http.requests[1]?.body.thinking, {type: 'disabled'});
  await collect(
    instance.stream(
      request('claude-haiku-4.5', {
        reasoningEffort: ReasoningEffortId('minimal'),
      }),
    ),
  );
  assert.deepEqual(http.requests[2]?.body.thinking, {
    type: 'enabled',
    budget_tokens: 1024,
    display: 'summarized',
  });
  assert.equal(http.requests[2]?.body.output_config, undefined);
});

test('adaptive compatibility never selects a protocol by model name or applies to unknown Messages models', async (t) => {
  const source = opus55Payload.data[0]!;
  const models = projectCatalog({
    data: [
      {
        ...source,
        supported_endpoints: ['/responses'],
        capabilities: {
          ...source.capabilities,
          supports: {reasoning_effort: ['minimal']},
        },
      },
      {...source, id: 'claude-future', supported_endpoints: ['/v1/messages']},
    ],
  });
  const http = fakeFetch(t, sse(responsesText('ok')), sse(anthropicText('ok')));
  const {instance} = adapter({
    catalog: {ready: async () => ({generation: 1, models})},
  });
  const resolved = await instance.resolveModel(
    'copilot-bridge',
    'claude-opus-5.5',
  );
  assert.deepEqual(
    resolved.reasoning?.efforts.map((effort) => String(effort.id)),
    ['minimal'],
  );
  await collect(
    instance.stream(
      request('claude-opus-5.5', {
        reasoningEffort: ReasoningEffortId('minimal'),
      }),
    ),
  );
  assert.equal(http.requests[0]?.url, `${BASE}/responses`);
  assert.deepEqual(http.requests[0]?.body.reasoning, {
    effort: 'minimal',
    summary: 'auto',
  });
  assert.equal(http.requests[0]?.body.thinking, undefined);
  await collect(
    instance.stream(
      request('claude-future', {reasoningEffort: ReasoningEffortId('medium')}),
    ),
  );
  assert.equal(
    (http.requests[1]?.body.thinking as {type: string}).type,
    'enabled',
  );
});

test('adaptive default requests retain abort and 401 refresh', async (t) => {
  const catalog = {
    ready: async () => ({generation: 1, models: projectCatalog(opus55Payload)}),
  };
  const http = fakeFetch(
    t,
    httpError(401, 'expired'),
    sse(anthropicText('ok')),
  );
  const {instance, tokens} = adapter({catalog});
  const prepared = await instance.prepareCall(
    'copilot-bridge',
    'claude-opus-5.5',
  );
  const chunks = await collect(prepared.stream(request('claude-opus-5.5')));
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
  assert.deepEqual(tokens.invalidated, [1]);
  assert.deepEqual(
    http.requests.map((sent) => sent.headers.get('authorization')),
    ['Bearer tok-1', 'Bearer tok-2'],
  );
  assert.ok(
    http.requests.every(
      (sent) => (sent.body.thinking as {type: string}).type === 'adaptive',
    ),
  );

  const controller = new AbortController();
  fakeFetch(t, (init) => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(
          encoder.encode(sseText(anthropicText('slow').slice(0, 3))),
        );
        init?.signal?.addEventListener('abort', () =>
          stream.error(init.signal?.reason),
        );
      },
    });
    return new Response(body, {headers: {'content-type': 'text/event-stream'}});
  });
  const aborting = adapter({catalog}).instance;
  const received: StreamChunk[] = [];
  for await (const chunk of aborting.stream(
    request('claude-opus-5.5', {signal: controller.signal}),
  )) {
    received.push(chunk);
    if (chunk.type === 'text-delta') {
      controller.abort();
    }
  }
  assert.equal(finishOf(received).kind, 'aborted');
});

test('Sonnet 5 without an effort retains supported disabled thinking', async (t) => {
  const http = fakeFetch(t, sse(anthropicText('ok')));
  const {instance} = adapter();
  await collect(instance.stream(request('claude-sonnet-5')));
  assert.notEqual(
    (http.requests[0]?.body.thinking as {type?: string} | undefined)?.type,
    'enabled',
  );
});

test('Gemini streams over Chat Completions', async (t) => {
  const http = fakeFetch(t, sse(completionsText('gemini-3-pro', 'hey'), true));
  const {instance} = adapter();
  const chunks = await collect(instance.stream(request('gemini-3-pro')));
  const [sent] = http.requests;
  assert.equal(sent?.url, `${BASE}/chat/completions`);
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.body.model, 'gemini-3-pro');
  assert.equal(sent.headers.get('authorization'), 'Bearer tok-1');
  assert.equal(
    sent.headers.get('user-agent'),
    attributionHeaders()['user-agent'],
  );
  assert.deepEqual(blockEnds(chunks), [{type: 'text', text: 'hey'}]);
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
});

test('an advertised effort is sent; an unadvertised effort is rejected', async (t) => {
  const http = fakeFetch(t, sse(responsesText('k')));
  const {instance} = adapter();
  await collect(
    instance.stream(
      request('gpt-6', {reasoningEffort: ReasoningEffortId('xhigh')}),
    ),
  );
  assert.equal(
    (http.requests[0]?.body.reasoning as {effort?: string} | undefined)?.effort,
    'xhigh',
  );
  await assert.rejects(
    collect(
      instance.stream(
        request('gpt-6', {reasoningEffort: ReasoningEffortId('max')}),
      ),
    ),
    {code: 'UNSUPPORTED_REASONING_EFFORT'},
  );
  await assert.rejects(
    collect(
      instance.stream(
        request('grok-4.7', {reasoningEffort: ReasoningEffortId('low')}),
      ),
    ),
    {code: 'UNSUPPORTED_REASONING_EFFORT'},
  );
});

test('fragmented and parallel tool calls map to interleaved tool-call chunks', async (t) => {
  const http = fakeFetch(t, sse(responsesTools));
  const {instance} = adapter();
  const chunks = await collect(
    instance.stream(
      request('gpt-6', {
        tools: [
          {
            name: 'read',
            description: 'Read a file',
            parameters: {type: 'object', properties: {path: {type: 'string'}}},
          },
          {
            name: 'list',
            description: 'List a dir',
            parameters: {type: 'object', properties: {dir: {type: 'string'}}},
          },
        ],
      }),
    ),
  );
  const tools = http.requests[0]?.body.tools as Array<{name: string}>;
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['read', 'list'],
  );
  const deltas = chunks.filter((chunk) => chunk.type === 'tool-call-delta');
  const byIndex = (index: number) =>
    deltas
      .filter((chunk) => chunk.index === index)
      .map((chunk) => chunk.argumentsDelta)
      .join('');
  assert.equal(byIndex(0), '{"path":"a.ts"}');
  assert.equal(byIndex(1), '{"dir":"src"}');
  const ends = blockEnds(chunks);
  assert.equal(ends.length, 2);
  assert.deepEqual(
    ends.map((block) =>
      block.type === 'tool-call'
        ? [block.name, JSON.parse(block.arguments)]
        : [],
    ),
    [
      ['read', {path: 'a.ts'}],
      ['list', {dir: 'src'}],
    ],
  );
  assert.notEqual(
    ends[0]?.type === 'tool-call' && ends[0].id,
    ends[1]?.type === 'tool-call' && ends[1].id,
  );
  assert.deepEqual(finishOf(chunks), {kind: 'tool-calls'});
});

test('malformed and array tool arguments never become executable empty calls; truncation remains max-tokens', async (t) => {
  for (const argumentsText of ['[]', '{"path":']) {
    for (const truncated of [false, true]) {
      const events = [
        {type: 'response.created', response: {id: 'bad'}},
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            type: 'function_call',
            id: 'fc_bad',
            call_id: 'bad',
            name: 'read',
            arguments: '',
          },
        },
        {
          type: 'response.function_call_arguments.delta',
          output_index: 0,
          delta: argumentsText,
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: {
            type: 'function_call',
            id: 'fc_bad',
            call_id: 'bad',
            name: 'read',
            arguments: argumentsText,
          },
        },
        {
          type: truncated ? 'response.incomplete' : 'response.completed',
          response: {
            id: 'bad',
            status: truncated ? 'incomplete' : 'completed',
            ...(truncated
              ? {incomplete_details: {reason: 'max_output_tokens'}}
              : {}),
            usage: {input_tokens: 2, output_tokens: 2, total_tokens: 4},
          },
        },
      ];
      fakeFetch(t, sse(events));
      const {instance} = adapter();
      const chunks = await collect(instance.stream(request('gpt-6')));
      const reason = finishOf(chunks);
      assert.deepEqual(
        blockEnds(chunks),
        [],
        'malformed arguments must not be completed as a {} tool call',
      );
      if (truncated) {
        assert.deepEqual(reason, {kind: 'max-tokens'});
      } else {
        assert.equal(
          reason.kind === 'error' && reason.failure.code,
          'MALFORMED_RESPONSE',
        );
      }
    }
  }
});

test('tool results and prior tool calls are sent back on the next request as agent-initiated', async (t) => {
  const http = fakeFetch(t, sse(responsesText('ok')));
  const {instance} = adapter();
  const callId = ToolCallId('call_a|fc_a');
  const messages = [
    user('read a.ts'),
    {
      id: 'm2',
      role: 'assistant',
      source: {kind: 'model', provider: 'copilot-bridge', model: 'gpt-6'},
      content: [
        {
          type: 'tool-call',
          id: callId,
          name: 'read',
          arguments: '{"path":"a.ts"}',
        },
      ],
    },
    {
      id: 'm3',
      role: 'tool',
      source: {kind: 'tool'},
      toolCallId: callId,
      content: [{type: 'text', text: 'contents'}],
    },
  ] as unknown as RequestMessage[];
  await collect(instance.stream(request('gpt-6', {messages})));
  const [sent] = http.requests;
  assert.equal(sent?.headers.get('x-initiator'), 'agent');
  const input = JSON.stringify(sent.body.input);
  assert.match(input, /function_call_output/);
  assert.match(input, /contents/);
  assert.match(input, /call_a/);
});

test('vision requests send the image and the Copilot vision header', async (t) => {
  const http = fakeFetch(
    t,
    sse(completionsText('gemini-3-pro', 'a cat'), true),
  );
  const {instance} = adapter({
    loadImage: async () => ({data: 'aGVsbG8=', mimeType: 'image/png'}),
  });
  const image = {
    attachmentId: 'sha256:0123456789abcdef',
    mediaType: 'image/png',
    bytes: 5,
    width: 1,
    height: 1,
  };
  await collect(
    instance.stream(
      request('gemini-3-pro', {
        messages: [
          {
            role: 'user',
            content: [
              {type: 'text', text: 'what?'},
              {type: 'image', attachment: image},
            ],
          },
        ] as unknown as RequestMessage[],
      }),
    ),
  );
  const [sent] = http.requests;
  assert.equal(sent?.headers.get('copilot-vision-request'), 'true');
  assert.match(
    JSON.stringify(sent.body.messages),
    /data:image\/png;base64,aGVsbG8=/,
  );
});

// --- errors, cancellation, auth refresh ---------------------------------------------------
test('provider errors never expose echoed access tokens but retain safe status and classification', async (t) => {
  const secret = 'tok-1';
  for (const model of ['mai-code-2', 'claude-sonnet-5', 'gemini-3-pro']) {
    fakeFetch(
      t,
      httpError(
        400,
        `context length exceeded; Authorization: Bearer ${secret}`,
      ),
    );
    const {instance} = adapter();
    const chunks = await collect(instance.stream(request(model)));
    const reason = finishOf(chunks);
    assert.equal(
      reason.kind === 'error' && reason.failure.code,
      'CONTEXT_WINDOW_EXCEEDED',
    );
    assert.equal(reason.kind === 'error' && reason.failure.status, 400);
    assert.equal(JSON.stringify(chunks).includes(secret), false, model);
    assert.equal(
      JSON.stringify(chunks).includes('Authorization'),
      false,
      model,
    );
  }
});

test('a network failure cannot expose tokens in the terminal error', async (t) => {
  fakeFetch(t, () => {
    throw new Error('network failure Bearer tok-1');
  });
  const chunks = await collect(
    adapter().instance.stream(request('claude-sonnet-5')),
  );
  assert.equal(finishOf(chunks).kind, 'error');
  assert.doesNotMatch(JSON.stringify(chunks), /tok-1/);
});

test('a provider error before the stream is a terminal error finish', async (t) => {
  fakeFetch(t, httpError(400, 'bad request'));
  const {instance} = adapter();
  const reason = finishOf(
    await collect(instance.stream(request('mai-code-2'))),
  );
  assert.equal(reason.kind, 'error');
  assert.equal(
    reason.kind === 'error' && reason.failure.code,
    'INVALID_REQUEST',
  );
  assert.equal(reason.kind === 'error' && reason.failure.status, 400);
});

test('401 before the first chunk invalidates the token once, re-exchanges and retries once', async (t) => {
  const http = fakeFetch(
    t,
    httpError(401, 'token expired'),
    sse(responsesText('ok')),
  );
  const {instance, tokens} = adapter();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  assert.deepEqual(tokens.invalidated, [1]);
  assert.deepEqual(
    http.requests.map((sent) => sent.headers.get('authorization')),
    ['Bearer tok-1', 'Bearer tok-2'],
  );
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
});

test('a second 401 after the retry is a terminal auth error', async (t) => {
  const http = fakeFetch(t, httpError(401, 'no'), httpError(401, 'still no'));
  const {instance, tokens} = adapter();
  const reason = finishOf(
    await collect(instance.stream(request('claude-sonnet-5'))),
  );
  assert.equal(http.requests.length, 2);
  assert.deepEqual(tokens.invalidated, [1]);
  assert.equal(reason.kind === 'error' && reason.failure.code, 'AUTH');
});

test('401 after the first chunk is a terminal error without retry', async (t) => {
  const http = fakeFetch(
    t,
    sse([
      ...responsesText('x').slice(0, 3),
      {type: 'error', code: '401', message: '401 unauthorized'},
    ]),
  );
  const {instance, tokens} = adapter();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta'));
  assert.equal(http.requests.length, 1);
  assert.deepEqual(tokens.invalidated, []);
  const reason = finishOf(chunks);
  assert.equal(reason.kind === 'error' && reason.failure.code, 'AUTH');
});

test('cancellation via AbortSignal ends the stream as aborted', async (t) => {
  const controller = new AbortController();
  fakeFetch(t, (init) => {
    const events = responsesText('slow').slice(0, 3);
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(encoder.encode(sseText(events)));
        init?.signal?.addEventListener('abort', () =>
          stream.error(init.signal?.reason),
        );
      },
    });
    return new Response(body, {
      status: 200,
      headers: {'content-type': 'text/event-stream'},
    });
  });
  const {instance} = adapter();
  const chunks: StreamChunk[] = [];
  for await (const chunk of instance.stream(
    request('mai-code-2', {signal: controller.signal}),
  )) {
    chunks.push(chunk);
    if (chunk.type === 'text-delta') {
      controller.abort();
    }
  }
  const reason = finishOf(chunks);
  assert.equal(reason.kind, 'aborted');
});

test('a prepared call keeps its own token generation and model definition across a refresh', async (t) => {
  const http = fakeFetch(t, sse(responsesText('ok')));
  let catalog = snapshot;
  const tokens = fakeTokens(token(1, 'https://api.one.githubcopilot.com'));
  const instance = new BridgeAdapter(
    {ready: async () => catalog},
    tokens.tokens,
    {hidden: () => []},
  );
  const prepared = await instance.prepareCall('copilot-bridge', 'gpt-6');
  tokens.set(token(2, 'https://api.two.githubcopilot.com'));
  catalog = {generation: 2, models: []};
  const chunks = await collect(prepared.stream(request('gpt-6')));
  assert.equal(prepared.model.id, 'gpt-6');
  assert.equal(
    http.requests[0]?.url,
    'https://api.one.githubcopilot.com/responses',
  );
  assert.equal(http.requests[0]?.headers.get('authorization'), 'Bearer tok-1');
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
  await assert.rejects(instance.prepareCall('copilot-bridge', 'gpt-6'), {
    code: 'UNKNOWN_MODEL',
  });
});

test('preparation rejects a model definition and token from different generations', async (t) => {
  const tokens = fakeTokens(token(1));
  const http = fakeFetch(t, sse(responsesText('must not send')));
  const instance = new BridgeAdapter(
    {
      ready: async () => {
        tokens.set(token(2, BASE, 2));
        return snapshot;
      },
    },
    tokens.tokens,
    {hidden: () => []},
  );
  await assert.rejects(instance.prepareCall('copilot-bridge', 'gpt-6'), {
    code: 'DISCOVERY_FAILED',
  });
  assert.deepEqual(http.requests, []);
});

test('401 retry never sends a prepared conversation using a different account', async (t) => {
  const tokens = fakeTokens(token(1));
  const http = fakeFetch(
    t,
    () => {
      tokens.set(token(2, 'https://api.two.githubcopilot.com', 2));
      return httpError(401, 'expired')();
    },
    sse(responsesText('must not send')),
  );
  const {instance} = adapter({tokens: tokens.tokens});
  await assert.rejects(collect(instance.stream(request('mai-code-2'))), {
    code: 'AUTH',
  });
  assert.equal(http.requests.length, 1);
});

function stockRoute(tokens?: ConstructorParameters<typeof BridgeAdapter>[1]) {
  return adapter({stock: new StockCopilot(), ...(tokens ? {tokens} : {})});
}

test('stock route refreshes once after a 401 before the first chunk and resends with the new token', async (t) => {
  const http = fakeFetch(
    t,
    httpError(401, 'token expired'),
    sse(responsesText('ok')),
  );
  const {instance, tokens} = stockRoute();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  assert.deepEqual(finishOf(chunks), {kind: 'stop'});
  assert.deepEqual(tokens.invalidated, [1]);
  assert.deepEqual(
    http.requests.map(({url, headers}) => [
      new URL(url).pathname,
      headers.get('authorization'),
    ]),
    [
      ['/responses', 'Bearer tok-1'],
      ['/responses', 'Bearer tok-2'],
    ],
  );
  const finish = chunks.at(-1);
  assert.ok(finish?.type === 'finish');
  assert.partialDeepStrictEqual(finish.replayState, {
    response: {kind: 'pi-ai', api: 'openai-responses'},
  });
});

test('stock route ends a second pre-output 401 as a terminal auth error', async (t) => {
  const http = fakeFetch(
    t,
    httpError(401, 'no'),
    httpError(401, 'private detail'),
  );
  const {instance, tokens} = stockRoute();
  const chunks = await collect(instance.stream(request('claude-sonnet-5')));
  const reason = finishOf(chunks);
  assert.equal(reason.kind === 'error' && reason.failure.code, 'AUTH');
  assert.equal(reason.kind === 'error' && reason.failure.status, 401);
  // Stock reports zero token usage with the error; no output was yielded.
  assert.deepEqual(
    chunks.map(({type}) => type),
    ['usage', 'finish'],
  );
  assert.doesNotMatch(JSON.stringify(chunks), /private detail/);
  assert.deepEqual(tokens.invalidated, [1]);
  assert.deepEqual(
    http.requests.map(({url}) => new URL(url).pathname),
    ['/v1/messages', '/v1/messages'],
  );
});

test('stock route does not refresh other pre-output failures', async (t) => {
  const http = fakeFetch(t, httpError(403, 'forbidden'));
  const {instance, tokens} = stockRoute();
  const reason = finishOf(
    await collect(instance.stream(request('mai-code-2'))),
  );
  assert.equal(reason.kind === 'error' && reason.failure.code, 'AUTH');
  assert.deepEqual(tokens.invalidated, []);
  assert.equal(http.requests.length, 1);
});

test('stock route never refreshes or resends after the first chunk', async (t) => {
  const http = fakeFetch(
    t,
    sse([
      ...responsesText('x').slice(0, 3),
      {type: 'error', code: '401', message: '401 unauthorized'},
    ]),
  );
  const {instance, tokens} = stockRoute();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  assert.ok(chunks.some((chunk) => chunk.type === 'text-delta'));
  const reason = finishOf(chunks);
  assert.equal(reason.kind === 'error' && reason.failure.code, 'AUTH');
  assert.deepEqual(tokens.invalidated, []);
  assert.equal(http.requests.length, 1);
});

test('stock route never resends a prepared conversation to a different account', async (t) => {
  const tokens = fakeTokens(token(1));
  const http = fakeFetch(
    t,
    () => {
      tokens.set(token(2, 'https://api.two.githubcopilot.com', 2));
      return httpError(401, 'expired')();
    },
    sse(responsesText('must not send')),
  );
  const {instance} = stockRoute(tokens.tokens);
  await assert.rejects(collect(instance.stream(request('mai-code-2'))), {
    code: 'AUTH',
  });
  assert.equal(http.requests.length, 1);
});

test('stock route does not resend a tool call cut off by a disconnect', async (t) => {
  const http = fakeFetch(t, sse(responsesTools.slice(0, 5)));
  const {instance, tokens} = stockRoute();
  const chunks = await collect(instance.stream(request('mai-code-2')));
  const reason = finishOf(chunks);
  assert.equal(reason.kind, 'error');
  const finish = chunks.at(-1);
  assert.ok(finish?.type === 'finish');
  assert.equal(finish.replayState, undefined);
  assert.deepEqual(
    blockEnds(chunks).filter(({type}) => type === 'tool-call'),
    [],
  );
  assert.deepEqual(tokens.invalidated, []);
  assert.equal(http.requests.length, 1);
});

test('stock route stops on cancellation after output without resending', async (t) => {
  const controller = new AbortController();
  let fetchAborted = false;
  const http = fakeFetch(t, (init) => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(encoder.encode(sseText(responsesTools.slice(0, 4))));
        init?.signal?.addEventListener('abort', () => {
          fetchAborted = true;
          stream.error(init.signal?.reason);
        });
      },
    });
    return new Response(body, {
      status: 200,
      headers: {'content-type': 'text/event-stream'},
    });
  });
  const {instance, tokens} = stockRoute();
  const chunks: StreamChunk[] = [];
  await assert.rejects(
    async () => {
      for await (const chunk of instance.stream(
        request('mai-code-2', {signal: controller.signal}),
      )) {
        chunks.push(chunk);
        controller.abort();
      }
    },
    {code: 'ABORTED'},
  );
  assert.equal(chunks.length, 1);
  assert.equal(fetchAborted, true);
  assert.deepEqual(tokens.invalidated, []);
  assert.equal(http.requests.length, 1);
});

test('stock Auto sends nothing when the account logs out before selection', async (t) => {
  const account = new AbortController();
  const {instance} = adapter({
    catalog: {ready: async () => autoSnapshot},
    stock: new StockCopilot(),
    tokens: {
      current: async () => ({...token(1), signal: account.signal}),
      invalidate: () => assert.fail('a logged-out attempt must not refresh'),
    },
  });
  const http = fakeFetch(t);
  const stream = instance.stream(request('auto'))[Symbol.asyncIterator]();
  account.abort();
  await assert.rejects(stream.next(), {code: 'ABORTED'});
  assert.equal(http.requests.length, 0);
});

test('stock route does not resend when the account logs out during a 401 refresh', async (t) => {
  const account = new AbortController();
  const {instance} = stockRoute({
    current: async () => ({...token(1), signal: account.signal}),
    invalidate: () => account.abort(),
  });
  const http = fakeFetch(t, httpError(401, 'expired'));
  const chunks: StreamChunk[] = [];
  await assert.rejects(
    async () => {
      for await (const chunk of instance.stream(request('mai-code-2'))) {
        chunks.push(chunk);
      }
    },
    {code: 'ABORTED'},
  );
  assert.deepEqual(chunks, []);
  assert.equal(http.requests.length, 1);
});

test('stock route publishes no charge when the account logs out mid-stream', async (t) => {
  const account = new AbortController();
  const {instance} = stockRoute({
    current: async () => ({...token(1), signal: account.signal}),
    invalidate: () => assert.fail('a logged-out attempt must not refresh'),
  });
  const http = fakeFetch(t, sse(responsesText('done')));
  const chunks: StreamChunk[] = [];
  await assert.rejects(
    async () => {
      for await (const chunk of instance.stream(request('mai-code-2'))) {
        chunks.push(chunk);
        account.abort();
      }
    },
    {code: 'ABORTED'},
  );
  assert.equal(chunks.length, 1);
  assert.equal(
    chunks.some(({type}) => type === 'usage' || type === 'finish'),
    false,
  );
  assert.equal(http.requests.length, 1);
});

test('exact lookup and preparation honor pre-abort and stop waiting promptly without cancelling shared discovery', async () => {
  let release!: (value: CatalogSnapshot) => void;
  const discovery = new Promise<CatalogSnapshot>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  const {instance} = adapter({
    catalog: {
      ready: () => {
        reads++;
        return discovery;
      },
    },
  });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    instance.resolveModel('copilot-bridge', 'gpt-6', aborted.signal),
    {code: 'ABORTED'},
  );
  await assert.rejects(
    instance.prepareCall('copilot-bridge', 'gpt-6', aborted.signal),
    {code: 'ABORTED'},
  );
  assert.equal(reads, 0, 'pre-aborted requests do not start discovery');
  const caller = new AbortController();
  const resolving = instance.resolveModel(
    'copilot-bridge',
    'gpt-6',
    caller.signal,
  );
  const preparing = instance.prepareCall(
    'copilot-bridge',
    'gpt-6',
    caller.signal,
  );
  const survivor = instance.resolveModel('copilot-bridge', 'mai-code-2');
  const failures = Promise.all([
    assert.rejects(resolving, {code: 'ABORTED'}),
    assert.rejects(preparing, {code: 'ABORTED'}),
  ]);
  caller.abort();
  try {
    await Promise.race([
      failures,
      new Promise<void>((_resolve, reject) =>
        setImmediate(() => reject(new Error('abort did not settle promptly'))),
      ),
    ]);
  } finally {
    release(snapshot);
  }
  assert.equal((await survivor).id, 'mai-code-2');
});

test('signed out: prepareCall fails with a missing-credential error', async () => {
  const {AccessTokenError} = await import('../src/host/auth/access-token.ts');
  const instance = new BridgeAdapter(
    {ready: async () => snapshot},
    {
      current: async () => {
        throw new AccessTokenError('signed-out', 'Not signed in');
      },
      invalidate() {},
    },
    {hidden: () => []},
  );
  await assert.rejects(instance.prepareCall('copilot-bridge', 'gpt-6'), {
    code: 'MISSING_CREDENTIAL',
  });
});
