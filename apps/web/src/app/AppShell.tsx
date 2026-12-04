import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Activity, ArrowLeft, Command, LayoutDashboard, Menu, Moon, Plug, ShieldCheck, Sun, Wallet, X,
} from 'lucide-react';
import type { AppView, DateRangePreset, WorkspaceSnapshot } from '../domain/types';
import { mapaeClient } from '../data/client';
import { LocaleToggle, useI18n } from '../i18n';
import { BrandMark } from '../ui';
import { shortHex } from '../data/liveProof';
import { AccountSyncDialog } from './AccountSyncDialog';
import { ActivityPage } from './ActivityPage';
import { ConnectionsPage } from './ConnectionsPage';
import { ConsoleGuideOverlay } from './ConsoleGuideOverlay';
import { MandatesPage } from './MandatesPage';
import { OverviewPage } from './OverviewPage';
import { WalletsPage } from './WalletsPage';

export const GUIDE_DISMISSED_KEY = 'mapae-console-guide-dismissed';

export interface AppShellProps {
  view: AppView;
  theme: 'light' | 'dark';
  snapshot: WorkspaceSnapshot;
  onSnapshotChange: (next: WorkspaceSnapshot) => void;
  onMutatingChange?: (mutating: boolean) => void;
  onNavigateView: (view: AppView) => void;
  onBackLanding: () => void;
  onToggleTheme: () => void;
}

export interface ActivityFilters {
  assistant?: string;
  category?: string;
  day?: string;
  outcome?: 'Settled' | 'Auto-settled' | 'Blocked & held';
}

export type SnapshotMutation = (
  action: (current: WorkspaceSnapshot) => WorkspaceSnapshot | Promise<WorkspaceSnapshot>,
  success?: string,
) => Promise<boolean>;

const navigation = [
  { view: 'overview', icon: LayoutDashboard, shortcut: '1' },
  { view: 'connections', icon: Plug, shortcut: '2' },
  { view: 'mandates', icon: ShieldCheck, shortcut: '3' },
  { view: 'activity', icon: Activity, shortcut: '4' },
  { view: 'wallets', icon: Wallet, shortcut: '5' },
] as const;

const ranges: DateRangePreset[] = ['24h', '7d'];

function linkedMandate(): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get('mandate');
}

export function AppShell({
  view, theme, snapshot, onSnapshotChange, onMutatingChange, onNavigateView, onBackLanding, onToggleTheme,
}: AppShellProps) {
  const prefersReducedMotion = useReducedMotion();
  const { locale, setLocale, t } = useI18n();
  const [range, setRange] = useState<DateRangePreset>('7d');
  const [filters, setFilters] = useState<ActivityFilters>({});
  const [highlightMandateId, setHighlightMandateId] = useState(linkedMandate);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdActiveIndex, setCmdActiveIndex] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [guideOpen, setGuideOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(GUIDE_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [accountOpen, setAccountOpen] = useState(false);
  const menuRegion = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const toastRegion = useRef<HTMLDivElement>(null);
  const cmdDialog = useRef<HTMLDialogElement>(null);
  const pendingMutation = useRef(false);
  const pendingCount = snapshot.mandates.filter(({ status }) => status === 'pending').length;
  const heldDriftCount = snapshot.activities.filter(({ outcome }) => outcome === 'held_drift').length;
  const ThemeIcon = theme === 'light' ? Moon : Sun;
  const themeLabel = theme === 'light' ? t.nav.darkTheme : t.nav.lightTheme;

  // Dynamic per-view document title
  useEffect(() => {
    document.title = `${t.nav[view]} — ${t.brand.name}`;
  }, [t.brand.name, t.nav, view]);

  // Global Cmd+K / Ctrl+K command palette shortcut (ignored while Guide or any other modal dialog is open)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        const openDialog = document.querySelector('dialog[open]');
        if (guideOpen || (openDialog && openDialog !== cmdDialog.current)) return;
        event.preventDefault();
        setCmdQuery('');
        setCmdActiveIndex(0);
        setConfirmReset(false);
        setCmdOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guideOpen]);

  useEffect(() => {
    const panel = cmdDialog.current;
    if (!panel) return;
    if (cmdOpen && !panel.open) panel.showModal();
    else if (!cmdOpen && panel.open) panel.close();
  }, [cmdOpen]);

  useEffect(() => {
    const restore = () => {
      setHighlightMandateId(linkedMandate());
      setMenuOpen(false);
    };
    window.addEventListener('popstate', restore);
    window.addEventListener('hashchange', restore);
    return () => {
      window.removeEventListener('popstate', restore);
      window.removeEventListener('hashchange', restore);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    menuRegion.current?.querySelector<HTMLButtonElement>('nav button')?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuRegion.current?.contains(event.target) &&
        !menuButton.current?.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  useEffect(() => {
    const region = toastRegion.current;
    if (!toast || !region) return;
    region.showPopover?.();
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => {
      window.clearTimeout(timer);
      region.hidePopover?.();
    };
  }, [toast]);

  const mutate: SnapshotMutation = async (action, success) => {
    if (pendingMutation.current) return false;
    pendingMutation.current = true;
    onMutatingChange?.(true);
    setBusy(true);
    try {
      const next = await action(snapshot);
      if (next === snapshot) return false;
      onSnapshotChange(next);
      if (success) setToast({ message: success });
      return true;
    } catch {
      setToast({ message: t.actions.actionFailed });
      return false;
    } finally {
      pendingMutation.current = false;
      onMutatingChange?.(false);
      setBusy(false);
    }
  };

  function navigate(next: AppView) {
    setMenuOpen(false);
    setCmdOpen(false);
    setHighlightMandateId(null);
    if (next === 'activity') setFilters({});
    onNavigateView(next);
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  }

  function openActivity(next: ActivityFilters) {
    setMenuOpen(false);
    setFilters(next);
    if (range === '24h' && next.day && next.day !== snapshot.dailySpend.at(-1)?.date) setRange('7d');
    onNavigateView('activity');
  }

  function openMandate(id: string) {
    setMenuOpen(false);
    setHighlightMandateId(id);
    onNavigateView('mandates');
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', pathname + search + '#mandate=' + encodeURIComponent(id));
  }

  function closeGuideSession() {
    setGuideOpen(false);
  }

  function dismissGuideForever() {
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage failures in restricted contexts
    }
    setGuideOpen(false);
  }

  const commandActions = [
    ...navigation.map(({ view: target }) => ({
      id: `nav-${target}`,
      label: t.nav[target],
      hint: target === 'overview' ? '/app' : `/app/${target}`,
      run: () => navigate(target),
    })),
    {
      id: 'open-guide',
      label: t.guide.button,
      hint: locale === 'ko' ? '가이드' : 'Guide',
      run: () => {
        setCmdOpen(false);
        if (cmdDialog.current?.open) cmdDialog.current.close();
        setConfirmReset(false);
        setGuideOpen(true);
      },
    },
    {
      id: 'toggle-locale',
      label: locale === 'ko' ? 'Switch to English (EN)' : '한국어로 전환 (KO)',
      hint: 'EN / KO',
      run: () => {
        setLocale(locale === 'ko' ? 'en' : 'ko');
        setCmdOpen(false);
      },
    },
    {
      id: 'toggle-theme',
      label: themeLabel,
      hint: locale === 'ko' ? '테마' : 'Theme',
      run: () => {
        onToggleTheme();
        setCmdOpen(false);
      },
    },
    {
      id: 'reset-workspace',
      label: confirmReset
        ? locale === 'ko'
          ? '초기화 확인 — 한 번 더 누르면 복원됩니다'
          : 'Confirm reset — click again to restore'
        : locale === 'ko'
          ? '워크스페이스 초기화'
          : 'Reset workspace state',
      hint: confirmReset ? (locale === 'ko' ? '확인' : 'Confirm') : 'Reset',
      run: () => {
        if (!confirmReset) {
          setConfirmReset(true);
          return;
        }
        setConfirmReset(false);
        setCmdOpen(false);
        void mutate(
          (current) => mapaeClient.resetWorkspace(current),
          locale === 'ko' ? '워크스페이스가 초기 상태로 복원됨' : 'Workspace state restored',
        );
      },
    },
    {
      id: 'back-landing',
      label: t.nav.backToLanding,
      hint: '/',
      run: () => {
        setCmdOpen(false);
        setConfirmReset(false);
        onBackLanding();
      },
    },
  ].filter((item) => item.label.toLowerCase().includes(cmdQuery.trim().toLowerCase()));

  function navItems(mobile: boolean) {
    return navigation.map(({ view: target, icon: Icon }) => {
      const active = target === view;
      return (
        <button
          key={target}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => {
            navigate(target);
            if (mobile) menuButton.current?.focus();
          }}
          className={`relative flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left text-[15px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
            mobile ? 'min-h-16 flex-col justify-center py-2 text-center text-[13px]' : 'h-10 w-full'
          } ${active ? 'bg-soft text-ink' : 'text-ink-2 hover:bg-soft/65 hover:text-ink'}`}
        >
          <Icon size={17} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate leading-tight">{t.nav[target]}</span>
          {target === 'mandates' && pendingCount > 0 && (
            <span
              aria-label={locale === 'ko' ? `승인 대기 ${pendingCount}건` : `${pendingCount} pending`}
              className={`tnum rounded-[6px] bg-warn/20 px-1.5 py-0.5 text-[12px] font-semibold text-ink ${mobile ? 'absolute right-1.5 top-1.5' : 'ml-auto'}`}
            >
              {pendingCount}
            </span>
          )}
          {target === 'activity' && heldDriftCount > 0 && (
            <span
              aria-label={locale === 'ko' ? `변동 보류 ${heldDriftCount}건` : `${heldDriftCount} held`}
              className={`tnum rounded-[6px] bg-warn/20 px-1.5 py-0.5 text-[12px] font-semibold text-ink ${mobile ? 'absolute right-1.5 top-1.5' : 'ml-auto'}`}
            >
              {heldDriftCount}
            </span>
          )}
        </button>
      );
    });
  }

  return (
    <div className="min-h-dvh min-w-0 bg-page text-ink lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-side px-3.5 py-5 lg:flex">
        <div className="mb-6 flex items-center justify-between px-1.5">
          <button type="button" onClick={onBackLanding} aria-label={t.brand.homeAria} className="rounded-[10px] px-1.5 py-1 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
            <BrandMark size={30} showWordmark />
          </button>
          <button
            type="button"
            onClick={() => {
              const openDialog = document.querySelector('dialog[open]');
              if (guideOpen || (openDialog && openDialog !== cmdDialog.current)) return;
              setCmdQuery('');
              setCmdActiveIndex(0);
              setConfirmReset(false);
              setCmdOpen(true);
            }}
            title="⌘K"
            aria-label={locale === 'ko' ? '빠른 이동 열기 (⌘K)' : 'Open quick navigation (⌘K)'}
            className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-line bg-card px-2 font-mono text-[12px] text-muted hover:text-ink"
          >
            <Command size={13} strokeWidth={1.5} />K
          </button>
        </div>

        <nav aria-label="Console" className="grid gap-1">
          {navItems(false)}
        </nav>

        <div className="mt-auto space-y-1.5 border-t border-line pt-4">
          <button
            type="button"
            data-testid="open-account-button"
            onClick={() => setAccountOpen(true)}
            className="flex h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line bg-card px-3 text-left text-[13.5px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="truncate">
              {snapshot.ownerWalletAddress
                ? shortHex(snapshot.ownerWalletAddress, 6, 4)
                : locale === 'ko' ? '계정 · 모바일 QR' : 'Account & QR'}
            </span>
            {snapshot.ownerWalletAddress && (
              <span className="shrink-0 text-[11.5px] font-medium text-money">SIWE</span>
            )}
          </button>
          <button
            type="button"
            data-testid="open-guide-button"
            onClick={() => setGuideOpen(true)}
            className="flex h-10 w-full items-center rounded-[10px] border border-line bg-card px-3 text-left text-[13.5px] font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="truncate">{t.guide.button}</span>
          </button>
          <button type="button" onClick={onBackLanding} className="flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[14px] font-medium text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{t.nav.backToLanding}</span>
          </button>
        </div>
      </aside>

      <main data-workspace-id={snapshot.workspaceId} className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
        <header className="relative z-10 flex min-w-0 flex-col gap-2.5 py-3 lg:min-h-[76px] lg:flex-row lg:items-center lg:justify-between lg:py-4">
          <div className="flex min-w-0 flex-nowrap items-center justify-between gap-2 lg:contents">
            <div ref={menuRegion} className="flex min-w-0 items-center gap-2 lg:hidden">
              <button type="button" aria-label={t.brand.homeAria} onClick={onBackLanding} className="inline-flex h-8 shrink-0 items-center rounded-full px-0.5 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
                <BrandMark size={26} showWordmark={false} />
              </button>
              <nav
                id="console-menu"
                aria-label="Mobile console"
                hidden={!menuOpen}
                className={`absolute inset-x-0 top-12 z-20 grid-cols-3 gap-1.5 rounded-[14px] bg-card p-2 shadow-pop lg:hidden ${menuOpen ? 'grid' : 'hidden'}`}
              >
                {navItems(true)}
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 lg:order-last lg:gap-2">
              {(view === 'overview' || view === 'activity') && (
                <div role="group" aria-label={t.nav.dateRange} className="hidden shrink-0 rounded-[10px] border border-line bg-soft p-0.5 lg:inline-flex">
                  {ranges.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={range === preset}
                      onClick={() => {
                        setRange(preset);
                        setFilters((current) => ({ ...current, day: undefined }));
                      }}
                      className={`tnum h-8 rounded-[8px] px-2.5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${range === preset ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                data-testid="open-account-button-mobile"
                onClick={() => setAccountOpen(true)}
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-[9px] border border-line-strong bg-card px-2.5 text-[12px] font-medium whitespace-nowrap text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent sm:text-[12.5px] lg:hidden"
              >
                {snapshot.ownerWalletAddress
                  ? shortHex(snapshot.ownerWalletAddress, 4, 3)
                  : locale === 'ko' ? '계정' : 'Account'}
              </button>
              <button
                type="button"
                data-testid="open-guide-button-mobile"
                onClick={() => setGuideOpen(true)}
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-[9px] border border-line-strong bg-card px-2.5 text-[12px] font-medium whitespace-nowrap text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent sm:text-[12.5px] lg:hidden"
              >
                {t.guide.mobileButton}
              </button>
              <LocaleToggle compact />
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={themeLabel}
                title={themeLabel}
                className="grid size-8 shrink-0 place-items-center rounded-[9px] border border-line bg-card text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent lg:size-9 lg:rounded-[10px]"
              >
                <ThemeIcon size={15} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <button
                ref={menuButton}
                type="button"
                aria-controls="console-menu"
                aria-expanded={menuOpen}
                aria-label={t.nav.menu}
                onClick={() => setMenuOpen(!menuOpen)}
                className="grid size-8 shrink-0 place-items-center rounded-[9px] border border-line bg-card text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent sm:flex sm:h-9 sm:w-auto sm:gap-1.5 sm:px-3 lg:hidden"
              >
                {menuOpen ? <X size={16} strokeWidth={1.5} aria-hidden="true" /> : <Menu size={16} strokeWidth={1.5} aria-hidden="true" />}
                <span className="hidden text-[13.5px] font-medium sm:inline">{t.nav.menu}</span>
              </button>
            </div>
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 lg:contents">
            <h1 className="min-w-0 truncate text-[21px] font-semibold tracking-[-0.022em] lg:order-first lg:text-[28px]">
              {t.nav[view]}
            </h1>

            {/* Mobile date range selector (Overview & Activity only) */}
            {(view === 'overview' || view === 'activity') && (
              <div role="group" aria-label={t.nav.dateRange} className="inline-flex shrink-0 rounded-[10px] border border-line bg-soft p-0.5 lg:hidden">
                {ranges.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={range === preset}
                    onClick={() => {
                      setRange(preset);
                      setFilters((current) => ({ ...current, day: undefined }));
                    }}
                    className={`tnum h-7 rounded-[8px] px-2.5 text-[12.5px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${range === preset ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>

        <motion.div
          key={view}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const }
          }
          className="min-w-0"
        >
          {view === 'overview' && (
            <OverviewPage
              snapshot={snapshot}
              range={range}
              onActivity={openActivity}
              onNavigate={navigate}
              onViewMandate={openMandate}
              busy={busy}
            />
          )}
          {view === 'activity' && (
            <ActivityPage
              snapshot={snapshot}
              range={range}
              filters={filters}
              onFiltersChange={setFilters}
              onViewMandate={openMandate}
              mutate={mutate}
              busy={busy}
            />
          )}
          {view === 'mandates' && (
            <MandatesPage
              snapshot={snapshot}
              highlightMandateId={highlightMandateId}
              mutate={mutate}
              busy={busy}
              onNavigate={navigate}
            />
          )}
          {view === 'wallets' && <WalletsPage snapshot={snapshot} mutate={mutate} busy={busy} />}
          {view === 'connections' && <ConnectionsPage snapshot={snapshot} mutate={mutate} busy={busy} onViewMandate={openMandate} />}
        </motion.div>
      </main>

      <AccountSyncDialog
        open={accountOpen}
        snapshot={snapshot}
        mutate={mutate}
        busy={busy}
        onClose={() => setAccountOpen(false)}
      />

      <ConsoleGuideOverlay
        open={guideOpen}
        onClose={closeGuideSession}
        onDismissForever={dismissGuideForever}
      />

      {/* Command Palette (⌘K) */}
      <dialog
        ref={cmdDialog}
        aria-label={locale === 'ko' ? '빠른 이동' : 'Quick navigation'}
        onCancel={(event) => { event.preventDefault(); setConfirmReset(false); setCmdOpen(false); }}
        onClick={(event) => { if (event.target === event.currentTarget) { setConfirmReset(false); setCmdOpen(false); } }}
        className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-[14px] bg-card p-0 text-ink shadow-pop backdrop:bg-tip/45"
      >
        <div className="border-b border-line p-3">
          <input
            type="search"
            autoFocus
            value={cmdQuery}
            onChange={(e) => {
              setCmdQuery(e.target.value);
              setCmdActiveIndex(0);
              setConfirmReset(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCmdActiveIndex((idx) => (commandActions.length ? (idx + 1) % commandActions.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCmdActiveIndex((idx) => (commandActions.length ? (idx - 1 + commandActions.length) % commandActions.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const target = commandActions[Math.min(cmdActiveIndex, Math.max(0, commandActions.length - 1))];
                target?.run();
              }
            }}
            placeholder={locale === 'ko' ? '화면 이동 또는 작업 검색' : 'Jump to view or action'}
            className="h-10 w-full rounded-[8px] bg-soft px-3 text-[15px] text-ink outline-none placeholder:text-muted"
          />
        </div>
        <ul className="max-h-72 overflow-y-auto p-2">
          {commandActions.map((act, index) => {
            const active = index === Math.min(cmdActiveIndex, Math.max(0, commandActions.length - 1));
            return (
              <li key={act.id}>
                <button
                  type="button"
                  onMouseEnter={() => setCmdActiveIndex(index)}
                  onClick={act.run}
                  className={`flex h-10 w-full items-center justify-between rounded-[8px] px-3 text-left text-[15px] transition-colors ${
                    active ? 'bg-soft text-ink font-medium' : 'text-ink-2 hover:bg-soft'
                  }`}
                >
                  <span className="truncate">{act.label}</span>
                  <span className="ml-2 shrink-0 font-mono text-[12px] text-muted">{act.hint}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </dialog>

      {toast && (
        <div
          ref={toastRegion}
          popover={typeof HTMLElement.prototype.showPopover === 'function' ? 'manual' : undefined}
          role="status"
          className="fixed inset-auto right-4 bottom-4 z-50 m-0 flex w-max max-w-[calc(100%-2rem)] items-center gap-3 rounded-[10px] bg-tip px-4 py-3 text-[14px] font-medium text-white shadow-pop sm:right-6 sm:bottom-6"
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t.mandates.close}
            className="pointer-events-auto text-white/70 hover:text-white"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
  );
}
