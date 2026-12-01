import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownUp,
  ClipboardList,
  Download,
  ExternalLink,
  Search,
} from 'lucide-react';
import type {
  AnalyticsFormsResponse,
  AnalyticsFormsSortBy,
  FormStatus,
  SortOrder,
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
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@feedbackhub/ui';
import { TablePagination } from '../shared/TablePagination';
import { formatShortDate } from './datePresets';

export interface FormAnalyticsTableProps {
  data: AnalyticsFormsResponse | null;
  isLoading: boolean;
  search: string;
  onSearchChange: (val: string) => void;
  status: FormStatus | '';
  onStatusChange: (status: FormStatus | '') => void;
  sortBy: AnalyticsFormsSortBy;
  sortOrder: SortOrder;
  onSortChange: (sortBy: AnalyticsFormsSortBy, sortOrder: SortOrder) => void;
  page: number;
  onPageChange: (page: number) => void;
  selectedFormId: string;
  onInspectForm: (formId: string) => void;
  onExportFormsCsv: () => void;
  isExporting: boolean;
}

const STATUS_BADGE_MAP: Record<FormStatus, 'success' | 'default' | 'warning'> = {
  PUBLISHED: 'success',
  DRAFT: 'default',
  ARCHIVED: 'warning',
};

export function FormAnalyticsTable({
  data,
  isLoading,
  search,
  onSearchChange,
  status,
  onStatusChange,
  sortBy,
  sortOrder,
  onSortChange,
  page,
  onPageChange,
  selectedFormId,
  onInspectForm,
  onExportFormsCsv,
  isExporting,
}: FormAnalyticsTableProps) {
  const forms = data?.forms ?? [];
  const pagination = data?.pagination;

  const toggleSort = (column: AnalyticsFormsSortBy) => {
    if (sortBy === column) {
      onSortChange(column, sortOrder === 'desc' ? 'asc' : 'desc');
    } else {
      onSortChange(column, column === 'title' ? 'asc' : 'desc');
    }
  };

  return (
    <Card>
      <CardHeader className="pb-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle>Form Performance Directory</CardTitle>
            <CardDescription>
              Compare response counts and scale-aware ratings across tenant forms
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onExportFormsCsv}
            loading={isExporting}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          >
            Export Forms CSV
          </Button>
        </div>

        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-content-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              aria-label="Search forms in analytics"
              placeholder="Search forms by title or internal name..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter forms by status"
              value={status}
              onChange={(e) => onStatusChange(e.target.value as FormStatus | '')}
              className="h-10 rounded-[14px] border border-border bg-surface-card px-3 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="">All Statuses</option>
              <option value="PUBLISHED">Published</option>
              <option value="DRAFT">Draft</option>
              <option value="ARCHIVED">Archived</option>
            </select>

            <select
              aria-label="Sort forms by"
              value={sortBy}
              onChange={(e) =>
                onSortChange(e.target.value as AnalyticsFormsSortBy, sortOrder)
              }
              className="h-10 rounded-[14px] border border-border bg-surface-card px-3 text-sm text-content-main focus:outline-none focus:ring-2 focus:ring-brand-primary"
            >
              <option value="createdAt">Newest Created</option>
              <option value="responseCount">Response Count</option>
              <option value="latestResponseAt">Latest Response</option>
              <option value="title">Title</option>
              <option value="publishedAt">Published Date</option>
            </select>

            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                onSortChange(sortBy, sortOrder === 'desc' ? 'asc' : 'desc')
              }
              aria-label={`Sort order ${sortOrder === 'desc' ? 'descending' : 'ascending'}`}
              leftIcon={<ArrowDownUp className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {sortOrder === 'desc' ? 'Desc' : 'Asc'}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {isLoading && !data ? (
          <div className="space-y-2.5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : forms.length === 0 ? (
          <EmptyState
            variant="compact"
            size="sm"
            icon={<ClipboardList className="w-8 h-8 text-content-muted" />}
            title="No forms match these filters"
            description="Try clearing your search keyword or status filter."
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('title')}
                      className="font-semibold hover:text-content-main cursor-pointer"
                    >
                      Form
                    </button>
                  </TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('responseCount')}
                      className="font-semibold hover:text-content-main cursor-pointer"
                    >
                      Responses
                    </button>
                  </TableHead>
                  <TableHead>Ratings</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('latestResponseAt')}
                      className="font-semibold hover:text-content-main cursor-pointer"
                    >
                      Latest Response
                    </button>
                  </TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {forms.map((form) => {
                  const isInspected = selectedFormId === form.formId;
                  return (
                    <TableRow
                      key={form.formId}
                      data-state={isInspected ? 'selected' : undefined}
                    >
                      <TableCell className="font-medium">
                        <div className="max-w-[240px]">
                          <div className="truncate text-content-main font-semibold">
                            {form.title}
                          </div>
                          <div className="text-xs text-content-muted truncate">
                            /{form.slug} · {form.audienceType}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={STATUS_BADGE_MAP[form.status] || 'default'}
                          size="sm"
                        >
                          {form.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-semibold tabular-nums">
                        {form.responseCount.toLocaleString()}
                      </TableCell>
                      <TableCell>
                        {form.averageRating !== null && form.ratingScale ? (
                          <Badge variant="primary" size="sm">
                            {form.averageRating.toFixed(2)} /{' '}
                            {form.ratingScale.maxRating}
                          </Badge>
                        ) : form.ratingScales && form.ratingScales.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {form.ratingScales.map((s) => (
                              <Badge
                                key={`${s.minRating}-${s.maxRating}`}
                                variant="outline"
                                size="sm"
                              >
                                {s.minRating}–{s.maxRating}: {s.averageRating.toFixed(1)}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-content-muted">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-content-secondary">
                        {formatShortDate(form.latestResponseAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant={isInspected ? 'primary' : 'outline'}
                            onClick={() => onInspectForm(form.formId)}
                          >
                            {isInspected ? 'Inspecting' : 'Inspect'}
                          </Button>
                          <Link
                            to={`/dashboard/responses?formId=${encodeURIComponent(form.formId)}`}
                            className="inline-flex items-center gap-1 rounded-[12px] border border-border px-2.5 py-1.5 text-xs font-medium text-content-secondary hover:text-content-main hover:bg-surface-main transition-smooth"
                          >
                            <span>Responses</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </Link>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {pagination && pagination.totalPages > 1 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <p className="text-xs text-content-secondary">
                  Page {pagination.currentPage} of {pagination.totalPages} (
                  {pagination.totalItems} forms)
                </p>
                <TablePagination
                  currentPage={page}
                  totalPages={pagination.totalPages}
                  onPageChange={onPageChange}
                />
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
