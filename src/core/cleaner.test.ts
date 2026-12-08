import { describe, expect, it } from 'vitest';
import {
  AUDIT_FOOTER_LINE,
  DEFAULT_CLEAN_OPTIONS,
  cleanBankCsv,
  detectColumnMapping,
  exportAuditSummary,
  exportCleanedCsv,
} from './cleaner';
import { parseBankCsv } from './csv';
import { formatOutputDate, parseBankDate } from './dates';
import { formatCsvDecimal, parseMoneyCents } from './money';
import { SAMPLE_BANK_CSV, SAMPLE_FILE_NAME } from '../data/sampleFixture';

describe('parseMoneyCents (deterministic integer cents)', () => {
  it('parses standard, parenthesized, trailing-minus, and messy quoted amounts accurately', () => {
    expect(parseMoneyCents('$1,234.56')).toEqual({ status: 'ok', cents: 123456 });
    expect(parseMoneyCents('($45.20)')).toEqual({ status: 'ok', cents: -4520 });
    expect(parseMoneyCents('( $1,450.00 )')).toEqual({ status: 'ok', cents: -145000 });
    expect(parseMoneyCents('45.20-')).toEqual({ status: 'ok', cents: -4520 });
    expect(parseMoneyCents('"$1,234.56-"')).toEqual({ status: 'ok', cents: -123456 });
    expect(parseMoneyCents('+$945.25')).toEqual({ status: 'ok', cents: 94525 });
    expect(parseMoneyCents('19.99')).toEqual({ status: 'ok', cents: 1999 });
    expect(parseMoneyCents('45.20 DR')).toEqual({ status: 'ok', cents: -4520 });
    expect(parseMoneyCents('45.20 CR')).toEqual({ status: 'ok', cents: 4520 });
    expect(parseMoneyCents('€1.234,56')).toEqual({ status: 'ok', cents: 123456 });
    expect(parseMoneyCents('0.00')).toEqual({ status: 'ok', cents: 0 });
  });

  it('distinguishes empty cells from unparseable garbage', () => {
    expect(parseMoneyCents('')).toEqual({ status: 'empty', cents: null });
    expect(parseMoneyCents('   ')).toEqual({ status: 'empty', cents: null });
    expect(parseMoneyCents('—')).toEqual({ status: 'empty', cents: null });
    expect(parseMoneyCents('TBD')).toEqual({ status: 'invalid', cents: null });
    expect(parseMoneyCents('$12.3.4')).toEqual({ status: 'invalid', cents: null });
  });

  it('formats integer cents without floating-point artifacts', () => {
    expect(formatCsvDecimal(-4520)).toBe('-45.20');
    expect(formatCsvDecimal(123456)).toBe('1234.56');
    expect(formatCsvDecimal(0)).toBe('0.00');
  });
});

describe('parseBankDate & formatOutputDate', () => {
  it('parses US, EU, ISO, and named-month dates and formats to MM/DD/YYYY or YYYY-MM-DD', () => {
    const iso = parseBankDate('2026-01-15T10:20:00Z', 'auto');
    expect(iso?.iso).toBe('2026-01-15');
    expect(formatOutputDate(iso!, 'MM/DD/YYYY')).toBe('01/15/2026');
    expect(formatOutputDate(iso!, 'YYYY-MM-DD')).toBe('2026-01-15');

    expect(parseBankDate('1/14/26', 'auto')?.iso).toBe('2026-01-14');
    expect(parseBankDate('Jan 09, 2026', 'auto')?.iso).toBe('2026-01-09');
    expect(parseBankDate('15 Jan 2026', 'auto')?.iso).toBe('2026-01-15');
    expect(parseBankDate('28/01/2026', 'auto')?.iso).toBe('2026-01-28');
    expect(parseBankDate('05.01.2026', 'auto')?.iso).toBe('2026-01-05');
    expect(parseBankDate('05/01/2026', 'eu')?.iso).toBe('2026-01-05');
    expect(parseBankDate('05/01/2026', 'us')?.iso).toBe('2026-05-01');
  });

  it('strictly rejects impossible calendar dates instead of rolling over', () => {
    expect(parseBankDate('02/30/2026', 'auto')).toBeNull();
    expect(parseBankDate('2026-02-29', 'auto')).toBeNull(); // 2026 is not a leap year
    expect(parseBankDate('2024-02-29', 'auto')?.iso).toBe('2024-02-29'); // 2024 is a leap year
    expect(parseBankDate('13/45/2026', 'auto')).toBeNull();
    expect(parseBankDate('Pending', 'auto')).toBeNull();
  });
});

describe('parseBankCsv & detectColumnMapping', () => {
  it('skips bank statement metadata preamble lines and preserves accurate 1-based line numbers', () => {
    const csv = [
      'Account Number,****4821',
      'Statement Period,01/01/2026 - 01/31/2026',
      'Beginning Balance,"$5,000.00"',
      'Posted Date,Description,Debit,Credit,Running Balance',
      '01/05/2026,"ACME, INC.",45.20,,"4,954.80"',
    ].join('\n');

    const parsed = parseBankCsv(csv);
    expect(parsed.preambleRowCount).toBe(3);
    expect(parsed.headerRowNumber).toBe(4);
    expect(parsed.headers).toEqual(['Posted Date', 'Description', 'Debit', 'Credit', 'Running Balance']);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].lineNumber).toBe(5);
    expect(parsed.rows[0].cells[1]).toBe('ACME, INC.');

    const map = detectColumnMapping(parsed.headers);
    expect(map.date).toBe(0);
    expect(map.description).toBe(1);
    expect(map.debit).toBe(2);
    expect(map.credit).toBe(3);
    expect(map.balance).toBe(4);
    expect(map.amount).toBeNull();
  });

  it('supports semicolon-delimited European bank CSVs and manual column overrides', () => {
    const csv = [
      'Booking;TextCol;ValCol',
      '15.01.2026;BERLIN CAFE;-12,50',
      '16.01.2026;CLIENT WIRE;1.250,00',
    ].join('\n');

    const result = cleanBankCsv(csv, 'eu-bank.csv', {
      ...DEFAULT_CLEAN_OPTIONS,
      mapping: {
        date: 0,
        description: 1,
        amount: 2,
      },
    });
    expect(result.delimiter).toBe(';');
    expect(result.stats.exportableRows).toBe(2);
    expect(result.rows[0].formattedDate).toBe('01/15/2026');
    expect(result.rows[0].amountCents).toBe(-1250);
    expect(result.rows[1].amountCents).toBe(125000);
  });
});

describe('cleanBankCsv on built-in 28-row MOCK SAMPLE DATA', () => {
  it('catches all 4 high-risk flag categories and computes exact integer-cent totals', () => {
    const result = cleanBankCsv(SAMPLE_BANK_CSV, SAMPLE_FILE_NAME, DEFAULT_CLEAN_OPTIONS);

    expect(result.stats.totalSourceRows).toBe(28);
    expect(result.stats.duplicateCount).toBe(1);
    expect(result.stats.parseErrorCount).toBe(1);
    expect(result.stats.pendingCount).toBe(2);
    expect(result.stats.balanceGapCount).toBe(1);
    expect(result.flags).toHaveLength(5);

    // 28 source rows minus 1 duplicate, 1 bad date, 2 pending = 24 exportable rows
    expect(result.stats.exportableRows).toBe(24);
    expect(result.stats.excludedRows).toBe(4);

    // Verify messy whitespace cleanup on Row 1
    expect(result.rows[0].description).toBe('STRIPE TRANSFER MOCK SAMPLE — Settlement batch 101');
    expect(result.rows[0].amountCents).toBe(425000);

    // Verify parentheses negative & trailing minus
    expect(result.rows[1].amountCents).toBe(-312045);
    expect(result.rows[2].amountCents).toBe(-18999);

    // Verify duplicate detection (rowIndex 12 duplicates rowIndex 11)
    expect(result.rows[12].isDuplicate).toBe(true);
    expect(result.rows[12].duplicateOfRowNumber).toBe(13); // 1-based line in CSV
    expect(result.rows[12].included).toBe(false);

    // Verify balance gap of -$42.50 at FEDEX OFFICE SHIPPING (rowIndex 18)
    expect(result.rows[18].hasBalanceGap).toBe(true);
    expect(result.balanceCheck.direction).toBe('ascending');
    expect(result.balanceCheck.gapCount).toBe(1);
    expect(result.balanceCheck.likelySignInverted).toBe(false);
    expect(result.rows[18].flags[0].detail).toContain('-$42.50 gap');

    // Verify invalid calendar date (02/30/2026) at rowIndex 24
    expect(result.rows[24].hasParseError).toBe(true);
    expect(result.rows[24].included).toBe(false);

    // Verify 2 pending rows at rowIndex 26 & 27
    expect(result.rows[26].isPending).toBe(true);
    expect(result.rows[27].isPending).toBe(true);
    expect(result.rows[26].included).toBe(false);
    expect(result.rows[27].included).toBe(false);
  });

  it('exports valid QuickBooks 3-Col, QuickBooks 4-Col, and Xero Statement CSVs', () => {
    const result = cleanBankCsv(SAMPLE_BANK_CSV, SAMPLE_FILE_NAME, {
      ...DEFAULT_CLEAN_OPTIONS,
      outputDateFormat: 'YYYY-MM-DD',
    });

    // QBO 3-Col
    const qbo3 = exportCleanedCsv(result, 'qbo-3col').split('\n');
    expect(qbo3[0]).toBe('Date,Description,Amount');
    expect(qbo3).toHaveLength(25); // 1 header + 24 rows
    expect(qbo3[1]).toBe('2026-01-02,STRIPE TRANSFER MOCK SAMPLE — Settlement batch 101,4250.00');
    expect(qbo3[2]).toBe('2026-01-03,GUSTO PAYROLL 5541 — Biweekly staff,-3120.45');

    // QBO 4-Col
    const qbo4 = exportCleanedCsv(result, 'qbo-4col').split('\n');
    expect(qbo4[0]).toBe('Date,Description,Credit,Debit');
    expect(qbo4[1]).toBe('2026-01-02,STRIPE TRANSFER MOCK SAMPLE — Settlement batch 101,4250.00,');
    expect(qbo4[2]).toBe('2026-01-03,GUSTO PAYROLL 5541 — Biweekly staff,,3120.45');

    // Xero Statement CSV
    const xero = exportCleanedCsv(result, 'xero').split('\n');
    expect(xero[0]).toBe('Date,Amount,Payee,Description,Reference');
    expect(xero[1]).toBe(
      '2026-01-02,4250.00,STRIPE TRANSFER MOCK SAMPLE,STRIPE TRANSFER MOCK SAMPLE — Settlement batch 101,ACH-9001',
    );
  });

  it('includes the exact #046 attribution footer line in audit-summary.txt', () => {
    const result = cleanBankCsv(SAMPLE_BANK_CSV, SAMPLE_FILE_NAME, DEFAULT_CLEAN_OPTIONS);
    const summary = exportAuditSummary(result, 'qbo-3col', DEFAULT_CLEAN_OPTIONS);
    const lines = summary.split('\n');

    expect(summary).toContain('HUMAN REVIEW QUEUE');
    expect(summary).toContain('Running balance discontinuity');
    expect(lines[lines.length - 1]).toBe(AUDIT_FOOTER_LINE);
  });
});

describe('sign flipping, separate debit/credit columns, and descending running balance', () => {
  it('supports one-click sign flip for credit card exports where charges are positive', () => {
    const ccCsv = [
      'Transaction Date,Description,Amount',
      '01/10/2026,DELTA AIRLINES,320.50',
      '01/12/2026,AUTOPAY THANK YOU,-320.50',
    ].join('\n');

    const flipped = cleanBankCsv(ccCsv, 'amex.csv', {
      ...DEFAULT_CLEAN_OPTIONS,
      flipSigns: true,
    });

    expect(flipped.rows[0].amountCents).toBe(-32050);
    expect(flipped.rows[1].amountCents).toBe(32050);

    const qbo4 = exportCleanedCsv(flipped, 'qbo-4col').split('\n');
    expect(qbo4[1]).toBe('01/10/2026,DELTA AIRLINES,,320.50');
    expect(qbo4[2]).toBe('01/12/2026,AUTOPAY THANK YOU,320.50,');
  });

  it('handles separate Debit & Credit columns and flags rows where both are populated', () => {
    const csv = [
      'Date,Description,Debit,Credit',
      '01/05/2026,RENT PAYMENT,"$1,500.00",',
      '01/06/2026,CLIENT DEPOSIT,,"$3,200.00"',
      '01/07/2026,BAD BOTH POPULATED,$10.00,$20.00',
    ].join('\n');

    const res = cleanBankCsv(csv, 'split-cols.csv', DEFAULT_CLEAN_OPTIONS);
    expect(res.rows[0].amountCents).toBe(-150000);
    expect(res.rows[1].amountCents).toBe(320000);
    expect(res.rows[2].hasParseError).toBe(true);
    expect(res.stats.exportableRows).toBe(2);
  });

  it('verifies descending (newest-first) running balances and detects gaps cleanly', () => {
    const descCsv = [
      'Date,Description,Amount,Balance',
      '01/03/2026,COFFEE,-10.00,1090.00',
      '01/02/2026,MISSING GAP CHECK,-25.00,1150.00', // 1150 + (-10) = 1140 != 1090 -> -$50.00 gap!
      '01/01/2026,DEPOSIT,150.00,1175.00', // 1175 + (-25) = 1150 -> OK
    ].join('\n');

    const res = cleanBankCsv(descCsv, 'desc.csv', DEFAULT_CLEAN_OPTIONS);
    expect(res.balanceCheck.direction).toBe('descending');
    expect(res.balanceCheck.gapCount).toBe(1);
    expect(res.rows[0].hasBalanceGap).toBe(true);
    expect(res.rows[0].flags[0].detail).toContain('-$50.00 gap');
  });

  it('detects likely sign inversion when amounts move opposite to Running Balance', () => {
    const invertedCsv = [
      'Date,Description,Amount,Balance',
      '01/01/2026,OPENING CHARGE,50.00,950.00',
      '01/02/2026,COFFEE,10.00,940.00',
      '01/03/2026,LUNCH,25.00,915.00',
    ].join('\n');

    const beforeFlip = cleanBankCsv(invertedCsv, 'inv.csv', DEFAULT_CLEAN_OPTIONS);
    expect(beforeFlip.balanceCheck.likelySignInverted).toBe(true);
    expect(beforeFlip.balanceCheck.gapCount).toBe(2);

    const afterFlip = cleanBankCsv(invertedCsv, 'inv.csv', {
      ...DEFAULT_CLEAN_OPTIONS,
      flipSigns: true,
    });
    expect(afterFlip.balanceCheck.likelySignInverted).toBe(false);
    expect(afterFlip.balanceCheck.gapCount).toBe(0);
  });

  it('allows user override to keep a flagged duplicate or pending row, but never a parse-error row', () => {
    const res = cleanBankCsv(SAMPLE_BANK_CSV, SAMPLE_FILE_NAME, {
      ...DEFAULT_CLEAN_OPTIONS,
      includeOverrides: {
        12: true, // keep duplicate row
        24: true, // attempt to include invalid-date row (must stay excluded)
      },
    });

    expect(res.rows[12].included).toBe(true);
    expect(res.rows[24].included).toBe(false);
    expect(res.stats.exportableRows).toBe(25);
  });
});
