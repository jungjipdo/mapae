import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Download, X } from 'lucide-react';
import { mapaeClient } from '../data/client';
import type { ActivityRecord, DateRangePreset, HspStepTrace, WorkspaceSnapshot } from '../domain/types';
import {
  formatUsd,
  localizeCategory,
  localizeDynamicText,
  localizeOutcome,
  localizeRelativeTime,
  useI18n,
} from '../i18n';
import { explorerTxUrlForChain } from '../lib/wallet';
import { AssistantLogo, outcomeTone, StatusChip } from '../ui';
import type { ActivityFilters, SnapshotMutation } from './AppShell';
import { presentPaymentChannel } from './passKit';

interface ActivityPageProps {
  snapshot: WorkspaceSnapshot;
  range: DateRangePreset;
  filters: ActivityFilters;
  onFiltersChange: (next: ActivityFilters) => void;
  onViewMandate: (id: string) => void;
  mutate: SnapshotMutation;
  busy: boolean;
}

const outcomes = ['All', 'Settled', 'Held', 'Blocked'] as const;
const spans: Record<DateRangePreset, number> = { '24h': 1, '7d': 7 };
const stepOrder: HspStepTrace['step'][] = [
  'create_order',
  'get_order',
  'prepare_payment',
  'eip712_sign',
  'finalize_payment',
  'submit_payment',
  'query_payment',
];
const buttonClass = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line-strong bg-card px-3.5 text-[14px] font-medium whitespace-nowrap hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const driftApproveClass = 'inline-flex h-9 items-center justify-center rounded-[9px] bg-ink px-3.5 text-[13px] font-semibold whitespace-nowrap text-card shadow-[0_1px_2px_rgb(18_19_22/0.14),inset_0_1px_0_rgb(255_255_255/0.14)] transition-all duration-150 hover:opacity-90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-45';

function groupOutcome(outcome: ActivityRecord['outcome']): Exclude<(typeof outcomes)[number], 'All'> {
  if (outcome === 'held_drift') return 'Held';
  if (outcome === 'settled' || outcome === 'auto_settled') return 'Settled';
  return 'Blocked';
}

function ActivityDrawer({
  activity, close, onViewMandate, approve, approveDisabled,
}: {
  activity: ActivityRecord;
  close: () => void;
  onViewMandate: () => void;
  approve: () => void;
  approveDisabled: boolean;
}) {
  const { locale, t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const steps = new Map(activity.hspSteps.map((step) => [step.step, step]));
  const orderStep = steps.get('create_order');
  const hasOrderDetails = orderStep?.detail.includes(activity.orderId);
  const paymentMethodLabel = locale === 'ko' ? '결제 방식' : t.activity.rail;
  const facts = [
    [t.activity.orderId, activity.orderId, false],
    [t.activity.amount, `${formatUsd(activity.amountUsd)} ${activity.asset}`, false],
    [t.activity.quote, `${formatUsd(activity.quotedUsd)} ${activity.asset}`, false],
    [paymentMethodLabel, presentPaymentChannel(activity.rail, locale), false],
    [t.activity.policyDecision, localizeDynamicText(activity.reason, locale), true],
  ] as const;
  const sandboxOffchain = activity.env === 'Sandbox';
  const offchainLabel = t.v2.honest.sandboxOffchain;
  const isRealTx = (v: string | null | undefined): v is string =>
    typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
  const references: Array<[string, string | null, boolean, string | null]> = [
    ['EIP-712 Digest', activity.eip712Digest, false, null],
    [
      'Settlement Tx',
      activity.settlementTx ?? (sandboxOffchain ? offchainLabel : null),
      sandboxOffchain && !activity.settlementTx,
      isRealTx(activity.settlementTx) ? explorerTxUrlForChain(activity.settlementChainId, activity.settlementTx) : null,
    ],
    [
      'HSK Anchor Tx',
      activity.hskAnchorTx ?? (sandboxOffchain ? offchainLabel : null),
      sandboxOffchain && !activity.hskAnchorTx,
      isRealTx(activity.hskAnchorTx) ? `https://hashkey.blockscout.com/tx/${activity.hskAnchorTx}` : null,
    ],
  ];

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="activity-detail-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-[32rem] overflow-hidden border-l border-line bg-card text-ink shadow-pop backdrop:bg-tip/40 motion-safe:transition-transform motion-safe:duration-200 starting:translate-x-full"
    >
      <div className="flex h-full min-w-0 flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <StatusChip label={localizeOutcome(activity.outcome, locale)} tone={outcomeTone(activity.outcome)} />
              {activity.env === 'Live' && (
                <StatusChip label={locale === 'ko' ? '실제 온체인' : 'Live On-Chain'} tone="accent" />
              )}
            </div>
            <h2 id="activity-detail-title" className="wrap-break-word text-lg font-semibold">
              {localizeDynamicText(activity.item, locale)}
            </h2>
            <div className="mt-1.5 flex items-center gap-2 text-sm text-muted">
              <AssistantLogo name={activity.assistantName} size={18} />
              <span>{activity.assistantName} · {activity.merchant}</span>
            </div>
          </div>
          <button type="button" autoFocus onClick={close} aria-label={t.activity.closeDetails} title={t.mandates.close} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {facts.map(([label, value, wide]) => (
              <div key={label} className={wide ? 'col-span-2 min-w-0' : 'min-w-0'}>
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="tnum mt-0.5 wrap-break-word font-medium">{value}</dd>
              </div>
            ))}
          </dl>

          <section className="border-t border-line pt-4">
            <h3 className="mb-2 font-semibold">{t.activity.traceTitle}</h3>
            <ol>
              {stepOrder.map((key, index) => {
                const step = steps.get(key);
                const done = step?.status === 'ok';
                const blocked = step?.status === 'blocked';
                return (
                  <li key={key} className="relative grid min-h-10 grid-cols-[1.125rem_minmax(0,1fr)_auto] items-start gap-2.5 py-1">
                    {index < stepOrder.length - 1 && (
                      <span className="absolute top-4 bottom-[-0.5rem] left-[0.3125rem] w-px bg-line-strong" aria-hidden="true" />
                    )}
                    <span
                      aria-hidden="true"
                      className={`relative mt-1.5 size-2.5 rounded-full ring-2 ring-card ${
                        done ? 'bg-money' : blocked ? 'bg-warn' : 'bg-line-strong'
                      }`}
                    />
                    <span title={hasOrderDetails ? step?.detail : undefined}>
                      {t.activity.steps[key]}
                      <span className="ml-1.5 text-sm text-muted">
                        {done ? t.activity.stepComplete : blocked ? t.activity.stepStopped : step ? t.activity.stepPending : '—'}
                      </span>
                    </span>
                    <span className="tnum whitespace-nowrap text-muted">{step ? `${step.latencyMs} ms` : '—'}</span>
                  </li>
                );
              })}
            </ol>
          </section>

          <dl className="space-y-3 border-t border-line pt-4">
            {references.map(([label, value, simulated, explorerUrl]) => (
              <div key={label}>
                <dt className="text-sm text-muted">{label}</dt>
                {simulated ? (
                  <dd className="mt-1" data-sandbox-offchain="true">
                    <StatusChip label={value ?? offchainLabel} tone="neutral" />
                  </dd>
                ) : explorerUrl && value ? (
                  <dd className="tnum mt-0.5 wrap-anywhere font-mono text-sm">
                    <a
                      href={explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-accent underline-offset-2 hover:underline"
                    >
                      <span>{value}</span>
                      <ArrowUpRight size={14} className="shrink-0" aria-hidden="true" />
                    </a>
                  </dd>
                ) : (
                  <dd className="tnum mt-0.5 wrap-anywhere font-mono text-sm">{value ?? '—'}</dd>
                )}
              </div>
            ))}
          </dl>
        </div>

        <footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-card px-4 py-3 sm:px-6">
          {activity.outcome === 'held_drift' && (
            <button type="button" onClick={approve} disabled={approveDisabled} className={driftApproveClass}>
              <span>{t.actions.approveDrift}</span>
            </button>
          )}
          <button type="button" onClick={onViewMandate} className={buttonClass}>
            {t.actions.viewMandate}<ArrowUpRight size={15} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </footer>
      </div>
    </dialog>
  );
}

export function ActivityPage({ snapshot, range, filters, onFiltersChange, onViewMandate, mutate, busy }: ActivityPageProps) {
  const { locale, t } = useI18n();
  const [outcome, setOutcome] = useState<(typeof outcomes)[number]>('All');
  const [rail, setRail] = useState('ALL');
  const [selectedRef, setSelectedRef] = useState<{ id: string; orderId: string } | null>(null);
  const selected = selectedRef
    ? snapshot.activities.find(({ id }) => id === selectedRef.id) ??
      snapshot.activities.find(({ orderId }) => orderId === selectedRef.orderId)
    : undefined;
  const latestDate = snapshot.dailySpend.at(-1)?.date;
  const latestDayEnd = latestDate ? Date.parse(`${latestDate}T00:00:00Z`) + 86_400_000 : NaN;
  const start =
    range === '24h'
      ? Date.now() - 86_400_000
      : Number.isFinite(latestDayEnd)
        ? latestDayEnd - spans[range] * 86_400_000
        : NaN;
  const ledger = snapshot.activities.filter((record) => {
    const time = Date.parse(record.occurredAt);
    const group = groupOutcome(record.outcome);
    if (Number.isFinite(start) && time < start && !filters.day) return false;
    if (filters.assistant && filters.assistant !== record.assistantName) return false;
    if (filters.category && filters.category !== record.category) return false;
    if (filters.day && !record.occurredAt.startsWith(filters.day)) return false;
    if (filters.outcome === 'Auto-settled' && record.outcome !== 'auto_settled') return false;
    if (filters.outcome === 'Settled' && group !== 'Settled') return false;
    if (filters.outcome === 'Blocked & held' && group === 'Settled') return false;
    if (outcome !== 'All' && group !== outcome) return false;
    return rail === 'ALL' || record.rail === rail;
  }).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const activeFilters = (['assistant', 'category', 'day', 'outcome'] as const).filter((key) => filters[key]);
  const rails = new Set([...snapshot.rails.map((entry) => entry.rail), ...snapshot.activities.map((entry) => entry.rail)]);
  const canApprove = (record: ActivityRecord) => snapshot.mandates.some((entry) => entry.id === record.mandateId && entry.status === 'active');

  function formatFilterChip(key: (typeof activeFilters)[number], val: string): string {
    if (key === 'category') return localizeCategory(val, locale);
    if (key === 'outcome' && locale === 'ko') {
      if (val === 'Settled') return t.activity.outcomes.Settled;
      if (val === 'Auto-settled') return t.kpi.autoSettled;
      if (val === 'Blocked & held') return t.kpi.blockedHeld;
    }
    return val;
  }

  function approveDrift(id: string) {
    void mutate(async (current) => {
      const record = current.activities.find((entry) => entry.id === id);
      const mandate = current.mandates.find((entry) => entry.id === record?.mandateId);
      if (!record || mandate?.status !== 'active') return current;
      return mapaeClient.approveDriftActivity(current, id);
    }, t.activity.toastDriftApproved);
  }

  const heldDrifts = snapshot.activities.filter((entry) => entry.outcome === 'held_drift');
  const paymentMethodLabel = locale === 'ko' ? '결제 방식' : t.activity.rail;
  const hasAnyFilter = activeFilters.length > 0 || outcome !== 'All' || rail !== 'ALL';

  function clearAllFilters() {
    setOutcome('All');
    setRail('ALL');
    if (activeFilters.length > 0) onFiltersChange({});
  }

  return (
    <div className="grid min-w-0 gap-4">
      {heldDrifts.length > 0 && (() => {
        const singleMandate =
          heldDrifts.length === 1
            ? snapshot.mandates.find((m) => m.id === heldDrifts[0].mandateId)
            : undefined;
        const thresholdPct = singleMandate ? Number((singleMandate.driftBps / 100).toFixed(1)) : null;
        return (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-warn/45 bg-warn/[0.08] px-4 py-3 text-[13.5px]">
          <div className="min-w-0 text-ink">
            <span className="font-medium">
              {locale === 'ko'
                ? thresholdPct !== null
                  ? `설정한 가격 변동 허용폭(±${thresholdPct}%)을 초과해 보류된 주문 1건이 있습니다`
                  : `설정한 가격 변동 허용폭을 초과해 보류된 주문 ${heldDrifts.length}건이 있습니다`
                : thresholdPct !== null
                  ? `1 order held for exceeding ±${thresholdPct}% price-drift limit`
                  : `${heldDrifts.length} orders held for exceeding custom price-drift limit`}
            </span>
          </div>
          {heldDrifts.length === 1 && canApprove(heldDrifts[0]) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => approveDrift(heldDrifts[0].id)}
              className={driftApproveClass}
            >
              <span>{t.actions.approveDrift}</span>
            </button>
          )}
        </div>
        );
      })()}

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div role="group" aria-label={t.activity.status} className="inline-flex max-w-full overflow-x-auto rounded-[10px] border border-line bg-soft p-0.5">
          {outcomes.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={outcome === key}
              onClick={() => {
                setOutcome(key);
                if (filters.outcome) onFiltersChange({ ...filters, outcome: undefined });
              }}
              className={`h-9 whitespace-nowrap rounded-[8px] px-2.5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-accent sm:px-3 sm:text-[14px] ${outcome === key ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
            >
              {t.activity.outcomes[key]}
            </button>
          ))}
        </div>
        <select
          aria-label={paymentMethodLabel}
          value={rail}
          onChange={(event) => setRail(event.target.value)}
          className="h-10 min-w-0 max-w-full rounded-[10px] border border-line-strong bg-card px-3 text-[13.5px] text-ink focus-visible:outline-2 focus-visible:outline-accent sm:text-[14px]"
        >
          <option value="ALL">{t.activity.allRails}</option>
          {[...rails].map((item) => (
            <option key={item} value={item}>
              {presentPaymentChannel(item, locale)}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => mapaeClient.exportActivitiesCsv(ledger)} className={`ml-auto ${buttonClass}`}>
          <Download size={16} strokeWidth={1.5} aria-hidden="true" />
          {t.actions.exportCsv}
        </button>
      </div>

      {activeFilters.length > 0 && (
        <div role="group" aria-label="Active filters" className="flex flex-wrap items-center gap-2">
          {activeFilters.map((key) => (
            <button
              key={key}
              type="button"
              aria-label={`Remove ${key} filter: ${filters[key]}`}
              onClick={() => onFiltersChange({ ...filters, [key]: undefined })}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-accent/[.08] px-3 text-[14px] font-medium text-ink hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent"
            >
              {formatFilterChip(key, filters[key] ?? '')}<X size={14} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            onClick={clearAllFilters}
            className="inline-flex h-9 items-center rounded-[8px] px-2.5 text-[13px] font-medium text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t.actions.clearFilters}
          </button>
        </div>
      )}

      <section aria-label={t.nav.activity} className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <table className="block w-full border-collapse text-[14px] md:table">
          <thead className="sr-only md:not-sr-only md:table-header-group">
            <tr className="border-b border-line bg-side/50 text-left text-[13px] text-muted">
              <th scope="col" className="px-4 py-3.5 font-medium">{t.activity.time}</th>
              <th scope="col" className="px-4 py-3.5 font-medium">{t.activity.agent}</th>
              <th scope="col" className="px-4 py-3.5 font-medium">{t.activity.merchantItem}</th>
              <th scope="col" className="px-4 py-3.5 font-medium">{paymentMethodLabel}</th>
              <th scope="col" className="px-4 py-3.5 text-right font-medium">{t.activity.amount}</th>
              <th scope="col" className="px-4 py-3.5 font-medium">{t.activity.status}</th>
              <th scope="col" className="px-4 py-3.5 text-right font-medium">{t.activity.action}</th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-line md:table-row-group">
            {ledger.map((record) => (
              <tr
                key={record.id}
                onClick={() => setSelectedRef({ id: record.id, orderId: record.orderId })}
                className="block cursor-pointer hover:bg-soft/55 focus-within:bg-soft/55 md:table-row"
              >
                {/* Compact 2-line mobile ledger row (< md) */}
                <td className="block px-4 py-3 md:hidden">
                  <div className="flex items-baseline justify-between gap-2">
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={(event) => { event.stopPropagation(); setSelectedRef({ id: record.id, orderId: record.orderId }); }}
                      className="min-w-0 flex-1 truncate rounded-[6px] text-left text-[14.5px] font-medium text-ink hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {localizeDynamicText(record.item, locale)}
                    </button>
                    <span className="tnum shrink-0 text-[14.5px] font-semibold whitespace-nowrap text-ink">
                      {formatUsd(record.amountUsd)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[12.5px] text-muted">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <AssistantLogo name={record.assistantName} size={16} />
                      <span className="truncate">{record.assistantName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{record.merchant}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <StatusChip label={localizeOutcome(record.outcome, locale)} tone={outcomeTone(record.outcome)} />
                      <time className="tnum whitespace-nowrap" dateTime={record.occurredAt} title={record.occurredAt}>
                        {localizeRelativeTime(record.relativeTime, locale)}
                      </time>
                    </div>
                  </div>
                  {record.outcome === 'held_drift' && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        disabled={busy || !canApprove(record)}
                        onClick={(event) => { event.stopPropagation(); approveDrift(record.id); }}
                        className={driftApproveClass}
                      >
                        <span>{t.actions.approveDrift}</span>
                      </button>
                    </div>
                  )}
                </td>

                {/* Desktop table cells (>= md) */}
                <td className="hidden tnum whitespace-nowrap text-muted md:table-cell md:px-4 md:py-4" title={record.occurredAt}>
                  <time dateTime={record.occurredAt}>{localizeRelativeTime(record.relativeTime, locale)}</time>
                </td>
                <td className="hidden min-w-0 font-medium text-ink-2 md:table-cell md:px-4 md:py-4">
                  <span className="inline-flex items-center gap-2">
                    <AssistantLogo name={record.assistantName} size={20} />
                    <span className="wrap-break-word">{record.assistantName}</span>
                  </span>
                </td>
                <td className="hidden min-w-0 md:table-cell md:px-4 md:py-4">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={(event) => { event.stopPropagation(); setSelectedRef({ id: record.id, orderId: record.orderId }); }}
                    className="block max-w-full rounded-[6px] text-left text-[15px] font-medium wrap-break-word text-ink hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {localizeDynamicText(record.item, locale)}
                  </button>
                  <div className="mt-0.5 text-[13px] wrap-break-word text-muted">{record.merchant}</div>
                </td>
                <td className="hidden text-muted md:table-cell md:px-4 md:py-4">
                  {presentPaymentChannel(record.rail, locale)}
                </td>
                <td className="hidden tnum text-right text-[15px] font-semibold whitespace-nowrap text-ink md:table-cell md:px-4 md:py-4">
                  {formatUsd(record.amountUsd)}
                </td>
                <td className="hidden md:table-cell md:px-4 md:py-4">
                  <StatusChip label={localizeOutcome(record.outcome, locale)} tone={outcomeTone(record.outcome)} />
                </td>
                <td className="hidden text-right md:table-cell md:px-4 md:py-4">
                  {record.outcome === 'held_drift' && (
                    <button
                      type="button"
                      disabled={busy || !canApprove(record)}
                      onClick={(event) => { event.stopPropagation(); approveDrift(record.id); }}
                      className={driftApproveClass}
                    >
                      <span>{t.actions.approveDrift}</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {ledger.length === 0 && (
              <tr className="block md:table-row">
                <td colSpan={7} className="block px-4 py-12 text-center md:table-cell">
                  <p className="text-[15px] font-medium text-ink">
                    {snapshot.activities.length === 0 ? t.activity.emptyTitle : t.activity.noMatching}
                  </p>
                  {snapshot.activities.length === 0 ? (
                    <p className="mt-1.5 text-[13.5px] text-muted">
                      {t.activity.emptyBody}
                    </p>
                  ) : (
                    hasAnyFilter && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className={`${buttonClass} mt-3`}
                      >
                        {t.actions.clearFilters}
                      </button>
                    )
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {selected && (
        <ActivityDrawer
          activity={selected}
          close={() => setSelectedRef(null)}
          onViewMandate={() => onViewMandate(selected.mandateId)}
          approve={() => approveDrift(selected.id)}
          approveDisabled={busy || !canApprove(selected)}
        />
      )}
    </div>
  );
}
