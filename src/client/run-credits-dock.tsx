import {
  NANO_AIU_PER_CREDIT,
  RUN_CREDITS_KEY,
  type RunCredits,
} from '../shared/run-credits.ts';
import type {RunCreditsDockProps} from './harness.ts';
import {activeLocale, text, useLocaleRevision} from './i18n.ts';

const creditDecimals = 9;
const creditsFormat = {
  en: {
    compact: new Intl.NumberFormat('en', {maximumFractionDigits: 2}),
    full: new Intl.NumberFormat('en', {maximumFractionDigits: creditDecimals}),
  },
  zh: {
    compact: new Intl.NumberFormat('zh', {maximumFractionDigits: 2}),
    full: new Intl.NumberFormat('zh', {maximumFractionDigits: creditDecimals}),
  },
};

function creditLabels(reading: RunCredits) {
  if (reading.kind === 'unavailable') {
    return {
      short: text('creditsShort', {amount: '—'}),
      full: text('sessionCreditsUnavailable'),
    };
  }
  const format = creditsFormat[activeLocale()];
  const partial = reading.kind === 'partial';
  // A decimal string preserves the integer nano-AIU precision during formatting.
  const creditValue =
    `${reading.nanoAiu}e-${creditDecimals}` as Intl.StringNumericLiteral;
  const compact =
    reading.nanoAiu > 0 && reading.nanoAiu < NANO_AIU_PER_CREDIT / 100
      ? `<${format.compact.format(0.01)}`
      : format.compact.format(creditValue);
  return {
    short: text('creditsShort', {amount: partial ? `${compact}*` : compact}),
    full: text(partial ? 'sessionCreditsPartial' : 'sessionCredits', {
      amount: format.full.format(creditValue),
    }),
  };
}

export function RunCreditsDock({useProjection}: RunCreditsDockProps) {
  const reading = useProjection(RUN_CREDITS_KEY);
  useLocaleRevision();
  if (reading === undefined || reading === null) {
    return null;
  }
  const {short, full} = creditLabels(reading);
  return (
    <span
      style={{
        color: 'var(--dsw-alias-label-tertiary, inherit)',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
        position: 'relative',
        whiteSpace: 'nowrap',
      }}
    >
      <span aria-hidden='true' title={full}>
        {short}
      </span>
      <span
        role='status'
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
        }}
      >
        {full}
      </span>
    </span>
  );
}
