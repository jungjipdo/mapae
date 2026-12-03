import type { HorseGrade } from './types.js';

export const KRW_PER_USDC = 1388.8889;

export interface HorseTier {
  grade: HorseGrade;
  labelKo: string;
  labelEn: string;
  maxKrw: number;
  description: string;
}

export const HORSE_TIERS: readonly HorseTier[] = [
  { grade: 1, labelKo: '1필', labelEn: '1-Horse', maxKrw: 50_000, description: '소액 API·구독' },
  { grade: 2, labelKo: '2필', labelEn: '2-Horse', maxKrw: 150_000, description: '일상 쇼핑·예매' },
  { grade: 3, labelKo: '3필', labelEn: '3-Horse', maxKrw: 500_000, description: '가전·숙박·항공' },
  { grade: 4, labelKo: '4필', labelEn: '4-Horse', maxKrw: 1_000_000, description: '팀 경비·장비' },
  { grade: 5, labelKo: '5필', labelEn: '5-Horse', maxKrw: 3_000_000, description: '기업 구매 위임' },
] as const;

export function horseGradeForBudgetKrw(budgetKrw: number): HorseGrade {
  if (budgetKrw <= 50_000) return 1;
  if (budgetKrw <= 150_000) return 2;
  if (budgetKrw <= 500_000) return 3;
  if (budgetKrw <= 1_000_000) return 4;
  return 5;
}

export function krwToUsdcMicros(krw: number): string {
  const micros = Math.max(1000, Math.round((krw / KRW_PER_USDC) * 1_000_000));
  return String(micros);
}

export function formatUsdcFromMicros(micros: string): string {
  const n = Number(micros) / 1_000_000;
  return `${n.toFixed(n < 1 ? 4 : 2)} USDC`;
}
