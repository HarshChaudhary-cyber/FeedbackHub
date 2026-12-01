import React, { useMemo, useState } from 'react';
import { BarChart2 } from 'lucide-react';
import type { AnalyticsTrendsResponse, TrendInterval } from '@feedbackhub/types';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
} from '@feedbackhub/ui';

export interface TrendsChartCardProps {
  trends: AnalyticsTrendsResponse | null;
  interval: TrendInterval;
  onIntervalChange: (interval: TrendInterval) => void;
  isLoading: boolean;
}

const INTERVAL_OPTIONS: Array<{ value: TrendInterval; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

export function TrendsChartCard({
  trends,
  interval,
  onIntervalChange,
  isLoading,
}: TrendsChartCardProps) {
  const [selectedScaleKey, setSelectedScaleKey] = useState<string>('');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const availableScales = useMemo(() => trends?.ratingScales ?? [], [trends]);
  const activeScaleKey = useMemo(() => {
    if (availableScales.length === 0) return '';
    const exists = availableScales.some(
      (s) => `${s.minRating}-${s.maxRating}` === selectedScaleKey
    );
    if (exists) return selectedScaleKey;
    return `${availableScales[0].minRating}-${availableScales[0].maxRating}`;
  }, [availableScales, selectedScaleKey]);

  const buckets = trends?.buckets ?? [];
  const maxCount = useMemo(
    () => Math.max(1, ...buckets.map((b) => b.count)),
    [buckets]
  );

  const svgWidth = 720;
  const svgHeight = 220;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 34;
  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;

  const activeScaleObj = availableScales.find(
    (s) => `${s.minRating}-${s.maxRating}` === activeScaleKey
  );

  const activeIdx =
    hoveredIdx !== null && hoveredIdx < buckets.length
      ? hoveredIdx
      : buckets.length > 0
        ? buckets.length - 1
        : null;
  const activeBucket = activeIdx !== null ? buckets[activeIdx] : null;
  const activeScaleBucket = activeBucket?.ratingScales?.find(
    (rs) => `${rs.minRating}-${rs.maxRating}` === activeScaleKey
  );

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3">
        <div>
          <CardTitle>Submission Trends</CardTitle>
          <CardDescription>
            Time-series response volume with isolated rating-scale averages
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableScales.length > 0 && (
            <select
              aria-label="Trend rating scale"
              value={activeScaleKey}
              onChange={(e) => setSelectedScaleKey(e.target.value)}
              className="rounded-xl border border-border bg-surface-main px-2.5 py-1.5 text-xs font-medium text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              {availableScales.map((s) => {
                const key = `${s.minRating}-${s.maxRating}`;
                return (
                  <option key={key} value={key}>
                    Scale {s.minRating}–{s.maxRating}
                  </option>
                );
              })}
            </select>
          )}

          <div
            role="group"
            aria-label="Trend grouping interval"
            className="inline-flex items-center rounded-xl bg-surface-main p-1 border border-border"
          >
            {INTERVAL_OPTIONS.map((opt) => {
              const active = opt.value === interval;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onIntervalChange(opt.value)}
                  className={`rounded-[9px] px-3 py-1 text-xs font-semibold transition-smooth cursor-pointer ${
                    active
                      ? 'bg-surface-card text-brand-primary shadow-soft-sm'
                      : 'text-content-secondary hover:text-content-main'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-2 space-y-4">
        {isLoading && !trends ? (
          <div className="space-y-3 py-4">
            <Skeleton className="h-[220px] w-full" variant="card" />
          </div>
        ) : buckets.length === 0 || (trends?.totalResponses ?? 0) === 0 ? (
          <EmptyState
            variant="compact"
            size="sm"
            icon={<BarChart2 className="w-8 h-8 text-content-muted" />}
            title="No submission activity in this window"
            description="Adjust the date range or select a different form to view response trends."
          />
        ) : (
          <>
            {/* Active bucket callout strip */}
            {activeBucket && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-main border border-border px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-content-main">
                  <span>Bucket: {activeBucket.date}</span>
                  <Badge variant="primary" size="sm">
                    {activeBucket.count} responses
                  </Badge>
                </div>
                {activeScaleObj && (
                  <div className="text-content-secondary">
                    {activeScaleBucket && activeScaleBucket.averageRating !== null ? (
                      <span>
                        Avg rating ({activeScaleObj.minRating}–{activeScaleObj.maxRating}):{' '}
                        <strong className="text-content-main">
                          {activeScaleBucket.averageRating.toFixed(2)}
                        </strong>{' '}
                        ({activeScaleBucket.count} rated)
                      </span>
                    ) : (
                      <span>
                        No {activeScaleObj.minRating}–{activeScaleObj.maxRating} ratings in bucket
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Responsive SVG Bar + Optional Rating Line Chart */}
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-auto min-w-[460px] select-none"
                role="img"
                aria-label={`Submission volume trends by ${interval}`}
              >
                <defs>
                  <linearGradient id="fhBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#EC4899" stopOpacity="0.65" />
                  </linearGradient>
                </defs>

                {/* Horizontal Grid Lines */}
                {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                  const y = padTop + chartH * (1 - ratio);
                  const val = Math.round(maxCount * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={svgWidth - padRight}
                        y2={y}
                        stroke="#E2E8F0"
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padLeft - 6}
                        y={y + 4}
                        textAnchor="end"
                        fontSize="10"
                        fill="#64748B"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}

                {/* Bars */}
                {buckets.map((bucket, idx) => {
                  const stepW = chartW / Math.max(buckets.length, 1);
                  const barW = Math.max(4, Math.min(28, stepW * 0.64));
                  const x = padLeft + idx * stepW + (stepW - barW) / 2;
                  const barH = (bucket.count / maxCount) * chartH;
                  const y = padTop + chartH - barH;
                  const isHighlighted = activeIdx === idx;
                  const showLabel =
                    buckets.length <= 10 ||
                    idx === 0 ||
                    idx === buckets.length - 1 ||
                    idx % Math.ceil(buckets.length / 7) === 0;

                  return (
                    <g
                      key={bucket.date}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onFocus={() => setHoveredIdx(idx)}
                      tabIndex={0}
                      className="cursor-pointer focus:outline-none"
                    >
                      <rect
                        x={padLeft + idx * stepW}
                        y={padTop}
                        width={stepW}
                        height={chartH}
                        fill="transparent"
                      />
                      <rect
                        x={x}
                        y={barH > 0 ? y : padTop + chartH - 2}
                        width={barW}
                        height={barH > 0 ? barH : 2}
                        rx={Math.min(4, barW / 2)}
                        fill={
                          bucket.count > 0
                            ? 'url(#fhBarGrad)'
                            : '#CBD5E1'
                        }
                        opacity={isHighlighted ? 1 : 0.78}
                      />
                      {showLabel && (
                        <text
                          x={x + barW / 2}
                          y={svgHeight - 10}
                          textAnchor="middle"
                          fontSize="10"
                          fill="#64748B"
                        >
                          {bucket.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
