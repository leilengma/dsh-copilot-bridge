import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAssistantMessage} from '@deepseek-ai/dsh-llm';
import {
  SessionSeq,
  type SessionEvent,
  type TurnEndReason,
} from '@deepseek-ai/dsh-session';
import {runCreditsProjection} from '../src/host/harness/run-credits.ts';

const stamp = {seq: SessionSeq(0), time: 1};

function start(turn: number): SessionEvent<'turn/start'> {
  return {...stamp, type: 'turn/start', data: {turn}};
}

function end(
  turn: number,
  reason: TurnEndReason = {kind: 'completed'},
): SessionEvent<'turn/end'> {
  return {...stamp, type: 'turn/end', data: {turn, reason}};
}

function assistant(
  turn: number,
  step: number,
  cost?: number,
  provider = 'copilot-bridge',
): SessionEvent<'assistant/message'> {
  const message = createAssistantMessage({
    content: [],
    source: {
      provider,
      model: 'auto',
      replayState: {response: {copilotNanoAiu: cost}},
    },
  });
  return {
    ...stamp,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: {turn, step, message, stream: []},
  };
}

function fold(events: readonly SessionEvent[]) {
  // init ignores the session header: every fresh log starts with no credit reading.
  const {init, apply, stateSchema} = runCreditsProjection;
  const state = events.reduce(apply, init());
  return stateSchema.parse(JSON.parse(JSON.stringify(state)));
}

const view = runCreditsProjection.wire.view;

test('publishes the sum of bridge steps only after the turn ends and reads it back after replay', () => {
  const events = [
    start(1),
    assistant(1, 1, 1_200_000_000),
    assistant(1, 2, 550_000_000),
    assistant(1, 3, 5_000_000_000, 'native'),
  ];
  assert.equal(view(fold(events)), null);
  const settled = [...events, end(1)];
  assert.deepEqual(view(fold(settled)), {
    kind: 'reported',
    nanoAiu: 1_750_000_000,
  });
  assert.deepEqual(view(fold([...settled, start(2), assistant(2, 1, 2)])), {
    kind: 'reported',
    nanoAiu: 1_750_000_000,
  });
  assert.deepEqual(
    view(fold([...settled, start(2), assistant(2, 1, 0), end(2)])),
    {kind: 'reported', nanoAiu: 0},
  );
});

test('distinguishes partial and missing reports, without treating either as zero', () => {
  assert.deepEqual(view(fold([start(1), assistant(1, 1), end(1)])), {
    kind: 'unavailable',
  });
  assert.deepEqual(
    view(fold([start(1), assistant(1, 1, 300), assistant(1, 2), end(1)])),
    {kind: 'partial', nanoAiu: 300},
  );
  const aborted = end(1, {kind: 'aborted', reason: {kind: 'user'}});
  assert.deepEqual(view(fold([start(1), assistant(1, 1, 300), aborted])), {
    kind: 'partial',
    nanoAiu: 300,
  });
  assert.deepEqual(view(fold([start(1), assistant(1, 1, -1), end(1)])), {
    kind: 'unavailable',
  });
});

test('does not leak a previous reading into a native run or a different session', () => {
  const billed = [start(1), assistant(1, 1, 1_000_000_000), end(1)];
  const native = [
    start(2),
    assistant(2, 1, 1_000_000_000, 'github-copilot'),
    end(2),
  ];
  assert.deepEqual(view(fold([...billed, start(2), end(2)])), {
    kind: 'reported',
    nanoAiu: 1_000_000_000,
  });
  assert.equal(view(fold([...billed, ...native])), null);
  assert.equal(view(fold(native)), null);
});
