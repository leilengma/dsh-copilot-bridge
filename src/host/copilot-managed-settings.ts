import {attributionHeaders} from '@deepseek-ai/dsh-llm';
import type {BridgeAccount} from './bridge-credentials.ts';
import {asJsonObject} from './json-object.ts';
import {githubFetch} from './transport.ts';

const ISSUER_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const TIMEOUT_MS = 5000;

function projectManagedModel(raw: unknown): string | undefined {
  const settings = asJsonObject(raw);
  if (!settings) {
    return undefined;
  }
  const model = Object.hasOwn(settings, 'model')
    ? settings.model
    : asJsonObject(settings.permissions)?.model;
  return typeof model === 'string' &&
    model.length > 0 &&
    model !== 'unmanaged' &&
    !/[\s\u0000-\u001f\u007f]/u.test(model)
    ? model
    : undefined;
}

/**
 * Read the remote managed model for one saved OAuth grant. No verified model,
 * an unavailable endpoint, and cancellation all yield undefined. Callers must
 * discard stale results if the active account changes.
 */
export async function readCopilotManagedModel(
  account: BridgeAccount,
  options: {
    readonly fetch?: typeof githubFetch;
    readonly signal?: AbortSignal;
  } = {},
): Promise<string | undefined> {
  // Use only the credential's saved issuer, never a draft or configured host.
  const issuer = account.enterpriseHost ?? 'github.com';
  if (!ISSUER_HOST.test(issuer) || options.signal?.aborted) {
    return undefined;
  }
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  try {
    const response = await (options.fetch ?? githubFetch)(
      `https://api.${issuer}/copilot_internal/managed_settings`,
      {
        method: 'GET',
        headers: {
          ...attributionHeaders(),
          Accept: 'application/json',
          Authorization: `Bearer ${account.token}`,
        },
        redirect: 'error',
        signal,
      },
    );
    if (!response.ok || signal.aborted) {
      await response.body?.cancel();
      return undefined;
    }
    const result = projectManagedModel(await response.json());
    return signal.aborted ? undefined : result;
  } catch {
    // Raw upstream responses and transport errors must not reach diagnostics.
    return undefined;
  }
}
