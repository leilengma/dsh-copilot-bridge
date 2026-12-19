import type {ReplayEnvelope} from '@deepseek-ai/dsh-llm';
import type {AssistantMessage} from '@earendil-works/pi-ai';
import {isNanoAiu} from '../../copilot/copilot-billing.ts';

export function copilotReplay(
  message: AssistantMessage,
  nanoAiu: number | undefined,
): ReplayEnvelope {
  // Preserve the assistant message shape so older bridge versions can still replay it.
  return withCopilotNanoAiu({response: message}, nanoAiu);
}

/** Record the bridge's credit reading beside a stock adapter's own replay state. */
export function withCopilotNanoAiu(
  state: ReplayEnvelope,
  nanoAiu: number | undefined,
): ReplayEnvelope {
  const {response} = state;
  return nanoAiu === undefined ||
    typeof response !== 'object' ||
    response === null
    ? state
    : {...state, response: {...response, copilotNanoAiu: nanoAiu}};
}

function replayResponse(state: unknown): unknown {
  return typeof state === 'object' && state !== null && 'response' in state
    ? state.response
    : undefined;
}

export function copilotReplayNanoAiu(state: unknown): number | undefined {
  const response = replayResponse(state);
  return typeof response === 'object' &&
    response !== null &&
    'copilotNanoAiu' in response &&
    isNanoAiu(response.copilotNanoAiu)
    ? response.copilotNanoAiu
    : undefined;
}
