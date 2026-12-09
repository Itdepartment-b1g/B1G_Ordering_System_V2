/**
 * Printable consignment receipt + per-payment receipt.
 * Same HTML print → Save as PDF pattern as Transfer Delivery Receipt.
 */
import { lineAmount } from './consignmentApi';
import type { ConsignmentOrder, ConsignmentPayment, ConsignmentStatus } from './types';

const STATUS_LABEL: Record<ConsignmentStatus, string> = {
  open: 'Open',
  partial: 'Partial',
  settled: 'Settled',
  closed: 'Closed',
};

export function escapeHtml(value: unknown): string {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtQty(n: number | null | undefined): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0;
  return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

export function fmtMoney(n: number | null | undefined): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0;
  return `₱${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(value: string | null | undefined): string {
  if (!value?.trim()) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  try {
    return new Date(value).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return value;
  }
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value?.trim()) return '—';
  try {
    return new Date(value).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

function pricingLabel(strategy: string | null | undefined): string {
  if (strategy === 'dsp') return 'DSP';
  if (strategy === 'special') return 'Special';
  return 'RSP';
}

function statusLabel(consignment: ConsignmentOrder): string {
  return STATUS_LABEL[consignment.status] || consignment.status;
}

function batchTitle(batchNumber: number): string {
  return batchNumber > 1 ? `Reorder ${batchNumber - 1}` : 'Initial float';
}

function buildHistoryHtml(consignment: ConsignmentOrder): string {
  if (consignment.batches.length === 0) return '';
  const blocks = consignment.batches
    .map((batch) => {
      const rows = consignment.items
        .filter((item) => item.batch_id === batch.id)
        .map(
          (item) => `
      <tr>
        <td class="col-desc">${escapeHtml(itemDescription(item))}</td>
        <td class="col-qty">${fmtQty(item.quantity_floated)}</td>
        <td class="col-money">${escapeHtml(fmtMoney(item.unit_price))}</td>
        <td class="col-money">${escapeHtml(fmtMoney(lineAmount(item.quantity_floated, item.unit_price)))}</td>
      </tr>`
        )
        .join('');
      return `
    <div class="section-label" style="margin-top:12px;">${escapeHtml(batchTitle(batch.batch_number))} · ${escapeHtml(
        formatDateTime(batch.created_at)
      )} · ${escapeHtml(batch.created_by_name)}</div>
    <table class="items-table">
      <thead>
        <tr>
          <th>Description</th>
          <th class="col-qty">Qty</th>
          <th class="col-money">Price</th>
          <th class="col-money">Amount</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="total-qty-row">
      <span class="label">${escapeHtml(batchTitle(batch.batch_number))} total:</span>
      <span class="value">${escapeHtml(fmtMoney(batch.amount_total))}</span>
    </div>`;
    })
    .join('');
  return `
    <div class="delivery-section">
      <div class="section-label">Order history:</div>${blocks}
    </div>`;
}

function buildPaymentOrdersHtml(consignment: ConsignmentOrder): string {
  if (consignment.payments.length === 0) return '';
  const fields = consignment.payments
    .map((payment, index) =>
      detailField(
        `PAYMENT ${index + 1}:`,
        escapeHtml(
          `${fmtMoney(payment.amount)} · ${
            payment.client_order_number ? `Order ${payment.client_order_number}` : 'Needs an order'
          }`
        )
      )
    )
    .join('');
  return `
    <div class="delivery-section">
      <div class="section-label">Payments and orders:</div>
      ${fields}
    </div>`;
}

export function openPrintableHtml(html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function detailField(label: string, valueHtml: string): string {
  return `
      <div class="delivery-field">
        <span class="flabel">${escapeHtml(label)}</span>
        <span class="fvalue">${valueHtml}</span>
      </div>`;
}

export function sharedStyles(): string {
  return `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: #e5e5e5;
    font-family: Arial, "Helvetica Neue", Helvetica, sans-serif;
    color: #000;
  }
  .toolbar {
    position: sticky; top: 0; z-index: 10;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center; gap: 12px;
    padding: 10px 16px;
    background: #111827; color: #fff;
    box-shadow: 0 2px 8px rgba(0,0,0,0.25);
  }
  .toolbar-left h1 { margin: 0; font-size: 13px; font-weight: 600; }
  .toolbar-left .hint { font-size: 11px; opacity: 0.75; display: block; margin-top: 2px; }
  .toolbar-center { text-align: center; justify-self: center; }
  .doc-badge {
    display: inline-block;
    background: #14532d;
    border: 1px solid #22c55e;
    color: #dcfce7;
    font-size: 12px;
    font-weight: 700;
    padding: 6px 14px;
    border-radius: 6px;
  }
  .doc-badge span { color: #86efac; font-weight: 600; }
  .toolbar-right { justify-self: end; }
  .toolbar button {
    background: #22c55e; color: #000; border: 0;
    padding: 8px 16px; font-size: 13px; font-weight: 700;
    border-radius: 4px; cursor: pointer;
  }
  .toolbar button:hover { background: #16a34a; color: #fff; }
  .page {
    width: 210mm;
    min-height: 297mm;
    margin: 16px auto;
    padding: 12mm 14mm 20mm;
    background: #fff;
    box-shadow: 0 4px 16px rgba(0,0,0,0.18);
    font-size: 11px;
    line-height: 1.35;
    color: #000;
  }
  .doc-title {
    text-align: center;
    font-size: 22px;
    font-weight: 800;
    letter-spacing: 0.06em;
    margin: 10px 0 6px;
  }
  .doc-subtitle {
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    color: #444;
    margin-bottom: 14px;
  }
  .dr-number-row {
    display: flex;
    justify-content: flex-end;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 6px;
    font-size: 12px;
  }
  .dr-number-row .label { font-weight: 700; }
  .dr-number-row .value {
    min-width: 180px;
    border-bottom: 1.5px solid #000;
    font-weight: 700;
    font-family: ui-monospace, monospace;
    padding-bottom: 2px;
  }
  .items-table {
    width: 100%;
    border-collapse: collapse;
    margin: 14px 0 8px;
  }
  .items-table thead th {
    text-align: left;
    font-weight: 800;
    font-size: 11px;
    padding: 6px 4px;
    border-bottom: 2px solid #000;
  }
  .items-table thead th.col-qty,
  .items-table thead th.col-money { text-align: right; }
  .items-table tbody td {
    padding: 7px 4px;
    border-bottom: 1px solid #ccc;
    vertical-align: top;
  }
  .items-table .col-qty,
  .items-table .col-money {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    width: 78px;
  }
  .line-variance {
    font-size: 9px;
    font-weight: 600;
    color: #8a5a00;
    margin-top: 2px;
  }
  .total-qty-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    margin: 4px 0 8px;
    font-size: 10px;
  }
  .total-qty-row .label { font-weight: 800; }
  .total-qty-row .value {
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    text-align: right;
    margin-left: auto;
  }
  .delivery-section {
    margin: 18px 0;
    padding-top: 8px;
    border-top: 1.5px solid #000;
  }
  .delivery-section .section-label { font-weight: 700; margin-bottom: 10px; }
  .delivery-field { display: flex; gap: 8px; margin-bottom: 6px; font-size: 11px; }
  .delivery-field .flabel { font-weight: 800; min-width: 160px; flex-shrink: 0; }
  .delivery-field .fvalue { flex: 1; }
  .media-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-top: 12px;
  }
  .media-card {
    border: 1px solid #ccc;
    border-radius: 4px;
    padding: 8px;
  }
  .media-card .caption {
    font-size: 10px;
    font-weight: 700;
    margin-bottom: 6px;
  }
  .media-card img {
    display: block;
    width: 100%;
    max-height: 180px;
    object-fit: contain;
    background: #f8f8f8;
  }
  .footer-note { text-align: center; font-size: 8px; color: #555; margin-top: 18px; }
  @media print {
    @page { size: A4 portrait; margin: 6mm; }
    html, body { background: #fff; }
    .toolbar { display: none !important; }
    .page { width: auto; min-height: auto; margin: 0; padding: 0; box-shadow: none; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
`;
}

function itemDescription(item: {
  brand_name?: string | null;
  variant_name?: string | null;
  variant_type?: string | null;
}): string {
  const type = item.variant_type?.trim();
  const typeBit = type ? ` / ${type}` : '';
  return `${item.brand_name || 'Brand'} — ${item.variant_name || 'Item'}${typeBit}`;
}

function buildConsignmentHtml(consignment: ConsignmentOrder): string {
  const number = escapeHtml(consignment.consignment_number);
  const generatedAt = formatDateTime(new Date().toISOString());
  const showReturned = consignment.status === 'closed' || consignment.quantity_returned > 0;

  const itemRows =
    consignment.items
      .map((item) => {
        const notes: string[] = [];
        if (item.quantity_returned > 0) {
          notes.push(`Returned to inventory · ${fmtQty(item.quantity_returned)}`);
        }
        if (item.quantity_remaining > 0 && !showReturned) {
          notes.push(`${fmtQty(item.quantity_remaining)} still floating`);
        }
        const noteHtml = notes.length
          ? `<div class="line-variance">${escapeHtml(notes.join(' · '))}</div>`
          : '';
        return `
      <tr>
        <td class="col-desc">${escapeHtml(itemDescription(item))}${noteHtml}</td>
        <td class="col-qty">${fmtQty(item.quantity_floated)}</td>
        <td class="col-qty">${fmtQty(item.quantity_paid)}</td>
        <td class="col-qty">${fmtQty(showReturned ? item.quantity_returned : item.quantity_remaining)}</td>
        <td class="col-money">${escapeHtml(fmtMoney(lineAmount(item.quantity_floated, item.unit_price)))}</td>
      </tr>`;
      })
      .join('') ||
    `<tr><td class="col-desc">&nbsp;</td><td class="col-qty">&nbsp;</td><td class="col-qty">&nbsp;</td><td class="col-qty">&nbsp;</td><td class="col-money">&nbsp;</td></tr>`;

  const thirdHeader = showReturned ? 'Returned' : 'Left';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Consignment — ${number}</title>
<style>${sharedStyles()}</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-left">
      <h1>Consignment Receipt
        <span class="hint">Use <b>Print</b> (Ctrl/⌘ + P), turn off <b>Headers and footers</b>, then save as PDF.</span>
      </h1>
    </div>
    <div class="toolbar-center">
      <div class="doc-badge">CS: <span>${number}</span></div>
    </div>
    <div class="toolbar-right">
      <button type="button" onclick="window.print()">Print</button>
    </div>
  </div>
  <div class="page">
    <div class="doc-title">CONSIGNMENT RECEIPT</div>
    <div class="doc-subtitle">${escapeHtml(statusLabel(consignment))}</div>
    <div class="dr-number-row">
      <span class="label">CONSIGNMENT NO:</span>
      <span class="value">${number}</span>
    </div>
    <div class="dr-number-row">
      <span class="label">CLIENT:</span>
      <span class="value">${escapeHtml(consignment.client_name)}</span>
    </div>
    <div class="dr-number-row">
      <span class="label">GENERATED:</span>
      <span class="value"><b>${escapeHtml(generatedAt)}</b></span>
    </div>
    <table class="items-table">
      <thead>
        <tr>
          <th>Description</th>
          <th class="col-qty">Floated</th>
          <th class="col-qty">Paid</th>
          <th class="col-qty">${thirdHeader}</th>
          <th class="col-money">Amount</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div class="total-qty-row">
      <span class="label">Total floated:</span>
      <span class="value">${fmtQty(consignment.quantity_floated)}</span>
    </div>
    <div class="total-qty-row">
      <span class="label">Total paid:</span>
      <span class="value">${fmtQty(consignment.quantity_paid)}</span>
    </div>
    <div class="total-qty-row">
      <span class="label">${showReturned ? 'Total returned:' : 'Float left:'}</span>
      <span class="value">${fmtQty(showReturned ? consignment.quantity_returned : consignment.quantity_remaining)}</span>
    </div>
    <div class="total-qty-row">
      <span class="label">Balance left:</span>
      <span class="value">${escapeHtml(fmtMoney(consignment.amount_remaining))}</span>
    </div>
    <div class="delivery-section">
      <div class="section-label">Consignment details:</div>
      ${detailField('CLIENT:', escapeHtml(consignment.client_name))}
      ${detailField('AGENT:', escapeHtml(consignment.agent_name))}
      ${detailField('DATE:', escapeHtml(formatDate(consignment.order_date)))}
      ${detailField('PRICING:', escapeHtml(pricingLabel(consignment.pricing_strategy)))}
      ${detailField('STATUS:', escapeHtml(statusLabel(consignment)))}
      ${detailField('AMOUNT TOTAL:', escapeHtml(fmtMoney(consignment.amount_total)))}
      ${detailField('AMOUNT PAID:', escapeHtml(fmtMoney(consignment.amount_paid)))}
      ${detailField('GENERATED:', `<b>${escapeHtml(generatedAt)}</b>`)}
      ${
        consignment.notes?.trim()
          ? detailField('NOTES:', escapeHtml(consignment.notes.trim()))
          : ''
      }
    </div>${buildHistoryHtml(consignment)}${buildPaymentOrdersHtml(consignment)}
    <div class="footer-note">Generated · ${escapeHtml(generatedAt)}</div>
  </div>
</body>
</html>`;
}

function buildPaymentHtml(
  consignment: ConsignmentOrder,
  payment: ConsignmentPayment,
  paymentIndex: number
): string {
  const number = escapeHtml(consignment.consignment_number);
  const paymentNo = `Payment ${paymentIndex + 1}`;
  const generatedAt = formatDateTime(new Date().toISOString());

  const itemRows =
    payment.lines
      .map((line) => {
        const item = consignment.items.find((entry) => entry.id === line.consignment_order_item_id);
        const label = item
          ? itemDescription(item)
          : `Item · ${line.variant_id.slice(0, 8)}`;
        return `
      <tr>
        <td class="col-desc">${escapeHtml(label)}</td>
        <td class="col-qty">${fmtQty(line.quantity)}</td>
        <td class="col-money">${escapeHtml(fmtMoney(line.unit_price))}</td>
        <td class="col-money">${escapeHtml(fmtMoney(line.amount))}</td>
      </tr>`;
      })
      .join('') ||
    `<tr><td class="col-desc">&nbsp;</td><td class="col-qty">&nbsp;</td><td class="col-money">&nbsp;</td><td class="col-money">&nbsp;</td></tr>`;

  const proofBlock =
    payment.proof_url || payment.signature_url
      ? `<div class="media-grid">
      ${
        payment.proof_url
          ? `<div class="media-card">
        <div class="caption">Proof of payment</div>
        <img src="${escapeHtml(payment.proof_url)}" alt="Proof of payment" />
      </div>`
          : ''
      }
      ${
        payment.signature_url
          ? `<div class="media-card">
        <div class="caption">Signature</div>
        <img src="${escapeHtml(payment.signature_url)}" alt="Signature" />
      </div>`
          : ''
      }
    </div>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(paymentNo)} — ${number}</title>
<style>${sharedStyles()}</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-left">
      <h1>Consignment Payment Receipt
        <span class="hint">Use <b>Print</b> (Ctrl/⌘ + P), turn off <b>Headers and footers</b>, then save as PDF.</span>
      </h1>
    </div>
    <div class="toolbar-center">
      <div class="doc-badge">${escapeHtml(paymentNo)} · <span>${number}</span></div>
    </div>
    <div class="toolbar-right">
      <button type="button" onclick="window.print()">Print</button>
    </div>
  </div>
  <div class="page">
    <div class="doc-title">CONSIGNMENT PAYMENT RECEIPT</div>
    <div class="doc-subtitle">${escapeHtml(paymentNo)}</div>
    <div class="dr-number-row">
      <span class="label">CONSIGNMENT NO:</span>
      <span class="value">${number}</span>
    </div>
    <div class="dr-number-row">
      <span class="label">PAYMENT:</span>
      <span class="value">${escapeHtml(paymentNo)}</span>
    </div>
    <div class="dr-number-row">
      <span class="label">GENERATED:</span>
      <span class="value"><b>${escapeHtml(generatedAt)}</b></span>
    </div>
    <table class="items-table">
      <thead>
        <tr>
          <th>Description</th>
          <th class="col-qty">Qty paid</th>
          <th class="col-money">Price</th>
          <th class="col-money">Amount</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div class="total-qty-row">
      <span class="label">Quantity settled:</span>
      <span class="value">${fmtQty(payment.quantity_settled)}</span>
    </div>
    <div class="total-qty-row">
      <span class="label">Payment amount:</span>
      <span class="value">${escapeHtml(fmtMoney(payment.amount))}</span>
    </div>
    <div class="delivery-section">
      <div class="section-label">Payment details:</div>
      ${detailField('CLIENT:', escapeHtml(consignment.client_name))}
      ${detailField('AGENT:', escapeHtml(consignment.agent_name))}
      ${detailField('RECORDED BY:', escapeHtml(payment.recorded_by_name))}
      ${detailField('RECORDED AT:', escapeHtml(formatDateTime(payment.created_at)))}
      ${detailField('ORDER:', escapeHtml(payment.client_order_number || 'Not turned into an order yet'))}
      ${detailField('GENERATED:', `<b>${escapeHtml(generatedAt)}</b>`)}
      ${
        payment.notes?.trim()
          ? detailField('NOTES:', escapeHtml(payment.notes.trim()))
          : ''
      }
      ${proofBlock}
    </div>
    <div class="footer-note">Generated · ${escapeHtml(generatedAt)}</div>
  </div>
</body>
</html>`;
}

export function generateAndOpenConsignmentPrint(consignment: ConsignmentOrder): void {
  openPrintableHtml(buildConsignmentHtml(consignment));
}

export function generateAndOpenConsignmentPaymentPrint(
  consignment: ConsignmentOrder,
  payment: ConsignmentPayment,
  paymentIndex: number
): void {
  openPrintableHtml(buildPaymentHtml(consignment, payment, paymentIndex));
}
