import type {Context, Volatile} from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type {} from '@deepseek-ai/dsh-settings';
import type {} from '@deepseek-ai/cordis-plugin-loader';
import {
  COPILOT_AUTO_TIERS,
  type CopilotAutoTier,
} from '../../shared/contract.ts';
import type {EnterpriseConfig} from '../auth/auth-controller.ts';
import type {ModelPreferenceStore} from './model-preferences.ts';

/** Parsed live settings supplied to the host plugin. */
export interface Config {
  /** GitHub Enterprise URL or host (e.g. `https://octocorp.ghe.com/`); blank means github.com. */
  enterpriseUrl: Volatile<string>;
  hiddenModels: Volatile<string[]>;
  pinnedModels: Volatile<string[]>;
  autoTier: Volatile<CopilotAutoTier | ''>;
  experimentalStockAdapter?: boolean;
}

/** Schema supplied to the Harness loader; its parsed fields are volatile refs. */
export const Config = z.object({
  experimentalStockAdapter: z.boolean().default(false),
  autoTier: z
    .union([
      ...COPILOT_AUTO_TIERS.map((tier) => z.const(tier)),
      z.const('' as const),
    ])
    .description(
      'Copilot Auto optimization tier. Leave blank for the provider default.',
    )
    .default('')
    .volatile(),
  pinnedModels: z
    .array(z.string())
    .description(
      'GitHub Copilot model ids pinned to the top of bridge model selection. Cleared on sign-out and sign-in.',
    )
    .default([])
    .volatile(),
  hiddenModels: z
    .array(z.string())
    .description(
      'GitHub Copilot model ids hidden from model selection. Cleared on sign-out and sign-in.',
    )
    .default([])
    .volatile(),
  enterpriseUrl: z
    .string()
    .description(
      'GitHub Enterprise URL or host, e.g. https://octocorp.ghe.com/. Leave blank for github.com.',
    )
    .default('')
    .volatile(),
}) satisfies () => Config;

const ENTERPRISE_URL_FIELD = 'enterpriseUrl';

export function bridgeConfig(
  ctx: Context,
  config: Config,
): EnterpriseConfig & ModelPreferenceStore {
  const entryId = ctx.fiber.entry?.options.id;
  return {
    read: () => config.enterpriseUrl.get() ?? '',
    writable: () => entryId !== undefined && ctx.get('settings') !== undefined,
    readHidden: () => config.hiddenModels.get() ?? [],
    async writeHidden(ids) {
      const settings = ctx.get('settings');
      if (settings === undefined || entryId === undefined) {
        throw new Error(
          'saving hidden models needs the settings service and a profile entry',
        );
      }
      if (ids === undefined) {
        await settings.mutate(entryId, [{op: 'unset', path: ['hiddenModels']}]);
      } else {
        await settings.update(entryId, {hiddenModels: [...ids]});
      }
    },
    readAutoTier: () => config.autoTier.get() || undefined,
    async writeAutoTier(tier) {
      const settings = ctx.get('settings');
      if (settings === undefined || entryId === undefined) {
        throw new Error(
          'saving the Auto tier needs the settings service and a profile entry',
        );
      }
      if (tier === undefined) {
        await settings.mutate(entryId, [{op: 'unset', path: ['autoTier']}]);
      } else {
        await settings.update(entryId, {autoTier: tier});
      }
    },
    readPinned: () => config.pinnedModels.get() ?? [],
    async writePinned(ids) {
      const settings = ctx.get('settings');
      if (settings === undefined || entryId === undefined) {
        throw new Error(
          'saving pinned models needs the settings service and a profile entry',
        );
      }
      if (ids === undefined) {
        await settings.mutate(entryId, [{op: 'unset', path: ['pinnedModels']}]);
      } else {
        await settings.update(entryId, {pinnedModels: [...ids]});
      }
    },
    async write(host) {
      const settings = ctx.get('settings');
      if (settings === undefined || entryId === undefined) {
        throw new Error(
          'saving the enterprise URL needs the settings service and a profile entry',
        );
      }
      if (host === undefined) {
        await settings.mutate(entryId, [
          {op: 'unset', path: [ENTERPRISE_URL_FIELD]},
        ]);
      } else {
        await settings.update(entryId, {
          [ENTERPRISE_URL_FIELD]: `https://${host}/`,
        });
      }
    },
  };
}
