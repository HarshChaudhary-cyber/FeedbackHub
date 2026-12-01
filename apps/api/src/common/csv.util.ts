/**
 * Shared CSV serialization and formula-injection protection utilities.
 */

export const CSV_UTF8_BOM = '\uFEFF';

/**
 * Sanitizes a raw cell value against CSV / Excel formula injection and applies
 * strict RFC 4180 quoting.
 */
export function sanitizeCsvValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str: string;
  if (value instanceof Date) {
    str = isNaN(value.getTime()) ? '' : value.toISOString();
  } else if (typeof value === 'string') {
    str = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    str = String(value);
  } else {
    str = JSON.stringify(value);
  }

  if (str.length === 0) {
    return '';
  }

  // Neutralize spreadsheet formula injection vectors (=, +, -, @, \t, \r),
  // including when prefixed by leading whitespace.
  if (/^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(str.trimStart())) {
    str = `'${str}`;
  }

  return str;
}

/**
 * Formats and RFC 4180-quotes a single CSV cell safely.
 */
export function escapeCsvCell(value: unknown): string {
  const safe = sanitizeCsvValue(value);
  if (safe.length === 0) {
    return '';
  }

  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }

  return safe;
}

/**
 * Formats an array of cell values into a CRLF-terminated RFC 4180 CSV row.
 */
export function formatCsvRow(cells: unknown[]): string {
  return `${cells.map((cell) => escapeCsvCell(cell)).join(',')}\r\n`;
}

/**
 * Produces a safe ASCII download filename preventing Content-Disposition header injection.
 */
export function sanitizeExportFilename(prefix: string, suffix?: string): string {
  const cleanPrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'export';

  const cleanSuffix = suffix
    ? `-${suffix
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)}`
    : '';

  const dateStamp = new Date().toISOString().slice(0, 10);
  return `${cleanPrefix}${cleanSuffix}-${dateStamp}.csv`;
}
