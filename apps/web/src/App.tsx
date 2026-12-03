import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppView, WorkspaceSnapshot } from './domain/types';
import { INITIAL_SNAPSHOT, mapaeClient } from './data/client';
import { LandingPage } from './landing/LandingPage';
import { AppShell } from './app/AppShell';
import { ApprovePassPage, type ApproveRoute } from './app/ApprovePassPage';
import { PairPage } from './app/PairPage';
import { Loader2 } from 'lucide-react';
import { I18nProvider, useI18n } from './i18n';
import { BrandMark } from './ui';

const BOOTSTRAP_FALLBACK_MS = 2500;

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
  const [route, setRoute] = useState<Route>(parseRoute);
  // /approve/* and /pair/* render immediately and never wait on (or race) the console workspace bootstrap
  const consoleSurface = route.surface === 'landing' || route.surface === 'app';
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('mapae-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(INITIAL_SNAPSHOT);
  // /app/* waits for the first Worker bootstrap to settle (or a safe fallback) before rendering the console
  const [hydrated, setHydrated] = useState(false);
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
    const capturedEpoch = epochRef.current;
    const fallback = window.setTimeout(() => {
      if (active) setHydrated(true);
    }, BOOTSTRAP_FALLBACK_MS);
    mapaeClient
      .bootstrap()
      .then((live) => {
        if (active && live) {
          applyRemoteSnapshot(live, capturedEpoch);
        }
      })
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(fallback);
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
      window.clearTimeout(fallback);
    };
  }, [consoleSurface, applyRemoteSnapshot]);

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

  return (
    <I18nProvider>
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
    </I18nProvider>
  );
}
