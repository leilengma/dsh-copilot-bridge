import {
  fileHandleText,
  LlmError,
  offloadedImageText,
  textOnlyImageText,
} from '@deepseek-ai/dsh-llm';
import {
  type ContentBlock,
  type GenerateOptions,
  type ImageBlock,
  type ToolSchema,
} from '@deepseek-ai/dsh-llm';
import {
  type AssistantMessage as PiAssistantMessage,
  type ImageContent,
  type Message as PiMessage,
  type TextContent,
  type Tool,
  type ToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import {normalizeContext} from '@earendil-works/pi-ai/utils/transcript';
import {type SupportedCatalogModel} from '../../copilot/live-catalog.ts';
import {emptyUsage} from './usage.ts';

/** Reference to image bytes supplied by the Harness attachment service. */
export type ImageAttachment = ImageBlock['attachment'];

export type ImageLoader = (
  ref: ImageAttachment,
  signal?: AbortSignal,
) => Promise<{readonly data: string; readonly mimeType: string}>;

function parseArguments(raw: string): ToolCall['arguments'] {
  try {
    const value: unknown = JSON.parse(raw);
    // Parsing guarantees JSON values; only the top-level object needs checking.
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as ToolCall['arguments'])
      : {};
  } catch {
    return {};
  }
}

/** pi-ai assistant message captured in our own `finish.replayState`, if it fits this model. */
function replayed(
  source: unknown,
  model: SupportedCatalogModel,
): PiAssistantMessage | undefined {
  const replay = (source as {replayState?: {response?: unknown}} | undefined)
    ?.replayState?.response;
  if (typeof replay !== 'object' || replay === null) {
    return undefined;
  }
  const message = replay as Partial<PiAssistantMessage>;
  return message.role === 'assistant' &&
    message.provider === 'github-copilot' &&
    message.api === model.protocol &&
    message.model === model.id &&
    Array.isArray(message.content)
    ? (message as PiAssistantMessage)
    : undefined;
}

export function textOf(content: readonly ContentBlock[]) {
  return content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
}

function toTool(tool: ToolSchema): Tool {
  return {
    name: tool.name,
    description: tool.description,
    // Harness supplies JSON Schema; pi-ai passes it through to the provider.
    parameters: tool.parameters as Tool['parameters'],
  };
}

function assistantContent(
  content: readonly ContentBlock[],
): Array<TextContent | ToolCall> {
  return content.flatMap((block): Array<TextContent | ToolCall> => {
    switch (block.type) {
      case 'text':
        return [{type: 'text', text: block.text}];
      case 'tool-call':
        return [
          {
            type: 'toolCall',
            id: block.id,
            name: block.name,
            arguments: parseArguments(block.arguments),
          },
        ];
      default:
        return [];
    }
  });
}

export async function toContext(
  options: GenerateOptions,
  model: SupportedCatalogModel,
  loadImage: ImageLoader | undefined,
): Promise<TranscriptContext> {
  const vision = model.input.includes('image');
  const toolNames = new Map<string, string>();
  const system: string[] = options.system ? [options.system] : [];
  const messages: PiMessage[] = [];
  let leading = true;

  async function parts(
    content: readonly ContentBlock[],
  ): Promise<Array<TextContent | ImageContent>> {
    const result: Array<TextContent | ImageContent> = [];
    for (const block of content) {
      if (block.type === 'text') {
        result.push({type: 'text', text: block.text});
      } else if (block.type === 'file') {
        result.push({
          type: 'text',
          text: fileHandleText(block.attachment, undefined),
        });
      } else if (block.type === 'image') {
        if (block.offloaded) {
          result.push({
            type: 'text',
            text: offloadedImageText(block.attachment),
          });
        } else if (!vision) {
          result.push({
            type: 'text',
            text: textOnlyImageText(block.attachment),
          });
        } else {
          if (!loadImage) {
            throw new LlmError(
              'Image input is not available for this route',
              'UNSUPPORTED_CONTENT',
            );
          }
          const image = await loadImage(block.attachment, options.signal);
          result.push({
            type: 'image',
            data: image.data,
            mimeType: image.mimeType,
          });
        }
      }
    }
    return result;
  }

  for (const message of options.messages) {
    const timestamp = Date.now();
    if (message.role === 'system' || message.role === 'developer') {
      const text = textOf(message.content);
      if (leading && message.role === 'system') {
        if (text) {
          system.push(text);
        }
      } else if (text) {
        messages.push({role: 'system', content: text, timestamp});
      }
      continue;
    }
    leading = false;
    if (message.role === 'user') {
      messages.push({
        role: 'user',
        content: await parts(message.content),
        timestamp,
      });
    } else if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'tool-call') {
          toolNames.set(block.id, block.name);
        }
      }
      const replay = replayed(message.source, model);
      if (replay) {
        messages.push(replay);
        continue;
      }
      const content = assistantContent(message.content);
      messages.push({
        role: 'assistant',
        content,
        api: model.protocol,
        provider: 'github-copilot',
        model: model.id,
        usage: emptyUsage(),
        stopReason: content.some((block) => block.type === 'toolCall')
          ? 'toolUse'
          : 'stop',
        timestamp,
      });
    } else if (message.role === 'tool') {
      messages.push({
        role: 'toolResult',
        toolCallId: message.toolCallId,
        toolName: toolNames.get(message.toolCallId) ?? '',
        content: await parts(message.content),
        isError: message.isError === true,
        timestamp,
      });
    }
  }
  return normalizeContext({
    messages,
    systemPrompt: system.join('\n\n'),
    tools: (options.tools ?? []).map(toTool),
  });
}
