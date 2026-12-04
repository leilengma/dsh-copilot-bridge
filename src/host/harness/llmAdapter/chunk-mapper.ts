import {ToolCallId} from '@deepseek-ai/dsh-llm';
import {
  type FinishReason,
  type ReplayEnvelope,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm';
import {
  type AssistantMessage as PiAssistantMessage,
  type AssistantMessageEvent,
} from '@earendil-works/pi-ai';
import {emptyUsage, mapUsage} from './usage.ts';
import {failureOf} from './request-errors.ts';
import {copilotReplay} from './replay.ts';

/** Maps one pi-ai event stream onto Harness chunks by `contentIndex`. */
export class ChunkMapper {
  private readonly toolIds = new Map<number, ToolCallId>();
  private blocks = 0;
  private malformedTool = false;

  map(
    event: AssistantMessageEvent,
    aborted: () => boolean,
    status: () => number | undefined,
    nanoAiu: number | undefined,
  ): StreamChunk[] {
    switch (event.type) {
      case 'text_start':
        return [
          {type: 'block-start', index: event.contentIndex, blockType: 'text'},
        ];
      case 'text_delta':
        return [
          {type: 'text-delta', index: event.contentIndex, text: event.delta},
        ];
      case 'text_end':
        this.blocks++;
        return [
          {
            type: 'block-end',
            index: event.contentIndex,
            block: {type: 'text', text: event.content},
          },
        ];
      case 'thinking_start':
        return [
          {
            type: 'block-start',
            index: event.contentIndex,
            blockType: 'reasoning',
          },
        ];
      case 'thinking_delta':
        return [
          {
            type: 'reasoning-delta',
            index: event.contentIndex,
            text: event.delta,
          },
        ];
      case 'thinking_end':
        this.blocks++;
        return [
          {
            type: 'block-end',
            index: event.contentIndex,
            block: {type: 'reasoning', text: event.content},
          },
        ];
      case 'toolcall_start': {
        const call = event.partial.content[event.contentIndex];
        const id = ToolCallId(
          call?.type === 'toolCall' ? call.id : `call_${event.contentIndex}`,
        );
        this.toolIds.set(event.contentIndex, id);
        return [
          {
            type: 'block-start',
            index: event.contentIndex,
            blockType: 'tool-call',
          },
        ];
      }
      case 'toolcall_delta': {
        const call = event.partial.content[event.contentIndex];
        const id =
          this.toolIds.get(event.contentIndex) ??
          ToolCallId(
            call?.type === 'toolCall' ? call.id : `call_${event.contentIndex}`,
          );
        return [
          {
            type: 'tool-call-delta',
            index: event.contentIndex,
            id,
            ...(call?.type === 'toolCall' && call.name
              ? {name: call.name}
              : {}),
            argumentsDelta: event.delta,
          },
        ];
      }
      case 'toolcall_end':
        if (event.toolCall.argumentsError) {
          this.malformedTool = true;
          return [];
        }
        this.blocks++;
        return [
          {
            type: 'block-end',
            index: event.contentIndex,
            block: {
              type: 'tool-call',
              id: ToolCallId(event.toolCall.id),
              name: event.toolCall.name,
              arguments: JSON.stringify(event.toolCall.arguments),
            },
          },
        ];
      case 'done':
        return [
          {type: 'usage', usage: mapUsage(event.message.usage)},
          {type: 'finish', ...this.finish(event.message, nanoAiu)},
        ];
      case 'error': {
        const failure = failureOf(
          event.error.errorMessage ?? '',
          status(),
          event.reason === 'aborted' || aborted(),
        );
        const reason: FinishReason =
          failure.code === 'ABORTED'
            ? {kind: 'aborted', failure}
            : {kind: 'error', failure};
        return [
          {type: 'usage', usage: mapUsage(event.error.usage ?? emptyUsage())},
          {type: 'finish', reason},
        ];
      }
      default:
        return [];
    }
  }

  private finish(
    message: PiAssistantMessage,
    nanoAiu: number | undefined,
  ): {
    reason: FinishReason;
    replayState?: ReplayEnvelope;
  } {
    const replayState = copilotReplay(message, nanoAiu);
    if (message.stopReason === 'length') {
      return {reason: {kind: 'max-tokens'}, replayState};
    }
    if (this.malformedTool) {
      return {
        reason: {
          kind: 'error',
          failure: {
            message: 'Copilot returned malformed tool arguments',
            code: 'MALFORMED_RESPONSE',
          },
        },
      };
    }
    if (message.stopReason === 'toolUse') {
      return {reason: {kind: 'tool-calls'}, replayState};
    }
    if (this.blocks === 0) {
      return {
        reason: {
          kind: 'error',
          failure: {
            message: 'Copilot returned an empty response',
            code: 'EMPTY_RESPONSE',
          },
        },
      };
    }
    return {reason: {kind: 'stop'}, replayState};
  }
}
