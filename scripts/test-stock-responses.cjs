// Credential-free qualification of the stock Harness Responses adapter.
// Run in the installed Harness Electron (Node mode) with its node_modules path.
const assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {cp, mkdtemp, readFile, rm, writeFile} = require('node:fs/promises');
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
const copilotApi = 'https://api.individual.githubcopilot.com';
const NANO_AIU_PER_RESPONSE = 1000;
const sessionId = 'stock-responses-qualification';
const CREDITS_KEY = 'copilotBridgeRunCredits';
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
      copilot_usage: {total_nano_aiu: NANO_AIU_PER_RESPONSE},
    },
  ];
}

// A Chat Completions answer, for a resumed session whose model changed API.
function completionEvents(wireModel) {
  const chunk = (choice, extra = {}) => ({
    id: 'chatcmpl_fixture',
    object: 'chat.completion.chunk',
    model: wireModel,
    choices: [{index: 0, ...choice}],
    ...extra,
  });
  const lines = [
    chunk({
      delta: {role: 'assistant', content: 'Both tools finished.'},
      finish_reason: null,
    }),
    chunk(
      {delta: {}, finish_reason: 'stop'},
      {
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
          copilot_usage: {total_nano_aiu: NANO_AIU_PER_RESPONSE},
        },
      },
    ),
  ];
  return new Response(
    encoder.encode(
      lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('') +
        'data: [DONE]\n\n',
    ),
    {headers: {'content-type': 'text/event-stream'}},
  );
}

// The bridge catalog: both models are in the Auto pool and use one endpoint.
function catalogPayload(endpoint = '/responses') {
  return {
    data: MODEL_IDS.map((id) => ({
      id,
      name: `Fixture ${id}`,
      model_picker_enabled: true,
      supported_endpoints: [endpoint],
      billing: {auto_discount: 0},
      capabilities: {
        type: 'chat',
        limits: {max_context_window_tokens: 200000, max_output_tokens: 32000},
        supports: {tool_calls: true, streaming: true},
      },
    })),
  };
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

function stockAdapter(providerId) {
  const descriptor = {
    id: model,
    name: model,
    provider: providerId,
    api: 'openai-responses',
    baseUrl: origin,
    contextWindow: 32000,
    maxTokens: 1024,
    input: ['text'],
    reasoning: true,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
  };
  const piProvider = createProvider({
    id: providerId,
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
      providerId,
      {
        provider: providerId,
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
  {
    root,
    resume = false,
    implementation = 'stock',
    stockProvider = provider,
    agentModel = model,
    wireModel = agentModel,
    endpoint = '/responses',
    switchRoute = false,
    beforeSelection,
  } = {},
) {
  const originalFetch = globalThis.fetch;
  const originalConnect = net.Socket.prototype.connect;
  const requests = [];
  const violations = [];
  const executions = [];
  const selections = [];
  async function dispatch(readBody, signal) {
    let slot;
    try {
      const body = await readBody();
      slot = requests.push(body) - 1;
      assert.equal(body.model, wireModel);
      assert.ok(upstreams[slot], `unexpected request ${slot + 1}`);
    } catch (error) {
      violations.push(error.message);
      throw error;
    }
    return upstreams[slot](signal, fixture);
  }
  // Both bridge routes run the built plugin; the candidate opts into the stock route.
  const fixture =
    implementation === 'stock'
      ? undefined
      : await createHarnessFixture({
          catalog: catalogPayload(endpoint),
          inference: new Map([
            [
              `${copilotApi}${endpoint}`,
              (init) => dispatch(() => JSON.parse(init.body), init.signal),
            ],
            [
              `${copilotApi}/auto`,
              async (init) => {
                selections.push(JSON.parse(init.body).prompt);
                await beforeSelection?.(fixture);
                return Response.json({
                  selected_model: {id: wireModel},
                  session_token: 'fixture-auto-session',
                  expires_at: Math.floor(Date.now() / 1000) + 300,
                });
              },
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
      new LlmRuntime(ctx).registerAdapter(
        [stockProvider],
        stockAdapter(stockProvider),
      );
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
    const agentOptions = {
      provider: fixture ? provider : stockProvider,
      model: agentModel,
    };
    const storage = root
      ? ctx.plugin(persistence, {root, compression: 'none'})
      : undefined;
    await storage?.await();
    try {
      const {agent, dispose} = resume
        ? await ctx.agentLoop.resume(ctx, {
            resumeSessionId: sessionId,
            agentOptions,
          })
        : await ctx.agentLoop.createAgent(ctx, {sessionId, agentOptions});
      try {
        // A resumed session keeps its saved route unless the user picks another.
        if (switchRoute) {
          agent.model.select(agentOptions);
        }
        await check({agent, ctx, requests, executions, selections, fixture});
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

function outputText(value) {
  return typeof value === 'string'
    ? value
    : value.map((part) => part.text ?? '').join('');
}

// The calls and results a request replays, on either wire format.
function wirePairs(request) {
  if (Array.isArray(request.input)) {
    return {
      toolCalls: request.input
        .filter(({type}) => type === 'function_call')
        .map(({call_id, name}) => [call_id, name]),
      outputs: request.input
        .filter(({type}) => type === 'function_call_output')
        .map(({call_id, output}) => [call_id, outputText(output)]),
    };
  }
  return {
    toolCalls: request.messages
      .flatMap((message) => message.tool_calls ?? [])
      .map(({id, function: {name}}) => [id, name]),
    outputs: request.messages
      .filter(({role}) => role === 'tool')
      .map(({tool_call_id, content}) => [tool_call_id, outputText(content)]),
  };
}

/**
 * Each original call is replayed once, with exactly its own result. `ids`
 * pins the call ids: `original`, the bare-stock legacy `fallback`, or
 * `neutral`, where only the pairing is judged.
 */
function assertContinuation(
  request,
  {ids = 'original', preserveReasoning = true} = {},
) {
  const {toolCalls, outputs} = wirePairs(request);
  const byName = new Map(toolCalls.map(([id, name]) => [name, id]));
  assert.equal(toolCalls.length, calls.length, JSON.stringify(toolCalls));
  assert.equal(byName.size, calls.length);
  assert.equal(new Set(toolCalls.map(([id]) => id)).size, calls.length);
  if (ids !== 'neutral') {
    assert.deepEqual(
      calls.map(({name}) => byName.get(name)),
      calls.map(({call_id, id}) =>
        ids === 'fallback' ? `${call_id}_${id}` : call_id,
      ),
    );
  }
  assert.deepEqual(
    outputs.sort(),
    calls.map(({name, output}) => [byName.get(name), output]).sort(),
  );
  // Encrypted reasoning crosses a restart only when the turn replays natively.
  assert.equal(
    JSON.stringify(request).includes(reasoning.encrypted_content),
    preserveReasoning,
  );
  if (Array.isArray(request.input) && preserveReasoning) {
    assert.deepEqual(
      request.input
        .filter(({type}) => type === 'reasoning')
        .map(({id, encrypted_content}) => [id, encrypted_content]),
      [[reasoning.id, reasoning.encrypted_content]],
    );
  }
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

async function completeTurn({root, ...route} = {}) {
  await withLoop(
    [
      () => sse(responseEvents([reasoning, ...toolItems])),
      () => sse(responseEvents([answer])),
    ],
    async ({agent, requests, executions, selections}) => {
      send(agent);
      await agent.whenIdle();
      const events = agent.session.snapshotEvents(0);
      const reason = turnReason(agent);
      assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
      assert.equal(requests.length, 2);
      assert.equal(selections.length, route.agentModel === 'auto' ? 2 : 0);
      assert.deepEqual(executions.sort(), ['alpha', 'beta']);
      assertContinuation(requests[1]);
      assert.equal(
        events.filter((event) => event.type === 'tool/result').length,
        2,
      );
      assertReplayFormat(events, route.implementation ?? 'stock');
    },
    {root, ...route},
  );
}

// The bridge's run-credits reading: every fixture response bills the same amount.
function assertCredits(ctx, session, responses) {
  const {values} = ctx.sessionProjections.snapshot(session, [CREDITS_KEY]);
  assert.deepEqual(values[CREDITS_KEY]?.sessionTotal, {
    kind: 'reported',
    nanoAiu: responses * NANO_AIU_PER_RESPONSE,
  });
}

const unexecuted = 'call_gamma';

// Simulate durable content that no longer matches the saved envelope: it now
// claims a third call that Harness never executed or saved. This edits
// persistence format v4 and both envelope shapes the bridge writes.
async function addUnexecutedCall(root) {
  const file = path.join(root, '_no-cwd', sessionId, 'session.v4.jsonl');
  const lines = (await readFile(file, 'utf8')).split('\n');
  const index = lines.findIndex((line) =>
    line.startsWith('{"type":"assistant/message"'),
  );
  assert.ok(index >= 0, 'the written session has an assistant message');
  const event = JSON.parse(lines[index]);
  const {replayState} = event.data.message.source;
  if (replayState.response.kind === 'pi-ai') {
    // Pi v2: one replay block per durable block, without call ids.
    replayState.blocks.push({type: 'tool-call'});
  } else {
    // Legacy: the whole pi-ai assistant message.
    replayState.response.content.push({
      type: 'toolCall',
      id: `${unexecuted}|fc_gamma`,
      name: 'alpha',
      arguments: {},
    });
  }
  lines[index] = JSON.stringify(event);
  await writeFile(file, lines.join('\n'));
}

// The replayed input, reduced to what replay fidelity is judged by.
function replayedInput(request) {
  return request.input.map(
    ({type, role, id, call_id, name, output, encrypted_content}) => ({
      type,
      role,
      id,
      call_id,
      name,
      output,
      encrypted_content,
    }),
  );
}

const nativeReplay = {ids: 'original', preserveReasoning: true};
const neutralReplay = {ids: 'neutral', preserveReasoning: false};
const legacy = {implementation: 'legacy'};
const candidate = {implementation: 'candidate'};
const auto = {agentModel: 'auto', wireModel: model};
const otherModel = {agentModel: MODEL_IDS[1]};
const chatCompletions = {endpoint: '/chat/completions'};
// Fresh-process resume cases (#31). `stock` is the bare stock adapter; the
// first four document the unprojected baseline, not candidate behavior.
// `sameAsLegacy` also resumes a copy of the session on the legacy route and
// requires the same replayed input.
const restartCases = {
  'stock → stock': {writer: {}, reader: {}, expect: nativeReplay},
  'legacy → legacy': {writer: legacy, reader: legacy, expect: nativeReplay},
  'legacy → stock': {
    writer: legacy,
    reader: {},
    expect: {ids: 'fallback', preserveReasoning: false},
  },
  'stock → legacy': {
    writer: {},
    reader: legacy,
    expect: {ids: 'original', preserveReasoning: false},
  },
  'legacy → candidate, same model': {
    writer: legacy,
    reader: candidate,
    expect: nativeReplay,
    sameAsLegacy: true,
  },
  'candidate → candidate, same model': {
    writer: candidate,
    reader: candidate,
    expect: nativeReplay,
  },
  'legacy → candidate, Auto selects the saved model again': {
    writer: {...legacy, ...auto},
    reader: {...candidate, ...auto},
    expect: nativeReplay,
    sameAsLegacy: true,
  },
  'candidate → candidate, Auto selects the saved model again': {
    writer: {...candidate, ...auto},
    reader: {...candidate, ...auto},
    expect: nativeReplay,
  },
  'legacy → candidate, model switch': {
    writer: legacy,
    reader: {...candidate, ...otherModel},
    expect: neutralReplay,
  },
  'candidate → candidate, model switch': {
    writer: candidate,
    reader: {...candidate, ...otherModel},
    expect: neutralReplay,
  },
  'legacy → candidate, model moved to Chat Completions': {
    writer: legacy,
    reader: {...candidate, ...chatCompletions},
    expect: neutralReplay,
  },
  'candidate → candidate, model moved to Chat Completions': {
    writer: candidate,
    reader: {...candidate, ...chatCompletions},
    expect: neutralReplay,
  },
  'native Copilot provider → candidate': {
    writer: {stockProvider: 'github-copilot'},
    reader: candidate,
    expect: neutralReplay,
  },
  'legacy → candidate, envelope claims an unexecuted call': {
    writer: legacy,
    tamper: addUnexecutedCall,
    reader: candidate,
    expect: neutralReplay,
  },
  'candidate → candidate, envelope claims an unexecuted call': {
    writer: candidate,
    tamper: addUnexecutedCall,
    reader: candidate,
    expect: neutralReplay,
  },
  'candidate → legacy (downgrade)': {
    writer: candidate,
    reader: legacy,
    expect: {ids: 'original', preserveReasoning: false},
  },
};

const isBridge = ({implementation}) =>
  implementation === 'legacy' || implementation === 'candidate';

// The Harness provider and model a session runs on.
const routeOf = (side) => [
  isBridge(side) ? provider : (side.stockProvider ?? provider),
  side.agentModel ?? model,
];

async function resumeTurn(root, {writer, reader, expect, tamper}) {
  const [writerProvider, writerModel] = routeOf(writer);
  const [readerProvider, readerModel] = routeOf(reader);
  const bridgeCredits = isBridge(writer) && isBridge(reader);
  await withLoop(
    [
      reader.endpoint === '/chat/completions'
        ? () => completionEvents(reader.wireModel ?? readerModel)
        : () => sse(responseEvents([answer])),
    ],
    async ({agent, ctx, requests, executions, selections}) => {
      const savedEvents = agent.session.snapshotEvents(0);
      assert.equal(
        savedEvents.filter(({type}) => type === 'tool/result').length,
        2,
      );
      if (bridgeCredits) {
        assertCredits(ctx, agent.session, 2);
      }
      send(agent);
      await agent.whenIdle();
      const reason = turnReason(agent, savedEvents.length);
      assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
      assert.equal(requests.length, 1);
      assert.equal(selections.length, reader.agentModel === 'auto' ? 1 : 0);
      assertContinuation(requests[0], expect);
      if (tamper) {
        assert.ok(!JSON.stringify(requests[0]).includes(unexecuted));
      }
      assert.deepEqual(executions, []);
      if (bridgeCredits) {
        assertCredits(ctx, agent.session, 3);
      }
      if (Array.isArray(requests[0].input)) {
        await writeFile(
          path.join(root, 'replayed-input.json'),
          JSON.stringify(replayedInput(requests[0])),
        );
      }
    },
    {
      root,
      resume: true,
      switchRoute:
        writerProvider !== readerProvider || writerModel !== readerModel,
      ...reader,
    },
  );
}

function runPhase(phase, root, caseName) {
  const child = spawnSync(
    process.execPath,
    [...process.execArgv, __filename, modules, phase, root, caseName],
    {encoding: 'utf8', timeout: 10000},
  );
  assert.ifError(child.error);
  assert.equal(
    child.status,
    0,
    `${phase} ${caseName}:\n${child.stdout}\n${child.stderr}`,
  );
}

const [phase, root, caseName] = process.argv.slice(3);
if (phase) {
  assert.ok(Object.hasOwn(restartCases, caseName), caseName);
  assert.ok(root);
  const restart = restartCases[caseName];
  if (phase === 'write') {
    test(`write a completed turn for ${caseName}`, {timeout: 10000}, () =>
      completeTurn({root, ...restart.writer}),
    );
  } else if (phase === 'resume') {
    test(`resume ${caseName}`, {timeout: 10000}, () =>
      resumeTurn(root, restart),
    );
  } else {
    // Today's bridge resuming the same saved session, for comparison.
    assert.equal(phase, 'resume-legacy');
    test(`resume ${caseName} on the legacy route`, {timeout: 10000}, () =>
      resumeTurn(root, {...restart, reader: {...restart.reader, ...legacy}}),
    );
  }
} else {
  test(
    'stock Responses continues a real Harness turn with two distinct tool results',
    {timeout: 10000},
    () => completeTurn(),
  );
  test(
    'candidate route continues a real Harness turn with two distinct tool results',
    {timeout: 10000},
    () => completeTurn(candidate),
  );
  for (const [caseName, {tamper, sameAsLegacy}] of Object.entries(
    restartCases,
  )) {
    test(
      `${caseName}: reuse durable tool results after fresh-process resume`,
      {timeout: 40000},
      async () => {
        const root = await mkdtemp(
          path.join(os.tmpdir(), 'copilot-stock-responses-'),
        );
        const copy = `${root}-legacy`;
        try {
          runPhase('write', root, caseName);
          await tamper?.(root);
          if (sameAsLegacy) {
            await cp(root, copy, {recursive: true});
            runPhase('resume-legacy', copy, caseName);
          }
          runPhase('resume', root, caseName);
          if (sameAsLegacy) {
            const replayed = async (dir) =>
              JSON.parse(
                await readFile(path.join(dir, 'replayed-input.json'), 'utf8'),
              );
            assert.deepEqual(await replayed(root), await replayed(copy));
          }
        } finally {
          await rm(root, {recursive: true, force: true});
          await rm(copy, {recursive: true, force: true});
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

// Sends a partial tool call, then calls `onStall` each time more is wanted.
function stalledStream(signal, upstream, onStall) {
  let sent = false;
  const stream = new ReadableStream(
    {
      start(controller) {
        signal.addEventListener(
          'abort',
          () => {
            upstream.aborted = true;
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
          onStall(controller);
        }
      },
    },
    {highWaterMark: 0},
  );
  return new Response(stream, {
    headers: {'content-type': 'text/event-stream'},
  });
}

for (const route of phase ? [] : ['stock', 'candidate'])
  test(
    `${route} Responses forwards in-flight cancellation to fetch without retry`,
    {timeout: 10000},
    async () => {
      const waitingForMore = Promise.withResolvers();
      const upstream = {aborted: false};
      await withLoop(
        [(signal) => stalledStream(signal, upstream, waitingForMore.resolve)],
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
          assert.equal(upstream.aborted, true);
          assert.equal(requests.length, 1);
          assert.deepEqual(turnReason(agent), {
            kind: 'aborted',
            reason: {kind: 'user'},
          });
          assertUncommitted(agent, executions);
        },
        {implementation: route},
      );
    },
  );

// Failure injection on the candidate route (#32). Attempts are counted by
// owner: Responses POSTs, Auto selections, and token exchanges, the bridge's
// only refresh mechanism.
const unauthorized = () =>
  Response.json({error: {message: 'Unauthorized'}}, {status: 401});
const exchanges = (fixture) =>
  fixture.requests.filter((url) => url.endsWith('/copilot_internal/v2/token'))
    .length;
const logout = (fixture) => fixture.request('logout', {});

// A logout aborts the attempt through the account signal (#25).
function assertAborted(reason) {
  assert.equal(reason?.kind, 'error', JSON.stringify(reason));
  assert.equal(reason.error.code, 'ABORTED', JSON.stringify(reason));
}

function assertNoCharge(ctx, agent) {
  const {values} = ctx.sessionProjections.snapshot(agent.session, [
    CREDITS_KEY,
  ]);
  assert.ok(!(values[CREDITS_KEY]?.sessionTotal?.nanoAiu > 0));
}

if (!phase) {
  test(
    'candidate refreshes once after a pre-output 401 and completes the turn',
    {timeout: 10000},
    () =>
      withLoop(
        [unauthorized, () => sse(responseEvents([answer]))],
        async ({agent, requests, executions, fixture}) => {
          const before = exchanges(fixture);
          send(agent);
          await agent.whenIdle();
          const reason = turnReason(agent);
          assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
          assert.equal(requests.length, 2);
          assert.equal(exchanges(fixture) - before, 1);
          assert.deepEqual(executions, []);
        },
        candidate,
      ),
  );

  test(
    'candidate ends a second pre-output 401 without another refresh',
    {timeout: 10000},
    () =>
      withLoop(
        [unauthorized, unauthorized],
        async ({agent, ctx, requests, executions, fixture}) => {
          const before = exchanges(fixture);
          send(agent);
          await agent.whenIdle();
          const reason = turnReason(agent);
          assert.equal(reason?.kind, 'error');
          assert.equal(reason.error.code, 'AUTH');
          assert.equal(requests.length, 2);
          assert.equal(exchanges(fixture) - before, 1);
          assertUncommitted(agent, executions);
          assertNoCharge(ctx, agent);
        },
        candidate,
      ),
  );

  test(
    'candidate rejects an EOF after a partial tool call without replay',
    {timeout: 10000},
    () =>
      withLoop(
        [() => sse(partialTool)],
        async ({agent, ctx, requests, executions, fixture}) => {
          const before = exchanges(fixture);
          send(agent);
          await agent.whenIdle();
          assert.equal(turnReason(agent)?.kind, 'error');
          assert.equal(requests.length, 1);
          assert.equal(exchanges(fixture), before);
          assertUncommitted(agent, executions);
          assertNoCharge(ctx, agent);
        },
        candidate,
      ),
  );

  test(
    'candidate Auto sends nothing after a logout before selection',
    {timeout: 10000},
    () =>
      withLoop(
        [],
        async ({agent, ctx, requests, executions, selections, fixture}) => {
          await logout(fixture);
          send(agent);
          await agent.whenIdle();
          assert.equal(turnReason(agent)?.kind, 'error');
          assert.equal(selections.length, 0);
          assert.equal(requests.length, 0);
          assertUncommitted(agent, executions);
          assertNoCharge(ctx, agent);
        },
        {...candidate, ...auto},
      ),
  );

  test(
    'candidate Auto does not send after a logout while selection is answered',
    {timeout: 10000},
    () =>
      withLoop(
        [],
        async ({agent, ctx, requests, executions, selections}) => {
          send(agent);
          await agent.whenIdle();
          assertAborted(turnReason(agent));
          assert.equal(selections.length, 1);
          assert.equal(requests.length, 0);
          assertUncommitted(agent, executions);
          assertNoCharge(ctx, agent);
        },
        {...candidate, ...auto, beforeSelection: logout},
      ),
  );

  test(
    'candidate aborts the stream and publishes no charge on a mid-stream logout',
    {timeout: 10000},
    async () => {
      const upstream = {aborted: false};
      await withLoop(
        [
          (signal, fixture) =>
            stalledStream(signal, upstream, async (controller) => {
              await logout(fixture);
              // A completion with a charge, should the logout not stop the read.
              try {
                controller.enqueue(encode(responseEvents([]).slice(-1)));
                controller.close();
              } catch {
                // The account signal already errored the stream.
              }
            }),
        ],
        async ({agent, ctx, requests, executions, fixture}) => {
          const before = exchanges(fixture);
          send(agent);
          await agent.whenIdle();
          assertAborted(turnReason(agent));
          assert.equal(upstream.aborted, true);
          assert.equal(requests.length, 1);
          assert.equal(exchanges(fixture), before);
          assertUncommitted(agent, executions);
          assertNoCharge(ctx, agent);
        },
        candidate,
      );
    },
  );
}
