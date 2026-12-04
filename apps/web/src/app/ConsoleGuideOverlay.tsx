import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { formatUsd, useI18n } from '../i18n';
import { LiveProofContent } from './LiveProofInspector';

export interface ConsoleGuideOverlayProps {
  open: boolean;
  onClose: () => void;
  onDismissForever: () => void;
}

type GuideTab = 'walkthrough' | 'architecture';
type DriftDecision = 'pending' | 'approved' | 'rejected';

const PASS_CAP_USD = 108;
const REVIEW_PULSE_USD = 0.09;
const HUMIDIFIER_USD = 100.08;
const DRIFT_QUOTED_USD = 5.5;
const DRIFT_LIVE_USD = 6.3;

export function ConsoleGuideOverlay({
  open,
  onClose,
  onDismissForever,
}: ConsoleGuideOverlayProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const dialog = useRef<HTMLDialogElement>(null);
  const walkthroughTabRef = useRef<HTMLButtonElement>(null);
  const architectureTabRef = useRef<HTMLButtonElement>(null);
  const timersRef = useRef<number[]>([]);
  const runIdRef = useRef(0);

  const [tab, setTab] = useState<GuideTab>('walkthrough');
  const [activeStep, setActiveStep] = useState<number>(1);
  const [simStage, setSimStage] = useState<number>(0); // 0 = idle, 1 = ReviewPulse, 2 = Humidifier, 3 = Filter blocked + drift ready
  const [running, setRunning] = useState(false);
  const [driftDecision, setDriftDecision] = useState<DriftDecision>('pending');
  const [revoked, setRevoked] = useState(false);

  function clearSimTimers() {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }

  function cancelPendingRun() {
    runIdRef.current += 1;
    clearSimTimers();
    setRunning(false);
  }

  // Strict <dialog> safety guard for React StrictMode & reloads
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (open && !panel.open) panel.showModal();
    else if (!open && panel.open) panel.close();
    if (!open) {
      cancelPendingRun();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      clearSimTimers();
    };
  }, []);

  function handleClose() {
    cancelPendingRun();
    onClose();
  }

  function handleDismissForever() {
    cancelPendingRun();
    onDismissForever();
  }

  function revokeSimulationPass() {
    cancelPendingRun();
    setRevoked(true);
  }

  function resetSimulation() {
    cancelPendingRun();
    setSimStage(0);
    setDriftDecision('pending');
    setRevoked(false);
    setActiveStep(1);
  }

  function runHumidifierSimulation() {
    if (revoked) return;
    cancelPendingRun();
    const capturedRunId = runIdRef.current;
    setDriftDecision('pending');
    setActiveStep(3);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setSimStage(3);
      return;
    }

    setRunning(true);
    setSimStage(1);

    const t1 = window.setTimeout(() => {
      if (runIdRef.current !== capturedRunId) return;
      setSimStage(2);
    }, 180);

    const t2 = window.setTimeout(() => {
      if (runIdRef.current !== capturedRunId) return;
      setSimStage(3);
      setRunning(false);
    }, 360);

    timersRef.current = [t1, t2];
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    event.preventDefault();
    const nextTab: GuideTab =
      event.key === 'Home'
        ? 'walkthrough'
        : event.key === 'End'
          ? 'architecture'
          : tab === 'walkthrough'
            ? 'architecture'
            : 'walkthrough';
    setTab(nextTab);
    if (nextTab === 'walkthrough') walkthroughTabRef.current?.focus();
    else architectureTabRef.current?.focus();
  }

  const baseSpentUsd =
    simStage === 0
      ? 0
      : simStage === 1
        ? REVIEW_PULSE_USD
        : Number((REVIEW_PULSE_USD + HUMIDIFIER_USD).toFixed(2));
  const driftAddedUsd = simStage >= 3 && driftDecision === 'approved' ? DRIFT_LIVE_USD : 0;
  const spentUsd = Number((baseSpentUsd + driftAddedUsd).toFixed(2));
  const remainingUsd = Number((PASS_CAP_USD - spentUsd).toFixed(2));
  const walkthroughSteps = t.guide.walkthrough.steps;
  const firstThreeSteps = walkthroughSteps.slice(0, 3);
  const step4 = walkthroughSteps[3];

  return (
    <dialog
      ref={dialog}
      data-testid="console-guide-dialog"
      aria-labelledby="console-guide-title"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
      className="m-auto max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-4xl overflow-hidden rounded-2xl border border-line bg-card p-0 text-ink shadow-pop backdrop:bg-tip/50 sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)]"
    >
      <div className="flex max-h-[calc(100dvh-1rem)] min-w-0 flex-col sm:max-h-[calc(100dvh-2rem)]">
        {/* Header + 2-Tab Switcher */}
        <header className="shrink-0 border-b border-line px-4 pt-4 pb-3 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="console-guide-title" className="text-[18px] font-semibold tracking-[-0.02em] text-ink sm:text-[20px]">
                {t.guide.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.guide.close}
              title={t.guide.close}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X size={17} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label={t.guide.title}
            onKeyDown={handleTabKeyDown}
            className="mt-3 grid w-full grid-cols-2 rounded-[11px] border border-line bg-soft p-1 sm:inline-flex sm:w-auto"
          >
            <button
              ref={walkthroughTabRef}
              type="button"
              role="tab"
              id="guide-tab-btn-walkthrough"
              tabIndex={tab === 'walkthrough' ? 0 : -1}
              aria-selected={tab === 'walkthrough'}
              aria-controls="guide-panel-walkthrough"
              data-testid="guide-tab-walkthrough"
              onClick={() => setTab('walkthrough')}
              className={`min-w-0 rounded-[8px] px-2 py-2 text-[12px] leading-tight font-medium tracking-[-0.01em] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:px-3.5 sm:text-[13.5px] sm:tracking-normal ${
                tab === 'walkthrough'
                  ? 'bg-card text-ink shadow-card'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {t.guide.tabs.walkthrough}
            </button>
            <button
              ref={architectureTabRef}
              type="button"
              role="tab"
              id="guide-tab-btn-architecture"
              tabIndex={tab === 'architecture' ? 0 : -1}
              aria-selected={tab === 'architecture'}
              aria-controls="guide-panel-architecture"
              data-testid="guide-tab-architecture"
              onClick={() => setTab('architecture')}
              className={`min-w-0 rounded-[8px] px-2 py-2 text-[12px] leading-tight font-medium tracking-[-0.01em] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:px-3.5 sm:text-[13.5px] sm:tracking-normal ${
                tab === 'architecture'
                  ? 'bg-card text-ink shadow-card'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {t.guide.tabs.architecture}
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {tab === 'walkthrough' ? (
            <div
              id="guide-panel-walkthrough"
              role="tabpanel"
              aria-labelledby="guide-tab-btn-walkthrough"
              className="min-w-0 space-y-4"
            >
              {/* Isolated simulation disclosure (no leading decorative icon) */}
              <div
                data-testid="guide-isolated-note"
                className="rounded-[12px] border border-line bg-soft/65 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-ink-2"
              >
                {t.guide.isolatedNote}
              </div>

              {/* Steps 1–3 Interactive Walkthrough */}
              <section aria-label={t.guide.tabs.walkthrough} className="grid gap-2.5 sm:grid-cols-3">
                {firstThreeSteps.map((item) => {
                  const active = activeStep === item.step;
                  return (
                    <button
                      key={item.step}
                      type="button"
                      onClick={() => setActiveStep(item.step)}
                      className={`flex flex-col rounded-[14px] border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                        active
                          ? 'border-ink/30 bg-soft/60 shadow-card'
                          : 'border-line bg-card hover:bg-soft/35'
                      }`}
                    >
                      <span className="tnum font-mono text-[12px] font-semibold text-accent">
                        0{item.step}
                      </span>
                      <h3 className="mt-1 text-[14.5px] font-semibold text-ink">
                        {item.title}
                      </h3>
                      <p className="mt-1 text-[13px] leading-relaxed text-muted">
                        {item.description}
                      </p>
                    </button>
                  );
                })}
              </section>

              {/* Isolated Humidifier Scenario Simulator */}
              <section
                aria-labelledby="guide-sim-title"
                className="overflow-hidden rounded-[16px] border border-line bg-obsidian p-4 text-[#f3f4f7] shadow-card sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[6px] bg-white/10 px-2 py-0.5 font-mono text-[11.5px] font-medium text-[#c5c8d1]">
                        {t.guide.walkthrough.passSummaryLabel}
                      </span>
                      {revoked && (
                        <span
                          data-testid="guide-sim-revoked-badge"
                          className="tnum rounded-[6px] bg-[#ff6b70]/20 px-2 py-0.5 text-[12px] font-semibold text-[#ff9ca0]"
                        >
                          {t.guide.walkthrough.revokedStatus} · {isKo ? `잔여 한도 ${formatUsd(remainingUsd)} 반환` : `${formatUsd(remainingUsd)} returned`}
                        </span>
                      )}
                    </div>
                    <h3 id="guide-sim-title" className="mt-2 text-[16px] font-semibold text-white">
                      {t.guide.walkthrough.simulatorTitle}
                    </h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#a8adb9]">
                      {t.guide.walkthrough.simulatorSubtitle}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="guide-run-humidifier"
                      disabled={running || revoked}
                      onClick={runHumidifierSimulation}
                      className="inline-flex h-9 items-center justify-center rounded-[9px] bg-white px-3.5 text-[13px] font-semibold text-[#101216] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7492ff] disabled:opacity-45"
                    >
                      {running ? t.guide.walkthrough.runningDemo : t.guide.walkthrough.runDemo}
                    </button>
                    <button
                      type="button"
                      data-testid="guide-revoke-pass"
                      disabled={revoked}
                      onClick={revokeSimulationPass}
                      className="inline-flex h-9 items-center justify-center rounded-[9px] border border-white/18 bg-white/5 px-3 text-[13px] font-medium text-[#f3f4f7] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#7492ff] disabled:opacity-40"
                    >
                      {t.guide.walkthrough.revokePass}
                    </button>
                    <button
                      type="button"
                      data-testid="guide-reset-humidifier"
                      onClick={resetSimulation}
                      className="inline-flex h-9 items-center justify-center rounded-[9px] border border-white/18 bg-transparent px-3 text-[13px] font-medium text-[#c5c8d1] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#7492ff]"
                    >
                      {t.guide.walkthrough.resetDemo}
                    </button>
                  </div>
                </div>

                {/* Pass Balance Summary */}
                <div className="mt-3.5 grid grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="rounded-[10px] border border-white/10 bg-white/[0.04] px-3 py-2.5">
                    <div className="text-[11.5px] text-[#9aa0ae]">{t.guide.walkthrough.vaultLabel}</div>
                    <div className="tnum mt-0.5 text-[16px] font-semibold text-white sm:text-[18px]">
                      {formatUsd(PASS_CAP_USD)}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-white/10 bg-white/[0.04] px-3 py-2.5">
                    <div className="text-[11.5px] text-[#9aa0ae]">{t.guide.walkthrough.spentLabel}</div>
                    <div data-testid="guide-sim-spent" className="tnum mt-0.5 text-[16px] font-semibold text-white sm:text-[18px]">
                      {formatUsd(spentUsd)}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-white/10 bg-white/[0.04] px-3 py-2.5">
                    <div className="text-[11.5px] text-[#9aa0ae]">{t.guide.walkthrough.remainingLabel}</div>
                    <div data-testid="guide-sim-remaining" className="tnum mt-0.5 text-[16px] font-semibold text-[#34c48b] sm:text-[18px]">
                      {formatUsd(remainingUsd)}
                    </div>
                  </div>
                </div>

                {/* Simulated Events */}
                <div className="mt-4">
                  <div className="mb-2 text-[12px] font-medium text-[#9aa0ae]">
                    {t.guide.walkthrough.eventsLabel}
                  </div>
                  <ul className="space-y-2" data-testid="guide-sim-events">
                    <li
                      className={`rounded-[10px] border px-3.5 py-2.5 transition-opacity ${
                        simStage >= 1
                          ? 'border-white/14 bg-white/[0.06] opacity-100'
                          : 'border-white/8 bg-white/[0.02] opacity-45'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-medium text-white">
                          {t.guide.walkthrough.events.reviewPulseTitle}
                        </span>
                        <span className="tnum font-mono text-[12.5px] text-[#34c48b]">
                          {t.guide.walkthrough.events.reviewPulseDetail}
                        </span>
                      </div>
                    </li>

                    <li
                      className={`rounded-[10px] border px-3.5 py-2.5 transition-opacity ${
                        simStage >= 2
                          ? 'border-white/14 bg-white/[0.06] opacity-100'
                          : 'border-white/8 bg-white/[0.02] opacity-45'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-medium text-white">
                          {t.guide.walkthrough.events.humidifierTitle}
                        </span>
                        <span className="tnum font-mono text-[12.5px] text-[#34c48b]">
                          {t.guide.walkthrough.events.humidifierDetail}
                        </span>
                      </div>
                    </li>

                    <li
                      className={`rounded-[10px] border px-3.5 py-2.5 transition-opacity ${
                        simStage >= 3
                          ? 'border-[#ff6b70]/35 bg-[#ff6b70]/10 opacity-100'
                          : 'border-white/8 bg-white/[0.02] opacity-45'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-medium text-white">
                          {t.guide.walkthrough.events.filterTitle}
                        </span>
                        <span className="tnum font-mono text-[12.5px] text-[#ff9ca0]">
                          {t.guide.walkthrough.events.filterDetail}
                        </span>
                      </div>
                    </li>
                  </ul>

                  {/* Optional Drift Checkpoint inside local Guide simulation */}
                  {simStage >= 3 && (
                    <div
                      data-testid="guide-sim-drift-box"
                      className={`mt-3 rounded-[10px] border px-3.5 py-3 ${
                        driftDecision === 'approved'
                          ? 'border-[#34c48b]/35 bg-[#34c48b]/10'
                          : 'border-[#f4b000]/35 bg-[#f4b000]/10'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-white">
                            <span>{t.guide.walkthrough.events.driftTitle}</span>
                            <span className="tnum font-mono text-[12px] font-medium text-[#d5d8e0]">
                              {formatUsd(DRIFT_QUOTED_USD)} {'->'} {formatUsd(DRIFT_LIVE_USD)}
                            </span>
                          </div>
                          <div className="tnum mt-0.5 text-[12.5px] text-[#d5d8e0]">
                            {driftDecision === 'pending'
                              ? t.guide.walkthrough.driftPendingLabel
                              : driftDecision === 'approved'
                                ? `${t.guide.walkthrough.driftApprovedStatus} (${formatUsd(DRIFT_LIVE_USD)} · ${t.guide.walkthrough.remainingLabel} ${formatUsd(remainingUsd)})`
                                : t.guide.walkthrough.driftRejectedStatus}
                          </div>
                        </div>

                        {driftDecision === 'pending' && !revoked && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              data-testid="guide-approve-drift"
                              onClick={() => setDriftDecision('approved')}
                              className="inline-flex h-8 items-center rounded-[8px] bg-white px-3 text-[12.5px] font-semibold text-[#101216] hover:opacity-90"
                            >
                              {t.guide.walkthrough.approveDrift}
                            </button>
                            <button
                              type="button"
                              data-testid="guide-reject-drift"
                              onClick={() => setDriftDecision('rejected')}
                              className="inline-flex h-8 items-center rounded-[8px] border border-white/25 px-3 text-[12.5px] font-medium text-white hover:bg-white/10"
                            >
                              {t.guide.walkthrough.rejectDrift}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Step 4 — Ready for Your Workspace CTA (after interactive walkthrough & simulator) */}
              {step4 && (
                <section
                  aria-label={step4.title}
                  className={`flex flex-col justify-between gap-3 rounded-[14px] border p-4 transition-colors sm:flex-row sm:items-center ${
                    activeStep === step4.step
                      ? 'border-ink/30 bg-soft/60 shadow-card'
                      : 'border-line bg-card hover:bg-soft/35'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveStep(step4.step)}
                    className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="tnum font-mono text-[12px] font-semibold text-accent">
                      0{step4.step}
                    </span>
                    <h3 className="mt-1 text-[15px] font-semibold text-ink">
                      {step4.title}
                    </h3>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                      {step4.description}
                    </p>
                  </button>
                  <button
                    type="button"
                    data-testid="guide-start-console"
                    onClick={handleClose}
                    className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] bg-ink px-4 text-[13.5px] font-medium text-card transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {t.guide.startConsole}
                  </button>
                </section>
              )}
            </div>
          ) : (
            <div
              id="guide-panel-architecture"
              role="tabpanel"
              aria-labelledby="guide-tab-btn-architecture"
              className="min-w-0 space-y-5"
            >
              <p className="text-[14px] leading-relaxed text-ink-2">
                {t.guide.architecture.intro}
              </p>

              {/* 3 Core Payment & Security Rails */}
              <section aria-label={t.guide.tabs.architecture} className="grid gap-3 md:grid-cols-3">
                {t.guide.architecture.rails.map((rail) => (
                  <article
                    key={rail.id}
                    className="flex min-w-0 flex-col rounded-[14px] border border-line bg-soft/45 p-4"
                  >
                    <h3 className="text-[14.5px] font-semibold text-ink">{rail.title}</h3>
                    <p className="mt-0.5 text-[12.5px] font-medium text-accent">{rail.subtitle}</p>
                    <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{rail.summary}</p>
                    <ul className="mt-3 space-y-1.5 border-t border-line pt-2.5 text-[12.5px] text-muted">
                      {rail.highlights.map((bullet) => (
                        <li key={bullet} className="leading-snug">
                          · {bullet}
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </section>

              {/* Compact HSP 7-Step Settlement Pipeline */}
              <section
                aria-labelledby="guide-hsp-title"
                className="rounded-[14px] border border-line bg-card p-4"
              >
                <h3 id="guide-hsp-title" className="text-[15px] font-semibold text-ink">
                  {t.guide.architecture.hspTitle}
                </h3>
                <p className="mt-0.5 text-[13px] text-muted">
                  {t.guide.architecture.hspSubtitle}
                </p>
                <ol className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {t.guide.architecture.hspSteps.map((step) => (
                    <li
                      key={step.name}
                      className="rounded-[10px] border border-line bg-soft/50 px-3 py-2"
                    >
                      <div className="font-mono text-[12.5px] font-semibold text-ink">
                        {step.name}
                      </div>
                      <div className="mt-0.5 text-[12px] text-muted">
                        {step.detail}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              {/* Embedded Live On-Chain Proof (DC-0 v2) */}
              <section
                aria-labelledby="guide-live-proof-title"
                data-testid="guide-live-proof-section"
                className="space-y-3 border-t border-line pt-4"
              >
                <div>
                  <h3 id="guide-live-proof-title" className="text-[16px] font-semibold text-ink">
                    {t.guide.architecture.proofTitle}
                  </h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
                    {t.guide.architecture.proofIntro}
                  </p>
                </div>
                <LiveProofContent />
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-soft/40 px-4 py-3 sm:px-6">
          <button
            type="button"
            data-testid="guide-dismiss-forever"
            onClick={handleDismissForever}
            className="inline-flex h-9 items-center justify-center rounded-[9px] border border-line-strong bg-card px-3.5 text-[13.5px] font-medium text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t.guide.dismissForever}
          </button>
          <button
            type="button"
            data-testid="guide-close"
            onClick={handleClose}
            className="inline-flex h-9 items-center justify-center rounded-[9px] bg-ink px-4 text-[13.5px] font-medium text-card hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {t.guide.close}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
