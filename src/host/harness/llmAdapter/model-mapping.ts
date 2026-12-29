import {LlmError, ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import {
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
} from '@deepseek-ai/dsh-llm';
import {type Model, type ThinkingLevel} from '@earendil-works/pi-ai';
import {type AnthropicEffort} from '@earendil-works/pi-ai/api/anthropic-messages';
import {
  type AutoCatalogModel,
  type CatalogProtocol,
  type SupportedCatalogModel,
} from '../../copilot/live-catalog.ts';
import {
  COPILOT_EDITOR_HEADERS,
  COPILOT_USER_AGENT,
} from '../../copilot/copilot-headers.ts';
import {BRIDGE_PROVIDER} from '../../../shared/contract.ts';
import {ZERO_COST} from './usage.ts';

/** Static editor headers Copilot expects; pi-ai adds the dynamic ones (D7). */
const COPILOT_HEADERS = {
  'User-Agent': COPILOT_USER_AGENT,
  ...COPILOT_EDITOR_HEADERS,
};
/** pi-ai thinking levels in ascending order; advertised efforts outside this set are dropped (D12). */
const THINKING_LEVELS: readonly ThinkingLevel[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];
/** Public adaptive effort values: `minimal` is budget-only, not an Anthropic effort. */
const ANTHROPIC_ADAPTIVE_EFFORTS: readonly AnthropicEffort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];
/** Request ceiling when Copilot does not advertise `max_output_tokens`. */
export const FALLBACK_MAX_TOKENS = 16_384;

const ALWAYS_ADAPTIVE_SINCE = new Map<string, readonly [number, number]>([
  ['sonnet', [5, 5]],
  ['opus', [5, 5]],
  ['fable', [5, 0]],
]);

/** Exact older IDs that support adaptive thinking but can still turn it off. */
const OPTIONAL_ADAPTIVE_IDS = new Set([
  'claude-haiku-5.5',
  'claude-opus-4.7',
  'claude-opus-4.8',
  'claude-opus-5',
  'claude-sonnet-4.6',
  'claude-sonnet-5',
]);

/** Compatibility heuristic for Messages only; see README §Thinking compatibility. */
export function anthropicThinkingPolicy(
  id: string,
  protocol: CatalogProtocol,
): 'adaptive' | 'always-adaptive' | undefined {
  if (protocol !== 'anthropic-messages') {
    return undefined;
  }
  const match = /^claude-([a-z]+)-([1-9]\d*)(?:\.(0|[1-9]\d*))?$/.exec(id);
  if (match) {
    const [, family = '', major, minor = '0'] = match;
    const threshold = ALWAYS_ADAPTIVE_SINCE.get(family);
    if (threshold) {
      const [minMajor, minMinor] = threshold;
      const majorVersion = Number(major);
      if (
        majorVersion > minMajor ||
        (majorVersion === minMajor && Number(minor) >= minMinor)
      ) {
        return 'always-adaptive';
      }
    }
  }
  return OPTIONAL_ADAPTIVE_IDS.has(id) ? 'adaptive' : undefined;
}

export type SelectableModel = SupportedCatalogModel | AutoCatalogModel;

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Advertised efforts supported by this transport's thinking policy, in pi-ai order (never invented). */
function supportedEfforts(
  model: Pick<SupportedCatalogModel, 'id' | 'protocol' | 'reasoningEfforts'>,
): readonly ThinkingLevel[] {
  const levels =
    anthropicThinkingPolicy(model.id, model.protocol) === undefined
      ? THINKING_LEVELS
      : ANTHROPIC_ADAPTIVE_EFFORTS;
  return levels.filter((level) => model.reasoningEfforts.includes(level));
}

export function modelInfo(
  model: SelectableModel,
  vision: boolean,
): LlmModelInfo {
  return {
    provider: BRIDGE_PROVIDER,
    id: model.id,
    name: model.name,
    inputModalities: model.input.filter((input) => input !== 'image' || vision),
  };
}

export function resolvedInfo(
  model: SelectableModel,
  vision: boolean,
): LlmResolvedModelInfo {
  const efforts = model.protocol === undefined ? [] : supportedEfforts(model);
  return {
    ...modelInfo(model, vision),
    ...(model.contextWindow === undefined
      ? {}
      : {context: {contextWindow: model.contextWindow}}),
    ...(efforts.length === 0
      ? {}
      : {
          reasoning: {
            efforts: efforts.map((level) => ({
              id: ReasoningEffortId(level),
              name: capitalize(level),
            })),
          },
        }),
  };
}

export function piModel(
  model: SupportedCatalogModel,
  baseUrl: string,
): Model<CatalogProtocol> {
  const efforts = supportedEfforts(model);
  const thinking = anthropicThinkingPolicy(model.id, model.protocol);
  return {
    id: model.id,
    name: model.name,
    api: model.protocol,
    provider: 'github-copilot',
    baseUrl,
    input: [...model.input],
    cost: ZERO_COST,
    headers: {...COPILOT_HEADERS},
    reasoning: efforts.length > 0 || thinking === 'always-adaptive',
    ...(thinking === undefined ? {} : {compat: {forceAdaptiveThinking: true}}),
    // Unadvertised levels map to `null` so pi-ai never clamps onto an invented level.
    thinkingLevelMap: Object.fromEntries(
      THINKING_LEVELS.map((level) => [
        level,
        efforts.includes(level) ? level : null,
      ]),
    ),
    contextWindow: model.contextWindow ?? 0,
    maxTokens: model.maxOutputTokens ?? FALLBACK_MAX_TOKENS,
  };
}

export function requestedReasoning(
  options: GenerateOptions,
  model: SupportedCatalogModel,
): ThinkingLevel | undefined {
  if (options.reasoningEffort === undefined) {
    return undefined;
  }
  const level = supportedEfforts(model).find(
    (entry) => entry === String(options.reasoningEffort),
  );
  if (level === undefined) {
    throw new LlmError(
      `Model "${model.id}" does not support reasoning effort "${options.reasoningEffort}"`,
      'UNSUPPORTED_REASONING_EFFORT',
    );
  }
  return level;
}
