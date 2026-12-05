import {
  NANO_AIU_PER_CREDIT,
  RUN_CREDITS_KEY,
  type RunCredits,
} from '../shared/run-credits.ts';
import type {
  AssistantRunCreditsProps,
  CreditsProjectionProps,
} from './harness.ts';
import {activeLocale, text, useLocaleRevision} from './i18n.ts';

/**
 * Harness 0.2.2-rc.5 puts assistant actions in a display:contents outlet
 * before Branch and keeps Usage and the clock in the last span. Move only
 * the visual credit label; leave the native controls and their tab order alone.
 */
export function installReplyCreditsPlacement(): () => void {
  const style = document.createElement('style');
  style.textContent = `
    [data-turn-tail] > [data-clock='end']:has(
      > [data-slot='conversation.chat.assistant-actions'] > [data-copilot-bridge-reply-credits]
    ):has(> span:last-child:not([data-slot]) > span:last-child) {
      & > [data-slot='conversation.chat.assistant-actions'] > [data-copilot-bridge-reply-credits] {
        order: 1;
        margin-inline-start: 8px;
      }
      & > span:last-child:not([data-slot]) {
        order: 2;
        margin-left: 0;
      }
    }
  `;
  document.head.append(style);
  return () => style.remove();
}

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

function creditLabels(reading: RunCredits, scope: 'session' | 'reply') {
  if (reading.kind === 'unavailable') {
    return {
      short: text('creditsShort', {amount: '—'}),
      full: text(`${scope}CreditsUnavailable`),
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
    full: text(partial ? `${scope}CreditsPartial` : `${scope}Credits`, {
      amount: format.full.format(creditValue),
    }),
  };
}

function CreditsBadge({
  reading,
  scope,
}: {
  reading: RunCredits | null | undefined;
  scope: 'session' | 'reply';
}) {
  useLocaleRevision();
  if (reading === undefined || reading === null) {
    return null;
  }
  const {short, full} = creditLabels(reading, scope);
  return (
    <span
      data-copilot-bridge-reply-credits={scope === 'reply' ? '' : undefined}
      style={{
        color: 'var(--dsw-alias-label-tertiary, inherit)',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
        fontVariantNumeric: 'tabular-nums',
        lineHeight:
          scope === 'reply'
            ? 'calc(24px + var(--dsh-content-font-delta, 0px))'
            : 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
        position: 'relative',
        whiteSpace: 'nowrap',
      }}
    >
      <span aria-hidden='true' title={full}>
        {short}
      </span>
      <span
        role={scope === 'session' ? 'status' : undefined}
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

export function SessionCreditsDock({useProjection}: CreditsProjectionProps) {
  const reading = useProjection(
    RUN_CREDITS_KEY,
    (value) => value?.sessionTotal,
  );
  return <CreditsBadge reading={reading} scope='session' />;
}

export function AssistantRunCredits({
  messageId,
  useProjection,
}: AssistantRunCreditsProps) {
  const reading = useProjection(
    RUN_CREDITS_KEY,
    (value) => value?.byMessageId?.[messageId],
  );
  return <CreditsBadge reading={reading} scope='reply' />;
}
