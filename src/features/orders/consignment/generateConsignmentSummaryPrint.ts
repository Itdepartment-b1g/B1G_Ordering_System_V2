/**
 * Printable summary of consigned items by brand and variant.
 * Same HTML print → Save as PDF pattern as the consignment receipt.
 */
import {
  escapeHtml,
  fmtMoney,
  fmtQty,
  formatDateTime,
  openPrintableHtml,
  sharedStyles,
} from './generateConsignmentPrint';
import type { ConsignmentSummary, SummaryBrand, SummaryTotals } from './consignmentSummary';

export interface ConsignmentSummaryMeta {
  personLabel: string;
  dateLabel: string;
  clientLabel: string;
  statusLabel: string;
  generatedBy: string;
}

function typeLabel(type: string | null | undefined): string {
  const value = (type || '').trim();
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function overviewHtml(totals: SummaryTotals, consignmentCount?: number): string {
  const columns: Array<{ label: string; qty: string; value: string | null }> = [
    ...(consignmentCount != null
      ? [{ label: 'Consignments', qty: fmtQty(consignmentCount), value: null }]
      : []),
    { label: 'Consigned', qty: `${fmtQty(totals.floated)} pcs`, value: fmtMoney(totals.floatedValue) },
    { label: 'Paid', qty: `${fmtQty(totals.paid)} pcs`, value: fmtMoney(totals.paidValue) },
    { label: 'Left with client', qty: `${fmtQty(totals.left)} pcs`, value: fmtMoney(totals.leftValue) },
    { label: 'Returned', qty: `${fmtQty(totals.returned)} pcs`, value: fmtMoney(totals.returnedValue) },
  ];
  return `
    <table class="items-table ov-table">
      <thead>
        <tr>${columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('')}</tr>
      </thead>
      <tbody>
        <tr>${columns
          .map(
            (column) => `
          <td>
            <div class="ov-qty">${escapeHtml(column.qty)}</div>
            ${column.value ? `<div class="ov-value">${escapeHtml(column.value)}</div>` : ''}
          </td>`
          )
          .join('')}
        </tr>
      </tbody>
    </table>`;
}

function brandBlock(brand: SummaryBrand): string {
  const t = brand.totals;
  const rows = brand.lines
    .map(
      (line) => `
        <tr>
          <td class="col-desc">${escapeHtml(line.variantName)}</td>
          <td>${escapeHtml(typeLabel(line.variantType))}</td>
          <td class="col-qty">${fmtQty(line.floated)}</td>
          <td class="col-qty">${fmtQty(line.paid)}</td>
          <td class="col-qty">${fmtQty(line.left)}</td>
          <td class="col-qty">${fmtQty(line.returned)}</td>
          <td class="col-money">${escapeHtml(fmtMoney(line.floatedValue))}</td>
          <td class="col-money">${escapeHtml(fmtMoney(line.paidValue))}</td>
        </tr>`
    )
    .join('');
  return `
    <div class="brand-block">
      <table class="items-table brand-table">
        <colgroup>
          <col />
          <col style="width:72px" />
          <col style="width:62px" />
          <col style="width:46px" />
          <col style="width:46px" />
          <col style="width:58px" />
          <col style="width:88px" />
          <col style="width:88px" />
        </colgroup>
        <thead>
          <tr class="brand-row">
            <th colspan="2" class="brand-name">${escapeHtml(brand.brand)}</th>
            <th colspan="6" class="brand-total">Brand total: ${fmtQty(t.floated)} consigned · ${fmtQty(
              t.paid
            )} paid · ${fmtQty(t.left)} left · ${fmtQty(t.returned)} returned · ${escapeHtml(
              fmtMoney(t.floatedValue)
            )}</th>
          </tr>
          <tr>
            <th>Variant</th>
            <th>Type</th>
            <th class="col-qty">Consigned</th>
            <th class="col-qty">Paid</th>
            <th class="col-qty">Left</th>
            <th class="col-qty">Returned</th>
            <th class="col-money">Consigned value</th>
            <th class="col-money">Paid value</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function buildSummaryHtml(summary: ConsignmentSummary, meta: ConsignmentSummaryMeta): string {
  const generatedAt = formatDateTime(new Date().toISOString());
  const generatedAtCss = generatedAt.replace(/["\\\n]/g, ' ');
  const brandsHtml =
    summary.brands.length > 0
      ? summary.brands.map(brandBlock).join('')
      : '<p>No consigned items match these filters.</p>';

  const clientSections =
    summary.clients.length > 1
      ? summary.clients
          .map(
            (client) => `
    <div class="client-block">
      <div class="client-title">${escapeHtml(client.clientName)} <span>· ${client.consignmentCount} consignment${
        client.consignmentCount === 1 ? '' : 's'
      }</span></div>
      ${overviewHtml(client.totals)}
      ${client.brands.map(brandBlock).join('')}
    </div>`
          )
          .join('')
      : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Consignment summary</title>
<style>${sharedStyles()}
  .filters { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin: 6px 0 12px; }
  .section-title { font-size: 12px; font-weight: 800; margin: 16px 0 6px; text-transform: uppercase; letter-spacing: 0.04em; }
  @page { size: A4 portrait; margin: 8mm 6mm 14mm; @bottom-center { content: counter(page) " / " counter(pages); font-size: 10px; color: #000; } @bottom-left { content: "Generated ${generatedAtCss}"; font-size: 9px; color: #000; } }
  .ov-table { table-layout: fixed; width: 100%; margin: 6px 0 12px; border: 0; }
  .ov-table thead th { font-size: 10px; font-weight: 700; color: #000; text-align: center; border: 0; padding: 5px 6px; }
  .ov-table tbody td { text-align: center; padding: 6px; color: #000; border: 0; }
  .ov-qty { font-size: 14px; font-weight: 800; color: #000; }
  .ov-value { font-size: 10px; color: #000; }
  .brand-block { margin: 12px 0 16px; }
  .brand-table { margin: 0; table-layout: fixed; width: 100%; border-top: 2px solid #000; border-bottom: 2px solid #000; }
  .brand-table th, .brand-table td { overflow-wrap: anywhere; }
  .brand-table thead { display: table-header-group; }
  .brand-table tr, .ov-table tr { page-break-inside: avoid; break-inside: avoid; }
  .brand-table .brand-row th { font-size: 13px; font-weight: 800; color: #000; text-align: left; padding: 6px; border-bottom: 1px solid #000; }
  .brand-table .brand-row th.brand-total { font-size: 10px; font-weight: 500; text-align: right; }
  .brand-table thead tr:not(.brand-row) th { font-size: 10px; font-weight: 700; color: #000; border-bottom: 1px solid #000; padding: 5px 6px; }
  .brand-table tbody td { padding: 5px 6px; color: #000; border-bottom: 1px solid #000; }
  .brand-table tbody tr:last-child td { border-bottom: 0; }
  .brand-table .col-money, .brand-table .col-qty { width: auto; }
  .section-title { page-break-after: avoid; break-after: avoid; }
  .client-title { page-break-after: avoid; break-after: avoid; }
  .client-block { margin-top: 14px; padding-top: 8px; border-top: 1.5px solid #000; }
  .client-title { font-size: 13px; font-weight: 800; color: #000; }
  .client-title span { font-size: 10px; font-weight: 600; color: #000; }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-left">
      <h1>Consignment Summary
        <span class="hint">Use <b>Print</b> (Ctrl/⌘ + P), turn off <b>Headers and footers</b>, then save as PDF.</span>
      </h1>
    </div>
    <div class="toolbar-center">
      <div class="doc-badge">SUMMARY: <span>${summary.consignmentCount} consignment${
        summary.consignmentCount === 1 ? '' : 's'
      }</span></div>
    </div>
    <div class="toolbar-right">
      <button type="button" onclick="window.print()">Print</button>
    </div>
  </div>
  <div class="page">
    <div class="doc-title">CONSIGNMENT SUMMARY</div>
    <div class="doc-subtitle">Items consigned by brand and variant</div>
    <div class="filters">
      <div class="delivery-field"><span class="flabel">PERSON:</span><span class="fvalue">${escapeHtml(meta.personLabel)}</span></div>
      <div class="delivery-field"><span class="flabel">DATE RANGE:</span><span class="fvalue">${escapeHtml(meta.dateLabel)}</span></div>
      <div class="delivery-field"><span class="flabel">CLIENT:</span><span class="fvalue">${escapeHtml(meta.clientLabel)}</span></div>
      <div class="delivery-field"><span class="flabel">STATUS:</span><span class="fvalue">${escapeHtml(meta.statusLabel)}</span></div>
      <div class="delivery-field"><span class="flabel">GENERATED:</span><span class="fvalue"><b>${escapeHtml(generatedAt)}</b></span></div>
      <div class="delivery-field"><span class="flabel">GENERATED BY:</span><span class="fvalue">${escapeHtml(meta.generatedBy)}</span></div>
    </div>

    <div class="section-title">Overall total</div>
    ${overviewHtml(summary.totals, summary.consignmentCount)}

    <div class="section-title">By brand</div>
    ${brandsHtml}

    <p style="font-size:9px;color:#000;">Items are counted on the day they were consigned (the initial float on the consignment date, each reorder on its own date). Paid, left and returned show their current status.</p>

    ${clientSections ? `<div class="section-title">By client</div>${clientSections}` : ''}

    <div class="footer-note">Generated by ${escapeHtml(meta.generatedBy)} · ${escapeHtml(generatedAt)}</div>
  </div>
</body>
</html>`;
}

export function generateAndOpenConsignmentSummaryPrint(
  summary: ConsignmentSummary,
  meta: ConsignmentSummaryMeta
): void {
  openPrintableHtml(buildSummaryHtml(summary, meta));
}
