import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { formatUsd, localizeDynamicText, type Locale } from '../i18n';
import { AssistantLogo, MandateCard } from '../ui';

interface StoryDeckProps {
  locale: Locale;
  onOpenConsole: () => void;
}

const EASE_OUT_EXPO = [0.23, 1, 0.32, 1] as const;

const CAP_PRESETS = [90, 108, 150, 200] as const;

const DECK_VISUALS = [
  '/visuals/scene-ask.jpg',
  '/visuals/scene-guard.jpg',
  '/visuals/scene-freeze.jpg',
] as const;

const PRELOADED_DECK_IMAGES: HTMLImageElement[] = [];

const STEPS = [
  { num: '1', labelEn: 'Ask naturally', labelKo: '평소처럼 요청' },
  { num: '2', labelEn: 'Approve once', labelKo: '한 번만 승인' },
  { num: '3', labelEn: 'Pay silently', labelKo: '한도 내 자동 정산' },
  { num: '4', labelEn: 'Cap & revoke', labelKo: '한도 보호 · 권한 회수' },
] as const;

const SLIDE_VARIANTS = {
  enter: (dir: number) => ({
    x: dir >= 0 ? 52 : -52,
    opacity: 0,
  }),
  center: {
    x: 0,
    opacity: 1,
  },
  exit: (dir: number) => ({
    x: dir >= 0 ? -40 : 40,
    opacity: 0,
  }),
};

/**
 * Full-bleed editorial 1 → 4 horizontal page-turning guide.
 * Single unified flagship flow, zero nested AI HTML boxes, natural right-edge navigation button,
 * zero trailing periods, and zero scrollbars at any viewport or zoom scale.
 */
export function StoryDeck({ locale, onOpenConsole }: StoryDeckProps) {
  const isKo = locale === 'ko';
  const prefersReduced = useReducedMotion();

  const [[page, direction], setPageState] = useState<[number, number]>([0, 1]);
  const [capUsd, setCapUsd] = useState<number>(108);

  useEffect(() => {
    if (PRELOADED_DECK_IMAGES.length > 0) return;
    for (const src of DECK_VISUALS) {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      PRELOADED_DECK_IMAGES.push(img);
      void img.decode().catch(() => {});
    }
  }, []);

  const totalSpent = 100.17;
  const effectiveCap = capUsd;
  const remaining = Math.max(0, Number((effectiveCap - totalSpent).toFixed(2)));

  function goTo(next: number) {
    const normalized = ((next % 4) + 4) % 4;
    if (normalized === page) return;
    const dir = normalized > page || (page === 3 && normalized === 0) ? 1 : -1;
    setPageState([normalized, dir]);
  }

  function stepNext() {
    setPageState(([cur]) => [(cur + 1) % 4, 1]);
  }

  function stepPrev() {
    setPageState(([cur]) => [(cur + 3) % 4, -1]);
  }

  const isDarkPage = page === 3;

  return (
    <div className="min-w-0">
      {/* Clean Top 4-Step Hairline Chapter Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label={isKo ? '결제 단계 안내' : 'Payment guide steps'}
          className="grid w-full grid-cols-2 gap-x-6 gap-y-2 border-b border-line sm:grid-cols-4"
        >
          {STEPS.map((st, idx) => {
            const active = idx === page;
            return (
              <button
                key={st.num}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => goTo(idx)}
                className={`relative flex items-baseline gap-2.5 pb-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                  active ? 'text-ink' : 'text-muted hover:text-ink-2'
                }`}
              >
                <span className={`font-mono text-[14px] font-semibold tnum ${active ? 'text-accent' : 'text-muted'}`}>
                  {st.num}
                </span>
                <span className="text-[15px] font-semibold">
                  {isKo ? st.labelKo : st.labelEn}
                </span>
                {active && (
                  <motion.span
                    layoutId="story-deck-underline"
                    transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                    className="absolute inset-x-0 -bottom-px h-[2px] bg-ink"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Seamless Architectural Spread Stage */}
      <div
        className={`relative min-w-0 overflow-hidden rounded-[28px] shadow-window transition-colors duration-500 ${
          isDarkPage ? 'bg-obsidian text-[#f3f4f7]' : 'bg-card text-ink'
        }`}
      >
        {/* Keep decoded bitmaps warm in DOM so switching slides (especially Slide 3) never stutters */}
        <div aria-hidden="true" className="pointer-events-none absolute -z-10 size-px overflow-hidden opacity-0">
          {DECK_VISUALS.map((src) => (
            <img key={src} src={src} alt="" loading="eager" decoding="async" />
          ))}
        </div>

        <AnimatePresence mode="wait" custom={direction} initial={false}>
          <motion.div
            key={page}
            custom={direction}
            variants={prefersReduced ? undefined : SLIDE_VARIANTS}
            initial={prefersReduced ? false : 'enter'}
            animate="center"
            exit={prefersReduced ? undefined : 'exit'}
            transition={{ duration: 0.36, ease: EASE_OUT_EXPO }}
            className="min-w-0 will-change-transform"
          >
            {/* PAGE 1: ASK NATURALLY — Edge-to-Edge Studio Visual + Unboxed Editorial Print */}
            {page === 0 && (
              <div className="grid min-w-0 md:min-h-[480px] md:grid-cols-12 lg:min-h-[540px]">
                <div className="relative h-[220px] w-full overflow-hidden md:col-span-5 md:h-auto md:min-h-full lg:col-span-6">
                  <img
                    src="/visuals/scene-ask.jpg"
                    alt=""
                    loading="eager"
                    decoding="sync"
                    className="size-full object-cover"
                  />
                </div>

                <div className="flex min-w-0 flex-col justify-between p-6 sm:p-8 md:col-span-7 md:py-10 md:pl-9 md:pr-20 lg:col-span-6 lg:py-12 lg:pl-12 lg:pr-24">
                  <div>
                    <div className="flex items-center gap-3 text-[14px] text-muted">
                      <span className="font-mono font-semibold text-accent tnum">1 / 4</span>
                      <span className="inline-flex items-center gap-2 font-medium text-ink">
                        <AssistantLogo name="Claude Duet" size={22} />
                        Claude Duet
                      </span>
                    </div>

                    <h3 className="mt-5 text-[28px] font-semibold leading-[1.15] text-ink sm:text-[34px]">
                      {isKo ? '비서에게 평소처럼 말하세요' : 'Ask your assistant like you always do'}
                    </h3>

                    {/* Pure Editorial Quotation (zero chat bubble boxes, zero side stripe) */}
                    <blockquote className="mt-7 text-[20px] font-medium leading-[1.45] text-ink sm:text-[22px]">
                      {isKo
                        ? '“$110 이하에서 가장 조용한 가습기를 찾아 결제까지 끝내줘”'
                        : '“Find the quietest humidifier under $110 and complete checkout”'}
                    </blockquote>

                    <p className="mt-5 text-[16px] leading-[1.6] text-ink-2">
                      {isKo
                        ? '비서가 소음 리뷰 3건을 비교해 HomeCraft 4.2L($100.08)를 고른 뒤, 본 지갑 대신 $108 한도의 1회용 패스만 요청합니다'
                        : 'Your assistant compares acoustic reviews, selects HomeCraft 4.2L at $100.08, and requests a single $108 disposable pass instead of your wallet'}
                    </p>
                  </div>

                  {/* Clean Hairline Spec Row (zero pill badges) */}
                  <dl className="mt-8 grid grid-cols-3 gap-4 border-t border-line pt-6">
                    <div>
                      <dt className="text-[13px] text-muted">{isKo ? '요청 상한' : 'Requested cap'}</dt>
                      <dd className="mt-1 tnum text-[18px] font-semibold text-ink">$108</dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">{isKo ? '허용 상점' : 'Approved stores'}</dt>
                      <dd className="mt-1 tnum text-[18px] font-semibold text-ink">
                        {isKo ? '2곳' : '2 stores'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">{isKo ? '공유된 키' : 'Shared keys'}</dt>
                      <dd className="mt-1 tnum text-[18px] font-semibold text-money">0</dd>
                    </div>
                  </dl>
                </div>
              </div>
            )}

            {/* PAGE 2: APPROVE ONCE — Studio Gallery Backdrop + Obsidian Pass + Flush Cap Presets */}
            {page === 1 && (
              <div className="grid min-w-0 md:min-h-[480px] md:grid-cols-12 lg:min-h-[540px]">
                <div className="flex items-center justify-center bg-[#eeede8] p-6 sm:p-8 dark:bg-[#161922] md:col-span-6 md:py-10 md:pl-18 md:pr-8 lg:py-12 lg:pl-20 lg:pr-10">
                  <div className="w-full max-w-[440px]">
                    <MandateCard
                      mandateShortId="mp_94a1"
                      assistantName="Claude Duet"
                      mission={localizeDynamicText('Quiet humidifier procurement', locale)}
                      capUsd={effectiveCap}
                      spentUsd={0}
                      merchants={['HomeCraft Store', 'ReviewPulse API']}
                      tokenPreview="mpt_7f2a••••91c4"
                      expiresAt="Today 23:59 UTC"
                      walletLabel="Operations EOA"
                      status="active"
                    />
                  </div>
                </div>

                <div className="flex min-w-0 flex-col justify-between p-6 sm:p-8 md:col-span-6 md:py-10 md:pl-9 md:pr-20 lg:py-12 lg:pl-12 lg:pr-24">
                  <div>
                    <div className="flex items-center gap-3 text-[14px] text-muted">
                      <span className="font-mono font-semibold text-accent tnum">2 / 4</span>
                      <span className="font-medium text-ink">
                        {isKo ? '1회용 결제 패스 발급' : 'One-time pass approval'}
                      </span>
                    </div>

                    <h3 className="mt-5 text-[28px] font-semibold leading-[1.15] text-ink sm:text-[34px]">
                      {isKo ? '한도만 정해 한 번 승인하세요' : 'Set the ceiling once and lock your wallet'}
                    </h3>

                    <p className="mt-4 text-[16px] leading-[1.6] text-ink-2">
                      {isKo
                        ? '작업 예산과 허용 상점만 고르면 1회용 패스가 발급되며 본 지갑의 서명 키는 외부로 절대 나가지 않습니다'
                        : 'Choose a task ceiling and approved stores once — your disposable pass activates while your main wallet stays completely sealed'}
                    </p>

                    {/* Minimalist Flush Typographic Cap Selector (zero browser range-input chrome) */}
                    <div className="mt-8">
                      <div className="text-[13px] font-medium text-muted">
                        {isKo ? '예산 상한 미리보기' : 'Preview spending ceiling'}
                      </div>
                      <div className="mt-3 grid grid-cols-4 border-y border-line">
                        {CAP_PRESETS.map((preset) => {
                          const on = effectiveCap === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setCapUsd(preset)}
                              aria-pressed={on}
                              className={`relative py-3.5 text-center tnum text-[17px] font-semibold transition-colors ${
                                on ? 'text-ink' : 'text-muted hover:text-ink-2'
                              }`}
                            >
                              ${preset}
                              {on && (
                                <motion.span
                                  layoutId="cap-preset-bar"
                                  transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                                  className="absolute inset-x-3 bottom-0 h-[2px] bg-accent"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Clean Two-Line Security Assurance */}
                  <div className="mt-8 space-y-3 border-t border-line pt-6 text-[14px] text-ink-2">
                    <div className="flex items-center gap-2.5">
                      <Lock size={16} strokeWidth={1.6} className="shrink-0 text-accent" />
                      <span>
                        {isKo
                          ? '서명 키는 격리 금고에만 머물며 비서 환경에 전달되지 않습니다'
                          : 'Private keys stay isolated and never enter the assistant runtime'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <ShieldCheck size={16} strokeWidth={1.6} className="shrink-0 text-money" />
                      <span>
                        {isKo
                          ? '승인된 상점 목록 외 결제는 실행 전 자동으로 거절됩니다'
                          : 'Charges outside approved merchants reject automatically before signing'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PAGE 3: PAY SILENTLY — Edge-to-Edge Emerald Aperture Studio Visual + Swiss Hairline Receipt */}
            {page === 2 && (
              <div className="grid min-w-0 md:min-h-[480px] md:grid-cols-12 lg:min-h-[540px]">
                <div className="relative h-[220px] w-full overflow-hidden md:col-span-5 md:h-auto md:min-h-full lg:col-span-6">
                  <img
                    src="/visuals/scene-guard.jpg"
                    alt=""
                    loading="eager"
                    decoding="sync"
                    className="size-full object-cover"
                  />
                </div>

                <div className="flex min-w-0 flex-col justify-between p-6 sm:p-8 md:col-span-7 md:py-10 md:pl-9 md:pr-20 lg:col-span-6 lg:py-12 lg:pl-12 lg:pr-24">
                  <div>
                    <div className="flex items-center gap-3 text-[14px] text-muted">
                      <span className="font-mono font-semibold text-accent tnum">3 / 4</span>
                      <span className="font-medium text-ink">
                        {isKo ? 'HSP 자동 정산' : 'Silent HSP settlement'}
                      </span>
                    </div>

                    <h3 className="mt-5 text-[28px] font-semibold leading-[1.15] text-ink sm:text-[34px]">
                      {isKo ? '한도 안에서는 조용히 자동 정산' : 'Quiet checkout inside your budget'}
                    </h3>

                    <p className="mt-4 text-[16px] leading-[1.6] text-ink-2">
                      {isKo
                        ? '실시간 견적 확인부터 스테이블코인 정산까지 한도 안에서 추가 팝업 없이 한 번에 마무리됩니다'
                        : 'Live quotes verify and settle gaslessly on HashKey Chain inside your limit with zero checkout interruptions'}
                    </p>

                    {/* Swiss Printed Hairline Ledger (zero nested boxes or truncated badges) */}
                    <ul className="mt-8 divide-y divide-line border-y border-line">
                      <li className="flex items-center justify-between gap-4 py-4">
                        <div className="min-w-0">
                          <div className="text-[15px] font-medium text-ink">
                            {isKo ? '리뷰 · 소음 · 유지비 조회 3건' : '3 acoustic & review lookups'}
                          </div>
                          <div className="mt-0.5 text-[13px] text-muted">ReviewPulse API · HTTP 402</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="tnum text-[16px] font-semibold text-ink">$0.09</div>
                          <div className="text-[13px] text-money">{isKo ? '자동 정산' : 'Auto'}</div>
                        </div>
                      </li>

                      <li className="flex items-center justify-between gap-4 py-4">
                        <div className="min-w-0">
                          <div className="text-[15px] font-semibold text-ink">
                            {localizeDynamicText('HomeCraft Low-Noise Humidifier 4.2L', locale)}
                          </div>
                          <div className="mt-0.5 text-[13px] text-muted">HomeCraft Store · HSP</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="tnum text-[18px] font-semibold text-money">$100.08</div>
                          <div className="text-[13px] text-money">{isKo ? '정산 완료' : 'Settled'}</div>
                        </div>
                      </li>
                    </ul>
                  </div>

                  <div className="mt-8 flex flex-wrap items-baseline justify-between gap-3 pt-2 text-[14px]">
                    <span className="text-muted">
                      {isKo ? '추가 승인 팝업 0회 · HashKey Chain 기록됨' : '0 approval popups · Anchored on HashKey Chain'}
                    </span>
                    <span className="tnum font-semibold text-ink">
                      {isKo ? `잔여 ${formatUsd(remaining)}` : `${formatUsd(remaining)} left`}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* PAGE 4: CAP & REVOKE — Calm Static Architectural Explanation Spread */}
            {page === 3 && (
              <div className="relative min-h-[500px] min-w-0 overflow-hidden lg:min-h-[540px]">
                <img
                  src="/visuals/scene-freeze.jpg"
                  alt=""
                  loading="eager"
                  decoding="sync"
                  className="pointer-events-none absolute inset-0 size-full object-cover object-right opacity-80"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(98deg, rgba(13,15,20,0.96) 0%, rgba(13,15,20,0.88) 52%, rgba(13,15,20,0.36) 80%, rgba(13,15,20,0.12) 100%)',
                  }}
                />

                <div className="relative z-10 flex min-h-[480px] max-w-[740px] flex-col justify-between p-6 sm:p-8 md:py-10 md:pl-20 md:pr-16 lg:min-h-[540px] lg:py-12 lg:pl-24 lg:pr-16">
                  <div>
                    <div className="flex items-center gap-3 text-[14px] text-[#9aa0ae]">
                      <span className="font-mono font-semibold text-[#7492ff] tnum">4 / 4</span>
                      <span className="font-medium text-white">
                        {isKo ? '온체인 한도 보호 · 권한 회수' : 'On-chain cap & cross-chain revocation'}
                      </span>
                    </div>

                    <h3 className="mt-5 break-keep text-[28px] font-semibold leading-[1.18] text-white sm:text-[34px]">
                      {isKo
                        ? '한도 밖 요청은 서명 전에 멈추고, 회수된 권한은 전 체인에 반영됩니다'
                        : 'Overspend stops before signing, and revocation closes every chain'}
                    </h3>

                    <p className="mt-4 break-keep text-[15.5px] leading-[1.6] text-[#b4bac8] sm:text-[16px]">
                      {isKo
                        ? '스마트 컨트랙트가 결제 전 잔여 예산과 허용 상점을 검증하며, 권한을 회수하면 Chainlink CCIP로 연결된 모든 네트워크의 위임이 동시에 비활성화됩니다'
                        : 'Smart contracts verify your cap and approved stores before signing, while revocation syncs across every chain via Chainlink CCIP'}
                    </p>

                    {/* Static Swiss Hairline Protection Rules (zero mock toggle buttons, zero floating dots) */}
                    <ul className="mt-7 divide-y divide-white/14 border-y border-white/14">
                      <li className="flex items-start justify-between gap-4 py-4">
                        <div className="flex min-w-0 items-start gap-3">
                          <ShieldAlert size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[#ff8a8f]" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-[15px] font-medium text-white">
                              {isKo ? '한도 초과 사전 차단' : 'Pre-sign ceiling enforcement'}
                            </div>
                            <div className="mt-0.5 text-[13.5px] text-[#a5abb8]">
                              {isKo
                                ? `잔여 ${formatUsd(remaining)} 초과 요청(예: +$23.04)은 서명 단계 진입 전 거절`
                                : `Requests above the remaining ${formatUsd(remaining)} (e.g. +$23.04) reject before signature creation`}
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="tnum text-[15px] font-semibold text-[#ff8a8f]">+$23.04</div>
                          <div className="text-[12.5px] text-[#a5abb8]">{isKo ? '서명 전 차단' : 'Blocked'}</div>
                        </div>
                      </li>

                      <li className="flex items-start justify-between gap-4 py-4">
                        <div className="flex min-w-0 items-start gap-3">
                          <Lock size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[#8fa9ff]" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-[15px] font-medium text-white">
                              {isKo ? '멀티체인 권한 즉시 회수' : 'Cross-chain pass revocation'}
                            </div>
                            <div className="mt-0.5 text-[13.5px] text-[#a5abb8]">
                              {isKo
                                ? 'HashKey Chain · Ethereum Sepolia · Base에 Chainlink CCIP로 동기화'
                                : 'Synced across HashKey Chain, Ethereum Sepolia, and Base via Chainlink CCIP'}
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-[14px] font-semibold text-[#6ce3b3]">CCIP</div>
                          <div className="text-[12.5px] text-[#a5abb8]">{isKo ? '전 체인 반영' : 'All chains'}</div>
                        </div>
                      </li>
                    </ul>
                  </div>

                  <div className="mt-8 flex flex-wrap items-center justify-between gap-4 pt-1">
                    <span className="text-[14px] text-[#9aa0ae]">
                      {isKo
                        ? '만료 시각이 지나면 별도 조작 없이도 권한이 자동 종료됩니다'
                        : 'Auto-expires at deadline with no manual cleanup'}
                    </span>
                    <button
                      type="button"
                      onClick={onOpenConsole}
                      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[12px] bg-white px-5 text-[15px] font-semibold text-[#101216] transition-opacity hover:opacity-90"
                    >
                      <span>{isKo ? '콘솔 열기' : 'Open console'}</span>
                      <ArrowRight size={16} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {/* Natural Left-Edge Prev Button (visible on pages 2–4, desktop & tablet) */}
        {page > 0 && (
          <motion.button
            type="button"
            initial={prefersReduced ? false : { opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            whileHover={prefersReduced ? undefined : { scale: 1.05 }}
            whileTap={prefersReduced ? undefined : { scale: 0.96 }}
            onClick={stepPrev}
            aria-label={isKo ? '이전 단계' : 'Previous step'}
            className={`absolute left-4 top-1/2 z-20 hidden size-12 -translate-y-1/2 place-items-center rounded-full border shadow-pop backdrop-blur-xl transition-colors focus-visible:outline-2 focus-visible:outline-accent md:grid ${
              isDarkPage
                ? 'border-white/20 bg-[#14171f]/80 text-white hover:bg-[#1f2430]'
                : 'border-black/10 bg-white/88 text-[#121316] hover:bg-white'
            }`}
          >
            <ChevronLeft size={22} strokeWidth={1.8} />
          </motion.button>
        )}

        {/* Natural Right-Edge Next Page Button — Positioned directly on the right edge for effortless click */}
        <motion.button
          type="button"
          whileHover={prefersReduced ? undefined : { scale: 1.06, x: 2 }}
          whileTap={prefersReduced ? undefined : { scale: 0.96 }}
          onClick={stepNext}
          aria-label={
            page < 3
              ? isKo
                ? `다음 단계 (${page + 2}/4)`
                : `Next step (${page + 2} of 4)`
              : isKo
                ? '1단계로 돌아가기'
                : 'Back to step 1'
          }
          className={`absolute right-4 top-1/2 z-20 hidden size-12 -translate-y-1/2 place-items-center rounded-full border shadow-pop backdrop-blur-xl transition-colors focus-visible:outline-2 focus-visible:outline-accent md:grid ${
            isDarkPage
              ? 'border-white/25 bg-white text-[#101216] hover:bg-white/90'
              : 'border-black/10 bg-ink text-card hover:opacity-90'
          }`}
        >
          <ChevronRight size={22} strokeWidth={2} />
        </motion.button>
      </div>

      {/* Mobile Narrow Viewport Clean Right-Aligned Stepper Bar */}
      <div className="mt-4 flex items-center justify-between md:hidden">
        <span className="font-mono text-[13px] font-medium text-muted tnum">
          {page + 1} / 4 · {isKo ? STEPS[page].labelKo : STEPS[page].labelEn}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={stepPrev}
            aria-label={isKo ? '이전 단계' : 'Previous step'}
            className="grid size-10 place-items-center rounded-full border border-line-strong bg-card text-ink hover:bg-soft"
          >
            <ChevronLeft size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            onClick={stepNext}
            aria-label={isKo ? '다음 단계' : 'Next step'}
            className="grid size-10 place-items-center rounded-full bg-ink text-card hover:opacity-90"
          >
            <ChevronRight size={18} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}
