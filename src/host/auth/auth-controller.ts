import type {CopilotAccount} from './account.ts';
import {
  BRIDGE_PROVIDER,
  GITHUB_DOTCOM,
  type AuthStatus,
  type FlowState,
} from '../../shared/contract.ts';
import {
  deleteBridgeAccount,
  readBridgeAccount,
  writeBridgeAccount,
  type CredentialStore,
} from '../harness/bridge-credentials.ts';
import {
  type DeviceAuthorization,
  startDeviceFlow,
  pollDeviceFlow,
} from '../copilot/device-flow.ts';
import {normalizeEnterpriseDomain} from '../copilot/enterprise.ts';
import type {ModelPreferences} from '../harness/model-preferences.ts';

/** Live bridge configuration, persisted in the profile's `cordis.patch.yml`. */
export interface EnterpriseConfig {
  /** Saved value; empty when github.com is used. */
  read(): string;
  /** Whether `write` can persist (needs the settings service and a profile entry). */
  writable(): boolean;
  /** Persist a normalized host, or remove the field for github.com. */
  write(host: string | undefined): Promise<void>;
}

type Flow =
  | {
      readonly state: 'pending';
      readonly verificationUri: string;
      readonly userCode: string;
      readonly expiresAt: number;
    }
  | {readonly state: Exclude<FlowState, 'pending'>; readonly message?: string};

interface PollAttempt {
  readonly device: DeviceAuthorization;
  readonly signal: AbortSignal;
  readonly expiresAt: number;
  intervalSeconds: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Owns the login lifetime for one plugin mount; credentials live in the bridge store. */
export class AuthController {
  private readonly credentials: () => CredentialStore | undefined;
  private readonly config: EnterpriseConfig;
  private readonly preferences: ModelPreferences;
  private readonly logger: {
    info(message: string): void;
    warn(message: string): void;
    error(error: unknown): void;
  };
  private readonly options;
  private flow: Flow = {state: 'signed-out'};
  private lifetime = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private disposed = false;

  constructor(
    credentials: () => CredentialStore | undefined,
    config: EnterpriseConfig,
    preferences: ModelPreferences,
    logger: {
      info(message: string): void;
      warn(message: string): void;
      error(error: unknown): void;
    },
    options: {
      /** Failures of these follow-up hooks never undo a completed sign-in or sign-out. */
      readonly onSignedIn?: (account: CopilotAccount) => void | Promise<void>;
      readonly onSignedOut?: () => void | Promise<void>;
    } = {},
  ) {
    this.credentials = credentials;
    this.config = config;
    this.preferences = preferences;
    this.logger = logger;
    this.options = options;
    // Pending codes belong in the explicit status response, not in diagnostic dumps.
    for (const field of Object.keys(this)) {
      Object.defineProperty(this, field, {enumerable: false});
    }
  }

  async status(): Promise<AuthStatus> {
    const account = await readBridgeAccount(this.credentials());
    const config = this.config;
    const base = {
      provider: BRIDGE_PROVIDER,
      githubHost: this.configuredDomain() ?? GITHUB_DOTCOM,
      enterpriseUrl: config.read().trim(),
      configWritable: config.writable(),
    } as const;
    if (!account) {
      return {
        ...base,
        authenticated: false,
        ...(this.flow.state === 'authenticated'
          ? {state: 'signed-out'}
          : this.flow),
      };
    }
    const signedInHost = account.enterpriseHost ?? GITHUB_DOTCOM;
    return {
      ...base,
      authenticated: true,
      state: 'authenticated',
      ...(signedInHost === base.githubHost ? {} : {signedInHost}),
      ...this.preferences.snapshot(),
    };
  }

  /** Reuse a pending authorization until its device code expires. */
  async login(): Promise<AuthStatus> {
    if (this.disposed) {
      throw new Error('GitHub sign-in is disposed');
    }
    const observed = this.lifetime.signal;
    const host = this.configuredDomain();
    const account = await readBridgeAccount(this.credentials());
    this.ensureCurrent(observed, host);
    if (
      account ||
      (this.flow.state === 'pending' && Date.now() < this.flow.expiresAt)
    ) {
      return this.status();
    }

    this.cancelLogin();
    const signal = this.lifetime.signal;
    const device = await startDeviceFlow(host, signal);
    this.ensureCurrent(signal, host);
    const expiresAt = Date.now() + device.expiresIn * 1000;
    this.flow = {
      state: 'pending',
      verificationUri: device.verificationUri,
      userCode: device.userCode,
      expiresAt,
    };
    this.schedule({
      device,
      expiresAt,
      signal,
      intervalSeconds: device.interval,
    });
    return this.status();
  }

  cancelLogin(): void {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.flow = {state: 'signed-out'};
  }

  dispose(): void {
    this.disposed = true;
    this.cancelLogin();
  }

  async logout(): Promise<AuthStatus> {
    const credentials = this.requireCredentials('signing out');
    this.cancelLogin();
    await deleteBridgeAccount(credentials);
    await this.preferences.reset();
    await this.bestEffort('Sign-out follow-up failed', () =>
      this.options.onSignedOut?.(),
    );
    return this.status();
  }

  async setEnterpriseUrl(input: string): Promise<AuthStatus> {
    const host = normalizeEnterpriseDomain(input);
    if (!this.config.writable()) {
      throw new Error(
        'saving the enterprise URL needs the settings service and a profile entry',
      );
    }
    this.cancelLogin();
    await this.config.write(host);
    this.logger.info(`GitHub host set to ${host ?? GITHUB_DOTCOM}`);
    return this.status();
  }

  async setHiddenModels(input: unknown): Promise<AuthStatus> {
    await this.preferences.setHidden(input);
    return this.status();
  }

  async setPinnedModels(input: unknown): Promise<AuthStatus> {
    await this.preferences.setPinned(input);
    return this.status();
  }

  async setAutoTier(input: unknown): Promise<AuthStatus> {
    await this.preferences.setAutoTier(input);
    return this.status();
  }

  private schedule(attempt: PollAttempt): void {
    this.timer = setTimeout(() => {
      if (attempt.signal.aborted) {
        return;
      }
      this.timer = undefined;
      void this.poll(attempt).catch(() => {
        if (!attempt.signal.aborted) {
          this.flow = {
            state: 'error',
            message: 'GitHub device polling failed.',
          };
        }
      });
    }, attempt.intervalSeconds * 1000);
  }

  private async poll(attempt: PollAttempt): Promise<void> {
    const expired = 'The device code expired. Start sign-in again.';
    if (Date.now() > attempt.expiresAt) {
      this.flow = {state: 'expired', message: expired};
      return;
    }
    const result = await pollDeviceFlow(attempt.device, attempt.signal);
    if (attempt.signal.aborted) {
      return;
    }
    switch (result.state) {
      case 'done':
        await this.completeLogin(attempt, result.token);
        return;
      case 'expired':
        this.flow = {state: 'expired', message: expired};
        return;
      case 'denied':
        this.flow = {
          state: 'denied',
          message: 'GitHub authorization was denied.',
        };
        return;
      case 'error':
        this.flow = {state: 'error', message: result.message};
        return;
      case 'slow-down':
        attempt.intervalSeconds += 5;
        break;
      case 'retry':
        break;
    }
    this.schedule(attempt);
  }

  private async completeLogin(
    {device, signal}: PollAttempt,
    token: string,
  ): Promise<void> {
    const account: CopilotAccount =
      device.domain === GITHUB_DOTCOM
        ? {token}
        : {token, enterpriseHost: device.domain};
    try {
      await writeBridgeAccount(
        this.requireCredentials('signing in'),
        account,
        signal,
      );
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      this.flow = {state: 'error', message: errorMessage(error)};
      this.logger.error(error);
      return;
    }
    if (signal.aborted) {
      return;
    }
    await this.preferences.reset(signal);
    if (signal.aborted) {
      return;
    }
    this.flow = {state: 'authenticated'};
    this.logger.info(`GitHub Copilot sign-in at ${device.domain} completed`);
    await this.bestEffort('Sign-in follow-up failed', () =>
      this.options.onSignedIn?.(account),
    );
  }

  private configuredDomain(): string | undefined {
    return normalizeEnterpriseDomain(this.config.read());
  }

  private ensureCurrent(signal: AbortSignal, host: string | undefined): void {
    if (signal.aborted || host !== this.configuredDomain()) {
      throw new Error('GitHub sign-in was cancelled');
    }
  }

  private requireCredentials(action: string): CredentialStore {
    const store = this.credentials();
    if (!store) {
      throw new Error(
        `${action} needs the credentials service; mount dsh-credentials-local`,
      );
    }
    return store;
  }

  private async bestEffort(
    label: string,
    action: () => void | Promise<void>,
  ): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.logger.warn(`${label}: ${errorMessage(error)}`);
    }
  }
}
