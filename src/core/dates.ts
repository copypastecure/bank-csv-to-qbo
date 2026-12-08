import type { InputDateOrder, OutputDateFormat } from './types';

export interface ParsedDate {
  year: number;
  month: number;
  day: number;
  iso: string; // YYYY-MM-DD
  sortKey: number; // YYYYMMDD
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function expandYear(rawYear: number, rawLen: number): number {
  if (rawLen === 4) return rawYear;
  // 2-digit year pivot: 00-69 -> 2000-2069, 70-99 -> 1970-1999
  return rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function buildParsedDate(year: number, month: number, day: number): ParsedDate | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    iso: `${year}-${mm}-${dd}`,
    sortKey: year * 10000 + month * 100 + day,
  };
}

/**
 * Deterministically parses US, EU, ISO, and named-month bank statement dates.
 * Rejects impossible calendar dates (e.g. 02/30/2026, 13/45/2026) instead of rolling over.
 */
export function parseBankDate(raw: string | undefined, order: InputDateOrder = 'auto'): ParsedDate | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();

  if (!cleaned) return null;

  // Strip trailing timestamp if present (e.g. "2026-01-15T14:32:00Z" or "01/15/2026 09:45:12 AM")
  const dateOnly = cleaned.replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*(?:AM|PM|Z|[+-]\d{2}:?\d{2}))?$/i, '').trim();

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const isoMatch = /^(\d{4})[/. -](\d{1,2})[/. -](\d{1,2})$/.exec(dateOnly);
  if (isoMatch) {
    return buildParsedDate(
      Number.parseInt(isoMatch[1], 10),
      Number.parseInt(isoMatch[2], 10),
      Number.parseInt(isoMatch[3], 10),
    );
  }

  // 2. Named month formats:
  //    a) "Jan 15, 2026" / "January 15 2026" / "Jan-15-26"
  const mdyNamed = /^([A-Za-z]{3,9})[\s.-]+(\d{1,2})(?:st|nd|rd|th)?[,\s.-]+(\d{2}|\d{4})$/.exec(dateOnly);
  if (mdyNamed) {
    const month = MONTH_MAP[mdyNamed[1].toLowerCase()];
    if (month) {
      const day = Number.parseInt(mdyNamed[2], 10);
      const year = expandYear(Number.parseInt(mdyNamed[3], 10), mdyNamed[3].length);
      return buildParsedDate(year, month, day);
    }
  }

  //    b) "15 Jan 2026" / "15-Jan-26" / "15 January, 2026"
  const dmyNamed = /^(\d{1,2})(?:st|nd|rd|th)?[\s.-]+([A-Za-z]{3,9})[,\s.-]+(\d{2}|\d{4})$/.exec(dateOnly);
  if (dmyNamed) {
    const month = MONTH_MAP[dmyNamed[2].toLowerCase()];
    if (month) {
      const day = Number.parseInt(dmyNamed[1], 10);
      const year = expandYear(Number.parseInt(dmyNamed[3], 10), dmyNamed[3].length);
      return buildParsedDate(year, month, day);
    }
  }

  //    c) "2026-Jan-15"
  const ymdNamed = /^(\d{4})[\s.-]+([A-Za-z]{3,9})[\s.-]+(\d{1,2})$/.exec(dateOnly);
  if (ymdNamed) {
    const month = MONTH_MAP[ymdNamed[2].toLowerCase()];
    if (month) {
      return buildParsedDate(
        Number.parseInt(ymdNamed[1], 10),
        month,
        Number.parseInt(ymdNamed[3], 10),
      );
    }
  }

  // 3. Numeric slash / dash / dot: A/B/Y or A-B-Y or A.B.Y
  const numericMatch = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(dateOnly);
  if (numericMatch) {
    const a = Number.parseInt(numericMatch[1], 10);
    const sep = numericMatch[2];
    const b = Number.parseInt(numericMatch[3], 10);
    const year = expandYear(Number.parseInt(numericMatch[4], 10), numericMatch[4].length);

    if (order === 'us') {
      return buildParsedDate(year, a, b);
    }
    if (order === 'eu') {
      return buildParsedDate(year, b, a);
    }

    // Auto mode:
    // - Dot-separated numeric dates (e.g. 15.01.2026 or 05.01.2026) are strongly European DD.MM.YYYY
    if (sep === '.') {
      return buildParsedDate(year, b, a);
    }
    // - Unambiguous EU (first number > 12 and second <= 12)
    if (a > 12 && b <= 12) {
      return buildParsedDate(year, b, a);
    }
    // - Default US (MM/DD/YYYY) for ambiguous slash/dash dates
    return buildParsedDate(year, a, b);
  }

  // 4. Compact YYYYMMDD (8 digits)
  const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(dateOnly);
  if (compactMatch) {
    return buildParsedDate(
      Number.parseInt(compactMatch[1], 10),
      Number.parseInt(compactMatch[2], 10),
      Number.parseInt(compactMatch[3], 10),
    );
  }

  return null;
}

export function formatOutputDate(parsed: ParsedDate, format: OutputDateFormat): string {
  const mm = String(parsed.month).padStart(2, '0');
  const dd = String(parsed.day).padStart(2, '0');
  if (format === 'YYYY-MM-DD') {
    return `${parsed.year}-${mm}-${dd}`;
  }
  return `${mm}/${dd}/${parsed.year}`;
}
