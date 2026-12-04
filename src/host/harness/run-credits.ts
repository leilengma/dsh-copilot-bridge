import type {ProjectionDefinition} from '@deepseek-ai/dsh-session-projection';
import {z} from 'zod';
import {BRIDGE_PROVIDER} from '../../shared/contract.ts';
import {RUN_CREDITS_KEY, type RunCredits} from '../../shared/run-credits.ts';
import {isNanoAiu} from '../copilot/copilot-billing.ts';
import {copilotReplayNanoAiu} from './llmAdapter/replay.ts';

const nanoAiu = z.int().nonnegative();
const viewSchema = z
  .union([
    z.object({kind: z.enum(['reported', 'partial']), nanoAiu}),
    z.object({kind: z.literal('unavailable')}),
  ])
  .nullable();
const stateSchema = z.object({
  lastRun: viewSchema,
  current: z
    .object({
      turn: z.int().nonnegative(),
      sawResponse: z.boolean(),
      sawBridge: z.boolean(),
      incomplete: z.boolean(),
      total: nanoAiu.nullable(),
    })
    .nullable(),
});
type RunCreditsState = z.infer<typeof stateSchema>;

/** Fold committed session events, so each chat restores its own last run. */
export const runCreditsProjection = {
  key: RUN_CREDITS_KEY,
  stateSchema,
  stateVersion: 1,
  init: (): RunCreditsState => ({lastRun: null, current: null}),
  apply(state, event) {
    if (event.type === 'turn/start') {
      return {
        ...state,
        current: {
          turn: event.data.turn,
          sawResponse: false,
          sawBridge: false,
          incomplete: false,
          total: null,
        },
      };
    }
    const {current} = state;
    if (current === null) {
      return state;
    }
    switch (event.type) {
      case 'assistant/message': {
        if (event.data.turn !== current.turn || event.surfaceOp !== 'append') {
          return state;
        }
        const {source} = event.data.message;
        if (source.provider !== BRIDGE_PROVIDER) {
          return current.sawResponse
            ? state
            : {...state, current: {...current, sawResponse: true}};
        }
        const amount = copilotReplayNanoAiu(source.replayState);
        const total =
          amount === undefined ? undefined : (current.total ?? 0) + amount;
        const valid = isNanoAiu(total);
        return {
          ...state,
          current: {
            ...current,
            sawResponse: true,
            sawBridge: true,
            incomplete:
              current.incomplete || !valid || event.data.interrupted === true,
            total: valid ? total : current.total,
          },
        };
      }
      case 'assistant/attempt':
        // An unsettled model response may have consumed credits without returning usage.
        return event.data.turn !== current.turn || current.incomplete
          ? state
          : {...state, current: {...current, incomplete: true}};
      case 'turn/end': {
        if (event.data.turn !== current.turn) {
          return state;
        }
        const {kind} = event.data.reason;
        let lastRun: RunCredits | null = state.lastRun;
        if (current.sawResponse && kind !== 'forked') {
          const partial =
            current.incomplete ||
            (kind !== 'completed' && kind !== 'max-tokens');
          lastRun = !current.sawBridge
            ? null
            : current.total === null
              ? {kind: 'unavailable'}
              : {
                  kind: partial ? 'partial' : 'reported',
                  nanoAiu: current.total,
                };
        }
        return {lastRun, current: null};
      }
      default:
        return state;
    }
  },
  wire: {viewSchema, view: (state) => state.lastRun, summary: false},
} satisfies ProjectionDefinition<typeof RUN_CREDITS_KEY, RunCreditsState>;
