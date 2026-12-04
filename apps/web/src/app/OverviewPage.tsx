import { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
} from 'lucide-react';
import type { ActivityRecord, AppView, DateRangePreset, WorkspaceSnapshot } from '../domain/types';
import {
  formatUsd,
  localizeCategory,
  localizeDynamicText,
  localizeMandateStatus,
  localizeOutcome,
  useI18n,
} from '../i18n';
import {
  AssistantLogo,
  mandateStatusTone,
  outcomeTone,
  PastelBarChart,
  RankedShareList,
  StatusChip,
  UtilizationHeatmap,
} from '../ui';
import type { PastelBarChartProps, RankedShareRow } from '../ui/contracts';
import type { ActivityFilters } from './AppShell';
import { presentPaymentChannel } from './passKit';

interface OverviewPageProps {
  snapshot: WorkspaceSnapshot;
  range: DateRangePreset;
  onActivity: (filters: ActivityFilters) => void;
  onNavigate: (view: AppView) => void;
  onViewMandate?: (id: string) => void;
  busy?: boolean;
}

const presets: Record<DateRangePreset, number> = { '24h': 1, '7d': 7 };
const isSettled = ({ outcome }: ActivityRecord) => outcome === 'settled' || outcome === 'auto_settled';

export function OverviewPage({
  snapshot,
  range,
  onActivity,
  onNavigate,
  onViewMandate,
}: OverviewPageProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const [chartMetric, setChartMetric] = useState<'settled' | 'calls' | 'attention'>('settled');
  const [rankBy, setRankBy] = useState<'Agents' | 'Categories'>('Agents');
  const [showAnalyticsOverride, setShowAnalyticsOverride] = useState<boolean | null>(null);

  const days = snapshot.dailySpend.slice(-presets[range]);
  const dates = new Set(days.map(({ date }) => date));
  const cutoff24hMs = Date.now() - 24 * 3600 * 1000;
  const ledger =
    range === '24h'
      ? snapshot.activities.filter(({ occurredAt }) => {
          const ms = Date.parse(occurredAt);
          return Number.isFinite(ms) ? ms >= cutoff24hMs : dates.has(occurredAt.slice(0, 10));
        })
      : snapshot.activities.filter(({ occurredAt }) => dates.has(occurredAt.slice(0, 10)));

  const settledSpend =
    range === '24h'
      ? Number(ledger.filter(isSettled).reduce((total, a) => total + a.amountUsd, 0).toFixed(2))
      : Number(days.reduce((total, day) => total + day.settledUsd, 0).toFixed(2));
  const settledCount = ledger.filter(isSettled).length;
  const attentionCount = ledger.filter((a) => !isSettled(a)).length;

  const activeMandates = snapshot.mandates.filter((m) => m.status === 'active');
  const pendingMandates = snapshot.mandates.filter((m) => m.status === 'pending');
  const heldDrifts = snapshot.activities.filter((a) => a.outcome === 'held_drift');

  const computedPassRemaining = Number(
    activeMandates
      .reduce((sum, m) => sum + Math.max(0, m.capUsd - m.spentUsd - m.reservedUsd), 0)
      .toFixed(2),
  );
  const availablePassAllowanceUsd = snapshot.availablePassAllowanceUsd ?? computedPassRemaining;
  const activePassCount = snapshot.activePassCount ?? activeMandates.length;
  const connectedAssistants = snapshot.connections.filter((c) => c.status === 'Connected').length;
  const calls24h = snapshot.connections.reduce((sum, c) => sum + c.calls24h, 0);

  const showAnalytics = showAnalyticsOverride ?? Boolean(snapshot.isSampleData);

  const featuredPasses = [...pendingMandates, ...activeMandates].slice(0, 4);
  const recentActivities = snapshot.activities.slice(0, 5);

  const chartDays =
    range === '24h'
      ? [
          {
            date: 'rolling-24h',
            label: isKo ? '최근 24시간' : 'Last 24h',
            settledUsd: settledSpend,
            prevSettledUsd: 0,
            calls: ledger.length,
            blocked: attentionCount,
            isPartial: true,
          },
        ]
      : days;

  const charts: Record<'settled' | 'calls' | 'attention', PastelBarChartProps> = {
    settled: {
      label: t.kpi.settledSpend,
      headlineValue: formatUsd(settledSpend),
      unit: 'usd',
      money: true,
      data: chartDays,
      metricKey: 'settledUsd',
      prevMetricKey: snapshot.isSampleData && range === '7d' ? 'prevSettledUsd' : undefined,
      onBarClick: ({ date }) => onActivity(range === '24h' ? { outcome: 'Settled' } : { day: date, outcome: 'Settled' }),
    },
    calls: {
      label: t.kpi.paymentCalls,
      headlineValue: ledger.length.toLocaleString('en-US'),
      unit: 'count',
      data: chartDays,
      metricKey: 'calls',
      onBarClick: ({ date }) => onActivity(range === '24h' ? {} : { day: date }),
    },
    attention: {
      label: t.kpi.blockedHeld,
      headlineValue: attentionCount.toLocaleString('en-US'),
      unit: 'count',
      data: chartDays,
      metricKey: 'blocked',
      onBarClick: ({ date }) => onActivity(range === '24h' ? { outcome: 'Blocked & held' } : { day: date, outcome: 'Blocked & held' }),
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
      sharePct: rankedTotal > 0 ? (value / rankedTotal) * 100 : 0,
    }));

  const kpiCards = (
    <dl className="grid min-w-0 gap-3 sm:grid-cols-3 sm:gap-3.5">
      <div className="min-w-0 rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card sm:px-5 sm:py-4">
        <dt className="text-[13.5px] font-medium text-muted">
          {isKo ? '사용 가능 패스 한도' : 'Available pass allowance'}
        </dt>
        <dd
          data-testid="kpi-value"
          className="tnum mt-2 text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[32px]"
        >
          {formatUsd(availablePassAllowanceUsd)}
        </dd>
        <p className="mt-1.5 text-[13px] text-muted">
          {activePassCount > 0
            ? isKo
              ? `활성 결제 패스 ${activePassCount}개의 잔여 한도 합계`
              : `Remaining cap across ${activePassCount} active ${activePassCount === 1 ? 'pass' : 'passes'}`
            : isKo
              ? '발급된 활성 패스 없음'
              : 'No active passes issued yet'}
        </p>
      </div>

      <div className="min-w-0 rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card sm:px-5 sm:py-4">
        <dt className="text-[13.5px] font-medium text-muted">
          {isKo ? `정산 완료 지출 (${range})` : `Settled spend (${range})`}
        </dt>
        <dd className="tnum mt-2 truncate text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[32px]">
          {formatUsd(settledSpend)}
        </dd>
        <p className="mt-1.5 text-[13px] text-muted">
          {isKo
            ? `정산 ${settledCount}건 · 차단·보류 ${attentionCount}건`
            : `${settledCount} settled · ${attentionCount} blocked or held`}
        </p>
      </div>

      <div className="min-w-0 rounded-[14px] border border-line bg-card px-4 py-3.5 shadow-card sm:px-5 sm:py-4">
        <dt className="text-[13.5px] font-medium text-muted">
          {snapshot.isSampleData
            ? isKo ? '샘플 활성 비서' : 'Sample active assistants'
            : isKo ? '실제 연결된 AI 비서' : 'Connected AI assistants'}
        </dt>
        <dd className="tnum mt-2 truncate text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[32px]">
          {connectedAssistants}
          <span className="text-[18px] font-medium text-muted"> / {snapshot.connections.length}</span>
        </dd>
        <p className="mt-1.5 text-[13px] text-muted">
          {calls24h > 0
            ? isKo
              ? snapshot.isSampleData
                ? `샘플 24시간 기록 ${calls24h}건`
                : `최근 24시간 MCP 호출 ${calls24h}회`
              : snapshot.isSampleData
                ? `${calls24h} sample events in last 24h`
                : `${calls24h} MCP calls in the last 24h`
            : isKo
              ? 'MCP 연결 대기 중 (0회 호출)'
              : 'Waiting for first MCP connection'}
        </p>
      </div>
    </dl>
  );

  return (
    <div className="grid min-w-0 gap-5">
      {/* Urgent Action Bar — surfaces ONLY when approvals or drift holds need a click */}
      {(pendingMandates.length > 0 || heldDrifts.length > 0) && (
        <section
          aria-label={isKo ? '지금 확인할 항목' : 'Action required'}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-warn/45 bg-warn/[0.08] px-4 py-3"
        >
          <div className="min-w-0 text-[14px] text-ink">
            <span className="font-medium">
              {isKo ? '소유자 확인이 필요한 항목이 있습니다' : 'Items waiting for your decision'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingMandates.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('mandates')}
                className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[13.5px] font-medium text-card hover:opacity-90"
              >
                <span>
                  {isKo ? `패스 승인 대기 ${pendingMandates.length}건` : `${pendingMandates.length} pending pass${pendingMandates.length > 1 ? 'es' : ''}`}
                </span>
                <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
            {heldDrifts.length > 0 && (
              <button
                type="button"
                onClick={() => onActivity({ outcome: 'Blocked & held' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-line-strong bg-card px-3.5 text-[13.5px] font-medium text-ink hover:bg-soft"
              >
                <span>
                  {isKo ? `가격 변동 보류 ${heldDrifts.length}건` : `${heldDrifts.length} price-drift hold${heldDrifts.length > 1 ? 's' : ''}`}
                </span>
                <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      )}

      {kpiCards}

      {/* Main 2-Column Operational Workspace: Active Passes + Recent Activity */}
      <div className="grid min-w-0 gap-5 lg:grid-cols-12">
        <section
          aria-labelledby="overview-active-passes"
          className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card lg:col-span-7"
        >
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5">
            <h2 id="overview-active-passes" className="text-[15.5px] font-semibold text-ink">
              {isKo ? '진행 중인 결제 패스' : 'Active & pending passes'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('mandates')}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-ink"
            >
              <span>{isKo ? '전체 보기' : 'View all'}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </header>

          {featuredPasses.length > 0 ? (
            <ul className="divide-y divide-line">
              {featuredPasses.map((m) => {
                const remaining = Math.max(0, Number((m.capUsd - m.spentUsd - m.reservedUsd).toFixed(2)));
                const pct = m.capUsd > 0 ? Math.min(100, Math.round((m.spentUsd / m.capUsd) * 100)) : 0;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => (onViewMandate ? onViewMandate(m.id) : onNavigate('mandates'))}
                      className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3 text-left hover:bg-soft/55 focus-visible:outline-2 focus-visible:outline-accent sm:gap-4 sm:py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <AssistantLogo name={m.assistantName} size={30} />
                        <div className="min-w-0">
                          <div className="truncate text-[14.5px] font-medium text-ink">
                            {localizeDynamicText(m.mission, locale)}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                            <span className="truncate">{m.assistantName}</span>
                            <span>·</span>
                            <span className="tnum whitespace-nowrap">
                              {formatUsd(m.spentUsd)} / {formatUsd(m.capUsd)}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1 w-32 max-w-full overflow-hidden rounded-full bg-line-strong/60 sm:w-36">
                            <div className="h-full rounded-full bg-money" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <StatusChip
                          label={localizeMandateStatus(m.status, locale)}
                          tone={mandateStatusTone(m.status)}
                        />
                        <div className="tnum mt-1 text-[13px] font-semibold text-money">
                          {isKo ? `잔여 ${formatUsd(remaining)}` : `${formatUsd(remaining)} left`}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-5 py-9 text-center">
              <p className="text-[14.5px] font-medium text-ink">
                {isKo ? '활성화된 결제 패스가 아직 없습니다' : 'No active spending passes yet'}
              </p>
              <p className="mt-1 text-[13.5px] text-muted">
                {isKo
                  ? 'AI 비서가 결제를 요청하거나 새 패스를 발급하면 잔여 한도와 사용량이 여기에 실시간으로 표시됩니다.'
                  : 'Once your AI assistant requests a pass or you create one, live caps and remaining allowance appear here.'}
              </p>
            </div>
          )}
        </section>

        <section
          aria-labelledby="overview-recent-activity"
          className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card lg:col-span-5"
        >
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5">
            <h2 id="overview-recent-activity" className="text-[15.5px] font-semibold text-ink">
              {isKo ? '최근 결제 · 차단 기록' : 'Recent payment activity'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-ink"
            >
              <span>{isKo ? '원장 열기' : 'Open ledger'}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </header>

          {recentActivities.length > 0 ? (
            <ul className="divide-y divide-line">
              {recentActivities.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate('activity')}
                    className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3 text-left hover:bg-soft/55 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AssistantLogo name={item.assistantName} size={24} />
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-medium text-ink">
                          {localizeDynamicText(item.item, locale)}
                        </div>
                        <div className="truncate text-[12.5px] text-muted">
                          {item.merchant} · {presentPaymentChannel(item.rail, locale)}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="tnum text-[14px] font-semibold text-ink">{formatUsd(item.amountUsd)}</div>
                      <div className="mt-0.5">
                        <StatusChip
                          label={localizeOutcome(item.outcome, locale)}
                          tone={outcomeTone(item.outcome)}
                        />
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-5 py-9 text-center">
              <p className="text-[14.5px] font-medium text-ink">
                {isKo ? '기록된 결제 내역이 없습니다' : 'No payments recorded yet'}
              </p>
              <p className="mt-1 text-[13.5px] text-muted">
                {isKo
                  ? '결제가 실행되면 7단계 결제 추적과 차단 내역이 여기에 쌓입니다.'
                  : 'Settled orders, automatic micropayments, and cap blocks will appear here.'}
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Progressive-Disclosure Spend Analytics */}
      <section className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <span className="text-[14px] font-semibold text-ink">
            {isKo ? '상세 지출 분석' : 'Spend analytics'}
          </span>

          <button
            type="button"
            aria-expanded={showAnalytics}
            onClick={() => setShowAnalyticsOverride(!showAnalytics)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-line-strong bg-soft/60 px-3 text-[13px] font-medium text-ink-2 hover:bg-soft hover:text-ink"
          >
            <span>
              {showAnalytics
                ? isKo ? '상세 분석 접기' : 'Hide analytics'
                : isKo ? '상세 분석 차트 보기' : 'Show analytics'}
            </span>
            {showAnalytics ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
        </div>

        {showAnalytics && (
          <div className="grid gap-5 border-t border-line bg-soft/25 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label={isKo ? '차트 지표 선택' : 'Chart metric'} className="inline-flex max-w-full overflow-x-auto rounded-[10px] border border-line bg-soft p-0.5">
                {(
                  [
                    ['settled', t.kpi.settledSpend],
                    ['calls', t.kpi.paymentCalls],
                    ['attention', t.kpi.blockedHeld],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={chartMetric === id}
                    onClick={() => setChartMetric(id)}
                    className={`h-8 whitespace-nowrap rounded-[8px] px-3 text-[13px] font-medium ${
                      chartMetric === id ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-w-0 touch-pan-y">
              {days.length > 0 ? (
                <PastelBarChart key={chartMetric} {...charts[chartMetric]} />
              ) : (
                <div className="rounded-[12px] border border-line bg-card px-5 py-8 text-[14px] text-muted">
                  {t.overview.noSpendData}
                </div>
              )}
            </div>

            <div className={`grid min-w-0 items-start gap-5 ${range === '7d' && snapshot.heatmapRows.length > 0 ? 'lg:grid-cols-2' : ''}`}>
              <div className="grid min-w-0 gap-2.5">
                <div role="group" aria-label="Spend breakdown metric" className="inline-flex w-fit rounded-[10px] border border-line bg-soft p-0.5">
                  {(['Agents', 'Categories'] as const).map((group) => (
                    <button
                      key={group}
                      type="button"
                      aria-pressed={rankBy === group}
                      onClick={() => setRankBy(group)}
                      className={`h-8 rounded-[8px] px-3 text-[13px] font-medium ${
                        rankBy === group ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'
                      }`}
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
              </div>

              {range === '7d' && snapshot.heatmapRows.length > 0 && (
                <div className="min-w-0">
                  <UtilizationHeatmap
                    title={t.overview.capUtilization}
                    days={snapshot.heatmapDays}
                    rows={snapshot.heatmapRows.map((row) => ({
                      ...row,
                      cells: row.cells.map((cell) => ({ ...cell, flagged: cell.utilizationPct >= 85 })),
                    }))}
                    onCellClick={(assistant, day) => {
                      const index = snapshot.heatmapRows
                        .find((row) => row.assistant === assistant)
                        ?.cells.findIndex((cell) => cell.day === day);
                      const iso =
                        snapshot.heatmapDays.find((entry) => entry.iso === day)?.iso ??
                        (index !== undefined && index >= 0 ? snapshot.heatmapDays[index]?.iso : undefined);
                      const matchingName = snapshot.connections.find(
                        ({ name }) => assistant === name || assistant === `${name} Agent`,
                      )?.name;
                      onActivity({ assistant: matchingName ?? assistant, day: iso });
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
