import { z } from 'zod';
import {
  analyticsFormsSortBySchema,
  dateStringSchema,
  sortOrderSchema,
} from './analytics';

export const responseStatusSchema = z.enum([
  'NEW',
  'IN_REVIEW',
  'IN_PROGRESS',
  'RESOLVED',
  'ARCHIVED',
]);

export const responseListSortBySchema = z.enum(['submittedAt', 'status']);

export const responseIdParamSchema = z.string().uuid('Invalid response UUID');

function parseOptionalBooleanQuery(val: unknown): unknown {
  if (val === undefined || val === null || val === '') {
    return undefined;
  }
  if (typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return val;
}

function parseEffectiveEndTimestampMs(rawEnd: string): number {
  const trimmed = rawEnd.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  }
  return new Date(trimmed).getTime();
}

const optionalBooleanSchema = z.preprocess(
  parseOptionalBooleanQuery,
  z.boolean({ message: 'isAnonymous must be true or false' }).optional()
);

function parseOptionalTrimmedUuid(val: unknown): unknown {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return typeof val === 'string' ? val.trim() : val;
}

const optionalFormIdSchema = z.preprocess(
  parseOptionalTrimmedUuid,
  z.string().uuid('Invalid form UUID').optional()
);

const optionalSearchSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return typeof val === 'string' ? val.trim() : val;
}, z.string().max(100, 'Search query must be 100 characters or fewer').optional());

const optionalDateStringSchema = z.preprocess((val) => {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return val;
}, dateStringSchema.optional());

export const responseFilterFields = {
  formId: optionalFormIdSchema,
  status: responseStatusSchema.optional(),
  isAnonymous: optionalBooleanSchema,
  search: optionalSearchSchema,
  startDate: optionalDateStringSchema,
  endDate: optionalDateStringSchema,
  sortBy: responseListSortBySchema.default('submittedAt'),
  sortOrder: sortOrderSchema.default('desc'),
};

function hasValidDateOrder(data: { startDate?: string; endDate?: string }): boolean {
  if (data.startDate && data.endDate) {
    const startMs = new Date(data.startDate.trim()).getTime();
    const endMs = parseEffectiveEndTimestampMs(data.endDate);
    if (isNaN(startMs) || isNaN(endMs)) return true;
    return startMs <= endMs;
  }
  return true;
}

export const responseListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    ...responseFilterFields,
  })
  .refine(hasValidDateOrder, {
    message: 'startDate must be before or equal to endDate',
    path: ['startDate'],
  });

export const responseExportQuerySchema = z
  .object({
    ...responseFilterFields,
  })
  .refine(hasValidDateOrder, {
    message: 'startDate must be before or equal to endDate',
    path: ['startDate'],
  });

export const analyticsFormsExportQuerySchema = z
  .object({
    sortBy: analyticsFormsSortBySchema.default('createdAt'),
    sortOrder: sortOrderSchema.default('desc'),
    status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
    search: optionalSearchSchema,
    startDate: optionalDateStringSchema,
    endDate: optionalDateStringSchema,
  })
  .refine(hasValidDateOrder, {
    message: 'startDate must be before or equal to endDate',
    path: ['startDate'],
  });
