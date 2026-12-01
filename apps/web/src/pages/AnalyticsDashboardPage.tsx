import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Calendar, Download, Inbox, RefreshCw } from 'lucide-react';
import type {
  AnalyticsFormsResponse,
  AnalyticsFormsSortBy,
  AnalyticsOverviewResponse,
  AnalyticsQuestionsResponse,
  AnalyticsRatingsResponse,
  AnalyticsTrendsResponse,
  FeedbackFormSummary,
  FormStatus,
  SortOrder,
  TrendInterval,
  UserCompanyItem,
} from '@feedbackhub/types';
import { Alert, Button, Card, CardContent } from '@feedbackhub/ui';
import { DashboardShell } from '../components/layout/DashboardShell';
import { OverviewKpiCards } from '../components/analytics/OverviewKpiCards';
import { TrendsChartCard } from '../components/analytics/TrendsChartCard';
import { RatingsBreakdownCard } from '../components/analytics/RatingsBreakdownCard';
import { QuestionAnalyticsSection } from '../components/analytics/QuestionAnalyticsSection';
import { FormAnalyticsTable } from '../components/analytics/FormAnalyticsTable';
import {
  DatePresetKey,
  getPresetDateRange,
  validateDateRangeBounds,
} from '../components/analytics/datePresets';
import { AnalyticsApiClient } from '../utils/analyticsApi';
import { FormsApiClient } from '../utils/formsApi';
import { getActiveCompanySlug, setActiveCompanySlug } from '../utils/apiBase';
import { useCsvExport } from '../utils/csvExport';

const PRESET_LABELS: Array<{ key: Exclude<DatePresetKey, 'custom'>; label: string }> = [
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
  { key: '365d', label: '365D' },
];

export function AnalyticsDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRange = getPresetDateRange('30d');

  const [companies, setCompanies] = useState<UserCompanyItem[]>([]);
  const [activeCompanySlug, setActiveCompany] = useState<string>(
    () => getActiveCompanySlug() || ''
  );
  const [tenantForms, setTenantForms] = useState<FeedbackFormSummary[]>([]);

  const [preset, setPreset] = useState<DatePresetKey>('30d');
  const [startDate, setStartDate] = useState<string>(initialRange.startDate);
  const [endDate, setEndDate] = useState<string>(initialRange.endDate);
  const [interval, setInterval] = useState<TrendInterval>('day');
  const [selectedFormId, setSelectedFormId] = useState<string>(
    () => searchParams.get('formId') || ''
  );
  const [refreshTick, setRefreshTick] = useState(0);

  // Core analytics data states
  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [trends, setTrends] = useState<AnalyticsTrendsResponse | null>(null);
  const [ratings, setRatings] = useState<AnalyticsRatingsResponse | null>(null);
  const [questionAnalytics, setQuestionAnalytics] =
    useState<AnalyticsQuestionsResponse | null>(null);

  const [isCoreLoading, setIsCoreLoading] = useState(true);
  const [isQuestionsLoading, setIsQuestionsLoading] = useState(false);
  const [coreError, setCoreError] = useState<string | null>(null);

  // Form Directory Table states
  const [formsSearch, setFormsSearch] = useState('');
  const [debouncedFormsSearch, setDebouncedFormsSearch] = useState('');
  const [formsStatus, setFormsStatus] = useState<FormStatus | ''>('');
  const [formsSortBy, setFormsSortBy] = useState<AnalyticsFormsSortBy>('createdAt');
  const [formsSortOrder, setFormsSortOrder] = useState<SortOrder>('desc');
  const [formsPage, setFormsPage] = useState(1);
  const [formsData, setFormsData] = useState<AnalyticsFormsResponse | null>(null);
  const [isFormsLoading, setIsFormsLoading] = useState(true);

  const {
    isExporting,
    exportError,
    exportedFilename,
    triggerExport,
    clearStatus: clearExportStatus,
  } = useCsvExport();

  const dateValidationError = validateDateRangeBounds(startDate, endDate);

  // Load workspace companies and forms selector options
  useEffect(() => {
    let cancelled = false;
    FormsApiClient.getMyCompanies()
      .then((list) => {
        if (cancelled) return;
        setCompanies(list);
        if (list.length > 0) {
          const saved = getActiveCompanySlug();
          const matched = list.find((c) => c.slug === saved) || list[0];
          if (matched) {
            setActiveCompanySlug(matched.slug);
            setActiveCompany(matched.slug);
          }
        }
      })
      .catch(() => {
        // Core data load surfaces session errors
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    FormsApiClient.listForms()
      .then((list) => {
        if (!cancelled) {
          setTenantForms(list);
        }
      })
      .catch(() => {
        // Optional dropdown enrichment
      });
    return () => {
      cancelled = true;
    };
  }, [activeCompanySlug, refreshTick]);

  // Debounce Form Directory search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFormsSearch(formsSearch.trim());
      setFormsPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [formsSearch]);

  const handleSelectForm = useCallback(
    (nextFormId: string) => {
      setSelectedFormId(nextFormId);
      const nextParams = new URLSearchParams(searchParams);
      if (nextFormId) {
        nextParams.set('formId', nextFormId);
      } else {
        nextParams.delete('formId');
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // Load Overview, Trends, and Ratings whenever filters change
  useEffect(() => {
    if (dateValidationError) return;

    const controller = new AbortController();
    setIsCoreLoading(true);
    setCoreError(null);

    const commonQuery = {
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      formId: selectedFormId || undefined,
    };

    Promise.all([
      AnalyticsApiClient.getOverview(commonQuery, controller.signal),
      AnalyticsApiClient.getTrends({ ...commonQuery, interval }, controller.signal),
      AnalyticsApiClient.getRatings(commonQuery, controller.signal),
    ])
      .then(([ov, tr, rt]) => {
        if (controller.signal.aborted) return;
        setOverview(ov);
        setTrends(tr);
        setRatings(rt);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        setCoreError(
          err instanceof Error ? err.message : 'Unable to load analytics metrics.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsCoreLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    startDate,
    endDate,
    interval,
    selectedFormId,
    activeCompanySlug,
    refreshTick,
    dateValidationError,
  ]);

  // Load Question-Level Analytics when a specific form is selected
  useEffect(() => {
    if (dateValidationError || !selectedFormId) {
      setQuestionAnalytics(null);
      setIsQuestionsLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsQuestionsLoading(true);

    AnalyticsApiClient.getQuestionAnalytics(
      {
        formId: selectedFormId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setQuestionAnalytics(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setCoreError((prev) =>
            prev || (err instanceof Error ? err.message : 'Unable to load question analytics.')
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsQuestionsLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    selectedFormId,
    startDate,
    endDate,
    activeCompanySlug,
    refreshTick,
    dateValidationError,
  ]);

  // Load Form Performance Directory
  useEffect(() => {
    if (dateValidationError) return;

    const controller = new AbortController();
    setIsFormsLoading(true);

    AnalyticsApiClient.getFormsAnalytics(
      {
        page: formsPage,
        limit: 10,
        sortBy: formsSortBy,
        sortOrder: formsSortOrder,
        status: formsStatus || undefined,
        search: debouncedFormsSearch || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setFormsData(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setCoreError((prev) =>
            prev || (err instanceof Error ? err.message : 'Unable to load form analytics.')
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsFormsLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    formsPage,
    formsSortBy,
    formsSortOrder,
    formsStatus,
    debouncedFormsSearch,
    startDate,
    endDate,
    activeCompanySlug,
    refreshTick,
    dateValidationError,
  ]);

  const handlePresetClick = (key: Exclude<DatePresetKey, 'custom'>) => {
    const next = getPresetDateRange(key);
    setPreset(key);
    setStartDate(next.startDate);
    setEndDate(next.endDate);
    setFormsPage(1);
  };

  const handleCompanySwitch = (slug: string) => {
    setActiveCompany(slug);
    setSelectedFormId('');
    setFormsPage(1);
    setRefreshTick((t) => t + 1);
  };

  const handleExportResponses = () => {
    triggerExport({
      endpoint: '/responses/export',
      params: {
        formId: selectedFormId || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      },
      fallbackFilename: 'feedback-responses.csv',
    });
  };

  const handleExportForms = () => {
    triggerExport({
      endpoint: '/analytics/forms/export',
      params: {
        sortBy: formsSortBy,
        sortOrder: formsSortOrder,
        status: formsStatus || undefined,
        search: debouncedFormsSearch || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      },
      fallbackFilename: 'feedback-forms-analytics.csv',
    });
  };

  const explorerLink = selectedFormId
    ? `/dashboard/responses?formId=${encodeURIComponent(selectedFormId)}`
    : '/dashboard/responses';

  return (
    <DashboardShell
      title="Analytics Dashboard"
      subtitle="Tenant-isolated overview metrics, time-series trends, scale-specific ratings, and question breakdowns."
      companies={companies}
      activeCompanySlug={activeCompanySlug}
      onCompanyChange={handleCompanySwitch}
      headerActions={
        <>
          <Link
            to={explorerLink}
            className="inline-flex items-center gap-2 rounded-[12px] border border-border bg-surface-card px-3.5 py-2 text-sm font-semibold text-content-main hover:bg-surface-main transition-smooth"
          >
            <Inbox className="w-4 h-4 text-brand-primary" aria-hidden="true" />
            <span>Open Response Explorer</span>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRefreshTick((t) => t + 1)}
            leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleExportResponses}
            loading={isExporting}
            disabled={Boolean(dateValidationError)}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          >
            Export CSV
          </Button>
        </>
      }
    >
      {/* Filter Toolbar */}
      <Card variant="small">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-content-secondary mr-1">
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              Range:
            </span>
            <div
              role="group"
              aria-label="Date range presets"
              className="inline-flex items-center rounded-xl bg-surface-main p-1 border border-border"
            >
              {PRESET_LABELS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handlePresetClick(item.key)}
                  className={`rounded-[9px] px-2.5 py-1 text-xs font-semibold transition-smooth cursor-pointer ${
                    preset === item.key
                      ? 'bg-surface-card text-brand-primary shadow-soft-sm'
                      : 'text-content-secondary hover:text-content-main'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Start date"
                value={startDate}
                onChange={(e) => {
                  setPreset('custom');
                  setStartDate(e.target.value);
                  setFormsPage(1);
                }}
                className="h-9 rounded-xl border border-border bg-surface-main px-2.5 text-xs text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <span className="text-xs text-content-muted">to</span>
              <input
                type="date"
                aria-label="End date"
                value={endDate}
                onChange={(e) => {
                  setPreset('custom');
                  setEndDate(e.target.value);
                  setFormsPage(1);
                }}
                className="h-9 rounded-xl border border-border bg-surface-main px-2.5 text-xs text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <label
              htmlFor="analytics-form-filter"
              className="text-xs font-semibold text-content-secondary shrink-0"
            >
              Form:
            </label>
            <select
              id="analytics-form-filter"
              aria-label="Filter analytics by form"
              value={selectedFormId}
              onChange={(e) => handleSelectForm(e.target.value)}
              className="h-9 min-w-[200px] rounded-xl border border-border bg-surface-main px-3 text-xs sm:text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">All Forms</option>
              {tenantForms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title} ({f.responseCount})
                </option>
              ))}
            </select>
          </div>
        </CardContent>
      </Card>

      {/* Validation, Fetch, and Export Alerts */}
      {dateValidationError && (
        <Alert variant="warning">{dateValidationError}</Alert>
      )}
      {coreError && (
        <Alert
          variant="error"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRefreshTick((t) => t + 1)}
            >
              Retry
            </Button>
          }
        >
          {coreError}
        </Alert>
      )}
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

      {/* Executive KPI Cards */}
      <OverviewKpiCards overview={overview} isLoading={isCoreLoading} />

      {/* Trends & Ratings Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <TrendsChartCard
          trends={trends}
          interval={interval}
          onIntervalChange={setInterval}
          isLoading={isCoreLoading}
        />
        <RatingsBreakdownCard ratings={ratings} isLoading={isCoreLoading} />
      </div>

      {/* Question-Level Deep Breakdown */}
      <QuestionAnalyticsSection
        selectedFormId={selectedFormId}
        forms={tenantForms}
        onSelectForm={handleSelectForm}
        questionAnalytics={questionAnalytics}
        isLoading={isQuestionsLoading}
      />

      {/* Form Performance Directory */}
      <FormAnalyticsTable
        data={formsData}
        isLoading={isFormsLoading}
        search={formsSearch}
        onSearchChange={setFormsSearch}
        status={formsStatus}
        onStatusChange={(next) => {
          setFormsStatus(next);
          setFormsPage(1);
        }}
        sortBy={formsSortBy}
        sortOrder={formsSortOrder}
        onSortChange={(nextBy, nextOrder) => {
          setFormsSortBy(nextBy);
          setFormsSortOrder(nextOrder);
          setFormsPage(1);
        }}
        page={formsPage}
        onPageChange={setFormsPage}
        selectedFormId={selectedFormId}
        onInspectForm={(fId) => {
          handleSelectForm(fId);
          document
            .getElementById('question-analytics-section')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onExportFormsCsv={handleExportForms}
        isExporting={isExporting}
      />
    </DashboardShell>
  );
}
