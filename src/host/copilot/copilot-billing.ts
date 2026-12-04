import type {CatalogProtocol} from './live-catalog.ts';

export function isNanoAiu(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** Read GitHub's per-request billing field, not the SDK's token or cost data. */
export function copilotNanoAiu(
  protocol: CatalogProtocol,
  event: unknown,
): number | undefined {
  const type = field(event, 'type');
  let usage: unknown;
  switch (protocol) {
    case 'openai-completions':
      usage = field(field(event, 'usage'), 'copilot_usage');
      break;
    case 'openai-responses':
      if (type === 'response.completed' || type === 'response.incomplete') {
        usage = field(event, 'copilot_usage');
      }
      break;
    case 'anthropic-messages':
      if (type === 'message_delta') {
        usage = field(event, 'copilot_usage');
      }
      break;
  }
  const amount = field(usage, 'total_nano_aiu');
  return isNanoAiu(amount) ? amount : undefined;
}
