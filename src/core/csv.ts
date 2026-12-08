/**
 * Minimal, dependency-free RFC-4180 CSV parser and serializer.
 * Handles UTF-8 BOM, CRLF/LF endings, quoted fields, embedded commas/newlines,
 * escaped double quotes (""), delimiter detection (comma, semicolon, tab),
 * and bank-statement metadata preamble lines before the real table header.
 */

export interface RawCsvRow {
  /** 1-based physical line number where this row begins in the source file. */
  lineNumber: number;
  cells: string[];
}

export interface ParsedBankCsv {
  delimiter: string;
  headerRowNumber: number;
  preambleRowCount: number;
  headers: string[];
  rows: RawCsvRow[];
}

function countDelimiterOutsideQuotes(line: string, delim: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delim) {
      count++;
    }
  }
  return count;
}

export function detectDelimiter(raw: string): string {
  const input = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const sampleLines = input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 15);

  if (sampleLines.length === 0) return ',';

  const candidates = [',', ';', '\t'];
  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => countDelimiterOutsideQuotes(line, delim));
    const maxCount = Math.max(...counts);
    if (maxCount === 0) continue;
    // Prefer delimiter that appears consistently across multiple lines with >= 2 columns
    const nonZero = counts.filter((c) => c > 0);
    const score = nonZero.reduce((sum, c) => sum + c, 0) + nonZero.length * 2;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

export function parseCsvMatrixWithLines(raw: string, delimiter?: string): RawCsvRow[] {
  const input = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const delim = delimiter ?? detectDelimiter(input);
  const rows: RawCsvRow[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let currentLine = 1;
  let rowStartLine = 1;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\r') {
          if (input[i + 1] === '\n') i++;
          currentLine++;
          field += '\n';
        } else if (ch === '\n') {
          currentLine++;
          field += '\n';
        } else {
          field += ch;
        }
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field);
      rows.push({ lineNumber: rowStartLine, cells: row });
      row = [];
      field = '';
      currentLine++;
      rowStartLine = currentLine;
    } else if (ch === '\n') {
      row.push(field);
      rows.push({ lineNumber: rowStartLine, cells: row });
      row = [];
      field = '';
      currentLine++;
      rowStartLine = currentLine;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push({ lineNumber: rowStartLine, cells: row });
  }

  return rows.filter((r) => r.cells.some((c) => c.trim() !== ''));
}

const HEADER_HINT_PATTERNS: RegExp[] = [
  /\b(date|posted|posting|trans(action)?\s*date|booking|value\s*date)\b/i,
  /\b(desc(ription)?|memo|details|merchant|payee|narrative|particulars|name)\b/i,
  /\b(amount|debit|credit|withdrawal|deposit|outflow|inflow|balance|money\s*(in|out))\b/i,
  /\b(type|status|check|ref(erence)?|category)\b/i,
];

function scoreHeaderCandidate(cells: string[]): number {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length < 2) return 0;

  let matchedBuckets = 0;
  for (const pat of HEADER_HINT_PATTERNS) {
    if (nonEmpty.some((c) => pat.test(c))) {
      matchedBuckets++;
    }
  }

  // Penalize rows that look like data (mostly pure numbers/currency or dates)
  const dataLikeCount = nonEmpty.filter(
    (c) => /^[-+($€£]?\d[\d,.]*[)-]?$/.test(c) || /^\d{1,4}[/-]\d{1,2}[/-]\d{2,4}$/.test(c),
  ).length;

  return matchedBuckets * 10 + Math.min(nonEmpty.length, 8) - dataLikeCount * 6;
}

/**
 * Parses a bank CSV, automatically skipping statement metadata preamble lines
 * (e.g. "Account Number,****4821", "Beginning balance,,5000.00") when a clear
 * header row appears within the first 12 non-empty rows.
 */
export function parseBankCsv(raw: string): ParsedBankCsv {
  const delimiter = detectDelimiter(raw);
  const allRows = parseCsvMatrixWithLines(raw, delimiter);

  if (allRows.length === 0) {
    return {
      delimiter,
      headerRowNumber: 1,
      preambleRowCount: 0,
      headers: [],
      rows: [],
    };
  }

  const scanLimit = Math.min(allRows.length, 12);
  let headerIdx = 0;
  let bestScore = scoreHeaderCandidate(allRows[0].cells);

  for (let i = 1; i < scanLimit; i++) {
    const score = scoreHeaderCandidate(allRows[i].cells);
    // Only skip earlier rows if a subsequent row clearly scores higher as a table header
    if (score > bestScore + 4) {
      bestScore = score;
      headerIdx = i;
    }
  }

  const headerRow = allRows[headerIdx];
  // Deduplicate empty or identical header names cleanly for display
  const seen = new Map<string, number>();
  const headers = headerRow.cells.map((rawCell, idx) => {
    const base = rawCell.trim() || `Column ${idx + 1}`;
    const count = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), count);
    return count === 1 ? base : `${base} (${count})`;
  });

  const dataRows = allRows.slice(headerIdx + 1);

  return {
    delimiter,
    headerRowNumber: headerRow.lineNumber,
    preambleRowCount: headerIdx,
    headers,
    rows: dataRows,
  };
}

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function stringifyCsv(headers: string[], rows: string[][]): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\n');
}
