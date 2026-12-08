/**
 * Deterministic integer-cent monetary parser and formatter.
 *
 * Uses string-based integer parsing instead of floating-point multiplication
 * so multi-hundred-row bank statements never accumulate binary rounding drift.
 *
 * Supported messy bank formats:
 *  - "$1,234.56", "+$1,234.56", "-$45.20"
 *  - Accounting parentheses: "($45.20)", "( 1,234.56 )"
 *  - Trailing minus sign: "45.20-", "$1,234.56-"
 *  - Trailing DR / CR markers: "45.20 DR" -> -4520, "45.20 CR" -> +4520
 *  - European decimal comma: "1.234,56", "-45,20"
 *  - Extra quotes, currency codes (USD/EUR/GBP/CAD/AUD), NBSP & spaces
 */

export type ParsedMoneyResult =
  | { status: 'empty'; cents: null }
  | { status: 'ok'; cents: number }
  | { status: 'invalid'; cents: null };

export function parseMoneyCents(raw: string | undefined): ParsedMoneyResult {
  if (raw === undefined || raw === null) {
    return { status: 'empty', cents: null };
  }

  // Strip surrounding quotes, NBSP, normal whitespace
  let s = raw
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();

  if (!s || s === '-' || s === '—' || s === '–') {
    // Lone dash or empty cell is treated as empty (common in Debit/Credit columns)
    return { status: 'empty', cents: null };
  }

  let sign = 1;

  // Accounting parentheses: ($45.20) or (45.20)
  const parenMatch = /^\((.*)\)$/.exec(s);
  if (parenMatch) {
    sign = -1;
    s = parenMatch[1].trim();
  }

  // Trailing DR / CR indicators (e.g. "45.20 DR" or "45.20CR")
  const drcrMatch = /^(.*?)\s*(DR|CR)$/i.exec(s);
  if (drcrMatch) {
    s = drcrMatch[1].trim();
    const marker = drcrMatch[2].toUpperCase();
    if (marker === 'DR') sign *= -1;
  }

  // Leading sign before or after currency symbol
  // Remove currency prefixes/suffixes first while preserving signs
  s = s.replace(/\b(USD|EUR|GBP|CAD|AUD|NZD|CHF)\b/gi, '').trim();
  s = s.replace(/[$€£¥]/g, '').trim();

  // Leading + or -
  if (s.startsWith('-')) {
    sign *= -1;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }

  // Trailing minus sign (e.g. "45.20-" or "1,234.56-")
  if (s.endsWith('-')) {
    sign *= -1;
    s = s.slice(0, -1).trim();
  } else if (s.endsWith('+')) {
    s = s.slice(0, -1).trim();
  }

  // Strip internal spaces (e.g. "1 234.56")
  s = s.replace(/\s+/g, '');

  if (!s) {
    return { status: 'invalid', cents: null };
  }

  // Detect European decimal comma format vs US decimal dot format
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // European: 1.234,56 -> 1234.56
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,234.56 -> 1234.56
      s = s.replace(/,/g, '');
    }
  } else if (hasComma && !hasDot) {
    const commaParts = s.split(',');
    if (commaParts.length === 2 && commaParts[1].length <= 2) {
      // Likely European decimal comma e.g. "45,20" or "45,5"
      s = `${commaParts[0]}.${commaParts[1]}`;
    } else if (commaParts.slice(1).every((part) => part.length === 3)) {
      // US thousands separator without cents e.g. "1,200" or "1,200,000"
      s = commaParts.join('');
    } else {
      return { status: 'invalid', cents: null };
    }
  }

  // Validate normalized plain decimal string
  const numMatch = /^(\d+)(?:\.(\d*))?$/.exec(s) ?? /^()\.(\d+)$/.exec(s);
  if (!numMatch) {
    return { status: 'invalid', cents: null };
  }

  const wholePart = numMatch[1] || '0';
  const fracPart = numMatch[2] || '';

  if (wholePart.length > 13) {
    return { status: 'invalid', cents: null };
  }

  const dollars = Number.parseInt(wholePart, 10);
  if (!Number.isSafeInteger(dollars)) {
    return { status: 'invalid', cents: null };
  }

  let centsPart = 0;
  if (fracPart.length === 0) {
    centsPart = 0;
  } else if (fracPart.length === 1) {
    centsPart = Number.parseInt(fracPart, 10) * 10;
  } else if (fracPart.length === 2) {
    centsPart = Number.parseInt(fracPart, 10);
  } else {
    // Deterministic half-away-from-zero rounding for sub-cent precision (e.g. 12.345 -> 12.35)
    const firstTwo = Number.parseInt(fracPart.slice(0, 2), 10);
    const thirdDigit = Number.parseInt(fracPart[2], 10);
    centsPart = thirdDigit >= 5 ? firstTwo + 1 : firstTwo;
  }

  const totalAbsCents = dollars * 100 + centsPart;
  if (!Number.isSafeInteger(totalAbsCents)) {
    return { status: 'invalid', cents: null };
  }

  const signedCents = totalAbsCents === 0 ? 0 : sign * totalAbsCents;
  return { status: 'ok', cents: signedCents };
}

/** Format signed integer cents as plain CSV decimal string, e.g. -4520 -> "-45.20", 0 -> "0.00" */
export function formatCsvDecimal(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${dollars}.${rem.toString().padStart(2, '0')}`;
}

/** Format positive cents for QBO 4-col Credit/Debit cells (blank when 0). */
export function formatCsvPositiveOrBlank(cents: number): string {
  if (cents <= 0) return '';
  return formatCsvDecimal(cents);
}

/** Format cents for display with commas and $ sign, e.g. -4520 -> "-$45.20" */
export function formatDisplayCurrency(cents: number, signed = false): string {
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const formatted = `${dollars.toLocaleString('en-US')}.${rem.toString().padStart(2, '0')}`;
  if (cents < 0) return `-$${formatted}`;
  if (signed && cents > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

/** Format cents for tabular columns without $ prefix, e.g. -4520 -> "-45.20" */
export function formatTabularAmount(cents: number | null): string {
  if (cents === null) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${dollars.toLocaleString('en-US')}.${rem.toString().padStart(2, '0')}`;
}
