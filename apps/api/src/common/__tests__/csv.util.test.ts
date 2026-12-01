import { describe, it, expect } from 'vitest';
import {
  CSV_UTF8_BOM,
  escapeCsvCell,
  formatCsvRow,
  sanitizeCsvValue,
  sanitizeExportFilename,
} from '../csv.util';

describe('CSV Utilities & Formula Injection Protection', () => {
  it('neutralizes formula injection prefixes =, +, -, @, tab, and CR', () => {
    expect(sanitizeCsvValue('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvValue('+cmd|"/C calc"!A0')).toBe("'+cmd|\"/C calc\"!A0");
    expect(sanitizeCsvValue('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvValue('@SUM(1+1)')).toBe("'@SUM(1+1)");
    expect(sanitizeCsvValue('\t1+1')).toBe("'\t1+1");
    expect(sanitizeCsvValue('\r=cmd')).toBe("'\r=cmd");
    expect(sanitizeCsvValue('   =1+1')).toBe("'   =1+1");
  });

  it('escapes commas, double quotes, newlines, and preserves Unicode cleanly', () => {
    expect(escapeCsvCell('Simple text')).toBe('Simple text');
    expect(escapeCsvCell('Hello, world')).toBe('"Hello, world"');
    expect(escapeCsvCell('He said "Great!"')).toBe('"He said ""Great!"""');
    expect(escapeCsvCell('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
    expect(escapeCsvCell('Très bien — 日本語 🎉')).toBe('Très bien — 日本語 🎉');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('formats RFC 4180 CRLF rows with BOM and safe filenames', () => {
    const row = formatCsvRow(['Col 1', '=danger', 'Quoted "cell"']);
    expect(row).toBe('Col 1,\'=danger,"Quoted ""cell"""\r\n');
    expect(CSV_UTF8_BOM).toBe('\uFEFF');

    const filename = sanitizeExportFilename(
      'Feedback Responses',
      '../../evil"\r\nfile'
    );
    expect(filename).toMatch(/^feedback-responses-evil-file-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
