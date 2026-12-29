import {
  type AssistantMessageEvent,
  type Model,
  type SimpleStreamOptions,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import {
  stream as anthropicMessages,
  streamSimple as anthropicMessagesSimple,
} from '@earendil-works/pi-ai/api/anthropic-messages';
import {streamSimple as openaiCompletions} from '@earendil-works/pi-ai/api/openai-completions';
import {streamSimple as openaiResponses} from '@earendil-works/pi-ai/api/openai-responses';
import {type CatalogProtocol} from '../../copilot/live-catalog.ts';
import {anthropicThinkingPolicy} from './model-mapping.ts';

/** One public pi-ai transport per protocol, accepting the shared simple options. */
type BridgeTransport = (
  model: Model<CatalogProtocol>,
  context: TranscriptContext,
  options: SimpleStreamOptions,
) => AsyncIterable<AssistantMessageEvent>;

export const PROTOCOL_TRANSPORTS: Record<CatalogProtocol, BridgeTransport> = {
  'anthropic-messages': (model, context, options) => {
    const anthropicModel = model as Model<'anthropic-messages'>;
    // streamSimple unconditionally sends disabled when reasoning is absent.
    // Always-on models need stream's explicit adaptive switch, without an invented effort.
    return options.reasoning === undefined &&
      anthropicThinkingPolicy(model.id, model.api) === 'always-adaptive'
      ? anthropicMessages(anthropicModel, context, {
          ...options,
          thinkingEnabled: true,
        })
      : anthropicMessagesSimple(anthropicModel, context, options);
  },
  'openai-responses': openaiResponses as BridgeTransport,
  'openai-completions': openaiCompletions as BridgeTransport,
};
