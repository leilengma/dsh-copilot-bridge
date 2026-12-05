import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAssistantMessage} from '@deepseek-ai/dsh-llm';
import {
  Session,
  SessionId,
  SessionLogOffset,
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

function fold(events: readonly SessionEvent[], inheritedCount = 0) {
  const {init, apply, stateSchema} = runCreditsProjection;
  const {header} = Session.create(SessionId('credits-test'));
  const state = events.reduce(
    (previous, event, index) =>
      apply(previous, {...event, seq: SessionSeq(index)}),
    init(header, SessionLogOffset(inheritedCount)),
  );
  return stateSchema.parse(JSON.parse(JSON.stringify(state)));
}

const view = runCreditsProjection.wire.view;

test('accumulates bridge steps across runs, publishing each increment only after its turn ends', () => {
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
    view(fold([...settled, start(2), assistant(2, 1, 250_000_000), end(2)])),
    {kind: 'reported', nanoAiu: 2_000_000_000},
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

test('keeps a session’s total after native runs without counting native usage or leaking across sessions', () => {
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
  assert.deepEqual(view(fold([...billed, ...native])), {
    kind: 'reported',
    nanoAiu: 1_000_000_000,
  });
  assert.equal(view(fold(native)), null);
});

test('missing usage in any bridge run makes the session total partial, even when the known cost is zero', () => {
  const missing = [start(1), assistant(1, 1), end(1)];
  const free = [start(2), assistant(2, 1, 0), end(2)];
  const billed = [start(3), assistant(3, 1, 950_000_000), end(3)];
  const laterMissing = [start(4), assistant(4, 1), end(4)];
  assert.deepEqual(view(fold(free)), {kind: 'reported', nanoAiu: 0});
  assert.deepEqual(view(fold([...missing, ...free])), {
    kind: 'partial',
    nanoAiu: 0,
  });
  assert.deepEqual(
    view(fold([...missing, ...free, ...billed, ...laterMissing])),
    {
      kind: 'partial',
      nanoAiu: 950_000_000,
    },
  );
  assert.deepEqual(view(fold([...billed, ...laterMissing])), {
    kind: 'partial',
    nanoAiu: 950_000_000,
  });
});

test('a total beyond safe integer precision retains the previous known cost as partial', () => {
  const billed = [start(1), assistant(1, 1, Number.MAX_SAFE_INTEGER), end(1)];
  assert.deepEqual(
    view(fold([...billed, start(2), assistant(2, 1, 1), end(2)])),
    {
      kind: 'partial',
      nanoAiu: Number.MAX_SAFE_INTEGER,
    },
  );
});

test('forks do not report copied charges from the parent session', () => {
  const parent = [start(1), assistant(1, 1, 2_000_000_000), end(1)];
  assert.equal(view(fold(parent, parent.length)), null);
  const child = [start(2), assistant(2, 1, 500_000_000), end(2)];
  assert.deepEqual(view(fold([...parent, ...child], parent.length)), {
    kind: 'reported',
    nanoAiu: 500_000_000,
  });
});
