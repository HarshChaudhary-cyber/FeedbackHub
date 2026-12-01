export type DatePresetKey = '7d' | '30d' | '90d' | '365d' | 'custom';

export const MAX_ANALYTICS_RANGE_DAYS = 365;

export function toUtcDateInputString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function getPresetDateRange(preset: Exclude<DatePresetKey, 'custom'>): {
  startDate: string;
  endDate: string;
} {
  const now = new Date();
  const endDate = toUtcDateInputString(now);
  const daysBackMap: Record<Exclude<DatePresetKey, 'custom'>, number> = {
    '7d': 6,
    '30d': 29,
    '90d': 89,
    '365d': 364,
  };
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysBackMap[preset]
    )
  );
  return {
    startDate: toUtcDateInputString(start),
    endDate,
  };
}

export function validateDateRangeBounds(
  startDate: string,
  endDate: string
): string | null {
  if (!startDate && !endDate) return null;
  if ((startDate && !endDate) || (!startDate && endDate)) {
    return null;
  }

  const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
  const endMs = Date.parse(`${endDate}T23:59:59.999Z`);
  if (isNaN(startMs) || isNaN(endMs)) {
    return 'Please select valid calendar dates.';
  }
  if (startMs > endMs) {
    return 'Start date must be before or equal to end date.';
  }

  const diffDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  if (diffDays > MAX_ANALYTICS_RANGE_DAYS) {
    return `Date range cannot exceed ${MAX_ANALYTICS_RANGE_DAYS} days.`;
  }

  return null;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
