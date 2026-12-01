/** @vitest-environment jsdom */
import '../test-setup';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  downloadCsvExport,
  parseContentDispositionFilename,
} from '../utils/csvExport';
import { setActiveCompanySlug } from '../utils/apiBase';

describe('csvExport frontend helper', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = window.URL.createObjectURL;
  const originalRevokeObjectURL = window.URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    setActiveCompanySlug('acme-corp');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.URL.createObjectURL = originalCreateObjectURL;
    window.URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('parses quoted and unquoted Content-Disposition filenames cleanly', () => {
    expect(
      parseContentDispositionFilename(
        'attachment; filename="feedback-responses-csat-2026-03-01.csv"',
        'fallback.csv'
      )
    ).toBe('feedback-responses-csat-2026-03-01.csv');
    expect(
      parseContentDispositionFilename(
        'attachment; filename=raw-export.csv',
        'fallback.csv'
      )
    ).toBe('raw-export.csv');
    expect(parseContentDispositionFilename(null, 'fallback.csv')).toBe(
      'fallback.csv'
    );
  });

  it('downloads CSV blob with tenant header, query filters, and cleans up object URL', async () => {
    const clickSpy = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreateElement(tag);
      if (tag === 'a') {
        el.click = clickSpy;
      }
      return el;
    });

    window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    window.URL.revokeObjectURL = vi.fn();

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: {
        get: (h: string) =>
          h.toLowerCase() === 'content-disposition'
            ? 'attachment; filename="feedback-responses-2026-03-01.csv"'
            : null,
      },
      blob: () => Promise.resolve(new Blob(['Response ID\r\n1'], { type: 'text/csv' })),
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const filename = await downloadCsvExport({
      endpoint: '/responses/export',
      params: { formId: 'f1', status: 'RESOLVED', search: 'latency' },
    });

    expect(filename).toBe('feedback-responses-2026-03-01.csv');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/responses/export?formId=f1&status=RESOLVED&search=latency'),
      expect.objectContaining({
        credentials: 'include',
        headers: { 'x-dev-tenant-slug': 'acme-corp' },
      })
    );
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('throws readable API error when CSV export endpoint fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ message: 'Invalid date range' }),
    }) as unknown as typeof fetch;

    await expect(
      downloadCsvExport({
        endpoint: '/analytics/forms/export',
        params: { startDate: '2026-05-01', endDate: '2026-01-01' },
      })
    ).rejects.toThrow('Invalid date range');
  });
});
