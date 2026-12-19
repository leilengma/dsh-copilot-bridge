// Credential-free qualification of the stock Harness Responses adapter.
// Run in the installed Harness Electron (Node mode) with its node_modules path.
const assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {mkdtemp, rm} = require('node:fs/promises');
const {createRequire} = require('node:module');
const {test} = require('node:test');
const {
  createHarnessFixture,
  BRIDGE,
  MODEL_IDS,
} = require('./installed-harness-fixture.cjs');

const modules = process.argv[2];
assert.ok(modules, 'pass the installed Harness node_modules directory');
const load = createRequire(path.resolve(modules, '..', 'package.json'));
const dsh = (name) => load(`@deepseek-ai/${name}`);
const {Context} = dsh('cordis');
const {LlmRuntime, createUserMessage} = dsh('dsh-llm');
const {PiAiAdapter} = dsh('dsh-llm-pi-ai');
const {AgentLoop} = dsh('dsh-agent-loop');
const {AgentRegistry} = dsh('dsh-agent');
const {SessionStore} = dsh('dsh-session');
const {SessionProjectionRegistry} = dsh('dsh-session-projection');
const {SystemPrompt} = dsh('dsh-system-prompt');
const {ToolsService} = dsh('dsh-tools');
const nativeExecutor = dsh('dsh-tool-executor-native');
const persistence = dsh('dsh-session-persistence-jsonl');
const {createProvider, InMemoryCredentialStore, defaultProviderAuthContext} =
  load('@earendil-works/pi-ai');
const {openAIResponsesApi} = load(
  '@earendil-works/pi-ai/api/openai-responses.lazy',
);

const provider = BRIDGE;
const model = MODEL_IDS[0];
const origin = 'https://copilot.invalid';
const key = 'fixture-access-token';
const calls = [
  {
    id: 'fc_alpha',
    call_id: 'call_alpha',
    name: 'alpha',
    arguments: '{}',
    output: 'alpha result',
  },
  {
    id: 'fc_beta',
    call_id: 'call_beta',
    name: 'beta',
    arguments: '{}',
    output: 'beta result',
  },
];
const encoder = new TextEncoder();

function encode(events) {
  return encoder.encode(
    events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(''),
  );
}

function responseEvents(items) {
  const id = 'resp_fixture';
  return [
    {type: 'response.created', response: {id, model}},
    ...items.flatMap((item, output_index) => [
      {
        type: 'response.output_item.added',
        output_index,
        item: item.type === 'message' ? {...item, content: []} : item,
      },
      {type: 'response.output_item.done', output_index, item},
    ]),
    {
      type: 'response.completed',
      response: {
        id,
        model,
        status: 'completed',
        usage: {input_tokens: 10, output_tokens: 5},
      },
    },
  ];
}

function sse(events) {
  return new Response(encode(events), {
    headers: {'content-type': 'text/event-stream'},
  });
}

const toolItems = calls.map(({output, ...call}) => ({
  ...call,
  type: 'function_call',
}));
const reasoning = {
  type: 'reasoning',
  id: 'rs_fixture',
  summary: [],
  encrypted_content: 'fixture-encrypted-reasoning',
};
const answer = {
  type: 'message',
  id: 'msg_done',
  role: 'assistant',
  status: 'completed',
  content: [
    {type: 'output_text', text: 'Both tools finished.', annotations: []},
  ],
};

function stockAdapter() {
  const descriptor = {
    id: model,
    name: model,
    provider,
    api: 'openai-responses',
    baseUrl: origin,
    contextWindow: 32000,
    maxTokens: 1024,
    input: ['text'],
    reasoning: true,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
  };
  const piProvider = createProvider({
    id: provider,
    name: 'Qualification fixture',
    models: [descriptor],
    auth: {
      apiKey: {
        name: 'fixture',
        resolve: async ({credential}) => ({
          auth: {apiKey: credential.key},
          source: 'fixture',
        }),
      },
    },
    api: {'openai-responses': openAIResponsesApi()},
  });
  const profiles = new Map([
    [
      provider,
      {
        provider,
        displayName: 'Qualification fixture',
        piProvider,
        modelErrors: new Map(),
        configuredMaxTokens: new Map(),
        streamIdleTimeoutMs: 3000,
        requestImagePixelBudget: 4194304,
        requestImageMaxBytes: 1048576,
        maxRequestImageBytes: 20971520,
        maxRequestImages: 50,
        imageOffloadCountQuantum: 10,
        retryPolicy: {mode: 'normal', maxRetries: 0},
      },
    ],
  ]);
  return new PiAiAdapter({
    profiles: () => profiles,
    resolveApiKey: async () => key,
    auth: {
      credentials: new InMemoryCredentialStore(),
      authContext: defaultProviderAuthContext(),
    },
  });
}

async function withLoop(
  upstreams,
  check,
  {root, resume = false, implementation = 'stock'} = {},
) {
  const originalFetch = globalThis.fetch;
  const originalConnect = net.Socket.prototype.connect;
  const requests = [];
  const violations = [];
  const executions = [];
  async function dispatch(readBody, signal) {
    let slot;
    try {
      const body = await readBody();
      slot = requests.push(body) - 1;
      assert.equal(body.model, model);
      assert.ok(upstreams[slot], `unexpected request ${slot + 1}`);
    } catch (error) {
      violations.push(error.message);
      throw error;
    }
    return upstreams[slot](signal);
  }
  // Both bridge routes run the built plugin; the candidate opts into the stock route.
  const fixture =
    implementation === 'stock'
      ? undefined
      : await createHarnessFixture({
          inference: new Map([
            [
              'https://api.individual.githubcopilot.com/responses',
              (init) => dispatch(() => JSON.parse(init.body), init.signal),
            ],
          ]),
        });
  const ctx = fixture?.ctx ?? new Context();
  try {
    if (fixture) {
      await fixture.mount(
        implementation === 'candidate' ? {experimentalStockAdapter: true} : {},
      );
    } else {
      net.Socket.prototype.connect = function () {
        violations.push('unexpected socket connection');
        throw new Error('unexpected socket connection');
      };
      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        return dispatch(() => {
          assert.equal(request.url, `${origin}/responses`);
          assert.equal(request.method, 'POST');
          assert.equal(request.headers.get('authorization'), `Bearer ${key}`);
          return request.json();
        }, request.signal);
      };
      new LlmRuntime(ctx).registerAdapter([provider], stockAdapter());
    }
    for (const plugin of [
      SessionProjectionRegistry,
      SessionStore,
      AgentRegistry,
      SystemPrompt,
      ToolsService,
      nativeExecutor,
      AgentLoop,
    ]) {
      await ctx.plugin(plugin, {}).await();
    }
    for (const {name, output} of calls) {
      ctx.tools.register({
        name,
        description: `Return the ${name} fixture`,
        parameters: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        output: {
          schema: {type: 'string'},
          render: (_args, value) => [{type: 'text', text: value}],
        },
        async execute() {
          executions.push(name);
          return output;
        },
      });
    }
    const id = 'stock-responses-qualification';
    const agentOptions = {provider, model};
    const storage = root
      ? ctx.plugin(persistence, {root, compression: 'none'})
      : undefined;
    await storage?.await();
    try {
      const {agent, dispose} = resume
        ? await ctx.agentLoop.resume(ctx, {resumeSessionId: id, agentOptions})
        : await ctx.agentLoop.createAgent(ctx, {sessionId: id, agentOptions});
      try {
        await check({agent, requests, executions});
      } finally {
        await dispose();
      }
    } finally {
      // The agent's write handle must close before its persistence provider.
      await storage?.dispose();
    }
  } finally {
    try {
      if (fixture) {
        await fixture.close();
      } else {
        await ctx.fiber.dispose();
      }
    } finally {
      globalThis.fetch = originalFetch;
      net.Socket.prototype.connect = originalConnect;
    }
    assert.deepEqual(violations, []);
  }
}

function send(agent) {
  agent.followup(
    createUserMessage({
      source: {kind: 'user'},
      content: [{type: 'text', text: 'Use both fixture tools.'}],
    }),
  );
}

function assertContinuation(
  request,
  {legacyFallback = false, preserveReasoning = true} = {},
) {
  const expected = calls.map(({call_id, id, name, output}) => ({
    id: legacyFallback ? `${call_id}_${id}` : call_id,
    name,
    output,
  }));
  const toolCalls = request.input.filter(({type}) => type === 'function_call');
  const outputs = request.input.filter(
    ({type}) => type === 'function_call_output',
  );
  assert.deepEqual(
    toolCalls.map(({call_id, name}) => [call_id, name]).sort(),
    expected.map(({id, name}) => [id, name]),
  );
  assert.deepEqual(
    outputs.map(({call_id, output}) => [call_id, output]).sort(),
    expected.map(({id, output}) => [id, output]),
  );
  assert.deepEqual(
    request.input
      .filter(
        ({type, encrypted_content}) =>
          type === 'reasoning' && encrypted_content,
      )
      .map(({id, encrypted_content}) => [id, encrypted_content]),
    preserveReasoning ? [[reasoning.id, reasoning.encrypted_content]] : [],
  );
}

function turnReason(agent, previousEventCount = 0) {
  return agent.session
    .snapshotEvents(0)
    .slice(previousEventCount)
    .findLast((event) => event.type === 'turn/end')?.data.reason;
}

function assertUncommitted(agent, executions) {
  assert.deepEqual(executions, []);
  const events = agent.session.snapshotEvents(0);
  assert.ok(
    !events.some(
      ({type}) => type === 'assistant/message' || type === 'tool/result',
    ),
  );
}

// Witness the route: only the stock adapter writes Pi's v2 replay format.
// A two-tool turn saves two assistant messages: the calls, then the answer.
function assertReplayFormat(events, implementation) {
  const formats = events
    .filter(({type}) => type === 'assistant/message')
    .map(({data}) => data.message.source.replayState?.response?.kind);
  assert.equal(formats.length, 2);
  for (const format of formats) {
    assert.equal(format, implementation === 'legacy' ? undefined : 'pi-ai');
  }
}

async function completeTurn({root, implementation = 'stock'} = {}) {
  await withLoop(
    [
      () => sse(responseEvents([reasoning, ...toolItems])),
      () => sse(responseEvents([answer])),
    ],
    async ({agent, requests, executions}) => {
      send(agent);
      await agent.whenIdle();
      const events = agent.session.snapshotEvents(0);
      const reason = turnReason(agent);
      assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
      assert.equal(requests.length, 2);
      assert.deepEqual(executions.sort(), ['alpha', 'beta']);
      assertContinuation(requests[1]);
      assert.equal(
        events.filter((event) => event.type === 'tool/result').length,
        2,
      );
      assertReplayFormat(events, implementation);
    },
    {root, implementation},
  );
}

const [phase, root, implementation, writer] = process.argv.slice(3);
if (phase) {
  assert.ok(phase === 'write' || phase === 'resume');
  assert.ok(root);
  assert.ok(['legacy', 'stock'].includes(implementation));
  assert.ok(['legacy', 'stock'].includes(writer));
}
if (phase === 'write') {
  test(`write a completed ${implementation} turn`, {timeout: 10000}, () =>
    completeTurn({root, implementation}),
  );
} else if (phase === 'resume') {
  test(
    `resume a persisted turn through ${implementation}`,
    {timeout: 10000},
    async () => {
      await withLoop(
        [() => sse(responseEvents([answer]))],
        async ({agent, requests, executions}) => {
          const savedEvents = agent.session.snapshotEvents(0);
          assert.equal(
            savedEvents.filter(({type}) => type === 'tool/result').length,
            2,
          );
          send(agent);
          await agent.whenIdle();
          const reason = turnReason(agent, savedEvents.length);
          assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
          assert.equal(requests.length, 1);
          assertContinuation(requests[0], {
            legacyFallback: writer === 'legacy' && implementation === 'stock',
            preserveReasoning: writer === implementation,
          });
          assert.deepEqual(executions, []);
        },
        {root, resume: true, implementation},
      );
    },
  );
} else {
  test(
    'stock Responses continues a real Harness turn with two distinct tool results',
    {timeout: 10000},
    () => completeTurn(),
  );
  test(
    'candidate route continues a real Harness turn with two distinct tool results',
    {timeout: 10000},
    () => completeTurn({implementation: 'candidate'}),
  );
  for (const [writer, reader] of [
    ['stock', 'stock'],
    ['legacy', 'legacy'],
    ['legacy', 'stock'],
    ['stock', 'legacy'],
  ]) {
    test(
      `${writer} → ${reader}: reuse durable tool results after fresh-process resume`,
      {timeout: 25000},
      async () => {
        const root = await mkdtemp(
          path.join(os.tmpdir(), 'copilot-stock-responses-'),
        );
        try {
          for (const [phase, implementation] of [
            ['write', writer],
            ['resume', reader],
          ]) {
            const child = spawnSync(
              process.execPath,
              [
                ...process.execArgv,
                __filename,
                modules,
                phase,
                root,
                implementation,
                writer,
              ],
              {encoding: 'utf8', timeout: 10000},
            );
            assert.ifError(child.error);
            assert.equal(
              child.status,
              0,
              `${phase} (${implementation}):\n${child.stdout}\n${child.stderr}`,
            );
          }
        } finally {
          await rm(root, {recursive: true, force: true});
        }
      },
    );
  }
}

if (!phase)
  test(
    'stock Responses does not retry a pre-output 401',
    {timeout: 10000},
    async () => {
      await withLoop(
        [
          () =>
            Response.json({error: {message: 'Unauthorized'}}, {status: 401}),
        ],
        async ({agent, requests, executions}) => {
          send(agent);
          await agent.whenIdle();
          assert.equal(requests.length, 1);
          const reason = turnReason(agent);
          assert.equal(reason?.kind, 'error');
          assert.equal(reason.error.code, 'AUTH');
          assertUncommitted(agent, executions);
        },
      );
    },
  );

const partialTool = [
  {type: 'response.created', response: {id: 'resp_partial', model}},
  {
    type: 'response.output_item.added',
    output_index: 0,
    item: {...toolItems[0], arguments: ''},
  },
];

if (!phase)
  test(
    'stock Responses rejects an EOF after a partial tool call',
    {timeout: 10000},
    async () => {
      await withLoop(
        [() => sse(partialTool)],
        async ({agent, requests, executions}) => {
          send(agent);
          await agent.whenIdle();
          assert.equal(requests.length, 1);
          assert.equal(turnReason(agent)?.kind, 'error');
          assertUncommitted(agent, executions);
        },
      );
    },
  );

if (!phase)
  test(
    'stock Responses forwards in-flight cancellation to fetch without retry',
    {timeout: 10000},
    async () => {
      const waitingForMore = Promise.withResolvers();
      let fetchAborted = false;
      await withLoop(
        [
          (signal) => {
            let sent = false;
            const stream = new ReadableStream(
              {
                start(controller) {
                  signal.addEventListener(
                    'abort',
                    () => {
                      fetchAborted = true;
                      controller.error(signal.reason);
                    },
                    {once: true},
                  );
                },
                pull(controller) {
                  if (!sent) {
                    sent = true;
                    controller.enqueue(encode(partialTool));
                  } else {
                    waitingForMore.resolve();
                  }
                },
              },
              {highWaterMark: 0},
            );
            return new Response(stream, {
              headers: {'content-type': 'text/event-stream'},
            });
          },
        ],
        async ({agent, requests, executions}) => {
          send(agent);
          const idle = agent.whenIdle();
          await Promise.race([
            waitingForMore.promise,
            idle.then(() =>
              assert.fail(
                'the turn ended before fetch requested more SSE data',
              ),
            ),
          ]);
          agent.cancel({kind: 'user'});
          await idle;
          assert.equal(fetchAborted, true);
          assert.equal(requests.length, 1);
          assert.deepEqual(turnReason(agent), {
            kind: 'aborted',
            reason: {kind: 'user'},
          });
          assertUncommitted(agent, executions);
        },
      );
    },
  );
