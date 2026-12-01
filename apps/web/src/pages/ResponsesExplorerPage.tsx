import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  Download,
  Eye,
  FilterX,
  Inbox,
  Lock,
  Search,
  UserCheck,
} from 'lucide-react';
import type {
  FeedbackFormSummary,
  PaginatedResponsesResponse,
  ResponseListSortBy,
  ResponseStatus,
  SortOrder,
  UserCompanyItem,
} from '@feedbackhub/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@feedbackhub/ui';
import { DashboardShell } from '../components/layout/DashboardShell';
import { TablePagination } from '../components/shared/TablePagination';
import {
  formatDateTime,
  validateDateRangeBounds,
} from '../components/analytics/datePresets';
import { ResponsesApiClient } from '../utils/responsesApi';
import { FormsApiClient } from '../utils/formsApi';
import { getActiveCompanySlug, setActiveCompanySlug } from '../utils/apiBase';
import { useCsvExport } from '../utils/csvExport';

const STATUS_VARIANTS: Record<
  ResponseStatus,
  'info' | 'primary' | 'warning' | 'success' | 'default'
> = {
  NEW: 'info',
  IN_REVIEW: 'primary',
  IN_PROGRESS: 'warning',
  RESOLVED: 'success',
  ARCHIVED: 'default',
};

export function ResponsesExplorerPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [companies, setCompanies] = useState<UserCompanyItem[]>([]);
  const [activeCompanySlug, setActiveCompany] = useState<string>(
    () => getActiveCompanySlug() || ''
  );
  const [forms, setForms] = useState<FeedbackFormSummary[]>([]);

  // Filter state initialized from URL query params
  const [formId, setFormId] = useState<string>(() => searchParams.get('formId') || '');
  const [status, setStatus] = useState<ResponseStatus | ''>(
    () => (searchParams.get('status') as ResponseStatus) || ''
  );
  const [anonymityFilter, setAnonymityFilter] = useState<'all' | 'true' | 'false'>(
    () => {
      const raw = searchParams.get('isAnonymous');
      return raw === 'true' || raw === 'false' ? raw : 'all';
    }
  );
  const [searchInput, setSearchInput] = useState<string>(
    () => searchParams.get('search') || ''
  );
  const [debouncedSearch, setDebouncedSearch] = useState<string>(
    () => (searchParams.get('search') || '').trim()
  );
  const [startDate, setStartDate] = useState<string>(
    () => searchParams.get('startDate') || ''
  );
  const [endDate, setEndDate] = useState<string>(
    () => searchParams.get('endDate') || ''
  );
  const [sortBy, setSortBy] = useState<ResponseListSortBy>('submittedAt');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [page, setPage] = useState<number>(1);
  const [refreshTick, setRefreshTick] = useState(0);

  const [data, setData] = useState<PaginatedResponsesResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const {
    isExporting,
    exportError,
    exportedFilename,
    triggerExport,
    clearStatus: clearExportStatus,
  } = useCsvExport();

  const dateError = validateDateRangeBounds(startDate, endDate);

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
        // Session error surfaced by response list fetch
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    FormsApiClient.listForms()
      .then((list) => {
        if (!cancelled) setForms(list);
      })
      .catch(() => {
        // Optional dropdown enrichment
      });
    return () => {
      cancelled = true;
    };
  }, [activeCompanySlug, refreshTick]);

  // Debounce search text
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Keep shareable URL query parameters synchronized
  useEffect(() => {
    const next = new URLSearchParams();
    if (formId) next.set('formId', formId);
    if (status) next.set('status', status);
    if (anonymityFilter !== 'all') next.set('isAnonymous', anonymityFilter);
    if (debouncedSearch) next.set('search', debouncedSearch);
    if (startDate) next.set('startDate', startDate);
    if (endDate) next.set('endDate', endDate);
    setSearchParams(next, { replace: true });
  }, [
    formId,
    status,
    anonymityFilter,
    debouncedSearch,
    startDate,
    endDate,
    setSearchParams,
  ]);

  // Fetch paginated filtered responses with stale-request cancellation
  useEffect(() => {
    if (dateError) return;

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    ResponsesApiClient.listResponses(
      {
        page,
        limit: 20,
        formId: formId || undefined,
        status: status || undefined,
        isAnonymous:
          anonymityFilter === 'all' ? undefined : anonymityFilter === 'true',
        search: debouncedSearch || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        sortBy,
        sortOrder,
      },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setData(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error ? err.message : 'Unable to load responses.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    page,
    formId,
    status,
    anonymityFilter,
    debouncedSearch,
    startDate,
    endDate,
    sortBy,
    sortOrder,
    activeCompanySlug,
    refreshTick,
    dateError,
  ]);

  const clearAllFilters = useCallback(() => {
    setFormId('');
    setStatus('');
    setAnonymityFilter('all');
    setSearchInput('');
    setDebouncedSearch('');
    setStartDate('');
    setEndDate('');
    setSortBy('submittedAt');
    setSortOrder('desc');
    setPage(1);
  }, []);

  const hasActiveFilters = Boolean(
    formId ||
      status ||
      anonymityFilter !== 'all' ||
      debouncedSearch ||
      startDate ||
      endDate
  );

  const handleExportCsv = () => {
    triggerExport({
      endpoint: '/responses/export',
      params: {
        formId: formId || undefined,
        status: status || undefined,
        isAnonymous:
          anonymityFilter === 'all' ? undefined : anonymityFilter,
        search: debouncedSearch || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        sortBy,
        sortOrder,
      },
      fallbackFilename: 'feedback-responses.csv',
    });
  };

  const handleCompanySwitch = (slug: string) => {
    setActiveCompany(slug);
    setFormId('');
    setPage(1);
    setRefreshTick((t) => t + 1);
  };

  const responses = data?.responses ?? [];
  const pagination = data?.pagination;

  return (
    <DashboardShell
      title="Response Explorer"
      subtitle="Search, filter, inspect individual submissions, and export tenant-safe CSV reports."
      companies={companies}
      activeCompanySlug={activeCompanySlug}
      onCompanyChange={handleCompanySwitch}
      headerActions={
        <>
          <Link
            to={
              formId
                ? `/dashboard/analytics?formId=${encodeURIComponent(formId)}`
                : '/dashboard/analytics'
            }
            className="inline-flex items-center gap-2 rounded-[12px] border border-border bg-surface-card px-3.5 py-2 text-sm font-semibold text-content-main hover:bg-surface-main transition-smooth"
          >
            <BarChart3 className="w-4 h-4 text-brand-primary" aria-hidden="true" />
            <span>Back to Analytics</span>
          </Link>
          <Button
            variant="primary"
            size="sm"
            onClick={handleExportCsv}
            loading={isExporting}
            disabled={Boolean(dateError)}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          >
            Export CSV
          </Button>
        </>
      }
    >
      {/* Explorer Filter Bar */}
      <Card variant="small">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-content-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                aria-label="Search responses"
                placeholder="Search by text answer, option label, token, form, or identified respondent..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filter by form"
                value={formId}
                onChange={(e) => {
                  setFormId(e.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-[14px] border border-border bg-surface-main px-3 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary max-w-[220px]"
              >
                <option value="">All Forms</option>
                {forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by anonymity"
                value={anonymityFilter}
                onChange={(e) => {
                  setAnonymityFilter(e.target.value as 'all' | 'true' | 'false');
                  setPage(1);
                }}
                className="h-10 rounded-[14px] border border-border bg-surface-main px-3 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="all">All Respondents</option>
                <option value="true">Anonymous Only</option>
                <option value="false">Identified Only</option>
              </select>

              <select
                aria-label="Filter by status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as ResponseStatus | '');
                  setPage(1);
                }}
                className="h-10 rounded-[14px] border border-border bg-surface-main px-3 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="">All Statuses</option>
                <option value="NEW">New</option>
                <option value="IN_REVIEW">In Review</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="RESOLVED">Resolved</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Start date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-xl border border-border bg-surface-main px-2.5 text-xs text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <span className="text-xs text-content-muted">to</span>
              <input
                type="date"
                aria-label="End date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-xl border border-border bg-surface-main px-2.5 text-xs text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Sort responses"
                value={`${sortBy}:${sortOrder}`}
                onChange={(e) => {
                  const [nextBy, nextOrder] = e.target.value.split(':') as [
                    ResponseListSortBy,
                    SortOrder,
                  ];
                  setSortBy(nextBy);
                  setSortOrder(nextOrder);
                  setPage(1);
                }}
                className="h-9 rounded-xl border border-border bg-surface-main px-3 text-xs font-medium text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="submittedAt:desc">Newest First</option>
                <option value="submittedAt:asc">Oldest First</option>
                <option value="status:asc">Status (A–Z)</option>
                <option value="status:desc">Status (Z–A)</option>
              </select>

              {hasActiveFilters && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={clearAllFilters}
                  leftIcon={<FilterX className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Clear Filters
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {dateError && <Alert variant="warning">{dateError}</Alert>}
      {error && (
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
          {error}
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

      {/* Paginated Responses Table */}
      <Card>
        <CardContent className="p-0 sm:p-2">
          {isLoading && !data ? (
            <div className="p-4 space-y-3" aria-label="Loading responses">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : responses.length === 0 ? (
            <EmptyState
              size="md"
              icon={<Inbox className="w-10 h-10 text-content-muted" />}
              title="No responses found"
              description={
                hasActiveFilters
                  ? 'No submissions matched your active filters.'
                  : 'Once visitors submit feedback on your published forms, responses will appear here.'
              }
              actions={
                hasActiveFilters ? (
                  <Button size="sm" variant="outline" onClick={clearAllFilters}>
                    Reset Filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Form & Token</TableHead>
                  <TableHead>Respondent</TableHead>
                  <TableHead>Summary</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableHead className="text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {responses.map((item) => (
                  <TableRow
                    key={item.id}
                    className="cursor-pointer"
                    onClick={() => navigate(`/dashboard/responses/${item.id}`)}
                  >
                    <TableCell>
                      <div className="max-w-[220px]">
                        <div className="font-semibold text-content-main truncate">
                          {item.formTitle}
                        </div>
                        <div className="text-xs text-content-muted font-mono truncate">
                          {item.submissionToken}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {item.isAnonymous ? (
                        <Badge variant="outline" size="sm">
                          <Lock className="w-3 h-3 mr-1 inline" aria-hidden="true" />
                          Anonymous
                        </Badge>
                      ) : (
                        <div className="max-w-[200px]">
                          <div className="inline-flex items-center gap-1 text-xs font-semibold text-content-main truncate">
                            <UserCheck
                              className="w-3.5 h-3.5 text-brand-primary shrink-0"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {item.respondentName || 'Identified Respondent'}
                            </span>
                          </div>
                          {item.respondentEmail && (
                            <div className="text-xs text-content-secondary truncate">
                              {item.respondentEmail}
                            </div>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="max-w-[300px] space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.primaryRating && (
                            <Badge variant="primary" size="sm">
                              {item.primaryRating.value} / {item.primaryRating.maxRating}
                            </Badge>
                          )}
                          <span className="text-xs text-content-muted">
                            {item.answerCount} answers
                          </span>
                        </div>
                        {item.primaryPreview && (
                          <p className="text-xs text-content-secondary truncate">
                            {item.primaryPreview}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={STATUS_VARIANTS[item.status] || 'default'}
                        size="sm"
                      >
                        {item.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-content-secondary whitespace-nowrap">
                      {formatDateTime(item.submittedAt)}
                    </TableCell>
                    <TableCell
                      className="text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Link
                        to={`/dashboard/responses/${item.id}`}
                        className="inline-flex items-center gap-1.5 rounded-[12px] border border-border bg-surface-card px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-purple-50 transition-smooth"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Inspect</span>
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {pagination && pagination.totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-content-secondary">
            Showing page {pagination.currentPage} of {pagination.totalPages} (
            {pagination.totalItems} responses)
          </p>
          <TablePagination
            currentPage={page}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
          />
        </div>
      )}
    </DashboardShell>
  );
}
