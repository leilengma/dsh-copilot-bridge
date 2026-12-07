#!/bin/sh
':' //; exec env ELECTRON_RUN_AS_NODE=1 "${DSH_NODE_EXECUTABLE:?run inside DSH}" --experimental-import-meta-resolve "$0" "$@"
// Throwaway prototype for leilengma/dsh-llm-protocols#8. Not production code.
// Question: given a legacy bridge replay envelope ({response: <pi-ai AssistantMessage>}) and durable
// Harness tool blocks, what passes the stock PiAiAdapter unchanged, what needs a bridge-owned
// compatibility step, and what must fall back to neutral content? Compares the OUTGOING Responses
// continuation for matching and mismatched provider/API/model metadata. Fake upstream only.
// Run in the DSH environment: ./legacy-replay.prototype.mjs [--json out.json]
//   DSH_NODE_EXECUTABLE=".../DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
//   DSH_INSTALL_DIR=".../DeepSeek Harness.app/Contents/Resources/app.asar/dsh"
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const anchor = pathToFileURL(`${process.env.DSH_INSTALL_DIR}/package.json`).href;
const load = id => import(import.meta.resolve(id, anchor));
const { BlockAssembler } = await load('@deepseek-ai/dsh-llm');
const { PiAiAdapter } = await load('@deepseek-ai/dsh-llm-pi-ai');
const { createProvider, InMemoryCredentialStore, defaultProviderAuthContext } = await load('@earendil-works/pi-ai');
const { openAIResponsesApi } = await load('@earendil-works/pi-ai/api/openai-responses.lazy');
// The bridge's current Responses transport (src/host/harness/llmAdapter/protocol-transports.ts).
const { streamSimple: bridgeResponses } = await load('@earendil-works/pi-ai/api/openai-responses');

// ---- Portable logic (the part worth keeping) -------------------------------------------------
// A bridge-private projection applied to GenerateOptions.messages before delegating to the private
// stock adapter. It never writes the session; durable content stays the source of truth.
const STOP_REASONS = new Set(['stop', 'length', 'toolUse', 'error', 'aborted']);
const HARNESS_TYPE = { thinking: 'reasoning', text: 'text', toolCall: 'tool-call' };
const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (key, v) => (typeof v === 'string' ? { [key]: v } : {});

/** The legacy bridge envelope stores the whole pi-ai assistant message, without a `kind`. */
function legacyResponse(state) {
  const response = isObject(state) ? state.response : undefined;
  return isObject(response) && response.kind === undefined && response.role === 'assistant' ? response : undefined;
}

/** Concrete model recorded by either envelope shape; used only to resolve a public `auto` source. */
function recordedModel(state) {
  const model = isObject(state) && isObject(state.response) ? state.response.model : undefined;
  return typeof model === 'string' && model.length > 0 && model !== 'auto' ? model : undefined;
}

/**
 * Re-express one legacy envelope as the stock v2 envelope, or explain why it cannot be.
 * @returns {{state: object} | {neutral: string}}
 */
export function upgradeLegacy(response, content, provider, model) {
  if (response.provider !== 'github-copilot') return { neutral: `legacy provider ${response.provider}` };
  if (typeof response.api !== 'string' || !Array.isArray(response.content) || !STOP_REASONS.has(response.stopReason)) {
    return { neutral: 'malformed legacy envelope' };
  }
  if (response.model !== model) return { neutral: `legacy model ${response.model} is not source model ${model}` };
  if (response.content.length !== content.length) {
    return { neutral: `legacy has ${response.content.length} blocks, durable content has ${content.length}` };
  }
  const blocks = [];
  for (const [index, legacy] of response.content.entries()) {
    const durable = content[index];
    if (HARNESS_TYPE[legacy?.type] !== durable.type) return { neutral: `block ${index} type differs` };
    if (durable.type === 'tool-call' && (legacy.id !== durable.id || legacy.name !== durable.name)) {
      return { neutral: `block ${index} tool call differs` };
    }
    if (durable.type === 'text' && legacy.text !== durable.text) return { neutral: `block ${index} text differs` };
    blocks.push(durable.type === 'text' ? { type: 'text', ...str('textSignature', legacy.textSignature) }
      : durable.type === 'reasoning' ? { type: 'reasoning', ...str('thinkingSignature', legacy.thinkingSignature),
        ...(typeof legacy.redacted === 'boolean' ? { redacted: legacy.redacted } : {}) }
      : { type: 'tool-call', ...str('thoughtSignature', legacy.thoughtSignature), ...str('namespace', legacy.namespace) });
  }
  return { state: { response: { kind: 'pi-ai', version: 2, api: response.api, provider, model,
    ...str('responseModel', response.responseModel), ...str('responseId', response.responseId),
    ...str('providerThinkingLevel', response.providerThinkingLevel), stopReason: response.stopReason }, blocks } };
}

/**
 * Project durable history for the private stock adapter. Returns the messages plus one note per
 * bridge-owned assistant message (what the projection did and why).
 */
export function projectHistory(messages, route) {
  const notes = [];
  const projected = messages.map(message => {
    if (message.role !== 'assistant' || message.source.provider !== route) return message;
    const { provider, model: publicModel, replayState } = message.source;
    const model = publicModel === 'auto' ? recordedModel(replayState) ?? publicModel : publicModel;
    let state = replayState;
    let note = model === publicModel ? 'unchanged' : `auto → ${model}`;
    const legacy = legacyResponse(replayState);
    if (legacy !== undefined) {
      const upgraded = upgradeLegacy(legacy, message.content, provider, model);
      state = upgraded.state;
      note += upgraded.state ? '; legacy → v2' : `; neutral (${upgraded.neutral})`;
    }
    notes.push(note);
    return { ...message, source: { kind: 'model', provider, model, ...(state === undefined ? {} : { replayState: state }) } };
  });
  return { messages: projected, notes };
}

/**
 * The bridge's CURRENT rule, copied from src/host/harness/llmAdapter/transcript.ts (`replayed()` and
 * its neutral fallback) at release/v1.2.0, for comparison only.
 */
function todayAssistant(message, model) {
  const replay = message.source?.replayState?.response;
  if (isObject(replay) && replay.role === 'assistant' && replay.provider === 'github-copilot'
    && replay.api === model.api && replay.model === model.id && Array.isArray(replay.content)) return replay;
  const content = message.content.flatMap(b => b.type === 'text' ? [{ type: 'text', text: b.text }]
    : b.type === 'tool-call' ? [{ type: 'toolCall', id: b.id, name: b.name, arguments: JSON.parse(b.arguments) }] : []);
  return { role: 'assistant', content, api: model.api, provider: 'github-copilot', model: model.id, usage: emptyUsage(),
    stopReason: content.some(b => b.type === 'toolCall') ? 'toolUse' : 'stop', timestamp: 0 };
}

// ---- Fixture -----------------------------------------------------------------------------------
const route = 'copilot-bridge';
const origin = 'https://copilot.invalid';
const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const piModel = (provider, id) => ({ id, name: id, provider, api: 'openai-responses', baseUrl: origin,
  contextWindow: 128000, maxTokens: 4096, input: ['text'], reasoning: true,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
const tools = [
  { name: 'list_files', description: 'List files', parameters: { type: 'object', properties: {} } },
  { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
];
const OUTPUTS = { list_files: 'a.txt\nconfig.json', read_file: '{"mode":"fast"}' };

const requests = [];
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  assert.equal(new URL(req.url).origin, origin, 'unexpected destination');
  const body = await req.json();
  requests.push(body);
  const continuation = body.input.some(item => item.type === 'function_call_output' || item.type === 'message');
  const done = item => ({ type: 'response.output_item.done', output_index: item.index, item: item.item });
  const items = continuation ? [
    { index: 0, item: { type: 'message', id: 'msg_done', role: 'assistant', status: 'completed', phase: 'final_answer',
      content: [{ type: 'output_text', text: 'Mode is fast.', annotations: [] }] } },
  ] : [
    { index: 0, item: { type: 'reasoning', id: 'rs_turn1', summary: [], encrypted_content: 'ENCRYPTED-REASONING-turn1' } },
    { index: 1, item: { type: 'message', id: 'msg_turn1', role: 'assistant', status: 'completed', phase: 'commentary',
      content: [{ type: 'output_text', text: 'Let me look.', annotations: [] }] } },
    { index: 2, item: { type: 'function_call', id: 'fc_list', call_id: 'call_list', name: 'list_files', arguments: '{}' } },
    { index: 3, item: { type: 'function_call', id: 'fc_read', call_id: 'call_read', name: 'read_file',
      arguments: '{"path":"config.json"}' } },
  ];
  const events = [
    { type: 'response.created', response: { id: `resp_${requests.length}`, model: body.model } },
    ...items.flatMap(i => [{ type: 'response.output_item.added', output_index: i.index, item: { ...i.item, ...(i.item.type === 'message' ? { content: [] } : {}) } }, done(i)]),
    { type: 'response.completed', response: { id: `resp_${requests.length}`, model: body.model, status: 'completed',
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } },
  ];
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } });
};

const degrades = [];
const piProvider = createProvider({ id: route, name: 'Copilot fixture', models: [piModel(route, 'gpt-a'), piModel(route, 'gpt-b')],
  auth: { apiKey: { name: 'fixture', resolve: async ({ credential }) => ({ auth: { apiKey: credential.key }, source: 'fixture' }) } },
  api: { 'openai-responses': openAIResponsesApi() } });
const profiles = new Map([[route, { provider: route, displayName: 'Copilot fixture', piProvider,
  modelErrors: new Map(), configuredMaxTokens: new Map(), streamIdleTimeoutMs: 5000,
  requestImagePixelBudget: 4194304, requestImageMaxBytes: 1048576, maxRequestImageBytes: 20971520,
  maxRequestImages: 50, imageOffloadCountQuantum: 10, retryPolicy: { mode: 'normal', maxRetries: 0 } }]]);
const stock = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => 'fake-key',
  auth: { credentials: new InMemoryCredentialStore(), authContext: defaultProviderAuthContext() },
  onReplayDegrade: ({ reason }) => degrades.push(reason) });

const user = { role: 'user', content: [{ type: 'text', text: 'What mode is configured?' }], source: { kind: 'user' } };
const toolResult = (block) => ({ role: 'tool', toolCallId: block.id, content: [{ type: 'text', text: OUTPUTS[block.name] }],
  isError: false, source: { kind: 'tool', callId: block.id } });

async function stockTurn(model, messages) {
  const call = await stock.prepareCall(route, model);
  const assembler = new BlockAssembler();
  for await (const chunk of call.stream({ provider: route, model, messages, tools })) assembler.push(chunk);
  assert.equal(assembler.finish.kind === 'error', false, JSON.stringify(assembler.finish));
  return assembler;
}

async function todayTurn(model, messages) {
  const target = piModel('github-copilot', model);
  const names = new Map();
  const context = { systemPrompt: '', tools, messages: messages.map(message => {
    if (message.role === 'user') return { role: 'user', content: [{ type: 'text', text: message.content[0].text }], timestamp: 0 };
    if (message.role === 'assistant') {
      for (const b of message.content) if (b.type === 'tool-call') names.set(b.id, b.name);
      return todayAssistant(message, target);
    }
    return { role: 'toolResult', toolCallId: message.toolCallId, toolName: names.get(message.toolCallId) ?? '',
      content: [{ type: 'text', text: message.content[0].text }], isError: false, timestamp: 0 };
  }) };
  let final;
  for await (const event of bridgeResponses(target, context, { apiKey: 'fake-key' })) if (event.type === 'done') final = event.message;
  assert.ok(final, 'legacy transport did not finish');
  return final;
}

// Turn 1, recorded twice from the same scripted upstream: once by the bridge today (legacy envelope),
// once by the stock adapter (v2 envelope). Durable content is what Harness stores either way.
const legacyMessage = await todayTurn('gpt-a', [user]);
const legacyContent = legacyMessage.content.map(b => b.type === 'thinking' ? { type: 'reasoning', text: b.thinking }
  : b.type === 'text' ? { type: 'text', text: b.text }
  : { type: 'tool-call', id: b.id, name: b.name, arguments: JSON.stringify(b.arguments) });
const legacyEnvelope = { response: { ...legacyMessage, copilotNanoAiu: 1234 } }; // src/host/harness/llmAdapter/replay.ts
const candidate = await stockTurn('gpt-a', [user]);
assert.deepEqual(candidate.blocks(), legacyContent, 'both routes store the same durable content');

const assistant = (sourceModel, content, replayState) => ({ role: 'assistant', content,
  source: { kind: 'model', provider: route, model: sourceModel, ...(replayState === undefined ? {} : { replayState }) } });
const toolRound = (content) => content.filter(b => b.type === 'tool-call').map(toolResult);
const mutate = (patch) => ({ response: { ...legacyEnvelope.response, ...patch } });

// ---- Scenarios ---------------------------------------------------------------------------------
const scenarios = [
  { id: 'match', title: 'Same model continues', target: 'gpt-a', sourceModel: 'gpt-a',
    legacy: legacyEnvelope, candidate: true },
  { id: 'switch', title: 'User switched model', target: 'gpt-b', sourceModel: 'gpt-a',
    legacy: legacyEnvelope, candidate: true },
  { id: 'auto-same', title: 'Auto picks the same model again', target: 'gpt-a', sourceModel: 'auto',
    legacy: legacyEnvelope, candidate: true },
  { id: 'auto-other', title: 'Auto picks another model', target: 'gpt-b', sourceModel: 'auto',
    legacy: legacyEnvelope, candidate: true },
  { id: 'api', title: 'History from a Messages model', target: 'gpt-a', sourceModel: 'claude-a',
    legacy: mutate({ api: 'anthropic-messages', model: 'claude-a',
      content: legacyMessage.content.map(b => b.type === 'thinking' ? { ...b, thinkingSignature: 'anthropic-sig' } : b) }) },
  { id: 'foreign', title: 'Envelope from another provider', target: 'gpt-a', sourceModel: 'gpt-a',
    legacy: mutate({ provider: 'openai' }) },
  { id: 'truncated', title: 'Durable content dropped the tool calls', target: 'gpt-a', sourceModel: 'gpt-a',
    legacy: legacyEnvelope, durable: legacyContent.filter(b => b.type !== 'tool-call'), followUp: true },
];

const summarize = (input) => input.map(item => item.type === 'reasoning'
  ? { kind: 'reasoning', id: item.id, encrypted: typeof item.encrypted_content === 'string' }
  : item.type === 'function_call' ? { kind: 'tool call', name: item.name, call_id: item.call_id, item_id: item.id ?? null }
  : item.type === 'function_call_output' ? { kind: 'tool result', call_id: item.call_id, output: item.output }
  : item.type === 'message' ? { kind: `${item.role} text`, id: item.id ?? null, phase: item.phase ?? null }
  : { kind: item.role ? `${item.role} text` : item.type });

function checkPairing(items) {
  const calls = items.filter(i => i.kind === 'tool call');
  const results = items.filter(i => i.kind === 'tool result');
  for (const call of calls) {
    const matches = results.filter(r => r.call_id === call.call_id);
    assert.equal(matches.length, 1, `exactly one result for ${call.call_id}`);
    if (matches[0].output !== 'No result provided') assert.equal(matches[0].output, OUTPUTS[call.name]);
  }
  return { calls: calls.length, results: results.length, synthetic: results.filter(r => r.output === 'No result provided').length };
}

async function captured(run) {
  const before = requests.length;
  degrades.length = 0;
  await run();
  assert.equal(requests.length, before + 1, 'exactly one outgoing request');
  const items = summarize(requests.at(-1).input);
  return { items, pairing: checkPairing(items), degraded: [...degrades] };
}

const results = [];
for (const s of scenarios) {
  const durable = s.durable ?? legacyContent;
  const tail = s.followUp ? [{ ...user, content: [{ type: 'text', text: 'continue' }] }] : toolRound(durable);
  const legacyHistory = [user, assistant(s.sourceModel, durable, s.legacy), ...tail];
  const arms = {};
  arms.today = await captured(() => todayTurn(s.target, legacyHistory));
  arms.stock = await captured(() => stockTurn(s.target, legacyHistory));
  const projected = projectHistory(legacyHistory, route);
  arms.compat = { ...await captured(() => stockTurn(s.target, projected.messages)), notes: projected.notes };
  if (s.candidate) {
    const candidateHistory = [user, assistant(s.sourceModel, candidate.blocks(), candidate.replayState), ...toolRound(candidate.blocks())];
    arms.candidateRaw = await captured(() => stockTurn(s.target, candidateHistory));
    const p = projectHistory(candidateHistory, route);
    arms.candidate = { ...await captured(() => stockTurn(s.target, p.messages)), notes: p.notes };
    // Rollback: today's bridge reads a session the stock route wrote.
    arms.rollback = await captured(() => todayTurn(s.target, candidateHistory));
  }
  results.push({ ...s, legacy: undefined, durable: undefined, arms });
}

// ---- Observed guarantees -----------------------------------------------------------------------
const by = id => results.find(r => r.id === id).arms;
const hasReasoning = arm => arm.items.some(i => i.kind === 'reasoning' && i.encrypted);
const callIds = arm => arm.items.filter(i => i.kind === 'tool call').map(i => i.call_id);
// 1. Unchanged stock degrades every legacy envelope: encrypted reasoning is lost, ids are rewritten.
for (const r of results) assert.ok(r.arms.stock.degraded.length === 1 && /unknown state kind/.test(r.arms.stock.degraded[0]), r.id);
assert.equal(hasReasoning(by('match').stock), false);
assert.deepEqual(callIds(by('match').stock), ['call_list_fc_list', 'call_read_fc_read']);
// 2. The bridge projection restores today's same-model replay, matching what stock writes itself.
for (const id of ['match', 'auto-same']) {
  assert.deepEqual(by(id).compat.items, by(id).today.items, `${id}: compat equals today`);
  assert.deepEqual(by(id).compat.items, by(id).candidate.items, `${id}: compat equals candidate-written`);
  assert.equal(hasReasoning(by(id).compat), true);
}
// 3. Auto: unprojected stock history never matches its public `auto` source, even for stock-written turns.
assert.match(by('auto-same').candidateRaw.degraded[0], /model does not match assistant source/);
assert.equal(hasReasoning(by('auto-same').candidateRaw), false);
// 4. Model/API/provider mismatch: no encrypted reasoning crosses models; pairing still holds.
for (const id of ['switch', 'auto-other', 'api', 'foreign']) assert.equal(hasReasoning(by(id).compat), false, id);
// 5. Rollback: an older bridge cannot use a stock v2 envelope; it falls back to neutral, pairing intact.
for (const r of results.filter(r => r.arms.rollback)) {
  assert.equal(hasReasoning(r.arms.rollback), false, r.id);
  assert.equal(r.arms.rollback.pairing.synthetic, 0, r.id);
}
// 6. Billing: today's reader finds the charge at response.copilotNanoAiu in both envelope shapes.
const nanoAiu = s => s?.response?.copilotNanoAiu;
assert.equal(nanoAiu(legacyEnvelope), 1234);
assert.equal(nanoAiu({ ...candidate.replayState, response: { ...candidate.replayState.response, copilotNanoAiu: 1234 } }), 1234);
// 7. Content drift: today replays tool calls Harness never executed; the projection falls back to neutral.
assert.equal(by('truncated').today.pairing.synthetic, 2);
assert.equal(by('truncated').compat.pairing.calls, 0);

const out = process.argv.indexOf('--json');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(results, null, 2));
for (const r of results) {
  console.log(`\n## ${r.title} (history ${r.sourceModel} → ${r.target})`);
  for (const [arm, v] of Object.entries(r.arms)) {
    console.log(`  ${arm.padEnd(12)} ${v.items.map(i => i.kind === 'reasoning' ? `reasoning${i.encrypted ? '🔒' : ''}`
      : i.kind === 'tool call' ? `call(${i.call_id}${i.item_id ? `,${i.item_id}` : ''})`
      : i.kind === 'tool result' ? `result(${i.call_id})` : i.kind === 'assistant text' ? `text(${i.id},${i.phase})` : i.kind).join(' ')}`
      + `${v.degraded.length ? `  [degrade: ${v.degraded.join('; ')}]` : ''}${v.notes ? `  [${v.notes.join('; ')}]` : ''}`);
  }
}
console.log(`\nPASS: ${requests.length} fake Responses requests, one per continuation; no network passthrough.`);
