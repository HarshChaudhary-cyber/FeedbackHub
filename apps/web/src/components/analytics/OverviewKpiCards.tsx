import React from 'react';
import {
  Activity,
  ClipboardCheck,
  MessageSquareText,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { AnalyticsOverviewResponse } from '@feedbackhub/types';
import { Badge, Card, CardContent, Skeleton } from '@feedbackhub/ui';

export interface OverviewKpiCardsProps {
  overview: AnalyticsOverviewResponse | null;
  isLoading: boolean;
}

function DeltaPill({
  value,
  suffix = '%',
  neutralLabel = 'No prior data',
}: {
  value: number | null;
  suffix?: string;
  neutralLabel?: string;
}) {
  if (value === null || value === undefined) {
    return (
      <span className="inline-flex items-center text-xs font-medium text-content-muted">
        {neutralLabel}
      </span>
    );
  }
  const positive = value >= 0;
  const Icon = positive ? TrendingUp : TrendingDown;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
        positive
          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          : 'bg-red-50 text-red-700 border border-red-200'
      }`}
    >
      <Icon className="w-3 h-3" aria-hidden="true" />
      <span>
        {positive ? '+' : ''}
        {value}
        {suffix} vs prior period
      </span>
    </span>
  );
}

export function OverviewKpiCards({ overview, isLoading }: OverviewKpiCardsProps) {
  if (isLoading && !overview) {
    return (
      <div
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
        aria-label="Loading analytics overview"
      >
        {[0, 1, 2, 3].map((idx) => (
          <Card key={idx} variant="small">
            <CardContent className="p-5 space-y-3">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-4 w-36" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const filteredResponses = overview?.filteredResponses ?? 0;
  const totalResponses = overview?.totalResponses ?? 0;
  const publishedFormsCount = overview?.publishedFormsCount ?? 0;
  const ratingScales = overview?.ratingScales ?? [];
  const isMultiScale =
    overview?.averageRating === null && ratingScales.length > 1;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {/* 1. Responses in Window */}
      <Card variant="small" className="hover:shadow-soft-md">
        <CardContent className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
              Responses in Period
            </span>
            <span className="h-8 w-8 rounded-xl bg-purple-50 text-brand-primary flex items-center justify-center">
              <MessageSquareText className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div className="text-3xl font-bold tracking-tight text-content-main">
            {filteredResponses.toLocaleString()}
          </div>
          <div>
            <DeltaPill
              value={overview?.previousPeriod?.responseChangePercentage ?? null}
              neutralLabel={
                overview?.previousPeriod?.responseCount === 0 && filteredResponses > 0
                  ? 'Up from 0 prior responses'
                  : 'No prior period comparison'
              }
            />
          </div>
        </CardContent>
      </Card>

      {/* 2. Average Rating (Scale-Isolated) */}
      <Card variant="small" className="hover:shadow-soft-md">
        <CardContent className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
              Average Rating
            </span>
            <span className="h-8 w-8 rounded-xl bg-pink-50 text-brand-secondary flex items-center justify-center">
              <Star className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>

          {overview?.averageRating !== null && overview?.averageRating !== undefined ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-content-main">
                  {overview.averageRating.toFixed(2)}
                </span>
                {overview.ratingScale && (
                  <span className="text-sm font-medium text-content-secondary">
                    / {overview.ratingScale.maxRating}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <DeltaPill
                  value={overview.previousPeriod?.ratingChange ?? null}
                  suffix=""
                  neutralLabel={`${overview.ratingResponsesCount} rated`}
                />
              </div>
            </>
          ) : isMultiScale ? (
            <>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold text-content-main">
                  Multi-scale
                </span>
                <Badge variant="primary" size="sm">
                  {ratingScales.length} scales
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ratingScales.slice(0, 3).map((scale) => (
                  <Badge
                    key={`${scale.minRating}-${scale.maxRating}`}
                    variant="outline"
                    size="sm"
                  >
                    {scale.minRating}–{scale.maxRating}: {scale.averageRating.toFixed(1)} ({scale.count})
                  </Badge>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="text-3xl font-bold tracking-tight text-content-muted">
                —
              </div>
              <span className="inline-block text-xs text-content-secondary">
                No verified ratings in this range
              </span>
            </>
          )}
        </CardContent>
      </Card>

      {/* 3. All-Time Total Responses */}
      <Card variant="small" className="hover:shadow-soft-md">
        <CardContent className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
              Total Responses
            </span>
            <span className="h-8 w-8 rounded-xl bg-sky-50 text-brand-sky flex items-center justify-center">
              <Activity className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div className="text-3xl font-bold tracking-tight text-content-main">
            {totalResponses.toLocaleString()}
          </div>
          <span className="inline-block text-xs text-content-secondary">
            Across selected scope (all-time)
          </span>
        </CardContent>
      </Card>

      {/* 4. Published Forms */}
      <Card variant="small" className="hover:shadow-soft-md">
        <CardContent className="p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
              Published Forms
            </span>
            <span className="h-8 w-8 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
              <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div className="text-3xl font-bold tracking-tight text-content-main">
            {publishedFormsCount.toLocaleString()}
          </div>
          <span className="inline-block text-xs text-content-secondary">
            Active live collection forms
          </span>
        </CardContent>
      </Card>
    </div>
  );
}
