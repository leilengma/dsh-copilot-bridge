import {LlmError} from '@deepseek-ai/dsh-llm';
import {type LlmFailure} from '@deepseek-ai/dsh-llm';
import {
  type AccessToken,
  AccessTokenError,
  type AccessTokenManager,
} from '../../auth/access-token.ts';

/** The token operations a call needs: read the current one, drop a rejected one. */
export type CallTokens = Pick<AccessTokenManager, 'current' | 'invalidate'>;

export function aborted() {
  return new LlmError('Copilot request aborted by caller', 'ABORTED');
}

/** Cancel the caller's wait without waiting for the underlying operation to stop. */
export function waitFor<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    void promise.catch(() => {});
    return Promise.reject(aborted());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(aborted());
    };
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export function tokenError(error: unknown): LlmError {
  if (error instanceof AccessTokenError) {
    return error.reason === 'signed-out'
      ? new LlmError(
          'Sign in to GitHub Copilot to use this model',
          'MISSING_CREDENTIAL',
        )
      : new LlmError(error.message, 'AUTH', {cause: error});
  }
  return new LlmError('Copilot access token is unavailable', 'AUTH');
}

/**
 * Replaces a token that upstream rejected with a 401. The replacement must
 * belong to the same account and, when `pinEndpoint` is set (Auto, whose
 * selection is bound to one API host), the same endpoint.
 */
export async function refreshAccessToken(
  tokens: CallTokens,
  rejected: AccessToken,
  signal: AbortSignal | undefined,
  {pinEndpoint}: {pinEndpoint: boolean},
): Promise<AccessToken> {
  tokens.invalidate(rejected);
  let next: AccessToken;
  try {
    next = await waitFor(tokens.current(signal), signal);
  } catch (error) {
    if (signal?.aborted) {
      throw aborted();
    }
    throw tokenError(error);
  }
  if (signal?.aborted) {
    throw aborted();
  }
  if (
    next.accountGeneration !== rejected.accountGeneration ||
    (pinEndpoint && next.baseUrl !== rejected.baseUrl)
  ) {
    throw new LlmError(
      'Copilot account or API endpoint changed; retry the request',
      'AUTH',
    );
  }
  return next;
}

/** Only owned diagnostics cross the boundary; raw provider text is classification evidence, never output. */
export function failureOf(
  message: string,
  status: number | undefined,
  aborted: boolean,
): LlmFailure {
  const code = aborted ? 'ABORTED' : classify(message, status);
  const leading = /^\D{0,40}?\b([45]\d\d)\b/.exec(message);
  const httpStatus =
    status !== undefined && status >= 400
      ? status
      : leading
        ? Number(leading[1])
        : undefined;
  const diagnostics: Readonly<Record<string, string>> = {
    ABORTED: 'Copilot request aborted',
    AUTH: 'Copilot authentication failed; sign in again',
    CONTEXT_WINDOW_EXCEEDED: 'Copilot model context window exceeded',
    QUOTA: 'Copilot quota exceeded',
    RATE_LIMIT: 'Copilot rate limit exceeded; retry later',
    INVALID_REQUEST: 'Copilot rejected the request',
    SERVER: 'Copilot service failed; retry later',
    TIMEOUT: 'Copilot request timed out',
    TRANSPORT: 'Copilot connection failed',
  };
  return {
    message: diagnostics[code] ?? 'Copilot request failed',
    code,
    ...(httpStatus === undefined ? {} : {status: httpStatus}),
  };
}

function classify(message: string, status: number | undefined): string {
  const text = message.toLowerCase();
  const code =
    status !== undefined && status >= 400
      ? status
      : Number(/^\D{0,40}?\b([45]\d\d)\b/.exec(message)?.[1] ?? 0);
  if (/context[\s_-](length|window)|too (long|large) for/.test(text)) {
    return 'CONTEXT_WINDOW_EXCEEDED';
  }
  if (code === 401 || code === 403) {
    return 'AUTH';
  }
  if (/insufficient[\s_-]+quota|quota[\s_-]+exceeded/.test(text)) {
    return 'QUOTA';
  }
  if (code === 429 || text.includes('rate limit')) {
    return 'RATE_LIMIT';
  }
  if (code === 400 || code === 413 || code === 422) {
    return 'INVALID_REQUEST';
  }
  if (code >= 500) {
    return 'SERVER';
  }
  if (text.includes('timeout') || text.includes('timed out')) {
    return 'TIMEOUT';
  }
  if (
    /stream ended|network|socket|terminated|econnreset|fetch failed/.test(text)
  ) {
    return 'TRANSPORT';
  }
  return 'PI_AI_ERROR';
}

export function isUnauthorized(
  status: number | undefined,
  message: string | undefined,
): boolean {
  return (
    status === 401 ||
    (status === undefined && /^\D{0,40}?\b401\b/.test(message ?? ''))
  );
}
