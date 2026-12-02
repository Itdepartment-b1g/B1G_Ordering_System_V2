/**
 * Standard account stock return kinds, stored in `standard_account_stock_return_requests.return_type`.
 *
 * - my_inventory:   Stock Return. Live stock goes back as sellable after warehouse inspection.
 * - item_disposal:  For Disposal (Client return). Stock comes from client-order returns
 *                   (`main_inventory.returned_stock` or `client_return_stock_holds`).
 * - live_disposal:  For Disposal (From live inventory). Live stock goes straight to disposal.
 *                   The warehouse inspects it, but it must be recorded as damaged only.
 */
export type ReturnStockKind = 'my_inventory' | 'item_disposal' | 'live_disposal';

export const RETURN_STOCK_KINDS: readonly ReturnStockKind[] = [
  'my_inventory',
  'item_disposal',
  'live_disposal',
];

/** Parse any stored value. Unknown or missing values fall back to Stock Return. */
export function parseReturnStockKind(raw: unknown): ReturnStockKind {
  if (raw === 'item_disposal' || raw === 'live_disposal') return raw;
  return 'my_inventory';
}

/** True for both disposal kinds. */
export function isDisposalKind(kind: ReturnStockKind): boolean {
  return kind !== 'my_inventory';
}

/** Where the stock is deducted from when the return is created. */
export function stockSourceOf(kind: ReturnStockKind): 'client_return' | 'live' {
  return kind === 'item_disposal' ? 'client_return' : 'live';
}

export function returnStockKindLabel(kind: ReturnStockKind): string {
  switch (kind) {
    case 'item_disposal':
      return 'For Disposal (Client return)';
    case 'live_disposal':
      return 'For Disposal (From live inventory)';
    default:
      return 'Stock Return';
  }
}
