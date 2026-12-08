import {
  cleanBankCsv,
  exportAuditSummary,
  exportCleanedCsv,
  getExportableRows,
} from '../core/cleaner';
import { formatDisplayCurrency, formatTabularAmount } from '../core/money';
import type {
  CleanOptions,
  CleanResult,
  CleanedRow,
  ColumnMapping,
  ExportFormat,
  InputDateOrder,
  MappingRole,
  OutputDateFormat,
  ReviewFlag,
} from '../core/types';
import { SAMPLE_BANK_CSV, SAMPLE_FILE_NAME } from '../data/sampleFixture';
import { getAttributionSource, trackPageLoad } from '../lib/analytics';
import { getConfiguredGitHubRepo } from '../lib/github';
import { icons } from './icons';

type TableFilter = 'all' | 'exportable' | 'flagged' | 'excluded';

interface LoadedFile {
  name: string;
  content: string;
}

interface AppState {
  file: LoadedFile | null;
  isSampleLoaded: boolean;
  exportFormat: ExportFormat;
  inputDateOrder: InputDateOrder;
  outputDateFormat: OutputDateFormat;
  flipSigns: boolean;
  appendMemo: boolean;
  mappingOverrides: Partial<ColumnMapping>;
  includeOverrides: Record<number, boolean>;
  tableFilter: TableFilter;
  mappingOpen: boolean;
  privacyOpen: boolean;
  showVerifyTip: boolean;
  toast: string | null;
  trapdoorEmail: string;
  trapdoorNote: string;
  trapdoorStatus: string | null;
  trapdoorSending: boolean;
}

const MAPPING_FIELDS: { role: MappingRole; label: string }[] = [
  { role: 'date', label: 'Date / Posted Date' },
  { role: 'description', label: 'Description' },
  { role: 'memo', label: 'Memo / Notes' },
  { role: 'amount', label: 'Amount (Single Col)' },
  { role: 'debit', label: 'Debit / Outflow' },
  { role: 'credit', label: 'Credit / Inflow' },
  { role: 'balance', label: 'Running Balance' },
  { role: 'type', label: 'Type / Status' },
  { role: 'payee', label: 'Payee (Xero)' },
  { role: 'reference', label: 'Reference / Check #' },
];

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function delimiterLabel(delim: string): string {
  if (delim === ';') return 'semicolon-delimited';
  if (delim === '\t') return 'tab-delimited';
  return 'comma-delimited';
}

function flagCodeLabel(code: ReviewFlag['code']): string {
  switch (code) {
    case 'duplicate':
      return 'Duplicate';
    case 'invalid_date':
      return 'Invalid Date';
    case 'invalid_amount':
      return 'Invalid Amount';
    case 'pending':
      return 'Pending';
    case 'balance_gap':
      return 'Balance Gap';
  }
}

export function mountApp(root: HTMLElement): void {
  const githubRepo = getConfiguredGitHubRepo();
  const contactEmail = (import.meta.env.VITE_CONTACT_EMAIL || 'copypastecure@gmail.com').trim();
  const trapdoorEndpoint = (import.meta.env.VITE_TRAPDOOR_ENDPOINT || '').trim();
  const web3formsKey = (import.meta.env.VITE_WEB3FORMS_KEY || '').trim();
  const hasRemoteContact = Boolean(web3formsKey || trapdoorEndpoint);

  const state: AppState = {
    file: null,
    isSampleLoaded: false,
    exportFormat: 'qbo-3col',
    inputDateOrder: 'auto',
    outputDateFormat: 'MM/DD/YYYY',
    flipSigns: false,
    appendMemo: true,
    mappingOverrides: {},
    includeOverrides: {},
    tableFilter: 'all',
    mappingOpen: false,
    privacyOpen: false,
    showVerifyTip: false,
    toast: null,
    trapdoorEmail: '',
    trapdoorNote: '',
    trapdoorStatus: null,
    trapdoorSending: false,
  };

  let toastTimer: number | null = null;
  let lastResult: CleanResult | null = null;

  trackPageLoad();

  function showToast(message: string): void {
    state.toast = message;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      state.toast = null;
      renderToastOnly();
    }, 3200);
    renderToastOnly();
  }

  function renderToastOnly(): void {
    const existing = root.querySelector('.toast');
    if (existing) existing.remove();
    if (state.toast) {
      const el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      el.textContent = state.toast;
      root.appendChild(el);
    }
  }

  function currentCleanOptions(): CleanOptions {
    return {
      mapping: state.mappingOverrides,
      inputDateOrder: state.inputDateOrder,
      outputDateFormat: state.outputDateFormat,
      flipSigns: state.flipSigns,
      appendMemo: state.appendMemo,
      includeOverrides: state.includeOverrides,
    };
  }

  function computeResult(): CleanResult | null {
    if (!state.file) return null;
    return cleanBankCsv(state.file.content, state.file.name, currentCleanOptions());
  }

  async function ingestFile(file: File): Promise<void> {
    const content = await file.text();
    state.file = { name: file.name, content };
    state.isSampleLoaded = false;
    state.mappingOverrides = {};
    state.includeOverrides = {};
    state.flipSigns = false;
    state.tableFilter = 'all';
    render();
    showToast(`Loaded ${file.name} locally (0 bytes uploaded).`);
  }

  function loadSampleData(): void {
    state.file = { name: SAMPLE_FILE_NAME, content: SAMPLE_BANK_CSV };
    state.isSampleLoaded = true;
    state.mappingOverrides = {};
    state.includeOverrides = {};
    state.flipSigns = false;
    state.inputDateOrder = 'auto';
    state.outputDateFormat = 'MM/DD/YYYY';
    state.tableFilter = 'all';
    render();
    showToast('Loaded 28-row synthetic MOCK SAMPLE DATA.');
  }

  function clearFile(): void {
    state.file = null;
    state.isSampleLoaded = false;
    state.mappingOverrides = {};
    state.includeOverrides = {};
    state.flipSigns = false;
    state.tableFilter = 'all';
    render();
  }

  function renderGitHubBar(): string {
    if (!githubRepo) return '';
    return `
      <nav class="oss-bar" aria-label="Open source repository">
        <a
          class="oss-segment oss-repo"
          href="${esc(githubRepo.repoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
          title="View source code on GitHub"
        >
          ${icons.github}
          <span>${esc(githubRepo.label)}</span>
        </a>
        <a
          class="oss-segment oss-action"
          href="${esc(githubRepo.starUrl)}"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Star ${esc(githubRepo.label)} on GitHub"
        >
          ${icons.star}
          <span>Star</span>
        </a>
        <a
          class="oss-segment oss-action"
          href="${esc(githubRepo.forkUrl)}"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Fork ${esc(githubRepo.label)} on GitHub"
        >
          ${icons.fork}
          <span>Fork</span>
        </a>
      </nav>
    `;
  }

  function renderMappingSection(result: CleanResult | null): string {
    if (!result) return '';

    const colLabel = (idx: number | null): string =>
      idx === null ? '—' : result.headers[idx] || `Col ${idx + 1}`;

    const amountPreview =
      result.activeMapping.amount !== null
        ? `Amount: ${colLabel(result.activeMapping.amount)}`
        : `Debit: ${colLabel(result.activeMapping.debit)} · Credit: ${colLabel(result.activeMapping.credit)}`;

    const preview = `Date: ${colLabel(result.activeMapping.date)} · ${amountPreview} · Balance: ${colLabel(result.activeMapping.balance)}`;

    return `
      <section class="section">
        <div class="section-head">
          <div class="section-label">02 / FORMAT &amp; COLUMN MAPPING</div>
        </div>

        <div class="controls-bar">
          <div class="control-group">
            <span class="control-label">Export</span>
            <div class="segmented" role="group" aria-label="Target accounting CSV format">
              <button
                class="seg-btn ${state.exportFormat === 'qbo-3col' ? 'is-active' : ''}"
                type="button"
                data-export-format="qbo-3col"
              >QBO 3-Col</button>
              <button
                class="seg-btn ${state.exportFormat === 'qbo-4col' ? 'is-active' : ''}"
                type="button"
                data-export-format="qbo-4col"
              >QBO 4-Col</button>
              <button
                class="seg-btn ${state.exportFormat === 'xero' ? 'is-active' : ''}"
                type="button"
                data-export-format="xero"
              >Xero Statement</button>
            </div>
          </div>

          <div class="control-group">
            <span class="control-label">Out Date</span>
            <div class="segmented" role="group" aria-label="Output date format">
              <button
                class="seg-btn ${state.outputDateFormat === 'MM/DD/YYYY' ? 'is-active' : ''}"
                type="button"
                data-out-date="MM/DD/YYYY"
              >MM/DD/YYYY</button>
              <button
                class="seg-btn ${state.outputDateFormat === 'YYYY-MM-DD' ? 'is-active' : ''}"
                type="button"
                data-out-date="YYYY-MM-DD"
              >YYYY-MM-DD</button>
            </div>
          </div>

          <div class="control-group">
            <label class="control-label" for="sel-input-date">In Date</label>
            <select class="inline-select" id="sel-input-date">
              <option value="auto" ${state.inputDateOrder === 'auto' ? 'selected' : ''}>Auto (US-first)</option>
              <option value="us" ${state.inputDateOrder === 'us' ? 'selected' : ''}>US (MM/DD/YYYY)</option>
              <option value="eu" ${state.inputDateOrder === 'eu' ? 'selected' : ''}>EU (DD/MM/YYYY)</option>
            </select>

            <button
              class="btn btn-sm ${state.flipSigns ? 'btn-active-warn' : ''}"
              type="button"
              id="btn-flip-signs"
              title="Invert positive/negative signs (common for credit card exports where charges are positive)"
            >
              ${icons.flip}
              <span>${state.flipSigns ? 'Signs Flipped (+/-)' : 'Flip Signs (+/-)'}</span>
            </button>

            <label class="inline-check">
              <input type="checkbox" id="chk-append-memo" ${state.appendMemo ? 'checked' : ''} />
              <span>Append Memo</span>
            </label>
          </div>
        </div>

        <details class="accordion-box" ${state.mappingOpen ? 'open' : ''} id="mapping-accordion">
          <summary class="accordion-summary">
            <span class="accordion-summary-left">
              ${icons.sliders}
              <span>Column Mapping (Auto-detected — click to fine-tune)</span>
            </span>
            <span class="accordion-summary-preview">${esc(preview)}</span>
          </summary>
          <div class="accordion-body">
            <div class="mapping-grid">
              ${MAPPING_FIELDS.map(({ role, label }) => {
                const selected = result.activeMapping[role];
                return `
                  <div class="field">
                    <label for="map-${role}">${esc(label)}</label>
                    <select class="select" id="map-${role}" data-map-role="${role}">
                      <option value="" ${selected === null ? 'selected' : ''}>— Not mapped —</option>
                      ${result.headers
                        .map(
                          (hdr, idx) =>
                            `<option value="${idx}" ${selected === idx ? 'selected' : ''}>${esc(hdr)} (col ${idx + 1})</option>`,
                        )
                        .join('')}
                    </select>
                  </div>
                `;
              }).join('')}
            </div>
            <div class="mapping-foot">
              <span>Header detected at CSV line ${result.headerRowNumber}${result.preambleRowCount > 0 ? ` (${result.preambleRowCount} metadata preamble line${result.preambleRowCount === 1 ? '' : 's'} skipped)` : ''} · ${delimiterLabel(result.delimiter)}.</span>
              <button class="btn btn-sm btn-ghost" type="button" id="btn-reset-mapping">Reset Auto-Mapping</button>
            </div>
          </div>
        </details>
      </section>
    `;
  }

  function getVisibleRows(result: CleanResult): CleanedRow[] {
    switch (state.tableFilter) {
      case 'exportable':
        return getExportableRows(result);
      case 'flagged':
        return result.rows.filter((r) => r.flags.length > 0);
      case 'excluded':
        return result.rows.filter((r) => !r.included);
      default:
        return result.rows;
    }
  }

  function renderPreviewTable(result: CleanResult, visibleRows: CleanedRow[]): string {
    const showBalance = result.activeMapping.balance !== null;

    if (state.exportFormat === 'qbo-4col') {
      return `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Row</th>
              <th>Status</th>
              <th>Date</th>
              <th>Description</th>
              <th class="num">Credit</th>
              <th class="num">Debit</th>
              ${showBalance ? '<th class="num">Src Balance</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${visibleRows
              .map((row) => {
                const rowClass = buildRowClass(row);
                const creditCents = row.amountCents !== null && row.amountCents > 0 ? row.amountCents : null;
                const debitCents = row.amountCents !== null && row.amountCents < 0 ? Math.abs(row.amountCents) : null;
                return `
                  <tr class="${rowClass}">
                    <td class="mono">${row.sourceRowNumber}</td>
                    <td>${renderRowStatusCell(row)}</td>
                    <td class="mono">${esc(row.formattedDate || '—')}</td>
                    <td class="desc-col">${esc(row.description || '—')}</td>
                    <td class="num amt-pos">${creditCents !== null ? formatTabularAmount(creditCents) : '—'}</td>
                    <td class="num amt-neg">${debitCents !== null ? formatTabularAmount(debitCents) : '—'}</td>
                    ${showBalance ? `<td class="num mono">${formatTabularAmount(row.balanceCents)}</td>` : ''}
                  </tr>
                `;
              })
              .join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4">
                <span class="balance-badge ${result.stats.parseErrorCount === 0 && result.stats.balanceGapCount === 0 ? 'is-ok' : 'is-warn'}">
                  ${result.stats.exportableRows} exportable rows · Net ${formatDisplayCurrency(result.stats.netChangeCents, true)}
                </span>
              </td>
              <td class="num">${formatTabularAmount(result.stats.totalInflowCents)}</td>
              <td class="num">${formatTabularAmount(result.stats.totalOutflowCents)}</td>
              ${showBalance ? '<td></td>' : ''}
            </tr>
          </tfoot>
        </table>
      `;
    }

    if (state.exportFormat === 'xero') {
      return `
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Row</th>
              <th>Status</th>
              <th>Date</th>
              <th class="num">Amount</th>
              <th>Payee</th>
              <th>Description</th>
              <th>Reference</th>
            </tr>
          </thead>
          <tbody>
            ${visibleRows
              .map((row) => {
                const rowClass = buildRowClass(row);
                const amtClass = row.amountCents !== null && row.amountCents > 0 ? 'amt-pos' : 'amt-neg';
                return `
                  <tr class="${rowClass}">
                    <td class="mono">${row.sourceRowNumber}</td>
                    <td>${renderRowStatusCell(row)}</td>
                    <td class="mono">${esc(row.formattedDate || '—')}</td>
                    <td class="num ${amtClass}">${formatTabularAmount(row.amountCents)}</td>
                    <td>${esc(row.payee || '—')}</td>
                    <td class="desc-col">${esc(row.description || '—')}</td>
                    <td class="mono">${esc(row.reference || '—')}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="3">
                <span class="balance-badge ${result.stats.parseErrorCount === 0 && result.stats.balanceGapCount === 0 ? 'is-ok' : 'is-warn'}">
                  ${result.stats.exportableRows} exportable rows
                </span>
              </td>
              <td class="num">${formatTabularAmount(result.stats.netChangeCents)}</td>
              <td colspan="3" class="mono">Inflows ${formatDisplayCurrency(result.stats.totalInflowCents)} · Outflows ${formatDisplayCurrency(-result.stats.totalOutflowCents)}</td>
            </tr>
          </tfoot>
        </table>
      `;
    }

    // Default: QBO 3-Column
    return `
      <table class="ledger-table">
        <thead>
          <tr>
            <th>Row</th>
            <th>Status</th>
            <th>Date</th>
            <th>Description</th>
            <th class="num">Amount</th>
            ${showBalance ? '<th class="num">Src Balance</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${visibleRows
            .map((row) => {
              const rowClass = buildRowClass(row);
              const amtClass = row.amountCents !== null && row.amountCents > 0 ? 'amt-pos' : 'amt-neg';
              return `
                <tr class="${rowClass}">
                  <td class="mono">${row.sourceRowNumber}</td>
                  <td>${renderRowStatusCell(row)}</td>
                  <td class="mono">${esc(row.formattedDate || '—')}</td>
                  <td class="desc-col">${esc(row.description || '—')}</td>
                  <td class="num ${amtClass}">${formatTabularAmount(row.amountCents)}</td>
                  ${showBalance ? `<td class="num mono">${formatTabularAmount(row.balanceCents)}</td>` : ''}
                </tr>
              `;
            })
            .join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4">
              <span class="balance-badge ${result.stats.parseErrorCount === 0 && result.stats.balanceGapCount === 0 ? 'is-ok' : 'is-warn'}">
                ${result.stats.exportableRows} exportable rows · Inflows ${formatDisplayCurrency(result.stats.totalInflowCents)} · Outflows ${formatDisplayCurrency(-result.stats.totalOutflowCents)}
              </span>
            </td>
            <td class="num">${formatTabularAmount(result.stats.netChangeCents)}</td>
            ${showBalance ? '<td></td>' : ''}
          </tr>
        </tfoot>
      </table>
    `;
  }

  function buildRowClass(row: CleanedRow): string {
    const classes: string[] = [];
    if (!row.included) classes.push('row-excluded');
    if (row.hasParseError || row.hasBalanceGap) {
      classes.push('row-err');
    } else if (row.flags.length > 0) {
      classes.push('row-warn');
    }
    return classes.join(' ');
  }

  function renderRowStatusCell(row: CleanedRow): string {
    if (row.hasParseError) {
      return `<span class="tag tag-err">Error · Excl</span>`;
    }
    const tags: string[] = [];
    if (row.hasBalanceGap) tags.push(`<span class="tag tag-err">Bal Gap</span>`);
    if (row.isDuplicate) tags.push(`<span class="tag tag-warn">Dup</span>`);
    if (row.isPending) tags.push(`<span class="tag tag-warn">Pending</span>`);
    if (tags.length === 0 && row.included) {
      return `<span class="tag tag-ok">Clean</span>`;
    }
    const toggleBtn = `<button class="row-toggle-btn" type="button" data-toggle-row="${row.rowIndex}" title="${row.included ? 'Click to exclude from export' : 'Click to include in export'}">${row.included ? 'Incl' : 'Excl'}</button>`;
    return `<span style="display:inline-flex;gap:5px;align-items:center;flex-wrap:wrap;">${tags.join('')}${toggleBtn}</span>`;
  }

  function renderResultsSection(result: CleanResult | null): string {
    if (!result) {
      return `
        <section class="section">
          <div class="section-head">
            <div class="section-label">02 / CLEANED EXPORT &amp; REVIEW QUEUE</div>
          </div>
          <div class="empty-ledger">
            <h2>Ready for your bank or credit card CSV</h2>
            <p>
              Drop any messy Chase, Bank of America, Wells Fargo, Amex, Capital One, or credit union CSV above.
              Want to inspect the flags and output formats first? Load the 28-row synthetic mock sample.
            </p>
            <button class="btn btn-primary" type="button" data-load-sample>
              Load Mock Sample (28 rows · MOCK SAMPLE DATA)
            </button>
          </div>
        </section>
      `;
    }

    const { stats, flags, balanceCheck } = result;
    const hasHardErrors = stats.parseErrorCount > 0 || stats.balanceGapCount > 0;
    const flagKpiClass = flags.length === 0 ? 'is-ok' : hasHardErrors ? 'is-err' : 'is-warn';
    const panelClass = hasHardErrors ? 'panel-err' : 'panel-warn';
    const visibleRows = getVisibleRows(result);

    const downloadFilename =
      state.exportFormat === 'qbo-3col'
        ? 'qbo-3col-cleaned.csv'
        : state.exportFormat === 'qbo-4col'
          ? 'qbo-4col-cleaned.csv'
          : 'xero-statement-cleaned.csv';

    const flagBreakdownParts: string[] = [];
    if (stats.duplicateCount > 0) flagBreakdownParts.push(`${stats.duplicateCount} dup`);
    if (stats.parseErrorCount > 0) flagBreakdownParts.push(`${stats.parseErrorCount} parse err`);
    if (stats.pendingCount > 0) flagBreakdownParts.push(`${stats.pendingCount} pending`);
    if (stats.balanceGapCount > 0) flagBreakdownParts.push(`${stats.balanceGapCount} bal gap`);
    const flagBreakdown = flagBreakdownParts.length > 0 ? flagBreakdownParts.join(' · ') : 'All checks passed';

    return `
      <section class="section">
        <div class="section-head">
          <div class="section-label">03 / HUMAN REVIEW QUEUE &amp; CLEAN EXPORT</div>
        </div>

        <div class="kpi-strip">
          <div class="kpi-cell">
            <div class="kpi-label">Exportable Rows</div>
            <div class="kpi-value">${stats.exportableRows} <span style="font-size:0.82rem;font-weight:400;color:var(--ink-muted);">/ ${stats.totalSourceRows}</span></div>
            <div class="kpi-meta">${stats.excludedRows} excluded · ${state.outputDateFormat}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">Total Inflows (+)</div>
            <div class="kpi-value is-ok">${formatDisplayCurrency(stats.totalInflowCents)}</div>
            <div class="kpi-meta">Deposits, credits &amp; refunds</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">Total Outflows (-)</div>
            <div class="kpi-value">${formatDisplayCurrency(-stats.totalOutflowCents)}</div>
            <div class="kpi-meta">Net change ${formatDisplayCurrency(stats.netChangeCents, true)}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">Human Review Queue</div>
            <div class="kpi-value ${flagKpiClass}">${flags.length} Flagged</div>
            <div class="kpi-meta">${esc(flagBreakdown)}</div>
          </div>
        </div>

        ${
          balanceCheck.likelySignInverted
            ? `
          <div class="notice-bar notice-err" style="margin-top:0;margin-bottom:14px;">
            <span><strong>Sign Inversion Hint:</strong> Your CSV amounts move opposite to the Running Balance column (very common on credit card exports).</span>
            <button class="btn btn-sm btn-primary" type="button" id="btn-hint-flip">Flip Signs (+/-) Now</button>
          </div>
        `
            : ''
        }

        ${
          flags.length > 0
            ? `
          <div class="panel ${panelClass}">
            <div class="panel-header">
              <div class="panel-title">
                ${icons.alert}
                <span>${flags.length} item${flags.length === 1 ? '' : 's'} flagged for human verification (never silently guessed)</span>
              </div>
              <div class="section-actions">
                ${
                  stats.pendingCount > 0
                    ? `<button class="btn btn-sm" type="button" id="btn-excl-pending">Exclude All Pending</button>`
                    : ''
                }
                ${
                  stats.duplicateCount > 0
                    ? `<button class="btn btn-sm" type="button" id="btn-excl-dups">Exclude All Duplicates</button>`
                    : ''
                }
              </div>
            </div>
            <div class="flag-list">
              ${flags
                .map((flag) => {
                  const row = result.rows[flag.rowIndex];
                  const sevTag = flag.severity === 'error' ? 'tag-err' : 'tag-warn';
                  const rowAccent = flag.severity === 'error' ? 'is-error-row' : 'is-warn-row';
                  return `
                    <div class="flag-row ${rowAccent}">
                      <div>
                        <div class="flag-meta">
                          <span class="tag ${sevTag}">${esc(flagCodeLabel(flag.code))}</span>
                          <span>CSV Row ${flag.sourceRowNumber}</span>
                          <span>·</span>
                          <span>${esc(row.formattedDate || row.rawDate || 'No date')}</span>
                          <span>·</span>
                          <span>${row.amountCents !== null ? formatDisplayCurrency(row.amountCents, true) : 'Unparseable amt'}</span>
                          <span>·</span>
                          <span class="tag ${row.included ? 'tag-ok' : ''}">${row.included ? 'Included' : 'Excluded'}</span>
                        </div>
                        <div class="flag-desc">${esc(row.description || row.rawDescription || '(blank description)')}</div>
                        <div class="flag-reason">${esc(flag.detail)}</div>
                      </div>
                      <div class="flag-actions">
                        ${
                          flag.canToggleInclude
                            ? `<button class="btn btn-sm" type="button" data-toggle-row="${flag.rowIndex}">${row.included ? 'Exclude' : 'Keep in export'}</button>`
                            : flag.code === 'balance_gap'
                              ? `<span class="tag tag-err">Verify missing txn</span>`
                              : `<span class="tag tag-err">Fix in source CSV</span>`
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
            : `
          <div class="panel panel-ok">
            <div class="ok-strip">
              <span class="ok-strip-left">
                ${icons.check}
                <span>0 issues flagged — all ${stats.exportableRows} rows parsed cleanly${balanceCheck.hasBalanceColumn ? ` and passed ${balanceCheck.checkedTransitions} running-balance checks` : ''}.</span>
              </span>
            </div>
          </div>
        `
        }

        <div class="ledger-toolbar">
          <div class="filter-pills" role="tablist" aria-label="Filter preview rows">
            <button class="pill ${state.tableFilter === 'all' ? 'is-active' : ''}" type="button" data-filter="all">All Rows (${stats.totalSourceRows})</button>
            <button class="pill ${state.tableFilter === 'exportable' ? 'is-active' : ''}" type="button" data-filter="exportable">Exportable (${stats.exportableRows})</button>
            <button class="pill ${state.tableFilter === 'flagged' ? 'is-active' : ''}" type="button" data-filter="flagged">Flagged (${stats.flaggedRows})</button>
            <button class="pill ${state.tableFilter === 'excluded' ? 'is-active' : ''}" type="button" data-filter="excluded">Excluded (${stats.excludedRows})</button>
          </div>

          <div class="section-actions">
            <button class="btn btn-sm" type="button" id="btn-audit-summary">
              ${icons.file}
              <span>audit-summary.txt</span>
            </button>
            <button class="btn btn-sm" type="button" id="btn-copy-csv" ${stats.exportableRows === 0 ? 'disabled' : ''}>
              ${icons.copy}
              <span>Copy CSV</span>
            </button>
            <button class="btn btn-primary btn-sm" type="button" id="btn-download-csv" ${stats.exportableRows === 0 ? 'disabled' : ''}>
              ${icons.download}
              <span>Download ${esc(downloadFilename)}</span>
            </button>
          </div>
        </div>

        <div class="table-wrap">
          ${renderPreviewTable(result, visibleRows)}
        </div>

        <div class="checklist">
          <div class="checklist-title">Pre-Import Checklist (${state.exportFormat === 'xero' ? 'Xero' : 'QuickBooks Online'})</div>
          <ol>
            ${
              state.exportFormat === 'xero'
                ? `
              <li>In Xero, open <strong>Accounting → Bank accounts → Manage Account → Import a Statement</strong> and upload <code>xero-statement-cleaned.csv</code>.</li>
              <li>Confirm charges/expenses are <strong>negative</strong> and deposits/payments are <strong>positive</strong> (click <em>Flip Signs (+/-)</em> above if reversed).</li>
            `
                : `
              <li>In QuickBooks Online, open <strong>Transactions → Bank transactions → Upload from file</strong> and select the matching <strong>${state.exportFormat === 'qbo-4col' ? '4-column (Credit / Debit)' : '3-column (Amount)'}</strong> format and <code>${state.outputDateFormat}</code> date layout.</li>
              <li>Confirm outflows appear as ${state.exportFormat === 'qbo-4col' ? 'positive numbers in the <strong>Debit</strong> column' : '<strong>negative</strong> numbers'} (credit card exports often need <em>Flip Signs (+/-)</em>).</li>
            `
            }
            <li>Save <code>audit-summary.txt</code> alongside your monthly close workpapers as proof of excluded pending/duplicate rows and running-balance checks.</li>
          </ol>
        </div>
      </section>
    `;
  }

  function buildGitHubIssueUrl(): string {
    if (!githubRepo) return '';
    const src = getAttributionSource();
    const title = `[Format Report] Bank CSV layout or parser issue (${src})`;
    const body = [
      state.trapdoorNote.trim() ||
        'Describe the bank/card CSV format or paste a redacted 5-row header + sample here:',
      '',
      '---',
      `Source: ${src}`,
    ].join('\n');
    return `${githubRepo.repoUrl}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  }

  function renderTrapdoorSection(): string {
    return `
      <section class="trapdoor" aria-label="Broken bank format or bookkeeping workflow feedback">
        <div class="trapdoor-grid">
          <div>
            <h2>Hit a weird bank export format or PDF-only statement?</h2>
            <p>
              This browser cleaner stays free, local, and zero-upload for bank &amp; credit card CSVs.
              If your bank exports an odd column layout, broken date string, or multi-account close step you
              keep fixing by hand every month, drop a redacted note here (or email
              <a href="mailto:${esc(contactEmail)}" style="text-decoration:underline;text-underline-offset:3px;">${esc(contactEmail)}</a>).
            </p>
          </div>
          <form class="trapdoor-form" id="trapdoor-form">
            <input
              class="input"
              type="email"
              id="trapdoor-email"
              placeholder="Your email (optional — only if you want a reply)"
              value="${esc(state.trapdoorEmail)}"
            />
            <textarea
              class="input"
              id="trapdoor-note"
              placeholder="Which bank/card CSV broke, or what manual cleanup step slows down your monthly close?"
              required
            >${esc(state.trapdoorNote)}</textarea>
            <div class="trapdoor-foot">
              <div class="trapdoor-actions">
                <button class="btn btn-sm" type="submit" ${state.trapdoorSending ? 'disabled' : ''}>
                  ${state.trapdoorSending ? 'Sending…' : hasRemoteContact ? 'Send Note' : 'Open Email Draft'}
                </button>
                <button class="btn btn-sm btn-ghost" type="button" id="btn-copy-contact">
                  Copy Email
                </button>
                ${
                  githubRepo
                    ? `<a class="btn btn-sm btn-ghost" id="btn-github-issue" href="${esc(buildGitHubIssueUrl())}" target="_blank" rel="noopener noreferrer">Open GitHub Issue</a>`
                    : ''
                }
              </div>
              ${state.trapdoorStatus ? `<span class="trapdoor-status">${esc(state.trapdoorStatus)}</span>` : ''}
            </div>
          </form>
        </div>
      </section>
    `;
  }

  function renderPrivacyPolicy(): string {
    return `
      <section class="privacy-wrap" aria-label="Privacy policy">
        <details class="accordion-box" ${state.privacyOpen ? 'open' : ''} id="privacy-accordion">
          <summary class="accordion-summary">
            <span class="accordion-summary-left">
              ${icons.lock}
              <span>Privacy Policy — Zero Uploads, Zero Cookies, Local Processing</span>
            </span>
            <span class="accordion-summary-preview">Click to read full technical disclosure</span>
          </summary>
          <div class="accordion-body">
            <ul class="privacy-list">
              <li><strong>Zero file uploads:</strong> Every CSV you select or drag into this tool is read via the browser's local <code>File.text()</code> API and processed strictly in memory inside this tab. No bank rows, amounts, memos, or filenames ever leave your device. You can verify this in <code>DevTools → Network</code> or by disconnecting from the internet after loading the page.</li>
              <li><strong>Zero cookies &amp; zero runtime dependencies:</strong> This app sets no cookies, stores no financial data in <code>localStorage</code>, and ships with <code>"dependencies": {}</code> (zero third-party runtime JavaScript).</li>
              <li><strong>Optional page-load referral count only:</strong> When deployed with an optional cookieless GoatCounter pixel configured at build time, the browser may send a single 1×1 image request <em>once on initial page load</em> (before any file is opened) solely to count anonymous referral parameters (<code>?src=</code>). Zero network requests fire while loading, mapping, reviewing, or exporting CSVs.</li>
              <li><strong>Feedback form is strictly opt-in:</strong> Submitting the optional feedback box above sends only the text you explicitly type, your optional reply email, and the page <code>?src=</code> parameter when you click Send (via Web3Forms / configured endpoint, or your own email client via <code>mailto:</code>). Never paste unredacted account numbers or sensitive client PII into feedback notes.</li>
            </ul>
          </div>
        </details>
      </section>
    `;
  }

  function render(): void {
    lastResult = computeResult();

    root.innerHTML = `
      <div class="page">
        <header class="masthead">
          <div class="brand">
            <span class="brand-mark">${icons.logo}</span>
            <span class="brand-title">Bank CSV Cleaner</span>
            <span class="brand-edition">QBO &amp; Xero</span>
          </div>
          ${renderGitHubBar()}
        </header>

        <section class="hero">
          <p class="hero-kicker">CopyPasteCure · QuickBooks Online &amp; Xero Statement Prep</p>
          <h1>Clean messy bank CSVs for QuickBooks &amp; Xero.</h1>
          <p class="hero-sub">
            Drop any bank or credit card CSV export to standardize dates, fix <code>($45.20)</code> parentheses and
            <code>45.20-</code> trailing minus signs in exact integer cents, flip credit card signs in one click,
            and catch duplicates, <code>Pending</code> rows, bad dates, and running-balance breaks—100% locally in your browser.
          </p>
          <div class="trust-strip">
            <span class="trust-item">${icons.shield}<span>100% browser-only · zero file uploads</span></span>
            <span class="trust-item">${icons.check}<span>Integer-cent math · works offline</span></span>
            <span class="trust-item">${icons.alert}<span>Flags duplicates, pending, bad dates &amp; balance gaps</span></span>
            <button class="trust-verify-btn" type="button" id="btn-toggle-verify">
              ${state.showVerifyTip ? 'Hide verification tip' : 'How to verify'}
            </button>
          </div>
          ${
            state.showVerifyTip
              ? `
            <div class="verify-note">
              Open <code>DevTools → Network</code> before dropping any bank CSV—or turn off Wi-Fi after this page loads.
              Zero financial bytes leave your browser, and this tool ships with <code>0</code> runtime dependencies.
            </div>
          `
              : ''
          }
        </section>

        <section class="section">
          <div class="section-head">
            <div class="section-label">01 / SOURCE BANK OR CREDIT CARD CSV</div>
            <div class="section-actions">
              <button class="btn btn-sm ${!state.file ? 'btn-primary' : ''}" type="button" data-load-sample>
                Load Mock Sample (28 rows)
              </button>
              ${
                state.file
                  ? `<button class="btn btn-sm btn-ghost" type="button" id="btn-clear-file">Clear</button>`
                  : ''
              }
            </div>
          </div>

          <div
            class="drop-card ${state.file ? 'is-loaded' : ''}"
            id="drop-zone"
            role="button"
            tabindex="0"
            aria-label="Drop or browse bank or credit card CSV file"
          >
            <input
              class="file-input-hidden"
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              id="file-input"
            />
            <div class="drop-card-top">
              <div>
                <div class="drop-index">CSV / TSV STATEMENT EXPORT</div>
                <div class="drop-title">${state.file ? esc(state.file.name) : 'Drop your bank or credit card CSV here'}</div>
                <p class="drop-hint">
                  Auto-detects Date, Posted Date, Description, Memo, Amount, Debit, Credit, Running Balance, and Type/Status headers—even with bank preamble lines.
                </p>
              </div>
              ${
                state.file
                  ? `<button class="drop-clear" type="button" id="btn-drop-clear" title="Remove file" aria-label="Remove file">${icons.close}</button>`
                  : ''
              }
            </div>
            <div class="drop-footer">
              ${
                state.file && lastResult
                  ? `<span class="drop-status-loaded">${icons.file}<span>${esc(state.file.name)}</span></span>
                     <span class="drop-rows">${lastResult.stats.totalSourceRows} rows · ${lastResult.headers.length} columns · ${delimiterLabel(lastResult.delimiter)}</span>`
                  : `<span class="drop-cta">${icons.upload}<span>Drop CSV file or click anywhere in this box to browse</span></span>
                     <span class="drop-rows">Processed locally · 0 uploads</span>`
              }
            </div>
          </div>

          ${
            state.isSampleLoaded
              ? `
            <div class="notice-bar notice-sample">
              <span><strong>MOCK SAMPLE DATA Loaded:</strong> 100% synthetic test transactions (no real bank or client records) with deliberate parentheses negatives, trailing minuses, 1 duplicate, 1 invalid date (<code>02/30/2026</code>), 2 pending rows, and 1 <code>-$42.50</code> balance gap. Drop your own CSV above anytime to replace.</span>
            </div>
          `
              : ''
          }
        </section>

        ${renderMappingSection(lastResult)}
        ${renderResultsSection(lastResult)}
        ${renderTrapdoorSection()}
        ${renderPrivacyPolicy()}

        <footer class="footer">
          <span>CopyPasteCure · Local Browser Tools · Zero Uploads</span>
          <div class="footer-links">
            <span>MIT License</span>
            ${
              githubRepo
                ? `<a href="${esc(githubRepo.repoUrl)}" target="_blank" rel="noopener noreferrer">Inspect Source on GitHub</a>`
                : ''
            }
          </div>
        </footer>
      </div>
    `;

    bindEvents();
    renderToastOnly();
  }

  function bindEvents(): void {
    // Verification tip
    root.querySelector('#btn-toggle-verify')?.addEventListener('click', () => {
      state.showVerifyTip = !state.showVerifyTip;
      render();
    });

    // Load sample
    root.querySelectorAll('[data-load-sample]').forEach((btn) => {
      btn.addEventListener('click', () => loadSampleData());
    });

    // Clear file
    root.querySelector('#btn-clear-file')?.addEventListener('click', () => {
      clearFile();
      showToast('Cleared loaded CSV.');
    });

    root.querySelector('#btn-drop-clear')?.addEventListener('click', (e) => {
      e.stopPropagation();
      clearFile();
      showToast('Cleared loaded CSV.');
    });

    // Drop zone & file input
    const dropZone = root.querySelector<HTMLElement>('#drop-zone');
    const fileInput = root.querySelector<HTMLInputElement>('#file-input');
    if (dropZone && fileInput) {
      dropZone.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('#btn-drop-clear')) return;
        fileInput.click();
      });

      dropZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });

      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) {
          void ingestFile(fileInput.files[0]);
          fileInput.value = '';
        }
      });

      dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      });

      dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('is-dragover');
      });

      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
        if (e.dataTransfer?.files && e.dataTransfer.files[0]) {
          void ingestFile(e.dataTransfer.files[0]);
        }
      });
    }

    // Export format segmented buttons
    root.querySelectorAll<HTMLButtonElement>('[data-export-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fmt = btn.dataset.exportFormat as ExportFormat;
        if (fmt && fmt !== state.exportFormat) {
          state.exportFormat = fmt;
          render();
        }
      });
    });

    // Output date format buttons
    root.querySelectorAll<HTMLButtonElement>('[data-out-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fmt = btn.dataset.outDate as OutputDateFormat;
        if (fmt && fmt !== state.outputDateFormat) {
          state.outputDateFormat = fmt;
          render();
        }
      });
    });

    // Input date order select
    const inDateSel = root.querySelector<HTMLSelectElement>('#sel-input-date');
    inDateSel?.addEventListener('change', () => {
      state.inputDateOrder = inDateSel.value as InputDateOrder;
      render();
    });

    // Flip signs
    const toggleFlipSigns = () => {
      state.flipSigns = !state.flipSigns;
      render();
      showToast(
        state.flipSigns
          ? 'Flipped all transaction signs (+/- inverted).'
          : 'Restored original CSV transaction signs.',
      );
    };
    root.querySelector('#btn-flip-signs')?.addEventListener('click', toggleFlipSigns);
    root.querySelector('#btn-hint-flip')?.addEventListener('click', toggleFlipSigns);

    // Append memo checkbox
    const memoChk = root.querySelector<HTMLInputElement>('#chk-append-memo');
    memoChk?.addEventListener('change', () => {
      state.appendMemo = memoChk.checked;
      render();
    });

    // Column mapping accordion
    const mapDetails = root.querySelector<HTMLDetailsElement>('#mapping-accordion');
    mapDetails?.addEventListener('toggle', () => {
      state.mappingOpen = mapDetails.open;
    });

    // Privacy accordion
    const privacyDetails = root.querySelector<HTMLDetailsElement>('#privacy-accordion');
    privacyDetails?.addEventListener('toggle', () => {
      state.privacyOpen = privacyDetails.open;
    });

    // Manual column mapping selects
    root.querySelectorAll<HTMLSelectElement>('[data-map-role]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const role = sel.dataset.mapRole as MappingRole;
        const val = sel.value === '' ? null : Number.parseInt(sel.value, 10);
        state.mappingOverrides[role] = Number.isNaN(val) ? null : val;
        state.includeOverrides = {};
        render();
      });
    });

    root.querySelector('#btn-reset-mapping')?.addEventListener('click', () => {
      state.mappingOverrides = {};
      state.includeOverrides = {};
      render();
      showToast('Restored auto-detected column mapping.');
    });

    // Row include/exclude toggles (both in Human Review Queue and in Preview Table)
    root.querySelectorAll<HTMLButtonElement>('[data-toggle-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!lastResult) return;
        const idx = Number.parseInt(btn.dataset.toggleRow || '', 10);
        const row = lastResult.rows[idx];
        if (!row || row.hasParseError) return;
        const nextVal = !row.included;
        state.includeOverrides[idx] = nextVal;
        render();
        showToast(`Row ${row.sourceRowNumber} ${nextVal ? 'included in' : 'excluded from'} clean export.`);
      });
    });

    // Bulk exclude buttons
    root.querySelector('#btn-excl-pending')?.addEventListener('click', () => {
      if (!lastResult) return;
      for (const r of lastResult.rows) {
        if (r.isPending) state.includeOverrides[r.rowIndex] = false;
      }
      render();
      showToast('Excluded all Pending rows from export.');
    });

    root.querySelector('#btn-excl-dups')?.addEventListener('click', () => {
      if (!lastResult) return;
      for (const r of lastResult.rows) {
        if (r.isDuplicate) state.includeOverrides[r.rowIndex] = false;
      }
      render();
      showToast('Excluded all suspected duplicate rows from export.');
    });

    // Table filter pills
    root.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tableFilter = (btn.dataset.filter as TableFilter) || 'all';
        render();
      });
    });

    // Download Clean CSV
    root.querySelector('#btn-download-csv')?.addEventListener('click', () => {
      if (!lastResult) return;
      const csv = exportCleanedCsv(lastResult, state.exportFormat);
      const fname =
        state.exportFormat === 'qbo-3col'
          ? 'qbo-3col-cleaned.csv'
          : state.exportFormat === 'qbo-4col'
            ? 'qbo-4col-cleaned.csv'
            : 'xero-statement-cleaned.csv';
      downloadTextFile(fname, csv, 'text/csv;charset=utf-8');
      showToast(`Downloaded ${fname} (${lastResult.stats.exportableRows} rows).`);
    });

    // Copy CSV
    root.querySelector('#btn-copy-csv')?.addEventListener('click', async () => {
      if (!lastResult) return;
      const csv = exportCleanedCsv(lastResult, state.exportFormat);
      try {
        await navigator.clipboard.writeText(csv);
        showToast(`Copied ${lastResult.stats.exportableRows} clean rows to clipboard.`);
      } catch {
        showToast('Clipboard blocked by browser — use Download CSV instead.');
      }
    });

    // Download audit-summary.txt
    root.querySelector('#btn-audit-summary')?.addEventListener('click', () => {
      if (!lastResult) return;
      const summary = exportAuditSummary(lastResult, state.exportFormat, currentCleanOptions());
      downloadTextFile('audit-summary.txt', summary, 'text/plain;charset=utf-8');
      showToast('Downloaded audit-summary.txt.');
    });

    // Feedback / Trapdoor form
    const emailInput = root.querySelector<HTMLInputElement>('#trapdoor-email');
    const noteInput = root.querySelector<HTMLTextAreaElement>('#trapdoor-note');
    emailInput?.addEventListener('input', () => {
      state.trapdoorEmail = emailInput.value;
    });
    const ghIssueLink = root.querySelector<HTMLAnchorElement>('#btn-github-issue');
    noteInput?.addEventListener('input', () => {
      state.trapdoorNote = noteInput.value;
      if (ghIssueLink) ghIssueLink.href = buildGitHubIssueUrl();
    });

    root.querySelector('#btn-copy-contact')?.addEventListener('click', async () => {
      const src = getAttributionSource();
      const note = state.trapdoorNote.trim();
      const textToCopy = note
        ? `To: ${contactEmail}\nSubject: [Bank CSV Cleaner] Format / Close Help (${src})\n\n${note}\n\n---\nSource: ${src}`
        : contactEmail;
      try {
        await navigator.clipboard.writeText(textToCopy);
        showToast(
          note
            ? `Copied note + ${contactEmail} to clipboard.`
            : `Copied ${contactEmail} to clipboard.`,
        );
      } catch {
        showToast(`Email: ${contactEmail}`);
      }
    });

    root.querySelector<HTMLFormElement>('#trapdoor-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = state.trapdoorNote.trim();
      const email = state.trapdoorEmail.trim();
      if (!note) return;

      if (hasRemoteContact) {
        state.trapdoorSending = true;
        state.trapdoorStatus = null;
        render();
        try {
          const src = getAttributionSource();
          const url = web3formsKey ? 'https://api.web3forms.com/submit' : trapdoorEndpoint;
          const payload = web3formsKey
            ? {
                access_key: web3formsKey,
                subject: `[Bank CSV Cleaner] Format / Close Help (${src})`,
                from_name: 'Bank CSV Cleaner',
                email: email || contactEmail,
                replyto: email || undefined,
                src,
                message: note,
                botcheck: false,
              }
            : {
                tool: 'bank-csv-to-qbo',
                src,
                email,
                note,
              };
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || (web3formsKey && data.success === false)) {
            throw new Error('Request failed');
          }
          state.trapdoorSending = false;
          state.trapdoorNote = '';
          state.trapdoorStatus = 'Received — thank you. We will review and follow up.';
          render();
          return;
        } catch {
          state.trapdoorSending = false;
          // Fall through cleanly to mailto draft
        }
      }

      const src = getAttributionSource();
      const subject = encodeURIComponent(`[Bank CSV Cleaner] Format / Close Help (${src})`);
      const body = encodeURIComponent(
        `${note}\n\n---\nReply-to: ${email || '(not provided)'}\nSource: ${src}`,
      );
      window.location.href = `mailto:${contactEmail}?subject=${subject}&body=${body}`;
      state.trapdoorStatus = `Opened email draft to ${contactEmail}.`;
      render();
    });
  }

  render();
}
