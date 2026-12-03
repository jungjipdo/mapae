import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';
import { AssistantLogo } from '../ui';
import type { Locale } from '../i18n';

interface ManifestoBeatProps {
  locale: Locale;
}

const FEATURED_LOGOS = ['Claude Duet', 'OpenAI dots', 'Perplexity Computer', 'Gemini Spark'];

function LitSegment({
  children,
  index,
  total,
  progress,
}: {
  children: React.ReactNode;
  index: number;
  total: number;
  progress: ReturnType<typeof useSpring>;
}) {
  const prefersReduced = useReducedMotion();
  const start = (index / total) * 0.72;
  const end = Math.min(1, start + 0.28);
  const opacity = useTransform(progress, [start, end], [0.22, 1]);
  const y = useTransform(progress, [start, end], [6, 0]);

  if (prefersReduced) {
    return <span className="inline">{children}</span>;
  }

  return (
    <motion.span
      style={{ opacity, y }}
      className="inline-block will-change-[opacity,transform]"
    >
      {children}
    </motion.span>
  );
}

/**
 * Seamless scroll-lit editorial statement with inline tactile visual pills.
 * Flows directly on the page canvas with zero divider lines and zero trailing periods.
 */
export function ManifestoBeat({ locale }: ManifestoBeatProps) {
  const ref = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start 0.88', 'end 0.42'],
  });
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 28,
    mass: 0.4,
  });

  const isKo = locale === 'ko';

  return (
    <section
      ref={ref}
      aria-label={isKo ? '핵심 가치' : 'Core philosophy'}
      className="mx-auto max-w-[1200px] px-4 py-20 sm:px-6 md:py-28 lg:px-8 lg:py-36"
    >
      <p className="mx-auto max-w-[22ch] text-center text-[30px] font-semibold leading-[1.22] tracking-[-0.036em] text-ink sm:text-[42px] md:text-[50px] lg:text-[56px]">
        {isKo ? (
          <>
            <LitSegment index={0} total={6} progress={smoothProgress}>
              검색과 비교, 결제는
            </LitSegment>{' '}
            <LitSegment index={1} total={6} progress={smoothProgress}>
              <span className="mx-1 inline-flex translate-y-[0.12em] items-center -space-x-1.5 rounded-full border border-line bg-card px-2.5 py-1.5 align-baseline shadow-card">
                {FEATURED_LOGOS.map((name) => (
                  <AssistantLogo key={name} name={name} size={26} className="ring-2 ring-card" />
                ))}
              </span>
            </LitSegment>{' '}
            <LitSegment index={2} total={6} progress={smoothProgress}>
              AI 비서가 알아서 끝내고,
            </LitSegment>{' '}
            <LitSegment index={3} total={6} progress={smoothProgress}>
              지출 한도와 즉시 차단은
            </LitSegment>{' '}
            <LitSegment index={4} total={6} progress={smoothProgress}>
              1회용 결제 패스가
            </LitSegment>{' '}
            <LitSegment index={5} total={6} progress={smoothProgress}>
              <span className="text-accent">끝까지 지켜냅니다</span>
            </LitSegment>
          </>
        ) : (
          <>
            <LitSegment index={0} total={6} progress={smoothProgress}>
              Let
            </LitSegment>{' '}
            <LitSegment index={1} total={6} progress={smoothProgress}>
              <span className="mx-1 inline-flex translate-y-[0.12em] items-center -space-x-1.5 rounded-full border border-line bg-card px-2.5 py-1.5 align-baseline shadow-card">
                {FEATURED_LOGOS.map((name) => (
                  <AssistantLogo key={name} name={name} size={26} className="ring-2 ring-card" />
                ))}
              </span>
            </LitSegment>{' '}
            <LitSegment index={2} total={6} progress={smoothProgress}>
              research and check out for you —
            </LitSegment>{' '}
            <LitSegment index={3} total={6} progress={smoothProgress}>
              while a
            </LitSegment>{' '}
            <LitSegment index={4} total={6} progress={smoothProgress}>
              single-task pass
            </LitSegment>{' '}
            <LitSegment index={5} total={6} progress={smoothProgress}>
              <span className="text-accent">protects every dollar</span>
            </LitSegment>
          </>
        )}
      </p>
    </section>
  );
}
