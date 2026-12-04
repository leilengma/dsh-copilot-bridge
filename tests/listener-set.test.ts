import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ListenerSet} from '../src/host/internal/listener-set.ts';

test('subscription changes during delivery take effect on the next event', () => {
  const listeners = new ListenerSet<[number]>(() =>
    assert.fail('listener failed'),
  );
  const calls: string[] = [];
  const late = (n: number) => calls.push(`late:${n}`);
  listeners.subscribe(() => {
    removeSecond();
    listeners.subscribe(late);
  });
  const removeSecond = listeners.subscribe((n) => calls.push(`second:${n}`));
  listeners.emit(1);
  listeners.emit(2);
  listeners.emit(3);
  listeners.clear();
  listeners.emit(4);
  assert.deepEqual(calls, ['second:1', 'late:2', 'late:3']);
});

test('one throwing listener is reported without skipping the rest', () => {
  const calls: string[] = [];
  const listeners = new ListenerSet(() => calls.push('warn'));
  listeners.subscribe(() => {
    throw new Error('failed');
  });
  listeners.subscribe(() => calls.push('next'));
  listeners.emit();
  assert.deepEqual(calls, ['warn', 'next']);
});
