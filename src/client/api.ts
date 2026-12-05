import {
  API_BASE,
  type ApiEnvelope,
  type AuthStatus,
  type EnterpriseUrlRequest,
  type HiddenModelsRequest,
  type PinnedModelsRequest,
  type ModelCatalog,
  type CopilotUsage,
  type CopilotAutoTier,
} from '../shared/contract.ts';

interface BridgeResponses {
  '/status': AuthStatus;
  '/models': ModelCatalog;
  '/models/refresh': ModelCatalog;
  '/usage': CopilotUsage;
  '/login': AuthStatus;
  '/logout': AuthStatus;
  '/hidden-models': AuthStatus;
  '/pinned-models': AuthStatus;
  '/auto-tier': AuthStatus;
  '/enterprise-url': AuthStatus;
}

async function call<Path extends keyof BridgeResponses>(
  path: Path,
  init: RequestInit = {},
): Promise<BridgeResponses[Path]> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body === undefined ? {} : {'content-type': 'application/json'}),
    },
    cache: 'no-store',
  });
  let payload: ApiEnvelope<BridgeResponses[Path]>;
  try {
    // These paths are served by the bridge host using the shared envelope.
    payload = (await response.json()) as ApiEnvelope<BridgeResponses[Path]>;
  } catch {
    throw new Error(`GitHub Copilot request failed (HTTP ${response.status})`);
  }
  if (!payload.ok) {
    throw new Error(payload.error);
  }
  if (!response.ok) {
    throw new Error(`GitHub Copilot request failed (HTTP ${response.status})`);
  }
  return payload.value;
}

/** Typed client for the Host routes in `src/host/index.ts`. */
export const api = {
  status: () => call('/status'),
  models: () => call('/models'),
  refreshModels: () => call('/models/refresh', {method: 'POST'}),
  usage: () => call('/usage'),
  login: () => call('/login', {method: 'POST'}),
  logout: () => call('/logout', {method: 'POST'}),
  setHiddenModels(hiddenModels: readonly string[]) {
    const body: HiddenModelsRequest = {hiddenModels};
    return call('/hidden-models', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  setAutoTier(autoTier: CopilotAutoTier | '') {
    return call('/auto-tier', {
      method: 'POST',
      body: JSON.stringify({autoTier}),
    });
  },
  setPinnedModels(pinnedModels: readonly string[]) {
    const body: PinnedModelsRequest = {pinnedModels};
    return call('/pinned-models', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  setEnterpriseUrl(enterpriseUrl: string) {
    const body: EnterpriseUrlRequest = {enterpriseUrl};
    return call('/enterprise-url', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
