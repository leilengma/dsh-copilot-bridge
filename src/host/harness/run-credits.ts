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
  sessionTotal: viewSchema,
  inheritedEventCount: z.int().nonnegative(),
  current: z
    .object({
      turn: z.int().nonnegative(),
      sawBridge: z.boolean(),
      incomplete: z.boolean(),
      total: nanoAiu.nullable(),
    })
    .nullable(),
});
type RunCreditsState = z.infer<typeof stateSchema>;

function accumulate(
  previous: RunCredits | null,
  amount: number | null,
  incomplete: boolean,
): RunCredits {
  const known =
    previous?.kind === 'unavailable' ? undefined : previous?.nanoAiu;
  if (amount === null && known === undefined) {
    return {kind: 'unavailable'};
  }
  const sum = (known ?? 0) + (amount ?? 0);
  if (!isNanoAiu(sum)) {
    // Keep the known subtotal rather than reporting an imprecise sum.
    return {kind: 'partial', nanoAiu: known ?? 0};
  }
  return {
    kind:
      incomplete ||
      previous?.kind === 'partial' ||
      previous?.kind === 'unavailable'
        ? 'partial'
        : 'reported',
    nanoAiu: sum,
  };
}

/** Count settled bridge calls in this session, not calls copied from a fork parent. */
export const runCreditsProjection = {
  key: RUN_CREDITS_KEY,
  stateSchema,
  stateVersion: 2,
  init: (_header, inheritedEventCount): RunCreditsState => ({
    sessionTotal: null,
    inheritedEventCount,
    current: null,
  }),
  apply(state, event) {
    if (event.seq < state.inheritedEventCount) {
      return state;
    }
    if (event.type === 'turn/start') {
      return {
        ...state,
        current: {
          turn: event.data.turn,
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
          return state;
        }
        const amount = copilotReplayNanoAiu(source.replayState);
        const total =
          amount === undefined ? undefined : (current.total ?? 0) + amount;
        const valid = isNanoAiu(total);
        return {
          ...state,
          current: {
            ...current,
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
        if (!current.sawBridge || kind === 'forked') {
          return {...state, current: null};
        }
        const incomplete =
          current.incomplete || (kind !== 'completed' && kind !== 'max-tokens');
        return {
          ...state,
          sessionTotal: accumulate(
            state.sessionTotal,
            current.total,
            incomplete,
          ),
          current: null,
        };
      }
      default:
        return state;
    }
  },
  wire: {viewSchema, view: (state) => state.sessionTotal, summary: false},
} satisfies ProjectionDefinition<typeof RUN_CREDITS_KEY, RunCreditsState>;
