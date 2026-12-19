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
  type Api,
  type Model,
  type ProviderStreams,
  type StreamOptions,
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
  CatalogProtocol,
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
import {copilotNanoAiu} from '../../copilot/copilot-billing.ts';
import {COPILOT_WIRE_PROVIDER, projectHistory} from './history-projection.ts';
import {piModel, type SelectableModel} from './model-mapping.ts';
import {withCopilotNanoAiu} from './replay.ts';
import {
  aborted,
  failureOf,
  isUnauthorized,
  type CallTokens,
  refreshAccessToken,
  waitFor,
} from './request-errors.ts';

export function usesStockProtocol(model: SelectableModel): boolean {
  return (
    model.protocol === 'openai-responses' ||
    model.protocol === 'anthropic-messages'
  );
}

type BeforeSend = (input: Parameters<typeof globalThis.fetch>[0]) => void;
type StockAdapterOptions = ConstructorParameters<typeof PiAiAdapter>[0];
/**
 * One send. A refreshable attempt ends `unauthorized`, without yielding its
 * error, when it meets a 401 before any chunk.
 */
type Attempt = AsyncGenerator<StreamChunk, 'done' | 'unauthorized'>;
type StockProtocol = Extract<
  CatalogProtocol,
  'openai-responses' | 'anthropic-messages'
>;

interface WireHooks {
  readonly beforeSend?: BeforeSend;
  /** Sees each upstream HTTP status, so the bridge can recognize a 401. */
  readonly onResponse?: ((status: number) => void) | undefined;
  /** Sees each parsed upstream event before Pi normalizes it. */
  readonly onEvent?:
    | ((protocol: StockProtocol, event: unknown) => void)
    | undefined;
}

/** Dispatch under the bridge route, but keep Pi's Copilot wire behavior. */
function copilotWire(
  protocol: StockProtocol,
  api: ProviderStreams,
  {beforeSend, onResponse, onEvent}: WireHooks,
): ProviderStreams {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    beforeSend?.(input);
    const response = await globalThis.fetch(input, {
      ...init,
      redirect: 'error',
    });
    onResponse?.(response.status);
    return response;
  };
  const wire = <O extends StreamOptions>(options: O | undefined) => ({
    ...options,
    fetch,
    async onProviderStreamEvent(event: unknown, model: Model<Api>) {
      onEvent?.(protocol, event);
      await options?.onProviderStreamEvent?.(event, model);
    },
  });
  return {
    stream: (model, context, options) =>
      api.stream(
        {...model, provider: COPILOT_WIRE_PROVIDER},
        context,
        wire(options),
      ),
    streamSimple: (model, context, options) =>
      api.streamSimple(
        {...model, provider: COPILOT_WIRE_PROVIDER},
        context,
        wire(options),
      ),
  };
}

function profileFor(
  models: readonly SupportedCatalogModel[],
  token: AccessToken,
  hooks: WireHooks,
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
        'openai-responses': copilotWire(
          'openai-responses',
          openAIResponses,
          hooks,
        ),
        'anthropic-messages': copilotWire(
          'anthropic-messages',
          anthropicMessages,
          hooks,
        ),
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

/** What a stock call is bound to when it is prepared or Auto selects. */
interface StockCall {
  readonly adapterClass: typeof PiAiAdapter;
  readonly models: readonly SupportedCatalogModel[];
  readonly token: AccessToken;
  /** Auto's pinned route; it never enters a concrete model's adapter. */
  readonly auto?: {readonly sessionToken: string; readonly expiresAt: number};
}

/** One private stock adapter, so its credential and billing stay in one attempt. */
function stockAdapter(
  {adapterClass, models, token, auto}: StockCall,
  signal: AbortSignal,
  observe: Pick<WireHooks, 'onEvent' | 'onResponse'> = {},
): PiAiAdapter {
  if (auto === undefined) {
    const profiles = new Map([
      [BRIDGE_PROVIDER, profileFor(models, token, observe)],
    ]);
    return new adapterClass(stockConfig(() => profiles));
  }
  const profile = profileFor(models, token, {
    ...observe,
    beforeSend(input) {
      checkActive(signal);
      assertAutoSelectionFresh(auto.expiresAt);
      assertAutoInferenceOrigin(input, token.baseUrl);
    },
  });
  const profiles = new Map([[BRIDGE_PROVIDER, profile]]);
  return new adapterClass({
    ...stockConfig(() => profiles),
    async resolveApiKey() {
      checkActive(signal);
      return token.token;
    },
    prepareHeaders(_request, headers) {
      checkActive(signal);
      for (const [name, value] of Object.entries(
        autoInferenceHeaders(auto.sessionToken),
      )) {
        headers.set(name, value);
      }
      return headers;
    },
  });
}

/**
 * Runs each stock call on a private adapter built from the catalog and account
 * captured when the call was prepared, so a later refresh affects only later
 * calls and one attempt's billing cannot leak into another.
 */
export class StockCopilot {
  private adapterClass?: Promise<typeof PiAiAdapter>;

  async prepareCall(
    snapshot: CatalogSnapshot,
    token: AccessToken,
    tokens: CallTokens,
    model: string,
    signal?: AbortSignal,
  ): Promise<PreparedAdapterCall> {
    const binding = accountBinding(token, signal);
    checkActive(binding);
    const call: StockCall = {
      adapterClass: await this.loadAdapter(binding),
      token,
      models: snapshot.models.filter(
        (model): model is SupportedCatalogModel =>
          model.supported && usesStockProtocol(model),
      ),
    };
    checkActive(binding);
    const prepared = await stockAdapter(call, binding).prepareCall(
      BRIDGE_PROVIDER,
      model,
      binding,
    );
    return {
      model: prepared.model,
      stream: (options) => {
        const attemptSignal = accountBinding(token, options.signal);
        return refreshOnce(
          tokens,
          token,
          attemptSignal,
          {pinEndpoint: false},
          (current, refreshable) =>
            this.attempt(
              {...call, token: current},
              options,
              attemptSignal,
              refreshable,
            ),
        );
      },
    };
  }

  async *streamAuto(
    auto: AutoCatalogModel,
    token: AccessToken,
    tokens: CallTokens,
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
    const adapterClass = await this.loadAdapter(signal);
    // A refresh repeats the whole attempt, selection included, never only a part.
    yield* refreshOnce(
      tokens,
      token,
      signal,
      {pinEndpoint: true},
      (current, refreshable) =>
        this.autoAttempt(
          {adapterClass, auto, token: current, tier},
          options,
          signal,
          refreshable,
        ),
    );
  }

  private async *autoAttempt(
    {
      adapterClass,
      auto,
      token,
      tier,
    }: {
      adapterClass: typeof PiAiAdapter;
      auto: AutoCatalogModel;
      token: AccessToken;
      tier: CopilotAutoTier | undefined;
    },
    options: GenerateOptions,
    signal: AbortSignal,
    refreshable: boolean,
  ): Attempt {
    checkActive(signal);
    let selection;
    try {
      selection = await waitFor(
        selectAuto({...options, signal}, auto, token, false, tier),
        signal,
      );
    } catch (error) {
      // Selection reports only an HTTP 401 as AUTH.
      if (
        refreshable &&
        !signal.aborted &&
        error instanceof LlmError &&
        error.code === 'AUTH'
      ) {
        return 'unauthorized';
      }
      throw error;
    }
    const {model, sessionToken, expiresAt} = selection;
    checkActive(signal);
    if (!usesStockProtocol(model)) {
      throw new LlmError(
        'Copilot Auto selected a model that is not supported on the stock route; choose a model manually',
        'MODEL_UNSUPPORTED',
      );
    }
    return yield* this.attempt(
      {adapterClass, models: [model], token, auto: {sessionToken, expiresAt}},
      {
        ...options,
        provider: BRIDGE_PROVIDER,
        model: model.id,
        maxTokens: autoMaxTokens(auto, model, options.maxTokens),
      },
      signal,
      refreshable,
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

  /** One send on a private adapter. */
  private async *attempt(
    call: StockCall,
    options: GenerateOptions,
    signal: AbortSignal,
    refreshable: boolean,
  ): Attempt {
    checkActive(signal);
    // Some protocols send cumulative snapshots; keep the latest valid total.
    let nanoAiu: number | undefined;
    let status: number | undefined;
    let emitted = false;
    const adapter = stockAdapter(call, signal, {
      onEvent(protocol, event) {
        nanoAiu = copilotNanoAiu(protocol, event) ?? nanoAiu;
      },
      onResponse(value) {
        status = value;
      },
    });
    const iterator = adapter
      .stream({...options, messages: projectHistory(options.messages), signal})
      [Symbol.asyncIterator]();
    let usage: Extract<StreamChunk, {type: 'usage'}> | undefined;
    try {
      while (true) {
        checkActive(signal);
        // Passing the signal to fetch is not enough: a body read may remain pending.
        const result = await waitFor(iterator.next(), signal);
        checkActive(signal);
        if (result.done) {
          return 'done';
        }
        const chunk = result.value;
        if (chunk.type === 'usage') {
          usage = chunk;
          continue;
        }
        if (chunk.type !== 'finish') {
          emitted = true;
          yield chunk;
          continue;
        }
        if (
          refreshable &&
          !emitted &&
          chunk.reason.kind === 'error' &&
          isUnauthorized(status, chunk.reason.failure.message)
        ) {
          return 'unauthorized';
        }
        // Stock reports token counts separately. Hold them until the terminal
        // result is ready, but never publish replay state after an abort.
        if (usage && chunk.reason.kind !== 'aborted') {
          yield usage;
          checkActive(signal);
        }
        yield finishChunk(chunk, nanoAiu);
        return 'done';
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

/**
 * Runs an attempt and, after a 401 before its first chunk, refreshes the token
 * once and runs it again. Pi itself never retries; output, cancellation and a
 * changed account are never resent.
 */
async function* refreshOnce(
  tokens: CallTokens,
  token: AccessToken,
  signal: AbortSignal,
  refresh: {pinEndpoint: boolean},
  attempt: (token: AccessToken, refreshable: boolean) => Attempt,
): AsyncGenerator<StreamChunk> {
  if ((yield* attempt(token, true)) === 'done') {
    return;
  }
  const next = await refreshAccessToken(tokens, token, signal, refresh);
  yield* attempt(next, false);
}

function finishChunk(
  chunk: Extract<StreamChunk, {type: 'finish'}>,
  nanoAiu: number | undefined,
): StreamChunk {
  if (chunk.reason.kind === 'error') {
    // Upstream error bodies can contain secrets. Keep only owned diagnostics.
    const {failure} = chunk.reason;
    const safe = failureOf(failure.message, failure.status, false);
    return {
      ...chunk,
      reason: {
        kind: 'error',
        failure: {
          ...safe,
          code: safe.code === 'PI_AI_ERROR' ? failure.code : safe.code,
        },
      },
    };
  }
  // Only a settled response carries replay state, so only it records a charge.
  return chunk.replayState === undefined
    ? chunk
    : {...chunk, replayState: withCopilotNanoAiu(chunk.replayState, nanoAiu)};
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
