import { isDateInRange } from '@/lib/dateRangePresets';
import type { ConsignmentOrder, ConsignmentStatus } from './types';

export interface SummaryTotals {
  floated: number;
  paid: number;
  left: number;
  returned: number;
  floatedValue: number;
  paidValue: number;
  leftValue: number;
  returnedValue: number;
}

export interface SummaryLine extends SummaryTotals {
  variantId: string;
  variantName: string;
  variantType: string | null;
}

export interface SummaryBrand {
  brand: string;
  lines: SummaryLine[];
  totals: SummaryTotals;
}

/** One consignment and the totals of only the items that fall inside the summary. */
export interface SummaryConsignmentRow {
  consignment: ConsignmentOrder;
  totals: SummaryTotals;
}

export interface SummaryClient {
  clientId: string;
  clientName: string;
  consignmentCount: number;
  brands: SummaryBrand[];
  totals: SummaryTotals;
  consignments: SummaryConsignmentRow[];
}

export interface ConsignmentSummary {
  consignmentCount: number;
  brands: SummaryBrand[];
  totals: SummaryTotals;
  clients: SummaryClient[];
  consignments: SummaryConsignmentRow[];
}

export interface SummaryFilters {
  start?: Date;
  end?: Date;
  status: ConsignmentStatus | 'all';
}

function emptyTotals(): SummaryTotals {
  return {
    floated: 0,
    paid: 0,
    left: 0,
    returned: 0,
    floatedValue: 0,
    paidValue: 0,
    leftValue: 0,
    returnedValue: 0,
  };
}

function addTotals(target: SummaryTotals, source: SummaryTotals) {
  target.floated += source.floated;
  target.paid += source.paid;
  target.left += source.left;
  target.returned += source.returned;
  target.floatedValue = money2(target.floatedValue + source.floatedValue);
  target.paidValue = money2(target.paidValue + source.paidValue);
  target.leftValue = money2(target.leftValue + source.leftValue);
  target.returnedValue = money2(target.returnedValue + source.returnedValue);
}

function money2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Items count when they were consigned inside the range: the initial float on the
 * consignment date, and each reorder on the day it was added. Paid, left and returned
 * are the current status of those items.
 */
function batchDates(consignment: ConsignmentOrder): Map<string, string> {
  const dates = new Map<string, string>();
  consignment.batches.forEach((batch) => {
    dates.set(batch.id, batch.batch_number === 1 ? consignment.order_date : batch.created_at);
  });
  return dates;
}

function buildBrands(rows: ConsignmentOrder[], filters: SummaryFilters): SummaryBrand[] {
  const brands = new Map<string, Map<string, SummaryLine>>();

  rows.forEach((consignment) => {
    const dates = batchDates(consignment);
    consignment.items.forEach((item) => {
      const when = dates.get(item.batch_id) ?? consignment.order_date;
      if ((filters.start || filters.end) && !isDateInRange(when, filters.start, filters.end)) return;

      const brandName = item.brand_name || 'Brand';
      const lines = brands.get(brandName) ?? new Map<string, SummaryLine>();
      const line =
        lines.get(item.variant_id) ??
        ({
          variantId: item.variant_id,
          variantName: item.variant_name,
          variantType: item.variant_type,
          ...emptyTotals(),
        } as SummaryLine);

      line.floated += item.quantity_floated;
      line.paid += item.quantity_paid;
      line.left += item.quantity_remaining;
      line.returned += item.quantity_returned;
      line.floatedValue = money2(line.floatedValue + item.quantity_floated * item.unit_price);
      line.paidValue = money2(line.paidValue + item.quantity_paid * item.unit_price);
      line.leftValue = money2(line.leftValue + item.quantity_remaining * item.unit_price);
      line.returnedValue = money2(line.returnedValue + item.quantity_returned * item.unit_price);

      lines.set(item.variant_id, line);
      brands.set(brandName, lines);
    });
  });

  return Array.from(brands.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([brand, lines]) => {
      const sorted = Array.from(lines.values()).sort(
        (a, b) =>
          (a.variantType || '').localeCompare(b.variantType || '') || a.variantName.localeCompare(b.variantName)
      );
      const totals = emptyTotals();
      sorted.forEach((line) => addTotals(totals, line));
      return { brand, lines: sorted, totals };
    });
}

function sumBrands(brands: SummaryBrand[]): SummaryTotals {
  const totals = emptyTotals();
  brands.forEach((brand) => addTotals(totals, brand.totals));
  return totals;
}

export function buildConsignmentSummary(rows: ConsignmentOrder[], filters: SummaryFilters): ConsignmentSummary {
  const scoped = rows.filter((row) => filters.status === 'all' || row.status === filters.status);

  const brands = buildBrands(scoped, filters);

  // Only consignments that have at least one item inside the summary, newest first.
  const consignmentRows: SummaryConsignmentRow[] = scoped
    .map((consignment) => ({
      consignment,
      totals: sumBrands(buildBrands([consignment], filters)),
    }))
    .filter((row) => row.totals.floated > 0)
    .sort(
      (a, b) =>
        b.consignment.order_date.localeCompare(a.consignment.order_date) ||
        b.consignment.created_at.localeCompare(a.consignment.created_at)
    );

  const byClient = new Map<string, ConsignmentOrder[]>();
  scoped.forEach((row) => {
    const list = byClient.get(row.client_id) ?? [];
    list.push(row);
    byClient.set(row.client_id, list);
  });

  const clients: SummaryClient[] = Array.from(byClient.entries())
    .map(([clientId, list]) => {
      const clientBrands = buildBrands(list, filters);
      const ids = new Set(list.map((row) => row.id));
      const clientRows = consignmentRows.filter((row) => ids.has(row.consignment.id));
      return {
        clientId,
        clientName: list[0]?.client_name || 'Client',
        consignmentCount: clientRows.length,
        brands: clientBrands,
        totals: sumBrands(clientBrands),
        consignments: clientRows,
      };
    })
    .filter((client) => client.brands.length > 0)
    .sort((a, b) => a.clientName.localeCompare(b.clientName));

  return {
    consignmentCount: consignmentRows.length,
    brands,
    totals: sumBrands(brands),
    clients,
    consignments: consignmentRows,
  };
}
