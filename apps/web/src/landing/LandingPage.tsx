import { useEffect, useMemo, useRef, useState } from 'react';
import {
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Lock,
  Moon,
  Sun,
} from 'lucide-react';
import type { AppView, WorkspaceSnapshot } from '../domain/types';
import { formatUsd, LocaleToggle, useI18n } from '../i18n';
import { AssistantLogo, BrandMark, PastelBarChart } from '../ui';
import { ManifestoBeat } from './ManifestoBeat';
import { RailBlueprint } from './RailBlueprint';
import { StoryDeck } from './StoryDeck';

interface LandingPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenApp: (view?: AppView) => void;
  snapshot: WorkspaceSnapshot;
}

const EASE_OUT_EXPO = [0.23, 1, 0.32, 1] as const;

// 8 Flagship Commercial AI Assistants prioritized first
const COMMERCIAL_ASSISTANTS = [
  { name: 'Claude Duet', vendor: 'Anthropic' },
  { name: 'OpenAI dots', vendor: 'OpenAI' },
  { name: 'Perplexity Computer', vendor: 'Perplexity' },
  { name: 'Gemini Spark', vendor: 'Google' },
  { name: 'Grok Bot', vendor: 'xAI' },
  { name: 'Meta Muse', vendor: 'Meta' },
  { name: 'Pickle', vendor: 'Pickle' },
  { name: 'Manus Cue', vendor: 'Manus' },
] as const;

const SECONDARY_AGENTS = [
  { name: 'Cursor', vendor: 'Anysphere' },
  { name: 'Claude Code', vendor: 'Anthropic' },
] as const;

export function LandingPage({
  theme,
  onToggleTheme,
  onOpenApp,
  snapshot,
}: LandingPageProps) {
  const { locale, t } = useI18n();
  const isKo = locale === 'ko';
  const prefersReduced = useReducedMotion();

  const heroFrameRef = useRef<HTMLDivElement | null>(null);
  const flowSectionRef = useRef<HTMLElement | null>(null);
  const mosaicSectionRef = useRef<HTMLElement | null>(null);

  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    document.title = t.brand.title;
  }, [t.brand.title]);

  // Subtle floating header shadow on scroll (zero harsh divider at top)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Continuous scroll-driven internal photo parallax for the Hero studio photograph
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroFrameRef,
    offset: ['start start', 'end start'],
  });
  const smoothHeroScroll = useSpring(heroScroll, { stiffness: 120, damping: 28, mass: 0.35 });
  const heroImgY = useTransform(smoothHeroScroll, [0, 1], ['0%', '8%']);
  const heroImgScale = useTransform(smoothHeroScroll, [0, 1], [1.03, 1.0]);

  const sevenDaySpend = useMemo(
    () => Number(snapshot.dailySpend.reduce((sum, d) => sum + d.settledUsd, 0).toFixed(2)),
    [snapshot.dailySpend],
  );

  function smoothScrollTo(el: HTMLElement | null) {
    el?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
  }

  return (
    <div className="min-h-screen bg-page text-ink transition-colors duration-300">
      {/* Seamless Floating Top Bar — Zero harsh border at y=0 */}
      <header
        className={`sticky top-0 z-40 transition-all duration-300 ${
          scrolled
            ? 'bg-page/85 shadow-card backdrop-blur-xl'
            : 'bg-transparent'
        }`}
      >
        <div className="mx-auto flex h-[72px] max-w-[1320px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-8">
            <a href="#top" className="focus-visible:outline-none">
              <BrandMark size={32} />
            </a>
            <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
              <button
                type="button"
                onClick={() => smoothScrollTo(flowSectionRef.current)}
                className="rounded-[10px] px-3.5 py-2 text-[15px] font-medium text-ink-2 transition-colors hover:bg-soft hover:text-ink"
              >
                {isKo ? '동작 방식' : 'How it works'}
              </button>
              <button
                type="button"
                onClick={() => smoothScrollTo(mosaicSectionRef.current)}
                className="rounded-[10px] px-3.5 py-2 text-[15px] font-medium text-ink-2 transition-colors hover:bg-soft hover:text-ink"
              >
                {isKo ? '안전망 구조' : 'Architecture'}
              </button>
              <button
                type="button"
                onClick={() => onOpenApp('connections')}
                className="rounded-[10px] px-3.5 py-2 text-[15px] font-medium text-ink-2 transition-colors hover:bg-soft hover:text-ink"
              >
                {isKo ? '지원 AI 비서' : 'Assistants'}
              </button>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <LocaleToggle compact />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={t.nav.toggleTheme}
              className="grid size-9 place-items-center rounded-[10px] border border-line bg-card/90 text-ink-2 transition-colors hover:bg-soft hover:text-ink sm:size-10"
            >
              {theme === 'dark' ? (
                <Sun size={18} strokeWidth={1.5} />
              ) : (
                <Moon size={18} strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={() => onOpenApp('overview')}
              data-testid="landing-open-console"
              className="inline-flex h-9 items-center whitespace-nowrap rounded-[10px] bg-ink px-3 text-[13.5px] font-medium text-card transition-opacity hover:opacity-90 sm:h-10 sm:px-4 sm:text-[15px]"
            >
              {t.nav.openApp}
            </button>
          </div>
        </div>
      </header>

      {/* SECTION 1 — Clean Unobstructed Architectural Studio Hero (Zero overlay clutter, zero bottom border) */}
      <section id="top" className="mx-auto max-w-[1320px] px-4 pb-8 pt-2 sm:px-6 lg:px-8 lg:pt-4">
        <div
          ref={heroFrameRef}
          className="relative overflow-hidden rounded-[28px] bg-[#eceae4] shadow-window dark:bg-[#13151b]"
        >
          {/* Full-bleed Studio Product Photograph with Continuous Scroll Parallax */}
          <motion.img
            src="/visuals/hero-pass.jpg"
            alt=""
            style={prefersReduced ? undefined : { y: heroImgY, scale: heroImgScale }}
            className="pointer-events-none absolute inset-0 size-full object-cover object-[72%_center] will-change-transform"
          />

          {/* Directional Contrast Scrim — explicitly tied to active app theme */}
          {theme === 'dark' ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(100deg, rgba(13,15,20,0.95) 0%, rgba(13,15,20,0.88) 44%, rgba(13,15,20,0.50) 68%, rgba(13,15,20,0.24) 100%)',
              }}
            />
          ) : (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 lg:hidden"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(247,246,242,0.95) 0%, rgba(247,246,242,0.88) 56%, rgba(247,246,242,0.28) 100%)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 hidden lg:block"
                style={{
                  background:
                    'linear-gradient(102deg, rgba(247,246,242,0.97) 0%, rgba(247,246,242,0.92) 38%, rgba(247,246,242,0.38) 58%, rgba(247,246,242,0) 80%)',
                }}
              />
            </>
          )}

          {/* Hero Editorial Foreground — Pure breathing room for the floating matte obsidian pass */}
          <div className="relative z-10 flex min-h-[480px] items-center p-6 sm:p-10 lg:min-h-[580px] lg:p-16">
            <motion.div
              initial={prefersReduced ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
              className="max-w-[540px]"
            >
              <p className="text-[14px] font-medium text-ink-2">
                {isKo
                  ? 'AI 비서를 위한 1회용 결제 패스 · HashKey Chain × CCIP'
                  : 'Disposable payment passes for AI assistants · HashKey Chain × CCIP'}
              </p>

              <h1 className="mt-4 max-w-[14ch] text-[36px] font-semibold leading-[1.06] tracking-[-0.036em] text-ink sm:text-[50px] lg:text-[60px]">
                {isKo ? (
                  <>
                    AI 비서에게 지갑 대신
                    <span className="block text-muted">1회용 패스를 건네세요</span>
                  </>
                ) : (
                  <>
                    Give your AI a pass,
                    <span className="block text-muted">never your wallet</span>
                  </>
                )}
              </h1>

              <p className="mt-5 max-w-[44ch] text-[17px] leading-[1.6] text-ink-2 sm:text-[18px]">
                {isKo
                  ? '작업마다 예산만 정해 한 번 승인하세요 — AI 비서가 한도 안에서 조용히 결제하고 넘치면 자동으로 멈추며 지갑 열쇠는 절대 공유되지 않습니다'
                  : 'Set a budget once for any task — your AI pays silently inside the limit, stops automatically at the cap, and never touches a private key'}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenApp('overview')}
                  className="inline-flex h-12 items-center gap-2 rounded-[12px] bg-ink px-6 text-[16px] font-medium text-card transition-opacity hover:opacity-90"
                >
                  <span>{t.landing.ctaPrimary}</span>
                  <ArrowRight size={17} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={() => smoothScrollTo(flowSectionRef.current)}
                  className="inline-flex h-12 items-center gap-1.5 rounded-[12px] border border-line-strong bg-card/85 px-5 text-[16px] font-medium text-ink backdrop-blur-md transition-colors hover:bg-card"
                >
                  <span>{isKo ? '작동 방식 보기' : 'See how it works'}</span>
                  <ChevronRight size={18} strokeWidth={1.5} className="text-muted" />
                </button>
              </div>
            </motion.div>
          </div>
        </div>

        {/* Floating Supported Commercial AI Assistants Icon Gallery (Pure Showcase, Zero Switcher State) */}
        <div className="mt-9">
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <span className="text-[14px] font-medium text-muted">
              {isKo ? '지원하는 상용 AI 비서' : 'Supported commercial AI assistants'}
            </span>
            <div className="flex items-center gap-2.5 text-[13px] text-muted">
              <span>{isKo ? '개발자 에이전트 함께 지원' : 'Also supports'}</span>
              {SECONDARY_AGENTS.map((agent) => (
                <span key={agent.name} className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                  <AssistantLogo name={agent.name} size={18} />
                  <span>{agent.name}</span>
                </span>
              ))}
            </div>
          </div>

          <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {COMMERCIAL_ASSISTANTS.map((agent, index) => (
              <motion.li
                key={agent.name}
                initial={prefersReduced ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: index * 0.035, ease: EASE_OUT_EXPO }}
                whileHover={prefersReduced ? undefined : { y: -5 }}
                className="flex flex-col items-center gap-2.5 py-2 text-center"
              >
                <div className="grid size-14 place-items-center rounded-[18px] bg-card shadow-card transition-shadow duration-300 hover:shadow-pop">
                  <AssistantLogo name={agent.name} size={40} />
                </div>
                <span className="text-[13px] font-medium leading-[1.25] text-ink">
                  {agent.name}
                </span>
              </motion.li>
            ))}
          </ul>
        </div>
      </section>

      {/* SECTION 2 — Seamless Scroll-Lit Manifesto Beat (Zero Divider!) */}
      <ManifestoBeat locale={locale} />

      {/* SECTION 3 — Unified Single-Scenario 1 → 4 Smooth Visual Slide Guide */}
      <section
        ref={flowSectionRef}
        id="how-it-works"
        className="mx-auto max-w-[1320px] scroll-mt-24 px-4 py-10 sm:px-6 lg:px-8 lg:py-16"
      >
        <div className="mb-8 max-w-[54ch]">
          <p className="text-[14px] font-medium text-accent">
            {isKo ? '복잡한 결제 처리는 AI 뒤에서 자동으로' : 'One-time payment flow'}
          </p>
          <h2 className="mt-1.5 text-[30px] font-semibold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[40px]">
            {isKo ? '네 단계로 끝나는 안전한 비서 결제' : 'Four effortless steps from prompt to receipt'}
          </h2>
        </div>

        <StoryDeck locale={locale} onOpenConsole={() => onOpenApp('overview')} />
      </section>

      {/* SECTION 4 — Flush 2×2 Architectural Visual Mosaic */}
      <section
        ref={mosaicSectionRef}
        id="architecture"
        className="mx-auto max-w-[1320px] scroll-mt-24 px-4 py-16 sm:px-6 lg:px-8 lg:py-24"
      >
        <div className="mb-8 max-w-[54ch]">
          <p className="text-[14px] font-medium text-muted">
            {isKo ? '한눈에 보는 제품 구조' : 'Every layer at a glance'}
          </p>
          <h2 className="mt-1.5 text-[30px] font-semibold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[40px]">
            {isKo
              ? '모든 상용 AI 비서와 지갑을 하나의 안전망으로'
              : 'Every assistant and wallet under one calm guardrail'}
          </h2>
        </div>

        <div className="grid min-w-0 grid-cols-1 overflow-hidden rounded-[26px] border border-line bg-card shadow-window lg:grid-cols-2">
          {/* Quad 1: Interactive Cobalt Blueprint (5 Protocol Pillars Visually Explained) */}
          <div className="min-w-0 border-b border-line lg:border-r">
            <RailBlueprint locale={locale} />
          </div>

          {/* Quad 2: Clean Supported Commercial AI Assistants Gallery */}
          <div className="flex min-w-0 flex-col justify-between border-b border-line bg-card p-6 sm:p-8">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-muted">
                  {isKo ? '상용 AI 비서 생태계' : 'Commercial assistants'}
                </span>
                <span className="text-[13px] font-medium text-money">
                  {isKo ? 'MCP · 플러그인 네이티브' : 'MCP · Plugin native'}
                </span>
              </div>
              <h3 className="mt-1.5 text-[24px] font-semibold leading-[1.2] text-ink sm:text-[26px]">
                {isKo
                  ? '이미 쓰는 AI 비서에 그대로 연결'
                  : 'Works with the assistants you already use'}
              </h3>

              <ul className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-4">
                {COMMERCIAL_ASSISTANTS.map((agent) => (
                  <motion.li
                    key={agent.name}
                    whileHover={prefersReduced ? undefined : { y: -3 }}
                    className="flex min-w-0 flex-col items-center gap-2 rounded-[14px] bg-page/75 p-3.5 text-center transition-colors hover:bg-soft/75"
                  >
                    <AssistantLogo name={agent.name} size={38} />
                    <div className="w-full min-w-0">
                      <div className="text-[13px] font-semibold leading-[1.25] text-ink">
                        {agent.name}
                      </div>
                      <div className="mt-0.5 text-[13px] text-muted">{agent.vendor}</div>
                    </div>
                  </motion.li>
                ))}
              </ul>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 pt-4">
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <span>{isKo ? '개발자 에이전트 포함' : 'Also supports'}</span>
                {SECONDARY_AGENTS.map((a) => (
                  <span
                    key={a.name}
                    className="inline-flex items-center gap-1.5 rounded-full bg-soft px-2.5 py-1 text-[13px] font-medium text-ink-2"
                  >
                    <AssistantLogo name={a.name} size={15} />
                    {a.name}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onOpenApp('connections')}
                className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent hover:underline"
              >
                <span>{isKo ? '비서 연동 콘솔' : 'Configure assistants'}</span>
                <ChevronRight size={16} strokeWidth={1.8} />
              </button>
            </div>
          </div>

          {/* Quad 3: Interactive Sandbox Spend Telemetry */}
          <div className="flex min-w-0 flex-col justify-between border-b border-line bg-page/45 p-6 sm:p-8 lg:border-b-0 lg:border-r">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <span className="text-[13px] font-medium text-muted">
                  {isKo ? '인터랙티브 샌드박스 텔레메트리' : 'Interactive sandbox telemetry'}
                </span>
                <h3 className="mt-1 text-[22px] font-semibold text-ink">
                  {isKo ? '비서별 사용량과 한도를 한눈에' : 'Every dollar tracked per assistant'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onOpenApp('overview')}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] border border-line-strong bg-card px-3 text-[13px] font-medium text-ink hover:bg-soft"
              >
                <span>{isKo ? '대시보드' : 'Overview'}</span>
                <ChevronRight size={15} strokeWidth={1.6} />
              </button>
            </div>

            <PastelBarChart
              label={isKo ? '최근 7일 정산 지출' : '7-day settled spend'}
              headlineValue={formatUsd(sevenDaySpend)}
              unit="usd"
              money
              data={snapshot.dailySpend}
              metricKey="settledUsd"
              prevMetricKey="prevSettledUsd"
            />
          </div>

          {/* Quad 4: Dark Studio Zero-Key Boundary Showcase */}
          <div className="relative flex min-h-[360px] min-w-0 flex-col justify-between overflow-hidden bg-obsidian p-6 text-[#f3f4f7] sm:p-8">
            <img
              src="/visuals/scene-freeze.jpg"
              alt=""
              className="pointer-events-none absolute inset-0 size-full object-cover opacity-55"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f1116]/95 via-[#0f1116]/75 to-[#0f1116]/45"
            />

            <div className="relative z-10">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#9aa0ae]">
                <Lock size={14} strokeWidth={1.8} className="text-[#7492ff]" />
                {isKo ? '비수탁 볼트 · 격리 서명 경계' : 'Zero-key vault boundary'}
              </span>
              <h3 className="mt-2 max-w-[18ch] text-[24px] font-semibold leading-[1.2] text-white sm:text-[28px]">
                {isKo
                  ? '내 지갑 키는 그대로 두고, 비서엔 한도 패스만 발급'
                  : 'Keep your wallet keys sealed while your AI pays within limits'}
              </h3>
            </div>

            <div className="relative z-10 mt-8">
              <dl className="grid grid-cols-3 gap-4 border-t border-white/12 pt-5">
                <div>
                  <dt className="text-[13px] text-[#9aa0ae]">
                    {isKo ? '비서 노출 키' : 'Keys in AI'}
                  </dt>
                  <dd className="mt-1 tnum text-[22px] font-semibold text-[#34c48b] sm:text-[24px]">
                    {isKo ? '0개' : '0'}
                  </dd>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-[#8b92a3]">
                    {isKo ? '개인키 완전 분리' : 'Private keys isolated'}
                  </p>
                </div>
                <div>
                  <dt className="text-[13px] text-[#9aa0ae]">
                    {isKo ? '가격 변동 차단' : 'Slippage guard'}
                  </dt>
                  <dd className="mt-1 text-[20px] font-semibold text-white sm:text-[22px]">
                    {isKo ? '직접 설정' : 'Custom'}
                  </dd>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-[#8b92a3]">
                    {isKo ? '허용폭 초과 시 보류' : 'Holds sudden price jumps'}
                  </p>
                </div>
                <div>
                  <dt className="text-[13px] text-[#9aa0ae]">
                    {isKo ? '멀티체인 잠금 설계' : 'Cross-chain lock'}
                  </dt>
                  <dd className="mt-1 text-[22px] font-semibold text-[#7492ff] sm:text-[24px]">CCIP</dd>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-[#8b92a3]">
                    {isKo ? '미러 검증 완료 · 샌드박스 시뮬레이션' : 'Verified mirror · simulated in sandbox'}
                  </p>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onOpenApp('wallets')}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-white px-4 text-[14px] font-medium text-[#101216] transition-opacity hover:opacity-90"
                >
                  <span>{isKo ? '볼트 · 결제 패스 관리' : 'Manage Vault & Passes'}</span>
                  <ArrowRight size={15} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenApp('mandates')}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-white/20 bg-white/[0.08] px-4 text-[14px] font-medium text-white transition-colors hover:bg-white/[0.14]"
                >
                  <span>{isKo ? '결제 패스 보기' : 'Inspect Passes'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5 — Seamless Obsidian Closing Monolith (Zero trailing period) */}
      <section className="mx-auto max-w-[1320px] px-4 pb-10 pt-4 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-[28px] bg-obsidian px-6 py-10 text-[#f3f4f7] sm:px-10 sm:py-12 lg:flex lg:items-center lg:justify-between lg:gap-12 lg:px-12">
          <div className="min-w-0 flex-1">
            <h2 className="break-keep text-[26px] font-semibold leading-[1.2] tracking-[-0.028em] text-white sm:text-[32px] lg:text-[34px]">
              {isKo
                ? '결제는 비서에게 맡기고, 열쇠는 직접 쥐세요'
                : 'Let your assistant pay while you keep the keys'}
            </h2>
            <p className="mt-2.5 break-keep text-[15px] leading-[1.55] text-[#a5abb8] sm:text-[16px]">
              {isKo
                ? '작업별 한도와 허용 상점이 정해진 1회용 패스만 발급하고, 본 지갑의 서명 키는 끝까지 분리합니다'
                : 'Issue a scoped pass with hard caps and store rules while your wallet keys stay sealed'}
            </p>
          </div>

          <div className="mt-6 flex shrink-0 flex-wrap items-center gap-3 lg:mt-0">
            <button
              type="button"
              onClick={() => onOpenApp('overview')}
              className="inline-flex h-12 shrink-0 items-center gap-2 whitespace-nowrap rounded-[12px] bg-white px-6 text-[15.5px] font-semibold text-[#101216] transition-opacity hover:opacity-90"
            >
              <span>{t.nav.openApp}</span>
              <ArrowRight size={17} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={() => onOpenApp('connections')}
              className="inline-flex h-12 shrink-0 items-center whitespace-nowrap rounded-[12px] border border-white/18 bg-white/[0.06] px-5 text-[15.5px] font-medium text-white transition-colors hover:bg-white/[0.12]"
            >
              {isKo ? '비서 연결하기' : 'Connect an assistant'}
            </button>
          </div>
        </div>

        {/* Clean Borderless Minimal Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-6 px-2 pt-8 text-[14px] text-muted">
          <div className="flex items-center gap-4">
            <BrandMark size={26} />
            <span>{snapshot.networkLabel}</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-6 text-ink-2">
            {(['overview', 'mandates', 'wallets', 'connections'] as const).map((view) => (
              <button
                key={view}
                type="button"
                onClick={() => onOpenApp(view)}
                className="transition-colors hover:text-ink"
              >
                {t.nav[view]}
              </button>
            ))}
          </nav>
          <nav aria-label={isKo ? '프로젝트 링크' : 'Project links'} className="flex flex-wrap items-center gap-x-5 gap-y-2 text-ink-2">
            {[
              { label: 'GitHub', href: 'https://github.com/jungjipdo/mapae' },
              { label: 'JUDGES.md', href: 'https://github.com/jungjipdo/mapae/blob/main/JUDGES.md' },
              { label: 'PROOF.md', href: 'https://github.com/jungjipdo/mapae/blob/main/PROOF.md' },
            ].map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                {link.label}
                <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </a>
            ))}
          </nav>
          <div>© 2026 Mapae</div>
        </footer>
      </section>
    </div>
  );
}
