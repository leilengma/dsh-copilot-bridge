import type {ProjectionDefinition} from '@deepseek-ai/dsh-session-projection';
import {z} from 'zod';
import {BRIDGE_PROVIDER} from '../../shared/contract.ts';
import {RUN_CREDITS_KEY, type RunCredits} from '../../shared/run-credits.ts';
import {isNanoAiu} from '../copilot/copilot-billing.ts';
import {copilotReplayNanoAiu} from './llmAdapter/replay.ts';

const nanoAiu = z.int().nonnegative();
const readingSchema = z.union([
  z.object({kind: z.enum(['reported', 'partial']), nanoAiu}),
  z.object({kind: z.literal('unavailable')}),
]);
const viewSchema = z.object({
  sessionTotal: readingSchema.nullable(),
  byMessageId: z.record(z.string(), readingSchema),
});
const stateSchema = z.object({
  readings: viewSchema,
  inheritedEventCount: z.int().nonnegative(),
  current: z
    .object({
      turn: z.int().nonnegative(),
      sawBridge: z.boolean(),
      incomplete: z.boolean(),
      total: nanoAiu.nullable(),
      closingMessageId: z.string().optional(),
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
  stateVersion: 3,
  init: (_header, inheritedEventCount): RunCreditsState => ({
    readings: {sessionTotal: null, byMessageId: {}},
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
        const {source, content, id} = event.data.message;
        // Harness places assistant actions on the last finalized message with text.
        const closingMessageId = content.some(
          (block) => block.type === 'text' && block.text.trim() !== '',
        )
          ? id
          : current.closingMessageId;
        if (source.provider !== BRIDGE_PROVIDER) {
          return closingMessageId === current.closingMessageId
            ? state
            : {
                ...state,
                current: {...current, closingMessageId},
              };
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
            closingMessageId,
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
        const {closingMessageId} = current;
        const {byMessageId, sessionTotal} = state.readings;
        return {
          ...state,
          readings: {
            sessionTotal: accumulate(sessionTotal, current.total, incomplete),
            byMessageId:
              closingMessageId === undefined
                ? byMessageId
                : {
                    ...byMessageId,
                    [closingMessageId]: accumulate(
                      null,
                      current.total,
                      incomplete,
                    ),
                  },
          },
          current: null,
        };
      }
      default:
        return state;
    }
  },
  wire: {viewSchema, view: (state) => state.readings, summary: false},
} satisfies ProjectionDefinition<typeof RUN_CREDITS_KEY, RunCreditsState>;
