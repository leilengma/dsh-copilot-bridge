import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';

type Handler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response>;

/** Exact HTTP routes; node:test restores global fetch when this test finishes. */
export function mockHttp(
  t: TestContext,
  routes: Record<string, Handler>,
): void {
  const unexpected: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const handler = routes[url];
      if (handler) {
        return handler(url, init);
      }
      const endpoint = new URL(url);
      unexpected.push(`${endpoint.origin}${endpoint.pathname}`);
      throw new Error('Unexpected HTTP request');
    },
  );
  // Some modules deliberately swallow transport failures. Fail the test anyway.
  t.after(() => assert.deepEqual(unexpected, []));
}
