import type {SessionProjectionSummaryExcluded} from '@deepseek-ai/dsh-session-projection/types';

export const RUN_CREDITS_KEY = 'copilotBridgeRunCredits';
export const NANO_AIU_PER_CREDIT = 1_000_000_000;

export type RunCredits =
  | {readonly kind: 'reported' | 'partial'; readonly nanoAiu: number}
  | {readonly kind: 'unavailable'};

export interface SessionCredits {
  readonly sessionTotal: RunCredits | null;
  readonly byMessageId: Readonly<Partial<Record<string, RunCredits>>>;
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    [RUN_CREDITS_KEY]: SessionProjectionSummaryExcluded<SessionCredits>;
  }
}
