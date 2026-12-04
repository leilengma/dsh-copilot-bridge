/**
 * @fileoverview Live Copilot model catalog: discovery (`GET <baseUrl>/models`), boundary
 * validation and projection into protocol-bound catalog entries (spec D8,
 * D9, D11, D12, D13). The raw payload is never kept, logged or exposed.
 */

import {attributionHeaders} from '@deepseek-ai/dsh-llm';
import type {
  ModelProtocol,
  ModelDisabledReason,
  CatalogState as ModelCatalogState,
} from '../../shared/contract.ts';
import {ListenerSet} from '../internal/listener-set.ts';
import {githubFetch} from './transport.ts';
import {
  COPILOT_AUTO_API_VERSION,
  COPILOT_EDITOR_HEADERS,
  COPILOT_USER_AGENT,
} from './copilot-headers.ts';
import {asJsonObject} from './json-object.ts';

/** Transport protocol selected from the provider descriptor. */
export type CatalogProtocol = ModelProtocol;
/** Reason a catalog entry appears in management but not the picker. */
export type DisabledReason = ModelDisabledReason;
/** Input modalities supported by at least one bridge transport. */
export type CatalogInput = 'text' | 'image';

interface CatalogModelBase {
  readonly id: string;
  readonly name: string;
  readonly input: readonly CatalogInput[];
  readonly contextWindow?: number;
  readonly maxOutputTokens?: number;
  /** Exactly the efforts the model advertises; empty when none. */
  readonly reasoningEfforts: readonly string[];
}

/** A catalog entry eligible for resolution and streaming. */
export interface SupportedCatalogModel extends CatalogModelBase {
  readonly supported: true;
  readonly protocol: CatalogProtocol;
  readonly disabledReason?: never;
  readonly autoCandidate?: true;
}

/** Virtual route; only a selector decision can bind its transport. */
export interface AutoCatalogModel extends CatalogModelBase {
  readonly supported: true;
  readonly protocol?: never;
  readonly disabledReason?: never;
  readonly candidates: readonly SupportedCatalogModel[];
}

export const AUTO_MODEL_ID = 'auto';

/** Offer a virtual route only when this account advertises a usable Auto pool. */
export function selectableCatalog(
  models: readonly CatalogModel[],
): readonly (CatalogModel | AutoCatalogModel)[] {
  const candidates = models.filter(
    (model): model is SupportedCatalogModel =>
      model.supported && model.autoCandidate === true,
  );
  if (!candidates.length) {
    return models;
  }

  const min = (key: 'contextWindow' | 'maxOutputTokens') => {
    const values = candidates.flatMap((model) => model[key] ?? []);
    return values.length === candidates.length
      ? Math.min(...values)
      : undefined;
  };
  const contextWindow = min('contextWindow');
  const maxOutputTokens = min('maxOutputTokens');
  return [
    {
      id: AUTO_MODEL_ID,
      name: 'Auto',
      supported: true,
      input: candidates.some((model) => model.input.includes('image'))
        ? ['text', 'image']
        : ['text'],
      reasoningEfforts: [],
      candidates,
      ...(contextWindow === undefined ? {} : {contextWindow}),
      ...(maxOutputTokens === undefined ? {} : {maxOutputTokens}),
    },
    ...models,
  ];
}

/** A management-only entry that cannot be selected. */
export interface DisabledCatalogModel extends CatalogModelBase {
  readonly supported: false;
  readonly disabledReason: DisabledReason;
  readonly protocol?: CatalogProtocol;
}

/** Provider descriptor projected to the data the bridge is allowed to use. */
export type CatalogModel = SupportedCatalogModel | DisabledCatalogModel;

/** Endpoint preference order (D8): first match wins, never inferred from names. */
const PROTOCOLS: ReadonlyArray<readonly [string, CatalogProtocol]> = [
  ['/v1/messages', 'anthropic-messages'],
  ['/responses', 'openai-responses'],
  ['/chat/completions', 'openai-completions'],
];

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined;
}
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}
function strings(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter((item): item is string => text(item) !== undefined),
        ),
      ]
    : [];
}

function projectModel(value: unknown): CatalogModel | undefined {
  const row = asJsonObject(value);
  const id = text(row?.id);
  const capabilities = asJsonObject(row?.capabilities);
  const endpoints = strings(row?.supported_endpoints);
  if (
    row === undefined ||
    id === undefined ||
    id === AUTO_MODEL_ID ||
    capabilities?.type !== 'chat' ||
    endpoints.length === 0
  ) {
    return undefined;
  }
  const supports = asJsonObject(capabilities.supports);
  const limits = asJsonObject(capabilities.limits);
  const contextWindow =
    count(limits?.max_context_window_tokens) ??
    count(limits?.max_prompt_tokens);
  const maxOutputTokens = count(limits?.max_output_tokens);
  const base: CatalogModelBase = {
    id,
    name: text(row.name) ?? id,
    input: supports?.vision === true ? ['text', 'image'] : ['text'],
    ...(contextWindow === undefined ? {} : {contextWindow}),
    ...(maxOutputTokens === undefined ? {} : {maxOutputTokens}),
    reasoningEfforts: strings(supports?.reasoning_effort),
  };
  const protocol = PROTOCOLS.find(([endpoint]) =>
    endpoints.includes(endpoint),
  )?.[1];
  if (protocol === undefined) {
    return {...base, supported: false, disabledReason: 'unsupported-protocol'};
  }
  if (row.model_picker_enabled === false) {
    return {...base, supported: false, disabledReason: 'not-offered', protocol};
  }
  const autoDiscount = asJsonObject(row.billing)?.auto_discount;
  return {
    ...base,
    supported: true,
    protocol,
    ...(typeof autoDiscount === 'number' &&
    Number.isFinite(autoDiscount) &&
    autoDiscount >= 0
      ? {autoCandidate: true}
      : {}),
  };
}

/** Only locally constructed catalog diagnostics are safe to publish. */
class CatalogError extends Error {}

/** Validate a `/models` response and project it; malformed descriptors are skipped. */
export function projectCatalog(payload: unknown): readonly CatalogModel[] {
  const data = asJsonObject(payload)?.data;
  if (!Array.isArray(data)) {
    throw new CatalogError('Copilot model catalog response is invalid');
  }
  return data.flatMap((value) => projectModel(value) ?? []);
}

/** Subset of the host-memory Copilot access token needed for discovery. */
export interface CatalogToken {
  readonly token: string;
  readonly baseUrl: string;
  readonly generation: number;
}

/** The catalog discovered with one access-token generation. */
export interface CatalogSnapshot {
  readonly generation: number;
  readonly models: readonly CatalogModel[];
}

/** Progress and failure state of the most recent discovery. */
export type CatalogState =
  | {readonly status: Exclude<ModelCatalogState, 'error'>}
  | {readonly status: 'error'; readonly error: string};

const DISCOVERY_TIMEOUT_MS = 15_000;
const COPILOT_HEADERS = {
  Accept: 'application/json',
  'user-agent': COPILOT_USER_AGENT,
  ...COPILOT_EDITOR_HEADERS,
  'X-GitHub-Api-Version': COPILOT_AUTO_API_VERSION,
} as const;

function cancelled() {
  return new CatalogError('Copilot model discovery was cancelled');
}

function modelsUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(`${baseUrl.replace(/\/+$/, '')}/models`);
  } catch {
    throw new CatalogError('Copilot API base URL is invalid');
  }
  if (url.protocol !== 'https:') {
    throw new CatalogError('Copilot API base URL must use HTTPS');
  }
  return url.href;
}

/** Single-flight, generation-tagged live catalog; no static fallback ever. */
export class LiveCatalog {
  private readonly token: () => Promise<CatalogToken>;
  private readonly logger: {warn(message: string): void};
  private readonly changeListeners: ListenerSet;
  private current: CatalogSnapshot | undefined;
  private status: CatalogState = {status: 'loading'};
  private inFlight:
    | {
        readonly promise: Promise<CatalogSnapshot>;
        readonly abort: AbortController;
      }
    | undefined;
  private epoch = 0;
  private disposed = false;

  constructor(
    token: () => Promise<CatalogToken>,
    logger: {warn(message: string): void},
  ) {
    this.token = token;
    this.logger = logger;
    this.changeListeners = new ListenerSet(() =>
      logger.warn('Copilot catalog listener failed'),
    );
  }

  private async discover(
    abort: AbortController,
    started: number,
  ): Promise<CatalogSnapshot> {
    const live = () => {
      if (started !== this.epoch) {
        throw cancelled();
      }
    };
    try {
      let access = await this.token();
      for (;;) {
        live();
        const url = modelsUrl(access.baseUrl);
        const response = await githubFetch(url, {
          headers: {
            ...COPILOT_HEADERS,
            Authorization: `Bearer ${access.token}`,
            ...attributionHeaders(),
          },
          redirect: 'error',
          signal: AbortSignal.any([
            abort.signal,
            AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
          ]),
        });
        live();
        if (!response.ok) {
          throw new CatalogError(
            `Copilot model discovery failed (HTTP ${response.status})`,
          );
        }
        const payload: unknown = await response.json().catch(() => undefined);
        live();
        const models = projectCatalog(payload);
        const latest = await this.token();
        live();
        // A refresh may have joined this discovery while its old response was pending.
        if (latest.generation !== access.generation) {
          access = latest;
          continue;
        }
        const snapshot: CatalogSnapshot = {
          generation: access.generation,
          models,
        };
        this.current = snapshot;
        this.status = {status: 'ready'};
        this.changeListeners.emit();
        return snapshot;
      }
    } catch (error) {
      if (started !== this.epoch) {
        throw cancelled();
      }
      // A matching prefix does not make a foreign error safe: transports may echo credentials.
      const message =
        error instanceof CatalogError
          ? error.message
          : 'Copilot model discovery failed';
      this.logger.warn(message);
      this.status = {status: 'error', error: message};
      this.changeListeners.emit();
      throw new Error(message);
    }
  }

  /** Start or join discovery. Unlike ready(), report failure even with a cached snapshot. */
  refresh(): Promise<CatalogSnapshot> {
    if (this.disposed) {
      return Promise.reject(new Error('Copilot model catalog is disposed'));
    }
    if (this.inFlight) {
      return this.inFlight.promise;
    }
    const abort = new AbortController();
    const previous = this.status;
    this.status = {status: 'loading'};
    const promise = this.discover(abort, this.epoch).finally(() => {
      if (this.inFlight?.abort === abort) {
        this.inFlight = undefined;
      }
    });
    this.inFlight = {promise, abort};
    if (previous.status !== 'loading') {
      this.changeListeners.emit();
    }
    return promise;
  }

  /** Join in-flight discovery, falling back only to a snapshot from this account. */
  async ready(): Promise<CatalogSnapshot> {
    const started = this.epoch;
    if (!this.inFlight && this.current) {
      return this.current;
    }
    try {
      const snapshot = await this.refresh();
      if (started !== this.epoch) {
        throw cancelled();
      }
      return snapshot;
    } catch (error) {
      // A failed refresh is non-destructive only within the same account/host epoch.
      if (started !== this.epoch) {
        throw cancelled();
      }
      if (this.current) {
        return this.current;
      }
      throw error;
    }
  }

  snapshot(): CatalogSnapshot | undefined {
    return this.current;
  }

  state(): CatalogState {
    return this.status;
  }

  reset(): void {
    this.epoch++;
    this.inFlight?.abort.abort(cancelled());
    this.inFlight = undefined;
    const changed =
      this.current !== undefined || this.status.status !== 'loading';
    this.current = undefined;
    this.status = {status: 'loading'};
    if (changed) {
      this.changeListeners.emit();
    }
  }

  onChange(listener: () => void): () => void {
    return this.changeListeners.subscribe(listener);
  }

  dispose(): void {
    this.changeListeners.clear();
    this.reset();
    this.disposed = true;
  }
}
