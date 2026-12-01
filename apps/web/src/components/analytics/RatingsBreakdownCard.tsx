import React from 'react';
import { Star } from 'lucide-react';
import type { AnalyticsRatingsResponse } from '@feedbackhub/types';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Progress,
  Skeleton,
} from '@feedbackhub/ui';

export interface RatingsBreakdownCardProps {
  ratings: AnalyticsRatingsResponse | null;
  isLoading: boolean;
}

export function RatingsBreakdownCard({
  ratings,
  isLoading,
}: RatingsBreakdownCardProps) {
  const scales = ratings?.scales ?? [];
  const byQuestion = ratings?.byQuestion ?? [];

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle>Rating Breakdown</CardTitle>
            <CardDescription>
              Score distributions grouped strictly by verified rating scale
            </CardDescription>
          </div>
          {ratings && ratings.totalRatings > 0 && (
            <Badge variant="secondary" size="sm">
              {ratings.totalRatings} total ratings
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {isLoading && !ratings ? (
          <div className="space-y-3">
            <Skeleton className="h-24 w-full" variant="card" />
            <Skeleton className="h-24 w-full" variant="card" />
          </div>
        ) : scales.length === 0 ? (
          <EmptyState
            variant="compact"
            size="sm"
            icon={<Star className="w-8 h-8 text-content-muted" />}
            title="No verified ratings yet"
            description="Submit responses containing rating, CSAT, NPS, or Likert questions to see score distributions."
          />
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {scales.map((scale) => (
                <div
                  key={`${scale.minRating}-${scale.maxRating}`}
                  className="rounded-2xl border border-border bg-surface-main p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
                        Scale {scale.minRating}–{scale.maxRating}
                      </div>
                      <div className="text-xl font-bold text-content-main mt-0.5">
                        {scale.averageRating.toFixed(2)}{' '}
                        <span className="text-xs font-normal text-content-secondary">
                          avg ({scale.count} answers)
                        </span>
                      </div>
                    </div>
                    <Badge variant="primary" size="sm">
                      {scale.minRating} to {scale.maxRating}
                    </Badge>
                  </div>

                  <div className="space-y-2">
                    {[...scale.distribution]
                      .sort((a, b) => b.rating - a.rating)
                      .map((row) => (
                        <div
                          key={row.rating}
                          className="grid grid-cols-[44px_1fr_76px] items-center gap-2 text-xs"
                        >
                          <span className="font-semibold text-content-main">
                            {row.rating}
                          </span>
                          <Progress
                            value={row.percentage}
                            max={100}
                            className="h-2"
                          />
                          <span className="text-right text-content-secondary tabular-nums">
                            {row.count} ({row.percentage.toFixed(0)}%)
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </div>

            {byQuestion.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-content-secondary">
                  By Question
                </h4>
                <div className="divide-y divide-border rounded-2xl border border-border bg-surface-card">
                  {byQuestion.slice(0, 6).map((q) => (
                    <div
                      key={q.questionId}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-content-main truncate">
                          {q.questionTitle}
                        </p>
                        <p className="text-xs text-content-secondary truncate">
                          {q.formTitle} · Scale {q.scale.minRating}–{q.scale.maxRating}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="primary" size="sm">
                          Avg {q.averageRating.toFixed(2)}
                        </Badge>
                        <span className="text-xs text-content-secondary">
                          {q.count} answers
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
