import {useEffect, useId, useRef, useState, useSyncExternalStore} from 'react';
import {Button} from '@deepseek-ai/dsh-client-ui-primitives';
import {
  COPILOT_AUTO_TIERS,
  isCopilotAutoTier,
  type AuthStatus,
  type CopilotAutoTier,
  type ModelCatalog,
} from '../shared/contract.ts';
import {api, errorMessage} from './api.ts';
import {ModelsTable} from './hidden-models-card.tsx';
import {text, useLocaleRevision} from './i18n.ts';
import {modelCss} from './model-styles.ts';
import {authRevision} from './store.ts';
import {css} from './styles.ts';

/** Catalog view keeps the last good rows visible during discovery and retryable failures. */
export function ModelsDisplay({
  catalog,
  loading,
  busy,
  loadError,
  saveError,
  onRefresh,
  onSave,
  onSavePins,
  onSaveAutoTier,
}: {
  readonly catalog: ModelCatalog | undefined;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly loadError?: string | undefined;
  readonly saveError?: string | undefined;
  readonly onRefresh: () => void;
  readonly onSave: (ids: readonly string[]) => Promise<void>;
  readonly onSavePins: (ids: readonly string[]) => Promise<void>;
  readonly onSaveAutoTier: (tier: CopilotAutoTier | '') => Promise<void>;
}) {
  useLocaleRevision();
  const autoTierHint = useId();
  const status = catalog?.status;
  const error =
    loadError ??
    (catalog?.state === 'error'
      ? (catalog.error ?? text('modelCatalogError'))
      : undefined);
  const discovering =
    loading || (catalog?.state === 'loading' && loadError === undefined);
  return (
    <section
      style={modelCss.page}
      aria-label={text('hiddenModelsTitle')}
      aria-busy={discovering}
    >
      <div style={css.actions}>
        <Button
          type='button'
          variant='outline'
          disabled={busy || loading}
          onClick={onRefresh}
        >
          {text('refreshModels')}
        </Button>
      </div>
      {error === undefined ? null : (
        <div role='alert' style={css.error}>
          {error}{' '}
          <Button
            type='button'
            variant='outline'
            disabled={busy || loading}
            onClick={onRefresh}
          >
            {text('retry')}
          </Button>
        </div>
      )}
      {saveError === undefined ? null : (
        <p role='alert' style={css.error}>
          {saveError}
        </p>
      )}
      {discovering ? (
        <p role='status' style={css.hint}>
          {text('loadingModels')}
        </p>
      ) : null}
      {status?.authenticated === false ? (
        <p style={css.body}>{text('modelsSignIn')}</p>
      ) : null}
      {status?.authenticated === true &&
      catalog !== undefined &&
      (catalog.models.length > 0 || catalog.state === 'ready') ? (
        <>
          {catalog.models.some(
            ({id, disabledReason}) =>
              id === 'auto' && disabledReason === undefined,
          ) ? (
            <div style={css.card}>
              <label style={css.row}>
                <span style={css.subtitle}>{text('autoOptimizeFor')}</span>
                <select
                  style={css.select}
                  aria-describedby={autoTierHint}
                  value={status.autoTier ?? ''}
                  disabled={busy || discovering || !status.configWritable}
                  onChange={(event) => {
                    const tier = event.currentTarget.value;
                    if (tier === '' || isCopilotAutoTier(tier)) {
                      void onSaveAutoTier(tier);
                    }
                  }}
                >
                  <option value=''>{text('autoTierDefault')}</option>
                  {COPILOT_AUTO_TIERS.map((tier) => (
                    <option key={tier} value={tier}>
                      {text(`autoTier_${tier}`)}
                    </option>
                  ))}
                </select>
              </label>
              <p id={autoTierHint} style={css.hint}>
                {text('autoTierHint')}
              </p>
            </div>
          ) : null}
          <ModelsTable
            status={status}
            models={catalog.models}
            busy={busy || discovering}
            onSave={onSave}
            onSavePins={onSavePins}
          />
          {!status.configWritable ? (
            <p style={css.hint}>{text('hiddenModelsReadOnly')}</p>
          ) : null}
          {!!status.hiddenModels?.length ? (
            <p style={css.hint}>{text('hiddenModelsWarning')}</p>
          ) : null}
          <p style={css.hint}>{text('modelMetadataNote')}</p>
        </>
      ) : null}
    </section>
  );
}

/** Mounted only while the signed-in user is viewing the Models tab. */
export function CopilotModelsPage({
  onStatusChange,
}: {
  readonly onStatusChange: (status: AuthStatus) => void;
}) {
  useLocaleRevision();
  const revision = useSyncExternalStore(
    authRevision.subscribe,
    authRevision.getSnapshot,
    authRevision.getSnapshot,
  );
  const [catalog, setCatalog] = useState<ModelCatalog>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const refreshRequested = useRef(false);
  const saving = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (busy) {
      return;
    }
    let alive = true;
    const current = () => alive && revision === authRevision.getSnapshot();
    setLoading(true);
    setLoadError(undefined);
    const request = refreshRequested.current
      ? api.refreshModels()
      : api.models();
    refreshRequested.current = false;
    void request
      .then(
        (value) => {
          if (!current()) {
            return;
          }
          setCatalog(value);
          if (!value.status.authenticated) {
            onStatusChange(value.status);
          }
        },
        (cause: unknown) => {
          if (current()) {
            setLoadError(errorMessage(cause));
          }
        },
      )
      .finally(() => {
        if (current()) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [revision, retry, busy, onStatusChange]);

  const save = async (persist: () => Promise<AuthStatus>) => {
    // Also guard the interval before React commits disabled buttons.
    if (saving.current) {
      return;
    }
    saving.current = true;
    const saveRevision = authRevision.getSnapshot();
    const current = () =>
      mounted.current && saveRevision === authRevision.getSnapshot();
    setBusy(true);
    setSaveError(undefined);
    try {
      const status = await persist();
      if (!current()) {
        return;
      }
      setCatalog((current) =>
        current === undefined ? current : {...current, status},
      );
      if (!status.authenticated) {
        onStatusChange(status);
      }
    } catch (cause) {
      // Retain the confirmed visibility and pin states; the same action retries inline.
      if (current()) {
        setSaveError(errorMessage(cause));
      }
    } finally {
      saving.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const refresh = () => {
    if (busy || loading) {
      return;
    }
    refreshRequested.current = true;
    setRetry((value) => value + 1);
  };
  return (
    <ModelsDisplay
      catalog={catalog}
      loading={loading}
      busy={busy}
      loadError={loadError}
      saveError={saveError}
      onRefresh={refresh}
      onSave={(ids) => save(() => api.setHiddenModels(ids))}
      onSavePins={(ids) => save(() => api.setPinnedModels(ids))}
      onSaveAutoTier={(tier) => save(() => api.setAutoTier(tier))}
    />
  );
}
