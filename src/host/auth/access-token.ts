/**
 * @fileoverview Copilot access-token exchange: trades the stored GitHub OAuth token for a
 * short-lived Copilot access token, kept in host memory only (spec D3).
 *
 * One exchange is shared by concurrent callers; a timer refreshes the token
 * before expiry and notifies `onRefresh` listeners (D11). Every exchanged token
 * carries a `generation`, so a prepared call can bind token and base URL from
 * one generation. `reset()` (sign-out, host switch) discards in-flight results.
 */

import {attributionHeaders} from '@deepseek-ai/dsh-llm';
import {ListenerSet} from '../internal/listener-set.ts';
import {githubFetch} from '../copilot/transport.ts';
import {
  COPILOT_EDITOR_HEADERS,
  COPILOT_USER_AGENT,
} from '../copilot/copilot-headers.ts';
import {asJsonObject} from '../copilot/json-object.ts';

import type {CopilotAccount} from './account.ts';

/** An exchanged token bound to an account and Copilot API origin. */
export interface AccessToken {
  readonly token: string;
  /** Validated HTTPS Copilot API origin, without trailing slash. */
  readonly baseUrl: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
  /** Increments per exchanged token; differs across accounts, hosts and refreshes. */
  readonly generation: number;
  /** Stable across token refreshes, changes on reset or account/host replacement. */
  readonly accountGeneration: number;
  /** Aborted when this account is reset, replaced or disposed (not on token refresh). */
  readonly signal: AbortSignal;
}

/** Reasons a request cannot obtain a usable Copilot access token. */
export type AccessTokenErrorReason =
  | 'signed-out'
  | 'invalid-host'
  | 'exchange-failed'
  | 'invalid-response'
  | 'disallowed-endpoint'
  | 'reset'
  | 'disposed';

/** Safe to log: never carries token values or response bodies. */
export class AccessTokenError extends Error {
  override readonly name = 'AccessTokenError';
  readonly reason: AccessTokenErrorReason;
  readonly status: number | undefined;
  constructor(
    reason: AccessTokenErrorReason,
    message: string,
    status?: number,
  ) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
}

const COPILOT_HEADERS = {
  Accept: 'application/json',
  'user-agent': COPILOT_USER_AGENT,
  ...COPILOT_EDITOR_HEADERS,
};
const EXCHANGE_TIMEOUT_MS = 10_000;
const DEFAULT_REFRESH_MS = 30 * 60_000;
const EXPIRY_MARGIN_MS = 60_000;
const RETRY_MS = 60_000;
const MIN_DELAY_MS = 1_000;
const HOST_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/;

/**
 * Accept only HTTPS Copilot API origins: `api.githubcopilot.com`,
 * `api.<plan>.githubcopilot.com`, or `copilot-api.<enterprise-host>`.
 */
export function allowedBaseUrl(
  raw: string,
  enterpriseHost?: string,
): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return undefined;
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    return undefined;
  }
  const host = url.hostname;
  const allowed =
    host === 'api.githubcopilot.com' ||
    /^api\.[a-z0-9-]+\.githubcopilot\.com$/.test(host) ||
    (enterpriseHost !== undefined && host === `copilot-api.${enterpriseHost}`);
  return allowed ? `https://${host}` : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

interface Exchange {
  readonly key: string;
  readonly controller: AbortController;
  readonly promise: Promise<AccessToken>;
}

function keyOf(account: CopilotAccount): string {
  return `${account.enterpriseHost ?? ''}\n${account.token}`;
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, {once: true});
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Owns token exchange, refresh and cancellation for one host plugin instance. */
export class AccessTokenManager {
  private readonly readAccount: () => Promise<CopilotAccount | undefined>;
  private readonly logger: {warn(message: string): void};
  private readonly refreshListeners: ListenerSet<[AccessToken]>;
  private cached:
    | {readonly key: string; readonly value: AccessToken}
    | undefined;
  private inflight: Exchange | undefined;
  private timer: NodeJS.Timeout | undefined;
  private epoch = 0;
  private generation = 0;
  private accountGeneration = 0;
  private accountKey: string | undefined;
  private accountAbort = new AbortController();
  private exchanged = false;
  private disposed = false;

  constructor(
    readAccount: () => Promise<CopilotAccount | undefined>,
    logger: {warn(message: string): void},
  ) {
    this.readAccount = readAccount;
    this.logger = logger;
    this.refreshListeners = new ListenerSet((error) =>
      logger.warn(
        `Copilot access-token refresh listener failed: ${error instanceof Error ? error.name : 'error'}`,
      ),
    );

    // TS private fields are enumerable. Keep credential state and timer handles
    // out of ordinary logs, object spreads and JSON serialization.
    for (const field of Object.keys(this)) {
      Object.defineProperty(this, field, {enumerable: false});
    }
  }

  private cancelTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(ms: number) {
    this.cancelTimer();
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.refresh();
      },
      Math.max(MIN_DELAY_MS, ms),
    ).unref();
  }

  private async request(account: CopilotAccount, signal: AbortSignal) {
    const host = account.enterpriseHost?.toLowerCase();
    if (host !== undefined && !HOST_PATTERN.test(host)) {
      throw new AccessTokenError(
        'invalid-host',
        'Invalid GitHub Enterprise host',
      );
    }
    let response: Response;
    try {
      response = await githubFetch(
        `https://api.${host ?? 'github.com'}/copilot_internal/v2/token`,
        {
          headers: {
            ...COPILOT_HEADERS,
            Authorization: `Bearer ${account.token}`,
            ...attributionHeaders(),
          },
          redirect: 'error',
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
          ]),
        },
      );
    } catch {
      // Transport errors may echo request details; report only the category.
      if (signal.aborted) {
        throw new AccessTokenError(
          'reset',
          'Copilot token exchange was discarded',
        );
      }
      throw new AccessTokenError(
        'exchange-failed',
        'Copilot token exchange failed',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AccessTokenError(
        'exchange-failed',
        `Copilot token exchange failed with HTTP ${response.status}`,
        response.status,
      );
    }
    let raw: Record<string, unknown> | undefined;
    try {
      raw = asJsonObject(await response.json());
    } catch {
      raw = undefined;
    }
    const token = raw?.token;
    const expiresAt = positive(raw?.expires_at);
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      expiresAt === undefined
    ) {
      throw new AccessTokenError(
        'invalid-response',
        'Invalid Copilot token exchange response',
      );
    }
    const api = asJsonObject(raw?.endpoints)?.api;
    // Without `endpoints.api`, fall back to the documented default origin for the host.
    const candidate =
      typeof api === 'string'
        ? api
        : host === undefined
          ? 'https://api.individual.githubcopilot.com'
          : `https://copilot-api.${host}`;
    const baseUrl = allowedBaseUrl(candidate, host);
    if (baseUrl === undefined) {
      throw new AccessTokenError(
        'disallowed-endpoint',
        'Copilot API endpoint is not allowed',
      );
    }
    const refreshIn = positive(raw?.refresh_in);
    return {
      token,
      baseUrl,
      expiresAt: expiresAt * 1000,
      refreshMs:
        refreshIn === undefined ? DEFAULT_REFRESH_MS : refreshIn * 1000,
    };
  }

  private exchange(account: CopilotAccount, key: string): Promise<AccessToken> {
    if (this.inflight?.key === key) {
      return this.inflight.promise;
    }
    this.inflight?.controller.abort();
    const controller = new AbortController();
    // Publish the shared promise before starting the exchange.
    const promise = Promise.resolve()
      .then(() => this.exchangeAndCache(account, key, controller))
      .finally(() => {
        if (this.inflight?.controller === controller) {
          this.inflight = undefined;
        }
      });
    this.inflight = {key, controller, promise};
    return promise;
  }

  private async exchangeAndCache(
    account: CopilotAccount,
    key: string,
    controller: AbortController,
  ): Promise<AccessToken> {
    if (controller.signal.aborted) {
      throw new AccessTokenError(
        'reset',
        'Copilot token exchange was discarded',
      );
    }
    const result = await this.request(account, controller.signal);
    if (this.inflight?.controller !== controller) {
      throw new AccessTokenError(
        'reset',
        'Copilot token exchange was discarded',
      );
    }
    const value: AccessToken = {
      token: result.token,
      baseUrl: result.baseUrl,
      expiresAt: result.expiresAt,
      generation: ++this.generation,
      accountGeneration: this.accountGeneration,
      signal: this.accountAbort.signal,
    };
    this.cached = {key, value};
    this.schedule(
      Math.min(
        result.refreshMs,
        result.expiresAt - Date.now() - EXPIRY_MARGIN_MS,
      ),
    );
    const replacement = this.exchanged;
    this.exchanged = true;
    if (replacement) {
      this.refreshListeners.emit(value);
    }
    return value;
  }

  private async refresh() {
    const started = this.epoch;
    try {
      const account = await this.readAccount();
      if (
        started !== this.epoch ||
        !account?.token ||
        this.cached?.key !== keyOf(account)
      ) {
        return;
      }
      // The current token stays usable until the replacement arrives.
      await this.exchange(account, keyOf(account));
    } catch (error) {
      if (
        started !== this.epoch ||
        (error instanceof AccessTokenError && error.reason === 'reset')
      ) {
        return;
      }
      this.logger.warn(
        `Copilot access-token refresh failed: ${error instanceof AccessTokenError ? error.message : 'unexpected error'}`,
      );
      if (this.timer === undefined) {
        this.schedule(RETRY_MS);
      }
    }
  }

  /** Forget the token and discard in-flight work on sign-out or host change. */
  reset(): void {
    this.epoch++;
    this.accountAbort.abort(new Error('Copilot account changed'));
    this.accountAbort = new AbortController();
    this.accountKey = undefined;
    this.inflight?.controller.abort();
    this.inflight = undefined;
    this.cached = undefined;
    this.exchanged = false;
    this.cancelTimer();
  }

  /** Concurrent callers share one exchange, but may cancel their waits independently. */
  async current(signal?: AbortSignal): Promise<AccessToken> {
    if (this.disposed) {
      throw new AccessTokenError(
        'disposed',
        'Copilot access tokens are disposed',
      );
    }
    signal?.throwIfAborted();
    const started = this.epoch;
    const account = await abortable(this.readAccount(), signal);
    if (started !== this.epoch) {
      throw new AccessTokenError('reset', 'Copilot account changed');
    }
    if (!account?.token) {
      this.reset();
      throw new AccessTokenError(
        'signed-out',
        'Not signed in to GitHub Copilot',
      );
    }
    const key = keyOf(account);
    if (this.accountKey !== key) {
      this.accountAbort.abort(new Error('Copilot account changed'));
      this.accountAbort = new AbortController();
      this.accountKey = key;
      this.accountGeneration++;
    }
    if (
      this.cached?.key === key &&
      this.cached.value.expiresAt - Date.now() > EXPIRY_MARGIN_MS
    ) {
      return this.cached.value;
    }
    if (this.cached?.key !== key) {
      this.cached = undefined;
      this.cancelTimer();
    }
    return abortable(this.exchange(account, key), signal);
  }

  /** Drop the rejected generation after a 401; ignore stale tokens. */
  invalidate(token: AccessToken): void {
    if (this.cached?.value.generation !== token.generation) {
      return;
    }
    this.cached = undefined;
    this.cancelTimer();
  }

  /** Notify on replacement, not on the first successful exchange after reset. */
  onRefresh(listener: (token: AccessToken) => void): () => void {
    return this.refreshListeners.subscribe(listener);
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    this.refreshListeners.clear();
  }
}
