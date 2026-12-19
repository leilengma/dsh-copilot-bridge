/**
 * @fileoverview `copilot-bridge` LLM adapter (spec D1, D6, D7, D12, D13, §6.1–§6.3).
 *
 * Serves the live Copilot catalog to Harness and streams through the public
 * pi-ai transports. The pi-ai model object carries `provider: 'github-copilot'`
 * so pi-ai applies Copilot Bearer auth and dynamic Copilot headers; Harness
 * only ever sees the route `copilot-bridge`. A prepared call binds the model
 * definition, base URL, token and transport of one generation.
 */

import type {CopilotAutoTier} from '../../../shared/contract.ts';
import {LlmAdapter, LlmError} from '@deepseek-ai/dsh-llm';
import {
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type PreparedAdapterCall,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm';
import {type AccessToken} from '../../auth/access-token.ts';
import {
  selectableCatalog,
  type CatalogSnapshot,
  type LiveCatalog,
} from '../../copilot/live-catalog.ts';
import {pinnedFirst} from '../pinned-models.ts';
import {
  type SelectableModel,
  modelInfo,
  resolvedInfo,
} from './model-mapping.ts';
import {type ImageLoader} from './transcript.ts';
import {
  aborted,
  type CallTokens,
  tokenError,
  waitFor,
} from './request-errors.ts';
import {type BoundCall, streamCall} from './stream-call.ts';
import {type StockCopilot, usesStockProtocol} from './stock-copilot.ts';

/** Name of the bridge in the Harness model picker. */
const BRIDGE_PROVIDER_NAME = 'GitHub Copilot Bridge';

/** Expose the live model catalog and stream its requests through pi-ai. */
export class BridgeAdapter extends LlmAdapter {
  private readonly catalog: Pick<LiveCatalog, 'ready'>;
  private readonly tokens: CallTokens;
  private readonly options;

  constructor(
    catalog: Pick<LiveCatalog, 'ready'>,
    tokens: CallTokens,
    options: {
      /** Exact, case-sensitive hidden model IDs (advisory: hidden models still resolve). */
      readonly hidden?: () => readonly string[];
      /** Stable pinned-first list order only; pinning does not affect visibility or resolution. */
      readonly pinned?: () => readonly string[];
      readonly autoTier?: () => CopilotAutoTier | undefined;
      /** Verified organization preference for this account, not a local route setting. */
      readonly managedModel?: () => string | undefined;
      /** Load image bytes for a vision request; without it image blocks are rejected. */
      readonly loadImage?: ImageLoader | undefined;
      readonly stock?: StockCopilot;
    } = {},
  ) {
    super();
    this.catalog = catalog;
    this.tokens = tokens;
    this.options = options;
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return {id: provider, name: BRIDGE_PROVIDER_NAME};
  }

  /** Visible models: supported − hidden; disabled models never appear. Empty while signed out or undiscovered. */
  override async listModels(
    _provider: string,
  ): Promise<readonly LlmModelInfo[]> {
    let snapshot;
    try {
      snapshot = await this.catalog.ready();
    } catch {
      return [];
    }
    const hidden = new Set(this.options.hidden?.());
    const managedModel = this.options.managedModel?.();
    return pinnedFirst(
      selectableCatalog(snapshot.models),
      this.options.pinned?.() ?? [],
    ).flatMap<LlmModelInfo>((model) =>
      model.supported && !hidden.has(model.id)
        ? [
            {
              ...modelInfo(model, this.hasVision(model)),
              ...(model.id === managedModel
                ? {badge: {text: 'Org default', tone: 'neutral'}}
                : {}),
            },
          ]
        : [],
    );
  }

  override async resolveModel(
    _provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const selected = (await this.supported(model, signal)).model;
    return resolvedInfo(selected, this.hasVision(selected));
  }

  override async prepareCall(
    _provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<PreparedAdapterCall> {
    const selected = await this.supported(model, signal);
    const definition = selected.model;
    if (signal?.aborted) {
      throw aborted();
    }
    let token: AccessToken;
    try {
      token = await this.tokens.current(signal);
    } catch (error) {
      if (signal?.aborted) {
        throw new LlmError('Copilot request aborted by caller', 'ABORTED');
      }
      throw tokenError(error);
    }
    if (selected.snapshot.generation !== token.generation) {
      throw new LlmError(
        'Copilot model catalog changed during preparation; retry the request',
        'DISCOVERY_FAILED',
      );
    }
    const stock = this.options.stock;
    if (stock) {
      if (definition.protocol === undefined) {
        return {
          model: resolvedInfo(definition, false),
          stream: (options) =>
            stock.streamAuto(
              definition,
              token,
              this.tokens,
              options,
              this.options.autoTier?.(),
            ),
        };
      }
      if (usesStockProtocol(definition)) {
        return stock.prepareCall(
          selected.snapshot,
          token,
          this.tokens,
          model,
          signal,
        );
      }
    }
    const bound: BoundCall = {model: definition, token};
    return {
      model: resolvedInfo(definition, this.options.loadImage !== undefined),
      stream: (options) =>
        streamCall(
          options,
          bound,
          this.tokens,
          this.options.loadImage,
          this.options.autoTier?.(),
        ),
    };
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const prepared = await this.prepareCall(
      options.provider,
      options.model,
      options.signal,
    );
    yield* prepared.stream(options);
  }

  private hasVision(model: SelectableModel): boolean {
    return (
      this.options.loadImage !== undefined &&
      !(
        this.options.stock &&
        (model.protocol === undefined || usesStockProtocol(model))
      )
    );
  }

  private async supported(
    id: string,
    signal?: AbortSignal,
  ): Promise<{model: SelectableModel; snapshot: CatalogSnapshot}> {
    if (signal?.aborted) {
      throw aborted();
    }
    let snapshot;
    try {
      snapshot = await waitFor(this.catalog.ready(), signal);
    } catch (error) {
      if (signal?.aborted) {
        throw aborted();
      }
      throw new LlmError(
        'Copilot model catalog is unavailable',
        'DISCOVERY_FAILED',
        {cause: error},
      );
    }
    const model = selectableCatalog(snapshot.models).find(
      (entry) => entry.id === id,
    );
    if (!model?.supported) {
      throw new LlmError(
        `GitHub Copilot Bridge has no model "${id}"`,
        'UNKNOWN_MODEL',
      );
    }
    return {model, snapshot};
  }
}
