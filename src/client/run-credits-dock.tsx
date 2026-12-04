import {NANO_AIU_PER_CREDIT, RUN_CREDITS_KEY} from '../shared/run-credits.ts';
import type {RunCreditsDockProps} from './harness.ts';
import {activeLocale, text, useLocaleRevision} from './i18n.ts';

const creditsFormat = {
  en: new Intl.NumberFormat('en', {maximumFractionDigits: 9}),
  zh: new Intl.NumberFormat('zh', {maximumFractionDigits: 9}),
};

export function RunCreditsDock({useProjection}: RunCreditsDockProps) {
  const reading = useProjection(RUN_CREDITS_KEY);
  useLocaleRevision();
  if (reading === undefined || reading === null) {
    return null;
  }
  const label =
    reading.kind === 'unavailable'
      ? text('runCreditsUnavailable')
      : text(reading.kind === 'partial' ? 'runCreditsPartial' : 'runCredits', {
          amount: creditsFormat[activeLocale()].format(
            reading.nanoAiu / NANO_AIU_PER_CREDIT,
          ),
        });
  return (
    <span
      role='status'
      style={{
        color: 'var(--dsw-alias-label-secondary, inherit)',
        fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
        fontVariantNumeric: 'tabular-nums',
        textAlign: 'center',
      }}
    >
      {label}
    </span>
  );
}
