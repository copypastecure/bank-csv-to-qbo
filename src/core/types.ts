export type ExportFormat = 'qbo-3col' | 'qbo-4col' | 'xero';

export type OutputDateFormat = 'MM/DD/YYYY' | 'YYYY-MM-DD';

export type InputDateOrder = 'auto' | 'us' | 'eu';

export type MappingRole =
  | 'date'
  | 'description'
  | 'memo'
  | 'payee'
  | 'reference'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'balance'
  | 'type';

/** Column index (0-based) for each role, or null when unmapped. */
export type ColumnMapping = Record<MappingRole, number | null>;

export type ReviewFlagCode =
  | 'duplicate'
  | 'invalid_date'
  | 'invalid_amount'
  | 'pending'
  | 'balance_gap';

export type FlagSeverity = 'error' | 'warning';

export interface ReviewFlag {
  id: string;
  rowIndex: number; // 0-based index into parsed rows array
  sourceRowNumber: number; // 1-based line number in original CSV file
  code: ReviewFlagCode;
  severity: FlagSeverity;
  title: string;
  detail: string;
  canToggleInclude: boolean;
}

export interface CleanedRow {
  rowIndex: number;
  sourceRowNumber: number;
  rawDate: string;
  isoDate: string | null; // YYYY-MM-DD
  formattedDate: string; // MM/DD/YYYY or YYYY-MM-DD, or rawDate if invalid
  dateSortKey: number; // YYYYMMDD or 0
  rawDescription: string;
  description: string;
  payee: string;
  reference: string;
  typeRaw: string;
  amountCents: number | null; // Effective signed cents (after sign flip)
  rawAmountCents: number | null; // Signed cents before sign flip
  balanceCents: number | null;
  isPending: boolean;
  isDuplicate: boolean;
  duplicateOfRowNumber: number | null;
  hasParseError: boolean;
  hasBalanceGap: boolean;
  flags: ReviewFlag[];
  included: boolean; // Whether included in clean export CSV
}

export interface CleanOptions {
  mapping?: Partial<ColumnMapping>;
  inputDateOrder: InputDateOrder;
  outputDateFormat: OutputDateFormat;
  flipSigns: boolean;
  appendMemo: boolean;
  /** Per-row inclusion overrides keyed by rowIndex (true = include, false = exclude). */
  includeOverrides?: Record<number, boolean>;
}

export interface BalanceCheckSummary {
  hasBalanceColumn: boolean;
  direction: 'ascending' | 'descending' | 'unknown';
  checkedTransitions: number;
  gapCount: number;
  likelySignInverted: boolean;
}

export interface CleanStats {
  totalSourceRows: number;
  exportableRows: number;
  excludedRows: number;
  flaggedRows: number;
  duplicateCount: number;
  parseErrorCount: number;
  pendingCount: number;
  balanceGapCount: number;
  totalInflowCents: number;
  totalOutflowCents: number; // Positive magnitude of outflows
  netChangeCents: number;
}

export interface CleanResult {
  fileName: string;
  delimiter: string;
  headerRowNumber: number; // 1-based line number where headers were found
  preambleRowCount: number;
  headers: string[];
  autoMapping: ColumnMapping;
  activeMapping: ColumnMapping;
  rows: CleanedRow[];
  flags: ReviewFlag[];
  balanceCheck: BalanceCheckSummary;
  stats: CleanStats;
}
