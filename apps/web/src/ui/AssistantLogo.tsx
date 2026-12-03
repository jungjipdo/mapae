import type { ReactNode } from 'react';

interface AssistantLogoMeta {
  src?: string;
  darkSurface?: boolean;
  fallback?: ReactNode;
}

function CursorMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" fill="none" aria-hidden="true">
      <rect width="24" height="24" fill="#121316" />
      <path d="M12 4.5L18.5 8.25V15.75L12 19.5L5.5 15.75V8.25L12 4.5Z" fill="#2A2D36" stroke="#F3F4F7" strokeWidth="1.2" />
      <path d="M12 4.5L18.5 8.25L12 12L5.5 8.25L12 4.5Z" fill="#F3F4F7" />
      <path d="M12 12V19.5L18.5 15.75V8.25L12 12Z" fill="#9AA0AE" />
    </svg>
  );
}

function ClaudeCodeMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" fill="none" aria-hidden="true">
      <rect width="24" height="24" fill="#D97757" />
      <path d="M7 9.5L10.2 12L7 14.5" stroke="#FFFDF9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.2 15H17" stroke="#FFFDF9" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const ASSISTANT_MAP: Record<string, AssistantLogoMeta> = {
  'claude duet': { src: '/logos/duet.png' },
  'claude duet · research': { src: '/logos/duet.png' },
  'openai dots': { src: '/logos/dots.png' },
  'perplexity computer': { src: '/logos/computer.png', darkSurface: true },
  'gemini spark': { src: '/logos/spark.png' },
  'grok bot': { src: '/logos/grokbot.png', darkSurface: true },
  'meta muse': { src: '/logos/muse.png' },
  pickle: { src: '/logos/pickle.png' },
  'manus cue': { src: '/logos/cue.png' },
  cursor: { darkSurface: true, fallback: <CursorMark /> },
  'claude code': { darkSurface: true, fallback: <ClaudeCodeMark /> },
  'claude desktop': { src: '/logos/duet.png' },
  'openai codex': { src: '/logos/dots.png' },
};

export interface AssistantLogoProps {
  name: string;
  size?: number;
  className?: string;
}

/**
 * Renders the authentic brand icon for each commercial AI assistant
 * (extracted 112px PNG marks for the 8 flagship assistants, crisp vector fallbacks for dev agents).
 */
export function AssistantLogo({ name, size = 24, className = '' }: AssistantLogoProps) {
  const key = name.trim().toLowerCase();
  const meta =
    ASSISTANT_MAP[key] ??
    Object.entries(ASSISTANT_MAP).find(([k]) => key.includes(k))?.[1];

  const radius = Math.max(5, Math.round(size * 0.24));
  const surface = meta?.darkSurface
    ? 'bg-[#101216] ring-black/15 dark:ring-white/15'
    : 'bg-white ring-black/10 dark:ring-white/15';

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ring-1 ${surface} ${className}`}
      style={{ width: size, height: size, borderRadius: radius }}
      aria-hidden="true"
    >
      {meta?.src ? (
        <img
          src={meta.src}
          alt=""
          width={size}
          height={size}
          loading="eager"
          decoding="async"
          className="size-full object-cover"
        />
      ) : meta?.fallback ? (
        meta.fallback
      ) : (
        <span className="text-[12px] font-semibold uppercase text-ink">
          {name.slice(0, 2)}
        </span>
      )}
    </span>
  );
}
