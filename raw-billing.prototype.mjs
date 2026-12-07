#!/bin/sh
':' //; exec env ELECTRON_RUN_AS_NODE=1 "${DSH_NODE_EXECUTABLE:?run inside DSH}" --experimental-import-meta-resolve "$0" "$@"
// Throwaway prototype for leilengma/dsh-llm-protocols#7. Not production code.
// Question: can bridge-owned code observe raw Copilot billing events BEFORE Harness/Pi
// normalization, on exactly one attempt, while the stock PiAiAdapter converts the stream?
// Run in the DSH environment: ./raw-billing.prototype.mjs
//   DSH_NODE_EXECUTABLE=".../DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
//   DSH_INSTALL_DIR=".../DeepSeek Harness.app/Contents/Resources/app.asar/dsh"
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
const { openAICompletionsApi } = await load('@earendil-works/pi-ai/api/openai-completions.lazy');

// ---- Portable logic (the part worth keeping): same rules as src/host/copilot/copilot-billing.ts ----
const isNanoAiu = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const field = (v, k) => (typeof v === 'object' && v !== null && k in v ? v[k] : undefined);
function copilotNanoAiu(api, event) {
  const type = field(event, 'type');
  let usage;
  if (api === 'openai-completions') usage = field(field(event, 'usage'), 'copilot_usage');
  if (api === 'openai-responses' && (type === 'response.completed' || type === 'response.incomplete')) usage = field(event, 'copilot_usage');
  if (api === 'anthropic-messages' && type === 'message_delta') usage = field(event, 'copilot_usage');
  const amount = field(usage, 'total_nano_aiu');
  return isNanoAiu(amount) ? amount : undefined;
}
/** One recorder per attempt. `latest === undefined` means unknown, never zero. */
const newRecorder = attempt => ({ attempt, latest: undefined, seen: [] });
function observe(recorder, api, event) {
  const value = copilotNanoAiu(api, event);
  recorder.seen.push(value ?? null);
  if (value !== undefined) recorder.latest = value; // latest valid cumulative value wins
}

// ---- The seam: a bridge-built pi-ai provider whose API wrapper adds onProviderStreamEvent ----
// Public: CreateProviderOptions.api accepts any ProviderStreams; profiles().piProvider is bridge-owned.
// The callback receives (event, model) only — no request identity — so the closure must be per attempt.
function metered(api, recorder) {
  const wrap = options => ({ ...options, async onProviderStreamEvent(event, model) {
    observe(recorder, model.api, event);
    await options?.onProviderStreamEvent?.(event, model);
  } });
  return { stream: (m, c, o) => api.stream(m, c, wrap(o)), streamSimple: (m, c, o) => api.streamSimple(m, c, wrap(o)) };
}

const route = 'copilot-bridge';
const origin = 'https://copilot.invalid';
const fixtures = {
  'resp-missing': 'openai-responses', 'resp-zero': 'openai-responses', 'resp-a': 'openai-responses',
  'resp-b': 'openai-responses', 'resp-cut': 'openai-responses', 'msgs-cumulative': 'anthropic-messages',
  'chat-cumulative': 'openai-completions',
};
const auth = { credentials: new InMemoryCredentialStore(), authContext: defaultProviderAuthContext() };
const gate = { entered: Promise.withResolvers(), resume: Promise.withResolvers() };
const replayDegrades = [];

/** A private stock adapter for ONE attempt. Stock streamSimple runs once per stream, maxRetries 0. */
function stockAttempt(recorder, { pauseBeforeSend = false } = {}) {
  const models = Object.entries(fixtures).map(([id, api]) => ({ id, name: id, provider: route, api, baseUrl: origin,
    contextWindow: 32000, maxTokens: 1024, input: ['text'], reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }));
  const piProvider = createProvider({ id: route, name: 'Billing fixture', models,
    auth: { apiKey: { name: 'fixture', resolve: async ({ credential }) => ({ auth: { apiKey: credential.key }, source: 'fixture' }) } },
    api: {
      'openai-responses': metered(openAIResponsesApi(), recorder),
      'anthropic-messages': metered(anthropicMessagesApi(), recorder),
      'openai-completions': metered(openAICompletionsApi(), recorder),
    } });
  const profiles = new Map([[route, { provider: route, displayName: 'Billing fixture', piProvider,
    modelErrors: new Map(), configuredMaxTokens: new Map(), streamIdleTimeoutMs: 5000,
    requestImagePixelBudget: 4194304, requestImageMaxBytes: 1048576, maxRequestImageBytes: 20971520,
    maxRequestImages: 50, imageOffloadCountQuantum: 10, retryPolicy: { mode: 'normal', maxRetries: 0 } }]]);
  return new PiAiAdapter({ profiles: () => profiles, auth,
    onReplayDegrade: detail => replayDegrades.push(detail),
    resolveApiKey: async () => {
      if (pauseBeforeSend) { gate.entered.resolve(); await gate.resume.promise; }
      return 'fake-key';
    } });
}

// ---- Fake upstream: scripted SSE per model; no passthrough ----
const posts = [];
const sse = events => new Response(events.map(e => e === '[DONE]' ? 'data: [DONE]\n\n'
  : `event: ${e.type ?? 'chunk'}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const tokens = { input_tokens: 7, output_tokens: 3 }; // normalized tokens: present, but NOT billing
function responses(model, copilotUsage, { cut = false } = {}) {
  const head = [
    { type: 'response.created', response: { id: `resp_${model}`, model } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg', role: 'assistant', content: [] } },
    { type: 'response.content_part.added', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'ok' },
  ];
  if (cut) return head; // body ends mid-response: no terminal event
  return [...head,
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] } },
    { type: 'response.completed', response: { id: `resp_${model}`, model, status: 'completed', usage: tokens },
      ...(copilotUsage === undefined ? {} : { copilot_usage: copilotUsage }) }];
}
const scripts = {
  'resp-missing': m => responses(m, undefined),
  'resp-zero': m => responses(m, { total_nano_aiu: 0 }),
  'resp-a': m => responses(m, { total_nano_aiu: 111 }),
  'resp-b': m => responses(m, { total_nano_aiu: 222 }),
  'resp-cut': m => responses(m, undefined, { cut: true }),
  'msgs-cumulative': m => [
    { type: 'message_start', message: { id: 'msg', model: m, content: [], usage: tokens } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: {}, usage: tokens, copilot_usage: { total_nano_aiu: 500 } },
    { type: 'message_delta', delta: {}, usage: tokens, copilot_usage: { total_nano_aiu: 900 } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: tokens, copilot_usage: { total_nano_aiu: -1 } },
    { type: 'message_stop' }],
  'chat-cumulative': m => [
    { id: 'c', object: 'chat.completion.chunk', model: m, choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' } }] },
    { id: 'c', object: 'chat.completion.chunk', model: m, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { id: 'c', object: 'chat.completion.chunk', model: m, choices: [], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, copilot_usage: { total_nano_aiu: 30 } } },
    { id: 'c', object: 'chat.completion.chunk', model: m, choices: [], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, copilot_usage: { total_nano_aiu: 70 } } },
    { id: 'c', object: 'chat.completion.chunk', model: m, choices: [], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, copilot_usage: { total_nano_aiu: '80' } } },
    '[DONE]'],
};
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init), url = new URL(req.url);
  assert.equal(url.origin, origin, 'unexpected destination');
  const body = await req.json();
  posts.push({ model: body.model, path: url.pathname, messages: body.input ?? body.messages });
  return sse(scripts[body.model](body.model));
};

// ---- Bridge-owned public adapter: one recorder per stream, value attached to the stock finish chunk ----
const reports = [];
let attempts = 0;
class BillingFixture extends LlmAdapter {
  constructor(options = {}) { super(); this.options = options; }
  async prepareCall(provider, id) {
    const recorder = newRecorder(++attempts);
    const delegated = await stockAttempt(recorder, this.options.next?.() ?? {}).prepareCall(provider, id);
    return { model: delegated.model, async *stream(options) {
      try {
        for await (const chunk of delegated.stream(options)) {
          if (chunk.type === 'finish' && chunk.replayState !== undefined && recorder.latest !== undefined) {
            // Only how the bridge COULD carry it; the durable shape belongs to the legacy-replay ticket.
            yield { ...chunk, replayState: { ...chunk.replayState,
              response: { ...chunk.replayState.response, copilotNanoAiu: recorder.latest } } };
          } else yield chunk;
        }
      } finally {
        reports.push({ attempt: recorder.attempt, model: id, nanoAiu: recorder.latest ?? 'unknown', seen: recorder.seen });
      }
    } };
  }
}

const ctx = new Context();
const plan = [];
try {
  const llm = new LlmRuntime(ctx);
  llm.registerAdapter([route], new BillingFixture({ next: () => plan.shift() }));
  const run = async (model, messages = [{ role: 'user', content: [{ type: 'text', text: model }] }]) => {
    const prepared = await llm.prepareCall({ provider: route, model });
    return Array.fromAsync(prepared.stream({ ...prepared.config, messages }));
  };
  const finishOf = chunks => chunks.find(c => c.type === 'finish');
  const usageOf = chunks => chunks.find(c => c.type === 'usage')?.usage;

  // 1. Missing billing stays unknown even though normalized token usage exists.
  const missing = await run('resp-missing');
  assert.equal(finishOf(missing).reason.kind, 'stop');
  assert.equal(usageOf(missing).inputTokens, 7);
  assert.equal(finishOf(missing).replayState.response.copilotNanoAiu, undefined);
  // 2. Zero is a known value, not "missing".
  const zero = await run('resp-zero');
  assert.equal(finishOf(zero).replayState.response.copilotNanoAiu, 0);
  // 3. Successive cumulative values: latest valid wins; invalid later value is ignored.
  assert.equal(finishOf(await run('msgs-cumulative')).replayState.response.copilotNanoAiu, 900);
  assert.equal(finishOf(await run('chat-cumulative')).replayState.response.copilotNanoAiu, 70);
  // 4. Exactly one attempt: A is prepared and paused before send while B completes; no cross-talk.
  plan.push({ pauseBeforeSend: true });
  const a = run('resp-a');
  await gate.entered.promise;
  const b = await run('resp-b');
  gate.resume.resolve();
  assert.equal(finishOf(b).replayState.response.copilotNanoAiu, 222);
  assert.equal(finishOf(await a).replayState.response.copilotNanoAiu, 111);
  // 5. Disconnect before the terminal event: no value, so unknown (the bridge would say "partial/unavailable").
  const cut = await run('resp-cut').catch(error => error);
  console.log('cut ->', cut instanceof Error ? `${cut.code}: ${cut.message}` : JSON.stringify(finishOf(cut)?.reason));
  // 6. Stock replay tolerates the extra field on the next turn (no degrade to neutral content).
  const answer = { role: 'assistant', content: [{ type: 'text', text: 'ok' }],
    source: { kind: 'model', provider: route, model: 'resp-zero', replayState: finishOf(zero).replayState } };
  await run('resp-missing', [{ role: 'user', content: [{ type: 'text', text: 'q' }] }, answer,
    { role: 'user', content: [{ type: 'text', text: 'again' }] }]);
  assert.deepEqual(replayDegrades, []);

  const byAttempt = reports.toSorted((x, y) => x.attempt - y.attempt);
  for (const r of byAttempt) console.log(JSON.stringify(r));
  assert.deepEqual(byAttempt.map(r => [r.model, r.nanoAiu]), [
    ['resp-missing', 'unknown'], ['resp-zero', 0], ['msgs-cumulative', 900], ['chat-cumulative', 70],
    ['resp-a', 111], ['resp-b', 222], ['resp-cut', 'unknown'], ['resp-missing', 'unknown']]);
  assert.equal(posts.length, attempts, 'one inference POST per attempt (no hidden SDK retry)');
  console.log(`PASS: ${attempts} attempts, ${posts.length} POSTs. Raw billing observed before normalization via a bridge-built`
    + ' piProvider API wrapper (onProviderStreamEvent); per-attempt recorder; stock conversion unchanged.');
} finally {
  gate.resume.resolve(); await ctx.fiber.dispose();
}
