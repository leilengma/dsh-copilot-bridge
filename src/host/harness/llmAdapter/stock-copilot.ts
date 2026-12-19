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
import {
  BRIDGE_PROVIDER,
  type CopilotAutoTier,
} from '../../../shared/contract.ts';
import type {AccessToken} from '../../auth/access-token.ts';
import type {
  AutoCatalogModel,
  CatalogSnapshot,
  SupportedCatalogModel,
} from '../../copilot/live-catalog.ts';
import {
  assertAutoInferenceOrigin,
  assertAutoSelectionFresh,
  autoInferenceHeaders,
  autoMaxTokens,
  selectAuto,
} from './auto-routing.ts';
import {piModel, type SelectableModel} from './model-mapping.ts';
import {aborted, failureOf, waitFor} from './request-errors.ts';

export function usesStockProtocol(model: SelectableModel): boolean {
  return (
    model.protocol === 'openai-responses' ||
    model.protocol === 'anthropic-messages'
  );
}

type BeforeSend = (input: Parameters<typeof globalThis.fetch>[0]) => void;
type StockAdapterOptions = ConstructorParameters<typeof PiAiAdapter>[0];

/** Dispatch under the bridge route, but keep Pi's Copilot wire behavior. */
function copilotWire(
  api: ProviderStreams,
  beforeSend?: BeforeSend,
): ProviderStreams {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    beforeSend?.(input);
    return globalThis.fetch(input, {...init, redirect: 'error'});
  };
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
  models: readonly SupportedCatalogModel[],
  token: AccessToken,
  beforeSend?: BeforeSend,
): ResolvedPiAiProviderProfile {
  const displayName = 'GitHub Copilot Bridge';
  return {
    provider: BRIDGE_PROVIDER,
    displayName,
    piProvider: createProvider({
      id: BRIDGE_PROVIDER,
      name: displayName,
      models: models.map((model) => ({
        ...piModel(model, token.baseUrl),
        provider: BRIDGE_PROVIDER,
        input: ['text'],
      })),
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
        'openai-responses': copilotWire(openAIResponses, beforeSend),
        'anthropic-messages': copilotWire(anthropicMessages, beforeSend),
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
  private adapterClass?: Promise<typeof PiAiAdapter>;
  private adapter?: PiAiAdapter;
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
    const binding = accountBinding(token, signal);
    checkActive(binding);
    const Adapter = await this.loadAdapter(binding);
    checkActive(binding);
    if (this.snapshot !== snapshot) {
      const models = snapshot.models.filter(
        (model): model is SupportedCatalogModel =>
          model.supported && usesStockProtocol(model),
      );
      this.profiles = new Map([[BRIDGE_PROVIDER, profileFor(models, token)]]);
      this.snapshot = snapshot;
    }
    if (this.accountSignal !== token.signal) {
      this.accountSignal?.removeEventListener('abort', this.clear);
      this.accountSignal = token.signal;
      token.signal.addEventListener('abort', this.clear, {once: true});
    }
    this.adapter ??= new Adapter(stockConfig(() => this.profiles));
    // The stock adapter captures the current map synchronously in prepareCall.
    const prepared = await this.adapter.prepareCall(
      BRIDGE_PROVIDER,
      model,
      binding,
    );
    return {
      model: prepared.model,
      stream: (options) =>
        this.stream(prepared, options, accountBinding(token, options.signal)),
    };
  }

  async *streamAuto(
    auto: AutoCatalogModel,
    token: AccessToken,
    options: GenerateOptions,
    tier: CopilotAutoTier | undefined,
  ): AsyncIterable<StreamChunk> {
    const signal = accountBinding(token, options.signal);
    checkActive(signal);
    if (options.stop !== undefined) {
      throw new LlmError(
        'The stock Copilot route does not support GenerateOptions.stop',
        'UNSUPPORTED_OPTION',
      );
    }
    const Adapter = await this.loadAdapter(signal);
    checkActive(signal);
    const {model, sessionToken, expiresAt} = await waitFor(
      selectAuto({...options, signal}, auto, token, false, tier),
      signal,
    );
    checkActive(signal);
    if (!usesStockProtocol(model)) {
      throw new LlmError(
        'Copilot Auto selected a model that is not supported on the stock route; choose a model manually',
        'MODEL_UNSUPPORTED',
      );
    }
    const profile = profileFor([model], token, (input) => {
      checkActive(signal);
      assertAutoSelectionFresh(expiresAt);
      assertAutoInferenceOrigin(input, token.baseUrl);
    });
    const profiles = new Map([[BRIDGE_PROVIDER, profile]]);
    // Never put Auto's credential or headers in the shared concrete-model adapter.
    const adapter = new Adapter({
      ...stockConfig(() => profiles),
      async resolveApiKey() {
        checkActive(signal);
        return token.token;
      },
      prepareHeaders(_request, headers) {
        checkActive(signal);
        for (const [name, value] of Object.entries(
          autoInferenceHeaders(sessionToken),
        )) {
          headers.set(name, value);
        }
        return headers;
      },
    });
    const prepared = await adapter.prepareCall(
      BRIDGE_PROVIDER,
      model.id,
      signal,
    );
    yield* this.stream(
      prepared,
      {
        ...options,
        provider: BRIDGE_PROVIDER,
        model: model.id,
        maxTokens: autoMaxTokens(auto, model, options.maxTokens),
      },
      signal,
    );
  }

  private loadAdapter(signal: AbortSignal): Promise<typeof PiAiAdapter> {
    // Default installations never load the optional Harness adapter package.
    this.adapterClass ??= import('@deepseek-ai/dsh-llm-pi-ai').then(
      ({PiAiAdapter}) => PiAiAdapter,
      () => {
        throw new LlmError(
          'The experimental Copilot route requires the Harness llm-pi-ai package',
          'INVALID_CONFIG',
        );
      },
    );
    return waitFor(this.adapterClass, signal);
  }

  private async *stream(
    prepared: PreparedAdapterCall,
    options: GenerateOptions,
    signal: AbortSignal,
  ): AsyncIterable<StreamChunk> {
    checkActive(signal);
    const iterator = prepared
      .stream({...options, signal})
      [Symbol.asyncIterator]();
    let usage: Extract<StreamChunk, {type: 'usage'}> | undefined;
    try {
      while (true) {
        checkActive(signal);
        // Passing the signal to fetch is not enough: a body read may remain pending.
        const result = await waitFor(iterator.next(), signal);
        checkActive(signal);
        if (result.done) {
          return;
        }
        const chunk = result.value;
        if (chunk.type === 'usage') {
          usage = chunk;
          continue;
        }
        // Stock reports token counts separately. Hold them until the terminal
        // result is ready, but never publish replay state after an abort.
        if (
          chunk.type === 'finish' &&
          usage &&
          chunk.reason.kind !== 'aborted'
        ) {
          yield usage;
          checkActive(signal);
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
        if (chunk.type === 'finish') {
          return;
        }
      }
    } finally {
      const closing = iterator.return?.();
      if (signal.aborted) {
        // An async generator queues return() behind its pending read.
        void closing?.catch(() => {});
      } else {
        await closing;
      }
    }
  }
}

function stockConfig(
  profiles: StockAdapterOptions['profiles'],
): StockAdapterOptions {
  return {
    profiles,
    resolveApiKey: async () => undefined,
    auth: {
      credentials: new InMemoryCredentialStore(),
      authContext: defaultProviderAuthContext(),
    },
  };
}

function accountBinding(token: AccessToken, caller?: AbortSignal): AbortSignal {
  return caller ? AbortSignal.any([caller, token.signal]) : token.signal;
}

function checkActive(signal: AbortSignal): void {
  if (signal.aborted) {
    throw aborted();
  }
}
