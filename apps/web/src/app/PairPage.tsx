import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Ban, CheckCircle2, Clock, Loader2, MonitorSmartphone } from 'lucide-react';
import { mapaeClient } from '../data/client';
import { useI18n } from '../i18n';
import { btnInk, Notice, SurfaceFrame } from './passKit';

interface PairPageProps {
  code: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

type PairState =
  | { kind: 'claiming' }
  | { kind: 'paired'; workspaceId: string }
  | { kind: 'failed'; status: number };

const REDIRECT_MS = 1800;

export function PairPage({ code, theme, onToggleTheme }: PairPageProps) {
  const { t } = useI18n();
  const [state, setState] = useState<PairState>({ kind: 'claiming' });
  // Single-use code: guard against React StrictMode double-invoking the mount effect
  const claimedRef = useRef(false);

  useEffect(() => {
    document.title = `${t.v2.sync.title} — ${t.brand.name}`;
  }, [t]);

  useEffect(() => {
    if (claimedRef.current) return;
    claimedRef.current = true;
    void mapaeClient.claimPairingCode(code).then((res) => {
      if (res.ok) {
        setState({ kind: 'paired', workspaceId: res.data.workspaceId });
      } else {
        setState({ kind: 'failed', status: res.status });
      }
    });
  }, [code]);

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
        {state.kind === 'claiming' && (
          <div role="status" className="flex items-center gap-2 rounded-[14px] border border-line bg-card px-4 py-6 text-[15px] text-ink-2">
            <Loader2 size={17} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
            {t.v2.pair.claiming}
          </div>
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
