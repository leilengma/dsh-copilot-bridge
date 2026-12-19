import {LlmError, resolveRetryPolicy} from '@deepseek-ai/dsh-llm';
import type {
  GenerateOptions,
  PreparedAdapterCall,
  StreamChunk,
} from '@deepseek-ai/dsh-llm';
import type {
  PiAiAdapter,
  ResolvedPiAiProviderProfile,
} from '@deepseek-ai/dsh-llm-pi-ai';
import {
  createProvider,
  defaultProviderAuthContext,
  InMemoryCredentialStore,
  type ProviderStreams,
} from '@earendil-works/pi-ai';
import * as anthropicMessages from '@earendil-works/pi-ai/api/anthropic-messages';
import * as openAIResponses from '@earendil-works/pi-ai/api/openai-responses';
import {BRIDGE_PROVIDER} from '../../../shared/contract.ts';
import type {AccessToken} from '../../auth/access-token.ts';
import type {CatalogSnapshot} from '../../copilot/live-catalog.ts';
import {piModel, type SelectableModel} from './model-mapping.ts';
import {aborted, failureOf, waitFor} from './request-errors.ts';

export function usesStockProtocol(model: SelectableModel): boolean {
  return (
    model.protocol === 'openai-responses' ||
    model.protocol === 'anthropic-messages'
  );
}

/** Dispatch under the bridge route, but keep Pi's Copilot wire behavior. */
function copilotWire(api: ProviderStreams): ProviderStreams {
  const fetch: typeof globalThis.fetch = (input, init) =>
    globalThis.fetch(input, {...init, redirect: 'error'});
  return {
    stream: (model, context, options) =>
      api.stream({...model, provider: 'github-copilot'}, context, {
        ...options,
        fetch,
      }),
    streamSimple: (model, context, options) =>
      api.streamSimple({...model, provider: 'github-copilot'}, context, {
        ...options,
        fetch,
      }),
  };
}

function profileFor(
  snapshot: CatalogSnapshot,
  token: AccessToken,
): ResolvedPiAiProviderProfile {
  const displayName = 'GitHub Copilot Bridge';
  const models = snapshot.models.flatMap((model) =>
    model.supported && usesStockProtocol(model)
      ? [
          {
            ...piModel(model, token.baseUrl),
            provider: BRIDGE_PROVIDER,
            input: ['text' as const],
          },
        ]
      : [],
  );
  return {
    provider: BRIDGE_PROVIDER,
    displayName,
    piProvider: createProvider({
      id: BRIDGE_PROVIDER,
      name: displayName,
      models,
      auth: {
        apiKey: {
          name: displayName,
          async resolve() {
            if (token.signal.aborted) {
              throw aborted();
            }
            return {auth: {apiKey: token.token}};
          },
        },
      },
      api: {
        'openai-responses': copilotWire(openAIResponses),
        'anthropic-messages': copilotWire(anthropicMessages),
      },
    }),
    modelErrors: new Map(),
    configuredMaxTokens: new Map(),
    transport: 'sse',
    streamIdleTimeoutMs: 300_000,
    // Required stock profile defaults; the candidate advertises text input only.
    requestImagePixelBudget: 2048 * 2048,
    requestImageMaxBytes: 1024 * 1024,
    maxRequestImageBytes: 20 * 1024 * 1024,
    maxRequestImages: 50,
    imageOffloadCountQuantum: 10,
    retryPolicy: resolveRetryPolicy(
      {mode: 'normal', maxRetries: 0},
      BRIDGE_PROVIDER,
    ),
  };
}

/** Keeps stock dispatch generations separate from the bridge's live picker. */
export class StockCopilot {
  private adapter?: Promise<PiAiAdapter>;
  private snapshot: CatalogSnapshot | undefined;
  private accountSignal: AbortSignal | undefined;
  private profiles = new Map<string, ResolvedPiAiProviderProfile>();

  private readonly clear = () => {
    this.snapshot = undefined;
    this.accountSignal = undefined;
    this.profiles = new Map();
  };

  async prepareCall(
    snapshot: CatalogSnapshot,
    token: AccessToken,
    model: string,
    signal?: AbortSignal,
  ): Promise<PreparedAdapterCall> {
    const binding = signal
      ? AbortSignal.any([signal, token.signal])
      : token.signal;
    if (binding.aborted) {
      throw aborted();
    }
    // Default installations never load the optional Harness adapter package.
    this.adapter ??= import('@deepseek-ai/dsh-llm-pi-ai').then(
      ({PiAiAdapter}) =>
        new PiAiAdapter({
          profiles: () => this.profiles,
          resolveApiKey: async () => undefined,
          auth: {
            credentials: new InMemoryCredentialStore(),
            authContext: defaultProviderAuthContext(),
          },
        }),
      () => {
        throw new LlmError(
          'The experimental Copilot route requires the Harness llm-pi-ai package',
          'INVALID_CONFIG',
        );
      },
    );
    const adapter = await waitFor(this.adapter, binding);
    if (binding.aborted) {
      throw aborted();
    }
    if (this.snapshot !== snapshot) {
      this.profiles = new Map([[BRIDGE_PROVIDER, profileFor(snapshot, token)]]);
      this.snapshot = snapshot;
    }
    if (this.accountSignal !== token.signal) {
      this.accountSignal?.removeEventListener('abort', this.clear);
      this.accountSignal = token.signal;
      token.signal.addEventListener('abort', this.clear, {once: true});
    }
    // The stock adapter captures the current map synchronously in prepareCall.
    const prepared = await adapter.prepareCall(BRIDGE_PROVIDER, model, binding);
    return {
      model: prepared.model,
      stream: (options) => this.stream(prepared, options, token.signal),
    };
  }

  private async *stream(
    prepared: PreparedAdapterCall,
    options: GenerateOptions,
    account: AbortSignal,
  ): AsyncIterable<StreamChunk> {
    const signal = options.signal
      ? AbortSignal.any([options.signal, account])
      : account;
    if (signal.aborted) {
      throw aborted();
    }
    for await (const chunk of prepared.stream({...options, signal})) {
      if (signal.aborted) {
        throw aborted();
      }
      // Upstream error bodies can contain secrets. Keep only owned diagnostics.
      if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
        const {failure} = chunk.reason;
        const safe = failureOf(failure.message, failure.status, false);
        yield {
          ...chunk,
          reason: {
            kind: 'error',
            failure: {
              ...safe,
              code: safe.code === 'PI_AI_ERROR' ? failure.code : safe.code,
            },
          },
        };
      } else {
        yield chunk;
      }
    }
  }
}
