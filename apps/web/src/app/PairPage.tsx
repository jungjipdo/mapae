import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Ban, Check, CheckCircle2, Clock, Copy, Loader2, MonitorSmartphone, ShieldAlert } from 'lucide-react';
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
  | { kind: 'failed'; status: number; error: string };

const REDIRECT_MS = 1800;

function detectIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return !standalone;
}

export function PairPage({ code, theme, onToggleTheme }: PairPageProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const [state, setState] = useState<PairState>({ kind: 'checking' });
  const [copiedForPwa, setCopiedForPwa] = useState(false);
  const iosSafari = detectIosNonStandalone();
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
        setState({ kind: 'failed', status: res.status, error: res.error });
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
          <div className="grid gap-3">
            {iosSafari && (
              <section
                data-testid="ios-pwa-handoff-notice"
                className="min-w-0 rounded-[16px] border border-accent/35 bg-accent/[0.06] px-4 py-4 sm:px-5"
              >
                <h2 className="text-[15.5px] font-semibold text-ink">
                  {isKo ? '홈 화면 Mapae 앱(PWA)에서 로그인하시나요?' : 'Signing into your Home Screen Mapae app (PWA)?'}
                </h2>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
                  {isKo
                    ? 'iOS 정책상 Safari와 홈 화면 앱은 로그인 쿠키가 분리됩니다. 여기서 연결하면 Safari만 로그인되고 1회용 코드가 소진됩니다. 아래 버튼으로 코드를 복사한 뒤 홈 화면 Mapae 앱 → 계정 → 기기 연결에 붙여넣어 주세요.'
                    : 'iOS isolates Safari cookies from installed Home Screen web apps. Claiming here signs in Safari only and consumes this 1-time code. Copy the code below and paste it inside your installed Mapae app (Account → Link device).'}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(code).then(() => {
                        setCopiedForPwa(true);
                        window.setTimeout(() => setCopiedForPwa(false), 2500);
                      });
                    }}
                    className={btnInk}
                  >
                    {copiedForPwa ? <Check size={15} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.75} aria-hidden="true" />}
                    <span>
                      {copiedForPwa
                        ? isKo ? '코드 복사 완료 · 이제 홈 화면 앱을 열어주세요' : 'Code copied · open Mapae PWA now'
                        : isKo ? '코드 복사해서 홈 화면 앱에 붙여넣기' : 'Copy code for Mapae PWA'}
                    </span>
                  </button>
                </div>
              </section>
            )}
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
                  : isKo
                    ? `1회용 기기 페어링 코드(${code.slice(0, 12)}…)로 이 브라우저를 소유자 워크스페이스에 연결할까요?`
                    : `Link this browser to the owner workspace using one-time pairing code (${code.slice(0, 12)}…)?`}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" data-testid="confirm-pair-switch" onClick={claim} className={iosSafari ? btnSecondary : btnInk}>
                  <ArrowRightLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                  {iosSafari
                    ? isKo ? '이 Safari 브라우저에서 계속 연결' : 'Continue in Safari instead'
                    : t.v2.pairSwitch.confirm}
                </button>
                <a href="/app" data-testid="keep-current-workspace" className={btnSecondary}>
                  {state.currentWorkspaceId ? t.v2.pairSwitch.keep : t.v2.common.openConsole}
                </a>
              </div>
            </section>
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
            title={
              state.error === 'PAIRING_ALREADY_CLAIMED'
                ? isKo ? '이미 사용된 1회용 코드입니다' : 'Pairing code already used'
                : state.status === 404 || state.status === 400
                  ? t.v2.pair.notFoundTitle
                  : state.status === 410
                    ? t.v2.pair.failedTitle
                    : t.v2.common.networkError
            }
            testId="pair-failed"
          >
            <p>
              {state.error === 'PAIRING_ALREADY_CLAIMED'
                ? isKo
                  ? '이 1회용 코드는 이미 다른 브라우저에서 사용되었습니다. PC에서 새 QR 코드를 생성한 뒤 PWA 앱 안의 카메라 스캔 또는 6자리 숫자 코드를 이용해 주세요.'
                  : 'This 1-time pairing code was already redeemed. Generate a new QR code on desktop and scan inside the Mapae app or enter the 6-digit code.'
                : t.v2.pair.failedBody}
            </p>
            {openConsole}
          </Notice>
        )}
      </div>
    </SurfaceFrame>
  );
}
