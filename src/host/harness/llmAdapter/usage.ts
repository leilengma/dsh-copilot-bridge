import {type TokenUsage} from '@deepseek-ai/dsh-llm';
import {type Usage} from '@earendil-works/pi-ai';

export const ZERO_COST = {input: 0, output: 0, cacheRead: 0, cacheWrite: 0};

export function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {...ZERO_COST, total: 0},
  };
}

export function mapUsage(usage: Usage): TokenUsage {
  return {
    inputTokens: usage.input,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens,
    ...(usage.cacheRead > 0 ? {cacheReadTokens: usage.cacheRead} : {}),
    ...(usage.cacheWrite > 0 ? {cacheWriteTokens: usage.cacheWrite} : {}),
  };
}
