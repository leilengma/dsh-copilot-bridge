import {LlmError} from '@deepseek-ai/dsh-llm';
import {type GenerateOptions} from '@deepseek-ai/dsh-llm';
import type {CopilotAutoTier} from '../../../shared/contract.ts';
import {type AccessToken} from '../../auth/access-token.ts';
import {type AutoCatalogModel} from '../../copilot/live-catalog.ts';
import {selectCopilotAuto} from '../../copilot/copilot-auto.ts';
import {textOf} from './transcript.ts';

export async function selectAuto(
  options: GenerateOptions,
  auto: AutoCatalogModel,
  token: AccessToken,
  vision: boolean,
  tier: CopilotAutoTier | undefined,
) {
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
