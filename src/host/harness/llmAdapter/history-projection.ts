import type {
  AssistantMessage,
  ContentBlock,
  ModelMessageSource,
  RequestMessage,
} from '@deepseek-ai/dsh-llm';
import {BRIDGE_PROVIDER} from '../../../shared/contract.ts';

/**
 * Provider recorded by Pi's Copilot wire. Pi keeps encrypted reasoning and call
 * ids only for history from the provider it is sending to, and the stock
 * adapter only replays an envelope whose provider matches the message source.
 */
const WIRE_PROVIDER = 'github-copilot';

const STOP_REASONS: ReadonlySet<unknown> = new Set([
  'stop',
  'length',
  'toolUse',
  'error',
  'aborted',
]);

/** Harness block type for each pi-ai content type a legacy envelope may hold. */
const HARNESS_TYPE: Readonly<Record<string, ContentBlock['type']>> = {
  thinking: 'reasoning',
  text: 'text',
  toolCall: 'tool-call',
};

type Json = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function responseOf(state: unknown): Json | undefined {
  return isObject(state) && isObject(state.response)
    ? state.response
    : undefined;
}

function optionalString(key: string, value: unknown): Json {
  return typeof value === 'string' ? {[key]: value} : {};
}

/** The concrete model either envelope shape records for a turn saved as `auto`. */
function recordedModel(state: unknown): string | undefined {
  const model = responseOf(state)?.model;
  return typeof model === 'string' && model !== '' && model !== 'auto'
    ? model
    : undefined;
}

/** Older bridges stored the whole pi-ai assistant message, without a `kind`. */
function legacyResponse(state: unknown): Json | undefined {
  const response = responseOf(state);
  return response?.kind === undefined && response?.role === 'assistant'
    ? response
    : undefined;
}

/** Replay fields of one legacy block, if it still matches durable content. */
function replayBlock(legacy: unknown, durable: ContentBlock): Json | undefined {
  if (!isObject(legacy) || HARNESS_TYPE[String(legacy.type)] !== durable.type) {
    return undefined;
  }
  switch (durable.type) {
    case 'text':
      return legacy.text === durable.text
        ? {
            type: 'text',
            ...optionalString('textSignature', legacy.textSignature),
          }
        : undefined;
    case 'reasoning':
      return {
        type: 'reasoning',
        ...optionalString('thinkingSignature', legacy.thinkingSignature),
        ...(typeof legacy.redacted === 'boolean'
          ? {redacted: legacy.redacted}
          : {}),
      };
    case 'tool-call':
      return legacy.id === durable.id && legacy.name === durable.name
        ? {
            type: 'tool-call',
            ...optionalString('thoughtSignature', legacy.thoughtSignature),
            ...optionalString('namespace', legacy.namespace),
          }
        : undefined;
    default:
      return undefined;
  }
}

/**
 * Re-express a legacy envelope as the stock v2 envelope. Returns undefined,
 * meaning neutral content, unless it is a well-formed Copilot response from
 * `model` whose every block matches the durable content.
 */
function upgradeLegacy(
  legacy: Json,
  content: readonly ContentBlock[],
  model: string,
): Json | undefined {
  if (
    legacy.provider !== WIRE_PROVIDER ||
    typeof legacy.api !== 'string' ||
    legacy.model !== model ||
    !STOP_REASONS.has(legacy.stopReason) ||
    !Array.isArray(legacy.content) ||
    legacy.content.length !== content.length
  ) {
    return undefined;
  }
  const blocks: Json[] = [];
  for (const [index, durable] of content.entries()) {
    const block = replayBlock(legacy.content[index], durable);
    if (block === undefined) {
      return undefined;
    }
    blocks.push(block);
  }
  return {
    response: {
      kind: 'pi-ai',
      version: 2,
      api: legacy.api,
      provider: WIRE_PROVIDER,
      model,
      ...optionalString('responseModel', legacy.responseModel),
      ...optionalString('responseId', legacy.responseId),
      ...optionalString('providerThinkingLevel', legacy.providerThinkingLevel),
      stopReason: legacy.stopReason,
    },
    blocks,
  };
}

function projectAssistant(message: AssistantMessage): AssistantMessage {
  const {source} = message;
  if (source.provider !== BRIDGE_PROVIDER) {
    return message;
  }
  const model =
    source.model === 'auto'
      ? (recordedModel(source.replayState) ?? source.model)
      : source.model;
  const legacy = legacyResponse(source.replayState);
  const replayState =
    legacy === undefined
      ? source.replayState
      : upgradeLegacy(legacy, message.content, model);
  const projected: ModelMessageSource = {
    kind: 'model',
    provider: WIRE_PROVIDER,
    model,
    ...(replayState === undefined ? {} : {replayState}),
  };
  return {...message, source: projected};
}

/**
 * Prepare saved bridge history for the stock adapter. Durable content stays
 * authoritative: a legacy envelope is upgraded only when it matches that
 * content, and anything else falls back to neutral history. This changes only
 * the outgoing request; the saved session, including its recorded charge, is
 * never rewritten.
 */
export function projectHistory(
  messages: readonly RequestMessage[],
): RequestMessage[] {
  return messages.map((message) =>
    message.role === 'assistant' ? projectAssistant(message) : message,
  );
}
