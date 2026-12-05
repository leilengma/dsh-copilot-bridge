import {attributionHeaders, LlmError} from '@deepseek-ai/dsh-llm';
import {type GenerateOptions, type StreamChunk} from '@deepseek-ai/dsh-llm';
import type {CopilotAutoTier} from '../../../shared/contract.ts';
import {type TranscriptContext} from '@earendil-works/pi-ai';
import {
  type AccessToken,
  type AccessTokenManager,
} from '../../auth/access-token.ts';
import {type SupportedCatalogModel} from '../../copilot/live-catalog.ts';
import {copilotNanoAiu} from '../../copilot/copilot-billing.ts';
import {COPILOT_AUTO_API_VERSION} from '../../copilot/copilot-headers.ts';
import {
  type SelectableModel,
  piModel,
  FALLBACK_MAX_TOKENS,
  requestedReasoning,
} from './model-mapping.ts';
import {type ImageLoader, toContext} from './transcript.ts';
import {ChunkMapper} from './chunk-mapper.ts';
import {
  aborted,
  waitFor,
  tokenError,
  failureOf,
  isUnauthorized,
} from './request-errors.ts';
import {PROTOCOL_TRANSPORTS} from './protocol-transports.ts';
import {selectAuto} from './auto-routing.ts';

export interface BoundCall {
  readonly model: SelectableModel;
  readonly token: AccessToken;
}

export async function* streamCall(
  options: GenerateOptions,
  bound: BoundCall,
  tokens: Pick<AccessTokenManager, 'current' | 'invalidate'>,
  loadImage: ImageLoader | undefined,
  autoTier: CopilotAutoTier | undefined,
): AsyncGenerator<StreamChunk> {
  options = {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, bound.token.signal])
      : bound.token.signal,
  };
  if (options.signal?.aborted) {
    throw aborted();
  }
  if (options.stop?.length) {
    throw new LlmError(
      'GitHub Copilot Bridge does not support GenerateOptions.stop',
      'UNSUPPORTED_OPTION',
    );
  }
  const auto = bound.model.protocol === undefined ? bound.model : undefined;
  if (auto && options.reasoningEffort !== undefined) {
    throw new LlmError(
      'Copilot Auto does not support a fixed reasoning effort',
      'UNSUPPORTED_REASONING_EFFORT',
    );
  }
  const baseFetch = globalThis.fetch;
  let token = bound.token;
  let lastContext:
    | {model: SupportedCatalogModel; context: TranscriptContext}
    | undefined;
  const refresh = async () => {
    tokens.invalidate(token);
    try {
      token = await tokens.current(options.signal);
    } catch (error) {
      if (options.signal?.aborted) {
        throw aborted();
      }
      throw tokenError(error);
    }
    if (
      token.accountGeneration !== bound.token.accountGeneration ||
      (auto && token.baseUrl !== bound.token.baseUrl)
    ) {
      throw new LlmError(
        'Copilot account or API endpoint changed; retry the request',
        'AUTH',
      );
    }
  };
  for (let attempt = 0; ; attempt++) {
    let model: SupportedCatalogModel;
    let routing: {sessionToken: string; expiresAt: number} | undefined;
    if (bound.model.protocol !== undefined) {
      model = bound.model;
    } else {
      try {
        const selected = await selectAuto(
          options,
          bound.model,
          token,
          loadImage !== undefined,
          autoTier,
        );
        model = selected.model;
        routing = selected;
      } catch (error) {
        if (
          attempt === 0 &&
          !options.signal?.aborted &&
          error instanceof LlmError &&
          error.code === 'AUTH'
        ) {
          await refresh();
          continue;
        }
        throw error;
      }
    }
    const reasoning = requestedReasoning(options, model);
    const context =
      lastContext?.model === model
        ? lastContext.context
        : await waitFor(toContext(options, model, loadImage), options.signal);
    lastContext = {model, context};
    if (options.signal?.aborted) {
      throw aborted();
    }
    if (routing && routing.expiresAt <= Date.now()) {
      throw new LlmError(
        'Copilot Auto selection expired; retry or choose a model manually',
        'INVALID_RESPONSE',
      );
    }
    const requestedMax = options.maxTokens;
    const autoMax = auto
      ? Math.min(
          auto.maxOutputTokens ?? FALLBACK_MAX_TOKENS,
          model.maxOutputTokens ?? FALLBACK_MAX_TOKENS,
        )
      : undefined;
    const maxTokens =
      autoMax === undefined
        ? requestedMax
        : Math.min(requestedMax ?? autoMax, autoMax);
    let status: number | undefined;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (routing !== undefined) {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.origin !== new URL(token.baseUrl).origin) {
          throw new LlmError(
            'Copilot Auto cannot send its session token to another origin',
            'AUTH',
          );
        }
      }
      const response = await baseFetch(input, {...init, redirect: 'error'});
      status = response.status;
      return response;
    };
    const consumer = new AbortController();
    const signal = options.signal
      ? AbortSignal.any([options.signal, consumer.signal])
      : consumer.signal;
    const mapper = new ChunkMapper();
    let nanoAiu: number | undefined;
    let emitted = false;
    let retry = false;
    try {
      const events = PROTOCOL_TRANSPORTS[model.protocol](
        piModel(model, token.baseUrl),
        context,
        {
          apiKey: token.token,
          signal,
          fetch,
          maxRetries: 0,
          onProviderStreamEvent(event) {
            // Some protocols send cumulative snapshots; keep the latest reported total.
            nanoAiu = copilotNanoAiu(model.protocol, event) ?? nanoAiu;
          },
          // Attribution goes last so no transport default can override it.
          headers: {
            ...(routing === undefined
              ? {}
              : {
                  'Copilot-Session-Token': routing.sessionToken,
                  'X-GitHub-Api-Version': COPILOT_AUTO_API_VERSION,
                }),
            ...attributionHeaders(),
          },
          ...(reasoning === undefined ? {} : {reasoning}),
          ...(maxTokens === undefined ? {} : {maxTokens}),
          ...(options.temperature === undefined
            ? {}
            : {temperature: options.temperature}),
          ...(options.sessionId === undefined
            ? {}
            : {sessionId: options.sessionId}),
        },
      );
      for await (const event of events) {
        if (
          event.type === 'error' &&
          !emitted &&
          attempt === 0 &&
          !options.signal?.aborted &&
          isUnauthorized(status, event.error.errorMessage)
        ) {
          retry = true;
          break;
        }
        for (const chunk of mapper.map(
          event,
          () => options.signal?.aborted === true,
          () => status,
          nanoAiu,
        )) {
          emitted = true;
          yield chunk;
        }
        if (event.type === 'done' || event.type === 'error') {
          return;
        }
      }
    } catch (error) {
      const failure = failureOf(
        error instanceof Error ? error.message : '',
        status,
        options.signal?.aborted === true,
      );
      throw LlmError.fromFailure(failure);
    } finally {
      consumer.abort();
    }
    if (!retry) {
      throw new LlmError(
        'Copilot event stream ended without done/error',
        'STREAM_CLOSED',
      );
    }
    // 401 before the first chunk: drop this token, re-exchange once and retry once.
    await refresh();
  }
}
