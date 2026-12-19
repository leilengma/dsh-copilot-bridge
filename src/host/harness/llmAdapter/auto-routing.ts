import {LlmError} from '@deepseek-ai/dsh-llm';
import {type GenerateOptions} from '@deepseek-ai/dsh-llm';
import type {CopilotAutoTier} from '../../../shared/contract.ts';
import {type AccessToken} from '../../auth/access-token.ts';
import type {
  AutoCatalogModel,
  SupportedCatalogModel,
} from '../../copilot/live-catalog.ts';
import {selectCopilotAuto} from '../../copilot/copilot-auto.ts';
import {COPILOT_AUTO_API_VERSION} from '../../copilot/copilot-headers.ts';
import {FALLBACK_MAX_TOKENS} from './model-mapping.ts';
import {textOf} from './transcript.ts';

export async function selectAuto(
  options: GenerateOptions,
  auto: AutoCatalogModel,
  token: AccessToken,
  vision: boolean,
  tier: CopilotAutoTier | undefined,
) {
  if (options.reasoningEffort !== undefined) {
    throw new LlmError(
      'Copilot Auto does not support a fixed reasoning effort',
      'UNSUPPORTED_REASONING_EFFORT',
    );
  }
  const hasImage = options.messages.some(
    ({role, content}) =>
      (role === 'user' || role === 'tool') &&
      content.some((block) => block.type === 'image' && !block.offloaded),
  );
  if (hasImage && (!vision || !auto.input.includes('image'))) {
    throw new LlmError(
      'Image input is not available for Copilot Auto; choose a vision model manually',
      'UNSUPPORTED_CONTENT',
    );
  }
  const latestUser = options.messages.findLast(
    (message) => message.role === 'user',
  );
  const prompt = latestUser ? textOf(latestUser.content) : '';
  if (!prompt.trim() && !hasImage) {
    throw new LlmError(
      'Copilot Auto needs a user prompt; add text or choose a model manually',
      'UNSUPPORTED_CONTENT',
    );
  }
  const selected = await selectCopilotAuto(
    token,
    prompt.trim() ? prompt : 'Analyze the attached image.',
    hasImage,
    options.signal ?? token.signal,
    tier,
  );
  const model = auto.candidates.find(({id}) => id === selected.id);
  if (!model || (hasImage && !model.input.includes('image'))) {
    throw new LlmError(
      'Copilot Auto selected an unavailable or incompatible model; retry or choose a model manually',
      'MODEL_UNSUPPORTED',
    );
  }
  return {
    model,
    sessionToken: selected.sessionToken,
    expiresAt: selected.expiresAt,
  };
}

export function autoMaxTokens(
  auto: AutoCatalogModel,
  selected: SupportedCatalogModel,
  requested: number | undefined,
): number {
  const limit = Math.min(
    auto.maxOutputTokens ?? FALLBACK_MAX_TOKENS,
    selected.maxOutputTokens ?? FALLBACK_MAX_TOKENS,
  );
  return Math.min(requested ?? limit, limit);
}

export function autoInferenceHeaders(
  sessionToken: string,
): Record<string, string> {
  return {
    'Copilot-Session-Token': sessionToken,
    'X-GitHub-Api-Version': COPILOT_AUTO_API_VERSION,
  };
}

export function assertAutoInferenceOrigin(
  input: Parameters<typeof globalThis.fetch>[0],
  baseUrl: string,
): void {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== new URL(baseUrl).origin) {
    throw new LlmError(
      'Copilot Auto cannot send its session token to another origin',
      'AUTH',
    );
  }
}

export function assertAutoSelectionFresh(expiresAt: number): void {
  if (expiresAt <= Date.now()) {
    throw new LlmError(
      'Copilot Auto selection expired; retry or choose a model manually',
      'INVALID_RESPONSE',
    );
  }
}
