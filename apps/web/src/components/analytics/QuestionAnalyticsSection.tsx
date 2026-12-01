import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  FileSearch,
  History,
  MessageSquare,
} from 'lucide-react';
import type {
  AnalyticsQuestionsResponse,
  FeedbackFormSummary,
  QuestionAnalyticsItem,
  QuestionVersionAnalytics,
} from '@feedbackhub/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Progress,
  Skeleton,
} from '@feedbackhub/ui';

export interface QuestionAnalyticsSectionProps {
  selectedFormId: string;
  forms: FeedbackFormSummary[];
  onSelectForm: (formId: string) => void;
  questionAnalytics: AnalyticsQuestionsResponse | null;
  isLoading: boolean;
}

function formatQuestionTypeLabel(type: string): string {
  return type.replace(/_/g, ' ');
}

function QuestionMetricsRenderer({
  question,
  formId,
}: {
  question: Pick<
    QuestionAnalyticsItem,
    | 'questionType'
    | 'ratingMetrics'
    | 'ratingScales'
    | 'choiceMetrics'
    | 'yesNoMetrics'
    | 'textMetrics'
  >;
  formId: string;
}) {
  const scales = question.ratingScales ?? [];

  if (scales.length > 0) {
    return (
      <div className="space-y-3">
        {scales.map((scale) => (
          <div
            key={`${scale.minRating}-${scale.maxRating}`}
            className="rounded-xl bg-surface-main border border-border p-3 space-y-2"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-content-main">
                Scale {scale.minRating}–{scale.maxRating}
              </span>
              <span className="text-content-secondary">
                Avg <strong className="text-content-main">{scale.averageRating.toFixed(2)}</strong> ({scale.count} answers)
              </span>
            </div>
            <div className="space-y-1.5">
              {[...scale.distribution]
                .sort((a, b) => b.rating - a.rating)
                .map((d) => (
                  <div
                    key={d.rating}
                    className="grid grid-cols-[36px_1fr_72px] items-center gap-2 text-xs"
                  >
                    <span className="font-medium text-content-main">{d.rating}</span>
                    <Progress value={d.percentage} max={100} className="h-2" />
                    <span className="text-right text-content-secondary tabular-nums">
                      {d.count} ({d.percentage.toFixed(0)}%)
                    </span>
                  </div>
                ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (question.ratingMetrics) {
    const rm = question.ratingMetrics;
    return (
      <div className="rounded-xl bg-surface-main border border-border p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-content-main">
            Scale {rm.scale.minRating}–{rm.scale.maxRating}
          </span>
          <span className="text-content-secondary">
            Average <strong className="text-content-main">{rm.averageRating.toFixed(2)}</strong>
          </span>
        </div>
        <div className="space-y-1.5">
          {[...rm.distribution]
            .sort((a, b) => b.rating - a.rating)
            .map((d) => (
              <div
                key={d.rating}
                className="grid grid-cols-[36px_1fr_72px] items-center gap-2 text-xs"
              >
                <span className="font-medium text-content-main">{d.rating}</span>
                <Progress value={d.percentage} max={100} className="h-2" />
                <span className="text-right text-content-secondary tabular-nums">
                  {d.count} ({d.percentage.toFixed(0)}%)
                </span>
              </div>
            ))}
        </div>
      </div>
    );
  }

  if (question.choiceMetrics) {
    const opts = question.choiceMetrics.options;
    if (opts.length === 0) {
      return (
        <p className="text-xs text-content-secondary">No option selections recorded.</p>
      );
    }
    return (
      <div className="space-y-2">
        {opts.map((opt) => (
          <div key={opt.value} className="space-y-1">
            <div className="flex items-center justify-between text-xs gap-2">
              <div className="min-w-0">
                <span className="font-medium text-content-main">{opt.label}</span>
                {opt.historicalLabels && opt.historicalLabels.length > 0 && (
                  <span className="ml-2 text-[11px] text-content-muted">
                    (Previously: {opt.historicalLabels.join(', ')})
                  </span>
                )}
              </div>
              <span className="text-content-secondary shrink-0 tabular-nums">
                {opt.count} ({opt.percentage.toFixed(1)}%)
              </span>
            </div>
            <Progress value={opt.percentage} max={100} className="h-2" />
          </div>
        ))}
      </div>
    );
  }

  if (question.yesNoMetrics) {
    const yn = question.yesNoMetrics;
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>Yes</span>
            <span>
              {yn.yesCount} ({yn.yesPercentage.toFixed(1)}%)
            </span>
          </div>
          <Progress value={yn.yesPercentage} max={100} className="h-2" />
        </div>
        <div className="rounded-xl bg-slate-50 border border-border p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-content-main">
            <span>No</span>
            <span>
              {yn.noCount} ({yn.noPercentage.toFixed(1)}%)
            </span>
          </div>
          <Progress value={yn.noPercentage} max={100} className="h-2" />
        </div>
      </div>
    );
  }

  if (question.textMetrics) {
    return (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-surface-main border border-border px-4 py-3 text-xs">
        <div className="flex items-center gap-3 text-content-secondary">
          <MessageSquare className="w-4 h-4 text-brand-primary shrink-0" aria-hidden="true" />
          <span>
            <strong className="text-content-main">
              {question.textMetrics.textAnswersCount}
            </strong>{' '}
            text responses · Avg length{' '}
            <strong className="text-content-main">
              {Math.round(question.textMetrics.averageLength)}
            </strong>{' '}
            characters
          </span>
        </div>
        <Link
          to={`/dashboard/responses?formId=${encodeURIComponent(formId)}`}
          className="font-semibold text-brand-primary hover:underline shrink-0"
        >
          Read responses in Explorer →
        </Link>
      </div>
    );
  }

  return (
    <p className="text-xs text-content-secondary">
      No verified answers recorded for the active version in this period.
    </p>
  );
}

function HistoricalVersionsList({
  versions,
  formId,
}: {
  versions: QuestionVersionAnalytics[];
  formId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (versions.length === 0) return null;

  return (
    <div className="pt-2 border-t border-border/70">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-primary hover:underline cursor-pointer"
        aria-expanded={expanded}
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        )}
        <History className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Historical versions ({versions.length})</span>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 pl-3 border-l-2 border-brand-primary/30">
          {versions.map((ver, idx) => (
            <div
              key={`${ver.version ?? 'legacy'}-${ver.questionType}-${idx}`}
              className="rounded-xl border border-border bg-surface-card p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" size="sm">
                    {ver.version !== null ? `v${ver.version}` : 'Legacy snapshot'}
                  </Badge>
                  <Badge variant="default" size="sm">
                    {formatQuestionTypeLabel(ver.questionType)}
                  </Badge>
                  {ver.questionTitle && (
                    <span className="font-medium text-content-main">
                      “{ver.questionTitle}”
                    </span>
                  )}
                </div>
                <span className="text-content-secondary">
                  {ver.answeredRespondents} respondents
                </span>
              </div>
              <QuestionMetricsRenderer question={ver} formId={formId} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function QuestionAnalyticsSection({
  selectedFormId,
  forms,
  onSelectForm,
  questionAnalytics,
  isLoading,
}: QuestionAnalyticsSectionProps) {
  return (
    <Card id="question-analytics-section">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3">
        <div>
          <CardTitle>Question-Level Analytics</CardTitle>
          <CardDescription>
            Per-question distributions preserving isolated historical versions and option labels
          </CardDescription>
        </div>

        {forms.length > 0 && (
          <div className="w-full sm:w-64">
            <select
              aria-label="Inspect form questions"
              value={selectedFormId}
              onChange={(e) => onSelectForm(e.target.value)}
              className="w-full rounded-[12px] border border-border bg-surface-main px-3 py-2 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">Choose a form to inspect...</option>
              {forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title} ({f.responseCount})
                </option>
              ))}
            </select>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {!selectedFormId ? (
          <EmptyState
            variant="compact"
            size="sm"
            icon={<FileSearch className="w-8 h-8 text-brand-primary" />}
            title="Select a feedback form to inspect question metrics"
            description="Choose a form above or click Inspect Questions in the Form Performance table below."
            actions={
              forms.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onSelectForm(forms[0].id)}
                >
                  Inspect {forms[0].title}
                </Button>
              ) : undefined
            }
          />
        ) : isLoading && !questionAnalytics ? (
          <div className="space-y-3">
            <Skeleton className="h-32 w-full" variant="card" />
            <Skeleton className="h-32 w-full" variant="card" />
          </div>
        ) : !questionAnalytics || questionAnalytics.questions.length === 0 ? (
          <EmptyState
            variant="compact"
            size="sm"
            icon={<FileSearch className="w-8 h-8 text-content-muted" />}
            title="No questions found for this form"
            description="Add questions in the Form Builder to collect structured insights."
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-main border border-border px-4 py-2.5 text-xs">
              <div className="font-semibold text-content-main">
                {questionAnalytics.formTitle}
              </div>
              <div className="text-content-secondary">
                <strong className="text-content-main">
                  {questionAnalytics.totalResponses}
                </strong>{' '}
                responses in selected window
              </div>
            </div>

            {questionAnalytics.questions.map((q) => (
              <div
                key={q.questionId}
                className="rounded-2xl border border-border bg-surface-card p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-brand-primary">
                        Q{q.orderIndex + 1}
                      </span>
                      <h4 className="text-sm sm:text-base font-semibold text-content-main">
                        {q.questionTitle}
                      </h4>
                    </div>
                    {q.historicalTitles && q.historicalTitles.length > 0 && (
                      <p className="text-xs text-content-muted">
                        Previously worded: {q.historicalTitles.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Badge variant="outline" size="sm">
                      {formatQuestionTypeLabel(q.questionType)}
                    </Badge>
                    <Badge variant="primary" size="sm">
                      {q.totalAnswers} answers ({q.responseRate.toFixed(0)}%)
                    </Badge>
                  </div>
                </div>

                <QuestionMetricsRenderer
                  question={q}
                  formId={questionAnalytics.formId}
                />

                {q.versions && q.versions.length > 0 && (
                  <HistoricalVersionsList
                    versions={q.versions}
                    formId={questionAnalytics.formId}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
