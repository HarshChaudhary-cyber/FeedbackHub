import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Download,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type {
  ResponseDetailAnswer,
  ResponseDetailResponse,
} from '@feedbackhub/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Progress,
  Skeleton,
} from '@feedbackhub/ui';
import { DashboardShell } from '../components/layout/DashboardShell';
import { formatDateTime } from '../components/analytics/datePresets';
import { ResponsesApiClient } from '../utils/responsesApi';
import { useCsvExport } from '../utils/csvExport';

function renderAnswerBody(ans: ResponseDetailAnswer) {
  const qType = ans.questionType;

  if (
    (qType === 'RATING' ||
      qType === 'NPS' ||
      qType === 'CSAT' ||
      qType === 'LIKERT_SCALE') &&
    typeof ans.numberValue === 'number'
  ) {
    const min = ans.validationRules?.minRating ?? (qType === 'NPS' ? 0 : 1);
    const max = ans.validationRules?.maxRating ?? (qType === 'NPS' ? 10 : 5);
    const pct = max > min ? Math.max(0, Math.min(100, ((ans.numberValue - min) / (max - min)) * 100)) : 100;

    return (
      <div className="space-y-2 max-w-sm">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold text-content-main">
            {ans.numberValue}
          </span>
          <span className="text-xs font-medium text-content-secondary">
            on {min}–{max} scale
          </span>
        </div>
        <Progress value={pct} max={100} className="h-2" />
      </div>
    );
  }

  if (qType === 'YES_NO') {
    if (ans.booleanValue === true) {
      return <Badge variant="success">Yes</Badge>;
    }
    if (ans.booleanValue === false) {
      return <Badge variant="default">No</Badge>;
    }
  }

  if (
    (qType === 'SINGLE_CHOICE' || qType === 'MULTIPLE_CHOICE') &&
    ans.selectedOptions &&
    ans.selectedOptions.length > 0
  ) {
    return (
      <div className="flex flex-wrap gap-2">
        {ans.selectedOptions.map((opt, idx) => (
          <Badge key={`${opt.value}-${idx}`} variant="primary" size="md">
            {opt.label || opt.value}
          </Badge>
        ))}
      </div>
    );
  }

  if (ans.displayValue && ans.displayValue.trim().length > 0) {
    return (
      <p className="text-sm text-content-main whitespace-pre-wrap leading-relaxed rounded-xl bg-surface-main border border-border p-3.5">
        {ans.displayValue}
      </p>
    );
  }

  return (
    <span className="text-xs italic text-content-muted">No answer provided</span>
  );
}

export function ResponseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<ResponseDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const {
    isExporting,
    exportError,
    exportedFilename,
    triggerExport,
    clearStatus: clearExportStatus,
  } = useCsvExport();

  useEffect(() => {
    if (!id) {
      setError('Missing response identifier.');
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    ResponsesApiClient.getResponseDetail(id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load response details.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [id]);

  return (
    <DashboardShell
      title={detail ? detail.formTitle : 'Response Detail'}
      subtitle={
        detail
          ? `Submission ${detail.submissionToken} · Submitted ${formatDateTime(detail.submittedAt)}`
          : 'Inspect full submission answers with preserved historical question snapshots'
      }
      headerActions={
        <>
          <Link
            to="/dashboard/responses"
            className="inline-flex items-center gap-1.5 rounded-[12px] border border-border bg-surface-card px-3.5 py-2 text-sm font-semibold text-content-main hover:bg-surface-main transition-smooth"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>All Responses</span>
          </Link>
          {detail && (
            <>
              <Link
                to={`/dashboard/analytics?formId=${encodeURIComponent(detail.formId)}`}
                className="inline-flex items-center gap-1.5 rounded-[12px] border border-border bg-surface-card px-3.5 py-2 text-sm font-semibold text-content-main hover:bg-surface-main transition-smooth"
              >
                <BarChart3
                  className="w-4 h-4 text-brand-primary"
                  aria-hidden="true"
                />
                <span>Form Analytics</span>
              </Link>
              <Button
                size="sm"
                variant="primary"
                loading={isExporting}
                leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() =>
                  triggerExport({
                    endpoint: '/responses/export',
                    params: { formId: detail.formId },
                    fallbackFilename: `feedback-responses-${detail.formSlug || 'form'}.csv`,
                  })
                }
              >
                Export Form CSV
              </Button>
            </>
          )}
        </>
      }
    >
      {exportError && (
        <Alert variant="error" onClose={clearExportStatus}>
          {exportError}
        </Alert>
      )}
      {exportedFilename && (
        <Alert variant="success" onClose={clearExportStatus}>
          Downloaded {exportedFilename}
        </Alert>
      )}

      {isLoading ? (
        <div className="space-y-4" aria-label="Loading response detail">
          <Skeleton className="h-32 w-full" variant="card" />
          <Skeleton className="h-64 w-full" variant="card" />
        </div>
      ) : error || !detail ? (
        <Alert variant="error">{error || 'Feedback response not found.'}</Alert>
      ) : (
        <div className="space-y-6">
          {/* Submission Overview & Strict Privacy Panel */}
          <Card>
            <CardContent className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="primary">{detail.status}</Badge>
                  <Badge variant="outline">{detail.audienceType}</Badge>
                  <Badge variant="outline">{detail.anonymityMode}</Badge>
                </div>
                <div className="text-sm text-content-secondary space-y-1">
                  <p>
                    <span className="font-semibold text-content-main">Form:</span>{' '}
                    {detail.formTitle} (/{detail.formSlug})
                  </p>
                  <p>
                    <span className="font-semibold text-content-main">
                      Submission Token:
                    </span>{' '}
                    <code className="font-mono text-xs bg-surface-main px-1.5 py-0.5 rounded border border-border">
                      {detail.submissionToken}
                    </code>
                  </p>
                  <p>
                    <span className="font-semibold text-content-main">
                      Submitted At:
                    </span>{' '}
                    {formatDateTime(detail.submittedAt)}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-surface-main p-4 flex flex-col justify-center">
                {detail.isAnonymous ? (
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-xl bg-purple-100 text-brand-primary flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-content-main">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Anonymous Submission</span>
                      </div>
                      <p className="text-xs text-content-secondary leading-relaxed">
                        Respondent identity fields are strictly withheld to protect
                        participant anonymity.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-xl bg-emerald-100 text-semantic-success flex items-center justify-center shrink-0">
                      <UserCheck className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <div className="text-sm font-semibold text-content-main">
                        Identified Respondent
                      </div>
                      <p className="text-sm text-content-main truncate">
                        {detail.respondentName || 'Name not provided'}
                      </p>
                      <p className="text-xs text-content-secondary truncate">
                        {detail.respondentEmail || 'Email not provided'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Ordered Question & Answer Snapshots */}
          <Card>
            <CardHeader>
              <CardTitle>Submitted Answers ({detail.answers.length})</CardTitle>
              <CardDescription>
                Question titles, types, and selected option labels reflect historical
                snapshots recorded at submission time.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {detail.answers.map((ans, index) => (
                <div
                  key={ans.id}
                  className="rounded-2xl border border-border bg-surface-card p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-brand-primary shrink-0">
                        Q{index + 1}
                      </span>
                      <h3 className="text-sm sm:text-base font-semibold text-content-main">
                        {ans.questionTitle}
                      </h3>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="outline" size="sm">
                        {String(ans.questionType).replace(/_/g, ' ')}
                      </Badge>
                      {ans.questionVersion !== null && (
                        <Badge variant="default" size="sm">
                          v{ans.questionVersion}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {renderAnswerBody(ans)}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </DashboardShell>
  );
}
