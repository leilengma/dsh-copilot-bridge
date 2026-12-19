// Live Copilot two-tool continuation on the candidate route (issue #33).
// This is the one check that contacts GitHub Copilot: it needs a Copilot
// account, sends real requests and may consume premium requests. It refuses to
// run unless COPILOT_BRIDGE_LIVE=1, so it can never pass by being skipped.
//
// npm run build
// APP='/Applications/DeepSeek Harness.app/Contents'
// COPILOT_BRIDGE_LIVE=1 COPILOT_BRIDGE_LIVE_MODEL='<model id or picker name>' \
//   [COPILOT_BRIDGE_LIVE_ENTERPRISE_URL=<GitHub Enterprise host>] \
//   ELECTRON_RUN_AS_NODE=1 "$APP/MacOS/DeepSeek Harness" --conditions=import \
//   scripts/test-live-two-tool.cjs "$APP/Resources/app.asar/dsh/node_modules"
//
// Sign-in uses the bridge's own device-flow route; the GitHub token lives only
// in an in-memory credential store and is never printed or written. The
// desktop profile is not read. The printed summary omits every credential and
// the encrypted reasoning itself.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {inspect} = require('node:util');
const path = require('node:path');

const modules = process.argv[2];
assert.ok(modules, 'pass the installed Harness node_modules directory');
assert.equal(
  process.env.COPILOT_BRIDGE_LIVE,
  '1',
  'set COPILOT_BRIDGE_LIVE=1 to contact GitHub Copilot with a real account',
);
// Load Harness the way the installed fixture does, so cordis has one identity.
const dsh = (name) =>
  require(path.join(modules, '@deepseek-ai', name, 'lib/index.js'));
const {Context} = dsh('cordis');
const {Loader} = dsh('cordis-plugin-loader');
const {LlmRuntime, createUserMessage} = dsh('dsh-llm');
const {AgentLoop} = dsh('dsh-agent-loop');
const {AgentRegistry} = dsh('dsh-agent');
const {SessionStore} = dsh('dsh-session');
const {SessionProjectionRegistry} = dsh('dsh-session-projection');
const {SystemPrompt} = dsh('dsh-system-prompt');
const {ToolsService} = dsh('dsh-tools');
const nativeExecutor = dsh('dsh-tool-executor-native');
const bridge = require('../lib/index.js');

const PROVIDER = 'copilot-bridge';
const RECORD_KEY = 'copilot-bridge/github';
const CREDITS_KEY = 'copilotBridgeRunCredits';
const wanted = process.env.COPILOT_BRIDGE_LIVE_MODEL?.trim();
assert.ok(wanted, 'set COPILOT_BRIDGE_LIVE_MODEL to a model id or picker name');
const enterpriseUrl = process.env.COPILOT_BRIDGE_LIVE_ENTERPRISE_URL?.trim();
// Resolved against the signed-in account's catalog.
let model;
const settle = () => new Promise((resolve) => setImmediate(resolve));
// Distinct, unguessable outputs: the model cannot produce them without the tools.
const tools = ['alpha', 'beta'].map((name) => ({
  name,
  output: `${name}-${randomBytes(4).toString('hex')}`,
}));

// Every credential the process sees; printed text is scrubbed of all of them.
const secrets = new Set();
function redact(text) {
  let result = text;
  for (const secret of secrets) {
    result = result.replaceAll(secret, '<redacted>');
  }
  return result;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The function calls a Responses stream issued, read from a copy of its SSE body. */
async function issuedCalls(response) {
  const text = await response.text().catch(() => '');
  return text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => parseJson(line.slice(5).trim()))
    .filter(
      (event) =>
        event?.type === 'response.output_item.done' &&
        event.item?.type === 'function_call',
    )
    .map(({item: {call_id, name}}) => ({call_id, name}));
}

/**
 * Records each Responses POST body and the calls its answer issued. Headers
 * are never recorded; their bearer values only feed the redaction set.
 */
function recordResponses() {
  const original = globalThis.fetch;
  const bodies = [];
  const issued = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input.url ?? input.href);
    const bearer = new Headers(init?.headers).get('authorization');
    if (bearer) {
      secrets.add(bearer.replace(/^\S+\s+/, ''));
    }
    const body =
      /\/responses(?:\?|$)/.test(url) && typeof init?.body === 'string'
        ? parseJson(init.body)
        : undefined;
    const response = await original(input, init);
    if (body !== undefined) {
      bodies.push(body);
      issued.push(issuedCalls(response.clone()));
    }
    return response;
  };
  return {
    bodies,
    issued: async () => (await Promise.all(issued)).flat(),
    restore: () => (globalThis.fetch = original),
  };
}

async function mountBridge(ctx) {
  const loader = new Loader(ctx);
  const runtime = new LlmRuntime(ctx);
  const records = new Map();
  ctx.provide('credentials', {
    async readRecord(key) {
      assert.equal(key, RECORD_KEY, 'only the bridge credential may be read');
      return records.get(key);
    },
    async modifyRecord(key, update) {
      assert.equal(key, RECORD_KEY);
      const next = await update(records.get(key));
      if (typeof next?.payload?.token === 'string') {
        secrets.add(next.payload.token);
      }
      if (next !== undefined) {
        records.set(key, next);
        ctx.emit('credentials/record-updated', key);
      }
      return records.get(key);
    },
    async deleteRecord(key) {
      assert.equal(key, RECORD_KEY);
      records.delete(key);
      ctx.emit('credentials/record-updated', key);
    },
  });
  const routes = new Map();
  ctx.provide('connection', {
    fetch: {
      register(route) {
        routes.set(route.path, route);
        return async () => routes.delete(route.path);
      },
    },
  });
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({provider: PROVIDER, model}),
  });
  ctx.provide('settings', {
    configure: () => () => {},
    async update() {},
    async mutate() {},
  });
  // The Loader finishes its own setup on the next turn of the event loop.
  await settle();
  loader.builtins.bridge = bridge;
  await loader.create({
    name: 'cordis:bridge',
    config: {
      experimentalStockAdapter: true,
      // A GitHub Enterprise account signs in through its own host.
      ...(enterpriseUrl ? {enterpriseUrl} : {}),
    },
  });
  await loader.await();
  await settle();
  const request = async (action, body) => {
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
    const envelope = await response.json();
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    return envelope.value;
  };
  return {request, runtime};
}

async function signIn(request) {
  let status = await request('login', {});
  if (!status.authenticated) {
    console.log(
      `Open ${status.verificationUri} and enter ${status.userCode} to sign in to ${status.githubHost}.`,
    );
  }
  while (!status.authenticated) {
    assert.equal(status.state, 'pending', `sign-in ended as ${status.state}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    status = await request('status');
  }
}

// The calls and results a Responses request replays.
function wirePairs(body) {
  const items = Array.isArray(body.input) ? body.input : [];
  const text = (output) =>
    typeof output === 'string'
      ? output
      : output.map((part) => part.text ?? '').join('');
  return {
    calls: items
      .filter(({type}) => type === 'function_call')
      .map(({call_id, name}) => ({call_id, name})),
    outputs: items
      .filter(({type}) => type === 'function_call_output')
      .map(({call_id, output}) => ({call_id, output: text(output)})),
  };
}

function summarize(body) {
  const items = Array.isArray(body.input) ? body.input : [];
  return {
    model: body.model,
    inputItemTypes: items.map((item) => item.type ?? item.role),
    ...wirePairs(body),
    encryptedReasoningItems: items.filter(
      ({type, encrypted_content}) => type === 'reasoning' && encrypted_content,
    ).length,
  };
}

async function main() {
  const ctx = new Context();
  const recorder = recordResponses();
  try {
    const {request, runtime} = await mountBridge(ctx);
    await signIn(request);
    // Discovery after sign-in is asynchronous; finish it before reading the picker.
    const discovered = await request('models/refresh', {});
    const listed = await runtime.listModels(PROVIDER);
    const match = (value) => value?.toLowerCase() === wanted.toLowerCase();
    model = listed.find(({id, name}) => match(id) || match(name))?.id;
    // On a miss, resolving the catalog row surfaces the adapter's own error.
    const row = discovered.models.find(
      ({id, name}) => match(id) || match(name),
    );
    const resolution =
      model || !row
        ? ''
        : await runtime.resolveModel(PROVIDER, row.id).then(
            () => '; resolveModel succeeded',
            (error) => `; resolveModel failed: ${error.message}`,
          );
    assert.ok(
      model,
      `${wanted} is not in this account's catalog: ` +
        listed.map(({id, name}) => `${id} (${name})`).join(', ') +
        ` [bridge catalog: ${discovered.state}` +
        `${discovered.error ? `, error: ${discovered.error}` : ''}; rows: ` +
        discovered.models
          .map(
            ({id, name, protocol, disabledReason}) =>
              `${id} (${name}) ${protocol ?? '-'} ${disabledReason ?? 'enabled'}`,
          )
          .join('; ') +
        ']' +
        resolution,
    );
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
    const executions = [];
    for (const {name, output} of tools) {
      ctx.tools.register({
        name,
        description: `Return the ${name} value. Takes no arguments.`,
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
    const {agent, dispose} = await ctx.agentLoop.createAgent(ctx, {
      sessionId: 'live-two-tool',
      agentOptions: {provider: PROVIDER, model},
    });
    try {
      agent.followup(
        createUserMessage({
          source: {kind: 'user'},
          content: [
            {
              type: 'text',
              text:
                'Call the alpha tool and the beta tool, each exactly once ' +
                '(in parallel if you can). Then reply with both values verbatim.',
            },
          ],
        }),
      );
      await agent.whenIdle();
      const events = agent.session.snapshotEvents(0);
      const reason = events.findLast(({type}) => type === 'turn/end')?.data
        .reason;
      const assistants = events
        .filter(({type}) => type === 'assistant/message')
        .map(({data}) => data.message);
      const finalText = assistants
        .at(-1)
        ?.content.filter(({type}) => type === 'text')
        .map(({text}) => text)
        .join('');
      const {values} = ctx.sessionProjections.snapshot(agent.session, [
        CREDITS_KEY,
      ]);
      const summary = {
        provider: PROVIDER,
        route: 'candidate (experimentalStockAdapter: true)',
        model,
        turnEnd: reason,
        toolExecutions: executions,
        toolOutputs: Object.fromEntries(
          tools.map(({name, output}) => [name, output]),
        ),
        replayFormats: assistants.map(
          (message) => message.source.replayState?.response?.kind ?? null,
        ),
        responsesRequests: recorder.bodies.map(summarize),
        finalText,
        credits: values[CREDITS_KEY]?.sessionTotal ?? null,
      };
      console.log(redact(JSON.stringify(summary, null, 2)));

      assert.equal(reason?.kind, 'completed', JSON.stringify(reason));
      assert.deepEqual(executions.sort(), ['alpha', 'beta']);
      // One POST per saved assistant message: no hidden resend.
      assert.ok(recorder.bodies.length >= 2, 'a continuation request was sent');
      assert.equal(recorder.bodies.length, assistants.length);
      for (const message of assistants) {
        assert.equal(message.source.replayState?.response?.kind, 'pi-ai');
      }
      // The continuation replays each call Copilot issued, with its own output.
      const {calls, outputs} = wirePairs(recorder.bodies.at(-1));
      assert.deepEqual(
        calls.map(({call_id, name}) => [call_id, name]).sort(),
        (await recorder.issued())
          .map(({call_id, name}) => [call_id, name])
          .sort(),
      );
      assert.equal(calls.length, tools.length, JSON.stringify(calls));
      assert.equal(
        new Set(calls.map(({call_id}) => call_id)).size,
        calls.length,
      );
      assert.deepEqual(
        outputs.map(({call_id, output}) => [call_id, output]).sort(),
        calls
          .map(({call_id, name}) => [
            call_id,
            tools.find((tool) => tool.name === name).output,
          ])
          .sort(),
      );
      for (const {output} of tools) {
        assert.ok(finalText?.includes(output), `final answer omits ${output}`);
      }
      console.log(
        'PASS: live Copilot two-tool continuation on the candidate route',
      );
    } finally {
      await dispose();
    }
  } finally {
    recorder.restore();
    await ctx.fiber.dispose();
  }
}

main().catch((error) => {
  console.error(redact(inspect(error, {depth: 5})));
  process.exitCode = 1;
});
