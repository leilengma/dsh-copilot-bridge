import {attributionHeaders, LlmError} from '@deepseek-ai/dsh-llm';
import type {CopilotAutoTier} from '../../shared/contract.ts';
import type {AccessToken} from '../auth/access-token.ts';
import {
  COPILOT_AUTO_API_VERSION,
  COPILOT_EDITOR_HEADERS,
  COPILOT_USER_AGENT,
} from './copilot-headers.ts';
import {asJsonObject} from './json-object.ts';
import {githubFetch} from './transport.ts';

/** Resolve a prompt against GitHub's Auto pool; no local routing or fallback. */
export async function selectCopilotAuto(
  access: AccessToken,
  prompt: string,
  hasImage: boolean,
  signal: AbortSignal,
  tier?: CopilotAutoTier,
): Promise<{
  readonly id: string;
  readonly sessionToken: string;
  readonly expiresAt: number;
}> {
  const timeout = AbortSignal.timeout(5_000);
  const requestSignal = AbortSignal.any([signal, timeout]);
  const checkSignal = () => {
    if (signal.aborted) {
      throw new LlmError('Copilot request aborted by caller', 'ABORTED');
    }
    if (timeout.aborted) {
      throw new LlmError(
        'Copilot Auto selection timed out; retry or choose a model manually',
        'TIMEOUT',
      );
    }
  };
  let response: Response;
  try {
    checkSignal();
    response = await githubFetch(`${access.baseUrl.replace(/\/+$/, '')}/auto`, {
      method: 'POST',
      headers: {
        ...COPILOT_EDITOR_HEADERS,
        'User-Agent': COPILOT_USER_AGENT,
        'X-GitHub-Api-Version': COPILOT_AUTO_API_VERSION,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${access.token}`,
        ...attributionHeaders(),
      },
      body: JSON.stringify({
        prompt,
        ...(hasImage ? {has_image: true} : {}),
        ...(tier === undefined ? {} : {tier}),
      }),
      redirect: 'error',
      signal: requestSignal,
    });
  } catch {
    checkSignal();
    throw new LlmError(
      'Copilot Auto selection failed; retry or choose a model manually',
      'TRANSPORT',
    );
  }
  checkSignal();
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new LlmError(
      `Copilot Auto selection failed (HTTP ${response.status}); retry or choose a model manually`,
      response.status === 401 ? 'AUTH' : `HTTP_${response.status}`,
    );
  }
  const data = asJsonObject(await response.json().catch(() => undefined));
  checkSignal();
  const id = asJsonObject(data?.selected_model)?.id;
  const sessionToken = data?.session_token;
  const expiry = data?.expires_at;
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    typeof sessionToken !== 'string' ||
    !/^[!-~]+$/.test(sessionToken) ||
    typeof expiry !== 'number' ||
    !Number.isSafeInteger(expiry) ||
    expiry * 1_000 <= Date.now()
  ) {
    throw new LlmError(
      'Copilot Auto returned an invalid or expired routing decision; retry or choose a model manually',
      'INVALID_RESPONSE',
    );
  }
  return {id, sessionToken, expiresAt: expiry * 1_000};
}
