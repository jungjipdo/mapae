import type { ReactNode } from 'react';
import type { DailySpendPoint, HeatmapRow, MandateLifecycleStatus, PaymentOutcome } from '../domain/types';

export interface KpiTileItem {
  id: string;
  label: string;
  value: string;
  exactTooltip: string;
  cur: number;
  prev: number;
  invert?: boolean;
  money?: boolean;
  vsLabel?: string;
  sparkline: number[];
}

export interface KpiStripProps {
  tiles: KpiTileItem[];
  selectedId: string;
  onSelect: (id: string) => void;
}

export interface PastelBarChartProps {
  label: string;
  headlineValue: string;
  unit: 'usd' | 'count';
  money?: boolean;
  data: DailySpendPoint[];
  metricKey: 'settledUsd' | 'calls' | 'blocked';
  prevMetricKey?: 'prevSettledUsd';
  onBarClick?: (point: DailySpendPoint) => void;
}

export interface TargetTickTileProps {
  label: string;
  periodLabel: string;
  currentUsd: number;
  targetUsd: number;
  footerLeft: string;
}

export interface RankedShareRow {
  id: string;
  name: string;
  value: number;
  valueFormatted: string;
  sharePct: number;
  icon?: ReactNode;
}

export interface RankedShareListProps {
  title: string;
  metricHeader: string;
  rows: RankedShareRow[];
  money?: boolean;
  activeId?: string | null;
  onSelect?: (id: string) => void;
}

export interface UtilizationHeatmapProps {
  title: string;
  days: Array<{ short: string; day: string; iso: string }>;
  rows: HeatmapRow[];
  onCellClick?: (assistant: string, day: string) => void;
}

export type StatusChipIcon =
  | 'settled'
  | 'auto'
  | 'held'
  | 'blocked'
  | 'revoked'
  | 'active'
  | 'pending'
  | 'closed'
  | 'connected'
  | 'ready'
  | 'live'
  | 'sandbox';

export interface StatusChipProps {
  label: string;
  tone: 'neutral' | 'accent' | 'money' | 'warn' | 'danger';
  dot?: boolean;
  icon?: StatusChipIcon;
}

export interface SparklineProps {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
}

export function outcomeTone(outcome: PaymentOutcome): StatusChipProps['tone'] {
  switch (outcome) {
    case 'settled':
    case 'auto_settled':
      return 'money';
    case 'held_drift':
      return 'warn';
    case 'blocked_cap':
    case 'blocked_revoked':
    case 'blocked_policy':
      return 'danger';
  }
}

export function outcomeLabel(outcome: PaymentOutcome): string {
  switch (outcome) {
    case 'settled':
      return 'Settled';
    case 'auto_settled':
      return 'Auto-settled';
    case 'held_drift':
      return 'Held · Drift';
    case 'blocked_cap':
      return 'Blocked · Cap';
    case 'blocked_revoked':
      return 'Blocked · Revoked';
    case 'blocked_policy':
      return 'Blocked · Policy';
  }
}

export function outcomeIcon(outcome: PaymentOutcome): StatusChipIcon {
  switch (outcome) {
    case 'settled':
      return 'settled';
    case 'auto_settled':
      return 'auto';
    case 'held_drift':
      return 'held';
    case 'blocked_cap':
    case 'blocked_policy':
      return 'blocked';
    case 'blocked_revoked':
      return 'revoked';
  }
}

export function mandateStatusTone(status: MandateLifecycleStatus): StatusChipProps['tone'] {
  switch (status) {
    case 'active':
      return 'money';
    case 'pending':
      return 'warn';
    case 'revoked':
      return 'danger';
    case 'closed':
    case 'expired':
      return 'neutral';
  }
}

export function mandateStatusIcon(status: MandateLifecycleStatus): StatusChipIcon {
  switch (status) {
    case 'active':
      return 'active';
    case 'pending':
      return 'pending';
    case 'revoked':
      return 'revoked';
    case 'closed':
    case 'expired':
      return 'closed';
  }
}
