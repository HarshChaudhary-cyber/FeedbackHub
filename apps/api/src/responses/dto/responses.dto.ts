import { ApiPropertyOptional } from '@nestjs/swagger';
import type {
  AnalyticsFormsSortBy,
  FormStatus,
  ResponseListSortBy,
  ResponseStatus,
  SortOrder,
} from '@feedbackhub/types';

export class ResponseListQueryDto {
  @ApiPropertyOptional({ description: 'Page number (1-based)', default: 1 })
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page (1-100)', default: 20 })
  limit?: number;

  @ApiPropertyOptional({ description: 'Filter responses by form UUID' })
  formId?: string;

  @ApiPropertyOptional({
    description: 'Filter responses by workflow status',
    enum: ['NEW', 'IN_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'ARCHIVED'],
  })
  status?: ResponseStatus;

  @ApiPropertyOptional({
    description: 'Filter by anonymous (true) or identified (false) responses',
  })
  isAnonymous?: boolean | string;

  @ApiPropertyOptional({
    description: 'Case-insensitive search across response content, submission token, form title, or identified respondent',
  })
  search?: string;

  @ApiPropertyOptional({ description: 'Inclusive start date (ISO-8601)' })
  startDate?: string;

  @ApiPropertyOptional({ description: 'Inclusive end date (ISO-8601)' })
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Sort field',
    enum: ['submittedAt', 'status'],
    default: 'submittedAt',
  })
  sortBy?: ResponseListSortBy;

  @ApiPropertyOptional({
    description: 'Sort order',
    enum: ['asc', 'desc'],
    default: 'desc',
  })
  sortOrder?: SortOrder;
}

export class ResponseExportQueryDto {
  @ApiPropertyOptional({ description: 'Filter exported responses by form UUID' })
  formId?: string;

  @ApiPropertyOptional({
    description: 'Filter exported responses by workflow status',
    enum: ['NEW', 'IN_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'ARCHIVED'],
  })
  status?: ResponseStatus;

  @ApiPropertyOptional({
    description: 'Filter by anonymous (true) or identified (false) responses',
  })
  isAnonymous?: boolean | string;

  @ApiPropertyOptional({ description: 'Case-insensitive search term' })
  search?: string;

  @ApiPropertyOptional({ description: 'Inclusive start date (ISO-8601)' })
  startDate?: string;

  @ApiPropertyOptional({ description: 'Inclusive end date (ISO-8601)' })
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Sort field',
    enum: ['submittedAt', 'status'],
    default: 'submittedAt',
  })
  sortBy?: ResponseListSortBy;

  @ApiPropertyOptional({
    description: 'Sort order',
    enum: ['asc', 'desc'],
    default: 'desc',
  })
  sortOrder?: SortOrder;
}

export class AnalyticsFormsExportQueryDto {
  @ApiPropertyOptional({
    description: 'Sort field',
    enum: ['title', 'responseCount', 'latestResponseAt', 'createdAt', 'publishedAt'],
    default: 'createdAt',
  })
  sortBy?: AnalyticsFormsSortBy;

  @ApiPropertyOptional({
    description: 'Sort order',
    enum: ['asc', 'desc'],
    default: 'desc',
  })
  sortOrder?: SortOrder;

  @ApiPropertyOptional({
    description: 'Filter by form status',
    enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
  })
  status?: FormStatus;

  @ApiPropertyOptional({ description: 'Case-insensitive form search' })
  search?: string;

  @ApiPropertyOptional({ description: 'Inclusive start date (ISO-8601)' })
  startDate?: string;

  @ApiPropertyOptional({ description: 'Inclusive end date (ISO-8601)' })
  endDate?: string;
}
