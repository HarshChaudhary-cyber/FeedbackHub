import { useCallback, useState } from 'react';
import {
  API_BASE_URL,
  buildQueryString,
  extractApiErrorMessage,
  getTenantHeaders,
} from './apiBase';

export interface CsvExportOptions {
  endpoint: '/responses/export' | '/analytics/forms/export';
  params?: Record<string, string | number | boolean | undefined | null>;
  fallbackFilename?: string;
}

export function parseContentDispositionFilename(
  headerValue: string | null,
  fallback: string
): string {
  if (!headerValue) return fallback;
  const quotedMatch = headerValue.match(/filename="([^"]+)"/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1];
  }
  const bareMatch = headerValue.match(/filename=([^;\s]+)/i);
  if (bareMatch?.[1]) {
    return bareMatch[1];
  }
  return fallback;
}

/**
 * Downloads a tenant-scoped CSV export endpoint via authenticated fetch + Blob link,
 * ensuring proper HTTP error reporting before saving.
 */
export class CsvExportClient {
  static async download({
    endpoint,
    params = {},
    fallbackFilename = 'feedbackhub-export.csv',
  }: CsvExportOptions): Promise<string> {
    const qs = buildQueryString(params);
    const response = await fetch(`${API_BASE_URL}${endpoint}${qs}`, {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...getTenantHeaders(),
      },
    });

    if (!response.ok) {
      const message = await extractApiErrorMessage(
        response,
        `Failed to export CSV (${response.status})`
      );
      throw new Error(message);
    }

    const blob = await response.blob();
    const filename = parseContentDispositionFilename(
      response.headers.get('Content-Disposition'),
      fallbackFilename
    );

    const objectUrl = window.URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      window.URL.revokeObjectURL(objectUrl);
    }

    return filename;
  }
}

export async function downloadCsvExport(
  options: CsvExportOptions
): Promise<string> {
  return CsvExportClient.download(options);
}

export function useCsvExport() {
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedFilename, setExportedFilename] = useState<string | null>(null);

  const clearStatus = useCallback(() => {
    setExportError(null);
    setExportedFilename(null);
  }, []);

  const triggerExport = useCallback(async (options: CsvExportOptions) => {
    setIsExporting(true);
    setExportError(null);
    setExportedFilename(null);

    try {
      const filename = await CsvExportClient.download(options);
      setExportedFilename(filename);
      return filename;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete CSV export.';
      setExportError(msg);
      return null;
    } finally {
      setIsExporting(false);
    }
  }, []);

  return {
    isExporting,
    exportError,
    exportedFilename,
    triggerExport,
    clearStatus,
  };
}
