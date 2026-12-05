import {
  isCopilotAutoTier,
  type CopilotAutoTier,
} from '../../shared/contract.ts';
import {
  InvalidHiddenModelsError,
  validateHiddenModels,
} from './hidden-models.ts';
import {
  InvalidPinnedModelsError,
  validatePinnedModels,
} from './pinned-models.ts';

export interface ModelPreferenceStore {
  writable(): boolean;
  readHidden(): readonly string[];
  writeHidden(ids: readonly string[] | undefined): Promise<void>;
  readPinned(): readonly string[];
  writePinned(ids: readonly string[] | undefined): Promise<void>;
  readAutoTier(): CopilotAutoTier | undefined;
  writeAutoTier(tier: CopilotAutoTier | undefined): Promise<void>;
}

export class InvalidAutoTierError extends Error {}

/** Account-specific picker preferences. An unknown catalog differs from a known, empty catalog. */
export class ModelPreferences {
  private readonly store: ModelPreferenceStore;
  private readonly catalogIds: () => readonly string[] | undefined;
  private readonly logger: {warn(message: string): void};

  constructor(
    store: ModelPreferenceStore,
    catalogIds: () => readonly string[] | undefined,
    logger: {warn(message: string): void},
  ) {
    this.store = store;
    this.catalogIds = catalogIds;
    this.logger = logger;
  }

  snapshot() {
    const known = this.knownIds();
    const available =
      known === undefined ? undefined : [...new Set(known)].sort();
    const autoTier = this.store.readAutoTier();
    return {
      ...(autoTier === undefined ? {} : {autoTier}),
      hiddenModels: [...new Set(this.store.readHidden())].filter(
        (id) => !available || available.includes(id),
      ),
      pinnedModels: [...new Set(this.store.readPinned())],
      ...(available === undefined
        ? {}
        : {modelCount: available.length, availableModels: available}),
    };
  }

  async setHidden(input: unknown): Promise<void> {
    const hidden = validateHiddenModels(input);
    this.requireWritable('hidden');
    const known = this.knownIds();
    if (known !== undefined && hidden.some((id) => !known.includes(id))) {
      throw new InvalidHiddenModelsError(
        'hiddenModels contains an id not in the account model list',
      );
    }
    await this.store.writeHidden(hidden.length ? hidden : undefined);
  }

  async setPinned(input: unknown): Promise<void> {
    const pinned = validatePinnedModels(input);
    this.requireWritable('pinned');
    const known = this.knownIds();
    const saved = new Set(this.store.readPinned());
    // Existing pins survive a catalog outage; only additions require live support.
    if (pinned.some((id) => !saved.has(id) && !known?.includes(id))) {
      throw new InvalidPinnedModelsError(
        'pinnedModels contains an id not in the supported account model list',
      );
    }
    await this.store.writePinned(pinned.length ? pinned : undefined);
  }

  async setAutoTier(input: unknown): Promise<void> {
    if (input !== '' && !isCopilotAutoTier(input)) {
      throw new InvalidAutoTierError(
        'autoTier must be efficiency, balance, intelligence, or an empty string',
      );
    }
    if (!this.store.writable()) {
      throw new Error(
        'saving the Auto tier needs the settings service and a profile entry',
      );
    }
    await this.store.writeAutoTier(input === '' ? undefined : input);
  }

  async reset(signal?: AbortSignal): Promise<void> {
    // One failed settings write must not prevent the other, or undo a completed login.
    if (signal?.aborted) {
      return;
    }
    try {
      await this.store.writeHidden(undefined);
    } catch (error) {
      this.warn('Could not reset hidden models', error);
    }
    if (signal?.aborted) {
      return;
    }
    try {
      await this.store.writePinned(undefined);
    } catch (error) {
      this.warn('Could not reset pinned models', error);
    }
  }

  private knownIds(): readonly string[] | undefined {
    try {
      return this.catalogIds();
    } catch (error) {
      this.warn('Could not read the model catalog', error);
      return undefined;
    }
  }

  private requireWritable(kind: 'hidden' | 'pinned'): void {
    if (!this.store.writable()) {
      throw new Error(
        `saving ${kind} models needs the settings service and a profile entry`,
      );
    }
  }

  private warn(label: string, error: unknown): void {
    this.logger.warn(
      `${label}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
