import type {CopilotAccount} from '../src/host/auth/account.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mockHttp} from './helpers/http.ts';
import {DiscoveryCoordinator} from '../src/host/harness/discovery-coordinator.ts';
import {LiveCatalog} from '../src/host/copilot/live-catalog.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return {resolve, promise};
}

for (const boundary of ['reset', 'dispose'] as const) {
  test(`${boundary} discards old catalog and managed results even if upstream ignores abort`, async (t) => {
    const response = deferred<Response>();
    const fetching = deferred<void>();
    const managed = deferred<Response>();
    mockHttp(t, {
      'https://api.githubcopilot.com/models': () => {
        fetching.resolve();
        return response.promise;
      },
      'https://api.github.com/copilot_internal/managed_settings': () =>
        managed.promise,
    });
    let notifications = 0;
    const catalog = new LiveCatalog(
      async () => ({
        token: 'test',
        baseUrl: 'https://api.githubcopilot.com',
        generation: 1,
      }),
      {warn() {}},
    );
    const discovery = new DiscoveryCoordinator(
      catalog,
      {reset() {}, dispose() {}, onRefresh: () => () => {}},
      async () => ({token: 'test'}),
      () => {
        notifications++;
      },
    );
    const pending = discovery.discover();
    await fetching.promise;
    discovery[boundary]();
    const atBoundary = notifications;
    managed.resolve(Response.json({model: 'stale-model'}));
    response.resolve(Response.json({data: []}));
    await pending;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(discovery.managedModel, undefined);
    assert.equal(catalog.snapshot(), undefined);
    assert.equal(notifications, atBoundary);
    discovery.dispose();
  });
}

test('reset during credential lookup prevents discovery and rejects the old picker read', async (t) => {
  mockHttp(t, {});
  const lookup = deferred<CopilotAccount>();
  let requests = 0;
  const catalog = new LiveCatalog(
    async () => {
      requests++;
      throw new Error('unexpected lookup');
    },
    {warn() {}},
  );
  const discovery = new DiscoveryCoordinator(
    catalog,
    {reset() {}, dispose() {}, onRefresh: () => () => {}},
    () => lookup.promise,
    function notify() {},
  );
  const pending = discovery.discover();
  const picker = discovery.ready();
  discovery.reset();
  lookup.resolve({token: 'old'});
  await pending;
  await assert.rejects(picker, /account changed/);
  assert.equal(requests, 0);
  discovery.dispose();
});
