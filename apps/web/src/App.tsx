import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { AppView, WorkspaceSnapshot } from './domain/types';
import { INITIAL_SNAPSHOT, mapaeClient } from './data/client';
import { LandingPage } from './landing/LandingPage';
import { AppShell } from './app/AppShell';
import { ApprovePassPage, type ApproveRoute } from './app/ApprovePassPage';
import { PairPage } from './app/PairPage';
import { Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { I18nProvider, useI18n } from './i18n';
import { BrandMark } from './ui';

const BOOTSTRAP_FALLBACK_MS = 3500;

/** Minimal console boot state: avoids flashing seeded sample mandates before Worker state loads. */
function ConsoleBootLoading() {
  const { t } = useI18n();
  return (
    <div data-testid="console-hydrating" role="status" aria-live="polite" className="grid min-h-dvh place-items-center bg-page px-4 text-ink">
      <div className="flex flex-col items-center gap-4">
        <BrandMark size={36} />
        <span className="inline-flex items-center gap-2 text-[14px] text-muted">
          <Loader2 size={16} strokeWidth={1.75} className="motion-safe:animate-spin" aria-hidden="true" />
          {t.v2.common.loading}
        </span>
      </div>
    </div>
  );
}

/** Fail-closed console state when the Worker workspace API is unreachable (never fabricates local sample figures). */
function ConsoleUnavailable({ onRetry, onBackLanding }: { onRetry: () => void; onBackLanding: () => void }) {
  const { locale } = useI18n();
  const isKo = locale === 'ko';
  return (
    <div data-testid="console-offline" role="alert" className="grid min-h-dvh place-items-center bg-page px-4 text-ink">
      <div className="w-full max-w-md rounded-[16px] border border-line bg-card p-6 text-center shadow-card">
        <div className="mx-auto grid size-11 place-items-center rounded-[12px] bg-soft text-muted">
          <WifiOff size={20} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-[18px] font-semibold text-ink">
          {isKo ? '워크스페이스 서버에 연결할 수 없습니다' : 'Unable to reach your Mapae workspace'}
        </h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
          {isKo
            ? '실제 결제 한도와 원장을 안전하게 불러오지 못해 콘솔을 열지 않았습니다. 잠시 후 다시 연결해 주세요.'
            : 'Mapae does not fall back to local placeholder numbers when live workspace data is unavailable.'}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-ink px-4 text-[14px] font-medium text-card hover:opacity-90"
          >
            <RefreshCw size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>{isKo ? '다시 연결' : 'Retry connection'}</span>
          </button>
          <button
            type="button"
            onClick={onBackLanding}
            className="inline-flex h-10 items-center rounded-[10px] border border-line-strong bg-card px-4 text-[14px] font-medium text-ink hover:bg-soft"
          >
            {isKo ? '홈으로 돌아가기' : 'Back to home'}
          </button>
        </div>
      </div>
    </div>
  );
}

type Surface = 'landing' | 'app' | 'approve' | 'pair';

interface Route {
  surface: Surface;
  view: AppView;
  approve?: ApproveRoute;
  pairCode?: string;
}

const DRIFT_ROUTE_RE = /^\/approve\/drift\/([A-Za-z0-9_-]{1,80})$/;
const REQUEST_ROUTE_RE = /^\/approve\/([A-Za-z0-9_-]{1,80})$/;
const PAIR_ROUTE_RE = /^\/pair\/([A-Za-z0-9_-]{1,120})$/;

function parseRoute(): Route {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '') return { surface: 'landing', view: 'overview' };
  const drift = DRIFT_ROUTE_RE.exec(path);
  if (drift) return { surface: 'approve', view: 'overview', approve: { kind: 'drift', driftId: drift[1] } };
  const request = REQUEST_ROUTE_RE.exec(path);
  if (request) return { surface: 'approve', view: 'overview', approve: { kind: 'request', requestId: request[1] } };
  const pair = PAIR_ROUTE_RE.exec(path);
  if (pair) return { surface: 'pair', view: 'overview', pairCode: pair[1] };
  if (path.startsWith('/app/activity')) return { surface: 'app', view: 'activity' };
  if (path.startsWith('/app/mandates')) return { surface: 'app', view: 'mandates' };
  if (path.startsWith('/app/wallets')) return { surface: 'app', view: 'wallets' };
  if (path.startsWith('/app/connections')) return { surface: 'app', view: 'connections' };
  if (path.startsWith('/app')) return { surface: 'app', view: 'overview' };
  return { surface: 'landing', view: 'overview' };
}

function viewToPath(surface: 'landing' | 'app', view: AppView): string {
  if (surface === 'landing') return '/';
  return view === 'overview' ? '/app' : `/app/${view}`;
}

export function App() {
  const prefersReducedMotion = useReducedMotion();
  const [route, setRoute] = useState<Route>(parseRoute);
  // /approve/* and /pair/* render immediately and never wait on (or race) the console workspace bootstrap
  const consoleSurface = route.surface === 'landing' || route.surface === 'app';
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('mapae-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(INITIAL_SNAPSHOT);
  // /app/* waits for the first Worker bootstrap to settle and fails closed on API error (never shows fake local numbers)
  const [hydrated, setHydrated] = useState(false);
  const [bootstrapFailed, setBootstrapFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const mutatingRef = useRef(false);
  const epochRef = useRef(0);
  const revisionRef = useRef(0);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('mapae-theme', theme);
  }, [theme]);

  // Apply authoritative snapshot only when newer or matching the active mutation epoch
  const applyRemoteSnapshot = useCallback((live: WorkspaceSnapshot, capturedEpoch: number) => {
    if (mutatingRef.current || capturedEpoch !== epochRef.current) return;
    if (typeof live.revision === 'number' && live.revision < revisionRef.current) return;
    if (typeof live.revision === 'number') {
      revisionRef.current = live.revision;
    }
    setSnapshot(live);
  }, []);

  // Hydrate live Worker DO state once the landing/console surface is shown
  useEffect(() => {
    if (!consoleSurface) return;
    let active = true;
    let settled = false;
    const capturedEpoch = epochRef.current;
    const fallback = window.setTimeout(() => {
      if (active && !settled) {
        setBootstrapFailed(true);
        setHydrated(true);
      }
    }, BOOTSTRAP_FALLBACK_MS);
    mapaeClient
      .bootstrap()
      .then((live) => {
        if (!active) return;
        settled = true;
        if (live) {
          applyRemoteSnapshot(live, capturedEpoch);
          setBootstrapFailed(false);
        } else {
          setBootstrapFailed(true);
        }
      })
      .catch(() => {
        if (!active) return;
        settled = true;
        setBootstrapFailed(true);
      })
      .finally(() => {
        window.clearTimeout(fallback);
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
      window.clearTimeout(fallback);
    };
  }, [consoleSurface, applyRemoteSnapshot, retryNonce]);

  // Live background sync while viewing Console (epoch + revision guarded against stale poll overwrite!)
  useEffect(() => {
    if (route.surface !== 'app') return;
    let active = true;
    const sync = async () => {
      if (!active || mutatingRef.current || document.visibilityState !== 'visible') return;
      const capturedEpoch = epochRef.current;
      const live = await mapaeClient.fetchWorkspace();
      if (active && live) {
        applyRemoteSnapshot(live, capturedEpoch);
      }
    };
    const timer = window.setInterval(() => {
      void sync();
    }, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [route.surface, applyRemoteSnapshot]);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((surface: 'landing' | 'app', view: AppView = 'overview') => {
    const nextPath = viewToPath(surface, view);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute({ surface, view });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const handleMutatingChange = useCallback((mutating: boolean) => {
    mutatingRef.current = mutating;
    if (mutating) {
      epochRef.current += 1;
    }
  }, []);

  const handleSnapshotChange = useCallback((next: WorkspaceSnapshot) => {
    epochRef.current += 1;
    if (typeof next.revision === 'number') {
      revisionRef.current = next.revision;
    }
    setSnapshot(next);
  }, []);

  const surfaceKey =
    route.surface === 'approve' && route.approve
      ? `approve:${route.approve.kind}:${route.approve.kind === 'drift' ? route.approve.driftId : route.approve.requestId}`
      : route.surface === 'pair' && route.pairCode
        ? `pair:${route.pairCode}`
        : route.surface === 'landing'
          ? 'landing'
          : !hydrated
            ? 'boot'
            : bootstrapFailed
              ? 'offline'
              : 'app';

  const transition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <I18nProvider>
      <motion.div
        key={surfaceKey}
        initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={transition}
        className="min-h-dvh min-w-0"
      >
        {route.surface === 'approve' && route.approve ? (
          <ApprovePassPage route={route.approve} theme={theme} onToggleTheme={toggleTheme} />
        ) : route.surface === 'pair' && route.pairCode ? (
          <PairPage code={route.pairCode} theme={theme} onToggleTheme={toggleTheme} />
        ) : route.surface === 'landing' ? (
          <LandingPage
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenApp={(view = 'overview') => navigate('app', view)}
            snapshot={snapshot}
          />
        ) : !hydrated ? (
          <ConsoleBootLoading />
        ) : bootstrapFailed ? (
          <ConsoleUnavailable
            onRetry={() => {
              setBootstrapFailed(false);
              setHydrated(false);
              setRetryNonce((n) => n + 1);
            }}
            onBackLanding={() => navigate('landing', 'overview')}
          />
        ) : (
          <AppShell
            view={route.view}
            theme={theme}
            snapshot={snapshot}
            onSnapshotChange={handleSnapshotChange}
            onMutatingChange={handleMutatingChange}
            onNavigateView={(v) => navigate('app', v)}
            onBackLanding={() => navigate('landing', 'overview')}
            onToggleTheme={toggleTheme}
          />
        )}
      </motion.div>
    </I18nProvider>
  );
}
