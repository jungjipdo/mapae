import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppView, WorkspaceSnapshot } from './domain/types';
import { INITIAL_SNAPSHOT, mapaeClient } from './data/client';
import { LandingPage } from './landing/LandingPage';
import { AppShell } from './app/AppShell';
import { I18nProvider } from './i18n';

function parseRoute(): { surface: 'landing' | 'app'; view: AppView } {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || path === '') return { surface: 'landing', view: 'overview' };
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
  const [route, setRoute] = useState(parseRoute);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = window.localStorage.getItem('mapae-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(INITIAL_SNAPSHOT);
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

  // Hydrate live Worker DO state on mount
  useEffect(() => {
    let active = true;
    const capturedEpoch = epochRef.current;
    mapaeClient
      .bootstrap()
      .then((live) => {
        if (active && live) {
          applyRemoteSnapshot(live, capturedEpoch);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [applyRemoteSnapshot]);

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
      {route.surface === 'landing' ? (
        <LandingPage
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenApp={(view = 'overview') => navigate('app', view)}
          snapshot={snapshot}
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
    </I18nProvider>
  );
}
