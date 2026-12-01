import { describe, it, expect } from 'vitest';
import {
  analyticsQuestionsQuerySchema,
  MAX_QUESTION_ANALYTICS_RANGE_DAYS,
  MAX_QUESTION_ANALYTICS_RANGE_MS,
} from '../analytics';

describe('analyticsQuestionsQuerySchema', () => {
  const validFormId = 'a0000001-1111-2222-3333-444455556666';

  it('accepts valid formId with omitted dates (default 30-day window)', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
    });
    expect(res.success).toBe(true);
  });

  it('rejects non-UUID formId', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: 'not-a-uuid',
    });
    expect(res.success).toBe(false);
  });

  it('accepts a full 365-day date window (both dates supplied)', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2025-01-01T00:00:00.000Z',
      endDate: '2026-01-01T00:00:00.000Z',
    });
    expect(res.success).toBe(true);

    const resInclusiveYear = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
    expect(resInclusiveYear.success).toBe(true);
  });

  it('rejects ranges exceeding 365 days when both dates are supplied', () => {
    const resCalendar = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2025-01-01',
      endDate: '2026-01-02',
    });
    expect(resCalendar.success).toBe(false);
    if (!resCalendar.success) {
      expect(resCalendar.error.issues[0].message).toContain(
        String(MAX_QUESTION_ANALYTICS_RANGE_DAYS)
      );
    }

    const resMsOver = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2025-01-01T00:00:00.000Z',
      endDate: '2026-01-01T00:00:00.001Z',
    });
    expect(resMsOver.success).toBe(false);
  });

  it('accepts startDate within 365 days of now when endDate is omitted', () => {
    const withinWindow = new Date(Date.now() - 364 * 24 * 60 * 60 * 1000).toISOString();
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: withinWindow,
    });
    expect(res.success).toBe(true);
  });

  it('rejects startDate older than 365 days when endDate is omitted', () => {
    const tooOld = new Date(Date.now() - (MAX_QUESTION_ANALYTICS_RANGE_MS + 60_000)).toISOString();
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: tooOld,
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].message).toContain('365 days');
    }
  });

  it('accepts only endDate supplied (uses default 30-day window)', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      endDate: '2024-06-30',
    });
    expect(res.success).toBe(true);
  });

  it('rejects startDate after endDate', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2026-02-01',
      endDate: '2026-01-01',
    });
    expect(res.success).toBe(false);
  });

  it('rejects impossible calendar dates', () => {
    const res = analyticsQuestionsQuerySchema.safeParse({
      formId: validFormId,
      startDate: '2023-02-29',
      endDate: '2023-03-01',
    });
    expect(res.success).toBe(false);
  });
});
