import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ActivityRecord, MandateItem } from '../domain/types';
import { en, formatCompactUsd, formatShare, formatUsd, type LocaleDict } from './en';
import { ko } from './ko';

export type Locale = 'en' | 'ko';

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: LocaleDict;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: en,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = window.localStorage.getItem('mapae-locale');
    return saved === 'ko' ? 'ko' : 'en';
  });

  const t = locale === 'ko' ? ko : en;

  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem('mapae-locale', locale);
  }, [locale]);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
  };

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function LocaleToggle({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale } = useI18n();
  return (
    <div
      role="group"
      aria-label={locale === 'ko' ? '언어 선택' : 'Language'}
      className="inline-flex shrink-0 items-center rounded-[10px] border border-line bg-soft p-0.5"
    >
      {(['en', 'ko'] as const).map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => setLocale(code)}
            className={`rounded-[8px] font-medium uppercase transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              compact ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-3 text-[13px]'
            } ${active ? 'bg-card text-ink shadow-card' : 'text-muted hover:text-ink'}`}
          >
            {code.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}

const KO_OUTCOME: Record<ActivityRecord['outcome'], string> = {
  settled: '정산 완료',
  auto_settled: '자동 정산',
  held_drift: '보류 · 변동',
  blocked_cap: '차단 · 한도',
  blocked_revoked: '차단 · 철회',
  blocked_policy: '차단 · 정책',
};

const EN_OUTCOME: Record<ActivityRecord['outcome'], string> = {
  settled: 'Settled',
  auto_settled: 'Auto-settled',
  held_drift: 'Held · Drift',
  blocked_cap: 'Blocked · Cap',
  blocked_revoked: 'Blocked · Revoked',
  blocked_policy: 'Blocked · Policy',
};

export function localizeOutcome(outcome: ActivityRecord['outcome'], locale: Locale): string {
  return locale === 'ko' ? KO_OUTCOME[outcome] : EN_OUTCOME[outcome];
}

export function localizeMandateStatus(status: MandateItem['status'], locale: Locale): string {
  if (locale === 'en') return status.charAt(0).toUpperCase() + status.slice(1);
  if (status === 'active') return '활성';
  if (status === 'pending') return '승인 대기';
  if (status === 'revoked') return '철회됨';
  return '종료됨';
}

const KO_CATEGORIES: Record<string, string> = {
  'Data API': '데이터 API',
  Commerce: '커머스',
  Cloud: '클라우드',
  Subscriptions: '구독',
};

export function localizeCategory(category: string, locale: Locale): string {
  return locale === 'ko' ? (KO_CATEGORIES[category] ?? category) : category;
}

const KO_DAY_SHORT: Record<string, string> = {
  Th: '목',
  Fr: '금',
  Sa: '토',
  Su: '일',
  Mo: '월',
  Tu: '화',
  We: '수',
};

export function localizeDayShort(short: string, locale: Locale): string {
  return locale === 'ko' ? (KO_DAY_SHORT[short] ?? short) : short;
}

export function localizeRelativeTime(value: string, locale: Locale): string {
  if (locale === 'en') return value;
  if (value === 'Updated just now') return '방금 업데이트';
  if (value === 'Just now') return '방금';
  if (value === 'Yesterday') return '어제';
  if (value === 'Not called') return '호출 없음';
  const min = value.match(/^(\d+)m ago$/);
  if (min) return `${min[1]}분 전`;
  const hr = value.match(/^(\d+)h ago$/);
  if (hr) return `${hr[1]}시간 전`;
  const day = value.match(/^(\d+)d ago$/);
  if (day) return `${day[1]}일 전`;
  return value;
}

const KO_COPY_MAP: Record<string, string> = {
  // Missions
  'Quiet humidifier procurement': '저소음 가습기 구매',
  'Delegated review lookups': '리뷰 데이터 위임 조회',
  'RPC & indexer metered credits': 'RPC · 인덱서 종량 크레딧',
  'CI GPU runners & audit feeds': 'CI GPU 러너 및 감사 피드',
  'Supplier quote outreach': '공급사 견적 수집',
  'Merchant quote review': '머천트 견적 검토',
  'Studio workspace upgrade': '스튜디오 워크스페이스 업그레이드',
  'Extended GPU Cluster Burst': '확장 GPU 클러스터 버스트',
  'Studio Monitor Arm Pro': '스튜디오 모니터 암 프로',
  // Landing prompts
  'Find the quietest humidifier under $110 and complete checkout':
    '$110 이하에서 가장 조용한 가습기를 찾아 결제까지 마쳐줘',
  'Provision archive compute credits and query plans under $240':
    '$240 한도 내에서 아카이브 컴퓨트 크레딧과 쿼리 플랜을 구성해줘',
  'Collect verified regional supplier quotes under $90, then close access':
    '$90 한도로 검증된 지역 공급사 견적을 수집하고 끝나면 권한을 닫아줘',
  // Items
  'Replacement Filter 2-Pack': '교체용 필터 2팩',
  'HomeCraft Low-Noise Humidifier 4.2L': 'HomeCraft 저소음 가습기 4.2L',
  '3 metered lookups (reviews, dB bench, filter TCO)': '종량 API 조회 3건 (리뷰·소음·필터 유지비)',
  'Dedicated Trace Add-on (Burst)': '전용 트레이스 애드온 (버스트)',
  'Dedicated Trace Cluster': '전용 트레이스 클러스터',
  'Mainnet Archive Compute Pack': '메인넷 아카이브 컴퓨트 팩',
  'Monthly Query Plan (Standing)': '월간 쿼리 플랜 (정기 위임)',
  'Batch Supplier Quote Call': '공급사 견적 일괄 조회',
  '4 metered trace queries': '종량 트레이스 쿼리 4건',
  'Acoustic Desk Mat & Cable Tray': '흡음 데스크 매트 · 케이블 트레이',
  'A100 Static Verification Run (2h)': 'A100 정적 검증 실행 (2시간)',
  'Sepolia Fork Replay Credits': 'Sepolia 포크 리플레이 크레딧',
  '6 metered AST invariant scans': '종량 AST 불변성 스캔 6건',
  'Verified Supplier Quote Pack': '검증 공급사 견적 팩',
  '4 regional price index checks': '지역별 단가 지수 조회 4건',
  'HEPA Air Quality Monitor Pro': 'HEPA 공기질 모니터 프로',
  'Extra Regional Feed Expansion': '추가 지역 피드 확장',
  'Index Backfill Compute Unit': '인덱스 백필 컴퓨트 유닛',
  'USB-C Studio Dock': 'USB-C 스튜디오 독',
  'Fuzzing Runner Burst (3h)': '퍼징 러너 버스트 (3시간)',
  'Standing Schema Sync Plan': '정기 스키마 동기화 플랜',
  '14 metered product telemetry queries': '종량 제품 텔레메트리 조회 14건',
  'Ergonomic Desk Lamp Pro': '인체공학 데스크 램프 프로',
  'Testnet Trace Node Bundle': '테스트넷 트레이스 노드 번들',
  // Reasons
  'ExceedsMapaeCap · $7.83 remaining': '한도 초과 차단 · 잔여 $7.83',
  'ExceedsMapaeCap · $16.80 remaining': '한도 초과 차단 · 잔여 $16.80',
  'Settled via HSP (Sandbox simulation)': 'HSP 정산 (샌드박스 시뮬레이션)',
  'Sandbox simulation (off-chain)': '샌드박스 시뮬레이션 (오프체인)',
  'Auto-settled within delegated cap': '위임 한도 내 자동 정산',
  'Auto-settled within cap': '한도 내 자동 정산',
  'Price drift +14.6% (>5% threshold)': '가격 변동 +14.6% (허용치 5% 초과)',
  'Recurring mandate settled': '정기 위임 정산 완료',
  'Mandate revoked · CCIP simulated (Sandbox)': '위임 철회됨 · CCIP 시뮬레이션 (샌드박스)',
  'Owner approved drift · Settled via HSP': '소유자 가격 변동 승인 · HSP 정산 완료',
  'Owner approved drift · Settled via HSP (Sandbox simulation)': '소유자 가격 변동 승인 · HSP 정산 (샌드박스 시뮬레이션)',
  // Scenario chip labels
  'Humidifier · $108': '가습기 구매 · $108',
  'Archive RPC · $240': '아카이브 RPC · $240',
  'Supplier Quotes · $90': '공급사 견적 · $90',
};

const KRW_PER_USDC = 1388.888888888889;

function krwNumToUsdLabel(krwRaw: string): string {
  const num = Number(krwRaw.replace(/,/g, ''));
  if (!Number.isFinite(num)) return `$0.00`;
  return formatUsd(num / KRW_PER_USDC);
}

export function localizeDynamicText(text: string, locale: Locale): string {
  // Normalize engine KRW cap/drift/scope reasons into clean USD strings for BOTH en & ko
  const capKrwMatch = /ExceedsMapaeCap\s*·\s*remaining\s*₩([\d,]+)\s*<\s*₩([\d,]+)/i.exec(text);
  if (capKrwMatch) {
    const remUsd = krwNumToUsdLabel(capKrwMatch[1]);
    const reqUsd = krwNumToUsdLabel(capKrwMatch[2]);
    return locale === 'ko'
      ? `잔여 한도 초과로 서명 전 자동 차단 (잔여 ${remUsd} < 주문 ${reqUsd})`
      : `Blocked before signing — exceeds remaining cap (${remUsd} left < ${reqUsd} order)`;
  }
  const driftMatch = /PriceDriftHeld\s*·\s*([+-]?\d+(?:\.\d+)?)%\s*(?:above quote|drift|over quote)?(?:\s*\(limit\s*±?(\d+(?:\.\d+)?)%\))?/i.exec(text);
  if (driftMatch) {
    const pct = driftMatch[1];
    const limit = driftMatch[2];
    if (locale === 'ko') {
      return limit
        ? `견적 대비 ${pct}% 가격 변동(허용폭 ±${limit}% 초과)으로 소유자 승인 대기 중`
        : `견적 대비 ${pct}% 가격 변동으로 소유자 승인 대기 중`;
    }
    return limit
      ? `Price changed ${pct}% vs quote (exceeds ±${limit}% guard) — awaiting owner approval`
      : `Price changed ${pct}% vs quote — awaiting owner approval`;
  }
  if (/ScopeMismatch|CategoryNotAllowed/i.test(text)) {
    return locale === 'ko'
      ? '허용 카테고리 범위 외 상품이라 서명 전 자동 차단되었습니다'
      : 'Blocked before signing — merchant category outside pass scope';
  }
  if (/MerchantNotInScope/i.test(text)) {
    return locale === 'ko'
      ? '허용 상점 목록에 없는 머천트라 서명 전 자동 차단되었습니다'
      : 'Blocked before signing — merchant not in pass allowlist';
  }
  if (/InsufficientWalletBalance/i.test(text)) {
    return locale === 'ko'
      ? '연결된 Mapae 볼트 가용 잔액이 부족해 서명 전 차단되었습니다'
      : 'Blocked before signing — insufficient available Mapae Vault balance';
  }
  if (/MandateRevoked|MandateClosed/i.test(text)) {
    return locale === 'ko'
      ? '이미 잠금(철회)되었거나 종료된 결제 패스입니다'
      : 'Payment pass is already locked or closed';
  }
  if (/OrderAlreadyConsumed/i.test(text)) {
    return locale === 'ko'
      ? '이미 정산된 주문 번호(중복 결제 차단)'
      : 'Order already settled (replay blocked)';
  }

  if (locale === 'en') return text;
  if (KO_COPY_MAP[text]) return KO_COPY_MAP[text];
  if (text.endsWith(' (sandbox sample)')) {
    const base = text.slice(0, -' (sandbox sample)'.length);
    return `${KO_COPY_MAP[base] ?? base} (샌드박스 샘플)`;
  }
  return text;
}

export { en, ko, formatUsd, formatCompactUsd, formatShare, type LocaleDict };
