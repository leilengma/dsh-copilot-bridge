/**
 * @fileoverview dsh-copilot-bridge Host plugin.
 *
 * Runs the GitHub OAuth device flow against github.com or a GitHub Enterprise
 * host and stores the result in the bridge's own credential record
 * `copilot-bridge/github`. The native `llm-pi-ai/github-copilot` record is
 * never read or written.
 *
 * The enterprise host is a volatile config field: the Settings page writes it
 * into the profile's `cordis.patch.yml` through the settings service, and the
 * Loader updates it live without remounting the plugin.
 */

import type {Context} from '@deepseek-ai/cordis';
import {bridgeConfig, Config} from './harness/config.ts';
export {Config};
// Type-only: augment `Context` with `credentials`, `settings`, `connection`, and `fiber.entry`.
import type {} from '@deepseek-ai/dsh-credentials';
import type {} from '@deepseek-ai/dsh-settings';
import type {} from '@deepseek-ai/dsh-client-connection';
import type {} from '@deepseek-ai/cordis-plugin-loader';
import {BRIDGE_PROVIDER, BRIDGE_RECORD_KEY} from '../shared/contract.ts';
import {AuthController} from './auth/auth-controller.ts';
import {ModelPreferences} from './harness/model-preferences.ts';
import {createCopilotUsage} from './copilot/copilot-usage.ts';
import {createCopilotMetadata} from './copilot/copilot-metadata.ts';
import {DiscoveryCoordinator} from './harness/discovery-coordinator.ts';
import {authRoutes} from './harness/routes.ts';
import {readBridgeAccount} from './harness/bridge-credentials.ts';
import {AccessTokenManager} from './auth/access-token.ts';
import {LiveCatalog, selectableCatalog} from './copilot/live-catalog.ts';
import {BridgeAdapter} from './harness/llmAdapter/bridge-adapter.ts';
import {StockCopilot} from './harness/llmAdapter/stock-copilot.ts';
import type {ImageAttachment} from './harness/llmAdapter/transcript.ts';
import {normalizeEnterpriseDomain} from './copilot/enterprise.ts';
import {runCreditsProjection} from './harness/run-credits.ts';

export const name = 'copilot-bridge';

/** No hard inject: `credentials`, `settings`, and `connection` are optional and resolved when present. */
export const inject: string[] = [];

function registerRoutes(
  ctx: Context,
  auth: AuthController,
  catalog: LiveCatalog,
  accessToken: AccessTokenManager['current'],
  refresh: () => Promise<void>,
): void {
  const readAccount = () => readBridgeAccount(ctx.get('credentials'));
  const metadata = createCopilotMetadata({readAccount, accessToken});
  const usage = createCopilotUsage({readAccount});
  // `connection.fetch` routes run only after the shared `/api` channel applied its
  // trust and authentication policy; `webServer.register` would be unauthenticated.
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const {fetch} = connectionCtx.connection;
      const disposers = authRoutes(
        auth,
        catalog,
        metadata,
        usage,
        () => ctx.get('attachments') !== undefined,
        refresh,
      ).map((route) => fetch.register(route));
      return async () => {
        for (const dispose of disposers.reverse()) {
          await dispose();
        }
      };
    }, `${name}: Web sign-in routes`);
  });
}

export function apply(ctx: Context, config: Config): void {
  const configStore = bridgeConfig(ctx, config);
  const notify = () => ctx.emit('llm/models-updated', BRIDGE_PROVIDER);
  const readAccount = async () => {
    const account = await readBridgeAccount(ctx.get('credentials'));
    return account?.enterpriseHost ===
      normalizeEnterpriseDomain(configStore.read())
      ? account
      : undefined;
  };
  const tokens = new AccessTokenManager(readAccount, ctx.logger);
  const catalog = new LiveCatalog(() => tokens.current(), ctx.logger);
  const discovery = new DiscoveryCoordinator(
    catalog,
    tokens,
    readAccount,
    notify,
  );
  const preferences = new ModelPreferences(
    configStore,
    () => {
      const snapshot = catalog.snapshot();
      return (
        snapshot &&
        selectableCatalog(snapshot.models).flatMap((model) =>
          model.supported ? [model.id] : [],
        )
      );
    },
    ctx.logger,
  );
  const auth = new AuthController(
    () => ctx.get('credentials'),
    configStore,
    preferences,
    {
      info: (message) => ctx.logger.info(`${name}: ${message}`),
      warn: (message) => ctx.logger.warn(`${name}: ${message}`),
      error: (error) => ctx.logger.error(error),
    },
    {
      onSignedIn: () => discovery.discover(),
      onSignedOut: () => discovery.reset(),
    },
  );
  ctx.effect(() => () => auth.dispose(), `${name}: stop device-flow polling`);
  ctx.effect(
    () => () => discovery.dispose(),
    `${name}: dispose live catalog and access tokens`,
  );
  ctx.on('credentials/record-updated', (key) => {
    if (key !== BRIDGE_RECORD_KEY) {
      return;
    }
    discovery.reset();
    void discovery.discover();
  });
  ctx.on('loader/volatile-update', (paths) => {
    if (paths.some((path) => path[0] === 'enterpriseUrl')) {
      auth.cancelLogin();
      discovery.reset();
      void preferences.reset();
      void discovery.discover();
    } else if (
      paths.some(
        (path) => path[0] === 'hiddenModels' || path[0] === 'pinnedModels',
      )
    ) {
      notify();
    }
  });
  ctx.inject(['credentials'], (credentialsCtx) => {
    void discovery.discover();
    credentialsCtx.effect(
      () => () => discovery.reset(),
      `${name}: credentials lifetime`,
    );
  });
  ctx.inject(['llm'], (llmCtx) => {
    const adapter = new BridgeAdapter(discovery, tokens, {
      hidden: () => configStore.readHidden(),
      pinned: () => configStore.readPinned(),
      autoTier: () => configStore.readAutoTier(),
      managedModel: () => discovery.managedModel,
      ...(config.experimentalStockAdapter ? {stock: new StockCopilot()} : {}),
      get loadImage() {
        const attachments = llmCtx.get('attachments');
        if (attachments === undefined) {
          return undefined;
        }
        return async (ref: ImageAttachment, signal?: AbortSignal) => {
          const image = await attachments.readImage(ref, signal);
          return {
            data: Buffer.from(image.data).toString('base64'),
            mimeType: image.ref.mediaType,
          };
        };
      },
    });
    llmCtx.llm.registerAdapter([BRIDGE_PROVIDER], adapter);
    llmCtx.inject(['attachments'], (attachmentsCtx) => {
      notify();
      attachmentsCtx.effect(
        () => () => notify(),
        `${name}: attachment capabilities lifetime`,
      );
    });
  });

  ctx.inject(['sessionProjections'], async (projectionCtx) => {
    await projectionCtx.sessionProjections.register(runCreditsProjection);
  });

  // This plugin ships its own Settings page; hide the generated form.
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(
      () => settingsCtx.settings.configure({auto: false}, ctx.fiber),
      `${name}: custom settings page`,
    );
  });

  registerRoutes(
    ctx,
    auth,
    catalog,
    (signal) => tokens.current(signal),
    () => discovery.discover(),
  );
}
