import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Play,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import type { ActivityRecord, AppView, DateRangePreset, PaymentRailMetric, WorkspaceSnapshot } from '../domain/types';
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
  mandateStatusIcon,
  mandateStatusTone,
  outcomeIcon,
  outcomeTone,
  PastelBarChart,
  RankedShareList,
  StatusChip,
  UtilizationHeatmap,
} from '../ui';
import type { PastelBarChartProps, RankedShareRow } from '../ui/contracts';
import type { ActivityFilters } from './AppShell';
import { CopyButton } from './passKit';

interface OverviewPageProps {
  snapshot: WorkspaceSnapshot;
  range: DateRangePreset;
  onActivity: (filters: ActivityFilters) => void;
  onNavigate: (view: AppView) => void;
  onViewMandate?: (id: string) => void;
  onRunDemo?: () => void;
  busy?: boolean;
}

const protocolLayers = [
  ['HSP API', 'wallets'],
  ['Payment Mandate', 'mandates'],
  ['HSP Gateway', 'activity'],
  ['MCP', 'connections'],
  ['Chainlink CCIP', 'wallets'],
] as const satisfies ReadonlyArray<readonly [PaymentRailMetric['protocolLayer'], AppView]>;

const presets: Record<DateRangePreset, number> = { '24h': 1, '7d': 7 };
const isSettled = ({ outcome }: ActivityRecord) => outcome === 'settled' || outcome === 'auto_settled';

function liveMcpUrl(): string {
  if (typeof window === 'undefined') return 'https://mapae.web-three.net/mcp';
  return `${window.location.origin.replace(/\/+$/, '')}/mcp`;
}

export function OverviewPage({
  snapshot,
  range,
  onActivity,
  onNavigate,
  onViewMandate,
  onRunDemo,
  busy = false,
}: OverviewPageProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const [chartMetric, setChartMetric] = useState<'settled' | 'calls' | 'attention'>('settled');
  const [rankBy, setRankBy] = useState<'Agents' | 'Categories'>('Agents');
  const [showAnalyticsOverride, setShowAnalyticsOverride] = useState<boolean | null>(null);
  const [guideCollapsed, setGuideCollapsed] = useState(false);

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
  const approvedPassCount = snapshot.mandates.filter((m) => m.status === 'active' || m.status === 'closed').length;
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

  const isCleanEmpty = snapshot.mandates.length === 0 && snapshot.activities.length === 0;
  const showAnalytics = showAnalyticsOverride ?? Boolean(snapshot.isSampleData);

  const featuredPasses = [...pendingMandates, ...activeMandates].slice(0, 4);
  const recentActivities = snapshot.activities.slice(0, 5);

  const mcpUrl = liveMcpUrl();
  const step1Done = connectedAssistants > 0;
  const step2Done = approvedPassCount > 0;
  const step3Done = snapshot.activities.some(isSettled);
  const completedSteps = [step1Done, step2Done, step3Done].filter(Boolean).length;
  const totalSettledAll = snapshot.activities.filter(isSettled).length;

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
      <dl className="grid min-w-0 gap-3.5 sm:grid-cols-3">
        <div className="min-w-0 rounded-[14px] border border-line bg-card px-5 py-4 shadow-card">
          <dt className="text-[13.5px] font-medium text-muted">
            {isKo ? '사용 가능 패스 한도' : 'Available pass allowance'}
          </dt>
          <dd
            data-testid="kpi-value"
            className="tnum mt-2 truncate text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[32px]"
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

        <div className="min-w-0 rounded-[14px] border border-line bg-card px-5 py-4 shadow-card">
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

        <div className="min-w-0 rounded-[14px] border border-line bg-card px-5 py-4 shadow-card">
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

  const guidedWorkflowCard = (
      <section
        aria-labelledby="guided-workflow-title"
        data-testid="guided-workflow"
        className="min-w-0 overflow-hidden rounded-[16px] border border-line bg-card shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <ShieldCheck size={17} strokeWidth={1.8} className="shrink-0 text-accent" aria-hidden="true" />
            <h2 id="guided-workflow-title" className="text-[15.5px] font-semibold text-ink">
              {isKo ? 'Mapae 사용 흐름 · 3단계' : 'How to use Mapae in 3 steps'}
            </h2>
            <span className="tnum rounded-[6px] bg-soft px-2 py-0.5 text-[12px] font-medium text-ink-2">
              {completedSteps} / 3
            </span>
          </div>
          {!isCleanEmpty && (
            <button
              type="button"
              onClick={() => setGuideCollapsed((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[13px] font-medium text-muted hover:bg-soft hover:text-ink"
            >
              <span>{guideCollapsed ? (isKo ? '가이드 열기' : 'Show guide') : isKo ? '접기' : 'Hide'}</span>
              {guideCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
            </button>
          )}
        </div>

        {(!guideCollapsed || isCleanEmpty) && (
          <ol className="grid divide-y divide-line lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            {/* Step 1: Connect AI */}
            <li className="flex min-w-0 flex-col justify-between gap-3.5 p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12.5px] font-semibold text-accent">STEP 1</span>
                  {step1Done && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-money">
                      <CheckCircle2 size={14} strokeWidth={1.9} aria-hidden="true" />
                      {isKo ? '연결됨' : 'Connected'}
                    </span>
                  )}
                </div>
                <h3 className="mt-1.5 text-[15.5px] font-semibold text-ink">
                  {isKo ? 'AI 비서에 MCP 주소 연결' : 'Paste MCP endpoint into your AI'}
                </h3>
                <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
                  {isKo
                    ? 'Claude, ChatGPT, Codex, Cursor에 아래 주소를 한 번만 등록하세요. 지갑 키는 절대 넘기지 않습니다.'
                    : 'Paste this URL once into Claude, ChatGPT, Codex, or Cursor. Your wallet keys never leave your device.'}
                </p>
                <div className="mt-3 flex min-w-0 items-center gap-1.5 rounded-[9px] border border-line bg-soft/60 py-1 pl-2.5 pr-1">
                  <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-ink" title={mcpUrl}>
                    {mcpUrl}
                  </code>
                  <CopyButton text={mcpUrl} compact />
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('connections')}
                className="inline-flex h-9 w-fit items-center gap-1.5 rounded-[9px] border border-line-strong bg-card px-3 text-[13.5px] font-medium text-ink hover:bg-soft"
              >
                <span>{isKo ? '연결 가이드 · 모바일 QR' : 'Setup guide & Mobile QR'}</span>
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>

            {/* Step 2: Issue / Approve Task-Scoped Pass */}
            <li className="flex min-w-0 flex-col justify-between gap-3.5 p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12.5px] font-semibold text-accent">STEP 2</span>
                  {step2Done && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-money">
                      <CheckCircle2 size={14} strokeWidth={1.9} aria-hidden="true" />
                      {isKo ? `승인됨 ${approvedPassCount}건` : `${approvedPassCount} approved`}
                    </span>
                  )}
                </div>
                <h3 className="mt-1.5 text-[15.5px] font-semibold text-ink">
                  {isKo ? '미션 전용 결제 패스 승인' : 'Approve a task-scoped pass'}
                </h3>
                <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
                  {isKo
                    ? '비서가 채팅으로 보낸 승인 링크를 열거나, 콘솔에서 상한·허용 상점·만료를 정해 미션별 패스를 발급합니다.'
                    : 'Approve the link your assistant sends in chat, or issue a task-scoped pass directly from Mandates.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('mandates')}
                className="inline-flex h-9 w-fit items-center gap-1.5 rounded-[9px] border border-line-strong bg-card px-3 text-[13.5px] font-medium text-ink hover:bg-soft"
              >
                <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{isKo ? '결제 패스 발급 · 관리' : 'Issue or manage passes'}</span>
              </button>
            </li>

            {/* Step 3: Monitor & Test Mission */}
            <li className="flex min-w-0 flex-col justify-between gap-3.5 p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12.5px] font-semibold text-accent">STEP 3</span>
                  {step3Done && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-money">
                      <CheckCircle2 size={14} strokeWidth={1.9} aria-hidden="true" />
                      {isKo ? `정산 ${totalSettledAll}건` : `${totalSettledAll} settled`}
                    </span>
                  )}
                </div>
                <h3 className="mt-1.5 text-[15.5px] font-semibold text-ink">
                  {isKo ? '한도 내 자동 결제 · 즉시 회수' : 'Watch settlements & revoke anytime'}
                </h3>
                <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
                  {isKo
                    ? '한도 안에서는 무팝업 자동 정산되고, 초과·변동 시 즉시 멈춥니다. 지금 1클릭으로 전체 흐름을 체험해보세요.'
                    : 'In-cap charges settle silently while over-cap and drift stop pre-sign. Run a live Sandbox flow right now.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onRunDemo && snapshot.env === 'Sandbox' && (
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="run-guided-mission"
                    onClick={onRunDemo}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[13.5px] font-medium text-card hover:opacity-90 disabled:opacity-50"
                  >
                    <Play size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{isKo ? '가습기 시나리오 체험' : 'Run humidifier test'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('activity')}
                  className="inline-flex h-9 items-center gap-1 rounded-[9px] px-2.5 text-[13.5px] font-medium text-ink-2 hover:bg-soft hover:text-ink"
                >
                  <span>{isKo ? '결제 내역' : 'Ledger'}</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            </li>
          </ol>
        )}
      </section>
  );

  return (
    <div className="grid min-w-0 gap-5">
      {/* Urgent Action Bar — surfaces ONLY when approvals or drift holds need a click */}
      {(pendingMandates.length > 0 || heldDrifts.length > 0) && (
        <section
          aria-label={isKo ? '지금 확인할 항목' : 'Action required'}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-warn/45 bg-warn/[0.08] px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-[14px] text-ink">
            <AlertTriangle size={17} strokeWidth={1.85} className="shrink-0 text-warn" aria-hidden="true" />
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

      {/* Clean workspace puts 3-Step Guide first above the fold (especially on 390px mobile); active workspace leads with KPIs */}
      {isCleanEmpty ? (
        <>
          {guidedWorkflowCard}
          {kpiCards}
        </>
      ) : (
        <>
          {kpiCards}
          {guidedWorkflowCard}
        </>
      )}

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
                      className="flex w-full min-w-0 items-center justify-between gap-4 px-4 py-3.5 text-left hover:bg-soft/55 focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <AssistantLogo name={m.assistantName} size={30} />
                        <div className="min-w-0">
                          <div className="truncate text-[14.5px] font-medium text-ink">
                            {localizeDynamicText(m.mission, locale)}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                            <span>{m.assistantName}</span>
                            <span>·</span>
                            <span className="tnum">
                              {formatUsd(m.spentUsd)} / {formatUsd(m.capUsd)}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1 w-36 max-w-full overflow-hidden rounded-full bg-line-strong/60">
                            <div className="h-full rounded-full bg-money" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <StatusChip
                          label={localizeMandateStatus(m.status, locale)}
                          tone={mandateStatusTone(m.status)}
                          icon={mandateStatusIcon(m.status)}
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
                        <div className="truncate text-[12.5px] text-muted">{item.merchant}</div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="tnum text-[14px] font-semibold text-ink">{formatUsd(item.amountUsd)}</div>
                      <div className="mt-0.5">
                        <StatusChip
                          label={localizeOutcome(item.outcome, locale)}
                          tone={outcomeTone(item.outcome)}
                          icon={outcomeIcon(item.outcome)}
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
                  ? '결제가 실행되면 7단계 HSP 트레이스와 차단 내역이 여기에 쌓입니다.'
                  : 'Settled orders, HTTP 402 auto-pays, and cap blocks will appear here with 7-step traces.'}
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Always-Visible 5-Layer HashKey Protocol Stack Strip + Progressive-Disclosure Analytics */}
      <section className="min-w-0 overflow-hidden rounded-[14px] border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[14px] font-semibold text-ink">
              {t.overview.protocolStack}
            </span>
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[13px]">
              {protocolLayers.map(([layer, view]) => {
                const layerRails = snapshot.rails.filter((rail) => rail.protocolLayer === layer);
                const active = layerRails.some(({ status }) => status === 'Active');
                return (
                  <button
                    key={layer}
                    type="button"
                    onClick={() => onNavigate(view)}
                    className="inline-flex items-center gap-1.5 text-ink-2 hover:text-ink"
                  >
                    {active ? (
                      <CheckCircle2 size={13} strokeWidth={1.9} className="shrink-0 text-money" aria-hidden="true" />
                    ) : (
                      <Clock size={13} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden="true" />
                    )}
                    <span className="font-medium">{layer}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            aria-expanded={showAnalytics}
            onClick={() => setShowAnalyticsOverride(!showAnalytics)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-line-strong bg-soft/60 px-3 text-[13px] font-medium text-ink-2 hover:bg-soft hover:text-ink"
          >
            <BarChart3 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>
              {showAnalytics
                ? isKo ? '상세 분석 접기' : 'Hide analytics'
                : isKo ? '상세 분석 차트 보기' : 'Show analytics'}
            </span>
            {showAnalytics ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {showAnalytics && (
          <div className="grid gap-5 border-t border-line bg-soft/25 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label={isKo ? '차트 지표 선택' : 'Chart metric'} className="inline-flex rounded-[10px] border border-line bg-soft p-0.5">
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
                    className={`h-8 rounded-[8px] px-3 text-[13px] font-medium ${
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
