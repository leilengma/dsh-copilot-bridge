// All three bundled transports through the installed LLM runtime, plus the
// installed session projection for Copilot credits. All HTTP is synthetic.
// Set COPILOT_BRIDGE_ENTRY to an installed packed lib/index.js to test the
// npm package instead of this checkout's build.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAssistantMessage} from '@deepseek-ai/dsh-llm';
import {Session, SessionId, SessionLogOffset} from '@deepseek-ai/dsh-session';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {BRIDGE, createHarness} from './fixture.ts';

const BASE = 'https://api.individual.githubcopilot.com';
const text = 'packed transport works';
const creditsKey = 'copilotBridgeRunCredits';
const billing = {total_nano_aiu: 1_250_000_000};
const endpoints = [
  ['claude-opus-5.5', '/v1/messages'],
  ['fixture-responses', '/responses'],
  ['fixture-completions', '/chat/completions'],
] as const;
const catalog = {
  data: endpoints.map(([id, endpoint]) => ({
    id,
    name: id,
    model_picker_enabled: true,
    supported_endpoints: [endpoint],
    capabilities: {
      type: 'chat',
      limits: {max_context_window_tokens: 200000, max_output_tokens: 32000},
      supports: {
        tool_calls: true,
        streaming: true,
        reasoning: id.startsWith('claude'),
      },
    },
  })),
};
const replies: Record<(typeof endpoints)[number][1], object[]> = {
  '/v1/messages': [
    {
      type: 'message_start',
      message: {
        id: 'm1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5.5',
        content: [],
        stop_reason: null,
        usage: {input_tokens: 9, output_tokens: 1},
      },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: {type: 'text', text: ''},
    },
    {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text}},
    {type: 'content_block_stop', index: 0},
    {
      type: 'message_delta',
      delta: {stop_reason: 'end_turn'},
      usage: {output_tokens: 4},
      copilot_usage: billing,
    },
    {type: 'message_stop'},
  ],
  '/responses': [
    {type: 'response.created', response: {id: 'r1'}},
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: {type: 'message', id: 'm2', role: 'assistant', content: []},
    },
    {type: 'response.output_text.delta', output_index: 0, delta: text},
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        type: 'message',
        id: 'm2',
        role: 'assistant',
        content: [{type: 'output_text', text}],
      },
    },
    {
      type: 'response.completed',
      response: {
        id: 'r1',
        status: 'completed',
        usage: {input_tokens: 12, output_tokens: 3, total_tokens: 15},
      },
      copilot_usage: billing,
    },
  ],
  '/chat/completions': [
    {
      id: 'c1',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'fixture-completions',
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
      model: 'fixture-completions',
      choices: [{index: 0, delta: {}, finish_reason: 'stop'}],
      usage: {
        prompt_tokens: 7,
        completion_tokens: 2,
        total_tokens: 9,
        copilot_usage: billing,
      },
    },
  ],
};

function sse(endpoint: keyof typeof replies) {
  return (init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as {
      thinking?: {type: string};
      output_config?: unknown;
    };
    if (endpoint === '/v1/messages') {
      assert.equal(body.thinking?.type, 'adaptive');
      assert.equal(
        body.output_config,
        undefined,
        'default effort must not be invented',
      );
    }
    const events = replies[endpoint]
      .map((event) => {
        const type = 'type' in event ? String(event.type) : 'chunk';
        return `event: ${type}\ndata: ${JSON.stringify(event)}\n\n`;
      })
      .join('');
    const done = endpoint === '/chat/completions' ? 'data: [DONE]\n\n' : '';
    return new Response(events + done, {
      headers: {'content-type': 'text/event-stream'},
    });
  };
}

test('bundled transports stream and the credits projection accumulates per run', async (t) => {
  const inference = new Map(
    endpoints.map(([, endpoint]) => [`${BASE}${endpoint}`, sse(endpoint)]),
  );
  const h = await createHarness(t, {models: catalog, inference});
  const projections = new SessionProjectionRegistry(h.ctx);
  const session = Session.create(SessionId('credits-fixture'));
  const readCredits = () => projections.snapshot(session).values[creditsKey];
  const entryId = await h.mount();
  const empty = {sessionTotal: null, byMessageId: {}};
  assert.deepEqual(
    readCredits(),
    empty,
    'the installed projection starts without a reading',
  );
  assert.ok(!projections.summaryKeys().has(creditsKey));

  const replyIds: string[] = [];
  const firstRun = {kind: 'reported', nanoAiu: 2_500_000_000};
  const secondRun = {kind: 'reported', nanoAiu: 1_250_000_000};
  for (const [index, [model]] of endpoints.entries()) {
    // Put the first two calls in one run and the third call in a later run.
    const turn = index < 2 ? 1 : 2;
    if (index !== 1) {
      session.append('turn/start', {turn});
    }
    const chunks = [];
    for await (const chunk of h.runtime.stream({
      provider: BRIDGE,
      model,
      messages: [{role: 'user', content: [{type: 'text', text: 'hello'}]}],
    })) {
      chunks.push(chunk);
    }
    assert.ok(
      chunks.some(
        (chunk) => chunk.type === 'text-delta' && chunk.text === text,
      ),
      JSON.stringify(chunks),
    );
    const finish = chunks.at(-1);
    assert.ok(finish?.type === 'finish', 'the stream must end with finish');
    assert.deepEqual(finish.reason, {kind: 'stop'});
    const replayState = finish.replayState as {
      response: {model: string; copilotNanoAiu: number};
    };
    assert.equal(replayState.response.model, model);
    assert.equal(replayState.response.copilotNanoAiu, billing.total_nano_aiu);
    const message = createAssistantMessage({
      content: [{type: 'text', text}],
      source: {provider: BRIDGE, model, replayState},
    });
    replyIds.push(message.id);
    session.append(
      'assistant/message',
      {turn, step: index, stream: [], message},
      {surfaceOp: 'append'},
    );
    assert.deepEqual(
      readCredits(),
      turn === 1
        ? empty
        : {
            sessionTotal: firstRun,
            byMessageId: {[replyIds[1] ?? '']: firstRun},
          },
      'neither reading may change before its turn ends',
    );
    if (index !== 0) {
      session.append('turn/end', {turn, reason: {kind: 'completed'}});
    }
  }
  assert.equal(
    h.requests.length,
    5,
    'one exchange/discovery plus exactly three inference fixtures',
  );

  const readings = {
    sessionTotal: {kind: 'reported', nanoAiu: 3_750_000_000},
    byMessageId: {
      [replyIds[1] ?? '']: firstRun,
      [replyIds[2] ?? '']: secondRun,
    },
  };
  assert.deepEqual(readCredits(), readings);
  const fromStart = SessionLogOffset(0);
  const oldCheckpoint = {
    [creditsKey]: {
      ver: 2,
      seq: projections.snapshot(session).asOfSeq,
      val: {
        sessionTotal: readings.sessionTotal,
        inheritedEventCount: 0,
        current: null,
      },
    },
  };
  assert.equal(
    projections.restoreFloor(oldCheckpoint),
    fromStart,
    'the session-total-only checkpoint must invalidate',
  );
  assert.deepEqual(
    projections.restore(
      oldCheckpoint,
      session.snapshotEvents(),
      fromStart,
      session.header,
      session.inheritedEventCount,
    ).snapshot.values[creditsKey],
    readings,
    'restore both the session total and reply readings',
  );
  await h.assertNativeUnchanged();
  await h.fiber(entryId).dispose();
  assert.equal(readCredits(), undefined, 'unload must remove the projection');
});
