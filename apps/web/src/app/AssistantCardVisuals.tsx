import { useId } from 'react';

export interface AssistantCardVisualProps {
  assistantId: string;
  name?: string;
  className?: string;
}

type VisualVariant =
  | 'claude-duet'
  | 'pickle'
  | 'openai-dots'
  | 'perplexity-computer'
  | 'gemini-spark'
  | 'grok-bot'
  | 'meta-muse'
  | 'manus-cue'
  | 'cursor'
  | 'claude-code'
  | 'fallback';

function resolveVisualVariant(assistantId: string, name?: string): VisualVariant {
  const normalized = `${assistantId} ${name ?? ''}`.trim().toLowerCase().replace(/^conn-/, '');
  if (normalized.includes('claude-duet') || normalized.includes('claude duet') || normalized.includes('duet')) {
    return 'claude-duet';
  }
  if (normalized.includes('pickle')) return 'pickle';
  if (normalized.includes('openai') || normalized.includes('dots')) {
    return 'openai-dots';
  }
  if (normalized.includes('perplexity')) {
    return 'perplexity-computer';
  }
  if (normalized.includes('gemini')) return 'gemini-spark';
  if (normalized.includes('grok')) return 'grok-bot';
  if (normalized.includes('meta') || normalized.includes('muse')) {
    return 'meta-muse';
  }
  if (normalized.includes('manus')) return 'manus-cue';
  if (normalized.includes('cursor')) return 'cursor';
  if (normalized.includes('claude-code') || normalized.includes('claude code')) return 'claude-code';
  return 'fallback';
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const SURFACE_CLASSES: Record<VisualVariant, string> = {
  'claude-duet': 'bg-[#f6efe7] dark:bg-[#1e1714]',
  pickle: 'bg-[#edf5ef] dark:bg-[#101c16]',
  'openai-dots': 'bg-[#eef2fa] dark:bg-[#111726]',
  'perplexity-computer': 'bg-[#f2f2ef] dark:bg-[#101216]',
  'gemini-spark': 'bg-[#edf5fc] dark:bg-[#101a28]',
  'grok-bot': 'bg-[#f3f3f1] dark:bg-[#111317]',
  'meta-muse': 'bg-[#eef0fb] dark:bg-[#131528]',
  'manus-cue': 'bg-[#f6f1e6] dark:bg-[#1c1811]',
  cursor: 'bg-[#f1f2f4] dark:bg-[#101216]',
  'claude-code': 'bg-[#f4eee9] dark:bg-[#191413]',
  fallback: 'bg-[#f5f4f0] dark:bg-[#14171f]',
};

function renderArtwork(variant: VisualVariant, uid: string, assistantId: string) {
  switch (variant) {
    case 'claude-duet':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-glow`} cx="82%" cy="28%" r="65%">
              <stop offset="0%" stopColor="#d97757" stopOpacity="0.38" />
              <stop offset="55%" stopColor="#e6b89c" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#d97757" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-glow)`} />
          <g fill="none" strokeLinecap="round">
            <circle cx="332" cy="64" r="142" stroke="#c85c39" strokeOpacity="0.24" strokeWidth="1.25" />
            <circle cx="332" cy="64" r="106" stroke="#d97757" strokeOpacity="0.34" strokeWidth="1.4" />
            <circle cx="332" cy="64" r="70" stroke="#c85c39" strokeOpacity="0.45" strokeWidth="1.6" />
            <circle cx="332" cy="64" r="34" fill="#d97757" fillOpacity="0.16" stroke="#d97757" strokeOpacity="0.55" strokeWidth="1.4" />
            <path
              d="M 176 218 C 224 148, 286 112, 398 106"
              stroke="#b85a3a"
              strokeOpacity="0.3"
              strokeWidth="1.2"
            />
            <path
              d="M 218 220 C 254 170, 312 146, 400 144"
              stroke="#d97757"
              strokeOpacity="0.22"
              strokeWidth="1.1"
              strokeDasharray="3 5"
            />
          </g>
        </svg>
      );

    case 'pickle':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-botanical`} cx="84%" cy="55%" r="64%">
              <stop offset="0%" stopColor="#0d7a54" stopOpacity="0.34" />
              <stop offset="60%" stopColor="#34c48b" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#0d7a54" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-botanical)`} />
          <g fill="none">
            <path
              d="M 190 224 C 218 148, 268 102, 326 78 C 362 63, 386 38, 404 12"
              stroke="#0d7a54"
              strokeOpacity="0.38"
              strokeWidth="1.5"
            />
            <path
              d="M 214 226 C 242 160, 294 124, 344 102 C 374 88, 392 66, 408 42"
              stroke="#12a150"
              strokeOpacity="0.3"
              strokeWidth="1.3"
            />
            <path
              d="M 242 226 C 272 174, 318 146, 366 130 C 386 122, 398 108, 408 92"
              stroke="#34c48b"
              strokeOpacity="0.36"
              strokeWidth="1.2"
            />
            <ellipse
              cx="326"
              cy="94"
              rx="66"
              ry="38"
              transform="rotate(-24 326 94)"
              fill="#0d7a54"
              fillOpacity="0.12"
              stroke="#0d7a54"
              strokeOpacity="0.34"
              strokeWidth="1.2"
            />
            <ellipse
              cx="336"
              cy="102"
              rx="42"
              ry="22"
              transform="rotate(-24 336 102)"
              stroke="#34c48b"
              strokeOpacity="0.44"
              strokeWidth="1.2"
            />
          </g>
        </svg>
      );

    case 'openai-dots':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-orbit`} cx="82%" cy="46%" r="62%">
              <stop offset="0%" stopColor="#2f5bea" stopOpacity="0.32" />
              <stop offset="60%" stopColor="#64748b" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#2f5bea" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-orbit)`} />
          <g fill="none">
            {[28, 52, 78, 106, 136].map((r, idx) => (
              <circle
                key={r}
                cx="326"
                cy="104"
                r={r}
                stroke={idx % 2 === 0 ? '#2f5bea' : '#64748b'}
                strokeOpacity={0.36 - idx * 0.04}
                strokeWidth={idx === 1 ? 1.5 : 1.1}
                strokeDasharray={idx === 2 ? '3 5' : undefined}
              />
            ))}
          </g>
          <g fill="#2f5bea">
            <circle cx="326" cy="104" r="5" fillOpacity="0.58" />
            <circle cx="274" cy="104" r="3.5" fillOpacity="0.45" />
            <circle cx="364" cy="66" r="3" fillOpacity="0.5" />
            <circle cx="304" cy="152" r="3" fillOpacity="0.42" />
            <circle cx="248" cy="52" r="2.5" fillOpacity="0.34" />
          </g>
        </svg>
      );

    case 'perplexity-computer':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <pattern id={`${uid}-pgrid`} width="28" height="28" patternUnits="userSpaceOnUse">
              <path d="M 28 0 L 0 0 0 28" fill="none" stroke="#64748b" strokeOpacity="0.18" strokeWidth="0.9" />
            </pattern>
            <linearGradient id={`${uid}-obsidian-panel`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#101216" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#1b2434" stopOpacity="0.88" />
            </linearGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-pgrid)`} />
          <polygon points="274,0 400,0 400,220 246,220" fill={`url(#${uid}-obsidian-panel)`} />
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="334,40 384,69 384,127 334,156 284,127 284,69" stroke="#f7f7f5" strokeOpacity="0.38" strokeWidth="1.25" />
            <polygon points="334,58 368,78 368,118 334,138 300,118 300,78" stroke="#4aa8b8" strokeOpacity="0.62" strokeWidth="1.35" />
            <path d="M 334 40 L 334 156 M 284 69 L 384 127 M 384 69 L 284 127" stroke="#f7f7f5" strokeOpacity="0.22" strokeWidth="1" />
          </g>
        </svg>
      );

    case 'gemini-spark':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <linearGradient id={`${uid}-prism`} x1="20%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
              <stop offset="55%" stopColor="#2f5bea" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-prism)`} />
          <g fill="none">
            <path
              d="M 326 24 C 330 74, 344 88, 394 92 C 344 96, 330 110, 326 160 C 322 110, 308 96, 258 92 C 308 88, 322 74, 326 24 Z"
              fill="#38bdf8"
              fillOpacity="0.16"
              stroke="#2f5bea"
              strokeOpacity="0.5"
              strokeWidth="1.35"
            />
            <path d="M 192 184 Q 290 104 398 52" stroke="#0284c7" strokeOpacity="0.34" strokeWidth="1.2" />
            <path d="M 218 206 Q 308 134 402 88" stroke="#2f5bea" strokeOpacity="0.28" strokeWidth="1.1" />
            <circle cx="326" cy="92" r="88" stroke="#38bdf8" strokeOpacity="0.26" strokeWidth="1" strokeDasharray="2 6" />
          </g>
        </svg>
      );

    case 'grok-bot':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <polygon points="282,0 400,0 400,220 250,220" fill="#101216" fillOpacity="0.9" />
          <g strokeLinecap="round" fill="none">
            <line x1="254" y1="212" x2="394" y2="16" stroke="#f7f7f5" strokeOpacity="0.56" strokeWidth="1.6" />
            <line x1="274" y1="220" x2="404" y2="42" stroke="#f7f7f5" strokeOpacity="0.26" strokeWidth="1.1" />
            <line x1="232" y1="204" x2="368" y2="8" stroke="#64748b" strokeOpacity="0.34" strokeWidth="1" />
            <line x1="280" y1="30" x2="386" y2="188" stroke="#f7f7f5" strokeOpacity="0.24" strokeWidth="1.2" />
            <circle cx="336" cy="100" r="44" stroke="#f7f7f5" strokeOpacity="0.32" strokeWidth="1.2" />
          </g>
        </svg>
      );

    case 'meta-muse':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-indigo`} cx="82%" cy="48%" r="64%">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.32" />
              <stop offset="65%" stopColor="#818cf8" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-indigo)`} />
          <g fill="none">
            <path
              d="M 176 138 C 216 74, 266 74, 304 128 C 340 178, 372 152, 404 92"
              stroke="#4f46e5"
              strokeOpacity="0.46"
              strokeWidth="1.6"
            />
            <path
              d="M 186 164 C 228 96, 274 96, 314 148 C 348 192, 378 166, 408 112"
              stroke="#6366f1"
              strokeOpacity="0.32"
              strokeWidth="1.25"
            />
            <path
              d="M 198 190 C 242 122, 286 122, 324 168 C 356 206, 384 182, 412 134"
              stroke="#818cf8"
              strokeOpacity="0.28"
              strokeWidth="1.1"
            />
            <circle cx="262" cy="94" r="3.5" fill="#4f46e5" fillOpacity="0.5" />
            <circle cx="348" cy="144" r="4" fill="#6366f1" fillOpacity="0.45" />
          </g>
        </svg>
      );

    case 'manus-cue':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-amber`} cx="82%" cy="34%" r="62%">
              <stop offset="0%" stopColor="#b87c00" stopOpacity="0.3" />
              <stop offset="55%" stopColor="#f4b000" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#b87c00" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-amber)`} />
          <g fill="none">
            <rect x="256" y="34" width="96" height="96" rx="16" stroke="#b87c00" strokeOpacity="0.38" strokeWidth="1.35" transform="rotate(14 304 82)" />
            <rect x="278" y="54" width="66" height="66" rx="12" fill="#f4b000" fillOpacity="0.1" stroke="#b87c00" strokeOpacity="0.44" strokeWidth="1.2" transform="rotate(-8 311 87)" />
            <line x1="206" y1="184" x2="392" y2="44" stroke="#8d5c00" strokeOpacity="0.28" strokeWidth="1.1" strokeDasharray="4 4" />
            <circle cx="328" cy="96" r="14" stroke="#b87c00" strokeOpacity="0.55" strokeWidth="1.4" />
          </g>
        </svg>
      );

    case 'cursor':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <pattern id={`${uid}-cgrid`} width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#64748b" strokeOpacity="0.18" strokeWidth="0.9" />
            </pattern>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-cgrid)`} />
          <polygon points="278,0 400,0 400,220 248,220" fill="#101216" fillOpacity="0.92" />
          <g fill="none" strokeLinejoin="round">
            <path d="M 336 44 L 382 71 V 125 L 336 152 L 290 125 V 71 Z" fill="#1d222c" fillOpacity="0.8" stroke="#f3f4f7" strokeOpacity="0.45" strokeWidth="1.35" />
            <path d="M 336 44 L 382 71 L 336 98 L 290 71 Z" fill="#f3f4f7" fillOpacity="0.18" stroke="#f3f4f7" strokeOpacity="0.55" strokeWidth="1.15" />
            <path d="M 336 98 V 152" stroke="#9aa0ae" strokeOpacity="0.6" strokeWidth="1.25" />
          </g>
        </svg>
      );

    case 'claude-code':
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <pattern id={`${uid}-ccgrid`} width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#8a6c5c" strokeOpacity="0.16" strokeWidth="0.9" />
            </pattern>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-ccgrid)`} />
          <polygon points="274,0 400,0 400,220 244,220" fill="#141316" fillOpacity="0.92" />
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <rect x="278" y="44" width="104" height="98" rx="14" fill="#1f1b1a" fillOpacity="0.72" stroke="#d97757" strokeOpacity="0.45" strokeWidth="1.25" />
            <path d="M 302 76 L 326 93 L 302 110" stroke="#d97757" strokeOpacity="0.9" strokeWidth="2.4" />
            <line x1="334" y1="110" x2="360" y2="110" stroke="#f7f7f5" strokeOpacity="0.72" strokeWidth="2.4" />
          </g>
        </svg>
      );

    case 'fallback': {
      const seed = hashSeed(assistantId);
      const palette = ['#2f5bea', '#0d7a54', '#d97757', '#b87c00', '#4f46e5'] as const;
      const accent = palette[seed % palette.length];
      const cx = 318 + (seed % 26);
      const cy = 84 + ((seed >> 4) % 36);
      const rOuter = 96 + ((seed >> 8) % 28);
      const rInner = 54 + ((seed >> 12) % 20);
      return (
        <svg viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" className="size-full">
          <defs>
            <radialGradient id={`${uid}-fallback`} cx="82%" cy="46%" r="64%">
              <stop offset="0%" stopColor={accent} stopOpacity="0.3" />
              <stop offset="100%" stopColor={accent} stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="220" fill={`url(#${uid}-fallback)`} />
          <g fill="none">
            <circle cx={cx} cy={cy} r={rOuter} stroke={accent} strokeOpacity="0.32" strokeWidth="1.25" />
            <circle cx={cx} cy={cy} r={rInner} stroke="#666973" strokeOpacity="0.3" strokeWidth="1.2" />
            <line x1="216" y1={180 - (seed % 40)} x2="394" y2={24 + ((seed >> 3) % 32)} stroke={accent} strokeOpacity="0.28" strokeWidth="1.15" />
          </g>
        </svg>
      );
    }
  }
}

/**
 * Full-bleed code-crafted editorial card artwork matching LandingPage's warm stone & obsidian
 * studio aesthetic, complete with SVG paper grain (feTurbulence) and directional contrast scrim.
 */
export function AssistantCardVisual({ assistantId, name, className = '' }: AssistantCardVisualProps) {
  const uid = useId().replace(/:/g, '');
  const variant = resolveVisualVariant(assistantId, name);
  const surface = SURFACE_CLASSES[variant];
  const grainId = `${uid}-paper-grain`;
  const seedKey = `${assistantId}:${name ?? ''}`;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${surface} ${className}`}
    >
      {/* Subtle CSS layered studio vignette */}
      <div
        className="absolute inset-0 opacity-75 dark:opacity-65"
        style={{
          backgroundImage:
            'radial-gradient(circle at 86% 24%, rgba(255,255,255,0.45), transparent 56%), linear-gradient(135deg, rgba(18,19,22,0.02) 0%, rgba(18,19,22,0.06) 100%)',
        }}
      />

      {/* Distinct per-assistant studio geometry */}
      <div className="absolute inset-0">{renderArtwork(variant, uid, seedKey)}</div>

      {/* Subtle tactile paper grain via SVG feTurbulence */}
      <svg className="absolute inset-0 size-full opacity-[0.045] mix-blend-multiply dark:opacity-[0.06] dark:mix-blend-screen">
        <filter id={grainId}>
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#${grainId})`} />
      </svg>

      {/* Directional Contrast Scrim — ensures WCAG AA (>= 4.5:1) legibility in both light and dark modes */}
      <div
        className="absolute inset-0 bg-gradient-to-r from-card/96 via-card/90 via-62% to-card/30 dark:from-card/95 dark:via-card/88 dark:via-60% dark:to-card/35"
      />
      <div
        className="absolute inset-0 bg-gradient-to-t from-card/75 via-transparent to-transparent dark:from-card/80 dark:via-transparent dark:to-transparent"
      />
    </div>
  );
}
