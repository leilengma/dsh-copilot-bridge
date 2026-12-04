import type {CopilotAccount} from '../auth/account.ts';
import type {AccessTokenManager} from '../auth/access-token.ts';
import {readCopilotManagedModel} from '../copilot/copilot-managed-settings.ts';
import type {CatalogSnapshot, LiveCatalog} from '../copilot/live-catalog.ts';

/** Coordinates model discovery for a plugin mount; reset ends the current account lifetime. */
export class DiscoveryCoordinator {
  private readonly catalog: LiveCatalog;
  private readonly tokens: Pick<
    AccessTokenManager,
    'reset' | 'dispose' | 'onRefresh'
  >;
  private readonly readAccount: () => Promise<CopilotAccount | undefined>;
  private readonly notify: () => void;
  private epoch = 0;
  private disposed = false;
  private pendingManaged: AbortController | undefined;
  private model: string | undefined;

  constructor(
    catalog: LiveCatalog,
    tokens: Pick<AccessTokenManager, 'reset' | 'dispose' | 'onRefresh'>,
    readAccount: () => Promise<CopilotAccount | undefined>,
    notify: () => void,
  ) {
    this.catalog = catalog;
    this.tokens = tokens;
    this.readAccount = readAccount;
    this.notify = notify;
    catalog.onChange(notify);
    tokens.onRefresh(() => {
      void this.discover();
    });
  }

  get managedModel(): string | undefined {
    return this.model;
  }

  /** Explicit refresh. Managed settings are optional and never block catalog discovery. */
  async discover(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const epoch = this.epoch;
    const account = await this.readAccount();
    if (!account || epoch !== this.epoch) {
      return;
    }
    if (!this.pendingManaged) {
      void this.refreshManaged(account);
    }
    // LiveCatalog records the error for the picker and the management routes.
    await this.catalog.refresh().catch(() => {});
  }

  /** Adapter read: an error notification is not a request to retry discovery. */
  async ready(): Promise<CatalogSnapshot> {
    const epoch = this.epoch;
    this.ensureCurrent(epoch);
    const account = await this.readAccount();
    this.ensureCurrent(epoch);
    if (!account) {
      return {generation: -1, models: []};
    }
    const catalog = this.catalog;
    const state = catalog.state();
    if (state.status === 'error' && !catalog.snapshot()) {
      throw new Error(state.error);
    }
    const snapshot = await catalog.ready();
    this.ensureCurrent(epoch);
    return snapshot;
  }

  reset(): void {
    if (this.disposed) {
      return;
    }
    this.endLifetime();
    this.tokens.reset();
    this.catalog.reset();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.endLifetime();
    // Disposal also removes the refresh and change listeners installed above.
    this.tokens.dispose();
    this.catalog.dispose();
  }

  private endLifetime(): void {
    this.epoch++;
    this.pendingManaged?.abort();
    this.pendingManaged = undefined;
    this.model = undefined;
  }

  private ensureCurrent(epoch: number): void {
    if (this.disposed || epoch !== this.epoch) {
      throw new Error('Copilot account changed');
    }
  }

  private async refreshManaged(account: CopilotAccount): Promise<void> {
    const request = new AbortController();
    this.pendingManaged = request;
    try {
      const model = await readCopilotManagedModel(account, {
        signal: request.signal,
      });
      if (!request.signal.aborted && model !== this.model) {
        this.model = model;
        this.notify();
      }
    } finally {
      if (this.pendingManaged === request) {
        this.pendingManaged = undefined;
      }
    }
  }
}
