import { describe, it, expect } from 'vitest';
import {
  responseListQuerySchema,
  responseExportQuerySchema,
  responseIdParamSchema,
  analyticsFormsExportQuerySchema,
} from '../responses';

describe('Response Explorer & Export Validation', () => {
  const validUuid = 'a0000001-1111-4222-8333-444455556666';

  it('applies defaults cleanly for empty responseListQuerySchema', () => {
    const parsed = responseListQuerySchema.parse({});
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(20);
    expect(parsed.sortBy).toBe('submittedAt');
    expect(parsed.sortOrder).toBe('desc');
  });

  it('safely parses boolean query strings "true" and "false" without coercion bugs', () => {
    expect(responseListQuerySchema.parse({ isAnonymous: 'true' }).isAnonymous).toBe(true);
    expect(responseListQuerySchema.parse({ isAnonymous: 'false' }).isAnonymous).toBe(false);
    expect(responseListQuerySchema.parse({ isAnonymous: '' }).isAnonymous).toBeUndefined();
    expect(() => responseListQuerySchema.parse({ isAnonymous: 'maybe' })).toThrow();
  });

  it('rejects out-of-bounds pagination, invalid UUIDs, and inverted date ranges', () => {
    expect(() => responseListQuerySchema.parse({ page: 0 })).toThrow();
    expect(() => responseListQuerySchema.parse({ limit: 101 })).toThrow();
    expect(() => responseListQuerySchema.parse({ formId: 'not-a-uuid' })).toThrow();
    expect(() =>
      responseListQuerySchema.parse({ startDate: '2026-02-10', endDate: '2026-02-01' })
    ).toThrow(/startDate must be before or equal to endDate/);
    expect(() =>
      responseListQuerySchema.parse({ startDate: '2023-02-29' })
    ).toThrow(/Invalid date format/);
  });

  it('validates responseIdParamSchema and export schemas', () => {
    expect(responseIdParamSchema.parse(validUuid)).toBe(validUuid);
    expect(() => responseIdParamSchema.parse('bad-id')).toThrow();

    const exportParsed = responseExportQuerySchema.parse({
      formId: validUuid,
      status: 'RESOLVED',
      isAnonymous: 'false',
      search: '  latency  ',
      startDate: '2026-01-01',
      endDate: '2026-01-01',
    });
    expect(exportParsed.search).toBe('latency');
    expect(exportParsed.isAnonymous).toBe(false);

    const formsExport = analyticsFormsExportQuerySchema.parse({
      status: 'PUBLISHED',
      sortBy: 'responseCount',
      sortOrder: 'asc',
    });
    expect(formsExport.status).toBe('PUBLISHED');
    expect(formsExport.sortBy).toBe('responseCount');
  });
});
