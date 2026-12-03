import { useState } from 'react';
import { motion } from 'framer-motion';
import { Globe, KeyRound, ShieldCheck, Zap } from 'lucide-react';
import type { Locale } from '../i18n';

interface RailBlueprintProps {
  locale: Locale;
}

interface BlueprintNode {
  id: 'assistant' | 'mandate' | 'hsp' | 'ccip';
  index: string;
  labelEn: string;
  labelKo: string;
  tagEn: string;
  tagKo: string;
  descEn: string;
  descKo: string;
  cx: number;
  cy: number;
}

const NODES: BlueprintNode[] = [
  {
    id: 'assistant',
    index: '1',
    labelEn: 'Your Assistant',
    labelKo: 'AI 비서 연결',
    tagEn: 'MCP · Plugin',
    tagKo: 'MCP · 플러그인',
    descEn: 'Commercial assistants request a scoped pass in the background without ever seeing a private key',
    descKo: '상용 AI 비서가 백그라운드에서 일회성 패스만 요청하며 지갑 키는 절대 보지 못합니다',
    cx: 84,
    cy: 112,
  },
  {
    id: 'mandate',
    index: '2',
    labelEn: 'One-Time Pass',
    labelKo: '1회용 결제 위임장',
    tagEn: 'Payment Mandate',
    tagKo: 'Payment Mandate',
    descEn: 'Approve one budget ceiling and merchant scope so overspend stops before any signature is produced',
    descKo: '예산 상한과 허용 상점을 한 번만 승인하면 한도를 넘는 결제는 서명 전에 원천 차단됩니다',
    cx: 222,
    cy: 72,
  },
  {
    id: 'hsp',
    index: '3',
    labelEn: 'Silent Checkout',
    labelKo: 'HSP 자동 정산',
    tagEn: 'HSP API · Gateway',
    tagKo: 'HSP API · Gateway',
    descEn: 'Live quotes are verified and settled gaslessly through HashKey Settlement Protocol inside your budget',
    descKo: '실시간 견적 검증부터 가스리스 스테이블코인 정산까지 한도 안에서 조용히 완료됩니다',
    cx: 360,
    cy: 112,
  },
  {
    id: 'ccip',
    index: '4',
    labelEn: 'Global Freeze',
    labelKo: '원터치 즉시 철회',
    tagEn: 'HashKey × CCIP',
    tagKo: 'HashKey × CCIP',
    descEn: 'One tap on HashKey Chain mirrors revocation across Sepolia and Base instantly via Chainlink CCIP',
    descKo: 'HashKey Chain에서 한 번만 종료하면 Chainlink CCIP로 Sepolia와 Base 권한이 즉시 잠깁니다',
    cx: 496,
    cy: 72,
  },
];

/**
 * Broomwagon-inspired interactive Cobalt Blueprint diagram showing Mapae's invisible
 * 4-layer payment protection rail at a glance — zero code blocks, purely visual.
 */
export function RailBlueprint({ locale }: RailBlueprintProps) {
  const [selectedId, setSelectedId] = useState<BlueprintNode['id']>('mandate');
  const active = NODES.find((n) => n.id === selectedId) ?? NODES[1];
  const isKo = locale === 'ko';

  return (
    <div className="relative flex h-full min-h-[420px] flex-col justify-between overflow-hidden bg-[#1636a8] p-6 text-white sm:p-8">
      {/* Subtle architectural blueprint grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.45) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      />

      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-[13px] font-medium text-white/75">
            {isKo ? '자동 보호 결제망 구조' : 'Invisible protection rail'}
          </span>
          <h3 className="mt-1.5 text-[24px] font-semibold leading-[1.18] sm:text-[28px]">
            {isKo ? '복잡한 처리는 뒤에서, 한눈에 보는 안전망' : 'Complex rails hidden, safety crystal clear'}
          </h3>
        </div>
        <span className="inline-flex items-center rounded-full bg-white/12 px-3 py-1.5 text-[13px] font-medium text-white/95 backdrop-blur-md">
          <span className="tnum">{active.index} / 4</span>
        </span>
      </div>

      {/* Crisp Interactive Vector Rail Diagram */}
      <div className="relative z-10 my-5 w-full">
        <svg
          viewBox="0 0 580 190"
          className="h-auto w-full overflow-visible"
          role="img"
          aria-label={isKo ? '마패 4단계 결제 안전망 도식' : 'Mapae four-stage visual payment architecture'}
        >
          {/* Connecting curved architectural conduits */}
          <path
            d="M 84 112 C 138 112, 168 72, 222 72 C 276 72, 306 112, 360 112 C 414 112, 444 72, 496 72"
            fill="none"
            stroke="rgba(255,255,255,0.24)"
            strokeWidth="2"
          />
          <motion.path
            d="M 84 112 C 138 112, 168 72, 222 72 C 276 72, 306 112, 360 112 C 414 112, 444 72, 496 72"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.5"
            strokeDasharray="10 10"
            initial={{ strokeDashoffset: 40 }}
            animate={{ strokeDashoffset: 0 }}
            transition={{ repeat: Infinity, duration: 2.2, ease: 'linear' }}
          />

          {/* Spotlight reticle ring smoothly gliding to active node */}
          <motion.g
            animate={{ x: active.cx, y: active.cy }}
            transition={{ type: 'spring', stiffness: 220, damping: 26 }}
          >
            <circle
              r="30"
              fill="rgba(255,255,255,0.12)"
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          </motion.g>

          {NODES.map((node) => {
            const isSelected = node.id === active.id;
            return (
              <g
                key={node.id}
                onClick={() => setSelectedId(node.id)}
                onMouseEnter={() => setSelectedId(node.id)}
                className="cursor-pointer"
              >
                <circle
                  cx={node.cx}
                  cy={node.cy}
                  r={isSelected ? 21 : 18}
                  fill={isSelected ? '#ffffff' : '#0f2885'}
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth={isSelected ? 2.5 : 1.5}
                />
                <text
                  x={node.cx}
                  y={node.cy + 4}
                  textAnchor="middle"
                  fill={isSelected ? '#1636a8' : '#ffffff'}
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="var(--font-mono)"
                >
                  {node.index}
                </text>
                <text
                  x={node.cx}
                  y={node.cy + 52}
                  textAnchor="middle"
                  fill={isSelected ? '#ffffff' : 'rgba(255,255,255,0.75)'}
                  fontSize="12"
                  fontWeight={isSelected ? '600' : '500'}
                >
                  {isKo ? node.labelKo : node.labelEn}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Active Node Tactile Readout Bar (smooth crossfade, zero overflow) */}
      <div className="relative z-10 rounded-[16px] bg-white/[0.11] p-4 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[15px] font-semibold">
            {active.id === 'assistant' && <KeyRound size={16} strokeWidth={1.8} />}
            {active.id === 'mandate' && <ShieldCheck size={16} strokeWidth={1.8} />}
            {active.id === 'hsp' && <Zap size={16} strokeWidth={1.8} />}
            {active.id === 'ccip' && <Globe size={16} strokeWidth={1.8} />}
            <span>{isKo ? active.labelKo : active.labelEn}</span>
          </div>
          <span className="rounded-md bg-white/15 px-2.5 py-0.5 font-mono text-[12px] text-white/95">
            {isKo ? active.tagKo : active.tagEn}
          </span>
        </div>
        <p className="mt-2 text-[14px] leading-[1.55] text-white/88">
          {isKo ? active.descKo : active.descEn}
        </p>

        {/* Segmented selector tabs */}
        <div className="mt-3.5 grid grid-cols-4 gap-1.5">
          {NODES.map((node) => {
            const on = node.id === active.id;
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => setSelectedId(node.id)}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  on ? 'bg-white' : 'bg-white/25 hover:bg-white/45'
                }`}
                aria-label={isKo ? node.labelKo : node.labelEn}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
