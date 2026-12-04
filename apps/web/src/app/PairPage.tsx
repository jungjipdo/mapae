import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Ban, CheckCircle2, Clock, Loader2, MonitorSmartphone, ShieldAlert } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { useI18n } from '../i18n';
import { btnInk, btnSecondary, Notice, SurfaceFrame } from './passKit';

interface PairPageProps {
  code: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

type PairState =
  | { kind: 'checking' }
  | { kind: 'confirm'; currentWorkspaceId: string | null }
  | { kind: 'claiming' }
  | { kind: 'paired'; workspaceId: string }
  | { kind: 'failed'; status: number };

const REDIRECT_MS = 1800;

export function PairPage({ code, theme, onToggleTheme }: PairPageProps) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<PairState>({ kind: 'checking' });
  // Single-use code: guard against React StrictMode double-invoking the mount effect
  const claimedRef = useRef(false);
  const checkedRef = useRef(false);

  useEffect(() => {
    document.title = `${t.v2.sync.title} — ${t.brand.name}`;
  }, [t]);

  const claim = useCallback(() => {
    if (claimedRef.current) return;
    claimedRef.current = true;
    setState({ kind: 'claiming' });
    void mapaeClient.claimPairingCode(code).then((res) => {
      if (res.ok) {
        setState({ kind: 'paired', workspaceId: res.data.workspaceId });
      } else {
        setState({ kind: 'failed', status: res.status });
      }
    });
  }, [code]);

  // Login-CSRF guard: ALWAYS require an explicit user confirmation before claiming a pairing link
  // (protects both already-signed-in browsers AND unauthenticated visitors from silent workspace binding).
  useEffect(() => {
    if (checkedRef.current) return;
    checkedRef.current = true;
    void mapaeClient.checkOwnerSession().then((res) => {
      setState({
        kind: 'confirm',
        currentWorkspaceId: res.ok && res.data.authenticated ? res.data.workspaceId : null,
      });
    });
  }, []);

  useEffect(() => {
    if (state.kind !== 'paired') return;
    const timer = window.setTimeout(() => window.location.replace('/app'), REDIRECT_MS);
    return () => window.clearTimeout(timer);
  }, [state.kind]);

  const openConsole = (
    <a href="/app" className={`${btnInk} mt-3`}>
      {t.v2.common.openConsole}
      <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
    </a>
  );

  return (
    <SurfaceFrame theme={theme} onToggleTheme={onToggleTheme}>
      <div className="grid gap-4 pt-4" data-testid="pair-page">
        <div className="flex items-center gap-2 text-[13px] font-medium uppercase tracking-[0.06em] text-muted">
          <MonitorSmartphone size={15} strokeWidth={1.75} aria-hidden="true" />
          {t.v2.sync.title}
        </div>
        {(state.kind === 'claiming' || state.kind === 'checking') && (
          <div role="status" className="flex items-center gap-2 rounded-[14px] border border-line bg-card px-4 py-6 text-[15px] text-ink-2">
            <Loader2 size={17} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
            {state.kind === 'checking' ? t.v2.ownerAuth.checking : t.v2.pair.claiming}
          </div>
        )}
        {state.kind === 'confirm' && (
          <section
            data-testid="pair-confirm-switch"
            aria-labelledby="pair-confirm-title"
            className="min-w-0 rounded-[16px] border border-warn/40 bg-warn/[0.06] px-4 py-4 sm:px-5"
          >
            <h2 id="pair-confirm-title" className="flex items-center gap-2 text-[16px] font-semibold text-ink">
              <ShieldAlert size={18} strokeWidth={1.75} className="shrink-0 text-warn" aria-hidden="true" />
              {state.currentWorkspaceId ? t.v2.pairSwitch.title : t.v2.sync.title}
            </h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2 wrap-anywhere">
              {state.currentWorkspaceId
                ? t.v2.pairSwitch.body(state.currentWorkspaceId)
                : locale === 'ko'
                  ? `1회용 기기 페어링 코드(${code.slice(0, 12)}…)로 이 브라우저를 소유자 워크스페이스에 연결할까요?`
                  : `Link this browser to the owner workspace using one-time pairing code (${code.slice(0, 12)}…)?`}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" data-testid="confirm-pair-switch" onClick={claim} className={btnInk}>
                <ArrowRightLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                {t.v2.pairSwitch.confirm}
              </button>
              <a href="/app" data-testid="keep-current-workspace" className={btnSecondary}>
                {state.currentWorkspaceId ? t.v2.pairSwitch.keep : t.v2.common.openConsole}
              </a>
            </div>
          </section>
        )}
        {state.kind === 'paired' && (
          <Notice tone="money" icon={<CheckCircle2 size={18} strokeWidth={1.75} className="text-money" aria-hidden="true" />} title={t.v2.pair.successTitle} testId="pair-success">
            <p>{t.v2.pair.successBody}</p>
            <p className="mt-2 text-[13px] text-muted">
              {t.v2.pair.workspace}{' '}
              <code className="font-mono text-ink" data-paired-workspace-id={state.workspaceId}>{state.workspaceId}</code>
            </p>
            <p className="mt-1 text-[13px] text-muted">{t.v2.pair.redirecting}</p>
            {openConsole}
          </Notice>
        )}
        {state.kind === 'failed' && (
          <Notice
            tone={state.status === 410 ? 'warn' : 'neutral'}
            icon={state.status === 410
              ? <Clock size={18} strokeWidth={1.75} className="text-warn" aria-hidden="true" />
              : <Ban size={18} strokeWidth={1.75} className="text-muted" aria-hidden="true" />}
            title={state.status === 404 || state.status === 400 ? t.v2.pair.notFoundTitle : state.status === 410 ? t.v2.pair.failedTitle : t.v2.common.networkError}
            testId="pair-failed"
          >
            <p>{t.v2.pair.failedBody}</p>
            {openConsole}
          </Notice>
        )}
      </div>
    </SurfaceFrame>
  );
}
