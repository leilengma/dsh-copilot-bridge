#!/bin/sh
':' //; exec env ELECTRON_RUN_AS_NODE=1 "${DSH_NODE_EXECUTABLE:?run inside DSH}" --experimental-import-meta-resolve "$0" "$@"
// Throwaway, adapted from leilengma/dsh-llm-protocols@5bb201b/live-definitions.prototype.mjs.
// Does a bridge-owned Auto decision survive refresh without changing the public route?
// Run in the DSH environment: ./auto-binding.prototype.mjs
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const anchor = pathToFileURL(`${process.env.DSH_INSTALL_DIR}/package.json`).href;
const load = id => import(import.meta.resolve(id, anchor));
const { Context } = await load('@deepseek-ai/cordis');
const { LlmRuntime, LlmAdapter } = await load('@deepseek-ai/dsh-llm');
const { PiAiAdapter } = await load('@deepseek-ai/dsh-llm-pi-ai');
const { createProvider, InMemoryCredentialStore, defaultProviderAuthContext } = await load('@earendil-works/pi-ai');
const { openAIResponsesApi } = await load('@earendil-works/pi-ai/api/openai-responses.lazy');
const { anthropicMessagesApi } = await load('@earendil-works/pi-ai/api/anthropic-messages.lazy');

const route = 'copilot-bridge';
const publicConfig = Object.freeze({ provider: route, model: 'auto' });
const generations = [ ['a', 'openai-responses'], ['b', 'anthropic-messages'] ].map(([id, api]) => Object.freeze({
  id, api, model: `fixture-${id}`, origin: `https://${id}.invalid`, key: `fake-key-${id}`,
}));
const [A, B] = generations;
let live = A;
const entered = Promise.withResolvers(), resume = Promise.withResolvers();
const selections = [], inference = [], publicRequests = [];
const transcript = prompt => [{role: 'user', content: [{type: 'text', text: prompt}]}];
const auth = { credentials: new InMemoryCredentialStore(), authContext: defaultProviderAuthContext() };
let fetchCalls = 0;
// No passthrough, including unexpected destinations; leave the guard in place until process exit.
globalThis.fetch = async (input, init) => {
  fetchCalls++;
  const req = new Request(input, init), url = new URL(req.url);
  const account = generations.find(g => g.origin === url.origin);
  assert.ok(account, 'unexpected destination');
  assert.equal(req.method, 'POST');
  const body = await req.json();
  const key = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? req.headers.get('x-api-key');
  assert.equal(key, account.key);
  if (url.pathname === '/auto') {
    const session = `fixture-session-${selections.length + 1}`;
    selections.push({account: account.id, prompt: body.prompt, session});
    return Response.json({ selected_model: {id: account.model}, session_token: session });
  }
  const session = req.headers.get('copilot-session-token');
  inference.push({model: body.model, endpoint: req.url, credential: key, session});
  const selection = selections.find(s => s.session === session);
  assert.equal(selection?.account, account.id);
  assert.equal(body.model, account.model);
  if (selection.prompt === 'fail once') return Response.json({error: {message: 'fixture failure'}}, {status: 503});
  const usage = {input_tokens: 1, output_tokens: 1};
  const events = account === A ? [
    {type: 'response.created', response: {id: 'resp_probe', model: body.model}},
    {type: 'response.output_item.added', output_index: 0, item: {type: 'message', id: 'msg_probe', role: 'assistant', content: []}},
    {type: 'response.content_part.added', output_index: 0, content_index: 0, part: {type: 'output_text', text: '', annotations: []}},
    {type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'ok'},
    {type: 'response.output_item.done', output_index: 0, item: {type: 'message', id: 'msg_probe', role: 'assistant', content: [{type: 'output_text', text: 'ok', annotations: []}]}},
    {type: 'response.completed', response: {id: 'resp_probe', model: body.model, status: 'completed', usage}},
  ] : [
    {type: 'message_start', message: {id: 'msg_probe', model: body.model, content: [], usage}},
    {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}},
    {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: 'ok'}},
    {type: 'content_block_stop', index: 0},
    {type: 'message_delta', delta: {stop_reason: 'end_turn'}, usage}, {type: 'message_stop'},
  ];
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
    {headers: {'content-type': 'text/event-stream'}});
};

// A private delegate for one decision: its resolver closes over this generation,
// NOT the current account. Stock prepareCall freezes profiles, not arbitrary auth state.
function stockFor(account, session) {
  const model = {id: account.model, name: account.model, provider: route, api: account.api,
    baseUrl: account.origin, contextWindow: 32000, maxTokens: 1024, input: ['text'], reasoning: false,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0}};
  const piProvider = createProvider({id: route, name: 'Auto fixture', models: [model],
    auth: {apiKey: {name: 'fixture', resolve: async ({credential}) => ({auth: {apiKey: credential.key}, source: 'fixture'})}},
    api: {'openai-responses': openAIResponsesApi(), 'anthropic-messages': anthropicMessagesApi()}});
  const profiles = new Map([[route, {provider: route, displayName: 'Auto fixture', piProvider,
    modelErrors: new Map(), configuredMaxTokens: new Map(), streamIdleTimeoutMs: 5000,
    requestImagePixelBudget: 4194304, requestImageMaxBytes: 1048576, maxRequestImageBytes: 20971520,
    maxRequestImages: 50, imageOffloadCountQuantum: 10, retryPolicy: {mode: 'normal', maxRetries: 0}}]]);
  return new PiAiAdapter({profiles: () => profiles, auth, resolveApiKey: async (_route, profile) => {
    assert.equal(profile, profiles.get(route));
    if (account === A) { entered.resolve(); await resume.promise; }
    return account.key;
  }, prepareHeaders: (request, headers) => {
    assert.equal(request.baseURL, account.origin);
    assert.equal(request.model, account.model);
    headers.set('Copilot-Session-Token', session);
    return headers;
  }});
}

// Fixture only: /auto is a fixed table, not an algorithm or a production route.
// prepareCall has no transcript; the outer closure captures the account there.
// Only stream(options) can do prompt-aware selection, BEFORE private stock preparation.
class AutoFixture extends LlmAdapter {
  async prepareCall(provider, id) {
    assert.deepEqual({provider, model: id}, publicConfig);
    const account = live;
    return {model: {provider, id, name: 'Auto', inputModalities: ['text']}, async *stream(options) {
      publicRequests.push({provider: options.provider, model: options.model});
      const prompt = options.messages.findLast(m => m.role === 'user').content[0].text;
      const response = await fetch(`${account.origin}/auto`, {method: 'POST',
        headers: {authorization: `Bearer ${account.key}`}, body: JSON.stringify({prompt})});
      const {selected_model: {id: concrete}, session_token: session} = await response.json();
      const delegated = await stockFor(account, session).prepareCall(provider, concrete);
      assert.equal(delegated.model.id, concrete);
      yield* delegated.stream({...options, model: concrete}); // no public redispatch
    }};
  }
}

const ctx = new Context();
try {
  const llm = new LlmRuntime(ctx);
  llm.registerAdapter([route], new AutoFixture());
  const dispatch = async (prepared, prompt) => {
    assert.deepEqual(prepared.config, publicConfig);
    const chunks = await Array.fromAsync(prepared.stream({...prepared.config, messages: transcript(prompt)}));
    assert.equal(chunks.at(-1)?.type, 'finish', JSON.stringify(chunks));
    return chunks.at(-1).reason;
  };
  // No published Auto alias in the pure stock catalog. It cannot magically select one.
  await assert.rejects(async () => stockFor(A, 'unused').prepareCall(route, 'auto'), {code: 'UNKNOWN_MODEL'});
  const first = await llm.prepareCall(publicConfig);
  assert.throws(() => first.stream({...publicConfig, model: A.model, messages: []}), {code: 'INVALID_PREPARED_CALL'});
  const pending = dispatch(first, 'first');
  await Promise.race([entered.promise, pending.then(reason => {throw Error(`A ended before gate: ${JSON.stringify(reason)}`);})]);
  assert.equal(selections.length, 1); assert.equal(inference.length, 0);
  live = B; // new generation; A's concrete stock call is prepared but has not sent anything
  const next = await dispatch(await llm.prepareCall(publicConfig), 'next');
  assert.equal(next.kind, 'stop', JSON.stringify(next));
  assert.equal(inference.length, 1); // only B, while A's credential await is still pending
  resume.resolve();
  const old = await pending;
  assert.equal(old.kind, 'stop', JSON.stringify(old));
  assert.throws(() => first.stream({...publicConfig, messages: []}), {code: 'INVALID_PREPARED_CALL'});
  const failure = await dispatch(await llm.prepareCall(publicConfig), 'fail once');
  assert.equal(failure.kind, 'error');
  assert.deepEqual(publicRequests, Array(3).fill(publicConfig));
  assert.deepEqual(selections.map(s => [s.account, s.prompt]), [['a','first'], ['b','next'], ['b','fail once']]);
  assert.equal(fetchCalls, 6);
  assert.deepEqual(inference, [[B,'/v1/messages?beta=true',2], [A,'/responses',1], [B,'/v1/messages?beta=true',3]].map(([g,path,n]) =>
    ({model: g.model, endpoint: g.origin + path, credential: g.key, session: `fixture-session-${n}`})));
  console.log(JSON.stringify({publicRequests, selections, inference, finishes: [next.kind, old.kind, failure.kind]}, null, 2));
  console.log('PASS: 3 explicit public attempts; 3 fake selection POSTs + 3 inference POSTs (one per attempt, including HTTP 503). No network passthrough. No agent recovery layer mounted.');
} finally {
  resume.resolve(); await ctx.fiber.dispose();
}
