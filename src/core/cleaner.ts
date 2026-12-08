import { parseBankCsv, stringifyCsv } from './csv';
import { formatOutputDate, parseBankDate } from './dates';
import {
  formatCsvDecimal,
  formatCsvPositiveOrBlank,
  formatDisplayCurrency,
  parseMoneyCents,
} from './money';
import type {
  BalanceCheckSummary,
  CleanOptions,
  CleanResult,
  CleanedRow,
  ColumnMapping,
  ExportFormat,
  MappingRole,
  ReviewFlag,
} from './types';

export const AUDIT_FOOTER_LINE =
  'Verified locally (zero uploads) with CopyPasteCure Bank CSV Cleaner: https://copypastecure.github.io/bank-csv-to-qbo/?src=export_footer_bank_qbo';

export const DEFAULT_CLEAN_OPTIONS: CleanOptions = {
  inputDateOrder: 'auto',
  outputDateFormat: 'MM/DD/YYYY',
  flipSigns: false,
  appendMemo: true,
};

const PENDING_PATTERN =
  /\b(pending|unposted|processing|temp\s*auth|pre-?auth|authorization\s*hold|auth\s*hold|on\s*hold)\b/i;

function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBestHeaderIndex(
  normalizedHeaders: string[],
  used: Set<number>,
  tiers: RegExp[],
): number | null {
  for (const regex of tiers) {
    for (let i = 0; i < normalizedHeaders.length; i++) {
      if (used.has(i)) continue;
      if (regex.test(normalizedHeaders[i])) {
        return i;
      }
    }
  }
  return null;
}

/**
 * Automatically maps messy bank / credit card CSV headers to standard accounting roles.
 */
export function detectColumnMapping(headers: string[]): ColumnMapping {
  const norm = headers.map(normalizeHeader);
  const used = new Set<number>();

  const claim = (tiers: RegExp[]): number | null => {
    const idx = findBestHeaderIndex(norm, used, tiers);
    if (idx !== null) used.add(idx);
    return idx;
  };

  // Prefer Posted/Posting date over generic Date or Transaction Date
  const date = claim([
    /^(posted|posting|post)\s*date$/,
    /^date$/,
    /^(trans(action)?|booking|value|effective|settlement|statement)\s*date$/,
    /\bdate\b/,
  ]);

  // Balance before amount so "Running Balance" is never mistaken for Amount
  const balance = claim([
    /^(running|ending|available|ledger|account|closing)\s*balance$/,
    /^balance$/,
    /\bbalance\b/,
  ]);

  // Separate Debit / Credit columns
  const debit = claim([
    /^(debit|debits|withdrawal|withdrawals|outflow|outflows|money out|paid out|debit amount|charge|charges)$/,
    /\b(debit|withdrawal|outflow)\b/,
  ]);

  const credit = claim([
    /^(credit|credits|deposit|deposits|inflow|inflows|money in|paid in|credit amount)$/,
    /\b(credit|deposit|inflow)\b/,
  ]);

  // Single signed Amount column
  const amount = claim([
    /^(amount|transaction amount|trans amount|net amount|amount usd|usd amount|value|total)$/,
    /\bamount\b/,
  ]);

  // Description
  const description = claim([
    /^(description|transaction description|original description|details|narrative|particulars|activity)$/,
    /\b(description|details|narrative|particulars)\b/,
  ]);

  // Memo / Extended details
  const memo = claim([
    /^(memo|extended details|notes|note|additional info|sub description|comments)$/,
    /\b(memo|notes?)\b/,
  ]);

  // Payee / Merchant
  const payee = claim([
    /^(payee|merchant|merchant name|counterparty|vendor|name)$/,
    /\b(payee|merchant|vendor)\b/,
  ]);

  // Reference / Check number
  const reference = claim([
    /^(reference|ref|ref no|ref number|check number|check no|check|cheque|cheque no|transaction id|fitid|id)$/,
    /\b(reference|check|cheque|fitid)\b/,
  ]);

  // Type / Status
  const type = claim([
    /^(type|transaction type|status|posting status|dr\/cr|debit\/credit|indicator|category)$/,
    /\b(type|status)\b/,
  ]);

  // If no explicit Description column existed, promote Payee or Memo to Description
  let finalDescription = description;
  let finalPayee = payee;
  let finalMemo = memo;

  if (finalDescription === null && finalPayee !== null) {
    finalDescription = finalPayee;
    finalPayee = null;
  } else if (finalDescription === null && finalMemo !== null) {
    finalDescription = finalMemo;
    finalMemo = null;
  }

  return {
    date,
    description: finalDescription,
    memo: finalMemo,
    payee: finalPayee,
    reference,
    amount,
    debit,
    credit,
    balance,
    type,
  };
}

export function cleanText(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/^"+|"+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministically extracts a clean Payee label from a raw bank description
 * when no dedicated Payee column is present (used for Xero Statement CSV).
 */
export function derivePayeeFromDescription(description: string): string {
  const cleaned = cleanText(description);
  if (!cleaned) return '';

  let payee = cleaned
    .replace(
      /^(pending\s*[-:]?\s*|pos\s+debit\s+|debit\s+card\s+purchase\s+|ach\s+(debit|credit)\s+|checkcard\s+\d*\s*|purchase\s+authorized\s+on\s+\d{2}\/\d{2}\s+)/i,
      '',
    )
    .trim();

  // Split at common bank memo/store delimiters
  const splitParts = payee.split(/\s+(?:—|--|\|)\s+|\*/);
  if (splitParts[0] && splitParts[0].trim().length >= 2) {
    payee = splitParts[0].trim();
  }

  // Strip trailing store/reference numbers like "#0412" or "5541" or "INV-204"
  payee = payee
    .replace(/\s+#\d+.*$/i, '')
    .replace(/\s+inv[-#]?\d+.*$/i, '')
    .replace(/\s+\d{4,}$/i, '')
    .trim();

  return (payee || cleaned).slice(0, 60);
}

function getCell(cells: string[], idx: number | null): string {
  if (idx === null || idx < 0 || idx >= cells.length) return '';
  return cells[idx] ?? '';
}

function mergeMapping(auto: ColumnMapping, overrides?: Partial<ColumnMapping>): ColumnMapping {
  if (!overrides) return { ...auto };
  const merged: ColumnMapping = { ...auto };
  const roles: MappingRole[] = [
    'date',
    'description',
    'memo',
    'payee',
    'reference',
    'amount',
    'debit',
    'credit',
    'balance',
    'type',
  ];
  for (const role of roles) {
    if (role in overrides) {
      merged[role] = overrides[role] ?? null;
    }
  }
  return merged;
}

export function cleanBankCsv(
  rawCsv: string,
  fileName: string,
  options: CleanOptions = DEFAULT_CLEAN_OPTIONS,
): CleanResult {
  const parsed = parseBankCsv(rawCsv);
  const autoMapping = detectColumnMapping(parsed.headers);
  const activeMapping = mergeMapping(autoMapping, options.mapping);
  const overrides = options.includeOverrides ?? {};

  const rows: CleanedRow[] = [];
  const allFlags: ReviewFlag[] = [];

  for (let i = 0; i < parsed.rows.length; i++) {
    const src = parsed.rows[i];
    const rowFlags: ReviewFlag[] = [];

    const rawDate = getCell(src.cells, activeMapping.date).trim();
    const rawDesc = getCell(src.cells, activeMapping.description);
    const rawMemo = getCell(src.cells, activeMapping.memo);
    const rawPayee = getCell(src.cells, activeMapping.payee);
    const rawRef = getCell(src.cells, activeMapping.reference);
    const rawType = getCell(src.cells, activeMapping.type);
    const rawAmount = getCell(src.cells, activeMapping.amount);
    const rawDebit = getCell(src.cells, activeMapping.debit);
    const rawCredit = getCell(src.cells, activeMapping.credit);
    const rawBalance = getCell(src.cells, activeMapping.balance);

    const cleanedDescBase = cleanText(rawDesc);
    const cleanedMemo = cleanText(rawMemo);
    const cleanedType = cleanText(rawType);
    const cleanedRef = cleanText(rawRef);

    let description = cleanedDescBase;
    if (
      options.appendMemo &&
      cleanedMemo &&
      !cleanedDescBase.toLowerCase().includes(cleanedMemo.toLowerCase())
    ) {
      description = cleanedDescBase ? `${cleanedDescBase} — ${cleanedMemo}` : cleanedMemo;
    }

    const payee = cleanText(rawPayee) || derivePayeeFromDescription(cleanedDescBase || description);

    // 1. Pending check
    const isPending =
      PENDING_PATTERN.test(cleanedType) ||
      PENDING_PATTERN.test(rawDate) ||
      PENDING_PATTERN.test(cleanedDescBase) ||
      PENDING_PATTERN.test(cleanedMemo);

    // 2. Date parsing
    const parsedDate = parseBankDate(rawDate, options.inputDateOrder);
    let hasDateError = false;
    if (!parsedDate) {
      hasDateError = true;
      rowFlags.push({
        id: `date-${i}`,
        rowIndex: i,
        sourceRowNumber: src.lineNumber,
        code: 'invalid_date',
        severity: 'error',
        title: 'Unparseable date',
        detail: rawDate
          ? `Could not parse "${rawDate}" as a valid calendar date (check month/day order or fix typo in source CSV).`
          : 'Date cell is blank. QuickBooks and Xero require a valid date on every imported row.',
        canToggleInclude: false,
      });
    }

    // 3. Amount parsing (integer cents)
    let rawAmountCents: number | null = null;
    let hasAmountError = false;
    let amountErrorDetail = '';

    const hasAmountCol = activeMapping.amount !== null;
    const hasDebitOrCreditCol = activeMapping.debit !== null || activeMapping.credit !== null;

    const parsedAmt = hasAmountCol ? parseMoneyCents(rawAmount) : { status: 'empty' as const, cents: null };

    if (hasAmountCol && parsedAmt.status === 'ok') {
      rawAmountCents = parsedAmt.cents;
    } else if (hasAmountCol && parsedAmt.status === 'invalid') {
      hasAmountError = true;
      amountErrorDetail = `Could not parse Amount "${rawAmount.trim()}" into a valid currency amount.`;
    } else if (hasDebitOrCreditCol) {
      const parsedDebit =
        activeMapping.debit !== null
          ? parseMoneyCents(rawDebit)
          : { status: 'empty' as const, cents: null };
      const parsedCredit =
        activeMapping.credit !== null
          ? parseMoneyCents(rawCredit)
          : { status: 'empty' as const, cents: null };

      if (parsedDebit.status === 'invalid' || parsedCredit.status === 'invalid') {
        hasAmountError = true;
        amountErrorDetail = `Unparseable Debit ("${rawDebit.trim()}") or Credit ("${rawCredit.trim()}") value.`;
      } else if (parsedDebit.status === 'empty' && parsedCredit.status === 'empty') {
        hasAmountError = true;
        amountErrorDetail = 'Both Debit and Credit cells are blank on this row.';
      } else if (
        parsedDebit.status === 'ok' &&
        parsedCredit.status === 'ok' &&
        parsedDebit.cents !== 0 &&
        parsedCredit.cents !== 0
      ) {
        hasAmountError = true;
        amountErrorDetail = `Both Debit (${rawDebit.trim()}) and Credit (${rawCredit.trim()}) are non-zero on the same row — verify manually.`;
      } else {
        const creditMag = parsedCredit.status === 'ok' ? Math.abs(parsedCredit.cents) : 0;
        const debitMag = parsedDebit.status === 'ok' ? Math.abs(parsedDebit.cents) : 0;
        rawAmountCents = creditMag - debitMag;
      }
    } else {
      hasAmountError = true;
      amountErrorDetail = hasAmountCol
        ? 'Amount cell is blank.'
        : 'No Amount, Debit, or Credit column is mapped.';
    }

    if (hasAmountError) {
      rowFlags.push({
        id: `amt-${i}`,
        rowIndex: i,
        sourceRowNumber: src.lineNumber,
        code: 'invalid_amount',
        severity: 'error',
        title: 'Unparseable or missing amount',
        detail: amountErrorDetail,
        canToggleInclude: false,
      });
    }

    const amountCents =
      rawAmountCents === null
        ? null
        : options.flipSigns
          ? rawAmountCents === 0
            ? 0
            : -rawAmountCents
          : rawAmountCents;

    // 4. Running balance parsing (optional)
    const parsedBal = activeMapping.balance !== null ? parseMoneyCents(rawBalance) : { status: 'empty' as const, cents: null };
    const balanceCents = parsedBal.status === 'ok' ? parsedBal.cents : null;

    const hasParseError = hasDateError || hasAmountError;

    // Pending flag (after parse check so we know if row can be toggled)
    if (isPending) {
      rowFlags.push({
        id: `pending-${i}`,
        rowIndex: i,
        sourceRowNumber: src.lineNumber,
        code: 'pending',
        severity: 'warning',
        title: 'Pending / unposted transaction',
        detail:
          'Marked as Pending or temporary authorization. Excluded by default so it does not double-post once settled.',
        canToggleInclude: !hasParseError,
      });
    }

    rows.push({
      rowIndex: i,
      sourceRowNumber: src.lineNumber,
      rawDate,
      isoDate: parsedDate ? parsedDate.iso : null,
      formattedDate: parsedDate ? formatOutputDate(parsedDate, options.outputDateFormat) : rawDate,
      dateSortKey: parsedDate ? parsedDate.sortKey : 0,
      rawDescription: rawDesc,
      description,
      payee,
      reference: cleanedRef,
      typeRaw: cleanedType,
      amountCents,
      rawAmountCents,
      balanceCents,
      isPending,
      isDuplicate: false,
      duplicateOfRowNumber: null,
      hasParseError,
      hasBalanceGap: false,
      flags: rowFlags,
      included: !hasParseError && !isPending,
    });
  }

  // 5. Suspected duplicate detection (same normalized date + same integer cents + same normalized description)
  const seenTxKeys = new Map<string, number>();
  for (const row of rows) {
    if (row.hasParseError || row.isoDate === null || row.amountCents === null) continue;
    const descKey = row.description.toLowerCase().replace(/\s+/g, ' ').trim();
    const txKey = `${row.isoDate}|${row.amountCents}|${descKey}`;
    const firstSourceRow = seenTxKeys.get(txKey);
    if (firstSourceRow !== undefined) {
      row.isDuplicate = true;
      row.duplicateOfRowNumber = firstSourceRow;
      row.included = false; // Safely excluded by default until human clicks Keep
      row.flags.push({
        id: `dup-${row.rowIndex}`,
        rowIndex: row.rowIndex,
        sourceRowNumber: row.sourceRowNumber,
        code: 'duplicate',
        severity: 'warning',
        title: 'Suspected duplicate transaction',
        detail: `Same date (${row.formattedDate}), amount (${formatDisplayCurrency(row.amountCents, true)}), and description as CSV row ${firstSourceRow}. Excluded by default — click Keep if legitimate.`,
        canToggleInclude: true,
      });
    } else {
      seenTxKeys.set(txKey, row.sourceRowNumber);
    }
  }

  // 6. Running balance continuity check (when Balance column is mapped)
  const balanceCheck = verifyRunningBalances(rows, activeMapping.balance !== null);

  // 7. Apply user inclusion overrides (never allow including rows with fatal parse errors)
  for (const row of rows) {
    if (row.hasParseError) {
      row.included = false;
    } else if (row.rowIndex in overrides) {
      row.included = Boolean(overrides[row.rowIndex]);
    }
    for (const f of row.flags) {
      allFlags.push(f);
    }
  }

  // 8. Compute deterministic integer-cent KPI stats over included exportable rows
  let exportableRows = 0;
  let totalInflowCents = 0;
  let totalOutflowCents = 0;

  for (const row of rows) {
    if (row.included && row.amountCents !== null && row.isoDate !== null) {
      exportableRows++;
      if (row.amountCents > 0) {
        totalInflowCents += row.amountCents;
      } else if (row.amountCents < 0) {
        totalOutflowCents += Math.abs(row.amountCents);
      }
    }
  }

  const flaggedRows = rows.filter((r) => r.flags.length > 0).length;
  const duplicateCount = allFlags.filter((f) => f.code === 'duplicate').length;
  const parseErrorCount = allFlags.filter(
    (f) => f.code === 'invalid_date' || f.code === 'invalid_amount',
  ).length;
  const pendingCount = allFlags.filter((f) => f.code === 'pending').length;
  const balanceGapCount = allFlags.filter((f) => f.code === 'balance_gap').length;

  return {
    fileName,
    delimiter: parsed.delimiter,
    headerRowNumber: parsed.headerRowNumber,
    preambleRowCount: parsed.preambleRowCount,
    headers: parsed.headers,
    autoMapping,
    activeMapping,
    rows,
    flags: allFlags,
    balanceCheck,
    stats: {
      totalSourceRows: rows.length,
      exportableRows,
      excludedRows: rows.length - exportableRows,
      flaggedRows,
      duplicateCount,
      parseErrorCount,
      pendingCount,
      balanceGapCount,
      totalInflowCents,
      totalOutflowCents,
      netChangeCents: totalInflowCents - totalOutflowCents,
    },
  };
}

function verifyRunningBalances(
  rows: CleanedRow[],
  hasBalanceColumn: boolean,
): BalanceCheckSummary {
  if (!hasBalanceColumn) {
    return {
      hasBalanceColumn: false,
      direction: 'unknown',
      checkedTransitions: 0,
      gapCount: 0,
      likelySignInverted: false,
    };
  }

  // Only inspect non-pending rows that have both a valid amount and a valid running balance
  const chain = rows.filter(
    (r) => !r.isPending && r.amountCents !== null && r.balanceCents !== null,
  );

  if (chain.length < 2) {
    return {
      hasBalanceColumn: true,
      direction: 'unknown',
      checkedTransitions: 0,
      gapCount: 0,
      likelySignInverted: false,
    };
  }

  // Determine chronological direction using dates + balance match score
  let dateAsc = 0;
  let dateDesc = 0;
  let ascPlusMatches = 0;
  let ascMinusMatches = 0;
  let descPlusMatches = 0;
  let descMinusMatches = 0;

  for (let i = 1; i < chain.length; i++) {
    const prev = chain[i - 1];
    const curr = chain[i];

    if (prev.dateSortKey > 0 && curr.dateSortKey > 0) {
      if (curr.dateSortKey > prev.dateSortKey) dateAsc++;
      else if (curr.dateSortKey < prev.dateSortKey) dateDesc++;
    }

    const prevBal = prev.balanceCents!;
    const currBal = curr.balanceCents!;
    const prevAmt = prev.amountCents!;
    const currAmt = curr.amountCents!;

    if (prevBal + currAmt === currBal) ascPlusMatches++;
    if (prevBal - currAmt === currBal) ascMinusMatches++;
    if (currBal + prevAmt === prevBal) descPlusMatches++;
    if (currBal - prevAmt === prevBal) descMinusMatches++;
  }

  let direction: 'ascending' | 'descending';
  if (dateAsc > dateDesc) {
    direction = 'ascending';
  } else if (dateDesc > dateAsc) {
    direction = 'descending';
  } else {
    const ascScore = Math.max(ascPlusMatches, ascMinusMatches);
    const descScore = Math.max(descPlusMatches, descMinusMatches);
    direction = descScore > ascScore ? 'descending' : 'ascending';
  }

  const stdMatches = direction === 'ascending' ? ascPlusMatches : descPlusMatches;
  const invMatches = direction === 'ascending' ? ascMinusMatches : descMinusMatches;
  const likelySignInverted = invMatches > stdMatches && invMatches >= 2;

  let gapCount = 0;
  const transitions = chain.length - 1;

  for (let i = 1; i < chain.length; i++) {
    const prev = chain[i - 1];
    const curr = chain[i];

    if (direction === 'ascending') {
      const expected = prev.balanceCents! + curr.amountCents!;
      const actual = curr.balanceCents!;
      if (expected !== actual) {
        const diff = actual - expected;
        gapCount++;
        curr.hasBalanceGap = true;
        curr.flags.push({
          id: `bal-${curr.rowIndex}`,
          rowIndex: curr.rowIndex,
          sourceRowNumber: curr.sourceRowNumber,
          code: 'balance_gap',
          severity: 'error',
          title: 'Running balance discontinuity',
          detail: `From row ${prev.sourceRowNumber} (${formatDisplayCurrency(prev.balanceCents!)}) + amount (${formatDisplayCurrency(curr.amountCents!, true)}) expected ${formatDisplayCurrency(expected)}, but CSV shows ${formatDisplayCurrency(actual)} (${formatDisplayCurrency(diff, true)} gap).`,
          canToggleInclude: false,
        });
      }
    } else {
      // Descending (newest first): curr is older, prev is newer
      const expectedPrev = curr.balanceCents! + prev.amountCents!;
      const actualPrev = prev.balanceCents!;
      if (expectedPrev !== actualPrev) {
        const diff = actualPrev - expectedPrev;
        gapCount++;
        prev.hasBalanceGap = true;
        prev.flags.push({
          id: `bal-${prev.rowIndex}`,
          rowIndex: prev.rowIndex,
          sourceRowNumber: prev.sourceRowNumber,
          code: 'balance_gap',
          severity: 'error',
          title: 'Running balance discontinuity',
          detail: `From older row ${curr.sourceRowNumber} (${formatDisplayCurrency(curr.balanceCents!)}) + row ${prev.sourceRowNumber} amount (${formatDisplayCurrency(prev.amountCents!, true)}) expected ${formatDisplayCurrency(expectedPrev)}, but CSV shows ${formatDisplayCurrency(actualPrev)} (${formatDisplayCurrency(diff, true)} gap).`,
          canToggleInclude: false,
        });
      }
    }
  }

  return {
    hasBalanceColumn: true,
    direction,
    checkedTransitions: transitions,
    gapCount,
    likelySignInverted,
  };
}

export function getExportableRows(result: CleanResult): CleanedRow[] {
  return result.rows.filter((r) => r.included && r.isoDate !== null && r.amountCents !== null);
}

export function exportCleanedCsv(result: CleanResult, format: ExportFormat): string {
  const rows = getExportableRows(result);

  if (format === 'qbo-3col') {
    const headers = ['Date', 'Description', 'Amount'];
    const data = rows.map((r) => [
      r.formattedDate,
      r.description,
      formatCsvDecimal(r.amountCents!),
    ]);
    return stringifyCsv(headers, data);
  }

  if (format === 'qbo-4col') {
    const headers = ['Date', 'Description', 'Credit', 'Debit'];
    const data = rows.map((r) => {
      const amt = r.amountCents!;
      return [
        r.formattedDate,
        r.description,
        amt > 0 ? formatCsvPositiveOrBlank(amt) : '',
        amt < 0 ? formatCsvPositiveOrBlank(Math.abs(amt)) : '',
      ];
    });
    return stringifyCsv(headers, data);
  }

  // Xero Statement CSV
  const headers = ['Date', 'Amount', 'Payee', 'Description', 'Reference'];
  const data = rows.map((r) => [
    r.formattedDate,
    formatCsvDecimal(r.amountCents!),
    r.payee,
    r.description,
    r.reference,
  ]);
  return stringifyCsv(headers, data);
}

export function formatExportLabel(format: ExportFormat): string {
  if (format === 'qbo-3col') return 'QuickBooks Online 3-Column CSV (Date, Description, Amount)';
  if (format === 'qbo-4col') return 'QuickBooks Online 4-Column CSV (Date, Description, Credit, Debit)';
  return 'Xero Statement CSV (Date, Amount, Payee, Description, Reference)';
}

export function exportAuditSummary(
  result: CleanResult,
  format: ExportFormat,
  options: CleanOptions,
): string {
  const colName = (idx: number | null): string =>
    idx === null ? '(not mapped)' : `${result.headers[idx] ?? `Col ${idx + 1}`} [col ${idx + 1}]`;

  const lines: string[] = [
    'BANK CSV TO QUICKBOOKS / XERO — LOCAL AUDIT SUMMARY',
    '===================================================',
    `Source file:             ${result.fileName}`,
    `Output format:           ${formatExportLabel(format)}`,
    `Output date format:      ${options.outputDateFormat}`,
    `Sign orientation:        ${options.flipSigns ? 'Inverted (+/- flipped)' : 'Standard (as parsed)'}`,
    `Header line in CSV:      Row ${result.headerRowNumber}${result.preambleRowCount > 0 ? ` (${result.preambleRowCount} preamble line(s) skipped)` : ''}`,
    '',
    'COLUMN MAPPING',
    '--------------',
    `Date:        ${colName(result.activeMapping.date)}`,
    `Description: ${colName(result.activeMapping.description)}`,
    `Memo:        ${colName(result.activeMapping.memo)}`,
    `Payee:       ${colName(result.activeMapping.payee)}`,
    `Reference:   ${colName(result.activeMapping.reference)}`,
    `Amount:      ${colName(result.activeMapping.amount)}`,
    `Debit:       ${colName(result.activeMapping.debit)}`,
    `Credit:      ${colName(result.activeMapping.credit)}`,
    `Balance:     ${colName(result.activeMapping.balance)}`,
    `Type/Status: ${colName(result.activeMapping.type)}`,
    '',
    'EXPORT TOTALS (INTEGER-CENT VERIFIED)',
    '-------------------------------------',
    `Total source rows:       ${result.stats.totalSourceRows}`,
    `Exportable clean rows:   ${result.stats.exportableRows}`,
    `Excluded rows:           ${result.stats.excludedRows}`,
    `Flagged items:           ${result.flags.length} (${result.stats.duplicateCount} duplicate, ${result.stats.parseErrorCount} parse error, ${result.stats.pendingCount} pending, ${result.stats.balanceGapCount} balance gap)`,
    `Total inflows (+):       ${formatDisplayCurrency(result.stats.totalInflowCents)}`,
    `Total outflows (-):      ${formatDisplayCurrency(-result.stats.totalOutflowCents)}`,
    `Net exported change:     ${formatDisplayCurrency(result.stats.netChangeCents, true)}`,
  ];

  if (result.balanceCheck.hasBalanceColumn) {
    lines.push(
      `Running balance check:   ${result.balanceCheck.gapCount === 0 ? 'PASS' : `${result.balanceCheck.gapCount} GAP(S) DETECTED`} (${result.balanceCheck.checkedTransitions} transitions, ${result.balanceCheck.direction})`,
    );
  } else {
    lines.push('Running balance check:   Skipped (no Running Balance column mapped)');
  }

  if (result.flags.length > 0) {
    lines.push('', 'HUMAN REVIEW QUEUE', '------------------');
    for (const f of result.flags) {
      const row = result.rows[f.rowIndex];
      const status = row?.included ? 'INCLUDED' : 'EXCLUDED';
      lines.push(
        `[${f.severity.toUpperCase()} · ${f.code.toUpperCase()} · ${status}] Row ${f.sourceRowNumber}: ${f.title} — ${f.detail}`,
      );
    }
  } else {
    lines.push('', 'HUMAN REVIEW QUEUE', '------------------', '0 issues flagged.');
  }

  lines.push(
    '',
    'PRE-IMPORT CHECKLIST',
    '--------------------',
    '1. Verify sign convention in preview: expenses/charges should be negative (or in Debit for QBO 4-Column) and deposits/payments positive.',
    '2. Resolve any Running Balance discontinuities or parse errors in your source bank export before reconciling.',
    '3. In QuickBooks Online: Transactions -> Bank transactions -> Upload from file -> pick matching 3-column or 4-column layout.',
    '4. In Xero: Accounting -> Bank accounts -> Manage Account -> Import a Statement -> upload the Xero Statement CSV.',
    '',
    AUDIT_FOOTER_LINE,
  );

  return lines.join('\n');
}
