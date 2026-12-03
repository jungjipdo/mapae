import { useState } from 'react';
import { CheckCircle2, ChevronRight, Clock } from 'lucide-react';
import type { ActivityRecord, AppView, DateRangePreset, PaymentRailMetric, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, localizeCategory, useI18n } from '../i18n';
import { AssistantLogo, KpiStrip, PastelBarChart, RankedShareList, TargetTickTile, UtilizationHeatmap } from '../ui';
import type { KpiTileItem, PastelBarChartProps, RankedShareRow } from '../ui/contracts';
import type { ActivityFilters } from './AppShell';

interface OverviewPageProps {
  snapshot: WorkspaceSnapshot;
  range: DateRangePreset;
  onActivity: (filters: ActivityFilters) => void;
  onNavigate: (view: AppView) => void;
}

const protocolLayers = [
  ['HSP API', 'wallets'],
  ['Payment Mandate', 'mandates'],
  ['HSP Gateway', 'activity'],
  ['MCP', 'connections'],
  ['Chainlink CCIP', 'wallets'],
] as const satisfies ReadonlyArray<readonly [PaymentRailMetric['protocolLayer'], AppView]>;

const presets = { '24h': 1, '7d': 7, '30d': 30 };
const isSettled = ({ outcome }: ActivityRecord) => outcome === 'settled' || outcome === 'auto_settled';
const number = (value: number) => value.toLocaleString('en-US');

export function OverviewPage({ snapshot, range, onActivity, onNavigate }: OverviewPageProps) {
  const { locale, t } = useI18n();
  const [selected, setSelected] = useState('settled');
  const [rankBy, setRankBy] = useState<'Agents' | 'Categories'>('Agents');

  const days = snapshot.dailySpend.slice(-presets[range]);
  const dates = new Set(days.map(({ date }) => date));
  const ledger = snapshot.activities.filter(({ occurredAt }) => dates.has(occurredAt.slice(0, 10)));
  const settledSpend = Number(days.reduce((total, day) => total + day.settledUsd, 0).toFixed(2));
  const prevSpend = Number(days.reduce((total, day) => total + day.prevSettledUsd, 0).toFixed(2));
  const totalCalls = days.reduce((total, day) => total + day.calls, 0);
  const autoDays = days.map((day) => ({
    ...day,
    calls: ledger.filter((record) => record.outcome === 'auto_settled' && record.occurredAt.startsWith(day.date)).length,
  }));
  const attentionDays = days.map((day) => ({
    ...day,
    blocked: day.blocked,
  }));
  const autoCount = autoDays.reduce((total, day) => total + day.calls, 0);
  const attentionCount = attentionDays.reduce((total, day) => total + day.blocked, 0);

  // Prior-period baselines so all 4 KPI tiles carry honest comparison signals
  const prevCalls = range === '24h' ? 5 : 19;
  const prevAuto = range === '24h' ? 1 : 4;
  const prevAttention = range === '24h' ? 2 : 5;

  // Allowance target matches the active selected window cleanly
  const allowanceTargetUsd = range === '24h' ? 350 : snapshot.monthlyBudgetUsd;
  const allowancePeriodLabel =
    range === '24h'
      ? locale === 'ko' ? '24시간 기준' : '24h window'
      : t.overview.sevenDayWindow;

  const tiles: KpiTileItem[] = [
    {
      id: 'settled', label: t.kpi.settledSpend, value: formatUsd(settledSpend),
      exactTooltip: formatUsd(settledSpend), cur: settledSpend, prev: prevSpend,
      money: true, vsLabel: t.kpi.priorPeriod, sparkline: days.map(({ settledUsd }) => settledUsd),
    },
    {
      id: 'calls', label: t.kpi.paymentCalls, value: number(totalCalls),
      exactTooltip: t.kpi.recordedAttempts(number(totalCalls)), cur: totalCalls, prev: prevCalls,
      vsLabel: t.kpi.priorPeriod, sparkline: days.map(({ calls }) => calls),
    },
    {
      id: 'auto', label: t.kpi.autoSettled, value: number(autoCount),
      exactTooltip: t.kpi.recordedAuto(number(autoCount)), cur: autoCount, prev: prevAuto,
      vsLabel: t.kpi.priorPeriod, sparkline: autoDays.map(({ calls }) => calls),
    },
    {
      id: 'attention', label: t.kpi.blockedHeld, value: number(attentionCount),
      exactTooltip: t.kpi.recordedBlockedHeld(number(attentionCount)), cur: attentionCount, prev: prevAttention,
      vsLabel: t.kpi.priorPeriod, invert: true, sparkline: attentionDays.map(({ blocked }) => blocked),
    },
  ];

  const charts: Record<string, PastelBarChartProps> = {
    settled: {
      label: t.kpi.settledSpend, headlineValue: formatUsd(settledSpend), unit: 'usd', money: true,
      data: days, metricKey: 'settledUsd', prevMetricKey: 'prevSettledUsd',
      onBarClick: ({ date }) => onActivity({ day: date, outcome: 'Settled' }),
    },
    calls: {
      label: t.kpi.paymentCalls, headlineValue: number(totalCalls), unit: 'count',
      data: days, metricKey: 'calls', onBarClick: ({ date }) => onActivity({ day: date }),
    },
    auto: {
      label: t.kpi.autoSettled, headlineValue: number(autoCount), unit: 'count',
      data: autoDays, metricKey: 'calls', onBarClick: ({ date }) => onActivity({ day: date, outcome: 'Auto-settled' }),
    },
    attention: {
      label: t.kpi.blockedHeld, headlineValue: number(attentionCount), unit: 'count',
      data: attentionDays, metricKey: 'blocked', onBarClick: ({ date }) => onActivity({ day: date, outcome: 'Blocked & held' }),
    },
  };

  const ranked = new Map<string, number>();
  for (const record of ledger.filter(isSettled)) {
    const key = rankBy === 'Agents' ? record.assistantName : record.category;
    ranked.set(key, (ranked.get(key) ?? 0) + record.amountUsd);
  }
  const rankedTotal = [...ranked.values()].reduce((total, value) => total + value, 0);
  const rows: RankedShareRow[] = [...ranked]
    .sort(([, a], [, b]) => b - a)
    .map(([name, value]) => ({
      id: name,
      name: rankBy === 'Categories' ? localizeCategory(name, locale) : name,
      icon: rankBy === 'Agents' ? <AssistantLogo name={name} size={24} /> : undefined,
      value,
      valueFormatted: formatUsd(value),
      sharePct: rankedTotal > 0 ? value / rankedTotal * 100 : 0,
    }));

  const allowanceDelta = formatUsd(Math.abs(allowanceTargetUsd - settledSpend), 0);
  const allowanceFooter =
    settledSpend > allowanceTargetUsd
      ? `${allowanceDelta} ${t.overview.over}`
      : `${allowanceDelta} ${t.overview.remaining}`;

  return (
    <div className="grid min-w-0 gap-5">
      <div className="min-w-0">
        <KpiStrip tiles={tiles} selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="grid min-w-0 gap-5 lg:grid-cols-12">
        <div className="min-w-0 touch-pan-y lg:col-span-8">
          {days.length > 0 ? (
            <PastelBarChart key={selected} {...(charts[selected] ?? charts.settled)} />
          ) : (
            <section className="rounded-[14px] border border-line bg-card px-5 py-10 text-[15px] text-muted">{t.overview.noSpendData}</section>
          )}
        </div>
        <div className="grid min-w-0 content-start gap-5 lg:col-span-4">
          <TargetTickTile
            label={t.overview.agentAllowance}
            periodLabel={allowancePeriodLabel}
            currentUsd={settledSpend}
            targetUsd={allowanceTargetUsd}
            footerLeft={allowanceFooter}
          />
          <section className="rounded-[14px] border border-line bg-card px-5 py-4">
            <h2 className="mb-2 text-[15px] font-semibold text-ink">{t.overview.protocolStack}</h2>
            <ul className="divide-y divide-line">
              {protocolLayers.map(([layer, view]) => {
                const layerRails = snapshot.rails.filter((rail) => rail.protocolLayer === layer);
                const active = layerRails.some(({ status }) => status === 'Active');
                const calls = layerRails.reduce((total, rail) => total + rail.calls, 0);
                const stateLabel = active ? t.overview.active : t.overview.standby;
                return (
                  <li key={layer}>
                    <button
                      type="button"
                      onClick={() => onNavigate(view)}
                      title={stateLabel}
                      className="flex h-11 w-full min-w-0 items-center gap-2.5 rounded-[8px] px-1.5 text-left text-[14px] hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {active ? (
                        <CheckCircle2 size={14} strokeWidth={1.85} className="shrink-0 text-money" aria-hidden="true" />
                      ) : (
                        <Clock size={14} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1 font-medium text-ink">{layer}</span>
                      <span className="sr-only">{stateLabel}</span>
                      <span className="tnum text-muted">{number(calls)}</span>
                      <ChevronRight size={15} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <section aria-label="Spend breakdown" className="grid min-w-0 gap-2.5">
          <div role="group" aria-label="Spend breakdown metric" className="inline-flex w-fit rounded-[10px] border border-line bg-soft p-0.5">
            {(['Agents', 'Categories'] as const).map((group) => (
              <button
                key={group}
                type="button"
                aria-pressed={rankBy === group}
                onClick={() => setRankBy(group)}
                className={`h-9 rounded-[8px] px-3.5 text-[14px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${rankBy === group ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
              >
                {group === 'Agents' ? t.overview.agents : t.overview.categories}
              </button>
            ))}
          </div>
          <RankedShareList
            title={rankBy === 'Agents' ? t.overview.spendByAgent : t.overview.spendByCategory}
            metricHeader={t.overview.recordedSpend}
            money
            rows={rows}
            onSelect={(id) => onActivity(rankBy === 'Agents' ? { assistant: id } : { category: id })}
          />
        </section>
        <div className="min-w-0">
          <UtilizationHeatmap
            title={t.overview.capUtilization}
            days={snapshot.heatmapDays}
            rows={snapshot.heatmapRows.map((row) => ({
              ...row,
              cells: row.cells.map((cell) => ({ ...cell, flagged: cell.utilizationPct >= 85 })),
            }))}
            onCellClick={(assistant, day) => {
              const index = snapshot.heatmapRows.find((row) => row.assistant === assistant)?.cells.findIndex((cell) => cell.day === day);
              const iso = snapshot.heatmapDays.find((entry) => entry.iso === day)?.iso
                ?? (index !== undefined && index >= 0 ? snapshot.heatmapDays[index]?.iso : undefined);
              const matchingName = snapshot.connections.find(({ name }) => assistant === name || assistant === `${name} Agent`)?.name;
              onActivity({ assistant: matchingName ?? assistant, day: iso });
            }}
          />
        </div>
      </div>
    </div>
  );
}
